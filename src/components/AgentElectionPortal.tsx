import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertCircle, MapPin, Send, Shield, ArrowRight, Award,
  Lock, KeyRound, ArrowLeft, RefreshCw, CheckCircle2,
  Home, UserCheck, CreditCard, Camera, FolderCheck, AlertTriangle,
  History, ShieldCheck, Bell, LifeBuoy, MessageSquare, Clock, XCircle, LogOut, UserPlus, Eye, EyeOff, Mail, Loader2,
  Navigation as NavigationIcon
} from 'lucide-react';
import { PollingUnitAgentLink, ElectionReport, AgentIncidentReport } from '../types';
import { Language, Translations } from '../utils/i18n';
import { AgentAnalyticsView } from './AgentAnalyticsView';
import { AgentDigitalIdCard } from './agent/AgentDigitalIdCard';
import { AgentPollingUnitGpsView } from './agent/AgentPollingUnitGpsView';
import { AgentSecurityCard } from './agent/AgentSecurityCard';
import { ResultSheetCameraCapture } from './agent/ResultSheetCameraCapture';
import { ProtectedImage } from './ProtectedImage';
import { ConstituencyLocationSelector, ConstituencyLocationValue } from './ConstituencyLocationSelector';
import {
  AgentNotificationItem,
  AssignedPollingUnitGpsItem,
  ElectionMasterCatalog,
  SecondarySyncFailure,
  confirmAgentPasswordResetApi,
  fetchAgentSessionApi,
  fetchElectionMasterApi,
  loginAgentApi,
  logoutAgentApi,
  markAgentNotificationReadApi,
  registerAgentApi,
  requestAgentPasswordResetApi,
  retryAgentReportSecondarySyncApi,
  submitAgentIncidentApi,
  submitAgentReportApi,
  verifyAgentLoginTotpApi
} from '../utils/electionApi';

interface Props {
  initialMode?: 'login' | 'register' | 'recovery';
  currentLang?: Language;
  translations?: Translations;
  onBackToHome?: () => void;
  embedded?: boolean;
}

function sanitizeCredentialInput(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
}

function parseRecoveryStateFromLocation(): { token: string; errorMessage: string } {
  if (typeof window === 'undefined') return { token: '', errorMessage: '' };
  const searchParams = new URLSearchParams(window.location.search);
  const queryResetToken = (searchParams.get('reset_token') || '').trim();
  if (queryResetToken.length >= 10) {
    return { token: queryResetToken, errorMessage: '' };
  }
  const hash = window.location.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(hash);
  const type = hashParams.get('type');
  const accessToken = (hashParams.get('access_token') || '').trim();
  if (type === 'recovery' && accessToken.length >= 10) {
    return { token: accessToken, errorMessage: '' };
  }
  const errDesc = (hashParams.get('error_description') || searchParams.get('error_description') || '').trim();
  const errCode = (hashParams.get('error_code') || searchParams.get('error_code') || '').trim();
  if (errDesc || errCode === 'otp_expired') {
    return {
      token: '',
      errorMessage: errDesc || 'Your password reset link has expired or is invalid. Please request a new reset link below.',
    };
  }
  return { token: '', errorMessage: '' };
}

export const AgentElectionPortal: React.FC<Props> = ({ 
  initialMode = 'login',
  currentLang: _currentLang = 'en',
  onBackToHome,
  embedded = false
}) => {
  const [identifierInput, setIdentifierInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'forgot' | 'recovery'>(() => {
    const rec = parseRecoveryStateFromLocation();
    if (rec.token) return 'recovery';
    if (rec.errorMessage) return 'forgot';
    return initialMode;
  });
  const [authInfoMessage, setAuthInfoMessage] = useState('');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [recoveryAccessToken, setRecoveryAccessToken] = useState(() => parseRecoveryStateFromLocation().token);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmNewPasswordInput, setConfirmNewPasswordInput] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loginAccountPreserved, setLoginAccountPreserved] = useState(false);
  const [verifiedAgentLink, setVerifiedAgentLink] = useState<PollingUnitAgentLink | null>(null);
  const [assignedGpsUnits, setAssignedGpsUnits] = useState<AssignedPollingUnitGpsItem[]>([]);
  const [masterCatalog, setMasterCatalog] = useState<ElectionMasterCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  useEffect(() => {
    if (verifiedAgentLink || recoveryAccessToken) return;
    if (initialMode === 'login' || initialMode === 'register' || initialMode === 'recovery') {
      setAuthMode(initialMode);
    }
  }, [initialMode, verifiedAgentLink, recoveryAccessToken]);

  const [regForm, setRegForm] = useState({
    fullName: '',
    username: '',
    email: '',
    gender: 'Male' as 'Male' | 'Female' | 'Other',
    phone: '',
    localGovernment: '',
    ward: '',
    pollingUnitName: '',
    pollingUnitCode: '',
    partyName: 'ADC',
    designation: 'Polling Unit Agent',
    password: '',
    confirmPassword: '',
    residentialAddress: ''
  });
  const [regLocation, setRegLocation] = useState<ConstituencyLocationValue>({
    lgaId: '',
    localGovernment: '',
    wardId: '',
    ward: '',
    pollingUnitId: '',
    pollingUnitName: '',
    pollingUnitCode: ''
  });

  // Form states with manual party name customization
  const [formData, setFormData] = useState({
    totalRegisteredVoters: '',
    totalAccreditedVoters: '',
    totalValidVotes: '',
    rejectedVotes: '',
    danmajeParty: 'ADC',
    danmajeVotes: '',
    opponentParty: 'APC',
    opponentVotes: '',
    otherPartyName: 'Other Parties (LP, NNPP, APGA)',
    otherPartyVotes: '',
    notes: '',
    inquiryDetails: ''
  });

  const [submittedSuccess, setSubmittedSuccess] = useState(false);
  const [submittedReportId, setSubmittedReportId] = useState<string | null>(null);
  const [secondarySyncFailures, setSecondarySyncFailures] = useState<SecondarySyncFailure[]>([]);
  const [retryingSecondarySync, setRetryingSecondarySync] = useState(false);
  const [submittingReport, setSubmittingReport] = useState(false);
  const [submittingIncident, setSubmittingIncident] = useState(false);
  const [agentTab, setAgentTab] = useState<string>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    const searchTab = new URLSearchParams(window.location.search).get('tab')?.trim().toLowerCase();
    const hash = window.location.hash.replace(/^#/, '').trim().toLowerCase();
    if (searchTab === 'pu_gps' || searchTab === 'gps' || hash === 'pu-gps' || hash === 'pu_gps' || hash === 'gps') {
      return 'pu_gps';
    }
    return 'dashboard';
  });
  const [electionReports, setElectionReports] = useState<ElectionReport[]>([]);
  const [incidents, setIncidents] = useState<AgentIncidentReport[]>([]);
  const [serverNotifications, setServerNotifications] = useState<AgentNotificationItem[]>([]);
  const [incidentCategory, setIncidentCategory] = useState('Accreditation / BVAS');
  const [incidentSeverity, setIncidentSeverity] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('Medium');
  const [incidentDescription, setIncidentDescription] = useState('');
  const [incidentAnonymous, setIncidentAnonymous] = useState(false);
  const [incidentSubmittedMsg, setIncidentSubmittedMsg] = useState('');
  const [totpChallengeToken, setTotpChallengeToken] = useState('');
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [syncNotice, setSyncNotice] = useState('');

  const applyMasterCatalog = useCallback((catalog: ElectionMasterCatalog) => {
    setMasterCatalog(catalog);
    setCatalogError(null);
  }, []);

  const loadMasterCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const catalog = await fetchElectionMasterApi();
      applyMasterCatalog(catalog);
      return catalog;
    } catch (err: any) {
      const msg = err?.message || 'Unable to load polling unit directory from database.';
      setCatalogError(msg);
      if (!verifiedAgentLink) {
        setMasterCatalog(null);
      }
      return null;
    } finally {
      setCatalogLoading(false);
    }
  }, [applyMasterCatalog, verifiedAgentLink]);

  const selectedRegistrationUnit = useMemo(() => {
    if (catalogLoading || catalogError || !masterCatalog) return null;
    const lgaId = regLocation.lgaId.trim();
    const wardId = regLocation.wardId.trim();
    const pollingUnitId = regLocation.pollingUnitId.trim();
    if (!lgaId || !wardId || !pollingUnitId) return null;
    const lga = masterCatalog.lgas.find((l) => l.id === lgaId);
    const ward = masterCatalog.wards.find((w) => w.id === wardId && w.lgaId === lgaId);
    const pu = masterCatalog.pollingUnits.find(
      (p) => p.id === pollingUnitId && p.lgaId === lgaId && p.wardId === wardId
    );
    if (!lga || !ward || !pu) return null;
    return { lga, ward, pu };
  }, [catalogLoading, catalogError, masterCatalog, regLocation]);

  const syncPortalData = useCallback(async (showFeedback = false) => {
    const catalog = await loadMasterCatalog();
    if (!catalog && showFeedback) {
      setError('Unable to load polling unit directory from server database.');
    }

    try {
      const session = await fetchAgentSessionApi();
      setVerifiedAgentLink(session.agent);
      setAssignedGpsUnits(session.assignedPollingUnits || []);
      setElectionReports(session.reports || []);
      setIncidents(session.incidents || []);
      setServerNotifications(session.notifications || []);
      if (showFeedback) {
        setSyncNotice('Synchronized with Central Command server database.');
        setTimeout(() => setSyncNotice(''), 3500);
      }
    } catch (err: any) {
      if (showFeedback) {
        setError(err?.message || 'Unable to refresh session from server.');
      }
    }
  }, [loadMasterCatalog]);

  useEffect(() => {
    const rec = parseRecoveryStateFromLocation();
    if (rec.token) {
      setVerifiedAgentLink(null);
      setRecoveryAccessToken(rec.token);
      setAuthMode('recovery');
    } else if (rec.errorMessage) {
      setVerifiedAgentLink(null);
      setError(rec.errorMessage);
      setAuthMode('forgot');
    } else {
      setAuthMode(initialMode);
    }
    setPasswordInput('');

    void loadMasterCatalog();

    if (rec.token || rec.errorMessage) {
      return;
    }

    setLoading(true);
    void fetchAgentSessionApi()
      .then((session) => {
        setVerifiedAgentLink(session.agent);
        setAssignedGpsUnits(session.assignedPollingUnits || []);
        setElectionReports(session.reports || []);
        setIncidents(session.incidents || []);
        setServerNotifications(session.notifications || []);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [initialMode, loadMasterCatalog]);

  useEffect(() => {
    if (!verifiedAgentLink) return;
    const syncWhenActive = () => {
      if (document.visibilityState === 'visible') {
        void syncPortalData(false);
      }
    };
    const interval = window.setInterval(syncWhenActive, 15000);
    window.addEventListener('focus', syncWhenActive);
    document.addEventListener('visibilitychange', syncWhenActive);
    window.addEventListener('online', syncWhenActive);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', syncWhenActive);
      document.removeEventListener('visibilitychange', syncWhenActive);
      window.removeEventListener('online', syncWhenActive);
    };
  }, [verifiedAgentLink, syncPortalData]);

  const handleAgentUpdated = (updated: PollingUnitAgentLink) => {
    setVerifiedAgentLink(updated);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoginAccountPreserved(false);
    setAuthInfoMessage('');

    const rawIdentifier = sanitizeCredentialInput(identifierInput);
    const rawPassword = sanitizeCredentialInput(passwordInput);

    if (!rawIdentifier) {
      setError('Please enter your registered Username or Email address.');
      return;
    }

    if (!rawPassword) {
      setError('Please enter your account password.');
      return;
    }

    setLoading(true);
    try {
      if (totpChallengeToken) {
        const cleanCode = totpCodeInput.replace(/\D/g, '');
        if (cleanCode.length !== 6) {
          setError('Please enter the 6-digit code from your authenticator app.');
          setLoading(false);
          return;
        }
        const session = await verifyAgentLoginTotpApi({
          challengeToken: totpChallengeToken,
          code: cleanCode,
        });
        setVerifiedAgentLink(session.agent);
        setAssignedGpsUnits(session.assignedPollingUnits || []);
        setElectionReports(session.reports || []);
        setIncidents(session.incidents || []);
        setServerNotifications(session.notifications || []);
        setPasswordInput('');
        setTotpChallengeToken('');
        setTotpCodeInput('');
        setError('');
        setLoginAccountPreserved(false);
        return;
      }

      const session = (await loginAgentApi(rawIdentifier, rawPassword)) as Record<string, any>;
      if (session?.requiresTotp && session?.challengeToken) {
        setTotpChallengeToken(String(session.challengeToken));
        setTotpCodeInput('');
        setAuthInfoMessage('Enter the 6-digit code from Google Authenticator or Authy to finish signing in.');
        setError('');
        return;
      }
      setVerifiedAgentLink(session.agent);
      setAssignedGpsUnits(session.assignedPollingUnits || []);
      setElectionReports(session.reports || []);
      setIncidents(session.incidents || []);
      setServerNotifications(session.notifications || []);
      setPasswordInput('');
      setError('');
      setLoginAccountPreserved(false);
    } catch (err: any) {
      const errCode = String(err?.code || '');
      const preserved =
        Boolean(err?.accountPreserved) ||
        errCode === 'AGENT_DEACTIVATED' ||
        errCode === 'AGENT_ARCHIVED';
      setLoginAccountPreserved(preserved);
      setError(err?.message || 'Invalid username/email or password.');
    } finally {
      setLoading(false);
    }
  };

  const handleSelfRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAuthInfoMessage('');

    const cleanUsername = sanitizeCredentialInput(regForm.username).toLowerCase();
    const cleanEmail = sanitizeCredentialInput(regForm.email).toLowerCase();
    const cleanPhone = sanitizeCredentialInput(regForm.phone);
    if (!/^[a-z0-9._-]{3,40}$/.test(cleanUsername)) {
      setError('Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address for account recovery and notifications.');
      return;
    }
    if (regForm.password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (regForm.password !== regForm.confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    if (catalogLoading) {
      setError('Please wait for the official polling unit directory to finish loading from the database.');
      return;
    }
    if (catalogError || !masterCatalog) {
      setError('Unable to load the official polling unit directory from the database. Please retry before submitting.');
      return;
    }
    if (!regLocation.lgaId.trim()) {
      setError('Please select your Local Government Area (Yabo or Shagari) from the database dropdown.');
      return;
    }
    if (!regLocation.wardId.trim()) {
      setError('Please select your Ward from the database dropdown list.');
      return;
    }
    if (!selectedRegistrationUnit) {
      setError('Please select a valid official Polling Unit from the database dropdown list matching your selected LGA and Ward.');
      return;
    }

    setLoading(true);
    try {
      const session = await registerAgentApi({
        ...regForm,
        lgaId: selectedRegistrationUnit.lga.id,
        localGovernment: selectedRegistrationUnit.lga.name,
        wardId: selectedRegistrationUnit.ward.id,
        ward: selectedRegistrationUnit.ward.name,
        pollingUnitId: selectedRegistrationUnit.pu.id,
        pollingUnitName: selectedRegistrationUnit.pu.name,
        pollingUnitCode: selectedRegistrationUnit.pu.code,
        username: cleanUsername,
        email: cleanEmail,
        phone: cleanPhone,
      });
      setVerifiedAgentLink(session.agent);
      setAssignedGpsUnits(session.assignedPollingUnits || []);
      setElectionReports(session.reports || []);
      setIncidents(session.incidents || []);
      setServerNotifications(session.notifications || []);
      setSyncNotice(
        session.message ||
          `Registration submitted successfully for @${session.agent.username || cleanUsername}. Status: PENDING. Your application is awaiting Admin review and official polling-unit assignment.`
      );
      setAgentTab('id_card');
    } catch (err: any) {
      setError(err?.message || 'Failed to submit agent registration application.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAuthInfoMessage('');
    const cleanId = sanitizeCredentialInput(forgotIdentifier);
    if (!cleanId) {
      setError('Please enter your registered username or email address.');
      return;
    }
    setLoading(true);
    try {
      const res = await requestAgentPasswordResetApi(cleanId);
      setAuthInfoMessage(
        res.message ||
          'If an account matches that username or email, a password reset link has been sent to the registered email address.'
      );
    } catch (err: any) {
      setError(err?.message || 'Unable to process password reset request right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAuthInfoMessage('');
    if (!recoveryAccessToken) {
      setError('Recovery token is missing or expired. Please request a new password reset link.');
      return;
    }
    if (newPasswordInput.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPasswordInput !== confirmNewPasswordInput) {
      setError('New password and confirmation do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await confirmAgentPasswordResetApi(
        recoveryAccessToken,
        newPasswordInput,
        confirmNewPasswordInput
      );
      setRecoveryAccessToken('');
      setNewPasswordInput('');
      setConfirmNewPasswordInput('');
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('reset_token');
        cleanUrl.hash = '';
        window.history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search);
      } catch {
        if (window.location.hash) {
          window.history.replaceState(null, '', window.location.pathname);
        }
      }
      setAuthMode('login');
      setAuthInfoMessage(res.message || 'Password updated successfully. You can now sign in with your new password.');
    } catch (err: any) {
      setError(err?.message || 'Unable to reset password. Your recovery link may have expired.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedAgentLink) return;

    setError('');
    const reg = parseInt(formData.totalRegisteredVoters, 10);
    const acc = parseInt(formData.totalAccreditedVoters, 10);
    const valid = parseInt(formData.totalValidVotes, 10);
    const danmaje = parseInt(formData.danmajeVotes, 10);
    const opponent = parseInt(formData.opponentVotes, 10);
    const rejected = parseInt(formData.rejectedVotes || '0', 10);
    const otherVotes = parseInt(formData.otherPartyVotes || '0', 10);

    if (isNaN(reg) || isNaN(acc) || isNaN(valid) || isNaN(danmaje) || isNaN(opponent)) {
      setError('Please provide valid numbers for all mandatory vote counts.');
      return;
    }

    if (acc > reg) {
      setError('Accredited voters cannot exceed total registered voters.');
      return;
    }

    const rejectedCount = isNaN(rejected) ? 0 : rejected;
    if (valid + rejectedCount > acc) {
      setError('Total Valid Votes plus Rejected Votes cannot exceed Total Accredited Voters.');
      return;
    }

    if (danmaje + opponent + otherVotes > valid) {
      setError('Candidate and party votes combined cannot exceed the total valid votes cast.');
      return;
    }

    setSubmittingReport(true);
    setSecondarySyncFailures([]);
    try {
      const result = await submitAgentReportApi({
        totalRegisteredVoters: reg,
        totalAccreditedVoters: acc,
        totalValidVotes: valid,
        rejectedVotes: rejectedCount,
        danmajeVotes: danmaje,
        danmajePartyName: formData.danmajeParty || 'ADC',
        opponentVotes: opponent,
        opponentPartyName: formData.opponentParty || 'APC',
        otherPartyVotes: isNaN(otherVotes) ? 0 : otherVotes,
        otherPartyName: formData.otherPartyName || 'Other Parties',
        notes: formData.notes,
        inquiryDetails: formData.inquiryDetails
      });

      setElectionReports(prev => {
        const idx = prev.findIndex(r => r.id === result.report.id || r.linkId === result.report.linkId);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = result.report;
          return copy;
        }
        return [result.report, ...prev];
      });
      if (result.agent) {
        setVerifiedAgentLink(result.agent);
      }
      setError('');
      setSubmittedReportId(result.report.id);
      setSecondarySyncFailures(Array.isArray(result.secondaryFailures) ? result.secondaryFailures : []);
      setSubmittedSuccess(true);
    } catch (err: any) {
      setError(err?.message || 'Unable to transmit election report to server.');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleRetrySecondarySync = async () => {
    if (!submittedReportId || retryingSecondarySync) return;
    setRetryingSecondarySync(true);
    try {
      const result = await retryAgentReportSecondarySyncApi(submittedReportId);
      setElectionReports(prev => {
        const idx = prev.findIndex(r => r.id === result.report.id);
        return idx >= 0 ? prev.map((r, i) => (i === idx ? result.report : r)) : [result.report, ...prev];
      });
      if (result.agent) {
        setVerifiedAgentLink(result.agent);
      }
      setSecondarySyncFailures(Array.isArray(result.secondaryFailures) ? result.secondaryFailures : []);
    } catch (err: any) {
      setSecondarySyncFailures([
        {
          table: 'secondary_sync',
          operation: 'UPSERT',
          status: 500,
          code: null,
          message: err?.message || 'Secondary retry failed.',
        },
      ]);
    } finally {
      setRetryingSecondarySync(false);
    }
  };

  const handleSubmitIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedAgentLink || !incidentDescription.trim()) return;

    setSubmittingIncident(true);
    try {
      const created = await submitAgentIncidentApi({
        category: incidentCategory,
        severity: incidentSeverity,
        description: incidentDescription.trim(),
        anonymous: incidentAnonymous,
      });
      setIncidents(prev => [created, ...prev]);
      setIncidentDescription('');
      setIncidentAnonymous(false);
      setIncidentSubmittedMsg('Encrypted incident report transmitted securely (AES-256-GCM) to Central Situation Room.');
      setTimeout(() => setIncidentSubmittedMsg(''), 5000);
    } catch (err: any) {
      setError(err?.message || 'Unable to submit incident report.');
    } finally {
      setSubmittingIncident(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    try {
      const updated = await markAgentNotificationReadApi(notificationId);
      setServerNotifications(prev => prev.map(n => (n.id === notificationId ? updated : n)));
    } catch {
      // ignore transient error
    }
  };

  const handleAgentSignOut = async () => {
    await logoutAgentApi();
    setVerifiedAgentLink(null);
    setAssignedGpsUnits([]);
    setElectionReports([]);
    setIncidents([]);
    setServerNotifications([]);
    setPasswordInput('');
  };

  const agentReports = useMemo(() => {
    if (!verifiedAgentLink) return [];
    const effectiveId = verifiedAgentLink.token || verifiedAgentLink.uniqueToken || verifiedAgentLink.id;
    return electionReports.filter(
      r =>
        r.agentId === verifiedAgentLink.id ||
        r.linkId === effectiveId ||
        r.linkId === verifiedAgentLink.id ||
        r.linkId === verifiedAgentLink.token
    );
  }, [verifiedAgentLink, electionReports]);

  const agentIncidents = useMemo(() => {
    if (!verifiedAgentLink) return [];
    const effectiveId = verifiedAgentLink.token || verifiedAgentLink.uniqueToken || verifiedAgentLink.id;
    return incidents.filter(
      i => i.agentId === verifiedAgentLink.id || i.linkId === effectiveId
    );
  }, [verifiedAgentLink, incidents]);

  const adminResponsesCount = useMemo(() => {
    if (!verifiedAgentLink) return 0;
    let count = serverNotifications.filter(n => !n.isRead).length;
    if (verifiedAgentLink.idCardAdminNotes && (verifiedAgentLink.idCardStatus === 'APPROVED' || verifiedAgentLink.idCardStatus === 'REJECTED')) {
      count += 1;
    }
    count += agentReports.filter(r => r.adminResponse || r.auditNotes).length;
    count += agentIncidents.filter(i => i.adminResponse).length;
    return count;
  }, [verifiedAgentLink, serverNotifications, agentReports, agentIncidents]);

  const gpsSummary = useMemo(() => {
    if (assignedGpsUnits.length === 0) {
      return { label: 'Awaiting PU Assignment', tone: 'text-stone-600' };
    }
    const recapture = assignedGpsUnits.filter(u => u.gpsStatus === 'RECAPTURE_REQUIRED').length;
    const rejected = assignedGpsUnits.filter(u => u.gpsStatus === 'REJECTED').length;
    const pending = assignedGpsUnits.filter(u => u.gpsStatus === 'PENDING_ADMIN_REVIEW').length;
    const verified = assignedGpsUnits.filter(u => u.gpsStatus === 'VERIFIED').length;
    if (recapture > 0) return { label: 'Recapture Required', tone: 'text-amber-700' };
    if (rejected > 0) return { label: 'GPS Rejected', tone: 'text-rose-700' };
    if (verified === assignedGpsUnits.length) {
      return { label: assignedGpsUnits.length > 1 ? `Verified (${verified}/${assignedGpsUnits.length})` : 'GPS Verified', tone: 'text-emerald-700' };
    }
    if (pending > 0) {
      return { label: assignedGpsUnits.length > 1 ? `Pending Review (${pending})` : 'Pending Admin Review', tone: 'text-amber-700' };
    }
    return { label: 'Not Submitted', tone: 'text-amber-700' };
  }, [assignedGpsUnits]);

  const handleReturnHome = async () => {
    if (embedded && onBackToHome) {
      onBackToHome();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    await handleAgentSignOut();
    if (onBackToHome) {
      onBackToHome();
    }
    window.location.href = '/';
  };

  return (
    <div className={`${embedded ? 'py-5 sm:py-8' : 'min-h-screen py-5 sm:py-8'} bg-[#FAF9F5] px-4 sm:px-8 ${verifiedAgentLink && !submittedSuccess ? 'pb-24' : ''}`}>
      <div className={`${verifiedAgentLink ? 'max-w-5xl' : 'max-w-xl'} mx-auto space-y-6 transition-all`}>
        
        {/* Navigation Bar / Return */}
        <div className="flex items-center justify-between">
          <button
            onClick={handleReturnHome}
            className="inline-flex items-center gap-2 text-xs font-bold text-[#103C2E] hover:text-[#C6A15B] transition cursor-pointer bg-white px-3.5 py-2 rounded-xl border border-stone-200 shadow-xs uppercase tracking-wider"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Main Portal</span>
          </button>

          <span className="text-[11px] font-bold text-stone-500 uppercase tracking-widest flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-emerald-700" />
            Secure Transmission Desk
          </span>
        </div>

        {/* Header Branding */}
        <div className="bg-[#103C2E] text-white p-7 sm:p-8 rounded-3xl shadow-2xl border-2 border-[#C6A15B]/50 text-center space-y-3 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-48 h-48 bg-[#C6A15B]/10 rounded-full blur-2xl"></div>
          <div className="relative z-10 flex flex-col items-center">
            <div className="w-16 h-16 rounded-full bg-[#07241A] border-2 border-[#D4AF37] flex items-center justify-center shadow-lg mb-2">
              <img src="/official_logo.png" alt="Crest" className="w-10 h-10 object-contain rounded-full" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest text-[#D4AF37] bg-[#C6A15B]/20 px-3 py-1 rounded-full border border-[#C6A15B]/40">
              OFFICIAL POLLING UNIT AGENT TRANSMISSION DESK
            </span>
            <h1 className="text-xl sm:text-2xl font-extrabold font-['Manrope'] text-white">
              HON. UMAR YUSUF (DANMAJEN YABO)
            </h1>
            <p className="text-xs text-emerald-200">
              Yabo/Shagari Federal Constituency • General Election Results Collation
            </p>
          </div>
        </div>

        {/* Main Content Box */}
        <div className="bg-white rounded-2xl shadow-lg border border-stone-200 p-4 sm:p-6">
          
          {/* STATE 1: PRIMARY SUBMISSION SAVED (FULL SUCCESS OR PARTIAL SECONDARY SYNC WARNING) */}
          {submittedSuccess ? (
            <div className="text-center space-y-5 py-6">
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto shadow-sm ${
                  secondarySyncFailures.length > 0
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {secondarySyncFailures.length > 0 ? (
                  <AlertTriangle className="w-10 h-10" />
                ) : (
                  <CheckCircle2 className="w-10 h-10" />
                )}
              </div>
              <div className="space-y-1">
                <h2 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E]">
                  {secondarySyncFailures.length > 0
                    ? 'ELECTION REPORT SAVED (SYNC WARNING)'
                    : 'ELECTION REPORT TRANSMITTED!'}
                </h2>
                <p className="text-xs text-stone-600">
                  {secondarySyncFailures.length > 0
                    ? 'Your polling unit election report was successfully saved to the primary database, but a secondary follow-up record failed to sync.'
                    : "Your polling unit scores have been signed, verified, and officially compiled into Hon. Umar Yusuf's central constituency election command dashboard."}
                </p>
              </div>

              {secondarySyncFailures.length > 0 && (
                <div className="bg-amber-50 border border-amber-300 text-amber-950 p-4 rounded-2xl text-left text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="uppercase text-[11px] font-black text-amber-900">
                      Primary Record Saved • Secondary Sync Issue Detected
                    </strong>
                    <button
                      type="button"
                      disabled={retryingSecondarySync}
                      onClick={() => void handleRetrySecondarySync()}
                      className="px-3 py-1.5 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white rounded-lg font-bold text-[11px] uppercase cursor-pointer"
                    >
                      {retryingSecondarySync ? 'Retrying Sync...' : 'Retry Secondary Sync'}
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-900">
                    Do not resubmit a duplicate application. Use Retry Secondary Sync to complete these pending operations:
                  </p>
                  <ul className="space-y-1 font-mono text-[11px] bg-white/80 p-2.5 rounded-xl border border-amber-200">
                    {secondarySyncFailures.map((f, idx) => (
                      <li key={`${f.table}-${idx}`}>
                        <strong>{f.table}</strong> ({f.operation}, HTTP {f.status}
                        {f.code ? `, ${f.code}` : ''}): {f.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="bg-stone-50 p-5 rounded-2xl border border-stone-200 text-left space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-stone-500 font-semibold">Polling Unit:</span>
                  <span className="font-bold text-[#103C2E]">{verifiedAgentLink?.pollingUnitName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500 font-semibold">Ward & Code:</span>
                  <span className="font-bold text-[#103C2E]">{verifiedAgentLink?.ward || verifiedAgentLink?.wardName} • {verifiedAgentLink?.pollingUnitCode}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500 font-semibold">Agent Name:</span>
                  <span className="font-bold text-[#103C2E]">{verifiedAgentLink?.agentName}</span>
                </div>
                <div className="flex justify-between border-t border-stone-200 pt-2.5">
                  <span className="text-stone-600 font-bold">Hon. Umar Yusuf (Danmajen Yabo) Votes:</span>
                  <span className="font-black text-emerald-700 text-sm">{formData.danmajeVotes} Votes</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-600 font-bold">Main Opponent Votes:</span>
                  <span className="font-black text-rose-700 text-sm">{formData.opponentVotes} Votes</span>
                </div>
                <div className="flex justify-between bg-emerald-100/60 p-2 rounded-lg font-bold">
                  <span className="text-emerald-900">Lead Margin:</span>
                  <span className="text-emerald-800">
                    {parseInt(formData.danmajeVotes) - parseInt(formData.opponentVotes) >= 0 ? '+' : ''}
                    {parseInt(formData.danmajeVotes) - parseInt(formData.opponentVotes)} Votes Lead
                  </span>
                </div>
              </div>

              <div className="space-y-3 pt-2">
                <button
                  onClick={() => {
                    setSubmittedSuccess(false);
                  }}
                  className="w-full bg-[#103C2E] hover:bg-[#09291F] text-white py-3.5 rounded-xl font-extrabold text-xs transition cursor-pointer uppercase tracking-wider shadow-md"
                >
                  EDIT / REVIEW THIS REPORT
                </button>

                <button
                  onClick={handleReturnHome}
                  className="w-full bg-stone-100 hover:bg-stone-200 text-stone-700 py-3 rounded-xl font-bold text-xs transition cursor-pointer uppercase tracking-wider"
                >
                  RETURN TO CONSTITUENCY HOME
                </button>
              </div>
            </div>
          ) : !verifiedAgentLink ? (
            
            /* STATE 2: AGENT LOGIN, REGISTRATION & PASSWORD RECOVERY */
            <div className="space-y-5">
              {(authMode === 'login' || authMode === 'register') && (
                <div className="flex items-center gap-2 bg-stone-100 p-1.5 rounded-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setError('');
                      setAuthInfoMessage('');
                    }}
                    className={`flex-1 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      authMode === 'login' ? 'bg-[#103C2E] text-white shadow' : 'text-stone-600 hover:text-[#103C2E]'
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>Agent Login</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setError('');
                      setAuthInfoMessage('');
                    }}
                    className={`flex-1 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      authMode === 'register' ? 'bg-[#103C2E] text-white shadow' : 'text-stone-600 hover:text-[#103C2E]'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>Register</span>
                  </button>
                </div>
              )}

              {authInfoMessage && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3.5 rounded-xl text-xs space-y-1">
                  <div className="flex items-center gap-2 font-bold">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                    <span>Notice</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">{authInfoMessage}</p>
                </div>
              )}

              {error && (
                <div
                  className={`p-3.5 rounded-xl text-xs space-y-1 border ${
                    loginAccountPreserved
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {loginAccountPreserved
                        ? 'Existing Identity & Profile Preserved'
                        : 'Authentication Notice'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed">{error}</p>
                </div>
              )}

              {authMode === 'login' && (
                <form onSubmit={handleLogin} className="space-y-5">
                  <div className="space-y-1.5">
                    <h2 className="font-['Manrope'] font-bold text-lg text-[#103C2E] flex items-center gap-2">
                      <KeyRound className="w-5 h-5 text-[#C6A15B]" />
                      <span>Agent Login</span>
                    </h2>
                    <p className="text-xs text-stone-600 leading-relaxed">
                      Sign in using the username or email address and password you created during registration.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E] uppercase">
                      Username or Email *
                    </label>
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      placeholder="Enter your username or email address"
                      value={identifierInput}
                      onChange={(e) => setIdentifierInput(e.target.value)}
                      className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E] focus:ring-1 focus:ring-[#103C2E]"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-[#103C2E] uppercase">
                        Password *
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotIdentifier(identifierInput);
                          setError('');
                          setAuthInfoMessage('');
                          setAuthMode('forgot');
                        }}
                        className="text-[11px] font-bold text-emerald-800 hover:text-[#103C2E] hover:underline cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        className="w-full px-4 py-3 pr-11 bg-stone-50 border border-stone-300 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E] focus:ring-1 focus:ring-[#103C2E]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                        title={showPassword ? 'Hide Password' : 'Show Password'}
                        aria-label={showPassword ? 'Hide Password' : 'Show Password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {totpChallengeToken && (
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                      <label className="text-[11px] font-bold text-[#103C2E] block">
                        Two-Factor Authentication Code (6 Digits)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        autoFocus
                        required
                        placeholder="000000"
                        value={totpCodeInput}
                        onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, ''))}
                        className="w-full px-4 py-3 bg-white border border-emerald-300 rounded-xl font-mono text-base tracking-[0.35em] text-center text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setTotpChallengeToken('');
                          setTotpCodeInput('');
                          setAuthInfoMessage('');
                        }}
                        className="text-[11px] font-semibold text-stone-600 hover:underline cursor-pointer"
                      >
                        Cancel 2FA step
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-4 rounded-xl font-extrabold text-xs sm:text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider"
                  >
                    <Lock className="w-4 h-4 text-[#C6A15B]" />
                    <span>{loading ? 'VERIFYING...' : totpChallengeToken ? 'VERIFY & SIGN IN' : 'LOGIN'}</span>
                    <ArrowRight className="w-4 h-4 text-[#C6A15B]" />
                  </button>

                  <p className="text-center text-xs text-stone-600 pt-1">
                    New Polling Unit Agent?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setAuthInfoMessage('');
                        setAuthMode('register');
                        void loadMasterCatalog();
                      }}
                      className="font-bold text-[#103C2E] underline hover:text-emerald-800 cursor-pointer"
                    >
                      Register your account
                    </button>
                  </p>
                </form>
              )}

              {authMode === 'register' && (
                <form onSubmit={handleSelfRegister} className="space-y-4 text-xs">
                  <div className="space-y-1">
                    <h2 className="font-['Manrope'] font-bold text-lg text-[#103C2E] flex items-center gap-2">
                      <UserPlus className="w-5 h-5 text-[#C6A15B]" />
                      <span>Election Agent Registration</span>
                    </h2>
                    <p className="text-xs text-stone-600 leading-relaxed">
                      Create your own Election Agent account without an activation code. New registrations are submitted for Administrator review and polling unit verification.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Full Name *</label>
                      <input
                        type="text"
                        required
                        value={regForm.fullName}
                        onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })}
                        placeholder="Enter full legal name"
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Username *</label>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={regForm.username}
                        onChange={(e) => setRegForm({ ...regForm, username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') })}
                        placeholder="e.g. bello.sani"
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-mono"
                      />
                      <span className="text-[10px] text-stone-500 mt-0.5 block">Unique, 3–40 chars (letters, numbers, ., _, -)</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Email Address *</label>
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={regForm.email}
                        onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                        placeholder="name@example.com"
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Phone Number (Optional)</label>
                      <input
                        type="tel"
                        value={regForm.phone}
                        onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                        placeholder="e.g. +234..."
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Password (min 6 chars) *</label>
                      <div className="relative">
                        <input
                          type={showRegPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={regForm.password}
                          onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                          placeholder="Create password"
                          className="w-full px-3.5 py-2.5 pr-10 bg-stone-50 border border-stone-200 rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword(!showRegPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                          aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                        >
                          {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Confirm Password *</label>
                      <div className="relative">
                        <input
                          type={showRegConfirmPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={regForm.confirmPassword}
                          onChange={(e) => setRegForm({ ...regForm, confirmPassword: e.target.value })}
                          placeholder="Re-enter password"
                          className="w-full px-3.5 py-2.5 pr-10 bg-stone-50 border border-stone-200 rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegConfirmPassword(!showRegConfirmPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                          aria-label={showRegConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                        >
                          {showRegConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <ConstituencyLocationSelector
                    lgas={masterCatalog?.lgas}
                    wards={masterCatalog?.wards}
                    pollingUnits={masterCatalog?.pollingUnits || []}
                    loading={catalogLoading}
                    loadError={catalogError}
                    onRetryLoad={() => void loadMasterCatalog()}
                    value={regLocation}
                    mode="registration"
                    required
                    onChange={(next) => {
                      setRegLocation(next);
                      setRegForm((prev) => ({
                        ...prev,
                        localGovernment: next.localGovernment,
                        ward: next.ward,
                        pollingUnitName: next.pollingUnitName,
                        pollingUnitCode: next.pollingUnitCode
                      }));
                    }}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Gender</label>
                      <select
                        value={regForm.gender}
                        onChange={(e) => setRegForm({ ...regForm, gender: e.target.value as 'Male' | 'Female' | 'Other' })}
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                      >
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Political Party</label>
                      <input
                        type="text"
                        value={regForm.partyName}
                        onChange={(e) => setRegForm({ ...regForm, partyName: e.target.value })}
                        placeholder="ADC"
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-[#103C2E] uppercase block mb-1">Designation</label>
                      <select
                        value={regForm.designation}
                        onChange={(e) => setRegForm({ ...regForm, designation: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl"
                      >
                        <option value="Polling Unit Agent">Polling Unit Agent</option>
                        <option value="Ward Collation Agent">Ward Collation Agent</option>
                        <option value="LGA Situation Room Coordinator">LGA Situation Room Coordinator</option>
                      </select>
                    </div>
                  </div>

                    {!selectedRegistrationUnit && !catalogLoading && !catalogError && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                        Select a valid Local Government Area, Ward, and official Polling Unit from the database to enable registration.
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={loading || catalogLoading || Boolean(catalogError) || !selectedRegistrationUnit}
                      className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white py-3.5 rounded-xl font-extrabold text-xs sm:text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider"
                    >
                      {loading ? (
                        <Loader2 className="w-4 h-4 text-[#D4AF37] animate-spin" />
                      ) : (
                        <UserPlus className="w-4 h-4 text-[#D4AF37]" />
                      )}
                      <span>{loading ? 'SUBMITTING APPLICATION...' : 'SUBMIT REGISTRATION APPLICATION'}</span>
                    </button>
                </form>
              )}

              {authMode === 'forgot' && (
                <form onSubmit={handleForgotPassword} className="space-y-5">
                  <div className="space-y-1.5">
                    <h2 className="font-['Manrope'] font-bold text-lg text-[#103C2E] flex items-center gap-2">
                      <Mail className="w-5 h-5 text-[#C6A15B]" />
                      <span>Forgot Password</span>
                    </h2>
                    <p className="text-xs text-stone-600 leading-relaxed">
                      Enter your registered username or email address. We will send a password recovery link to the email address on file.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E] uppercase">
                      Username or Email *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Enter your username or email address"
                      value={forgotIdentifier}
                      onChange={(e) => setForgotIdentifier(e.target.value)}
                      className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-3.5 rounded-xl font-extrabold text-xs sm:text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider"
                  >
                    <Mail className="w-4 h-4 text-[#D4AF37]" />
                    <span>{loading ? 'SENDING RESET LINK...' : 'SEND PASSWORD RESET LINK'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setAuthInfoMessage('');
                      setAuthMode('login');
                    }}
                    className="w-full text-xs font-bold text-stone-600 hover:text-[#103C2E] py-2 cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Agent Login</span>
                  </button>
                </form>
              )}

              {authMode === 'recovery' && (
                <form onSubmit={handleConfirmPasswordReset} className="space-y-4">
                  <div className="space-y-1.5">
                    <h2 className="font-['Manrope'] font-bold text-lg text-[#103C2E] flex items-center gap-2">
                      <Lock className="w-5 h-5 text-[#C6A15B]" />
                      <span>Set New Password</span>
                    </h2>
                    <p className="text-xs text-stone-600 leading-relaxed">
                      Create a new password for your Election Agent account.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E] uppercase">
                      New Password (min 6 chars) *
                    </label>
                    <div className="relative">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        placeholder="Enter new password"
                        value={newPasswordInput}
                        onChange={(e) => setNewPasswordInput(e.target.value)}
                        className="w-full px-4 py-3 pr-11 bg-stone-50 border border-stone-300 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                        aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E] uppercase">
                      Confirm New Password *
                    </label>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      placeholder="Re-enter new password"
                      value={confirmNewPasswordInput}
                      onChange={(e) => setConfirmNewPasswordInput(e.target.value)}
                      className="w-full px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-xs sm:text-sm text-[#103C2E] focus:outline-none focus:border-[#103C2E]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-3.5 rounded-xl font-extrabold text-xs sm:text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider"
                  >
                    <CheckCircle2 className="w-4 h-4 text-[#D4AF37]" />
                    <span>{loading ? 'UPDATING PASSWORD...' : 'UPDATE PASSWORD'}</span>
                  </button>

                  <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setAuthInfoMessage('');
                        setAuthMode('forgot');
                      }}
                      className="text-xs font-bold text-emerald-800 hover:text-[#103C2E] hover:underline py-1 cursor-pointer"
                    >
                      Request a new reset link
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setAuthMode('login');
                      }}
                      className="text-xs font-bold text-stone-600 hover:text-[#103C2E] py-1 cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back to Agent Login</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            
            /* STATE 3: AGENT PORTAL PAGES & REPORTING FORM */
            <div className="space-y-6">
              {/* Compact Active Agent Identity Strip */}
              <div className="bg-emerald-50/80 border border-emerald-200 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  {verifiedAgentLink.passportPhotoUrl ? (
                    <ProtectedImage
                      src={verifiedAgentLink.passportPhotoUrl}
                      alt={verifiedAgentLink.fullName || verifiedAgentLink.agentName}
                      viewerRole="agent"
                      className="w-12 h-12 rounded-xl object-cover border border-emerald-300 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-[#103C2E] text-[#D4AF37] flex items-center justify-center font-black text-base shrink-0">
                      {(verifiedAgentLink.fullName || verifiedAgentLink.agentName || 'A').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                        {verifiedAgentLink.status === 'PENDING'
                          ? 'Application Pending Review'
                          : verifiedAgentLink.status === 'REVOKED' ||
                            verifiedAgentLink.status === 'SUSPENDED' ||
                            verifiedAgentLink.status === 'REJECTED' ||
                            verifiedAgentLink.status === 'DEACTIVATED' ||
                            verifiedAgentLink.status === 'ARCHIVED' ||
                            verifiedAgentLink.isActive === false
                          ? `Account ${verifiedAgentLink.status}`
                          : 'Approved Polling Unit Agent'}
                      </span>
                      {verifiedAgentLink.username && (
                        <>
                          <span className="text-stone-300">•</span>
                          <span className="text-[11px] font-mono text-stone-600">@{verifiedAgentLink.username}</span>
                        </>
                      )}
                      {verifiedAgentLink.pollingUnitCode && (
                        <>
                          <span className="text-stone-300">•</span>
                          <span className="text-[11px] font-mono text-stone-600 tabular-nums">{verifiedAgentLink.pollingUnitCode}</span>
                        </>
                      )}
                    </div>
                    <h3 className="font-['Manrope'] font-extrabold text-base text-[#103C2E] truncate">
                      {verifiedAgentLink.fullName || verifiedAgentLink.agentName} — {verifiedAgentLink.pollingUnitName}
                    </h3>
                    <p className="text-xs text-stone-600 truncate">
                      {verifiedAgentLink.ward || verifiedAgentLink.wardName} • {verifiedAgentLink.localGovernment} LGA{verifiedAgentLink.phone ? ` • ${verifiedAgentLink.phone}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => syncPortalData(true)}
                    className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-200 px-3 py-2 rounded-xl text-[11px] font-bold uppercase flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAgentSignOut()}
                    className="bg-white hover:bg-rose-50 text-stone-700 hover:text-rose-700 border border-stone-200 px-3 py-2 rounded-xl text-[11px] font-bold uppercase cursor-pointer"
                  >
                    Sign Out
                  </button>
                </div>
              </div>

              {verifiedAgentLink.status === 'PENDING' && (
                <div className="bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-2xl text-xs space-y-1">
                  <strong className="uppercase text-[11px] font-black flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-700" />
                    <span>Registration Pending Administrator Verification</span>
                  </strong>
                  <p className="leading-relaxed">
                    Your account has been registered and is waiting for Admin review and polling unit verification. You can complete your Digital ID Card enrollment while your application is reviewed.
                  </p>
                </div>
              )}

              {(verifiedAgentLink.status === 'SUSPENDED' ||
                verifiedAgentLink.status === 'REJECTED' ||
                verifiedAgentLink.status === 'REVOKED' ||
                verifiedAgentLink.status === 'DEACTIVATED' ||
                verifiedAgentLink.status === 'ARCHIVED' ||
                verifiedAgentLink.isActive === false) && (
                <div className="bg-rose-50 border border-rose-300 text-rose-950 px-4 py-3 rounded-2xl text-xs space-y-1">
                  <strong className="uppercase text-[11px] font-black flex items-center gap-1.5">
                    <XCircle className="w-4 h-4 text-rose-700" />
                    <span>Account Status: {verifiedAgentLink.status}</span>
                  </strong>
                  <p className="leading-relaxed">
                    {verifiedAgentLink.approvalNotes || 'Please contact the Constituency Administration office for assistance with your account status.'}
                  </p>
                </div>
              )}

              {(!verifiedAgentLink.pollingUnitName ||
                verifiedAgentLink.pollingUnitName === 'Unassigned — Awaiting Assignment') && (
                <div className="bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-2xl text-xs space-y-1">
                  <strong className="uppercase text-[11px] font-black flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-amber-700" />
                    <span>Polling Unit Assignment Removed — Identity Preserved</span>
                  </strong>
                  <p className="leading-relaxed">
                    Your original registration profile, login credentials, Digital ID Card, and submission history remain intact. Please contact Central Command to assign a Polling Unit before transmitting new results.
                  </p>
                </div>
              )}

              {syncNotice && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{syncNotice}</span>
                </div>
              )}

              {/* Visible Top Workspace Tab Strip (prevents GPS tab from being hidden in bottom overflow) */}
              <div className="bg-white rounded-2xl border border-stone-200 p-2 shadow-xs print:hidden">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Agent Workspace Modules">
                  {[
                    { id: 'dashboard', label: 'Command Home', Icon: Home },
                    { id: 'pu_gps', label: 'Polling Unit GPS', Icon: NavigationIcon },
                    { id: 'id_card', label: 'ID Card', Icon: CreditCard },
                    { id: 'report', label: 'Submit Votes', Icon: Send },
                    { id: 'camera', label: 'EC8A Camera', Icon: Camera },
                    { id: 'assignment', label: 'Assigned PU', Icon: MapPin },
                    { id: 'incident', label: 'Incident Log', Icon: AlertTriangle },
                    { id: 'history', label: 'History', Icon: History },
                    { id: 'notifications', label: adminResponsesCount > 0 ? `Alerts (${adminResponsesCount})` : 'Alerts', Icon: Bell },
                    { id: 'profile', label: 'Profile', Icon: UserCheck },
                  ].map((tab) => {
                    const isSelected = agentTab === tab.id;
                    const TabIcon = tab.Icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setAgentTab(tab.id)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#103C2E] text-white border-[#103C2E] shadow-xs'
                            : tab.id === 'pu_gps'
                            ? 'bg-emerald-50 text-[#103C2E] border-emerald-300 hover:bg-emerald-100'
                            : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100 hover:text-[#103C2E]'
                        }`}
                      >
                        <TabIcon className={`w-3.5 h-3.5 ${isSelected ? 'text-[#D4AF37]' : ''}`} />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tab Contents */}
              <>
                {agentTab === 'id_card' && (
                  <div className="space-y-6">
                    <AgentDigitalIdCard
                      key={verifiedAgentLink.id}
                      agent={verifiedAgentLink}
                      onAgentUpdated={handleAgentUpdated}
                      onRefresh={() => syncPortalData(true)}
                    />
                    <AgentSecurityCard />
                  </div>
                )}

                {agentTab === 'camera' && (
                  <ResultSheetCameraCapture
                    agent={verifiedAgentLink}
                    electionReports={electionReports}
                    setElectionReports={setElectionReports}
                  />
                )}

                {agentTab === 'dashboard' && (
                  <div className="space-y-6 text-xs">
                    {/* Distinguished Welcome Card */}
                    <div className="bg-[#103C2E] text-white rounded-2xl p-4 sm:p-6 shadow-md border border-[#C6A15B]/50 relative overflow-hidden">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                        <div className="space-y-2.5 max-w-2xl">
                          <div className="flex items-center gap-2 text-[#D4AF37] text-[11px] font-black uppercase tracking-widest">
                            <ShieldCheck className="w-4 h-4" />
                            <span>Official Agent Command Home • Yabo / Shagari Federal Constituency</span>
                          </div>
                          <h2 className="font-['Manrope'] font-black text-2xl sm:text-3xl text-white leading-tight">
                            Assalamu Alaikum & Welcome, {verifiedAgentLink.fullName || verifiedAgentLink.agentName}
                          </h2>
                          <p className="text-sm text-emerald-100 leading-relaxed">
                            Thank you for your patriotic commitment as an accredited polling unit representative for{' '}
                            <strong className="text-[#D4AF37]">Hon. Umar Yusuf Yabo (Danmajen Yabo)</strong>. Your vigilance,
                            timely Form EC8A transmission, and accurate reporting safeguard every vote at{' '}
                            <strong className="text-white">{verifiedAgentLink.pollingUnitName}</strong>.
                          </p>
                        </div>

                        <div className="bg-white/10 border border-white/20 rounded-2xl p-4 space-y-2 shrink-0 md:min-w-[230px]">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#D4AF37] block">
                            Digital ID Card Status
                          </span>
                          <strong className="text-sm font-black block">
                            {verifiedAgentLink.idCardStatus === 'APPROVED'
                              ? 'Approved & Active'
                              : verifiedAgentLink.idCardStatus === 'PENDING_APPROVAL'
                              ? 'Pending Admin Approval'
                              : verifiedAgentLink.idCardStatus === 'REJECTED'
                              ? 'Action Required (Rejected)'
                              : 'Enrollment Required'}
                          </strong>
                          <button
                            type="button"
                            onClick={() => setAgentTab('id_card')}
                            className="w-full bg-[#D4AF37] hover:bg-[#c59f2c] text-[#09291F] py-2 px-3 rounded-xl font-black text-[11px] uppercase cursor-pointer transition"
                          >
                            {verifiedAgentLink.idCardStatus === 'APPROVED'
                              ? 'Open My ID Card'
                              : verifiedAgentLink.idCardStatus === 'PENDING_APPROVAL'
                              ? 'Track Approval'
                              : 'Enroll for ID Card'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* 4-Metric Readiness Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs space-y-1.5">
                        <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">Assigned Polling Unit</span>
                        <strong className="text-sm font-black text-[#103C2E] block truncate">{verifiedAgentLink.pollingUnitName}</strong>
                        <span className="text-[11px] text-stone-600 block tabular-nums">
                          {verifiedAgentLink.ward || verifiedAgentLink.wardName} • {verifiedAgentLink.pollingUnitCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAgentTab('pu_gps')}
                          className={`inline-flex items-center gap-1 text-[11px] font-bold hover:underline cursor-pointer ${gpsSummary.tone}`}
                        >
                          <NavigationIcon className="w-3 h-3" />
                          <span>PU GPS: {gpsSummary.label}</span>
                        </button>
                      </div>

                      <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs space-y-1">
                        <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">Result Transmission</span>
                        <strong className={`text-sm font-black block tabular-nums ${agentReports.length > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {agentReports.length > 0 ? `${agentReports.length} Report Transmitted` : 'Awaiting Submission'}
                        </strong>
                        <span className="text-[11px] text-stone-600 block">
                          {agentReports[0]?.danmajeVotes !== undefined
                            ? `Recorded Danmaje Votes: ${agentReports[0].danmajeVotes}`
                            : 'Ready for Form EC8A entry'}
                        </span>
                      </div>

                      <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs space-y-1">
                        <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">EC8A Photo Evidence</span>
                        <strong className={`text-sm font-black block ${agentReports.some(r => r.ec8aPhotoUrl) ? 'text-emerald-700' : 'text-stone-700'}`}>
                          {agentReports.some(r => r.ec8aPhotoUrl)
                            ? agentReports.find(r => r.ec8aPhotoUrl)?.evidenceVerifiedStatus || 'UPLOADED'
                            : 'Not Uploaded Yet'}
                        </strong>
                        <span className="text-[11px] text-stone-600 block">Direct Android camera capture</span>
                      </div>

                      <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs space-y-1">
                        <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">Admin Responses</span>
                        <strong className="text-sm font-black text-[#103C2E] block tabular-nums">
                          {adminResponsesCount} {adminResponsesCount === 1 ? 'Message' : 'Messages'}
                        </strong>
                        <span className="text-[11px] text-stone-600 block">Decisions, approvals & directives</span>
                      </div>
                    </div>

                    {/* Quick Action Launcher Grid (Balanced 2x4 Desktop / 4x2 Mobile) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { id: 'id_card', label: 'ID Card & Enroll', sub: 'Credentials & badge', Icon: CreditCard, accent: 'bg-emerald-50 text-[#103C2E] border-emerald-200' },
                        { id: 'pu_gps', label: 'Polling Unit GPS', sub: gpsSummary.label, Icon: NavigationIcon, accent: 'bg-emerald-50 text-[#103C2E] border-emerald-400' },
                        { id: 'report', label: 'Submit Votes', sub: 'Form EC8A figures', Icon: Send, accent: 'bg-white text-[#103C2E] border-stone-200' },
                        { id: 'camera', label: 'Capture EC8A', sub: 'Verified sheet photo', Icon: Camera, accent: 'bg-amber-50 text-amber-900 border-amber-200' },
                        { id: 'assignment', label: 'Assigned PU Info', sub: 'Jurisdiction details', Icon: MapPin, accent: 'bg-white text-[#103C2E] border-stone-200' },
                        { id: 'incident', label: 'Log Incident', sub: 'Report field issues', Icon: AlertTriangle, accent: 'bg-white text-[#103C2E] border-stone-200' },
                        { id: 'history', label: 'My History', sub: 'Submitted records', Icon: History, accent: 'bg-white text-[#103C2E] border-stone-200' },
                        { id: 'notifications', label: 'Admin Replies', sub: 'Command updates', Icon: Bell, accent: 'bg-white text-[#103C2E] border-stone-200' }
                      ].map(action => {
                        const ActionIcon = action.Icon;
                        return (
                          <button
                            key={action.id}
                            type="button"
                            onClick={() => setAgentTab(action.id)}
                            className={`${action.accent} border rounded-2xl p-4 min-h-[88px] flex flex-col items-center justify-center gap-1.5 text-center hover:border-[#103C2E] transition cursor-pointer shadow-xs`}
                          >
                            <ActionIcon className="w-5 h-5" />
                            <span className="font-bold text-[11px] uppercase tracking-wide">{action.label}</span>
                            <span className="text-[10px] opacity-80 leading-tight">{action.sub}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Live Admin Responses & Situation Room Feed */}
                    <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-xs space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                        <h4 className="font-['Manrope'] font-extrabold text-[#103C2E] uppercase text-sm flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-[#C6A15B]" />
                          <span>Central Command & Admin Responses</span>
                        </h4>
                        <button
                          type="button"
                          onClick={() => syncPortalData(true)}
                          className="text-[11px] font-bold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Check for New Replies</span>
                        </button>
                      </div>

                      <div className="space-y-3">
                        {/* ID Card Decision Feedback */}
                        {verifiedAgentLink.idCardStatus && verifiedAgentLink.idCardStatus !== 'NOT_ENROLLED' && (
                          <div
                            className={`p-4 rounded-2xl border space-y-1 ${
                              verifiedAgentLink.idCardStatus === 'APPROVED'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                : verifiedAgentLink.idCardStatus === 'REJECTED'
                                ? 'bg-rose-50 border-rose-200 text-rose-950'
                                : 'bg-amber-50 border-amber-200 text-amber-950'
                            }`}
                          >
                            <div className="flex flex-wrap justify-between items-center gap-2">
                              <strong className="uppercase text-xs">Digital ID Card Enrollment Status</strong>
                              <span className="font-black text-[11px] uppercase tabular-nums">
                                {verifiedAgentLink.idCardStatus.replace('_', ' ')}
                                {verifiedAgentLink.idCardReviewedAt ? ` • ${verifiedAgentLink.idCardReviewedAt}` : ''}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed">
                              {verifiedAgentLink.idCardAdminNotes ||
                                (verifiedAgentLink.idCardStatus === 'PENDING_APPROVAL'
                                  ? 'Your ID Card enrollment has been sent to the Admin Dashboard for approval.'
                                  : 'Awaiting review.')}
                            </p>
                          </div>
                        )}

                        {/* Election Report Admin Responses */}
                        {agentReports.map(r => (
                          <div key={r.id} className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-2">
                            <div className="flex flex-wrap justify-between items-center gap-2">
                              <span className="font-bold text-[#103C2E]">
                                Result Transmission — {r.pollingUnitName}
                              </span>
                              <span className="font-bold text-[11px] uppercase text-emerald-800 tabular-nums">
                                Report: {r.verificationStatus || 'PENDING'} • Evidence: {r.evidenceVerifiedStatus || 'NONE'}
                              </span>
                            </div>
                            <p className="text-stone-600 tabular-nums">
                              Valid Votes: <strong>{r.totalValidVotes}</strong> | Hon. Umar Yusuf: <strong>{r.danmajeVotes}</strong> | Opponent: <strong>{r.opponentVotes}</strong>
                            </p>
                            {(r.adminResponse || r.auditNotes) ? (
                              <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-emerald-950">
                                <strong className="block text-[10px] uppercase text-emerald-800">
                                  Admin Response {r.adminRespondedAt ? `(${r.adminRespondedAt})` : ''}:
                                </strong>
                                <p>{r.adminResponse || r.auditNotes}</p>
                              </div>
                            ) : (
                              <p className="text-stone-500 italic">Awaiting official confirmation from Central Collation Admin.</p>
                            )}
                          </div>
                        ))}

                        {/* Incident Log Admin Responses */}
                        {agentIncidents.map(inc => (
                          <div key={inc.id} className="bg-stone-50 p-4 rounded-2xl border border-stone-200 space-y-2">
                            <div className="flex flex-wrap justify-between items-center gap-2">
                              <span className="font-bold text-[#103C2E]">
                                Incident Log: {inc.category} ({inc.severity})
                              </span>
                              <span className="font-bold text-[11px] uppercase text-amber-800 tabular-nums">
                                {inc.status} • {inc.submittedAt}
                              </span>
                            </div>
                            <p className="text-stone-700">{inc.description}</p>
                            {inc.adminResponse ? (
                              <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-emerald-950">
                                <strong className="block text-[10px] uppercase text-emerald-800">
                                  Situation Room Admin Reply {inc.adminRespondedAt ? `(${inc.adminRespondedAt})` : ''}:
                                </strong>
                                <p>{inc.adminResponse}</p>
                              </div>
                            ) : (
                              <p className="text-stone-500 italic">Pending Situation Room Admin response.</p>
                            )}
                          </div>
                        ))}

                        {agentReports.length === 0 &&
                          agentIncidents.length === 0 &&
                          (!verifiedAgentLink.idCardStatus || verifiedAgentLink.idCardStatus === 'NOT_ENROLLED') && (
                            <p className="text-stone-500 text-center py-6 bg-stone-50 rounded-2xl border border-stone-200">
                              No activity recorded yet. Start by enrolling for your Digital Agent ID Card or submitting your polling unit vote tally.
                            </p>
                          )}
                      </div>
                    </div>
                  </div>
                )}

                {agentTab === 'profile' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 pb-4">
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                          ACCREDITED AGENT PROFILE
                        </span>
                        <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                          Official Credentials & Personal Dossier
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAgentTab('id_card')}
                        className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl font-bold text-[11px] uppercase cursor-pointer"
                      >
                        Update ID Enrollment Details
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-5 items-start">
                      {verifiedAgentLink.passportPhotoUrl ? (
                        <ProtectedImage
                          src={verifiedAgentLink.passportPhotoUrl}
                          alt="Passport"
                          viewerRole="agent"
                          className="w-28 h-32 rounded-2xl object-cover border-2 border-[#103C2E] shrink-0"
                        />
                      ) : (
                        <div className="w-28 h-32 rounded-2xl bg-stone-100 border border-stone-300 flex items-center justify-center text-stone-400 text-center p-2 shrink-0">
                          No Photo Uploaded Yet
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 w-full">
                        <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-0.5">
                          <span className="text-stone-400 font-bold uppercase text-[10px]">Full Name</span>
                          <strong className="text-sm font-bold text-[#103C2E] block">{verifiedAgentLink.fullName || verifiedAgentLink.agentName}</strong>
                        </div>
                        <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-0.5">
                          <span className="text-stone-400 font-bold uppercase text-[10px]">Gender</span>
                          <strong className="text-sm font-bold text-[#103C2E] block">{verifiedAgentLink.gender || 'Not specified (Set in ID Card)'}</strong>
                        </div>
                        <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-0.5">
                          <span className="text-stone-400 font-bold uppercase text-[10px]">Phone Number</span>
                          <strong className="text-sm font-mono font-bold text-stone-800 block tabular-nums">{verifiedAgentLink.phone}</strong>
                        </div>
                        <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-0.5">
                          <span className="text-stone-400 font-bold uppercase text-[10px]">Political Party & Role</span>
                          <strong className="text-sm font-bold text-[#103C2E] block">
                            {verifiedAgentLink.partyName || 'ADC'} • {verifiedAgentLink.designation || 'Polling Unit Agent'}
                          </strong>
                        </div>
                        <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-0.5">
                          <span className="text-stone-400 font-bold uppercase text-[10px]">Local Government & Ward</span>
                          <strong className="text-sm font-bold text-[#103C2E] block">
                            {verifiedAgentLink.localGovernment} • {verifiedAgentLink.ward || verifiedAgentLink.wardName}
                          </strong>
                        </div>
                        <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-0.5">
                          <span className="text-stone-400 font-bold uppercase text-[10px]">Assigned Polling Unit</span>
                          <strong className="text-sm font-bold text-[#103C2E] block">
                            {verifiedAgentLink.pollingUnitName} ({verifiedAgentLink.pollingUnitCode || '01/05/00/000'})
                          </strong>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {agentTab === 'pu_gps' && (
                  <AgentPollingUnitGpsView
                    agent={{
                      ...verifiedAgentLink,
                      status: verifiedAgentLink.status || 'ACTIVE',
                      isActive: verifiedAgentLink.isActive,
                    }}
                    assignedUnits={assignedGpsUnits}
                    onRefreshSession={() => syncPortalData(false)}
                  />
                )}
                {agentTab === 'assignment' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="border-b border-stone-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                        POLLING UNIT JURISDICTION
                      </span>
                      <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                        Official Polling Unit Assignment Details
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-emerald-50/70 p-6 rounded-2xl border border-emerald-200">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-emerald-800 block">Polling Unit Name</span>
                        <strong className="text-sm text-[#103C2E]">{verifiedAgentLink.pollingUnitName}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-emerald-800 block">INEC Delimitation Code</span>
                        <strong className="text-sm font-mono text-[#103C2E] tabular-nums">{verifiedAgentLink.pollingUnitCode || '01/05/00/000'}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-emerald-800 block">Constituency Ward</span>
                        <strong className="text-sm text-[#103C2E]">{verifiedAgentLink.ward || verifiedAgentLink.wardName}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-emerald-800 block">Local Government Area</span>
                        <strong className="text-sm text-[#103C2E]">{verifiedAgentLink.localGovernment}</strong>
                      </div>
                      <div className="sm:col-span-2 pt-2 border-t border-emerald-200">
                        <span className="text-[10px] font-bold uppercase text-emerald-800 block">Federal Constituency</span>
                        <strong className="text-sm text-[#103C2E]">Yabo / Shagari Federal Constituency, Sokoto State • Hon. Umar Yusuf Yabo</strong>
                      </div>
                    </div>
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setAgentTab('pu_gps')}
                        className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer shadow transition"
                      >
                        <NavigationIcon className="w-4 h-4 text-[#D4AF37]" />
                        <span>Capture & Submit Polling Unit GPS Coordinates</span>
                      </button>
                    </div>
                  </div>
                )}

                {agentTab === 'documents' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-4">
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                          SECURE DOCUMENT VAULT
                        </span>
                        <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                          Uploaded Form EC8A Photographs & Admin Review
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAgentTab('camera')}
                        className="bg-[#103C2E] text-white px-4 py-2 rounded-xl font-bold text-[11px] uppercase cursor-pointer"
                      >
                        Upload New EC8A Photo
                      </button>
                    </div>
                    {agentReports.filter(r => r.ec8aPhotoUrl).length === 0 ? (
                      <div className="text-stone-500 py-8 px-4 text-center bg-stone-50 rounded-2xl border border-stone-200">
                        No Form EC8A photographs uploaded yet. Open the <strong>EC8A Cam</strong> icon below to capture and submit your result sheet.
                      </div>
                    ) : (
                      agentReports.filter(r => r.ec8aPhotoUrl).map(r => (
                        <div key={r.id} className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-3">
                          <div className="flex flex-wrap justify-between items-center gap-2">
                            <div>
                              <strong className="text-sm text-[#103C2E]">Form EC8A Result Sheet Photograph</strong>
                              <span className="text-[10px] text-stone-500 block tabular-nums">Submitted: {r.submittedAt}</span>
                            </div>
                            <span className={`font-black text-xs uppercase ${
                              r.evidenceVerifiedStatus === 'APPROVED' ? 'text-emerald-700' :
                              r.evidenceVerifiedStatus === 'REJECTED' ? 'text-rose-700' : 'text-amber-700'
                            }`}>
                              {r.evidenceVerifiedStatus || 'PENDING_REVIEW'}
                            </span>
                          </div>
                          {r.ec8aPhotoUrl && (
                            <div className="w-full h-52 bg-stone-900 rounded-xl overflow-hidden">
                              <ProtectedImage src={r.ec8aPhotoUrl} alt="EC8A" viewerRole="agent" className="w-full h-full object-contain" />
                            </div>
                          )}
                          {(r.auditNotes || r.adminResponse) && (
                            <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-emerald-950">
                              <strong className="block text-[10px] uppercase text-emerald-800">Admin Reviewer Response:</strong>
                              <p>{r.auditNotes || r.adminResponse}</p>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {agentTab === 'incident' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="border-b border-stone-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                        SITUATION ROOM ESCALATION
                      </span>
                      <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                        Incident & Irregularity Reporting Desk
                      </h3>
                      <p className="text-stone-600 mt-1">
                        Report security concerns, BVAS delays, ballot discrepancies, or urgent requests directly to the Admin Situation Room and track replies below.
                      </p>
                    </div>

                    {incidentSubmittedMsg && (
                      <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 p-3.5 rounded-xl font-bold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{incidentSubmittedMsg}</span>
                      </div>
                    )}

                    <form onSubmit={handleSubmitIncident} className="space-y-4 bg-stone-50 p-5 rounded-2xl border border-stone-200">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="font-bold text-[#103C2E] uppercase block">Incident Category</label>
                          <select
                            value={incidentCategory}
                            onChange={(e) => setIncidentCategory(e.target.value)}
                            className="w-full px-3 py-2.5 bg-white border border-stone-200 rounded-xl font-semibold text-[#103C2E]"
                          >
                            <option value="Accreditation / BVAS">Accreditation / BVAS Issue</option>
                            <option value="Voting Materials Delay">Voting Materials / EC8A Delay</option>
                            <option value="Security / Disruption">Security / Disruption Alert</option>
                            <option value="Collation Discrepancy">Collation / Tally Discrepancy</option>
                            <option value="Logistics Support">Agent Logistics / Urgent Support</option>
                            <option value="Other">Other Field Observation</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[#103C2E] uppercase block">Urgency / Severity</label>
                          <select
                            value={incidentSeverity}
                            onChange={(e) => setIncidentSeverity(e.target.value as 'Low' | 'Medium' | 'High' | 'Critical')}
                            className="w-full px-3 py-2.5 bg-white border border-stone-200 rounded-xl font-semibold text-[#103C2E]"
                          >
                            <option value="Low">Low — Routine Observation</option>
                            <option value="Medium">Medium — Needs Attention</option>
                            <option value="High">High — Urgent Escalation</option>
                            <option value="Critical">Critical — Immediate Intervention</option>
                          </select>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-[#103C2E] uppercase block">Incident Description *</label>
                        <textarea
                          rows={4}
                          required
                          value={incidentDescription}
                          onChange={(e) => setIncidentDescription(e.target.value)}
                          placeholder="Describe clearly what occurred at your polling unit, time observed, and any assistance required..."
                          className="w-full p-3.5 bg-white border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E]"
                        />
                        <label className="flex items-start gap-2.5 pt-2 cursor-pointer text-[11px] text-stone-700">
                          <input
                            type="checkbox"
                            checked={incidentAnonymous}
                            onChange={(e) => setIncidentAnonymous(e.target.checked)}
                            className="mt-0.5 rounded border-stone-300 text-[#103C2E] focus:ring-[#103C2E]"
                          />
                          <span>
                            <strong className="text-[#103C2E]">Submit anonymously (protect my identity):</strong>{' '}
                            Your report description is encrypted with AES-256-GCM at rest, and your name and IP address are withheld from the incident display and audit log.
                          </span>
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={submittingIncident}
                        className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-5 py-3 rounded-xl font-bold uppercase cursor-pointer shadow flex items-center gap-2"
                      >
                        <Send className="w-4 h-4 text-[#D4AF37]" />
                        <span>{submittingIncident ? 'Transmitting...' : 'Transmit Incident Log to Situation Room'}</span>
                      </button>
                    </form>

                    {/* Logged Incidents & Admin Replies */}
                    <div className="space-y-3 pt-2">
                      <h4 className="font-bold text-[#103C2E] uppercase text-xs">My Submitted Incident Logs & Admin Replies ({agentIncidents.length})</h4>
                      {agentIncidents.length === 0 ? (
                        <p className="text-stone-500 italic">No incident logs submitted from this polling unit yet.</p>
                      ) : (
                        agentIncidents.map(inc => (
                          <div key={inc.id} className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-2">
                            <div className="flex flex-wrap justify-between items-center gap-2">
                              <strong className="text-[#103C2E]">{inc.category} • {inc.severity}</strong>
                              <span className="font-bold text-[11px] uppercase text-amber-800 tabular-nums">{inc.status} • {inc.submittedAt}</span>
                            </div>
                            <p className="text-stone-700">{inc.description}</p>
                            {inc.adminResponse ? (
                              <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-emerald-950">
                                <strong className="block text-[10px] uppercase text-emerald-800">
                                  Admin Response ({inc.adminRespondedAt}):
                                </strong>
                                <p>{inc.adminResponse}</p>
                              </div>
                            ) : (
                              <span className="text-stone-500 italic block">Awaiting Situation Room reply...</span>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {agentTab === 'history' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="border-b border-stone-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                        AUDIT TRAIL
                      </span>
                      <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                        My Transmission Submission History & Admin Feedback
                      </h3>
                    </div>
                    {agentReports.length === 0 ? (
                      <div className="text-stone-500 py-8 px-4 text-center bg-stone-50 rounded-2xl border border-stone-200">
                        No submissions recorded yet.
                      </div>
                    ) : (
                      agentReports.map(r => (
                        <div key={r.id} className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-2.5">
                          <div className="flex flex-wrap justify-between items-center gap-2">
                            <span className="font-bold text-[#103C2E] text-sm">Polling Unit Result Transmission</span>
                            <span className="text-stone-500 font-mono tabular-nums">{r.submittedAt}</span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono bg-white p-3 rounded-xl border border-stone-200 text-[11px] tabular-nums">
                            <div>Registered: {r.totalRegisteredVoters}</div>
                            <div>Accredited: {r.totalAccreditedVoters}</div>
                            <div>Valid: {r.totalValidVotes}</div>
                            <div>Danmaje: <strong className="text-emerald-700">{r.danmajeVotes}</strong></div>
                          </div>
                          {r.inquiryDetails && (
                            <div className="bg-amber-50 p-2.5 rounded-xl border border-amber-200 text-amber-950">
                              <strong>My Inquiry:</strong> {r.inquiryDetails}
                            </div>
                          )}
                          {(r.adminResponse || r.auditNotes) ? (
                            <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-emerald-950">
                              <strong className="block text-[10px] uppercase text-emerald-800">
                                Admin Verification ({r.verificationStatus || r.evidenceVerifiedStatus || 'REVIEWED'}):
                              </strong>
                              <p>{r.adminResponse || r.auditNotes}</p>
                            </div>
                          ) : (
                            <div className="text-amber-700 text-[11px] font-medium">Status: Awaiting Chief Reviewer Verification</div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {agentTab === 'verification' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="border-b border-stone-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                        SECURITY & ACCREDITATION CLEARANCE
                      </span>
                      <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                        Agent Verification & ID Card Approval Status
                      </h3>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-5 bg-emerald-50 rounded-2xl border border-emerald-200 text-emerald-950 space-y-1.5">
                        <div className="flex items-center gap-2 font-bold text-sm">
                          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                          <span>Polling Unit Portal Accreditation: Active</span>
                        </div>
                        <p className="text-emerald-800 leading-relaxed">
                          Assigned to {verifiedAgentLink.pollingUnitName} ({verifiedAgentLink.pollingUnitCode}) under Hon. Umar Yusuf Yabo.
                        </p>
                      </div>

                      <div
                        className={`p-5 rounded-2xl border space-y-1.5 ${
                          verifiedAgentLink.idCardStatus === 'APPROVED'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                            : verifiedAgentLink.idCardStatus === 'REJECTED'
                            ? 'bg-rose-50 border-rose-200 text-rose-950'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <div className="flex items-center gap-2 font-bold text-sm">
                          {verifiedAgentLink.idCardStatus === 'APPROVED' ? (
                            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                          ) : verifiedAgentLink.idCardStatus === 'REJECTED' ? (
                            <XCircle className="w-5 h-5 text-rose-700 shrink-0" />
                          ) : (
                            <Clock className="w-5 h-5 text-amber-700 shrink-0" />
                          )}
                          <span>
                            ID Card Approval:{' '}
                            {verifiedAgentLink.idCardStatus
                              ? verifiedAgentLink.idCardStatus.replace('_', ' ')
                              : 'NOT ENROLLED'}
                          </span>
                        </div>
                        <p className="leading-relaxed">
                          {verifiedAgentLink.idCardAdminNotes ||
                            'Submit your Full Name, Gender, Phone Number, and Passport Photo on the ID Card page for Admin approval.'}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {agentTab === 'notifications' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-4">
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                          BROADCAST ALERTS & ADMIN REPLIES
                        </span>
                        <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                          Central Campaign Messages & Admin Responses
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => syncPortalData(true)}
                        className="bg-stone-100 hover:bg-stone-200 text-[#103C2E] px-3.5 py-2 rounded-xl font-bold text-[11px] uppercase flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Refresh Messages</span>
                      </button>
                    </div>

                    <div className="space-y-3">
                      {serverNotifications.map(notif => (
                        <div
                          key={notif.id}
                          className={`p-4 rounded-2xl border space-y-1.5 ${
                            notif.isRead ? 'bg-stone-50 border-stone-200' : 'bg-emerald-50 border-emerald-300'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong className="text-[#103C2E]">{notif.title}</strong>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-bold uppercase text-stone-500">{notif.category}</span>
                              {!notif.isRead && (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkNotificationRead(notif.id)}
                                  className="bg-[#103C2E] text-white px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase cursor-pointer"
                                >
                                  Mark Read
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-stone-700">{notif.message}</p>
                          <span className="text-[10px] text-stone-500 block tabular-nums">{notif.createdAt}</span>
                        </div>
                      ))}

                      <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-200 space-y-1">
                        <strong className="text-[#103C2E] block">Central Campaign Broadcast</strong>
                        <p className="text-stone-700">
                          All polling unit agents are directed to enroll for their Digital ID Card and ensure Form EC8A photographs are captured clearly before transmitting.
                        </p>
                        <span className="text-[10px] text-stone-500 block pt-1">Headquarters • Official Standing Order</span>
                      </div>

                      {verifiedAgentLink.idCardAdminNotes && (
                        <div
                          className={`p-4 rounded-2xl border space-y-1 ${
                            verifiedAgentLink.idCardStatus === 'REJECTED'
                              ? 'bg-rose-50 border-rose-200 text-rose-950'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                          }`}
                        >
                          <strong className="block">
                            Admin Decision on Digital ID Card ({verifiedAgentLink.idCardStatus?.replace('_', ' ')})
                          </strong>
                          <p>{verifiedAgentLink.idCardAdminNotes}</p>
                          {verifiedAgentLink.idCardReviewedAt && (
                            <span className="text-[10px] opacity-75 block tabular-nums">Reviewed: {verifiedAgentLink.idCardReviewedAt}</span>
                          )}
                        </div>
                      )}

                      {agentReports.filter(r => r.adminResponse || r.auditNotes).map(r => (
                        <div key={r.id} className="p-4 bg-amber-50 rounded-2xl border border-amber-200 space-y-1">
                          <strong className="text-amber-950 block">Admin Feedback on {r.pollingUnitName}</strong>
                          <p className="text-stone-800">{r.adminResponse || r.auditNotes}</p>
                          <span className="text-[10px] text-stone-500 block pt-1 tabular-nums">
                            Status: {r.verificationStatus || r.evidenceVerifiedStatus || 'REVIEWED'}
                            {r.adminRespondedAt ? ` • ${r.adminRespondedAt}` : ''}
                          </span>
                        </div>
                      ))}

                      {agentIncidents.filter(i => i.adminResponse).map(inc => (
                        <div key={inc.id} className="p-4 bg-emerald-50 rounded-2xl border border-emerald-200 space-y-1">
                          <strong className="text-[#103C2E] block">Situation Room Reply ({inc.category})</strong>
                          <p className="text-stone-800">{inc.adminResponse}</p>
                          <span className="text-[10px] text-stone-500 block pt-1 tabular-nums">
                            Status: {inc.status} • {inc.adminRespondedAt}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {agentTab === 'support' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="border-b border-stone-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                        HELP DESK
                      </span>
                      <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                        Help & Situation Room Support Desk
                      </h3>
                    </div>
                    <p className="text-stone-600">Need technical assistance, ID card approval help, or guidance during voting? Use the direct Situation Room Incident Desk to reach the Constituency Administration team.</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[#103C2E]">
                      <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-1">
                        <span className="text-[10px] text-stone-500 uppercase font-bold block">Direct Escalation</span>
                        <span className="font-bold block">Situation Room Incident Desk</span>
                        <span className="text-[11px] text-stone-600 block">Tracked replies directly inside your Alerts tab</span>
                      </div>
                      <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-1">
                        <span className="text-[10px] text-stone-500 uppercase font-bold block">Account &amp; Password Help</span>
                        <span className="font-bold block">Self-Service Password Recovery</span>
                        <span className="text-[11px] text-stone-600 block">Use Forgot Password on the Agent Login page anytime</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAgentTab('incident')}
                      className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold uppercase cursor-pointer"
                    >
                      Send Direct Message via Incident Desk
                    </button>
                  </div>
                )}

                {agentTab === 'security' && (
                  <div className="bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 space-y-4 text-xs shadow-sm">
                    <div className="border-b border-stone-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                        ACCOUNT PROTECTION
                      </span>
                      <h3 className="font-['Manrope'] font-extrabold text-xl text-[#103C2E] uppercase mt-1">
                        Account Security &amp; Session
                      </h3>
                    </div>
                    <p className="text-stone-600 leading-relaxed">
                      Signed in as{' '}
                      <strong className="text-[#103C2E]">
                        {verifiedAgentLink.username ? `@${verifiedAgentLink.username}` : verifiedAgentLink.email || verifiedAgentLink.agentName}
                      </strong>
                      {verifiedAgentLink.email ? ` (${verifiedAgentLink.email})` : ''}. Your password is managed securely by authentication services and is never visible to administrators. Never share your password with anyone.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleAgentSignOut()}
                      className="bg-rose-700 hover:bg-rose-800 text-white px-5 py-2.5 rounded-xl font-bold uppercase flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out &amp; Lock Agent Portal</span>
                    </button>
                  </div>
                )}

                {agentTab === 'report' && (
                  (verifiedAgentLink.status === 'REVOKED' ||
                    verifiedAgentLink.status === 'SUSPENDED' ||
                    verifiedAgentLink.status === 'REJECTED' ||
                    verifiedAgentLink.status === 'DEACTIVATED' ||
                    verifiedAgentLink.status === 'ARCHIVED' ||
                    verifiedAgentLink.isActive === false) ? (
                    <div className="bg-rose-50 border border-rose-200 text-rose-900 p-6 rounded-2xl space-y-2 text-xs">
                      <strong className="text-sm uppercase block">Account {verifiedAgentLink.status || 'DEACTIVATED'}</strong>
                      <p>Your account is currently {(verifiedAgentLink.status || 'DEACTIVATED').toLowerCase()} by the Administrator. Result submissions are paused until reactivation, while your registration profile and identity remain preserved.</p>
                    </div>
                  ) : (!verifiedAgentLink.pollingUnitName ||
                    verifiedAgentLink.pollingUnitName === 'Unassigned — Awaiting Assignment') ? (
                    <div className="bg-amber-50 border border-amber-300 text-amber-950 p-6 rounded-2xl space-y-2 text-xs">
                      <strong className="text-sm uppercase block">No Polling Unit Currently Assigned</strong>
                      <p>Your polling unit assignment was removed, but your agent identity, credentials, and submission history remain intact. Please contact Central Command to be assigned a polling unit before submitting election results.</p>
                    </div>
                  ) : (
                  <form onSubmit={handleSubmitReport} className="space-y-6">

                    {error && (
                      <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3.5 rounded-xl text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{error}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[#103C2E]">Total Registered Voters (PU) *</label>
                        <input
                          type="number"
                          required
                          min="1"
                          placeholder="e.g. 750"
                          value={formData.totalRegisteredVoters}
                          onChange={(e) => setFormData({ ...formData, totalRegisteredVoters: e.target.value })}
                          className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[#103C2E]">Total Accredited Voters *</label>
                        <input
                          type="number"
                          required
                          min="0"
                          placeholder="e.g. 420"
                          value={formData.totalAccreditedVoters}
                          onChange={(e) => setFormData({ ...formData, totalAccreditedVoters: e.target.value })}
                          className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[#103C2E]">Total Valid Votes Cast *</label>
                        <input
                          type="number"
                          required
                          min="0"
                          placeholder="e.g. 405"
                          value={formData.totalValidVotes}
                          onChange={(e) => setFormData({ ...formData, totalValidVotes: e.target.value })}
                          className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[#103C2E]">Rejected / Void Ballots *</label>
                        <input
                          type="number"
                          required
                          min="0"
                          placeholder="e.g. 15"
                          value={formData.rejectedVotes}
                          onChange={(e) => setFormData({ ...formData, rejectedVotes: e.target.value })}
                          className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                        />
                      </div>
                    </div>

                    <div className="bg-[#FAF9F5] p-5 rounded-2xl border-2 border-[#C6A15B]/40 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <h4 className="font-['Manrope'] font-bold text-sm text-[#103C2E] uppercase tracking-wider flex items-center gap-2">
                          <Award className="w-4 h-4 text-[#C6A15B]" />
                          <span>Certified Candidate Vote Scores</span>
                        </h4>
                        <span className="text-[10px] text-stone-500 font-semibold uppercase bg-stone-100 px-2 py-0.5 rounded">
                          Manual Party Customization Active
                        </span>
                      </div>

                      {/* Hon. Umar Yusuf (Danmajen Yabo) Party & Score */}
                      <div className="bg-emerald-50/70 p-3.5 rounded-xl border border-emerald-300 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="text-xs font-bold text-[#103C2E]">
                            Hon. Umar Yusuf (Danmajen Yabo) Score *
                          </label>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-stone-500 font-bold uppercase">Candidate Party:</span>
                            <input
                              type="text"
                              required
                              value={formData.danmajeParty}
                              onChange={(e) => setFormData({ ...formData, danmajeParty: e.target.value.toUpperCase() })}
                              placeholder="ADC"
                              className="w-20 px-2.5 py-1 bg-white border border-emerald-400 rounded-lg text-xs font-black text-center text-emerald-800 uppercase focus:outline-none"
                              title="Agent can write party name manually"
                            />
                          </div>
                        </div>
                        <input
                          type="number"
                          required
                          min="0"
                          placeholder="Enter votes (e.g. 280)"
                          value={formData.danmajeVotes}
                          onChange={(e) => setFormData({ ...formData, danmajeVotes: e.target.value })}
                          className="w-full px-4 py-3 bg-white border-2 border-emerald-500 rounded-xl text-base font-black text-[#103C2E] focus:outline-none"
                        />
                      </div>

                      {/* Main Opponent Party & Score */}
                      <div className="bg-rose-50/70 p-3.5 rounded-xl border border-rose-300 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="text-xs font-bold text-rose-900">
                            Main Opponent Candidate Score *
                          </label>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-stone-500 font-bold uppercase">Opponent Party:</span>
                            <input
                              type="text"
                              required
                              value={formData.opponentParty}
                              onChange={(e) => setFormData({ ...formData, opponentParty: e.target.value.toUpperCase() })}
                              placeholder="APC"
                              className="w-20 px-2.5 py-1 bg-white border border-rose-300 rounded-lg text-xs font-black text-center text-rose-800 uppercase focus:outline-none"
                              title="Agent can write opponent party name manually"
                            />
                          </div>
                        </div>
                        <input
                          type="number"
                          required
                          min="0"
                          placeholder="Enter opponent votes (e.g. 110)"
                          value={formData.opponentVotes}
                          onChange={(e) => setFormData({ ...formData, opponentVotes: e.target.value })}
                          className="w-full px-4 py-3 bg-white border-2 border-rose-400 rounded-xl text-base font-black text-rose-800 focus:outline-none"
                        />
                      </div>

                      {/* Other Parties */}
                      <div className="bg-stone-50 p-3.5 rounded-xl border border-stone-200 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="text-xs font-bold text-stone-700">
                            Other Registered Parties Combined Score
                          </label>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-stone-500 font-bold uppercase">Parties:</span>
                            <input
                              type="text"
                              value={formData.otherPartyName}
                              onChange={(e) => setFormData({ ...formData, otherPartyName: e.target.value })}
                              placeholder="Other Parties (LP, NNPP, APGA)"
                              className="w-48 px-2.5 py-1 bg-white border border-stone-300 rounded-lg text-xs font-medium text-stone-700 focus:outline-none"
                            />
                          </div>
                        </div>
                        <input
                          type="number"
                          min="0"
                          placeholder="e.g. 15"
                          value={formData.otherPartyVotes}
                          onChange={(e) => setFormData({ ...formData, otherPartyVotes: e.target.value })}
                          className="w-full px-4 py-2.5 bg-white border border-stone-300 rounded-xl text-xs font-bold text-stone-800 focus:outline-none"
                        />
                      </div>

                      {/* Real-time calculated difference preview */}
                      <div className="bg-[#103C2E] text-white p-3.5 rounded-xl text-xs flex justify-between items-center font-bold">
                        <span>Calculated Net Margin (Lead):</span>
                        <span className="text-[#D4AF37] text-sm font-black">
                          {(!isNaN(parseInt(formData.danmajeVotes)) && !isNaN(parseInt(formData.opponentVotes)))
                            ? `${(parseInt(formData.danmajeVotes) - parseInt(formData.opponentVotes)) >= 0 ? '+' : ''}${parseInt(formData.danmajeVotes) - parseInt(formData.opponentVotes)} Votes (${formData.danmajeParty || 'ADC'} vs ${formData.opponentParty || 'APC'})`
                            : 'Enter candidate votes above'}
                        </span>
                      </div>

                      {/* LIVE AGENT ANALYTICS BAR CHART & PIE/DONUT CHART BREAKDOWN */}
                      <AgentAnalyticsView
                        danmajeVotes={parseInt(formData.danmajeVotes || '0', 10)}
                        opponentVotes={parseInt(formData.opponentVotes || '0', 10)}
                        otherVotes={parseInt(formData.otherPartyVotes || '0', 10)}
                        danmajeParty={formData.danmajeParty}
                        opponentParty={formData.opponentParty}
                        registered={parseInt(formData.totalRegisteredVoters || '0', 10)}
                        accredited={parseInt(formData.totalAccreditedVoters || '0', 10)}
                        valid={parseInt(formData.totalValidVotes || '0', 10)}
                        rejected={parseInt(formData.rejectedVotes || '0', 10)}
                      />
                    </div>

                    {/* Collation Inquiries & Incident Notes */}
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[#103C2E] flex items-center justify-between">
                          <span>Incident & Irregularity Log (Optional)</span>
                          <span className="text-[10px] text-stone-400">Security / Ballot reconciliation</span>
                        </label>
                        <textarea
                          rows={2}
                          placeholder="Record voter turnout issues, security conditions, ballot paper reconciliation, or INEC signing status..."
                          value={formData.notes}
                          onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                          className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E] resize-none"
                        ></textarea>
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold text-[#103C2E] flex items-center justify-between">
                          <span>Agent Inquiry / Question for Central Collation Desk (Optional)</span>
                          <span className="text-[10px] text-stone-400">Direct message to Situation Room</span>
                        </label>
                        <textarea
                          rows={2}
                          placeholder="Submit any procedural inquiry, question on collation guidelines, or urgent request to the central collation headquarters..."
                          value={formData.inquiryDetails}
                          onChange={(e) => setFormData({ ...formData, inquiryDetails: e.target.value })}
                          className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:outline-none focus:border-[#103C2E] resize-none"
                        ></textarea>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submittingReport}
                      className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-4 rounded-xl font-extrabold text-xs sm:text-sm shadow-xl transition flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider"
                    >
                      <span>{submittingReport ? 'TRANSMITTING TO COMMAND DATABASE...' : 'TRANSMIT OFFICIAL POLLING UNIT RESULT'}</span>
                      <Send className="w-4 h-4 text-[#C6A15B]" />
                    </button>
                  </form>
                  )
                )}
              </>
            </div>
          )}
        </div>
      </div>

      {/* Fixed Bottom Horizontal Icon Navigation Bar (13 Agent Pages) */}
      {verifiedAgentLink && !submittedSuccess && (
        <nav
          aria-label="Agent Portal Navigation"
          className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-stone-200 shadow-[0_-6px_24px_rgba(16,60,46,0.08)] print:hidden"
        >
          <div className="max-w-5xl mx-auto px-2 py-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {[
              { id: 'dashboard', label: 'Home', Icon: Home },
              { id: 'pu_gps', label: 'PU GPS', Icon: NavigationIcon },
              { id: 'id_card', label: 'ID Card', Icon: CreditCard, dot: verifiedAgentLink.idCardStatus },
              { id: 'report', label: 'Report', Icon: Send },
              { id: 'camera', label: 'EC8A Cam', Icon: Camera },
              { id: 'assignment', label: 'PU Unit', Icon: MapPin },
              { id: 'profile', label: 'Profile', Icon: UserCheck },
              { id: 'documents', label: 'Docs', Icon: FolderCheck },
              { id: 'incident', label: 'Incident', Icon: AlertTriangle },
              { id: 'history', label: 'History', Icon: History },
              { id: 'verification', label: 'Verify', Icon: ShieldCheck },
              { id: 'notifications', label: 'Alerts', Icon: Bell, badge: adminResponsesCount },
              { id: 'support', label: 'Support', Icon: LifeBuoy },
              { id: 'security', label: 'Security', Icon: Lock }
            ].map(item => {
              const isActive = agentTab === item.id;
              const NavIconComponent = item.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setAgentTab(item.id);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`relative shrink-0 min-w-[68px] min-h-[52px] px-2 py-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                    isActive
                      ? 'bg-[#103C2E] text-white shadow-sm'
                      : 'text-stone-600 hover:bg-stone-100 hover:text-[#103C2E]'
                  }`}
                >
                  <NavIconComponent className={`w-4 h-4 ${isActive ? 'text-[#D4AF37]' : ''}`} />
                  <span className="text-[10px] font-bold tracking-tight whitespace-nowrap">{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute top-1 right-2 bg-rose-600 text-white text-[9px] font-black px-1 rounded-full leading-tight tabular-nums">
                      {item.badge}
                    </span>
                  )}
                  {item.dot && item.dot !== 'NOT_ENROLLED' && (
                    <span
                      className={`absolute top-1.5 right-2.5 w-2 h-2 rounded-full ${
                        item.dot === 'APPROVED'
                          ? 'bg-emerald-500'
                          : item.dot === 'REJECTED'
                          ? 'bg-rose-500'
                          : 'bg-amber-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
};
