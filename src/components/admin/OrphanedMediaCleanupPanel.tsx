import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { adminFetch } from '../../utils/adminAuth';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface CleanupActivityLogEntry {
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

interface CleanupExecutionItem {
  id: string;
  storageBucket: string;
  storagePath: string;
  originalName: string | null;
  storageStatus: 'DELETED' | 'ALREADY_MISSING' | 'STILL_EXISTS' | 'ERROR' | 'NOT_ATTEMPTED';
  metadataStatus: 'DELETED' | 'ALREADY_MISSING' | 'RETAINED' | 'ERROR' | 'NOT_ATTEMPTED';
  status: 'DELETED' | 'ALREADY_MISSING_CLEANED' | 'SKIPPED_ALREADY_CLEAN' | 'BLOCKED' | 'FAILED';
  detail: string;
  error: string | null;
  timestamp: string;
}

interface CleanupPreviewItem {
  id: string;
  storageBucket: string;
  storagePath: string;
  originalName: string | null;
  category: string | null;
  sizeBytes: number | null;
  storageExists: boolean | null;
  metadataExists: boolean;
  references: string[];
  status:
    | 'READY'
    | 'STORAGE_MISSING_METADATA_PRESENT'
    | 'STORAGE_PRESENT_METADATA_MISSING'
    | 'ALREADY_CLEANED'
    | 'BLOCKED_WRONG_BUCKET'
    | 'BLOCKED_PROTECTED_PATH'
    | 'BLOCKED_INVALID_PATH'
    | 'BLOCKED_REFERENCED'
    | 'ERROR';
  detail: string;
}

interface CleanupVerificationItem {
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

interface CleanupVerificationResult {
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

interface StoredCleanupState {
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

interface CleanupStatusResponse {
  configured: boolean;
  supabaseUrlConfigured: boolean;
  serviceRoleConfigured: boolean;
  backupTable: string;
  targetMetadataTable: string;
  targetBucket: string;
  expectedBackupCount: number;
  protectedPrefixes: string[];
  runInProgress: boolean;
  savedState: StoredCleanupState;
}

interface CleanupPreviewResponse {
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

interface CleanupExecutionResponse {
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

function formatDateTime(value: string | null | undefined): string {
  if (!value) return 'Never run';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function statusTextClass(status: string): string {
  if (
    status === 'DELETED' ||
    status === 'ALREADY_MISSING_CLEANED' ||
    status === 'ALREADY_CLEANED' ||
    status === 'SUCCESS' ||
    status === 'READY'
  ) {
    return 'text-emerald-700';
  }
  if (
    status === 'FAILED' ||
    status === 'ERROR' ||
    status === 'BLOCKED' ||
    status.startsWith('BLOCKED_')
  ) {
    return 'text-rose-700';
  }
  return 'text-amber-700';
}

export const OrphanedMediaCleanupPanel: React.FC = () => {
  const [statusData, setStatusData] = useState<CleanupStatusResponse | null>(null);
  const [preview, setPreview] = useState<CleanupPreviewResponse | null>(null);
  const [verification, setVerification] = useState<CleanupVerificationResult | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [busyAction, setBusyAction] = useState<'preview' | 'execute' | 'retry' | 'verify' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [confirmMode, setConfirmMode] = useState<'all' | 'retry' | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await adminFetch('/api/admin/cleanup-orphaned-agent-media/status');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Failed to load storage cleanup status.' });
        return;
      }
      setStatusData(data as CleanupStatusResponse);
      if (data.savedState?.lastVerification) {
        setVerification(data.savedState.lastVerification as CleanupVerificationResult);
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error loading storage cleanup status.' });
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const savedState = preview?.savedState ?? statusData?.savedState ?? null;
  const failedItems = (savedState?.lastItems ?? []).filter((item) => item.status === 'FAILED');
  const failedIds = failedItems.map((item) => item.id);

  const eligiblePreviewIds = preview
    ? preview.items
        .filter(
          (item) =>
            item.status === 'READY' ||
            item.status === 'STORAGE_MISSING_METADATA_PRESENT' ||
            item.status === 'STORAGE_PRESENT_METADATA_MISSING'
        )
        .map((item) => item.id)
    : [];

  const handlePreview = async () => {
    setBusyAction('preview');
    setFeedback(null);
    try {
      const res = await adminFetch('/api/admin/cleanup-orphaned-agent-media/preview');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Preview failed.' });
        return;
      }
      const parsed = data as CleanupPreviewResponse;
      setPreview(parsed);
      setStatusData((prev) =>
        prev ? { ...prev, configured: true, savedState: parsed.savedState } : prev
      );
      setFeedback({
        type: parsed.blockedCount > 0 || parsed.errorCount > 0 ? 'warn' : 'ok',
        text: `Preview complete: ${parsed.totalBackupRecords} backup record(s) inspected, ${parsed.eligibleToDeleteCount} eligible for removal, ${parsed.alreadyCleanedCount} already clean, ${parsed.blockedCount} blocked, ${parsed.errorCount} error(s). No files were deleted.`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Network error running cleanup preview.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteCleanup = async (mode: 'all' | 'retry') => {
    const isRetry = mode === 'retry';
    const targetIds = isRetry ? failedIds : eligiblePreviewIds;
    if (targetIds.length === 0) {
      setModalError(
        isRetry
          ? 'No failed records are queued for retry.'
          : 'No eligible orphaned records are currently ready for cleanup.'
      );
      return;
    }

    setBusyAction(isRetry ? 'retry' : 'execute');
    setModalError(null);
    setFeedback(null);
    try {
      const res = await adminFetch('/api/admin/cleanup-orphaned-agent-media', {
        method: 'POST',
        body: JSON.stringify({
          confirm: true,
          isRetry,
          ids: targetIds,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error || 'Cleanup execution failed.';
        setModalError(msg);
        setFeedback({ type: 'err', text: msg });
        return;
      }
      const result = data as CleanupExecutionResponse;
      setStatusData((prev) => (prev ? { ...prev, savedState: result.savedState } : prev));
      setPreview((prev) => (prev ? { ...prev, savedState: result.savedState } : prev));
      setConfirmMode(null);
      setModalError(null);
      setFeedback({
        type:
          result.failedDeletions > 0 || result.blockedDeletions > 0
            ? 'warn'
            : 'ok',
        text: `${isRetry ? 'Retry' : 'Cleanup'} complete: ${result.filesSuccessfullyDeleted} Storage file(s) deleted, ${result.filesAlreadyMissing} already missing, ${result.metadataSuccessfullyDeleted} metadata row(s) deleted, ${result.failedDeletions} failed, ${result.remainingFiles} remaining.`,
      });
    } catch {
      const msg = 'Network error while executing cleanup request.';
      setModalError(msg);
      setFeedback({ type: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerify = async () => {
    setBusyAction('verify');
    setFeedback(null);
    try {
      const res = await adminFetch('/api/admin/cleanup-orphaned-agent-media/verify', {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Cleanup verification failed.' });
        return;
      }
      const result = data as CleanupVerificationResult;
      setVerification(result);
      await loadStatus();
      setFeedback({
        type: result.verified ? 'ok' : 'warn',
        text: result.verified
          ? `Verification passed: backup table retains ${result.backupRecordCount}/${result.expectedBackupCount} records, 0 target objects remain in media-vault, 0 target metadata rows remain, and ${result.unrelatedMediaPreservedCount} unrelated media record(s) are preserved.`
          : `Verification incomplete: backup=${result.backupRecordCount}/${result.expectedBackupCount}, storage remaining=${result.storageRemainingCount}, storage errors=${result.storageErrorCount}, metadata remaining=${result.metadataRemainingCount}.`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Network error running cleanup verification.' });
    } finally {
      setBusyAction(null);
    }
  };

  const totalBackupDisplay =
    preview?.totalBackupRecords ??
    verification?.backupRecordCount ??
    savedState?.totalBackupRecords ??
    statusData?.expectedBackupCount ??
    19;
  const remainingDisplay =
    preview?.remainingFiles ??
    (verification
      ? verification.items.filter((i) => !i.verified).length
      : savedState?.remainingFiles ?? totalBackupDisplay);

  const isConfigured = Boolean(statusData?.configured);
  const confirmTargetCount = confirmMode === 'retry' ? failedIds.length : eligiblePreviewIds.length;
  const confirmStorageCount =
    confirmMode === 'retry'
      ? failedItems.length
      : preview
      ? preview.readyCount + preview.storagePresentMetadataMissingCount
      : 0;
  const confirmMetadataCount =
    confirmMode === 'retry'
      ? failedItems.filter((i) => i.metadataStatus !== 'ALREADY_MISSING').length
      : preview
      ? preview.readyCount + preview.storageMissingMetadataPresentCount
      : 0;

  return (
    <div className="bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 space-y-5">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3 border-b border-stone-100 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <HardDrive className="w-5 h-5 text-[#103C2E]" />
            <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
              Database Maintenance: Orphaned Agent Media Storage Cleanup
            </h4>
          </div>
          <p className="text-xs text-stone-500 max-w-3xl leading-relaxed">
            Chief Administrator tool to permanently remove confirmed orphaned agent files from{' '}
            <span className="font-mono font-semibold text-stone-700">media-vault</span> and their matching rows from{' '}
            <span className="font-mono font-semibold text-stone-700">public.media_vault_assets</span>, strictly sourced from{' '}
            <span className="font-mono font-semibold text-stone-700">
              public.media_vault_assets_cleanup_backup_20261228
            </span>
            . The backup table and protected folders are never modified.
          </p>
        </div>

        <button
          type="button"
          disabled={loadingStatus || busyAction !== null}
          onClick={() => void loadStatus()}
          className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-200 text-xs font-semibold text-stone-700 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          <span>Refresh Status</span>
        </button>
      </div>

      {!loadingStatus && statusData && !isConfigured && (
        <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold">Supabase server credentials not configured on this runtime</div>
            <p className="leading-relaxed">
              This maintenance tool requires server-side{' '}
              <span className="font-mono font-semibold">SUPABASE_URL</span> (currently{' '}
              <span className="font-mono">{statusData.supabaseUrlConfigured ? 'present' : 'missing'}</span>) and{' '}
              <span className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</span> (currently{' '}
              <span className="font-mono">{statusData.serviceRoleConfigured ? 'present' : 'missing'}</span>).
              No keys are ever sent to or stored in the browser.
            </p>
          </div>
        </div>
      )}

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
          <div className="text-[10px] font-bold uppercase text-stone-500">Backup Records</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-[#103C2E] tabular-nums">
            {totalBackupDisplay}
          </div>
          <div className="text-[10px] text-stone-500">Expected: {statusData?.expectedBackupCount ?? 19}</div>
        </div>

        <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
          <div className="text-[10px] font-bold uppercase text-emerald-800">Files Deleted</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-emerald-800 tabular-nums">
            {savedState?.filesSuccessfullyDeleted ?? 0}
          </div>
          <div className="text-[10px] text-emerald-700">
            Already missing: {savedState?.filesAlreadyMissing ?? 0}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
          <div className="text-[10px] font-bold uppercase text-emerald-800">Metadata Deleted</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-emerald-800 tabular-nums">
            {savedState?.metadataSuccessfullyDeleted ?? 0}
          </div>
          <div className="text-[10px] text-emerald-700">Verified absent</div>
        </div>

        <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200">
          <div className="text-[10px] font-bold uppercase text-rose-800">Failed Deletions</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-rose-700 tabular-nums">
            {savedState?.failedDeletions ?? 0}
          </div>
          <div className="text-[10px] text-rose-700">
            Blocked: {preview?.blockedCount ?? savedState?.blockedDeletions ?? 0}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200">
          <div className="text-[10px] font-bold uppercase text-amber-800">Remaining Files</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-amber-800 tabular-nums">
            {remainingDisplay}
          </div>
          <div className="text-[10px] text-amber-700">
            {preview ? `${preview.eligibleToDeleteCount} ready to clean` : 'Run preview to scan'}
          </div>
        </div>

        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
          <div className="text-[10px] font-bold uppercase text-stone-500">Last Cleanup Date</div>
          <div className="mt-1 font-mono font-bold text-xs text-stone-800 leading-snug">
            {formatDateTime(savedState?.lastCleanupDate)}
          </div>
          {savedState?.lastActorEmail && (
            <div className="text-[10px] text-stone-500 truncate mt-0.5" title={savedState.lastActorEmail}>
              By {savedState.lastActorEmail}
            </div>
          )}
        </div>
      </div>

      {/* Protected Prefixes Notice */}
      <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 flex flex-wrap items-center gap-2 text-[11px] text-stone-600">
        <ShieldCheck className="w-4 h-4 text-[#103C2E] shrink-0" />
        <span className="font-bold text-stone-800">Protected prefixes (never deleted):</span>
        {(
          statusData?.protectedPrefixes ?? [
            'admin-gallery',
            'admin-news',
            'admin-project',
            'citizens/citizen-dossiers',
            'legislative-docs',
            'public',
          ]
        ).map((prefix) => (
          <span
            key={prefix}
            className="font-mono bg-white border border-stone-200 px-2 py-0.5 rounded text-stone-700"
          >
            {prefix}
          </span>
        ))}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : feedback.type === 'warn'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : feedback.type === 'warn' ? (
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Action Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={!isConfigured || busyAction !== null}
          onClick={() => void handlePreview()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white font-bold text-xs cursor-pointer transition"
        >
          {busyAction === 'preview' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Eye className="w-3.5 h-3.5 text-[#C6A15B]" />
          )}
          <span>{busyAction === 'preview' ? 'Scanning Backup Table...' : 'Preview Cleanup'}</span>
        </button>

        <button
          type="button"
          disabled={!isConfigured || busyAction !== null || !preview || eligiblePreviewIds.length === 0}
          onClick={() => {
            setModalError(null);
            setConfirmMode('all');
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs cursor-pointer transition"
        >
          {busyAction === 'execute' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Trash2 className="w-3.5 h-3.5" />
          )}
          <span>
            Confirm Cleanup{preview ? ` (${eligiblePreviewIds.length})` : ''}
          </span>
        </button>

        <button
          type="button"
          disabled={!isConfigured || busyAction !== null || failedIds.length === 0}
          onClick={() => {
            setModalError(null);
            setConfirmMode('retry');
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs cursor-pointer transition"
        >
          {busyAction === 'retry' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RotateCcw className="w-3.5 h-3.5" />
          )}
          <span>Retry Failed Items ({failedIds.length})</span>
        </button>

        <button
          type="button"
          disabled={!isConfigured || busyAction !== null}
          onClick={() => void handleVerify()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 border border-stone-300 disabled:opacity-50 text-[#103C2E] font-bold text-xs cursor-pointer transition"
        >
          {busyAction === 'verify' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Database className="w-3.5 h-3.5 text-[#103C2E]" />
          )}
          <span>{busyAction === 'verify' ? 'Verifying...' : 'Verify Cleanup'}</span>
        </button>
      </div>

      {/* Verification Summary */}
      {verification && (
        <div
          className={`p-4 rounded-xl border text-xs space-y-2 ${
            verification.verified
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
            <span className="inline-flex items-center gap-1.5">
              {verification.verified ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700" />
              )}
              <span>
                Final Cleanup Verification: {verification.verified ? 'PASSED' : 'INCOMPLETE'}
              </span>
            </span>
            <span className="font-mono text-[11px] font-normal">
              {formatDateTime(verification.checkedAt)}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            <div className="bg-white/80 border border-stone-200 rounded-lg px-2.5 py-1.5">
              Backup table:{' '}
              <span className="font-mono font-bold">
                {verification.backupRecordCount}/{verification.expectedBackupCount}
              </span>
            </div>
            <div className="bg-white/80 border border-stone-200 rounded-lg px-2.5 py-1.5">
              Storage remaining:{' '}
              <span className="font-mono font-bold">{verification.storageRemainingCount}</span>
              {verification.storageErrorCount > 0 ? ` (${verification.storageErrorCount} err)` : ''}
            </div>
            <div className="bg-white/80 border border-stone-200 rounded-lg px-2.5 py-1.5">
              Metadata remaining:{' '}
              <span className="font-mono font-bold">{verification.metadataRemainingCount}</span>
            </div>
            <div className="bg-white/80 border border-stone-200 rounded-lg px-2.5 py-1.5">
              Unrelated media preserved:{' '}
              <span className="font-mono font-bold">{verification.unrelatedMediaPreservedCount}</span>
            </div>
          </div>
        </div>
      )}

      {/* Preview / Per-File Table */}
      {(preview?.items?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-stone-500 uppercase">
            <span>Preview Records ({preview!.items.length})</span>
            <span className="font-mono font-normal normal-case">
              Scanned: {formatDateTime(preview!.checkedAt)}
            </span>
          </div>
          <div className="overflow-x-auto max-h-72 overflow-y-auto border border-stone-200 rounded-xl">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-stone-50 sticky top-0">
                <tr className="border-b border-stone-200 text-stone-500 font-bold uppercase">
                  <th className="py-2 px-2.5">Record ID</th>
                  <th className="py-2 px-2">Exact Storage Path</th>
                  <th className="py-2 px-2">Storage</th>
                  <th className="py-2 px-2">Metadata</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2.5">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {preview!.items.map((item) => (
                  <tr key={item.id} className="hover:bg-stone-50">
                    <td className="py-2 px-2.5 font-mono text-stone-700 whitespace-nowrap">{item.id}</td>
                    <td
                      className="py-2 px-2 font-mono text-stone-600 max-w-[260px] truncate"
                      title={`${item.storageBucket}/${item.storagePath}`}
                    >
                      {item.storagePath}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap font-semibold">
                      {item.storageExists === true
                        ? 'EXISTS'
                        : item.storageExists === false
                        ? 'MISSING'
                        : 'UNVERIFIED'}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap font-semibold">
                      {item.metadataExists ? 'EXISTS' : 'MISSING'}
                    </td>
                    <td className={`py-2 px-2 whitespace-nowrap font-bold ${statusTextClass(item.status)}`}>
                      {item.status}
                    </td>
                    <td className="py-2 px-2.5 text-stone-600 max-w-[280px] truncate" title={item.detail}>
                      {item.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Last Run Per-File Status */}
      {(savedState?.lastItems?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-stone-500 uppercase">
            <span>Last Execution Results ({savedState!.lastItems.length})</span>
            {savedState?.lastRunId && (
              <span className="font-mono font-normal normal-case">{savedState.lastRunId}</span>
            )}
          </div>
          <div className="overflow-x-auto max-h-64 overflow-y-auto border border-stone-200 rounded-xl">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-stone-50 sticky top-0">
                <tr className="border-b border-stone-200 text-stone-500 font-bold uppercase">
                  <th className="py-2 px-2.5">Record ID</th>
                  <th className="py-2 px-2">Storage Path</th>
                  <th className="py-2 px-2">Storage Result</th>
                  <th className="py-2 px-2">Metadata Result</th>
                  <th className="py-2 px-2">Outcome</th>
                  <th className="py-2 px-2.5">Message / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {savedState!.lastItems.map((item) => (
                  <tr key={item.id} className="hover:bg-stone-50">
                    <td className="py-2 px-2.5 font-mono text-stone-700 whitespace-nowrap">{item.id}</td>
                    <td className="py-2 px-2 font-mono text-stone-600 max-w-[240px] truncate" title={item.storagePath}>
                      {item.storagePath}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap font-semibold">{item.storageStatus}</td>
                    <td className="py-2 px-2 whitespace-nowrap font-semibold">{item.metadataStatus}</td>
                    <td className={`py-2 px-2 whitespace-nowrap font-bold ${statusTextClass(item.status)}`}>
                      {item.status}
                    </td>
                    <td
                      className="py-2 px-2.5 text-stone-600 max-w-[280px] truncate"
                      title={item.error || item.detail}
                    >
                      {item.error || item.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Cleanup Activity Log */}
      <div className="border-t border-stone-100 pt-3 space-y-2">
        <div className="flex items-center justify-between text-[11px] font-bold text-stone-500 uppercase">
          <span>Detailed Cleanup Activity Log</span>
          <span className="font-mono">{savedState?.activityLog.length ?? 0} entries</span>
        </div>
        {!savedState || savedState.activityLog.length === 0 ? (
          <div className="py-4 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl">
            No cleanup executions recorded yet. Run Preview Cleanup to inspect records safely.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-56 overflow-y-auto border border-stone-200 rounded-xl">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-stone-50 sticky top-0">
                <tr className="border-b border-stone-200 text-stone-500 font-bold uppercase">
                  <th className="py-2 px-2.5">Timestamp</th>
                  <th className="py-2 px-2">Action</th>
                  <th className="py-2 px-2">Admin</th>
                  <th className="py-2 px-2">Record</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {savedState.activityLog.slice(0, 60).map((entry) => (
                  <tr key={entry.id} className="hover:bg-stone-50">
                    <td className="py-2 px-2.5 font-mono text-stone-500 whitespace-nowrap tabular-nums">
                      {entry.timestamp.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="py-2 px-2 font-mono text-[#103C2E] whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-2 px-2 text-stone-600 max-w-[140px] truncate" title={entry.actorEmail}>
                      {entry.actorEmail}
                    </td>
                    <td className="py-2 px-2 font-mono text-stone-600 whitespace-nowrap">
                      {entry.recordId || 'SUMMARY'}
                    </td>
                    <td className={`py-2 px-2 whitespace-nowrap font-bold ${statusTextClass(entry.status)}`}>
                      {entry.status}
                    </td>
                    <td className="py-2 px-2.5 text-stone-600 max-w-[300px] truncate" title={entry.message}>
                      {entry.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={confirmMode !== null}
        title={
          confirmMode === 'retry'
            ? 'Confirm Retry of Failed Orphaned Media Cleanup'
            : 'Confirm Permanent Orphaned Agent Media Cleanup'
        }
        itemName={`${confirmTargetCount} backup-verified record(s) in media-vault`}
        description={
          confirmMode === 'retry'
            ? `You are about to retry permanent deletion for ${confirmTargetCount} previously failed backup record(s). Each file is re-checked for safety and active references before deletion.`
            : `You are about to permanently delete ${confirmTargetCount} confirmed orphaned agent record(s) sourced strictly from public.media_vault_assets_cleanup_backup_20261228. This action cannot be undone.`
        }
        cascadeItems={[
          `Exact Storage objects to remove from bucket "media-vault": ${confirmStorageCount}`,
          `Metadata rows to remove from "public.media_vault_assets" (only after Storage absence is verified): ${confirmMetadataCount}`,
          'Backup table "public.media_vault_assets_cleanup_backup_20261228" will NOT be modified or deleted.',
          'Protected prefixes (admin-gallery, admin-news, admin-project, citizens/citizen-dossiers, legislative-docs, public) are strictly blocked.',
        ]}
        confirmLabel={confirmMode === 'retry' ? `Retry ${confirmTargetCount} Item(s)` : `Permanently Delete ${confirmTargetCount} Item(s)`}
        loadingLabel="Deleting & verifying..."
        requireConfirmText="DELETE"
        confirmInputLabel="Type DELETE to permanently confirm removal"
        tone="danger"
        loading={busyAction === 'execute' || busyAction === 'retry'}
        error={modalError}
        onCancel={() => {
          if (busyAction !== 'execute' && busyAction !== 'retry') {
            setConfirmMode(null);
            setModalError(null);
          }
        }}
        onConfirm={() => {
          if (confirmMode) {
            return handleExecuteCleanup(confirmMode);
          }
        }}
      />
    </div>
  );
};
