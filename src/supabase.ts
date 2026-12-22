export interface ClientSupabaseConfig {
  url: string;
  anonKey: string;
  isConfigured: boolean;
}

export function getClientSupabaseConfig(): ClientSupabaseConfig {
  const url = String(import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/g, '');
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return {
    url,
    anonKey,
    isConfigured: Boolean(url && anonKey),
  };
}
