import React, { useState } from 'react';
import { AlertCircle, Camera, Edit, HardDrive, Plus, Search, Trash2, X } from 'lucide-react';
import { Project, ProjectStatus } from '../../types';
import { prepareAndUploadImageFile } from '../../utils/apiSync';
import { VaultAssetPickerModal } from './VaultAssetPickerModal';

interface Props {
  projects: Project[];
  onCreateProject: (project: Omit<Project, 'id'>) => Promise<boolean>;
  onUpdateProject: (project: Project) => Promise<boolean>;
  onDeleteProject: (id: string) => Promise<void>;
}

const DEFAULT_PROJECT_IMAGE =
  'https://images.unsplash.com/photo-1541888946425-d0fbb18f764c?auto=format&fit=crop&q=80&w=1000';

export const AdminProjectsTab: React.FC<Props> = ({
  projects,
  onCreateProject,
  onUpdateProject,
  onDeleteProject
}) => {
  const [showAddProj, setShowAddProj] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const [projectCategoryFilter, setProjectCategoryFilter] = useState('ALL');
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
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

  const handleProjectImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, isEdit = false) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    setUploadingPhoto(true);
    try {
      const uploaded = await prepareAndUploadImageFile(file, {
        visibility: 'public',
        category: 'admin-project',
        useAdminAuth: true
      });
      if (isEdit) {
        setEditingProject(prev => (prev ? { ...prev, images: [uploaded.url] } : null));
      } else {
        setNewProj(prev => ({ ...prev, images: [uploaded.url] }));
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload project photograph.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const today = new Date().toISOString().split('T')[0];
    const ok = await onCreateProject({
      ...newProj,
      startDate: today,
      date: today
    });
    setSaving(false);
    if (ok) {
      setShowAddProj(false);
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
    }
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject) return;
    setSaving(true);
    const ok = await onUpdateProject(editingProject);
    setSaving(false);
    if (ok) {
      setEditingProject(null);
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
              <option value="Agriculture">Agriculture</option>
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
            {uploadError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2.5 rounded-xl text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{uploadError}</span>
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
                  <img
                    src={newProj.images[0]}
                    alt="Project Preview"
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      (e.target as HTMLImageElement).src = DEFAULT_PROJECT_IMAGE;
                    }}
                  />
                </div>
                <div className="text-xs">
                  <span className="font-bold text-emerald-800 block">Photo Attached</span>
                  <span className="text-stone-500 text-[11px]">Will display on project card &amp; detailed transparency modal</span>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddProj(false)}
              className="px-4 py-2 bg-stone-100 hover:bg-stone-200 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow"
            >
              {saving ? 'Saving...' : 'Save Project'}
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
                <option value="Agriculture">Agriculture</option>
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
            {uploadError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 p-2.5 rounded-xl text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{uploadError}</span>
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

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditingProject(null)}
              className="px-5 py-2.5 bg-stone-200 hover:bg-stone-300 rounded-xl text-xs font-bold uppercase cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white rounded-xl text-xs font-bold uppercase cursor-pointer shadow"
            >
              {saving ? 'Saving...' : 'Save Changes'}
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
                      onClick={() => void onDeleteProject(p.id)}
                      className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-700 text-rose-700 hover:text-white px-3 py-1.5 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Delete Project"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>DELETE</span>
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
    </div>
  );
};
