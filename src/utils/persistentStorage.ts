/**
 * Enterprise Client-Side Persistent Storage Engine (IndexedDB + Quota Manager + Offline Queue)
 * Chief Software Engineer Architecture
 */

export interface StoredFormDraft {
  key: string;
  updatedAt: string;
  data: Record<string, unknown>;
  step?: number;
}

class PersistentStorageEngine {
  private dbName = 'DanmajePortalDB';
  private dbVersion = 1;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor() {
    this.initDB();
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
        reject(request.error || new Error('Failed to open IndexedDB'));
      };

      request.onsuccess = () => {
        resolve(request.result);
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
      };
    });

    return this.dbPromise;
  }

  public async getStorageEstimate(): Promise<{ usage: number; quota: number; percentUsed: number }> {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        const usage = estimate.usage || 0;
        const quota = estimate.quota || 1024 * 1024 * 1024; // Default 1GB
        const percentUsed = Math.round((usage / quota) * 1000) / 10;
        return { usage, quota, percentUsed };
      }
    } catch {
      // Fallback
    }
    return { usage: 0, quota: 50 * 1024 * 1024, percentUsed: 0 };
  }

  public async saveFormDraft(key: string, data: Record<string, unknown>, step?: number): Promise<void> {
    const sanitizedData = JSON.parse(JSON.stringify(data));
    if (sanitizedData && typeof sanitizedData === 'object') {
      if (Array.isArray(sanitizedData.documents)) {
        sanitizedData.documents = sanitizedData.documents.map((doc: any) => ({
          ...doc,
          dataUrl: doc.dataUrl?.startsWith('/api/files/') ? doc.dataUrl : (doc.dataUrl?.length > 200 ? '[Stored in Server Vault]' : doc.dataUrl),
        }));
      }
      if (typeof sanitizedData.passportPhoto === 'string' && sanitizedData.passportPhoto.length > 500) {
        sanitizedData.passportPhoto = sanitizedData.passportPhoto.startsWith('/api/files/') ? sanitizedData.passportPhoto : '[Stored in Server Vault]';
      }
    }

    const item: StoredFormDraft = {
      key,
      updatedAt: new Date().toISOString(),
      data: sanitizedData,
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
      try {
        window.localStorage.setItem(`danmaje_draft_${key}`, JSON.stringify(item));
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

  public async setCacheItem(key: string, data: unknown, ttlMs = 24 * 60 * 60 * 1000): Promise<void> {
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

  public async exportBackupJson(): Promise<string> {
    const backup: { forms: Record<string, unknown>; cache: Record<string, unknown>; timestamp: string } = {
      forms: {},
      cache: {},
      timestamp: new Date().toISOString(),
    };

    try {
      const db = await this.initDB();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(['forms', 'cache'], 'readonly');
        
        const formsStore = tx.objectStore('forms');
        const formsReq = formsStore.getAll();
        formsReq.onsuccess = () => {
          for (const item of formsReq.result || []) {
            backup.forms[item.key] = item;
          }
        };

        const cacheStore = tx.objectStore('cache');
        const cacheReq = cacheStore.getAll();
        cacheReq.onsuccess = () => {
          for (const item of cacheReq.result || []) {
            backup.cache[item.key] = item;
          }
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('danmaje_')) {
          try {
            backup.cache[k] = JSON.parse(localStorage.getItem(k) || '');
          } catch {
            // ignore
          }
        }
      }
    }

    return JSON.stringify(backup, null, 2);
  }
}

export const persistentStorage = new PersistentStorageEngine();
