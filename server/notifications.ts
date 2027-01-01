import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import nodemailer, { type Transporter } from 'nodemailer';
import { storageBackend } from './storageBackend.ts';
import { isSupabaseDbReady, syncPortalSettingToSupabase } from './supabaseDb.ts';

export type NotificationEventType =
  | 'AGENT_REGISTERED'
  | 'AGENT_APPROVED'
  | 'AGENT_REJECTED'
  | 'AGENT_SUSPENDED'
  | 'AGENT_REACTIVATED'
  | 'REPORT_SUBMITTED'
  | 'REPORT_VERIFIED'
  | 'REPORT_REJECTED'
  | 'EC8A_APPROVED'
  | 'EC8A_REJECTED'
  | 'CONTACT_SUBMITTED'
  | 'APPLICATION_SUBMITTED'
  | 'EMPOWERMENT_OFFER_APPROVED'
  | 'EMPOWERMENT_STATUS_UPDATED'
  | 'PETITION_SUBMITTED'
  | 'TOWNHALL_SUBMITTED'
  | 'SECURITY_ALERT'
  | 'BACKUP_INTEGRITY_FAILED'
  | 'AGENT_PASSWORD_RESET'
  | 'TEST_EMAIL';

export interface EmailNotificationToggles {
  emailEnabled: boolean;
  notifyOnAgentEvents: boolean;
  notifyOnElectionReports: boolean;
  notifyOnContactForms: boolean;
  notifyOnApplicationsAndPetitions: boolean;
  notifyOnTownHall: boolean;
  notifyOnSecurityAlerts: boolean;
}

interface StoredEmailNotificationSettings {
  recipientEmails: string[];
  toggles: EmailNotificationToggles;
  updatedAt: string;
  updatedBy?: string;
}

export interface EmailDeliveryLogEntry {
  id: string;
  event: NotificationEventType;
  channel: 'EMAIL';
  recipient: string;
  subject: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED_UNCONFIGURED' | 'DEDUPLICATED';
  provider?: 'smtp' | 'resend' | 'test-transport' | 'none';
  httpStatus?: number | null;
  summary: string;
  error?: string;
  createdAt: string;
}

export interface EmailTransportPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

export type EmailTransportFn = (payload: EmailTransportPayload) => Promise<{
  ok: boolean;
  provider: 'smtp' | 'resend' | 'test-transport';
  httpStatus?: number | null;
  error?: string;
}>;

const SETTINGS_KEY = 'notification_settings';
const DELIVERY_LOG_KEY = 'notification_delivery_log';
const MAX_LOG_ENTRIES = 100;
const OUTBOUND_TIMEOUT_MS = 8000;
const DEDUPE_TTL_MS = 10 * 60 * 1000;
const MAX_DEDUPE_KEYS = 500;
const MAX_ADMIN_RECIPIENTS = 20;

const DEFAULT_TOGGLES: EmailNotificationToggles = {
  emailEnabled: true,
  notifyOnAgentEvents: true,
  notifyOnElectionReports: true,
  notifyOnContactForms: true,
  notifyOnApplicationsAndPetitions: true,
  notifyOnTownHall: true,
  notifyOnSecurityAlerts: true,
};

let cachedSettings: StoredEmailNotificationSettings | null = null;
let cachedDeliveryLog: EmailDeliveryLogEntry[] | null = null;
let cachedSmtpTransporter: Transporter | null = null;
let cachedSmtpSignature = '';
let testTransportOverride: EmailTransportFn | null = null;
let disableDiskWritesForTesting = false;
const dedupeMap = new Map<string, number>();

export function setEmailTransportForTesting(fn: EmailTransportFn | null): void {
  testTransportOverride = fn;
}

export function resetNotificationStateForTesting(): void {
  disableDiskWritesForTesting = true;
  dedupeMap.clear();
  cachedDeliveryLog = [];
  cachedSettings = {
    recipientEmails: [],
    toggles: { ...DEFAULT_TOGGLES },
    updatedAt: new Date().toISOString(),
  };
  cachedSmtpTransporter = null;
  cachedSmtpSignature = '';
}

function settingsLocalPath(): string {
  return path.join(storageBackend.getRootDir(), 'notification-settings.json');
}

function logLocalPath(): string {
  return path.join(storageBackend.getRootDir(), 'notification-delivery-log.json');
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeaderValue(input: unknown): string {
  return String(input ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 200);
}

const EMAIL_RE = /^[^\s@<>(),;:"']+@[^\s@<>(),;:"']+\.[^\s@<>(),;:"']{2,}$/;

export function validateEmailAddress(raw: unknown): { ok: boolean; normalized?: string; error?: string } {
  const cleaned = String(raw ?? '').trim().toLowerCase();
  if (!cleaned) return { ok: false, error: 'Email address is empty.' };
  if (cleaned.length > 254 || !EMAIL_RE.test(cleaned)) {
    return { ok: false, error: `Invalid email address: ${cleaned.slice(0, 64)}` };
  }
  return { ok: true, normalized: cleaned };
}

export function parseEmailList(raw: unknown): { valid: string[]; invalid: string[] } {
  const rawList: string[] = Array.isArray(raw)
    ? raw.map((x) => String(x ?? ''))
    : typeof raw === 'string'
    ? raw.split(/[,;\n]+/)
    : [];

  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const check = validateEmailAddress(trimmed);
    if (check.ok && check.normalized) {
      if (!seen.has(check.normalized) && valid.length < MAX_ADMIN_RECIPIENTS) {
        seen.add(check.normalized);
        valid.push(check.normalized);
      }
    } else {
      invalid.push(trimmed.slice(0, 80));
    }
  }
  return { valid, invalid };
}

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

/**
 * Strips zero-width characters, unprintable Unicode artifacts,
 * normalizes non-breaking spaces, and removes surrounding quotes or brackets.
 */
export function cleanEnvString(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  // Remove zero-width spaces, BOM, control characters
  str = str.replace(/[\u200B-\u200D\uFEFF\u0000-\u0008\u000E-\u001F]/g, '');
  // Normalize non-breaking spaces and alternate unicode spaces to standard space
  str = str.replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
  // Trim standard whitespace
  str = str.trim();
  // Strip surrounding quotes: single, double, backticks, typographic quotes
  if (
    (str.startsWith('"') && str.endsWith('"')) ||
    (str.startsWith("'") && str.endsWith("'")) ||
    (str.startsWith('`') && str.endsWith('`')) ||
    (str.startsWith('“') && str.endsWith('”')) ||
    (str.startsWith('‘') && str.endsWith('’'))
  ) {
    str = str.slice(1, -1).trim();
  }
  // Strip surrounding angle or square brackets
  if ((str.startsWith('<') && str.endsWith('>')) || (str.startsWith('[') && str.endsWith(']'))) {
    str = str.slice(1, -1).trim();
  }
  return str;
}

function findEnvEntry(...keys: string[]): { matchedKey: string; value: string } {
  // 1. Fast exact match
  for (const k of keys) {
    const val = process.env[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return { matchedKey: k, value: String(val) };
    }
  }
  // 2. Fallback: trimmed + zero-width stripped + case-insensitive match on process.env KEY names
  //    Catches Vercel dashboard mistakes like "SMTP_HOST ", "smtp_host", or "\u200BSMTP_HOST"
  const envKeys = Object.keys(process.env);
  const targetLowerSet = new Set(keys.map((k) => k.toLowerCase()));
  for (const rawKey of envKeys) {
    const normalizedKey = rawKey
      .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F]/g, '')
      .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
      .trim()
      .toLowerCase();
    if (targetLowerSet.has(normalizedKey)) {
      const val = process.env[rawKey];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return { matchedKey: rawKey, value: String(val) };
      }
    }
  }
  return { matchedKey: '', value: '' };
}

export function getEnvFirst(...keys: string[]): string {
  return findEnvEntry(...keys).value;
}

export interface NormalizedSmtpHostResult {
  raw: string;
  cleaned: string;
  host: string;
  extractedPort?: number;
  isValid: boolean;
  wasInferredFromUser?: boolean;
}

export function normalizeSmtpHost(rawHost: unknown, userHint?: unknown): NormalizedSmtpHostResult {
  const cleaned = cleanEnvString(rawHost);
  const user = cleanEnvString(userHint).toLowerCase();
  let candidate = cleaned;
  let extractedPort: number | undefined;

  // 1. If host is empty but user is a Gmail address, intelligently infer smtp.gmail.com
  if (!candidate && (user.endsWith('@gmail.com') || user.endsWith('@googlemail.com'))) {
    return {
      raw: '',
      cleaned: '',
      host: 'smtp.gmail.com',
      isValid: true,
      wasInferredFromUser: true,
    };
  }

  // 2. Strip protocol schemes e.g. smtp://, smtps://, submission://, http://, https://
  if (/^[a-z0-9+.-]+:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^[a-z0-9+.-]+:\/\//i, '');
  }

  // 3. Strip trailing paths, query strings, fragments e.g. smtp.gmail.com/ or ?foo=bar
  candidate = candidate.split(/[/?#]/)[0].trim();

  // 4. Handle email address in SMTP_HOST:
  // If candidate contains '@', someone supplied an email address instead of a mail server hostname
  if (candidate.includes('@')) {
    const parts = candidate.split('@');
    const domainPart = (parts[parts.length - 1] || '').trim().toLowerCase();
    if (domainPart === 'gmail.com' || domainPart === 'googlemail.com') {
      candidate = 'smtp.gmail.com';
    } else if (
      domainPart === 'outlook.com' ||
      domainPart === 'hotmail.com' ||
      domainPart === 'live.com' ||
      domainPart === 'office365.com'
    ) {
      candidate = 'smtp-mail.outlook.com';
    } else if (domainPart === 'yahoo.com' || domainPart === 'ymail.com') {
      candidate = 'smtp.mail.yahoo.com';
    } else {
      // Unrecognized email address: must reject as an email address, not a mail server host
      return {
        raw: String(rawHost ?? ''),
        cleaned,
        host: candidate,
        isValid: false,
      };
    }
  }

  // 5. Extract trailing port suffix if present e.g. smtp.gmail.com:587 or [smtp.gmail.com]:587
  const portMatch = candidate.match(/:(\d+)$/);
  if (portMatch) {
    const p = parseInt(portMatch[1], 10);
    if (p > 0 && p <= 65535) {
      extractedPort = p;
    }
    candidate = candidate.slice(0, portMatch.index).trim();
  }

  // Strip brackets if IPv6 or bracketed host e.g. [smtp.gmail.com]
  candidate = candidate.replace(/^\[|\]$/g, '').trim();

  // 6. Handle common domain mappings if an email domain was entered
  const lower = candidate.toLowerCase();
  if (lower === 'gmail.com' || lower === 'googlemail.com' || lower === 'google.com') {
    candidate = 'smtp.gmail.com';
  } else if (lower === 'outlook.com' || lower === 'hotmail.com' || lower === 'live.com' || lower === 'office365.com') {
    candidate = 'smtp-mail.outlook.com';
  } else if (lower === 'yahoo.com' || lower === 'ymail.com') {
    candidate = 'smtp.mail.yahoo.com';
  }

  // 7. Validate hostname
  const isValid = Boolean(
    candidate &&
      (HOSTNAME_RE.test(candidate) ||
        IPV4_RE.test(candidate) ||
        candidate === 'localhost')
  );

  return {
    raw: String(rawHost ?? ''),
    cleaned,
    host: candidate,
    extractedPort,
    isValid,
  };
}

export function normalizeSmtpPass(rawPass: unknown): { pass: string; length: number; isAppPasswordFormat: boolean } {
  let pass = cleanEnvString(rawPass);
  // Google App Passwords are 16 alphanumeric characters often presented in groups of 4 e.g. "abcd efgh ijkl mnop"
  const isGrouped16 = /^[a-zA-Z0-9]{4}[\s-]+[a-zA-Z0-9]{4}[\s-]+[a-zA-Z0-9]{4}[\s-]+[a-zA-Z0-9]{4}$/.test(pass);
  if (isGrouped16) {
    pass = pass.replace(/[\s-]+/g, '');
  }
  return {
    pass,
    length: pass.length,
    isAppPasswordFormat: pass.length === 16,
  };
}

export interface SafeSmtpDiagnostics {
  hostConfigured: boolean;
  hostRawSample: string;
  hostResolved: string;
  hostValid: boolean;
  port: number;
  secure: boolean;
  requireTls: boolean;
  tlsNegotiation: string;
  userConfigured: boolean;
  userDomain: string;
  passConfigured: boolean;
  passLength: number;
  isAppPasswordFormat: boolean;
  fromConfigured: boolean;
  fromFormatted: string;
  matchedKeys: {
    host: string;
    port: string;
    user: string;
    pass: string;
    from: string;
  };
}

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  user: string;
  pass: string;
  from: string;
  isConfigured: boolean;
  hostValid: boolean;
  tlsMode: 'STARTTLS (port 587)' | 'SMTPS (port 465)' | 'Plain (unencrypted)';
  missing: string[];
  diagnostics: SafeSmtpDiagnostics;
}

export function resolveSmtpConfig(): ResolvedSmtpConfig {
  const hostEntry = findEnvEntry(
    'SMTP_HOST',
    'SMTP_HOST_NAME',
    'SMTP_HOSTNAME',
    'SMTP_SERVER',
    'MAIL_HOST',
    'MAIL_SERVER',
    'EMAIL_HOST',
    'VITE_SMTP_HOST',
    'NEXT_PUBLIC_SMTP_HOST',
    'GMAIL_SMTP_HOST'
  );
  const userEntry = findEnvEntry(
    'SMTP_USER',
    'SMTP_USERNAME',
    'SMTP_EMAIL',
    'EMAIL_USER',
    'EMAIL_ADDRESS',
    'MAIL_USER',
    'GMAIL_USER',
    'GMAIL_EMAIL',
    'GMAIL_ADDRESS',
    'VITE_SMTP_USER',
    'NEXT_PUBLIC_SMTP_USER'
  );
  const passEntry = findEnvEntry(
    'SMTP_PASS',
    'SMTP_PASSWORD',
    'EMAIL_PASS',
    'EMAIL_PASSWORD',
    'MAIL_PASS',
    'MAIL_PASSWORD',
    'GMAIL_APP_PASSWORD',
    'GMAIL_PASS',
    'GMAIL_PASSWORD',
    'APP_PASSWORD'
  );
  const portEntry = findEnvEntry('SMTP_PORT', 'MAIL_PORT', 'EMAIL_PORT');
  const secureEntry = findEnvEntry('SMTP_SECURE', 'MAIL_SECURE');
  const fromEntry = findEnvEntry(
    'EMAIL_FROM',
    'MAIL_FROM',
    'SMTP_FROM',
    'FROM_EMAIL',
    'GMAIL_FROM',
    'VITE_EMAIL_FROM',
    'NEXT_PUBLIC_EMAIL_FROM'
  );

  const rawHost = hostEntry.value;
  const rawUser = userEntry.value;
  const rawPass = passEntry.value;
  const rawPort = portEntry.value;
  const rawSecure = secureEntry.value;
  const rawFrom = fromEntry.value;

  const hostRes = normalizeSmtpHost(rawHost, rawUser);

  let port = 587;
  if (rawPort) {
    const p = parseInt(cleanEnvString(rawPort), 10);
    if (p > 0 && p <= 65535) port = p;
  } else if (hostRes.extractedPort) {
    port = hostRes.extractedPort;
  }

  const secureRaw = cleanEnvString(rawSecure).toLowerCase();
  const secure = secureRaw === 'true' || secureRaw === '1' || port === 465;
  const requireTls = !secure && port === 587;

  const tlsMode: 'STARTTLS (port 587)' | 'SMTPS (port 465)' | 'Plain (unencrypted)' =
    secure ? 'SMTPS (port 465)' : requireTls ? 'STARTTLS (port 587)' : 'Plain (unencrypted)';

  const user = cleanEnvString(rawUser);
  const passRes = normalizeSmtpPass(rawPass);

  let from = cleanEnvString(rawFrom);
  if (!from && user && validateEmailAddress(user).ok) {
    from = `Danmajen Yabo Portal <${user}>`;
  }

  const missing: string[] = [];
  if (!hostRes.cleaned && !hostRes.wasInferredFromUser) {
    missing.push('SMTP_HOST');
  } else if (!hostRes.isValid) {
    missing.push('SMTP_HOST (must be a mail server hostname like smtp.gmail.com, not an email address)');
  }
  if (!user) {
    missing.push('SMTP_USER');
  }
  if (!passRes.pass) {
    missing.push('SMTP_PASS');
  }
  if (!from) {
    missing.push('EMAIL_FROM');
  }

  let userDomain = '';
  if (user) {
    if (user.includes('@')) {
      userDomain = user.split('@').pop() || '';
    } else {
      userDomain = 'configured (no @)';
    }
  }

  let maskedFrom = '';
  if (from) {
    const match = from.match(/^(.*?)(<[^>]+>)?$/);
    const prefix = match?.[1]?.trim() || '';
    const emailMatch = (match?.[2] || from).replace(/[<>]/g, '').trim();
    if (emailMatch.includes('@')) {
      const parts = emailMatch.split('@');
      maskedFrom = prefix ? `${prefix} <***@${parts[parts.length - 1]}>` : `***@${parts[parts.length - 1]}`;
    } else {
      maskedFrom = 'configured';
    }
  }

  const isConfigured = missing.length === 0;

  return {
    host: hostRes.host,
    port,
    secure,
    requireTls,
    user,
    pass: passRes.pass,
    from,
    isConfigured,
    hostValid: hostRes.isValid,
    tlsMode,
    missing,
    diagnostics: {
      hostConfigured: Boolean(hostRes.cleaned || hostRes.wasInferredFromUser),
      hostRawSample: hostRes.cleaned ? hostRes.cleaned.slice(0, 48) : hostRes.wasInferredFromUser ? '(inferred from user domain)' : '',
      hostResolved: hostRes.host,
      hostValid: hostRes.isValid,
      port,
      secure,
      requireTls,
      tlsNegotiation: tlsMode,
      userConfigured: Boolean(user),
      userDomain,
      passConfigured: Boolean(passRes.pass),
      passLength: passRes.length,
      isAppPasswordFormat: passRes.isAppPasswordFormat,
      fromConfigured: Boolean(from),
      fromFormatted: maskedFrom,
      matchedKeys: {
        host: hostEntry.matchedKey,
        port: portEntry.matchedKey,
        user: userEntry.matchedKey,
        pass: passEntry.matchedKey,
        from: fromEntry.matchedKey,
      },
    },
  };
}

function getEffectiveEmailFrom(): string {
  const cfg = resolveSmtpConfig();
  if (cfg.from) return cfg.from;
  const explicitFrom = cleanEnvString(getEnvFirst('EMAIL_FROM', 'MAIL_FROM', 'SMTP_FROM', 'VITE_EMAIL_FROM'));
  if (explicitFrom) return explicitFrom;
  return '';
}

export function getEffectiveEmailProvider(): 'smtp' | 'resend' | 'test-transport' | null {
  if (testTransportOverride) return 'test-transport';
  const smtp = resolveSmtpConfig();
  if (smtp.isConfigured) {
    return 'smtp';
  }
  const resendKey = cleanEnvString(getEnvFirst('RESEND_API_KEY', 'RESEND_KEY'));
  const explicitFrom = cleanEnvString(getEnvFirst('EMAIL_FROM', 'MAIL_FROM', 'SMTP_FROM', 'VITE_EMAIL_FROM'));
  if (resendKey && explicitFrom) {
    return 'resend';
  }
  return null;
}

export function getMissingEmailConfigVars(): string[] {
  if (getEffectiveEmailProvider()) return [];
  const smtp = resolveSmtpConfig();
  const resendKey = cleanEnvString(getEnvFirst('RESEND_API_KEY', 'RESEND_KEY'));
  const explicitFrom = cleanEnvString(getEnvFirst('EMAIL_FROM', 'MAIL_FROM', 'SMTP_FROM', 'VITE_EMAIL_FROM'));

  if (smtp.diagnostics.hostConfigured || smtp.user || smtp.pass) {
    return smtp.missing;
  }
  if (resendKey) {
    return explicitFrom ? [] : ['EMAIL_FROM'];
  }
  const missing: string[] = ['SMTP_HOST (or RESEND_API_KEY)'];
  if (!explicitFrom) {
    missing.push('EMAIL_FROM');
  }
  return missing;
}

function getEnvAdminEmails(): string[] {
  return parseEmailList(process.env.NOTIFICATION_ADMIN_EMAILS || '').valid;
}

function loadSettingsLocal(): StoredEmailNotificationSettings {
  if (cachedSettings) return cachedSettings;
  try {
    const p = settingsLocalPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as Partial<StoredEmailNotificationSettings>;
      if (parsed && typeof parsed === 'object') {
        const recipients = parseEmailList(parsed.recipientEmails || []).valid;
        cachedSettings = {
          recipientEmails: recipients,
          toggles: { ...DEFAULT_TOGGLES, ...(parsed.toggles || {}) },
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined,
        };
        return cachedSettings;
      }
    }
  } catch {
    // Fallback to clean defaults
  }
  cachedSettings = {
    recipientEmails: [],
    toggles: { ...DEFAULT_TOGGLES },
    updatedAt: new Date().toISOString(),
  };
  return cachedSettings;
}

function loadDeliveryLogLocal(): EmailDeliveryLogEntry[] {
  if (cachedDeliveryLog) return cachedDeliveryLog;
  try {
    const p = logLocalPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (Array.isArray(parsed)) {
        cachedDeliveryLog = (parsed as EmailDeliveryLogEntry[]).filter(
          (entry) => entry && entry.channel === 'EMAIL'
        );
        return cachedDeliveryLog;
      }
    }
  } catch {
    // Ignore unreadable log
  }
  cachedDeliveryLog = [];
  return cachedDeliveryLog;
}

async function persistSettings(next: StoredEmailNotificationSettings): Promise<void> {
  cachedSettings = next;
  if (disableDiskWritesForTesting) return;
  try {
    storageBackend.writeLocalAtomic(settingsLocalPath(), JSON.stringify(next, null, 2), 0o600);
  } catch {
    // Read-only runtime
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(SETTINGS_KEY, next).catch(() => undefined);
  }
}

async function appendDeliveryLog(entry: EmailDeliveryLogEntry): Promise<void> {
  const list = [entry, ...loadDeliveryLogLocal()].slice(0, MAX_LOG_ENTRIES);
  cachedDeliveryLog = list;
  if (disableDiskWritesForTesting) return;
  try {
    storageBackend.writeLocalAtomic(logLocalPath(), JSON.stringify(list, null, 2), 0o600);
  } catch {
    // Read-only runtime
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(DELIVERY_LOG_KEY, { entries: list }).catch(() => undefined);
  }
}

export type ExactEnvKeyStatus = 'present' | 'empty' | 'missing';

export interface SafeEmailDiagnostics {
  runtimeEnvironment: {
    isVercel: boolean;
    vercelEnv: string;
    nodeEnv: string;
    serverTimestamp: string;
    vercelRegion: string;
    gitCommitShort: string;
    gitRepoSlug: string;
    deploymentHost: string;
  };
  detectedProvider: 'smtp' | 'resend' | 'test-transport' | 'none';
  smtp: ResolvedSmtpConfig['diagnostics'];
  resend: {
    apiKeyConfigured: boolean;
    apiKeyPrefix: string;
  };
  exactKeyPresence: Record<string, ExactEnvKeyStatus>;
  detectedMailEnvKeys: Array<{ key: string; status: 'non-empty' | 'empty' }>;
  missingRequiredVars: string[];
}

function getExactEnvKeyStatus(name: string): ExactEnvKeyStatus {
  if (!(name in process.env)) return 'missing';
  const val = process.env[name];
  return val !== undefined && String(val).trim() !== '' ? 'present' : 'empty';
}

const MAIL_ENV_KEY_PATTERN = /smtp|mail|email|gmail|resend|app_pass|notif/i;

export function getSafeEmailDiagnostics(): SafeEmailDiagnostics {
  const smtp = resolveSmtpConfig();
  const provider = getEffectiveEmailProvider();
  const missing = getMissingEmailConfigVars();
  const resendKey = cleanEnvString(getEnvFirst('RESEND_API_KEY', 'RESEND_KEY'));

  const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const vercelEnv = process.env.VERCEL_ENV || (isVercel ? 'detected' : 'none');
  const nodeEnv = process.env.NODE_ENV || 'development';
  const vercelRegion = cleanEnvString(process.env.VERCEL_REGION);
  const gitCommitShort = cleanEnvString(process.env.VERCEL_GIT_COMMIT_SHA).slice(0, 7);
  const gitRepoSlug = cleanEnvString(process.env.VERCEL_GIT_REPO_SLUG);
  const deploymentHost = cleanEnvString(process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL);

  const exactKeyPresence: Record<string, ExactEnvKeyStatus> = {
    SMTP_HOST: getExactEnvKeyStatus('SMTP_HOST'),
    SMTP_PORT: getExactEnvKeyStatus('SMTP_PORT'),
    SMTP_USER: getExactEnvKeyStatus('SMTP_USER'),
    SMTP_PASS: getExactEnvKeyStatus('SMTP_PASS'),
    EMAIL_FROM: getExactEnvKeyStatus('EMAIL_FROM'),
    RESEND_API_KEY: getExactEnvKeyStatus('RESEND_API_KEY'),
  };

  // Safe: exposes KEY NAMES and non-empty boolean ONLY — never any value or secret
  const detectedMailEnvKeys = Object.keys(process.env)
    .filter((k) => MAIL_ENV_KEY_PATTERN.test(k))
    .sort()
    .slice(0, 30)
    .map((key) => ({
      key,
      status:
        process.env[key] !== undefined && String(process.env[key]).trim() !== ''
          ? ('non-empty' as const)
          : ('empty' as const),
    }));

  return {
    runtimeEnvironment: {
      isVercel,
      vercelEnv,
      nodeEnv,
      serverTimestamp: new Date().toISOString(),
      vercelRegion,
      gitCommitShort,
      gitRepoSlug,
      deploymentHost,
    },
    detectedProvider: provider || 'none',
    smtp: smtp.diagnostics,
    resend: {
      apiKeyConfigured: Boolean(resendKey),
      apiKeyPrefix: resendKey ? `${resendKey.slice(0, 3)}***` : '',
    },
    exactKeyPresence,
    detectedMailEnvKeys,
    missingRequiredVars: missing,
  };
}

export function getPublicEmailNotificationConfig() {
  const stored = loadSettingsLocal();
  const provider = getEffectiveEmailProvider();
  const missingEnvVars = getMissingEmailConfigVars();
  const envAdmins = getEnvAdminEmails();
  const diagnostics = getSafeEmailDiagnostics();
  return {
    emailConfigured: Boolean(provider),
    emailProvider: provider || 'none',
    emailFromConfigured: diagnostics.smtp.fromConfigured,
    missingEnvVars,
    recipientEmails: stored.recipientEmails,
    envRecipientEmails: envAdmins,
    toggles: { ...DEFAULT_TOGGLES, ...(stored.toggles || {}) },
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy || null,
    recentDeliveries: loadDeliveryLogLocal().slice(0, 30),
    diagnostics,
  };
}

export async function updateEmailNotificationConfig(params: {
  recipientEmails?: string[] | string;
  toggles?: Partial<EmailNotificationToggles>;
  updatedBy: string;
}): Promise<{ ok: boolean; error?: string; config?: ReturnType<typeof getPublicEmailNotificationConfig> }> {
  const current = loadSettingsLocal();
  let nextRecipients = current.recipientEmails;

  if (params.recipientEmails !== undefined) {
    const parsed = parseEmailList(params.recipientEmails);
    if (parsed.invalid.length > 0) {
      return {
        ok: false,
        error: `One or more email addresses are invalid: ${parsed.invalid.join(', ')}`,
      };
    }
    nextRecipients = parsed.valid;
  }

  const nextSettings: StoredEmailNotificationSettings = {
    recipientEmails: nextRecipients,
    toggles: {
      emailEnabled:
        typeof params.toggles?.emailEnabled === 'boolean'
          ? params.toggles.emailEnabled
          : current.toggles.emailEnabled,
      notifyOnAgentEvents:
        typeof params.toggles?.notifyOnAgentEvents === 'boolean'
          ? params.toggles.notifyOnAgentEvents
          : current.toggles.notifyOnAgentEvents,
      notifyOnElectionReports:
        typeof params.toggles?.notifyOnElectionReports === 'boolean'
          ? params.toggles.notifyOnElectionReports
          : current.toggles.notifyOnElectionReports,
      notifyOnContactForms:
        typeof params.toggles?.notifyOnContactForms === 'boolean'
          ? params.toggles.notifyOnContactForms
          : current.toggles.notifyOnContactForms,
      notifyOnApplicationsAndPetitions:
        typeof params.toggles?.notifyOnApplicationsAndPetitions === 'boolean'
          ? params.toggles.notifyOnApplicationsAndPetitions
          : current.toggles.notifyOnApplicationsAndPetitions,
      notifyOnTownHall:
        typeof params.toggles?.notifyOnTownHall === 'boolean'
          ? params.toggles.notifyOnTownHall
          : current.toggles.notifyOnTownHall,
      notifyOnSecurityAlerts:
        typeof params.toggles?.notifyOnSecurityAlerts === 'boolean'
          ? params.toggles.notifyOnSecurityAlerts
          : current.toggles.notifyOnSecurityAlerts,
    },
    updatedAt: new Date().toISOString(),
    updatedBy: params.updatedBy,
  };

  await persistSettings(nextSettings);
  return { ok: true, config: getPublicEmailNotificationConfig() };
}

function isEventEnabled(event: NotificationEventType, toggles: EmailNotificationToggles): boolean {
  if (!toggles.emailEnabled) return false;
  switch (event) {
    case 'AGENT_REGISTERED':
    case 'AGENT_APPROVED':
    case 'AGENT_REJECTED':
    case 'AGENT_SUSPENDED':
    case 'AGENT_REACTIVATED':
      return toggles.notifyOnAgentEvents;
    case 'REPORT_SUBMITTED':
    case 'REPORT_VERIFIED':
    case 'REPORT_REJECTED':
    case 'EC8A_APPROVED':
    case 'EC8A_REJECTED':
      return toggles.notifyOnElectionReports;
    case 'CONTACT_SUBMITTED':
      return toggles.notifyOnContactForms;
    case 'APPLICATION_SUBMITTED':
    case 'EMPOWERMENT_OFFER_APPROVED':
    case 'EMPOWERMENT_STATUS_UPDATED':
    case 'PETITION_SUBMITTED':
      return toggles.notifyOnApplicationsAndPetitions;
    case 'TOWNHALL_SUBMITTED':
      return toggles.notifyOnTownHall;
    case 'SECURITY_ALERT':
    case 'BACKUP_INTEGRITY_FAILED':
      return toggles.notifyOnSecurityAlerts;
    case 'AGENT_PASSWORD_RESET':
    case 'TEST_EMAIL':
      return true;
    default:
      return true;
  }
}

function pruneAndCheckDedupe(dedupeKey?: string): boolean {
  if (!dedupeKey) return false;
  const now = Date.now();
  for (const [key, expiresAt] of dedupeMap.entries()) {
    if (expiresAt <= now) {
      dedupeMap.delete(key);
    }
  }
  const existing = dedupeMap.get(dedupeKey);
  if (existing && existing > now) {
    return true;
  }
  if (dedupeMap.size >= MAX_DEDUPE_KEYS) {
    const oldestKey = dedupeMap.keys().next().value;
    if (oldestKey) dedupeMap.delete(oldestKey);
  }
  dedupeMap.set(dedupeKey, now + DEDUPE_TTL_MS);
  return false;
}

export function buildBrandedEmailTemplate(params: {
  event: NotificationEventType;
  heading: string;
  intro: string;
  details?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
  severity?: 'info' | 'success' | 'warning' | 'danger';
}): { html: string; text: string } {
  const accentColor =
    params.severity === 'danger'
      ? '#9F1239'
      : params.severity === 'warning'
      ? '#92400E'
      : params.severity === 'success'
      ? '#065F46'
      : '#103C2E';

  const badgeBg =
    params.severity === 'danger'
      ? '#FFE4E6'
      : params.severity === 'warning'
      ? '#FEF3C7'
      : params.severity === 'success'
      ? '#D1FAE5'
      : '#ECFDF5';

  const safeDetails = (params.details || []).filter((d) => String(d.value ?? '').trim().length > 0);
  const rowsHtml = safeDetails
    .map(
      (row) => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e7e5e4;color:#57534e;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;width:36%;vertical-align:top;">${escapeHtml(row.label)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #e7e5e4;color:#1c1917;font-size:13px;font-weight:500;vertical-align:top;word-break:break-word;">${escapeHtml(row.value)}</td>
      </tr>`
    )
    .join('');

  const safeCtaUrl =
    params.ctaUrl && /^https?:\/\//i.test(params.ctaUrl.trim()) ? params.ctaUrl.trim() : '';

  const ctaHtml =
    safeCtaUrl && params.ctaLabel
      ? `<div style="margin-top:24px;">
          <a href="${escapeHtml(safeCtaUrl)}" style="display:inline-block;background-color:#103C2E;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:12px 22px;border-radius:8px;border:1px solid #C6A15B;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : '';

  const eventLabel = params.event.replace(/_/g, ' ');
  const timestamp = new Date().toUTCString();

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1c1917;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f5f5f4;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background-color:#ffffff;border:1px solid #e7e5e4;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#103C2E;padding:20px 24px;border-bottom:3px solid #C6A15B;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#D4AF37;">Danmajen Yabo Election &amp; Constituency Portal</div>
              <div style="font-size:18px;font-weight:800;color:#ffffff;margin-top:4px;">Yabo / Shagari Federal Constituency</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <div style="display:inline-block;background-color:${badgeBg};color:${accentColor};font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;padding:4px 10px;border-radius:6px;margin-bottom:14px;">
                ${escapeHtml(eventLabel)}
              </div>
              <h1 style="margin:0 0 10px 0;font-size:20px;line-height:1.3;font-weight:800;color:#1c1917;">${escapeHtml(params.heading)}</h1>
              <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#44403c;">${escapeHtml(params.intro)}</p>
              ${
                rowsHtml
                  ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #e7e5e4;border-radius:8px;border-collapse:collapse;overflow:hidden;">${rowsHtml}</table>`
                  : ''
              }
              ${ctaHtml}
              <p style="margin:24px 0 0 0;font-size:12px;line-height:1.5;color:#78716c;">
                Recorded on ${escapeHtml(timestamp)}. This is an automated official email notification from the Danmajen Yabo Portal.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafaf9;padding:14px 24px;border-top:1px solid #e7e5e4;font-size:11px;color:#78716c;">
              Office of Hon. Umar Yusuf (Danmajen Yabo) &middot; Yabo / Shagari Federal Constituency, Sokoto State
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    'DANMAJEN YABO ELECTION & CONSTITUENCY PORTAL',
    `[${eventLabel}] ${params.heading}`,
    '',
    params.intro,
    '',
    ...safeDetails.map((d) => `${d.label}: ${d.value}`),
    ...(safeCtaUrl ? ['', `${params.ctaLabel || 'Open Portal'}: ${safeCtaUrl}`] : []),
    '',
    `Recorded: ${timestamp}`,
    'This is an automated official email notification.',
  ];

  return { html, text: textLines.join('\n') };
}

function getOrCreateSmtpTransporter(): Transporter {
  const cfg = resolveSmtpConfig();
  const signature = `${cfg.host}|${cfg.port}|${cfg.secure}|${cfg.requireTls}|${cfg.user}|${cfg.pass.length}`;

  if (cachedSmtpTransporter && cachedSmtpSignature === signature) {
    return cachedSmtpTransporter;
  }

  cachedSmtpTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: cfg.requireTls,
    auth: cfg.user || cfg.pass ? { user: cfg.user, pass: cfg.pass } : undefined,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    connectionTimeout: OUTBOUND_TIMEOUT_MS,
    greetingTimeout: OUTBOUND_TIMEOUT_MS,
    socketTimeout: OUTBOUND_TIMEOUT_MS,
  });
  cachedSmtpSignature = signature;
  return cachedSmtpTransporter;
}

export async function verifySmtpConnection(): Promise<{
  ok: boolean;
  provider: 'smtp' | 'resend' | 'test-transport' | 'none';
  host: string;
  port: number;
  secure: boolean;
  tlsMode: string;
  message: string;
  code?: string;
  diagnostics: SafeEmailDiagnostics;
}> {
  const diag = getSafeEmailDiagnostics();
  const provider = getEffectiveEmailProvider();

  if (testTransportOverride) {
    return {
      ok: true,
      provider: 'test-transport',
      host: 'test-mock',
      port: 0,
      secure: false,
      tlsMode: 'Test In-Memory Transport',
      message: 'Test transport active for automated testing.',
      diagnostics: diag,
    };
  }

  if (provider === 'resend') {
    try {
      const apiKey = cleanEnvString(getEnvFirst('RESEND_API_KEY', 'RESEND_KEY'));
      const res = await fetch('https://api.resend.com/api-keys', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });
      if (res.ok || res.status === 200) {
        return {
          ok: true,
          provider: 'resend',
          host: 'api.resend.com',
          port: 443,
          secure: true,
          tlsMode: 'HTTPS / TLSv1.3',
          message: 'Resend API key validated successfully.',
          diagnostics: diag,
        };
      }
      return {
        ok: false,
        provider: 'resend',
        host: 'api.resend.com',
        port: 443,
        secure: true,
        tlsMode: 'HTTPS',
        message: `Resend API returned HTTP ${res.status}. Verify your RESEND_API_KEY.`,
        diagnostics: diag,
      };
    } catch (err: unknown) {
      const errMessage = err instanceof Error ? err.message : 'Network error';
      return {
        ok: false,
        provider: 'resend',
        host: 'api.resend.com',
        port: 443,
        secure: true,
        tlsMode: 'HTTPS',
        message: `Failed to connect to Resend API: ${errMessage}`,
        diagnostics: diag,
      };
    }
  }

  const smtpCfg = resolveSmtpConfig();
  if (!smtpCfg.isConfigured) {
    return {
      ok: false,
      provider: 'none',
      host: smtpCfg.host || 'unconfigured',
      port: smtpCfg.port,
      secure: smtpCfg.secure,
      tlsMode: smtpCfg.tlsMode,
      message: `Email provider is not configured. Missing environment variable(s): ${smtpCfg.missing.join(', ')}.`,
      diagnostics: diag,
    };
  }

  try {
    const transporter = getOrCreateSmtpTransporter();
    await transporter.verify();
    return {
      ok: true,
      provider: 'smtp',
      host: smtpCfg.host,
      port: smtpCfg.port,
      secure: smtpCfg.secure,
      tlsMode: smtpCfg.tlsMode,
      message: `SMTP connection and authentication verified successfully on ${smtpCfg.host}:${smtpCfg.port} via ${smtpCfg.tlsMode}.`,
      diagnostics: diag,
    };
  } catch (err: unknown) {
    const errorObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
    const code = typeof errorObj.code === 'string'
      ? errorObj.code
      : typeof errorObj.responseCode === 'number'
      ? String(errorObj.responseCode)
      : undefined;
    const rawMsg = err instanceof Error ? err.message : 'SMTP verification failed';
    let userFriendlyMsg = rawMsg;

    if (code === 'EAUTH' || /535|bad credentials|username and password not accepted/i.test(rawMsg)) {
      userFriendlyMsg = `Authentication rejected by ${smtpCfg.host} (535 Bad Credentials). For Gmail, ensure you are using a 16-character Google App Password (not your personal Google account password) and that 2-Step Verification is enabled.`;
    } else if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || /timeout/i.test(rawMsg)) {
      userFriendlyMsg = `Connection to ${smtpCfg.host}:${smtpCfg.port} timed out after ${OUTBOUND_TIMEOUT_MS}ms. Check network connectivity or firewall rules.`;
    } else if (code === 'ENOTFOUND' || /getaddrinfo/i.test(rawMsg)) {
      userFriendlyMsg = `Mail server hostname "${smtpCfg.host}" could not be resolved via DNS (ENOTFOUND).`;
    }

    return {
      ok: false,
      provider: 'smtp',
      host: smtpCfg.host,
      port: smtpCfg.port,
      secure: smtpCfg.secure,
      tlsMode: smtpCfg.tlsMode,
      code,
      message: userFriendlyMsg,
      diagnostics: diag,
    };
  }
}

async function deliverEmailPayload(payload: EmailTransportPayload): Promise<{
  ok: boolean;
  provider: 'smtp' | 'resend' | 'test-transport';
  httpStatus?: number | null;
  error?: string;
}> {
  if (testTransportOverride) {
    return testTransportOverride(payload);
  }

  const provider = getEffectiveEmailProvider();
  if (provider === 'resend') {
    const apiKey = cleanEnvString(getEnvFirst('RESEND_API_KEY', 'RESEND_KEY'));
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: payload.from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      }),
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    const ok = res.status >= 200 && res.status < 300;
    if (!ok) {
      let detail = `Resend returned HTTP ${res.status}.`;
      try {
        const body = (await res.json()) as { message?: string };
        if (body?.message) detail = `${detail} ${body.message}`;
      } catch {
        // Keep status message
      }
      return { ok: false, provider: 'resend', httpStatus: res.status, error: detail };
    }
    return { ok: true, provider: 'resend', httpStatus: res.status };
  }

  const cfg = resolveSmtpConfig();
  const transporter = getOrCreateSmtpTransporter();
  await transporter.sendMail({
    from: payload.from || cfg.from,
    to: payload.to.join(', '),
    subject: payload.subject,
    html: payload.html,
    text: payload.text,
  });
  return { ok: true, provider: 'smtp', httpStatus: 250 };
}

function getDefaultPortalUrl(): string {
  const candidate = (process.env.APP_URL || '').trim();
  if (/^https?:\/\//i.test(candidate)) return candidate;
  return '';
}

export async function dispatchEmailNotification(params: {
  event: NotificationEventType;
  subject: string;
  heading?: string;
  intro?: string;
  summary: string;
  details?: Array<{ label: string; value: string }>;
  recipientEmails?: string[];
  includeAdmins?: boolean;
  ctaLabel?: string;
  ctaUrl?: string;
  severity?: 'info' | 'success' | 'warning' | 'danger';
  dedupeKey?: string;
  forceTest?: boolean;
}): Promise<EmailDeliveryLogEntry> {
  const id = `eml_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const safeSubject = sanitizeHeaderValue(params.subject || `Portal Notification: ${params.event}`);

  try {
    const settings = loadSettingsLocal();
    const toggles = { ...DEFAULT_TOGGLES, ...(settings.toggles || {}) };

    if (!params.forceTest && !isEventEnabled(params.event, toggles)) {
      return {
        id,
        event: params.event,
        channel: 'EMAIL',
        recipient: 'disabled',
        subject: safeSubject,
        status: 'SKIPPED_UNCONFIGURED',
        provider: 'none',
        summary: params.summary,
        error: 'Email notifications are disabled for this event category.',
        createdAt,
      };
    }

    if (!params.forceTest && pruneAndCheckDedupe(params.dedupeKey)) {
      const entry: EmailDeliveryLogEntry = {
        id,
        event: params.event,
        channel: 'EMAIL',
        recipient: 'deduplicated',
        subject: safeSubject,
        status: 'DEDUPLICATED',
        provider: getEffectiveEmailProvider() || 'none',
        summary: params.summary,
        error: 'Duplicate notification suppressed within deduplication window.',
        createdAt,
      };
      await appendDeliveryLog(entry);
      return entry;
    }

    const adminEmails =
      params.includeAdmins === false
        ? []
        : [...settings.recipientEmails, ...getEnvAdminEmails()];
    const explicitEmails = Array.isArray(params.recipientEmails) ? params.recipientEmails : [];
    const recipients = parseEmailList([...explicitEmails, ...adminEmails]).valid;

    const provider = getEffectiveEmailProvider();
    if (!provider) {
      const missing = getMissingEmailConfigVars();
      const entry: EmailDeliveryLogEntry = {
        id,
        event: params.event,
        channel: 'EMAIL',
        recipient: recipients.join(', ') || 'none',
        subject: safeSubject,
        status: 'SKIPPED_UNCONFIGURED',
        provider: 'none',
        summary: params.summary,
        error: `Email provider is not configured. Missing environment variable(s): ${missing.join(', ')}.`,
        createdAt,
      };
      await appendDeliveryLog(entry);
      return entry;
    }

    if (recipients.length === 0) {
      const entry: EmailDeliveryLogEntry = {
        id,
        event: params.event,
        channel: 'EMAIL',
        recipient: 'none',
        subject: safeSubject,
        status: 'SKIPPED_UNCONFIGURED',
        provider,
        summary: params.summary,
        error: 'No valid recipient email address configured.',
        createdAt,
      };
      await appendDeliveryLog(entry);
      return entry;
    }

    const template = buildBrandedEmailTemplate({
      event: params.event,
      heading: params.heading || safeSubject,
      intro: params.intro || params.summary,
      details: params.details,
      ctaLabel: params.ctaLabel || (getDefaultPortalUrl() ? 'Open Admin Portal' : undefined),
      ctaUrl: params.ctaUrl || getDefaultPortalUrl(),
      severity: params.severity,
    });

    const fromAddress = getEffectiveEmailFrom() || 'Danmajen Yabo Portal <noreply@localhost>';
    const delivery = await deliverEmailPayload({
      from: fromAddress,
      to: recipients,
      subject: safeSubject,
      html: template.html,
      text: template.text,
    });

    const entry: EmailDeliveryLogEntry = {
      id,
      event: params.event,
      channel: 'EMAIL',
      recipient: recipients.join(', '),
      subject: safeSubject,
      status: delivery.ok ? 'SENT' : 'FAILED',
      provider: delivery.provider,
      httpStatus: delivery.httpStatus ?? null,
      summary: params.summary,
      error: delivery.ok ? undefined : delivery.error || 'Email delivery failed.',
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  } catch (err) {
    const entry: EmailDeliveryLogEntry = {
      id,
      event: params.event,
      channel: 'EMAIL',
      recipient: (params.recipientEmails || []).join(', ') || 'configured-admins',
      subject: safeSubject,
      status: 'FAILED',
      provider: getEffectiveEmailProvider() || 'none',
      summary: params.summary,
      error: err instanceof Error ? err.message : 'Unexpected email delivery error.',
      createdAt,
    };
    await appendDeliveryLog(entry).catch(() => undefined);
    return entry;
  }
}
