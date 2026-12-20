import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  FileText,
  HardDrive,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Trash2,
  Upload
} from 'lucide-react';
import {
  StoredUploadRecord,
  deleteAdminStoredUpload,
  fetchAdminStoredUploads,
  inferUploadMimeType,
  prepareAndUploadImageFile,
  uploadValidatedMedia
} from '../../utils/apiSync';
import { ProtectedImage } from '../ProtectedImage';

interface Props {
  onSelectFileUrl?: (url: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AdminMediaStorageVault: React.FC<Props> = ({ onSelectFileUrl }) => {
  const [files, setFiles] = useState<StoredUploadRecord[]>([]);
  const [stats, setStats] = useState<{ count: number; totalBytes: number }>({ count: 0, totalBytes: 0 });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<'ALL' | 'public' | 'private'>('ALL');
  const [uploadVisibility, setUploadVisibility] = useState<'public' | 'private'>('public');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await fetchAdminStoredUploads();
      setFiles(data.files || []);
      setStats(data.stats || { count: 0, totalBytes: 0 });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load stored media library.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const handleDirectUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedList = Array.from(e.target.files || []);
    e.target.value = '';
    if (selectedList.length === 0) return;

    setUploading(true);
    setErrorMsg('');
    setSuccessMsg('');
    let uploadedCount = 0;

    try {
      for (const file of selectedList) {
        const mime = inferUploadMimeType(file);
        if (!mime) {
          throw new Error(`Unsupported file format (${file.name}). Use JPG, PNG, WEBP, or PDF.`);
        }

        if (mime === 'application/pdf') {
          if (file.size > 5 * 1024 * 1024) {
            throw new Error(`PDF "${file.name}" exceeds the 5 MB limit.`);
          }
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
            reader.readAsDataURL(file);
          });
          await uploadValidatedMedia({
            fileName: file.name,
            mimeType: 'application/pdf',
            dataBase64: dataUrl,
            visibility: uploadVisibility,
            category: 'admin-vault',
            useAdminAuth: true
          });
        } else {
          await prepareAndUploadImageFile(file, {
            visibility: uploadVisibility,
            category: 'admin-vault',
            useAdminAuth: true
          });
        }
        uploadedCount += 1;
      }

      await loadFiles();
      setSuccessMsg(
        `${uploadedCount} file${uploadedCount === 1 ? '' : 's'} permanently saved to local server storage.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to upload file(s) to storage.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (item: StoredUploadRecord) => {
    setDeletingId(item.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const updated = await deleteAdminStoredUpload(item.id);
      setFiles(updated.files || []);
      setStats(updated.stats || { count: 0, totalBytes: 0 });
      setSuccessMsg(`Permanently removed "${item.originalName}" from storage.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete file from storage.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopy = (item: StoredUploadRecord) => {
    navigator.clipboard?.writeText(item.url);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filteredFiles = files.filter((f) => {
    const matchesSearch =
      !searchTerm ||
      f.originalName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      f.category.toLowerCase().includes(searchTerm.toLowerCase()) ||
      f.id.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesVis = visibilityFilter === 'ALL' || f.visibility === visibilityFilter;
    return matchesSearch && matchesVis;
  });

  return (
    <div className="bg-white rounded-3xl border border-stone-200 shadow-sm p-5 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-stone-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#103C2E] text-[#D4AF37] flex items-center justify-center shrink-0 shadow-sm">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-['Manrope'] font-extrabold text-base sm:text-lg text-[#103C2E] uppercase">
              Permanent Local Media Storage Vault
            </h4>
            <p className="text-xs text-stone-500 mt-0.5">
              Every uploaded photo &amp; PDF stays saved permanently across all Android &amp; laptop browsers until explicitly deleted.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-1.5 rounded-xl bg-stone-50 border border-stone-200 text-xs font-bold text-[#103C2E] tabular-nums">
            {stats.count} Files · {formatBytes(stats.totalBytes)}
          </div>
          <select
            value={uploadVisibility}
            onChange={(e) => setUploadVisibility(e.target.value as 'public' | 'private')}
            className="px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-bold text-[#103C2E]"
            title="Visibility for newly uploaded files"
          >
            <option value="public">Public Portal Access</option>
            <option value="private">Private Admin Only</option>
          </select>
          <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow transition uppercase">
            <Upload className="w-4 h-4 text-[#C6A15B]" />
            <span>{uploading ? 'Uploading...' : 'Upload Files'}</span>
            <input
              type="file"
              accept="image/*,.pdf,application/pdf"
              multiple
              disabled={uploading}
              onChange={(e) => void handleDirectUpload(e)}
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={() => void loadFiles()}
            disabled={loading}
            className="p-2 bg-stone-100 hover:bg-stone-200 text-[#103C2E] rounded-xl cursor-pointer transition"
            title="Refresh stored media list"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search stored images & documents by filename, category, or ID..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          />
        </div>
        <div className="sm:col-span-4">
          <select
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value as 'ALL' | 'public' | 'private')}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-semibold text-[#103C2E]"
          >
            <option value="ALL">All Stored Files ({files.length})</option>
            <option value="public">Public Assets</option>
            <option value="private">Private Documents</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-stone-500">Loading stored files from local server storage...</div>
      ) : filteredFiles.length === 0 ? (
        <div className="py-12 text-center bg-stone-50 rounded-2xl border border-dashed border-stone-300 space-y-2">
          <ImageIcon className="w-8 h-8 text-stone-300 mx-auto" />
          <p className="text-xs font-semibold text-stone-500">
            No matching files in local storage yet. Upload any image or PDF above to store it permanently.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredFiles.map((item) => {
            const isPdf = item.mimeType === 'application/pdf';
            return (
              <div
                key={item.id}
                className="bg-stone-50 border border-stone-200 rounded-2xl overflow-hidden flex flex-col justify-between group hover:border-[#103C2E]/40 transition"
              >
                <div className="h-36 bg-stone-200 relative overflow-hidden flex items-center justify-center">
                  {isPdf ? (
                    <div className="flex flex-col items-center justify-center text-[#103C2E] gap-1.5 p-3">
                      <FileText className="w-9 h-9 text-rose-600" />
                      <span className="text-[10px] font-bold uppercase tracking-wider">PDF Document</span>
                    </div>
                  ) : item.visibility === 'public' ? (
                    <img
                      src={item.url}
                      alt={item.originalName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ProtectedImage
                      src={item.url}
                      viewerRole="admin"
                      alt={item.originalName}
                      className="w-full h-full object-cover"
                      fallbackText="Protected Media"
                    />
                  )}
                  <span
                    className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                      item.visibility === 'public'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-amber-800 text-white'
                    }`}
                  >
                    {item.visibility}
                  </span>
                </div>

                <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <p className="text-xs font-bold text-[#103C2E] truncate" title={item.originalName}>
                      {item.originalName}
                    </p>
                    <p className="text-[10px] text-stone-500 font-mono truncate">
                      {formatBytes(item.sizeBytes)} · {item.category}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-stone-200">
                    {onSelectFileUrl && !isPdf && item.visibility === 'public' ? (
                      <button
                        type="button"
                        onClick={() => onSelectFileUrl(item.url)}
                        className="flex-1 bg-[#103C2E] hover:bg-[#09291F] text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase cursor-pointer"
                      >
                        Use Photo
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleCopy(item)}
                        className="flex-1 bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase cursor-pointer flex items-center justify-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedId === item.id ? 'Copied' : 'Copy Link'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => void handleDelete(item)}
                      className="p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 rounded-lg cursor-pointer transition disabled:opacity-50"
                      title="Permanently Delete File"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
