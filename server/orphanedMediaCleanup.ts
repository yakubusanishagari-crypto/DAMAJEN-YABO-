import {
  getSupabaseEnvConfig,
  isSupabaseAdminConfigured,
  recordPersistenceError,
  supabaseRestRequest,
} from './supabaseClient.ts';
import {
  deleteSupabaseVaultAssetRow,
  parseSupabaseStorageUrl,
} from './supabaseStorage.ts';
import { syncPortalSettingToSupabase } from './supabaseDb.ts';
import { createVerifiedDeleteBackup, recordLiveDeletionOutcome } from './recycleBin.ts';

export const CLEANUP_BACKUP_TABLE = 'media_vault_assets_cleanup_backup_20261228';
export const CLEANUP_METADATA_TABLE = 'media_vault_assets';
export const CLEANUP_BUCKET = 'media-vault';
export const CLEANUP_STATE_SETTING_KEY = 'orphaned_agent_media_cleanup_state';
export const EXPECTED_BACKUP_RECORD_COUNT = 19;

export const PROTECTED_STORAGE_PREFIXES = [
  'admin-gallery',
  'admin-news',
  'admin-project',
  'citizens/citizen-dossiers',
  'legislative-docs',
  'public',
  'recycle-bin-archive',
] as const;

export class CleanupConfigError extends Error {
  readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'CleanupConfigError';
  }
}

export class CleanupBadRequestError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'CleanupBadRequestError';
  }
}

export class CleanupConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'CleanupConflictError';
  }
}

export interface BackupMediaRecord {
  id: string;
  storage_bucket: string;
  storage_path: string;
  original_name?: string | null;
  category?: string | null;
  folder?: string | null;
  size_bytes?: number | null;
  owner_agent_id?: string | null;
  created_at?: string | null;
}

export interface PathValidationResult {
  ok: boolean;
  reason?: 'WRONG_BUCKET' | 'INVALID_PATH' | 'PROTECTED_PATH';
  detail?: string;
}

export interface StrictObjectCheckResult {
  ok: boolean;
  exists: boolean | null;
  status?: number;
  sizeBytes?: number;
  contentType?: string;
  error?: string;
}

export interface StrictDeleteResult {
  ok: boolean;
  alreadyMissing: boolean;
  status?: number;
  error?: string;
}

export type PreviewItemStatus =
  | 'READY'
  | 'STORAGE_MISSING_METADATA_PRESENT'
  | 'STORAGE_PRESENT_METADATA_MISSING'
  | 'ALREADY_CLEANED'
  | 'BLOCKED_WRONG_BUCKET'
  | 'BLOCKED_PROTECTED_PATH'
  | 'BLOCKED_INVALID_PATH'
  | 'BLOCKED_REFERENCED'
  | 'ERROR';

export interface CleanupPreviewItem {
  id: string;
  storageBucket: string;
  storagePath: string;
  originalName: string | null;
  category: string | null;
  sizeBytes: number | null;
  storageExists: boolean | null;
  metadataExists: boolean;
  references: string[];
  status: PreviewItemStatus;
  detail: string;
}

export type ExecutionItemStatus =
  | 'DELETED'
  | 'ALREADY_MISSING_CLEANED'
  | 'SKIPPED_ALREADY_CLEAN'
  | 'BLOCKED'
  | 'FAILED';

export interface CleanupExecutionItem {
  id: string;
  storageBucket: string;
  storagePath: string;
  originalName: string | null;
  storageStatus: 'DELETED' | 'ALREADY_MISSING' | 'STILL_EXISTS' | 'ERROR' | 'NOT_ATTEMPTED';
  metadataStatus: 'DELETED' | 'ALREADY_MISSING' | 'RETAINED' | 'ERROR' | 'NOT_ATTEMPTED';
  status: ExecutionItemStatus;
  detail: string;
  error: string | null;
  timestamp: string;
}

export interface CleanupActivityLogEntry {
  id: string;
  runId: string;
  timestamp: string;
  actorEmail: string;
  actorRole: string;
  action: 'EXECUTE' | 'RETRY_FAILED' | 'VERIFY';
  recordId?: string;
  storagePath?: string;
  status: 'SUCCESS' | 'PARTIAL' | 'SKIPPED' | 'BLOCKED' | 'FAILED';
  message: string;
}

export interface StoredCleanupState {
  lastCleanupDate: string | null;
  lastRunId: string | null;
  lastActorEmail: string | null;
  totalBackupRecords: number;
  filesSuccessfullyDeleted: number;
  filesAlreadyMissing: number;
  metadataSuccessfullyDeleted: number;
  failedDeletions: number;
  blockedDeletions: number;
  remainingFiles: number;
  lastItems: CleanupExecutionItem[];
  activityLog: CleanupActivityLogEntry[];
  lastVerification: CleanupVerificationResult | null;
}

export interface CleanupPreviewResponse {
  configured: true;
  backupTable: string;
  targetMetadataTable: string;
  targetBucket: string;
  expectedBackupCount: number;
  totalBackupRecords: number;
  eligibleToDeleteCount: number;
  readyCount: number;
  storageMissingMetadataPresentCount: number;
  storagePresentMetadataMissingCount: number;
  alreadyCleanedCount: number;
  blockedCount: number;
  errorCount: number;
  remainingFiles: number;
  items: CleanupPreviewItem[];
  savedState: StoredCleanupState;
  checkedAt: string;
}

export interface CleanupExecutionResponse {
  runId: string;
  startedAt: string;
  finishedAt: string;
  dryRun: false;
  totalBackupRecords: number;
  requestedCount: number;
  filesSuccessfullyDeleted: number;
  filesAlreadyMissing: number;
  metadataSuccessfullyDeleted: number;
  skippedAlreadyClean: number;
  blockedDeletions: number;
  failedDeletions: number;
  remainingFiles: number;
  failedIds: string[];
  items: CleanupExecutionItem[];
  savedState: StoredCleanupState;
}

export interface CleanupVerificationItem {
  id: string;
  storageBucket: string;
  storagePath: string;
  bucketAllowed: boolean;
  pathSafe: boolean;
  storageExists: boolean | null;
  storageCheckOk: boolean;
  metadataExists: boolean;
  verified: boolean;
  detail: string;
}

export interface CleanupVerificationResult {
  verified: boolean;
  checkedAt: string;
  backupTable: string;
  targetMetadataTable: string;
  targetBucket: string;
  expectedBackupCount: number;
  backupRecordCount: number;
  backupCountMatchesExpected: boolean;
  storageRemainingCount: number;
  storageErrorCount: number;
  metadataRemainingCount: number;
  unrelatedMediaPreservedCount: number;
  items: CleanupVerificationItem[];
}

interface MediaVaultRow {
  id: string;
  storage_bucket: string | null;
  storage_path: string | null;
  cloud_url: string | null;
  owner_agent_id: string | null;
  original_name?: string | null;
  category?: string | null;
  folder?: string | null;
  size_bytes?: number | null;
  created_at?: string | null;
}

interface ActiveReferenceContext {
  metadataById: Map<string, MediaVaultRow>;
  allMetadataRows: MediaVaultRow[];
  activeAgentIds: Set<string>;
  urlEntries: Array<{ source: string; recordId: string; value: string }>;
  ec8aStoragePaths: Array<{ recordId: string; value: string }>;
}

const MAX_ACTIVITY_LOG_ENTRIES = 250;
let cleanupRunInProgress = false;
let cachedCleanupState: StoredCleanupState | null = null;

function defaultCleanupState(): StoredCleanupState {
  return {
    lastCleanupDate: null,
    lastRunId: null,
    lastActorEmail: null,
    totalBackupRecords: 0,
    filesSuccessfullyDeleted: 0,
    filesAlreadyMissing: 0,
    metadataSuccessfullyDeleted: 0,
    failedDeletions: 0,
    blockedDeletions: 0,
    remainingFiles: 0,
    lastItems: [],
    activityLog: [],
    lastVerification: null,
  };
}

export function isCleanupRunInProgress(): boolean {
  return cleanupRunInProgress;
}

export function assertSupabaseCleanupConfigured(): void {
  if (!isSupabaseAdminConfigured()) {
    throw new CleanupConfigError(
      'Supabase server credentials (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) are not configured on this server runtime.'
    );
  }
}

export function validateCleanupCandidatePath(
  bucket: string | null | undefined,
  storagePath: string | null | undefined
): PathValidationResult {
  const normalizedBucket = typeof bucket === 'string' ? bucket.trim() : '';
  if (normalizedBucket !== CLEANUP_BUCKET) {
    return {
      ok: false,
      reason: 'WRONG_BUCKET',
      detail: `Bucket "${normalizedBucket || '(empty)'}" is not allowed. Only "${CLEANUP_BUCKET}" is permitted.`,
    };
  }

  if (typeof storagePath !== 'string' || storagePath.length === 0) {
    return {
      ok: false,
      reason: 'INVALID_PATH',
      detail: 'Storage path is empty or invalid.',
    };
  }

  if (storagePath !== storagePath.trim()) {
    return {
      ok: false,
      reason: 'INVALID_PATH',
      detail: 'Storage path contains leading or trailing whitespace.',
    };
  }

  if (storagePath.startsWith('/') || storagePath.endsWith('/')) {
    return {
      ok: false,
      reason: 'INVALID_PATH',
      detail: 'Storage path must reference an exact object without leading or trailing slashes.',
    };
  }

  if (
    storagePath.includes('\\') ||
    storagePath.includes('*') ||
    storagePath.includes('?') ||
    storagePath.includes('#') ||
    storagePath.includes('//') ||
    /[\u0000-\u001f\u007f]/.test(storagePath) ||
    /%2e|%2f|%5c|%00/i.test(storagePath)
  ) {
    return {
      ok: false,
      reason: 'INVALID_PATH',
      detail: 'Storage path contains disallowed wildcard, traversal, control, or encoded characters.',
    };
  }

  const segments = storagePath.split('/');
  if (segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..')) {
    return {
      ok: false,
      reason: 'INVALID_PATH',
      detail: 'Storage path contains empty or relative traversal segments.',
    };
  }

  const lowerPath = storagePath.toLowerCase();
  for (const prefix of PROTECTED_STORAGE_PREFIXES) {
    if (lowerPath === prefix || lowerPath.startsWith(`${prefix}/`)) {
      return {
        ok: false,
        reason: 'PROTECTED_PATH',
        detail: `Storage path is inside protected prefix "${prefix}" and can never be deleted by this tool.`,
      };
    }
  }

  return { ok: true };
}

function encodeExactStoragePath(storagePath: string): string {
  return storagePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function isSupabaseNotFoundBody(status: number, bodyText: string): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  let parsed: { statusCode?: string | number; error?: string; message?: string } = {};
  try {
    parsed = JSON.parse(bodyText) as typeof parsed;
  } catch {
    return /not[_ ]?found|nosuchkey/i.test(bodyText);
  }
  const codeStr = String(parsed.statusCode ?? '');
  const msg = `${parsed.error ?? ''} ${parsed.message ?? ''}`.trim();
  return codeStr === '404' || /not[_ ]?found|nosuchkey|object not found/i.test(msg);
}

async function selectTableColumns<T = Record<string, unknown>>(
  table: string,
  columns: string,
  extraQuery = ''
): Promise<T[]> {
  assertSupabaseCleanupConfigured();
  const suffix = extraQuery ? (extraQuery.startsWith('&') ? extraQuery : `&${extraQuery}`) : '';
  const allRows: T[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const res = await supabaseRestRequest(
      `/rest/v1/${table}?select=${encodeURIComponent(columns).replace(/%2C/g, ',')}${suffix}&limit=${pageSize}&offset=${offset}`,
      {
        method: 'GET',
        useServiceRole: true,
        timeoutMs: 15000,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      recordPersistenceError({
        operation: 'SELECT',
        table,
        status: res.status,
        message: errText || `HTTP ${res.status}`,
      });
      throw new Error(`Failed reading ${table} (HTTP ${res.status}): ${errText.slice(0, 240)}`);
    }
    const batch = (await res.json()) as T[];
    if (!Array.isArray(batch)) {
      throw new Error(`Unexpected response format reading ${table}.`);
    }
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

export async function fetchBackupRecordsForCleanup(): Promise<BackupMediaRecord[]> {
  assertSupabaseCleanupConfigured();
  const rows = await selectTableColumns<Record<string, unknown>>(
    CLEANUP_BACKUP_TABLE,
    'id,storage_bucket,storage_path'
  );

  return rows.map((row) => ({
    id: String(row.id ?? '').trim(),
    storage_bucket: String(row.storage_bucket ?? '').trim(),
    storage_path: String(row.storage_path ?? ''),
    original_name: typeof row.original_name === 'string' ? row.original_name : null,
    category: typeof row.category === 'string' ? row.category : null,
    folder: typeof row.folder === 'string' ? row.folder : null,
    size_bytes: typeof row.size_bytes === 'number' ? row.size_bytes : null,
    owner_agent_id: typeof row.owner_agent_id === 'string' ? row.owner_agent_id : null,
    created_at: typeof row.created_at === 'string' ? row.created_at : null,
  }));
}

async function fetchMetadataRowByIdStrict(
  id: string
): Promise<{ ok: true; row: MediaVaultRow | null } | { ok: false; error: string }> {
  try {
    const res = await supabaseRestRequest(
      `/rest/v1/${CLEANUP_METADATA_TABLE}?id=eq.${encodeURIComponent(id)}&select=id,storage_bucket,storage_path,cloud_url,owner_agent_id,original_name,category,folder,size_bytes,created_at&limit=1`,
      { method: 'GET', useServiceRole: true, timeoutMs: 12000 }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `Metadata check failed (HTTP ${res.status}): ${errText.slice(0, 180)}` };
    }
    const rows = (await res.json()) as MediaVaultRow[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: true, row: null };
    }
    return { ok: true, row: rows[0] };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error verifying metadata row.',
    };
  }
}

async function checkObjectPresenceViaList(
  bucket: string,
  storagePath: string
): Promise<StrictObjectCheckResult> {
  const lastSlash = storagePath.lastIndexOf('/');
  const prefix = lastSlash > 0 ? storagePath.substring(0, lastSlash) : '';
  const fileName = lastSlash > 0 ? storagePath.substring(lastSlash + 1) : storagePath;

  const listRes = await supabaseRestRequest(`/storage/v1/object/list/${bucket}`, {
    method: 'POST',
    body: JSON.stringify({ prefix, limit: 100, search: fileName }),
    useServiceRole: true,
    timeoutMs: 12000,
  });

  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => '');
    return {
      ok: false,
      exists: null,
      status: listRes.status,
      error: `Storage list check failed (HTTP ${listRes.status}): ${errText.slice(0, 180)}`,
    };
  }

  const items = (await listRes.json()) as Array<{
    name?: string;
    metadata?: { size?: number; mimetype?: string };
  }>;
  if (!Array.isArray(items)) {
    return {
      ok: false,
      exists: null,
      status: listRes.status,
      error: 'Storage list endpoint returned an invalid payload.',
    };
  }

  const match = items.find((item) => item && item.name === fileName);
  if (match) {
    return {
      ok: true,
      exists: true,
      status: listRes.status,
      sizeBytes: match.metadata?.size,
      contentType: match.metadata?.mimetype,
    };
  }
  return { ok: true, exists: false, status: listRes.status };
}

export async function checkStorageObjectExistsStrict(
  bucket: string,
  storagePath: string
): Promise<StrictObjectCheckResult> {
  assertSupabaseCleanupConfigured();
  const validation = validateCleanupCandidatePath(bucket, storagePath);
  if (!validation.ok) {
    return {
      ok: false,
      exists: null,
      error: validation.detail || 'Invalid bucket or storage path.',
    };
  }

  const encodedPath = encodeExactStoragePath(storagePath);

  try {
    const infoRes = await supabaseRestRequest(
      `/storage/v1/object/info/${bucket}/${encodedPath}`,
      {
        method: 'GET',
        useServiceRole: true,
        timeoutMs: 12000,
      }
    );

    if (infoRes.ok) {
      const info = (await infoRes.json().catch(() => ({}))) as {
        size?: number;
        content_type?: string;
        metadata?: { size?: number; mimetype?: string };
      };
      return {
        ok: true,
        exists: true,
        status: infoRes.status,
        sizeBytes: info.size ?? info.metadata?.size,
        contentType: info.content_type ?? info.metadata?.mimetype,
      };
    }

    const infoBody = await infoRes.text().catch(() => '');

    if (isSupabaseNotFoundBody(infoRes.status, infoBody)) {
      // Double-check exact listing to rule out stale info routing while honoring explicit 404.
      const listCheck: StrictObjectCheckResult = await checkObjectPresenceViaList(
        bucket,
        storagePath
      ).catch(
        (err): StrictObjectCheckResult => ({
          ok: false,
          exists: null,
          error: err instanceof Error ? err.message : 'List check failed.',
        })
      );
      if (listCheck.ok) {
        return listCheck;
      }
      if (infoRes.status === 404 && listCheck.status === 404) {
        return { ok: true, exists: false, status: 404 };
      }
      return {
        ok: false,
        exists: null,
        status: listCheck.status ?? infoRes.status,
        error: listCheck.error || `Unable to confirm absence of "${storagePath}".`,
      };
    }

    if (infoRes.status === 405) {
      const headRes = await supabaseRestRequest(
        `/storage/v1/object/${bucket}/${encodedPath}`,
        {
          method: 'HEAD',
          useServiceRole: true,
          timeoutMs: 12000,
        }
      );
      if (headRes.ok) {
        const len = Number(headRes.headers.get('content-length') || 0);
        return {
          ok: true,
          exists: true,
          status: headRes.status,
          sizeBytes: Number.isFinite(len) && len > 0 ? len : undefined,
          contentType: headRes.headers.get('content-type') || undefined,
        };
      }
      if (headRes.status === 404) {
        return checkObjectPresenceViaList(bucket, storagePath);
      }
      return {
        ok: false,
        exists: null,
        status: headRes.status,
        error: `Storage HEAD check failed (HTTP ${headRes.status}).`,
      };
    }

    return {
      ok: false,
      exists: null,
      status: infoRes.status,
      error: `Storage info check failed (HTTP ${infoRes.status}): ${infoBody.slice(0, 180)}`,
    };
  } catch (err) {
    return {
      ok: false,
      exists: null,
      error: err instanceof Error ? err.message : 'Network error checking Storage object.',
    };
  }
}

export async function deleteExactStorageObjectStrict(
  bucket: string,
  storagePath: string
): Promise<StrictDeleteResult> {
  assertSupabaseCleanupConfigured();
  const validation = validateCleanupCandidatePath(bucket, storagePath);
  if (!validation.ok) {
    return {
      ok: false,
      alreadyMissing: false,
      error: validation.detail || 'Refused to delete disallowed bucket or path.',
    };
  }

  const encodedPath = encodeExactStoragePath(storagePath);

  try {
    const res = await supabaseRestRequest(
      `/storage/v1/object/${bucket}/${encodedPath}`,
      {
        method: 'DELETE',
        useServiceRole: true,
        timeoutMs: 15000,
      }
    );

    if (res.ok) {
      return { ok: true, alreadyMissing: false, status: res.status };
    }

    const errText = await res.text().catch(() => '');
    if (isSupabaseNotFoundBody(res.status, errText)) {
      return { ok: true, alreadyMissing: true, status: res.status };
    }

    let parsedMsg = errText || `HTTP ${res.status}`;
    let parsedCode: string | null = null;
    try {
      const parsed = JSON.parse(errText) as { error?: string; message?: string };
      parsedCode = parsed.error || null;
      parsedMsg = parsed.message || parsed.error || parsedMsg;
    } catch {}

    recordPersistenceError({
      operation: 'DELETE',
      table: `storage.objects:${bucket}`,
      recordId: storagePath,
      status: res.status,
      code: parsedCode,
      message: parsedMsg,
    });

    return {
      ok: false,
      alreadyMissing: false,
      status: res.status,
      error: `Storage delete failed (HTTP ${res.status}): ${parsedMsg}`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error deleting Storage object.';
    recordPersistenceError({
      operation: 'DELETE',
      table: `storage.objects:${bucket}`,
      recordId: storagePath,
      status: 500,
      message,
    });
    return {
      ok: false,
      alreadyMissing: false,
      error: message,
    };
  }
}

function urlReferencesRecord(
  rawUrl: string | null | undefined,
  record: BackupMediaRecord
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  // Direct exact match to storage path
  if (trimmed === record.storage_path || trimmed === `/${record.storage_path}`) {
    return true;
  }

  // Parsed Supabase Storage URL check
  const parsed = parseSupabaseStorageUrl(trimmed);
  if (parsed && parsed.bucket === record.storage_bucket && parsed.storagePath === record.storage_path) {
    return true;
  }

  // Internal proxy URL referencing media asset ID
  const encodedId = encodeURIComponent(record.id);
  if (
    record.id &&
    (trimmed.includes(`/api/uploads/${record.id}`) ||
      trimmed.includes(`/api/uploads/${encodedId}`) ||
      trimmed.includes(`/api/media/${record.id}`) ||
      trimmed.includes(`/api/media/${encodedId}`))
  ) {
    return true;
  }

  // Boundary-checked substring for signed or custom URLs embedding exact path
  const encodedPath = encodeExactStoragePath(record.storage_path);
  const needleCandidates = [record.storage_path, encodedPath];
  for (const needle of needleCandidates) {
    let idx = trimmed.indexOf(needle);
    while (idx !== -1) {
      const charBefore = idx === 0 ? '/' : trimmed[idx - 1];
      const endIdx = idx + needle.length;
      const charAfter = endIdx >= trimmed.length ? '' : trimmed[endIdx];
      const validBefore = charBefore === '/' || charBefore === '=' || charBefore === ':';
      const validAfter = charAfter === '' || charAfter === '?' || charAfter === '#' || charAfter === '&';
      if (validBefore && validAfter) {
        return true;
      }
      idx = trimmed.indexOf(needle, idx + 1);
    }
  }

  return false;
}

async function loadActiveReferenceContext(): Promise<ActiveReferenceContext> {
  const [
    metadataRows,
    agentRows,
    idCardRows,
    reportRows,
    ec8aRows,
    legislativeRows,
    programRows,
    newsRows,
    galleryRows,
    applicationRows,
    partyRows,
  ] = await Promise.all([
    selectTableColumns<MediaVaultRow>(
      CLEANUP_METADATA_TABLE,
      'id,storage_bucket,storage_path,cloud_url,owner_agent_id,original_name,category,folder,size_bytes,created_at'
    ),
    selectTableColumns<{ id?: string; passport_photo_url?: string | null }>(
      'polling_unit_agents',
      'id,passport_photo_url'
    ),
    selectTableColumns<{ id?: string; passport_photo_url?: string | null }>(
      'agent_id_cards',
      'id,passport_photo_url'
    ),
    selectTableColumns<{ id?: string; ec8a_photo_url?: string | null }>(
      'election_reports',
      'id,ec8a_photo_url'
    ),
    selectTableColumns<{ id?: string; file_url?: string | null; storage_path?: string | null }>(
      'ec8a_documents',
      'id,file_url,storage_path'
    ),
    selectTableColumns<{ id?: string; document_url?: string | null }>(
      'legislative_records',
      'id,document_url'
    ),
    selectTableColumns<{ id?: string; image_url?: string | null }>(
      'empowerment_programs',
      'id,image_url'
    ),
    selectTableColumns<{ id?: string; image_url?: string | null; video_url?: string | null }>(
      'news_articles',
      'id,image_url,video_url'
    ),
    selectTableColumns<{ id?: string; image_url?: string | null; video_url?: string | null }>(
      'gallery_items',
      'id,image_url,video_url'
    ),
    selectTableColumns<{ id?: string; passport_photo_url?: string | null }>(
      'program_applications',
      'id,passport_photo_url'
    ),
    selectTableColumns<{ id?: string; logo_url?: string | null }>(
      'political_parties',
      'id,logo_url'
    ),
  ]);

  const metadataById = new Map<string, MediaVaultRow>();
  for (const row of metadataRows) {
    if (row.id) metadataById.set(String(row.id), row);
  }

  const activeAgentIds = new Set<string>();
  const urlEntries: ActiveReferenceContext['urlEntries'] = [];
  const ec8aStoragePaths: ActiveReferenceContext['ec8aStoragePaths'] = [];

  for (const row of agentRows) {
    const id = String(row.id || '').trim();
    if (id) activeAgentIds.add(id);
    if (row.passport_photo_url) {
      urlEntries.push({ source: 'polling_unit_agents', recordId: id, value: row.passport_photo_url });
    }
  }
  for (const row of idCardRows) {
    const id = String(row.id || '').trim();
    if (row.passport_photo_url) {
      urlEntries.push({ source: 'agent_id_cards', recordId: id, value: row.passport_photo_url });
    }
  }
  for (const row of reportRows) {
    const id = String(row.id || '').trim();
    if (row.ec8a_photo_url) {
      urlEntries.push({ source: 'election_reports', recordId: id, value: row.ec8a_photo_url });
    }
  }
  for (const row of ec8aRows) {
    const id = String(row.id || '').trim();
    if (row.file_url) {
      urlEntries.push({ source: 'ec8a_documents.file_url', recordId: id, value: row.file_url });
    }
    if (row.storage_path) {
      ec8aStoragePaths.push({ recordId: id, value: row.storage_path });
    }
  }
  for (const row of legislativeRows) {
    if (row.document_url) {
      urlEntries.push({ source: 'legislative_records', recordId: String(row.id || ''), value: row.document_url });
    }
  }
  for (const row of programRows) {
    if (row.image_url) {
      urlEntries.push({ source: 'empowerment_programs', recordId: String(row.id || ''), value: row.image_url });
    }
  }
  for (const row of newsRows) {
    const id = String(row.id || '');
    if (row.image_url) urlEntries.push({ source: 'news_articles.image_url', recordId: id, value: row.image_url });
    if (row.video_url) urlEntries.push({ source: 'news_articles.video_url', recordId: id, value: row.video_url });
  }
  for (const row of galleryRows) {
    const id = String(row.id || '');
    if (row.image_url) urlEntries.push({ source: 'gallery_items.image_url', recordId: id, value: row.image_url });
    if (row.video_url) urlEntries.push({ source: 'gallery_items.video_url', recordId: id, value: row.video_url });
  }
  for (const row of applicationRows) {
    if (row.passport_photo_url) {
      urlEntries.push({ source: 'program_applications', recordId: String(row.id || ''), value: row.passport_photo_url });
    }
  }
  for (const row of partyRows) {
    if (row.logo_url) {
      urlEntries.push({ source: 'political_parties', recordId: String(row.id || ''), value: row.logo_url });
    }
  }

  return {
    metadataById,
    allMetadataRows: metadataRows,
    activeAgentIds,
    urlEntries,
    ec8aStoragePaths,
  };
}

function findActiveReferences(
  record: BackupMediaRecord,
  context: ActiveReferenceContext
): string[] {
  const refs: string[] = [];

  // 1. Check other metadata rows in public.media_vault_assets
  for (const row of context.allMetadataRows) {
    if (String(row.id) === record.id) continue;
    const rowBucket = String(row.storage_bucket || '').trim();
    const rowPath = String(row.storage_path || '').trim();
    if (rowBucket === record.storage_bucket && rowPath === record.storage_path) {
      refs.push(`media_vault_assets:${row.id}`);
      continue;
    }
    if (row.cloud_url && urlReferencesRecord(row.cloud_url, record)) {
      refs.push(`media_vault_assets:${row.id} (cloud_url)`);
    }
  }

  // 2. Check if the metadata row itself still belongs to an active polling unit agent
  const ownMeta = context.metadataById.get(record.id);
  if (ownMeta?.owner_agent_id && context.activeAgentIds.has(String(ownMeta.owner_agent_id))) {
    refs.push(`active_owner_agent:${ownMeta.owner_agent_id}`);
  }

  // 3. Check EC8A document storage_path exact matches
  for (const ec8a of context.ec8aStoragePaths) {
    const clean = ec8a.value.trim().replace(/^\/+/, '');
    if (clean === record.storage_path) {
      refs.push(`ec8a_documents:${ec8a.recordId}`);
    }
  }

  // 4. Check URL references across active portal and election tables
  for (const entry of context.urlEntries) {
    if (urlReferencesRecord(entry.value, record)) {
      refs.push(`${entry.source}:${entry.recordId}`);
    }
  }

  return Array.from(new Set(refs));
}

export async function getStoredCleanupState(): Promise<StoredCleanupState> {
  if (!isSupabaseAdminConfigured()) {
    return cachedCleanupState ?? defaultCleanupState();
  }
  try {
    const res = await supabaseRestRequest(
      `/rest/v1/portal_settings?key=eq.${encodeURIComponent(CLEANUP_STATE_SETTING_KEY)}&select=payload&limit=1`,
      { method: 'GET', useServiceRole: true, timeoutMs: 8000 }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ payload?: unknown }>;
      if (Array.isArray(rows) && rows[0]?.payload && typeof rows[0].payload === 'object') {
        cachedCleanupState = {
          ...defaultCleanupState(),
          ...(rows[0].payload as Partial<StoredCleanupState>),
          activityLog: Array.isArray((rows[0].payload as StoredCleanupState).activityLog)
            ? (rows[0].payload as StoredCleanupState).activityLog
            : [],
          lastItems: Array.isArray((rows[0].payload as StoredCleanupState).lastItems)
            ? (rows[0].payload as StoredCleanupState).lastItems
            : [],
        };
        return cachedCleanupState;
      }
    }
  } catch {
    // Fall back to in-memory cache if settings read times out
  }
  return cachedCleanupState ?? defaultCleanupState();
}

async function persistCleanupState(state: StoredCleanupState, actorEmail: string): Promise<void> {
  const normalized: StoredCleanupState = {
    ...state,
    activityLog: state.activityLog.slice(0, MAX_ACTIVITY_LOG_ENTRIES),
  };
  cachedCleanupState = normalized;
  if (isSupabaseAdminConfigured()) {
    await syncPortalSettingToSupabase(CLEANUP_STATE_SETTING_KEY, normalized, actorEmail).catch(
      (err) => {
        console.warn('[orphaned-media-cleanup] Failed persisting cleanup state to portal_settings:', err);
      }
    );
  }
}

export function getCleanupConfigurationStatus() {
  const cfg = getSupabaseEnvConfig();
  return {
    configured: isSupabaseAdminConfigured(),
    supabaseUrlConfigured: Boolean(cfg.url),
    serviceRoleConfigured: Boolean(cfg.serviceRoleKey),
    backupTable: CLEANUP_BACKUP_TABLE,
    targetMetadataTable: CLEANUP_METADATA_TABLE,
    targetBucket: CLEANUP_BUCKET,
    expectedBackupCount: EXPECTED_BACKUP_RECORD_COUNT,
    protectedPrefixes: [...PROTECTED_STORAGE_PREFIXES],
    runInProgress: cleanupRunInProgress,
  };
}

export async function previewOrphanedAgentMediaCleanup(): Promise<CleanupPreviewResponse> {
  assertSupabaseCleanupConfigured();

  const [backupRecords, refContext, savedState] = await Promise.all([
    fetchBackupRecordsForCleanup(),
    loadActiveReferenceContext(),
    getStoredCleanupState(),
  ]);

  const items: CleanupPreviewItem[] = [];

  for (const record of backupRecords) {
    const ownMeta = refContext.metadataById.get(record.id) ?? null;
    const metadataExists = Boolean(ownMeta);
    const baseItem = {
      id: record.id,
      storageBucket: record.storage_bucket,
      storagePath: record.storage_path,
      originalName: ownMeta?.original_name ?? record.original_name ?? null,
      category: ownMeta?.category ?? record.category ?? null,
      sizeBytes: typeof ownMeta?.size_bytes === 'number' ? ownMeta.size_bytes : record.size_bytes ?? null,
    };

    const validation = validateCleanupCandidatePath(record.storage_bucket, record.storage_path);
    if (!validation.ok) {
      items.push({
        ...baseItem,
        storageExists: null,
        metadataExists,
        references: [],
        status:
          validation.reason === 'WRONG_BUCKET'
            ? 'BLOCKED_WRONG_BUCKET'
            : validation.reason === 'PROTECTED_PATH'
            ? 'BLOCKED_PROTECTED_PATH'
            : 'BLOCKED_INVALID_PATH',
        detail: validation.detail || 'Blocked by safety validation.',
      });
      continue;
    }

    const references = findActiveReferences(record, refContext);
    if (references.length > 0) {
      items.push({
        ...baseItem,
        storageExists: null,
        metadataExists,
        references,
        status: 'BLOCKED_REFERENCED',
        detail: `Referenced by active record(s): ${references.join(', ')}`,
      });
      continue;
    }

    const storageCheck = await checkStorageObjectExistsStrict(
      record.storage_bucket,
      record.storage_path
    );
    if (!storageCheck.ok) {
      items.push({
        ...baseItem,
        storageExists: null,
        metadataExists,
        references: [],
        status: 'ERROR',
        detail: storageCheck.error || 'Failed to verify object existence in Storage.',
      });
      continue;
    }

    const storageExists = Boolean(storageCheck.exists);
    if (storageExists && metadataExists) {
      items.push({
        ...baseItem,
        storageExists: true,
        metadataExists: true,
        references: [],
        status: 'READY',
        detail: 'Confirmed in Storage and metadata vault with zero active references.',
      });
    } else if (!storageExists && metadataExists) {
      items.push({
        ...baseItem,
        storageExists: false,
        metadataExists: true,
        references: [],
        status: 'STORAGE_MISSING_METADATA_PRESENT',
        detail: 'Storage object is already missing; metadata row can be cleaned safely.',
      });
    } else if (storageExists && !metadataExists) {
      items.push({
        ...baseItem,
        storageExists: true,
        metadataExists: false,
        references: [],
        status: 'STORAGE_PRESENT_METADATA_MISSING',
        detail: 'Metadata row already removed; Storage object still remains and can be deleted.',
      });
    } else {
      items.push({
        ...baseItem,
        storageExists: false,
        metadataExists: false,
        references: [],
        status: 'ALREADY_CLEANED',
        detail: 'Both Storage object and metadata record are already absent.',
      });
    }
  }

  const readyCount = items.filter((i) => i.status === 'READY').length;
  const storageMissingMetadataPresentCount = items.filter(
    (i) => i.status === 'STORAGE_MISSING_METADATA_PRESENT'
  ).length;
  const storagePresentMetadataMissingCount = items.filter(
    (i) => i.status === 'STORAGE_PRESENT_METADATA_MISSING'
  ).length;
  const alreadyCleanedCount = items.filter((i) => i.status === 'ALREADY_CLEANED').length;
  const blockedCount = items.filter((i) => i.status.startsWith('BLOCKED_')).length;
  const errorCount = items.filter((i) => i.status === 'ERROR').length;
  const eligibleToDeleteCount =
    readyCount + storageMissingMetadataPresentCount + storagePresentMetadataMissingCount;
  const remainingFiles = items.filter((i) => i.status !== 'ALREADY_CLEANED').length;

  return {
    configured: true,
    backupTable: CLEANUP_BACKUP_TABLE,
    targetMetadataTable: CLEANUP_METADATA_TABLE,
    targetBucket: CLEANUP_BUCKET,
    expectedBackupCount: EXPECTED_BACKUP_RECORD_COUNT,
    totalBackupRecords: backupRecords.length,
    eligibleToDeleteCount,
    readyCount,
    storageMissingMetadataPresentCount,
    storagePresentMetadataMissingCount,
    alreadyCleanedCount,
    blockedCount,
    errorCount,
    remainingFiles,
    items,
    savedState,
    checkedAt: new Date().toISOString(),
  };
}

export async function executeOrphanedAgentMediaCleanup(params: {
  ids?: string[];
  confirm: boolean;
  isRetry?: boolean;
  actorEmail: string;
  actorRole: string;
}): Promise<CleanupExecutionResponse> {
  assertSupabaseCleanupConfigured();

  if (params.confirm !== true) {
    throw new CleanupBadRequestError(
      'Explicit administrator confirmation (confirm: true) is required before deleting orphaned agent media.'
    );
  }

  if (cleanupRunInProgress) {
    throw new CleanupConflictError(
      'Another orphaned media cleanup operation is currently running. Please wait for it to finish.'
    );
  }

  cleanupRunInProgress = true;
  const startedAt = new Date().toISOString();
  const runId = `cleanup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    const backupRecords = await fetchBackupRecordsForCleanup();
    const backupById = new Map<string, BackupMediaRecord>();
    for (const rec of backupRecords) {
      if (rec.id) backupById.set(rec.id, rec);
    }

    let targetRecords: BackupMediaRecord[];
    if (params.ids !== undefined) {
      if (!Array.isArray(params.ids) || params.ids.length === 0) {
        throw new CleanupBadRequestError('Requested IDs list must be a non-empty array of strings.');
      }
      const uniqueIds: string[] = [];
      const seen = new Set<string>();
      for (const rawId of params.ids) {
        const cleanId = typeof rawId === 'string' ? rawId.trim() : '';
        if (!cleanId) {
          throw new CleanupBadRequestError('Every requested cleanup ID must be a non-empty string.');
        }
        if (!backupById.has(cleanId)) {
          throw new CleanupBadRequestError(
            `ID "${cleanId}" does not exist in backup table ${CLEANUP_BACKUP_TABLE}. Refusing to process.`
          );
        }
        if (!seen.has(cleanId)) {
          seen.add(cleanId);
          uniqueIds.push(cleanId);
        }
      }
      targetRecords = uniqueIds.map((id) => backupById.get(id)!);
    } else {
      targetRecords = backupRecords;
    }

    const refContext = await loadActiveReferenceContext();
    const previousState = await getStoredCleanupState();
    const previousItemMap = new Map<string, CleanupExecutionItem>();
    for (const item of previousState.lastItems) {
      previousItemMap.set(item.id, item);
    }

    const runItems: CleanupExecutionItem[] = [];
    const newLogs: CleanupActivityLogEntry[] = [];
    const actionLabel: 'EXECUTE' | 'RETRY_FAILED' = params.isRetry ? 'RETRY_FAILED' : 'EXECUTE';

    for (const record of targetRecords) {
      const nowIso = new Date().toISOString();
      const ownMeta = refContext.metadataById.get(record.id) ?? null;
      const originalName = ownMeta?.original_name ?? record.original_name ?? null;

      // 1. Validate bucket & exact object path
      const validation = validateCleanupCandidatePath(record.storage_bucket, record.storage_path);
      if (!validation.ok) {
        const item: CleanupExecutionItem = {
          id: record.id,
          storageBucket: record.storage_bucket,
          storagePath: record.storage_path,
          originalName,
          storageStatus: 'NOT_ATTEMPTED',
          metadataStatus: 'RETAINED',
          status: 'BLOCKED',
          detail: validation.detail || 'Blocked by safety validation.',
          error: validation.detail || 'Blocked by safety validation.',
          timestamp: nowIso,
        };
        runItems.push(item);
        newLogs.push({
          id: `${runId}-${record.id}`,
          runId,
          timestamp: nowIso,
          actorEmail: params.actorEmail,
          actorRole: params.actorRole,
          action: actionLabel,
          recordId: record.id,
          storagePath: record.storage_path,
          status: 'BLOCKED',
          message: item.detail,
        });
        continue;
      }

      // 2. Check active references across media vault and all election/portal tables
      const references = findActiveReferences(record, refContext);
      if (references.length > 0) {
        const msg = `Blocked because object is referenced by active record(s): ${references.join(', ')}`;
        const item: CleanupExecutionItem = {
          id: record.id,
          storageBucket: record.storage_bucket,
          storagePath: record.storage_path,
          originalName,
          storageStatus: 'NOT_ATTEMPTED',
          metadataStatus: 'RETAINED',
          status: 'BLOCKED',
          detail: msg,
          error: msg,
          timestamp: nowIso,
        };
        runItems.push(item);
        newLogs.push({
          id: `${runId}-${record.id}`,
          runId,
          timestamp: nowIso,
          actorEmail: params.actorEmail,
          actorRole: params.actorRole,
          action: actionLabel,
          recordId: record.id,
          storagePath: record.storage_path,
          status: 'BLOCKED',
          message: msg,
        });
        continue;
      }

      // 3. Strictly check whether Storage object currently exists
      const preCheck = await checkStorageObjectExistsStrict(
        record.storage_bucket,
        record.storage_path
      );
      if (!preCheck.ok) {
        const msg = preCheck.error || 'Failed to verify object existence in Storage before deletion.';
        const item: CleanupExecutionItem = {
          id: record.id,
          storageBucket: record.storage_bucket,
          storagePath: record.storage_path,
          originalName,
          storageStatus: 'ERROR',
          metadataStatus: ownMeta ? 'RETAINED' : 'ALREADY_MISSING',
          status: 'FAILED',
          detail: 'Aborted deletion because Storage existence check failed. Metadata was NOT deleted.',
          error: msg,
          timestamp: nowIso,
        };
        runItems.push(item);
        newLogs.push({
          id: `${runId}-${record.id}`,
          runId,
          timestamp: nowIso,
          actorEmail: params.actorEmail,
          actorRole: params.actorRole,
          action: actionLabel,
          recordId: record.id,
          storagePath: record.storage_path,
          status: 'FAILED',
          message: msg,
        });
        continue;
      }

      let cleanupBackupEntryId: string | null = null;
      if (preCheck.exists || ownMeta) {
        try {
          const primaryRow: Record<string, unknown> = ownMeta
            ? { ...(ownMeta as unknown as Record<string, unknown>) }
            : {
                id: record.id,
                storage_bucket: record.storage_bucket,
                storage_path: record.storage_path,
                original_name: originalName,
                category: record.category || 'agent-media',
                folder: record.folder || 'Election & Agents',
                size_bytes: record.size_bytes || 0,
                owner_agent_id: record.owner_agent_id || null,
                created_at: record.created_at || nowIso,
              };
          const createdBackup = await createVerifiedDeleteBackup({
            moduleKey: 'media_vault',
            sourceTable: CLEANUP_METADATA_TABLE,
            sourceRecordId: record.id,
            recordTitle: originalName || record.storage_path || record.id,
            recordSummary: `Orphaned agent media cleanup (${record.storage_bucket}/${record.storage_path}) from ${CLEANUP_BACKUP_TABLE}.`,
            actor: { email: params.actorEmail, role: params.actorRole },
            deletionReason: `Orphaned Agent Media Storage Cleanup (${CLEANUP_BACKUP_TABLE})`,
            primaryRowSnapshot: primaryRow,
            storeSnapshot: { meta: primaryRow },
            mediaItemsToArchive: [
              {
                uploadId: record.id,
                storageBucket: record.storage_bucket,
                storagePath: record.storage_path,
                originalName: originalName || undefined,
                sizeBytes: Number(record.size_bytes || ownMeta?.size_bytes || 0),
                meta: primaryRow,
              },
            ],
            allowMissingMediaBytes: !preCheck.exists,
            legacyBackupTable: CLEANUP_BACKUP_TABLE,
            legacyBackupId: record.id,
          });
          cleanupBackupEntryId = createdBackup.id;
        } catch (backupErr) {
          const msg =
            backupErr instanceof Error
              ? backupErr.message
              : 'Failed to create and verify pre-delete archive backup.';
          const item: CleanupExecutionItem = {
            id: record.id,
            storageBucket: record.storage_bucket,
            storagePath: record.storage_path,
            originalName,
            storageStatus: preCheck.exists ? 'ERROR' : 'ALREADY_MISSING',
            metadataStatus: ownMeta ? 'RETAINED' : 'ALREADY_MISSING',
            status: 'FAILED',
            detail: 'Aborted deletion because pre-delete Recycle Bin archive backup failed. Live Storage and metadata were NOT deleted.',
            error: msg,
            timestamp: nowIso,
          };
          runItems.push(item);
          newLogs.push({
            id: `${runId}-${record.id}`,
            runId,
            timestamp: nowIso,
            actorEmail: params.actorEmail,
            actorRole: params.actorRole,
            action: actionLabel,
            recordId: record.id,
            storagePath: record.storage_path,
            status: 'FAILED',
            message: msg,
          });
          continue;
        }
      }

      let storageStatus: CleanupExecutionItem['storageStatus'] = 'ALREADY_MISSING';

      if (preCheck.exists) {
        // 4. Delete exact Storage object via Supabase Storage API
        const deleteRes = await deleteExactStorageObjectStrict(
          record.storage_bucket,
          record.storage_path
        );
        if (!deleteRes.ok) {
          const msg = deleteRes.error || 'Supabase Storage delete request failed.';
          const item: CleanupExecutionItem = {
            id: record.id,
            storageBucket: record.storage_bucket,
            storagePath: record.storage_path,
            originalName,
            storageStatus: 'ERROR',
            metadataStatus: ownMeta ? 'RETAINED' : 'ALREADY_MISSING',
            status: 'FAILED',
            detail: 'Storage deletion failed; metadata record was intentionally preserved for retry.',
            error: msg,
            timestamp: nowIso,
          };
          runItems.push(item);
          newLogs.push({
            id: `${runId}-${record.id}`,
            runId,
            timestamp: nowIso,
            actorEmail: params.actorEmail,
            actorRole: params.actorRole,
            action: actionLabel,
            recordId: record.id,
            storagePath: record.storage_path,
            status: 'FAILED',
            message: msg,
          });
          continue;
        }

        // 5. Verify Storage object no longer exists
        const postCheck = await checkStorageObjectExistsStrict(
          record.storage_bucket,
          record.storage_path
        );
        if (!postCheck.ok) {
          const msg =
            postCheck.error ||
            'Could not verify object absence after Storage deletion. Metadata was NOT deleted.';
          const item: CleanupExecutionItem = {
            id: record.id,
            storageBucket: record.storage_bucket,
            storagePath: record.storage_path,
            originalName,
            storageStatus: 'ERROR',
            metadataStatus: ownMeta ? 'RETAINED' : 'ALREADY_MISSING',
            status: 'FAILED',
            detail: 'Post-delete Storage verification failed; metadata record retained for safety.',
            error: msg,
            timestamp: nowIso,
          };
          runItems.push(item);
          newLogs.push({
            id: `${runId}-${record.id}`,
            runId,
            timestamp: nowIso,
            actorEmail: params.actorEmail,
            actorRole: params.actorRole,
            action: actionLabel,
            recordId: record.id,
            storagePath: record.storage_path,
            status: 'FAILED',
            message: msg,
          });
          continue;
        }

        if (postCheck.exists) {
          const msg = 'Storage object still exists after delete call. Metadata was NOT deleted.';
          const item: CleanupExecutionItem = {
            id: record.id,
            storageBucket: record.storage_bucket,
            storagePath: record.storage_path,
            originalName,
            storageStatus: 'STILL_EXISTS',
            metadataStatus: ownMeta ? 'RETAINED' : 'ALREADY_MISSING',
            status: 'FAILED',
            detail: msg,
            error: msg,
            timestamp: nowIso,
          };
          runItems.push(item);
          newLogs.push({
            id: `${runId}-${record.id}`,
            runId,
            timestamp: nowIso,
            actorEmail: params.actorEmail,
            actorRole: params.actorRole,
            action: actionLabel,
            recordId: record.id,
            storagePath: record.storage_path,
            status: 'FAILED',
            message: msg,
          });
          continue;
        }

        storageStatus = deleteRes.alreadyMissing ? 'ALREADY_MISSING' : 'DELETED';
      }

      // 6. ONLY after Storage absence is strictly verified, delete metadata row from public.media_vault_assets
      const metaCheckBefore = await fetchMetadataRowByIdStrict(record.id);
      if (!metaCheckBefore.ok) {
        const item: CleanupExecutionItem = {
          id: record.id,
          storageBucket: record.storage_bucket,
          storagePath: record.storage_path,
          originalName,
          storageStatus,
          metadataStatus: 'ERROR',
          status: 'FAILED',
          detail: 'Storage object verified absent, but metadata verification failed.',
          error: metaCheckBefore.error,
          timestamp: nowIso,
        };
        runItems.push(item);
        newLogs.push({
          id: `${runId}-${record.id}`,
          runId,
          timestamp: nowIso,
          actorEmail: params.actorEmail,
          actorRole: params.actorRole,
          action: actionLabel,
          recordId: record.id,
          storagePath: record.storage_path,
          status: 'FAILED',
          message: metaCheckBefore.error,
        });
        continue;
      }

      let metadataStatus: CleanupExecutionItem['metadataStatus'] = 'ALREADY_MISSING';

      if (metaCheckBefore.row) {
        try {
          await deleteSupabaseVaultAssetRow(record.id);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Failed deleting metadata row from media_vault_assets.';
          const item: CleanupExecutionItem = {
            id: record.id,
            storageBucket: record.storage_bucket,
            storagePath: record.storage_path,
            originalName,
            storageStatus,
            metadataStatus: 'ERROR',
            status: 'FAILED',
            detail: 'Storage object removed/absent, but metadata row deletion failed. Safe to retry.',
            error: msg,
            timestamp: nowIso,
          };
          runItems.push(item);
          newLogs.push({
            id: `${runId}-${record.id}`,
            runId,
            timestamp: nowIso,
            actorEmail: params.actorEmail,
            actorRole: params.actorRole,
            action: actionLabel,
            recordId: record.id,
            storagePath: record.storage_path,
            status: 'FAILED',
            message: msg,
          });
          continue;
        }

        const metaCheckAfter = await fetchMetadataRowByIdStrict(record.id);
        if (!metaCheckAfter.ok || metaCheckAfter.row !== null) {
          const msg = !metaCheckAfter.ok
            ? metaCheckAfter.error
            : 'Metadata row still exists in media_vault_assets after delete request.';
          const item: CleanupExecutionItem = {
            id: record.id,
            storageBucket: record.storage_bucket,
            storagePath: record.storage_path,
            originalName,
            storageStatus,
            metadataStatus: 'ERROR',
            status: 'FAILED',
            detail: 'Metadata deletion could not be verified. Safe to retry.',
            error: msg,
            timestamp: nowIso,
          };
          runItems.push(item);
          newLogs.push({
            id: `${runId}-${record.id}`,
            runId,
            timestamp: nowIso,
            actorEmail: params.actorEmail,
            actorRole: params.actorRole,
            action: actionLabel,
            recordId: record.id,
            storagePath: record.storage_path,
            status: 'FAILED',
            message: msg,
          });
          continue;
        }

        metadataStatus = 'DELETED';
      }

      let status: ExecutionItemStatus;
      let detail: string;
      let logStatus: CleanupActivityLogEntry['status'];

      if (storageStatus === 'DELETED') {
        status = 'DELETED';
        detail =
          metadataStatus === 'DELETED'
            ? 'Permanently deleted exact Storage object and metadata record (both verified absent).'
            : 'Permanently deleted exact Storage object (verified absent; metadata was already removed).';
        logStatus = 'SUCCESS';
      } else if (metadataStatus === 'DELETED') {
        status = 'ALREADY_MISSING_CLEANED';
        detail =
          'Storage object was already missing; removed corresponding metadata record (verified absent).';
        logStatus = 'SUCCESS';
      } else {
        status = 'SKIPPED_ALREADY_CLEAN';
        detail = 'Both Storage object and metadata record were already absent.';
        logStatus = 'SKIPPED';
      }

      if (cleanupBackupEntryId) {
        await recordLiveDeletionOutcome({
          entryId: cleanupBackupEntryId,
          actor: { email: params.actorEmail, role: params.actorRole },
          moduleKey: 'media_vault',
          sourceTable: CLEANUP_METADATA_TABLE,
          sourceRecordId: record.id,
          succeeded: true,
        }).catch(() => undefined);
      }

      runItems.push({
        id: record.id,
        storageBucket: record.storage_bucket,
        storagePath: record.storage_path,
        originalName,
        storageStatus,
        metadataStatus,
        status,
        detail,
        error: null,
        timestamp: nowIso,
      });

      newLogs.push({
        id: `${runId}-${record.id}`,
        runId,
        timestamp: nowIso,
        actorEmail: params.actorEmail,
        actorRole: params.actorRole,
        action: actionLabel,
        recordId: record.id,
        storagePath: record.storage_path,
        status: logStatus,
        message: detail,
      });
    }

    // Merge updated run items back with previous items when retrying a subset
    const mergedItemMap = new Map<string, CleanupExecutionItem>(previousItemMap);
    for (const item of runItems) {
      mergedItemMap.set(item.id, item);
    }
    const allTrackedItems = backupRecords
      .map((rec) => mergedItemMap.get(rec.id))
      .filter((item): item is CleanupExecutionItem => Boolean(item));

    const filesSuccessfullyDeleted = allTrackedItems.filter((i) => i.storageStatus === 'DELETED').length;
    const filesAlreadyMissing = allTrackedItems.filter(
      (i) => i.storageStatus === 'ALREADY_MISSING'
    ).length;
    const metadataSuccessfullyDeleted = allTrackedItems.filter(
      (i) => i.metadataStatus === 'DELETED'
    ).length;
    const failedDeletions = allTrackedItems.filter((i) => i.status === 'FAILED').length;
    const blockedDeletions = allTrackedItems.filter((i) => i.status === 'BLOCKED').length;
    const skippedAlreadyClean = runItems.filter((i) => i.status === 'SKIPPED_ALREADY_CLEAN').length;
    const remainingFiles = backupRecords.filter((rec) => {
      const tracked = mergedItemMap.get(rec.id);
      if (!tracked) return true;
      return tracked.status === 'FAILED' || tracked.status === 'BLOCKED';
    }).length;
    const failedIds = allTrackedItems.filter((i) => i.status === 'FAILED').map((i) => i.id);

    const finishedAt = new Date().toISOString();
    const summaryLog: CleanupActivityLogEntry = {
      id: `${runId}-summary`,
      runId,
      timestamp: finishedAt,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: actionLabel,
      status:
        failedDeletions > 0 || blockedDeletions > 0
          ? filesSuccessfullyDeleted > 0 || metadataSuccessfullyDeleted > 0
            ? 'PARTIAL'
            : 'FAILED'
          : 'SUCCESS',
      message: `${params.isRetry ? 'Retry' : 'Cleanup'} finished: ${runItems.filter((i) => i.storageStatus === 'DELETED').length} file(s) deleted, ${runItems.filter((i) => i.metadataStatus === 'DELETED').length} metadata row(s) deleted, ${runItems.filter((i) => i.status === 'FAILED').length} failed, ${runItems.filter((i) => i.status === 'BLOCKED').length} blocked, ${remainingFiles} remaining.`,
    };

    const nextState: StoredCleanupState = {
      lastCleanupDate: finishedAt,
      lastRunId: runId,
      lastActorEmail: params.actorEmail,
      totalBackupRecords: backupRecords.length,
      filesSuccessfullyDeleted,
      filesAlreadyMissing,
      metadataSuccessfullyDeleted,
      failedDeletions,
      blockedDeletions,
      remainingFiles,
      lastItems: allTrackedItems,
      activityLog: [summaryLog, ...newLogs, ...previousState.activityLog].slice(
        0,
        MAX_ACTIVITY_LOG_ENTRIES
      ),
      lastVerification: previousState.lastVerification,
    };

    await persistCleanupState(nextState, params.actorEmail);

    return {
      runId,
      startedAt,
      finishedAt,
      dryRun: false,
      totalBackupRecords: backupRecords.length,
      requestedCount: targetRecords.length,
      filesSuccessfullyDeleted,
      filesAlreadyMissing,
      metadataSuccessfullyDeleted,
      skippedAlreadyClean,
      blockedDeletions,
      failedDeletions,
      remainingFiles,
      failedIds,
      items: runItems,
      savedState: nextState,
    };
  } finally {
    cleanupRunInProgress = false;
  }
}

export async function verifyOrphanedAgentMediaCleanup(params?: {
  actorEmail?: string;
  actorRole?: string;
}): Promise<CleanupVerificationResult> {
  assertSupabaseCleanupConfigured();

  const [backupRecords, allMetadataRows, previousState] = await Promise.all([
    fetchBackupRecordsForCleanup(),
    selectTableColumns<MediaVaultRow>(
      CLEANUP_METADATA_TABLE,
      'id,storage_bucket,storage_path'
    ),
    getStoredCleanupState(),
  ]);

  const backupIds = new Set(backupRecords.map((r) => r.id));
  const metadataById = new Map(allMetadataRows.map((row) => [String(row.id), row]));
  const unrelatedMediaPreservedCount = allMetadataRows.filter(
    (row) => !backupIds.has(String(row.id))
  ).length;

  const items: CleanupVerificationItem[] = [];
  let storageRemainingCount = 0;
  let storageErrorCount = 0;
  let metadataRemainingCount = 0;

  for (const record of backupRecords) {
    const validation = validateCleanupCandidatePath(record.storage_bucket, record.storage_path);
    const bucketAllowed = record.storage_bucket === CLEANUP_BUCKET;
    const pathSafe = validation.ok;
    const metadataExists = metadataById.has(record.id);
    if (metadataExists) metadataRemainingCount++;

    if (!pathSafe) {
      storageErrorCount++;
      items.push({
        id: record.id,
        storageBucket: record.storage_bucket,
        storagePath: record.storage_path,
        bucketAllowed,
        pathSafe: false,
        storageExists: null,
        storageCheckOk: false,
        metadataExists,
        verified: false,
        detail: validation.detail || 'Blocked by path/bucket safety policy.',
      });
      continue;
    }

    const storageCheck = await checkStorageObjectExistsStrict(
      record.storage_bucket,
      record.storage_path
    );
    if (!storageCheck.ok) {
      storageErrorCount++;
    } else if (storageCheck.exists) {
      storageRemainingCount++;
    }

    const verified = storageCheck.ok && storageCheck.exists === false && !metadataExists;
    const detail = !storageCheck.ok
      ? storageCheck.error || 'Storage verification failed.'
      : storageCheck.exists && metadataExists
      ? 'Both Storage object and metadata record still exist.'
      : storageCheck.exists
      ? 'Storage object still exists.'
      : metadataExists
      ? 'Storage object removed, but metadata record still exists.'
      : 'Verified absent from both Storage and metadata table.';

    items.push({
      id: record.id,
      storageBucket: record.storage_bucket,
      storagePath: record.storage_path,
      bucketAllowed,
      pathSafe,
      storageExists: storageCheck.exists,
      storageCheckOk: storageCheck.ok,
      metadataExists,
      verified,
      detail,
    });
  }

  const backupCountMatchesExpected = backupRecords.length === EXPECTED_BACKUP_RECORD_COUNT;
  const verified =
    backupCountMatchesExpected &&
    storageRemainingCount === 0 &&
    storageErrorCount === 0 &&
    metadataRemainingCount === 0 &&
    items.every((i) => i.verified);

  const checkedAt = new Date().toISOString();
  const result: CleanupVerificationResult = {
    verified,
    checkedAt,
    backupTable: CLEANUP_BACKUP_TABLE,
    targetMetadataTable: CLEANUP_METADATA_TABLE,
    targetBucket: CLEANUP_BUCKET,
    expectedBackupCount: EXPECTED_BACKUP_RECORD_COUNT,
    backupRecordCount: backupRecords.length,
    backupCountMatchesExpected,
    storageRemainingCount,
    storageErrorCount,
    metadataRemainingCount,
    unrelatedMediaPreservedCount,
    items,
  };

  if (params?.actorEmail) {
    const verifyLog: CleanupActivityLogEntry = {
      id: `verify-${Date.now()}`,
      runId: `verify-${Date.now()}`,
      timestamp: checkedAt,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole || 'Chief Administrator',
      action: 'VERIFY',
      status: verified ? 'SUCCESS' : 'PARTIAL',
      message: `Verification ${verified ? 'PASSED' : 'INCOMPLETE'}: backup rows=${backupRecords.length}/${EXPECTED_BACKUP_RECORD_COUNT}, storage remaining=${storageRemainingCount}, storage errors=${storageErrorCount}, metadata remaining=${metadataRemainingCount}, unrelated media preserved=${unrelatedMediaPreservedCount}.`,
    };
    await persistCleanupState(
      {
        ...previousState,
        totalBackupRecords: backupRecords.length,
        remainingFiles: items.filter((i) => !i.verified).length,
        lastVerification: result,
        activityLog: [verifyLog, ...previousState.activityLog].slice(0, MAX_ACTIVITY_LOG_ENTRIES),
      },
      params.actorEmail
    );
  }

  return result;
}
