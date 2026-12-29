import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express } from 'express';
import {
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  supabaseRestRequest,
  supabaseSelectAll,
} from './supabaseClient.ts';
import {
  ensureGlobalDeleteTriggersInSupabase,
  fetchAllRawRows,
  fetchGlobalDeletedRecordsFromSupabase,
  fetchRawRowsByEq,
  fetchRawRowsIn,
  insertRawRowsIfMissing,
  insertRawRowsStrict,
  isSupabaseDbReady,
  restoreGlobalDeletedRecordInSupabase,
  updateGlobalDeletedRecordInSupabase,
  upsertRawRowsStrict,
  type GlobalDeletedRecordRow,
} from './supabaseDb.ts';
import {
  normalizeAgentStatusStrict,
  normalizeCardVerificationStatusStrict,
  normalizeIdCardStatusStrict,
} from './validation.ts';
import {
  deleteFileFromSupabaseStorage,
  downloadSupabaseObjectBuffer,
  uploadFileToSupabaseStorageStrict,
  verifySupabaseObjectExists,
} from './supabaseStorage.ts';
import { storageBackend } from './storageBackend.ts';
import {
  getStoredUploadMetaSync,
  loadStoredUpload,
  restoreStoredUploadFromBackup,
  type StoredUploadMetadata,
} from './uploads.ts';
import {
  authEngine,
  requireAdminAuth,
  type AuthenticatedRequest,
  type AdminRole,
} from './auth.ts';

export const RECYCLE_BIN_ENTRIES_TABLE = 'recycle_bin_entries';
export const RECYCLE_BIN_AUDIT_TABLE = 'recycle_bin_audit_logs';
export const GLOBAL_DELETED_RECORDS_TABLE = 'global_deleted_records';
export const LEGACY_CLEANUP_BACKUP_TABLE = 'media_vault_assets_cleanup_backup_20261228';
export const RECYCLE_BIN_ARCHIVE_BUCKET = 'media-vault';
export const RECYCLE_BIN_ARCHIVE_PREFIX = 'recycle-bin-archive';
export const PERMANENT_DELETE_PHRASE = 'PERMANENTLY DELETE';

export type RecycleBinModuleKey =
  | 'election_agents'
  | 'agent_assignments'
  | 'agent_id_cards'
  | 'agent_card_verifications'
  | 'election_reports'
  | 'candidate_vote_scores'
  | 'ec8a_documents'
  | 'election_incidents'
  | 'verification_records'
  | 'election_master'
  | 'notifications'
  | 'projects'
  | 'legislative'
  | 'programs'
  | 'applications'
  | 'petitions'
  | 'news'
  | 'gallery'
  | 'contacts'
  | 'town_hall'
  | 'media_vault'
  | 'admin_users'
  | 'blocked_ips'
  | 'portal_backups'
  | 'database_records';

export type RecycleBinBackupStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'PARTIAL';

export type RecycleBinRestoreStatus =
  | 'DELETED'
  | 'RESTORING'
  | 'RESTORED'
  | 'PARTIALLY_RESTORED'
  | 'FAILED'
  | 'PERMANENTLY_DELETED';

export type RecycleBinAuditStatus = 'SUCCESS' | 'WARNING' | 'FAILED' | 'BLOCKED';

export interface StorageBackupRef {
  index: number;
  uploadId?: string;
  originalBucket: string;
  originalPath: string;
  archiveBucket: string;
  archivePath: string;
  localArchiveRelPath?: string;
  originalName?: string;
  mimeType?: string;
  sizeBytes: number;
  sha256: string;
  bytesArchived: boolean;
  archiveVerified: boolean;
  meta?: Record<string, unknown>;
  note?: string;
}

export interface RelatedTableSnapshot {
  table: string;
  onConflict?: string;
  rows: Record<string, unknown>[];
}

export interface RecycleBinEntry {
  id: string;
  sourceTable: string;
  sourceRecordId: string;
  moduleKey: RecycleBinModuleKey;
  recordTitle: string;
  recordSummary: string;
  backupStatus: RecycleBinBackupStatus;
  restoreStatus: RecycleBinRestoreStatus;
  deletedByEmail: string;
  deletedByRole: string;
  deletionReason: string;
  deletedAt: string;
  primaryRowSnapshot: Record<string, unknown>;
  relatedRecordsSnapshot: RelatedTableSnapshot[];
  storageBackups: StorageBackupRef[];
  storeSnapshot: Record<string, unknown>;
  dependenciesSummary: Record<string, unknown>;
  containsSensitivePii: boolean;
  backupChecksum: string;
  backupVerifiedAt: string | null;
  restoredAt: string | null;
  restoredByEmail: string | null;
  restoredDetails: Record<string, unknown> | null;
  permanentlyDeletedAt: string | null;
  permanentlyDeletedByEmail: string | null;
  permanentDeleteReason: string | null;
  retentionPolicy: Record<string, unknown> | null;
  legacyBackupTable: string | null;
  legacyBackupId: string | null;
  createdAt: string;
  updatedAt: string;
  isVirtualLegacy?: boolean;
  isVirtualGlobalTrigger?: boolean;
  globalTriggerBackupId?: string;
  restoreError?: string | null;
}

export interface RecycleBinAuditLogEntry {
  id: string;
  entryId: string | null;
  action: string;
  actorEmail: string;
  actorRole: string;
  moduleKey: RecycleBinModuleKey | null;
  sourceTable: string | null;
  sourceRecordId: string | null;
  status: RecycleBinAuditStatus;
  details: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface MediaArchivalCandidate {
  uploadId?: string;
  bucket?: string;
  storageBucket?: string;
  storagePath?: string;
  originalName?: string;
  mimeType?: string;
  sha256?: string;
  sizeBytes?: number;
  meta?: Record<string, unknown>;
}

export type MediaCandidateToArchive = MediaArchivalCandidate;

export interface CreateVerifiedBackupInput {
  sourceTable: string;
  sourceRecordId: string;
  moduleKey: RecycleBinModuleKey;
  recordTitle: string;
  recordSummary?: string;
  actor: { email: string; role: string };
  deletionReason?: string;
  containsSensitivePii?: boolean;
  primaryRowSnapshot: Record<string, unknown>;
  relatedRecordsSnapshot?: RelatedTableSnapshot[];
  storeSnapshot?: Record<string, unknown>;
  dependenciesSummary?: Record<string, unknown>;
  mediaItemsToArchive?: MediaArchivalCandidate[];
  legacyBackupTable?: string | null;
  legacyBackupId?: string | null;
  allowMissingMediaBytes?: boolean;
}

export interface RestoreDependencyIssue {
  code: 'DUPLICATE_ID' | 'DUPLICATE_UNIQUE' | 'MISSING_DEPENDENCY' | 'ARCHIVE_UNAVAILABLE' | 'NOT_ELIGIBLE';
  table: string;
  id?: string;
  message: string;
  optional?: boolean;
}

export interface RestorePreflightResult {
  entryId: string;
  canRestore: boolean;
  hasOptionalWarnings: boolean;
  blockingIssues: RestoreDependencyIssue[];
  warnings: RestoreDependencyIssue[];
  willRestoreCounts: Record<string, number>;
}

export interface RestoreResult {
  success: boolean;
  entry: RecycleBinEntry;
  restoredCounts: Record<string, number>;
  restoredStorageFiles: number;
  warnings: string[];
}

export interface PermanentDeleteResult {
  success: boolean;
  entry: RecycleBinEntry;
  deletedArchiveObjects: number;
}

export interface RecycleBinOverviewStats {
  totalDeleted: number;
  totalBackedUp: number;
  availableForRestore: number;
  restored: number;
  permanentlyDeleted: number;
  notEligible: number;
  backupFailures: number;
  legacyCleanupRecords: number;
  byModule: Record<string, number>;
}

export interface RecycleBinHealthReport {
  checkedAt: string;
  supabaseConfigured: boolean;
  supabaseAdminReady: boolean;
  tablesDeployed: boolean;
  entriesTableReachable: boolean;
  auditTableReachable: boolean;
  legacyBackupTableReachable: boolean;
  legacyBackupRowCount: number;
  globalTriggerTableReachable?: boolean;
  globalTriggerRowCount?: number;
  archiveBucket: string;
  archivePrefix: string;
  localArchiveDir: string;
  stats: RecycleBinOverviewStats;
  recentFailures: RecycleBinAuditLogEntry[];
  warnings: string[];
}

export class RecycleBinError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'RecycleBinError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface RecycleBinRuntimeAdapters {
  portal?: {
    hasProject: (id: string) => boolean;
    hasLegislative: (id: string) => boolean;
    hasProgram: (id: string) => boolean;
    hasNews: (id: string) => boolean;
    hasGallery: (id: string) => boolean;
    hasContact: (id: string) => boolean;
    hasApplication: (id: string, refNum?: string) => boolean;
    hasPetition: (id: string, refNum?: string) => boolean;
    hasTownHallTopic: (id: string) => boolean;
    restoreProject: (item: Record<string, unknown>) => Promise<void>;
    restoreLegislative: (item: Record<string, unknown>) => Promise<void>;
    restoreProgram: (item: Record<string, unknown>, drafts: Record<string, unknown>) => Promise<void>;
    restoreNews: (item: Record<string, unknown>) => Promise<void>;
    restoreGallery: (item: Record<string, unknown>, engagement?: Record<string, unknown>) => Promise<void>;
    restoreContact: (item: Record<string, unknown>) => Promise<void>;
    restoreApplication: (item: Record<string, unknown>) => Promise<void>;
    restorePetition: (item: Record<string, unknown>) => Promise<void>;
    restoreTownHallTopic: (item: Record<string, unknown>) => Promise<void>;
  };
  election?: {
    hasAgent: (id: string, uniqueToken?: string, authEmail?: string) => boolean;
    hasReport: (id: string) => boolean;
    hasElection: (id: string) => boolean;
    hasLga: (id: string) => boolean;
    hasWard: (id: string) => boolean;
    hasPollingUnit: (id: string) => boolean;
    hasCandidate: (id: string) => boolean;
    hasActiveAssignmentSlot: (electionId: string, pollingUnitId: string) => boolean;
    restoreAgentCascade: (snapshot: Record<string, unknown>) => Promise<void>;
    restoreOrphanedReportsBatch: (snapshot: Record<string, unknown>) => Promise<void>;
  };
  auth?: {
    hasAdminUser: (id: string, email?: string) => boolean;
    hasBlockedIp: (ip: string) => boolean;
    restoreAdminUser: (user: Record<string, unknown>) => Promise<void>;
    restoreBlockedIp: (record: Record<string, unknown>) => Promise<void>;
  };
  backups?: {
    hasBackup: (id: string) => boolean;
    restoreBackupSnapshot: (snapshot: Record<string, unknown>) => Promise<void>;
  };
  globalTriggerSync?: {
    onRowRestored: (tableName: string, row: Record<string, unknown>) => Promise<void>;
  };
}

const adapters: RecycleBinRuntimeAdapters = {};

export function registerRecycleBinAdapters(partial: RecycleBinRuntimeAdapters): void {
  if (partial.portal) adapters.portal = partial.portal;
  if (partial.election) adapters.election = partial.election;
  if (partial.auth) adapters.auth = partial.auth;
  if (partial.backups) adapters.backups = partial.backups;
  if (partial.globalTriggerSync) adapters.globalTriggerSync = partial.globalTriggerSync;
}

interface RecycleBinTestHooks {
  failBackupStorage?: boolean;
  failBackupPersist?: boolean;
  failBackupVerifyMismatch?: boolean;
}

let testHooks: RecycleBinTestHooks = {};

export function setRecycleBinTestHooksForTests(hooks: RecycleBinTestHooks): void {
  testHooks = { ...hooks };
}

export function resetRecycleBinTestHooksForTests(): void {
  testHooks = {};
}

// ==================== ROLE PERMISSIONS & LABELS ====================

export const MODULE_LABELS: Record<RecycleBinModuleKey, string> = {
  election_agents: 'Election Agents',
  agent_assignments: 'Agent PU Assignments',
  agent_id_cards: 'Agent ID Cards',
  agent_card_verifications: 'ID Card QR Verifications',
  election_reports: 'Election Reports & Results',
  candidate_vote_scores: 'Candidate Vote Scores',
  ec8a_documents: 'EC8A Evidence Documents',
  election_incidents: 'Election Incidents',
  verification_records: 'Verification Records',
  election_master: 'Elections, Wards, LGAs & PUs',
  notifications: 'Portal Notifications',
  projects: 'Projects',
  legislative: 'Legislative Records',
  programs: 'Empowerment Programs',
  applications: 'Citizen Applications',
  petitions: 'Petitions & Tickets',
  news: 'News & Press',
  gallery: 'Photos & Videos',
  contacts: 'Enquiries & Contacts',
  town_hall: 'Town Hall Forum',
  media_vault: 'Media Storage Vault',
  admin_users: 'Administrator Accounts',
  blocked_ips: 'Firewall Blocked IPs',
  portal_backups: 'Portal Snapshots',
  database_records: 'Database Records (Trigger)',
};

export function resolveModuleKeyForTable(tableName: string, explicitModule?: string | null): RecycleBinModuleKey {
  const cleanTable = String(tableName || '').trim().toLowerCase();
  switch (cleanTable) {
    case 'polling_unit_agents':
      return 'election_agents';
    case 'agent_assignments':
      return 'agent_assignments';
    case 'agent_id_cards':
      return 'agent_id_cards';
    case 'agent_card_verifications':
      return 'agent_card_verifications';
    case 'election_reports':
    case 'election_results':
      return 'election_reports';
    case 'candidate_vote_scores':
      return 'candidate_vote_scores';
    case 'ec8a_documents':
      return 'ec8a_documents';
    case 'election_incidents':
      return 'election_incidents';
    case 'verification_records':
      return 'verification_records';
    case 'elections':
    case 'political_parties':
    case 'candidates':
    case 'lgas':
    case 'wards':
    case 'polling_units':
      return 'election_master';
    case 'notifications':
      return 'notifications';
    case 'projects':
      return 'projects';
    case 'legislative_records':
      return 'legislative';
    case 'empowerment_programs':
    case 'application_drafts':
      return 'programs';
    case 'program_applications':
      return 'applications';
    case 'citizen_petitions':
      return 'petitions';
    case 'news_articles':
      return 'news';
    case 'gallery_items':
      return 'gallery';
    case 'contact_submissions':
      return 'contacts';
    case 'town_hall_topics':
    case 'town_hall_comments':
      return 'town_hall';
    case 'media_vault_assets':
    case 'media_engagement':
    case 'media_comments':
      return 'media_vault';
    case 'admin_users':
      return 'admin_users';
    case 'blocked_ips':
      return 'blocked_ips';
    case 'portal_backups':
      return 'portal_backups';
    default: {
      if (explicitModule && explicitModule in MODULE_LABELS) {
        return explicitModule as RecycleBinModuleKey;
      }
      return 'database_records';
    }
  }
}

const ALL_MODULES = Object.keys(MODULE_LABELS) as RecycleBinModuleKey[];

const ROLE_ALLOWED_MODULES: Record<AdminRole, Set<RecycleBinModuleKey>> = {
  'Chief Administrator': new Set(ALL_MODULES),
  'Content Manager': new Set([
    'projects',
    'legislative',
    'programs',
    'applications',
    'petitions',
    'news',
    'gallery',
    'contacts',
    'town_hall',
    'media_vault',
  ]),
  'Projects Manager': new Set(['projects', 'programs', 'applications', 'petitions', 'media_vault']),
  'News Editor': new Set(['news', 'gallery', 'contacts', 'town_hall', 'media_vault']),
  'Translation Manager': new Set([]),
  'Analytics Viewer': new Set([]),
};

export function getAllowedModulesForRole(role: string): RecycleBinModuleKey[] {
  const allowed = ROLE_ALLOWED_MODULES[role as AdminRole];
  if (!allowed) return [];
  return Array.from(allowed);
}

export function isRoleAllowedForModule(role: string, moduleKey: RecycleBinModuleKey): boolean {
  if (role === 'Chief Administrator') return true;
  const allowed = ROLE_ALLOWED_MODULES[role as AdminRole];
  return Boolean(allowed && allowed.has(moduleKey));
}

// ==================== LOCAL DURABLE STORAGE & ARCHIVE ====================

interface LocalRecycleBinStoreState {
  entries: RecycleBinEntry[];
  auditLogs: RecycleBinAuditLogEntry[];
}

function getLocalStorePath(): string {
  return storageBackend.getStoreFilePath('recycle-bin-store.json');
}

function getRecycleBinArchiveRootDir(): string {
  return path.join(storageBackend.getRootDir(), RECYCLE_BIN_ARCHIVE_PREFIX);
}

function readLocalStore(): LocalRecycleBinStoreState {
  try {
    const filePath = getLocalStorePath();
    if (!fs.existsSync(filePath)) {
      return { entries: [], auditLogs: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<LocalRecycleBinStoreState>;
    return {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    };
  } catch {
    return { entries: [], auditLogs: [] };
  }
}

function writeLocalStore(state: LocalRecycleBinStoreState): void {
  const capped: LocalRecycleBinStoreState = {
    entries: state.entries.slice(0, 5000),
    auditLogs: state.auditLogs.slice(0, 2000),
  };
  storageBackend.writeStateFile(
    getLocalStorePath(),
    'recycle-bin-store.json',
    JSON.stringify(capped, null, 2)
  );
}

function safeSegment(raw: string, fallback = 'file'): string {
  const clean = String(raw || '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return clean || fallback;
}

function buildArchivePaths(entryId: string, idx: number, bucket: string, originalPath: string): {
  archiveBucket: string;
  archivePath: string;
  localArchiveRelPath: string;
} {
  const cleanBucket = safeSegment(bucket || 'media-vault', 'media-vault');
  const cleanOriginal = String(originalPath || `item_${idx}`)
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => safeSegment(seg, 'part'))
    .join('/');
  const archivePath = `${RECYCLE_BIN_ARCHIVE_PREFIX}/${safeSegment(entryId)}/${cleanBucket}/${idx}_${cleanOriginal}`;
  const localArchiveRelPath = path.join(safeSegment(entryId), `${idx}_${cleanBucket}_${safeSegment(path.basename(cleanOriginal))}.bin`);
  return {
    archiveBucket: RECYCLE_BIN_ARCHIVE_BUCKET,
    archivePath,
    localArchiveRelPath,
  };
}

function resolveLocalArchiveFile(relPath?: string): string | null {
  if (!relPath) return null;
  const root = path.resolve(getRecycleBinArchiveRootDir());
  const full = path.resolve(root, relPath);
  if (!full.startsWith(root + path.sep) && full !== root) {
    return null;
  }
  return full;
}

// ==================== DETERMINISTIC CHECKSUM & REDACTION ====================

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalStringify(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function computeBackupChecksum(payload: {
  sourceTable: string;
  sourceRecordId: string;
  primaryRowSnapshot: Record<string, unknown>;
  relatedRecordsSnapshot: RelatedTableSnapshot[];
  storageBackups: StorageBackupRef[];
  storeSnapshot: Record<string, unknown>;
}): string {
  return crypto
    .createHash('sha256')
    .update(canonicalStringify(payload), 'utf8')
    .digest('hex');
}

const SECRET_FIELD_REGEX =
  /^(password|password_hash|password_salt|passwordHash|salt|encrypted_password|encryptedPassword|recovery_code_hashes|recoveryCodeHashes|totp_secret|secret_ciphertext|service_role_key)$/i;
const SENSITIVE_ID_REGEX = /^(nin|account_number|accountNumber|voters_card_number|votersCardNumber)$/i;

function maskSensitiveValue(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, s.length - 4))}${s.slice(-4)}`;
}

export function sanitizeSnapshotForClient(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSnapshotForClient(item));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_FIELD_REGEX.test(key)) {
      out[key] = val ? '[REDACTED_SERVER_SECRET]' : null;
    } else if (SENSITIVE_ID_REGEX.test(key) && val) {
      out[key] = maskSensitiveValue(val);
    } else {
      out[key] = sanitizeSnapshotForClient(val);
    }
  }
  return out;
}

export function sanitizeEntryForClient(entry: RecycleBinEntry): RecycleBinEntry {
  const { primaryRowSnapshot, relatedRecordsSnapshot, storeSnapshot, ...rest } = entry;
  return {
    ...rest,
    primaryRowSnapshot: (sanitizeSnapshotForClient(primaryRowSnapshot) || {}) as Record<string, unknown>,
    relatedRecordsSnapshot: (sanitizeSnapshotForClient(relatedRecordsSnapshot) || []) as RelatedTableSnapshot[],
    storeSnapshot: (sanitizeSnapshotForClient(storeSnapshot) || {}) as Record<string, unknown>,
  };
}

// ==================== POSTGRESQL MAPPING ====================

function mapDbRowToEntry(r: Record<string, unknown>): RecycleBinEntry {
  return {
    id: String(r.id || ''),
    sourceTable: String(r.source_table || ''),
    sourceRecordId: String(r.source_record_id || ''),
    moduleKey: String(r.module_key || 'portal_backups') as RecycleBinModuleKey,
    recordTitle: String(r.record_title || r.source_record_id || 'Deleted Record'),
    recordSummary: String(r.record_summary || ''),
    backupStatus: (['PENDING', 'VERIFIED', 'FAILED', 'PARTIAL'].includes(String(r.backup_status))
      ? String(r.backup_status)
      : 'VERIFIED') as RecycleBinBackupStatus,
    restoreStatus: (['DELETED', 'RESTORING', 'RESTORED', 'PARTIALLY_RESTORED', 'FAILED', 'PERMANENTLY_DELETED'].includes(String(r.restore_status))
      ? String(r.restore_status)
      : 'DELETED') as RecycleBinRestoreStatus,
    deletedByEmail: String(r.deleted_by_email || 'system'),
    deletedByRole: String(r.deleted_by_role || 'Administrator'),
    deletionReason: String(r.deletion_reason || ''),
    deletedAt: String(r.deleted_at || r.created_at || new Date().toISOString()),
    primaryRowSnapshot:
      r.primary_row_snapshot && typeof r.primary_row_snapshot === 'object'
        ? (r.primary_row_snapshot as Record<string, unknown>)
        : {},
    relatedRecordsSnapshot: Array.isArray(r.related_records_snapshot)
      ? (r.related_records_snapshot as RelatedTableSnapshot[])
      : [],
    storageBackups: Array.isArray(r.storage_backups) ? (r.storage_backups as StorageBackupRef[]) : [],
    storeSnapshot:
      r.store_snapshot && typeof r.store_snapshot === 'object'
        ? (r.store_snapshot as Record<string, unknown>)
        : {},
    dependenciesSummary:
      r.dependencies_summary && typeof r.dependencies_summary === 'object'
        ? (r.dependencies_summary as Record<string, unknown>)
        : {},
    containsSensitivePii: Boolean(r.contains_sensitive_pii),
    backupChecksum: String(r.backup_checksum || ''),
    backupVerifiedAt: r.backup_verified_at ? String(r.backup_verified_at) : null,
    restoredAt: r.restored_at ? String(r.restored_at) : null,
    restoredByEmail: r.restored_by_email ? String(r.restored_by_email) : null,
    restoredDetails:
      r.restored_details && typeof r.restored_details === 'object'
        ? (r.restored_details as Record<string, unknown>)
        : null,
    permanentlyDeletedAt: r.permanently_deleted_at ? String(r.permanently_deleted_at) : null,
    permanentlyDeletedByEmail: r.permanently_deleted_by_email ? String(r.permanently_deleted_by_email) : null,
    permanentDeleteReason: r.permanent_delete_reason ? String(r.permanent_delete_reason) : null,
    retentionPolicy:
      r.retention_policy && typeof r.retention_policy === 'object'
        ? (r.retention_policy as Record<string, unknown>)
        : null,
    legacyBackupTable: r.legacy_backup_table ? String(r.legacy_backup_table) : null,
    legacyBackupId: r.legacy_backup_id ? String(r.legacy_backup_id) : null,
    createdAt: String(r.created_at || new Date().toISOString()),
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

function mapEntryToDbRow(e: RecycleBinEntry): Record<string, unknown> {
  return {
    id: e.id,
    source_table: e.sourceTable,
    source_record_id: e.sourceRecordId,
    module_key: e.moduleKey,
    record_title: e.recordTitle.slice(0, 300),
    record_summary: e.recordSummary.slice(0, 1000),
    backup_status: e.backupStatus || 'VERIFIED',
    restore_status: e.restoreStatus || 'DELETED',
    deleted_by_email: e.deletedByEmail,
    deleted_by_role: e.deletedByRole,
    deletion_reason: e.deletionReason,
    deleted_at: e.deletedAt,
    primary_row_snapshot: e.primaryRowSnapshot && typeof e.primaryRowSnapshot === 'object' ? e.primaryRowSnapshot : {},
    related_records_snapshot: Array.isArray(e.relatedRecordsSnapshot) ? e.relatedRecordsSnapshot : [],
    storage_backups: Array.isArray(e.storageBackups) ? e.storageBackups : [],
    store_snapshot: e.storeSnapshot && typeof e.storeSnapshot === 'object' ? e.storeSnapshot : {},
    dependencies_summary: e.dependenciesSummary && typeof e.dependenciesSummary === 'object' ? e.dependenciesSummary : {},
    contains_sensitive_pii: Boolean(e.containsSensitivePii),
    backup_checksum: e.backupChecksum,
    backup_verified_at: e.backupVerifiedAt,
    restored_at: e.restoredAt,
    restored_by_email: e.restoredByEmail,
    restored_details: e.restoredDetails,
    permanently_deleted_at: e.permanentlyDeletedAt,
    permanently_deleted_by_email: e.permanentlyDeletedByEmail,
    permanent_delete_reason: e.permanentDeleteReason,
    retention_policy: e.retentionPolicy && typeof e.retentionPolicy === 'object' ? e.retentionPolicy : {},
    legacy_backup_table: e.legacyBackupTable,
    legacy_backup_id: e.legacyBackupId,
  };
}

function mapDbRowToAudit(r: Record<string, unknown>): RecycleBinAuditLogEntry {
  return {
    id: String(r.id || ''),
    entryId: r.entry_id ? String(r.entry_id) : null,
    action: String(r.action || 'EVENT'),
    actorEmail: String(r.actor_email || 'system'),
    actorRole: String(r.actor_role || 'System'),
    moduleKey: r.module_key ? (String(r.module_key) as RecycleBinModuleKey) : null,
    sourceTable: r.source_table ? String(r.source_table) : null,
    sourceRecordId: r.source_record_id ? String(r.source_record_id) : null,
    status: (['SUCCESS', 'WARNING', 'FAILED', 'BLOCKED'].includes(String(r.status))
      ? String(r.status)
      : 'SUCCESS') as RecycleBinAuditStatus,
    details: String(r.details || ''),
    metadata: r.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : {},
    createdAt: String(r.created_at || new Date().toISOString()),
  };
}

export async function appendRecycleBinAuditLog(params: {
  entryId?: string | null;
  action: string;
  actorEmail: string;
  actorRole: string;
  moduleKey?: RecycleBinModuleKey | null;
  sourceTable?: string | null;
  sourceRecordId?: string | null;
  status: RecycleBinAuditStatus;
  details: string;
  metadata?: Record<string, unknown>;
}): Promise<RecycleBinAuditLogEntry> {
  const nowIso = new Date().toISOString();
  const log: RecycleBinAuditLogEntry = {
    id: `rba_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    entryId: params.entryId ?? null,
    action: params.action,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    moduleKey: params.moduleKey ?? null,
    sourceTable: params.sourceTable ?? null,
    sourceRecordId: params.sourceRecordId ?? null,
    status: params.status,
    details: params.details,
    metadata: params.metadata || {},
    createdAt: nowIso,
  };

  const local = readLocalStore();
  local.auditLogs.unshift(log);
  writeLocalStore(local);

  if (isSupabaseDbReady()) {
    try {
      await insertRawRowsStrict(RECYCLE_BIN_AUDIT_TABLE, {
        id: log.id,
        entry_id: log.entryId,
        action: log.action,
        actor_email: log.actorEmail,
        actor_role: log.actorRole,
        module_key: log.moduleKey,
        source_table: log.sourceTable,
        source_record_id: log.sourceRecordId,
        status: log.status,
        details: log.details,
        metadata: log.metadata,
        created_at: log.createdAt,
      });
    } catch {
      // Do not crash primary flow if audit table hasn't been migrated yet; local log preserves trace
    }
  }

  return log;
}

// ==================== STORAGE ARCHIVING ====================

async function resolveCandidateMediaBuffer(
  candidate: MediaArchivalCandidate
): Promise<{ buffer: Buffer | null; resolvedMeta?: StoredUploadMetadata }> {
  if (candidate.uploadId) {
    const loaded = await loadStoredUpload(candidate.uploadId).catch(() => null);
    if (loaded?.buffer && loaded.buffer.length > 0) {
      return { buffer: loaded.buffer, resolvedMeta: loaded.meta };
    }
    const meta = getStoredUploadMetaSync(candidate.uploadId);
    if (meta?.cloudPath && isSupabaseAdminConfigured()) {
      const bucket = meta.storageBucket || (meta.visibility === 'public' ? 'portal-public-media' : 'media-vault');
      const buf = await downloadSupabaseObjectBuffer(bucket, meta.cloudPath).catch(() => null);
      if (buf && buf.length > 0) {
        return { buffer: buf, resolvedMeta: meta };
      }
    }
    if (meta) {
      return { buffer: null, resolvedMeta: meta };
    }
  }

  const candBucket = candidate.bucket || candidate.storageBucket;
  if (candBucket && candidate.storagePath && isSupabaseAdminConfigured()) {
    const buf = await downloadSupabaseObjectBuffer(candBucket, candidate.storagePath).catch(() => null);
    if (buf && buf.length > 0) {
      return { buffer: buf };
    }
  }

  return { buffer: null };
}

async function archiveMediaForBackup(
  entryId: string,
  candidates: MediaArchivalCandidate[],
  allowMissingMediaBytes = false
): Promise<StorageBackupRef[]> {
  const archivedRefs: StorageBackupRef[] = [];
  const seenKey = new Set<string>();

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const candBucket = cand.bucket || cand.storageBucket;
    const dedupeKey = cand.uploadId
      ? `upload:${cand.uploadId}`
      : `storage:${candBucket || 'media-vault'}:${cand.storagePath || i}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    if (testHooks.failBackupStorage) {
      throw new RecycleBinError(
        500,
        'BACKUP_STORAGE_ARCHIVE_FAILED',
        'Simulated backup storage archival failure: deletion aborted cleanly without modifying live data.'
      );
    }

    const { buffer, resolvedMeta } = await resolveCandidateMediaBuffer(cand);
    const metaObj = (cand.meta || resolvedMeta || {}) as Record<string, unknown>;
    const originalBucket =
      candBucket ||
      (typeof metaObj.storageBucket === 'string' && metaObj.storageBucket) ||
      (typeof metaObj.storage_bucket === 'string' && metaObj.storage_bucket) ||
      (metaObj.visibility === 'public' ? 'portal-public-media' : 'media-vault');
    const originalPath =
      cand.storagePath ||
      (typeof metaObj.cloudPath === 'string' && metaObj.cloudPath) ||
      (typeof metaObj.storage_path === 'string' && metaObj.storage_path) ||
      cand.uploadId ||
      `asset_${archivedRefs.length}`;
    const originalName =
      cand.originalName ||
      (typeof metaObj.originalName === 'string' ? metaObj.originalName : undefined) ||
      (typeof metaObj.original_name === 'string' ? metaObj.original_name : undefined);
    const mimeType =
      cand.mimeType ||
      (typeof metaObj.mimeType === 'string' ? metaObj.mimeType : undefined) ||
      (typeof metaObj.mime_type === 'string' ? metaObj.mime_type : undefined) ||
      'application/octet-stream';

    const { archiveBucket, archivePath, localArchiveRelPath } = buildArchivePaths(
      entryId,
      archivedRefs.length,
      originalBucket,
      originalPath
    );

    if (!buffer || buffer.length === 0) {
      // Check if an object actually existed in Supabase Storage and failed to download!
      if (isSupabaseAdminConfigured() && originalPath && !cand.uploadId) {
        const existsCheck = await verifySupabaseObjectExists(originalBucket, originalPath).catch(() => ({
          exists: false,
        }));
        if (existsCheck.exists && !allowMissingMediaBytes) {
          throw new RecycleBinError(
            500,
            'BACKUP_STORAGE_ARCHIVE_FAILED',
            `Unable to download binary payload for "${originalBucket}/${originalPath}" prior to deletion. Deletion aborted.`
          );
        }
      }
      archivedRefs.push({
        index: archivedRefs.length,
        ...(cand.uploadId ? { uploadId: cand.uploadId } : {}),
        originalBucket,
        originalPath,
        archiveBucket,
        archivePath,
        originalName,
        mimeType,
        sizeBytes: Number(cand.sizeBytes || metaObj.sizeBytes || metaObj.size_bytes || 0),
        sha256: String(cand.sha256 || metaObj.sha256 || ''),
        bytesArchived: false,
        archiveVerified: false,
        ...(Object.keys(metaObj).length > 0 ? { meta: metaObj } : {}),
        note: 'Metadata backed up; binary file was not present on disk or in Storage at deletion time.',
      });
      continue;
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    // Write local durable archive copy
    const localArchiveAbs = resolveLocalArchiveFile(localArchiveRelPath);
    if (!localArchiveAbs) {
      throw new RecycleBinError(500, 'BACKUP_STORAGE_ARCHIVE_FAILED', 'Invalid local backup archive path.');
    }
    storageBackend.writeLocalAtomic(localArchiveAbs, buffer, 0o600);
    if (!fs.existsSync(localArchiveAbs)) {
      throw new RecycleBinError(500, 'BACKUP_STORAGE_ARCHIVE_FAILED', 'Failed verifying local archive blob.');
    }
    if (storageBackend.isRemoteEnabled()) {
      await storageBackend.putObjectStrict(
        `${RECYCLE_BIN_ARCHIVE_PREFIX}/${localArchiveRelPath}`,
        buffer,
        mimeType
      );
    }

    let remoteVerified = true;
    if (isSupabaseAdminConfigured()) {
      await uploadFileToSupabaseStorageStrict({
        bucketName: archiveBucket,
        storagePath: archivePath,
        fileBuffer: buffer,
        contentType: mimeType,
        upsert: true,
      });
      const verifyObj = await verifySupabaseObjectExists(archiveBucket, archivePath);
      if (!verifyObj.exists) {
        throw new RecycleBinError(
          500,
          'BACKUP_STORAGE_VERIFY_FAILED',
          `Backup archive object verification failed for ${archiveBucket}/${archivePath}.`
        );
      }
      remoteVerified = true;
    }

    archivedRefs.push({
      index: archivedRefs.length,
      ...(cand.uploadId ? { uploadId: cand.uploadId } : {}),
      originalBucket,
      originalPath,
      archiveBucket,
      archivePath,
      localArchiveRelPath,
      originalName,
      mimeType,
      sizeBytes: buffer.length,
      sha256,
      bytesArchived: true,
      archiveVerified: remoteVerified,
      ...(Object.keys(metaObj).length > 0 ? { meta: metaObj } : {}),
    });
  }

  return archivedRefs;
}

async function cleanupFailedEntryArchives(entryId: string, storageBackups: StorageBackupRef[]): Promise<void> {
  try {
    const dir = path.resolve(getRecycleBinArchiveRootDir(), safeSegment(entryId));
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup error
  }
  if (isSupabaseAdminConfigured()) {
    for (const ref of storageBackups) {
      if (ref.bytesArchived && ref.archivePath) {
        await deleteFileFromSupabaseStorage(ref.archiveBucket, ref.archivePath).catch(() => undefined);
      }
    }
  }
}

// ==================== CORE PRE-DELETE VERIFIED BACKUP ====================

export async function createVerifiedDeleteBackup(
  input: CreateVerifiedBackupInput
): Promise<RecycleBinEntry> {
  const nowIso = new Date().toISOString();
  const entryId = `rbin_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  let storageBackups: StorageBackupRef[] = [];

  try {
    if (Array.isArray(input.mediaItemsToArchive) && input.mediaItemsToArchive.length > 0) {
      storageBackups = await archiveMediaForBackup(
        entryId,
        input.mediaItemsToArchive,
        Boolean(input.allowMissingMediaBytes)
      );
    }

    if (testHooks.failBackupPersist) {
      throw new RecycleBinError(
        500,
        'BACKUP_PERSISTENCE_FAILED',
        'Simulated database backup write failure: deletion aborted cleanly.'
      );
    }

    const relatedRecordsSnapshot = input.relatedRecordsSnapshot || [];
    const storeSnapshot = input.storeSnapshot || {};
    const dependenciesSummary = input.dependenciesSummary || {};
    const backupChecksum = computeBackupChecksum({
      sourceTable: input.sourceTable,
      sourceRecordId: input.sourceRecordId,
      primaryRowSnapshot: input.primaryRowSnapshot,
      relatedRecordsSnapshot,
      storageBackups,
      storeSnapshot,
    });

    const entry: RecycleBinEntry = {
      id: entryId,
      sourceTable: input.sourceTable,
      sourceRecordId: input.sourceRecordId,
      moduleKey: input.moduleKey,
      recordTitle: (input.recordTitle || input.sourceRecordId || 'Deleted Record').slice(0, 280),
      recordSummary: (input.recordSummary || '').slice(0, 900),
      backupStatus: 'VERIFIED',
      restoreStatus: 'DELETED',
      deletedByEmail: input.actor.email,
      deletedByRole: input.actor.role,
      deletionReason: (input.deletionReason || 'Administrator deletion').slice(0, 400),
      deletedAt: nowIso,
      primaryRowSnapshot: input.primaryRowSnapshot,
      relatedRecordsSnapshot,
      storageBackups,
      storeSnapshot,
      dependenciesSummary,
      containsSensitivePii: Boolean(input.containsSensitivePii),
      backupChecksum,
      backupVerifiedAt: nowIso,
      restoredAt: null,
      restoredByEmail: null,
      restoredDetails: null,
      permanentlyDeletedAt: null,
      permanentlyDeletedByEmail: null,
      permanentDeleteReason: null,
      retentionPolicy: {},
      legacyBackupTable: input.legacyBackupTable ?? null,
      legacyBackupId: input.legacyBackupId ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Write to PostgreSQL authoritatively if configured
    if (isSupabaseDbReady()) {
      await upsertRawRowsStrict(RECYCLE_BIN_ENTRIES_TABLE, mapEntryToDbRow(entry));
      const readBack = await fetchRawRowsByEq<Record<string, unknown>>(
        RECYCLE_BIN_ENTRIES_TABLE,
        'id',
        entryId
      );
      if (readBack.length === 0) {
        throw new RecycleBinError(
          500,
          'BACKUP_VERIFICATION_FAILED',
          'Pre-delete backup record could not be read back from PostgreSQL after insert.'
        );
      }
      const savedChecksum = String(readBack[0].backup_checksum || '');
      if (testHooks.failBackupVerifyMismatch || savedChecksum !== backupChecksum) {
        throw new RecycleBinError(
          500,
          'BACKUP_CHECKSUM_MISMATCH',
          'Pre-delete backup verification failed checksum validation. Deletion aborted.'
        );
      }
    }

    // Also persist locally for dual durability & offline/test runtimes
    const local = readLocalStore();
    local.entries.unshift(entry);
    writeLocalStore(local);

    if (testHooks.failBackupVerifyMismatch) {
      throw new RecycleBinError(
        500,
        'BACKUP_CHECKSUM_MISMATCH',
        'Backup checksum verification failed (simulated mismatch). Deletion aborted.'
      );
    }

    await appendRecycleBinAuditLog({
      entryId: entry.id,
      action: 'BACKUP_CREATED_AND_VERIFIED',
      actorEmail: input.actor.email,
      actorRole: input.actor.role,
      moduleKey: entry.moduleKey,
      sourceTable: entry.sourceTable,
      sourceRecordId: entry.sourceRecordId,
      status: 'SUCCESS',
      details: `Verified pre-delete backup ${entry.id} (SHA-256 ${backupChecksum.slice(0, 12)}..., archivedMedia=${storageBackups.filter((s) => s.bytesArchived).length}).`,
      metadata: {
        backupChecksum,
        archivedFiles: storageBackups.filter((s) => s.bytesArchived).length,
      },
    });

    return entry;
  } catch (err) {
    await cleanupFailedEntryArchives(entryId, storageBackups);
    const reason =
      err instanceof Error ? err.message : 'Unknown error creating verified pre-delete backup.';
    await appendRecycleBinAuditLog({
      entryId,
      action: 'BACKUP_FAILED_DELETE_ABORTED',
      actorEmail: input.actor.email,
      actorRole: input.actor.role,
      moduleKey: input.moduleKey,
      sourceTable: input.sourceTable,
      sourceRecordId: input.sourceRecordId,
      status: 'FAILED',
      details: `Aborted deletion because pre-delete backup/verification failed: ${reason}`,
      metadata: { reason },
    });
    if (err instanceof RecycleBinError) {
      throw err;
    }
    throw new RecycleBinError(
      500,
      'BACKUP_VERIFICATION_FAILED',
      `Pre-delete backup failed so source data was NOT deleted: ${reason}`
    );
  }
}

export async function recordLiveDeletionOutcome(params: {
  entryId: string;
  actor: { email: string; role: string };
  moduleKey: RecycleBinModuleKey;
  sourceTable: string;
  sourceRecordId: string;
  succeeded: boolean;
  errorMessage?: string;
}): Promise<void> {
  await appendRecycleBinAuditLog({
    entryId: params.entryId,
    action: params.succeeded ? 'DELETE_COMPLETED' : 'LIVE_DELETE_FAILED_BACKUP_RETAINED',
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    moduleKey: params.moduleKey,
    sourceTable: params.sourceTable,
    sourceRecordId: params.sourceRecordId,
    status: params.succeeded ? 'SUCCESS' : 'WARNING',
    details: params.succeeded
      ? `Deleted ${params.sourceTable}:${params.sourceRecordId} cleanly with verified Recycle Bin backup ${params.entryId}.`
      : `Live deletion returned error (${params.errorMessage || 'unknown'}); verified backup ${params.entryId} was retained safely.`,
  });
}

// ==================== LEGACY 19-RECORD CLEANUP INTEGRATION ====================

async function fetchLegacy19BackupEntries(): Promise<RecycleBinEntry[]> {
  if (!isSupabaseDbReady()) return [];
  let legacyRows: Record<string, unknown>[] = [];
  try {
    legacyRows = await supabaseSelectAll<Record<string, unknown>>(
      LEGACY_CLEANUP_BACKUP_TABLE,
      'order=created_at.desc'
    );
  } catch {
    return [];
  }
  if (legacyRows.length === 0) return [];

  let activeVaultRows: Record<string, unknown>[] = [];
  try {
    activeVaultRows = await fetchRawRowsIn<Record<string, unknown>>(
      'media_vault_assets',
      'id',
      legacyRows.map((r) => String(r.id || '')).filter(Boolean)
    );
  } catch {
    activeVaultRows = [];
  }
  const activeVaultMap = new Map(activeVaultRows.map((r) => [String(r.id), r]));

  const entries: RecycleBinEntry[] = [];
  for (const row of legacyRows) {
    const id = String(row.id || '').trim();
    if (!id) continue;
    const bucket = String(row.storage_bucket || 'media-vault');
    const storagePath = String(row.storage_path || '');
    const activeRow = activeVaultMap.get(id) || null;
    const localMeta = getStoredUploadMetaSync(id);
    const createdAt = String(row.created_at || new Date().toISOString());
    const canInspectRecoverability = Boolean(activeRow || localMeta);

    const syntheticPayload = {
      id,
      storage_bucket: bucket,
      storage_path: storagePath,
      original_name: row.original_name ?? activeRow?.original_name ?? null,
      category: row.category ?? activeRow?.category ?? 'agent-media',
      folder: row.folder ?? activeRow?.folder ?? 'Election & Agents',
      size_bytes: row.size_bytes ?? activeRow?.size_bytes ?? 0,
      owner_agent_id: row.owner_agent_id ?? activeRow?.owner_agent_id ?? null,
      mime_type: activeRow?.mime_type ?? 'application/octet-stream',
      sha256: activeRow?.sha256 ?? null,
      cloud_url: activeRow?.cloud_url ?? null,
      created_at: createdAt,
    };

    const storageBackups: StorageBackupRef[] = [
      {
        index: 0,
        uploadId: id,
        originalBucket: bucket,
        originalPath: storagePath,
        archiveBucket: bucket,
        archivePath: storagePath,
        originalName: row.original_name ? String(row.original_name) : undefined,
        mimeType: activeRow?.mime_type ? String(activeRow.mime_type) : undefined,
        sizeBytes: Number(row.size_bytes || activeRow?.size_bytes || 0),
        sha256: String(activeRow?.sha256 || ''),
        bytesArchived: false,
        archiveVerified: false,
        note: canInspectRecoverability
          ? 'Tracked in legacy cleanup backup table; active file/metadata check runs before restore.'
          : 'Pre-upgrade legacy cleanup backup record; binary object was cleared before Recycle Bin archival.',
      },
    ];

    const checksum = computeBackupChecksum({
      sourceTable: 'media_vault_assets',
      sourceRecordId: id,
      primaryRowSnapshot: syntheticPayload,
      relatedRecordsSnapshot: [],
      storageBackups,
      storeSnapshot: { meta: syntheticPayload },
    });

    entries.push({
      id: `legacy_cleanup_${id}`,
      sourceTable: 'media_vault_assets',
      sourceRecordId: id,
      moduleKey: 'media_vault',
      recordTitle: String(row.original_name || path.basename(storagePath) || id),
      recordSummary: `Legacy orphaned agent media cleanup backup (${bucket}/${storagePath}) preserved from ${LEGACY_CLEANUP_BACKUP_TABLE}.`,
      backupStatus: 'VERIFIED',
      restoreStatus: canInspectRecoverability ? 'DELETED' : 'FAILED',
      deletedByEmail: 'system-cleanup-archive@danmajeyabo.gov.ng',
      deletedByRole: 'Chief Administrator',
      deletionReason: `Tracked by ${LEGACY_CLEANUP_BACKUP_TABLE} orphaned agent media cleanup system`,
      deletedAt: createdAt,
      primaryRowSnapshot: syntheticPayload,
      relatedRecordsSnapshot: [],
      storageBackups,
      storeSnapshot: { meta: syntheticPayload },
      dependenciesSummary: {
        legacyBackupTable: LEGACY_CLEANUP_BACKUP_TABLE,
        ownerAgentId: row.owner_agent_id ?? null,
        storagePath,
      },
      containsSensitivePii: false,
      backupChecksum: checksum,
      backupVerifiedAt: createdAt,
      restoredAt: null,
      restoredByEmail: null,
      restoredDetails: null,
      permanentlyDeletedAt: null,
      permanentlyDeletedByEmail: null,
      permanentDeleteReason: null,
      retentionPolicy: { readOnlyLegacySource: true },
      legacyBackupTable: LEGACY_CLEANUP_BACKUP_TABLE,
      legacyBackupId: id,
      createdAt,
      updatedAt: createdAt,
      isVirtualLegacy: true,
    });
  }

  return entries;
}

function getPkColumnForTable(tableName: string): string {
  switch (tableName) {
    case 'agent_card_verifications':
      return 'token';
    case 'portal_settings':
      return 'key';
    case 'media_engagement':
      return 'media_id';
    case 'blocked_ips':
      return 'ip_address';
    case 'application_drafts':
      return 'draft_key';
    case 'translations':
      return 'lang';
    default:
      return 'id';
  }
}

function extractRecordIdFromGlobalRow(
  rawRecordId: GlobalDeletedRecordRow['record_id'],
  rowData: Record<string, unknown>,
  fallbackId: string | number
): string {
  if (rawRecordId !== null && rawRecordId !== undefined) {
    if (typeof rawRecordId === 'string' || typeof rawRecordId === 'number') {
      const trimmed = String(rawRecordId).trim();
      if (trimmed) return trimmed;
    } else if (typeof rawRecordId === 'object') {
      const obj = rawRecordId as Record<string, unknown>;
      for (const key of ['id', 'token', 'key', 'media_id', 'ip_address', 'draft_key', 'lang']) {
        if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim()) {
          return String(obj[key]).trim();
        }
      }
      const values = Object.values(obj).filter(
        (v) => v !== null && v !== undefined && String(v).trim() !== ''
      );
      if (values.length === 1) return String(values[0]).trim();
      if (values.length > 1) return JSON.stringify(obj);
    }
  }
  for (const key of ['id', 'token', 'key', 'media_id', 'ip_address', 'draft_key', 'lang']) {
    if (rowData[key] !== undefined && rowData[key] !== null && String(rowData[key]).trim()) {
      return String(rowData[key]).trim();
    }
  }
  return String(fallbackId ?? '');
}

function mapGlobalTriggerRowToRecycleBinEntry(row: GlobalDeletedRecordRow): RecycleBinEntry {
  const sourceTable = String(row.source_table || 'unknown');
  const rowData = row.row_data && typeof row.row_data === 'object' ? row.row_data : {};
  const recordId = extractRecordIdFromGlobalRow(row.record_id, rowData, row.id);
  const moduleKey = resolveModuleKeyForTable(sourceTable);
  const deletedAt = String(row.deleted_at || new Date().toISOString());
  const rawStatus = String(row.status || 'deleted').trim().toLowerCase();
  const restoreStatus: RecycleBinRestoreStatus =
    rawStatus === 'restored'
      ? 'RESTORED'
      : rawStatus === 'permanently_deleted'
        ? 'PERMANENTLY_DELETED'
        : rawStatus === 'restore_failed' || rawStatus === 'failed'
          ? 'FAILED'
          : rawStatus === 'restoring'
            ? 'RESTORING'
            : rawStatus === 'partially_restored'
              ? 'PARTIALLY_RESTORED'
              : 'DELETED';
  const containsSensitivePii = Boolean(
    rowData.nin ||
      rowData.account_number ||
      rowData.voters_card_number ||
      rowData.password_hash ||
      rowData.totp_secret_encrypted ||
      sourceTable === 'polling_unit_agents' ||
      sourceTable === 'program_applications' ||
      sourceTable === 'admin_users'
  );
  const recordTitle = String(
    rowData.full_name ||
      rowData.agent_name ||
      rowData.title ||
      rowData.name ||
      rowData.card_number ||
      rowData.polling_unit_name ||
      rowData.original_name ||
      rowData.email ||
      recordId ||
      sourceTable
  ).slice(0, 280);

  const storageBackups: StorageBackupRef[] = [];
  if (typeof rowData.storage_path === 'string' && rowData.storage_path.trim()) {
    const origBucket =
      typeof rowData.storage_bucket === 'string' && rowData.storage_bucket.trim()
        ? rowData.storage_bucket.trim()
        : sourceTable === 'ec8a_documents'
          ? 'media-vault'
          : 'portal-public-media';
    storageBackups.push({
      index: 0,
      uploadId: typeof rowData.id === 'string' ? rowData.id : undefined,
      originalBucket: origBucket,
      originalPath: rowData.storage_path.trim(),
      archiveBucket: origBucket,
      archivePath: rowData.storage_path.trim(),
      originalName: typeof rowData.original_name === 'string' ? rowData.original_name : undefined,
      mimeType: typeof rowData.mime_type === 'string' ? rowData.mime_type : undefined,
      sizeBytes: Number(rowData.size_bytes || 0),
      sha256: typeof rowData.sha256 === 'string' ? rowData.sha256 : '',
      bytesArchived: false,
      archiveVerified: false,
      note: 'Captured by PostgreSQL DELETE trigger (row JSON metadata only — raw Storage bytes are not copied by SQL triggers).',
    });
  }

  const deletedByEmail = String(row.deleted_by_email || row.deleted_by || 'postgres-trigger');
  const deletedByRole = String(row.deleted_by || 'Database Trigger');
  const globalBackupIdStr = String(row.id ?? '');

  const checksum = computeBackupChecksum({
    sourceTable,
    sourceRecordId: recordId,
    primaryRowSnapshot: rowData,
    relatedRecordsSnapshot: [],
    storageBackups,
    storeSnapshot: { globalDeletedRecordId: globalBackupIdStr, sourceTable },
  });

  return {
    id: `gdr_${globalBackupIdStr}`,
    sourceTable,
    sourceRecordId: recordId,
    moduleKey,
    recordTitle,
    recordSummary: `PostgreSQL trigger backup from ${row.source_schema || 'public'}.${sourceTable} (ID: ${recordId}).`,
    backupStatus: 'VERIFIED',
    restoreStatus,
    deletedByEmail,
    deletedByRole,
    deletionReason: `Automatic DELETE trigger capture on ${sourceTable}`,
    deletedAt,
    primaryRowSnapshot: rowData,
    relatedRecordsSnapshot: [],
    storageBackups,
    storeSnapshot: { globalDeletedRecordId: globalBackupIdStr, sourceTable },
    dependenciesSummary: {
      captureSource: 'postgres_global_delete_trigger',
      sourceSchema: row.source_schema || 'public',
      sourceTable,
      globalDeletedRecordId: globalBackupIdStr,
      storageBytesArchived: false,
    },
    containsSensitivePii,
    backupChecksum: checksum,
    backupVerifiedAt: deletedAt,
    restoredAt: row.restored_at || null,
    restoredByEmail: row.restored_by || null,
    restoredDetails: restoreStatus === 'FAILED' ? { error: 'Previous restore attempt failed; inspect dependencies before retrying.' } : null,
    permanentlyDeletedAt: restoreStatus === 'PERMANENTLY_DELETED' ? row.restored_at || deletedAt : null,
    permanentlyDeletedByEmail: restoreStatus === 'PERMANENTLY_DELETED' ? row.restored_by || null : null,
    permanentDeleteReason: null,
    retentionPolicy: { sourceTable: GLOBAL_DELETED_RECORDS_TABLE },
    legacyBackupTable: null,
    legacyBackupId: null,
    createdAt: deletedAt,
    updatedAt: row.restored_at || deletedAt,
    isVirtualGlobalTrigger: true,
    globalTriggerBackupId: globalBackupIdStr,
    restoreError:
      restoreStatus === 'FAILED'
        ? 'Previous restore attempt failed; verify parent dependencies or uniqueness before retrying.'
        : null,
  };
}

// ==================== ENTRY LOADING & QUERIES ====================

async function loadAllEntriesRaw(): Promise<RecycleBinEntry[]> {
  const local = readLocalStore();
  const byId = new Map<string, RecycleBinEntry>();
  for (const e of local.entries) {
    byId.set(e.id, e);
  }

  if (isSupabaseDbReady()) {
    try {
      const dbRows = await fetchAllRawRows<Record<string, unknown>>(
        RECYCLE_BIN_ENTRIES_TABLE,
        'order=deleted_at.desc'
      );
      for (const r of dbRows) {
        const mapped = mapDbRowToEntry(r);
        byId.set(mapped.id, mapped);
      }
    } catch {
      // Fall back to local cache if table not yet deployed in DB
    }

    const legacyEntries = await fetchLegacy19BackupEntries();
    const backedLegacyIds = new Set<string>();
    const tombstonedGlobalBackupIds = new Set<string>();
    for (const entry of byId.values()) {
      if (entry.legacyBackupTable === LEGACY_CLEANUP_BACKUP_TABLE && entry.legacyBackupId) {
        backedLegacyIds.add(entry.legacyBackupId);
      }
      if (entry.legacyBackupTable === GLOBAL_DELETED_RECORDS_TABLE && entry.legacyBackupId) {
        tombstonedGlobalBackupIds.add(entry.legacyBackupId);
      }
    }
    for (const leg of legacyEntries) {
      if (leg.legacyBackupId && !backedLegacyIds.has(leg.legacyBackupId)) {
        byId.set(leg.id, leg);
      }
    }

    // Merge automatic database DELETE trigger captures from public.global_deleted_records
    const globalResult = await fetchGlobalDeletedRecordsFromSupabase();
    if (globalResult.available && globalResult.rows.length > 0) {
      const existingEntries = Array.from(byId.values());
      for (const gRow of globalResult.rows) {
        const gSourceTable = String(gRow.source_table || '');
        const gRowData = gRow.row_data && typeof gRow.row_data === 'object' ? gRow.row_data : {};
        const gRecordId = extractRecordIdFromGlobalRow(gRow.record_id, gRowData, gRow.id);
        const gBackupIdStr = String(gRow.id ?? '');

        // Skip recycle_bin_* / backup meta tables if somehow logged
        if (
          gSourceTable === RECYCLE_BIN_ENTRIES_TABLE ||
          gSourceTable === RECYCLE_BIN_AUDIT_TABLE ||
          gSourceTable === GLOBAL_DELETED_RECORDS_TABLE ||
          gSourceTable === LEGACY_CLEANUP_BACKUP_TABLE
        ) {
          continue;
        }
        // Skip global trigger row if already persisted as a tombstoned recycle_bin_entries record
        if (gBackupIdStr && tombstonedGlobalBackupIds.has(gBackupIdStr)) {
          continue;
        }
        // Deduplicate against an existing rich recycle_bin_entries entry for the same primary record
        // captured around the same deletion window
        const gMs = Date.parse(gRow.deleted_at || '');
        const alreadyCovered = existingEntries.some((existing) => {
          if (
            existing.sourceTable === gSourceTable &&
            existing.sourceRecordId === gRecordId &&
            Number.isFinite(gMs)
          ) {
            const eMs = Date.parse(existing.deletedAt || '');
            return Number.isFinite(eMs) && Math.abs(eMs - gMs) <= 60_000;
          }
          return false;
        });
        if (!alreadyCovered) {
          const mapped = mapGlobalTriggerRowToRecycleBinEntry(gRow);
          byId.set(mapped.id, mapped);
        }
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    String(b.deletedAt).localeCompare(String(a.deletedAt))
  );
}

async function findEntryByIdRaw(entryId: string): Promise<RecycleBinEntry | null> {
  if (!entryId) return null;
  if (isSupabaseDbReady() && !entryId.startsWith('legacy_cleanup_') && !entryId.startsWith('gdr_')) {
    try {
      const rows = await fetchRawRowsByEq<Record<string, unknown>>(
        RECYCLE_BIN_ENTRIES_TABLE,
        'id',
        entryId
      );
      if (rows.length > 0) {
        return mapDbRowToEntry(rows[0]);
      }
    } catch {
      // Fallback to local
    }
  }
  if (isSupabaseDbReady() && entryId.startsWith('gdr_')) {
    const rawId = entryId.slice('gdr_'.length);
    try {
      const rows = await fetchRawRowsByEq<GlobalDeletedRecordRow>(
        GLOBAL_DELETED_RECORDS_TABLE,
        'id',
        rawId
      );
      if (rows.length > 0) {
        return mapGlobalTriggerRowToRecycleBinEntry(rows[0]);
      }
    } catch {
      // Fallback to loadAllEntriesRaw
    }
  }
  const all = await loadAllEntriesRaw();
  return all.find((e) => e.id === entryId) || null;
}

async function saveUpdatedEntry(entry: RecycleBinEntry): Promise<void> {
  const local = readLocalStore();
  const idx = local.entries.findIndex((e) => e.id === entry.id);
  if (idx >= 0) {
    local.entries[idx] = entry;
  } else {
    local.entries.unshift(entry);
  }
  writeLocalStore(local);

  if (isSupabaseDbReady() && !entry.isVirtualLegacy) {
    await upsertRawRowsStrict(RECYCLE_BIN_ENTRIES_TABLE, mapEntryToDbRow(entry));
  }
}

export function computeOverviewStats(entries: RecycleBinEntry[]): RecycleBinOverviewStats {
  const byModule: Record<string, number> = {};
  let totalBackedUp = 0;
  let availableForRestore = 0;
  let restored = 0;
  let permanentlyDeleted = 0;
  let notEligible = 0;
  let backupFailures = 0;
  let legacyCleanupRecords = 0;

  for (const e of entries) {
    byModule[e.moduleKey] = (byModule[e.moduleKey] || 0) + 1;
    if (e.backupStatus === 'VERIFIED') totalBackedUp += 1;
    if (e.backupStatus === 'FAILED') backupFailures += 1;
    if (e.restoreStatus === 'DELETED') availableForRestore += 1;
    if (e.restoreStatus === 'RESTORED' || e.restoreStatus === 'PARTIALLY_RESTORED') restored += 1;
    if (e.restoreStatus === 'PERMANENTLY_DELETED') permanentlyDeleted += 1;
    if (e.restoreStatus === 'FAILED' || e.restoreStatus === 'PERMANENTLY_DELETED') notEligible += 1;
    if (e.legacyBackupTable === LEGACY_CLEANUP_BACKUP_TABLE) legacyCleanupRecords += 1;
  }

  return {
    totalDeleted: entries.length,
    totalBackedUp,
    availableForRestore,
    restored,
    permanentlyDeleted,
    notEligible,
    backupFailures,
    legacyCleanupRecords,
    byModule,
  };
}

export async function queryRecycleBinEntries(params: {
  actorRole: string;
  search?: string;
  moduleKey?: string;
  restoreStatus?: string;
  backupStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  legacyOnly?: boolean;
  sortBy?: 'deletedAt' | 'recordTitle' | 'moduleKey' | 'restoreStatus';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}): Promise<{
  entries: RecycleBinEntry[];
  total: number;
  page: number;
  pageSize: number;
  stats: RecycleBinOverviewStats;
}> {
  const all = await loadAllEntriesRaw();
  const allowedEntries = all.filter((e) => isRoleAllowedForModule(params.actorRole, e.moduleKey));
  const stats = computeOverviewStats(allowedEntries);

  let filtered = allowedEntries;
  if (params.legacyOnly) {
    filtered = filtered.filter((e) => e.legacyBackupTable === LEGACY_CLEANUP_BACKUP_TABLE);
  }
  if (params.moduleKey && params.moduleKey !== 'ALL') {
    filtered = filtered.filter((e) => e.moduleKey === params.moduleKey);
  }
  if (params.restoreStatus && params.restoreStatus !== 'ALL') {
    filtered = filtered.filter((e) => e.restoreStatus === params.restoreStatus);
  }
  if (params.backupStatus && params.backupStatus !== 'ALL') {
    filtered = filtered.filter((e) => e.backupStatus === params.backupStatus);
  }
  if (params.dateFrom) {
    const fromMs = Date.parse(params.dateFrom);
    if (Number.isFinite(fromMs)) {
      filtered = filtered.filter((e) => Date.parse(e.deletedAt) >= fromMs);
    }
  }
  if (params.dateTo) {
    const toMs = Date.parse(params.dateTo);
    if (Number.isFinite(toMs)) {
      filtered = filtered.filter((e) => Date.parse(e.deletedAt) <= toMs + 86400000);
    }
  }
  if (params.search && params.search.trim()) {
    const q = params.search.trim().toLowerCase();
    filtered = filtered.filter(
      (e) =>
        e.recordTitle.toLowerCase().includes(q) ||
        e.sourceRecordId.toLowerCase().includes(q) ||
        e.sourceTable.toLowerCase().includes(q) ||
        e.moduleKey.toLowerCase().includes(q) ||
        e.deletedByEmail.toLowerCase().includes(q) ||
        e.recordSummary.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q)
    );
  }

  const sortBy = params.sortBy || 'deletedAt';
  const sortDir = params.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    const av = String((a as unknown as Record<string, unknown>)[sortBy] || '');
    const bv = String((b as unknown as Record<string, unknown>)[sortBy] || '');
    return av.localeCompare(bv) * sortDir;
  });

  const page = Math.max(1, Number(params.page || 1));
  const pageSize = Math.min(100, Math.max(5, Number(params.pageSize || 20)));
  const start = (page - 1) * pageSize;
  const paged = filtered.slice(start, start + pageSize).map(sanitizeEntryForClient);

  return {
    entries: paged,
    total: filtered.length,
    page,
    pageSize,
    stats,
  };
}

export async function listRecycleBinAuditLogs(params: {
  actorRole: string;
  limit?: number;
  status?: string;
}): Promise<RecycleBinAuditLogEntry[]> {
  const local = readLocalStore();
  const byId = new Map<string, RecycleBinAuditLogEntry>();
  for (const log of local.auditLogs) {
    byId.set(log.id, log);
  }

  if (isSupabaseDbReady()) {
    try {
      const dbRows = await fetchAllRawRows<Record<string, unknown>>(
        RECYCLE_BIN_AUDIT_TABLE,
        'order=created_at.desc&limit=500'
      );
      for (const r of dbRows) {
        const mapped = mapDbRowToAudit(r);
        byId.set(mapped.id, mapped);
      }
    } catch {
      // Fall back to local cache
    }
  }

  let logs = Array.from(byId.values()).sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt))
  );
  if (params.actorRole !== 'Chief Administrator') {
    logs = logs.filter((l) => !l.moduleKey || isRoleAllowedForModule(params.actorRole, l.moduleKey));
  }
  if (params.status && params.status !== 'ALL') {
    logs = logs.filter((l) => l.status === params.status);
  }
  return logs.slice(0, Math.min(500, Math.max(10, Number(params.limit || 200))));
}

export async function getRecycleBinHealth(actorRole: string): Promise<RecycleBinHealthReport> {
  const allEntries = await loadAllEntriesRaw();
  const allowedEntries = allEntries.filter((e) => isRoleAllowedForModule(actorRole, e.moduleKey));
  const stats = computeOverviewStats(allowedEntries);
  const logs = await listRecycleBinAuditLogs({ actorRole, limit: 100 });
  const recentFailures = logs.filter((l) => l.status === 'FAILED' || l.status === 'BLOCKED').slice(0, 20);

  let entriesTableReachable = false;
  let auditTableReachable = false;
  let legacyBackupTableReachable = false;
  let globalTriggerTableReachable = false;
  let globalTriggerRowCount = 0;
  let legacyBackupRowCount = stats.legacyCleanupRecords;
  const warnings: string[] = [];

  if (isSupabaseDbReady()) {
    try {
      const res = await supabaseRestRequest(`/rest/v1/${RECYCLE_BIN_ENTRIES_TABLE}?select=id&limit=1`, {
        method: 'GET',
        useServiceRole: true,
      });
      entriesTableReachable = res.ok;
      if (!res.ok) warnings.push(`Table ${RECYCLE_BIN_ENTRIES_TABLE} is not reachable (run migration 0016).`);
    } catch {
      warnings.push(`Unable to probe ${RECYCLE_BIN_ENTRIES_TABLE}.`);
    }
    try {
      const res = await supabaseRestRequest(`/rest/v1/${RECYCLE_BIN_AUDIT_TABLE}?select=id&limit=1`, {
        method: 'GET',
        useServiceRole: true,
      });
      auditTableReachable = res.ok;
      if (!res.ok) warnings.push(`Table ${RECYCLE_BIN_AUDIT_TABLE} is not reachable (run migration 0016).`);
    } catch {
      warnings.push(`Unable to probe ${RECYCLE_BIN_AUDIT_TABLE}.`);
    }
    try {
      const rows = await supabaseSelectAll<{ id: string }>(LEGACY_CLEANUP_BACKUP_TABLE, 'select=id');
      legacyBackupTableReachable = true;
      legacyBackupRowCount = rows.length;
    } catch {
      legacyBackupTableReachable = false;
    }
    const globalProbe = await fetchGlobalDeletedRecordsFromSupabase();
    globalTriggerTableReachable = globalProbe.available;
    globalTriggerRowCount = globalProbe.rows.length;
    if (!globalProbe.available && globalProbe.detail) {
      warnings.push(globalProbe.detail);
    }
  } else {
    warnings.push('Supabase database credentials are not configured; running with durable local backup store.');
  }

  if (stats.backupFailures > 0) {
    warnings.push(`${stats.backupFailures} backup failure(s) recorded.`);
  }

  return {
    checkedAt: new Date().toISOString(),
    supabaseConfigured: isSupabaseConfigured(),
    supabaseAdminReady: isSupabaseAdminConfigured(),
    tablesDeployed: entriesTableReachable && auditTableReachable,
    entriesTableReachable,
    auditTableReachable,
    legacyBackupTableReachable,
    legacyBackupRowCount,
    globalTriggerTableReachable,
    globalTriggerRowCount,
    archiveBucket: RECYCLE_BIN_ARCHIVE_BUCKET,
    archivePrefix: RECYCLE_BIN_ARCHIVE_PREFIX,
    localArchiveDir: getRecycleBinArchiveRootDir(),
    stats,
    recentFailures,
    warnings,
  };
}

// ==================== RESTORE CONFLICT & DEPENDENCY PREFLIGHT ====================

async function rowExistsInSupabase(table: string, column: string, value: string): Promise<boolean> {
  if (!isSupabaseDbReady() || !value) return false;
  const rows = await fetchRawRowsByEq<{ [k: string]: unknown }>(table, column, value, 'select=' + encodeURIComponent(column));
  return rows.length > 0;
}

async function missingIdsInSupabaseOrSet(
  table: string,
  ids: string[],
  localHasFn?: (id: string) => boolean
): Promise<string[]> {
  const unique = Array.from(new Set(ids.map((id) => String(id || '').trim()).filter(Boolean)));
  if (unique.length === 0) return [];
  if (isSupabaseDbReady()) {
    const found = await fetchRawRowsIn<Record<string, unknown>>(table, 'id', unique, 'select=id');
    const foundSet = new Set(found.map((r) => String(r.id)));
    return unique.filter((id) => !foundSet.has(id));
  }
  if (localHasFn) {
    return unique.filter((id) => !localHasFn(id));
  }
  return [];
}

async function readArchiveBufferForStorageRef(ref: StorageBackupRef): Promise<Buffer | null> {
  if (ref.localArchiveRelPath) {
    const abs = resolveLocalArchiveFile(ref.localArchiveRelPath);
    if (abs && fs.existsSync(abs)) {
      return fs.readFileSync(abs);
    }
    if (storageBackend.isRemoteEnabled()) {
      const rem = await storageBackend
        .getObjectBufferRemote(`${RECYCLE_BIN_ARCHIVE_PREFIX}/${ref.localArchiveRelPath}`)
        .catch(() => null);
      if (rem && rem.length > 0) return rem;
    }
  }
  if (ref.archivePath && isSupabaseAdminConfigured()) {
    const buf = await downloadSupabaseObjectBuffer(ref.archiveBucket, ref.archivePath).catch(() => null);
    if (buf && buf.length > 0) return buf;
  }
  if (ref.originalPath && isSupabaseAdminConfigured()) {
    const buf = await downloadSupabaseObjectBuffer(ref.originalBucket, ref.originalPath).catch(() => null);
    if (buf && buf.length > 0) return buf;
  }
  if (ref.uploadId) {
    const loaded = await loadStoredUpload(ref.uploadId).catch(() => null);
    if (loaded?.buffer && loaded.buffer.length > 0) return loaded.buffer;
  }
  return null;
}

export async function checkRestoreDependencies(entry: RecycleBinEntry): Promise<RestorePreflightResult> {
  const blockingIssues: RestoreDependencyIssue[] = [];
  const warnings: RestoreDependencyIssue[] = [];
  const willRestoreCounts: Record<string, number> = {
    [entry.sourceTable]: 1,
  };
  for (const rel of entry.relatedRecordsSnapshot) {
    if (Array.isArray(rel.rows) && rel.rows.length > 0) {
      willRestoreCounts[rel.table] = (willRestoreCounts[rel.table] || 0) + rel.rows.length;
    }
  }

  if (entry.restoreStatus === 'PERMANENTLY_DELETED') {
    blockingIssues.push({
      code: 'NOT_ELIGIBLE',
      table: entry.sourceTable,
      id: entry.sourceRecordId,
      message: 'This record was permanently deleted by Chief Administrator and can no longer be restored.',
    });
  } else if (entry.restoreStatus === 'RESTORED') {
    blockingIssues.push({
      code: 'DUPLICATE_ID',
      table: entry.sourceTable,
      id: entry.sourceRecordId,
      message: 'This Recycle Bin entry has already been restored.',
    });
  } else if (entry.backupStatus !== 'VERIFIED' && entry.backupStatus !== 'PARTIAL') {
    blockingIssues.push({
      code: 'NOT_ELIGIBLE',
      table: entry.sourceTable,
      id: entry.sourceRecordId,
      message: 'Backup record does not have a verified recoverable payload.',
    });
  }

  // Check checksum integrity
  if (entry.restoreStatus === 'DELETED') {
    const expectedChecksum = computeBackupChecksum({
      sourceTable: entry.sourceTable,
      sourceRecordId: entry.sourceRecordId,
      primaryRowSnapshot: entry.primaryRowSnapshot,
      relatedRecordsSnapshot: entry.relatedRecordsSnapshot,
      storageBackups: entry.storageBackups,
      storeSnapshot: entry.storeSnapshot,
    });
    if (expectedChecksum !== entry.backupChecksum) {
      blockingIssues.push({
        code: 'NOT_ELIGIBLE',
        table: entry.sourceTable,
        id: entry.sourceRecordId,
        message: 'Backup integrity verification failed (SHA-256 checksum mismatch).',
      });
    }
  }

  // Check primary conflict unless this is a multi-report batch (checks each report ID individually)
  if ((entry.moduleKey !== 'election_reports' || entry.isVirtualGlobalTrigger) && entry.sourceRecordId) {
    const pkCol = getPkColumnForTable(entry.sourceTable);
    let exists = false;
    if (isSupabaseDbReady()) {
      exists = await rowExistsInSupabase(entry.sourceTable, pkCol, entry.sourceRecordId);
    } else {
      exists = checkLocalPrimaryExists(entry);
    }
    if (exists) {
      blockingIssues.push({
        code: 'DUPLICATE_ID',
        table: entry.sourceTable,
        id: entry.sourceRecordId,
        message: `Conflict: active record ${entry.sourceTable} (${entry.sourceRecordId}) already exists in the live database.`,
      });
    }
  }

  // Unique constraint & parent dependency checks per module
  const pRow = entry.primaryRowSnapshot;
  if (entry.moduleKey === 'admin_users') {
    const email = String(pRow.email || '').trim().toLowerCase();
    if (email) {
      const conflict = isSupabaseDbReady()
        ? (await fetchRawRowsByEq<Record<string, unknown>>('admin_users', 'email', email)).length > 0
        : Boolean(adapters.auth?.hasAdminUser('', email));
      if (conflict) {
        blockingIssues.push({
          code: 'DUPLICATE_UNIQUE',
          table: 'admin_users',
          id: email,
          message: `Conflict: an active administrator account already uses email "${email}".`,
        });
      }
    }
  }

  if (entry.moduleKey === 'applications' || entry.moduleKey === 'petitions') {
    const refNum = String(pRow.reference_number || '').trim();
    if (refNum) {
      const tbl = entry.moduleKey === 'applications' ? 'program_applications' : 'citizen_petitions';
      const conflict = isSupabaseDbReady()
        ? (await fetchRawRowsByEq<Record<string, unknown>>(tbl, 'reference_number', refNum)).length > 0
        : entry.moduleKey === 'applications'
          ? Boolean(adapters.portal?.hasApplication('', refNum))
          : Boolean(adapters.portal?.hasPetition('', refNum));
      if (conflict) {
        blockingIssues.push({
          code: 'DUPLICATE_UNIQUE',
          table: tbl,
          id: refNum,
          message: `Conflict: active submission already uses reference number "${refNum}".`,
        });
      }
    }
    if (entry.moduleKey === 'applications' && pRow.program_id) {
      const missingProg = await missingIdsInSupabaseOrSet(
        'empowerment_programs',
        [String(pRow.program_id)],
        adapters.portal?.hasProgram
      );
      if (missingProg.length > 0) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'empowerment_programs',
          id: missingProg[0],
          message: `Missing parent Empowerment Program (${missingProg[0]}). Restore the Empowerment Program first before restoring this application.`,
        });
      }
    }
  }

  if (entry.moduleKey === 'election_agents') {
    const elecId = pRow.election_id ? String(pRow.election_id) : '';
    if (elecId) {
      const missingElec = await missingIdsInSupabaseOrSet('elections', [elecId], adapters.election?.hasElection);
      if (missingElec.length > 0) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'elections',
          id: elecId,
          message: `Missing parent Election (${elecId}) referenced by agent.`,
        });
      }
    }

    const assignmentRows =
      entry.relatedRecordsSnapshot.find((r) => r.table === 'agent_assignments')?.rows || [];
    if (assignmentRows.length > 0) {
      const missingAsgElec = await missingIdsInSupabaseOrSet(
        'elections',
        assignmentRows.map((a) => String(a.election_id || '')),
        adapters.election?.hasElection
      );
      for (const id of missingAsgElec) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'elections',
          id,
          message: `Missing parent Election (${id}) for agent assignment.`,
        });
      }
      const missingLgas = await missingIdsInSupabaseOrSet(
        'lgas',
        assignmentRows.map((a) => String(a.lga_id || '')),
        adapters.election?.hasLga
      );
      for (const id of missingLgas) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'lgas',
          id,
          message: `Missing LGA (${id}) for agent assignment.`,
        });
      }
      const missingWards = await missingIdsInSupabaseOrSet(
        'wards',
        assignmentRows.map((a) => String(a.ward_id || '')),
        adapters.election?.hasWard
      );
      for (const id of missingWards) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'wards',
          id,
          message: `Missing Ward (${id}) for agent assignment.`,
        });
      }
      const missingPus = await missingIdsInSupabaseOrSet(
        'polling_units',
        assignmentRows.map((a) => String(a.polling_unit_id || '')),
        adapters.election?.hasPollingUnit
      );
      for (const id of missingPus) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'polling_units',
          id,
          message: `Missing Polling Unit (${id}) for agent assignment.`,
        });
      }

      // Check active polling unit assignment collision
      for (const a of assignmentRows) {
        if (String(a.status || 'ACTIVE') === 'ACTIVE') {
          const eId = String(a.election_id || '');
          const puId = String(a.polling_unit_id || '');
          let slotTaken = false;
          if (isSupabaseDbReady() && eId && puId) {
            const existing = await fetchRawRowsByEq<Record<string, unknown>>(
              'agent_assignments',
              'polling_unit_id',
              puId,
              `election_id=eq.${encodeURIComponent(eId)}&status=eq.ACTIVE`
            );
            slotTaken = existing.length > 0;
          } else if (adapters.election) {
            slotTaken = adapters.election.hasActiveAssignmentSlot(eId, puId);
          }
          if (slotTaken) {
            blockingIssues.push({
              code: 'DUPLICATE_UNIQUE',
              table: 'agent_assignments',
              id: puId,
              message: `Conflict: Polling Unit ${puId} already has another ACTIVE agent assigned for election ${eId}.`,
            });
          }
        }
      }
    }

    const voteScoreRows =
      entry.relatedRecordsSnapshot.find((r) => r.table === 'candidate_vote_scores')?.rows || [];
    if (voteScoreRows.length > 0) {
      const missingCands = await missingIdsInSupabaseOrSet(
        'candidates',
        voteScoreRows.map((s) => String(s.candidate_id || '')),
        adapters.election?.hasCandidate
      );
      for (const id of missingCands) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'candidates',
          id,
          message: `Missing Candidate (${id}) referenced by saved vote scores.`,
        });
      }
    }

    const uniqueToken = String(pRow.unique_token || '').trim();
    const authEmail = String(pRow.auth_login_email || '').trim().toLowerCase();
    if (pRow.status !== undefined) {
      const statusCheck = normalizeAgentStatusStrict(pRow.status);
      if (!statusCheck.ok) {
        blockingIssues.push({
          code: 'NOT_ELIGIBLE',
          table: 'polling_unit_agents',
          id: entry.sourceRecordId,
          message: `Invalid agent status in backup snapshot: ${statusCheck.error}`,
        });
      }
    }
    if (pRow.id_card_status !== undefined && pRow.id_card_status !== null && String(pRow.id_card_status).trim() !== '') {
      const idStatusCheck = normalizeIdCardStatusStrict(pRow.id_card_status);
      if (!idStatusCheck.ok) {
        blockingIssues.push({
          code: 'NOT_ELIGIBLE',
          table: 'polling_unit_agents',
          id: entry.sourceRecordId,
          message: `Invalid agent ID card status in backup snapshot: ${idStatusCheck.error}`,
        });
      }
    }

    if (isSupabaseDbReady()) {
      if (uniqueToken) {
        const tokenMatches = await fetchRawRowsByEq<Record<string, unknown>>(
          'polling_unit_agents',
          'unique_token',
          uniqueToken,
          'select=id'
        );
        if (tokenMatches.some((m) => String(m.id || '') !== entry.sourceRecordId)) {
          blockingIssues.push({
            code: 'DUPLICATE_UNIQUE',
            table: 'polling_unit_agents',
            id: uniqueToken,
            message: `Conflict: an active agent already uses unique token "${uniqueToken}".`,
          });
        }
      }
      if (authEmail) {
        const emailMatches = await fetchRawRowsByEq<Record<string, unknown>>(
          'polling_unit_agents',
          'auth_login_email',
          authEmail,
          'select=id'
        );
        if (emailMatches.some((m) => String(m.id || '') !== entry.sourceRecordId)) {
          blockingIssues.push({
            code: 'DUPLICATE_UNIQUE',
            table: 'polling_unit_agents',
            id: authEmail,
            message: `Conflict: an active agent already uses login email "${authEmail}".`,
          });
        }
      }
    } else if (adapters.election?.hasAgent('', uniqueToken, authEmail)) {
      blockingIssues.push({
        code: 'DUPLICATE_UNIQUE',
        table: 'polling_unit_agents',
        id: uniqueToken || authEmail,
        message: `Conflict: an active agent already uses token or login email (${uniqueToken || authEmail}).`,
      });
    }
  }

  if (entry.moduleKey === 'election_reports') {
    const reportRows =
      entry.relatedRecordsSnapshot.find((r) => r.table === 'election_reports')?.rows ||
      (entry.primaryRowSnapshot?.id ? [entry.primaryRowSnapshot] : []);
    if (reportRows.length > 0) {
      const missingElec = await missingIdsInSupabaseOrSet(
        'elections',
        reportRows.map((r) => String(r.election_id || '')),
        adapters.election?.hasElection
      );
      for (const id of missingElec) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'elections',
          id,
          message: `Missing parent Election (${id}) for election reports.`,
        });
      }

      const missingAgents = await missingIdsInSupabaseOrSet(
        'polling_unit_agents',
        reportRows.map((r) => String(r.agent_id || '')).filter(Boolean),
        adapters.election?.hasAgent
      );
      for (const id of missingAgents) {
        warnings.push({
          code: 'MISSING_DEPENDENCY',
          table: 'polling_unit_agents',
          id,
          message: `Orphaned report references deleted agent (${id}); report will be restored with agent reference unassigned/preserved.`,
        });
      }

      const repIds = reportRows.map((r) => String(r.id || '')).filter(Boolean);
      if (repIds.length > 0) {
        const existingReps = isSupabaseDbReady()
          ? await fetchRawRowsIn<Record<string, unknown>>('election_reports', 'id', repIds, 'select=id')
          : repIds
              .filter((rid) => adapters.election?.hasReport(rid))
              .map((rid) => ({ id: rid }));
        for (const ex of existingReps) {
          blockingIssues.push({
            code: 'DUPLICATE_ID',
            table: 'election_reports',
            id: String(ex.id),
            message: `Conflict: election report ${String(ex.id)} already exists in live database.`,
          });
        }
      }
    }

    const voteScoreRows =
      entry.relatedRecordsSnapshot.find((r) => r.table === 'candidate_vote_scores')?.rows || [];
    if (voteScoreRows.length > 0) {
      const missingCands = await missingIdsInSupabaseOrSet(
        'candidates',
        voteScoreRows.map((s) => String(s.candidate_id || '')),
        adapters.election?.hasCandidate
      );
      for (const id of missingCands) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'candidates',
          id,
          message: `Missing Candidate (${id}) referenced by vote score snapshot.`,
        });
      }
    }
  }

  // Additional foreign-key dependency checks for expanded portal & trigger-captured tables
  if (entry.sourceTable === 'agent_assignments' && pRow) {
    const parentChecks: Array<[string, unknown, string]> = [
      ['polling_unit_agents', pRow.agent_id, 'Parent Agent'],
      ['elections', pRow.election_id, 'Election'],
      ['lgas', pRow.lga_id, 'LGA'],
      ['wards', pRow.ward_id, 'Ward'],
      ['polling_units', pRow.polling_unit_id, 'Polling Unit'],
    ];
    for (const [tbl, rawId, label] of parentChecks) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      const missing = await missingIdsInSupabaseOrSet(tbl, [id]);
      if (missing.length > 0) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: tbl,
          id,
          message: `Missing ${label} (${id}) required before restoring agent assignment.`,
        });
      }
    }
  }

  if (entry.sourceTable === 'agent_id_cards' || entry.sourceTable === 'agent_card_verifications') {
    const agId = String(pRow.agent_id || '').trim();
    const cardVerifStatus = pRow.verification_status !== undefined ? normalizeCardVerificationStatusStrict(pRow.verification_status) : null;
    if (cardVerifStatus && !cardVerifStatus.ok) {
      blockingIssues.push({
        code: 'NOT_ELIGIBLE',
        table: entry.sourceTable,
        id: entry.sourceRecordId,
        message: `Invalid verification status in ID card backup: ${cardVerifStatus.error}`,
      });
    }

    if (!agId) {
      blockingIssues.push({
        code: 'MISSING_DEPENDENCY',
        table: 'polling_unit_agents',
        id: entry.sourceRecordId,
        message: `Orphaned ${entry.sourceTable} record has no parent agent_id and cannot be restored as an authorized ID card.`,
      });
    } else {
      const parentRows = isSupabaseDbReady()
        ? await fetchRawRowsByEq<Record<string, unknown>>('polling_unit_agents', 'id', agId)
        : [];
      const parentExists = isSupabaseDbReady()
        ? parentRows.length > 0
        : Boolean(adapters.election?.hasAgent(agId));
      if (!parentExists) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'polling_unit_agents',
          id: agId,
          message: `Missing parent Agent (${agId}). Restore the Election Agent before restoring their ID Card.`,
        });
      } else if (parentRows.length > 0) {
        const parent = parentRows[0];
        const parentStatus = String(parent.status || '').trim().toUpperCase();
        const blockedAgentStatuses = new Set(['REJECTED', 'REVOKED', 'DEACTIVATED', 'ARCHIVED', 'SUSPENDED']);
        if (blockedAgentStatuses.has(parentStatus)) {
          blockingIssues.push({
            code: 'NOT_ELIGIBLE',
            table: entry.sourceTable,
            id: entry.sourceRecordId,
            message: `Cannot restore authorized ID card: parent Agent (${agId}) is currently "${parentStatus}". Reactivate the agent first.`,
          });
        }
        const snapStatus = String(pRow.verification_status || '').trim().toUpperCase();
        const parentCardStatus = String(parent.id_card_status || '').trim().toUpperCase();
        if (snapStatus === 'APPROVED' && parentCardStatus !== 'APPROVED') {
          blockingIssues.push({
            code: 'NOT_ELIGIBLE',
            table: entry.sourceTable,
            id: entry.sourceRecordId,
            message: `Unauthorized ID card restore blocked: snapshot claims APPROVED status while Agent (${agId}) has id_card_status="${parentCardStatus || 'NOT_ENROLLED'}".`,
          });
        }
        const snapName = String(pRow.full_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
        const parentName = String(parent.full_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (snapName && parentName && snapName !== parentName) {
          blockingIssues.push({
            code: 'NOT_ELIGIBLE',
            table: entry.sourceTable,
            id: entry.sourceRecordId,
            message: `Identity mismatch blocked: ID card holder "${pRow.full_name}" does not match canonical agent "${parent.full_name}" (${agId}).`,
          });
        }
      }

      if (isSupabaseDbReady() && entry.sourceTable === 'agent_id_cards') {
        const existingCardsForAgent = await fetchRawRowsByEq<Record<string, unknown>>(
          'agent_id_cards',
          'agent_id',
          agId,
          'select=id,card_number'
        );
        if (existingCardsForAgent.some((c) => String(c.id || '') !== entry.sourceRecordId)) {
          blockingIssues.push({
            code: 'DUPLICATE_UNIQUE',
            table: 'agent_id_cards',
            id: agId,
            message: `Conflict: Agent (${agId}) already has an active ID card (${String(existingCardsForAgent[0]?.card_number || existingCardsForAgent[0]?.id)}).`,
          });
        }
        const cardNum = String(pRow.card_number || '').trim();
        if (cardNum) {
          const dupCardNum = await fetchRawRowsByEq<Record<string, unknown>>(
            'agent_id_cards',
            'card_number',
            cardNum,
            'select=id'
          );
          if (dupCardNum.some((c) => String(c.id || '') !== entry.sourceRecordId)) {
            blockingIssues.push({
              code: 'DUPLICATE_UNIQUE',
              table: 'agent_id_cards',
              id: cardNum,
              message: `Conflict: card number "${cardNum}" is already assigned to another active ID card.`,
            });
          }
        }
        const qrTok = String(pRow.qr_verification_token || '').trim();
        if (qrTok) {
          const dupQr = await fetchRawRowsByEq<Record<string, unknown>>(
            'agent_id_cards',
            'qr_verification_token',
            qrTok,
            'select=id'
          );
          if (dupQr.some((c) => String(c.id || '') !== entry.sourceRecordId)) {
            blockingIssues.push({
              code: 'DUPLICATE_UNIQUE',
              table: 'agent_id_cards',
              id: qrTok,
              message: `Conflict: QR verification token "${qrTok}" is already active on another ID card.`,
            });
          }
        }
      }
    }
  }

  if (entry.sourceTable === 'ec8a_documents' || entry.sourceTable === 'candidate_vote_scores') {
    if (pRow.report_id) {
      const repId = String(pRow.report_id).trim();
      const missingRep = await missingIdsInSupabaseOrSet('election_reports', [repId], adapters.election?.hasReport);
      if (missingRep.length > 0) {
        blockingIssues.push({
          code: 'MISSING_DEPENDENCY',
          table: 'election_reports',
          id: repId,
          message: `Missing parent Election Report (${repId}). Restore the Election Report first.`,
        });
      }
    }
  }

  if (entry.sourceTable === 'town_hall_comments' && pRow.topic_id) {
    const topId = String(pRow.topic_id).trim();
    const missingTop = await missingIdsInSupabaseOrSet('town_hall_topics', [topId], adapters.portal?.hasTownHallTopic);
    if (missingTop.length > 0) {
      blockingIssues.push({
        code: 'MISSING_DEPENDENCY',
        table: 'town_hall_topics',
        id: topId,
        message: `Missing parent Town Hall Topic (${topId}). Restore the topic first.`,
      });
    }
  }

  // Verify archived storage media integrity for any entry that recorded bytesArchived = true,
  // and clearly warn if a backup only holds database JSON without Storage binary bytes.
  for (const sRef of entry.storageBackups) {
    if (sRef.bytesArchived) {
      const buf = await readArchiveBufferForStorageRef(sRef);
      if (!buf || buf.length === 0) {
        blockingIssues.push({
          code: 'ARCHIVE_UNAVAILABLE',
          table: 'storage',
          id: sRef.archivePath,
          message: `Archived Storage binary missing for ${sRef.originalName || sRef.originalPath}.`,
        });
      } else if (sRef.sha256) {
        const hash = crypto.createHash('sha256').update(buf).digest('hex');
        if (hash !== sRef.sha256) {
          blockingIssues.push({
            code: 'ARCHIVE_UNAVAILABLE',
            table: 'storage',
            id: sRef.archivePath,
            message: `Archived Storage binary SHA-256 mismatch for ${sRef.originalName || sRef.originalPath}.`,
          });
        }
      }
    } else if (sRef.originalPath) {
      let liveBinaryStillPresent = false;
      if (isSupabaseAdminConfigured() && sRef.originalBucket) {
        const objCheck = await verifySupabaseObjectExists(sRef.originalBucket, sRef.originalPath).catch(
          () => false
        );
        liveBinaryStillPresent = typeof objCheck === 'object' && objCheck !== null ? Boolean((objCheck as any).exists) : Boolean(objCheck);
      }
      if (!liveBinaryStillPresent) {
        warnings.push({
          code: 'ARCHIVE_UNAVAILABLE',
          table: 'storage',
          id: sRef.originalPath,
          message: `Database JSON metadata is recoverable, but raw Storage bytes for "${sRef.originalName || sRef.originalPath}" were not archived separately (${sRef.originalBucket}/${sRef.originalPath}).`,
        });
      }
    }
  }

  return {
    entryId: entry.id,
    canRestore: blockingIssues.length === 0,
    hasOptionalWarnings: warnings.length > 0,
    blockingIssues,
    warnings,
    willRestoreCounts,
  };
}

function checkLocalPrimaryExists(entry: RecycleBinEntry): boolean {
  const id = entry.sourceRecordId;
  switch (entry.moduleKey) {
    case 'projects':
      return Boolean(adapters.portal?.hasProject(id));
    case 'legislative':
      return Boolean(adapters.portal?.hasLegislative(id));
    case 'programs':
      return Boolean(adapters.portal?.hasProgram(id));
    case 'news':
      return Boolean(adapters.portal?.hasNews(id));
    case 'gallery':
      return Boolean(adapters.portal?.hasGallery(id));
    case 'contacts':
      return Boolean(adapters.portal?.hasContact(id));
    case 'applications':
      return Boolean(adapters.portal?.hasApplication(id));
    case 'petitions':
      return Boolean(adapters.portal?.hasPetition(id));
    case 'town_hall':
      return Boolean(adapters.portal?.hasTownHallTopic(id));
    case 'election_agents':
      return Boolean(adapters.election?.hasAgent(id));
    case 'admin_users':
      return Boolean(adapters.auth?.hasAdminUser(id));
    case 'blocked_ips':
      return Boolean(adapters.auth?.hasBlockedIp(id));
    case 'portal_backups':
      return Boolean(adapters.backups?.hasBackup(id));
    case 'media_vault':
      return Boolean(getStoredUploadMetaSync(id));
    default:
      return false;
  }
}

// ==================== COMPLETE RESTORATION ====================

async function restoreArchivedStorageBackups(storageBackups: StorageBackupRef[]): Promise<number> {
  let restoredFiles = 0;
  for (const sRef of storageBackups) {
    const buf = sRef.bytesArchived ? await readArchiveBufferForStorageRef(sRef) : null;
    if (sRef.uploadId && sRef.meta) {
      await restoreStoredUploadFromBackup({
        meta: sRef.meta as unknown as StoredUploadMetadata,
        fileBuffer: buf,
      });
      restoredFiles += 1;
      continue;
    }
    if (buf && isSupabaseAdminConfigured() && sRef.originalBucket && sRef.originalPath) {
      await uploadFileToSupabaseStorageStrict({
        bucketName: sRef.originalBucket,
        storagePath: sRef.originalPath,
        fileBuffer: buf,
        contentType: sRef.mimeType || 'application/octet-stream',
        upsert: true,
      });
      restoredFiles += 1;
    }
  }
  return restoredFiles;
}

export async function restoreRecycleBinEntry(params: {
  entryId: string;
  actor: { email: string; role: string };
}): Promise<RestoreResult> {
  const entry = await findEntryByIdRaw(params.entryId);
  if (!entry) {
    throw new RecycleBinError(404, 'ENTRY_NOT_FOUND', 'Recycle Bin entry not found.');
  }
  if (!isRoleAllowedForModule(params.actor.role, entry.moduleKey)) {
    await appendRecycleBinAuditLog({
      entryId: entry.id,
      action: 'RESTORE_BLOCKED_RBAC',
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      moduleKey: entry.moduleKey,
      sourceTable: entry.sourceTable,
      sourceRecordId: entry.sourceRecordId,
      status: 'BLOCKED',
      details: `Role "${params.actor.role}" attempted unauthorized restore for module "${entry.moduleKey}".`,
    });
    throw new RecycleBinError(
      403,
      'FORBIDDEN_MODULE',
      `Your role (${params.actor.role}) is not authorized to restore records from ${MODULE_LABELS[entry.moduleKey]}.`
    );
  }

  const preflight = await checkRestoreDependencies(entry);
  if (!preflight.canRestore) {
    const primaryReason = preflight.blockingIssues.map((i) => i.message).join(' ');
    await appendRecycleBinAuditLog({
      entryId: entry.id,
      action: 'RESTORE_BLOCKED',
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      moduleKey: entry.moduleKey,
      sourceTable: entry.sourceTable,
      sourceRecordId: entry.sourceRecordId,
      status: 'BLOCKED',
      details: `Restore blocked: ${primaryReason}`,
      metadata: { blockingIssues: preflight.blockingIssues },
    });
    throw new RecycleBinError(409, preflight.blockingIssues[0]?.code || 'RESTORE_BLOCKED', primaryReason, {
      preflight,
    });
  }

  const restoredCounts: Record<string, number> = {};
  const warnings = preflight.warnings.map((w) => w.message);

  // Fast-path: Global Trigger backup record (gdr_*) delegates to SQL restore_global_deleted_record() / restore_deleted_record()
  if (entry.isVirtualGlobalTrigger && entry.globalTriggerBackupId) {
    const globalRestoreRes = await restoreGlobalDeletedRecordInSupabase({
      backupId: entry.globalTriggerBackupId,
      restoredBy: params.actor.email,
      sourceTable: entry.sourceTable,
      recordId: entry.sourceRecordId,
      rowData: entry.primaryRowSnapshot,
    });
    if (!globalRestoreRes.ok) {
      await appendRecycleBinAuditLog({
        entryId: entry.id,
        action: 'RESTORE_FAILED',
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        moduleKey: entry.moduleKey,
        sourceTable: entry.sourceTable,
        sourceRecordId: entry.sourceRecordId,
        status: 'FAILED',
        details: globalRestoreRes.error || 'Database trigger restore failed.',
        metadata: { code: globalRestoreRes.code },
      });
      throw new RecycleBinError(
        globalRestoreRes.code === 'DUPLICATE_ID' ||
          globalRestoreRes.code === 'DUPLICATE_UNIQUE' ||
          globalRestoreRes.code === 'MISSING_DEPENDENCY' ||
          globalRestoreRes.code === 'ALREADY_RESTORED'
          ? 409
          : 400,
        globalRestoreRes.code || 'RESTORE_FAILED',
        globalRestoreRes.error || 'Unable to restore backed-up database record.'
      );
    }

    restoredCounts[entry.sourceTable] = 1;
    if (adapters.globalTriggerSync) {
      await adapters.globalTriggerSync.onRowRestored(entry.sourceTable, entry.primaryRowSnapshot);
    }
    const nowIso = new Date().toISOString();
    const updatedEntry: RecycleBinEntry = {
      ...entry,
      restoreStatus: 'RESTORED',
      restoredAt: nowIso,
      restoredByEmail: params.actor.email,
      restoredDetails: { restoredCounts, warnings },
      restoreError: null,
      updatedAt: nowIso,
    };
    await appendRecycleBinAuditLog({
      entryId: updatedEntry.id,
      action: 'RESTORE_SUCCEEDED',
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      moduleKey: updatedEntry.moduleKey,
      sourceTable: updatedEntry.sourceTable,
      sourceRecordId: updatedEntry.sourceRecordId,
      status: 'SUCCESS',
      details: `Restored trigger backup ${updatedEntry.recordTitle} (${updatedEntry.sourceTable}:${updatedEntry.sourceRecordId}).`,
      metadata: { restoredCounts, globalTriggerBackupId: entry.globalTriggerBackupId },
    });
    return {
      success: true,
      entry: sanitizeEntryForClient(updatedEntry),
      restoredCounts,
      restoredStorageFiles: 0,
      warnings,
    };
  }

  const storageBackedUploadIds = new Set(
    entry.storageBackups
      .filter((s) => Boolean(s.uploadId && s.meta))
      .map((s) => String(s.uploadId))
  );

  // 1. Restore PostgreSQL tables in strict topological parent -> child order FIRST
  //    so parent foreign keys (e.g. polling_unit_agents.id -> media_vault_assets.owner_agent_id) exist cleanly.
  if (isSupabaseDbReady()) {
    if (entry.moduleKey !== 'election_reports' && Object.keys(entry.primaryRowSnapshot).length > 0) {
      const pkCol = getPkColumnForTable(entry.sourceTable);
      // Guard optional created_by_admin_id FK if referencing a deleted admin
      const rowCopy = { ...entry.primaryRowSnapshot };
      if (rowCopy.created_by_admin_id) {
        const adminExists = await rowExistsInSupabase('admin_users', 'id', String(rowCopy.created_by_admin_id));
        if (!adminExists) {
          rowCopy.created_by_admin_id = null;
          warnings.push('Original created_by_admin_id no longer exists; restored safely with created_by_admin_id = null.');
        }
      }
      await insertRawRowsIfMissing(entry.sourceTable, rowCopy, pkCol);
      restoredCounts[entry.sourceTable] = 1;
    }

    for (const rel of entry.relatedRecordsSnapshot) {
      if (!Array.isArray(rel.rows) || rel.rows.length === 0) continue;
      // media_vault_assets rows that have archived Storage backups are restored via restoreArchivedStorageBackups below
      const rowsToInsert =
        rel.table === 'media_vault_assets'
          ? rel.rows.filter((r) => !storageBackedUploadIds.has(String(r.id || '')))
          : rel.rows;
      if (rowsToInsert.length === 0) continue;
      const onConflict = rel.onConflict || getPkColumnForTable(rel.table);
      await insertRawRowsIfMissing(rel.table, rowsToInsert, onConflict);
      restoredCounts[rel.table] = (restoredCounts[rel.table] || 0) + rowsToInsert.length;
    }
  }

  // 2. Restore Storage / media vault objects & metadata after parent SQL rows exist
  const restoredStorageFiles = await restoreArchivedStorageBackups(entry.storageBackups);
  if (entry.storageBackups.length > 0 && isSupabaseDbReady()) {
    const backedMetaCount = entry.storageBackups.filter((s) => Boolean(s.uploadId && s.meta)).length;
    if (backedMetaCount > 0 && entry.moduleKey !== 'media_vault') {
      restoredCounts.media_vault_assets = (restoredCounts.media_vault_assets || 0) + backedMetaCount;
    }
  }

  // 3. Synchronize in-memory runtime stores & disk persistence
  const storeSnap = entry.storeSnapshot || {};
  switch (entry.moduleKey) {
    case 'projects':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreProject(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.projects = restoredCounts.projects || 1;
      break;
    case 'legislative':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreLegislative(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.legislative_records = restoredCounts.legislative_records || 1;
      break;
    case 'programs':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreProgram(
          storeSnap.item as Record<string, unknown>,
          (storeSnap.drafts || {}) as Record<string, unknown>
        );
      }
      restoredCounts.empowerment_programs = restoredCounts.empowerment_programs || 1;
      break;
    case 'news':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreNews(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.news_articles = restoredCounts.news_articles || 1;
      break;
    case 'gallery':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreGallery(
          storeSnap.item as Record<string, unknown>,
          storeSnap.engagement as Record<string, unknown> | undefined
        );
      }
      restoredCounts.gallery_items = restoredCounts.gallery_items || 1;
      break;
    case 'contacts':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreContact(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.contact_submissions = restoredCounts.contact_submissions || 1;
      break;
    case 'applications':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreApplication(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.program_applications = restoredCounts.program_applications || 1;
      break;
    case 'petitions':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restorePetition(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.citizen_petitions = restoredCounts.citizen_petitions || 1;
      break;
    case 'town_hall':
      if (adapters.portal && storeSnap.item) {
        await adapters.portal.restoreTownHallTopic(storeSnap.item as Record<string, unknown>);
      }
      restoredCounts.town_hall_topics = restoredCounts.town_hall_topics || 1;
      break;
    case 'election_agents':
      if (adapters.election) {
        await adapters.election.restoreAgentCascade(storeSnap);
      }
      restoredCounts.polling_unit_agents = restoredCounts.polling_unit_agents || 1;
      break;
    case 'election_reports':
      if (adapters.election) {
        await adapters.election.restoreOrphanedReportsBatch(storeSnap);
      }
      break;
    case 'admin_users':
      if (adapters.auth && storeSnap.user) {
        await adapters.auth.restoreAdminUser(storeSnap.user as Record<string, unknown>);
      }
      restoredCounts.admin_users = restoredCounts.admin_users || 1;
      break;
    case 'blocked_ips':
      if (adapters.auth && storeSnap.record) {
        await adapters.auth.restoreBlockedIp(storeSnap.record as Record<string, unknown>);
      }
      restoredCounts.blocked_ips = restoredCounts.blocked_ips || 1;
      break;
    case 'portal_backups':
      if (adapters.backups && storeSnap.snapshot) {
        await adapters.backups.restoreBackupSnapshot(storeSnap.snapshot as Record<string, unknown>);
      }
      restoredCounts.portal_backups = restoredCounts.portal_backups || 1;
      break;
    case 'media_vault':
      restoredCounts.media_vault_assets = restoredCounts.media_vault_assets || 1;
      break;
  }

  await storageBackend.flushPendingWrites();

  const nowIso = new Date().toISOString();
  const updatedEntry: RecycleBinEntry = {
    ...entry,
    restoreStatus: 'RESTORED',
    restoredAt: nowIso,
    restoredByEmail: params.actor.email,
    restoredDetails: {
      restoredCounts,
      restoredStorageFiles,
      warnings,
    },
    updatedAt: nowIso,
    ...(entry.isVirtualLegacy ? { id: `rbin_legacy_${entry.legacyBackupId}_${Date.now().toString(36)}`, isVirtualLegacy: false } : {}),
  };

  await saveUpdatedEntry(updatedEntry);
  await appendRecycleBinAuditLog({
    entryId: updatedEntry.id,
    action: 'RESTORE_SUCCEEDED',
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    moduleKey: updatedEntry.moduleKey,
    sourceTable: updatedEntry.sourceTable,
    sourceRecordId: updatedEntry.sourceRecordId,
    status: 'SUCCESS',
    details: `Restored ${updatedEntry.recordTitle} (${updatedEntry.sourceTable}:${updatedEntry.sourceRecordId}); files=${restoredStorageFiles}, counts=${JSON.stringify(restoredCounts)}.`,
    metadata: { restoredCounts, restoredStorageFiles, warnings },
  });

  return {
    success: true,
    entry: sanitizeEntryForClient(updatedEntry),
    restoredCounts,
    restoredStorageFiles,
    warnings,
  };
}

// ==================== PERMANENT DELETION (CHIEF ADMIN ONLY) ====================

async function verifyChiefAdminAuthorizationOnServer(actor: {
  email: string;
  role: string;
}): Promise<{ authorized: boolean; reason?: string }> {
  if (actor.role !== 'Chief Administrator') {
    return {
      authorized: false,
      reason: `Non-Chief Administrator (${actor.role}) attempted permanent deletion.`,
    };
  }
  const normalizedEmail = String(actor.email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    return { authorized: false, reason: 'Authenticated actor email is missing.' };
  }
  if (isSupabaseDbReady()) {
    try {
      const dbUsers = await fetchRawRowsByEq<Record<string, unknown>>(
        'admin_users',
        'email',
        normalizedEmail,
        'select=id,email,admin_role,status'
      );
      if (dbUsers.length > 0) {
        const dbUser = dbUsers[0];
        const liveRole = String(dbUser.admin_role || dbUser.role || '').trim();
        const liveStatus = String(dbUser.status || 'Active').trim();
        if (liveRole !== 'Chief Administrator' || liveStatus === 'Inactive') {
          return {
            authorized: false,
            reason: `Live database admin record for ${normalizedEmail} is not an active Chief Administrator.`,
          };
        }
      }
    } catch {
      // If admin_users query fails transiently, fall back to session verification enforced by requireAdminAuth
    }
  }
  return { authorized: true };
}

export async function permanentlyDeleteRecycleBinEntry(params: {
  entryId: string;
  actor: { email: string; role: string };
  confirmPermanentDelete: boolean;
  confirmBackupNoLongerNeeded: boolean;
  confirmationPhrase: string;
  reason: string;
}): Promise<PermanentDeleteResult> {
  const rbacCheck = await verifyChiefAdminAuthorizationOnServer(params.actor);
  if (!rbacCheck.authorized) {
    await appendRecycleBinAuditLog({
      entryId: params.entryId,
      action: 'PERMANENT_DELETE_BLOCKED_RBAC',
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      status: 'BLOCKED',
      details: rbacCheck.reason || `Non-Chief Administrator (${params.actor.role}) attempted permanent deletion on entry ${params.entryId}.`,
    });
    throw new RecycleBinError(
      403,
      'CHIEF_ADMIN_ONLY',
      'Permanent deletion is strictly restricted to active Chief Administrators.'
    );
  }

  if (params.confirmPermanentDelete !== true || params.confirmBackupNoLongerNeeded !== true) {
    throw new RecycleBinError(
      400,
      'CONFIRMATION_REQUIRED',
      'Both explicit permanent-delete confirmation and confirmation that the backup is no longer needed are required.'
    );
  }

  if (String(params.confirmationPhrase || '').trim() !== PERMANENT_DELETE_PHRASE) {
    throw new RecycleBinError(
      400,
      'INVALID_CONFIRMATION_PHRASE',
      `Type exact phrase "${PERMANENT_DELETE_PHRASE}" to confirm permanent deletion.`
    );
  }

  const cleanReason = String(params.reason || '').trim();
  if (cleanReason.length < 5) {
    throw new RecycleBinError(
      400,
      'REASON_REQUIRED',
      'Provide a clear administrative reason (at least 5 characters) before permanently purging a backup.'
    );
  }

  const entry = await findEntryByIdRaw(params.entryId);
  if (!entry) {
    throw new RecycleBinError(404, 'ENTRY_NOT_FOUND', 'Recycle Bin entry not found.');
  }
  if (entry.isVirtualLegacy) {
    throw new RecycleBinError(
      400,
      'LEGACY_BACKUP_PROTECTED',
      `Records in legacy table "${LEGACY_CLEANUP_BACKUP_TABLE}" are preserved read-only for compliance and cannot be purged through Recycle Bin permanent deletion.`
    );
  }
  if (entry.restoreStatus === 'PERMANENTLY_DELETED') {
    throw new RecycleBinError(409, 'ALREADY_PERMANENTLY_DELETED', 'This entry has already been permanently deleted.');
  }

  // Dependency safety check: make sure no OTHER available entry depends on the same archive paths
  const allOtherEntries = (await loadAllEntriesRaw()).filter(
    (o) => o.id !== entry.id && o.restoreStatus === 'DELETED'
  );
  const protectedArchivePaths = new Set<string>();
  for (const other of allOtherEntries) {
    for (const ref of other.storageBackups) {
      if (ref.archivePath) protectedArchivePaths.add(`${ref.archiveBucket}:${ref.archivePath}`);
    }
  }

  let deletedArchiveObjects = 0;
  for (const ref of entry.storageBackups) {
    if (!ref.bytesArchived) continue;
    const key = `${ref.archiveBucket}:${ref.archivePath}`;
    if (!protectedArchivePaths.has(key)) {
      if (isSupabaseAdminConfigured() && ref.archivePath) {
        await deleteFileFromSupabaseStorage(ref.archiveBucket, ref.archivePath).catch(() => undefined);
      }
      if (ref.localArchiveRelPath) {
        const abs = resolveLocalArchiveFile(ref.localArchiveRelPath);
        if (abs && fs.existsSync(abs)) {
          fs.unlinkSync(abs);
        }
        if (storageBackend.isRemoteEnabled()) {
          await storageBackend
            .deleteObjectRemote(`${RECYCLE_BIN_ARCHIVE_PREFIX}/${ref.localArchiveRelPath}`)
            .catch(() => undefined);
        }
      }
      deletedArchiveObjects += 1;
    }
  }

  // Remove entry archive folder cleanly if empty
  try {
    const entryDir = path.resolve(getRecycleBinArchiveRootDir(), safeSegment(entry.id));
    if (fs.existsSync(entryDir)) {
      fs.rmSync(entryDir, { recursive: true, force: true });
    }
  } catch {
    // non-fatal
  }

  const nowIso = new Date().toISOString();
  const isGlobalTriggerPurge = Boolean(entry.isVirtualGlobalTrigger && entry.globalTriggerBackupId);
  const purgedEntry: RecycleBinEntry = {
    ...entry,
    ...(isGlobalTriggerPurge
      ? {
          id: `rbin_gdr_${safeSegment(String(entry.globalTriggerBackupId))}`,
          isVirtualGlobalTrigger: false,
          legacyBackupTable: GLOBAL_DELETED_RECORDS_TABLE,
          legacyBackupId: String(entry.globalTriggerBackupId),
        }
      : {}),
    restoreStatus: 'PERMANENTLY_DELETED',
    primaryRowSnapshot: {},
    relatedRecordsSnapshot: [],
    storeSnapshot: {},
    storageBackups: entry.storageBackups.map((s) => ({
      ...s,
      bytesArchived: false,
      archiveVerified: false,
      note: 'Backup payload permanently purged by Chief Administrator.',
    })),
    permanentlyDeletedAt: nowIso,
    permanentlyDeletedByEmail: params.actor.email,
    permanentDeleteReason: cleanReason,
    updatedAt: nowIso,
  };

  if (isGlobalTriggerPurge && entry.globalTriggerBackupId) {
    await updateGlobalDeletedRecordInSupabase(entry.globalTriggerBackupId, {
      status: 'permanently_deleted',
      restored_by: params.actor.email,
    });
  }
  await saveUpdatedEntry(purgedEntry);
  await storageBackend.flushPendingWrites();

  await appendRecycleBinAuditLog({
    entryId: purgedEntry.id,
    action: 'PERMANENT_DELETE_CONFIRMED',
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    moduleKey: purgedEntry.moduleKey,
    sourceTable: purgedEntry.sourceTable,
    sourceRecordId: purgedEntry.sourceRecordId,
    status: 'WARNING',
    details: `Permanently purged backup ${purgedEntry.id} (${purgedEntry.recordTitle}) from Recycle Bin; deletedArchiveObjects=${deletedArchiveObjects}; reason="${cleanReason}".`,
    metadata: {
      deletedArchiveObjects,
      reason: cleanReason,
      ...(isGlobalTriggerPurge ? { globalTriggerBackupId: entry.globalTriggerBackupId } : {}),
    },
  });

  return {
    success: true,
    entry: sanitizeEntryForClient(purgedEntry),
    deletedArchiveObjects,
  };
}

// ==================== EXPRESS ROUTES ====================

export function mountRecycleBinRoutes(app: Express): void {
  const sendErr = (res: any, err: unknown, fallback: string) => {
    if (err instanceof RecycleBinError) {
      return res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      });
    }
    const msg = err instanceof Error ? err.message : fallback;
    return res.status(500).json({ error: msg || fallback });
  };

  app.get(
    '/api/admin/recycle-bin/entries',
    requireAdminAuth({
      allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'],
    }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const result = await queryRecycleBinEntries({
          actorRole: req.adminSession!.role,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          moduleKey: typeof req.query.module === 'string' ? req.query.module : undefined,
          restoreStatus: typeof req.query.status === 'string' ? req.query.status : undefined,
          backupStatus: typeof req.query.backupStatus === 'string' ? req.query.backupStatus : undefined,
          dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
          dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
          legacyOnly: req.query.legacyOnly === 'true' || req.query.legacyOnly === '1',
          sortBy:
            req.query.sortBy === 'recordTitle' ||
            req.query.sortBy === 'moduleKey' ||
            req.query.sortBy === 'restoreStatus'
              ? req.query.sortBy
              : 'deletedAt',
          sortDir: req.query.sortDir === 'asc' ? 'asc' : 'desc',
          page: req.query.page ? Number(req.query.page) : 1,
          pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20,
        });
        return res.json({
          items: result.entries,
          entries: result.entries,
          total: result.total,
          page: result.page,
          pageSize: result.pageSize,
          totalPages: Math.max(1, Math.ceil(result.total / result.pageSize)),
          stats: result.stats,
          allowedModules: getAllowedModulesForRole(req.adminSession!.role),
          moduleLabels: MODULE_LABELS,
        });
      } catch (err) {
        return sendErr(res, err, 'Failed to load Global Recycle Bin entries.');
      }
    }
  );

  app.get(
    '/api/admin/recycle-bin/entries/:id',
    requireAdminAuth({
      allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'],
    }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const entry = await findEntryByIdRaw(req.params.id);
        if (!entry) {
          return res.status(404).json({ error: 'Recycle Bin entry not found.' });
        }
        if (!isRoleAllowedForModule(req.adminSession!.role, entry.moduleKey)) {
          return res.status(403).json({
            error: `Role "${req.adminSession!.role}" cannot inspect records from ${MODULE_LABELS[entry.moduleKey]}.`,
            code: 'FORBIDDEN_MODULE',
          });
        }
        const preflight = await checkRestoreDependencies(entry);
        return res.json({
          entry: sanitizeEntryForClient(entry),
          preflight,
        });
      } catch (err) {
        return sendErr(res, err, 'Failed to inspect Recycle Bin entry.');
      }
    }
  );

  app.post(
    '/api/admin/recycle-bin/entries/:id/restore',
    requireAdminAuth({
      allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'],
    }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const result = await restoreRecycleBinEntry({
          entryId: req.params.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
        });
        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          'Recycle Bin Record Restored',
          'SUCCESS',
          authEngine.getClientIp(req),
          `Restored ${result.entry.recordTitle} (${result.entry.sourceTable}:${result.entry.sourceRecordId}).`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        return res.json(result);
      } catch (err) {
        return sendErr(res, err, 'Failed to restore record from Recycle Bin.');
      }
    }
  );

  app.post(
    '/api/admin/recycle-bin/entries/:id/permanent-delete',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        if (
          !req.adminUser ||
          req.adminUser.status === 'Inactive' ||
          req.adminUser.role !== 'Chief Administrator' ||
          req.adminSession?.role !== 'Chief Administrator'
        ) {
          return res.status(403).json({
            error: 'Permanent deletion is strictly restricted to active Chief Administrators.',
            code: 'CHIEF_ADMIN_ONLY',
          });
        }
        const body = (req.body || {}) as Record<string, unknown>;
        const result = await permanentlyDeleteRecycleBinEntry({
          entryId: req.params.id,
          actor: { email: req.adminUser.email, role: req.adminUser.role },
          confirmPermanentDelete: body.confirmPermanentDelete === true,
          confirmBackupNoLongerNeeded: body.confirmBackupNoLongerNeeded === true,
          confirmationPhrase: String(body.confirmationPhrase || ''),
          reason: String(body.reason || ''),
        });
        authEngine.logEvent(
          req.adminUser.email,
          req.adminUser.role,
          'Recycle Bin Permanent Deletion',
          'WARNING',
          authEngine.getClientIp(req),
          `Permanently deleted backup ${result.entry.id} (${result.entry.recordTitle}).`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        return res.json(result);
      } catch (err) {
        return sendErr(res, err, 'Failed to permanently delete Recycle Bin backup.');
      }
    }
  );

  app.get(
    '/api/admin/recycle-bin/health',
    requireAdminAuth({
      allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'],
    }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const health = await getRecycleBinHealth(req.adminSession!.role);
        return res.json(health);
      } catch (err) {
        return sendErr(res, err, 'Failed to evaluate Recycle Bin health.');
      }
    }
  );

  app.post(
    '/api/admin/recycle-bin/ensure-triggers',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const result = await ensureGlobalDeleteTriggersInSupabase();
        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          'Recycle Bin Trigger Coverage Synced',
          result.ok ? 'SUCCESS' : 'WARNING',
          authEngine.getClientIp(req),
          result.ok
            ? `Verified/attached DELETE backup trigger across ${result.tableCount ?? 0} public tables.`
            : `Trigger sync check returned: ${result.error || 'RPC unavailable'}`
        );
        return res.json(result);
      } catch (err) {
        return sendErr(res, err, 'Failed to sync global delete triggers.');
      }
    }
  );

  app.get(
    '/api/admin/recycle-bin/audit',
    requireAdminAuth({
      allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'],
    }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const logs = await listRecycleBinAuditLogs({
          actorRole: req.adminSession!.role,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          limit: req.query.limit ? Number(req.query.limit) : 200,
        });
        return res.json({ logs });
      } catch (err) {
        return sendErr(res, err, 'Failed to load Recycle Bin audit trail.');
      }
    }
  );
}
