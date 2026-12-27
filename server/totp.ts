import crypto from 'crypto';
import { decryptAdminSecret, encryptAdminSecret } from './auth.ts';
import { isSupabaseDbReady, syncPortalSettingToSupabase } from './supabaseDb.ts';
import { storageBackend } from './storageBackend.ts';
import fs from 'fs';
import path from 'path';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_PORTAL_SETTING_KEY = 'admin_totp_state';

export interface StoredAdminTotpRecord {
  enabled: boolean;
  encryptedSecret?: string | null;
  pendingEncryptedSecret?: string | null;
  enabledAt?: string | null;
  lastVerifiedStep?: number | null;
  updatedAt: string;
}

type TotpStateMap = Record<string, StoredAdminTotpRecord>;

function getTotpLocalPath(): string {
  return path.join(storageBackend.getRootDir(), 'admin-totp-state.json');
}

let inMemoryTotpState: TotpStateMap | null = null;

function loadTotpState(): TotpStateMap {
  if (inMemoryTotpState) return inMemoryTotpState;
  try {
    const filePath = getTotpLocalPath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        inMemoryTotpState = parsed as TotpStateMap;
        return inMemoryTotpState;
      }
    }
  } catch {
    // Ignore unreadable local state
  }
  inMemoryTotpState = {};
  return inMemoryTotpState;
}

export function hydrateTotpStateFromPayload(payload: unknown): void {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    inMemoryTotpState = payload as TotpStateMap;
  }
}

async function persistTotpState(state: TotpStateMap): Promise<void> {
  inMemoryTotpState = state;
  const serialized = JSON.stringify(state, null, 2);
  try {
    storageBackend.writeLocalAtomic(getTotpLocalPath(), serialized, 0o600);
  } catch {
    // Read-only serverless runtime fallback
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(TOTP_PORTAL_SETTING_KEY, state).catch(() => undefined);
  }
}

export async function refreshTotpStateFromSupabase(): Promise<TotpStateMap> {
  if (!isSupabaseDbReady()) return loadTotpState();
  try {
    const { supabaseRestRequest } = await import('./supabaseClient.ts');
    const res = await supabaseRestRequest(
      `/rest/v1/portal_settings?key=eq.${encodeURIComponent(TOTP_PORTAL_SETTING_KEY)}&select=payload&limit=1`,
      { method: 'GET', useServiceRole: true, timeoutMs: 8000 }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ payload?: unknown }>;
      if (Array.isArray(rows) && rows[0]?.payload && typeof rows[0].payload === 'object') {
        inMemoryTotpState = rows[0].payload as TotpStateMap;
        return inMemoryTotpState;
      }
    }
  } catch {
    // Keep cached state if Supabase refresh times out
  }
  return loadTotpState();
}

export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(secret: string): Buffer {
  const cleaned = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

export function buildOtpAuthUri(secret: string, email: string, issuer = 'Danmaje Yabo Portal'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}

export function computeTotpCodeForStep(secret: string, step: number): string {
  const key = decodeBase32(secret);
  const counter = Buffer.alloc(8);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  counter.writeUInt32BE(high, 0);
  counter.writeUInt32BE(low, 4);

  const digest = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

export function verifyTotpCode(
  secret: string,
  submittedCode: string,
  options?: { window?: number; lastVerifiedStep?: number | null; nowMs?: number }
): { ok: boolean; matchedStep?: number } {
  const normalized = String(submittedCode || '').replace(/\s|-/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return { ok: false };
  }
  const window = options?.window ?? 1;
  const currentStep = Math.floor((options?.nowMs ?? Date.now()) / 1000 / TOTP_STEP_SECONDS);
  const submittedBuf = Buffer.from(normalized, 'utf-8');

  for (let delta = -window; delta <= window; delta++) {
    const candidateStep = currentStep + delta;
    if (options?.lastVerifiedStep != null && candidateStep <= options.lastVerifiedStep) {
      continue;
    }
    const expected = computeTotpCodeForStep(secret, candidateStep);
    const expectedBuf = Buffer.from(expected, 'utf-8');
    if (
      submittedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(submittedBuf, expectedBuf)
    ) {
      return { ok: true, matchedStep: candidateStep };
    }
  }
  return { ok: false };
}

export function getTotpStatusForUser(userId: string): {
  enabled: boolean;
  pendingSetup: boolean;
  enabledAt: string | null;
} {
  const rec = loadTotpState()[userId];
  return {
    enabled: Boolean(rec?.enabled && rec?.encryptedSecret),
    pendingSetup: Boolean(rec?.pendingEncryptedSecret),
    enabledAt: rec?.enabledAt || null,
  };
}

export async function beginTotpSetupForUser(
  userId: string,
  email: string
): Promise<{ manualKey: string; otpauthUri: string; issuer: string; periodSeconds: number }> {
  const state = { ...(await refreshTotpStateFromSupabase()) };
  const secret = generateTotpSecret();
  const encrypted = encryptAdminSecret(secret);
  const existing = state[userId];
  state[userId] = {
    enabled: Boolean(existing?.enabled && existing?.encryptedSecret),
    encryptedSecret: existing?.encryptedSecret || null,
    pendingEncryptedSecret: encrypted,
    enabledAt: existing?.enabledAt || null,
    lastVerifiedStep: existing?.lastVerifiedStep ?? null,
    updatedAt: new Date().toISOString(),
  };
  await persistTotpState(state);
  const issuer = 'Danmaje Yabo Portal';
  return {
    manualKey: secret,
    otpauthUri: buildOtpAuthUri(secret, email, issuer),
    issuer,
    periodSeconds: TOTP_STEP_SECONDS,
  };
}

export async function confirmTotpSetupForUser(
  userId: string,
  code: string
): Promise<{ ok: boolean; error?: string; enabledAt?: string }> {
  const state = { ...(await refreshTotpStateFromSupabase()) };
  const existing = state[userId];
  if (!existing?.pendingEncryptedSecret) {
    return { ok: false, error: 'No pending authenticator setup found. Start setup again.' };
  }
  const secret = decryptAdminSecret(existing.pendingEncryptedSecret);
  if (!secret) {
    return { ok: false, error: 'Unable to read pending authenticator key. Restart setup.' };
  }
  const check = verifyTotpCode(secret, code, { window: 1 });
  if (!check.ok || check.matchedStep == null) {
    return { ok: false, error: 'Invalid 6-digit authenticator code. Check your device clock and try again.' };
  }
  const enabledAt = new Date().toISOString();
  state[userId] = {
    enabled: true,
    encryptedSecret: existing.pendingEncryptedSecret,
    pendingEncryptedSecret: null,
    enabledAt,
    lastVerifiedStep: check.matchedStep,
    updatedAt: enabledAt,
  };
  await persistTotpState(state);
  return { ok: true, enabledAt };
}

export async function verifyActiveTotpForUser(
  userId: string,
  code: string
): Promise<{ ok: boolean; error?: string }> {
  const state = { ...(await refreshTotpStateFromSupabase()) };
  const existing = state[userId];
  if (!existing?.enabled || !existing?.encryptedSecret) {
    return { ok: true };
  }
  const secret = decryptAdminSecret(existing.encryptedSecret);
  if (!secret) {
    return { ok: false, error: 'Authenticator key could not be decrypted. Use a recovery code or contact system admin.' };
  }
  const check = verifyTotpCode(secret, code, {
    window: 1,
    lastVerifiedStep: existing.lastVerifiedStep,
  });
  if (!check.ok || check.matchedStep == null) {
    return { ok: false, error: 'Invalid or already-used 6-digit authenticator code.' };
  }
  state[userId] = {
    ...existing,
    lastVerifiedStep: check.matchedStep,
    updatedAt: new Date().toISOString(),
  };
  await persistTotpState(state);
  return { ok: true };
}

export async function disableTotpForUser(
  userId: string,
  verificationCode?: string
): Promise<{ ok: boolean; error?: string }> {
  const state = { ...(await refreshTotpStateFromSupabase()) };
  const existing = state[userId];
  if (!existing?.enabled) {
    delete state[userId];
    await persistTotpState(state);
    return { ok: true };
  }
  if (verificationCode) {
    const check = await verifyActiveTotpForUser(userId, verificationCode);
    if (!check.ok) return check;
  }
  delete state[userId];
  await persistTotpState(state);
  return { ok: true };
}
