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

function isValidSmtpHost(host: string): boolean {
  const cleaned = host.trim();
  if (!cleaned || cleaned.includes('@') || /\s/.test(cleaned) || cleaned.includes('/') || cleaned.includes(':')) {
    return false;
  }
  return HOSTNAME_RE.test(cleaned);
}

function getEffectiveEmailFrom(): string {
  const explicitFrom = (process.env.EMAIL_FROM || '').trim();
  if (explicitFrom) return explicitFrom;
  const smtpUser = (process.env.SMTP_USER || '').trim();
  if (smtpUser && validateEmailAddress(smtpUser).ok) {
    return `Danmaje Yabo Portal <${smtpUser}>`;
  }
  return '';
}

export function getEffectiveEmailProvider(): 'smtp' | 'resend' | 'test-transport' | null {
  if (testTransportOverride) return 'test-transport';
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const effectiveFrom = getEffectiveEmailFrom();
  if (smtpHost && isValidSmtpHost(smtpHost) && smtpUser && smtpPass && effectiveFrom) {
    return 'smtp';
  }
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const explicitFrom = (process.env.EMAIL_FROM || '').trim();
  if (resendKey && explicitFrom) {
    return 'resend';
  }
  return null;
}

export function getMissingEmailConfigVars(): string[] {
  if (getEffectiveEmailProvider()) return [];
  const missing: string[] = [];
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const explicitFrom = (process.env.EMAIL_FROM || '').trim();

  if (smtpHost) {
    if (!isValidSmtpHost(smtpHost)) {
      missing.push('SMTP_HOST (must be a mail server hostname like smtp.gmail.com, not an email address)');
    }
    if (!smtpUser) {
      missing.push('SMTP_USER');
    }
    if (!smtpPass) {
      missing.push('SMTP_PASS');
    }
    if (!explicitFrom && !(smtpUser && validateEmailAddress(smtpUser).ok)) {
      missing.push('EMAIL_FROM');
    }
  } else if (resendKey) {
    if (!explicitFrom) {
      missing.push('EMAIL_FROM');
    }
  } else {
    missing.push('SMTP_HOST (or RESEND_API_KEY)');
    if (!explicitFrom) {
      missing.push('EMAIL_FROM');
    }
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

export function getPublicEmailNotificationConfig() {
  const stored = loadSettingsLocal();
  const provider = getEffectiveEmailProvider();
  const missingEnvVars = getMissingEmailConfigVars();
  const envAdmins = getEnvAdminEmails();
  const configuredFrom = (process.env.EMAIL_FROM || '').trim();
  return {
    emailConfigured: Boolean(provider),
    emailProvider: provider || 'none',
    emailFromConfigured: Boolean(configuredFrom),
    missingEnvVars,
    recipientEmails: stored.recipientEmails,
    envRecipientEmails: envAdmins,
    toggles: { ...DEFAULT_TOGGLES, ...(stored.toggles || {}) },
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy || null,
    recentDeliveries: loadDeliveryLogLocal().slice(0, 30),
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
              <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#D4AF37;">Danmaje Yabo Election &amp; Constituency Portal</div>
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
                Recorded on ${escapeHtml(timestamp)}. This is an automated official email notification from the Danmaje Yabo Portal.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#fafaf9;padding:14px 24px;border-top:1px solid #e7e5e4;font-size:11px;color:#78716c;">
              Office of Hon. Umar Yusuf (Danmaje Yabo) &middot; Yabo / Shagari Federal Constituency, Sokoto State
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    'DANMAJE YABO ELECTION & CONSTITUENCY PORTAL',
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
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587) || 587;
  const secure =
    String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const signature = `${host}|${port}|${secure}|${user}`;

  if (cachedSmtpTransporter && cachedSmtpSignature === signature) {
    return cachedSmtpTransporter;
  }

  cachedSmtpTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user || pass ? { user, pass } : undefined,
    connectionTimeout: OUTBOUND_TIMEOUT_MS,
    greetingTimeout: OUTBOUND_TIMEOUT_MS,
    socketTimeout: OUTBOUND_TIMEOUT_MS,
  });
  cachedSmtpSignature = signature;
  return cachedSmtpTransporter;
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
    const apiKey = (process.env.RESEND_API_KEY || '').trim();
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

  const transporter = getOrCreateSmtpTransporter();
  await transporter.sendMail({
    from: payload.from,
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

    const fromAddress = getEffectiveEmailFrom() || 'Danmaje Yabo Portal <noreply@localhost>';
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
