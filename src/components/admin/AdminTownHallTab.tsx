import React, { useState } from 'react';
import { MessageSquare, RefreshCw, Search, ThumbsUp, Trash2, User } from 'lucide-react';
import { TownHallTopic } from '../../types';

interface Props {
  topics: TownHallTopic[];
  onRefresh: () => void;
  onUpdateStatus: (id: string, status: TownHallTopic['status']) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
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
          onClick={onRefresh}
          className="bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Sync Town Hall Proposals</span>
        </button>
      </div>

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
          <div className="bg-white rounded-3xl border border-stone-200 p-12 text-center text-xs text-stone-500">
            No citizen Town Hall proposals match the selected filter.
          </div>
        ) : (
          filtered.map((topic) => (
            <div key={topic.id} className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm space-y-4 text-xs">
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
                    value={topic.status}
                    onChange={(e) => void onUpdateStatus(topic.id, e.target.value as TownHallTopic['status'])}
                    className="px-3 py-1.5 bg-white border border-stone-300 rounded-xl font-bold text-[#103C2E] text-xs cursor-pointer focus:outline-none focus:border-[#103C2E]"
                  >
                    <option value="Open">Open</option>
                    <option value="Under Review">Under Review</option>
                    <option value="Scheduled for Debate">Scheduled for Debate</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => void onDelete(topic.id)}
                  className="text-rose-600 hover:bg-rose-50 px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove Proposal</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
