import express from 'express';
import fs from 'fs';
import path from 'path';
import type {
  Project,
  LegislativeRecord,
  EmpowermentProgram,
  NewsArticle,
  GalleryItem,
  ContactSubmission,
  ProgramApplication,
  TownHallTopic,
  MediaEngagementItem
} from '../src/types.ts';
import { sanitizeGalleryList } from '../src/utils/youtube.ts';
import { DEFAULT_TRANSLATIONS, type Translations } from '../src/utils/i18n.ts';
import {
  authEngine,
  requireAdminAuth,
  extractAuthFromRequest,
  setSessionCookie,
  clearSessionCookie,
  signMediaStreamToken,
  verifyMediaStreamToken,
  type AuthenticatedRequest,
  type AdminRole
} from './auth.ts';
import {
  analyticsTrackSchema,
  applicationAdminUpdateSchema,
  applicationDraftSchema,
  contactSubmissionSchema,
  contactUpdateSchema,
  formatZodError,
  gallerySchema,
  galleryUpdateSchema,
  hasTriggeredHoneypot,
  isTrustedCloudMediaUrl,
  legislativeSchema,
  legislativeUpdateSchema,
  MAX_UPLOAD_BYTES,
  mediaCommentSchema,
  mediaLikeSchema,
  newsSchema,
  newsUpdateSchema,
  petitionSubmissionSchema,
  programApplicationSchema,
  programSchema,
  programUpdateSchema,
  projectSchema,
  projectUpdateSchema,
  publicRegisterSupabaseUploadSchema,
  resolveVaultMimeType,
  statsUpdateSchema,
  townHallCommentSchema,
  townHallStatusSchema,
  townHallTopicCreateSchema,
  uploadRequestSchema,
  vaultInitUploadSchema,
  vaultRegisterCloudSchema,
  vaultSingleUploadSchema,
  vaultUpdateMetadataSchema,
  verifyMagicBytes
} from './validation.ts';
import { storageBackend } from './storageBackend.ts';
import {
  abortChunkedUpload,
  appendUploadChunk,
  completeChunkedUpload,
  deleteStoredUpload,
  ensureVaultInitializedSync,
  initChunkedUpload,
  initializeAndRepairMediaVault,
  listStoredUploadsAsync,
  listUploadStatsAsync,
  registerCloudBackedUpload,
  resolveUploadDelivery,
  saveValidatedUpload,
  updateStoredUploadMeta
} from './uploads.ts';
import {
  createBackupSnapshotAsync,
  deleteBackupByIdAsync,
  ensureDailyBackup,
  getVerifiedBackupByIdAsync,
  listBackups,
  listBackupsAsync,
  getVerifiedBackupById
} from './backups.ts';
import { electionStore, ensureElectionFreshFromSupabase, mountElectionRoutes } from './election.ts';
import { runServerPersistenceDiagnostics } from './diagnostics.ts';
import {
  getSupabaseEnvConfig,
  getSupabaseStatusSummary,
  isSupabaseConfigured,
  recordPersistenceError,
  supabaseAdminEnsureAuthUser,
  supabaseAuthSignInPassword,
  supabaseAuthSignInPasswordDetailed,
  supabasePingDatabase
} from './supabaseClient.ts';
import {
  createSupabaseSignedDownloadUrl,
  createSupabaseSignedUploadUrl,
  getSupabaseObjectStream,
  verifySupabaseObjectExists
} from './supabaseStorage.ts';
import {
  deleteApplicationFromSupabase,
  deleteContactFromSupabase,
  deleteGalleryFromSupabase,
  deleteLegislativeFromSupabase,
  deleteNewsFromSupabase,
  deletePetitionFromSupabase,
  deleteProgramFromSupabase,
  deleteProjectFromSupabase,
  deleteTopicFromSupabase,
  fetchAnalyticsFromSupabase,
  fetchApplicationDraftByKeyFromSupabase,
  fetchApplicationsFromSupabase,
  fetchContactsFromSupabase,
  fetchGalleryFromSupabase,
  fetchLegislativeFromSupabase,
  fetchMediaEngagementFromSupabase,
  fetchNewsFromSupabase,
  fetchPetitionsFromSupabase,
  fetchPortalSettingsMapFromSupabase,
  fetchProgramsFromSupabase,
  fetchProjectsFromSupabase,
  fetchTownHallFromSupabase,
  incrementDailyAnalyticsInSupabase,
  isSupabaseDbReady,
  loadAuthStateFromSupabase,
  loadElectionStateFromSupabase,
  loadFullPortalStateFromSupabase,
  pushInitialPortalStateToSupabase,
  syncAnalyticsToSupabase,
  syncApplicationToSupabase,
  syncContactToSupabase,
  syncDraftToSupabase,
  syncGalleryToSupabase,
  syncLegislativeToSupabase,
  syncMediaEngagementToSupabase,
  syncNewsToSupabase,
  syncPetitionToSupabase,
  syncPortalSettingToSupabase,
  syncProgramToSupabase,
  syncProjectToSupabase,
  syncTopicToSupabase
} from './supabaseDb.ts';

function getAppStorePath(): string {
  return storageBackend.getStoreFilePath('app-store.json');
}

function maskPhone(phone?: string): string {
  if (!phone) return 'Provided';
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

function maskEmail(email?: string): string {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  if (!local) return `***@${domain}`;
  return `${local[0]}***@${domain}`;
}

function sanitizePublicTrackingRecord(record: ProgramApplication): ProgramApplication {
  return {
    id: record.id,
    referenceNumber: record.referenceNumber,
    programId: record.programId,
    programTitle: record.programTitle,
    programCategory: record.programCategory,
    applicantName: record.applicantName,
    lga: record.lga,
    wardOrTown: record.wardOrTown,
    awardGrantPackage: record.awardGrantPackage,
    qualifications: record.qualifications,
    statement: record.statement,
    email: maskEmail(record.email),
    phone: maskPhone(record.phone),
    date: record.date,
    submissionTime: record.submissionTime,
    status: record.status,
    currentStage: record.currentStage,
    timeline: record.timeline,
    publicFeedback: record.publicFeedback
  };
}

export function createApiApp(options?: { disableAutoBackup?: boolean }) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  let supabaseHydrated = false;
  let supabaseHydratingPromise: Promise<void> | null = null;
  let lastHydrationAttemptAt = 0;
  let lastHydrationError: string | null = null;
  type AuthSyncResult = { ok: boolean; adminUsersLoaded: boolean; error?: string };
  let authFreshSyncPromise: Promise<AuthSyncResult> | null = null;
  const HYDRATION_RETRY_COOLDOWN_MS = 30_000;

  async function ensureAuthFreshFromSupabase(): Promise<AuthSyncResult> {
    if (!isSupabaseDbReady()) {
      return { ok: false, adminUsersLoaded: false, error: 'Supabase database credentials are not configured on the server.' };
    }
    if (!authFreshSyncPromise) {
      authFreshSyncPromise = (async (): Promise<AuthSyncResult> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Supabase auth hydration timed out (10s)')), 10000);
          });
          const authRemote = await Promise.race([loadAuthStateFromSupabase(), timeoutPromise]);
          await authEngine.hydrateFromSupabase(authRemote);
          const adminUsersFailed = (authRemote.failedTables || []).includes('admin_users');
          if (adminUsersFailed) {
            const detail =
              (authRemote.failedDetails || []).find((d) => d.startsWith('admin_users:')) ||
              'Failed to read admin_users from Supabase.';
            return { ok: false, adminUsersLoaded: false, error: detail };
          }
          return { ok: true, adminUsersLoaded: true };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Supabase auth hydration failed.';
          authEngine.setSupabaseAuthLoadResult(false, msg);
          return { ok: false, adminUsersLoaded: false, error: msg };
        } finally {
          if (timer) clearTimeout(timer);
          authFreshSyncPromise = null;
        }
      })();
    }
    return authFreshSyncPromise;
  }

  authEngine.registerFreshSyncHook(async () => {
    await ensureAuthFreshFromSupabase();
  });

  async function ensureSupabaseHydrated() {
    if (supabaseHydrated || !isSupabaseDbReady()) return;
    if (
      !supabaseHydratingPromise &&
      lastHydrationAttemptAt > 0 &&
      Date.now() - lastHydrationAttemptAt < HYDRATION_RETRY_COOLDOWN_MS
    ) {
      return;
    }
    if (!supabaseHydratingPromise) {
      lastHydrationAttemptAt = Date.now();
      supabaseHydratingPromise = (async () => {
        try {
          const [authRemote, electionRemote, portalRemote] = await Promise.all([
            loadAuthStateFromSupabase(),
            loadElectionStateFromSupabase(),
            loadFullPortalStateFromSupabase(),
          ]);

          await authEngine.hydrateFromSupabase(authRemote);
          await electionStore.hydrateFromSupabase(electionRemote);

          const failedPortal = new Set(portalRemote.failedTables || []);
          const failedDetailByTable = new Map<string, string>();
          for (const detail of [
            ...(authRemote.failedDetails || []),
            ...(electionRemote.failedDetails || []),
            ...(portalRemote.failedDetails || []),
          ]) {
            const tableKey = detail.split(':', 1)[0]?.trim() || detail;
            if (!failedDetailByTable.has(tableKey)) {
              failedDetailByTable.set(tableKey, detail);
            }
          }
          const allFailedDetails = Array.from(failedDetailByTable.values());

          if (!failedPortal.has('projects')) store.projects = portalRemote.projects;
          if (!failedPortal.has('legislative_records')) store.legislative = portalRemote.legislative;
          if (!failedPortal.has('empowerment_programs')) store.programs = portalRemote.programs;
          if (!failedPortal.has('news_articles')) store.news = portalRemote.news;
          if (!failedPortal.has('gallery_items')) store.gallery = sanitizeGalleryList(portalRemote.gallery);
          if (!failedPortal.has('contact_submissions')) store.contacts = portalRemote.contacts;
          if (!failedPortal.has('program_applications')) store.applications = portalRemote.applications;
          if (!failedPortal.has('citizen_petitions')) store.petitions = portalRemote.petitions;
          if (!failedPortal.has('town_hall_topics') && !failedPortal.has('town_hall_comments')) {
            store.townHallTopics = portalRemote.townHallTopics;
          }
          if (!failedPortal.has('media_engagement') && !failedPortal.has('media_comments')) {
            store.mediaEngagement = {
              ...portalRemote.mediaEngagement,
            };
          }
          if (!failedPortal.has('application_drafts')) {
            store.applicationDrafts = portalRemote.applicationDrafts || {};
          }
          if (!failedPortal.has('portal_settings') && portalRemote.stats) {
            store.stats = { ...store.stats, ...portalRemote.stats };
          }
          if (!failedPortal.has('portal_settings') && portalRemote.translations) {
            const mergedTranslations: Translations = { ...DEFAULT_TRANSLATIONS };
            for (const [key, value] of Object.entries(portalRemote.translations)) {
              if (value) {
                mergedTranslations[key] = value;
              }
            }
            store.translations = mergedTranslations;
          }
          if (
            !failedPortal.has('portal_settings') &&
            !failedPortal.has('site_analytics_daily') &&
            !failedPortal.has('site_analytics_events') &&
            portalRemote.analytics
          ) {
            store.analytics = {
              ...createEmptyAnalytics(portalRemote.analytics.baselineDate),
              ...portalRemote.analytics,
            };
          }
          persistAppStore();

          await initializeAndRepairMediaVault();
          if (allFailedDetails.length > 0) {
            supabaseHydrated = false;
            const has403 = allFailedDetails.some((d) => /\bHTTP 403\b/.test(d));
            const recordedStatus = has403 ? 403 : 500;
            lastHydrationError = `${allFailedDetails.length} table(s) denied/failed during hydration: ${allFailedDetails.join(' | ')}`;
            recordPersistenceError({
              operation: 'COLD_HYDRATE',
              table: 'portal',
              status: recordedStatus,
              message: lastHydrationError,
            });
            console.warn('Supabase cold-start hydration warning:', lastHydrationError);
          } else {
            supabaseHydrated = true;
            lastHydrationError = null;
          }
        } catch (err) {
          lastHydrationError = err instanceof Error ? err.message : 'Supabase hydration failed.';
          recordPersistenceError({
            operation: 'COLD_HYDRATE',
            table: 'portal',
            status: 500,
            message: lastHydrationError,
          });
          console.warn('Supabase cold-start hydration warning:', lastHydrationError);
        } finally {
          supabaseHydratingPromise = null;
        }
      })();
    }
    await supabaseHydratingPromise;
  }

  app.use('/api', async (req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    const isLightweightAuthRoute =
      req.path === '/admin/auth/login' ||
      req.path === '/admin/auth/status' ||
      req.path === '/admin/auth/session' ||
      req.path === '/admin/auth/logout' ||
      req.path === '/admin/auth/bootstrap';
    try {
      await storageBackend.ensureRemoteHydrated();
      if (!isLightweightAuthRoute) {
        await ensureSupabaseHydrated();
        if (!isSupabaseDbReady() && storageBackend.isRemoteEnabled()) {
          await initializeAndRepairMediaVault();
        }
      }
    } catch {
      // Non-fatal hydration guard
    }
    const clientIp = authEngine.getClientIp(req);
    if (authEngine.isIpBlocked(clientIp)) {
      return res.status(403).json({
        error: 'Access denied by portal firewall.',
        code: 'IP_BLOCKED'
      });
    }
    next();
  });
  app.use(express.json({ limit: '32mb' }));

  const createEmptyAnalytics = (baselineDate = new Date().toISOString()) => ({
    baselineDate,
    totalPageViews: 0,
    totalVisits: 0,
    uniqueVisitors: [] as string[],
    topPages: {} as Record<string, { path: string; title: string; views: number; lastVisited: string }>,
    deviceCategories: { desktop: 0, mobile: 0, tablet: 0 },
    trafficSources: {} as Record<string, number>,
    dailyVisits: {} as Record<string, { views: number; visits: number; date: string }>,
    recentActivity: [] as Array<{
      id: string;
      path: string;
      title: string;
      timestamp: string;
      device: 'Desktop' | 'Mobile' | 'Tablet';
      source: string;
      visitorIdShort: string;
    }>
  });

  function createEmptyAppStore() {
    return {
      projects: [] as Project[],
      legislative: [] as LegislativeRecord[],
      programs: [] as EmpowermentProgram[],
      news: [] as NewsArticle[],
      gallery: [] as GalleryItem[],
      contacts: [] as ContactSubmission[],
      applications: [] as ProgramApplication[],
      petitions: [] as ProgramApplication[],
      townHallTopics: [] as TownHallTopic[],
      mediaEngagement: {} as Record<string, MediaEngagementItem>,
      applicationDrafts: {} as Record<string, { draftKey: string; programId: string; step: number; data: Record<string, unknown>; savedAt: string }>,
      translations: { ...DEFAULT_TRANSLATIONS } as Translations,
      stats: {
        projectsCount: '0',
        billsCount: '0',
        citizensCount: '0',
        wardsCount: '22'
      },
      analytics: createEmptyAnalytics()
    };
  }

  type AppStoreState = ReturnType<typeof createEmptyAppStore>;

  function loadAppStoreFromDisk(): AppStoreState {
    const base = createEmptyAppStore();
    if (process.env.VERCEL && isSupabaseDbReady()) {
      return base;
    }
    const storePath = getAppStorePath();
    const sourcePath = fs.existsSync(storePath) ? storePath : null;

    try {
      if (sourcePath) {
        const raw = fs.readFileSync(sourcePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<AppStoreState>;
        const loaded: AppStoreState = {
          ...base,
          ...parsed,
          gallery: parsed.gallery ? sanitizeGalleryList(parsed.gallery) : base.gallery,
          applications: Array.isArray(parsed.applications) ? parsed.applications : base.applications,
          petitions: Array.isArray(parsed.petitions) ? parsed.petitions : base.petitions,
          townHallTopics: Array.isArray(parsed.townHallTopics) ? parsed.townHallTopics : base.townHallTopics,
          mediaEngagement:
            parsed.mediaEngagement && typeof parsed.mediaEngagement === 'object'
              ? { ...parsed.mediaEngagement }
              : base.mediaEngagement,
          applicationDrafts:
            parsed.applicationDrafts && typeof parsed.applicationDrafts === 'object'
              ? parsed.applicationDrafts
              : base.applicationDrafts,
          translations: parsed.translations ? { ...DEFAULT_TRANSLATIONS, ...parsed.translations } : base.translations,
          analytics:
            parsed.analytics && typeof parsed.analytics.totalPageViews === 'number'
              ? { ...createEmptyAnalytics(), ...parsed.analytics }
              : base.analytics
        };
        if (sourcePath !== storePath) {
          storageBackend.writeLocalAtomic(storePath, JSON.stringify(loaded, null, 2), 0o600);
        }
        return loaded;
      }

      // Check if any verified backup snapshot exists to restore from
      try {
        const backups = listBackups();
        if (backups.length > 0) {
          const latestId = backups[0].id;
          const verification = getVerifiedBackupById(latestId);
          if (verification.ok && verification.snapshot && verification.snapshot.data) {
            const parsed = verification.snapshot.data as Partial<AppStoreState>;
            const restored: AppStoreState = {
              ...base,
              ...parsed,
              gallery: parsed.gallery ? sanitizeGalleryList(parsed.gallery) : base.gallery,
              applications: Array.isArray(parsed.applications) ? parsed.applications : base.applications,
              petitions: Array.isArray(parsed.petitions) ? parsed.petitions : base.petitions,
              townHallTopics: Array.isArray(parsed.townHallTopics) ? parsed.townHallTopics : base.townHallTopics,
              mediaEngagement:
                parsed.mediaEngagement && typeof parsed.mediaEngagement === 'object'
                  ? { ...parsed.mediaEngagement }
                  : base.mediaEngagement,
              applicationDrafts:
                parsed.applicationDrafts && typeof parsed.applicationDrafts === 'object'
                  ? parsed.applicationDrafts
                  : base.applicationDrafts,
              translations: parsed.translations
                ? { ...DEFAULT_TRANSLATIONS, ...parsed.translations }
                : base.translations,
              analytics:
                parsed.analytics && typeof parsed.analytics.totalPageViews === 'number'
                  ? { ...createEmptyAnalytics(), ...parsed.analytics }
                  : base.analytics
            };
            storageBackend.writeLocalAtomic(storePath, JSON.stringify(restored, null, 2), 0o600);
            return restored;
          }
        }
      } catch {
        // Fallback to default initial store
      }

      storageBackend.writeLocalAtomic(storePath, JSON.stringify(base, null, 2), 0o600);
    } catch {
      // Continue with initial in-memory store
    }
    return base;
  }

  // Load or initialize persistent data store without overwriting existing records
  let store: AppStoreState = loadAppStoreFromDisk();
  storageBackend.registerHydrationListener((changedKeys) => {
    if (!changedKeys || changedKeys.includes('app-store.json')) {
      store = loadAppStoreFromDisk();
    }
  });
  ensureVaultInitializedSync();

  async function requirePublicWritesOpen(req: express.Request, res: express.Response, next: express.NextFunction) {
    await ensureAuthFreshFromSupabase().catch(() => undefined);
    if (authEngine.isEmergencyLockdownActive()) {
      const ip = authEngine.getClientIp(req);
      authEngine.logEvent(
        'Public Portal',
        'Citizen',
        'Public Submission Blocked (Lockdown)',
        'WARNING',
        ip,
        `Rejected ${req.method} ${req.path} while emergency write lockdown is active.`
      );
      return res.status(503).json({
        error: 'Public submissions are temporarily paused during administrative security maintenance. Please try again later.',
        code: 'LOCKDOWN_ACTIVE'
      });
    }
    next();
  }

  function persistAppStore() {
    storageBackend.writeStateFile(getAppStorePath(), 'app-store.json', JSON.stringify(store, null, 2));
  }

  async function persistAppStoreAsync() {
    persistAppStore();
    await storageBackend.flushPendingWrites();
  }

  if (!options?.disableAutoBackup && !process.env.VERCEL) {
    ensureDailyBackup(() => store as unknown as Record<string, unknown>);
    const backupTimer = setInterval(() => {
      ensureDailyBackup(() => store as unknown as Record<string, unknown>);
    }, 6 * 60 * 60 * 1000);
    if (typeof backupTimer.unref === 'function') {
      backupTimer.unref();
    }
  }

  // ==================== HEALTH CHECK ====================
  app.get('/api/health', async (_req, res) => {
    const livePing = isSupabaseConfigured() ? await supabasePingDatabase() : { reachable: false };
    const storageHealth = storageBackend.getHealth();
    const backupsList = await listBackupsAsync().catch(() => listBackups());
    res.json({
      status: livePing.reachable || !isSupabaseConfigured() ? 'ok' : 'degraded',
      service: 'danmaje-yabo-internal-backend',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      electionReports: electionStore.state.electionReports.length,
      registeredAgents: electionStore.state.agents.length,
      database: {
        engine: isSupabaseConfigured() ? 'Supabase PostgreSQL' : storageHealth.engineLabel,
        configured: isSupabaseConfigured(),
        reachable: Boolean(livePing.reachable),
        hydrated: supabaseHydrated,
        error: lastHydrationError || livePing.error || null,
      },
      storage: {
        ...storageHealth,
        supabaseConfigured: isSupabaseConfigured(),
        publicBucket: 'portal-public-media',
        privateBucket: 'media-vault',
      },
      auth: {
        supabaseConfigured: isSupabaseConfigured(),
        ...authEngine.getHealthSummary(),
      },
      envCheck: {
        isVercel: Boolean(process.env.VERCEL),
        hasServerSupabaseUrl: Boolean((process.env.SUPABASE_URL || '').trim()),
        hasViteSupabaseUrl: Boolean((process.env.VITE_SUPABASE_URL || '').trim()),
        hasServerAnonKey: Boolean((process.env.SUPABASE_ANON_KEY || '').trim()),
        hasViteAnonKey: Boolean((process.env.VITE_SUPABASE_ANON_KEY || '').trim()),
        hasServiceRoleKey: Boolean((process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()),
        hasSessionSecret: Boolean((process.env.SESSION_SECRET || process.env.JWT_SECRET || '').trim()),
      },
      backups: {
        count: backupsList.length,
        latestBackupAt: backupsList[0]?.createdAt || null,
        schedule: isSupabaseDbReady()
          ? 'PostgreSQL authoritative snapshots (portal_backups)'
          : 'Daily UTC snapshot',
      },
      supabase: {
        ...getSupabaseStatusSummary(),
        hydrated: supabaseHydrated,
        lastHydrationError,
        livePing,
      },
    });
  });

  // ==================== ADMIN AUTHENTICATION & SECURITY ROUTES ====================

  // 1. Auth Initialization & Lockout Status (no secrets exposed)
  app.get('/api/admin/auth/status', async (_req, res) => {
    if (process.env.VERCEL && !isSupabaseDbReady()) {
      return res.status(503).json({
        error: 'Supabase server environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are missing on this deployment.',
        needsBootstrap: false,
        serviceUnavailable: true,
      });
    }
    const syncRes = await ensureAuthFreshFromSupabase();
    if (isSupabaseDbReady() && !syncRes.adminUsersLoaded && !authEngine.hasAnyPasswordConfigured()) {
      console.warn('[Auth] Status check could not load admin_users from Supabase:', syncRes.error);
      return res.status(503).json({
        error: 'Unable to load administrator records from Supabase right now. Please verify server connectivity and retry.',
        needsBootstrap: false,
        serviceUnavailable: true,
      });
    }
    res.json(authEngine.getStatus());
  });

  // 2. First-Run One-Time Admin Setup / Claim (locks permanently once initialized or if env secret is set)
  app.post('/api/admin/auth/bootstrap', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'bootstrap');
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many requests. Please try again in ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }

    if (process.env.VERCEL && !isSupabaseDbReady()) {
      return res.status(503).json({
        error: 'Supabase server environment variables are missing on this deployment. Initial setup is disabled until database connectivity is restored.',
      });
    }
    const syncRes = await ensureAuthFreshFromSupabase();
    if (isSupabaseDbReady() && !syncRes.adminUsersLoaded) {
      return res.status(503).json({
        error: 'Unable to verify existing administrator records in Supabase right now. Initial setup is blocked to protect existing accounts.',
      });
    }

    const { email, initialPassword } = req.body || {};
    const result = authEngine.bootstrapPrimaryAdmin(email, initialPassword, ip);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    await authEngine.flushSupabaseSyncs();
    await storageBackend.flushPendingWrites();
    return res.status(201).json({
      success: true,
      message: 'Initial administrator credentials provisioned. Please sign in to complete your mandatory password update.',
      user: result.user
    });
  });

  // 3. Verify Current Session (supports Bearer header or HttpOnly Remember Me cookie)
  app.get('/api/admin/auth/session', async (req, res) => {
    const syncRes = await ensureAuthFreshFromSupabase();
    const { token, source } = extractAuthFromRequest(req);
    if (!token || !source) {
      return res.json({ authenticated: false });
    }

    const { session, user, reason } = authEngine.resolveSessionFromToken(token);
    if (!session || !user) {
      if (isSupabaseDbReady() && !syncRes.adminUsersLoaded) {
        return res.status(503).json({
          authenticated: false,
          serviceUnavailable: true,
          error: 'Unable to verify admin session with Supabase right now.',
        });
      }
      if (source === 'cookie') {
        clearSessionCookie(res, req);
      }
      return res.json({
        authenticated: false,
        expired: reason === 'EXPIRED'
      });
    }

    if (await authEngine.isSessionRevokedDistributed(session.id)) {
      if (source === 'cookie') {
        clearSessionCookie(res, req);
      }
      return res.json({
        authenticated: false,
        expired: false
      });
    }

    return res.json({
      authenticated: true,
      token,
      requiresPasswordChange: session.scope === 'PRE_CHANGE_ONLY' || user.mustChangePassword,
      user: authEngine.toPublicUser(user),
      sessionInfo: {
        rememberMe: session.rememberMe,
        expiresAt: session.expiresAt,
        idleTimeoutMs: session.idleTimeoutMs
      }
    });
  });

  // 4. Primary Login Endpoint (with rate limiting & temporary account lockout)
  app.post('/api/admin/auth/login', async (req, res) => {
    try {
      const ip = authEngine.getClientIp(req);
      const rate = authEngine.checkRateLimit(ip, 'login');
      if (!rate.allowed) {
        authEngine.logEvent(
          String(req.body?.email || 'unknown'),
          'Unknown',
          'Rate Limit Exceeded',
          'BLOCKED',
          ip,
          `Blocked login request for ${rate.retryAfterSeconds}s due to rapid attempts.`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        return res.status(429).json({
          error: `Too many login attempts from this network. Please wait ${rate.retryAfterSeconds} seconds.`,
          retryAfterSeconds: rate.retryAfterSeconds
        });
      }

      if (process.env.VERCEL && !isSupabaseDbReady()) {
        return res.status(503).json({
          error: 'Supabase server environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are missing on this deployment.',
        });
      }

      const syncRes = await ensureAuthFreshFromSupabase();
      if (!syncRes.adminUsersLoaded && isSupabaseDbReady()) {
        console.warn('[Auth] Supabase auth refresh warning during login:', syncRes.error);
        if (!authEngine.hasAnyPasswordConfigured()) {
          return res.status(503).json({
            error: 'Unable to reach Supabase to verify administrator credentials. Please verify deployment environment variables and retry.',
          });
        }
      }
      if (storageBackend.isRemoteEnabled()) {
        await storageBackend.refreshStateNow('auth-store.json').catch(() => false);
      }

      const { email, password, rememberMe } = req.body || {};
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const rawPassword = typeof password === 'string' ? password : '';
      if (!cleanEmail || !rawPassword) {
        return res.status(400).json({ error: 'Email address and password are required.' });
      }

      const existingUser = authEngine.findUserByEmail(cleanEmail);
      if (!existingUser) {
        if (authEngine.needsBootstrap()) {
          return res.status(412).json({
            error: 'Administrator account requires initial setup before first login.',
          });
        }
        authEngine.logEvent(cleanEmail, 'Unknown', 'Failed Login Attempt', 'WARNING', ip, 'Unrecognized administrator email.');
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        return res.status(401).json({ error: 'Invalid administrator email or password.' });
      }

      const eligibility = authEngine.checkUserLoginEligibility(existingUser, ip);
      if (!eligibility.ok) {
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        await storageBackend.flushPendingWrites().catch(() => undefined);
        return res.status(eligibility.status).json({
          error: eligibility.error,
          lockoutRemainingSeconds: eligibility.lockoutRemainingSeconds,
        });
      }

      const localCheck = authEngine.tryLocalPasswordVerification(existingUser, rawPassword);
      let supabaseSession: { accessToken: string; refreshToken: string; expiresIn: number } | undefined;
      let result:
        | {
            ok: true;
            status: 200;
            token: string;
            session: NonNullable<ReturnType<typeof authEngine.authenticateLogin>['session']>;
            user: NonNullable<ReturnType<typeof authEngine.authenticateLogin>['user']>;
            requiresPasswordChange: boolean;
          }
        | null = null;

      if (localCheck.matched) {
        result = authEngine.issueSessionForVerifiedLogin(
          existingUser,
          Boolean(rememberMe),
          ip,
          localCheck.forceMustChange,
          'local-scrypt'
        );
        // Attempt read-only Supabase Auth sign-in without overwriting or recreating existing Auth users
        if (!result.requiresPasswordChange && isSupabaseConfigured()) {
          try {
            const signedIn = await supabaseAuthSignInPassword(existingUser.email, rawPassword);
            if (signedIn) {
              supabaseSession = {
                accessToken: signedIn.accessToken,
                refreshToken: signedIn.refreshToken,
                expiresIn: signedIn.expiresIn,
              };
            }
          } catch {
            // Non-fatal Supabase Auth session lookup fallback
          }
        }
      } else if (isSupabaseConfigured()) {
        // Verify existing active admin directly via Supabase Auth (handles missing 0003 password_hash columns on Vercel)
        const authRes = await supabaseAuthSignInPasswordDetailed(existingUser.email, rawPassword, 10000);
        if (!authRes.ok) {
          if (authRes.reason !== 'invalid_credentials') {
            console.warn('[Auth] Supabase Auth verification unavailable during login:', authRes.reason, authRes.detail);
            const httpStatus =
              authRes.reason === 'rate_limited' ? 429 : authRes.reason === 'email_not_confirmed' ? 403 : 503;
            return res.status(httpStatus).json({
              error: authRes.detail || 'Authentication service is temporarily unavailable. Please retry.',
              code: authRes.reason.toUpperCase(),
            });
          }
        } else {
          const signedInEmail = String(authRes.user?.email || '').trim().toLowerCase();
          const signedInId = String(authRes.user?.id || '').trim();
          const emailMatches = signedInEmail === existingUser.email.trim().toLowerCase();
          const idMatches = !existingUser.authUserId || signedInId === existingUser.authUserId;
          if (emailMatches && idMatches) {
            supabaseSession = {
              accessToken: authRes.accessToken,
              refreshToken: authRes.refreshToken,
              expiresIn: authRes.expiresIn,
            };
            result = authEngine.issueSessionForVerifiedLogin(
              existingUser,
              Boolean(rememberMe),
              ip,
              Boolean(existingUser.mustChangePassword),
              'supabase-auth'
            );
          } else {
            return res.status(403).json({
              error: 'Authenticated Supabase account does not match the linked administrator profile.',
              code: 'AUTH_IDENTITY_MISMATCH',
            });
          }
        }
      }

      if (!result) {
        const failed = authEngine.recordFailedLoginForUser(existingUser, ip);
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        await storageBackend.flushPendingWrites().catch(() => undefined);
        return res.status(failed.status).json({
          error: failed.error,
          lockoutRemainingSeconds: failed.lockoutRemainingSeconds,
          attemptsRemaining: failed.attemptsRemaining
        });
      }

      // Only issue Remember Me persistent HttpOnly cookie on FULL_ACCESS (never before mandatory password update)
      if (Boolean(rememberMe) && !result.requiresPasswordChange) {
        setSessionCookie(res, req, result.token);
      } else {
        clearSessionCookie(res, req);
      }

      const syncOutcome = await authEngine.flushSupabaseSyncs().catch((err) => ({
        ok: false,
        errors: [err instanceof Error ? err.message : 'Supabase sync failed'],
      }));
      await storageBackend.flushPendingWrites().catch(() => undefined);

      return res.json({
        token: result.token,
        user: result.user,
        requiresPasswordChange: Boolean(result.requiresPasswordChange),
        ...(supabaseSession ? { supabaseSession } : {}),
        ...(syncOutcome && !syncOutcome.ok
          ? {
              cloudSyncWarning:
                'Sign-in succeeded, but syncing login metadata to Supabase PostgreSQL returned a warning. Check Admin Diagnostics if database grants need updating.',
            }
          : {}),
        sessionInfo: {
          rememberMe: result.session.rememberMe,
          expiresAt: result.session.expiresAt,
          idleTimeoutMs: result.session.idleTimeoutMs
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected authentication server error.';
      console.error('[Auth] Login route exception:', msg);
      recordPersistenceError({
        operation: 'LOGIN',
        table: 'admin_users',
        status: 500,
        message: msg,
      });
      return res.status(500).json({
        error: 'Authentication service encountered an unexpected error. Please retry.',
      });
    }
  });

  // 5. Mandatory First-Login Credential Update (requires valid PRE_CHANGE_ONLY or FULL_ACCESS session)
  app.post(
    '/api/admin/auth/complete-first-login',
    requireAdminAuth({ allowPreChange: true }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const { newPassword, confirmPassword, newEmail } = req.body || {};
      const result = authEngine.completeFirstLoginUpdate(
        req.adminSession!,
        newPassword,
        confirmPassword,
        newEmail,
        ip
      );

      if (!result.ok || !result.token || !result.newSession) {
        return res.status(result.status).json({ error: result.error });
      }

      if (result.newSession.rememberMe) {
        setSessionCookie(res, req, result.token);
      }

      let supabaseSession: { accessToken: string; refreshToken: string; expiresIn: number } | undefined;
      if (result.user && isSupabaseConfigured() && typeof newPassword === 'string') {
        try {
          await supabaseAdminEnsureAuthUser({
            email: result.user.email,
            password: newPassword,
            fullName: result.user.name,
            role: result.user.role,
          });
          const signedIn = await supabaseAuthSignInPassword(result.user.email, newPassword);
          if (signedIn) {
            supabaseSession = {
              accessToken: signedIn.accessToken,
              refreshToken: signedIn.refreshToken,
              expiresIn: signedIn.expiresIn,
            };
          }
        } catch {
          // Non-fatal
        }
      }

      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.json({
        success: true,
        token: result.token,
        user: result.user,
        recoveryCodes: result.recoveryCodes,
        ...(supabaseSession ? { supabaseSession } : {}),
        sessionInfo: {
          rememberMe: result.newSession.rememberMe,
          expiresAt: result.newSession.expiresAt,
          idleTimeoutMs: result.newSession.idleTimeoutMs
        },
        message: 'Credentials updated securely. Full administrator dashboard access granted.'
      });
    }
  );

  // 6. Authenticated Password Rotation (Settings / Cybersecurity Vault)
  app.post(
    '/api/admin/auth/change-password',
    requireAdminAuth(),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const { currentPassword, newPassword, confirmPassword } = req.body || {};
      const result = authEngine.changePasswordAuthenticated(
        req.adminSession!,
        currentPassword,
        newPassword,
        confirmPassword,
        ip
      );

      if (!result.ok || !result.token || !result.newSession) {
        return res.status(result.status).json({ error: result.error });
      }

      if (result.newSession.rememberMe) {
        setSessionCookie(res, req, result.token);
      }

      if (isSupabaseConfigured() && typeof newPassword === 'string') {
        try {
          await supabaseAdminEnsureAuthUser({
            email: req.adminSession!.email,
            password: newPassword,
            role: req.adminSession!.role,
          });
        } catch {
          // Non-fatal
        }
      }

      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.json({
        success: true,
        token: result.token,
        message: 'Password updated and previous sessions rotated securely.'
      });
    }
  );

  // 7. Password Reset Using Single-Use Backup Recovery Code
  app.post('/api/admin/auth/reset', async (req, res) => {
    await ensureAuthFreshFromSupabase().catch(() => undefined);
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'reset');
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many reset attempts. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }

    const { email, recoveryCode, newPassword, confirmPassword } = req.body || {};
    const result = authEngine.resetPasswordWithRecoveryCode(
      email,
      recoveryCode,
      newPassword,
      confirmPassword,
      ip
    );

    if (!result.ok) {
      await authEngine.flushSupabaseSyncs().catch(() => undefined);
      return res.status(result.status).json({
        error: result.error,
        lockoutRemainingSeconds: result.lockoutRemainingSeconds
      });
    }

    if (isSupabaseConfigured() && typeof email === 'string' && typeof newPassword === 'string') {
      try {
        await supabaseAdminEnsureAuthUser({ email, password: newPassword });
      } catch {
        // Non-fatal
      }
    }

    clearSessionCookie(res, req);
    await authEngine.flushSupabaseSyncs();
    await storageBackend.flushPendingWrites();
    return res.json({
      success: true,
      message: 'Password reset verified. You may now sign in with your new password.'
    });
  });

  // 8. Regenerate Backup Recovery Codes (Authenticated Chief/Admin)
  app.post(
    '/api/admin/auth/recovery-codes/regenerate',
    requireAdminAuth(),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const codes = authEngine.regenerateRecoveryCodes(req.adminSession!, ip);
      if (!codes) {
        return res.status(404).json({ error: 'Administrator account not found.' });
      }
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.json({
        success: true,
        recoveryCodes: codes,
        message: 'Generated 6 new single-use backup recovery codes. Previous codes are invalidated.'
      });
    }
  );

  // 9. Secure Logout (revokes session token & clears cookie)
  app.post('/api/admin/auth/logout', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const { token } = extractAuthFromRequest(req);
    authEngine.revokeSession(token, ip);
    clearSessionCookie(res, req);
    await authEngine.flushSupabaseSyncs().catch(() => undefined);
    await storageBackend.flushPendingWrites();
    return res.json({ success: true, message: 'Logged out securely.' });
  });

  // 10. Server Security Audit Logs (Protected)
  app.get(
    '/api/admin/auth/audit-logs',
    requireAdminAuth(),
    (_req: AuthenticatedRequest, res) => {
      res.json(authEngine.getAuditLogs());
    }
  );

  // ==================== ADMIN USER MANAGEMENT (RBAC: CHIEF ADMIN ONLY) ====================

  app.get(
    '/api/admin/users',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (_req, res) => {
      res.json(authEngine.listUsers());
    }
  );

  app.post(
    '/api/admin/users',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const { email, role, initialPassword, name } = req.body || {};
      const result = authEngine.createAdminUser(
        req.adminSession!,
        email,
        role as AdminRole,
        initialPassword,
        name,
        ip
      );
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      if (result.user && isSupabaseConfigured() && typeof initialPassword === 'string') {
        try {
          await supabaseAdminEnsureAuthUser({
            email: result.user.email,
            password: initialPassword,
            fullName: result.user.name,
            role: result.user.role,
          });
        } catch {
          // Non-fatal
        }
      }
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.status(201).json(result.user);
    }
  );

  app.patch(
    '/api/admin/users/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const { status, role, unlock } = req.body || {};
      const result = authEngine.updateAdminUserStatusOrRole(
        req.adminSession!,
        req.params.id,
        { status, role, unlock },
        ip
      );
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.json(result.user);
    }
  );

  app.delete(
    '/api/admin/users/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const result = authEngine.deleteAdminUser(req.adminSession!, req.params.id, ip);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.json({ success: true });
    }
  );

  // ==================== LIVE CYBERSECURITY COMMAND ROUTES (CHIEF ADMIN ONLY) ====================

  app.get(
    '/api/admin/security/overview',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (req: AuthenticatedRequest, res) => {
      const isHttps =
        req.secure ||
        req.headers['x-forwarded-proto'] === 'https' ||
        Boolean(process.env.VERCEL);
      res.json(authEngine.getSecurityOverview(req.adminSession!.id, { isHttps }));
    }
  );

  app.post(
    '/api/admin/security/lockdown',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const enabled = Boolean(req.body?.enabled);
      const result = authEngine.setEmergencyLockdown(req.adminSession!, enabled, ip);
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      res.json({ success: true, ...result });
    }
  );

  app.post(
    '/api/admin/security/blocked-ips',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const actorIp = authEngine.getClientIp(req);
      const { ip, reason } = req.body || {};
      const result = authEngine.addBlockedIp(req.adminSession!, String(ip || ''), String(reason || ''), actorIp);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.status(201).json({ success: true, blockedIps: result.blockedIps });
    }
  );

  app.delete(
    '/api/admin/security/blocked-ips/:ip',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const actorIp = authEngine.getClientIp(req);
      const result = authEngine.removeBlockedIp(req.adminSession!, req.params.ip, actorIp);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      await authEngine.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
      return res.json({ success: true, blockedIps: result.blockedIps });
    }
  );

  app.post(
    '/api/admin/security/sessions/:handle/revoke',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (req: AuthenticatedRequest, res) => {
      const actorIp = authEngine.getClientIp(req);
      const result = authEngine.revokeSessionByHandle(req.adminSession!, req.params.handle, actorIp);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json({ success: true });
    }
  );

  // ==================== PORTAL VISITOR ANALYTICS ROUTES ====================

  app.post('/api/analytics/track', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'analytics-track', 120, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Telemetry rate limit exceeded.' });
    }

    const ua = String(req.headers['user-agent'] || '').toLowerCase();
    if (/bot|crawl|spider|headless|webdriver/.test(ua)) {
      return res.json({ ok: true, ignored: true });
    }

    const parsed = analyticsTrackSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const body = parsed.data;
    const rawPath = String(body.path || '/').trim().slice(0, 80) || '/';
    const rawTitle = String(body.title || 'Portal Page').replace(/[\r\n\t]/g, ' ').trim().slice(0, 120) || 'Portal Page';
    const rawDevice = body.device === 'Mobile' || body.device === 'Tablet' || body.device === 'Desktop'
      ? body.device
      : 'Desktop';
    const rawSource = String(body.source || 'Direct / Liaison Desk').replace(/[\r\n\t]/g, ' ').trim().slice(0, 60) || 'Direct / Liaison Desk';
    const rawVisitorId = String(body.visitorId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || `vis_${Date.now().toString(36)}`;
    const isNewSession = Boolean(body.isNewSession);

    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeFormatted = now.toISOString().slice(11, 19);

    if (!store.analytics || typeof store.analytics.totalPageViews !== 'number') {
      store.analytics = createEmptyAnalytics();
    }

    store.analytics.totalPageViews += 1;
    if (isNewSession || store.analytics.totalVisits === 0) {
      store.analytics.totalVisits += 1;
    }

    const visitorIdShort = rawVisitorId.slice(0, 12);
    if (!store.analytics.uniqueVisitors.includes(visitorIdShort) && store.analytics.uniqueVisitors.length < 5000) {
      store.analytics.uniqueVisitors.push(visitorIdShort);
    }

    if (!store.analytics.topPages[rawPath]) {
      store.analytics.topPages[rawPath] = {
        path: rawPath,
        title: rawTitle,
        views: 0,
        lastVisited: `${dateStr} ${timeFormatted}`
      };
    }
    store.analytics.topPages[rawPath].views += 1;
    store.analytics.topPages[rawPath].title = rawTitle;
    store.analytics.topPages[rawPath].lastVisited = `${dateStr} ${timeFormatted}`;

    if (rawDevice === 'Desktop') store.analytics.deviceCategories.desktop += 1;
    else if (rawDevice === 'Mobile') store.analytics.deviceCategories.mobile += 1;
    else store.analytics.deviceCategories.tablet += 1;

    store.analytics.trafficSources[rawSource] = (store.analytics.trafficSources[rawSource] || 0) + 1;

    if (!store.analytics.dailyVisits[dateStr]) {
      store.analytics.dailyVisits[dateStr] = { views: 0, visits: 0, date: dateStr };
    }
    store.analytics.dailyVisits[dateStr].views += 1;
    if (isNewSession) {
      store.analytics.dailyVisits[dateStr].visits += 1;
    }

    store.analytics.recentActivity = [
      {
        id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        path: rawPath,
        title: rawTitle,
        timestamp: `${dateStr} ${timeFormatted}`,
        device: rawDevice,
        source: rawSource,
        visitorIdShort
      },
      ...(store.analytics.recentActivity || [])
    ].slice(0, 50);

    persistAppStore();
    if (isSupabaseDbReady()) {
      await incrementDailyAnalyticsInSupabase({
        dateKey: dateStr,
        viewsInc: 1,
        visitsInc: isNewSession ? 1 : 0,
        desktopInc: rawDevice === 'Desktop' ? 1 : 0,
        mobileInc: rawDevice === 'Mobile' ? 1 : 0,
        tabletInc: rawDevice === 'Tablet' ? 1 : 0,
        analytics: store.analytics,
      }).catch((err) => {
        console.warn('Supabase analytics sync warning:', err instanceof Error ? err.message : err);
      });
    }
    return res.status(202).json({ ok: true });
  });

  app.get(
    '/api/analytics',
    requireAdminAuth(),
    async (_req, res) => {
      if (isSupabaseDbReady()) {
        const liveAnalytics = await fetchAnalyticsFromSupabase().catch(() => null);
        if (liveAnalytics) {
          store.analytics = {
            ...createEmptyAnalytics(liveAnalytics.baselineDate),
            ...liveAnalytics,
          };
        }
      }
      res.json(store.analytics || createEmptyAnalytics());
    }
  );

  app.post(
    '/api/analytics/reset',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      store.analytics = createEmptyAnalytics(new Date().toISOString());
      try {
        await syncAnalyticsToSupabase(store.analytics);
        await persistAppStoreAsync();
        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          'Analytics Baseline Reset',
          'WARNING',
          ip,
          'Portal visitor analytics reset to fresh zero baseline.'
        );
        await authEngine.flushSupabaseSyncs();
        return res.json(store.analytics);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to reset analytics in database.' });
      }
    }
  );

  // ==================== CONSTITUENCY PORTAL API ROUTES ====================

  const ensureVercelDbReadyOr503 = (res: express.Response): boolean => {
    if (process.env.VERCEL && !isSupabaseDbReady()) {
      res.status(503).json({
        error: 'Database environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) are missing on this Vercel deployment.',
        code: 'DATABASE_UNCONFIGURED',
      });
      return false;
    }
    return true;
  };

  // Stats
  app.get('/api/stats', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        const map = await fetchPortalSettingsMapFromSupabase();
        const liveStats = map?.get('stats') as AppStoreState['stats'] | undefined;
        if (liveStats) store.stats = { ...store.stats, ...liveStats };
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load statistics from database.' });
      }
    }
    return res.json(store.stats);
  });
  app.put(
    '/api/stats',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = statsUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      store.stats = parsed.data;
      try {
        await syncPortalSettingToSupabase('stats', store.stats, req.adminSession?.email || 'admin');
        await persistAppStoreAsync();
        return res.json(store.stats);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to persist stats to database.' });
      }
    }
  );

  // Projects
  app.get('/api/projects', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        store.projects = await fetchProjectsFromSupabase();
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load projects from database.' });
      }
    }
    return res.json(store.projects);
  });
  app.post(
    '/api/projects',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      const parsed = projectSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const newProj: Project = { ...parsed.data, id: `proj-${Date.now()}` };
      try {
        await syncProjectToSupabase(newProj);
        store.projects.unshift(newProj);
        await persistAppStoreAsync();
        return res.status(201).json(newProj);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to save project to database.' });
      }
    }
  );
  app.put(
    '/api/projects/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.projects = await fetchProjectsFromSupabase().catch(() => store.projects);
      }
      const { id } = req.params;
      const index = store.projects.findIndex(p => p.id === id);
      if (index === -1) return res.status(404).json({ error: 'Project not found' });
      const parsed = projectUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const patch = Object.fromEntries(
        Object.entries(parsed.data).filter(([, value]) => value !== undefined)
      ) as Partial<Project>;
      const updated: Project = { ...store.projects[index], ...patch, id };
      try {
        await syncProjectToSupabase(updated);
        store.projects[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update project in database.' });
      }
    }
  );
  app.delete(
    '/api/projects/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      const { id } = req.params;
      try {
        await deleteProjectFromSupabase(id);
        store.projects = store.projects.filter(p => p.id !== id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete project from database.' });
      }
    }
  );

  // Legislative
  app.get('/api/legislative', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        store.legislative = await fetchLegislativeFromSupabase();
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load legislative records from database.' });
      }
    }
    return res.json(store.legislative);
  });
  app.post(
    '/api/legislative',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    async (req, res) => {
      const parsed = legislativeSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const item: LegislativeRecord = { ...parsed.data, id: `leg-${Date.now()}` };
      try {
        await syncLegislativeToSupabase(item);
        store.legislative.unshift(item);
        await persistAppStoreAsync();
        return res.status(201).json(item);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to save legislative record to database.' });
      }
    }
  );
  app.put(
    '/api/legislative/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.legislative = await fetchLegislativeFromSupabase().catch(() => store.legislative);
      }
      const { id } = req.params;
      const index = store.legislative.findIndex(l => l.id === id);
      if (index === -1) return res.status(404).json({ error: 'Record not found' });
      const parsed = legislativeUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated: LegislativeRecord = { ...store.legislative[index], ...parsed.data, id };
      try {
        await syncLegislativeToSupabase(updated);
        store.legislative[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update legislative record in database.' });
      }
    }
  );
  app.delete(
    '/api/legislative/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    async (req, res) => {
      try {
        await deleteLegislativeFromSupabase(req.params.id);
        store.legislative = store.legislative.filter(l => l.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete legislative record from database.' });
      }
    }
  );

  // Programs
  app.get('/api/programs', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        store.programs = await fetchProgramsFromSupabase();
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load empowerment programs from database.' });
      }
    }
    return res.json(store.programs);
  });
  app.post(
    '/api/programs',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      const parsed = programSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const item: EmpowermentProgram = { ...parsed.data, id: `prog-${Date.now()}` };
      try {
        await syncProgramToSupabase(item);
        store.programs.unshift(item);
        await persistAppStoreAsync();
        return res.status(201).json(item);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to save programme to database.' });
      }
    }
  );
  app.put(
    '/api/programs/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.programs = await fetchProgramsFromSupabase().catch(() => store.programs);
      }
      const { id } = req.params;
      const index = store.programs.findIndex(p => p.id === id);
      if (index === -1) return res.status(404).json({ error: 'Program not found' });
      const parsed = programUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated: EmpowermentProgram = { ...store.programs[index], ...parsed.data, id };
      try {
        await syncProgramToSupabase(updated);
        store.programs[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update programme in database.' });
      }
    }
  );
  app.delete(
    '/api/programs/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      try {
        await deleteProgramFromSupabase(req.params.id);
        store.programs = store.programs.filter(p => p.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete programme from database.' });
      }
    }
  );

  // News
  app.get('/api/news', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        store.news = await fetchNewsFromSupabase();
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load news articles from database.' });
      }
    }
    return res.json(store.news);
  });
  app.post(
    '/api/news',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      const parsed = newsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const item: NewsArticle = { ...parsed.data, id: `news-${Date.now()}` };
      try {
        await syncNewsToSupabase(item);
        store.news.unshift(item);
        await persistAppStoreAsync();
        return res.status(201).json(item);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to publish news article to database.' });
      }
    }
  );
  app.put(
    '/api/news/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.news = await fetchNewsFromSupabase().catch(() => store.news);
      }
      const { id } = req.params;
      const index = store.news.findIndex(n => n.id === id);
      if (index === -1) return res.status(404).json({ error: 'Article not found' });
      const parsed = newsUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const patch = Object.fromEntries(
        Object.entries(parsed.data).filter(([, value]) => value !== undefined)
      ) as Partial<NewsArticle>;
      const updated: NewsArticle = { ...store.news[index], ...patch, id };
      try {
        await syncNewsToSupabase(updated);
        store.news[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update news article in database.' });
      }
    }
  );
  app.delete(
    '/api/news/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      try {
        await deleteNewsFromSupabase(req.params.id);
        store.news = store.news.filter(n => n.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete news article from database.' });
      }
    }
  );

  // Gallery
  app.get('/api/gallery', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        const liveGallery = await fetchGalleryFromSupabase();
        if (liveGallery) store.gallery = sanitizeGalleryList(liveGallery);
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load gallery items from database.' });
      }
    }
    return res.json(store.gallery);
  });
  app.post(
    '/api/gallery',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      const parsed = gallerySchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      if (isSupabaseDbReady()) {
        const liveGallery = await fetchGalleryFromSupabase().catch(() => null);
        if (liveGallery) store.gallery = sanitizeGalleryList(liveGallery);
      }
      const rawItem: GalleryItem = { ...parsed.data, id: `gal-${Date.now()}` };
      const sanitizedList = sanitizeGalleryList([rawItem, ...store.gallery]);
      const created = sanitizedList[0] || rawItem;
      try {
        await syncGalleryToSupabase(created);
        store.gallery = sanitizedList;
        await persistAppStoreAsync();
        return res.status(201).json(created);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to save gallery item to database.' });
      }
    }
  );
  app.put(
    '/api/gallery/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        const liveGallery = await fetchGalleryFromSupabase().catch(() => null);
        if (liveGallery) store.gallery = sanitizeGalleryList(liveGallery);
      }
      const { id } = req.params;
      const index = store.gallery.findIndex(g => g.id === id);
      if (index === -1) return res.status(404).json({ error: 'Gallery item not found' });
      const parsed = galleryUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const nextList = sanitizeGalleryList(
        store.gallery.map((g, idx) => (idx === index ? { ...g, ...parsed.data, id } : g))
      );
      const updatedItem = nextList.find(g => g.id === id) || nextList[index];
      try {
        await syncGalleryToSupabase(updatedItem);
        store.gallery = nextList;
        await persistAppStoreAsync();
        return res.json(updatedItem);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update gallery item in database.' });
      }
    }
  );
  app.delete(
    '/api/gallery/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      try {
        await deleteGalleryFromSupabase(req.params.id);
        store.gallery = store.gallery.filter(g => g.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete gallery item from database.' });
      }
    }
  );

  // Contacts (public submission allowed; admin read/update protected)
  app.get(
    '/api/contacts',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (_req, res) => {
      if (isSupabaseDbReady()) {
        try {
          store.contacts = await fetchContactsFromSupabase();
        } catch (err: any) {
          return res.status(503).json({ error: err?.message || 'Unable to load contact enquiries from database.' });
        }
      }
      return res.json(store.contacts);
    }
  );
  app.post('/api/contacts', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    if (hasTriggeredHoneypot(req.body)) {
      authEngine.logEvent('Public Portal', 'Spam Filter', 'Honeypot Triggered (Enquiry)', 'WARNING', ip, 'Blocked automated bot contact submission.');
      return res.status(400).json({ error: 'Invalid submission detected.' });
    }
    const rate = authEngine.checkRateLimit(ip, 'contact-submit', 25, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many enquiry submissions. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }
    const parsed = contactSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const { website: _w, _hp: _h, ...cleanContact } = parsed.data;
    const item: ContactSubmission = {
      ...cleanContact,
      id: `con-${Date.now()}`,
      date: new Date().toISOString().split('T')[0],
      status: 'Unread'
    };
    try {
      await syncContactToSupabase(item);
      store.contacts.unshift(item);
      await persistAppStoreAsync();
      return res.status(201).json(item);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to submit enquiry to database.' });
    }
  });
  app.put(
    '/api/contacts/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.contacts = await fetchContactsFromSupabase().catch(() => store.contacts);
      }
      const { id } = req.params;
      const index = store.contacts.findIndex(c => c.id === id);
      if (index === -1) return res.status(404).json({ error: 'Contact not found' });
      const parsed = contactUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated: ContactSubmission = { ...store.contacts[index], ...parsed.data, id };
      try {
        await syncContactToSupabase(updated);
        store.contacts[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update contact enquiry in database.' });
      }
    }
  );

  app.delete(
    '/api/contacts/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.contacts = await fetchContactsFromSupabase().catch(() => store.contacts);
      }
      const exists = store.contacts.some(c => c.id === req.params.id);
      if (!exists) {
        return res.status(404).json({ error: 'Contact not found' });
      }
      try {
        await deleteContactFromSupabase(req.params.id);
        store.contacts = store.contacts.filter(c => c.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete contact enquiry from database.' });
      }
    }
  );

  // Translations
  app.get('/api/translations', async (_req, res) => {
    if (!ensureVercelDbReadyOr503(res)) return;
    if (isSupabaseDbReady()) {
      try {
        const map = await fetchPortalSettingsMapFromSupabase();
        const liveTrans = map?.get('translations') as Partial<Translations> | undefined;
        if (liveTrans) {
          const mergedTranslations: Translations = { ...DEFAULT_TRANSLATIONS };
          for (const [key, value] of Object.entries(liveTrans)) {
            if (value) mergedTranslations[key] = value;
          }
          store.translations = mergedTranslations;
        }
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load translations from database.' });
      }
    }
    return res.json(store.translations);
  });
  app.put(
    '/api/translations',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Translation Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: 'Invalid translations payload.' });
      }
      if (isSupabaseDbReady()) {
        const map = await fetchPortalSettingsMapFromSupabase().catch(() => null);
        const liveTrans = map?.get('translations') as Partial<Translations> | undefined;
        if (liveTrans) {
          const mergedTranslations: Translations = { ...DEFAULT_TRANSLATIONS };
          for (const [key, value] of Object.entries(liveTrans)) {
            if (value) mergedTranslations[key] = value;
          }
          store.translations = mergedTranslations;
        }
      }
      const nextTranslations = { ...store.translations, ...body };
      try {
        await syncPortalSettingToSupabase('translations', nextTranslations, req.adminSession?.email || 'admin');
        store.translations = nextTranslations;
        await persistAppStoreAsync();
        return res.json(store.translations);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to save translations to database.' });
      }
    }
  );

  // Applications (public submission allowed; admin read/update/delete protected to prevent PII exposure)
  app.get('/api/applications/track', async (req, res) => {
    const ref = String(req.query.ref || '').trim().toUpperCase();
    const verifier = String(req.query.verifier || '').trim().toLowerCase();
    if (!ref) {
      return res.status(400).json({ error: 'Application reference number is required.' });
    }
    if (isSupabaseDbReady()) {
      store.applications = await fetchApplicationsFromSupabase().catch(() => store.applications);
    }

    const matched = store.applications.find(a => {
      const refCode = (a.referenceNumber || '').trim().toUpperCase();
      if (refCode !== ref) return false;
      if (verifier) {
        const cleanAppPhone = (a.phone || '').replace(/[\s-]/g, '').toLowerCase();
        const cleanInputPhone = verifier.replace(/[\s-]/g, '').toLowerCase();
        const matchesPhone = Boolean(cleanAppPhone) && (cleanAppPhone.includes(cleanInputPhone) || cleanInputPhone.includes(cleanAppPhone));
        const matchesEmail = Boolean(a.email) && a.email.toLowerCase() === verifier;
        return matchesPhone || matchesEmail;
      }
      return true;
    });

    if (!matched) {
      return res.status(404).json({ error: 'No application found matching the provided reference number and verification details.' });
    }

    return res.json(sanitizePublicTrackingRecord(matched));
  });

  app.get(
    '/api/applications',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (_req, res) => {
      if (isSupabaseDbReady()) {
        try {
          store.applications = await fetchApplicationsFromSupabase();
        } catch (err: any) {
          return res.status(503).json({ error: err?.message || 'Unable to load applications from database.' });
        }
      }
      return res.json(store.applications);
    }
  );
  app.post('/api/applications', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    if (hasTriggeredHoneypot(req.body)) {
      authEngine.logEvent('Public Portal', 'Spam Filter', 'Honeypot Triggered (Application)', 'WARNING', ip, 'Blocked automated bot application submission.');
      return res.status(400).json({ error: 'Invalid submission detected.' });
    }
    const rate = authEngine.checkRateLimit(ip, 'application-submit', 25, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many application submissions from this network. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }
    const parsed = programApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const { website: _w, _hp: _h, referenceCode, ...cleanApp } = parsed.data;
    const rawRef = cleanApp.referenceNumber || referenceCode || `DAN-EMP-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    const appItem: ProgramApplication = {
      ...cleanApp,
      email: cleanApp.email || '',
      id: cleanApp.id || `app-${Date.now()}`,
      referenceNumber: String(rawRef).trim(),
      date: cleanApp.date || new Date().toISOString().split('T')[0],
      status: (cleanApp.status as ProgramApplication['status']) || 'SUBMITTED'
    };
    try {
      await syncApplicationToSupabase(appItem);
      store.applications.unshift(appItem);
      await persistAppStoreAsync();
      return res.status(201).json(appItem);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save application to database.' });
    }
  });
  // Application Draft Persistence (replaces browser localStorage drafts)
  app.post('/api/applications/drafts', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'application-draft', 30, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many draft saves. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }
    const parsed = applicationDraftSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const draftKey =
      parsed.data.draftKey || `DRF-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
    const savedAt = new Date().toISOString();
    const draftObj = {
      draftKey,
      programId: parsed.data.programId || '',
      step: parsed.data.step || 1,
      data: parsed.data.data,
      savedAt
    };
    try {
      await syncDraftToSupabase(draftObj);
      store.applicationDrafts[draftKey] = draftObj;
      // Cap retained drafts at 200 (evict oldest)
      const keys = Object.keys(store.applicationDrafts);
      if (keys.length > 200) {
        const oldest = keys
          .map(k => ({ k, t: store.applicationDrafts[k].savedAt }))
          .sort((a, b) => a.t.localeCompare(b.t))
          .slice(0, keys.length - 200);
        for (const o of oldest) delete store.applicationDrafts[o.k];
      }
      await persistAppStoreAsync();
      return res.status(201).json(store.applicationDrafts[draftKey]);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save draft to database.' });
    }
  });

  app.get('/api/applications/drafts/:key', async (req, res) => {
    const key = String(req.params.key || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(key)) {
      return res.status(400).json({ error: 'Invalid draft code format.' });
    }
    if (isSupabaseDbReady()) {
      const liveDraft = await fetchApplicationDraftByKeyFromSupabase(key).catch(() => null);
      if (liveDraft) store.applicationDrafts[key] = liveDraft;
    }
    const draft = store.applicationDrafts[key];
    if (!draft) {
      return res.status(404).json({ error: 'No saved draft found for that draft code.' });
    }
    return res.json(draft);
  });

  app.put(
    '/api/applications/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.applications = await fetchApplicationsFromSupabase().catch(() => store.applications);
      }
      const { id } = req.params;
      const index = store.applications.findIndex(a => a.id === id);
      if (index === -1) return res.status(404).json({ error: 'Application not found' });
      const parsed = applicationAdminUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated: ProgramApplication = { ...store.applications[index], ...parsed.data, id };
      try {
        await syncApplicationToSupabase(updated);
        store.applications[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update application in database.' });
      }
    }
  );
  app.delete(
    '/api/applications/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.applications = await fetchApplicationsFromSupabase().catch(() => store.applications);
      }
      const exists = store.applications.some(a => a.id === req.params.id);
      if (!exists) {
        return res.status(404).json({ error: 'Application not found' });
      }
      try {
        await deleteApplicationFromSupabase(req.params.id);
        store.applications = store.applications.filter(a => a.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete application from database.' });
      }
    }
  );

  // Petitions & Service Tickets
  app.get('/api/petitions/track', async (req, res) => {
    const ref = String(req.query.ref || '').trim().toUpperCase();
    if (!ref) {
      return res.status(400).json({ error: 'Reference number is required.' });
    }
    if (isSupabaseDbReady()) {
      const [livePetitions, liveApps] = await Promise.all([
        fetchPetitionsFromSupabase().catch(() => store.petitions),
        fetchApplicationsFromSupabase().catch(() => store.applications),
      ]);
      store.petitions = livePetitions;
      store.applications = liveApps;
    }

    const foundPetition = store.petitions.find(p => (p.referenceNumber || '').trim().toUpperCase() === ref);
    const foundApp = foundPetition || store.applications.find(a => (a.referenceNumber || '').trim().toUpperCase() === ref);

    if (!foundApp) {
      return res.status(404).json({ error: 'No petition or ticket found matching that reference number.' });
    }

    return res.json(sanitizePublicTrackingRecord(foundApp));
  });

  app.get(
    '/api/petitions',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (_req, res) => {
      if (isSupabaseDbReady()) {
        try {
          store.petitions = await fetchPetitionsFromSupabase();
        } catch (err: any) {
          return res.status(503).json({ error: err?.message || 'Unable to load petitions from database.' });
        }
      }
      return res.json(store.petitions);
    }
  );
  app.post('/api/petitions', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    if (hasTriggeredHoneypot(req.body)) {
      authEngine.logEvent('Public Portal', 'Spam Filter', 'Honeypot Triggered (Petition)', 'WARNING', ip, 'Blocked automated bot petition submission.');
      return res.status(400).json({ error: 'Invalid submission detected.' });
    }
    const rate = authEngine.checkRateLimit(ip, 'petition-submit', 25, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many petition submissions. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }
    const parsed = petitionSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const { website: _w, _hp: _h, ...cleanPetition } = parsed.data;
    const rawRef = cleanPetition.referenceNumber || `DAN-PET-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    const item: ProgramApplication = {
      id: cleanPetition.id || `ticket-${Date.now()}`,
      referenceNumber: String(rawRef).trim(),
      programId: cleanPetition.programId || 'prog-custom-ticket',
      programTitle: cleanPetition.programTitle,
      programCategory: cleanPetition.programCategory || 'Constituency Petition',
      applicantName: cleanPetition.applicantName,
      email: cleanPetition.email || 'constituent@danmayeyabo.gov.ng',
      phone: cleanPetition.phone,
      wardOrTown: cleanPetition.wardOrTown,
      qualifications: cleanPetition.qualifications || cleanPetition.programCategory || 'Community Petition',
      statement: cleanPetition.statement,
      date: cleanPetition.date || new Date().toISOString().split('T')[0],
      status: (cleanPetition.status as ProgramApplication['status']) || 'SUBMITTED',
      currentStage: cleanPetition.currentStage || 'SUBMITTED',
      notes: cleanPetition.notes,
      timeline: cleanPetition.timeline
    };
    try {
      await syncPetitionToSupabase(item);
      store.petitions.unshift(item);
      await persistAppStoreAsync();
      return res.status(201).json(item);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to submit petition to database.' });
    }
  });
  app.put(
    '/api/petitions/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.petitions = await fetchPetitionsFromSupabase().catch(() => store.petitions);
      }
      const { id } = req.params;
      const index = store.petitions.findIndex(p => p.id === id);
      if (index === -1) return res.status(404).json({ error: 'Petition not found' });
      const parsed = applicationAdminUpdateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated: ProgramApplication = { ...store.petitions[index], ...parsed.data, id };
      try {
        await syncPetitionToSupabase(updated);
        store.petitions[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update petition in database.' });
      }
    }
  );
  app.delete(
    '/api/petitions/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.petitions = await fetchPetitionsFromSupabase().catch(() => store.petitions);
      }
      const exists = store.petitions.some(p => p.id === req.params.id);
      if (!exists) {
        return res.status(404).json({ error: 'Petition not found' });
      }
      try {
        await deletePetitionFromSupabase(req.params.id);
        store.petitions = store.petitions.filter(p => p.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete petition from database.' });
      }
    }
  );

  // ==================== TOWN HALL & CIVIC PRIORITY FORUM ROUTES ====================

  app.get('/api/townhall', async (_req, res) => {
    if (isSupabaseDbReady()) {
      try {
        store.townHallTopics = await fetchTownHallFromSupabase();
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load town hall topics from database.' });
      }
    }
    return res.json(store.townHallTopics);
  });

  app.post('/api/townhall', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    if (hasTriggeredHoneypot(req.body)) {
      authEngine.logEvent('Public Portal', 'Spam Filter', 'Honeypot Triggered (Town Hall)', 'WARNING', ip, 'Blocked automated town hall proposal.');
      return res.status(400).json({ error: 'Invalid submission detected.' });
    }
    const rate = authEngine.checkRateLimit(ip, 'townhall-create', 25, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many proposals submitted. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }
    const parsed = townHallTopicCreateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const { website: _w, _hp: _h, ...clean } = parsed.data;
    const topic: TownHallTopic = {
      id: `th-${Date.now()}`,
      title: clean.title,
      category: clean.category === 'Infrastructure' ? 'Water & Infrastructure' : clean.category,
      description: clean.description,
      author: clean.author,
      date: new Date().toISOString().split('T')[0],
      votes: 1,
      commentsCount: 0,
      status: 'Open',
      comments: []
    };
    try {
      await syncTopicToSupabase(topic);
      store.townHallTopics.unshift(topic);
      await persistAppStoreAsync();
      return res.status(201).json(topic);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to create town hall topic in database.' });
    }
  });

  app.post('/api/townhall/:id/vote', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'townhall-vote', 30, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: `Rate limit reached. Try again in ${rate.retryAfterSeconds}s.` });
    }
    if (isSupabaseDbReady()) {
      store.townHallTopics = await fetchTownHallFromSupabase().catch(() => store.townHallTopics);
    }
    const index = store.townHallTopics.findIndex(t => t.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Town hall proposal not found.' });
    }
    const updated: TownHallTopic = {
      ...store.townHallTopics[index],
      votes: (store.townHallTopics[index].votes || 0) + 1
    };
    try {
      await syncTopicToSupabase(updated);
      store.townHallTopics[index] = updated;
      await persistAppStoreAsync();
      return res.json(updated);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save vote to database.' });
    }
  });

  app.post('/api/townhall/:id/comments', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    if (hasTriggeredHoneypot(req.body)) {
      return res.status(400).json({ error: 'Invalid comment submission.' });
    }
    const rate = authEngine.checkRateLimit(ip, 'townhall-comment', 20, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: `Too many comments posted. Wait ${rate.retryAfterSeconds}s.` });
    }
    if (isSupabaseDbReady()) {
      store.townHallTopics = await fetchTownHallFromSupabase().catch(() => store.townHallTopics);
    }
    const index = store.townHallTopics.findIndex(t => t.id === req.params.id);
    if (index === -1) {
      return res.status(404).json({ error: 'Town hall proposal not found.' });
    }
    const parsed = townHallCommentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    const newComment = {
      id: `c-${Date.now()}`,
      author: parsed.data.author,
      text: parsed.data.text,
      date: new Date().toISOString().split('T')[0],
      isVerifiedConstituent: true
    };
    const current = store.townHallTopics[index];
    const updatedComments = [newComment, ...(current.comments || [])].slice(0, 200);
    const updated: TownHallTopic = {
      ...current,
      comments: updatedComments,
      commentsCount: (current.commentsCount || 0) + 1
    };
    try {
      await syncTopicToSupabase(updated);
      store.townHallTopics[index] = updated;
      await persistAppStoreAsync();
      return res.status(201).json(updated);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save town hall comment to database.' });
    }
  });

  app.put(
    '/api/townhall/:id/status',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.townHallTopics = await fetchTownHallFromSupabase().catch(() => store.townHallTopics);
      }
      const index = store.townHallTopics.findIndex(t => t.id === req.params.id);
      if (index === -1) return res.status(404).json({ error: 'Town hall proposal not found.' });
      const parsed = townHallStatusSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated: TownHallTopic = {
        ...store.townHallTopics[index],
        status: parsed.data.status
      };
      try {
        await syncTopicToSupabase(updated);
        store.townHallTopics[index] = updated;
        await persistAppStoreAsync();
        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update town hall status in database.' });
      }
    }
  );

  app.delete(
    '/api/townhall/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    async (req, res) => {
      if (isSupabaseDbReady()) {
        store.townHallTopics = await fetchTownHallFromSupabase().catch(() => store.townHallTopics);
      }
      const exists = store.townHallTopics.some(t => t.id === req.params.id);
      if (!exists) {
        return res.status(404).json({ error: 'Town hall proposal not found.' });
      }
      try {
        await deleteTopicFromSupabase(req.params.id);
        store.townHallTopics = store.townHallTopics.filter(t => t.id !== req.params.id);
        await persistAppStoreAsync();
        return res.json({ success: true });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to delete town hall proposal from database.' });
      }
    }
  );

  // ==================== VIDEO & MEDIA ENGAGEMENT ROUTES ====================

  function getOrCreateMediaRecord(rawId: string): MediaEngagementItem {
    const cleanId = rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'default-media';
    if (!store.mediaEngagement[cleanId]) {
      store.mediaEngagement[cleanId] = {
        mediaId: cleanId,
        views: 0,
        likes: 0,
        comments: [],
        updatedAt: new Date().toISOString()
      };
    }
    return store.mediaEngagement[cleanId];
  }

  app.get('/api/media/engagement', async (_req, res) => {
    if (isSupabaseDbReady()) {
      try {
        const liveEngagement = await fetchMediaEngagementFromSupabase();
        if (liveEngagement) {
          store.mediaEngagement = { ...liveEngagement };
        }
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load media engagement from database.' });
      }
    }
    return res.json(store.mediaEngagement);
  });

  app.get('/api/media/:id/engagement', async (req, res) => {
    if (isSupabaseDbReady()) {
      try {
        const liveEngagement = await fetchMediaEngagementFromSupabase();
        if (liveEngagement) {
          store.mediaEngagement = { ...liveEngagement };
        }
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to load media metrics from database.' });
      }
    }
    const item = getOrCreateMediaRecord(req.params.id);
    return res.json(item);
  });

  app.post('/api/media/:id/view', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'media-view', 60, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: 'View tracking rate limit reached.' });
    }
    if (isSupabaseDbReady()) {
      try {
        const liveEngagement = await fetchMediaEngagementFromSupabase();
        if (liveEngagement) {
          store.mediaEngagement = { ...liveEngagement };
        }
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to sync media metrics from database.' });
      }
    }
    const item = getOrCreateMediaRecord(req.params.id);
    item.views += 1;
    item.updatedAt = new Date().toISOString();
    try {
      await syncMediaEngagementToSupabase(item);
      await persistAppStoreAsync();
      return res.json(item);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to record view in database.' });
    }
  });

  app.post('/api/media/:id/like', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'media-like', 40, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Like rate limit reached.' });
    }
    const parsed = mediaLikeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    if (isSupabaseDbReady()) {
      try {
        const liveEngagement = await fetchMediaEngagementFromSupabase();
        if (liveEngagement) {
          store.mediaEngagement = { ...liveEngagement };
        }
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to sync media metrics from database.' });
      }
    }
    const item = getOrCreateMediaRecord(req.params.id);
    if (parsed.data.action === 'unlike') {
      item.likes = Math.max(0, item.likes - 1);
    } else {
      item.likes += 1;
    }
    item.updatedAt = new Date().toISOString();
    try {
      await syncMediaEngagementToSupabase(item);
      await persistAppStoreAsync();
      return res.json(item);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save like to database.' });
    }
  });

  app.post('/api/media/:id/comments', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    if (hasTriggeredHoneypot(req.body)) {
      return res.status(400).json({ error: 'Invalid comment submission.' });
    }
    const rate = authEngine.checkRateLimit(ip, 'media-comment', 20, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: `Too many comments posted. Wait ${rate.retryAfterSeconds}s.` });
    }
    const parsed = mediaCommentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }
    if (isSupabaseDbReady()) {
      try {
        const liveEngagement = await fetchMediaEngagementFromSupabase();
        if (liveEngagement) {
          store.mediaEngagement = { ...liveEngagement };
        }
      } catch (err: any) {
        return res.status(503).json({ error: err?.message || 'Unable to sync media metrics from database.' });
      }
    }
    const item = getOrCreateMediaRecord(req.params.id);
    const newComment = {
      id: `comm-${Date.now()}`,
      author: parsed.data.author || 'Constituent Observer',
      ward: parsed.data.ward || 'Yabo / Shagari',
      text: parsed.data.text,
      date: 'Just now',
      likes: 1
    };
    item.comments = [newComment, ...(item.comments || [])].slice(0, 200);
    item.updatedAt = new Date().toISOString();
    try {
      await syncMediaEngagementToSupabase(item);
      await persistAppStoreAsync();
      return res.status(201).json(item);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save comment to database.' });
    }
  });

  // ==================== HARDENED MEDIA & DOCUMENT UPLOAD ROUTES ====================

  function validateUploadBucketAndPathAuthorization(params: {
    bucket: string;
    storagePath: string;
    isAdminCaller: boolean;
    agentId?: string;
  }): { ok: true; cleanPath: string } | { ok: false; status: number; error: string } {
    const { bucket, storagePath, isAdminCaller, agentId } = params;
    if (bucket !== 'portal-public-media' && bucket !== 'media-vault') {
      return { ok: false, status: 400, error: 'Unsupported storage bucket.' };
    }
    const cleanPath = String(storagePath || '').trim().replace(/^\/+/, '');
    if (!cleanPath || cleanPath.length > 300 || cleanPath.includes('..') || cleanPath.includes('\\')) {
      return { ok: false, status: 400, error: 'Invalid storage path.' };
    }
    if (bucket === 'portal-public-media') {
      if (!isAdminCaller) {
        return { ok: false, status: 401, error: 'Administrator authentication required for public media uploads.' };
      }
      return { ok: true, cleanPath };
    }
    if (cleanPath.startsWith('admin/')) {
      if (!isAdminCaller) {
        return { ok: false, status: 401, error: 'Administrator authentication required for admin vault uploads.' };
      }
      return { ok: true, cleanPath };
    }
    if (cleanPath.startsWith('agents/')) {
      const parts = cleanPath.split('/');
      const pathAgentId = parts[1] || '';
      if (!isAdminCaller && (!agentId || pathAgentId !== agentId)) {
        return { ok: false, status: 403, error: 'Not authorized to upload into this agent folder.' };
      }
      return { ok: true, cleanPath };
    }
    if (cleanPath.startsWith('citizens/')) {
      return { ok: true, cleanPath };
    }
    if (!isAdminCaller) {
      return { ok: false, status: 401, error: 'Authentication required for this storage location.' };
    }
    return { ok: true, cleanPath };
  }

  app.post('/api/uploads/supabase-sign', async (req, res) => {
    const { bucket, storagePath, upsert } = req.body || {};
    if (!bucket || !storagePath) {
      return res.status(400).json({ error: 'bucket and storagePath are required.' });
    }
    await ensureAuthFreshFromSupabase().catch(() => undefined);
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const { token } = extractAuthFromRequest(req);
    const resolved = token ? authEngine.resolveSessionFromToken(token) : { session: null };
    const isAdminCaller = Boolean(resolved.session && resolved.session.scope === 'FULL_ACCESS');
    const agentResolved = electionStore.resolveAgentSession(req);

    if (!isAdminCaller && authEngine.isEmergencyLockdownActive()) {
      return res.status(503).json({
        error: 'Public uploads are temporarily paused during administrative security maintenance.',
        code: 'LOCKDOWN_ACTIVE',
      });
    }

    const authz = validateUploadBucketAndPathAuthorization({
      bucket: String(bucket),
      storagePath: String(storagePath),
      isAdminCaller,
      agentId: agentResolved.agent?.id,
    });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    try {
      const signed = await createSupabaseSignedUploadUrl({
        bucketName: String(bucket),
        storagePath: authz.cleanPath,
        upsert: Boolean(upsert),
      });
      if (!signed) {
        return res.status(500).json({ error: 'Failed to create Supabase signed upload URL.' });
      }
      return res.json(signed);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to sign upload URL.' });
    }
  });

  app.post('/api/uploads/register-supabase', requirePublicWritesOpen, async (req, res) => {
    const parsed = publicRegisterSupabaseUploadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    await ensureAuthFreshFromSupabase().catch(() => undefined);
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const { token } = extractAuthFromRequest(req);
    const resolved = token ? authEngine.resolveSessionFromToken(token) : { session: null };
    const isAdminCaller = Boolean(resolved.session && resolved.session.scope === 'FULL_ACCESS');
    const agentResolved = electionStore.resolveAgentSession(req);

    const rawBucket = parsed.data.storageBucket || parsed.data.bucket;
    const targetBucket =
      rawBucket ||
      (parsed.data.visibility === 'public' ? 'portal-public-media' : 'media-vault');

    const authz = validateUploadBucketAndPathAuthorization({
      bucket: targetBucket,
      storagePath: parsed.data.storagePath,
      isAdminCaller,
      agentId: agentResolved.agent?.id || parsed.data.agentId,
    });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const resolvedMime = resolveVaultMimeType(parsed.data.mimeType, parsed.data.fileName);
    if (!resolvedMime) {
      return res.status(400).json({ error: 'Unsupported or restricted file format.' });
    }

    const cfg = getSupabaseEnvConfig();
    if (!cfg.url) {
      return res.status(500).json({ error: 'Supabase URL is not configured on the server.' });
    }

    const encodedPath = authz.cleanPath
      .split('/')
      .filter(Boolean)
      .map((s) => encodeURIComponent(s))
      .join('/');
    const cloudUrl =
      parsed.data.cloudUrl && isTrustedCloudMediaUrl(parsed.data.cloudUrl)
        ? parsed.data.cloudUrl
        : targetBucket === 'portal-public-media'
        ? `${cfg.url}/storage/v1/object/public/${targetBucket}/${encodedPath}`
        : `${cfg.url}/storage/v1/object/${targetBucket}/${encodedPath}`;

    const sha256 =
      parsed.data.sha256 ||
      `0000000000000000000000000000000000000000000000000000000000000000`;

    try {
      const saved = await registerCloudBackedUpload({
        id: parsed.data.id,
        fileName: parsed.data.fileName,
        mimeType: resolvedMime,
        sizeBytes: parsed.data.sizeBytes,
        sha256,
        visibility: isAdminCaller ? parsed.data.visibility : 'private',
        category: parsed.data.category,
        folder: parsed.data.folder,
        uploadedBy: isAdminCaller
          ? resolved.session!.email
          : agentResolved.agent
            ? agentResolved.agent.agentName
            : 'public-citizen',
        ownerAgentId: agentResolved.agent?.id || parsed.data.agentId,
        storageBucket: targetBucket,
        cloudUrl,
        cloudPath: authz.cleanPath,
      });
      await storageBackend.flushPendingWrites();
      return res.status(201).json(saved);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to register Supabase upload.' });
    }
  });

  app.post('/api/uploads/supabase-verify', async (req, res) => {
    const { bucket, storagePath } = req.body || {};
    if (!bucket || !storagePath) {
      return res.status(400).json({ error: 'bucket and storagePath are required.' });
    }
    try {
      const result = await verifySupabaseObjectExists(String(bucket), String(storagePath));
      return res.json(result);
    } catch {
      return res.json({ exists: false });
    }
  });

  app.post('/api/uploads', requirePublicWritesOpen, async (req, res) => {
    const ip = authEngine.getClientIp(req);
    await ensureAuthFreshFromSupabase().catch(() => undefined);
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const { token } = extractAuthFromRequest(req);
    const resolved = token ? authEngine.resolveSessionFromToken(token) : { session: null };
    const isAdminCaller = Boolean(resolved.session && resolved.session.scope === 'FULL_ACCESS');
    const agentResolved = electionStore.resolveAgentSession(req);
    const isAuthenticatedUploader = isAdminCaller || Boolean(agentResolved.agent);

    const rate = authEngine.checkRateLimit(
      ip,
      isAuthenticatedUploader ? 'media-upload-auth' : 'media-upload-public',
      isAuthenticatedUploader ? 200 : 40,
      10 * 60 * 1000
    );
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Upload rate limit reached. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }

    const parsed = uploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const { fileName, mimeType, dataBase64, visibility, category } = parsed.data;
    const rawBase64 = (dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64).replace(/\s+/g, '');

    let buffer: Buffer;
    try {
      buffer = Buffer.from(rawBase64, 'base64');
    } catch {
      return res.status(400).json({ error: 'Invalid base64 upload encoding.' });
    }

    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ error: 'Uploaded file is empty.' });
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: 'Uploaded file is too large. Exceeds the 5 MB security size limit.' });
    }

    if (!verifyMagicBytes(buffer, mimeType)) {
      authEngine.logEvent(
        isAdminCaller ? resolved.session!.email : 'Public Upload',
        isAdminCaller ? resolved.session!.role : 'Citizen',
        'Invalid Upload File Signature Blocked',
        'BLOCKED',
        ip,
        `Rejected ${fileName} claiming ${mimeType} due to magic-byte mismatch.`
      );
      return res.status(400).json({
        error: 'File contents do not match the declared image or PDF format.'
      });
    }

    try {
      const saved = await saveValidatedUpload({
        buffer,
        mimeType,
        originalName: fileName,
        visibility: isAdminCaller ? visibility : 'private',
        category,
        uploadedBy: isAdminCaller
          ? resolved.session!.email
          : agentResolved.agent
            ? agentResolved.agent.agentName
            : 'public-citizen',
        ownerAgentId: agentResolved.agent?.id,
      });
      await storageBackend.flushPendingWrites();
      return res.status(201).json(saved);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to store validated upload.' });
    }
  });

  app.get('/api/files/:id', async (req, res) => {
    const delivery = await resolveUploadDelivery(req.params.id);
    if (!delivery) {
      return res.status(404).json({ error: 'File not found.' });
    }

    const { meta, fileSize } = delivery;

    if (meta.visibility !== 'public') {
      await ensureAuthFreshFromSupabase().catch(() => undefined);
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const { token } = extractAuthFromRequest(req);
      const resolved = token ? authEngine.resolveSessionFromToken(token) : { session: null };
      const isAdminCaller = Boolean(resolved.session && resolved.session.scope === 'FULL_ACCESS');
      const agentResolved = electionStore.resolveAgentSession(req);
      const isOwningAgent = Boolean(
        agentResolved.agent &&
          meta.ownerAgentId &&
          meta.ownerAgentId === agentResolved.agent.id
      );
      const streamToken = String(req.query.st || '').trim();
      const hasValidStreamToken = Boolean(streamToken && verifyMediaStreamToken(streamToken, req.params.id));

      if (!isAdminCaller && !isOwningAgent && !hasValidStreamToken) {
        return res.status(401).json({ error: 'Administrator or owning agent authentication required to access private documents.' });
      }
      res.setHeader('Cache-Control', 'private, no-store');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }

    const etag = `"${meta.sha256}"`;
    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    if (delivery.source === 'cloudUrl') {
      if (!isTrustedCloudMediaUrl(delivery.cloudUrl)) {
        return res.status(404).json({ error: 'Stored cloud file reference is invalid.' });
      }
      return res.redirect(302, delivery.cloudUrl);
    }

    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('ETag', etag);
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${disposition}; filename="${meta.originalName}"`);

    if (req.method === 'HEAD') {
      if (fileSize > 0) {
        res.setHeader('Content-Length', String(fileSize));
      }
      return res.status(200).end();
    }

    const rangeHeader = req.headers.range;

    if (delivery.source === 'supabase') {
      const VERCEL_SAFE_STREAM_MAX_BYTES = 3.8 * 1024 * 1024;
      if (rangeHeader || fileSize > VERCEL_SAFE_STREAM_MAX_BYTES) {
        if (
          meta.visibility === 'public' &&
          delivery.bucket === 'portal-public-media' &&
          meta.cloudUrl &&
          isTrustedCloudMediaUrl(meta.cloudUrl)
        ) {
          return res.redirect(302, meta.cloudUrl);
        }
        const signedDownloadUrl = await createSupabaseSignedDownloadUrl({
          bucketName: delivery.bucket,
          storagePath: delivery.storagePath,
          expiresInSeconds: 300,
        }).catch(() => null);
        if (signedDownloadUrl && isTrustedCloudMediaUrl(signedDownloadUrl)) {
          return res.redirect(302, signedDownloadUrl);
        }
      }

      try {
        const supaRes = await getSupabaseObjectStream(
          delivery.bucket,
          delivery.storagePath,
          typeof rangeHeader === 'string' ? rangeHeader : undefined
        );
        if (!supaRes) {
          return res.status(404).json({ error: 'Supabase Storage object is unavailable.' });
        }
        const supaStatus =
          typeof supaRes.statusCode === 'number' && supaRes.statusCode >= 100 && supaRes.statusCode < 600
            ? supaRes.statusCode
            : 200;
        res.status(supaStatus);
        if (supaRes.contentRange) {
          res.setHeader('Content-Range', supaRes.contentRange);
        }
        if (supaRes.contentLength !== undefined) {
          res.setHeader('Content-Length', String(supaRes.contentLength));
        }
        supaRes.stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        return supaRes.stream.pipe(res);
      } catch {
        if (!res.headersSent) {
          return res.status(500).json({ error: 'Failed to stream media file from Supabase Storage.' });
        }
        return;
      }
    }

    if (delivery.source === 'remote') {
      try {
        const remoteRes = await storageBackend.getObjectStreamRemote(
          delivery.remoteKey,
          typeof rangeHeader === 'string' ? rangeHeader : undefined
        );
        if (!remoteRes) {
          return res.status(404).json({ error: 'Remote storage object is unavailable.' });
        }
        const remoteStatus =
          typeof remoteRes.statusCode === 'number' && remoteRes.statusCode >= 100 && remoteRes.statusCode < 600
            ? remoteRes.statusCode
            : 200;
        res.status(remoteStatus);
        if (remoteRes.contentRange) {
          res.setHeader('Content-Range', remoteRes.contentRange);
        }
        if (remoteRes.contentLength !== undefined) {
          res.setHeader('Content-Length', String(remoteRes.contentLength));
        }
        remoteRes.stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        return remoteRes.stream.pipe(res);
      } catch {
        if (!res.headersSent) {
          return res.status(500).json({ error: 'Failed to stream remote media file.' });
        }
        return;
      }
    }

    const { filePath } = delivery;
    if (rangeHeader && fileSize > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (!match) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 64 * 1024 });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
      });
      return stream.pipe(res);
    }

    res.setHeader('Content-Length', String(fileSize));
    const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    return stream.pipe(res);
  });

  app.get(
    '/api/admin/uploads',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (_req, res) => {
      const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
      return res.json({ files, stats });
    }
  );

  app.get(
    '/api/admin/uploads/:id/access-token',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req, res) => {
      const delivery = await resolveUploadDelivery(req.params.id);
      if (!delivery) {
        return res.status(404).json({ error: 'Stored file not found.' });
      }
      const token = signMediaStreamToken(req.params.id, 900);
      const basePath = `/api/files/${encodeURIComponent(req.params.id)}`;
      return res.json({
        token,
        expiresInSeconds: 900,
        streamUrl: `${basePath}?st=${encodeURIComponent(token)}`,
        downloadUrl: `${basePath}?download=1&st=${encodeURIComponent(token)}`,
      });
    }
  );

  app.post(
    '/api/admin/uploads/init',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = vaultInitUploadSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const resolvedMime = resolveVaultMimeType(parsed.data.mimeType, parsed.data.fileName);
      if (!resolvedMime) {
        return res.status(400).json({
          error: 'Unsupported or restricted file format. Allowed: Images, MP4/WebM/MOV Videos, MP3/WAV/OGG Audio, PDF, Word/Excel/PowerPoint, CSV/TXT, and ZIP.'
        });
      }
      try {
        const session = await initChunkedUpload({
          id: parsed.data.id,
          fileName: parsed.data.fileName,
          mimeType: resolvedMime,
          totalBytes: parsed.data.totalBytes,
          visibility: parsed.data.visibility,
          category: parsed.data.category,
          folder: parsed.data.folder,
          tags: parsed.data.tags,
          notes: parsed.data.notes,
          uploadedBy: req.adminSession!.email,
          cloudUrl: parsed.data.cloudUrl,
          cloudPath: parsed.data.cloudPath,
        });
        await storageBackend.flushPendingWrites();
        return res.status(201).json({ ...session, mimeType: resolvedMime });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Unable to start chunked upload.' });
      }
    }
  );

  app.post(
    '/api/admin/uploads/chunk/:uploadId',
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req, res) => {
      const offsetRaw = Number(req.query.offset ?? 0);
      if (!Number.isInteger(offsetRaw) || offsetRaw < 0) {
        return res.status(400).json({ error: 'Invalid chunk byte offset.' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Empty binary chunk received.' });
      }
      try {
        const progress = await appendUploadChunk(req.params.uploadId, offsetRaw, req.body);
        return res.json(progress);
      } catch (err: any) {
        const msg = err?.message || 'Chunk append failed.';
        const statusCode = msg.toLowerCase().includes('mismatch') ? 409 : 400;
        return res.status(statusCode).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/admin/uploads/complete/:uploadId',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const saved = await completeChunkedUpload(req.params.uploadId);
        const ip = authEngine.getClientIp(req);
        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          'Vault Asset Committed',
          'SUCCESS',
          ip,
          `Stored ${saved.originalName} (${saved.sizeBytes} bytes, ${saved.folder})${saved.deduplicated ? ' [deduplicated]' : ''}.`
        );
        await storageBackend.flushPendingWrites();
        const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
        return res.status(201).json({
          file: saved,
          files,
          stats,
        });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Unable to finalize uploaded file.' });
      }
    }
  );

  app.post(
    '/api/admin/uploads/single',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = vaultSingleUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const { id, fileName, mimeType, dataBase64, visibility, category, folder, tags, notes, cloudUrl, cloudPath } = parsed.data;
      const rawBase64 = (dataBase64.includes(',') ? dataBase64.split(',').pop() || '' : dataBase64).replace(/\s+/g, '');
      let buffer: Buffer;
      try {
        buffer = Buffer.from(rawBase64, 'base64');
      } catch {
        return res.status(400).json({ error: 'Invalid base64 upload encoding.' });
      }
      if (!buffer || buffer.length === 0) {
        return res.status(400).json({ error: 'Uploaded file is empty.' });
      }
      if (buffer.length > 25 * 1024 * 1024) {
        return res.status(413).json({ error: 'Uploaded file exceeds 25 MB single upload limit.' });
      }
      const resolvedMime = resolveVaultMimeType(mimeType, fileName);
      if (!resolvedMime) {
        return res.status(400).json({ error: 'Unsupported or restricted file format.' });
      }
      if (!verifyMagicBytes(buffer, resolvedMime)) {
        return res.status(400).json({ error: 'File signature does not match declared format.' });
      }
      try {
        const saved = await saveValidatedUpload({
          id,
          buffer,
          mimeType: resolvedMime,
          originalName: fileName,
          visibility: visibility || 'public',
          category: category || 'admin-vault',
          folder: folder || 'General Archive',
          tags: tags || [],
          notes: notes || '',
          uploadedBy: req.adminSession!.email,
          cloudUrl,
          cloudPath,
        });
        await storageBackend.flushPendingWrites();
        const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
        return res.status(201).json({
          file: saved,
          files,
          stats,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to store uploaded file.' });
      }
    }
  );

  app.post(
    '/api/admin/uploads/register-cloud',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = vaultRegisterCloudSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const resolvedMime = resolveVaultMimeType(parsed.data.mimeType, parsed.data.fileName);
      if (!resolvedMime) {
        return res.status(400).json({ error: 'Unsupported or restricted file format.' });
      }
      const targetBucket =
        parsed.data.storageBucket ||
        parsed.data.bucket ||
        (parsed.data.visibility === 'public' ? 'portal-public-media' : 'media-vault');

      try {
        const saved = await registerCloudBackedUpload({
          id: parsed.data.id,
          fileName: parsed.data.fileName,
          mimeType: resolvedMime,
          sizeBytes: parsed.data.sizeBytes,
          sha256: parsed.data.sha256,
          visibility: parsed.data.visibility || 'public',
          category: parsed.data.category || 'admin-vault',
          folder: parsed.data.folder || 'General Archive',
          tags: parsed.data.tags || [],
          notes: parsed.data.notes || '',
          pinned: Boolean(parsed.data.pinned),
          uploadedBy: req.adminSession!.email,
          storageBucket: targetBucket,
          cloudUrl: parsed.data.cloudUrl,
          cloudPath: parsed.data.cloudPath,
        });
        await storageBackend.flushPendingWrites();
        const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
        return res.status(201).json({
          file: saved,
          files,
          stats,
        });
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || 'Unable to register cloud upload.' });
      }
    }
  );

  app.delete(
    '/api/admin/uploads/session/:uploadId',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req, res) => {
      await abortChunkedUpload(req.params.uploadId);
      return res.json({ aborted: true });
    }
  );

  app.patch(
    '/api/admin/uploads/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = vaultUpdateMetadataSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }
      const updated = await updateStoredUploadMeta(req.params.id, parsed.data);
      if (!updated) {
        return res.status(404).json({ error: 'Stored file not found.' });
      }
      const ip = authEngine.getClientIp(req);
      authEngine.logEvent(
        req.adminSession!.email,
        req.adminSession!.role,
        'Vault Asset Metadata Updated',
        'SUCCESS',
        ip,
        `Updated metadata for ${updated.originalName} (folder: ${updated.folder}, visibility: ${updated.visibility}, pinned: ${Boolean(updated.pinned)}).`
      );
      await storageBackend.flushPendingWrites();
      const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
      return res.json({
        file: updated,
        files,
        stats,
      });
    }
  );

  app.delete(
    '/api/admin/uploads/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const force = req.query.force === '1' && req.adminSession!.role === 'Chief Administrator';
      const result = await deleteStoredUpload(req.params.id, { force });
      if (result.blockedByPin) {
        return res.status(409).json({
          error: 'This asset is pinned to prevent accidental deletion. Unpin it first before deleting.'
        });
      }
      if (!result.deleted) {
        return res.status(404).json({ error: 'Stored file not found.' });
      }
      const ip = authEngine.getClientIp(req);
      authEngine.logEvent(
        req.adminSession!.email,
        req.adminSession!.role,
        'Stored Media Permanently Deleted',
        'WARNING',
        ip,
        `Permanently deleted stored file ${req.params.id} (${result.meta?.originalName || 'unknown'}).`
      );
      await storageBackend.flushPendingWrites();
      const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
      return res.json({
        success: true,
        files,
        stats,
      });
    }
  );

  // ==================== DATABASE BACKUP & RESTORE ROUTES (CHIEF ADMIN ONLY) ====================

  app.get(
    '/api/admin/backups',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (_req, res) => {
      const [backups, uploadStats] = await Promise.all([listBackupsAsync(), listUploadStatsAsync()]);
      return res.json({
        backups,
        uploadStats,
        schedule: isSupabaseDbReady()
          ? 'PostgreSQL authoritative snapshots (portal_backups) + rolling 14-snapshot archive'
          : 'Automated daily UTC snapshot (14 rolling snapshots retained)'
      });
    }
  );

  app.post(
    '/api/admin/backups',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      try {
        const meta = await createBackupSnapshotAsync(
          store as unknown as Record<string, unknown>,
          'manual',
          req.adminSession!.email
        );
        await storageBackend.flushPendingWrites();
        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          'Manual Portal Backup Created',
          'SUCCESS',
          ip,
          `Snapshot ${meta.id} verified (SHA-256 ${meta.sha256.slice(0, 12)}...).`
        );
        await authEngine.flushSupabaseSyncs();
        return res.status(201).json(meta);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to create backup snapshot.' });
      }
    }
  );

  app.get(
    '/api/admin/backups/:id/download',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req, res) => {
      const verified = await getVerifiedBackupByIdAsync(req.params.id);
      if (!verified.ok || !verified.snapshot) {
        return res.status(404).json({ error: verified.error || 'Backup not found.' });
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${verified.snapshot.id}.json"`);
      return res.send(JSON.stringify(verified.snapshot, null, 2));
    }
  );

  app.post(
    '/api/admin/backups/:id/restore',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const verified = await getVerifiedBackupByIdAsync(req.params.id);
      if (!verified.ok || !verified.snapshot) {
        return res.status(400).json({ error: verified.error || 'Cannot restore unverified backup.' });
      }

      try {
        // Always take a safety pre-restore checkpoint before modifying state
        await createBackupSnapshotAsync(
          store as unknown as Record<string, unknown>,
          'pre-restore',
          req.adminSession!.email
        );

        const body = (req.body || {}) as {
          reconcileMode?: 'merge_safe' | 'replace_exact';
          confirmDestructivePurge?: boolean;
          confirmationPhrase?: string;
        };
        const explicitExactReplace =
          body.reconcileMode === 'replace_exact' &&
          body.confirmDestructivePurge === true &&
          body.confirmationPhrase === 'PURGE RECORDS NOT IN SNAPSHOT';
        const effectiveMode: 'merge_safe' | 'replace_exact' = explicitExactReplace
          ? 'replace_exact'
          : 'merge_safe';

        const mergeById = <T extends { id: string }>(snapList: T[], liveList: T[]): { merged: T[]; preserved: number } => {
          const map = new Map<string, T>();
          for (const item of snapList) {
            if (item && item.id) map.set(item.id, item);
          }
          let preserved = 0;
          for (const item of liveList) {
            if (item && item.id && !map.has(item.id)) {
              map.set(item.id, item);
              preserved++;
            }
          }
          return { merged: Array.from(map.values()), preserved };
        };

        const d = verified.snapshot.data as Partial<typeof store>;
        const preservedCounts: Record<string, number> = {};

        // In merge_safe mode (default), also read current live Supabase tables so newer production records are NEVER lost
        const liveProjects =
          effectiveMode === 'merge_safe'
            ? isSupabaseDbReady()
              ? await fetchProjectsFromSupabase().catch(() => store.projects)
              : store.projects
            : [];
        const liveNews =
          effectiveMode === 'merge_safe'
            ? isSupabaseDbReady()
              ? await fetchNewsFromSupabase().catch(() => store.news)
              : store.news
            : [];
        const liveGallery =
          effectiveMode === 'merge_safe'
            ? isSupabaseDbReady()
              ? await fetchGalleryFromSupabase().catch(() => store.gallery)
              : store.gallery
            : [];

        if (Array.isArray(d.projects)) {
          if (effectiveMode === 'merge_safe') {
            const resProjects = mergeById(d.projects, liveProjects);
            store.projects = resProjects.merged;
            preservedCounts.projects = resProjects.preserved;
          } else {
            store.projects = d.projects;
          }
        }
        if (Array.isArray(d.legislative)) {
          if (effectiveMode === 'merge_safe') {
            const resLeg = mergeById(d.legislative, store.legislative);
            store.legislative = resLeg.merged;
            preservedCounts.legislative = resLeg.preserved;
          } else {
            store.legislative = d.legislative;
          }
        }
        if (Array.isArray(d.programs)) {
          if (effectiveMode === 'merge_safe') {
            const resProg = mergeById(d.programs, store.programs);
            store.programs = resProg.merged;
            preservedCounts.programs = resProg.preserved;
          } else {
            store.programs = d.programs;
          }
        }
        if (Array.isArray(d.news)) {
          if (effectiveMode === 'merge_safe') {
            const resNews = mergeById(d.news, liveNews);
            store.news = resNews.merged;
            preservedCounts.news = resNews.preserved;
          } else {
            store.news = d.news;
          }
        }
        if (Array.isArray(d.gallery)) {
          const sanitizedSnapGallery = sanitizeGalleryList(d.gallery);
          if (effectiveMode === 'merge_safe') {
            const resGal = mergeById(sanitizedSnapGallery, sanitizeGalleryList(liveGallery));
            store.gallery = resGal.merged;
            preservedCounts.gallery = resGal.preserved;
          } else {
            store.gallery = sanitizedSnapGallery;
          }
        }
        if (Array.isArray(d.contacts)) {
          store.contacts = effectiveMode === 'merge_safe' ? mergeById(d.contacts, store.contacts).merged : d.contacts;
        }
        if (Array.isArray(d.applications)) {
          store.applications =
            effectiveMode === 'merge_safe' ? mergeById(d.applications, store.applications).merged : d.applications;
        }
        if (Array.isArray(d.petitions)) {
          store.petitions =
            effectiveMode === 'merge_safe' ? mergeById(d.petitions, store.petitions).merged : d.petitions;
        }
        if (Array.isArray(d.townHallTopics)) {
          store.townHallTopics =
            effectiveMode === 'merge_safe' ? mergeById(d.townHallTopics, store.townHallTopics).merged : d.townHallTopics;
        }
        if (d.mediaEngagement && typeof d.mediaEngagement === 'object') {
          store.mediaEngagement = { ...store.mediaEngagement, ...d.mediaEngagement };
        }
        if (d.applicationDrafts && typeof d.applicationDrafts === 'object') {
          store.applicationDrafts = { ...store.applicationDrafts, ...d.applicationDrafts };
        }
        if (d.translations) store.translations = { ...DEFAULT_TRANSLATIONS, ...store.translations, ...d.translations };
        if (d.stats) store.stats = { ...store.stats, ...d.stats };
        if (d.analytics) store.analytics = { ...createEmptyAnalytics(), ...d.analytics };

        if (isSupabaseDbReady()) {
          if (effectiveMode === 'replace_exact') {
            // Destructive pruning ONLY runs when explicitly authorized by Chief Admin with confirmation phrase
            const [existingProjects, existingNews] = await Promise.all([
              fetchProjectsFromSupabase(),
              fetchNewsFromSupabase(),
            ]);
            for (const ep of existingProjects) {
              if (!store.projects.some((p) => p.id === ep.id)) {
                await deleteProjectFromSupabase(ep.id);
              }
            }
            for (const en of existingNews) {
              if (!store.news.some((n) => n.id === en.id)) {
                await deleteNewsFromSupabase(en.id);
              }
            }
          }
          await pushInitialPortalStateToSupabase(store);
        }
        await persistAppStoreAsync();

        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          effectiveMode === 'replace_exact'
            ? 'Portal Data Replaced from Snapshot (Explicit Purge)'
            : 'Portal Data Safely Reconciled from Snapshot',
          'WARNING',
          ip,
          `Restored dataset from verified backup ${verified.snapshot.id} (mode=${effectiveMode}).`
        );
        await authEngine.flushSupabaseSyncs();

        return res.json({
          success: true,
          restoredFrom: verified.snapshot.id,
          reconcileMode: effectiveMode,
          preservedCounts,
          recordCounts: verified.snapshot.recordCounts,
          backups: await listBackupsAsync()
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to restore portal backup.' });
      }
    }
  );

  app.delete(
    '/api/admin/backups/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const ok = await deleteBackupByIdAsync(req.params.id);
      if (!ok) {
        return res.status(404).json({ error: 'Backup snapshot not found.' });
      }
      await storageBackend.flushPendingWrites();
      const ip = authEngine.getClientIp(req);
      authEngine.logEvent(
        req.adminSession!.email,
        req.adminSession!.role,
        'Backup Snapshot Deleted',
        'WARNING',
        ip,
        `Removed snapshot ${req.params.id}.`
      );
      await authEngine.flushSupabaseSyncs();
      return res.json({ success: true, backups: await listBackupsAsync() });
    }
  );

  // Server-Side Production Persistence & Split-Brain Diagnostics
  app.get(
    '/api/admin/diagnostics',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    async (_req, res) => {
      let liveNews = store.news;
      let liveProjects = store.projects;
      let liveGallery = store.gallery;
      if (isSupabaseDbReady()) {
        const [n, p, g] = await Promise.all([
          fetchNewsFromSupabase().catch(() => liveNews),
          fetchProjectsFromSupabase().catch(() => liveProjects),
          fetchGalleryFromSupabase().catch(() => liveGallery),
        ]);
        liveNews = n;
        liveProjects = p;
        liveGallery = sanitizeGalleryList(g);
      }
      const diagnostics = await runServerPersistenceDiagnostics({
        news: liveNews,
        projects: liveProjects,
        gallery: liveGallery,
        hydrated: supabaseHydrated,
        lastHydrationError,
      });
      return res.json(diagnostics);
    }
  );

  // Mount Election, Agent, ID Card, QR Verification, EC8A, Incident & Export routes
  mountElectionRoutes(app);

  // Structured JSON error handler for body-parser limits (413 Payload Too Large / malformed JSON)
  app.use('/api', (err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!err) return next();
    if (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413) {
      return res.status(413).json({
        error: 'Upload payload is too large for the server. Please upload an image/PDF under 5 MB.'
      });
    }
    if (err instanceof SyntaxError && (err as any).status === 400) {
      return res.status(400).json({ error: 'Malformed JSON request payload.' });
    }
    return res.status(err.status || err.statusCode || 500).json({
      error: err.message || 'Internal server error processing request.'
    });
  });

  return app;
}
