import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  type TotpKeySource,
} from './auth.ts';
import {
  encodeBase32,
  verifyTotpCode,
} from './totp.ts';
import { isSupabaseDbReady, syncPortalSettingToSupabase } from './supabaseDb.ts';
import { storageBackend } from './storageBackend.ts';

/**
 * Per-agent TOTP Two-Factor Authentication (RFC 6238) backed by Google Authenticator / Authy.
 * Persisted in portal_settings ('agent_totp_state') with zero schema migrations required.
 */

const AGENT_TOTP_SETTING_KEY = 'agent_totp_state';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const EPHEMERAL_CHALLENGE_SECRET = crypto.randomBytes(32).toString('hex');

export interface StoredAgentTotpRecord {
  enabled: boolean;
  encryptedSecret?: string | null;
  pendingEncryptedSecret?: string | null;
  pendingCreatedAt?: string | null;
  keySource?: TotpKeySource | null;
  keyFingerprint?: string | null;
  enabledAt?: string | null;
  lastVerifiedStep?: number | null;
  updatedAt: string;
}

type AgentTotpStateMap = Record<string, StoredAgentTotpRecord>;

let inMemoryAgentTotp: AgentTotpStateMap | null = null;

function getLocalPath(): string {
  return path.join(storageBackend.getRootDir(), 'agent-totp-state.json');
}

function getChallengeKey(): Buffer {
  const envRaw =
    (process.env.SESSION_SECRET || '').trim() ||
    (process.env.JWT_SECRET || '').trim() ||
    (process.env.TOTP_ENCRYPTION_KEY || '').trim();
  if (envRaw) {
    return crypto.createHash('sha256').update(`danmaje-agent-totp-challenge:${envRaw}`, 'utf8').digest();
  }
  const supaKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (supaKey) {
    return crypto.createHash('sha256').update(`danmaje-agent-totp-challenge-supa:${supaKey}`, 'utf8').digest();
  }
  return crypto
    .createHash('sha256')
    .update(`danmaje-agent-totp-challenge:${EPHEMERAL_CHALLENGE_SECRET}`, 'utf8')
    .digest();
}

function loadState(): AgentTotpStateMap {
  if (inMemoryAgentTotp) return inMemoryAgentTotp;
  try {
    const filePath = getLocalPath();
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        inMemoryAgentTotp = parsed as AgentTotpStateMap;
        return inMemoryAgentTotp;
      }
    }
  } catch {
    // ignore unreadable local cache
  }
  inMemoryAgentTotp = {};
  return inMemoryAgentTotp;
}

async function persistState(state: AgentTotpStateMap): Promise<void> {
  try {
    storageBackend.writeLocalAtomic(getLocalPath(), JSON.stringify(state, null, 2), 0o600);
  } catch {
    // read-only serverless runtime fallback
  }
  if (isSupabaseDbReady()) {
    await syncPortalSettingToSupabase(AGENT_TOTP_SETTING_KEY, state).catch(() => undefined);
  }
  inMemoryAgentTotp = state;
}

export async function refreshAgentTotpStateFromSupabase(): Promise<AgentTotpStateMap> {
  if (!isSupabaseDbReady()) return { ...loadState() };
  try {
    const { supabaseRestRequest } = await import('./supabaseClient.ts');
    const res = await supabaseRestRequest(
      `/rest/v1/portal_settings?key=eq.${encodeURIComponent(AGENT_TOTP_SETTING_KEY)}&select=payload&limit=1`,
      { method: 'GET', useServiceRole: true, timeoutMs: 8000 }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ payload?: unknown }>;
      if (Array.isArray(rows) && rows.length > 0 && rows[0]?.payload && typeof rows[0].payload === 'object') {
        inMemoryAgentTotp = { ...(rows[0].payload as AgentTotpStateMap) };
        try {
          storageBackend.writeLocalAtomic(getLocalPath(), JSON.stringify(inMemoryAgentTotp, null, 2), 0o600);
        } catch {
          // ignore read-only fs
        }
        return { ...inMemoryAgentTotp };
      }
    }
  } catch {
    // fallback to local cache
  }
  return { ...loadState() };
}

export function getAgentTotpStatusSync(agentId: string): {
  enabled: boolean;
  pendingSetup: boolean;
  enabledAt: string | null;
} {
  const rec = loadState()[agentId];
  return {
    enabled: Boolean(rec?.enabled && rec?.encryptedSecret),
    pendingSetup: Boolean(rec?.pendingEncryptedSecret && !rec?.enabled),
    enabledAt: rec?.enabledAt || null,
  };
}

export async function getAgentTotpStatus(agentId: string): Promise<{
  enabled: boolean;
  pendingSetup: boolean;
  enabledAt: string | null;
}> {
  const state = await refreshAgentTotpStateFromSupabase();
  const rec = state[agentId];
  return {
    enabled: Boolean(rec?.enabled && rec?.encryptedSecret),
    pendingSetup: Boolean(rec?.pendingEncryptedSecret && !rec?.enabled),
    enabledAt: rec?.enabledAt || null,
  };
}

export function countAgentsWithTotpEnabled(): number {
  const state = loadState();
  return Object.values(state).filter((r) => Boolean(r?.enabled && r?.encryptedSecret)).length;
}

export async function startAgentTotpSetup(params: {
  agentId: string;
  label: string;
}): Promise<{
  manualKey: string;
  qrCodeDataUrl: string;
  otpauthUrl: string;
  issuer: string;
  accountLabel: string;
}> {
  const secretBytes = crypto.randomBytes(20);
  const manualKey = encodeBase32(secretBytes);
  const issuer = 'Danmaje Yabo Field Portal';
  const accountLabel = params.label.trim() || params.agentId;
  const otpauthUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountLabel)}?secret=${manualKey}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

  const encrypted = encryptTotpSecret(manualKey);
  if (!encrypted.ok) {
    throw new Error(encrypted.error || 'Unable to encrypt two-factor secret.');
  }
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#103C2E', light: '#FFFFFF' },
  });

  const state = await refreshAgentTotpStateFromSupabase();
  const prev = state[params.agentId];
  state[params.agentId] = {
    enabled: Boolean(prev?.enabled && prev?.encryptedSecret),
    encryptedSecret: prev?.encryptedSecret || null,
    pendingEncryptedSecret: encrypted.ciphertext,
    pendingCreatedAt: new Date().toISOString(),
    keySource: encrypted.keySource,
    keyFingerprint: encrypted.keyFingerprint,
    enabledAt: prev?.enabledAt || null,
    lastVerifiedStep: prev?.lastVerifiedStep ?? null,
    updatedAt: new Date().toISOString(),
  };
  await persistState(state);

  return { manualKey, qrCodeDataUrl, otpauthUrl, issuer, accountLabel };
}

export async function confirmAgentTotpSetup(params: {
  agentId: string;
  code: string;
}): Promise<{ ok: boolean; error?: string; enabledAt?: string }> {
  const cleanCode = String(params.code || '').replace(/\D/g, '');
  if (cleanCode.length !== 6) {
    return { ok: false, error: 'Enter the 6-digit code from your authenticator app.' };
  }

  const state = await refreshAgentTotpStateFromSupabase();
  const rec = state[params.agentId];
  if (!rec?.pendingEncryptedSecret) {
    return { ok: false, error: 'No pending authenticator setup found. Start setup again.' };
  }

  const decrypted = decryptTotpSecret(rec.pendingEncryptedSecret);
  if (!decrypted.ok) {
    return { ok: false, error: decrypted.error || 'Unable to decrypt pending authenticator key.' };
  }

  const check = verifyTotpCode(decrypted.plaintext, cleanCode, { lastVerifiedStep: null });
  if (!check.ok) {
    return { ok: false, error: 'Invalid 6-digit verification code. Check your device time and try again.' };
  }

  const nowIso = new Date().toISOString();
  state[params.agentId] = {
    enabled: true,
    encryptedSecret: rec.pendingEncryptedSecret,
    pendingEncryptedSecret: null,
    pendingCreatedAt: null,
    keySource: rec.keySource || null,
    keyFingerprint: rec.keyFingerprint || null,
    enabledAt: nowIso,
    lastVerifiedStep: check.matchedStep ?? null,
    updatedAt: nowIso,
  };
  await persistState(state);
  return { ok: true, enabledAt: nowIso };
}

export async function verifyAgentLoginTotp(params: {
  agentId: string;
  code: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanCode = String(params.code || '').replace(/\D/g, '');
  if (cleanCode.length !== 6) {
    return { ok: false, error: 'Enter the 6-digit verification code from your authenticator app.' };
  }

  const state = await refreshAgentTotpStateFromSupabase();
  const rec = state[params.agentId];
  if (!rec?.enabled || !rec?.encryptedSecret) {
    return { ok: true };
  }

  const decrypted = decryptTotpSecret(rec.encryptedSecret);
  if (!decrypted.ok) {
    return { ok: false, error: decrypted.error || 'Unable to read stored 2FA key.' };
  }

  const check = verifyTotpCode(decrypted.plaintext, cleanCode, { lastVerifiedStep: rec.lastVerifiedStep ?? null });
  if (!check.ok) {
    return { ok: false, error: 'Invalid or already-used 6-digit authenticator code.' };
  }

  rec.lastVerifiedStep = check.matchedStep ?? rec.lastVerifiedStep;
  rec.updatedAt = new Date().toISOString();
  state[params.agentId] = rec;
  await persistState(state);
  return { ok: true };
}

export async function disableAgentTotp(params: {
  agentId: string;
  code: string;
}): Promise<{ ok: boolean; error?: string }> {
  const state = await refreshAgentTotpStateFromSupabase();
  const rec = state[params.agentId];
  if (!rec?.enabled || !rec?.encryptedSecret) {
    return { ok: false, error: 'Two-factor authentication is not currently enabled on this account.' };
  }

  const verification = await verifyAgentLoginTotp({ agentId: params.agentId, code: params.code });
  if (!verification.ok) {
    return verification;
  }

  const refreshed = await refreshAgentTotpStateFromSupabase();
  refreshed[params.agentId] = {
    enabled: false,
    encryptedSecret: null,
    pendingEncryptedSecret: null,
    pendingCreatedAt: null,
    enabledAt: null,
    lastVerifiedStep: null,
    updatedAt: new Date().toISOString(),
  };
  await persistState(refreshed);
  return { ok: true };
}

export function createAgentTotpChallengeToken(agentId: string): string {
  const exp = Date.now() + CHALLENGE_TTL_MS;
  const nonce = crypto.randomBytes(12).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ agentId, exp, nonce }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getChallengeKey())
    .update(payload, 'utf8')
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAgentTotpChallengeToken(token: string): { ok: true; agentId: string } | { ok: false; error: string } {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Invalid verification challenge token.' };
  }
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getChallengeKey())
    .update(payload, 'utf8')
    .digest('base64url');

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Invalid or tampered verification challenge token.' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      agentId?: string;
      exp?: number;
    };
    if (!parsed?.agentId || typeof parsed.exp !== 'number') {
      return { ok: false, error: 'Malformed verification challenge token.' };
    }
    if (Date.now() > parsed.exp) {
      return { ok: false, error: 'Two-factor verification timed out. Please sign in again.' };
    }
    return { ok: true, agentId: parsed.agentId };
  } catch {
    return { ok: false, error: 'Unable to parse verification challenge token.' };
  }
}
