import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const PDF_BYTES = Buffer.from('%PDF-1.4\n%Danmaje Supabase Persistence Test PDF\n%%EOF\n', 'utf-8');

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function defaultConflictColumn(table: string): string {
  switch (table) {
    case 'portal_settings':
      return 'key';
    case 'application_drafts':
      return 'draft_key';
    case 'media_engagement':
      return 'media_id';
    case 'blocked_ips':
      return 'ip_address';
    case 'site_analytics_daily':
      return 'date_key';
    case 'agent_card_verifications':
      return 'token';
    default:
      return 'id';
  }
}

interface MockSupabaseState {
  tables: Map<string, Map<string, Record<string, unknown>>>;
  storageObjects: Map<string, { buffer: Buffer; contentType: string }>;
  authUsers: Map<string, { id: string; email: string; password: string; user_metadata: Record<string, unknown> }>;
  failWrites: Map<string, { status: number; code: string; message: string; details?: string | null; hint?: string | null }>;
  failReads: Map<string, { status: number; code: string; message: string; details?: string | null; hint?: string | null }>;
}

function createMockSupabaseServer(state: MockSupabaseState): http.Server {
  return http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyBuf = Buffer.concat(chunks);
    const fullUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = fullUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    const sendJson = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    try {
      // 1. Auth API (/auth/v1/*)
      if (pathname === '/auth/v1/admin/users' && method === 'GET') {
        const filter = (fullUrl.searchParams.get('filter') || '').trim().toLowerCase();
        const users = Array.from(state.authUsers.values())
          .filter((u) => !filter || u.email.toLowerCase().includes(filter))
          .map((u) => ({ id: u.id, email: u.email, user_metadata: u.user_metadata }));
        return sendJson(200, { users });
      }

      if (pathname === '/auth/v1/admin/users' && method === 'POST') {
        const payload = JSON.parse(bodyBuf.toString('utf-8') || '{}') as {
          email?: string;
          password?: string;
          user_metadata?: Record<string, unknown>;
        };
        const email = String(payload.email || '').trim().toLowerCase();
        if (!email) return sendJson(400, { error: 'Email required' });
        const id = `auth_${crypto.randomUUID()}`;
        state.authUsers.set(email, {
          id,
          email,
          password: String(payload.password || ''),
          user_metadata: payload.user_metadata || {},
        });
        return sendJson(200, { id, email, user_metadata: payload.user_metadata || {} });
      }

      if (pathname.startsWith('/auth/v1/admin/users/') && method === 'PUT') {
        const targetId = decodeURIComponent(pathname.slice('/auth/v1/admin/users/'.length));
        const payload = JSON.parse(bodyBuf.toString('utf-8') || '{}') as {
          password?: string;
          user_metadata?: Record<string, unknown>;
        };
        const found = Array.from(state.authUsers.values()).find((u) => u.id === targetId);
        if (!found) return sendJson(404, { error: 'User not found' });
        if (payload.password) found.password = payload.password;
        if (payload.user_metadata) found.user_metadata = { ...found.user_metadata, ...payload.user_metadata };
        return sendJson(200, { id: found.id, email: found.email, user_metadata: found.user_metadata });
      }

      if (pathname === '/auth/v1/token' && method === 'POST') {
        const payload = JSON.parse(bodyBuf.toString('utf-8') || '{}') as { email?: string; password?: string };
        const email = String(payload.email || '').trim().toLowerCase();
        const user = state.authUsers.get(email);
        if (!user || user.password !== payload.password) {
          return sendJson(400, { error: 'Invalid login credentials' });
        }
        return sendJson(200, {
          access_token: `supa_jwt_${user.id}`,
          refresh_token: `supa_ref_${user.id}`,
          expires_in: 3600,
          user: { id: user.id, email: user.email, user_metadata: user.user_metadata },
        });
      }

      // 2. Storage API (/storage/v1/*)
      if (pathname === '/storage/v1/bucket' && method === 'GET') {
        return sendJson(200, [
          { id: 'portal-public-media', name: 'portal-public-media', public: true },
          { id: 'media-vault', name: 'media-vault', public: false },
        ]);
      }

      if (pathname.startsWith('/storage/v1/object/upload/sign/') && method === 'POST') {
        const rest = pathname.slice('/storage/v1/object/upload/sign/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) return sendJson(400, { error: 'Invalid bucket/path' });
        const bucket = rest.slice(0, slashIdx);
        const rawPath = rest.slice(slashIdx + 1);
        const token = `sig_${crypto.randomBytes(8).toString('hex')}`;
        return sendJson(200, {
          url: `/object/upload/sign/${bucket}/${rawPath}?token=${token}`,
          token,
        });
      }

      if (
        (pathname.startsWith('/storage/v1/object/upload/sign/') && method === 'PUT') ||
        (pathname.startsWith('/storage/v1/object/') &&
          !pathname.startsWith('/storage/v1/object/info/') &&
          !pathname.startsWith('/storage/v1/object/sign/') &&
          method === 'POST')
      ) {
        const prefix = pathname.startsWith('/storage/v1/object/upload/sign/')
          ? '/storage/v1/object/upload/sign/'
          : '/storage/v1/object/';
        const rest = pathname.slice(prefix.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) return sendJson(400, { error: 'Invalid bucket/path' });
        const bucket = rest.slice(0, slashIdx);
        const cleanPath = decodeURIComponent(rest.slice(slashIdx + 1)).replace(/^\/+/, '');
        const contentType = String(req.headers['content-type'] || 'application/octet-stream');
        state.storageObjects.set(`${bucket}/${cleanPath}`, {
          buffer: bodyBuf,
          contentType,
        });
        return sendJson(200, { Key: `${bucket}/${cleanPath}`, Id: `${bucket}/${cleanPath}` });
      }

      if (pathname.startsWith('/storage/v1/object/info/') && method === 'GET') {
        let rest = pathname.slice('/storage/v1/object/info/'.length);
        if (rest.startsWith('public/')) {
          rest = rest.slice('public/'.length);
        }
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) return sendJson(400, { error: 'Invalid path' });
        const bucket = rest.slice(0, slashIdx);
        const cleanPath = decodeURIComponent(rest.slice(slashIdx + 1)).replace(/^\/+/, '');
        const item = state.storageObjects.get(`${bucket}/${cleanPath}`);
        if (!item) return sendJson(404, { error: 'Object not found' });
        return sendJson(200, {
          size: item.buffer.length,
          content_type: item.contentType,
          metadata: { size: item.buffer.length, mimetype: item.contentType },
        });
      }

      if (pathname.startsWith('/storage/v1/object/sign/') && method === 'POST') {
        const rest = pathname.slice('/storage/v1/object/sign/'.length);
        return sendJson(200, {
          signedURL: `/object/sign/${rest}?token=dl_mock_tok`,
        });
      }

      if (pathname.startsWith('/storage/v1/object/') && (method === 'GET' || method === 'HEAD')) {
        let rest = pathname.slice('/storage/v1/object/'.length);
        if (rest.startsWith('public/')) {
          rest = rest.slice('public/'.length);
        }
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) return sendJson(400, { error: 'Invalid path' });
        const bucket = rest.slice(0, slashIdx);
        const cleanPath = decodeURIComponent(rest.slice(slashIdx + 1)).replace(/^\/+/, '');
        const item = state.storageObjects.get(`${bucket}/${cleanPath}`);
        if (!item) return sendJson(404, { error: 'Object not found' });

        if (method === 'HEAD') {
          res.writeHead(200, {
            'Content-Type': item.contentType,
            'Content-Length': String(item.buffer.length),
          });
          return res.end();
        }

        const range = req.headers.range;
        if (typeof range === 'string') {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
          if (match) {
            const total = item.buffer.length;
            const start = match[1] ? Number.parseInt(match[1], 10) : 0;
            const end = match[2] ? Math.min(Number.parseInt(match[2], 10), total - 1) : total - 1;
            if (start <= end && start < total) {
              const slice = item.buffer.subarray(start, end + 1);
              res.writeHead(206, {
                'Content-Type': item.contentType,
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Content-Length': String(slice.length),
                'Accept-Ranges': 'bytes',
              });
              return res.end(slice);
            }
          }
        }

        res.writeHead(200, {
          'Content-Type': item.contentType,
          'Content-Length': String(item.buffer.length),
          'Accept-Ranges': 'bytes',
        });
        return res.end(item.buffer);
      }

      if (pathname.startsWith('/storage/v1/object/') && method === 'DELETE') {
        const rest = pathname.slice('/storage/v1/object/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx > 0) {
          const bucket = rest.slice(0, slashIdx);
          const cleanPath = decodeURIComponent(rest.slice(slashIdx + 1)).replace(/^\/+/, '');
          state.storageObjects.delete(`${bucket}/${cleanPath}`);
        }
        return sendJson(200, { message: 'Deleted' });
      }

      // 3. PostgREST API (/rest/v1/<table>)
      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.slice('/rest/v1/'.length).replace(/\/+$/g, '');
        if (!state.tables.has(table)) {
          state.tables.set(table, new Map());
        }
        const tableMap = state.tables.get(table)!;

        if (method === 'GET') {
          const readErr = state.failReads.get(table);
          if (readErr) {
            return sendJson(readErr.status, {
              code: readErr.code,
              message: readErr.message,
              details: readErr.details ?? null,
              hint: readErr.hint ?? null,
            });
          }
          let rows = Array.from(tableMap.values());
          for (const [k, v] of fullUrl.searchParams.entries()) {
            if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
            if (v.startsWith('eq.')) {
              const expected = v.slice(3);
              rows = rows.filter((r) => String(r[k] ?? '') === expected);
            }
          }
          const orderParam = fullUrl.searchParams.get('order');
          if (orderParam) {
            const [col, dir] = orderParam.split('.');
            const desc = dir === 'desc';
            rows.sort((a, b) => {
              const av = String(a[col] ?? '');
              const bv = String(b[col] ?? '');
              return desc ? bv.localeCompare(av) : av.localeCompare(bv);
            });
          }
          const offset = Number(fullUrl.searchParams.get('offset') || 0);
          const limitRaw = fullUrl.searchParams.get('limit');
          const limit = limitRaw ? Number(limitRaw) : rows.length;
          const sliced = rows.slice(offset, offset + limit);
          return sendJson(200, sliced);
        }

        if (method === 'POST') {
          const injected = state.failWrites.get(`POST:${table}`) ?? state.failWrites.get(table);
          if (injected) {
            return sendJson(injected.status, {
              code: injected.code,
              message: injected.message,
              details: injected.details ?? null,
              hint: injected.hint ?? null,
            });
          }
          const preferHeader = String(req.headers.prefer || '').toLowerCase();
          const ignoreDuplicates = preferHeader.includes('resolution=ignore-duplicates');
          const conflictCol = fullUrl.searchParams.get('on_conflict') || defaultConflictColumn(table);
          const raw = JSON.parse(bodyBuf.toString('utf-8') || '[]');
          const items = (Array.isArray(raw) ? raw : [raw]) as Record<string, unknown>[];
          const nowIso = new Date().toISOString();
          for (const row of items) {
            const key = String(row[conflictCol] ?? crypto.randomUUID());
            const existing = tableMap.get(key);
            if (ignoreDuplicates && existing) {
              continue;
            }
            tableMap.set(key, {
              ...(existing || {}),
              ...row,
              created_at: row.created_at ?? existing?.created_at ?? nowIso,
              updated_at: nowIso,
            });
          }
          return sendJson(201, items);
        }

        if (method === 'PATCH') {
          const injected = state.failWrites.get(`PATCH:${table}`) ?? state.failWrites.get(table);
          if (injected) {
            return sendJson(injected.status, {
              code: injected.code,
              message: injected.message,
              details: injected.details ?? null,
              hint: injected.hint ?? null,
            });
          }
          const patch = JSON.parse(bodyBuf.toString('utf-8') || '{}') as Record<string, unknown>;
          const filters: Array<[string, string]> = [];
          for (const [k, v] of fullUrl.searchParams.entries()) {
            if (v.startsWith('eq.')) {
              filters.push([k, v.slice(3)]);
            }
          }
          const nowIso = new Date().toISOString();
          const updatedRows: Record<string, unknown>[] = [];
          for (const [rowKey, rowVal] of tableMap.entries()) {
            const matches = filters.every(([k, expected]) => String(rowVal[k] ?? '') === expected);
            if (matches) {
              const next = {
                ...rowVal,
                ...patch,
                updated_at: nowIso,
              };
              tableMap.set(rowKey, next);
              updatedRows.push(next);
            }
          }
          return sendJson(200, updatedRows);
        }

        if (method === 'DELETE') {
          for (const [k, v] of fullUrl.searchParams.entries()) {
            if (v.startsWith('eq.')) {
              const expected = v.slice(3);
              for (const [rowKey, rowVal] of tableMap.entries()) {
                if (String(rowVal[k] ?? '') === expected) {
                  tableMap.delete(rowKey);
                }
              }
            }
          }
          res.writeHead(204);
          return res.end();
        }
      }

      return sendJson(404, { error: `Unhandled mock Supabase route: ${method} ${pathname}` });
    } catch (err) {
      return sendJson(500, { error: err instanceof Error ? err.message : 'Mock Supabase error' });
    }
  });
}

describe('Supabase PostgreSQL, Auth & Storage End-to-End Persistence Suite', () => {
  const supaState: MockSupabaseState = {
    tables: new Map(),
    storageObjects: new Map(),
    authUsers: new Map(),
    failWrites: new Map(),
    failReads: new Map(),
  };

  let mockSupaServer: http.Server;
  let mockSupaBaseUrl = '';
  let originalFetch: typeof globalThis.fetch;
  let envSnapshot: Record<string, string | undefined> = {};

  let tmpDir1 = '';
  let tmpDir2 = '';
  let app1Server: http.Server;
  let app1Url = '';
  let app2Server: http.Server;
  let app2Url = '';

  let adminToken = '';
  let createdProjectId = '';
  let createdNewsId = '';
  let createdApplicationId = '';
  const createdApplicationRef = 'DAN-EMP-2026-95120';
  let publicDirectUploadId = '';
  let privateCitizenUploadId = '';
  let createdBackupId = '';
  let agentId = '';
  let agentToken = '';
  let agentSessionToken = '';
  let agentPassportUrl = '';
  let agentReportId = '';
  let agentEc8aUrl = '';

  before(async () => {
    originalFetch = globalThis.fetch;
    envSnapshot = {
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      PERSISTENT_DATA_DIR: process.env.PERSISTENT_DATA_DIR,
      VERCEL: process.env.VERCEL,
    };

    mockSupaServer = createMockSupabaseServer(supaState);
    await new Promise<void>((resolve) => {
      mockSupaServer.listen(0, '127.0.0.1', () => {
        const addr = mockSupaServer.address();
        assert(addr && typeof addr === 'object');
        mockSupaBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (rawUrl.startsWith(MOCK_SUPABASE_ORIGIN)) {
        const rewritten = `${mockSupaBaseUrl}${rawUrl.slice(MOCK_SUPABASE_ORIGIN.length)}`;
        return originalFetch(rewritten, init);
      }
      return originalFetch(input, init);
    }) as typeof globalThis.fetch;

    tmpDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-t1-'));
    tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-t2-'));

    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = 'mock_supabase_anon_key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock_supabase_service_role_key';
    process.env.PERSISTENT_DATA_DIR = tmpDir1;
    process.env.VERCEL = '1';

    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app1 = createApiApp({ disableAutoBackup: true });
    await new Promise<void>((resolve) => {
      app1Server = app1.listen(0, '127.0.0.1', () => {
        const addr = app1Server.address();
        assert(addr && typeof addr === 'object');
        app1Url = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (app1Server) {
      await new Promise<void>((resolve) => app1Server.close(() => resolve()));
    }
    if (app2Server) {
      await new Promise<void>((resolve) => app2Server.close(() => resolve()));
    }
    if (mockSupaServer) {
      await new Promise<void>((resolve) => mockSupaServer.close(() => resolve()));
    }
    if (originalFetch) {
      globalThis.fetch = originalFetch;
    }

    for (const [key, val] of Object.entries(envSnapshot)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }

    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    for (const dir of [tmpDir1, tmpDir2]) {
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  test('1. /api/health confirms Supabase PostgreSQL + Storage hydration & initial seed tables', async () => {
    const res = await fetch(`${app1Url}/api/health`);
    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as {
      supabase: {
        configured: boolean;
        hasUrl: boolean;
        hasServiceRoleKey: boolean;
        projectHost: string;
        hydrated: boolean;
        lastHydrationError: string | null;
        livePing: { reachable: boolean; bucketsCount: number };
      };
    };

    assert.strictEqual(body.supabase.configured, true);
    assert.strictEqual(body.supabase.hasUrl, true);
    assert.strictEqual(body.supabase.hasServiceRoleKey, true);
    assert.strictEqual(body.supabase.projectHost, 'nfnoeejwdtcrmynxffud.supabase.co');
    assert.strictEqual(body.supabase.hydrated, true);
    assert.strictEqual(body.supabase.lastHydrationError, null);
    assert.strictEqual(body.supabase.livePing.reachable, true);
    assert.strictEqual(body.supabase.livePing.bucketsCount, 2);

    assert.strictEqual(supaState.tables.get('portal_settings')?.has('portal_seeded_v1'), true);
    assert.ok((supaState.tables.get('projects')?.size || 0) >= 1);
    assert.ok((supaState.tables.get('elections')?.size || 0) >= 1);
    assert.ok((supaState.tables.get('media_vault_assets')?.size || 0) >= 4);
  });

  test('2. Admin login provisions Supabase Auth session & CMS mutations write directly to PostgreSQL', async () => {
    const loginRes = await fetch(`${app1Url}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'yakubusanishagari@gmail.com',
        password: 'Shagari234#',
        rememberMe: false,
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    const loginData = (await loginRes.json()) as {
      token: string;
      supabaseSession?: { accessToken: string; refreshToken: string };
    };
    assert.ok(loginData.token);
    assert.ok(loginData.supabaseSession?.accessToken.startsWith('supa_jwt_'));
    assert.ok(supaState.authUsers.has('yakubusanishagari@gmail.com'));
    adminToken = loginData.token;

    const projRes = await fetch(`${app1Url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Supabase Authoritative Solar Clinic',
        category: 'Healthcare',
        location: 'Shagari Town',
        status: 'Ongoing',
        year: '2026',
        description: 'Persisted in PostgreSQL projects table.',
      }),
    });
    assert.strictEqual(projRes.status, 201);
    const proj = (await projRes.json()) as { id: string };
    createdProjectId = proj.id;
    assert.strictEqual(supaState.tables.get('projects')?.get(createdProjectId)?.title, 'Supabase Authoritative Solar Clinic');

    const newsRes = await fetch(`${app1Url}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'PostgreSQL Verified Press Brief',
        excerpt: 'Press release verifying durable Supabase PostgreSQL persistence.',
        content: 'Full editorial content stored directly in PostgreSQL news_articles.',
        date: '2026-06-12',
        author: 'Directorate of Media',
        category: 'Constituency News',
        imageUrl: 'https://nfnoeejwdtcrmynxffud.supabase.co/storage/v1/object/public/portal-public-media/public/news/banner.jpg',
      }),
    });
    assert.strictEqual(newsRes.status, 201);
    const news = (await newsRes.json()) as { id: string };
    createdNewsId = news.id;
    assert.strictEqual(supaState.tables.get('news_articles')?.has(createdNewsId), true);
  });

  test('3. Citizen application submission + Admin approval syncs immediately across public tracking & PostgreSQL', async () => {
    const appRes = await fetch(`${app1Url}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referenceNumber: createdApplicationRef,
        programId: 'prog-1',
        programTitle: 'Agricultural Support Scheme',
        applicantName: 'Hafsatu Bello Yabo',
        email: 'hafsatu@example.com',
        phone: '+2348069998877',
        wardOrTown: 'Yabo Central Ward',
        qualifications: 'Farmers Cooperative Member',
        statement: 'Requesting dry-season irrigation water pump grant.',
      }),
    });
    assert.strictEqual(appRes.status, 201);
    const createdApp = (await appRes.json()) as { id: string; status: string };
    createdApplicationId = createdApp.id;
    assert.strictEqual(supaState.tables.get('program_applications')?.get(createdApplicationId)?.status, 'SUBMITTED');

    const approveRes = await fetch(`${app1Url}/api/applications/${encodeURIComponent(createdApplicationId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        status: 'APPROVED',
        currentStage: 'APPROVED',
        publicFeedback: 'Verified by Yabo Ward Screening Committee.',
      }),
    });
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(supaState.tables.get('program_applications')?.get(createdApplicationId)?.status, 'APPROVED');

    const trackRes = await fetch(
      `${app1Url}/api/applications/track?ref=${encodeURIComponent(createdApplicationRef)}&verifier=${encodeURIComponent('+2348069998877')}`
    );
    assert.strictEqual(trackRes.status, 200);
    const tracked = (await trackRes.json()) as { status: string; publicFeedback: string };
    assert.strictEqual(tracked.status, 'APPROVED');
    assert.strictEqual(tracked.publicFeedback, 'Verified by Yabo Ward Screening Committee.');
  });

  test('4. Direct signed browser-to-Supabase Storage uploads (public + private) persist metadata in PostgreSQL', async () => {
    // 4a. Unauthenticated caller cannot sign upload into portal-public-media
    const anonSign = await fetch(`${app1Url}/api/uploads/supabase-sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bucket: 'portal-public-media',
        storagePath: 'public/gallery/blocked.png',
      }),
    });
    assert.strictEqual(anonSign.status, 401);

    // 4b. Admin signed direct upload -> portal-public-media
    const pubPath = 'public/projects/upl_direct_pub_1_banner.png';
    const pubSignRes = await fetch(`${app1Url}/api/uploads/supabase-sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        bucket: 'portal-public-media',
        storagePath: pubPath,
        upsert: true,
      }),
    });
    assert.strictEqual(pubSignRes.status, 200);
    const pubSign = (await pubSignRes.json()) as { signedUrl: string; bucket: string; path: string };
    assert.ok(pubSign.signedUrl.startsWith(MOCK_SUPABASE_ORIGIN));

    const putPubRes = await fetch(pubSign.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: PNG_BYTES,
    });
    assert.strictEqual(putPubRes.status, 200);
    assert.strictEqual(supaState.storageObjects.has(`portal-public-media/${pubPath}`), true);

    const verifyPubRes = await fetch(`${app1Url}/api/uploads/supabase-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'portal-public-media', storagePath: pubPath }),
    });
    assert.strictEqual((await verifyPubRes.json() as { exists: boolean }).exists, true);

    const regPubRes = await fetch(`${app1Url}/api/admin/uploads/register-cloud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        id: 'upl_direct_pub_1',
        fileName: 'solar-banner.png',
        mimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        visibility: 'public',
        category: 'projects',
        folder: 'Projects',
        cloudUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/public/portal-public-media/${pubPath}`,
        cloudPath: pubPath,
      }),
    });
    assert.strictEqual(regPubRes.status, 201);
    const regPubData = (await regPubRes.json()) as { file: { id: string; url: string } };
    publicDirectUploadId = regPubData.file.id;
    assert.strictEqual(supaState.tables.get('media_vault_assets')?.get(publicDirectUploadId)?.storage_bucket, 'portal-public-media');

    // 4b-2. Gallery photo direct upload with storageBucket payload via /api/uploads/register-supabase
    const galleryPath = 'gallery---videos/sup_test_photo/gallery_photo.png';
    supaState.storageObjects.set(`portal-public-media/${galleryPath}`, {
      contentType: 'image/png',
      buffer: PNG_BYTES,
    });
    const regGalleryRes = await fetch(`${app1Url}/api/uploads/register-supabase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fileName: 'gallery_photo.png',
        mimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        visibility: 'public',
        category: 'admin-gallery',
        folder: 'Gallery & Videos',
        storageBucket: 'portal-public-media',
        storagePath: galleryPath,
        cloudUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/public/portal-public-media/${galleryPath}`,
      }),
    });
    assert.strictEqual(regGalleryRes.status, 201);
    const regGalleryData = (await regGalleryRes.json()) as { id: string; storageBucket?: string };
    assert.strictEqual(supaState.tables.get('media_vault_assets')?.get(regGalleryData.id)?.storage_bucket, 'portal-public-media');

    // 4c. Citizen private PDF direct upload -> media-vault/citizens/...
    const citPath = 'citizens/upl_citizen_doc_1_certificate.pdf';
    const citSignRes = await fetch(`${app1Url}/api/uploads/supabase-sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bucket: 'media-vault',
        storagePath: citPath,
        upsert: true,
      }),
    });
    assert.strictEqual(citSignRes.status, 200);
    const citSign = (await citSignRes.json()) as { signedUrl: string };

    const putCitRes = await fetch(citSign.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: PDF_BYTES,
    });
    assert.strictEqual(putCitRes.status, 200);

    const regCitRes = await fetch(`${app1Url}/api/uploads/register-supabase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'upl_citizen_doc_1',
        fileName: 'indigene-certificate.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF_BYTES.length,
        sha256: sha256Hex(PDF_BYTES),
        visibility: 'public', // Public callers must be downgraded to private
        category: 'empowerment_document',
        bucket: 'media-vault',
        storagePath: citPath,
      }),
    });
    assert.strictEqual(regCitRes.status, 201);
    const regCitData = (await regCitRes.json()) as { id: string; visibility: string };
    privateCitizenUploadId = regCitData.id;
    assert.strictEqual(regCitData.visibility, 'private');

    const anonFileRes = await fetch(`${app1Url}/api/files/${encodeURIComponent(privateCitizenUploadId)}`);
    assert.strictEqual(anonFileRes.status, 401);

    const adminFileRes = await fetch(`${app1Url}/api/files/${encodeURIComponent(privateCitizenUploadId)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(adminFileRes.status, 200);
    assert.ok(Buffer.from(await adminFileRes.arrayBuffer()).equals(PDF_BYTES));
  });

  test('5. Agent registration, ID card signed Supabase upload & approval, EC8A upload & review sync with PostgreSQL', async () => {
    const regRes = await fetch(`${app1Url}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Abubakar Sani Supabase',
        gender: 'Male',
        phone: '+2348097776655',
        email: 'abubakar.supa@danmayeyabo.gov.ng',
        localGovernment: 'Yabo',
        ward: 'Yabo Central Ward',
        pollingUnitName: 'Supa Polling Unit 088',
        pollingUnitCode: '01/05/01/088',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        password: 'AgentPassword2026!',
        residentialAddress: 'No 5 Kofar Atiku Road, Yabo',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const reg = (await regRes.json()) as {
      agentToken: string;
      assignedToken: string;
      supabaseSession?: { accessToken: string };
      agent: { id: string };
    };
    agentId = reg.agent.id;
    agentToken = reg.assignedToken;
    agentSessionToken = reg.agentToken;
    assert.ok(reg.supabaseSession?.accessToken.startsWith('supa_jwt_'));
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.has(agentId), true);

    // Direct signed passport upload into media-vault/agents/<agentId>/...
    const passportStoragePath = `agents/${agentId}/passport_photo.png`;
    const passSignRes = await fetch(`${app1Url}/api/uploads/supabase-sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentSessionToken },
      body: JSON.stringify({
        bucket: 'media-vault',
        storagePath: passportStoragePath,
        upsert: true,
      }),
    });
    assert.strictEqual(passSignRes.status, 200);
    const passSign = (await passSignRes.json()) as { signedUrl: string };
    await fetch(passSign.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: PNG_BYTES,
    });

    const regPassportRes = await fetch(`${app1Url}/api/agents/upload-passport`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentSessionToken },
      body: JSON.stringify({
        fileName: 'passport.png',
        mimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        storagePath: passportStoragePath,
        cloudDownloadUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/${passportStoragePath}`,
      }),
    });
    assert.strictEqual(regPassportRes.status, 201);
    agentPassportUrl = ((await regPassportRes.json()) as { url: string }).url;

    const enrollRes = await fetch(`${app1Url}/api/agents/id-card/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentSessionToken },
      body: JSON.stringify({
        fullName: 'Abubakar Sani Supabase',
        gender: 'Male',
        phone: '+2348097776655',
        email: 'abubakar.supa@danmayeyabo.gov.ng',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        residentialAddress: 'No 5 Kofar Atiku Road, Yabo',
        passportPhotoUrl: agentPassportUrl,
      }),
    });
    assert.strictEqual(enrollRes.status, 200);

    const approveCardRes = await fetch(`${app1Url}/api/admin/id-cards/${encodeURIComponent(agentId)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Supabase card verified.' }),
    });
    assert.strictEqual(approveCardRes.status, 200);
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(agentId)?.id_card_status, 'APPROVED');

    // Submit election report + direct EC8A upload
    const reportRes = await fetch(`${app1Url}/api/agents/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentSessionToken },
      body: JSON.stringify({
        totalRegisteredVoters: 600,
        totalAccreditedVoters: 450,
        totalValidVotes: 430,
        rejectedVotes: 20,
        danmajeVotes: 300,
        danmajePartyName: 'APC',
        opponentVotes: 110,
        opponentPartyName: 'PDP',
        otherPartyVotes: 20,
        otherPartyName: 'NNPP',
      }),
    });
    assert.strictEqual(reportRes.status, 201);
    const reportBody = (await reportRes.json()) as {
      primarySaved: boolean;
      secondarySyncStatus: string;
      secondaryFailures: unknown[];
      report: { id: string };
    };
    assert.strictEqual(reportBody.primarySaved, true);
    assert.strictEqual(reportBody.secondarySyncStatus, 'synced');
    assert.strictEqual(reportBody.secondaryFailures.length, 0);
    agentReportId = reportBody.report.id;

    const ec8aStoragePath = `agents/${agentId}/ec8a_sheet.png`;
    const ec8aSignRes = await fetch(`${app1Url}/api/uploads/supabase-sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentSessionToken },
      body: JSON.stringify({
        bucket: 'media-vault',
        storagePath: ec8aStoragePath,
        upsert: true,
      }),
    });
    assert.strictEqual(ec8aSignRes.status, 200);
    const ec8aSign = (await ec8aSignRes.json()) as { signedUrl: string };
    await fetch(ec8aSign.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: PNG_BYTES,
    });

    const ec8aRegRes = await fetch(`${app1Url}/api/agents/ec8a/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentSessionToken },
      body: JSON.stringify({
        fileName: 'ec8a_sheet.png',
        mimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        reportId: agentReportId,
        storagePath: ec8aStoragePath,
        cloudDownloadUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/${ec8aStoragePath}`,
      }),
    });
    assert.strictEqual(ec8aRegRes.status, 201);
    const ec8aRegData = (await ec8aRegRes.json()) as {
      primarySaved: boolean;
      secondarySyncStatus: string;
      secondaryFailures: unknown[];
      report: { ec8aPhotoUrl: string };
    };
    assert.strictEqual(ec8aRegData.primarySaved, true);
    assert.strictEqual(ec8aRegData.secondarySyncStatus, 'synced');
    assert.strictEqual(ec8aRegData.secondaryFailures.length, 0);
    agentEc8aUrl = ec8aRegData.report.ec8aPhotoUrl;

    const reviewRes = await fetch(`${app1Url}/api/admin/ec8a/${encodeURIComponent(agentReportId)}/review`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'APPROVED', notes: 'EC8A approved on Supabase.' }),
    });
    assert.strictEqual(reviewRes.status, 200);
    assert.strictEqual(
      supaState.tables.get('election_reports')?.get(agentReportId)?.evidence_verified_status,
      'APPROVED'
    );
  });

  test('6. PostgreSQL portal_backups snapshot creation & safe non-destructive restore reconcile records', async () => {
    const bkpRes = await fetch(`${app1Url}/api/admin/backups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(bkpRes.status, 201);
    const bkpMeta = (await bkpRes.json()) as { id: string; sha256: string };
    createdBackupId = bkpMeta.id;
    assert.strictEqual(supaState.tables.get('portal_backups')?.has(createdBackupId), true);

    // Add a newer valid project after backup
    const newerProjRes = await fetch(`${app1Url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Newer Production Project After Snapshot',
        category: 'Education',
        location: 'Yabo',
        status: 'Proposed',
        year: '2026',
        description: 'Must be preserved during default non-destructive restore.',
      }),
    });
    assert.strictEqual(newerProjRes.status, 201);
    const newerProj = (await newerProjRes.json()) as { id: string };

    // Default restore uses safe non-destructive reconciliation (NEVER deletes newer records!)
    const safeRestoreRes = await fetch(`${app1Url}/api/admin/backups/${encodeURIComponent(createdBackupId)}/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(safeRestoreRes.status, 200);
    const safeRestoreBody = (await safeRestoreRes.json()) as {
      reconcileMode: string;
      preservedCounts: Record<string, number>;
    };
    assert.strictEqual(safeRestoreBody.reconcileMode, 'merge_safe');
    assert.ok((safeRestoreBody.preservedCounts.projects || 0) >= 1);

    const projectsAfterSafe = (await (await fetch(`${app1Url}/api/projects`)).json()) as Array<{ id: string }>;
    assert.strictEqual(projectsAfterSafe.some((p) => p.id === createdProjectId), true);
    assert.strictEqual(projectsAfterSafe.some((p) => p.id === newerProj.id), true);

    // Destructive pruning ONLY happens when explicitly authorized with exact confirmation phrase
    const exactRestoreRes = await fetch(`${app1Url}/api/admin/backups/${encodeURIComponent(createdBackupId)}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        reconcileMode: 'replace_exact',
        confirmDestructivePurge: true,
        confirmationPhrase: 'PURGE RECORDS NOT IN SNAPSHOT',
      }),
    });
    assert.strictEqual(exactRestoreRes.status, 200);
    const exactRestoreBody = (await exactRestoreRes.json()) as { reconcileMode: string };
    assert.strictEqual(exactRestoreBody.reconcileMode, 'replace_exact');

    const projectsAfterExact = (await (await fetch(`${app1Url}/api/projects`)).json()) as Array<{ id: string }>;
    assert.strictEqual(projectsAfterExact.some((p) => p.id === createdProjectId), true);
    assert.strictEqual(projectsAfterExact.some((p) => p.id === newerProj.id), false);
  });

  test('7. Simulated Vercel Cold-Start Redeploy (full local wipe) recovers all DB records, statuses & Storage files', async () => {
    // Shut down app1 and wipe tmpDir1 completely
    await new Promise<void>((resolve) => app1Server.close(() => resolve()));
    fs.rmSync(tmpDir1, { recursive: true, force: true });

    // Point a fresh Express instance at clean empty tmpDir2
    process.env.PERSISTENT_DATA_DIR = tmpDir2;
    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app2 = createApiApp({ disableAutoBackup: true });
    await new Promise<void>((resolve) => {
      app2Server = app2.listen(0, '127.0.0.1', () => {
        const addr = app2Server.address();
        assert(addr && typeof addr === 'object');
        app2Url = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // 7a. CMS Projects & News recovered purely from PostgreSQL
    const projects = (await (await fetch(`${app2Url}/api/projects`)).json()) as Array<{ id: string; title: string }>;
    assert.ok(projects.some((p) => p.id === createdProjectId && p.title === 'Supabase Authoritative Solar Clinic'));

    const newsList = (await (await fetch(`${app2Url}/api/news`)).json()) as Array<{ id: string }>;
    assert.ok(newsList.some((n) => n.id === createdNewsId));

    // 7b. Approved Citizen Application recovered purely from PostgreSQL
    const tracked = (await (
      await fetch(
        `${app2Url}/api/applications/track?ref=${encodeURIComponent(createdApplicationRef)}&verifier=${encodeURIComponent('+2348069998877')}`
      )
    ).json()) as { status: string; publicFeedback: string };
    assert.strictEqual(tracked.status, 'APPROVED');
    assert.strictEqual(tracked.publicFeedback, 'Verified by Yabo Ward Screening Committee.');

    // 7c. Admin re-login + Direct-uploaded public & private files stream from Supabase Storage with Byte-Range
    const reLoginRes = await fetch(`${app2Url}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'yakubusanishagari@gmail.com',
        password: 'Shagari234#',
      }),
    });
    assert.strictEqual(reLoginRes.status, 200);
    const reAdminToken = ((await reLoginRes.json()) as { token: string }).token;

    const pubRangeRes = await fetch(`${app2Url}/api/files/${encodeURIComponent(publicDirectUploadId)}`, {
      headers: { Range: 'bytes=0-7' },
    });
    assert.strictEqual(pubRangeRes.status, 206);
    assert.ok(Buffer.from(await pubRangeRes.arrayBuffer()).equals(PNG_BYTES.subarray(0, 8)));

    const privStreamRes = await fetch(`${app2Url}/api/files/${encodeURIComponent(privateCitizenUploadId)}`, {
      headers: { Authorization: `Bearer ${reAdminToken}` },
    });
    assert.strictEqual(privStreamRes.status, 200);
    assert.ok(Buffer.from(await privStreamRes.arrayBuffer()).equals(PDF_BYTES));

    // 7d. Deleting a cloud asset clears both PostgreSQL media_vault_assets and Supabase Storage bucket object
    const delRes = await fetch(`${app2Url}/api/admin/uploads/${encodeURIComponent(publicDirectUploadId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${reAdminToken}` },
    });
    assert.strictEqual(delRes.status, 200);
    assert.strictEqual(supaState.tables.get('media_vault_assets')?.has(publicDirectUploadId), false);
    assert.strictEqual(supaState.storageObjects.has('portal-public-media/public/projects/upl_direct_pub_1_banner.png'), false);

    // 7e. Agent re-login + Approved ID card, QR verification & EC8A evidence intact
    const agentLoginRes = await fetch(`${app2Url}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: agentToken, password: 'AgentPassword2026!' }),
    });
    assert.strictEqual(agentLoginRes.status, 200);
    const reAgentSession = ((await agentLoginRes.json()) as { agentToken: string }).agentToken;

    const agentSessData = (await (
      await fetch(`${app2Url}/api/agents/session`, {
        headers: { 'X-Agent-Session': reAgentSession },
      })
    ).json()) as {
      agent: { idCardStatus: string };
      reports: Array<{ id: string; evidenceVerifiedStatus: string }>;
    };
    assert.strictEqual(agentSessData.agent.idCardStatus, 'APPROVED');
    assert.strictEqual(agentSessData.reports.find((r) => r.id === agentReportId)?.evidenceVerifiedStatus, 'APPROVED');

    const ec8aAfterColdStart = await fetch(`${app2Url}${agentEc8aUrl}`, {
      headers: { 'X-Agent-Session': reAgentSession },
    });
    assert.strictEqual(ec8aAfterColdStart.status, 200);
    assert.ok(Buffer.from(await ec8aAfterColdStart.arrayBuffer()).equals(PNG_BYTES));

    const qrRes = await fetch(`${app2Url}/api/agents/verify-qr?id=${encodeURIComponent(agentId)}&token=${encodeURIComponent(agentToken)}`);
    assert.strictEqual(qrRes.status, 200);
    const qr = (await qrRes.json()) as { valid: boolean; verificationStatus: string };
    assert.strictEqual(qr.valid, true);
    assert.strictEqual(qr.verificationStatus, 'APPROVED');

    // 7f. Backups remain listed in PostgreSQL after cold start
    const backupsRes = await fetch(`${app2Url}/api/admin/backups`, {
      headers: { Authorization: `Bearer ${reAdminToken}` },
    });
    assert.strictEqual(backupsRes.status, 200);
    const backupsPayload = (await backupsRes.json()) as { backups: Array<{ id: string }> };
    assert.ok(backupsPayload.backups.some((b) => b.id === createdBackupId));
  });

  test('8. Projects & News validation, create/edit with images & empty/short fields, and persistence across refresh', async () => {
    const loginRes = await fetch(`${app2Url}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'yakubusanishagari@gmail.com',
        password: 'Shagari234#',
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    const token = ((await loginRes.json()) as { token: string }).token;

    // Upload an image to register for Project & News
    const projImgPath = 'public/projects/proj_test_photo.png';
    supaState.storageObjects.set(`portal-public-media/${projImgPath}`, {
      contentType: 'image/png',
      buffer: PNG_BYTES,
    });
    const regImgRes = await fetch(`${app2Url}/api/uploads/register-supabase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        fileName: 'proj_test_photo.png',
        mimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        sha256: sha256Hex(PNG_BYTES),
        visibility: 'public',
        category: 'admin-project',
        storageBucket: 'portal-public-media',
        storagePath: projImgPath,
        cloudUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/public/portal-public-media/${projImgPath}`,
      }),
    });
    assert.strictEqual(regImgRes.status, 201);
    const uploadedImgUrl = ((await regImgRes.json()) as { url: string }).url;
    assert.ok(uploadedImgUrl.startsWith('/api/files/'));

    // 8a. Create Project with empty description, null optional fields, and uploaded image
    const createProjEmptyDesc = await fetch(`${app2Url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Yabo Solar Water Point',
        category: 'Water & Sanitation',
        location: 'Yabo Ward',
        status: 'Ongoing',
        description: '',
        year: null,
        expenditure: null,
        completionDate: null,
        contractor: null,
        images: [uploadedImgUrl],
      }),
    });
    assert.strictEqual(createProjEmptyDesc.status, 201);
    const savedProj = (await createProjEmptyDesc.json()) as {
      id: string;
      title: string;
      description: string;
      images: string[];
    };
    assert.strictEqual(savedProj.description, '');
    assert.deepStrictEqual(savedProj.images, [uploadedImgUrl]);

    // 8b. Create Project with 4-char description (previously rejected by >=5 rule)
    const createProjShortDesc = await fetch(`${app2Url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Shagari Clinic Borehole',
        category: 'Healthcare',
        location: 'Shagari',
        status: 'Completed',
        description: 'Done',
        images: [uploadedImgUrl],
      }),
    });
    assert.strictEqual(createProjShortDesc.status, 201);

    // 8c. Partial Edit Project preserves existing images and description
    const partialProjUpdate = await fetch(`${app2Url}/api/projects/${encodeURIComponent(savedProj.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Yabo Solar Water Point Phase II',
      }),
    });
    assert.strictEqual(partialProjUpdate.status, 200);
    const partiallyUpdatedProj = (await partialProjUpdate.json()) as {
      title: string;
      images: string[];
      description: string;
    };
    assert.strictEqual(partiallyUpdatedProj.title, 'Yabo Solar Water Point Phase II');
    assert.deepStrictEqual(partiallyUpdatedProj.images, [uploadedImgUrl]);

    // 8d. Full Edit Project with short description and updated image
    const fullProjUpdate = await fetch(`${app2Url}/api/projects/${encodeURIComponent(savedProj.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Yabo Solar Water Point Phase II',
        category: 'Water & Sanitation',
        location: 'Yabo Central',
        status: 'Completed',
        description: 'Live',
        year: '2026',
        expenditure: '₦12,000,000',
        images: [uploadedImgUrl],
      }),
    });
    assert.strictEqual(fullProjUpdate.status, 200);
    assert.strictEqual(
      supaState.tables.get('projects')?.get(savedProj.id)?.description,
      'Live'
    );

    // 8e. Invalid Project returns field-specific error (no generic >=5 chars Zod message)
    const badProjRes = await fetch(`${app2Url}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'X',
        category: 'Education',
        location: 'Y',
        status: 'Ongoing',
      }),
    });
    assert.strictEqual(badProjRes.status, 400);
    const badProjErr = ((await badProjRes.json()) as { error: string }).error;
    assert.ok(badProjErr.includes('Project Title'));
    assert.ok(!badProjErr.includes('expected string to have >=5 characters'));

    // 8f. Create News article with short content (<5 chars), null videoUrl, and uploaded image
    const createNewsRes = await fetch(`${app2Url}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Town Hall Summary',
        category: 'Constituency News',
        author: 'Media Office',
        excerpt: 'Brief update from Yabo',
        content: 'Live',
        imageUrl: uploadedImgUrl,
        videoUrl: null,
        showOnHomepage: true,
        tags: ['Yabo'],
      }),
    });
    assert.strictEqual(createNewsRes.status, 201);
    const savedNews = (await createNewsRes.json()) as {
      id: string;
      content: string;
      imageUrl: string;
    };
    assert.strictEqual(savedNews.content, 'Live');
    assert.strictEqual(savedNews.imageUrl, uploadedImgUrl);

    // 8g. Partial + Full Edit News article
    const partialNewsUpdate = await fetch(`${app2Url}/api/news/${encodeURIComponent(savedNews.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Town Hall Summary Updated',
      }),
    });
    assert.strictEqual(partialNewsUpdate.status, 200);
    const partiallyUpdatedNews = (await partialNewsUpdate.json()) as {
      title: string;
      imageUrl: string;
      content: string;
    };
    assert.strictEqual(partiallyUpdatedNews.title, 'Town Hall Summary Updated');
    assert.strictEqual(partiallyUpdatedNews.imageUrl, uploadedImgUrl);
    assert.strictEqual(partiallyUpdatedNews.content, 'Live');

    const fullNewsUpdate = await fetch(`${app2Url}/api/news/${encodeURIComponent(savedNews.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Town Hall Summary Final',
        category: 'Press Release',
        author: 'Office of the Media Assistant',
        excerpt: 'Official brief from Shagari',
        content: 'Ok',
        imageUrl: uploadedImgUrl,
        videoUrl: '',
        showOnHomepage: true,
        tags: ['Shagari'],
      }),
    });
    assert.strictEqual(fullNewsUpdate.status, 200);
    assert.strictEqual(
      supaState.tables.get('news_articles')?.get(savedNews.id)?.title,
      'Town Hall Summary Final'
    );

    // 8h. Invalid News returns field-specific error (no generic >=5 chars Zod message)
    const badNewsRes = await fetch(`${app2Url}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Valid Headline',
        category: 'Press Release',
        author: 'Media Office',
        excerpt: 'A',
        content: '   ',
      }),
    });
    assert.strictEqual(badNewsRes.status, 400);
    const badNewsErr = ((await badNewsRes.json()) as { error: string }).error;
    assert.ok(badNewsErr.includes('Short Excerpt') || badNewsErr.includes('Full Article Content'));
    assert.ok(!badNewsErr.includes('expected string to have >=5 characters'));

    // 8i. Verify persistence via fresh rehydration / page refresh simulation
    const tmpDir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-t3-'));
    await new Promise<void>((resolve) => app2Server.close(() => resolve()));
    process.env.PERSISTENT_DATA_DIR = tmpDir3;
    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app3 = createApiApp({ disableAutoBackup: true });
    const app3Server = await new Promise<http.Server>((resolve) => {
      const s = app3.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = app3Server.address();
      assert(addr && typeof addr === 'object');
      const app3Url = `http://127.0.0.1:${addr.port}`;

      const projectsAfter = (await (await fetch(`${app3Url}/api/projects`)).json()) as Array<{
        id: string;
        title: string;
        description: string;
        images: string[];
      }>;
      const persistedProj = projectsAfter.find((p) => p.id === savedProj.id);
      assert.ok(persistedProj);
      assert.strictEqual(persistedProj.title, 'Yabo Solar Water Point Phase II');
      assert.strictEqual(persistedProj.description, 'Live');
      assert.deepStrictEqual(persistedProj.images, [uploadedImgUrl]);

      const newsAfter = (await (await fetch(`${app3Url}/api/news`)).json()) as Array<{
        id: string;
        title: string;
        content: string;
        imageUrl: string;
      }>;
      const persistedNews = newsAfter.find((n) => n.id === savedNews.id);
      assert.ok(persistedNews);
      assert.strictEqual(persistedNews.title, 'Town Hall Summary Final');
      assert.strictEqual(persistedNews.content, 'Ok');
      assert.strictEqual(persistedNews.imageUrl, uploadedImgUrl);
    } finally {
      await new Promise<void>((resolve) => app3Server.close(() => resolve()));
      fs.rmSync(tmpDir3, { recursive: true, force: true });
    }
  });

  test('9. EC8A Election Form & Evidence two-stage sync: secondary failure isolation, non-duplicating retry-sync & primary failure rollback', async () => {
    const tmpDir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-t4-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir4;
    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app4 = createApiApp({ disableAutoBackup: true });
    const app4Server = await new Promise<http.Server>((resolve) => {
      const s = app4.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = app4Server.address();
      assert(addr && typeof addr === 'object');
      const app4Url = `http://127.0.0.1:${addr.port}`;

      // 9a. Register Agent B for secondary partial-failure + retry verification
      const regBRes = await fetch(`${app4Url}/api/agents/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Bello Musa EC8A Retry',
          gender: 'Male',
          phone: '+2348091112233',
          email: 'bello.ec8a@danmayeyabo.gov.ng',
          localGovernment: 'Shagari',
          ward: 'Shagari Central Ward',
          pollingUnitName: 'Shagari Polling Unit 019',
          pollingUnitCode: '02/04/01/019',
          partyName: 'APC',
          designation: 'Polling Unit Agent',
          password: 'AgentPassword2026!',
          residentialAddress: 'Shagari Central',
        }),
      });
      assert.strictEqual(regBRes.status, 201);
      const regB = (await regBRes.json()) as { agentToken: string; agent: { id: string } };
      const agentBSession = regB.agentToken;
      const agentBId = regB.agent.id;

      // Inject 403/42501 on secondary tables while primary election_reports succeeds
      supaState.failWrites.set('candidate_vote_scores', {
        status: 403,
        code: '42501',
        message: 'permission denied for table candidate_vote_scores',
        hint: 'GRANT SELECT, INSERT, UPDATE ON public.candidate_vote_scores TO service_role;',
      });
      supaState.failWrites.set('polling_unit_agents', {
        status: 403,
        code: '42501',
        message: 'permission denied for table polling_unit_agents',
        hint: 'GRANT SELECT, INSERT, UPDATE ON public.polling_unit_agents TO service_role;',
      });

      const reportBRes = await fetch(`${app4Url}/api/agents/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBSession },
        body: JSON.stringify({
          totalRegisteredVoters: 500,
          totalAccreditedVoters: 380,
          totalValidVotes: 360,
          rejectedVotes: 20,
          danmajeVotes: 240,
          danmajePartyName: 'APC',
          opponentVotes: 100,
          opponentPartyName: 'PDP',
          otherPartyVotes: 20,
          otherPartyName: 'NNPP',
        }),
      });
      assert.strictEqual(reportBRes.status, 201);
      const reportBBody = (await reportBRes.json()) as {
        primarySaved: boolean;
        secondarySyncStatus: string;
        secondaryFailures: Array<{ table: string; operation: string; status: number; code: string | null }>;
        report: { id: string };
      };
      assert.strictEqual(reportBBody.primarySaved, true);
      assert.strictEqual(reportBBody.secondarySyncStatus, 'partial_failure');
      assert.ok(reportBBody.secondaryFailures.some((f) => f.table === 'candidate_vote_scores' && f.status === 403 && f.code === '42501'));
      assert.ok(reportBBody.secondaryFailures.some((f) => f.table === 'polling_unit_agents' && f.status === 403 && f.code === '42501'));
      assert.strictEqual(supaState.tables.get('election_reports')?.has(reportBBody.report.id), true);

      // Resubmitting should update the existing report idempotently and NEVER create a duplicate report
      const dupRes = await fetch(`${app4Url}/api/agents/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBSession },
        body: JSON.stringify({
          totalRegisteredVoters: 500,
          totalAccreditedVoters: 380,
          totalValidVotes: 360,
          rejectedVotes: 20,
          danmajeVotes: 240,
          danmajePartyName: 'APC',
          opponentVotes: 100,
          opponentPartyName: 'PDP',
          otherPartyVotes: 20,
          otherPartyName: 'NNPP',
        }),
      });
      assert.strictEqual(dupRes.status, 200);
      const dupBody = (await dupRes.json()) as { primarySaved: boolean; report: { id: string } };
      assert.strictEqual(dupBody.primarySaved, true);
      assert.strictEqual(dupBody.report.id, reportBBody.report.id);
      const matchingReports = Array.from(supaState.tables.get('election_reports')?.values() || []).filter(
        (row) => row.polling_unit_code === '02/04/01/019'
      );
      assert.strictEqual(matchingReports.length, 1);

      // Clear secondary errors & run non-duplicating retry-sync
      supaState.failWrites.delete('candidate_vote_scores');
      supaState.failWrites.delete('PATCH:polling_unit_agents');
      supaState.failWrites.delete('polling_unit_agents');

      const retryReportSyncRes = await fetch(
        `${app4Url}/api/agents/reports/${encodeURIComponent(reportBBody.report.id)}/retry-sync`,
        {
          method: 'POST',
          headers: { 'X-Agent-Session': agentBSession },
        }
      );
      assert.strictEqual(retryReportSyncRes.status, 200);
      const retryReportBody = (await retryReportSyncRes.json()) as {
        primarySaved: boolean;
        secondarySyncStatus: string;
        secondaryFailures: unknown[];
      };
      assert.strictEqual(retryReportBody.primarySaved, true);
      assert.strictEqual(retryReportBody.secondarySyncStatus, 'synced');
      assert.strictEqual(retryReportBody.secondaryFailures.length, 0);
      assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(agentBId)?.is_used, true);

      // 9b. EC8A camera upload where ec8a_documents fails, primary election_reports.ec8a_photo_url succeeds
      const ec8aPathB = `agents/${agentBId}/ec8a_retry_sheet.png`;
      supaState.storageObjects.set(`media-vault/${ec8aPathB}`, {
        contentType: 'image/png',
        buffer: PNG_BYTES,
      });
      supaState.failWrites.set('ec8a_documents', {
        status: 403,
        code: '42501',
        message: 'permission denied for table ec8a_documents',
      });

      const ec8aBRes = await fetch(`${app4Url}/api/agents/ec8a/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBSession },
        body: JSON.stringify({
          fileName: 'ec8a_retry_sheet.png',
          mimeType: 'image/png',
          sizeBytes: PNG_BYTES.length,
          sha256: sha256Hex(PNG_BYTES),
          reportId: reportBBody.report.id,
          storagePath: ec8aPathB,
          cloudDownloadUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/${ec8aPathB}`,
        }),
      });
      assert.strictEqual(ec8aBRes.status, 201);
      const ec8aBBody = (await ec8aBRes.json()) as {
        primarySaved: boolean;
        secondarySyncStatus: string;
        secondaryFailures: Array<{ table: string; status: number; code: string | null }>;
        document: { id: string };
      };
      assert.strictEqual(ec8aBBody.primarySaved, true);
      assert.strictEqual(ec8aBBody.secondarySyncStatus, 'partial_failure');
      assert.ok(ec8aBBody.secondaryFailures.some((f) => f.table === 'ec8a_documents' && f.status === 403 && f.code === '42501'));
      assert.ok(supaState.tables.get('election_reports')?.get(reportBBody.report.id)?.ec8a_photo_url);

      // Re-uploading the same evidence or retrying sync creates ZERO duplicate ec8a_documents records
      const ec8aDupRetryRes = await fetch(`${app4Url}/api/agents/ec8a/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBSession },
        body: JSON.stringify({
          fileName: 'ec8a_retry_sheet.png',
          mimeType: 'image/png',
          sizeBytes: PNG_BYTES.length,
          sha256: sha256Hex(PNG_BYTES),
          reportId: reportBBody.report.id,
          storagePath: ec8aPathB,
          cloudDownloadUrl: `${MOCK_SUPABASE_ORIGIN}/storage/v1/object/media-vault/${ec8aPathB}`,
        }),
      });
      assert.strictEqual(ec8aDupRetryRes.status, 200);
      const ec8aDupBody = (await ec8aDupRetryRes.json()) as { document: { id: string } };
      assert.strictEqual(ec8aDupBody.document.id, ec8aBBody.document.id);
      assert.strictEqual(
        electionStore.state.ec8aDocuments.filter((d) => d.reportId === reportBBody.report.id).length,
        1
      );

      supaState.failWrites.delete('ec8a_documents');
      const retryEc8aSyncRes = await fetch(
        `${app4Url}/api/agents/reports/${encodeURIComponent(reportBBody.report.id)}/retry-sync`,
        {
          method: 'POST',
          headers: { 'X-Agent-Session': agentBSession },
        }
      );
      assert.strictEqual(retryEc8aSyncRes.status, 200);
      const retryEc8aBody = (await retryEc8aSyncRes.json()) as {
        primarySaved: boolean;
        secondarySyncStatus: string;
        secondaryFailures: unknown[];
      };
      assert.strictEqual(retryEc8aBody.primarySaved, true);
      assert.strictEqual(retryEc8aBody.secondarySyncStatus, 'synced');
      assert.strictEqual(retryEc8aBody.secondaryFailures.length, 0);
      assert.strictEqual(supaState.tables.get('ec8a_documents')?.has(ec8aBBody.document.id), true);

      // 9c. Complete primary failure on election_reports -> returns 500 with primarySaved: false and leaves NO ghost local report
      const regCRes = await fetch(`${app4Url}/api/agents/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Sani Umar Primary Fail',
          gender: 'Male',
          phone: '+2348094445566',
          email: 'sani.fail@danmayeyabo.gov.ng',
          localGovernment: 'Yabo',
          ward: 'Bingaje Ward',
          pollingUnitName: 'Bingaje Polling Unit 003',
          pollingUnitCode: '01/03/01/003',
          partyName: 'APC',
          designation: 'Polling Unit Agent',
          password: 'AgentPassword2026!',
          residentialAddress: 'Bingaje Yabo',
        }),
      });
      assert.strictEqual(regCRes.status, 201);
      const regC = (await regCRes.json()) as { agentToken: string };
      const agentCSession = regC.agentToken;

      supaState.failWrites.set('election_reports', {
        status: 403,
        code: '42501',
        message: 'permission denied for table election_reports',
      });

      const failPrimaryRes = await fetch(`${app4Url}/api/agents/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentCSession },
        body: JSON.stringify({
          totalRegisteredVoters: 400,
          totalAccreditedVoters: 300,
          totalValidVotes: 290,
          rejectedVotes: 10,
          danmajeVotes: 200,
          danmajePartyName: 'APC',
          opponentVotes: 70,
          opponentPartyName: 'PDP',
          otherPartyVotes: 20,
          otherPartyName: 'NNPP',
        }),
      });
      assert.strictEqual(failPrimaryRes.status, 500);
      const failPrimaryBody = (await failPrimaryRes.json()) as {
        primarySaved: boolean;
        failure?: { table: string; status: number; code: string | null };
      };
      assert.strictEqual(failPrimaryBody.primarySaved, false);
      assert.strictEqual(failPrimaryBody.failure?.table, 'election_reports');
      assert.strictEqual(failPrimaryBody.failure?.status, 403);
      assert.strictEqual(failPrimaryBody.failure?.code, '42501');

      const sessionCRes = await fetch(`${app4Url}/api/agents/session`, {
        headers: { 'X-Agent-Session': agentCSession },
      });
      assert.strictEqual(sessionCRes.status, 200);
      const sessionC = (await sessionCRes.json()) as {
        agent: { isUsed: boolean };
        reports: unknown[];
      };
      assert.strictEqual(sessionC.agent.isUsed, false);
      assert.strictEqual(sessionC.reports.length, 0);
    } finally {
      supaState.failWrites.clear();
      await new Promise<void>((resolve) => app4Server.close(() => resolve()));
      fs.rmSync(tmpDir4, { recursive: true, force: true });
    }
  });

  test('10. Admin Login returns HTTP 200 (valid) and HTTP 401 (invalid), NEVER HTTP 502/crash, when Supabase admin_users sync fails (403/42501)', async () => {
    const tmpDir5 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-t5-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir5;
    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    // Ensure valid admin account exists in auth-store before injecting Supabase 403/42501 failures
    const seedApp = createApiApp({ disableAutoBackup: true });
    const seedServer = await new Promise<http.Server>((resolve) => {
      const s = seedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = seedServer.address();
      assert(addr && typeof addr === 'object');
      const url5 = `http://127.0.0.1:${addr.port}`;

      // Inject exact live production permission denied error on admin_users & auth_audit_logs
      supaState.failWrites.set('admin_users', {
        status: 403,
        code: '42501',
        message: 'permission denied for table admin_users',
        hint: 'GRANT SELECT, INSERT, UPDATE ON public.admin_users TO service_role;',
      });
      supaState.failWrites.set('auth_audit_logs', {
        status: 403,
        code: '42501',
        message: 'permission denied for table auth_audit_logs',
        hint: 'GRANT SELECT, INSERT ON public.auth_audit_logs TO service_role;',
      });

      // Invalid credentials -> MUST return HTTP 401 (not 502)
      const badLoginRes = await fetch(`${url5}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'yakubusanishagari@gmail.com',
          password: 'DefinitelyWrongPassword!',
          rememberMe: false,
        }),
      });
      assert.strictEqual(badLoginRes.status, 401);
      const badBody = (await badLoginRes.json()) as { error?: string };
      assert.ok(badBody.error);

      // Valid credentials -> MUST return HTTP 200 with a1. stateless session token (not 502!)
      const goodLoginRes = await fetch(`${url5}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'yakubusanishagari@gmail.com',
          password: 'Shagari234#',
          rememberMe: true,
        }),
      });
      assert.strictEqual(goodLoginRes.status, 200);
      const goodBody = (await goodLoginRes.json()) as {
        token: string;
        user: { email: string; role: string };
        cloudSyncWarning?: string;
      };
      assert.ok(goodBody.token.startsWith('a1.'));
      assert.strictEqual(goodBody.user.email, 'yakubusanishagari@gmail.com');
      assert.strictEqual(goodBody.user.role, 'Chief Administrator');
      assert.ok(goodBody.cloudSyncWarning);
      assert.ok(!JSON.stringify(goodBody).includes('service_role'));
      assert.ok(!JSON.stringify(goodBody).includes('Shagari234#'));

      // Page refresh verification (/api/admin/auth/session) stays authenticated
      const setCookieHeader = goodLoginRes.headers.get('set-cookie') || '';
      assert.ok(setCookieHeader.includes('danmaje_admin_ses='));
      const sessionRes = await fetch(`${url5}/api/admin/auth/session`, {
        headers: { Authorization: `Bearer ${goodBody.token}` },
      });
      assert.strictEqual(sessionRes.status, 200);
      const sessionBody = (await sessionRes.json()) as { authenticated: boolean; user?: { email: string } };
      assert.strictEqual(sessionBody.authenticated, true);
      assert.strictEqual(sessionBody.user?.email, 'yakubusanishagari@gmail.com');

      // Protected admin route stays accessible
      const secRes = await fetch(`${url5}/api/admin/security/overview`, {
        headers: { Authorization: `Bearer ${goodBody.token}` },
      });
      assert.strictEqual(secRes.status, 200);
    } finally {
      supaState.failWrites.clear();
      await new Promise<void>((resolve) => seedServer.close(() => resolve()));
      fs.rmSync(tmpDir5, { recursive: true, force: true });
    }
  });

  test('11. Cold-start hydration with missing portal_seeded_v1 never overwrites existing Supabase stats or records', async () => {
    const tmpDir6 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-noseed-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir6;
    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const settingsTable = supaState.tables.get('portal_settings')!;
    const prevMarker = settingsTable.get('portal_seeded_v1');
    const prevStats = settingsTable.get('stats');
    settingsTable.delete('portal_seeded_v1');
    settingsTable.set('stats', {
      key: 'stats',
      payload: {
        projectsCount: '999+',
        billsCount: '88+',
        citizensCount: '50,000+',
        wardsCount: '22',
      },
      updated_by: 'production-admin',
    });

    const projectsBefore = supaState.tables.get('projects')!.size;
    const newsBefore = supaState.tables.get('news_articles')!.size;

    const coldApp = createApiApp({ disableAutoBackup: true });
    const coldServer = await new Promise<http.Server>((resolve) => {
      const s = coldApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = coldServer.address();
      assert(addr && typeof addr === 'object');
      const url6 = `http://127.0.0.1:${addr.port}`;

      const statsRes = await fetch(`${url6}/api/stats`);
      assert.strictEqual(statsRes.status, 200);
      const statsBody = (await statsRes.json()) as { projectsCount: string; citizensCount: string };
      assert.strictEqual(statsBody.projectsCount, '999+');
      assert.strictEqual(statsBody.citizensCount, '50,000+');

      // Marker must be repaired without wiping existing stats or changing counts
      assert.ok(settingsTable.get('portal_seeded_v1'));
      assert.strictEqual((settingsTable.get('stats')?.payload as { projectsCount?: string })?.projectsCount, '999+');
      assert.strictEqual(supaState.tables.get('projects')!.size, projectsBefore);
      assert.strictEqual(supaState.tables.get('news_articles')!.size, newsBefore);
    } finally {
      if (prevMarker) settingsTable.set('portal_seeded_v1', prevMarker);
      if (prevStats) settingsTable.set('stats', prevStats);
      await new Promise<void>((resolve) => coldServer.close(() => resolve()));
      fs.rmSync(tmpDir6, { recursive: true, force: true });
    }
  });

  test('12. Partial 403/42501 denials on application_drafts and portal_settings isolate errors without wiping allowed tables or truncating ping details', async () => {
    const tmpDir7 = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-supa-partial403-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir7;
    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const uniqueHint =
      'Grant SELECT, INSERT, UPDATE on public.portal_settings to service_role via migration 0007_least_privilege_service_role_audit.sql without disabling RLS.';
    supaState.failReads.set('application_drafts', {
      status: 403,
      code: '42501',
      message: 'permission denied for table application_drafts',
      hint: 'Grant SELECT, INSERT, UPDATE on public.application_drafts to service_role.',
    });
    supaState.failReads.set('portal_settings', {
      status: 403,
      code: '42501',
      message: 'permission denied for table portal_settings',
      hint: uniqueHint,
    });

    const partialApp = createApiApp({ disableAutoBackup: true });
    const partialServer = await new Promise<http.Server>((resolve) => {
      const s = partialApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = partialServer.address();
      assert(addr && typeof addr === 'object');
      const url7 = `http://127.0.0.1:${addr.port}`;

      const expectedProjectCount = supaState.tables.get('projects')!.size;
      assert.ok(expectedProjectCount > 0, 'Precondition: mock projects table must have records');

      const projectsRes = await fetch(`${url7}/api/projects`);
      assert.strictEqual(projectsRes.status, 200);
      const projectsBody = (await projectsRes.json()) as Array<{ id: string }>;
      assert.strictEqual(projectsBody.length, expectedProjectCount);

      const healthRes = await fetch(`${url7}/api/health`);
      assert.strictEqual(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as {
        supabase?: {
          hydrated?: boolean;
          lastHydrationError?: string | null;
          livePing?: { reachable?: boolean; error?: string };
        };
      };

      assert.strictEqual(healthBody.supabase?.hydrated, false);
      const hydrationErr = healthBody.supabase?.lastHydrationError || '';
      assert.match(hydrationErr, /^2 table\(s\) denied\/failed during hydration:/);
      assert.match(hydrationErr, /application_drafts: HTTP 403 code=42501/);
      assert.match(hydrationErr, /portal_settings: HTTP 403 code=42501/);

      assert.strictEqual(healthBody.supabase?.livePing?.reachable, false);
      const pingErr = healthBody.supabase?.livePing?.error || '';
      assert.match(pingErr, /42501/);
      assert.match(pingErr, /permission denied for table portal_settings/);
      assert.ok(pingErr.includes('0007_least_privilege_service_role_audit.sql'), `Expected untruncated hint in ping error, got: ${pingErr}`);

      // Verify cross-table preservation: if polling_unit_agents fails while election_incidents succeeds,
      // existing incident agentName and linkId must not be overwritten by placeholder values.
      const prevIncidents = [...electionStore.state.electionIncidents];
      electionStore.state.electionIncidents = [
        {
          id: 'inc_preserve_check',
          agentId: 'ag_missing_remote',
          linkId: 'tok_real_agent_link',
          agentName: 'Mallam Bello Yabo',
          pollingUnitCode: 'SO-YB-001',
          pollingUnitName: 'Primary School Yabo',
          ward: 'Yabo A',
          localGovernment: 'Yabo',
          category: 'Logistics',
          severity: 'Medium',
          description: 'Original incident description',
          status: 'OPEN',
          submittedAt: new Date().toISOString(),
        },
      ];
      try {
        await electionStore.hydrateFromSupabase({
          failedTables: ['polling_unit_agents'],
          electionIncidents: [
            {
              id: 'inc_preserve_check',
              agentId: 'ag_missing_remote',
              linkId: 'ag_missing_remote',
              agentName: 'Polling Unit Agent',
              pollingUnitCode: 'SO-YB-001',
              pollingUnitName: 'Primary School Yabo',
              ward: 'Yabo A',
              localGovernment: 'Yabo',
              category: 'Logistics',
              severity: 'Medium',
              description: 'Original incident description',
              status: 'OPEN',
              submittedAt: new Date().toISOString(),
            },
          ],
        });
        const preserved = electionStore.state.electionIncidents.find((i) => i.id === 'inc_preserve_check');
        assert.strictEqual(preserved?.agentName, 'Mallam Bello Yabo');
        assert.strictEqual(preserved?.linkId, 'tok_real_agent_link');
      } finally {
        electionStore.state.electionIncidents = prevIncidents;
      }

      // Verify remote admin_users row with null password_hash/salt never wipes valid local credentials
      await authEngine.hydrateFromSupabase({
        users: [
          {
            id: 'adm-chief-1',
            email: 'yakubusanishagari@gmail.com',
            name: 'Chief Portal Administrator',
            role: 'Chief Administrator',
            status: 'Active',
            permissions: 'ALL',
            passwordHash: null,
            salt: null,
            mustChangePassword: false,
            failedAttempts: 0,
            lockedUntil: null,
            lastLoginAt: null,
            passwordUpdatedAt: null,
            createdAt: new Date().toISOString(),
            recoveryCodeHashes: [],
          },
        ],
        auditLogs: [],
        blockedIps: [],
        bootstrapClaimed: true,
        emergencyLockdown: false,
        failedTables: [],
        failedDetails: [],
      });
      const loginAfterNullRemote = authEngine.authenticateLogin(
        'yakubusanishagari@gmail.com',
        'Shagari234#',
        false,
        '127.0.0.1'
      );
      assert.strictEqual(loginAfterNullRemote.ok, true);
    } finally {
      supaState.failReads.clear();
      await new Promise<void>((resolve) => partialServer.close(() => resolve()));
      fs.rmSync(tmpDir7, { recursive: true, force: true });
    }
  });
});
