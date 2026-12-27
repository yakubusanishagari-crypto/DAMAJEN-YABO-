import React, { useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, Edit, HardDrive, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import { Project, ProjectStatus } from '../../types';
import { prepareAndUploadImageFile } from '../../utils/apiSync';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';
import { PersistentImg } from '../PersistentMedia';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  projects: Project[];
  serverError?: string | null;
  onCreateProject: (project: Omit<Project, 'id'>) => Promise<boolean>;
  onUpdateProject: (project: Project) => Promise<boolean>;
  onDeleteProject: (id: string) => Promise<boolean>;
}

const DEFAULT_PROJECT_IMAGE =
  'https://images.unsplash.com/photo-1541888946425-d0fbb18f764c?auto=format&fit=crop&q=80&w=1000';

export const AdminProjectsTab: React.FC<Props> = ({
  projects,
  serverError,
  onCreateProject,
  onUpdateProject,
  onDeleteProject
}) => {
  const [showAddProj, setShowAddProj] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const [projectCategoryFilter, setProjectCategoryFilter] = useState('ALL');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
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
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [newProj, setNewProj] = useState({
    title: '',
    category: 'Water & Sanitation' as Project['category'],
    location: '',
    status: 'Ongoing' as ProjectStatus,
    year: '2026',
    startDate: new Date().toISOString().split('T')[0],
    completionDate: '2026-12-31',
    expenditure: '',
    currency: '₦',
    description: '',
    images: [DEFAULT_PROJECT_IMAGE],
    updates: []
  });

  const runProjectImageUpload = async (file: File, isEdit = false) => {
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
        category: 'admin-project',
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
        setEditingProject(prev => (prev ? { ...prev, images: [uploaded.url] } : null));
      } else {
        setNewProj(prev => ({ ...prev, images: [uploaded.url] }));
      }
      setUploadProgress(null);
    } catch (err) {
      setLastFailedPhoto({ file, isEdit });
      setUploadError(
        controller.signal.aborted
          ? 'Project photo upload cancelled.'
          : err instanceof Error
          ? err.message
          : 'Unable to upload project photograph.'
      );
      setUploadProgress(null);
    } finally {
      uploadControllerRef.current = null;
      setUploadingPhoto(false);
    }
  };

  const handleProjectImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, isEdit = false) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runProjectImageUpload(file, isEdit);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');
    setBanner(null);
    const cleanTitle = newProj.title.trim();
    const cleanLocation = newProj.location.trim();
    if (cleanTitle.length < 2) {
      setFormError('Project Title is required and must be at least 2 characters.');
      return;
    }
    if (cleanLocation.length < 2) {
      setFormError('Project Location is required and must be at least 2 characters.');
      return;
    }

    setSaving(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      const cleanImages = (newProj.images || []).map(img => img.trim()).filter(Boolean);
      const ok = await onCreateProject({
        ...newProj,
        title: cleanTitle,
        location: cleanLocation,
        description: newProj.description.trim(),
        year: newProj.year.trim() || undefined,
        expenditure: newProj.expenditure.trim() || undefined,
        completionDate: newProj.completionDate?.trim() || undefined,
        currency: newProj.currency?.trim() || '₦',
        images: cleanImages.length > 0 ? cleanImages : [DEFAULT_PROJECT_IMAGE],
        startDate: newProj.startDate?.trim() || today,
        date: today
      });
      if (ok) {
        setFormError('');
        setShowAddProj(false);
        setBanner({ type: 'success', text: `Project "${cleanTitle}" saved successfully.` });
        setNewProj({
          title: '',
          category: 'Water & Sanitation',
          location: '',
          status: 'Ongoing',
          year: '2026',
          startDate: today,
          completionDate: '2026-12-31',
          expenditure: '',
          currency: '₦',
          description: '',
          images: [DEFAULT_PROJECT_IMAGE],
          updates: []
        });
      } else {
        setFormError(serverError || 'Unable to save project. Please verify inputs and try again.');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error while saving project.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject || saving) return;
    setFormError('');
    setBanner(null);
    const cleanTitle = (editingProject.title || '').trim();
    const cleanLocation = (editingProject.location || '').trim();
    if (cleanTitle.length < 2) {
      setFormError('Project Title is required and must be at least 2 characters.');
      return;
    }
    if (cleanLocation.length < 2) {
      setFormError('Project Location is required and must be at least 2 characters.');
      return;
    }

    setSaving(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      const cleanImages = (editingProject.images || []).map(img => (typeof img === 'string' ? img.trim() : '')).filter(Boolean);
      const ok = await onUpdateProject({
        ...editingProject,
        title: cleanTitle,
        location: cleanLocation,
        description: (editingProject.description || '').trim(),
        startDate: (editingProject.startDate || '').trim() || today,
        date: (editingProject.date || '').trim() || today,
        completionDate: editingProject.completionDate?.trim() || undefined,
        budgetNotes: editingProject.budgetNotes?.trim() || undefined,
        expenditure: editingProject.expenditure?.trim() || undefined,
        year: editingProject.year?.trim() || undefined,
        currency: editingProject.currency?.trim() || undefined,
        contractor: editingProject.contractor?.trim() || undefined,
        images: cleanImages,
      });
      if (ok) {
        setFormError('');
        setEditingProject(null);
        setBanner({ type: 'success', text: `Project "${cleanTitle}" updated successfully.` });
      } else {
        setFormError(serverError || 'Unable to save project changes. Please try again.');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Network error while updating project.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRow = (project: Project) => {
    if (deletingId) return;
    setDeleteError(null);
    setDeleteTarget(project);
  };

  const confirmDeleteProject = async () => {
    const project = deleteTarget;
    if (!project || deletingId) return;
    setDeleteError(null);
    setBanner(null);
    setDeletingId(project.id);
    try {
      const ok = await onDeleteProject(project.id);
      if (ok) {
        if (editingProject?.id === project.id) setEditingProject(null);
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Project "${project.title}" deleted.` });
      } else {
        setDeleteError(serverError || `Failed to delete "${project.title}". Please try again.`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : `Failed to delete "${project.title}".`);
    } finally {
      setDeletingId(null);
    }
  };

  const filteredProjects = projects.filter(p => {
    const matchesSearch =
      !projectSearch ||
      p.title.toLowerCase().includes(projectSearch.toLowerCase()) ||
      p.location.toLowerCase().includes(projectSearch.toLowerCase());
    const matchesCategory = projectCategoryFilter === 'ALL' || p.category === projectCategoryFilter;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            3. CONSTITUENCY PROJECTS MANAGER ({projects.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Track capital development projects, verified execution dates, expenditures, and photo evidence.
          </p>
        </div>
        <button
          onClick={() => setShowAddProj(!showAddProj)}
          className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 shadow cursor-pointer transition uppercase"
        >
          <Plus className="w-4 h-4 text-[#C6A15B]" />
          <span>{showAddProj ? 'CLOSE FORM' : 'ADD NEW PROJECT'}</span>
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

      {/* Add Project Form */}
      {showAddProj && (
        <form onSubmit={handleCreateSubmit} className="bg-white p-6 rounded-3xl shadow-md border border-stone-200 space-y-4">
          <h4 className="font-bold text-[#103C2E] text-sm uppercase">CREATE NEW CONSTITUENCY PROJECT RECORD</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <input
              type="text"
              required
              placeholder="Project Title *"
              value={newProj.title}
              onChange={(e) => setNewProj({ ...newProj, title: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            />
            <input
              type="text"
              required
              placeholder="Location (e.g. Yabo Town / Shagari Ward) *"
              value={newProj.location}
              onChange={(e) => setNewProj({ ...newProj, location: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            />
            <select
              value={newProj.status}
              onChange={(e) => setNewProj({ ...newProj, status: e.target.value as ProjectStatus })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            >
              <option value="Ongoing">Ongoing</option>
              <option value="Completed">Completed</option>
              <option value="Proposed">Proposed</option>
              <option value="Suspended">Suspended</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <select
              value={newProj.category}
              onChange={(e) => setNewProj({ ...newProj, category: e.target.value as Project['category'] })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            >
              <option value="Water & Sanitation">Water &amp; Sanitation</option>
              <option value="Education">Education</option>
              <option value="Roads & Infrastructure">Roads &amp; Infrastructure</option>
              <option value="Healthcare">Healthcare</option>
              <option value="Youth Development">Youth Development</option>
              <option value="Women Empowerment">Women Empowerment</option>
              <option value="Agriculture">Agriculture</option>
              <option value="Community Facilities">Community Facilities</option>
            </select>
            <input
              type="text"
              placeholder="Execution Year (e.g. 2026)"
              value={newProj.year}
              onChange={(e) => setNewProj({ ...newProj, year: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            />
            <input
              type="text"
              placeholder="Verified Budget / Expenditure"
              value={newProj.expenditure}
              onChange={(e) => setNewProj({ ...newProj, expenditure: e.target.value })}
              className="px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
            />
          </div>

          <textarea
            rows={3}
            placeholder="Comprehensive project scope, beneficiaries, and milestones..."
            value={newProj.description}
            onChange={(e) => setNewProj({ ...newProj, description: e.target.value })}
            className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm"
          ></textarea>

          {/* Project Photo Attachment */}
          <div className="space-y-3 bg-stone-50 p-4 rounded-2xl border border-stone-200">
            <label className="text-xs font-bold text-[#103C2E] block uppercase tracking-wider">
              Attach Project Site Photo / Progress Evidence
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition">
                <Camera className="w-4 h-4 text-[#C6A15B]" />
                <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo File'}</span>
                <input type="file" accept="image/*" disabled={uploadingPhoto} onChange={(e) => void handleProjectImageUpload(e, false)} className="hidden" />
              </label>
              <button
                type="button"
                onClick={() => setVaultOpenFor('create')}
                className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition"
              >
                <HardDrive className="w-4 h-4 text-[#C6A15B]" />
                <span>Choose from Vault</span>
              </button>
              <span className="text-[11px] text-stone-500 font-medium">Supports JPG, PNG, WEBP or Vault Archive</span>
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
              <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2.5 rounded-xl text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{uploadError}</span>
                </div>
                {lastFailedPhoto && (
                  <button
                    type="button"
                    onClick={() => void runProjectImageUpload(lastFailedPhoto.file, lastFailedPhoto.isEdit)}
                    className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[11px] text-stone-500 font-semibold uppercase">Uploaded File Path or External Image Link</label>
              <input
                type="text"
                placeholder="/api/files/... or https://images.unsplash.com/..."
                value={newProj.images[0] || ''}
                onChange={(e) => setNewProj({ ...newProj, images: [e.target.value] })}
                className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-mono"
              />
            </div>

            {newProj.images[0] && (
              <div className="flex items-center gap-3 pt-1">
                <div className="w-20 h-14 rounded-xl overflow-hidden border border-stone-300 bg-stone-100 shadow-sm shrink-0">
                  <PersistentImg
                    src={newProj.images[0]}
                    alt="Project Preview"
                    fallbackSrc={DEFAULT_PROJECT_IMAGE}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="text-xs">
                  <span className="font-bold text-emerald-800 block">Photo Attached</span>
                  <span className="text-stone-500 text-[11px]">Will display on project card &amp; detailed transparency modal</span>
                </div>
              </div>
            )}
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
              onClick={() => { setFormError(''); setShowAddProj(false); }}
              className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPhoto}
              className="px-6 py-2 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow inline-flex items-center gap-2 transition"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
              <span>{saving ? 'Saving...' : 'Save Project'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Edit Project Form */}
      {editingProject && (
        <form onSubmit={handleUpdateSubmit} className="bg-emerald-50/70 p-6 sm:p-8 rounded-3xl shadow-lg border-2 border-[#103C2E] space-y-4">
          <div className="flex justify-between items-center border-b border-emerald-200 pb-3">
            <h4 className="font-['Manrope'] font-bold text-[#103C2E] text-base uppercase">
              EDIT PROJECT: {editingProject.title}
            </h4>
            <button type="button" onClick={() => setEditingProject(null)} className="text-stone-400 hover:text-stone-700 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Project Title</label>
              <input
                type="text"
                required
                value={editingProject.title}
                onChange={(e) => setEditingProject({ ...editingProject, title: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm font-semibold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Location</label>
              <input
                type="text"
                required
                value={editingProject.location}
                onChange={(e) => setEditingProject({ ...editingProject, location: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Status</label>
              <select
                value={editingProject.status}
                onChange={(e) => setEditingProject({ ...editingProject, status: e.target.value as ProjectStatus })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm font-bold"
              >
                <option value="Ongoing">Ongoing</option>
                <option value="Completed">Completed</option>
                <option value="Proposed">Proposed</option>
                <option value="Suspended">Suspended</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Category</label>
              <select
                value={editingProject.category}
                onChange={(e) => setEditingProject({ ...editingProject, category: e.target.value as Project['category'] })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              >
                <option value="Water & Sanitation">Water &amp; Sanitation</option>
                <option value="Education">Education</option>
                <option value="Roads & Infrastructure">Roads &amp; Infrastructure</option>
                <option value="Healthcare">Healthcare</option>
                <option value="Youth Development">Youth Development</option>
                <option value="Women Empowerment">Women Empowerment</option>
                <option value="Agriculture">Agriculture</option>
                <option value="Community Facilities">Community Facilities</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Year</label>
              <input
                type="text"
                value={editingProject.year || ''}
                onChange={(e) => setEditingProject({ ...editingProject, year: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Expenditure / Budget</label>
              <input
                type="text"
                value={editingProject.expenditure || ''}
                onChange={(e) => setEditingProject({ ...editingProject, expenditure: e.target.value })}
                className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-[#103C2E] uppercase">Description</label>
            <textarea
              rows={3}
              value={editingProject.description}
              onChange={(e) => setEditingProject({ ...editingProject, description: e.target.value })}
              className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs sm:text-sm"
            ></textarea>
          </div>

          <div className="space-y-3 bg-white p-4 rounded-2xl border border-stone-300">
            <label className="text-xs font-bold text-[#103C2E] block uppercase tracking-wider">
              Update Project Site Photo
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition">
                <Camera className="w-4 h-4 text-[#C6A15B]" />
                <span>{uploadingPhoto ? 'Uploading...' : 'Upload New Photo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingPhoto}
                  onChange={(e) => void handleProjectImageUpload(e, true)}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => setVaultOpenFor('edit')}
                className="bg-white hover:bg-stone-100 text-[#103C2E] border border-[#C6A15B]/60 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition"
              >
                <HardDrive className="w-4 h-4 text-[#C6A15B]" />
                <span>Choose from Vault</span>
              </button>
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
              <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2.5 rounded-xl text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{uploadError}</span>
                </div>
                {lastFailedPhoto && (
                  <button
                    type="button"
                    onClick={() => void runProjectImageUpload(lastFailedPhoto.file, lastFailedPhoto.isEdit)}
                    className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            <input
              type="text"
              placeholder="/api/files/... or https://images.unsplash.com/..."
              value={editingProject.images?.[0] || ''}
              onChange={(e) => setEditingProject({ ...editingProject, images: [e.target.value] })}
              className="w-full px-3 py-2 bg-stone-50 border border-stone-300 rounded-xl text-xs font-mono"
            />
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
              onClick={() => { setFormError(''); setEditingProject(null); }}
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

      {/* Search & Filter Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search projects by title or location..."
            value={projectSearch}
            onChange={(e) => setProjectSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          />
        </div>
        <div className="sm:col-span-4">
          <select
            value={projectCategoryFilter}
            onChange={(e) => setProjectCategoryFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          >
            <option value="ALL">All Sectors</option>
            <option value="Water & Sanitation">Water &amp; Sanitation</option>
            <option value="Education">Education</option>
            <option value="Roads & Infrastructure">Roads &amp; Infrastructure</option>
            <option value="Healthcare">Healthcare</option>
            <option value="Youth Development">Youth Development</option>
            <option value="Agriculture">Agriculture</option>
          </select>
        </div>
      </div>

      {/* Projects Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold">Project Title</th>
                <th className="p-4 uppercase text-[11px] font-bold">Category</th>
                <th className="p-4 uppercase text-[11px] font-bold">Location</th>
                <th className="p-4 uppercase text-[11px] font-bold">Status</th>
                <th className="p-4 uppercase text-[11px] font-bold">Year</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {filteredProjects.map(p => (
                <tr key={p.id} className="hover:bg-stone-50 transition">
                  <td className="p-4 font-bold text-[#103C2E]">{p.title}</td>
                  <td className="p-4 text-stone-600">{p.category}</td>
                  <td className="p-4 text-stone-600">{p.location}</td>
                  <td className="p-4">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      p.status === 'Completed' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {p.status}
                    </span>
                  </td>
                  <td className="p-4 text-stone-600">{p.year}</td>
                  <td className="p-4 text-right space-x-2 whitespace-nowrap">
                    <button
                      onClick={() => setEditingProject(p)}
                      className="inline-flex items-center gap-1 bg-emerald-50 hover:bg-[#103C2E] text-[#103C2E] hover:text-white px-3 py-1.5 rounded-xl border border-emerald-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Edit Project"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>EDIT</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(deletingId)}
                      onClick={() => handleDeleteRow(p)}
                      className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-700 text-rose-700 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-3 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Delete Project"
                    >
                      {deletingId === p.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{deletingId === p.id ? 'DELETING...' : 'DELETE'}</span>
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
        title="Select Project Site Photograph from Storage Vault"
        allowedKinds={['image']}
        defaultFolder="Projects"
        onClose={() => setVaultOpenFor(null)}
        onSelectAsset={(asset) => {
          if (vaultOpenFor === 'edit') {
            setEditingProject(prev => (prev ? { ...prev, images: [asset.url] } : null));
          } else {
            setNewProj(prev => ({ ...prev, images: [asset.url] }));
          }
          setVaultOpenFor(null);
        }}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Constituency Project"
        itemName={deleteTarget?.title}
        description="This permanently removes the project record from Supabase and cleans up any unshared managed project photos."
        confirmLabel="Delete Project"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        error={deleteError}
        onCancel={() => {
          if (!deletingId) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteProject()}
      />
    </div>
  );
};
