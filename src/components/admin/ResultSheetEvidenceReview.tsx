import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck, FileText, Loader2, Search, ShieldCheck, X, XCircle, ZoomIn, Eye } from 'lucide-react';
import { PollingUnitAgentLink, ElectionReport } from '../../types';
import { reviewAdminEc8aApi } from '../../utils/electionApi';
import { ProtectedImage } from '../ProtectedImage';

interface Props {
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
  agents: PollingUnitAgentLink[];
}

export const ResultSheetEvidenceReview: React.FC<Props> = ({ electionReports, setElectionReports }) => {
  const [selectedReport, setSelectedReport] = useState<ElectionReport | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [pendingDecision, setPendingDecision] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [lastFailedDecision, setLastFailedDecision] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const openReviewModal = (rep: ElectionReport) => {
    setActionError(null);
    setLastFailedDecision(null);
    setReviewNote('');
    setSelectedReport(rep);
  };

  const reportsWithEvidence = electionReports.filter(r => r.ec8aPhotoUrl);

  const filteredReports = reportsWithEvidence.filter(r => 
    (r.pollingUnitName || '').toLowerCase().includes(searchFilter.toLowerCase()) ||
    (r.pollingUnitCode || '').toLowerCase().includes(searchFilter.toLowerCase()) ||
    (r.agentName || '').toLowerCase().includes(searchFilter.toLowerCase())
  );

  const submitEvidenceDecision = async (reportId: string, decision: 'APPROVED' | 'REJECTED') => {
    if (submittingDecision) return;
    setActionError(null);
    setActionSuccess(null);
    setLastFailedDecision(null);
    setSubmittingDecision(true);
    setPendingDecision(decision);
    try {
      const fallbackNote =
        decision === 'APPROVED'
          ? 'Evidence approved by Chief Reviewer.'
          : 'Evidence rejected due to discrepancy or blurriness.';
      const updatedReport = await reviewAdminEc8aApi(
        reportId,
        decision,
        reviewNote.trim() || fallbackNote
      );
      setElectionReports((prev) => prev.map((r) => (r.id === reportId ? updatedReport : r)));
      setActionSuccess(
        `Form EC8A evidence for ${updatedReport.pollingUnitName || 'polling unit'} marked ${decision}.`
      );
      setSelectedReport(null);
      setReviewNote('');
    } catch (err: any) {
      setLastFailedDecision(decision);
      setActionError(
        err?.message ||
          `Unable to ${decision === 'APPROVED' ? 'approve' : 'reject'} Form EC8A evidence. Please try again.`
      );
    } finally {
      setSubmittingDecision(false);
      setPendingDecision(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-3xl border border-stone-200 shadow-sm">
        <div>
          <span className="text-[10px] font-black uppercase tracking-widest text-[#D4AF37] bg-[#09291F] px-3 py-1 rounded-full border border-[#C6A15B]/30">
            CHIEF AUDITOR OVERSIGHT
          </span>
          <h2 className="font-['Manrope'] font-black text-xl text-[#103C2E] uppercase mt-2">
            Result Sheet Evidence Review (Form EC8A)
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            Review uploaded polling unit result sheet photographs, compare agent vote tallies, and approve or reject authenticity.
          </p>
        </div>

        <div className="w-full sm:w-72">
          <div className="relative">
            <Search className="absolute left-3.5 top-3 w-4 h-4 text-stone-400" />
            <input
              type="text"
              placeholder="Search polling unit or agent..."
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E]"
            />
          </div>
        </div>
      </div>

      {actionSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3.5 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button type="button" onClick={() => setActionSuccess(null)} className="p-1 cursor-pointer hover:opacity-70 transition" aria-label="Dismiss message">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {reportsWithEvidence.length === 0 ? (
        <div className="bg-white p-8 rounded-2xl border border-stone-200 text-center text-stone-400 text-xs">
          No Form EC8A photographic evidence has been uploaded by agents yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredReports.map(rep => (
            <div key={rep.id} className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden flex flex-col justify-between">
              <div className="relative h-48 bg-stone-900 overflow-hidden group cursor-pointer" onClick={() => openReviewModal(rep)}>
                <ProtectedImage src={rep.ec8aPhotoUrl} viewerRole="admin" alt="EC8A" className="w-full h-full object-cover group-hover:scale-105 transition duration-300" fallbackText="Loading EC8A..." />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2 text-white font-bold text-xs">
                  <ZoomIn className="w-5 h-5" />
                  <span>Inspect Photograph</span>
                </div>
                <span className={`absolute top-3 right-3 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  rep.evidenceVerifiedStatus === 'APPROVED' ? 'bg-emerald-600 text-white' :
                  rep.evidenceVerifiedStatus === 'REJECTED' ? 'bg-rose-600 text-white' : 'bg-amber-500 text-stone-950'
                }`}>
                  {rep.evidenceVerifiedStatus || 'PENDING_REVIEW'}
                </span>
              </div>

              <div className="p-5 space-y-3 flex-1 flex flex-col justify-between text-xs">
                <div className="space-y-1">
                  <h4 className="font-bold text-[#103C2E] text-sm line-clamp-1">{rep.pollingUnitName}</h4>
                  <span className="text-[11px] text-stone-500 block">Ward: {rep.ward} • LGA: {rep.localGovernment}</span>
                  <span className="text-[10px] text-stone-400 font-mono block">Code: {rep.pollingUnitCode}</span>
                </div>

                <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 space-y-1 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-stone-500">Danmaje Votes:</span>
                    <strong className="text-emerald-700">{rep.danmajeVotes}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-500">Opponent Votes:</span>
                    <strong className="text-rose-700">{rep.opponentVotes}</strong>
                  </div>
                  <div className="flex justify-between border-t border-stone-200 pt-1">
                    <span className="text-stone-500">Accredited / Valid:</span>
                    <span>{rep.totalAccreditedVoters} / {rep.totalValidVotes}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openReviewModal(rep)}
                  className="w-full bg-[#103C2E] hover:bg-[#09291F] text-white py-2.5 rounded-xl font-bold uppercase tracking-wider transition cursor-pointer"
                >
                  Review Evidence & Verify
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Review Full-Screen View */}
      {selectedReport && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-5xl mx-auto w-full flex justify-between items-center gap-4">
              <div>
                <h3 className="font-['Manrope'] font-black text-base sm:text-lg text-white uppercase">
                  Form EC8A Document Review &amp; Audit
                </h3>
                <span className="text-xs text-emerald-200">Polling Unit: {selectedReport.pollingUnitName}</span>
              </div>
              <button
                onClick={() => setSelectedReport(null)}
                className="bg-white/10 hover:bg-rose-700 text-white px-3 py-2 rounded-xl text-xs font-bold cursor-pointer transition inline-flex items-center gap-1.5"
              >
                <span>Close</span>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
            <div className="max-w-5xl mx-auto w-full bg-white rounded-2xl p-4 sm:p-6 shadow-sm border border-[#C6A15B]/60">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Photo Zoom View */}
                <div className="bg-stone-900 rounded-2xl overflow-hidden flex items-center justify-center min-h-[240px] sm:min-h-[320px] max-h-[60vh]">
                  <ProtectedImage src={selectedReport.ec8aPhotoUrl} viewerRole="admin" alt="EC8A Full" className="w-full h-full object-contain" fallbackText="Loading EC8A Photograph..." />
                </div>

                {/* Vote Comparison & Audit Actions */}
                <div className="space-y-4 text-xs">
                  <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-2">
                    <h4 className="font-bold text-[#103C2E] uppercase text-xs">Agent Transmitted Figures</h4>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>Registered: <strong>{selectedReport.totalRegisteredVoters}</strong></div>
                      <div>Accredited: <strong>{selectedReport.totalAccreditedVoters}</strong></div>
                      <div>Valid Votes: <strong className="text-emerald-700">{selectedReport.totalValidVotes}</strong></div>
                      <div>Rejected: <strong className="text-rose-700">{selectedReport.rejectedVotes}</strong></div>
                      <div>Danmaje Votes: <strong className="text-emerald-800 font-bold">{selectedReport.danmajeVotes}</strong></div>
                      <div>Opponent Votes: <strong className="text-rose-800 font-bold">{selectedReport.opponentVotes}</strong></div>
                    </div>
                    {selectedReport.notes && (
                      <div className="pt-2 border-t border-stone-200 text-[11px] text-stone-600">
                        <strong>Agent Notes:</strong> {selectedReport.notes}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-bold text-[#103C2E] uppercase">Reviewer Audit Notes / Reason for Decision</label>
                    <textarea
                      rows={4}
                      placeholder="Enter verification comments, discrepancy remarks, or approval authorization..."
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E] resize-none"
                    ></textarea>
                  </div>

                  {actionError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>{actionError}</span>
                      </div>
                      {lastFailedDecision && (
                        <button
                          type="button"
                          disabled={submittingDecision}
                          onClick={() => void submitEvidenceDecision(selectedReport.id, lastFailedDecision)}
                          className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-lg font-bold text-[11px] shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex gap-3 pt-2">
                    <button
                      type="button"
                      disabled={submittingDecision}
                      onClick={() => void submitEvidenceDecision(selectedReport.id, 'APPROVED')}
                      className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white py-3.5 rounded-xl font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow disabled:opacity-60 disabled:cursor-not-allowed transition"
                    >
                      {pendingDecision === 'APPROVED' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>{pendingDecision === 'APPROVED' ? 'Approving...' : 'Approve Evidence'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={submittingDecision}
                      onClick={() => void submitEvidenceDecision(selectedReport.id, 'REJECTED')}
                      className="flex-1 bg-rose-700 hover:bg-rose-800 text-white py-3.5 rounded-xl font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow disabled:opacity-60 disabled:cursor-not-allowed transition"
                    >
                      {pendingDecision === 'REJECTED' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <XCircle className="w-4 h-4" />
                      )}
                      <span>{pendingDecision === 'REJECTED' ? 'Rejecting...' : 'Reject Evidence'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
