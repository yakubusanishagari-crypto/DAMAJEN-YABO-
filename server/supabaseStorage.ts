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

    const publicUrl = `${cfg.url}/storage/v1/object/public/${bucket}/${encodedPath}`;
    return {
      publicUrl,
      path: cleanPath,
    };
  } catch (err) {
    console.warn('Supabase storage upload error:', err instanceof Error ? err.message : err);
    return null;
  }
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
    if (!res.ok) {
      // Public fallback HEAD check for anon-configured environments
      if (bucket === 'portal-public-media') {
        const headRes = await supabaseRestRequest(`/storage/v1/object/public/${bucket}/${encodedPath}`, {
          method: 'HEAD',
        });
        if (headRes.ok) {
          const len = Number(headRes.headers.get('content-length') || 0);
          return {
            exists: true,
            sizeBytes: Number.isFinite(len) ? len : undefined,
            contentType: headRes.headers.get('content-type') || undefined,
          };
        }
      }
      return { exists: false };
    }
    const info = (await res.json()) as { size?: number; content_type?: string; metadata?: { size?: number; mimetype?: string } };
    return {
      exists: true,
      sizeBytes: info.size ?? info.metadata?.size,
      contentType: info.content_type ?? info.metadata?.mimetype,
    };
  } catch {
    return { exists: false };
  }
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
      }),
      useServiceRole: true,
    });
    return res.ok;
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
