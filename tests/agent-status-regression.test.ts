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
import {
  mapAgentToRow,
  mapRowToAgent,
  patchAgentFieldsInSupabase,
  syncAgentToSupabase,
  updateAgentSubmissionStatusInSupabase,
} from '../server/supabaseDb.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';
import {
  ALLOWED_AGENT_STATUSES,
  ALLOWED_ID_CARD_STATUSES,
  normalizeAgentStatusStrict,
  normalizeIdCardStatusStrict,
} from '../server/validation.ts';
import { OFFICIAL_LGAS_CATALOG, OFFICIAL_WARDS_CATALOG } from '../shared/constituency.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const VALID_AGENT_STATUS_SET = new Set<string>(ALLOWED_AGENT_STATUSES);
const VALID_ID_CARD_STATUS_SET = new Set<string>(ALLOWED_ID_CARD_STATUSES);
const VALID_CARD_VERIF_STATUS_SET = new Set<string>([
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'REVOKED',
  'SUSPENDED',
]);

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

function validateCheckConstraints(
  table: string,
  row: Record<string, unknown>
): { ok: true } | { ok: false; message: string; constraint: string } {
  if (table === 'polling_unit_agents') {
    if ('status' in row) {
      const s = String(row.status ?? '');
      if (!VALID_AGENT_STATUS_SET.has(s)) {
        return {
          ok: false,
          constraint: 'polling_unit_agents_status_check',
          message: `new row for relation "polling_unit_agents" violates check constraint "polling_unit_agents_status_check" (status=${JSON.stringify(row.status)})`,
        };
      }
    }
    if ('id_card_status' in row) {
      const cs = String(row.id_card_status ?? '');
      if (!VALID_ID_CARD_STATUS_SET.has(cs)) {
        return {
          ok: false,
          constraint: 'polling_unit_agents_id_card_status_check',
          message: `new row for relation "polling_unit_agents" violates check constraint "polling_unit_agents_id_card_status_check" (id_card_status=${JSON.stringify(row.id_card_status)})`,
        };
      }
    }
  }
  if (table === 'agent_id_cards' || table === 'agent_card_verifications') {
    if ('verification_status' in row) {
      const vs = String(row.verification_status ?? '');
      if (!VALID_CARD_VERIF_STATUS_SET.has(vs)) {
        return {
          ok: false,
          constraint: `${table}_verification_status_check`,
          message: `new row for relation "${table}" violates check constraint "${table}_verification_status_check"`,
        };
      }
    }
  }
  return { ok: true };
}

interface MockSupabaseState {
  tables: Map<string, Map<string, Record<string, unknown>>>;
  storageObjects: Map<string, { buffer: Buffer; contentType: string }>;
  authUsers: Map<string, { id: string; email: string; password: string; user_metadata: Record<string, unknown> }>;
  pollingUnitAgentWrites: number;
}

function createConstraintEnforcingSupabaseMock(state: MockSupabaseState): http.Server {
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
      // Auth API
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

      // Storage API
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

      // PostgREST API with PostgreSQL CHECK constraint enforcement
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
          const preferHeader = String(req.headers.prefer || '').toLowerCase();
          const ignoreDuplicates = preferHeader.includes('resolution=ignore-duplicates');
          const conflictCol = fullUrl.searchParams.get('on_conflict') || defaultConflictColumn(table);
          const raw = JSON.parse(bodyBuf.toString('utf-8') || '[]');
          const items = (Array.isArray(raw) ? raw : [raw]) as Record<string, unknown>[];
          const nowIso = new Date().toISOString();

          for (const row of items) {
            const check = validateCheckConstraints(table, row);
            if (!check.ok) {
              return sendJson(400, {
                code: '23514',
                message: check.message,
                details: `Failing row contains status=${String(row.status)}, id_card_status=${String(row.id_card_status)}`,
                hint: check.constraint,
              });
            }
          }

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
            if (table === 'polling_unit_agents') state.pollingUnitAgentWrites += 1;
          }
          return sendJson(201, items);
        }

        if (method === 'PATCH') {
          const patch = JSON.parse(bodyBuf.toString('utf-8') || '{}') as Record<string, unknown>;
          const check = validateCheckConstraints(table, patch);
          if (!check.ok) {
            return sendJson(400, {
              code: '23514',
              message: check.message,
              details: null,
              hint: check.constraint,
            });
          }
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
              if (table === 'polling_unit_agents') state.pollingUnitAgentWrites += 1;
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

describe('Global Agent Status & ID Card Status Regression Suite', () => {
  const supaState: MockSupabaseState = {
    tables: new Map(),
    storageObjects: new Map(),
    authUsers: new Map(),
    pollingUnitAgentWrites: 0,
  };

  let mockSupaServer: http.Server;
  let mockSupaBaseUrl = '';
  let originalFetch: typeof globalThis.fetch;
  let envSnapshot: Record<string, string | undefined> = {};
  let tmpDir = '';
  let appServer: http.Server;
  let appUrl = '';
  let adminToken = '';

  const buildSampleAgent = (overrides: Partial<StoredAgentRecord> = {}): StoredAgentRecord => ({
    id: 'ag-test-status',
    electionId: 'elec-2026-yabo-shagari',
    agentName: 'Sadiq Umar',
    fullName: 'Sadiq Umar',
    username: 'sadiq.umar',
    gender: 'Male',
    phone: '+2348011112222',
    email: 'sadiq.umar@example.com',
    authLoginEmail: 'sadiq.umar@example.com',
    localGovernment: 'Yabo',
    ward: 'Yabo Central Ward',
    wardName: 'Yabo Central Ward',
    pollingUnitName: 'Town Hall Yabo',
    pollingUnitCode: '01/05/01/001',
    uniqueToken: 'AGT-TEST-001',
    token: 'AGT-TEST-001',
    password: '',
    partyName: 'APC',
    designation: 'Polling Unit Agent',
    passportPhotoUrl: PNG_DATA_URL,
    status: 'PENDING',
    idCardStatus: 'NOT_ENROLLED',
    isUsed: false,
    createdAt: '2026-10-18T10:00:00.000Z',
    updatedAt: '2026-10-18T10:00:00.000Z',
    ...overrides,
  });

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

    mockSupaServer = createConstraintEnforcingSupabaseMock(supaState);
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

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-agent-status-'));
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

    const healthRes = await fetch(`${appUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);

    const loginRes = await fetch(`${appUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'yakubusanishagari@gmail.com',
        password: initialAdminPass,
        rememberMe: false,
      }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`Admin login failed (${loginRes.status}): ${await loginRes.text()}`);
    }
    const loginData = (await loginRes.json()) as {
      token: string;
      requiresPasswordChange?: boolean;
    };
    adminToken = loginData.token;
    assert.ok(adminToken);

    if (loginData.requiresPasswordChange) {
      const changeRes = await fetch(`${appUrl}/api/admin/auth/complete-first-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          newPassword: 'RotatedTestAdminPass#2026!',
          confirmPassword: 'RotatedTestAdminPass#2026!',
        }),
      });
      if (changeRes.status !== 200) {
        throw new Error(`Admin password rotation failed (${changeRes.status}): ${await changeRes.text()}`);
      }
      const changeData = (await changeRes.json()) as { token: string };
      adminToken = changeData.token;
      assert.ok(adminToken);
    }

    // Ensure at least one verified polling unit exists for Kilgori Ward (Yabo LGA) so APPROVE tests can assign cleanly
    const puRes = await fetch(`${appUrl}/api/admin/election/master`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        entity: 'pollingUnit',
        record: {
          id: 'pu-yabo-kilgori-regtest',
          lgaId: 'lga-yabo',
          lgaName: 'Yabo',
          wardId: 'ward-yabo-3',
          wardName: 'Kilgori Ward',
          name: 'Kilgori Primary School',
          code: '01/05/03/001',
          registeredVoters: 640,
        },
      }),
    });
    assert.ok(puRes.status === 200 || puRes.status === 201);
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

  test('Unit: strict validators and mapAgentToRow support all 7 agent statuses & 4 ID card statuses without silent fallback', async () => {
    for (const status of ALLOWED_AGENT_STATUSES) {
      const check = normalizeAgentStatusStrict(status);
      assert.strictEqual(check.ok, true);
      if (check.ok) assert.strictEqual(check.value, status);

      const row = mapAgentToRow(buildSampleAgent({ status }));
      assert.strictEqual(row.status, status);
      const roundTripped = mapRowToAgent(row);
      assert.strictEqual(roundTripped.status, status);
    }

    for (const idCardStatus of ALLOWED_ID_CARD_STATUSES) {
      const check = normalizeIdCardStatusStrict(idCardStatus);
      assert.strictEqual(check.ok, true);
      if (check.ok) assert.strictEqual(check.value, idCardStatus);

      const row = mapAgentToRow(buildSampleAgent({ status: 'ACTIVE', idCardStatus }));
      assert.strictEqual(row.id_card_status, idCardStatus);
      const roundTripped = mapRowToAgent(row);
      assert.strictEqual(roundTripped.idCardStatus, idCardStatus);
    }

    // Invalid / unknown / empty agent statuses must throw explicit validation errors (never coerced to ACTIVE/PENDING/SUSPENDED)
    for (const badStatus of ['APPROVED', 'INACTIVE', 'UNKNOWN', 'BLOCKED', '', '   ', null, undefined]) {
      const check = normalizeAgentStatusStrict(badStatus);
      assert.strictEqual(check.ok, false, `Expected invalid status ${String(badStatus)} to fail`);
      assert.throws(
        () => mapAgentToRow(buildSampleAgent({ status: badStatus as unknown as string })),
        /Invalid or missing agent account status|Invalid agent account status/
      );
    }

    // Invalid ID card statuses must throw explicit validation errors
    for (const badCardStatus of ['ACTIVE', 'VERIFIED', 'SUBMITTED', 'REVOKED', '', '   ', null]) {
      const check = normalizeIdCardStatusStrict(badCardStatus);
      assert.strictEqual(check.ok, false, `Expected invalid idCardStatus ${String(badCardStatus)} to fail`);
      assert.throws(
        () => mapAgentToRow(buildSampleAgent({ status: 'ACTIVE', idCardStatus: badCardStatus as any })),
        /Invalid or missing ID card status|Invalid ID card status/
      );
    }

    await assert.rejects(
      () => patchAgentFieldsInSupabase('ag-test-status', { status: 'NOT_A_REAL_STATUS' }),
      /Invalid agent account status/
    );
    await assert.rejects(
      () => patchAgentFieldsInSupabase('ag-test-status', { id_card_status: 'ACTIVE' }),
      /Invalid ID card status/
    );
    await assert.rejects(
      () => updateAgentSubmissionStatusInSupabase(buildSampleAgent({ status: '' })),
      /Invalid or missing agent account status/
    );
  });

  test('Scenario 1: Admin rejects an agent application -> sets status=REJECTED, preserves idCardStatus, blocks login', async () => {
    const regRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Habiba Muhammadu',
        username: 'habiba.rejected',
        email: 'habiba.rejected@example.com',
        gender: 'Female',
        phone: '+2348099900001',
        localGovernment: 'Yabo',
        ward: 'Kilgori Ward',
        pollingUnitId: 'pu-yabo-kilgori-regtest',
        pollingUnitName: 'Kilgori Primary School',
        pollingUnitCode: '01/05/03/001',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        password: 'AgentPassword123!',
        confirmPassword: 'AgentPassword123!',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const regData = (await regRes.json()) as { agent: StoredAgentRecord };
    assert.strictEqual(regData.agent.status, 'PENDING');
    assert.strictEqual(regData.agent.idCardStatus, 'NOT_ENROLLED');

    const rejectRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(regData.agent.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'REJECT',
        notes: 'Duplicate ward nomination for this polling unit.',
      }),
    });
    assert.strictEqual(rejectRes.status, 200);
    const rejectedAgent = (await rejectRes.json()) as StoredAgentRecord;
    assert.strictEqual(rejectedAgent.status, 'REJECTED');
    assert.strictEqual(rejectedAgent.idCardStatus, 'NOT_ENROLLED');
    assert.strictEqual(rejectedAgent.approvalNotes, 'Duplicate ward nomination for this polling unit.');

    const supaRow = supaState.tables.get('polling_unit_agents')?.get(regData.agent.id);
    assert.ok(supaRow);
    assert.strictEqual(supaRow.status, 'REJECTED');
    assert.strictEqual(supaRow.id_card_status, 'NOT_ENROLLED');

    // Rejected agent cannot log in
    const loginAttempt = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'habiba.rejected', password: 'AgentPassword123!' }),
    });
    assert.strictEqual(loginAttempt.status, 403);

    // ID card approval is also blocked for REJECTED agent account
    const blockedIdApprove = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(regData.agent.id)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Should not approve rejected account.' }),
    });
    assert.strictEqual(blockedIdApprove.status, 409);
  });

  test('Scenarios 2, 3, 4, 5, 6: Registration, Approve Application, Enroll ID Card, Reject ID Card (preserves ACTIVE), Re-enroll & Approve ID Card, Profile Edit (strict validation), Suspend & Reactivate', async () => {
    // 5a. Agent Registration -> PENDING + NOT_ENROLLED
    const regRes = await fetch(`${appUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Bello Danladi',
        username: 'bello.kilgori',
        email: 'bello.kilgori@example.com',
        gender: 'Male',
        phone: '+2348099900002',
        localGovernment: 'Yabo',
        ward: 'Kilgori Ward',
        pollingUnitId: 'pu-yabo-kilgori-regtest',
        pollingUnitName: 'Kilgori Primary School',
        pollingUnitCode: '01/05/03/001',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        password: 'BelloPassword123!',
        confirmPassword: 'BelloPassword123!',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const { agent } = (await regRes.json()) as { agent: StoredAgentRecord };
    assert.strictEqual(agent.status, 'PENDING');
    assert.strictEqual(agent.idCardStatus, 'NOT_ENROLLED');

    // 2. Admin approves agent application -> ACTIVE + verified assignment
    const approveAppRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(agent.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        pollingUnitId: 'pu-yabo-kilgori-regtest',
        notes: 'Cleared for Kilgori Primary School.',
      }),
    });
    assert.strictEqual(approveAppRes.status, 200);
    const approvedApp = (await approveAppRes.json()) as StoredAgentRecord & { assignment?: { pollingUnitId: string; status: string } };
    assert.strictEqual(approvedApp.status, 'ACTIVE');
    assert.strictEqual(approvedApp.idCardStatus, 'NOT_ENROLLED');
    assert.strictEqual(approvedApp.assignment?.pollingUnitId, 'pu-yabo-kilgori-regtest');

    // Agent logs in
    const loginRes = await fetch(`${appUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'bello.kilgori', password: 'BelloPassword123!' }),
    });
    assert.strictEqual(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { agentToken: string };
    const agentBearer = loginJson.agentToken;
    assert.ok(agentBearer);

    // Agent enrolls ID card -> idCardStatus=PENDING_APPROVAL, account status stays ACTIVE
    const enrollRes = await fetch(`${appUrl}/api/agents/id-card/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBearer },
      body: JSON.stringify({
        fullName: 'Bello Danladi',
        gender: 'Male',
        phone: '+2348099900002',
        email: 'bello.kilgori@example.com',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        residentialAddress: '12 Kilgori Road, Yabo',
        passportPhotoUrl: PNG_DATA_URL,
      }),
    });
    assert.strictEqual(enrollRes.status, 200);
    const enrollJson = (await enrollRes.json()) as { agent: StoredAgentRecord };
    assert.strictEqual(enrollJson.agent.status, 'ACTIVE');
    assert.strictEqual(enrollJson.agent.idCardStatus, 'PENDING_APPROVAL');

    // 3. Admin rejects ID card -> ONLY idCardStatus='REJECTED', account status MUST remain ACTIVE!
    const rejectCardRes = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(agent.id)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Passport background unclear, please re-upload.' }),
    });
    assert.strictEqual(rejectCardRes.status, 200);
    const rejectedCardAgent = (await rejectCardRes.json()) as StoredAgentRecord;
    assert.strictEqual(rejectedCardAgent.idCardStatus, 'REJECTED');
    assert.strictEqual(rejectedCardAgent.status, 'ACTIVE');
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(agent.id)?.status, 'ACTIVE');
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(agent.id)?.id_card_status, 'REJECTED');
    assert.strictEqual(supaState.tables.get('agent_id_cards')?.get(`card-${agent.id}`)?.verification_status, 'REJECTED');

    // Because account stayed ACTIVE, agent can still re-enroll ID card
    const reEnrollRes = await fetch(`${appUrl}/api/agents/id-card/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentBearer },
      body: JSON.stringify({
        fullName: 'Bello Danladi',
        gender: 'Male',
        phone: '+2348099900002',
        email: 'bello.kilgori@example.com',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        residentialAddress: '12 Kilgori Road, Yabo',
        passportPhotoUrl: PNG_DATA_URL,
      }),
    });
    assert.strictEqual(reEnrollRes.status, 200);

    // 4. Admin approves ID card -> idCardStatus='APPROVED', status='VERIFIED'
    const approveCardRes = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(agent.id)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Clear passport verified.' }),
    });
    assert.strictEqual(approveCardRes.status, 200);
    const verifiedAgent = (await approveCardRes.json()) as StoredAgentRecord;
    assert.strictEqual(verifiedAgent.idCardStatus, 'APPROVED');
    assert.strictEqual(verifiedAgent.status, 'VERIFIED');
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(agent.id)?.status, 'VERIFIED');
    assert.strictEqual(supaState.tables.get('polling_unit_agents')?.get(agent.id)?.id_card_status, 'APPROVED');

    // 5b. Profile update via PUT /api/admin/agents/:id rejects unknown status with HTTP 400 (no silent mapping)
    const badUpdateRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(agent.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'APPROVED' }),
    });
    assert.strictEqual(badUpdateRes.status, 400);
    const badUpdateBody = (await badUpdateRes.json()) as { code?: string };
    assert.strictEqual(badUpdateBody.code, 'INVALID_AGENT_STATUS');

    const badCardUpdateRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(agent.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ idCardStatus: 'VERIFIED' }),
    });
    assert.strictEqual(badCardUpdateRes.status, 400);
    const badCardUpdateBody = (await badCardUpdateRes.json()) as { code?: string };
    assert.strictEqual(badCardUpdateBody.code, 'INVALID_ID_CARD_STATUS');

    // Valid profile update + status transition to SUBMITTED and back to VERIFIED
    const goodUpdateRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(agent.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ phone: '+2348099900099', status: 'SUBMITTED' }),
    });
    assert.strictEqual(goodUpdateRes.status, 200);
    const submittedAgent = (await goodUpdateRes.json()) as StoredAgentRecord;
    assert.strictEqual(submittedAgent.phone, '+2348099900099');
    assert.strictEqual(submittedAgent.status, 'SUBMITTED');

    // 6. Agent suspension and reactivation
    const suspendRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(agent.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'SUSPEND', notes: 'Routine audit hold.' }),
    });
    assert.strictEqual(suspendRes.status, 200);
    assert.strictEqual(((await suspendRes.json()) as StoredAgentRecord).status, 'SUSPENDED');

    const reactivateRes = await fetch(`${appUrl}/api/admin/agents/${encodeURIComponent(agent.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ decision: 'REACTIVATE', notes: 'Audit cleared.' }),
    });
    assert.strictEqual(reactivateRes.status, 200);
    const reactivated = (await reactivateRes.json()) as StoredAgentRecord;
    assert.strictEqual(reactivated.status, 'VERIFIED');

    // ID card revoke -> REVOKED, toggle again -> VERIFIED
    const revokeRes = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(agent.id)}/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(((await revokeRes.json()) as StoredAgentRecord).status, 'REVOKED');

    const unrevokeRes = await fetch(`${appUrl}/api/admin/id-cards/${encodeURIComponent(agent.id)}/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(unrevokeRes.status, 200);
    assert.strictEqual(((await unrevokeRes.json()) as StoredAgentRecord).status, 'VERIFIED');
  });

  test('Scenario 7: Supabase UPSERT succeeds for all existing agents in data/election-store.json and preserves IDs/assignments/reports/EC8A', async () => {
    const storePath = path.join(process.cwd(), 'data', 'election-store.json');
    const raw = JSON.parse(fs.readFileSync(storePath, 'utf-8')) as {
      agents: StoredAgentRecord[];
      agentAssignments: unknown[];
      electionReports: unknown[];
      ec8aDocuments: unknown[];
    };
    assert.ok(Array.isArray(raw.agents) && raw.agents.length > 0);

    const knownElectionIds = new Set(['elec-2026-yabo-shagari']);
    const writesBefore = supaState.pollingUnitAgentWrites;

    for (const existingAgent of raw.agents) {
      const statusCheck = normalizeAgentStatusStrict(existingAgent.status);
      assert.strictEqual(statusCheck.ok, true, `Existing agent ${existingAgent.id} has valid status ${existingAgent.status}`);
      if (existingAgent.idCardStatus !== undefined) {
        const cardCheck = normalizeIdCardStatusStrict(existingAgent.idCardStatus);
        assert.strictEqual(cardCheck.ok, true, `Existing agent ${existingAgent.id} has valid idCardStatus ${existingAgent.idCardStatus}`);
      }
      await syncAgentToSupabase(existingAgent, undefined, knownElectionIds);
      const upsertedRow = supaState.tables.get('polling_unit_agents')?.get(existingAgent.id);
      assert.ok(upsertedRow, `Expected agent ${existingAgent.id} in Supabase polling_unit_agents`);
      assert.strictEqual(upsertedRow.id, existingAgent.id);
      assert.strictEqual(upsertedRow.status, existingAgent.status);
    }

    assert.strictEqual(supaState.pollingUnitAgentWrites - writesBefore, raw.agents.length);
  });

  test('Bulk ID card issuance, QR verification, and /api/election/master guard against REJECTED/SUSPENDED/REVOKED accounts', async () => {
    const rejectedAgent = electionStore.state.agents.find((a) => a.status === 'REJECTED');
    assert.ok(rejectedAgent, 'Expected rejected agent from Scenario 1');

    // Even if a rejected agent had pending ID card metadata in PostgreSQL, bulk-issue must skip them
    await patchAgentFieldsInSupabase(rejectedAgent.id, { id_card_status: 'PENDING_APPROVAL' });
    rejectedAgent.idCardStatus = 'PENDING_APPROVAL';
    rejectedAgent.passportPhotoUrl = PNG_DATA_URL;

    const bulkRes = await fetch(`${appUrl}/api/admin/id-cards/bulk-issue`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as { issuedCount: number; agents: StoredAgentRecord[] };
    const afterBulkRejected = bulkBody.agents.find((a) => a.id === rejectedAgent.id);
    assert.strictEqual(afterBulkRejected?.status, 'REJECTED');
    assert.strictEqual(afterBulkRejected?.idCardStatus, 'PENDING_APPROVAL');

    // Restore clean NOT_ENROLLED on rejected agent
    await patchAgentFieldsInSupabase(rejectedAgent.id, { id_card_status: 'NOT_ENROLLED' });
    rejectedAgent.idCardStatus = 'NOT_ENROLLED';

    // QR verify reports invalid for REJECTED account
    const qrRes = await fetch(`${appUrl}/api/agents/verify-qr?id=${encodeURIComponent(rejectedAgent.id)}`);
    assert.strictEqual(qrRes.status, 200);
    const qrData = (await qrRes.json()) as { valid: boolean; verificationStatus: string; accountStatus: string };
    assert.strictEqual(qrData.valid, false);
    assert.strictEqual(qrData.verificationStatus, 'REJECTED');
    assert.strictEqual(qrData.accountStatus, 'REJECTED');

    // /api/election/master excludes REJECTED, REVOKED, SUSPENDED from assignedUnits
    const masterRes = await fetch(`${appUrl}/api/election/master`);
    assert.strictEqual(masterRes.status, 200);
    const masterData = (await masterRes.json()) as { assignedUnits: Array<{ id: string; status: string }> };
    assert.strictEqual(masterData.assignedUnits.some((u) => u.id === rejectedAgent.id), false);
    for (const unit of masterData.assignedUnits) {
      assert.notStrictEqual(unit.status, 'REJECTED');
      assert.notStrictEqual(unit.status, 'REVOKED');
      assert.notStrictEqual(unit.status, 'SUSPENDED');
    }
  });
});
