import crypto from 'crypto';
import QRCode from 'qrcode';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  getTotpEncryptionDiagnostics,
  type TotpEncryptionDiagnostics,
  type TotpKeySource,
} from './auth.ts';
import { isSupabaseDbReady, syncPortalSettingToSupabase } from './supabaseDb.ts';
import { storageBackend } from './storageBackend.ts';
import fs from 'fs';
import path from 'path';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_PORTAL_SETTING_KEY = 'admin_totp_state';

/**
 * Portal-wide flag controlling Google Authenticator (TOTP) 2FA availability.
 * Temporarily set to true so administrators sign in with email and password while TOTP encryption keys are reconfigured.
 */
export const TOTP_2FA_DISABLED_GLOBALLY = true;

export interface StoredAdminTotpRecord {
  enabled: boolean;
  encryptedSecret?: string | null;
  pendingEncryptedSecret?: string | null;
  pendingKeySource?: TotpKeySource | null;
  pendingKeyFingerprint?: string | null;
  pendingCreatedAt?: string | null;
  enabledAt?: string | null;
  lastVerifiedStep?: number | null;
  resetAt?: string | null;
  keySource?: TotpKeySource | null;
  keyFingerprint?: string | null;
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
  const serialized = JSON.stringify(state, null, 2);
  let localSaved = false;
  try {
    storageBackend.writeLocalAtomic(getTotpLocalPath(), serialized, 0o600);
    localSaved = true;
  } catch {
    // Read-only serverless runtime fallback
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(TOTP_PORTAL_SETTING_KEY, state);
  } else if (!localSaved && process.env.VERCEL) {
    throw new Error('Unable to persist TOTP enrollment state: Supabase database is not configured.');
  }
  inMemoryTotpState = state;
}

function cloneTotpState(source: TotpStateMap): TotpStateMap {
  const cloned: TotpStateMap = {};
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === 'object') {
      cloned[k] = { ...v };
    }
  }
  return cloned;
}

export async function refreshTotpStateFromSupabase(): Promise<TotpStateMap> {
  if (!isSupabaseDbReady()) return cloneTotpState(loadTotpState());
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { supabaseRestRequest } = await import('./supabaseClient.ts');
      const res = await supabaseRestRequest(
        `/rest/v1/portal_settings?key=eq.${encodeURIComponent(TOTP_PORTAL_SETTING_KEY)}&select=payload&limit=1`,
        { method: 'GET', useServiceRole: true, timeoutMs: 8000 }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{ payload?: unknown }>;
        if (Array.isArray(rows)) {
          if (rows.length === 0) {
            // Authoritative empty state in Supabase: do not return stale ephemeral /tmp pending keys
            inMemoryTotpState = {};
            return {};
          }
          if (rows[0]?.payload && typeof rows[0].payload === 'object' && !Array.isArray(rows[0].payload)) {
            inMemoryTotpState = cloneTotpState(rows[0].payload as TotpStateMap);
            try {
              storageBackend.writeLocalAtomic(getTotpLocalPath(), JSON.stringify(inMemoryTotpState, null, 2), 0o600);
            } catch {
              // Ignore read-only serverless filesystem
            }
            return cloneTotpState(inMemoryTotpState);
          }
        }
        return cloneTotpState(loadTotpState());
      }
      if (res.status < 500 || attempt === maxAttempts) {
        break;
      }
    } catch {
      if (attempt === maxAttempts) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
  }
  return cloneTotpState(loadTotpState());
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

export function buildOtpAuthUri(secret: string, email: string, issuer = 'Danmajen Yabo Portal'): string {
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

function detectCiphertextVersion(ciphertext: string | null | undefined): 'v2' | 'v1' | 'unknown' | null {
  if (!ciphertext || typeof ciphertext !== 'string') return null;
  if (ciphertext.startsWith('gcm:v2:')) return 'v2';
  if (ciphertext.startsWith('gcm:v1:')) return 'v1';
  return 'unknown';
}

export interface TotpStatusWithDiagnostics {
  enabled: boolean;
  pendingSetup: boolean;
  enforcementDisabled: boolean;
  enabledAt: string | null;
  resetAt: string | null;
  diagnostics: {
    encryption: TotpEncryptionDiagnostics;
    ciphertextVersion: 'v2' | 'v1' | 'unknown' | null;
    secretReadable: boolean | null;
    needsReencrypt: boolean;
    decryptionError: string | null;
    recoveryRecommended: boolean;
    activeKeySource: TotpKeySource | null;
    activeKeyFingerprint: string | null;
    pendingCiphertextVersion: 'v2' | 'v1' | 'unknown' | null;
    pendingReadable: boolean | null;
    pendingKeySource: TotpKeySource | null;
    pendingKeyFingerprint: string | null;
    pendingKeyMatchesPrimary: boolean | null;
    pendingCreatedAt: string | null;
    pendingError: string | null;
  };
}

export function getTotpStatusForUser(userId: string): TotpStatusWithDiagnostics {
  const rec = loadTotpState()[userId];
  const encryption = getTotpEncryptionDiagnostics();

  if (TOTP_2FA_DISABLED_GLOBALLY) {
    return {
      enabled: false,
      pendingSetup: false,
      enforcementDisabled: true,
      enabledAt: null,
      resetAt: rec?.resetAt || null,
      diagnostics: {
        encryption,
        ciphertextVersion: null,
        secretReadable: null,
        needsReencrypt: false,
        decryptionError: null,
        recoveryRecommended: false,
        activeKeySource: null,
        activeKeyFingerprint: null,
        pendingCiphertextVersion: null,
        pendingReadable: null,
        pendingKeySource: null,
        pendingKeyFingerprint: null,
        pendingKeyMatchesPrimary: null,
        pendingCreatedAt: null,
        pendingError: null,
      },
    };
  }

  const enabled = Boolean(rec?.enabled && rec?.encryptedSecret);
  const ciphertextVersion = detectCiphertextVersion(rec?.encryptedSecret);

  let secretReadable: boolean | null = null;
  let needsReencrypt = false;
  let decryptionError: string | null = null;

  if (enabled && rec?.encryptedSecret) {
    const dec = decryptTotpSecret(rec.encryptedSecret);
    if (dec.ok) {
      secretReadable = true;
      needsReencrypt = dec.needsReencrypt;
    } else {
      secretReadable = false;
      decryptionError = dec.error;
    }
  }

  const pendingSetup = Boolean(rec?.pendingEncryptedSecret);
  const pendingCiphertextVersion = detectCiphertextVersion(rec?.pendingEncryptedSecret);
  let pendingReadable: boolean | null = null;
  let pendingError: string | null = null;
  const pendingKeyFingerprint = rec?.pendingKeyFingerprint || null;
  const pendingKeyMatchesPrimary =
    pendingSetup && pendingKeyFingerprint && encryption.fingerprint
      ? pendingKeyFingerprint === encryption.fingerprint
      : null;

  if (pendingSetup && rec?.pendingEncryptedSecret) {
    const pendingDec = decryptTotpSecret(rec.pendingEncryptedSecret);
    if (pendingDec.ok) {
      pendingReadable = true;
    } else {
      pendingReadable = false;
      pendingError =
        pendingDec.reason === 'DECRYPTION_FAILED' || pendingDec.reason === 'CORRUPT_CIPHERTEXT'
          ? 'The incomplete pending authenticator setup cannot be read with the current server encryption key. Start setup again to clear only the pending record and generate a fresh QR code.'
          : pendingDec.error;
    }
  }

  return {
    enabled,
    pendingSetup,
    enforcementDisabled: false,
    enabledAt: rec?.enabledAt || null,
    resetAt: rec?.resetAt || null,
    diagnostics: {
      encryption,
      ciphertextVersion,
      secretReadable,
      needsReencrypt,
      decryptionError,
      recoveryRecommended: enabled && secretReadable === false,
      activeKeySource: enabled ? rec?.keySource || null : null,
      activeKeyFingerprint: enabled ? rec?.keyFingerprint || null : null,
      pendingCiphertextVersion,
      pendingReadable,
      pendingKeySource: rec?.pendingKeySource || null,
      pendingKeyFingerprint,
      pendingKeyMatchesPrimary,
      pendingCreatedAt: rec?.pendingCreatedAt || null,
      pendingError,
    },
  };
}

function clearPendingFieldsFromState(state: TotpStateMap, userId: string, updatedAt: string): boolean {
  const existing = state[userId];
  if (!existing) return false;
  const hadPending = Boolean(
    existing.pendingEncryptedSecret ||
      existing.pendingKeySource ||
      existing.pendingKeyFingerprint ||
      existing.pendingCreatedAt
  );
  if (!hadPending) return false;

  const hasActiveOrReset = Boolean((existing.enabled && existing.encryptedSecret) || existing.resetAt);
  if (hasActiveOrReset) {
    state[userId] = {
      ...existing,
      pendingEncryptedSecret: null,
      pendingKeySource: null,
      pendingKeyFingerprint: null,
      pendingCreatedAt: null,
      updatedAt,
    };
  } else {
    delete state[userId];
  }
  return true;
}

export async function clearPendingTotpSetupForUser(
  userId: string
): Promise<{ cleared: boolean; preservedActiveTotp: boolean }> {
  const state = await refreshTotpStateFromSupabase();
  const existing = state[userId];
  const preservedActiveTotp = Boolean(existing?.enabled && existing?.encryptedSecret);
  const cleared = clearPendingFieldsFromState(state, userId, new Date().toISOString());
  if (cleared) {
    await persistTotpState(state);
  }
  return { cleared, preservedActiveTotp };
}

export async function beginTotpSetupForUser(
  userId: string,
  email: string
): Promise<
  | {
      ok: true;
      manualKey: string;
      otpauthUri: string;
      qrCodeDataUrl: string;
      issuer: string;
      periodSeconds: number;
      keySource: TotpKeySource;
      keyFingerprint: string;
      replacedPendingSetup: boolean;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  if (TOTP_2FA_DISABLED_GLOBALLY) {
    return {
      ok: false,
      status: 403,
      code: 'TOTP_DISABLED',
      error: 'Google Authenticator (TOTP) two-factor authentication is currently disabled on this portal.',
    };
  }
  const state = await refreshTotpStateFromSupabase();
  const existing = state[userId];
  const replacedPendingSetup = Boolean(existing?.pendingEncryptedSecret);

  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret);
  if (!encrypted.ok) {
    return {
      ok: false,
      status: 503,
      code: encrypted.reason,
      error: encrypted.error,
    };
  }

  // Verify encryption round-trip immediately before persisting so unreadable pending keys can never be saved
  const roundTrip = decryptTotpSecret(encrypted.ciphertext);
  if (!roundTrip.ok || roundTrip.plaintext !== secret) {
    return {
      ok: false,
      status: 500,
      code: 'ENCRYPTION_SELF_CHECK_FAILED',
      error: 'Server encryption self-check failed while preparing the pending authenticator key.',
    };
  }

  const issuer = 'Danmajen Yabo Portal';
  const otpauthUri = buildOtpAuthUri(secret, email, issuer);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri, {
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#103C2E',
      light: '#FFFFFF',
    },
  });

  const nowIso = new Date().toISOString();
  state[userId] = {
    enabled: Boolean(existing?.enabled && existing?.encryptedSecret),
    encryptedSecret: existing?.encryptedSecret || null,
    pendingEncryptedSecret: encrypted.ciphertext,
    pendingKeySource: encrypted.keySource,
    pendingKeyFingerprint: encrypted.keyFingerprint,
    pendingCreatedAt: nowIso,
    enabledAt: existing?.enabledAt || null,
    lastVerifiedStep: existing?.lastVerifiedStep ?? null,
    resetAt: existing?.resetAt || null,
    keySource: existing?.keySource || null,
    keyFingerprint: existing?.keyFingerprint || null,
    updatedAt: nowIso,
  };
  await persistTotpState(state);

  return {
    ok: true,
    manualKey: secret,
    otpauthUri,
    qrCodeDataUrl,
    issuer,
    periodSeconds: TOTP_STEP_SECONDS,
    keySource: encrypted.keySource,
    keyFingerprint: encrypted.keyFingerprint,
    replacedPendingSetup,
  };
}

export async function confirmTotpSetupForUser(
  userId: string,
  code: string
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  enabledAt?: string;
  wasReenrollment?: boolean;
  pendingCleared?: boolean;
  keySource?: TotpKeySource;
  keyFingerprint?: string;
}> {
  if (TOTP_2FA_DISABLED_GLOBALLY) {
    return {
      ok: false,
      code: 'TOTP_DISABLED',
      error: 'Google Authenticator (TOTP) two-factor authentication is currently disabled on this portal.',
    };
  }
  const state = await refreshTotpStateFromSupabase();
  const existing = state[userId];
  if (!existing?.pendingEncryptedSecret) {
    return {
      ok: false,
      code: 'NO_PENDING_SETUP',
      error: 'No pending authenticator setup found. Start setup to generate a fresh QR code and manual key.',
    };
  }
  const decrypted = decryptTotpSecret(existing.pendingEncryptedSecret);
  if (!decrypted.ok) {
    // Only clear the incomplete pending record when the ciphertext itself is corrupted or encrypted with a different key.
    // Never delete pending data when the server encryption key env var is simply missing or invalid.
    if (decrypted.reason === 'CORRUPT_CIPHERTEXT' || decrypted.reason === 'DECRYPTION_FAILED') {
      const primaryDiag = getTotpEncryptionDiagnostics();
      const keyMismatch =
        Boolean(existing.pendingKeyFingerprint) &&
        Boolean(primaryDiag.fingerprint) &&
        existing.pendingKeyFingerprint !== primaryDiag.fingerprint;
      clearPendingFieldsFromState(state, userId, new Date().toISOString());
      await persistTotpState(state);
      return {
        ok: false,
        code: 'PENDING_SETUP_CLEARED',
        pendingCleared: true,
        error: keyMismatch
          ? 'The pending authenticator key was saved with a different server encryption key and has been safely cleared (existing 2FA settings were preserved). Restart setup to generate a fresh QR code and manual key.'
          : 'The incomplete pending authenticator key could not be read and has been safely cleared (existing 2FA settings were preserved). Restart setup to generate a fresh QR code and manual key.',
      };
    }
    return { ok: false, code: decrypted.reason, error: decrypted.error };
  }
  const check = verifyTotpCode(decrypted.plaintext, code, { window: 1 });
  if (!check.ok || check.matchedStep == null) {
    return {
      ok: false,
      code: 'INVALID_TOTP_CODE',
      error: 'Invalid 6-digit authenticator code. Check your device clock and try again.',
    };
  }

  // Always persist confirmed enrollment encrypted with the current primary v2 key
  const primaryEncrypted = encryptTotpSecret(decrypted.plaintext);
  if (!primaryEncrypted.ok) {
    return {
      ok: false,
      code: primaryEncrypted.reason,
      error: primaryEncrypted.error,
    };
  }

  const enabledAt = new Date().toISOString();
  const wasReenrollment = Boolean(existing.resetAt || existing.enabled);
  state[userId] = {
    enabled: true,
    encryptedSecret: primaryEncrypted.ciphertext,
    pendingEncryptedSecret: null,
    pendingKeySource: null,
    pendingKeyFingerprint: null,
    pendingCreatedAt: null,
    enabledAt,
    lastVerifiedStep: check.matchedStep,
    resetAt: null,
    keySource: primaryEncrypted.keySource,
    keyFingerprint: primaryEncrypted.keyFingerprint,
    updatedAt: enabledAt,
  };
  await persistTotpState(state);
  return {
    ok: true,
    enabledAt,
    wasReenrollment,
    keySource: primaryEncrypted.keySource,
    keyFingerprint: primaryEncrypted.keyFingerprint,
  };
}

export async function verifyActiveTotpForUser(
  userId: string,
  code: string
): Promise<{ ok: boolean; code?: string; error?: string; reencrypted?: boolean }> {
  if (TOTP_2FA_DISABLED_GLOBALLY) {
    return { ok: true };
  }
  const state = await refreshTotpStateFromSupabase();
  const existing = state[userId];
  if (!existing?.enabled || !existing?.encryptedSecret) {
    return { ok: true };
  }
  const decrypted = decryptTotpSecret(existing.encryptedSecret);
  if (!decrypted.ok) {
    // IMPORTANT: Never delete the existing encrypted secret automatically on failure.
    return { ok: false, code: decrypted.reason, error: decrypted.error };
  }
  const check = verifyTotpCode(decrypted.plaintext, code, {
    window: 1,
    lastVerifiedStep: existing.lastVerifiedStep,
  });
  if (!check.ok || check.matchedStep == null) {
    return {
      ok: false,
      code: 'INVALID_TOTP_CODE',
      error: 'Invalid or already-used 6-digit authenticator code.',
    };
  }

  let nextEncrypted = existing.encryptedSecret;
  let nextKeySource = existing.keySource ?? null;
  let nextKeyFingerprint = existing.keyFingerprint ?? decrypted.keyFingerprint;
  let reencrypted = false;

  if (decrypted.needsReencrypt) {
    const upgraded = encryptTotpSecret(decrypted.plaintext);
    if (upgraded.ok) {
      nextEncrypted = upgraded.ciphertext;
      nextKeySource = upgraded.keySource;
      nextKeyFingerprint = upgraded.keyFingerprint;
      reencrypted = true;
    }
  }

  state[userId] = {
    ...existing,
    encryptedSecret: nextEncrypted,
    keySource: nextKeySource,
    keyFingerprint: nextKeyFingerprint,
    lastVerifiedStep: check.matchedStep,
    updatedAt: new Date().toISOString(),
  };
  await persistTotpState(state);
  return { ok: true, reencrypted };
}

export async function disableTotpForUser(
  userId: string,
  verificationCode?: string
): Promise<{ ok: boolean; code?: string; error?: string }> {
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

/**
 * Invalidates an administrator's old TOTP enrollment ONLY after the caller
 * has been strongly authenticated and authorized (password + session OR
 * password + single-use recovery code). Preserves a resetAt timestamp so
 * re-enrollment issues fresh hashed recovery codes.
 */
export async function resetTotpEnrollmentForAuthorizedAdmin(
  userId: string
): Promise<{ ok: true; resetAt: string; hadPreviousEnrollment: boolean }> {
  const state = { ...(await refreshTotpStateFromSupabase()) };
  const existing = state[userId];
  const hadPreviousEnrollment = Boolean(existing?.enabled || existing?.encryptedSecret || existing?.pendingEncryptedSecret);
  const resetAt = new Date().toISOString();
  state[userId] = {
    enabled: false,
    encryptedSecret: null,
    pendingEncryptedSecret: null,
    pendingKeySource: null,
    pendingKeyFingerprint: null,
    pendingCreatedAt: null,
    enabledAt: null,
    lastVerifiedStep: null,
    resetAt,
    keySource: null,
    keyFingerprint: null,
    updatedAt: resetAt,
  };
  await persistTotpState(state);
  return { ok: true, resetAt, hadPreviousEnrollment };
}

/**
 * Safely disables all active or pending Google Authenticator (TOTP) enrollments
 * in both local storage and Supabase portal_settings without generating or touching
 * any encryption keys or modifying admin accounts/passwords/roles/permissions.
 */
export async function disableAllActiveTotpRecords(): Promise<{
  disabledCount: number;
  disabledUserIds: string[];
  updatedAt: string;
}> {
  const state = { ...(await refreshTotpStateFromSupabase()) };
  const updatedAt = new Date().toISOString();
  const disabledUserIds: string[] = [];

  for (const [uid, rec] of Object.entries(state)) {
    if (rec && (rec.enabled || rec.encryptedSecret || rec.pendingEncryptedSecret)) {
      disabledUserIds.push(uid);
      state[uid] = {
        enabled: false,
        encryptedSecret: null,
        pendingEncryptedSecret: null,
        enabledAt: null,
        lastVerifiedStep: null,
        resetAt: updatedAt,
        keySource: null,
        updatedAt,
      };
    }
  }

  if (disabledUserIds.length > 0) {
    await persistTotpState(state);
  }

  return {
    disabledCount: disabledUserIds.length,
    disabledUserIds,
    updatedAt,
  };
}
