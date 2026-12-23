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

  const { useServiceRole: _ignored, accessToken: _tok, ...fetchInit } = options;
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
