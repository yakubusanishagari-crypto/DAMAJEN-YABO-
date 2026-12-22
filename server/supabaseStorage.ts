import { getSupabaseEnvConfig, isSupabaseConfigured, supabaseRestRequest } from './supabaseClient.ts';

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

  try {
    const res = await supabaseRestRequest(`/storage/v1/object/${bucket}/${cleanPath}`, {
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

    const publicUrl = `${cfg.url}/storage/v1/object/public/${bucket}/${cleanPath}`;
    return {
      publicUrl,
      path: cleanPath,
    };
  } catch (err) {
    console.warn('Supabase storage upload error:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function deleteFileFromSupabaseStorage(bucketName: string, storagePath: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const bucket = bucketName || 'media-vault';
  const cleanPath = storagePath.replace(/^\/+/, '');

  try {
    const res = await supabaseRestRequest(`/storage/v1/object/${bucket}/${cleanPath}`, {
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
  visibility: 'public' | 'private';
  category: string;
  folder: string;
  storageBucket: string;
  storagePath: string;
  cloudUrl: string;
  uploadedBy?: string;
}): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const res = await supabaseRestRequest('/rest/v1/media_vault_assets?on_conflict=id', {
      method: 'POST',
      headers: {
        'Prefer': 'resolution=merge-duplicates'
      },
      body: JSON.stringify({
        id: asset.id,
        original_name: asset.originalName,
        mime_type: asset.mimeType,
        asset_kind: asset.assetKind,
        size_bytes: asset.sizeBytes,
        sha256: asset.sha256,
        visibility: asset.visibility,
        category: asset.category,
        folder: asset.folder,
        storage_bucket: asset.storageBucket,
        storage_path: asset.storagePath,
        cloud_url: asset.cloudUrl,
        uploaded_by: asset.uploadedBy || 'system',
      }),
      useServiceRole: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}
