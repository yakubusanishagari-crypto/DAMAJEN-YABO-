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
  signStatelessPayload,
  verifyMediaStreamToken,
  verifyStatelessPayload,
  type AuthenticatedRequest,
  type AdminRole
} from './auth.ts';
import {
  TOTP_2FA_DISABLED_GLOBALLY,
  beginTotpSetupForUser,
  clearPendingTotpSetupForUser,
  confirmTotpSetupForUser,
  disableAllActiveTotpRecords,
  disableTotpForUser,
  getTotpStatusForUser,
  refreshTotpStateFromSupabase,
  resetTotpEnrollmentForAuthorizedAdmin,
  verifyActiveTotpForUser,
} from './totp.ts';
import {
  dispatchEmailNotification,
  getPublicEmailNotificationConfig,
  updateEmailNotificationConfig,
  verifySmtpConnection,
} from './notifications.ts';
import {
  CleanupBadRequestError,
  CleanupConfigError,
  CleanupConflictError,
  executeOrphanedAgentMediaCleanup,
  getCleanupConfigurationStatus,
  getStoredCleanupState,
  previewOrphanedAgentMediaCleanup,
  verifyOrphanedAgentMediaCleanup,
} from './orphanedMediaCleanup.ts';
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
  cleanupExclusiveUploadIds,
  completeChunkedUpload,
  deleteStoredUpload,
  ensureVaultInitializedSync,
  extractUploadIdFromUrl,
  getStoredUploadMetaSync,
  initChunkedUpload,
  initializeAndRepairMediaVault,
  listStoredUploadsAsync,
  listUploadStatsAsync,
  loadStoredUpload,
  mapSupabaseVaultRowToMetadata,
  registerCloudBackedUpload,
  resolveUploadDelivery,
  saveValidatedUpload,
  updateStoredUploadMeta
} from './uploads.ts';
import {
  createBackupSnapshotAsync,
  deleteBackupByIdAsync,
  ensureDailyBackup,
  getLatestBackupIntegrityReport,
  getVerifiedBackupByIdAsync,
  listBackups,
  listBackupsAsync,
  getVerifiedBackupById,
  restoreBackupSnapshotAsync,
  verifyAllBackupsIntegrityAsync,
  type StoredBackupSnapshot
} from './backups.ts';
import {
  electionStore,
  ensureElectionFreshFromSupabase,
  mountElectionRoutes,
  restoreElectionRowIntoMemory
} from './election.ts';
import { runServerPersistenceDiagnostics } from './diagnostics.ts';
import {
  getSupabaseEnvConfig,
  getSupabaseStatusSummary,
  isSupabaseAdminConfigured,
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
  getSupabaseVaultAssetById,
  parseSupabaseStorageUrl,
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
  fetchRawRowsByEq,
  fetchTownHallFromSupabase,
  getBackupFromSupabase,
  incrementDailyAnalyticsInSupabase,
  isSupabaseDbReady,
  loadAuthStateFromSupabase,
  loadElectionStateFromSupabase,
  loadFullPortalStateFromSupabase,
  mapAdminUserToRow,
  mapApplicationToRow,
  mapContactToRow,
  mapGalleryToRow,
  mapLegislativeToRow,
  mapNewsToRow,
  mapPetitionToRow,
  mapProgramToRow,
  mapProjectToRow,
  mapRowToAdminUser,
  mapRowToApplication,
  mapRowToContact,
  mapRowToGallery,
  mapRowToLegislative,
  mapRowToNews,
  mapRowToPetition,
  mapRowToProgram,
  mapRowToProject,
  mapTopicToRow,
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
import {
  createVerifiedDeleteBackup,
  mountRecycleBinRoutes,
  recordLiveDeletionOutcome,
  registerRecycleBinAdapters,
  type MediaCandidateToArchive
} from './recycleBin.ts';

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
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.youtube.com https://s.ytimg.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https://*.supabase.co https://server.arcgisonline.com https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://i.ytimg.com https://img.youtube.com",
        "media-src 'self' data: blob: https://*.supabase.co",
        "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://server.arcgisonline.com https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com",
        "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    );
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/admin') || req.path.startsWith('/api/agents')) {
      res.setHeader('Cache-Control', 'no-store, private');
      res.setHeader('Pragma', 'no-cache');
    }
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
            timer = setTimeout(() => reject(new Error('Supabase auth hydration timed out (20s)')), 20000);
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

  async function syncDisabledTotpState(actorEmail = 'system-startup', actorRole = 'System', ip = 'server') {
    if (!TOTP_2FA_DISABLED_GLOBALLY) return { disabledCount: 0, disabledUserIds: [] as string[] };
    const disabled = await disableAllActiveTotpRecords().catch(() => ({
      disabledCount: 0,
      disabledUserIds: [] as string[],
      updatedAt: new Date().toISOString(),
    }));
    if (disabled.disabledCount > 0) {
      authEngine.logEvent(
        actorEmail,
        actorRole,
        'TOTP 2FA Disabled Globally',
        'WARNING',
        ip,
        `Disabled ${disabled.disabledCount} active/pending Google Authenticator record(s) in storage; standard email/password login remains enforced.`
      );
      await authEngine.flushSupabaseSyncs().catch(() => undefined);
    }
    return disabled;
  }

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
          const authRemote = await loadAuthStateFromSupabase();
          await authEngine.hydrateFromSupabase(authRemote);

          const [electionRemote, portalRemote] = await Promise.all([
            loadElectionStateFromSupabase(),
            loadFullPortalStateFromSupabase(),
          ]);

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
          await syncDisabledTotpState('system-hydration', 'System', 'server');
          if (allFailedDetails.length > 0) {
            supabaseHydrated = false;
            const has403 = allFailedDetails.some((d) => /\bHTTP 403\b/.test(d));
            const recordedStatus = has403 ? 403 : 500;
            if (!has403) {
              // Allow quicker recovery after transient timeouts/network errors.
              lastHydrationAttemptAt = Date.now() - (HYDRATION_RETRY_COOLDOWN_MS - 10_000);
            }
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
        wardsCount: '20'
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

  function sendDeleteError(res: express.Response, err: any, fallbackMessage: string) {
    const rawStatus = Number(err?.status || err?.statusCode || 0);
    const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    return res.status(status).json({
      error: err?.message || fallbackMessage,
      ...(err?.code ? { code: err.code } : {}),
    });
  }

  function collectPortalReferencedUploadIds(excluding?: {
    projectId?: string;
    programId?: string;
    newsId?: string;
    galleryId?: string;
    applicationId?: string;
    includeElectionRefs?: boolean;
  }): Set<string> {
    const refs = new Set<string>();
    const add = (rawUrl?: string | null) => {
      const id = extractUploadIdFromUrl(rawUrl);
      if (id) refs.add(id);
    };
    for (const p of store.projects) {
      if (excluding?.projectId && p.id === excluding.projectId) continue;
      if (Array.isArray(p.images)) {
        for (const img of p.images) add(img);
      }
    }
    for (const pr of store.programs) {
      if (excluding?.programId && pr.id === excluding.programId) continue;
      add(pr.imageUrl);
    }
    for (const n of store.news) {
      if (excluding?.newsId && n.id === excluding.newsId) continue;
      add(n.imageUrl);
      add(n.videoUrl);
    }
    for (const g of store.gallery) {
      if (excluding?.galleryId && g.id === excluding.galleryId) continue;
      add(g.imageUrl);
      add(g.videoUrl);
    }
    for (const appItem of store.applications) {
      if (excluding?.applicationId && appItem.id === excluding.applicationId) continue;
      add(appItem.passportPhoto);
      if (Array.isArray(appItem.documents)) {
        for (const doc of appItem.documents) add(doc?.dataUrl || (doc as { url?: string })?.url);
      }
    }
    if (excluding?.includeElectionRefs) {
      for (const ag of electionStore.state.agents) add(ag.passportPhotoUrl);
      for (const card of electionStore.state.agentIdCards) add(card.passportPhotoUrl);
      for (const rep of electionStore.state.electionReports) add(rep.ec8aPhotoUrl);
      for (const ec of electionStore.state.ec8aDocuments) add(ec.fileUrl);
    }
    return refs;
  }

  async function buildMediaCandidatesForUrls(
    urls: Array<string | null | undefined>,
    stillReferencedIds: Set<string>
  ): Promise<MediaCandidateToArchive[]> {
    const seenUploadIds = new Set<string>();
    const seenStoragePaths = new Set<string>();
    const candidates: MediaCandidateToArchive[] = [];
    for (const rawUrl of urls) {
      if (!rawUrl || typeof rawUrl !== 'string') continue;
      const uploadId = extractUploadIdFromUrl(rawUrl);
      if (uploadId) {
        if (stillReferencedIds.has(uploadId) || seenUploadIds.has(uploadId)) continue;
        seenUploadIds.add(uploadId);
        let meta = getStoredUploadMetaSync(uploadId);
        if (!meta && isSupabaseAdminConfigured()) {
          const dbRow = await getSupabaseVaultAssetById(uploadId).catch(() => null);
          if (dbRow && dbRow.id) {
            meta = mapSupabaseVaultRowToMetadata(dbRow);
          }
        }
        candidates.push({
          uploadId,
          storageBucket: meta?.storageBucket,
          storagePath: meta?.cloudPath,
          originalName: meta?.originalName,
          mimeType: meta?.mimeType,
          sizeBytes: meta?.sizeBytes,
          sha256: meta?.sha256,
          meta: meta ? ({ ...meta } as unknown as Record<string, unknown>) : undefined,
        });
        continue;
      }
      const parsed = parseSupabaseStorageUrl(rawUrl);
      if (parsed && !parsed.storagePath.includes('..')) {
        const k = `${parsed.bucket}:${parsed.storagePath}`;
        if (!seenStoragePaths.has(k)) {
          seenStoragePaths.add(k);
          candidates.push({
            storageBucket: parsed.bucket,
            storagePath: parsed.storagePath,
          });
        }
      }
    }
    return candidates;
  }

  async function fetchRawPrimaryOrFallback(
    table: string,
    column: string,
    value: string,
    fallback: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (isSupabaseDbReady()) {
      const rows = await fetchRawRowsByEq<Record<string, unknown>>(table, column, value).catch(() => []);
      if (rows.length > 0) return rows[0];
    }
    return fallback;
  }

  registerRecycleBinAdapters({
    portal: {
      hasProject: (id) => store.projects.some((p) => p.id === id),
      hasLegislative: (id) => store.legislative.some((l) => l.id === id),
      hasProgram: (id) => store.programs.some((p) => p.id === id),
      hasNews: (id) => store.news.some((n) => n.id === id),
      hasGallery: (id) => store.gallery.some((g) => g.id === id),
      hasContact: (id) => store.contacts.some((c) => c.id === id),
      hasApplication: (id, referenceNumber) =>
        store.applications.some(
          (a) =>
            (id && a.id === id) ||
            (referenceNumber && a.referenceNumber?.trim().toLowerCase() === referenceNumber.trim().toLowerCase())
        ),
      hasPetition: (id, referenceNumber) =>
        store.petitions.some(
          (p) =>
            (id && p.id === id) ||
            (referenceNumber && p.referenceNumber?.trim().toLowerCase() === referenceNumber.trim().toLowerCase())
        ),
      hasTownHallTopic: (id) => store.townHallTopics.some((t) => t.id === id),
      restoreProject: async (raw) => {
        const item = raw as unknown as Project;
        store.projects = [item, ...store.projects.filter((p) => p.id !== item.id)];
        if (isSupabaseDbReady()) await syncProjectToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreLegislative: async (raw) => {
        const item = raw as unknown as LegislativeRecord;
        store.legislative = [item, ...store.legislative.filter((l) => l.id !== item.id)];
        if (isSupabaseDbReady()) await syncLegislativeToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreProgram: async (raw, drafts) => {
        const item = raw as unknown as EmpowermentProgram;
        store.programs = [item, ...store.programs.filter((p) => p.id !== item.id)];
        if (drafts && typeof drafts === 'object') {
          for (const [key, val] of Object.entries(drafts)) {
            if (val && typeof val === 'object') {
              const draftVal = val as { programId?: string; step?: number; data?: Record<string, unknown>; savedAt?: string };
              store.applicationDrafts[key] = draftVal as any;
              if (isSupabaseDbReady()) {
                await syncDraftToSupabase({
                  draftKey: key,
                  programId: String(draftVal.programId || ''),
                  step: Number(draftVal.step || 1),
                  data: (draftVal.data && typeof draftVal.data === 'object' ? draftVal.data : {}) as Record<string, unknown>,
                  savedAt: String(draftVal.savedAt || new Date().toISOString()),
                }).catch(() => undefined);
              }
            }
          }
        }
        if (isSupabaseDbReady()) await syncProgramToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreNews: async (raw) => {
        const item = raw as unknown as NewsArticle;
        store.news = [item, ...store.news.filter((n) => n.id !== item.id)];
        if (isSupabaseDbReady()) await syncNewsToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreGallery: async (raw, engagement) => {
        const item = raw as unknown as GalleryItem;
        store.gallery = sanitizeGalleryList([item, ...store.gallery.filter((g) => g.id !== item.id)]);
        if (engagement && typeof engagement === 'object') {
          const eng = engagement as unknown as MediaEngagementItem;
          if (eng.mediaId) {
            store.mediaEngagement[eng.mediaId] = eng;
            if (isSupabaseDbReady()) await syncMediaEngagementToSupabase(eng).catch(() => undefined);
          }
        }
        if (isSupabaseDbReady()) await syncGalleryToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreContact: async (raw) => {
        const item = raw as unknown as ContactSubmission;
        store.contacts = [item, ...store.contacts.filter((c) => c.id !== item.id)];
        if (isSupabaseDbReady()) await syncContactToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreApplication: async (raw) => {
        const item = raw as unknown as ProgramApplication;
        store.applications = [item, ...store.applications.filter((a) => a.id !== item.id)];
        if (isSupabaseDbReady()) await syncApplicationToSupabase(item);
        await persistAppStoreAsync();
      },
      restorePetition: async (raw) => {
        const item = raw as unknown as ProgramApplication;
        store.petitions = [item, ...store.petitions.filter((p) => p.id !== item.id)];
        if (isSupabaseDbReady()) await syncPetitionToSupabase(item);
        await persistAppStoreAsync();
      },
      restoreTownHallTopic: async (raw) => {
        const item = raw as unknown as TownHallTopic;
        store.townHallTopics = [item, ...store.townHallTopics.filter((t) => t.id !== item.id)];
        if (isSupabaseDbReady()) await syncTopicToSupabase(item);
        await persistAppStoreAsync();
      },
    },
    auth: {
      hasAdminUser: (id, email) => authEngine.hasAdminUser(id, email),
      hasBlockedIp: (ip) => authEngine.hasBlockedIp(ip),
      restoreAdminUser: async (rawUser) => {
        authEngine.restoreAdminUserFromBackup(rawUser as unknown as Parameters<typeof authEngine.restoreAdminUserFromBackup>[0]);
        await authEngine.flushSupabaseSyncs();
        await storageBackend.flushPendingWrites();
      },
      restoreBlockedIp: async (rawRecord) => {
        authEngine.restoreBlockedIpFromBackup(rawRecord as unknown as Parameters<typeof authEngine.restoreBlockedIpFromBackup>[0]);
        await authEngine.flushSupabaseSyncs();
        await storageBackend.flushPendingWrites();
      },
    },
    backups: {
      hasBackup: (id) => Boolean(getVerifiedBackupById(id).ok),
      restoreBackupSnapshot: async (rawSnap) => {
        await restoreBackupSnapshotAsync(rawSnap as unknown as StoredBackupSnapshot);
      },
    },
    globalTriggerSync: {
      onRowRestored: async (tableName, row) => {
        switch (tableName) {
          case 'projects': {
            const item = mapRowToProject(row);
            store.projects = [item, ...store.projects.filter((p) => p.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'legislative_records': {
            const item = mapRowToLegislative(row);
            store.legislative = [item, ...store.legislative.filter((l) => l.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'empowerment_programs': {
            const item = mapRowToProgram(row);
            store.programs = [item, ...store.programs.filter((p) => p.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'news_articles': {
            const item = mapRowToNews(row);
            store.news = [item, ...store.news.filter((n) => n.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'gallery_items': {
            const item = mapRowToGallery(row);
            store.gallery = sanitizeGalleryList([item, ...store.gallery.filter((g) => g.id !== item.id)]);
            await persistAppStoreAsync();
            return;
          }
          case 'contact_submissions': {
            const item = mapRowToContact(row);
            store.contacts = [item, ...store.contacts.filter((c) => c.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'program_applications': {
            const item = mapRowToApplication(row);
            store.applications = [item, ...store.applications.filter((a) => a.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'citizen_petitions': {
            const item = mapRowToPetition(row);
            store.petitions = [item, ...store.petitions.filter((p) => p.id !== item.id)];
            await persistAppStoreAsync();
            return;
          }
          case 'town_hall_topics': {
            const item: TownHallTopic = {
              id: String(row.id || ''),
              title: String(row.title || 'Community Topic'),
              category: String(row.category || 'General'),
              description: String(row.description || ''),
              author: String(row.author || 'Constituent'),
              date: String(row.topic_date || row.date || new Date().toISOString().slice(0, 10)),
              votes: Number(row.votes || 0),
              commentsCount: Number(row.comments_count ?? row.commentsCount ?? 0),
              comments: Array.isArray(row.comments) ? (row.comments as TownHallTopic['comments']) : [],
              status: (['Open', 'Under Review', 'Scheduled for Debate'].includes(String(row.status))
                ? String(row.status)
                : 'Open') as TownHallTopic['status'],
            };
            if (item.id) {
              store.townHallTopics = [item, ...store.townHallTopics.filter((t) => t.id !== item.id)];
              await persistAppStoreAsync();
            }
            return;
          }
          case 'admin_users': {
            const restoredUser = mapRowToAdminUser(row);
            authEngine.restoreAdminUserFromBackup(
              restoredUser as unknown as Parameters<typeof authEngine.restoreAdminUserFromBackup>[0]
            );
            await authEngine.flushSupabaseSyncs();
            await storageBackend.flushPendingWrites();
            return;
          }
          case 'blocked_ips': {
            authEngine.restoreBlockedIpFromBackup(
              row as unknown as Parameters<typeof authEngine.restoreBlockedIpFromBackup>[0]
            );
            await authEngine.flushSupabaseSyncs();
            await storageBackend.flushPendingWrites();
            return;
          }
          default: {
            if (restoreElectionRowIntoMemory(tableName, row)) {
              await storageBackend.flushPendingWrites();
            }
          }
        }
      },
    },
  });

  if (!options?.disableAutoBackup && !process.env.VERCEL) {
    ensureDailyBackup(() => store as unknown as Record<string, unknown>);
    const runScheduledIntegrityCheck = () => {
      void verifyAllBackupsIntegrityAsync('Automated Daily Integrity Scheduler')
        .then((report) => {
          authEngine.logEvent(
            'system@scheduler',
            'System',
            'Scheduled Backup Integrity Check',
            report.failedCount > 0 ? 'WARNING' : 'SUCCESS',
            '127.0.0.1',
            `Verified ${report.totalChecked} snapshot(s): ${report.passedCount} passed, ${report.failedCount} failed.`
          );
          if (report.failedCount > 0) {
            void dispatchEmailNotification({
              event: 'BACKUP_INTEGRITY_FAILED',
              subject: `[Security Alert] Backup Integrity Check Failed (${report.failedCount})`,
              heading: 'Scheduled Backup Integrity Alert',
              intro: `The automated backup integrity check detected ${report.failedCount} failed snapshot(s).`,
              summary: `Backup integrity check detected ${report.failedCount} failed snapshot(s)`,
              severity: 'danger',
              dedupeKey: `backup-integrity:${report.id}`,
              details: [
                { label: 'Report ID', value: report.id },
                { label: 'Checked At', value: report.checkedAt },
                { label: 'Total Checked', value: String(report.totalChecked) },
                { label: 'Passed', value: String(report.passedCount) },
                { label: 'Failed', value: String(report.failedCount) },
                {
                  label: 'Failed Snapshot IDs',
                  value: report.results.filter((r) => !r.ok).map((r) => r.id).join(', ') || 'See admin dashboard',
                },
              ],
            }).catch(() => undefined);
          }
        })
        .catch(() => undefined);
    };
    const initialIntegrityTimer = setTimeout(runScheduledIntegrityCheck, 15_000);
    if (typeof initialIntegrityTimer.unref === 'function') initialIntegrityTimer.unref();

    const backupTimer = setInterval(() => {
      ensureDailyBackup(() => store as unknown as Record<string, unknown>);
    }, 6 * 60 * 60 * 1000);
    if (typeof backupTimer.unref === 'function') {
      backupTimer.unref();
    }

    const integrityTimer = setInterval(runScheduledIntegrityCheck, 24 * 60 * 60 * 1000);
    if (typeof integrityTimer.unref === 'function') {
      integrityTimer.unref();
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
      let passwordVerifiedVia: 'local-scrypt' | 'supabase-auth' | null = null;
      let forceMustChange = Boolean(existingUser.mustChangePassword);

      if (localCheck.matched) {
        passwordVerifiedVia = 'local-scrypt';
        forceMustChange = localCheck.forceMustChange;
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
            passwordVerifiedVia = 'supabase-auth';
          } else {
            return res.status(403).json({
              error: 'Authenticated Supabase account does not match the linked administrator profile.',
              code: 'AUTH_IDENTITY_MISMATCH',
            });
          }
        }
      }

      if (!passwordVerifiedVia) {
        const failed = authEngine.recordFailedLoginForUser(existingUser, ip);
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        await storageBackend.flushPendingWrites().catch(() => undefined);
        return res.status(failed.status).json({
          error: failed.error,
          lockoutRemainingSeconds: failed.lockoutRemainingSeconds,
          attemptsRemaining: failed.attemptsRemaining
        });
      }

      // Ensure any stale active/pending TOTP record in storage is cleared when TOTP 2FA is globally disabled
      if (TOTP_2FA_DISABLED_GLOBALLY) {
        await syncDisabledTotpState(existingUser.email, existingUser.role, ip);
      } else if (existingUser.role === 'Chief Administrator' && !forceMustChange) {
        await refreshTotpStateFromSupabase();
        const totpStatus = getTotpStatusForUser(existingUser.id);
        if (totpStatus.enabled) {
          const totpKeyUnreadable = totpStatus.diagnostics.secretReadable === false;
          const totpChallengeToken = signStatelessPayload({
            v: 1,
            purpose: 'totp_challenge',
            uid: existingUser.id,
            email: existingUser.email,
            rememberMe: Boolean(rememberMe),
            authSource: passwordVerifiedVia,
            exp: Date.now() + 5 * 60 * 1000,
          });
          authEngine.logEvent(
            existingUser.email,
            existingUser.role,
            totpKeyUnreadable ? 'TOTP Challenge Issued (Key Mismatch)' : 'TOTP Challenge Issued',
            totpKeyUnreadable ? 'WARNING' : 'SUCCESS',
            ip,
            totpKeyUnreadable
              ? `Password verified, but stored authenticator key (${totpStatus.diagnostics.activeKeySource || 'unknown'} fp:${totpStatus.diagnostics.activeKeyFingerprint || 'n/a'}) could not be decrypted with current server key (${totpStatus.diagnostics.encryption.source || 'UNSET'} fp:${totpStatus.diagnostics.encryption.fingerprint || 'n/a'}).`
              : 'Password verified; awaiting 6-digit authenticator confirmation.'
          );
          await authEngine.flushSupabaseSyncs().catch(() => undefined);
          return res.json({
            requiresTotp: true,
            totpChallengeToken,
            ...(totpKeyUnreadable
              ? {
                  totpKeyUnreadable: true,
                  totpKeyNotice:
                    totpStatus.diagnostics.decryptionError ||
                    'Your stored authenticator key cannot be decrypted by this deployment’s encryption key. Restore the matching TOTP_ENCRYPTION_KEY (or set TOTP_ENCRYPTION_KEY_PREVIOUS) in your hosting environment variables, or sign in with a single-use recovery code below to reset and re-enroll 2FA.',
                  totpKeyDiagnostics: {
                    expectedSource: totpStatus.diagnostics.activeKeySource,
                    expectedFingerprint: totpStatus.diagnostics.activeKeyFingerprint,
                    currentSource: totpStatus.diagnostics.encryption.source,
                    currentFingerprint: totpStatus.diagnostics.encryption.fingerprint,
                  },
                }
              : {}),
            user: {
              email: existingUser.email,
              name: existingUser.name,
              role: existingUser.role,
            },
          });
        }
      }

      const result = authEngine.issueSessionForVerifiedLogin(
        existingUser,
        Boolean(rememberMe),
        ip,
        forceMustChange,
        passwordVerifiedVia
      );

      // Attempt read-only Supabase Auth sign-in without overwriting or recreating existing Auth users
      if (passwordVerifiedVia === 'local-scrypt' && !result.requiresPasswordChange && isSupabaseConfigured()) {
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

  // 4B. Verify Chief Administrator TOTP second factor during login
  app.post('/api/admin/auth/verify-totp', async (req, res) => {
    if (TOTP_2FA_DISABLED_GLOBALLY) {
      return res.status(410).json({
        error: 'Google Authenticator (TOTP) two-factor authentication is disabled. Please sign in with your normal email and password.',
        code: 'TOTP_DISABLED',
      });
    }
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'totp-verify', 10, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many verification attempts. Wait ${rate.retryAfterSeconds} seconds and retry.`,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const { totpChallengeToken, code } = (req.body || {}) as { totpChallengeToken?: string; code?: string };
    if (!totpChallengeToken || !code) {
      return res.status(400).json({ error: 'Challenge token and 6-digit authenticator code are required.' });
    }

    const claims = verifyStatelessPayload<{
      purpose?: string;
      uid?: string;
      email?: string;
      rememberMe?: boolean;
      authSource?: string;
      exp?: number;
    }>(totpChallengeToken);

    if (!claims || claims.purpose !== 'totp_challenge' || !claims.uid || !claims.email || !claims.exp || claims.exp <= Date.now()) {
      return res.status(401).json({ error: 'Your sign-in verification challenge expired. Please sign in again.' });
    }

    await ensureAuthFreshFromSupabase().catch(() => undefined);
    const user = authEngine.findUserByEmail(claims.email);
    if (!user || user.id !== claims.uid || user.status !== 'Active') {
      return res.status(401).json({ error: 'Administrator account is unavailable for verification.' });
    }

    const verified = await verifyActiveTotpForUser(user.id, String(code));
    if (!verified.ok) {
      authEngine.logEvent(
        user.email,
        user.role,
        verified.code === 'DECRYPTION_FAILED' || verified.code === 'MISSING_KEY' || verified.code === 'INVALID_KEY'
          ? 'TOTP Decryption Diagnostic'
          : 'TOTP Verification Failed',
        'WARNING',
        ip,
        verified.error || 'Invalid code.'
      );
      await authEngine.flushSupabaseSyncs().catch(() => undefined);
      const isKeyError =
        verified.code === 'MISSING_KEY' || verified.code === 'INVALID_KEY';
      const isDecryptMismatch =
        isKeyError || verified.code === 'DECRYPTION_FAILED';
      const statusDiag = isDecryptMismatch ? getTotpStatusForUser(user.id).diagnostics : null;
      return res.status(isKeyError ? 503 : 401).json({
        error: verified.error || 'Invalid 6-digit authenticator code.',
        code: verified.code || 'INVALID_TOTP_CODE',
        ...(statusDiag
          ? {
              totpKeyDiagnostics: {
                expectedSource: statusDiag.activeKeySource,
                expectedFingerprint: statusDiag.activeKeyFingerprint,
                currentSource: statusDiag.encryption.source,
                currentFingerprint: statusDiag.encryption.fingerprint,
              },
            }
          : {}),
      });
    }

    const authSource: 'local-scrypt' | 'supabase-auth' =
      claims.authSource === 'supabase-auth' ? 'supabase-auth' : 'local-scrypt';

    const result = authEngine.issueSessionForVerifiedLogin(
      user,
      Boolean(claims.rememberMe),
      ip,
      false,
      authSource
    );

    if (Boolean(claims.rememberMe)) {
      setSessionCookie(res, req, result.token);
    } else {
      clearSessionCookie(res, req);
    }

    await authEngine.flushSupabaseSyncs().catch(() => undefined);
    await storageBackend.flushPendingWrites().catch(() => undefined);

    return res.json({
      token: result.token,
      user: result.user,
      requiresPasswordChange: false,
      sessionInfo: {
        rememberMe: result.session.rememberMe,
        expiresAt: result.session.expiresAt,
        idleTimeoutMs: result.session.idleTimeoutMs,
      },
    });
  });

  // 4B-2. Verify single-use backup recovery code during password-verified 2FA login challenge
  app.post('/api/admin/auth/verify-recovery-code', async (req, res) => {
    if (TOTP_2FA_DISABLED_GLOBALLY) {
      return res.status(410).json({
        error: 'Google Authenticator (TOTP) two-factor authentication is disabled. Please sign in with your normal email and password.',
        code: 'TOTP_DISABLED',
      });
    }
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'totp-recovery', 8, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many recovery attempts. Wait ${rate.retryAfterSeconds} seconds and retry.`,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
    }

    const { totpChallengeToken, recoveryCode, resetTotp } = (req.body || {}) as {
      totpChallengeToken?: string;
      recoveryCode?: string;
      resetTotp?: boolean;
    };
    if (!totpChallengeToken || !recoveryCode) {
      return res.status(400).json({ error: 'Challenge token and single-use recovery code are required.' });
    }

    const claims = verifyStatelessPayload<{
      purpose?: string;
      uid?: string;
      email?: string;
      rememberMe?: boolean;
      authSource?: string;
      exp?: number;
    }>(totpChallengeToken);

    if (!claims || claims.purpose !== 'totp_challenge' || !claims.uid || !claims.email || !claims.exp || claims.exp <= Date.now()) {
      return res.status(401).json({ error: 'Your sign-in verification challenge expired. Please sign in again.' });
    }

    await ensureAuthFreshFromSupabase().catch(() => undefined);
    const user = authEngine.findUserByEmail(claims.email);
    if (!user || user.id !== claims.uid || user.status !== 'Active') {
      return res.status(401).json({ error: 'Administrator account is unavailable for verification.' });
    }

    const verified = authEngine.verifyAndConsumeRecoveryCodeForUser(
      user.id,
      String(recoveryCode),
      ip,
      '2FA Login Challenge'
    );
    if (!verified.ok) {
      await authEngine.flushSupabaseSyncs().catch(() => undefined);
      await storageBackend.flushPendingWrites().catch(() => undefined);
      return res.status(verified.status).json({
        error: verified.error || 'Invalid or already-used recovery code.',
        lockoutRemainingSeconds: verified.lockoutRemainingSeconds,
      });
    }

    let totpResetCompleted = false;
    if (resetTotp === true) {
      try {
        await resetTotpEnrollmentForAuthorizedAdmin(user.id);
        totpResetCompleted = true;
        authEngine.logEvent(
          user.email,
          user.role,
          'TOTP Reset via Recovery Code',
          'WARNING',
          ip,
          'Old authenticator enrollment invalidated after password and single-use recovery code verification. Re-enrollment required.'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to persist TOTP reset.';
        return res.status(500).json({ error: msg });
      }
    }

    const authSource: 'local-scrypt' | 'supabase-auth' =
      claims.authSource === 'supabase-auth' ? 'supabase-auth' : 'local-scrypt';

    const result = authEngine.issueSessionForVerifiedLogin(
      user,
      Boolean(claims.rememberMe),
      ip,
      false,
      authSource
    );

    if (Boolean(claims.rememberMe)) {
      setSessionCookie(res, req, result.token);
    } else {
      clearSessionCookie(res, req);
    }

    await authEngine.flushSupabaseSyncs().catch(() => undefined);
    await storageBackend.flushPendingWrites().catch(() => undefined);

    void dispatchEmailNotification({
      event: 'SECURITY_ALERT',
      subject: totpResetCompleted
        ? '[Security Alert] Chief Admin 2FA Reset via Recovery Code'
        : '[Security Alert] Chief Admin Signed In with Recovery Code',
      heading: totpResetCompleted ? 'Two-Factor Enrollment Reset' : 'Backup Recovery Code Used',
      intro: totpResetCompleted
        ? 'A single-use recovery code was verified after password login and used to reset the Chief Administrator authenticator enrollment.'
        : 'A single-use backup recovery code was used to complete Chief Administrator login.',
      summary: `${user.email} (${verified.remainingCount ?? 0} recovery code(s) remaining)`,
      severity: 'warning',
      recipientEmails: [user.email],
      details: [
        { label: 'Account', value: user.email },
        { label: 'Remaining Recovery Codes', value: String(verified.remainingCount ?? 0) },
        { label: 'Authenticator Reset', value: totpResetCompleted ? 'Yes (re-enrollment required)' : 'No' },
        { label: 'IP Address', value: ip },
      ],
    }).catch(() => undefined);

    return res.json({
      token: result.token,
      user: result.user,
      requiresPasswordChange: false,
      recoveryCodesRemaining: verified.remainingCount ?? 0,
      totpResetCompleted,
      sessionInfo: {
        rememberMe: result.session.rememberMe,
        expiresAt: result.session.expiresAt,
        idleTimeoutMs: result.session.idleTimeoutMs,
      },
    });
  });

  // 4C. Chief Administrator TOTP management routes
  app.get(
    '/api/admin/security/totp',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (TOTP_2FA_DISABLED_GLOBALLY) {
        await syncDisabledTotpState(req.adminUser!.email, req.adminUser!.role, authEngine.getClientIp(req));
      } else {
        await refreshTotpStateFromSupabase();
      }
      const status = getTotpStatusForUser(req.adminUser!.id);
      return res.json({
        ...status,
        role: req.adminUser!.role,
        email: req.adminUser!.email,
      });
    }
  );

  app.post(
    '/api/admin/security/totp/setup',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const setup = await beginTotpSetupForUser(req.adminUser!.id, req.adminUser!.email);
        if (!setup.ok) {
          authEngine.logEvent(
            req.adminUser!.email,
            req.adminUser!.role,
            'TOTP Setup Blocked',
            'WARNING',
            authEngine.getClientIp(req),
            setup.error
          );
          await authEngine.flushSupabaseSyncs().catch(() => undefined);
          return res.status(setup.status).json({ error: setup.error, code: setup.code });
        }
        authEngine.logEvent(
          req.adminUser!.email,
          req.adminUser!.role,
          setup.replacedPendingSetup ? 'TOTP Setup Restarted' : 'TOTP Setup Initiated',
          'SUCCESS',
          authEngine.getClientIp(req),
          `Generated pending authenticator enrollment key using stable server key source (${setup.keySource}, fp:${setup.keyFingerprint}).`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        return res.json({
          manualKey: setup.manualKey,
          otpauthUri: setup.otpauthUri,
          qrCodeDataUrl: setup.qrCodeDataUrl,
          issuer: setup.issuer,
          periodSeconds: setup.periodSeconds,
          keySource: setup.keySource,
          keyFingerprint: setup.keyFingerprint,
          replacedPendingSetup: setup.replacedPendingSetup,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to start authenticator setup.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/admin/security/totp/cancel-pending',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const result = await clearPendingTotpSetupForUser(req.adminUser!.id);
        if (result.cleared) {
          authEngine.logEvent(
            req.adminUser!.email,
            req.adminUser!.role,
            'TOTP Pending Setup Cleared',
            'WARNING',
            authEngine.getClientIp(req),
            result.preservedActiveTotp
              ? 'Incomplete pending authenticator setup cleared; existing active 2FA configuration preserved.'
              : 'Incomplete pending authenticator setup cancelled and cleared.'
          );
          await authEngine.flushSupabaseSyncs().catch(() => undefined);
        }
        return res.json({ ok: true, ...result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to clear pending authenticator setup.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/admin/security/totp/confirm',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const code = String(req.body?.code || '').trim();
        const confirmed = await confirmTotpSetupForUser(req.adminUser!.id, code);
        if (!confirmed.ok) {
          const ip = authEngine.getClientIp(req);
          if (confirmed.code === 'PENDING_SETUP_CLEARED') {
            authEngine.logEvent(
              req.adminUser!.email,
              req.adminUser!.role,
              'TOTP Pending Setup Cleared',
              'WARNING',
              ip,
              confirmed.error || 'Unreadable pending TOTP enrollment record safely cleared.'
            );
            await authEngine.flushSupabaseSyncs().catch(() => undefined);
          }
          const status =
            confirmed.code === 'TOTP_DISABLED'
              ? 403
              : confirmed.code === 'PENDING_SETUP_CLEARED'
                ? 409
                : confirmed.code === 'MISSING_KEY' || confirmed.code === 'INVALID_KEY'
                  ? 503
                  : 400;
          return res.status(status).json({
            error: confirmed.error || 'Unable to confirm authenticator code.',
            code: confirmed.code,
            ...(confirmed.pendingCleared ? { pendingCleared: true } : {}),
          });
        }
        const ip = authEngine.getClientIp(req);
        const existingRemaining = authEngine.toPublicUser(req.adminUser!).recoveryCodesRemaining;
        let freshRecoveryCodes: string[] | undefined;
        if (confirmed.wasReenrollment || existingRemaining === 0) {
          freshRecoveryCodes =
            authEngine.regenerateRecoveryCodesForUser(
              req.adminUser!.id,
              ip,
              'Fresh single-use recovery codes generated after TOTP enrollment/re-enrollment.'
            ) || undefined;
        }
        authEngine.logEvent(
          req.adminUser!.email,
          req.adminUser!.role,
          confirmed.wasReenrollment ? 'TOTP 2FA Re-Enrolled' : 'TOTP 2FA Enabled',
          'SUCCESS',
          ip,
          `Two-factor authentication activated for Chief Administrator account (${confirmed.keySource || 'stable-key'}, fp:${confirmed.keyFingerprint || 'n/a'}).`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        await storageBackend.flushPendingWrites().catch(() => undefined);
        return res.json({
          enabled: true,
          enabledAt: confirmed.enabledAt,
          ...(confirmed.keySource ? { keySource: confirmed.keySource } : {}),
          ...(confirmed.keyFingerprint ? { keyFingerprint: confirmed.keyFingerprint } : {}),
          ...(freshRecoveryCodes ? { recoveryCodes: freshRecoveryCodes } : {}),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to persist authenticator activation.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  // Authorized TOTP recovery reset (for undecryptable/lost authenticator secrets — NEVER disables password auth)
  app.post(
    '/api/admin/security/totp/recovery-reset',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const ip = authEngine.getClientIp(req);
      if (TOTP_2FA_DISABLED_GLOBALLY) {
        await syncDisabledTotpState(req.adminUser!.email, req.adminUser!.role, ip);
        return res.json({
          ok: true,
          enabled: false,
          enforcementDisabled: true,
          resetAt: new Date().toISOString(),
          message: 'Google Authenticator (TOTP) two-factor authentication is already disabled on this portal.',
        });
      }
      const { currentPassword, recoveryCode } = (req.body || {}) as {
        currentPassword?: string;
        recoveryCode?: string;
      };

      if (!currentPassword && !recoveryCode) {
        return res.status(400).json({
          error: 'Verify your identity with your current password or a single-use recovery code to reset authenticator enrollment.',
        });
      }

      let verifiedVia: 'password' | 'recovery-code' | null = null;
      if (recoveryCode && typeof recoveryCode === 'string' && recoveryCode.trim()) {
        const recCheck = authEngine.verifyAndConsumeRecoveryCodeForUser(
          req.adminUser!.id,
          recoveryCode,
          ip,
          'Authorized TOTP Recovery Reset'
        );
        if (!recCheck.ok) {
          await authEngine.flushSupabaseSyncs().catch(() => undefined);
          return res.status(recCheck.status).json({
            error: recCheck.error || 'Invalid or already-used recovery code.',
            lockoutRemainingSeconds: recCheck.lockoutRemainingSeconds,
          });
        }
        verifiedVia = 'recovery-code';
      } else if (currentPassword && typeof currentPassword === 'string') {
        const localOk = authEngine.verifyPasswordForUser(req.adminUser!.id, currentPassword);
        if (localOk) {
          verifiedVia = 'password';
        } else if (isSupabaseConfigured()) {
          const authRes = await supabaseAuthSignInPasswordDetailed(req.adminUser!.email, currentPassword, 10000);
          if (authRes.ok && String(authRes.user?.email || '').trim().toLowerCase() === req.adminUser!.email.trim().toLowerCase()) {
            verifiedVia = 'password';
          }
        }
        if (!verifiedVia) {
          authEngine.logEvent(
            req.adminUser!.email,
            req.adminUser!.role,
            'Failed TOTP Recovery Reset',
            'WARNING',
            ip,
            'Current password verification failed during authorized TOTP reset.'
          );
          await authEngine.flushSupabaseSyncs().catch(() => undefined);
          return res.status(401).json({ error: 'Current password is incorrect.' });
        }
      }

      try {
        const resetResult = await resetTotpEnrollmentForAuthorizedAdmin(req.adminUser!.id);
        authEngine.logEvent(
          req.adminUser!.email,
          req.adminUser!.role,
          'TOTP Enrollment Reset (Authorized Recovery)',
          'WARNING',
          ip,
          `Old TOTP enrollment invalidated after ${verifiedVia} verification. Ready for fresh enrollment.`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        await storageBackend.flushPendingWrites().catch(() => undefined);
        void dispatchEmailNotification({
          event: 'SECURITY_ALERT',
          subject: '[Security Alert] Chief Admin TOTP Enrollment Reset',
          heading: 'Authenticator Enrollment Reset',
          intro: 'A Chief Administrator authorized a TOTP enrollment reset so a new authenticator key can be enrolled.',
          summary: `Reset by ${req.adminUser!.email} via ${verifiedVia}`,
          severity: 'warning',
          recipientEmails: [req.adminUser!.email],
          details: [
            { label: 'Account', value: req.adminUser!.email },
            { label: 'Verified Via', value: verifiedVia || 'authorized' },
            { label: 'IP Address', value: ip },
          ],
        }).catch(() => undefined);
        return res.json({
          ok: true,
          enabled: false,
          resetAt: resetResult.resetAt,
          message: 'Old authenticator enrollment cleared. Configure your stable TOTP_ENCRYPTION_KEY and enroll Google Authenticator again.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reset authenticator enrollment.';
        return res.status(500).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/admin/security/totp/disable',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      if (TOTP_2FA_DISABLED_GLOBALLY) {
        await syncDisabledTotpState(req.adminUser!.email, req.adminUser!.role, authEngine.getClientIp(req));
        return res.json({ enabled: false, enforcementDisabled: true });
      }
      const code = String(req.body?.code || '').trim();
      if (!code) {
        return res.status(400).json({ error: 'Enter your current 6-digit authenticator code to disable 2FA.' });
      }
      const disabled = await disableTotpForUser(req.adminUser!.id, code);
      if (!disabled.ok) {
        return res.status(400).json({ error: disabled.error || 'Invalid verification code.' });
      }
      authEngine.logEvent(
        req.adminUser!.email,
        req.adminUser!.role,
        'TOTP 2FA Disabled',
        'WARNING',
        authEngine.getClientIp(req),
        'Chief Administrator disabled two-factor authentication.'
      );
      await authEngine.flushSupabaseSyncs().catch(() => undefined);
      void dispatchEmailNotification({
        event: 'SECURITY_ALERT',
        subject: '[Security Alert] Chief Admin TOTP 2FA Disabled',
        heading: 'Two-Factor Authentication Disabled',
        intro: 'A Chief Administrator disabled TOTP two-factor authentication on the portal.',
        summary: `TOTP 2FA disabled by ${req.adminUser!.email}`,
        severity: 'warning',
        recipientEmails: [req.adminUser!.email],
        details: [
          { label: 'Account', value: req.adminUser!.email },
          { label: 'Role', value: req.adminUser!.role },
          { label: 'IP Address', value: authEngine.getClientIp(req) },
        ],
      }).catch(() => undefined);
      return res.json({ enabled: false });
    }
  );

  // 4D. Email-Only Notification Config & Test (Chief Admin only)
  app.get(
    '/api/admin/notifications/config',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (_req, res) => {
      return res.json(getPublicEmailNotificationConfig());
    }
  );

  app.put(
    '/api/admin/notifications/config',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        recipientEmails?: string[] | string;
        toggles?: Record<string, boolean>;
      };
      const updated = await updateEmailNotificationConfig({
        recipientEmails: body.recipientEmails,
        toggles: body.toggles,
        updatedBy: req.adminUser!.email,
      });
      if (!updated.ok) {
        return res.status(400).json({ error: updated.error || 'Invalid email notification configuration.' });
      }
      authEngine.logEvent(
        req.adminUser!.email,
        req.adminUser!.role,
        'Email Notification Settings Updated',
        'SUCCESS',
        authEngine.getClientIp(req),
        'Updated email-only notification recipients and event toggles.'
      );
      await authEngine.flushSupabaseSyncs().catch(() => undefined);
      return res.json(updated.config);
    }
  );

  app.post(
    '/api/admin/notifications/test',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const testEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const result = await dispatchEmailNotification({
        event: 'TEST_EMAIL',
        subject: 'Danmajen Yabo Portal — Test Email Notification',
        heading: 'Email Notification Test Successful',
        intro: 'This confirms the portal email-only notification system can reach your inbox.',
        summary: `Manual test email triggered by ${req.adminUser!.email}`,
        severity: 'success',
        recipientEmails: testEmail ? [testEmail] : undefined,
        includeAdmins: !testEmail,
        details: [
          { label: 'Triggered By', value: req.adminUser!.email },
          { label: 'Target', value: testEmail || 'Configured admin recipient list' },
          { label: 'Sent At', value: new Date().toISOString() },
        ],
        forceTest: true,
      });
      return res.json({
        results: [result],
        config: getPublicEmailNotificationConfig(),
      });
    }
  );

  app.post(
    '/api/admin/notifications/verify-smtp',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      const result = await verifySmtpConnection();
      authEngine.logEvent(
        req.adminUser!.email,
        req.adminUser!.role,
        'SMTP Connection Verified',
        result.ok ? 'SUCCESS' : 'WARNING',
        authEngine.getClientIp(req),
        `SMTP verify result: ${result.ok ? 'OK' : 'FAIL'} (${result.message.slice(0, 100)})`
      );
      return res.status(result.ok ? 200 : 400).json(result);
    }
  );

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
      const check = authEngine.canDeleteAdminUser(req.adminSession!, req.params.id);
      if (!check.ok) {
        return res.status(check.status).json({ error: check.error });
      }
      try {
        const target = check.target;
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'admin_users',
          'id',
          target.id,
          mapAdminUserToRow(target)
        );
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'admin_users',
          sourceTable: 'admin_users',
          sourceRecordId: target.id,
          recordTitle: `${target.name} (${target.email})`,
          recordSummary: `Role: ${target.role}, Status: ${target.status}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Administrator account revoked',
          primaryRowSnapshot,
          storeSnapshot: { user: { ...target, recoveryCodeHashes: [...(target.recoveryCodeHashes || [])] } },
          dependenciesSummary: { role: target.role, recoveryCodesCount: (target.recoveryCodeHashes || []).length },
          containsSensitivePii: true,
        });

        const result = await authEngine.deleteAdminUserAsync(req.adminSession!, req.params.id, ip);
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'admin_users',
          sourceTable: 'admin_users',
          sourceRecordId: target.id,
          succeeded: result.ok,
          errorMessage: result.error,
        });
        if (!result.ok) {
          return res.status(result.status).json({ error: result.error });
        }
        await authEngine.flushSupabaseSyncs();
        await storageBackend.flushPendingWrites();
        return res.json({ success: true, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete administrator account.');
      }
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
      void dispatchEmailNotification({
        event: 'SECURITY_ALERT',
        subject: `[Security Alert] Emergency Lockdown ${enabled ? 'ENABLED' : 'DISABLED'}`,
        heading: `Emergency Lockdown ${enabled ? 'Activated' : 'Lifted'}`,
        intro: `Portal public write lockdown was ${enabled ? 'enabled' : 'disabled'} by an administrator.`,
        summary: `Emergency lockdown ${enabled ? 'enabled' : 'disabled'} by ${req.adminSession!.email}`,
        severity: enabled ? 'danger' : 'info',
        details: [
          { label: 'Changed By', value: req.adminSession!.email },
          { label: 'Lockdown Status', value: enabled ? 'ACTIVE (Public writes blocked)' : 'INACTIVE' },
          { label: 'IP Address', value: ip },
        ],
      }).catch(() => undefined);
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
      void dispatchEmailNotification({
        event: 'SECURITY_ALERT',
        subject: `[Security Alert] IP Address Blocked: ${String(ip || '').trim()}`,
        heading: 'IP Address Added to Firewall Blocklist',
        intro: 'A Chief Administrator blocked an IP address from accessing the portal.',
        summary: `Blocked IP ${String(ip || '').trim()} (${String(reason || 'Manual block')})`,
        severity: 'warning',
        details: [
          { label: 'Blocked IP', value: String(ip || '').trim() },
          { label: 'Reason', value: String(reason || 'Manual security block').trim() },
          { label: 'Blocked By', value: req.adminSession!.email },
          { label: 'Actor IP', value: actorIp },
        ],
      }).catch(() => undefined);
      return res.status(201).json({ success: true, blockedIps: result.blockedIps });
    }
  );

  app.delete(
    '/api/admin/security/blocked-ips/:ip',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      const actorIp = authEngine.getClientIp(req);
      const record = authEngine.getBlockedIpForBackup(req.params.ip);
      if (!record) {
        return res.status(404).json({ error: 'IP address was not found in the blocklist.' });
      }
      try {
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback('blocked_ips', 'ip_address', record.ip, {
          ip_address: record.ip,
          reason: record.reason,
          blocked_at: record.blockedAt,
          blocked_by: record.blockedBy,
        });
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'blocked_ips',
          sourceTable: 'blocked_ips',
          sourceRecordId: record.ip,
          recordTitle: `Blocked IP: ${record.ip}`,
          recordSummary: `Reason: ${record.reason} • Blocked by ${record.blockedBy}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Firewall IP rule removed',
          primaryRowSnapshot,
          storeSnapshot: { record },
        });
        const result = authEngine.removeBlockedIp(req.adminSession!, req.params.ip, actorIp);
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'blocked_ips',
          sourceTable: 'blocked_ips',
          sourceRecordId: record.ip,
          succeeded: result.ok,
          errorMessage: result.error,
        });
        if (!result.ok) {
          return res.status(result.status).json({ error: result.error });
        }
        await authEngine.flushSupabaseSyncs();
        await storageBackend.flushPendingWrites();
        return res.json({ success: true, blockedIps: result.blockedIps, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to remove blocked IP rule.');
      }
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
    async (req: AuthenticatedRequest, res) => {
      const { id } = req.params;
      try {
        if (isSupabaseDbReady()) {
          store.projects = await fetchProjectsFromSupabase();
        }
        const target = store.projects.find((p) => p.id === id);
        if (!target) {
          return res.status(404).json({ error: 'Project not found' });
        }
        const candidateUrls = target.images || [];
        const stillReferenced = collectPortalReferencedUploadIds({
          projectId: id,
          includeElectionRefs: true,
        });
        const mediaItemsToArchive = await buildMediaCandidatesForUrls(candidateUrls, stillReferenced);
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback('projects', 'id', id, mapProjectToRow(target));
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'projects',
          sourceTable: 'projects',
          sourceRecordId: id,
          recordTitle: target.title,
          recordSummary: `Category: ${target.category} • Location: ${target.location} • Status: ${target.status}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Project record deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { item: target },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          dependenciesSummary: { exclusiveMediaCount: mediaItemsToArchive.length },
        });

        try {
          await deleteProjectFromSupabase(id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'projects',
            sourceTable: 'projects',
            sourceRecordId: id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        const candidateMedia = candidateUrls
          .map((img) => extractUploadIdFromUrl(img))
          .filter((v): v is string => Boolean(v));
        await cleanupExclusiveUploadIds(candidateMedia, stillReferenced).catch(() => undefined);
        store.projects = store.projects.filter((p) => p.id !== id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'projects',
          sourceTable: 'projects',
          sourceRecordId: id,
          succeeded: true,
        });
        return res.json({ success: true, id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete project from database.');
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
    async (req: AuthenticatedRequest, res) => {
      const { id } = req.params;
      try {
        if (isSupabaseDbReady()) {
          store.legislative = await fetchLegislativeFromSupabase();
        }
        const target = store.legislative.find((l) => l.id === id);
        if (!target) {
          return res.status(404).json({ error: 'Record not found' });
        }
        const stillReferenced = collectPortalReferencedUploadIds({ includeElectionRefs: true });
        const mediaItemsToArchive = target.documentUrl
          ? await buildMediaCandidatesForUrls([target.documentUrl], stillReferenced)
          : [];
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'legislative_records',
          'id',
          id,
          mapLegislativeToRow(target)
        );
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'legislative',
          sourceTable: 'legislative_records',
          sourceRecordId: id,
          recordTitle: target.title,
          recordSummary: `Category: ${target.category} • Date: ${target.date} • Status: ${target.status}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Legislative record deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { item: target },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
        });
        try {
          await deleteLegislativeFromSupabase(id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'legislative',
            sourceTable: 'legislative_records',
            sourceRecordId: id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        store.legislative = store.legislative.filter((l) => l.id !== id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'legislative',
          sourceTable: 'legislative_records',
          sourceRecordId: id,
          succeeded: true,
        });
        return res.json({ success: true, id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete legislative record from database.');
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
    async (req: AuthenticatedRequest, res) => {
      const { id } = req.params;
      try {
        if (isSupabaseDbReady()) {
          store.programs = await fetchProgramsFromSupabase();
        }
        const target = store.programs.find((p) => p.id === id);
        if (!target) {
          return res.status(404).json({ error: 'Program not found' });
        }
        const stillReferenced = collectPortalReferencedUploadIds({
          programId: id,
          includeElectionRefs: true,
        });
        const mediaItemsToArchive = target.imageUrl
          ? await buildMediaCandidatesForUrls([target.imageUrl], stillReferenced)
          : [];
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'empowerment_programs',
          'id',
          id,
          mapProgramToRow(target)
        );
        const draftRows = isSupabaseDbReady()
          ? await fetchRawRowsByEq<Record<string, unknown>>('application_drafts', 'program_id', id).catch(() => [])
          : [];
        const localDraftsSnapshot: Record<string, unknown> = {};
        for (const [draftKey, draftVal] of Object.entries(store.applicationDrafts)) {
          if (draftVal?.programId === id) {
            localDraftsSnapshot[draftKey] = draftVal;
          }
        }
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'programs',
          sourceTable: 'empowerment_programs',
          sourceRecordId: id,
          recordTitle: target.title,
          recordSummary: `Category: ${target.category} • Status: ${target.status}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Empowerment programme deleted by administrator',
          primaryRowSnapshot,
          relatedRecordsSnapshot: draftRows.length > 0 ? [{ table: 'application_drafts', onConflict: 'draft_key', rows: draftRows }] : [],
          storeSnapshot: { item: target, drafts: localDraftsSnapshot },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          dependenciesSummary: {
            draftsCount: Math.max(draftRows.length, Object.keys(localDraftsSnapshot).length),
            exclusiveMediaCount: mediaItemsToArchive.length,
          },
        });

        try {
          await deleteProgramFromSupabase(id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'programs',
            sourceTable: 'empowerment_programs',
            sourceRecordId: id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        const mediaId = extractUploadIdFromUrl(target.imageUrl);
        if (mediaId) {
          await cleanupExclusiveUploadIds([mediaId], stillReferenced).catch(() => undefined);
        }
        for (const [draftKey, draftVal] of Object.entries(store.applicationDrafts)) {
          if (draftVal?.programId === id) {
            delete store.applicationDrafts[draftKey];
          }
        }
        store.programs = store.programs.filter((p) => p.id !== id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'programs',
          sourceTable: 'empowerment_programs',
          sourceRecordId: id,
          succeeded: true,
        });
        return res.json({ success: true, id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete programme from database.');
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
    async (req: AuthenticatedRequest, res) => {
      const { id } = req.params;
      try {
        if (isSupabaseDbReady()) {
          store.news = await fetchNewsFromSupabase();
        }
        const target = store.news.find((n) => n.id === id);
        if (!target) {
          return res.status(404).json({ error: 'Article not found' });
        }
        const candidateUrls = [target.imageUrl, target.videoUrl];
        const stillReferenced = collectPortalReferencedUploadIds({
          newsId: id,
          includeElectionRefs: true,
        });
        const mediaItemsToArchive = await buildMediaCandidatesForUrls(candidateUrls, stillReferenced);
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback('news_articles', 'id', id, mapNewsToRow(target));
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'news',
          sourceTable: 'news_articles',
          sourceRecordId: id,
          recordTitle: target.title,
          recordSummary: `Category: ${target.category} • Date: ${target.date}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'News article deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { item: target },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          dependenciesSummary: { exclusiveMediaCount: mediaItemsToArchive.length },
        });
        try {
          await deleteNewsFromSupabase(id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'news',
            sourceTable: 'news_articles',
            sourceRecordId: id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        const candidateMedia = candidateUrls
          .map((u) => extractUploadIdFromUrl(u))
          .filter((v): v is string => Boolean(v));
        await cleanupExclusiveUploadIds(candidateMedia, stillReferenced).catch(() => undefined);
        store.news = store.news.filter((n) => n.id !== id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'news',
          sourceTable: 'news_articles',
          sourceRecordId: id,
          succeeded: true,
        });
        return res.json({ success: true, id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete news article from database.');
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
    async (req: AuthenticatedRequest, res) => {
      const { id } = req.params;
      try {
        if (isSupabaseDbReady()) {
          const liveGallery = await fetchGalleryFromSupabase();
          if (liveGallery) store.gallery = sanitizeGalleryList(liveGallery);
        }
        const target = store.gallery.find((g) => g.id === id);
        if (!target) {
          return res.status(404).json({ error: 'Gallery item not found' });
        }
        const candidateUrls = [target.imageUrl, target.videoUrl];
        const stillReferenced = collectPortalReferencedUploadIds({
          galleryId: id,
          includeElectionRefs: true,
        });
        const mediaItemsToArchive = await buildMediaCandidatesForUrls(candidateUrls, stillReferenced);
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback('gallery_items', 'id', id, mapGalleryToRow(target));
        const relatedRecordsSnapshot: Array<{ table: string; onConflict?: string; rows: Record<string, unknown>[] }> = [];
        if (isSupabaseDbReady()) {
          const engRows = await fetchRawRowsByEq<Record<string, unknown>>('media_engagement', 'media_id', id).catch(() => []);
          if (engRows.length > 0) relatedRecordsSnapshot.push({ table: 'media_engagement', onConflict: 'media_id', rows: engRows });
          const commentRows = await fetchRawRowsByEq<Record<string, unknown>>('media_comments', 'media_id', id).catch(() => []);
          if (commentRows.length > 0) relatedRecordsSnapshot.push({ table: 'media_comments', onConflict: 'id', rows: commentRows });
        }
        const localEng = store.mediaEngagement[id] || null;
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'gallery',
          sourceTable: 'gallery_items',
          sourceRecordId: id,
          recordTitle: target.title,
          recordSummary: `Type: ${target.type || 'photo'} • Category: ${target.category} • Date: ${target.date}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Gallery item deleted by administrator',
          primaryRowSnapshot,
          relatedRecordsSnapshot,
          storeSnapshot: { item: target, ...(localEng ? { engagement: localEng } : {}) },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          dependenciesSummary: { exclusiveMediaCount: mediaItemsToArchive.length },
        });
        try {
          await deleteGalleryFromSupabase(id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'gallery',
            sourceTable: 'gallery_items',
            sourceRecordId: id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        const candidateMedia = candidateUrls
          .map((u) => extractUploadIdFromUrl(u))
          .filter((v): v is string => Boolean(v));
        await cleanupExclusiveUploadIds(candidateMedia, stillReferenced).catch(() => undefined);
        store.gallery = store.gallery.filter((g) => g.id !== id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'gallery',
          sourceTable: 'gallery_items',
          sourceRecordId: id,
          succeeded: true,
        });
        return res.json({ success: true, id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete gallery item from database.');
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
      void dispatchEmailNotification({
        event: 'CONTACT_SUBMITTED',
        subject: `New Contact Enquiry: ${item.name}`,
        heading: 'New Contact Form Submission',
        intro: `A new enquiry was submitted through the portal contact form by ${item.name}.`,
        summary: `Contact enquiry from ${item.name} (${item.email || 'no email'})`,
        severity: 'info',
        dedupeKey: `contact:${item.id}`,
        details: [
          { label: 'Reference ID', value: item.id },
          { label: 'Sender Name', value: item.name },
          { label: 'Email', value: item.email || '' },
          { label: 'Phone', value: item.phone || '' },
          { label: 'Message', value: String(item.message || '').slice(0, 800) },
          { label: 'Date', value: item.date },
        ],
      }).catch(() => undefined);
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
    async (req: AuthenticatedRequest, res) => {
      try {
        if (isSupabaseDbReady()) {
          store.contacts = await fetchContactsFromSupabase();
        }
        const target = store.contacts.find((c) => c.id === req.params.id);
        if (!target) {
          return res.status(404).json({ error: 'Contact not found' });
        }
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'contact_submissions',
          'id',
          target.id,
          mapContactToRow(target)
        );
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'contacts',
          sourceTable: 'contact_submissions',
          sourceRecordId: target.id,
          recordTitle: `${target.name} — ${target.category || 'Enquiry'}`,
          recordSummary: `Status: ${target.status} • Date: ${target.date}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Enquiry deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { item: target },
          containsSensitivePii: true,
        });
        try {
          await deleteContactFromSupabase(req.params.id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'contacts',
            sourceTable: 'contact_submissions',
            sourceRecordId: target.id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        store.contacts = store.contacts.filter((c) => c.id !== req.params.id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'contacts',
          sourceTable: 'contact_submissions',
          sourceRecordId: target.id,
          succeeded: true,
        });
        return res.json({ success: true, id: req.params.id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete contact enquiry from database.');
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
      void dispatchEmailNotification({
        event: 'APPLICATION_SUBMITTED',
        subject: `New Empowerment Application: ${appItem.referenceNumber}`,
        heading: 'New Empowerment Application Received',
        intro: `${appItem.applicantName} submitted an application for ${appItem.programTitle}.`,
        summary: `Application ${appItem.referenceNumber} submitted by ${appItem.applicantName}`,
        severity: 'info',
        dedupeKey: `application:${appItem.id}`,
        recipientEmails: appItem.email ? [appItem.email] : undefined,
        details: [
          { label: 'Reference Number', value: appItem.referenceNumber },
          { label: 'Program', value: appItem.programTitle },
          { label: 'Applicant', value: appItem.applicantName },
          { label: 'Email', value: appItem.email || '' },
          { label: 'Phone', value: appItem.phone || '' },
          { label: 'LGA / Ward', value: [appItem.lga, appItem.wardOrTown].filter(Boolean).join(' · ') },
          { label: 'Status', value: appItem.status },
          { label: 'Date', value: appItem.date },
        ],
      }).catch(() => undefined);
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
      const prevStatus = store.applications[index].status;
      const updated: ProgramApplication = { ...store.applications[index], ...parsed.data, id };
      try {
        await syncApplicationToSupabase(updated);
        store.applications[index] = updated;
        await persistAppStoreAsync();

        if (
          updated.status &&
          updated.status !== prevStatus &&
          ['APPROVED', 'WAITLISTED', 'REJECTED'].includes(updated.status)
        ) {
          const isApproved = updated.status === 'APPROVED';
          void dispatchEmailNotification({
            event: isApproved ? 'EMPOWERMENT_OFFER_APPROVED' : 'EMPOWERMENT_STATUS_UPDATED',
            subject: `Empowerment Application ${updated.status}: ${updated.referenceNumber || updated.id}`,
            heading: isApproved
              ? 'Empowerment Application Approved'
              : `Empowerment Application Status: ${updated.status}`,
            intro: isApproved
              ? `Application ${updated.referenceNumber || updated.id} by ${updated.applicantName} for ${updated.programTitle} has been approved.`
              : `Application ${updated.referenceNumber || updated.id} by ${updated.applicantName} moved from ${prevStatus} to ${updated.status}.`,
            summary: `Empowerment application ${updated.referenceNumber || updated.id} updated to ${updated.status}`,
            severity: isApproved ? 'success' : updated.status === 'REJECTED' ? 'warning' : 'info',
            dedupeKey: `application-status:${updated.id}:${updated.status}`,
            recipientEmails: updated.email ? [updated.email] : undefined,
            details: [
              { label: 'Reference Number', value: updated.referenceNumber || updated.id },
              { label: 'Applicant', value: updated.applicantName },
              { label: 'Program', value: updated.programTitle },
              { label: 'Previous Status', value: prevStatus },
              { label: 'New Status', value: updated.status },
              { label: 'Grant Package', value: updated.awardGrantPackage || '' },
              { label: 'Ward / LGA', value: [updated.wardOrTown, updated.lga].filter(Boolean).join(' · ') },
            ],
          }).catch(() => undefined);
        }

        return res.json(updated);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to update application in database.' });
      }
    }
  );
  app.delete(
    '/api/applications/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      try {
        if (isSupabaseDbReady()) {
          store.applications = await fetchApplicationsFromSupabase();
        }
        const target = store.applications.find((a) => a.id === req.params.id);
        if (!target) {
          return res.status(404).json({ error: 'Application not found' });
        }
        const candidateUrls = [
          target.passportPhoto,
          ...((target.documents || []).map((d) => d?.dataUrl || (d as { url?: string })?.url)),
        ];
        const stillReferenced = collectPortalReferencedUploadIds({
          applicationId: req.params.id,
          includeElectionRefs: true,
        });
        const mediaItemsToArchive = await buildMediaCandidatesForUrls(candidateUrls, stillReferenced);
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'program_applications',
          'id',
          target.id,
          mapApplicationToRow(target)
        );
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'applications',
          sourceTable: 'program_applications',
          sourceRecordId: target.id,
          recordTitle: `${target.applicantName} (${target.referenceNumber || target.id})`,
          recordSummary: `Program: ${target.programTitle} • Ward: ${target.wardOrTown} • Status: ${target.status}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Application record deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { item: target },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          containsSensitivePii: true,
          dependenciesSummary: { exclusiveMediaCount: mediaItemsToArchive.length },
        });
        try {
          await deleteApplicationFromSupabase(req.params.id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'applications',
            sourceTable: 'program_applications',
            sourceRecordId: target.id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        const candidateMedia = candidateUrls
          .map((u) => extractUploadIdFromUrl(u))
          .filter((v): v is string => Boolean(v));
        await cleanupExclusiveUploadIds(candidateMedia, stillReferenced).catch(() => undefined);
        store.applications = store.applications.filter((a) => a.id !== req.params.id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'applications',
          sourceTable: 'program_applications',
          sourceRecordId: target.id,
          succeeded: true,
        });
        return res.json({ success: true, id: req.params.id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete application from database.');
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
      void dispatchEmailNotification({
        event: 'PETITION_SUBMITTED',
        subject: `New Constituency Petition: ${item.referenceNumber}`,
        heading: 'New Petition / Enquiry Submitted',
        intro: `${item.applicantName} submitted a constituency petition: ${item.programTitle}.`,
        summary: `Petition ${item.referenceNumber} submitted by ${item.applicantName}`,
        severity: 'info',
        dedupeKey: `petition:${item.id}`,
        recipientEmails:
          item.email && item.email !== 'constituent@danmayeyabo.gov.ng' ? [item.email] : undefined,
        details: [
          { label: 'Reference Number', value: item.referenceNumber },
          { label: 'Category', value: item.programCategory || 'Constituency Petition' },
          { label: 'Subject', value: item.programTitle },
          { label: 'Submitted By', value: item.applicantName },
          { label: 'Ward / Town', value: item.wardOrTown || '' },
          { label: 'Phone', value: item.phone || '' },
          { label: 'Statement', value: String(item.statement || '').slice(0, 800) },
          { label: 'Date', value: item.date },
        ],
      }).catch(() => undefined);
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
    async (req: AuthenticatedRequest, res) => {
      try {
        if (isSupabaseDbReady()) {
          store.petitions = await fetchPetitionsFromSupabase();
        }
        const target = store.petitions.find((p) => p.id === req.params.id);
        if (!target) {
          return res.status(404).json({ error: 'Petition not found' });
        }
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'citizen_petitions',
          'id',
          target.id,
          mapPetitionToRow(target)
        );
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'petitions',
          sourceTable: 'citizen_petitions',
          sourceRecordId: target.id,
          recordTitle: `${target.programTitle} (${target.referenceNumber || target.id})`,
          recordSummary: `Submitted by: ${target.applicantName} • Ward: ${target.wardOrTown} • Status: ${target.status}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Petition ticket deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { item: target },
          containsSensitivePii: true,
        });
        try {
          await deletePetitionFromSupabase(req.params.id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'petitions',
            sourceTable: 'citizen_petitions',
            sourceRecordId: target.id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        store.petitions = store.petitions.filter((p) => p.id !== req.params.id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'petitions',
          sourceTable: 'citizen_petitions',
          sourceRecordId: target.id,
          succeeded: true,
        });
        return res.json({ success: true, id: req.params.id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete petition from database.');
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
      void dispatchEmailNotification({
        event: 'TOWNHALL_SUBMITTED',
        subject: `New Town Hall Submission: ${topic.title}`,
        heading: 'New Town Hall Question / Proposal',
        intro: `${topic.author} posted a new Town Hall submission in ${topic.category}.`,
        summary: `Town Hall submission "${topic.title}" by ${topic.author}`,
        severity: 'info',
        dedupeKey: `townhall:${topic.id}`,
        details: [
          { label: 'Topic ID', value: topic.id },
          { label: 'Title', value: topic.title },
          { label: 'Category', value: topic.category },
          { label: 'Author', value: topic.author },
          { label: 'Description', value: String(topic.description || '').slice(0, 800) },
          { label: 'Date', value: topic.date },
        ],
      }).catch(() => undefined);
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
    async (req: AuthenticatedRequest, res) => {
      try {
        if (isSupabaseDbReady()) {
          store.townHallTopics = await fetchTownHallFromSupabase();
        }
        const target = store.townHallTopics.find((t) => t.id === req.params.id);
        if (!target) {
          return res.status(404).json({ error: 'Town hall proposal not found.' });
        }
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback(
          'town_hall_topics',
          'id',
          target.id,
          mapTopicToRow(target)
        );
        const commentRows = isSupabaseDbReady()
          ? await fetchRawRowsByEq<Record<string, unknown>>('town_hall_comments', 'topic_id', target.id).catch(() => [])
          : [];
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'town_hall',
          sourceTable: 'town_hall_topics',
          sourceRecordId: target.id,
          recordTitle: target.title,
          recordSummary: `Category: ${target.category} • Author: ${target.author} • Comments: ${(target.comments || []).length}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Town Hall topic deleted by administrator',
          primaryRowSnapshot,
          relatedRecordsSnapshot:
            commentRows.length > 0 ? [{ table: 'town_hall_comments', onConflict: 'id', rows: commentRows }] : [],
          storeSnapshot: { item: target },
          dependenciesSummary: { commentsCount: Math.max(commentRows.length, (target.comments || []).length) },
        });
        try {
          await deleteTopicFromSupabase(req.params.id);
        } catch (delErr: any) {
          await recordLiveDeletionOutcome({
            entryId: backupEntry.id,
            actor: { email: req.adminSession!.email, role: req.adminSession!.role },
            moduleKey: 'town_hall',
            sourceTable: 'town_hall_topics',
            sourceRecordId: target.id,
            succeeded: false,
            errorMessage: delErr?.message,
          });
          throw delErr;
        }
        store.townHallTopics = store.townHallTopics.filter((t) => t.id !== req.params.id);
        await persistAppStoreAsync();
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'town_hall',
          sourceTable: 'town_hall_topics',
          sourceRecordId: target.id,
          succeeded: true,
        });
        return res.json({ success: true, id: req.params.id, backupEntryId: backupEntry.id });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete town hall proposal from database.');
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
      try {
        const force = req.query.force === '1' && req.adminSession!.role === 'Chief Administrator';
        let existingMeta = getStoredUploadMetaSync(req.params.id);
        if (!existingMeta && isSupabaseAdminConfigured()) {
          const dbRow = await getSupabaseVaultAssetById(req.params.id).catch(() => null);
          if (dbRow && dbRow.id) {
            existingMeta = mapSupabaseVaultRowToMetadata(dbRow);
          }
        }
        if (!existingMeta) {
          return res.status(404).json({ error: 'Stored file not found.' });
        }
        if (existingMeta.pinned && !force) {
          return res.status(409).json({
            error: 'This asset is pinned to prevent accidental deletion. Unpin it first before deleting.',
          });
        }
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback('media_vault_assets', 'id', existingMeta.id, {
          ...(existingMeta as unknown as Record<string, unknown>),
          storage_bucket: existingMeta.storageBucket || (existingMeta.visibility === 'public' ? 'portal-public-media' : 'media-vault'),
          storage_path: existingMeta.cloudPath || existingMeta.id,
          original_name: existingMeta.originalName,
          mime_type: existingMeta.mimeType,
          size_bytes: existingMeta.sizeBytes,
        });
        const loaded = await loadStoredUpload(existingMeta.id).catch(() => null);
        const hasBinaryOnDiskOrStorage = Boolean(loaded?.buffer?.length || existingMeta.cloudPath);
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'media_vault',
          sourceTable: 'media_vault_assets',
          sourceRecordId: existingMeta.id,
          recordTitle: existingMeta.originalName || existingMeta.id,
          recordSummary: `Folder: ${existingMeta.folder || 'General'} • Type: ${existingMeta.mimeType} • Size: ${existingMeta.sizeBytes} bytes`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Media vault asset deleted by administrator',
          primaryRowSnapshot,
          storeSnapshot: { meta: existingMeta },
          mediaItemsToArchive: [
            {
              uploadId: existingMeta.id,
              storageBucket:
                existingMeta.storageBucket ||
                (existingMeta.visibility === 'public' ? 'portal-public-media' : 'media-vault'),
              storagePath: existingMeta.cloudPath,
              originalName: existingMeta.originalName,
              mimeType: existingMeta.mimeType,
              sizeBytes: existingMeta.sizeBytes,
              sha256: existingMeta.sha256,
              meta: { ...existingMeta } as unknown as Record<string, unknown>,
            },
          ],
          allowMissingMediaBytes: !hasBinaryOnDiskOrStorage,
        });

        const result = await deleteStoredUpload(req.params.id, { force });
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'media_vault',
          sourceTable: 'media_vault_assets',
          sourceRecordId: existingMeta.id,
          succeeded: Boolean(result.deleted),
          errorMessage: result.deleted ? undefined : 'Stored file deletion returned deleted=false',
        });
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
          `Permanently deleted stored file ${req.params.id} (${result.meta?.originalName || 'unknown'}). Backed up in Recycle Bin (${backupEntry.id}).`
        );
        await storageBackend.flushPendingWrites();
        const [files, stats] = await Promise.all([listStoredUploadsAsync(), listUploadStatsAsync()]);
        return res.json({
          success: true,
          backupEntryId: backupEntry.id,
          files,
          stats,
        });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete stored media asset.');
      }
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
        integrityReport: getLatestBackupIntegrityReport(),
        schedule: isSupabaseDbReady()
          ? 'PostgreSQL authoritative snapshots (portal_backups) + daily SHA-256 integrity checks'
          : 'Automated daily UTC snapshot + daily SHA-256 integrity verification (14 rolling snapshots retained)'
      });
    }
  );

  app.get(
    '/api/admin/backups/integrity',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (_req, res) => {
      return res.json({
        report: getLatestBackupIntegrityReport(),
        intervalHours: 24,
      });
    }
  );

  app.post(
    '/api/admin/backups/integrity/run',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      try {
        const report = await verifyAllBackupsIntegrityAsync(req.adminSession!.email);
        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          'Backup Integrity Verification Executed',
          report.failedCount > 0 ? 'WARNING' : 'SUCCESS',
          authEngine.getClientIp(req),
          `Verified ${report.totalChecked} snapshot(s): ${report.passedCount} passed, ${report.failedCount} failed.`
        );
        if (report.failedCount > 0) {
          void dispatchEmailNotification({
            event: 'BACKUP_INTEGRITY_FAILED',
            subject: `[Security Alert] Manual Backup Integrity Check Failed (${report.failedCount})`,
            heading: 'Backup Integrity Verification Alert',
            intro: `A manual backup integrity check by ${req.adminSession!.email} found ${report.failedCount} failed snapshot(s).`,
            summary: `Manual integrity check found ${report.failedCount} failed backup(s)`,
            severity: 'danger',
            dedupeKey: `backup-integrity:${report.id}`,
            details: [
              { label: 'Report ID', value: report.id },
              { label: 'Run By', value: req.adminSession!.email },
              { label: 'Checked At', value: report.checkedAt },
              { label: 'Total Checked', value: String(report.totalChecked) },
              { label: 'Passed', value: String(report.passedCount) },
              { label: 'Failed', value: String(report.failedCount) },
              {
                label: 'Failed Snapshot IDs',
                value: report.results.filter((r) => !r.ok).map((r) => r.id).join(', ') || 'See admin dashboard',
              },
            ],
          }).catch(() => undefined);
        }
        await authEngine.flushSupabaseSyncs().catch(() => undefined);
        return res.json(report);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed to verify backup integrity.' });
      }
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
      try {
        const verified = await getVerifiedBackupByIdAsync(req.params.id);
        let fullSnap: StoredBackupSnapshot | null = verified.snapshot || null;
        if (!fullSnap && isSupabaseDbReady()) {
          fullSnap = (await getBackupFromSupabase(req.params.id).catch(() => null)) as StoredBackupSnapshot | null;
        }
        if (!fullSnap) {
          return res.status(404).json({ error: 'Backup snapshot not found.' });
        }
        const primaryRowSnapshot = await fetchRawPrimaryOrFallback('portal_backups', 'id', fullSnap.id, {
          id: fullSnap.id,
          created_at: fullSnap.createdAt,
          date_key: fullSnap.dateKey,
          trigger_type: fullSnap.trigger,
          created_by: fullSnap.createdBy,
          size_bytes: fullSnap.sizeBytes,
          sha256: fullSnap.sha256,
          record_counts: fullSnap.recordCounts,
          data_payload: fullSnap.data,
        });
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'portal_backups',
          sourceTable: 'portal_backups',
          sourceRecordId: fullSnap.id,
          recordTitle: `Portal Snapshot ${fullSnap.id} (${fullSnap.dateKey})`,
          recordSummary: `Trigger: ${fullSnap.trigger} • Created by ${fullSnap.createdBy}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Portal backup snapshot deleted by Chief Administrator',
          primaryRowSnapshot,
          storeSnapshot: { snapshot: fullSnap },
        });
        const ok = await deleteBackupByIdAsync(req.params.id);
        await recordLiveDeletionOutcome({
          entryId: backupEntry.id,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'portal_backups',
          sourceTable: 'portal_backups',
          sourceRecordId: fullSnap.id,
          succeeded: ok,
          errorMessage: ok ? undefined : 'Backup snapshot not found during delete',
        });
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
          `Removed snapshot ${req.params.id}. Preserved in Global Recycle Bin (${backupEntry.id}).`
        );
        await authEngine.flushSupabaseSyncs();
        return res.json({ success: true, backupEntryId: backupEntry.id, backups: await listBackupsAsync() });
      } catch (err: any) {
        return sendDeleteError(res, err, 'Failed to delete backup snapshot.');
      }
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

  // Orphaned Agent Media Storage Cleanup (Chief Administrator ONLY — backed by public.media_vault_assets_cleanup_backup_20261228)
  const sendCleanupError = (res: express.Response, err: unknown, fallbackMessage: string) => {
    if (
      err instanceof CleanupConfigError ||
      err instanceof CleanupBadRequestError ||
      err instanceof CleanupConflictError
    ) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    const message = err instanceof Error ? err.message : fallbackMessage;
    return res.status(500).json({ error: message || fallbackMessage });
  };

  app.get(
    '/api/admin/cleanup-orphaned-agent-media/status',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const config = getCleanupConfigurationStatus();
        const savedState = await getStoredCleanupState();
        return res.json({ ...config, savedState });
      } catch (err) {
        return sendCleanupError(res, err, 'Failed to load orphaned media cleanup status.');
      }
    }
  );

  app.get(
    '/api/admin/cleanup-orphaned-agent-media/preview',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const preview = await previewOrphanedAgentMediaCleanup();
        return res.json(preview);
      } catch (err) {
        return sendCleanupError(res, err, 'Failed to preview orphaned agent media cleanup.');
      }
    }
  );

  app.post(
    '/api/admin/cleanup-orphaned-agent-media',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
          ids?: unknown;
          confirm?: unknown;
          isRetry?: unknown;
        };

        if (body.confirm !== true) {
          return res.status(400).json({
            error: 'Explicit confirmation (confirm: true) is required before executing permanent storage cleanup.',
          });
        }

        let validatedIds: string[] | undefined;
        if (body.ids !== undefined) {
          if (!Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) {
            return res.status(400).json({
              error: 'Optional "ids" parameter must be an array of string record IDs.',
            });
          }
          validatedIds = body.ids;
        }

        const actorEmail = req.adminSession!.email;
        const actorRole = req.adminSession!.role;
        const ip = authEngine.getClientIp(req);

        const result = await executeOrphanedAgentMediaCleanup({
          ids: validatedIds,
          confirm: true,
          isRetry: body.isRetry === true,
          actorEmail,
          actorRole,
        });

        authEngine.logEvent(
          actorEmail,
          actorRole,
          body.isRetry === true ? 'Orphaned Agent Media Retry Cleanup' : 'Orphaned Agent Media Cleanup',
          result.failedDeletions > 0 || result.blockedDeletions > 0 ? 'WARNING' : 'SUCCESS',
          ip,
          `Run ${result.runId}: storageDeleted=${result.filesSuccessfullyDeleted}, alreadyMissing=${result.filesAlreadyMissing}, metadataDeleted=${result.metadataSuccessfullyDeleted}, failed=${result.failedDeletions}, blocked=${result.blockedDeletions}, remaining=${result.remainingFiles}.`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);

        return res.json(result);
      } catch (err) {
        return sendCleanupError(res, err, 'Failed to execute orphaned agent media cleanup.');
      }
    }
  );

  app.post(
    '/api/admin/cleanup-orphaned-agent-media/verify',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const actorEmail = req.adminSession!.email;
        const actorRole = req.adminSession!.role;
        const ip = authEngine.getClientIp(req);

        const verification = await verifyOrphanedAgentMediaCleanup({
          actorEmail,
          actorRole,
        });

        authEngine.logEvent(
          actorEmail,
          actorRole,
          'Orphaned Agent Media Cleanup Verification',
          verification.verified ? 'SUCCESS' : 'WARNING',
          ip,
          `Verified=${verification.verified}, backupRows=${verification.backupRecordCount}/${verification.expectedBackupCount}, storageRemaining=${verification.storageRemainingCount}, metadataRemaining=${verification.metadataRemainingCount}, unrelatedPreserved=${verification.unrelatedMediaPreservedCount}.`
        );
        await authEngine.flushSupabaseSyncs().catch(() => undefined);

        return res.json(verification);
      } catch (err) {
        return sendCleanupError(res, err, 'Failed to verify orphaned agent media cleanup.');
      }
    }
  );

  // Mount Election, Agent, ID Card, QR Verification, EC8A, Incident & Export routes
  mountElectionRoutes(app, {
    collectExternalReferencedUploadIds: () => collectPortalReferencedUploadIds(),
  });

  // Mount Global Database Recycle Bin, Backup Verification, Restore & Permanent Deletion routes
  mountRecycleBinRoutes(app);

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
