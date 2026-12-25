import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { storageBackend } from './storageBackend.ts';
import {
  deleteBackupFromSupabase,
  getBackupFromSupabase,
  isSupabaseDbReady,
  listBackupsFromSupabase,
  saveBackupToSupabase,
} from './supabaseDb.ts';

export interface BackupMetadata {
  id: string;
  createdAt: string;
  dateKey: string;
  trigger: 'manual' | 'scheduled' | 'pre-restore';
  createdBy: string;
  sizeBytes: number;
  sha256: string;
  recordCounts: {
    projects: number;
    legislative: number;
    programs: number;
    news: number;
    gallery: number;
    contacts: number;
    applications: number;
    petitions: number;
  };
}

export interface StoredBackupSnapshot extends BackupMetadata {
  data: Record<string, unknown>;
}

function getBackupsDir(): string {
  return storageBackend.getBackupsDir();
}

const MAX_BACKUPS_RETAINED = 14;

function computeChecksum(data: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function getRecordCounts(data: Record<string, unknown>): BackupMetadata['recordCounts'] {
  const len = (key: string) => (Array.isArray(data[key]) ? data[key].length : 0);
  return {
    projects: len('projects'),
    legislative: len('legislative'),
    programs: len('programs'),
    news: len('news'),
    gallery: len('gallery'),
    contacts: len('contacts'),
    applications: len('applications'),
    petitions: len('petitions'),
  };
}

function buildSnapshot(
  storeSnapshot: Record<string, unknown>,
  trigger: BackupMetadata['trigger'],
  createdBy: string
): { full: StoredBackupSnapshot; finalSerialized: string; meta: BackupMetadata } {
  const cloned = JSON.parse(JSON.stringify(storeSnapshot)) as Record<string, unknown>;
  const now = new Date();
  const id = `bkp_${now.getTime().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const sha256 = computeChecksum(cloned);

  const full: StoredBackupSnapshot = {
    id,
    createdAt: now.toISOString(),
    dateKey: now.toISOString().slice(0, 10),
    trigger,
    createdBy: createdBy.slice(0, 120),
    sizeBytes: 0,
    sha256,
    recordCounts: getRecordCounts(cloned),
    data: cloned,
  };

  const serialized = JSON.stringify(full, null, 2);
  full.sizeBytes = Buffer.byteLength(serialized, 'utf-8');
  const finalSerialized = JSON.stringify(full, null, 2);

  const { data: _omitted, ...meta } = full;
  return { full, finalSerialized, meta };
}

const IS_VERCEL_RUNTIME = Boolean(process.env.VERCEL);

export function createBackupSnapshot(
  storeSnapshot: Record<string, unknown>,
  trigger: BackupMetadata['trigger'],
  createdBy: string
): BackupMetadata {
  const { full, finalSerialized, meta } = buildSnapshot(storeSnapshot, trigger, createdBy);

  if (!(IS_VERCEL_RUNTIME && isSupabaseDbReady())) {
    const dir = getBackupsDir();
    storageBackend.writeLocalAtomic(path.join(dir, `${full.id}.json`), finalSerialized, 0o600);
    if (storageBackend.isRemoteEnabled()) {
      void storageBackend.enqueueRemotePut(`backups/${full.id}.json`, finalSerialized, 'application/json');
    }
    pruneOldBackups();
  }
  if (isSupabaseDbReady()) {
    void saveBackupToSupabase(full).catch((err) => {
      console.warn('Supabase portal_backups sync warning:', err instanceof Error ? err.message : err);
    });
  }

  return meta;
}

export async function createBackupSnapshotAsync(
  storeSnapshot: Record<string, unknown>,
  trigger: BackupMetadata['trigger'],
  createdBy: string
): Promise<BackupMetadata> {
  const { full, finalSerialized, meta } = buildSnapshot(storeSnapshot, trigger, createdBy);

  if (!(IS_VERCEL_RUNTIME && isSupabaseDbReady())) {
    const dir = getBackupsDir();
    storageBackend.writeLocalAtomic(path.join(dir, `${full.id}.json`), finalSerialized, 0o600);
    if (storageBackend.isRemoteEnabled()) {
      void storageBackend.enqueueRemotePut(`backups/${full.id}.json`, finalSerialized, 'application/json');
    }
    pruneOldBackups();
  }
  if (isSupabaseDbReady()) {
    await saveBackupToSupabase(full);
  }

  return meta;
}

function pruneOldBackups(): void {
  try {
    const dir = getBackupsDir();
    if (!fs.existsSync(dir)) return;
    const files = fs
      .readdirSync(dir)
      .filter((f) => /^bkp_[a-zA-Z0-9_-]+\.json$/.test(f));

    if (files.length <= MAX_BACKUPS_RETAINED) return;

    const withStats = files
      .map((f) => {
        const p = path.join(dir, f);
        return { file: f, path: p, mtime: fs.statSync(p).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (const stale of withStats.slice(MAX_BACKUPS_RETAINED)) {
      fs.unlinkSync(stale.path);
    }
  } catch {
    // Non-fatal cleanup error
  }
}

export function listBackups(): BackupMetadata[] {
  try {
    const dir = getBackupsDir();
    if (!fs.existsSync(dir)) return [];
    const files = fs
      .readdirSync(dir)
      .filter((f) => /^bkp_[a-zA-Z0-9_-]+\.json$/.test(f));

    const results: BackupMetadata[] = [];
    for (const f of files) {
      try {
        const raw = fs.readFileSync(path.join(dir, f), 'utf-8');
        const parsed = JSON.parse(raw) as StoredBackupSnapshot;
        if (parsed && parsed.id && parsed.sha256) {
          const { data: _omitted, ...meta } = parsed;
          results.push(meta);
        }
      } catch {
        // Skip unreadable snapshot
      }
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

export async function listBackupsAsync(): Promise<BackupMetadata[]> {
  if (IS_VERCEL_RUNTIME && isSupabaseDbReady()) {
    try {
      const remote = await listBackupsFromSupabase();
      return remote
        .map((r) => ({
          ...r,
          recordCounts: {
            projects: Number(r.recordCounts.projects || 0),
            legislative: Number(r.recordCounts.legislative || 0),
            programs: Number(r.recordCounts.programs || 0),
            news: Number(r.recordCounts.news || 0),
            gallery: Number(r.recordCounts.gallery || 0),
            contacts: Number(r.recordCounts.contacts || 0),
            applications: Number(r.recordCounts.applications || 0),
            petitions: Number(r.recordCounts.petitions || 0),
          },
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  }
  const local = listBackups();
  if (!isSupabaseDbReady()) return local;
  try {
    const remote = await listBackupsFromSupabase();
    const map = new Map<string, BackupMetadata>();
    for (const item of local) map.set(item.id, item);
    for (const r of remote) {
      map.set(r.id, {
        ...r,
        recordCounts: {
          projects: Number(r.recordCounts.projects || 0),
          legislative: Number(r.recordCounts.legislative || 0),
          programs: Number(r.recordCounts.programs || 0),
          news: Number(r.recordCounts.news || 0),
          gallery: Number(r.recordCounts.gallery || 0),
          contacts: Number(r.recordCounts.contacts || 0),
          applications: Number(r.recordCounts.applications || 0),
          petitions: Number(r.recordCounts.petitions || 0),
        },
      });
    }
    return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return local;
  }
}

export function getVerifiedBackupById(id: string): {
  ok: boolean;
  error?: string;
  snapshot?: StoredBackupSnapshot;
} {
  if (!/^bkp_[a-zA-Z0-9_-]{6,64}$/.test(id)) {
    return { ok: false, error: 'Invalid backup identifier format.' };
  }
  const filePath = path.join(getBackupsDir(), `${id}.json`);
  if (!fs.existsSync(filePath)) {
    return { ok: false, error: 'Backup snapshot not found.' };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as StoredBackupSnapshot;
    if (!parsed || !parsed.data || typeof parsed.sha256 !== 'string') {
      return { ok: false, error: 'Backup file structure is invalid.' };
    }
    const recomputed = computeChecksum(parsed.data);
    if (recomputed !== parsed.sha256) {
      return { ok: false, error: 'Backup integrity check failed (SHA-256 mismatch).' };
    }
    return { ok: true, snapshot: parsed };
  } catch {
    return { ok: false, error: 'Failed to read backup snapshot.' };
  }
}

export async function getVerifiedBackupByIdAsync(id: string): Promise<{
  ok: boolean;
  error?: string;
  snapshot?: StoredBackupSnapshot;
}> {
  if (!/^bkp_[a-zA-Z0-9_-]{6,64}$/.test(id)) {
    return { ok: false, error: 'Invalid backup identifier format.' };
  }
  const localCheck = getVerifiedBackupById(id);
  if (localCheck.ok) return localCheck;
  if (!isSupabaseDbReady()) return localCheck;

  try {
    const remote = await getBackupFromSupabase(id);
    if (!remote || !remote.data || typeof remote.sha256 !== 'string') {
      return { ok: false, error: 'Backup snapshot not found.' };
    }
    const recomputed = computeChecksum(remote.data);
    if (recomputed !== remote.sha256) {
      return { ok: false, error: 'Backup integrity check failed (SHA-256 mismatch).' };
    }
    const snapshot: StoredBackupSnapshot = {
      ...remote,
      recordCounts: {
        projects: Number(remote.recordCounts.projects || 0),
        legislative: Number(remote.recordCounts.legislative || 0),
        programs: Number(remote.recordCounts.programs || 0),
        news: Number(remote.recordCounts.news || 0),
        gallery: Number(remote.recordCounts.gallery || 0),
        contacts: Number(remote.recordCounts.contacts || 0),
        applications: Number(remote.recordCounts.applications || 0),
        petitions: Number(remote.recordCounts.petitions || 0),
      },
    };
    return { ok: true, snapshot };
  } catch {
    return localCheck;
  }
}

export function deleteBackupById(id: string): boolean {
  if (!/^bkp_[a-zA-Z0-9_-]{6,64}$/.test(id)) return false;
  const filePath = path.join(getBackupsDir(), `${id}.json`);
  const existedLocally = fs.existsSync(filePath);
  if (existedLocally) {
    fs.unlinkSync(filePath);
  }
  if (storageBackend.isRemoteEnabled()) {
    void storageBackend.deleteObjectRemote(`backups/${id}.json`);
  }
  if (isSupabaseDbReady()) {
    void deleteBackupFromSupabase(id);
  }
  return existedLocally;
}

export async function deleteBackupByIdAsync(id: string): Promise<boolean> {
  if (!/^bkp_[a-zA-Z0-9_-]{6,64}$/.test(id)) return false;
  const filePath = path.join(getBackupsDir(), `${id}.json`);
  let existed = fs.existsSync(filePath);
  if (existed) {
    fs.unlinkSync(filePath);
  }
  if (storageBackend.isRemoteEnabled()) {
    void storageBackend.deleteObjectRemote(`backups/${id}.json`);
  }
  if (isSupabaseDbReady()) {
    const existingRemote = await getBackupFromSupabase(id).catch(() => null);
    if (existingRemote) {
      existed = true;
    }
    await deleteBackupFromSupabase(id);
  }
  return existed;
}

export function ensureDailyBackup(getStoreFn: () => Record<string, unknown>): void {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const existing = listBackups();
    if (!existing.some((b) => b.dateKey === today)) {
      createBackupSnapshot(getStoreFn(), 'scheduled', 'Automated Daily Scheduler');
    }
  } catch {
    // Non-fatal in read-only runtimes
  }
}

