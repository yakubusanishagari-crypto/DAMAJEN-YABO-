import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Edit, HardDrive, Loader2, Play, Plus, Save, Search, Trash2, Upload, X } from 'lucide-react';
import { NewsArticle } from '../../types';
import { prepareAndUploadImageFile } from '../../utils/apiSync';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';
import { PersistentImg } from '../PersistentMedia';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  news: NewsArticle[];
  serverError?: string | null;
  onCreateNews: (article: Omit<NewsArticle, 'id'>) => Promise<boolean>;
  onUpdateNews: (article: NewsArticle) => Promise<boolean>;
  onDeleteNews: (id: string) => Promise<boolean>;
}

const DEFAULT_NEWS_IMAGE =
  'https://images.unsplash.com/photo-1541888946425-d0fbb18f764c?auto=format&fit=crop&q=80&w=1000';

function validateNewsInputs(fields: {
  title?: string;
  excerpt?: string;
  author?: string;
  content?: string;
}): string | null {
  if ((fields.title || '').trim().length < 2) {
    return 'Article Headline is required and must be at least 2 characters.';
  }
  if ((fields.excerpt || '').trim().length < 2) {
    return 'Short Excerpt / Kicker is required and must be at least 2 characters.';
  }
  if ((fields.author || '').trim().length < 2) {
    return 'Author / Office is required and must be at least 2 characters.';
  }
  if ((fields.content || '').trim().length < 1) {
    return 'Full Article Content is required.';
  }
  return null;
}

export const AdminNewsTab: React.FC<Props> = ({
  news,
  serverError,
  onCreateNews,
  onUpdateNews,
  onDeleteNews
}) => {
  const [showAddNews, setShowAddNews] = useState(false);
  const [newsSearch, setNewsSearch] = useState('');
  const [newsCategoryFilter, setNewsCategoryFilter] = useState('ALL');
  const [newsHomepageFilter, setNewsHomepageFilter] = useState('ALL');
  const [editingNews, setEditingNews] = useState<NewsArticle | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NewsArticle | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    fileName: string;
    loaded: number;
    total: number;
    percent: number;
    stage: string;
  } | null>(null);
  const [lastFailedPhoto, setLastFailedPhoto] = useState<{ file: File; isEdit: boolean } | null>(null);
  const uploadControllerRef = React.useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [vaultOpenFor, setVaultOpenFor] = useState<'create' | 'edit' | null>(null);

  const [newNews, setNewNews] = useState({
    title: '',
    category: 'Constituency News' as NewsArticle['category'],
    author: 'Office of the Media Assistant',
    excerpt: '',
    content: '',
    imageUrl: DEFAULT_NEWS_IMAGE,
    videoUrl: '',
    showOnHomepage: true,
    tagsString: 'Yabo, Shagari, Green Chamber'
  });

  const runNewsImageUpload = async (file: File, isEdit = false) => {
    setUploadError('');
    setLastFailedPhoto(null);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingPhoto(true);
    setUploadProgress({
      fileName: file.name,
      loaded: 0,
      total: file.size,
      percent: 0,
      stage: 'preparing'
    });
    try {
      const uploaded = await prepareAndUploadImageFile(file, {
        visibility: 'public',
        category: 'admin-news',
        useAdminAuth: true,
        signal: controller.signal,
        onProgress: (p) => {
          setUploadProgress({
            fileName: file.name,
            loaded: p.loaded,
            total: p.total,
            percent: p.percentage,
            stage: p.stage || 'uploading'
          });
        }
      });
      if (isEdit) {
        setEditingNews(prev => (prev ? { ...prev, imageUrl: uploaded.url } : null));
      } else {
        setNewNews(prev => ({ ...prev, imageUrl: uploaded.url }));
      }
      setUploadProgress(null);
    } catch (err) {
      setLastFailedPhoto({ file, isEdit });
      setUploadError(
        controller.signal.aborted
          ? 'News image upload cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to upload featured news image.'
      );
      setUploadProgress(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingPhoto(false);
    }
  };

  const handleNewsImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, isEdit = false) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runNewsImageUpload(file, isEdit);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    setBanner(null);
    const validationError = validateNewsInputs(newNews);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSaving(true);
    try {
      let finalImageUrl = newNews.imageUrl.trim();
      const cleanVideoUrl = newNews.videoUrl.trim();
      if (cleanVideoUrl && (!finalImageUrl || finalImageUrl === DEFAULT_NEWS_IMAGE)) {
        const match = cleanVideoUrl.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/))([\w-]{11})/);
        if (match) {
          finalImageUrl = `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg`;
        }
      }
      if (!finalImageUrl) {
        finalImageUrl = '/official_logo.png';
      }

      const cleanTitle = newNews.title.trim();
      const ok = await onCreateNews({
        title: cleanTitle,
        category: newNews.category,
        date: new Date().toISOString().split('T')[0],
        author: newNews.author.trim(),
        excerpt: newNews.excerpt.trim(),
        content: newNews.content.trim(),
        imageUrl: finalImageUrl,
        videoUrl: cleanVideoUrl || undefined,
        showOnHomepage: newNews.showOnHomepage,
        isFeatured: false,
        tags: newNews.tagsString.split(',').map(t => t.trim()).filter(Boolean)
      });

      if (ok) {
        setFormError('');
        setShowAddNews(false);
        setBanner({ type: 'success', text: `Article "${cleanTitle}" published successfully.` });
        setNewNews({
          title: '',
          category: 'Constituency News',
          author: 'Office of the Media Assistant',
          excerpt: '',
          content: '',
          imageUrl: DEFAULT_NEWS_IMAGE,
          videoUrl: '',
          showOnHomepage: true,
          tagsString: 'Yabo, Shagari'
        });
      } else {
        setFormError(serverError || 'Unable to publish article. Please try again.');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error while publishing article.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNews || saving) return;
    setFormError('');
    setBanner(null);
    const cleanAuthor = (editingNews.author || '').trim() || 'Office of the Media Assistant';
    const validationError = validateNewsInputs({
      ...editingNews,
      author: cleanAuthor,
    });
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSaving(true);
    try {
      let finalImageUrl = (editingNews.imageUrl || '').trim();
      const cleanVideoUrl = (editingNews.videoUrl || '').trim();
      if (cleanVideoUrl && (!finalImageUrl || finalImageUrl === DEFAULT_NEWS_IMAGE)) {
        const match = cleanVideoUrl.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/))([\w-]{11})/);
        if (match) {
          finalImageUrl = `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg`;
        }
      }
      if (!finalImageUrl) {
        finalImageUrl = '/official_logo.png';
      }

      const cleanTitle = editingNews.title.trim();
      const ok = await onUpdateNews({
        ...editingNews,
        title: cleanTitle,
        author: cleanAuthor,
        excerpt: editingNews.excerpt.trim(),
        content: editingNews.content.trim(),
        date: (editingNews.date || '').trim() || new Date().toISOString().split('T')[0],
        imageUrl: finalImageUrl,
        videoUrl: cleanVideoUrl || undefined,
        tags: Array.isArray(editingNews.tags)
          ? editingNews.tags.map(t => (typeof t === 'string' ? t.trim() : '')).filter(Boolean)
          : [],
      });
      if (ok) {
        setFormError('');
        setEditingNews(null);
        setBanner({ type: 'success', text: `Article "${cleanTitle}" updated successfully.` });
      } else {
        setFormError(serverError || 'Unable to save article changes. Please try again.');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error while updating article.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRow = (article: NewsArticle) => {
    if (deletingId) return;
    setDeleteError(null);
    setDeleteTarget(article);
  };

  const confirmDeleteNews = async () => {
    const article = deleteTarget;
    if (!article || deletingId) return;
    setDeleteError(null);
    setBanner(null);
    setDeletingId(article.id);
    try {
      const ok = await onDeleteNews(article.id);
      if (ok) {
        if (editingNews?.id === article.id) setEditingNews(null);
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Article "${article.title}" deleted.` });
      } else {
        setDeleteError(serverError || `Failed to delete "${article.title}". Please try again.`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : `Failed to delete "${article.title}".`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            4. NEWS &amp; PRESS RELEASES ({news.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Official press statements, parliamentary reports, photo dispatches, and YouTube broadcasts across the constituency.
          </p>
        </div>
        <button
          onClick={() => {
            setFormError('');
            setEditingNews(null);
            setShowAddNews(!showAddNews);
          }}
          className="bg-[#103C2E] hover:bg-[#09291F] text-white px-6 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 shadow cursor-pointer transition uppercase shrink-0"
        >
          <Plus className="w-4 h-4 text-[#C6A15B]" />
          <span>{showAddNews ? 'CLOSE FORM' : 'PUBLISH NEW ARTICLE'}</span>
        </button>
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

      {/* Quick Summary Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm">
          <span className="text-[10px] font-bold text-stone-400 uppercase block">Total Articles</span>
          <strong className="text-2xl font-black text-[#103C2E]">{news.length}</strong>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm">
          <span className="text-[10px] font-bold text-stone-400 uppercase block">Featured on Home</span>
          <strong className="text-2xl font-black text-emerald-700">
            {news.filter(n => n.showOnHomepage !== false).length}
          </strong>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm">
          <span className="text-[10px] font-bold text-stone-400 uppercase block">Press Releases</span>
          <strong className="text-2xl font-black text-[#103C2E]">
            {news.filter(n => n.category === 'Press Release').length}
          </strong>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm">
          <span className="text-[10px] font-bold text-stone-400 uppercase block">Video Dispatches</span>
          <strong className="text-2xl font-black text-[#C6A15B]">
            {news.filter(n => !!n.videoUrl).length}
          </strong>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
        <div className="sm:col-span-6 relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search by headline, author, keyword, or tag..."
            value={newsSearch}
            onChange={(e) => setNewsSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          />
        </div>

        <div className="sm:col-span-3">
          <select
            value={newsCategoryFilter}
            onChange={(e) => setNewsCategoryFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          >
            <option value="ALL">All Categories</option>
            <option value="Constituency News">Constituency News</option>
            <option value="Press Release">Press Release</option>
            <option value="Legislative Update">Legislative Update</option>
            <option value="Speech">Speech</option>
            <option value="Event">Event</option>
          </select>
        </div>

        <div className="sm:col-span-3">
          <select
            value={newsHomepageFilter}
            onChange={(e) => setNewsHomepageFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          >
            <option value="ALL">All Visibility</option>
            <option value="HOMEPAGE">Shown on Homepage</option>
            <option value="ARCHIVE">Archive Only</option>
          </select>
        </div>
      </div>

      {/* Publish New Article Form */}
      {showAddNews && (
        <form onSubmit={handleCreateSubmit} className="bg-white p-6 sm:p-8 rounded-3xl shadow-lg border border-stone-200 space-y-5">
          <div className="flex justify-between items-center border-b border-stone-100 pb-3">
            <h4 className="font-['Manrope'] font-bold text-[#103C2E] text-base uppercase">
              PUBLISH NEWS / PRESS RELEASE DISPATCH
            </h4>
            <span className="text-xs text-stone-500">Live preview &amp; immediate database synchronization</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Article Headline *</label>
              <input
                type="text"
                required
                placeholder="e.g. Hon. Umar Yusuf Inspects Solar Water Works Across Yabo/Shagari"
                value={newNews.title}
                onChange={(e) => setNewNews({ ...newNews, title: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-semibold text-[#103C2E]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">News Category *</label>
              <select
                value={newNews.category}
                onChange={(e) => setNewNews({ ...newNews, category: e.target.value as NewsArticle['category'] })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-medium"
              >
                <option value="Constituency News">Constituency News</option>
                <option value="Press Release">Press Release</option>
                <option value="Legislative Update">Legislative Update</option>
                <option value="Speech">Speech</option>
                <option value="Event">Event</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Author / Office *</label>
              <input
                type="text"
                required
                value={newNews.author}
                onChange={(e) => setNewNews({ ...newNews, author: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Short Excerpt / Kicker *</label>
              <input
                type="text"
                required
                placeholder="Concise 1-2 sentence overview for cards and meta descriptions"
                value={newNews.excerpt}
                onChange={(e) => setNewNews({ ...newNews, excerpt: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-[#103C2E] uppercase">Full Article Content *</label>
            <textarea
              rows={6}
              required
              placeholder="Write complete article text, official remarks, quote citations, and details..."
              value={newNews.content}
              onChange={(e) => setNewNews({ ...newNews, content: e.target.value })}
              className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm leading-relaxed"
            ></textarea>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-stone-50 p-5 rounded-2xl border border-stone-200">
            <div className="space-y-2">
              <label className="text-xs font-bold text-[#103C2E] block uppercase">
                Article Featured Image
              </label>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow transition">
                  <Upload className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>{uploadingPhoto ? 'Uploading...' : 'Upload File'}</span>
                  <input type="file" accept="image/*" disabled={uploadingPhoto} onChange={(e) => void handleNewsImageUpload(e, false)} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={() => setVaultOpenFor('create')}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>Choose from Vault</span>
                </button>
                <span className="text-[11px] text-stone-500">JPG, PNG, WEBP or Vault Video</span>
              </div>
              {uploadProgress && (
                <div className="bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#103C2E] truncate">
                      {uploadProgress.fileName} ({uploadProgress.stage})
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-emerald-900">
                        {Math.round(uploadProgress.loaded / 1024)} / {Math.max(1, Math.round(uploadProgress.total / 1024))} KB · {uploadProgress.percent}%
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
                    <div className="h-full bg-[#103C2E] rounded-full transition-all" style={{ width: `${uploadProgress.percent}%` }} />
                  </div>
                </div>
              )}
              {uploadError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2 rounded-xl text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{uploadError}</span>
                  </div>
                  {lastFailedPhoto && (
                    <button
                      type="button"
                      onClick={() => void runNewsImageUpload(lastFailedPhoto.file, lastFailedPhoto.isEdit)}
                      className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
              <input
                type="text"
                placeholder="/api/files/... or external image URL"
                value={newNews.imageUrl}
                onChange={(e) => setNewNews({ ...newNews, imageUrl: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-mono"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-[#103C2E] block uppercase">
                Optional Embedded YouTube Video URL
              </label>
              <input
                type="text"
                placeholder="https://www.youtube.com/watch?v=... or youtu.be/..."
                value={newNews.videoUrl}
                onChange={(e) => setNewNews({ ...newNews, videoUrl: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-200 rounded-xl text-xs sm:text-sm"
              />
              <p className="text-[11px] text-stone-500">
                When provided, article will automatically include the video player and authentic thumbnail.
              </p>
            </div>
          </div>

          {(formError || serverError) && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{formError || serverError}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pt-2">
            <label className="flex items-center gap-2 text-xs font-bold text-[#103C2E] cursor-pointer">
              <input
                type="checkbox"
                checked={newNews.showOnHomepage}
                onChange={(e) => setNewNews({ ...newNews, showOnHomepage: e.target.checked })}
                className="w-4 h-4 rounded text-[#103C2E] focus:ring-[#103C2E]"
              />
              <span>Feature on Homepage Latest News Section</span>
            </label>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setFormError('');
                  setShowAddNews(false);
                }}
                className="px-5 py-2.5 bg-stone-100 hover:bg-stone-200 rounded-xl text-xs font-bold uppercase cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploadingPhoto}
                className="px-6 py-2.5 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow flex items-center gap-2 transition"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#C6A15B]" />
                ) : (
                  <Save className="w-4 h-4 text-[#C6A15B]" />
                )}
                <span>{saving ? 'Publishing...' : 'Publish Article'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Edit News Modal / Form */}
      {editingNews && (
        <form onSubmit={handleUpdateSubmit} className="bg-emerald-50/70 p-6 sm:p-8 rounded-3xl shadow-lg border-2 border-[#103C2E] space-y-4">
          <div className="flex justify-between items-center border-b border-emerald-200 pb-3">
            <h4 className="font-['Manrope'] font-bold text-[#103C2E] text-base uppercase">
              EDIT NEWS ARTICLE: {editingNews.title}
            </h4>
            <button
              type="button"
              onClick={() => {
                setFormError('');
                setEditingNews(null);
              }}
              className="text-stone-400 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Headline *</label>
              <input
                type="text"
                required
                value={editingNews.title}
                onChange={(e) => setEditingNews({ ...editingNews, title: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm font-semibold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Category *</label>
              <select
                value={editingNews.category}
                onChange={(e) => setEditingNews({ ...editingNews, category: e.target.value as NewsArticle['category'] })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              >
                <option value="Constituency News">Constituency News</option>
                <option value="Press Release">Press Release</option>
                <option value="Legislative Update">Legislative Update</option>
                <option value="Speech">Speech</option>
                <option value="Event">Event</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Author / Office *</label>
              <input
                type="text"
                required
                value={editingNews.author || ''}
                onChange={(e) => setEditingNews({ ...editingNews, author: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Excerpt *</label>
              <input
                type="text"
                required
                value={editingNews.excerpt}
                onChange={(e) => setEditingNews({ ...editingNews, excerpt: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-[#103C2E] uppercase">Full Content *</label>
            <textarea
              rows={5}
              required
              value={editingNews.content}
              onChange={(e) => setEditingNews({ ...editingNews, content: e.target.value })}
              className="w-full px-4 py-3 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
            ></textarea>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white p-4 rounded-2xl border border-stone-300">
            <div className="space-y-2.5">
              <label className="text-xs font-bold text-[#103C2E] block uppercase">Update Featured Image</label>
              <div className="flex flex-wrap items-center gap-3">
                <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow transition">
                  <Upload className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>{uploadingPhoto ? 'Uploading...' : 'Upload New Image'}</span>
                  <input type="file" accept="image/*" disabled={uploadingPhoto} onChange={(e) => void handleNewsImageUpload(e, true)} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={() => setVaultOpenFor('edit')}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>Choose from Vault</span>
                </button>
                {editingNews.imageUrl && (
                  <PersistentImg
                    src={editingNews.imageUrl}
                    alt={editingNews.title}
                    fallbackSrc={DEFAULT_NEWS_IMAGE}
                    className="w-16 h-11 rounded-lg object-cover border border-stone-300"
                  />
                )}
              </div>
              {uploadProgress && (
                <div className="bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#103C2E] truncate">
                      {uploadProgress.fileName} ({uploadProgress.stage})
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-emerald-900">
                        {Math.round(uploadProgress.loaded / 1024)} / {Math.max(1, Math.round(uploadProgress.total / 1024))} KB · {uploadProgress.percent}%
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
                    <div className="h-full bg-[#103C2E] rounded-full transition-all" style={{ width: `${uploadProgress.percent}%` }} />
                  </div>
                </div>
              )}
              {uploadError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2 rounded-xl text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{uploadError}</span>
                  </div>
                  {lastFailedPhoto && (
                    <button
                      type="button"
                      onClick={() => void runNewsImageUpload(lastFailedPhoto.file, lastFailedPhoto.isEdit)}
                      className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
              <input
                type="text"
                placeholder="/api/files/... or external image URL"
                value={editingNews.imageUrl || ''}
                onChange={(e) => setEditingNews({ ...editingNews, imageUrl: e.target.value })}
                className="w-full px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl text-xs font-mono"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-[#103C2E] block uppercase">
                Optional Embedded YouTube Video URL
              </label>
              <input
                type="text"
                placeholder="https://www.youtube.com/watch?v=... or youtu.be/..."
                value={editingNews.videoUrl || ''}
                onChange={(e) => setEditingNews({ ...editingNews, videoUrl: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-300 rounded-xl text-xs sm:text-sm"
              />
              <label className="flex items-center gap-2 text-xs font-bold text-[#103C2E] cursor-pointer pt-2">
                <input
                  type="checkbox"
                  checked={editingNews.showOnHomepage !== false}
                  onChange={(e) => setEditingNews({ ...editingNews, showOnHomepage: e.target.checked })}
                  className="w-4 h-4 rounded text-[#103C2E] focus:ring-[#103C2E]"
                />
                <span>Feature on Homepage Latest News Section</span>
              </label>
            </div>
          </div>

          {(formError || serverError) && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{formError || serverError}</span>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setFormError('');
                setEditingNews(null);
              }}
              className="px-5 py-2.5 bg-stone-200 hover:bg-stone-300 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPhoto}
              className="px-6 py-2.5 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow inline-flex items-center gap-2 transition"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      )}

      {/* News Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold w-20">Media</th>
                <th className="p-4 uppercase text-[11px] font-bold">Headline &amp; Excerpt</th>
                <th className="p-4 uppercase text-[11px] font-bold">Category</th>
                <th className="p-4 uppercase text-[11px] font-bold">Author</th>
                <th className="p-4 uppercase text-[11px] font-bold">Date</th>
                <th className="p-4 uppercase text-[11px] font-bold text-center">Home Status</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {news
                .filter(n => {
                  const matchesSearch =
                    !newsSearch ||
                    n.title.toLowerCase().includes(newsSearch.toLowerCase()) ||
                    n.author.toLowerCase().includes(newsSearch.toLowerCase()) ||
                    n.excerpt.toLowerCase().includes(newsSearch.toLowerCase());
                  const matchesCat = newsCategoryFilter === 'ALL' || n.category === newsCategoryFilter;
                  const matchesHome =
                    newsHomepageFilter === 'ALL' ||
                    (newsHomepageFilter === 'HOMEPAGE' && n.showOnHomepage !== false) ||
                    (newsHomepageFilter === 'ARCHIVE' && n.showOnHomepage === false);
                  return matchesSearch && matchesCat && matchesHome;
                })
                .map(n => (
                  <tr key={n.id} className="hover:bg-stone-50 transition">
                    <td className="p-3">
                      <div className="w-16 h-12 rounded-lg overflow-hidden bg-stone-900 relative border border-stone-200">
                        <PersistentImg
                          src={n.imageUrl}
                          alt={n.title}
                          fallbackSrc={DEFAULT_NEWS_IMAGE}
                          className="w-full h-full object-cover"
                        />
                        {n.videoUrl && (
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            <Play className="w-3.5 h-3.5 text-[#D4AF37] fill-current" />
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="p-4">
                      <strong className="font-bold text-[#103C2E] block text-sm line-clamp-1">{n.title}</strong>
                      <p className="text-[11px] text-stone-500 line-clamp-1 mt-0.5">{n.excerpt}</p>
                    </td>
                    <td className="p-4">
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {n.category}
                      </span>
                    </td>
                    <td className="p-4 text-stone-600 font-medium">{n.author}</td>
                    <td className="p-4 text-stone-500 font-mono text-xs">{n.date}</td>
                    <td className="p-4 text-center">
                      {n.showOnHomepage !== false ? (
                        <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-bold">
                          Homepage
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-stone-100 text-stone-500 rounded-full text-[10px]">
                          Archive
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-right space-x-2 shrink-0 whitespace-nowrap">
                      <button
                        onClick={() => {
                          setFormError('');
                          setShowAddNews(false);
                          setEditingNews(n);
                        }}
                        className="inline-flex items-center gap-1 bg-emerald-50 hover:bg-[#103C2E] text-[#103C2E] hover:text-white px-3 py-1.5 rounded-xl border border-emerald-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Edit Article"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>EDIT</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(deletingId)}
                        onClick={() => handleDeleteRow(n)}
                        className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-700 text-rose-700 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-3 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Delete Article"
                      >
                        {deletingId === n.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>{deletingId === n.id ? 'DELETING...' : 'DELETE'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      <VaultAssetPickerModal
        isOpen={vaultOpenFor !== null}
        title="Select News Image or Video Broadcast from Storage Vault"
        allowedKinds={['image', 'video']}
        defaultFolder="News & Press"
        onClose={() => setVaultOpenFor(null)}
        onSelectAsset={(asset) => {
          const isVid = asset.assetKind === 'video' || asset.mimeType.startsWith('video/');
          if (vaultOpenFor === 'edit') {
            setEditingNews(prev => {
              if (!prev) return null;
              return isVid
                ? { ...prev, videoUrl: asset.url }
                : { ...prev, imageUrl: asset.url };
            });
          } else {
            setNewNews(prev =>
              isVid
                ? { ...prev, videoUrl: asset.url }
                : { ...prev, imageUrl: asset.url }
            );
          }
          setVaultOpenFor(null);
        }}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete News Article"
        itemName={deleteTarget?.title}
        description="This permanently removes this article from Supabase and the public portal, along with any unshared attached media."
        confirmLabel="Delete Article"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        error={deleteError}
        onCancel={() => {
          if (!deletingId) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteNews()}
      />
    </div>
  );
};
