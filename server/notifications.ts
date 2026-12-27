import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { decryptAdminSecret, encryptAdminSecret } from './auth.ts';
import { storageBackend } from './storageBackend.ts';
import { isSupabaseDbReady, syncPortalSettingToSupabase } from './supabaseDb.ts';

export type NotificationEventType =
  | 'EC8A_APPROVED'
  | 'EC8A_REJECTED'
  | 'REPORT_VERIFIED'
  | 'REPORT_REJECTED'
  | 'EMPOWERMENT_OFFER_APPROVED'
  | 'EMPOWERMENT_STATUS_UPDATED'
  | 'BACKUP_INTEGRITY_FAILED'
  | 'TEST_PING';

export interface NotificationChannelToggles {
  webhookEnabled: boolean;
  smsEnabled: boolean;
  notifyOnEc8aReview: boolean;
  notifyOnEmpowermentOffer: boolean;
  notifyOnBackupIntegrityAlert: boolean;
}

interface StoredNotificationSettings {
  webhookUrl?: string;
  encryptedWebhookSecret?: string | null;
  toggles: NotificationChannelToggles;
  updatedAt: string;
  updatedBy?: string;
}

export interface NotificationDeliveryLogEntry {
  id: string;
  event: NotificationEventType;
  channel: 'WEBHOOK' | 'SMS';
  recipient: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED_UNCONFIGURED' | 'BLOCKED_SSRF';
  httpStatus?: number | null;
  provider?: string;
  summary: string;
  error?: string;
  createdAt: string;
}

const SETTINGS_KEY = 'notification_settings';
const DELIVERY_LOG_KEY = 'notification_delivery_log';
const MAX_LOG_ENTRIES = 100;
const OUTBOUND_TIMEOUT_MS = 6000;

const DEFAULT_TOGGLES: NotificationChannelToggles = {
  webhookEnabled: true,
  smsEnabled: true,
  notifyOnEc8aReview: true,
  notifyOnEmpowermentOffer: true,
  notifyOnBackupIntegrityAlert: true,
};

let cachedSettings: StoredNotificationSettings | null = null;
let cachedDeliveryLog: NotificationDeliveryLogEntry[] | null = null;

function settingsLocalPath(): string {
  return path.join(storageBackend.getRootDir(), 'notification-settings.json');
}

function logLocalPath(): string {
  return path.join(storageBackend.getRootDir(), 'notification-delivery-log.json');
}

function maskSecret(val?: string | null): string {
  if (!val) return '';
  if (val.length <= 6) return '••••••';
  return `${val.slice(0, 3)}••••${val.slice(-3)}`;
}

function maskPhone(phone?: string | null): string {
  const cleaned = String(phone || '').trim();
  if (cleaned.length <= 4) return cleaned || 'none';
  return `${'*'.repeat(Math.max(0, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

function isBlockedIpAddress(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isBlockedIpAddress(lower.slice(7));
    }
  }
  return false;
}

export function validateWebhookUrl(rawUrl: string): { ok: boolean; normalized?: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: true, normalized: '' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Webhook URL is not a valid URL.' };
  }
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && !isProd)) {
    return { ok: false, error: 'Webhook URL must use HTTPS in production.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Webhook URL must not embed credentials.' };
  }
  if (isBlockedIpAddress(parsed.hostname)) {
    return { ok: false, error: 'Webhook URL cannot target private, loopback, or link-local addresses.' };
  }
  return { ok: true, normalized: parsed.toString() };
}

function loadSettingsLocal(): StoredNotificationSettings {
  if (cachedSettings) return cachedSettings;
  try {
    const p = settingsLocalPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as StoredNotificationSettings;
      if (parsed && typeof parsed === 'object') {
        cachedSettings = {
          ...parsed,
          toggles: { ...DEFAULT_TOGGLES, ...(parsed.toggles || {}) },
        };
        return cachedSettings;
      }
    }
  } catch {
    // Fallback to defaults
  }
  cachedSettings = {
    webhookUrl: '',
    encryptedWebhookSecret: null,
    toggles: { ...DEFAULT_TOGGLES },
    updatedAt: new Date().toISOString(),
  };
  return cachedSettings;
}

function loadDeliveryLogLocal(): NotificationDeliveryLogEntry[] {
  if (cachedDeliveryLog) return cachedDeliveryLog;
  try {
    const p = logLocalPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (Array.isArray(parsed)) {
        cachedDeliveryLog = parsed as NotificationDeliveryLogEntry[];
        return cachedDeliveryLog;
      }
    }
  } catch {
    // Ignore unreadable log
  }
  cachedDeliveryLog = [];
  return cachedDeliveryLog;
}

async function persistSettings(next: StoredNotificationSettings): Promise<void> {
  cachedSettings = next;
  try {
    storageBackend.writeLocalAtomic(settingsLocalPath(), JSON.stringify(next, null, 2), 0o600);
  } catch {
    // Read-only runtime
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(SETTINGS_KEY, next).catch(() => undefined);
  }
}

async function appendDeliveryLog(entry: NotificationDeliveryLogEntry): Promise<void> {
  const list = [entry, ...loadDeliveryLogLocal()].slice(0, MAX_LOG_ENTRIES);
  cachedDeliveryLog = list;
  try {
    storageBackend.writeLocalAtomic(logLocalPath(), JSON.stringify(list, null, 2), 0o600);
  } catch {
    // Read-only runtime
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(DELIVERY_LOG_KEY, { entries: list }).catch(() => undefined);
  }
}

function getEffectiveSmsProvider(): 'termii' | 'twilio' | null {
  if ((process.env.TERMII_API_KEY || '').trim()) return 'termii';
  if (
    (process.env.TWILIO_ACCOUNT_SID || '').trim() &&
    (process.env.TWILIO_AUTH_TOKEN || '').trim() &&
    (process.env.TWILIO_FROM_NUMBER || '').trim()
  ) {
    return 'twilio';
  }
  return null;
}

function normalizePhoneForSms(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('234') && digits.length >= 13) return `+${digits}`;
  if (digits.startsWith('0') && digits.length === 11) return `+234${digits.slice(1)}`;
  return digits;
}

function getEffectiveWebhookConfig(): { url: string; secret: string; source: 'env' | 'settings' | 'none' } {
  const stored = loadSettingsLocal();
  const storedUrl = (stored.webhookUrl || '').trim();
  const storedSecret = stored.encryptedWebhookSecret ? decryptAdminSecret(stored.encryptedWebhookSecret) || '' : '';
  if (storedUrl) {
    return { url: storedUrl, secret: storedSecret || (process.env.NOTIFICATION_WEBHOOK_SECRET || '').trim(), source: 'settings' };
  }
  const envUrl = (process.env.NOTIFICATION_WEBHOOK_URL || '').trim();
  if (envUrl) {
    return { url: envUrl, secret: (process.env.NOTIFICATION_WEBHOOK_SECRET || '').trim(), source: 'env' };
  }
  return { url: '', secret: '', source: 'none' };
}

export function getPublicNotificationConfig() {
  const stored = loadSettingsLocal();
  const effectiveWebhook = getEffectiveWebhookConfig();
  const smsProvider = getEffectiveSmsProvider();
  return {
    webhookUrl: stored.webhookUrl || (process.env.NOTIFICATION_WEBHOOK_URL ? '(configured via environment)' : ''),
    webhookConfigured: Boolean(effectiveWebhook.url),
    webhookSource: effectiveWebhook.source,
    hasWebhookSecret: Boolean(effectiveWebhook.secret),
    webhookSecretMasked: effectiveWebhook.secret ? maskSecret(effectiveWebhook.secret) : '',
    smsConfigured: Boolean(smsProvider),
    smsProvider: smsProvider || 'none',
    toggles: { ...DEFAULT_TOGGLES, ...(stored.toggles || {}) },
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy || null,
    recentDeliveries: loadDeliveryLogLocal().slice(0, 30),
  };
}

export async function updateNotificationConfig(params: {
  webhookUrl?: string;
  webhookSecret?: string;
  clearWebhookSecret?: boolean;
  toggles?: Partial<NotificationChannelToggles>;
  updatedBy: string;
}): Promise<{ ok: boolean; error?: string; config?: ReturnType<typeof getPublicNotificationConfig> }> {
  const current = loadSettingsLocal();
  let nextUrl = current.webhookUrl || '';

  if (typeof params.webhookUrl === 'string') {
    const trimmed = params.webhookUrl.trim();
    if (trimmed === '(configured via environment)') {
      nextUrl = current.webhookUrl || '';
    } else {
      const check = validateWebhookUrl(trimmed);
      if (!check.ok) {
        return { ok: false, error: check.error };
      }
      nextUrl = check.normalized || '';
    }
  }

  let nextEncryptedSecret = current.encryptedWebhookSecret || null;
  if (params.clearWebhookSecret) {
    nextEncryptedSecret = null;
  } else if (typeof params.webhookSecret === 'string' && params.webhookSecret.trim().length > 0) {
    nextEncryptedSecret = encryptAdminSecret(params.webhookSecret.trim());
  }

  const nextSettings: StoredNotificationSettings = {
    webhookUrl: nextUrl,
    encryptedWebhookSecret: nextEncryptedSecret,
    toggles: {
      ...DEFAULT_TOGGLES,
      ...(current.toggles || {}),
      ...(params.toggles || {}),
    },
    updatedAt: new Date().toISOString(),
    updatedBy: params.updatedBy,
  };

  await persistSettings(nextSettings);
  return { ok: true, config: getPublicNotificationConfig() };
}

async function sendSignedWebhook(
  event: NotificationEventType,
  payload: Record<string, unknown>,
  summary: string
): Promise<NotificationDeliveryLogEntry> {
  const id = `dlv_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const cfg = getEffectiveWebhookConfig();

  if (!cfg.url) {
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'WEBHOOK',
      recipient: 'none',
      status: 'SKIPPED_UNCONFIGURED',
      summary,
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  }

  const validation = validateWebhookUrl(cfg.url);
  if (!validation.ok || !validation.normalized) {
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'WEBHOOK',
      recipient: cfg.url,
      status: 'BLOCKED_SSRF',
      summary,
      error: validation.error || 'Webhook URL blocked.',
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    deliveryId: id,
    event,
    timestamp,
    portal: 'Danmaje Yabo Election & Constituency Portal',
    data: payload,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'DanmajeYabo-NotificationDispatcher/1.0',
    'X-Danmaje-Event': event,
    'X-Danmaje-Delivery': id,
    'X-Danmaje-Timestamp': timestamp,
  };

  if (cfg.secret) {
    const signature = crypto
      .createHmac('sha256', cfg.secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
    headers['X-Danmaje-Signature'] = `sha256=${signature}`;
  }

  let parsedHost = validation.normalized;
  try {
    parsedHost = new URL(validation.normalized).host;
  } catch {
    // Keep normalized string
  }

  try {
    const res = await fetch(validation.normalized, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    const ok = res.status >= 200 && res.status < 300;
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'WEBHOOK',
      recipient: parsedHost,
      status: ok ? 'SENT' : 'FAILED',
      httpStatus: res.status,
      provider: 'https-webhook',
      summary,
      error: ok ? undefined : `Webhook endpoint returned HTTP ${res.status}.`,
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  } catch (err) {
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'WEBHOOK',
      recipient: parsedHost,
      status: 'FAILED',
      provider: 'https-webhook',
      summary,
      error: err instanceof Error ? err.message : 'Webhook delivery failed.',
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  }
}

async function sendSmsMessage(
  event: NotificationEventType,
  rawPhone: string,
  messageText: string,
  summary: string
): Promise<NotificationDeliveryLogEntry> {
  const id = `sms_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const normalizedPhone = normalizePhoneForSms(rawPhone);
  const provider = getEffectiveSmsProvider();

  if (!provider) {
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'SMS',
      recipient: maskPhone(normalizedPhone),
      status: 'SKIPPED_UNCONFIGURED',
      provider: 'none',
      summary,
      error: 'No SMS provider credentials configured (TERMII_API_KEY or TWILIO_* env vars).',
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  }

  if (!normalizedPhone || normalizedPhone.replace(/[^\d]/g, '').length < 10) {
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'SMS',
      recipient: 'invalid',
      status: 'FAILED',
      provider,
      summary,
      error: 'Recipient phone number is missing or invalid.',
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  }

  try {
    let res: Response;
    if (provider === 'termii') {
      const apiKey = (process.env.TERMII_API_KEY || '').trim();
      const senderId = (process.env.TERMII_SENDER_ID || 'DanmajeYabo').trim().slice(0, 11);
      res = await fetch('https://api.ng.termii.com/api/sms/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: normalizedPhone.replace(/^\+/, ''),
          from: senderId,
          sms: messageText.slice(0, 320),
          type: 'plain',
          channel: 'generic',
          api_key: apiKey,
        }),
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });
    } else {
      const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
      const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
      const from = (process.env.TWILIO_FROM_NUMBER || '').trim();
      const form = new URLSearchParams({
        To: normalizedPhone,
        From: from,
        Body: messageText.slice(0, 320),
      });
      res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      });
    }

    const ok = res.status >= 200 && res.status < 300;
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'SMS',
      recipient: maskPhone(normalizedPhone),
      status: ok ? 'SENT' : 'FAILED',
      httpStatus: res.status,
      provider,
      summary,
      error: ok ? undefined : `${provider} returned HTTP ${res.status}.`,
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  } catch (err) {
    const entry: NotificationDeliveryLogEntry = {
      id,
      event,
      channel: 'SMS',
      recipient: maskPhone(normalizedPhone),
      status: 'FAILED',
      provider,
      summary,
      error: err instanceof Error ? err.message : 'SMS delivery failed.',
      createdAt,
    };
    await appendDeliveryLog(entry);
    return entry;
  }
}

export async function dispatchNotificationEvent(params: {
  event: NotificationEventType;
  summary: string;
  recipientPhone?: string;
  smsMessage?: string;
  payload: Record<string, unknown>;
  forceTest?: boolean;
}): Promise<NotificationDeliveryLogEntry[]> {
  const settings = loadSettingsLocal();
  const toggles = { ...DEFAULT_TOGGLES, ...(settings.toggles || {}) };

  if (!params.forceTest) {
    if (
      (params.event === 'EC8A_APPROVED' ||
        params.event === 'EC8A_REJECTED' ||
        params.event === 'REPORT_VERIFIED' ||
        params.event === 'REPORT_REJECTED') &&
      !toggles.notifyOnEc8aReview
    ) {
      return [];
    }
    if (
      (params.event === 'EMPOWERMENT_OFFER_APPROVED' || params.event === 'EMPOWERMENT_STATUS_UPDATED') &&
      !toggles.notifyOnEmpowermentOffer
    ) {
      return [];
    }
    if (params.event === 'BACKUP_INTEGRITY_FAILED' && !toggles.notifyOnBackupIntegrityAlert) {
      return [];
    }
  }

  const tasks: Promise<NotificationDeliveryLogEntry>[] = [];
  if (params.forceTest || toggles.webhookEnabled) {
    tasks.push(sendSignedWebhook(params.event, params.payload, params.summary));
  }
  if ((params.forceTest || toggles.smsEnabled) && params.recipientPhone && params.smsMessage) {
    tasks.push(sendSmsMessage(params.event, params.recipientPhone, params.smsMessage, params.summary));
  }

  if (tasks.length === 0) return [];
  return Promise.all(tasks);
}
