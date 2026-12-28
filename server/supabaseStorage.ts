import { Readable } from 'stream';
import {
  SupabaseOperationError,
  getSupabaseEnvConfig,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  recordPersistenceError,
  supabaseRestRequest,
  supabaseSelectAll,
} from './supabaseClient.ts';

function encodeStoragePath(storagePath: string): string {
  return storagePath
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export async function uploadFileToSupabaseStorage(params: {
  bucketName: string;
  storagePath: string;
  fileBuffer: Buffer;
  contentType: string;
  upsert?: boolean;
}): Promise<{ publicUrl: string; path: string } | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }
  const cfg = getSupabaseEnvConfig();
  const bucket = params.bucketName || 'media-vault';
  const cleanPath = params.storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);

  try {
    const res = await supabaseRestRequest(`/storage/v1/object/${bucket}/${encodedPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': params.contentType || 'application/octet-stream',
        'x-upsert': params.upsert ? 'true' : 'false',
      },
      body: new Uint8Array(params.fileBuffer),
      useServiceRole: true,
    } as RequestInit);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`Supabase storage upload failed (${res.status}):`, errText);
      return null;
    }

    const publicUrl =
      bucket === 'portal-public-media'
        ? `${cfg.url}/storage/v1/object/public/${bucket}/${encodedPath}`
        : `${cfg.url}/storage/v1/object/${bucket}/${encodedPath}`;
    return {
      publicUrl,
      path: cleanPath,
    };
  } catch (err) {
    console.warn('Supabase storage upload error:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function uploadFileToSupabaseStorageStrict(params: {
  bucketName: string;
  storagePath: string;
  fileBuffer: Buffer;
  contentType: string;
  upsert?: boolean;
}): Promise<{ publicUrl: string; path: string; bucket: string }> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured for server storage upload.');
  }
  const cfg = getSupabaseEnvConfig();
  const bucket = params.bucketName || 'media-vault';
  const cleanPath = params.storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);

  const res = await supabaseRestRequest(`/storage/v1/object/${bucket}/${encodedPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': params.contentType || 'application/octet-stream',
      'x-upsert': params.upsert ? 'true' : 'false',
    },
    body: new Uint8Array(params.fileBuffer),
    useServiceRole: true,
  } as RequestInit);

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase Storage upload (${bucket}/${cleanPath}) failed HTTP ${res.status}: ${errText}`);
  }

  const publicUrl =
    bucket === 'portal-public-media'
      ? `${cfg.url}/storage/v1/object/public/${bucket}/${encodedPath}`
      : `${cfg.url}/storage/v1/object/${bucket}/${encodedPath}`;
  return {
    publicUrl,
    path: cleanPath,
    bucket,
  };
}

export function buildCanonicalSupabaseStorageLocation(params: {
  id: string;
  visibility: 'public' | 'private';
  category: string;
  originalName: string;
  ownerAgentId?: string;
}): { bucket: 'portal-public-media' | 'media-vault'; storagePath: string } {
  const safeName = params.originalName
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'file';
  const cat = (params.category || 'general').toLowerCase();

  if (params.visibility === 'public') {
    return {
      bucket: 'portal-public-media',
      storagePath: `public/${cat.replace(/[^a-z0-9_-]/g, '_')}/${params.id}_${safeName}`,
    };
  }
  if (params.ownerAgentId) {
    const safeAgent = params.ownerAgentId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return {
      bucket: 'media-vault',
      storagePath: `agents/${safeAgent}/${params.id}_${safeName}`,
    };
  }
  if (
    cat.includes('empowerment') ||
    cat.includes('citizen') ||
    cat.includes('passport_photo') ||
    cat.includes('petition') ||
    cat.includes('supporting')
  ) {
    return {
      bucket: 'media-vault',
      storagePath: `citizens/${params.id}_${safeName}`,
    };
  }
  return {
    bucket: 'media-vault',
    storagePath: `admin/${cat.replace(/[^a-z0-9_-]/g, '_')}/${params.id}_${safeName}`,
  };
}

export async function createSupabaseSignedUploadUrl(params: {
  bucketName: string;
  storagePath: string;
  upsert?: boolean;
}): Promise<{ signedUrl: string; token: string; path: string; bucket: string } | null> {
  if (!isSupabaseAdminConfigured()) return null;
  const cfg = getSupabaseEnvConfig();
  const bucket = params.bucketName || 'media-vault';
  const cleanPath = params.storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);

  try {
    const res = await supabaseRestRequest(`/storage/v1/object/upload/sign/${bucket}/${encodedPath}`, {
      method: 'POST',
      headers: {
        ...(params.upsert ? { 'x-upsert': 'true' } : {}),
      },
      body: JSON.stringify({}),
      useServiceRole: true,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`Supabase signed upload URL failed (${res.status}):`, errText);
      return null;
    }
    const payload = (await res.json()) as { url?: string; token?: string };
    const rawUrl = payload.url || '';
    if (!rawUrl) return null;
    const fullSignedUrl = rawUrl.startsWith('http')
      ? rawUrl
      : `${cfg.url}${rawUrl.startsWith('/storage/v1') ? '' : '/storage/v1'}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
    let token = payload.token || '';
    if (!token) {
      try {
        token = new URL(fullSignedUrl).searchParams.get('token') || '';
      } catch {
        token = '';
      }
    }
    return {
      signedUrl: fullSignedUrl,
      token,
      path: cleanPath,
      bucket,
    };
  } catch {
    return null;
  }
}

export async function createSupabaseSignedDownloadUrl(params: {
  bucketName: string;
  storagePath: string;
  expiresInSeconds?: number;
  downloadFileName?: string;
}): Promise<string | null> {
  if (!isSupabaseAdminConfigured()) return null;
  const cfg = getSupabaseEnvConfig();
  const bucket = params.bucketName || 'media-vault';
  const cleanPath = params.storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);

  try {
    const res = await supabaseRestRequest(`/storage/v1/object/sign/${bucket}/${encodedPath}`, {
      method: 'POST',
      body: JSON.stringify({
        expiresIn: Math.max(60, Math.min(86400, params.expiresInSeconds || 900)),
        ...(params.downloadFileName ? { download: params.downloadFileName } : {}),
      }),
      useServiceRole: true,
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const raw = payload.signedURL || payload.signedUrl || '';
    if (!raw) return null;
    return raw.startsWith('http')
      ? raw
      : `${cfg.url}${raw.startsWith('/storage/v1') ? '' : '/storage/v1'}${raw.startsWith('/') ? '' : '/'}${raw}`;
  } catch {
    return null;
  }
}

export async function verifySupabaseObjectExists(
  bucketName: string,
  storagePath: string
): Promise<{ exists: boolean; sizeBytes?: number; contentType?: string }> {
  if (!isSupabaseConfigured()) return { exists: false };
  const bucket = bucketName || 'media-vault';
  const cleanPath = storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);

  try {
    const endpoint =
      bucket === 'portal-public-media'
        ? `/storage/v1/object/info/public/${bucket}/${encodedPath}`
        : `/storage/v1/object/info/${bucket}/${encodedPath}`;
    const res = await supabaseRestRequest(endpoint, {
      method: 'GET',
      useServiceRole: true,
    });
    if (res.ok) {
      const info = (await res.json()) as { size?: number; content_type?: string; metadata?: { size?: number; mimetype?: string } };
      return {
        exists: true,
        sizeBytes: info.size ?? info.metadata?.size,
        contentType: info.content_type ?? info.metadata?.mimetype,
      };
    }
  } catch {}

  // Fallback: direct HEAD check on object download URL using service role
  try {
    const headEndpoint =
      bucket === 'portal-public-media'
        ? `/storage/v1/object/public/${bucket}/${encodedPath}`
        : `/storage/v1/object/${bucket}/${encodedPath}`;
    const headRes = await supabaseRestRequest(headEndpoint, {
      method: 'HEAD',
      useServiceRole: true,
    });
    if (headRes.ok) {
      const len = Number(headRes.headers.get('content-length') || 0);
      return {
        exists: true,
        sizeBytes: Number.isFinite(len) && len > 0 ? len : undefined,
        contentType: headRes.headers.get('content-type') || undefined,
      };
    }
  } catch {}

  // Fallback 3: check storage list endpoint
  try {
    const lastSlash = cleanPath.lastIndexOf('/');
    const prefix = lastSlash > 0 ? cleanPath.substring(0, lastSlash) : '';
    const fileName = lastSlash > 0 ? cleanPath.substring(lastSlash + 1) : cleanPath;
    const listRes = await supabaseRestRequest(`/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      body: JSON.stringify({ prefix, limit: 100, search: fileName }),
      useServiceRole: true,
    });
    if (listRes.ok) {
      const items = (await listRes.json()) as Array<{ name?: string; metadata?: { size?: number; mimetype?: string } }>;
      if (Array.isArray(items)) {
        const match = items.find((it) => it.name === fileName);
        if (match) {
          return {
            exists: true,
            sizeBytes: match.metadata?.size,
            contentType: match.metadata?.mimetype,
          };
        }
      }
    }
  } catch {}

  return { exists: false };
}

export async function getSupabaseObjectStream(
  bucketName: string,
  storagePath: string,
  rangeHeader?: string
): Promise<{
  stream: NodeJS.ReadableStream;
  statusCode: number;
  contentLength?: number;
  contentRange?: string;
} | null> {
  if (!isSupabaseConfigured()) return null;
  const bucket = bucketName || 'media-vault';
  const cleanPath = storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);
  const endpoint =
    bucket === 'portal-public-media'
      ? `/storage/v1/object/public/${bucket}/${encodedPath}`
      : `/storage/v1/object/${bucket}/${encodedPath}`;

  try {
    const res = await supabaseRestRequest(endpoint, {
      method: 'GET',
      headers: rangeHeader ? { Range: rangeHeader } : undefined,
      useServiceRole: bucket !== 'portal-public-media',
    });
    if (!res.ok || !res.body) return null;
    const len = Number(res.headers.get('content-length') || '');
    return {
      stream: Readable.fromWeb(res.body as unknown as import('stream/web').ReadableStream),
      statusCode: res.status,
      contentLength: Number.isFinite(len) ? len : undefined,
      contentRange: res.headers.get('content-range') || undefined,
    };
  } catch {
    return null;
  }
}

export async function downloadSupabaseObjectBuffer(
  bucketName: string,
  storagePath: string
): Promise<Buffer | null> {
  if (!isSupabaseConfigured()) return null;
  const bucket = bucketName || 'media-vault';
  const cleanPath = storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);
  const endpoint =
    bucket === 'portal-public-media'
      ? `/storage/v1/object/public/${bucket}/${encodedPath}`
      : `/storage/v1/object/${bucket}/${encodedPath}`;

  try {
    const res = await supabaseRestRequest(endpoint, {
      method: 'GET',
      useServiceRole: bucket !== 'portal-public-media',
    });
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  } catch {
    return null;
  }
}

export async function deleteFileFromSupabaseStorage(bucketName: string, storagePath: string): Promise<boolean> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required to delete files from Supabase Storage.');
  }
  const bucket = bucketName || 'media-vault';
  const cleanPath = storagePath.replace(/^\/+/, '');
  if (!cleanPath) return true;
  const encodedPath = encodeStoragePath(cleanPath);

  const res = await supabaseRestRequest(`/storage/v1/object/${bucket}/${encodedPath}`, {
    method: 'DELETE',
    useServiceRole: true,
  });

  if (res.status === 404) {
    return true;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let parsed: { statusCode?: string | number; error?: string; message?: string } = {};
    try {
      parsed = JSON.parse(errText) as typeof parsed;
    } catch {}
    const msg = String(parsed.message || parsed.error || errText || `HTTP ${res.status}`);
    if (res.status === 400 && /not[_ ]?found/i.test(msg)) {
      return true;
    }
    recordPersistenceError({
      operation: 'DELETE',
      table: `storage.objects:${bucket}`,
      recordId: cleanPath,
      status: res.status,
      code: parsed.error || null,
      message: msg,
    });
    throw new SupabaseOperationError({
      table: `storage.objects:${bucket}`,
      operation: 'DELETE',
      status: res.status,
      code: parsed.error || null,
      pgMessage: msg,
      rawBody: errText,
    });
  }
  return true;
}

export function parseSupabaseStorageUrl(
  rawUrl?: string | null
): { bucket: string; storagePath: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  const match = trimmed.match(
    /\/storage\/v1\/object\/(?:public|authenticated|sign)\/([^/]+)\/([^?#]+)/i
  );
  if (!match) return null;
  const bucket = decodeURIComponent(match[1]).trim();
  const storagePath = decodeURIComponent(match[2]).replace(/^\/+/, '').trim();
  if (!bucket || !storagePath || storagePath.includes('..')) return null;
  return { bucket, storagePath };
}

export async function listSupabaseStoragePrefix(
  bucketName: string,
  prefix: string
): Promise<string[]> {
  if (!isSupabaseAdminConfigured()) return [];
  const bucket = String(bucketName || 'media-vault').trim();
  const cleanPrefix = String(prefix || '')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  if (!bucket || !cleanPrefix || cleanPrefix.includes('..')) return [];

  const collected: string[] = [];
  let offset = 0;
  const limit = 100;

  try {
    while (offset < 2000) {
      const res = await supabaseRestRequest(`/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prefix: cleanPrefix,
          limit,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        }),
        useServiceRole: true,
      });
      if (!res.ok) break;
      const items = (await res.json().catch(() => [])) as Array<{ name?: string; id?: string | null }>;
      if (!Array.isArray(items) || items.length === 0) break;

      for (const item of items) {
        const name = String(item?.name || '').trim();
        if (!name || name === '.emptyFolderPlaceholder') continue;
        // Supabase returns id === null for nested virtual folders
        if (item?.id === null && !name.includes('.')) {
          const nested = await listSupabaseStoragePrefix(bucket, `${cleanPrefix}/${name}`);
          collected.push(...nested);
        } else {
          collected.push(`${cleanPrefix}/${name}`);
        }
      }

      if (items.length < limit) break;
      offset += items.length;
    }
  } catch {
    return collected;
  }
  return Array.from(new Set(collected));
}

export async function listSupabaseVaultAssets(): Promise<Array<Record<string, unknown>>> {
  if (!isSupabaseAdminConfigured()) return [];
  return supabaseSelectAll<Record<string, unknown>>('media_vault_assets', 'order=created_at.desc');
}

export async function getSupabaseVaultAssetById(id: string): Promise<Record<string, unknown> | null> {
  if (!isSupabaseAdminConfigured() || !id) return null;
  const res = await supabaseRestRequest(
    `/rest/v1/media_vault_assets?select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
    {
      method: 'GET',
      useServiceRole: true,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let code: string | null = null;
    let pgMessage = errText || `HTTP ${res.status}`;
    let hint: string | null = null;
    try {
      const parsed = JSON.parse(errText) as { code?: string; message?: string; hint?: string };
      code = parsed.code ?? null;
      if (parsed.message) pgMessage = parsed.message;
      if (parsed.hint) hint = parsed.hint;
    } catch {}
    recordPersistenceError({
      operation: 'SELECT',
      table: 'media_vault_assets',
      recordId: id,
      status: res.status,
      code,
      message: pgMessage,
      hint,
    });
    throw new SupabaseOperationError({
      table: 'media_vault_assets',
      operation: 'SELECT',
      status: res.status,
      code,
      pgMessage,
      hint,
      rawBody: errText,
    });
  }
  const rows = (await res.json().catch(() => [])) as Array<Record<string, unknown>>;
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export interface SupabaseVaultUpsertResult {
  ok: boolean;
  status?: number;
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
  rawText?: string;
}

export async function upsertSupabaseVaultAsset(asset: {
  id: string;
  originalName: string;
  mimeType: string;
  assetKind: string;
  sizeBytes: number;
  sha256: string;
  blobHash?: string;
  visibility: 'public' | 'private';
  category: string;
  folder: string;
  tags?: string[];
  notes?: string;
  pinned?: boolean;
  storageBucket: string;
  storagePath: string;
  cloudUrl: string;
  uploadedBy?: string;
  ownerAgentId?: string;
  createdAt?: string;
}): Promise<SupabaseVaultUpsertResult> {
  if (!isSupabaseConfigured()) {
    return { ok: false, message: 'Supabase is not configured on this server.' };
  }

  const validKinds = ['image', 'video', 'audio', 'document', 'archive'] as const;
  let kind = String(asset.assetKind || '').toLowerCase();
  if (!validKinds.includes(kind as any)) {
    const lowerMime = String(asset.mimeType || '').toLowerCase();
    if (lowerMime.startsWith('image/')) kind = 'image';
    else if (lowerMime.startsWith('video/')) kind = 'video';
    else if (lowerMime.startsWith('audio/')) kind = 'audio';
    else if (lowerMime.includes('zip') || lowerMime.includes('tar') || lowerMime.includes('compressed')) kind = 'archive';
    else kind = 'document';
  }

  const defaultBucket = asset.visibility === 'public' ? 'portal-public-media' : 'media-vault';
  const resolvedBucket = asset.storageBucket || defaultBucket;

  const buildPayload = (ownerAgentId: string | null) => ({
    id: String(asset.id),
    original_name: String(asset.originalName || 'file').slice(0, 200),
    mime_type: String(asset.mimeType || 'application/octet-stream').slice(0, 160),
    asset_kind: kind,
    size_bytes: Math.max(0, Math.round(Number(asset.sizeBytes) || 0)),
    sha256: String(asset.sha256 || '0000000000000000000000000000000000000000000000000000000000000000'),
    blob_hash: String(asset.blobHash || asset.sha256 || '0000000000000000000000000000000000000000000000000000000000000000'),
    visibility: asset.visibility === 'public' ? 'public' : 'private',
    category: String(asset.category || 'general').slice(0, 64),
    folder: String(asset.folder || 'General Archive').slice(0, 64),
    tags: Array.isArray(asset.tags) ? asset.tags : [],
    notes: asset.notes ? String(asset.notes).slice(0, 500) : null,
    pinned: Boolean(asset.pinned),
    storage_bucket: resolvedBucket,
    storage_path: asset.storagePath ? String(asset.storagePath).slice(0, 300) : null,
    cloud_url: asset.cloudUrl ? String(asset.cloudUrl).slice(0, 1200) : null,
    uploaded_by: asset.uploadedBy ? String(asset.uploadedBy).slice(0, 120) : 'system',
    owner_agent_id: ownerAgentId,
    ...(asset.createdAt ? { created_at: asset.createdAt } : {}),
  });

  const rawOwnerId = asset.ownerAgentId && String(asset.ownerAgentId).trim() ? String(asset.ownerAgentId).trim() : null;

  async function executePostgrestUpsert(
    payload: Record<string, unknown>,
    useServiceRole: boolean
  ): Promise<{ res: Response; text: string; data?: any }> {
    const res = await supabaseRestRequest('/rest/v1/media_vault_assets?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify(payload),
      useServiceRole,
    });
    const text = await res.text().catch(() => '');
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {}
    return { res, text, data };
  }

  if (!isSupabaseAdminConfigured()) {
    const msg = 'SUPABASE_SERVICE_ROLE_KEY is required for media_vault_assets writes.';
    recordPersistenceError({
      operation: 'UPSERT',
      table: 'media_vault_assets',
      recordId: asset.id,
      status: 500,
      message: msg,
    });
    return { ok: false, status: 500, message: msg };
  }

  try {
    let payload = buildPayload(rawOwnerId);
    let attempt = await executePostgrestUpsert(payload, true);

    // If foreign key constraint on owner_agent_id fails (23503), retry with owner_agent_id = null
    if (!attempt.res.ok && (attempt.data?.code === '23503' || attempt.text.includes('violates foreign key constraint'))) {
      console.warn(`Supabase media_vault_assets FK violation on owner_agent_id (${rawOwnerId}). Retrying with null owner_agent_id.`);
      payload = buildPayload(null);
      attempt = await executePostgrestUpsert(payload, true);
    }

    // If conflict error (409) occurs on duplicate merge, fallback to PATCH by id with service_role
    if (!attempt.res.ok && attempt.res.status === 409) {
      console.warn(`Supabase media_vault_assets 409 conflict. Attempting PATCH update fallback.`);
      const patchRes = await supabaseRestRequest(`/rest/v1/media_vault_assets?id=eq.${encodeURIComponent(asset.id)}`, {
        method: 'PATCH',
        headers: {
          Prefer: 'return=representation',
        },
        body: JSON.stringify(payload),
        useServiceRole: true,
      });
      if (patchRes.ok) {
        return { ok: true, status: patchRes.status };
      }
    }

    if (!attempt.res.ok) {
      const errObj = attempt.data || {};
      const errMessage = errObj.message ? String(errObj.message) : attempt.text || 'PostgREST upsert failed.';
      const errCode = errObj.code ? String(errObj.code) : undefined;
      const errDetails = errObj.details ? String(errObj.details) : null;
      const errHint = errObj.hint ? String(errObj.hint) : null;
      console.warn(`Supabase media_vault_assets upsert failed (${attempt.res.status}):`, attempt.text);
      recordPersistenceError({
        operation: 'UPSERT',
        table: 'media_vault_assets',
        recordId: asset.id,
        status: attempt.res.status,
        code: errCode ?? null,
        message: errMessage,
        details: errDetails,
        hint: errHint,
      });
      return {
        ok: false,
        status: attempt.res.status,
        code: errCode,
        message: errMessage,
        details: errDetails,
        hint: errHint,
        rawText: attempt.text,
      };
    }

    return { ok: true, status: attempt.res.status };
  } catch (err: any) {
    const errMessage = err instanceof Error ? err.message : 'Network error during media_vault_assets write.';
    recordPersistenceError({
      operation: 'UPSERT',
      table: 'media_vault_assets',
      recordId: asset.id,
      status: 500,
      message: errMessage,
    });
    return {
      ok: false,
      message: errMessage,
    };
  }
}

export async function deleteSupabaseVaultAssetRow(id: string): Promise<boolean> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required to delete media_vault_assets records.');
  }
  const res = await supabaseRestRequest(`/rest/v1/media_vault_assets?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    useServiceRole: true,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let code: string | null = null;
    let pgMessage = errText || `HTTP ${res.status}`;
    let hint: string | null = null;
    let details: string | null = null;
    try {
      const parsed = JSON.parse(errText) as { code?: string; message?: string; hint?: string; details?: string };
      code = parsed.code ?? null;
      if (parsed.message) pgMessage = parsed.message;
      if (parsed.hint) hint = parsed.hint;
      if (parsed.details) details = parsed.details;
    } catch {}
    recordPersistenceError({
      operation: 'DELETE',
      table: 'media_vault_assets',
      recordId: id,
      status: res.status,
      code,
      message: pgMessage,
      hint,
      details,
    });
    throw new SupabaseOperationError({
      table: 'media_vault_assets',
      operation: 'DELETE',
      status: res.status,
      code,
      pgMessage,
      hint,
      details,
      rawBody: errText,
    });
  }
  return true;
}

