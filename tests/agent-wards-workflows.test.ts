import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore, type StoredAgentRecord } from '../server/election.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';
import {
  OFFICIAL_LGAS_CATALOG,
  OFFICIAL_WARDS_CATALOG,
  SHAGARI_OFFICIAL_WARDS,
  YABO_OFFICIAL_WARDS,
  resolveCanonicalPollingUnit,
  resolveCanonicalWard,
} from '../shared/constituency.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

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
  failTableWriteOnce: string | null;
}

function createWardWorkflowSupabaseMock(state: MockSupabaseState): http.Server {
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

      if (pathname === '/storage/v1/bucket' && method === 'GET') {
        return sendJson(200, [
          { id: 'portal-public-media', name: 'portal-public-media', public: true },
          { id: 'media-vault', name: 'media-vault', public: false },
        ]);
      }
      if (pathname.startsWith('/storage/v1/object/') && method === 'POST') {
        const rest = pathname.slice('/storage/v1/object/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) return sendJson(400, { error: 'Invalid path' });
        const bucket = rest.slice(0, slashIdx);
        const cleanPath = decodeURIComponent(rest.slice(slashIdx + 1)).replace(/^\/+/, '');
        state.storageObjects.set(`${bucket}/${cleanPath}`, {
          buffer: bodyBuf,
          contentType: String(req.headers['content-type'] || 'application/octet-stream'),
        });
        return sendJson(200, { Key: `${bucket}/${cleanPath}`, Id: `${bucket}/${cleanPath}` });
      }

      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.slice('/rest/v1/'.length).replace(/\/+$/g, '');
        if (!state.tables.has(table)) {
          state.tables.set(table, new Map());
        }
        const tableMap = state.tables.get(table)!;

        if (method === 'GET') {
          let rows = Array.from(tableMap.values());
          for (const [k, v] of fullUrl.searchParams.entries()) {
            if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
            if (v.startsWith('eq.')) {
              const expected = v.slice(3);
              rows = rows.filter((r) => String(r[k] ?? '') === expected);
            }
          }
          const offset = Number(fullUrl.searchParams.get('offset') || 0);
          const limitRaw = fullUrl.searchParams.get('limit');
          const limit = limitRaw ? Number(limitRaw) : rows.length;
          return sendJson(200, rows.slice(offset, offset + limit));
        }

        if (method === 'POST') {
          if (state.failTableWriteOnce === table) {
            state.failTableWriteOnce = null;
            return sendJson(500, { code: 'XX000', message: `Simulated ${table} write failure for rollback test` });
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
            if (ignoreDuplicates && existing) continue;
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
          const patch = JSON.parse(bodyBuf.toString('utf-8') || '{}') as Record<string, unknown>;
          const filters: Array<[string, string]> = [];
          for (const [k, v] of fullUrl.searchParams.entries()) {
            if (v.startsWith('eq.')) filters.push([k, v.slice(3)]);
          }
          const nowIso = new Date().toISOString();
          const updated: Record<string, unknown>[] = [];
          for (const [key, existing] of tableMap.entries()) {
            const matches = filters.every(([col, val]) => String(existing[col] ?? '') === val);
            if (matches) {
              const next = { ...existing, ...patch, updated_at: nowIso };
              tableMap.set(key, next);
              updated.push(next);
            }
          }
          return sendJson(200, updated);
        }

        if (method === 'DELETE') {
          return sendJson(200, []);
        }
      }

      return sendJson(404, { error: `Unhandled mock path ${method} ${pathname}` });
    } catch (err: any) {
      return sendJson(500, { error: err?.message || 'Mock server failure' });
    }
  });
}

describe('All 22 Wards (Yabo 10 + Shagari 12) Global Agent Management Workflows', () => {
  const supaState: MockSupabaseState = {
    tables: new Map(),
    storageObjects: new Map(),
    authUsers: new Map(),
    failTableWriteOnce: null,
  };

  let mockSupaServer: http.Server;
  let mockSupaBaseUrl = '';
  let originalFetch: typeof globalThis.fetch;
  let envSnapshot: Record<string, string | undefined> = {};
  let tmpDir = '';
  let appServer: http.Server;
  let appUrl = '';
  let adminToken = '';

  const createdPUsByWardId = new Map<
    string,
    { id: string; lgaId: string; lgaName: string; wardId: string; wardName: string; name: string; code: string }
  >();
  const createdAgentsByWardId = new Map<
    string,
    { id: string; username: string; password: string; lgaId: string; lgaName: string; wardId: string; wardName: string }
  >();

  before(async () => {
    originalFetch = globalThis.fetch;
    envSnapshot = {
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      PERSISTENT_DATA_DIR: process.env.PERSISTENT_DATA_DIR,
      VERCEL: process.env.VERCEL,
      ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD,
    };

    mockSupaServer = createWardWorkflowSupabaseMock(supaState);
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

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-22wards-'));
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = 'mock_supabase_anon_key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock_supabase_service_role_key';
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.VERCEL = '1';
    const initialAdminPass = 'InitTestPass#2026';
    process.env.ADMIN_INITIAL_PASSWORD = initialAdminPass;

    storageBackend.resetHydrationStateForTests();
    resetVaultInitFlagForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app = createApiApp({ disableAutoBackup: true });
    await new Promise<void>((resolve) => {
      appServer = app.listen(0, '127.0.0.1', () => {
        const addr = appServer.address();
        assert(addr && typeof addr === 'object');
        appUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${appUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'yakubusanishagari@gmail.com',
        password: initialAdminPass,
        rememberMe: false,
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    const loginData = (await loginRes.json()) as { token: string; requiresPasswordChange?: boolean };
    adminToken = loginData.token;

    if (loginData.requiresPasswordChange) {
      const changeRes = await fetch(`${appUrl}/api/admin/auth/complete-first-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          newPassword: 'RotatedTestAdminPass#2026!',
          confirmPassword: 'RotatedTestAdminPass#2026!',
        }),
      });
      assert.strictEqual(changeRes.status, 200);
      adminToken = ((await changeRes.json()) as { token: string }).token;
    }
  });

  after(async () => {
    if (appServer) {
      await new Promise<void>((resolve) => appServer.close(() => resolve()));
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
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Catalog check: exact 10 Yabo wards + 12 Shagari wards = 22 wards, and canonical resolvers enforce hierarchy & ambiguity', () => {
    assert.strictEqual(OFFICIAL_LGAS_CATALOG.length, 2);
    assert.strictEqual(YABO_OFFICIAL_WARDS.length, 10);
    assert.strictEqual(SHAGARI_OFFICIAL_WARDS.length, 12);
    assert.strictEqual(OFFICIAL_WARDS_CATALOG.length, 22);

    // Every single ward resolves with and without the "Ward" suffix
    for (const w of OFFICIAL_WARDS_CATALOG) {
      const withSuffix = resolveCanonicalWard(
        { localGovernment: w.lgaName, ward: w.name },
        OFFICIAL_LGAS_CATALOG,
        OFFICIAL_WARDS_CATALOG
      );
      assert.strictEqual(withSuffix.ok, true, `Failed suffixed ward resolution for ${w.name}`);

      const shortName = w.name.replace(/\s+Ward$/i, '');
      const withoutSuffix = resolveCanonicalWard(
        { localGovernment: w.lgaName, ward: shortName },
        OFFICIAL_LGAS_CATALOG,
        OFFICIAL_WARDS_CATALOG
      );
      assert.strictEqual(withoutSuffix.ok, true, `Failed short ward resolution for ${shortName}`);
      if (withoutSuffix.ok) {
        assert.strictEqual(withoutSuffix.ward.id, w.id);
        assert.strictEqual(withoutSuffix.lga.id, w.lgaId);
      }
    }

    // Bare "Shagari" is ambiguous between Shagari South Ward & Shagari North Ward -> must fail cleanly
    const ambiguous = resolveCanonicalWard(
      { localGovernment: 'Shagari', ward: 'Shagari' },
      OFFICIAL_LGAS_CATALOG,
      OFFICIAL_WARDS_CATALOG
    );
    assert.strictEqual(ambiguous.ok, false);

    // Cross-LGA ward pairing must be rejected with WARD_LGA_MISMATCH
    const crossLga = resolveCanonicalWard(
      { lgaId: 'lga-yabo', ward: 'Dandin Mahe Ward' },
      OFFICIAL_LGAS_CATALOG,
      OFFICIAL_WARDS_CATALOG
    );
    assert.strictEqual(crossLga.ok, false);
    if (!crossLga.ok) assert.strictEqual(crossLga.code, 'WARD_LGA_MISMATCH');
  });

  test('Negative guardrails: no synthetic PU fabrication when ward has 0 PUs, and cross-LGA master/registration inputs fail cleanly', async () => {
    const initialPuCount = electionStore.state.pollingUnits.length;

    // Cross-LGA pollingUnit creation in /api/admin/election/master must fail cleanly
    const badMasterPu = await fetch(`${appUrl}/api/admin/election/master`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        entity: 'pollingUnit',
        record: {
          id: 'pu-bad-cross-lga',
          lgaId: 'lga-yabo',
          lgaName: 'Yabo',
          wardId: 'ward-shagari-3',
          wardName: 'Dandin Mahe Ward',
          name: 'Invalid Cross PU',
          code: '99/99/99/001',
        },
      }),
    });
    assert.strictEqual(badMasterPu.status, 400);
    const badMasterJson = (await badMasterPu.json()) as { code?: string };
    assert.strictEqual(badMasterJson.code, 'WARD_LGA_MISMATCH');
    assert.strictEqual(electionStore.state.pollingUnits.length, initialPuCount);

    // Cross-LGA registration must fail BEFORE creating an auth user
    const authCountBefore = supaState.authUsers.size;
    const badReg = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Cross LGA Mismatch',
        username: 'cross.lga.test',
        email: 'cross.lga.test@example.com',
        gender: 'Male',
        phone: '+2348012340000',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        ward: 'Kajiji Ward', // Belongs to Shagari, NOT Yabo
        pollingUnitName: 'Kajiji Central PU',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(badReg.status, 400);
    const badRegJson = (await badReg.json()) as { code?: string };
    assert.strictEqual(badRegJson.code, 'WARD_LGA_MISMATCH');
    assert.strictEqual(supaState.authUsers.size, authCountBefore, 'No orphaned auth user should be created');

    // Register legitimately in Bingaje Ward (using short name "Bingaje") while 0 Bingaje PUs exist
    const bingajeReg = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Unassigned Bingaje Applicant',
        username: 'bingaje.waitpu',
        email: 'bingaje.waitpu@example.com',
        gender: 'Male',
        phone: '+2348012340001',
        localGovernment: 'Yabo',
        ward: 'Bingaje',
        pollingUnitName: 'Bingaje Custom Input PU',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(bingajeReg.status, 201);
    const bingajeData = (await bingajeReg.json()) as { agent: StoredAgentRecord };
    assert.strictEqual(bingajeData.agent.ward, 'Bingaje Ward');
    assert.strictEqual(bingajeData.agent.localGovernment, 'Yabo');

    // Attempting APPROVE when Bingaje Ward has 0 verified PUs MUST fail cleanly without fabricating a PU
    const puBeforeApprove = electionStore.state.pollingUnits.length;
    const approveNoPu = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(bingajeData.agent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ decision: 'APPROVE' }),
      }
    );
    assert.strictEqual(approveNoPu.status, 400);
    const approveNoPuJson = (await approveNoPu.json()) as { code?: string };
    assert.ok(
      approveNoPuJson.code === 'POLLING_UNIT_NOT_FOUND' ||
        approveNoPuJson.code === 'POLLING_UNIT_REGISTRY_EMPTY'
    );
    assert.strictEqual(electionStore.state.pollingUnits.length, puBeforeApprove, 'Must never fabricate synthetic PUs');

    // Cross-LGA ward override during REJECT must also fail cleanly
    const badRejectOverride = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(bingajeData.agent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'REJECT',
          localGovernment: 'Yabo',
          ward: 'Shalla Ward',
        }),
      }
    );
    assert.strictEqual(badRejectOverride.status, 400);
    assert.strictEqual(((await badRejectOverride.json()) as { code?: string }).code, 'WARD_LGA_MISMATCH');
  });

  test('All 22 Wards (10 Yabo + 12 Shagari): register, approve, assign PU, ID card enroll/approve, and report/EC8A across every ward', async () => {
    for (let i = 0; i < OFFICIAL_WARDS_CATALOG.length; i++) {
      const w = OFFICIAL_WARDS_CATALOG[i];
      const lga = OFFICIAL_LGAS_CATALOG.find((l) => l.id === w.lgaId)!;
      const idxStr = String(i + 1).padStart(2, '0');
      const puId = `pu-test-${w.id}`;
      const puCode = `${w.code}/0${(i % 9) + 1}`;
      const puName = `${w.name.replace(/\s+Ward$/i, '')} Central Model PU`;

      // 1. Seed a verified PU for this ward
      const masterRes = await fetch(`${appUrl}/api/admin/election/master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          entity: 'pollingUnit',
          record: {
            id: puId,
            lgaId: lga.id,
            lgaName: lga.name,
            wardId: w.id,
            wardName: w.name,
            name: puName,
            code: puCode,
            registeredVoters: 500 + i * 10,
          },
        }),
      });
      assert.ok(masterRes.status === 200 || masterRes.status === 201, `Master PU create failed for ${w.name}`);
      createdPUsByWardId.set(w.id, {
        id: puId,
        lgaId: lga.id,
        lgaName: lga.name,
        wardId: w.id,
        wardName: w.name,
        name: puName,
        code: puCode,
      });

      // 2. Self-register using canonical IDs + alternating short/full ward labels
      const useShortWard = i % 2 === 1;
      const regWardInput = useShortWard ? w.name.replace(/\s+Ward$/i, '') : w.name;
      const username = `agent.${lga.name.toLowerCase()}.${idxStr}`;
      const password = `WardPass#${idxStr}!`;

      const clientIp = `10.22.0.${i + 10}`;

      const regRes = await fetch(`${appUrl}/api/agents/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': clientIp },
        body: JSON.stringify({
          fullName: `Agent ${w.name}`,
          username,
          email: `${username}@example.com`,
          gender: i % 2 === 0 ? 'Male' : 'Female',
          phone: `+23480550000${idxStr}`,
          lgaId: lga.id,
          localGovernment: lga.name,
          wardId: w.id,
          ward: regWardInput,
          pollingUnitId: puId,
          pollingUnitName: puName,
          pollingUnitCode: puCode,
          partyName: 'APC',
          designation: 'Polling Unit Agent',
          password,
          confirmPassword: password,
        }),
      });
      assert.strictEqual(regRes.status, 201, `Registration failed for ${w.name}`);
      const regBody = (await regRes.json()) as { agent: StoredAgentRecord };
      assert.strictEqual(regBody.agent.localGovernment, lga.name);
      assert.strictEqual(regBody.agent.ward, w.name);
      assert.strictEqual(regBody.agent.status, 'PENDING');

      createdAgentsByWardId.set(w.id, {
        id: regBody.agent.id,
        username,
        password,
        lgaId: lga.id,
        lgaName: lga.name,
        wardId: w.id,
        wardName: w.name,
      });

      // 3. Approve & assign verified polling unit
      const approveRes = await fetch(
        `${appUrl}/api/admin/agents/${encodeURIComponent(regBody.agent.id)}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({
            decision: 'APPROVE',
            lgaId: lga.id,
            localGovernment: lga.name,
            wardId: w.id,
            ward: w.name,
            pollingUnitId: puId,
            pollingUnitName: puName,
            pollingUnitCode: puCode,
            notes: `Verified for ${w.name}`,
          }),
        }
      );
      assert.strictEqual(approveRes.status, 200, `APPROVE failed for ${w.name}`);
      const approvedBody = (await approveRes.json()) as StoredAgentRecord & {
        assignment?: { lgaId: string; wardId: string; pollingUnitId: string; status: string };
      };
      assert.strictEqual(approvedBody.status, 'ACTIVE');
      assert.strictEqual(approvedBody.localGovernment, lga.name);
      assert.strictEqual(approvedBody.ward, w.name);
      assert.strictEqual(approvedBody.pollingUnitCode, puCode);
      assert.strictEqual(approvedBody.assignment?.lgaId, lga.id);
      assert.strictEqual(approvedBody.assignment?.wardId, w.id);
      assert.strictEqual(approvedBody.assignment?.pollingUnitId, puId);
      assert.strictEqual(approvedBody.assignment?.status, 'ACTIVE');

      // Verify Supabase polling_unit_agents & agent_assignments match canonical ward/LGA/PU
      const supaAgent = supaState.tables.get('polling_unit_agents')?.get(regBody.agent.id);
      assert.ok(supaAgent, `Supabase agent row missing for ${w.name}`);
      assert.strictEqual(supaAgent.local_government, lga.name);
      assert.strictEqual(supaAgent.ward, w.name);
      assert.strictEqual(supaAgent.polling_unit_code, puCode);

      // 4. Agent logs in, enrolls ID card, submits report + EC8A for this ward (spot-check every ward's report flow!)
      const loginRes = await fetch(`${appUrl}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': clientIp },
        body: JSON.stringify({ identifier: username, password }),
      });
      assert.strictEqual(loginRes.status, 200, `Login failed for ${w.name}`);
      const agentBearer = ((await loginRes.json()) as { agentToken: string }).agentToken;

      const enrollRes = await fetch(`${appUrl}/api/agents/id-card/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBearer },
        body: JSON.stringify({
          fullName: `Agent ${w.name}`,
          gender: i % 2 === 0 ? 'Male' : 'Female',
          phone: `+23480550000${idxStr}`,
          email: `${username}@example.com`,
          partyName: 'APC',
          designation: 'Polling Unit Agent',
          residentialAddress: `Main Road, ${w.name}`,
          passportPhotoUrl: PNG_DATA_URL,
        }),
      });
      assert.strictEqual(enrollRes.status, 200, `ID card enroll failed for ${w.name}`);

      const reportRes = await fetch(`${appUrl}/api/agents/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBearer },
        body: JSON.stringify({
          totalRegisteredVoters: 500,
          totalAccreditedVoters: 320,
          totalValidVotes: 310,
          rejectedVotes: 10,
          danmajeVotes: 200,
          danmajePartyName: 'APC',
          opponentVotes: 100,
          opponentPartyName: 'PDP',
          otherPartyVotes: 10,
          otherPartyName: 'Other',
          notes: `Submitted cleanly for ${w.name}`,
        }),
      });
      assert.strictEqual(reportRes.status, 201, `Report submit failed for ${w.name}`);
      const reportBody = (await reportRes.json()) as {
        report: { id: string; ward: string; localGovernment: string; pollingUnitCode: string };
      };
      assert.strictEqual(reportBody.report.localGovernment, lga.name);
      assert.strictEqual(reportBody.report.ward, w.name);
      assert.strictEqual(reportBody.report.pollingUnitCode, puCode);
    }

    assert.strictEqual(createdAgentsByWardId.size, 22);
    // Bulk approve all 22 pending ID cards in one global batch
    const bulkRes = await fetch(`${appUrl}/api/admin/id-cards/bulk-issue`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as { issuedCount: number; agents: StoredAgentRecord[] };
    assert.strictEqual(bulkBody.issuedCount, 22);
    for (const [wardId, info] of createdAgentsByWardId.entries()) {
      const updated = bulkBody.agents.find((a) => a.id === info.id);
      assert.strictEqual(updated?.idCardStatus, 'APPROVED', `Card not approved for ${wardId}`);
      assert.strictEqual(updated?.status, 'VERIFIED', `Agent not VERIFIED for ${wardId}`);
      const cardRow = supaState.tables.get('agent_id_cards')?.get(`card-${info.id}`);
      assert.strictEqual(cardRow?.ward, info.wardName);
      assert.strictEqual(cardRow?.local_government, info.lgaName);
    }
  });

  test('Profile edit, cross-LGA PU reassignment, conflict detection, ID-card reject vs account status, suspend/reactivate, and EC8A verification', async () => {
    const bingaje = createdAgentsByWardId.get('ward-yabo-4')!;
    const shalla = createdAgentsByWardId.get('ward-shagari-12')!;
    const shallaPu = createdPUsByWardId.get('ward-shagari-12')!;

    // Seed a free spare PU in Kajiji Ward (Shagari) and a free spare PU in Toranka Ward (Yabo)
    const spareShagariPu = {
      id: 'pu-test-kajiji-spare',
      lgaId: 'lga-shagari',
      lgaName: 'Shagari',
      wardId: 'ward-shagari-7',
      wardName: 'Kajiji Ward',
      name: 'Kajiji Secondary Annex PU',
      code: '01/06/07/099',
      registeredVoters: 410,
    };
    const masterSpareRes = await fetch(`${appUrl}/api/admin/election/master`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ entity: 'pollingUnit', record: spareShagariPu }),
    });
    assert.ok(masterSpareRes.status === 200 || masterSpareRes.status === 201);

    // 1. Attempting to reassign Bingaje agent to occupied Shalla PU must return 409 POLLING_UNIT_ALREADY_ASSIGNED
    const conflictReassign = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(bingaje.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        lgaId: 'lga-shagari',
        wardId: 'ward-shagari-12',
        pollingUnitId: shallaPu.id,
      }),
    });
    assert.strictEqual(conflictReassign.status, 409);
    assert.strictEqual(((await conflictReassign.json()) as { code?: string }).code, 'POLLING_UNIT_ALREADY_ASSIGNED');

    // 2. Attempting cross-LGA mismatch on PUT must return 400 WARD_LGA_MISMATCH
    const mismatchUpdate = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(bingaje.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        lgaId: 'lga-yabo',
        ward: 'Kajiji Ward',
      }),
    });
    assert.strictEqual(mismatchUpdate.status, 400);
    assert.strictEqual(((await mismatchUpdate.json()) as { code?: string }).code, 'WARD_LGA_MISMATCH');

    // 3. Reassign Bingaje agent cleanly across LGAs to Kajiji Ward spare PU + edit profile metadata
    const reassignOk = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(bingaje.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        agentName: 'Agent Bingaje Reassigned',
        phone: '+2348099911122',
        lgaId: 'lga-shagari',
        localGovernment: 'Shagari',
        wardId: 'ward-shagari-7',
        ward: 'Kajiji Ward',
        pollingUnitId: spareShagariPu.id,
      }),
    });
    assert.strictEqual(reassignOk.status, 200);
    const reassignedAgent = (await reassignOk.json()) as StoredAgentRecord;
    assert.strictEqual(reassignedAgent.localGovernment, 'Shagari');
    assert.strictEqual(reassignedAgent.ward, 'Kajiji Ward');
    assert.strictEqual(reassignedAgent.pollingUnitCode, spareShagariPu.code);
    // Card record must also mirror updated ward & LGA
    const updatedCardRow = supaState.tables.get('agent_id_cards')?.get(`card-${bingaje.id}`);
    assert.strictEqual(updatedCardRow?.local_government, 'Shagari');
    assert.strictEqual(updatedCardRow?.ward, 'Kajiji Ward');
    assert.strictEqual(updatedCardRow?.polling_unit_code, spareShagariPu.code);

    // 4. Reject Shalla agent's ID card -> ONLY idCardStatus='REJECTED', account remains VERIFIED (not REJECTED)
    const rejectCardRes = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(shalla.id)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Blur photo in Shalla Ward.' }),
    });
    assert.strictEqual(rejectCardRes.status, 200);
    const cardRejected = (await rejectCardRes.json()) as StoredAgentRecord;
    assert.strictEqual(cardRejected.idCardStatus, 'REJECTED');
    assert.strictEqual(cardRejected.status, 'VERIFIED');

    // 5. Suspend Shalla agent -> account SUSPENDED, assignment REVOKED
    const suspendRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(shalla.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'SUSPEND', notes: 'Audit pause' }),
    });
    assert.strictEqual(suspendRes.status, 200);
    assert.strictEqual(((await suspendRes.json()) as StoredAgentRecord).status, 'SUSPENDED');
    const shallaSupaAssignments = Array.from(supaState.tables.get('agent_assignments')?.values() || []).filter(
      (a) => a.agent_id === shalla.id
    );
    assert.ok(shallaSupaAssignments.some((a) => a.status === 'REVOKED'));

    // 6. Reactivate Shalla agent without re-specifying PU -> automatically re-verifies prior assignment & sets ACTIVE/VERIFIED
    const reactivateRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(shalla.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'REACTIVATE', notes: 'Audit passed' }),
    });
    assert.strictEqual(reactivateRes.status, 200);
    const reactivated = (await reactivateRes.json()) as StoredAgentRecord;
    assert.strictEqual(reactivated.status, 'ACTIVE'); // idCardStatus was REJECTED, so REACTIVATE -> ACTIVE

    // 7. Admin verifies a submitted report & EC8A document for Shagari
    const shagariReport = electionStore.state.electionReports.find((r) => r.ward === 'Shalla Ward');
    assert.ok(shagariReport);
    const verifyRepRes = await fetch(
      `${appUrl}/api/admin/reports/${encodeURIComponent(shagariReport.id)}/verify`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'VERIFIED', response: 'Confirmed for Shalla Ward.' }),
      }
    );
    assert.strictEqual(verifyRepRes.status, 200);
    const verifiedRep = (await verifyRepRes.json()) as { verificationStatus?: string; ward: string };
    assert.strictEqual(verifiedRep.verificationStatus, 'VERIFIED');
    assert.strictEqual(verifiedRep.ward, 'Shalla Ward');

    // 8. Shalla agent uploads Form EC8A evidence & logs an incident -> Admin reviews EC8A
    const shallaLoginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.22.0.99' },
      body: JSON.stringify({ identifier: shalla.username, password: shalla.password }),
    });
    assert.strictEqual(shallaLoginRes.status, 200);
    const shallaToken = ((await shallaLoginRes.json()) as { agentToken: string }).agentToken;

    const ec8aUploadRes = await fetch(`${appUrl}/api/agents/ec8a/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': shallaToken },
      body: JSON.stringify({
        fileName: 'shalla_ec8a.png',
        mimeType: 'image/png',
        dataBase64: PNG_DATA_URL,
        reportId: shagariReport.id,
      }),
    });
    assert.strictEqual(ec8aUploadRes.status, 201);
    const ec8aUploadBody = (await ec8aUploadRes.json()) as {
      document: { ward: string; localGovernment: string; pollingUnitCode: string };
    };
    assert.strictEqual(ec8aUploadBody.document.localGovernment, 'Shagari');
    assert.strictEqual(ec8aUploadBody.document.ward, 'Shalla Ward');
    assert.strictEqual(ec8aUploadBody.document.pollingUnitCode, shallaPu.code);

    const ec8aReviewRes = await fetch(
      `${appUrl}/api/admin/ec8a/${encodeURIComponent(shagariReport.id)}/review`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'APPROVED', notes: 'Clear EC8A scan for Shalla Ward.' }),
      }
    );
    assert.strictEqual(ec8aReviewRes.status, 200);
    const reviewedEc8a = (await ec8aReviewRes.json()) as { evidenceVerifiedStatus?: string; ward: string };
    assert.strictEqual(reviewedEc8a.evidenceVerifiedStatus, 'APPROVED');
    assert.strictEqual(reviewedEc8a.ward, 'Shalla Ward');

    const incidentRes = await fetch(`${appUrl}/api/agents/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': shallaToken },
      body: JSON.stringify({
        category: 'Accreditation / BVAS',
        severity: 'Low',
        description: 'BVAS battery swapped cleanly at Shalla polling unit.',
      }),
    });
    assert.strictEqual(incidentRes.status, 201);
    const incidentBody = (await incidentRes.json()) as { ward: string; localGovernment: string; pollingUnitCode: string };
    assert.strictEqual(incidentBody.localGovernment, 'Shagari');
    assert.strictEqual(incidentBody.ward, 'Shalla Ward');
    assert.strictEqual(incidentBody.pollingUnitCode, shallaPu.code);
  });

  test('Compensating rollback & historical store preservation: Supabase secondary write failure rolls back polling_unit_agents cleanly', async () => {
    const fakka = createdAgentsByWardId.get('ward-yabo-6')!;
    const fakkaPu = createdPUsByWardId.get('ward-yabo-6')!;

    // First suspend Fakka agent so assignment is REVOKED
    const susp = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(fakka.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'SUSPEND', notes: 'Before rollback test' }),
    });
    assert.strictEqual(susp.status, 200);
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(fakka.id)?.status, 'SUSPENDED');

    // Inject failure on next write to agent_assignments during REACTIVATE
    supaState.failTableWriteOnce = 'agent_assignments';
    const failedReactivate = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(fakka.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'REACTIVATE', pollingUnitId: fakkaPu.id }),
    });
    assert.strictEqual(failedReactivate.status, 500);

    // Both in-memory store AND Supabase polling_unit_agents row must be rolled back to SUSPENDED
    const memAgent = electionStore.state.agents.find((a) => a.id === fakka.id);
    assert.strictEqual(memAgent?.status, 'SUSPENDED');
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(fakka.id)?.status, 'SUSPENDED');

    // Verify canonical pollingUnit resolver remains healthy & store untouched on disk
    const canonicalCheck = resolveCanonicalPollingUnit(
      { pollingUnitId: fakkaPu.id },
      OFFICIAL_LGAS_CATALOG,
      OFFICIAL_WARDS_CATALOG,
      electionStore.state.pollingUnits
    );
    assert.strictEqual(canonicalCheck.ok, true);

    const diskStore = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'election-store.json'), 'utf-8')) as {
      agents: StoredAgentRecord[];
      pollingUnits: Array<{ wardId?: string; wardName?: string }>;
    };
    assert.ok(diskStore.agents.some((a) => a.id === 'ag-mxyk9nco'), 'Historical agent ag-mxyk9nco must remain preserved');
    assert.ok(diskStore.agents.some((a) => a.id === 'ag-my3q7oyy-ea48'), 'Historical agent ag-my3q7oyy-ea48 must remain preserved');
  });
});
