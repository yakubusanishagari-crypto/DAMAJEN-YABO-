import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import {
  CLEANUP_BACKUP_TABLE,
  CLEANUP_BUCKET,
  CLEANUP_METADATA_TABLE,
  CleanupConfigError,
  EXPECTED_BACKUP_RECORD_COUNT,
  executeOrphanedAgentMediaCleanup,
  getCleanupConfigurationStatus,
  previewOrphanedAgentMediaCleanup,
  validateCleanupCandidatePath,
  verifyOrphanedAgentMediaCleanup,
} from '../server/orphanedMediaCleanup.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const INITIAL_ADMIN_PASS = 'InitCleanupTest#2026';

interface BackupSeedRow {
  id: string;
  storage_bucket: string;
  storage_path: string;
}

describe('Supabase Orphaned Agent Media Storage Cleanup System', () => {
  let server: http.Server;
  let baseUrl = '';
  let tmpDir = '';
  let chiefToken = '';
  let managerToken = '';

  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  const mockTables = new Map<string, Array<Record<string, unknown>>>();
  const mockStorageObjects = new Set<string>();
  const failStorageDeletePaths = new Set<string>();
  const failStorageInfoPaths = new Set<string>();
  const attemptedBackupMutations: string[] = [];
  let artificialDeleteDelayMs = 0;

  function make19BackupRows(): BackupSeedRow[] {
    const rows: BackupSeedRow[] = [];
    for (let i = 1; i <= EXPECTED_BACKUP_RECORD_COUNT; i++) {
      const padded = String(i).padStart(2, '0');
      rows.push({
        id: `orphan-asset-${padded}`,
        storage_bucket: CLEANUP_BUCKET,
        storage_path: `agents/orphaned/2026/agent-file-${padded}.jpg`,
      });
    }
    return rows;
  }

  function storageKey(bucket: string, storagePath: string): string {
    return `${bucket}/${storagePath}`;
  }

  function resetMockWorld(backupRows: BackupSeedRow[] = make19BackupRows()) {
    const preservedAdmins = mockTables.get('admin_users') ?? [];
    const preservedAudit = mockTables.get('auth_audit_logs') ?? [];
    mockTables.clear();
    mockStorageObjects.clear();
    failStorageDeletePaths.clear();
    failStorageInfoPaths.clear();
    attemptedBackupMutations.length = 0;
    artificialDeleteDelayMs = 0;

    const emptyTables = [
      'portal_settings',
      'admin_users',
      'auth_audit_logs',
      'blocked_ips',
      'polling_unit_agents',
      'agent_id_cards',
      'election_reports',
      'ec8a_documents',
      'legislative_records',
      'empowerment_programs',
      'news_articles',
      'gallery_items',
      'program_applications',
      'political_parties',
      'recycle_bin_entries',
      'recycle_bin_audit_logs',
    ];
    for (const t of emptyTables) {
      mockTables.set(t, []);
    }
    mockTables.set('admin_users', preservedAdmins);
    mockTables.set('auth_audit_logs', preservedAudit);

    mockTables.set(
      CLEANUP_BACKUP_TABLE,
      backupRows.map((r) => ({ ...r }))
    );

    const metadataRows: Array<Record<string, unknown>> = backupRows.map((r) => ({
      id: r.id,
      storage_bucket: r.storage_bucket,
      storage_path: r.storage_path,
      cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/${r.storage_bucket}/${r.storage_path}`,
      owner_agent_id: null,
      original_name: path.basename(r.storage_path),
      category: 'agent-upload',
      folder: 'Agents',
      size_bytes: 12345,
      created_at: '2026-12-01T00:00:00.000Z',
    }));

    // Unrelated protected portal & citizen media that MUST NEVER be touched
    const unrelatedAssets = [
      {
        id: 'protected-gallery-1',
        storage_bucket: CLEANUP_BUCKET,
        storage_path: 'admin-gallery/rally-photo.jpg',
        cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/admin-gallery/rally-photo.jpg`,
      },
      {
        id: 'protected-news-1',
        storage_bucket: CLEANUP_BUCKET,
        storage_path: 'admin-news/press-cover.jpg',
        cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/admin-news/press-cover.jpg`,
      },
      {
        id: 'protected-project-1',
        storage_bucket: CLEANUP_BUCKET,
        storage_path: 'admin-project/road-project.jpg',
        cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/admin-project/road-project.jpg`,
      },
      {
        id: 'protected-dossier-1',
        storage_bucket: CLEANUP_BUCKET,
        storage_path: 'citizens/citizen-dossiers/citizen-01.pdf',
        cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/citizens/citizen-dossiers/citizen-01.pdf`,
      },
      {
        id: 'protected-legislative-1',
        storage_bucket: CLEANUP_BUCKET,
        storage_path: 'legislative-docs/bill-101.pdf',
        cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/legislative-docs/bill-101.pdf`,
      },
      {
        id: 'protected-public-1',
        storage_bucket: 'portal-public-media',
        storage_path: 'hero/banner.webp',
        cloud_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/public/portal-public-media/hero/banner.webp`,
      },
    ];
    for (const asset of unrelatedAssets) {
      metadataRows.push({
        ...asset,
        owner_agent_id: null,
        original_name: path.basename(asset.storage_path),
        category: 'protected',
        folder: 'Protected',
        size_bytes: 54321,
        created_at: '2026-11-01T00:00:00.000Z',
      });
      mockStorageObjects.add(storageKey(asset.storage_bucket, asset.storage_path));
    }

    mockTables.set(CLEANUP_METADATA_TABLE, metadataRows);
    for (const r of backupRows) {
      mockStorageObjects.add(storageKey(r.storage_bucket, r.storage_path));
    }
  }

  function jsonRes(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function installMockFetch() {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }

      const url = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();

      // PostgREST /rest/v1/<table>
      if (url.pathname.startsWith('/rest/v1/')) {
        const table = url.pathname.slice('/rest/v1/'.length);
        if (table === CLEANUP_BACKUP_TABLE && method !== 'GET') {
          attemptedBackupMutations.push(`${method} ${url.pathname}${url.search}`);
          return jsonRes({ message: 'Backup table is immutable!' }, 403);
        }

        const rows = mockTables.get(table);
        if (!rows) {
          if (method === 'GET') return jsonRes([], 200);
          return jsonRes({ code: 'PGRST205', message: `Table ${table} not found` }, 404);
        }

        if (method === 'GET') {
          const filtered = rows.filter((row) => {
            for (const [k, v] of url.searchParams.entries()) {
              if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
              if (v.startsWith('eq.')) {
                const expected = decodeURIComponent(v.slice(3));
                const actual = row[k] === null || row[k] === undefined ? '' : String(row[k]);
                if (actual !== expected) return false;
              }
            }
            return true;
          });
          const limit = Number(url.searchParams.get('limit') || filtered.length || 1000);
          const offset = Number(url.searchParams.get('offset') || 0);
          const sliced = filtered.slice(offset, offset + limit);
          return jsonRes(sliced, 200);
        }

        if (method === 'POST') {
          const bodyText = typeof init?.body === 'string' ? init.body : '';
          const payload = bodyText ? JSON.parse(bodyText) : {};
          const incoming = Array.isArray(payload) ? payload : [payload];
          const onConflict = url.searchParams.get('on_conflict');
          for (const rec of incoming) {
            if (onConflict) {
              const existingIdx = rows.findIndex((r) => String(r[onConflict]) === String(rec[onConflict]));
              if (existingIdx >= 0) {
                rows[existingIdx] = { ...rows[existingIdx], ...rec };
                continue;
              }
            }
            rows.push(rec);
          }
          return jsonRes(incoming, 201);
        }

        if (method === 'DELETE') {
          const idParam = url.searchParams.get('id');
          if (!idParam || !idParam.startsWith('eq.')) {
            return jsonRes({ message: 'Missing eq filter on delete' }, 400);
          }
          const targetId = decodeURIComponent(idParam.slice(3));
          const remaining = rows.filter((r) => String(r.id) !== targetId);
          mockTables.set(table, remaining);
          return new Response(null, { status: 204 });
        }
      }

      // Supabase Storage info
      if (url.pathname.startsWith('/storage/v1/object/info/')) {
        const rawRest = url.pathname.slice('/storage/v1/object/info/'.length);
        const firstSlash = rawRest.indexOf('/');
        const bucket = rawRest.slice(0, firstSlash);
        const objectPath = rawRest
          .slice(firstSlash + 1)
          .split('/')
          .map((s) => decodeURIComponent(s))
          .join('/');
        if (failStorageInfoPaths.has(objectPath)) {
          return jsonRes({ message: 'Simulated Storage 500 error' }, 500);
        }
        const key = storageKey(bucket, objectPath);
        if (mockStorageObjects.has(key)) {
          return jsonRes({ size: 12345, content_type: 'image/jpeg' }, 200);
        }
        return jsonRes({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 404);
      }

      // Supabase Storage list
      if (url.pathname.startsWith('/storage/v1/object/list/')) {
        const bucket = url.pathname.slice('/storage/v1/object/list/'.length);
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
        const prefix = String(body.prefix || '');
        const search = String(body.search || '');
        const matches: Array<{ name: string; metadata: { size: number; mimetype: string } }> = [];
        const bucketPrefix = `${bucket}/`;
        for (const fullKey of mockStorageObjects) {
          if (!fullKey.startsWith(bucketPrefix)) continue;
          const rel = fullKey.slice(bucketPrefix.length);
          const lastSlash = rel.lastIndexOf('/');
          const itemPrefix = lastSlash > 0 ? rel.slice(0, lastSlash) : '';
          const itemName = lastSlash > 0 ? rel.slice(lastSlash + 1) : rel;
          if (itemPrefix === prefix && (!search || itemName.includes(search))) {
            matches.push({ name: itemName, metadata: { size: 12345, mimetype: 'image/jpeg' } });
          }
        }
        return jsonRes(matches, 200);
      }

      // Supabase Storage DELETE exact object
      if (url.pathname.startsWith('/storage/v1/object/') && method === 'DELETE') {
        const rawRest = url.pathname.slice('/storage/v1/object/'.length);
        const firstSlash = rawRest.indexOf('/');
        const bucket = rawRest.slice(0, firstSlash);
        const objectPath = rawRest
          .slice(firstSlash + 1)
          .split('/')
          .map((s) => decodeURIComponent(s))
          .join('/');

        if (artificialDeleteDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, artificialDeleteDelayMs));
        }
        if (failStorageDeletePaths.has(objectPath)) {
          return jsonRes({ error: 'internal_error', message: 'Simulated Storage delete failure' }, 500);
        }
        const key = storageKey(bucket, objectPath);
        if (!mockStorageObjects.has(key)) {
          return jsonRes({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 404);
        }
        mockStorageObjects.delete(key);
        return jsonRes({ message: 'Successfully deleted' }, 200);
      }

      return jsonRes({ message: `Unhandled mock request: ${method} ${url.pathname}` }, 500);
    }) as typeof fetch;
  }

  async function loginAdmin(email: string, password: string, rotateTo?: string): Promise<string> {
    const res = await origFetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe: false }),
    });
    assert.equal(res.status, 200, `Expected 200 login for ${email}, got ${res.status}`);
    const body = (await res.json()) as { token: string; requiresPasswordChange?: boolean };
    let tok = body.token;
    if (body.requiresPasswordChange && rotateTo) {
      const changeRes = await origFetch(`${baseUrl}/api/admin/auth/complete-first-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({ newPassword: rotateTo, confirmPassword: rotateTo }),
      });
      assert.equal(changeRes.status, 200, `Expected 200 complete-first-login for ${email}`);
      tok = ((await changeRes.json()) as { token: string }).token;
    }
    return tok;
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-cleanup-test-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = 'mock-anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-test';
    process.env.ADMIN_EMAIL = 'yakubusanishagari@gmail.com';
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;
    process.env.VERCEL = '';

    resetMockWorld();
    installMockFetch();

    const app = createApiApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    chiefToken = await loginAdmin(
      'yakubusanishagari@gmail.com',
      INITIAL_ADMIN_PASS,
      'RotatedChiefCleanup#2026!'
    );

    const createManagerRes = await origFetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${chiefToken}`,
      },
      body: JSON.stringify({
        name: 'Content Manager Test',
        email: 'manager.cleanup.test@danmajeyabo.gov.ng',
        role: 'Content Manager',
        initialPassword: 'ManagerInitPass#2026!',
      }),
    });
    assert.equal(createManagerRes.status, 201);
    managerToken = await loginAdmin(
      'manager.cleanup.test@danmajeyabo.gov.ng',
      'ManagerInitPass#2026!',
      'ManagerRotatedPass#2026!'
    );
  });

  beforeEach(() => {
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-test';
    resetMockWorld();
  });

  after(async () => {
    globalThis.fetch = origFetch;
    process.env = { ...origEnv };
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('validateCleanupCandidatePath blocks wrong buckets, traversal, wildcards, and protected prefixes', () => {
    assert.equal(validateCleanupCandidatePath('media-vault', 'agents/orphaned/a.jpg').ok, true);
    assert.equal(validateCleanupCandidatePath('portal-public-media', 'agents/orphaned/a.jpg').reason, 'WRONG_BUCKET');
    assert.equal(validateCleanupCandidatePath('media-vault', '').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', '/agents/a.jpg').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'agents/').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'agents/../secret.jpg').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'agents/*').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'agents/foo?.jpg').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'agents/%2e%2e/secret.jpg').reason, 'INVALID_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'admin-gallery/photo.jpg').reason, 'PROTECTED_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'admin-news/cover.jpg').reason, 'PROTECTED_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'admin-project/bridge.jpg').reason, 'PROTECTED_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'citizens/citizen-dossiers/doc.pdf').reason, 'PROTECTED_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'legislative-docs/bill.pdf').reason, 'PROTECTED_PATH');
    assert.equal(validateCleanupCandidatePath('media-vault', 'public/logo.png').reason, 'PROTECTED_PATH');
  });

  test('enforces strict Chief Administrator authentication and RBAC on all endpoints', async () => {
    const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/admin/cleanup-orphaned-agent-media/status' },
      { method: 'GET', path: '/api/admin/cleanup-orphaned-agent-media/preview' },
      { method: 'POST', path: '/api/admin/cleanup-orphaned-agent-media', body: { confirm: true } },
      { method: 'POST', path: '/api/admin/cleanup-orphaned-agent-media/verify' },
    ];

    for (const ep of endpoints) {
      const unauth = await origFetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(unauth.status, 401, `Unauthenticated ${ep.method} ${ep.path} must return 401`);

      const nonChief = await origFetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${managerToken}`,
        },
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(nonChief.status, 403, `Content Manager ${ep.method} ${ep.path} must return 403`);
    }
  });

  test('fails closed with 503 when SUPABASE_SERVICE_ROLE_KEY is missing', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const cfg = getCleanupConfigurationStatus();
    assert.equal(cfg.configured, false);
    assert.equal(cfg.serviceRoleConfigured, false);

    await assert.rejects(
      () => previewOrphanedAgentMediaCleanup(),
      (err: unknown) => err instanceof CleanupConfigError && err.statusCode === 503
    );
    await assert.rejects(
      () =>
        executeOrphanedAgentMediaCleanup({
          confirm: true,
          actorEmail: 'chief@test.local',
          actorRole: 'Chief Administrator',
        }),
      (err: unknown) => err instanceof CleanupConfigError && err.statusCode === 503
    );
    await assert.rejects(
      () => verifyOrphanedAgentMediaCleanup(),
      (err: unknown) => err instanceof CleanupConfigError && err.statusCode === 503
    );

    const previewRes = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media/preview`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.ok(previewRes.status === 503 || previewRes.status === 401);

    const execRes = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true }),
    });
    assert.ok(execRes.status === 503 || execRes.status === 401);
  });

  test('preview inspects exact 19 records without deleting anything', async () => {
    const res = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media/preview`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as Record<string, any>;
    assert.equal(data.totalBackupRecords, 19);
    assert.equal(data.eligibleToDeleteCount, 19);
    assert.equal(data.readyCount, 19);
    assert.equal(data.blockedCount, 0);
    assert.equal(data.errorCount, 0);

    // Nothing was deleted
    assert.equal(mockStorageObjects.size, 19 + 6);
    assert.equal(mockTables.get(CLEANUP_METADATA_TABLE)!.length, 19 + 6);
    assert.equal(attemptedBackupMutations.length, 0);
  });

  test('rejects unconfirmed requests and IDs not present in backup table', async () => {
    const noConfirm = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ ids: ['orphan-asset-01'] }),
    });
    assert.equal(noConfirm.status, 400);

    const unknownId = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true, ids: ['protected-gallery-1'] }),
    });
    assert.equal(unknownId.status, 400);

    assert.equal(mockStorageObjects.size, 19 + 6);
  });

  test('blocks protected paths, wrong buckets, and actively referenced media records', async () => {
    const customRows = make19BackupRows();
    customRows[0] = {
      id: 'orphan-asset-01',
      storage_bucket: 'portal-public-media',
      storage_path: 'agents/orphaned/2026/agent-file-01.jpg',
    };
    customRows[1] = {
      id: 'orphan-asset-02',
      storage_bucket: CLEANUP_BUCKET,
      storage_path: 'admin-gallery/should-never-delete.jpg',
    };
    resetMockWorld(customRows);

    // Make orphan-asset-03 actively referenced by another metadata row
    mockTables.get(CLEANUP_METADATA_TABLE)!.push({
      id: 'active-duplicate-ref',
      storage_bucket: CLEANUP_BUCKET,
      storage_path: 'agents/orphaned/2026/agent-file-03.jpg',
      cloud_url: null,
      owner_agent_id: null,
    });
    // Make orphan-asset-04 referenced by an active election report
    mockTables.get('election_reports')!.push({
      id: 'report-1',
      ec8a_photo_url: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/agents/orphaned/2026/agent-file-04.jpg`,
    });

    const execRes = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(execRes.status, 200);
    const result = (await execRes.json()) as Record<string, any>;

    assert.equal(result.blockedDeletions, 4);
    assert.equal(result.filesSuccessfullyDeleted, 15);
    assert.equal(result.metadataSuccessfullyDeleted, 15);
    assert.equal(result.remainingFiles, 4);

    // All 4 blocked objects still exist in storage
    assert.equal(mockStorageObjects.has('portal-public-media/agents/orphaned/2026/agent-file-01.jpg'), true);
    assert.equal(mockStorageObjects.has('media-vault/admin-gallery/should-never-delete.jpg'), true);
    assert.equal(mockStorageObjects.has('media-vault/agents/orphaned/2026/agent-file-03.jpg'), true);
    assert.equal(mockStorageObjects.has('media-vault/agents/orphaned/2026/agent-file-04.jpg'), true);
    assert.equal(attemptedBackupMutations.length, 0);
  });

  test('preserves metadata on partial Storage failure, supports retry, handles already-missing, and passes verify', async () => {
    // Item 05 fails Storage delete initially; Item 06 is already missing in Storage
    failStorageDeletePaths.add('agents/orphaned/2026/agent-file-05.jpg');
    mockStorageObjects.delete('media-vault/agents/orphaned/2026/agent-file-06.jpg');

    const run1Res = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(run1Res.status, 200);
    const run1 = (await run1Res.json()) as Record<string, any>;

    assert.equal(run1.filesSuccessfullyDeleted, 17);
    assert.equal(run1.filesAlreadyMissing, 1);
    assert.equal(run1.metadataSuccessfullyDeleted, 18);
    assert.equal(run1.failedDeletions, 1);
    assert.equal(run1.remainingFiles, 1);
    assert.deepEqual(run1.failedIds, ['orphan-asset-05']);

    // Crucial: metadata row for failed item 05 MUST still exist
    const metaAfterRun1 = mockTables.get(CLEANUP_METADATA_TABLE)!;
    assert.ok(metaAfterRun1.some((r) => r.id === 'orphan-asset-05'));
    assert.ok(!metaAfterRun1.some((r) => r.id === 'orphan-asset-06'));

    // Item 06 status accurately reports ALREADY_MISSING_CLEANED
    const item06 = run1.items.find((i: any) => i.id === 'orphan-asset-06');
    assert.equal(item06.status, 'ALREADY_MISSING_CLEANED');

    // Now Storage recovers — retry ONLY failed item 05
    failStorageDeletePaths.delete('agents/orphaned/2026/agent-file-05.jpg');
    const retryRes = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true, isRetry: true, ids: run1.failedIds }),
    });
    assert.equal(retryRes.status, 200);
    const retry = (await retryRes.json()) as Record<string, any>;
    assert.equal(retry.failedDeletions, 0);
    assert.equal(retry.remainingFiles, 0);
    assert.equal(retry.filesSuccessfullyDeleted, 18);
    assert.equal(retry.metadataSuccessfullyDeleted, 19);

    // Final verification check (A–D)
    const verifyRes = await origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(verifyRes.status, 200);
    const verify = (await verifyRes.json()) as Record<string, any>;
    assert.equal(verify.verified, true);
    assert.equal(verify.backupRecordCount, 19);
    assert.equal(verify.storageRemainingCount, 0);
    assert.equal(verify.storageErrorCount, 0);
    assert.equal(verify.metadataRemainingCount, 0);
    assert.equal(verify.unrelatedMediaPreservedCount, 6);

    // Backup table was never mutated
    assert.equal(mockTables.get(CLEANUP_BACKUP_TABLE)!.length, 19);
    assert.equal(attemptedBackupMutations.length, 0);

    // All 6 protected media items remain untouched in Storage
    assert.equal(mockStorageObjects.size, 6);
    assert.ok(mockStorageObjects.has('media-vault/admin-gallery/rally-photo.jpg'));
    assert.ok(mockStorageObjects.has('media-vault/admin-news/press-cover.jpg'));
    assert.ok(mockStorageObjects.has('media-vault/admin-project/road-project.jpg'));
    assert.ok(mockStorageObjects.has('media-vault/citizens/citizen-dossiers/citizen-01.pdf'));
    assert.ok(mockStorageObjects.has('media-vault/legislative-docs/bill-101.pdf'));
    assert.ok(mockStorageObjects.has('portal-public-media/hero/banner.webp'));
  });

  test('prevents duplicate concurrent cleanup executions with HTTP 409', async () => {
    artificialDeleteDelayMs = 40;
    const req1 = origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true, ids: ['orphan-asset-01', 'orphan-asset-02'] }),
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    const req2 = origFetch(`${baseUrl}/api/admin/cleanup-orphaned-agent-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ confirm: true, ids: ['orphan-asset-03'] }),
    });

    const [res1, res2] = await Promise.all([req1, req2]);
    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
  });
});
