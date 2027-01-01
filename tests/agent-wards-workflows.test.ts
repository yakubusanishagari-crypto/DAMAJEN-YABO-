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
import { mapAgentToRow } from '../server/supabaseDb.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';
import {
  OFFICIAL_LGAS_CATALOG,
  OFFICIAL_WARDS_CATALOG,
  SHAGARI_OFFICIAL_WARDS,
  YABO_OFFICIAL_WARDS,
  normalizeWardKey,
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
  failTableReadOnce: string | null;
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
          if (state.failTableReadOnce === table) {
            state.failTableReadOnce = null;
            return sendJson(500, { code: 'XX000', message: `Simulated ${table} read failure for fail-closed test` });
          }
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

describe('All 20 Wards (Yabo 10 + Shagari 10) Global Agent Management Workflows', () => {
  const supaState: MockSupabaseState = {
    tables: new Map(),
    storageObjects: new Map(),
    authUsers: new Map(),
    failTableWriteOnce: null,
    failTableReadOnce: null,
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

    supaState.tables.set(
      'lgas',
      new Map(
        OFFICIAL_LGAS_CATALOG.map((l) => [
          l.id,
          { id: l.id, name: l.name, state: l.state || 'Sokoto', code: l.code },
        ])
      )
    );
    supaState.tables.set(
      'wards',
      new Map(
        OFFICIAL_WARDS_CATALOG.map((w) => [
          w.id,
          { id: w.id, lga_id: w.lgaId, lga_name: w.lgaName, name: w.name, code: w.code },
        ])
      )
    );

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

  test('Catalog check: exact 10 Yabo wards + 10 Shagari wards = 20 wards, and canonical resolvers enforce hierarchy & ambiguity', () => {
    assert.strictEqual(OFFICIAL_LGAS_CATALOG.length, 2);
    assert.strictEqual(YABO_OFFICIAL_WARDS.length, 10);
    assert.strictEqual(SHAGARI_OFFICIAL_WARDS.length, 10);
    assert.strictEqual(OFFICIAL_WARDS_CATALOG.length, 20);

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

    // Bare "Shagari" resolves directly to the single canonical Shagari Ward (ward-shagari-1)
    const shagariExact = resolveCanonicalWard(
      { localGovernment: 'Shagari', ward: 'Shagari' },
      OFFICIAL_LGAS_CATALOG,
      OFFICIAL_WARDS_CATALOG
    );
    assert.strictEqual(shagariExact.ok, true);
    if (shagariExact.ok) assert.strictEqual(shagariExact.ward.id, 'ward-shagari-1');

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

    // Attempting to register in Bingaje Ward (0 verified PUs) WITHOUT pollingUnitId MUST fail with 400
    const agentsCountBeforeBingaje = electionStore.state.agents.length;
    const authCountBeforeBingaje = supaState.authUsers.size;
    const bingajeMissingPuReg = await fetch(`${appUrl}/api/agents/register`, {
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
    assert.strictEqual(bingajeMissingPuReg.status, 400);
    const bingajeMissingPuJson = (await bingajeMissingPuReg.json()) as { code?: string };
    assert.strictEqual(bingajeMissingPuJson.code, 'POLLING_UNIT_SELECTION_REQUIRED');
    assert.strictEqual(electionStore.state.agents.length, agentsCountBeforeBingaje, 'Must not save registration without pollingUnitId');
    assert.strictEqual(supaState.authUsers.size, authCountBeforeBingaje, 'Must not create auth user without pollingUnitId');

    // Attempting to register in Bingaje Ward (0 verified PUs) with a NONEXISTENT pollingUnitId MUST fail with 400
    const bingajeInvalidPuReg = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Invalid PU Bingaje Applicant',
        username: 'bingaje.invalidpu',
        email: 'bingaje.invalidpu@example.com',
        gender: 'Male',
        phone: '+2348012340002',
        localGovernment: 'Yabo',
        ward: 'Bingaje',
        pollingUnitId: 'pu-bingaje-does-not-exist',
        pollingUnitName: 'Bingaje Fake PU',
        pollingUnitCode: '33-23-02-999',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(bingajeInvalidPuReg.status, 400);
    const bingajeInvalidPuJson = (await bingajeInvalidPuReg.json()) as { code?: string };
    assert.ok(
      bingajeInvalidPuJson.code === 'POLLING_UNIT_NOT_FOUND' ||
        bingajeInvalidPuJson.code === 'POLLING_UNIT_REGISTRY_EMPTY'
    );
    assert.strictEqual(electionStore.state.agents.length, agentsCountBeforeBingaje, 'Must not save registration with nonexistent pollingUnitId');
    assert.strictEqual(supaState.authUsers.size, authCountBeforeBingaje, 'Must not create auth user with nonexistent pollingUnitId');

    // Seed a legacy pre-existing pending Bingaje agent (no PUs in Bingaje yet) to verify Admin review guardrails
    const legacyBingajeId = 'ag-legacy-bingaje-waitpu';
    const legacyBingajeSalt = crypto.randomBytes(16).toString('hex');
    const legacyBingajeHash = crypto.scryptSync('Password123!', legacyBingajeSalt, 64).toString('hex');
    const legacyBingajeAgent: StoredAgentRecord = {
      id: legacyBingajeId,
      uniqueToken: `tok-${legacyBingajeId}`,
      agentName: 'Legacy Unassigned Bingaje Applicant',
      fullName: 'Legacy Unassigned Bingaje Applicant',
      username: 'bingaje.legacy.waitpu',
      email: 'bingaje.legacy.waitpu@example.com',
      authLoginEmail: 'bingaje.legacy.waitpu@example.com',
      gender: 'Male',
      phone: '+2348012340003',
      localGovernment: 'Yabo',
      ward: 'Bingaje Ward',
      wardName: 'Bingaje Ward',
      pollingUnitName: 'Bingaje Custom Input PU',
      pollingUnitCode: '',
      partyName: 'APC',
      designation: 'Polling Unit Agent',
      status: 'PENDING',
      idCardStatus: 'NOT_ENROLLED',
      password: '',
      passwordSalt: legacyBingajeSalt,
      passwordHash: legacyBingajeHash,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    electionStore.state.agents.push(legacyBingajeAgent);
    const supaAgentsForBingaje =
      supaState.tables.get('polling_unit_agents') || new Map<string, Record<string, unknown>>();
    supaAgentsForBingaje.set(
      legacyBingajeId,
      mapAgentToRow(legacyBingajeAgent) as unknown as Record<string, unknown>
    );
    supaState.tables.set('polling_unit_agents', supaAgentsForBingaje);

    // Attempting APPROVE when Bingaje Ward has 0 verified PUs MUST fail cleanly without fabricating a PU
    const puBeforeApprove = electionStore.state.pollingUnits.length;
    const approveNoPu = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(legacyBingajeId)}/review`,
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
      `${appUrl}/api/admin/agents/${encodeURIComponent(legacyBingajeId)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'REJECT',
          localGovernment: 'Yabo',
          ward: 'Jaredi Ward',
        }),
      }
    );
    assert.strictEqual(badRejectOverride.status, 400);
    assert.strictEqual(((await badRejectOverride.json()) as { code?: string }).code, 'WARD_LGA_MISMATCH');
  });

  test('All 20 Wards (10 Yabo + 10 Shagari): register, approve, assign PU, ID card enroll/approve, and report/EC8A across every ward', async () => {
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

    assert.strictEqual(createdAgentsByWardId.size, 20);
    // Bulk approve all 20 pending ID cards in one global batch
    const bulkRes = await fetch(`${appUrl}/api/admin/id-cards/bulk-issue`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as { issuedCount: number; agents: StoredAgentRecord[] };
    assert.strictEqual(bulkBody.issuedCount, 20);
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
    const mandera = createdAgentsByWardId.get('ward-shagari-10')!;
    const manderaPu = createdPUsByWardId.get('ward-shagari-10')!;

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

    // 1. Attempting to reassign Bingaje agent to occupied Mandera PU must return 409 POLLING_UNIT_ALREADY_ASSIGNED
    const conflictReassign = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(bingaje.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        lgaId: 'lga-shagari',
        wardId: 'ward-shagari-10',
        pollingUnitId: manderaPu.id,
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

    // 4. Reject Mandera agent's ID card -> ONLY idCardStatus='REJECTED', account remains VERIFIED (not REJECTED)
    const rejectCardRes = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(mandera.id)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Blur photo in Mandera Ward.' }),
    });
    assert.strictEqual(rejectCardRes.status, 200);
    const cardRejected = (await rejectCardRes.json()) as StoredAgentRecord;
    assert.strictEqual(cardRejected.idCardStatus, 'REJECTED');
    assert.strictEqual(cardRejected.status, 'VERIFIED');

    // 5. Suspend Mandera agent -> account SUSPENDED, assignment REVOKED
    const suspendRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(mandera.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'SUSPEND', notes: 'Audit pause' }),
    });
    assert.strictEqual(suspendRes.status, 200);
    assert.strictEqual(((await suspendRes.json()) as StoredAgentRecord).status, 'SUSPENDED');
    const manderaSupaAssignments = Array.from(supaState.tables.get('agent_assignments')?.values() || []).filter(
      (a) => a.agent_id === mandera.id
    );
    assert.ok(manderaSupaAssignments.some((a) => a.status === 'REVOKED'));

    // 6. Reactivate Mandera agent without re-specifying PU -> automatically re-verifies prior assignment & sets ACTIVE/VERIFIED
    const reactivateRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(mandera.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'REACTIVATE', notes: 'Audit passed' }),
    });
    assert.strictEqual(reactivateRes.status, 200);
    const reactivated = (await reactivateRes.json()) as StoredAgentRecord;
    assert.strictEqual(reactivated.status, 'ACTIVE'); // idCardStatus was REJECTED, so REACTIVATE -> ACTIVE

    // 7. Admin verifies a submitted report & EC8A document for Shagari
    const shagariReport = electionStore.state.electionReports.find((r) => r.ward === 'Mandera Ward');
    assert.ok(shagariReport);
    const verifyRepRes = await fetch(
      `${appUrl}/api/admin/reports/${encodeURIComponent(shagariReport.id)}/verify`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'VERIFIED', response: 'Confirmed for Mandera Ward.' }),
      }
    );
    assert.strictEqual(verifyRepRes.status, 200);
    const verifiedRep = (await verifyRepRes.json()) as { verificationStatus?: string; ward: string };
    assert.strictEqual(verifiedRep.verificationStatus, 'VERIFIED');
    assert.strictEqual(verifiedRep.ward, 'Mandera Ward');

    // 8. Mandera agent uploads Form EC8A evidence & logs an incident -> Admin reviews EC8A
    const manderaLoginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.22.0.99' },
      body: JSON.stringify({ identifier: mandera.username, password: mandera.password }),
    });
    assert.strictEqual(manderaLoginRes.status, 200);
    const manderaToken = ((await manderaLoginRes.json()) as { agentToken: string }).agentToken;

    const ec8aUploadRes = await fetch(`${appUrl}/api/agents/ec8a/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': manderaToken },
      body: JSON.stringify({
        fileName: 'mandera_ec8a.png',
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
    assert.strictEqual(ec8aUploadBody.document.ward, 'Mandera Ward');
    assert.strictEqual(ec8aUploadBody.document.pollingUnitCode, manderaPu.code);

    const ec8aReviewRes = await fetch(
      `${appUrl}/api/admin/ec8a/${encodeURIComponent(shagariReport.id)}/review`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'APPROVED', notes: 'Clear EC8A scan for Mandera Ward.' }),
      }
    );
    assert.strictEqual(ec8aReviewRes.status, 200);
    const reviewedEc8a = (await ec8aReviewRes.json()) as { evidenceVerifiedStatus?: string; ward: string };
    assert.strictEqual(reviewedEc8a.evidenceVerifiedStatus, 'APPROVED');
    assert.strictEqual(reviewedEc8a.ward, 'Mandera Ward');

    const incidentRes = await fetch(`${appUrl}/api/agents/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': manderaToken },
      body: JSON.stringify({
        category: 'Accreditation / BVAS',
        severity: 'Low',
        description: 'BVAS battery swapped cleanly at Mandera polling unit.',
      }),
    });
    assert.strictEqual(incidentRes.status, 201);
    const incidentBody = (await incidentRes.json()) as { ward: string; localGovernment: string; pollingUnitCode: string };
    assert.strictEqual(incidentBody.localGovernment, 'Shagari');
    assert.strictEqual(incidentBody.ward, 'Mandera Ward');
    assert.strictEqual(incidentBody.pollingUnitCode, manderaPu.code);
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
    assert.ok(diskStore.agents.some((a) => a.id === 'ag-mxyk9nco'), 'Historical agent ag-mxyk9nco must remain preserved');
  });

  test('Bulk import 148 Shagari LGA polling units across all 10 official wards and verify exact counts and uniqueness', async () => {
    const shagariWardMap: Record<string, { wardId: string; wardName: string; expectedCount: number }> = {
      'Jaredi': { wardId: 'ward-shagari-6', wardName: 'Jaredi Ward', expectedCount: 11 },
      'Horo Birni': { wardId: 'ward-shagari-5', wardName: 'Horo Birni Ward', expectedCount: 10 },
      'Dandin Mahe': { wardId: 'ward-shagari-3', wardName: 'Dandin Mahe Ward', expectedCount: 23 },
      'Kambama': { wardId: 'ward-shagari-8', wardName: 'Kambama Ward', expectedCount: 10 },
      'Gangam': { wardId: 'ward-shagari-4', wardName: 'Gangam Ward', expectedCount: 11 },
      'Lambara': { wardId: 'ward-shagari-9', wardName: 'Lambara Ward', expectedCount: 18 },
      'Shagari': { wardId: 'ward-shagari-1', wardName: 'Shagari Ward', expectedCount: 22 },
      'Sanyinnawal': { wardId: 'ward-shagari-11', wardName: 'Sanyinnawal Ward', expectedCount: 16 },
      'Kajiji': { wardId: 'ward-shagari-7', wardName: 'Kajiji Ward', expectedCount: 15 },
      'Mandera': { wardId: 'ward-shagari-10', wardName: 'Mandera Ward', expectedCount: 12 },
    };

    const rawShagariDataset: Array<{ wardKey: string; code: string; name: string; remark: string }> = [
      // RA 01 — Jaredi Ward (11)
      { wardKey: 'Jaredi', code: '33-14-01-001', name: 'JAREDI SHIYAR MAJIKIRA – M.P.S', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-002', name: 'JAREDI SHIYAR MAGAJI', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-003', name: 'TSAFARI', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-004', name: 'NAKUZU', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-005', name: 'RUNJIN BUZU', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-006', name: 'RUGGAR GAMAU', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-007', name: 'SIRE', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-008', name: 'RUGGAR TUDU', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-009', name: 'RUNTUWO', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-010', name: 'LUDI', remark: 'EXISTING' },
      { wardKey: 'Jaredi', code: '33-14-01-011', name: 'RUGAR AYA DISPENSARY', remark: 'NEW' },

      // RA 02 — Horo Birni Ward (10)
      { wardKey: 'Horo Birni', code: '33-14-02-001', name: 'SHIYAR DANGALADIMA', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-002', name: 'SHIYAR MAGAGI – KASUWA', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-003', name: 'SHIYAR DIKKO – HORO PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-004', name: 'HORO DANBARO SHIYAR WALI – SHIGAR WALI', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-005', name: 'HORO DANBARO SHIYAR UBAN DAWAKI', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-006', name: 'SABARA M.P.S', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-007', name: 'RUGGAR YARA/DUSTE', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-008', name: 'BIRI ZANGO', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-009', name: 'KAURARE/KAURARE', remark: 'EXISTING' },
      { wardKey: 'Horo Birni', code: '33-14-02-010', name: 'GIDAN AGIGGI', remark: 'EXISTING' },

      // RA 03 — Dandin Mahe Ward (23)
      { wardKey: 'Dandin Mahe', code: '33-14-03-001', name: 'SHIYAR MAGAJI MAMMAN/DANDIN MAHE', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-002', name: 'SHIYAR MAGAJI BAWA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-003', name: 'SHIYAR GALADIMA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-004', name: 'HELMOWO / RUMBUKI', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-005', name: 'R/AKALI / SESSEDA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-006', name: 'MABERA GIDAN SALAU', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-007', name: 'RUGGAR MALAM', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-008', name: 'KWACIYO / LAKATI', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-009', name: 'GINGA KANWURI MAIDABO', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-010', name: 'GINGA MPS', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-011', name: 'ZANGO / KAURARE', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-012', name: 'ASARARA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-013', name: 'RUGGAR MAGAJI/KAGAT', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-014', name: 'GWANAI', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-015', name: 'GWAMMANAN/RUGGAR YAMMA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-016', name: 'MANAJI/RUGGAR FAKO', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-017', name: 'GIDAN MAGANA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-018', name: 'ILLELA/ERA', remark: 'EXISTING' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-019', name: '1- MAGAJI MODEL PRI. SCH.', remark: 'NEW' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-020', name: '2- NATIONAL PRI. HEALTH CARE', remark: 'NEW' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-021', name: 'SHIYAR MAGAJI BAWA ISLAMIYYA', remark: 'NEW' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-022', name: 'GOVERNMENT DAY SEC SCH', remark: 'NEW' },
      { wardKey: 'Dandin Mahe', code: '33-14-03-023', name: 'M. GARI ALONG MABERA PATHWAY', remark: 'NEW' },

      // RA 04 — Kambama Ward (10)
      { wardKey: 'Kambama', code: '33-14-04-001', name: 'SABON GARI/SHIYAR MAGAJI – PRI.SCHOOL/SHIYAR MAGAJI KANBAMA', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-002', name: 'SHIYAR DANGALADIMA – KANBAMA', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-003', name: 'MAZOJI – MAGAJI', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-004', name: 'SULLUBAWA', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-005', name: 'RINAYE/SHIYAR TUDU', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-006', name: 'RINAYE – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-007', name: 'TUDUN SAMBERU', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-008', name: 'GIDAN HUSAINI', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-009', name: 'GWARGAWO', remark: 'EXISTING' },
      { wardKey: 'Kambama', code: '33-14-04-010', name: 'JUNIOR SEC. SCH. KAMBAMA', remark: 'NEW' },

      // RA 05 — Gangam Ward (11)
      { wardKey: 'Gangam', code: '33-14-05-001', name: 'GAMGAM – MODEL PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-002', name: 'GAMGAM – BADI', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-003', name: 'RUGGAR BUDA', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-004', name: 'TAKALMAWA/TAKALMAWA', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-005', name: 'LUNGU', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-006', name: 'TUNGAR BARKI', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-007', name: 'ASKE DODO', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-008', name: 'BANGA HURDU', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-009', name: 'YANDUN DAJI', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-010', name: 'LOKOKA', remark: 'EXISTING' },
      { wardKey: 'Gangam', code: '33-14-05-011', name: 'GANGAM DISPENSARY', remark: 'NEW' },

      // RA 06 — Lambara Ward (18)
      { wardKey: 'Lambara', code: '33-14-06-001', name: 'LAMBARA – MODEL PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-002', name: 'LAMBARA – SHIYAR KOFAR', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-003', name: 'ILLELA/KAURA – ILLELA DABORE', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-004', name: 'DUWOJI / DALJAN – DUNDEJI', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-005', name: 'GIDAN BAURA/ELA – ELA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-006', name: 'GIDAN S/YAKI BADIYAWA – BADIYAWA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-007', name: 'DORUWA – DORUWA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-008', name: 'GIDAN TUDU/GIDAN ARDO-SHIYAR ARDO', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-009', name: 'BELA – BELA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-010', name: 'GIDAN MASHAYA – SHIYAR MASHAYAU', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-011', name: 'GIDAN BUNGA/ GARIN BUNGA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-012', name: 'GIDAN GAMBO – GARIN GIDAN GAMBO', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-013', name: 'JANDUTSI – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-014', name: 'BAKYA – GARIN BAKYA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-015', name: 'GULORU – SHIYAR MAKERA', remark: 'EXISTING' },
      { wardKey: 'Lambara', code: '33-14-06-016', name: 'LAMBARA PRIMARY HEALTH CARE', remark: 'NEW' },
      { wardKey: 'Lambara', code: '33-14-06-017', name: 'JUNIOR SECONDARY SHOOL LAMBARA', remark: 'NEW' },
      { wardKey: 'Lambara', code: '33-14-06-018', name: 'DORUWA PRIMARY SCHOOL', remark: 'NEW' },

      // RA 07 — Shagari Ward (22)
      { wardKey: 'Shagari', code: '33-14-07-001', name: 'SHIYAR MAGAJI – SHIYAR SHAGARI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-002', name: 'SHIYAR BIRNI – SHAGARI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-003', name: 'G.S.S SHAGARI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-004', name: 'CHOFAL', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-005', name: 'KAURA/SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-006', name: 'WANKE – MASALLACI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-007', name: 'WANKE – MAKERA', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-008', name: 'MARAKE MODEL PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-009', name: 'GADARA – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-010', name: 'HAURA – PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-011', name: 'TUNGAR BAWA – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-012', name: 'JAN ZOMO', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-013', name: 'SAGE – SAGE FILI', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-014', name: 'SHAGARI J.S.S', remark: 'EXISTING' },
      { wardKey: 'Shagari', code: '33-14-07-015', name: '1- LOCAL GOVT. EDU. AUTHORITY', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-016', name: '30 HOUSES ESTATE', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-017', name: '2-MAGAJI RUFA’I ISLAMIYYA SCH.', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-018', name: '1-SHIYAR GEBE FILIN MALAM', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-019', name: 'ILLELA PRIMARY SCHOOL', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-020', name: 'TAKALAHIYA GIDAN TUDU', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-021', name: 'WANKE PRIMARY SCHOOL', remark: 'NEW' },
      { wardKey: 'Shagari', code: '33-14-07-022', name: '2- ZAMAU DANFILI', remark: 'NEW' },

      // RA 08 — Sanyinnawal Ward (16)
      { wardKey: 'Sanyinnawal', code: '33-14-08-001', name: 'SANYINNAWAL – SHIYAR YAMMA', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-002', name: 'SANYINNAWAL/KANWURI', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-003', name: 'SANYINNAWAL YARDUTSI', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-004', name: 'RUNJIN KAKA', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-005', name: 'KAROGA – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-006', name: 'TOFA – GARIN TOFA', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-007', name: 'BADUKA/YOLA/NAHUCE', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-008', name: 'KALANGU', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-009', name: 'KAURARE/YAR-GUSAU', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-010', name: 'BULANYAKI/KABAWA – KABAWA', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-011', name: 'BULANYAKI – ZAMFARAWA', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-012', name: 'BULANYAKI/MARINA', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-013', name: 'KAROGA – PPRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-014', name: 'SHIYAR BAREBARI', remark: 'NEW' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-015', name: 'SHIYAR BARGAWA', remark: 'NEW' },
      { wardKey: 'Sanyinnawal', code: '33-14-08-016', name: 'RUNJIN KAKA PRIMARY HEALTH CARE', remark: 'NEW' },

      // RA 09 — Kajiji Ward (15)
      { wardKey: 'Kajiji', code: '33-14-09-001', name: 'KAJIJI – SHIYAR SANNA', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-002', name: 'KAJIJI – SHIYAR AJIYA GAMAGIRA', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-003', name: 'KAJIJI – SHIYAR AJIYA', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-004', name: 'KESOJE – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-005', name: 'KESOJE – PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-006', name: 'AGGUR – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-007', name: 'B / TUDUN SHIBKAU – SH HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-008', name: 'GIDAN DANGARA – GIDAN DANGARA', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-009', name: 'GIDAN DANGARA -SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-010', name: 'LAFIYAR BATURE – PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-011', name: 'BUSAWA TASHAR KAJIJI', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-012', name: 'ASARARA – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-013', name: 'RUGGA PRI SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-014', name: 'KAJIJI-J.S.S', remark: 'EXISTING' },
      { wardKey: 'Kajiji', code: '33-14-09-015', name: 'SHIYAR SANNA DISPENSARY', remark: 'NEW' },

      // RA 10 — Mandera Ward (12)
      { wardKey: 'Mandera', code: '33-14-10-001', name: 'MANDERA – SHIYAR AJIYA', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-002', name: 'MANDERA – SHIYAR ZARUMAI', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-003', name: 'HAUSARE – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-004', name: 'DARIN GURU – SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-005', name: 'DARIN GURU – SHIYAR YAMMA', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-006', name: 'GIDAN TUDU – SHIYAR GABAS', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-007', name: 'GIDAN TUDU – SHIYAR SABINI BIRNI', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-008', name: 'GIDAN BUHARI', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-009', name: 'DARHAMAN', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-010', name: 'SEBORE', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-011', name: 'GIDAN GAYYA', remark: 'EXISTING' },
      { wardKey: 'Mandera', code: '33-14-10-012', name: 'DARIN GURU MODEL PRI. SCH.', remark: 'NEW' },
    ];

    assert.strictEqual(rawShagariDataset.length, 148, 'Dataset must contain exactly 148 records');

    const countsPerWard: Record<string, number> = {};
    const seenCodes = new Set<string>();
    let conflictCount = 0;

    for (const item of rawShagariDataset) {
      const wardMeta = shagariWardMap[item.wardKey];
      assert.ok(wardMeta, `Unknown ward key ${item.wardKey}`);
      countsPerWard[item.wardKey] = (countsPerWard[item.wardKey] || 0) + 1;

      if (seenCodes.has(item.code)) {
        conflictCount++;
      } else {
        seenCodes.add(item.code);
      }

      const res = await fetch(`${appUrl}/api/admin/election/master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          entity: 'pollingUnit',
          record: {
            id: `pu-shagari-${item.code.replace(/[\/\-\.]/g, '')}`,
            lgaId: 'lga-shagari',
            lgaName: 'Shagari',
            wardId: wardMeta.wardId,
            wardName: wardMeta.wardName,
            name: item.name,
            code: item.code,
            registeredVoters: 0,
          },
        }),
      });
      assert.ok(res.status === 200 || res.status === 201);
    }

    assert.strictEqual(conflictCount, 0, 'No duplicate codes should exist in source dataset');
    assert.strictEqual(seenCodes.size, 148);

    for (const [wKey, meta] of Object.entries(shagariWardMap)) {
      assert.strictEqual(countsPerWard[wKey], meta.expectedCount, `Ward ${wKey} count mismatch`);
    }
  });

  test('Bulk import 114 Yabo LGA polling units across all 10 official Yabo wards and verify exact counts and uniqueness', async () => {
    const yaboWardMap: Record<string, { wardId: string; wardName: string; expectedCount: number }> = {
      'Fakka': { wardId: 'ward-yabo-6', wardName: 'Fakka Ward', expectedCount: 12 },
      'Bingaje': { wardId: 'ward-yabo-4', wardName: 'Bingaje Ward', expectedCount: 11 },
      'Binji': { wardId: 'ward-yabo-binji', wardName: 'Binji Ward', expectedCount: 8 },
      'Torankawa': { wardId: 'ward-yabo-8', wardName: 'Torankawa Ward', expectedCount: 11 },
      'Ruggar Iya': { wardId: 'ward-yabo-7', wardName: 'Ruggar Iya Ward', expectedCount: 13 },
      'Yabo A': { wardId: 'ward-yabo-a', wardName: "Yabo 'A' Ward", expectedCount: 18 },
      'Yabo B': { wardId: 'ward-yabo-b', wardName: "Yabo 'B' Ward", expectedCount: 16 },
      'Kilgori': { wardId: 'ward-yabo-3', wardName: 'Kilgori Ward', expectedCount: 9 },
      'Birniruwa': { wardId: 'ward-yabo-5', wardName: 'Birnin Ruwa Ward', expectedCount: 6 },
      'Bakale': { wardId: 'ward-yabo-9', wardName: 'Bakale Ward', expectedCount: 10 },
    };

    const rawYaboDataset: Array<{ wardKey: string; code: string; name: string; remark: string }> = [
      // RA 01 — Fakka (12)
      { wardKey: 'Fakka', code: '33-23-01-001', name: 'SHIYAR SARKIN BURMI FAKKA', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-002', name: 'SHIYAR SABON GARI', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-003', name: 'SHIYAR SHAMAKI', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-004', name: 'RUGGAR KAYA', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-005', name: 'SHIYAR FADA GUDUREGA/GUDUREGA', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-006', name: 'SHIYAR AJIYA/GUDUREGA', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-007', name: 'KOYO/KOYO/OLO BAWA/GIDAN HAMMADU', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-008', name: 'BIRNI USMAN', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-009', name: 'FAKKA/KWAK KWANAWA', remark: 'EXISTING' },
      { wardKey: 'Fakka', code: '33-23-01-010', name: 'ASIBITIN FAKKA', remark: 'NEW' },
      { wardKey: 'Fakka', code: '33-23-01-011', name: 'GIDAN RUWA SABON GARI FAKKA', remark: 'NEW' },
      { wardKey: 'Fakka', code: '33-23-01-012', name: 'GUDUREGA PRIMARY SCHOOL', remark: 'NEW' },

      // RA 02 — Bingaje (11)
      { wardKey: 'Bingaje', code: '33-23-02-001', name: 'BENGAJE/TAGULE', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-002', name: 'LAMBOGEL/BUSA', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-003', name: 'DONO/JAKIRI', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-004', name: 'GWARGAWO/GWARGAWO FAIDAU KWAINO', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-005', name: 'LABAS/LABAS CHANCHAMA', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-006', name: 'SABARA K/GARI', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-007', name: 'ADIGA/MAKERA ADIGA', remark: 'EXISTING' },
      { wardKey: 'Bingaje', code: '33-23-02-008', name: 'TAGULE PRI. SCHOOL', remark: 'NEW' },
      { wardKey: 'Bingaje', code: '33-23-02-009', name: 'BUSA DANFILI', remark: 'NEW' },
      { wardKey: 'Bingaje', code: '33-23-02-010', name: 'JAKIRI DAN FILI', remark: 'NEW' },
      { wardKey: 'Bingaje', code: '33-23-02-011', name: 'RIJIYAR DONO', remark: 'NEW' },

      // RA 03 — Binji (8)
      { wardKey: 'Binji', code: '33-23-03-001', name: 'BINJI SHIYAR YABO', remark: 'EXISTING' },
      { wardKey: 'Binji', code: '33-23-03-002', name: 'BINJI SHIYAR ALKALIJE', remark: 'EXISTING' },
      { wardKey: 'Binji', code: '33-23-03-003', name: 'BIRNIN BULDI/SHIYAR HAKIMI BULDI', remark: 'EXISTING' },
      { wardKey: 'Binji', code: '33-23-03-004', name: 'YAKANARE', remark: 'EXISTING' },
      { wardKey: 'Binji', code: '33-23-03-005', name: 'KIBIYARE', remark: 'EXISTING' },
      { wardKey: 'Binji', code: '33-23-03-006', name: 'TILEN GALABDU', remark: 'EXISTING' },
      { wardKey: 'Binji', code: '33-23-03-007', name: 'JSS BINJI SHIYAR YABO', remark: 'NEW' },
      { wardKey: 'Binji', code: '33-23-03-008', name: 'GYEBIN KWAYI SHIYAR ALKALEJI', remark: 'NEW' },

      // RA 04 — Torankawa (11)
      { wardKey: 'Torankawa', code: '33-23-04-001', name: 'TORAKAWA SHIYAR LELABA', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-002', name: 'SHIYAR GALADIMA TORANKAWA', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-003', name: 'GAMMA/GAMA/GAMA-GAMA', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-004', name: 'BUL-BULI/BUL-BULI', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-005', name: 'MUZA/KUREBU', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-006', name: 'DAGWARGA DIKKO/DAGWARGA DIKKO', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-007', name: 'DAGARGA/DAGWARGA UBANDAWAKI', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-008', name: 'BAWA BISA/GIDAN GAMJI', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-009', name: 'GELA TOFARKA', remark: 'EXISTING' },
      { wardKey: 'Torankawa', code: '33-23-04-010', name: 'FILIN KWARA SHIYAR GALADIMA', remark: 'NEW' },
      { wardKey: 'Torankawa', code: '33-23-04-011', name: 'SHIYAR LELABA RIJIYAR KANWURI', remark: 'NEW' },

      // RA 05 — Ruggar Iya (13)
      { wardKey: 'Ruggar Iya', code: '33-23-05-001', name: 'RUGGAR IYA', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-002', name: 'DANBALLO/DANBALLO', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-003', name: 'DAGA SHIYAR MAGAJI MAIZANE', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-004', name: 'YAR CERA', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-005', name: 'MAGABCIN SARKI', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-006', name: 'ZEZI/RUGALDU', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-007', name: 'MUZURU GIDAN GALMA', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-008', name: 'ZAMFARAWA/TSIRA MUDU', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-009', name: 'RUGGAR GABASMAGABUN MARAFA', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-010', name: 'GOMARA/KAURATABA KETARE', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-011', name: 'RUGGAR KIJO', remark: 'EXISTING' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-012', name: 'RUGGA GABAS MPS', remark: 'NEW' },
      { wardKey: 'Ruggar Iya', code: '33-23-05-013', name: 'ASIBITIN DAGAWA', remark: 'NEW' },

      // RA 06 — Yabo 'A' (18)
      { wardKey: 'Yabo A', code: '33-23-06-001', name: 'SHIYAR FEGIN RAFI/S/FAWA', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-002', name: 'SHIYAR UBANDA WAKI/G/LIMAN', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-003', name: 'SHIYAR MAGAJI/G/S/MUZA', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-004', name: 'ADDAN/SHIYAR SARKIN DUTSE', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-005', name: 'MAZAREN GABAS/G/HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-006', name: 'BULLA GAS/P/S', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-007', name: 'BABBAN RUMJI PRY SCH', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-008', name: 'MAZAREN YAMMA/GARKAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-009', name: 'ADDAN SHIYAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-010', name: 'SHIYAR FEGIN RAFI/J.N.I P/S', remark: 'EXISTING' },
      { wardKey: 'Yabo A', code: '33-23-06-011', name: 'MAGINA S/FAWA', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-012', name: 'FILIN DANKIHE S/FAWA', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-013', name: 'FILIN SHIYAR ALU DAN SARKI', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-014', name: 'FILIN AUDU OJO', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-015', name: 'SHIYAR GANDU S/MUZA', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-016', name: 'DAN FILI RUGGAR FAKO', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-017', name: 'GIDAN RUWA LOW COST', remark: 'NEW' },
      { wardKey: 'Yabo A', code: '33-23-06-018', name: '2.MAGISTRATE COURT YABO', remark: 'NEW' },

      // RA 07 — Yabo 'B' (16)
      { wardKey: 'Yabo B', code: '33-23-07-001', name: 'SHIYAR AJIYA/G/SARKIN KABI', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-002', name: 'SHIYAR WAMBAI WAMBAI P/S', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-003', name: 'BAICE/G/HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-004', name: 'BAICE/MASALLACI GABAS', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-005', name: 'BAWARE/GARKAR HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-006', name: 'KAURA/KAURA PRI.SCHOOL', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-007', name: 'SHIYAR AJIYA MPS YABO', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-008', name: 'SHIYAR HAKIMI/RUGGAR KAMBU/G/HAKIMI', remark: 'EXISTING' },
      { wardKey: 'Yabo B', code: '33-23-07-009', name: 'DISTRICT HEAD OFFICE', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-010', name: 'S/GARIN WAMBAI (RIJIYAR KAFI TUTU)', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-011', name: 'SH. DAN FILI WAMBAI (RIJIYAR AUDI)', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-012', name: 'KUSAGA ISLAMIYA', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-013', name: 'T/LANDO (KUSA GA FANFON SOLAR)', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-014', name: 'FANFO GARKAR ZAYYANU LADAN', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-015', name: 'TASHAR MOTA YABO', remark: 'NEW' },
      { wardKey: 'Yabo B', code: '33-23-07-016', name: 'MADAWAKI MPS YABO', remark: 'NEW' },

      // RA 08 — Kilgori (9)
      { wardKey: 'Kilgori', code: '33-23-08-001', name: 'NIZAMIYYA KILGORI', remark: 'EXISTING' },
      { wardKey: 'Kilgori', code: '33-23-08-002', name: 'KILGORI/MODEL PRI.SCHOOL KILGORI', remark: 'EXISTING' },
      { wardKey: 'Kilgori', code: '33-23-08-003', name: 'KWAIDAZADIKKO/KWAIDAZA MARAFA', remark: 'EXISTING' },
      { wardKey: 'Kilgori', code: '33-23-08-004', name: 'DAGEL/KAURA DAGEL/MARAFA', remark: 'EXISTING' },
      { wardKey: 'Kilgori', code: '33-23-08-005', name: 'ALKAIJE', remark: 'EXISTING' },
      { wardKey: 'Kilgori', code: '33-23-08-006', name: 'ZAGE/KURINGA', remark: 'EXISTING' },
      { wardKey: 'Kilgori', code: '33-23-08-007', name: 'KAURAR DAGEL MARAFA', remark: 'NEW' },
      { wardKey: 'Kilgori', code: '33-23-08-008', name: 'KILGORI PHC RUGGAR GEBBE', remark: 'NEW' },
      { wardKey: 'Kilgori', code: '33-23-08-009', name: 'RIJIYAR SABON GARI', remark: 'NEW' },

      // RA 09 — Birniruwa (6)
      { wardKey: 'Birniruwa', code: '33-23-09-001', name: 'RUNGUMI/BIRNINRUWA/DAGOYI/RUNGUMI', remark: 'EXISTING' },
      { wardKey: 'Birniruwa', code: '33-23-09-002', name: 'BIRNIN RUWA/DOGOYI/RUNGUMI', remark: 'EXISTING' },
      { wardKey: 'Birniruwa', code: '33-23-09-003', name: 'GIDAN BASA/RINAYE/MANAWA', remark: 'EXISTING' },
      { wardKey: 'Birniruwa', code: '33-23-09-004', name: 'KANFATARE', remark: 'EXISTING' },
      { wardKey: 'Birniruwa', code: '33-23-09-005', name: 'BIRSAWA/DALIJEN', remark: 'EXISTING' },
      { wardKey: 'Birniruwa', code: '33-23-09-006', name: 'KUMA TOYI BARADE/KUMATOYI MAIYAKI', remark: 'EXISTING' },

      // RA 10 — Bakale (10)
      { wardKey: 'Bakale', code: '33-23-10-001', name: 'BAKALE/BAKALE/RUGGAR YAUTA/DORAI', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-002', name: 'BAKALE/YAUTA/DORAI', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-003', name: 'TUDUN BAKALE/TUDUN BAKALE', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-004', name: 'TUDUN JADDA', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-005', name: 'BAZAR/BAZAR', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-006', name: 'SHABRA LOKOKO', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-007', name: 'DAN CHEBODE/DAN CHEBODE', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-008', name: 'GUN GUMA/GUNGUMA', remark: 'NOT SPECIFIED' },
      { wardKey: 'Bakale', code: '33-23-10-009', name: 'SHABRA MAGAJI', remark: 'EXISTING' },
      { wardKey: 'Bakale', code: '33-23-10-010', name: 'BAKALE/DORAI', remark: 'EXISTING' },
    ];

    assert.strictEqual(rawYaboDataset.length, 114, 'Yabo dataset must contain exactly 114 records');

    const countsPerWard: Record<string, number> = {};
    const seenCodes = new Set<string>();
    let conflictCount = 0;

    for (const item of rawYaboDataset) {
      const wardMeta = yaboWardMap[item.wardKey];
      assert.ok(wardMeta, `Unknown Yabo ward key ${item.wardKey}`);
      countsPerWard[item.wardKey] = (countsPerWard[item.wardKey] || 0) + 1;

      if (seenCodes.has(item.code)) {
        conflictCount++;
      } else {
        seenCodes.add(item.code);
      }

      const res = await fetch(`${appUrl}/api/admin/election/master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          entity: 'pollingUnit',
          record: {
            id: `pu-yabo-${item.code.replace(/[\/\-\.]/g, '')}`,
            lgaId: 'lga-yabo',
            lgaName: 'Yabo',
            wardId: wardMeta.wardId,
            wardName: wardMeta.wardName,
            name: item.name,
            code: item.code,
            registeredVoters: 0,
          },
        }),
      });
      assert.ok(res.status === 200 || res.status === 201);
    }

    assert.strictEqual(conflictCount, 0, 'No duplicate codes should exist in Yabo dataset');
    assert.strictEqual(seenCodes.size, 114);

    for (const [wKey, meta] of Object.entries(yaboWardMap)) {
      assert.strictEqual(countsPerWard[wKey], meta.expectedCount, `Yabo Ward ${wKey} count mismatch`);
    }
  });

  test('Complete End-to-End Workflow: Registration -> Admin Review -> Polling Unit Verification -> Approval -> Assignment -> Agent Dashboard, and existing agents audit', async () => {
    // 1. Verify Polling Unit segregation and count via /api/election/master
    const masterRes = await fetch(`${appUrl}/api/election/master`);
    assert.strictEqual(masterRes.status, 200);
    const masterData = (await masterRes.json()) as {
      lgas: Array<{ id: string; name: string }>;
      wards: Array<{ id: string; name: string; lgaId: string }>;
      pollingUnits: Array<{ id: string; name: string; code: string; lgaId: string; wardId: string }>;
    };

    const yaboPus = masterData.pollingUnits.filter((pu) => pu.lgaId === 'lga-yabo');
    const shagariPus = masterData.pollingUnits.filter((pu) => pu.lgaId === 'lga-shagari');

    // Confirm all 114 Yabo PUs exist and have no cross-LGA contamination
    assert.ok(yaboPus.length >= 114, `Expected at least 114 Yabo PUs, got ${yaboPus.length}`);
    for (const pu of yaboPus) {
      assert.strictEqual(pu.lgaId, 'lga-yabo');
      assert.ok(!pu.wardId.startsWith('ward-shagari-'), `Yabo PU ${pu.id} has Shagari ward ${pu.wardId}`);
    }

    // Confirm all 148 Shagari PUs exist and have no cross-LGA contamination
    assert.ok(shagariPus.length >= 148, `Expected at least 148 Shagari PUs, got ${shagariPus.length}`);
    for (const pu of shagariPus) {
      assert.strictEqual(pu.lgaId, 'lga-shagari');
      assert.ok(!pu.wardId.startsWith('ward-yabo-'), `Shagari PU ${pu.id} has Yabo ward ${pu.wardId}`);
    }

    // 2. Yabo agent registers
    const yaboRegRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Usman Dan Yabo',
        username: 'usman.yabo.workflow',
        email: 'usman.yabo.workflow@example.com',
        gender: 'Male',
        phone: '+2348031112233',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-6',
        ward: 'Fakka Ward',
        pollingUnitId: 'pu-yabo-332301001',
        pollingUnitName: 'SHIYAR SARKIN BURMI FAKKA',
        pollingUnitCode: '33-23-01-001',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(yaboRegRes.status, 201);
    const yaboAgent = ((await yaboRegRes.json()) as { agent: StoredAgentRecord }).agent;
    assert.strictEqual(yaboAgent.status, 'PENDING');

    // 3. Shagari agent registers
    const shagariRegRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Balarabe Shagari',
        username: 'balarabe.shagari.workflow',
        email: 'balarabe.shagari.workflow@example.com',
        gender: 'Male',
        phone: '+2348034445566',
        lgaId: 'lga-shagari',
        localGovernment: 'Shagari',
        wardId: 'ward-shagari-6',
        ward: 'Jaredi Ward',
        pollingUnitId: 'pu-shagari-331401001',
        pollingUnitName: 'JAREDI SHIYAR MAJIKIRA – M.P.S',
        pollingUnitCode: '33-14-01-001',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(shagariRegRes.status, 201);
    const shagariAgent = ((await shagariRegRes.json()) as { agent: StoredAgentRecord }).agent;
    assert.strictEqual(shagariAgent.status, 'PENDING');

    // 4. Manual PU registration in a ward with verified PUs MUST be rejected with 400 POLLING_UNIT_SELECTION_REQUIRED
    const manualRegRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Manual Entry Blocked',
        username: 'manual.blocked',
        email: 'manual.blocked@example.com',
        gender: 'Female',
        phone: '+2348037778899',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        ward: 'Fakka Ward',
        pollingUnitName: 'Unverified Unknown Custom PU',
        pollingUnitCode: '99-99-99-999',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(manualRegRes.status, 400);
    const manualRegJson = (await manualRegRes.json()) as { code?: string };
    assert.strictEqual(manualRegJson.code, 'POLLING_UNIT_SELECTION_REQUIRED');

    // Legacy pre-existing mismatched agent already in database (simulating historical pending record)
    const legacyMismatchId = 'ag-legacy-mismatch-test';
    const mismatchAgent: StoredAgentRecord = {
      id: legacyMismatchId,
      uniqueToken: 'legacy-mismatch-tok',
      token: 'legacy-mismatch-tok',
      username: 'mismatch.applicant',
      password: '',
      agentName: 'Mismatched Applicant',
      fullName: 'Mismatched Applicant',
      gender: 'Female',
      phone: '+2348037778899',
      email: 'mismatch.applicant@example.com',
      authLoginEmail: 'mismatch.applicant@example.com',
      localGovernment: 'Yabo',
      ward: 'Fakka Ward',
      wardName: 'Fakka Ward',
      pollingUnitName: 'Unverified Unknown Custom PU',
      pollingUnitCode: '99-99-99-999',
      status: 'PENDING',
      isUsed: false,
      idCardStatus: 'NOT_ENROLLED',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    electionStore.state.agents.push(mismatchAgent);
    await fetch(`${MOCK_SUPABASE_ORIGIN}/rest/v1/polling_unit_agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: 'mock', Authorization: 'Bearer mock' },
      body: JSON.stringify([{
        id: legacyMismatchId,
        unique_token: 'legacy-mismatch-tok',
        auth_login_email: 'mismatch.applicant@example.com',
        agent_name: 'Mismatched Applicant',
        full_name: 'Mismatched Applicant',
        local_government: 'Yabo',
        ward: 'Fakka Ward',
        polling_unit_name: 'Unverified Unknown Custom PU',
        polling_unit_code: '99-99-99-999',
        status: 'PENDING',
        id_card_status: 'NOT_ENROLLED',
      }]),
    });

    // 5. Admin attempts to APPROVE the mismatched agent WITHOUT specifying a verified PU ID -> MUST FAIL with 400
    const failedApproveRes = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(mismatchAgent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ decision: 'APPROVE' }),
      }
    );
    assert.strictEqual(failedApproveRes.status, 400);
    const failedApproveJson = (await failedApproveRes.json()) as { code?: string; error?: string };
    assert.strictEqual(failedApproveJson.code, 'POLLING_UNIT_NOT_FOUND');

    // 6. Admin corrects and assigns the verified PU `pu-yabo-332301002` ("SHIYAR SABON GARI")
    const correctedApproveRes = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(mismatchAgent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'APPROVE',
          pollingUnitId: 'pu-yabo-332301002',
          lgaId: 'lga-yabo',
          localGovernment: 'Yabo',
          wardId: 'ward-yabo-6',
          ward: 'Fakka Ward',
          pollingUnitName: 'SHIYAR SABON GARI',
          pollingUnitCode: '33-23-01-002',
        }),
      }
    );
    assert.strictEqual(correctedApproveRes.status, 200);
    const correctedAgent = (await correctedApproveRes.json()) as StoredAgentRecord & {
      assignment?: { pollingUnitId: string; status: string };
    };
    assert.strictEqual(correctedAgent.status, 'ACTIVE');
    assert.strictEqual(correctedAgent.pollingUnitCode, '33-23-01-002');
    assert.strictEqual(correctedAgent.assignment?.pollingUnitId, 'pu-yabo-332301002');
    assert.strictEqual(correctedAgent.assignment?.status, 'ACTIVE');

    // 7. Admin APPROVE for Usman Dan Yabo (Yabo)
    const approveYaboRes = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(yaboAgent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'APPROVE',
          pollingUnitId: 'pu-yabo-332301001',
          lgaId: 'lga-yabo',
          localGovernment: 'Yabo',
          wardId: 'ward-yabo-6',
          ward: 'Fakka Ward',
          pollingUnitName: 'SHIYAR SARKIN BURMI FAKKA',
          pollingUnitCode: '33-23-01-001',
        }),
      }
    );
    assert.strictEqual(approveYaboRes.status, 200);
    const approvedYabo = (await approveYaboRes.json()) as StoredAgentRecord & {
      assignment?: { pollingUnitId: string };
    };
    assert.strictEqual(approvedYabo.status, 'ACTIVE');
    assert.strictEqual(approvedYabo.assignment?.pollingUnitId, 'pu-yabo-332301001');

    // Verify assignment persisted in Supabase
    const supaYaboAssignment = Array.from(supaState.tables.get('agent_assignments')?.values() || []).find(
      (a) => a.agent_id === yaboAgent.id && a.status === 'ACTIVE'
    );
    assert.ok(supaYaboAssignment, 'Yabo agent assignment must exist in Supabase');
    assert.strictEqual(supaYaboAssignment.polling_unit_id, 'pu-yabo-332301001');

    // 8. Admin APPROVE for Balarabe Shagari (Shagari)
    const approveShagariRes = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(shagariAgent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'APPROVE',
          pollingUnitId: 'pu-shagari-331401001',
          lgaId: 'lga-shagari',
          localGovernment: 'Shagari',
          wardId: 'ward-shagari-6',
          ward: 'Jaredi Ward',
          pollingUnitName: 'JAREDI SHIYAR MAJIKIRA – M.P.S',
          pollingUnitCode: '33-14-01-001',
        }),
      }
    );
    assert.strictEqual(approveShagariRes.status, 200);
    const approvedShagari = (await approveShagariRes.json()) as StoredAgentRecord & {
      assignment?: { pollingUnitId: string };
    };
    assert.strictEqual(approvedShagari.status, 'ACTIVE');
    assert.strictEqual(approvedShagari.assignment?.pollingUnitId, 'pu-shagari-331401001');

    // 9. Agent login & Agent Dashboard verification for both agents
    const yaboLoginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.yabo.workflow', password: 'Password123!' }),
    });
    assert.strictEqual(yaboLoginRes.status, 200);
    const yaboSession = (await yaboLoginRes.json()) as { agent: StoredAgentRecord; agentToken: string };
    assert.strictEqual(yaboSession.agent.pollingUnitName, 'SHIYAR SARKIN BURMI FAKKA');
    assert.strictEqual(yaboSession.agent.pollingUnitCode, '33-23-01-001');
    assert.strictEqual(yaboSession.agent.ward, 'Fakka Ward');
    assert.strictEqual(yaboSession.agent.localGovernment, 'Yabo');

    const shagariLoginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'balarabe.shagari.workflow', password: 'Password123!' }),
    });
    assert.strictEqual(shagariLoginRes.status, 200);
    const shagariSession = (await shagariLoginRes.json()) as { agent: StoredAgentRecord; agentToken: string };
    assert.strictEqual(shagariSession.agent.pollingUnitName, 'JAREDI SHIYAR MAJIKIRA – M.P.S');
    assert.strictEqual(shagariSession.agent.pollingUnitCode, '33-14-01-001');
    assert.strictEqual(shagariSession.agent.ward, 'Jaredi Ward');
    assert.strictEqual(shagariSession.agent.localGovernment, 'Shagari');

    // 10. Audit all existing baseline agents in disk store
    const diskStore = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'data', 'election-store.json'), 'utf-8')
    ) as {
      agents: StoredAgentRecord[];
      agentAssignments: Array<{ agentId: string; pollingUnitId: string; status: string }>;
    };

    const baselineAgents = diskStore.agents;
    const baselineAssignments = diskStore.agentAssignments;

    const matchedAgents = baselineAgents.filter((a) =>
      baselineAssignments.some((as) => as.agentId === a.id && as.status === 'ACTIVE')
    );
    const approvedAgents = baselineAgents.filter(
      (a) => a.status === 'ACTIVE' || a.status === 'VERIFIED'
    );
    const unassignedAgents = baselineAgents.filter(
      (a) => !baselineAssignments.some((as) => as.agentId === a.id && as.status === 'ACTIVE')
    );

    assert.strictEqual(baselineAgents.length, 5, 'Baseline agents count must remain 5');
    assert.strictEqual(matchedAgents.length, 3, 'Baseline matched agents count must be 3');
    assert.strictEqual(approvedAgents.length, 4, 'Baseline approved agents count must be 4');
    assert.strictEqual(unassignedAgents.length, 2, 'Baseline unassigned agents count must be 2');
    assert.ok(unassignedAgents.some((a) => a.id === 'ag-my4h8byu-dba9'), 'Pending Toranka applicant preserved');
    assert.ok(unassignedAgents.some((a) => a.id === 'ag-mxyk9nco'), 'Legacy mismatched agent ag-mxyk9nco preserved');
  });

  test('Tests A-D & Migration Audit: Yabo Toranka 33-23-04-001, Shagari ward filtering, approval persistence, and SQL migration counts', async () => {
    // Verify migration file contents directly
    const migSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '0010_reconcile_262_polling_units.sql'),
      'utf-8'
    );
    const puTupleRegex = /\('(pu-(?:yabo|shagari)-[a-z0-9]+)',\s*'(lga-(?:yabo|shagari))',\s*'(ward-[a-z0-9-]+)',\s*'((?:''|[^'])*)',\s*'(33-\d{2}-\d{2}-\d{3})',\s*0\)/g;
    const tuples = Array.from(migSql.matchAll(puTupleRegex));
    assert.strictEqual(tuples.length, 262, 'Migration SQL must contain exact 262 polling unit tuples');
    const yaboTuples = tuples.filter((m) => m[2] === 'lga-yabo' && m[5].startsWith('33-23-'));
    const shagariTuples = tuples.filter((m) => m[2] === 'lga-shagari' && m[5].startsWith('33-14-'));
    assert.strictEqual(yaboTuples.length, 114, 'Migration SQL must contain exact 114 Yabo polling units');
    assert.strictEqual(shagariTuples.length, 148, 'Migration SQL must contain exact 148 Shagari polling units');
    assert.strictEqual(new Set(tuples.map((m) => m[5])).size, 262, 'Zero duplicate codes in migration SQL');
    assert.strictEqual(new Set(tuples.map((m) => m[1])).size, 262, 'Zero duplicate IDs in migration SQL');
    assert.ok(migSql.includes("'ward-yabo-a'") && migSql.includes("'ward-yabo-b'") && migSql.includes("'ward-yabo-binji'"));
    assert.ok(migSql.includes("'33-23-04-001'"), 'Migration SQL must include Toranka 33-23-04-001');

    // Test A: Yabo -> Toranka Ward -> 33-23-04-001
    const masterRes = await fetch(`${appUrl}/api/election/master`);
    assert.strictEqual(masterRes.status, 200);
    const master = (await masterRes.json()) as {
      lgas: Array<{ id: string; name: string }>;
      wards: Array<{ id: string; name: string; lgaId: string }>;
      pollingUnits: Array<{ id: string; name: string; code: string; lgaId: string; wardId: string; wardName: string }>;
    };
    const torankaWard = master.wards.find((w) => w.lgaId === 'lga-yabo' && w.id === 'ward-yabo-8');
    assert.ok(torankaWard, 'Toranka Ward (ward-yabo-8) must exist under Yabo');
    const torankaPus = master.pollingUnits.filter(
      (pu) => pu.lgaId === 'lga-yabo' && pu.wardId === 'ward-yabo-8' && pu.code.startsWith('33-23-04-')
    );
    assert.strictEqual(torankaPus.length, 11, 'Toranka Ward must have 11 official PUs');
    const toranka001 = torankaPus.find((pu) => pu.code === '33-23-04-001');
    assert.ok(toranka001, 'Toranka PU 33-23-04-001 must exist');

    // Manual registration in Toranka Ward without pollingUnitId must fail
    const badTorankaReg = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Manual Toranka Blocked',
        username: 'manual.toranka.blocked',
        email: 'manual.toranka.blocked@example.com',
        gender: 'Male',
        phone: '+2348091000001',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-8',
        ward: 'Toranka Ward',
        pollingUnitName: 'FAKE MANUAL PU',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(badTorankaReg.status, 400);
    assert.strictEqual(((await badTorankaReg.json()) as { code?: string }).code, 'POLLING_UNIT_SELECTION_REQUIRED');

    // Valid registration using canonical database pollingUnitId
    const torankaRegRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Toranka Verified Applicant',
        username: 'toranka.verified.app',
        email: 'toranka.verified.app@example.com',
        gender: 'Male',
        phone: '+2348091000002',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-8',
        ward: 'Toranka Ward',
        pollingUnitId: toranka001.id,
        pollingUnitName: toranka001.name,
        pollingUnitCode: toranka001.code,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(torankaRegRes.status, 201);
    const torankaRegBody = (await torankaRegRes.json()) as { agent: StoredAgentRecord; agentToken: string };
    assert.strictEqual(torankaRegBody.agent.pollingUnitCode, '33-23-04-001');

    // Test B: Shagari -> wards load -> polling units strictly scoped to selected ward
    const shagariWards = master.wards.filter((w) => w.lgaId === 'lga-shagari');
    assert.strictEqual(shagariWards.length, 10, 'Shagari must display its 10 official wards');
    for (const sw of shagariWards) {
      const wardPus = master.pollingUnits.filter((pu) => pu.lgaId === 'lga-shagari' && pu.wardId === sw.id);
      for (const pu of wardPus) {
        assert.strictEqual(pu.lgaId, 'lga-shagari');
        assert.strictEqual(pu.wardId, sw.id);
        assert.ok(!pu.code.startsWith('33-23-'), `Yabo code leaked into Shagari ward ${sw.name}`);
      }
    }

    // Test C: Admin approves Toranka applicant using canonical polling_unit_id
    const approveRes = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(torankaRegBody.agent.id)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'APPROVE',
          pollingUnitId: toranka001.id,
          lgaId: 'lga-yabo',
          localGovernment: 'Yabo',
          wardId: 'ward-yabo-8',
          ward: 'Toranka Ward',
          pollingUnitName: toranka001.name,
          pollingUnitCode: toranka001.code,
          notes: 'Verified Toranka 33-23-04-001 from Supabase.',
        }),
      }
    );
    assert.strictEqual(approveRes.status, 200);
    const approved = (await approveRes.json()) as StoredAgentRecord & {
      assignment?: { pollingUnitId: string; status: string };
    };
    assert.strictEqual(approved.status, 'ACTIVE');
    assert.strictEqual(approved.assignment?.pollingUnitId, toranka001.id);

    // Test D: Persistence across fresh overview and agent session reads
    const overviewRes = await fetch(`${appUrl}/api/admin/election/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      master: { agentAssignments: Array<{ agentId: string; pollingUnitId: string; status: string }> };
    };
    const persistedAssign = overview.master.agentAssignments.find(
      (a) => a.agentId === torankaRegBody.agent.id && a.status === 'ACTIVE'
    );
    assert.ok(persistedAssign, 'Assignment must persist on fresh admin overview fetch');
    assert.strictEqual(persistedAssign.pollingUnitId, toranka001.id);

    const sessionRes = await fetch(`${appUrl}/api/agents/session`, {
      headers: { Authorization: `Bearer ${torankaRegBody.agentToken}` },
    });
    assert.strictEqual(sessionRes.status, 200);
    const sessionData = (await sessionRes.json()) as { agent: StoredAgentRecord };
    assert.strictEqual(sessionData.agent.status, 'ACTIVE');
    assert.strictEqual(sessionData.agent.pollingUnitCode, '33-23-04-001');
  });

  test('Deep Fix Regression: reject mismatched agent, suspend/block login, block mismatched APPROVE and duplicate PU conflicts, and verify SQL 0009', async () => {
    // 1. Verify SQL 0009 mark_agent_login no longer promotes PENDING -> ACTIVE or sets activated_at on PENDING
    const mig0009 = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '0009_agent_status_rejected_and_validation.sql'),
      'utf-8'
    );
    const markLoginFn = mig0009.slice(mig0009.indexOf('FUNCTION public.mark_agent_login'));
    assert.ok(!markLoginFn.includes("THEN 'ACTIVE'"), 'mark_agent_login must never auto-promote PENDING to ACTIVE');
    assert.ok(
      markLoginFn.includes("status IN ('ACTIVE', 'SUBMITTED', 'VERIFIED')"),
      'mark_agent_login must only stamp activated_at for already-approved statuses'
    );

    // 2. Seed a legacy mismatched pending agent (cross-LGA: Yabo + Kajiji Ward + wrong code)
    const mismatchedId = 'ag-deepfix-mismatch-legacy';
    const mismatchedUsername = 'legacy.mismatch.deepfix';
    const mismatchedPassword = 'MismatchPass123!';
    const mismatchedSalt = crypto.randomBytes(16).toString('hex');
    const mismatchedHash = crypto.scryptSync(mismatchedPassword, mismatchedSalt, 64).toString('hex');
    const legacyMismatchAgent: StoredAgentRecord = {
      id: mismatchedId,
      uniqueToken: `tok-${mismatchedId}`,
      agentName: 'Legacy Mismatched Applicant',
      username: mismatchedUsername,
      email: 'legacy.mismatch.deepfix@example.com',
      gender: 'Male',
      phone: '+2348092000099',
      localGovernment: 'Yabo',
      ward: 'Kajiji Ward', // cross-LGA mismatch (Kajiji belongs to Shagari!)
      pollingUnitName: 'Wrong Legacy Manual PU',
      pollingUnitCode: '001',
      partyName: 'APC',
      designation: 'Polling Unit Agent',
      status: 'PENDING',
      idCardStatus: 'NOT_ENROLLED',
      password: '',
      passwordSalt: mismatchedSalt,
      passwordHash: mismatchedHash,
      isUsed: false,
      createdAt: new Date().toISOString(),
    };
    electionStore.state.agents.push(legacyMismatchAgent);
    const supaAgents = supaState.tables.get('polling_unit_agents') || new Map<string, Record<string, unknown>>();
    supaAgents.set(mismatchedId, mapAgentToRow(legacyMismatchAgent) as unknown as Record<string, unknown>);
    supaState.tables.set('polling_unit_agents', supaAgents);
    const mismatchEmail = 'legacy.mismatch.deepfix@example.com';
    supaState.authUsers.set(mismatchEmail, {
      id: `auth_${mismatchedId}`,
      email: mismatchEmail,
      password: mismatchedPassword,
      user_metadata: { role: 'agent', agent_id: mismatchedId },
    });

    // Plain REJECT with { decision: 'REJECT', notes } MUST succeed even though stored location is mismatched
    const rejectMismatchRes = await fetch(
      `${appUrl}/api/admin/agents/${encodeURIComponent(mismatchedId)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          decision: 'REJECT',
          notes: 'Rejected due to cross-LGA ward/PU mismatch.',
        }),
      }
    );
    assert.strictEqual(rejectMismatchRes.status, 200, 'Rejecting mismatched legacy agent must succeed cleanly');
    const rejectedMismatch = (await rejectMismatchRes.json()) as StoredAgentRecord;
    assert.strictEqual(rejectedMismatch.status, 'REJECTED');
    assert.strictEqual(rejectedMismatch.localGovernment, 'Yabo', 'Original submitted LGA preserved for audit');
    assert.strictEqual(rejectedMismatch.ward, 'Kajiji Ward', 'Original submitted Ward preserved for audit');
    assert.strictEqual(rejectedMismatch.pollingUnitName, 'Wrong Legacy Manual PU', 'Original PU name preserved');
    assert.strictEqual(rejectedMismatch.pollingUnitCode, '001', 'Original PU code preserved');

    // Login MUST be blocked with 403 AGENT_REJECTED
    const rejectedLoginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.22.0.150' },
      body: JSON.stringify({ identifier: mismatchedUsername, password: mismatchedPassword }),
    });
    assert.strictEqual(rejectedLoginRes.status, 403);
    assert.strictEqual(((await rejectedLoginRes.json()) as { code?: string }).code, 'AGENT_REJECTED');

    // 3. Register a clean applicant in Yabo / Fakka Ward using free PU 33-23-01-003
    const fakkaPu002 = electionStore.state.pollingUnits.find((pu) => pu.code === '33-23-01-003');
    const fakkaPu001 = electionStore.state.pollingUnits.find((pu) => pu.code === '33-23-01-001'); // already occupied by usman.yabo.workflow
    const jarediPu001 = electionStore.state.pollingUnits.find((pu) => pu.code === '33-14-01-001');
    assert.ok(fakkaPu002 && fakkaPu001 && jarediPu001);

    const applicantRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.22.0.151' },
      body: JSON.stringify({
        fullName: 'Deep Fix Test Applicant',
        username: 'deepfix.fakka.002',
        email: 'deepfix.fakka.002@example.com',
        gender: 'Female',
        phone: '+2348092000102',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-6',
        ward: 'Fakka Ward',
        pollingUnitId: fakkaPu002.id,
        pollingUnitName: fakkaPu002.name,
        pollingUnitCode: fakkaPu002.code,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(applicantRes.status, 201);
    const applicant = ((await applicantRes.json()) as { agent: StoredAgentRecord }).agent;

    // 4a. APPROVE with valid Shagari LGA+Ward but Yabo PU -> 400 POLLING_UNIT_LGA_MISMATCH
    const badLgaApprove = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: fakkaPu002.id,
        lgaId: 'lga-shagari',
        wardId: 'ward-shagari-6',
      }),
    });
    assert.strictEqual(badLgaApprove.status, 400);
    assert.strictEqual(((await badLgaApprove.json()) as { code?: string }).code, 'POLLING_UNIT_LGA_MISMATCH');

    // 4b. APPROVE with mismatched Ward -> 400 POLLING_UNIT_WARD_MISMATCH
    const badWardApprove = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: fakkaPu002.id,
        lgaId: 'lga-yabo',
        wardId: 'ward-yabo-8', // Toranka Ward instead of Fakka Ward
      }),
    });
    assert.strictEqual(badWardApprove.status, 400);
    assert.strictEqual(((await badWardApprove.json()) as { code?: string }).code, 'POLLING_UNIT_WARD_MISMATCH');

    // 4c. APPROVE with mismatched PU code -> 400 POLLING_UNIT_CODE_MISMATCH
    const badCodeApprove = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: fakkaPu002.id,
        lgaId: 'lga-yabo',
        wardId: 'ward-yabo-6',
        pollingUnitCode: '33-23-01-999',
      }),
    });
    assert.strictEqual(badCodeApprove.status, 400);
    assert.strictEqual(((await badCodeApprove.json()) as { code?: string }).code, 'POLLING_UNIT_CODE_MISMATCH');

    // 4d. APPROVE with mismatched PU name -> 400 POLLING_UNIT_NAME_MISMATCH
    const badNameApprove = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: fakkaPu002.id,
        lgaId: 'lga-yabo',
        wardId: 'ward-yabo-6',
        pollingUnitName: 'COMPLETELY WRONG PU NAME',
      }),
    });
    assert.strictEqual(badNameApprove.status, 400);
    assert.strictEqual(((await badNameApprove.json()) as { code?: string }).code, 'POLLING_UNIT_NAME_MISMATCH');

    // 4e. APPROVE on already-assigned PU -> 409 POLLING_UNIT_ALREADY_ASSIGNED
    const conflictApprove = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: fakkaPu001.id,
        lgaId: 'lga-yabo',
        wardId: 'ward-yabo-6',
        pollingUnitName: fakkaPu001.name,
        pollingUnitCode: fakkaPu001.code,
      }),
    });
    assert.strictEqual(conflictApprove.status, 409);
    assert.strictEqual(((await conflictApprove.json()) as { code?: string }).code, 'POLLING_UNIT_ALREADY_ASSIGNED');

    // 5. Valid APPROVE succeeds and persists canonical assignment
    const goodApprove = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: fakkaPu002.id,
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-6',
        ward: 'Fakka Ward',
        pollingUnitName: fakkaPu002.name,
        pollingUnitCode: fakkaPu002.code,
      }),
    });
    assert.strictEqual(goodApprove.status, 200);
    const approvedApp = (await goodApprove.json()) as StoredAgentRecord;
    assert.strictEqual(approvedApp.status, 'ACTIVE');

    // 6. SUSPEND with plain { decision: 'SUSPEND', notes } revokes assignment & blocks login with 403 AGENT_SUSPENDED
    const suspendRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(applicant.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'SUSPEND', notes: 'Suspended pending verification audit.' }),
    });
    assert.strictEqual(suspendRes.status, 200);
    assert.strictEqual(((await suspendRes.json()) as StoredAgentRecord).status, 'SUSPENDED');
    const activeAssignAfterSuspend = electionStore.state.agentAssignments.find(
      (a) => a.agentId === applicant.id && a.status === 'ACTIVE'
    );
    assert.strictEqual(activeAssignAfterSuspend, undefined, 'SUSPEND must revoke active assignment');

    const suspendedLoginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.22.0.152' },
      body: JSON.stringify({ identifier: 'deepfix.fakka.002', password: 'Password123!' }),
    });
    assert.strictEqual(suspendedLoginRes.status, 403);
    assert.strictEqual(((await suspendedLoginRes.json()) as { code?: string }).code, 'AGENT_SUSPENDED');
  });

  test('SQL 0011 & 0012 audit + dropdown formatting: exact 148 Shagari + 114 Yabo = 262, no hardcoded ward assumptions, read-only 0012, PU display format', async () => {
    const mig0011 = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '0011_import_complete_262_polling_units.sql'),
      'utf-8'
    );
    const ver0012 = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '0012_verify_complete_262_polling_units.sql'),
      'utf-8'
    );
    const selectorSrc = fs.readFileSync(
      path.join(process.cwd(), 'src', 'components', 'ConstituencyLocationSelector.tsx'),
      'utf-8'
    );

    // 1. Exact 262 polling unit tuples (148 Shagari + 114 Yabo)
    const tupleRegex =
      /\('(pu-(?:shagari|yabo)-[0-9]+)',\s*'(lga-(?:shagari|yabo))',\s*'([^']+)',\s*'((?:''|[^'])*)',\s*'(33-\d{2}-\d{2}-\d{3})',\s*0\)/g;
    const tuples = Array.from(mig0011.matchAll(tupleRegex));
    assert.strictEqual(tuples.length, 262, '0011 must contain exactly 262 tuples');
    assert.strictEqual(tuples.filter((t) => t[2] === 'lga-shagari' && t[5].startsWith('33-14-')).length, 148);
    assert.strictEqual(tuples.filter((t) => t[2] === 'lga-yabo' && t[5].startsWith('33-23-')).length, 114);
    assert.strictEqual(new Set(tuples.map((t) => t[5])).size, 262, 'Zero duplicate codes in 0011');
    assert.strictEqual(new Set(tuples.map((t) => t[1])).size, 262, 'Zero duplicate IDs in 0011');

    // 2. Per-ward counts check
    const expectedByWard: Record<string, number> = {
      Jaredi: 11, 'Horo Birni': 10, 'Dandin Mahe': 23, Kambama: 10, Gangam: 11,
      Lambara: 18, Shagari: 22, Sanyinnawal: 16, Kajiji: 15, Mandera: 12,
      Fakka: 12, Bingaje: 11, Binji: 8, Torankawa: 11, 'Ruggar Iya': 13,
      'Yabo A': 18, 'Yabo B': 16, Kilgori: 9, Birniruwa: 6, Bakale: 10,
    };
    const counts: Record<string, number> = {};
    for (const t of tuples) counts[t[3]] = (counts[t[3]] || 0) + 1;
    assert.deepStrictEqual(counts, expectedByWard, 'Per-ward counts in 0011 must match exactly');

    // 3. Safety invariants for 0011 (no ward creation, no destructive DDL/DML, no RLS/auth changes, no remark column)
    assert.ok(!/INSERT\s+INTO\s+public\.wards/i.test(mig0011), '0011 must never create duplicate wards');
    assert.ok(!/\bDELETE\s+FROM\s+public\./i.test(mig0011), '0011 must never delete existing records');
    assert.ok(!/\b(CREATE|ALTER|DROP)\s+POLICY\b/i.test(mig0011), '0011 must never alter RLS policies');
    assert.ok(!/\b(GRANT|REVOKE)\b/i.test(mig0011), '0011 must never alter permissions');
    assert.ok(!/\bremark\b/i.test(mig0011.replace(/--.*$/gm, '')), '0011 must never insert remark column');
    assert.ok(mig0011.includes("'33-23-04-001'") && mig0011.includes("'TORAKAWA SHIYAR LELABA'"));
    assert.ok(mig0011.includes("'2-MAGAJI RUFA''I ISLAMIYYA SCH.'"), 'Escaped apostrophe preserved verbatim');

    // 4. Read-only guarantee for 0012
    const verCodeOnly = ver0012.replace(/--.*$/gm, '');
    assert.ok(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE)\b/i.test(verCodeOnly),
      '0012 verification SQL must be 100% read-only'
    );

    // 5. Dropdown display format: "POLLING UNIT NAME — POLLING UNIT CODE"
    assert.ok(
      selectorSrc.includes('label: `${pu.name} — ${pu.code}`'),
      'ConstituencyLocationSelector must display "POLLING UNIT NAME — POLLING UNIT CODE"'
    );
  });

  test('Registration fail-closed validation: returns 503 DATABASE_UNAVAILABLE when Supabase refresh fails and rejects spoofed PU metadata', async () => {
    const existingPu = electionStore.state.pollingUnits.find(
      (pu) => pu.lgaId === 'lga-yabo' && pu.wardId === 'ward-yabo-kilgori'
    ) || electionStore.state.pollingUnits[0];
    assert.ok(existingPu, 'Expected at least one polling unit already cached in memory');

    const agentsCountBefore = electionStore.state.agents.length;
    const supaAgentsCountBefore = supaState.tables.get('polling_unit_agents')?.size ?? 0;
    const authCountBefore = supaState.authUsers.size;

    // Issue 1: When Supabase refresh fails, POST /api/agents/register MUST fail closed with 503 DATABASE_UNAVAILABLE
    // even though valid LGAs/wards/polling units are already cached in memory.
    supaState.failTableReadOnce = 'polling_units';
    const staleCacheAttempt = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Blocked On Stale Cache',
        username: 'stale.cache.blocked',
        email: 'stale.cache.blocked@example.com',
        gender: 'Male',
        phone: '+2348099988877',
        lgaId: existingPu.lgaId,
        localGovernment: existingPu.lgaName,
        wardId: existingPu.wardId,
        ward: existingPu.wardName,
        pollingUnitId: existingPu.id,
        pollingUnitName: existingPu.name,
        pollingUnitCode: existingPu.code,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(staleCacheAttempt.status, 503);
    const staleJson = (await staleCacheAttempt.json()) as { code?: string };
    assert.strictEqual(staleJson.code, 'DATABASE_UNAVAILABLE');
    assert.strictEqual(electionStore.state.agents.length, agentsCountBefore, 'Must not save agent on refresh failure');
    assert.strictEqual(
      supaState.tables.get('polling_unit_agents')?.size ?? 0,
      supaAgentsCountBefore,
      'Must not write agent to Supabase on refresh failure'
    );
    assert.strictEqual(supaState.authUsers.size, authCountBefore, 'Must not create auth user on refresh failure');

    // Issue 2: Client-supplied mismatched PU code or name alongside a valid pollingUnitId MUST be rejected with 400
    const spoofedCodeAttempt = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Spoofed Code Applicant',
        username: 'spoofed.code.blocked',
        email: 'spoofed.code.blocked@example.com',
        gender: 'Female',
        phone: '+2348099988866',
        lgaId: existingPu.lgaId,
        localGovernment: existingPu.lgaName,
        wardId: existingPu.wardId,
        ward: existingPu.wardName,
        pollingUnitId: existingPu.id,
        pollingUnitName: existingPu.name,
        pollingUnitCode: '99-99-99-999',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.strictEqual(spoofedCodeAttempt.status, 400);
    assert.strictEqual(electionStore.state.agents.length, agentsCountBefore, 'Must not save spoofed PU code');
    assert.strictEqual(supaState.authUsers.size, authCountBefore, 'Must not create auth user for spoofed PU code');
  });

  test('265-PU & 26-Ward Snapshot Verification: exact 13+13 wards, 150 Shagari + 115 Yabo PUs, Sanyinna vs Sanyinnawal separation, cascading ward_id filtering, and fail-closed master catalog', async () => {
    // 1. Sanyinna and Sanyinnawal must NEVER be treated as aliases
    assert.notStrictEqual(
      normalizeWardKey('Sanyinna'),
      normalizeWardKey('Sanyinnawal'),
      'Sanyinna and Sanyinnawal must never normalize to the same key'
    );
    assert.notStrictEqual(
      normalizeWardKey('Sanyinna Ward'),
      normalizeWardKey('Sanyinnawal Ward'),
      'Sanyinna Ward and Sanyinnawal Ward must never be treated as aliases'
    );

    // 2. Load exact 265-PU / 26-ward snapshot from data/election-store.json into mock Supabase tables
    const snap = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'data', 'election-store.json'), 'utf-8')
    ) as {
      lgas: Array<{ id: string; name: string; state?: string; code: string }>;
      wards: Array<{ id: string; lgaId: string; lgaName: string; name: string; code: string }>;
      pollingUnits: Array<{
        id: string;
        lgaId: string;
        wardId: string;
        lgaName: string;
        wardName: string;
        name: string;
        code: string;
        registeredVoters?: number;
      }>;
    };

    const prevLgas = supaState.tables.get('lgas');
    const prevWards = supaState.tables.get('wards');
    const prevPus = supaState.tables.get('polling_units');

    try {
      supaState.tables.set(
        'lgas',
        new Map(snap.lgas.map((l) => [l.id, { id: l.id, name: l.name, state: l.state || 'Sokoto', code: l.code }]))
      );
      supaState.tables.set(
        'wards',
        new Map(
          snap.wards.map((w) => [
            w.id,
            { id: w.id, lga_id: w.lgaId, lga_name: w.lgaName, name: w.name, code: w.code },
          ])
        )
      );
      supaState.tables.set(
        'polling_units',
        new Map(
          snap.pollingUnits.map((p) => [
            p.id,
            {
              id: p.id,
              lga_id: p.lgaId,
              ward_id: p.wardId,
              lga_name: p.lgaName,
              ward_name: p.wardName,
              name: p.name,
              code: p.code,
              registered_voters: p.registeredVoters || 0,
            },
          ])
        )
      );

      // 3. GET /api/election/master must return ALL 2 LGAs, 13+13 wards, and 150+115=265 polling units
      const masterRes = await fetch(`${appUrl}/api/election/master`);
      assert.strictEqual(masterRes.status, 200);
      const master = (await masterRes.json()) as {
        lgas: Array<{ id: string; name: string }>;
        wards: Array<{ id: string; lgaId: string; name: string; code: string }>;
        pollingUnits: Array<{ id: string; lgaId: string; wardId: string; name: string; code: string }>;
      };

      assert.strictEqual(master.lgas.length, 2);
      const shagariWards = master.wards.filter((w) => w.lgaId === 'lga-shagari');
      const yaboWards = master.wards.filter((w) => w.lgaId === 'lga-yabo');
      assert.strictEqual(shagariWards.length, 13, 'Shagari must load exactly 13 wards');
      assert.strictEqual(yaboWards.length, 13, 'Yabo must load exactly 13 wards');

      const expectedShagariWardNames = [
        'Shagari South Ward',
        'Shagari North Ward',
        'Dandin Mahe Ward',
        'Gangam Ward',
        'Horo Birni Ward',
        'Jaredi Ward',
        'Kajiji Ward',
        'Kambama Ward',
        'Lambara Ward',
        'Mandera Ward',
        'Sanyinnawal Ward',
        'Shalla Ward',
        'Shagari Ward',
      ];
      for (const name of expectedShagariWardNames) {
        assert.ok(shagariWards.some((w) => w.name === name), `Missing Shagari ward: ${name}`);
      }
      assert.ok(
        !shagariWards.some((w) => normalizeWardKey(w.name) === 'sanyinna'),
        'Sanyinnawal must not be renamed or merged to Sanyinna'
      );

      const expectedYaboWardNames = [
        'Yabo Central Ward',
        'Kuchi Ward',
        'Kilgori Ward',
        'Bingaje Ward',
        'Birnin Ruwa Ward',
        'Fakka Ward',
        'Ruggar Iya Ward',
        'Toranka Ward',
        'Bakale Ward',
        'Muza Ward',
        'Binji Ward',
        'Yabo A Ward',
        'Yabo B Ward',
      ];
      for (const name of expectedYaboWardNames) {
        assert.ok(yaboWards.some((w) => w.name === name), `Missing Yabo ward: ${name}`);
      }

      const shagariPus = master.pollingUnits.filter((p) => p.lgaId === 'lga-shagari');
      const yaboPus = master.pollingUnits.filter((p) => p.lgaId === 'lga-yabo');
      assert.strictEqual(master.pollingUnits.length, 265, 'Total polling units must be 265');
      assert.strictEqual(shagariPus.length, 150, 'Shagari polling units must be 150 (148 imported + 2 original)');
      assert.strictEqual(yaboPus.length, 115, 'Yabo polling units must be 115 (114 imported + 1 original)');

      // Original 3 polling units must remain present and selectable
      for (const origId of [
        'pu-yabo-kilgori-003',
        'pu-shagari-south-magajingari-001',
        'pu-shagari-south-townhall-01-05-02-001',
      ]) {
        assert.ok(
          master.pollingUnits.some((p) => p.id === origId),
          `Original polling unit ${origId} must remain selectable`
        );
      }

      // Every single polling unit must belong to an exact valid ward_id and matching lga_id (zero leakage)
      const wardById = new Map(master.wards.map((w) => [w.id, w]));
      for (const pu of master.pollingUnits) {
        const w = wardById.get(pu.wardId);
        assert.ok(w, `Polling unit ${pu.id} has orphan ward_id ${pu.wardId}`);
        assert.strictEqual(pu.lgaId, w.lgaId, `Polling unit ${pu.id} LGA mismatch against ward ${w.id}`);
      }

      // Strict ward_id cascading check: every ward's filtered PUs partition all 265 PUs cleanly
      let partitionedCount = 0;
      for (const w of master.wards) {
        const wardPus = master.pollingUnits.filter((p) => p.lgaId === w.lgaId && p.wardId === w.id);
        partitionedCount += wardPus.length;
      }
      assert.strictEqual(partitionedCount, 265, 'Ward-ID filtered lists must account for all 265 polling units');

      // 4. Reject Sanyinnawal PU submitted with wrong ward name "Sanyinna Ward"
      const sanyinnawalPu = master.pollingUnits.find((p) => p.wardId === 'ward-shagari-11');
      assert.ok(sanyinnawalPu, 'Expected Sanyinnawal Ward polling unit');
      const aliasRejectRes = await fetch(`${appUrl}/api/agents/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.99.0.10' },
        body: JSON.stringify({
          fullName: 'Alias Reject Test',
          username: 'alias.reject.test',
          email: 'alias.reject.test@example.com',
          gender: 'Male',
          lgaId: 'lga-shagari',
          localGovernment: 'Shagari',
          wardId: 'ward-shagari-11',
          ward: 'Sanyinna Ward',
          pollingUnitId: sanyinnawalPu.id,
          pollingUnitName: sanyinnawalPu.name,
          pollingUnitCode: sanyinnawalPu.code,
          password: 'Password123!',
          confirmPassword: 'Password123!',
        }),
      });
      assert.strictEqual(aliasRejectRes.status, 400, 'Sanyinna must not alias to Sanyinnawal Ward');
      const aliasRejectJson = (await aliasRejectRes.json()) as { code?: string };
      assert.strictEqual(aliasRejectJson.code, 'WARD_NAME_MISMATCH');

      // 5. Accept valid Sanyinnawal PU registration with exact canonical ward_id + polling_unit.id
      const validSanyinnawalRes = await fetch(`${appUrl}/api/agents/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.99.0.11' },
        body: JSON.stringify({
          fullName: 'Valid Sanyinnawal Agent',
          username: 'sanyinnawal.valid.agent',
          email: 'sanyinnawal.valid.agent@example.com',
          gender: 'Female',
          lgaId: 'lga-shagari',
          localGovernment: 'Shagari',
          wardId: 'ward-shagari-11',
          ward: 'Sanyinnawal Ward',
          pollingUnitId: sanyinnawalPu.id,
          pollingUnitName: sanyinnawalPu.name,
          pollingUnitCode: sanyinnawalPu.code,
          password: 'Password123!',
          confirmPassword: 'Password123!',
        }),
      });
      assert.strictEqual(validSanyinnawalRes.status, 201);
      const validSanyinnawalJson = (await validSanyinnawalRes.json()) as { agent: StoredAgentRecord };
      assert.strictEqual(validSanyinnawalJson.agent.ward, 'Sanyinnawal Ward');
      assert.strictEqual(validSanyinnawalJson.agent.pollingUnitCode, sanyinnawalPu.code);
      assert.strictEqual(validSanyinnawalJson.agent.pollingUnitName, sanyinnawalPu.name);

      // 6. Supabase read failure on wards MUST return 503 DATABASE_UNAVAILABLE (never fall back to fake/hardcoded data)
      supaState.failTableReadOnce = 'wards';
      const failedMasterRes = await fetch(`${appUrl}/api/election/master`);
      assert.strictEqual(failedMasterRes.status, 503);
      assert.strictEqual(((await failedMasterRes.json()) as { code?: string }).code, 'DATABASE_UNAVAILABLE');

      // 7. Empty Supabase lgas/wards tables MUST return [] (never substitute hardcoded 22-ward catalog)
      supaState.tables.set('lgas', new Map());
      supaState.tables.set('wards', new Map());
      supaState.tables.set('polling_units', new Map());
      const emptyMasterRes = await fetch(`${appUrl}/api/election/master`);
      assert.strictEqual(emptyMasterRes.status, 200);
      const emptyMaster = (await emptyMasterRes.json()) as { lgas: unknown[]; wards: unknown[]; pollingUnits: unknown[] };
      assert.strictEqual(emptyMaster.lgas.length, 0, 'Empty Supabase lgas must not fall back to hardcoded LGAs');
      assert.strictEqual(emptyMaster.wards.length, 0, 'Empty Supabase wards must not fall back to hardcoded wards');
      assert.strictEqual(emptyMaster.pollingUnits.length, 0, 'Empty Supabase polling_units must return []');
    } finally {
      if (prevLgas) supaState.tables.set('lgas', prevLgas);
      if (prevWards) supaState.tables.set('wards', prevWards);
      if (prevPus) supaState.tables.set('polling_units', prevPus);
    }
  });
});





