import type { EpodAttachment, Shipment } from '../types/logistics.ts';
import { apiRequest } from './api.ts';

const DB_NAME = 'sahan_xamuul_offline_v1';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';
const STORE_EPOD_QUEUE = 'epod_queue';

export interface QueuedEpodPayload {
  clientMutationId: string;
  shipmentId: string;
  trackingCode: string;
  recipientName: string;
  recipientTitle: string;
  deliveryNotes: string;
  signatureDataUrl: string;
  gpsCoords: { lat: number; lng: number } | null;
  attachments: EpodAttachment[];
  submittedAt: string;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_EPOD_QUEUE)) {
        db.createObjectStore(STORE_EPOD_QUEUE, { keyPath: 'clientMutationId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cacheOfflineSnapshot<T>(key: string, data: T): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
      tx.objectStore(STORE_SNAPSHOTS).put({
        key,
        data,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function getOfflineSnapshot<T>(key: string): Promise<T | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).get(key);
      req.onsuccess = () => {
        const res = req.result as { data?: T } | undefined;
        resolve(res && res.data !== undefined ? res.data : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function clearOfflineWorkspaceSnapshots(): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
      const store = tx.objectStore(STORE_SNAPSHOTS);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = (req.result as Array<IDBValidKey>) || [];
        for (const k of keys) {
          if (typeof k === 'string' && !k.startsWith('tracking:')) {
            store.delete(k);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore offline DB cleanup failure
  }
}

export async function cacheShipmentsOffline(shipments: Shipment[]): Promise<void> {
  await cacheOfflineSnapshot('shipments', shipments);
}

export async function getCachedShipmentsOffline(): Promise<Shipment[]> {
  const cached = await getOfflineSnapshot<Shipment[]>('shipments');
  return Array.isArray(cached) ? cached : [];
}

export async function enqueueOfflineEpod(item: QueuedEpodPayload): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EPOD_QUEUE, 'readwrite');
    tx.objectStore(STORE_EPOD_QUEUE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listPendingEpods(): Promise<QueuedEpodPayload[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<QueuedEpodPayload[]>((resolve) => {
      const tx = db.transaction(STORE_EPOD_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_EPOD_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as QueuedEpodPayload[]) || []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function removePendingEpod(clientMutationId: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EPOD_QUEUE, 'readwrite');
    tx.objectStore(STORE_EPOD_QUEUE).delete(clientMutationId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function syncPendingEpods(): Promise<{ synced: number; failed: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const pending = await listPendingEpods();
    return { synced: 0, failed: pending.length };
  }
  const items = await listPendingEpods();
  let synced = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await apiRequest('/api/epods', {
        method: 'POST',
        body: JSON.stringify(item),
      });
      await removePendingEpod(item.clientMutationId);
      synced += 1;
    } catch {
      failed += 1;
    }
  }
  return { synced, failed };
}
