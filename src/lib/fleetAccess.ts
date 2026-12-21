import type {
  FleetVehicle,
  LoadRequest,
  PublicSystemUser,
  Shipment,
  VehicleApplication,
} from '../types/logistics.ts';

const BOOTSTRAP_ADMIN_EMAIL = 'meta.mainacount@gmail.com';

type MinimalUser = Pick<
  PublicSystemUser,
  'id' | 'fullName' | 'phone' | 'email' | 'roleId' | 'roleName' | 'linkedDriverId'
>;

export function isPrivilegedFleetBidder(
  user: MinimalUser | null | undefined,
  effectiveRoleId?: string,
  actualRoleId?: string
): boolean {
  if (!user) return false;
  if (user.email?.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) return true;
  const ids = [user.roleId, effectiveRoleId, actualRoleId];
  return ids.some((id) => id === 'role-super-admin' || id === 'role-ops-director');
}

export function isDriverRoleUser(
  user: MinimalUser | null | undefined,
  effectiveRoleId?: string,
  actualRoleId?: string
): boolean {
  if (!user) return false;
  if (isPrivilegedFleetBidder(user, effectiveRoleId, actualRoleId)) return false;
  const ids = [user.roleId, effectiveRoleId, actualRoleId];
  if (ids.some((id) => id === 'role-driver')) return true;
  return /driver|wade|darawal/i.test(user.roleName || '');
}

function normalizePhoneDigits(phone?: string): string {
  return (phone || '').replace(/\D/g, '');
}

/**
 * Returns vehicles assigned to this user.
 * If user.linkedDriverId is explicitly set, strictly match that single vehicle ID.
 * Otherwise, fall back to exact driver name match or phone digits match.
 */
export function getUserAssignedVehicles(
  user: MinimalUser | null | undefined,
  vehicles: FleetVehicle[]
): FleetVehicle[] {
  if (!user) return [];
  const linkedId = (user.linkedDriverId || '').trim();
  if (linkedId) {
    return vehicles.filter((v) => v.id === linkedId);
  }
  const fullName = (user.fullName || '').trim().toLowerCase();
  const userDigits = normalizePhoneDigits(user.phone);
  return vehicles.filter((v) => {
    const vName = (v.driverName || '').trim().toLowerCase();
    if (fullName && vName && vName === fullName) return true;
    if (userDigits.length >= 7) {
      const vDigits = normalizePhoneDigits(v.driverPhone);
      if (vDigits.length >= 7 && vDigits.slice(-7) === userDigits.slice(-7)) {
        return true;
      }
    }
    return false;
  });
}

export function isVehicleBusyOnTrip(
  vehicle: FleetVehicle,
  shipments: Shipment[]
): boolean {
  if (vehicle.availability !== 'Available') return true;
  if (vehicle.activeShipmentId) {
    const active = shipments.find((s) => s.id === vehicle.activeShipmentId);
    if (active && active.status !== 'Delivered') return true;
  }
  const vPlate = vehicle.plateNumber.trim().toLowerCase();
  return shipments.some(
    (s) =>
      s.status !== 'Delivered' &&
      (s.vehicleId === vehicle.id ||
        (vPlate.length > 0 && s.vehiclePlate.trim().toLowerCase() === vPlate))
  );
}

export function getUserApplicationForLoad(
  user: MinimalUser | null | undefined,
  loadRequest: LoadRequest,
  ownVehicleIds: ReadonlySet<string>
): VehicleApplication | undefined {
  if (!user) return undefined;
  const fullName = (user.fullName || '').trim().toLowerCase();
  return loadRequest.applications.find((app) => {
    if (app.submittedByUserId && app.submittedByUserId === user.id) return true;
    if (fullName && app.submittedBy.trim().toLowerCase() === fullName) return true;
    if (ownVehicleIds.has(app.vehicleId)) return true;
    return false;
  });
}

export function hasVehicleAppliedToLoad(
  vehicleId: string,
  loadRequest: LoadRequest
): boolean {
  return loadRequest.applications.some((app) => app.vehicleId === vehicleId);
}

export interface DriverLoadBoardAccess {
  canBidAnyVehicle: boolean;
  isDriverScoped: boolean;
  ownVehicles: FleetVehicle[];
  availableOwnVehicles: FleetVehicle[];
  busyOwnVehicles: FleetVehicle[];
  canSeeNewOpenLoads: boolean;
  blockedReason: 'none' | 'no_vehicle' | 'on_trip' | 'maintenance';
}

export function resolveDriverLoadBoardAccess(params: {
  user: MinimalUser | null | undefined;
  vehicles: FleetVehicle[];
  shipments: Shipment[];
  effectiveRoleId?: string;
  actualRoleId?: string;
}): DriverLoadBoardAccess {
  const { user, vehicles, shipments, effectiveRoleId, actualRoleId } = params;
  const canBidAnyVehicle = isPrivilegedFleetBidder(user, effectiveRoleId, actualRoleId);
  const isDriverScoped = isDriverRoleUser(user, effectiveRoleId, actualRoleId);
  const ownVehicles = getUserAssignedVehicles(user, vehicles);
  const availableOwnVehicles = ownVehicles.filter((v) => !isVehicleBusyOnTrip(v, shipments));
  const busyOwnVehicles = ownVehicles.filter((v) => isVehicleBusyOnTrip(v, shipments));

  if (canBidAnyVehicle) {
    return {
      canBidAnyVehicle: true,
      isDriverScoped: false,
      ownVehicles,
      availableOwnVehicles: vehicles.filter((v) => !isVehicleBusyOnTrip(v, shipments)),
      busyOwnVehicles: [],
      canSeeNewOpenLoads: true,
      blockedReason: 'none',
    };
  }

  // Strictly enforce Rule 3 for drivers (and anyone linked to a single vehicle):
  // New open loads are ONLY visible when their assigned vehicle is currently Available.
  const shouldGateByVehicle = isDriverScoped || ownVehicles.length > 0;
  if (!shouldGateByVehicle) {
    return {
      canBidAnyVehicle: false,
      isDriverScoped: false,
      ownVehicles: [],
      availableOwnVehicles: [],
      busyOwnVehicles: [],
      canSeeNewOpenLoads: true,
      blockedReason: 'none',
    };
  }

  if (ownVehicles.length === 0) {
    return {
      canBidAnyVehicle: false,
      isDriverScoped: true,
      ownVehicles: [],
      availableOwnVehicles: [],
      busyOwnVehicles: [],
      canSeeNewOpenLoads: false,
      blockedReason: 'no_vehicle',
    };
  }

  if (availableOwnVehicles.length === 0) {
    const hasMaintenance = ownVehicles.every((v) => v.availability === 'Maintenance');
    return {
      canBidAnyVehicle: false,
      isDriverScoped: true,
      ownVehicles,
      availableOwnVehicles: [],
      busyOwnVehicles,
      canSeeNewOpenLoads: false,
      blockedReason: hasMaintenance ? 'maintenance' : 'on_trip',
    };
  }

  return {
    canBidAnyVehicle: false,
    isDriverScoped: true,
    ownVehicles,
    availableOwnVehicles,
    busyOwnVehicles,
    canSeeNewOpenLoads: true,
    blockedReason: 'none',
  };
}
