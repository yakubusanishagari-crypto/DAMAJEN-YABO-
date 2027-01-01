import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, FileText, HardDrive, Loader2, Plus, Trash2, Upload, X } from 'lucide-react';
import { LegislativeRecord } from '../../types';
import { uploadLargeFileToVault } from '../../utils/apiSync';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';
import { openPersistentDocument } from '../PersistentMedia';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  legislative: LegislativeRecord[];
  onCreateLegislative: (record: Omit<LegislativeRecord, 'id'>) => Promise<boolean>;
  onDeleteLegislative: (id: string) => Promise<boolean>;
}

export const AdminLegislativeTab: React.FC<Props> = ({
  legislative,
  onCreateLegislative,
  onDeleteLegislative
}) => {
  const [showAddLeg, setShowAddLeg] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LegislativeRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadProgressInfo, setUploadProgressInfo] = useState<{
    fileName: string;
    loaded: number;
    total: number;
    percent: number;
    stage: string;
  } | null>(null);
  const [lastFailedFile, setLastFailedFile] = useState<File | null>(null);
  const uploadControllerRef = React.useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [newLeg, setNewLeg] = useState({
    title: '',
    category: 'Bill' as LegislativeRecord['category'],
    status: 'Passed' as LegislativeRecord['status'],
    date: new Date().toISOString().split('T')[0],
    description: '',
    documentUrl: '',
    coSponsors: ['Hon. Umar Yusuf (Danmajen Yabo)']
  });

  const runDocUpload = async (file: File) => {
    setUploadError('');
    setLastFailedFile(null);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingDoc(true);
    setUploadPercent(0);
    setUploadProgressInfo({
      fileName: file.name,
      loaded: 0,
      total: file.size,
      percent: 0,
      stage: 'preparing'
    });
    try {
      const res = await uploadLargeFileToVault(file, {
        visibility: 'public',
        folder: 'Legislative Docs',
        category: 'legislative-docs',
        signal: controller.signal,
        onProgress: (p) => {
          setUploadPercent(p.percent);
          setUploadProgressInfo({
            fileName: file.name,
            loaded: p.uploadedBytes,
            total: p.totalBytes || file.size,
            percent: p.percent,
            stage: p.stage || 'uploading'
          });
        }
      });
      setNewLeg(prev => ({ ...prev, documentUrl: res.file.url }));
      setUploadProgressInfo(null);
    } catch (err) {
      setLastFailedFile(file);
      setUploadError(
        controller.signal.aborted
          ? 'Document upload cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to upload document to storage vault.'
      );
      setUploadProgressInfo(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingDoc(false);
    }
  };

  const handleDocUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runDocUpload(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    setBanner(null);
    const cleanTitle = newLeg.title.trim();
    if (cleanTitle.length < 2) {
      setFormError('Title of Bill or Motion is required.');
      return;
    }
    setSaving(true);
    try {
      const ok = await onCreateLegislative({
        ...newLeg,
        title: cleanTitle,
        description: newLeg.description.trim(),
        documentUrl: newLeg.documentUrl.trim() || undefined
      });
      if (ok) {
        setShowAddLeg(false);
        setBanner({ type: 'success', text: `Legislative record "${cleanTitle}" saved successfully.` });
        setNewLeg({
          title: '',
          category: 'Bill',
          status: 'Passed',
          date: new Date().toISOString().split('T')[0],
          description: '',
          documentUrl: '',
          coSponsors: ['Hon. Umar Yusuf (Danmajen Yabo)']
        });
      } else {
        setFormError('Unable to save legislative record. Please check inputs and try again.');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error saving legislative record.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRow = (record: LegislativeRecord) => {
    if (deletingId) return;
    setDeleteError(null);
    setDeleteTarget(record);
  };

  const confirmDeleteRecord = async () => {
    const record = deleteTarget;
    if (!record || deletingId) return;
    setDeleteError(null);
    setBanner(null);
    setDeletingId(record.id);
    try {
      const ok = await onDeleteLegislative(record.id);
      if (ok) {
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Legislative record "${record.title}" deleted.` });
      } else {
        setDeleteError(`Failed to delete "${record.title}". Please try again.`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : `Failed to delete "${record.title}".`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            5. LEGISLATIVE ACTIVITIES &amp; MOTIONS ({legislative.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Official record of sponsored parliamentary bills, urgent plenary motions, oversight interventions, and gazette status.
          </p>
        </div>
        <button
          onClick={() => setShowAddLeg(!showAddLeg)}
          className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 shadow cursor-pointer transition uppercase"
        >
          <Plus className="w-4 h-4 text-[#C6A15B]" />
          <span>{showAddLeg ? 'CLOSE FORM' : 'ADD LEGISLATIVE RECORD'}</span>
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

      {showAddLeg && (
        <form onSubmit={handleSubmit} className="bg-white p-6 rounded-3xl shadow-md border border-stone-200 space-y-4">
          <h4 className="font-bold text-[#103C2E] text-sm uppercase">ADD VERIFIED PARLIAMENTARY ACTIVITY</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input
              type="text"
              required
              placeholder="Title of Bill or Motion *"
              value={newLeg.title}
              onChange={(e) => setNewLeg({ ...newLeg, title: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-semibold"
            />
            <select
              value={newLeg.category}
              onChange={(e) => setNewLeg({ ...newLeg, category: e.target.value as LegislativeRecord['category'] })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            >
              <option value="Bill">Bill</option>
              <option value="Motion">Motion</option>
              <option value="Petition">Petition</option>
              <option value="Committee">Committee</option>
              <option value="Parliamentary Question">Parliamentary Question</option>
            </select>
            <select
              value={newLeg.status}
              onChange={(e) => setNewLeg({ ...newLeg, status: e.target.value as LegislativeRecord['status'] })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-bold"
            >
              <option value="Introduced">Introduced</option>
              <option value="Pending">Pending</option>
              <option value="Passed">Passed</option>
              <option value="Assented">Assented</option>
              <option value="Withdrawn">Withdrawn</option>
            </select>
          </div>

          <textarea
            rows={3}
            placeholder="Official summary, parliamentary gazette references, and intended benefits..."
            value={newLeg.description}
            onChange={(e) => setNewLeg({ ...newLeg, description: e.target.value })}
            className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
          ></textarea>

          <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#103C2E] uppercase flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[#C6A15B]" />
                <span>Attach Official Gazette / Bill Document (PDF/DOCX/XLSX)</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow transition">
                  <Upload className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>{uploadingDoc ? `Uploading ${uploadPercent}%...` : 'Upload Document'}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,application/pdf"
                    disabled={uploadingDoc}
                    onChange={(e) => void handleDocUpload(e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setVaultOpen(true)}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>Choose from Vault</span>
                </button>
              </div>
            </div>
            {uploadProgressInfo && (
              <div className="bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#103C2E] truncate">
                    {uploadProgressInfo.fileName} ({uploadProgressInfo.stage})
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
                  <div className="h-full bg-[#103C2E] rounded-full transition-all" style={{ width: `${uploadProgressInfo.percent}%` }} />
                </div>
              </div>
            )}
            {uploadError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2 rounded-xl text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{uploadError}</span>
                </div>
                {lastFailedFile && (
                  <button
                    type="button"
                    onClick={() => void runDocUpload(lastFailedFile)}
                    className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            <input
              type="text"
              placeholder="/api/files/... or external gazette PDF link"
              value={newLeg.documentUrl}
              onChange={(e) => setNewLeg({ ...newLeg, documentUrl: e.target.value })}
              className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-mono"
            />
          </div>

          {formError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => { setFormError(''); setShowAddLeg(false); }}
              className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingDoc}
              className="px-6 py-2 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow inline-flex items-center gap-2 transition"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
              <span>{saving ? 'Saving...' : 'Save Record'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold">Legislation / Motion</th>
                <th className="p-4 uppercase text-[11px] font-bold">Category</th>
                <th className="p-4 uppercase text-[11px] font-bold">Reading Stage</th>
                <th className="p-4 uppercase text-[11px] font-bold">Date Introduced</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {legislative.map(l => (
                <tr key={l.id} className="hover:bg-stone-50 transition">
                  <td className="p-4 font-bold text-[#103C2E]">
                    <div>{l.title}</div>
                    {l.documentUrl && (
                      <button
                        type="button"
                        onClick={() => void openPersistentDocument(l.documentUrl!, `${l.title}.pdf`, 'admin')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline mt-0.5 cursor-pointer"
                      >
                        <FileText className="w-3 h-3" />
                        <span>Gazette Document Attached</span>
                      </button>
                    )}
                  </td>
                  <td className="p-4 text-stone-600">{l.category}</td>
                  <td className="p-4">
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#103C2E]/10 text-[#103C2E]">
                      {l.status}
                    </span>
                  </td>
                  <td className="p-4 text-stone-500 font-mono">{l.date}</td>
                  <td className="p-4 text-right">
                    <button
                      type="button"
                      disabled={deletingId === l.id}
                      onClick={() => void handleDeleteRow(l)}
                      className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-700 text-rose-700 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-3 py-1.5 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Delete Parliamentary Activity"
                    >
                      {deletingId === l.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{deletingId === l.id ? 'DELETING...' : 'DELETE'}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <VaultAssetPickerModal
        isOpen={vaultOpen}
        title="Attach Legislative Bill / Gazette Document from Storage Vault"
        allowedKinds={['document']}
        defaultFolder="Legislative Docs"
        onClose={() => setVaultOpen(false)}
        onSelectAsset={(asset) => {
          setNewLeg(prev => ({ ...prev, documentUrl: asset.url }));
          setVaultOpen(false);
        }}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Legislative Record"
        itemName={deleteTarget?.title}
        description="This permanently removes this parliamentary bill or motion from Supabase and cleans up any unshared attached gazette file."
        confirmLabel="Delete Record"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        error={deleteError}
        onCancel={() => {
          if (!deletingId) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteRecord()}
      />
    </div>
  );
};
