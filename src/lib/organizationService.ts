import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFriendlyFirestoreError,
  handleFirestoreError,
  isFirestorePermissionError,
  OperationType,
} from '../firebase.ts';
import type { CurrencyCode, LocaleCode, SystemSettings } from '../types/logistics.ts';
import { getWorkspaceDb, saveWorkspaceSections } from './firestoreWorkspace.ts';

const ORGANIZATIONS_COLLECTION = 'organizations';
const BRANDING_COLLECTION = 'organizationBranding';
const DEFAULT_ORG_ID = 'default';
const MAX_DATA_URL_CHARS = 880_000;

const SUPPORTED_LOCALES: ReadonlySet<LocaleCode> = new Set([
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

export type WorkflowRuleKey =
  | 'requireAdminApprovalForLoads'
  | 'onlyIdleVehiclesCanApply'
  | 'autoDispatchShipmentOnAccept'
  | 'autoDailyBackups';

export interface OrganizationConfigRecord {
  orgId: string;
  companyName: string;
  tagline: string;
  hotlinePhone: string;
  supportEmail: string;
  headquartersCity: string;
  defaultLocale: LocaleCode;
  currency: CurrencyCode;
  requireAdminApprovalForLoads: boolean;
  onlyIdleVehiclesCanApply: boolean;
  autoDispatchShipmentOnAccept: boolean;
  autoDailyBackups: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export interface OrganizationBrandingAssets {
  exportHeaderImage?: string;
  exportFooterImage?: string;
  headerUpdatedAt?: string;
  footerUpdatedAt?: string;
}

function toIsoString(val: unknown): string | undefined {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return undefined;
}

function sanitizeLocale(val: unknown, fallback: LocaleCode = 'en'): LocaleCode {
  if (typeof val === 'string' && SUPPORTED_LOCALES.has(val as LocaleCode)) {
    return val as LocaleCode;
  }
  return fallback;
}

function sanitizeCurrency(val: unknown, fallback: CurrencyCode = 'USD'): CurrencyCode {
  return val === 'SOS' ? 'SOS' : val === 'USD' ? 'USD' : fallback;
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function normalizeOrgDoc(
  data: Record<string, unknown>,
  fallback: SystemSettings
): OrganizationConfigRecord {
  const rawName = clampString(data.companyName, 100);
  const rawHq = clampString(data.headquartersCity, 64);
  return {
    orgId: DEFAULT_ORG_ID,
    companyName: rawName.length >= 2 ? rawName : fallback.companyName || 'Sahan Xamuul',
    tagline:
      typeof data.tagline === 'string'
        ? clampString(data.tagline, 120)
        : fallback.tagline || '',
    hotlinePhone:
      typeof data.hotlinePhone === 'string'
        ? clampString(data.hotlinePhone, 40)
        : fallback.hotlinePhone || '',
    supportEmail:
      typeof data.supportEmail === 'string'
        ? clampString(data.supportEmail, 160)
        : fallback.supportEmail || '',
    headquartersCity: rawHq.length >= 2 ? rawHq : fallback.headquartersCity || 'Muqdisho',
    defaultLocale: sanitizeLocale(data.defaultLocale, fallback.defaultLocale),
    currency: sanitizeCurrency(data.currency, fallback.currency),
    requireAdminApprovalForLoads:
      typeof data.requireAdminApprovalForLoads === 'boolean'
        ? data.requireAdminApprovalForLoads
        : fallback.requireAdminApprovalForLoads,
    onlyIdleVehiclesCanApply:
      typeof data.onlyIdleVehiclesCanApply === 'boolean'
        ? data.onlyIdleVehiclesCanApply
        : fallback.onlyIdleVehiclesCanApply,
    autoDispatchShipmentOnAccept:
      typeof data.autoDispatchShipmentOnAccept === 'boolean'
        ? data.autoDispatchShipmentOnAccept
        : fallback.autoDispatchShipmentOnAccept,
    autoDailyBackups:
      typeof data.autoDailyBackups === 'boolean'
        ? data.autoDailyBackups
        : fallback.autoDailyBackups,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mirrorOrgToWorkspaceSettings(
  record: OrganizationConfigRecord,
  persistBucket = false
): SystemSettings {
  const dbState = getWorkspaceDb();
  const nextSettings: SystemSettings = {
    ...dbState.settings,
    companyName: record.companyName,
    tagline: record.tagline || undefined,
    hotlinePhone: record.hotlinePhone,
    supportEmail: record.supportEmail,
    headquartersCity: record.headquartersCity,
    defaultLocale: record.defaultLocale,
    currency: record.currency,
    requireAdminApprovalForLoads: record.requireAdminApprovalForLoads,
    onlyIdleVehiclesCanApply: record.onlyIdleVehiclesCanApply,
    autoDispatchShipmentOnAccept: record.autoDispatchShipmentOnAccept,
    autoDailyBackups: record.autoDailyBackups,
    updatedAt: record.updatedAt || new Date().toISOString(),
  };
  dbState.settings = nextSettings;
  if (persistBucket) {
    saveWorkspaceSections(dbState, ['settings']);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem('sahan_singleton_settings', JSON.stringify(nextSettings));
    } catch {
      // ignore localStorage quota error
    }
  }
  return nextSettings;
}

function mirrorBrandingToWorkspaceSettings(
  assets: OrganizationBrandingAssets,
  persistBucket = false
): SystemSettings {
  const dbState = getWorkspaceDb();
  const nextSettings: SystemSettings = {
    ...dbState.settings,
    exportHeaderImage: assets.exportHeaderImage || undefined,
    exportFooterImage: assets.exportFooterImage || undefined,
    updatedAt: new Date().toISOString(),
  };
  dbState.settings = nextSettings;
  if (persistBucket) {
    saveWorkspaceSections(dbState, ['branding']);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(
        'sahan_singleton_branding',
        JSON.stringify({
          exportHeaderImage: nextSettings.exportHeaderImage || '',
          exportFooterImage: nextSettings.exportFooterImage || '',
        })
      );
    } catch {
      // ignore localStorage quota error
    }
  }
  return nextSettings;
}

function brandingDocId(slot: 'header' | 'footer'): string {
  return slot === 'header' ? 'default-header' : 'default-footer';
}

function buildOrgFirestorePayload(
  input: Partial<OrganizationConfigRecord>,
  fallback: SystemSettings,
  uid: string
): {
  record: OrganizationConfigRecord;
  firestorePayload: Record<string, unknown>;
} {
  const companyName = clampString(input.companyName ?? fallback.companyName, 100);
  if (companyName.length < 2) {
    throw new Error('Company name must be at least 2 characters.');
  }
  const headquartersCity = clampString(
    input.headquartersCity ?? fallback.headquartersCity,
    64
  );
  if (headquartersCity.length < 2) {
    throw new Error('Headquarters city must be at least 2 characters.');
  }
  const tagline = clampString(input.tagline ?? fallback.tagline ?? '', 120);
  const hotlinePhone = clampString(input.hotlinePhone ?? fallback.hotlinePhone ?? '', 40);
  const supportEmail = clampString(input.supportEmail ?? fallback.supportEmail ?? '', 160);
  const defaultLocale = sanitizeLocale(input.defaultLocale, fallback.defaultLocale);
  const currency = sanitizeCurrency(input.currency, fallback.currency);
  const requireAdminApprovalForLoads = Boolean(
    input.requireAdminApprovalForLoads ?? fallback.requireAdminApprovalForLoads
  );
  const onlyIdleVehiclesCanApply = Boolean(
    input.onlyIdleVehiclesCanApply ?? fallback.onlyIdleVehiclesCanApply
  );
  const autoDispatchShipmentOnAccept = Boolean(
    input.autoDispatchShipmentOnAccept ?? fallback.autoDispatchShipmentOnAccept
  );
  const autoDailyBackups = Boolean(input.autoDailyBackups ?? fallback.autoDailyBackups);

  const firestorePayload: Record<string, unknown> = {
    orgId: DEFAULT_ORG_ID,
    companyName,
    headquartersCity,
    defaultLocale,
    currency,
    requireAdminApprovalForLoads,
    onlyIdleVehiclesCanApply,
    autoDispatchShipmentOnAccept,
    hotlinePhone,
    supportEmail,
    autoDailyBackups,
    tagline,
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };

  return {
    record: {
      orgId: DEFAULT_ORG_ID,
      companyName,
      tagline,
      hotlinePhone,
      supportEmail,
      headquartersCity,
      defaultLocale,
      currency,
      requireAdminApprovalForLoads,
      onlyIdleVehiclesCanApply,
      autoDispatchShipmentOnAccept,
      autoDailyBackups,
      updatedBy: uid,
      updatedAt: new Date().toISOString(),
    },
    firestorePayload,
  };
}

let orgSeedInFlight: Promise<void> | null = null;
let orgAutoSeedDone = false;

async function ensureDefaultOrgSeeded(): Promise<void> {
  if (orgAutoSeedDone || orgSeedInFlight) return orgSeedInFlight ?? undefined;
  const uid = auth.currentUser?.uid;
  if (!uid) return;

  orgSeedInFlight = (async () => {
    const ref = doc(db, ORGANIZATIONS_COLLECTION, DEFAULT_ORG_ID);
    const snap = await getDocFromServer(ref);
    if (!snap.exists()) {
      const current = getWorkspaceDb().settings;
      const { firestorePayload } = buildOrgFirestorePayload({}, current, uid);
      try {
        await setDoc(ref, firestorePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `${ORGANIZATIONS_COLLECTION}/${DEFAULT_ORG_ID}`);
      }
    }
    orgAutoSeedDone = true;
  })().finally(() => {
    orgSeedInFlight = null;
  });

  return orgSeedInFlight;
}

export function subscribeOrganizationConfig(options: {
  canAutoSeed: boolean;
  onData: (settings: SystemSettings, meta: { fromCache: boolean; exists: boolean; updatedBy?: string; updatedAt?: string }) => void;
  onError?: (message: string) => void;
}): Unsubscribe {
  const ref = doc(db, ORGANIZATIONS_COLLECTION, DEFAULT_ORG_ID);
  return onSnapshot(
    ref,
    (snapshot) => {
      if (snapshot.exists()) {
        const record = normalizeOrgDoc(
          snapshot.data() as Record<string, unknown>,
          getWorkspaceDb().settings
        );
        const mirrored = mirrorOrgToWorkspaceSettings(record, false);
        options.onData(mirrored, {
          fromCache: snapshot.metadata.fromCache,
          exists: true,
          updatedBy: record.updatedBy,
          updatedAt: record.updatedAt,
        });
      } else {
        options.onData(getWorkspaceDb().settings, {
          fromCache: snapshot.metadata.fromCache,
          exists: false,
        });
        if (!snapshot.metadata.fromCache && options.canAutoSeed && !orgAutoSeedDone) {
          void ensureDefaultOrgSeeded().catch((err) => {
            options.onError?.(extractFriendlyFirestoreError(err));
          });
        }
      }
    },
    (error) => {
      options.onError?.(extractFriendlyFirestoreError(error));
      try {
        handleFirestoreError(error, OperationType.GET, `${ORGANIZATIONS_COLLECTION}/${DEFAULT_ORG_ID}`);
      } catch {
        // Logged via structured handler
      }
    }
  );
}

export function subscribeOrganizationBranding(options: {
  onData: (assets: OrganizationBrandingAssets, settings: SystemSettings) => void;
  onError?: (message: string) => void;
}): Unsubscribe {
  const q = query(collection(db, BRANDING_COLLECTION), limit(10));
  return onSnapshot(
    q,
    (snapshot) => {
      const assets: OrganizationBrandingAssets = {};
      for (const d of snapshot.docs) {
        const data = d.data() as Record<string, unknown>;
        const slot = data.slot;
        const dataUrl = typeof data.dataUrl === 'string' && data.dataUrl.trim() ? data.dataUrl : undefined;
        const ts = toIsoString(data.updatedAt);
        if (slot === 'header' && data.orgId === DEFAULT_ORG_ID) {
          assets.exportHeaderImage = dataUrl;
          assets.headerUpdatedAt = ts;
        } else if (slot === 'footer' && data.orgId === DEFAULT_ORG_ID) {
          assets.exportFooterImage = dataUrl;
          assets.footerUpdatedAt = ts;
        }
      }
      const nextSettings = mirrorBrandingToWorkspaceSettings(assets, false);
      options.onData(assets, nextSettings);
    },
    (error) => {
      options.onError?.(extractFriendlyFirestoreError(error));
      try {
        handleFirestoreError(error, OperationType.LIST, BRANDING_COLLECTION);
      } catch {
        // Logged via structured handler
      }
    }
  );
}

export async function saveOrganizationConfigInFirestore(
  patch: Partial<OrganizationConfigRecord>
): Promise<SystemSettings> {
  const user = auth.currentUser;
  if (!user?.uid) {
    throw new Error('Authentication required to save organization settings.');
  }
  const fallback = getWorkspaceDb().settings;
  const { record, firestorePayload } = buildOrgFirestorePayload(patch, fallback, user.uid);
  const targetRef = doc(db, ORGANIZATIONS_COLLECTION, DEFAULT_ORG_ID);

  try {
    await setDoc(targetRef, firestorePayload);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      // Refresh ID token once in case email_verified or admin claim was stale on client
      try {
        await user.getIdToken(true);
        await setDoc(targetRef, firestorePayload);
        return mirrorOrgToWorkspaceSettings(record, true);
      } catch (retryErr) {
        // Fallback: save core schema fields if remote rules still expect legacy schema
        try {
          const corePayload: Record<string, unknown> = {
            orgId: firestorePayload.orgId,
            companyName: firestorePayload.companyName,
            headquartersCity: firestorePayload.headquartersCity,
            defaultLocale: firestorePayload.defaultLocale,
            currency: firestorePayload.currency,
            requireAdminApprovalForLoads: firestorePayload.requireAdminApprovalForLoads,
            onlyIdleVehiclesCanApply: firestorePayload.onlyIdleVehiclesCanApply,
            autoDispatchShipmentOnAccept: firestorePayload.autoDispatchShipmentOnAccept,
            updatedBy: firestorePayload.updatedBy,
            updatedAt: firestorePayload.updatedAt,
          };
          await setDoc(targetRef, corePayload);
          return mirrorOrgToWorkspaceSettings(record, true);
        } catch {
          handleFirestoreError(
            retryErr,
            OperationType.WRITE,
            `${ORGANIZATIONS_COLLECTION}/${DEFAULT_ORG_ID}`
          );
        }
      }
    }
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `${ORGANIZATIONS_COLLECTION}/${DEFAULT_ORG_ID}`
    );
  }

  return mirrorOrgToWorkspaceSettings(record, true);
}

export async function updateWorkflowRuleInFirestore(
  key: WorkflowRuleKey,
  enabled: boolean
): Promise<SystemSettings> {
  return saveOrganizationConfigInFirestore({ [key]: enabled });
}

export async function saveOrganizationBrandingInFirestore(
  slot: 'header' | 'footer',
  dataUrl: string
): Promise<SystemSettings> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required to upload branding assets.');
  }
  if (!dataUrl || dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error(
      'Processed image exceeds cloud document limit (880 KB). Please upload a smaller image or compress it.'
    );
  }
  if (!/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/.test(dataUrl)) {
    throw new Error('Unsupported image format. Please use PNG, JPEG, WebP, or SVG.');
  }

  const assetId = brandingDocId(slot);
  try {
    await setDoc(doc(db, BRANDING_COLLECTION, assetId), {
      id: assetId,
      orgId: DEFAULT_ORG_ID,
      slot,
      dataUrl,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${BRANDING_COLLECTION}/${assetId}`);
  }

  const current = getWorkspaceDb().settings;
  return mirrorBrandingToWorkspaceSettings(
    {
      exportHeaderImage: slot === 'header' ? dataUrl : current.exportHeaderImage,
      exportFooterImage: slot === 'footer' ? dataUrl : current.exportFooterImage,
    },
    true
  );
}

export async function removeOrganizationBrandingInFirestore(
  slot: 'header' | 'footer'
): Promise<SystemSettings> {
  const assetId = brandingDocId(slot);
  try {
    await deleteDoc(doc(db, BRANDING_COLLECTION, assetId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${BRANDING_COLLECTION}/${assetId}`);
  }

  const current = getWorkspaceDb().settings;
  return mirrorBrandingToWorkspaceSettings(
    {
      exportHeaderImage: slot === 'header' ? undefined : current.exportHeaderImage,
      exportFooterImage: slot === 'footer' ? undefined : current.exportFooterImage,
    },
    true
  );
}
