import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Eye, Loader2, Printer, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { ProgramApplication } from '../../types';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  petitions: ProgramApplication[];
  onRefresh: () => Promise<void>;
  onReview: (petition: ProgramApplication) => void;
  onViewSlip: (petition: ProgramApplication) => void;
  onDelete: (id: string) => Promise<boolean>;
}

export const AdminPetitionsTab: React.FC<Props> = ({
  petitions,
  onRefresh,
  onReview,
  onViewSlip,
  onDelete
}) => {
  const [petitionSearchQuery, setPetitionSearchQuery] = useState('');
  const [petitionStatusFilter, setPetitionStatusFilter] = useState('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProgramApplication | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleExportPetitionsCSV = () => {
    const headers = [
      'Reference Number',
      'Applicant Name',
      'Email',
      'Phone',
      'LGA',
      'Ward/Town',
      'Petition Subject',
      'Category',
      'Status',
      'Date Submitted',
      'Grievance / Statement',
      'Public Feedback',
      'Internal Notes'
    ];
    const rows = petitions.map(p => [
      `"${p.referenceNumber}"`,
      `"${p.applicantName}"`,
      `"${p.email || ''}"`,
      `"${p.phone}"`,
      `"${p.lga || 'Yabo/Shagari'}"`,
      `"${p.wardOrTown}"`,
      `"${p.programTitle}"`,
      `"${p.programCategory || 'Constituency Petition'}"`,
      `"${p.status}"`,
      `"${p.date}"`,
      `"${(p.statement || '').replace(/"/g, '""')}"`,
      `"${(p.publicFeedback || '').replace(/"/g, '""')}"`,
      `"${(p.notes || '').replace(/"/g, '""')}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `danmaje_constituency_petitions_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSync = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setBanner(null);
    try {
      await onRefresh();
      setBanner({ type: 'success', text: 'Petitions synced from server.' });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to sync petitions.' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleDeleteRow = (petition: ProgramApplication) => {
    if (deletingId) return;
    setDeleteError(null);
    setDeleteTarget(petition);
  };

  const confirmDeletePetition = async () => {
    const petition = deleteTarget;
    if (!petition || deletingId) return;
    setDeletingId(petition.id);
    setDeleteError(null);
    setBanner(null);
    try {
      const ok = await onDelete(petition.id);
      if (ok) {
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Petition ${petition.referenceNumber} deleted successfully.` });
      } else {
        setDeleteError('Unable to delete petition. Please retry.');
      }
    } catch (err: any) {
      setDeleteError(err?.message || 'Network error while deleting petition.');
    } finally {
      setDeletingId(null);
    }
  };

  const filteredPetitions = petitions.filter(app => {
    if (petitionStatusFilter !== 'ALL' && app.status !== petitionStatusFilter) return false;
    if (petitionSearchQuery.trim()) {
      const q = petitionSearchQuery.toLowerCase();
      const match =
        app.applicantName?.toLowerCase().includes(q) ||
        app.referenceNumber?.toLowerCase().includes(q) ||
        app.phone?.toLowerCase().includes(q) ||
        app.wardOrTown?.toLowerCase().includes(q) ||
        app.programTitle?.toLowerCase().includes(q) ||
        (app.statement && app.statement.toLowerCase().includes(q));
      if (!match) return false;
    }
    return true;
  });

  const pendingCount = petitions.filter(a => a.status === 'SUBMITTED').length;
  const investigatingCount = petitions.filter(
    a => a.status === 'INITIAL REVIEW' || a.status === 'DOCUMENT VERIFICATION' || a.status === 'ELIGIBILITY ASSESSMENT'
  ).length;
  const approvedCount = petitions.filter(a => a.status === 'APPROVED').length;

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
              8. CONSTITUENCY PETITIONS &amp; SERVICE TICKETS
            </h3>
            <span className="bg-[#103C2E] text-[#D4AF37] px-2.5 py-0.5 rounded-full text-xs font-black">
              {petitions.length} Independent Petitions
            </span>
          </div>
          <p className="text-xs text-stone-500 mt-0.5">
            Dedicated docket of citizen grievances, community requests, and service petitions. Fully independent from empowerment records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={refreshing}
            onClick={() => void handleSync()}
            className="bg-white hover:bg-stone-100 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase transition"
            title="Sync freshest records from database"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Syncing...' : 'Sync Latest'}</span>
          </button>
          <button
            onClick={handleExportPetitionsCSV}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-2 shadow cursor-pointer transition uppercase"
          >
            <Download className="w-3.5 h-3.5 text-[#C6A15B]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Metrics Badges */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 bg-stone-50 rounded-2xl border border-stone-200">
          <span className="text-stone-400 text-[10px] uppercase font-bold block">Total Petitions</span>
          <strong className="text-xl font-extrabold text-[#103C2E]">{petitions.length}</strong>
          <span className="text-[11px] text-stone-500 block mt-0.5">Dedicated petitions store</span>
        </div>
        <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-200">
          <span className="text-amber-700 text-[10px] uppercase font-bold block">Pending / Logged</span>
          <strong className="text-xl font-extrabold text-amber-800">{pendingCount}</strong>
          <span className="text-[11px] text-amber-600 block mt-0.5">Awaiting committee review</span>
        </div>
        <div className="p-3.5 bg-blue-50 rounded-2xl border border-blue-200">
          <span className="text-blue-700 text-[10px] uppercase font-bold block">Under Investigation</span>
          <strong className="text-xl font-extrabold text-blue-800">{investigatingCount}</strong>
          <span className="text-[11px] text-blue-600 block mt-0.5">Fact-finding &amp; hearing</span>
        </div>
        <div className="p-3.5 bg-emerald-50 rounded-2xl border border-emerald-200">
          <span className="text-emerald-700 text-[10px] uppercase font-bold block">Upheld / Relief Committed</span>
          <strong className="text-xl font-extrabold text-emerald-800">{approvedCount}</strong>
          <span className="text-[11px] text-emerald-600 block mt-0.5">Executive action approved</span>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search by constituent name, ref #, phone, ward, or grievance..."
            value={petitionSearchQuery}
            onChange={(e) => setPetitionSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          />
        </div>

        <div className="sm:col-span-4">
          <select
            value={petitionStatusFilter}
            onChange={(e) => setPetitionStatusFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-stone-700 font-bold"
          >
            <option value="ALL">All Petition Statuses ({petitions.length})</option>
            <option value="SUBMITTED">SUBMITTED</option>
            <option value="INITIAL REVIEW">INITIAL REVIEW / INVESTIGATION</option>
            <option value="DOCUMENT VERIFICATION">DOCUMENT VERIFICATION</option>
            <option value="ELIGIBILITY ASSESSMENT">ELIGIBILITY ASSESSMENT</option>
            <option value="FINAL REVIEW">FINAL REVIEW</option>
            <option value="APPROVED">APPROVED / UPHELD</option>
            <option value="WAITLISTED">WAITLISTED / SUSPENDED</option>
            <option value="REJECTED">REJECTED / DISMISSED</option>
          </select>
        </div>
      </div>

      {/* Petitions Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold">Reference #</th>
                <th className="p-4 uppercase text-[11px] font-bold">Constituent Name</th>
                <th className="p-4 uppercase text-[11px] font-bold">Subject / Grievance</th>
                <th className="p-4 uppercase text-[11px] font-bold">Ward / LGA</th>
                <th className="p-4 uppercase text-[11px] font-bold">Stage / Status</th>
                <th className="p-4 uppercase text-[11px] font-bold">Date</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {filteredPetitions.map(app => (
                <tr key={app.id} className="hover:bg-stone-50 transition">
                  <td className="p-4 font-mono font-bold text-[#103C2E]">
                    <span className="block">{app.referenceNumber}</span>
                    <span className="inline-block mt-0.5 text-[9px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-bold">
                      Petition Record
                    </span>
                  </td>
                  <td className="p-4">
                    <strong className="text-stone-900 block font-bold">{app.applicantName}</strong>
                    <span className="text-stone-500 text-[11px] font-mono">{app.phone}</span>
                  </td>
                  <td className="p-4 max-w-xs">
                    <span className="font-bold text-[#103C2E] block truncate">{app.programTitle}</span>
                    <span className="text-stone-500 text-[11px] line-clamp-2 mt-0.5">{app.statement}</span>
                  </td>
                  <td className="p-4 text-stone-600">
                    <span className="font-semibold block">{app.wardOrTown}</span>
                    <span className="text-[10px] text-stone-400 block">{app.lga || 'Constituency'}</span>
                  </td>
                  <td className="p-4">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold inline-block ${
                      app.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
                      app.status === 'REJECTED' ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                      app.status === 'INITIAL REVIEW' ? 'bg-blue-100 text-blue-800 border border-blue-300' :
                      'bg-amber-100 text-amber-800 border border-amber-300'
                    }`}>
                      {app.status}
                    </span>
                    {app.awardGrantPackage && (
                      <span className="block text-[10px] text-emerald-700 font-bold truncate max-w-[140px] mt-1" title={app.awardGrantPackage}>
                        Action: {app.awardGrantPackage}
                      </span>
                    )}
                  </td>
                  <td className="p-4 text-stone-500 font-mono text-xs whitespace-nowrap">{app.date}</td>
                  <td className="p-4 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => onReview(app)}
                      className="inline-flex items-center gap-1 bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer uppercase shadow-xs transition"
                      title="Open Review & Decision Dossier"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>REVIEW</span>
                    </button>
                    <button
                      onClick={() => onViewSlip(app)}
                      className="inline-flex items-center gap-1 bg-stone-100 hover:bg-stone-700 text-stone-700 hover:text-white px-2.5 py-1.5 rounded-xl border border-stone-300 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Print Official Slip"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Slip</span>
                    </button>
                    <button
                      disabled={Boolean(deletingId)}
                      onClick={() => handleDeleteRow(app)}
                      className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-rose-700 hover:text-white px-2.5 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                      title="Delete Petition"
                    >
                      {deletingId === app.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{deletingId === app.id ? 'Deleting...' : 'DELETE'}</span>
                    </button>
                  </td>
                </tr>
              ))}
              {filteredPetitions.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-stone-500">
                    No petitions or service tickets found in the dedicated petition store.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Petition / Ticket"
        itemName={
          deleteTarget
            ? `${deleteTarget.applicantName} (${deleteTarget.referenceNumber})`
            : undefined
        }
        description="This permanently removes this petition ticket from Supabase and cleans up any unshared attachments."
        confirmLabel="Delete Petition"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        error={deleteError}
        onCancel={() => {
          if (!deletingId) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeletePetition()}
      />
    </div>
  );
};
