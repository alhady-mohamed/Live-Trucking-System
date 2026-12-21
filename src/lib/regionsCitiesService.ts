import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  extractFriendlyFirestoreError,
  handleFirestoreError,
  OperationType,
} from '../firebase.ts';
import type { OperatingRegion, SomaliHub } from '../types/logistics.ts';
import {
  getWorkspaceDb,
  newEntityId,
  saveWorkspaceSections,
} from './firestoreWorkspace.ts';
import { resolveOperatingHubs, SOMALI_REGION_PRESETS } from './somaliaCorridors.ts';

const REGIONS_COLLECTION = 'regions';
const CITIES_COLLECTION = 'cities';
const MAX_DOCS = 500;

export function slugifyFirestoreId(prefix: string, raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug ? `${prefix}-${slug}` : newEntityId(prefix);
}

export function suggestCode(name: string, length = 3): string {
  const letters = name.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (letters.length >= 2) {
    return letters.slice(0, length);
  }
  const fallback = name.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return (fallback || 'HUB').padEnd(2, 'X').slice(0, length);
}

function normalizeCode(rawCode: unknown, fallbackName: string): string {
  const cleaned = String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (cleaned.length >= 2) return cleaned.slice(0, 8);
  return suggestCode(fallbackName, 3).slice(0, 8);
}

function toIsoString(val: unknown): string | undefined {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    return val;
  }
  return undefined;
}

function clampCoord(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Number(Math.max(min, Math.min(max, num)).toFixed(5));
}

function cleanNotes(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim().slice(0, 300);
  return trimmed || undefined;
}

function normalizeRegionDoc(id: string, data: Record<string, unknown>): OperatingRegion {
  const name = String(data.name || id).trim();
  const code = String(data.code || suggestCode(name)).toUpperCase().slice(0, 8);
  return {
    id,
    name,
    code: code.length >= 2 ? code : suggestCode(name, 2),
    lat: clampCoord(data.lat, -90, 90, 2.0469),
    lng: clampCoord(data.lng, -180, 180, 45.3182),
    active: data.active !== false,
    notes: cleanNotes(data.notes),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function normalizeCityDoc(id: string, data: Record<string, unknown>): SomaliHub {
  const name = String(data.name || id).trim();
  const region = String(data.region || 'Banaadir').trim();
  const code = String(data.code || suggestCode(name)).toUpperCase().slice(0, 8);
  const rawType = String(data.type || 'hub');
  const type: SomaliHub['type'] =
    rawType === 'port' || rawType === 'border' ? rawType : 'hub';
  const regionId =
    typeof data.regionId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(data.regionId)
      ? data.regionId
      : undefined;

  return {
    id,
    name,
    region,
    regionId,
    code: code.length >= 2 ? code : suggestCode(name, 2),
    type,
    lat: clampCoord(data.lat, -90, 90, 2.0469),
    lng: clampCoord(data.lng, -180, 180, 45.3182),
    active: data.active !== false,
    notes: cleanNotes(data.notes),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function buildDefaultRegions(): Array<Omit<OperatingRegion, 'createdAt' | 'updatedAt'>> {
  const seen = new Set<string>();
  const out: Array<Omit<OperatingRegion, 'createdAt' | 'updatedAt'>> = [];
  for (const preset of SOMALI_REGION_PRESETS) {
    const id = slugifyFirestoreId('reg', preset.region);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: preset.region,
      code: suggestCode(preset.region, 3),
      lat: clampCoord(preset.lat, -90, 90, 2.0469),
      lng: clampCoord(preset.lng, -180, 180, 45.3182),
      active: true,
    });
  }
  return out;
}

function mirrorCitiesToWorkspaceSettings(cities: SomaliHub[], persistBucket = false): void {
  if (cities.length === 0) return;
  const dbState = getWorkspaceDb();
  const nextHubs = [...cities].sort((a, b) => a.name.localeCompare(b.name));
  dbState.settings.operatingHubs = nextHubs;
  dbState.settings.updatedAt = new Date().toISOString();
  if (persistBucket) {
    saveWorkspaceSections(dbState, ['settings']);
  } else if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem('sahan_singleton_settings', JSON.stringify(dbState.settings));
    } catch {
      // ignore quota error
    }
  }
}

let syncInFlight: Promise<{ regionsAdded: number; citiesAdded: number }> | null = null;
let autoSeedDone = false;

async function fetchCollectionFresh(collectionName: string) {
  const q = query(collection(db, collectionName), limit(MAX_DOCS));
  try {
    return await getDocsFromServer(q);
  } catch {
    return await getDocs(q);
  }
}

export async function syncDefaultRegionsAndCities(
  _existingRegions: OperatingRegion[] = [],
  _existingCities: SomaliHub[] = []
): Promise<{ regionsAdded: number; citiesAdded: number }> {
  // Reuse any in-flight sync so concurrent listeners or StrictMode double-mounts
  // never race and try to overwrite freshly created documents with new createdAt timestamps.
  if (syncInFlight) {
    return syncInFlight;
  }

  const run = async (): Promise<{ regionsAdded: number; citiesAdded: number }> => {
    const [regionSnap, citySnap] = await Promise.all([
      fetchCollectionFresh(REGIONS_COLLECTION),
      fetchCollectionFresh(CITIES_COLLECTION),
    ]);

    const existingRegions = regionSnap.docs.map((d) =>
      normalizeRegionDoc(d.id, d.data() as Record<string, unknown>)
    );
    const existingCities = citySnap.docs.map((d) =>
      normalizeCityDoc(d.id, d.data() as Record<string, unknown>)
    );

    const batch = writeBatch(db);
    const regionByName = new Map<string, string>();
    const existingRegionIds = new Set(existingRegions.map((r) => r.id));
    for (const r of existingRegions) {
      regionByName.set(r.name.trim().toLowerCase(), r.id);
    }

    let regionsAdded = 0;
    for (const preset of buildDefaultRegions()) {
      const nameKey = preset.name.toLowerCase();
      if (!existingRegionIds.has(preset.id) && !regionByName.has(nameKey)) {
        const ref = doc(db, REGIONS_COLLECTION, preset.id);
        batch.set(ref, {
          id: preset.id,
          name: preset.name.trim().slice(0, 80),
          code: normalizeCode(preset.code, preset.name),
          lat: clampCoord(preset.lat, -90, 90, 2.0469),
          lng: clampCoord(preset.lng, -180, 180, 45.3182),
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        regionByName.set(nameKey, preset.id);
        existingRegionIds.add(preset.id);
        regionsAdded += 1;
      }
    }

    const existingCityIds = new Set(existingCities.map((c) => c.id));
    const existingCityNames = new Set(existingCities.map((c) => c.name.trim().toLowerCase()));
    const seedHubs = resolveOperatingHubs(getWorkspaceDb().settings.operatingHubs, false);

    let citiesAdded = 0;
    for (const hub of seedHubs) {
      const safeName = (hub.name || '').trim().slice(0, 80);
      const safeRegion = (hub.region || 'Banaadir').trim().slice(0, 80);
      if (safeName.length < 2 || safeRegion.length < 2) continue;

      const nameKey = safeName.toLowerCase();
      const cityId =
        /^[a-zA-Z0-9_-]{1,128}$/.test(hub.id) ? hub.id : slugifyFirestoreId('hub', safeName);
      if (!existingCityIds.has(cityId) && !existingCityNames.has(nameKey)) {
        const regionKey = safeRegion.toLowerCase();
        let regionId = regionByName.get(regionKey);
        if (!regionId) {
          regionId = slugifyFirestoreId('reg', safeRegion);
          if (!existingRegionIds.has(regionId)) {
            batch.set(doc(db, REGIONS_COLLECTION, regionId), {
              id: regionId,
              name: safeRegion,
              code: normalizeCode('', safeRegion),
              lat: clampCoord(hub.lat, -90, 90, 2.0469),
              lng: clampCoord(hub.lng, -180, 180, 45.3182),
              active: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            existingRegionIds.add(regionId);
            regionsAdded += 1;
          }
          regionByName.set(regionKey, regionId);
        }

        const payload: Record<string, unknown> = {
          id: cityId,
          name: safeName,
          region: safeRegion,
          regionId,
          code: normalizeCode(hub.code, safeName),
          type: hub.type === 'port' || hub.type === 'border' ? hub.type : 'hub',
          lat: clampCoord(hub.lat, -90, 90, 2.0469),
          lng: clampCoord(hub.lng, -180, 180, 45.3182),
          active: hub.active !== false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        const cleaned = cleanNotes(hub.notes);
        if (cleaned) payload.notes = cleaned;

        batch.set(doc(db, CITIES_COLLECTION, cityId), payload);
        existingCityIds.add(cityId);
        existingCityNames.add(nameKey);
        citiesAdded += 1;
      }
    }

    if (regionsAdded > 0 || citiesAdded > 0) {
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `${REGIONS_COLLECTION}+${CITIES_COLLECTION}`);
      }
    }

    autoSeedDone = true;
    return { regionsAdded, citiesAdded };
  };

  syncInFlight = run().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

function triggerAutoSeedOnce(onError?: (message: string) => void): void {
  if (autoSeedDone || syncInFlight) return;
  autoSeedDone = true;
  void syncDefaultRegionsAndCities().catch((err) => {
    // Allow manual retry later if it failed transiently
    onError?.(extractFriendlyFirestoreError(err));
  });
}

export function subscribeRegionsCollection(options: {
  canAutoSeed: boolean;
  onData: (regions: OperatingRegion[], meta: { fromCache: boolean }) => void;
  onError?: (message: string) => void;
}): Unsubscribe {
  const q = query(collection(db, REGIONS_COLLECTION), limit(MAX_DOCS));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => normalizeRegionDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.name.localeCompare(b.name));

      options.onData(items, { fromCache: snapshot.metadata.fromCache });

      if (snapshot.empty && !snapshot.metadata.fromCache && options.canAutoSeed) {
        triggerAutoSeedOnce(options.onError);
      }
    },
    (error) => {
      const friendly = extractFriendlyFirestoreError(error);
      options.onError?.(friendly);
      try {
        handleFirestoreError(error, OperationType.LIST, REGIONS_COLLECTION);
      } catch {
        // Logged via structured handleFirestoreError
      }
    }
  );
}

export function subscribeCitiesCollection(options: {
  canAutoSeed: boolean;
  onData: (cities: SomaliHub[], meta: { fromCache: boolean }) => void;
  onError?: (message: string) => void;
}): Unsubscribe {
  const q = query(collection(db, CITIES_COLLECTION), limit(MAX_DOCS));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => normalizeCityDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.name.localeCompare(b.name));

      if (items.length > 0) {
        mirrorCitiesToWorkspaceSettings(items, false);
      }
      options.onData(items, { fromCache: snapshot.metadata.fromCache });

      if (snapshot.empty && !snapshot.metadata.fromCache && options.canAutoSeed) {
        triggerAutoSeedOnce(options.onError);
      }
    },
    (error) => {
      const friendly = extractFriendlyFirestoreError(error);
      options.onError?.(friendly);
      try {
        handleFirestoreError(error, OperationType.LIST, CITIES_COLLECTION);
      } catch {
        // Logged via structured handleFirestoreError
      }
    }
  );
}

export async function createRegionInFirestore(input: {
  name: string;
  code?: string;
  lat?: number;
  lng?: number;
  active?: boolean;
  notes?: string;
}): Promise<OperatingRegion> {
  const name = input.name.trim().slice(0, 80);
  if (name.length < 2) {
    throw new Error('Region name must be at least 2 characters.');
  }
  const codeRaw = (input.code || suggestCode(name, 3)).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const code = (codeRaw.length >= 2 ? codeRaw : suggestCode(name, 2)).slice(0, 8);
  const id = slugifyFirestoreId('reg', name);
  const lat = clampCoord(input.lat, -90, 90, 2.0469);
  const lng = clampCoord(input.lng, -180, 180, 45.3182);
  const active = input.active !== false;
  const notes = cleanNotes(input.notes);

  const payload: Record<string, unknown> = {
    id,
    name,
    code,
    lat,
    lng,
    active,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (notes !== undefined) payload.notes = notes;

  try {
    await setDoc(doc(db, REGIONS_COLLECTION, id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${REGIONS_COLLECTION}/${id}`);
  }

  return { id, name, code, lat, lng, active, notes };
}

export async function updateRegionInFirestore(
  existing: OperatingRegion,
  patch: Partial<Pick<OperatingRegion, 'name' | 'code' | 'lat' | 'lng' | 'active' | 'notes'>>,
  linkedCities: SomaliHub[] = []
): Promise<OperatingRegion> {
  const name = (patch.name ?? existing.name).trim().slice(0, 80);
  if (name.length < 2) {
    throw new Error('Region name must be at least 2 characters.');
  }
  const codeRaw = (patch.code ?? existing.code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const code = (codeRaw.length >= 2 ? codeRaw : suggestCode(name, 2)).slice(0, 8);
  const lat = clampCoord(patch.lat ?? existing.lat, -90, 90, existing.lat);
  const lng = clampCoord(patch.lng ?? existing.lng, -180, 180, existing.lng);
  const active = patch.active !== undefined ? Boolean(patch.active) : existing.active;
  const notes = patch.notes !== undefined ? cleanNotes(patch.notes) : existing.notes;

  const payload: Record<string, unknown> = {
    name,
    code,
    lat,
    lng,
    active,
    updatedAt: serverTimestamp(),
  };
  if (patch.notes !== undefined) {
    payload.notes = notes ?? '';
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, REGIONS_COLLECTION, existing.id), payload, { merge: true });

    // If renamed, propagate updated region label to linked cities atomically
    if (name !== existing.name) {
      for (const city of linkedCities) {
        if (city.regionId === existing.id || city.region.toLowerCase() === existing.name.toLowerCase()) {
          batch.set(
            doc(db, CITIES_COLLECTION, city.id),
            {
              region: name,
              regionId: existing.id,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${REGIONS_COLLECTION}/${existing.id}`);
  }

  return { ...existing, name, code, lat, lng, active, notes };
}

export async function deleteRegionInFirestore(regionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, REGIONS_COLLECTION, regionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${REGIONS_COLLECTION}/${regionId}`);
  }
}

export async function createCityInFirestore(
  input: {
    name: string;
    region: string;
    regionId?: string;
    code?: string;
    type?: SomaliHub['type'];
    lat?: number;
    lng?: number;
    active?: boolean;
    notes?: string;
  },
  currentCities: SomaliHub[]
): Promise<SomaliHub> {
  const name = input.name.trim().slice(0, 80);
  const region = input.region.trim().slice(0, 80);
  if (name.length < 2 || region.length < 2) {
    throw new Error('City name and region must each be at least 2 characters.');
  }
  const codeRaw = (input.code || suggestCode(name, 3)).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const code = (codeRaw.length >= 2 ? codeRaw : suggestCode(name, 2)).slice(0, 8);
  const type: SomaliHub['type'] =
    input.type === 'port' || input.type === 'border' ? input.type : 'hub';
  const lat = clampCoord(input.lat, -90, 90, 2.0469);
  const lng = clampCoord(input.lng, -180, 180, 45.3182);
  const active = input.active !== false;
  const notes = cleanNotes(input.notes);
  const id = newEntityId('hub');

  const payload: Record<string, unknown> = {
    id,
    name,
    region,
    code,
    type,
    lat,
    lng,
    active,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.regionId && /^[a-zA-Z0-9_-]{1,128}$/.test(input.regionId)) {
    payload.regionId = input.regionId;
  }
  if (notes !== undefined) payload.notes = notes;

  try {
    await setDoc(doc(db, CITIES_COLLECTION, id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${CITIES_COLLECTION}/${id}`);
  }

  const created: SomaliHub = {
    id,
    name,
    region,
    regionId: input.regionId,
    code,
    type,
    lat,
    lng,
    active,
    notes,
  };
  mirrorCitiesToWorkspaceSettings([...currentCities, created], true);
  return created;
}

export async function updateCityInFirestore(
  existing: SomaliHub,
  patch: Partial<
    Pick<SomaliHub, 'name' | 'region' | 'regionId' | 'code' | 'type' | 'lat' | 'lng' | 'active' | 'notes'>
  >,
  currentCities: SomaliHub[]
): Promise<SomaliHub> {
  const name = (patch.name ?? existing.name).trim().slice(0, 80);
  const region = (patch.region ?? existing.region).trim().slice(0, 80);
  if (name.length < 2 || region.length < 2) {
    throw new Error('City name and region must each be at least 2 characters.');
  }
  const codeRaw = (patch.code ?? existing.code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const code = (codeRaw.length >= 2 ? codeRaw : suggestCode(name, 2)).slice(0, 8);
  const rawType = patch.type ?? existing.type;
  const type: SomaliHub['type'] =
    rawType === 'port' || rawType === 'border' ? rawType : 'hub';
  const lat = clampCoord(patch.lat ?? existing.lat, -90, 90, existing.lat);
  const lng = clampCoord(patch.lng ?? existing.lng, -180, 180, existing.lng);
  const active = patch.active !== undefined ? Boolean(patch.active) : existing.active !== false;
  const notes = patch.notes !== undefined ? cleanNotes(patch.notes) : existing.notes;
  const regionId = patch.regionId ?? existing.regionId;

  const payload: Record<string, unknown> = {
    name,
    region,
    code,
    type,
    lat,
    lng,
    active,
    updatedAt: serverTimestamp(),
  };
  if (regionId && /^[a-zA-Z0-9_-]{1,128}$/.test(regionId)) {
    payload.regionId = regionId;
  }
  if (patch.notes !== undefined) {
    payload.notes = notes ?? '';
  }

  try {
    await setDoc(doc(db, CITIES_COLLECTION, existing.id), payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${CITIES_COLLECTION}/${existing.id}`);
  }

  const updated: SomaliHub = {
    ...existing,
    name,
    region,
    regionId,
    code,
    type,
    lat,
    lng,
    active,
    notes,
  };
  mirrorCitiesToWorkspaceSettings(
    currentCities.map((c) => (c.id === existing.id ? updated : c)),
    true
  );
  return updated;
}

export async function deleteCityInFirestore(
  cityId: string,
  currentCities: SomaliHub[]
): Promise<void> {
  try {
    await deleteDoc(doc(db, CITIES_COLLECTION, cityId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CITIES_COLLECTION}/${cityId}`);
  }
  mirrorCitiesToWorkspaceSettings(
    currentCities.filter((c) => c.id !== cityId),
    true
  );
}

export async function bulkImportCitiesToFirestore(
  rows: Array<Record<string, unknown>>,
  existingRegions: OperatingRegion[],
  existingCities: SomaliHub[]
): Promise<{ imported: number; skipped: number }> {
  const batch = writeBatch(db);
  const regionByName = new Map<string, string>();
  const existingRegionIds = new Set(existingRegions.map((r) => r.id));
  for (const r of existingRegions) {
    regionByName.set(r.name.trim().toLowerCase(), r.id);
  }

  const addedCities: SomaliHub[] = [];
  let imported = 0;
  let skipped = 0;

  for (const row of rows.slice(0, 200)) {
    const name = String(row.name || row.city || '').trim().slice(0, 80);
    const region = String(row.region || 'Banaadir').trim().slice(0, 80);
    if (name.length < 2 || region.length < 2) {
      skipped += 1;
      continue;
    }

    const regionKey = region.toLowerCase();
    let regionId = regionByName.get(regionKey);
    if (!regionId) {
      regionId = slugifyFirestoreId('reg', region);
      if (!existingRegionIds.has(regionId)) {
        batch.set(doc(db, REGIONS_COLLECTION, regionId), {
          id: regionId,
          name: region,
          code: suggestCode(region, 3),
          lat: clampCoord(row.lat, -90, 90, 2.0469),
          lng: clampCoord(row.lng, -180, 180, 45.3182),
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        existingRegionIds.add(regionId);
      }
      regionByName.set(regionKey, regionId);
    }

    const id = newEntityId('hub');
    const codeRaw = String(row.code || suggestCode(name, 3))
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const code = (codeRaw.length >= 2 ? codeRaw : suggestCode(name, 2)).slice(0, 8);
    const rawType = String(row.type || 'hub').trim().toLowerCase();
    const type: SomaliHub['type'] =
      rawType === 'port' || rawType === 'border' ? rawType : 'hub';
    const lat = clampCoord(row.lat, -90, 90, 2.0469);
    const lng = clampCoord(row.lng, -180, 180, 45.3182);
    const activeRaw = String(row.active ?? 'true').toLowerCase();
    const active = activeRaw !== 'false' && activeRaw !== '0' && activeRaw !== 'paused';
    const notes = cleanNotes(row.notes);

    const payload: Record<string, unknown> = {
      id,
      name,
      region,
      regionId,
      code,
      type,
      lat,
      lng,
      active,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (notes !== undefined) payload.notes = notes;

    batch.set(doc(db, CITIES_COLLECTION, id), payload);
    addedCities.push({ id, name, region, regionId, code, type, lat, lng, active, notes });
    imported += 1;
  }

  if (imported > 0) {
    try {
      await batch.commit();
      mirrorCitiesToWorkspaceSettings([...existingCities, ...addedCities], true);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, CITIES_COLLECTION);
    }
  }

  return { imported, skipped };
}
