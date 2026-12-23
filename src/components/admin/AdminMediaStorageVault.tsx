import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Lock,
  Music,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  UploadCloud,
  X
} from 'lucide-react';
import {
  StorageVolumeTelemetry,
  StoredUploadRecord,
  VaultAssetKind,
  deleteAdminStoredUpload,
  downloadAdminVaultFile,
  fetchAdminStoredUploads,
  fetchAdminUploadAccessToken,
  rehydrateAllPendingAssets,
  updateAdminStoredUpload,
  uploadLargeFileToVault
} from '../../utils/apiSync';
import { persistentStorage, type StorageEstimateResult } from '../../utils/persistentStorage';
import { PersistentImg, PersistentVideo, useResolvedMediaUrl } from '../PersistentMedia';

export const VAULT_FOLDER_OPTIONS = [
  'General Archive',
  'Projects',
  'News & Press',
  'Gallery & Videos',
  'Legislative Docs',
  'Empowerment',
  'Election & Agents',
  'Citizen Dossiers'
] as const;

const VAULT_FILE_ACCEPT =
  'image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.zip,application/pdf,application/zip';

interface UploadQueueItem {
  queueId: string;
  file: File;
  fileName: string;
  totalBytes: number;
  uploadedBytes: number;
  percent: number;
  stage?: string;
  uploadMethod?: string;
  tags: string[];
  status: 'uploading' | 'completed' | 'error' | 'cancelled';
  error?: string;
  controller: AbortController;
}

interface Props {
  onSelectFileUrl?: (url: string) => void;
  onSelectAsset?: (asset: StoredUploadRecord) => void;
  allowedKinds?: VaultAssetKind[];
  defaultFolder?: string;
  defaultVisibility?: 'public' | 'private';
}

export function formatStorageBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function resolveKind(item: StoredUploadRecord): VaultAssetKind {
  if (item.assetKind) return item.assetKind;
  const m = (item.mimeType || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m.includes('zip')) return 'archive';
  return 'document';
}

function AssetTypeIcon({ item, className = 'w-8 h-8' }: { item: StoredUploadRecord; className?: string }) {
  const kind = resolveKind(item);
  if (kind === 'video') return <Film className={`${className} text-amber-600`} />;
  if (kind === 'audio') return <Music className={`${className} text-indigo-600`} />;
  if (kind === 'archive') return <Archive className={`${className} text-stone-600`} />;
  if (item.mimeType.includes('spreadsheet') || item.mimeType === 'text/csv') {
    return <FileSpreadsheet className={`${className} text-emerald-700`} />;
  }
  if (kind === 'image') return <ImageIcon className={`${className} text-emerald-700`} />;
  return <FileText className={`${className} text-rose-700`} />;
}

const ResolvedInspectAudio: React.FC<{ src: string; authRole: 'public' | 'admin' }> = ({ src, authRole }) => {
  const resolvedSrc = useResolvedMediaUrl(src, authRole);
  return <audio controls src={resolvedSrc || src} className="w-full" />;
};

const ResolvedInspectPdf: React.FC<{ src: string; title: string; authRole: 'public' | 'admin' }> = ({
  src,
  title,
  authRole
}) => {
  const resolvedSrc = useResolvedMediaUrl(src, authRole);
  if (!resolvedSrc) {
    return (
      <div className="p-8 text-center text-xs text-stone-500">
        Loading persistent PDF preview...
      </div>
    );
  }
  return <iframe src={resolvedSrc} title={title} className="w-full h-[400px] border-0 bg-white" />;
};

export const AdminMediaStorageVault: React.FC<Props> = ({
  onSelectFileUrl,
  onSelectAsset,
  allowedKinds,
  defaultFolder = 'General Archive',
  defaultVisibility = 'public'
}) => {
  const [files, setFiles] = useState<StoredUploadRecord[]>([]);
  const [stats, setStats] = useState<StorageVolumeTelemetry>({
    count: 0,
    totalBytes: 0,
    logicalBytes: 0,
    physicalBytes: 0,
    dedupSavedBytes: 0,
    dedupRatioPercent: 0
  });
  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [folderFilter, setFolderFilter] = useState<string>('ALL');
  const [kindFilter, setKindFilter] = useState<'ALL' | VaultAssetKind>('ALL');
  const [visibilityFilter, setVisibilityFilter] = useState<'ALL' | 'public' | 'private'>('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'largest' | 'smallest' | 'name'>('newest');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const [uploadFolder, setUploadFolder] = useState<string>(defaultFolder);
  const [uploadVisibility, setUploadVisibility] = useState<'public' | 'private'>(defaultVisibility);
  const [uploadTagsInput, setUploadTagsInput] = useState('');

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [inspectItem, setInspectItem] = useState<StoredUploadRecord | null>(null);
  const [inspectStreamUrl, setInspectStreamUrl] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editFolder, setEditFolder] = useState('General Archive');
  const [editVisibility, setEditVisibility] = useState<'public' | 'private'>('public');
  const [editTags, setEditTags] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [browserEstimate, setBrowserEstimate] = useState<StorageEstimateResult | null>(null);
  const [rehydrating, setRehydrating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshBrowserEstimate = useCallback(() => {
    void persistentStorage.getStorageEstimate().then(setBrowserEstimate).catch(() => undefined);
  }, []);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await fetchAdminStoredUploads();
      setFiles(data.files || []);
      setStats(data.stats || { count: 0, totalBytes: 0 });
      refreshBrowserEstimate();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load storage vault.');
    } finally {
      setLoading(false);
    }
  }, [refreshBrowserEstimate]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const handleLockBrowserPersistence = async () => {
    const granted = await persistentStorage.requestPersistentGrant();
    refreshBrowserEstimate();
    if (granted) {
      setSuccessMsg('Browser Persistent Storage lock enabled — IndexedDB binaries are protected against eviction.');
    } else {
      setSuccessMsg('Browser storage persistence requested. Keep assets synced to Server/Cloud for full durability.');
    }
  };

  const handleManualResync = async () => {
    setRehydrating(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await rehydrateAllPendingAssets();
      await loadFiles();
      setSuccessMsg(
        `Vault resync complete: ${res.synced} local asset${res.synced === 1 ? '' : 's'} synchronized${
          res.failed > 0 ? ` (${res.failed} pending connectivity)` : ''
        }.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to re-sync vault assets.');
    } finally {
      setRehydrating(false);
    }
  };

  const openInspector = (item: StoredUploadRecord) => {
    setInspectItem(item);
    setInspectStreamUrl(item.visibility === 'public' ? item.url : null);
    setEditName(item.originalName);
    setEditFolder(item.folder || 'General Archive');
    setEditVisibility(item.visibility);
    setEditTags((item.tags || []).join(', '));
    setEditNotes(item.notes || '');
    if (item.visibility !== 'public') {
      void fetchAdminUploadAccessToken(item.id)
        .then((res) => setInspectStreamUrl(res.streamUrl))
        .catch(() => setInspectStreamUrl(null));
    }
  };

  const runSingleQueueUpload = async (
    queueId: string,
    file: File,
    parsedTags: string[],
    controller: AbortController
  ): Promise<{ ok: boolean; deduplicated: boolean }> => {
    try {
      const res = await uploadLargeFileToVault(file, {
        visibility: uploadVisibility,
        folder: uploadFolder,
        category: uploadFolder.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        tags: parsedTags,
        signal: controller.signal,
        onProgress: (p) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.queueId === queueId
                ? {
                    ...q,
                    uploadedBytes: p.uploadedBytes,
                    totalBytes: p.totalBytes || q.totalBytes,
                    percent: p.percent,
                    stage: p.stage,
                    uploadMethod: p.uploadMethod
                  }
                : q
            )
          );
        }
      });

      setFiles(res.files || []);
      setStats(res.stats || { count: 0, totalBytes: 0 });
      setQueue((prev) =>
        prev.map((q) =>
          q.queueId === queueId
            ? { ...q, uploadedBytes: q.totalBytes, percent: 100, stage: 'completed', status: 'completed', error: undefined }
            : q
        )
      );
      return { ok: true, deduplicated: Boolean(res.file?.deduplicated) };
    } catch (err) {
      const aborted = controller.signal.aborted;
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setQueue((prev) =>
        prev.map((q) =>
          q.queueId === queueId
            ? { ...q, status: aborted ? 'cancelled' : 'error', error: aborted ? 'Cancelled' : msg }
            : q
        )
      );
      if (!aborted) {
        setErrorMsg(msg);
      }
      return { ok: false, deduplicated: false };
    }
  };

  const retryQueueItem = async (queueId: string) => {
    const existing = queue.find((q) => q.queueId === queueId);
    if (!existing || existing.status === 'uploading') return;
    setErrorMsg('');
    setSuccessMsg('');
    const controller = new AbortController();
    setQueue((prev) =>
      prev.map((q) =>
        q.queueId === queueId
          ? {
              ...q,
              uploadedBytes: 0,
              percent: 0,
              stage: 'preparing',
              status: 'uploading',
              error: undefined,
              controller
            }
          : q
      )
    );
    const outcome = await runSingleQueueUpload(queueId, existing.file, existing.tags, controller);
    if (outcome.ok) {
      setSuccessMsg(`Uploaded and verified "${existing.fileName}" in Supabase Storage & PostgreSQL Vault.`);
    }
  };

  const enqueueAndUploadFiles = async (selectedList: File[]) => {
    if (selectedList.length === 0) return;
    setErrorMsg('');
    setSuccessMsg('');

    const parsedTags = uploadTagsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

    let successCount = 0;
    let dedupCount = 0;

    for (const file of selectedList) {
      const queueId = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();

      setQueue((prev) => [
        {
          queueId,
          file,
          fileName: file.name,
          totalBytes: file.size,
          uploadedBytes: 0,
          percent: 0,
          stage: 'preparing',
          tags: parsedTags,
          status: 'uploading',
          controller
        },
        ...prev
      ]);

      const outcome = await runSingleQueueUpload(queueId, file, parsedTags, controller);
      if (outcome.ok) {
        successCount += 1;
        if (outcome.deduplicated) dedupCount += 1;
      }
    }

    if (successCount > 0) {
      setSuccessMsg(
        `Committed ${successCount} asset${successCount === 1 ? '' : 's'} to Supabase Storage & PostgreSQL Vault${
          dedupCount > 0 ? ` (${dedupCount} content-deduplicated with zero extra storage cost)` : ''
        }.`
      );
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedList = Array.from(e.target.files || []);
    e.target.value = '';
    void enqueueAndUploadFiles(selectedList);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    void enqueueAndUploadFiles(dropped);
  };

  const handleDelete = async (item: StoredUploadRecord) => {
    if (item.pinned) {
      setErrorMsg(`"${item.originalName}" is pinned. Unpin it first to allow permanent deletion.`);
      return;
    }
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setConfirmDeleteId(null);
    setDeletingId(item.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const updated = await deleteAdminStoredUpload(item.id);
      setFiles(updated.files || []);
      setStats(updated.stats || { count: 0, totalBytes: 0 });
      if (inspectItem?.id === item.id) {
        setInspectItem(null);
      }
      setSuccessMsg(`Permanently deleted "${item.originalName}" from storage.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete stored file.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDownload = async (item: StoredUploadRecord) => {
    setDownloadingId(item.id);
    setErrorMsg('');
    try {
      await downloadAdminVaultFile(item);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to download stored file.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleTogglePin = async (item: StoredUploadRecord) => {
    setUpdatingId(item.id);
    setErrorMsg('');
    try {
      const res = await updateAdminStoredUpload(item.id, { pinned: !item.pinned });
      setFiles(res.files || []);
      setStats(res.stats || stats);
      if (inspectItem?.id === item.id) {
        setInspectItem(res.file);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update pin lock.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveInspectorChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectItem) return;
    setUpdatingId(inspectItem.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const cleanTags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);
      const res = await updateAdminStoredUpload(inspectItem.id, {
        originalName: editName.trim() || inspectItem.originalName,
        folder: editFolder,
        visibility: editVisibility,
        tags: cleanTags,
        notes: editNotes.trim()
      });
      setFiles(res.files || []);
      setStats(res.stats || stats);
      setInspectItem(res.file);
      setSuccessMsg(`Updated storage record for "${res.file.originalName}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update metadata.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCopy = (item: StoredUploadRecord) => {
    const fullUrl = `${window.location.origin}${item.url}`;
    navigator.clipboard?.writeText(item.url);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 2000);
    setSuccessMsg(`Copied asset path (${fullUrl}) to clipboard.`);
  };

  const handleUseAsset = (item: StoredUploadRecord) => {
    if (onSelectAsset) {
      onSelectAsset(item);
    } else if (onSelectFileUrl) {
      onSelectFileUrl(item.url);
    }
  };

  const folderCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const f of files) {
      const folder = f.folder || 'General Archive';
      map[folder] = (map[folder] || 0) + 1;
    }
    return map;
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = files.filter((f) => {
      const kind = resolveKind(f);
      if (allowedKinds && allowedKinds.length > 0 && !allowedKinds.includes(kind)) {
        return false;
      }
      if (kindFilter !== 'ALL' && kind !== kindFilter) return false;
      if (visibilityFilter !== 'ALL' && f.visibility !== visibilityFilter) return false;
      if (folderFilter !== 'ALL' && (f.folder || 'General Archive') !== folderFilter) return false;
      if (!q) return true;
      return (
        f.originalName.toLowerCase().includes(q) ||
        f.id.toLowerCase().includes(q) ||
        (f.folder || '').toLowerCase().includes(q) ||
        (f.category || '').toLowerCase().includes(q) ||
        (f.mimeType || '').toLowerCase().includes(q) ||
        (f.notes || '').toLowerCase().includes(q) ||
        f.sha256.toLowerCase().includes(q) ||
        (f.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'largest') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      if (sortBy === 'smallest') return (a.sizeBytes || 0) - (b.sizeBytes || 0);
      if (sortBy === 'name') return a.originalName.localeCompare(b.originalName);
      if (sortBy === 'oldest') return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [files, allowedKinds, kindFilter, visibilityFilter, folderFilter, searchTerm, sortBy]);

  const freeDiskBytes = stats.freeDiskBytes || 0;
  const totalDiskBytes = stats.totalDiskBytes || 0;
  const physicalBytes = stats.physicalBytes ?? stats.totalBytes ?? 0;
  const logicalBytes = stats.logicalBytes ?? physicalBytes;
  const dedupSavedBytes = stats.dedupSavedBytes ?? 0;
  const diskPercentUsed =
    totalDiskBytes > 0
      ? Math.min(100, Math.round(((totalDiskBytes - freeDiskBytes) / totalDiskBytes) * 1000) / 10)
      : 0;

  const activeUploadsCount = queue.filter((q) => q.status === 'uploading').length;

  return (
    <div className="bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 space-y-6">
      {/* Header & Real Disk Capacity Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-stone-200 pb-5">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#103C2E] text-[#D4AF37] flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-['Manrope'] font-bold text-lg text-[#103C2E] tracking-tight">
              Enterprise Media &amp; Document Storage Vault
            </h4>
            <p className="text-xs text-stone-600 mt-0.5">
              Permanent streaming storage with SHA-256 content deduplication across images, HD videos, audio, PDFs, Office documents, and ZIP archives.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center p-1 bg-stone-100 rounded-lg border border-stone-200">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                viewMode === 'grid' ? 'bg-white text-[#103C2E] shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
              title="Grid view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Grid</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                viewMode === 'list' ? 'bg-white text-[#103C2E] shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
              title="Table view"
            >
              <List className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleManualResync()}
            disabled={rehydrating || loading}
            className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-[#103C2E] border border-emerald-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <UploadCloud className={`w-3.5 h-3.5 ${rehydrating ? 'animate-pulse' : ''}`} />
            <span>{rehydrating ? 'Syncing...' : 'Re-sync Vault'}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadFiles()}
            disabled={loading}
            className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-[#103C2E] rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <UploadCloud className="w-4 h-4 text-[#D4AF37]" />
            <span>Upload Large Files</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={VAULT_FILE_ACCEPT}
            multiple
            onChange={handleFileInput}
            className="hidden"
          />
        </div>
      </div>

      {/* Persistence Warning when cloud storage backend is unavailable */}
      {stats.persistenceWarning && (
        <div className="bg-amber-50 border border-amber-300 text-amber-900 px-4 py-3 rounded-xl text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong className="block font-bold">Supabase Storage Configuration Notice</strong>
            <span>{stats.persistenceWarning}</span>
          </div>
        </div>
      )}

      {/* Real Storage Volume Metrics Strip (Single Clean Divider Grid) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-b border-stone-200 pb-5">
        <div className="space-y-1">
          <span className="text-xs text-stone-500 block">Stored Vault Objects</span>
          <strong className="text-xl font-bold text-[#103C2E] font-mono tabular-nums block">
            {stats.count} files
          </strong>
          <span className="text-[11px] text-stone-500 font-mono tabular-nums block">
            {formatStorageBytes(physicalBytes)} stored
          </span>
        </div>

        <div className="space-y-1">
          <span className="text-xs text-stone-500 block">Storage Backend &amp; Capacity</span>
          <strong className={`text-lg font-bold font-mono tabular-nums block ${stats.isDurable === false ? 'text-amber-700' : 'text-emerald-700'}`}>
            {stats.storageMode === 'supabase'
              ? 'Supabase Cloud'
              : stats.storageMode === 's3-object-storage' || stats.storageMode === 'vercel-blob'
                ? 'Cloud Storage'
                : freeDiskBytes > 0
                  ? formatStorageBytes(freeDiskBytes)
                  : 'Active Volume'}
          </strong>
          <div className="space-y-1">
            <span className="text-[11px] text-stone-500 font-mono tabular-nums block truncate" title={stats.storageEngine}>
              {stats.storageEngine || (totalDiskBytes > 0 ? `${formatStorageBytes(totalDiskBytes)} (${diskPercentUsed}% used)` : 'Supabase Storage + PostgreSQL')}
            </span>
            {browserEstimate && (
              <div className="flex items-center justify-between gap-2 text-[10px] text-stone-500 font-mono tabular-nums">
                <span>
                  Local Vault: {formatStorageBytes(browserEstimate.usage)} / {formatStorageBytes(browserEstimate.quota)}
                </span>
                {!browserEstimate.persisted ? (
                  <button
                    type="button"
                    onClick={() => void handleLockBrowserPersistence()}
                    className="text-[#103C2E] font-bold underline cursor-pointer"
                  >
                    Lock
                  </button>
                ) : (
                  <span className="text-emerald-700 font-bold">Locked</span>
                )}
              </div>
            )}
            {totalDiskBytes > 0 && (
              <div className="h-1.5 w-full bg-stone-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#103C2E] rounded-full transition-all"
                  style={{ width: `${Math.max(2, diskPercentUsed)}%` }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <span className="text-xs text-stone-500 block">Deduplication Efficiency</span>
          <strong className="text-xl font-bold text-[#103C2E] font-mono tabular-nums block">
            {formatStorageBytes(dedupSavedBytes)} saved
          </strong>
          <span className="text-[11px] text-stone-500 font-mono tabular-nums block">
            {formatStorageBytes(logicalBytes)} logical · SHA-256 CAS
          </span>
        </div>

        <div className="space-y-1">
          <span className="text-xs text-stone-500 block">Asset Mix</span>
          <strong className="text-sm font-bold text-[#103C2E] font-mono tabular-nums block leading-relaxed">
            {(stats.byKind?.image?.count || 0)} Img · {(stats.byKind?.video?.count || 0)} Vid ·{' '}
            {(stats.byKind?.document?.count || 0)} Doc
          </strong>
          <span className="text-[11px] text-stone-500 font-mono tabular-nums block">
            {(stats.byKind?.audio?.count || 0)} Audio · {(stats.byKind?.archive?.count || 0)} Archives
          </span>
        </div>
      </div>

      {/* Streaming Drag-and-Drop Upload Zone + Upload Settings */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-5 transition-colors space-y-4 ${
          isDragging ? 'border-[#103C2E] bg-emerald-50/70' : 'border-stone-300 bg-stone-50/70'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <UploadCloud className="w-7 h-7 text-[#103C2E] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-[#103C2E]">
                Drag and drop big files anywhere here, or click Upload Large Files
              </p>
              <p className="text-xs text-stone-600 mt-0.5">
                Supports up to 2 GB per file via chunked binary streaming (Images, MP4/WebM/MOV Videos, MP3/WAV Audio, PDFs, DOCX, XLSX, PPTX, CSV, ZIP).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 shrink-0">
            <select
              value={uploadFolder}
              onChange={(e) => setUploadFolder(e.target.value)}
              className="px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-[#103C2E]"
              aria-label="Destination storage folder"
            >
              {VAULT_FOLDER_OPTIONS.map((folder) => (
                <option key={folder} value={folder}>
                  Folder: {folder}
                </option>
              ))}
            </select>

            <select
              value={uploadVisibility}
              onChange={(e) => setUploadVisibility(e.target.value as 'public' | 'private')}
              className="px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-[#103C2E]"
              aria-label="Access visibility"
            >
              <option value="public">Public Portal Access</option>
              <option value="private">Private Admin Only</option>
            </select>

            <input
              type="text"
              placeholder="Optional tags (comma separated)"
              value={uploadTagsInput}
              onChange={(e) => setUploadTagsInput(e.target.value)}
              className="px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs text-[#103C2E]"
            />
          </div>
        </div>

        {queue.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-stone-200">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#103C2E]">
                Transfer Queue ({activeUploadsCount} active)
              </span>
              {activeUploadsCount === 0 && (
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="text-xs text-stone-500 hover:text-stone-900 cursor-pointer"
                >
                  Clear list
                </button>
              )}
            </div>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {queue.map((q) => (
                <div
                  key={q.queueId}
                  className="bg-white border border-stone-200 rounded-lg p-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#103C2E] truncate">{q.fileName}</span>
                      <span className="font-mono tabular-nums text-[11px] text-stone-600 shrink-0">
                        {formatStorageBytes(q.uploadedBytes)} / {formatStorageBytes(q.totalBytes)} ·{' '}
                        {q.status === 'uploading'
                          ? `${q.percent}%${q.stage ? ` (${q.stage}${q.uploadMethod === 'tus-resumable' ? ' · TUS' : ''})` : ''}`
                          : q.status === 'completed'
                          ? 'Saved in Supabase'
                          : q.error || q.status}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-stone-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all rounded-full ${
                          q.status === 'error'
                            ? 'bg-rose-600'
                            : q.status === 'cancelled'
                            ? 'bg-stone-400'
                            : q.status === 'completed'
                            ? 'bg-emerald-600'
                            : 'bg-[#103C2E]'
                        }`}
                        style={{ width: `${q.percent}%` }}
                      />
                    </div>
                  </div>
                  {q.status === 'uploading' && (
                    <button
                      type="button"
                      onClick={() => q.controller.abort()}
                      className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-md text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      Cancel
                    </button>
                  )}
                  {(q.status === 'error' || q.status === 'cancelled') && (
                    <button
                      type="button"
                      onClick={() => void retryQueueItem(q.queueId)}
                      className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-[#103C2E] border border-emerald-300 rounded-md text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer text-rose-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg('')} className="cursor-pointer text-emerald-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Folders Bar & Multi-Filter Controls */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFolderFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              folderFilter === 'ALL'
                ? 'bg-[#103C2E] text-white'
                : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>All Folders ({files.length})</span>
          </button>
          {VAULT_FOLDER_OPTIONS.map((folder) => {
            const count = folderCounts[folder] || 0;
            return (
              <button
                key={folder}
                type="button"
                onClick={() => setFolderFilter(folder)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  folderFilter === folder
                    ? 'bg-[#103C2E] text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                {folder} <span className="font-mono tabular-nums opacity-75">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search filename, notes, folder, MIME, tag, SHA-256..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as 'ALL' | VaultAssetKind)}
              className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs font-semibold text-[#103C2E]"
            >
              <option value="ALL">All File Types</option>
              <option value="image">Images</option>
              <option value="video">Videos (MP4/WebM/MOV)</option>
              <option value="audio">Audio</option>
              <option value="document">Documents (PDF/Office/CSV)</option>
              <option value="archive">ZIP Archives</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <select
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value as 'ALL' | 'public' | 'private')}
              className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs font-semibold text-[#103C2E]"
            >
              <option value="ALL">All Access</option>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs font-semibold text-[#103C2E]"
              aria-label="Sort vault files"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="largest">Largest Size</option>
              <option value="smallest">Smallest Size</option>
              <option value="name">Name (A-Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Stored Files View (Grid or High-Density Table) */}
      {loading ? (
        <div className="py-12 text-center text-xs text-stone-500">
          Loading stored assets from Supabase Storage &amp; PostgreSQL vault...
        </div>
      ) : filteredFiles.length === 0 ? (
        <div className="py-12 text-center bg-stone-50 rounded-xl border border-dashed border-stone-300 space-y-2">
          <HardDrive className="w-8 h-8 text-stone-400 mx-auto" />
          <p className="text-xs font-semibold text-stone-600">
            No matching files found in this folder or filter.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#103C2E] text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            <UploadCloud className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Upload First File</span>
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredFiles.map((item) => {
            const kind = resolveKind(item);
            return (
              <div
                key={item.id}
                className="bg-white border border-stone-200 rounded-xl overflow-hidden flex flex-col justify-between hover:border-[#103C2E]/50 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => openInspector(item)}
                  className="h-36 w-full bg-stone-100 relative overflow-hidden flex items-center justify-center cursor-pointer text-left"
                >
                  {kind === 'image' ? (
                    <PersistentImg
                      src={item.url}
                      authRole={item.visibility === 'private' ? 'admin' : 'public'}
                      alt={item.originalName}
                      className="w-full h-full object-cover"
                    />
                  ) : kind === 'video' && item.visibility === 'public' ? (
                    <div className="w-full h-full bg-stone-900 flex flex-col items-center justify-center text-white gap-1.5">
                      <Film className="w-8 h-8 text-[#D4AF37]" />
                      <span className="text-[11px] font-medium text-stone-200">Streamable Video · Preview</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center text-[#103C2E] gap-1.5 p-3">
                      <AssetTypeIcon item={item} className="w-9 h-9" />
                      <span className="text-[11px] font-semibold text-stone-600 uppercase">
                        {item.mimeType.split('/').pop()?.slice(0, 12) || kind}
                      </span>
                    </div>
                  )}
                </button>

                <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-[#103C2E] truncate" title={item.originalName}>
                        {item.originalName}
                      </p>
                      <button
                        type="button"
                        disabled={updatingId === item.id}
                        onClick={() => void handleTogglePin(item)}
                        className={`p-1 rounded-md cursor-pointer shrink-0 ${
                          item.pinned ? 'text-amber-600 bg-amber-50' : 'text-stone-400 hover:text-stone-700'
                        }`}
                        title={item.pinned ? 'Pinned (protected from deletion)' : 'Pin asset'}
                      >
                        {item.pinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div className="text-[11px] text-stone-500 font-mono tabular-nums truncate">
                      <span>{formatStorageBytes(item.sizeBytes)}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.folder || 'General Archive'}</span>
                      <span aria-hidden="true"> · </span>
                      <span className={item.visibility === 'public' ? 'text-emerald-700' : 'text-amber-700'}>
                        {item.visibility === 'public' ? 'Public' : 'Private'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-2 border-t border-stone-100">
                    {(onSelectAsset || onSelectFileUrl) ? (
                      <button
                        type="button"
                        onClick={() => handleUseAsset(item)}
                        className="flex-1 bg-[#103C2E] hover:bg-[#09291F] text-white px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Use Asset
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openInspector(item)}
                        className="flex-1 bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={downloadingId === item.id}
                      onClick={() => void handleDownload(item)}
                      className="p-1.5 bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-200 rounded-lg cursor-pointer disabled:opacity-40"
                      title="Download File"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopy(item)}
                      className="p-1.5 bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-200 rounded-lg cursor-pointer"
                      title={copiedId === item.id ? 'Copied' : 'Copy Link'}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>

                    {confirmDeleteId === item.id ? (
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={() => void handleDelete(item)}
                        className="px-2 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold cursor-pointer"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={deletingId === item.id || Boolean(item.pinned)}
                        onClick={() => void handleDelete(item)}
                        className="p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 rounded-lg cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        title={item.pinned ? 'Unpin first to delete' : 'Permanently Delete File'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="border border-stone-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-stone-100 text-stone-700 border-b border-stone-200">
                  <th className="p-3 font-semibold">Asset Name</th>
                  <th className="p-3 font-semibold">Folder</th>
                  <th className="p-3 font-semibold">Type</th>
                  <th className="p-3 font-semibold text-right">Size</th>
                  <th className="p-3 font-semibold">Access</th>
                  <th className="p-3 font-semibold">SHA-256 Digest</th>
                  <th className="p-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredFiles.map((item) => (
                  <tr key={item.id} className="hover:bg-stone-50">
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <AssetTypeIcon item={item} className="w-4 h-4 shrink-0" />
                        <button
                          type="button"
                          onClick={() => openInspector(item)}
                          className="font-semibold text-[#103C2E] hover:underline text-left truncate max-w-[220px] cursor-pointer"
                        >
                          {item.originalName}
                        </button>
                        {item.pinned && <Pin className="w-3 h-3 text-amber-600 shrink-0" />}
                      </div>
                    </td>
                    <td className="p-3 text-stone-600">{item.folder || 'General Archive'}</td>
                    <td className="p-3 text-stone-600 font-mono">{resolveKind(item)}</td>
                    <td className="p-3 text-right font-mono tabular-nums text-stone-700">
                      {formatStorageBytes(item.sizeBytes)}
                    </td>
                    <td className="p-3">
                      <span className={item.visibility === 'public' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {item.visibility === 'public' ? 'Public' : 'Private'}
                      </span>
                    </td>
                    <td className="p-3 font-mono text-[11px] text-stone-500 tabular-nums">
                      {item.sha256 ? `${item.sha256.slice(0, 12)}...` : '—'}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap space-x-1.5">
                      {(onSelectAsset || onSelectFileUrl) && (
                        <button
                          type="button"
                          onClick={() => handleUseAsset(item)}
                          className="px-2.5 py-1 bg-[#103C2E] text-white rounded-md font-semibold cursor-pointer"
                        >
                          Use
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openInspector(item)}
                        className="px-2 py-1 bg-stone-100 hover:bg-stone-200 text-[#103C2E] rounded-md font-semibold cursor-pointer"
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        disabled={downloadingId === item.id}
                        onClick={() => void handleDownload(item)}
                        className="px-2 py-1 bg-white border border-stone-200 hover:bg-stone-100 text-[#103C2E] rounded-md font-semibold cursor-pointer"
                      >
                        Download
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(item)}
                        className="px-2 py-1 bg-white border border-stone-200 hover:bg-stone-100 text-[#103C2E] rounded-md font-semibold cursor-pointer"
                      >
                        {copiedId === item.id ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === item.id || Boolean(item.pinned)}
                        onClick={() => void handleDelete(item)}
                        className="px-2 py-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white rounded-md font-semibold cursor-pointer disabled:opacity-40"
                      >
                        {confirmDeleteId === item.id ? 'Confirm' : 'Delete'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Asset Inspector & Metadata Editor Modal */}
      {inspectItem && (
        <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-hidden flex flex-col border border-stone-300 shadow-2xl">
            <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3 bg-stone-50">
              <div className="min-w-0">
                <h5 className="font-['Manrope'] font-bold text-base text-[#103C2E] truncate">
                  {inspectItem.originalName}
                </h5>
                <p className="text-[11px] text-stone-500 font-mono tabular-nums truncate">
                  {inspectItem.id} · {formatStorageBytes(inspectItem.sizeBytes)} · {inspectItem.mimeType}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={downloadingId === inspectItem.id}
                  onClick={() => void handleDownload(inspectItem)}
                  className="px-3 py-1.5 bg-white border border-stone-300 hover:bg-stone-100 text-[#103C2E] rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{downloadingId === inspectItem.id ? 'Downloading...' : 'Download'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectItem(null)}
                  className="p-1.5 text-stone-500 hover:text-stone-900 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Preview Surface */}
              <div className="lg:col-span-7 bg-stone-100 rounded-xl border border-stone-200 overflow-hidden flex items-center justify-center min-h-[280px]">
                {resolveKind(inspectItem) === 'image' ? (
                  <PersistentImg
                    src={inspectItem.url}
                    authRole={inspectItem.visibility === 'private' ? 'admin' : 'public'}
                    alt={inspectItem.originalName}
                    className="max-h-[420px] w-auto object-contain"
                  />
                ) : resolveKind(inspectItem) === 'video' ? (
                  <PersistentVideo
                    src={inspectStreamUrl || inspectItem.url}
                    authRole={inspectItem.visibility === 'private' ? 'admin' : 'public'}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full max-h-[420px] bg-black"
                  />
                ) : resolveKind(inspectItem) === 'audio' ? (
                  <div className="p-6 w-full space-y-3 text-center">
                    <Music className="w-10 h-10 text-[#103C2E] mx-auto" />
                    <ResolvedInspectAudio
                      src={inspectStreamUrl || inspectItem.url}
                      authRole={inspectItem.visibility === 'private' ? 'admin' : 'public'}
                    />
                  </div>
                ) : inspectItem.mimeType === 'application/pdf' ? (
                  <ResolvedInspectPdf
                    src={inspectStreamUrl || inspectItem.url}
                    title={inspectItem.originalName}
                    authRole={inspectItem.visibility === 'private' ? 'admin' : 'public'}
                  />
                ) : (
                  <div className="p-8 text-center space-y-2">
                    <AssetTypeIcon item={inspectItem} className="w-12 h-12 mx-auto" />
                    <p className="text-xs font-semibold text-[#103C2E]">{inspectItem.originalName}</p>
                    <p className="text-[11px] text-stone-500">
                      Binary/Office/Archive file ready for instant download and attachment.
                    </p>
                  </div>
                )}
              </div>

              {/* Metadata & Controls Form */}
              <form onSubmit={handleSaveInspectorChanges} className="lg:col-span-5 space-y-3 text-xs">
                <div className="space-y-1">
                  <label className="font-semibold text-[#103C2E] flex items-center gap-1">
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>File Name</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="font-semibold text-[#103C2E]">Storage Folder</label>
                    <select
                      value={editFolder}
                      onChange={(e) => setEditFolder(e.target.value)}
                      className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs"
                    >
                      {VAULT_FOLDER_OPTIONS.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="font-semibold text-[#103C2E]">Access Visibility</label>
                    <select
                      value={editVisibility}
                      onChange={(e) => setEditVisibility(e.target.value as 'public' | 'private')}
                      className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs"
                    >
                      <option value="public">Public Portal</option>
                      <option value="private">Private Admin</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-[#103C2E]">Tags (comma separated)</label>
                  <input
                    type="text"
                    placeholder="e.g. yabo, borehole, gazette"
                    value={editTags}
                    onChange={(e) => setEditTags(e.target.value)}
                    className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-[#103C2E]">Archival Notes</label>
                  <textarea
                    rows={2}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Optional description or context..."
                    className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs"
                  />
                </div>

                <div className="p-3 bg-stone-50 rounded-lg border border-stone-200 space-y-1 font-mono text-[11px] text-stone-600 tabular-nums">
                  <div className="truncate">URL: {inspectItem.url}</div>
                  <div className="truncate">SHA-256: {inspectItem.sha256}</div>
                  <div>Uploaded: {inspectItem.createdAt.slice(0, 16).replace('T', ' ')}</div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="submit"
                    disabled={updatingId === inspectItem.id}
                    className="flex-1 bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-lg font-semibold cursor-pointer"
                  >
                    {updatingId === inspectItem.id ? 'Saving...' : 'Save Changes'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTogglePin(inspectItem)}
                    className="px-3 py-2 bg-stone-100 hover:bg-stone-200 text-[#103C2E] rounded-lg font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {inspectItem.pinned ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    <span>{inspectItem.pinned ? 'Unpin' : 'Pin'}</span>
                  </button>

                  {(onSelectAsset || onSelectFileUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        handleUseAsset(inspectItem);
                        setInspectItem(null);
                      }}
                      className="px-3 py-2 bg-[#C6A15B] text-[#09291F] rounded-lg font-bold cursor-pointer"
                    >
                      Use Asset
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
