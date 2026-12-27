import React, { useState, useEffect } from 'react';
import { MessageSquare, ThumbsUp, User, ShieldCheck, Clock, AlertCircle, RefreshCw, X } from 'lucide-react';
import { TownHallTopic } from '../types';
import {
  fetchTownHallTopics,
  createTownHallTopic,
  voteTownHallTopic,
  addTownHallComment,
} from '../utils/apiSync';

interface Props {
  currentLang: string;
}

export const TownHallWidget: React.FC<Props> = ({ currentLang: _currentLang }) => {
  const [topics, setTopics] = useState<TownHallTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [votedTopics, setVotedTopics] = useState<Record<string, boolean>>({});
  const [votingId, setVotingId] = useState<string | null>(null);
  const [showNewTopicModal, setShowNewTopicModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('Water & Infrastructure');
  const [newDesc, setNewDesc] = useState('');
  const [newAuthor, setNewAuthor] = useState('');
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [createError, setCreateError] = useState('');

  const [activeCommentTopicId, setActiveCommentTopicId] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [commentError, setCommentError] = useState('');

  const loadTopics = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await fetchTownHallTopics();
      setTopics(Array.isArray(data) ? data : []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to Town Hall backend.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTopics();
  }, []);

  const handleVote = async (topicId: string) => {
    if (votedTopics[topicId] || votingId === topicId) return;
    setVotingId(topicId);
    try {
      const updatedTopic = await voteTownHallTopic(topicId);
      setTopics(prev => prev.map(t => (t.id === topicId ? updatedTopic : t)));
      setVotedTopics(prev => ({ ...prev, [topicId]: true }));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to record vote.');
    } finally {
      setVotingId(null);
    }
  };

  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newAuthor.trim() || !newDesc.trim()) return;
    setCreatingTopic(true);
    setCreateError('');
    try {
      const created = await createTownHallTopic({
        title: newTitle.trim(),
        category: newCategory,
        description: newDesc.trim(),
        author: newAuthor.trim(),
      });
      setTopics(prev => [created, ...prev]);
      setShowNewTopicModal(false);
      setNewTitle('');
      setNewDesc('');
      setNewAuthor('');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to publish Town Hall proposal.');
    } finally {
      setCreatingTopic(false);
    }
  };

  const handleAddComment = async (topicId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || !commentAuthor.trim()) return;
    setPostingComment(true);
    setCommentError('');
    try {
      const updatedTopic = await addTownHallComment(topicId, {
        author: commentAuthor.trim(),
        text: commentText.trim(),
      });
      setTopics(prev => prev.map(t => (t.id === topicId ? updatedTopic : t)));
      setCommentText('');
      setCommentAuthor('');
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : 'Unable to post comment.');
    } finally {
      setPostingComment(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-10 space-y-8 animate-fadeIn">
      {/* Banner */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0A261E] text-white rounded-3xl p-6 sm:p-12 shadow-2xl space-y-4 border border-emerald-500/30 relative overflow-hidden">
        <div className="flex items-center gap-3">
          <span className="inline-block text-xs font-extrabold uppercase tracking-widest text-emerald-200 bg-emerald-900/60 px-3 py-1 rounded-full border border-emerald-500/40">
            Constituency Town Hall & Civic Debate
          </span>
        </div>
        <h1 className="text-2xl sm:text-4xl font-extrabold font-['Manrope'] text-white leading-tight">
          COMMUNITY PRIORITY VOTING & TOWN HALL FORUM
        </h1>
        <p className="text-stone-300 text-sm sm:text-base max-w-2xl leading-relaxed font-light">
          Participate directly in legislative priority setting. Vote on constituency projects, submit town hall discussion topics, and deliberate with fellow citizens of Yabo and Shagari.
        </p>
        <div className="pt-2">
          <button
            onClick={() => {
              setCreateError('');
              setShowNewTopicModal(true);
            }}
            className="bg-white hover:bg-emerald-50 text-[#09291F] font-bold px-6 py-3.5 rounded-xl text-xs uppercase shadow-lg transition cursor-pointer flex items-center gap-2 border border-emerald-400"
          >
            <MessageSquare className="w-4 h-4 text-[#103C2E]" />
            <span>SUBMIT NEW TOWN HALL PROPOSAL</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadTopics()}
            className="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 font-bold uppercase cursor-pointer inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {loading && topics.length === 0 && (
        <div className="bg-white rounded-3xl p-8 text-center text-stone-500 text-sm border border-stone-200">
          Loading constituency proposals from backend...
        </div>
      )}

      {/* New Topic Full-Screen View */}
      {showNewTopicModal && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          {/* Top Full-Screen Header */}
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-3xl mx-auto w-full flex items-center justify-between gap-4">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#C6A15B] block">
                  Constituency Town Hall Forum
                </span>
                <h3 className="font-['Manrope'] font-extrabold text-base sm:text-lg uppercase">
                  Submit Town Hall Proposal
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNewTopicModal(false)}
                className="bg-white/10 hover:bg-rose-700 text-white px-3 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition cursor-pointer min-h-[38px] inline-flex items-center gap-1.5"
                aria-label="Close Town Hall Proposal Form"
              >
                <span>Close</span>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Form Body */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">
            <form
              id="townhall-proposal-form"
              onSubmit={handleCreateTopic}
              className="max-w-3xl mx-auto w-full bg-white rounded-2xl border border-stone-200 shadow-sm p-6 sm:p-10 space-y-6 text-sm"
            >
              {createError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Your Full Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Malam Aminu Yabo"
                  value={newAuthor}
                  onChange={(e) => setNewAuthor(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Proposal Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Construction of Primary Healthcare Center"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-bold focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-bold focus:outline-none focus:border-[#103C2E]"
                >
                  <option value="Water & Infrastructure">Water & Infrastructure</option>
                  <option value="Youth Empowerment">Youth Empowerment</option>
                  <option value="Education">Education</option>
                  <option value="Healthcare">Healthcare</option>
                  <option value="Agriculture">Agriculture</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Detailed Description *</label>
                <textarea
                  rows={6}
                  required
                  placeholder="Explain the community benefit and urgency of this proposal..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:border-[#103C2E]"
                ></textarea>
              </div>
            </form>
          </div>

          {/* Sticky Bottom Action Bar */}
          <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
            <div className="max-w-3xl mx-auto w-full flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowNewTopicModal(false)}
                className="bg-stone-100 hover:bg-stone-200 text-stone-700 px-5 py-2.5 rounded-xl text-xs font-bold uppercase cursor-pointer min-h-[42px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="townhall-proposal-form"
                disabled={creatingTopic}
                className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-6 py-2.5 rounded-xl text-xs font-bold uppercase shadow cursor-pointer min-h-[42px]"
              >
                {creatingTopic ? 'Publishing...' : 'Publish Proposal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Topics List */}
      <div className="grid grid-cols-1 gap-6">
        {topics.map(topic => (
          <div key={topic.id} className="bg-white rounded-3xl p-6 sm:p-8 shadow-xl border border-stone-200/80 space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div className="flex items-center gap-2.5">
                <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase px-3 py-1 rounded-full border border-emerald-300">
                  {topic.category}
                </span>
                <span className="bg-stone-100 text-stone-700 text-[10px] font-bold px-3 py-1 rounded-full">
                  Status: {topic.status}
                </span>
              </div>
              <div className="flex items-center gap-2 text-stone-500 text-xs">
                <User className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>{topic.author}</span>
                <span>•</span>
                <Clock className="w-3.5 h-3.5 text-stone-400" />
                <span>{topic.date}</span>
              </div>
            </div>

            <h3 className="font-['Manrope'] font-extrabold text-xl sm:text-2xl text-[#103C2E]">
              {topic.title}
            </h3>

            <p className="text-stone-700 text-sm leading-relaxed font-light">
              {topic.description}
            </p>

            {/* Vote and Comments Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-stone-100">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => handleVote(topic.id)}
                  disabled={votedTopics[topic.id] || votingId === topic.id}
                  className={`px-5 py-2.5 rounded-xl font-bold text-xs uppercase flex items-center gap-2 transition cursor-pointer shadow-sm ${
                    votedTopics[topic.id]
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : 'bg-[#103C2E] hover:bg-[#09291F] text-white'
                  }`}
                >
                  <ThumbsUp className="w-4 h-4 text-[#D4AF37]" />
                  <span>{votedTopics[topic.id] ? 'Voted!' : 'Support / Vote'} ({topic.votes})</span>
                </button>

                <button
                  onClick={() => setActiveCommentTopicId(activeCommentTopicId === topic.id ? null : topic.id)}
                  className="bg-stone-100 hover:bg-stone-200 text-stone-800 px-4 py-2.5 rounded-xl font-bold text-xs uppercase flex items-center gap-1.5 transition cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-stone-600" />
                  <span>Discussion ({topic.commentsCount})</span>
                </button>
              </div>
            </div>

            {/* Comments Section Drawer */}
            {activeCommentTopicId === topic.id && (
              <div className="pt-4 border-t border-stone-200 space-y-4 animate-fadeIn">
                <h4 className="font-bold text-xs text-[#103C2E] uppercase">Constituent Deliberations & Comments</h4>

                <form onSubmit={(e) => handleAddComment(topic.id, e)} className="space-y-3 bg-stone-50 p-4 rounded-2xl border border-stone-200">
                  {commentError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{commentError}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Your Name (e.g. Ibrahim Yabo)"
                      value={commentAuthor}
                      onChange={(e) => setCommentAuthor(e.target.value)}
                      className="px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs"
                    />
                  </div>
                  <textarea
                    rows={2}
                    required
                    placeholder="Write your contribution or feedback..."
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs"
                  ></textarea>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={postingComment}
                      className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold uppercase shadow cursor-pointer"
                    >
                      {postingComment ? 'Posting...' : 'Post Comment'}
                    </button>
                  </div>
                </form>

                <div className="space-y-3">
                  {topic.comments.length === 0 ? (
                    <p className="text-xs text-stone-500 italic">No comments yet. Be the first constituent to contribute to this discussion.</p>
                  ) : (
                    topic.comments.map(c => (
                      <div key={c.id} className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <strong className="text-[#103C2E] font-bold">{c.author}</strong>
                            {c.isVerifiedConstituent && (
                              <span className="bg-emerald-100 text-emerald-800 text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                <ShieldCheck className="w-3 h-3 text-emerald-600" />
                                Verified Constituent
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-stone-400 font-mono">{c.date}</span>
                        </div>
                        <p className="text-stone-700">{c.text}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
