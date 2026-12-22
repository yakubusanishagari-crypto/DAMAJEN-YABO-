import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Award,
  BarChart3,
  CheckCircle,
  CheckCircle2,
  CheckSquare,
  FileCheck,
  FileText,
  Film,
  HardDrive,
  Landmark,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Settings,
  Shield,
  Users,
  X
} from 'lucide-react';
import {
  ApplicationStatus,
  ContactSubmission,
  ElectionReport,
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  PollingUnitAgentLink,
  ProgramApplication,
  Project,
  TownHallTopic
} from '../types';
import { ConstituencyStats } from '../App';
import { Language, Translations } from '../utils/i18n';
import { ApplicationSlipModal } from '../components/ApplicationSlipModal';
import { CongratulationOfferModal } from '../components/CongratulationOfferModal';
import { ElectionTab } from '../components/ElectionTab';
import { CybersecurityTab } from '../components/CybersecurityTab';
import { AdminAuthPortal } from '../components/AdminAuthPortal';
import {
  AdminRole,
  AuthAuditLogItem,
  AuthenticatedAdminUser,
  SessionInfo,
  adminFetch,
  purgeLegacyClientSecrets,
  registerSessionInvalidationHandler,
  setInMemoryAuthToken
} from '../utils/adminAuth';
import { AnalyticsStore, createZeroBaselineStore } from '../utils/analytics';
import { sanitizeGalleryList } from '../utils/youtube';
import { fetchAdminElectionOverviewApi, rehydrateAdminElectionApi } from '../utils/electionApi';
import {
  createAdminGallery,
  createAdminLegislative,
  createAdminNews,
  createAdminProgram,
  createAdminProject,
  deleteAdminApplication,
  deleteAdminContact,
  deleteAdminGallery,
  deleteAdminLegislative,
  deleteAdminNews,
  deleteAdminPetition,
  deleteAdminProgram,
  deleteAdminProject,
  deleteTownHallTopic,
  fetchAdminApplications,
  fetchAdminAnalytics,
  fetchAdminContacts,
  fetchAdminPetitions,
  fetchPublicPortalBootstrap,
  fetchTownHallTopics,
  resetAdminAnalytics,
  saveAdminStats,
  saveAdminTranslations,
  updateAdminApplication,
  updateAdminContact,
  updateAdminGallery,
  updateAdminNews,
  updateAdminPetition,
  updateAdminProgram,
  updateAdminProject,
  updateTownHallStatus
} from '../utils/apiSync';
import { DashboardTab, LocalActivityLog } from '../components/admin/types';
import { AdminOverviewTab } from '../components/admin/AdminOverviewTab';
import { AdminAnalyticsTab } from '../components/admin/AdminAnalyticsTab';
import { AdminProjectsTab } from '../components/admin/AdminProjectsTab';
import { AdminNewsTab } from '../components/admin/AdminNewsTab';
import { AdminLegislativeTab } from '../components/admin/AdminLegislativeTab';
import { AdminEmpowermentTab } from '../components/admin/AdminEmpowermentTab';
import { AdminApplicationsTab } from '../components/admin/AdminApplicationsTab';
import { AdminPetitionsTab } from '../components/admin/AdminPetitionsTab';
import { AdminGalleryTab } from '../components/admin/AdminGalleryTab';
import { AdminMediaStorageVault } from '../components/admin/AdminMediaStorageVault';
import { AdminEnquiriesTab } from '../components/admin/AdminEnquiriesTab';
import { AdminTownHallTab } from '../components/admin/AdminTownHallTab';
import { AdminSettingsTab } from '../components/admin/AdminSettingsTab';
import { DossierReviewModal } from '../components/admin/DossierReviewModal';
import { mergeRecordsById, persistentStorage } from '../utils/persistentStorage';
import {
  fetchElectionOverviewFromFirestore,
  getCloudAdminUser,
  syncElectionOverviewToFirestore,
  syncPortalBundleToFirestore
} from '../utils/firestoreService';

export type { DashboardTab };

interface Props {
  projects: Project[];
  setProjects: React.Dispatch<React.SetStateAction<Project[]>>;
  legislative: LegislativeRecord[];
  setLegislative: React.Dispatch<React.SetStateAction<LegislativeRecord[]>>;
  programs: EmpowermentProgram[];
  setPrograms: React.Dispatch<React.SetStateAction<EmpowermentProgram[]>>;
  news: NewsArticle[];
  setNews: React.Dispatch<React.SetStateAction<NewsArticle[]>>;
  gallery: GalleryItem[];
  setGallery: React.Dispatch<React.SetStateAction<GalleryItem[]>>;
  contacts: ContactSubmission[];
  setContacts: React.Dispatch<React.SetStateAction<ContactSubmission[]>>;
  agents: PollingUnitAgentLink[];
  setAgents: React.Dispatch<React.SetStateAction<PollingUnitAgentLink[]>>;
  electionReports: ElectionReport[];
  setElectionReports: React.Dispatch<React.SetStateAction<ElectionReport[]>>;
  translations: Translations;
  setTranslations: React.Dispatch<React.SetStateAction<Translations>>;
  stats: ConstituencyStats;
  setStats: React.Dispatch<React.SetStateAction<ConstituencyStats>>;
  currentLang: Language;
  onClose: () => void;
}

const getAllowedTabsForRole = (role: AdminRole): DashboardTab[] => {
  switch (role) {
    case 'Chief Administrator':
      return [
        'overview',
        'analytics',
        'projects',
        'news',
        'legislative',
        'empowerment',
        'applications',
        'petitions',
        'gallery',
        'storage',
        'enquiries',
        'townhall',
        'election',
        'cybersecurity',
        'settings'
      ];
    case 'Content Manager':
      return [
        'overview',
        'analytics',
        'projects',
        'news',
        'legislative',
        'empowerment',
        'gallery',
        'storage',
        'enquiries',
        'townhall',
        'settings'
      ];
    case 'News Editor':
      return ['overview', 'analytics', 'news', 'gallery', 'storage', 'enquiries', 'townhall'];
    case 'Projects Manager':
      return ['overview', 'analytics', 'projects', 'empowerment', 'applications', 'petitions', 'storage'];
    case 'Translation Manager':
      return ['overview', 'settings'];
    case 'Analytics Viewer':
      return ['overview', 'analytics'];
    default:
      return ['overview'];
  }
};

export const AdminDashboard: React.FC<Props> = ({
  projects,
  setProjects,
  legislative,
  setLegislative,
  programs,
  setPrograms,
  news,
  setNews,
  gallery,
  setGallery,
  contacts,
  setContacts,
  agents,
  setAgents,
  electionReports,
  setElectionReports,
  translations,
  setTranslations,
  stats,
  setStats,
  onClose
}) => {
  const [authenticatedUser, setAuthenticatedUser] = useState<AuthenticatedAdminUser | null>(null);
  const [sessionInfo, setSessionInfo] = useState<SessionInfo | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const isLoggedIn = Boolean(authenticatedUser);
  const email = authenticatedUser?.email || '';
  const adminRole: AdminRole = authenticatedUser?.role || 'Chief Administrator';
  const lastActivityRef = useRef<number>(Date.now());

  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'users' | 'stats' | 'translations' | 'storage' | 'security'>('security');
  const [cmsError, setCmsError] = useState<string | null>(null);

  // Server-backed applications, petitions, town hall & election alert state
  const [applications, setApplications] = useState<ProgramApplication[]>([]);
  const [petitions, setPetitions] = useState<ProgramApplication[]>([]);
  const [townHallTopics, setTownHallTopics] = useState<TownHallTopic[]>([]);
  const [openElectionIncidents, setOpenElectionIncidents] = useState(0);

  // Review & Modal State
  const [reviewTarget, setReviewTarget] = useState<{ record: ProgramApplication; isPetition: boolean } | null>(null);
  const [slipModalApp, setSlipModalApp] = useState<ProgramApplication | null>(null);
  const [offerModalApp, setOfferModalApp] = useState<ProgramApplication | null>(null);

  // Server-backed Admin Users & Audit Logs State
  const [adminUsers, setAdminUsers] = useState<AuthenticatedAdminUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [serverAuditLogs, setServerAuditLogs] = useState<AuthAuditLogItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<LocalActivityLog[]>([]);

  const recordLocalActivity = useCallback(
    (action: string) => {
      setActivityLogs(prev => [
        {
          id: `log-${Date.now()}`,
          user: email,
          action,
          timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
          role: adminRole
        },
        ...prev
      ]);
    },
    [email, adminRole]
  );

  const persistCmsSnapshot = useCallback(
    (patch: {
      projects?: Project[];
      legislative?: LegislativeRecord[];
      programs?: EmpowermentProgram[];
      news?: NewsArticle[];
      gallery?: GalleryItem[];
      stats?: ConstituencyStats;
      translations?: Translations;
    }) => {
      const nextProjects = patch.projects ?? projects;
      const nextLegislative = patch.legislative ?? legislative;
      const nextPrograms = patch.programs ?? programs;
      const nextNews = patch.news ?? news;
      const nextGallery = patch.gallery ?? gallery;
      const nextStats = patch.stats ?? stats;
      const nextTranslations = patch.translations ?? translations;

      void persistentStorage.savePortalSnapshot({
        projects: nextProjects,
        legislative: nextLegislative,
        programs: nextPrograms,
        news: nextNews,
        gallery: nextGallery,
        stats: nextStats,
        translations: nextTranslations as unknown as Record<string, unknown>,
        lastLocalMutationAt: new Date().toISOString(),
      });

      if (getCloudAdminUser()?.emailVerified) {
        void syncPortalBundleToFirestore({
          projects: nextProjects,
          legislative: nextLegislative,
          programs: nextPrograms,
          news: nextNews,
          gallery: nextGallery,
          townHallTopics,
          stats: nextStats,
          translations: nextTranslations,
        }).catch(() => undefined);
      }
    },
    [projects, legislative, programs, news, gallery, townHallTopics, stats, translations]
  );

  // Server-Synced Analytics State
  const [analyticsStore, setAnalyticsStore] = useState<AnalyticsStore>(() => createZeroBaselineStore());
  const [analyticsRefreshing, setAnalyticsRefreshing] = useState(false);

  const syncServerAnalytics = useCallback(async () => {
    if (!authenticatedUser) return;
    setAnalyticsRefreshing(true);
    try {
      const serverData = await fetchAdminAnalytics();
      setAnalyticsStore(serverData);
    } catch {
      // Retain existing state if transient error
    } finally {
      setAnalyticsRefreshing(false);
    }
  }, [authenticatedUser]);

  const handleRefreshAnalytics = () => {
    void syncServerAnalytics();
  };

  useEffect(() => {
    if (!authenticatedUser) return;
    void syncServerAnalytics();
    const interval = setInterval(() => {
      if (activeTab === 'analytics' || activeTab === 'overview') {
        void syncServerAnalytics();
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [authenticatedUser, activeTab, syncServerAnalytics]);

  const handleResetAnalytics = async () => {
    setCmsError(null);
    try {
      const fresh = await resetAdminAnalytics();
      setAnalyticsStore(fresh);
      recordLocalActivity('Reset server portal analytics baseline to zero');
    } catch (err: any) {
      setCmsError(err?.message || 'Unable to reset analytics baseline.');
    }
  };

  // Fetch security logs, users, and role-scoped CMS data from backend
  const fetchServerSecurityData = useCallback(async () => {
    if (!authenticatedUser) return;
    try {
      const logsRes = await adminFetch('/api/admin/auth/audit-logs');
      if (logsRes.ok) {
        const logsData = await logsRes.json();
        if (Array.isArray(logsData)) setServerAuditLogs(logsData);
      }

      if (authenticatedUser.role === 'Chief Administrator') {
        setUsersLoading(true);
        const usersRes = await adminFetch('/api/admin/users');
        if (usersRes.ok) {
          const usersData = await usersRes.json();
          if (Array.isArray(usersData)) setAdminUsers(usersData);
        }
        setUsersLoading(false);
      }
    } catch {
      setUsersLoading(false);
    }
  }, [authenticatedUser]);

  const syncApplications = useCallback(async () => {
    try {
      const data = await fetchAdminApplications();
      setApplications(data);
    } catch (err: any) {
      setCmsError(err?.message || 'Unable to sync applications from server.');
    }
  }, []);

  const syncPetitions = useCallback(async () => {
    try {
      const data = await fetchAdminPetitions();
      setPetitions(data);
    } catch (err: any) {
      setCmsError(err?.message || 'Unable to sync petitions from server.');
    }
  }, []);

  const syncContacts = useCallback(async () => {
    try {
      const data = await fetchAdminContacts();
      setContacts(data);
    } catch (err: any) {
      setCmsError(err?.message || 'Unable to sync enquiries from server.');
    }
  }, [setContacts]);

  const syncTownHallTopics = useCallback(async () => {
    try {
      const data = await fetchTownHallTopics();
      setTownHallTopics(data);
    } catch (err: any) {
      setCmsError(err?.message || 'Unable to sync Town Hall proposals from server.');
    }
  }, []);

  const syncRoleScopedWorkspace = useCallback(
    async (user: AuthenticatedAdminUser) => {
      try {
        const bootstrap = await fetchPublicPortalBootstrap();
        if (bootstrap.stats) setStats(bootstrap.stats);
        if (bootstrap.translations) setTranslations(bootstrap.translations);
        if (bootstrap.projects) setProjects(bootstrap.projects);
        if (bootstrap.legislative) setLegislative(bootstrap.legislative);
        if (bootstrap.programs) setPrograms(bootstrap.programs);
        if (bootstrap.news) setNews(bootstrap.news);
        if (bootstrap.gallery) setGallery(bootstrap.gallery);
      } catch {
        // Public bootstrap failure handled individually below
      }

      if (['Chief Administrator', 'Content Manager', 'News Editor'].includes(user.role)) {
        try {
          const [contactRows, topicRows] = await Promise.all([
            fetchAdminContacts(),
            fetchTownHallTopics()
          ]);
          setContacts(contactRows);
          setTownHallTopics(topicRows);
        } catch {
          const cachedAdmin = await persistentStorage.loadAdminRecordsSnapshot().catch(() => null);
          if (cachedAdmin) {
            if (Array.isArray(cachedAdmin.contacts) && cachedAdmin.contacts.length > 0) {
              setContacts(cachedAdmin.contacts as ContactSubmission[]);
            }
            if (Array.isArray(cachedAdmin.townHallTopics) && cachedAdmin.townHallTopics.length > 0) {
              setTownHallTopics(cachedAdmin.townHallTopics as TownHallTopic[]);
            }
          }
        }
      }

      if (['Chief Administrator', 'Content Manager', 'Projects Manager'].includes(user.role)) {
        try {
          const [appRows, petRows] = await Promise.all([
            fetchAdminApplications(),
            fetchAdminPetitions()
          ]);
          setApplications(appRows);
          setPetitions(petRows);
        } catch {
          const cachedAdmin = await persistentStorage.loadAdminRecordsSnapshot().catch(() => null);
          if (cachedAdmin) {
            if (Array.isArray(cachedAdmin.applications) && cachedAdmin.applications.length > 0) {
              setApplications(cachedAdmin.applications as ProgramApplication[]);
            }
            if (Array.isArray(cachedAdmin.petitions) && cachedAdmin.petitions.length > 0) {
              setPetitions(cachedAdmin.petitions as ProgramApplication[]);
            }
          }
        }
      }

      if (getAllowedTabsForRole(user.role).includes('election')) {
        try {
          const [electionData, localSnap, cloudSnap] = await Promise.all([
            fetchAdminElectionOverviewApi(),
            persistentStorage.loadElectionSnapshot().catch(() => null),
            getCloudAdminUser()?.emailVerified ? fetchElectionOverviewFromFirestore().catch(() => null) : Promise.resolve(null),
          ]);

          const localAgents = (localSnap?.agents || []) as PollingUnitAgentLink[];
          const cloudAgents = (cloudSnap?.agents || []) as PollingUnitAgentLink[];
          const combinedAgents = mergeRecordsById(localAgents, cloudAgents);
          const srvAgentIds = new Set((electionData.agents || []).map(a => a.id));
          const missingAgents = combinedAgents.filter(a => a.id && !srvAgentIds.has(a.id));
          const agentsNeedingPwd = combinedAgents.filter(a => {
            const srv = (electionData.agents || []).find(s => s.id === a.id);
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
          const srvReportIds = new Set((electionData.electionReports || []).map(r => r.id));
          const missingReports = mergeRecordsById(localReports, cloudReports).filter(r => r.id && !srvReportIds.has(r.id));

          const localIncidents = (localSnap?.incidents || []) as Array<Record<string, any> & { id: string }>;
          const cloudIncidents = (cloudSnap?.incidents || []) as Array<Record<string, any> & { id: string }>;
          const srvIncidentIds = new Set((electionData.incidents || []).map(i => i.id));
          const missingIncidents = mergeRecordsById(localIncidents, cloudIncidents).filter(i => i.id && !srvIncidentIds.has(i.id));

          let effective = electionData;
          if (missingAgents.length > 0 || agentsNeedingPwd.length > 0 || missingReports.length > 0 || missingIncidents.length > 0) {
            try {
              const rehydrated = await rehydrateAdminElectionApi({
                agents: [...missingAgents, ...agentsNeedingPwd],
                electionReports: missingReports,
                incidents: missingIncidents,
                idCards: (localSnap?.idCards || cloudSnap?.idCards || []) as Array<Record<string, any>>,
                ec8aDocuments: (localSnap?.ec8aDocuments || []) as Array<Record<string, any>>,
              });
              effective = {
                ...electionData,
                agents: rehydrated.agents,
                electionReports: rehydrated.electionReports,
                incidents: rehydrated.incidents,
                idCards: rehydrated.idCards,
                ec8aDocuments: rehydrated.ec8aDocuments,
                analytics: rehydrated.analytics,
              };
            } catch {
              // Continue with server payload + local merge
            }
          }

          const mergedAgents = mergeRecordsById(effective.agents || [], localAgents);
          setAgents(mergedAgents);
          setElectionReports(effective.electionReports || []);
          setOpenElectionIncidents((effective.incidents || []).filter(i => i.status === 'OPEN').length);

          await persistentStorage.saveElectionSnapshot({
            agents: mergedAgents,
            electionReports: effective.electionReports || [],
            incidents: effective.incidents || [],
            idCards: effective.idCards || [],
            ec8aDocuments: effective.ec8aDocuments || [],
            master: effective.master,
          });

          if (getCloudAdminUser()?.emailVerified) {
            void syncElectionOverviewToFirestore({
              ...effective,
              agents: mergedAgents,
            }).catch(() => undefined);
          }
        } catch {
          const cachedElection = await persistentStorage.loadElectionSnapshot().catch(() => null);
          if (cachedElection) {
            if (Array.isArray(cachedElection.agents) && cachedElection.agents.length > 0) {
              setAgents(cachedElection.agents as PollingUnitAgentLink[]);
            }
            if (Array.isArray(cachedElection.electionReports) && cachedElection.electionReports.length > 0) {
              setElectionReports(cachedElection.electionReports as ElectionReport[]);
            }
          }
        }
      }
    },
    [setStats, setTranslations, setProjects, setLegislative, setPrograms, setNews, setGallery, setContacts, setAgents, setElectionReports]
  );

  // Logout & Session Lifecycle
  const handleLogout = useCallback(async (noticeMessage?: string) => {
    try {
      await adminFetch('/api/admin/auth/logout', { method: 'POST' });
    } catch {}
    setInMemoryAuthToken(null);
    setAuthenticatedUser(null);
    setSessionInfo(null);
    setAdminUsers([]);
    setServerAuditLogs([]);
    setCmsError(null);
    setAuthNotice(noticeMessage || 'You have signed out securely.');
  }, []);

  const handleAuthenticated = useCallback(
    (user: AuthenticatedAdminUser, token: string, info: SessionInfo) => {
      setInMemoryAuthToken(token);
      setAuthenticatedUser(user);
      setSessionInfo(info);
      setAuthNotice(null);
      setCmsError(null);
      lastActivityRef.current = Date.now();
      if (user.role === 'Chief Administrator') {
        setSettingsTab('users');
      } else if (user.role === 'Translation Manager') {
        setSettingsTab('translations');
      } else {
        setSettingsTab('security');
      }
      setActiveTab('overview');
      syncRoleScopedWorkspace(user);
    },
    [syncRoleScopedWorkspace]
  );

  useEffect(() => {
    purgeLegacyClientSecrets();
  }, []);

  // Automatically mirror authenticated admin queues & analytics into persistent IndexedDB storage
  useEffect(() => {
    if (!authenticatedUser) return;
    if (
      contacts.length === 0 &&
      applications.length === 0 &&
      petitions.length === 0 &&
      townHallTopics.length === 0 &&
      (analyticsStore?.totalPageViews || 0) === 0
    ) {
      return;
    }
    void persistentStorage
      .saveAdminRecordsSnapshot({
        contacts,
        applications,
        petitions,
        townHallTopics,
        analytics: analyticsStore as unknown as Record<string, unknown>,
      })
      .catch(() => undefined);
  }, [authenticatedUser, contacts, applications, petitions, townHallTopics, analyticsStore]);

  useEffect(() => {
    if (!authenticatedUser) {
      registerSessionInvalidationHandler(null);
      return;
    }

    registerSessionInvalidationHandler(reason => {
      setInMemoryAuthToken(null);
      setAuthenticatedUser(null);
      setSessionInfo(null);
      setAuthNotice(
        reason === 'PASSWORD_CHANGE_REQUIRED'
          ? 'Mandatory credential update is required before accessing the dashboard.'
          : 'Your administrator session expired or was revoked. Please sign in again.'
      );
    });

    fetchServerSecurityData();

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('mousedown', bumpActivity);
    window.addEventListener('keydown', bumpActivity);
    window.addEventListener('click', bumpActivity);
    window.addEventListener('touchstart', bumpActivity);

    const guardTimer = setInterval(() => {
      const now = Date.now();
      const idleLimit = sessionInfo?.idleTimeoutMs || 30 * 60 * 1000;
      const maxExpiry = sessionInfo?.expiresAt || Infinity;
      if (now - lastActivityRef.current > idleLimit) {
        handleLogout('Session automatically closed after inactivity timeout. Please sign in again.');
      } else if (now > maxExpiry) {
        handleLogout('Your session reached its maximum lifetime. Please sign in again.');
      }
    }, 15000);

    return () => {
      registerSessionInvalidationHandler(null);
      window.removeEventListener('mousedown', bumpActivity);
      window.removeEventListener('keydown', bumpActivity);
      window.removeEventListener('click', bumpActivity);
      window.removeEventListener('touchstart', bumpActivity);
      clearInterval(guardTimer);
    };
  }, [authenticatedUser, sessionInfo, fetchServerSecurityData, handleLogout]);

  // Refresh role-scoped queues when switching tabs + 15s live polling / window focus sync
  useEffect(() => {
    if (!authenticatedUser) return;
    if (activeTab === 'applications') {
      void syncApplications();
    } else if (activeTab === 'petitions') {
      void syncPetitions();
    } else if (activeTab === 'enquiries') {
      void syncContacts();
    } else if (activeTab === 'townhall') {
      void syncTownHallTopics();
    } else if (activeTab === 'analytics' || activeTab === 'overview') {
      void syncServerAnalytics();
      void syncRoleScopedWorkspace(authenticatedUser);
    }
  }, [activeTab, authenticatedUser, syncApplications, syncPetitions, syncContacts, syncTownHallTopics, syncServerAnalytics, syncRoleScopedWorkspace]);

  useEffect(() => {
    if (!authenticatedUser) return;
    const interval = setInterval(() => {
      void syncRoleScopedWorkspace(authenticatedUser);
    }, 15000);
    const onFocus = () => void syncRoleScopedWorkspace(authenticatedUser);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [authenticatedUser, syncRoleScopedWorkspace]);

  const allowedTabs = getAllowedTabsForRole(adminRole);

  useEffect(() => {
    if (authenticatedUser && !allowedTabs.includes(activeTab)) {
      setActiveTab('overview');
    }
  }, [authenticatedUser, activeTab, allowedTabs]);

  // ==================== SERVER-SYNCED CRUD HANDLERS ====================

  // Projects
  const handleCreateProject = async (payload: Omit<Project, 'id'>): Promise<boolean> => {
    setCmsError(null);
    try {
      const newRecord = await createAdminProject({
        ...payload,
        id: `proj-${Date.now()}`
      });
      const updated = [newRecord, ...projects];
      setProjects(updated);
      persistCmsSnapshot({ projects: updated });
      recordLocalActivity(`Created new project: ${newRecord.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to save project.');
      return false;
    }
  };

  const handleUpdateProject = async (project: Project): Promise<boolean> => {
    setCmsError(null);
    try {
      const updatedRecord = await updateAdminProject(project.id, project);
      const updated = projects.map(p => (p.id === updatedRecord.id ? updatedRecord : p));
      setProjects(updated);
      persistCmsSnapshot({ projects: updated });
      recordLocalActivity(`Updated project: ${updatedRecord.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update project.');
      return false;
    }
  };

  const handleDeleteProject = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminProject(id);
      const updated = projects.filter(p => p.id !== id);
      setProjects(updated);
      persistCmsSnapshot({ projects: updated });
      recordLocalActivity(`Deleted project #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete project.');
    }
  };

  // News
  const handleCreateNews = async (payload: Omit<NewsArticle, 'id'>): Promise<boolean> => {
    setCmsError(null);
    try {
      const created = await createAdminNews({
        ...payload,
        id: `news-${Date.now()}`
      });
      const updated = [created, ...news];
      setNews(updated);
      persistCmsSnapshot({ news: updated });
      recordLocalActivity(`Published news article: ${created.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to publish news article.');
      return false;
    }
  };

  const handleUpdateNews = async (article: NewsArticle): Promise<boolean> => {
    setCmsError(null);
    try {
      const updatedRecord = await updateAdminNews(article.id, article);
      const updated = news.map(n => (n.id === updatedRecord.id ? updatedRecord : n));
      setNews(updated);
      persistCmsSnapshot({ news: updated });
      recordLocalActivity(`Updated news article: ${updatedRecord.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update news article.');
      return false;
    }
  };

  const handleDeleteNews = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminNews(id);
      const updated = news.filter(n => n.id !== id);
      setNews(updated);
      persistCmsSnapshot({ news: updated });
      recordLocalActivity(`Deleted news article #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete news article.');
    }
  };

  // Legislative
  const handleCreateLegislative = async (payload: Omit<LegislativeRecord, 'id'>): Promise<boolean> => {
    setCmsError(null);
    try {
      const created = await createAdminLegislative({
        ...payload,
        id: `leg-${Date.now()}`
      });
      const updated = [created, ...legislative];
      setLegislative(updated);
      persistCmsSnapshot({ legislative: updated });
      recordLocalActivity(`Added legislative record: ${created.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to create legislative record.');
      return false;
    }
  };

  const handleDeleteLegislative = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminLegislative(id);
      const updated = legislative.filter(l => l.id !== id);
      setLegislative(updated);
      persistCmsSnapshot({ legislative: updated });
      recordLocalActivity(`Deleted legislative record #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete legislative record.');
    }
  };

  // Empowerment Programs
  const handleCreateProgram = async (payload: Omit<EmpowermentProgram, 'id'>): Promise<boolean> => {
    setCmsError(null);
    try {
      const created = await createAdminProgram({
        ...payload,
        id: `prog-${Date.now()}`
      });
      const updated = [created, ...programs];
      setPrograms(updated);
      persistCmsSnapshot({ programs: updated });
      recordLocalActivity(`Created empowerment programme: ${created.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to create empowerment programme.');
      return false;
    }
  };

  const handleToggleProgramPublish = async (prog: EmpowermentProgram): Promise<void> => {
    setCmsError(null);
    try {
      const updatedRecord = await updateAdminProgram(prog.id, {
        ...prog,
        isPublished: prog.isPublished === false
      });
      const updated = programs.map(p => (p.id === updatedRecord.id ? updatedRecord : p));
      setPrograms(updated);
      persistCmsSnapshot({ programs: updated });
      recordLocalActivity(
        `${updatedRecord.isPublished === false ? 'Unpublished' : 'Published'} programme: ${updatedRecord.title}`
      );
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update programme visibility.');
    }
  };

  const handleToggleProgramStatus = async (prog: EmpowermentProgram): Promise<void> => {
    setCmsError(null);
    const nextStatus = prog.status === 'Active' ? 'Closed' : 'Active';
    try {
      const updatedRecord = await updateAdminProgram(prog.id, {
        ...prog,
        status: nextStatus
      });
      const updated = programs.map(p => (p.id === updatedRecord.id ? updatedRecord : p));
      setPrograms(updated);
      persistCmsSnapshot({ programs: updated });
      recordLocalActivity(`Changed status for ${updatedRecord.title} to ${nextStatus}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to toggle programme status.');
    }
  };

  const handleDeleteProgram = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminProgram(id);
      const updated = programs.filter(p => p.id !== id);
      setPrograms(updated);
      persistCmsSnapshot({ programs: updated });
      recordLocalActivity(`Deleted empowerment programme #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete empowerment programme.');
    }
  };

  // Applications & Petitions Review
  const handleCommitDossierDecision = async (
    id: string,
    newStage: ApplicationStatus,
    internalNote: string,
    publicFeedback: string,
    awardPackage?: string
  ): Promise<void> => {
    if (!reviewTarget) return;
    setCmsError(null);
    const target = reviewTarget.record;
    const now = new Date();
    const timeStr = `${now.toISOString().split('T')[0]} ${now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    })}`;
    const baseTimeline = target.timeline || [
      {
        stage: 'SUBMITTED' as ApplicationStatus,
        timestamp: `${target.date} 09:00 AM`,
        title: reviewTarget.isPetition ? 'Petition Received' : 'Application Received',
        note: reviewTarget.isPetition
          ? 'Petition logged into constituency petition docket'
          : 'Application logged into constituency portal database',
        actor: 'Citizen Portal'
      }
    ];
    const nextRecord: ProgramApplication = {
      ...target,
      status: newStage,
      currentStage: newStage,
      awardGrantPackage: awardPackage || target.awardGrantPackage,
      notes: internalNote,
      publicFeedback,
      timeline: [
        ...baseTimeline,
        {
          stage: newStage,
          timestamp: timeStr,
          title: `Stage transitioned to ${newStage}`,
          note: publicFeedback || internalNote || `Stage updated by ${adminRole}`,
          actor: adminRole
        }
      ]
    };

    try {
      if (reviewTarget.isPetition) {
        const saved = await updateAdminPetition(id, nextRecord);
        setPetitions(prev => prev.map(p => (p.id === id ? saved : p)));
        recordLocalActivity(`Updated petition stage for #${id} to ${newStage}`);
      } else {
        const saved = await updateAdminApplication(id, nextRecord);
        setApplications(prev => prev.map(a => (a.id === id ? saved : a)));
        recordLocalActivity(`Updated application stage for #${id} to ${newStage}`);
      }
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to save dossier review decision.');
    }
  };

  const handleDeleteApp = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminApplication(id);
      setApplications(prev => prev.filter(a => a.id !== id));
      if (reviewTarget?.record.id === id) setReviewTarget(null);
      recordLocalActivity(`Deleted application #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete application.');
    }
  };

  const handleDeletePetition = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminPetition(id);
      setPetitions(prev => prev.filter(p => p.id !== id));
      if (reviewTarget?.record.id === id) setReviewTarget(null);
      recordLocalActivity(`Deleted petition #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete petition.');
    }
  };

  // Gallery & Video
  const handleCreateMedia = async (payload: Omit<GalleryItem, 'id'>): Promise<boolean> => {
    setCmsError(null);
    try {
      const created = await createAdminGallery({
        ...payload,
        id: `gal-${Date.now()}`
      });
      let updated = [created, ...gallery];
      if (created.showOnHomepage) {
        const previousFeatured = gallery.filter(item => item.showOnHomepage && item.id !== created.id);
        await Promise.all(
          previousFeatured.map(item => updateAdminGallery(item.id, { ...item, showOnHomepage: false }))
        );
        updated = updated.map(item =>
          item.id === created.id ? created : { ...item, showOnHomepage: false }
        );
      }
      setGallery(updated);
      persistCmsSnapshot({ gallery: updated });
      recordLocalActivity(
        `Uploaded ${created.type === 'video' ? 'video' : 'photograph'}: ${created.title}`
      );
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to upload media item.');
      return false;
    }
  };

  const handleUpdateMedia = async (item: GalleryItem): Promise<boolean> => {
    setCmsError(null);
    try {
      const saved = await updateAdminGallery(item.id, item);
      let updated = gallery.map(g => (g.id === saved.id ? saved : g));
      if (saved.showOnHomepage) {
        const previousFeatured = gallery.filter(g => g.showOnHomepage && g.id !== saved.id);
        await Promise.all(
          previousFeatured.map(g => updateAdminGallery(g.id, { ...g, showOnHomepage: false }))
        );
        updated = updated.map(g =>
          g.id === saved.id ? saved : { ...g, showOnHomepage: false }
        );
      }
      setGallery(updated);
      persistCmsSnapshot({ gallery: updated });
      recordLocalActivity(`Updated media item: ${saved.title}`);
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update media item.');
      return false;
    }
  };

  const handleDeleteMedia = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminGallery(id);
      const updated = gallery.filter(g => g.id !== id);
      setGallery(updated);
      persistCmsSnapshot({ gallery: updated });
      recordLocalActivity(`Deleted media item #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete media item.');
    }
  };

  const handleSetHomepageFeaturedVideo = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      const itemsToUpdate = gallery.filter(
        item => (item.id === id && !item.showOnHomepage) || (item.id !== id && item.showOnHomepage)
      );
      await Promise.all(
        itemsToUpdate.map(item =>
          updateAdminGallery(item.id, { ...item, showOnHomepage: item.id === id })
        )
      );
      const updated = gallery.map(item => ({
        ...item,
        showOnHomepage: item.id === id
      }));
      setGallery(updated);
      persistCmsSnapshot({ gallery: updated });
      recordLocalActivity(`Selected video #${id} as the featured homepage broadcast`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update homepage featured video.');
    }
  };

  const handleResyncAllThumbnails = async (): Promise<void> => {
    setCmsError(null);
    try {
      const sanitized = sanitizeGalleryList(gallery);
      const changed = sanitized.filter((item, idx) => item.imageUrl !== gallery[idx]?.imageUrl);
      await Promise.all(changed.map(item => updateAdminGallery(item.id, item)));
      setGallery(sanitized);
      persistCmsSnapshot({ gallery: sanitized });
      recordLocalActivity('Sanitized and resynced all video thumbnails with authentic YouTube images');
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to resync video thumbnails.');
    }
  };

  // Enquiries / Contacts
  const handleUpdateEnquiryStatus = async (
    id: string,
    status: ContactSubmission['status']
  ): Promise<void> => {
    setCmsError(null);
    try {
      const updatedRecord = await updateAdminContact(id, { status });
      const updated = contacts.map(c => (c.id === id ? updatedRecord : c));
      setContacts(updated);
      recordLocalActivity(`Marked enquiry #${id} as ${status}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update enquiry status.');
    }
  };

  const handleDeleteEnquiry = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteAdminContact(id);
      const updated = contacts.filter(c => c.id !== id);
      setContacts(updated);
      recordLocalActivity(`Deleted enquiry #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete enquiry.');
    }
  };

  // Town Hall Moderation
  const handleUpdateTownHallStatus = async (
    id: string,
    status: TownHallTopic['status']
  ): Promise<void> => {
    setCmsError(null);
    try {
      const updatedRecord = await updateTownHallStatus(id, status);
      setTownHallTopics(prev => prev.map(t => (t.id === id ? updatedRecord : t)));
      recordLocalActivity(`Updated Town Hall proposal #${id} status to ${status}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to update Town Hall proposal status.');
    }
  };

  const handleDeleteTownHallTopic = async (id: string): Promise<void> => {
    setCmsError(null);
    try {
      await deleteTownHallTopic(id);
      setTownHallTopics(prev => prev.filter(t => t.id !== id));
      recordLocalActivity(`Deleted Town Hall proposal #${id}`);
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to delete Town Hall proposal.');
    }
  };

  // Headline Stats & Translations
  const handleSaveStats = async (nextStats: ConstituencyStats): Promise<boolean> => {
    setCmsError(null);
    try {
      const saved = await saveAdminStats(nextStats);
      setStats(saved);
      persistCmsSnapshot({ stats: saved });
      recordLocalActivity('Updated public constituency headline statistics');
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to save headline statistics.');
      return false;
    }
  };

  const handleSaveTranslations = async (nextTranslations: Translations): Promise<boolean> => {
    setCmsError(null);
    try {
      const saved = await saveAdminTranslations(nextTranslations);
      setTranslations(saved);
      persistCmsSnapshot({ translations: saved });
      recordLocalActivity('Saved multilingual translations dictionary');
      return true;
    } catch (err: any) {
      setCmsError(err?.message || 'Failed to save translations dictionary.');
      return false;
    }
  };

  // Sidebar Navigation
  const allNavItems: { id: DashboardTab; label: string; icon: any; count?: number }[] = [
    { id: 'overview', label: '1. SYSTEM OVERVIEW', icon: Activity },
    { id: 'analytics', label: '2. VISITORS ANALYTICS', icon: BarChart3 },
    { id: 'projects', label: '3. PROJECTS', icon: Award, count: projects.length },
    { id: 'news', label: '4. NEWS & PRESS', icon: FileText, count: news.length },
    { id: 'legislative', label: '5. LEGISLATIVE', icon: Landmark, count: legislative.length },
    { id: 'empowerment', label: '6. EMPOWERMENT', icon: Users, count: programs.length },
    { id: 'applications', label: '7. APPLICATIONS', icon: CheckCircle2, count: applications.length },
    { id: 'petitions', label: '8. PETITIONS & TICKETS', icon: FileCheck, count: petitions.length },
    { id: 'gallery', label: '9. PHOTOS & VIDEOS', icon: Film, count: gallery.length },
    { id: 'storage', label: '9B. MEDIA STORAGE VAULT', icon: HardDrive },
    { id: 'enquiries', label: '10. ENQUIRIES', icon: Mail, count: contacts.length },
    { id: 'townhall', label: '11. TOWN HALL FORUM', icon: MessageSquare, count: townHallTopics.length },
    { id: 'election', label: '12. ELECTION RESULTS & AGENTS', icon: CheckSquare },
    { id: 'cybersecurity', label: '13. SECURITY OPERATIONS', icon: Shield },
    { id: 'settings', label: '14. USER SETTINGS', icon: Settings }
  ];
  const navItems = allNavItems.filter(item => allowedTabs.includes(item.id));

  // Auth Gate
  if (!isLoggedIn || !authenticatedUser || authenticatedUser.mustChangePassword) {
    return (
      <AdminAuthPortal
        initialNotice={authNotice}
        onAuthenticated={handleAuthenticated}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#FAF9F5] overflow-hidden">
      {/* TOP HEADER */}
      <header className="bg-[#103C2E] text-white px-4 sm:px-6 py-3 flex items-center justify-between border-b border-[#C6A15B]/35 shrink-0 z-30">
        <div className="flex items-center space-x-3 min-w-0">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-2 rounded-xl bg-white/10 text-white hover:bg-white/20 transition cursor-pointer shrink-0"
            title="Toggle Navigation Menu"
          >
            <Menu className="w-5 h-5 text-[#D4AF37]" />
          </button>

          <div className="w-10 h-10 rounded-full border border-[#D4AF37]/80 p-0.5 bg-[#09291F] shrink-0 overflow-hidden">
            <img src="/official_logo.png" alt="Official Seal" className="w-full h-full object-contain rounded-full" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="font-['Manrope'] font-bold text-sm sm:text-base tracking-tight text-white truncate">
                Constituency Management Console
              </h2>
              <span className="hidden sm:inline-block text-[#D4AF37] text-[11px] font-bold uppercase tracking-wider shrink-0">
                {adminRole}
              </span>
            </div>
            <p className="text-[11px] text-emerald-100/75 font-normal truncate max-w-xs sm:max-w-md">
              Hon. Umar Yusuf Yabo Portal · {email}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2 sm:space-x-2.5 shrink-0">
          <button
            onClick={() => handleLogout('Signed out of administrator session.')}
            className="flex items-center gap-1.5 bg-white/10 hover:bg-rose-700 text-white px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-bold border border-white/15 transition cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Log Out</span>
          </button>

          <button
            onClick={onClose}
            className="bg-[#09291F] hover:bg-white/15 text-white p-2 rounded-xl border border-[#C6A15B]/35 transition cursor-pointer"
            title="Return to Public Portal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* MAIN DASHBOARD LAYOUT */}
      <div className="flex-1 flex overflow-hidden relative">
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs z-20 md:hidden"
          />
        )}

        <aside
          className={`fixed md:relative z-20 inset-y-0 left-0 w-72 md:w-64 lg:w-[272px] shrink-0 bg-white border-r border-stone-200 flex flex-col justify-between overflow-y-auto transition-transform duration-300 ease-in-out ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
          }`}
        >
          <div className="p-3.5 space-y-1">
            <div className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-widest text-stone-500 flex items-center gap-1.5 mb-2">
              <Shield className="w-3.5 h-3.5 text-[#C6A15B]" />
              <span>Administration Modules</span>
            </div>

            {navItems.map(item => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer group focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#C6A15B] ${
                    isActive
                      ? 'bg-[#103C2E] text-white'
                      : 'text-stone-700 hover:text-[#103C2E] hover:bg-stone-100/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <div
                      className={`p-1.5 rounded-lg transition-colors ${
                        isActive
                          ? 'bg-[#09291F] text-[#D4AF37]'
                          : 'bg-stone-100 text-stone-500 group-hover:text-[#103C2E]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                    </div>
                    <span className="truncate tracking-wide">{item.label}</span>
                  </div>
                  {item.count !== undefined && (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold shrink-0 tabular-nums ${
                        isActive
                          ? 'bg-[#D4AF37] text-[#09291F]'
                          : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="p-4 m-3 rounded-xl border border-stone-200 bg-stone-50 text-stone-700 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold text-[#103C2E]">
              <span>10th National Assembly</span>
              <CheckCircle className="w-3.5 h-3.5 text-emerald-700" />
            </div>
            <span className="text-[11px] text-stone-500 block">
              Yabo / Shagari Federal Constituency
            </span>
          </div>
        </aside>

        {/* FULL SCREEN FLUID CONTENT CANVAS */}
        <main className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8 bg-[#FAF9F5]">
          {cmsError && (
            <div className="mb-6 bg-rose-50 border border-rose-200 text-rose-900 px-4 py-3 rounded-xl flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{cmsError}</span>
              </div>
              <button
                onClick={() => setCmsError(null)}
                className="p-1 hover:bg-rose-100 rounded-lg text-rose-700 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <AdminOverviewTab
              projects={projects}
              news={news}
              legislative={legislative}
              programs={programs}
              applications={applications}
              petitions={petitions}
              contacts={contacts}
              gallery={gallery}
              townHallTopics={townHallTopics}
              agents={agents}
              electionReports={electionReports}
              openElectionIncidents={openElectionIncidents}
              analyticsStore={analyticsStore}
              allowedTabs={allowedTabs}
              setActiveTab={setActiveTab}
              activityLogs={activityLogs}
              serverAuditLogs={serverAuditLogs}
            />
          )}

          {activeTab === 'analytics' && (
            <AdminAnalyticsTab
              analyticsStore={analyticsStore}
              analyticsRefreshing={analyticsRefreshing}
              onRefreshAnalytics={handleRefreshAnalytics}
              onResetAnalytics={() => void handleResetAnalytics()}
              isChiefAdmin={adminRole === 'Chief Administrator'}
              projects={projects}
              programs={programs}
              applications={applications}
              petitions={petitions}
              contacts={contacts}
              legislative={legislative}
              news={news}
            />
          )}

          {activeTab === 'projects' && (
            <AdminProjectsTab
              projects={projects}
              onCreateProject={handleCreateProject}
              onUpdateProject={handleUpdateProject}
              onDeleteProject={handleDeleteProject}
            />
          )}

          {activeTab === 'news' && (
            <AdminNewsTab
              news={news}
              onCreateNews={handleCreateNews}
              onUpdateNews={handleUpdateNews}
              onDeleteNews={handleDeleteNews}
            />
          )}

          {activeTab === 'legislative' && (
            <AdminLegislativeTab
              legislative={legislative}
              onCreateLegislative={handleCreateLegislative}
              onDeleteLegislative={handleDeleteLegislative}
            />
          )}

          {activeTab === 'empowerment' && (
            <AdminEmpowermentTab
              programs={programs}
              onCreateProgram={handleCreateProgram}
              onTogglePublish={handleToggleProgramPublish}
              onToggleStatus={handleToggleProgramStatus}
              onDeleteProgram={handleDeleteProgram}
            />
          )}

          {activeTab === 'applications' && (
            <AdminApplicationsTab
              applications={applications}
              onRefresh={syncApplications}
              onReview={app => setReviewTarget({ record: app, isPetition: false })}
              onViewSlip={app => setSlipModalApp(app)}
              onViewOffer={app => setOfferModalApp(app)}
              onDelete={handleDeleteApp}
            />
          )}

          {activeTab === 'petitions' && (
            <AdminPetitionsTab
              petitions={petitions}
              onRefresh={syncPetitions}
              onReview={pet => setReviewTarget({ record: pet, isPetition: true })}
              onViewSlip={pet => setSlipModalApp(pet)}
              onDelete={handleDeletePetition}
            />
          )}

          {activeTab === 'gallery' && (
            <AdminGalleryTab
              gallery={gallery}
              onCreateMedia={handleCreateMedia}
              onUpdateMedia={handleUpdateMedia}
              onDeleteMedia={handleDeleteMedia}
              onSetHomepageFeaturedVideo={handleSetHomepageFeaturedVideo}
              onResyncAllThumbnails={handleResyncAllThumbnails}
            />
          )}

          {activeTab === 'storage' && <AdminMediaStorageVault />}

          {activeTab === 'enquiries' && (
            <AdminEnquiriesTab
              contacts={contacts}
              onRefresh={syncContacts}
              onUpdateStatus={handleUpdateEnquiryStatus}
              onDelete={handleDeleteEnquiry}
            />
          )}

          {activeTab === 'townhall' && (
            <AdminTownHallTab
              topics={townHallTopics}
              onRefresh={() => void syncTownHallTopics()}
              onUpdateStatus={handleUpdateTownHallStatus}
              onDelete={handleDeleteTownHallTopic}
            />
          )}

          {activeTab === 'election' && (
            <ElectionTab
              agents={agents}
              setAgents={setAgents}
              electionReports={electionReports}
              setElectionReports={setElectionReports}
            />
          )}

          {activeTab === 'cybersecurity' && (
            <CybersecurityTab
              currentAdminEmail={email}
              onRefreshGlobalSecurity={fetchServerSecurityData}
            />
          )}

          {activeTab === 'settings' && (
            <AdminSettingsTab
              authenticatedUser={authenticatedUser}
              adminRole={adminRole}
              sessionInfo={sessionInfo}
              settingsTab={settingsTab}
              setSettingsTab={setSettingsTab}
              setActiveTab={setActiveTab}
              stats={stats}
              onSaveStats={handleSaveStats}
              translations={translations}
              setTranslations={setTranslations}
              onSaveTranslations={handleSaveTranslations}
              adminUsers={adminUsers}
              usersLoading={usersLoading}
              serverAuditLogs={serverAuditLogs}
              onRefreshSecurityData={fetchServerSecurityData}
              onLogLocalActivity={recordLocalActivity}
              portalBundle={{
                projects,
                legislative,
                programs,
                news,
                gallery,
                townHallTopics,
                stats,
                translations,
              }}
            />
          )}

          {reviewTarget && (
            <DossierReviewModal
              record={reviewTarget.record}
              isPetition={reviewTarget.isPetition}
              onClose={() => setReviewTarget(null)}
              onPrintSlip={rec => setSlipModalApp(rec)}
              onViewOffer={rec => setOfferModalApp(rec)}
              onCommitDecision={handleCommitDossierDecision}
            />
          )}

          {offerModalApp && (
            <CongratulationOfferModal
              application={offerModalApp}
              onClose={() => setOfferModalApp(null)}
            />
          )}

          {slipModalApp && (
            <ApplicationSlipModal
              application={slipModalApp}
              onClose={() => setSlipModalApp(null)}
            />
          )}
        </main>
      </div>
    </div>
  );
};
