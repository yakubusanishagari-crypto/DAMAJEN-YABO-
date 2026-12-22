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

function normalizeUrl(raw: string | undefined): string {
  return (raw || '').trim().replace(/\/+$/g, '');
}

export function getSupabaseEnvConfig(): SupabaseEnvConfig {
  const url = normalizeUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  return { url, anonKey, serviceRoleKey };
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseEnvConfig();
  return Boolean(cfg.url && (cfg.serviceRoleKey || cfg.anonKey));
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
  options: RequestInit & { useServiceRole?: boolean } = {}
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

  const cleanPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  const headers = new Headers(options.headers);
  headers.set('apikey', key);
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${key}`);
  }
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const { useServiceRole: _ignored, ...fetchInit } = options;
  return fetch(`${cfg.url}${cleanPath}`, {
    ...fetchInit,
    headers,
  });
}
