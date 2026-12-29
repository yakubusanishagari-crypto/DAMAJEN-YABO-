export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

export interface SupabaseStatusSummary {
  configured: boolean;
  hasUrl: boolean;
  hasAnonKey: boolean;
  hasServiceRoleKey: boolean;
  projectHost: string | null;
}

export type SupabaseKeyFormat = 'missing' | 'jwt' | 'sb_secret' | 'sb_publishable' | 'opaque';

export interface SupabaseKeyDiagnostics {
  hasUrl: boolean;
  projectHost: string | null;
  expectedProjectRef: string | null;
  hasServiceRoleKey: boolean;
  keyFormat: SupabaseKeyFormat;
  effectiveKeyRole: string | null;
  keyProjectRef: string | null;
  projectRefMatches: boolean | null;
  matchesAnonKey: boolean;
  isServiceRoleValid: boolean;
  issueReason: string | null;
}

export interface SupabaseEffectiveDbRoleProbe {
  checked: boolean;
  rpcAvailable: boolean;
  effectiveDbRole: string | null;
  sessionUser: string | null;
  jwtRoleClaim: string | null;
  isServiceRole: boolean | null;
  roleBypassRls: boolean | null;
  status: number | null;
  code: string | null;
  agentCardVerifications?: {
    rlsEnabled: boolean | null;
    rlsForced: boolean | null;
    canSelect: boolean | null;
    canDelete: boolean | null;
    serviceRoleCanSelect: boolean | null;
    serviceRoleCanDelete: boolean | null;
    anonCanDelete: boolean | null;
    authenticatedCanDelete: boolean | null;
  } | null;
  error?: string | null;
  hint?: string | null;
}

function extractSupabaseProjectRefFromHost(host: string | null): string | null {
  if (!host) return null;
  const match = host.trim().toLowerCase().match(/^([a-z0-9-]+)\.supabase\.(?:co|in|net)$/i);
  return match ? match[1] : null;
}

function decodeJwtPayloadSafe(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const jsonStr = Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function detectSupabaseKeyFormat(key: string): SupabaseKeyFormat {
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  if (key.startsWith('sb_publishable_')) return 'sb_publishable';
  if (key.split('.').length === 3 && key.startsWith('eyJ')) return 'jwt';
  return 'opaque';
}

function extractRefFromIssuer(iss: unknown): string | null {
  if (typeof iss !== 'string' || !iss.trim()) return null;
  try {
    const host = new URL(iss).host;
    return extractSupabaseProjectRefFromHost(host);
  } catch {
    return null;
  }
}

export function normalizeSupabaseUrl(raw: string | undefined): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    return parsed.origin.replace(/\/+$/g, '');
  } catch {
    return trimmed
      .replace(/\/(rest|auth|storage)\/v1.*$/i, '')
      .replace(/\/+$/g, '');
  }
}

function stripWrappingQuotes(raw: string | undefined): string {
  const trimmed = String(raw || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getSupabaseEnvConfig(): SupabaseEnvConfig {
  const url = normalizeSupabaseUrl(
    stripWrappingQuotes(process.env.SUPABASE_URL) || stripWrappingQuotes(process.env.VITE_SUPABASE_URL)
  );
  const anonKey =
    stripWrappingQuotes(process.env.SUPABASE_ANON_KEY) ||
    stripWrappingQuotes(process.env.VITE_SUPABASE_ANON_KEY);
  const serviceRoleKey = stripWrappingQuotes(process.env.SUPABASE_SERVICE_ROLE_KEY);

  return { url, anonKey, serviceRoleKey };
}

export function inspectSupabaseServiceRoleConfig(): SupabaseKeyDiagnostics {
  const cfg = getSupabaseEnvConfig();
  let projectHost: string | null = null;
  if (cfg.url) {
    try {
      projectHost = new URL(cfg.url).host;
    } catch {
      projectHost = null;
    }
  }
  const expectedProjectRef = extractSupabaseProjectRefFromHost(projectHost);
  const keyFormat = detectSupabaseKeyFormat(cfg.serviceRoleKey);
  const matchesAnonKey = Boolean(cfg.serviceRoleKey && cfg.anonKey && cfg.serviceRoleKey === cfg.anonKey);

  let effectiveKeyRole: string | null = null;
  let keyProjectRef: string | null = null;

  if (keyFormat === 'jwt') {
    const payload = decodeJwtPayloadSafe(cfg.serviceRoleKey);
    if (payload) {
      if (typeof payload.role === 'string' && payload.role.trim()) {
        effectiveKeyRole = payload.role.trim();
      }
      if (typeof payload.ref === 'string' && payload.ref.trim()) {
        keyProjectRef = payload.ref.trim();
      } else {
        keyProjectRef = extractRefFromIssuer(payload.iss);
      }
    }
  } else if (keyFormat === 'sb_secret') {
    effectiveKeyRole = 'service_role';
  } else if (keyFormat === 'sb_publishable') {
    effectiveKeyRole = 'anon';
  }

  const projectRefMatches =
    expectedProjectRef && keyProjectRef ? keyProjectRef.toLowerCase() === expectedProjectRef.toLowerCase() : null;

  let issueReason: string | null = null;
  if (!cfg.url) {
    issueReason = 'SUPABASE_URL is not configured on the server.';
  } else if (!cfg.serviceRoleKey) {
    issueReason = 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.';
  } else if (keyFormat === 'sb_publishable') {
    issueReason =
      'SUPABASE_SERVICE_ROLE_KEY is set to a public publishable key (sb_publishable_...) instead of a server service_role or sb_secret_ key.';
  } else if (matchesAnonKey) {
    issueReason =
      'SUPABASE_SERVICE_ROLE_KEY matches SUPABASE_ANON_KEY. Configure the dedicated Supabase service_role secret key on the server.';
  } else if (keyFormat === 'jwt' && effectiveKeyRole && effectiveKeyRole !== 'service_role') {
    issueReason = `SUPABASE_SERVICE_ROLE_KEY JWT carries role "${effectiveKeyRole}" instead of "service_role". PostgREST executes requests as "${effectiveKeyRole}".`;
  } else if (projectRefMatches === false) {
    issueReason = `SUPABASE_SERVICE_ROLE_KEY belongs to Supabase project "${keyProjectRef}", which does not match SUPABASE_URL host "${projectHost}".`;
  }

  return {
    hasUrl: Boolean(cfg.url),
    projectHost,
    expectedProjectRef,
    hasServiceRoleKey: Boolean(cfg.serviceRoleKey),
    keyFormat,
    effectiveKeyRole,
    keyProjectRef,
    projectRefMatches,
    matchesAnonKey,
    isServiceRoleValid: issueReason === null,
    issueReason,
  };
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseEnvConfig();
  return Boolean(cfg.url && (cfg.serviceRoleKey || cfg.anonKey));
}

export function isSupabaseAdminConfigured(): boolean {
  return inspectSupabaseServiceRoleConfig().isServiceRoleValid;
}

export function assertSupabaseServiceRoleReady(
  table = 'database',
  operation: SupabaseSqlOperation = 'DELETE'
): SupabaseKeyDiagnostics {
  const diag = inspectSupabaseServiceRoleConfig();
  if (!diag.isServiceRoleValid) {
    const message = diag.issueReason || 'SUPABASE_SERVICE_ROLE_KEY is not configured for service_role access.';
    recordPersistenceError({
      operation,
      table,
      status: 503,
      code: 'SUPABASE_ROLE_MISCONFIGURED',
      message,
      hint: `effectiveKeyRole=${diag.effectiveKeyRole || 'unknown'}, keyFormat=${diag.keyFormat}, host=${diag.projectHost || 'unset'}`,
    });
    throw new SupabaseOperationError({
      table,
      operation,
      status: 503,
      code: 'SUPABASE_ROLE_MISCONFIGURED',
      pgMessage: message,
      hint: 'Verify SUPABASE_SERVICE_ROLE_KEY in your server environment is the authentic service_role or sb_secret_ key for SUPABASE_URL.',
    });
  }
  return diag;
}

export function getSupabaseStatusSummary(): SupabaseStatusSummary {
  const cfg = getSupabaseEnvConfig();
  let projectHost: string | null = null;

  if (cfg.url) {
    try {
      projectHost = new URL(cfg.url).host;
    } catch {
      projectHost = null;
    }
  }

  return {
    configured: Boolean(cfg.url && (cfg.serviceRoleKey || cfg.anonKey)),
    hasUrl: Boolean(cfg.url),
    hasAnonKey: Boolean(cfg.anonKey),
    hasServiceRoleKey: Boolean(cfg.serviceRoleKey),
    projectHost,
  };
}

const DEFAULT_SUPABASE_TIMEOUT_MS = 15000;
const SUPABASE_READ_CONCURRENCY_LIMIT = 6;
let activeSupabaseReads = 0;
const pendingSupabaseReadWaiters: Array<() => void> = [];

export function isTransientSupabaseError(err: unknown): boolean {
  if (err instanceof SupabaseOperationError) {
    return err.status === 502 || err.status === 503 || err.status === 504 || err.status === 408 || err.status === 429;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const name = err instanceof Error ? err.name : '';
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    /aborted due to timeout|operation was aborted|timed out|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR_/i.test(msg)
  );
}

export async function runWithSupabaseReadLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeSupabaseReads >= SUPABASE_READ_CONCURRENCY_LIMIT) {
    await new Promise<void>((resolve) => {
      pendingSupabaseReadWaiters.push(resolve);
    });
  }
  activeSupabaseReads += 1;
  try {
    return await fn();
  } finally {
    activeSupabaseReads = Math.max(0, activeSupabaseReads - 1);
    const next = pendingSupabaseReadWaiters.shift();
    if (next) next();
  }
}

function withSupabaseTimeout(existing?: AbortSignal | null, timeoutMs = DEFAULT_SUPABASE_TIMEOUT_MS): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    if (existing && typeof AbortSignal.any === 'function') {
      return AbortSignal.any([existing, timeoutSignal]);
    }
    return existing || timeoutSignal;
  }
  return existing as AbortSignal;
}

function applySupabaseAuthHeaders(
  headers: Headers,
  apiKey: string,
  options?: { useServiceRole?: boolean; accessToken?: string }
): void {
  headers.set('apikey', apiKey);
  if (options?.useServiceRole) {
    // Service-role requests must NEVER be downgraded by a user accessToken or send non-JWT sb_secret_ as Bearer.
    if (apiKey.startsWith('sb_secret_')) {
      headers.delete('Authorization');
    } else {
      headers.set('Authorization', `Bearer ${apiKey}`);
    }
    return;
  }

  const bearer = options?.accessToken || apiKey;
  if (!headers.has('Authorization')) {
    if (bearer.startsWith('sb_secret_') || bearer.startsWith('sb_publishable_')) {
      headers.delete('Authorization');
    } else {
      headers.set('Authorization', `Bearer ${bearer}`);
    }
  }
}

export async function supabaseRestRequest(
  pathAndQuery: string,
  options: RequestInit & { useServiceRole?: boolean; accessToken?: string; timeoutMs?: number } = {}
): Promise<Response> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url) {
    throw new Error('SUPABASE_URL is not configured.');
  }

  let key: string;
  if (options.useServiceRole) {
    const diag = inspectSupabaseServiceRoleConfig();
    if (!diag.isServiceRoleValid) {
      throw new Error(diag.issueReason || 'SUPABASE_SERVICE_ROLE_KEY is required for service_role requests.');
    }
    key = cfg.serviceRoleKey;
  } else {
    key = cfg.anonKey || cfg.serviceRoleKey;
    if (!key) {
      throw new Error('SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY is not configured.');
    }
  }

  const cleanPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  const headers = new Headers(options.headers);
  applySupabaseAuthHeaders(headers, key, {
    useServiceRole: Boolean(options.useServiceRole),
    accessToken: options.accessToken,
  });
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const { useServiceRole, accessToken: _tok, timeoutMs, ...fetchInit } = options;
  const method = String(fetchInit.method || 'GET').toUpperCase();
  if (useServiceRole && cfg.serviceRoleKey && method !== 'DELETE') {
    const existingPrefer = headers.get('Prefer');
    if (!existingPrefer) {
      headers.set('Prefer', 'return=representation');
    } else if (!existingPrefer.includes('return=')) {
      headers.set('Prefer', `${existingPrefer},return=representation`);
    }
  }
  return fetch(`${cfg.url}${cleanPath}`, {
    ...fetchInit,
    headers,
    signal: withSupabaseTimeout(fetchInit.signal, timeoutMs ?? DEFAULT_SUPABASE_TIMEOUT_MS),
  });
}

export type SupabaseAuthErrorReason =
  | 'missing_config'
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'invalid_api_key'
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'upstream_error';

export type SupabaseAuthSignInResult =
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      user: Record<string, unknown>;
    }
  | {
      ok: false;
      reason: SupabaseAuthErrorReason;
      status?: number;
      detail: string;
    };

export async function supabaseAuthSignInPasswordDetailed(
  email: string,
  password: string,
  timeoutMs = 10000
): Promise<SupabaseAuthSignInResult> {
  const cfg = getSupabaseEnvConfig();
  const apiKey = cfg.anonKey || cfg.serviceRoleKey;
  if (!cfg.url || !apiKey) {
    return {
      ok: false,
      reason: 'missing_config',
      detail: 'Missing SUPABASE_URL or API key (SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY) on server.',
    };
  }
  try {
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
      signal: withSupabaseTimeout(undefined, timeoutMs),
    });
    if (!res.ok) {
      let errText = '';
      try {
        errText = await res.text();
      } catch {
        errText = '';
      }
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(errText) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      const code = String(parsed.error_code || parsed.code || '').toLowerCase();
      const msg = String(parsed.msg || parsed.error_description || parsed.message || parsed.error || '').trim();
      const msgLower = msg.toLowerCase();

      if (res.status === 429 || code.includes('rate_limit')) {
        return { ok: false, reason: 'rate_limited', status: res.status, detail: msg || 'Too many authentication requests.' };
      }
      if (res.status === 401 && (msgLower.includes('api key') || msgLower.includes('invalid jwt') || msgLower.includes('no api key'))) {
        return {
          ok: false,
          reason: 'invalid_api_key',
          status: res.status,
          detail: 'Supabase rejected the server API key (verify SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY match the project URL).',
        };
      }
      if (code === 'email_not_confirmed' || msgLower.includes('email not confirmed')) {
        return {
          ok: false,
          reason: 'email_not_confirmed',
          status: res.status,
          detail: 'Administrator email is not confirmed in Supabase Auth.',
        };
      }
      if (
        res.status === 400 &&
        (code === 'invalid_credentials' ||
          msgLower.includes('invalid login credentials') ||
          msgLower.includes('invalid_grant'))
      ) {
        return { ok: false, reason: 'invalid_credentials', status: res.status, detail: 'Invalid email or password.' };
      }
      if (res.status === 400 && !code && !msgLower.includes('api key')) {
        return { ok: false, reason: 'invalid_credentials', status: res.status, detail: msg || 'Invalid email or password.' };
      }
      return {
        ok: false,
        reason: res.status >= 500 ? 'upstream_error' : 'invalid_api_key',
        status: res.status,
        detail: msg || `Supabase Auth returned HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: Record<string, unknown>;
    };
    if (!data.access_token) {
      return { ok: false, reason: 'upstream_error', status: res.status, detail: 'Supabase Auth returned an empty session token.' };
    }
    return {
      ok: true,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      expiresIn: Number(data.expires_in || 3600),
      user: data.user || {},
    };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      reason: isTimeout ? 'timeout' : 'network',
      detail: isTimeout
        ? 'Timed out connecting to Supabase Auth.'
        : err instanceof Error
        ? err.message
        : 'Network error connecting to Supabase Auth.',
    };
  }
}

export async function supabaseAuthSignInPassword(
  email: string,
  password: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: Record<string, unknown> } | null> {
  const result = await supabaseAuthSignInPasswordDetailed(email, password);
  if (!result.ok) return null;
  return {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresIn: result.expiresIn,
    user: result.user,
  };
}

export async function supabaseAdminFindAuthUserByEmail(
  email: string
): Promise<{ id: string; email: string } | null> {
  const cfg = getSupabaseEnvConfig();
  if (!isSupabaseAdminConfigured() || !email) return null;
  const cleanEmail = email.trim().toLowerCase();
  try {
    const headers = new Headers();
    applySupabaseAuthHeaders(headers, cfg.serviceRoleKey, { useServiceRole: true });
    const listRes = await fetch(
      `${cfg.url}/auth/v1/admin/users?page=1&per_page=50&filter=${encodeURIComponent(cleanEmail)}`,
      {
        headers,
        signal: withSupabaseTimeout(undefined, 5000),
      }
    );
    if (!listRes.ok) return null;
    const listJson = (await listRes.json()) as { users?: Array<{ id?: string; email?: string }> };
    const match = (listJson.users || []).find((u) => (u.email || '').toLowerCase() === cleanEmail);
    if (!match?.id) return null;
    return { id: match.id, email: (match.email || cleanEmail).toLowerCase() };
  } catch {
    return null;
  }
}

export async function supabaseAdminCreateAuthUserStrict(params: {
  email: string;
  password: string;
  fullName?: string;
  role?: string;
}): Promise<{ ok: true; id: string; email: string } | { ok: false; exists: boolean; error: string }> {
  const cfg = getSupabaseEnvConfig();
  if (!isSupabaseAdminConfigured() || !params.email || !params.password) {
    return { ok: false, exists: false, error: 'Supabase Admin Auth is not configured.' };
  }
  const cleanEmail = params.email.trim().toLowerCase();
  const existing = await supabaseAdminFindAuthUserByEmail(cleanEmail);
  if (existing) {
    return { ok: false, exists: true, error: 'An account with this email address already exists.' };
  }
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    applySupabaseAuthHeaders(headers, cfg.serviceRoleKey, { useServiceRole: true });
    const createRes = await fetch(`${cfg.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email: cleanEmail,
        password: params.password,
        email_confirm: true,
        app_metadata: {
          portal_role: params.role || 'ELECTION_AGENT',
        },
        user_metadata: {
          full_name: params.fullName || cleanEmail,
          portal_role: params.role || 'ELECTION_AGENT',
        },
      }),
      signal: withSupabaseTimeout(undefined, 6000),
    });
    if (!createRes.ok) {
      const text = await createRes.text().catch(() => '');
      const isDuplicate = createRes.status === 422 || /already.*registered|already.*exists/i.test(text);
      return {
        ok: false,
        exists: isDuplicate,
        error: isDuplicate
          ? 'An account with this email address already exists.'
          : text || `Failed to create Auth account (HTTP ${createRes.status}).`,
      };
    }
    const created = (await createRes.json()) as { id?: string; email?: string };
    if (!created.id) {
      return { ok: false, exists: false, error: 'Auth account created without a user identifier.' };
    }
    return { ok: true, id: created.id, email: (created.email || cleanEmail).toLowerCase() };
  } catch (err) {
    return { ok: false, exists: false, error: err instanceof Error ? err.message : 'Auth creation error.' };
  }
}

export async function supabaseSendPasswordRecoveryEmail(
  email: string,
  redirectTo?: string
): Promise<boolean> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url || !cfg.anonKey || !email) return false;
  const cleanEmail = email.trim().toLowerCase();
  try {
    const query = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
    const res = await fetch(`${cfg.url}/auth/v1/recover${query}`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: cleanEmail }),
      signal: withSupabaseTimeout(undefined, 6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function supabaseGetAuthUserByAccessToken(
  accessToken: string
): Promise<{ id: string; email: string } | null> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url || !cfg.anonKey || !accessToken) return null;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: withSupabaseTimeout(undefined, 5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string; email?: string };
    if (!data.id || !data.email) return null;
    return { id: data.id, email: data.email.toLowerCase() };
  } catch {
    return null;
  }
}

export async function supabaseUpdateUserPasswordByToken(
  accessToken: string,
  newPassword: string
): Promise<boolean> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url || !cfg.anonKey || !accessToken || !newPassword) return false;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: newPassword }),
      signal: withSupabaseTimeout(undefined, 6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function supabaseAdminEnsureAuthUser(params: {
  email: string;
  password: string;
  fullName?: string;
  role?: string;
}): Promise<{ id: string; email: string } | null> {
  const cfg = getSupabaseEnvConfig();
  if (!isSupabaseAdminConfigured() || !params.email || !params.password) return null;

  const cleanEmail = params.email.trim().toLowerCase();
  try {
    // 1. Check if auth user exists by email via Admin API
    const existing = await supabaseAdminFindAuthUserByEmail(cleanEmail);
    const existingId = existing?.id || null;
    const headers = new Headers({ 'Content-Type': 'application/json' });
    applySupabaseAuthHeaders(headers, cfg.serviceRoleKey, { useServiceRole: true });

    if (existingId) {
      await fetch(`${cfg.url}/auth/v1/admin/users/${encodeURIComponent(existingId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          password: params.password,
          email_confirm: true,
          user_metadata: {
            full_name: params.fullName || cleanEmail,
            portal_role: params.role || 'ADMIN',
          },
        }),
        signal: withSupabaseTimeout(undefined, 5000),
      });
      return { id: existingId, email: cleanEmail };
    }

    const createRes = await fetch(`${cfg.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        email: cleanEmail,
        password: params.password,
        email_confirm: true,
        user_metadata: {
          full_name: params.fullName || cleanEmail,
          portal_role: params.role || 'ADMIN',
        },
      }),
      signal: withSupabaseTimeout(undefined, 5000),
    });
    if (!createRes.ok) return null;
    const created = (await createRes.json()) as { id?: string; email?: string };
    if (!created.id) return null;
    return { id: created.id, email: created.email || cleanEmail };
  } catch {
    return null;
  }
}

export async function supabaseAdminDeleteAuthUser(authUserId: string): Promise<void> {
  const cfg = getSupabaseEnvConfig();
  const cleanId = String(authUserId || '').trim();
  if (!isSupabaseAdminConfigured() || !cleanId) return;

  const headers = new Headers();
  applySupabaseAuthHeaders(headers, cfg.serviceRoleKey, { useServiceRole: true });
  const res = await fetch(`${cfg.url}/auth/v1/admin/users/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
    headers,
    signal: withSupabaseTimeout(undefined, 6000),
  });
  if (res.status === 404) {
    return;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    recordPersistenceError({
      operation: 'DELETE',
      table: 'auth.users',
      recordId: cleanId,
      status: res.status,
      message: errText || `Failed to delete Supabase Auth user (${res.status})`,
    });
    throw new Error(errText || `Failed to delete Supabase Auth user (HTTP ${res.status}).`);
  }
}

export async function supabaseRpcDetailed<T = unknown>(
  fnName: string,
  params: Record<string, unknown>,
  options?: { timeoutMs?: number; recordErrorOn404?: boolean }
): Promise<T> {
  assertSupabaseServiceRoleReady(`rpc/${fnName}`, 'DELETE');
  const res = await supabaseRestRequest(`/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    body: JSON.stringify(params),
    useServiceRole: true,
    timeoutMs: options?.timeoutMs,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const parsed = parseSupabaseErrorPayload(res.status, errText);
    const isNotFound = res.status === 404 || parsed.code === 'PGRST202' || parsed.code === '42883';
    if (isNotFound && options?.recordErrorOn404 === false) {
      throw new SupabaseOperationError({
        table: `rpc/${fnName}`,
        operation: 'DELETE',
        status: res.status,
        code: parsed.code,
        pgMessage: parsed.pgMessage,
        details: parsed.details,
        hint: parsed.hint,
        rawBody: errText,
      });
    }
    throw buildSupabaseOperationError(`rpc/${fnName}`, 'DELETE', res.status, errText);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text().catch(() => '');
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined as T;
  }
}

export async function supabaseRpc(
  fnName: string,
  params: Record<string, unknown>
): Promise<boolean> {
  if (!isSupabaseAdminConfigured()) return false;
  try {
    await supabaseRpcDetailed(fnName, params, { recordErrorOn404: false });
    return true;
  } catch {
    return false;
  }
}

export async function probeSupabaseEffectiveDbRole(): Promise<SupabaseEffectiveDbRoleProbe> {
  const keyDiag = inspectSupabaseServiceRoleConfig();
  if (!keyDiag.isServiceRoleValid) {
    return {
      checked: false,
      rpcAvailable: false,
      effectiveDbRole: keyDiag.effectiveKeyRole,
      sessionUser: null,
      jwtRoleClaim: keyDiag.effectiveKeyRole,
      isServiceRole: false,
      roleBypassRls: null,
      status: null,
      code: 'SUPABASE_ROLE_MISCONFIGURED',
      agentCardVerifications: null,
      error: keyDiag.issueReason,
      hint: 'Update SUPABASE_SERVICE_ROLE_KEY on the server with the authentic service_role or sb_secret_ key matching SUPABASE_URL.',
    };
  }

  try {
    const raw = await supabaseRpcDetailed<Record<string, unknown>>(
      'get_effective_request_role',
      {},
      { timeoutMs: 8000, recordErrorOn404: false }
    );
    const acv =
      raw?.agentCardVerifications && typeof raw.agentCardVerifications === 'object'
        ? (raw.agentCardVerifications as Record<string, unknown>)
        : null;
    const effectiveDbRole = typeof raw?.currentUser === 'string' ? raw.currentUser : null;
    return {
      checked: true,
      rpcAvailable: true,
      effectiveDbRole,
      sessionUser: typeof raw?.sessionUser === 'string' ? raw.sessionUser : null,
      jwtRoleClaim: typeof raw?.jwtRole === 'string' ? raw.jwtRole : null,
      isServiceRole: typeof raw?.isServiceRole === 'boolean' ? raw.isServiceRole : effectiveDbRole === 'service_role',
      roleBypassRls: typeof raw?.roleBypassRls === 'boolean' ? raw.roleBypassRls : null,
      status: 200,
      code: null,
      agentCardVerifications: acv
        ? {
            rlsEnabled: typeof acv.rlsEnabled === 'boolean' ? acv.rlsEnabled : null,
            rlsForced: typeof acv.rlsForced === 'boolean' ? acv.rlsForced : null,
            canSelect: typeof acv.canSelect === 'boolean' ? acv.canSelect : null,
            canDelete: typeof acv.canDelete === 'boolean' ? acv.canDelete : null,
            serviceRoleCanSelect: typeof acv.serviceRoleCanSelect === 'boolean' ? acv.serviceRoleCanSelect : null,
            serviceRoleCanDelete: typeof acv.serviceRoleCanDelete === 'boolean' ? acv.serviceRoleCanDelete : null,
            anonCanDelete: typeof acv.anonCanDelete === 'boolean' ? acv.anonCanDelete : null,
            authenticatedCanDelete:
              typeof acv.authenticatedCanDelete === 'boolean' ? acv.authenticatedCanDelete : null,
          }
        : null,
      error: null,
      hint: null,
    };
  } catch (err) {
    if (err instanceof SupabaseOperationError) {
      const notDeployed = err.status === 404 || err.code === 'PGRST202' || err.code === '42883';
      if (notDeployed) {
        return {
          checked: true,
          rpcAvailable: false,
          effectiveDbRole: keyDiag.effectiveKeyRole,
          sessionUser: null,
          jwtRoleClaim: keyDiag.effectiveKeyRole,
          isServiceRole: keyDiag.keyFormat === 'jwt' || keyDiag.keyFormat === 'sb_secret' ? true : null,
          roleBypassRls: null,
          status: err.status,
          code: err.code,
          agentCardVerifications: null,
          error: null,
          hint: 'Run migration 0015_diagnostics_effective_role_and_card_verifications_audit.sql in Supabase SQL Editor to enable live PostgreSQL current_user & agent_card_verifications privilege diagnostics.',
        };
      }
      return {
        checked: true,
        rpcAvailable: true,
        effectiveDbRole: null,
        sessionUser: null,
        jwtRoleClaim: keyDiag.effectiveKeyRole,
        isServiceRole: false,
        roleBypassRls: null,
        status: err.status,
        code: err.code,
        agentCardVerifications: null,
        error: err.pgMessage,
        hint:
          err.status === 401 || err.status === 403 || err.code === '42501'
            ? 'Database rejected the service_role-only diagnostic RPC. Check that SUPABASE_SERVICE_ROLE_KEY is an authentic service_role key for this project.'
            : err.hint,
      };
    }
    return {
      checked: false,
      rpcAvailable: false,
      effectiveDbRole: keyDiag.effectiveKeyRole,
      sessionUser: null,
      jwtRoleClaim: keyDiag.effectiveKeyRole,
      isServiceRole: null,
      roleBypassRls: null,
      status: null,
      code: null,
      agentCardVerifications: null,
      error: err instanceof Error ? err.message : 'Unable to probe effective database role.',
      hint: null,
    };
  }
}

export type SupabaseSqlOperation = 'SELECT' | 'UPSERT' | 'UPDATE' | 'DELETE';

export interface SupabaseFailureDetail {
  table: string;
  operation: SupabaseSqlOperation;
  status: number;
  code: string | null;
  message: string;
  details: string | null;
  hint: string | null;
}

export class SupabaseOperationError extends Error {
  public readonly table: string;
  public readonly operation: SupabaseSqlOperation;
  public readonly status: number;
  public readonly code: string | null;
  public readonly pgMessage: string;
  public readonly details: string | null;
  public readonly hint: string | null;
  public readonly rawBody: string;

  constructor(params: {
    table: string;
    operation: SupabaseSqlOperation;
    status: number;
    code?: string | null;
    pgMessage: string;
    details?: string | null;
    hint?: string | null;
    rawBody?: string;
  }) {
    const codeTag = params.code ? `, code ${params.code}` : '';
    const hintPart = params.hint ? ` [Hint: ${params.hint}]` : '';
    const detailsPart = params.details ? ` (${params.details})` : '';
    super(`Supabase ${params.operation} ${params.table} failed (${params.status}${codeTag}): ${params.pgMessage}${detailsPart}${hintPart}`);
    this.name = 'SupabaseOperationError';
    this.table = params.table;
    this.operation = params.operation;
    this.status = params.status;
    this.code = params.code ?? null;
    this.pgMessage = params.pgMessage;
    this.details = params.details ?? null;
    this.hint = params.hint ?? null;
    this.rawBody = params.rawBody ?? '';
  }

  public toDetail(): SupabaseFailureDetail {
    return {
      table: this.table,
      operation: this.operation,
      status: this.status,
      code: this.code,
      message: this.pgMessage || this.message,
      details: this.details,
      hint: this.hint,
    };
  }
}

export function extractSupabaseFailureDetail(
  err: unknown,
  fallbackTable: string,
  fallbackOperation: SupabaseSqlOperation
): SupabaseFailureDetail {
  if (err instanceof SupabaseOperationError) {
    return err.toDetail();
  }
  const msg = err instanceof Error ? err.message : String(err || 'Unknown database error');
  return {
    table: fallbackTable,
    operation: fallbackOperation,
    status: 500,
    code: null,
    message: msg,
    details: null,
    hint: null,
  };
}

export interface PersistenceErrorRecord {
  id: string;
  timestamp: string;
  operation: string;
  table: string;
  recordId?: string;
  status?: number;
  code?: string | null;
  message: string;
  hint?: string | null;
  details?: string | null;
}

const MAX_PERSISTENCE_ERRORS = 100;
const recentPersistenceErrors: PersistenceErrorRecord[] = [];

export function recordPersistenceError(params: {
  operation: string;
  table: string;
  recordId?: string;
  status?: number;
  code?: string | null;
  message: string;
  hint?: string | null;
  details?: string | null;
}): void {
  const maxLen = params.operation === 'COLD_HYDRATE' ? 4000 : 1000;
  const safeMessage = String(params.message || 'Unknown persistence error')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, maxLen);
  recentPersistenceErrors.unshift({
    id: `perr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    operation: String(params.operation || 'UNKNOWN').slice(0, 48),
    table: String(params.table || 'unknown').slice(0, 80),
    ...(params.recordId ? { recordId: String(params.recordId).slice(0, 120) } : {}),
    ...(params.status !== undefined ? { status: params.status } : {}),
    ...(params.code !== undefined ? { code: params.code } : {}),
    message: safeMessage,
    ...(params.hint ? { hint: String(params.hint).slice(0, 300) } : {}),
    ...(params.details ? { details: String(params.details).slice(0, 300) } : {}),
  });
  if (recentPersistenceErrors.length > MAX_PERSISTENCE_ERRORS) {
    recentPersistenceErrors.length = MAX_PERSISTENCE_ERRORS;
  }
}

export function getRecentPersistenceErrors(): PersistenceErrorRecord[] {
  return [...recentPersistenceErrors];
}

function parseSupabaseErrorPayload(status: number, rawBody: string): {
  code: string | null;
  pgMessage: string;
  details: string | null;
  hint: string | null;
} {
  let code: string | null = null;
  let pgMessage = rawBody || `HTTP ${status}`;
  let details: string | null = null;
  let hint: string | null = null;
  try {
    const parsed = JSON.parse(rawBody) as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      error?: unknown;
    };
    if (parsed && typeof parsed === 'object') {
      if (parsed.code !== undefined && parsed.code !== null) code = String(parsed.code);
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        pgMessage = parsed.message.trim();
      } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
        pgMessage = parsed.error.trim();
      }
      if (parsed.details !== undefined && parsed.details !== null && String(parsed.details).trim()) {
        details = String(parsed.details).trim();
      }
      if (parsed.hint !== undefined && parsed.hint !== null && String(parsed.hint).trim()) {
        hint = String(parsed.hint).trim();
      }
    }
  } catch {
    // Non-JSON response body
  }
  return { code, pgMessage, details, hint };
}

function buildSupabaseOperationError(
  table: string,
  operation: SupabaseSqlOperation,
  status: number,
  rawBody: string
): SupabaseOperationError {
  const parsed = parseSupabaseErrorPayload(status, rawBody);
  const code = parsed.code;
  const pgMessage = parsed.pgMessage;
  let details = parsed.details;
  let hint = parsed.hint;

  if (status === 401 || status === 403 || code === '42501') {
    const keyDiag = inspectSupabaseServiceRoleConfig();
    const roleSummary = `effectiveKeyRole=${keyDiag.effectiveKeyRole || 'unknown'}, keyFormat=${keyDiag.keyFormat}, projectHost=${keyDiag.projectHost || 'unset'}`;
    details = details ? `${details}; ${roleSummary}` : roleSummary;
    if (keyDiag.issueReason && !hint) {
      hint = keyDiag.issueReason;
    } else if (!hint && code === '42501') {
      hint = `Verify SUPABASE_SERVICE_ROLE_KEY is an authentic service_role key and run migrations 0014 & 0015 (${roleSummary}).`;
    }
  }

  recordPersistenceError({
    operation,
    table,
    status,
    code,
    message: pgMessage,
    hint,
    details,
  });
  return new SupabaseOperationError({
    table,
    operation,
    status,
    code,
    pgMessage,
    details,
    hint,
    rawBody,
  });
}

export async function supabaseSelectAll<T = Record<string, unknown>>(
  table: string,
  extraQuery = '',
  options?: { timeoutMs?: number; retries?: number }
): Promise<T[]> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL reads.');
  }
  const suffix = extraQuery ? (extraQuery.startsWith('&') ? extraQuery : `&${extraQuery}`) : '';
  const allRows: T[] = [];
  const pageSize = 1000;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SUPABASE_TIMEOUT_MS;
  const maxRetries = Math.max(0, options?.retries ?? 2);
  let offset = 0;

  while (true) {
    let batch: T[] | null = null;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        batch = await runWithSupabaseReadLimit(async () => {
          const res = await supabaseRestRequest(
            `/rest/v1/${table}?select=*${suffix}&limit=${pageSize}&offset=${offset}`,
            {
              method: 'GET',
              useServiceRole: true,
              timeoutMs,
            }
          );
          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw buildSupabaseOperationError(table, 'SELECT', res.status, errText);
          }
          const parsed = (await res.json()) as T[];
          return Array.isArray(parsed) ? parsed : [];
        });
        break;
      } catch (err) {
        lastError = err;
        if (attempt >= maxRetries || !isTransientSupabaseError(err)) {
          throw err;
        }
        const delayMs = 300 * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    if (!batch) {
      throw lastError instanceof Error ? lastError : new Error(`Failed reading table ${table}.`);
    }
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return allRows;
}

export async function supabaseUpsert(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
  onConflict = 'id'
): Promise<void> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL writes.');
  }
  const list = Array.isArray(rows) ? rows : [rows];
  if (list.length === 0) return;

  const chunkSize = 200;
  for (let i = 0; i < list.length; i += chunkSize) {
    const chunk = list.slice(i, i + chunkSize);
    const res = await supabaseRestRequest(
      `/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`,
      {
        method: 'POST',
        headers: {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(chunk),
        useServiceRole: true,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw buildSupabaseOperationError(table, 'UPSERT', res.status, errText);
    }
  }
}

/**
 * Inserts rows only when the conflict key does not already exist in PostgreSQL
 * (`Prefer: resolution=ignore-duplicates`). Used for cold-start seeding so
 * initialization never overwrites existing production records.
 */
export async function supabaseInsertIfMissing(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
  onConflict = 'id'
): Promise<void> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL writes.');
  }
  const list = Array.isArray(rows) ? rows : [rows];
  if (list.length === 0) return;

  const chunkSize = 200;
  for (let i = 0; i < list.length; i += chunkSize) {
    const chunk = list.slice(i, i + chunkSize);
    const res = await supabaseRestRequest(
      `/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`,
      {
        method: 'POST',
        headers: {
          Prefer: 'resolution=ignore-duplicates,return=minimal',
        },
        body: JSON.stringify(chunk),
        useServiceRole: true,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw buildSupabaseOperationError(table, 'UPSERT', res.status, errText);
    }
  }
}

/**
 * Strictly inserts new rows via plain PostgREST POST without on_conflict or
 * resolution=merge-duplicates. Required for append-only tables (such as
 * recycle_bin_audit_logs) where UPDATE/UPSERT is blocked by RLS and triggers.
 */
export async function supabaseInsertStrict(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[]
): Promise<void> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL writes.');
  }
  const list = Array.isArray(rows) ? rows : [rows];
  if (list.length === 0) return;

  const chunkSize = 200;
  for (let i = 0; i < list.length; i += chunkSize) {
    const chunk = list.slice(i, i + chunkSize);
    const res = await supabaseRestRequest(`/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(chunk),
      useServiceRole: true,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw buildSupabaseOperationError(table, 'UPSERT', res.status, errText);
    }
  }
}

export async function supabasePatchEq<T = Record<string, unknown>>(
  table: string,
  column: string,
  value: string,
  patch: Record<string, unknown>
): Promise<T[]> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL updates.');
  }
  const res = await supabaseRestRequest(
    `/rest/v1/${table}?${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}`,
    {
      method: 'PATCH',
      headers: {
        Prefer: 'return=representation',
      },
      body: JSON.stringify(patch),
      useServiceRole: true,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw buildSupabaseOperationError(table, 'UPDATE', res.status, errText);
  }
  const data = await res.json().catch(() => []);
  return Array.isArray(data) ? (data as T[]) : [];
}

export async function supabaseDeleteEq(
  table: string,
  column: string,
  value: string
): Promise<void> {
  assertSupabaseServiceRoleReady(table, 'DELETE');
  const res = await supabaseRestRequest(
    `/rest/v1/${table}?${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}`,
    {
      method: 'DELETE',
      headers: {
        Prefer: 'return=minimal',
      },
      useServiceRole: true,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw buildSupabaseOperationError(table, 'DELETE', res.status, errText);
  }
}

export async function supabaseDeleteIn(
  table: string,
  column: string,
  values: string[]
): Promise<void> {
  assertSupabaseServiceRoleReady(table, 'DELETE');
  const uniqueValues = Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean)));
  if (uniqueValues.length === 0) return;

  const chunkSize = 100;
  for (let i = 0; i < uniqueValues.length; i += chunkSize) {
    const chunk = uniqueValues.slice(i, i + chunkSize);
    const inClause = chunk
      .map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
      .join(',');
    const res = await supabaseRestRequest(
      `/rest/v1/${table}?${encodeURIComponent(column)}=in.(${encodeURIComponent(inClause)})`,
      {
        method: 'DELETE',
        headers: {
          Prefer: 'return=minimal',
        },
        useServiceRole: true,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw buildSupabaseOperationError(table, 'DELETE', res.status, errText);
    }
  }
}

export interface TableProbeResult {
  table: string;
  ok: boolean;
  rowCount: number | null;
  latencyMs: number;
  status: number;
  code?: string | null;
  message?: string;
  hint?: string | null;
}

export async function supabaseProbeTable(table: string): Promise<TableProbeResult> {
  const start = Date.now();
  if (!isSupabaseAdminConfigured()) {
    return {
      table,
      ok: false,
      rowCount: null,
      latencyMs: Date.now() - start,
      status: 500,
      message: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
    };
  }
  try {
    const res = await supabaseRestRequest(`/rest/v1/${table}?select=*&limit=1`, {
      method: 'GET',
      headers: {
        Prefer: 'count=exact',
      },
      useServiceRole: true,
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const opErr = buildSupabaseOperationError(table, 'SELECT', res.status, errText);
      return {
        table,
        ok: false,
        rowCount: null,
        latencyMs,
        status: res.status,
        code: opErr.code,
        message: opErr.pgMessage,
        hint: opErr.hint,
      };
    }

    let rowCount: number | null = null;
    const contentRange = res.headers.get('content-range');
    if (contentRange) {
      const slashIdx = contentRange.lastIndexOf('/');
      if (slashIdx >= 0) {
        const totalStr = contentRange.slice(slashIdx + 1).trim();
        if (totalStr !== '*' && /^\d+$/.test(totalStr)) {
          rowCount = Number.parseInt(totalStr, 10);
        }
      }
    }

    if (rowCount === null) {
      const allRows = await supabaseSelectAll<Record<string, unknown>>(table);
      rowCount = allRows.length;
    }

    return {
      table,
      ok: true,
      rowCount,
      latencyMs: Date.now() - start,
      status: res.status,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error probing table.';
    recordPersistenceError({
      operation: 'PROBE',
      table,
      status: 500,
      message: msg,
    });
    return {
      table,
      ok: false,
      rowCount: null,
      latencyMs: Date.now() - start,
      status: 500,
      message: msg,
    };
  }
}

export async function supabasePingDatabase(): Promise<{
  reachable: boolean;
  error?: string;
  bucketsCount?: number;
}> {
  if (!isSupabaseConfigured()) {
    return { reachable: false, error: 'Supabase environment variables are not set.' };
  }
  try {
    const dbRes = await supabaseRestRequest('/rest/v1/portal_settings?select=key&limit=1', {
      method: 'GET',
      useServiceRole: isSupabaseAdminConfigured(),
    });
    if (!dbRes.ok) {
      const text = await dbRes.text().catch(() => '');
      const opErr = buildSupabaseOperationError('portal_settings', 'SELECT', dbRes.status, text);
      return {
        reachable: false,
        error: opErr.message,
      };
    }
    let bucketsCount: number | undefined;
    if (isSupabaseAdminConfigured()) {
      const bRes = await supabaseRestRequest('/storage/v1/bucket', {
        method: 'GET',
        useServiceRole: true,
      });
      if (bRes.ok) {
        const list = await bRes.json().catch(() => []);
        if (Array.isArray(list)) bucketsCount = list.length;
      }
    }
    return { reachable: true, bucketsCount };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : 'Unable to reach Supabase host.',
    };
  }
}


