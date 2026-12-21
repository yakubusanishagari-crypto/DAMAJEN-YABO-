import React, { useState } from 'react';
import { AlertCircle, Edit, HardDrive, Play, Plus, RefreshCw, Save, Star, Trash2, Upload } from 'lucide-react';
import { GalleryItem } from '../../types';
import { prepareAndUploadImageFile, uploadLargeFileToVault } from '../../utils/apiSync';
import { AdminMediaStorageVault } from './AdminMediaStorageVault';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';
import { PersistentImg } from '../PersistentMedia';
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
  onDeleteMedia: (id: string) => Promise<void>;
  onSetHomepageFeaturedVideo: (id: string) => Promise<void>;
  onResyncAllThumbnails: () => Promise<void>;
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
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [videoUploadPercent, setVideoUploadPercent] = useState(0);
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

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError('');
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const uploaded = await prepareAndUploadImageFile(file, {
        visibility: 'public',
        category: 'admin-gallery',
        useAdminAuth: true
      });
      setNewMedia(prev => ({ ...prev, imageUrl: uploaded.url }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload photograph.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleVideoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError('');
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingVideo(true);
    setVideoUploadPercent(0);
    try {
      const res = await uploadLargeFileToVault(file, {
        visibility: 'public',
        folder: 'Gallery & Videos',
        category: 'admin-gallery-video',
        onProgress: (p) => setVideoUploadPercent(p.percent),
      });
      setNewMedia(prev => ({
        ...prev,
        type: 'video',
        videoUrl: res.file.url,
        title: prev.title.trim() ? prev.title : (res.file.originalName.replace(/\.[^.]+$/, '')),
      }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload video file to vault.');
    } finally {
      setUploadingVideo(false);
    }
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
    setUploadError('');

    const cleanTitle = newMedia.title.trim() || detectedYtTitle || 'Constituency Media Record';
    const cleanDescription = newMedia.description.trim() || cleanTitle;

    if (editingMedia) {
      setSaving(true);
      const ok = await onUpdateMedia({
        ...editingMedia,
        ...newMedia,
        title: cleanTitle,
        description: cleanDescription,
        videoUrl: newMedia.type === 'video' ? newMedia.videoUrl.trim() : undefined
      });
      setSaving(false);
      if (ok) resetForm();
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
    setSaving(false);
    if (ok) resetForm();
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
            onClick={() => void onResyncAllThumbnails()}
            className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase"
            title="Resync YouTube Thumbnails"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#C6A15B]" />
            <span>RESYNC THUMBNAILS</span>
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

          {uploadError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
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
              disabled={saving}
              className="px-6 py-2.5 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow flex items-center gap-2"
            >
              <Save className="w-4 h-4 text-[#C6A15B]" />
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
                              : 'https://images.unsplash.com/photo-1541872703-74c5e44368f9?auto=format&fit=crop&q=80&w=200'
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
                            onClick={() => void onSetHomepageFeaturedVideo(item.id)}
                            className="px-3 py-1.5 bg-amber-50 hover:bg-[#D4AF37] text-amber-900 hover:text-[#09291F] rounded-xl text-xs font-bold border border-amber-300 transition-all shadow-xs cursor-pointer uppercase"
                          >
                            Set as Homepage Video
                          </button>
                        )
                      ) : (
                        <span className="text-stone-400 text-xs">—</span>
                      )}
                    </td>
                    <td className="p-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => handleEditMedia(item)}
                        className="inline-flex items-center gap-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white px-2.5 py-1.5 rounded-xl border border-emerald-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Edit Media"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        onClick={() => void onDeleteMedia(item.id)}
                        className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white px-2.5 py-1.5 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Delete Media"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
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
    </div>
  );
};
