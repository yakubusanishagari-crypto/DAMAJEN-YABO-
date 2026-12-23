import { Readable } from 'stream';
import {
  getSupabaseEnvConfig,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  supabaseRestRequest,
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
  if (!isSupabaseConfigured()) return false;
  const bucket = bucketName || 'media-vault';
  const cleanPath = storagePath.replace(/^\/+/, '');
  const encodedPath = encodeStoragePath(cleanPath);

  try {
    const res = await supabaseRestRequest(`/storage/v1/object/${bucket}/${encodedPath}`, {
      method: 'DELETE',
      useServiceRole: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function listSupabaseVaultAssets(): Promise<Array<Record<string, unknown>>> {
  if (!isSupabaseAdminConfigured()) return [];
  try {
    const res = await supabaseRestRequest('/rest/v1/media_vault_assets?select=*&order=created_at.desc', {
      method: 'GET',
      useServiceRole: true,
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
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
}): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const res = await supabaseRestRequest('/rest/v1/media_vault_assets?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        id: asset.id,
        original_name: asset.originalName,
        mime_type: asset.mimeType,
        asset_kind: asset.assetKind,
        size_bytes: asset.sizeBytes,
        sha256: asset.sha256,
        blob_hash: asset.blobHash || asset.sha256,
        visibility: asset.visibility,
        category: asset.category,
        folder: asset.folder,
        tags: Array.isArray(asset.tags) ? asset.tags : [],
        notes: asset.notes || null,
        pinned: Boolean(asset.pinned),
        storage_bucket: asset.storageBucket,
        storage_path: asset.storagePath,
        cloud_url: asset.cloudUrl,
        uploaded_by: asset.uploadedBy || 'system',
        owner_agent_id: asset.ownerAgentId || null,
        ...(asset.createdAt ? { created_at: asset.createdAt } : {}),
      }),
      useServiceRole: true,
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.warn(`Supabase media_vault_assets upsert failed (${res.status}):`, txt);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function deleteSupabaseVaultAssetRow(id: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const res = await supabaseRestRequest(`/rest/v1/media_vault_assets?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      useServiceRole: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

