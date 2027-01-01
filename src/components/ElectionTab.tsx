import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { PollingUnitAgentLink, ElectionReport, AgentIncidentReport } from '../types';
import { X, Trash2, Printer, Download, CheckCircle2, ShieldCheck, BarChart3, CheckSquare, FileCheck, CreditCard, MessageSquare, Reply, RefreshCw, AlertTriangle, Send, Shield, UserCheck, Ban, RotateCcw, Loader2, Edit3, Archive, Unlink, Power, MapPin, Navigation } from 'lucide-react';
import { generateElectionCollationCertificatePdf, triggerPdfDownload } from '../utils/clientPdfGenerator';
import { ElectionAnalyticsModule } from './admin/ElectionAnalyticsModule';
import { ResultSheetEvidenceReview } from './admin/ResultSheetEvidenceReview';
import { AgentIdCardManagement } from './admin/AgentIdCardManagement';
import { PollingUnitInteractiveMap } from './PollingUnitInteractiveMap';
import { GpsCoordinateEnrollment } from './GpsCoordinateEnrollment';
import { ConstituencyLocationSelector, ConstituencyLocationValue } from './ConstituencyLocationSelector';
import {
  OFFICIAL_LGAS_CATALOG,
  OFFICIAL_WARDS_CATALOG,
  normalizeLocationText,
  resolveCanonicalLga,
  resolveCanonicalWard,
} from '../../shared/constituency.ts';
import {
  AdminElectionOverviewPayload,
  AgentDeletePreviewResponse,
  deactivateAdminAgentApi,
  deleteAdminAgentApi,
  deleteAdminReportApi,
  fetchAdminAgentDeletePreviewApi,
  fetchAdminElectionOverviewApi,
  purgeOrphanedReportsApi,
  reactivateAdminAgentApi,
  removeAdminAgentAssignmentApi,
  respondAdminIncidentApi,
  reviewAdminAgentApplicationApi,
  updateAdminAgentApi,
  verifyAdminReportApi
} from '../utils/electionApi';
import { ConfirmDeleteModal } from './admin/ConfirmDeleteModal';

interface Props {
  agents: PollingUnitAgentLink[];
  setAgents: React.Dispatch<React.SetStateAction<PollingUnitAgentLink[]>>;
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
  isChiefAdmin?: boolean;
}

type AgentFilterTab = 'ALL' | 'PENDING' | 'APPROVED' | 'BLOCKED';

export const ElectionTab: React.FC<Props> = ({
  agents,
  setAgents,
  electionReports,
  setElectionReports,
  isChiefAdmin = false,
}) => {
  const [agentFilter, setAgentFilter] = useState<AgentFilterTab>('ALL');
  const [reviewTargetAgent, setReviewTargetAgent] = useState<PollingUnitAgentLink | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'ARCHIVE'>('APPROVE');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewLgaId, setReviewLgaId] = useState('');
  const [reviewLga, setReviewLga] = useState('');
  const [reviewWardId, setReviewWardId] = useState('');
  const [reviewWard, setReviewWard] = useState('');
  const [reviewPuName, setReviewPuName] = useState('');
  const [reviewPuCode, setReviewPuCode] = useState('');
  const [reviewPuId, setReviewPuId] = useState('');
  const [reviewModalError, setReviewModalError] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [editTargetAgent, setEditTargetAgent] = useState<PollingUnitAgentLink | null>(null);
  const [editAgentName, setEditAgentName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPartyName, setEditPartyName] = useState('ADC');
  const [editDesignation, setEditDesignation] = useState('Polling Unit Agent');
  const [editStatus, setEditStatus] = useState<'PENDING' | 'ACTIVE' | 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'REVOKED' | 'SUSPENDED' | 'DEACTIVATED' | 'ARCHIVED'>('PENDING');
  const [editLocation, setEditLocation] = useState<ConstituencyLocationValue>({
    lgaId: '',
    localGovernment: '',
    wardId: '',
    ward: '',
    pollingUnitId: '',
    pollingUnitName: '',
    pollingUnitCode: '',
  });
  const [editModalError, setEditModalError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyAgentKey, setBusyAgentKey] = useState<string | null>(null);
  const [deleteConfirmAgent, setDeleteConfirmAgent] = useState<PollingUnitAgentLink | null>(null);
  const [deleteAgentError, setDeleteAgentError] = useState<string | null>(null);
  const [deletePreview, setDeletePreview] = useState<AgentDeletePreviewResponse | null>(null);
  const [deletePreviewLoading, setDeletePreviewLoading] = useState(false);
  const [removeAssignmentTarget, setRemoveAssignmentTarget] = useState<PollingUnitAgentLink | null>(null);
  const [removeAssignmentBusy, setRemoveAssignmentBusy] = useState(false);
  const [removeAssignmentError, setRemoveAssignmentError] = useState<string | null>(null);
  const [deleteReportTarget, setDeleteReportTarget] = useState<ElectionReport | null>(null);
  const [deleteReportBusy, setDeleteReportBusy] = useState(false);
  const [deleteReportError, setDeleteReportError] = useState<string | null>(null);
  const [showPurgeOrphansModal, setShowPurgeOrphansModal] = useState(false);
  const [purgingOrphans, setPurgingOrphans] = useState(false);
  const [purgeOrphansError, setPurgeOrphansError] = useState<string | null>(null);

  const [showCollationDocket, setShowCollationDocket] = useState(false);
  const [downloadingCollationPdf, setDownloadingCollationPdf] = useState(false);
  const [subView, setSubView] = useState<'transmission' | 'id_cards' | 'inquiries' | 'analytics' | 'evidence_review' | 'pu_map' | 'gps_enrollment'>('transmission');

  const [overviewSnapshot, setOverviewSnapshot] = useState<AdminElectionOverviewPayload | null>(null);
  const [overviewLoadError, setOverviewLoadError] = useState<string | null>(null);
  const [syncingServer, setSyncingServer] = useState(false);
  const [savingReply, setSavingReply] = useState(false);
  const [showAuditLogsPanel, setShowAuditLogsPanel] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Incident & Inquiry Admin Response States
  const [incidents, setIncidents] = useState<AgentIncidentReport[]>([]);
  const [replyingReport, setReplyingReport] = useState<ElectionReport | null>(null);
  const [reportReplyText, setReportReplyText] = useState('');
  const [reportReplyError, setReportReplyError] = useState('');
  const [reportVerifyStatus, setReportVerifyStatus] = useState<'PENDING' | 'VERIFIED' | 'REJECTED'>('VERIFIED');
  const [replyingIncident, setReplyingIncident] = useState<AgentIncidentReport | null>(null);
  const [incidentReplyText, setIncidentReplyText] = useState('');
  const [incidentReplyError, setIncidentReplyError] = useState('');
  const [incidentStatus, setIncidentStatus] = useState<'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'>('RESOLVED');

  const syncFromServer = useCallback(async (showFeedback = false) => {
    setSyncingServer(true);
    try {
      const overview = await fetchAdminElectionOverviewApi();
      const authoritativeAgents: PollingUnitAgentLink[] = overview.agents || [];

      setOverviewSnapshot({ ...overview, agents: authoritativeAgents });
      setOverviewLoadError(null);
      setAgents(authoritativeAgents);
      setElectionReports(overview.electionReports || []);
      setIncidents(overview.incidents || []);

      if (showFeedback) {
        setActionBanner({
          type: 'success',
          text: `Live sync complete: ${authoritativeAgents.length} agents, ${(overview.electionReports || []).length} reports, ${(overview.incidents || []).length} incidents.`
        });
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to synchronize election overview from server.';
      setOverviewLoadError(msg);
      setActionBanner({
        type: 'error',
        text: msg
      });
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

  const pendingAgentCount = agents.filter(a => (a.status || 'PENDING').toUpperCase() === 'PENDING').length;
  const approvedAgentCount = agents.filter(a => {
    const s = (a.status || '').toUpperCase();
    return (s === 'ACTIVE' || s === 'VERIFIED' || s === 'SUBMITTED') && a.isActive !== false;
  }).length;
  const blockedAgentCount = agents.filter(a => {
    const s = (a.status || '').toUpperCase();
    return s === 'REJECTED' || s === 'SUSPENDED' || s === 'REVOKED' || s === 'DEACTIVATED' || s === 'ARCHIVED' || a.isActive === false;
  }).length;

  const filteredAgents = useMemo(() => {
    if (agentFilter === 'PENDING') {
      return agents.filter(a => (a.status || 'PENDING').toUpperCase() === 'PENDING');
    }
    if (agentFilter === 'APPROVED') {
      return agents.filter(a => {
        const s = (a.status || '').toUpperCase();
        return (s === 'ACTIVE' || s === 'VERIFIED' || s === 'SUBMITTED') && a.isActive !== false;
      });
    }
    if (agentFilter === 'BLOCKED') {
      return agents.filter(a => {
        const s = (a.status || '').toUpperCase();
        return s === 'REJECTED' || s === 'SUSPENDED' || s === 'REVOKED' || s === 'DEACTIVATED' || s === 'ARCHIVED' || a.isActive === false;
      });
    }
    return agents;
  }, [agents, agentFilter]);

  const pendingIdCardCount = agents.filter(a => a.idCardStatus === 'PENDING_APPROVAL').length;
  const openIncidentsCount = incidents.filter(i => i.status === 'OPEN').length + electionReports.filter(r => r.inquiryDetails && !r.adminResponse).length;

  const handleSaveReportReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingReport || savingReply) return;
    setSavingReply(true);
    setReportReplyError('');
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
      const msg = err?.message || 'Failed to save report verification decision.';
      setReportReplyError(msg);
      setActionBanner({ type: 'error', text: msg });
    } finally {
      setSavingReply(false);
    }
  };

  const handleSaveIncidentReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingIncident || savingReply) return;
    setSavingReply(true);
    setIncidentReplyError('');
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
      const msg = err?.message || 'Failed to respond to field incident.';
      setIncidentReplyError(msg);
      setActionBanner({ type: 'error', text: msg });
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

  const orphanedReportIdSet = useMemo(() => {
    const validAgentIds = new Set<string>();
    const validTokensLower = new Set<string>();
    for (const ag of agents) {
      if (ag.id) {
        validAgentIds.add(ag.id);
        validTokensLower.add(ag.id.trim().toLowerCase());
      }
      if (ag.token) validTokensLower.add(ag.token.trim().toLowerCase());
      if (ag.uniqueToken) validTokensLower.add(ag.uniqueToken.trim().toLowerCase());
    }
    const ids = new Set<string>();
    for (const r of electionReports) {
      const repAgentId = (r.agentId || '').trim();
      if (repAgentId && validAgentIds.has(repAgentId)) continue;
      const linkVal = (r.linkId || '').trim().toLowerCase();
      if (linkVal && validTokensLower.has(linkVal)) continue;
      ids.add(r.id);
    }
    for (const id of overviewSnapshot?.orphanedReportIds || []) {
      if (electionReports.some((r) => r.id === id)) ids.add(id);
    }
    return ids;
  }, [agents, electionReports, overviewSnapshot]);

  const confirmPurgeOrphanedReports = async () => {
    if (purgingOrphans) return;
    setPurgingOrphans(true);
    setPurgeOrphansError(null);
    setActionBanner(null);
    try {
      const result = await purgeOrphanedReportsApi();
      const c = result.purgedCounts;
      setShowPurgeOrphansModal(false);
      setActionBanner({
        type: 'success',
        text: `Permanently removed ${c.electionReports} orphaned report(s), ${c.candidateVoteScores} vote score(s), ${c.ec8aDocuments} EC8A file(s), and ${c.incidents} orphaned incident(s) from previously deleted agents.`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setPurgeOrphansError(
        err?.message || 'Unable to purge orphaned election reports (Chief Administrator privilege required).'
      );
    } finally {
      setPurgingOrphans(false);
    }
  };

  const availablePollingUnits = useMemo(
    () => overviewSnapshot?.master?.pollingUnits || [],
    [overviewSnapshot]
  );

  const resolveAgentLocationState = useCallback(
    (agent: PollingUnitAgentLink) => {
      const effectiveLgas = overviewSnapshot?.master?.lgas?.length
        ? overviewSnapshot.master.lgas
        : OFFICIAL_LGAS_CATALOG;
      const effectiveWards = overviewSnapshot?.master?.wards?.length
        ? overviewSnapshot.master.wards
        : OFFICIAL_WARDS_CATALOG;
      const assignments = (overviewSnapshot?.master?.agentAssignments || []).filter(
        (a) => a.agentId === agent.id
      );
      const existingAssignment =
        assignments.find((a) => a.status === 'ACTIVE') ||
        assignments.find((a) => a.status === 'REVOKED') ||
        assignments[0];

      const agentWardInput = agent.ward || agent.wardName || '';
      const canonicalWardRes = resolveCanonicalWard(
        {
          localGovernment: agent.localGovernment || '',
          ward: agentWardInput,
        },
        effectiveLgas,
        effectiveWards
      );
      const canonicalLgaRes = canonicalWardRes.ok
        ? { ok: true as const, lga: canonicalWardRes.lga }
        : resolveCanonicalLga({ localGovernment: agent.localGovernment || '' }, effectiveLgas);

      let matchedPu = existingAssignment?.pollingUnitId
        ? availablePollingUnits.find((pu) => pu.id === existingAssignment.pollingUnitId)
        : undefined;

      if (!matchedPu && canonicalWardRes.ok) {
        const wardPus = availablePollingUnits.filter(
          (pu) => pu.lgaId === canonicalWardRes.lga.id && pu.wardId === canonicalWardRes.ward.id
        );
        const normCode = normalizeLocationText(agent.pollingUnitCode);
        const normName = normalizeLocationText(agent.pollingUnitName);

        let exactCandidates: typeof wardPus = [];
        if (normCode && normName) {
          // Both submitted code and name must agree on the same official PU record
          exactCandidates = wardPus.filter(
            (pu) =>
              normalizeLocationText(pu.code) === normCode &&
              normalizeLocationText(pu.name) === normName
          );
        } else if (normCode) {
          exactCandidates = wardPus.filter((pu) => normalizeLocationText(pu.code) === normCode);
        } else if (normName) {
          exactCandidates = wardPus.filter((pu) => normalizeLocationText(pu.name) === normName);
        }

        if (exactCandidates.length === 1) {
          matchedPu = exactCandidates[0];
        }
      }

      return {
        matchedPu,
        lgaId: matchedPu?.lgaId || (canonicalLgaRes.ok ? canonicalLgaRes.lga.id : ''),
        localGovernment:
          matchedPu?.lgaName ||
          (canonicalLgaRes.ok ? canonicalLgaRes.lga.name : agent.localGovernment || ''),
        wardId: matchedPu?.wardId || (canonicalWardRes.ok ? canonicalWardRes.ward.id : ''),
        ward:
          matchedPu?.wardName ||
          (canonicalWardRes.ok ? canonicalWardRes.ward.name : agentWardInput),
        pollingUnitId: matchedPu?.id || '',
        pollingUnitName: matchedPu?.name || agent.pollingUnitName || '',
        pollingUnitCode: matchedPu?.code || agent.pollingUnitCode || '',
      };
    },
    [availablePollingUnits, overviewSnapshot]
  );

  const openReviewModal = (
    agent: PollingUnitAgentLink,
    initialDecision: 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'ARCHIVE'
  ) => {
    const loc = resolveAgentLocationState(agent);
    setReviewTargetAgent(agent);
    setReviewDecision(initialDecision);
    setReviewNotes(agent.approvalNotes || '');
    setReviewLgaId(loc.lgaId);
    setReviewLga(loc.localGovernment);
    setReviewWardId(loc.wardId);
    setReviewWard(loc.ward);
    setReviewPuName(loc.pollingUnitName);
    setReviewPuCode(loc.pollingUnitCode);
    setReviewPuId(loc.pollingUnitId);
    setReviewModalError('');
  };

  const openEditModal = (agent: PollingUnitAgentLink) => {
    const loc = resolveAgentLocationState(agent);
    const normalizedStatus = (agent.status || 'PENDING').toUpperCase();
    const validStatus = (
      ['PENDING', 'ACTIVE', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REVOKED', 'SUSPENDED', 'DEACTIVATED', 'ARCHIVED'].includes(
        normalizedStatus
      )
        ? normalizedStatus
        : 'PENDING'
    ) as 'PENDING' | 'ACTIVE' | 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'REVOKED' | 'SUSPENDED' | 'DEACTIVATED' | 'ARCHIVED';

    setEditTargetAgent(agent);
    setEditAgentName(agent.fullName || agent.agentName || '');
    setEditPhone(agent.phone || '');
    setEditEmail(agent.email || '');
    setEditPartyName(agent.partyName || 'ADC');
    setEditDesignation(agent.designation || 'Polling Unit Agent');
    setEditStatus(validStatus);
    setEditLocation({
      lgaId: loc.lgaId,
      localGovernment: loc.localGovernment,
      wardId: loc.wardId,
      ward: loc.ward,
      pollingUnitId: loc.pollingUnitId,
      pollingUnitName: loc.pollingUnitName,
      pollingUnitCode: loc.pollingUnitCode,
    });
    setEditModalError('');
  };

  const handleSubmitAgentReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTargetAgent || submittingReview) return;

    const isActivation = reviewDecision === 'APPROVE' || reviewDecision === 'REACTIVATE';
    let payload: Parameters<typeof reviewAdminAgentApplicationApi>[1];

    if (isActivation) {
      const canonicalPu = availablePollingUnits.find((pu) => pu.id === reviewPuId.trim());
      if (!canonicalPu) {
        setReviewModalError(
          `${reviewDecision === 'APPROVE' ? 'Approval' : 'Reactivation'} is blocked until you select an existing verified polling unit record from the database dropdown.`
        );
        return;
      }
      if (reviewLgaId && canonicalPu.lgaId !== reviewLgaId) {
        setReviewModalError('Selected polling unit does not belong to the chosen Local Government Area.');
        return;
      }
      if (reviewWardId && canonicalPu.wardId !== reviewWardId) {
        setReviewModalError('Selected polling unit does not belong to the chosen Ward.');
        return;
      }
      const conflict = (overviewSnapshot?.master?.agentAssignments || []).find(
        (a) =>
          a.status === 'ACTIVE' &&
          a.pollingUnitId === canonicalPu.id &&
          a.agentId !== reviewTargetAgent.id
      );
      if (conflict) {
        setReviewModalError(
          `Polling unit "${canonicalPu.name}" (${canonicalPu.code}) is already assigned to another active agent (${conflict.agentId}). Select a different polling unit or reassign the other agent first.`
        );
        return;
      }
      // Send exact canonical DB record fields so stale applicant text never triggers a false mismatch
      payload = {
        decision: reviewDecision,
        notes: reviewNotes.trim(),
        lgaId: canonicalPu.lgaId,
        localGovernment: canonicalPu.lgaName,
        wardId: canonicalPu.wardId,
        ward: canonicalPu.wardName,
        pollingUnitId: canonicalPu.id,
        pollingUnitName: canonicalPu.name,
        pollingUnitCode: canonicalPu.code,
      };
    } else {
      // REJECT / SUSPEND: never send stale/mismatched location fields that could block rejecting an invalid application
      payload = {
        decision: reviewDecision,
        notes: reviewNotes.trim(),
      };
    }

    setSubmittingReview(true);
    setReviewModalError('');
    setActionBanner(null);
    try {
      const updated = await reviewAdminAgentApplicationApi(reviewTargetAgent.id, payload);
      setAgents(prev => prev.map(a => (a.id === updated.id ? updated : a)));
      setActionBanner({
        type: 'success',
        text: `Application decision (${reviewDecision}) saved for ${updated.fullName || updated.agentName}.`,
      });
      setReviewTargetAgent(null);
      await syncFromServer(false);
    } catch (err: any) {
      const msg = err?.message || 'Unable to save application review decision.';
      setReviewModalError(msg);
      setActionBanner({ type: 'error', text: msg });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSubmitEditAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTargetAgent || savingEdit) return;

    const isOperationalEdit =
      editStatus === 'ACTIVE' || editStatus === 'VERIFIED' || editStatus === 'SUBMITTED';
    const canonicalPu = editLocation.pollingUnitId.trim()
      ? availablePollingUnits.find((pu) => pu.id === editLocation.pollingUnitId.trim())
      : undefined;

    if (isOperationalEdit && !canonicalPu) {
      setEditModalError(
        `Setting status to ${editStatus} requires selecting a verified official polling unit from the database dropdown.`
      );
      return;
    }
    if (isOperationalEdit && canonicalPu) {
      const conflict = (overviewSnapshot?.master?.agentAssignments || []).find(
        (a) =>
          a.status === 'ACTIVE' &&
          a.pollingUnitId === canonicalPu.id &&
          a.agentId !== editTargetAgent.id
      );
      if (conflict) {
        setEditModalError(
          `Polling unit "${canonicalPu.name}" (${canonicalPu.code}) is already assigned to another active agent (${conflict.agentId}).`
        );
        return;
      }
    }

    setSavingEdit(true);
    setEditModalError('');
    setActionBanner(null);
    try {
      const updated = await updateAdminAgentApi(editTargetAgent.id, {
        agentName: editAgentName.trim(),
        phone: editPhone.trim(),
        email: editEmail.trim() || undefined,
        partyName: editPartyName.trim() || undefined,
        designation: editDesignation.trim() || undefined,
        status: editStatus,
        ...(canonicalPu
          ? {
              lgaId: canonicalPu.lgaId,
              localGovernment: canonicalPu.lgaName,
              wardId: canonicalPu.wardId,
              ward: canonicalPu.wardName,
              pollingUnitId: canonicalPu.id,
              pollingUnitName: canonicalPu.name,
              pollingUnitCode: canonicalPu.code,
            }
          : {}),
      });
      setAgents(prev => prev.map(a => (a.id === updated.id ? updated : a)));
      setActionBanner({
        type: 'success',
        text: `Profile & status updated for ${updated.fullName || updated.agentName} (${updated.status}).`,
      });
      setEditTargetAgent(null);
      await syncFromServer(false);
    } catch (err: any) {
      const msg = err?.message || 'Unable to save agent profile changes.';
      setEditModalError(msg);
      setActionBanner({ type: 'error', text: msg });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleQuickReviewAction = async (
    agent: PollingUnitAgentLink,
    decision: 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE'
  ) => {
    if (busyAgentKey) return;
    if (decision === 'APPROVE') {
      openReviewModal(agent, 'APPROVE');
      return;
    }
    let reactivatePu: (typeof availablePollingUnits)[number] | undefined;
    if (decision === 'REACTIVATE') {
      const loc = resolveAgentLocationState(agent);
      reactivatePu = loc.pollingUnitId
        ? availablePollingUnits.find((pu) => pu.id === loc.pollingUnitId)
        : undefined;
      if (!reactivatePu) {
        openReviewModal(agent, 'REACTIVATE');
        setReviewModalError('Select a verified official polling unit from the database to reactivate this agent.');
        return;
      }
      const conflict = (overviewSnapshot?.master?.agentAssignments || []).find(
        (a) =>
          a.status === 'ACTIVE' &&
          a.pollingUnitId === reactivatePu!.id &&
          a.agentId !== agent.id
      );
      if (conflict) {
        openReviewModal(agent, 'REACTIVATE');
        setReviewModalError(
          `Polling unit "${reactivatePu.name}" (${reactivatePu.code}) is already assigned to another active agent (${conflict.agentId}). Select an available polling unit to reactivate.`
        );
        return;
      }
    }
    setBusyAgentKey(`${agent.id}:${decision}`);
    setActionBanner(null);
    try {
      const updated = await reviewAdminAgentApplicationApi(
        agent.id,
        reactivatePu
          ? {
              decision,
              pollingUnitId: reactivatePu.id,
              lgaId: reactivatePu.lgaId,
              localGovernment: reactivatePu.lgaName,
              wardId: reactivatePu.wardId,
              ward: reactivatePu.wardName,
              pollingUnitName: reactivatePu.name,
              pollingUnitCode: reactivatePu.code,
            }
          : { decision }
      );
      setAgents(prev => prev.map(a => (a.id === updated.id ? updated : a)));
      setActionBanner({
        type: 'success',
        text: `Agent ${updated.fullName || updated.agentName} status updated to ${updated.status}.`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to update agent status.' });
    } finally {
      setBusyAgentKey(null);
    }
  };

  const handleDeleteAgent = async (agent: PollingUnitAgentLink) => {
    if (busyAgentKey) return;
    setDeleteAgentError(null);
    setDeletePreview(null);
    setDeleteConfirmAgent(agent);
    setDeletePreviewLoading(true);
    try {
      const preview = await fetchAdminAgentDeletePreviewApi(agent.id);
      setDeletePreview((curr) => (curr && curr.agentId !== preview.agentId ? curr : preview));
    } catch (err: any) {
      setDeleteAgentError(
        err?.message || 'Unable to load live record counts for this agent. You can retry or cancel.'
      );
    } finally {
      setDeletePreviewLoading(false);
    }
  };

  const confirmDeleteAgent = async () => {
    const agent = deleteConfirmAgent;
    if (!agent || busyAgentKey) return;
    setBusyAgentKey(`${agent.id}:DELETE`);
    setDeleteAgentError(null);
    setActionBanner(null);
    try {
      const result = await deleteAdminAgentApi(agent.id);
      const tokenVal = agent.token || agent.uniqueToken;
      setAgents(prev => prev.filter(a => a.id !== agent.id));
      setElectionReports(prev =>
        prev.filter(
          r =>
            r.agentId !== agent.id &&
            r.linkId !== agent.id &&
            (!tokenVal || r.linkId !== tokenVal)
        )
      );
      setIncidents(prev =>
        prev.filter(
          inc =>
            inc.agentId !== agent.id &&
            inc.linkId !== agent.id &&
            (!tokenVal || inc.linkId !== tokenVal)
        )
      );
      if (reviewTargetAgent?.id === agent.id) setReviewTargetAgent(null);
      if (editTargetAgent?.id === agent.id) setEditTargetAgent(null);
      if (
        replyingReport &&
        (replyingReport.agentId === agent.id ||
          replyingReport.linkId === agent.id ||
          (tokenVal && replyingReport.linkId === tokenVal))
      ) {
        setReplyingReport(null);
      }
      if (
        replyingIncident &&
        (replyingIncident.agentId === agent.id ||
          replyingIncident.linkId === agent.id ||
          (tokenVal && replyingIncident.linkId === tokenVal))
      ) {
        setReplyingIncident(null);
      }
      setDeleteConfirmAgent(null);
      setDeletePreview(null);
      const c = result.deletedCounts;
      const summaryParts: string[] = [];
      if (c) {
        summaryParts.push(`${c.electionReports} report(s)`);
        if (c.candidateVoteScores > 0) summaryParts.push(`${c.candidateVoteScores} vote score(s)`);
        summaryParts.push(`${c.ec8aDocuments} EC8A file(s)`);
        summaryParts.push(`${c.incidents} incident(s)`);
        summaryParts.push(`${c.idCards} ID card(s)`);
        summaryParts.push(`${c.assignments} assignment(s)`);
        if (c.notifications > 0) summaryParts.push(`${c.notifications} notification(s)`);
        if ((c.verificationRecords || 0) > 0) {
          summaryParts.push(`${c.verificationRecords} verification record(s)`);
        }
        if (c.mediaAssets > 0 || (c.storageFiles || 0) > 0) {
          summaryParts.push(`${Math.max(c.mediaAssets, c.storageFiles || 0)} uploaded file(s)`);
        }
      }
      const summary = summaryParts.length > 0 ? ` Permanently removed: ${summaryParts.join(', ')}.` : '';
      const warningNote =
        result.storageWarnings && result.storageWarnings.length > 0
          ? ` Storage cleanup note: ${result.storageWarnings.length} file warning(s) recorded.`
          : '';
      setActionBanner({
        type: 'success',
        text: `Permanently deleted agent ${agent.fullName || agent.agentName} and all linked records.${summary}${warningNote}`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setDeleteAgentError(
        err?.message || 'Unable to permanently delete agent record (Chief Administrator privilege required).'
      );
    } finally {
      setBusyAgentKey(null);
    }
  };

  const handleSoftDeactivateOrArchive = async (
    agent: PollingUnitAgentLink,
    mode: 'DEACTIVATE' | 'ARCHIVE'
  ) => {
    if (busyAgentKey) return;
    setBusyAgentKey(`${agent.id}:${mode}`);
    setActionBanner(null);
    try {
      const res = await deactivateAdminAgentApi(agent.id, {
        mode,
        revokeAssignment: false,
      });
      setAgents(prev => prev.map(a => (a.id === res.agent.id ? res.agent : a)));
      setActionBanner({
        type: 'success',
        text: `${mode === 'ARCHIVE' ? 'Archived' : 'Deactivated'} ${res.agent.fullName || res.agent.agentName}. Original registration details, login identity, and submitted reports remain preserved for recovery.`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || `Unable to ${mode.toLowerCase()} agent account.` });
    } finally {
      setBusyAgentKey(null);
    }
  };

  const handleReactivateAgent = async (agent: PollingUnitAgentLink) => {
    if (busyAgentKey) return;
    setBusyAgentKey(`${agent.id}:REACTIVATE`);
    setActionBanner(null);
    try {
      const res = await reactivateAdminAgentApi(agent.id);
      setAgents(prev => prev.map(a => (a.id === res.agent.id ? res.agent : a)));
      setActionBanner({
        type: 'success',
        text: `Reactivated ${res.agent.fullName || res.agent.agentName} with preserved identity and credentials.${res.assignmentRestored ? ' Polling unit assignment restored.' : ''}`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to reactivate agent account.' });
    } finally {
      setBusyAgentKey(null);
    }
  };

  const confirmRemoveAssignmentOnly = async () => {
    const agent = removeAssignmentTarget;
    if (!agent || removeAssignmentBusy) return;
    setRemoveAssignmentBusy(true);
    setRemoveAssignmentError(null);
    setActionBanner(null);
    try {
      const res = await removeAdminAgentAssignmentApi(agent.id, {
        mode: 'DELETE',
        reason: 'Polling unit assignment removed by administrator (agent identity preserved)',
      });
      setAgents(prev => prev.map(a => (a.id === res.agent.id ? res.agent : a)));
      setRemoveAssignmentTarget(null);
      setActionBanner({
        type: 'success',
        text: `Removed polling unit assignment for ${agent.fullName || agent.agentName}. Their account, credentials, registration profile, and past reports remain intact.`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setRemoveAssignmentError(err?.message || 'Unable to remove polling unit assignment.');
    } finally {
      setRemoveAssignmentBusy(false);
    }
  };

  const confirmDeleteSingleReportOnly = async () => {
    const rep = deleteReportTarget;
    if (!rep || deleteReportBusy) return;
    setDeleteReportBusy(true);
    setDeleteReportError(null);
    setActionBanner(null);
    try {
      await deleteAdminReportApi(rep.id, {
        reason: 'Single election report deleted by administrator (agent identity & assignment preserved)',
        resetAgentSubmissionStatus: true,
      });
      setElectionReports(prev => prev.filter(r => r.id !== rep.id));
      setDeleteReportTarget(null);
      setActionBanner({
        type: 'success',
        text: `Moved report for ${rep.pollingUnitName} to Global Recycle Bin. Submitting agent's identity, credentials, registration details, and polling unit assignment remain completely preserved.`,
      });
      await syncFromServer(false);
    } catch (err: any) {
      setDeleteReportError(err?.message || 'Unable to delete election report.');
    } finally {
      setDeleteReportBusy(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            10. ELECTION RESULTS &amp; AGENT APPLICATIONS
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Review self-registered Election Agent applications, verify polling unit assignments, and collate live reports from Supabase.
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
      <div className="grid grid-cols-1 xs:grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 border-b border-stone-200 pb-3 w-full min-w-0">
        <button
          type="button"
          onClick={() => setSubView('transmission')}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'transmission'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <CheckSquare className="w-4 h-4 shrink-0" />
          <span className="break-words">Agent Registration Applications</span>
          {pendingAgentCount > 0 && (
            <span className="bg-amber-400 text-[#09291F] px-1.5 py-0.5 rounded text-[10px] font-black tabular-nums shrink-0">
              {pendingAgentCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { void syncFromServer(false); setSubView('id_cards'); }}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'id_cards'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <CreditCard className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="break-words">ID Card Enrollments &amp; Registry</span>
          {pendingIdCardCount > 0 && (
            <span className="bg-amber-400 text-[#09291F] px-1.5 py-0.5 rounded text-[10px] font-black tabular-nums shrink-0">
              {pendingIdCardCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => { void syncFromServer(false); setSubView('inquiries'); }}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'inquiries'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <MessageSquare className="w-4 h-4 text-emerald-500 shrink-0" />
          <span className="break-words">Inquiries &amp; Incident Logs</span>
          {openIncidentsCount > 0 && (
            <span className="bg-rose-500 text-white px-1.5 py-0.5 rounded text-[10px] font-black tabular-nums shrink-0">
              {openIncidentsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubView('analytics')}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'analytics'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <BarChart3 className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="break-words">Election Analytics</span>
        </button>

        <button
          type="button"
          onClick={() => setSubView('evidence_review')}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'evidence_review'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <FileCheck className="w-4 h-4 text-emerald-500 shrink-0" />
          <span className="break-words">Form EC8A Evidence Review</span>
        </button>

        <button
          type="button"
          onClick={() => setSubView('pu_map')}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'pu_map'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <MapPin className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="break-words">Polling Unit Map</span>
        </button>

        <button
          type="button"
          onClick={() => setSubView('gps_enrollment')}
          className={`min-w-0 max-w-full px-3 sm:px-4 py-2 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center sm:justify-start gap-2 text-center sm:text-left leading-tight ${
            subView === 'gps_enrollment'
              ? 'bg-[#103C2E] text-white shadow-sm'
              : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
          }`}
        >
          <Navigation className="w-4 h-4 text-emerald-500 shrink-0" />
          <span className="break-words">GPS Enrollment</span>
        </button>
      </div>

      {subView === 'id_cards' ? (
        <AgentIdCardManagement
          agents={agents}
          setAgents={setAgents}
          onSyncFromStorage={() => void syncFromServer(true)}
          isChiefAdmin={isChiefAdmin}
        />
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
      ) : subView === 'pu_map' ? (
        <PollingUnitInteractiveMap
          mode="admin"
          canEditCoordinates={true}
          onOpenGpsEnrollment={() => setSubView('gps_enrollment')}
        />
      ) : subView === 'gps_enrollment' ? (
        <GpsCoordinateEnrollment
          canEdit={true}
          onBackToPublicMap={() => setSubView('pu_map')}
        />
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

      {/* Admin Agent Application Review Full-Screen View */}
      {reviewTargetAgent && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-3xl mx-auto w-full flex justify-between items-center gap-4">
              <div>
                <h4 className="font-bold text-white text-base uppercase flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#C6A15B]" />
                  <span>Review Agent Application</span>
                </h4>
                <span className="text-xs text-emerald-200">
                  {reviewTargetAgent.fullName || reviewTargetAgent.agentName}
                  {reviewTargetAgent.username ? ` (@${reviewTargetAgent.username})` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReviewTargetAgent(null)}
                className="p-2 rounded-xl bg-white/10 hover:bg-rose-700 text-white cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
            <div className="max-w-3xl mx-auto w-full bg-white rounded-2xl p-4 sm:p-6 space-y-4 shadow-sm border border-[#C6A15B]/60">

            {/* Applicant Submitted Registration Information */}
            <div className="bg-stone-50 border border-stone-200 rounded-2xl p-3.5 text-xs space-y-1.5">
              <span className="font-bold text-[#103C2E] uppercase text-[10px] tracking-wider block">
                Applicant Submitted Registration
              </span>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-stone-500 text-[10px] block">Local Government:</span>
                  <span className="font-bold text-stone-900">{reviewTargetAgent.localGovernment || 'None'}</span>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] block">Ward:</span>
                  <span className="font-bold text-stone-900">{reviewTargetAgent.ward || reviewTargetAgent.wardName || 'None'}</span>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] block">Polling Unit:</span>
                  <span className="font-bold text-stone-900">{reviewTargetAgent.pollingUnitName || 'None'}</span>
                </div>
                <div>
                  <span className="text-stone-500 text-[10px] block">Polling Unit Code:</span>
                  <span className="font-mono font-bold text-stone-900">{reviewTargetAgent.pollingUnitCode || 'None provided'}</span>
                </div>
              </div>
            </div>

            {/* Database Verification Status */}
            {(() => {
              const isActivationDecision =
                reviewDecision === 'APPROVE' || reviewDecision === 'REACTIVATE';
              const selectedCanonicalPu = reviewPuId
                ? availablePollingUnits.find((pu) => pu.id === reviewPuId)
                : undefined;
              const activeConflict = selectedCanonicalPu
                ? (overviewSnapshot?.master?.agentAssignments || []).find(
                    (a) =>
                      a.status === 'ACTIVE' &&
                      a.pollingUnitId === selectedCanonicalPu.id &&
                      a.agentId !== reviewTargetAgent.id
                  )
                : undefined;
              const differsFromSubmitted =
                Boolean(selectedCanonicalPu) &&
                (normalizeLocationText(selectedCanonicalPu?.code) !==
                  normalizeLocationText(reviewTargetAgent.pollingUnitCode) ||
                  normalizeLocationText(selectedCanonicalPu?.name) !==
                    normalizeLocationText(reviewTargetAgent.pollingUnitName) ||
                  normalizeLocationText(selectedCanonicalPu?.wardName) !==
                    normalizeLocationText(reviewTargetAgent.ward || reviewTargetAgent.wardName) ||
                  normalizeLocationText(selectedCanonicalPu?.lgaName) !==
                    normalizeLocationText(reviewTargetAgent.localGovernment));

              if (!isActivationDecision) {
                return (
                  <div className="p-3 rounded-2xl bg-stone-50 border border-stone-300 text-stone-800 text-[11px] flex items-start gap-2">
                    <Ban className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <strong className="block font-bold">
                        {reviewDecision === 'REJECT' ? 'Rejection' : 'Suspension'} does not require a polling unit match
                      </strong>
                      <p>
                        Saving will set this account to <strong>{reviewDecision === 'REJECT' ? 'REJECTED' : 'SUSPENDED'}</strong>, revoke any active assignment, and preserve the applicant&apos;s submitted location for audit history.
                      </p>
                    </div>
                  </div>
                );
              }
              if (activeConflict) {
                return (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 text-[11px] flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <strong className="block font-bold">Polling Unit Assignment Conflict</strong>
                      <p>
                        {selectedCanonicalPu!.name} ({selectedCanonicalPu!.code}) is already assigned to another active agent ({activeConflict.agentId}). Select a different polling unit to continue.
                      </p>
                    </div>
                  </div>
                );
              }
              if (selectedCanonicalPu) {
                return (
                  <div className="space-y-2">
                    <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-[11px] flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 min-w-0">
                        <strong className="block font-bold">Canonical Database Match Verified</strong>
                        <p className="truncate">
                          {selectedCanonicalPu.name} ({selectedCanonicalPu.code})
                        </p>
                        <p className="text-[10px] font-mono text-emerald-800 truncate">
                          ID: {selectedCanonicalPu.id} &bull; {selectedCanonicalPu.wardName} &bull; {selectedCanonicalPu.lgaName} LGA
                        </p>
                      </div>
                    </div>
                    {differsFromSubmitted && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[10.5px] flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                        <span>
                          <strong>Selection differs from applicant submission:</strong> Approving will assign the verified database record above instead of the applicant&apos;s submitted text.
                        </span>
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-[11px] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <strong className="block font-bold">No exact canonical match selected in database</strong>
                    <p>
                      {reviewDecision === 'APPROVE' ? 'Approval' : 'Reactivation'} is blocked until you select an existing official polling unit record from Supabase below — or switch Decision to <strong>REJECT</strong>.
                    </p>
                  </div>
                </div>
              );
            })()}

            <form onSubmit={handleSubmitAgentReview} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-[#103C2E] block mb-1 uppercase">Decision</label>
                <select
                  value={reviewDecision}
                  onChange={(e) => {
                    setReviewDecision(e.target.value as 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'ARCHIVE');
                    setReviewModalError('');
                  }}
                  className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-bold text-[#103C2E]"
                >
                  <option value="APPROVE">APPROVE — Verify Polling Unit &amp; Activate Account</option>
                  <option value="REJECT">REJECT — Decline Application</option>
                  <option value="SUSPEND">SUSPEND — Temporarily Pause Access</option>
                  <option value="DEACTIVATE">DEACTIVATE — Soft-Deactivate (Preserve Identity &amp; Reports)</option>
                  <option value="ARCHIVE">ARCHIVE — Archive Account (Preserve Identity &amp; Reports)</option>
                  <option value="REACTIVATE">REACTIVATE — Restore Account &amp; Access</option>
                </select>
              </div>
              {(reviewDecision === 'APPROVE' || reviewDecision === 'REACTIVATE') && (
                <div className="space-y-3">
                  <ConstituencyLocationSelector
                    lgas={overviewSnapshot?.master?.lgas}
                    wards={overviewSnapshot?.master?.wards}
                    pollingUnits={availablePollingUnits}
                    loading={syncingServer && !overviewSnapshot}
                    loadError={overviewLoadError}
                    onRetryLoad={() => void syncFromServer(true)}
                    mode="admin-assign"
                    required
                    value={{
                      lgaId: reviewLgaId,
                      localGovernment: reviewLga,
                      wardId: reviewWardId,
                      ward: reviewWard,
                      pollingUnitId: reviewPuId,
                      pollingUnitName: reviewPuName,
                      pollingUnitCode: reviewPuCode
                    }}
                    onChange={(next) => {
                      setReviewLgaId(next.lgaId);
                      setReviewLga(next.localGovernment);
                      setReviewWardId(next.wardId);
                      setReviewWard(next.ward);
                      setReviewPuId(next.pollingUnitId);
                      setReviewPuName(next.pollingUnitName);
                      setReviewPuCode(next.pollingUnitCode);
                      setReviewModalError('');
                    }}
                  />
                </div>
              )}
              {reviewModalError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-[11px] leading-relaxed flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                  <span>{reviewModalError}</span>
                </div>
              )}
              <div>
                <label className="font-bold text-[#103C2E] block mb-1 uppercase">Review Notes (Visible to Applicant)</label>
                <textarea
                  rows={3}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Optional verification notes or reason for decision..."
                  className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submittingReview}
                  onClick={() => setReviewTargetAgent(null)}
                  className="bg-stone-100 hover:bg-stone-200 disabled:opacity-50 text-stone-700 px-4 py-2.5 rounded-xl font-bold uppercase cursor-pointer"
                >
                  Cancel
                </button>
                {(() => {
                  const needsValidPu =
                    reviewDecision === 'APPROVE' || reviewDecision === 'REACTIVATE';
                  const selectedPu = reviewPuId
                    ? availablePollingUnits.find((pu) => pu.id === reviewPuId)
                    : undefined;
                  const hasConflict = Boolean(
                    selectedPu &&
                      (overviewSnapshot?.master?.agentAssignments || []).some(
                        (a) =>
                          a.status === 'ACTIVE' &&
                          a.pollingUnitId === selectedPu.id &&
                          a.agentId !== reviewTargetAgent.id
                      )
                  );
                  const isSubmitDisabled =
                    submittingReview || (needsValidPu && (!selectedPu || hasConflict));
                  return (
                    <button
                      type="submit"
                      disabled={isSubmitDisabled}
                      className={`${
                        reviewDecision === 'REJECT'
                          ? 'bg-rose-700 hover:bg-rose-800'
                          : reviewDecision === 'SUSPEND'
                          ? 'bg-amber-700 hover:bg-amber-800'
                          : 'bg-[#103C2E] hover:bg-[#09291F]'
                      } disabled:opacity-60 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-xl font-bold uppercase shadow cursor-pointer inline-flex items-center gap-1.5`}
                    >
                      {submittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />}
                      <span>
                        {submittingReview
                          ? 'Saving...'
                          : reviewDecision === 'APPROVE'
                          ? 'Approve & Assign'
                          : reviewDecision === 'REJECT'
                          ? 'Reject Application'
                          : reviewDecision === 'SUSPEND'
                          ? 'Suspend Agent'
                          : reviewDecision === 'DEACTIVATE'
                          ? 'Deactivate Agent'
                          : reviewDecision === 'ARCHIVE'
                          ? 'Archive Agent'
                          : 'Reactivate Agent'}
                      </span>
                    </button>
                  );
                })()}
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

      {/* Admin Edit Agent Profile & Reassignment Full-Screen View */}
      {editTargetAgent && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-3xl mx-auto w-full flex justify-between items-center gap-4">
              <div>
                <h4 className="font-bold text-white text-base uppercase flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-[#C6A15B]" />
                  <span>Edit Agent Profile &amp; Assignment</span>
                </h4>
                <span className="text-xs text-emerald-200">
                  {editTargetAgent.fullName || editTargetAgent.agentName}
                  {editTargetAgent.username ? ` (@${editTargetAgent.username})` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditTargetAgent(null)}
                className="p-2 rounded-xl bg-white/10 hover:bg-rose-700 text-white cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
            <div className="max-w-3xl mx-auto w-full bg-white rounded-2xl p-4 sm:p-6 space-y-4 shadow-sm border border-[#C6A15B]/60">
            <form onSubmit={handleSubmitEditAgent} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={editAgentName}
                    onChange={(e) => setEditAgentName(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Phone Number</label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Email Address</label>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Party</label>
                  <input
                    type="text"
                    value={editPartyName}
                    onChange={(e) => setEditPartyName(e.target.value)}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="font-bold text-[#103C2E] block mb-1 uppercase">Account Status *</label>
                  <select
                    value={editStatus}
                    onChange={(e) => {
                      setEditStatus(
                        e.target.value as
                          | 'PENDING'
                          | 'ACTIVE'
                          | 'SUBMITTED'
                          | 'VERIFIED'
                          | 'REJECTED'
                          | 'REVOKED'
                          | 'SUSPENDED'
                          | 'DEACTIVATED'
                          | 'ARCHIVED'
                      );
                      setEditModalError('');
                    }}
                    className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-bold text-[#103C2E]"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="SUBMITTED">SUBMITTED</option>
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="REJECTED">REJECTED</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                    <option value="REVOKED">REVOKED</option>
                    <option value="DEACTIVATED">DEACTIVATED</option>
                    <option value="ARCHIVED">ARCHIVED</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-[#103C2E] block mb-1 uppercase">Designation</label>
                <select
                  value={editDesignation}
                  onChange={(e) => setEditDesignation(e.target.value)}
                  className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                >
                  <option value="Polling Unit Agent">Polling Unit Agent</option>
                  <option value="Ward Collation Agent">Ward Collation Agent</option>
                  <option value="LGA Situation Room Coordinator">LGA Situation Room Coordinator</option>
                </select>
              </div>

              <ConstituencyLocationSelector
                lgas={overviewSnapshot?.master?.lgas}
                wards={overviewSnapshot?.master?.wards}
                pollingUnits={availablePollingUnits}
                loading={syncingServer && !overviewSnapshot}
                loadError={overviewLoadError}
                onRetryLoad={() => void syncFromServer(true)}
                mode="admin-assign"
                required={editStatus === 'ACTIVE' || editStatus === 'VERIFIED' || editStatus === 'SUBMITTED'}
                value={editLocation}
                onChange={(next) => {
                  setEditLocation(next);
                  setEditModalError('');
                }}
              />

              {editModalError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-[11px] leading-relaxed flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                  <span>{editModalError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditTargetAgent(null)}
                  className="bg-stone-100 hover:bg-stone-200 disabled:opacity-50 text-stone-700 px-4 py-2.5 rounded-xl font-bold uppercase cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-xl font-bold uppercase shadow cursor-pointer inline-flex items-center gap-1.5"
                >
                  {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />}
                  <span>{savingEdit ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

      {/* Agent Registration Applications Table */}
      <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden space-y-4 p-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-stone-100 pb-3">
          <div>
            <h4 className="font-bold text-[#103C2E] text-base uppercase">
              Agent Registration Applications ({agents.length})
            </h4>
            <span className="text-xs text-stone-500 font-medium">
              Agents register their own username, email, and password publicly. Administrators review, approve, assign polling units, suspend, or reactivate accounts here.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            {(
              [
                { id: 'ALL', label: `All (${agents.length})` },
                { id: 'PENDING', label: `Pending (${pendingAgentCount})` },
                { id: 'APPROVED', label: `Approved (${approvedAgentCount})` },
                { id: 'BLOCKED', label: `Suspended/Rejected (${blockedAgentCount})` },
              ] as Array<{ id: AgentFilterTab; label: string }>
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAgentFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg uppercase cursor-pointer transition tabular-nums ${
                  agentFilter === tab.id
                    ? 'bg-[#103C2E] text-white'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#103C2E] text-white uppercase font-bold">
              <tr>
                <th className="p-3.5">Applicant &amp; Identity</th>
                <th className="p-3.5">Assigned Polling Unit</th>
                <th className="p-3.5">Application &amp; Report Status</th>
                <th className="p-3.5">Review Notes</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredAgents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-stone-500 text-xs font-medium">
                    No agent registration applications found in this category.
                  </td>
                </tr>
              ) : (
                filteredAgents.map(ag => {
                  const tokenVal = ag.token || ag.uniqueToken;
                  const hasReport = electionReports.find(
                    r => r.agentId === ag.id || r.linkId === tokenVal || r.linkId === ag.id
                  );
                  const acctStatus = (ag.status || 'PENDING').toUpperCase();
                  const isSoftDeactivated =
                    acctStatus === 'DEACTIVATED' || acctStatus === 'ARCHIVED' || ag.isActive === false;
                  const isBlocked =
                    acctStatus === 'REVOKED' ||
                    acctStatus === 'SUSPENDED' ||
                    acctStatus === 'REJECTED' ||
                    isSoftDeactivated;
                  const isPending = acctStatus === 'PENDING';
                  const hasActiveAssignment = (overviewSnapshot?.master?.agentAssignments || []).some(
                    (a) => a.agentId === ag.id && a.status === 'ACTIVE'
                  );
                  return (
                    <tr key={ag.id} className="hover:bg-stone-50 transition">
                      <td className="p-3.5">
                        <span className="font-bold text-stone-900 block text-xs">{ag.fullName || ag.agentName}</span>
                        {ag.username && (
                          <span className="font-mono text-[11px] text-[#103C2E] font-semibold block">@{ag.username}</span>
                        )}
                        {ag.email && <span className="text-stone-600 text-[11px] block">{ag.email}</span>}
                        <span className="text-stone-500 text-[11px] font-mono block">{ag.phone || 'No phone provided'}</span>
                        <span className="text-[10px] text-stone-400 block">{ag.partyName || 'ADC'} • {ag.designation || 'Polling Unit Agent'}</span>
                      </td>
                      <td className="p-3.5">
                        <strong className="text-[#103C2E] text-xs block">{ag.pollingUnitName}</strong>
                        <span className="text-stone-500 text-[11px] block">{ag.localGovernment} • {ag.ward || ag.wardName}</span>
                        {ag.pollingUnitCode ? (
                          <span className="font-mono text-[10px] text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200/60 inline-block mt-0.5 tabular-nums">
                            Code: {ag.pollingUnitCode}
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-300 inline-block mt-0.5">
                            No PU Code
                          </span>
                        )}
                        {(() => {
                          const activeAssign = (overviewSnapshot?.master?.agentAssignments || []).find(
                            (a) => a.agentId === ag.id && a.status === 'ACTIVE'
                          );
                          const loc = resolveAgentLocationState(ag);
                          const hasMismatch = !loc.matchedPu || !ag.pollingUnitCode;
                          if (activeAssign) {
                            return (
                              <div className="mt-1">
                                <span className="text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-300 font-mono inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span>Assigned: {activeAssign.pollingUnitId}</span>
                                </span>
                              </div>
                            );
                          }
                          if (hasMismatch && isPending) {
                            return (
                              <div className="mt-1">
                                <span className="text-[10px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-300 font-medium inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                  <span>Mismatched location/code — needs review</span>
                                </span>
                              </div>
                            );
                          }
                          return null;
                        })()}
                      </td>
                      <td className="p-3.5 space-y-1.5">
                        <div>
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase inline-flex items-center gap-1 ${
                              isBlocked
                                ? 'bg-rose-100 text-rose-800'
                                : isPending
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {acctStatus}
                          </span>
                        </div>
                        <div className="text-[10px] font-semibold text-stone-600">
                          {hasReport ? 'Report Submitted' : 'No Report Yet'}
                        </div>
                      </td>
                      <td className="p-3.5 text-[11px] text-stone-600 max-w-xs">
                        {ag.approvalNotes ? (
                          <p>{ag.approvalNotes}</p>
                        ) : (
                          <span className="text-stone-400 italic">No review notes yet</span>
                        )}
                        {ag.reviewedBy && (
                          <span className="block text-[10px] text-stone-400 mt-0.5">
                            By {ag.reviewedBy}
                          </span>
                        )}
                      </td>
                      <td className="p-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(busyAgentKey)}
                            onClick={() => openReviewModal(ag, isPending ? 'APPROVE' : isBlocked ? 'REACTIVATE' : 'APPROVE')}
                            className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase transition cursor-pointer inline-flex items-center gap-1"
                            title="Review Application & Assign Polling Unit"
                          >
                            <UserCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                            <span>{isPending ? 'Review' : 'Assign PU'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyAgentKey)}
                            onClick={() => openEditModal(ag)}
                            className="p-1.5 rounded-lg text-[#103C2E] hover:bg-stone-100 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
                            title="Edit Agent Profile & Status"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {hasActiveAssignment && (
                            <button
                              type="button"
                              disabled={Boolean(busyAgentKey)}
                              onClick={() => {
                                setRemoveAssignmentError(null);
                                setRemoveAssignmentTarget(ag);
                              }}
                              className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
                              title="Remove Polling Unit Assignment Only (Preserves Agent Identity & Reports)"
                            >
                              <Unlink className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isBlocked ? (
                            <button
                              type="button"
                              disabled={Boolean(busyAgentKey)}
                              onClick={() =>
                                isSoftDeactivated
                                  ? void handleReactivateAgent(ag)
                                  : void handleQuickReviewAction(ag, 'REACTIVATE')
                              }
                              className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
                              title="Reactivate Agent (Preserved Identity)"
                            >
                              {busyAgentKey === `${ag.id}:REACTIVATE` ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <RotateCcw className="w-4 h-4" />
                              )}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={Boolean(busyAgentKey)}
                                onClick={() => void handleSoftDeactivateOrArchive(ag, 'DEACTIVATE')}
                                className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-50 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
                                title="Deactivate Agent (Preserves Identity & Reports)"
                              >
                                {busyAgentKey === `${ag.id}:DEACTIVATE` ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Power className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busyAgentKey)}
                                onClick={() => void handleSoftDeactivateOrArchive(ag, 'ARCHIVE')}
                                className="p-1.5 rounded-lg text-stone-600 hover:bg-stone-100 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
                                title="Archive Agent (Preserves Identity & Reports)"
                              >
                                {busyAgentKey === `${ag.id}:ARCHIVE` ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Archive className="w-4 h-4" />
                                )}
                              </button>
                            </>
                          )}
                          {isChiefAdmin && (
                            <button
                              type="button"
                              disabled={Boolean(busyAgentKey)}
                              onClick={() => void handleDeleteAgent(ag)}
                              className="text-rose-600 hover:text-rose-800 p-1.5 hover:bg-rose-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition cursor-pointer"
                              title="Permanently Delete Agent Account (Chief Admin Only)"
                            >
                              {busyAgentKey === `${ag.id}:DELETE` ? (
                                <Loader2 className="w-4 h-4 animate-spin inline" />
                              ) : (
                                <Trash2 className="w-4 h-4 inline" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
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
          <div className="flex flex-wrap items-center gap-2">
            {isChiefAdmin && orphanedReportIdSet.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPurgeOrphansError(null);
                  setShowPurgeOrphansModal(true);
                }}
                className="bg-rose-700 hover:bg-rose-800 text-white px-4 py-2.5 rounded-xl text-xs font-black uppercase flex items-center gap-2 cursor-pointer shadow transition"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete {orphanedReportIdSet.size} Orphaned Report{orphanedReportIdSet.size === 1 ? '' : 's'}</span>
              </button>
            )}
            <button
              onClick={() => setShowCollationDocket(true)}
              className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase flex items-center gap-2 cursor-pointer shadow transition"
            >
              <Printer className="w-4 h-4 text-[#C6A15B]" />
              <span>Official Collation Docket (Form EC8A)</span>
            </button>
          </div>
        </div>

        {isChiefAdmin && orphanedReportIdSet.size > 0 && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              <span>
                <strong>{orphanedReportIdSet.size} leftover report(s)</strong> belong to previously deleted agent accounts and are no longer linked to any active agent. Use{' '}
                <strong>Delete Orphaned Reports</strong> to permanently remove them from the database and recalculate totals.
              </span>
            </div>
          </div>
        )}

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
                const danmajeParty = rep.danmajePartyName || 'ADC';
                const opponentParty = rep.opponentPartyName || 'APC';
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
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setReplyingReport(rep);
                            setReportReplyText(rep.adminResponse || rep.auditNotes || '');
                            setReportVerifyStatus(rep.verificationStatus || 'VERIFIED');
                          }}
                          className="inline-flex items-center gap-1 bg-stone-100 hover:bg-[#103C2E] hover:text-white text-[#103C2E] px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition cursor-pointer"
                        >
                          <Reply className="w-3 h-3" />
                          <span>{rep.adminResponse ? 'Edit Reply' : 'Respond / Verify'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteReportError(null);
                            setDeleteReportTarget(rep);
                          }}
                          className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition cursor-pointer"
                          title="Delete Report Only (Preserves Agent Account, Credentials & Assignment)"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete Report Only</span>
                        </button>
                      </div>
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

      {/* OFFICIAL CERTIFIED ELECTION COLLATION CERTIFICATE & FORM EC8A DOCKET FULL-SCREEN VIEW */}
      {showCollationDocket && (
        <div className="fixed inset-0 z-50 bg-[#EBE6DF] flex flex-col w-full h-full overflow-hidden print:static print:h-auto print:bg-white print:overflow-visible">
          <style dangerouslySetInnerHTML={{ __html: `
            @page { size: A4 portrait; margin: 10mm; }
            @media print {
              * {
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
                color-adjust: exact !important;
              }
              body * { visibility: hidden; }
              #printable-election-docket, #printable-election-docket * { visibility: visible; }
              #printable-election-docket {
                position: absolute;
                left: 0;
                top: 0;
                width: 100%;
                margin: 0;
                padding: 8mm;
                box-shadow: none !important;
                background: white !important;
              }
            }
          `}} />

          {/* Full-Screen Top Controls (Hidden in Print) */}
          <div className="shrink-0 bg-[#09291F] text-white px-4 sm:px-8 py-3.5 border-b border-[#C6A15B]/50 print:hidden">
            <div className="max-w-5xl mx-auto w-full flex justify-between items-center gap-4">
              <span className="text-xs sm:text-sm font-bold tracking-wide text-white flex items-center gap-2 truncate">
                <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                <span className="truncate">Official Election Collation Certificate &amp; Form EC8A Summary</span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={downloadingCollationPdf}
                  onClick={async () => {
                    setDownloadingCollationPdf(true);
                    try {
                      const pdfBytes = await generateElectionCollationCertificatePdf({
                        generatedAt: new Date().toLocaleString(),
                        crestSrc: '/official_logo.png',
                        totalCollated: deduplicatedReports.length,
                        totalAssigned,
                        totalRegisteredVoters,
                        totalAccreditedVoters,
                        totalValidVotes: totalValid,
                        danmajeVotes: totalDanmajeVotes,
                        opponentVotes: totalOpponentVotes,
                        netMargin,
                        reports: deduplicatedReports.map((rep) => ({
                          pollingUnitCode: rep.pollingUnitCode,
                          pollingUnitName: rep.pollingUnitName,
                          ward: rep.ward,
                          localGovernment: rep.localGovernment,
                          agentName: rep.agentName,
                          phone: rep.phone,
                          accredited: rep.totalAccreditedVoters,
                          registered: rep.totalRegisteredVoters || 0,
                          danmajeVotes: rep.danmajeVotes,
                          opponentVotes: rep.opponentVotes,
                          remarks: [rep.inquiryDetails, rep.notes].filter(Boolean).join(' · ') || 'No irregularities',
                        })),
                      });
                      triggerPdfDownload(
                        pdfBytes,
                        `Election_Collation_Certificate_${new Date().toISOString().slice(0, 10)}.pdf`
                      );
                    } finally {
                      setDownloadingCollationPdf(false);
                    }
                  }}
                  className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-3.5 py-2 rounded-lg text-xs font-extrabold uppercase flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{downloadingCollationPdf ? 'Generating PDF...' : 'Download Collation PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="bg-emerald-700 hover:bg-emerald-600 text-white px-3.5 py-2 rounded-lg text-xs font-bold uppercase flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Official Docket</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCollationDocket(false)}
                  className="p-2 bg-white/10 hover:bg-rose-700 rounded-lg text-white cursor-pointer transition"
                  aria-label="Close Collation Certificate"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-6 print:p-0 print:overflow-visible">
            <div className="max-w-4xl mx-auto w-full bg-white p-2 sm:p-3 shadow-xl border-2 border-[#09291F] print:border-none print:shadow-none print:p-0">
              {/* PRINTABLE DOCKET CANVAS */}
              <div id="printable-election-docket" className="border border-[#C6A15B] bg-[#FFFDF9] p-5 sm:p-8 space-y-6 text-[#1C1917] relative">
                <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-[#09291F]" />
                <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-[#09291F]" />
                <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-[#09291F]" />
                <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-[#09291F]" />

                {/* Header with National Coat of Arms & Constituency Info */}
                <div className="text-center space-y-2 border-b-2 border-[#09291F] pb-5">
                  <div className="w-16 h-16 rounded-full border-2 border-[#D4AF37] p-1 mx-auto bg-[#09291F] overflow-hidden">
                    <img src="/official_logo.png" alt="Official Seal" className="w-full h-full object-contain rounded-full" />
                  </div>
                  <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#103C2E] block pt-1">
                    Federal Republic of Nigeria · 10th National Assembly
                  </span>
                  <h2 className="font-serif font-bold text-xl sm:text-2xl text-[#09291F]">
                    Official Constituency Election Collation Certificate
                  </h2>
                  <p className="text-xs font-bold text-[#8C6D2B] uppercase tracking-wider">
                    Yabo / Shagari Federal Constituency · Sokoto State
                  </p>
                  <p className="text-xs font-serif italic text-stone-600">
                    Certified Collation of Accredited Polling Unit Agents Transmission Dossiers (Form EC8A Series)
                  </p>
                </div>

                {/* Collation Summary Metrics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#103C2E] p-3.5">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">Polling Units Collated</span>
                    <strong className="text-lg font-mono tabular-nums font-extrabold text-[#09291F]">{deduplicatedReports.length} of {totalAssigned}</strong>
                  </div>
                  <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#103C2E] p-3.5">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">Registered Voters</span>
                    <strong className="text-lg font-mono tabular-nums font-extrabold text-[#09291F]">{totalRegisteredVoters.toLocaleString()}</strong>
                  </div>
                  <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#103C2E] p-3.5">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">Accredited Voters</span>
                    <strong className="text-lg font-mono tabular-nums font-extrabold text-emerald-800">{totalAccreditedVoters.toLocaleString()}</strong>
                  </div>
                  <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#C6A15B] p-3.5">
                    <span className="text-[10px] uppercase font-bold text-stone-500 block">Valid Ballots Cast</span>
                    <strong className="text-lg font-mono tabular-nums font-extrabold text-[#09291F]">{totalValid.toLocaleString()}</strong>
                  </div>
                </div>

                {/* Certified Candidate Tallies */}
                <div className="bg-[#09291F] text-white p-5 border border-[#D4AF37] flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-[#D4AF37] tracking-wider block">Leading Candidate</span>
                    <h4 className="text-base sm:text-lg font-serif font-bold tracking-wide">
                      Hon. Umar Yusuf (Danmajen Yabo)
                    </h4>
                    <span className="text-xs font-mono tabular-nums text-emerald-300 font-bold">
                      Total Votes Cast: {totalDanmajeVotes.toLocaleString()}
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-bold text-stone-300 tracking-wider block">Main Opponent</span>
                    <h4 className="text-sm sm:text-base font-bold text-stone-200">
                      Opposition Candidate
                    </h4>
                    <span className="text-xs font-mono tabular-nums text-rose-300 font-bold">
                      Total Votes Cast: {totalOpponentVotes.toLocaleString()}
                    </span>
                  </div>

                  <div className="bg-[#103C2E] px-4 py-2.5 border border-[#D4AF37]">
                    <span className="text-[10px] uppercase font-bold text-[#D4AF37] tracking-wider block">Certified Lead Margin</span>
                    <strong className="text-xl font-mono tabular-nums font-extrabold text-white">
                      {netMargin >= 0 ? `+${netMargin.toLocaleString()}` : netMargin.toLocaleString()} Votes
                    </strong>
                  </div>
                </div>

                {/* Detailed Breakdown of Every Single Polling Unit Report */}
                <div className="space-y-2">
                  <h4 className="text-xs font-extrabold uppercase text-[#09291F] tracking-[0.12em] border-b border-[#C6A15B]/60 pb-1">
                    Comprehensive Polling Unit Tally &amp; Inquiries Breakdown
                  </h4>

                  <div className="overflow-x-auto w-full border border-stone-200">
                    <table className="w-full min-w-[680px] text-left text-[11px] border-collapse">
                      <thead>
                        <tr className="bg-[#09291F] text-[#D4AF37] font-bold uppercase text-[10px] tracking-wider">
                          <th className="p-2.5 border-r border-emerald-900/50">PU Code &amp; Name</th>
                          <th className="p-2.5 border-r border-emerald-900/50">Ward / LGA</th>
                          <th className="p-2.5 border-r border-emerald-900/50">Agent</th>
                          <th className="p-2.5 text-center border-r border-emerald-900/50">Acc / Reg</th>
                          <th className="p-2.5 text-right border-r border-emerald-900/50">Danmaje</th>
                          <th className="p-2.5 text-right border-r border-emerald-900/50">Opponent</th>
                          <th className="p-2.5 text-right border-r border-emerald-900/50">Margin</th>
                          <th className="p-2.5">Agent Inquiries &amp; Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200">
                        {deduplicatedReports.map((rep, idx) => {
                          const diff = rep.danmajeVotes - rep.opponentVotes;
                          return (
                            <tr key={rep.id} className={idx % 2 === 0 ? 'bg-[#FAF9F5]' : 'bg-white'}>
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
                              <td className="p-2 text-center border-r border-stone-200 font-mono tabular-nums">
                                {rep.totalAccreditedVoters} / {rep.totalRegisteredVoters || 'N/A'}
                              </td>
                              <td className="p-2 text-right font-mono tabular-nums font-bold text-emerald-800 border-r border-stone-200">
                                {rep.danmajeVotes}
                                <span className="text-[9px] text-stone-400 block font-sans font-normal">[{rep.danmajePartyName || 'ADC'}]</span>
                              </td>
                              <td className="p-2 text-right font-mono tabular-nums font-bold text-rose-800 border-r border-stone-200">
                                {rep.opponentVotes}
                                <span className="text-[9px] text-stone-400 block font-sans font-normal">[{rep.opponentPartyName || 'APC'}]</span>
                              </td>
                              <td className="p-2 text-right font-mono tabular-nums font-black border-r border-stone-200">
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
                </div>

                {/* Official Attestation & Signatures */}
                <div className="pt-6 border-t-2 border-[#09291F] space-y-5">
                  <p className="text-xs font-serif italic text-stone-700 leading-relaxed text-center max-w-2xl mx-auto">
                    &ldquo;I hereby solemnly declare and certify that this document is a comprehensive, authentic, and deduplicated electoral collation report containing every vote count, agent inquiry, and incident log transmitted from the designated Polling Units in Yabo and Shagari Federal Constituency.&rdquo;
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 text-center text-xs">
                    <div className="space-y-1">
                      <div className="border-b border-[#09291F] pb-7 font-serif italic text-stone-400">
                        Sign: ___________________
                      </div>
                      <strong className="block font-bold text-[#09291F]">Chief Constituency Collation Officer</strong>
                      <span className="text-[10px] text-stone-500 uppercase tracking-wider">Collation Secretariat</span>
                    </div>

                    <div className="space-y-1">
                      <div className="border-b border-[#09291F] pb-7 font-serif italic text-stone-400">
                        Sign: ___________________
                      </div>
                      <strong className="block font-bold text-[#09291F]">Legal &amp; Collation Representative</strong>
                      <span className="text-[10px] text-stone-500 uppercase tracking-wider">Accredited Agent Witness</span>
                    </div>

                    <div className="space-y-1">
                      <div className="border-b border-[#09291F] pb-7 font-serif italic text-stone-400">
                        Sign: ___________________
                      </div>
                      <strong className="block font-bold text-[#09291F]">HON. (DR.) UMAR YUSUF YABO</strong>
                      <span className="text-[10px] text-stone-500 uppercase tracking-wider">Member, House of Representatives</span>
                    </div>
                  </div>

                  <div className="text-center pt-3 text-[10px] text-stone-500 font-mono tabular-nums border-t border-stone-200">
                    Official Security Seal · Timestamp: {new Date().toLocaleString()} · Form EC8A Central Dossier Series
                  </div>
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
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <form onSubmit={handleSaveReportReply} className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl border border-[#C6A15B] text-xs">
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
            {reportReplyError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-[11px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                <span>{reportReplyError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingReply}
                onClick={() => {
                  setReplyingReport(null);
                  setReportReplyError('');
                }}
                className="px-4 py-2.5 rounded-xl bg-stone-100 disabled:opacity-50 text-stone-700 font-bold uppercase cursor-pointer"
              >
                Cancel
              </button>
              <button type="submit" disabled={savingReply} className="px-5 py-2.5 rounded-xl bg-[#103C2E] disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold uppercase flex items-center gap-1.5 cursor-pointer">
                {savingReply ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#D4AF37] animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-[#D4AF37]" />
                )}
                <span>{savingReply ? 'Saving...' : 'Send Response & Save'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Reply Modal for Field Incident Log */}
      {replyingIncident && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <form onSubmit={handleSaveIncidentReply} className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl border border-[#C6A15B] text-xs">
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
            {incidentReplyError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-[11px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                <span>{incidentReplyError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingReply}
                onClick={() => {
                  setReplyingIncident(null);
                  setIncidentReplyError('');
                }}
                className="px-4 py-2.5 rounded-xl bg-stone-100 disabled:opacity-50 text-stone-700 font-bold uppercase cursor-pointer"
              >
                Cancel
              </button>
              <button type="submit" disabled={savingReply} className="px-5 py-2.5 rounded-xl bg-[#103C2E] disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold uppercase flex items-center gap-1.5 cursor-pointer">
                {savingReply ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#D4AF37] animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-[#D4AF37]" />
                )}
                <span>{savingReply ? 'Saving...' : 'Send Reply to Agent'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(deleteConfirmAgent)}
        title="Permanently Delete Agent Account"
        itemName={
          deleteConfirmAgent
            ? `${deleteConfirmAgent.fullName || deleteConfirmAgent.agentName} (${deleteConfirmAgent.pollingUnitCode || deleteConfirmAgent.pollingUnitName || 'Unassigned'})`
            : undefined
        }
        description="This action CANNOT be undone. Deleting this agent permanently erases their account, login access, every election report they submitted across all statuses, ID cards, verification records, notifications, and exclusive uploaded files. Other agents, shared media, and historical audit logs remain untouched."
        cascadeLoading={deletePreviewLoading}
        cascadeItems={
          deletePreview && deleteConfirmAgent && deletePreview.agentId === deleteConfirmAgent.id
            ? [
                `${deletePreview.counts.electionReports} election report(s) — ${deletePreview.counts.reportStatusBreakdown.pending} pending, ${deletePreview.counts.reportStatusBreakdown.approved} approved, ${deletePreview.counts.reportStatusBreakdown.rejected} rejected, ${deletePreview.counts.reportStatusBreakdown.draft} draft`,
                `${deletePreview.counts.candidateVoteScores} candidate vote score row(s) & ${deletePreview.counts.ec8aDocuments} EC8A document record(s)`,
                `${deletePreview.counts.assignments} polling unit assignment(s), ${deletePreview.counts.idCards} ID card(s) & ${deletePreview.counts.verificationRecords} verification record(s)`,
                `${deletePreview.counts.incidents} field incident report(s), ${deletePreview.counts.notifications} agent notification(s) & ${deletePreview.counts.mediaAssets} linked media file(s)`,
                'Exclusive storage files owned by this agent will be permanently removed; shared portal media & other agents are protected',
              ]
            : [
                'Polling unit assignment & login credentials',
                'All election reports (pending, approved, rejected & draft), vote tallies & EC8A documents',
                'Issued agent ID cards, QR verification snapshots & verification records',
                'Field incident logs, agent notifications & exclusive uploaded media files',
                'Preserves other agents, shared portal media & append-only audit logs',
              ]
        }
        requireConfirmText="DELETE"
        confirmInputLabel="Type DELETE to permanently erase this agent and all their records"
        confirmLabel="Permanently Delete Agent"
        loadingLabel="Deleting & Verifying..."
        loading={Boolean(deleteConfirmAgent && busyAgentKey === `${deleteConfirmAgent.id}:DELETE`)}
        error={deleteAgentError}
        onCancel={() => {
          if (!busyAgentKey) {
            setDeleteConfirmAgent(null);
            setDeletePreview(null);
            setDeletePreviewLoading(false);
            setDeleteAgentError(null);
          }
        }}
        onConfirm={() => void confirmDeleteAgent()}
      />
      <ConfirmDeleteModal
        isOpen={Boolean(removeAssignmentTarget)}
        title="Remove Polling Unit Assignment Only"
        itemName={
          removeAssignmentTarget
            ? `${removeAssignmentTarget.fullName || removeAssignmentTarget.agentName} — ${removeAssignmentTarget.pollingUnitName}`
            : undefined
        }
        description="Removes the agent's current polling unit assignment while 100% preserving their original agent identity, registration profile, login credentials, ID card, and historical election reports. The removed assignment is backed up in the Global Recycle Bin."
        cascadeItems={[
          'Removes active agent_assignments link for this polling unit',
          'Backs up the assignment row to the Global Recycle Bin',
          'Preserves agent account, registration profile, login access & past reports',
        ]}
        confirmLabel="Remove Assignment Only"
        loadingLabel="Removing Assignment..."
        loading={removeAssignmentBusy}
        error={removeAssignmentError}
        onCancel={() => {
          if (!removeAssignmentBusy) {
            setRemoveAssignmentTarget(null);
            setRemoveAssignmentError(null);
          }
        }}
        onConfirm={() => void confirmRemoveAssignmentOnly()}
      />
      <ConfirmDeleteModal
        isOpen={Boolean(deleteReportTarget)}
        title="Delete Election Report Only"
        itemName={
          deleteReportTarget
            ? `${deleteReportTarget.pollingUnitName} (${deleteReportTarget.pollingUnitCode || deleteReportTarget.id})`
            : undefined
        }
        description="Moves ONLY this election report (and its vote score breakdown & EC8A document attachment) into the Global Recycle Bin. The submitting agent's original registration, identity, login credentials, ID card, and polling unit assignment remain completely intact."
        cascadeItems={[
          'Archives & deletes this single election_reports record and linked vote scores',
          'Resets agent submission status so the agent can re-submit if still assigned',
          'Preserves agent identity, registration profile, credentials & PU assignment 100%',
        ]}
        confirmLabel="Delete Report Only"
        loadingLabel="Backing Up & Deleting..."
        loading={deleteReportBusy}
        error={deleteReportError}
        onCancel={() => {
          if (!deleteReportBusy) {
            setDeleteReportTarget(null);
            setDeleteReportError(null);
          }
        }}
        onConfirm={() => void confirmDeleteSingleReportOnly()}
      />
      <ConfirmDeleteModal
        isOpen={isChiefAdmin && showPurgeOrphansModal}
        title="Permanently Delete Orphaned Reports"
        itemName={`${orphanedReportIdSet.size} report(s) from previously deleted agents`}
        description="This permanently removes election reports, vote scores, EC8A attachments, and incident notes that are no longer linked to any existing agent account. Active agents' submissions and shared polling unit records remain completely untouched."
        cascadeItems={[
          `${orphanedReportIdSet.size} orphaned election report(s) currently visible in Module 12`,
          'Linked candidate vote scores, EC8A document rows & exclusive evidence files',
          `${overviewSnapshot?.orphanedIncidentsCount || 0} orphaned incident note(s) with no active agent`,
          'Recalculates all totals, accredited voters & net margins immediately after deletion',
        ]}
        requireConfirmText="DELETE"
        confirmInputLabel="Type DELETE to permanently remove all orphaned reports"
        confirmLabel="Permanently Delete Orphaned Reports"
        loadingLabel="Deleting & Recalculating..."
        loading={purgingOrphans}
        error={purgeOrphansError}
        onCancel={() => {
          if (!purgingOrphans) {
            setShowPurgeOrphansModal(false);
            setPurgeOrphansError(null);
          }
        }}
        onConfirm={() => void confirmPurgeOrphanedReports()}
      />
    </div>
  );
};
