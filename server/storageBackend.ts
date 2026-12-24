import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';

export type StorageMode =
  | 'supabase'
  | 's3-object-storage'
  | 'vercel-blob'
  | 'persistent-disk'
  | 'ephemeral-tmp';

export interface StorageBackendHealth {
  mode: StorageMode;
  engineLabel: string;
  isDurable: boolean;
  deploymentTarget: 'vercel-serverless' | 'node-vps';
  dataDirLabel: string;
  remoteBucketOrStore: string | null;
  warning: string | null;
}

export interface RemoteBlobStreamResult {
  stream: NodeJS.ReadableStream;
  contentLength?: number;
  contentRange?: string;
  statusCode: number;
  contentType?: string;
}

interface S3Config {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  endpoint?: string;
  prefix: string;
  forcePathStyle: boolean;
}

interface VercelBlobConfig {
  token: string;
  apiBaseUrl: string;
  prefix: string;
}

function isServerlessRuntime(): boolean {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

export function resolvePersistentRootDir(): string {
  const explicitDir = (
    process.env.PERSISTENT_DATA_DIR ||
    process.env.DATA_DIR ||
    process.env.STORAGE_DIR ||
    ''
  ).trim();

  const candidates = explicitDir
    ? [path.resolve(explicitDir), path.join(process.cwd(), 'data'), path.join('/tmp', 'danmaje-data')]
    : isServerlessRuntime()
      ? [path.join('/tmp', 'danmaje-data')]
      : [path.join(process.cwd(), 'data'), path.join('/tmp', 'danmaje-data')];

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.write_probe_${process.pid}_${Date.now()}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch {
      // Try next writable directory
    }
  }
  return path.join('/tmp', 'danmaje-data');
}

export function getBundledDataDir(): string {
  return path.join(process.cwd(), 'data');
}

export function getS3ConfigFromEnv(): S3Config | null {
  const bucket = (process.env.S3_BUCKET || process.env.R2_BUCKET || '').trim();
  const accessKeyId = (process.env.S3_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.S3_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY || '').trim();
  if (!bucket || !accessKeyId || !secretAccessKey) return null;

  const endpoint = (process.env.S3_ENDPOINT || process.env.R2_ENDPOINT || '').trim() || undefined;
  const region = (process.env.S3_REGION || process.env.AWS_REGION || (endpoint ? 'auto' : 'us-east-1')).trim();
  const prefix = (process.env.S3_PREFIX || 'danmaje-vault').replace(/^\/+|\/+$/g, '');
  const forcePathStyle =
    process.env.S3_FORCE_PATH_STYLE === 'true' ||
    Boolean(endpoint);

  return {
    bucket,
    accessKeyId,
    secretAccessKey,
    region,
    endpoint,
    prefix,
    forcePathStyle,
  };
}

export function getVercelBlobConfigFromEnv(): VercelBlobConfig | null {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  if (!token) return null;
  const apiBaseUrl = (process.env.VERCEL_BLOB_API_URL || 'https://blob.vercel-storage.com').replace(/\/+$/g, '');
  const prefix = (process.env.BLOB_PREFIX || 'danmaje-vault').replace(/^\/+|\/+$/g, '');
  return { token, apiBaseUrl, prefix };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3Path(keyPath: string): string {
  return keyPath
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

class S3CompatibleClient {
  private readonly cfg: S3Config;

  constructor(cfg: S3Config) {
    this.cfg = cfg;
  }

  private buildUrlAndHost(key: string): { url: URL; canonicalUri: string; hostHeader: string } {
    const cleanKey = key.replace(/^\/+/, '');
    const prefixedKey = this.cfg.prefix ? `${this.cfg.prefix}/${cleanKey}` : cleanKey;

    if (this.cfg.endpoint) {
      const base = new URL(this.cfg.endpoint);
      const basePath = base.pathname.replace(/\/+$/g, '');
      if (this.cfg.forcePathStyle) {
        const canonicalUri = `${basePath}/${encodeRfc3986(this.cfg.bucket)}/${encodeS3Path(prefixedKey)}`;
        const url = new URL(base.origin + canonicalUri);
        return { url, canonicalUri, hostHeader: base.host };
      }
      const virtualHost = `${this.cfg.bucket}.${base.host}`;
      const canonicalUri = `${basePath}/${encodeS3Path(prefixedKey)}`;
      const url = new URL(`${base.protocol}//${virtualHost}${canonicalUri}`);
      return { url, canonicalUri, hostHeader: virtualHost };
    }

    const virtualHost = `${this.cfg.bucket}.s3.${this.cfg.region}.amazonaws.com`;
    const canonicalUri = `/${encodeS3Path(prefixedKey)}`;
    const url = new URL(`https://${virtualHost}${canonicalUri}`);
    return { url, canonicalUri, hostHeader: virtualHost };
  }

  private signHeaders(
    method: string,
    key: string,
    payloadHash: string,
    extraHeaders: Record<string, string> = {}
  ): { url: string; headers: Record<string, string> } {
    const { url, canonicalUri, hostHeader } = this.buildUrlAndHost(key);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);

    const headersLower: Record<string, string> = {
      host: hostHeader,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined && v !== '') {
        headersLower[k.toLowerCase()] = v.trim();
      }
    }

    const sortedKeys = Object.keys(headersLower).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersLower[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      method.toUpperCase(),
      canonicalUri,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.cfg.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const outgoingHeaders: Record<string, string> = {
      ...extraHeaders,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    };

    return { url: url.toString(), headers: outgoingHeaders };
  }

  public async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    const payloadHash = sha256Hex(body);
    const { url, headers } = this.signHeaders('PUT', key, payloadHash, {
      'content-type': contentType || 'application/octet-stream',
      'content-length': String(body.length),
    });
    const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(body) });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`S3 PUT ${key} failed (${res.status}): ${errText.slice(0, 200)}`);
    }
  }

  public async headObject(key: string): Promise<{ exists: boolean; contentLength?: number }> {
    const emptyHash = sha256Hex('');
    const { url, headers } = this.signHeaders('HEAD', key, emptyHash);
    const res = await fetch(url, { method: 'HEAD', headers });
    if (res.status === 404) return { exists: false };
    if (!res.ok) return { exists: false };
    const len = Number(res.headers.get('content-length') || 0);
    return { exists: true, contentLength: Number.isFinite(len) ? len : undefined };
  }

  public async getObjectBuffer(key: string): Promise<Buffer | null> {
    const emptyHash = sha256Hex('');
    const { url, headers } = this.signHeaders('GET', key, emptyHash);
    const res = await fetch(url, { method: 'GET', headers, cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`S3 GET ${key} failed (${res.status})`);
    }
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  }

  public async getObjectStream(key: string, rangeHeader?: string): Promise<RemoteBlobStreamResult | null> {
    const emptyHash = sha256Hex('');
    const extra: Record<string, string> = {};
    if (rangeHeader) extra.range = rangeHeader;
    const { url, headers } = this.signHeaders('GET', key, emptyHash, extra);
    const res = await fetch(url, { method: 'GET', headers });
    if (res.status === 404) return null;
    if (res.status === 416) {
      return {
        stream: Readable.from([]),
        statusCode: 416,
        contentRange: res.headers.get('content-range') || undefined,
      };
    }
    if (!res.ok || !res.body) {
      throw new Error(`S3 stream ${key} failed (${res.status})`);
    }
    const lenRaw = res.headers.get('content-length');
    return {
      stream: Readable.fromWeb(res.body as any),
      statusCode: res.status,
      contentLength: lenRaw ? Number(lenRaw) : undefined,
      contentRange: res.headers.get('content-range') || undefined,
      contentType: res.headers.get('content-type') || undefined,
    };
  }

  public async deleteObject(key: string): Promise<void> {
    const emptyHash = sha256Hex('');
    const { url, headers } = this.signHeaders('DELETE', key, emptyHash);
    const res = await fetch(url, { method: 'DELETE', headers });
    if (!res.ok && res.status !== 404 && res.status !== 204) {
      throw new Error(`S3 DELETE ${key} failed (${res.status})`);
    }
  }
}

class VercelBlobClient {
  private urlCache = new Map<string, string>();
  private readonly cfg: VercelBlobConfig;

  constructor(cfg: VercelBlobConfig) {
    this.cfg = cfg;
  }

  private fullPath(key: string): string {
    const clean = key.replace(/^\/+/, '');
    return this.cfg.prefix ? `${this.cfg.prefix}/${clean}` : clean;
  }

  public async putObject(key: string, body: Buffer, contentType: string): Promise<string> {
    const pathname = this.fullPath(key);
    const url = `${this.cfg.apiBaseUrl}/${encodeS3Path(pathname)}`;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${this.cfg.token}`,
        'x-api-version': '7',
        'x-allow-overwrite': '1',
        'x-add-random-suffix': '0',
        'x-content-type': contentType || 'application/octet-stream',
        'x-cache-control-max-age': key.startsWith('state/') ? '0' : '31536000',
      },
      body: new Uint8Array(body),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Vercel Blob PUT ${pathname} failed (${res.status}): ${errText.slice(0, 200)}`);
    }
    const json = (await res.json()) as { url?: string; downloadUrl?: string };
    const resolved = json.downloadUrl || json.url || '';
    if (resolved) {
      this.urlCache.set(pathname, resolved);
    }
    return resolved;
  }

  private async resolveDownloadUrl(key: string, bypassCache = false): Promise<string | null> {
    const pathname = this.fullPath(key);
    const shouldBypass = bypassCache || key.startsWith('state/');
    if (!shouldBypass) {
      const cached = this.urlCache.get(pathname);
      if (cached) return cached;
    }

    const listUrl = `${this.cfg.apiBaseUrl}?prefix=${encodeURIComponent(pathname)}&limit=5`;
    const res = await fetch(listUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${this.cfg.token}`,
        'x-api-version': '7',
        'Cache-Control': 'no-cache',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      blobs?: Array<{ pathname?: string; url?: string; downloadUrl?: string }>;
    };
    const exact = (data.blobs || []).find((b) => b.pathname === pathname);
    const foundUrl = exact?.downloadUrl || exact?.url || null;
    if (foundUrl && !key.startsWith('state/')) {
      this.urlCache.set(pathname, foundUrl);
    }
    return foundUrl;
  }

  public async headObject(key: string): Promise<{ exists: boolean }> {
    const resolved = await this.resolveDownloadUrl(key);
    return { exists: Boolean(resolved) };
  }

  public async getObjectBuffer(key: string): Promise<Buffer | null> {
    const isStateKey = key.startsWith('state/');
    const resolved = await this.resolveDownloadUrl(key, isStateKey);
    if (!resolved) return null;
    const res = await fetch(resolved, {
      cache: 'no-store',
      headers: isStateKey ? { 'Cache-Control': 'no-cache' } : undefined,
    });
    if (res.status === 404) {
      this.urlCache.delete(this.fullPath(key));
      return null;
    }
    if (!res.ok) {
      throw new Error(`Vercel Blob GET ${key} failed (${res.status})`);
    }
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  }

  public async getObjectStream(key: string, rangeHeader?: string): Promise<RemoteBlobStreamResult | null> {
    const resolved = await this.resolveDownloadUrl(key);
    if (!resolved) return null;
    const res = await fetch(resolved, {
      headers: rangeHeader ? { Range: rangeHeader } : undefined,
    });
    if (res.status === 404) {
      this.urlCache.delete(this.fullPath(key));
      return null;
    }
    if (res.status === 416) {
      return {
        stream: Readable.from([]),
        statusCode: 416,
        contentRange: res.headers.get('content-range') || undefined,
      };
    }
    if (!res.ok || !res.body) {
      throw new Error(`Vercel Blob stream ${key} failed (${res.status})`);
    }
    const lenRaw = res.headers.get('content-length');
    return {
      stream: Readable.fromWeb(res.body as any),
      statusCode: res.status,
      contentLength: lenRaw ? Number(lenRaw) : undefined,
      contentRange: res.headers.get('content-range') || undefined,
      contentType: res.headers.get('content-type') || undefined,
    };
  }

  public async deleteObject(key: string): Promise<void> {
    const pathname = this.fullPath(key);
    const resolved = await this.resolveDownloadUrl(key);
    if (!resolved) return;
    const res = await fetch(`${this.cfg.apiBaseUrl}/delete`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.cfg.token}`,
        'x-api-version': '7',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ urls: [resolved] }),
    });
    this.urlCache.delete(pathname);
    if (!res.ok && res.status !== 404) {
      throw new Error(`Vercel Blob DELETE ${pathname} failed (${res.status})`);
    }
  }
}

class StorageBackendManager {
  private rootDir = resolvePersistentRootDir();
  private s3: S3CompatibleClient | null = null;
  private vercelBlob: VercelBlobClient | null = null;
  private pendingWrites = new Set<Promise<void>>();
  private hydrationPromise: Promise<void> | null = null;
  private hydratedOnce = false;
  private lastHydratedAt = 0;
  private lastRemoteHashes = new Map<string, string>();
  private readonly stateSyncTtlMs = 4000;
  private hydrationListeners: Array<(changedKeys?: string[]) => void> = [];

  constructor() {
    this.refreshConfig();
  }

  public refreshConfig(): void {
    this.rootDir = resolvePersistentRootDir();
    const s3Cfg = getS3ConfigFromEnv();
    const vbCfg = getVercelBlobConfigFromEnv();
    this.s3 = s3Cfg ? new S3CompatibleClient(s3Cfg) : null;
    this.vercelBlob = !this.s3 && vbCfg ? new VercelBlobClient(vbCfg) : null;
  }

  public getRootDir(): string {
    return this.rootDir;
  }

  public getUploadsDir(): string {
    return path.join(this.rootDir, 'uploads');
  }

  public getBlobsDir(): string {
    return path.join(this.getUploadsDir(), 'blobs');
  }

  public getStagingDir(): string {
    return path.join(this.getUploadsDir(), '.staging');
  }

  public getBackupsDir(): string {
    return path.join(this.rootDir, 'backups');
  }

  public getStoreFilePath(fileName: string): string {
    return path.join(this.rootDir, fileName);
  }

  public isRemoteEnabled(): boolean {
    return Boolean(this.s3 || this.vercelBlob);
  }

  public getHealth(): StorageBackendHealth {
    const deploymentTarget: 'vercel-serverless' | 'node-vps' = isServerlessRuntime()
      ? 'vercel-serverless'
      : 'node-vps';

    if (this.s3) {
      const cfg = getS3ConfigFromEnv()!;
      return {
        mode: 's3-object-storage',
        engineLabel: `S3/R2 Cloud Object Storage (${cfg.bucket}) + Local Read Cache`,
        isDurable: true,
        deploymentTarget,
        dataDirLabel: this.rootDir,
        remoteBucketOrStore: `${cfg.bucket} (${cfg.region})`,
        warning: null,
      };
    }

    if (this.vercelBlob) {
      return {
        mode: 'vercel-blob',
        engineLabel: 'Vercel Blob Persistent Cloud Storage + CAS Deduplication',
        isDurable: true,
        deploymentTarget,
        dataDirLabel: this.rootDir,
        remoteBucketOrStore: 'vercel-blob-store',
        warning: null,
      };
    }

    if (!isServerlessRuntime()) {
      return {
        mode: 'persistent-disk',
        engineLabel: 'Persistent Host Disk CAS Vault (O(1) Streaming + Byte-Range)',
        isDurable: true,
        deploymentTarget,
        dataDirLabel: this.rootDir,
        remoteBucketOrStore: null,
        warning: null,
      };
    }

    return {
      mode: 'ephemeral-tmp',
      engineLabel: 'Serverless Ephemeral /tmp Cache (Non-Durable Across Cold Redeploys)',
      isDurable: false,
      deploymentTarget,
      dataDirLabel: this.rootDir,
      remoteBucketOrStore: null,
      warning:
        'Running on Vercel serverless without external cloud object storage. Configure BLOB_READ_WRITE_TOKEN (Vercel Blob) or S3_BUCKET + S3_ACCESS_KEY_ID + S3_SECRET_ACCESS_KEY (Cloudflare R2 / AWS S3) in environment variables so large uploads survive cold starts and redeployments.',
    };
  }

  public registerHydrationListener(listener: (changedKeys?: string[]) => void): void {
    this.hydrationListeners.push(listener);
  }

  private trackWrite(promise: Promise<void>): Promise<void> {
    this.pendingWrites.add(promise);
    const wrapped = promise.finally(() => {
      this.pendingWrites.delete(promise);
    });
    return wrapped;
  }

  public async flushPendingWrites(): Promise<void> {
    while (this.pendingWrites.size > 0) {
      const batch = Array.from(this.pendingWrites);
      await Promise.allSettled(batch);
    }
  }

  public enqueueRemotePut(key: string, body: Buffer | string, contentType = 'application/octet-stream'): Promise<void> {
    if (!this.s3 && !this.vercelBlob) return Promise.resolve();
    const buf = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body;
    const p = (async () => {
      if (this.s3) {
        await this.s3.putObject(key, buf, contentType);
      } else if (this.vercelBlob) {
        await this.vercelBlob.putObject(key, buf, contentType);
      }
    })().catch((err) => {
      console.warn(`[StorageBackend] Remote write warning for ${key}:`, err instanceof Error ? err.message : err);
    });
    return this.trackWrite(p);
  }

  public async putObjectStrict(key: string, body: Buffer, contentType = 'application/octet-stream'): Promise<void> {
    if (this.s3) {
      await this.s3.putObject(key, body, contentType);
      return;
    }
    if (this.vercelBlob) {
      await this.vercelBlob.putObject(key, body, contentType);
      return;
    }
  }

  public async getObjectBufferRemote(key: string): Promise<Buffer | null> {
    if (this.s3) return this.s3.getObjectBuffer(key);
    if (this.vercelBlob) return this.vercelBlob.getObjectBuffer(key);
    return null;
  }

  public async getObjectStreamRemote(key: string, rangeHeader?: string): Promise<RemoteBlobStreamResult | null> {
    if (this.s3) return this.s3.getObjectStream(key, rangeHeader);
    if (this.vercelBlob) return this.vercelBlob.getObjectStream(key, rangeHeader);
    return null;
  }

  public async hasObjectRemote(key: string): Promise<boolean> {
    if (this.s3) {
      const h = await this.s3.headObject(key);
      return h.exists;
    }
    if (this.vercelBlob) {
      const h = await this.vercelBlob.headObject(key);
      return h.exists;
    }
    return false;
  }

  public async deleteObjectRemote(key: string): Promise<void> {
    try {
      if (this.s3) await this.s3.deleteObject(key);
      else if (this.vercelBlob) await this.vercelBlob.deleteObject(key);
    } catch (err) {
      console.warn(`[StorageBackend] Remote delete warning for ${key}:`, err instanceof Error ? err.message : err);
    }
  }

  public writeLocalAtomic(filePath: string, content: Buffer | string, mode = 0o600): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, content, { mode });
    fs.renameSync(tmp, filePath);
  }

  public writeStateFile(localFilePath: string, remoteStateKey: string, serializedJson: string): void {
    try {
      this.writeLocalAtomic(localFilePath, serializedJson, 0o600);
    } catch {
      // Non-fatal in read-only runtimes
    }
    const remoteKey = `state/${remoteStateKey}`;
    this.lastRemoteHashes.set(remoteKey, sha256Hex(serializedJson));
    if (this.isRemoteEnabled()) {
      void this.enqueueRemotePut(remoteKey, serializedJson, 'application/json');
    }
  }

  private getStateTargets(): Array<{ stateName: string; remoteKey: string; localPath: string }> {
    return [
      { stateName: 'uploads-index.json', remoteKey: 'state/uploads-index.json', localPath: path.join(this.getUploadsDir(), 'index.json') },
      { stateName: 'app-store.json', remoteKey: 'state/app-store.json', localPath: this.getStoreFilePath('app-store.json') },
      { stateName: 'auth-store.json', remoteKey: 'state/auth-store.json', localPath: this.getStoreFilePath('auth-store.json') },
      { stateName: 'election-store.json', remoteKey: 'state/election-store.json', localPath: this.getStoreFilePath('election-store.json') },
    ];
  }

  private async pullRemoteTargets(
    targets: Array<{ stateName: string; remoteKey: string; localPath: string }>
  ): Promise<string[]> {
    // Ensure any local queued writes finish before pulling remote state
    await this.flushPendingWrites();
    const changedKeys: string[] = [];

    await Promise.all(
      targets.map(async ({ stateName, remoteKey, localPath }) => {
        try {
          const buf = await this.getObjectBufferRemote(remoteKey);
          if (!buf || buf.length === 0) return;
          const remoteHash = sha256Hex(buf);
          // Verify JSON integrity before updating local store
          JSON.parse(buf.toString('utf-8'));
          let localHash = '';
          try {
            if (fs.existsSync(localPath)) {
              localHash = sha256Hex(fs.readFileSync(localPath));
            }
          } catch {
            // Ignore local read error
          }
          this.lastRemoteHashes.set(remoteKey, remoteHash);
          if (localHash !== remoteHash) {
            this.writeLocalAtomic(localPath, buf, 0o600);
            changedKeys.push(stateName);
          }
        } catch {
          // Keep existing local copy if remote copy is missing or invalid
        }
      })
    );

    if (changedKeys.length > 0) {
      for (const listener of this.hydrationListeners) {
        try {
          listener(changedKeys);
        } catch {
          // Ignore reload listener error
        }
      }
    }
    return changedKeys;
  }

  public async refreshStateNow(
    stateName?: 'election-store.json' | 'auth-store.json' | 'app-store.json' | 'uploads-index.json'
  ): Promise<boolean> {
    if (!this.isRemoteEnabled()) return false;
    const allTargets = this.getStateTargets();
    const targets = stateName ? allTargets.filter((t) => t.stateName === stateName) : allTargets;
    const changed = await this.pullRemoteTargets(targets);
    if (!stateName) {
      this.hydratedOnce = true;
      this.lastHydratedAt = Date.now();
    }
    return changed.length > 0;
  }

  public async ensureRemoteHydrated(options?: { force?: boolean; minIntervalMs?: number }): Promise<void> {
    if (!this.isRemoteEnabled()) return;
    const minIntervalMs = options?.minIntervalMs ?? this.stateSyncTtlMs;
    const isFresh = this.hydratedOnce && !options?.force && Date.now() - this.lastHydratedAt < minIntervalMs;
    if (isFresh) return;
    if (this.hydrationPromise) return this.hydrationPromise;

    this.hydrationPromise = (async () => {
      await this.pullRemoteTargets(this.getStateTargets());
      this.hydratedOnce = true;
      this.lastHydratedAt = Date.now();
    })().finally(() => {
      this.hydrationPromise = null;
    });

    return this.hydrationPromise;
  }

  public resetHydrationStateForTests(): void {
    this.hydratedOnce = false;
    this.lastHydratedAt = 0;
    this.lastRemoteHashes.clear();
    this.hydrationPromise = null;
    this.refreshConfig();
  }
}

export const storageBackend = new StorageBackendManager();
