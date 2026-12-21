import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { VaultUploadMime } from './validation.ts';
import { isTrustedCloudMediaUrl, sanitizeFileName, verifyMagicBytes } from './validation.ts';
import { electionStore } from './election.ts';
import { storageBackend, type StorageBackendHealth } from './storageBackend.ts';

export type AssetKind = 'image' | 'video' | 'audio' | 'document' | 'archive';

export interface StoredUploadMetadata {
  id: string;
  originalName: string;
  mimeType: string;
  assetKind: AssetKind;
  sizeBytes: number;
  sha256: string;
  blobHash?: string;
  visibility: 'public' | 'private';
  category: string;
  folder: string;
  tags?: string[];
  notes?: string;
  pinned?: boolean;
  uploadedBy?: string;
  ownerAgentId?: string;
  cloudUrl?: string;
  cloudPath?: string;
  createdAt: string;
  updatedAt?: string;
  dataBase64?: string;
}

export interface StorageVolumeTelemetry {
  count: number;
  totalBytes: number;
  logicalBytes: number;
  physicalBytes: number;
  dedupSavedBytes: number;
  dedupRatioPercent: number;
  totalDiskBytes: number | null;
  freeDiskBytes: number | null;
  usedDiskBytes: number;
  storageEngine: string;
  storageMode: StorageBackendHealth['mode'];
  isDurable: boolean;
  deploymentTarget: StorageBackendHealth['deploymentTarget'];
  persistenceWarning: string | null;
  byKind: Record<AssetKind, { count: number; bytes: number }>;
}

interface ChunkedUploadSession {
  uploadId: string;
  targetUploadId?: string;
  fileName: string;
  mimeType: VaultUploadMime;
  totalBytes: number;
  receivedBytes: number;
  parts: number[];
  visibility: 'public' | 'private';
  category: string;
  folder: string;
  tags: string[];
  notes: string;
  uploadedBy: string;
  cloudUrl?: string;
  cloudPath?: string;
  createdAt: number;
}

function getUploadsDir(): string {
  return storageBackend.getUploadsDir();
}

function getBlobsDir(): string {
  return storageBackend.getBlobsDir();
}

function getStagingDir(): string {
  return storageBackend.getStagingDir();
}

function getIndexPath(): string {
  return path.join(getUploadsDir(), 'index.json');
}

function getSeedMarkerPath(): string {
  return path.join(getUploadsDir(), '.vault_seed_v1.done');
}

export function inferAssetKind(mimeType: string): AssetKind {
  const lower = (mimeType || '').toLowerCase();
  if (lower.startsWith('image/')) return 'image';
  if (lower.startsWith('video/')) return 'video';
  if (lower.startsWith('audio/')) return 'audio';
  if (lower === 'application/zip' || lower.includes('zip')) return 'archive';
  return 'document';
}

function inferDefaultFolder(category: string, explicitFolder?: string): string {
  if (explicitFolder && explicitFolder.trim()) return explicitFolder.trim().slice(0, 64);
  const c = (category || '').toLowerCase();
  if (c.includes('project')) return 'Projects';
  if (c.includes('news') || c.includes('national')) return 'News & Press';
  if (c.includes('gallery') || c.includes('video')) return 'Gallery & Videos';
  if (c.includes('legislat') || c.includes('bill') || c.includes('gazette')) return 'Legislative Docs';
  if (c.includes('empower') || c.includes('program')) return 'Empowerment';
  if (c.includes('ec8a') || c.includes('agent') || c.includes('passport')) return 'Election & Agents';
  if (c.includes('citizen') || c.includes('application')) return 'Citizen Dossiers';
  return 'General Archive';
}

function normalizeRecord(item: Partial<StoredUploadMetadata>): StoredUploadMetadata {
  const mime = item.mimeType || 'application/octet-stream';
  const cat = (item.category || 'general').slice(0, 64);
  const safeCloudUrl = item.cloudUrl && isTrustedCloudMediaUrl(item.cloudUrl) ? item.cloudUrl.trim() : undefined;
  return {
    id: String(item.id || ''),
    originalName: String(item.originalName || 'file'),
    mimeType: mime,
    assetKind: item.assetKind || inferAssetKind(mime),
    sizeBytes: Number(item.sizeBytes || 0),
    sha256: String(item.sha256 || ''),
    ...(item.blobHash ? { blobHash: item.blobHash } : {}),
    visibility: item.visibility === 'public' ? 'public' : 'private',
    category: cat,
    folder: item.folder || inferDefaultFolder(cat),
    ...(Array.isArray(item.tags) && item.tags.length > 0 ? { tags: item.tags } : {}),
    ...(item.notes ? { notes: item.notes } : {}),
    ...(item.pinned ? { pinned: true } : {}),
    ...(item.uploadedBy ? { uploadedBy: item.uploadedBy } : {}),
    ...(item.ownerAgentId ? { ownerAgentId: item.ownerAgentId } : {}),
    ...(safeCloudUrl ? { cloudUrl: safeCloudUrl } : {}),
    ...(item.cloudPath ? { cloudPath: String(item.cloudPath).slice(0, 300) } : {}),
    createdAt: String(item.createdAt || new Date().toISOString()),
    ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
    ...(typeof item.dataBase64 === 'string' && item.dataBase64.includes(';base64,')
      ? { dataBase64: item.dataBase64 }
      : {}),
  };
}

function stripInlinePayload(meta: StoredUploadMetadata): StoredUploadMetadata {
  const { dataBase64: _omit, ...clean } = meta;
  return clean;
}

function readIndex(): Record<string, StoredUploadMetadata> {
  const indexPath = getIndexPath();
  let index: Record<string, StoredUploadMetadata> = {};
  try {
    if (fs.existsSync(indexPath)) {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        index = parsed as Record<string, StoredUploadMetadata>;
      }
    } else {
      const bundledIndex = path.join(process.cwd(), 'data', 'uploads', 'index.json');
      if (bundledIndex !== indexPath && fs.existsSync(bundledIndex)) {
        const parsed = JSON.parse(fs.readFileSync(bundledIndex, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          index = parsed as Record<string, StoredUploadMetadata>;
        }
      }
    }
  } catch {
    // Fallback to empty index
  }

  try {
    const storeUploads = electionStore?.state?.storedUploads;
    if (storeUploads && typeof storeUploads === 'object') {
      for (const [id, meta] of Object.entries(storeUploads)) {
        if (meta && typeof meta === 'object' && !index[id]) {
          index[id] = meta as StoredUploadMetadata;
        }
      }
    }
  } catch {
    // Ignore
  }

  return index;
}

function writeIndexSync(index: Record<string, StoredUploadMetadata>): string {
  const indexPath = getIndexPath();
  const serialized = JSON.stringify(index, null, 2);
  storageBackend.writeStateFile(indexPath, 'uploads-index.json', serialized);

  try {
    if (electionStore && electionStore.state) {
      electionStore.state.storedUploads = index;
      electionStore.saveState();
    }
  } catch {
    // Ignore
  }
  return serialized;
}

async function writeIndexAndSync(index: Record<string, StoredUploadMetadata>): Promise<void> {
  const serialized = writeIndexSync(index);
  if (storageBackend.isRemoteEnabled()) {
    await storageBackend.putObjectStrict('state/uploads-index.json', Buffer.from(serialized, 'utf-8'), 'application/json');
  }
  await storageBackend.flushPendingWrites();
}

function safeConfinedPath(baseDir: string, fileName: string): string | null {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(baseDir, fileName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export function resolveUploadFilePath(meta: StoredUploadMetadata): string | null {
  const blobsDir = getBlobsDir();
  const uploadsDir = getUploadsDir();

  if (meta.blobHash && /^[a-f0-9]{64}$/.test(meta.blobHash)) {
    const casPath = safeConfinedPath(blobsDir, `${meta.blobHash}.bin`);
    if (casPath) {
      if (fs.existsSync(casPath)) {
        return casPath;
      }
      if (meta.dataBase64 && typeof meta.dataBase64 === 'string') {
        try {
          const parts = meta.dataBase64.split(';base64,');
          if (parts.length === 2) {
            const buf = Buffer.from(parts[1], 'base64');
            storageBackend.writeLocalAtomic(casPath, buf, 0o600);
            return casPath;
          }
        } catch {
          // Ignore auto-rehydration failure
        }
      }
    }
  }

  if (/^upl_[a-zA-Z0-9_-]{8,64}$/.test(meta.id)) {
    const legacyPath = safeConfinedPath(uploadsDir, `${meta.id}.bin`);
    if (legacyPath && fs.existsSync(legacyPath)) {
      return legacyPath;
    }
    const bundledBlob = meta.blobHash
      ? safeConfinedPath(path.join(process.cwd(), 'data', 'uploads', 'blobs'), `${meta.blobHash}.bin`)
      : null;
    if (bundledBlob && fs.existsSync(bundledBlob)) {
      return bundledBlob;
    }
  }
  return null;
}

export function getFreeDiskBytes(): number {
  if (storageBackend.isRemoteEnabled()) {
    return Number.MAX_SAFE_INTEGER;
  }
  try {
    const uploadsDir = getUploadsDir();
    fs.mkdirSync(uploadsDir, { recursive: true });
    const stats = fs.statfsSync(uploadsDir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return 10 * 1024 * 1024 * 1024;
  }
}

export async function saveValidatedUpload(params: {
  id?: string;
  buffer: Buffer;
  mimeType: string;
  originalName: string;
  visibility: 'public' | 'private';
  category: string;
  folder?: string;
  tags?: string[];
  notes?: string;
  pinned?: boolean;
  uploadedBy?: string;
  ownerAgentId?: string;
  cloudUrl?: string;
  cloudPath?: string;
  createdAt?: string;
}): Promise<StoredUploadMetadata & { url: string; deduplicated: boolean }> {
  const id =
    params.id && /^upl_[a-zA-Z0-9_-]{8,64}$/.test(params.id)
      ? params.id
      : `upl_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

  const blobsDir = getBlobsDir();
  fs.mkdirSync(getUploadsDir(), { recursive: true });
  fs.mkdirSync(blobsDir, { recursive: true });

  const blobPath = safeConfinedPath(blobsDir, `${sha256}.bin`);
  if (!blobPath) {
    throw new Error('Invalid storage blob target path.');
  }

  let deduplicated = fs.existsSync(blobPath);
  const remoteKey = `blobs/${sha256}.bin`;

  try {
    if (!deduplicated) {
      storageBackend.writeLocalAtomic(blobPath, params.buffer, 0o600);
    }

    if (storageBackend.isRemoteEnabled()) {
      const existsRemotely = await storageBackend.hasObjectRemote(remoteKey);
      if (existsRemotely) {
        deduplicated = true;
      } else {
        await storageBackend.putObjectStrict(remoteKey, params.buffer, params.mimeType);
      }
    }

    const index = readIndex();
    const existingRecord = index[id];
    const health = storageBackend.getHealth();
    const inlineFallback =
      !health.isDurable && params.buffer.length <= 1.5 * 1024 * 1024
        ? `data:${params.mimeType};base64,${params.buffer.toString('base64')}`
        : undefined;

    const meta = normalizeRecord({
      ...(existingRecord || {}),
      id,
      originalName: sanitizeFileName(params.originalName),
      mimeType: params.mimeType,
      assetKind: inferAssetKind(params.mimeType),
      sizeBytes: params.buffer.length,
      sha256,
      blobHash: sha256,
      visibility: params.visibility,
      category: params.category.slice(0, 64),
      folder: inferDefaultFolder(params.category, params.folder),
      tags: params.tags !== undefined ? params.tags : existingRecord?.tags,
      notes: params.notes !== undefined ? params.notes : existingRecord?.notes,
      pinned: params.pinned !== undefined ? params.pinned : existingRecord?.pinned,
      uploadedBy: params.uploadedBy || existingRecord?.uploadedBy,
      ownerAgentId: params.ownerAgentId ? params.ownerAgentId.slice(0, 128) : existingRecord?.ownerAgentId,
      cloudUrl: params.cloudUrl || existingRecord?.cloudUrl,
      cloudPath: params.cloudPath || existingRecord?.cloudPath,
      createdAt: params.createdAt || existingRecord?.createdAt || new Date().toISOString(),
      ...(existingRecord ? { updatedAt: new Date().toISOString() } : {}),
      ...(inlineFallback ? { dataBase64: inlineFallback } : {}),
    });

    index[id] = meta;
    await writeIndexAndSync(index);

    return {
      ...stripInlinePayload(meta),
      url: `/api/files/${id}`,
      deduplicated,
    };
  } catch (err) {
    throw new Error(
      err instanceof Error && err.message
        ? `Unable to persist validated media file to storage: ${err.message}`
        : 'Unable to persist validated media file to storage.'
    );
  }
}

// ==================== CHUNKED STREAMING UPLOAD ENGINE (VPS + MULTI-CONTAINER CLOUD) ====================

function sweepStaleUploadSessions(): void {
  try {
    const stagingDir = getStagingDir();
    if (!fs.existsSync(stagingDir)) return;
    const entries = fs.readdirSync(stagingDir);
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    for (const file of entries) {
      const fullPath = path.join(stagingDir, file);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs < cutoff) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // Ignore transient cleanup failure
      }
    }
  } catch {
    // Ignore
  }
}

function getSessionPaths(uploadId: string): { metaPath: string; partPath: string } | null {
  if (!/^ses_[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) {
    return null;
  }
  const stagingDir = getStagingDir();
  const metaPath = safeConfinedPath(stagingDir, `${uploadId}.json`);
  const partPath = safeConfinedPath(stagingDir, `${uploadId}.part`);
  if (!metaPath || !partPath) return null;
  return { metaPath, partPath };
}

async function loadChunkedSession(uploadId: string): Promise<{ session: ChunkedUploadSession; paths: { metaPath: string; partPath: string } } | null> {
  const paths = getSessionPaths(uploadId);
  if (!paths) return null;

  if (fs.existsSync(paths.metaPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(paths.metaPath, 'utf-8')) as ChunkedUploadSession;
      if (parsed && parsed.uploadId === uploadId) {
        return { session: parsed, paths };
      }
    } catch {
      // Check remote below
    }
  }

  if (storageBackend.isRemoteEnabled()) {
    try {
      const remoteBuf = await storageBackend.getObjectBufferRemote(`staging/${uploadId}/meta.json`);
      if (remoteBuf) {
        const parsed = JSON.parse(remoteBuf.toString('utf-8')) as ChunkedUploadSession;
        storageBackend.writeLocalAtomic(paths.metaPath, remoteBuf, 0o600);
        return { session: parsed, paths };
      }
    } catch {
      // Session missing
    }
  }

  return null;
}

export async function initChunkedUpload(params: {
  id?: string;
  fileName: string;
  mimeType: VaultUploadMime;
  totalBytes: number;
  visibility: 'public' | 'private';
  category: string;
  folder?: string;
  tags?: string[];
  notes?: string;
  uploadedBy: string;
  cloudUrl?: string;
  cloudPath?: string;
}): Promise<{ uploadId: string; chunkSizeBytes: number; freeDiskBytes: number }> {
  sweepStaleUploadSessions();
  fs.mkdirSync(getStagingDir(), { recursive: true });

  const freeDisk = getFreeDiskBytes();
  const safetyBuffer = 32 * 1024 * 1024;
  if (!storageBackend.isRemoteEnabled() && freeDisk > 0 && params.totalBytes + safetyBuffer > freeDisk) {
    throw new Error('Insufficient free storage disk space for this file.');
  }

  const uploadId = `ses_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const paths = getSessionPaths(uploadId);
  if (!paths) {
    throw new Error('Unable to initialize streaming upload session.');
  }

  const targetUploadId =
    params.id && /^upl_[a-zA-Z0-9_-]{8,64}$/.test(params.id) ? params.id : undefined;

  const session: ChunkedUploadSession = {
    uploadId,
    ...(targetUploadId ? { targetUploadId } : {}),
    fileName: sanitizeFileName(params.fileName),
    mimeType: params.mimeType,
    totalBytes: params.totalBytes,
    receivedBytes: 0,
    parts: [],
    visibility: params.visibility,
    category: params.category.slice(0, 64),
    folder: inferDefaultFolder(params.category, params.folder),
    tags: params.tags || [],
    notes: params.notes || '',
    uploadedBy: params.uploadedBy,
    ...(params.cloudUrl && isTrustedCloudMediaUrl(params.cloudUrl) ? { cloudUrl: params.cloudUrl.trim() } : {}),
    ...(params.cloudPath ? { cloudPath: params.cloudPath.slice(0, 300) } : {}),
    createdAt: Date.now(),
  };

  const sessionJson = JSON.stringify(session);
  if (storageBackend.isRemoteEnabled()) {
    await storageBackend.putObjectStrict(
      `staging/${uploadId}/meta.json`,
      Buffer.from(sessionJson, 'utf-8'),
      'application/json'
    );
  }
  storageBackend.writeLocalAtomic(paths.metaPath, sessionJson, 0o600);
  if (!storageBackend.isRemoteEnabled()) {
    fs.writeFileSync(paths.partPath, Buffer.alloc(0), { mode: 0o600 });
  }

  return {
    uploadId,
    chunkSizeBytes: 2 * 1024 * 1024, // 2 MB safe chunk size (works within Vercel 4.5 MB limit & Hostinger VPS)
    freeDiskBytes: freeDisk,
  };
}

export async function appendUploadChunk(
  uploadId: string,
  offset: number,
  chunkBuffer: Buffer
): Promise<{ receivedBytes: number; totalBytes: number }> {
  const loaded = await loadChunkedSession(uploadId);
  if (!loaded) {
    throw new Error('Upload session not found or expired.');
  }

  const { session, paths } = loaded;
  if (offset !== session.receivedBytes) {
    throw new Error(`Chunk offset mismatch: expected ${session.receivedBytes}, received ${offset}.`);
  }
  if (session.receivedBytes + chunkBuffer.length > session.totalBytes) {
    throw new Error('Uploaded chunks exceed declared file size.');
  }

  if (storageBackend.isRemoteEnabled()) {
    const partKey = `staging/${uploadId}/part_${String(offset).padStart(16, '0')}.bin`;
    await storageBackend.putObjectStrict(partKey, chunkBuffer, 'application/octet-stream');
    session.parts = Array.isArray(session.parts) ? [...session.parts, offset] : [offset];
    session.receivedBytes += chunkBuffer.length;
    const sessionJson = JSON.stringify(session);
    await storageBackend.putObjectStrict(
      `staging/${uploadId}/meta.json`,
      Buffer.from(sessionJson, 'utf-8'),
      'application/json'
    );
    storageBackend.writeLocalAtomic(paths.metaPath, sessionJson, 0o600);
    return {
      receivedBytes: session.receivedBytes,
      totalBytes: session.totalBytes,
    };
  }

  if (!fs.existsSync(paths.partPath)) {
    throw new Error('Upload staging file not found.');
  }

  const fd = fs.openSync(paths.partPath, 'a');
  try {
    fs.writeSync(fd, chunkBuffer, 0, chunkBuffer.length, null);
  } finally {
    fs.closeSync(fd);
  }

  session.receivedBytes += chunkBuffer.length;
  storageBackend.writeLocalAtomic(paths.metaPath, JSON.stringify(session), 0o600);

  return {
    receivedBytes: session.receivedBytes,
    totalBytes: session.totalBytes,
  };
}

function computeFileSha256Streaming(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function readHeaderSlice(filePath: string, length = 512): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const toRead = Math.min(length, stat.size);
    const buf = Buffer.alloc(toRead);
    if (toRead > 0) {
      fs.readSync(fd, buf, 0, toRead, 0);
    }
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

async function cleanupRemoteStaging(uploadId: string, parts: number[]): Promise<void> {
  if (!storageBackend.isRemoteEnabled()) return;
  await Promise.allSettled([
    storageBackend.deleteObjectRemote(`staging/${uploadId}/meta.json`),
    ...parts.map((offset) =>
      storageBackend.deleteObjectRemote(`staging/${uploadId}/part_${String(offset).padStart(16, '0')}.bin`)
    ),
  ]);
}

export async function completeChunkedUpload(
  uploadId: string
): Promise<StoredUploadMetadata & { url: string; deduplicated: boolean }> {
  const loaded = await loadChunkedSession(uploadId);
  if (!loaded) {
    throw new Error('Upload session not found or expired.');
  }

  const { session, paths } = loaded;
  if (session.receivedBytes !== session.totalBytes) {
    throw new Error(`Incomplete upload: received ${session.receivedBytes} of ${session.totalBytes} bytes.`);
  }

  if (storageBackend.isRemoteEnabled()) {
    const sortedOffsets = [...(session.parts || [])].sort((a, b) => a - b);
    const chunkBuffers: Buffer[] = [];
    for (const offset of sortedOffsets) {
      const partKey = `staging/${uploadId}/part_${String(offset).padStart(16, '0')}.bin`;
      const buf = await storageBackend.getObjectBufferRemote(partKey);
      if (!buf) {
        await abortChunkedUpload(uploadId);
        throw new Error(`Missing uploaded chunk at offset ${offset}. Please retry upload.`);
      }
      chunkBuffers.push(buf);
    }

    const fullBuffer = Buffer.concat(chunkBuffers);
    if (fullBuffer.length !== session.totalBytes) {
      await abortChunkedUpload(uploadId);
      throw new Error(`Incomplete assembled upload: expected ${session.totalBytes} bytes, got ${fullBuffer.length}.`);
    }
    if (!verifyMagicBytes(fullBuffer, session.mimeType)) {
      await abortChunkedUpload(uploadId);
      throw new Error('File signature does not match the declared media or document format.');
    }

    const saved = await saveValidatedUpload({
      id: session.targetUploadId,
      buffer: fullBuffer,
      mimeType: session.mimeType,
      originalName: session.fileName,
      visibility: session.visibility,
      category: session.category,
      folder: session.folder,
      tags: session.tags,
      notes: session.notes,
      uploadedBy: session.uploadedBy,
      cloudUrl: session.cloudUrl,
      cloudPath: session.cloudPath,
    });

    await cleanupRemoteStaging(uploadId, sortedOffsets);
    try {
      if (fs.existsSync(paths.metaPath)) fs.unlinkSync(paths.metaPath);
    } catch {
      // Ignore
    }
    return saved;
  }

  if (!fs.existsSync(paths.partPath)) {
    throw new Error('Upload staging file not found or expired.');
  }

  const actualStat = fs.statSync(paths.partPath);
  if (actualStat.size !== session.totalBytes) {
    throw new Error(`Incomplete upload: received ${actualStat.size} of ${session.totalBytes} bytes.`);
  }

  const headerSlice = readHeaderSlice(paths.partPath, 512);
  if (!verifyMagicBytes(headerSlice, session.mimeType)) {
    await abortChunkedUpload(uploadId);
    throw new Error('File signature does not match the declared media or document format.');
  }

  const sha256 = await computeFileSha256Streaming(paths.partPath);
  const blobsDir = getBlobsDir();
  fs.mkdirSync(blobsDir, { recursive: true });
  const blobPath = safeConfinedPath(blobsDir, `${sha256}.bin`);
  if (!blobPath) {
    await abortChunkedUpload(uploadId);
    throw new Error('Invalid destination blob path.');
  }

  let deduplicated = false;
  if (fs.existsSync(blobPath)) {
    deduplicated = true;
    try {
      fs.unlinkSync(paths.partPath);
    } catch {
      // Ignore cleanup
    }
  } else {
    fs.renameSync(paths.partPath, blobPath);
    fs.chmodSync(blobPath, 0o600);
  }

  try {
    fs.unlinkSync(paths.metaPath);
  } catch {
    // Ignore cleanup
  }

  const id =
    session.targetUploadId && /^upl_[a-zA-Z0-9_-]{8,64}$/.test(session.targetUploadId)
      ? session.targetUploadId
      : `upl_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const health = storageBackend.getHealth();
  const inlineFallback =
    !health.isDurable && actualStat.size <= 1.5 * 1024 * 1024
      ? `data:${session.mimeType};base64,${fs.readFileSync(blobPath).toString('base64')}`
      : undefined;

  const index = readIndex();
  const existingRecord = index[id];
  const meta = normalizeRecord({
    ...(existingRecord || {}),
    id,
    originalName: session.fileName,
    mimeType: session.mimeType,
    assetKind: inferAssetKind(session.mimeType),
    sizeBytes: actualStat.size,
    sha256,
    blobHash: sha256,
    visibility: session.visibility,
    category: session.category,
    folder: session.folder,
    tags: session.tags,
    notes: session.notes,
    uploadedBy: session.uploadedBy,
    cloudUrl: session.cloudUrl || existingRecord?.cloudUrl,
    cloudPath: session.cloudPath || existingRecord?.cloudPath,
    createdAt: existingRecord?.createdAt || new Date().toISOString(),
    ...(existingRecord ? { updatedAt: new Date().toISOString() } : {}),
    ...(inlineFallback ? { dataBase64: inlineFallback } : {}),
  });

  index[id] = meta;
  await writeIndexAndSync(index);

  return {
    ...stripInlinePayload(meta),
    url: `/api/files/${id}`,
    deduplicated,
  };
}

export async function abortChunkedUpload(uploadId: string): Promise<void> {
  const loaded = await loadChunkedSession(uploadId).catch(() => null);
  if (loaded?.session?.parts) {
    await cleanupRemoteStaging(uploadId, loaded.session.parts);
  } else if (storageBackend.isRemoteEnabled()) {
    await cleanupRemoteStaging(uploadId, []);
  }
  const paths = getSessionPaths(uploadId);
  if (!paths) return;
  try {
    if (fs.existsSync(paths.partPath)) fs.unlinkSync(paths.partPath);
  } catch {
    // Ignore
  }
  try {
    if (fs.existsSync(paths.metaPath)) fs.unlinkSync(paths.metaPath);
  } catch {
    // Ignore
  }
}

// ==================== METADATA QUERIES, DELIVERY, UPDATES & DELETION ====================

export function loadUploadMetadata(id: string): { meta: StoredUploadMetadata; filePath: string; fileSize: number } | null {
  if (!/^upl_[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    return null;
  }
  const index = readIndex();
  const rawMeta = index[id];
  if (!rawMeta) return null;

  const meta = normalizeRecord(rawMeta);
  const filePath = resolveUploadFilePath(meta);
  if (!filePath || !fs.existsSync(filePath)) return null;

  const stat = fs.statSync(filePath);
  return {
    meta: stripInlinePayload(meta),
    filePath,
    fileSize: stat.size,
  };
}

export async function resolveUploadDelivery(
  id: string
): Promise<
  | { source: 'local'; meta: StoredUploadMetadata; filePath: string; fileSize: number }
  | { source: 'remote'; meta: StoredUploadMetadata; remoteKey: string; fileSize: number }
  | { source: 'cloudUrl'; meta: StoredUploadMetadata; cloudUrl: string; fileSize: number }
  | null
> {
  if (!/^upl_[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    return null;
  }
  const index = readIndex();
  const rawMeta = index[id];
  if (!rawMeta) return null;

  const meta = normalizeRecord(rawMeta);
  const localPath = resolveUploadFilePath(meta);
  if (localPath && fs.existsSync(localPath)) {
    const stat = fs.statSync(localPath);
    return {
      source: 'local',
      meta: stripInlinePayload(meta),
      filePath: localPath,
      fileSize: stat.size,
    };
  }

  if (storageBackend.isRemoteEnabled() && meta.blobHash && /^[a-f0-9]{64}$/.test(meta.blobHash)) {
    return {
      source: 'remote',
      meta: stripInlinePayload(meta),
      remoteKey: `blobs/${meta.blobHash}.bin`,
      fileSize: meta.sizeBytes,
    };
  }

  if (meta.cloudUrl && isTrustedCloudMediaUrl(meta.cloudUrl)) {
    return {
      source: 'cloudUrl',
      meta: stripInlinePayload(meta),
      cloudUrl: meta.cloudUrl,
      fileSize: meta.sizeBytes,
    };
  }

  return null;
}

export async function loadStoredUpload(id: string): Promise<{
  meta: StoredUploadMetadata;
  buffer: Buffer;
} | null> {
  const delivery = await resolveUploadDelivery(id);
  if (!delivery) return null;
  if (delivery.source === 'local') {
    return {
      meta: delivery.meta,
      buffer: fs.readFileSync(delivery.filePath),
    };
  }
  if (delivery.source === 'cloudUrl') {
    return null;
  }
  const remoteBuf = await storageBackend.getObjectBufferRemote(delivery.remoteKey);
  if (!remoteBuf) return null;
  return {
    meta: delivery.meta,
    buffer: remoteBuf,
  };
}

export function listUploadStats(): StorageVolumeTelemetry {
  const index = readIndex();
  const items = Object.values(index)
    .filter((item) => item && item.id)
    .map((item) => normalizeRecord(item));

  const seenBlobs = new Set<string>();
  let logicalBytes = 0;
  let physicalBytes = 0;

  const byKind: Record<AssetKind, { count: number; bytes: number }> = {
    image: { count: 0, bytes: 0 },
    video: { count: 0, bytes: 0 },
    audio: { count: 0, bytes: 0 },
    document: { count: 0, bytes: 0 },
    archive: { count: 0, bytes: 0 },
  };

  for (const item of items) {
    const size = item.sizeBytes || 0;
    logicalBytes += size;
    byKind[item.assetKind].count += 1;
    byKind[item.assetKind].bytes += size;

    const blobKey = item.blobHash || item.id;
    if (!seenBlobs.has(blobKey)) {
      seenBlobs.add(blobKey);
      physicalBytes += size;
    }
  }

  const dedupSavedBytes = Math.max(0, logicalBytes - physicalBytes);
  const dedupRatioPercent = logicalBytes > 0 ? Math.round((dedupSavedBytes / logicalBytes) * 1000) / 10 : 0;
  const health = storageBackend.getHealth();

  let totalDiskBytes: number | null = null;
  let freeDiskBytes: number | null = null;
  let usedDiskBytes = physicalBytes;

  if (!storageBackend.isRemoteEnabled()) {
    try {
      const uploadsDir = getUploadsDir();
      fs.mkdirSync(uploadsDir, { recursive: true });
      const fsStats = fs.statfsSync(uploadsDir);
      const realTotal = Number(fsStats.blocks) * Number(fsStats.bsize);
      const realFree = Number(fsStats.bavail) * Number(fsStats.bsize);
      if (realTotal > 0) {
        totalDiskBytes = realTotal;
        freeDiskBytes = realFree;
        usedDiskBytes = Math.max(0, realTotal - realFree);
      }
    } catch {
      totalDiskBytes = null;
      freeDiskBytes = null;
    }
  }

  return {
    count: items.length,
    totalBytes: physicalBytes,
    logicalBytes,
    physicalBytes,
    dedupSavedBytes,
    dedupRatioPercent,
    totalDiskBytes,
    freeDiskBytes,
    usedDiskBytes,
    storageEngine: health.engineLabel,
    storageMode: health.mode,
    isDurable: health.isDurable,
    deploymentTarget: health.deploymentTarget,
    persistenceWarning: health.warning,
    byKind,
  };
}

export function listStoredUploads(): Array<StoredUploadMetadata & { url: string; blobAvailable: boolean }> {
  const index = readIndex();
  const remoteEnabled = storageBackend.isRemoteEnabled();
  return Object.values(index)
    .filter((item) => item && item.id)
    .map((item) => {
      const normalized = normalizeRecord(item);
      const hasLocal = Boolean(resolveUploadFilePath(normalized));
      const clean = stripInlinePayload(normalized);
      const hasTrustedCloud = Boolean(clean.cloudUrl && isTrustedCloudMediaUrl(clean.cloudUrl));
      return {
        ...clean,
        url: `/api/files/${clean.id}`,
        blobAvailable: hasLocal || (remoteEnabled && Boolean(clean.blobHash)) || hasTrustedCloud,
      };
    })
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
}

export async function registerCloudBackedUpload(params: {
  id?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  visibility: 'public' | 'private';
  category: string;
  folder?: string;
  tags?: string[];
  notes?: string;
  pinned?: boolean;
  uploadedBy: string;
  cloudUrl: string;
  cloudPath?: string;
}): Promise<StoredUploadMetadata & { url: string; blobAvailable: boolean }> {
  if (!isTrustedCloudMediaUrl(params.cloudUrl)) {
    throw new Error('Untrusted cloud storage URL.');
  }
  const id =
    params.id && /^upl_[a-zA-Z0-9_-]{8,64}$/.test(params.id)
      ? params.id
      : `upl_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const cleanSha = params.sha256.toLowerCase();
  const index = readIndex();
  const existing = index[id];
  const meta = normalizeRecord({
    ...(existing || {}),
    id,
    originalName: sanitizeFileName(params.fileName),
    mimeType: params.mimeType,
    assetKind: inferAssetKind(params.mimeType),
    sizeBytes: params.sizeBytes,
    sha256: cleanSha,
    blobHash: cleanSha,
    visibility: params.visibility,
    category: params.category.slice(0, 64),
    folder: inferDefaultFolder(params.category, params.folder),
    tags: params.tags !== undefined ? params.tags : existing?.tags,
    notes: params.notes !== undefined ? params.notes : existing?.notes,
    pinned: params.pinned !== undefined ? params.pinned : existing?.pinned,
    uploadedBy: params.uploadedBy || existing?.uploadedBy,
    cloudUrl: params.cloudUrl.trim(),
    cloudPath: params.cloudPath || existing?.cloudPath,
    createdAt: existing?.createdAt || new Date().toISOString(),
    ...(existing ? { updatedAt: new Date().toISOString() } : {}),
  });
  index[id] = meta;
  await writeIndexAndSync(index);
  return {
    ...stripInlinePayload(meta),
    url: `/api/files/${id}`,
    blobAvailable: true,
  };
}

export async function updateStoredUploadMeta(
  id: string,
  patch: {
    originalName?: string;
    visibility?: 'public' | 'private';
    folder?: string;
    category?: string;
    tags?: string[];
    notes?: string;
    pinned?: boolean;
    cloudUrl?: string;
    cloudPath?: string;
  }
): Promise<(StoredUploadMetadata & { url: string }) | null> {
  if (!/^upl_[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    return null;
  }
  const index = readIndex();
  const existing = index[id];
  if (!existing) return null;

  const updated = normalizeRecord({
    ...existing,
    ...(patch.originalName !== undefined ? { originalName: sanitizeFileName(patch.originalName) } : {}),
    ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
    ...(patch.folder !== undefined ? { folder: patch.folder.slice(0, 64) } : {}),
    ...(patch.category !== undefined ? { category: patch.category.slice(0, 64) } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
    ...(patch.cloudUrl !== undefined && (patch.cloudUrl === '' || isTrustedCloudMediaUrl(patch.cloudUrl))
      ? { cloudUrl: patch.cloudUrl || undefined }
      : {}),
    ...(patch.cloudPath !== undefined ? { cloudPath: patch.cloudPath } : {}),
    updatedAt: new Date().toISOString(),
  });

  index[id] = updated;
  await writeIndexAndSync(index);

  return {
    ...stripInlinePayload(updated),
    url: `/api/files/${updated.id}`,
  };
}

export async function deleteStoredUpload(
  id: string,
  options: { force?: boolean } = {}
): Promise<{ deleted: boolean; blockedByPin?: boolean; meta?: StoredUploadMetadata }> {
  if (!/^upl_[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    return { deleted: false };
  }
  const index = readIndex();
  const rawExisting = index[id];
  if (!rawExisting) {
    return { deleted: false };
  }
  const existing = normalizeRecord(rawExisting);

  if (existing.pinned && !options.force) {
    return { deleted: false, blockedByPin: true, meta: stripInlinePayload(existing) };
  }

  delete index[id];
  await writeIndexAndSync(index);

  if (existing.blobHash && /^[a-f0-9]{64}$/.test(existing.blobHash)) {
    const stillReferenced = Object.values(index).some((item) => item?.blobHash === existing.blobHash);
    if (!stillReferenced) {
      const casPath = safeConfinedPath(getBlobsDir(), `${existing.blobHash}.bin`);
      try {
        if (casPath && fs.existsSync(casPath)) {
          fs.unlinkSync(casPath);
        }
      } catch {
        // Ignore cleanup failure
      }
      if (storageBackend.isRemoteEnabled()) {
        await storageBackend.deleteObjectRemote(`blobs/${existing.blobHash}.bin`);
      }
    }
  }

  const legacyPath = safeConfinedPath(getUploadsDir(), `${id}.bin`);
  try {
    if (legacyPath && fs.existsSync(legacyPath)) {
      fs.unlinkSync(legacyPath);
    }
  } catch {
    // Ignore cleanup failure
  }

  return { deleted: true, meta: stripInlinePayload(existing) };
}

// ==================== STORAGE INTEGRITY REPAIR & REAL MEDIA SEEDER ====================

interface SeedAssetSpec {
  id: string;
  publicFile: string;
  originalName: string;
  mimeType: string;
  folder: string;
  category: string;
  tags: string[];
  notes: string;
}

const CONSTITUENCY_SEED_ASSETS: SeedAssetSpec[] = [
  {
    id: 'upl_seed_nass_chamber',
    publicFile: 'national_assembly_chamber_1792063300782.jpg',
    originalName: 'National_Assembly_Green_Chamber_Plenary.jpg',
    mimeType: 'image/jpeg',
    folder: 'News & Press',
    category: 'news',
    tags: ['national-assembly', 'green-chamber', 'plenary', 'official'],
    notes: 'Official House of Representatives Green Chamber legislative session photograph.',
  },
  {
    id: 'upl_seed_solar_water',
    publicFile: 'solar_water_project_1792063316637.jpg',
    originalName: 'Yabo_Shagari_Solar_Water_Borehole_Project.jpg',
    mimeType: 'image/jpeg',
    folder: 'Projects',
    category: 'projects',
    tags: ['projects', 'water', 'solar', 'yabo', 'shagari'],
    notes: 'Motorized solar water borehole infrastructure serving constituency communities.',
  },
  {
    id: 'upl_seed_science_lab',
    publicFile: 'science_lab_renovation_1792063333276.jpg',
    originalName: 'Constituency_Secondary_Science_Lab_Renovation.jpg',
    mimeType: 'image/jpeg',
    folder: 'Projects',
    category: 'projects',
    tags: ['education', 'science-lab', 'renovation', 'projects'],
    notes: 'Rehabilitated and equipped secondary school science laboratory facility.',
  },
  {
    id: 'upl_seed_rep_portrait',
    publicFile: 'official_representative.jpg',
    originalName: 'Hon_Umar_Yusuf_Danmaje_Official_Portrait.jpg',
    mimeType: 'image/jpeg',
    folder: 'News & Press',
    category: 'news',
    tags: ['portrait', 'danmaje-yabo', 'representative'],
    notes: 'Official constituency portrait of Hon. Umar Yusuf (Danmaje Yabo).',
  },
  {
    id: 'upl_seed_official_crest',
    publicFile: 'official_logo.png',
    originalName: 'Danmaje_Constituency_Official_Crest.png',
    mimeType: 'image/png',
    folder: 'General Archive',
    category: 'general',
    tags: ['crest', 'logo', 'official-seal'],
    notes: 'Official Yabo / Shagari Federal Constituency Office crest.',
  },
];

let vaultInitialized = false;

export async function initializeAndRepairMediaVault(): Promise<void> {
  const uploadsDir = getUploadsDir();
  const blobsDir = getBlobsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(blobsDir, { recursive: true });

  const index = readIndex();
  let indexModified = false;

  // 1. Clean orphaned missing-blob entries only when no backing blob exists anywhere (disk, remote, cloudUrl, or inline)
  const remoteEnabled = storageBackend.isRemoteEnabled();
  for (const [id, rawMeta] of Object.entries(index)) {
    if (!rawMeta || !rawMeta.id) {
      delete index[id];
      indexModified = true;
      continue;
    }
    const norm = normalizeRecord(rawMeta);
    const localResolved = resolveUploadFilePath(norm);
    const hasCloudUrl = Boolean(norm.cloudUrl && isTrustedCloudMediaUrl(norm.cloudUrl));
    const hasInline = Boolean(norm.dataBase64 && norm.dataBase64.includes(';base64,'));
    if (!localResolved && !remoteEnabled && !hasCloudUrl && !hasInline) {
      // Unrecoverable orphaned stub (blob missing on local disk and no cloud URL)
      delete index[id];
      indexModified = true;
    }
  }

  // 2. Seed genuine constituency media files from /public/ once if vault is empty / not yet seeded
  const markerPath = getSeedMarkerPath();
  const hasSeedMarker = fs.existsSync(markerPath);
  const liveCount = Object.keys(index).length;

  if (!hasSeedMarker || liveCount === 0) {
    const publicDir = path.join(process.cwd(), 'public');
    for (const spec of CONSTITUENCY_SEED_ASSETS) {
      if (index[spec.id]) continue;
      const srcPath = path.join(publicDir, spec.publicFile);
      if (!fs.existsSync(srcPath)) continue;

      try {
        const buffer = fs.readFileSync(srcPath);
        if (buffer.length === 0) continue;
        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        const blobPath = safeConfinedPath(blobsDir, `${sha256}.bin`);
        if (blobPath && !fs.existsSync(blobPath)) {
          storageBackend.writeLocalAtomic(blobPath, buffer, 0o600);
        }
        if (remoteEnabled) {
          const existsRemote = await storageBackend.hasObjectRemote(`blobs/${sha256}.bin`);
          if (!existsRemote) {
            await storageBackend.putObjectStrict(`blobs/${sha256}.bin`, buffer, spec.mimeType);
          }
        }
        index[spec.id] = normalizeRecord({
          id: spec.id,
          originalName: spec.originalName,
          mimeType: spec.mimeType,
          assetKind: inferAssetKind(spec.mimeType),
          sizeBytes: buffer.length,
          sha256,
          blobHash: sha256,
          visibility: 'public',
          category: spec.category,
          folder: spec.folder,
          tags: spec.tags,
          notes: spec.notes,
          uploadedBy: 'System Constituency Archive',
          createdAt: new Date().toISOString(),
        });
        indexModified = true;
      } catch {
        // Non-fatal seed error for individual asset
      }
    }
    try {
      storageBackend.writeLocalAtomic(markerPath, new Date().toISOString(), 0o600);
    } catch {
      // Ignore
    }
  }

  if (indexModified) {
    await writeIndexAndSync(index);
  }
  vaultInitialized = true;
}

export function ensureVaultInitializedSync(): void {
  if (vaultInitialized) return;
  const uploadsDir = getUploadsDir();
  const blobsDir = getBlobsDir();
  try {
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.mkdirSync(blobsDir, { recursive: true });
  } catch {
    return;
  }

  const index = readIndex();
  let modified = false;
  const remoteEnabled = storageBackend.isRemoteEnabled();

  for (const [id, rawMeta] of Object.entries(index)) {
    if (!rawMeta || !rawMeta.id) {
      delete index[id];
      modified = true;
      continue;
    }
    const norm = normalizeRecord(rawMeta);
    const hasCloudUrl = Boolean(norm.cloudUrl && isTrustedCloudMediaUrl(norm.cloudUrl));
    const hasInline = Boolean(norm.dataBase64 && norm.dataBase64.includes(';base64,'));
    if (!resolveUploadFilePath(norm) && !remoteEnabled && !hasCloudUrl && !hasInline) {
      delete index[id];
      modified = true;
    }
  }

  const markerPath = getSeedMarkerPath();
  if (!fs.existsSync(markerPath) || Object.keys(index).length === 0) {
    const publicDir = path.join(process.cwd(), 'public');
    for (const spec of CONSTITUENCY_SEED_ASSETS) {
      if (index[spec.id]) continue;
      const srcPath = path.join(publicDir, spec.publicFile);
      if (!fs.existsSync(srcPath)) continue;
      try {
        const buffer = fs.readFileSync(srcPath);
        if (buffer.length === 0) continue;
        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        const blobPath = safeConfinedPath(blobsDir, `${sha256}.bin`);
        if (blobPath && !fs.existsSync(blobPath)) {
          storageBackend.writeLocalAtomic(blobPath, buffer, 0o600);
        }
        if (remoteEnabled) {
          void storageBackend.enqueueRemotePut(`blobs/${sha256}.bin`, buffer, spec.mimeType);
        }
        index[spec.id] = normalizeRecord({
          id: spec.id,
          originalName: spec.originalName,
          mimeType: spec.mimeType,
          assetKind: inferAssetKind(spec.mimeType),
          sizeBytes: buffer.length,
          sha256,
          blobHash: sha256,
          visibility: 'public',
          category: spec.category,
          folder: spec.folder,
          tags: spec.tags,
          notes: spec.notes,
          uploadedBy: 'System Constituency Archive',
          createdAt: new Date().toISOString(),
        });
        modified = true;
      } catch {
        // Skip failed file
      }
    }
    try {
      storageBackend.writeLocalAtomic(markerPath, new Date().toISOString(), 0o600);
    } catch {
      // Ignore
    }
  }

  if (modified) {
    writeIndexSync(index);
  }
  vaultInitialized = true;
}

export function resetVaultInitFlagForTests(): void {
  vaultInitialized = false;
}
