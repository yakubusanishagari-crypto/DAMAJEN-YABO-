import type { GalleryItem, NewsArticle, Project } from '../src/types.ts';
import {
  getRecentPersistenceErrors,
  getSupabaseEnvConfig,
  inspectSupabaseServiceRoleConfig,
  isSupabaseAdminConfigured,
  normalizeSupabaseUrl,
  probeSupabaseEffectiveDbRole,
  recordPersistenceError,
  supabaseProbeTable,
  supabaseRestRequest,
  type PersistenceErrorRecord,
  type SupabaseEffectiveDbRoleProbe,
  type SupabaseKeyDiagnostics,
  type TableProbeResult,
} from './supabaseClient.ts';
import { listSupabaseVaultAssets } from './supabaseStorage.ts';

export { recordPersistenceError, getRecentPersistenceErrors, type PersistenceErrorRecord };

const ALL_AUTHORITATIVE_TABLES = [
  'portal_settings',
  'portal_backups',
  'admin_users',
  'auth_audit_logs',
  'blocked_ips',
  'news_articles',
  'projects',
  'gallery_items',
  'legislative_records',
  'empowerment_programs',
  'contact_submissions',
  'program_applications',
  'citizen_petitions',
  'application_drafts',
  'town_hall_topics',
  'town_hall_comments',
  'media_engagement',
  'media_comments',
  'site_analytics_daily',
  'site_analytics_events',
  'media_vault_assets',
  'elections',
  'political_parties',
  'candidates',
  'lgas',
  'wards',
  'polling_units',
  'polling_unit_agents',
  'agent_assignments',
  'agent_id_cards',
  'agent_card_verifications',
  'election_reports',
  'candidate_vote_scores',
  'ec8a_documents',
  'election_incidents',
  'notifications',
  'verification_records',
  'election_audit_logs',
  'recycle_bin_entries',
  'recycle_bin_audit_logs',
  'global_deleted_records',
] as const;

export interface StorageBucketProbe {
  bucket: 'portal-public-media' | 'media-vault';
  exists: boolean;
  isPublic: boolean | null;
  listOk: boolean;
  sampleObjectCount: number | null;
  error?: string;
}

export interface MediaLinkAuditSummary {
  totalReferences: number;
  resolvedCount: number;
  missingAssetIds: string[];
  vaultRowCount: number | null;
  vaultFetchError?: string;
}

export interface ServerPersistenceDiagnostics {
  timestamp: string;
  environment: {
    isVercel: boolean;
    hasSupabaseUrl: boolean;
    hasViteSupabaseUrl: boolean;
    hasAnonKey: boolean;
    hasViteAnonKey: boolean;
    hasServiceRoleKey: boolean;
    hasSessionSecret: boolean;
    configuredHost: string | null;
    serverUrlHost: string | null;
    viteUrlHost: string | null;
    envHostMismatch: boolean;
  };
  authContext: {
    keyConfig: SupabaseKeyDiagnostics;
    effectiveDbRoleProbe: SupabaseEffectiveDbRoleProbe;
  };
  hydration: {
    supabaseHydrated: boolean;
    lastHydrationError: string | null;
  };
  tables: TableProbeResult[];
  storageBuckets: StorageBucketProbe[];
  mediaLinkAudit: MediaLinkAuditSummary;
  recentErrors: PersistenceErrorRecord[];
}

function extractHost(urlStr: string): string | null {
  const normalized = normalizeSupabaseUrl(urlStr);
  if (!normalized) return null;
  try {
    return new URL(normalized).host;
  } catch {
    return null;
  }
}

async function probeStorageBuckets(): Promise<StorageBucketProbe[]> {
  const targets: Array<'portal-public-media' | 'media-vault'> = ['portal-public-media', 'media-vault'];
  if (!isSupabaseAdminConfigured()) {
    return targets.map((bucket) => ({
      bucket,
      exists: false,
      isPublic: null,
      listOk: false,
      sampleObjectCount: null,
      error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.',
    }));
  }

  let catalog: Array<{ id?: string; name?: string; public?: boolean }> = [];
  let catalogError: string | undefined;
  try {
    const res = await supabaseRestRequest('/storage/v1/bucket', {
      method: 'GET',
      useServiceRole: true,
    });
    if (res.ok) {
      const json = await res.json().catch(() => []);
      if (Array.isArray(json)) catalog = json as Array<{ id?: string; name?: string; public?: boolean }>;
    } else {
      const errText = await res.text().catch(() => '');
      catalogError = `Bucket list HTTP ${res.status}: ${errText.slice(0, 180)}`;
    }
  } catch (err) {
    catalogError = err instanceof Error ? err.message : 'Unable to query storage buckets.';
  }

  return Promise.all(
    targets.map(async (bucket) => {
      const found = catalog.find((b) => b.id === bucket || b.name === bucket);
      const exists = Boolean(found);
      const isPublic = found ? Boolean(found.public) : null;
      let listOk = false;
      let sampleObjectCount: number | null = null;
      let listError: string | undefined = catalogError;

      try {
        const listRes = await supabaseRestRequest(`/storage/v1/object/list/${bucket}`, {
          method: 'POST',
          body: JSON.stringify({ prefix: '', limit: 100 }),
          useServiceRole: true,
        });
        if (listRes.ok) {
          listOk = true;
          const items = await listRes.json().catch(() => []);
          sampleObjectCount = Array.isArray(items) ? items.length : 0;
          listError = undefined;
        } else {
          const t = await listRes.text().catch(() => '');
          listError = `Object list HTTP ${listRes.status}: ${t.slice(0, 180)}`;
        }
      } catch (err) {
        listError = err instanceof Error ? err.message : 'Failed to list bucket objects.';
      }

      return {
        bucket,
        exists,
        isPublic,
        listOk,
        sampleObjectCount,
        ...(listError ? { error: listError } : {}),
      };
    })
  );
}

function collectReferencedUploadIds(params: {
  news: NewsArticle[];
  projects: Project[];
  gallery: GalleryItem[];
}): string[] {
  const ids = new Set<string>();
  const pattern = /\/api\/files\/(upl_[a-zA-Z0-9_-]+)/g;
  const scan = (val: unknown) => {
    if (typeof val !== 'string' || !val) return;
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(val)) !== null) {
      ids.add(m[1]);
    }
  };

  for (const item of params.news) {
    scan(item.imageUrl);
  }
  for (const item of params.projects) {
    for (const img of item.images || []) scan(img);
  }
  for (const item of params.gallery) {
    scan(item.imageUrl);
    if (item.videoUrl) scan(item.videoUrl);
  }
  return Array.from(ids);
}

export async function runServerPersistenceDiagnostics(context: {
  news: NewsArticle[];
  projects: Project[];
  gallery: GalleryItem[];
  hydrated: boolean;
  lastHydrationError: string | null;
}): Promise<ServerPersistenceDiagnostics> {
  const cfg = getSupabaseEnvConfig();
  const serverUrlHost = extractHost(process.env.SUPABASE_URL || '');
  const viteUrlHost = extractHost(process.env.VITE_SUPABASE_URL || '');
  const configuredHost = extractHost(cfg.url);
  const envHostMismatch = Boolean(serverUrlHost && viteUrlHost && serverUrlHost !== viteUrlHost);

  const keyConfig = inspectSupabaseServiceRoleConfig();

  const [tables, storageBuckets, vaultAudit, effectiveDbRoleProbe] = await Promise.all([
    Promise.all(ALL_AUTHORITATIVE_TABLES.map((t) => supabaseProbeTable(t))),
    probeStorageBuckets(),
    (async (): Promise<{ rows: Array<Record<string, unknown>> | null; error?: string }> => {
      if (!isSupabaseAdminConfigured()) {
        return { rows: null, error: keyConfig.issueReason || 'SUPABASE_SERVICE_ROLE_KEY is not configured.' };
      }
      try {
        const rows = await listSupabaseVaultAssets();
        return { rows };
      } catch (err) {
        return {
          rows: null,
          error: err instanceof Error ? err.message : 'Unable to fetch media_vault_assets.',
        };
      }
    })(),
    probeSupabaseEffectiveDbRole(),
  ]);

  const referencedIds = collectReferencedUploadIds(context);
  const knownIds = new Set<string>(
    (vaultAudit.rows || []).map((r) => String(r.id || '')).filter(Boolean)
  );
  const missingAssetIds = vaultAudit.rows
    ? referencedIds.filter((id) => !knownIds.has(id))
    : [];

  return {
    timestamp: new Date().toISOString(),
    environment: {
      isVercel: Boolean(process.env.VERCEL),
      hasSupabaseUrl: Boolean((process.env.SUPABASE_URL || '').trim()),
      hasViteSupabaseUrl: Boolean((process.env.VITE_SUPABASE_URL || '').trim()),
      hasAnonKey: Boolean((process.env.SUPABASE_ANON_KEY || '').trim()),
      hasViteAnonKey: Boolean((process.env.VITE_SUPABASE_ANON_KEY || '').trim()),
      hasServiceRoleKey: Boolean((process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()),
      hasSessionSecret: Boolean((process.env.SESSION_SECRET || process.env.JWT_SECRET || '').trim()),
      configuredHost,
      serverUrlHost,
      viteUrlHost,
      envHostMismatch,
    },
    authContext: {
      keyConfig,
      effectiveDbRoleProbe,
    },
    hydration: {
      supabaseHydrated: context.hydrated,
      lastHydrationError: context.lastHydrationError,
    },
    tables,
    storageBuckets,
    mediaLinkAudit: {
      totalReferences: referencedIds.length,
      resolvedCount: vaultAudit.rows ? referencedIds.length - missingAssetIds.length : 0,
      missingAssetIds,
      vaultRowCount: vaultAudit.rows ? vaultAudit.rows.length : null,
      ...(vaultAudit.error ? { vaultFetchError: vaultAudit.error } : {}),
    },
    recentErrors: getRecentPersistenceErrors(),
  };
}
