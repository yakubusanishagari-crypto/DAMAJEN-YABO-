import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Key,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MonitorSmartphone,
  RefreshCw,
  Send,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Unlock,
  UserX
} from 'lucide-react';
import {
  adminFetch,
  evaluatePasswordStrength,
  setInMemoryAuthToken
} from '../utils/adminAuth';
import {
  EmailNotificationConfigResponse,
  EmailNotificationToggles,
  SecurityOverviewPayload,
  TotpSetupResponse,
  TotpStatusResponse,
  VerifySmtpResult,
  addSecurityBlockedIp,
  cancelPendingTotpSetup,
  confirmTotpSetup,
  disableTotp,
  fetchNotificationConfig,
  fetchSecurityOverview,
  fetchTotpStatus,
  recoveryResetTotp,
  removeSecurityBlockedIp,
  revokeSecuritySession,
  saveNotificationConfig,
  sendTestNotification,
  startTotpSetup,
  toggleSecurityLockdown,
  verifySmtpConnectionApi
} from '../utils/apiSync';
import { DatabaseManagementCenter } from './admin/DatabaseManagementCenter';
import { ElectionIntegrityPanel } from './admin/ElectionIntegrityPanel';

interface Props {
  currentAdminEmail: string;
  currentAdminRole?: string;
  onRefreshGlobalSecurity?: () => Promise<void>;
  onDatabaseRestored?: () => Promise<void> | void;
}

export const CybersecurityTab: React.FC<Props> = ({
  currentAdminEmail,
  currentAdminRole,
  onRefreshGlobalSecurity,
  onDatabaseRestored
}) => {
  const [overview, setOverview] = useState<SecurityOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Firewall form
  const [newIpToBlock, setNewIpToBlock] = useState('');
  const [newIpReason, setNewIpReason] = useState('');
  const [blockingIp, setBlockingIp] = useState(false);
  const [unblockingIp, setUnblockingIp] = useState<string | null>(null);
  const [lockdownUpdating, setLockdownUpdating] = useState(false);
  const [revokingHandle, setRevokingHandle] = useState<string | null>(null);

  // Password Rotation & Recovery Codes
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [regeneratingCodes, setRegeneratingCodes] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Audit log filter
  const [logFilter, setLogFilter] = useState<'ALL' | 'BLOCKED' | 'WARNING' | 'SUCCESS'>('ALL');
  const [logSearch, setLogSearch] = useState('');

  // TOTP Two-Factor Authentication state (Chief Admin only)
  const [totpStatus, setTotpStatus] = useState<TotpStatusResponse | null>(null);
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [totpDisableCode, setTotpDisableCode] = useState('');
  const [totpRecoveryPassword, setTotpRecoveryPassword] = useState('');
  const [showTotpRecoveryReset, setShowTotpRecoveryReset] = useState(false);
  const [totpBusy, setTotpBusy] = useState(false);
  const [copiedTotpKey, setCopiedTotpKey] = useState(false);
  const [totpFeedback, setTotpFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Email-Only Notification state (Chief Admin only)
  const [notifConfig, setNotifConfig] = useState<EmailNotificationConfigResponse | null>(null);
  const [notifRecipientsText, setNotifRecipientsText] = useState('');
  const [notifToggles, setNotifToggles] = useState<EmailNotificationToggles>({
    emailEnabled: true,
    notifyOnAgentEvents: true,
    notifyOnElectionReports: true,
    notifyOnContactForms: true,
    notifyOnApplicationsAndPetitions: true,
    notifyOnTownHall: true,
    notifyOnSecurityAlerts: true,
  });
  const [notifTestEmail, setNotifTestEmail] = useState('');
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifTesting, setNotifTesting] = useState(false);
  const [notifVerifying, setNotifVerifying] = useState(false);
  const [notifRefreshing, setNotifRefreshing] = useState(false);
  const [smtpVerifyResult, setSmtpVerifyResult] = useState<VerifySmtpResult | null>(null);
  const [notifFeedback, setNotifFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadOverview = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const [data, totp, notif] = await Promise.all([
        fetchSecurityOverview(),
        fetchTotpStatus().catch(() => null),
        fetchNotificationConfig().catch(() => null),
      ]);
      setOverview(data);
      if (totp) setTotpStatus(totp);
      if (notif) {
        setNotifConfig(notif);
        setNotifRecipientsText((notif.recipientEmails || []).join(', '));
        setNotifToggles(notif.toggles);
      }
      setActionError(null);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to load live server security telemetry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const handleStartTotpSetup = async () => {
    setTotpBusy(true);
    setTotpFeedback(null);
    try {
      const setup = await startTotpSetup();
      setTotpSetup(setup);
      setTotpCodeInput('');
      setTotpFeedback({
        type: 'ok',
        text: setup.replacedPendingSetup
          ? 'Replaced the previous incomplete setup with a fresh QR code and manual key. Scan it in Google Authenticator and enter the 6-digit code to activate 2FA.'
          : 'Scan the QR code (or add the manual key) in Google Authenticator, then enter the 6-digit code to activate 2FA.'
      });
      const refreshed = await fetchTotpStatus().catch(() => null);
      if (refreshed) setTotpStatus(refreshed);
    } catch (err: any) {
      setTotpFeedback({ type: 'err', text: err?.message || 'Unable to initiate two-factor setup.' });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleCancelTotpSetup = async () => {
    setTotpBusy(true);
    try {
      await cancelPendingTotpSetup().catch(() => undefined);
      setTotpSetup(null);
      setTotpCodeInput('');
      const refreshed = await fetchTotpStatus().catch(() => null);
      if (refreshed) setTotpStatus(refreshed);
    } finally {
      setTotpBusy(false);
    }
  };

  const handleConfirmTotpSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    setTotpFeedback(null);
    try {
      const res = await confirmTotpSetup(totpCodeInput.replace(/\D/g, ''));
      setTotpSetup(null);
      setTotpCodeInput('');
      setShowTotpRecoveryReset(false);
      if (Array.isArray(res.recoveryCodes) && res.recoveryCodes.length > 0) {
        setRecoveryCodes(res.recoveryCodes);
      }
      setTotpStatus(prev =>
        prev
          ? { ...prev, enabled: true, pendingSetup: false, enabledAt: res.enabledAt || new Date().toISOString() }
          : { enabled: true, pendingSetup: false, enabledAt: res.enabledAt || new Date().toISOString(), role: 'Chief Administrator', email: currentAdminEmail }
      );
      setTotpFeedback({
        type: 'ok',
        text:
          Array.isArray(res.recoveryCodes) && res.recoveryCodes.length > 0
            ? 'Two-factor authentication is active! Fresh single-use recovery codes were generated above—save them safely.'
            : 'Two-factor authentication is now enabled for future sign-ins.'
      });
      await loadOverview(false);
    } catch (err: any) {
      const code = err?.code as string | undefined;
      if (code === 'PENDING_SETUP_CLEARED' || code === 'NO_PENDING_SETUP') {
        setTotpSetup(null);
        setTotpCodeInput('');
        await loadOverview(false);
      }
      setTotpFeedback({ type: 'err', text: err?.message || 'Invalid authenticator code.' });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    setTotpFeedback(null);
    try {
      await disableTotp(totpDisableCode.replace(/\D/g, ''));
      setTotpDisableCode('');
      setTotpStatus(prev => (prev ? { ...prev, enabled: false, pendingSetup: false, enabledAt: null } : null));
      setTotpFeedback({ type: 'ok', text: 'Two-factor authentication has been disabled.' });
      await loadOverview(false);
    } catch (err: any) {
      setTotpFeedback({ type: 'err', text: err?.message || 'Failed to disable two-factor authentication.' });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleRecoveryResetTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpRecoveryPassword.trim()) {
      setTotpFeedback({ type: 'err', text: 'Enter your current administrator password to authorize this reset.' });
      return;
    }
    setTotpBusy(true);
    setTotpFeedback(null);
    try {
      await recoveryResetTotp({ currentPassword: totpRecoveryPassword });
      setTotpRecoveryPassword('');
      setShowTotpRecoveryReset(false);
      setTotpFeedback({
        type: 'ok',
        text: 'Old authenticator enrollment cleared. Click "Set Up Authenticator App" to enroll Google Authenticator with your stable server key.'
      });
      await loadOverview(false);
    } catch (err: any) {
      setTotpFeedback({ type: 'err', text: err?.message || 'Authorized reset failed.' });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleSaveNotifications = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotifSaving(true);
    setNotifFeedback(null);
    try {
      const updated = await saveNotificationConfig({
        recipientEmails: notifRecipientsText,
        toggles: notifToggles,
      });
      setNotifConfig(updated);
      setNotifRecipientsText((updated.recipientEmails || []).join(', '));
      setNotifToggles(updated.toggles);
      setNotifFeedback({ type: 'ok', text: 'Email notification recipients and event preferences saved.' });
    } catch (err: any) {
      setNotifFeedback({ type: 'err', text: err?.message || 'Unable to save email notification settings.' });
    } finally {
      setNotifSaving(false);
    }
  };

  const handleVerifySmtp = async () => {
    setNotifVerifying(true);
    setSmtpVerifyResult(null);
    setNotifFeedback(null);
    try {
      const res = await verifySmtpConnectionApi();
      setSmtpVerifyResult(res);
      if (res.ok) {
        setNotifFeedback({ type: 'ok', text: res.message });
      } else {
        setNotifFeedback({ type: 'err', text: res.message });
      }
      const refreshed = await fetchNotificationConfig().catch(() => null);
      if (refreshed) {
        setNotifConfig(refreshed);
      }
    } catch (err: any) {
      setNotifFeedback({ type: 'err', text: err?.message || 'Failed to verify SMTP server connection.' });
    } finally {
      setNotifVerifying(false);
    }
  };

  const handleRefreshDiagnostics = async () => {
    setNotifRefreshing(true);
    try {
      const refreshed = await fetchNotificationConfig();
      setNotifConfig(refreshed);
      setNotifRecipientsText((refreshed.recipientEmails || []).join(', '));
      setNotifToggles(refreshed.toggles);
    } catch (err: any) {
      setNotifFeedback({ type: 'err', text: err?.message || 'Unable to refresh server diagnostics.' });
    } finally {
      setNotifRefreshing(false);
    }
  };

  const handleSendTestNotification = async () => {
    setNotifTesting(true);
    setNotifFeedback(null);
    try {
      const res = await sendTestNotification(notifTestEmail.trim() || undefined);
      setNotifConfig(res.config);
      const result = res.results[0];
      if (!result) {
        setNotifFeedback({ type: 'err', text: 'No delivery result returned.' });
      } else if (result.status === 'SENT') {
        setNotifFeedback({ type: 'ok', text: `Test email sent to ${result.recipient}.` });
      } else if (result.status === 'SKIPPED_UNCONFIGURED') {
        setNotifFeedback({
          type: 'err',
          text: result.error || 'Email provider is not yet configured in server environment variables.'
        });
      } else {
        setNotifFeedback({
          type: 'err',
          text: result.error || `Test email ended with status ${result.status}.`
        });
      }
    } catch (err: any) {
      setNotifFeedback({ type: 'err', text: err?.message || 'Failed to send test email.' });
    } finally {
      setNotifTesting(false);
    }
  };

  const handleToggleLockdown = async () => {
    if (!overview) return;
    setLockdownUpdating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const next = !overview.emergencyLockdown;
      const res = await toggleSecurityLockdown(next);
      setActionSuccess(
        res.emergencyLockdown
          ? 'Emergency write lockdown enabled: public portal submissions now return HTTP 503.'
          : 'Emergency write lockdown lifted: citizen submissions restored.'
      );
      await loadOverview(false);
      if (onRefreshGlobalSecurity) await onRefreshGlobalSecurity();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to update lockdown state.');
    } finally {
      setLockdownUpdating(false);
    }
  };

  const handleAddBlockedIp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIpToBlock.trim()) return;
    setBlockingIp(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await addSecurityBlockedIp(newIpToBlock.trim(), newIpReason.trim());
      setActionSuccess(`Firewall rule activated for ${newIpToBlock.trim()}.`);
      setNewIpToBlock('');
      setNewIpReason('');
      await loadOverview(false);
      if (onRefreshGlobalSecurity) await onRefreshGlobalSecurity();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to add IP rule.');
    } finally {
      setBlockingIp(false);
    }
  };

  const handleUnblockIp = async (ip: string) => {
    if (unblockingIp) return;
    setUnblockingIp(ip);
    setActionError(null);
    setActionSuccess(null);
    try {
      await removeSecurityBlockedIp(ip);
      setActionSuccess(`Removed ${ip} from the active firewall blocklist.`);
      await loadOverview(false);
      if (onRefreshGlobalSecurity) await onRefreshGlobalSecurity();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to unblock IP address.');
    } finally {
      setUnblockingIp(null);
    }
  };

  const handleRevokeSession = async (handle: string, email: string) => {
    setRevokingHandle(handle);
    setActionError(null);
    setActionSuccess(null);
    try {
      await revokeSecuritySession(handle);
      setActionSuccess(`Terminated remote session for ${email}.`);
      await loadOverview(false);
      if (onRefreshGlobalSecurity) await onRefreshGlobalSecurity();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to terminate session.');
    } finally {
      setRevokingHandle(null);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword) {
      setPasswordFeedback({ type: 'err', text: 'Please enter your current password.' });
      return;
    }
    const strength = evaluatePasswordStrength(newPassword);
    if (!strength.isValid) {
      setPasswordFeedback({
        type: 'err',
        text: 'Password must be at least 10 characters and include uppercase, lowercase, number, and symbol.'
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ type: 'err', text: 'New password and confirmation do not match.' });
      return;
    }

    setUpdatingPassword(true);
    try {
      const res = await adminFetch('/api/admin/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
      });
      const data = await res.json();
      if (!res.ok) {
        setPasswordFeedback({ type: 'err', text: data.error || 'Unable to update password.' });
        return;
      }
      if (data.token) {
        setInMemoryAuthToken(data.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordFeedback({
        type: 'ok',
        text: 'Password rotated with salted scrypt hashing and prior sessions invalidated.'
      });
      await loadOverview(false);
      if (onRefreshGlobalSecurity) await onRefreshGlobalSecurity();
    } catch {
      setPasswordFeedback({ type: 'err', text: 'Network error while updating password.' });
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleRegenerateRecoveryCodes = async () => {
    setActionError(null);
    setRegeneratingCodes(true);
    try {
      const res = await adminFetch('/api/admin/auth/recovery-codes/regenerate', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setActionError(data.error || 'Failed to regenerate recovery codes.');
        return;
      }
      setRecoveryCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : []);
      setActionSuccess('Generated 6 new single-use offline recovery codes.');
      await loadOverview(false);
    } catch {
      setActionError('Network error regenerating backup codes.');
    } finally {
      setRegeneratingCodes(false);
    }
  };

  const handleExportAuditReport = () => {
    if (!overview) return;
    const payload = {
      reportTitle: 'HON. UMAR YUSUF (DANMAJEN YABO) PORTAL — LIVE SECURITY AUDIT',
      generatedAt: new Date().toISOString(),
      auditor: currentAdminEmail,
      emergencyLockdown: overview.emergencyLockdown,
      telemetry: overview.telemetry,
      postureChecks: overview.postureChecks,
      blockedIps: overview.blockedIps,
      activeSessionsCount: overview.activeSessions.length,
      auditLogs: overview.auditLogs
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `portal-security-audit-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const postureChecks = overview?.postureChecks || [];
  const passedChecks = postureChecks.filter(c => c.passed).length;
  const auditLogs = overview?.auditLogs || [];
  const filteredLogs = auditLogs.filter(log => {
    if (logFilter !== 'ALL' && log.status !== logFilter) return false;
    if (logSearch.trim()) {
      const q = logSearch.trim().toLowerCase();
      return (
        log.email.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.ip.toLowerCase().includes(q) ||
        log.details.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Executive Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-stone-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] tracking-tight">
              Security Operations &amp; Access Defense
            </h3>
            <span className="text-xs font-semibold text-stone-500">
              {overview?.emergencyLockdown ? 'Public Writes Paused' : 'Live Express Middleware Enforced'}
            </span>
          </div>
          <p className="text-xs text-stone-500 mt-1">
            Server-verified authentication posture, active session controls, firewall IP rules, and audit trail for {currentAdminEmail}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadOverview(true)}
            disabled={refreshing}
            className="bg-white hover:bg-stone-50 text-[#103C2E] px-3.5 py-2 rounded-xl text-xs font-bold border border-stone-300 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh Telemetry</span>
          </button>

          <button
            type="button"
            onClick={handleExportAuditReport}
            disabled={!overview}
            className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Export Audit JSON</span>
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-900 rounded-xl text-xs font-medium flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}
      {actionSuccess && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-medium flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Emergency Lockdown Alert Strip */}
      <div
        className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          overview?.emergencyLockdown
            ? 'bg-rose-50 border-rose-300 text-rose-950'
            : 'bg-white border-stone-200 text-stone-800'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3.5">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              overview?.emergencyLockdown ? 'bg-rose-600 text-white' : 'bg-[#103C2E]/10 text-[#103C2E]'
            }`}
          >
            {overview?.emergencyLockdown ? <Lock className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </div>
          <div>
            <h4 className="font-['Manrope'] font-bold text-sm text-[#103C2E]">
              {overview?.emergencyLockdown
                ? 'Emergency Write Lockdown Active — Citizen Submissions Suspended'
                : 'Public Portal Write Gate — Normal Operation'}
            </h4>
            <p className="text-xs text-stone-600 mt-0.5">
              When engaged, the server immediately rejects public contact, empowerment application, and petition POST requests with HTTP 503 while preserving admin access.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading || lockdownUpdating}
          onClick={() => void handleToggleLockdown()}
          className={`px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
            overview?.emergencyLockdown
              ? 'bg-rose-600 hover:bg-rose-700 text-white'
              : 'bg-stone-100 hover:bg-rose-50 text-stone-800 hover:text-rose-800 border border-stone-300'
          }`}
        >
          {lockdownUpdating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>
            {lockdownUpdating
              ? 'Updating...'
              : overview?.emergencyLockdown
              ? 'Disengage Lockdown'
              : 'Engage Emergency Lockdown'}
          </span>
        </button>
      </div>

      {/* KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-stone-500 font-semibold">
            <span>Server Posture Checks</span>
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {loading ? '—' : `${passedChecks} / ${postureChecks.length}`}
          </div>
          <p className="text-[11px] text-stone-500">Runtime cryptographic &amp; header checks</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-stone-500 font-semibold">
            <span>Active Admin Sessions</span>
            <MonitorSmartphone className="w-4 h-4 text-[#103C2E]" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {loading ? '—' : overview?.telemetry.activeSessionCount ?? 0}
          </div>
          <p className="text-[11px] text-stone-500">Authenticated server-verified tokens</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-stone-500 font-semibold">
            <span>Firewall Blocked IPs</span>
            <Ban className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {loading ? '—' : overview?.telemetry.blockedIpCount ?? 0}
          </div>
          <p className="text-[11px] text-stone-500">Dropped with HTTP 403 at /api gateway</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-stone-500 font-semibold">
            <span>24h Security Alerts</span>
            <ShieldAlert className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {loading
              ? '—'
              : (overview?.telemetry.blockedEvents24h ?? 0) + (overview?.telemetry.warningEvents24h ?? 0)}
          </div>
          <p className="text-[11px] text-stone-500 tabular-nums">
            {overview?.telemetry.blockedEvents24h ?? 0} blocked · {overview?.telemetry.warningEvents24h ?? 0} warnings
          </p>
        </div>
      </div>

      {/* Live Runtime Posture + Active Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Runtime Security Posture Checklist */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Live Runtime Security Audit
              </h4>
              <p className="text-xs text-stone-500">Inspected directly from Express middleware &amp; auth engine state.</p>
            </div>
            <Shield className="w-4 h-4 text-[#C6A15B]" />
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className="h-12 rounded-xl bg-stone-100 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="divide-y divide-stone-100">
              {postureChecks.map(check => (
                <div key={check.id} className="py-3 first:pt-0 last:pb-0 flex items-start gap-3">
                  <div
                    className={`mt-0.5 w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                      check.passed ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {check.passed ? <Check className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#103C2E]">{check.label}</span>
                      <span
                        className={`text-[11px] font-bold shrink-0 ${
                          check.passed ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {check.passed ? 'Verified' : 'Advisory'}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500 mt-0.5">{check.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Admin Sessions & Remote Termination */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Active Administrator Sessions
              </h4>
              <p className="text-xs text-stone-500">
                Monitor signed-in workstations and immediately revoke unauthorized sessions.
              </p>
            </div>
            <span className="text-xs font-mono text-stone-500 tabular-nums">
              {overview?.activeSessions.length ?? 0} active
            </span>
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2].map(i => (
                <div key={i} className="h-14 rounded-xl bg-stone-100 animate-pulse" />
              ))}
            </div>
          ) : !overview || overview.activeSessions.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-500">
              No active sessions detected.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-500 uppercase">
                    <th className="py-2.5 pr-3">Account</th>
                    <th className="py-2.5 px-2">IP Address</th>
                    <th className="py-2.5 px-2">Last Seen</th>
                    <th className="py-2.5 pl-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {overview.activeSessions.map(ses => (
                    <tr key={ses.handle} className="hover:bg-stone-50/80">
                      <td className="py-3 pr-3">
                        <div className="font-bold text-[#103C2E] flex items-center gap-1.5">
                          <span className="truncate max-w-[180px]">{ses.email}</span>
                          {ses.isCurrent && (
                            <span className="text-[10px] font-bold text-emerald-700">(Current)</span>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500">
                          {ses.role} · {ses.rememberMe ? 'Remembered' : 'Standard'}
                        </div>
                      </td>
                      <td className="py-3 px-2 font-mono text-[11px] text-stone-600 tabular-nums">
                        {ses.ip}
                      </td>
                      <td className="py-3 px-2 font-mono text-[11px] text-stone-500 tabular-nums whitespace-nowrap">
                        {new Date(ses.lastActivityAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </td>
                      <td className="py-3 pl-2 text-right">
                        {ses.isCurrent ? (
                          <span className="text-[11px] font-semibold text-stone-400">Active</span>
                        ) : (
                          <button
                            type="button"
                            disabled={revokingHandle === ses.handle}
                            onClick={() => void handleRevokeSession(ses.handle, ses.email)}
                            className="inline-flex items-center gap-1 text-rose-700 hover:text-rose-900 font-bold text-[11px] px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {revokingHandle === ses.handle ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <UserX className="w-3.5 h-3.5" />
                            )}
                            <span>{revokingHandle === ses.handle ? 'Revoking...' : 'Revoke'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Firewall Blocklist & Credential Hardening */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Live Express IP Firewall */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-stone-200 p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                API Firewall IP Blocklist
              </h4>
              <p className="text-xs text-stone-500">
                Blocked IPv4/IPv6 addresses are rejected across all /api routes. Loopback and your current admin IP are protected.
              </p>
            </div>
            <Ban className="w-4 h-4 text-rose-600 shrink-0" />
          </div>

          <form onSubmit={handleAddBlockedIp} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 bg-stone-50 p-3.5 rounded-xl border border-stone-200">
            <input
              type="text"
              required
              placeholder="IPv4 / IPv6 (e.g. 203.0.113.25)"
              value={newIpToBlock}
              onChange={e => setNewIpToBlock(e.target.value)}
              className="sm:col-span-5 px-3 py-2 bg-white border border-stone-200 rounded-lg text-xs font-mono"
            />
            <input
              type="text"
              placeholder="Reason for block"
              value={newIpReason}
              onChange={e => setNewIpReason(e.target.value)}
              className="sm:col-span-5 px-3 py-2 bg-white border border-stone-200 rounded-lg text-xs"
            />
            <button
              type="submit"
              disabled={blockingIp}
              className="sm:col-span-2 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 disabled:cursor-not-allowed text-white px-3 py-2 rounded-lg text-xs font-bold cursor-pointer transition whitespace-nowrap inline-flex items-center justify-center gap-1.5"
            >
              {blockingIp && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{blockingIp ? 'Saving...' : 'Block IP'}</span>
            </button>
          </form>

          {!overview || overview.blockedIps.length === 0 ? (
            <div className="py-8 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl">
              No blocked IP addresses configured. Add an abusive IP above to enforce an immediate API-level block.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-500 uppercase">
                    <th className="py-2.5 pr-3">Blocked IP</th>
                    <th className="py-2.5 px-2">Reason</th>
                    <th className="py-2.5 px-2">Added</th>
                    <th className="py-2.5 pl-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {overview.blockedIps.map(item => (
                    <tr key={item.ip} className="hover:bg-stone-50">
                      <td className="py-2.5 pr-3 font-mono font-bold text-rose-800 tabular-nums">
                        {item.ip}
                      </td>
                      <td className="py-2.5 px-2 text-stone-600">{item.reason}</td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-stone-500 tabular-nums whitespace-nowrap">
                        {item.blockedAt.slice(0, 10)}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <button
                          type="button"
                          disabled={unblockingIp === item.ip}
                          onClick={() => void handleUnblockIp(item.ip)}
                          className="inline-flex items-center gap-1 text-stone-700 hover:text-[#103C2E] bg-stone-100 hover:bg-stone-200 disabled:opacity-60 disabled:cursor-not-allowed px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition"
                        >
                          {unblockingIp === item.ip ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Unlock className="w-3 h-3" />
                          )}
                          <span>{unblockingIp === item.ip ? 'Unblocking...' : 'Unblock'}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Credential Rotation & Backup Recovery Codes */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2">
                <Key className="w-4 h-4 text-[#C6A15B]" />
                <h4 className="font-['Manrope'] font-bold text-sm text-[#103C2E]">
                  Rotate Administrator Password
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswords(!showPasswords)}
                className="text-[11px] font-semibold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
              >
                {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showPasswords ? 'Hide' : 'Show'}</span>
              </button>
            </div>

            {passwordFeedback && (
              <div
                className={`p-2.5 rounded-xl border text-xs font-medium ${
                  passwordFeedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                {passwordFeedback.text}
              </div>
            )}

            <form onSubmit={handleUpdatePassword} className="space-y-3 text-xs">
              <div>
                <label className="text-[11px] font-bold text-stone-600 block mb-1">Current Password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-stone-600 block mb-1">New Strong Password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="10+ chars with Aa1!"
                  className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-stone-600 block mb-1">Confirm New Password</label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl font-mono text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={updatingPassword}
                className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 disabled:cursor-not-allowed text-white py-2.5 rounded-xl font-bold text-xs cursor-pointer transition inline-flex items-center justify-center gap-2"
              >
                {updatingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
                <span>{updatingPassword ? 'Rotating Credential...' : 'Update & Rotate Password'}</span>
              </button>
            </form>
          </div>

          <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#C6A15B]" />
                <h4 className="font-['Manrope'] font-bold text-sm text-[#103C2E]">
                  Offline Backup Recovery Codes
                </h4>
              </div>
              <span className="text-xs font-mono font-bold text-stone-600 tabular-nums">
                {overview?.telemetry.recoveryCodesRemaining ?? 0} remaining
              </span>
            </div>
            <p className="text-xs text-stone-500">
              Single-use cryptographic recovery keys for emergency password reset when locked out.
            </p>
            <button
              type="button"
              disabled={regeneratingCodes}
              onClick={() => void handleRegenerateRecoveryCodes()}
              className="w-full bg-stone-100 hover:bg-stone-200 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] py-2 rounded-xl font-bold text-xs cursor-pointer transition border border-stone-200 inline-flex items-center justify-center gap-2"
            >
              {regeneratingCodes && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{regeneratingCodes ? 'Generating...' : 'Regenerate 6 Single-Use Recovery Codes'}</span>
            </button>

            {recoveryCodes.length > 0 && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-amber-950">
                  <span>Store offline immediately (shown once):</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(recoveryCodes.join('\n'));
                      setCopiedCodes(true);
                      setTimeout(() => setCopiedCodes(false), 2000);
                    }}
                    className="flex items-center gap-1 text-[#103C2E] hover:underline cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedCodes ? 'Copied' : 'Copy All'}</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {recoveryCodes.map(code => (
                    <div key={code} className="bg-white border border-amber-200 px-2 py-1.5 rounded font-mono text-[11px] font-bold text-center text-stone-900 select-all">
                      {code}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Two-Factor Authentication (TOTP) & Real-Time Webhook/SMS Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* TOTP 2FA Panel */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-stone-100 pb-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#C6A15B]" />
                <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                  Two-Factor Authentication (TOTP)
                </h4>
              </div>
              <p className="text-xs text-stone-500">
                {totpStatus?.enforcementDisabled
                  ? 'Google Authenticator two-factor authentication is currently disabled for administrator sign-in.'
                  : 'Requires a rotating 6-digit authenticator app code after password sign-in for Chief Administrator access.'}
              </p>
            </div>
            <span
              className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border shrink-0 ${
                totpStatus?.enabled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-stone-100 text-stone-600 border-stone-200'
              }`}
            >
              {totpStatus?.enabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>

          {totpFeedback && (
            <div
              className={`p-2.5 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                totpFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {totpFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{totpFeedback.text}</span>
            </div>
          )}

          {totpStatus?.enforcementDisabled ? (
            <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-700 space-y-1.5">
              <div className="font-bold text-[#103C2E]">Google Authenticator (TOTP) is disabled</div>
              <p className="text-[11px] leading-relaxed text-stone-600">
                Administrators sign in using their normal email and password. All admin accounts, passwords, roles, permissions, backup recovery codes, and other security protections remain active.
              </p>
            </div>
          ) : (
          <>
          {totpStatus?.diagnostics && (
            <div
              className={`p-3 rounded-xl border text-[11px] space-y-1 ${
                !totpStatus.diagnostics.encryption.configured ||
                totpStatus.diagnostics.secretReadable === false ||
                totpStatus.diagnostics.pendingReadable === false
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-stone-50 border-stone-200 text-stone-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-bold">
                <span>Server Encryption Key Status</span>
                <span className="font-mono uppercase text-[10px]">
                  {totpStatus.diagnostics.encryption.configured
                    ? totpStatus.diagnostics.encryption.source
                    : 'NOT CONFIGURED'}
                </span>
              </div>
              {totpStatus.diagnostics.encryption.configured ? (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-stone-600">
                  <span>format: {totpStatus.diagnostics.encryption.format}</span>
                  {totpStatus.diagnostics.encryption.fingerprint && (
                    <span>fp: {totpStatus.diagnostics.encryption.fingerprint}</span>
                  )}
                  {totpStatus.diagnostics.ciphertextVersion && (
                    <span>record: {totpStatus.diagnostics.ciphertextVersion}</span>
                  )}
                  {totpStatus.diagnostics.secretReadable !== null && (
                    <span className={totpStatus.diagnostics.secretReadable ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                      secret: {totpStatus.diagnostics.secretReadable ? 'readable' : 'undecryptable'}
                    </span>
                  )}
                  {totpStatus.pendingSetup && totpStatus.diagnostics.pendingReadable !== null && (
                    <span className={totpStatus.diagnostics.pendingReadable ? 'text-emerald-700 font-bold' : 'text-amber-800 font-bold'}>
                      pending: {totpStatus.diagnostics.pendingReadable ? 'ready' : 'unreadable'}
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-[11px] leading-relaxed">
                  {totpStatus.diagnostics.encryption.error}
                </p>
              )}
              {totpStatus.diagnostics.secretReadable === false && totpStatus.diagnostics.decryptionError && (
                <div className="space-y-1 pt-1">
                  <p className="text-[11px] leading-relaxed text-rose-900">
                    {totpStatus.diagnostics.decryptionError}
                  </p>
                  {(totpStatus.diagnostics.activeKeyFingerprint || totpStatus.diagnostics.activeKeySource) && (
                    <p className="text-[10px] font-mono text-rose-800">
                      enrolled with: {totpStatus.diagnostics.activeKeySource || 'unknown'}
                      {totpStatus.diagnostics.activeKeyFingerprint ? ` (fp: ${totpStatus.diagnostics.activeKeyFingerprint})` : ''}
                      {' · '}
                      current server: {totpStatus.diagnostics.encryption.source || 'UNSET'}
                      {totpStatus.diagnostics.encryption.fingerprint ? ` (fp: ${totpStatus.diagnostics.encryption.fingerprint})` : ''}
                    </p>
                  )}
                </div>
              )}
              {totpStatus.pendingSetup && totpStatus.diagnostics.pendingReadable === false && totpStatus.diagnostics.pendingError && (
                <p className="text-[11px] leading-relaxed text-amber-950 pt-1">
                  {totpStatus.diagnostics.pendingError}
                </p>
              )}
            </div>
          )}

          {!totpStatus?.enabled && !totpSetup && (
            <div className="space-y-3">
              {totpStatus?.pendingSetup && totpStatus.diagnostics?.pendingReadable === true && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-900">
                  A pending authenticator setup is saved on the server. Enter the 6-digit code from your app if you already scanned it, or start fresh setup below to generate a new QR code.
                </div>
              )}
              <p className="text-xs text-stone-600 leading-relaxed">
                Works with Google Authenticator, Microsoft Authenticator, Authy, or 1Password. Codes are validated with replay protection on the server.
              </p>
              <button
                type="button"
                disabled={totpBusy}
                onClick={() => void handleStartTotpSetup()}
                className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-2.5 rounded-xl font-bold text-xs cursor-pointer transition inline-flex items-center justify-center gap-2"
              >
                {totpBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-[#C6A15B]" />}
                <span>
                  {totpBusy
                    ? 'Preparing Key...'
                    : totpStatus?.pendingSetup
                      ? 'Restart Setup & Generate Fresh QR Code'
                      : 'Set Up Authenticator App'}
                </span>
              </button>
              {totpStatus?.pendingSetup && totpStatus.diagnostics?.pendingReadable === true && (
                <form onSubmit={handleConfirmTotpSetup} className="space-y-2.5 pt-2 border-t border-stone-100">
                  <label htmlFor="totp-resume-code" className="text-[11px] font-bold text-stone-600 block">
                    Resume Pending Setup — Enter 6-Digit Code
                  </label>
                  <input
                    id="totp-resume-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="000000"
                    value={totpCodeInput}
                    onChange={e => setTotpCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-3 py-2 bg-white border border-stone-300 rounded-xl font-mono text-sm text-center tracking-[0.35em] font-bold text-[#103C2E] tabular-nums"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={totpBusy || totpCodeInput.length !== 6}
                      className="flex-1 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-2 rounded-xl font-bold text-xs cursor-pointer transition"
                    >
                      {totpBusy ? 'Verifying...' : 'Confirm Pending Code'}
                    </button>
                    <button
                      type="button"
                      disabled={totpBusy}
                      onClick={() => void handleCancelTotpSetup()}
                      className="px-3 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl font-bold text-xs cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {totpSetup && (
            <form onSubmit={handleConfirmTotpSetup} className="space-y-3">
              {totpSetup.qrCodeDataUrl && totpSetup.qrCodeDataUrl.startsWith('data:image/png;base64,') && (
                <div className="p-3.5 bg-white border border-stone-200 rounded-xl flex flex-col items-center gap-2">
                  <img
                    src={totpSetup.qrCodeDataUrl}
                    alt="Scan this QR code with Google Authenticator"
                    className="w-44 h-44 rounded-lg border border-stone-100"
                  />
                  <span className="text-[11px] text-stone-600 text-center">
                    Scan with Google Authenticator, Authy, Microsoft Authenticator, or 1Password
                  </span>
                </div>
              )}

              <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-stone-700">
                  <span>Manual Setup Key</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(totpSetup.manualKey);
                      setCopiedTotpKey(true);
                      setTimeout(() => setCopiedTotpKey(false), 2000);
                    }}
                    className="text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    {copiedTotpKey ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedTotpKey ? 'Copied' : 'Copy Key'}</span>
                  </button>
                </div>
                <div className="font-mono text-xs font-bold tracking-wider text-[#103C2E] bg-white border border-stone-200 rounded-lg px-3 py-2 break-all select-all">
                  {totpSetup.manualKey}
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <a
                    href={totpSetup.otpauthUri}
                    className="font-semibold text-[#103C2E] hover:underline"
                  >
                    Open in Authenticator App
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(totpSetup.otpauthUri);
                      setTotpFeedback({ type: 'ok', text: 'Copied otpauth:// enrollment link.' });
                    }}
                    className="text-stone-600 hover:text-stone-900 font-semibold cursor-pointer"
                  >
                    Copy URI
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="totp-confirm-code" className="text-[11px] font-bold text-stone-600 block mb-1">
                  Enter 6-Digit Code to Activate
                </label>
                <input
                  id="totp-confirm-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="000000"
                  value={totpCodeInput}
                  onChange={e => setTotpCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full px-3 py-2.5 bg-white border border-stone-300 rounded-xl font-mono text-sm text-center tracking-[0.35em] font-bold text-[#103C2E] tabular-nums"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={totpBusy || totpCodeInput.length !== 6}
                  className="flex-1 bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white py-2.5 rounded-xl font-bold text-xs cursor-pointer transition"
                >
                  {totpBusy ? 'Verifying...' : 'Confirm & Enable 2FA'}
                </button>
                <button
                  type="button"
                  disabled={totpBusy}
                  onClick={() => void handleCancelTotpSetup()}
                  className="px-3.5 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl font-bold text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {totpStatus?.enabled && !totpSetup && (
            <div className="space-y-3">
              <form onSubmit={handleDisableTotp} className="space-y-3">
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-0.5">
                  <div className="font-bold">Authenticator protection is active</div>
                  <div className="text-[11px] text-emerald-800">
                    Enabled {totpStatus.enabledAt ? totpStatus.enabledAt.slice(0, 10) : 'recently'} for {totpStatus.email}.
                  </div>
                </div>

                <div>
                  <label htmlFor="totp-disable-code" className="text-[11px] font-bold text-stone-600 block mb-1">
                    Current 6-Digit Code (required to disable)
                  </label>
                  <input
                    id="totp-disable-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    placeholder="000000"
                    value={totpDisableCode}
                    onChange={e => setTotpDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl font-mono text-xs text-center tracking-[0.3em] font-bold tabular-nums"
                  />
                </div>

                <button
                  type="submit"
                  disabled={totpBusy || totpDisableCode.length !== 6}
                  className="w-full bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-60 text-rose-800 py-2 rounded-xl font-bold text-xs cursor-pointer transition"
                >
                  {totpBusy ? 'Verifying...' : 'Disable Two-Factor Authentication'}
                </button>
              </form>

              <div className="border-t border-stone-100 pt-2.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowTotpRecoveryReset(prev => !prev)}
                  className="text-[11px] font-semibold text-amber-800 hover:underline cursor-pointer"
                >
                  {showTotpRecoveryReset || totpStatus.diagnostics?.recoveryRecommended
                    ? 'Hide authorized recovery reset'
                    : 'Key unreadable? Reset & re-enroll with password'}
                </button>

                {(showTotpRecoveryReset || totpStatus.diagnostics?.recoveryRecommended) && (
                  <form onSubmit={handleRecoveryResetTotp} className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-2.5">
                    <p className="text-[11px] text-amber-950 leading-relaxed">
                      Confirm your current administrator password to clear the unreadable enrollment so you can re-enroll Google Authenticator and receive fresh single-use recovery codes.
                    </p>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      placeholder="Current administrator password"
                      value={totpRecoveryPassword}
                      onChange={e => setTotpRecoveryPassword(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs"
                    />
                    <button
                      type="submit"
                      disabled={totpBusy || !totpRecoveryPassword}
                      className="w-full bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white py-2 rounded-lg font-bold text-xs cursor-pointer transition"
                    >
                      {totpBusy ? 'Authorizing Reset...' : 'Authorize Reset & Re-Enroll 2FA'}
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
          </>
          )}
        </div>

        {/* Email-Only Notifications Panel */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#C6A15B] shrink-0" />
                <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                  Email Notifications (Email-Only)
                </h4>
              </div>
              <p className="text-xs text-stone-500">
                All portal alerts are delivered exclusively via branded HTML and plain-text emails. SMS, webhook, and push channels are disabled.
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 ${
                notifConfig?.emailConfigured
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {notifConfig?.emailConfigured
                ? `Provider: ${notifConfig.emailProvider.toUpperCase()} (Active)`
                : 'Provider Not Configured'}
            </span>
          </div>

          {/* Safe Production Diagnostics Card */}
          {notifConfig?.diagnostics && (
            <div className="p-4 rounded-xl border border-stone-200 bg-stone-50/80 text-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2.5">
                <div className="flex items-center gap-2 font-bold text-[#103C2E]">
                  <Server className="w-4 h-4 text-[#103C2E]" />
                  <span>Production Mail Server Diagnostics</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="text-stone-500">Environment:</span>
                  <span className="px-2 py-0.5 rounded bg-white border border-stone-200 font-bold text-stone-800">
                    {notifConfig.diagnostics.runtimeEnvironment.isVercel
                      ? `Vercel (${notifConfig.diagnostics.runtimeEnvironment.vercelEnv})`
                      : 'Server Runtime'}
                  </span>
                  <button
                    type="button"
                    disabled={notifRefreshing}
                    onClick={() => void handleRefreshDiagnostics()}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-stone-100 border border-stone-300 text-stone-700 font-sans font-semibold cursor-pointer disabled:opacity-60"
                    title="Re-read live server environment diagnostics"
                  >
                    <RefreshCw className={`w-3 h-3 ${notifRefreshing ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {(notifConfig.diagnostics.runtimeEnvironment.deploymentHost ||
                notifConfig.diagnostics.runtimeEnvironment.gitRepoSlug ||
                notifConfig.diagnostics.runtimeEnvironment.gitCommitShort ||
                notifConfig.diagnostics.runtimeEnvironment.vercelRegion) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-stone-600 bg-white border border-stone-200 rounded-lg px-2.5 py-1.5">
                  {notifConfig.diagnostics.runtimeEnvironment.deploymentHost && (
                    <span className="truncate max-w-full">
                      <span className="text-stone-400">host:</span>{' '}
                      <span className="font-semibold text-stone-800">{notifConfig.diagnostics.runtimeEnvironment.deploymentHost}</span>
                    </span>
                  )}
                  {notifConfig.diagnostics.runtimeEnvironment.gitRepoSlug && (
                    <span>
                      <span className="text-stone-400">repo:</span>{' '}
                      <span className="font-semibold text-stone-800">{notifConfig.diagnostics.runtimeEnvironment.gitRepoSlug}</span>
                    </span>
                  )}
                  {notifConfig.diagnostics.runtimeEnvironment.gitCommitShort && (
                    <span>
                      <span className="text-stone-400">commit:</span>{' '}
                      <span className="font-semibold text-stone-800">{notifConfig.diagnostics.runtimeEnvironment.gitCommitShort}</span>
                    </span>
                  )}
                  {notifConfig.diagnostics.runtimeEnvironment.vercelRegion && (
                    <span>
                      <span className="text-stone-400">region:</span>{' '}
                      <span className="font-semibold text-stone-800">{notifConfig.diagnostics.runtimeEnvironment.vercelRegion}</span>
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                <div className="p-2.5 rounded-lg bg-white border border-stone-200 space-y-1">
                  <div className="text-stone-500 font-semibold uppercase text-[10px]">Mail Host (SMTP_HOST)</div>
                  <div className="font-mono font-bold text-stone-900 flex items-center gap-1.5">
                    {notifConfig.diagnostics.smtp.hostValid ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    )}
                    <span className="truncate">{notifConfig.diagnostics.smtp.hostResolved || 'Not Configured'}</span>
                  </div>
                  {notifConfig.diagnostics.smtp.hostRawSample && (
                    <div className="text-[10px] text-stone-500 truncate" title={notifConfig.diagnostics.smtp.hostRawSample}>
                      Normalized from: {notifConfig.diagnostics.smtp.hostRawSample}
                    </div>
                  )}
                </div>

                <div className="p-2.5 rounded-lg bg-white border border-stone-200 space-y-1">
                  <div className="text-stone-500 font-semibold uppercase text-[10px]">Port &amp; Security</div>
                  <div className="font-mono font-bold text-stone-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Port {notifConfig.diagnostics.smtp.port} &bull; {notifConfig.diagnostics.smtp.tlsNegotiation}</span>
                  </div>
                  <div className="text-[10px] text-stone-500">
                    {notifConfig.diagnostics.smtp.port === 587 ? 'STARTTLS enforced on port 587' : 'Standard TLS'}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-white border border-stone-200 space-y-1">
                  <div className="text-stone-500 font-semibold uppercase text-[10px]">SMTP User &amp; Password</div>
                  <div className="font-mono font-bold text-stone-900 flex items-center gap-1.5">
                    {notifConfig.diagnostics.smtp.userConfigured && notifConfig.diagnostics.smtp.passConfigured ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    )}
                    <span>
                      {notifConfig.diagnostics.smtp.userConfigured
                        ? `@${notifConfig.diagnostics.smtp.userDomain}`
                        : 'User Missing'}
                      {' / '}
                      {notifConfig.diagnostics.smtp.passConfigured
                        ? `${notifConfig.diagnostics.smtp.passLength} chars`
                        : 'Pass Missing'}
                    </span>
                  </div>
                  <div className="text-[10px] text-stone-500">
                    {notifConfig.diagnostics.smtp.isAppPasswordFormat
                      ? 'Format matches Google 16-char App Password'
                      : notifConfig.diagnostics.smtp.passConfigured
                      ? 'Credentials detected'
                      : 'No password detected'}
                  </div>
                </div>
              </div>

              {notifConfig.diagnostics.exactKeyPresence && (
                <div className="space-y-1.5 pt-2 border-t border-stone-200/70">
                  <div className="text-[10px] font-bold uppercase text-stone-500">
                    Server Runtime Variable Check (Key Status Only — No Values Exposed)
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[10px] font-mono">
                    {Object.entries(notifConfig.diagnostics.exactKeyPresence).map(([key, status]) => (
                      <div
                        key={key}
                        className={`px-2 py-1 rounded border flex items-center justify-between gap-1 min-w-0 ${
                          status === 'present'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : status === 'empty'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-white border-stone-200 text-stone-500'
                        }`}
                      >
                        <span className="truncate font-semibold">{key}</span>
                        <span className="shrink-0 uppercase text-[9px] font-bold">{status}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {notifConfig.diagnostics.detectedMailEnvKeys && (
                <div className="text-[10px] font-mono text-stone-600 pt-1.5 border-t border-stone-200/60 break-words">
                  <span className="font-sans font-semibold text-stone-500">Related env key names seen by server: </span>
                  {notifConfig.diagnostics.detectedMailEnvKeys.length > 0 ? (
                    <span>
                      {notifConfig.diagnostics.detectedMailEnvKeys
                        .map((item) => `${item.key} (${item.status})`)
                        .join(', ')}
                    </span>
                  ) : (
                    <span className="text-rose-700 font-semibold">
                      None — this serverless function received zero SMTP, MAIL, EMAIL, GMAIL, or RESEND environment variables.
                    </span>
                  )}
                </div>
              )}

              {notifConfig.diagnostics.smtp.fromFormatted && (
                <div className="text-[11px] text-stone-600 flex items-center gap-1.5 pt-1 border-t border-stone-200/60">
                  <span className="font-semibold text-stone-500">Sender Header (FROM):</span>
                  <span className="font-mono font-bold text-stone-800">{notifConfig.diagnostics.smtp.fromFormatted}</span>
                </div>
              )}
            </div>
          )}

          {notifConfig && !notifConfig.emailConfigured && notifConfig.missingEnvVars.length > 0 && (
            <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1.5">
              <div className="font-bold">Server email credentials required to send live emails</div>
              <p className="text-[11px] leading-relaxed">
                Missing in this live server runtime:{' '}
                <span className="font-mono font-semibold">{notifConfig.missingEnvVars.join(', ')}</span>.
                No email credentials are ever stored in or exposed to the browser.
              </p>
              {notifConfig.diagnostics?.runtimeEnvironment.isVercel &&
                (notifConfig.diagnostics.detectedMailEnvKeys?.length ?? 0) === 0 && (
                  <ul className="text-[11px] list-disc pl-4 space-y-0.5 text-amber-950">
                    <li>Confirm the Vercel project where you saved the variables matches the <span className="font-mono">host / repo</span> shown above.</li>
                    <li>Confirm the <strong>Production</strong> environment checkbox is selected on each variable.</li>
                    <li>Click <strong>Redeploy</strong> (with cache disabled) <em>after</em> saving — Vercel only injects env vars into new deployments.</li>
                  </ul>
                )}
            </div>
          )}

          {smtpVerifyResult && (
            <div
              className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                smtpVerifyResult.ok
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                  : 'bg-rose-50 border-rose-300 text-rose-950'
              }`}
            >
              <div className="flex items-center gap-2 font-bold">
                {smtpVerifyResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>
                  {smtpVerifyResult.ok
                    ? `Live SMTP Verification Successful (${smtpVerifyResult.host}:${smtpVerifyResult.port})`
                    : `SMTP Verification Failed (${smtpVerifyResult.host}:${smtpVerifyResult.port})`}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed font-mono">{smtpVerifyResult.message}</p>
              {smtpVerifyResult.code && (
                <div className="text-[10px] text-stone-600 font-mono">
                  Response Code: {smtpVerifyResult.code}
                </div>
              )}
            </div>
          )}

          {notifFeedback && (
            <div
              className={`p-2.5 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                notifFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {notifFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{notifFeedback.text}</span>
            </div>
          )}

          <form onSubmit={handleSaveNotifications} className="space-y-4 text-xs">
            <div>
              <label htmlFor="notif-email-recipients" className="text-[11px] font-bold text-stone-600 flex items-center gap-1.5 mb-1">
                <Mail className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>Admin Recipient Email Addresses (comma-separated)</span>
              </label>
              <input
                id="notif-email-recipients"
                type="text"
                placeholder="admin@example.org, coordinator@example.org"
                value={notifRecipientsText}
                onChange={e => setNotifRecipientsText(e.target.value)}
                className="w-full px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-mono text-xs"
              />
              {notifConfig && notifConfig.envRecipientEmails.length > 0 && (
                <p className="text-[11px] text-stone-500 mt-1">
                  Environment default recipients:{' '}
                  <span className="font-mono text-stone-700">{notifConfig.envRecipientEmails.join(', ')}</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {(
                [
                  ['emailEnabled', 'Email channel active'],
                  ['notifyOnAgentEvents', 'Agent registrations & reviews'],
                  ['notifyOnElectionReports', 'Reports & Form EC8A reviews'],
                  ['notifyOnContactForms', 'Contact form submissions'],
                  ['notifyOnApplicationsAndPetitions', 'Applications & petitions'],
                  ['notifyOnTownHall', 'Town Hall submissions'],
                  ['notifyOnSecurityAlerts', 'Security & backup alerts'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl cursor-pointer select-none min-w-0"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(notifToggles[key])}
                    onChange={e => setNotifToggles(prev => ({ ...prev, [key]: e.target.checked }))}
                    className="w-4 h-4 rounded border-stone-300 text-[#103C2E] focus:ring-[#103C2E] shrink-0"
                  />
                  <span className="font-semibold text-stone-700 leading-snug">{label}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={notifSaving}
                className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-4 py-2.5 rounded-xl font-bold text-xs cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                {notifSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{notifSaving ? 'Saving...' : 'Save Email Settings'}</span>
              </button>

              <button
                type="button"
                disabled={notifVerifying}
                onClick={() => void handleVerifySmtp()}
                className="bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white px-3.5 py-2.5 rounded-xl font-bold text-xs cursor-pointer transition inline-flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
              >
                {notifVerifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-white" />}
                <span>{notifVerifying ? 'Verifying STARTTLS...' : 'Verify SMTP (Port 587)'}</span>
              </button>

              <div className="flex flex-1 flex-col xs:flex-row gap-2 min-w-0">
                <input
                  type="email"
                  placeholder="Optional test email recipient"
                  value={notifTestEmail}
                  onChange={e => setNotifTestEmail(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={notifTesting}
                  onClick={() => void handleSendTestNotification()}
                  className="bg-stone-100 hover:bg-stone-200 disabled:opacity-60 text-[#103C2E] border border-stone-300 px-3.5 py-2 rounded-xl font-bold text-xs cursor-pointer transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  {notifTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 text-[#C6A15B]" />}
                  <span>{notifTesting ? 'Sending...' : 'Send Test Email'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Compact Recent Email Delivery Log */}
          <div className="border-t border-stone-100 pt-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-bold text-stone-500 uppercase">
              <span>Recent Email Delivery Log</span>
              <span className="font-mono">{notifConfig?.recentDeliveries.length ?? 0} shown</span>
            </div>
            {!notifConfig || notifConfig.recentDeliveries.length === 0 ? (
              <div className="py-4 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl">
                No email deliveries recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-48 overflow-y-auto border border-stone-200 rounded-xl">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-stone-50 sticky top-0">
                    <tr className="border-b border-stone-200 text-stone-500 font-bold uppercase">
                      <th className="py-2 px-2.5">Time</th>
                      <th className="py-2 px-2">Event</th>
                      <th className="py-2 px-2">Recipient</th>
                      <th className="py-2 px-2">Status</th>
                      <th className="py-2 px-2.5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {notifConfig.recentDeliveries.slice(0, 15).map(entry => (
                      <tr key={entry.id} className="hover:bg-stone-50">
                        <td className="py-2 px-2.5 font-mono text-stone-500 tabular-nums whitespace-nowrap">
                          {entry.createdAt.replace('T', ' ').slice(5, 19)}
                        </td>
                        <td className="py-2 px-2 font-mono text-[#103C2E] whitespace-nowrap">
                          {entry.event}
                        </td>
                        <td className="py-2 px-2 text-stone-600 max-w-[160px] truncate" title={entry.recipient}>
                          {entry.recipient}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <span
                            className={`font-bold ${
                              entry.status === 'SENT'
                                ? 'text-emerald-700'
                                : entry.status === 'SKIPPED_UNCONFIGURED' || entry.status === 'DEDUPLICATED'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {entry.status}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-stone-600 max-w-[240px] truncate" title={entry.error || entry.subject || entry.summary}>
                          {entry.error || entry.subject || entry.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Database, Backup & Global Recycle Bin Management Center */}
      <DatabaseManagementCenter
        currentAdminEmail={currentAdminEmail}
        currentAdminRole={currentAdminRole}
        onDatabaseRestored={async () => {
          await onDatabaseRestored?.();
          await onRefreshGlobalSecurity?.();
        }}
      />

      {/* Live Server Audit Log Stream */}
      <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-stone-100 pb-4">
          <div>
            <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
              Server Authentication &amp; Firewall Audit Trail
            </h4>
            <p className="text-xs text-stone-500">
              Immutable server-recorded log of logins, lockouts, password rotations, firewall rules, and session revocations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              placeholder="Search account, IP, action..."
              value={logSearch}
              onChange={e => setLogSearch(e.target.value)}
              className="px-3 py-1.5 bg-stone-50 border border-stone-200 rounded-lg text-xs w-48"
            />
            <div className="flex items-center gap-1 bg-stone-100 p-1 rounded-lg">
              {(['ALL', 'BLOCKED', 'WARNING', 'SUCCESS'] as const).map(status => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setLogFilter(status)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${
                    logFilter === status
                      ? 'bg-[#103C2E] text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="py-10 text-center text-xs text-stone-500">
            No matching audit log events recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-500 uppercase">
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 px-2">Account</th>
                  <th className="py-2.5 px-2">Event</th>
                  <th className="py-2.5 px-2">Source IP</th>
                  <th className="py-2.5 px-2">Outcome</th>
                  <th className="py-2.5 pl-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredLogs.slice(0, 40).map(log => (
                  <tr key={log.id} className="hover:bg-stone-50">
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-stone-500 tabular-nums whitespace-nowrap">
                      {log.timestamp.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="py-2.5 px-2 font-semibold text-[#103C2E] whitespace-nowrap">
                      {log.email}
                    </td>
                    <td className="py-2.5 px-2 font-medium text-stone-800 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-2 font-mono text-[11px] text-stone-500 tabular-nums">
                      {log.ip}
                    </td>
                    <td className="py-2.5 px-2">
                      <span
                        className={`text-[11px] font-bold ${
                          log.status === 'SUCCESS'
                            ? 'text-emerald-700'
                            : log.status === 'WARNING'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2.5 pl-2 text-stone-600">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* EC8A Result Sheet SHA-256 Integrity & Election Cybersecurity Audit */}
      <ElectionIntegrityPanel />
    </div>
  );
};
