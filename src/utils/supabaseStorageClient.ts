import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getClientSupabaseConfig } from '../supabase.ts';

const clientConfig = getClientSupabaseConfig();

export const supabase: SupabaseClient | null = clientConfig.isConfigured
  ? createClient(clientConfig.url, clientConfig.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

const TUS_CHUNK_SIZE = 6 * 1024 * 1024; // 6 MB official Supabase TUS chunk size
const TUS_THRESHOLD_BYTES = 6 * 1024 * 1024;

export interface SupabaseUploadProgress {
  loaded: number;
  total: number;
  percentage: number;
  stage?: 'preparing' | 'uploading' | 'verifying' | 'registering';
  chunkIndex?: number;
  totalChunks?: number;
  uploadMethod?: 'direct-xhr' | 'signed-xhr' | 'tus-resumable';
}

export interface SupabaseDirectUploadResult {
  bucket: string;
  path: string;
  publicUrl: string;
  storageUrl: string;
  sizeBytes: number;
  mimeType: string;
  sha256: string;
  verifiedInBucket: boolean;
  uploadMethod: 'direct-xhr' | 'signed-xhr' | 'tus-resumable';
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function encodeObjectPath(objectPath: string): string {
  return objectPath
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export async function computeFileSha256Hex(file: Blob): Promise<string> {
  // Hash full file up to 64 MB via WebCrypto; for oversized media stream/sample without OOM
  if (file.size <= 64 * 1024 * 1024 && typeof crypto !== 'undefined' && crypto.subtle) {
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const head = await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer();
  const tail = await file.slice(Math.max(0, file.size - 2 * 1024 * 1024), file.size).arrayBuffer();
  const sizeBytes = new TextEncoder().encode(String(file.size));
  const combined = new Uint8Array(head.byteLength + tail.byteLength + sizeBytes.byteLength);
  combined.set(new Uint8Array(head), 0);
  combined.set(new Uint8Array(tail), head.byteLength);
  combined.set(sizeBytes, head.byteLength + tail.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', combined);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function applySupabaseBackendSession(session: {
  accessToken?: string;
  refreshToken?: string;
} | null | undefined): Promise<void> {
  if (!supabase || !session?.accessToken) return;
  try {
    if (session.refreshToken) {
      await supabase.auth.setSession({
        access_token: session.accessToken,
        refresh_token: session.refreshToken,
      });
    }
  } catch {
    // Non-fatal: active token may still be used cleanly via Authorization header
  }
}

export async function getActiveSupabaseAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || null;
  } catch {
    return null;
  }
}

export async function signOutSupabaseClient(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.auth.signOut();
  } catch {
    // Ignore
  }
}

function parseSupabaseXhrError(xhr: XMLHttpRequest): string {
  const fallback = `Supabase Storage HTTP ${xhr.status || 0}`;
  if (!xhr.responseText) return fallback;
  try {
    const parsed = JSON.parse(xhr.responseText) as {
      message?: string;
      error?: string;
      statusCode?: string | number;
      code?: string;
    };
    const msg = parsed.message || parsed.error || fallback;
    const code = parsed.code || parsed.statusCode || xhr.status;
    return `Supabase Storage (${code}): ${msg}`;
  } catch {
    return `${fallback}: ${xhr.responseText.slice(0, 200)}`;
  }
}

async function requestServerSignedUploadUrl(params: {
  bucket: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  visibility: 'public' | 'private';
  upsert?: boolean;
  authBearer?: string | null;
  agentToken?: string | null;
}): Promise<{ signedUrl: string; token: string } | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'DanmajeAdminClient',
  };
  if (params.authBearer) {
    headers.Authorization = `Bearer ${params.authBearer}`;
  } else if (params.agentToken) {
    headers.Authorization = `Bearer ${params.agentToken}`;
    headers['X-Agent-Session'] = params.agentToken;
  }

  let res: Response;
  try {
    res = await fetch('/api/uploads/supabase-sign', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({
        bucket: params.bucket,
        storagePath: params.storagePath,
        mimeType: params.mimeType,
        sizeBytes: params.sizeBytes,
        visibility: params.visibility,
        upsert: Boolean(params.upsert),
      }),
    });
  } catch {
    return null;
  }

  if (res.status === 401 || res.status === 403 || res.status === 503) {
    const errBody = await res.json().catch(() => ({} as { error?: string }));
    throw new Error(errBody.error || `Upload authorization rejected (HTTP ${res.status}).`);
  }
  if (!res.ok) return null;
  const json = (await res.json()) as { signedUrl?: string; token?: string };
  if (!json.signedUrl) return null;
  return { signedUrl: json.signedUrl, token: json.token || '' };
}

function xhrUploadSingleDirect(params: {
  url: string;
  method: 'POST' | 'PUT';
  file: Blob;
  headers: Record<string, string>;
  useFormData?: boolean;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(params.method, params.url, true);
    Object.entries(params.headers).forEach(([k, v]) => {
      if (v) xhr.setRequestHeader(k, v);
    });

    const onAbort = () => {
      xhr.abort();
      reject(new Error('Upload cancelled by user.'));
    };

    if (params.signal) {
      if (params.signal.aborted) {
        onAbort();
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const clampedLoaded = Math.min(params.file.size, e.loaded);
        params.onProgress?.(clampedLoaded, params.file.size);
      }
    };

    xhr.onload = () => {
      if (params.signal) params.signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        params.onProgress?.(params.file.size, params.file.size);
        resolve();
      } else {
        reject(new Error(parseSupabaseXhrError(xhr)));
      }
    };

    xhr.onerror = () => {
      if (params.signal) params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Network connection dropped while uploading directly to Supabase Storage.'));
    };

    xhr.onabort = () => {
      if (params.signal) params.signal.removeEventListener('abort', onAbort);
      reject(new Error('Upload cancelled.'));
    };

    xhr.send(params.file);
  });
}

async function tusResumableUpload(params: {
  supabaseUrl: string;
  anonKey: string;
  authBearer: string;
  bucket: string;
  objectPath: string;
  file: Blob;
  mimeType: string;
  upsert: boolean;
  resumeKey: string;
  signal?: AbortSignal;
  onProgress?: (progress: SupabaseUploadProgress) => void;
}): Promise<void> {
  const tusEndpoint = `${params.supabaseUrl}/storage/v1/upload/resumable`;
  const storageKey = `danmaje_tus_${params.resumeKey}`;
  let uploadLocation = '';

  try {
    uploadLocation = window.sessionStorage.getItem(storageKey) || '';
  } catch {
    uploadLocation = '';
  }

  let offset = 0;

  // Attempt to resume existing TUS session from server offset
  if (uploadLocation) {
    try {
      const headRes = await fetch(uploadLocation, {
        method: 'HEAD',
        headers: {
          'Tus-Resumable': '1.0.0',
          apikey: params.anonKey,
          Authorization: `Bearer ${params.authBearer}`,
        },
        signal: params.signal,
      });
      if (headRes.ok) {
        const srvOffset = Number(headRes.headers.get('Upload-Offset') || '0');
        if (Number.isFinite(srvOffset) && srvOffset >= 0 && srvOffset <= params.file.size) {
          offset = srvOffset;
        } else {
          uploadLocation = '';
        }
      } else {
        uploadLocation = '';
      }
    } catch {
      uploadLocation = '';
    }
  }

  // Create fresh TUS upload session
  if (!uploadLocation) {
    const metadata = [
      `bucketName ${encodeBase64Utf8(params.bucket)}`,
      `objectName ${encodeBase64Utf8(params.objectPath)}`,
      `contentType ${encodeBase64Utf8(params.mimeType || 'application/octet-stream')}`,
      `cacheControl ${encodeBase64Utf8('3600')}`,
    ].join(',');

    const createRes = await fetch(tusEndpoint, {
      method: 'POST',
      headers: {
        'Tus-Resumable': '1.0.0',
        'Upload-Length': String(params.file.size),
        'Upload-Metadata': metadata,
        'x-upsert': params.upsert ? 'true' : 'false',
        apikey: params.anonKey,
        Authorization: `Bearer ${params.authBearer}`,
      },
      signal: params.signal,
    });

    if (!createRes.ok) {
      const errBody = await createRes.text().catch(() => '');
      throw new Error(
        `Supabase TUS resumable init failed (${createRes.status}): ${errBody.slice(0, 200) || createRes.statusText}`
      );
    }

    const rawLoc = createRes.headers.get('Location') || '';
    if (!rawLoc) {
      throw new Error('Supabase TUS endpoint did not return an upload Location header.');
    }
    uploadLocation = rawLoc.startsWith('http')
      ? rawLoc
      : new URL(rawLoc, `${params.supabaseUrl}/storage/v1/upload/resumable/`).toString();

    try {
      window.sessionStorage.setItem(storageKey, uploadLocation);
    } catch {
      // Ignore quota errors
    }
  }

  const totalChunks = Math.max(1, Math.ceil(params.file.size / TUS_CHUNK_SIZE));

  while (offset < params.file.size) {
    if (params.signal?.aborted) {
      await fetch(uploadLocation, {
        method: 'DELETE',
        headers: {
          'Tus-Resumable': '1.0.0',
          apikey: params.anonKey,
          Authorization: `Bearer ${params.authBearer}`,
        },
      }).catch(() => undefined);
      try {
        window.sessionStorage.removeItem(storageKey);
      } catch {}
      throw new Error('Upload cancelled by user.');
    }

    const nextEnd = Math.min(params.file.size, offset + TUS_CHUNK_SIZE);
    const chunkBlob = params.file.slice(offset, nextEnd);
    const chunkIndex = Math.floor(offset / TUS_CHUNK_SIZE) + 1;

    offset = await new Promise<number>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PATCH', uploadLocation, true);
      xhr.setRequestHeader('Tus-Resumable', '1.0.0');
      xhr.setRequestHeader('Upload-Offset', String(offset));
      xhr.setRequestHeader('Content-Type', 'application/offset+octet-stream');
      xhr.setRequestHeader('apikey', params.anonKey);
      xhr.setRequestHeader('Authorization', `Bearer ${params.authBearer}`);

      const abortHandler = () => {
        xhr.abort();
        reject(new Error('Upload cancelled by user.'));
      };
      if (params.signal) {
        params.signal.addEventListener('abort', abortHandler, { once: true });
      }

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const uploadedTotal = Math.min(params.file.size, offset + e.loaded);
          const pct = Math.max(1, Math.min(99, Math.round((uploadedTotal / params.file.size) * 100)));
          params.onProgress?.({
            loaded: uploadedTotal,
            total: params.file.size,
            percentage: pct,
            stage: 'uploading',
            chunkIndex,
            totalChunks,
            uploadMethod: 'tus-resumable',
          });
        }
      };

      xhr.onload = () => {
        if (params.signal) params.signal.removeEventListener('abort', abortHandler);
        if (xhr.status >= 200 && xhr.status < 300) {
          const hdrOffset = Number(xhr.getResponseHeader('Upload-Offset') || nextEnd);
          resolve(Number.isFinite(hdrOffset) ? hdrOffset : nextEnd);
        } else {
          reject(new Error(parseSupabaseXhrError(xhr)));
        }
      };

      xhr.onerror = () => {
        if (params.signal) params.signal.removeEventListener('abort', abortHandler);
        reject(new Error(`Network error during TUS chunk ${chunkIndex}/${totalChunks}. Click Retry to resume.`));
      };

      xhr.onabort = () => {
        if (params.signal) params.signal.removeEventListener('abort', abortHandler);
        reject(new Error('Upload cancelled by user.'));
      };

      xhr.send(chunkBlob);
    });
  }

  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {}
}

export async function verifySupabaseObjectClient(
  bucket: string,
  storagePath: string,
  authBearer?: string | null,
  agentToken?: string | null
): Promise<boolean> {
  const cfg = getClientSupabaseConfig();
  if (!cfg.isConfigured) return false;
  const encoded = encodeObjectPath(storagePath);

  try {
    if (bucket === 'portal-public-media') {
      const res = await fetch(`${cfg.url}/storage/v1/object/public/${bucket}/${encoded}`, {
        method: 'HEAD',
      });
      if (res.ok) return true;
    }

    const activeToken = await getActiveSupabaseAccessToken();
    if (activeToken) {
      const infoRes = await fetch(`${cfg.url}/storage/v1/object/info/${bucket}/${encoded}`, {
        method: 'GET',
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${activeToken}`,
        },
      });
      if (infoRes.ok) return true;
    }
  } catch {
    // Fallback to backend server verification (uses service_role key cleanly)
  }

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authBearer) {
      headers.Authorization = `Bearer ${authBearer}`;
    } else if (agentToken) {
      headers.Authorization = `Bearer ${agentToken}`;
      headers['X-Agent-Session'] = agentToken;
    }
    const res = await fetch('/api/uploads/supabase-verify', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({ bucket, storagePath }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { exists?: boolean };
    return Boolean(data.exists);
  } catch {
    return false;
  }
}

export async function uploadFileDirectToSupabaseStorage(
  file: Blob & { name?: string },
  options: {
    fileName?: string;
    bucketName?: string;
    folder?: string;
    scopePrefix?: 'admin' | 'citizens' | 'agents';
    agentId?: string;
    visibility?: 'public' | 'private';
    existingBucket?: string;
    existingPath?: string;
    authBearer?: string | null;
    agentToken?: string | null;
    preferResumable?: boolean;
    onProgress?: (progress: SupabaseUploadProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<SupabaseDirectUploadResult> {
  const cfg = getClientSupabaseConfig();
  if (!cfg.isConfigured || !supabase) {
    throw new Error(
      'Supabase Storage client is not configured. Please verify VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    );
  }

  const visibility = options.visibility || 'public';
  const bucket =
    options.existingBucket ||
    options.bucketName ||
    (visibility === 'private' ? 'media-vault' : 'portal-public-media');

  const rawFileName = options.fileName || file.name || 'upload';
  const sanitizedName =
    rawFileName
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '.')
      .slice(0, 120) || 'upload';

  const cleanFolder = (options.folder || 'general')
    .replace(/[^a-zA-Z0-9/_-]/g, '-')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();

  let objectPath = options.existingPath?.replace(/^\/+/, '');
  if (!objectPath) {
    const assetId = `sup_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const scope = options.scopePrefix || (visibility === 'public' ? 'admin' : 'citizens');
    if (scope === 'agents' && options.agentId) {
      objectPath = `agents/${options.agentId}/${cleanFolder}/${assetId}/${sanitizedName}`;
    } else if (scope === 'citizens') {
      objectPath = `citizens/${cleanFolder}/${assetId}/${sanitizedName}`;
    } else {
      objectPath = `${cleanFolder}/${assetId}/${sanitizedName}`;
    }
  }

  const mimeType = file.type || 'application/octet-stream';
  options.onProgress?.({
    loaded: 0,
    total: file.size,
    percentage: 0,
    stage: 'preparing',
  });

  const sha256 = await computeFileSha256Hex(file);
  const supabaseAccessToken = await getActiveSupabaseAccessToken();
  const useTus = options.preferResumable || file.size > TUS_THRESHOLD_BYTES;
  let uploadMethod: SupabaseDirectUploadResult['uploadMethod'] = 'direct-xhr';

  if (useTus && supabaseAccessToken) {
    uploadMethod = 'tus-resumable';
    await tusResumableUpload({
      supabaseUrl: cfg.url,
      anonKey: cfg.anonKey,
      authBearer: supabaseAccessToken,
      bucket,
      objectPath,
      file,
      mimeType,
      upsert: true,
      resumeKey: `${bucket}_${sanitizedName}_${file.size}_${sha256.slice(0, 12)}`,
      signal: options.signal,
      onProgress: options.onProgress,
    });
  } else {
    // Prefer server-signed direct upload URL if available (works cleanly for citizens, agents, and admins)
    const signed = await requestServerSignedUploadUrl({
      bucket,
      storagePath: objectPath,
      mimeType,
      sizeBytes: file.size,
      visibility,
      upsert: true,
      authBearer: options.authBearer,
      agentToken: options.agentToken,
    });

    if (signed?.signedUrl) {
      uploadMethod = 'signed-xhr';
      await xhrUploadSingleDirect({
        url: signed.signedUrl,
        method: 'PUT',
        file,
        headers: {
          'x-upsert': 'true',
        },
        signal: options.signal,
        onProgress: (loaded, total) => {
          const pct = Math.max(1, Math.min(99, Math.round((loaded / Math.max(1, total)) * 100)));
          options.onProgress?.({
            loaded,
            total,
            percentage: pct,
            stage: 'uploading',
            uploadMethod: 'signed-xhr',
          });
        },
      });
    } else if (useTus) {
      // Attempt TUS with active token or anon (for citizen dropbox folder if RLS permits)
      uploadMethod = 'tus-resumable';
      await tusResumableUpload({
        supabaseUrl: cfg.url,
        anonKey: cfg.anonKey,
        authBearer: supabaseAccessToken || cfg.anonKey,
        bucket,
        objectPath,
        file,
        mimeType,
        upsert: true,
        resumeKey: `${bucket}_${sanitizedName}_${file.size}_${sha256.slice(0, 12)}`,
        signal: options.signal,
        onProgress: options.onProgress,
      });
    } else {
      uploadMethod = 'direct-xhr';
      const encodedPath = encodeObjectPath(objectPath);
      const bearer = supabaseAccessToken || cfg.anonKey;
      await xhrUploadSingleDirect({
        url: `${cfg.url}/storage/v1/object/${bucket}/${encodedPath}`,
        method: 'POST',
        file,
        useFormData: false,
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${bearer}`,
          'Content-Type': mimeType,
          'x-upsert': 'true',
        },
        signal: options.signal,
        onProgress: (loaded, total) => {
          const pct = Math.max(1, Math.min(99, Math.round((loaded / Math.max(1, total)) * 100)));
          options.onProgress?.({
            loaded,
            total,
            percentage: pct,
            stage: 'uploading',
            uploadMethod: 'direct-xhr',
          });
        },
      });
    }
  }

  options.onProgress?.({
    loaded: file.size,
    total: file.size,
    percentage: 99,
    stage: 'verifying',
    uploadMethod,
  });

  const verifiedInBucket = await verifySupabaseObjectClient(
    bucket,
    objectPath,
    options.authBearer,
    options.agentToken
  );
  if (!verifiedInBucket) {
    throw new Error(
      `File upload finished transferring, but verification in Supabase bucket "${bucket}" failed. Confirm bucket and storage RLS policies.`
    );
  }

  const encodedPath = encodeObjectPath(objectPath);
  const publicUrl = `${cfg.url}/storage/v1/object/public/${bucket}/${encodedPath}`;
  const storageUrl = `${cfg.url}/storage/v1/object/${bucket}/${encodedPath}`;

  options.onProgress?.({
    loaded: file.size,
    total: file.size,
    percentage: 100,
    stage: 'registering',
    uploadMethod,
  });

  return {
    bucket,
    path: objectPath,
    publicUrl: bucket === 'portal-public-media' ? publicUrl : storageUrl,
    storageUrl,
    sizeBytes: file.size,
    mimeType,
    sha256,
    verifiedInBucket,
    uploadMethod,
  };
}

export async function uploadValidatedFileDirectToSupabase(
  file: Blob & { name?: string },
  options: {
    fileName: string;
    mimeType: string;
    visibility?: 'public' | 'private';
    category?: string;
    folder?: string;
    scopePrefix?: 'admin' | 'citizens' | 'agents';
    agentId?: string;
    authBearer?: string | null;
    agentToken?: string | null;
    signal?: AbortSignal;
    onProgress?: (progress: SupabaseUploadProgress) => void;
  }
): Promise<{
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  visibility: 'public' | 'private';
  cloudUrl: string;
  cloudPath: string;
  storageBucket: string;
  syncedToServer: boolean;
}> {
  const visibility = options.visibility || 'private';
  const uploaded = await uploadFileDirectToSupabaseStorage(file, {
    fileName: options.fileName,
    visibility,
    folder: options.folder || options.category || 'general',
    scopePrefix: options.scopePrefix || (options.authBearer ? 'admin' : options.agentToken ? 'agents' : 'citizens'),
    agentId: options.agentId,
    authBearer: options.authBearer,
    agentToken: options.agentToken,
    signal: options.signal,
    onProgress: options.onProgress,
  });

  const stageA: PreservedStageAUpload = {
    fileName: options.fileName,
    mimeType: options.mimeType || uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
    sha256: uploaded.sha256,
    visibility,
    category: options.category || 'general',
    folder: options.folder || 'General Archive',
    bucket: uploaded.bucket,
    storageBucket: uploaded.bucket,
    storagePath: uploaded.path,
    cloudPath: uploaded.path,
    cloudUrl: uploaded.publicUrl,
    agentId: options.agentId,
    authBearer: options.authBearer,
    agentToken: options.agentToken,
  };

  return await registerDirectSupabaseMetadata(stageA, options.signal);
}

export interface PreservedStageAUpload {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  visibility: 'public' | 'private';
  category: string;
  folder: string;
  bucket: string;
  storageBucket: string;
  storagePath: string;
  cloudPath: string;
  cloudUrl: string;
  agentId?: string;
  authBearer?: string | null;
  agentToken?: string | null;
}

export class SupabaseMetadataSyncError extends Error {
  public stageA: PreservedStageAUpload;
  public httpStatus?: number;
  public errorDetails?: string;

  constructor(message: string, stageA: PreservedStageAUpload, httpStatus?: number, errorDetails?: string) {
    super(message);
    this.name = 'SupabaseMetadataSyncError';
    this.stageA = stageA;
    this.httpStatus = httpStatus;
    this.errorDetails = errorDetails;
  }
}

export async function registerDirectSupabaseMetadata(
  stageA: PreservedStageAUpload,
  signal?: AbortSignal
): Promise<{
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  visibility: 'public' | 'private';
  cloudUrl: string;
  cloudPath: string;
  storageBucket: string;
  syncedToServer: boolean;
}> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'DanmajeAdminClient',
  };
  if (stageA.authBearer) {
    headers.Authorization = `Bearer ${stageA.authBearer}`;
  } else if (stageA.agentToken) {
    headers.Authorization = `Bearer ${stageA.agentToken}`;
    headers['X-Agent-Session'] = stageA.agentToken;
  }

  const regRes = await fetch('/api/uploads/register-supabase', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    signal,
    body: JSON.stringify({
      fileName: stageA.fileName,
      mimeType: stageA.mimeType,
      sizeBytes: stageA.sizeBytes,
      sha256: stageA.sha256,
      visibility: stageA.visibility,
      category: stageA.category,
      folder: stageA.folder,
      bucket: stageA.bucket,
      storageBucket: stageA.storageBucket,
      storagePath: stageA.storagePath,
      cloudPath: stageA.cloudPath,
      cloudUrl: stageA.cloudUrl,
      agentId: stageA.agentId,
    }),
  });

  const regData = await regRes.json().catch(() => ({}));
  if (!regRes.ok) {
    const rawMsg = (regData as { error?: string })?.error;
    const msg = rawMsg || `Failed to save upload record in PostgreSQL (HTTP ${regRes.status}).`;
    throw new SupabaseMetadataSyncError(msg, stageA, regRes.status, rawMsg);
  }

  return {
    id: String(regData.id),
    url: String(regData.url || `/api/files/${regData.id}`),
    originalName: String(regData.originalName || stageA.fileName),
    mimeType: String(regData.mimeType || stageA.mimeType),
    sizeBytes: Number(regData.sizeBytes || stageA.sizeBytes),
    sha256: String(regData.sha256 || stageA.sha256),
    visibility: stageA.visibility,
    cloudUrl: String(regData.cloudUrl || stageA.cloudUrl),
    cloudPath: String(regData.cloudPath || stageA.storagePath),
    storageBucket: stageA.bucket,
    syncedToServer: true,
  };
}

export async function createSupabaseSignedDownloadClient(
  bucket: string,
  storagePath: string,
  expiresInSeconds = 900
): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(storagePath.replace(/^\/+/, ''), expiresInSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

export async function deleteSupabaseObjectClient(
  bucket: string,
  storagePath: string
): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { error } = await supabase.storage.from(bucket).remove([storagePath.replace(/^\/+/, '')]);
    return !error;
  } catch {
    return false;
  }
}
