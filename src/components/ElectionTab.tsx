import React, { useState, useEffect, useCallback } from 'react';
import { PollingUnitAgentLink, ElectionReport, AgentIncidentReport } from '../types';
import { Plus, X, Trash2, Copy, Printer, MessageCircle, CheckCircle2, ShieldCheck, BarChart3, CheckSquare, FileCheck, CreditCard, MessageSquare, Reply, RefreshCw, AlertTriangle, Send, Shield, Eye, EyeOff, KeyRound, Sparkles, Power } from 'lucide-react';
import { ElectionAnalyticsModule } from './admin/ElectionAnalyticsModule';
import { ResultSheetEvidenceReview } from './admin/ResultSheetEvidenceReview';
import { AgentIdCardManagement } from './admin/AgentIdCardManagement';
import {
  AdminElectionOverviewPayload,
  createAdminAgentApi,
  deleteAdminAgentApi,
  fetchAdminElectionOverviewApi,
  rehydrateAdminElectionApi,
  resetAdminAgentPasswordApi,
  respondAdminIncidentApi,
  updateAdminAgentApi,
  verifyAdminReportApi
} from '../utils/electionApi';
import { mergeRecordsById, persistentStorage } from '../utils/persistentStorage';
import {
  fetchElectionOverviewFromFirestore,
  getCloudAdminUser,
  syncElectionOverviewToFirestore
} from '../utils/firestoreService';

interface Props {
  agents: PollingUnitAgentLink[];
  setAgents: React.Dispatch<React.SetStateAction<PollingUnitAgentLink[]>>;
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
}

export const ElectionTab: React.FC<Props> = ({ agents, setAgents, electionReports, setElectionReports }) => {
  const [showNewAgentModal, setShowNewAgentModal] = useState(false);
  const [justCreatedAgent, setJustCreatedAgent] = useState<PollingUnitAgentLink | null>(null);
  const [newLGA, setNewLGA] = useState('');
  const [newWard, setNewWard] = useState('');
  const [newPUName, setNewPUName] = useState('');
  const [newPUCode, setNewPUCode] = useState('');
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentPhone, setNewAgentPhone] = useState('');
  const [newAgentEmail, setNewAgentEmail] = useState('');
  const [newPartyName, setNewPartyName] = useState('APC');
  const [newDesignation, setNewDesignation] = useState('Polling Unit Agent');
  const [newPassword, setNewPassword] = useState('');
  const [showCreatePwd, setShowCreatePwd] = useState(true);
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
  const [resetTargetAgent, setResetTargetAgent] = useState<PollingUnitAgentLink | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [resettingPassword, setResettingPassword] = useState(false);
  const [copiedToken, setCopiedToken] = useState('');
  const [copiedType, setCopiedType] = useState('');
  const [showCollationDocket, setShowCollationDocket] = useState(false);
  const [subView, setSubView] = useState<'transmission' | 'id_cards' | 'inquiries' | 'analytics' | 'evidence_review'>('transmission');

  const [overviewSnapshot, setOverviewSnapshot] = useState<AdminElectionOverviewPayload | null>(null);
  const [syncingServer, setSyncingServer] = useState(false);
  const [creatingAgent, setCreatingAgent] = useState(false);
  const [savingReply, setSavingReply] = useState(false);
  const [showAuditLogsPanel, setShowAuditLogsPanel] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Incident & Inquiry Admin Response States
  const [incidents, setIncidents] = useState<AgentIncidentReport[]>([]);
  const [replyingReport, setReplyingReport] = useState<ElectionReport | null>(null);
  const [reportReplyText, setReportReplyText] = useState('');
  const [reportVerifyStatus, setReportVerifyStatus] = useState<'PENDING' | 'VERIFIED' | 'REJECTED'>('VERIFIED');
  const [replyingIncident, setReplyingIncident] = useState<AgentIncidentReport | null>(null);
  const [incidentReplyText, setIncidentReplyText] = useState('');
  const [incidentStatus, setIncidentStatus] = useState<'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'>('RESOLVED');

  const generateReadablePassword = () => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const buf = new Uint8Array(8);
    crypto.getRandomValues(buf);
    let p1 = '';
    let p2 = '';
    for (let i = 0; i < 4; i++) {
      p1 += alphabet[buf[i] % alphabet.length];
      p2 += alphabet[buf[i + 4] % alphabet.length];
    }
    return `DMJ-${p1}-${p2}`;
  };

  const syncFromServer = useCallback(async (showFeedback = false) => {
    setSyncingServer(true);
    try {
      const [overview, localSnap, cloudSnap] = await Promise.all([
        fetchAdminElectionOverviewApi(),
        persistentStorage.loadElectionSnapshot().catch(() => null),
        getCloudAdminUser()?.emailVerified ? fetchElectionOverviewFromFirestore().catch(() => null) : Promise.resolve(null),
      ]);

      const serverAgentIds = new Set((overview.agents || []).map((a) => a.id));
      const serverReportIds = new Set((overview.electionReports || []).map((r) => r.id));
      const serverIncidentIds = new Set((overview.incidents || []).map((i) => i.id));

      const localAgents = (localSnap?.agents || []) as PollingUnitAgentLink[];
      const cloudAgents = (cloudSnap?.agents || []) as PollingUnitAgentLink[];
      const combinedBackupAgents = mergeRecordsById(localAgents, cloudAgents);

      const missingAgents = combinedBackupAgents.filter((a) => a.id && !serverAgentIds.has(a.id));
      const agentsNeedingPwd = combinedBackupAgents.filter((a) => {
        const srv = (overview.agents || []).find((s) => s.id === a.id);
        if (!srv || !a.password) return false;
        if (!srv.password) return true;
        if (srv.password !== a.password) {
          const backupTime = Date.parse(a.passwordUpdatedAt || a.updatedAt || '') || 0;
          const srvTime = Date.parse(srv.passwordUpdatedAt || srv.updatedAt || '') || 0;
          return backupTime >= srvTime;
        }
        return false;
      });
      const localReports = (localSnap?.electionReports || []) as ElectionReport[];
      const cloudReports = (cloudSnap?.electionReports || []) as ElectionReport[];
      const missingReports = mergeRecordsById(localReports, cloudReports).filter((r) => r.id && !serverReportIds.has(r.id));

      const localIncidents = (localSnap?.incidents || []) as AgentIncidentReport[];
      const cloudIncidents = (cloudSnap?.incidents || []) as AgentIncidentReport[];
      const missingIncidents = mergeRecordsById(localIncidents, cloudIncidents).filter((i) => i.id && !serverIncidentIds.has(i.id));

      let effectiveOverview: AdminElectionOverviewPayload = overview;
      if (missingAgents.length > 0 || agentsNeedingPwd.length > 0 || missingReports.length > 0 || missingIncidents.length > 0) {
        try {
          const rehydrated = await rehydrateAdminElectionApi({
            agents: [...missingAgents, ...agentsNeedingPwd],
            electionReports: missingReports,
            incidents: missingIncidents,
            idCards: (localSnap?.idCards || cloudSnap?.idCards || []) as Array<Record<string, any>>,
            ec8aDocuments: (localSnap?.ec8aDocuments || []) as Array<Record<string, any>>,
          });
          effectiveOverview = {
            ...overview,
            agents: rehydrated.agents,
            electionReports: rehydrated.electionReports,
            incidents: rehydrated.incidents,
            idCards: rehydrated.idCards,
            ec8aDocuments: rehydrated.ec8aDocuments,
            analytics: rehydrated.analytics,
          };
        } catch {
          // Non-fatal fallback: still merge locally below
        }
      }

      // Preserve any client-cached admin passwords if server could not decrypt (e.g. key rotation)
      const mergedAgents = mergeRecordsById(effectiveOverview.agents || [], localAgents);

      setOverviewSnapshot({ ...effectiveOverview, agents: mergedAgents });
      setAgents(mergedAgents);
      setElectionReports(effectiveOverview.electionReports || []);
      setIncidents(effectiveOverview.incidents || []);

      await persistentStorage.saveElectionSnapshot({
        agents: mergedAgents,
        electionReports: effectiveOverview.electionReports || [],
        incidents: effectiveOverview.incidents || [],
        idCards: effectiveOverview.idCards || [],
        ec8aDocuments: effectiveOverview.ec8aDocuments || [],
        master: effectiveOverview.master,
      });

      if (getCloudAdminUser()?.emailVerified) {
        void syncElectionOverviewToFirestore({
          ...effectiveOverview,
          agents: mergedAgents,
        }).catch(() => undefined);
      }

      if (showFeedback) {
        setActionBanner({
          type: 'success',
          text: `Live sync complete: ${mergedAgents.length} agents, ${(effectiveOverview.electionReports || []).length} reports, ${(effectiveOverview.incidents || []).length} incidents.`
        });
      }
    } catch (err: any) {
      // Offline / transient fallback from IndexedDB
      const cached = await persistentStorage.loadElectionSnapshot().catch(() => null);
      if (cached) {
        if (Array.isArray(cached.agents) && cached.agents.length > 0) {
          setAgents(cached.agents as PollingUnitAgentLink[]);
        }
        if (Array.isArray(cached.electionReports)) {
          setElectionReports(cached.electionReports as ElectionReport[]);
        }
        if (Array.isArray(cached.incidents)) {
          setIncidents(cached.incidents as AgentIncidentReport[]);
        }
      }
      if (showFeedback) {
        setActionBanner({ type: 'error', text: err?.message || 'Unable to synchronize election overview from server.' });
      }
    } finally {
      setSyncingServer(false);
    }
  }, [setAgents, setElectionReports]);

  useEffect(() => {
    void syncFromServer(false);
    const interval = setInterval(() => {
      void syncFromServer(false);
    }, 20000);
    const onFocus = () => void syncFromServer(false);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [syncFromServer]);

  const pendingIdCardCount = agents.filter(a => a.idCardStatus === 'PENDING_APPROVAL').length;
  const openIncidentsCount = incidents.filter(i => i.status === 'OPEN').length + electionReports.filter(r => r.inquiryDetails && !r.adminResponse).length;

  const handleSaveReportReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingReport) return;
    setSavingReply(true);
    setActionBanner(null);
    try {
      const trimmed =
        reportReplyText.trim() ||
        (reportVerifyStatus === 'VERIFIED'
          ? 'Result verified and cleared by Central Collation Desk.'
          : 'Reviewed by Central Collation Desk.');
      const updatedReport = await verifyAdminReportApi(replyingReport.id, reportVerifyStatus, trimmed);
      setElectionReports(prev => prev.map(r => (r.id === updatedReport.id ? updatedReport : r)));
      setReplyingReport(null);
      setReportReplyText('');
      setActionBanner({ type: 'success', text: `Report verification (${reportVerifyStatus}) saved and sent to agent.` });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Failed to save report verification decision.' });
    } finally {
      setSavingReply(false);
    }
  };

  const handleSaveIncidentReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingIncident) return;
    setSavingReply(true);
    setActionBanner(null);
    try {
      const reply =
        incidentReplyText.trim() ||
        'Situation Room acknowledged your report and dispatched field coordinators.';
      const updatedIncident = await respondAdminIncidentApi(replyingIncident.id, incidentStatus, reply);
      setIncidents(prev => prev.map(inc => (inc.id === updatedIncident.id ? updatedIncident : inc)));
      setReplyingIncident(null);
      setIncidentReplyText('');
      setActionBanner({ type: 'success', text: 'Situation Room incident response sent to agent.' });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Failed to respond to field incident.' });
    } finally {
      setSavingReply(false);
    }
  };

  // Deduplicate election reports so that multiple submissions for the same PU code don't cause duplicate tallies
  const deduplicatedReports = React.useMemo(() => {
    const map = new Map<string, ElectionReport>();
    electionReports.forEach(r => {
      const key = r.pollingUnitCode || r.linkId || r.pollingUnitName || r.id;
      map.set(key, r);
    });
    return Array.from(map.values());
  }, [electionReports]);

  const totalAssigned = agents.length;
  const totalReported = deduplicatedReports.length;
  const totalRegisteredVoters = deduplicatedReports.reduce((acc, r) => acc + (r.totalRegisteredVoters || 0), 0);
  const totalAccreditedVoters = deduplicatedReports.reduce((acc, r) => acc + (r.totalAccreditedVoters || 0), 0);
  const totalValid = deduplicatedReports.reduce((acc, r) => acc + (r.totalValidVotes || 0), 0);
  const totalRejected = deduplicatedReports.reduce((acc, r) => acc + (r.rejectedVotes || 0), 0);
  const totalDanmajeVotes = deduplicatedReports.reduce((acc, r) => acc + r.danmajeVotes, 0);
  const totalOpponentVotes = deduplicatedReports.reduce((acc, r) => acc + r.opponentVotes, 0);
  const totalOtherVotes = deduplicatedReports.reduce((acc, r) => acc + (r.otherPartyVotes || 0), 0);
  const netMargin = totalDanmajeVotes - totalOpponentVotes;

  const getAgentWhatsAppUrl = (agent: PollingUnitAgentLink) => {
    const rawPhone = (agent.phone || '').replace(/[^0-9]/g, '');
    let formattedPhone = rawPhone;
    if (formattedPhone.startsWith('0')) {
      formattedPhone = '234' + formattedPhone.slice(1);
    } else if (formattedPhone.startsWith('8') || formattedPhone.startsWith('7') || formattedPhone.startsWith('9')) {
      formattedPhone = '234' + formattedPhone;
    }
    const tokenVal = agent.token || agent.uniqueToken;
    const directLink = `${window.location.origin}/?agent_token=${encodeURIComponent(tokenVal)}`;
    const pwdLine = agent.password
      ? `• *Password:* ${agent.password}`
      : `• *Password:* Use your assigned Agent Password`;

    const text = 
`*FEDERAL REPUBLIC OF NIGERIA • 10TH NATIONAL ASSEMBLY*
*CAMPAIGN & ELECTION TRANSMISSION DESK*
*OFFICE OF HON. (DR.) UMAR YUSUF (DAN MAJEN YABO)*

Dear Accredited Agent: *${agent.agentName.toUpperCase()}*,

You have been officially accredited as the Polling Unit Transmission Officer for:
🏛️ *Polling Unit:* ${agent.pollingUnitName}
📍 *PU Code:* ${agent.pollingUnitCode || 'PU Code Verified'}
📍 *Ward / LGA:* ${agent.ward || agent.wardName} • ${agent.localGovernment}

🔐 *YOUR SECURE ACCESS CREDENTIALS:*
• *Agent ID / Token:* ${tokenVal}
${pwdLine}

📲 *PORTAL LOGIN LINK:*
${directLink}

_INSTRUCTIONS:_
1. Click the link above and enter your Token and assigned Password to sign in.
2. Enter accredited voter counts, vote tallies, and capture the authentic Form EC8A result sheet photo.
3. Transmit immediately as soon as counting concludes.

_Strictly Confidential • Assigned to ${agent.agentName}_`;

    return `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`;
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLGA || !newWard || !newPUName || !newAgentName) return;
    setCreatingAgent(true);
    setActionBanner(null);
    try {
      const res = await createAdminAgentApi({
        localGovernment: newLGA.trim(),
        ward: newWard.trim(),
        pollingUnitName: newPUName.trim(),
        pollingUnitCode: newPUCode.trim() || undefined,
        agentName: newAgentName.trim(),
        phone: newAgentPhone.trim() || undefined,
        email: newAgentEmail.trim() || undefined,
        partyName: newPartyName.trim() || 'APC',
        designation: newDesignation.trim() || 'Polling Unit Agent',
        password: newPassword.trim() || undefined,
        status: 'ACTIVE',
      });
      const created = res.agent;
      const nextAgents = [created, ...agents.filter((a) => a.id !== created.id)];
      setAgents(nextAgents);
      setJustCreatedAgent(created);
      setShowNewAgentModal(false);
      setNewLGA('');
      setNewWard('');
      setNewPUName('');
      setNewPUCode('');
      setNewAgentName('');
      setNewAgentPhone('');
      setNewAgentEmail('');
      setNewPartyName('APC');
      setNewDesignation('Polling Unit Agent');
      setNewPassword('');
      setActionBanner({ type: 'success', text: `Created ACTIVE agent account for ${created.agentName} (Token: ${created.token}).` });

      await persistentStorage.saveElectionSnapshot({
        agents: nextAgents,
        lastLocalMutationAt: new Date().toISOString(),
      });
      if (getCloudAdminUser()?.emailVerified && overviewSnapshot) {
        void syncElectionOverviewToFirestore({
          ...overviewSnapshot,
          agents: nextAgents,
        }).catch(() => undefined);
      }
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to provision agent credentials.' });
    } finally {
      setCreatingAgent(false);
    }
  };

  const handleResetAgentPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetAgent) return;
    setResettingPassword(true);
    setActionBanner(null);
    try {
      const res = await resetAdminAgentPasswordApi(resetTargetAgent.id, resetPasswordInput.trim() || undefined);
      const updated = res.agent;
      const nextAgents = agents.map((a) => (a.id === updated.id ? updated : a));
      setAgents(nextAgents);
      setRevealedPasswords((prev) => ({ ...prev, [updated.id]: true }));
      setResetTargetAgent(null);
      setResetPasswordInput('');
      setActionBanner({
        type: 'success',
        text: `Updated login password for ${updated.agentName} (${updated.token || updated.uniqueToken}): ${res.password}`,
      });
      await persistentStorage.saveElectionSnapshot({
        agents: nextAgents,
        lastLocalMutationAt: new Date().toISOString(),
      });
      if (getCloudAdminUser()?.emailVerified && overviewSnapshot) {
        void syncElectionOverviewToFirestore({
          ...overviewSnapshot,
          agents: nextAgents,
        }).catch(() => undefined);
      }
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to reset agent password.' });
    } finally {
      setResettingPassword(false);
    }
  };

  const handleToggleAgentStatus = async (agent: PollingUnitAgentLink) => {
    const currentlyBlocked = agent.status === 'SUSPENDED' || agent.status === 'REVOKED';
    const nextStatus = currentlyBlocked ? 'ACTIVE' : 'SUSPENDED';
    setActionBanner(null);
    try {
      const updated = await updateAdminAgentApi(agent.id, { status: nextStatus });
      const nextAgents = agents.map((a) => (a.id === agent.id ? { ...updated, password: updated.password || a.password } : a));
      setAgents(nextAgents);
      setActionBanner({
        type: 'success',
        text: `Agent ${agent.agentName} (${agent.token}) status changed to ${nextStatus}.`,
      });
      await persistentStorage.saveElectionSnapshot({
        agents: nextAgents,
        lastLocalMutationAt: new Date().toISOString(),
      });
      if (getCloudAdminUser()?.emailVerified && overviewSnapshot) {
        void syncElectionOverviewToFirestore({
          ...overviewSnapshot,
          agents: nextAgents,
        }).catch(() => undefined);
      }
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to update agent account status.' });
    }
  };

  const handleDeleteAgent = async (agent: PollingUnitAgentLink) => {
    if (!window.confirm(`Remove agent ${agent.fullName || agent.agentName} (${agent.token}) from the central registry?`)) {
      return;
    }
    setActionBanner(null);
    try {
      await deleteAdminAgentApi(agent.id);
      const tokenVal = agent.token || agent.uniqueToken;
      const nextAgents = agents.filter(a => a.id !== agent.id);
      const nextReports = electionReports.filter(r => r.linkId !== tokenVal && r.linkId !== agent.id);
      setAgents(nextAgents);
      setElectionReports(nextReports);
      await persistentStorage.saveElectionSnapshot({
        agents: nextAgents,
        electionReports: nextReports,
        lastLocalMutationAt: new Date().toISOString(),
      });
      setActionBanner({ type: 'success', text: `Removed agent ${agent.fullName || agent.agentName}.` });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to delete agent record (Chief Administrator privilege required).' });
    }
  };

  const copyDirectAgentLink = (agent: PollingUnitAgentLink) => {
    const link = `${window.location.origin}/?agent_token=${encodeURIComponent(agent.token || agent.uniqueToken)}`;
    navigator.clipboard.writeText(link);
    setCopiedToken(agent.token || agent.uniqueToken);
    setCopiedType('link');
    setTimeout(() => {
      setCopiedToken('');
      setCopiedType('');
    }, 3000);
  };

  const copyFullCredentialsBundle = (agent: PollingUnitAgentLink) => {
    const tok = agent.token || agent.uniqueToken;
    const link = `${window.location.origin}/?agent_token=${encodeURIComponent(tok)}`;
    const bundle = [
      `Agent Name: ${agent.fullName || agent.agentName}`,
      `Polling Unit: ${agent.pollingUnitName}${agent.pollingUnitCode ? ` (${agent.pollingUnitCode})` : ''}`,
      `Ward / LGA: ${agent.ward || agent.wardName} • ${agent.localGovernment}`,
      `Status: ${agent.status || 'ACTIVE'}`,
      `Username / Token: ${tok}`,
      `Password: ${agent.password || '(Reset in Admin Panel if needed)'}`,
      `Login Link: ${link}`,
    ].join('\n');
    navigator.clipboard.writeText(bundle);
    setCopiedToken(agent.id);
    setCopiedType('bundle');
    setTimeout(() => {
      setCopiedToken('');
      setCopiedType('');
    }, 3000);
  };

  const copyCredential = (text: string, id: string, type: string) => {
    navigator.clipboard.writeText(text);
    setCopiedToken(id);
    setCopiedType(type);
    setTimeout(() => {
      setCopiedToken('');
      setCopiedType('');
    }, 2500);
  };

  const handleTestLogin = (agent: PollingUnitAgentLink) => {
    const targetUrl = `/?agent_token=${encodeURIComponent(agent.token || agent.uniqueToken)}`;
    window.location.href = targetUrl;
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            10. ELECTION RESULTS & POLLING UNIT AGENTS
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Real-time collation of polling unit agent reports across all wards in the constituency for Hon. Umar Yusuf.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void syncFromServer(true)}
            disabled={syncingServer}
            className="bg-white hover:bg-stone-50 text-[#103C2E] border border-stone-200 px-3.5 py-2.5 rounded-xl font-bold text-xs uppercase shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-700 ${syncingServer ? 'animate-spin' : ''}`} />
            <span>{syncingServer ? 'Syncing...' : 'Sync Live Server Data'}</span>
          </button>
          <button
            onClick={() => setShowNewAgentModal(true)}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase shadow flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#C6A15B]" />
            <span>Assign Agent & Generate Link</span>
          </button>
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{actionBanner.text}</span>
          <button type="button" onClick={() => setActionBanner(null)} className="text-stone-500 hover:text-stone-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(overviewSnapshot?.notifications || []).length > 0 && (
        <div className="bg-white rounded-2xl border border-stone-200 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#103C2E]">
              Recent Incoming Agent &amp; Field Notifications
            </span>
            <span className="text-[11px] font-mono text-stone-500 tabular-nums">
              {(overviewSnapshot?.notifications || []).length} logged alert(s)
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {(overviewSnapshot?.notifications || []).slice(0, 3).map((note) => {
              const targetView =
                note.category === 'ID_CARD_ENROLLMENT' || note.category === 'AGENT_REGISTRATION'
                  ? 'id_cards'
                  : note.category === 'EC8A_UPLOAD'
                  ? 'evidence_review'
                  : note.category === 'INCIDENT_ALERT'
                  ? 'inquiries'
                  : 'transmission';
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => setSubView(targetView)}
                  className="text-left p-3 rounded-xl bg-stone-50 hover:bg-emerald-50/70 border border-stone-200 transition cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[11px] text-[#103C2E] truncate">{note.title}</strong>
                    <span className="text-[10px] font-mono text-stone-400 shrink-0">
                      {(note.createdAt || '').slice(11, 16) || 'Live'}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-600 line-clamp-2 leading-snug">{note.message}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Subview Toggle Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 pb-3">
        <button
          onClick={() => setSubView('transmission')}
          className={`px-4 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition cursor-pointer flex items-center gap-2 ${
            subView === 'transmission'
              ? 'bg-[#103C2E] text-white shadow-md'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <CheckSquare className="w-4 h-4" />
          <span>Agent Links & Dockets</span>
        </button>

        <button
          onClick={() => { void syncFromServer(false); setSubView('id_cards'); }}
          className={`px-4 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition cursor-pointer flex items-center gap-2 ${
            subView === 'id_cards'
              ? 'bg-[#103C2E] text-white shadow-md'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <CreditCard className="w-4 h-4 text-[#D4AF37]" />
          <span>ID Card Enrollments & Registry</span>
          {pendingIdCardCount > 0 && (
            <span className="bg-amber-400 text-[#09291F] px-1.5 py-0.5 rounded text-[10px] font-black tabular-nums">
              {pendingIdCardCount}
            </span>
          )}
        </button>

        <button
          onClick={() => { void syncFromServer(false); setSubView('inquiries'); }}
          className={`px-4 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition cursor-pointer flex items-center gap-2 ${
            subView === 'inquiries'
              ? 'bg-[#103C2E] text-white shadow-md'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <MessageSquare className="w-4 h-4 text-emerald-400" />
          <span>Inquiries & Incident Logs</span>
          {openIncidentsCount > 0 && (
            <span className="bg-rose-500 text-white px-1.5 py-0.5 rounded text-[10px] font-black tabular-nums">
              {openIncidentsCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setSubView('analytics')}
          className={`px-4 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition cursor-pointer flex items-center gap-2 ${
            subView === 'analytics'
              ? 'bg-[#103C2E] text-white shadow-md'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <BarChart3 className="w-4 h-4 text-[#D4AF37]" />
          <span>Election Analytics</span>
        </button>

        <button
          onClick={() => setSubView('evidence_review')}
          className={`px-4 py-2 rounded-xl font-bold text-xs uppercase tracking-wider transition cursor-pointer flex items-center gap-2 ${
            subView === 'evidence_review'
              ? 'bg-[#103C2E] text-white shadow-md'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <FileCheck className="w-4 h-4 text-emerald-400" />
          <span>Form EC8A Evidence Review</span>
        </button>
      </div>

      {subView === 'id_cards' ? (
        <AgentIdCardManagement agents={agents} setAgents={setAgents} onSyncFromStorage={() => void syncFromServer(true)} />
      ) : subView === 'inquiries' ? (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h4 className="font-['Manrope'] font-extrabold text-lg text-[#103C2E] uppercase">
                Agent Incident Logs & Direct Inquiries Desk
              </h4>
              <p className="text-xs text-stone-500">
                Review field incidents and procedural questions sent by Polling Unit Agents. Replies persist in the central database and appear immediately in the Agent Portal.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAuditLogsPanel(!showAuditLogsPanel)}
                className="bg-emerald-50 hover:bg-emerald-100 text-[#103C2E] border border-emerald-200 px-3.5 py-2 rounded-xl font-bold text-xs uppercase flex items-center gap-1.5 cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>{showAuditLogsPanel ? 'Hide Audit Trail' : `Audit Logs (${overviewSnapshot?.auditLogs?.length || 0})`}</span>
              </button>
              <button
                type="button"
                onClick={() => void syncFromServer(true)}
                className="bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-4 py-2 rounded-xl font-bold text-xs uppercase flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Feed</span>
              </button>
            </div>
          </div>

          {showAuditLogsPanel && (
            <div className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm space-y-3 text-xs">
              <h5 className="font-bold text-sm text-[#103C2E] uppercase flex items-center gap-2 border-b border-stone-100 pb-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>Immutable Election Verification & Audit Trail</span>
              </h5>
              {(overviewSnapshot?.auditLogs || []).length === 0 ? (
                <p className="text-stone-500 py-4 text-center">No audit log events recorded yet.</p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-stone-100">
                  {(overviewSnapshot?.auditLogs || []).slice(0, 40).map(log => (
                    <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <strong className="text-[#103C2E]">{log.action}</strong>
                        <span className="text-stone-500 ml-2">by {log.actorEmail} ({log.actorRole})</span>
                        <p className="text-stone-600 text-[11px]">{log.details}</p>
                      </div>
                      <span className="text-[10px] font-mono text-stone-400 shrink-0 tabular-nums">{log.createdAt}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Dedicated Incident Reports List */}
          <div className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm space-y-4">
            <h5 className="font-bold text-sm text-[#103C2E] uppercase flex items-center gap-2 border-b border-stone-100 pb-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>Field Situation Room Incident Reports ({incidents.length})</span>
            </h5>

            {incidents.length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-500 bg-stone-50 rounded-2xl border border-stone-200">
                No dedicated incident reports logged by agents yet.
              </div>
            ) : (
              <div className="space-y-3">
                {incidents.map(inc => (
                  <div key={inc.id} className="p-4 rounded-2xl border border-stone-200 bg-stone-50/70 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-[#103C2E] text-sm">{inc.pollingUnitName}</strong>
                        <span className="text-stone-500 ml-2">({inc.ward} • {inc.localGovernment})</span>
                        <span className="block text-[11px] text-stone-600">Agent: <strong>{inc.agentName}</strong> • {inc.submittedAt}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                          inc.severity === 'Critical' || inc.severity === 'High' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {inc.severity} • {inc.category}
                        </span>
                        <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                          inc.status === 'RESOLVED' ? 'bg-emerald-100 text-emerald-800' :
                          inc.status === 'ACKNOWLEDGED' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {inc.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-stone-800 bg-white p-3 rounded-xl border border-stone-200">{inc.description}</p>
                    {inc.adminResponse && (
                      <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl text-emerald-950">
                        <strong className="block text-[10px] uppercase text-emerald-800">Admin Response ({inc.adminRespondedAt}):</strong>
                        <p>{inc.adminResponse}</p>
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingIncident(inc);
                          setIncidentReplyText(inc.adminResponse || '');
                          setIncidentStatus(inc.status === 'OPEN' ? 'RESOLVED' : inc.status);
                        }}
                        className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl font-bold text-[11px] uppercase flex items-center gap-1.5 cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span>{inc.adminResponse ? 'Update Admin Response' : 'Respond to Agent'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Election Report Inquiries & Notes */}
          <div className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm space-y-4">
            <h5 className="font-bold text-sm text-[#103C2E] uppercase flex items-center gap-2 border-b border-stone-100 pb-2">
              <MessageSquare className="w-4 h-4 text-emerald-700" />
              <span>Polling Unit Result Inquiries & Verification Replies</span>
            </h5>
            {deduplicatedReports.filter(r => r.inquiryDetails || r.notes || r.adminResponse).length === 0 ? (
              <div className="py-10 text-center text-xs text-stone-500 bg-stone-50 rounded-2xl border border-stone-200">
                No inquiries attached to polling unit result transmissions yet.
              </div>
            ) : (
              <div className="space-y-3">
                {deduplicatedReports.filter(r => r.inquiryDetails || r.notes || r.adminResponse).map(rep => (
                  <div key={rep.id} className="p-4 rounded-2xl border border-stone-200 bg-stone-50/70 space-y-2 text-xs">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div>
                        <strong className="text-[#103C2E]">{rep.pollingUnitName}</strong>
                        <span className="text-stone-500 ml-2">Agent: {rep.agentName} ({rep.phone})</span>
                      </div>
                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                        rep.verificationStatus === 'VERIFIED' ? 'bg-emerald-100 text-emerald-800' :
                        rep.verificationStatus === 'REJECTED' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {rep.verificationStatus || 'PENDING'}
                      </span>
                    </div>
                    {rep.inquiryDetails && <p className="bg-amber-50 p-2.5 rounded-xl border border-amber-200 text-amber-950"><strong>Agent Inquiry:</strong> {rep.inquiryDetails}</p>}
                    {rep.notes && <p className="bg-white p-2.5 rounded-xl border border-stone-200 text-stone-700"><strong>Field Notes:</strong> {rep.notes}</p>}
                    {rep.adminResponse && (
                      <p className="bg-emerald-50 p-2.5 rounded-xl border border-emerald-200 text-emerald-950">
                        <strong>Admin Reply ({rep.adminRespondedAt || 'Verified'}):</strong> {rep.adminResponse}
                      </p>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingReport(rep);
                          setReportReplyText(rep.adminResponse || rep.auditNotes || '');
                          setReportVerifyStatus(rep.verificationStatus || 'VERIFIED');
                        }}
                        className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl font-bold text-[11px] uppercase flex items-center gap-1.5 cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span>Reply & Verify Report</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : subView === 'analytics' ? (
        <ElectionAnalyticsModule agents={agents} electionReports={electionReports} />
      ) : subView === 'evidence_review' ? (
        <ResultSheetEvidenceReview electionReports={electionReports} setElectionReports={setElectionReports} agents={agents} />
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">

        <div className="bg-white p-5 rounded-3xl shadow-sm border border-stone-200 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold tracking-wider">Assigned Agents</span>
          <strong className="text-2xl font-extrabold text-[#103C2E] block">{totalAssigned}</strong>
          <span className="text-xs text-stone-500">Polling Units Covered</span>
        </div>
        <div className="bg-white p-5 rounded-3xl shadow-sm border border-stone-200 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold tracking-wider">Reports Received</span>
          <strong className="text-2xl font-extrabold text-emerald-700 block">{totalReported} / {totalAssigned}</strong>
          <span className="text-xs text-stone-500">{Math.round((totalReported / (totalAssigned || 1)) * 100)}% Collation Rate</span>
        </div>
        <div className="bg-white p-5 rounded-3xl shadow-sm border border-stone-200 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold tracking-wider">Hon. Umar Yusuf</span>
          <strong className="text-2xl font-extrabold text-[#103C2E] block">{totalDanmajeVotes.toLocaleString()}</strong>
          <span className="text-xs text-emerald-600 font-bold">Candidate Votes</span>
        </div>
        <div className="bg-white p-5 rounded-3xl shadow-sm border border-stone-200 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold tracking-wider">Main Opponent</span>
          <strong className="text-2xl font-extrabold text-red-700 block">{totalOpponentVotes.toLocaleString()}</strong>
          <span className="text-xs text-stone-500">Opponent Votes</span>
        </div>
        <div className="bg-white p-5 rounded-3xl shadow-sm border border-stone-200 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold tracking-wider">Net Margin / Lead</span>
          <strong className={`text-2xl font-extrabold block ${netMargin >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
            {netMargin >= 0 ? `+${netMargin.toLocaleString()}` : netMargin.toLocaleString()}
          </strong>
          <span className="text-xs text-stone-500">Total Valid: {totalValid.toLocaleString()}</span>
        </div>
      </div>

      {/* Agent Link Generator Modal */}
      {showNewAgentModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 space-y-5 shadow-2xl border border-[#C6A15B]">
            <div className="flex justify-between items-center border-b border-stone-100 pb-3">
              <h4 className="font-bold text-[#103C2E] text-lg uppercase">Generate Unique Agent Link</h4>
              <button onClick={() => setShowNewAgentModal(false)} className="text-stone-400 hover:text-stone-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateAgent} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Local Government</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Yabo"
                    value={newLGA}
                    onChange={(e) => setNewLGA(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Constituency Ward</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Yabo Central Ward"
                    value={newWard}
                    onChange={(e) => setNewWard(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Polling Unit Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Town Hall PU 001"
                    value={newPUName}
                    onChange={(e) => setNewPUName(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Polling Unit Code</label>
                  <input
                    type="text"
                    placeholder="e.g. 01/05/02/001"
                    value={newPUCode}
                    onChange={(e) => setNewPUCode(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Agent Full Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Aliyu Dan-Yabo"
                    value={newAgentName}
                    onChange={(e) => setNewAgentName(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Agent Phone Number</label>
                  <input
                    type="text"
                    placeholder="e.g. +234 803 123 4567"
                    value={newAgentPhone}
                    onChange={(e) => setNewAgentPhone(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-1">
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Email (Optional)</label>
                  <input
                    type="email"
                    placeholder="agent@example.com"
                    value={newAgentEmail}
                    onChange={(e) => setNewAgentEmail(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Party Affiliation</label>
                  <input
                    type="text"
                    placeholder="APC"
                    value={newPartyName}
                    onChange={(e) => setNewPartyName(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium uppercase"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Designation</label>
                  <input
                    type="text"
                    placeholder="Polling Unit Agent"
                    value={newDesignation}
                    onChange={(e) => setNewDesignation(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-[#103C2E] uppercase">
                    Agent Password (Auto-Generated or Custom)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setNewPassword(generateReadablePassword());
                      setShowCreatePwd(true);
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Auto-Generate Strong Password</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showCreatePwd ? 'text' : 'password'}
                    placeholder="Leave blank to auto-generate (e.g. DMJ-7K4M-9P2X)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2.5 pr-10 bg-stone-50 border border-stone-200 rounded-xl font-medium font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePwd(!showCreatePwd)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                    title={showCreatePwd ? 'Hide password' : 'Show password'}
                  >
                    {showCreatePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <span className="text-[10px] text-stone-500 mt-0.5 block">
                  Minimum 4 characters if setting manually, or leave blank for automatic secure generation.
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowNewAgentModal(false)}
                  className="bg-stone-100 hover:bg-stone-200 text-stone-700 px-4 py-2.5 rounded-xl font-bold uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingAgent}
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-bold uppercase shadow cursor-pointer"
                >
                  {creatingAgent ? 'Provisioning...' : 'Generate Agent Credentials & Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Generated Agent Credentials & WhatsApp Instant Dispatch Modal */}
      {justCreatedAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 space-y-5 shadow-2xl border-2 border-[#25D366]">
            <div className="flex justify-between items-center border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                </div>
                <div>
                  <h4 className="font-['Manrope'] font-extrabold text-[#103C2E] text-base uppercase">
                    Agent Account Activated
                  </h4>
                  <span className="text-[11px] text-emerald-700 font-bold">Status: {justCreatedAgent.status || 'ACTIVE'} • Saved to Database</span>
                </div>
              </div>
              <button onClick={() => setJustCreatedAgent(null)} className="text-stone-400 hover:text-stone-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-2.5 text-xs">
              <div className="flex justify-between items-center">
                <span className="text-stone-500 font-bold uppercase text-[10px]">Accredited Agent:</span>
                <span className="font-extrabold text-[#103C2E] text-sm">{justCreatedAgent.agentName}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-stone-500 font-bold uppercase text-[10px]">Contact / Email:</span>
                <span className="font-mono font-bold text-stone-800">
                  {justCreatedAgent.phone || 'Not provided'}{justCreatedAgent.email ? ` • ${justCreatedAgent.email}` : ''}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-stone-500 font-bold uppercase text-[10px]">Polling Unit & Code:</span>
                <span className="font-bold text-stone-800">{justCreatedAgent.pollingUnitName} ({justCreatedAgent.pollingUnitCode})</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-stone-500 font-bold uppercase text-[10px]">Ward & LGA:</span>
                <span className="text-stone-700">{justCreatedAgent.ward} • {justCreatedAgent.localGovernment}</span>
              </div>

              <div className="pt-2 border-t border-stone-200 space-y-2">
                <div className="flex items-center justify-between bg-white px-3 py-2 rounded-xl border border-stone-200">
                  <div>
                    <span className="text-stone-500 text-[10px] uppercase font-bold block">Username / Agent Token</span>
                    <strong className="font-mono text-[#103C2E] text-xs select-all">{justCreatedAgent.token}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyCredential(justCreatedAgent.token || justCreatedAgent.uniqueToken, justCreatedAgent.id, 'modal_user')}
                    className="bg-stone-100 hover:bg-stone-200 text-stone-800 px-3 py-1.5 rounded-lg font-bold text-[10px] uppercase cursor-pointer flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedToken === justCreatedAgent.id && copiedType === 'modal_user' ? 'Copied!' : 'Copy User'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-300">
                  <div>
                    <span className="text-emerald-800 text-[10px] uppercase font-bold block">Generated Password</span>
                    <strong className="font-mono text-emerald-950 text-sm select-all">{justCreatedAgent.password}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyCredential(justCreatedAgent.password || '', justCreatedAgent.id, 'modal_pass')}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1.5 rounded-lg font-bold text-[10px] uppercase cursor-pointer flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedToken === justCreatedAgent.id && copiedType === 'modal_pass' ? 'Copied!' : 'Copy Password'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between bg-white px-3 py-2 rounded-xl border border-stone-200 gap-2">
                  <div className="min-w-0">
                    <span className="text-stone-500 text-[10px] uppercase font-bold block">Portal Login Link</span>
                    <span className="font-mono text-[11px] text-emerald-800 truncate block select-all">
                      {`${window.location.origin}/?agent_token=${encodeURIComponent(justCreatedAgent.token || justCreatedAgent.uniqueToken)}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyDirectAgentLink(justCreatedAgent)}
                    className="bg-stone-100 hover:bg-stone-200 text-stone-800 px-3 py-1.5 rounded-lg font-bold text-[10px] uppercase cursor-pointer shrink-0"
                  >
                    {copiedType === 'link' ? 'Copied!' : 'Copy Link'}
                  </button>
                </div>
              </div>
            </div>

            {/* Direct WhatsApp Transmission Action */}
            <div className="space-y-2.5 pt-1">
              <a
                href={getAgentWhatsAppUrl(justCreatedAgent)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  window.open(getAgentWhatsAppUrl(justCreatedAgent), '_blank');
                  e.preventDefault();
                }}
                className="w-full bg-[#25D366] hover:bg-[#1EBE5D] text-white py-3.5 px-4 rounded-2xl font-black text-xs sm:text-sm uppercase flex items-center justify-center gap-2.5 shadow-xl transition active:scale-[0.98] cursor-pointer tracking-wider border-2 border-white/40"
              >
                <MessageCircle className="w-5 h-5 fill-current shrink-0" />
                <span className="text-center">Send Credentials via WhatsApp {justCreatedAgent.phone ? `(${justCreatedAgent.phone})` : ''}</span>
              </a>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => copyFullCredentialsBundle(justCreatedAgent)}
                  className="flex-1 bg-stone-100 hover:bg-stone-200 text-stone-800 py-2.5 px-4 rounded-xl font-bold text-xs uppercase transition cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5 text-stone-600" />
                  <span>{copiedToken === justCreatedAgent.id && copiedType === 'bundle' ? 'All Copied!' : 'Copy All Credentials'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setJustCreatedAgent(null)}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white py-2.5 px-5 rounded-xl font-bold text-xs uppercase transition cursor-pointer"
                >
                  Close & View Table
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Password Reset Modal */}
      {resetTargetAgent && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#C6A15B]">
            <div className="flex justify-between items-center border-b border-stone-100 pb-3">
              <h4 className="font-bold text-[#103C2E] text-base uppercase flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#C6A15B]" />
                <span>Reset Agent Password</span>
              </h4>
              <button onClick={() => setResetTargetAgent(null)} className="text-stone-400 hover:text-stone-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-stone-600">
              Resetting login password for <strong>{resetTargetAgent.fullName || resetTargetAgent.agentName}</strong> ({resetTargetAgent.token}). The new password will be immediately hashed in the database and displayed for Admin dispatch.
            </p>
            <form onSubmit={handleResetAgentPasswordSubmit} className="space-y-4 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-[#103C2E] uppercase">New Password</label>
                  <button
                    type="button"
                    onClick={() => setResetPasswordInput(generateReadablePassword())}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Auto-Generate</span>
                  </button>
                </div>
                <input
                  type="text"
                  placeholder="Leave blank to auto-generate strong password"
                  value={resetPasswordInput}
                  onChange={(e) => setResetPasswordInput(e.target.value)}
                  className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-mono text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTargetAgent(null)}
                  className="bg-stone-100 hover:bg-stone-200 text-stone-700 px-4 py-2 rounded-xl font-bold uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resettingPassword}
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-5 py-2 rounded-xl font-bold uppercase cursor-pointer"
                >
                  {resettingPassword ? 'Updating...' : 'Save & Activate Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assigned & Activated Agents Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden space-y-4 p-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-stone-100 pb-3">
          <div>
            <h4 className="font-bold text-[#103C2E] text-base uppercase">Activated Accounts & Polling Unit Agents ({agents.length})</h4>
            <span className="text-xs text-stone-500 font-medium">All created and activated Polling Unit Agents appear here immediately with copyable credentials and 1-click links.</span>
          </div>
          <span className="text-xs bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 rounded-full font-bold">
            Master Campaign Key: <code>DANMAJE2026</code>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#103C2E] text-white uppercase font-bold">
              <tr>
                <th className="p-3.5">Location & PU</th>
                <th className="p-3.5">Agent Details</th>
                <th className="p-3.5">Access Credentials</th>
                <th className="p-3.5">Account & Report Status</th>
                <th className="p-3.5">1-Click Submission & WhatsApp</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {agents.map(ag => {
                const tokenVal = ag.token || ag.uniqueToken;
                const hasReport = electionReports.find(r => r.linkId === tokenVal || r.linkId === ag.id);
                const acctStatus = (ag.status || 'ACTIVE').toUpperCase();
                const isBlocked = acctStatus === 'REVOKED' || acctStatus === 'SUSPENDED';
                const isRevealed = revealedPasswords[ag.id] !== undefined ? revealedPasswords[ag.id] : true;
                return (
                  <tr key={ag.id} className="hover:bg-stone-50 transition">
                    <td className="p-3.5">
                      <strong className="text-[#103C2E] text-xs block">{ag.pollingUnitName}</strong>
                      <span className="text-stone-500 text-[11px] block">{ag.localGovernment} • {ag.ward || ag.wardName}</span>
                      {ag.pollingUnitCode && (
                        <span className="font-mono text-[10px] text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200/60 inline-block mt-0.5">
                          Code: {ag.pollingUnitCode}
                        </span>
                      )}
                    </td>
                    <td className="p-3.5">
                      <span className="font-bold text-stone-900 block text-xs">{ag.fullName || ag.agentName}</span>
                      <span className="text-stone-500 text-[11px] font-mono block">{ag.phone || 'No phone'}</span>
                      {ag.email && <span className="text-stone-500 text-[10px] block">{ag.email}</span>}
                      <span className="text-[10px] text-stone-400 block">{ag.partyName || 'APC'} • {ag.designation || 'Polling Unit Agent'}</span>
                    </td>
                    <td className="p-3.5">
                      <div className="space-y-1 min-w-[210px]">
                        <div className="flex items-center gap-1.5 bg-stone-100 px-2 py-1 rounded font-mono text-[10px]">
                          <span className="text-stone-500">User:</span>
                          <strong className="text-stone-900 select-all">{tokenVal}</strong>
                          <button
                            type="button"
                            onClick={() => copyCredential(tokenVal, ag.id, 'user')}
                            className="p-1 hover:bg-stone-200 rounded cursor-pointer ml-auto"
                            title="Copy Username/Token"
                          >
                            <Copy className="w-3 h-3 text-stone-600" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5 bg-emerald-50 px-2 py-1 rounded border border-emerald-200/80 font-mono text-[10px]">
                          <span className="text-emerald-700">Pass:</span>
                          {ag.password ? (
                            <>
                              <strong className="text-emerald-950 select-all">
                                {isRevealed ? ag.password : '••••••••••••'}
                              </strong>
                              <div className="ml-auto flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => setRevealedPasswords(prev => ({ ...prev, [ag.id]: !isRevealed }))}
                                  className="p-1 hover:bg-emerald-200 rounded cursor-pointer"
                                  title={isRevealed ? 'Hide Password' : 'Show Password'}
                                >
                                  {isRevealed ? <EyeOff className="w-3 h-3 text-emerald-700" /> : <Eye className="w-3 h-3 text-emerald-700" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => copyCredential(ag.password, ag.id, 'pass')}
                                  className="p-1 hover:bg-emerald-200 rounded cursor-pointer"
                                  title="Copy Password"
                                >
                                  <Copy className="w-3 h-3 text-emerald-700" />
                                </button>
                              </div>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setResetTargetAgent(ag);
                                setResetPasswordInput(generateReadablePassword());
                              }}
                              className="text-emerald-800 hover:text-emerald-950 underline font-semibold cursor-pointer ml-1"
                            >
                              Set / Reset Password
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetAgent(ag);
                              setResetPasswordInput('');
                            }}
                            className="text-[10px] font-bold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <KeyRound className="w-2.5 h-2.5" />
                            <span>Reset</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => copyFullCredentialsBundle(ag)}
                            className="text-[10px] font-bold text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-2.5 h-2.5" />
                            <span>Copy Bundle</span>
                          </button>
                        </div>
                        {copiedToken === ag.id && (
                          <span className="text-[10px] text-emerald-700 font-bold block">
                            {copiedType === 'user'
                              ? 'Token Copied!'
                              : copiedType === 'pass'
                              ? 'Password Copied!'
                              : 'All Credentials Copied!'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 space-y-1.5">
                      <div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] uppercase inline-flex items-center gap-1 ${
                            isBlocked
                              ? 'bg-rose-100 text-rose-800'
                              : acctStatus === 'VERIFIED' || acctStatus === 'ACTIVE'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isBlocked ? 'bg-rose-600' : 'bg-emerald-600'
                            }`}
                          ></span>
                          {acctStatus}
                        </span>
                      </div>
                      <div>
                        {hasReport ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[9px] uppercase inline-block">
                            Report Submitted
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[9px] uppercase inline-block">
                            Awaiting Report
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <div className="space-y-1.5">
                        <a
                          href={getAgentWhatsAppUrl(ag)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-[#25D366] hover:bg-[#1EBE5D] text-white px-3 py-1.5 rounded-xl font-bold text-[11px] flex items-center gap-1.5 shadow-sm transition inline-flex w-fit cursor-pointer uppercase tracking-wider"
                          title="Open WhatsApp chat and send login credentials directly in DM"
                        >
                          <MessageCircle className="w-3.5 h-3.5 fill-current" />
                          <span>WHATSAPP DM</span>
                        </a>

                        <button
                          type="button"
                          onClick={() => copyDirectAgentLink(ag)}
                          className="bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white px-3 py-1.5 rounded-xl font-bold text-[11px] flex items-center gap-1.5 shadow-xs transition cursor-pointer w-fit"
                          title="Copy Direct Link with Credentials Pre-loaded for WhatsApp/SMS"
                        >
                          <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>COPY 1-CLICK LINK</span>
                        </button>
                        {copiedToken === tokenVal && copiedType === 'link' && (
                          <span className="text-[10px] text-emerald-700 font-bold block">
                            1-Click Link Copied to Clipboard!
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 text-right space-x-1 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleTestLogin(ag)}
                        className="bg-[#103C2E] hover:bg-[#09291F] text-white px-2.5 py-1.5 rounded-xl text-[10px] font-bold uppercase transition cursor-pointer shadow-xs inline-flex items-center gap-1"
                        title="Open Agent Portal prefilled with this agent token"
                      >
                        <span>Test Portal</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleAgentStatus(ag)}
                        className={`p-1.5 rounded-lg transition cursor-pointer inline-flex items-center ${
                          isBlocked
                            ? 'text-emerald-700 hover:bg-emerald-50'
                            : 'text-amber-600 hover:bg-amber-50'
                        }`}
                        title={isBlocked ? 'Activate Account' : 'Suspend Account'}
                      >
                        <Power className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAgent(ag)}
                        className="text-rose-600 hover:text-rose-800 p-1.5 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                        title="Delete Agent Link"
                      >
                        <Trash2 className="w-4 h-4 inline" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Submitted Polling Unit Reports Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden space-y-4 p-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-stone-100 pb-3">
          <div>
            <h4 className="font-bold text-[#103C2E] text-base uppercase">
              Compiled Polling Unit Election Results & Agent Transmissions ({deduplicatedReports.length} Polling Units)
            </h4>
            <p className="text-xs text-stone-500">
              Live collation feed with custom candidate party affiliations, voter accreditation tallies, and agent incident inquiries.
            </p>
          </div>
          <button
            onClick={() => setShowCollationDocket(true)}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase flex items-center gap-2 cursor-pointer shadow transition"
          >
            <Printer className="w-4 h-4 text-[#C6A15B]" />
            <span>Official Collation Docket (Form EC8A)</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#103C2E] text-white uppercase font-bold">
              <tr>
                <th className="p-3">Polling Unit & Code</th>
                <th className="p-3">Agent & Contact</th>
                <th className="p-3 text-center">Accredited / Reg</th>
                <th className="p-3 text-center">Hon. Umar Yusuf</th>
                <th className="p-3 text-center">Opponent</th>
                <th className="p-3 text-center">Net Margin</th>
                <th className="p-3">Agent Inquiries & Incident Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {deduplicatedReports.map(rep => {
                const margin = rep.danmajeVotes - rep.opponentVotes;
                const danmajeParty = rep.danmajePartyName || 'APC';
                const opponentParty = rep.opponentPartyName || 'PDP';
                return (
                  <tr key={rep.id} className="hover:bg-stone-50 transition">
                    <td className="p-3">
                      <strong className="text-[#103C2E] block">{rep.pollingUnitName}</strong>
                      <span className="text-stone-500 text-[11px] font-mono">{rep.ward} • {rep.pollingUnitCode}</span>
                    </td>
                    <td className="p-3">
                      <span className="font-bold text-stone-800 block">{rep.agentName}</span>
                      <span className="text-stone-500 text-[11px] font-mono">{rep.phone}</span>
                    </td>
                    <td className="p-3 text-center">
                      <strong className="text-stone-800 block">{rep.totalAccreditedVoters}</strong>
                      <span className="text-[10px] text-stone-400 font-mono">of {rep.totalRegisteredVoters || 'N/A'}</span>
                    </td>
                    <td className="p-3 text-center">
                      <span className="text-[10px] font-bold text-emerald-800 uppercase block">[{danmajeParty}]</span>
                      <strong className="text-base font-black text-[#103C2E]">{rep.danmajeVotes}</strong>
                    </td>
                    <td className="p-3 text-center">
                      <span className="text-[10px] font-bold text-rose-800 uppercase block">[{opponentParty}]</span>
                      <strong className="text-base font-black text-rose-700">{rep.opponentVotes}</strong>
                    </td>
                    <td className="p-3 text-center">
                      <span className={`px-2.5 py-1 rounded-full font-black text-xs ${margin >= 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                        {margin >= 0 ? `+${margin}` : margin}
                      </span>
                    </td>
                    <td className="p-3 text-stone-600 text-xs max-w-xs space-y-1.5">
                      {rep.inquiryDetails && (
                        <div className="bg-amber-50 p-1.5 rounded border border-amber-200 text-amber-900 text-[11px]">
                          <strong>Inquiry:</strong> {rep.inquiryDetails}
                        </div>
                      )}
                      {rep.notes && (
                        <div className="text-[11px] text-stone-600 italic">
                          <strong>Note:</strong> {rep.notes}
                        </div>
                      )}
                      {rep.adminResponse && (
                        <div className="bg-emerald-50 p-1.5 rounded border border-emerald-200 text-emerald-900 text-[11px]">
                          <strong>Admin Reply:</strong> {rep.adminResponse}
                        </div>
                      )}
                      {!rep.inquiryDetails && !rep.notes && !rep.adminResponse && (
                        <span className="text-stone-400 italic text-[11px]">Certified - Normal conduct</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingReport(rep);
                          setReportReplyText(rep.adminResponse || rep.auditNotes || '');
                          setReportVerifyStatus(rep.verificationStatus || 'VERIFIED');
                        }}
                        className="mt-1 inline-flex items-center gap-1 bg-stone-100 hover:bg-[#103C2E] hover:text-white text-[#103C2E] px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition cursor-pointer"
                      >
                        <Reply className="w-3 h-3" />
                        <span>{rep.adminResponse ? 'Edit Reply' : 'Respond / Verify'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
              {deduplicatedReports.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-stone-500">
                    No election reports submitted by polling unit agents yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* OFFICIAL CERTIFIED ELECTION COLLATION CERTIFICATE & FORM EC8A DOCKET MODAL */}
      {showCollationDocket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto print:p-0 print:bg-white">
          <div className="bg-white rounded-3xl max-w-5xl w-full p-6 sm:p-10 space-y-6 shadow-2xl border-4 border-[#103C2E] my-8 max-h-[92vh] overflow-y-auto print:max-h-none print:overflow-visible print:border-none print:shadow-none print:m-0 print:p-4">
            
            {/* Modal Controls (Hidden in Print) */}
            <div className="flex justify-between items-center border-b border-stone-200 pb-4 print:hidden">
              <span className="text-xs font-black uppercase tracking-wider text-[#103C2E] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#C6A15B]" />
                <span>OFFICIAL ELECTION COLLATION CERTIFICATE & FORM EC8A SUMMARY</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 shadow cursor-pointer transition"
                >
                  <Printer className="w-4 h-4 text-[#C6A15B]" />
                  <span>PRINT OFFICIAL DOCKET</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCollationDocket(false)}
                  className="p-2 hover:bg-stone-100 rounded-xl text-stone-500 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* PRINTABLE DOCKET CANVAS */}
            <div id="printable-election-docket" className="space-y-6 text-[#103C2E]">
              
              {/* Header with National Coat of Arms & Constituency Info */}
              <div className="text-center space-y-2 border-b-2 border-[#103C2E] pb-5">
                <div className="w-16 h-16 rounded-full border-2 border-[#D4AF37] p-1 mx-auto bg-[#09291F] overflow-hidden">
                  <img src="/official_logo.png" alt="Official Seal" className="w-full h-full object-contain" />
                </div>
                <span className="text-[10px] font-black uppercase tracking-widest text-stone-600 block">
                  FEDERAL REPUBLIC OF NIGERIA • 10TH NATIONAL ASSEMBLY
                </span>
                <h2 className="font-['Manrope'] font-black text-2xl text-[#103C2E] uppercase tracking-wide">
                  OFFICIAL CONSTITUENCY ELECTION COLLATION CERTIFICATE
                </h2>
                <p className="text-xs font-bold text-stone-700 uppercase">
                  YABO / SHAGARI FEDERAL CONSTITUENCY • SOKOTO STATE
                </p>
                <p className="text-[11px] text-stone-500">
                  Certified Collation of Accredited Polling Unit Agents Transmission Dossiers (Form EC8A Series)
                </p>
              </div>

              {/* Collation Summary Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-stone-50 p-4 rounded-2xl border border-stone-300">
                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-500 block">Total Polling Units Collated</span>
                  <strong className="text-lg font-black text-[#103C2E]">{deduplicatedReports.length} of {totalAssigned}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-500 block">Total Registered Voters</span>
                  <strong className="text-lg font-black text-[#103C2E]">{totalRegisteredVoters.toLocaleString()}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-500 block">Total Accredited Voters</span>
                  <strong className="text-lg font-black text-emerald-800">{totalAccreditedVoters.toLocaleString()}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-500 block">Total Valid Ballots Cast</span>
                  <strong className="text-lg font-black text-[#103C2E]">{totalValid.toLocaleString()}</strong>
                </div>
              </div>

              {/* Certified Candidate Tallies */}
              <div className="bg-[#103C2E] text-white p-5 rounded-2xl flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="text-[10px] uppercase font-bold text-[#D4AF37] block">Leading Candidate:</span>
                  <h4 className="text-lg font-black tracking-wide">
                    HON. UMAR YUSUF (DANMAJE YABO)
                  </h4>
                  <span className="text-xs text-emerald-300 font-bold">
                    Total Votes Cast: {totalDanmajeVotes.toLocaleString()}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-300 block">Main Opponent:</span>
                  <h4 className="text-base font-bold text-stone-200">
                    OPPOSITION CANDIDATE
                  </h4>
                  <span className="text-xs text-rose-300 font-bold">
                    Total Votes Cast: {totalOpponentVotes.toLocaleString()}
                  </span>
                </div>

                <div className="bg-white/10 px-4 py-2 rounded-xl border border-white/20">
                  <span className="text-[10px] uppercase font-bold text-[#D4AF37] block">Certified Lead Margin:</span>
                  <strong className="text-xl font-black text-[#D4AF37]">
                    {netMargin >= 0 ? `+${netMargin.toLocaleString()}` : netMargin.toLocaleString()} Votes
                  </strong>
                </div>
              </div>

              {/* Detailed Breakdown of Every Single Polling Unit Report */}
              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase text-[#103C2E] tracking-wider border-b border-stone-200 pb-1">
                  Comprehensive Polling Unit Tally & Inquiries Breakdown
                </h4>
                
                <table className="w-full text-left text-[11px] border-collapse border border-stone-300">
                  <thead>
                    <tr className="bg-stone-100 text-stone-700 font-black uppercase border-b border-stone-300">
                      <th className="p-2 border-r border-stone-300">PU Code & Name</th>
                      <th className="p-2 border-r border-stone-300">Ward / LGA</th>
                      <th className="p-2 border-r border-stone-300">Agent</th>
                      <th className="p-2 text-center border-r border-stone-300">Reg / Acc</th>
                      <th className="p-2 text-center border-r border-stone-300">Danmaje</th>
                      <th className="p-2 text-center border-r border-stone-300">Opponent</th>
                      <th className="p-2 text-center border-r border-stone-300">Margin</th>
                      <th className="p-2">Agent Inquiries & Incident Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {deduplicatedReports.map((rep) => {
                      const diff = rep.danmajeVotes - rep.opponentVotes;
                      return (
                        <tr key={rep.id} className="hover:bg-stone-50">
                          <td className="p-2 font-mono font-bold border-r border-stone-200">
                            {rep.pollingUnitCode}
                            <span className="block font-sans font-normal text-[10px] text-stone-600">{rep.pollingUnitName}</span>
                          </td>
                          <td className="p-2 border-r border-stone-200">
                            {rep.ward}
                            <span className="block text-[10px] text-stone-500">{rep.localGovernment}</span>
                          </td>
                          <td className="p-2 border-r border-stone-200">
                            <span className="font-bold">{rep.agentName}</span>
                            <span className="block text-[10px] font-mono text-stone-500">{rep.phone}</span>
                          </td>
                          <td className="p-2 text-center border-r border-stone-200 font-mono">
                            {rep.totalAccreditedVoters} / {rep.totalRegisteredVoters || 'N/A'}
                          </td>
                          <td className="p-2 text-center font-bold text-emerald-800 border-r border-stone-200">
                            {rep.danmajeVotes}
                            <span className="text-[9px] text-stone-400 block font-normal">[{rep.danmajePartyName || 'APC'}]</span>
                          </td>
                          <td className="p-2 text-center font-bold text-rose-800 border-r border-stone-200">
                            {rep.opponentVotes}
                            <span className="text-[9px] text-stone-400 block font-normal">[{rep.opponentPartyName || 'PDP'}]</span>
                          </td>
                          <td className="p-2 text-center font-black border-r border-stone-200">
                            {diff >= 0 ? `+${diff}` : diff}
                          </td>
                          <td className="p-2 text-[10px] text-stone-700 max-w-xs">
                            {rep.inquiryDetails && <div className="font-bold text-amber-900">Inquiry: {rep.inquiryDetails}</div>}
                            {rep.notes && <div>Remarks: {rep.notes}</div>}
                            {!rep.inquiryDetails && !rep.notes && <span className="text-stone-400 italic">No irregularities</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Official Attestation & Signatures */}
              <div className="pt-6 border-t-2 border-[#103C2E] space-y-4">
                <p className="text-[11px] text-stone-600 leading-relaxed italic text-center">
                  "I hereby solemnly declare and certify that this document is a comprehensive, authentic, and deduplicated 
                  electoral collation report containing every vote count, agent inquiry, and incident log transmitted from 
                  the designated Polling Units in Yabo and Shagari Federal Constituency."
                </p>

                <div className="grid grid-cols-3 gap-6 pt-6 text-center text-xs">
                  <div className="space-y-1">
                    <div className="border-b border-stone-800 pb-8 font-serif italic text-stone-400">
                      Sign: ___________________
                    </div>
                    <strong className="block font-bold">ALHAJI MUKHTAR YABO</strong>
                    <span className="text-[10px] text-stone-500 uppercase">Chief Constituency Collation Officer</span>
                  </div>

                  <div className="space-y-1">
                    <div className="border-b border-stone-800 pb-8 font-serif italic text-stone-400">
                      Sign: ___________________
                    </div>
                    <strong className="block font-bold">BARRISTER AMINU SHAGARI</strong>
                    <span className="text-[10px] text-stone-500 uppercase">Legal & Collation Agent Representative</span>
                  </div>

                  <div className="space-y-1">
                    <div className="border-b border-stone-800 pb-8 font-serif italic text-stone-400">
                      Sign: ___________________
                    </div>
                    <strong className="block font-bold">HON. (DR.) UMAR YUSUF (DANMAJE)</strong>
                    <span className="text-[10px] text-stone-500 uppercase">Member, House of Representatives</span>
                  </div>
                </div>

                <div className="text-center pt-4 text-[10px] text-stone-400 font-mono">
                  Official Security Seal • Timestamp: {new Date().toLocaleString()} • Form EC8A Central Dossier Series
                </div>
              </div>

            </div>

          </div>
        </div>
      )}
        </>
      )}

      {/* Admin Reply & Verification Modal for Election Report */}
      {replyingReport && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleSaveReportReply} className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#C6A15B] text-xs">
            <div className="flex justify-between items-center border-b border-stone-100 pb-3">
              <div>
                <h4 className="font-['Manrope'] font-extrabold text-base text-[#103C2E] uppercase">
                  Respond to Agent & Verify Result
                </h4>
                <span className="text-stone-500">{replyingReport.pollingUnitName} • {replyingReport.agentName}</span>
              </div>
              <button type="button" onClick={() => setReplyingReport(null)} className="text-stone-400 hover:text-stone-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            {replyingReport.inquiryDetails && (
              <div className="bg-amber-50 p-3 rounded-xl border border-amber-200 text-amber-950">
                <strong className="block text-[10px] uppercase">Agent Inquiry:</strong>
                <p>{replyingReport.inquiryDetails}</p>
              </div>
            )}
            <div className="space-y-1">
              <label className="font-bold text-[#103C2E] uppercase block">Verification Decision</label>
              <select
                value={reportVerifyStatus}
                onChange={(e) => setReportVerifyStatus(e.target.value as 'PENDING' | 'VERIFIED' | 'REJECTED')}
                className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-bold text-[#103C2E]"
              >
                <option value="VERIFIED">VERIFIED — Result Accepted</option>
                <option value="PENDING">PENDING — Needs Further Review</option>
                <option value="REJECTED">REJECTED — Correction Requested</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-bold text-[#103C2E] uppercase block">Official Admin Response (Visible to Agent)</label>
              <textarea
                rows={4}
                required
                placeholder="Write clear feedback or directives back to the polling unit agent..."
                value={reportReplyText}
                onChange={(e) => setReportReplyText(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:border-[#103C2E]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReplyingReport(null)} className="px-4 py-2.5 rounded-xl bg-stone-100 text-stone-700 font-bold uppercase cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={savingReply} className="px-5 py-2.5 rounded-xl bg-[#103C2E] disabled:opacity-60 text-white font-bold uppercase flex items-center gap-1.5 cursor-pointer">
                <Send className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{savingReply ? 'Saving...' : 'Send Response & Save'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Reply Modal for Field Incident Log */}
      {replyingIncident && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleSaveIncidentReply} className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#C6A15B] text-xs">
            <div className="flex justify-between items-center border-b border-stone-100 pb-3">
              <div>
                <h4 className="font-['Manrope'] font-extrabold text-base text-[#103C2E] uppercase">
                  Situation Room Incident Response
                </h4>
                <span className="text-stone-500">{replyingIncident.pollingUnitName} • {replyingIncident.agentName}</span>
              </div>
              <button type="button" onClick={() => setReplyingIncident(null)} className="text-stone-400 hover:text-stone-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-stone-50 p-3 rounded-xl border border-stone-200 text-stone-800">
              <strong className="block text-[10px] uppercase text-stone-500">{replyingIncident.category} ({replyingIncident.severity})</strong>
              <p>{replyingIncident.description}</p>
            </div>
            <div className="space-y-1">
              <label className="font-bold text-[#103C2E] uppercase block">Incident Status</label>
              <select
                value={incidentStatus}
                onChange={(e) => setIncidentStatus(e.target.value as 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED')}
                className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-bold text-[#103C2E]"
              >
                <option value="ACKNOWLEDGED">ACKNOWLEDGED — Situation Room Reviewing</option>
                <option value="RESOLVED">RESOLVED — Directive Issued</option>
                <option value="OPEN">OPEN — Remains Under Monitoring</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-bold text-[#103C2E] uppercase block">Direct Reply to Agent *</label>
              <textarea
                rows={4}
                required
                placeholder="Write official guidance or action taken to display in the agent portal..."
                value={incidentReplyText}
                onChange={(e) => setIncidentReplyText(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:border-[#103C2E]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReplyingIncident(null)} className="px-4 py-2.5 rounded-xl bg-stone-100 text-stone-700 font-bold uppercase cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={savingReply} className="px-5 py-2.5 rounded-xl bg-[#103C2E] disabled:opacity-60 text-white font-bold uppercase flex items-center gap-1.5 cursor-pointer">
                <Send className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{savingReply ? 'Saving...' : 'Send Reply to Agent'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
