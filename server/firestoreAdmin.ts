import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp, type App, type Credential } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type {
  AlertNotification,
  AlertRule,
  AuditLogEntry,
  BackupSnapshotMeta,
  CustomerCompany,
  EpodSubmission,
  FleetVehicle,
  HistoryActionEntry,
  InventoryItem,
  LoadRequest,
  LogisticsDatabase,
  RolePreset,
  Shipment,
  SystemUser,
} from '../src/types/logistics.ts';
import { hashPassword } from './security.ts';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

export interface FirestoreCollectionCounts {
  shipments: number;
  customers: number;
  loadRequests: number;
  vehicles: number;
  epods: number;
  inventory: number;
  analyticsSnapshots: number;
  notifications: number;
  alertRules: number;
  users: number;
  roles: number;
  historyActions: number;
  auditLogs: number;
  organizations: number;
  backups: number;
}

export interface FirestoreCloudStatus {
  configured: boolean;
  projectId: string;
  databaseId: string;
  connected: boolean;
  permissionDenied: boolean;
  error: string | null;
  lastSyncedAt: string | null;
  lastWrittenDocs: number;
  counts: FirestoreCollectionCounts;
  localCounts: FirestoreCollectionCounts;
}

export interface FirestoreSyncResult {
  syncedAt: string;
  writtenDocs: number;
  deletedDocs: number;
  collectionsSynced: number;
  status: FirestoreCloudStatus;
}

export const ALL_FIRESTORE_COLLECTIONS: Array<keyof FirestoreCollectionCounts> = [
  'shipments',
  'customers',
  'loadRequests',
  'vehicles',
  'epods',
  'inventory',
  'analyticsSnapshots',
  'notifications',
  'alertRules',
  'users',
  'roles',
  'historyActions',
  'auditLogs',
  'organizations',
  'backups',
];

function emptyCounts(): FirestoreCollectionCounts {
  return {
    shipments: 0,
    customers: 0,
    loadRequests: 0,
    vehicles: 0,
    epods: 0,
    inventory: 0,
    analyticsSnapshots: 0,
    notifications: 0,
    alertRules: 0,
    users: 0,
    roles: 0,
    historyActions: 0,
    auditLogs: 0,
    organizations: 0,
    backups: 0,
  };
}

let cachedConfig: { projectId: string; databaseId: string; configured: boolean } | null = null;
let cachedFirestore: Firestore | null = null;

interface ServiceAccountJson {
  project_id?: string;
  client_email?: string;
  private_key?: string;
}

function parseServiceAccountFromEnv(): ServiceAccountJson | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const jsonText = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText) as ServiceAccountJson;
      if (parsed.client_email && parsed.private_key) {
        return {
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      // Malformed FIREBASE_SERVICE_ACCOUNT_JSON; fall through to discrete vars / ADC
    }
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();
  if (clientEmail && privateKey) {
    return {
      project_id: process.env.FIREBASE_PROJECT_ID?.trim(),
      client_email: clientEmail,
      private_key: privateKey.replace(/\\n/g, '\n'),
    };
  }
  return null;
}

function resolveAdminCredential(projectId: string): Credential | null {
  const sa = parseServiceAccountFromEnv();
  if (!sa || !sa.client_email || !sa.private_key) return null;
  return cert({
    projectId: sa.project_id || projectId,
    clientEmail: sa.client_email,
    privateKey: sa.private_key,
  });
}

function loadFirebaseConfig(): { projectId: string; databaseId: string; configured: boolean } {
  if (cachedConfig) return cachedConfig;

  let fileConfig: FirebaseAppletConfig = {};
  const candidatePaths: string[] = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  const metaDir =
    typeof import.meta !== 'undefined' && typeof import.meta.dirname === 'string'
      ? import.meta.dirname
      : typeof __dirname === 'string'
        ? __dirname
        : '';
  if (metaDir) {
    candidatePaths.push(path.resolve(metaDir, '..', 'firebase-applet-config.json'));
  }
  for (const configPath of candidatePaths) {
    if (fs.existsSync(configPath)) {
      try {
        fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
        break;
      } catch {
        // try next candidate
      }
    }
  }

  const sa = parseServiceAccountFromEnv();
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    fileConfig.projectId ||
    sa?.project_id ||
    ''
  ).trim();
  const databaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    fileConfig.firestoreDatabaseId ||
    '(default)'
  ).trim();

  const isPlaceholder =
    !projectId ||
    projectId === 'remixed-project-id' ||
    databaseId === 'remixed-firestore-database-id';

  cachedConfig = {
    projectId,
    databaseId: databaseId || '(default)',
    configured: !isPlaceholder,
  };
  return cachedConfig;
}

function ensureAdminApp(): App | null {
  const cfg = loadFirebaseConfig();
  if (!cfg.configured) return null;

  const credential = resolveAdminCredential(cfg.projectId);
  return getApps().length
    ? getApp()
    : initializeApp(
        credential ? { credential, projectId: cfg.projectId } : { projectId: cfg.projectId }
      );
}

export async function verifyFirebaseAdminIdToken(
  idToken: string
): Promise<{ uid: string; email: string; emailVerified: boolean } | null> {
  try {
    const app = ensureAdminApp();
    if (!app || !idToken.trim()) return null;
    const decoded = await getAuth(app).verifyIdToken(idToken.trim());
    return {
      uid: decoded.uid,
      email: (decoded.email || '').toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return null;
  }
}

function getAdminFirestore(): Firestore | null {
  if (cachedFirestore) return cachedFirestore;
  const cfg = loadFirebaseConfig();
  if (process.env.VERCEL && !resolveAdminCredential(cfg.projectId)) {
    return null;
  }
  const app = ensureAdminApp();
  if (!cfg.configured || !app) return null;

  const db =
    cfg.databaseId && cfg.databaseId !== '(default)'
      ? getFirestore(app, cfg.databaseId)
      : getFirestore(app);
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {
    // Settings already applied on existing Firestore instance
  }
  cachedFirestore = db;
  return db;
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned || `doc-${crypto.randomUUID().slice(0, 8)}`;
}

function fingerprint(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function classifyFirestoreError(err: unknown): { permissionDenied: boolean; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;
  const lower = raw.toLowerCase();
  const isAdcMissing =
    lower.includes('could not load the default credentials') ||
    lower.includes('unable to detect a project id');
  const isPerm =
    code === 7 ||
    code === 'permission-denied' ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    lower.includes('missing or insufficient permissions') ||
    isAdcMissing ||
    lower.includes('unauthenticated');

  if (isAdcMissing && process.env.VERCEL) {
    return {
      permissionDenied: true,
      message:
        'Missing Firebase Admin credentials on Vercel. Add FIREBASE_SERVICE_ACCOUNT_JSON in Vercel Project Settings -> Environment Variables and redeploy.',
    };
  }

  if (isPerm) {
    const cfg = loadFirebaseConfig();
    return {
      permissionDenied: true,
      message: `Cloud Firestore access requires the roles/datastore.user IAM role on project ${cfg.projectId || 'configured project'}.`,
    };
  }
  return {
    permissionDenied: false,
    message: raw.slice(0, 220),
  };
}

function computeLocalCounts(db: LogisticsDatabase): FirestoreCollectionCounts {
  return {
    shipments: db.shipments.length,
    customers: db.customers.length,
    loadRequests: db.loadRequests.length,
    vehicles: db.vehicles.length,
    epods: db.epods.length,
    inventory: db.inventory.length,
    analyticsSnapshots: 1,
    notifications: db.notifications.length,
    alertRules: db.alertRules.length,
    users: db.users.length,
    roles: db.roles.length,
    historyActions: db.historyActions.length,
    auditLogs: db.auditLogs.length,
    organizations: 1,
    backups: db.backups.length,
  };
}

function buildAnalyticsSnapshotDoc(db: LogisticsDatabase): Record<string, unknown> {
  const totalShipments = db.shipments.length;
  const delivered = db.shipments.filter((s) => s.status === 'Delivered');
  const delayed = db.shipments.filter((s) => s.status === 'Delayed');
  const active = db.shipments.filter(
    (s) => s.status === 'In-Transit' || s.status === 'Dispatched'
  );
  const onTimeDeliveryPct =
    totalShipments > 0
      ? Math.round(((totalShipments - delayed.length) / totalShipments) * 100)
      : 100;
  const totalTonnage = Number(
    (db.shipments.reduce((acc, s) => acc + (s.cargoWeightKg || 0), 0) / 1000).toFixed(1)
  );
  const avgFleetSpeedKmh =
    active.length > 0
      ? Math.round(active.reduce((acc, s) => acc + (s.speedKmh || 0), 0) / active.length)
      : 0;
  const avgTransitHours =
    totalShipments > 0
      ? Math.round(
          db.shipments.reduce((acc, s) => acc + Math.max(1, s.etaHours || 6), 0) /
            totalShipments
        )
      : 0;
  const epodCoveragePct =
    delivered.length > 0
      ? Math.min(100, Math.round((db.epods.length / delivered.length) * 100))
      : db.epods.length > 0
        ? 100
        : 0;

  const carrierMap = new Map<
    string,
    { loads: number; delivered: number; delayed: number; tonnage: number; revenueUsd: number }
  >();
  for (const s of db.shipments) {
    const key = s.carrierName || 'Independent Carrier';
    const curr = carrierMap.get(key) || {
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
  const carrierScorecard = Array.from(carrierMap.entries()).map(([carrierName, stats]) => ({
    carrierName,
    loads: stats.loads,
    delivered: stats.delivered,
    delayed: stats.delayed,
    onTimeRate:
      stats.loads > 0
        ? Math.round(((stats.loads - stats.delayed) / stats.loads) * 100)
        : 100,
    tonnage: Number(stats.tonnage.toFixed(1)),
    revenueUsd: stats.revenueUsd,
  }));

  return {
    id: 'latest',
    kpis: {
      totalShipments,
      onTimeDeliveryPct,
      avgTransitHours,
      totalTonnage,
      avgFleetSpeedKmh,
      epodCoveragePct,
    },
    carrierScorecard,
    activeVehicles: db.vehicles.filter((v) => v.availability === 'On-Trip').length,
    availableVehicles: db.vehicles.filter((v) => v.availability === 'Available').length,
    openLoadRequests: db.loadRequests.filter(
      (lr) => lr.status === 'Published' || lr.status === 'PendingReview'
    ).length,
    updatedAt: db.meta.lastUpdatedAt,
  };
}

function buildCollectionsPayload(
  db: LogisticsDatabase
): Record<keyof FirestoreCollectionCounts, Array<{ id: string; data: Record<string, unknown> }>> {
  return {
    shipments: db.shipments.map((s) => ({
      id: sanitizeDocId(s.id),
      data: {
        id: s.id,
        trackingCode: s.trackingCode,
        customerId: s.customerId,
        customerName: s.customerName,
        cargoTitle: s.cargoTitle,
        cargoWeightKg: s.cargoWeightKg,
        packageCount: s.packageCount,
        priority: s.priority,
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
        status: s.status,
        delayReason: s.delayReason ?? null,
        vehicleId: s.vehicleId,
        vehiclePlate: s.vehiclePlate,
        vehicleType: s.vehicleType,
        driverName: s.driverName,
        driverPhone: s.driverPhone,
        carrierName: s.carrierName,
        rateUsd: s.rateUsd,
        epodVerified: s.epodVerified,
        milestoneCount: s.milestones.length,
        milestones: s.milestones.slice(-20),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      },
    })),

    customers: db.customers.map((c) => ({
      id: sanitizeDocId(c.id),
      data: {
        id: c.id,
        companyName: c.companyName,
        registrationCode: c.registrationCode,
        contactName: c.contactName,
        email: c.email,
        phone: c.phone,
        city: c.city,
        industry: c.industry,
        verified: c.verified,
        totalLoads: c.totalLoads,
        createdAt: c.createdAt,
      },
    })),

    loadRequests: db.loadRequests.map((lr) => ({
      id: sanitizeDocId(lr.id),
      data: {
        id: lr.id,
        requestCode: lr.requestCode,
        customerId: lr.customerId,
        customerName: lr.customerName,
        originCity: lr.originCity,
        destinationCity: lr.destinationCity,
        cargoTitle: lr.cargoTitle,
        cargoDescription: lr.cargoDescription,
        packageCount: lr.packageCount,
        weightKg: lr.weightKg,
        requiredVehicleType: lr.requiredVehicleType,
        priority: lr.priority,
        offeredRateUsd: lr.offeredRateUsd,
        pickupDate: lr.pickupDate,
        status: lr.status,
        reviewNote: lr.reviewNote ?? null,
        reviewedBy: lr.reviewedBy ?? null,
        linkedShipmentId: lr.linkedShipmentId ?? null,
        linkedTrackingCode: lr.linkedTrackingCode ?? null,
        applicationCount: lr.applications.length,
        applications: lr.applications,
        createdBy: lr.createdBy,
        createdAt: lr.createdAt,
        updatedAt: lr.updatedAt,
      },
    })),

    vehicles: db.vehicles.map((v) => ({
      id: sanitizeDocId(v.id),
      data: {
        id: v.id,
        plateNumber: v.plateNumber,
        trailerNumber: v.trailerNumber ?? null,
        vehicleType: v.vehicleType,
        capacityKg: v.capacityKg,
        driverName: v.driverName,
        driverPhone: v.driverPhone,
        carrierName: v.carrierName,
        homeHub: v.homeHub,
        currentHub: v.currentHub,
        availability: v.availability,
        activeShipmentId: v.activeShipmentId ?? null,
        gpsDeviceId: v.gpsDeviceId ?? null,
        lastServiceDate: v.lastServiceDate ?? null,
        createdAt: v.createdAt,
      },
    })),

    // Metadata only — omit base64 signature & attachment data URLs to stay well under 1MB doc limit
    epods: db.epods.map((e) => ({
      id: sanitizeDocId(e.id),
      data: {
        id: e.id,
        clientMutationId: e.clientMutationId,
        shipmentId: e.shipmentId,
        trackingCode: e.trackingCode,
        recipientName: e.recipientName,
        recipientTitle: e.recipientTitle,
        deliveryNotes: e.deliveryNotes,
        hasSignature: Boolean(e.signatureDataUrl),
        attachmentCount: e.attachments?.length ?? 0,
        gpsCoords: e.gpsCoords ?? null,
        submittedBy: e.submittedBy,
        submittedAt: e.submittedAt,
        verified: Boolean(e.verified),
      },
    })),

    inventory: db.inventory.map((i) => ({
      id: sanitizeDocId(i.id),
      data: {
        id: i.id,
        sku: i.sku,
        name: i.name,
        category: i.category,
        hubCity: i.hubCity,
        warehouseZone: i.warehouseZone,
        unit: i.unit,
        quantityOnHand: i.quantityOnHand,
        reservedQty: i.reservedQty,
        reorderThreshold: i.reorderThreshold,
        lastSyncedAt: i.lastSyncedAt,
        source: i.source,
      },
    })),

    analyticsSnapshots: [
      {
        id: 'latest',
        data: buildAnalyticsSnapshotDoc(db),
      },
    ],

    notifications: db.notifications.slice(0, 200).map((n) => ({
      id: sanitizeDocId(n.id),
      data: {
        id: n.id,
        category: n.category,
        channel: n.channel,
        triggerEvent: n.triggerEvent,
        title: n.title,
        message: n.message,
        read: n.read,
        shipmentId: n.shipmentId ?? null,
        loadRequestId: n.loadRequestId ?? null,
        trackingCode: n.trackingCode ?? null,
        createdAt: n.createdAt,
      },
    })),

    alertRules: db.alertRules.map((r) => ({
      id: sanitizeDocId(r.id),
      data: {
        id: r.id,
        name: r.name,
        triggerEvent: r.triggerEvent,
        channels: r.channels,
        recipientTarget: r.recipientTarget,
        webhookUrl: r.webhookUrl ?? null,
        enabled: r.enabled,
        lastTriggeredAt: r.lastTriggeredAt ?? null,
        createdAt: r.createdAt,
      },
    })),

    // User directory with salted scrypt passwordHash (never plaintext).
    // Note: `passwordReset` is managed as a one-time recovery field in Firestore Console and is
    // intentionally omitted here so background merge writes never overwrite a pending Console reset.
    users: db.users.map((u) => ({
      id: sanitizeDocId(u.id),
      data: {
        id: u.id,
        username: u.username,
        email: u.email,
        fullName: u.fullName,
        phone: u.phone,
        roleId: u.roleId,
        roleName: u.roleName,
        status: u.status,
        terminal: u.terminal ?? null,
        region: u.region ?? null,
        linkedDriverId: u.linkedDriverId ?? null,
        passwordHash: u.passwordHash || '',
        hasPassword: Boolean(u.passwordHash),
        lastLoginAt: u.lastLoginAt ?? null,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      },
    })),

    roles: db.roles.map((r) => ({
      id: sanitizeDocId(r.id),
      data: {
        id: r.id,
        name: r.name,
        description: r.description,
        locked: r.locked,
        permissions: r.permissions,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      },
    })),

    historyActions: db.historyActions.slice(0, 200).map((h) => ({
      id: sanitizeDocId(h.id),
      data: {
        id: h.id,
        module: h.module,
        action: h.action,
        actorName: h.actorName,
        actorRole: h.actorRole,
        entityCode: h.entityCode ?? null,
        summary: h.summary,
        timestamp: h.timestamp,
      },
    })),

    auditLogs: db.auditLogs.slice(0, 200).map((a) => ({
      id: sanitizeDocId(a.id),
      data: {
        id: a.id,
        actionType: a.actionType,
        status: a.status,
        actorId: a.actorId,
        actorName: a.actorName,
        actorRole: a.actorRole,
        resource: a.resource,
        summary: a.summary,
        ipAddress: a.ipAddress,
        deviceInfo: a.deviceInfo,
        timestamp: a.timestamp,
      },
    })),

    organizations: [
      {
        id: 'default',
        data: {
          id: 'default',
          companyName: db.settings.companyName,
          hotlinePhone: db.settings.hotlinePhone,
          supportEmail: db.settings.supportEmail,
          headquartersCity: db.settings.headquartersCity,
          defaultLocale: db.settings.defaultLocale,
          currency: db.settings.currency,
          requireAdminApprovalForLoads: db.settings.requireAdminApprovalForLoads,
          onlyIdleVehiclesCanApply: db.settings.onlyIdleVehiclesCanApply,
          autoDispatchShipmentOnAccept: db.settings.autoDispatchShipmentOnAccept,
          autoDailyBackups: db.settings.autoDailyBackups,
          operatingHubs: Array.isArray(db.settings.operatingHubs) ? db.settings.operatingHubs : [],
          exportHeaderImage:
            typeof db.settings.exportHeaderImage === 'string' &&
            db.settings.exportHeaderImage.length <= 450_000
              ? db.settings.exportHeaderImage
              : null,
          exportFooterImage:
            typeof db.settings.exportFooterImage === 'string' &&
            db.settings.exportFooterImage.length <= 450_000
              ? db.settings.exportFooterImage
              : null,
          updatedAt: db.settings.updatedAt,
        },
      },
    ],

    backups: db.backups.slice(0, 30).map((b) => ({
      id: sanitizeDocId(b.id),
      data: {
        id: b.id,
        fileName: b.fileName,
        createdAt: b.createdAt,
        createdBy: b.createdBy,
        trigger: b.trigger,
        sizeBytes: b.sizeBytes,
        sha256: b.sha256,
        encrypted: b.encrypted,
      },
    })),
  };
}

// Diff-tracking cache to avoid redundant Firestore writes on every saveDb()
const docFingerprints = new Map<string, string>();
const syncedDocIdsByCollection = new Map<keyof FirestoreCollectionCounts, Set<string>>();

let syncState: {
  connected: boolean;
  permissionDenied: boolean;
  error: string | null;
  lastSyncedAt: string | null;
  lastWrittenDocs: number;
} = {
  connected: false,
  permissionDenied: false,
  error: null,
  lastSyncedAt: null,
  lastWrittenDocs: 0,
};

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDbForSync: LogisticsDatabase | null = null;
let inFlightSync: Promise<FirestoreSyncResult> | null = null;

export async function getFirestoreCloudStatus(
  db: LogisticsDatabase
): Promise<FirestoreCloudStatus> {
  const cfg = loadFirebaseConfig();
  const localCounts = computeLocalCounts(db);
  const counts = emptyCounts();

  if (!cfg.configured) {
    return {
      configured: false,
      projectId: cfg.projectId,
      databaseId: cfg.databaseId,
      connected: false,
      permissionDenied: false,
      error: 'Firebase project configuration is missing or not initialized.',
      lastSyncedAt: syncState.lastSyncedAt,
      lastWrittenDocs: syncState.lastWrittenDocs,
      counts,
      localCounts,
    };
  }

  const firestore = getAdminFirestore();
  if (!firestore) {
    return {
      configured: false,
      projectId: cfg.projectId,
      databaseId: cfg.databaseId,
      connected: false,
      permissionDenied: false,
      error: 'Unable to initialize Firestore Admin client.',
      lastSyncedAt: syncState.lastSyncedAt,
      lastWrittenDocs: syncState.lastWrittenDocs,
      counts,
      localCounts,
    };
  }

  try {
    const entries = await Promise.all(
      ALL_FIRESTORE_COLLECTIONS.map(async (colName) => {
        const snap = await firestore.collection(colName).count().get();
        return [colName, snap.data().count] as const;
      })
    );
    for (const [colName, count] of entries) {
      counts[colName] = count;
    }
    syncState.connected = true;
    syncState.permissionDenied = false;
    syncState.error = null;

    return {
      configured: true,
      projectId: cfg.projectId,
      databaseId: cfg.databaseId,
      connected: true,
      permissionDenied: false,
      error: null,
      lastSyncedAt: syncState.lastSyncedAt,
      lastWrittenDocs: syncState.lastWrittenDocs,
      counts,
      localCounts,
    };
  } catch (err) {
    const classified = classifyFirestoreError(err);
    syncState.connected = false;
    syncState.permissionDenied = classified.permissionDenied;
    syncState.error = classified.message;

    return {
      configured: true,
      projectId: cfg.projectId,
      databaseId: cfg.databaseId,
      connected: false,
      permissionDenied: classified.permissionDenied,
      error: classified.message,
      lastSyncedAt: syncState.lastSyncedAt,
      lastWrittenDocs: syncState.lastWrittenDocs,
      counts,
      localCounts,
    };
  }
}

export async function syncUserCredentialsFromFirestore(
  db: LogisticsDatabase,
  options?: { skipRemoteProfileOverride?: boolean }
): Promise<{ updated: boolean; resetUsernames: string[] }> {
  let updated = false;
  const resetUsernames: string[] = [];

  try {
    const firestore = getAdminFirestore();
    if (!firestore) {
      return { updated: false, resetUsernames: [] };
    }
    const snap = await firestore.collection('users').get();
    const nowIso = new Date().toISOString();
    const validStatuses = new Set(['Active', 'Locked', 'Disabled']);

    for (const docSnap of snap.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      const docId = typeof data.id === 'string' && data.id ? data.id : docSnap.id;
      const localUser = db.users.find((u) => sanitizeDocId(u.id) === docSnap.id || u.id === docId);
      if (!localUser) continue;

      const remoteUpdatedMs = docSnap.updateTime ? docSnap.updateTime.toMillis() : 0;
      const localUpdatedMs = Date.parse(localUser.updatedAt || '') || 0;
      const remoteIsNewer = remoteUpdatedMs > localUpdatedMs + 2000;

      // 1) Consume one-time `passwordReset` entered in Firebase Console -> hash immediately with scrypt & wipe plaintext
      const pendingReset =
        typeof data.passwordReset === 'string' ? data.passwordReset.trim() : '';
      if (pendingReset.length > 0) {
        const nextHash = hashPassword(pendingReset);
        localUser.passwordHash = nextHash;
        localUser.updatedAt = nowIso;
        if (localUser.roleId === 'role-super-admin') {
          db.meta.bootstrapped = true;
        }
        updated = true;
        resetUsernames.push(localUser.username);

        await docSnap.ref.set(
          {
            passwordHash: nextHash,
            hasPassword: true,
            passwordReset: '',
            updatedAt: nowIso,
            _syncedAt: nowIso,
          },
          { merge: true }
        );
        docFingerprints.delete(`users/${docSnap.id}`);
      } else if (!('passwordReset' in data)) {
        // Initialize empty passwordReset field once so it is visible for recovery in Firebase Console
        await docSnap.ref.set({ passwordReset: '' }, { merge: true });
      }

      // 2) If admin edited username, email, status, or pasted a scrypt hash directly in Firebase Console
      if (!options?.skipRemoteProfileOverride && remoteIsNewer) {
        if (typeof data.username === 'string') {
          const cleanUsername = data.username.trim().replace(/^@/, '').toLowerCase();
          if (
            cleanUsername &&
            cleanUsername !== localUser.username.toLowerCase() &&
            !db.users.some((other) => other.id !== localUser.id && other.username.toLowerCase() === cleanUsername)
          ) {
            localUser.username = cleanUsername;
            localUser.updatedAt = nowIso;
            updated = true;
          }
        }
        if (typeof data.email === 'string') {
          const cleanEmail = data.email.trim().toLowerCase();
          if (cleanEmail && cleanEmail.includes('@') && cleanEmail !== localUser.email.toLowerCase()) {
            localUser.email = cleanEmail;
            localUser.updatedAt = nowIso;
            updated = true;
          }
        }
        if (
          typeof data.status === 'string' &&
          validStatuses.has(data.status) &&
          data.status !== localUser.status
        ) {
          localUser.status = data.status as typeof localUser.status;
          localUser.updatedAt = nowIso;
          updated = true;
        }
        if (
          pendingReset.length === 0 &&
          typeof data.passwordHash === 'string' &&
          data.passwordHash.startsWith('scrypt$') &&
          data.passwordHash.length >= 64 &&
          data.passwordHash !== localUser.passwordHash
        ) {
          localUser.passwordHash = data.passwordHash;
          localUser.updatedAt = nowIso;
          updated = true;
        }
      }
    }
  } catch {
    // Non-blocking fallback to local datastore if Firestore is temporarily unreachable
  }

  return { updated, resetUsernames };
}

export async function syncDatabaseToFirestore(
  db: LogisticsDatabase,
  options?: { force?: boolean }
): Promise<FirestoreSyncResult> {
  if (inFlightSync && !options?.force) {
    return inFlightSync;
  }

  const run = async (): Promise<FirestoreSyncResult> => {
    const force = Boolean(options?.force);
    const firestore = getAdminFirestore();
    const nowIso = new Date().toISOString();

    if (!firestore) {
      const status = await getFirestoreCloudStatus(db);
      return {
        syncedAt: nowIso,
        writtenDocs: 0,
        deletedDocs: 0,
        collectionsSynced: 0,
        status,
      };
    }

    // Reconcile any pending Console one-time passwordReset without overwriting local edits just saved
    await syncUserCredentialsFromFirestore(db, { skipRemoteProfileOverride: true });

    const payloadByCollection = buildCollectionsPayload(db);
    const operations: Array<
      | { type: 'set'; col: keyof FirestoreCollectionCounts; id: string; data: Record<string, unknown>; hash: string }
      | { type: 'delete'; col: keyof FirestoreCollectionCounts; id: string }
    > = [];

    for (const colName of ALL_FIRESTORE_COLLECTIONS) {
      const docs = payloadByCollection[colName];
      const currentIds = new Set<string>();

      for (const item of docs) {
        currentIds.add(item.id);
        const key = `${colName}/${item.id}`;
        const hash = fingerprint(item.data);
        if (force || docFingerprints.get(key) !== hash) {
          operations.push({
            type: 'set',
            col: colName,
            id: item.id,
            data: { ...item.data, _syncedAt: nowIso },
            hash,
          });
        }
      }

      const previouslySynced = syncedDocIdsByCollection.get(colName);
      if (previouslySynced) {
        for (const oldId of previouslySynced) {
          if (!currentIds.has(oldId)) {
            operations.push({ type: 'delete', col: colName, id: oldId });
          }
        }
      }
    }

    let writtenDocs = 0;
    let deletedDocs = 0;

    try {
      const CHUNK_SIZE = 400;
      for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
        const chunk = operations.slice(i, i + CHUNK_SIZE);
        const batch = firestore.batch();
        for (const op of chunk) {
          const ref = firestore.collection(op.col).doc(op.id);
          if (op.type === 'set') {
            batch.set(ref, op.data, { merge: true });
          } else {
            batch.delete(ref);
          }
        }
        await batch.commit();

        for (const op of chunk) {
          const key = `${op.col}/${op.id}`;
          if (op.type === 'set') {
            docFingerprints.set(key, op.hash);
            writtenDocs += 1;
          } else {
            docFingerprints.delete(key);
            deletedDocs += 1;
          }
        }
      }

      // Update tracked IDs per collection after commit succeeds
      for (const colName of ALL_FIRESTORE_COLLECTIONS) {
        syncedDocIdsByCollection.set(
          colName,
          new Set(payloadByCollection[colName].map((d) => d.id))
        );
      }

      syncState = {
        connected: true,
        permissionDenied: false,
        error: null,
        lastSyncedAt: nowIso,
        lastWrittenDocs: writtenDocs,
      };
    } catch (err) {
      const classified = classifyFirestoreError(err);
      syncState = {
        connected: false,
        permissionDenied: classified.permissionDenied,
        error: classified.message,
        lastSyncedAt: syncState.lastSyncedAt,
        lastWrittenDocs: syncState.lastWrittenDocs,
      };
      const status = await getFirestoreCloudStatus(db);
      return {
        syncedAt: nowIso,
        writtenDocs,
        deletedDocs,
        collectionsSynced: 0,
        status,
      };
    }

    const status = await getFirestoreCloudStatus(db);
    return {
      syncedAt: nowIso,
      writtenDocs,
      deletedDocs,
      collectionsSynced: ALL_FIRESTORE_COLLECTIONS.length,
      status,
    };
  };

  inFlightSync = run().finally(() => {
    inFlightSync = null;
  });
  return inFlightSync;
}

export async function hydrateDatabaseFromFirestore(
  db: LogisticsDatabase
): Promise<boolean> {
  const firestore = getAdminFirestore();
  if (!firestore) return false;

  try {
    const [
      usersSnap,
      rolesSnap,
      shipmentsSnap,
      customersSnap,
      loadRequestsSnap,
      vehiclesSnap,
      epodsSnap,
      inventorySnap,
      notificationsSnap,
      alertRulesSnap,
      historySnap,
      auditSnap,
      orgSnap,
      backupsSnap,
    ] = await Promise.all([
      firestore.collection('users').get(),
      firestore.collection('roles').get(),
      firestore.collection('shipments').get(),
      firestore.collection('customers').get(),
      firestore.collection('loadRequests').get(),
      firestore.collection('vehicles').get(),
      firestore.collection('epods').get(),
      firestore.collection('inventory').get(),
      firestore.collection('notifications').get(),
      firestore.collection('alertRules').get(),
      firestore.collection('historyActions').get(),
      firestore.collection('auditLogs').get(),
      firestore.collection('organizations').doc('default').get(),
      firestore.collection('backups').get(),
    ]);

    const hasRemoteData =
      usersSnap.size > 0 ||
      shipmentsSnap.size > 0 ||
      rolesSnap.size > 0 ||
      customersSnap.size > 0;
    if (!hasRemoteData) {
      syncState.connected = true;
      syncState.permissionDenied = false;
      syncState.error = null;
      return false;
    }

    const nowIso = new Date().toISOString();

    if (rolesSnap.size > 0) {
      db.roles = rolesSnap.docs.map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          id: (typeof d.id === 'string' && d.id) || doc.id,
          name: String(d.name || doc.id),
          description: String(d.description || ''),
          locked: Boolean(d.locked),
          permissions: (d.permissions as RolePreset['permissions']) || {},
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
          updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : nowIso,
        };
      });
    }

    if (usersSnap.size > 0) {
      const existingUsersById = new Map(db.users.map((u) => [u.id, u]));
      db.users = usersSnap.docs.map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        const id = (typeof d.id === 'string' && d.id) || doc.id;
        const local = existingUsersById.get(id);
        return {
          id,
          username: String(d.username || local?.username || id),
          email: String(d.email || local?.email || ''),
          fullName: String(d.fullName || local?.fullName || id),
          phone: String(d.phone || local?.phone || ''),
          roleId: String(d.roleId || local?.roleId || 'role-customer'),
          roleName: String(d.roleName || local?.roleName || 'Customer / Shipper'),
          status: (d.status === 'Locked' || d.status === 'Disabled' ? d.status : 'Active') as SystemUser['status'],
          terminal: typeof d.terminal === 'string' ? d.terminal : undefined,
          region: typeof d.region === 'string' ? d.region : undefined,
          avatarUrl: local?.avatarUrl,
          linkedDriverId: typeof d.linkedDriverId === 'string' ? d.linkedDriverId : undefined,
          passwordHash: typeof d.passwordHash === 'string' ? d.passwordHash : local?.passwordHash || '',
          lastLoginAt: typeof d.lastLoginAt === 'string' ? d.lastLoginAt : undefined,
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
          updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : nowIso,
        };
      });
    }

    if (customersSnap.size > 0) {
      db.customers = customersSnap.docs.map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          id: (typeof d.id === 'string' && d.id) || doc.id,
          companyName: String(d.companyName || ''),
          registrationCode: String(d.registrationCode || ''),
          contactName: String(d.contactName || ''),
          email: String(d.email || ''),
          phone: String(d.phone || ''),
          city: String(d.city || ''),
          industry: String(d.industry || ''),
          verified: Boolean(d.verified),
          totalLoads: Number(d.totalLoads || 0),
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
        } as CustomerCompany;
      });
    }

    if (vehiclesSnap.size > 0) {
      db.vehicles = vehiclesSnap.docs.map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          id: (typeof d.id === 'string' && d.id) || doc.id,
          plateNumber: String(d.plateNumber || ''),
          trailerNumber: typeof d.trailerNumber === 'string' ? d.trailerNumber : undefined,
          vehicleType: String(d.vehicleType || 'Xamuul Weyn 20T') as FleetVehicle['vehicleType'],
          capacityKg: Number(d.capacityKg || 0),
          driverName: String(d.driverName || ''),
          driverPhone: String(d.driverPhone || ''),
          carrierName: String(d.carrierName || ''),
          homeHub: String(d.homeHub || ''),
          currentHub: String(d.currentHub || ''),
          availability: (d.availability || 'Available') as FleetVehicle['availability'],
          activeShipmentId: typeof d.activeShipmentId === 'string' ? d.activeShipmentId : undefined,
          gpsDeviceId: typeof d.gpsDeviceId === 'string' ? d.gpsDeviceId : '',
          lastServiceDate: typeof d.lastServiceDate === 'string' ? d.lastServiceDate : '',
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
        };
      });
    }

    if (shipmentsSnap.size > 0) {
      const existingShipmentsById = new Map(db.shipments.map((s) => [s.id, s]));
      db.shipments = shipmentsSnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          const id = (typeof d.id === 'string' && d.id) || doc.id;
          const local = existingShipmentsById.get(id);
          const currentCoords = (d.currentCoords as Shipment['currentCoords']) ||
            local?.currentCoords || { lat: 2.0469, lng: 45.3182 };
          const updatedAt = typeof d.updatedAt === 'string' ? d.updatedAt : nowIso;
          const speedKmh = Number(d.speedKmh || 0);
          const heading = Number(d.heading || 0);
          return {
            id,
            trackingCode: String(d.trackingCode || id),
            linkedLoadRequestId:
              typeof d.linkedLoadRequestId === 'string' ? d.linkedLoadRequestId : local?.linkedLoadRequestId,
            customerId: String(d.customerId || ''),
            customerName: String(d.customerName || ''),
            cargoTitle: String(d.cargoTitle || ''),
            cargoWeightKg: Number(d.cargoWeightKg || 0),
            packageCount: Number(d.packageCount || 0),
            priority: (d.priority || 'Standard') as Shipment['priority'],
            originCity: String(d.originCity || ''),
            destinationCity: String(d.destinationCity || ''),
            originCoords: (d.originCoords as Shipment['originCoords']) || currentCoords,
            destinationCoords: (d.destinationCoords as Shipment['destinationCoords']) || currentCoords,
            currentCoords,
            heading,
            speedKmh,
            progressPct: Number(d.progressPct || 0),
            distanceKm: Number(d.distanceKm || 0),
            etaHours: Number(d.etaHours || 0),
            etaIso: typeof d.etaIso === 'string' ? d.etaIso : nowIso,
            status: (d.status || 'Pending') as Shipment['status'],
            delayReason: typeof d.delayReason === 'string' ? d.delayReason : undefined,
            vehicleId: String(d.vehicleId || ''),
            vehiclePlate: String(d.vehiclePlate || ''),
            vehicleType: String(d.vehicleType || 'Xamuul Weyn 20T') as Shipment['vehicleType'],
            driverName: String(d.driverName || ''),
            driverPhone: String(d.driverPhone || ''),
            carrierName: String(d.carrierName || ''),
            rateUsd: Number(d.rateUsd || 0),
            epodId: local?.epodId,
            epodVerified: Boolean(d.epodVerified),
            milestones: Array.isArray(d.milestones)
              ? (d.milestones as Shipment['milestones'])
              : [],
            telemetryHistory: local?.telemetryHistory?.length
              ? local.telemetryHistory
              : [
                  {
                    lat: currentCoords.lat,
                    lng: currentCoords.lng,
                    speedKmh,
                    heading,
                    timestamp: updatedAt,
                  },
                ],
            createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
            updatedAt,
          } as Shipment;
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    if (loadRequestsSnap.size > 0) {
      db.loadRequests = loadRequestsSnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          return {
            id: (typeof d.id === 'string' && d.id) || doc.id,
            requestCode: String(d.requestCode || doc.id),
            customerId: String(d.customerId || ''),
            customerName: String(d.customerName || ''),
            originCity: String(d.originCity || ''),
            destinationCity: String(d.destinationCity || ''),
            cargoTitle: String(d.cargoTitle || ''),
            cargoDescription: String(d.cargoDescription || ''),
            packageCount: Number(d.packageCount || 0),
            weightKg: Number(d.weightKg || 0),
            requiredVehicleType: String(
              d.requiredVehicleType || 'Xamuul Weyn 20T'
            ) as LoadRequest['requiredVehicleType'],
            priority: (d.priority || 'Standard') as LoadRequest['priority'],
            offeredRateUsd: Number(d.offeredRateUsd || 0),
            pickupDate: String(d.pickupDate || ''),
            status: (d.status || 'PendingReview') as LoadRequest['status'],
            reviewNote: typeof d.reviewNote === 'string' ? d.reviewNote : undefined,
            reviewedBy: typeof d.reviewedBy === 'string' ? d.reviewedBy : undefined,
            linkedShipmentId:
              typeof d.linkedShipmentId === 'string' ? d.linkedShipmentId : undefined,
            linkedTrackingCode:
              typeof d.linkedTrackingCode === 'string' ? d.linkedTrackingCode : undefined,
            applications: Array.isArray(d.applications)
              ? (d.applications as LoadRequest['applications'])
              : [],
            createdBy: String(d.createdBy || ''),
            createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
            updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : nowIso,
          } as LoadRequest;
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    if (epodsSnap.size > 0) {
      const existingEpodsById = new Map(db.epods.map((e) => [e.id, e]));
      db.epods = epodsSnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          const id = (typeof d.id === 'string' && d.id) || doc.id;
          const local = existingEpodsById.get(id);
          return {
            id,
            clientMutationId: String(d.clientMutationId || id),
            shipmentId: String(d.shipmentId || ''),
            trackingCode: String(d.trackingCode || ''),
            recipientName: String(d.recipientName || ''),
            recipientTitle: String(d.recipientTitle || ''),
            deliveryNotes: String(d.deliveryNotes || ''),
            signatureDataUrl: local?.signatureDataUrl || '',
            gpsCoords: (d.gpsCoords as EpodSubmission['gpsCoords']) || local?.gpsCoords,
            attachments: local?.attachments ?? [],
            submittedBy: String(d.submittedBy || ''),
            submittedAt: typeof d.submittedAt === 'string' ? d.submittedAt : nowIso,
            verified: Boolean(d.verified),
          } as EpodSubmission;
        })
        .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
    }

    if (inventorySnap.size > 0) {
      db.inventory = inventorySnap.docs.map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          id: (typeof d.id === 'string' && d.id) || doc.id,
          sku: String(d.sku || ''),
          name: String(d.name || ''),
          category: String(d.category || ''),
          hubCity: String(d.hubCity || ''),
          warehouseZone: String(d.warehouseZone || ''),
          unit: String(d.unit || 'units'),
          quantityOnHand: Number(d.quantityOnHand || 0),
          reservedQty: Number(d.reservedQty || 0),
          reorderThreshold: Number(d.reorderThreshold || 0),
          lastSyncedAt: typeof d.lastSyncedAt === 'string' ? d.lastSyncedAt : nowIso,
          source: (d.source === 'wms_webhook' ? 'wms_webhook' : 'manual') as InventoryItem['source'],
        };
      });
    }

    if (notificationsSnap.size > 0) {
      db.notifications = notificationsSnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          return {
            id: (typeof d.id === 'string' && d.id) || doc.id,
            category: (d.category || 'system') as AlertNotification['category'],
            channel: (d.channel || 'email') as AlertNotification['channel'],
            triggerEvent: (d.triggerEvent || 'Workflow') as AlertNotification['triggerEvent'],
            title: String(d.title || ''),
            message: String(d.message || ''),
            read: Boolean(d.read),
            shipmentId: typeof d.shipmentId === 'string' ? d.shipmentId : undefined,
            loadRequestId: typeof d.loadRequestId === 'string' ? d.loadRequestId : undefined,
            trackingCode: typeof d.trackingCode === 'string' ? d.trackingCode : undefined,
            createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
          } as AlertNotification;
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    if (alertRulesSnap.size > 0) {
      db.alertRules = alertRulesSnap.docs.map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          id: (typeof d.id === 'string' && d.id) || doc.id,
          name: String(d.name || ''),
          triggerEvent: (d.triggerEvent || 'Delayed') as AlertRule['triggerEvent'],
          channels: Array.isArray(d.channels)
            ? (d.channels as AlertRule['channels'])
            : ['email'],
          recipientTarget: String(d.recipientTarget || ''),
          webhookUrl: typeof d.webhookUrl === 'string' ? d.webhookUrl : undefined,
          enabled: Boolean(d.enabled),
          lastTriggeredAt:
            typeof d.lastTriggeredAt === 'string' ? d.lastTriggeredAt : undefined,
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
        } as AlertRule;
      });
    }

    if (historySnap.size > 0) {
      db.historyActions = historySnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          return {
            id: (typeof d.id === 'string' && d.id) || doc.id,
            module: String(d.module || 'System'),
            action: String(d.action || ''),
            actorName: String(d.actorName || ''),
            actorRole: String(d.actorRole || ''),
            entityCode: typeof d.entityCode === 'string' ? d.entityCode : undefined,
            summary: String(d.summary || ''),
            timestamp: typeof d.timestamp === 'string' ? d.timestamp : nowIso,
          } as HistoryActionEntry;
        })
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    }

    if (auditSnap.size > 0) {
      db.auditLogs = auditSnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          return {
            id: (typeof d.id === 'string' && d.id) || doc.id,
            actionType: (d.actionType || 'SYSTEM') as AuditLogEntry['actionType'],
            status: (d.status || 'Success') as AuditLogEntry['status'],
            actorId: String(d.actorId || 'system'),
            actorName: String(d.actorName || ''),
            actorRole: String(d.actorRole || ''),
            resource: String(d.resource || ''),
            summary: String(d.summary || ''),
            details: {},
            ipAddress: String(d.ipAddress || '127.0.0.1'),
            deviceInfo: String(d.deviceInfo || 'Web Client'),
            timestamp: typeof d.timestamp === 'string' ? d.timestamp : nowIso,
          } as AuditLogEntry;
        })
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    }

    if (orgSnap.exists) {
      const d = orgSnap.data() as Record<string, unknown>;
      db.settings = {
        ...db.settings,
        companyName: typeof d.companyName === 'string' ? d.companyName : db.settings.companyName,
        hotlinePhone: typeof d.hotlinePhone === 'string' ? d.hotlinePhone : db.settings.hotlinePhone,
        supportEmail: typeof d.supportEmail === 'string' ? d.supportEmail : db.settings.supportEmail,
        headquartersCity:
          typeof d.headquartersCity === 'string' ? d.headquartersCity : db.settings.headquartersCity,
        defaultLocale:
          d.defaultLocale === 'so' || d.defaultLocale === 'ar' || d.defaultLocale === 'en'
            ? d.defaultLocale
            : db.settings.defaultLocale,
        currency:
          d.currency === 'USD' || d.currency === 'SOS' ? d.currency : db.settings.currency,
        requireAdminApprovalForLoads:
          typeof d.requireAdminApprovalForLoads === 'boolean'
            ? d.requireAdminApprovalForLoads
            : db.settings.requireAdminApprovalForLoads,
        onlyIdleVehiclesCanApply:
          typeof d.onlyIdleVehiclesCanApply === 'boolean'
            ? d.onlyIdleVehiclesCanApply
            : db.settings.onlyIdleVehiclesCanApply,
        autoDispatchShipmentOnAccept:
          typeof d.autoDispatchShipmentOnAccept === 'boolean'
            ? d.autoDispatchShipmentOnAccept
            : db.settings.autoDispatchShipmentOnAccept,
        autoDailyBackups:
          typeof d.autoDailyBackups === 'boolean'
            ? d.autoDailyBackups
            : db.settings.autoDailyBackups,
        operatingHubs:
          Array.isArray(d.operatingHubs) && d.operatingHubs.length > 0
            ? d.operatingHubs
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                .map((h) => ({
                  id: String(h.id ?? `hub-${Math.random().toString(36).slice(2, 8)}`),
                  name: String(h.name ?? ''),
                  region: String(h.region ?? ''),
                  code: String(h.code ?? ''),
                  type: (h.type === 'port' || h.type === 'border' ? h.type : 'hub') as 'port' | 'hub' | 'border',
                  lat: Number.isFinite(Number(h.lat)) ? Number(h.lat) : 5.1521,
                  lng: Number.isFinite(Number(h.lng)) ? Number(h.lng) : 46.1996,
                  active: typeof h.active === 'boolean' ? h.active : true,
                }))
                .filter((h) => h.name.trim().length > 0)
            : db.settings.operatingHubs,
        exportHeaderImage:
          typeof d.exportHeaderImage === 'string' && d.exportHeaderImage.startsWith('data:image/')
            ? d.exportHeaderImage
            : db.settings.exportHeaderImage,
        exportFooterImage:
          typeof d.exportFooterImage === 'string' && d.exportFooterImage.startsWith('data:image/')
            ? d.exportFooterImage
            : db.settings.exportFooterImage,
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : db.settings.updatedAt,
      };
    }

    if (backupsSnap.size > 0) {
      db.backups = backupsSnap.docs
        .map((doc) => {
          const d = doc.data() as Record<string, unknown>;
          return {
            id: (typeof d.id === 'string' && d.id) || doc.id,
            fileName: String(d.fileName || `${doc.id}.json`),
            createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
            createdBy: String(d.createdBy || 'System'),
            trigger: (d.trigger === 'scheduled' ? 'scheduled' : 'manual') as BackupSnapshotMeta['trigger'],
            sizeBytes: Number(d.sizeBytes || 0),
            sha256: String(d.sha256 || ''),
            encrypted: Boolean(d.encrypted),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    // Reconcile any pending Console passwordReset immediately on hydration
    await syncUserCredentialsFromFirestore(db);

    if (db.users.some((u) => u.roleId === 'role-super-admin' && Boolean(u.passwordHash))) {
      db.meta.bootstrapped = true;
    }

    // Seed diff-tracking caches so unchanged hydrated docs are not redundantly re-written
    const hydratedPayload = buildCollectionsPayload(db);
    docFingerprints.clear();
    syncedDocIdsByCollection.clear();
    for (const colName of ALL_FIRESTORE_COLLECTIONS) {
      const ids = new Set<string>();
      for (const item of hydratedPayload[colName]) {
        ids.add(item.id);
        docFingerprints.set(`${colName}/${item.id}`, fingerprint(item.data));
      }
      syncedDocIdsByCollection.set(colName, ids);
    }

    syncState.connected = true;
    syncState.permissionDenied = false;
    syncState.error = null;
    return true;
  } catch (err) {
    const classified = classifyFirestoreError(err);
    syncState.connected = false;
    syncState.permissionDenied = classified.permissionDenied;
    syncState.error = classified.message;
    return false;
  }
}

export function hasPendingFirestoreSync(): boolean {
  return pendingDbForSync !== null;
}

export async function flushFirestoreSync(): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const targetDb = pendingDbForSync;
  pendingDbForSync = null;
  if (!targetDb) return;
  await syncDatabaseToFirestore(targetDb, { force: false });
}

export function scheduleFirestoreSync(db: LogisticsDatabase): void {
  try {
    const cfg = loadFirebaseConfig();
    if (!cfg.configured) return;
    if (process.env.VERCEL && !resolveAdminCredential(cfg.projectId)) {
      return;
    }
  } catch {
    return;
  }

  pendingDbForSync = db;
  // On Vercel serverless, flushing is awaited before sending the HTTP response via middleware.
  if (process.env.VERCEL) {
    return;
  }

  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const targetDb = pendingDbForSync;
      pendingDbForSync = null;
      if (!targetDb) return;
      void syncDatabaseToFirestore(targetDb, { force: false }).catch(() => {
        // Background mirror error is captured in syncState and surfaced via /api/cloud/status
      });
    }, 400);
}

export function buildWorkspaceSnapshotForClient(db: LogisticsDatabase): Record<string, unknown> {
  return {
    meta: {
      version: db.meta.version,
      bootstrapped: Boolean(db.meta.bootstrapped),
      lastUpdatedAt: db.meta.lastUpdatedAt,
      processedMutationIds: Array.isArray(db.meta.processedMutationIds)
        ? db.meta.processedMutationIds.slice(-100)
        : [],
    },
    settings: {
      ...db.settings,
      operatingHubs: Array.isArray(db.settings.operatingHubs) ? db.settings.operatingHubs : [],
      exportHeaderImage:
        typeof db.settings.exportHeaderImage === 'string' &&
        db.settings.exportHeaderImage.length <= 450_000
          ? db.settings.exportHeaderImage
          : undefined,
      exportFooterImage:
        typeof db.settings.exportFooterImage === 'string' &&
        db.settings.exportFooterImage.length <= 450_000
          ? db.settings.exportFooterImage
          : undefined,
    },
    users: db.users.map((u) => ({
      ...u,
      avatarUrl:
        typeof u.avatarUrl === 'string' && u.avatarUrl.length <= 40_000
          ? u.avatarUrl
          : undefined,
    })),
    roles: db.roles,
    shipments: db.shipments.map((s) => ({
      ...s,
      milestones: Array.isArray(s.milestones) ? s.milestones.slice(-20) : [],
      telemetryHistory: Array.isArray(s.telemetryHistory) ? s.telemetryHistory.slice(-10) : [],
    })),
    customers: db.customers,
    loadRequests: db.loadRequests,
    vehicles: db.vehicles,
    inventory: db.inventory,
    epods: db.epods.map((e) => ({
      ...e,
      signatureDataUrl:
        typeof e.signatureDataUrl === 'string' && e.signatureDataUrl.length <= 35_000
          ? e.signatureDataUrl
          : '',
      attachments: Array.isArray(e.attachments)
        ? e.attachments.map((att) => ({
            ...att,
            dataUrl:
              typeof att.dataUrl === 'string' && att.dataUrl.length <= 35_000
                ? att.dataUrl
                : '',
          }))
        : [],
    })),
    notifications: db.notifications.slice(0, 200),
    alertRules: db.alertRules,
    historyActions: db.historyActions.slice(0, 200),
    auditLogs: db.auditLogs.slice(0, 200),
    backups: db.backups.slice(0, 30),
  };
}

export function applyClientWorkspaceSnapshot(
  db: LogisticsDatabase,
  snapshot: Record<string, unknown>
): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  let applied = false;

  if (Array.isArray(snapshot.roles) && snapshot.roles.length > 0) {
    db.roles = snapshot.roles as RolePreset[];
    applied = true;
  }

  if (Array.isArray(snapshot.users) && snapshot.users.length > 0) {
    const existingUsersById = new Map(db.users.map((u) => [u.id, u]));
    db.users = (snapshot.users as Array<Record<string, unknown>>).map((u) => {
      const id = String(u.id || '');
      const local = existingUsersById.get(id);
      return {
        id,
        username: String(u.username || local?.username || id),
        email: String(u.email || local?.email || ''),
        fullName: String(u.fullName || local?.fullName || id),
        phone: String(u.phone || local?.phone || ''),
        roleId: String(u.roleId || local?.roleId || 'role-customer'),
        roleName: String(u.roleName || local?.roleName || 'Customer / Shipper'),
        status: (u.status === 'Locked' || u.status === 'Disabled'
          ? u.status
          : 'Active') as SystemUser['status'],
        terminal: typeof u.terminal === 'string' ? u.terminal : local?.terminal,
        region: typeof u.region === 'string' ? u.region : local?.region,
        avatarUrl:
          typeof u.avatarUrl === 'string' && u.avatarUrl.length > 0
            ? u.avatarUrl
            : local?.avatarUrl,
        linkedDriverId:
          typeof u.linkedDriverId === 'string' ? u.linkedDriverId : local?.linkedDriverId,
        passwordHash:
          typeof u.passwordHash === 'string' && u.passwordHash.length > 0
            ? u.passwordHash
            : local?.passwordHash || '',
        lastLoginAt: typeof u.lastLoginAt === 'string' ? u.lastLoginAt : local?.lastLoginAt,
        createdAt: typeof u.createdAt === 'string' ? u.createdAt : new Date().toISOString(),
        updatedAt: typeof u.updatedAt === 'string' ? u.updatedAt : new Date().toISOString(),
      };
    });
    applied = true;
  }

  if (Array.isArray(snapshot.customers)) {
    db.customers = snapshot.customers as CustomerCompany[];
    applied = true;
  }
  if (Array.isArray(snapshot.vehicles)) {
    db.vehicles = snapshot.vehicles as FleetVehicle[];
    applied = true;
  }
  if (Array.isArray(snapshot.loadRequests)) {
    db.loadRequests = snapshot.loadRequests as LoadRequest[];
    applied = true;
  }
  if (Array.isArray(snapshot.shipments)) {
    db.shipments = snapshot.shipments as Shipment[];
    applied = true;
  }
  if (Array.isArray(snapshot.epods)) {
    const existingEpodsById = new Map(db.epods.map((e) => [e.id, e]));
    db.epods = (snapshot.epods as EpodSubmission[]).map((e) => {
      const local = existingEpodsById.get(e.id);
      return {
        ...e,
        signatureDataUrl: e.signatureDataUrl || local?.signatureDataUrl || '',
        attachments:
          Array.isArray(e.attachments) && e.attachments.some((a) => Boolean(a.dataUrl))
            ? e.attachments
            : local?.attachments ?? e.attachments ?? [],
      };
    });
    applied = true;
  }
  if (Array.isArray(snapshot.inventory)) {
    db.inventory = snapshot.inventory as InventoryItem[];
    applied = true;
  }
  if (Array.isArray(snapshot.notifications)) {
    db.notifications = snapshot.notifications as AlertNotification[];
    applied = true;
  }
  if (Array.isArray(snapshot.alertRules)) {
    db.alertRules = snapshot.alertRules as AlertRule[];
    applied = true;
  }
  if (Array.isArray(snapshot.historyActions)) {
    db.historyActions = snapshot.historyActions as HistoryActionEntry[];
    applied = true;
  }
  if (Array.isArray(snapshot.auditLogs)) {
    db.auditLogs = snapshot.auditLogs as AuditLogEntry[];
    applied = true;
  }
  if (Array.isArray(snapshot.backups)) {
    db.backups = snapshot.backups as BackupSnapshotMeta[];
    applied = true;
  }

  if (snapshot.settings && typeof snapshot.settings === 'object') {
    const s = snapshot.settings as Record<string, unknown>;
    db.settings = {
      ...db.settings,
      ...(s as Partial<LogisticsDatabase['settings']>),
      operatingHubs:
        Array.isArray(s.operatingHubs) && s.operatingHubs.length > 0
          ? (s.operatingHubs as LogisticsDatabase['settings']['operatingHubs'])
          : db.settings.operatingHubs,
      exportHeaderImage:
        typeof s.exportHeaderImage === 'string' && s.exportHeaderImage.startsWith('data:image/')
          ? s.exportHeaderImage
          : db.settings.exportHeaderImage,
      exportFooterImage:
        typeof s.exportFooterImage === 'string' && s.exportFooterImage.startsWith('data:image/')
          ? s.exportFooterImage
          : db.settings.exportFooterImage,
    };
    applied = true;
  }

  if (snapshot.meta && typeof snapshot.meta === 'object') {
    const m = snapshot.meta as Record<string, unknown>;
    db.meta = {
      ...db.meta,
      version: typeof m.version === 'number' ? m.version : db.meta.version,
      bootstrapped: typeof m.bootstrapped === 'boolean' ? m.bootstrapped : db.meta.bootstrapped,
      lastUpdatedAt:
        typeof m.lastUpdatedAt === 'string' ? m.lastUpdatedAt : db.meta.lastUpdatedAt,
      processedMutationIds: Array.isArray(m.processedMutationIds)
        ? (m.processedMutationIds as string[])
        : db.meta.processedMutationIds,
    };
  }

  if (db.users.some((u) => u.roleId === 'role-super-admin' && Boolean(u.passwordHash))) {
    db.meta.bootstrapped = true;
  }

  return applied;
}
