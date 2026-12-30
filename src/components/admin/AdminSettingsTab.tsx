import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle, Check, CheckCircle2, Copy, Database, Download, Eye, EyeOff, HardDrive, KeyRound, Loader2, Plus, RefreshCw, RotateCcw, Save, Shield, Trash2
} from 'lucide-react';
import { ConstituencyStats } from '../../App';
import {
  AdminRole,
  AuthAuditLogItem,
  AuthenticatedAdminUser,
  SessionInfo,
  adminFetch,
  evaluatePasswordStrength,
  generateStrongRandomPassword,
  setInMemoryAuthToken
} from '../../utils/adminAuth';
import { Translations } from '../../utils/i18n';
import { AdminMediaStorageVault } from './AdminMediaStorageVault';
import { DashboardTab } from './types';
import {
  type BackupDashboardResponse,
  type BackupIntegrityReport,
  type SystemHealthStatus,
  createAdminBackup,
  deleteAdminBackup,
  downloadAdminBackupFile,
  fetchAdminBackups,
  fetchSystemHealthStatus,
  restoreAdminBackup,
  runBackupIntegrityCheck,
} from '../../utils/apiSync';
import { persistentStorage } from '../../utils/persistentStorage';
import { EmpowermentProgram, GalleryItem, LegislativeRecord, NewsArticle, Project, TownHallTopic } from '../../types';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface Props {
  authenticatedUser: AuthenticatedAdminUser;
  adminRole: AdminRole;
  sessionInfo: SessionInfo | null;
  settingsTab: 'users' | 'stats' | 'translations' | 'storage' | 'security';
  setSettingsTab: (tab: 'users' | 'stats' | 'translations' | 'storage' | 'security') => void;
  setActiveTab: (tab: DashboardTab) => void;
  stats: ConstituencyStats;
  onSaveStats: (stats: ConstituencyStats) => Promise<boolean>;
  translations: Translations;
  setTranslations: React.Dispatch<React.SetStateAction<Translations>>;
  onSaveTranslations: (translations: Translations) => Promise<boolean>;
  adminUsers: AuthenticatedAdminUser[];
  usersLoading: boolean;
  serverAuditLogs: AuthAuditLogItem[];
  onRefreshSecurityData: () => Promise<void>;
  onWorkspaceRefresh?: () => Promise<void> | void;
  onLogLocalActivity: (action: string) => void;
  portalBundle?: {
    projects: Project[];
    legislative: LegislativeRecord[];
    programs: EmpowermentProgram[];
    news: NewsArticle[];
    gallery: GalleryItem[];
    townHallTopics?: TownHallTopic[];
    stats: ConstituencyStats;
    translations: Translations;
  };
}

export const AdminSettingsTab: React.FC<Props> = ({
  authenticatedUser,
  adminRole,
  sessionInfo,
  settingsTab,
  setSettingsTab,
  setActiveTab,
  stats,
  onSaveStats,
  translations,
  setTranslations,
  onSaveTranslations,
  adminUsers,
  usersLoading,
  serverAuditLogs,
  onRefreshSecurityData,
  onWorkspaceRefresh,
  onLogLocalActivity,
}) => {
  const email = authenticatedUser.email;
  const [healthStatus, setHealthStatus] = useState<SystemHealthStatus | null>(null);
  const [backupDashboard, setBackupDashboard] = useState<BackupDashboardResponse | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [verifyingIntegrity, setVerifyingIntegrity] = useState(false);
  const [integrityReport, setIntegrityReport] = useState<BackupIntegrityReport | null>(null);
  const [downloadingBackupId, setDownloadingBackupId] = useState<string | null>(null);
  const [cloudSyncMsg, setCloudSyncMsg] = useState('');
  const [cloudSyncErr, setCloudSyncErr] = useState('');
  const [pendingBackupAction, setPendingBackupAction] = useState<{ type: 'restore' | 'delete'; backupId: string } | null>(null);
  const [backupModalError, setBackupModalError] = useState<string | null>(null);
  const [pendingDeleteAdmin, setPendingDeleteAdmin] = useState<AuthenticatedAdminUser | null>(null);
  const [adminDeleteError, setAdminDeleteError] = useState<string | null>(null);

  const loadSupabaseHealthAndBackups = useCallback(async (isManual = false) => {
    if (isManual) setCheckingHealth(true);
    try {
      const [h, b] = await Promise.all([
        fetchSystemHealthStatus().catch(() => null),
        adminRole === 'Chief Administrator' || adminRole === 'Content Manager'
          ? fetchAdminBackups().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (h) setHealthStatus(h);
      if (b) {
        setBackupDashboard(b);
        if (b.integrityReport) {
          setIntegrityReport(b.integrityReport);
        }
      }
      if (isManual) {
        if (h) {
          setCloudSyncMsg('System health and backup status refreshed.');
          setCloudSyncErr('');
        } else {
          setCloudSyncErr('Unable to reach system health endpoint. Please try again.');
        }
      }
    } catch {
      if (isManual) setCloudSyncErr('Failed to check system health.');
    } finally {
      if (isManual) setCheckingHealth(false);
    }
  }, [adminRole]);

  useEffect(() => {
    if (settingsTab === 'security') {
      void loadSupabaseHealthAndBackups();
    }
  }, [settingsTab, loadSupabaseHealthAndBackups]);

  const handleCreateServerBackup = async () => {
    setCloudSyncing(true);
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      const snap = await createAdminBackup();
      await loadSupabaseHealthAndBackups();
      setCloudSyncMsg(
        `Saved PostgreSQL backup snapshot ${snap.id} (${(snap.sizeBytes / 1024).toFixed(1)} KB).`
      );
      onLogLocalActivity(`Created PostgreSQL backup snapshot ${snap.id}`);
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Unable to create PostgreSQL backup snapshot.');
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleVerifyBackupIntegrity = async () => {
    if (verifyingIntegrity) return;
    setVerifyingIntegrity(true);
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      const report = await runBackupIntegrityCheck();
      setIntegrityReport(report);
      if (report.status === 'DEGRADED') {
        setCloudSyncErr(
          `Integrity check flagged ${report.failedCount} of ${report.totalChecked} backup snapshot(s) with checksum or read errors.`
        );
      } else if (report.status === 'EMPTY') {
        setCloudSyncMsg('Integrity check completed: no archived backup snapshots found yet.');
      } else {
        setCloudSyncMsg(
          `Integrity verified: all ${report.passedCount} archived backup snapshot(s) passed SHA-256 verification.`
        );
      }
      onLogLocalActivity(
        `Ran backup integrity check (${report.passedCount} passed, ${report.failedCount} failed)`
      );
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Failed to verify backup integrity.');
    } finally {
      setVerifyingIntegrity(false);
    }
  };

  const handleRestoreServerBackup = (backupId: string) => {
    if (cloudSyncing) return;
    setBackupModalError(null);
    setPendingBackupAction({ type: 'restore', backupId });
  };

  const handleDeleteServerBackup = (backupId: string) => {
    if (cloudSyncing) return;
    setBackupModalError(null);
    setPendingBackupAction({ type: 'delete', backupId });
  };

  const executePendingBackupAction = async () => {
    if (!pendingBackupAction || cloudSyncing) return;
    const { type, backupId } = pendingBackupAction;
    setCloudSyncing(true);
    setBackupModalError(null);
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      if (type === 'restore') {
        const res = await restoreAdminBackup(backupId);
        await loadSupabaseHealthAndBackups();
        await onWorkspaceRefresh?.();
        setPendingBackupAction(null);
        setCloudSyncMsg(`Database restored from snapshot ${res.restoredFrom}. All live dashboards synchronized.`);
        onLogLocalActivity(`Restored portal database from snapshot ${res.restoredFrom}`);
      } else {
        const res = await deleteAdminBackup(backupId);
        setBackupDashboard((prev) => (prev ? { ...prev, backups: res.backups } : prev));
        setPendingBackupAction(null);
        setCloudSyncMsg(`Deleted backup snapshot ${backupId}.`);
        onLogLocalActivity(`Deleted portal backup snapshot ${backupId}`);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : type === 'restore'
          ? 'Failed to restore backup snapshot.'
          : 'Failed to delete backup snapshot.';
      setBackupModalError(msg);
      setCloudSyncErr(msg);
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleDownloadBackupJson = async () => {
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      const jsonText = await persistentStorage.exportBackupJson();
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `danmaje-local-cache-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setCloudSyncMsg('Downloaded local offline cache snapshot (.json).');
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Failed to export local cache file.');
    }
  };

  // Stats local editor state
  const [editableStats, setEditableStats] = useState<ConstituencyStats>(stats);
  const [statsSaving, setStatsSaving] = useState(false);
  const [statsSavedMsg, setStatsSavedMsg] = useState(false);
  const [statsErrorMsg, setStatsErrorMsg] = useState('');

  // Translations save state
  const [translationsSaving, setTranslationsSaving] = useState(false);
  const [translationsSavedMsg, setTranslationsSavedMsg] = useState(false);
  const [translationsErrorMsg, setTranslationsErrorMsg] = useState('');

  useEffect(() => {
    setEditableStats(stats);
  }, [stats]);

  const handleSaveStatsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (statsSaving) return;
    setStatsErrorMsg('');
    setStatsSavedMsg(false);
    setStatsSaving(true);
    try {
      const ok = await onSaveStats(editableStats);
      if (ok) {
        setStatsSavedMsg(true);
        setTimeout(() => setStatsSavedMsg(false), 3000);
      } else {
        setStatsErrorMsg('Failed to save statistics to server. Please try again.');
      }
    } catch (err) {
      setStatsErrorMsg(err instanceof Error ? err.message : 'Network error saving statistics.');
    } finally {
      setStatsSaving(false);
    }
  };

  const handleSaveTranslationsClick = async () => {
    if (translationsSaving) return;
    setTranslationsErrorMsg('');
    setTranslationsSavedMsg(false);
    setTranslationsSaving(true);
    try {
      const ok = await onSaveTranslations(translations);
      if (ok) {
        setTranslationsSavedMsg(true);
        setTimeout(() => setTranslationsSavedMsg(false), 3000);
      } else {
        setTranslationsErrorMsg('Failed to save dictionary translations to server. Please try again.');
      }
    } catch (err) {
      setTranslationsErrorMsg(err instanceof Error ? err.message : 'Network error saving translations.');
    } finally {
      setTranslationsSaving(false);
    }
  };

  // Users CRUD state
  const [usersError, setUsersError] = useState('');
  const [usersSuccess, setUsersSuccess] = useState('');
  const [showAddAdminModal, setShowAddAdminModal] = useState(false);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<AdminRole>('News Editor');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [showNewAdminPwd, setShowNewAdminPwd] = useState(false);
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [busyUserKey, setBusyUserKey] = useState<string | null>(null);

  // Password & Recovery state
  const [currentPwdInput, setCurrentPwdInput] = useState('');
  const [newPwdInput, setNewPwdInput] = useState('');
  const [confirmPwdInput, setConfirmPwdInput] = useState('');
  const [showSettingsPwd, setShowSettingsPwd] = useState(false);
  const [pwdUpdating, setPwdUpdating] = useState(false);
  const [pwdUpdateMsg, setPwdUpdateMsg] = useState('');
  const [pwdUpdateErr, setPwdUpdateErr] = useState('');
  const [regeneratedCodes, setRegeneratedCodes] = useState<string[]>([]);
  const [regeneratingCodes, setRegeneratingCodes] = useState(false);

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingAdmin) return;
    setUsersError('');
    setUsersSuccess('');
    const strength = evaluatePasswordStrength(newAdminPassword);
    if (!strength.isValid) {
      setUsersError('Initial password must be at least 10 characters and include uppercase, lowercase, number, and symbol.');
      return;
    }

    setCreatingAdmin(true);
    try {
      const res = await adminFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newAdminName.trim(),
          email: newAdminEmail.trim().toLowerCase(),
          role: newAdminRole,
          initialPassword: newAdminPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setUsersError(data.error || 'Failed to create staff administrator.');
        return;
      }

      setUsersSuccess(`Created account for ${data.email}. They will be required to change their initial password on first login.`);
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setShowAddAdminModal(false);
      await onRefreshSecurityData();
      onLogLocalActivity(`Created admin account: ${data.email} (${data.role})`);
    } catch {
      setUsersError('Network error creating administrator account.');
    } finally {
      setCreatingAdmin(false);
    }
  };

  const handleToggleAdminStatus = async (usr: AuthenticatedAdminUser) => {
    if (busyUserKey) return;
    setUsersError('');
    setUsersSuccess('');
    setBusyUserKey(`status:${usr.id}`);
    const nextStatus = usr.status === 'Active' ? 'Inactive' : 'Active';
    try {
      const res = await adminFetch(`/api/admin/users/${usr.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      const data = await res.json();
      if (!res.ok) {
        setUsersError(data.error || 'Unable to update administrator status.');
        return;
      }
      setUsersSuccess(`Updated ${usr.email} status to ${nextStatus}.`);
      await onRefreshSecurityData();
    } catch {
      setUsersError('Network error updating administrator status.');
    } finally {
      setBusyUserKey(null);
    }
  };

  const handleUnlockAdmin = async (usr: AuthenticatedAdminUser) => {
    if (busyUserKey) return;
    setUsersError('');
    setUsersSuccess('');
    setBusyUserKey(`unlock:${usr.id}`);
    try {
      const res = await adminFetch(`/api/admin/users/${usr.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ unlock: true })
      });
      const data = await res.json();
      if (!res.ok) {
        setUsersError(data.error || 'Unable to unlock administrator account.');
        return;
      }
      setUsersSuccess(`Unlocked administrator account ${usr.email}.`);
      await onRefreshSecurityData();
    } catch {
      setUsersError('Network error unlocking account.');
    } finally {
      setBusyUserKey(null);
    }
  };

  const handleDeleteAdmin = (usr: AuthenticatedAdminUser) => {
    if (busyUserKey) return;
    setAdminDeleteError(null);
    setPendingDeleteAdmin(usr);
  };

  const confirmDeleteAdmin = async () => {
    const usr = pendingDeleteAdmin;
    if (!usr || busyUserKey) return;
    setUsersError('');
    setUsersSuccess('');
    setAdminDeleteError(null);
    setBusyUserKey(`del:${usr.id}`);
    try {
      const res = await adminFetch(`/api/admin/users/${encodeURIComponent(usr.id)}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Unable to remove administrator.';
        setAdminDeleteError(msg);
        setUsersError(msg);
        return;
      }
      setPendingDeleteAdmin(null);
      setUsersSuccess(`Revoked access for ${usr.email}.`);
      onLogLocalActivity(`Revoked administrator access for ${usr.email}`);
      await onRefreshSecurityData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error revoking administrator access.';
      setAdminDeleteError(msg);
      setUsersError(msg);
    } finally {
      setBusyUserKey(null);
    }
  };

  const handleDownloadBackupZip = async (backupId: string) => {
    if (downloadingBackupId) return;
    setCloudSyncErr('');
    setDownloadingBackupId(backupId);
    try {
      await downloadAdminBackupFile(backupId, `${backupId}.zip`);
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Unable to download backup archive.');
    } finally {
      setDownloadingBackupId(null);
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdUpdateMsg('');
    setPwdUpdateErr('');

    const strength = evaluatePasswordStrength(newPwdInput);
    if (!strength.isValid) {
      setPwdUpdateErr('New password does not meet all security requirements.');
      return;
    }
    if (newPwdInput !== confirmPwdInput) {
      setPwdUpdateErr('New password and confirmation do not match.');
      return;
    }

    setPwdUpdating(true);
    try {
      const res = await adminFetch('/api/admin/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: currentPwdInput,
          newPassword: newPwdInput,
          confirmPassword: confirmPwdInput
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setPwdUpdateErr(data.error || 'Password update failed.');
        return;
      }

      if (data.token) {
        setInMemoryAuthToken(data.token);
      }
      setCurrentPwdInput('');
      setNewPwdInput('');
      setConfirmPwdInput('');
      setPwdUpdateMsg('Password updated securely and prior sessions invalidated.');
      await onRefreshSecurityData();
    } catch {
      setPwdUpdateErr('Network error updating password.');
    } finally {
      setPwdUpdating(false);
    }
  };

  const handleRegenerateRecoveryCodes = async () => {
    setPwdUpdateErr('');
    setRegeneratingCodes(true);
    try {
      const res = await adminFetch('/api/admin/auth/recovery-codes/regenerate', {
        method: 'POST'
      });
      const data = await res.json();
      if (!res.ok) {
        setPwdUpdateErr(data.error || 'Could not regenerate recovery codes.');
        return;
      }
      setRegeneratedCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : []);
      setPwdUpdateMsg('Generated 6 new backup recovery codes. Store them offline immediately.');
      await onRefreshSecurityData();
    } catch {
      setPwdUpdateErr('Network error regenerating recovery codes.');
    } finally {
      setRegeneratingCodes(false);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="border-b border-stone-200 pb-4">
        <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] tracking-tight">
          13. User Settings &amp; Enterprise Configuration
        </h3>
        <p className="text-xs text-stone-500 mt-0.5">
          Manage authorized administrators, portal headline statistics, multilingual translations dictionary, and security controls.
        </p>
      </div>

      {/* Settings Sub-Navigation Tabs (RBAC enforced) */}
      <div className="flex flex-wrap gap-2 border-b border-stone-200 pb-3">
        {adminRole === 'Chief Administrator' && (
          <button
            onClick={() => setSettingsTab('users')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              settingsTab === 'users' ? 'bg-[#103C2E] text-white shadow' : 'bg-white text-stone-700 border border-stone-200'
            }`}
          >
            Authorized Administrators ({adminUsers.length})
          </button>
        )}
        {(adminRole === 'Chief Administrator' || adminRole === 'Content Manager') && (
          <button
            onClick={() => setSettingsTab('stats')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              settingsTab === 'stats' ? 'bg-[#103C2E] text-white shadow' : 'bg-white text-stone-700 border border-stone-200'
            }`}
          >
            Headline Statistics
          </button>
        )}
        {(adminRole === 'Chief Administrator' || adminRole === 'Content Manager' || adminRole === 'Translation Manager') && (
          <button
            onClick={() => setSettingsTab('translations')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              settingsTab === 'translations' ? 'bg-[#103C2E] text-white shadow' : 'bg-white text-stone-700 border border-stone-200'
            }`}
          >
            Multilingual Dictionary (RTL)
          </button>
        )}
        {(adminRole === 'Chief Administrator' || adminRole === 'Content Manager') && (
          <button
            onClick={() => setSettingsTab('storage')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              settingsTab === 'storage' ? 'bg-[#103C2E] text-white shadow' : 'bg-white text-stone-700 border border-stone-200'
            }`}
          >
            Media Storage Vault
          </button>
        )}
        <button
          onClick={() => setSettingsTab('security')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            settingsTab === 'security' ? 'bg-[#103C2E] text-white shadow' : 'bg-white text-stone-700 border border-stone-200'
          }`}
        >
          Session &amp; Security
        </button>
      </div>

      {/* Sub-Tab 1: Administrators (Chief Administrator RBAC Only) */}
      {settingsTab === 'users' && adminRole === 'Chief Administrator' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h4 className="font-bold text-base text-[#103C2E] uppercase">Authorized Personnel Accounts</h4>
              <p className="text-xs text-stone-500">Server-verified role-based access control. Staff members must update temporary passwords on first login.</p>
            </div>
            <button
              onClick={() => {
                setUsersError('');
                setShowAddAdminModal(!showAddAdminModal);
              }}
              className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer shadow"
            >
              <Plus className="w-4 h-4 text-[#C6A15B]" />
              <span>{showAddAdminModal ? 'Close' : 'Add Admin'}</span>
            </button>
          </div>

          {usersError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{usersError}</span>
            </div>
          )}
          {usersSuccess && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{usersSuccess}</span>
            </div>
          )}

          {showAddAdminModal && (
            <form onSubmit={handleCreateAdmin} className="bg-white p-6 rounded-3xl shadow-md border border-stone-200 space-y-4">
              <h4 className="font-bold text-[#103C2E] text-sm uppercase">Create Staff Administrator Account</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#103C2E] uppercase">Full Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Sadiq Umar (Media Lead)"
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#103C2E] uppercase">Staff Email *</label>
                  <input
                    type="email"
                    required
                    placeholder="staff@danmayeyabo.gov.ng"
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#103C2E] uppercase">Assigned Role *</label>
                  <select
                    value={newAdminRole}
                    onChange={(e) => setNewAdminRole(e.target.value as AdminRole)}
                    className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  >
                    <option value="Chief Administrator">Chief Administrator</option>
                    <option value="News Editor">News Editor</option>
                    <option value="Projects Manager">Projects Manager</option>
                    <option value="Content Manager">Content Manager</option>
                    <option value="Translation Manager">Translation Manager</option>
                    <option value="Analytics Viewer">Analytics Viewer</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[#103C2E] uppercase">Initial Temporary Password *</label>
                    <button
                      type="button"
                      onClick={() => {
                        setNewAdminPassword(generateStrongRandomPassword(14));
                        setShowNewAdminPwd(true);
                      }}
                      className="text-[11px] font-bold text-[#103C2E] hover:underline cursor-pointer"
                    >
                      Generate Strong
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showNewAdminPwd ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      placeholder="10+ chars with Aa1!"
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      className="w-full pl-3.5 pr-10 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewAdminPwd(!showNewAdminPwd)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-900 cursor-pointer"
                    >
                      {showNewAdminPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={creatingAdmin}
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-6 py-2 rounded-xl text-xs font-bold cursor-pointer uppercase shadow inline-flex items-center gap-2 transition"
                >
                  {creatingAdmin && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
                  <span>{creatingAdmin ? 'Saving Account...' : 'Save Admin Account'}</span>
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-3xl shadow-sm border border-stone-200 overflow-hidden">
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#103C2E] text-white">
                    <th className="p-4 uppercase text-[11px] font-bold">Administrator</th>
                    <th className="p-4 uppercase text-[11px] font-bold">Role</th>
                    <th className="p-4 uppercase text-[11px] font-bold">Status</th>
                    <th className="p-4 uppercase text-[11px] font-bold">Security State</th>
                    <th className="p-4 text-right uppercase text-[11px] font-bold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {usersLoading && adminUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-stone-500 text-xs">
                        Loading server administrator roster...
                      </td>
                    </tr>
                  ) : (
                    adminUsers.map(usr => (
                      <tr key={usr.id} className="hover:bg-stone-50">
                        <td className="p-4">
                          <div className="font-bold text-[#103C2E]">{usr.email}</div>
                          <div className="text-[11px] text-stone-500">{usr.name}</div>
                        </td>
                        <td className="p-4 text-stone-700 font-medium">{usr.role}</td>
                        <td className="p-4">
                          <button
                            disabled={usr.id === authenticatedUser.id || busyUserKey === `status:${usr.id}`}
                            onClick={() => void handleToggleAdminStatus(usr)}
                            className={`px-2.5 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1 disabled:opacity-60 ${
                              usr.id === authenticatedUser.id ? 'cursor-default' : 'cursor-pointer disabled:cursor-not-allowed'
                            } ${
                              usr.status === 'Active' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {busyUserKey === `status:${usr.id}` && <Loader2 className="w-3 h-3 animate-spin" />}
                            <span>{usr.status}</span>
                          </button>
                        </td>
                        <td className="p-4 text-xs text-stone-600 space-y-0.5">
                          {usr.isLocked ? (
                            <span className="text-rose-700 font-bold block">Temporarily Locked</span>
                          ) : usr.mustChangePassword ? (
                            <span className="text-amber-700 font-semibold block">First-Login Change Pending</span>
                          ) : (
                            <span className="text-emerald-700 font-semibold block">Password Verified</span>
                          )}
                          <span className="text-[11px] text-stone-400 block">
                            {usr.lastLoginAt ? `Last sign-in: ${usr.lastLoginAt.slice(0, 16).replace('T', ' ')}` : 'Never signed in'}
                          </span>
                        </td>
                        <td className="p-4 text-right space-x-2">
                          {usr.isLocked && (
                            <button
                              type="button"
                              disabled={busyUserKey === `unlock:${usr.id}`}
                              onClick={() => void handleUnlockAdmin(usr)}
                              className="inline-flex items-center gap-1 bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-2.5 py-1.5 rounded-xl border border-amber-200 transition cursor-pointer text-xs font-bold uppercase"
                            >
                              {busyUserKey === `unlock:${usr.id}` && <Loader2 className="w-3 h-3 animate-spin" />}
                              <span>{busyUserKey === `unlock:${usr.id}` ? 'Unlocking...' : 'Unlock'}</span>
                            </button>
                          )}
                          {usr.id !== 'usr-1' && usr.id !== authenticatedUser.id && (
                            <button
                              type="button"
                              disabled={busyUserKey === `del:${usr.id}`}
                              onClick={() => void handleDeleteAdmin(usr)}
                              className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white disabled:opacity-60 disabled:cursor-not-allowed px-2.5 py-1.5 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                              title="Revoke Admin"
                            >
                              {busyUserKey === `del:${usr.id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              <span>{busyUserKey === `del:${usr.id}` ? 'Revoking...' : 'Revoke'}</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 2: Headline Statistics */}
      {settingsTab === 'stats' && (
        <form onSubmit={handleSaveStatsSubmit} className="bg-white rounded-2xl shadow-sm border border-stone-200 p-4 sm:p-6 space-y-5">
          <div className="flex justify-between items-center border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-bold text-[#103C2E] text-base uppercase">Homepage Headline Counters</h4>
              <p className="text-xs text-stone-500">Publicly verified metric counters displayed across the website hero and statistics section.</p>
            </div>
            {statsSavedMsg && (
              <span className="bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1">
                <Check className="w-3.5 h-3.5 text-emerald-600" /> Saved to Server!
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Total Projects Count</label>
              <input
                type="text"
                required
                value={editableStats.projectsCount}
                onChange={(e) => setEditableStats({ ...editableStats, projectsCount: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-bold text-[#103C2E]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Bills &amp; Motions</label>
              <input
                type="text"
                required
                value={editableStats.billsCount}
                onChange={(e) => setEditableStats({ ...editableStats, billsCount: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-bold text-[#103C2E]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Empowered Citizens</label>
              <input
                type="text"
                required
                value={editableStats.citizensCount}
                onChange={(e) => setEditableStats({ ...editableStats, citizensCount: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-bold text-[#103C2E]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#103C2E] uppercase">Constituency Wards</label>
              <input
                type="text"
                required
                value={editableStats.wardsCount}
                onChange={(e) => setEditableStats({ ...editableStats, wardsCount: e.target.value })}
                className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm font-bold text-[#103C2E]"
              />
            </div>
          </div>

          {statsErrorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{statsErrorMsg}</span>
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={statsSaving}
              className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-6 py-2.5 rounded-xl font-bold text-xs uppercase shadow cursor-pointer flex items-center gap-2 transition"
            >
              {statsSaving ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#C6A15B]" />
              ) : (
                <Save className="w-4 h-4 text-[#C6A15B]" />
              )}
              <span>{statsSaving ? 'Saving...' : 'Save Statistics'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Sub-Tab 3: Multilingual Dictionary */}
      {settingsTab === 'translations' && (
        <div className="bg-white rounded-2xl shadow-sm border border-stone-200 p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-bold text-[#103C2E] text-base uppercase">Multilingual Dictionary Editor</h4>
              <p className="text-xs text-stone-500">Full translation coverage for English, Hausa, and Arabic with native RTL input.</p>
            </div>
            <div className="flex items-center gap-2">
              {translationsSavedMsg && (
                <span className="bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1">
                  <Check className="w-3.5 h-3.5 text-emerald-600" /> Saved to Server!
                </span>
              )}
              <button
                type="button"
                disabled={translationsSaving}
                onClick={() => void handleSaveTranslationsClick()}
                className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-5 py-2 rounded-xl font-bold text-xs uppercase shadow cursor-pointer flex items-center gap-2 transition"
              >
                {translationsSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />
                ) : (
                  <Save className="w-3.5 h-3.5 text-[#C6A15B]" />
                )}
                <span>{translationsSaving ? 'Saving...' : 'Save Dictionary'}</span>
              </button>
            </div>
          </div>

          {translationsErrorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{translationsErrorMsg}</span>
            </div>
          )}

          <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">
            {Object.entries(translations).map(([key, val]) => (
              <div key={key} className="bg-stone-50 p-4 rounded-2xl border border-stone-200 grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
                <span className="font-mono text-xs font-bold text-[#103C2E] truncate">{key}</span>
                <div>
                  <label className="text-[10px] text-stone-400 block uppercase font-bold">English</label>
                  <input
                    type="text"
                    value={val.en}
                    onChange={(e) => {
                      setTranslations(prev => ({ ...prev, [key]: { ...val, en: e.target.value } }));
                    }}
                    className="w-full px-3 py-1.5 bg-white border border-stone-200 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-stone-400 block uppercase font-bold">Hausa</label>
                  <input
                    type="text"
                    value={val.ha}
                    onChange={(e) => {
                      setTranslations(prev => ({ ...prev, [key]: { ...val, ha: e.target.value } }));
                    }}
                    className="w-full px-3 py-1.5 bg-white border border-stone-200 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-stone-400 block uppercase font-bold">Arabic (RTL)</label>
                  <input
                    type="text"
                    dir="rtl"
                    value={val.ar}
                    onChange={(e) => {
                      setTranslations(prev => ({ ...prev, [key]: { ...val, ar: e.target.value } }));
                    }}
                    className="w-full px-3 py-1.5 bg-white border border-stone-200 rounded-lg text-xs font-serif"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-Tab 3b: Permanent Local Media Storage Vault */}
      {settingsTab === 'storage' && (adminRole === 'Chief Administrator' || adminRole === 'Content Manager') && (
        <AdminMediaStorageVault />
      )}

      {/* Sub-Tab 4: Security & Session */}
      {settingsTab === 'security' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl shadow-sm border border-stone-200 p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-100 pb-4">
              <div>
                <h4 className="font-bold text-[#103C2E] text-base uppercase">Session, Two-Factor Auth &amp; Password Security</h4>
                <p className="text-xs text-stone-500">Live server-verified session parameters, credential rotation, Two-Factor Authentication (TOTP), and recovery codes.</p>
              </div>
              {adminRole === 'Chief Administrator' && (
                <button
                  onClick={() => setActiveTab('cybersecurity')}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase shadow flex items-center gap-2 cursor-pointer transition"
                >
                  <Shield className="w-4 h-4 text-emerald-300" />
                  <span>SET UP 2FA &amp; CYBERSECURITY SUITE</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-1">
                <span className="text-stone-400 text-[10px] uppercase font-bold block">Authenticated Account</span>
                <strong className="text-[#103C2E] text-sm block truncate">{email}</strong>
                <span className="text-emerald-700 font-semibold">{adminRole}</span>
              </div>

              <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-1">
                <span className="text-stone-400 text-[10px] uppercase font-bold block">Session Policy</span>
                <strong className="text-[#103C2E] text-sm block">
                  {sessionInfo?.rememberMe ? 'Remembered Browser (7-Day Max)' : 'Standard Session (8h Max)'}
                </strong>
                <span className="text-stone-500 font-medium tabular-nums">
                  Auto-expires after {Math.round((sessionInfo?.idleTimeoutMs || 1800000) / 60000)} mins idle
                </span>
              </div>

              <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-1">
                <span className="text-stone-400 text-[10px] uppercase font-bold block">Backup Recovery Codes</span>
                <strong className="text-[#103C2E] text-sm block tabular-nums">
                  {authenticatedUser.recoveryCodesRemaining} unused code(s)
                </strong>
                <button
                  type="button"
                  disabled={regeneratingCodes}
                  onClick={() => void handleRegenerateRecoveryCodes()}
                  className="text-xs font-bold text-[#103C2E] hover:underline cursor-pointer pt-0.5"
                >
                  {regeneratingCodes ? 'Generating...' : 'Regenerate 6 Recovery Codes'}
                </button>
              </div>
            </div>

            {/* Supabase PostgreSQL, Storage & Backups Single Source of Truth */}
            <div className="p-4 sm:p-5 bg-stone-50 rounded-2xl border border-stone-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-500 block">
                    Authoritative Backend Infrastructure &amp; Backups
                  </span>
                  <h5 className="font-bold text-sm text-[#103C2E] flex items-center gap-2">
                    <Database className="w-4 h-4 text-[#C6A15B]" />
                    <span>
                      {healthStatus?.database.reachable
                        ? `Connected: ${healthStatus.database.engine}`
                        : 'Supabase PostgreSQL & Storage Diagnostics'}
                    </span>
                  </h5>
                  <p className="text-xs text-stone-600 mt-0.5">
                    All CMS records, applications, election agents, reports, and uploaded files persist directly to Supabase PostgreSQL &amp; Storage.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={checkingHealth}
                    onClick={() => void loadSupabaseHealthAndBackups(true)}
                    className="bg-white hover:bg-stone-100 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                    <span>{checkingHealth ? 'Checking...' : 'Check Health'}</span>
                  </button>
                  {(adminRole === 'Chief Administrator' || adminRole === 'Content Manager') && (
                    <button
                      type="button"
                      disabled={cloudSyncing}
                      onClick={() => void handleCreateServerBackup()}
                      className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5 text-[#C6A15B]" />
                      <span>{cloudSyncing ? 'Working...' : 'Create Database Backup'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={cloudSyncing}
                    onClick={() => void handleDownloadBackupJson()}
                    className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C6A15B]" />
                    <span>Export Cache JSON</span>
                  </button>
                </div>
              </div>

              {healthStatus && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 bg-white rounded-xl border border-stone-200">
                    <span className="text-[10px] uppercase font-bold text-stone-400 block">PostgreSQL Database</span>
                    <strong className={healthStatus.database.reachable ? 'text-emerald-700' : 'text-rose-700'}>
                      {healthStatus.database.reachable ? 'Online & Reachable' : 'Unavailable / Degraded'}
                    </strong>
                    <span className="block text-[11px] text-stone-500 truncate mt-0.5">
                      {healthStatus.database.error || (healthStatus.database.hydrated ? 'Hydrated cleanly' : 'Pending hydration')}
                    </span>
                  </div>
                  <div className="p-3 bg-white rounded-xl border border-stone-200">
                    <span className="text-[10px] uppercase font-bold text-stone-400 block">Supabase Storage Buckets</span>
                    <strong className={healthStatus.storage.supabaseConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                      {healthStatus.storage.supabaseConfigured ? 'Connected' : healthStatus.storage.engine}
                    </strong>
                    <span className="block text-[11px] text-stone-500 truncate mt-0.5">
                      {healthStatus.storage.publicBucket} · {healthStatus.storage.privateBucket}
                    </span>
                  </div>
                  <div className="p-3 bg-white rounded-xl border border-stone-200">
                    <span className="text-[10px] uppercase font-bold text-stone-400 block">PostgreSQL Snapshots</span>
                    <strong className="text-[#103C2E] flex items-center gap-1">
                      <HardDrive className="w-3.5 h-3.5 text-[#C6A15B]" />
                      <span>{backupDashboard?.backups.length ?? healthStatus.backups?.count ?? 0} Snapshot(s)</span>
                    </strong>
                    <span className="block text-[11px] text-stone-500 truncate mt-0.5">
                      {backupDashboard?.schedule || healthStatus.backups?.schedule || 'Daily automated retention'}
                    </span>
                  </div>
                </div>
              )}

              {/* Scheduled Backup Integrity Check Bar */}
              {(adminRole === 'Chief Administrator' || adminRole === 'Content Manager') && (
                <div className="bg-white rounded-xl border border-stone-200 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Shield className="w-3.5 h-3.5 text-[#C6A15B] shrink-0" />
                      <span className="font-bold text-[#103C2E]">Daily SHA-256 Integrity Check</span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                          !integrityReport
                            ? 'bg-stone-100 text-stone-600 border-stone-200'
                            : integrityReport.status === 'HEALTHY'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : integrityReport.status === 'DEGRADED'
                            ? 'bg-rose-50 text-rose-800 border-rose-200'
                            : 'bg-stone-100 text-stone-600 border-stone-200'
                        }`}
                      >
                        {integrityReport ? integrityReport.status : 'Not checked yet'}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">
                      {integrityReport
                        ? `Last check ${integrityReport.checkedAt.replace('T', ' ').slice(0, 19)} · ${integrityReport.passedCount} passed, ${integrityReport.failedCount} failed (${integrityReport.triggeredBy})`
                        : 'Automatically verifies archived snapshot SHA-256 checksums every 24 hours.'}
                    </p>
                  </div>
                  {adminRole === 'Chief Administrator' && (
                    <button
                      type="button"
                      disabled={verifyingIntegrity}
                      onClick={() => void handleVerifyBackupIntegrity()}
                      className="px-3.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 disabled:opacity-60 disabled:cursor-not-allowed text-[#103C2E] border border-stone-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shrink-0 whitespace-nowrap"
                    >
                      {verifyingIntegrity ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                      )}
                      <span>{verifyingIntegrity ? 'Verifying...' : 'Verify All Integrity'}</span>
                    </button>
                  )}
                </div>
              )}

              {backupDashboard && backupDashboard.backups.length > 0 && (
                <div className="bg-white rounded-xl border border-stone-200 overflow-hidden">
                  <div className="px-3.5 py-2 bg-stone-100 text-[10px] font-bold uppercase text-stone-600 flex items-center justify-between">
                    <span>Server Backup History (PostgreSQL `portal_backups`)</span>
                    <span>{backupDashboard.backups.length} archived</span>
                  </div>
                  <div className="divide-y divide-stone-100 max-h-56 overflow-y-auto">
                    {backupDashboard.backups.map((b) => {
                      const checkItem = integrityReport?.results.find((r) => r.id === b.id);
                      return (
                      <div key={b.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#103C2E] truncate">{b.id}</span>
                            {checkItem && (
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                  checkItem.ok
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-rose-50 text-rose-800 border-rose-200'
                                }`}
                                title={checkItem.error || `SHA-256 matched (${checkItem.computedSha256?.slice(0, 12)}...)`}
                              >
                                {checkItem.ok ? 'SHA-256 OK' : 'CHECK FAILED'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-500">
                            {b.createdAt.replace('T', ' ').slice(0, 19)} · {(b.sizeBytes / 1024).toFixed(1)} KB · {b.trigger}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={downloadingBackupId === b.id}
                            onClick={() => void handleDownloadBackupZip(b.id)}
                            className="px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 disabled:opacity-60 disabled:cursor-not-allowed text-stone-700 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition"
                          >
                            {downloadingBackupId === b.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{downloadingBackupId === b.id ? 'ZIP...' : 'ZIP'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={cloudSyncing}
                            onClick={() => void handleRestoreServerBackup(b.id)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-700 text-emerald-800 hover:text-white border border-emerald-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            disabled={cloudSyncing}
                            onClick={() => void handleDeleteServerBackup(b.id)}
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 cursor-pointer"
                            title="Delete backup"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {cloudSyncMsg && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>{cloudSyncMsg}</span>
                </div>
              )}
              {cloudSyncErr && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{cloudSyncErr}</span>
                </div>
              )}
            </div>

            {pwdUpdateMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{pwdUpdateMsg}</span>
              </div>
            )}
            {pwdUpdateErr && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{pwdUpdateErr}</span>
              </div>
            )}

            {regeneratedCodes.length > 0 && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-950 uppercase">New One-Time Backup Recovery Codes (Store Offline)</span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(regeneratedCodes.join('\n'))}
                    className="text-xs font-bold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy All</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {regeneratedCodes.map(code => (
                    <div key={code} className="bg-white border border-amber-200 px-3 py-2 rounded-lg font-mono text-xs font-bold text-center text-stone-900 select-all">
                      {code}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleChangeOwnPassword} className="pt-2 border-t border-stone-100 space-y-4">
              <div className="flex items-center justify-between">
                <h5 className="font-bold text-sm text-[#103C2E] uppercase flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#C6A15B]" />
                  <span>Update Administrator Password</span>
                </h5>
                <button
                  type="button"
                  onClick={() => setShowSettingsPwd(!showSettingsPwd)}
                  className="text-xs font-semibold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {showSettingsPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showSettingsPwd ? 'Hide Passwords' : 'Show Passwords'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-700">Current Password</label>
                  <input
                    type={showSettingsPwd ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={currentPwdInput}
                    onChange={(e) => setCurrentPwdInput(e.target.value)}
                    placeholder="Current password"
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-700">New Strong Password</label>
                  <input
                    type={showSettingsPwd ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={newPwdInput}
                    onChange={(e) => setNewPwdInput(e.target.value)}
                    placeholder="10+ chars with Aa1!"
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-stone-700">Confirm New Password</label>
                  <input
                    type={showSettingsPwd ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPwdInput}
                    onChange={(e) => setConfirmPwdInput(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={pwdUpdating}
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase cursor-pointer inline-flex items-center gap-2 transition"
                >
                  {pwdUpdating && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />}
                  <span>{pwdUpdating ? 'Updating...' : 'Save New Password'}</span>
                </button>
              </div>
            </form>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-stone-200 p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <h4 className="font-bold text-[#103C2E] text-sm uppercase">Server Authentication Audit Trail</h4>
              <button
                type="button"
                onClick={() => void onRefreshSecurityData()}
                className="text-xs font-bold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-stone-100 text-stone-600 uppercase text-[10px]">
                    <th className="p-3">Time</th>
                    <th className="p-3">Account</th>
                    <th className="p-3">Event</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {serverAuditLogs.slice(0, 15).map(log => (
                    <tr key={log.id} className="hover:bg-stone-50">
                      <td className="p-3 font-mono text-[11px] text-stone-500 whitespace-nowrap">
                        {log.timestamp.replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="p-3 font-semibold text-[#103C2E]">{log.email}</td>
                      <td className="p-3 text-stone-800 font-medium">{log.action}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          log.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' :
                          log.status === 'WARNING' ? 'bg-amber-100 text-amber-800' :
                          'bg-rose-100 text-rose-800'
                        }`}>
                          {log.status}
                        </span>
                      </td>
                      <td className="p-3 text-stone-500">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeleteAdmin)}
        title="Revoke Administrator Account"
        itemName={pendingDeleteAdmin ? `${pendingDeleteAdmin.name} (${pendingDeleteAdmin.email})` : undefined}
        description="This permanently removes this administrator account from Supabase and revokes all active dashboard sessions."
        confirmLabel="Revoke Access"
        loading={Boolean(pendingDeleteAdmin && busyUserKey === `del:${pendingDeleteAdmin.id}`)}
        error={adminDeleteError}
        onCancel={() => {
          if (!busyUserKey) {
            setPendingDeleteAdmin(null);
            setAdminDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDeleteAdmin()}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(pendingBackupAction)}
        title={pendingBackupAction?.type === 'restore' ? 'Restore Database Snapshot' : 'Delete Backup Snapshot'}
        itemName={pendingBackupAction?.backupId}
        description={
          pendingBackupAction?.type === 'restore'
            ? 'This replaces current portal data with the selected snapshot. A safety pre-restore snapshot will be captured automatically before restoring.'
            : 'This permanently deletes the backup snapshot metadata and archive from PostgreSQL and storage.'
        }
        confirmLabel={pendingBackupAction?.type === 'restore' ? 'Restore Snapshot' : 'Delete Snapshot'}
        tone={pendingBackupAction?.type === 'restore' ? 'warning' : 'danger'}
        loading={cloudSyncing}
        error={backupModalError}
        onCancel={() => {
          if (!cloudSyncing) {
            setPendingBackupAction(null);
            setBackupModalError(null);
          }
        }}
        onConfirm={() => void executePendingBackupAction()}
      />
    </div>
  );
};
