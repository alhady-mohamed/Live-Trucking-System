import { auth, provisionStaffAuthAccount } from '../firebase.ts';
import type {
  AlertNotification,
  AlertRule,
  AlertTriggerEvent,
  CustomerCompany,
  EpodAttachment,
  EpodSubmission,
  FleetVehicle,
  InventoryItem,
  LoadPriority,
  LoadRequest,
  LogisticsDatabase,
  NotificationChannel,
  PublicSystemUser,
  RolePermissionMatrix,
  RolePreset,
  Shipment,
  ShipmentStatus,
  SomaliHub,
  SystemSettings,
  SystemUser,
  UserAccountStatus,
  VehicleApplication,
  VehicleAvailability,
  VehicleType,
} from '../types/logistics.ts';
import {
  appendAuditLog,
  appendHistoryAction,
  createClientBackupSnapshot,
  deleteUserRecordFromFirestore,
  getWorkspaceDb,
  newEntityId,
  readClientBackupRaw,
  restoreClientBackupSnapshot,
  saveWorkspaceSections,
  syncUserRecordToFirestore,
  toPublicUser,
  type WorkspaceSection,
} from './firestoreWorkspace.ts';
import {
  createEmptyMatrix,
  hasPermission,
  normalizePermissionMatrix,
} from './rbac.ts';
import {
  getUserApplicationForLoad,
  hasVehicleAppliedToLoad,
  isVehicleBusyOnTrip,
  resolveDriverLoadBoardAccess,
} from './fleetAccess.ts';
import {
  calculateBearing,
  getHubByName,
  haversineDistanceKm,
  interpolateCoords,
  resolveOperatingHubs,
  VEHICLE_TYPES,
} from './somaliaCorridors.ts';

export interface ActiveSession {
  user: PublicSystemUser;
  actualRole: RolePreset;
  effectiveRole: RolePreset;
}

let activeSession: ActiveSession | null = null;
let previewRoleId: string | null = null;

export function setWorkspaceSession(session: ActiveSession | null): void {
  activeSession = session;
}

export function getWorkspaceSession(): ActiveSession | null {
  return activeSession;
}

export function setWorkspacePreviewRole(roleId: string | null): void {
  previewRoleId = roleId;
}

function makeHttpError(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function requireSession(): ActiveSession {
  if (!activeSession || !auth.currentUser) {
    throw makeHttpError('Authentication required. Please sign in.', 401);
  }
  const dbState = getWorkspaceDb();
  const sessionEmail = activeSession.user.email.toLowerCase();
  const latestUserRecord = dbState.users.find(
    (u) => u.id === activeSession!.user.id || u.email.toLowerCase() === sessionEmail
  );
  if (latestUserRecord && (latestUserRecord.status === 'Locked' || latestUserRecord.status === 'Disabled')) {
    throw makeHttpError(
      `This account is ${latestUserRecord.status}. Contact your administrator.`,
      403
    );
  }
  const freshUser = latestUserRecord
    ? {
        ...activeSession.user,
        ...toPublicUser(latestUserRecord),
        fullName: latestUserRecord.fullName || activeSession.user.fullName,
        avatarUrl: latestUserRecord.avatarUrl,
      }
    : activeSession.user;
  const targetRoleId = latestUserRecord?.roleId || activeSession.actualRole.id;
  const rawActualRole =
    dbState.roles.find((r) => r.id === targetRoleId) ||
    dbState.roles[0] ||
    activeSession.actualRole;
  const actualRole: RolePreset = {
    ...rawActualRole,
    permissions: normalizePermissionMatrix(rawActualRole.permissions, rawActualRole.id),
  };
  let effectiveRole = actualRole;
  if (actualRole.id === 'role-super-admin' && previewRoleId) {
    const preview = dbState.roles.find((r) => r.id === previewRoleId);
    if (preview) {
      effectiveRole = {
        ...preview,
        permissions: normalizePermissionMatrix(preview.permissions, preview.id),
      };
    }
  } else if (actualRole.id !== 'role-super-admin' && previewRoleId) {
    previewRoleId = null;
  }
  activeSession = {
    ...activeSession,
    user: freshUser,
    actualRole,
    effectiveRole,
  };
  return activeSession;
}

function requirePerm(
  page: keyof RolePermissionMatrix,
  sub: string,
  action: 'read' | 'write' | 'update' | 'import' | 'export'
): ActiveSession {
  const session = requireSession();
  if (!hasPermission(session.effectiveRole.permissions, page, sub, action)) {
    throw makeHttpError('You do not have permission for this action.', 403);
  }
  return session;
}

function requireAnyPerm(
  checks: Array<[keyof RolePermissionMatrix, string, 'read' | 'write' | 'update' | 'import' | 'export']>
): ActiveSession {
  const session = requireSession();
  const allowed = checks.some(([page, sub, action]) =>
    hasPermission(session.effectiveRole.permissions, page, sub, action)
  );
  if (!allowed) {
    throw makeHttpError('You do not have permission for this action.', 403);
  }
  return session;
}

function emitNotificationsForEvent(
  dbState: LogisticsDatabase,
  params: {
    triggerEvent: AlertTriggerEvent;
    category: AlertNotification['category'];
    title: string;
    message: string;
    shipmentId?: string;
    trackingCode?: string;
    loadRequestId?: string;
  }
): boolean {
  const rules = dbState.alertRules.filter(
    (r) => r.enabled && r.triggerEvent === params.triggerEvent
  );
  const nowIso = new Date().toISOString();
  const channels: NotificationChannel[] =
    rules.length > 0
      ? Array.from(new Set(rules.flatMap((r) => r.channels)))
      : ['email'];

  for (const r of rules) {
    r.lastTriggeredAt = nowIso;
  }

  dbState.notifications.unshift({
    id: newEntityId('ntf'),
    category: params.category,
    channel: channels[0] || 'email',
    triggerEvent: params.triggerEvent,
    title: params.title,
    message: params.message,
    read: false,
    shipmentId: params.shipmentId,
    trackingCode: params.trackingCode,
    loadRequestId: params.loadRequestId,
    createdAt: nowIso,
  });
  if (dbState.notifications.length > 200) dbState.notifications.length = 200;
  return true;
}

function nextTrackingCode(dbState: LogisticsDatabase): string {
  const year = new Date().getFullYear();
  for (let i = 0; i < 20; i++) {
    const code = `SOM-${year}-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!dbState.shipments.some((s) => s.trackingCode === code)) return code;
  }
  return `SOM-${year}-${String(Date.now()).slice(-4)}`;
}

function nextRequestCode(dbState: LogisticsDatabase): string {
  const year = new Date().getFullYear();
  const n = 100 + dbState.loadRequests.length + Math.floor(Math.random() * 90);
  return `RAR-${year}-${n}`;
}

function parseBody(options?: RequestInit): Record<string, unknown> {
  if (!options?.body) return {};
  if (typeof options.body === 'string') {
    try {
      return JSON.parse(options.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

function num(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function str(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

function buildAnalyticsSummary(dbState: LogisticsDatabase) {
  const shipments = dbState.shipments;
  const totalShipments = shipments.length;
  const delivered = shipments.filter((s) => s.status === 'Delivered');
  const delayed = shipments.filter((s) => s.status === 'Delayed');
  const onTimeDeliveryPct =
    totalShipments > 0
      ? Math.round(((totalShipments - delayed.length) / totalShipments) * 100)
      : 100;
  const avgTransitHours =
    totalShipments > 0
      ? Math.round(
          shipments.reduce((acc, s) => acc + Math.max(1, s.etaHours || 6), 0) /
            totalShipments
        )
      : 0;
  const totalTonnage = Number(
    (shipments.reduce((acc, s) => acc + (s.cargoWeightKg || 0), 0) / 1000).toFixed(1)
  );
  const moving = shipments.filter((s) => s.speedKmh > 0);
  const avgFleetSpeedKmh =
    moving.length > 0
      ? Math.round(moving.reduce((acc, s) => acc + s.speedKmh, 0) / moving.length)
      : 0;
  const epodCoveragePct =
    delivered.length > 0
      ? Math.round(
          (delivered.filter((s) => s.epodVerified).length / delivered.length) * 100
        )
      : 100;

  const carrierMap = new Map<
    string,
    {
      carrierName: string;
      loads: number;
      delivered: number;
      delayed: number;
      tonnage: number;
      revenueUsd: number;
    }
  >();

  for (const s of shipments) {
    const key = s.carrierName || 'Independent Carrier';
    const curr = carrierMap.get(key) || {
      carrierName: key,
      loads: 0,
      delivered: 0,
      delayed: 0,
      tonnage: 0,
      revenueUsd: 0,
    };
    curr.loads += 1;
    if (s.status === 'Delivered') curr.delivered += 1;
    if (s.status === 'Delayed') curr.delayed += 1;
    curr.tonnage += (s.cargoWeightKg || 0) / 1000;
    curr.revenueUsd += s.rateUsd || 0;
    carrierMap.set(key, curr);
  }

  const carrierScorecard = Array.from(carrierMap.values()).map((c) => ({
    ...c,
    tonnage: Number(c.tonnage.toFixed(1)),
    onTimeRate: c.loads > 0 ? Math.round(((c.loads - c.delayed) / c.loads) * 100) : 100,
  }));

  return {
    kpis: {
      totalShipments,
      onTimeDeliveryPct,
      avgTransitHours,
      totalTonnage,
      avgFleetSpeedKmh,
      epodCoveragePct,
    },
    carrierScorecard,
    shipments,
  };
}

function createShipmentFromPayload(
  dbState: LogisticsDatabase,
  body: Record<string, unknown>,
  actorName: string
): Shipment {
  const nowIso = new Date().toISOString();
  const hubs = dbState.settings.operatingHubs;
  const originHub = getHubByName(str(body.originCity, 'Berbera'), hubs);
  const destHub = getHubByName(str(body.destinationCity, 'Hargeysa'), hubs);
  const vehicle = body.vehicleId
    ? dbState.vehicles.find((v) => v.id === str(body.vehicleId))
    : undefined;
  const customer = body.customerId
    ? dbState.customers.find((c) => c.id === str(body.customerId))
    : undefined;
  const distanceKm = haversineDistanceKm(originHub, destHub);
  const status = (['Pending', 'Dispatched', 'In-Transit', 'Delayed', 'Delivered'].includes(
    str(body.status)
  )
    ? str(body.status)
    : vehicle
    ? 'Dispatched'
    : 'Pending') as ShipmentStatus;
  const progressPct = Math.max(0, Math.min(100, num(body.progressPct, status === 'Delivered' ? 100 : status === 'Dispatched' ? 5 : 0)));
  const currentCoords = interpolateCoords(originHub, destHub, progressPct);
  const nextCoords = interpolateCoords(originHub, destHub, Math.min(100, progressPct + 5));
  const heading = calculateBearing(currentCoords, nextCoords);
  const speedKmh = status === 'In-Transit' ? num(body.speedKmh, 56) : status === 'Dispatched' ? num(body.speedKmh, 40) : 0;
  const etaHours = status === 'Delivered' ? 0 : Math.max(1, Math.round((distanceKm * (1 - progressPct / 100)) / 52));
  const id = newEntityId('shp');

  const shipment: Shipment = {
    id,
    trackingCode: str(body.trackingCode) || nextTrackingCode(dbState),
    customerId: customer?.id || (str(body.customerId) || undefined),
    customerName: customer?.companyName || str(body.customerName, 'Walk-in Shipper'),
    cargoTitle: str(body.cargoTitle, 'General Freight Cargo'),
    cargoWeightKg: Math.max(1, num(body.cargoWeightKg, 1000)),
    packageCount: Math.max(1, Math.round(num(body.packageCount, 1))),
    priority: (['Standard', 'Priority', 'Cold Chain'].includes(str(body.priority))
      ? str(body.priority)
      : 'Standard') as LoadPriority,
    originCity: originHub.name,
    destinationCity: destHub.name,
    originCoords: { lat: originHub.lat, lng: originHub.lng },
    destinationCoords: { lat: destHub.lat, lng: destHub.lng },
    currentCoords,
    heading,
    speedKmh,
    progressPct,
    distanceKm,
    etaHours,
    etaIso: new Date(Date.now() + etaHours * 3600 * 1000).toISOString(),
    status,
    vehicleId: vehicle?.id,
    vehiclePlate: str(body.vehiclePlate, vehicle?.plateNumber || 'UNASSIGNED'),
    vehicleType: (VEHICLE_TYPES.includes(str(body.vehicleType) as VehicleType)
      ? str(body.vehicleType)
      : vehicle?.vehicleType || 'Xamuul Weyn 20T') as VehicleType,
    driverName: str(body.driverName, vehicle?.driverName || 'Assigned Driver'),
    driverPhone: str(body.driverPhone, vehicle?.driverPhone || '+252 63 000 0000'),
    carrierName: str(body.carrierName, vehicle?.carrierName || 'Sahan Express Fleet'),
    rateUsd: Math.max(0, num(body.rateUsd, 1000)),
    epodVerified: status === 'Delivered',
    milestones: [
      {
        id: `${id}-m1`,
        status,
        location: `${originHub.name} Freight Terminal`,
        note: str(body.note, 'Shipment created and registered in dispatch system.'),
        timestamp: nowIso,
        actor: actorName,
      },
    ],
    telemetryHistory: [
      {
        lat: currentCoords.lat,
        lng: currentCoords.lng,
        speedKmh,
        heading,
        timestamp: nowIso,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (vehicle && status !== 'Delivered') {
    vehicle.availability = 'On-Trip';
    vehicle.activeShipmentId = shipment.id;
  }
  if (customer) {
    customer.totalLoads = (customer.totalLoads || 0) + 1;
  }

  return shipment;
}

export async function handleLocalApiRequest<T>(
  rawPath: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const cleanPath = rawPath.split('?')[0];
  const body = parseBody(options);
  const dbState = getWorkspaceDb();
  const nowIso = new Date().toISOString();

  // ---------------- PUBLIC TRACKING (NO LOGIN) ----------------
  const trackingMatch = cleanPath.match(/^\/api\/tracking\/([^/]+)$/);
  if (method === 'GET' && trackingMatch) {
    const code = decodeURIComponent(trackingMatch[1]).trim().toUpperCase();
    const s = dbState.shipments.find((sh) => sh.trackingCode.toUpperCase() === code);
    if (!s) {
      throw makeHttpError(`Shipment ${code} not found.`, 404);
    }
    const epod = dbState.epods.find((e) => e.shipmentId === s.id);
    return {
      trackingCode: s.trackingCode,
      status: s.status,
      priority: s.priority,
      cargoTitle: s.cargoTitle,
      packageCount: s.packageCount,
      cargoWeightKg: s.cargoWeightKg,
      originCity: s.originCity,
      destinationCity: s.destinationCity,
      originCoords: s.originCoords,
      destinationCoords: s.destinationCoords,
      currentCoords: s.currentCoords,
      heading: s.heading,
      speedKmh: s.speedKmh,
      progressPct: s.progressPct,
      distanceKm: s.distanceKm,
      etaHours: s.etaHours,
      etaIso: s.etaIso,
      delayReason: s.delayReason || null,
      vehicleType: s.vehicleType,
      carrierName: s.carrierName,
      epodVerified: s.epodVerified,
      epodSubmittedAt: epod?.submittedAt || null,
      milestones: s.milestones.map(({ id, status, location, note, timestamp }) => ({
        id,
        status,
        location,
        note,
        timestamp,
      })),
      updatedAt: s.updatedAt,
      companyName: dbState.settings.companyName,
      hotlinePhone: dbState.settings.hotlinePhone,
    } as T;
  }

  // ---------------- AUTH ----------------
  if (method === 'GET' && cleanPath === '/api/auth/status') {
    return {
      bootstrapped: true,
      envPasscodeActive: false,
      companyName: dbState.settings.companyName,
      defaultLocale: dbState.settings.defaultLocale,
      backupEncryptionEnabled: false,
    } as T;
  }

  if (method === 'GET' && cleanPath === '/api/auth/me') {
    const session = requireSession();
    return {
      user: session.user,
      actualRole: session.actualRole,
      role: session.effectiveRole,
      roles: dbState.roles,
      settings: dbState.settings,
    } as T;
  }

  // ---------------- SHIPMENTS ----------------
  if (method === 'GET' && cleanPath === '/api/shipments') {
    requirePerm('map', 'live_tracking', 'read');
    return { shipments: dbState.shipments } as T;
  }

  if (method === 'POST' && cleanPath === '/api/shipments') {
    const session = requirePerm('map', 'live_tracking', 'write');
    const shipment = createShipmentFromPayload(dbState, body, session.user.fullName);
    dbState.shipments.unshift(shipment);
    emitNotificationsForEvent(dbState, {
      triggerEvent: shipment.status === 'Delivered' ? 'Delivered' : shipment.status === 'Delayed' ? 'Delayed' : 'Dispatched',
      category: 'shipment',
      title: `Shipment Created — ${shipment.trackingCode}`,
      message: `${shipment.originCity} → ${shipment.destinationCity}: ${shipment.cargoTitle}`,
      shipmentId: shipment.id,
      trackingCode: shipment.trackingCode,
    });
    appendHistoryAction(dbState, {
      module: 'Dispatch',
      action: 'SHIPMENT_CREATED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: shipment.trackingCode,
      summary: `Created shipment ${shipment.trackingCode} (${shipment.originCity} → ${shipment.destinationCity}).`,
    });
    appendAuditLog(dbState, {
      actionType: 'CREATE',
      status: 'Success',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: `shipments/${shipment.trackingCode}`,
      summary: `Dispatched ${shipment.trackingCode}.`,
    });
    saveWorkspaceSections(dbState, [
      'shipments',
      'vehicles',
      'customers',
      'notifications',
      'alertRules',
      'historyActions',
      'auditLogs',
    ]);
    return { shipment } as T;
  }

  const shipStatusMatch = cleanPath.match(/^\/api\/shipments\/([^/]+)\/status$/);
  if (method === 'PATCH' && shipStatusMatch) {
    const session = requirePerm('map', 'live_tracking', 'update');
    const id = decodeURIComponent(shipStatusMatch[1]);
    const shipment = dbState.shipments.find((s) => s.id === id);
    if (!shipment) throw makeHttpError('Shipment not found.', 404);
    const nextStatus = str(body.status, shipment.status) as ShipmentStatus;
    shipment.status = nextStatus;
    if (body.delayReason !== undefined) {
      shipment.delayReason = str(body.delayReason) || undefined;
    }
    if (nextStatus === 'Delivered') {
      shipment.progressPct = 100;
      shipment.speedKmh = 0;
      shipment.etaHours = 0;
      shipment.currentCoords = { ...shipment.destinationCoords };
      const veh = dbState.vehicles.find((v) => v.id === shipment.vehicleId);
      if (veh) {
        veh.availability = 'Available';
        veh.currentHub = shipment.destinationCity;
        veh.activeShipmentId = undefined;
      }
    } else if (nextStatus === 'Delayed') {
      shipment.speedKmh = 0;
    } else if (nextStatus === 'In-Transit' && shipment.speedKmh === 0) {
      shipment.speedKmh = 56;
    }
    shipment.updatedAt = nowIso;
    shipment.milestones.push({
      id: newEntityId('ms'),
      status: nextStatus,
      location: str(body.location, `${shipment.originCity} → ${shipment.destinationCity}`),
      note: str(body.note, `Status updated to ${nextStatus}.`),
      timestamp: nowIso,
      actor: session.user.fullName,
    });
    emitNotificationsForEvent(dbState, {
      triggerEvent: nextStatus,
      category: 'shipment',
      title: `Status Update (${nextStatus}) — ${shipment.trackingCode}`,
      message: str(body.note, shipment.delayReason || `Shipment moved to ${nextStatus}.`),
      shipmentId: shipment.id,
      trackingCode: shipment.trackingCode,
    });
    appendHistoryAction(dbState, {
      module: 'Dispatch',
      action: 'STATUS_UPDATED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: shipment.trackingCode,
      summary: `Updated ${shipment.trackingCode} status to ${nextStatus}.`,
    });
    saveWorkspaceSections(dbState, [
      'shipments',
      'vehicles',
      'notifications',
      'alertRules',
      'historyActions',
    ]);
    return { shipment } as T;
  }

  if (method === 'POST' && cleanPath === '/api/telemetry/ingest') {
    requirePerm('map', 'telemetry_sim', 'write');
    const shipment = dbState.shipments.find((s) => s.id === str(body.shipmentId));
    if (!shipment) throw makeHttpError('Shipment not found.', 404);
    const lat = num(body.lat, shipment.currentCoords.lat);
    const lng = num(body.lng, shipment.currentCoords.lng);
    const speedKmh = Math.max(0, Math.min(160, num(body.speedKmh, shipment.speedKmh)));
    shipment.currentCoords = { lat, lng };
    shipment.speedKmh = speedKmh;
    shipment.heading = num(body.heading, shipment.heading);
    shipment.updatedAt = nowIso;
    shipment.telemetryHistory.push({
      lat,
      lng,
      speedKmh,
      heading: shipment.heading,
      timestamp: nowIso,
    });
    if (shipment.telemetryHistory.length > 40) {
      shipment.telemetryHistory = shipment.telemetryHistory.slice(-40);
    }
    saveWorkspaceSections(dbState, ['shipments']);
    return { shipment } as T;
  }

  if (method === 'POST' && cleanPath === '/api/telemetry/simulate-tick') {
    requirePerm('map', 'telemetry_sim', 'update');
    let updatedCount = 0;
    for (const s of dbState.shipments) {
      if (s.status !== 'In-Transit' && s.status !== 'Dispatched') continue;
      const nextProgress = Math.min(100, s.progressPct + 6);
      const curr = interpolateCoords(s.originCoords, s.destinationCoords, nextProgress);
      const ahead = interpolateCoords(
        s.originCoords,
        s.destinationCoords,
        Math.min(100, nextProgress + 5)
      );
      s.progressPct = nextProgress;
      s.currentCoords = curr;
      s.heading = calculateBearing(curr, ahead);
      s.speedKmh = nextProgress >= 100 ? 0 : Math.round(48 + Math.random() * 24);
      const remainingKm = Math.max(0, s.distanceKm * (1 - nextProgress / 100));
      s.etaHours = nextProgress >= 100 ? 0 : Math.max(1, Math.round(remainingKm / 55));
      s.etaIso = new Date(Date.now() + s.etaHours * 3600 * 1000).toISOString();
      if (s.status === 'Dispatched') s.status = 'In-Transit';
      s.updatedAt = nowIso;
      s.telemetryHistory.push({
        lat: curr.lat,
        lng: curr.lng,
        speedKmh: s.speedKmh,
        heading: s.heading,
        timestamp: nowIso,
      });
      if (s.telemetryHistory.length > 40) {
        s.telemetryHistory = s.telemetryHistory.slice(-40);
      }
      updatedCount += 1;
    }
    saveWorkspaceSections(dbState, ['shipments']);
    return { updatedCount } as T;
  }

  // ---------------- CUSTOMERS ----------------
  if (method === 'GET' && cleanPath === '/api/customers') {
    requirePerm('customers', 'directory', 'read');
    return { customers: dbState.customers } as T;
  }

  if (method === 'POST' && cleanPath === '/api/customers') {
    const session = requirePerm('customers', 'directory', 'write');
    const customer: CustomerCompany = {
      id: newEntityId('cust'),
      companyName: str(body.companyName, 'New Company'),
      registrationCode: str(body.registrationCode) || `SOM-${Math.floor(1000 + Math.random() * 9000)}`,
      contactName: str(body.contactName, 'Operations Contact'),
      email: str(body.email, 'contact@company.so'),
      phone: str(body.phone, '+252 63 000 0000'),
      city: str(body.city, 'Muqdisho'),
      industry: str(body.industry, 'General Trading'),
      verified: Boolean(body.verified),
      totalLoads: 0,
      createdAt: nowIso,
    };
    dbState.customers.unshift(customer);
    appendHistoryAction(dbState, {
      module: 'Customers',
      action: 'CUSTOMER_CREATED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: customer.registrationCode,
      summary: `Registered customer company ${customer.companyName}.`,
    });
    saveWorkspaceSections(dbState, ['customers', 'historyActions']);
    return { customer } as T;
  }

  const custVerifyMatch = cleanPath.match(/^\/api\/customers\/([^/]+)\/verify$/);
  if (method === 'PATCH' && custVerifyMatch) {
    const session = requirePerm('customers', 'directory', 'update');
    const customer = dbState.customers.find((c) => c.id === decodeURIComponent(custVerifyMatch[1]));
    if (!customer) throw makeHttpError('Customer not found.', 404);
    customer.verified = body.verified !== undefined ? Boolean(body.verified) : !customer.verified;
    appendHistoryAction(dbState, {
      module: 'Customers',
      action: 'CUSTOMER_VERIFIED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: customer.registrationCode,
      summary: `Marked ${customer.companyName} as ${customer.verified ? 'verified' : 'unverified'}.`,
    });
    saveWorkspaceSections(dbState, ['customers', 'historyActions']);
    return { customer } as T;
  }

  const custIdMatch = cleanPath.match(/^\/api\/customers\/([^/]+)$/);
  if (custIdMatch && method === 'PATCH') {
    requirePerm('customers', 'directory', 'update');
    const customer = dbState.customers.find((c) => c.id === decodeURIComponent(custIdMatch[1]));
    if (!customer) throw makeHttpError('Customer not found.', 404);
    if (body.companyName !== undefined) customer.companyName = str(body.companyName, customer.companyName);
    if (body.registrationCode !== undefined) customer.registrationCode = str(body.registrationCode, customer.registrationCode);
    if (body.contactName !== undefined) customer.contactName = str(body.contactName, customer.contactName);
    if (body.email !== undefined) customer.email = str(body.email, customer.email);
    if (body.phone !== undefined) customer.phone = str(body.phone, customer.phone);
    if (body.city !== undefined) customer.city = str(body.city, customer.city);
    if (body.industry !== undefined) customer.industry = str(body.industry, customer.industry);
    if (body.verified !== undefined) customer.verified = Boolean(body.verified);
    saveWorkspaceSections(dbState, ['customers']);
    return { customer } as T;
  }

  if (custIdMatch && method === 'DELETE') {
    requirePerm('customers', 'directory', 'update');
    const id = decodeURIComponent(custIdMatch[1]);
    dbState.customers = dbState.customers.filter((c) => c.id !== id);
    saveWorkspaceSections(dbState, ['customers']);
    return { ok: true } as T;
  }

  // ---------------- LOAD REQUESTS ----------------
  if (method === 'GET' && cleanPath === '/api/load-requests') {
    const session = requireSession();
    const access = resolveDriverLoadBoardAccess({
      user: session.user,
      vehicles: dbState.vehicles,
      shipments: dbState.shipments,
      effectiveRoleId: session.effectiveRole.id,
      actualRoleId: session.actualRole.id,
    });
    if (access.isDriverScoped && !access.canSeeNewOpenLoads) {
      const ownIds = new Set(access.ownVehicles.map((v) => v.id));
      // Hide new open (Published) loads while the driver's vehicle is busy or unassigned.
      // Keep only Assigned loads tied to this driver's own vehicle or loads they already submitted on.
      const filtered = dbState.loadRequests.filter((lr) => {
        if (lr.status === 'Published') return false;
        if (lr.status === 'Assigned') {
          return lr.applications.some(
            (a) =>
              a.status === 'Accepted' &&
              (ownIds.has(a.vehicleId) || a.submittedByUserId === session.user.id)
          );
        }
        return false;
      });
      return { loadRequests: filtered } as T;
    }
    return { loadRequests: dbState.loadRequests } as T;
  }

  if (method === 'POST' && cleanPath === '/api/load-requests') {
    const session = requireSession();
    const customer = body.customerId
      ? dbState.customers.find((c) => c.id === str(body.customerId))
      : undefined;
    const reqItem: LoadRequest = {
      id: newEntityId('lr'),
      requestCode: nextRequestCode(dbState),
      customerId: customer?.id || str(body.customerId, 'cust-1'),
      customerName: customer?.companyName || str(body.customerName, session.user.fullName),
      originCity: str(body.originCity, 'Berbera'),
      destinationCity: str(body.destinationCity, 'Hargeysa'),
      cargoTitle: str(body.cargoTitle, 'Commercial Freight'),
      cargoDescription: str(body.cargoDescription),
      packageCount: Math.max(1, Math.round(num(body.packageCount, 1))),
      weightKg: Math.max(1, num(body.weightKg, 1000)),
      requiredVehicleType: (VEHICLE_TYPES.includes(str(body.requiredVehicleType) as VehicleType)
        ? str(body.requiredVehicleType)
        : 'Xamuul Weyn 20T') as VehicleType,
      priority: (['Standard', 'Priority', 'Cold Chain'].includes(str(body.priority))
        ? str(body.priority)
        : 'Standard') as LoadPriority,
      offeredRateUsd: Math.max(0, num(body.offeredRateUsd, 1000)),
      pickupDate: str(body.pickupDate, nowIso.slice(0, 10)),
      status: dbState.settings.requireAdminApprovalForLoads ? 'PendingReview' : 'Published',
      applications: [],
      createdBy: session.user.fullName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    dbState.loadRequests.unshift(reqItem);
    emitNotificationsForEvent(dbState, {
      triggerEvent: 'Pending',
      category: 'workflow',
      title: `New Load Request — ${reqItem.requestCode}`,
      message: `${reqItem.customerName}: ${reqItem.originCity} → ${reqItem.destinationCity}`,
      loadRequestId: reqItem.id,
    });
    saveWorkspaceSections(dbState, ['loadRequests', 'notifications', 'alertRules']);
    return { loadRequest: reqItem } as T;
  }

  const lrReviewMatch = cleanPath.match(/^\/api\/load-requests\/([^/]+)\/review$/);
  if (method === 'PATCH' && lrReviewMatch) {
    const session = requirePerm('customers', 'submissions', 'update');
    const lr = dbState.loadRequests.find((r) => r.id === decodeURIComponent(lrReviewMatch[1]));
    if (!lr) throw makeHttpError('Load request not found.', 404);
    const decision = str(body.decision || body.status);
    lr.status = decision === 'Reject' || decision === 'Rejected' ? 'Rejected' : 'Published';
    lr.reviewNote = str(body.note || body.reviewNote) || undefined;
    lr.reviewedBy = session.user.fullName;
    lr.updatedAt = nowIso;
    appendHistoryAction(dbState, {
      module: 'Marketplace',
      action: lr.status === 'Published' ? 'LOAD_PUBLISHED' : 'LOAD_REJECTED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: lr.requestCode,
      summary: `${lr.status} load request ${lr.requestCode}.`,
    });
    saveWorkspaceSections(dbState, ['loadRequests', 'historyActions']);
    return { loadRequest: lr } as T;
  }

  const lrApplyMatch = cleanPath.match(/^\/api\/load-requests\/([^/]+)\/apply$/);
  if (method === 'POST' && lrApplyMatch) {
    const session = requirePerm('fleet', 'load_board', 'write');
    const lr = dbState.loadRequests.find((r) => r.id === decodeURIComponent(lrApplyMatch[1]));
    if (!lr) throw makeHttpError('Load request not found.', 404);
    if (lr.status !== 'Published') {
      throw makeHttpError('This load request is no longer open for bidding.', 400);
    }

    const access = resolveDriverLoadBoardAccess({
      user: session.user,
      vehicles: dbState.vehicles,
      shipments: dbState.shipments,
      effectiveRoleId: session.effectiveRole.id,
      actualRoleId: session.actualRole.id,
    });
    const ownIds = new Set(access.ownVehicles.map((v) => v.id));

    // Rule 3: Busy or unassigned drivers cannot apply to new loads
    if (access.isDriverScoped && !access.canSeeNewOpenLoads) {
      throw makeHttpError(
        'Your vehicle is not currently available for new loads. Complete your active trip first.',
        403
      );
    }

    const veh = dbState.vehicles.find((v) => v.id === str(body.vehicleId));
    if (!veh) throw makeHttpError('Selected vehicle not found.', 404);

    // Rule 2: Only Operations Directors and Admins can apply with any vehicle
    if (!access.canBidAnyVehicle && !ownIds.has(veh.id)) {
      throw makeHttpError('You can only apply using your own assigned vehicle.', 403);
    }

    // Rule 1: One application per load only (per vehicle for everyone, and strictly once per non-admin user)
    if (hasVehicleAppliedToLoad(veh.id, lr)) {
      throw makeHttpError(
        `Vehicle ${veh.plateNumber} has already submitted an application for ${lr.requestCode}.`,
        409
      );
    }
    if (!access.canBidAnyVehicle) {
      const priorApp = getUserApplicationForLoad(session.user, lr, ownIds);
      if (priorApp) {
        throw makeHttpError(
          `You have already submitted an application for ${lr.requestCode}. Only one request per load is allowed.`,
          409
        );
      }
    }

    if (
      (dbState.settings.onlyIdleVehiclesCanApply || access.isDriverScoped) &&
      isVehicleBusyOnTrip(veh, dbState.shipments)
    ) {
      throw makeHttpError(`Vehicle ${veh.plateNumber} is currently ${veh.availability}.`, 400);
    }
    const app: VehicleApplication = {
      id: newEntityId('app'),
      loadRequestId: lr.id,
      vehicleId: veh.id,
      vehiclePlate: veh.plateNumber,
      vehicleType: veh.vehicleType,
      driverName: veh.driverName,
      driverPhone: veh.driverPhone,
      carrierName: veh.carrierName,
      proposedRateUsd: num(body.proposedRateUsd, lr.offeredRateUsd),
      estimatedHours: Math.max(1, num(body.estimatedHours, 8)),
      note: str(body.note),
      status: 'Pending',
      submittedBy: session.user.fullName,
      submittedByUserId: session.user.id,
      createdAt: nowIso,
    };
    lr.applications.push(app);
    lr.updatedAt = nowIso;
    saveWorkspaceSections(dbState, ['loadRequests']);
    return { loadRequest: lr, application: app } as T;
  }

  const lrAcceptMatch = cleanPath.match(
    /^\/api\/load-requests\/([^/]+)\/applications\/([^/]+)\/accept$/
  );
  if (method === 'POST' && lrAcceptMatch) {
    const session = requireSession();
    const lr = dbState.loadRequests.find((r) => r.id === decodeURIComponent(lrAcceptMatch[1]));
    if (!lr) throw makeHttpError('Load request not found.', 404);
    const appId = decodeURIComponent(lrAcceptMatch[2]);
    const accepted = lr.applications.find((a) => a.id === appId);
    if (!accepted) throw makeHttpError('Application not found.', 404);
    for (const a of lr.applications) {
      a.status = a.id === appId ? 'Accepted' : 'Declined';
    }
    lr.status = 'Assigned';
    lr.updatedAt = nowIso;

    let shipment: Shipment | undefined;
    const touched: WorkspaceSection[] = ['loadRequests', 'historyActions'];
    if (dbState.settings.autoDispatchShipmentOnAccept) {
      shipment = createShipmentFromPayload(
        dbState,
        {
          customerId: lr.customerId,
          customerName: lr.customerName,
          cargoTitle: lr.cargoTitle,
          cargoWeightKg: lr.weightKg,
          packageCount: lr.packageCount,
          priority: lr.priority,
          originCity: lr.originCity,
          destinationCity: lr.destinationCity,
          vehicleId: accepted.vehicleId,
          vehiclePlate: accepted.vehiclePlate,
          vehicleType: accepted.vehicleType,
          driverName: accepted.driverName,
          driverPhone: accepted.driverPhone,
          carrierName: accepted.carrierName,
          rateUsd: accepted.proposedRateUsd,
          status: 'Dispatched',
          note: `Auto-dispatched from load request ${lr.requestCode}.`,
        },
        session.user.fullName
      );
      shipment.linkedLoadRequestId = lr.id;
      lr.linkedShipmentId = shipment.id;
      lr.linkedTrackingCode = shipment.trackingCode;
      dbState.shipments.unshift(shipment);
      touched.push('shipments', 'vehicles', 'customers');
    }
    appendHistoryAction(dbState, {
      module: 'Marketplace',
      action: 'APPLICATION_ACCEPTED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: lr.requestCode,
      summary: `Accepted ${accepted.vehiclePlate} for ${lr.requestCode}.`,
    });
    saveWorkspaceSections(dbState, touched);
    return { loadRequest: lr, shipment } as T;
  }

  // ---------------- VEHICLES ----------------
  if (method === 'GET' && cleanPath === '/api/vehicles') {
    requireSession();
    return { vehicles: dbState.vehicles } as T;
  }

  if (method === 'POST' && cleanPath === '/api/vehicles') {
    const session = requirePerm('fleet', 'registry', 'write');
    const vehicle: FleetVehicle = {
      id: newEntityId('veh'),
      plateNumber: str(body.plateNumber, 'SL-0000-X').toUpperCase(),
      trailerNumber: str(body.trailerNumber) || undefined,
      vehicleType: (VEHICLE_TYPES.includes(str(body.vehicleType) as VehicleType)
        ? str(body.vehicleType)
        : 'Xamuul Weyn 20T') as VehicleType,
      capacityKg: Math.max(500, num(body.capacityKg, 20000)),
      driverName: str(body.driverName, 'Driver'),
      driverPhone: str(body.driverPhone, '+252 63 000 0000'),
      carrierName: str(body.carrierName, 'Sahan Express Fleet'),
      homeHub: str(body.homeHub, 'Muqdisho'),
      currentHub: str(body.currentHub, str(body.homeHub, 'Muqdisho')),
      availability: (['Available', 'On-Trip', 'Maintenance'].includes(str(body.availability))
        ? str(body.availability)
        : 'Available') as VehicleAvailability,
      gpsDeviceId: str(body.gpsDeviceId) || `GPS-${Math.floor(1000 + Math.random() * 9000)}`,
      lastServiceDate: str(body.lastServiceDate, nowIso.slice(0, 10)),
      createdAt: nowIso,
    };
    dbState.vehicles.unshift(vehicle);
    appendHistoryAction(dbState, {
      module: 'Fleet',
      action: 'VEHICLE_ADDED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: vehicle.plateNumber,
      summary: `Added vehicle ${vehicle.plateNumber} (${vehicle.vehicleType}).`,
    });
    saveWorkspaceSections(dbState, ['vehicles', 'historyActions']);
    return { vehicle } as T;
  }

  const vehIdMatch = cleanPath.match(/^\/api\/vehicles\/([^/]+)$/);
  if (vehIdMatch && method === 'PATCH') {
    requirePerm('fleet', 'registry', 'update');
    const v = dbState.vehicles.find((x) => x.id === decodeURIComponent(vehIdMatch[1]));
    if (!v) throw makeHttpError('Vehicle not found.', 404);
    if (body.plateNumber !== undefined) v.plateNumber = str(body.plateNumber, v.plateNumber).toUpperCase();
    if (body.trailerNumber !== undefined) v.trailerNumber = str(body.trailerNumber) || undefined;
    if (body.vehicleType !== undefined && VEHICLE_TYPES.includes(str(body.vehicleType) as VehicleType)) {
      v.vehicleType = str(body.vehicleType) as VehicleType;
    }
    if (body.capacityKg !== undefined) v.capacityKg = Math.max(500, num(body.capacityKg, v.capacityKg));
    if (body.driverName !== undefined) v.driverName = str(body.driverName, v.driverName);
    if (body.driverPhone !== undefined) v.driverPhone = str(body.driverPhone, v.driverPhone);
    if (body.carrierName !== undefined) v.carrierName = str(body.carrierName, v.carrierName);
    if (body.homeHub !== undefined) v.homeHub = str(body.homeHub, v.homeHub);
    if (body.currentHub !== undefined) v.currentHub = str(body.currentHub, v.currentHub);
    if (body.availability !== undefined && ['Available', 'On-Trip', 'Maintenance'].includes(str(body.availability))) {
      v.availability = str(body.availability) as VehicleAvailability;
    }
    if (body.gpsDeviceId !== undefined) v.gpsDeviceId = str(body.gpsDeviceId, v.gpsDeviceId);
    if (body.lastServiceDate !== undefined) v.lastServiceDate = str(body.lastServiceDate, v.lastServiceDate);
    saveWorkspaceSections(dbState, ['vehicles']);
    return { vehicle: v } as T;
  }

  if (vehIdMatch && method === 'DELETE') {
    requirePerm('fleet', 'registry', 'update');
    const id = decodeURIComponent(vehIdMatch[1]);
    dbState.vehicles = dbState.vehicles.filter((x) => x.id !== id);
    saveWorkspaceSections(dbState, ['vehicles']);
    return { ok: true } as T;
  }

  // ---------------- EPODS ----------------
  if (method === 'GET' && cleanPath === '/api/epods') {
    requireSession();
    return { epods: dbState.epods } as T;
  }

  if (method === 'POST' && cleanPath === '/api/epods') {
    const session = requirePerm('epod', 'capture', 'write');
    const shipment = dbState.shipments.find((s) => s.id === str(body.shipmentId));
    if (!shipment) throw makeHttpError('Shipment not found.', 404);
    const clientMutationId = str(body.clientMutationId) || newEntityId('mut');
    const existing = dbState.epods.find((e) => e.clientMutationId === clientMutationId);
    if (existing) {
      return { epod: existing, deduplicated: true } as T;
    }
    const rawAttachments = Array.isArray(body.attachments)
      ? (body.attachments as EpodAttachment[])
      : [];
    const epod: EpodSubmission = {
      id: newEntityId('epod'),
      clientMutationId,
      shipmentId: shipment.id,
      trackingCode: shipment.trackingCode,
      recipientName: str(body.recipientName, 'Receiving Officer'),
      recipientTitle: str(body.recipientTitle, 'Warehouse Supervisor'),
      deliveryNotes: str(body.deliveryNotes),
      signatureDataUrl: str(body.signatureDataUrl),
      gpsCoords:
        body.gpsCoords && typeof body.gpsCoords === 'object'
          ? (body.gpsCoords as { lat: number; lng: number })
          : shipment.destinationCoords,
      attachments: rawAttachments.slice(0, 4),
      submittedBy: session.user.fullName,
      submittedAt: nowIso,
      verified: true,
    };
    dbState.epods.unshift(epod);
    shipment.epodId = epod.id;
    shipment.epodVerified = true;
    shipment.status = 'Delivered';
    shipment.progressPct = 100;
    shipment.speedKmh = 0;
    shipment.etaHours = 0;
    shipment.currentCoords = { ...shipment.destinationCoords };
    shipment.updatedAt = nowIso;
    shipment.milestones.push({
      id: newEntityId('ms'),
      status: 'Delivered',
      location: `${shipment.destinationCity} Receiving Hub`,
      note: `ePOD verified & signed by ${epod.recipientName}.`,
      timestamp: nowIso,
      actor: session.user.fullName,
    });
    const veh = dbState.vehicles.find((v) => v.id === shipment.vehicleId);
    if (veh) {
      veh.availability = 'Available';
      veh.currentHub = shipment.destinationCity;
      veh.activeShipmentId = undefined;
    }
    emitNotificationsForEvent(dbState, {
      triggerEvent: 'Delivered',
      category: 'shipment',
      title: `Delivered & ePOD Verified — ${shipment.trackingCode}`,
      message: `Signed by ${epod.recipientName} at ${shipment.destinationCity}.`,
      shipmentId: shipment.id,
      trackingCode: shipment.trackingCode,
    });
    appendHistoryAction(dbState, {
      module: 'ePOD',
      action: 'EPOD_VERIFIED',
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      entityCode: shipment.trackingCode,
      summary: `Captured ePOD for ${shipment.trackingCode}.`,
    });
    saveWorkspaceSections(dbState, [
      'epods',
      'shipments',
      'vehicles',
      'notifications',
      'alertRules',
      'historyActions',
    ]);
    return { epod } as T;
  }

  // ---------------- INVENTORY ----------------
  if (method === 'GET' && cleanPath === '/api/inventory') {
    requireAnyPerm([
      ['inventory', 'stock', 'read'],
      ['inventory', 'low_stock', 'read'],
    ]);
    return { inventory: dbState.inventory } as T;
  }

  if (method === 'POST' && cleanPath === '/api/inventory') {
    requirePerm('inventory', 'stock', 'write');
    const item: InventoryItem = {
      id: newEntityId('inv'),
      sku: str(body.sku, `SKU-${Math.floor(1000 + Math.random() * 9000)}`).toUpperCase(),
      name: str(body.name, 'Warehouse Item'),
      category: str(body.category, 'General Cargo'),
      hubCity: str(body.hubCity, 'Muqdisho'),
      warehouseZone: str(body.warehouseZone, 'Zone A-01'),
      unit: str(body.unit, 'units'),
      quantityOnHand: Math.max(0, num(body.quantityOnHand, 0)),
      reservedQty: Math.max(0, num(body.reservedQty, 0)),
      reorderThreshold: Math.max(0, num(body.reorderThreshold, 20)),
      lastSyncedAt: nowIso,
      source: 'manual',
    };
    dbState.inventory.unshift(item);
    const touched: WorkspaceSection[] = ['inventory'];
    if (item.quantityOnHand <= item.reorderThreshold) {
      emitNotificationsForEvent(dbState, {
        triggerEvent: 'LowStock',
        category: 'system',
        title: `Low Stock Alert — ${item.sku} (${item.hubCity})`,
        message: `${item.quantityOnHand} ${item.unit} remaining (threshold ${item.reorderThreshold}).`,
      });
      touched.push('notifications', 'alertRules');
    }
    saveWorkspaceSections(dbState, touched);
    return { item } as T;
  }

  const invIdMatch = cleanPath.match(/^\/api\/inventory\/([^/]+)$/);
  if (invIdMatch && method === 'PATCH') {
    requireAnyPerm([
      ['inventory', 'stock', 'update'],
      ['inventory', 'low_stock', 'update'],
    ]);
    const item = dbState.inventory.find((i) => i.id === decodeURIComponent(invIdMatch[1]));
    if (!item) throw makeHttpError('Inventory item not found.', 404);
    if (body.sku !== undefined) item.sku = str(body.sku, item.sku).toUpperCase();
    if (body.name !== undefined) item.name = str(body.name, item.name);
    if (body.category !== undefined) item.category = str(body.category, item.category);
    if (body.hubCity !== undefined) item.hubCity = str(body.hubCity, item.hubCity);
    if (body.warehouseZone !== undefined) item.warehouseZone = str(body.warehouseZone, item.warehouseZone);
    if (body.unit !== undefined) item.unit = str(body.unit, item.unit);
    if (body.quantityOnHand !== undefined) item.quantityOnHand = Math.max(0, num(body.quantityOnHand, item.quantityOnHand));
    if (body.reservedQty !== undefined) item.reservedQty = Math.max(0, num(body.reservedQty, item.reservedQty));
    if (body.reorderThreshold !== undefined) item.reorderThreshold = Math.max(0, num(body.reorderThreshold, item.reorderThreshold));
    item.lastSyncedAt = nowIso;
    const touched: WorkspaceSection[] = ['inventory'];
    if (item.quantityOnHand <= item.reorderThreshold) {
      emitNotificationsForEvent(dbState, {
        triggerEvent: 'LowStock',
        category: 'system',
        title: `Low Stock Alert — ${item.sku} (${item.hubCity})`,
        message: `${item.quantityOnHand} ${item.unit} remaining (threshold ${item.reorderThreshold}).`,
      });
      touched.push('notifications', 'alertRules');
    }
    saveWorkspaceSections(dbState, touched);
    return { item } as T;
  }

  if (invIdMatch && method === 'DELETE') {
    requirePerm('inventory', 'stock', 'update');
    const id = decodeURIComponent(invIdMatch[1]);
    dbState.inventory = dbState.inventory.filter((i) => i.id !== id);
    saveWorkspaceSections(dbState, ['inventory']);
    return { ok: true } as T;
  }

  // ---------------- ANALYTICS ----------------
  if (method === 'GET' && cleanPath === '/api/analytics/summary') {
    requireAnyPerm([
      ['analytics', 'kpis', 'read'],
      ['analytics', 'scorecard', 'read'],
      ['analytics', 'ledger', 'read'],
    ]);
    return buildAnalyticsSummary(dbState) as T;
  }

  // ---------------- NOTIFICATIONS & ALERT RULES ----------------
  if (method === 'GET' && cleanPath === '/api/notifications') {
    requirePerm('notifications', 'inbox', 'read');
    return {
      notifications: dbState.notifications,
      alertRules: dbState.alertRules,
    } as T;
  }

  const ntfReadMatch = cleanPath.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (method === 'PATCH' && ntfReadMatch) {
    requirePerm('notifications', 'inbox', 'update');
    const n = dbState.notifications.find((x) => x.id === decodeURIComponent(ntfReadMatch[1]));
    if (n) n.read = true;
    saveWorkspaceSections(dbState, ['notifications']);
    return { notification: n } as T;
  }

  if (method === 'POST' && cleanPath === '/api/notifications/read-all') {
    requirePerm('notifications', 'inbox', 'update');
    for (const n of dbState.notifications) n.read = true;
    saveWorkspaceSections(dbState, ['notifications']);
    return { ok: true } as T;
  }

  if (method === 'POST' && cleanPath === '/api/alert-rules') {
    requirePerm('notifications', 'rules', 'write');
    const rule: AlertRule = {
      id: newEntityId('rule'),
      name: str(body.name, 'New Alert Rule'),
      triggerEvent: (['Pending', 'Dispatched', 'In-Transit', 'Delayed', 'Delivered', 'LowStock'].includes(
        str(body.triggerEvent)
      )
        ? str(body.triggerEvent)
        : 'Delayed') as AlertTriggerEvent,
      channels: Array.isArray(body.channels) && body.channels.length > 0
        ? (body.channels as NotificationChannel[])
        : ['email'],
      recipientTarget: str(body.recipientTarget, 'dispatch@sahanxamuul.so'),
      webhookUrl: str(body.webhookUrl) || undefined,
      enabled: body.enabled !== false,
      createdAt: nowIso,
    };
    dbState.alertRules.unshift(rule);
    saveWorkspaceSections(dbState, ['alertRules']);
    return { rule } as T;
  }

  const ruleIdMatch = cleanPath.match(/^\/api\/alert-rules\/([^/]+)$/);
  if (ruleIdMatch && method === 'PATCH') {
    requirePerm('notifications', 'rules', 'update');
    const rule = dbState.alertRules.find((r) => r.id === decodeURIComponent(ruleIdMatch[1]));
    if (!rule) throw makeHttpError('Alert rule not found.', 404);
    if (body.name !== undefined) rule.name = str(body.name, rule.name);
    if (body.enabled !== undefined) rule.enabled = Boolean(body.enabled);
    if (body.recipientTarget !== undefined) rule.recipientTarget = str(body.recipientTarget, rule.recipientTarget);
    if (body.webhookUrl !== undefined) rule.webhookUrl = str(body.webhookUrl) || undefined;
    if (Array.isArray(body.channels)) rule.channels = body.channels as NotificationChannel[];
    saveWorkspaceSections(dbState, ['alertRules']);
    return { rule } as T;
  }

  if (ruleIdMatch && method === 'DELETE') {
    requirePerm('notifications', 'rules', 'update');
    const id = decodeURIComponent(ruleIdMatch[1]);
    dbState.alertRules = dbState.alertRules.filter((r) => r.id !== id);
    saveWorkspaceSections(dbState, ['alertRules']);
    return { ok: true } as T;
  }

  // ---------------- MANAGEMENT: USERS, ROLES, HISTORY, AUDIT ----------------
  if (method === 'GET' && cleanPath === '/api/management/users') {
    requirePerm('management', 'users', 'read');
    return {
      users: dbState.users.map(toPublicUser),
      roles: dbState.roles,
    } as T;
  }

  if (method === 'POST' && cleanPath === '/api/management/users') {
    const session = requirePerm('management', 'users', 'write');
    const username = str(body.username).toLowerCase();
    const email = str(body.email).toLowerCase();
    if (!username || !email) throw makeHttpError('Username and email are required.', 400);
    if (dbState.users.some((u) => u.username.toLowerCase() === username || u.email.toLowerCase() === email)) {
      throw makeHttpError('A user with that username or email already exists.', 409);
    }
    const rawPassword = str(body.password);
    let createdUid: string | null = null;
    if (rawPassword) {
      if (rawPassword.length < 6) {
        throw makeHttpError('Password must be at least 6 characters.', 400);
      }
      createdUid = await provisionStaffAuthAccount({
        email,
        password: rawPassword,
        fullName: str(body.fullName, username),
      });
    }
    const role = dbState.roles.find((r) => r.id === str(body.roleId)) || dbState.roles[0];
    const user: SystemUser = {
      id: createdUid || newEntityId('usr'),
      username,
      email,
      fullName: str(body.fullName, username),
      phone: str(body.phone, '+252 63 000 0000'),
      roleId: role.id,
      roleName: role.name,
      status: (['Active', 'Locked', 'Disabled'].includes(str(body.status))
        ? str(body.status)
        : 'Active') as UserAccountStatus,
      terminal: str(body.terminal) || undefined,
      region: str(body.region) || undefined,
      linkedDriverId: str(body.linkedDriverId) || undefined,
      avatarUrl: str(body.avatarUrl) || undefined,
      passwordHash: '', // Never store passwords in Firestore/localStorage
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    dbState.users.unshift(user);
    appendAuditLog(dbState, {
      actionType: 'CREATE',
      status: 'Success',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: `users/${user.username}`,
      summary: `Created personnel profile @${user.username} (${role.name}).`,
    });
    saveWorkspaceSections(dbState, ['users', 'auditLogs']);
    syncUserRecordToFirestore(user, { isCreate: true, grantAdminDoc: true });
    return { user: toPublicUser(user) } as T;
  }

  const usrIdMatch = cleanPath.match(/^\/api\/management\/users\/([^/]+)$/);
  if (usrIdMatch && method === 'PATCH') {
    const session = requirePerm('management', 'users', 'update');
    const user = dbState.users.find((u) => u.id === decodeURIComponent(usrIdMatch[1]));
    if (!user) throw makeHttpError('User not found.', 404);
    if (body.fullName !== undefined) user.fullName = str(body.fullName, user.fullName);
    if (body.email !== undefined) user.email = str(body.email, user.email).toLowerCase();
    if (body.phone !== undefined) user.phone = str(body.phone, user.phone);
    if (body.terminal !== undefined) user.terminal = str(body.terminal) || undefined;
    if (body.region !== undefined) user.region = str(body.region) || undefined;
    if (body.linkedDriverId !== undefined) {
      user.linkedDriverId = body.linkedDriverId === null ? undefined : str(body.linkedDriverId) || undefined;
    }
    if (body.avatarUrl !== undefined) {
      user.avatarUrl = body.avatarUrl === null ? undefined : str(body.avatarUrl) || undefined;
    }
    if (body.roleId !== undefined) {
      const role = dbState.roles.find((r) => r.id === str(body.roleId));
      if (role) {
        user.roleId = role.id;
        user.roleName = role.name;
      }
    }
    if (body.status !== undefined && ['Active', 'Locked', 'Disabled'].includes(str(body.status))) {
      user.status = str(body.status) as UserAccountStatus;
    }
    user.updatedAt = nowIso;
    appendAuditLog(dbState, {
      actionType: body.status ? 'ACCOUNT_LOCK' : 'UPDATE',
      status: 'Success',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: `users/${user.username}`,
      summary: `Updated personnel record @${user.username}.`,
    });
    saveWorkspaceSections(dbState, ['users', 'auditLogs']);
    syncUserRecordToFirestore(user, { grantAdminDoc: true });
    return { user: toPublicUser(user) } as T;
  }

  if (usrIdMatch && method === 'DELETE') {
    const session = requirePerm('management', 'users', 'update');
    const id = decodeURIComponent(usrIdMatch[1]);
    if (id === session.user.id) {
      throw makeHttpError('You cannot delete your own active account.', 400);
    }
    const target = dbState.users.find((u) => u.id === id);
    dbState.users = dbState.users.filter((u) => u.id !== id);
    appendAuditLog(dbState, {
      actionType: 'DELETE',
      status: 'Warning',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: `users/${target?.username || id}`,
      summary: `Removed personnel profile @${target?.username || id}.`,
    });
    saveWorkspaceSections(dbState, ['users', 'auditLogs']);
    deleteUserRecordFromFirestore(id);
    return { ok: true } as T;
  }

  if (method === 'GET' && cleanPath === '/api/management/roles') {
    requirePerm('management', 'roles', 'read');
    const normalized = dbState.roles.map((r) => ({
      ...r,
      locked: r.id === 'role-super-admin',
      permissions: normalizePermissionMatrix(r.permissions, r.id),
    }));
    return { roles: normalized } as T;
  }

  if (method === 'POST' && cleanPath === '/api/management/roles') {
    const session = requirePerm('management', 'roles', 'write');
    const roleId = newEntityId('role');
    const role: RolePreset = {
      id: roleId,
      name: str(body.name, 'Custom Role'),
      description: str(body.description),
      locked: false,
      permissions: normalizePermissionMatrix(
        (body.permissions as RolePermissionMatrix) || createEmptyMatrix(),
        roleId
      ),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    dbState.roles.push(role);
    appendAuditLog(dbState, {
      actionType: 'PERMISSION_CHANGE',
      status: 'Success',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: `roles/${role.name}`,
      summary: `Created role preset "${role.name}".`,
    });
    saveWorkspaceSections(dbState, ['roles', 'auditLogs']);
    return { role } as T;
  }

  const roleIdMatch = cleanPath.match(/^\/api\/management\/roles\/([^/]+)$/);
  if (roleIdMatch && method === 'PATCH') {
    const session = requirePerm('management', 'roles', 'update');
    const role = dbState.roles.find((r) => r.id === decodeURIComponent(roleIdMatch[1]));
    if (!role) throw makeHttpError('Role not found.', 404);
    if (role.id === 'role-super-admin') {
      throw makeHttpError('Super Admin permissions are permanently locked for safety.', 400);
    }
    const prevRoleName = role.name;
    if (body.name !== undefined) role.name = str(body.name, role.name);
    if (body.description !== undefined) role.description = str(body.description, role.description);
    if (body.permissions) {
      role.permissions = normalizePermissionMatrix(body.permissions as RolePermissionMatrix, role.id);
    }
    role.locked = false;
    role.updatedAt = nowIso;
    const touchedSections: WorkspaceSection[] = ['roles', 'auditLogs'];
    if (role.name !== prevRoleName) {
      let updatedAnyUser = false;
      for (const u of dbState.users) {
        if (u.roleId === role.id && u.roleName !== role.name) {
          u.roleName = role.name;
          u.updatedAt = nowIso;
          updatedAnyUser = true;
        }
      }
      if (updatedAnyUser) touchedSections.push('users');
    }
    appendAuditLog(dbState, {
      actionType: 'PERMISSION_CHANGE',
      status: 'Success',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: `roles/${role.name}`,
      summary: `Updated role permissions for "${role.name}".`,
    });
    saveWorkspaceSections(dbState, touchedSections);
    return { role } as T;
  }

  if (roleIdMatch && method === 'DELETE') {
    requirePerm('management', 'roles', 'update');
    const id = decodeURIComponent(roleIdMatch[1]);
    const role = dbState.roles.find((r) => r.id === id);
    if (!role) throw makeHttpError('Role not found.', 404);
    if (role.id === 'role-super-admin') {
      throw makeHttpError('Super Admin role cannot be deleted.', 400);
    }
    const assignedCount = dbState.users.filter((u) => u.roleId === id).length;
    if (assignedCount > 0) {
      throw makeHttpError(
        `Cannot delete "${role.name}" while ${assignedCount} user(s) are assigned to it.`,
        409
      );
    }
    dbState.roles = dbState.roles.filter((r) => r.id !== id);
    saveWorkspaceSections(dbState, ['roles']);
    return { ok: true } as T;
  }

  if (method === 'GET' && cleanPath === '/api/management/history') {
    requirePerm('management', 'history', 'read');
    return { history: dbState.historyActions } as T;
  }

  if (method === 'GET' && cleanPath === '/api/management/audit') {
    requirePerm('management', 'audit', 'read');
    return { auditLogs: dbState.auditLogs } as T;
  }

  if (method === 'POST' && cleanPath === '/api/management/audit/export-event') {
    const session = requirePerm('management', 'audit', 'export');
    appendAuditLog(dbState, {
      actionType: 'EXPORT',
      status: 'Success',
      actorId: session.user.id,
      actorName: session.user.fullName,
      actorRole: session.actualRole.name,
      resource: str(body.resource, 'security-audit/export'),
      summary: `Exported ${num(body.rowCount, 0)} audit record(s).`,
    });
    saveWorkspaceSections(dbState, ['auditLogs']);
    return { ok: true } as T;
  }

  // ---------------- SETTINGS & HUBS ----------------
  if (method === 'GET' && cleanPath === '/api/settings') {
    requireSession();
    return { settings: dbState.settings } as T;
  }

  if (method === 'PATCH' && cleanPath === '/api/settings') {
    requirePerm('settings', 'general', 'update');
    const s = dbState.settings;
    const touched: WorkspaceSection[] = ['settings'];
    if (body.companyName !== undefined) s.companyName = str(body.companyName, s.companyName);
    if (body.hotlinePhone !== undefined) s.hotlinePhone = str(body.hotlinePhone, s.hotlinePhone);
    if (body.supportEmail !== undefined) s.supportEmail = str(body.supportEmail, s.supportEmail);
    if (body.headquartersCity !== undefined) s.headquartersCity = str(body.headquartersCity, s.headquartersCity);
    if (body.defaultLocale !== undefined) s.defaultLocale = str(body.defaultLocale, s.defaultLocale) as SystemSettings['defaultLocale'];
    if (body.currency === 'USD' || body.currency === 'SOS') s.currency = body.currency;
    if (body.requireAdminApprovalForLoads !== undefined) s.requireAdminApprovalForLoads = Boolean(body.requireAdminApprovalForLoads);
    if (body.onlyIdleVehiclesCanApply !== undefined) s.onlyIdleVehiclesCanApply = Boolean(body.onlyIdleVehiclesCanApply);
    if (body.autoDispatchShipmentOnAccept !== undefined) s.autoDispatchShipmentOnAccept = Boolean(body.autoDispatchShipmentOnAccept);
    if (body.autoDailyBackups !== undefined) s.autoDailyBackups = Boolean(body.autoDailyBackups);
    if (body.exportHeaderImage !== undefined) {
      s.exportHeaderImage = str(body.exportHeaderImage) || undefined;
      touched.push('branding');
    }
    if (body.exportFooterImage !== undefined) {
      s.exportFooterImage = str(body.exportFooterImage) || undefined;
      touched.push('branding');
    }
    s.updatedAt = nowIso;
    saveWorkspaceSections(dbState, touched);
    return { settings: s } as T;
  }

  if (method === 'POST' && cleanPath === '/api/settings/hubs') {
    requireAnyPerm([
      ['settings', 'regions_cities', 'write'],
      ['settings', 'general', 'update'],
    ]);
    const hubs = resolveOperatingHubs(dbState.settings.operatingHubs, false);
    const hub: SomaliHub = {
      id: newEntityId('hub'),
      name: str(body.name, 'New Hub'),
      region: str(body.region, 'Banaadir'),
      code: str(body.code, 'HUB').toUpperCase().slice(0, 6),
      lat: num(body.lat, 2.0469),
      lng: num(body.lng, 45.3182),
      type: (['port', 'hub', 'border'].includes(str(body.type))
        ? str(body.type)
        : 'hub') as SomaliHub['type'],
      active: body.active !== false,
    };
    hubs.push(hub);
    dbState.settings.operatingHubs = hubs;
    dbState.settings.updatedAt = nowIso;
    saveWorkspaceSections(dbState, ['settings']);
    return { hub, settings: dbState.settings } as T;
  }

  const hubIdMatch = cleanPath.match(/^\/api\/settings\/hubs\/([^/]+)$/);
  if (hubIdMatch && method === 'PATCH') {
    requireAnyPerm([
      ['settings', 'regions_cities', 'update'],
      ['settings', 'general', 'update'],
    ]);
    const id = decodeURIComponent(hubIdMatch[1]);
    const hubs = resolveOperatingHubs(dbState.settings.operatingHubs, false);
    const hub = hubs.find((h) => h.id === id);
    if (!hub) throw makeHttpError('Hub not found.', 404);
    if (body.name !== undefined) hub.name = str(body.name, hub.name);
    if (body.region !== undefined) hub.region = str(body.region, hub.region);
    if (body.code !== undefined) hub.code = str(body.code, hub.code).toUpperCase().slice(0, 6);
    if (body.lat !== undefined) hub.lat = num(body.lat, hub.lat);
    if (body.lng !== undefined) hub.lng = num(body.lng, hub.lng);
    if (body.type !== undefined && ['port', 'hub', 'border'].includes(str(body.type))) {
      hub.type = str(body.type) as SomaliHub['type'];
    }
    if (body.active !== undefined) hub.active = Boolean(body.active);
    dbState.settings.operatingHubs = hubs;
    dbState.settings.updatedAt = nowIso;
    saveWorkspaceSections(dbState, ['settings']);
    return { hub, settings: dbState.settings } as T;
  }

  if (hubIdMatch && method === 'DELETE') {
    requireAnyPerm([
      ['settings', 'regions_cities', 'update'],
      ['settings', 'general', 'update'],
    ]);
    const id = decodeURIComponent(hubIdMatch[1]);
    const hubs = resolveOperatingHubs(dbState.settings.operatingHubs, false).filter(
      (h) => h.id !== id
    );
    dbState.settings.operatingHubs = hubs;
    dbState.settings.updatedAt = nowIso;
    saveWorkspaceSections(dbState, ['settings']);
    return { ok: true, settings: dbState.settings } as T;
  }

  // ---------------- PROFILE ----------------
  if (method === 'PATCH' && cleanPath === '/api/profile') {
    const session = requirePerm('settings', 'security', 'update');
    const sessionEmail = session.user.email.toLowerCase();
    const sessionUsername = session.user.username.toLowerCase();
    const record =
      dbState.users.find((u) => u.id === session.user.id) ||
      (sessionEmail ? dbState.users.find((u) => u.email.toLowerCase() === sessionEmail) : undefined) ||
      (sessionUsername && sessionUsername !== 'admin'
        ? dbState.users.find((u) => u.username.toLowerCase() === sessionUsername)
        : undefined);
    if (record) {
      if (body.fullName !== undefined) record.fullName = str(body.fullName, record.fullName);
      if (body.phone !== undefined) record.phone = str(body.phone, record.phone);
      if (body.terminal !== undefined) record.terminal = str(body.terminal) || undefined;
      if (body.region !== undefined) record.region = str(body.region) || undefined;
      if (body.avatarUrl !== undefined) {
        if (!hasPermission(session.effectiveRole.permissions, 'settings', 'security', 'write') &&
            !hasPermission(session.effectiveRole.permissions, 'settings', 'security', 'update')) {
          throw makeHttpError('You do not have permission to update profile photo.', 403);
        }
        record.avatarUrl = body.avatarUrl === null ? undefined : str(body.avatarUrl) || undefined;
      }
      record.updatedAt = nowIso;
      session.user = toPublicUser(record);
      saveWorkspaceSections(dbState, ['users']);
      syncUserRecordToFirestore(record);
      return { user: session.user } as T;
    }
    session.user = {
      ...session.user,
      fullName: str(body.fullName, session.user.fullName),
      phone: str(body.phone, session.user.phone),
    };
    return { user: session.user } as T;
  }

  // ---------------- BULK IMPORT ----------------
  const importMatch = cleanPath.match(/^\/api\/bulk-import\/([^/]+)$/);
  if (method === 'POST' && importMatch) {
    const entity = decodeURIComponent(importMatch[1]);
    const entityPermChecks: Record<
      string,
      Array<[keyof RolePermissionMatrix, string, 'read' | 'write' | 'update' | 'import' | 'export']>
    > = {
      shipments: [['map', 'live_tracking', 'import'], ['map', 'live_tracking', 'write']],
      customers: [['customers', 'directory', 'import'], ['customers', 'directory', 'write']],
      vehicles: [['fleet', 'registry', 'import'], ['fleet', 'registry', 'write']],
      inventory: [['inventory', 'stock', 'import'], ['inventory', 'stock', 'write']],
      hubs: [['settings', 'general', 'import'], ['settings', 'regions_cities', 'write']],
      load_requests: [['customers', 'submissions', 'import'], ['customers', 'submissions', 'write']],
      alert_rules: [['notifications', 'rules', 'import'], ['notifications', 'rules', 'write']],
      users: [['management', 'users', 'import'], ['management', 'users', 'write']],
    };
    const checks = entityPermChecks[entity];
    const session = checks ? requireAnyPerm(checks) : requireSession();
    const rows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
    let imported = 0;
    let skipped = 0;
    const touched: WorkspaceSection[] = [];

    for (const row of rows.slice(0, 200)) {
      try {
        if (entity === 'shipments') {
          dbState.shipments.unshift(createShipmentFromPayload(dbState, row, session.user.fullName));
          touched.push('shipments');
          imported += 1;
        } else if (entity === 'customers') {
          dbState.customers.unshift({
            id: newEntityId('cust'),
            companyName: str(row.companyName || row.company_name, 'Imported Company'),
            registrationCode: str(row.registrationCode || row.reg_code) || `SOM-${Math.floor(1000 + Math.random() * 9000)}`,
            contactName: str(row.contactName || row.contact_name, 'Contact'),
            email: str(row.email, 'contact@company.so'),
            phone: str(row.phone, '+252 63 000 0000'),
            city: str(row.city, 'Muqdisho'),
            industry: str(row.industry, 'Trading'),
            verified: false,
            totalLoads: 0,
            createdAt: nowIso,
          });
          touched.push('customers');
          imported += 1;
        } else if (entity === 'vehicles') {
          dbState.vehicles.unshift({
            id: newEntityId('veh'),
            plateNumber: str(row.plateNumber || row.plate_number, `IMP-${Math.floor(100 + Math.random() * 900)}`).toUpperCase(),
            vehicleType: 'Xamuul Weyn 20T',
            capacityKg: Math.max(500, num(row.capacityKg || row.capacity_kg, 20000)),
            driverName: str(row.driverName || row.driver_name, 'Driver'),
            driverPhone: str(row.driverPhone || row.driver_phone, '+252 63 000 0000'),
            carrierName: str(row.carrierName || row.carrier_name, 'Sahan Express Fleet'),
            homeHub: str(row.homeHub || row.home_hub, 'Muqdisho'),
            currentHub: str(row.currentHub || row.homeHub, 'Muqdisho'),
            availability: 'Available',
            gpsDeviceId: str(row.gpsDeviceId) || `GPS-${Math.floor(1000 + Math.random() * 9000)}`,
            lastServiceDate: nowIso.slice(0, 10),
            createdAt: nowIso,
          });
          touched.push('vehicles');
          imported += 1;
        } else if (entity === 'inventory') {
          dbState.inventory.unshift({
            id: newEntityId('inv'),
            sku: str(row.sku, `SKU-${Math.floor(1000 + Math.random() * 9000)}`).toUpperCase(),
            name: str(row.name, 'Imported Item'),
            category: str(row.category, 'General'),
            hubCity: str(row.hubCity || row.hub_city, 'Muqdisho'),
            warehouseZone: str(row.warehouseZone || row.zone, 'Zone A-01'),
            unit: str(row.unit, 'units'),
            quantityOnHand: Math.max(0, num(row.quantityOnHand || row.quantity, 0)),
            reservedQty: Math.max(0, num(row.reservedQty, 0)),
            reorderThreshold: Math.max(0, num(row.reorderThreshold, 20)),
            lastSyncedAt: nowIso,
            source: 'manual',
          });
          touched.push('inventory');
          imported += 1;
        } else if (entity === 'hubs') {
          const hubs = resolveOperatingHubs(dbState.settings.operatingHubs, false);
          hubs.push({
            id: newEntityId('hub'),
            name: str(row.name, 'Hub'),
            region: str(row.region, 'Banaadir'),
            code: str(row.code, 'HUB').toUpperCase().slice(0, 6),
            lat: num(row.lat, 2.0469),
            lng: num(row.lng, 45.3182),
            type: 'hub',
            active: true,
          });
          dbState.settings.operatingHubs = hubs;
          touched.push('settings');
          imported += 1;
        } else if (entity === 'load_requests') {
          dbState.loadRequests.unshift({
            id: newEntityId('lr'),
            requestCode: nextRequestCode(dbState),
            customerId: 'cust-1',
            customerName: str(row.customerName, 'Imported Shipper'),
            originCity: str(row.originCity, 'Berbera'),
            destinationCity: str(row.destinationCity, 'Hargeysa'),
            cargoTitle: str(row.cargoTitle, 'Imported Load'),
            cargoDescription: str(row.cargoDescription),
            packageCount: Math.max(1, num(row.packageCount, 1)),
            weightKg: Math.max(1, num(row.weightKg, 1000)),
            requiredVehicleType: 'Xamuul Weyn 20T',
            priority: 'Standard',
            offeredRateUsd: Math.max(0, num(row.offeredRateUsd, 1000)),
            pickupDate: str(row.pickupDate, nowIso.slice(0, 10)),
            status: 'PendingReview',
            applications: [],
            createdBy: session.user.fullName,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          touched.push('loadRequests');
          imported += 1;
        } else if (entity === 'alert_rules') {
          dbState.alertRules.unshift({
            id: newEntityId('rule'),
            name: str(row.name, 'Imported Rule'),
            triggerEvent: 'Delayed',
            channels: ['email'],
            recipientTarget: str(row.recipientTarget, 'dispatch@sahanxamuul.so'),
            enabled: true,
            createdAt: nowIso,
          });
          touched.push('alertRules');
          imported += 1;
        } else if (entity === 'users') {
          const email = str(row.email).toLowerCase();
          const username = str(row.username || email.split('@')[0]).toLowerCase();
          if (!email || dbState.users.some((u) => u.email.toLowerCase() === email)) {
            skipped += 1;
            continue;
          }
          dbState.users.unshift({
            id: newEntityId('usr'),
            username,
            email,
            fullName: str(row.fullName, username),
            phone: str(row.phone, '+252 63 000 0000'),
            roleId: 'role-ops-director',
            roleName: 'Operations Director',
            status: 'Active',
            passwordHash: '',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          touched.push('users');
          imported += 1;
        } else {
          skipped += 1;
        }
      } catch {
        skipped += 1;
      }
    }

    if (touched.length > 0) {
      saveWorkspaceSections(dbState, touched);
    }
    return { imported, skipped } as T;
  }

  // ---------------- BACKUPS (CLIENT-SIDE SNAPSHOTS) ----------------
  if (method === 'GET' && cleanPath === '/api/backups') {
    requirePerm('settings', 'backups', 'read');
    return {
      backups: dbState.backups,
      encryptionEnabled: false,
    } as T;
  }

  if (method === 'POST' && cleanPath === '/api/backups/create') {
    const session = requirePerm('settings', 'backups', 'write');
    const meta = await createClientBackupSnapshot(dbState, session.user.fullName, 'manual');
    return { backup: meta } as T;
  }

  const backupRestoreMatch = cleanPath.match(/^\/api\/backups\/([^/]+)\/restore$/);
  if (method === 'POST' && backupRestoreMatch) {
    requirePerm('settings', 'backups', 'update');
    const restored = await restoreClientBackupSnapshot(
      dbState,
      decodeURIComponent(backupRestoreMatch[1])
    );
    return { ok: true, settings: restored.settings } as T;
  }

  throw makeHttpError(`Unsupported action: ${method} ${cleanPath}`, 404);
}

export async function handleLocalBackupDownload(
  path: string,
  fileName: string
): Promise<void> {
  const match = path.match(/^\/api\/backups\/([^/]+)\/download$/);
  if (!match) {
    throw makeHttpError('Invalid download path.', 400);
  }
  requirePerm('settings', 'backups', 'export');
  const id = decodeURIComponent(match[1]);
  const dbState = getWorkspaceDb();
  const meta = dbState.backups.find((b) => b.id === id);
  if (!meta) throw makeHttpError('Backup snapshot not found.', 404);

  let raw: string;
  try {
    raw = (await readClientBackupRaw(meta)).raw;
  } catch {
    // Fallback to exporting current live state if older snapshot blob was evicted
    raw = JSON.stringify(dbState, null, 2);
  }

  const blob = new Blob([raw], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || meta.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
