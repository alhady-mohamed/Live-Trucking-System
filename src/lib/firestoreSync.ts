import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase.ts';
import { handleFirestoreError, OperationType } from './firestoreErrors.ts';
import type {
  EpodSubmission,
  FleetVehicle,
  InventoryItem,
  LoadRequest,
  LocaleCode,
  Shipment,
  SystemSettings,
} from '../types/logistics.ts';

// Validation constants mirrored verbatim from firebase-blueprint.json & firestore.rules
const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const TRACKING_CODE_PATTERN = /^SOM-[0-9]{4}-[0-9A-Z]{4,10}$/;
const VALID_SHIPMENT_STATUSES = new Set([
  'Pending',
  'Dispatched',
  'In-Transit',
  'Delayed',
  'Delivered',
]);
const VALID_VEHICLE_STATUSES = new Set(['Available', 'On-Route', 'Maintenance']);
const VALID_PRIORITIES = new Set(['Standard', 'Priority', 'Urgent']);
const VALID_LOAD_STATUSES = new Set([
  'Pending Review',
  'Approved & Open',
  'Assigned',
  'Fulfilled',
  'Rejected',
]);
const VALID_LOCALES = new Set<LocaleCode>([
  'en',
  'so',
  'ar',
  'am',
  'sw',
  'om',
  'ti',
  'fr',
  'it',
  'tr',
  'es',
  'de',
  'pt',
  'zh',
  'hi',
]);

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  if (cleaned.length >= 1 && ID_PATTERN.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampString(raw: string | undefined | null, minLen: number, maxLen: number, fallback: string): string {
  const trimmed = (raw ?? '').trim().slice(0, maxLen);
  if (trimmed.length >= minLen) return trimmed;
  return fallback.slice(0, maxLen);
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.min(max, Math.max(min, n));
}

export interface FirestoreSyncSummary {
  shipments: number;
  vehicles: number;
  loadRequests: number;
  inventory: number;
  epods: number;
  syncedAt: string;
}

/**
 * Ensures the signed-in Firebase user has a public-safe profile at /users/{uid}
 * and isolated PII at /users/{uid}/private/info (Split Collection Pillar 6).
 */
export async function syncFirebaseUserProfile(
  fbUser: FirebaseUser,
  locale: LocaleCode
): Promise<void> {
  const uid = sanitizeId(fbUser.uid, 'usr');
  const profilePath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  try {
    const profileRef = doc(db, 'users', uid);
    const existingSnap = await getDoc(profileRef);
    const displayName = clampString(fbUser.displayName || fbUser.email?.split('@')[0], 1, 100, 'Operator');

    if (!existingSnap.exists()) {
      await setDoc(profileRef, {
        uid,
        displayName,
        role: 'operator',
        terminal: 'Muqdisho Port HQ',
        region: 'Banaadir',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        profileRef,
        {
          displayName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }

  try {
    const privateRef = doc(db, 'users', uid, 'private', 'info');
    const email = clampString(fbUser.email, 3, 160, 'operator@sahanxamuul.so');
    const safeLocale: LocaleCode = VALID_LOCALES.has(locale) ? locale : 'en';
    await setDoc(
      privateRef,
      {
        uid,
        email,
        preferredLocale: safeLocale,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

/**
 * Pushes the active workspace operational records to Cloud Firestore in bounded batches
 * (strictly respecting firebase-blueprint.json & firestore.rules constraints).
 */
export async function syncWorkspaceToFirestore(
  fbUser: FirebaseUser,
  data: {
    shipments: Shipment[];
    vehicles: FleetVehicle[];
    loadRequests: LoadRequest[];
    inventory: InventoryItem[];
    epods: EpodSubmission[];
    settings?: SystemSettings | null;
  }
): Promise<FirestoreSyncSummary> {
  const uid = sanitizeId(fbUser.uid, 'usr');
  const syncedShipmentIds = new Set<string>();

  // 1. Shipments (capped to 25 per manual sync for quota efficiency)
  const shipmentsBatch = data.shipments.slice(0, 25);
  for (const s of shipmentsBatch) {
    const id = sanitizeId(s.id, 'ship');
    const trackingCode = TRACKING_CODE_PATTERN.test(s.trackingCode)
      ? s.trackingCode
      : `SOM-2026-${id.slice(-4).toUpperCase().replace(/[^0-9A-Z]/g, '0').padEnd(4, '0')}`;
    const docPath = `shipments/${id}`;
    const status = VALID_SHIPMENT_STATUSES.has(s.status) ? s.status : 'Pending';
    try {
      const ref = doc(db, 'shipments', id);
      const snap = await getDoc(ref);
      const baseFields = {
        id,
        trackingCode,
        ownerId: snap.exists() ? String(snap.data().ownerId || uid) : uid,
        origin: clampString(s.originCity, 2, 64, 'Muqdisho'),
        destination: clampString(s.destinationCity, 2, 64, 'Berbera'),
        status,
        progressPct: clampNumber(s.progressPct, 0, 100, 0),
        weightTons: clampNumber((s.cargoWeightKg || 10000) / 1000, 0.1, 500, 10),
        cargoSummary: clampString(s.cargoTitle, 2, 160, 'Commercial freight'),
        vehiclePlate: clampString(s.vehiclePlate, 0, 32, ''),
        driverName: clampString(s.driverName, 0, 80, ''),
        lat: clampNumber(s.currentCoords?.lat, -90, 90, 2.0469),
        lng: clampNumber(s.currentCoords?.lng, -180, 180, 45.3182),
        speedKmh: clampNumber(s.speedKmh, 0, 180, 0),
        heading: clampNumber(s.heading, 0, 360, 0),
        freightRateUsd: clampNumber(s.rateUsd, 0, 1000000, 0),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, { ...baseFields, createdAt: serverTimestamp() });
      } else {
        await setDoc(ref, { ...baseFields, createdAt: snap.data().createdAt }, { merge: false });
      }
      syncedShipmentIds.add(id);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  // 2. Vehicles
  const vehiclesBatch = data.vehicles.slice(0, 25);
  for (const v of vehiclesBatch) {
    const id = sanitizeId(v.id, 'veh');
    const docPath = `vehicles/${id}`;
    const mappedStatus =
      v.availability === 'On-Trip'
        ? 'On-Route'
        : VALID_VEHICLE_STATUSES.has(v.availability)
          ? v.availability
          : 'Available';
    try {
      const ref = doc(db, 'vehicles', id);
      const snap = await getDoc(ref);
      const baseFields = {
        id,
        ownerId: snap.exists() ? String(snap.data().ownerId || uid) : uid,
        plateNumber: clampString(v.plateNumber, 3, 24, 'SOM-0001'),
        vehicleType: clampString(v.vehicleType, 2, 48, 'Konteener 40ft'),
        carrierName: clampString(v.carrierName, 2, 100, 'Sahan Fleet'),
        capacityTons: clampNumber((v.capacityKg || 20000) / 1000, 0.5, 200, 25),
        status: mappedStatus,
        currentHub: clampString(v.currentHub, 2, 64, 'Muqdisho'),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, { ...baseFields, createdAt: serverTimestamp() });
      } else {
        await setDoc(ref, { ...baseFields, createdAt: snap.data().createdAt }, { merge: false });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  // 3. Load Requests
  const loadsBatch = data.loadRequests.slice(0, 25);
  for (const r of loadsBatch) {
    const id = sanitizeId(r.id, 'req');
    const docPath = `loadRequests/${id}`;
    const priority =
      r.priority === 'Cold Chain'
        ? 'Urgent'
        : VALID_PRIORITIES.has(r.priority)
          ? r.priority
          : 'Standard';
    const mappedLoadStatus =
      r.status === 'PendingReview'
        ? 'Pending Review'
        : r.status === 'Published'
          ? 'Approved & Open'
          : VALID_LOAD_STATUSES.has(r.status)
            ? r.status
            : 'Pending Review';
    try {
      const ref = doc(db, 'loadRequests', id);
      const snap = await getDoc(ref);
      const baseFields = {
        id,
        ownerId: snap.exists() ? String(snap.data().ownerId || uid) : uid,
        referenceCode: clampString(r.requestCode, 4, 32, `REQ-${id.slice(-4)}`),
        origin: clampString(r.originCity, 2, 64, 'Muqdisho'),
        destination: clampString(r.destinationCity, 2, 64, 'Hargeysa'),
        cargoType: clampString(r.cargoTitle, 2, 100, 'General cargo'),
        weightTons: clampNumber((r.weightKg || 12000) / 1000, 0.1, 500, 12),
        vehicleType: clampString(r.requiredVehicleType, 2, 48, 'Konteener 40ft'),
        priority,
        status: mappedLoadStatus,
        budgetUsd: clampNumber(r.offeredRateUsd, 0, 1000000, 1000),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, { ...baseFields, createdAt: serverTimestamp() });
      } else {
        await setDoc(ref, { ...baseFields, createdAt: snap.data().createdAt }, { merge: false });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  // 4. Inventory
  const invBatch = data.inventory.slice(0, 25);
  for (const item of invBatch) {
    const id = sanitizeId(item.id, 'inv');
    const docPath = `inventory/${id}`;
    try {
      const ref = doc(db, 'inventory', id);
      const snap = await getDoc(ref);
      const baseFields = {
        id,
        ownerId: snap.exists() ? String(snap.data().ownerId || uid) : uid,
        sku: clampString(item.sku, 2, 40, `SKU-${id.slice(-4)}`),
        name: clampString(item.name, 2, 120, 'Warehouse SKU'),
        category: clampString(item.category, 2, 64, 'General'),
        warehouseHub: clampString(item.hubCity, 2, 64, 'Muqdisho'),
        quantity: clampNumber(item.quantityOnHand, 0, 10000000, 0),
        reorderThreshold: clampNumber(item.reorderThreshold, 0, 10000000, 10),
        unit: clampString(item.unit, 1, 24, 'units'),
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        await setDoc(ref, { ...baseFields, createdAt: serverTimestamp() });
      } else {
        await setDoc(ref, { ...baseFields, createdAt: snap.data().createdAt }, { merge: false });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  // 5. Compact ePOD receipts (no base64 media; strictly linked to synced shipments)
  let epodsSynced = 0;
  for (const ep of data.epods.slice(0, 20)) {
    const shipmentId = sanitizeId(ep.shipmentId, 'ship');
    if (!syncedShipmentIds.has(shipmentId)) continue;
    const id = sanitizeId(ep.id, 'epod');
    const docPath = `epods/${id}`;
    const trackingCode = TRACKING_CODE_PATTERN.test(ep.trackingCode)
      ? ep.trackingCode
      : 'SOM-2026-0001';
    try {
      const ref = doc(db, 'epods', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          id,
          ownerId: uid,
          shipmentId,
          trackingCode,
          recipientName: clampString(ep.recipientName, 2, 100, 'Recipient'),
          verificationHash: clampString(ep.clientMutationId, 8, 128, `epod-sha-${id}`),
          gpsLat: clampNumber(ep.gpsCoords?.lat, -90, 90, 2.0469),
          gpsLng: clampNumber(ep.gpsCoords?.lng, -180, 180, 45.3182),
          notes: clampString(ep.deliveryNotes, 0, 400, ''),
          createdAt: serverTimestamp(),
        });
      }
      epodsSynced += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  // 6. Organization config (admins only; skip silently if non-admin)
  if (data.settings) {
    try {
      const orgRef = doc(db, 'organizations', 'default');
      await setDoc(orgRef, {
        orgId: 'default',
        companyName: clampString(data.settings.companyName, 2, 100, 'Sahan Xamuul Logistics'),
        headquartersCity: clampString(data.settings.headquartersCity, 2, 64, 'Muqdisho'),
        defaultLocale: VALID_LOCALES.has(data.settings.defaultLocale) ? data.settings.defaultLocale : 'en',
        currency: data.settings.currency === 'SOS' ? 'SOS' : 'USD',
        requireAdminApprovalForLoads: Boolean(data.settings.requireAdminApprovalForLoads),
        onlyIdleVehiclesCanApply: Boolean(data.settings.onlyIdleVehiclesCanApply),
        autoDispatchShipmentOnAccept: Boolean(data.settings.autoDispatchShipmentOnAccept),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-admin operators cannot overwrite organization settings (enforced by firestore.rules)
    }
  }

  return {
    shipments: shipmentsBatch.length,
    vehicles: vehiclesBatch.length,
    loadRequests: loadsBatch.length,
    inventory: invBatch.length,
    epods: epodsSynced,
    syncedAt: new Date().toISOString(),
  };
}

/**
 * Reads bounded counts of synced Cloud Firestore documents scoped strictly to ownerId.
 */
export async function fetchCloudRecordCounts(
  uid: string
): Promise<{ shipments: number; vehicles: number; loadRequests: number; inventory: number; epods: number }> {
  const safeUid = sanitizeId(uid, 'usr');
  const countCollection = async (colName: string): Promise<number> => {
    try {
      const q = query(collection(db, colName), where('ownerId', '==', safeUid), limit(50));
      const snap = await getDocs(q);
      return snap.size;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colName);
    }
  };

  const [shipments, vehicles, loadRequests, inventory, epods] = await Promise.all([
    countCollection('shipments'),
    countCollection('vehicles'),
    countCollection('loadRequests'),
    countCollection('inventory'),
    countCollection('epods'),
  ]);

  return { shipments, vehicles, loadRequests, inventory, epods };
}
