import React, { useEffect, useState } from 'react';
import {
  AlertCircle, Check, CheckCircle2, Copy, Download, Eye, EyeOff, KeyRound, Plus, RefreshCw, Save, Shield, Trash2, Upload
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
  getCloudAdminUser,
  signInCloudAdmin,
  signOutCloudAdmin,
  subscribeCloudAdminAuth,
  syncElectionOverviewToFirestore,
  syncPortalBundleToFirestore
} from '../../utils/firestoreService';
import { rehydrateAllPendingAssets } from '../../utils/apiSync';
import { fetchAdminElectionOverviewApi, rehydrateAdminElectionApi } from '../../utils/electionApi';
import { mergeRecordsById, persistentStorage } from '../../utils/persistentStorage';
import { EmpowermentProgram, GalleryItem, LegislativeRecord, NewsArticle, PollingUnitAgentLink, Project, TownHallTopic } from '../../types';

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
  onLogLocalActivity,
  portalBundle
}) => {
  const email = authenticatedUser.email;
  const [cloudUser, setCloudUser] = useState(() => getCloudAdminUser());
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudSyncMsg, setCloudSyncMsg] = useState('');
  const [cloudSyncErr, setCloudSyncErr] = useState('');

  useEffect(() => {
    const unsub = subscribeCloudAdminAuth((u) => setCloudUser(u));
    return () => unsub();
  }, []);

  const handleConnectCloudAdmin = async () => {
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      const user = await signInCloudAdmin();
      setCloudUser(user);
      setCloudSyncMsg(`Connected Google Cloud Admin: ${user.email || 'Verified'}`);
      onLogLocalActivity('Connected Google Cloud Admin for Firestore & Storage backup');
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Unable to connect Google Cloud Admin account.');
    }
  };

  const handleDisconnectCloudAdmin = async () => {
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      await signOutCloudAdmin();
      setCloudUser(null);
      setCloudSyncMsg('Disconnected Google Cloud Admin session.');
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Unable to disconnect Google Cloud session.');
    }
  };

  const handleSyncPortalAndVaultNow = async () => {
    setCloudSyncing(true);
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      const vaultRes = await rehydrateAllPendingAssets();
      let cmsSynced = 0;
      let electionAgentsSynced = 0;

      if (portalBundle && getCloudAdminUser()?.emailVerified) {
        const cmsRes = await syncPortalBundleToFirestore(portalBundle);
        cmsSynced = cmsRes.syncedRecords;
      }

      if (adminRole === 'Chief Administrator') {
        try {
          const [overview, localElection] = await Promise.all([
            fetchAdminElectionOverviewApi(),
            persistentStorage.loadElectionSnapshot().catch(() => null),
          ]);
          const mergedAgents = mergeRecordsById(
            overview.agents || [],
            ((localElection?.agents || []) as PollingUnitAgentLink[])
          );
          await persistentStorage.saveElectionSnapshot({
            agents: mergedAgents,
            electionReports: overview.electionReports || [],
            incidents: overview.incidents || [],
            idCards: overview.idCards || [],
            ec8aDocuments: overview.ec8aDocuments || [],
            master: overview.master,
          });
          if (getCloudAdminUser()?.emailVerified) {
            await syncElectionOverviewToFirestore({ ...overview, agents: mergedAgents });
          }
          electionAgentsSynced = mergedAgents.length;
        } catch {
          // Keep vault/CMS sync non-blocking if election scope is unavailable
        }
      }

      setCloudSyncMsg(
        `Sync complete: ${vaultRes.synced} vault asset(s) synchronized${
          cmsSynced > 0 ? ` · ${cmsSynced} CMS record(s) backed up to Firestore` : ''
        }${electionAgentsSynced > 0 ? ` · ${electionAgentsSynced} election agent record(s) backed up` : ''}.`
      );
      onLogLocalActivity('Executed manual Portal, Election & Media Vault synchronization');
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Cloud synchronization failed.');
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
      a.download = `danmaje-persistent-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setCloudSyncMsg('Downloaded complete IndexedDB persistent backup snapshot (.json).');
      onLogLocalActivity('Exported complete persistent portal backup snapshot');
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Failed to export backup file.');
    }
  };

  const handleRestoreBackupJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setCloudSyncing(true);
    setCloudSyncErr('');
    setCloudSyncMsg('');
    try {
      const text = await file.text();
      const result = await persistentStorage.importBackupJson(text);
      const snap = await persistentStorage.loadElectionSnapshot().catch(() => null);
      if (snap && adminRole === 'Chief Administrator' && (snap.agents?.length || snap.electionReports?.length)) {
        try {
          await rehydrateAdminElectionApi({
            agents: (snap.agents || []) as PollingUnitAgentLink[],
            electionReports: snap.electionReports || [],
            incidents: snap.incidents || [],
            idCards: snap.idCards || [],
            ec8aDocuments: snap.ec8aDocuments || [],
          });
        } catch {
          // Server rehydrate best-effort; local IndexedDB state is already restored
        }
      }
      setCloudSyncMsg(
        `Backup restored cleanly: ${
          result.restoredKeys.length > 0 ? result.restoredKeys.join(', ') : 'IndexedDB snapshot'
        } (${(parsedCountSummary => parsedCountSummary)(
          snap?.agents?.length ? `${snap.agents.length} agent(s)` : 'all saved items'
        )}).`
      );
      onLogLocalActivity('Restored portal & election records from backup JSON');
    } catch (err) {
      setCloudSyncErr(err instanceof Error ? err.message : 'Invalid backup JSON file.');
    } finally {
      setCloudSyncing(false);
    }
  };

  // Stats local editor state
  const [editableStats, setEditableStats] = useState<ConstituencyStats>(stats);
  const [statsSaving, setStatsSaving] = useState(false);
  const [statsSavedMsg, setStatsSavedMsg] = useState(false);

  // Translations save state
  const [translationsSaving, setTranslationsSaving] = useState(false);
  const [translationsSavedMsg, setTranslationsSavedMsg] = useState(false);

  useEffect(() => {
    setEditableStats(stats);
  }, [stats]);

  const handleSaveStatsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatsSaving(true);
    const ok = await onSaveStats(editableStats);
    setStatsSaving(false);
    if (ok) {
      setStatsSavedMsg(true);
      setTimeout(() => setStatsSavedMsg(false), 3000);
    }
  };

  const handleSaveTranslationsClick = async () => {
    setTranslationsSaving(true);
    const ok = await onSaveTranslations(translations);
    setTranslationsSaving(false);
    if (ok) {
      setTranslationsSavedMsg(true);
      setTimeout(() => setTranslationsSavedMsg(false), 3000);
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
    setUsersError('');
    setUsersSuccess('');
    const strength = evaluatePasswordStrength(newAdminPassword);
    if (!strength.isValid) {
      setUsersError('Initial password must be at least 10 characters and include uppercase, lowercase, number, and symbol.');
      return;
    }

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
    }
  };

  const handleToggleAdminStatus = async (usr: AuthenticatedAdminUser) => {
    setUsersError('');
    setUsersSuccess('');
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
      await onRefreshSecurityData();
    } catch {
      setUsersError('Network error updating administrator status.');
    }
  };

  const handleUnlockAdmin = async (usr: AuthenticatedAdminUser) => {
    setUsersError('');
    setUsersSuccess('');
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
    }
  };

  const handleDeleteAdmin = async (usr: AuthenticatedAdminUser) => {
    setUsersError('');
    setUsersSuccess('');
    try {
      const res = await adminFetch(`/api/admin/users/${usr.id}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) {
        setUsersError(data.error || 'Unable to remove administrator.');
        return;
      }
      setUsersSuccess(`Revoked access for ${usr.email}.`);
      await onRefreshSecurityData();
    } catch {
      setUsersError('Network error revoking administrator access.');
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
                  className="bg-[#103C2E] text-white px-6 py-2 rounded-xl text-xs font-bold cursor-pointer uppercase shadow"
                >
                  Save Admin Account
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
                            disabled={usr.id === authenticatedUser.id}
                            onClick={() => void handleToggleAdminStatus(usr)}
                            className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                              usr.id === authenticatedUser.id ? 'opacity-70 cursor-default' : 'cursor-pointer'
                            } ${
                              usr.status === 'Active' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {usr.status}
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
                              onClick={() => void handleUnlockAdmin(usr)}
                              className="inline-flex items-center gap-1 bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white px-2.5 py-1.5 rounded-xl border border-amber-200 transition cursor-pointer text-xs font-bold uppercase"
                            >
                              Unlock
                            </button>
                          )}
                          {usr.id !== 'usr-1' && usr.id !== authenticatedUser.id && (
                            <button
                              onClick={() => void handleDeleteAdmin(usr)}
                              className="inline-flex items-center gap-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white px-2.5 py-1.5 rounded-xl border border-rose-200 transition-all shadow-xs cursor-pointer text-xs font-bold uppercase"
                              title="Revoke Admin"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Revoke</span>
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
        <form onSubmit={handleSaveStatsSubmit} className="bg-white rounded-3xl shadow-sm border border-stone-200 p-6 sm:p-8 space-y-6">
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

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={statsSaving}
              className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-bold text-xs uppercase shadow cursor-pointer flex items-center gap-2"
            >
              <Save className="w-4 h-4 text-[#C6A15B]" />
              <span>{statsSaving ? 'Saving...' : 'Save Statistics'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Sub-Tab 3: Multilingual Dictionary */}
      {settingsTab === 'translations' && (
        <div className="bg-white rounded-3xl shadow-sm border border-stone-200 p-6 sm:p-8 space-y-5">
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
                className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-5 py-2 rounded-xl font-bold text-xs uppercase shadow cursor-pointer flex items-center gap-2"
              >
                <Save className="w-3.5 h-3.5 text-[#C6A15B]" />
                <span>{translationsSaving ? 'Saving...' : 'Save Dictionary'}</span>
              </button>
            </div>
          </div>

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
          <div className="bg-white rounded-3xl shadow-sm border border-stone-200 p-6 sm:p-8 space-y-5">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-100 pb-4">
              <div>
                <h4 className="font-bold text-[#103C2E] text-base uppercase">Session &amp; Password Security</h4>
                <p className="text-xs text-stone-500">Live server-verified session parameters, credential rotation, and recovery codes.</p>
              </div>
              {adminRole === 'Chief Administrator' && (
                <button
                  onClick={() => setActiveTab('cybersecurity')}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase shadow flex items-center gap-2 cursor-pointer transition"
                >
                  <Shield className="w-4 h-4 text-emerald-300" />
                  <span>LAUNCH CYBERSECURITY SUITE</span>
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

            {/* Cloud Firestore & Vault Persistence Sync Control */}
            <div className="p-4 sm:p-5 bg-stone-50 rounded-2xl border border-stone-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] uppercase font-bold text-stone-500 block">
                    Cross-Deploy Cloud Backup &amp; Sync
                  </span>
                  <h5 className="font-bold text-sm text-[#103C2E]">
                    {cloudUser?.emailVerified
                      ? `Connected: ${cloudUser.email || cloudUser.uid}`
                      : 'Connect Google Admin for Permanent Cloud Sync'}
                  </h5>
                  <p className="text-xs text-stone-600 mt-0.5">
                    Backs up uploaded media binaries, vault metadata, and CMS records across serverless redeploys.
                  </p>
                </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {cloudUser?.emailVerified ? (
                      <>
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={() => void handleSyncPortalAndVaultNow()}
                          className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${cloudSyncing ? 'animate-spin' : ''}`} />
                          <span>{cloudSyncing ? 'Syncing...' : 'Sync Portal & Vault Now'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDisconnectCloudAdmin()}
                          className="bg-white hover:bg-stone-100 text-stone-700 border border-stone-300 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer"
                        >
                          Sign Out Cloud
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleConnectCloudAdmin()}
                          className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
                        >
                          Connect Google Admin
                        </button>
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={() => void handleSyncPortalAndVaultNow()}
                          className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                          <span>Sync Local Vault</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={cloudSyncing}
                      onClick={() => void handleDownloadBackupJson()}
                      className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[#C6A15B]" />
                      <span>Download Backup</span>
                    </button>
                    <label className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Restore Backup</span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={(e) => void handleRestoreBackupJson(e)}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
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
                  className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-5 py-2.5 rounded-xl font-bold text-xs uppercase cursor-pointer"
                >
                  {pwdUpdating ? 'Updating...' : 'Save New Password'}
                </button>
              </div>
            </form>
          </div>

          <div className="bg-white rounded-3xl shadow-sm border border-stone-200 p-6 sm:p-8 space-y-4">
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
    </div>
  );
};
