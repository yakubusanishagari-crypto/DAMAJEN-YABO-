import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, MessageSquare, RefreshCw, Search, ThumbsUp, Trash2, User, X } from 'lucide-react';
import { TownHallTopic } from '../../types';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  topics: TownHallTopic[];
  onRefresh: () => Promise<void> | void;
  onUpdateStatus: (id: string, status: TownHallTopic['status']) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

export const AdminTownHallTab: React.FC<Props> = ({
  topics,
  onRefresh,
  onUpdateStatus,
  onDelete,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TownHallTopic['status']>('ALL');
  const [expandedCommentsId, setExpandedCommentsId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TownHallTopic | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleSync = async () => {
    if (refreshing) return;
    setBanner(null);
    setRefreshing(true);
    try {
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Unable to sync Town Hall proposals.' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleStatusChange = async (topic: TownHallTopic, status: TownHallTopic['status']) => {
    if (busyKey) return;
    setBanner(null);
    setBusyKey(`status:${topic.id}`);
    try {
      const ok = await onUpdateStatus(topic.id, status);
      if (ok) {
        setBanner({ type: 'success', text: `Proposal status updated to "${status}".` });
      } else {
        setBanner({ type: 'error', text: `Failed to update status for "${topic.title}".` });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update proposal status.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteRow = (topic: TownHallTopic) => {
    if (busyKey) return;
    setDeleteError(null);
    setDeleteTarget(topic);
  };

  const confirmDeleteTopic = async () => {
    const topic = deleteTarget;
    if (!topic || busyKey) return;
    setDeleteError(null);
    setBanner(null);
    setBusyKey(`del:${topic.id}`);
    try {
      const ok = await onDelete(topic.id);
      if (ok) {
        if (expandedCommentsId === topic.id) setExpandedCommentsId(null);
        setDeleteTarget(null);
        setBanner({ type: 'success', text: `Proposal "${topic.title}" and its comments were removed.` });
      } else {
        setDeleteError(`Failed to remove "${topic.title}".`);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to remove proposal.');
    } finally {
      setBusyKey(null);
    }
  };

  const filtered = topics.filter((t) => {
    const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.author.toLowerCase().includes(q) ||
      t.category.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const openCount = topics.filter((t) => t.status === 'Open').length;

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            11. Town Hall Proposals &amp; Civic Forum ({topics.length})
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Review citizen-submitted development proposals, prioritize topics for legislative debate, and inspect community comments ({openCount} currently Open).
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleSync()}
          className="bg-stone-100 hover:bg-stone-200 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer self-start sm:self-auto transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Syncing...' : 'Sync Town Hall Proposals'}</span>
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

      {/* Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-stone-200">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-2.5" />
          <input
            type="text"
            placeholder="Search by proposal title, author, or category..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E]"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(['ALL', 'Open', 'Under Review', 'Scheduled for Debate'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                statusFilter === status
                  ? 'bg-[#103C2E] text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
              }`}
            >
              {status === 'ALL' ? 'All Proposals' : status}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-xs text-stone-500">
            No citizen Town Hall proposals match the selected filter.
          </div>
        ) : (
          filtered.map((topic) => (
            <div key={topic.id} className="bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 shadow-sm space-y-3.5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-stone-100 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-900 border border-emerald-200 font-bold text-[10px] uppercase">
                      {topic.category}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-md font-bold text-[10px] uppercase ${
                        topic.status === 'Scheduled for Debate'
                          ? 'bg-[#103C2E] text-[#D4AF37]'
                          : topic.status === 'Under Review'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {topic.status}
                    </span>
                  </div>
                  <h4 className="font-['Manrope'] font-extrabold text-base text-[#103C2E]">
                    {topic.title}
                  </h4>
                  <div className="text-[11px] text-stone-500 flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3.5 h-3.5 text-[#C6A15B]" />
                      Submitted by <strong>{topic.author}</strong>
                    </span>
                    <span className="font-mono tabular-nums">{topic.date}</span>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="px-3 py-1.5 bg-stone-50 rounded-xl border border-stone-200 flex items-center gap-1.5 font-bold text-[#103C2E] tabular-nums">
                    <ThumbsUp className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{topic.votes || 0} Votes</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedCommentsId(expandedCommentsId === topic.id ? null : topic.id)}
                    className="px-3 py-1.5 bg-stone-50 hover:bg-stone-100 rounded-xl border border-stone-200 flex items-center gap-1.5 font-bold text-[#103C2E] cursor-pointer tabular-nums"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-[#C6A15B]" />
                    <span>{topic.commentsCount ?? (topic.comments || []).length} Comments</span>
                  </button>
                </div>
              </div>

              <p className="text-stone-700 leading-relaxed bg-stone-50/70 p-3.5 rounded-2xl border border-stone-200/80">
                {topic.description}
              </p>

              {expandedCommentsId === topic.id && (
                <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 space-y-2.5">
                  <strong className="text-[11px] font-bold uppercase text-[#103C2E] block">
                    Constituent Deliberations ({(topic.comments || []).length})
                  </strong>
                  {(topic.comments || []).length === 0 ? (
                    <p className="text-stone-500 text-[11px]">No constituent comments recorded on this proposal yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-52 overflow-y-auto">
                      {(topic.comments || []).map((c) => (
                        <div key={c.id} className="bg-white p-2.5 rounded-xl border border-stone-200">
                          <div className="flex items-center justify-between text-[11px] mb-0.5">
                            <strong className="text-[#103C2E]">{c.author}</strong>
                            <span className="font-mono text-stone-400">{c.date}</span>
                          </div>
                          <p className="text-stone-700 text-[11px]">{c.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-bold text-stone-500 uppercase">Moderation Status:</label>
                  <select
                    disabled={busyKey === `status:${topic.id}`}
                    value={topic.status}
                    onChange={(e) => void handleStatusChange(topic, e.target.value as TownHallTopic['status'])}
                    className="px-3 py-1.5 bg-white border border-stone-300 rounded-xl font-bold text-[#103C2E] text-xs cursor-pointer focus:outline-none focus:border-[#103C2E] disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="Open">Open</option>
                    <option value="Under Review">Under Review</option>
                    <option value="Scheduled for Debate">Scheduled for Debate</option>
                  </select>
                  {busyKey === `status:${topic.id}` && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#103C2E]" />
                  )}
                </div>

                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => handleDeleteRow(topic)}
                  className="text-rose-600 hover:bg-rose-50 disabled:opacity-60 disabled:cursor-not-allowed px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer transition"
                >
                  {busyKey === `del:${topic.id}` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>{busyKey === `del:${topic.id}` ? 'Removing...' : 'Remove Proposal'}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        title="Remove Town Hall Proposal"
        itemName={deleteTarget?.title}
        description="This permanently removes this Town Hall proposal and all constituent comments linked to it from Supabase."
        confirmLabel="Remove Proposal"
        loading={Boolean(deleteTarget && busyKey === `del:${deleteTarget.id}`)}
        error={deleteError}
        onCancel={() => {
          if (!busyKey) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteTopic()}
      />
    </div>
  );
};
