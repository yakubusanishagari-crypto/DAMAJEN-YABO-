import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  INITIAL_PROJECTS,
  INITIAL_LEGISLATIVE,
  INITIAL_PROGRAMS,
  INITIAL_NEWS,
  INITIAL_GALLERY,
  INITIAL_CONTACTS
} from '../src/data/initialData';
import {
  Project,
  LegislativeRecord,
  EmpowermentProgram,
  NewsArticle,
  GalleryItem,
  ContactSubmission,
  ProgramApplication
} from '../src/types';
import { sanitizeGalleryList } from '../src/utils/youtube';
import { DEFAULT_TRANSLATIONS, Translations } from '../src/utils/i18n';
import {
  authEngine,
  requireAdminAuth,
  extractAuthFromRequest,
  setSessionCookie,
  clearSessionCookie,
  AuthenticatedRequest,
  AdminRole
} from './auth';

const APP_STORE_PATH =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join('/tmp', 'danmaje-app-store.json')
    : path.join(process.cwd(), 'data', 'app-store.json');

const INITIAL_APPLICATIONS: ProgramApplication[] = [
  {
    id: 'app-1',
    referenceNumber: 'DAN-EMP-2026-88192',
    programId: 'prog-1',
    programTitle: 'Constituency Solar Water & Agricultural Support',
    applicantName: 'Malam Ibrahim Bello',
    email: 'ibrahimbello@gmail.com',
    phone: '+234 803 123 4567',
    wardOrTown: 'Yabo Central Ward',
    qualifications: 'OND Agriculture, 3 Years Farming',
    statement: 'Seeking modern agricultural equipment and fertilizer support.',
    date: '2026-10-14',
    status: 'SUBMITTED',
    notes: 'Initial verification pending'
  }
];

const INITIAL_PETITIONS: ProgramApplication[] = [
  {
    id: 'pet-1',
    referenceNumber: 'DAN-PET-2026-99211',
    programId: 'prog-ticket-1',
    programTitle: 'Solar Borehole Maintenance & Rehabilitation Request',
    programCategory: 'Constituency Petition',
    applicantName: 'Malam Aliyu Dan-Yabo',
    email: 'aliyu@danmayeyabo.gov.ng',
    phone: '+234 803 555 7890',
    wardOrTown: 'Yabo Central Ward',
    qualifications: 'Community Request',
    statement: 'Requesting urgent repair of community solar borehole in Yabo Central sector.',
    date: '2026-10-18',
    status: 'SUBMITTED',
    notes: 'Initial committee logging complete.'
  }
];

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

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  // Load or initialize persistent data store without overwriting existing records
  let store = {
    projects: [...INITIAL_PROJECTS],
    legislative: [...INITIAL_LEGISLATIVE],
    programs: [...INITIAL_PROGRAMS],
    news: [...INITIAL_NEWS],
    gallery: sanitizeGalleryList([...INITIAL_GALLERY]),
    contacts: [...INITIAL_CONTACTS],
    applications: [...INITIAL_APPLICATIONS],
    petitions: [...INITIAL_PETITIONS],
    translations: { ...DEFAULT_TRANSLATIONS } as Translations,
    stats: {
      projectsCount: '24+',
      billsCount: '12+',
      citizensCount: '4,500+',
      wardsCount: '22'
    }
  };

  try {
    if (fs.existsSync(APP_STORE_PATH)) {
      const raw = fs.readFileSync(APP_STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      store = {
        ...store,
        ...parsed,
        gallery: parsed.gallery ? sanitizeGalleryList(parsed.gallery) : store.gallery,
        applications: Array.isArray(parsed.applications) && parsed.applications.length > 0
          ? parsed.applications
          : store.applications,
        petitions: Array.isArray(parsed.petitions) && parsed.petitions.length > 0
          ? parsed.petitions
          : store.petitions,
        translations: parsed.translations
          ? { ...DEFAULT_TRANSLATIONS, ...parsed.translations }
          : store.translations
      };
    } else {
      fs.mkdirSync(path.dirname(APP_STORE_PATH), { recursive: true });
      fs.writeFileSync(APP_STORE_PATH, JSON.stringify(store, null, 2));
    }
  } catch {
    // Continue with initial in-memory store
  }

  function persistAppStore() {
    try {
      fs.mkdirSync(path.dirname(APP_STORE_PATH), { recursive: true });
      fs.writeFileSync(APP_STORE_PATH, JSON.stringify(store, null, 2));
    } catch {
      // Safe non-fatal notice on read-only serverless runtime
    }
  }

  // ==================== HEALTH CHECK ====================
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // ==================== ADMIN AUTHENTICATION & SECURITY ROUTES ====================

  // 1. Auth Initialization & Lockout Status (no secrets exposed)
  app.get('/api/admin/auth/status', (_req, res) => {
    res.json(authEngine.getStatus());
  });

  // 2. First-Run One-Time Admin Setup / Claim (locks permanently once initialized or if env secret is set)
  app.post('/api/admin/auth/bootstrap', (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'bootstrap');
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many requests. Please try again in ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }

    const { email, initialPassword } = req.body || {};
    const result = authEngine.bootstrapPrimaryAdmin(email, initialPassword, ip);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    return res.status(201).json({
      success: true,
      message: 'Initial administrator credentials provisioned. Please sign in to complete your mandatory password update.',
      user: result.user
    });
  });

  // 3. Verify Current Session (supports Bearer header or HttpOnly Remember Me cookie)
  app.get('/api/admin/auth/session', (req, res) => {
    const { token, source } = extractAuthFromRequest(req);
    if (!token || !source) {
      return res.json({ authenticated: false });
    }

    const { session, user, reason } = authEngine.resolveSessionFromToken(token);
    if (!session || !user) {
      if (source === 'cookie') {
        clearSessionCookie(res, req);
      }
      return res.json({
        authenticated: false,
        expired: reason === 'EXPIRED'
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
  app.post('/api/admin/auth/login', (req, res) => {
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
      return res.status(429).json({
        error: `Too many login attempts from this network. Please wait ${rate.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rate.retryAfterSeconds
      });
    }

    const { email, password, rememberMe } = req.body || {};
    const result = authEngine.authenticateLogin(email, password, Boolean(rememberMe), ip);

    if (!result.ok || !result.token || !result.session) {
      return res.status(result.status).json({
        error: result.error,
        lockoutRemainingSeconds: result.lockoutRemainingSeconds,
        attemptsRemaining: result.attemptsRemaining
      });
    }

    // Only issue Remember Me persistent HttpOnly cookie on FULL_ACCESS (never before mandatory password update)
    if (Boolean(rememberMe) && !result.requiresPasswordChange) {
      setSessionCookie(res, req, result.token);
    } else {
      clearSessionCookie(res, req);
    }

    return res.json({
      token: result.token,
      user: result.user,
      requiresPasswordChange: Boolean(result.requiresPasswordChange),
      sessionInfo: {
        rememberMe: result.session.rememberMe,
        expiresAt: result.session.expiresAt,
        idleTimeoutMs: result.session.idleTimeoutMs
      }
    });
  });

  // 5. Mandatory First-Login Credential Update (requires valid PRE_CHANGE_ONLY or FULL_ACCESS session)
  app.post(
    '/api/admin/auth/complete-first-login',
    requireAdminAuth({ allowPreChange: true }),
    (req: AuthenticatedRequest, res) => {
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

      return res.json({
        success: true,
        token: result.token,
        user: result.user,
        recoveryCodes: result.recoveryCodes,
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
    (req: AuthenticatedRequest, res) => {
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

      return res.json({
        success: true,
        token: result.token,
        message: 'Password updated and previous sessions rotated securely.'
      });
    }
  );

  // 7. Password Reset Using Single-Use Backup Recovery Code
  app.post('/api/admin/auth/reset', (req, res) => {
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
      return res.status(result.status).json({
        error: result.error,
        lockoutRemainingSeconds: result.lockoutRemainingSeconds
      });
    }

    clearSessionCookie(res, req);
    return res.json({
      success: true,
      message: 'Password reset verified. You may now sign in with your new password.'
    });
  });

  // 8. Regenerate Backup Recovery Codes (Authenticated Chief/Admin)
  app.post(
    '/api/admin/auth/recovery-codes/regenerate',
    requireAdminAuth(),
    (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const codes = authEngine.regenerateRecoveryCodes(req.adminSession!, ip);
      if (!codes) {
        return res.status(404).json({ error: 'Administrator account not found.' });
      }
      return res.json({
        success: true,
        recoveryCodes: codes,
        message: 'Generated 6 new single-use backup recovery codes. Previous codes are invalidated.'
      });
    }
  );

  // 9. Secure Logout (revokes session token & clears cookie)
  app.post('/api/admin/auth/logout', (req, res) => {
    const ip = authEngine.getClientIp(req);
    const { token } = extractAuthFromRequest(req);
    authEngine.revokeSession(token, ip);
    clearSessionCookie(res, req);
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
    (req: AuthenticatedRequest, res) => {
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
      return res.status(201).json(result.user);
    }
  );

  app.patch(
    '/api/admin/users/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (req: AuthenticatedRequest, res) => {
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
      return res.json(result.user);
    }
  );

  app.delete(
    '/api/admin/users/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      const result = authEngine.deleteAdminUser(req.adminSession!, req.params.id, ip);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.json({ success: true });
    }
  );

  // ==================== CONSTITUENCY PORTAL API ROUTES ====================

  // Stats
  app.get('/api/stats', (_req, res) => {
    res.json(store.stats);
  });
  app.put(
    '/api/stats',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    (req, res) => {
      store.stats = { ...store.stats, ...req.body };
      persistAppStore();
      res.json(store.stats);
    }
  );

  // Projects
  app.get('/api/projects', (_req, res) => {
    res.json(store.projects);
  });
  app.post(
    '/api/projects',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const newProj: Project = { ...req.body, id: `proj-${Date.now()}` };
      store.projects.unshift(newProj);
      persistAppStore();
      res.status(201).json(newProj);
    }
  );
  app.put(
    '/api/projects/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.projects.findIndex(p => p.id === id);
      if (index === -1) return res.status(404).json({ error: 'Project not found' });
      store.projects[index] = { ...store.projects[index], ...req.body, id };
      persistAppStore();
      res.json(store.projects[index]);
    }
  );
  app.delete(
    '/api/projects/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const { id } = req.params;
      store.projects = store.projects.filter(p => p.id !== id);
      persistAppStore();
      res.json({ success: true });
    }
  );

  // Legislative
  app.get('/api/legislative', (_req, res) => {
    res.json(store.legislative);
  });
  app.post(
    '/api/legislative',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    (req, res) => {
      const item: LegislativeRecord = { ...req.body, id: `leg-${Date.now()}` };
      store.legislative.unshift(item);
      persistAppStore();
      res.status(201).json(item);
    }
  );
  app.put(
    '/api/legislative/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.legislative.findIndex(l => l.id === id);
      if (index === -1) return res.status(404).json({ error: 'Record not found' });
      store.legislative[index] = { ...store.legislative[index], ...req.body, id };
      persistAppStore();
      res.json(store.legislative[index]);
    }
  );
  app.delete(
    '/api/legislative/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    (req, res) => {
      store.legislative = store.legislative.filter(l => l.id !== req.params.id);
      persistAppStore();
      res.json({ success: true });
    }
  );

  // Programs
  app.get('/api/programs', (_req, res) => {
    res.json(store.programs);
  });
  app.post(
    '/api/programs',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const item: EmpowermentProgram = { ...req.body, id: `prog-${Date.now()}` };
      store.programs.unshift(item);
      persistAppStore();
      res.status(201).json(item);
    }
  );
  app.put(
    '/api/programs/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.programs.findIndex(p => p.id === id);
      if (index === -1) return res.status(404).json({ error: 'Program not found' });
      store.programs[index] = { ...store.programs[index], ...req.body, id };
      persistAppStore();
      res.json(store.programs[index]);
    }
  );
  app.delete(
    '/api/programs/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      store.programs = store.programs.filter(p => p.id !== req.params.id);
      persistAppStore();
      res.json({ success: true });
    }
  );

  // News
  app.get('/api/news', (_req, res) => {
    res.json(store.news);
  });
  app.post(
    '/api/news',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      const item: NewsArticle = { ...req.body, id: `news-${Date.now()}` };
      store.news.unshift(item);
      persistAppStore();
      res.status(201).json(item);
    }
  );
  app.put(
    '/api/news/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.news.findIndex(n => n.id === id);
      if (index === -1) return res.status(404).json({ error: 'Article not found' });
      store.news[index] = { ...store.news[index], ...req.body, id };
      persistAppStore();
      res.json(store.news[index]);
    }
  );
  app.delete(
    '/api/news/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      store.news = store.news.filter(n => n.id !== req.params.id);
      persistAppStore();
      res.json({ success: true });
    }
  );

  // Gallery
  app.get('/api/gallery', (_req, res) => {
    res.json(store.gallery);
  });
  app.post(
    '/api/gallery',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      const item: GalleryItem = { ...req.body, id: `gal-${Date.now()}` };
      store.gallery.unshift(item);
      persistAppStore();
      res.status(201).json(item);
    }
  );
  app.put(
    '/api/gallery/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.gallery.findIndex(g => g.id === id);
      if (index === -1) return res.status(404).json({ error: 'Gallery item not found' });
      store.gallery[index] = { ...store.gallery[index], ...req.body, id };
      persistAppStore();
      res.json(store.gallery[index]);
    }
  );
  app.delete(
    '/api/gallery/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      store.gallery = store.gallery.filter(g => g.id !== req.params.id);
      persistAppStore();
      res.json({ success: true });
    }
  );

  // Contacts (public submission allowed; admin read/update protected)
  app.get(
    '/api/contacts',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (_req, res) => {
      res.json(store.contacts);
    }
  );
  app.post('/api/contacts', (req, res) => {
    const item: ContactSubmission = {
      ...req.body,
      id: `con-${Date.now()}`,
      date: new Date().toISOString().split('T')[0],
      status: 'Unread'
    };
    store.contacts.unshift(item);
    persistAppStore();
    res.status(201).json(item);
  });
  app.put(
    '/api/contacts/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.contacts.findIndex(c => c.id === id);
      if (index === -1) return res.status(404).json({ error: 'Contact not found' });
      store.contacts[index] = { ...store.contacts[index], ...req.body };
      persistAppStore();
      res.json(store.contacts[index]);
    }
  );

  app.delete(
    '/api/contacts/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'News Editor'] }),
    (req, res) => {
      const before = store.contacts.length;
      store.contacts = store.contacts.filter(c => c.id !== req.params.id);
      if (store.contacts.length === before) {
        return res.status(404).json({ error: 'Contact not found' });
      }
      persistAppStore();
      return res.json({ success: true });
    }
  );

  // Translations
  app.get('/api/translations', (_req, res) => {
    res.json(store.translations);
  });
  app.put(
    '/api/translations',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Translation Manager'] }),
    (req, res) => {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: 'Invalid translations payload.' });
      }
      store.translations = { ...store.translations, ...body };
      persistAppStore();
      return res.json(store.translations);
    }
  );

  // Applications (public submission allowed; admin read/update/delete protected to prevent PII exposure)
  app.get('/api/applications/track', (req, res) => {
    const ref = String(req.query.ref || '').trim().toUpperCase();
    const verifier = String(req.query.verifier || '').trim().toLowerCase();
    if (!ref) {
      return res.status(400).json({ error: 'Application reference number is required.' });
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
    (_req, res) => {
      res.json(store.applications);
    }
  );
  app.post('/api/applications', (req, res) => {
    const rawRef = req.body?.referenceNumber || req.body?.referenceCode || `DAN-EMP-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    const appItem: ProgramApplication = {
      ...req.body,
      id: req.body?.id || `app-${Date.now()}`,
      referenceNumber: String(rawRef).trim(),
      date: req.body?.date || new Date().toISOString().split('T')[0],
      status: req.body?.status || 'SUBMITTED'
    };
    store.applications.unshift(appItem);
    persistAppStore();
    res.status(201).json(appItem);
  });
  app.put(
    '/api/applications/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.applications.findIndex(a => a.id === id);
      if (index === -1) return res.status(404).json({ error: 'Application not found' });
      store.applications[index] = { ...store.applications[index], ...req.body, id };
      persistAppStore();
      return res.json(store.applications[index]);
    }
  );
  app.delete(
    '/api/applications/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const before = store.applications.length;
      store.applications = store.applications.filter(a => a.id !== req.params.id);
      if (store.applications.length === before) {
        return res.status(404).json({ error: 'Application not found' });
      }
      persistAppStore();
      return res.json({ success: true });
    }
  );

  // Petitions & Service Tickets
  app.get('/api/petitions/track', (req, res) => {
    const ref = String(req.query.ref || '').trim().toUpperCase();
    if (!ref) {
      return res.status(400).json({ error: 'Reference number is required.' });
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
    (_req, res) => {
      res.json(store.petitions);
    }
  );
  app.post('/api/petitions', (req, res) => {
    const rawRef = req.body?.referenceNumber || `DAN-PET-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    const item: ProgramApplication = {
      ...req.body,
      id: req.body?.id || `ticket-${Date.now()}`,
      referenceNumber: String(rawRef).trim(),
      date: req.body?.date || new Date().toISOString().split('T')[0],
      status: req.body?.status || 'SUBMITTED'
    };
    store.petitions.unshift(item);
    persistAppStore();
    res.status(201).json(item);
  });
  app.put(
    '/api/petitions/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const { id } = req.params;
      const index = store.petitions.findIndex(p => p.id === id);
      if (index === -1) return res.status(404).json({ error: 'Petition not found' });
      store.petitions[index] = { ...store.petitions[index], ...req.body, id };
      persistAppStore();
      return res.json(store.petitions[index]);
    }
  );
  app.delete(
    '/api/petitions/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (req, res) => {
      const before = store.petitions.length;
      store.petitions = store.petitions.filter(p => p.id !== req.params.id);
      if (store.petitions.length === before) {
        return res.status(404).json({ error: 'Petition not found' });
      }
      persistAppStore();
      return res.json({ success: true });
    }
  );

  return app;
}
