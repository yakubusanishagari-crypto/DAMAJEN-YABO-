import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AllowedUploadMime } from './validation.ts';
import { sanitizeFileName } from './validation.ts';

export interface StoredUploadMetadata {
  id: string;
  originalName: string;
  mimeType: AllowedUploadMime;
  sizeBytes: number;
  sha256: string;
  visibility: 'public' | 'private';
  category: string;
  ownerAgentId?: string;
  createdAt: string;
}

const UPLOADS_DIR =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join('/tmp', 'danmaje-uploads')
    : path.join(process.cwd(), 'data', 'uploads');

const INDEX_PATH = path.join(UPLOADS_DIR, 'index.json');

function readIndex(): Record<string, StoredUploadMetadata> {
  try {
    if (fs.existsSync(INDEX_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, StoredUploadMetadata>;
      }
    }
  } catch {
    // Fallback to empty index
  }
  return {};
}

function writeIndex(index: Record<string, StoredUploadMetadata>): void {
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2), { mode: 0o600 });
  } catch {
    // Ignore on read-only runtime
  }
}

export function saveValidatedUpload(params: {
  buffer: Buffer;
  mimeType: AllowedUploadMime;
  originalName: string;
  visibility: 'public' | 'private';
  category: string;
  ownerAgentId?: string;
}): StoredUploadMetadata & { url: string } {
  const id = `upl_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

  const meta: StoredUploadMetadata = {
    id,
    originalName: sanitizeFileName(params.originalName),
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    sha256,
    visibility: params.visibility,
    category: params.category.slice(0, 64),
    ...(params.ownerAgentId ? { ownerAgentId: params.ownerAgentId.slice(0, 128) } : {}),
    createdAt: new Date().toISOString(),
  };

  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS_DIR, `${id}.bin`), params.buffer, { mode: 0o600 });
    const index = readIndex();
    index[id] = meta;
    writeIndex(index);
  } catch {
    throw new Error('Unable to persist validated media file to storage.');
  }

  return {
    ...meta,
    url: `/api/files/${id}`,
  };
}

export function loadStoredUpload(id: string): {
  meta: StoredUploadMetadata;
  buffer: Buffer;
} | null {
  if (!/^upl_[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    return null;
  }
  const index = readIndex();
  const meta = index[id];
  if (!meta) return null;

  const filePath = path.join(UPLOADS_DIR, `${id}.bin`);
  if (!fs.existsSync(filePath)) return null;

  return {
    meta,
    buffer: fs.readFileSync(filePath),
  };
}

export function listUploadStats(): { count: number; totalBytes: number } {
  const index = readIndex();
  const items = Object.values(index);
  return {
    count: items.length,
    totalBytes: items.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
  };
}
