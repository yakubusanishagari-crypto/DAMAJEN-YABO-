import { getSupabaseEnvConfig, isSupabaseConfigured, supabaseRestRequest } from './supabaseClient.ts';

export async function syncStoreWithSupabase<T>(tableName: string, items: T[], idKey: keyof T = 'id' as keyof T): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    for (const item of items) {
      const itemId = String(item[idKey] || '');
      if (!itemId) continue;
      await supabaseRestRequest(`/rest/v1/${tableName}?on_conflict=${String(idKey)}`, {
        method: 'POST',
        headers: {
          'Prefer': 'resolution=merge-duplicates'
        },
        body: JSON.stringify(item),
        useServiceRole: true,
      });
    }
  } catch (err) {
    console.warn(`Supabase sync warning for table ${tableName}:`, err instanceof Error ? err.message : err);
  }
}

export async function fetchStoreFromSupabase<T>(tableName: string): Promise<T[] | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const res = await supabaseRestRequest(`/rest/v1/${tableName}?select=*`, {
      method: 'GET',
      useServiceRole: true,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? (data as T[]) : null;
  } catch {
    return null;
  }
}
