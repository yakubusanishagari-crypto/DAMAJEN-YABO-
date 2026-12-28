import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { extractUploadIdFromUrl, resetVaultInitFlagForTests } from '../server/uploads.ts';
import { OFFICIAL_LGAS_CATALOG, OFFICIAL_WARDS_CATALOG } from '../shared/constituency.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const INITIAL_ADMIN_PASS = 'InitTestPass#2026';
const ROTATED_CHIEF_PASS = 'RotatedChiefPass#2026!';

const ALL_TABLES = [
  'portal_settings',
  'admin_users',
  'auth_audit_logs',
  'blocked_ips',
  'site_analytics_daily',
  'projects',
  'legislative_records',
  'empowerment_programs',
  'application_drafts',
  'program_applications',
  'citizen_petitions',
  'news_articles',
  'gallery_items',
  'contact_submissions',
  'town_hall_topics',
  'town_hall_comments',
  'media_comments',
  'media_engagement',
  'media_vault_assets',
  'portal_backups',
  'elections',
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
];

function parseFilterValues(rawVal: string): { op: 'eq' | 'in'; values: string[] } {
  if (rawVal.startsWith('eq.')) {
    return { op: 'eq', values: [rawVal.slice(3)] };
  }
  if (rawVal.startsWith('in.(') && rawVal.endsWith(')')) {
    const inner = rawVal.slice(4, -1);
    const items = inner
      .split(',')
      .map((s) => s.trim().replace(/^"(.*)"$/, '$1'))
      .filter(Boolean);
    return { op: 'in', values: items };
  }
  return { op: 'eq', values: [rawVal] };
}

function rowMatchesUrlFilters(row: Record<string, unknown>, params: URLSearchParams): boolean {
  for (const [k, v] of params.entries()) {
    if (k === 'select' || k === 'order' || k === 'limit' || k === 'offset' || k === 'on_conflict') {
      continue;
    }
    const filter = parseFilterValues(v);
    const cell = row[k] === null || row[k] === undefined ? '' : String(row[k]);
    if (!filter.values.includes(cell)) return false;
  }
  return true;
}

describe('Delete Cascade, Fail-Closed Error Semantics & Authorization Security Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let tmpDir = '';
  let chiefToken = '';

  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  const mockTables = new Map<string, Array<Record<string, unknown>>>();
  const mockAuthUsers = new Map<string, Record<string, unknown>>();
  const mockStorageObjects = new Set<string>();
  const deniedDeleteTables = new Set<string>();

  function resetMockDb() {
    mockTables.clear();
    for (const t of ALL_TABLES) {
      mockTables.set(t, []);
    }
    mockTables.set('elections', [
      {
        id: 'elec-2026-yabo-shagari',
        title: '2026 House of Representatives Election',
        year: 2026,
        status: 'ONGOING',
        constituency: 'Yabo / Shagari Federal Constituency',
      },
    ]);
    mockTables.set(
      'lgas',
      OFFICIAL_LGAS_CATALOG.map((l) => ({ id: l.id, name: l.name, state: l.state || 'Sokoto', code: l.code }))
    );
    mockTables.set(
      'wards',
      OFFICIAL_WARDS_CATALOG.map((w) => ({
        id: w.id,
        lga_id: w.lgaId,
        lga_name: w.lgaName,
        name: w.name,
        code: w.code,
      }))
    );
    mockTables.set('polling_units', [
      {
        id: 'pu-33-23-01-001',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-1',
        name: 'SHIYAR MAGAJI M.P.S',
        code: '33-23-01-001',
      },
      {
        id: 'pu-33-14-01-001',
        lga_id: 'lga-shagari',
        ward_id: 'ward-shagari-6',
        name: 'JAREDI SHIYAR MAJIKIRA - M.P.S',
        code: '33-14-01-001',
      },
    ]);
    mockAuthUsers.clear();
    mockStorageObjects.clear();
    deniedDeleteTables.clear();
  }

  async function loginAdmin(email: string, password: string, rotateTo?: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe: false }),
    });
    assert.strictEqual(res.status, 200, `Expected 200 login for ${email}, got ${res.status}`);
    const body = (await res.json()) as { token: string; requiresPasswordChange?: boolean };
    let tok = body.token;
    if (body.requiresPasswordChange && rotateTo) {
      const changeRes = await fetch(`${baseUrl}/api/admin/auth/complete-first-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          newPassword: rotateTo,
          confirmPassword: rotateTo,
        }),
      });
      assert.strictEqual(changeRes.status, 200, `Expected 200 complete-first-login for ${email}`);
      tok = ((await changeRes.json()) as { token: string }).token;
    }
    return tok;
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-delete-cascade-'));
    resetMockDb();

    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.VITE_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = 'mock-anon-key-test';
    process.env.VITE_SUPABASE_ANON_KEY = 'mock-anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-test';
    process.env.SUPABASE_STORAGE_BUCKET = 'portal-media';
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }
      const parsed = new URL(urlStr);
      const pathname = parsed.pathname;
      const method = (init?.method || 'GET').toUpperCase();

      // Supabase Storage object list route (for recursive prefix sweeps)
      if (pathname.startsWith('/storage/v1/object/list/')) {
        const bucket = pathname.replace('/storage/v1/object/list/', '');
        const body = init?.body ? (JSON.parse(String(init.body)) as { prefix?: string }) : {};
        const rawPrefix = String(body.prefix || '').replace(/^\/+/, '');
        const normalizedPrefix = rawPrefix && !rawPrefix.endsWith('/') ? `${rawPrefix}/` : rawPrefix;
        const fullPrefix = `${bucket}/${normalizedPrefix}`;
        const entries: Array<{ name: string; id: string | null }> = [];
        const seenDirs = new Set<string>();
        for (const objKey of mockStorageObjects) {
          if (!objKey.startsWith(fullPrefix)) continue;
          const rest = objKey.slice(fullPrefix.length);
          if (!rest) continue;
          const slashIdx = rest.indexOf('/');
          if (slashIdx === -1) {
            entries.push({ name: rest, id: `obj-${rest}` });
          } else {
            const dir = rest.slice(0, slashIdx);
            if (!seenDirs.has(dir)) {
              seenDirs.add(dir);
              entries.push({ name: dir, id: null });
            }
          }
        }
        return new Response(JSON.stringify(entries), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Supabase Storage object routes
      if (pathname.startsWith('/storage/v1/object/')) {
        if (method === 'POST' || method === 'PUT') {
          mockStorageObjects.add(pathname.replace('/storage/v1/object/', ''));
          return new Response(JSON.stringify({ Key: pathname }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'DELETE') {
          const objectPath = pathname.replace('/storage/v1/object/', '');
          if (pathname === '/storage/v1/object/portal-media' && init?.body) {
            const parsedBody = JSON.parse(String(init.body)) as { prefixes?: string[] };
            for (const p of parsedBody.prefixes || []) {
              mockStorageObjects.delete(`portal-media/${p}`);
            }
            return new Response(JSON.stringify([]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const bucketPrefixMatch = pathname.match(/^\/storage\/v1\/object\/([^/]+)$/);
          if (bucketPrefixMatch && init?.body) {
            const bucketName = bucketPrefixMatch[1];
            const parsedBody = JSON.parse(String(init.body)) as { prefixes?: string[] };
            for (const p of parsedBody.prefixes || []) {
              mockStorageObjects.delete(`${bucketName}/${p}`);
            }
            return new Response(JSON.stringify([]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          mockStorageObjects.delete(objectPath);
          return new Response(JSON.stringify({ message: 'Deleted' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'GET' || method === 'HEAD') {
          return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
        }
      }
      if (pathname.startsWith('/storage/v1/bucket')) {
        return new Response(JSON.stringify([{ name: 'portal-media', public: true }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Supabase Auth routes
      if (pathname.startsWith('/auth/v1/admin/users')) {
        if (method === 'DELETE') {
          const uid = decodeURIComponent(pathname.split('/').pop() || '');
          mockAuthUsers.delete(uid);
          return new Response(JSON.stringify({ deleted: true }), { status: 200 });
        }
        if (method === 'POST') {
          const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          const uid = `uid-${Math.random().toString(36).slice(2, 10)}`;
          const rec = { id: uid, ...body };
          mockAuthUsers.set(uid, rec);
          return new Response(JSON.stringify({ user: rec, ...rec }), { status: 200 });
        }
        return new Response(JSON.stringify({ users: Array.from(mockAuthUsers.values()) }), { status: 200 });
      }
      if (pathname.startsWith('/auth/v1/')) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
      }

      // Supabase PostgREST table routes (strictly guards against nonexistent schema columns!)
      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.replace('/rest/v1/', '').split('/')[0];
        const forbiddenColsByTable: Record<string, string[]> = {
          election_reports: ['link_id'],
          election_incidents: ['link_id', 'link_token'],
          polling_unit_agents: ['token'],
        };
        const forbidden = forbiddenColsByTable[table] || [];
        const selectParam = parsed.searchParams.get('select') || '';
        const selectedCols = selectParam
          ? selectParam.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
        for (const badCol of forbidden) {
          if (parsed.searchParams.has(badCol) || selectedCols.includes(badCol)) {
            return new Response(
              JSON.stringify({
                code: '42703',
                message: `column ${table}.${badCol} does not exist`,
              }),
              {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
              }
            );
          }
        }
        const rows = mockTables.get(table) || [];
        if (method === 'GET' || method === 'HEAD') {
          const matched = rows.filter((r) => rowMatchesUrlFilters(r, parsed.searchParams));
          return new Response(method === 'HEAD' ? null : JSON.stringify(matched), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'POST' || method === 'PATCH') {
          const payload = init?.body ? JSON.parse(String(init.body)) : [];
          const incoming = Array.isArray(payload) ? payload : [payload];
          if (method === 'PATCH') {
            for (const row of rows) {
              if (rowMatchesUrlFilters(row, parsed.searchParams)) {
                Object.assign(row, incoming[0] || {});
              }
            }
          } else {
            const pkCol =
              table === 'agent_card_verifications'
                ? 'token'
                : table === 'portal_settings'
                ? 'key'
                : table === 'application_drafts'
                ? 'draft_key'
                : 'id';
            for (const item of incoming) {
              const idx = item[pkCol] ? rows.findIndex((r) => r[pkCol] === item[pkCol]) : -1;
              if (idx >= 0) {
                rows[idx] = { ...rows[idx], ...item };
              } else {
                rows.push({ ...item });
              }
            }
            mockTables.set(table, rows);
          }
          return new Response(JSON.stringify(incoming), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'DELETE') {
          if (deniedDeleteTables.has(table)) {
            return new Response(
              JSON.stringify({
                code: '42501',
                message: `permission denied for table ${table}`,
                details: 'Simulated missing service_role DELETE grant',
                hint: 'Run migration 0013_delete_cascade_and_permissions_fix.sql',
              }),
              {
                status: 403,
                headers: { 'Content-Type': 'application/json' },
              }
            );
          }
          const remaining = rows.filter((r) => !rowMatchesUrlFilters(r, parsed.searchParams));
          mockTables.set(table, remaining);
          return new Response(null, { status: 204 });
        }
      }

      return new Response(JSON.stringify({ error: `Unhandled mock route: ${method} ${pathname}` }), { status: 404 });
    }) as typeof globalThis.fetch;

    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app = createApiApp({ disableAutoBackup: true });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert(addr && typeof addr === 'object');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    chiefToken = await loginAdmin('yakubusanishagari@gmail.com', INITIAL_ADMIN_PASS, ROTATED_CHIEF_PASS);
  });

  after(async () => {
    globalThis.fetch = origFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in origEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, origEnv);

    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Unauthenticated & non-Chief-Admin callers cannot execute privileged DELETE endpoints', async () => {
    // Create a News Editor sub-admin
    const createEditorRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${chiefToken}`,
      },
      body: JSON.stringify({
        name: 'Sub Editor Test',
        email: 'news.editor.test@danmajeyabo.gov.ng',
        role: 'News Editor',
        initialPassword: 'EditorPassword2026!',
      }),
    });
    assert.strictEqual(createEditorRes.status, 201);
    const editorUser = (await createEditorRes.json()) as { id: string };
    const editorToken = await loginAdmin(
      'news.editor.test@danmajeyabo.gov.ng',
      'EditorPassword2026!',
      'EditorRotatedPass2026!'
    );

    // Unauthenticated DELETE -> 401
    for (const p of [
      '/api/projects/proj-1',
      '/api/news/news-1',
      '/api/programs/prog-1',
      '/api/admin/agents/ag-1',
      '/api/admin/users/usr-1',
      '/api/admin/backups/bkp-1',
      '/api/admin/uploads/up-1',
    ]) {
      const r = await fetch(`${baseUrl}${p}`, { method: 'DELETE' });
      assert.strictEqual(r.status, 401, `Expected 401 unauthenticated for DELETE ${p}`);
    }

    // News Editor trying privileged Chief Admin / Projects deletes -> 403
    for (const p of [
      '/api/admin/agents/ag-nonexistent',
      `/api/admin/users/${editorUser.id}`,
      '/api/admin/backups/bkp-nonexistent',
      '/api/projects/proj-nonexistent',
    ]) {
      const r = await fetch(`${baseUrl}${p}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${editorToken}` },
      });
      assert.strictEqual(r.status, 403, `Expected 403 insufficient role for DELETE ${p}`);
    }

    // Clean up test editor user as Chief Admin
    const delUserRes = await fetch(`${baseUrl}/api/admin/users/${editorUser.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(delUserRes.status, 200);
    assert.strictEqual(
      (mockTables.get('admin_users') || []).some((u) => u.id === editorUser.id),
      false
    );
  });

  test('Supabase 403 / 42501 DELETE permission failures fail closed without mutating cached or served data', async () => {
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Fail-Closed Borehole Project',
        category: 'Water & Sanitation',
        location: 'Yabo Central',
        status: 'Ongoing',
        description: 'Community motorized borehole scheme.',
        startDate: '2026-01-15',
      }),
    });
    assert.strictEqual(projRes.status, 201);
    const createdProj = (await projRes.json()) as { id: string };

    const newsRes = await fetch(`${baseUrl}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Fail-Closed News Dispatch',
        category: 'Constituency News',
        author: 'Media Office',
        excerpt: 'Important update',
        content: 'Full content for verification',
      }),
    });
    assert.strictEqual(newsRes.status, 201);
    const createdNews = (await newsRes.json()) as { id: string };

    const progRes = await fetch(`${baseUrl}/api/programs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Fail-Closed Empowerment Scheme',
        category: 'Youth Development',
        eligibility: 'Yabo & Shagari youth residents',
        targetBeneficiaries: 'Unemployed youths & artisans',
        startDate: '2026-02-01',
        deadline: '2026-12-31',
        description: 'Skills and starter grant empowerment scheme.',
        slotsAvailable: 50,
        status: 'Active',
      }),
    });
    assert.strictEqual(progRes.status, 201);
    const createdProg = (await progRes.json()) as { id: string };

    // Inject 42501 permission denied errors for DELETE
    deniedDeleteTables.add('projects');
    deniedDeleteTables.add('news_articles');
    deniedDeleteTables.add('empowerment_programs');

    try {
      const delProj = await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      });
      assert.strictEqual(delProj.status, 403);
      const delProjBody = (await delProj.json()) as { error: string; code?: string };
      assert.match(delProjBody.error, /permission denied/i);

      const delNews = await fetch(`${baseUrl}/api/news/${createdNews.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      });
      assert.strictEqual(delNews.status, 403);

      const delProg = await fetch(`${baseUrl}/api/programs/${createdProg.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      });
      assert.strictEqual(delProg.status, 403);

      // Verify all 3 records remain in live state (never phantom-deleted)
      const [projsRes, newsListRes, progsRes] = await Promise.all([
        fetch(`${baseUrl}/api/projects`),
        fetch(`${baseUrl}/api/news`),
        fetch(`${baseUrl}/api/programs`),
      ]);
      assert.strictEqual(projsRes.status, 200);
      assert.strictEqual(newsListRes.status, 200);
      assert.strictEqual(progsRes.status, 200);
      const [projsList, newsList, progsList] = (await Promise.all([
        projsRes.json(),
        newsListRes.json(),
        progsRes.json(),
      ])) as [Array<{ id: string }>, Array<{ id: string }>, Array<{ id: string }>];
      assert.ok(projsList.some((p) => p.id === createdProj.id));
      assert.ok(newsList.some((n) => n.id === createdNews.id));
      assert.ok(progsList.some((p) => p.id === createdProg.id));
    } finally {
      deniedDeleteTables.clear();
    }
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/projects/${createdProj.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/news/${createdNews.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/programs/${createdProg.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
  });

  test('Entity deletes clean exclusive media, retain shared media, and clear linked drafts', async () => {
    // Upload exclusive and shared PNG images via admin vault endpoint
    const upExclRes = await fetch(`${baseUrl}/api/admin/uploads/single`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        fileName: 'exclusive-project-site.png',
        mimeType: 'image/png',
        dataBase64: PNG_DATA_URL,
        visibility: 'public',
        folder: 'Projects',
      }),
    });
    assert.strictEqual(upExclRes.status, 201);
    const upExcl = ((await upExclRes.json()) as { file: { id: string; url: string } }).file;

    const upSharedRes = await fetch(`${baseUrl}/api/admin/uploads/single`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        fileName: 'shared-portal-banner.png',
        mimeType: 'image/png',
        dataBase64: PNG_DATA_URL,
        visibility: 'public',
        folder: 'News & Press',
      }),
    });
    assert.strictEqual(upSharedRes.status, 201);
    const upShared = ((await upSharedRes.json()) as { file: { id: string; url: string } }).file;

    // Create two projects and one news article (sharing upShared.url across Project 2 and News 1)
    const projExclRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Exclusive Photo Project',
        category: 'Education',
        location: 'Shagari',
        status: 'Completed',
        images: [upExcl.url],
      }),
    });
    assert.strictEqual(projExclRes.status, 201);
    const projExcl = (await projExclRes.json()) as { id: string };

    // Avoid Date.now() millisecond collision between rapid sequential creates
    await new Promise((r) => setTimeout(r, 5));

    const projSharedRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Shared Photo Project',
        category: 'Healthcare',
        location: 'Yabo',
        status: 'Ongoing',
        images: [upShared.url],
      }),
    });
    assert.strictEqual(projSharedRes.status, 201);
    const projShared = (await projSharedRes.json()) as { id: string };

    const newsSharedRes = await fetch(`${baseUrl}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'News Using Shared Banner',
        category: 'Constituency News',
        author: 'Press Desk',
        excerpt: 'Summary',
        content: 'Detailed press release body',
        imageUrl: upShared.url,
      }),
    });
    assert.strictEqual(newsSharedRes.status, 201);
    const newsShared = (await newsSharedRes.json()) as { id: string };

    // Delete Project 1 -> exclusive asset removed, shared asset remains
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/projects/${projExcl.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
    assert.strictEqual(
      (mockTables.get('media_vault_assets') || []).some((m) => m.id === upExcl.id),
      false,
      'Exclusive asset must be deleted with project'
    );
    assert.strictEqual(
      (mockTables.get('media_vault_assets') || []).some((m) => m.id === upShared.id),
      true,
      'Shared asset must remain when referenced elsewhere'
    );

    // Delete News 1 -> shared asset STILL preserved because projShared uses it
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/news/${newsShared.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
    assert.strictEqual(
      (mockTables.get('media_vault_assets') || []).some((m) => m.id === upShared.id),
      true,
      'Shared asset must still be retained while Project 2 references it'
    );

    // Program delete removes linked application_drafts
    const progDraftRes = await fetch(`${baseUrl}/api/programs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Draft Cascade Programme',
        category: 'Agricultural Support',
        eligibility: 'Farmers in constituency',
        targetBeneficiaries: 'Smallholder farmers',
        startDate: '2026-03-01',
        deadline: '2026-12-31',
        description: 'Dry-season farming equipment support.',
        slotsAvailable: 20,
        status: 'Active',
      }),
    });
    assert.strictEqual(progDraftRes.status, 201);
    const progDraft = (await progDraftRes.json()) as { id: string };

    const saveDraftRes = await fetch(`${baseUrl}/api/applications/drafts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draftKey: 'DRF-TEST-CASCADE-1',
        programId: progDraft.id,
        step: 1,
        data: { fullName: 'Citizen Draft' },
      }),
    });
    assert.strictEqual(saveDraftRes.status, 201);

    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/programs/${progDraft.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
    const getDraftAfter = await fetch(`${baseUrl}/api/applications/drafts/DRF-TEST-CASCADE-1`);
    assert.strictEqual(getDraftAfter.status, 404, 'Program deletion must remove linked application drafts');

    // Clean up remaining shared project
    await fetch(`${baseUrl}/api/projects/${projShared.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
  });

  test('Agent deletion cascades exclusively to target agent operational records, invalidates sessions, and preserves other agents & logs', async () => {
    // Upload shared media used by Agent B's ID card enrollment
    const upSharedEvidenceRes = await fetch(`${baseUrl}/api/admin/uploads/single`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        fileName: 'shared-evidence-keep.png',
        mimeType: 'image/png',
        dataBase64: PNG_DATA_URL,
        visibility: 'public',
        folder: 'Election & Agents',
      }),
    });
    assert.strictEqual(upSharedEvidenceRes.status, 201);
    const sharedEvidenceUpload = ((await upSharedEvidenceRes.json()) as { file: { id: string; url: string } }).file;

    // Upload exclusive passport photo for Agent A
    const upAgentAPassportRes = await fetch(`${baseUrl}/api/admin/uploads/single`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        fileName: 'agent-a-passport-exclusive.png',
        mimeType: 'image/png',
        dataBase64: PNG_DATA_URL,
        visibility: 'public',
        folder: 'Election & Agents',
      }),
    });
    assert.strictEqual(upAgentAPassportRes.status, 201);
    const agentAPassportUpload = ((await upAgentAPassportRes.json()) as { file: { id: string; url: string } }).file;

    // Register Agent A (Yabo PU)
    const regARes = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Agent Alpha DeleteMe',
        username: 'agent.alpha.del',
        gender: 'Male',
        phone: '+2348011112222',
        email: 'alpha.del@danmajeyabo.gov.ng',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-1',
        ward: 'Yabo Central Ward',
        pollingUnitId: 'pu-33-23-01-001',
        pollingUnitName: 'SHIYAR MAGAJI M.P.S',
        pollingUnitCode: '33-23-01-001',
        password: 'AlphaPassword2026!',
        confirmPassword: 'AlphaPassword2026!',
      }),
    });
    assert.strictEqual(regARes.status, 201);
    const regA = (await regARes.json()) as { agentToken: string; agent: { id: string; ownerUid?: string } };

    // Register Agent B (Shagari PU)
    const regBRes = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Agent Beta KeepMe',
        username: 'agent.beta.keep',
        gender: 'Female',
        phone: '+2348033334444',
        email: 'beta.keep@danmajeyabo.gov.ng',
        lgaId: 'lga-shagari',
        localGovernment: 'Shagari',
        wardId: 'ward-shagari-6',
        ward: 'Jaredi Ward',
        pollingUnitId: 'pu-33-14-01-001',
        pollingUnitName: 'JAREDI SHIYAR MAJIKIRA - M.P.S',
        pollingUnitCode: '33-14-01-001',
        password: 'BetaPassword2026!',
        confirmPassword: 'BetaPassword2026!',
      }),
    });
    assert.strictEqual(regBRes.status, 201);
    const regB = (await regBRes.json()) as { agentToken: string; agent: { id: string; ownerUid?: string } };

    // Approve both agents
    for (const agId of [regA.agent.id, regB.agent.id]) {
      const approveRes = await fetch(`${baseUrl}/api/admin/agents/${agId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
        body: JSON.stringify({ decision: 'APPROVE', notes: 'Approved for testing' }),
      });
      assert.strictEqual(approveRes.status, 200);
    }

    // Both agents enroll for Digital ID cards (Agent A uses exclusive photo, Agent B uses sharedEvidenceUpload)
    for (const [tok, fullName, gender, phone, photoUrl] of [
      [regA.agentToken, 'Agent Alpha DeleteMe', 'Male', '+2348011112222', agentAPassportUpload.url],
      [regB.agentToken, 'Agent Beta KeepMe', 'Female', '+2348033334444', sharedEvidenceUpload.url],
    ] as const) {
      const enrollRes = await fetch(`${baseUrl}/api/agents/id-card/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          fullName,
          gender,
          phone,
          passportPhotoUrl: photoUrl,
          dateOfBirth: '1990-01-01',
          nin: '12345678901',
          votersCardNumber: 'VIN999000111',
          partyName: 'APC',
          designation: 'Polling Unit Agent',
          residentialAddress: 'Constituency Road',
        }),
      });
      assert.strictEqual(enrollRes.status, 200);
    }

    // Approve both Digital ID cards
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/id-cards/${regA.agent.id}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
          body: JSON.stringify({ notes: 'Issued A' }),
        })
      ).status,
      200
    );
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/id-cards/${regB.agent.id}/approve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
          body: JSON.stringify({ notes: 'Issued B' }),
        })
      ).status,
      200
    );

    // Agent A submits an election report + uploads exclusive Form EC8A photo + submits incident
    const repARes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regA.agentToken}` },
      body: JSON.stringify({
        totalRegisteredVoters: 400,
        totalAccreditedVoters: 310,
        totalValidVotes: 305,
        rejectedVotes: 5,
        danmajeVotes: 210,
        opponentVotes: 95,
        otherPartyVotes: 0,
        notes: 'Agent A report',
      }),
    });
    assert.strictEqual(repARes.status, 201);
    const repABody = (await repARes.json()) as { report: { id: string } };
    const repAId = repABody.report.id;

    const ec8aARes = await fetch(`${baseUrl}/api/agents/ec8a/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regA.agentToken}` },
      body: JSON.stringify({
        fileName: 'agent-a-ec8a.png',
        mimeType: 'image/png',
        dataBase64: PNG_DATA_URL,
        reportId: repAId,
      }),
    });
    assert.strictEqual(ec8aARes.status, 201);
    const ec8aABody = (await ec8aARes.json()) as { upload: { id?: string; url: string } };
    const agentAEc8aUploadId = ec8aABody.upload.id || extractUploadIdFromUrl(ec8aABody.upload.url);
    assert.ok(agentAEc8aUploadId, 'Agent A EC8A upload must have an upload ID');

    const incARes = await fetch(`${baseUrl}/api/agents/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regA.agentToken}` },
      body: JSON.stringify({
        category: 'Logistics',
        severity: 'Low',
        description: 'Agent A minor delay at opening',
      }),
    });
    assert.strictEqual(incARes.status, 201);

    // Avoid millisecond collision with report/incident IDs
    await new Promise((r) => setTimeout(r, 5));

    // Agent B submits a separate election report + incident
    const repBRes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regB.agentToken}` },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 425,
        totalValidVotes: 420,
        rejectedVotes: 5,
        danmajeVotes: 300,
        opponentVotes: 120,
        otherPartyVotes: 0,
        notes: 'Agent B report',
      }),
    });
    assert.strictEqual(repBRes.status, 201);
    const repBBody = (await repBRes.json()) as { report: { id: string } };
    const repBId = repBBody.report.id;

    const incBRes = await fetch(`${baseUrl}/api/agents/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regB.agentToken}` },
      body: JSON.stringify({
        category: 'Security',
        severity: 'Medium',
        description: 'Agent B field security observation',
      }),
    });
    assert.strictEqual(incBRes.status, 201);

    // Seed multi-status reports for Agent A using REAL column `link_token` (NOT nonexistent `link_id`)
    const repRows = mockTables.get('election_reports') || [];
    const agentARec = (mockTables.get('polling_unit_agents') || []).find((a) => a.id === regA.agent.id) || {};
    const agentATokenStr = String(agentARec.unique_token || regA.agent.id);
    const extraAgentAReports = [
      { id: 'rep-a-approved', agent_id: regA.agent.id, link_token: agentATokenStr, verification_status: 'VERIFIED', total_registered_voters: 200, total_accredited_voters: 130, total_valid_votes: 120, rejected_votes: 5, danmaje_votes: 80, opponent_votes: 40, other_party_votes: 0 },
      { id: 'rep-a-rejected', agent_id: regA.agent.id, link_token: agentATokenStr, verification_status: 'REJECTED', total_registered_voters: 150, total_accredited_voters: 90, total_valid_votes: 80, rejected_votes: 2, danmaje_votes: 50, opponent_votes: 30, other_party_votes: 0 },
      { id: 'rep-a-draft', agent_id: regA.agent.id, link_token: agentATokenStr, verification_status: 'DRAFT', total_registered_voters: 100, total_accredited_voters: 60, total_valid_votes: 50, rejected_votes: 0, danmaje_votes: 30, opponent_votes: 20, other_party_votes: 0 },
      { id: 'rep-a-legacy-link', agent_id: null, link_token: agentATokenStr, verification_status: 'PENDING', total_registered_voters: 100, total_accredited_voters: 50, total_valid_votes: 45, rejected_votes: 1, danmaje_votes: 25, opponent_votes: 20, other_party_votes: 0 },
    ];
    for (const r of extraAgentAReports) repRows.push(r);
    mockTables.set('election_reports', repRows);

    // Seed vote scores, verification_records (both agent_id AND agent_id=null target_id match), agent notification, and an orphan file under media-vault/agents/<safeId>/
    const scoreRows = mockTables.get('candidate_vote_scores') || [];
    scoreRows.push({ id: 'cvs-a-1', report_id: 'rep-a-approved', candidate_id: 'cand-1', votes: 120 });
    scoreRows.push({ id: 'cvs-b-keep', report_id: repBId, candidate_id: 'cand-1', votes: 300 });
    mockTables.set('candidate_vote_scores', scoreRows);

    const verRows = mockTables.get('verification_records') || [];
    verRows.push({ id: 'ver-a-1', agent_id: regA.agent.id, target_type: 'AGENT', target_id: regA.agent.id, decision: 'APPROVED' });
    verRows.push({ id: 'ver-a-target-only', agent_id: null, target_type: 'ELECTION_REPORT', target_id: 'rep-a-approved', decision: 'VERIFIED' });
    verRows.push({ id: 'ver-b-keep', agent_id: regB.agent.id, target_type: 'AGENT', target_id: regB.agent.id, decision: 'APPROVED' });
    mockTables.set('verification_records', verRows);

    const notifRows = mockTables.get('notifications') || [];
    notifRows.push({ id: 'notif-a-1', recipient_role: 'AGENT', recipient_id: regA.agent.id, title: 'Agent A Alert' });
    notifRows.push({ id: 'notif-admin-keep', recipient_role: 'ADMIN', recipient_id: regA.agent.id, title: 'Admin Alert Must Remain' });
    notifRows.push({ id: 'notif-b-keep', recipient_role: 'AGENT', recipient_id: regB.agent.id, title: 'Agent B Alert' });
    mockTables.set('notifications', notifRows);

    const safeAgentAId = regA.agent.id.replace(/[^a-zA-Z0-9._-]/g, '_');
    const orphanStorageKey = `media-vault/agents/${safeAgentAId}/orphan-evidence.png`;
    mockStorageObjects.add(orphanStorageKey);

    // Delete preview must reject non-Chief-Admin / agent tokens
    const deniedPreviewRes = await fetch(`${baseUrl}/api/admin/agents/${regA.agent.id}/delete-preview`, {
      headers: { Authorization: `Bearer ${regA.agentToken}` },
    });
    assert.ok(deniedPreviewRes.status === 401 || deniedPreviewRes.status === 403);

    // Delete preview returns accurate live counts including status breakdown
    const previewRes = await fetch(`${baseUrl}/api/admin/agents/${regA.agent.id}/delete-preview`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(previewRes.status, 200);
    const previewBody = (await previewRes.json()) as {
      agentId: string;
      counts: {
        electionReports: number;
        reportStatusBreakdown: { pending: number; approved: number; rejected: number; draft: number };
        candidateVoteScores: number;
        ec8aDocuments: number;
        incidents: number;
        notifications: number;
        verificationRecords: number;
      };
    };
    assert.strictEqual(previewBody.agentId, regA.agent.id);
    assert.ok(previewBody.counts.electionReports >= 5, 'Preview must count all report statuses plus legacy link_id report');
    assert.ok(previewBody.counts.reportStatusBreakdown.approved >= 1);
    assert.ok(previewBody.counts.reportStatusBreakdown.rejected >= 1);
    assert.ok(previewBody.counts.reportStatusBreakdown.draft >= 1);
    assert.ok(previewBody.counts.reportStatusBreakdown.pending >= 2);
    assert.ok(previewBody.counts.verificationRecords >= 1);
    assert.ok(previewBody.counts.notifications >= 1);

    // First verify fail-closed: if candidate_vote_scores DELETE throws 403, Agent A & all child records MUST NOT be mutated!
    deniedDeleteTables.add('candidate_vote_scores');
    const failedCascadeRes = await fetch(`${baseUrl}/api/admin/agents/${regA.agent.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(failedCascadeRes.status, 403);
    assert.ok(electionStore.state.agents.some((a) => a.id === regA.agent.id));
    assert.ok(electionStore.state.electionReports.some((r) => r.id === repAId));
    deniedDeleteTables.clear();

    // Now execute real cascade delete for Agent A
    const delARes = await fetch(`${baseUrl}/api/admin/agents/${regA.agent.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(delARes.status, 200);
    const delABody = (await delARes.json()) as {
      success: boolean;
      verified: boolean;
      deletedAgentId: string;
      deletedCounts: {
        assignments: number;
        idCards: number;
        electionReports: number;
        candidateVoteScores: number;
        ec8aDocuments: number;
        incidents: number;
        notifications: number;
        verificationRecords: number;
        mediaAssets: number;
        storageFiles: number;
      };
      remainingCounts: Record<string, number>;
    };
    assert.strictEqual(delABody.success, true);
    assert.strictEqual(delABody.verified, true);
    assert.strictEqual(delABody.deletedAgentId, regA.agent.id);
    assert.ok(delABody.deletedCounts.assignments >= 1);
    assert.ok(delABody.deletedCounts.idCards >= 1);
    assert.ok(delABody.deletedCounts.electionReports >= 5);
    assert.ok(delABody.deletedCounts.candidateVoteScores >= 1);
    assert.ok(delABody.deletedCounts.ec8aDocuments >= 1);
    assert.ok(delABody.deletedCounts.incidents >= 1);
    assert.ok(delABody.deletedCounts.notifications >= 1);
    assert.ok(delABody.deletedCounts.verificationRecords >= 1);
    assert.ok(delABody.deletedCounts.mediaAssets >= 2, 'Agent A passport and EC8A files must be deleted');
    assert.ok(delABody.deletedCounts.storageFiles >= 1, 'Orphan file under media-vault/agents/<id>/ must be swept');
    for (const [key, count] of Object.entries(delABody.remainingCounts || {})) {
      assert.strictEqual(count, 0, `Expected 0 remaining rows for ${key}, got ${count}`);
    }

    // Verify Agent A records are completely purged from Supabase mock tables AND storage
    assert.strictEqual(
      (mockTables.get('polling_unit_agents') || []).some((a) => a.id === regA.agent.id),
      false
    );
    assert.strictEqual(
      (mockTables.get('election_reports') || []).some(
        (r) =>
          r.id === repAId ||
          r.id === 'rep-a-approved' ||
          r.id === 'rep-a-rejected' ||
          r.id === 'rep-a-draft' ||
          r.id === 'rep-a-legacy-link'
      ),
      false,
      'Every Agent A report across all statuses and legacy link_id must be permanently deleted'
    );
    assert.strictEqual(
      (mockTables.get('candidate_vote_scores') || []).some((s) => s.id === 'cvs-a-1'),
      false
    );
    assert.strictEqual(
      (mockTables.get('verification_records') || []).some((v) => v.id === 'ver-a-1'),
      false
    );
    assert.strictEqual(
      (mockTables.get('notifications') || []).some((n) => n.id === 'notif-a-1'),
      false
    );
    assert.strictEqual(
      (mockTables.get('notifications') || []).some((n) => n.id === 'notif-admin-keep'),
      true,
      'Non-AGENT notifications must NOT be deleted when deleting an agent'
    );
    assert.strictEqual(
      (mockTables.get('agent_id_cards') || []).some((c) => c.agent_id === regA.agent.id),
      false
    );
    assert.strictEqual(
      (mockTables.get('ec8a_documents') || []).some((d) => d.agent_id === regA.agent.id),
      false
    );
    assert.strictEqual(
      (mockTables.get('election_incidents') || []).some((i) => i.agent_id === regA.agent.id),
      false
    );
    assert.strictEqual(
      (mockTables.get('media_vault_assets') || []).some((m) => m.id === agentAPassportUpload.id),
      false,
      'Exclusive agent passport upload should be deleted'
    );
    assert.strictEqual(
      (mockTables.get('media_vault_assets') || []).some((m) => m.id === agentAEc8aUploadId),
      false,
      'Exclusive agent EC8A upload should be deleted'
    );
    assert.strictEqual(
      mockStorageObjects.has(orphanStorageKey),
      false,
      'Direct storage object under media-vault/agents/<id>/ must be permanently deleted'
    );

    // Agent A active session MUST be immediately invalidated (401)
    const sessionCheckA = await fetch(`${baseUrl}/api/agents/session`, {
      headers: { Authorization: `Bearer ${regA.agentToken}` },
    });
    assert.strictEqual(sessionCheckA.status, 401);

    // Agent B records, shared media, reference tables & audit logs MUST be 100% preserved!
    assert.strictEqual(
      (mockTables.get('polling_unit_agents') || []).some((a) => a.id === regB.agent.id),
      true,
      'Other agent B must remain intact'
    );
    assert.strictEqual(
      (mockTables.get('election_reports') || []).some((r) => r.id === repBId),
      true,
      'Other agent B election report must remain intact'
    );
    assert.strictEqual(
      (mockTables.get('candidate_vote_scores') || []).some((s) => s.id === 'cvs-b-keep'),
      true
    );
    assert.strictEqual(
      (mockTables.get('verification_records') || []).some((v) => v.id === 'ver-b-keep'),
      true
    );
    assert.strictEqual(
      (mockTables.get('notifications') || []).some((n) => n.id === 'notif-b-keep'),
      true
    );
    assert.strictEqual(
      (mockTables.get('agent_id_cards') || []).some((c) => c.agent_id === regB.agent.id),
      true
    );
    assert.strictEqual(
      (mockTables.get('election_incidents') || []).some((i) => i.agent_id === regB.agent.id),
      true
    );
    assert.strictEqual(
      (mockTables.get('media_vault_assets') || []).some((m) => m.id === sharedEvidenceUpload.id),
      true,
      'Shared media referenced by Agent B must NOT be deleted'
    );
    assert.ok((mockTables.get('lgas') || []).length >= 2);
    assert.ok((mockTables.get('wards') || []).length >= 2);
    assert.ok((mockTables.get('polling_units') || []).length >= 2);
    assert.ok(
      (mockTables.get('election_audit_logs') || []).length > 0,
      'Append-only election_audit_logs must remain intact'
    );

    // Admin election overview must reflect deletion cleanly and keep Agent B
    assert.strictEqual(
      (mockTables.get('verification_records') || []).some((v) => v.id === 'ver-a-target-only'),
      false,
      'Verification records linked by target_id must also be deleted even when agent_id is null'
    );
    const overviewRes = await fetch(`${baseUrl}/api/admin/election/overview`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      agents: Array<{ id: string }>;
      electionReports: Array<{ id: string }>;
      orphanedReportIds?: string[];
      analytics: { danmajeVotes: number; opponentVotes: number; totalReportsReceived: number };
    };
    assert.strictEqual(overview.agents.some((a) => a.id === regA.agent.id), false);
    assert.strictEqual(overview.electionReports.some((r) => r.id === repAId), false);
    assert.strictEqual(overview.agents.some((a) => a.id === regB.agent.id), true);
    assert.strictEqual(overview.electionReports.some((r) => r.id === repBId), true);
    assert.strictEqual(overview.analytics.totalReportsReceived, 1);
    assert.strictEqual(overview.analytics.danmajeVotes, 300);
    assert.strictEqual(overview.analytics.opponentVotes, 120);

    // Seed a leftover orphaned report from an agent deleted BEFORE this fix (agent_id = null, dead link_token)
    const currReports = mockTables.get('election_reports') || [];
    currReports.push({
      id: 'rep-orphan-pre-fix',
      agent_id: null,
      link_token: 'dead-agent-tok-pre-fix',
      agent_name: 'Previously Deleted Agent',
      polling_unit_name: 'OLD PU',
      polling_unit_code: '33-99-99-999',
      verification_status: 'PENDING',
      total_registered_voters: 300,
      total_accredited_voters: 200,
      total_valid_votes: 180,
      rejected_votes: 5,
      danmaje_votes: 110,
      opponent_votes: 70,
      other_party_votes: 0,
    });
    mockTables.set('election_reports', currReports);

    const overviewWithOrphan = (await (
      await fetch(`${baseUrl}/api/admin/election/overview`, {
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json()) as { orphanedReportIds?: string[]; analytics: { totalReportsReceived: number; danmajeVotes: number } };
    assert.ok(
      (overviewWithOrphan.orphanedReportIds || []).includes('rep-orphan-pre-fix'),
      'Overview must detect orphaned reports from previously deleted agents'
    );
    assert.strictEqual(overviewWithOrphan.analytics.totalReportsReceived, 2);

    // Non-Chief-Admin cannot purge orphaned reports
    const deniedPurge = await fetch(`${baseUrl}/api/admin/election/purge-orphaned-reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regB.agentToken}` },
    });
    assert.ok(deniedPurge.status === 401 || deniedPurge.status === 403);

    // Chief Admin purges orphaned report; Agent B's report MUST remain untouched and totals recalculate
    const purgeRes = await fetch(`${baseUrl}/api/admin/election/purge-orphaned-reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(purgeRes.status, 200);
    const purgeBody = (await purgeRes.json()) as { success: boolean; purgedCounts: { electionReports: number } };
    assert.strictEqual(purgeBody.success, true);
    assert.strictEqual(purgeBody.purgedCounts.electionReports, 1);
    assert.strictEqual(
      (mockTables.get('election_reports') || []).some((r) => r.id === 'rep-orphan-pre-fix'),
      false
    );
    assert.strictEqual(
      (mockTables.get('election_reports') || []).some((r) => r.id === repBId),
      true,
      'Active agent B report must remain untouched after purging orphaned reports'
    );
    const overviewAfterPurge = (await (
      await fetch(`${baseUrl}/api/admin/election/overview`, {
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json()) as { orphanedReportIds?: string[]; analytics: { totalReportsReceived: number; danmajeVotes: number; opponentVotes: number } };
    assert.strictEqual((overviewAfterPurge.orphanedReportIds || []).length, 0);
    assert.strictEqual(overviewAfterPurge.analytics.totalReportsReceived, 1);
    assert.strictEqual(overviewAfterPurge.analytics.danmajeVotes, 300);
    assert.strictEqual(overviewAfterPurge.analytics.opponentVotes, 120);
  });

  test('Migration 0013 enforces service_role DELETE grants on cascade tables while preserving audit logs & revoking public DELETE', () => {
    const sqlPath = path.join(process.cwd(), 'supabase', 'migrations', '0013_delete_cascade_and_permissions_fix.sql');
    assert.strictEqual(fs.existsSync(sqlPath), true);
    const sql = fs.readFileSync(sqlPath, 'utf-8');
    for (const requiredTable of [
      'agent_assignments',
      'agent_id_cards',
      'agent_card_verifications',
      'election_reports',
      'candidate_vote_scores',
      'ec8a_documents',
      'election_incidents',
      'notifications',
      'application_drafts',
      'polling_unit_agents',
      'news_articles',
      'projects',
      'empowerment_programs',
      'media_vault_assets',
      'portal_backups',
      'admin_users',
    ]) {
      assert.ok(sql.includes(requiredTable), `Migration 0013 must reference ${requiredTable}`);
    }
    assert.match(sql, /REVOKE DELETE[\s\S]*FROM anon, authenticated/i);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE[\s\S]*TO service_role/i);
    assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.election_audit_logs TO service_role/i);
  });

  test('Migration 0014 upgrades agent FKs to ON DELETE CASCADE, grants DELETE on verification_records to service_role only, and defines atomic delete RPC', () => {
    const sqlPath = path.join(process.cwd(), 'supabase', 'migrations', '0014_agent_complete_cascade_delete.sql');
    assert.strictEqual(fs.existsSync(sqlPath), true);
    const sql = fs.readFileSync(sqlPath, 'utf-8');
    for (const fkTable of [
      'election_reports',
      'ec8a_documents',
      'election_incidents',
      'verification_records',
      'media_vault_assets',
      'agent_assignments',
      'agent_id_cards',
      'candidate_vote_scores',
    ]) {
      assert.ok(sql.includes(fkTable), `Migration 0014 must reference ${fkTable}`);
    }
    assert.match(sql, /ON DELETE CASCADE/i);
    assert.match(sql, /link_token/i);
    assert.match(sql, /unique_token/i);
    assert.doesNotMatch(sql, /\br\.link_id\b|\bidx_election_reports_link_id\b|\bidx_election_incidents_link_id\b/i);
    assert.match(sql, /DELETE FROM public\.election_reports r[\s\S]*r\.agent_id IS NULL/i);
    assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.verification_records\s+TO service_role/i);
    assert.match(sql, /REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM anon, authenticated/i);
    assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.election_audit_logs\s+TO service_role/i);
    assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.auth_audit_logs\s+TO service_role/i);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.delete_agent_cascade_atomic/i);
  });
});
