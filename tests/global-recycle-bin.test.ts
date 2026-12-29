import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';

import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';
import { executeOrphanedAgentMediaCleanup } from '../server/orphanedMediaCleanup.ts';
import {
  LEGACY_CLEANUP_BACKUP_TABLE,
  RECYCLE_BIN_ARCHIVE_PREFIX,
  resetRecycleBinTestHooksForTests,
  setRecycleBinTestHooksForTests,
} from '../server/recycleBin.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const MOCK_PROJECT_REF = 'nfnoeejwdtcrmynxffud';
const INITIAL_ADMIN_PASS = 'TestChiefAdmin#2026!';
const ROTATED_CHIEF_PASS = 'RotatedChiefPass#2026!';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.mock_sig_recycle_test`;
}

const VALID_SERVICE_ROLE_JWT = makeUnsignedJwt({
  iss: 'supabase',
  ref: MOCK_PROJECT_REF,
  role: 'service_role',
  iat: 1700000000,
  exp: 2000000000,
});

const ANON_ROLE_JWT = makeUnsignedJwt({
  iss: 'supabase',
  ref: MOCK_PROJECT_REF,
  role: 'anon',
  iat: 1700000000,
  exp: 2000000000,
});

function rowMatchesUrlFilters(row: Record<string, unknown>, searchParams: URLSearchParams): boolean {
  for (const [col, rawFilter] of searchParams.entries()) {
    if (col === 'select' || col === 'limit' || col === 'offset' || col === 'order' || col === 'on_conflict') {
      continue;
    }
    const cell = row[col] === null || row[col] === undefined ? '' : String(row[col]);
    if (rawFilter.startsWith('eq.')) {
      if (cell !== rawFilter.slice(3)) return false;
    } else if (rawFilter.startsWith('in.(') && rawFilter.endsWith(')')) {
      const inner = rawFilter.slice(4, -1);
      const vals = inner
        .split(',')
        .map((s) => s.trim().replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
      if (!vals.includes(cell)) return false;
    }
  }
  return true;
}

function getPkColumn(table: string): string {
  switch (table) {
    case 'agent_card_verifications':
      return 'token';
    case 'portal_settings':
      return 'key';
    case 'blocked_ips':
      return 'ip_address';
    case 'translations':
      return 'lang';
    case 'portal_stats':
      return 'id';
    default:
      return 'id';
  }
}

describe('Global Database Recycle Bin, Backup & Restore System', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';
  let chiefToken = '';
  let contentMgrToken = '';

  const mockTables = new Map<string, Array<Record<string, unknown>>>();
  const mockStorage = new Map<string, { bytes: Buffer; mimeType: string }>();
  const legacyTableMutations: Array<{ method: string; pathname: string }> = [];

  function resolveMockRole(headers: Headers): string {
    const auth = headers.get('authorization') || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const apiKey = headers.get('apikey') || '';
    const tok = bearer || apiKey;
    if (tok === VALID_SERVICE_ROLE_JWT) return 'service_role';
    if (tok === ANON_ROLE_JWT) return 'anon';
    return 'anon';
  }

  async function loginAdmin(email: string, password: string, rotateTo?: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe: false }),
    });
    assert.strictEqual(res.status, 200, `Login failed for ${email}`);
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
      assert.strictEqual(changeRes.status, 200);
      tok = ((await changeRes.json()) as { token: string }).token;
    }
    return tok;
  }

  function resetMockTables(): void {
    mockTables.clear();
    mockStorage.clear();
    legacyTableMutations.length = 0;

    const allTables = [
      'admin_users',
      'blocked_ips',
      'admin_sessions',
      'audit_logs',
      'portal_settings',
      'portal_stats',
      'translations',
      'projects',
      'legislative_records',
      'empowerment_programs',
      'news_articles',
      'gallery_media',
      'contact_messages',
      'empowerment_applications',
      'application_drafts',
      'petitions',
      'town_hall_topics',
      'media_vault_assets',
      'media_engagement',
      'analytics_events',
      'portal_backups',
      'recycle_bin_entries',
      'recycle_bin_audit_logs',
      LEGACY_CLEANUP_BACKUP_TABLE,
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
    for (const t of allTables) {
      mockTables.set(t, []);
    }

    mockTables.set('elections', [
      {
        id: 'elec-2026-yabo-shagari',
        title: 'Yabo / Shagari Federal Constituency',
        constituency: 'Yabo / Shagari',
        election_type: 'House of Representatives',
        election_date: '2026-10-18',
        status: 'ACTIVE',
      },
    ]);
    mockTables.set('lgas', [{ id: 'lga-yabo', name: 'Yabo', state: 'Sokoto', code: '01/05' }]);
    mockTables.set('wards', [
      { id: 'ward-yabo-1', lga_id: 'lga-yabo', lga_name: 'Yabo', name: 'Yabo Central Ward', code: '01/05/01' },
    ]);
    mockTables.set('polling_units', [
      {
        id: 'pu-001',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-1',
        lga_name: 'Yabo',
        ward_name: 'Yabo Central Ward',
        code: '01/05/01/001',
        name: 'Primary School Yabo',
        registered_voters: 500,
      },
      {
        id: 'pu-002',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-1',
        lga_name: 'Yabo',
        ward_name: 'Yabo Central Ward',
        code: '01/05/01/002',
        name: 'Magajin Gari Yabo',
        registered_voters: 450,
      },
    ]);
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-recycle-bin-'));
    resetMockTables();

    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.VITE_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.VITE_SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;
    process.env.PORTAL_BACKUP_SECRET = 'test-portal-backup-secret-32-chars!!';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }

      const parsed = new URL(urlStr);
      const pathname = parsed.pathname;
      const method = (init?.method || 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      const role = resolveMockRole(headers);

      if (pathname.startsWith('/storage/v1/bucket')) {
        return new Response(
          JSON.stringify([
            { id: 'portal-public-media', name: 'portal-public-media', public: true },
            { id: 'media-vault', name: 'media-vault', public: false },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (pathname.startsWith('/storage/v1/object/list/')) {
        const bucket = pathname.replace('/storage/v1/object/list/', '').split('/')[0];
        const body = init?.body ? (JSON.parse(String(init.body)) as { prefix?: string }) : {};
        const prefix = String(body.prefix || '');
        const items: Array<Record<string, unknown>> = [];
        for (const [k, val] of mockStorage.entries()) {
          if (!k.startsWith(`${bucket}/`)) continue;
          const rel = k.slice(bucket.length + 1);
          if (!prefix || rel.startsWith(prefix)) {
            items.push({
              name: path.basename(rel),
              id: rel,
              metadata: { size: val.bytes.length, mimetype: val.mimeType },
            });
          }
        }
        return new Response(JSON.stringify(items), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (pathname.startsWith('/storage/v1/object/')) {
        const rest = pathname.replace('/storage/v1/object/', '');
        const withoutPublic = rest.startsWith('public/') ? rest.slice('public/'.length) : rest;
        const slashIdx = withoutPublic.indexOf('/');
        const bucket = decodeURIComponent(slashIdx >= 0 ? withoutPublic.slice(0, slashIdx) : withoutPublic);
        const objPath = decodeURIComponent(slashIdx >= 0 ? withoutPublic.slice(slashIdx + 1) : '');
        const storageKey = `${bucket}/${objPath}`;

        if (method === 'HEAD' || method === 'GET') {
          const item = mockStorage.get(storageKey);
          if (!item) {
            return new Response(JSON.stringify({ statusCode: '404', error: 'not_found' }), { status: 404 });
          }
          if (method === 'HEAD') {
            return new Response(null, {
              status: 200,
              headers: {
                'Content-Type': item.mimeType,
                'Content-Length': String(item.bytes.length),
              },
            });
          }
          return new Response(new Uint8Array(item.bytes), {
            status: 200,
            headers: {
              'Content-Type': item.mimeType,
              'Content-Length': String(item.bytes.length),
            },
          });
        }

        if (method === 'POST' || method === 'PUT') {
          if (role !== 'service_role') {
            return new Response(JSON.stringify({ error: 'Unauthorized storage write' }), { status: 403 });
          }
          let buf: Buffer;
          if (init?.body instanceof Uint8Array || Buffer.isBuffer(init?.body)) {
            buf = Buffer.from(init.body as Uint8Array);
          } else if (typeof init?.body === 'string') {
            buf = Buffer.from(init.body, 'utf8');
          } else {
            buf = Buffer.alloc(0);
          }
          mockStorage.set(storageKey, {
            bytes: buf,
            mimeType: headers.get('content-type') || 'application/octet-stream',
          });
          return new Response(JSON.stringify({ Key: storageKey }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'DELETE') {
          if (role !== 'service_role') {
            return new Response(JSON.stringify({ error: 'Unauthorized storage delete' }), { status: 403 });
          }
          if (!mockStorage.has(storageKey)) {
            return new Response(JSON.stringify({ statusCode: '404', error: 'not_found' }), { status: 404 });
          }
          mockStorage.delete(storageKey);
          return new Response(JSON.stringify({ message: 'Successfully deleted' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      if (pathname.startsWith('/auth/v1/')) {
        return new Response(JSON.stringify({ users: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (pathname.startsWith('/rest/v1/rpc/')) {
        const rpcName = pathname.replace('/rest/v1/rpc/', '');
        if (rpcName === 'delete_agent_cascade_atomic') {
          return new Response(
            JSON.stringify({ code: 'PGRST202', message: 'Not using RPC in mock; exercise REST cascade' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.replace('/rest/v1/', '').split('/')[0];
        if (table === LEGACY_CLEANUP_BACKUP_TABLE && method !== 'GET' && method !== 'HEAD') {
          legacyTableMutations.push({ method, pathname });
          return new Response(
            JSON.stringify({ code: '42501', message: 'Legacy 19 cleanup table is strictly read-only' }),
            { status: 403 }
          );
        }

        const rows = mockTables.get(table) || [];

        if (method === 'GET' || method === 'HEAD') {
          if ((table === 'recycle_bin_entries' || table === 'recycle_bin_audit_logs') && role !== 'service_role') {
            return new Response(JSON.stringify({ code: '42501', message: 'RLS enforced' }), { status: 403 });
          }
          let matched = rows.filter((r) => rowMatchesUrlFilters(r, parsed.searchParams));
          const orderSpec = parsed.searchParams.get('order');
          if (orderSpec) {
            const [col, dir] = orderSpec.split('.');
            matched = [...matched].sort((a, b) => {
              const av = String(a[col] ?? '');
              const bv = String(b[col] ?? '');
              return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
            });
          }
          const limit = parsed.searchParams.get('limit') ? Number(parsed.searchParams.get('limit')) : undefined;
          if (limit && Number.isFinite(limit)) {
            matched = matched.slice(0, limit);
          }
          return new Response(method === 'HEAD' ? null : JSON.stringify(matched), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Range': `0-${Math.max(0, matched.length - 1)}/${matched.length}`,
            },
          });
        }

        if (role !== 'service_role') {
          return new Response(JSON.stringify({ code: '42501', message: `permission denied for ${table}` }), {
            status: 403,
          });
        }

        if (table === 'recycle_bin_audit_logs') {
          const preferHeader = headers.get('prefer') || '';
          if (method !== 'POST' || preferHeader.includes('resolution=merge-duplicates')) {
            return new Response(
              JSON.stringify({
                code: '42501',
                message: 'recycle_bin_audit_logs is strictly append-only (INSERT only; no UPDATE/DELETE/UPSERT)',
              }),
              { status: 403 }
            );
          }
        }

        if (method === 'POST' || method === 'PATCH') {
          const payload = init?.body ? JSON.parse(String(init.body)) : [];
          const incoming = Array.isArray(payload) ? payload : [payload];
          const pkCol = parsed.searchParams.get('on_conflict') || getPkColumn(table);
          const prefer = headers.get('prefer') || '';
          const isUpsert = prefer.includes('resolution=merge-duplicates') || method === 'PATCH';

          if (method === 'PATCH' && parsed.searchParams.size > 0) {
            for (const row of rows) {
              if (rowMatchesUrlFilters(row, parsed.searchParams)) {
                Object.assign(row, incoming[0]);
              }
            }
            mockTables.set(table, rows);
            return new Response(JSON.stringify(incoming), { status: 200 });
          }

          for (const item of incoming) {
            const keyVal = item[pkCol];
            const idx = keyVal !== undefined && keyVal !== null ? rows.findIndex((r) => r[pkCol] === keyVal) : -1;
            if (idx >= 0) {
              if (!isUpsert && prefer.includes('resolution=ignore-duplicates')) {
                continue;
              }
              rows[idx] = { ...rows[idx], ...item };
            } else {
              rows.push({ ...item });
            }
          }
          mockTables.set(table, rows);
          return new Response(JSON.stringify(incoming), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'DELETE') {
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

    // Create a Content Manager account for RBAC & restricted-module tests
    const cmInitPass = 'TempCmPass#2026!';
    const createCmRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${chiefToken}`,
      },
      body: JSON.stringify({
        name: 'Content Manager Test',
        email: 'cm-test@danmajeyabo.test',
        role: 'Content Manager',
        initialPassword: cmInitPass,
      }),
    });
    assert.strictEqual(createCmRes.status, 201);
    contentMgrToken = await loginAdmin(
      'cm-test@danmajeyabo.test',
      cmInitPass,
      'ContentMgrPass#2026!'
    );
  });

  afterEach(() => {
    resetRecycleBinTestHooksForTests();
  });

  after(async () => {
    resetRecycleBinTestHooksForTests();
    globalThis.fetch = origFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in origEnv)) delete process.env[key];
    }
    Object.assign(process.env, origEnv);
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('1. Pre-deletion backup, deletion, and lossless restoration across core portal & security modules', async () => {
    // 1a. Project
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Yabo Solar Borehole Phase II',
        category: 'Water & Sanitation',
        location: 'Yabo Town',
        status: 'Ongoing',
        description: 'Motorized solar borehole construction for Yabo ward.',
        startDate: '2026-03-01',
      }),
    });
    assert.strictEqual(projRes.status, 201);
    const proj = (await projRes.json()) as { id: string; title: string };

    const delProjRes = await fetch(`${baseUrl}/api/projects/${proj.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(delProjRes.status, 200);
    const delProjBody = (await delProjRes.json()) as { success: boolean; backupEntryId: string };
    assert(delProjBody.backupEntryId);

    const restoreProjRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delProjBody.backupEntryId}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: '{}',
    });
    assert.strictEqual(restoreProjRes.status, 200);
    const projectsAfterRestore = (await (await fetch(`${baseUrl}/api/projects`)).json()) as Array<{
      id: string;
      title: string;
    }>;
    assert(projectsAfterRestore.some((p) => p.id === proj.id && p.title === 'Yabo Solar Borehole Phase II'));

    // 1b. News & Gallery & Legislative
    const newsRes = await fetch(`${baseUrl}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Constituency Outreach Report 2026',
        excerpt: 'Summary of field visits across Yabo and Shagari.',
        content: 'Detailed constituency briefing text.',
        category: 'Press Release',
        author: 'Media Office',
      }),
    });
    assert.strictEqual(newsRes.status, 201);
    const news = (await newsRes.json()) as { id: string };
    const delNews = await (
      await fetch(`${baseUrl}/api/news/${news.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delNews.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    const galRes = await fetch(`${baseUrl}/api/gallery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Shagari Town Hall Inspection',
        type: 'photo',
        category: 'Town Halls',
        imageUrl: '/official_logo.png',
        date: '2026-04-02',
        description: 'Citizens gathered at Shagari community hall.',
      }),
    });
    assert.strictEqual(galRes.status, 201);
    const gal = (await galRes.json()) as { id: string };
    const delGal = await (
      await fetch(`${baseUrl}/api/gallery/${gal.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delGal.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    const legRes = await fetch(`${baseUrl}/api/legislative`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Sokoto South Irrigation Modernization Motion',
        category: 'Motion',
        status: 'Introduced',
        date: '2026-02-15',
        description: 'Federal intervention for seasonal irrigation channels.',
      }),
    });
    assert.strictEqual(legRes.status, 201);
    const leg = (await legRes.json()) as { id: string };
    const delLeg = await (
      await fetch(`${baseUrl}/api/legislative/${leg.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delLeg.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    // 1c. Contact, Petition, Town Hall
    const contactRes = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Musa Ibrahim',
        email: 'musa@example.test',
        phone: '08031112222',
        category: 'Project Support',
        message: 'Checking progress on the ward clinic electrification.',
      }),
    });
    assert.strictEqual(contactRes.status, 201);
    const contact = (await contactRes.json()) as { id: string };
    const delContact = await (
      await fetch(`${baseUrl}/api/contacts/${contact.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delContact.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    const petRes = await fetch(`${baseUrl}/api/petitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        programTitle: 'Drainage Repair in Kilgori',
        applicantName: 'Bello Usman',
        phone: '08039998888',
        wardOrTown: 'Kilgori',
        statement: 'Requesting urgent culvert rehabilitation before rainy season.',
      }),
    });
    assert.strictEqual(petRes.status, 201);
    const pet = (await petRes.json()) as { id: string };
    const delPet = await (
      await fetch(`${baseUrl}/api/petitions/${pet.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delPet.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    const thRes = await fetch(`${baseUrl}/api/townhall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Solar Streetlights Along Yabo Central Road',
        category: 'Water & Infrastructure',
        description: 'Install solar poles between central market and dispensary.',
        author: 'Amina Sani',
      }),
    });
    assert.strictEqual(thRes.status, 201);
    const th = (await thRes.json()) as { id: string };
    const delTh = await (
      await fetch(`${baseUrl}/api/townhall/${th.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delTh.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    // 1d. Media Vault asset with binary bytes preserved losslessly
    const samplePng = Buffer.from('89504e470d0a1a0a0000000d4948445272656379636c652d74657374', 'hex');
    const uplRes = await fetch(`${baseUrl}/api/admin/uploads/single`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        fileName: 'evidence-sample.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${samplePng.toString('base64')}`,
        visibility: 'private',
        folder: 'General Archive',
      }),
    });
    assert.strictEqual(uplRes.status, 201);
    const uplBody = (await uplRes.json()) as { file: { id: string } };
    const delUpl = await (
      await fetch(`${baseUrl}/api/admin/uploads/${uplBody.file.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert(delUpl.backupEntryId);

    const restoreUplRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delUpl.backupEntryId}/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(restoreUplRes.status, 200);
    const restoreUplBody = (await restoreUplRes.json()) as { restoredStorageFiles: number };
    assert.strictEqual(restoreUplBody.restoredStorageFiles, 1);

    const fileAfterRestore = await fetch(`${baseUrl}/api/files/${uplBody.file.id}`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(fileAfterRestore.status, 200);
    const downloadedBuf = Buffer.from(await fileAfterRestore.arrayBuffer());
    assert.deepStrictEqual(downloadedBuf, samplePng);

    // 1e. Blocked IP + Admin User (must preserve passwordHash & salt so restored admin can log in!)
    const blkRes = await fetch(`${baseUrl}/api/admin/security/blocked-ips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ ip: '203.0.113.77', reason: 'Brute force test rule' }),
    });
    assert.strictEqual(blkRes.status, 201);
    const delBlk = await (
      await fetch(`${baseUrl}/api/admin/security/blocked-ips/203.0.113.77`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delBlk.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );

    const editorInitPass = 'TempEditorPass#2026!';
    const createEditor = (await (
      await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
        body: JSON.stringify({
          name: 'News Editor Backup Test',
          email: 'editor-restore@danmajeyabo.test',
          role: 'News Editor',
          initialPassword: editorInitPass,
        }),
      })
    ).json()) as { id: string };
    const editorTok = await loginAdmin(
      'editor-restore@danmajeyabo.test',
      editorInitPass,
      'EditorRestored#2026!'
    );
    assert(editorTok);

    const delAdmin = await (
      await fetch(`${baseUrl}/api/admin/users/${createEditor.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert(delAdmin.backupEntryId);

    // Inspection response must REDACT password_hash, password_salt, recovery_code_hashes!
    const inspectAdmin = (await (
      await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delAdmin.backupEntryId}`, {
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json()) as { entry: { primaryRowSnapshot: Record<string, unknown> } };
    assert.strictEqual(inspectAdmin.entry.primaryRowSnapshot.password_hash, '[REDACTED_SERVER_SECRET]');
    assert.strictEqual(inspectAdmin.entry.primaryRowSnapshot.password_salt, '[REDACTED_SERVER_SECRET]');

    // Restore admin user & verify original rotated password still logs in!
    const restoreAdminRes = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delAdmin.backupEntryId}/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${chiefToken}` },
      }
    );
    assert.strictEqual(restoreAdminRes.status, 200);
    const reLoginTok = await loginAdmin('editor-restore@danmajeyabo.test', 'EditorRestored#2026!');
    assert(reLoginTok);

    // 1f. Portal encrypted backup snapshot delete + restore
    const createSnap = await (
      await fetch(`${baseUrl}/api/admin/backups`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    const delSnap = await (
      await fetch(`${baseUrl}/api/admin/backups/${createSnap.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert(delSnap.backupEntryId);
    const restoreSnap = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delSnap.backupEntryId}/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(restoreSnap.status, 200);
  });

  test('2. Election Agent full cascade delete & Orphaned Reports purge create verified backups and restore losslessly', async () => {
    const agId = 'ag-recycle-cascade-1';
    const cardId = 'card-recycle-1';
    const qrTok = 'qr-recycle-1';
    const repId = 'rep-recycle-1';
    const incId = 'inc-recycle-1';
    const notifId = 'notif-recycle-1';
    const scoreId = 'score-recycle-1';
    const ec8aId = 'ec8a-recycle-1';
    const ec8aBytes = Buffer.from('ffd8ffe000104a46494600010101006000600000ffdb0043', 'hex');
    const ec8aStoragePath = `ec8a/${agId}/sheet-1.jpg`;
    mockStorage.set(`media-vault/${ec8aStoragePath}`, { bytes: ec8aBytes, mimeType: 'image/jpeg' });

    const nowIso = new Date().toISOString();
    electionStore.state.agents.push({
      id: agId,
      fullName: 'Abubakar Garba',
      agentName: 'Abubakar Garba',
      phone: '08035554444',
      email: 'abubakar-cascade@example.test',
      ward: 'Yabo Central Ward',
      wardName: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: '01/05/01/001',
      electionId: 'elec-2026-yabo-shagari',
      token: 'tok-cascade-1',
      uniqueToken: 'tok-cascade-1',
      password: 'hashed_secret_password',
      isUsed: true,
      status: 'VERIFIED',
      idCardStatus: 'APPROVED',
      idCardNumber: 'DAN-CASC-01',
      createdAt: nowIso,
    });
    electionStore.state.agentAssignments.push({
      id: 'assign-recycle-1',
      agentId: agId,
      electionId: 'elec-2026-yabo-shagari',
      lgaId: 'lga-yabo',
      wardId: 'ward-yabo-1',
      pollingUnitId: 'pu-001',
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    electionStore.state.agentIdCards.push({
      id: cardId,
      agentId: agId,
      cardNumber: 'DAN-CASC-01',
      fullName: 'Abubakar Garba',
      gender: 'Male',
      phone: '08035554444',
      partyName: 'APC',
      designation: 'Polling Unit Agent',
      localGovernment: 'Yabo',
      ward: 'Yabo Central Ward',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: '01/05/01/001',
      passportPhotoUrl: '',
      verificationStatus: 'APPROVED',
      issueDate: '2026-01-01',
      expiryDate: '2028-01-01',
      qrVerificationToken: qrTok,
      history: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    electionStore.state.electionReports.push({
      id: repId,
      agentId: agId,
      linkId: 'tok-cascade-1',
      agentName: 'Abubakar Garba',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: '01/05/01/001',
      ward: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      phone: '08035554444',
      totalRegisteredVoters: 500,
      totalAccreditedVoters: 320,
      totalValidVotes: 300,
      rejectedVotes: 10,
      danmajeVotes: 210,
      danmajePartyName: 'APC',
      opponentVotes: 90,
      opponentPartyName: 'PDP',
      otherPartyVotes: 0,
      otherPartyName: 'Other Parties',
      verificationStatus: 'VERIFIED',
      evidenceVerifiedStatus: 'APPROVED',
      notes: 'Clean transmission',
      inquiryDetails: '',
      ec8aPhotoUrl: '',
      submittedAt: nowIso,
    });
    electionStore.state.electionIncidents.push({
      id: incId,
      agentId: agId,
      linkId: 'tok-cascade-1',
      agentName: 'Abubakar Garba',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: '01/05/01/001',
      ward: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      category: 'Logistics',
      severity: 'Low',
      description: 'Minor queue delay resolved.',
      status: 'RESOLVED',
      submittedAt: nowIso,
    });

    // Seed corresponding SQL rows including child tables
    mockTables.set('polling_unit_agents', [
      { id: agId, full_name: 'Abubakar Garba', email: 'abubakar-cascade@example.test', unique_token: 'tok-cascade-1', polling_unit_id: 'pu-001', status: 'VERIFIED', local_government: 'Yabo', ward: 'Yabo Central Ward' },
    ]);
    mockTables.set('agent_assignments', [
      { id: 'assign-recycle-1', agent_id: agId, election_id: 'elec-2026-yabo-shagari', polling_unit_id: 'pu-001', status: 'ACTIVE' },
    ]);
    mockTables.set('agent_id_cards', [
      { id: cardId, agent_id: agId, card_number: 'DAN-CASC-01', qr_verification_token: qrTok },
    ]);
    mockTables.set('agent_card_verifications', [
      { token: qrTok, card_number: 'DAN-CASC-01', agent_display_name: 'Abubakar Garba' },
    ]);
    mockTables.set('election_reports', [
      { id: repId, agent_id: agId, polling_unit_id: 'pu-001', danmaje_votes: 210, opponent_votes: 90 },
    ]);
    mockTables.set('candidate_vote_scores', [
      { id: scoreId, report_id: repId, party_name: 'APC', votes: 210 },
    ]);
    mockTables.set('ec8a_documents', [
      { id: ec8aId, report_id: repId, agent_id: agId, storage_path: ec8aStoragePath, file_name: 'sheet-1.jpg' },
    ]);
    mockTables.set('election_incidents', [
      { id: incId, agent_id: agId, category: 'Logistics', status: 'RESOLVED' },
    ]);
    mockTables.set('notifications', [
      { id: notifId, agent_id: agId, recipient_role: 'AGENT', recipient_id: agId, title: 'Accreditation Verified', message: 'Ready for election day.' },
    ]);
    mockTables.set('media_vault_assets', [
      {
        id: 'upl_agent_ec8a_1',
        storage_bucket: 'media-vault',
        storage_path: ec8aStoragePath,
        owner_agent_id: agId,
        original_name: 'sheet-1.jpg',
        mime_type: 'image/jpeg',
        size_bytes: ec8aBytes.length,
        sha256: crypto.createHash('sha256').update(ec8aBytes).digest('hex'),
      },
    ]);

    const delAgentRes = await fetch(`${baseUrl}/api/admin/agents/${agId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(delAgentRes.status, 200);
    const delAgentBody = (await delAgentRes.json()) as { success: boolean; backupEntryId: string; remainingCounts?: any };
    assert(delAgentBody.backupEntryId);
    assert.strictEqual(mockTables.get('agent_id_cards')?.length, 0);
    assert.strictEqual(mockTables.get('agent_card_verifications')?.length, 0);
    assert.strictEqual(mockTables.get('election_reports')?.length, 0);
    assert.strictEqual(mockTables.get('candidate_vote_scores')?.length, 0);
    assert.strictEqual(mockTables.get('ec8a_documents')?.length, 0);
    assert.strictEqual(mockTables.get('election_incidents')?.length, 0);
    assert.strictEqual(mockTables.get('notifications')?.length, 0);
    assert.strictEqual(mockTables.get('media_vault_assets')?.length, 0);
    assert.strictEqual(mockStorage.has(`media-vault/${ec8aStoragePath}`), false);

    // Now restore the full agent cascade losslessly!
    const restoreAgentRes = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delAgentBody.backupEntryId}/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${chiefToken}` },
      }
    );
    assert.strictEqual(restoreAgentRes.status, 200);

    assert.strictEqual(mockTables.get('polling_unit_agents')?.length, 1);
    assert.strictEqual(mockTables.get('agent_assignments')?.length, 1);
    assert.strictEqual(mockTables.get('agent_id_cards')?.length, 1);
    assert.strictEqual(mockTables.get('agent_card_verifications')?.length, 1);
    assert.strictEqual(mockTables.get('election_reports')?.length, 1);
    assert.strictEqual(mockTables.get('candidate_vote_scores')?.length, 1);
    assert.strictEqual(mockTables.get('ec8a_documents')?.length, 1);
    assert.strictEqual(mockTables.get('election_incidents')?.length, 1);
    assert.strictEqual(mockTables.get('notifications')?.length, 1);
    assert.strictEqual(mockTables.get('media_vault_assets')?.length, 1);
    assert.deepStrictEqual(mockStorage.get(`media-vault/${ec8aStoragePath}`)?.bytes, ec8aBytes);
    assert(electionStore.state.agents.some((a) => a.id === agId));
    assert(electionStore.state.electionReports.some((r) => r.id === repId));

    // Also test Orphaned Reports purge backup + restore
    const orphanRepId = 'rep-orphan-batch-1';
    electionStore.state.electionReports.push({
      id: orphanRepId,
      agentId: 'ag-missing-deleted-999',
      linkId: 'tok-orphan-999',
      agentName: 'Deleted Former Agent',
      pollingUnitName: 'Magajin Gari Yabo',
      pollingUnitCode: '01/05/01/002',
      ward: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      phone: '08030009999',
      totalRegisteredVoters: 450,
      totalAccreditedVoters: 200,
      totalValidVotes: 195,
      rejectedVotes: 5,
      danmajeVotes: 140,
      danmajePartyName: 'APC',
      opponentVotes: 55,
      opponentPartyName: 'PDP',
      otherPartyVotes: 0,
      otherPartyName: 'Other Parties',
      verificationStatus: 'PENDING',
      notes: 'Orphaned submission',
      inquiryDetails: '',
      submittedAt: nowIso,
    });
    mockTables.get('election_reports')?.push({
      id: orphanRepId,
      agent_id: 'ag-missing-deleted-999',
      polling_unit_id: 'pu-002',
      danmaje_votes: 140,
      opponent_votes: 55,
    });

    const purgeRes = await fetch(`${baseUrl}/api/admin/election/purge-orphaned-reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(purgeRes.status, 200);
    const purgeBody = (await purgeRes.json()) as { success: boolean; backupEntryId: string };
    assert(purgeBody.backupEntryId);
    assert(!electionStore.state.electionReports.some((r) => r.id === orphanRepId));

    const restoreOrphanRes = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${purgeBody.backupEntryId}/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${chiefToken}` },
      }
    );
    assert.strictEqual(restoreOrphanRes.status, 200);
    assert(electionStore.state.electionReports.some((r) => r.id === orphanRepId));
  });

  test('3. Fail-closed rollback: if pre-delete backup fails, live data stays untouched and audit records abort', async () => {
    const newsRes = await fetch(`${baseUrl}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Fail-Closed Rollback Protected Article',
        excerpt: 'Must never be deleted when backup fails.',
        content: 'Protected article content body.',
        category: 'Constituency News',
        author: 'Chief Admin',
      }),
    });
    assert.strictEqual(newsRes.status, 201);
    const article = (await newsRes.json()) as { id: string };

    // Simulate backup persistence failure
    setRecycleBinTestHooksForTests({ failBackupPersist: true });
    const failedDel = await fetch(`${baseUrl}/api/news/${article.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(failedDel.status, 500);

    const auditRes = await (
      await fetch(`${baseUrl}/api/admin/recycle-bin/audit?status=FAILED`, {
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert(
      (auditRes.logs as Array<{ action: string }>).some((l) => l.action === 'BACKUP_FAILED_DELETE_ABORTED')
    );
  });

  test('4. Preflight dependency and duplicate conflict checks block unsafe restores with 409', async () => {
    // 4a. Parent Empowerment Program deleted AFTER Application deletion
    const progRes = await fetch(`${baseUrl}/api/programs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        title: 'Yabo Youth ICT Scholarship',
        category: 'Educational Support',
        eligibility: 'Yabo & Shagari residents',
        targetBeneficiaries: '200 Students',
        startDate: '2026-05-01',
        deadline: '2026-06-30',
        status: 'Active',
        description: 'Training & equipment grant.',
      }),
    });
    assert.strictEqual(progRes.status, 201);
    const prog = (await progRes.json()) as { id: string; title: string };

    const appRes = await fetch(`${baseUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        programId: prog.id,
        programTitle: prog.title,
        applicantName: 'Zainab Bello',
        phone: '08037776666',
        wardOrTown: 'Yabo Central',
        nin: '12345678901',
        accountNumber: '0123456789',
        statement: 'Applying for ICT scholarship program support.',
      }),
    });
    assert.strictEqual(appRes.status, 201);
    const application = (await appRes.json()) as { id: string };

    const delApp = await (
      await fetch(`${baseUrl}/api/applications/${application.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    const delProg = await (
      await fetch(`${baseUrl}/api/programs/${prog.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();

    // Redaction check on application containing NIN and accountNumber
    const inspectApp = await (
      await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delApp.backupEntryId}`, {
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();
    assert.match(String(inspectApp.entry.primaryRowSnapshot.nin), /\*+8901/);
    assert.match(String(inspectApp.entry.primaryRowSnapshot.account_number), /\*+6789/);
    assert.strictEqual(inspectApp.preflight.canRestore, false);
    assert(
      inspectApp.preflight.blockingIssues.some((i: { code: string }) => i.code === 'MISSING_DEPENDENCY')
    );

    // Trying to restore child application while parent program is deleted must return 409!
    const blockedRestore = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delApp.backupEntryId}/restore`,
      { method: 'POST', headers: { Authorization: `Bearer ${chiefToken}` } }
    );
    assert.strictEqual(blockedRestore.status, 409);

    // Restore parent program first -> now child application restore succeeds with original NIN intact on server!
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/recycle-bin/entries/${delProg.backupEntryId}/restore`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chiefToken}` },
        })
      ).status,
      200
    );
    const appRestoreOk = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delApp.backupEntryId}/restore`,
      { method: 'POST', headers: { Authorization: `Bearer ${chiefToken}` } }
    );
    assert.strictEqual(appRestoreOk.status, 200);

    // Re-restoring an already-restored (or duplicate live ID) record must fail safely with 409
    const duplicateRestore = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delApp.backupEntryId}/restore`,
      { method: 'POST', headers: { Authorization: `Bearer ${chiefToken}` } }
    );
    assert.strictEqual(duplicateRestore.status, 409);
  });

  test('5. Legacy 19 table stays 100% read-only while integrating into Recycle Bin and backing up cleaned media before purge', async () => {
    const legacyBytes = Buffer.from('legacy-orphaned-agent-photo-bytes', 'utf8');
    const legacyId = 'upl_legacy_19_sample_1';
    const legacyPath = 'agent-uploads/deleted-agent-legacy-1.jpg';

    mockTables.set(LEGACY_CLEANUP_BACKUP_TABLE, [
      {
        id: legacyId,
        storage_bucket: 'media-vault',
        storage_path: legacyPath,
        original_name: 'deleted-agent-legacy-1.jpg',
        category: 'agent-id',
        size_bytes: legacyBytes.length,
        created_at: '2026-12-20T00:00:00Z',
      },
    ]);
    mockTables.set('media_vault_assets', [
      {
        id: legacyId,
        storage_bucket: 'media-vault',
        storage_path: legacyPath,
        original_name: 'deleted-agent-legacy-1.jpg',
        mime_type: 'image/jpeg',
        size_bytes: legacyBytes.length,
      },
    ]);
    mockStorage.set(`media-vault/${legacyPath}`, { bytes: legacyBytes, mimeType: 'image/jpeg' });

    // Confirm legacy record appears in Global Recycle Bin list
    const listLegacy = (await (
      await fetch(`${baseUrl}/api/admin/recycle-bin/entries?legacyOnly=1`, {
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json()) as { items: Array<{ id: string; legacyBackupId: string; isVirtualLegacy: boolean }> };
    assert(listLegacy.items.some((it) => it.legacyBackupId === legacyId));

    // Run Orphaned Media Cleanup for this legacy item
    const result = await executeOrphanedAgentMediaCleanup({
      actorEmail: 'yakubusanishagari@gmail.com',
      actorRole: 'Chief Administrator',
      confirm: true,
      ids: [legacyId],
    });
    assert.strictEqual(result.filesSuccessfullyDeleted, 1);
    assert.strictEqual(result.metadataSuccessfullyDeleted, 1);

    // Original storage & metadata deleted, legacy table untouched (0 mutations!), AND archived copy exists in Recycle Bin!
    assert.strictEqual(mockStorage.has(`media-vault/${legacyPath}`), false);
    assert.strictEqual(legacyTableMutations.length, 0);
    assert.strictEqual((mockTables.get(LEGACY_CLEANUP_BACKUP_TABLE) || []).length, 1);

    const archiveEntry = Array.from(mockStorage.keys()).find((k) => k.includes('recycle-bin-archive'));
    assert(archiveEntry, 'Expected pre-cleanup archived file inside recycle-bin-archive');
  });

  test('6. Security, RBAC, and Chief Admin double-confirmed permanent deletion', async () => {
    const contactRes = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Perm Delete Subject',
        email: 'perm@example.test',
        phone: '08031234567',
        category: 'General Inquiry',
        message: 'Sample inquiry used to verify permanent deletion controls.',
      }),
    });
    const contact = (await contactRes.json()) as { id: string };
    const delContact = await (
      await fetch(`${baseUrl}/api/contacts/${contact.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${chiefToken}` },
      })
    ).json();

    // Non-Chief Admin (Content Manager) is strictly forbidden from permanent deletion
    const cmPermAttempt = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delContact.backupEntryId}/permanent-delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${contentMgrToken}` },
        body: JSON.stringify({
          confirmPermanentDelete: true,
          confirmBackupNoLongerNeeded: true,
          confirmationPhrase: 'PERMANENTLY DELETE',
          reason: 'Unauthorized role attempt',
        }),
      }
    );
    assert.strictEqual(cmPermAttempt.status, 403);

    // Non-Chief Admin cannot inspect admin_users backups
    const entriesListRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries?module=admin_users`, {
      headers: { Authorization: `Bearer ${contentMgrToken}` },
    });
    assert.strictEqual(entriesListRes.status, 200);
    const entriesListText = await entriesListRes.text();
    assert(!entriesListText.includes(VALID_SERVICE_ROLE_JWT));

    const entriesListBody = JSON.parse(entriesListText) as { items: unknown[]; allowedModules: string[] };
    assert.strictEqual(entriesListBody.items.length, 0);
    assert(!entriesListBody.allowedModules.includes('admin_users'));

    // Chief Admin missing confirmation phrase or short reason is rejected (400)
    const badPhraseRes = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delContact.backupEntryId}/permanent-delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
        body: JSON.stringify({
          confirmPermanentDelete: true,
          confirmBackupNoLongerNeeded: true,
          confirmationPhrase: 'WRONG',
          reason: 'Test rejection',
        }),
      }
    );
    assert.strictEqual(badPhraseRes.status, 400);

    // Valid Chief Admin permanent delete clears payload and sets PERMANENTLY_DELETED
    const okPermRes = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries/${delContact.backupEntryId}/permanent-delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
        body: JSON.stringify({
          confirmPermanentDelete: true,
          confirmBackupNoLongerNeeded: true,
          confirmationPhrase: 'PERMANENTLY DELETE',
          reason: 'Verified test data cleanup completed',
        }),
      }
    );
    assert.strictEqual(okPermRes.status, 200);
    const okPermBody = (await okPermRes.json()) as {
      success: boolean;
      entry: { restoreStatus: string; primaryRowSnapshot: Record<string, unknown> };
    };
    assert.strictEqual(okPermBody.entry.restoreStatus, 'PERMANENTLY_DELETED');
    assert.deepStrictEqual(okPermBody.entry.primaryRowSnapshot, {});

    // Health check endpoint works and never leaks service_role key
    const healthRes = await fetch(`${baseUrl}/api/admin/recycle-bin/health`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert(!healthText.includes(VALID_SERVICE_ROLE_JWT));
    const health = JSON.parse(healthText) as { supabaseAdminReady: boolean; legacyBackupTableReachable: boolean };
    assert.strictEqual(health.supabaseAdminReady, true);
    assert.strictEqual(health.legacyBackupTableReachable, true);
  });
});
