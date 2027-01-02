import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { storageBackend } from './storageBackend.ts';
import { recordPersistenceError } from './supabaseClient.ts';
import {
  deleteAdminUserFromSupabase,
  deleteBlockedIpFromSupabase,
  isSessionRevokedInSupabase,
  isSupabaseDbReady,
  persistRevokedSessionToSupabase,
  syncAdminUserToSupabase,
  syncAuthAuditLogToSupabase,
  syncBlockedIpToSupabase,
  syncPortalSettingToSupabase,
  type HydratedAuthState,
} from './supabaseDb.ts';

export const DEFAULT_ADMIN_EMAIL = 'yakubusanishagari@gmail.com';
export const LEGACY_ADMIN_EMAIL = 'admin@danmayeyabo.gov.ng';

export type AdminRole =
  | 'Chief Administrator'
  | 'Content Manager'
  | 'News Editor'
  | 'Projects Manager'
  | 'Translation Manager'
  | 'Analytics Viewer';

export interface RecoveryCodeRecord {
  id: string;
  salt: string;
  hash: string;
  used: boolean;
  usedAt?: string;
}

export interface StoredAdminUser {
  id: string;
  authUserId?: string | null;
  email: string;
  name: string;
  role: AdminRole;
  status: 'Active' | 'Inactive';
  permissions: string;
  passwordHash: string | null;
  salt: string | null;
  mustChangePassword: boolean;
  failedAttempts: number;
  lockedUntil: number | null;
  recoveryFailedAttempts?: number;
  recoveryLockedUntil?: number | null;
  lastLoginAt: string | null;
  passwordUpdatedAt: string | null;
  createdAt: string;
  rotatedEnvFingerprint?: string | null;
  recoveryCodeHashes: RecoveryCodeRecord[];
}

export interface PublicAdminUser {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  status: 'Active' | 'Inactive';
  permissions: string;
  mustChangePassword: boolean;
  hasPassword: boolean;
  isLocked: boolean;
  lockedUntil: number | null;
  lastLoginAt: string | null;
  passwordUpdatedAt: string | null;
  createdAt: string;
  recoveryCodesRemaining: number;
}

export interface AuthAuditLog {
  id: string;
  timestamp: string;
  email: string;
  role: string;
  action: string;
  status: 'SUCCESS' | 'WARNING' | 'BLOCKED';
  ip: string;
  details: string;
}

export interface AdminSession {
  id: string;
  userId: string;
  email: string;
  role: AdminRole;
  scope: 'PRE_CHANGE_ONLY' | 'FULL_ACCESS';
  rememberMe: boolean;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  idleTimeoutMs: number;
  ip: string;
}

export interface BlockedIpRecord {
  ip: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
}

export interface PublicSessionRecord {
  handle: string;
  userId: string;
  email: string;
  role: AdminRole;
  scope: 'PRE_CHANGE_ONLY' | 'FULL_ACCESS';
  rememberMe: boolean;
  ip: string;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  idleTimeoutMs: number;
  isCurrent: boolean;
}

export interface SecurityPostureCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

interface PersistedAuthState {
  users: StoredAdminUser[];
  auditLogs: AuthAuditLog[];
  bootstrapClaimed: boolean;
  sessionSecret?: string;
  sessions?: AdminSession[];
  revokedSessionIds?: string[];
  blockedIps?: BlockedIpRecord[];
  emergencyLockdown?: boolean;
}

const ENV_SESSION_SECRET = (process.env.SESSION_SECRET || process.env.JWT_SECRET || '').trim();
let activeSessionSecret = ENV_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function getEffectiveSessionSecret(): string {
  const envSec = (process.env.SESSION_SECRET || process.env.JWT_SECRET || '').trim();
  if (envSec) return envSec;
  const supaKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (supaKey) {
    return crypto.createHash('sha256').update(`danmaje-admin-session:${supaKey}`).digest('hex');
  }
  return activeSessionSecret;
}

const ENV_FP_SALT = 'danmaje-yabo-env-fingerprint-v1';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const STANDARD_SESSION_IDLE_MS = 30 * 60 * 1000; // 30 minutes
const STANDARD_SESSION_MAX_MS = 8 * 60 * 60 * 1000; // 8 hours
const REMEMBER_SESSION_IDLE_MS = 24 * 60 * 60 * 1000; // 24 hours
const REMEMBER_SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PRE_CHANGE_SESSION_MAX_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 15;

export const ADMIN_COOKIE_NAME = 'danmaje_admin_ses';

function getAuthStorePath(): string {
  return storageBackend.getStoreFilePath('auth-store.json');
}

// ==================== CRYPTOGRAPHIC HELPERS ====================

export function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

export function verifyPasswordHash(password: string, salt: string | null, expectedHash: string | null): boolean {
  if (!password || !salt || !expectedHash) return false;
  try {
    const computed = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function signSessionId(sessionId: string): string {
  const sig = crypto.createHmac('sha256', getEffectiveSessionSecret()).update(sessionId).digest('hex');
  return `${sessionId}.${sig}`;
}

export function verifySignedToken(token: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const sessionId = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!sessionId || !sig || !/^[a-f0-9]+$/i.test(sessionId) || !/^[a-f0-9]+$/i.test(sig)) {
    return null;
  }
  const expected = crypto.createHmac('sha256', getEffectiveSessionSecret()).update(sessionId).digest('hex');
  try {
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length) return null;
    return crypto.timingSafeEqual(a, b) ? sessionId : null;
  } catch {
    return null;
  }
}

interface StatelessAdminTokenClaims {
  v: 1;
  sid: string;
  uid: string;
  email: string;
  role: AdminRole;
  scope: 'PRE_CHANGE_ONLY' | 'FULL_ACCESS';
  rm: boolean;
  iat: number;
  exp: number;
  idle: number;
}

function signAdminStatelessToken(claims: StatelessAdminTokenClaims): string {
  const encoded = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', getEffectiveSessionSecret()).update(`a1:${encoded}`).digest('base64url');
  return `a1.${encoded}.${sig}`;
}

function verifyAdminStatelessToken(rawToken: string): StatelessAdminTokenClaims | null {
  if (!rawToken || typeof rawToken !== 'string' || !rawToken.startsWith('a1.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', getEffectiveSessionSecret()).update(`a1:${encoded}`).digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expected, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as StatelessAdminTokenClaims;
    if (!parsed || parsed.v !== 1 || !parsed.sid || !parsed.uid || !parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signMediaStreamToken(fileId: string, ttlSeconds = 900): string {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(ttlSeconds, 3600));
  const payload = `${fileId}.${exp}`;
  const sig = crypto
    .createHmac('sha256', getEffectiveSessionSecret())
    .update(`media:${payload}`)
    .digest('hex');
  return `${exp}.${sig}`;
}

export function verifyMediaStreamToken(token: string | undefined | null, fileId: string): boolean {
  if (!token || typeof token !== 'string' || !fileId) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number.parseInt(parts[0], 10);
  const sig = parts[1];
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000) || !/^[a-f0-9]{64}$/i.test(sig)) {
    return false;
  }
  const secretCandidates = Array.from(new Set([getEffectiveSessionSecret(), activeSessionSecret]));
  try {
    const a = Buffer.from(sig, 'hex');
    for (const secret of secretCandidates) {
      const expected = crypto
        .createHmac('sha256', secret)
        .update(`media:${fileId}.${exp}`)
        .digest('hex');
      const b = Buffer.from(expected, 'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function deriveAdminCredCipherKey(secret = getEffectiveSessionSecret()): Buffer {
  return crypto.createHash('sha256').update(`${secret}:agent-cred-v1`).digest();
}

export function encryptAdminSecret(plaintext: string): string {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const key = deriveAdminCredCipherKey(getEffectiveSessionSecret());
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `gcm:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptAdminSecret(ciphertext: string | undefined | null): string {
  if (!ciphertext || typeof ciphertext !== 'string' || !ciphertext.startsWith('gcm:v1:')) return '';
  try {
    const parts = ciphertext.split(':');
    if (parts.length !== 5) return '';
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const data = Buffer.from(parts[4], 'hex');
    if (iv.length !== 12 || tag.length !== 16 || data.length === 0) return '';
    const candidateKeys = [deriveAdminCredCipherKey(getEffectiveSessionSecret())];
    const fallbackKey = deriveAdminCredCipherKey(activeSessionSecret);
    if (!fallbackKey.equals(candidateKeys[0])) {
      candidateKeys.push(fallbackKey);
    }
    for (const key of candidateKeys) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        // Try next candidate key
      }
    }
    return '';
  } catch {
    return '';
  }
}

// ==================== DEDICATED TOTP SECRET ENCRYPTION (NO RANDOM FALLBACK) ====================

export type TotpKeyFormat = 'hex' | 'base64' | 'utf8-sha256';
export type TotpKeySource =
  | 'TOTP_ENCRYPTION_KEY'
  | 'ENCRYPTION_KEY'
  | 'SESSION_SECRET'
  | 'JWT_SECRET'
  | 'TOTP_ENCRYPTION_KEY_PREVIOUS'
  | 'SUPABASE_SERVICE_ROLE_KEY';

export interface TotpEncryptionDiagnostics {
  configured: boolean;
  source: TotpKeySource | null;
  format: TotpKeyFormat | null;
  fingerprint: string | null;
  hasDedicatedKey: boolean;
  hasPreviousKey: boolean;
  hasSessionSecret: boolean;
  error: string | null;
}

export type TotpEncryptResult =
  | { ok: true; ciphertext: string; keySource: TotpKeySource; keyFingerprint: string }
  | { ok: false; reason: 'MISSING_KEY' | 'INVALID_KEY'; error: string };

export type TotpDecryptResult =
  | {
      ok: true;
      plaintext: string;
      keySource: TotpKeySource;
      keyFingerprint: string;
      version: 'v2' | 'v1';
      needsReencrypt: boolean;
    }
  | {
      ok: false;
      reason: 'MISSING_KEY' | 'INVALID_KEY' | 'CORRUPT_CIPHERTEXT' | 'DECRYPTION_FAILED';
      error: string;
    };

export function computeTotpKeyFingerprint(key: Buffer): string {
  return crypto
    .createHash('sha256')
    .update('danmaje-totp-key-fp-v2:')
    .update(key)
    .digest('hex')
    .slice(0, 12);
}

function stripWrappingQuotesAndSpace(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseTotpKeyMaterial(
  rawInput: string
): { ok: true; key: Buffer; format: TotpKeyFormat } | { ok: false; error: string } {
  const cleaned = stripWrappingQuotesAndSpace(rawInput);
  if (!cleaned) {
    return { ok: false, error: 'Encryption key value is empty.' };
  }

  // 1. Exact 32-byte Hex key (64 hex characters)
  if (/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    return { ok: true, key: Buffer.from(cleaned, 'hex'), format: 'hex' };
  }

  // 2. Exact 32-byte Base64 / Base64URL key (e.g. openssl rand -base64 32)
  const compactB64 = cleaned.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=_-]{43,44}$/.test(compactB64)) {
    const normalized = compactB64.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.length % 4 === 0 ? normalized : normalized.padEnd(normalized.length + (4 - (normalized.length % 4)), '=');
    const decoded = Buffer.from(padded, 'base64');
    if (decoded.length === 32) {
      return { ok: true, key: decoded, format: 'base64' };
    }
  }

  // 3. Strong UTF-8 passphrase (>= 32 characters) derived cleanly via SHA-256
  if (Buffer.byteLength(cleaned, 'utf8') >= 32) {
    return {
      ok: true,
      key: crypto.createHash('sha256').update(`danmaje-totp-key-v2:${cleaned}`, 'utf8').digest(),
      format: 'utf8-sha256',
    };
  }

  return {
    ok: false,
    error:
      'TOTP_ENCRYPTION_KEY is invalid or too short. Provide a 64-character hex string, a 32-byte base64 key, or a UTF-8 secret of at least 32 characters (e.g. `openssl rand -hex 32`).',
  };
}

function resolvePrimaryTotpKey():
  | { ok: true; key: Buffer; source: TotpKeySource; format: TotpKeyFormat }
  | { ok: false; reason: 'MISSING_KEY' | 'INVALID_KEY'; error: string } {
  const dedicatedRaw = stripWrappingQuotesAndSpace(process.env.TOTP_ENCRYPTION_KEY);
  const genericEncRaw = stripWrappingQuotesAndSpace(process.env.ENCRYPTION_KEY);

  if (dedicatedRaw) {
    const parsed = parseTotpKeyMaterial(dedicatedRaw);
    if (!parsed.ok) {
      return { ok: false, reason: 'INVALID_KEY', error: parsed.error };
    }
    return { ok: true, key: parsed.key, source: 'TOTP_ENCRYPTION_KEY', format: parsed.format };
  }

  if (genericEncRaw) {
    const parsed = parseTotpKeyMaterial(genericEncRaw);
    if (!parsed.ok) {
      return { ok: false, reason: 'INVALID_KEY', error: parsed.error };
    }
    return { ok: true, key: parsed.key, source: 'ENCRYPTION_KEY', format: parsed.format };
  }

  const sessionRaw = stripWrappingQuotesAndSpace(process.env.SESSION_SECRET);
  if (sessionRaw) {
    if (sessionRaw.length < 16) {
      return {
        ok: false,
        reason: 'INVALID_KEY',
        error: 'SESSION_SECRET is too short for stable TOTP encryption. Set a dedicated TOTP_ENCRYPTION_KEY (32+ bytes).',
      };
    }
    return {
      ok: true,
      key: crypto.createHash('sha256').update(`danmaje-totp-session-v2:${sessionRaw}`, 'utf8').digest(),
      source: 'SESSION_SECRET',
      format: 'utf8-sha256',
    };
  }

  const jwtRaw = stripWrappingQuotesAndSpace(process.env.JWT_SECRET);
  if (jwtRaw) {
    if (jwtRaw.length < 16) {
      return {
        ok: false,
        reason: 'INVALID_KEY',
        error: 'JWT_SECRET is too short for stable TOTP encryption. Set a dedicated TOTP_ENCRYPTION_KEY (32+ bytes).',
      };
    }
    return {
      ok: true,
      key: crypto.createHash('sha256').update(`danmaje-totp-session-v2:${jwtRaw}`, 'utf8').digest(),
      source: 'JWT_SECRET',
      format: 'utf8-sha256',
    };
  }

  return {
    ok: false,
    reason: 'MISSING_KEY',
    error:
      'TOTP encryption key is not configured. Set a persistent server-side TOTP_ENCRYPTION_KEY (or SESSION_SECRET) in your environment variables and redeploy. No random fallback key is generated.',
  };
}

export function getTotpEncryptionDiagnostics(): TotpEncryptionDiagnostics {
  const dedicatedRaw = stripWrappingQuotesAndSpace(process.env.TOTP_ENCRYPTION_KEY);
  const genericEncRaw = stripWrappingQuotesAndSpace(process.env.ENCRYPTION_KEY);
  const prevRaw = stripWrappingQuotesAndSpace(process.env.TOTP_ENCRYPTION_KEY_PREVIOUS);
  const sessionRaw = stripWrappingQuotesAndSpace(process.env.SESSION_SECRET || process.env.JWT_SECRET);

  const primary = resolvePrimaryTotpKey();
  if (!primary.ok) {
    return {
      configured: false,
      source: null,
      format: null,
      fingerprint: null,
      hasDedicatedKey: Boolean(dedicatedRaw || genericEncRaw),
      hasPreviousKey: Boolean(prevRaw),
      hasSessionSecret: Boolean(sessionRaw),
      error: primary.error,
    };
  }

  return {
    configured: true,
    source: primary.source,
    format: primary.format,
    fingerprint: computeTotpKeyFingerprint(primary.key),
    hasDedicatedKey: Boolean(dedicatedRaw || genericEncRaw),
    hasPreviousKey: Boolean(prevRaw),
    hasSessionSecret: Boolean(sessionRaw),
    error: null,
  };
}

function buildTotpDecryptCandidates(
  primary: ReturnType<typeof resolvePrimaryTotpKey>,
  version: 'v2' | 'v1'
): Array<{ key: Buffer; source: TotpKeySource; isPrimary: boolean }> {
  const candidates: Array<{ key: Buffer; source: TotpKeySource; isPrimary: boolean }> = [];
  const pushUnique = (key: Buffer, source: TotpKeySource, isPrimary: boolean) => {
    if (!candidates.some((c) => c.key.equals(key))) {
      candidates.push({ key, source, isPrimary });
    }
  };

  if (primary.ok) {
    if (version === 'v2') {
      pushUnique(primary.key, primary.source, true);
    } else {
      pushUnique(primary.key, primary.source, false);
    }
  }

  // Optional planned key rotation / restoration variable
  const prevRaw = stripWrappingQuotesAndSpace(process.env.TOTP_ENCRYPTION_KEY_PREVIOUS);
  if (prevRaw) {
    const parsedPrev = parseTotpKeyMaterial(prevRaw);
    if (parsedPrev.ok) {
      pushUnique(parsedPrev.key, 'TOTP_ENCRYPTION_KEY_PREVIOUS', false);
    }
    pushUnique(deriveAdminCredCipherKey(prevRaw), 'TOTP_ENCRYPTION_KEY_PREVIOUS', false);
  }

  // Fallback compatibility if a pending/active secret was encrypted with ENCRYPTION_KEY before TOTP_ENCRYPTION_KEY was added
  const genericEncRaw = stripWrappingQuotesAndSpace(process.env.ENCRYPTION_KEY);
  if (genericEncRaw) {
    const parsedGeneric = parseTotpKeyMaterial(genericEncRaw);
    if (parsedGeneric.ok) {
      pushUnique(
        parsedGeneric.key,
        'ENCRYPTION_KEY',
        primary.ok && primary.source === 'ENCRYPTION_KEY' && version === 'v2'
      );
    }
    pushUnique(deriveAdminCredCipherKey(genericEncRaw), 'ENCRYPTION_KEY', false);
  }

  // Legacy v1 compatibility keys (read-only migration from earlier deployments)
  const sessionRaw = stripWrappingQuotesAndSpace(process.env.SESSION_SECRET);
  if (sessionRaw) {
    pushUnique(
      crypto.createHash('sha256').update(`danmaje-totp-session-v2:${sessionRaw}`, 'utf8').digest(),
      'SESSION_SECRET',
      primary.ok && primary.source === 'SESSION_SECRET' && version === 'v2'
    );
    pushUnique(deriveAdminCredCipherKey(sessionRaw), 'SESSION_SECRET', false);
  }

  const jwtRaw = stripWrappingQuotesAndSpace(process.env.JWT_SECRET);
  if (jwtRaw) {
    pushUnique(
      crypto.createHash('sha256').update(`danmaje-totp-session-v2:${jwtRaw}`, 'utf8').digest(),
      'JWT_SECRET',
      primary.ok && primary.source === 'JWT_SECRET' && version === 'v2'
    );
    pushUnique(deriveAdminCredCipherKey(jwtRaw), 'JWT_SECRET', false);
  }

  // Legacy v1 Supabase-derived fallback (ONLY for decrypting older v1 records if a stable key exists)
  const supaKey = stripWrappingQuotesAndSpace(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (supaKey && version === 'v1') {
    const derivedSession = crypto
      .createHash('sha256')
      .update(`danmaje-admin-session:${supaKey}`)
      .digest('hex');
    pushUnique(deriveAdminCredCipherKey(derivedSession), 'SUPABASE_SERVICE_ROLE_KEY', false);
  }

  return candidates;
}

export function encryptTotpSecret(plaintext: string): TotpEncryptResult {
  if (!plaintext) {
    return { ok: false, reason: 'INVALID_KEY', error: 'Cannot encrypt an empty TOTP secret.' };
  }
  const primary = resolvePrimaryTotpKey();
  if (!primary.ok) {
    return primary;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', primary.key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ok: true,
    ciphertext: `gcm:v2:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`,
    keySource: primary.source,
    keyFingerprint: computeTotpKeyFingerprint(primary.key),
  };
}

export function decryptTotpSecret(ciphertext: string | undefined | null): TotpDecryptResult {
  if (!ciphertext || typeof ciphertext !== 'string') {
    return { ok: false, reason: 'CORRUPT_CIPHERTEXT', error: 'Stored authenticator secret is missing or malformed.' };
  }
  const isV2 = ciphertext.startsWith('gcm:v2:');
  const isV1 = ciphertext.startsWith('gcm:v1:');
  if (!isV2 && !isV1) {
    return { ok: false, reason: 'CORRUPT_CIPHERTEXT', error: 'Stored authenticator secret format is unrecognized.' };
  }

  const parts = ciphertext.split(':');
  if (parts.length !== 5) {
    return { ok: false, reason: 'CORRUPT_CIPHERTEXT', error: 'Stored authenticator secret structure is incomplete.' };
  }
  const iv = Buffer.from(parts[2], 'hex');
  const tag = Buffer.from(parts[3], 'hex');
  const data = Buffer.from(parts[4], 'hex');
  if (iv.length !== 12 || tag.length !== 16 || data.length === 0) {
    return { ok: false, reason: 'CORRUPT_CIPHERTEXT', error: 'Stored authenticator secret payload is invalid.' };
  }

  const primary = resolvePrimaryTotpKey();
  const version: 'v2' | 'v1' = isV2 ? 'v2' : 'v1';
  const candidates = buildTotpDecryptCandidates(primary, version);

  if (candidates.length === 0) {
    return {
      ok: false,
      reason: primary.ok ? 'MISSING_KEY' : primary.reason,
      error: primary.ok
        ? 'No encryption key is available to decrypt the stored authenticator secret.'
        : primary.error,
    };
  }

  for (const candidate of candidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', candidate.key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      if (plaintext) {
        return {
          ok: true,
          plaintext,
          keySource: candidate.source,
          keyFingerprint: computeTotpKeyFingerprint(candidate.key),
          version,
          needsReencrypt: !candidate.isPrimary || version !== 'v2',
        };
      }
    } catch {
      // Try next valid stable key candidate
    }
  }

  // If primary key itself was explicitly configured with an invalid format, surface that clearly
  if (!primary.ok && primary.reason === 'INVALID_KEY') {
    return { ok: false, reason: 'INVALID_KEY', error: primary.error };
  }

  return {
    ok: false,
    reason: 'DECRYPTION_FAILED',
    error:
      'Authenticator key could not be decrypted with the current server encryption key. If this enrollment used an earlier key, set TOTP_ENCRYPTION_KEY_PREVIOUS to restore it; otherwise sign in with a single-use recovery code and re-enroll 2FA.',
  };
}

export function signStatelessPayload(payload: object): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getEffectiveSessionSecret())
    .update(`s1:${payloadB64}`)
    .digest('hex');
  return `s1.${payloadB64}.${sig}`;
}

export function verifyStatelessPayload<T = Record<string, unknown>>(token: string): T | null {
  if (!token || typeof token !== 'string' || !token.startsWith('s1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sig] = parts;
  if (!payloadB64 || !sig || !/^[a-f0-9]{64}$/i.test(sig)) return null;
  const secretCandidates = Array.from(new Set([getEffectiveSessionSecret(), activeSessionSecret]));
  try {
    const a = Buffer.from(sig, 'hex');
    for (const secret of secretCandidates) {
      const expected = crypto
        .createHmac('sha256', secret)
        .update(`s1:${payloadB64}`)
        .digest('hex');
      const b = Buffer.from(expected, 'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!decoded || typeof decoded !== 'object') return null;
        return decoded as T;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function getEnvInitialPassword(): string {
  return (process.env.ADMIN_INITIAL_PASSWORD || process.env.ADMIN_PASSCODE || '').trim();
}

export function getEnvFingerprint(secret: string): string {
  return crypto.createHmac('sha256', ENV_FP_SALT).update(secret).digest('hex');
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Password must be a valid string.' };
  }
  if (password.length < 10) {
    return { valid: false, error: 'Password must be at least 10 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Password must not exceed 128 characters.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one number (0-9).' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one special character (!@#$%^&*).' };
  }
  const lower = password.toLowerCase();
  const banned = ['danmajeforever', 'password123', 'password123!', 'admin12345!', 'qwerty1234!'];
  if (banned.includes(lower)) {
    return { valid: false, error: 'Please choose a unique strong password instead of a predictable phrase.' };
  }
  return { valid: true };
}

export function validateEmail(email: string): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed) && trimmed.length <= 120;
}

export function generateRecoveryCodes(count = 6): {
  plaintextCodes: string[];
  hashedRecords: RecoveryCodeRecord[];
} {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const plaintextCodes: string[] = [];
  const hashedRecords: RecoveryCodeRecord[] = [];

  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let part1 = '';
    let part2 = '';
    for (let j = 0; j < 4; j++) {
      part1 += chars[bytes[j] % chars.length];
      part2 += chars[bytes[j + 4] % chars.length];
    }
    const code = `DMJ-${part1}-${part2}`;
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPassword(code, salt);
    plaintextCodes.push(code);
    hashedRecords.push({
      id: `rc-${Date.now()}-${i}`,
      salt,
      hash,
      used: false
    });
  }

  return { plaintextCodes, hashedRecords };
}

export function rolePermissionsSummary(role: AdminRole): string {
  switch (role) {
    case 'Chief Administrator':
      return 'Full Access (All Modules & Security Controls)';
    case 'Content Manager':
      return 'Projects, News, Legislative, Empowerment, Gallery & Enquiries';
    case 'News Editor':
      return 'News & Media Gallery CMS';
    case 'Projects Manager':
      return 'Projects, Empowerment, Applications & Petitions';
    case 'Translation Manager':
      return 'Multilingual Dictionary Management';
    case 'Analytics Viewer':
      return 'Overview & Visitors Analytics (Read-Only)';
    default:
      return 'Standard Administrative Access';
  }
}

// ==================== AUTH STATE STORE & SAFE MIGRATION ====================

function getInitialUsers(): StoredAdminUser[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'usr-1',
      email: DEFAULT_ADMIN_EMAIL,
      name: 'Chief Administrator',
      role: 'Chief Administrator',
      status: 'Active',
      permissions: rolePermissionsSummary('Chief Administrator'),
      passwordHash: null,
      salt: null,
      mustChangePassword: true,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      passwordUpdatedAt: null,
      createdAt: nowIso,
      rotatedEnvFingerprint: null,
      recoveryCodeHashes: []
    },
    {
      id: 'usr-2',
      email: 'media@danmayeyabo.gov.ng',
      name: 'Media & Press Desk',
      role: 'News Editor',
      status: 'Active',
      permissions: rolePermissionsSummary('News Editor'),
      passwordHash: null,
      salt: null,
      mustChangePassword: true,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      passwordUpdatedAt: null,
      createdAt: nowIso,
      recoveryCodeHashes: []
    },
    {
      id: 'usr-3',
      email: 'projects@danmayeyabo.gov.ng',
      name: 'Constituency Projects Desk',
      role: 'Projects Manager',
      status: 'Active',
      permissions: rolePermissionsSummary('Projects Manager'),
      passwordHash: null,
      salt: null,
      mustChangePassword: true,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      passwordUpdatedAt: null,
      createdAt: nowIso,
      recoveryCodeHashes: []
    }
  ];
}

function migrateLegacyUsers(users: StoredAdminUser[]): StoredAdminUser[] {
  // Safely migrate legacy admin@danmayeyabo.gov.ng without creating duplicate Chief Admin accounts
  const hasNewDefault = users.some(u => u.email.toLowerCase() === DEFAULT_ADMIN_EMAIL);
  const migrated: StoredAdminUser[] = [];
  const seenEmails = new Set<string>();

  for (const user of users) {
    let normalizedEmail = user.email.trim().toLowerCase();
    if (normalizedEmail === LEGACY_ADMIN_EMAIL) {
      if (hasNewDefault) {
        continue; // avoid duplicate chief admin
      }
      normalizedEmail = DEFAULT_ADMIN_EMAIL;
    }
    if (seenEmails.has(normalizedEmail)) {
      continue;
    }
    seenEmails.add(normalizedEmail);
    migrated.push({
      ...user,
      email: normalizedEmail,
      recoveryCodeHashes: Array.isArray(user.recoveryCodeHashes) ? user.recoveryCodeHashes : [],
      failedAttempts: typeof user.failedAttempts === 'number' ? user.failedAttempts : 0,
      lockedUntil: user.lockedUntil || null
    });
  }

  if (!migrated.some(u => u.role === 'Chief Administrator')) {
    migrated.unshift(getInitialUsers()[0]);
  }
  return migrated;
}

class AuthEngine {
  private state: PersistedAuthState;
  private sessions = new Map<string, AdminSession>();
  private rateLimits = new Map<string, number[]>();
  private pendingSupabaseSyncs: Promise<void>[] = [];
  private freshSyncHook: (() => Promise<void>) | null = null;
  private lastSupabaseAuthLoadOk: boolean | null = null;
  private lastSupabaseAuthError: string | null = null;

  constructor() {
    this.state = this.loadState();
    storageBackend.registerHydrationListener((changedKeys) => {
      if (!changedKeys || changedKeys.includes('auth-store.json')) {
        this.reloadState();
      }
    });
  }

  public registerFreshSyncHook(hook: () => Promise<void>): void {
    this.freshSyncHook = hook;
  }

  public async ensureFreshFromDatabase(): Promise<void> {
    if (!this.freshSyncHook) return;
    await this.freshSyncHook();
  }

  public setSupabaseAuthLoadResult(ok: boolean, error?: string | null): void {
    this.lastSupabaseAuthLoadOk = ok;
    this.lastSupabaseAuthError = ok ? null : (error || 'Failed to load administrator records from Supabase.');
  }

  public getSupabaseAuthLoadStatus(): { ok: boolean | null; error: string | null } {
    return { ok: this.lastSupabaseAuthLoadOk, error: this.lastSupabaseAuthError };
  }

  public hasAnyPasswordConfigured(): boolean {
    return this.state.users.some((u) => Boolean(u.passwordHash && u.salt));
  }

  public getHealthSummary(): {
    adminUsersCount: number;
    hasAnyPasswordHash: boolean;
    envOverrideActive: boolean;
    lastSupabaseAuthLoadOk: boolean | null;
  } {
    return {
      adminUsersCount: this.state.users.length,
      hasAnyPasswordHash: this.hasAnyPasswordConfigured(),
      envOverrideActive: this.isEnvSecretActiveForPrimary(),
      lastSupabaseAuthLoadOk: this.lastSupabaseAuthLoadOk,
    };
  }

  public isChiefAdminAccount(u: Pick<StoredAdminUser, 'id' | 'role'>): boolean {
    return u.id === 'usr-1' || u.id === 'adm-chief-1' || u.role === 'Chief Administrator';
  }

  private enqueueSupabaseSync(op: Promise<void>, label = 'auth_sync'): void {
    if (!isSupabaseDbReady()) return;
    const guarded = op.catch((err) => {
      const msg = err instanceof Error ? err.message : String(err || 'Unknown Supabase auth sync error');
      recordPersistenceError({
        operation: 'AUTH_SYNC',
        table: label,
        status: (err as { status?: number })?.status ?? 500,
        code: (err as { code?: string | null })?.code ?? null,
        message: msg,
        hint: (err as { hint?: string | null })?.hint ?? null,
        details: (err as { details?: string | null })?.details ?? null,
      });
      console.warn(`[Auth] Non-fatal Supabase sync warning (${label}):`, msg);
      throw err;
    });
    // Prevent UnhandledPromiseRejection while awaiting other async steps before flushSupabaseSyncs()
    guarded.catch(() => undefined);
    this.pendingSupabaseSyncs.push(guarded);
  }

  public async flushSupabaseSyncs(): Promise<{ ok: boolean; errors: string[] }> {
    if (this.pendingSupabaseSyncs.length === 0) return { ok: true, errors: [] };
    const batch = this.pendingSupabaseSyncs.splice(0, this.pendingSupabaseSyncs.length);
    const settled = await Promise.allSettled(batch);
    const errors: string[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'rejected') {
        const msg =
          outcome.reason instanceof Error
            ? outcome.reason.message
            : String(outcome.reason || 'Supabase auth sync failed');
        errors.push(msg);
      }
    }
    return { ok: errors.length === 0, errors };
  }

  public async hydrateFromSupabase(remote: HydratedAuthState): Promise<void> {
    const remoteUsers = Array.isArray(remote.users) ? remote.users : [];
    const byEmail = new Map<string, StoredAdminUser>();

    const failed = new Set(remote.failedTables || []);
    const adminUsersFailed = failed.has('admin_users');
    const blockedIpsFailed = failed.has('blocked_ips');
    const settingsFailed = failed.has('portal_settings');

    if (adminUsersFailed) {
      const detail = (remote.failedDetails || []).find((d) => d.startsWith('admin_users:'));
      this.setSupabaseAuthLoadResult(false, detail || 'Failed to read admin_users from Supabase.');
    } else {
      this.setSupabaseAuthLoadResult(true, null);
    }

    for (const u of remoteUsers) {
      if (!u.permissions) {
        u.permissions = rolePermissionsSummary(u.role);
      }
      const emailKey = u.email.trim().toLowerCase();
      const localMatch = this.state.users.find(
        (lu) => lu.email.trim().toLowerCase() === emailKey || lu.id === u.id
      );
      const mergedRemote: StoredAdminUser =
        !u.passwordHash && localMatch?.passwordHash && localMatch?.salt
          ? {
              ...u,
              passwordHash: localMatch.passwordHash,
              salt: localMatch.salt,
              passwordUpdatedAt: u.passwordUpdatedAt || localMatch.passwordUpdatedAt,
              rotatedEnvFingerprint: u.rotatedEnvFingerprint || localMatch.rotatedEnvFingerprint,
              mustChangePassword: localMatch.mustChangePassword,
              recoveryCodeHashes:
                Array.isArray(u.recoveryCodeHashes) && u.recoveryCodeHashes.length > 0
                  ? u.recoveryCodeHashes
                  : localMatch.recoveryCodeHashes || [],
            }
          : u;
      byEmail.set(emailKey, mergedRemote);
    }

    if (!adminUsersFailed && !isSupabaseDbReady()) {
      if (remoteUsers.length === 0) {
        for (const initUser of getInitialUsers()) {
          const emailKey = initUser.email.trim().toLowerCase();
          const localMatch = this.state.users.find((lu) => lu.email.trim().toLowerCase() === emailKey || lu.id === initUser.id);
          const toAdd = localMatch || initUser;
          byEmail.set(toAdd.email.trim().toLowerCase(), toAdd);
        }
      } else if (!remoteUsers.some((u) => this.isChiefAdminAccount(u))) {
        const localChief = this.state.users.find((lu) => this.isChiefAdminAccount(lu)) || getInitialUsers()[0];
        byEmail.set(localChief.email.trim().toLowerCase(), localChief);
      }
    }

    const mergedUsers = migrateLegacyUsers(Array.from(byEmail.values()));
    mergedUsers.sort((a, b) => (this.isChiefAdminAccount(a) ? -1 : this.isChiefAdminAccount(b) ? 1 : 0));

    const effectiveUsers = adminUsersFailed
      ? this.state.users
      : mergedUsers.length > 0
      ? mergedUsers
      : this.state.users;

    const mergedRevoked = Array.from(
      new Set([
        ...(Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : []),
        ...(Array.isArray(remote.revokedSessionIds) ? remote.revokedSessionIds : []),
      ])
    ).slice(-500);

    this.state = {
      ...this.state,
      users: effectiveUsers,
      auditLogs: !failed.has('auth_audit_logs') && remote.auditLogs.length > 0 ? remote.auditLogs : this.state.auditLogs,
      blockedIps: blockedIpsFailed ? this.state.blockedIps : remote.blockedIps,
      revokedSessionIds: mergedRevoked,
      bootstrapClaimed:
        (!settingsFailed && remote.bootstrapClaimed) ||
        this.state.bootstrapClaimed ||
        effectiveUsers.some((u) => this.isChiefAdminAccount(u) && Boolean(u.passwordHash)),
      emergencyLockdown: settingsFailed ? this.state.emergencyLockdown : remote.emergencyLockdown,
    };
    this.saveState();
  }

  public reloadState(): void {
    this.state = this.loadState();
  }

  private pruneExpiredSessions(now = Date.now()): void {
    for (const [sid, ses] of this.sessions.entries()) {
      if (now > ses.expiresAt || now - ses.lastActivityAt > ses.idleTimeoutMs) {
        this.sessions.delete(sid);
      }
    }
  }

  private loadState(): PersistedAuthState {
    const authStorePath = getAuthStorePath();
    const bundledSeedPath = path.join(process.cwd(), 'data', 'auth-store.json');
    const allowBundledFallback = !isSupabaseDbReady() && !process.env.VERCEL;
    const sourcePath = fs.existsSync(authStorePath)
      ? authStorePath
      : allowBundledFallback && fs.existsSync(bundledSeedPath)
      ? bundledSeedPath
      : null;

    try {
      if (sourcePath) {
        const raw = fs.readFileSync(sourcePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedAuthState>;
        const users = migrateLegacyUsers(
          Array.isArray(parsed.users) && parsed.users.length > 0 ? parsed.users : getInitialUsers()
        );
        if (!ENV_SESSION_SECRET && !process.env.SUPABASE_SERVICE_ROLE_KEY && parsed.sessionSecret && typeof parsed.sessionSecret === 'string') {
          activeSessionSecret = parsed.sessionSecret;
        }
        const now = Date.now();
        const restoredSessions = Array.isArray(parsed.sessions)
          ? parsed.sessions.filter(
              ses => ses && typeof ses.id === 'string' && now <= ses.expiresAt && now - ses.lastActivityAt <= ses.idleTimeoutMs
            )
          : [];
        this.sessions = new Map(restoredSessions.map(ses => [ses.id, ses]));

        const loaded: PersistedAuthState = {
          users,
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs.slice(0, 200) : [],
          bootstrapClaimed: Boolean(parsed.bootstrapClaimed),
          sessionSecret: ENV_SESSION_SECRET ? undefined : activeSessionSecret,
          sessions: restoredSessions,
          revokedSessionIds: Array.isArray(parsed.revokedSessionIds) ? parsed.revokedSessionIds.slice(-300) : [],
          blockedIps: Array.isArray(parsed.blockedIps) ? parsed.blockedIps : [],
          emergencyLockdown: Boolean(parsed.emergencyLockdown)
        };
        if (sourcePath !== authStorePath || (!ENV_SESSION_SECRET && !parsed.sessionSecret)) {
          this.saveState(loaded);
        }
        return loaded;
      }
    } catch (e) {
      console.warn('[Auth] Notice loading auth store, using fresh state');
    }

    const fresh: PersistedAuthState = {
      users: getInitialUsers(),
      auditLogs: [],
      bootstrapClaimed: false,
      sessionSecret: ENV_SESSION_SECRET ? undefined : activeSessionSecret,
      sessions: [],
      revokedSessionIds: [],
      blockedIps: [],
      emergencyLockdown: false
    };
    this.saveState(fresh);
    return fresh;
  }

  private saveState(targetState?: PersistedAuthState): void {
    this.pruneExpiredSessions();
    const s: PersistedAuthState = {
      ...(targetState || this.state),
      sessionSecret: ENV_SESSION_SECRET ? undefined : activeSessionSecret,
      sessions: Array.from(this.sessions.values()).slice(-50),
      revokedSessionIds: (this.state?.revokedSessionIds || targetState?.revokedSessionIds || []).slice(-300),
      blockedIps: this.state?.blockedIps || targetState?.blockedIps || [],
      emergencyLockdown: Boolean(targetState ? targetState.emergencyLockdown : this.state?.emergencyLockdown)
    };
    storageBackend.writeStateFile(getAuthStorePath(), 'auth-store.json', JSON.stringify(s, null, 2));
  }

  public getPrimaryAdmin(): StoredAdminUser {
    let chief =
      this.state.users.find(u => u.id === 'usr-1' || u.id === 'adm-chief-1') ||
      this.state.users.find(u => u.role === 'Chief Administrator');
    if (!chief) {
      chief = getInitialUsers()[0];
      this.state.users.unshift(chief);
      this.saveState();
    }
    return chief;
  }

  public isEnvSecretActiveForPrimary(): boolean {
    const envInitial = getEnvInitialPassword();
    if (!envInitial) return false;
    const chief = this.getPrimaryAdmin();
    const fp = getEnvFingerprint(envInitial);
    // Active whenever configured env secret has not yet been rotated through first-login update
    return chief.rotatedEnvFingerprint !== fp;
  }

  public needsBootstrap(): boolean {
    const envInitial = getEnvInitialPassword();
    if (envInitial) return false;
    const chief = this.getPrimaryAdmin();
    return !this.state.bootstrapClaimed && !chief.passwordHash;
  }

  public getClientIp(req: Request): string {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  public checkRateLimit(
    ip: string,
    bucket: string,
    maxAttempts = RATE_LIMIT_MAX_ATTEMPTS,
    windowMs = RATE_LIMIT_WINDOW_MS
  ): { allowed: boolean; retryAfterSeconds: number } {
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const timestamps = (this.rateLimits.get(key) || []).filter(ts => now - ts < windowMs);

    if (timestamps.length >= maxAttempts) {
      const oldest = timestamps[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      this.rateLimits.set(key, timestamps);
      return { allowed: false, retryAfterSeconds };
    }

    timestamps.push(now);
    this.rateLimits.set(key, timestamps);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  public logEvent(
    email: string,
    role: string,
    action: string,
    status: 'SUCCESS' | 'WARNING' | 'BLOCKED',
    ip: string,
    details: string
  ): void {
    const entry: AuthAuditLog = {
      id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      email,
      role,
      action,
      status,
      ip,
      details
    };
    this.state.auditLogs.unshift(entry);
    if (this.state.auditLogs.length > 250) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 250);
    }
    this.saveState();
    this.enqueueSupabaseSync(
      syncAuthAuditLogToSupabase(entry).catch((err) => {
        console.warn('Supabase auth_audit_logs sync warning:', err instanceof Error ? err.message : err);
      })
    );
  }

  public toPublicUser(u: StoredAdminUser): PublicAdminUser {
    const now = Date.now();
    const isLocked = Boolean(u.lockedUntil && u.lockedUntil > now);
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      status: u.status,
      permissions: u.permissions,
      mustChangePassword: u.mustChangePassword,
      hasPassword: Boolean(u.passwordHash) || (this.isChiefAdminAccount(u) && Boolean(getEnvInitialPassword())),
      isLocked,
      lockedUntil: isLocked ? u.lockedUntil : null,
      lastLoginAt: u.lastLoginAt,
      passwordUpdatedAt: u.passwordUpdatedAt,
      createdAt: u.createdAt,
      recoveryCodesRemaining: (u.recoveryCodeHashes || []).filter(c => !c.used).length
    };
  }

  public getStatus() {
    const chief = this.getPrimaryAdmin();
    const now = Date.now();
    const isLocked = Boolean(chief.lockedUntil && chief.lockedUntil > now);
    const lockoutRemainingSeconds = isLocked && chief.lockedUntil
      ? Math.max(1, Math.ceil((chief.lockedUntil - now) / 1000))
      : 0;

    return {
      defaultAdminEmail: chief.email || DEFAULT_ADMIN_EMAIL,
      needsBootstrap: this.needsBootstrap(),
      firstLoginPending: this.isEnvSecretActiveForPrimary() || chief.mustChangePassword,
      isLocked,
      lockoutRemainingSeconds,
      sessionIdleTimeoutMinutes: Math.round(STANDARD_SESSION_IDLE_MS / 60000),
      rememberSessionDays: Math.round(REMEMBER_SESSION_MAX_MS / (24 * 60 * 60 * 1000)),
      envOverrideActive: this.isEnvSecretActiveForPrimary()
    };
  }

  public bootstrapPrimaryAdmin(
    emailInput: string,
    initialPassword: string,
    ip: string
  ): { ok: boolean; status: number; error?: string; user?: PublicAdminUser } {
    if (!this.needsBootstrap()) {
      this.logEvent(emailInput || DEFAULT_ADMIN_EMAIL, 'Chief Administrator', 'Bootstrap Blocked', 'BLOCKED', ip, 'Attempted bootstrap after initialization.');
      return {
        ok: false,
        status: 409,
        error: 'Administrator account is already initialized. Please sign in with your credentials.'
      };
    }

    const email = (emailInput || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
    if (!validateEmail(email)) {
      return { ok: false, status: 400, error: 'Please provide a valid administrator email address.' };
    }

    const strength = validatePasswordStrength(initialPassword);
    if (!strength.valid) {
      return { ok: false, status: 400, error: strength.error };
    }

    const chief = this.getPrimaryAdmin();
    const salt = crypto.randomBytes(16).toString('hex');
    chief.email = email;
    chief.salt = salt;
    chief.passwordHash = hashPassword(initialPassword, salt);
    chief.mustChangePassword = true; // Force mandatory credential update on first login
    chief.failedAttempts = 0;
    chief.lockedUntil = null;
    chief.passwordUpdatedAt = new Date().toISOString();
    this.state.bootstrapClaimed = true;
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(chief));
    this.enqueueSupabaseSync(
      syncPortalSettingToSupabase(
        'security_state',
        { bootstrapClaimed: true, emergencyLockdown: Boolean(this.state.emergencyLockdown) },
        chief.email
      )
    );

    this.logEvent(chief.email, chief.role, 'Initial Admin Account Provisioned', 'SUCCESS', ip, 'First-run initial password hashed and stored securely.');
    return { ok: true, status: 201, user: this.toPublicUser(chief) };
  }

  public createSession(
    user: StoredAdminUser,
    scope: 'PRE_CHANGE_ONLY' | 'FULL_ACCESS',
    rememberMe: boolean,
    ip: string
  ): { token: string; session: AdminSession } {
    const now = Date.now();
    const id = crypto.randomBytes(32).toString('hex');
    const idleTimeoutMs =
      scope === 'PRE_CHANGE_ONLY'
        ? PRE_CHANGE_SESSION_MAX_MS
        : rememberMe
        ? REMEMBER_SESSION_IDLE_MS
        : STANDARD_SESSION_IDLE_MS;
    const maxLifetimeMs =
      scope === 'PRE_CHANGE_ONLY'
        ? PRE_CHANGE_SESSION_MAX_MS
        : rememberMe
        ? REMEMBER_SESSION_MAX_MS
        : STANDARD_SESSION_MAX_MS;

    const session: AdminSession = {
      id,
      userId: user.id,
      email: user.email,
      role: user.role,
      scope,
      rememberMe,
      createdAt: now,
      lastActivityAt: now,
      expiresAt: now + maxLifetimeMs,
      idleTimeoutMs,
      ip
    };

    this.sessions.set(id, session);
    this.saveState();
    const statelessToken = signAdminStatelessToken({
      v: 1,
      sid: id,
      uid: user.id,
      email: user.email,
      role: user.role,
      scope,
      rm: rememberMe,
      iat: now,
      exp: now + maxLifetimeMs,
      idle: idleTimeoutMs,
    });
    return { token: statelessToken, session };
  }

  public findUserByEmail(emailInput: string): StoredAdminUser | null {
    const email = (emailInput || '').trim().toLowerCase();
    if (!email) return null;
    return this.state.users.find((u) => u.email.trim().toLowerCase() === email) || null;
  }

  public checkUserLoginEligibility(
    user: StoredAdminUser,
    ip: string
  ): { ok: true } | { ok: false; status: number; error: string; lockoutRemainingSeconds?: number } {
    if (user.status !== 'Active') {
      this.logEvent(user.email, user.role, 'Disabled Account Login Blocked', 'BLOCKED', ip, 'Inactive administrator attempted login.');
      return { ok: false, status: 403, error: 'This administrator account has been deactivated. Contact the Chief Administrator.' };
    }

    const now = Date.now();
    if (user.lockedUntil && user.lockedUntil > now) {
      const remainingSeconds = Math.max(1, Math.ceil((user.lockedUntil - now) / 1000));
      this.logEvent(user.email, user.role, 'Locked Account Access Attempt', 'BLOCKED', ip, `Locked for ${remainingSeconds}s more.`);
      return {
        ok: false,
        status: 423,
        error: `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(remainingSeconds / 60)} minute(s).`,
        lockoutRemainingSeconds: remainingSeconds
      };
    } else if (user.lockedUntil && user.lockedUntil <= now) {
      user.lockedUntil = null;
      user.failedAttempts = 0;
    }
    return { ok: true };
  }

  public tryLocalPasswordVerification(
    user: StoredAdminUser,
    passwordInput: string
  ): { matched: boolean; forceMustChange: boolean; envOverriding: boolean } {
    let passwordMatches = false;
    let forceMustChange = user.mustChangePassword;
    const envInitial = getEnvInitialPassword();
    const envOverriding = this.isChiefAdminAccount(user) && this.isEnvSecretActiveForPrimary();

    if (this.isChiefAdminAccount(user) && envInitial) {
      const fp = getEnvFingerprint(envInitial);
      if (user.rotatedEnvFingerprint !== fp) {
        const tempSalt = crypto.randomBytes(16).toString('hex');
        const expectedHash = hashPassword(envInitial, tempSalt);
        passwordMatches = verifyPasswordHash(passwordInput, tempSalt, expectedHash);
        if (passwordMatches) {
          forceMustChange = true;
        }
      }
    }

    if (!passwordMatches && user.passwordHash && user.salt && !envOverriding) {
      passwordMatches = verifyPasswordHash(passwordInput, user.salt, user.passwordHash);
    }

    return { matched: passwordMatches, forceMustChange, envOverriding };
  }

  public recordFailedLoginForUser(
    user: StoredAdminUser,
    ip: string
  ): {
    ok: false;
    status: number;
    error: string;
    lockoutRemainingSeconds?: number;
    attemptsRemaining?: number;
  } {
    const now = Date.now();
    user.failedAttempts = (user.failedAttempts || 0) + 1;
    if (user.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      user.lockedUntil = now + LOCKOUT_DURATION_MS;
      this.saveState();
      this.enqueueSupabaseSync(syncAdminUserToSupabase(user));
      const remainingSeconds = Math.ceil(LOCKOUT_DURATION_MS / 1000);
      this.logEvent(user.email, user.role, 'Account Temporarily Locked', 'BLOCKED', ip, `Locked for 15 minutes after ${MAX_FAILED_ATTEMPTS} failed login attempts.`);
      return {
        ok: false,
        status: 423,
        error: 'Too many failed login attempts. This account is temporarily locked for 15 minutes.',
        lockoutRemainingSeconds: remainingSeconds
      };
    }
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));
    const remaining = MAX_FAILED_ATTEMPTS - user.failedAttempts;
    this.logEvent(user.email, user.role, 'Failed Login Attempt', 'WARNING', ip, `Incorrect password (${remaining} attempts remaining before lockout).`);
    return {
      ok: false,
      status: 401,
      error: `Invalid administrator credentials. ${remaining} attempt(s) remaining before temporary lockout.`,
      attemptsRemaining: remaining
    };
  }

  public issueSessionForVerifiedLogin(
    user: StoredAdminUser,
    rememberMe: boolean,
    ip: string,
    forceMustChange: boolean,
    authMethod: 'local-scrypt' | 'supabase-auth' = 'local-scrypt'
  ): {
    ok: true;
    status: 200;
    token: string;
    session: AdminSession;
    user: PublicAdminUser;
    requiresPasswordChange: boolean;
  } {
    user.failedAttempts = 0;
    user.lockedUntil = null;
    user.lastLoginAt = new Date().toISOString();
    user.mustChangePassword = forceMustChange;
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));

    const scope = forceMustChange ? 'PRE_CHANGE_ONLY' : 'FULL_ACCESS';
    const { token, session } = this.createSession(user, scope, Boolean(rememberMe), ip);
    const viaLabel = authMethod === 'supabase-auth' ? ' via Supabase Auth' : '';

    this.logEvent(
      user.email,
      user.role,
      forceMustChange ? 'First Login Verified (Credential Update Required)' : 'Administrator Login Successful',
      'SUCCESS',
      ip,
      forceMustChange
        ? `Initial password verified${viaLabel}. Redirected to mandatory credential update.`
        : `Authenticated session issued${viaLabel} (${rememberMe ? 'Remember Me 7d' : 'Standard 30m idle'}).`
    );

    return {
      ok: true,
      status: 200,
      token,
      session,
      user: this.toPublicUser(user),
      requiresPasswordChange: forceMustChange
    };
  }

  public authenticateLogin(
    emailInput: string,
    passwordInput: string,
    rememberMe: boolean,
    ip: string
  ): {
    ok: boolean;
    status: number;
    error?: string;
    token?: string;
    session?: AdminSession;
    user?: PublicAdminUser;
    requiresPasswordChange?: boolean;
    lockoutRemainingSeconds?: number;
    attemptsRemaining?: number;
  } {
    const email = (emailInput || '').trim().toLowerCase();
    if (!email || !passwordInput) {
      return { ok: false, status: 400, error: 'Email address and password are required.' };
    }

    if (this.needsBootstrap()) {
      return {
        ok: false,
        status: 412,
        error: 'Administrator account requires initial setup before first login.'
      };
    }

    const user = this.findUserByEmail(email);
    if (!user) {
      this.logEvent(email, 'Unknown', 'Failed Login Attempt', 'WARNING', ip, 'Unrecognized administrator email.');
      return { ok: false, status: 401, error: 'Invalid administrator email or password.' };
    }

    const eligibility = this.checkUserLoginEligibility(user, ip);
    if (!eligibility.ok) {
      return eligibility;
    }

    const check = this.tryLocalPasswordVerification(user, passwordInput);
    if (!check.matched) {
      return this.recordFailedLoginForUser(user, ip);
    }

    return this.issueSessionForVerifiedLogin(user, rememberMe, ip, check.forceMustChange, 'local-scrypt');
  }

  public completeFirstLoginUpdate(
    session: AdminSession,
    newPassword: string,
    confirmPassword: string,
    newEmailInput: string | undefined,
    ip: string
  ): {
    ok: boolean;
    status: number;
    error?: string;
    token?: string;
    newSession?: AdminSession;
    user?: PublicAdminUser;
    recoveryCodes?: string[];
  } {
    const user = this.state.users.find(u => u.id === session.userId);
    if (!user) {
      return { ok: false, status: 404, error: 'Administrator account not found.' };
    }

    if (newPassword !== confirmPassword) {
      return { ok: false, status: 400, error: 'New password and confirmation password do not match.' };
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return { ok: false, status: 400, error: strength.error };
    }

    // Ensure new password differs from initial password
    if (user.passwordHash && user.salt && verifyPasswordHash(newPassword, user.salt, user.passwordHash)) {
      return { ok: false, status: 400, error: 'Your new password must be different from your initial password.' };
    }
    const envInitial = getEnvInitialPassword();
    if (this.isChiefAdminAccount(user) && envInitial && newPassword === envInitial) {
      return { ok: false, status: 400, error: 'Your new password must be different from the initial environment password.' };
    }

    const oldEmail = user.email;
    let targetEmail = user.email;
    if (newEmailInput && newEmailInput.trim()) {
      const cleaned = newEmailInput.trim().toLowerCase();
      if (!validateEmail(cleaned)) {
        return { ok: false, status: 400, error: 'Please enter a valid administrator email address.' };
      }
      const duplicate = this.state.users.some(u => u.id !== user.id && u.email.toLowerCase() === cleaned);
      if (duplicate) {
        return { ok: false, status: 409, error: 'Another administrator account already uses that email address.' };
      }
      targetEmail = cleaned;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    user.email = targetEmail;
    user.salt = salt;
    user.passwordHash = hashPassword(newPassword, salt);
    user.mustChangePassword = false;
    user.failedAttempts = 0;
    user.lockedUntil = null;
    user.passwordUpdatedAt = new Date().toISOString();

    if (this.isChiefAdminAccount(user) && envInitial) {
      user.rotatedEnvFingerprint = getEnvFingerprint(envInitial);
    }

    const { plaintextCodes, hashedRecords } = generateRecoveryCodes(6);
    user.recoveryCodeHashes = hashedRecords;
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));

    // Revoke previous pre-change session and issue full-access session
    this.revokeUserSessions(user.id);
    const { token, session: newSession } = this.createSession(user, 'FULL_ACCESS', session.rememberMe, ip);

    this.logEvent(
      user.email,
      user.role,
      'Mandatory First-Login Credential Update Completed',
      'SUCCESS',
      ip,
      oldEmail !== targetEmail
        ? `Updated password and migrated email from ${oldEmail} to ${targetEmail}.`
        : 'Updated initial password to permanent strong password and generated recovery codes.'
    );

    return {
      ok: true,
      status: 200,
      token,
      newSession,
      user: this.toPublicUser(user),
      recoveryCodes: plaintextCodes
    };
  }

  public changePasswordAuthenticated(
    session: AdminSession,
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
    ip: string
  ): { ok: boolean; status: number; error?: string; token?: string; newSession?: AdminSession } {
    const user = this.state.users.find(u => u.id === session.userId);
    if (!user) return { ok: false, status: 404, error: 'Administrator account not found.' };

    if (!verifyPasswordHash(currentPassword, user.salt, user.passwordHash)) {
      this.logEvent(user.email, user.role, 'Failed Password Rotation', 'WARNING', ip, 'Incorrect current password supplied during password change.');
      return { ok: false, status: 401, error: 'Current password is incorrect.' };
    }

    if (newPassword !== confirmPassword) {
      return { ok: false, status: 400, error: 'New password and confirmation do not match.' };
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return { ok: false, status: 400, error: strength.error };
    }

    if (verifyPasswordHash(newPassword, user.salt, user.passwordHash)) {
      return { ok: false, status: 400, error: 'New password must be different from your current password.' };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    user.salt = salt;
    user.passwordHash = hashPassword(newPassword, salt);
    user.mustChangePassword = false;
    user.passwordUpdatedAt = new Date().toISOString();
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));

    // Rotate active sessions on password change
    this.revokeUserSessions(user.id);
    const { token, session: newSession } = this.createSession(user, 'FULL_ACCESS', session.rememberMe, ip);

    this.logEvent(user.email, user.role, 'Password Changed Successfully', 'SUCCESS', ip, 'Administrator rotated password and invalidated previous sessions.');
    return { ok: true, status: 200, token, newSession };
  }

  public resetPasswordWithRecoveryCode(
    emailInput: string,
    recoveryCodeInput: string,
    newPassword: string,
    confirmPassword: string,
    ip: string
  ): { ok: boolean; status: number; error?: string; lockoutRemainingSeconds?: number } {
    const email = (emailInput || '').trim().toLowerCase();
    const cleanCode = (recoveryCodeInput || '').trim().toUpperCase();

    if (!email || !cleanCode || !newPassword || !confirmPassword) {
      return { ok: false, status: 400, error: 'All recovery fields are required.' };
    }

    const user = this.state.users.find(u => u.email.toLowerCase() === email);
    if (!user || user.status !== 'Active') {
      this.logEvent(email, 'Unknown', 'Failed Recovery Reset', 'WARNING', ip, 'Recovery attempted for invalid or inactive email.');
      return { ok: false, status: 401, error: 'Invalid email or recovery code.' };
    }

    const now = Date.now();
    if (user.recoveryLockedUntil && user.recoveryLockedUntil > now) {
      const remainingSeconds = Math.max(1, Math.ceil((user.recoveryLockedUntil - now) / 1000));
      return {
        ok: false,
        status: 423,
        error: `Recovery temporarily locked due to repeated invalid codes. Try again in ${Math.ceil(remainingSeconds / 60)} minute(s).`,
        lockoutRemainingSeconds: remainingSeconds
      };
    }

    if (newPassword !== confirmPassword) {
      return { ok: false, status: 400, error: 'New password and confirmation do not match.' };
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return { ok: false, status: 400, error: strength.error };
    }

    const matchedRecord = (user.recoveryCodeHashes || []).find(
      rc => !rc.used && verifyPasswordHash(cleanCode, rc.salt, rc.hash)
    );

    if (!matchedRecord) {
      user.recoveryFailedAttempts = (user.recoveryFailedAttempts || 0) + 1;
      if (user.recoveryFailedAttempts >= MAX_FAILED_ATTEMPTS) {
        user.recoveryLockedUntil = now + LOCKOUT_DURATION_MS;
        this.saveState();
        this.logEvent(user.email, user.role, 'Recovery Locked During Password Reset', 'BLOCKED', ip, 'Too many invalid recovery code attempts.');
        return {
          ok: false,
          status: 423,
          error: 'Too many invalid recovery code attempts. Recovery locked for 15 minutes.',
          lockoutRemainingSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000)
        };
      }
      this.saveState();
      this.logEvent(user.email, user.role, 'Invalid Recovery Code Attempt', 'WARNING', ip, 'Incorrect or already-used recovery code.');
      return { ok: false, status: 401, error: 'Invalid or already-used recovery code.' };
    }

    // Consume recovery code and update password (also clears login/recovery lockouts)
    matchedRecord.used = true;
    matchedRecord.usedAt = new Date().toISOString();

    const salt = crypto.randomBytes(16).toString('hex');
    user.salt = salt;
    user.passwordHash = hashPassword(newPassword, salt);
    user.mustChangePassword = false;
    user.failedAttempts = 0;
    user.lockedUntil = null;
    user.recoveryFailedAttempts = 0;
    user.recoveryLockedUntil = null;
    user.passwordUpdatedAt = new Date().toISOString();

    const envInitial = getEnvInitialPassword();
    if (this.isChiefAdminAccount(user) && envInitial) {
      user.rotatedEnvFingerprint = getEnvFingerprint(envInitial);
    }

    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));
    this.revokeUserSessions(user.id);

    this.logEvent(user.email, user.role, 'Password Reset via Recovery Code', 'SUCCESS', ip, 'Single-use recovery code verified and password updated.');
    return { ok: true, status: 200 };
  }

  public verifyAndConsumeRecoveryCodeForUser(
    userId: string,
    recoveryCodeInput: string,
    ip: string,
    purposeLabel: string
  ): { ok: boolean; status: number; error?: string; lockoutRemainingSeconds?: number; remainingCount?: number } {
    const cleanCode = (recoveryCodeInput || '').trim().toUpperCase();
    if (!cleanCode) {
      return { ok: false, status: 400, error: 'A single-use recovery code is required.' };
    }
    const user = this.state.users.find(u => u.id === userId);
    if (!user || user.status !== 'Active') {
      return { ok: false, status: 401, error: 'Administrator account is unavailable.' };
    }
    const now = Date.now();
    if (user.recoveryLockedUntil && user.recoveryLockedUntil > now) {
      const remainingSeconds = Math.max(1, Math.ceil((user.recoveryLockedUntil - now) / 1000));
      return {
        ok: false,
        status: 423,
        error: `Recovery temporarily locked due to repeated invalid codes. Try again in ${Math.ceil(remainingSeconds / 60)} minute(s).`,
        lockoutRemainingSeconds: remainingSeconds,
      };
    }

    const matchedRecord = (user.recoveryCodeHashes || []).find(
      rc => !rc.used && verifyPasswordHash(cleanCode, rc.salt, rc.hash)
    );
    if (!matchedRecord) {
      user.recoveryFailedAttempts = (user.recoveryFailedAttempts || 0) + 1;
      if (user.recoveryFailedAttempts >= MAX_FAILED_ATTEMPTS) {
        user.recoveryLockedUntil = now + LOCKOUT_DURATION_MS;
        this.saveState();
        this.enqueueSupabaseSync(syncAdminUserToSupabase(user));
        this.logEvent(user.email, user.role, `Recovery Locked (${purposeLabel})`, 'BLOCKED', ip, 'Too many invalid recovery code attempts.');
        return {
          ok: false,
          status: 423,
          error: 'Too many invalid recovery code attempts. Recovery locked for 15 minutes.',
          lockoutRemainingSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
        };
      }
      this.saveState();
      this.enqueueSupabaseSync(syncAdminUserToSupabase(user));
      this.logEvent(user.email, user.role, `Invalid Recovery Code (${purposeLabel})`, 'WARNING', ip, 'Incorrect or already-used recovery code.');
      return { ok: false, status: 401, error: 'Invalid or already-used recovery code.' };
    }

    matchedRecord.used = true;
    matchedRecord.usedAt = new Date().toISOString();
    user.recoveryFailedAttempts = 0;
    user.recoveryLockedUntil = null;
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));

    const remainingCount = (user.recoveryCodeHashes || []).filter(c => !c.used).length;
    this.logEvent(
      user.email,
      user.role,
      `Recovery Code Consumed (${purposeLabel})`,
      'SUCCESS',
      ip,
      `Single-use recovery code verified and invalidated (${remainingCount} remaining).`
    );
    return { ok: true, status: 200, remainingCount };
  }

  public verifyPasswordForUser(userId: string, password: string): boolean {
    const user = this.state.users.find(u => u.id === userId);
    if (!user || user.status !== 'Active' || !password) return false;
    return verifyPasswordHash(password, user.salt, user.passwordHash);
  }

  public regenerateRecoveryCodesForUser(userId: string, ip: string, reason = '6 new single-use recovery codes issued.'): string[] | null {
    const user = this.state.users.find(u => u.id === userId);
    if (!user) return null;
    const { plaintextCodes, hashedRecords } = generateRecoveryCodes(6);
    user.recoveryCodeHashes = hashedRecords;
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(user));
    this.logEvent(user.email, user.role, 'Backup Recovery Codes Regenerated', 'SUCCESS', ip, reason);
    return plaintextCodes;
  }

  public regenerateRecoveryCodes(session: AdminSession, ip: string): string[] | null {
    return this.regenerateRecoveryCodesForUser(session.userId, ip);
  }

  public listUsers(): PublicAdminUser[] {
    return this.state.users.map(u => this.toPublicUser(u));
  }

  public createAdminUser(
    actor: AdminSession,
    emailInput: string,
    role: AdminRole,
    initialPassword: string,
    nameInput: string | undefined,
    ip: string
  ): { ok: boolean; status: number; error?: string; user?: PublicAdminUser } {
    const email = (emailInput || '').trim().toLowerCase();
    if (!validateEmail(email)) {
      return { ok: false, status: 400, error: 'Please provide a valid staff email address.' };
    }
    if (this.state.users.some(u => u.email.toLowerCase() === email)) {
      return { ok: false, status: 409, error: 'An administrator account with this email already exists.' };
    }

    const strength = validatePasswordStrength(initialPassword);
    if (!strength.valid) {
      return { ok: false, status: 400, error: `Initial temporary password: ${strength.error}` };
    }

    const validRoles: AdminRole[] = [
      'Chief Administrator',
      'Content Manager',
      'News Editor',
      'Projects Manager',
      'Translation Manager',
      'Analytics Viewer'
    ];
    const safeRole: AdminRole = validRoles.includes(role) ? role : 'News Editor';
    const salt = crypto.randomBytes(16).toString('hex');

    const newUser: StoredAdminUser = {
      id: `usr-${Date.now()}`,
      email,
      name: (nameInput || email.split('@')[0]).trim(),
      role: safeRole,
      status: 'Active',
      permissions: rolePermissionsSummary(safeRole),
      salt,
      passwordHash: hashPassword(initialPassword, salt),
      mustChangePassword: true,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      passwordUpdatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      recoveryCodeHashes: []
    };

    this.state.users.push(newUser);
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(newUser));
    this.logEvent(actor.email, actor.role, 'Created Staff Administrator Account', 'SUCCESS', ip, `Provisioned ${email} as ${safeRole} (first-login password change enforced).`);

    return { ok: true, status: 201, user: this.toPublicUser(newUser) };
  }

  public updateAdminUserStatusOrRole(
    actor: AdminSession,
    targetId: string,
    updates: { status?: 'Active' | 'Inactive'; role?: AdminRole; unlock?: boolean },
    ip: string
  ): { ok: boolean; status: number; error?: string; user?: PublicAdminUser } {
    const target = this.state.users.find(u => u.id === targetId);
    if (!target) return { ok: false, status: 404, error: 'Administrator account not found.' };

    const isPrimary = this.getPrimaryAdmin().id === target.id;
    if (isPrimary && updates.status === 'Inactive') {
      return { ok: false, status: 400, error: 'Cannot deactivate the primary Chief Administrator account.' };
    }
    if (isPrimary && updates.role && updates.role !== 'Chief Administrator') {
      return { ok: false, status: 400, error: 'Cannot downgrade the primary Chief Administrator role.' };
    }

    if (updates.status) {
      target.status = updates.status;
      if (updates.status === 'Inactive') {
        this.revokeUserSessions(target.id);
      }
    }
    if (updates.role) {
      target.role = updates.role;
      target.permissions = rolePermissionsSummary(updates.role);
    }
    if (updates.unlock) {
      target.failedAttempts = 0;
      target.lockedUntil = null;
    }

    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(target));
    this.logEvent(actor.email, actor.role, 'Updated Administrator Access', 'SUCCESS', ip, `Modified ${target.email} (${target.role} / ${target.status}).`);
    return { ok: true, status: 200, user: this.toPublicUser(target) };
  }

  public deleteAdminUser(
    actor: AdminSession,
    targetId: string,
    ip: string
  ): { ok: boolean; status: number; error?: string } {
    const target = this.state.users.find(u => u.id === targetId);
    if (!target) return { ok: false, status: 404, error: 'Administrator account not found.' };
    if (this.getPrimaryAdmin().id === target.id || target.id === actor.userId) {
      return { ok: false, status: 400, error: 'Cannot delete the primary Chief Administrator or your currently active account.' };
    }

    this.revokeUserSessions(target.id);
    this.state.users = this.state.users.filter(u => u.id !== targetId);
    this.saveState();
    this.enqueueSupabaseSync(deleteAdminUserFromSupabase(targetId));
    this.logEvent(actor.email, actor.role, 'Revoked Administrator Account', 'WARNING', ip, `Deleted account ${target.email}.`);
    return { ok: true, status: 200 };
  }

  public getAdminUserForBackup(targetId: string): StoredAdminUser | null {
    const found = this.state.users.find((u) => u.id === targetId);
    return found ? { ...found, recoveryCodeHashes: [...(found.recoveryCodeHashes || [])] } : null;
  }

  public hasAdminUser(id?: string, email?: string): boolean {
    if (id && this.state.users.some((u) => u.id === id)) return true;
    if (email && this.state.users.some((u) => u.email.trim().toLowerCase() === email.trim().toLowerCase())) {
      return true;
    }
    return false;
  }

  public getBlockedIpForBackup(ipAddress: string): BlockedIpRecord | null {
    const norm = this.normalizeIp(ipAddress);
    const found = (this.state.blockedIps || []).find((b) => this.normalizeIp(b.ip) === norm);
    return found ? { ...found } : null;
  }

  public hasBlockedIp(ipAddress: string): boolean {
    const norm = this.normalizeIp(ipAddress);
    return (this.state.blockedIps || []).some((b) => this.normalizeIp(b.ip) === norm);
  }

  public canDeleteAdminUser(
    actor: AdminSession,
    targetId: string
  ): { ok: true; target: StoredAdminUser } | { ok: false; status: number; error: string } {
    const target = this.state.users.find((u) => u.id === targetId);
    if (!target) return { ok: false, status: 404, error: 'Administrator account not found.' };
    if (this.getPrimaryAdmin().id === target.id || target.id === actor.userId) {
      return {
        ok: false,
        status: 400,
        error: 'Cannot delete the primary Chief Administrator or your currently active account.',
      };
    }
    return { ok: true, target };
  }

  public restoreAdminUserFromBackup(user: StoredAdminUser): void {
    const cleanEmail = String(user.email || '').trim().toLowerCase();
    const cloned: StoredAdminUser = {
      ...user,
      email: cleanEmail,
      recoveryCodeHashes: Array.isArray(user.recoveryCodeHashes) ? user.recoveryCodeHashes : [],
    };
    const existingIdx = this.state.users.findIndex((u) => u.id === cloned.id);
    if (existingIdx >= 0) {
      this.state.users[existingIdx] = cloned;
    } else {
      this.state.users.push(cloned);
    }
    this.saveState();
    this.enqueueSupabaseSync(syncAdminUserToSupabase(cloned), 'admin_users');
    this.logEvent(
      'recycle-bin-restore',
      'Chief Administrator',
      'Restored Administrator Account',
      'SUCCESS',
      'system',
      `Restored administrator account ${cloned.email} (${cloned.role}) from Recycle Bin.`
    );
  }

  public restoreBlockedIpFromBackup(record: BlockedIpRecord): void {
    const norm = this.normalizeIp(record.ip);
    const cloned: BlockedIpRecord = {
      ip: norm,
      reason: String(record.reason || 'Restored firewall rule'),
      blockedAt: record.blockedAt || new Date().toISOString(),
      blockedBy: record.blockedBy || 'recycle-bin-restore',
    };
    const list = this.state.blockedIps || [];
    const idx = list.findIndex((b) => this.normalizeIp(b.ip) === norm);
    if (idx >= 0) {
      list[idx] = cloned;
      this.state.blockedIps = [...list];
    } else {
      this.state.blockedIps = [cloned, ...list];
    }
    this.saveState();
    this.enqueueSupabaseSync(syncBlockedIpToSupabase(cloned), 'blocked_ips');
  }

  public async deleteAdminUserAsync(
    actor: AdminSession,
    targetId: string,
    ip: string
  ): Promise<{ ok: boolean; status: number; error?: string }> {
    const target = this.state.users.find(u => u.id === targetId);
    if (!target) return { ok: false, status: 404, error: 'Administrator account not found.' };
    if (this.getPrimaryAdmin().id === target.id || target.id === actor.userId) {
      return { ok: false, status: 400, error: 'Cannot delete the primary Chief Administrator or your currently active account.' };
    }

    if (isSupabaseDbReady()) {
      try {
        await deleteAdminUserFromSupabase(targetId);
      } catch (err: any) {
        const statusCode =
          typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
        return {
          ok: false,
          status: statusCode,
          error: err instanceof Error ? err.message : 'Unable to delete administrator account from PostgreSQL.',
        };
      }
    }

    this.revokeUserSessions(target.id);
    this.state.users = this.state.users.filter(u => u.id !== targetId);
    this.saveState();
    this.logEvent(actor.email, actor.role, 'Revoked Administrator Account', 'WARNING', ip, `Deleted account ${target.email}.`);
    return { ok: true, status: 200 };
  }

  public getAuditLogs(): AuthAuditLog[] {
    return this.state.auditLogs;
  }

  public resolveSessionFromToken(rawToken: string | null): {
    session: AdminSession | null;
    user: StoredAdminUser | null;
    reason?: 'EXPIRED' | 'INVALID';
  } {
    if (!rawToken) return { session: null, user: null, reason: 'INVALID' };

    const now = Date.now();
    const revoked = new Set(Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : []);

    // 1. Stateless signed admin token (a1.<payload>.<hmac>) — preserves exact userId/role/scope across cold starts
    if (rawToken.startsWith('a1.')) {
      const claims = verifyAdminStatelessToken(rawToken);
      if (!claims || revoked.has(claims.sid)) {
        return { session: null, user: null, reason: 'INVALID' };
      }
      if (now > claims.exp) {
        return { session: null, user: null, reason: 'EXPIRED' };
      }

      const user =
        this.state.users.find((u) => u.id === claims.uid) ||
        this.state.users.find((u) => u.email.trim().toLowerCase() === claims.email.trim().toLowerCase()) ||
        null;
      if (!user || user.status !== 'Active') {
        return { session: null, user: null, reason: 'INVALID' };
      }

      let session = this.sessions.get(claims.sid);
      if (!session) {
        session = {
          id: claims.sid,
          userId: user.id,
          email: user.email,
          role: user.role,
          scope: claims.scope,
          rememberMe: claims.rm,
          createdAt: claims.iat || now,
          lastActivityAt: now,
          expiresAt: claims.exp,
          idleTimeoutMs: claims.idle || (claims.rm ? REMEMBER_SESSION_IDLE_MS : STANDARD_SESSION_IDLE_MS),
          ip: 'serverless-rehydrated',
        };
        this.sessions.set(claims.sid, session);
      } else {
        if (now > session.expiresAt || now - session.lastActivityAt > session.idleTimeoutMs) {
          this.sessions.delete(claims.sid);
          this.saveState();
          return { session: null, user: null, reason: 'EXPIRED' };
        }
        session.lastActivityAt = now;
        session.role = user.role;
        session.email = user.email;
      }

      return { session, user };
    }

    // 2. Legacy HMAC sessionId token
    const sessionId = verifySignedToken(rawToken);
    if (!sessionId || revoked.has(sessionId)) return { session: null, user: null, reason: 'INVALID' };

    const session = this.sessions.get(sessionId);
    if (!session) {
      return { session: null, user: null, reason: 'EXPIRED' };
    }

    if (now > session.expiresAt || now - session.lastActivityAt > session.idleTimeoutMs) {
      this.sessions.delete(sessionId);
      this.saveState();
      return { session: null, user: null, reason: 'EXPIRED' };
    }

    const user = this.state.users.find(u => u.id === session.userId);
    if (!user || user.status !== 'Active') {
      this.sessions.delete(sessionId);
      this.saveState();
      return { session: null, user: null, reason: 'INVALID' };
    }

    session.lastActivityAt = now;
    return { session, user };
  }

  public async isSessionRevokedDistributed(sessionId: string): Promise<boolean> {
    if (!sessionId) return true;
    const revokedList = Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : [];
    if (revokedList.includes(sessionId)) return true;
    if (isSupabaseDbReady()) {
      const revokedRemote = await isSessionRevokedInSupabase(sessionId).catch(() => false);
      if (revokedRemote) {
        this.state.revokedSessionIds = [...revokedList.slice(-499), sessionId];
        return true;
      }
    }
    return false;
  }

  public revokeSession(rawToken: string | null, ip?: string): void {
    if (!rawToken) return;
    let sessionId: string | null = null;
    let expiresAtMs = Date.now() + REMEMBER_SESSION_MAX_MS;
    if (rawToken.startsWith('a1.')) {
      const claims = verifyAdminStatelessToken(rawToken);
      sessionId = claims?.sid || null;
      if (claims?.exp) expiresAtMs = claims.exp;
    } else {
      sessionId = verifySignedToken(rawToken);
    }
    if (!sessionId) return;
    const revoked = Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : [];
    if (!revoked.includes(sessionId)) {
      this.state.revokedSessionIds = [...revoked.slice(-499), sessionId];
    }
    const ses = this.sessions.get(sessionId);
    if (ses?.expiresAt) expiresAtMs = ses.expiresAt;
    this.enqueueSupabaseSync(persistRevokedSessionToSupabase(sessionId, 'admin', expiresAtMs), 'revoked_sessions');
    if (ses) {
      this.sessions.delete(sessionId);
      this.logEvent(ses.email, ses.role, 'Administrator Logged Out', 'SUCCESS', ip || ses.ip, 'Session explicitly terminated.');
    } else {
      this.saveState();
    }
  }

  public revokeUserSessions(userId: string): void {
    let changed = false;
    const revoked = Array.isArray(this.state.revokedSessionIds) ? [...this.state.revokedSessionIds] : [];
    for (const [sid, ses] of this.sessions.entries()) {
      if (ses.userId === userId) {
        this.sessions.delete(sid);
        if (!revoked.includes(sid)) {
          revoked.push(sid);
        }
        this.enqueueSupabaseSync(
          persistRevokedSessionToSupabase(sid, 'admin', ses.expiresAt || Date.now() + REMEMBER_SESSION_MAX_MS),
          'revoked_sessions'
        );
        changed = true;
      }
    }
    if (changed) {
      this.state.revokedSessionIds = revoked.slice(-500);
      this.saveState();
    }
  }

  // ==================== LIVE SERVER CYBERSECURITY CONTROLS ====================

  private getSessionHandle(sessionId: string): string {
    return crypto
      .createHmac('sha256', getEffectiveSessionSecret())
      .update(`handle:${sessionId}`)
      .digest('hex')
      .slice(0, 20);
  }

  private normalizeIp(ip: string): string {
    const trimmed = (ip || '').trim();
    if (trimmed.startsWith('::ffff:')) {
      return trimmed.slice(7);
    }
    return trimmed;
  }

  public isLoopbackIp(ip: string): boolean {
    const norm = this.normalizeIp(ip).toLowerCase();
    return norm === '127.0.0.1' || norm === '::1' || norm === 'localhost';
  }

  public isValidIpLiteral(ipInput: string): boolean {
    const norm = this.normalizeIp(ipInput);
    if (!norm || norm.length > 64) return false;
    const ipv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
    const ipv6 = /^[0-9a-fA-F:]+$/;
    return ipv4.test(norm) || (norm.includes(':') && ipv6.test(norm));
  }

  public isIpBlocked(ip: string): boolean {
    const norm = this.normalizeIp(ip);
    if (!norm || this.isLoopbackIp(norm)) return false;
    return (this.state.blockedIps || []).some(b => this.normalizeIp(b.ip) === norm);
  }

  public isEmergencyLockdownActive(): boolean {
    return Boolean(this.state.emergencyLockdown);
  }

  public setEmergencyLockdown(
    actor: AdminSession,
    enabled: boolean,
    actorIp: string
  ): { emergencyLockdown: boolean } {
    this.state.emergencyLockdown = Boolean(enabled);
    this.saveState();
    this.enqueueSupabaseSync(
      syncPortalSettingToSupabase(
        'security_state',
        { bootstrapClaimed: Boolean(this.state.bootstrapClaimed), emergencyLockdown: this.state.emergencyLockdown },
        actor.email
      )
    );
    this.logEvent(
      actor.email,
      actor.role,
      enabled ? 'Emergency Write Lockdown Activated' : 'Emergency Write Lockdown Lifted',
      enabled ? 'WARNING' : 'SUCCESS',
      actorIp,
      enabled
        ? 'Public form submissions (applications, petitions, enquiries) suspended at Express API layer.'
        : 'Public form submission endpoints restored to normal operation.'
    );
    return { emergencyLockdown: this.state.emergencyLockdown };
  }

  public addBlockedIp(
    actor: AdminSession,
    ipInput: string,
    reasonInput: string,
    actorIp: string
  ): { ok: boolean; status: number; error?: string; blockedIps?: BlockedIpRecord[] } {
    const targetIp = this.normalizeIp(ipInput);
    if (!this.isValidIpLiteral(targetIp)) {
      return { ok: false, status: 400, error: 'Please enter a valid IPv4 or IPv6 address (e.g. 203.0.113.45).' };
    }
    if (this.isLoopbackIp(targetIp) || targetIp === this.normalizeIp(actorIp)) {
      return {
        ok: false,
        status: 400,
        error: 'Cannot block loopback addresses or your own active administrator IP address.'
      };
    }

    const list = this.state.blockedIps || [];
    if (list.some(b => this.normalizeIp(b.ip) === targetIp)) {
      return { ok: false, status: 409, error: `IP address ${targetIp} is already in the active firewall blocklist.` };
    }

    const entry: BlockedIpRecord = {
      ip: targetIp,
      reason: (reasonInput || 'Administrative firewall rule').trim().slice(0, 140),
      blockedAt: new Date().toISOString(),
      blockedBy: actor.email
    };
    this.state.blockedIps = [entry, ...list];
    this.saveState();
    this.enqueueSupabaseSync(syncBlockedIpToSupabase(entry));
    this.logEvent(actor.email, actor.role, 'Firewall IP Blocked', 'BLOCKED', actorIp, `Blocked ${targetIp}: ${entry.reason}`);
    return { ok: true, status: 201, blockedIps: this.state.blockedIps };
  }

  public removeBlockedIp(
    actor: AdminSession,
    ipToRemove: string,
    actorIp: string
  ): { ok: boolean; status: number; error?: string; blockedIps?: BlockedIpRecord[] } {
    const norm = this.normalizeIp(ipToRemove);
    const before = (this.state.blockedIps || []).length;
    this.state.blockedIps = (this.state.blockedIps || []).filter(b => this.normalizeIp(b.ip) !== norm);
    if (this.state.blockedIps.length === before) {
      return { ok: false, status: 404, error: 'IP address was not found in the blocklist.' };
    }
    this.saveState();
    this.enqueueSupabaseSync(deleteBlockedIpFromSupabase(norm));
    this.logEvent(actor.email, actor.role, 'Firewall IP Unblocked', 'SUCCESS', actorIp, `Removed ${norm} from active firewall blocklist.`);
    return { ok: true, status: 200, blockedIps: this.state.blockedIps };
  }

  public listActiveSessions(currentSessionId: string): PublicSessionRecord[] {
    this.pruneExpiredSessions();
    return Array.from(this.sessions.values())
      .map(ses => ({
        handle: this.getSessionHandle(ses.id),
        userId: ses.userId,
        email: ses.email,
        role: ses.role,
        scope: ses.scope,
        rememberMe: ses.rememberMe,
        ip: ses.ip,
        createdAt: ses.createdAt,
        lastActivityAt: ses.lastActivityAt,
        expiresAt: ses.expiresAt,
        idleTimeoutMs: ses.idleTimeoutMs,
        isCurrent: ses.id === currentSessionId
      }))
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  }

  public revokeSessionByHandle(
    actor: AdminSession,
    handle: string,
    actorIp: string
  ): { ok: boolean; status: number; error?: string } {
    for (const [sid, ses] of this.sessions.entries()) {
      if (this.getSessionHandle(sid) === handle) {
        if (sid === actor.id) {
          return { ok: false, status: 400, error: 'Use Log Out to close your current active session.' };
        }
        const revoked = Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : [];
        if (!revoked.includes(sid)) {
          this.state.revokedSessionIds = [...revoked.slice(-499), sid];
        }
        this.enqueueSupabaseSync(
          persistRevokedSessionToSupabase(sid, 'admin', ses.expiresAt || Date.now() + REMEMBER_SESSION_MAX_MS),
          'revoked_sessions'
        );
        this.sessions.delete(sid);
        this.saveState();
        this.logEvent(
          actor.email,
          actor.role,
          'Remote Session Revoked',
          'WARNING',
          actorIp,
          `Terminated session for ${ses.email} (${ses.role}) from IP ${ses.ip}.`
        );
        return { ok: true, status: 200 };
      }
    }
    return { ok: false, status: 404, error: 'Target session is already expired or revoked.' };
  }

  public getSecurityOverview(currentSessionId: string, opts: { isHttps: boolean }) {
    const activeSessions = this.listActiveSessions(currentSessionId);
    const chief = this.getPrimaryAdmin();
    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const lockedAccounts = this.state.users.filter(u => u.lockedUntil && u.lockedUntil > now);
    const pendingChangeAccounts = this.state.users.filter(u => u.mustChangePassword && u.status === 'Active');
    const chiefRecoveryRemaining = (chief.recoveryCodeHashes || []).filter(c => !c.used).length;

    const recentLogs = this.state.auditLogs.slice(0, 150);
    const blocked24h = recentLogs.filter(
      l => l.status === 'BLOCKED' && new Date(l.timestamp).getTime() >= oneDayAgo
    ).length;
    const warning24h = recentLogs.filter(
      l => l.status === 'WARNING' && new Date(l.timestamp).getTime() >= oneDayAgo
    ).length;

    const postureChecks: SecurityPostureCheck[] = [
      {
        id: 'https_transport',
        label: 'Encrypted Transport (HTTPS / TLS)',
        passed: opts.isHttps,
        detail: opts.isHttps
          ? 'Request arrived over TLS with Secure HttpOnly cookies enabled.'
          : 'Local HTTP development detected; production deployments enforce TLS & Secure cookies.'
      },
      {
        id: 'scrypt_hashing',
        label: 'Salted Scrypt Password Hashing',
        passed: Boolean(chief.passwordHash && chief.salt),
        detail: 'Administrator passwords verified with per-user 16-byte random salt and timing-safe comparison.'
      },
      {
        id: 'session_secret_env',
        label: 'Session Signing Key Configuration',
        passed: Boolean(ENV_SESSION_SECRET),
        detail: ENV_SESSION_SECRET
          ? 'Signed using dedicated server SESSION_SECRET environment variable.'
          : 'Using persisted server-generated 256-bit HMAC signing key (set SESSION_SECRET in production).'
      },
      {
        id: 'first_login_compliance',
        label: 'Chief Admin Password Hardened',
        passed: !chief.mustChangePassword && !this.isEnvSecretActiveForPrimary(),
        detail: chief.mustChangePassword
          ? 'Initial credential update still pending.'
          : `Updated ${chief.passwordUpdatedAt ? chief.passwordUpdatedAt.slice(0, 10) : 'on record'}.`
      },
      {
        id: 'recovery_codes',
        label: 'Offline Backup Recovery Codes',
        passed: chiefRecoveryRemaining > 0,
        detail:
          chiefRecoveryRemaining > 0
            ? `${chiefRecoveryRemaining} single-use recovery code(s) active for Chief Admin.`
            : 'No unused recovery codes remaining; regenerate from Recovery Vault.'
      },
      {
        id: 'rate_limit_lockout',
        label: 'Brute-Force Lockout & Rate Limiting',
        passed: true,
        detail: 'Enforcing 15 req / 5 min endpoint window and 5-strike 15-minute account lockout.'
      },
      {
        id: 'security_headers',
        label: 'CSP, HSTS & Anti-CSRF Headers',
        passed: true,
        detail: 'Enforcing Content-Security-Policy, HSTS, X-Content-Type-Options, X-Frame-Options: DENY, Cache-Control: no-store, and Origin verification.'
      },
      {
        id: 'signed_qr_and_incident_crypto',
        label: 'Signed QR Badges & Encrypted Incidents',
        passed: true,
        detail: 'Agent ID QR codes support HMAC-SHA256 signatures with expiration checks; sensitive field incident reports use AES-256-GCM encryption at rest.'
      },
      {
        id: 'agent_password_zero_exposure',
        label: 'Zero-Plaintext Agent Credentials',
        passed: true,
        detail: 'Agent passwords are never returned in browser API responses (hashed server-side with salted verification).'
      },
      {
        id: 'no_locked_accounts',
        label: 'Staff Account Lockout Hygiene',
        passed: lockedAccounts.length === 0,
        detail:
          lockedAccounts.length === 0
            ? 'All active staff accounts unlocked and nominal.'
            : `${lockedAccounts.length} administrator account(s) currently locked due to failed logins.`
      }
    ];

    return {
      emergencyLockdown: this.isEmergencyLockdownActive(),
      blockedIps: this.state.blockedIps || [],
      activeSessions,
      auditLogs: recentLogs,
      postureChecks,
      telemetry: {
        activeSessionCount: activeSessions.length,
        blockedIpCount: (this.state.blockedIps || []).length,
        blockedEvents24h: blocked24h,
        warningEvents24h: warning24h,
        lockedAccountsCount: lockedAccounts.length,
        pendingPasswordChangeCount: pendingChangeAccounts.length,
        recoveryCodesRemaining: chiefRecoveryRemaining,
        activeAdminCount: this.state.users.filter(u => u.status === 'Active').length
      }
    };
  }
}

export const authEngine = new AuthEngine();

// ==================== COOKIE & CSRF HELPERS ====================

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export function setSessionCookie(res: Response, req: Request, token: string): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(process.env.VERCEL);

  const attrs = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(REMEMBER_SESSION_MAX_MS / 1000)}`
  ];

  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response, req: Request): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(process.env.VERCEL);

  const attrs = [
    `${ADMIN_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0'
  ];

  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'DanmajeAdminClient') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost.toLowerCase() === host.split(',')[0].trim().toLowerCase();
    } catch {
      return false;
    }
  }
  return false;
}

export interface AuthenticatedRequest extends Request {
  adminSession?: AdminSession;
  adminUser?: StoredAdminUser;
  authSource?: 'bearer' | 'cookie';
  rawAuthToken?: string;
}

export function extractAuthFromRequest(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookieToken = parseCookieHeader(req.headers.cookie, ADMIN_COOKIE_NAME);
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: null };
}

/**
 * Middleware: requires a valid authenticated admin session.
 * By default requires FULL_ACCESS (blocks PRE_CHANGE_ONLY tokens until password is changed).
 */
export function requireAdminAuth(options: { allowPreChange?: boolean; allowedRoles?: AdminRole[] } = {}) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const { token, source } = extractAuthFromRequest(req);
    if (!token || !source) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    // For cookie-authenticated mutations, enforce Origin/Host or custom header CSRF check
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (source === 'cookie' && isMutation && !isSameOriginOrCustomHeader(req)) {
      return res.status(403).json({ error: 'Cross-site request blocked by CSRF protection.' });
    }

    if (process.env.VERCEL && !isSupabaseDbReady()) {
      return res.status(503).json({
        error: 'Authentication database is not configured on this deployment server.',
        code: 'AUTH_DB_UNCONFIGURED'
      });
    }

    await authEngine.ensureFreshFromDatabase().catch(() => undefined);

    const { session, user, reason } = authEngine.resolveSessionFromToken(token);
    if (!session || !user) {
      const loadStatus = authEngine.getSupabaseAuthLoadStatus();
      if (isSupabaseDbReady() && loadStatus.ok === false) {
        return res.status(503).json({
          error: 'Unable to verify admin session with Supabase right now. Please retry.',
          code: 'AUTH_DB_UNAVAILABLE'
        });
      }
      if (source === 'cookie') {
        clearSessionCookie(res, req);
      }
      return res.status(401).json({
        error: reason === 'EXPIRED' ? 'Your admin session has expired. Please sign in again.' : 'Invalid or revoked session.',
        code: reason === 'EXPIRED' ? 'SESSION_EXPIRED' : 'INVALID_SESSION'
      });
    }

    if (await authEngine.isSessionRevokedDistributed(session.id)) {
      if (source === 'cookie') {
        clearSessionCookie(res, req);
      }
      return res.status(401).json({
        error: 'Invalid or revoked session.',
        code: 'INVALID_SESSION'
      });
    }

    if (!options.allowPreChange && session.scope === 'PRE_CHANGE_ONLY') {
      return res.status(403).json({
        error: 'Mandatory credential update required before accessing the dashboard.',
        code: 'PASSWORD_CHANGE_REQUIRED'
      });
    }

    if (options.allowedRoles && !options.allowedRoles.includes(user.role)) {
      return res.status(403).json({
        error: `Access denied. Required role: ${options.allowedRoles.join(' or ')}.`,
        code: 'INSUFFICIENT_ROLE'
      });
    }

    req.adminSession = session;
    req.adminUser = user;
    req.authSource = source;
    req.rawAuthToken = token;
    next();
  };
}
