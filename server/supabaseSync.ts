import { getSupabaseEnvConfig, isSupabaseConfigured, supabaseRestRequest } from './supabaseClient.ts';

export async function syncStoreWithSupabase<T>(tableName: string, items: T[], idKey: keyof T = 'id' as keyof T): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    for (const item of items) {
      const itemId = String(item[idKey] || '');
      if (!itemId) continue;
      const snakeItem = toSnakeCaseRecord(item as Record<string, unknown>);
      await supabaseRestRequest(`/rest/v1/${tableName}?on_conflict=${String(idKey)}`, {
        method: 'POST',
        headers: {
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify(snakeItem),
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
    const data = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(data)) return null;
    return data.map((row) => toCamelCaseRecord(row) as unknown as T);
  } catch {
    return null;
  }
}

function toSnakeCaseRecord(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    const snakeKey = k.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    out[snakeKey] = v;
  }
  return out;
}

function toCamelCaseRecord(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    const camelKey = k.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
    out[camelKey] = v;
  }
  return out;
}
