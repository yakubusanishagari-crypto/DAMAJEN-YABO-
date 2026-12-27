import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Edit, HardDrive, Loader2, Play, Plus, RefreshCw, Save, Star, Trash2, Upload, X } from 'lucide-react';
import { GalleryItem } from '../../types';
import {
  prepareAndUploadImageFile,
  uploadLargeFileToVault,
  retryDirectCloudAssetRegistration,
  SupabaseMetadataSyncError,
  type PreservedStageAUpload,
} from '../../utils/apiSync';
import { AdminMediaStorageVault } from './AdminMediaStorageVault';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';
import { PersistentImg } from '../PersistentMedia';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import {
  extractYouTubeId,
  fetchYouTubeMetadata,
  isDirectVideoUrl,
  resolveMediaThumbnail,
  YOUTUBE_PLACEHOLDER_THUMBNAIL
} from '../../utils/youtube';

interface Props {
  gallery: GalleryItem[];
  onCreateMedia: (item: Omit<GalleryItem, 'id'>) => Promise<boolean>;
  onUpdateMedia: (item: GalleryItem) => Promise<boolean>;
  onDeleteMedia: (id: string) => Promise<boolean>;
  onSetHomepageFeaturedVideo: (id: string) => Promise<boolean>;
  onResyncAllThumbnails: () => Promise<boolean>;
}

export const AdminGalleryTab: React.FC<Props> = ({
  gallery,
  onCreateMedia,
  onUpdateMedia,
  onDeleteMedia,
  onSetHomepageFeaturedVideo,
  onResyncAllThumbnails
}) => {
  const [showAddMedia, setShowAddMedia] = useState(false);
  const [showStorageVault, setShowStorageVault] = useState(false);
  const [vaultPickerKind, setVaultPickerKind] = useState<'image' | 'video' | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GalleryItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [resyncing, setResyncing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [videoUploadPercent, setVideoUploadPercent] = useState(0);
  const [uploadProgressInfo, setUploadProgressInfo] = useState<{
    kind: 'photo' | 'video';
    fileName: string;
    loaded: number;
    total: number;
    percent: number;
    stage: string;
  } | null>(null);
  const [lastFailedUpload, setLastFailedUpload] = useState<{
    kind: 'photo' | 'video';
    file: File;
    preservedStageA?: PreservedStageAUpload;
  } | null>(null);
  const uploadControllerRef = React.useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [isFetchingYtMeta, setIsFetchingYtMeta] = useState(false);
  const [detectedYtThumb, setDetectedYtThumb] = useState('');
  const [detectedYtTitle, setDetectedYtTitle] = useState('');
  const [editingMedia, setEditingMedia] = useState<GalleryItem | null>(null);

  const [newMedia, setNewMedia] = useState<{
    title: string;
    type: 'photo' | 'video';
    category: GalleryItem['category'];
    imageUrl: string;
    videoUrl: string;
    showOnHomepage: boolean;
    youtubeTitle: string;
    description: string;
  }>({
    title: '',
    type: 'photo',
    category: 'National Assembly',
    imageUrl: '',
    videoUrl: '',
    showOnHomepage: false,
    youtubeTitle: '',
    description: ''
  });

  const handleVideoUrlChange = (url: string) => {
    setNewMedia(prev => ({ ...prev, videoUrl: url }));
    const id = extractYouTubeId(url);
    if (id) {
      const thumb = `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
      setDetectedYtThumb(thumb);
      setIsFetchingYtMeta(true);
      fetchYouTubeMetadata(url)
        .then(meta => {
          setIsFetchingYtMeta(false);
          if (meta && meta.title) {
            setDetectedYtTitle(meta.title);
            setNewMedia(prev => ({
              ...prev,
              youtubeTitle: meta.title,
              title: prev.title.trim() ? prev.title : meta.title
            }));
          }
        })
        .catch(() => setIsFetchingYtMeta(false));
    } else {
      setDetectedYtThumb('');
      setDetectedYtTitle('');
    }
  };

  const runPhotoUpload = async (file: File) => {
    setUploadError('');
    setLastFailedUpload(null);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingPhoto(true);
    setUploadProgressInfo({
      kind: 'photo',
      fileName: file.name,
      loaded: 0,
      total: file.size,
      percent: 0,
      stage: 'preparing'
    });
    try {
      const uploaded = await prepareAndUploadImageFile(file, {
        visibility: 'public',
        category: 'admin-gallery',
        useAdminAuth: true,
        signal: controller.signal,
        onProgress: (p) => {
          setUploadProgressInfo({
            kind: 'photo',
            fileName: file.name,
            loaded: p.loaded,
            total: p.total,
            percent: p.percentage,
            stage: p.stage || 'uploading'
          });
        }
      });
      setNewMedia(prev => ({ ...prev, imageUrl: uploaded.url }));
      setUploadProgressInfo(null);
    } catch (err) {
      const preservedStageA = err instanceof SupabaseMetadataSyncError ? err.stageA : undefined;
      setLastFailedUpload({ kind: 'photo', file, preservedStageA });
      setUploadError(
        controller.signal.aborted
          ? 'Photograph upload cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to upload photograph.'
      );
      setUploadProgressInfo(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingPhoto(false);
    }
  };

  const retryMetadataSync = async (preservedStageA: PreservedStageAUpload, file: File) => {
    setUploadError('');
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingPhoto(true);
    setUploadProgressInfo({
      kind: 'photo',
      fileName: file.name,
      loaded: file.size,
      total: file.size,
      percent: 95,
      stage: 'registering'
    });
    try {
      const registered = await retryDirectCloudAssetRegistration(preservedStageA, controller.signal);
      setNewMedia(prev => ({ ...prev, imageUrl: registered.url }));
      setLastFailedUpload(null);
      setUploadProgressInfo(null);
    } catch (err) {
      const nextStageA = err instanceof SupabaseMetadataSyncError ? err.stageA : preservedStageA;
      setLastFailedUpload({ kind: 'photo', file, preservedStageA: nextStageA });
      setUploadError(
        controller.signal.aborted
          ? 'Metadata sync cancelled.'
          : err instanceof Error
          ? err.message
          : 'Failed to save cloud asset metadata.'
      );
      setUploadProgressInfo(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingPhoto(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runPhotoUpload(file);
  };

  const runVideoUpload = async (file: File) => {
    setUploadError('');
    setLastFailedUpload(null);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingVideo(true);
    setVideoUploadPercent(0);
    setUploadProgressInfo({
      kind: 'video',
      fileName: file.name,
      loaded: 0,
      total: file.size,
      percent: 0,
      stage: 'preparing'
    });
    try {
      const res = await uploadLargeFileToVault(file, {
        visibility: 'public',
        folder: 'Gallery & Videos',
        category: 'admin-gallery-video',
        signal: controller.signal,
        onProgress: (p) => {
          setVideoUploadPercent(p.percent);
          setUploadProgressInfo({
            kind: 'video',
            fileName: file.name,
            loaded: p.uploadedBytes,
            total: p.totalBytes || file.size,
            percent: p.percent,
            stage: p.stage || 'uploading'
          });
        }
      });
      setNewMedia(prev => ({
        ...prev,
        type: 'video',
        videoUrl: res.file.url,
        title: prev.title.trim() ? prev.title : (res.file.originalName.replace(/\.[^.]+$/, ''))
      }));
      setUploadProgressInfo(null);
    } catch (err) {
      setLastFailedUpload({ kind: 'video', file });
      setUploadError(
        controller.signal.aborted
          ? 'Video upload cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to upload video file to vault.'
      );
      setUploadProgressInfo(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingVideo(false);
    }
  };

  const handleVideoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runVideoUpload(file);
  };

  const resetForm = () => {
    setShowAddMedia(false);
    setEditingMedia(null);
    setNewMedia({
      title: '',
      type: 'photo',
      category: 'National Assembly',
      imageUrl: '',
      videoUrl: '',
      showOnHomepage: false,
      youtubeTitle: '',
      description: ''
    });
    setDetectedYtThumb('');
    setDetectedYtTitle('');
    setUploadError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setUploadError('');
    setBanner(null);

    const cleanTitle = newMedia.title.trim() || detectedYtTitle || 'Constituency Media Record';
    const cleanDescription = newMedia.description.trim() || cleanTitle;

    if (editingMedia) {
      setSaving(true);
      try {
        const ok = await onUpdateMedia({
          ...editingMedia,
          ...newMedia,
          title: cleanTitle,
          description: cleanDescription,
          videoUrl: newMedia.type === 'video' ? newMedia.videoUrl.trim() : undefined
        });
        if (ok) {
          resetForm();
          setBanner({ type: 'success', text: `Media record "${cleanTitle}" updated successfully.` });
        } else {
          setUploadError('Unable to update media record. Please try again.');
        }
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Network error updating media record.');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!newMedia.imageUrl && newMedia.type === 'photo') {
      setUploadError('Please select a photograph to upload or provide an image link.');
      return;
    }

    let finalImageUrl = newMedia.imageUrl;
    let finalVideoUrl = newMedia.videoUrl ? newMedia.videoUrl.trim() : undefined;

    if (newMedia.type === 'video') {
      const ytId = extractYouTubeId(newMedia.videoUrl);
      if (ytId) {
        finalImageUrl = `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
        finalVideoUrl = `https://www.youtube.com/watch?v=${ytId}`;
      } else if (isDirectVideoUrl(newMedia.videoUrl)) {
        finalImageUrl = newMedia.imageUrl || YOUTUBE_PLACEHOLDER_THUMBNAIL;
        finalVideoUrl = newMedia.videoUrl.trim();
      } else {
        setUploadError('Please enter a valid YouTube link/ID or select an MP4/WebM video from the Storage Vault.');
        return;
      }
    }

    setSaving(true);
    try {
      const ok = await onCreateMedia({
        title: cleanTitle,
        type: newMedia.type,
        category: newMedia.category,
        imageUrl: finalImageUrl || YOUTUBE_PLACEHOLDER_THUMBNAIL,
        videoUrl: newMedia.type === 'video' ? finalVideoUrl : undefined,
        showOnHomepage: newMedia.type === 'video' ? newMedia.showOnHomepage : false,
        youtubeTitle: newMedia.youtubeTitle || detectedYtTitle || undefined,
        date: new Date().toISOString().split('T')[0],
        description: cleanDescription
      });
      if (ok) {
        resetForm();
        setBanner({ type: 'success', text: `Media record "${cleanTitle}" saved successfully.` });
      } else {
        setUploadError('Unable to save media record. Please try again.');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Network error saving media record.');
    } finally {
      setSaving(false);
    }
  };

  const handleResync = async () => {
    if (resyncing) return;
    setBanner(null);
    setResyncing(true);
    try {
      const ok = await onResyncAllThumbnails();
      if (ok) {
        setBanner({ type: 'success', text: 'YouTube thumbnails synchronized with server.' });
      } else {
        setBanner({ type: 'error', text: 'Failed to resync thumbnails. Please try again.' });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to resync thumbnails.' });
    } finally {
      setResyncing(false);
    }
  };

  const handleRowAction = async (
    key: string,
    fn: () => Promise<boolean>,
    successText: string,
    failText: string
  ) => {
    if (busyKey) return;
    setBanner(null);
    setBusyKey(key);
    try {
      const ok = await fn();
      if (ok) {
        setBanner({ type: 'success', text: successText });
      } else {
        setBanner({ type: 'error', text: failText });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : failText });
    } finally {
      setBusyKey(null);
    }
  };

  const confirmDeleteMedia = async () => {
    const item = deleteTarget;
    if (!item || busyKey) return;
    setDeleteError(null);
    setBanner(null);
    setBusyKey(`del:${item.id}`);
    try {
      const ok = await onDeleteMedia(item.id);
      if (ok) {
        if (editingMedia?.id === item.id) resetForm();
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Media record "${item.title}" deleted.` });
      } else {
        setDeleteError(`Failed to delete "${item.title}". Please try again.`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : `Failed to delete "${item.title}".`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleEditMedia = (item: GalleryItem) => {
    setEditingMedia(item);
    setNewMedia({
      title: item.title,
      type: item.type === 'video' || !!item.videoUrl ? 'video' : 'photo',
      category: item.category,
      imageUrl: item.imageUrl || '',
      videoUrl: item.videoUrl || '',
      showOnHomepage: item.showOnHomepage || false,
      youtubeTitle: item.youtubeTitle || '',
      description: item.description || ''
    });
    setShowAddMedia(true);
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            9. PHOTOS &amp; VIDEOS GALLERY ({gallery.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Upload official constituency photographs or embed YouTube video broadcasts with authentic metadata and thumbnail previews.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowStorageVault(!showStorageVault)}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase transition ${
              showStorageVault
                ? 'bg-[#C6A15B] text-[#09291F]'
                : 'bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>{showStorageVault ? 'HIDE STORAGE VAULT' : 'MEDIA STORAGE VAULT'}</span>
          </button>
          <button
            type="button"
            disabled={resyncing}
            onClick={() => void handleResync()}
            className="bg-white hover:bg-stone-100 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase transition"
            title="Resync YouTube Thumbnails"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${resyncing ? 'animate-spin' : ''}`} />
            <span>{resyncing ? 'RESYNCING...' : 'RESYNC THUMBNAILS'}</span>
          </button>
          <button
            onClick={() => {
              if (showAddMedia) {
                resetForm();
              } else {
                setEditingMedia(null);
                setShowAddMedia(true);
              }
            }}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 shadow cursor-pointer uppercase"
          >
            <Plus className="w-4 h-4 text-[#C6A15B]" />
            <span>{showAddMedia ? 'CLOSE FORM' : 'ADD MEDIA RECORD'}</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="p-1 cursor-pointer hover:opacity-70 transition" aria-label="Dismiss message">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showStorageVault && (
        <AdminMediaStorageVault
          allowedKinds={['image', 'video']}
          defaultFolder="Gallery & Videos"
          onSelectAsset={(asset) => {
            if (asset.assetKind === 'video' || asset.mimeType.startsWith('video/')) {
              setNewMedia(prev => ({
                ...prev,
                type: 'video',
                videoUrl: asset.url,
                title: prev.title || asset.originalName.replace(/\.[^.]+$/, '')
              }));
            } else {
              setNewMedia(prev => ({
                ...prev,
                type: 'photo',
                imageUrl: asset.url,
                title: prev.title || asset.originalName.replace(/\.[^.]+$/, '')
              }));
            }
            setShowAddMedia(true);
            setShowStorageVault(false);
          }}
        />
      )}

      {/* Media Form */}
      {showAddMedia && (
        <form onSubmit={handleSubmit} className="bg-white p-6 sm:p-8 rounded-3xl shadow-md border border-stone-200 space-y-4">
          <div className="flex justify-between items-center border-b border-stone-100 pb-3">
            <h4 className="font-bold text-[#103C2E] text-sm uppercase">
              {editingMedia ? 'EDIT MEDIA RECORD' : 'ADD NEW MEDIA RECORD'}
            </h4>
            <div className="flex bg-stone-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setNewMedia({ ...newMedia, type: 'photo' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                  newMedia.type === 'photo' ? 'bg-[#103C2E] text-white' : 'text-stone-600'
                }`}
              >
                Photograph
              </button>
              <button
                type="button"
                onClick={() => setNewMedia({ ...newMedia, type: 'video' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                  newMedia.type === 'video' ? 'bg-[#103C2E] text-white' : 'text-stone-600'
                }`}
              >
                YouTube Video
              </button>
            </div>
          </div>

          {uploadProgressInfo && (
            <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#103C2E] truncate">
                  {uploadProgressInfo.kind === 'video' ? 'Uploading video' : 'Uploading photograph'}: {uploadProgressInfo.fileName} ({uploadProgressInfo.stage})
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-emerald-900">
                    {(uploadProgressInfo.loaded / (1024 * 1024)).toFixed(2)} / {(Math.max(1, uploadProgressInfo.total) / (1024 * 1024)).toFixed(2)} MB · {uploadProgressInfo.percent}%
                  </span>
                  <button
                    type="button"
                    onClick={() => uploadControllerRef.current?.abort()}
                    className="px-2 py-0.5 bg-rose-100 hover:bg-rose-200 text-rose-800 rounded font-bold text-[11px] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full bg-emerald-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#103C2E] rounded-full transition-all"
                  style={{ width: `${uploadProgressInfo.percent}%` }}
                />
              </div>
            </div>
          )}

          {uploadError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3 rounded-xl text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{uploadError}</span>
              </div>
              {lastFailedUpload && (
                <button
                  type="button"
                  onClick={() =>
                    lastFailedUpload.preservedStageA
                      ? void retryMetadataSync(lastFailedUpload.preservedStageA, lastFailedUpload.file)
                      : lastFailedUpload.kind === 'video'
                      ? void runVideoUpload(lastFailedUpload.file)
                      : void runPhotoUpload(lastFailedUpload.file)
                  }
                  className="px-3 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                >
                  {lastFailedUpload.preservedStageA ? 'Retry Metadata Sync' : 'Retry Upload'}
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Media Caption / Title *</label>
              <input
                type="text"
                required
                placeholder="e.g. Plenary Debate: Federal College of Agricultural Technology Bill"
                value={newMedia.title}
                onChange={(e) => setNewMedia({ ...newMedia, title: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-semibold text-[#103C2E]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Category *</label>
              <select
                value={newMedia.category}
                onChange={(e) => setNewMedia({ ...newMedia, category: e.target.value as GalleryItem['category'] })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
              >
                <option value="National Assembly">National Assembly</option>
                <option value="Projects">Projects</option>
                <option value="Constituency Visits">Constituency Visits</option>
                <option value="Empowerment">Empowerment</option>
                <option value="Town Halls">Town Halls</option>
                <option value="Interviews & Debates">Interviews &amp; Debates</option>
              </select>
            </div>
          </div>

          {newMedia.type === 'photo' ? (
            <div className="space-y-3 bg-stone-50 p-5 rounded-2xl border border-stone-200">
              <label className="text-xs font-bold text-[#103C2E] block uppercase">Direct Image File or Link</label>
              <div className="flex flex-wrap items-center gap-3">
                <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow transition">
                  <Upload className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>{uploadingPhoto ? 'Uploading...' : 'Select Image File'}</span>
                  <input type="file" accept="image/*" disabled={uploadingPhoto} onChange={(e) => void handleFileUpload(e)} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={() => setVaultPickerKind('image')}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>Choose Photo from Vault</span>
                </button>
                <span className="text-[11px] text-stone-500">Supports permanent Vault storage</span>
              </div>
              <input
                type="text"
                placeholder="/api/files/... or external Image URL"
                value={newMedia.imageUrl}
                onChange={(e) => setNewMedia({ ...newMedia, imageUrl: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-mono"
              />
              {newMedia.imageUrl && (
                <div className="flex items-center gap-3 pt-1">
                  <PersistentImg
                    src={newMedia.imageUrl}
                    alt="Uploaded media preview"
                    fallbackSrc="/official_logo.png"
                    className="w-24 h-16 rounded-xl object-cover border border-stone-300 bg-white"
                  />
                  <span className="text-xs font-bold text-emerald-800">
                    Photo ready to save permanently across all devices
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 bg-stone-50 p-5 rounded-2xl border border-stone-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-[#103C2E] block uppercase">
                  YouTube Link/ID or Upload / Pick Video *
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow transition">
                    <Upload className="w-3.5 h-3.5 text-[#C6A15B]" />
                    <span>{uploadingVideo ? `Uploading ${videoUploadPercent}%...` : 'Upload Video (MP4/WebM/MOV)'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                      disabled={uploadingVideo}
                      onChange={(e) => void handleVideoFileUpload(e)}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setVaultPickerKind('video')}
                    className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                    <span>Pick Video from Vault</span>
                  </button>
                </div>
              </div>
              <input
                type="text"
                required
                placeholder="https://www.youtube.com/watch?v=... or /api/files/upl_..."
                value={newMedia.videoUrl}
                onChange={(e) => handleVideoUrlChange(e.target.value)}
                className="w-full px-4 py-2.5 bg-white border border-stone-200 rounded-xl text-xs sm:text-sm"
              />
              {isFetchingYtMeta && (
                <div className="flex items-center gap-2 text-xs text-[#103C2E] bg-emerald-50 p-2 rounded-xl">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />
                  <span>Querying YouTube API for verified title &amp; authentic thumbnail...</span>
                </div>
              )}
              {detectedYtThumb && (
                <div className="flex items-center gap-3 pt-2">
                  <img src={detectedYtThumb} alt="YouTube Thumbnail Preview" className="w-24 h-16 rounded-xl object-cover border" />
                  <div className="text-xs">
                    <span className="font-bold text-emerald-800 block">Authentic YouTube Thumbnail Detected</span>
                    <span className="text-stone-500 text-[11px]">{detectedYtTitle || 'Video Ready'}</span>
                  </div>
                </div>
              )}
              {isDirectVideoUrl(newMedia.videoUrl) && (
                <div className="space-y-1 pt-1">
                  <span className="text-[11px] font-bold text-emerald-800 block">
                    Direct Storage Vault HD Video Linked (Optional Poster Image URL below)
                  </span>
                  <input
                    type="text"
                    placeholder="Optional cover thumbnail /api/files/..."
                    value={newMedia.imageUrl}
                    onChange={(e) => setNewMedia({ ...newMedia, imageUrl: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-mono"
                  />
                </div>
              )}
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-bold text-[#103C2E] uppercase">Description / Event Context</label>
            <textarea
              rows={2}
              placeholder="Brief event summary, location, or broadcast details..."
              value={newMedia.description}
              onChange={(e) => setNewMedia({ ...newMedia, description: e.target.value })}
              className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            ></textarea>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPhoto || uploadingVideo}
              className="px-6 py-2.5 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow flex items-center gap-2 transition"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#C6A15B]" />
              ) : (
                <Save className="w-4 h-4 text-[#C6A15B]" />
              )}
              <span>{saving ? 'Saving...' : editingMedia ? 'UPDATE MEDIA RECORD' : 'SAVE MEDIA RECORD'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Gallery Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold w-24">Thumbnail</th>
                <th className="p-4 uppercase text-[11px] font-bold">Caption &amp; Title</th>
                <th className="p-4 uppercase text-[11px] font-bold">Type</th>
                <th className="p-4 uppercase text-[11px] font-bold">Category</th>
                <th className="p-4 uppercase text-[11px] font-bold">Homepage Video</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {gallery.map(item => {
                const isVid = item.type === 'video' || !!item.videoUrl;
                const thumbUrl = resolveMediaThumbnail(item);
                return (
                  <tr key={item.id} className="hover:bg-stone-50 transition">
                    <td className="p-3">
                      <div className="w-20 h-14 rounded-xl overflow-hidden bg-stone-900 relative border border-stone-300">
                        <PersistentImg
                          src={thumbUrl}
                          alt={item.title}
                          fallbackSrc={
                            isVid
                              ? YOUTUBE_PLACEHOLDER_THUMBNAIL
                              : '/official_logo.png'
                          }
                          className="w-full h-full object-cover"
                        />
                        {isVid && (
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            <Play className="w-4 h-4 text-[#D4AF37] fill-current" />
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="p-4 font-bold text-[#103C2E]">
                      {item.title}
                      {item.youtubeTitle && item.youtubeTitle !== item.title && (
                        <p className="text-[11px] text-[#C6A15B] font-semibold mt-0.5">
                          YT: {item.youtubeTitle}
                        </p>
                      )}
                    </td>
                    <td className="p-4">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                        isVid ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'
                      }`}>
                        {isVid ? 'Video' : 'Photo'}
                      </span>
                    </td>
                    <td className="p-4 text-stone-600">{item.category}</td>
                    <td className="p-4">
                      {isVid ? (
                        item.showOnHomepage ? (
                          <span className="px-2.5 py-1 bg-[#103C2E] text-[#D4AF37] border border-[#C6A15B]/40 rounded-full text-xs font-bold inline-flex items-center gap-1 shadow-sm">
                            <Star className="w-3 h-3 fill-[#D4AF37]" />
                            <span>Featured on Home</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyKey === `feat:${item.id}`}
                            onClick={() =>
                              void handleRowAction(
                                `feat:${item.id}`,
                                () => onSetHomepageFeaturedVideo(item.id),
                                `"${item.title}" set as homepage featured video.`,
                                `Failed to feature "${item.title}" on homepage.`
                              )
                            }
                            className="px-3 py-1.5 bg-amber-50 hover:bg-[#D4AF37] text-amber-900 hover:text-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed rounded-xl text-xs font-bold border border-amber-300 transition-all shadow-xs cursor-pointer uppercase inline-flex items-center gap-1.5"
                          >
                            {busyKey === `feat:${item.id}` && <Loader2 className="w-3 h-3 animate-spin" />}
                            <span>{busyKey === `feat:${item.id}` ? 'Updating...' : 'Set as Homepage Video'}</span>
                          </button>
                        )
                      ) : (
                        <span className="text-stone-400 text-xs">—</span>
                      )}
                    </td>
                    <td className="p-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleEditMedia(item)}
                        className="inline-flex items-center gap-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white px-2.5 py-1.5 rounded-xl border border-emerald-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Edit Media"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(item);
                        }}
                        className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-2.5 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Delete Media"
                      >
                        {busyKey === `del:${item.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>{busyKey === `del:${item.id}` ? 'Deleting...' : 'Delete'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <VaultAssetPickerModal
        isOpen={vaultPickerKind !== null}
        title={
          vaultPickerKind === 'video'
            ? 'Select or Upload HD Video in Storage Vault'
            : 'Select or Upload Photograph in Storage Vault'
        }
        allowedKinds={vaultPickerKind ? [vaultPickerKind] : ['image', 'video']}
        defaultFolder="Gallery & Videos"
        onClose={() => setVaultPickerKind(null)}
        onSelectAsset={(asset) => {
          if (asset.assetKind === 'video' || asset.mimeType.startsWith('video/')) {
            setNewMedia(prev => ({
              ...prev,
              type: 'video',
              videoUrl: asset.url,
              title: prev.title || asset.originalName.replace(/\.[^.]+$/, '')
            }));
          } else {
            setNewMedia(prev => ({
              ...prev,
              type: 'photo',
              imageUrl: asset.url,
              title: prev.title || asset.originalName.replace(/\.[^.]+$/, '')
            }));
          }
          setVaultPickerKind(null);
        }}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Gallery Media Item"
        itemName={deleteTarget?.title}
        description="This permanently removes this media entry from Supabase and cleans up any unshared uploaded asset file."
        confirmLabel="Delete Media Item"
        loading={Boolean(deleteTarget && busyKey === `del:${deleteTarget.id}`)}
        error={deleteError}
        onCancel={() => {
          if (!busyKey) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteMedia()}
      />
    </div>
  );
};
