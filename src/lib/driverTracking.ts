import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  DriverLiveLocation,
  FleetVehicle,
  PublicSystemUser,
} from '../types/logistics.ts';

export type DriverGpsStatus = 'idle' | 'tracking' | 'denied' | 'unavailable';

const DUTY_STORAGE_PREFIX = 'sahan_driver_on_duty_';
const MIN_WRITE_INTERVAL_MS = 10_000;

let activeWatchId: number | null = null;
let lastWriteAt = 0;

export function getSavedDriverDuty(userId: string): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  const raw = localStorage.getItem(`${DUTY_STORAGE_PREFIX}${userId}`);
  if (raw === null) return true; // Default ON for drivers so dispatch sees them immediately
  return raw === 'true';
}

export function saveDriverDuty(userId: string, onDuty: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.setItem(`${DUTY_STORAGE_PREFIX}${userId}`, onDuty ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

function isValidId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export async function publishDriverLocation(params: {
  user: PublicSystemUser;
  linkedVehicle?: FleetVehicle;
  isOnDuty: boolean;
  lat: number;
  lng: number;
  speedKmh?: number;
  heading?: number;
  accuracyM?: number;
  force?: boolean;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !isValidId(uid)) return;

  const now = Date.now();
  if (!params.force && now - lastWriteAt < MIN_WRITE_INTERVAL_MS) return;
  lastWriteAt = now;

  const safeLat = Math.max(-90, Math.min(90, Number(params.lat)));
  const safeLng = Math.max(-180, Math.min(180, Number(params.lng)));
  const safeSpeed =
    params.speedKmh !== undefined && Number.isFinite(params.speedKmh)
      ? Math.max(0, Math.min(300, Math.round(params.speedKmh)))
      : 0;
  const safeHeading =
    params.heading !== undefined && Number.isFinite(params.heading)
      ? Math.max(0, Math.min(360, Math.round(params.heading)))
      : 0;
  const safeAccuracy =
    params.accuracyM !== undefined && Number.isFinite(params.accuracyM)
      ? Math.max(0, Math.min(100000, Math.round(params.accuracyM)))
      : 0;

  const payload: Record<string, unknown> = {
    uid,
    displayName: (params.user.fullName || params.user.username || 'Driver').slice(0, 100),
    phone: (params.user.phone || '').slice(0, 40),
    vehiclePlate: (params.linkedVehicle?.plateNumber || '').slice(0, 32),
    vehicleId: (params.linkedVehicle?.id || params.user.linkedDriverId || '').slice(0, 128),
    isOnDuty: Boolean(params.isOnDuty),
    lat: safeLat,
    lng: safeLng,
    speedKmh: safeSpeed,
    heading: safeHeading,
    accuracyM: safeAccuracy,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'driverLocations', uid), payload, { merge: true });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, `driverLocations/${uid}`);
    } catch {
      // Logged for diagnostics
    }
  }
}

export function stopDriverGpsWatch(): void {
  if (activeWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
    navigator.geolocation.clearWatch(activeWatchId);
    activeWatchId = null;
  }
}

export function startDriverGpsWatch(params: {
  user: PublicSystemUser;
  linkedVehicle?: FleetVehicle;
  onStatus: (status: DriverGpsStatus) => void;
  onFix?: (fix: DriverLiveLocation) => void;
}): void {
  stopDriverGpsWatch();

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    params.onStatus('unavailable');
    return;
  }

  params.onStatus('tracking');

  const handlePosition = (pos: GeolocationPosition) => {
    params.onStatus('tracking');
    const speedKmh =
      pos.coords.speed !== null && Number.isFinite(pos.coords.speed)
        ? Math.max(0, Math.round(pos.coords.speed * 3.6))
        : 0;
    const heading =
      pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
        ? Math.round(pos.coords.heading)
        : 0;
    const fix: DriverLiveLocation = {
      uid: params.user.id,
      displayName: params.user.fullName || params.user.username || 'Driver',
      phone: params.user.phone || '',
      vehiclePlate: params.linkedVehicle?.plateNumber || '',
      vehicleId: params.linkedVehicle?.id || params.user.linkedDriverId || '',
      isOnDuty: true,
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      speedKmh,
      heading,
      accuracyM: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : undefined,
      updatedAt: new Date().toISOString(),
    };
    params.onFix?.(fix);
    void publishDriverLocation({
      user: params.user,
      linkedVehicle: params.linkedVehicle,
      isOnDuty: true,
      lat: fix.lat,
      lng: fix.lng,
      speedKmh: fix.speedKmh,
      heading: fix.heading,
      accuracyM: fix.accuracyM,
    });
  };

  const handleError = (err: GeolocationPositionError) => {
    if (err.code === err.PERMISSION_DENIED) {
      params.onStatus('denied');
    } else {
      params.onStatus('unavailable');
    }
  };

  // Request GPS immediately without extra in-app modal prompts
  activeWatchId = navigator.geolocation.watchPosition(handlePosition, handleError, {
    enableHighAccuracy: true,
    maximumAge: 5000,
    timeout: 15000,
  });
}

function toIsoTimestamp(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && 'toDate' in raw && typeof (raw as { toDate: () => Date }).toDate === 'function') {
    return (raw as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

export function subscribeActiveDriversForAdmin(
  onUpdate: (drivers: DriverLiveLocation[]) => void
): Unsubscribe {
  const q = query(collection(db, 'driverLocations'), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: DriverLiveLocation[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          uid: String(data.uid || d.id),
          displayName: String(data.displayName || 'Driver'),
          phone: typeof data.phone === 'string' ? data.phone : '',
          vehiclePlate: typeof data.vehiclePlate === 'string' ? data.vehiclePlate : '',
          vehicleId: typeof data.vehicleId === 'string' ? data.vehicleId : '',
          isOnDuty: Boolean(data.isOnDuty),
          lat: Number(data.lat || 0),
          lng: Number(data.lng || 0),
          speedKmh: Number(data.speedKmh || 0),
          heading: Number(data.heading || 0),
          accuracyM: typeof data.accuracyM === 'number' ? data.accuracyM : undefined,
          updatedAt: toIsoTimestamp(data.updatedAt),
        };
      });
      onUpdate(list);
    },
    () => {
      // Non-admins or offline environments keep working cleanly
    }
  );
}
