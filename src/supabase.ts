export interface ClientSupabaseConfig {
  url: string;
  anonKey: string;
  isConfigured: boolean;
}

/**
 * Normalizes any Supabase URL (including dashboard/REST copy-pastes like
 * https://<ref>.supabase.co/rest/v1/) to the canonical HTTPS project origin.
 */
export function normalizeSupabaseOrigin(raw: string | undefined): string {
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

export function getClientSupabaseConfig(): ClientSupabaseConfig {
  const url = normalizeSupabaseOrigin(import.meta.env.VITE_SUPABASE_URL);
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return {
    url,
    anonKey,
    isConfigured: Boolean(url && anonKey),
  };
}
