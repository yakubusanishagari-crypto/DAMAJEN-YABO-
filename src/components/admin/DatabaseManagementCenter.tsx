import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Download,
  Eye,
  FileCheck2,
  Filter,
  HardDrive,
  History,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackupDashboardResponse,
  RecycleBinAuditLogItem,
  RecycleBinEntryItem,
  RecycleBinHealthResponse,
  RecycleBinModuleKey,
  RecycleBinOverviewStats,
  RecycleBinPreflightResult,
  createAdminBackup,
  deleteAdminBackup,
  downloadAdminBackupFile,
  ensureGlobalDeleteTriggersApi,
  fetchAdminBackups,
  fetchRecycleBinAuditLogs,
  fetchRecycleBinEntries,
  fetchRecycleBinHealth,
  inspectRecycleBinEntry,
  permanentlyDeleteRecycleBinEntryApi,
  restoreRecycleBinEntryApi,
  runBackupIntegrityCheck,
} from '../../utils/apiSync';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { OrphanedMediaCleanupPanel } from './OrphanedMediaCleanupPanel';

interface DatabaseManagementCenterProps {
  currentAdminEmail: string;
  currentAdminRole?: string;
  onDatabaseRestored?: () => Promise<void> | void;
}

type SubTabKey =
  | 'recycle_bin'
  | 'restore'
  | 'permanent_delete'
  | 'backups_legacy'
  | 'health'
  | 'audit';

function formatUtc(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function restoreStatusBadge(status: string): string {
  switch (status) {
    case 'DELETED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'RESTORING':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'RESTORED':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'PARTIALLY_RESTORED':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'PERMANENTLY_DELETED':
    case 'FAILED':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

function backupStatusBadge(status: string): string {
  switch (status) {
    case 'VERIFIED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'FAILED':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

function auditStatusBadge(status: string): string {
  switch (status) {
    case 'SUCCESS':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'WARNING':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'BLOCKED':
    case 'FAILED':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

const DEFAULT_STATS: RecycleBinOverviewStats = {
  totalDeleted: 0,
  totalBackedUp: 0,
  availableForRestore: 0,
  restored: 0,
  permanentlyDeleted: 0,
  notEligible: 0,
  backupFailures: 0,
  legacyCleanupRecords: 0,
  byModule: {},
};

export const DatabaseManagementCenter: React.FC<DatabaseManagementCenterProps> = ({
  currentAdminEmail,
  currentAdminRole = '',
  onDatabaseRestored,
}) => {
  const isChiefAdmin = currentAdminRole === 'Chief Administrator';

  const [activeSubTab, setActiveSubTab] = useState<SubTabKey>('recycle_bin');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Recycle Bin list & filters
  const [entries, setEntries] = useState<RecycleBinEntryItem[]>([]);
  const [totalEntries, setTotalEntries] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const pageSize = 15;
  const [stats, setStats] = useState<RecycleBinOverviewStats>(DEFAULT_STATS);
  const [allowedModules, setAllowedModules] = useState<RecycleBinModuleKey[]>([]);
  const [moduleLabels, setModuleLabels] = useState<Record<string, string>>({});
  const [loadingEntries, setLoadingEntries] = useState(true);

  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [backupStatusFilter, setBackupStatusFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [legacyOnly, setLegacyOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'deletedAt' | 'recordTitle' | 'moduleKey' | 'restoreStatus'>('deletedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Inspection & Restore Modal
  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectedEntry, setInspectedEntry] = useState<RecycleBinEntryItem | null>(null);
  const [inspectedPreflight, setInspectedPreflight] = useState<RecycleBinPreflightResult | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Chief Admin Permanent Deletion Modal
  const [permTarget, setPermTarget] = useState<RecycleBinEntryItem | null>(null);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState(false);
  const [confirmBackupNoLongerNeeded, setConfirmBackupNoLongerNeeded] = useState(false);
  const [permPhrase, setPermPhrase] = useState('');
  const [permReason, setPermReason] = useState('');
  const [permBusy, setPermBusy] = useState(false);
  const [permError, setPermError] = useState<string | null>(null);

  // Portal Backup Snapshots (inside Backups & Legacy Cleanup tab)
  const [backupDashboard, setBackupDashboard] = useState<BackupDashboardResponse | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [runningIntegrity, setRunningIntegrity] = useState(false);
  const [deleteBackupTarget, setDeleteBackupTarget] = useState<string | null>(null);
  const [deletingBackup, setDeletingBackup] = useState(false);

  // Health & Audit Trail
  const [health, setHealth] = useState<RecycleBinHealthResponse | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [syncingTriggers, setSyncingTriggers] = useState(false);
  const [auditLogs, setAuditLogs] = useState<RecycleBinAuditLogItem[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditStatusFilter, setAuditStatusFilter] = useState('ALL');

  const effectiveStatusFilter = useMemo(() => {
    if (activeSubTab === 'restore') return statusFilter === 'ALL' ? 'DELETED' : statusFilter;
    if (activeSubTab === 'permanent_delete') {
      return statusFilter === 'ALL' ? 'DELETED' : statusFilter;
    }
    return statusFilter;
  }, [activeSubTab, statusFilter]);

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const data = await fetchRecycleBinEntries({
        search: search.trim() || undefined,
        module: moduleFilter,
        status: effectiveStatusFilter,
        backupStatus: backupStatusFilter,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        legacyOnly,
        sortBy,
        sortDir,
        page,
        pageSize,
      });
      setEntries(data.items);
      setTotalEntries(data.total);
      setTotalPages(data.totalPages || 1);
      setStats(data.stats || DEFAULT_STATS);
      setAllowedModules(data.allowedModules || []);
      setModuleLabels(data.moduleLabels || {});
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Unable to load Global Recycle Bin records.' });
    } finally {
      setLoadingEntries(false);
    }
  }, [
    search,
    moduleFilter,
    effectiveStatusFilter,
    backupStatusFilter,
    dateFrom,
    dateTo,
    legacyOnly,
    sortBy,
    sortDir,
    page,
  ]);

  const loadBackups = useCallback(async () => {
    if (!isChiefAdmin) return;
    setLoadingBackups(true);
    try {
      const data = await fetchAdminBackups();
      setBackupDashboard(data);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Failed to load portal snapshot backups.' });
    } finally {
      setLoadingBackups(false);
    }
  }, [isChiefAdmin]);

  const loadHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const data = await fetchRecycleBinHealth();
      setHealth(data);
      if (data.stats) setStats(data.stats);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Failed to load backup health checks.' });
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  const handleSyncTriggers = async () => {
    if (syncingTriggers) return;
    setSyncingTriggers(true);
    setFeedback(null);
    try {
      const res = await ensureGlobalDeleteTriggersApi();
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: `Verified & attached automatic global DELETE backup trigger across ${res.tableCount ?? 0} public PostgreSQL tables.`,
        });
      } else {
        setFeedback({
          type: 'warn',
          text: res.error || 'Trigger sync RPC unavailable in current database configuration.',
        });
      }
      await loadHealth();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Failed to sync global table triggers.' });
    } finally {
      setSyncingTriggers(false);
    }
  };

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const data = await fetchRecycleBinAuditLogs({
        search: auditSearch.trim() || undefined,
        status: auditStatusFilter,
        limit: 150,
      });
      setAuditLogs(data.logs || []);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Failed to load Recycle Bin audit trail.' });
    } finally {
      setLoadingAudit(false);
    }
  }, [auditSearch, auditStatusFilter]);

  useEffect(() => {
    if (
      activeSubTab === 'recycle_bin' ||
      activeSubTab === 'restore' ||
      activeSubTab === 'permanent_delete'
    ) {
      void loadEntries();
    } else if (activeSubTab === 'backups_legacy') {
      void loadBackups();
    } else if (activeSubTab === 'health') {
      void loadHealth();
    } else if (activeSubTab === 'audit') {
      void loadAudit();
    }
  }, [activeSubTab, loadEntries, loadBackups, loadHealth, loadAudit]);

  const handleOpenInspect = async (entryId: string) => {
    setInspectOpen(true);
    setInspectLoading(true);
    setInspectError(null);
    setInspectedEntry(null);
    setInspectedPreflight(null);
    try {
      const result = await inspectRecycleBinEntry(entryId);
      setInspectedEntry(result.entry);
      setInspectedPreflight(result.preflight);
    } catch (err: any) {
      setInspectError(err?.message || 'Unable to inspect Recycle Bin backup record.');
    } finally {
      setInspectLoading(false);
    }
  };

  const handleRestore = async (entryId: string) => {
    setRestoringId(entryId);
    setInspectError(null);
    setFeedback(null);
    try {
      const result = await restoreRecycleBinEntryApi(entryId);
      setInspectedEntry(result.entry);
      setInspectOpen(false);
      setFeedback({
        type: result.warnings.length > 0 ? 'warn' : 'ok',
        text:
          `Restored "${result.entry.recordTitle}" losslessly (` +
          Object.entries(result.restoredCounts)
            .map(([k, v]) => `${k}: ${v}`)
            .join(', ') +
          (result.restoredStorageFiles > 0
            ? `, ${result.restoredStorageFiles} media file(s)`
            : '') +
          ').' +
          (result.warnings.length > 0 ? ` Warnings: ${result.warnings.join('; ')}` : ''),
      });
      await loadEntries();
      if (onDatabaseRestored) {
        await onDatabaseRestored();
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to restore record from backup.';
      setInspectError(msg);
      setFeedback({ type: 'err', text: msg });
    } finally {
      setRestoringId(null);
    }
  };

  const openPermanentDeleteModal = (entry: RecycleBinEntryItem) => {
    setPermTarget(entry);
    setConfirmPermanentDelete(false);
    setConfirmBackupNoLongerNeeded(false);
    setPermPhrase('');
    setPermReason('');
    setPermError(null);
  };

  const handlePermanentDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget) return;
    if (!isChiefAdmin) {
      setPermError('Only Chief Administrator can permanently delete Recycle Bin backups.');
      return;
    }
    if (!confirmPermanentDelete || !confirmBackupNoLongerNeeded) {
      setPermError('Both confirmation checkboxes must be checked.');
      return;
    }
    if (permPhrase.trim() !== 'PERMANENTLY DELETE') {
      setPermError('Type PERMANENTLY DELETE exactly to confirm.');
      return;
    }
    if (permReason.trim().length < 5) {
      setPermError('Provide a reason of at least 5 characters.');
      return;
    }

    setPermBusy(true);
    setPermError(null);
    try {
      const res = await permanentlyDeleteRecycleBinEntryApi(permTarget.id, {
        confirmPermanentDelete: true,
        confirmBackupNoLongerNeeded: true,
        confirmationPhrase: permPhrase.trim(),
        reason: permReason.trim(),
      });
      setPermTarget(null);
      setFeedback({
        type: 'ok',
        text: `Permanently purged Recycle Bin backup "${res.entry.recordTitle}" (${res.deletedArchiveObjects} archived file(s) removed).`,
      });
      await loadEntries();
    } catch (err: any) {
      setPermError(err?.message || 'Permanent deletion failed.');
    } finally {
      setPermBusy(false);
    }
  };

  const handleCreateSnapshot = async () => {
    setCreatingBackup(true);
    setFeedback(null);
    try {
      const snap = await createAdminBackup();
      const totalRecords = Object.values(snap.recordCounts || {}).reduce((acc, n) => acc + Number(n || 0), 0);
      setFeedback({
        type: 'ok',
        text: `Created encrypted portal snapshot backup ${snap.id} (${totalRecords} records, SHA-256 verified).`,
      });
      await loadBackups();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Failed to create snapshot backup.' });
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRunIntegrity = async () => {
    setRunningIntegrity(true);
    setFeedback(null);
    try {
      const report = await runBackupIntegrityCheck();
      setFeedback({
        type: report.status === 'HEALTHY' ? 'ok' : 'warn',
        text: `Integrity audit ${report.status}: ${report.passedCount}/${report.totalChecked} verified, ${report.failedCount} failed.`,
      });
      await loadBackups();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Integrity audit failed.' });
    } finally {
      setRunningIntegrity(false);
    }
  };

  const handleConfirmDeleteSnapshot = async () => {
    if (!deleteBackupTarget) return;
    setDeletingBackup(true);
    try {
      await deleteAdminBackup(deleteBackupTarget);
      setDeleteBackupTarget(null);
      setFeedback({
        type: 'ok',
        text: 'Portal backup snapshot moved to Global Recycle Bin before deletion.',
      });
      await Promise.all([loadBackups(), loadEntries()]);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Failed to delete snapshot backup.' });
    } finally {
      setDeletingBackup(false);
    }
  };

  const subTabs: Array<{ key: SubTabKey; label: string; icon: React.ReactNode; chiefOnly?: boolean }> = [
    { key: 'recycle_bin', label: 'Global Recycle Bin', icon: <Archive className="w-3.5 h-3.5" /> },
    { key: 'restore', label: 'Restore Management', icon: <RotateCcw className="w-3.5 h-3.5" /> },
    {
      key: 'permanent_delete',
      label: 'Permanent Deletion',
      icon: <Trash2 className="w-3.5 h-3.5" />,
      chiefOnly: true,
    },
    { key: 'backups_legacy', label: 'Backup History & Legacy 19', icon: <HardDrive className="w-3.5 h-3.5" /> },
    { key: 'health', label: 'Backup Health', icon: <Activity className="w-3.5 h-3.5" /> },
    { key: 'audit', label: 'Audit Trail', icon: <History className="w-3.5 h-3.5" /> },
  ];

  const relatedCountsForInspect = useMemo(() => {
    if (!inspectedEntry) return [];
    return (inspectedEntry.relatedRecordsSnapshot || []).map((group) => ({
      table: group.table,
      count: Array.isArray(group.rows) ? group.rows.length : 0,
    }));
  }, [inspectedEntry]);

  return (
    <div className="bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-stone-100 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Database className="w-5 h-5 text-[#103C2E]" />
            <h3 className="font-['Manrope'] font-bold text-lg text-[#103C2E]">
              Database, Backup &amp; Global Recycle Bin Management Center
            </h3>
            <span className="px-2 py-0.5 rounded-md bg-[#103C2E]/10 text-[#103C2E] font-mono text-[10px] font-bold uppercase tracking-wider">
              {currentAdminRole || 'Administrator'}
            </span>
          </div>
          <p className="text-xs text-stone-500 max-w-3xl leading-relaxed">
            Fail-closed pre-deletion backup ledger covering every portal and election table. Every administrative delete is SHA-256 verified and archived before live removal; authorized records can be restored losslessly while{' '}
            <span className="font-mono font-semibold text-stone-700">
              public.media_vault_assets_cleanup_backup_20261228
            </span>{' '}
            remains strictly read-only.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => {
              if (activeSubTab === 'health') void loadHealth();
              else if (activeSubTab === 'audit') void loadAudit();
              else if (activeSubTab === 'backups_legacy') void loadBackups();
              else void loadEntries();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-200 text-xs font-semibold text-stone-700 cursor-pointer transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingEntries || loadingHealth || loadingAudit ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Total Deleted</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-[#103C2E] tabular-nums">
            {stats.totalDeleted}
          </div>
          <div className="text-[10px] text-stone-500">All tracked records</div>
        </div>
        <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">Verified Backups</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-emerald-800 tabular-nums">
            {stats.totalBackedUp}
          </div>
          <div className="text-[10px] text-emerald-700">SHA-256 checksummed</div>
        </div>
        <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">Available Restore</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-emerald-800 tabular-nums">
            {stats.availableForRestore}
          </div>
          <div className="text-[10px] text-emerald-700">Ready to recover</div>
        </div>
        <div className="p-3 rounded-xl bg-sky-50/60 border border-sky-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-800">Restored</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-sky-800 tabular-nums">
            {stats.restored}
          </div>
          <div className="text-[10px] text-sky-700">Returned to live DB</div>
        </div>
        <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-rose-800">Purged</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-rose-700 tabular-nums">
            {stats.permanentlyDeleted}
          </div>
          <div className="text-[10px] text-rose-700">Chief Admin erased</div>
        </div>
        <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Backup Failures</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-amber-800 tabular-nums">
            {stats.backupFailures}
          </div>
          <div className="text-[10px] text-amber-700">Deletes aborted safely</div>
        </div>
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
          <div className="text-[10px] font-bold uppercase tracking-wider text-stone-600">Legacy 19 Table</div>
          <div className="mt-1 font-mono font-extrabold text-xl text-[#103C2E] tabular-nums">
            {stats.legacyCleanupRecords}
          </div>
          <div className="text-[10px] text-stone-500">Read-only preserved</div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-start justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : feedback.type === 'warn'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : feedback.type === 'warn' ? (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-stone-500 hover:text-stone-800 cursor-pointer shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Subtab Bar */}
      <div className="flex flex-wrap items-center gap-1.5 bg-stone-100 p-1.5 rounded-xl border border-stone-200">
        {subTabs
          .filter((tab) => !tab.chiefOnly || isChiefAdmin)
          .map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setPage(1);
                setActiveSubTab(tab.key);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                activeSubTab === tab.key
                  ? 'bg-[#103C2E] text-white'
                  : 'text-stone-600 hover:text-stone-900 hover:bg-white'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
      </div>

      {/* RECYCLE BIN / RESTORE / PERMANENT DELETE VIEWS */}
      {(activeSubTab === 'recycle_bin' ||
        activeSubTab === 'restore' ||
        activeSubTab === 'permanent_delete') && (
        <div className="space-y-4">
          {activeSubTab === 'permanent_delete' && (
            <div className="p-3.5 rounded-xl border border-rose-300 bg-rose-50 text-xs text-rose-950 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Chief Administrator Irreversible Purge Zone</div>
                <p className="text-rose-800 mt-0.5">
                  Permanent deletion erases the backup snapshot, child table archive, and archived Storage bytes forever. Double confirmation, typed{' '}
                  <span className="font-mono font-bold">PERMANENTLY DELETE</span>, and an audit reason are strictly enforced. Signed in as{' '}
                  <span className="font-mono font-semibold">{currentAdminEmail}</span>.
                </p>
              </div>
            </div>
          )}

          {/* Filter Toolbar */}
          <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="lg:col-span-2 relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search title, ID, admin email, path..."
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-stone-200 rounded-lg text-xs focus:outline-none focus:border-[#103C2E]"
              />
            </div>

            <select
              value={moduleFilter}
              onChange={(e) => {
                setModuleFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by module"
              className="px-2.5 py-1.5 bg-white border border-stone-200 rounded-lg text-xs"
            >
              <option value="ALL">All Allowed Modules</option>
              {allowedModules.map((mod) => (
                <option key={mod} value={mod}>
                  {moduleLabels[mod] || mod}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by restore status"
              className="px-2.5 py-1.5 bg-white border border-stone-200 rounded-lg text-xs"
            >
              <option value="ALL">
                {activeSubTab === 'recycle_bin' ? 'All Restore Statuses' : 'Default (Available)'}
              </option>
              <option value="DELETED">DELETED</option>
              <option value="RESTORING">RESTORING</option>
              <option value="RESTORED">RESTORED</option>
              <option value="PARTIALLY_RESTORED">PARTIALLY_RESTORED</option>
              <option value="FAILED">FAILED</option>
              <option value="PERMANENTLY_DELETED">PERMANENTLY_DELETED</option>
            </select>

            <select
              value={backupStatusFilter}
              onChange={(e) => {
                setBackupStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by backup status"
              className="px-2.5 py-1.5 bg-white border border-stone-200 rounded-lg text-xs"
            >
              <option value="ALL">All Backup States</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="FAILED">FAILED</option>
            </select>

            <select
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [by, dir] = e.target.value.split(':') as [
                  'deletedAt' | 'recordTitle' | 'moduleKey' | 'restoreStatus',
                  'asc' | 'desc',
                ];
                setSortBy(by);
                setSortDir(dir);
              }}
              aria-label="Sort recycle bin records"
              className="px-2.5 py-1.5 bg-white border border-stone-200 rounded-lg text-xs"
            >
              <option value="deletedAt:desc">Deleted Date (Newest)</option>
              <option value="deletedAt:asc">Deleted Date (Oldest)</option>
              <option value="recordTitle:asc">Title (A-Z)</option>
              <option value="moduleKey:asc">Module (A-Z)</option>
              <option value="restoreStatus:asc">Status</option>
            </select>

            <div className="lg:col-span-6 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-200/80 text-[11px] text-stone-600">
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-3.5 h-3.5 text-stone-500" />
                <label className="inline-flex items-center gap-1.5">
                  <span>From:</span>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(1);
                    }}
                    className="px-2 py-1 bg-white border border-stone-200 rounded text-[11px]"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span>To:</span>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(1);
                    }}
                    className="px-2 py-1 bg-white border border-stone-200 rounded text-[11px]"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer ml-1">
                  <input
                    type="checkbox"
                    checked={legacyOnly}
                    onChange={(e) => {
                      setLegacyOnly(e.target.checked);
                      setPage(1);
                    }}
                    className="rounded border-stone-300 text-[#103C2E]"
                  />
                  <span>Legacy 19 Table Only</span>
                </label>
              </div>
              <div className="font-mono text-[11px] tabular-nums">
                Showing {entries.length} of {totalEntries} record(s)
              </div>
            </div>
          </div>

          {/* Records Table / Mobile Cards */}
          {loadingEntries ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-stone-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#103C2E]" />
              <span>Loading verified Recycle Bin entries...</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl">
              No Recycle Bin entries match the active filters. Deleted records across portal modules appear here automatically with verified pre-deletion backups.
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto border border-stone-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase tracking-wider text-stone-500">
                    <tr>
                      <th className="py-2.5 px-3">Module &amp; Source</th>
                      <th className="py-2.5 px-3">Record Title / ID</th>
                      <th className="py-2.5 px-3">Deleted By &amp; Date</th>
                      <th className="py-2.5 px-3">Backup</th>
                      <th className="py-2.5 px-3">Restore Status</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {entries.map((entry) => {
                      const canRestoreRow =
                        entry.backupStatus === 'VERIFIED' &&
                        (entry.restoreStatus === 'DELETED' ||
                          entry.restoreStatus === 'PARTIALLY_RESTORED');
                      return (
                        <tr key={entry.id} className="hover:bg-stone-50/80">
                          <td className="py-2.5 px-3 align-top">
                            <div className="font-bold text-[#103C2E]">
                              {moduleLabels[entry.moduleKey] || entry.moduleKey}
                            </div>
                            <div className="font-mono text-[10px] text-stone-500 mt-0.5">
                              {entry.sourceTable}
                            </div>
                            {entry.isVirtualGlobalTrigger && (
                              <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[10px] font-semibold text-sky-800">
                                DB Trigger Capture
                              </span>
                            )}
                            {entry.legacyBackupTable && (
                              <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
                                Legacy Cleanup Table
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 align-top max-w-[260px]">
                            <div className="font-semibold text-stone-900 truncate" title={entry.recordTitle}>
                              {entry.recordTitle}
                            </div>
                            <div className="text-[11px] text-stone-500 truncate mt-0.5" title={entry.recordSummary}>
                              {entry.recordSummary}
                            </div>
                            <div className="font-mono text-[10px] text-stone-400 mt-0.5">
                              ID: {entry.sourceRecordId}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <div className="text-stone-700 font-medium">{entry.deletedByEmail}</div>
                            <div className="text-[10px] text-stone-500">{entry.deletedByRole}</div>
                            <div className="font-mono text-[10px] text-stone-500 mt-0.5 tabular-nums">
                              {formatUtc(entry.deletedAt)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${backupStatusBadge(
                                entry.backupStatus
                              )}`}
                            >
                              {entry.backupStatus}
                            </span>
                            {entry.storageBackups.length > 0 && (
                              <div className="text-[10px] text-stone-500 mt-1 font-mono">
                                {entry.storageBackups.filter((s) => s.bytesArchived).length}/{entry.storageBackups.length}{' '}
                                binary file(s) archived
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <span
                              className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${restoreStatusBadge(
                                entry.restoreStatus
                              )}`}
                            >
                              {entry.restoreStatus}
                            </span>
                            {entry.restoredAt && (
                              <div className="text-[10px] text-stone-500 mt-1 font-mono tabular-nums">
                                Restored {formatUtc(entry.restoredAt)}
                              </div>
                            )}
                            {entry.restoreError && (
                              <div className="text-[10px] text-rose-700 mt-1 max-w-[180px] truncate" title={entry.restoreError}>
                                {entry.restoreError}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 align-top text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => void handleOpenInspect(entry.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-200 text-[11px] font-semibold text-stone-800 cursor-pointer transition"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Inspect</span>
                            </button>
                            {canRestoreRow && (
                              <button
                                type="button"
                                onClick={() => void handleOpenInspect(entry.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#103C2E] hover:bg-[#09291F] text-white text-[11px] font-bold cursor-pointer transition"
                              >
                                <RotateCcw className="w-3 h-3 text-[#C6A15B]" />
                                <span>Restore</span>
                              </button>
                            )}
                            {isChiefAdmin &&
                              !entry.isVirtualLegacy &&
                              entry.restoreStatus !== 'PERMANENTLY_DELETED' && (
                                <button
                                  type="button"
                                  onClick={() => openPermanentDeleteModal(entry)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-[11px] font-bold cursor-pointer transition"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Purge</span>
                                </button>
                              )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card View */}
              <div className="md:hidden space-y-2.5">
                {entries.map((entry) => (
                  <div key={entry.id} className="p-3.5 rounded-xl border border-stone-200 bg-white space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-bold text-[#103C2E]">
                          {moduleLabels[entry.moduleKey] || entry.moduleKey}
                        </div>
                        <div className="text-sm font-bold text-stone-900">{entry.recordTitle}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${restoreStatusBadge(
                          entry.restoreStatus
                        )}`}
                      >
                        {entry.restoreStatus}
                      </span>
                    </div>
                    <div className="text-[11px] text-stone-500">{entry.recordSummary}</div>
                    <div className="flex flex-wrap gap-2 text-[10px] font-mono text-stone-500">
                      <span>By {entry.deletedByEmail}</span>
                      <span>•</span>
                      <span>{formatUtc(entry.deletedAt)}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenInspect(entry.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#103C2E] text-white text-xs font-bold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect / Restore</span>
                      </button>
                      {isChiefAdmin &&
                        !entry.isVirtualLegacy &&
                        entry.restoreStatus !== 'PERMANENTLY_DELETED' && (
                          <button
                            type="button"
                            onClick={() => openPermanentDeleteModal(entry)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Permanent Delete</span>
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Pagination */}
              <div className="flex items-center justify-between pt-2 text-xs text-stone-600">
                <span className="font-mono tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 disabled:opacity-40 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* BACKUP HISTORY & LEGACY 19 CLEANUP */}
      {activeSubTab === 'backups_legacy' && (
        <div className="space-y-6">
          {isChiefAdmin && (
            <div className="p-4 sm:p-5 rounded-xl border border-stone-200 bg-stone-50/60 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h4 className="font-['Manrope'] font-bold text-sm text-[#103C2E]">
                    Full Portal Encrypted Backup Snapshots
                  </h4>
                  <p className="text-xs text-stone-500 mt-0.5">
                    AES-256 encrypted zip archives of CMS datasets and media assets. Deleting any snapshot backs it up into the Global Recycle Bin first.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={runningIntegrity}
                    onClick={() => void handleRunIntegrity()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-[#103C2E] cursor-pointer disabled:opacity-50"
                  >
                    {runningIntegrity ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileCheck2 className="w-3.5 h-3.5" />
                    )}
                    <span>Verify Snapshot Integrity</span>
                  </button>
                  <button
                    type="button"
                    disabled={creatingBackup}
                    onClick={() => void handleCreateSnapshot()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {creatingBackup ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5 text-[#C6A15B]" />
                    )}
                    <span>Create Snapshot Backup</span>
                  </button>
                </div>
              </div>

              {loadingBackups ? (
                <div className="py-6 text-center text-xs text-stone-500">
                  Loading portal snapshot backups...
                </div>
              ) : !backupDashboard || backupDashboard.backups.length === 0 ? (
                <div className="py-6 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl bg-white">
                  No manual or scheduled snapshot backups found yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-stone-200 rounded-xl bg-white">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase text-stone-500">
                      <tr>
                        <th className="py-2 px-3">Snapshot ID</th>
                        <th className="py-2 px-3">Created</th>
                        <th className="py-2 px-3">Files &amp; Size</th>
                        <th className="py-2 px-3">Checksum</th>
                        <th className="py-2 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {backupDashboard.backups.map((snap) => (
                        <tr key={snap.id} className="hover:bg-stone-50">
                          <td className="py-2 px-3 font-mono font-semibold text-[#103C2E]">
                            {snap.id}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-stone-600 tabular-nums">
                            {formatUtc(snap.createdAt)}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-stone-700 tabular-nums">
                            {Object.values(snap.recordCounts || {}).reduce((acc, n) => acc + Number(n || 0), 0)} records • {formatBytes(snap.sizeBytes)}
                          </td>
                          <td className="py-2 px-3 font-mono text-[10px] text-stone-500 max-w-[160px] truncate">
                            {snap.sha256}
                          </td>
                          <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void downloadAdminBackupFile(snap.id, `${snap.id}.json`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-800 text-[11px] font-semibold cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteBackupTarget(snap.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-[11px] font-semibold cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Preserved Legacy 19 Cleanup System */}
          <OrphanedMediaCleanupPanel />
        </div>
      )}

      {/* BACKUP HEALTH */}
      {activeSubTab === 'health' && (
        <div className="space-y-4">
          {loadingHealth || !health ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-stone-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#103C2E]" />
              <span>Running Recycle Bin &amp; Supabase backup health diagnostics...</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl border border-stone-200 bg-stone-50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-700">Supabase Service Role</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                        health.supabaseAdminReady
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {health.supabaseAdminReady ? 'READY' : 'LOCAL FALLBACK'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    Tables Deployed:{' '}
                    <span className="font-mono font-bold">
                      {health.tablesDeployed ? 'YES' : 'NO'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    Entries / Audit:{' '}
                    <span className="font-mono">
                      {health.entriesTableReachable ? 'OK' : 'N/A'} /{' '}
                      {health.auditTableReachable ? 'OK' : 'N/A'}
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-stone-200 bg-stone-50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-700">Global DB Delete Trigger</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                        health.globalTriggerTableReachable
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-stone-100 text-stone-600 border-stone-200'
                      }`}
                    >
                      {health.globalTriggerTableReachable ? 'ACTIVE' : 'LOCAL ONLY'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    Captured Rows:{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {health.globalTriggerRowCount ?? 0}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 font-mono truncate">
                    public.global_deleted_records
                  </div>
                  {isChiefAdmin && (
                    <button
                      type="button"
                      disabled={syncingTriggers}
                      onClick={() => void handleSyncTriggers()}
                      className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white text-[10px] font-bold uppercase cursor-pointer"
                    >
                      {syncingTriggers && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{syncingTriggers ? 'Syncing...' : 'Sync All Table Triggers'}</span>
                    </button>
                  )}
                </div>

                <div className="p-4 rounded-xl border border-stone-200 bg-stone-50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-700">Legacy 19 Table</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                        health.legacyBackupTableReachable
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-stone-100 text-stone-600 border-stone-200'
                      }`}
                    >
                      {health.legacyBackupTableReachable ? 'READ-ONLY OK' : 'UNREACHABLE'}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    Row Count:{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {health.legacyBackupRowCount}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 font-mono truncate">
                    public.media_vault_assets_cleanup_backup_20261228
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-stone-200 bg-stone-50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-700">Binary Archive Vault</span>
                    <ShieldCheck className="w-4 h-4 text-[#103C2E]" />
                  </div>
                  <div className="text-[11px] text-stone-600">
                    Bucket: <span className="font-mono font-bold">{health.archiveBucket}</span>
                  </div>
                  <div className="text-[11px] text-stone-600">
                    Prefix: <span className="font-mono font-bold">{health.archivePrefix}/</span>
                  </div>
                </div>
              </div>

              {Object.keys(stats.byModule || {}).length > 0 && (
                <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/70 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                    Active Backup Records by Module ({Object.keys(stats.byModule).length} Modules Covered)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(stats.byModule).map(([modKey, modCount]) => (
                      <button
                        key={modKey}
                        type="button"
                        onClick={() => {
                          setModuleFilter(modKey);
                          setActiveSubTab('recycle_bin');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white border border-stone-200 hover:border-[#103C2E] text-[11px] font-semibold text-stone-800 cursor-pointer"
                      >
                        <span>{moduleLabels[modKey] || modKey}: </span>
                        <span className="font-mono font-bold text-[#103C2E]">{modCount}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {health.warnings.length > 0 && (
                <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-950 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    <span>System Health Advisories</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {health.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Recent Backup Failures &amp; Blocked Operations ({health.recentFailures.length})
                </div>
                {health.recentFailures.length === 0 ? (
                  <div className="py-5 text-center text-xs text-emerald-800 bg-emerald-50/50 border border-emerald-200 rounded-xl">
                    Zero backup failures or verification mismatches recorded.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-stone-200 rounded-xl">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-stone-50 border-b border-stone-200 text-[10px] font-bold uppercase text-stone-500">
                        <tr>
                          <th className="py-2 px-3">Timestamp</th>
                          <th className="py-2 px-3">Action</th>
                          <th className="py-2 px-3">Target</th>
                          <th className="py-2 px-3">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {health.recentFailures.map((f) => (
                          <tr key={f.id}>
                            <td className="py-2 px-3 font-mono text-[11px] tabular-nums">
                              {formatUtc(f.createdAt)}
                            </td>
                            <td className="py-2 px-3 font-mono font-bold text-rose-700">{f.action}</td>
                            <td className="py-2 px-3 font-mono text-[11px]">
                              {f.sourceTable}:{f.sourceRecordId}
                            </td>
                            <td className="py-2 px-3 text-stone-700">{f.details}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* AUDIT TRAIL */}
      {activeSubTab === 'audit' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search admin, action, record ID..."
                className="px-3 py-1.5 bg-stone-50 border border-stone-200 rounded-lg text-xs w-60"
              />
              <select
                value={auditStatusFilter}
                onChange={(e) => setAuditStatusFilter(e.target.value)}
                aria-label="Filter audit logs by status"
                className="px-2.5 py-1.5 bg-stone-50 border border-stone-200 rounded-lg text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="SUCCESS">SUCCESS</option>
                <option value="WARNING">WARNING</option>
                <option value="BLOCKED">BLOCKED</option>
                <option value="FAILED">FAILED</option>
              </select>
            </div>
            <span className="font-mono text-[11px] text-stone-500">
              {auditLogs.length} audit entry/entries
            </span>
          </div>

          {loadingAudit ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-stone-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#103C2E]" />
              <span>Loading append-only Recycle Bin audit trail...</span>
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="py-8 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl">
              No Recycle Bin audit entries recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-96 overflow-y-auto border border-stone-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-stone-50 sticky top-0 border-b border-stone-200 text-[10px] font-bold uppercase text-stone-500">
                  <tr>
                    <th className="py-2 px-3">Timestamp</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Actor</th>
                    <th className="py-2 px-3">Target</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-stone-50">
                      <td className="py-2 px-3 font-mono text-[11px] text-stone-500 whitespace-nowrap tabular-nums">
                        {formatUtc(log.createdAt)}
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-[#103C2E] whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-2 px-3 text-stone-700">
                        <div>{log.actorEmail}</div>
                        <div className="text-[10px] text-stone-400">{log.actorRole}</div>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-stone-600">
                        {log.sourceTable}:{log.sourceRecordId}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${auditStatusBadge(
                            log.status
                          )}`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-stone-700 max-w-md">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* INSPECTION & RESTORE MODAL */}
      {inspectOpen && (
        <div
          className="fixed inset-0 z-50 bg-stone-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-stone-200 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between bg-stone-50">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-[#103C2E]" />
                <h4 className="font-['Manrope'] font-bold text-sm text-[#103C2E]">
                  Backup Inspection &amp; Lossless Restore Preflight
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setInspectOpen(false)}
                className="p-1 rounded-lg hover:bg-stone-200 text-stone-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {inspectLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-stone-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#103C2E]" />
                  <span>Inspecting backup payload &amp; dependency conflicts...</span>
                </div>
              ) : inspectError && !inspectedEntry ? (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                  {inspectError}
                </div>
              ) : inspectedEntry ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-stone-50 border border-stone-200">
                    <div>
                      <div className="text-[10px] uppercase font-bold text-stone-500">Record</div>
                      <div className="font-bold text-stone-900 mt-0.5">{inspectedEntry.recordTitle}</div>
                      <div className="font-mono text-[11px] text-stone-500 mt-0.5">
                        {inspectedEntry.sourceTable} • {inspectedEntry.sourceRecordId}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase font-bold text-stone-500">Deletion Audit</div>
                      <div className="font-semibold text-stone-800 mt-0.5">
                        {inspectedEntry.deletedByEmail} ({inspectedEntry.deletedByRole})
                      </div>
                      <div className="font-mono text-[11px] text-stone-500 mt-0.5">
                        <Clock className="w-3 h-3 inline mr-1" />
                        {formatUtc(inspectedEntry.deletedAt)}
                      </div>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap items-center gap-2 pt-2 border-t border-stone-200">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${backupStatusBadge(
                          inspectedEntry.backupStatus
                        )}`}
                      >
                        Backup: {inspectedEntry.backupStatus}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${restoreStatusBadge(
                          inspectedEntry.restoreStatus
                        )}`}
                      >
                        Restore: {inspectedEntry.restoreStatus}
                      </span>
                      {inspectedEntry.backupChecksum && (
                        <span className="font-mono text-[10px] text-stone-500">
                          SHA-256: {inspectedEntry.backupChecksum.slice(0, 24)}…
                        </span>
                      )}
                    </div>
                  </div>

                  {inspectedEntry.containsSensitivePii && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 flex items-start gap-2">
                      <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        Sensitive PII/credentials (hashes, salts, recovery codes, NIN, bank account numbers) are redacted from this browser preview while preserved intact on the server for lossless restoration.
                      </span>
                    </div>
                  )}

                  {/* Preflight Dependency Check */}
                  {inspectedPreflight && (
                    <div className="space-y-2">
                      <div className="font-bold text-stone-700 uppercase text-[10px] tracking-wider">
                        Dependency &amp; Conflict Preflight
                      </div>
                      {inspectedPreflight.blockingIssues.length > 0 ? (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1.5">
                          <div className="font-bold flex items-center gap-1.5">
                            <AlertCircle className="w-4 h-4 text-rose-700" />
                            <span>Blocking Issues Detected — Restore Disabled</span>
                          </div>
                          {inspectedPreflight.blockingIssues.map((issue, idx) => (
                            <div key={idx} className="text-[11px]">
                              • <span className="font-mono font-bold">[{issue.code}]</span> {issue.message}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span className="font-semibold">
                            Zero conflicts detected. Parent dependencies satisfied and original ID is clear for lossless restoration.
                          </span>
                        </div>
                      )}

                      {inspectedPreflight.warnings.length > 0 && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                          {inspectedPreflight.warnings.map((w, idx) => (
                            <div key={idx} className="text-[11px]">
                              • <span className="font-mono font-bold">[{w.code}]</span> {w.message}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Related Tables & Storage Backups */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl border border-stone-200 space-y-1.5">
                      <div className="font-bold text-stone-700 text-[10px] uppercase">
                        Related Child Table Rows Preserved
                      </div>
                      {relatedCountsForInspect.length === 0 ? (
                        <div className="text-[11px] text-stone-500">No dependent child table rows.</div>
                      ) : (
                        <ul className="space-y-1 font-mono text-[11px]">
                          {relatedCountsForInspect.map((r) => (
                            <li key={r.table} className="flex justify-between">
                              <span className="text-stone-700">{r.table}</span>
                              <span className="font-bold text-[#103C2E]">{r.count}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="p-3 rounded-xl border border-stone-200 space-y-1.5">
                      <div className="font-bold text-stone-700 text-[10px] uppercase">
                        Archived Media &amp; Storage Files ({inspectedEntry.storageBackups.length})
                      </div>
                      {inspectedEntry.storageBackups.length === 0 ? (
                        <div className="text-[11px] text-stone-500">
                          {inspectedEntry.isVirtualGlobalTrigger
                            ? 'DB JSON row snapshot only (SQL DELETE trigger does not copy Storage file bytes).'
                            : 'No Storage binaries attached.'}
                        </div>
                      ) : (
                        <ul className="space-y-1.5 text-[11px]">
                          {inspectedEntry.storageBackups.map((sb) => (
                            <li key={`${sb.index}-${sb.originalPath}`} className="font-mono text-stone-700 space-y-0.5">
                              <div className="truncate">
                                {sb.originalBucket}/{sb.originalPath} ({formatBytes(sb.sizeBytes)})
                              </div>
                              <div
                                className={`text-[10px] font-sans ${
                                  sb.bytesArchived && sb.archiveVerified
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-amber-700 font-semibold'
                                }`}
                              >
                                {sb.bytesArchived && sb.archiveVerified
                                  ? 'Storage bytes archived & SHA-256 verified'
                                  : sb.note || 'DB metadata only — Storage bytes not archived separately'}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Sanitized JSON Snapshot Preview */}
                  <div className="space-y-1">
                    <div className="font-bold text-stone-700 text-[10px] uppercase">
                      Sanitized Record Snapshot
                    </div>
                    <pre className="p-3 rounded-xl bg-stone-900 text-stone-100 font-mono text-[11px] max-h-48 overflow-auto">
                      {JSON.stringify(inspectedEntry.primaryRowSnapshot, null, 2)}
                    </pre>
                  </div>

                  {inspectedEntry.restoreError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                      <strong>Last Restore Note:</strong> {inspectedEntry.restoreError}
                    </div>
                  )}

                  {inspectError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                      {inspectError}
                    </div>
                  )}
                </>
              ) : null}
            </div>

            <div className="px-5 py-3.5 border-t border-stone-200 bg-stone-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setInspectOpen(false)}
                className="px-4 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700 cursor-pointer"
              >
                Close
              </button>
              {inspectedEntry &&
                inspectedPreflight?.canRestore &&
                (inspectedEntry.restoreStatus === 'DELETED' ||
                  inspectedEntry.restoreStatus === 'PARTIALLY_RESTORED') && (
                  <button
                    type="button"
                    disabled={restoringId === inspectedEntry.id}
                    onClick={() => void handleRestore(inspectedEntry.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                  >
                    {restoringId === inspectedEntry.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5 text-[#C6A15B]" />
                    )}
                    <span>
                      {restoringId === inspectedEntry.id
                        ? 'Restoring Losslessly...'
                        : 'Confirm Lossless Restore'}
                    </span>
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      {/* CHIEF ADMIN PERMANENT DELETE MODAL */}
      {permTarget && (
        <div
          className="fixed inset-0 z-50 bg-stone-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handlePermanentDeleteSubmit(e)}
            className="bg-white rounded-2xl border border-rose-300 max-w-lg w-full overflow-hidden"
          >
            <div className="px-5 py-4 bg-rose-50 border-b border-rose-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-900">
                <ShieldAlert className="w-5 h-5 text-rose-700" />
                <h4 className="font-['Manrope'] font-bold text-sm">
                  Permanent Backup Deletion (Chief Administrator)
                </h4>
              </div>
              <button
                type="button"
                disabled={permBusy}
                onClick={() => setPermTarget(null)}
                className="text-rose-700 hover:text-rose-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="p-3 rounded-xl bg-stone-50 border border-stone-200">
                <div className="font-bold text-stone-900">{permTarget.recordTitle}</div>
                <div className="font-mono text-[11px] text-stone-500 mt-0.5">
                  {permTarget.sourceTable} • {permTarget.sourceRecordId}
                </div>
                <div className="text-[11px] text-stone-600 mt-1">
                  Archived files: {permTarget.storageBackups.length} • Child groups:{' '}
                  {permTarget.relatedRecordsSnapshot.length}
                </div>
              </div>

              <label className="flex items-start gap-2 cursor-pointer text-stone-700">
                <input
                  type="checkbox"
                  checked={confirmPermanentDelete}
                  onChange={(e) => setConfirmPermanentDelete(e.target.checked)}
                  className="mt-0.5 rounded border-stone-300 text-rose-700"
                />
                <span>
                  I understand this permanently removes the Recycle Bin snapshot, dependent records, and archived files.
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer text-stone-700">
                <input
                  type="checkbox"
                  checked={confirmBackupNoLongerNeeded}
                  onChange={(e) => setConfirmBackupNoLongerNeeded(e.target.checked)}
                  className="mt-0.5 rounded border-stone-300 text-rose-700"
                />
                <span>I confirm this backup is no longer needed for recovery or audit.</span>
              </label>

              <div>
                <label className="block font-bold text-stone-700 mb-1">
                  Type <span className="font-mono text-rose-700">PERMANENTLY DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  value={permPhrase}
                  onChange={(e) => setPermPhrase(e.target.value)}
                  placeholder="PERMANENTLY DELETE"
                  className="w-full px-3 py-2 border border-stone-300 rounded-xl font-mono text-xs"
                />
              </div>

              <div>
                <label className="block font-bold text-stone-700 mb-1">
                  Mandatory Reason (recorded in immutable audit trail)
                </label>
                <textarea
                  rows={2}
                  value={permReason}
                  onChange={(e) => setPermReason(e.target.value)}
                  placeholder="State why this backup archive is being permanently purged..."
                  className="w-full px-3 py-2 border border-stone-300 rounded-xl text-xs"
                />
              </div>

              {permError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                  {permError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={permBusy}
                onClick={() => setPermTarget(null)}
                className="px-4 py-2 rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={permBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {permBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{permBusy ? 'Purging Forever...' : 'Permanently Delete Backup'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SNAPSHOT DELETE CONFIRMATION */}
      <ConfirmDeleteModal
        isOpen={deleteBackupTarget !== null}
        title="Delete Portal Backup Snapshot"
        itemName={deleteBackupTarget || ''}
        description="This backup snapshot will first be archived in the Global Recycle Bin before being removed from active snapshot storage."
        confirmLabel="Archive & Delete Snapshot"
        loading={deletingBackup}
        onCancel={() => {
          if (!deletingBackup) setDeleteBackupTarget(null);
        }}
        onConfirm={handleConfirmDeleteSnapshot}
      />
    </div>
  );
};
