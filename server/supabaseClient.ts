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

export function getSupabaseEnvConfig(): SupabaseEnvConfig {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  return { url, anonKey, serviceRoleKey };
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseEnvConfig();
  return Boolean(cfg.url && (cfg.serviceRoleKey || cfg.anonKey));
}

export function isSupabaseAdminConfigured(): boolean {
  const cfg = getSupabaseEnvConfig();
  return Boolean(cfg.url && cfg.serviceRoleKey);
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

export async function supabaseRestRequest(
  pathAndQuery: string,
  options: RequestInit & { useServiceRole?: boolean; accessToken?: string } = {}
): Promise<Response> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url) {
    throw new Error('SUPABASE_URL is not configured.');
  }

  const key = options.useServiceRole
    ? cfg.serviceRoleKey || cfg.anonKey
    : cfg.anonKey || cfg.serviceRoleKey;

  if (!key) {
    throw new Error('SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY is not configured.');
  }

  const bearer = options.accessToken || key;
  const cleanPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  const headers = new Headers(options.headers);
  headers.set('apikey', key);
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${bearer}`);
  }
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const { useServiceRole, accessToken: _tok, ...fetchInit } = options;
  if (useServiceRole && cfg.serviceRoleKey) {
    headers.set('Prefer', 'return=representation');
  }
  return fetch(`${cfg.url}${cleanPath}`, {
    ...fetchInit,
    headers,
  });
}

export async function supabaseAuthSignInPassword(
  email: string,
  password: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number; user: Record<string, unknown> } | null> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url || !cfg.anonKey) return null;
  try {
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: Record<string, unknown>;
    };
    if (!data.access_token) return null;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || '',
      expiresIn: Number(data.expires_in || 3600),
      user: data.user || {},
    };
  } catch {
    return null;
  }
}

export async function supabaseAdminEnsureAuthUser(params: {
  email: string;
  password: string;
  fullName?: string;
  role?: string;
}): Promise<{ id: string; email: string } | null> {
  const cfg = getSupabaseEnvConfig();
  if (!cfg.url || !cfg.serviceRoleKey || !params.email || !params.password) return null;

  const cleanEmail = params.email.trim().toLowerCase();
  try {
    // 1. Check if auth user exists by email via Admin API
    const listRes = await fetch(
      `${cfg.url}/auth/v1/admin/users?page=1&per_page=50&filter=${encodeURIComponent(cleanEmail)}`,
      {
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
        },
      }
    );
    let existingId: string | null = null;
    if (listRes.ok) {
      const listJson = (await listRes.json()) as { users?: Array<{ id?: string; email?: string }> };
      const match = (listJson.users || []).find((u) => (u.email || '').toLowerCase() === cleanEmail);
      if (match?.id) existingId = match.id;
    }

    if (existingId) {
      await fetch(`${cfg.url}/auth/v1/admin/users/${encodeURIComponent(existingId)}`, {
        method: 'PUT',
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          password: params.password,
          email_confirm: true,
          user_metadata: {
            full_name: params.fullName || cleanEmail,
            portal_role: params.role || 'ADMIN',
          },
        }),
      });
      return { id: existingId, email: cleanEmail };
    }

    const createRes = await fetch(`${cfg.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceRoleKey,
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        password: params.password,
        email_confirm: true,
        user_metadata: {
          full_name: params.fullName || cleanEmail,
          portal_role: params.role || 'ADMIN',
        },
      }),
    });
    if (!createRes.ok) return null;
    const created = (await createRes.json()) as { id?: string; email?: string };
    if (!created.id) return null;
    return { id: created.id, email: created.email || cleanEmail };
  } catch {
    return null;
  }
}

export async function supabaseSelectAll<T = Record<string, unknown>>(
  table: string,
  extraQuery = ''
): Promise<T[]> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL reads.');
  }
  const suffix = extraQuery ? (extraQuery.startsWith('&') ? extraQuery : `&${extraQuery}`) : '';
  const allRows: T[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const res = await supabaseRestRequest(
      `/rest/v1/${table}?select=*${suffix}&limit=${pageSize}&offset=${offset}`,
      {
        method: 'GET',
        useServiceRole: true,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Supabase SELECT ${table} failed (${res.status}): ${errText}`);
    }
    const batch = (await res.json()) as T[];
    if (!Array.isArray(batch)) break;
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
      throw new Error(`Supabase UPSERT ${table} failed (${res.status}): ${errText}`);
    }
  }
}

export async function supabaseDeleteEq(
  table: string,
  column: string,
  value: string
): Promise<void> {
  if (!isSupabaseAdminConfigured()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required for authoritative PostgreSQL deletes.');
  }
  const res = await supabaseRestRequest(
    `/rest/v1/${table}?${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}`,
    {
      method: 'DELETE',
      useServiceRole: true,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase DELETE ${table} failed (${res.status}): ${errText}`);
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
      return { reachable: false, error: `PostgreSQL REST HTTP ${dbRes.status}: ${text.slice(0, 180)}` };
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

