import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, CheckSquare, HardDrive, Image as ImageIcon, Loader2, Plus, Trash2, Upload, X } from 'lucide-react';
import { EmpowermentProgram } from '../../types';
import { prepareAndUploadImageFile } from '../../utils/apiSync';
import { PersistentImg } from '../PersistentMedia';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  programs: EmpowermentProgram[];
  onCreateProgram: (program: Omit<EmpowermentProgram, 'id'>) => Promise<boolean>;
  onTogglePublish: (program: EmpowermentProgram) => Promise<boolean>;
  onToggleStatus: (program: EmpowermentProgram) => Promise<boolean>;
  onDeleteProgram: (id: string) => Promise<boolean>;
}

const DEFAULT_SUBMISSION_INSTRUCTIONS =
  'Complete all steps of the online form. Upload a recent passport photo and your National Identity Number (NIN). Print and preserve your official application slip for constituency physical accreditation.';

const DEFAULT_REQUIREMENTS_TEXT =
  'Applicant must be an indigene of Yabo or Shagari LGA\nMust possess a valid National Identity Number (NIN)\nCommitted to designated training, trade, or farming activity';

export const AdminEmpowermentTab: React.FC<Props> = ({
  programs,
  onCreateProgram,
  onTogglePublish,
  onToggleStatus,
  onDeleteProgram
}) => {
  const [showAddProg, setShowAddProg] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    fileName: string;
    loaded: number;
    total: number;
    percent: number;
    stage: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState('');
  const uploadControllerRef = useRef<AbortController | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EmpowermentProgram | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [newProg, setNewProg] = useState({
    title: '',
    category: 'Youth Development' as EmpowermentProgram['category'],
    description: '',
    targetBeneficiaries: '500 Beneficiaries',
    slotsAvailable: 500,
    status: 'Active' as EmpowermentProgram['status'],
    eligibility: 'Yabo and Shagari Indigenes',
    targetLGA: 'All Federal Constituency (Yabo & Shagari)',
    grantPackage: '₦150,000 Direct Seed Capital + Vocational Starter Kit',
    startDate: new Date().toISOString().split('T')[0],
    deadline: '2026-12-31',
    isPublished: true,
    imageUrl: '',
    requirePassportPhoto: true,
    requireNIN: true,
    requireIndigene: true,
    requireQualifications: true,
    submissionInstructions: DEFAULT_SUBMISSION_INSTRUCTIONS,
    requirementsText: DEFAULT_REQUIREMENTS_TEXT
  });

  const handleProgramImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setUploadingPhoto(true);
    setUploadProgress({
      fileName: file.name,
      loaded: 0,
      total: file.size,
      percent: 0,
      stage: 'preparing',
    });
    try {
      const uploaded = await prepareAndUploadImageFile(file, {
        visibility: 'public',
        category: 'admin-empowerment',
        useAdminAuth: true,
        signal: controller.signal,
        onProgress: (p) => {
          setUploadProgress({
            fileName: file.name,
            loaded: p.loaded,
            total: p.total,
            percent: p.percentage,
            stage: p.stage || 'uploading',
          });
        },
      });
      setNewProg((prev) => ({ ...prev, imageUrl: uploaded.url }));
      setUploadProgress(null);
    } catch (err) {
      setUploadError(
        controller.signal.aborted
          ? 'Programme image upload cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to upload programme cover photo.'
      );
      setUploadProgress(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingPhoto(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    setBanner(null);
    const cleanTitle = newProg.title.trim();
    if (cleanTitle.length < 2) {
      setFormError('Programme Title is required.');
      return;
    }
    setSaving(true);
    try {
      const requirements = newProg.requirementsText
        .split('\n')
        .map(r => r.trim())
        .filter(Boolean);

      const requiredDocs: string[] = [];
      if (newProg.requirePassportPhoto) requiredDocs.push('Biometric Passport Photograph');
      if (newProg.requireNIN) requiredDocs.push('National Identity Card (NIN)');
      if (newProg.requireIndigene) requiredDocs.push('LGA Indigene Certificate');
      if (newProg.requireQualifications) requiredDocs.push('Educational / Trade Credential');

      const ok = await onCreateProgram({
        title: cleanTitle,
        category: newProg.category,
        description: newProg.description.trim(),
        targetBeneficiaries: newProg.targetBeneficiaries,
        slotsAvailable: newProg.slotsAvailable,
        status: newProg.status,
        eligibility: `${newProg.eligibility} (${newProg.targetLGA})`,
        startDate: newProg.startDate,
        deadline: newProg.deadline,
        isPublished: newProg.isPublished,
        imageUrl: newProg.imageUrl.trim() || undefined,
        grantPackage: newProg.grantPackage.trim(),
        requirePassportPhoto: newProg.requirePassportPhoto,
        submissionInstructions: newProg.submissionInstructions,
        requirements: requirements.length > 0 ? requirements : ['Indigene of Yabo or Shagari LGA', 'Valid NIN'],
        requiredDocs: requiredDocs.length > 0 ? requiredDocs : ['National Identity Card (NIN)']
      });

      if (ok) {
        setShowAddProg(false);
        setBanner({ type: 'success', text: `Programme "${cleanTitle}" saved successfully.` });
        setNewProg({
          title: '',
          category: 'Youth Development',
          description: '',
          targetBeneficiaries: '500 Beneficiaries',
          slotsAvailable: 500,
          status: 'Active',
          eligibility: 'Yabo and Shagari Indigenes',
          targetLGA: 'All Federal Constituency (Yabo & Shagari)',
          grantPackage: '₦150,000 Direct Seed Capital + Vocational Starter Kit',
          startDate: new Date().toISOString().split('T')[0],
          deadline: '2026-12-31',
          isPublished: true,
          imageUrl: '',
          requirePassportPhoto: true,
          requireNIN: true,
          requireIndigene: true,
          requireQualifications: true,
          submissionInstructions: DEFAULT_SUBMISSION_INSTRUCTIONS,
          requirementsText: DEFAULT_REQUIREMENTS_TEXT
        });
      } else {
        setFormError('Unable to save programme. Please review the form and try again.');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error saving programme.');
    } finally {
      setSaving(false);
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

  const confirmDeleteProgram = async () => {
    const prog = deleteTarget;
    if (!prog || busyKey) return;
    setDeleteError(null);
    setBanner(null);
    setBusyKey(`del:${prog.id}`);
    try {
      const ok = await onDeleteProgram(prog.id);
      if (ok) {
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Deleted programme "${prog.title}" and any unsubmitted drafts.` });
      } else {
        setDeleteError(`Failed to delete programme "${prog.title}". Please try again.`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : `Failed to delete programme "${prog.title}".`);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            6. EMPOWERMENT PROGRAMMES MANAGER ({programs.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Configure citizen schemes, slots available, eligibility rules, required credentials, and publication status.
          </p>
        </div>
        <button
          onClick={() => setShowAddProg(!showAddProg)}
          className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 shadow cursor-pointer transition uppercase"
        >
          <Plus className="w-4 h-4 text-[#C6A15B]" />
          <span>{showAddProg ? 'CLOSE FORM' : 'ADD PROGRAMME'}</span>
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

      {showAddProg && (
        <form onSubmit={handleCreateSubmit} className="bg-white p-4 sm:p-6 rounded-2xl shadow-sm border border-stone-200 space-y-4">
          <h4 className="font-bold text-[#103C2E] text-sm uppercase">ADD NEW EMPOWERMENT PROGRAMME</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input
              type="text"
              required
              placeholder="Programme Title *"
              value={newProg.title}
              onChange={(e) => setNewProg({ ...newProg, title: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-semibold"
            />
            <select
              value={newProg.category}
              onChange={(e) => setNewProg({ ...newProg, category: e.target.value as EmpowermentProgram['category'] })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            >
              <option value="Agricultural Support">Agriculture &amp; Irrigation</option>
              <option value="Educational Support">Education &amp; Scholarships</option>
              <option value="Skills Acquisition">Skills Acquisition</option>
              <option value="Women Empowerment">Women Empowerment</option>
              <option value="Youth Development">Youth Development</option>
              <option value="Small Business Grant">Small Business Grant</option>
            </select>
            <input
              type="number"
              required
              placeholder="Available Slots (e.g. 500)"
              value={newProg.slotsAvailable}
              onChange={(e) => setNewProg({ ...newProg, slotsAvailable: parseInt(e.target.value, 10) || 0 })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input
              type="text"
              placeholder="Eligibility Criteria (e.g. Registered Constituency Youths)"
              value={newProg.eligibility}
              onChange={(e) => setNewProg({ ...newProg, eligibility: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            />
            <select
              value={newProg.targetLGA}
              onChange={(e) => setNewProg({ ...newProg, targetLGA: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-semibold"
            >
              <option value="All Federal Constituency (Yabo & Shagari)">All Federal Constituency (Yabo &amp; Shagari)</option>
              <option value="Yabo Local Government Only">Yabo Local Government Only</option>
              <option value="Shagari Local Government Only">Shagari Local Government Only</option>
            </select>
            <div>
              <label className="text-[10px] font-bold text-stone-500 uppercase block mb-1">Application Deadline</label>
              <input
                type="date"
                value={newProg.deadline}
                onChange={(e) => setNewProg({ ...newProg, deadline: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-[#103C2E] uppercase block mb-1">
              Approved Grant / Empowerment Package Allocation (Will appear on Final Offer Letter) *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. ₦150,000 Direct Working Capital Grant + MSME Financial Record Book"
              value={newProg.grantPackage}
              onChange={(e) => setNewProg({ ...newProg, grantPackage: e.target.value })}
              className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-bold text-[#103C2E]"
            />
          </div>

          <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase text-[#103C2E] flex items-center gap-1.5">
                <CheckSquare className="w-4 h-4 text-[#C6A15B]" />
                <span>Settle Mandatory Applicant Submission Requirements:</span>
              </span>
              <span className="text-[10px] text-stone-500 font-bold uppercase">Screening Rules</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <label className="flex items-center gap-2 font-bold text-[#103C2E] cursor-pointer bg-white p-2.5 rounded-xl border border-emerald-200">
                <input
                  type="checkbox"
                  checked={newProg.requirePassportPhoto}
                  onChange={(e) => setNewProg({ ...newProg, requirePassportPhoto: e.target.checked })}
                  className="rounded text-emerald-700"
                />
                <span>Passport Photo</span>
              </label>

              <label className="flex items-center gap-2 font-bold text-[#103C2E] cursor-pointer bg-white p-2.5 rounded-xl border border-emerald-200">
                <input
                  type="checkbox"
                  checked={newProg.requireNIN}
                  onChange={(e) => setNewProg({ ...newProg, requireNIN: e.target.checked })}
                  className="rounded text-emerald-700"
                />
                <span>NIN (National ID)</span>
              </label>

              <label className="flex items-center gap-2 font-bold text-[#103C2E] cursor-pointer bg-white p-2.5 rounded-xl border border-emerald-200">
                <input
                  type="checkbox"
                  checked={newProg.requireIndigene}
                  onChange={(e) => setNewProg({ ...newProg, requireIndigene: e.target.checked })}
                  className="rounded text-emerald-700"
                />
                <span>Indigene Cert</span>
              </label>

              <label className="flex items-center gap-2 font-bold text-[#103C2E] cursor-pointer bg-white p-2.5 rounded-xl border border-emerald-200">
                <input
                  type="checkbox"
                  checked={newProg.requireQualifications}
                  onChange={(e) => setNewProg({ ...newProg, requireQualifications: e.target.checked })}
                  className="rounded text-emerald-700"
                />
                <span>Trade / Certificate</span>
              </label>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-[#103C2E] uppercase">
                Application Instructions &amp; Guidance (Visible to Constituents):
              </label>
              <input
                type="text"
                placeholder="e.g. Complete all form sections. Print official slip and bring to constituency liaison office..."
                value={newProg.submissionInstructions}
                onChange={(e) => setNewProg({ ...newProg, submissionInstructions: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs text-stone-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] font-bold text-[#103C2E] uppercase block mb-1">
                Programme Description &amp; Objectives
              </label>
              <textarea
                rows={3}
                placeholder="Programme description, objectives, and training deliverables..."
                value={newProg.description}
                onChange={(e) => setNewProg({ ...newProg, description: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
              ></textarea>
            </div>

            <div>
              <label className="text-[11px] font-bold text-[#103C2E] uppercase block mb-1">
                Eligibility Criteria (One Per Line)
              </label>
              <textarea
                rows={3}
                placeholder="Applicant must be resident in Yabo/Shagari&#10;Commitment to agricultural training..."
                value={newProg.requirementsText}
                onChange={(e) => setNewProg({ ...newProg, requirementsText: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-mono"
              ></textarea>
            </div>
          </div>

          <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#103C2E] uppercase flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-[#C6A15B]" />
                <span>Programme Cover Photo (Optional)</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition">
                  <Upload className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingPhoto}
                    onChange={(e) => void handleProgramImageUpload(e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setVaultOpen(true)}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                  <span>Choose Image from Vault</span>
                </button>
              </div>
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
              <div className="bg-rose-50 border border-rose-200 text-rose-800 px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <input
                type="text"
                placeholder="/api/files/... or external image URL"
                value={newProg.imageUrl}
                onChange={(e) => setNewProg({ ...newProg, imageUrl: e.target.value })}
                className="flex-1 px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-mono"
              />
              {newProg.imageUrl.trim() && (
                <div className="flex items-center gap-2 shrink-0">
                  <PersistentImg
                    src={newProg.imageUrl.trim()}
                    alt="Programme cover preview"
                    fallbackSrc="/official_logo.png"
                    className="w-16 h-11 rounded-lg object-cover border border-stone-300 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setNewProg((prev) => ({ ...prev, imageUrl: '' }))}
                    className="text-[11px] font-bold text-rose-700 hover:text-rose-900 px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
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
              onClick={() => { setFormError(''); setShowAddProg(false); }}
              className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow inline-flex items-center gap-2 transition"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
              <span>{saving ? 'Saving...' : 'Save Programme'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold">Programme Name</th>
                <th className="p-4 uppercase text-[11px] font-bold">Category</th>
                <th className="p-4 uppercase text-[11px] font-bold">Beneficiaries</th>
                <th className="p-4 uppercase text-[11px] font-bold">Deadline</th>
                <th className="p-4 uppercase text-[11px] font-bold">Status</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {programs.map(p => (
                <tr key={p.id} className="hover:bg-stone-50 transition">
                  <td className="p-4 font-bold text-[#103C2E]">
                    <div className="flex items-center gap-3">
                      {p.imageUrl && (
                        <PersistentImg
                          src={p.imageUrl}
                          alt={p.title}
                          fallbackSrc="/official_logo.png"
                          className="w-12 h-9 rounded-lg object-cover border border-stone-200 shrink-0 bg-stone-100"
                        />
                      )}
                      <span>{p.title}</span>
                    </div>
                  </td>
                  <td className="p-4 text-stone-600">{p.category}</td>
                  <td className="p-4 text-stone-700 font-semibold">{p.slotsAvailable} Slots</td>
                  <td className="p-4 text-stone-500 font-mono">{p.deadline}</td>
                  <td className="p-4">
                    <button
                      type="button"
                      disabled={busyKey === `status:${p.id}`}
                      onClick={() =>
                        void handleRowAction(
                          `status:${p.id}`,
                          () => onToggleStatus(p),
                          `Updated status for "${p.title}".`,
                          `Failed to update status for "${p.title}".`
                        )
                      }
                      className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer transition inline-flex items-center gap-1 disabled:opacity-60 disabled:cursor-not-allowed ${
                        p.status === 'Active' ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {busyKey === `status:${p.id}` && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{p.status}</span>
                    </button>
                  </td>
                  <td className="p-4 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      disabled={busyKey === `pub:${p.id}`}
                      onClick={() =>
                        void handleRowAction(
                          `pub:${p.id}`,
                          () => onTogglePublish(p),
                          `Updated visibility for "${p.title}".`,
                          `Failed to update visibility for "${p.title}".`
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1 disabled:opacity-60 disabled:cursor-not-allowed ${
                        p.isPublished !== false ? 'bg-emerald-50 text-emerald-800 border' : 'bg-stone-100 text-stone-500'
                      }`}
                    >
                      {busyKey === `pub:${p.id}` && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{p.isPublished !== false ? 'Published' : 'Hidden'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(p);
                      }}
                      className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-700 text-rose-700 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-3 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Delete Programme"
                    >
                      {busyKey === `del:${p.id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{busyKey === `del:${p.id}` ? 'DELETING...' : 'DELETE'}</span>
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
        title="Select Programme Banner from Storage Vault"
        allowedKinds={['image']}
        defaultFolder="Empowerment"
        onClose={() => setVaultOpen(false)}
        onSelectAsset={(asset) => {
          setNewProg(prev => ({ ...prev, imageUrl: asset.url }));
          setVaultOpen(false);
        }}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Empowerment Programme"
        itemName={deleteTarget?.title}
        description="This permanently removes the empowerment programme from Supabase and the public portal."
        cascadeItems={[
          'Empowerment programme listing',
          'Unsubmitted application drafts linked to this programme',
          'Exclusive banner image if not shared elsewhere',
        ]}
        confirmLabel="Delete Programme"
        loading={Boolean(deleteTarget && busyKey === `del:${deleteTarget.id}`)}
        error={deleteError}
        onCancel={() => {
          if (!busyKey) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteProgram()}
      />
    </div>
  );
};
