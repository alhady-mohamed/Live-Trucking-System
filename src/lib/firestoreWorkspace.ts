import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFriendlyFirestoreError,
  handleFirestoreError,
  OperationType,
} from '../firebase.ts';
import type {
  AuditActionType,
  AuditLogEntry,
  AuditStatus,
  BackupSnapshotMeta,
  HistoryActionEntry,
  LogisticsDatabase,
  PublicSystemUser,
  SystemSettings,
  SystemUser,
} from '../types/logistics.ts';
import { createInitialClientDatabase } from './seedData.ts';
import { SOMALI_HUBS } from './somaliaCorridors.ts';

export type WorkspaceSection =
  | 'meta'
  | 'settings'
  | 'branding'
  | 'users'
  | 'roles'
  | 'shipments'
  | 'customers'
  | 'loadRequests'
  | 'vehicles'
  | 'inventory'
  | 'epods'
  | 'notifications'
  | 'alertRules'
  | 'historyActions'
  | 'auditLogs'
  | 'backups';

const ARRAY_SECTIONS: WorkspaceSection[] = [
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
];

const AUDIT_LOCAL_CAP = 300;
const COLLECTION_DOC_CAP = 500;
const MAX_BUCKET_BYTES = 880_000;
const BACKUP_CACHE_MAX = 3;
const BACKUP_BLOB_PREFIX = 'sahan_backup_blob_';
const CACHE_COLLECTION_PREFIX = 'sahan_cache_';
const CACHE_SINGLETON_PREFIX = 'sahan_singleton_';

let memoryDb: LogisticsDatabase | null = null;
let existingBucketIds = new Set<string>();
let activeUnsubscribe: Unsubscribe | null = null;
let selfUserUnsubscribe: Unsubscribe | null = null;
let activeUid: string | null = null;
let seedInFlight = false;
let cloudSyncReady = false;
let cloudAdminAuthorized = false;
let adminCheckUid: string | null = null;
let adminCheckPromise: Promise<boolean> | null = null;
let lastSyncError: string | null = null;

const changeListeners = new Set<() => void>();
const syncErrorListeners = new Set<(message: string | null) => void>();

export function subscribeWorkspaceChanges(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function subscribeWorkspaceSyncError(
  listener: (message: string | null) => void
): () => void {
  syncErrorListeners.add(listener);
  listener(lastSyncError);
  return () => syncErrorListeners.delete(listener);
}

function notifyChange(): void {
  changeListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
}

function setSyncError(message: string | null): void {
  lastSyncError = message;
  syncErrorListeners.forEach((fn) => {
    try {
      fn(message);
    } catch {
      // ignore listener errors
    }
  });
}

function generateId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

export function newEntityId(prefix: string): string {
  return generateId(prefix);
}

/**
 * Recursively strips undefined keys (Firestore rejects undefined values in maps/lists).
 */
export function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function safeJsonBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return 0;
  }
}

function sanitizeUserForStorage(user: SystemUser): SystemUser {
  return {
    ...user,
    passwordHash: '',
  };
}

function cacheKeyForSection(section: WorkspaceSection): string {
  if (section === 'meta' || section === 'settings' || section === 'branding') {
    return `${CACHE_SINGLETON_PREFIX}${section}`;
  }
  return `${CACHE_COLLECTION_PREFIX}${section}`;
}

function writeSectionToLocalCache(section: WorkspaceSection, dbState: LogisticsDatabase): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (section === 'meta') {
      localStorage.setItem(cacheKeyForSection('meta'), JSON.stringify(dbState.meta));
    } else if (section === 'settings') {
      localStorage.setItem(cacheKeyForSection('settings'), JSON.stringify(dbState.settings));
    } else if (section === 'users') {
      const cleaned = dbState.users.map(sanitizeUserForStorage);
      localStorage.setItem(cacheKeyForSection('users'), JSON.stringify(cleaned));
    } else if (section === 'auditLogs') {
      const capped = dbState.auditLogs.slice(0, AUDIT_LOCAL_CAP);
      localStorage.setItem(cacheKeyForSection('auditLogs'), JSON.stringify(capped));
    } else if (section === 'branding') {
      const branding = {
        exportHeaderImage: dbState.settings.exportHeaderImage || '',
        exportFooterImage: dbState.settings.exportFooterImage || '',
      };
      localStorage.setItem(cacheKeyForSection('branding'), JSON.stringify(branding));
    } else {
      const list = dbState[section as keyof LogisticsDatabase];
      if (Array.isArray(list)) {
        localStorage.setItem(
          cacheKeyForSection(section),
          JSON.stringify(list.slice(0, COLLECTION_DOC_CAP))
        );
      }
    }
  } catch {
    // Handle storage quota gracefully without interrupting cloud sync
  }
}

function writeAllSectionsToLocalCache(dbState: LogisticsDatabase): void {
  writeSectionToLocalCache('meta', dbState);
  writeSectionToLocalCache('settings', dbState);
  writeSectionToLocalCache('branding', dbState);
  for (const section of ARRAY_SECTIONS) {
    writeSectionToLocalCache(section, dbState);
  }
}

function readJsonFromLocal<T>(key: string): T | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function hydrateFromLocalCache(): LogisticsDatabase {
  const seed = createInitialClientDatabase();

  const meta = readJsonFromLocal<LogisticsDatabase['meta']>(cacheKeyForSection('meta'));
  const settings = readJsonFromLocal<SystemSettings>(cacheKeyForSection('settings'));
  const branding = readJsonFromLocal<{
    exportHeaderImage?: string;
    exportFooterImage?: string;
  }>(cacheKeyForSection('branding'));

  const mergedSettings: SystemSettings = {
    ...seed.settings,
    ...(settings || {}),
    operatingHubs:
      Array.isArray(settings?.operatingHubs) && settings.operatingHubs.length > 0
        ? settings.operatingHubs
        : SOMALI_HUBS.map((h) => ({ ...h, active: true })),
    exportHeaderImage:
      branding?.exportHeaderImage || settings?.exportHeaderImage || undefined,
    exportFooterImage:
      branding?.exportFooterImage || settings?.exportFooterImage || undefined,
  };

  const result: LogisticsDatabase = {
    ...seed,
    meta: meta ? { ...seed.meta, ...meta, bootstrapped: true } : seed.meta,
    settings: mergedSettings,
  };

  for (const section of ARRAY_SECTIONS) {
    const cached = readJsonFromLocal<unknown[]>(cacheKeyForSection(section));
    if (Array.isArray(cached) && cached.length > 0) {
      if (section === 'auditLogs') {
        result.auditLogs = (cached as AuditLogEntry[]).slice(0, AUDIT_LOCAL_CAP);
      } else if (section === 'users') {
        result.users = (cached as SystemUser[]).map(sanitizeUserForStorage);
      } else {
        (result as unknown as Record<string, unknown>)[section] = cached.slice(
          0,
          COLLECTION_DOC_CAP
        );
      }
    } else if (Array.isArray(cached) && (section === 'epods' || section === 'backups')) {
      (result as unknown as Record<string, unknown>)[section] = cached;
    }
  }

  return result;
}

export function getWorkspaceDb(): LogisticsDatabase {
  if (!memoryDb) {
    memoryDb = hydrateFromLocalCache();
  }
  return memoryDb;
}

export function toPublicUser(user: SystemUser): PublicSystemUser {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

function buildSectionDataPayload(
  section: WorkspaceSection,
  dbState: LogisticsDatabase
): { payload?: Record<string, unknown>; items?: Record<string, unknown>[] } {
  if (section === 'meta') {
    return {
      payload: stripUndefined({
        ...dbState.meta,
        bootstrapped: true,
        processedMutationIds: (dbState.meta.processedMutationIds || []).slice(-50),
      }) as unknown as Record<string, unknown>,
    };
  }
  if (section === 'settings') {
    const { exportHeaderImage: _h, exportFooterImage: _f, ...rest } = dbState.settings;
    return {
      payload: stripUndefined(rest) as unknown as Record<string, unknown>,
    };
  }
  if (section === 'branding') {
    const payload = stripUndefined({
      exportHeaderImage: dbState.settings.exportHeaderImage || '',
      exportFooterImage: dbState.settings.exportFooterImage || '',
    }) as Record<string, unknown>;
    if (safeJsonBytes(payload) > MAX_BUCKET_BYTES) {
      return { payload: { exportHeaderImage: '', exportFooterImage: '' } };
    }
    return { payload };
  }
  if (section === 'users') {
    return {
      items: dbState.users
        .slice(0, COLLECTION_DOC_CAP)
        .map((u) => stripUndefined(sanitizeUserForStorage(u)) as unknown as Record<string, unknown>),
    };
  }
  if (section === 'auditLogs') {
    return {
      items: dbState.auditLogs
        .slice(0, AUDIT_LOCAL_CAP)
        .map((item) => stripUndefined(item) as unknown as Record<string, unknown>),
    };
  }
  if (section === 'historyActions') {
    return {
      items: dbState.historyActions
        .slice(0, AUDIT_LOCAL_CAP)
        .map((item) => stripUndefined(item) as unknown as Record<string, unknown>),
    };
  }
  const rawList = dbState[section as keyof LogisticsDatabase];
  const arr = Array.isArray(rawList) ? rawList.slice(0, COLLECTION_DOC_CAP) : [];
  return {
    items: arr.map((item) => stripUndefined(item) as unknown as Record<string, unknown>),
  };
}

function writeSectionToFirestoreInBackground(
  section: WorkspaceSection,
  dbState: LogisticsDatabase
): void {
  const uid = auth.currentUser?.uid;
  if (!uid || !cloudAdminAuthorized) return;

  const ref = doc(db, 'workspaceBuckets', section);
  const content = buildSectionDataPayload(section, dbState);
  if (safeJsonBytes(content) > MAX_BUCKET_BYTES) {
    setSyncError(
      `Section "${section}" exceeded the 1MB Firestore document limit and was saved locally only.`
    );
    return;
  }

  const alreadyExists = existingBucketIds.has(section);
  const writePromise = alreadyExists
    ? setDoc(
        ref,
        {
          ...content,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      )
    : setDoc(ref, {
        id: section,
        ownerId: uid,
        section,
        ...content,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

  void writePromise
    .then(() => {
      existingBucketIds.add(section);
      setSyncError(null);
    })
    .catch((err) => {
      const friendly = extractFriendlyFirestoreError(err);
      setSyncError(friendly);
      try {
        handleFirestoreError(err, OperationType.WRITE, `workspaceBuckets/${section}`);
      } catch {
        // Logged via structured handleFirestoreError for debugging; keep optimistic UI alive
      }
    });
}

/**
 * Optimistic save: updates React/memory state + localStorage immediately,
 * then writes ONLY the touched section(s) to Cloud Firestore in the background.
 */
export function saveWorkspaceSections(
  dbState: LogisticsDatabase,
  sections: WorkspaceSection[]
): void {
  dbState.meta.lastUpdatedAt = new Date().toISOString();
  dbState.auditLogs = dbState.auditLogs.slice(0, AUDIT_LOCAL_CAP);
  dbState.historyActions = dbState.historyActions.slice(0, AUDIT_LOCAL_CAP);
  memoryDb = dbState;

  const unique = Array.from(new Set<WorkspaceSection>(['meta', ...sections]));
  for (const section of unique) {
    writeSectionToLocalCache(section, dbState);
  }
  notifyChange();

  for (const section of unique) {
    writeSectionToFirestoreInBackground(section, dbState);
  }
}

export function saveEntireWorkspace(dbState: LogisticsDatabase): void {
  saveWorkspaceSections(dbState, ['settings', 'branding', ...ARRAY_SECTIONS]);
}

async function seedFirestoreIfEmpty(uid: string): Promise<void> {
  if (seedInFlight) return;
  seedInFlight = true;
  try {
    const dbState = getWorkspaceDb();
    const allSections: WorkspaceSection[] = [
      'meta',
      'settings',
      'branding',
      ...ARRAY_SECTIONS,
    ];
    const batch = writeBatch(db);
    for (const section of allSections) {
      const content = buildSectionDataPayload(section, dbState);
      if (safeJsonBytes(content) > MAX_BUCKET_BYTES) continue;
      const ref = doc(db, 'workspaceBuckets', section);
      batch.set(ref, {
        id: section,
        ownerId: uid,
        section,
        ...content,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    allSections.forEach((s) => existingBucketIds.add(s));
    setSyncError(null);
  } catch (err) {
    const friendly = extractFriendlyFirestoreError(err);
    setSyncError(friendly);
    try {
      handleFirestoreError(err, OperationType.WRITE, 'workspaceBuckets');
    } catch {
      // Logged for rules diagnosis
    }
  } finally {
    seedInFlight = false;
  }
}

function applyRemoteSnapshot(
  docs: Array<{ id: string; data: Record<string, unknown> }>
): void {
  const current = getWorkspaceDb();
  const next: LogisticsDatabase = {
    ...current,
    meta: { ...current.meta },
    settings: { ...current.settings },
  };
  const seen = new Set<string>();

  for (const entry of docs) {
    const section = String(entry.data.section || entry.id) as WorkspaceSection;
    seen.add(entry.id);

    if (section === 'meta' && entry.data.payload && typeof entry.data.payload === 'object') {
      next.meta = {
        ...next.meta,
        ...(entry.data.payload as Partial<LogisticsDatabase['meta']>),
        bootstrapped: true,
      };
    } else if (
      section === 'settings' &&
      entry.data.payload &&
      typeof entry.data.payload === 'object'
    ) {
      const remoteSettings = entry.data.payload as Partial<SystemSettings>;
      next.settings = {
        ...next.settings,
        ...remoteSettings,
        operatingHubs:
          Array.isArray(remoteSettings.operatingHubs) && remoteSettings.operatingHubs.length > 0
            ? remoteSettings.operatingHubs
            : next.settings.operatingHubs,
      };
    } else if (
      section === 'branding' &&
      entry.data.payload &&
      typeof entry.data.payload === 'object'
    ) {
      const branding = entry.data.payload as {
        exportHeaderImage?: string;
        exportFooterImage?: string;
      };
      next.settings = {
        ...next.settings,
        exportHeaderImage: branding.exportHeaderImage || undefined,
        exportFooterImage: branding.exportFooterImage || undefined,
      };
    } else if (ARRAY_SECTIONS.includes(section) && Array.isArray(entry.data.items)) {
      if (section === 'auditLogs') {
        next.auditLogs = (entry.data.items as AuditLogEntry[]).slice(0, AUDIT_LOCAL_CAP);
      } else if (section === 'users') {
        next.users = (entry.data.items as SystemUser[]).map(sanitizeUserForStorage);
      } else {
        (next as unknown as Record<string, unknown>)[section] = entry.data.items;
      }
    }
  }

  existingBucketIds = seen;
  memoryDb = next;
  writeAllSectionsToLocalCache(next);
  notifyChange();
}

async function checkCloudAdminAccess(uid: string): Promise<boolean> {
  if (adminCheckUid === uid && adminCheckPromise) {
    return adminCheckPromise;
  }

  adminCheckUid = uid;
  adminCheckPromise = (async () => {
    const current = auth.currentUser;
    if (
      current &&
      current.uid === uid &&
      current.emailVerified &&
      current.email?.toLowerCase() === 'meta.mainacount@gmail.com'
    ) {
      cloudAdminAuthorized = true;
      return true;
    }
    try {
      const snap = await getDoc(doc(db, 'admins', uid));
      const allowed = snap.exists();
      if (adminCheckUid === uid) {
        cloudAdminAuthorized = allowed;
      }
      return allowed;
    } catch {
      if (adminCheckUid === uid) {
        cloudAdminAuthorized = false;
      }
      return false;
    }
  })();

  return adminCheckPromise;
}

/**
 * Starts the single real-time Firestore listener for authorized admins.
 * Non-admin accounts keep working on localStorage + their own /users/{uid}
 * document without triggering permission errors on admin-only workspaceBuckets.
 */
export function startWorkspaceRealtimeSync(uid: string): void {
  if (activeUid === uid && (activeUnsubscribe || adminCheckPromise)) return;
  stopWorkspaceRealtimeSync();

  activeUid = uid;
  cloudSyncReady = false;
  getWorkspaceDb(); // Hydrate from localStorage immediately

  void checkCloudAdminAccess(uid).then((isAdmin) => {
    if (activeUid !== uid) return;

    if (!isAdmin) {
      cloudSyncReady = false;
      setSyncError(
        `Local mode active. To enable cloud sync for this account, add UID "${uid}" to the admins collection in Firestore.`
      );
      // Watch the signed-in user's own /users/{uid} doc so remote role changes apply live
      selfUserUnsubscribe = onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (activeUid !== uid || !snap.exists()) return;
          const data = snap.data() as { role?: string; displayName?: string; terminal?: string; region?: string };
          if (data.role === 'admin') {
            adminCheckUid = null;
            adminCheckPromise = null;
            void checkCloudAdminAccess(uid).then((nowAdmin) => {
              if (nowAdmin && activeUid === uid) {
                startWorkspaceRealtimeSync(uid);
              }
            });
            return;
          }
          const roleIdMap: Record<string, string> = {
            dispatcher: 'role-lead-dispatcher',
            driver: 'role-driver',
            operator: 'role-customer',
          };
          const mappedRoleId = data.role ? roleIdMap[data.role] : undefined;
          const dbState = getWorkspaceDb();
          const emailLower = (auth.currentUser?.email || '').toLowerCase();
          const existing = dbState.users.find(
            (u) => u.id === uid || (emailLower && u.email.toLowerCase() === emailLower)
          );
          if (existing && mappedRoleId && existing.roleId !== mappedRoleId) {
            const matchedRole = dbState.roles.find((r) => r.id === mappedRoleId);
            if (matchedRole) {
              existing.roleId = matchedRole.id;
              existing.roleName = matchedRole.name;
              writeSectionToLocalCache('users', dbState);
              notifyChange();
            }
          }
        },
        () => {
          // Ignore if /users/{uid} doesn't exist yet
        }
      );
      return;
    }

    const q = query(collection(db, 'workspaceBuckets'), limit(50));
    activeUnsubscribe = onSnapshot(
      q,
      (snapshot) => {
        cloudSyncReady = true;
        setSyncError(null);

        if (snapshot.empty) {
          if (!snapshot.metadata.fromCache) {
            void seedFirestoreIfEmpty(uid);
          }
          return;
        }

        const docs = snapshot.docs.map((d) => ({
          id: d.id,
          data: d.data() as Record<string, unknown>,
        }));
        applyRemoteSnapshot(docs);
      },
      (error) => {
        cloudSyncReady = false;
        const friendly = extractFriendlyFirestoreError(error);
        setSyncError(friendly);
        try {
          handleFirestoreError(error, OperationType.LIST, 'workspaceBuckets');
        } catch {
          // Logged via handleFirestoreError
        }
      }
    );
  });
}

export function stopWorkspaceRealtimeSync(): void {
  if (activeUnsubscribe) {
    activeUnsubscribe();
    activeUnsubscribe = null;
  }
  if (selfUserUnsubscribe) {
    selfUserUnsubscribe();
    selfUserUnsubscribe = null;
  }
  activeUid = null;
  cloudSyncReady = false;
  cloudAdminAuthorized = false;
  adminCheckUid = null;
  adminCheckPromise = null;
  existingBucketIds = new Set();
  setSyncError(null);
}

export function isCloudSyncReady(): boolean {
  return cloudSyncReady;
}

function mapRoleIdToRulesRole(
  roleId: string
): 'operator' | 'dispatcher' | 'driver' | 'admin' {
  if (roleId === 'role-super-admin' || roleId === 'role-ops-director') return 'admin';
  if (roleId === 'role-lead-dispatcher') return 'dispatcher';
  if (roleId === 'role-driver') return 'driver';
  return 'operator';
}

function isValidFirestoreId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

/**
 * Writes a public-safe user profile into /users/{id} and isolated contact PII
 * into /users/{id}/private/info. Passwords are NEVER stored in Firestore.
 * If an active admin assigns an admin role, also registers /admins/{id}.
 */
export function syncUserRecordToFirestore(
  user: SystemUser | PublicSystemUser,
  options: { isCreate?: boolean; grantAdminDoc?: boolean } = {}
): void {
  const actorUid = auth.currentUser?.uid;
  if (!actorUid || !isValidFirestoreId(user.id)) return;

  void (async () => {
    const isAdmin = await checkCloudAdminAccess(actorUid);
    if (!isAdmin && actorUid !== user.id) return;

    const profileRef = doc(db, 'users', user.id);
    const privateRef = doc(db, 'users', user.id, 'private', 'info');
    const desiredRole = mapRoleIdToRulesRole(user.roleId);
    const displayName = (user.fullName || user.username || 'User').slice(0, 100);
    const terminal = (user.terminal || '').slice(0, 80);
    const region = (user.region || '').slice(0, 80);

    try {
      const existingSnap = options.isCreate ? null : await getDoc(profileRef);
      const docExists = existingSnap ? existingSnap.exists() : false;

      if (!docExists) {
        await setDoc(profileRef, {
          uid: user.id,
          displayName,
          role: isAdmin ? desiredRole : 'operator',
          terminal,
          region,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (isAdmin) {
        await setDoc(
          profileRef,
          {
            displayName,
            role: desiredRole,
            terminal,
            region,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } else {
        await setDoc(
          profileRef,
          {
            displayName,
            terminal,
            region,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.id}`);
      } catch {
        // Logged for diagnostics
      }
    }

    try {
      await setDoc(
        privateRef,
        {
          uid: user.id,
          email: (user.email || `${user.username}@sahanxamuul.app`).slice(0, 160),
          phone: (user.phone || '').slice(0, 40),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.id}/private/info`);
      } catch {
        // Logged for diagnostics
      }
    }

    if (
      isAdmin &&
      options.grantAdminDoc &&
      actorUid !== user.id &&
      !user.id.startsWith('usr-')
    ) {
      const adminRef = doc(db, 'admins', user.id);
      if (desiredRole === 'admin') {
        try {
          const existingAdmin = await getDoc(adminRef);
          if (!existingAdmin.exists()) {
            await setDoc(adminRef, {
              uid: user.id,
              grantedBy: actorUid,
              createdAt: serverTimestamp(),
            });
          }
        } catch (err) {
          try {
            handleFirestoreError(err, OperationType.CREATE, `admins/${user.id}`);
          } catch {
            // Logged for diagnostics
          }
        }
      } else {
        await deleteDoc(adminRef).catch(() => {
          // Safe ignore when user was not in /admins
        });
      }
    }
  })();
}

export function deleteUserRecordFromFirestore(userId: string): void {
  const actorUid = auth.currentUser?.uid;
  if (!actorUid || !cloudAdminAuthorized || !isValidFirestoreId(userId)) return;
  if (actorUid !== userId) {
    void deleteDoc(doc(db, 'admins', userId)).catch(() => {});
  }
  void deleteDoc(doc(db, 'users', userId, 'private', 'info')).catch(() => {});
  void deleteDoc(doc(db, 'users', userId)).catch((err) => {
    try {
      handleFirestoreError(err, OperationType.DELETE, `users/${userId}`);
    } catch {
      // Logged for diagnostics
    }
  });
}

export function appendAuditLog(
  dbState: LogisticsDatabase,
  entry: {
    actionType: AuditActionType;
    status: AuditStatus;
    actorId: string;
    actorName: string;
    actorRole: string;
    resource: string;
    summary: string;
    details?: Record<string, unknown>;
    ipAddress?: string;
    deviceInfo?: string;
  }
): AuditLogEntry {
  const item: AuditLogEntry = {
    id: generateId('aud'),
    actionType: entry.actionType,
    status: entry.status,
    actorId: entry.actorId,
    actorName: entry.actorName,
    actorRole: entry.actorRole,
    resource: entry.resource,
    summary: entry.summary,
    details: entry.details ?? {},
    ipAddress: entry.ipAddress ?? 'browser',
    deviceInfo: entry.deviceInfo ?? 'Direct Firestore Sync',
    timestamp: new Date().toISOString(),
  };
  dbState.auditLogs.unshift(item);
  if (dbState.auditLogs.length > AUDIT_LOCAL_CAP) {
    dbState.auditLogs.length = AUDIT_LOCAL_CAP;
  }
  return item;
}

export function appendHistoryAction(
  dbState: LogisticsDatabase,
  entry: {
    module: string;
    action: string;
    actorName: string;
    actorRole: string;
    entityCode?: string;
    summary: string;
  }
): HistoryActionEntry {
  const item: HistoryActionEntry = {
    id: generateId('hist'),
    ...entry,
    timestamp: new Date().toISOString(),
  };
  dbState.historyActions.unshift(item);
  if (dbState.historyActions.length > AUDIT_LOCAL_CAP) {
    dbState.historyActions.length = AUDIT_LOCAL_CAP;
  }
  return item;
}

async function sha256HexBrowser(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Lightweight fallback hash when SubtleCrypto is unavailable
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export async function createClientBackupSnapshot(
  dbState: LogisticsDatabase,
  createdBy: string,
  trigger: 'manual' | 'scheduled'
): Promise<BackupSnapshotMeta> {
  const id = `bkp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const fileName = `${id}.json`;
  const snapshotJson = JSON.stringify(dbState, null, 2);
  const sha256 = await sha256HexBrowser(snapshotJson);
  const sizeBytes = new TextEncoder().encode(snapshotJson).length;

  try {
    localStorage.setItem(`${BACKUP_BLOB_PREFIX}${id}`, snapshotJson);
  } catch {
    // Prune older cached blobs and retry once
    for (const old of dbState.backups.slice(1)) {
      localStorage.removeItem(`${BACKUP_BLOB_PREFIX}${old.id}`);
    }
    try {
      localStorage.setItem(`${BACKUP_BLOB_PREFIX}${id}`, snapshotJson);
    } catch {
      // Snapshot still downloadable directly right now
    }
  }

  const meta: BackupSnapshotMeta = {
    id,
    fileName,
    createdAt: new Date().toISOString(),
    createdBy,
    trigger,
    sizeBytes,
    sha256,
    encrypted: false,
  };
  dbState.backups.unshift(meta);
  if (dbState.backups.length > 30) dbState.backups.length = 30;
  // Prune old local blobs beyond BACKUP_CACHE_MAX
  for (const old of dbState.backups.slice(BACKUP_CACHE_MAX)) {
    try {
      localStorage.removeItem(`${BACKUP_BLOB_PREFIX}${old.id}`);
    } catch {
      // ignore
    }
  }

  saveWorkspaceSections(dbState, ['backups']);
  return meta;
}

export async function readClientBackupRaw(
  meta: BackupSnapshotMeta
): Promise<{ raw: string; verified: boolean }> {
  const raw = localStorage.getItem(`${BACKUP_BLOB_PREFIX}${meta.id}`);
  if (!raw) {
    throw new Error(
      'Backup snapshot is not stored in this browser cache. Export a fresh backup to download.'
    );
  }
  const actualHash = await sha256HexBrowser(raw);
  return { raw, verified: actualHash === meta.sha256 };
}

export async function restoreClientBackupSnapshot(
  dbState: LogisticsDatabase,
  backupId: string
): Promise<LogisticsDatabase> {
  const meta = dbState.backups.find((b) => b.id === backupId);
  if (!meta) throw new Error('Backup snapshot not found.');
  const { raw, verified } = await readClientBackupRaw(meta);
  if (!verified) {
    throw new Error('Backup checksum mismatch; restore aborted.');
  }
  const parsed = JSON.parse(raw) as LogisticsDatabase;
  parsed.backups = dbState.backups;
  parsed.meta.bootstrapped = true;
  saveEntireWorkspace(parsed);
  return parsed;
}
