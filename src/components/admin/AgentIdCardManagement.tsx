import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  XCircle,
  Search,
  Download,
  Loader2,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Eye,
  Clock,
  UserCheck,
  RefreshCw,
  FileSpreadsheet,
  FileText,
  BadgeCheck,
  X
} from 'lucide-react';
import { PollingUnitAgentLink } from '../../types';
import { AgentDigitalIdCard } from '../agent/AgentDigitalIdCard';
import { ProtectedImage } from '../ProtectedImage';
import {
  approveAdminIdCardApi,
  auditIdCardMismatchesApi,
  AuditIdCardMismatchesResponse,
  bulkIssueAdminIdCardsApi,
  downloadAgentIdCardPdfApi,
  downloadElectionExportFile,
  reconcileIdCardMismatchesApi,
  rejectAdminIdCardApi,
  revokeAdminIdCardApi
} from '../../utils/electionApi';

interface Props {
  agents: PollingUnitAgentLink[];
  setAgents: React.Dispatch<React.SetStateAction<PollingUnitAgentLink[]>>;
  onSyncFromStorage?: () => void;
  isChiefAdmin?: boolean;
}

export const AgentIdCardManagement: React.FC<Props> = ({ agents, setAgents, onSyncFromStorage, isChiefAdmin = false }) => {
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'NOT_ENROLLED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAgent, setSelectedAgent] = useState<PollingUnitAgentLink | null>(null);
  const [previewCardAgent, setPreviewCardAgent] = useState<PollingUnitAgentLink | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [auditReport, setAuditReport] = useState<AuditIdCardMismatchesResponse | null>(null);

  const counts = {
    total: agents.length,
    pending: agents.filter(a => a.idCardStatus === 'PENDING_APPROVAL').length,
    approved: agents.filter(a => a.idCardStatus === 'APPROVED').length,
    rejected: agents.filter(a => a.idCardStatus === 'REJECTED').length,
    notEnrolled: agents.filter(a => !a.idCardStatus || a.idCardStatus === 'NOT_ENROLLED').length
  };

  const filteredAgents = agents.filter(a => {
    const status = a.idCardStatus || 'NOT_ENROLLED';
    if (filterStatus !== 'ALL' && status !== filterStatus) return false;
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      (a.fullName || a.agentName || '').toLowerCase().includes(q) ||
      (a.pollingUnitName || '').toLowerCase().includes(q) ||
      (a.ward || a.wardName || '').toLowerCase().includes(q) ||
      (a.phone || '').toLowerCase().includes(q) ||
      (a.token || a.uniqueToken || '').toLowerCase().includes(q)
    );
  });

  const handleApproveEnrollment = async (agent: PollingUnitAgentLink) => {
    if (actionBusy) return;
    setActionBusy(true);
    setBusyKey(`approve:${agent.id}`);
    setModalError(null);
    setActionBanner(null);
    try {
      const updated = await approveAdminIdCardApi(agent.id, decisionNote.trim());
      setAgents((prev) => prev.map((a) => (a.id === agent.id ? updated : a)));
      setSelectedAgent(null);
      setDecisionNote('');
      setActionBanner({ type: 'success', text: `Approved and issued ID Card for ${updated.fullName || updated.agentName}.` });
    } catch (err: any) {
      const msg = err?.message || 'Failed to approve enrollment. Please try again.';
      setModalError(msg);
      setActionBanner({ type: 'error', text: msg });
    } finally {
      setActionBusy(false);
      setBusyKey(null);
    }
  };

  const handleRejectEnrollment = async (agent: PollingUnitAgentLink) => {
    if (actionBusy) return;
    setActionBusy(true);
    setBusyKey(`reject:${agent.id}`);
    setModalError(null);
    setActionBanner(null);
    try {
      const updated = await rejectAdminIdCardApi(agent.id, decisionNote.trim());
      setAgents((prev) => prev.map((a) => (a.id === agent.id ? updated : a)));
      setSelectedAgent(null);
      setDecisionNote('');
      setActionBanner({ type: 'success', text: `Enrollment feedback sent to ${updated.fullName || updated.agentName}.` });
    } catch (err: any) {
      const msg = err?.message || 'Failed to reject enrollment. Please try again.';
      setModalError(msg);
      setActionBanner({ type: 'error', text: msg });
    } finally {
      setActionBusy(false);
      setBusyKey(null);
    }
  };

  const handleToggleRevoke = async (agent: PollingUnitAgentLink) => {
    if (busyKey) return;
    setBusyKey(`revoke:${agent.id}`);
    setActionBanner(null);
    try {
      const updated = await revokeAdminIdCardApi(agent.id);
      setAgents((prev) => prev.map((a) => (a.id === agent.id ? updated : a)));
      setActionBanner({
        type: 'success',
        text: `Agent ${updated.fullName || updated.agentName} status updated to ${updated.status}.`
      });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Failed to update revocation status.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkIssue = async () => {
    if (actionBusy || busyKey) return;
    setActionBusy(true);
    setBusyKey('bulk');
    setActionBanner(null);
    try {
      const res = await bulkIssueAdminIdCardsApi();
      setAgents(res.agents);
      setActionBanner({
        type: 'success',
        text: `Bulk issuance completed: ${res.issuedCount} pending ID cards approved and issued.`
      });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Bulk issuance failed (Chief Administrator required).' });
    } finally {
      setActionBusy(false);
      setBusyKey(null);
    }
  };

  const handleExportRegisterCsv = async () => {
    if (busyKey === 'csv') return;
    setBusyKey('csv');
    setActionBanner(null);
    try {
      await downloadElectionExportFile(
        '/api/admin/id-cards/export/csv',
        `danmaje-agent-id-register-${new Date().toISOString().slice(0, 10)}.csv`
      );
      setActionBanner({ type: 'success', text: 'Agent ID register CSV downloaded from server.' });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to export register CSV.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadCardPdf = async (agent: PollingUnitAgentLink) => {
    if (busyKey === `pdf:${agent.id}`) return;
    setBusyKey(`pdf:${agent.id}`);
    setActionBanner(null);
    try {
      await downloadAgentIdCardPdfApi(agent.id, 'admin', agent.idCardNumber || agent.id);
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to download official CR80 PDF.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAuditMismatches = async () => {
    if (busyKey === 'audit' || busyKey === 'reconcile') return;
    setBusyKey('audit');
    setActionBanner(null);
    try {
      const report = await auditIdCardMismatchesApi();
      setAuditReport(report);
      setActionBanner({
        type: report.mismatchCount > 0 ? 'error' : 'success',
        text:
          report.mismatchCount > 0
            ? `Identity audit detected ${report.mismatchCount} ID card binding mismatch(es) across ${report.totalCardsChecked} issued cards.`
            : `Identity audit passed cleanly: all ${report.totalCardsChecked} ID cards match their canonical agent_id.`,
      });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to run ID card mismatch audit.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleReconcileCards = async () => {
    if (busyKey === 'reconcile' || actionBusy) return;
    setActionBusy(true);
    setBusyKey('reconcile');
    setActionBanner(null);
    try {
      const res = await reconcileIdCardMismatchesApi();
      const updatedAudit = await auditIdCardMismatchesApi().catch(() => null);
      if (updatedAudit) setAuditReport(updatedAudit);
      if (onSyncFromStorage) onSyncFromStorage();
      setActionBanner({
        type: 'success',
        text: `Identity reconciliation complete: repaired ${res.reconciledCardsCount} card(s), resolved ${res.reconciledCardNumbersCount} colliding card number(s), and archived ${res.orphanedCardsArchivedCount} orphaned card(s).`,
      });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Reconciliation requires Chief Administrator privileges.' });
    } finally {
      setActionBusy(false);
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
            Central Agent Registry & Credentialing
          </span>
          <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] mt-1">
            Agent Digital ID Card Enrollments & Management
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Review agent-submitted Full Name, Gender, Phone, and Passport Photographs. Approve to issue official CR80 ID cards or reject with correction notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onSyncFromStorage && (
            <button
              type="button"
              onClick={onSyncFromStorage}
              className="bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Sync Enrollments</span>
            </button>
          )}
          {counts.pending > 0 && (
            <button
              type="button"
              disabled={actionBusy || busyKey === 'bulk'}
              onClick={() => void handleBulkIssue()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition shadow disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {busyKey === 'bulk' ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#D4AF37]" />
              ) : (
                <BadgeCheck className="w-4 h-4 text-[#D4AF37]" />
              )}
              <span>{busyKey === 'bulk' ? 'Issuing...' : `Bulk Issue (${counts.pending})`}</span>
            </button>
          )}
          <button
            type="button"
            disabled={busyKey === 'audit'}
            onClick={() => void handleAuditMismatches()}
            className="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 disabled:opacity-60 px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition"
          >
            {busyKey === 'audit' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-700" />
            )}
            <span>{busyKey === 'audit' ? 'Auditing...' : 'Audit ID Mismatches'}</span>
          </button>
          {isChiefAdmin && (
            <button
              type="button"
              disabled={actionBusy || busyKey === 'reconcile'}
              onClick={() => void handleReconcileCards()}
              className="bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 disabled:opacity-60 px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition"
            >
              {busyKey === 'reconcile' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
              )}
              <span>{busyKey === 'reconcile' ? 'Reconciling...' : 'Reconcile All Cards'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={busyKey === 'csv'}
            onClick={() => void handleExportRegisterCsv()}
            className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 cursor-pointer transition shadow"
          >
            {busyKey === 'csv' ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#D4AF37]" />
            ) : (
              <FileSpreadsheet className="w-4 h-4 text-[#D4AF37]" />
            )}
            <span>{busyKey === 'csv' ? 'Exporting...' : 'Export Register (CSV)'}</span>
          </button>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
            actionBanner.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span>{actionBanner.text}</span>
          <button type="button" onClick={() => setActionBanner(null)} className="p-1 cursor-pointer hover:opacity-70 transition" aria-label="Dismiss message">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {auditReport && auditReport.mismatchCount > 0 && (
        <div className="p-4 rounded-2xl border border-amber-300 bg-amber-50 text-xs text-amber-950 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-700" />
              <span>Detected {auditReport.mismatchCount} ID Card Identity / Duplicate Mismatch(es)</span>
            </strong>
            {isChiefAdmin && (
              <button
                type="button"
                disabled={actionBusy || busyKey === 'reconcile'}
                onClick={() => void handleReconcileCards()}
                className="bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-lg font-bold text-[11px] uppercase cursor-pointer"
              >
                {busyKey === 'reconcile' ? 'Reconciling...' : 'Repair All Mismatches Now'}
              </button>
            )}
          </div>
          <ul className="space-y-1 font-mono text-[11px] bg-white/80 p-3 rounded-xl border border-amber-200 max-h-40 overflow-y-auto">
            {auditReport.mismatches.map((m, idx) => (
              <li key={`${m.cardId}-${m.type}-${idx}`}>
                <strong>[{m.type}]</strong> agent={m.agentId} card={m.cardId} — {m.details}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-stone-200">
          <span className="text-[11px] text-stone-500 font-semibold block">Total Agents</span>
          <strong className="text-2xl font-extrabold text-[#103C2E] tabular-nums">{counts.total}</strong>
        </div>
        <div className="bg-amber-50 p-4 rounded-2xl border border-amber-200">
          <span className="text-[11px] text-amber-800 font-semibold block">Pending Admin Approval</span>
          <strong className="text-2xl font-extrabold text-amber-900 tabular-nums">{counts.pending}</strong>
        </div>
        <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-200">
          <span className="text-[11px] text-emerald-800 font-semibold block">Approved ID Cards</span>
          <strong className="text-2xl font-extrabold text-emerald-900 tabular-nums">{counts.approved}</strong>
        </div>
        <div className="bg-rose-50 p-4 rounded-2xl border border-rose-200">
          <span className="text-[11px] text-rose-800 font-semibold block">Rejected Enrollments</span>
          <strong className="text-2xl font-extrabold text-rose-900 tabular-nums">{counts.rejected}</strong>
        </div>
        <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200">
          <span className="text-[11px] text-stone-600 font-semibold block">Not Yet Enrolled</span>
          <strong className="text-2xl font-extrabold text-stone-700 tabular-nums">{counts.notEnrolled}</strong>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-stone-200 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-stone-100 rounded-xl">
          {[
            { id: 'ALL', label: `All (${counts.total})` },
            { id: 'PENDING_APPROVAL', label: `Pending Approval (${counts.pending})` },
            { id: 'APPROVED', label: `Approved (${counts.approved})` },
            { id: 'REJECTED', label: `Rejected (${counts.rejected})` },
            { id: 'NOT_ENROLLED', label: `Not Enrolled (${counts.notEnrolled})` }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id as any)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                filterStatus === tab.id ? 'bg-white text-[#103C2E] shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search agent, PU, phone..."
            className="w-full pl-9 pr-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E]"
          />
        </div>
      </div>

      {/* Enrollments Table / Grid */}
      <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#103C2E] text-white uppercase font-bold">
              <tr>
                <th className="p-4">Photo & Agent Name</th>
                <th className="p-4">Gender & Contact</th>
                <th className="p-4">Polling Unit Assignment</th>
                <th className="p-4">ID Enrollment Status</th>
                <th className="p-4">Submitted / Reviewed</th>
                <th className="p-4 text-right">Admin Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredAgents.map(ag => {
                const enrollStatus = ag.idCardStatus || 'NOT_ENROLLED';
                const isRevoked =
                  ag.status === 'REVOKED' ||
                  ag.status === 'SUSPENDED' ||
                  ag.status === 'REJECTED' ||
                  ag.status === 'DEACTIVATED' ||
                  ag.status === 'ARCHIVED' ||
                  ag.isActive === false;
                return (
                  <tr key={ag.id} className="hover:bg-stone-50 transition">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-12 rounded-xl bg-stone-100 border border-stone-300 overflow-hidden shrink-0 flex items-center justify-center font-bold text-stone-500">
                          {ag.passportPhotoUrl ? (
                            <ProtectedImage
                              src={ag.passportPhotoUrl}
                              viewerRole="admin"
                              alt={ag.fullName || ag.agentName}
                              className="w-full h-full object-cover"
                              fallbackText={(ag.fullName || ag.agentName).substring(0, 2).toUpperCase()}
                            />
                          ) : (
                            <span>{(ag.fullName || ag.agentName).substring(0, 2).toUpperCase()}</span>
                          )}
                        </div>
                        <div>
                          <strong className="text-[#103C2E] block">{ag.fullName || ag.agentName}</strong>
                          <span className="text-[11px] text-stone-500 font-mono">
                            {ag.idCardNumber || ag.token || ag.uniqueToken}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="p-4">
                      <span className="font-semibold text-stone-800 block">{ag.gender || 'Not specified'}</span>
                      <span className="font-mono text-stone-500 text-[11px]">{ag.phone}</span>
                    </td>
                    <td className="p-4">
                      <strong className="text-stone-800 block">{ag.pollingUnitName}</strong>
                      <span className="text-stone-500 text-[11px]">
                        {ag.ward || ag.wardName} · {ag.localGovernment}
                      </span>
                    </td>
                    <td className="p-4">
                      <div className="space-y-1">
                        {enrollStatus === 'PENDING_APPROVAL' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 font-bold text-[10px] uppercase">
                            <Clock className="w-3 h-3" /> Pending Approval
                          </span>
                        )}
                        {enrollStatus === 'APPROVED' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 font-bold text-[10px] uppercase">
                            <CheckCircle2 className="w-3 h-3" /> {isRevoked ? 'Approved (Revoked)' : 'Approved & Issued'}
                          </span>
                        )}
                        {enrollStatus === 'REJECTED' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 text-rose-900 font-bold text-[10px] uppercase">
                            <XCircle className="w-3 h-3" /> Rejected
                          </span>
                        )}
                        {enrollStatus === 'NOT_ENROLLED' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-stone-100 text-stone-600 font-bold text-[10px] uppercase">
                            Not Enrolled Yet
                          </span>
                        )}
                        {ag.idCardAdminNotes && (
                          <span className="block text-[10px] text-stone-500 max-w-xs truncate" title={ag.idCardAdminNotes}>
                            Note: {ag.idCardAdminNotes}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-4 text-[11px] text-stone-600 tabular-nums">
                      {ag.idCardSubmittedAt ? (
                        <div>Sub: {ag.idCardSubmittedAt}</div>
                      ) : (
                        <div className="text-stone-400">Awaiting agent</div>
                      )}
                      {ag.idCardReviewedAt && <div className="text-emerald-700">Rev: {ag.idCardReviewedAt}</div>}
                    </td>
                    <td className="p-4 text-right space-x-1.5 whitespace-nowrap">
                      {enrollStatus !== 'NOT_ENROLLED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setSelectedAgent(ag);
                            setDecisionNote(ag.idCardAdminNotes || '');
                          }}
                          className="bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>{enrollStatus === 'PENDING_APPROVAL' ? 'Review & Decide' : 'Inspect'}</span>
                        </button>
                      )}
                      {enrollStatus === 'APPROVED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPreviewCardAgent(ag)}
                            className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Card</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `pdf:${ag.id}`}
                            onClick={() => void handleDownloadCardPdf(ag)}
                            className="bg-stone-100 hover:bg-stone-200 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            title="Download Official CR80 PDF"
                          >
                            {busyKey === `pdf:${ag.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileText className="w-3.5 h-3.5" />
                            )}
                            <span>{busyKey === `pdf:${ag.id}` ? 'PDF...' : 'PDF'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `revoke:${ag.id}`}
                            onClick={() => void handleToggleRevoke(ag)}
                            className={`px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer border disabled:opacity-60 disabled:cursor-not-allowed ${
                              isRevoked
                                ? 'bg-emerald-600 text-white border-emerald-700'
                                : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                            }`}
                          >
                            {busyKey === `revoke:${ag.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : isRevoked ? (
                              <ShieldCheck className="w-3.5 h-3.5" />
                            ) : (
                              <ShieldAlert className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {busyKey === `revoke:${ag.id}`
                                ? 'Updating...'
                                : isRevoked
                                ? 'Reactivate'
                                : 'Revoke'}
                            </span>
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filteredAgents.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-stone-500">
                    No agents match your current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review Enrollment Full-Screen View */}
      {selectedAgent && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-4xl mx-auto w-full flex justify-between items-center gap-4">
              <div>
                <h3 className="font-['Manrope'] font-extrabold text-base sm:text-lg text-white">
                  Agent ID Card Enrollment Review
                </h3>
                <span className="text-xs text-emerald-200">
                  {selectedAgent.pollingUnitName} · {selectedAgent.ward || selectedAgent.wardName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAgent(null)}
                className="bg-white/10 hover:bg-rose-700 text-white cursor-pointer text-xs font-bold px-3 py-2 rounded-xl transition inline-flex items-center gap-1.5"
              >
                <span>Close</span>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
            <div className="max-w-4xl mx-auto w-full bg-white rounded-2xl p-4 sm:p-6 space-y-5 shadow-sm border border-[#C6A15B]/60">
              <div className="flex flex-col sm:flex-row gap-6 bg-stone-50 p-5 rounded-2xl border border-stone-200">
                <div className="w-36 h-44 rounded-2xl overflow-hidden border-2 border-[#103C2E] bg-white shrink-0 mx-auto sm:mx-0 shadow-sm">
                  {selectedAgent.passportPhotoUrl ? (
                    <ProtectedImage
                      src={selectedAgent.passportPhotoUrl}
                      viewerRole="admin"
                      alt={selectedAgent.fullName || selectedAgent.agentName}
                      className="w-full h-full object-cover"
                      fallbackText="No Photo"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-stone-400 text-xs">No Photo</div>
                  )}
                </div>

                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="sm:col-span-2">
                    <span className="text-stone-500 block">Enrolled Full Name</span>
                    <strong className="text-base text-[#103C2E]">{selectedAgent.fullName || selectedAgent.agentName}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block">Gender</span>
                    <strong className="text-stone-900">{selectedAgent.gender || 'N/A'}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block">Phone Number</span>
                    <strong className="font-mono text-stone-900">{selectedAgent.phone}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block">Date of Birth</span>
                    <strong className="text-stone-900">{selectedAgent.dateOfBirth || 'Not provided'}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block">NIN / Voter's Card</span>
                    <strong className="font-mono text-stone-900">{selectedAgent.votersCardNumber || selectedAgent.nin || 'Not provided'}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block">Party & Role</span>
                    <strong className="text-stone-900">{selectedAgent.partyName || 'ADC'} · {selectedAgent.designation || 'PU Agent'}</strong>
                  </div>
                  <div>
                    <span className="text-stone-500 block">Emergency Contact</span>
                    <strong className="font-mono text-stone-900">{selectedAgent.emergencyContact || 'Not provided'}</strong>
                  </div>
                  <div className="sm:col-span-2">
                    <span className="text-stone-500 block">Residential Address</span>
                    <strong className="text-stone-900">{selectedAgent.residentialAddress || 'Not provided'}</strong>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <label className="font-bold text-[#103C2E] block">
                  Admin Feedback / Approval or Rejection Note (Sent Directly to Agent)
                </label>
                <textarea
                  rows={4}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Write a note for the agent (e.g., Welcome aboard, ID Card approved! OR Photo is blurry, please upload a clearer passport photograph)..."
                  className="w-full p-3.5 bg-stone-50 border border-stone-300 rounded-xl text-xs focus:outline-none focus:border-[#103C2E] resize-none"
                />
              </div>

              {modalError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleApproveEnrollment(selectedAgent)}
                  className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white py-3.5 px-4 rounded-xl font-bold text-xs uppercase flex items-center justify-center gap-2 cursor-pointer shadow disabled:opacity-60 disabled:cursor-not-allowed transition"
                >
                  {busyKey === `approve:${selectedAgent.id}` ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {busyKey === `approve:${selectedAgent.id}`
                      ? 'Approving...'
                      : 'Approve & Issue ID Card'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleRejectEnrollment(selectedAgent)}
                  className="flex-1 bg-rose-700 hover:bg-rose-800 text-white py-3.5 px-4 rounded-xl font-bold text-xs uppercase flex items-center justify-center gap-2 cursor-pointer shadow disabled:opacity-60 disabled:cursor-not-allowed transition"
                >
                  {busyKey === `reject:${selectedAgent.id}` ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <XCircle className="w-4 h-4" />
                  )}
                  <span>
                    {busyKey === `reject:${selectedAgent.id}`
                      ? 'Rejecting...'
                      : 'Reject & Request Update'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Preview / Print Issued ID Card Full-Screen View */}
      {previewCardAgent && (
        <div className="fixed inset-0 z-50 bg-stone-100 flex flex-col w-full h-full overflow-hidden print:static print:h-auto print:bg-white print:overflow-visible">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40 print:hidden">
            <div className="max-w-4xl mx-auto w-full flex justify-between items-center gap-4">
              <h3 className="font-['Manrope'] font-extrabold text-base text-white truncate">
                Issued Digital ID Card — {previewCardAgent.fullName || previewCardAgent.agentName}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewCardAgent(null)}
                className="bg-white/10 hover:bg-rose-700 text-white font-bold text-xs px-3 py-2 rounded-xl cursor-pointer transition shrink-0 inline-flex items-center gap-1.5"
              >
                <span>Close</span>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10 print:p-0 print:overflow-visible">
            <div className="max-w-4xl mx-auto w-full">
              <AgentDigitalIdCard key={previewCardAgent.id} agent={previewCardAgent} viewerRole="admin" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
