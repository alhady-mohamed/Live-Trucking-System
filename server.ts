import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import type {
  AlertNotification,
  AlertRule,
  AlertTriggerEvent,
  CustomerCompany,
  EpodSubmission,
  FleetVehicle,
  InventoryItem,
  LoadPriority,
  LoadRequest,
  RbacAction,
  RbacPageId,
  RolePermissionMatrix,
  RolePreset,
  Shipment,
  ShipmentStatus,
  SystemUser,
  VehicleApplication,
  VehicleType,
} from './src/types/logistics.ts';
import { createEmptyMatrix, hasPermission } from './src/lib/rbac.ts';
import {
  calculateBearing,
  getHubByName,
  haversineDistanceKm,
  interpolateCoords,
  resolveOperatingHubs,
  SOMALI_REGION_PRESETS,
  VEHICLE_DEFAULT_CAPACITY,
  VEHICLE_TYPES,
} from './src/lib/somaliaCorridors.ts';
import {
  hashPassword,
  isBackupEncryptionConfigured,
  signSessionToken,
  timingSafeStringEqual,
  validateOutboundWebhookUrl,
  verifyInventoryWebhookSignature,
  verifyPassword,
  verifySessionToken,
} from './server/security.ts';
import {
  appendAuditLog,
  appendHistoryAction,
  createBackupSnapshot,
  hasLocalDbFile,
  loadDb,
  readBackupFile,
  restoreBackupSnapshot,
  saveDb,
  saveDbLocalOnly,
  toPublicUser,
} from './server/store.ts';
import {
  applyClientWorkspaceSnapshot,
  buildWorkspaceSnapshotForClient,
  flushFirestoreSync,
  getFirestoreCloudStatus,
  hasPendingFirestoreSync,
  hydrateDatabaseFromFirestore,
  syncDatabaseToFirestore,
  syncUserCredentialsFromFirestore,
  verifyFirebaseAdminIdToken,
} from './server/firestoreAdmin.ts';

interface AuthContext {
  user: SystemUser;
  actualRole: RolePreset;
  effectiveRole: RolePreset;
  isPreviewing: boolean;
}

interface AuthedRequest extends Request {
  auth?: AuthContext;
  rawBody?: string;
}

const app = express();
app.set('trust proxy', true);

app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as AuthedRequest).rawBody = buf.toString('utf8');
    },
  })
);

let hydratedOnce = false;
let lastHydratedAtMs = 0;
let inFlightHydration: Promise<void> | null = null;
const VERCEL_HYDRATION_TTL_MS = 15_000;

async function ensureFirestoreHydrated(): Promise<void> {
  const isVercel = Boolean(process.env.VERCEL);
  const now = Date.now();
  const shouldHydrate = isVercel
    ? !hydratedOnce || now - lastHydratedAtMs >= VERCEL_HYDRATION_TTL_MS
    : !hydratedOnce && (!hasLocalDbFile() || !isAdminBootstrapped(loadDb()));

  if (!shouldHydrate) return;
  if (inFlightHydration) return inFlightHydration;

  inFlightHydration = (async () => {
    try {
      const db = loadDb();
      const hydrated = await hydrateDatabaseFromFirestore(db);
      if (hydrated) {
        saveDbLocalOnly(db);
      }
      hydratedOnce = true;
      lastHydratedAtMs = Date.now();
    } catch {
      // Non-blocking fallback to local datastore if Firestore is temporarily unreachable
    }
  })().finally(() => {
    inFlightHydration = null;
  });

  return inFlightHydration;
}

app.use('/api', async (_req, res, next) => {
  try {
    await ensureFirestoreHydrated();
  } catch {
    // Non-blocking fallback to local datastore
  }
  if (!process.env.VERCEL) {
    next();
    return;
  }

  const origJson = res.json.bind(res);
  const origSend = res.send.bind(res);
  let flushStarted = false;

  const flushAndFinish = (fn: () => Response): Response => {
    if (flushStarted || !hasPendingFirestoreSync()) {
      return fn();
    }
    flushStarted = true;
    void flushFirestoreSync()
      .catch(() => {
        // Error captured in syncState
      })
      .finally(() => {
        lastHydratedAtMs = Date.now();
        fn();
      });
    return res;
  };

  res.json = ((body?: unknown) => flushAndFinish(() => origJson(body))) as Response['json'];
  res.send = ((body?: unknown) => flushAndFinish(() => origSend(body))) as Response['send'];
  next();
});

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.ip || '127.0.0.1';
}

function getDeviceInfo(req: Request): string {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 120) : 'Unknown Client';
}

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const allowedPrefix =
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/jpg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,');
  if (!allowedPrefix || trimmed.length > 600_000) return undefined;
  return trimmed;
}

function isAdminBootstrapped(db: ReturnType<typeof loadDb>): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return true;
  }
  const admin = db.users.find((u) => u.roleId === 'role-super-admin');
  return Boolean(db.meta.bootstrapped && admin && admin.passwordHash);
}

function resolveAuth(req: AuthedRequest): AuthContext | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const db = loadDb();
  const user = db.users.find((u) => u.id === payload.uid);
  if (!user || user.status !== 'Active') return null;
  const actualRole = db.roles.find((r) => r.id === user.roleId) ?? db.roles[0];
  if (!actualRole) return null;

  let effectiveRole = actualRole;
  let isPreviewing = false;
  const previewRoleId = req.headers['x-preview-role'];
  if (
    actualRole.id === 'role-super-admin' &&
    typeof previewRoleId === 'string' &&
    previewRoleId.trim().length > 0 &&
    previewRoleId !== actualRole.id
  ) {
    const candidate = db.roles.find((r) => r.id === previewRoleId.trim());
    if (candidate) {
      effectiveRole = candidate;
      isPreviewing = true;
    }
  }
  return { user, actualRole, effectiveRole, isPreviewing };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const ctx = resolveAuth(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.auth = ctx;
  next();
}

function requirePermission(pageId: RbacPageId, tabId: string, action: RbacAction) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const ctx = req.auth ?? resolveAuth(req);
    if (!ctx) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.auth = ctx;
    if (!hasPermission(ctx.effectiveRole.permissions, pageId, tabId, action)) {
      res.status(403).json({
        error: `Permission denied: ${pageId}.${tabId}.${action} required.`,
      });
      return;
    }
    next();
  };
}

function triggerMatchingAlertRules(
  db: ReturnType<typeof loadDb>,
  triggerEvent: AlertTriggerEvent,
  payload: {
    category: AlertNotification['category'];
    title: string;
    message: string;
    shipmentId?: string;
    trackingCode?: string;
    loadRequestId?: string;
  }
): void {
  const matching = db.alertRules.filter((r) => r.enabled && r.triggerEvent === triggerEvent);
  const now = new Date().toISOString();
  if (matching.length === 0) {
    db.notifications.unshift({
      id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
      category: payload.category,
      channel: 'email',
      triggerEvent,
      title: payload.title,
      message: payload.message,
      read: false,
      shipmentId: payload.shipmentId,
      trackingCode: payload.trackingCode,
      loadRequestId: payload.loadRequestId,
      createdAt: now,
    });
    return;
  }
  for (const rule of matching) {
    rule.lastTriggeredAt = now;
    const primaryChannel = rule.channels[0] ?? 'email';
    db.notifications.unshift({
      id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
      category: payload.category,
      channel: primaryChannel,
      triggerEvent,
      title: payload.title,
      message: `${payload.message} [${rule.name}]`,
      read: false,
      shipmentId: payload.shipmentId,
      trackingCode: payload.trackingCode,
      loadRequestId: payload.loadRequestId,
      createdAt: now,
    });
  }
  if (db.notifications.length > 200) db.notifications.length = 200;
}

function generateTrackingCode(db: ReturnType<typeof loadDb>): string {
  const base = 4820 + db.shipments.length;
  let code = `SOM-2026-${base}`;
  while (db.shipments.some((s) => s.trackingCode === code)) {
    code = `SOM-2026-${Math.floor(4900 + Math.random() * 5000)}`;
  }
  return code;
}

function generateLoadRequestCode(db: ReturnType<typeof loadDb>): string {
  const num = 107 + db.loadRequests.length;
  return `RAR-2026-${num}`;
}

function releaseVehicleForShipment(db: ReturnType<typeof loadDb>, shipment: Shipment): void {
  if (!shipment.vehicleId) return;
  const veh = db.vehicles.find((v) => v.id === shipment.vehicleId);
  if (veh) {
    veh.availability = 'Available';
    veh.currentHub = shipment.destinationCity;
    if (veh.activeShipmentId === shipment.id) {
      veh.activeShipmentId = undefined;
    }
  }
}

// ============================================================================
// AUTH & SECURITY ROUTES
// ============================================================================

app.get('/api/auth/status', (_req, res) => {
  const db = loadDb();
  const bootstrapped = isAdminBootstrapped(db);
  const envPasscodeActive = Boolean(process.env.ADMIN_PASSCODE?.trim());
  res.json({
    bootstrapped,
    envPasscodeActive,
    companyName: db.settings.companyName,
    defaultLocale: db.settings.defaultLocale,
    backupEncryptionEnabled: isBackupEncryptionConfigured(),
  });
});

app.post('/api/auth/bootstrap-admin', (req, res) => {
  const db = loadDb();
  if (isAdminBootstrapped(db)) {
    res.status(409).json({ error: 'Super Admin account is already initialized.' });
    return;
  }
  const { username, email, fullName, password } = req.body as {
    username?: string;
    email?: string;
    fullName?: string;
    password?: string;
  };
  if (!password || typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }
  const admin = db.users.find((u) => u.roleId === 'role-super-admin');
  if (!admin) {
    res.status(500).json({ error: 'Super Admin record missing.' });
    return;
  }
  if (username && username.trim()) admin.username = username.trim().replace(/^@/, '').toLowerCase();
  if (email && email.trim()) admin.email = email.trim().toLowerCase();
  if (fullName && fullName.trim()) admin.fullName = fullName.trim();
  admin.passwordHash = hashPassword(password);
  admin.lastLoginAt = new Date().toISOString();
  admin.updatedAt = admin.lastLoginAt;
  db.meta.bootstrapped = true;

  appendAuditLog(db, {
    actionType: 'SYSTEM',
    status: 'Success',
    actorId: admin.id,
    actorName: admin.fullName,
    actorRole: admin.roleName,
    resource: 'auth/bootstrap-admin',
    summary: `Initial Super Admin (@${admin.username}) claimed and initialized.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);

  const role = db.roles.find((r) => r.id === admin.roleId)!;
  const token = signSessionToken({ uid: admin.id, username: admin.username, roleId: admin.roleId });
  res.json({
    token,
    user: toPublicUser(admin),
    role,
    roles: db.roles,
    settings: db.settings,
  });
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
  const db = loadDb();
  const { identifier, password } = req.body as { identifier?: string; password?: string };
  if (
    !identifier ||
    !password ||
    typeof identifier !== 'string' ||
    typeof password !== 'string'
  ) {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }

  // Pull any credential changes or one-time passwordReset entered in Firebase Console
  try {
    const syncedCreds = await syncUserCredentialsFromFirestore(db);
    if (syncedCreds.updated) {
      for (const resetUser of syncedCreds.resetUsernames) {
        appendAuditLog(db, {
          actionType: 'SYSTEM',
          status: 'Warning',
          actorId: 'firestore-console',
          actorName: 'Firebase Console Admin',
          actorRole: 'Super Admin',
          resource: `users/${resetUser}`,
          summary: `Applied one-time password recovery from Firestore Console for @${resetUser} and hashed credentials.`,
          ipAddress: getClientIp(req),
          deviceInfo: getDeviceInfo(req),
        });
      }
      saveDb(db);
    }
  } catch {
    // Continue with local datastore authentication if remote sync is unavailable
  }

  const cleanId = identifier.trim().replace(/^@/, '').toLowerCase();
  const user = db.users.find(
    (u) => u.username.toLowerCase() === cleanId || u.email.toLowerCase() === cleanId
  );

  if (!user) {
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Failed',
      actorId: 'unknown',
      actorName: cleanId,
      actorRole: 'Unknown',
      resource: 'auth/login',
      summary: `Failed password login attempt for unknown identifier "${cleanId}".`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  if (user.status !== 'Active') {
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Flagged',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.roleName,
      resource: 'auth/login',
      summary: `Blocked login attempt on ${user.status.toLowerCase()} account @${user.username}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.status(403).json({ error: `Account is currently ${user.status}. Contact Super Admin.` });
    return;
  }

  let authenticated = false;
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (user.roleId === 'role-super-admin' && envPasscode) {
    // Configured process.env ADMIN_PASSCODE always overrides claimed fallback hash
    authenticated = timingSafeStringEqual(password, envPasscode);
  } else if (user.passwordHash) {
    authenticated = verifyPassword(password, user.passwordHash);
  }

  if (!authenticated) {
    appendAuditLog(db, {
      actionType: 'LOGIN',
      status: 'Failed',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.roleName,
      resource: 'auth/login',
      summary: `Invalid password provided for @${user.username}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  user.lastLoginAt = new Date().toISOString();
  const role = db.roles.find((r) => r.id === user.roleId) ?? db.roles[0];
  appendAuditLog(db, {
    actionType: 'LOGIN',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: role.name,
    resource: 'auth/login',
    summary: `Password login succeeded for @${user.username}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);

  const token = signSessionToken({ uid: user.id, username: user.username, roleId: user.roleId });
  res.json({
    token,
    user: toPublicUser(user),
    role,
    roles: db.roles,
    settings: db.settings,
  });
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, actualRole, effectiveRole, isPreviewing } = req.auth!;
  res.json({
    user: toPublicUser(user),
    actualRole,
    role: effectiveRole,
    isPreviewing,
    roles: db.roles,
    settings: db.settings,
    backupEncryptionEnabled: isBackupEncryptionConfigured(),
  });
});

// ============================================================================
// PUBLIC CUSTOMER TRACKING PORTAL (NO LOGIN REQUIRED, PII-REDACTED)
// ============================================================================

app.get('/api/tracking/:trackingCode', (req, res) => {
  const db = loadDb();
  const code = req.params.trackingCode.trim().toUpperCase();
  const shipment = db.shipments.find((s) => s.trackingCode.toUpperCase() === code);
  if (!shipment) {
    res.status(404).json({ error: `No shipment found with tracking code ${code}.` });
    return;
  }
  const epod = db.epods.find((e) => e.shipmentId === shipment.id);
  // Strictly PII-redacted response (no driver phone, no customer email/phone, no billing rates)
  res.json({
    trackingCode: shipment.trackingCode,
    status: shipment.status,
    priority: shipment.priority,
    cargoTitle: shipment.cargoTitle,
    packageCount: shipment.packageCount,
    cargoWeightKg: shipment.cargoWeightKg,
    originCity: shipment.originCity,
    destinationCity: shipment.destinationCity,
    originCoords: shipment.originCoords,
    destinationCoords: shipment.destinationCoords,
    currentCoords: shipment.currentCoords,
    heading: shipment.heading,
    speedKmh: shipment.speedKmh,
    progressPct: shipment.progressPct,
    distanceKm: shipment.distanceKm,
    etaHours: shipment.etaHours,
    etaIso: shipment.etaIso,
    delayReason: shipment.delayReason || null,
    vehicleType: shipment.vehicleType,
    carrierName: shipment.carrierName,
    epodVerified: shipment.epodVerified || Boolean(epod?.verified),
    epodSubmittedAt: epod?.submittedAt ?? null,
    milestones: shipment.milestones.map((m) => ({
      id: m.id,
      status: m.status,
      location: m.location,
      note: m.note,
      timestamp: m.timestamp,
    })),
    updatedAt: shipment.updatedAt,
    companyName: db.settings.companyName,
    hotlinePhone: db.settings.hotlinePhone,
  });
});

// ============================================================================
// LIVE MAP, SHIPMENTS & TELEMETRY
// ============================================================================

app.get('/api/shipments', requirePermission('map', 'live_tracking', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ shipments: db.shipments });
});

app.post('/api/shipments', requirePermission('map', 'live_tracking', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<Shipment> & {
    originCity: string;
    destinationCity: string;
    cargoTitle: string;
  };
  if (!body.originCity || !body.destinationCity || !body.cargoTitle) {
    res.status(400).json({ error: 'Origin, destination, and cargo title are required.' });
    return;
  }
  const originHub = getHubByName(body.originCity, db.settings.operatingHubs);
  const destHub = getHubByName(body.destinationCity, db.settings.operatingHubs);
  const distanceKm = haversineDistanceKm(originHub, destHub);
  const vehicle = body.vehicleId ? db.vehicles.find((v) => v.id === body.vehicleId) : undefined;
  const nowIso = new Date().toISOString();
  const trackingCode = generateTrackingCode(db);
  const status: ShipmentStatus = body.status ?? (vehicle ? 'Dispatched' : 'Pending');
  const etaHours = Math.max(2, Math.round(distanceKm / 55));

  const shipment: Shipment = {
    id: `shp-${crypto.randomUUID().slice(0, 8)}`,
    trackingCode,
    customerId: body.customerId,
    customerName: body.customerName?.trim() || 'Direct Corridor Shipper',
    cargoTitle: body.cargoTitle.trim(),
    cargoWeightKg: Number(body.cargoWeightKg) || 12000,
    packageCount: Number(body.packageCount) || 100,
    priority: (body.priority as LoadPriority) || 'Standard',
    originCity: originHub.name,
    destinationCity: destHub.name,
    originCoords: { lat: originHub.lat, lng: originHub.lng },
    destinationCoords: { lat: destHub.lat, lng: destHub.lng },
    currentCoords: { lat: originHub.lat, lng: originHub.lng },
    heading: calculateBearing(originHub, destHub),
    speedKmh: status === 'In-Transit' || status === 'Dispatched' ? 52 : 0,
    progressPct: status === 'Dispatched' ? 6 : 0,
    distanceKm,
    etaHours,
    etaIso: new Date(Date.now() + etaHours * 3600 * 1000).toISOString(),
    status,
    vehicleId: vehicle?.id,
    vehiclePlate: vehicle?.plateNumber || body.vehiclePlate || 'UNASSIGNED',
    vehicleType: vehicle?.vehicleType || (body.vehicleType as VehicleType) || 'Xamuul Weyn 20T',
    driverName: vehicle?.driverName || body.driverName || 'Assigned at Gate',
    driverPhone: vehicle?.driverPhone || body.driverPhone || db.settings.hotlinePhone,
    carrierName: vehicle?.carrierName || body.carrierName || db.settings.companyName,
    rateUsd: Number(body.rateUsd) || 1450,
    epodVerified: false,
    milestones: [
      {
        id: `ms-${crypto.randomUUID().slice(0, 6)}`,
        status,
        location: `${originHub.name} Freight Terminal`,
        note: `Load ${trackingCode} created and queued for ${originHub.name} → ${destHub.name}.`,
        timestamp: nowIso,
        actor: user.fullName,
      },
    ],
    telemetryHistory: [
      {
        lat: originHub.lat,
        lng: originHub.lng,
        speedKmh: 0,
        heading: calculateBearing(originHub, destHub),
        timestamp: nowIso,
      },
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (vehicle) {
    vehicle.availability = 'On-Trip';
    vehicle.activeShipmentId = shipment.id;
  }

  db.shipments.unshift(shipment);
  triggerMatchingAlertRules(db, status, {
    category: 'shipment',
    title: `New Load ${status} — ${trackingCode}`,
    message: `${shipment.originCity} → ${shipment.destinationCity} (${shipment.cargoTitle})`,
    shipmentId: shipment.id,
    trackingCode,
  });
  appendHistoryAction(db, {
    module: 'Dispatch',
    action: 'SHIPMENT_CREATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: trackingCode,
    summary: `Dispatched ${trackingCode} (${shipment.originCity} → ${shipment.destinationCity}).`,
  });
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `shipments/${shipment.id}`,
    summary: `Created shipment ${trackingCode}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ shipment });
});

app.patch('/api/shipments/:id/status', requirePermission('map', 'live_tracking', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const shipment = db.shipments.find((s) => s.id === req.params.id);
  if (!shipment) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }
  const { status, note, delayReason, location } = req.body as {
    status?: ShipmentStatus;
    note?: string;
    delayReason?: string;
    location?: string;
  };
  const allowedStatuses: ShipmentStatus[] = ['Pending', 'Dispatched', 'In-Transit', 'Delayed', 'Delivered'];
  if (!status || !allowedStatuses.includes(status)) {
    res.status(400).json({ error: 'Invalid shipment status.' });
    return;
  }

  const nowIso = new Date().toISOString();
  shipment.status = status;
  shipment.updatedAt = nowIso;
  if (status === 'Delayed') {
    shipment.delayReason = delayReason?.trim() || note?.trim() || 'Operational corridor delay reported.';
    shipment.speedKmh = 0;
  } else {
    shipment.delayReason = undefined;
  }
  if (status === 'Dispatched' && shipment.progressPct < 8) {
    shipment.progressPct = 8;
    shipment.speedKmh = 52;
  }
  if (status === 'In-Transit') {
    if (shipment.progressPct < 20) shipment.progressPct = 25;
    shipment.speedKmh = 60;
  }
  if (status === 'Delivered') {
    shipment.progressPct = 100;
    shipment.speedKmh = 0;
    shipment.etaHours = 0;
    shipment.currentCoords = { ...shipment.destinationCoords };
    releaseVehicleForShipment(db, shipment);
  } else {
    shipment.currentCoords = interpolateCoords(
      shipment.originCoords,
      shipment.destinationCoords,
      shipment.progressPct
    );
  }

  shipment.milestones.push({
    id: `ms-${crypto.randomUUID().slice(0, 6)}`,
    status,
    location: location?.trim() || (status === 'Delivered' ? `${shipment.destinationCity} Hub` : `${shipment.originCity} → ${shipment.destinationCity}`),
    note: note?.trim() || delayReason?.trim() || `Status updated to ${status}.`,
    timestamp: nowIso,
    actor: user.fullName,
  });

  triggerMatchingAlertRules(db, status, {
    category: 'shipment',
    title: `Shipment ${status} — ${shipment.trackingCode}`,
    message: note?.trim() || delayReason?.trim() || `${shipment.originCity} → ${shipment.destinationCity} marked ${status}.`,
    shipmentId: shipment.id,
    trackingCode: shipment.trackingCode,
  });
  appendHistoryAction(db, {
    module: 'Dispatch',
    action: 'STATUS_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: shipment.trackingCode,
    summary: `Updated ${shipment.trackingCode} status to ${status}.`,
  });
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: status === 'Delayed' ? 'Warning' : 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `shipments/${shipment.id}`,
    summary: `Changed ${shipment.trackingCode} status to ${status}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ shipment });
});

app.post('/api/telemetry/ingest', requirePermission('map', 'telemetry_sim', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { shipmentId, lat, lng, speedKmh, heading, progressPct, clientMutationId } = req.body as {
    shipmentId?: string;
    lat?: number;
    lng?: number;
    speedKmh?: number;
    heading?: number;
    progressPct?: number;
    clientMutationId?: string;
  };
  if (clientMutationId && db.meta.processedMutationIds.includes(clientMutationId)) {
    const existing = db.shipments.find((s) => s.id === shipmentId);
    res.json({ deduplicated: true, shipment: existing ?? null });
    return;
  }
  const shipment = db.shipments.find((s) => s.id === shipmentId);
  if (!shipment) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }
  const nowIso = new Date().toISOString();
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    shipment.currentCoords = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
  }
  if (typeof speedKmh === 'number' && Number.isFinite(speedKmh)) {
    shipment.speedKmh = Math.max(0, Math.min(130, Math.round(speedKmh)));
  }
  if (typeof heading === 'number' && Number.isFinite(heading)) {
    shipment.heading = ((Math.round(heading) % 360) + 360) % 360;
  }
  if (typeof progressPct === 'number' && Number.isFinite(progressPct)) {
    shipment.progressPct = Math.max(0, Math.min(100, Math.round(progressPct)));
  }
  const remainingKm = Math.round(shipment.distanceKm * (1 - shipment.progressPct / 100));
  shipment.etaHours = shipment.status === 'Delivered' ? 0 : Math.max(1, Math.round(remainingKm / Math.max(35, shipment.speedKmh || 50)));
  shipment.etaIso = new Date(Date.now() + shipment.etaHours * 3600 * 1000).toISOString();
  shipment.updatedAt = nowIso;
  shipment.telemetryHistory.push({
    lat: shipment.currentCoords.lat,
    lng: shipment.currentCoords.lng,
    speedKmh: shipment.speedKmh,
    heading: shipment.heading,
    timestamp: nowIso,
  });
  if (shipment.telemetryHistory.length > 40) {
    shipment.telemetryHistory = shipment.telemetryHistory.slice(-40);
  }
  if (clientMutationId) {
    db.meta.processedMutationIds.push(clientMutationId);
    if (db.meta.processedMutationIds.length > 1000) {
      db.meta.processedMutationIds = db.meta.processedMutationIds.slice(-1000);
    }
  }
  saveDb(db);
  res.json({ deduplicated: false, shipment });
});

app.post('/api/telemetry/simulate-tick', requirePermission('map', 'telemetry_sim', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  for (const shp of db.shipments) {
    if (shp.status === 'Dispatched' || shp.status === 'In-Transit') {
      const step = Math.floor(4 + Math.random() * 6);
      shp.progressPct = Math.min(99, shp.progressPct + step);
      shp.status = 'In-Transit';
      const nextPos = interpolateCoords(shp.originCoords, shp.destinationCoords, shp.progressPct);
      const lookAhead = interpolateCoords(shp.originCoords, shp.destinationCoords, Math.min(100, shp.progressPct + 4));
      shp.heading = calculateBearing(nextPos, lookAhead);
      shp.currentCoords = nextPos;
      shp.speedKmh = Math.floor(48 + Math.random() * 24);
      const remainingKm = Math.round(shp.distanceKm * (1 - shp.progressPct / 100));
      shp.etaHours = Math.max(1, Math.round(remainingKm / Math.max(40, shp.speedKmh)));
      shp.etaIso = new Date(Date.now() + shp.etaHours * 3600 * 1000).toISOString();
      shp.updatedAt = nowIso;
      shp.telemetryHistory.push({
        lat: nextPos.lat,
        lng: nextPos.lng,
        speedKmh: shp.speedKmh,
        heading: shp.heading,
        timestamp: nowIso,
      });
      if (shp.telemetryHistory.length > 40) shp.telemetryHistory = shp.telemetryHistory.slice(-40);
      updatedCount++;
    }
  }

  appendHistoryAction(db, {
    module: 'Telemetry',
    action: 'SIMULATE_TICK',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    summary: `Simulated live GPS telemetry tick across ${updatedCount} active corridor trucks.`,
  });
  saveDb(db);
  res.json({ updatedCount, shipments: db.shipments });
});

// ============================================================================
// CUSTOMERS MARKETPLACE & LOAD REQUESTS
// ============================================================================

app.get('/api/customers', requirePermission('customers', 'directory', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ customers: db.customers });
});

app.post('/api/customers', requirePermission('customers', 'directory', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<CustomerCompany>;
  if (!body.companyName?.trim() || !body.contactName?.trim() || !body.city?.trim()) {
    res.status(400).json({ error: 'Company name, contact name, and city are required.' });
    return;
  }
  const customer: CustomerCompany = {
    id: `cust-${crypto.randomUUID().slice(0, 8)}`,
    companyName: body.companyName.trim(),
    registrationCode: body.registrationCode?.trim() || `SOM-COM-${Math.floor(1000 + Math.random() * 8999)}`,
    contactName: body.contactName.trim(),
    email: body.email?.trim() || '',
    phone: body.phone?.trim() || '',
    city: body.city.trim(),
    industry: body.industry?.trim() || 'General Freight',
    verified: Boolean(body.verified),
    totalLoads: 0,
    createdAt: new Date().toISOString(),
  };
  db.customers.unshift(customer);
  appendHistoryAction(db, {
    module: 'Customers',
    action: 'CUSTOMER_REGISTERED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: customer.registrationCode,
    summary: `Registered customer company ${customer.companyName} (${customer.city}).`,
  });
  saveDb(db);
  res.status(201).json({ customer });
});

app.patch('/api/customers/:id/verify', requirePermission('customers', 'directory', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const customer = db.customers.find((c) => c.id === req.params.id);
  if (!customer) {
    res.status(404).json({ error: 'Customer company not found.' });
    return;
  }
  customer.verified = Boolean(req.body.verified);
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `customers/${customer.id}`,
    summary: `${customer.verified ? 'Verified' : 'Unverified'} customer ${customer.companyName}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ customer });
});

app.patch('/api/customers/:id', requirePermission('customers', 'directory', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const customer = db.customers.find((c) => c.id === req.params.id);
  if (!customer) {
    res.status(404).json({ error: 'Customer company not found.' });
    return;
  }

  const body = req.body as Partial<CustomerCompany>;
  const companyName = typeof body.companyName === 'string' ? body.companyName.trim().slice(0, 140) : '';
  const contactName = typeof body.contactName === 'string' ? body.contactName.trim().slice(0, 120) : '';
  const city = typeof body.city === 'string' ? body.city.trim().slice(0, 80) : '';
  if (!companyName || !contactName || !city) {
    res.status(400).json({ error: 'Company name, contact name, and city are required.' });
    return;
  }

  const previousName = customer.companyName;
  customer.companyName = companyName;
  customer.contactName = contactName;
  customer.city = city;
  if (typeof body.email === 'string') customer.email = body.email.trim().slice(0, 160);
  if (typeof body.phone === 'string') customer.phone = body.phone.trim().slice(0, 40);
  if (typeof body.industry === 'string') customer.industry = body.industry.trim().slice(0, 100) || 'General Freight';
  if (typeof body.registrationCode === 'string' && body.registrationCode.trim()) {
    customer.registrationCode = body.registrationCode.trim().slice(0, 60);
  }
  if (typeof body.verified === 'boolean') {
    customer.verified = body.verified;
  }

  if (previousName !== customer.companyName) {
    for (const lr of db.loadRequests) {
      if (lr.customerId === customer.id) {
        lr.customerName = customer.companyName;
      }
    }
  }

  appendHistoryAction(db, {
    module: 'Customers',
    action: 'CUSTOMER_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: customer.registrationCode,
    summary: `Updated shipper company ${customer.companyName} (${customer.city}).`,
  });
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `customers/${customer.id}`,
    summary: `Updated shipper profile for ${customer.companyName}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ customer });
});

app.delete('/api/customers/:id', requirePermission('customers', 'directory', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const idx = db.customers.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Customer company not found.' });
    return;
  }

  const [removed] = db.customers.splice(idx, 1);
  appendHistoryAction(db, {
    module: 'Customers',
    action: 'CUSTOMER_DELETED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: removed.registrationCode,
    summary: `Deleted shipper company ${removed.companyName} (${removed.city}).`,
  });
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `customers/${removed.id}`,
    summary: `Removed shipper company ${removed.companyName} from directory.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true, deletedId: removed.id });
});

app.get('/api/load-requests', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const perms = req.auth!.effectiveRole.permissions;
  const canRead =
    hasPermission(perms, 'customers', 'submissions', 'read') ||
    hasPermission(perms, 'customers', 'customer_view', 'read') ||
    hasPermission(perms, 'fleet', 'load_board', 'read');
  if (!canRead) {
    res.status(403).json({ error: 'Permission denied for load requests.' });
    return;
  }
  res.json({ loadRequests: db.loadRequests, settings: db.settings });
});

app.post('/api/load-requests', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const canWrite =
    hasPermission(effectiveRole.permissions, 'customers', 'customer_view', 'write') ||
    hasPermission(effectiveRole.permissions, 'customers', 'submissions', 'write');
  if (!canWrite) {
    res.status(403).json({ error: 'Permission denied to submit load requests.' });
    return;
  }
  const body = req.body as Partial<LoadRequest>;
  if (!body.originCity || !body.destinationCity || !body.cargoTitle?.trim()) {
    res.status(400).json({ error: 'Origin, destination, and cargo title are required.' });
    return;
  }
  const matchedCustomer = body.customerId
    ? db.customers.find((c) => c.id === body.customerId)
    : db.customers[0];
  const nowIso = new Date().toISOString();
  const requestCode = generateLoadRequestCode(db);
  const initialStatus: LoadRequest['status'] = db.settings.requireAdminApprovalForLoads
    ? 'PendingReview'
    : 'Published';

  const lr: LoadRequest = {
    id: `lr-${crypto.randomUUID().slice(0, 8)}`,
    requestCode,
    customerId: matchedCustomer?.id || 'cust-direct',
    customerName: body.customerName?.trim() || matchedCustomer?.companyName || user.fullName,
    originCity: getHubByName(body.originCity, db.settings.operatingHubs).name,
    destinationCity: getHubByName(body.destinationCity, db.settings.operatingHubs).name,
    cargoTitle: body.cargoTitle.trim(),
    cargoDescription: body.cargoDescription?.trim() || '',
    packageCount: Math.max(1, Number(body.packageCount) || 1),
    weightKg: Math.max(100, Number(body.weightKg) || 5000),
    requiredVehicleType: VEHICLE_TYPES.includes(body.requiredVehicleType as VehicleType)
      ? (body.requiredVehicleType as VehicleType)
      : 'Xamuul Weyn 20T',
    priority: (body.priority as LoadPriority) || 'Standard',
    offeredRateUsd: Math.max(100, Number(body.offeredRateUsd) || 1000),
    pickupDate: body.pickupDate || new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10),
    status: initialStatus,
    applications: [],
    createdBy: user.fullName,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (matchedCustomer) matchedCustomer.totalLoads += 1;
  db.loadRequests.unshift(lr);
  db.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    category: 'workflow',
    channel: 'email',
    triggerEvent: 'Workflow',
    title:
      initialStatus === 'PendingReview'
        ? `Load Request Pending Review — ${requestCode}`
        : `Load Auto-Published — ${requestCode}`,
    message: `${lr.customerName} submitted ${lr.cargoTitle} (${lr.originCity} → ${lr.destinationCity}).`,
    read: false,
    loadRequestId: lr.id,
    createdAt: nowIso,
  });
  appendHistoryAction(db, {
    module: 'Customers',
    action: 'LOAD_REQUEST_SUBMITTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: requestCode,
    summary: `Submitted ${requestCode} (${lr.originCity} → ${lr.destinationCity}, ${initialStatus}).`,
  });
  saveDb(db);
  res.status(201).json({ loadRequest: lr });
});

app.patch('/api/load-requests/:id/review', requirePermission('customers', 'submissions', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const lr = db.loadRequests.find((item) => item.id === req.params.id);
  if (!lr) {
    res.status(404).json({ error: 'Load request not found.' });
    return;
  }
  const { decision, reviewNote } = req.body as { decision?: 'Published' | 'Rejected'; reviewNote?: string };
  if (decision !== 'Published' && decision !== 'Rejected') {
    res.status(400).json({ error: 'Decision must be Published or Rejected.' });
    return;
  }
  lr.status = decision;
  lr.reviewNote = reviewNote?.trim() || '';
  lr.reviewedBy = user.fullName;
  lr.updatedAt = new Date().toISOString();

  db.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    category: 'workflow',
    channel: 'email',
    triggerEvent: 'Workflow',
    title: `Load ${decision} — ${lr.requestCode}`,
    message: `${lr.cargoTitle} (${lr.originCity} → ${lr.destinationCity}) marked ${decision} by ${user.fullName}.`,
    read: false,
    loadRequestId: lr.id,
    createdAt: lr.updatedAt,
  });
  appendHistoryAction(db, {
    module: 'Customers',
    action: decision === 'Published' ? 'LOAD_PUBLISHED' : 'LOAD_REJECTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: lr.requestCode,
    summary: `${decision} load request ${lr.requestCode}.`,
  });
  saveDb(db);
  res.json({ loadRequest: lr });
});

// ============================================================================
// FLEET VEHICLES & LOAD BOARD BIDDING
// ============================================================================

app.get('/api/vehicles', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const perms = req.auth!.effectiveRole.permissions;
  const canRead =
    hasPermission(perms, 'fleet', 'registry', 'read') ||
    hasPermission(perms, 'fleet', 'load_board', 'read') ||
    hasPermission(perms, 'map', 'live_tracking', 'read');
  if (!canRead) {
    res.status(403).json({ error: 'Permission denied for fleet vehicles.' });
    return;
  }
  res.json({ vehicles: db.vehicles });
});

app.post('/api/vehicles', requirePermission('fleet', 'registry', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<FleetVehicle>;
  if (!body.plateNumber?.trim() || !body.driverName?.trim()) {
    res.status(400).json({ error: 'Plate number and driver name are required.' });
    return;
  }
  const vType: VehicleType = VEHICLE_TYPES.includes(body.vehicleType as VehicleType)
    ? (body.vehicleType as VehicleType)
    : 'Xamuul Weyn 20T';
  const vehicle: FleetVehicle = {
    id: `veh-${crypto.randomUUID().slice(0, 8)}`,
    plateNumber: body.plateNumber.trim().toUpperCase(),
    trailerNumber: body.trailerNumber?.trim().toUpperCase() || undefined,
    vehicleType: vType,
    capacityKg: Number(body.capacityKg) || VEHICLE_DEFAULT_CAPACITY[vType],
    driverName: body.driverName.trim(),
    driverPhone: body.driverPhone?.trim() || '+252 63 500 0000',
    carrierName: body.carrierName?.trim() || db.settings.companyName,
    homeHub: getHubByName(body.homeHub || 'Muqdisho', db.settings.operatingHubs).name,
    currentHub: getHubByName(body.currentHub || body.homeHub || 'Muqdisho', db.settings.operatingHubs).name,
    availability: body.availability === 'Maintenance' ? 'Maintenance' : 'Available',
    gpsDeviceId: body.gpsDeviceId?.trim() || `GPS-HORN-${Math.floor(200 + Math.random() * 799)}`,
    lastServiceDate: body.lastServiceDate || new Date().toISOString().slice(0, 10),
    createdAt: new Date().toISOString(),
  };
  db.vehicles.unshift(vehicle);
  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'VEHICLE_REGISTERED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: vehicle.plateNumber,
    summary: `Added ${vehicle.vehicleType} (${vehicle.plateNumber}) driven by ${vehicle.driverName}.`,
  });
  saveDb(db);
  res.status(201).json({ vehicle });
});

app.patch('/api/vehicles/:id', requirePermission('fleet', 'registry', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const vehicle = db.vehicles.find((v) => v.id === req.params.id);
  if (!vehicle) {
    res.status(404).json({ error: 'Vehicle not found.' });
    return;
  }
  const body = req.body as Partial<FleetVehicle>;
  if (body.plateNumber !== undefined) {
    const trimmed = body.plateNumber.trim().toUpperCase();
    if (!trimmed) {
      res.status(400).json({ error: 'Plate number cannot be empty.' });
      return;
    }
    vehicle.plateNumber = trimmed;
  }
  if (body.trailerNumber !== undefined) {
    vehicle.trailerNumber = body.trailerNumber.trim().toUpperCase() || undefined;
  }
  if (body.vehicleType && VEHICLE_TYPES.includes(body.vehicleType)) {
    vehicle.vehicleType = body.vehicleType;
    if (body.capacityKg === undefined) {
      vehicle.capacityKg = VEHICLE_DEFAULT_CAPACITY[body.vehicleType];
    }
  }
  if (body.capacityKg !== undefined) {
    const cap = Number(body.capacityKg);
    if (!Number.isFinite(cap) || cap <= 0) {
      res.status(400).json({ error: 'Vehicle capacity must be a positive number.' });
      return;
    }
    vehicle.capacityKg = cap;
  }
  if (body.availability && ['Available', 'On-Trip', 'Maintenance'].includes(body.availability)) {
    vehicle.availability = body.availability;
  }
  if (body.homeHub) vehicle.homeHub = getHubByName(body.homeHub, db.settings.operatingHubs).name;
  if (body.currentHub) vehicle.currentHub = getHubByName(body.currentHub, db.settings.operatingHubs).name;
  if (body.driverName !== undefined) {
    const trimmedDriver = body.driverName.trim();
    if (!trimmedDriver) {
      res.status(400).json({ error: 'Driver name cannot be empty.' });
      return;
    }
    vehicle.driverName = trimmedDriver;
  }
  if (body.driverPhone !== undefined) vehicle.driverPhone = body.driverPhone.trim();
  if (body.carrierName !== undefined && body.carrierName.trim()) {
    vehicle.carrierName = body.carrierName.trim();
  }
  if (body.gpsDeviceId !== undefined && body.gpsDeviceId.trim()) {
    vehicle.gpsDeviceId = body.gpsDeviceId.trim().toUpperCase();
  }
  if (body.lastServiceDate) vehicle.lastServiceDate = body.lastServiceDate;

  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'VEHICLE_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: vehicle.plateNumber,
    summary: `Updated vehicle ${vehicle.plateNumber} (${vehicle.availability}, hub: ${vehicle.currentHub}).`,
  });
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `vehicles/${vehicle.id}`,
    summary: `Updated fleet vehicle ${vehicle.plateNumber} (${vehicle.vehicleType}, ${vehicle.driverName}).`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ vehicle });
});

app.delete('/api/vehicles/:id', requirePermission('fleet', 'registry', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const idx = db.vehicles.findIndex((v) => v.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Vehicle not found.' });
    return;
  }
  const target = db.vehicles[idx];
  const hasActiveShipment =
    Boolean(target.activeShipmentId) ||
    db.shipments.some((s) => s.vehicleId === target.id && s.status !== 'Delivered');
  if (target.availability === 'On-Trip' || hasActiveShipment) {
    res.status(400).json({ error: 'Cannot delete a vehicle currently assigned to an active shipment.' });
    return;
  }

  const [removed] = db.vehicles.splice(idx, 1);
  for (const lr of db.loadRequests) {
    if (lr.status === 'Published') {
      lr.applications = lr.applications.filter(
        (app) => !(app.vehicleId === removed.id && app.status === 'Pending')
      );
    }
  }

  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'VEHICLE_DELETED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: removed.plateNumber,
    summary: `Removed ${removed.vehicleType} (${removed.plateNumber}) from fleet registry.`,
  });
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `vehicles/${removed.id}`,
    summary: `Deleted fleet vehicle ${removed.plateNumber} (${removed.driverName}).`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true, deletedId: removed.id });
});

app.post('/api/load-requests/:id/apply', requirePermission('fleet', 'load_board', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const lr = db.loadRequests.find((item) => item.id === req.params.id);
  if (!lr) {
    res.status(404).json({ error: 'Load request not found.' });
    return;
  }
  if (lr.status !== 'Published') {
    res.status(400).json({ error: 'Only Published load requests can accept vehicle bids.' });
    return;
  }
  const { vehicleId, proposedRateUsd, estimatedHours, note } = req.body as {
    vehicleId?: string;
    proposedRateUsd?: number;
    estimatedHours?: number;
    note?: string;
  };
  const vehicle = db.vehicles.find((v) => v.id === vehicleId);
  if (!vehicle) {
    res.status(404).json({ error: 'Selected vehicle not found.' });
    return;
  }
  if (db.settings.onlyIdleVehiclesCanApply && vehicle.availability !== 'Available') {
    res.status(400).json({ error: `Vehicle ${vehicle.plateNumber} is currently ${vehicle.availability}. Only Available (idle) trucks can apply.` });
    return;
  }
  const duplicate = lr.applications.find((a) => a.vehicleId === vehicle.id && a.status === 'Pending');
  if (duplicate) {
    res.status(409).json({ error: `Vehicle ${vehicle.plateNumber} already has an active bid on ${lr.requestCode}.` });
    return;
  }

  const application: VehicleApplication = {
    id: `app-${crypto.randomUUID().slice(0, 8)}`,
    loadRequestId: lr.id,
    vehicleId: vehicle.id,
    vehiclePlate: vehicle.plateNumber,
    vehicleType: vehicle.vehicleType,
    driverName: vehicle.driverName,
    driverPhone: vehicle.driverPhone,
    carrierName: vehicle.carrierName,
    proposedRateUsd: Math.max(100, Number(proposedRateUsd) || lr.offeredRateUsd),
    estimatedHours: Math.max(1, Number(estimatedHours) || 12),
    note: note?.trim() || '',
    status: 'Pending',
    submittedBy: user.fullName,
    createdAt: new Date().toISOString(),
  };
  lr.applications.unshift(application);
  lr.updatedAt = application.createdAt;

  db.notifications.unshift({
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    category: 'workflow',
    channel: 'email',
    triggerEvent: 'Workflow',
    title: `New Carrier Bid on ${lr.requestCode}`,
    message: `${vehicle.plateNumber} (${vehicle.carrierName}) bid $${application.proposedRateUsd} (${application.estimatedHours}h).`,
    read: false,
    loadRequestId: lr.id,
    createdAt: application.createdAt,
  });
  appendHistoryAction(db, {
    module: 'Fleet',
    action: 'BID_SUBMITTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: lr.requestCode,
    summary: `Vehicle ${vehicle.plateNumber} bid $${application.proposedRateUsd} on ${lr.requestCode}.`,
  });
  saveDb(db);
  res.status(201).json({ application, loadRequest: lr });
});

app.post(
  '/api/load-requests/:id/applications/:appId/accept',
  requirePermission('fleet', 'load_board', 'update'),
  (req: AuthedRequest, res) => {
    const db = loadDb();
    const { user, effectiveRole } = req.auth!;
    const lr = db.loadRequests.find((item) => item.id === req.params.id);
    if (!lr) {
      res.status(404).json({ error: 'Load request not found.' });
      return;
    }
    if (lr.status !== 'Published') {
      res.status(400).json({ error: 'Load request is no longer open for assignment.' });
      return;
    }
    const targetApp = lr.applications.find((a) => a.id === req.params.appId);
    if (!targetApp) {
      res.status(404).json({ error: 'Vehicle bid not found.' });
      return;
    }
    const vehicle = db.vehicles.find((v) => v.id === targetApp.vehicleId);
    if (!vehicle) {
      res.status(404).json({ error: 'Assigned vehicle no longer exists.' });
      return;
    }
    if (db.settings.onlyIdleVehiclesCanApply && vehicle.availability !== 'Available') {
      res.status(400).json({ error: `Vehicle ${vehicle.plateNumber} is no longer Available.` });
      return;
    }

    const nowIso = new Date().toISOString();
    for (const appItem of lr.applications) {
      appItem.status = appItem.id === targetApp.id ? 'Accepted' : 'Declined';
    }
    lr.status = 'Assigned';
    lr.updatedAt = nowIso;

    const originHub = getHubByName(lr.originCity, db.settings.operatingHubs);
    const destHub = getHubByName(lr.destinationCity, db.settings.operatingHubs);
    const distanceKm = haversineDistanceKm(originHub, destHub);
    const trackingCode = generateTrackingCode(db);
    const initialShipStatus: ShipmentStatus = db.settings.autoDispatchShipmentOnAccept
      ? 'Dispatched'
      : 'Pending';

    const shipment: Shipment = {
      id: `shp-${crypto.randomUUID().slice(0, 8)}`,
      trackingCode,
      linkedLoadRequestId: lr.id,
      customerId: lr.customerId,
      customerName: lr.customerName,
      cargoTitle: lr.cargoTitle,
      cargoWeightKg: lr.weightKg,
      packageCount: lr.packageCount,
      priority: lr.priority,
      originCity: originHub.name,
      destinationCity: destHub.name,
      originCoords: { lat: originHub.lat, lng: originHub.lng },
      destinationCoords: { lat: destHub.lat, lng: destHub.lng },
      currentCoords: { lat: originHub.lat, lng: originHub.lng },
      heading: calculateBearing(originHub, destHub),
      speedKmh: initialShipStatus === 'Dispatched' ? 50 : 0,
      progressPct: initialShipStatus === 'Dispatched' ? 5 : 0,
      distanceKm,
      etaHours: targetApp.estimatedHours,
      etaIso: new Date(Date.now() + targetApp.estimatedHours * 3600 * 1000).toISOString(),
      status: initialShipStatus,
      vehicleId: vehicle.id,
      vehiclePlate: vehicle.plateNumber,
      vehicleType: vehicle.vehicleType,
      driverName: vehicle.driverName,
      driverPhone: vehicle.driverPhone,
      carrierName: vehicle.carrierName,
      rateUsd: targetApp.proposedRateUsd,
      epodVerified: false,
      milestones: [
        {
          id: `ms-${crypto.randomUUID().slice(0, 6)}`,
          status: initialShipStatus,
          location: `${originHub.name} Freight Terminal`,
          note: `Bid accepted for ${vehicle.plateNumber} from load request ${lr.requestCode}.`,
          timestamp: nowIso,
          actor: user.fullName,
        },
      ],
      telemetryHistory: [
        {
          lat: originHub.lat,
          lng: originHub.lng,
          speedKmh: 0,
          heading: calculateBearing(originHub, destHub),
          timestamp: nowIso,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    vehicle.availability = 'On-Trip';
    vehicle.activeShipmentId = shipment.id;
    lr.linkedShipmentId = shipment.id;
    lr.linkedTrackingCode = trackingCode;
    db.shipments.unshift(shipment);

    triggerMatchingAlertRules(db, initialShipStatus, {
      category: 'shipment',
      title: `Bid Accepted & Dispatched — ${trackingCode}`,
      message: `${vehicle.plateNumber} assigned to ${lr.requestCode} (${lr.originCity} → ${lr.destinationCity}).`,
      shipmentId: shipment.id,
      trackingCode,
      loadRequestId: lr.id,
    });
    appendHistoryAction(db, {
      module: 'Fleet',
      action: 'BID_ACCEPTED',
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      entityCode: trackingCode,
      summary: `Accepted ${vehicle.plateNumber} bid on ${lr.requestCode}; created shipment ${trackingCode}.`,
    });
    appendAuditLog(db, {
      actionType: 'UPDATE',
      status: 'Success',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      resource: `load-requests/${lr.id}`,
      summary: `Assigned ${lr.requestCode} to ${vehicle.plateNumber} → ${trackingCode}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
    res.json({ loadRequest: lr, shipment, vehicle });
  }
);

// ============================================================================
// DRIVER ePOD (OFFLINE-SYNC READY WITH IDEMPOTENT clientMutationId)
// ============================================================================

app.get('/api/epods', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const perms = req.auth!.effectiveRole.permissions;
  const canRead =
    hasPermission(perms, 'epod', 'capture', 'read') ||
    hasPermission(perms, 'epod', 'receipts', 'read');
  if (!canRead) {
    res.status(403).json({ error: 'Permission denied for ePOD records.' });
    return;
  }
  res.json({ epods: db.epods });
});

app.post('/api/epods', requirePermission('epod', 'capture', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<EpodSubmission>;
  if (!body.shipmentId || !body.recipientName?.trim() || !body.signatureDataUrl) {
    res.status(400).json({ error: 'Shipment, recipient name, and digital signature are required.' });
    return;
  }
  const mutationId = body.clientMutationId?.trim() || `epod-${crypto.randomUUID()}`;
  const existing = db.epods.find((e) => e.clientMutationId === mutationId);
  if (existing) {
    res.json({ deduplicated: true, epod: existing });
    return;
  }

  const shipment = db.shipments.find((s) => s.id === body.shipmentId);
  if (!shipment) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const epod: EpodSubmission = {
    id: `epod-${crypto.randomUUID().slice(0, 8)}`,
    clientMutationId: mutationId,
    shipmentId: shipment.id,
    trackingCode: shipment.trackingCode,
    recipientName: body.recipientName.trim(),
    recipientTitle: body.recipientTitle?.trim() || 'Receiving Officer',
    deliveryNotes: body.deliveryNotes?.trim() || '',
    signatureDataUrl: body.signatureDataUrl,
    gpsCoords: body.gpsCoords ?? shipment.currentCoords,
    attachments: Array.isArray(body.attachments) ? body.attachments.slice(0, 6) : [],
    submittedBy: user.fullName,
    submittedAt: body.submittedAt || nowIso,
    verified: true,
  };

  db.epods.unshift(epod);
  shipment.epodId = epod.id;
  shipment.epodVerified = true;
  shipment.status = 'Delivered';
  shipment.progressPct = 100;
  shipment.speedKmh = 0;
  shipment.etaHours = 0;
  shipment.currentCoords = { ...shipment.destinationCoords };
  shipment.updatedAt = nowIso;
  shipment.milestones.push({
    id: `ms-${crypto.randomUUID().slice(0, 6)}`,
    status: 'Delivered',
    location: `${shipment.destinationCity} Receiving Hub`,
    note: `ePOD signed by ${epod.recipientName} (${epod.recipientTitle}).`,
    timestamp: nowIso,
    actor: user.fullName,
  });

  // Automatically return linked vehicle to Available!
  releaseVehicleForShipment(db, shipment);

  triggerMatchingAlertRules(db, 'Delivered', {
    category: 'shipment',
    title: `ePOD Verified & Delivered — ${shipment.trackingCode}`,
    message: `Signed by ${epod.recipientName} at ${shipment.destinationCity}. Truck ${shipment.vehiclePlate} returned to Available.`,
    shipmentId: shipment.id,
    trackingCode: shipment.trackingCode,
  });
  appendHistoryAction(db, {
    module: 'ePOD',
    action: 'EPOD_SUBMITTED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: shipment.trackingCode,
    summary: `Submitted verified ePOD for ${shipment.trackingCode}; released ${shipment.vehiclePlate}.`,
  });
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `epods/${epod.id}`,
    summary: `Verified ePOD receipt for ${shipment.trackingCode}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ deduplicated: false, epod, shipment });
});

// ============================================================================
// WAREHOUSE & INVENTORY + INBOUND WMS WEBHOOK
// ============================================================================

app.get('/api/inventory', requirePermission('inventory', 'stock', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({
    inventory: db.inventory,
    webhookSecretConfigured: Boolean(process.env.INVENTORY_WEBHOOK_SECRET?.trim()),
  });
});

app.post('/api/inventory', requirePermission('inventory', 'stock', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<InventoryItem>;
  if (!body.sku?.trim() || !body.name?.trim() || !body.hubCity?.trim()) {
    res.status(400).json({ error: 'SKU, item name, and hub city are required.' });
    return;
  }
  const skuUpper = body.sku.trim().toUpperCase();
  if (db.inventory.some((i) => i.sku.toUpperCase() === skuUpper)) {
    res.status(409).json({ error: `SKU ${skuUpper} already exists.` });
    return;
  }
  const item: InventoryItem = {
    id: `inv-${crypto.randomUUID().slice(0, 8)}`,
    sku: skuUpper,
    name: body.name.trim(),
    category: body.category?.trim() || 'General Cargo',
    hubCity: getHubByName(body.hubCity, db.settings.operatingHubs).name,
    warehouseZone: body.warehouseZone?.trim() || 'Main Bay 1',
    unit: body.unit?.trim() || 'units',
    quantityOnHand: Math.max(0, Number(body.quantityOnHand) || 0),
    reservedQty: Math.max(0, Number(body.reservedQty) || 0),
    reorderThreshold: Math.max(0, Number(body.reorderThreshold) || 25),
    lastSyncedAt: new Date().toISOString(),
    source: 'manual',
  };
  db.inventory.unshift(item);
  if (item.quantityOnHand < item.reorderThreshold) {
    triggerMatchingAlertRules(db, 'LowStock', {
      category: 'system',
      title: `Low Stock Alert — ${item.sku} (${item.hubCity})`,
      message: `${item.name}: ${item.quantityOnHand} ${item.unit} on hand (threshold: ${item.reorderThreshold}).`,
    });
  }
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'SKU_CREATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: item.sku,
    summary: `Added SKU ${item.sku} (${item.quantityOnHand} ${item.unit}) at ${item.hubCity}.`,
  });
  saveDb(db);
  res.status(201).json({ item });
});

app.patch('/api/inventory/:id', requirePermission('inventory', 'stock', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const item = db.inventory.find((i) => i.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Inventory SKU not found.' });
    return;
  }
  const body = req.body as Partial<InventoryItem>;
  if (body.sku?.trim()) {
    const nextSku = body.sku.trim().toUpperCase();
    const conflict = db.inventory.find(
      (i) => i.id !== item.id && i.sku.toUpperCase() === nextSku
    );
    if (conflict) {
      res.status(409).json({ error: `SKU ${nextSku} already exists.` });
      return;
    }
    item.sku = nextSku;
  }
  if (body.name?.trim()) item.name = body.name.trim();
  if (body.category?.trim()) item.category = body.category.trim();
  if (body.hubCity?.trim()) item.hubCity = getHubByName(body.hubCity, db.settings.operatingHubs).name;
  if (body.unit?.trim()) item.unit = body.unit.trim();
  if (typeof body.quantityOnHand === 'number') item.quantityOnHand = Math.max(0, Math.round(body.quantityOnHand));
  if (typeof body.reservedQty === 'number') item.reservedQty = Math.max(0, Math.round(body.reservedQty));
  if (typeof body.reorderThreshold === 'number') item.reorderThreshold = Math.max(0, Math.round(body.reorderThreshold));
  if (body.warehouseZone?.trim()) item.warehouseZone = body.warehouseZone.trim();
  item.lastSyncedAt = new Date().toISOString();

  if (item.quantityOnHand < item.reorderThreshold) {
    triggerMatchingAlertRules(db, 'LowStock', {
      category: 'system',
      title: `Low Stock Alert — ${item.sku} (${item.hubCity})`,
      message: `${item.name} dropped to ${item.quantityOnHand} ${item.unit} (reorder threshold: ${item.reorderThreshold}).`,
    });
  }
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'STOCK_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: item.sku,
    summary: `Updated ${item.sku} (${item.name}) on-hand to ${item.quantityOnHand} ${item.unit} (${item.hubCity}).`,
  });
  saveDb(db);
  res.json({ item });
});

app.delete('/api/inventory/:id', requirePermission('inventory', 'stock', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const idx = db.inventory.findIndex((i) => i.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Inventory SKU not found.' });
    return;
  }
  const [removed] = db.inventory.splice(idx, 1);
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'SKU_DELETED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: removed.sku,
    summary: `Deleted warehouse SKU ${removed.sku} (${removed.name}) from ${removed.hubCity}.`,
  });
  saveDb(db);
  res.json({ ok: true, deletedId: removed.id });
});

// Inbound WMS Webhook verified via HMAC-SHA256 (INVENTORY_WEBHOOK_SECRET) OR authorized Bearer token
app.post('/api/webhooks/inventory/store-command', (req: AuthedRequest, res) => {
  const sigHeader = req.headers['x-webhook-signature'] as string | undefined;
  const hmacValid = verifyInventoryWebhookSignature(req.rawBody || JSON.stringify(req.body), sigHeader);
  let actorName = 'WMS Store Command (HMAC)';
  let actorRole = 'System Webhook';

  if (!hmacValid) {
    const ctx = resolveAuth(req);
    if (!ctx || !hasPermission(ctx.effectiveRole.permissions, 'inventory', 'stock', 'update')) {
      res.status(401).json({
        error: 'Unauthorized WMS webhook: valid x-webhook-signature (HMAC-SHA256) or Bearer token with inventory.stock.update permission required.',
      });
      return;
    }
    actorName = `${ctx.user.fullName} (WMS Sync)`;
    actorRole = ctx.effectiveRole.name;
  }

  const db = loadDb();
  const { sku, delta, quantityOnHand, reservedQty, hubCity, name } = req.body as {
    sku?: string;
    delta?: number;
    quantityOnHand?: number;
    reservedQty?: number;
    hubCity?: string;
    name?: string;
  };
  if (!sku?.trim()) {
    res.status(400).json({ error: 'sku is required in WMS store-command payload.' });
    return;
  }
  const skuUpper = sku.trim().toUpperCase();
  let item = db.inventory.find((i) => i.sku.toUpperCase() === skuUpper);
  const nowIso = new Date().toISOString();
  if (!item) {
    item = {
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      sku: skuUpper,
      name: name?.trim() || `WMS Item ${skuUpper}`,
      category: 'WMS Synced',
      hubCity: getHubByName(hubCity || 'Muqdisho', db.settings.operatingHubs).name,
      warehouseZone: 'Inbound Dock',
      unit: 'units',
      quantityOnHand: Math.max(0, Number(quantityOnHand ?? delta ?? 0)),
      reservedQty: Math.max(0, Number(reservedQty) || 0),
      reorderThreshold: 40,
      lastSyncedAt: nowIso,
      source: 'wms_webhook',
    };
    db.inventory.unshift(item);
  } else {
    if (typeof quantityOnHand === 'number') {
      item.quantityOnHand = Math.max(0, Math.round(quantityOnHand));
    } else if (typeof delta === 'number') {
      item.quantityOnHand = Math.max(0, Math.round(item.quantityOnHand + delta));
    }
    if (typeof reservedQty === 'number') {
      item.reservedQty = Math.max(0, Math.round(reservedQty));
    }
    item.lastSyncedAt = nowIso;
    item.source = 'wms_webhook';
  }

  let lowStockTriggered = false;
  if (item.quantityOnHand < item.reorderThreshold) {
    lowStockTriggered = true;
    triggerMatchingAlertRules(db, 'LowStock', {
      category: 'system',
      title: `WMS Low Stock Alert — ${item.sku} (${item.hubCity})`,
      message: `${item.name} synced at ${item.quantityOnHand} ${item.unit} (below threshold ${item.reorderThreshold}).`,
    });
  }
  appendHistoryAction(db, {
    module: 'Inventory',
    action: 'WMS_WEBHOOK_SYNC',
    actorName,
    actorRole,
    entityCode: item.sku,
    summary: `WMS synced ${item.sku} to ${item.quantityOnHand} ${item.unit} at ${item.hubCity}.`,
  });
  saveDb(db);
  res.json({ item, lowStockTriggered });
});

// ============================================================================
// ANALYTICS & EXPORTS
// ============================================================================

app.get('/api/analytics/summary', requirePermission('analytics', 'kpis', 'read'), (_req, res) => {
  const db = loadDb();
  const shipments = db.shipments;
  const totalShipments = shipments.length;
  const delivered = shipments.filter((s) => s.status === 'Delivered');
  const delayed = shipments.filter((s) => s.status === 'Delayed');
  const onTimeCount = Math.max(0, totalShipments - delayed.length);
  const onTimePct = totalShipments > 0 ? Math.round((onTimeCount / totalShipments) * 100) : 100;
  const totalTonnage = Number(
    (shipments.reduce((acc, s) => acc + s.cargoWeightKg, 0) / 1000).toFixed(1)
  );
  const moving = shipments.filter((s) => s.speedKmh > 0);
  const avgFleetSpeedKmh =
    moving.length > 0
      ? Math.round(moving.reduce((acc, s) => acc + s.speedKmh, 0) / moving.length)
      : 0;
  const avgTransitHours =
    totalShipments > 0
      ? Number(
          (
            shipments.reduce((acc, s) => acc + Math.max(3, Math.round(s.distanceKm / 54)), 0) /
            totalShipments
          ).toFixed(1)
        )
      : 0;
  const epodVerifiedCount = shipments.filter((s) => s.epodVerified).length;
  const epodCoveragePct =
    delivered.length > 0 ? Math.round((epodVerifiedCount / delivered.length) * 100) : 100;

  const carrierMap: Record<
    string,
    { carrierName: string; loads: number; delivered: number; delayed: number; revenueUsd: number; tonnage: number }
  > = {};
  for (const s of shipments) {
    if (!carrierMap[s.carrierName]) {
      carrierMap[s.carrierName] = {
        carrierName: s.carrierName,
        loads: 0,
        delivered: 0,
        delayed: 0,
        revenueUsd: 0,
        tonnage: 0,
      };
    }
    const row = carrierMap[s.carrierName];
    row.loads += 1;
    if (s.status === 'Delivered') row.delivered += 1;
    if (s.status === 'Delayed') row.delayed += 1;
    row.revenueUsd += s.rateUsd;
    row.tonnage += s.cargoWeightKg / 1000;
  }

  const carrierScorecard = Object.values(carrierMap).map((c) => ({
    ...c,
    tonnage: Number(c.tonnage.toFixed(1)),
    onTimeRate: c.loads > 0 ? Math.round(((c.loads - c.delayed) / c.loads) * 100) : 100,
  }));

  res.json({
    kpis: {
      totalShipments,
      onTimeDeliveryPct: onTimePct,
      avgTransitHours,
      totalTonnage,
      avgFleetSpeedKmh,
      epodCoveragePct,
    },
    carrierScorecard,
    shipments,
  });
});

// ============================================================================
// NOTIFICATIONS ENGINE & ALERT RULES (SSRF-VALIDATED WEBHOOKS)
// ============================================================================

app.get('/api/notifications', requirePermission('notifications', 'inbox', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ notifications: db.notifications, alertRules: db.alertRules });
});

app.patch('/api/notifications/:id/read', requirePermission('notifications', 'inbox', 'update'), (req, res) => {
  const db = loadDb();
  const item = db.notifications.find((n) => n.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  item.read = true;
  saveDb(db);
  res.json({ notification: item });
});

app.post('/api/notifications/read-all', requirePermission('notifications', 'inbox', 'update'), (_req, res) => {
  const db = loadDb();
  for (const n of db.notifications) n.read = true;
  saveDb(db);
  res.json({ ok: true });
});

app.post('/api/alert-rules', requirePermission('notifications', 'rules', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<AlertRule>;
  if (!body.name?.trim() || !body.triggerEvent) {
    res.status(400).json({ error: 'Rule name and trigger event are required.' });
    return;
  }
  if (body.webhookUrl) {
    const check = validateOutboundWebhookUrl(body.webhookUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Blocked outbound webhook URL.' });
      return;
    }
  }
  const rule: AlertRule = {
    id: `rule-${crypto.randomUUID().slice(0, 8)}`,
    name: body.name.trim(),
    triggerEvent: body.triggerEvent,
    channels: Array.isArray(body.channels) && body.channels.length > 0 ? body.channels : ['email'],
    recipientTarget: body.recipientTarget?.trim() || db.settings.supportEmail,
    webhookUrl: body.webhookUrl?.trim() || undefined,
    enabled: body.enabled ?? true,
    createdAt: new Date().toISOString(),
  };
  db.alertRules.unshift(rule);
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `alert-rules/${rule.id}`,
    summary: `Created alert rule "${rule.name}" for ${rule.triggerEvent}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ rule });
});

app.patch('/api/alert-rules/:id', requirePermission('notifications', 'rules', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const rule = db.alertRules.find((r) => r.id === req.params.id);
  if (!rule) {
    res.status(404).json({ error: 'Alert rule not found.' });
    return;
  }
  const body = req.body as Partial<AlertRule>;
  if (body.webhookUrl !== undefined) {
    const check = validateOutboundWebhookUrl(body.webhookUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Blocked outbound webhook URL.' });
      return;
    }
    rule.webhookUrl = body.webhookUrl.trim() || undefined;
  }
  if (typeof body.enabled === 'boolean') rule.enabled = body.enabled;
  if (body.name?.trim()) rule.name = body.name.trim();
  if (body.recipientTarget?.trim()) rule.recipientTarget = body.recipientTarget.trim();
  if (Array.isArray(body.channels) && body.channels.length > 0) rule.channels = body.channels;
  saveDb(db);
  res.json({ rule });
});

app.delete('/api/alert-rules/:id', requirePermission('notifications', 'rules', 'update'), (req, res) => {
  const db = loadDb();
  db.alertRules = db.alertRules.filter((r) => r.id !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

// ============================================================================
// SYSTEM MANAGEMENT CONSOLE (USERS, ROLES, HISTORY, SECURITY AUDIT)
// ============================================================================

app.get('/api/management/users', requirePermission('management', 'users', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ users: db.users.map(toPublicUser), roles: db.roles });
});

app.post('/api/management/users', requirePermission('management', 'users', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const body = req.body as Partial<SystemUser> & { password?: string };
  if (!body.username?.trim() || !body.email?.trim() || !body.fullName?.trim() || !body.roleId) {
    res.status(400).json({ error: 'Username, email, full name, and role are required.' });
    return;
  }
  const cleanUser = body.username.trim().replace(/^@/, '').toLowerCase();
  const cleanEmail = body.email.trim().toLowerCase();
  if (db.users.some((u) => u.username.toLowerCase() === cleanUser || u.email.toLowerCase() === cleanEmail)) {
    res.status(409).json({ error: 'A user with that username or email already exists.' });
    return;
  }
  const role = db.roles.find((r) => r.id === body.roleId);
  if (!role) {
    res.status(400).json({ error: 'Invalid role selected.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const initialStatus =
    body.status && ['Active', 'Locked', 'Disabled'].includes(body.status)
      ? body.status
      : 'Active';
  const created: SystemUser = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    username: cleanUser,
    email: cleanEmail,
    fullName: body.fullName.trim(),
    phone: body.phone?.trim() || '',
    roleId: role.id,
    roleName: role.name,
    status: initialStatus,
    linkedDriverId: body.linkedDriverId || undefined,
    terminal: body.terminal?.trim() || '',
    region: body.region?.trim() || '',
    avatarUrl: sanitizeAvatarUrl(body.avatarUrl),
    passwordHash: body.password && body.password.length >= 6 ? hashPassword(body.password) : '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.users.unshift(created);
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `users/${created.id}`,
    summary: `Created system user @${created.username} with role ${role.name}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  appendHistoryAction(db, {
    module: 'Management',
    action: 'USER_CREATED',
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    entityCode: `@${created.username}`,
    summary: `Provisioned @${created.username} (${role.name}).`,
  });
  saveDb(db);
  res.status(201).json({ user: toPublicUser(created) });
});

app.patch('/api/management/users/:id', requirePermission('management', 'users', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const body = req.body as Partial<SystemUser> & { password?: string };
  const prevStatus = target.status;
  const prevRole = target.roleId;

  if (body.fullName?.trim()) target.fullName = body.fullName.trim();
  if (body.email?.trim()) target.email = body.email.trim().toLowerCase();
  if (body.phone !== undefined) target.phone = body.phone.trim();
  if (body.terminal !== undefined) target.terminal = body.terminal.trim();
  if (body.region !== undefined) target.region = body.region.trim();
  if (body.avatarUrl !== undefined) target.avatarUrl = sanitizeAvatarUrl(body.avatarUrl);
  if (body.linkedDriverId !== undefined) target.linkedDriverId = body.linkedDriverId || undefined;
  if (body.roleId && body.roleId !== target.roleId) {
    const newRole = db.roles.find((r) => r.id === body.roleId);
    if (newRole) {
      target.roleId = newRole.id;
      target.roleName = newRole.name;
    }
  }
  if (body.status && ['Active', 'Locked', 'Disabled'].includes(body.status)) {
    if (target.id === actor.id && body.status !== 'Active') {
      res.status(400).json({ error: 'You cannot lock or disable your own active account.' });
      return;
    }
    target.status = body.status;
  }
  if (typeof body.password === 'string' && body.password.trim().length > 0) {
    if (body.password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    target.passwordHash = hashPassword(body.password);
    if (target.roleId === 'role-super-admin') {
      db.meta.bootstrapped = true;
    }
  }
  target.updatedAt = new Date().toISOString();

  const actionType =
    prevStatus !== target.status && target.status !== 'Active'
      ? 'ACCOUNT_LOCK'
      : prevRole !== target.roleId
      ? 'PERMISSION_CHANGE'
      : 'UPDATE';

  appendAuditLog(db, {
    actionType,
    status: actionType === 'ACCOUNT_LOCK' ? 'Warning' : 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `users/${target.id}`,
    summary: `Updated user @${target.username} (role: ${target.roleName}, status: ${target.status}).`,
    details: { prevStatus, nextStatus: target.status, prevRole, nextRole: target.roleId },
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ user: toPublicUser(target) });
});

app.delete('/api/management/users/:id', requirePermission('management', 'users', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.id === actor.id || target.roleId === 'role-super-admin') {
    res.status(400).json({ error: 'Super Admin or current user cannot be deleted.' });
    return;
  }
  db.users = db.users.filter((u) => u.id !== target.id);
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Warning',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `users/${target.id}`,
    summary: `Deleted user account @${target.username}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true });
});

app.get('/api/management/roles', requirePermission('management', 'roles', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ roles: db.roles });
});

app.post('/api/management/roles', requirePermission('management', 'roles', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const { name, description, permissions } = req.body as {
    name?: string;
    description?: string;
    permissions?: RolePermissionMatrix;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: 'Role name is required.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const role: RolePreset = {
    id: `role-${crypto.randomUUID().slice(0, 8)}`,
    name: name.trim(),
    description: description?.trim() || 'Custom operational role preset.',
    locked: false,
    permissions: permissions ?? createEmptyMatrix(false),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  db.roles.push(role);
  appendAuditLog(db, {
    actionType: 'PERMISSION_CHANGE',
    status: 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `roles/${role.id}`,
    summary: `Created custom role preset "${role.name}".`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ role });
});

app.patch('/api/management/roles/:id', requirePermission('management', 'roles', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const role = db.roles.find((r) => r.id === req.params.id);
  if (!role) {
    res.status(404).json({ error: 'Role preset not found.' });
    return;
  }
  if (role.locked) {
    res.status(403).json({ error: `${role.name} is a locked system preset and cannot be modified.` });
    return;
  }
  const { name, description, permissions } = req.body as Partial<RolePreset>;
  if (name?.trim()) role.name = name.trim();
  if (description !== undefined) role.description = description.trim();
  if (permissions) role.permissions = permissions;
  role.updatedAt = new Date().toISOString();

  for (const u of db.users) {
    if (u.roleId === role.id) u.roleName = role.name;
  }

  appendAuditLog(db, {
    actionType: 'PERMISSION_CHANGE',
    status: 'Success',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `roles/${role.id}`,
    summary: `Updated granular RBAC matrix for role "${role.name}".`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ role });
});

app.delete('/api/management/roles/:id', requirePermission('management', 'roles', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user: actor, effectiveRole } = req.auth!;
  const role = db.roles.find((r) => r.id === req.params.id);
  if (!role) {
    res.status(404).json({ error: 'Role not found.' });
    return;
  }
  if (role.locked) {
    res.status(403).json({ error: 'Locked system presets cannot be deleted.' });
    return;
  }
  const assignedCount = db.users.filter((u) => u.roleId === role.id).length;
  if (assignedCount > 0) {
    res.status(409).json({ error: `Cannot delete role while ${assignedCount} user(s) are assigned to it.` });
    return;
  }
  db.roles = db.roles.filter((r) => r.id !== role.id);
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Warning',
    actorId: actor.id,
    actorName: actor.fullName,
    actorRole: effectiveRole.name,
    resource: `roles/${role.id}`,
    summary: `Deleted custom role preset "${role.name}".`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true });
});

app.get('/api/management/history', requirePermission('management', 'history', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ history: db.historyActions });
});

app.get('/api/management/audit', requirePermission('management', 'audit', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({ auditLogs: db.auditLogs });
});

app.post('/api/management/audit/export-event', requirePermission('management', 'audit', 'export'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const { resource, rowCount } = req.body as { resource?: string; rowCount?: number };
  appendAuditLog(db, {
    actionType: 'EXPORT',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: resource || 'audit/csv',
    summary: `Exported ${rowCount ?? 0} records from ${resource || 'audit log'}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true });
});

// ============================================================================
// SYSTEM SETTINGS, PROFILE & BACKUPS
// ============================================================================

app.get('/api/settings', requireAuth, (_req, res) => {
  const db = loadDb();
  res.json({
    settings: db.settings,
    backupEncryptionEnabled: isBackupEncryptionConfigured(),
  });
});

app.patch('/api/settings', requirePermission('settings', 'general', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as Partial<typeof db.settings> & {
    exportHeaderImage?: string | null;
    exportFooterImage?: string | null;
  };

  const resolveImagePatch = (
    incoming: string | null | undefined,
    existing: string | undefined,
    label: string
  ): { ok: true; value: string | undefined } | { ok: false; error: string } => {
    if (incoming === undefined) return { ok: true, value: existing };
    if (incoming === null || incoming === '') return { ok: true, value: undefined };
    if (typeof incoming !== 'string' || !incoming.startsWith('data:image/')) {
      return { ok: false, error: `${label} must be a valid image data URL.` };
    }
    if (incoming.length > 3_500_000) {
      return { ok: false, error: `${label} image is too large (max ~2.5 MB).` };
    }
    return { ok: true, value: incoming };
  };

  const headerPatch = resolveImagePatch(
    body.exportHeaderImage,
    db.settings.exportHeaderImage,
    'Document header'
  );
  if (!headerPatch.ok) {
    res.status(400).json({ error: headerPatch.error });
    return;
  }
  const footerPatch = resolveImagePatch(
    body.exportFooterImage,
    db.settings.exportFooterImage,
    'Document footer'
  );
  if (!footerPatch.ok) {
    res.status(400).json({ error: footerPatch.error });
    return;
  }

  db.settings = {
    ...db.settings,
    companyName: body.companyName?.trim() || db.settings.companyName,
    hotlinePhone: body.hotlinePhone?.trim() || db.settings.hotlinePhone,
    supportEmail: body.supportEmail?.trim() || db.settings.supportEmail,
    headquartersCity: body.headquartersCity?.trim() || db.settings.headquartersCity,
    defaultLocale: body.defaultLocale || db.settings.defaultLocale,
    currency: body.currency === 'SOS' ? 'SOS' : body.currency === 'USD' ? 'USD' : db.settings.currency,
    requireAdminApprovalForLoads:
      typeof body.requireAdminApprovalForLoads === 'boolean'
        ? body.requireAdminApprovalForLoads
        : db.settings.requireAdminApprovalForLoads,
    onlyIdleVehiclesCanApply:
      typeof body.onlyIdleVehiclesCanApply === 'boolean'
        ? body.onlyIdleVehiclesCanApply
        : db.settings.onlyIdleVehiclesCanApply,
    autoDispatchShipmentOnAccept:
      typeof body.autoDispatchShipmentOnAccept === 'boolean'
        ? body.autoDispatchShipmentOnAccept
        : db.settings.autoDispatchShipmentOnAccept,
    autoDailyBackups:
      typeof body.autoDailyBackups === 'boolean'
        ? body.autoDailyBackups
        : db.settings.autoDailyBackups,
    exportHeaderImage: headerPatch.value,
    exportFooterImage: footerPatch.value,
    updatedAt: new Date().toISOString(),
  };
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: 'settings/general',
    summary: 'Updated company profile, document branding, and workflow settings.',
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ settings: db.settings });
});

app.post('/api/settings/hubs', requirePermission('settings', 'general', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const body = req.body as {
    name?: string;
    region?: string;
    code?: string;
    type?: 'port' | 'hub' | 'border';
    lat?: number | string;
    lng?: number | string;
    active?: boolean;
  };

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
  const region = typeof body.region === 'string' ? body.region.trim().slice(0, 80) : '';
  const rawCode = typeof body.code === 'string' ? body.code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10) : '';
  if (!name || !region) {
    res.status(400).json({ error: 'City name and region (Gobol) are required.' });
    return;
  }

  const currentHubs = [...resolveOperatingHubs(db.settings.operatingHubs)];
  const derivedCode =
    rawCode ||
    name
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase() ||
    `H${Math.floor(10 + Math.random() * 89)}`;

  if (currentHubs.some((h) => h.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: `City "${name}" already exists in operating areas.` });
    return;
  }
  if (currentHubs.some((h) => h.code.toLowerCase() === derivedCode.toLowerCase())) {
    res.status(409).json({ error: `Hub code "${derivedCode}" is already in use.` });
    return;
  }

  const regionPreset = SOMALI_REGION_PRESETS.find((r) => r.region.toLowerCase() === region.toLowerCase());
  const parsedLat = body.lat !== undefined && body.lat !== '' ? Number(body.lat) : regionPreset?.lat ?? 5.1521;
  const parsedLng = body.lng !== undefined && body.lng !== '' ? Number(body.lng) : regionPreset?.lng ?? 46.1996;
  if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90 || !Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
    res.status(400).json({ error: 'GPS coordinates must be valid latitude (-90 to 90) and longitude (-180 to 180).' });
    return;
  }

  const hubType: 'port' | 'hub' | 'border' =
    body.type === 'port' || body.type === 'border' ? body.type : 'hub';

  const newHub = {
    id: `hub-${crypto.randomUUID().slice(0, 8)}`,
    name,
    region,
    code: derivedCode,
    type: hubType,
    lat: Number(parsedLat.toFixed(4)),
    lng: Number(parsedLng.toFixed(4)),
    active: typeof body.active === 'boolean' ? body.active : true,
  };

  currentHubs.push(newHub);
  db.settings = {
    ...db.settings,
    operatingHubs: currentHubs,
    updatedAt: new Date().toISOString(),
  };

  appendHistoryAction(db, {
    module: 'Settings',
    action: 'OPERATING_HUB_ADDED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: newHub.code,
    summary: `Added operating city ${newHub.name} (${newHub.region}) to shipping network.`,
  });
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `settings/hubs/${newHub.id}`,
    summary: `Added operating hub ${newHub.name} in ${newHub.region}.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ hub: newHub, settings: db.settings });
});

app.patch('/api/settings/hubs/:id', requirePermission('settings', 'general', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const currentHubs = [...resolveOperatingHubs(db.settings.operatingHubs)];
  const idx = currentHubs.findIndex((h) => h.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Operating city/hub not found.' });
    return;
  }

  const existing = currentHubs[idx];
  const body = req.body as {
    name?: string;
    region?: string;
    code?: string;
    type?: 'port' | 'hub' | 'border';
    lat?: number | string;
    lng?: number | string;
    active?: boolean;
  };

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : existing.name;
  const region = typeof body.region === 'string' ? body.region.trim().slice(0, 80) : existing.region;
  const code =
    typeof body.code === 'string' && body.code.trim()
      ? body.code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10)
      : existing.code;

  if (!name || !region || !code) {
    res.status(400).json({ error: 'City name, region, and hub code are required.' });
    return;
  }

  if (currentHubs.some((h) => h.id !== existing.id && h.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: `City "${name}" already exists in operating areas.` });
    return;
  }
  if (currentHubs.some((h) => h.id !== existing.id && h.code.toLowerCase() === code.toLowerCase())) {
    res.status(409).json({ error: `Hub code "${code}" is already in use.` });
    return;
  }

  const parsedLat = body.lat !== undefined && body.lat !== '' ? Number(body.lat) : existing.lat;
  const parsedLng = body.lng !== undefined && body.lng !== '' ? Number(body.lng) : existing.lng;
  if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90 || !Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
    res.status(400).json({ error: 'GPS coordinates must be valid latitude (-90 to 90) and longitude (-180 to 180).' });
    return;
  }

  const nextActive = typeof body.active === 'boolean' ? body.active : existing.active !== false;
  if (!nextActive && currentHubs.filter((h) => h.id !== existing.id && h.active !== false).length === 0) {
    res.status(400).json({ error: 'At least one operating city must remain active for shipping.' });
    return;
  }

  const updated = {
    ...existing,
    name,
    region,
    code,
    type: body.type === 'port' || body.type === 'border' || body.type === 'hub' ? body.type : existing.type,
    lat: Number(parsedLat.toFixed(4)),
    lng: Number(parsedLng.toFixed(4)),
    active: nextActive,
  };

  currentHubs[idx] = updated;
  db.settings = {
    ...db.settings,
    operatingHubs: currentHubs,
    updatedAt: new Date().toISOString(),
  };

  appendHistoryAction(db, {
    module: 'Settings',
    action: 'OPERATING_HUB_UPDATED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: updated.code,
    summary: `Updated operating city ${updated.name} (${updated.region}).`,
  });
  appendAuditLog(db, {
    actionType: 'UPDATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `settings/hubs/${updated.id}`,
    summary: `Updated operating hub ${updated.name} (${updated.region}).`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ hub: updated, settings: db.settings });
});

app.delete('/api/settings/hubs/:id', requirePermission('settings', 'general', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const currentHubs = [...resolveOperatingHubs(db.settings.operatingHubs)];
  if (currentHubs.length <= 1) {
    res.status(400).json({ error: 'Cannot delete the last operating city in the shipping network.' });
    return;
  }
  const idx = currentHubs.findIndex((h) => h.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Operating city/hub not found.' });
    return;
  }

  const [removed] = currentHubs.splice(idx, 1);
  if (currentHubs.every((h) => h.active === false)) {
    currentHubs[0] = { ...currentHubs[0], active: true };
  }
  db.settings = {
    ...db.settings,
    operatingHubs: currentHubs,
    updatedAt: new Date().toISOString(),
  };

  appendHistoryAction(db, {
    module: 'Settings',
    action: 'OPERATING_HUB_DELETED',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: removed.code,
    summary: `Removed operating city ${removed.name} (${removed.region}) from shipping network.`,
  });
  appendAuditLog(db, {
    actionType: 'DELETE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `settings/hubs/${removed.id}`,
    summary: `Deleted operating hub ${removed.name} (${removed.region}).`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true, deletedId: removed.id, settings: db.settings });
});

app.post('/api/bulk-import/:entity', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const perms = effectiveRole.permissions;
  const entity = String(req.params.entity || '').toLowerCase();
  const body = req.body as { rows?: Array<Record<string, unknown>> };
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];

  if (rows.length === 0) {
    res.status(400).json({ error: 'No rows provided for bulk import.' });
    return;
  }

  const pick = (row: Record<string, unknown>, keys: string[]): string => {
    const map = new Map<string, string>();
    for (const [k, v] of Object.entries(row)) {
      if (v !== null && v !== undefined) {
        map.set(k.toLowerCase().replace(/[^a-z0-9]/g, ''), String(v).trim());
      }
    }
    for (const key of keys) {
      const hit = map.get(key.toLowerCase().replace(/[^a-z0-9]/g, ''));
      if (hit !== undefined && hit !== '') return hit;
    }
    return '';
  };

  let imported = 0;
  let skipped = 0;
  const nowIso = new Date().toISOString();

  if (entity === 'shipments') {
    if (!hasPermission(perms, 'map', 'live_tracking', 'import') && !hasPermission(perms, 'map', 'live_tracking', 'write')) {
      res.status(403).json({ error: 'Permission denied to bulk import shipments.' });
      return;
    }
    for (const raw of rows) {
      const origin = pick(raw, ['originCity', 'origin', 'Origin City']);
      const dest = pick(raw, ['destinationCity', 'destination', 'Destination City']);
      const cargoTitle = pick(raw, ['cargoTitle', 'cargo', 'Cargo Title']);
      if (!origin || !dest || !cargoTitle) {
        skipped++;
        continue;
      }
      const originHub = getHubByName(origin, db.settings.operatingHubs);
      const destHub = getHubByName(dest, db.settings.operatingHubs);
      const distanceKm = haversineDistanceKm(originHub, destHub);
      const trackingCode = generateTrackingCode(db);
      const plate = pick(raw, ['vehiclePlate', 'plateNumber', 'Plate']) || 'UNASSIGNED';
      const vehicle = db.vehicles.find((v) => v.plateNumber.toUpperCase() === plate.toUpperCase());
      const rawStatus = pick(raw, ['status', 'Status']);
      const status: ShipmentStatus = (['Pending', 'Dispatched', 'In-Transit', 'Delayed', 'Delivered'].includes(rawStatus)
        ? rawStatus
        : vehicle
        ? 'Dispatched'
        : 'Pending') as ShipmentStatus;
      const etaHours = Math.max(2, Math.round(distanceKm / 55));
      const rawPriority = pick(raw, ['priority', 'Priority']);
      const priority: LoadPriority = (['Standard', 'Priority', 'Cold Chain'].includes(rawPriority)
        ? rawPriority
        : 'Standard') as LoadPriority;
      const rawVType = pick(raw, ['vehicleType', 'Vehicle Class']);
      const vType: VehicleType = VEHICLE_TYPES.includes(rawVType as VehicleType)
        ? (rawVType as VehicleType)
        : vehicle?.vehicleType || 'Xamuul Weyn 20T';

      const shipment: Shipment = {
        id: `shp-${crypto.randomUUID().slice(0, 8)}`,
        trackingCode,
        customerName: pick(raw, ['customerName', 'shipper', 'Customer']) || 'Direct Corridor Shipper',
        cargoTitle,
        cargoWeightKg: Math.max(100, Number(pick(raw, ['cargoWeightKg', 'weightKg', 'Weight (kg)'])) || 12000),
        packageCount: Math.max(1, Number(pick(raw, ['packageCount', 'packages', 'Packages'])) || 100),
        priority,
        originCity: originHub.name,
        destinationCity: destHub.name,
        originCoords: { lat: originHub.lat, lng: originHub.lng },
        destinationCoords: { lat: destHub.lat, lng: destHub.lng },
        currentCoords: { lat: originHub.lat, lng: originHub.lng },
        heading: calculateBearing(originHub, destHub),
        speedKmh: status === 'In-Transit' || status === 'Dispatched' ? 52 : 0,
        progressPct: status === 'Delivered' ? 100 : status === 'Dispatched' ? 6 : 0,
        distanceKm,
        etaHours,
        etaIso: new Date(Date.now() + etaHours * 3600 * 1000).toISOString(),
        status,
        vehicleId: vehicle?.id,
        vehiclePlate: vehicle?.plateNumber || plate.toUpperCase(),
        vehicleType: vType,
        driverName: pick(raw, ['driverName', 'driver', 'Driver']) || vehicle?.driverName || 'Assigned at Gate',
        driverPhone: pick(raw, ['driverPhone', 'phone', 'Driver Phone']) || vehicle?.driverPhone || db.settings.hotlinePhone,
        carrierName: pick(raw, ['carrierName', 'carrier', 'Carrier']) || vehicle?.carrierName || db.settings.companyName,
        rateUsd: Math.max(50, Number(pick(raw, ['rateUsd', 'rate', 'Rate (USD)'])) || 1450),
        epodVerified: false,
        milestones: [
          {
            id: `ms-${crypto.randomUUID().slice(0, 6)}`,
            status,
            location: `${originHub.name} Freight Terminal`,
            note: `Bulk imported load ${trackingCode} (${originHub.name} → ${destHub.name}).`,
            timestamp: nowIso,
            actor: user.fullName,
          },
        ],
        telemetryHistory: [
          {
            lat: originHub.lat,
            lng: originHub.lng,
            speedKmh: 0,
            heading: calculateBearing(originHub, destHub),
            timestamp: nowIso,
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.shipments.unshift(shipment);
      imported++;
    }
  } else if (entity === 'customers') {
    if (!hasPermission(perms, 'customers', 'directory', 'import') && !hasPermission(perms, 'customers', 'directory', 'write')) {
      res.status(403).json({ error: 'Permission denied to bulk import shippers.' });
      return;
    }
    for (const raw of rows) {
      const companyName = pick(raw, ['companyName', 'company', 'Company Name']);
      const contactName = pick(raw, ['contactName', 'contact', 'Contact Name']);
      const city = pick(raw, ['city', 'hub', 'Hub City']);
      if (!companyName || !contactName || !city) {
        skipped++;
        continue;
      }
      if (db.customers.some((c) => c.companyName.toLowerCase() === companyName.toLowerCase())) {
        skipped++;
        continue;
      }
      const customer: CustomerCompany = {
        id: `cust-${crypto.randomUUID().slice(0, 8)}`,
        companyName,
        registrationCode: pick(raw, ['registrationCode', 'code', 'Registration Code']) || `SOM-COM-${Math.floor(1000 + Math.random() * 8999)}`,
        contactName,
        email: pick(raw, ['email', 'Email']),
        phone: pick(raw, ['phone', 'Phone']),
        city: getHubByName(city, db.settings.operatingHubs).name,
        industry: pick(raw, ['industry', 'Industry']) || 'General Freight',
        verified: pick(raw, ['verified', 'Verified']).toLowerCase() === 'true' || pick(raw, ['verified', 'Verified']).toLowerCase() === 'yes',
        totalLoads: 0,
        createdAt: nowIso,
      };
      db.customers.unshift(customer);
      imported++;
    }
  } else if (entity === 'load_requests') {
    const allowed =
      hasPermission(perms, 'customers', 'submissions', 'import') ||
      hasPermission(perms, 'customers', 'submissions', 'write') ||
      hasPermission(perms, 'customers', 'customer_view', 'write') ||
      hasPermission(perms, 'fleet', 'load_board', 'import') ||
      hasPermission(perms, 'fleet', 'load_board', 'write');
    if (!allowed) {
      res.status(403).json({ error: 'Permission denied to bulk import load requests.' });
      return;
    }
    for (const raw of rows) {
      const originCity = pick(raw, ['originCity', 'origin', 'Origin City']);
      const destinationCity = pick(raw, ['destinationCity', 'destination', 'Destination City']);
      const cargoTitle = pick(raw, ['cargoTitle', 'cargo', 'Cargo Title']);
      if (!originCity || !destinationCity || !cargoTitle) {
        skipped++;
        continue;
      }
      const customerName = pick(raw, ['customerName', 'shipper', 'Shipper Name']) || db.customers[0]?.companyName || user.fullName;
      const matchedCustomer = db.customers.find((c) => c.companyName.toLowerCase() === customerName.toLowerCase());
      const rawVType = pick(raw, ['requiredVehicleType', 'vehicleType', 'Required Vehicle Type']);
      const rawPriority = pick(raw, ['priority', 'Priority']);
      const lr: LoadRequest = {
        id: `lr-${crypto.randomUUID().slice(0, 8)}`,
        requestCode: generateLoadRequestCode(db),
        customerId: matchedCustomer?.id || 'cust-direct',
        customerName: matchedCustomer?.companyName || customerName,
        originCity: getHubByName(originCity, db.settings.operatingHubs).name,
        destinationCity: getHubByName(destinationCity, db.settings.operatingHubs).name,
        cargoTitle,
        cargoDescription: pick(raw, ['cargoDescription', 'notes', 'Description']),
        packageCount: Math.max(1, Number(pick(raw, ['packageCount', 'packages', 'Packages'])) || 50),
        weightKg: Math.max(100, Number(pick(raw, ['weightKg', 'weight', 'Weight (kg)'])) || 5000),
        requiredVehicleType: VEHICLE_TYPES.includes(rawVType as VehicleType) ? (rawVType as VehicleType) : 'Xamuul Weyn 20T',
        priority: (['Standard', 'Priority', 'Cold Chain'].includes(rawPriority) ? rawPriority : 'Standard') as LoadPriority,
        offeredRateUsd: Math.max(100, Number(pick(raw, ['offeredRateUsd', 'rateUsd', 'Offered Rate (USD)'])) || 1200),
        pickupDate: pick(raw, ['pickupDate', 'Pickup Date']) || new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10),
        status: db.settings.requireAdminApprovalForLoads ? 'PendingReview' : 'Published',
        applications: [],
        createdBy: user.fullName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.loadRequests.unshift(lr);
      imported++;
    }
  } else if (entity === 'vehicles') {
    if (!hasPermission(perms, 'fleet', 'registry', 'import') && !hasPermission(perms, 'fleet', 'registry', 'write')) {
      res.status(403).json({ error: 'Permission denied to bulk import fleet vehicles.' });
      return;
    }
    for (const raw of rows) {
      const plateRaw = pick(raw, ['plateNumber', 'plate', 'Plate Number']);
      const driverName = pick(raw, ['driverName', 'driver', 'Driver Name']);
      if (!plateRaw || !driverName) {
        skipped++;
        continue;
      }
      const plateUpper = plateRaw.toUpperCase();
      if (db.vehicles.some((v) => v.plateNumber.toUpperCase() === plateUpper)) {
        skipped++;
        continue;
      }
      const rawVType = pick(raw, ['vehicleType', 'class', 'Vehicle Class']);
      const vType: VehicleType = VEHICLE_TYPES.includes(rawVType as VehicleType)
        ? (rawVType as VehicleType)
        : 'Xamuul Weyn 20T';
      const homeHubName = getHubByName(pick(raw, ['homeHub', 'hub', 'Home Hub']) || 'Muqdisho', db.settings.operatingHubs).name;
      const rawAvail = pick(raw, ['availability', 'Availability']);
      const vehicle: FleetVehicle = {
        id: `veh-${crypto.randomUUID().slice(0, 8)}`,
        plateNumber: plateUpper,
        trailerNumber: pick(raw, ['trailerNumber', 'trailer', 'Trailer ID']).toUpperCase() || undefined,
        vehicleType: vType,
        capacityKg: Math.max(500, Number(pick(raw, ['capacityKg', 'capacity', 'Capacity (kg)'])) || VEHICLE_DEFAULT_CAPACITY[vType]),
        driverName,
        driverPhone: pick(raw, ['driverPhone', 'phone', 'Driver Phone']) || '+252 63 500 0000',
        carrierName: pick(raw, ['carrierName', 'carrier', 'Carrier Company']) || db.settings.companyName,
        homeHub: homeHubName,
        currentHub: getHubByName(pick(raw, ['currentHub', 'Current Hub']) || homeHubName, db.settings.operatingHubs).name,
        availability: rawAvail === 'Maintenance' ? 'Maintenance' : 'Available',
        gpsDeviceId: pick(raw, ['gpsDeviceId', 'gps', 'GPS Device ID']).toUpperCase() || `GPS-HORN-${Math.floor(200 + Math.random() * 799)}`,
        lastServiceDate: pick(raw, ['lastServiceDate', 'Last Service Date']) || nowIso.slice(0, 10),
        createdAt: nowIso,
      };
      db.vehicles.unshift(vehicle);
      imported++;
    }
  } else if (entity === 'inventory') {
    if (!hasPermission(perms, 'inventory', 'stock', 'import') && !hasPermission(perms, 'inventory', 'stock', 'write')) {
      res.status(403).json({ error: 'Permission denied to bulk import inventory SKUs.' });
      return;
    }
    for (const raw of rows) {
      const skuRaw = pick(raw, ['sku', 'SKU']);
      const name = pick(raw, ['name', 'itemName', 'Item Name']);
      const hubCity = pick(raw, ['hubCity', 'hub', 'Hub City']);
      if (!skuRaw || !name || !hubCity) {
        skipped++;
        continue;
      }
      const skuUpper = skuRaw.toUpperCase();
      if (db.inventory.some((i) => i.sku.toUpperCase() === skuUpper)) {
        skipped++;
        continue;
      }
      const item: InventoryItem = {
        id: `inv-${crypto.randomUUID().slice(0, 8)}`,
        sku: skuUpper,
        name,
        category: pick(raw, ['category', 'Category']) || 'General Cargo',
        hubCity: getHubByName(hubCity, db.settings.operatingHubs).name,
        warehouseZone: pick(raw, ['warehouseZone', 'zone', 'Warehouse Zone']) || 'Main Bay 1',
        unit: pick(raw, ['unit', 'Unit']) || 'units',
        quantityOnHand: Math.max(0, Number(pick(raw, ['quantityOnHand', 'onHand', 'Quantity On Hand'])) || 0),
        reservedQty: Math.max(0, Number(pick(raw, ['reservedQty', 'reserved', 'Reserved Qty'])) || 0),
        reorderThreshold: Math.max(0, Number(pick(raw, ['reorderThreshold', 'reorderAt', 'Reorder Threshold'])) || 25),
        lastSyncedAt: nowIso,
        source: 'manual',
      };
      db.inventory.unshift(item);
      imported++;
    }
  } else if (entity === 'alert_rules') {
    if (!hasPermission(perms, 'notifications', 'rules', 'import') && !hasPermission(perms, 'notifications', 'rules', 'write')) {
      res.status(403).json({ error: 'Permission denied to bulk import alert rules.' });
      return;
    }
    const validTriggers: AlertTriggerEvent[] = ['Pending', 'Dispatched', 'In-Transit', 'Delayed', 'Delivered', 'LowStock'];
    for (const raw of rows) {
      const name = pick(raw, ['name', 'ruleName', 'Rule Name']);
      const triggerRaw = pick(raw, ['triggerEvent', 'trigger', 'Trigger Event']);
      if (!name || !validTriggers.includes(triggerRaw as AlertTriggerEvent)) {
        skipped++;
        continue;
      }
      const webhookUrl = pick(raw, ['webhookUrl', 'Webhook URL']);
      if (webhookUrl && !validateOutboundWebhookUrl(webhookUrl).valid) {
        skipped++;
        continue;
      }
      const channelsRaw = pick(raw, ['channels', 'Channels']).toLowerCase();
      const channels = (['email', 'sms', 'webhook'] as const).filter((ch) => channelsRaw.includes(ch));
      const rule: AlertRule = {
        id: `rule-${crypto.randomUUID().slice(0, 8)}`,
        name,
        triggerEvent: triggerRaw as AlertTriggerEvent,
        channels: channels.length > 0 ? [...channels] : ['email'],
        recipientTarget: pick(raw, ['recipientTarget', 'recipient', 'Recipient Target']) || db.settings.supportEmail,
        webhookUrl: webhookUrl || undefined,
        enabled: pick(raw, ['enabled', 'Enabled']).toLowerCase() !== 'false',
        createdAt: nowIso,
      };
      db.alertRules.unshift(rule);
      imported++;
    }
  } else if (entity === 'hubs') {
    if (!hasPermission(perms, 'settings', 'general', 'import') && !hasPermission(perms, 'settings', 'general', 'update')) {
      res.status(403).json({ error: 'Permission denied to bulk import operating cities.' });
      return;
    }
    const currentHubs = [...resolveOperatingHubs(db.settings.operatingHubs)];
    for (const raw of rows) {
      const name = pick(raw, ['name', 'city', 'City Name']).slice(0, 80);
      const region = pick(raw, ['region', 'gobol', 'Region']).slice(0, 80);
      if (!name || !region) {
        skipped++;
        continue;
      }
      if (currentHubs.some((h) => h.name.toLowerCase() === name.toLowerCase())) {
        skipped++;
        continue;
      }
      const rawCode = pick(raw, ['code', 'Code']).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10);
      const code = rawCode || name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || `H${Math.floor(10 + Math.random() * 89)}`;
      if (currentHubs.some((h) => h.code.toLowerCase() === code.toLowerCase())) {
        skipped++;
        continue;
      }
      const regionPreset = SOMALI_REGION_PRESETS.find((r) => r.region.toLowerCase() === region.toLowerCase());
      const lat = Number(pick(raw, ['lat', 'latitude', 'Latitude'])) || regionPreset?.lat || 5.1521;
      const lng = Number(pick(raw, ['lng', 'longitude', 'Longitude'])) || regionPreset?.lng || 46.1996;
      const typeRaw = pick(raw, ['type', 'Type']).toLowerCase();
      currentHubs.push({
        id: `hub-${crypto.randomUUID().slice(0, 8)}`,
        name,
        region,
        code,
        type: typeRaw === 'port' || typeRaw === 'border' ? typeRaw : 'hub',
        lat: Number(lat.toFixed(4)),
        lng: Number(lng.toFixed(4)),
        active: pick(raw, ['active', 'Active']).toLowerCase() !== 'false',
      });
      imported++;
    }
    db.settings = {
      ...db.settings,
      operatingHubs: currentHubs,
      updatedAt: nowIso,
    };
  } else if (entity === 'users') {
    if (!hasPermission(perms, 'management', 'users', 'import') && !hasPermission(perms, 'management', 'users', 'write')) {
      res.status(403).json({ error: 'Permission denied to bulk import system users.' });
      return;
    }
    for (const raw of rows) {
      const usernameRaw = pick(raw, ['username', 'Username']).replace(/^@/, '').toLowerCase();
      const email = pick(raw, ['email', 'Email']).toLowerCase();
      const fullName = pick(raw, ['fullName', 'name', 'Full Name']);
      if (!usernameRaw || !email || !fullName) {
        skipped++;
        continue;
      }
      if (db.users.some((u) => u.username.toLowerCase() === usernameRaw || u.email.toLowerCase() === email)) {
        skipped++;
        continue;
      }
      const roleHint = pick(raw, ['roleName', 'role', 'Role']);
      const matchedRole =
        db.roles.find((r) => r.name.toLowerCase() === roleHint.toLowerCase() || r.id === roleHint) ||
        db.roles.find((r) => r.name === 'Driver') ||
        db.roles[0];
      if (!matchedRole) {
        skipped++;
        continue;
      }
      const rawPwd = pick(raw, ['tempPassword', 'password', 'Password']);
      const created: SystemUser = {
        id: `usr-${crypto.randomUUID().slice(0, 8)}`,
        username: usernameRaw,
        email,
        fullName,
        phone: pick(raw, ['phone', 'Phone']),
        roleId: matchedRole.id,
        roleName: matchedRole.name,
        status: 'Active',
        terminal: pick(raw, ['terminal', 'Terminal']),
        region: pick(raw, ['region', 'Region']),
        passwordHash: rawPwd && rawPwd.length >= 6 ? hashPassword(rawPwd) : '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.users.unshift(created);
      imported++;
    }
  } else {
    res.status(400).json({ error: `Unsupported bulk import entity: ${entity}` });
    return;
  }

  appendHistoryAction(db, {
    module: 'System',
    action: 'BULK_CSV_IMPORT',
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    entityCode: entity.toUpperCase(),
    summary: `Bulk imported ${imported} record(s) into ${entity} (${skipped} skipped).`,
  });
  appendAuditLog(db, {
    actionType: 'CREATE',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `bulk-import/${entity}`,
    summary: `Bulk CSV import into ${entity}: ${imported} imported, ${skipped} skipped.`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.json({ ok: true, entity, imported, skipped });
});

app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user } = req.auth!;
  const dbUser = db.users.find((u) => u.id === user.id)!;
  const { fullName, phone, terminal, region, avatarUrl, newPassword } = req.body as {
    fullName?: string;
    phone?: string;
    terminal?: string;
    region?: string;
    avatarUrl?: string;
    newPassword?: string;
  };
  if (fullName?.trim()) dbUser.fullName = fullName.trim();
  if (phone !== undefined) dbUser.phone = phone.trim();
  if (terminal !== undefined) dbUser.terminal = terminal.trim();
  if (region !== undefined) dbUser.region = region.trim();
  if (avatarUrl !== undefined) dbUser.avatarUrl = sanitizeAvatarUrl(avatarUrl);
  if (typeof newPassword === 'string' && newPassword.trim().length > 0) {
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    dbUser.passwordHash = hashPassword(newPassword);
    if (dbUser.roleId === 'role-super-admin') {
      db.meta.bootstrapped = true;
    }
  }
  dbUser.updatedAt = new Date().toISOString();
  saveDb(db);
  res.json({ user: toPublicUser(dbUser) });
});

app.get('/api/backups', requirePermission('settings', 'backups', 'read'), (_req, res) => {
  const db = loadDb();
  res.json({
    backups: db.backups,
    encryptionEnabled: isBackupEncryptionConfigured(),
  });
});

app.post('/api/backups/create', requirePermission('settings', 'backups', 'write'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const meta = createBackupSnapshot(db, user.fullName, 'manual');
  appendAuditLog(db, {
    actionType: 'SYSTEM',
    status: 'Success',
    actorId: user.id,
    actorName: user.fullName,
    actorRole: effectiveRole.name,
    resource: `backups/${meta.id}`,
    summary: `Created manual JSON backup snapshot ${meta.id} (${meta.encrypted ? 'AES-256-GCM encrypted' : 'plain JSON'}).`,
    ipAddress: getClientIp(req),
    deviceInfo: getDeviceInfo(req),
  });
  saveDb(db);
  res.status(201).json({ backup: meta });
});

app.get('/api/backups/:id/download', requirePermission('settings', 'backups', 'export'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const meta = db.backups.find((b) => b.id === req.params.id);
  if (!meta) {
    res.status(404).json({ error: 'Backup snapshot not found.' });
    return;
  }
  try {
    const { raw, verified } = readBackupFile(meta);
    if (!verified) {
      res.status(500).json({ error: 'Backup integrity verification failed.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${meta.fileName}"`);
    res.send(raw);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Backup unavailable.' });
  }
});

app.post('/api/backups/:id/restore', requirePermission('settings', 'backups', 'update'), (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  try {
    const restored = restoreBackupSnapshot(db, req.params.id);
    appendAuditLog(restored, {
      actionType: 'SYSTEM',
      status: 'Warning',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      resource: `backups/${req.params.id}`,
      summary: `Restored datastore from backup snapshot ${req.params.id}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(restored);
    res.json({ restored: true, settings: restored.settings });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Backup restore failed.' });
  }
});

// Automated daily backup scheduler (checks every 6 hours, runs once per 24h; skipped on serverless)
if (!process.env.VERCEL) {
  setInterval(() => {
    try {
      const db = loadDb();
      if (!db.settings.autoDailyBackups) return;
      const latest = db.backups[0];
      const ageMs = latest ? Date.now() - new Date(latest.createdAt).getTime() : Infinity;
      if (ageMs >= 24 * 60 * 60 * 1000) {
        createBackupSnapshot(db, 'Automated Daily Scheduler', 'scheduled');
      }
    } catch {
      // Ignore scheduled backup error to avoid crashing server
    }
  }, 6 * 60 * 60 * 1000).unref();
}

// ============================================================================
// SERVER-SIDE CLOUD FIRESTORE SYNC (ALL 15 PAGE COLLECTIONS — NO GOOGLE AUTH)
// ============================================================================

app.get('/api/cloud/status', requireAuth, async (req: AuthedRequest, res) => {
  const perms = req.auth!.effectiveRole.permissions;
  if (
    !hasPermission(perms, 'settings', 'general', 'read') &&
    !hasPermission(perms, 'settings', 'backups', 'read')
  ) {
    res.status(403).json({ error: 'Insufficient permissions to view Cloud Firestore status.' });
    return;
  }
  const db = loadDb();
  const status = await getFirestoreCloudStatus(db);
  res.json(status);
});

app.post('/api/cloud/sync', requirePermission('settings', 'backups', 'write'), async (req: AuthedRequest, res) => {
  const db = loadDb();
  const { user, effectiveRole } = req.auth!;
  const result = await syncDatabaseToFirestore(db, { force: true });
  if (result.status.connected) {
    appendAuditLog(db, {
      actionType: 'SYSTEM',
      status: 'Success',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: effectiveRole.name,
      resource: `firestore/${result.status.databaseId}`,
      summary: `Synchronized ${result.collectionsSynced} Firestore collections (${result.writtenDocs} documents written) to ${result.status.databaseId}.`,
      ipAddress: getClientIp(req),
      deviceInfo: getDeviceInfo(req),
    });
    saveDb(db);
  }
  res.json(result);
});

app.get('/api/cloud/snapshot', requireAuth, (req: AuthedRequest, res) => {
  const { actualRole } = req.auth!;
  if (actualRole.id !== 'role-super-admin') {
    res.status(403).json({ error: 'Super Admin privileges are required to export full cloud snapshots.' });
    return;
  }
  const db = loadDb();
  res.json({
    snapshot: buildWorkspaceSnapshotForClient(db),
  });
});

app.post('/api/cloud/hydrate-client', async (req: AuthedRequest, res) => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const body = (req.body ?? {}) as {
    snapshot?: Record<string, unknown>;
    force?: boolean;
    firebaseIdToken?: string;
  };

  const sessionCtx = resolveAuth(req);
  const isSuperAdminSession = sessionCtx?.actualRole.id === 'role-super-admin';

  let isVerifiedCloudOwner = false;
  if (!isSuperAdminSession) {
    const idTokenToCheck = body.firebaseIdToken?.trim() || bearerToken;
    const configuredOwnerEmail = process.env.FIREBASE_OWNER_EMAIL?.trim().toLowerCase();
    if (idTokenToCheck && configuredOwnerEmail) {
      const decoded = await verifyFirebaseAdminIdToken(idTokenToCheck);
      if (
        decoded &&
        decoded.emailVerified &&
        decoded.email?.toLowerCase() === configuredOwnerEmail
      ) {
        isVerifiedCloudOwner = true;
      }
    }
  }

  if (!isSuperAdminSession && !isVerifiedCloudOwner) {
    res.status(403).json({ error: 'Verified cloud administrator authorization required.' });
    return;
  }

  if (!body.snapshot || typeof body.snapshot !== 'object') {
    res.status(400).json({ error: 'Workspace snapshot payload is required.' });
    return;
  }

  const db = loadDb();
  const alreadyBootstrapped = isAdminBootstrapped(db);
  if (alreadyBootstrapped && !body.force) {
    res.json({
      ok: true,
      restored: false,
      bootstrapped: true,
      companyName: db.settings.companyName,
    });
    return;
  }

  const restored = applyClientWorkspaceSnapshot(db, body.snapshot);
  if (restored) {
    saveDbLocalOnly(db);
  }
  res.json({
    ok: true,
    restored,
    bootstrapped: isAdminBootstrapped(db),
    companyName: db.settings.companyName,
  });
});

app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Internal server error.';
  if (!res.headersSent) {
    res.status(500).json({ error: message || 'Internal server error.' });
  }
});

// ============================================================================
// VITE MIDDLEWARE (DEV) OR STATIC BUILD (PROD)
// ============================================================================

async function startServer(): Promise<void> {
  await ensureFirestoreHydrated();
  const bootDb = loadDb();
  void syncDatabaseToFirestore(bootDb, { force: false }).catch(() => {
    // Non-blocking startup mirror; status reported in Settings -> Cloud & Backups
  });
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = isProd ? Number(process.env.PORT) || 3000 : 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sahan Xamuul server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

export { app };
export default app;
