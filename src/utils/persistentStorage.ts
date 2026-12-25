/**
 * Enterprise Client-Side Persistent Storage Engine
 * IndexedDB v2 + Persistent Storage API + Binary Blob Store + Tombstones + Portal Snapshot
 */

export interface StoredFormDraft {
  key: string;
  updatedAt: string;
  data: Record<string, unknown>;
  step?: number;
}

export interface PersistentVaultRecord {
  id: string;
  url: string;
  cloudUrl?: string;
  cloudPath?: string;
  originalName: string;
  mimeType: string;
  assetKind?: 'image' | 'video' | 'audio' | 'document' | 'archive';
  sizeBytes: number;
  sha256: string;
  blobHash?: string;
  visibility: 'public' | 'private';
  category: string;
  folder?: string;
  tags?: string[];
  notes?: string;
  pinned?: boolean;
  uploadedBy?: string;
  ownerAgentId?: string;
  createdAt: string;
  updatedAt?: string;
  deduplicated?: boolean;
  blobAvailable?: boolean;
  syncedToServer?: boolean;
}

export interface StoredVaultBlobEntry {
  blobKey: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
  updatedAt: string;
}

export function mergeRecordsById<T extends { id?: string; updatedAt?: string; passwordUpdatedAt?: string }>(
  primary: T[],
  secondary: T[]
): T[] {
  const byId = new Map<string, T>();
  for (const item of secondary) {
    if (item && item.id) byId.set(String(item.id), item);
  }
  for (const item of primary) {
    if (!item || !item.id) continue;
    const prev = byId.get(String(item.id));
    if (!prev) {
      byId.set(String(item.id), item);
    } else {
      const prevRec = prev as Record<string, unknown>;
      const nextRec = item as Record<string, unknown>;
      const prevTime = Date.parse(String(prevRec.passwordUpdatedAt || prevRec.updatedAt || '')) || 0;
      const nextTime = Date.parse(String(nextRec.passwordUpdatedAt || nextRec.updatedAt || '')) || 0;
      const secondaryIsStrictlyNewer = prevTime > 0 && nextTime > 0 && prevTime > nextTime;

      const base = secondaryIsStrictlyNewer ? nextRec : prevRec;
      const winner = secondaryIsStrictlyNewer ? prevRec : nextRec;
      const merged = { ...base, ...winner } as Record<string, unknown>;

      const winnerPwd = winner.password;
      const basePwd = base.password;
      if ((!winnerPwd || typeof winnerPwd !== 'string') && typeof basePwd === 'string' && basePwd) {
        merged.password = basePwd;
      }
      byId.set(String(item.id), merged as T);
    }
  }
  return Array.from(byId.values());
}

export interface StorageEstimateResult {
  usage: number;
  quota: number;
  percentUsed: number;
  persisted: boolean;
}

export function extractUploadIdFromUrl(rawUrl?: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/api/files/')) return null;
  const rest = trimmed.slice('/api/files/'.length).split('?')[0].split('#')[0].trim();
  try {
    const decoded = decodeURIComponent(rest);
    return /^upl_[a-zA-Z0-9_-]{6,80}$/.test(decoded) ? decoded : null;
  } catch {
    return /^upl_[a-zA-Z0-9_-]{6,80}$/.test(rest) ? rest : null;
  }
}

export function dataUrlToBlob(dataUrl: string, fallbackMime = 'application/octet-stream'): Blob | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  if (!dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx <= 0) return null;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mime = header.split(';')[0] || fallbackMime;
  try {
    if (header.includes(';base64')) {
      const binary = atob(body.replace(/\s+/g, ''));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(body)], { type: mime });
  } catch {
    return null;
  }
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buffer = await blob.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below if WebCrypto subtle is unavailable
  }
  return `local_${blob.size.toString(16)}_${Date.now().toString(16)}`.padEnd(64, '0').slice(0, 64);
}

class PersistentStorageEngine {
  private dbName = 'DanmajePortalDB';
  private dbVersion = 3;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private persistenceRequested = false;
  private persistenceGranted = false;
  private objectUrlCache = new Map<string, string>();
  private inFlightResolves = new Map<string, Promise<string>>();

  constructor() {
    if (typeof window !== 'undefined' && window.indexedDB) {
      void this.initDB().catch(() => undefined);
      void this.requestPersistentGrant().catch(() => false);
    }
  }

  private initDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        reject(new Error('IndexedDB not supported'));
        return;
      }

      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error || new Error('Failed to open IndexedDB'));
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains('forms')) {
          db.createObjectStore('forms', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('cache')) {
          db.createObjectStore('cache', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('offline_queue')) {
          db.createObjectStore('offline_queue', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('vault_records')) {
          db.createObjectStore('vault_records', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('vault_blobs')) {
          db.createObjectStore('vault_blobs', { keyPath: 'blobKey' });
        }
        if (!db.objectStoreNames.contains('vault_tombstones')) {
          db.createObjectStore('vault_tombstones', { keyPath: 'id' });
        }
      };
    });

    return this.dbPromise;
  }

  public async requestPersistentGrant(): Promise<boolean> {
    if (this.persistenceRequested) return this.persistenceGranted;
    this.persistenceRequested = true;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage) {
        if (typeof navigator.storage.persisted === 'function') {
          const already = await navigator.storage.persisted();
          if (already) {
            this.persistenceGranted = true;
            return true;
          }
        }
        if (typeof navigator.storage.persist === 'function') {
          const granted = await navigator.storage.persist();
          this.persistenceGranted = Boolean(granted);
          return this.persistenceGranted;
        }
      }
    } catch {
      // Ignore permission restriction
    }
    return false;
  }

  public async getStorageEstimate(): Promise<StorageEstimateResult> {
    let persisted = this.persistenceGranted;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage) {
        if (typeof navigator.storage.persisted === 'function') {
          persisted = await navigator.storage.persisted();
          this.persistenceGranted = persisted;
        }
        if (typeof navigator.storage.estimate === 'function') {
          const estimate = await navigator.storage.estimate();
          const usage = estimate.usage || 0;
          const quota = estimate.quota || 1024 * 1024 * 1024;
          const percentUsed = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;
          return { usage, quota, percentUsed, persisted };
        }
      }
    } catch {
      // Fallback below
    }
    return { usage: 0, quota: 1024 * 1024 * 1024, percentUsed: 0, persisted };
  }

  public purgeLegacyBrowserSnapshots(): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        for (const k of [
          'danmaje_portal_snapshot_v1',
          'danmaje_election_snapshot_v1',
          'danmaje_admin_records_v1',
          'danmaje_empowerment_form_v1',
          'danmaje_agent_token',
        ]) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {
      // Ignore storage access restriction
    }
  }

  // ==================== MEDIA VAULT RECORDS, BLOBS & EXPLICIT TOMBSTONES ====================

  public async isVaultDeleted(id: string): Promise<boolean> {
    if (!id) return false;
    try {
      const db = await this.initDB();
      return await new Promise<boolean>((resolve) => {
        const tx = db.transaction('vault_tombstones', 'readonly');
        const req = tx.objectStore('vault_tombstones').get(id);
        req.onsuccess = () => resolve(Boolean(req.result));
        req.onerror = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  public async listVaultTombstones(): Promise<Set<string>> {
    try {
      const db = await this.initDB();
      return await new Promise<Set<string>>((resolve) => {
        const tx = db.transaction('vault_tombstones', 'readonly');
        const req = tx.objectStore('vault_tombstones').getAll();
        req.onsuccess = () => {
          const set = new Set<string>();
          for (const row of req.result || []) {
            if (row && typeof row.id === 'string') set.add(row.id);
          }
          resolve(set);
        };
        req.onerror = () => resolve(new Set<string>());
      });
    } catch {
      return new Set<string>();
    }
  }

  public async saveVaultAsset(record: PersistentVaultRecord, blob?: Blob | null): Promise<void> {
    if (!record || !record.id) return;
    await this.requestPersistentGrant();
    const blobKey = record.blobHash || record.sha256 || record.id;
    const nowIso = new Date().toISOString();

    const cleanRecord: PersistentVaultRecord = {
      ...record,
      url: record.url || `/api/files/${record.id}`,
      updatedAt: record.updatedAt || nowIso,
      createdAt: record.createdAt || nowIso,
    };

    try {
      const db = await this.initDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['vault_records', 'vault_blobs', 'vault_tombstones'], 'readwrite');
        tx.objectStore('vault_records').put(cleanRecord);
        tx.objectStore('vault_tombstones').delete(cleanRecord.id);

        if (blob && blob.size > 0) {
          const entry: StoredVaultBlobEntry = {
            blobKey,
            blob,
            mimeType: record.mimeType || blob.type || 'application/octet-stream',
            sizeBytes: blob.size,
            sha256: record.sha256,
            updatedAt: nowIso,
          };
          tx.objectStore('vault_blobs').put(entry);

          // Pre-warm ObjectURL cache so UI never flickers
          if (!this.objectUrlCache.has(cleanRecord.id)) {
            this.objectUrlCache.set(cleanRecord.id, URL.createObjectURL(blob));
          }
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore IndexedDB error
    }
  }

  public async saveVaultBlobForUrl(idOrUrl: string, blob: Blob, sha256?: string): Promise<void> {
    if (!idOrUrl || !blob || blob.size === 0) return;
    const id = extractUploadIdFromUrl(idOrUrl) || idOrUrl;
    const existingRecord = await this.getVaultRecord(id);
    const blobKey = existingRecord?.blobHash || sha256 || existingRecord?.sha256 || id;
    const nowIso = new Date().toISOString();

    try {
      const db = await this.initDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['vault_blobs'], 'readwrite');
        tx.objectStore('vault_blobs').put({
          blobKey,
          blob,
          mimeType: existingRecord?.mimeType || blob.type || 'application/octet-stream',
          sizeBytes: blob.size,
          sha256: sha256 || existingRecord?.sha256,
          updatedAt: nowIso,
        } satisfies StoredVaultBlobEntry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      if (!this.objectUrlCache.has(id)) {
        this.objectUrlCache.set(id, URL.createObjectURL(blob));
      }
    } catch {
      // Ignore
    }
  }

  public async getVaultRecord(idOrUrl: string): Promise<PersistentVaultRecord | null> {
    const id = extractUploadIdFromUrl(idOrUrl) || idOrUrl;
    if (!id) return null;
    try {
      const db = await this.initDB();
      return await new Promise<PersistentVaultRecord | null>((resolve) => {
        const tx = db.transaction('vault_records', 'readonly');
        const req = tx.objectStore('vault_records').get(id);
        req.onsuccess = () => resolve((req.result as PersistentVaultRecord) || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  public async getVaultBlob(idOrUrl: string, explicitBlobHash?: string): Promise<Blob | null> {
    const id = extractUploadIdFromUrl(idOrUrl) || idOrUrl;
    if (!id && !explicitBlobHash) return null;

    try {
      const db = await this.initDB();
      const record = id ? await this.getVaultRecord(id) : null;
      const candidateKeys = Array.from(
        new Set(
          [explicitBlobHash, record?.blobHash, record?.sha256, id].filter(
            (k): k is string => Boolean(k && typeof k === 'string')
          )
        )
      );

      for (const key of candidateKeys) {
        const entry = await new Promise<StoredVaultBlobEntry | null>((resolve) => {
          const tx = db.transaction('vault_blobs', 'readonly');
          const req = tx.objectStore('vault_blobs').get(key);
          req.onsuccess = () => resolve((req.result as StoredVaultBlobEntry) || null);
          req.onerror = () => resolve(null);
        });
        if (entry?.blob instanceof Blob && entry.blob.size > 0) {
          return entry.blob;
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }

  public async listVaultRecords(): Promise<PersistentVaultRecord[]> {
    try {
      const db = await this.initDB();
      const [records, tombstones] = await Promise.all([
        new Promise<PersistentVaultRecord[]>((resolve) => {
          const tx = db.transaction('vault_records', 'readonly');
          const req = tx.objectStore('vault_records').getAll();
          req.onsuccess = () => resolve((req.result as PersistentVaultRecord[]) || []);
          req.onerror = () => resolve([]);
        }),
        this.listVaultTombstones(),
      ]);

      return records
        .filter((r) => r && r.id && !tombstones.has(r.id))
        .sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
          return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        });
    } catch {
      return [];
    }
  }

  public async markVaultDeleted(id: string): Promise<void> {
    if (!id) return;
    const cachedUrl = this.objectUrlCache.get(id);
    if (cachedUrl) {
      URL.revokeObjectURL(cachedUrl);
      this.objectUrlCache.delete(id);
    }

    try {
      const db = await this.initDB();
      const target = await this.getVaultRecord(id);
      const allRecords = await this.listVaultRecords();
      const blobKey = target?.blobHash || target?.sha256 || id;
      const stillReferenced =
        Boolean(blobKey) &&
        allRecords.some((r) => r.id !== id && (r.blobHash === blobKey || r.sha256 === blobKey));

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['vault_records', 'vault_blobs', 'vault_tombstones'], 'readwrite');
        tx.objectStore('vault_records').delete(id);
        tx.objectStore('vault_tombstones').put({ id, deletedAt: new Date().toISOString() });
        if (!stillReferenced && blobKey) {
          tx.objectStore('vault_blobs').delete(blobKey);
        }
        tx.objectStore('vault_blobs').delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * Resolves any `/api/files/:id` URL using:
   * 1) In-memory ObjectURL cache -> 2) IndexedDB binary blob -> 3) Live server fetch (and caches blob into IndexedDB) -> 4) Firebase cloudUrl
   */
  public async resolvePersistentMediaUrl(
    rawUrl: string,
    opts?: { fetcher?: (input: string) => Promise<Response> }
  ): Promise<string> {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    const id = extractUploadIdFromUrl(trimmed);
    if (!id) return trimmed;

    const existingObjUrl = this.objectUrlCache.get(id);
    if (existingObjUrl) return existingObjUrl;

    const pendingKey = `${id}:${opts?.fetcher ? 'auth' : 'pub'}`;
    const existingFlight = this.inFlightResolves.get(pendingKey);
    if (existingFlight) return existingFlight;

    const task = (async (): Promise<string> => {
      try {
        // 1. Check IndexedDB binary blob first when offline or if cached locally
        const localBlob = await this.getVaultBlob(id);
        const record = await this.getVaultRecord(id);

        if (localBlob) {
          const objUrl = URL.createObjectURL(localBlob);
          this.objectUrlCache.set(id, objUrl);
          return objUrl;
        }

        // 2. Try live server URL (and cache the binary locally in IndexedDB)
        const doFetch = opts?.fetcher || ((u: string) => fetch(u, { credentials: 'same-origin' }));
        try {
          const res = await doFetch(trimmed);
          if (res.ok) {
            const fetchedBlob = await res.blob();
            if (fetchedBlob.size > 0) {
              await this.saveVaultBlobForUrl(id, fetchedBlob, record?.sha256);
              const cachedAfterSave = this.objectUrlCache.get(id);
              if (cachedAfterSave) return cachedAfterSave;
              const objUrl = URL.createObjectURL(fetchedBlob);
              this.objectUrlCache.set(id, objUrl);
              return objUrl;
            }
          }
        } catch {
          // Network or container 404 — fall through to cloudUrl fallback
        }

        // 3. Fallback to persisted Firebase/Vercel cloudUrl if available
        if (record?.cloudUrl && /^https:\/\//i.test(record.cloudUrl)) {
          return record.cloudUrl;
        }

        return '';
      } finally {
        this.inFlightResolves.delete(pendingKey);
      }
    })();

    this.inFlightResolves.set(pendingKey, task);
    return task;
  }

  // ==================== FORM DRAFTS (RETENTION WITHOUT STRIPPING BINARIES) ====================

  public async saveFormDraft(key: string, data: Record<string, unknown>, step?: number): Promise<void> {
    await this.requestPersistentGrant();
    const clonedData = JSON.parse(JSON.stringify(data));
    const item: StoredFormDraft = {
      key,
      updatedAt: new Date().toISOString(),
      data: clonedData,
      step,
    };

    try {
      const db = await this.initDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('forms', 'readwrite');
        const store = tx.objectStore('forms');
        const req = store.put(item);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // Fallback to compact localStorage mirror only when IndexedDB fails
      try {
        const compact = JSON.parse(JSON.stringify(clonedData));
        if (compact && typeof compact === 'object') {
          if (Array.isArray(compact.documents)) {
            compact.documents = compact.documents.map((doc: any) => ({
              ...doc,
              dataUrl:
                typeof doc.dataUrl === 'string' && doc.dataUrl.length > 200000
                  ? doc.dataUrl.slice(0, 64)
                  : doc.dataUrl,
            }));
          }
          if (typeof compact.passportPhoto === 'string' && compact.passportPhoto.length > 200000) {
            compact.passportPhoto = '';
          }
        }
        window.localStorage.setItem(
          `danmaje_draft_${key}`,
          JSON.stringify({ ...item, data: compact })
        );
      } catch {
        // Ignore quota limits
      }
    }
  }

  public async loadFormDraft(key: string): Promise<StoredFormDraft | null> {
    try {
      const db = await this.initDB();
      const res = await new Promise<StoredFormDraft | null>((resolve, reject) => {
        const tx = db.transaction('forms', 'readonly');
        const store = tx.objectStore('forms');
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      if (res) return res;
    } catch {
      // Fallback
    }

    try {
      const raw = window.localStorage.getItem(`danmaje_draft_${key}`);
      if (raw) {
        return JSON.parse(raw) as StoredFormDraft;
      }
    } catch {
      // Ignore
    }

    return null;
  }

  public async removeFormDraft(key: string): Promise<void> {
    try {
      const db = await this.initDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('forms', 'readwrite');
        const store = tx.objectStore('forms');
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // Fallback
    }

    try {
      window.localStorage.removeItem(`danmaje_draft_${key}`);
    } catch {
      // Ignore
    }
  }

  // ==================== GENERIC CACHE ====================

  public async setCacheItem(key: string, data: unknown, ttlMs = 30 * 24 * 60 * 60 * 1000): Promise<void> {
    const item = {
      key,
      expiry: Date.now() + ttlMs,
      data,
    };

    try {
      const db = await this.initDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('cache', 'readwrite');
        const store = tx.objectStore('cache');
        const req = store.put(item);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      try {
        window.localStorage.setItem(`danmaje_cache_${key}`, JSON.stringify(item));
      } catch {
        // Ignore
      }
    }
  }

  public async getCacheItem<T>(key: string): Promise<T | null> {
    try {
      const db = await this.initDB();
      const res = await new Promise<{ key: string; expiry: number; data: T } | null>((resolve, reject) => {
        const tx = db.transaction('cache', 'readonly');
        const store = tx.objectStore('cache');
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });

      if (res) {
        if (Date.now() > res.expiry) {
          await this.removeCacheItem(key);
          return null;
        }
        return res.data;
      }
    } catch {
      // Fallback
    }

    try {
      const raw = window.localStorage.getItem(`danmaje_cache_${key}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.expiry && Date.now() <= parsed.expiry) {
          return parsed.data as T;
        }
        window.localStorage.removeItem(`danmaje_cache_${key}`);
      }
    } catch {
      // Ignore
    }

    return null;
  }

  public async removeCacheItem(key: string): Promise<void> {
    try {
      const db = await this.initDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('cache', 'readwrite');
        const store = tx.objectStore('cache');
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // Fallback
    }

    try {
      window.localStorage.removeItem(`danmaje_cache_${key}`);
    } catch {
      // Ignore
    }
  }

  // ==================== EXPORT / BACKUP & RECOVERY ====================

  public async exportBackupJson(): Promise<string> {
    const backup: {
      version: number;
      forms: Record<string, unknown>;
      cache: Record<string, unknown>;
      vaultRecords: PersistentVaultRecord[];
      timestamp: string;
    } = {
      version: 4,
      forms: {},
      cache: {},
      vaultRecords: [],
      timestamp: new Date().toISOString(),
    };

    try {
      const db = await this.initDB();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(['forms', 'cache', 'vault_records'], 'readonly');

        const formsReq = tx.objectStore('forms').getAll();
        formsReq.onsuccess = () => {
          for (const item of formsReq.result || []) {
            backup.forms[item.key] = item;
          }
        };

        const cacheReq = tx.objectStore('cache').getAll();
        cacheReq.onsuccess = () => {
          for (const item of cacheReq.result || []) {
            backup.cache[item.key] = item;
          }
        };

        const vaultReq = tx.objectStore('vault_records').getAll();
        vaultReq.onsuccess = () => {
          backup.vaultRecords = (vaultReq.result as PersistentVaultRecord[]) || [];
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore
    }

    return JSON.stringify(backup, null, 2);
  }

  public async importBackupJson(rawJson: string): Promise<{ restoredKeys: string[] }> {
    const parsed = JSON.parse(rawJson) as {
      forms?: Record<string, StoredFormDraft>;
      cache?: Record<string, { key: string; expiry: number; data: unknown }>;
      vaultRecords?: PersistentVaultRecord[];
    };
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid persistent backup JSON format.');
    }

    const restoredKeys: string[] = [];
    const db = await this.initDB();

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['forms', 'cache', 'vault_records'], 'readwrite');

      if (parsed.forms && typeof parsed.forms === 'object') {
        const store = tx.objectStore('forms');
        for (const item of Object.values(parsed.forms)) {
          if (item && item.key) store.put(item);
        }
        restoredKeys.push('forms');
      }

      if (parsed.cache && typeof parsed.cache === 'object') {
        const store = tx.objectStore('cache');
        for (const item of Object.values(parsed.cache)) {
          if (item && item.key) store.put(item);
        }
        restoredKeys.push('cache');
      }

      if (Array.isArray(parsed.vaultRecords)) {
        const store = tx.objectStore('vault_records');
        for (const rec of parsed.vaultRecords) {
          if (rec && rec.id) store.put(rec);
        }
        restoredKeys.push('vaultRecords');
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to restore backup into IndexedDB'));
    });

    return { restoredKeys };
  }
}

export const persistentStorage = new PersistentStorageEngine();
