import React, { useState } from 'react';
import { AlertCircle, Award, CheckCircle2, Download, Loader2, Printer, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { ProgramApplication } from '../../types';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  applications: ProgramApplication[];
  onRefresh: () => Promise<void>;
  onReview: (app: ProgramApplication) => void;
  onViewSlip: (app: ProgramApplication) => void;
  onViewOffer: (app: ProgramApplication) => void;
  onDelete: (id: string) => Promise<boolean>;
}

export const AdminApplicationsTab: React.FC<Props> = ({
  applications,
  onRefresh,
  onReview,
  onViewSlip,
  onViewOffer,
  onDelete
}) => {
  const [appSearchQuery, setAppSearchQuery] = useState('');
  const [appStatusFilter, setAppStatusFilter] = useState('ALL');
  const [appProgramFilter, setAppProgramFilter] = useState('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProgramApplication | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleExportCSV = () => {
    const headers = [
      'Reference Number',
      'Applicant Name',
      'Email',
      'Phone',
      'LGA',
      'Ward/Town',
      'Programme Title',
      'Category',
      'Status',
      'Date Submitted',
      'Qualifications',
      'Statement',
      'Public Feedback',
      'Internal Notes'
    ];
    const rows = applications.map(a => [
      `"${a.referenceNumber}"`,
      `"${a.applicantName}"`,
      `"${a.email || ''}"`,
      `"${a.phone}"`,
      `"${a.lga || 'Yabo/Shagari'}"`,
      `"${a.wardOrTown}"`,
      `"${a.programTitle}"`,
      `"${a.programCategory || ''}"`,
      `"${a.status}"`,
      `"${a.date}"`,
      `"${(a.qualifications || '').replace(/"/g, '""')}"`,
      `"${(a.statement || '').replace(/"/g, '""')}"`,
      `"${(a.publicFeedback || '').replace(/"/g, '""')}"`,
      `"${(a.notes || '').replace(/"/g, '""')}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `danmaje_empowerment_applications_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportJSON = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(applications, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `danmaje_applications_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleSync = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setBanner(null);
    try {
      await onRefresh();
      setBanner({ type: 'success', text: 'Applications synced from server.' });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Failed to sync applications.' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleDeleteRow = (app: ProgramApplication) => {
    if (deletingId) return;
    setDeleteError(null);
    setDeleteTarget(app);
  };

  const confirmDeleteApplication = async () => {
    const app = deleteTarget;
    if (!app || deletingId) return;
    setDeletingId(app.id);
    setDeleteError(null);
    setBanner(null);
    try {
      const ok = await onDelete(app.id);
      if (ok) {
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Application ${app.referenceNumber} deleted successfully.` });
      } else {
        setDeleteError('Unable to delete application. Please retry.');
      }
    } catch (err: any) {
      setDeleteError(err?.message || 'Network error while deleting application.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            7. EMPOWERMENT APPLICATIONS DESK ({applications.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Review submitted citizen dossiers, verify NIN, advance stages, print slips, and export data.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={refreshing}
            onClick={() => void handleSync()}
            className="bg-white hover:bg-stone-100 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'SYNCING...' : 'SYNC LATEST'}</span>
          </button>
          <button
            onClick={handleExportCSV}
            className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase"
          >
            <Download className="w-3.5 h-3.5 text-[#C6A15B]" />
            <span>EXPORT CSV</span>
          </button>
          <button
            onClick={handleExportJSON}
            className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase"
          >
            <Download className="w-3.5 h-3.5 text-[#C6A15B]" />
            <span>EXPORT JSON</span>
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

      {/* Search & Filters */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
        <div className="sm:col-span-6 relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search by applicant name, reference #, phone, or ward..."
            value={appSearchQuery}
            onChange={(e) => setAppSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          />
        </div>

        <div className="sm:col-span-3">
          <select
            value={appStatusFilter}
            onChange={(e) => setAppStatusFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          >
            <option value="ALL">All Statuses</option>
            <option value="SUBMITTED">SUBMITTED</option>
            <option value="INITIAL REVIEW">INITIAL REVIEW</option>
            <option value="DOCUMENT VERIFICATION">DOCUMENT VERIFICATION</option>
            <option value="ELIGIBILITY ASSESSMENT">ELIGIBILITY ASSESSMENT</option>
            <option value="FINAL REVIEW">FINAL REVIEW</option>
            <option value="APPROVED">APPROVED</option>
            <option value="WAITLISTED">WAITLISTED</option>
            <option value="REJECTED">REJECTED</option>
          </select>
        </div>

        <div className="sm:col-span-3">
          <select
            value={appProgramFilter}
            onChange={(e) => setAppProgramFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          >
            <option value="ALL">All Programmes</option>
            {Array.from(new Set(applications.map(a => a.programTitle))).map((title, i) => (
              <option key={i} value={title}>{title}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Applications Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#103C2E] text-white">
                <th className="p-4 uppercase text-[11px] font-bold">Reference #</th>
                <th className="p-4 uppercase text-[11px] font-bold">Applicant Details</th>
                <th className="p-4 uppercase text-[11px] font-bold">Programme</th>
                <th className="p-4 uppercase text-[11px] font-bold">Ward / LGA</th>
                <th className="p-4 uppercase text-[11px] font-bold">Stage / Status</th>
                <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200">
              {applications
                .filter(app => {
                  const q = appSearchQuery.toLowerCase();
                  const matchesSearch =
                    !appSearchQuery ||
                    (app.referenceNumber || '').toLowerCase().includes(q) ||
                    (app.applicantName || '').toLowerCase().includes(q) ||
                    (app.phone || '').toLowerCase().includes(q) ||
                    (app.wardOrTown || '').toLowerCase().includes(q);
                  const matchesProgram = appProgramFilter === 'ALL' || app.programTitle === appProgramFilter;
                  const matchesStatus = appStatusFilter === 'ALL' || app.status === appStatusFilter;
                  return matchesSearch && matchesProgram && matchesStatus;
                })
                .map(app => (
                  <tr key={app.id} className="hover:bg-stone-50 transition">
                    <td className="p-4">
                      <strong className="font-mono text-xs font-black text-[#103C2E] block">
                        {app.referenceNumber}
                      </strong>
                      <span className="text-[10px] text-stone-400 font-mono">{app.date}</span>
                    </td>
                    <td className="p-4">
                      <strong className="text-[#103C2E] block text-sm">{app.applicantName}</strong>
                      <span className="text-[11px] text-stone-500">{app.phone}</span>
                    </td>
                    <td className="p-4 text-stone-700 font-medium">{app.programTitle}</td>
                    <td className="p-4 text-stone-600">{app.wardOrTown}</td>
                    <td className="p-4">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                        app.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' :
                        app.status === 'REJECTED' ? 'bg-rose-100 text-rose-800' :
                        'bg-amber-100 text-amber-800'
                      }`}>
                        {app.status}
                      </span>
                    </td>
                    <td className="p-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => onReview(app)}
                        className="inline-flex items-center gap-1 bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer uppercase shadow-xs transition"
                      >
                        <span>Review Dossier</span>
                      </button>
                      <button
                        onClick={() => onViewSlip(app)}
                        className="inline-flex items-center gap-1 bg-stone-100 hover:bg-stone-700 text-stone-700 hover:text-white px-2.5 py-1.5 rounded-xl border border-stone-300 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Print Official Slip"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Slip</span>
                      </button>
                      {app.status === 'APPROVED' && (
                        <button
                          onClick={() => onViewOffer(app)}
                          className="inline-flex items-center gap-1 bg-gradient-to-r from-[#D4AF37] to-[#B38F44] text-[#09291F] px-2.5 py-1.5 rounded-xl transition-all shadow-xs cursor-pointer text-xs font-black uppercase"
                          title="View Official Congratulation Offer"
                        >
                          <Award className="w-3.5 h-3.5" />
                          <span>Offer</span>
                        </button>
                      )}
                      <button
                        disabled={Boolean(deletingId)}
                        onClick={() => handleDeleteRow(app)}
                        className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-600 disabled:opacity-50 disabled:cursor-not-allowed text-rose-700 hover:text-white px-2.5 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                        title="Delete Submission"
                      >
                        {deletingId === app.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>{deletingId === app.id ? 'Deleting...' : 'Delete'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Programme Application"
        itemName={
          deleteTarget
            ? `${deleteTarget.applicantName} (${deleteTarget.referenceNumber})`
            : undefined
        }
        description="This permanently removes this empowerment application and cleans up any unshared uploaded credential or passport files."
        confirmLabel="Delete Application"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        error={deleteError}
        onCancel={() => {
          if (!deletingId) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteApplication()}
      />
    </div>
  );
};
