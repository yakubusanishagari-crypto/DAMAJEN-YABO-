import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { ContactSubmission } from '../../types';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  contacts: ContactSubmission[];
  onRefresh: () => Promise<void>;
  onUpdateStatus: (id: string, status: ContactSubmission['status']) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

const NEXT_STATUS: Record<ContactSubmission['status'], ContactSubmission['status']> = {
  Unread: 'In Progress',
  'In Progress': 'Resolved',
  Resolved: 'Unread'
};

export const AdminEnquiriesTab: React.FC<Props> = ({
  contacts,
  onRefresh,
  onUpdateStatus,
  onDelete
}) => {
  const [enquirySearch, setEnquirySearch] = useState('');
  const [enquiryCategoryFilter, setEnquiryCategoryFilter] = useState('ALL');
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ContactSubmission | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleSync = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setBanner(null);
    try {
      await onRefresh();
      setBanner({ type: 'success', text: 'Enquiries synced from server.' });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Unable to sync enquiries.' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleCycleStatus = async (id: string, nextStatus: ContactSubmission['status']) => {
    if (busyKey) return;
    setBusyKey(`${id}:STATUS`);
    setBanner(null);
    try {
      const ok = await onUpdateStatus(id, nextStatus);
      setBanner(
        ok
          ? { type: 'success', text: `Enquiry status updated to ${nextStatus}.` }
          : { type: 'error', text: 'Unable to update enquiry status. Please retry.' }
      );
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'Network error updating enquiry status.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteRow = (contact: ContactSubmission) => {
    if (busyKey) return;
    setDeleteError(null);
    setDeleteTarget(contact);
  };

  const confirmDeleteEnquiry = async () => {
    const contact = deleteTarget;
    if (!contact || busyKey) return;
    setBusyKey(`${contact.id}:DELETE`);
    setDeleteError(null);
    setBanner(null);
    try {
      const ok = await onDelete(contact.id);
      if (ok) {
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Enquiry from "${contact.name}" deleted.` });
      } else {
        setDeleteError('Unable to delete enquiry. Please retry.');
      }
    } catch (err: any) {
      setDeleteError(err?.message || 'Network error deleting enquiry.');
    } finally {
      setBusyKey(null);
    }
  };

  const filteredContacts = contacts.filter(c => {
    const q = enquirySearch.toLowerCase();
    const matchesSearch =
      !enquirySearch ||
      (c.name || '').toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q) ||
      (c.message || '').toLowerCase().includes(q);
    const matchesCategory = enquiryCategoryFilter === 'ALL' || c.category === enquiryCategoryFilter;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            10. CITIZEN ENQUIRIES &amp; MESSAGES ({contacts.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Constituency messages, community petitions, project requests, and feedback submitted through the official portal.
          </p>
        </div>
        <button
          disabled={refreshing}
          onClick={() => void handleSync()}
          className="bg-white hover:bg-stone-100 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer uppercase"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Syncing...' : 'Sync Latest'}</span>
        </button>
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

      {/* Enquiries Search */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200 shadow-sm grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search enquiries by sender name, email, phone, or content..."
            value={enquirySearch}
            onChange={(e) => setEnquirySearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          />
        </div>
        <div className="sm:col-span-4">
          <select
            value={enquiryCategoryFilter}
            onChange={(e) => setEnquiryCategoryFilter(e.target.value)}
            className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
          >
            <option value="ALL">All Categories</option>
            <option value="General Inquiry">General Inquiry</option>
            <option value="Project Support">Project Support</option>
            <option value="Community Issue">Community Issue</option>
            <option value="Empowerment Inquiry">Empowerment Inquiry</option>
            <option value="Media Request">Media Request</option>
          </select>
        </div>
      </div>

      {/* Enquiries Cards Grid */}
      <div className="space-y-4">
        {filteredContacts.map(c => (
          <div key={c.id} className="bg-white p-6 rounded-3xl shadow-sm border border-stone-200 space-y-3">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <strong className="text-base font-bold text-[#103C2E] block">{c.name}</strong>
                <span className="text-xs text-stone-500 font-medium">{c.email} • {c.phone}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#103C2E]/10 text-[#103C2E]">
                  {c.category}
                </span>
                <button
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleCycleStatus(c.id, NEXT_STATUS[c.status] || 'Resolved')}
                  className={`px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition inline-flex items-center gap-1 ${
                    c.status === 'Resolved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : c.status === 'In Progress'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                  title="Click to cycle status"
                >
                  {busyKey === `${c.id}:STATUS` && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>{c.status || 'Unread'}</span>
                </button>
                <span className="text-xs text-stone-400 font-mono">{c.date}</span>
                <button
                  disabled={Boolean(busyKey)}
                  onClick={() => handleDeleteRow(c)}
                  className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-600 disabled:opacity-50 disabled:cursor-not-allowed text-rose-700 hover:text-white px-2.5 py-2 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                  title="Delete Enquiry"
                >
                  {busyKey === `${c.id}:DELETE` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>{busyKey === `${c.id}:DELETE` ? 'Deleting...' : 'Delete'}</span>
                </button>
              </div>
            </div>
            <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 text-xs sm:text-sm text-stone-700 leading-relaxed">
              "{c.message}"
            </div>
          </div>
        ))}

        {filteredContacts.length === 0 && (
          <div className="bg-white p-12 rounded-3xl border border-stone-200 text-center text-stone-500 text-xs">
            No citizen enquiries matched your filter.
          </div>
        )}
      </div>

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Delete Citizen Enquiry"
        itemName={deleteTarget ? `${deleteTarget.name} (${deleteTarget.category})` : undefined}
        description="This permanently deletes this enquiry submission from Supabase."
        confirmLabel="Delete Enquiry"
        loading={Boolean(deleteTarget && busyKey === `${deleteTarget.id}:DELETE`)}
        error={deleteError}
        onCancel={() => {
          if (!busyKey) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteEnquiry()}
      />
    </div>
  );
};
