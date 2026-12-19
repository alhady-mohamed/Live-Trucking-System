import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFriendlyFirestoreError,
  handleFirestoreError,
  OperationType,
} from '../firebase.ts';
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
  SystemSettings,
  SystemUser,
} from '../types/logistics.ts';

export const WORKSPACE_BUCKET_SECTIONS = [
  'meta',
  'settings',
  'branding',
  'users',
  'roles',
  'shipments',
  'customers',
  'loadRequests',
  'vehicles',
  'inventory',
  'epods',
  'notifications',
  'alertRules',
  'historyActions',
  'auditLogs',
  'backups',
] as const;

export type WorkspaceSectionId = (typeof WORKSPACE_BUCKET_SECTIONS)[number];

export interface WorkspaceSnapshotPayload {
  meta: LogisticsDatabase['meta'];
  settings: SystemSettings;
  users: SystemUser[];
  roles: RolePreset[];
  shipments: Shipment[];
  customers: CustomerCompany[];
  loadRequests: LoadRequest[];
  vehicles: FleetVehicle[];
  inventory: InventoryItem[];
  epods: EpodSubmission[];
  notifications: AlertNotification[];
  alertRules: AlertRule[];
  historyActions: HistoryActionEntry[];
  auditLogs: AuditLogEntry[];
  backups: BackupSnapshotMeta[];
}

export interface ClientCloudPullResult {
  hasCloudData: boolean;
  snapshot: Partial<WorkspaceSnapshotPayload>;
  bucketCounts: Partial<Record<WorkspaceSectionId, number>>;
  presentSections: WorkspaceSectionId[];
}

export interface ClientCloudPushResult {
  writtenBuckets: number;
  skippedBuckets: number;
  syncedAt: string;
  bucketCounts: Partial<Record<WorkspaceSectionId, number>>;
}

const existingBuckets = new Set<WorkspaceSectionId>();
const sectionHashes = new Map<WorkspaceSectionId, string>();
let pulledOnce = false;

function stripUndefined<T>(value: T): T {
  if (value === undefined) return value;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefined(v);
    }
  }
  return out as T;
}

function stableHash(value: unknown): string {
  return JSON.stringify(value);
}

function normalizeSectionsForFirestore(snapshot: WorkspaceSnapshotPayload): Record<
  WorkspaceSectionId,
  { kind: 'map'; data: Record<string, unknown>; count: number } | { kind: 'list'; data: Array<Record<string, unknown>>; count: number }
> {
  const { exportHeaderImage, exportFooterImage, ...restSettings } = snapshot.settings;

  const brandingPayload: Record<string, unknown> = stripUndefined({
    exportHeaderImage:
      typeof exportHeaderImage === 'string' && exportHeaderImage.length <= 450_000
        ? exportHeaderImage
        : null,
    exportFooterImage:
      typeof exportFooterImage === 'string' && exportFooterImage.length <= 450_000
        ? exportFooterImage
        : null,
    updatedAt: snapshot.settings.updatedAt,
  });

  const cleanSettings = stripUndefined({
    ...restSettings,
    operatingHubs: Array.isArray(restSettings.operatingHubs) ? restSettings.operatingHubs : [],
  }) as Record<string, unknown>;

  const cleanMeta = stripUndefined({
    version: snapshot.meta.version,
    bootstrapped: Boolean(snapshot.meta.bootstrapped),
    lastUpdatedAt: snapshot.meta.lastUpdatedAt,
    processedMutationIds: Array.isArray(snapshot.meta.processedMutationIds)
      ? snapshot.meta.processedMutationIds.slice(-100)
      : [],
  }) as Record<string, unknown>;

  const cleanUsers = snapshot.users.slice(0, 500).map((u) => {
    const trimmed = { ...u };
    if (typeof trimmed.avatarUrl === 'string' && trimmed.avatarUrl.length > 40_000) {
      delete trimmed.avatarUrl;
    }
    return stripUndefined(trimmed) as Record<string, unknown>;
  });

  const cleanShipments = snapshot.shipments.slice(0, 500).map((s) =>
    stripUndefined({
      ...s,
      milestones: Array.isArray(s.milestones) ? s.milestones.slice(-20) : [],
      telemetryHistory: Array.isArray(s.telemetryHistory) ? s.telemetryHistory.slice(-10) : [],
    }) as Record<string, unknown>
  );

  const cleanEpods = snapshot.epods.slice(0, 500).map((e) =>
    stripUndefined({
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
    }) as Record<string, unknown>
  );

  const cleanRoles = snapshot.roles
    .slice(0, 100)
    .map((r) => stripUndefined(r) as unknown as Record<string, unknown>);
  const cleanCustomers = snapshot.customers
    .slice(0, 500)
    .map((c) => stripUndefined(c) as unknown as Record<string, unknown>);
  const cleanLoadRequests = snapshot.loadRequests
    .slice(0, 500)
    .map((lr) => stripUndefined(lr) as unknown as Record<string, unknown>);
  const cleanVehicles = snapshot.vehicles
    .slice(0, 500)
    .map((v) => stripUndefined(v) as unknown as Record<string, unknown>);
  const cleanInventory = snapshot.inventory
    .slice(0, 500)
    .map((i) => stripUndefined(i) as unknown as Record<string, unknown>);
  const cleanNotifications = snapshot.notifications
    .slice(0, 200)
    .map((n) => stripUndefined(n) as unknown as Record<string, unknown>);
  const cleanAlertRules = snapshot.alertRules
    .slice(0, 200)
    .map((a) => stripUndefined(a) as unknown as Record<string, unknown>);
  const cleanHistoryActions = snapshot.historyActions
    .slice(0, 200)
    .map((h) => stripUndefined(h) as unknown as Record<string, unknown>);
  const cleanAuditLogs = snapshot.auditLogs
    .slice(0, 200)
    .map((a) => stripUndefined(a) as unknown as Record<string, unknown>);
  const cleanBackups = snapshot.backups
    .slice(0, 30)
    .map((b) => stripUndefined(b) as unknown as Record<string, unknown>);

  return {
    meta: { kind: 'map', data: cleanMeta, count: 1 },
    settings: { kind: 'map', data: cleanSettings, count: 1 },
    branding: { kind: 'map', data: brandingPayload, count: 1 },
    users: { kind: 'list', data: cleanUsers, count: cleanUsers.length },
    roles: { kind: 'list', data: cleanRoles, count: cleanRoles.length },
    shipments: { kind: 'list', data: cleanShipments, count: cleanShipments.length },
    customers: { kind: 'list', data: cleanCustomers, count: cleanCustomers.length },
    loadRequests: { kind: 'list', data: cleanLoadRequests, count: cleanLoadRequests.length },
    vehicles: { kind: 'list', data: cleanVehicles, count: cleanVehicles.length },
    inventory: { kind: 'list', data: cleanInventory, count: cleanInventory.length },
    epods: { kind: 'list', data: cleanEpods, count: cleanEpods.length },
    notifications: { kind: 'list', data: cleanNotifications, count: cleanNotifications.length },
    alertRules: { kind: 'list', data: cleanAlertRules, count: cleanAlertRules.length },
    historyActions: { kind: 'list', data: cleanHistoryActions, count: cleanHistoryActions.length },
    auditLogs: { kind: 'list', data: cleanAuditLogs, count: cleanAuditLogs.length },
    backups: { kind: 'list', data: cleanBackups, count: cleanBackups.length },
  };
}

export function resetClientCloudCache(): void {
  existingBuckets.clear();
  sectionHashes.clear();
  pulledOnce = false;
}

export async function pullWorkspaceFromClientFirestore(): Promise<ClientCloudPullResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      hasCloudData: false,
      snapshot: {},
      bucketCounts: {},
      presentSections: [],
    };
  }

  let snapDocs;
  try {
    const q = query(collection(db, 'workspaceBuckets'), limit(50));
    snapDocs = await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'workspaceBuckets');
  }

  existingBuckets.clear();
  const snapshot: Partial<WorkspaceSnapshotPayload> = {};
  const bucketCounts: Partial<Record<WorkspaceSectionId, number>> = {};
  const presentSections: WorkspaceSectionId[] = [];

  let brandingDoc: Record<string, unknown> | null = null;

  for (const docSnap of snapDocs.docs) {
    const raw = docSnap.data() as Record<string, unknown>;
    const section = (typeof raw.section === 'string' ? raw.section : docSnap.id) as WorkspaceSectionId;
    if (!WORKSPACE_BUCKET_SECTIONS.includes(section)) continue;

    existingBuckets.add(section);
    presentSections.push(section);

    if (section === 'meta' && raw.payload && typeof raw.payload === 'object') {
      snapshot.meta = raw.payload as LogisticsDatabase['meta'];
      bucketCounts.meta = 1;
      sectionHashes.set('meta', stableHash(raw.payload));
    } else if (section === 'settings' && raw.payload && typeof raw.payload === 'object') {
      snapshot.settings = raw.payload as SystemSettings;
      bucketCounts.settings = 1;
      sectionHashes.set('settings', stableHash(raw.payload));
    } else if (section === 'branding' && raw.payload && typeof raw.payload === 'object') {
      brandingDoc = raw.payload as Record<string, unknown>;
      bucketCounts.branding = 1;
      sectionHashes.set('branding', stableHash(raw.payload));
    } else if (Array.isArray(raw.items)) {
      const items = raw.items as Array<Record<string, unknown>>;
      bucketCounts[section] = items.length;
      sectionHashes.set(section, stableHash(items));
      switch (section) {
        case 'users':
          snapshot.users = items as unknown as SystemUser[];
          break;
        case 'roles':
          snapshot.roles = items as unknown as RolePreset[];
          break;
        case 'shipments':
          snapshot.shipments = items as unknown as Shipment[];
          break;
        case 'customers':
          snapshot.customers = items as unknown as CustomerCompany[];
          break;
        case 'loadRequests':
          snapshot.loadRequests = items as unknown as LoadRequest[];
          break;
        case 'vehicles':
          snapshot.vehicles = items as unknown as FleetVehicle[];
          break;
        case 'inventory':
          snapshot.inventory = items as unknown as InventoryItem[];
          break;
        case 'epods':
          snapshot.epods = items as unknown as EpodSubmission[];
          break;
        case 'notifications':
          snapshot.notifications = items as unknown as AlertNotification[];
          break;
        case 'alertRules':
          snapshot.alertRules = items as unknown as AlertRule[];
          break;
        case 'historyActions':
          snapshot.historyActions = items as unknown as HistoryActionEntry[];
          break;
        case 'auditLogs':
          snapshot.auditLogs = items as unknown as AuditLogEntry[];
          break;
        case 'backups':
          snapshot.backups = items as unknown as BackupSnapshotMeta[];
          break;
        default:
          break;
      }
    }
  }

  if (snapshot.settings && brandingDoc) {
    snapshot.settings = {
      ...snapshot.settings,
      exportHeaderImage:
        typeof brandingDoc.exportHeaderImage === 'string'
          ? brandingDoc.exportHeaderImage
          : undefined,
      exportFooterImage:
        typeof brandingDoc.exportFooterImage === 'string'
          ? brandingDoc.exportFooterImage
          : undefined,
    };
  }

  pulledOnce = true;

  const hasCloudData = Boolean(
    presentSections.length > 0 &&
      (snapshot.meta?.bootstrapped ||
        (Array.isArray(snapshot.users) && snapshot.users.length > 0) ||
        (Array.isArray(snapshot.shipments) && snapshot.shipments.length > 0))
  );

  return {
    hasCloudData,
    snapshot,
    bucketCounts,
    presentSections,
  };
}

export async function pushWorkspaceToClientFirestore(
  snapshot: WorkspaceSnapshotPayload,
  options?: { force?: boolean }
): Promise<ClientCloudPushResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Verified Google sign-in is required to sync to Cloud Firestore.');
  }

  if (!pulledOnce) {
    await pullWorkspaceFromClientFirestore();
  }

  const normalized = normalizeSectionsForFirestore(snapshot);
  const force = Boolean(options?.force);
  let writtenBuckets = 0;
  let skippedBuckets = 0;
  const bucketCounts: Partial<Record<WorkspaceSectionId, number>> = {};

  for (const section of WORKSPACE_BUCKET_SECTIONS) {
    const entry = normalized[section];
    bucketCounts[section] = entry.count;
    const hash = stableHash(entry.data);

    if (!force && existingBuckets.has(section) && sectionHashes.get(section) === hash) {
      skippedBuckets += 1;
      continue;
    }

    const bucketRef = doc(db, 'workspaceBuckets', section);
    const fieldName = entry.kind === 'map' ? 'payload' : 'items';

    if (existingBuckets.has(section)) {
      try {
        await updateDoc(bucketRef, {
          [fieldName]: entry.data,
          updatedAt: serverTimestamp(),
        });
        sectionHashes.set(section, hash);
        writtenBuckets += 1;
        continue;
      } catch (err) {
        const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
        if (!msg.includes('not-found') && !msg.includes('no document to update')) {
          handleFirestoreError(err, OperationType.UPDATE, `workspaceBuckets/${section}`);
        }
        existingBuckets.delete(section);
      }
    }

    try {
      await setDoc(bucketRef, {
        id: section,
        ownerId: user.uid,
        section,
        [fieldName]: entry.data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      existingBuckets.add(section);
      sectionHashes.set(section, hash);
      writtenBuckets += 1;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `workspaceBuckets/${section}`);
    }
  }

  return {
    writtenBuckets,
    skippedBuckets,
    syncedAt: new Date().toISOString(),
    bucketCounts,
  };
}

export { extractFriendlyFirestoreError };
