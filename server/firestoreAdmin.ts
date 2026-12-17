import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { LogisticsDatabase } from '../src/types/logistics.ts';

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

function loadFirebaseConfig(): { projectId: string; databaseId: string; configured: boolean } {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    cachedConfig = { projectId: '', databaseId: '(default)', configured: false };
    return cachedConfig;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
    const projectId = (parsed.projectId || '').trim();
    const databaseId = (parsed.firestoreDatabaseId || '(default)').trim();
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
  } catch {
    cachedConfig = { projectId: '', databaseId: '(default)', configured: false };
    return cachedConfig;
  }
}

function getAdminFirestore(): Firestore | null {
  if (cachedFirestore) return cachedFirestore;
  const cfg = loadFirebaseConfig();
  if (!cfg.configured) return null;

  const app = getApps().length ? getApp() : initializeApp({ projectId: cfg.projectId });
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
  const isPerm =
    code === 7 ||
    code === 'permission-denied' ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('could not load the default credentials') ||
    lower.includes('unauthenticated');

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

    // Public-safe user directory only — NEVER store passwordHash, passkeys, or base64 avatars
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
        terminal: u.terminal,
        region: u.region,
        linkedDriverId: u.linkedDriverId ?? null,
        passkeyCount: u.passkeys?.length ?? 0,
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

export function scheduleFirestoreSync(db: LogisticsDatabase): void {
  const cfg = loadFirebaseConfig();
  if (!cfg.configured) return;

  pendingDbForSync = db;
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
  }, 1200);
}
