import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';
import { storageBackend } from '../server/storageBackend.ts';
import {
  inspectSupabaseServiceRoleConfig,
  isSupabaseAdminConfigured,
  supabaseDeleteEq,
  supabaseRestRequest,
} from '../server/supabaseClient.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const MOCK_PROJECT_REF = 'nfnoeejwdtcrmynxffud';
const INITIAL_ADMIN_PASS = 'TestChiefAdmin#2026!';
const ROTATED_CHIEF_PASS = 'RotatedChiefPass#2026!';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.mock_sig_do_not_expose`;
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

const AUTHENTICATED_ROLE_JWT = makeUnsignedJwt({
  iss: 'supabase',
  ref: MOCK_PROJECT_REF,
  role: 'authenticated',
  sub: '00000000-0000-0000-0000-000000000001',
  iat: 1700000000,
  exp: 2000000000,
});

const WRONG_PROJECT_SERVICE_JWT = makeUnsignedJwt({
  iss: 'supabase',
  ref: 'wrongprojectref1234',
  role: 'service_role',
  iat: 1700000000,
  exp: 2000000000,
});

const SB_SECRET_KEY = 'sb_secret_test_key_never_expose_in_logs';
const SB_PUBLISHABLE_KEY = 'sb_publishable_test_key';

function rowMatchesUrlFilters(row: Record<string, unknown>, searchParams: URLSearchParams): boolean {
  for (const [col, rawFilter] of searchParams.entries()) {
    if (col === 'select' || col === 'limit' || col === 'offset' || col === 'order' || col === 'on_conflict') {
      continue;
    }
    const cell = String(row[col] ?? '');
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

describe('agent_card_verifications DELETE role enforcement & safe diagnostics', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';
  let chiefToken = '';

  const mockTables = new Map<string, Array<Record<string, unknown>>>();
  const capturedRequests: Array<{
    method: string;
    pathname: string;
    apikey: string | null;
    authorization: string | null;
    prefer: string | null;
    effectiveRole: string;
  }> = [];
  let enableAtomicRpc = false;

  function resolveMockDbRole(headers: Headers): string {
    const apikey = headers.get('apikey') || '';
    const auth = headers.get('authorization') || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

    // Simulate real Supabase gateway behavior: sending Bearer sb_secret_... as JWT fails JWT validation
    if (bearer.startsWith('sb_secret_')) {
      return 'INVALID_BEARER_NON_JWT';
    }
    if (!bearer && apikey === SB_SECRET_KEY) {
      return 'service_role';
    }
    const token = bearer || apikey;
    if (token === VALID_SERVICE_ROLE_JWT) return 'service_role';
    if (token === ANON_ROLE_JWT) return 'anon';
    if (token === AUTHENTICATED_ROLE_JWT) return 'authenticated';
    return 'anon';
  }

  async function loginAdmin(email: string, password: string, rotateTo?: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe: false }),
    });
    assert.strictEqual(res.status, 200);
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

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-acv-delete-'));
    mockTables.set('agent_card_verifications', []);
    mockTables.set('agent_id_cards', []);
    mockTables.set('polling_unit_agents', []);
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
    mockTables.set('wards', [{ id: 'ward-yabo-1', lga_id: 'lga-yabo', lga_name: 'Yabo', name: 'Yabo Central Ward', code: '01/05/01' }]);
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
    ]);

    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.VITE_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.VITE_SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }
      const parsed = new URL(urlStr);
      const pathname = parsed.pathname;
      const method = (init?.method || 'GET').toUpperCase();
      const reqHeaders = new Headers(init?.headers);
      const effectiveRole = resolveMockDbRole(reqHeaders);

      capturedRequests.push({
        method,
        pathname,
        apikey: reqHeaders.get('apikey'),
        authorization: reqHeaders.get('authorization'),
        prefer: reqHeaders.get('prefer'),
        effectiveRole,
      });

      if (effectiveRole === 'INVALID_BEARER_NON_JWT') {
        return new Response(JSON.stringify({ code: 'PGRST301', message: 'Expected 3 parts in JWT; got 1' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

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
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (pathname.startsWith('/auth/v1/')) {
        return new Response(JSON.stringify({ users: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (pathname === '/rest/v1/rpc/get_effective_request_role') {
        if (effectiveRole !== 'service_role') {
          return new Response(
            JSON.stringify({ code: '42501', message: 'permission denied for function get_effective_request_role' }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            currentUser: effectiveRole,
            sessionUser: 'authenticator',
            jwtRole: effectiveRole,
            isServiceRole: true,
            roleBypassRls: true,
            agentCardVerifications: {
              rlsEnabled: true,
              rlsForced: false,
              canSelect: true,
              canDelete: true,
              serviceRoleCanSelect: true,
              serviceRoleCanDelete: true,
              anonCanDelete: false,
              authenticatedCanDelete: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (pathname === '/rest/v1/rpc/delete_agent_cascade_atomic') {
        if (!enableAtomicRpc) {
          return new Response(
            JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.delete_agent_cascade_atomic' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (effectiveRole !== 'service_role') {
          return new Response(
            JSON.stringify({ code: '42501', message: 'permission denied for function delete_agent_cascade_atomic' }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const params = JSON.parse(String(init?.body || '{}')) as {
          p_agent_id: string;
          p_card_tokens?: string[];
        };
        const tokens = new Set(params.p_card_tokens || []);
        mockTables.set(
          'agent_card_verifications',
          (mockTables.get('agent_card_verifications') || []).filter((r) => !tokens.has(String(r.token)))
        );
        mockTables.set(
          'agent_id_cards',
          (mockTables.get('agent_id_cards') || []).filter((r) => r.agent_id !== params.p_agent_id)
        );
        mockTables.set(
          'polling_unit_agents',
          (mockTables.get('polling_unit_agents') || []).filter((r) => r.id !== params.p_agent_id)
        );
        return new Response(JSON.stringify({ verified: true, deletedCounts: { cardVerifications: 1 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.replace('/rest/v1/', '').split('/')[0];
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
          const pkCol = table === 'agent_card_verifications' ? 'token' : table === 'portal_settings' ? 'key' : 'id';
          for (const item of incoming) {
            const idx = item[pkCol] ? rows.findIndex((r) => r[pkCol] === item[pkCol]) : -1;
            if (idx >= 0) rows[idx] = { ...rows[idx], ...item };
            else rows.push({ ...item });
          }
          mockTables.set(table, rows);
          return new Response(JSON.stringify(incoming), { status: 201, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'DELETE') {
          // Enforce migration 0013/0014 semantics: anon/authenticated NEVER hold DELETE; only service_role does
          if (effectiveRole !== 'service_role') {
            return new Response(
              JSON.stringify({
                code: '42501',
                message: `permission denied for table ${table}`,
              }),
              { status: 403, headers: { 'Content-Type': 'application/json' } }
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
      if (!(key in origEnv)) delete process.env[key];
    }
    Object.assign(process.env, origEnv);
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('detects misconfigured SUPABASE_SERVICE_ROLE_KEY roles (anon, authenticated, sb_publishable, mismatched ref) without exposing secrets', async () => {
    try {
      process.env.SUPABASE_SERVICE_ROLE_KEY = ANON_ROLE_JWT;
      let diag = inspectSupabaseServiceRoleConfig();
      assert.strictEqual(diag.isServiceRoleValid, false);
      assert.strictEqual(diag.effectiveKeyRole, 'anon');
      assert.strictEqual(isSupabaseAdminConfigured(), false);
      assert.match(diag.issueReason || '', /matches SUPABASE_ANON_KEY|anon/i);

      process.env.SUPABASE_SERVICE_ROLE_KEY = AUTHENTICATED_ROLE_JWT;
      diag = inspectSupabaseServiceRoleConfig();
      assert.strictEqual(diag.isServiceRoleValid, false);
      assert.strictEqual(diag.effectiveKeyRole, 'authenticated');
      assert.match(diag.issueReason || '', /authenticated/);

      process.env.SUPABASE_SERVICE_ROLE_KEY = SB_PUBLISHABLE_KEY;
      diag = inspectSupabaseServiceRoleConfig();
      assert.strictEqual(diag.isServiceRoleValid, false);
      assert.strictEqual(diag.keyFormat, 'sb_publishable');

      process.env.SUPABASE_SERVICE_ROLE_KEY = WRONG_PROJECT_SERVICE_JWT;
      diag = inspectSupabaseServiceRoleConfig();
      assert.strictEqual(diag.isServiceRoleValid, false);
      assert.strictEqual(diag.projectRefMatches, false);
      assert.match(diag.issueReason || '', /wrongprojectref1234/);

      await assert.rejects(
        () => supabaseDeleteEq('agent_card_verifications', 'token', 'tok-never'),
        (err: any) => err?.code === 'SUPABASE_ROLE_MISCONFIGURED' && !String(err?.message).includes(WRONG_PROJECT_SERVICE_JWT)
      );
    } finally {
      process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    }
  });

  test('service_role DELETE cannot be downgraded by accessToken and works with sb_secret_ keys without Bearer header', async () => {
    mockTables.set('agent_card_verifications', [
      { token: 'tok-test-sb-secret', card_number: 'DAN-TEST-001', agent_display_name: 'Synthetic Test' },
      { token: 'tok-keep-real-agent', card_number: 'DAN-KEEP-999', agent_display_name: 'Preserved Real Agent' },
    ]);

    try {
      // 1. Passing accessToken alongside useServiceRole: true must NOT downgrade Bearer to user token
      capturedRequests.length = 0;
      const resJwt = await supabaseRestRequest('/rest/v1/agent_card_verifications?token=eq.tok-nonexistent', {
        method: 'DELETE',
        useServiceRole: true,
        accessToken: AUTHENTICATED_ROLE_JWT,
      });
      assert.strictEqual(resJwt.status, 204);
      assert.strictEqual(capturedRequests.at(-1)?.effectiveRole, 'service_role');
      assert.strictEqual(capturedRequests.at(-1)?.authorization, `Bearer ${VALID_SERVICE_ROLE_JWT}`);

      // 2. sb_secret_ key must omit Authorization header (sending Bearer sb_secret_ returns 401 on Supabase)
      process.env.SUPABASE_SERVICE_ROLE_KEY = SB_SECRET_KEY;
      capturedRequests.length = 0;
      await supabaseDeleteEq('agent_card_verifications', 'token', 'tok-test-sb-secret');
      const lastCall = capturedRequests.at(-1);
      assert.strictEqual(lastCall?.apikey, SB_SECRET_KEY);
      assert.strictEqual(lastCall?.authorization, null);
      assert.strictEqual(lastCall?.effectiveRole, 'service_role');
      assert.deepStrictEqual(
        (mockTables.get('agent_card_verifications') || []).map((r) => r.token),
        ['tok-keep-real-agent']
      );
    } finally {
      process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    }
  });

  test('end-to-end Admin DELETE deletes only controlled test agent card verification row while preserving unrelated rows', async () => {
    const createAgent = (id: string, name: string, token: string, puId: string, puCode: string) => ({
      id,
      fullName: name,
      agentName: name,
      phone: '08030000000',
      email: `${id}@example.test`,
      ward: 'Yabo Central Ward',
      wardName: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: puCode,
      pollingUnitId: puId,
      electionId: 'elec-2026-yabo-shagari',
      token,
      uniqueToken: token,
      password: '',
      isUsed: true,
      status: 'VERIFIED' as const,
      idCardStatus: 'APPROVED' as const,
      idCardNumber: `DAN-${id.toUpperCase()}`,
      createdAt: new Date().toISOString(),
    });

    const keepAgent = createAgent('ag-keep-1', 'Preserved Real Agent', 'tok-real-keep', 'pu-001', '01/05/01/001');
    const testAgent = createAgent('ag-test-del', 'Controlled Test Agent', 'tok-test-del', 'pu-001', '01/05/01/001');

    electionStore.state.agents.push(keepAgent, testAgent);
    electionStore.state.agentIdCards.push(
      {
        id: 'card-keep-1',
        agentId: keepAgent.id,
        cardNumber: 'DAN-KEEP-1',
        fullName: keepAgent.fullName,
        gender: 'Male',
        phone: keepAgent.phone,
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
        qrVerificationToken: 'qr-keep-1',
        history: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'card-test-del',
        agentId: testAgent.id,
        cardNumber: 'DAN-TEST-DEL',
        fullName: testAgent.fullName,
        gender: 'Male',
        phone: testAgent.phone,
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
        qrVerificationToken: 'qr-test-del',
        history: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    );

    mockTables.set('polling_unit_agents', [
      { id: keepAgent.id, full_name: keepAgent.fullName, unique_token: keepAgent.token },
      { id: testAgent.id, full_name: testAgent.fullName, unique_token: testAgent.token },
    ]);
    mockTables.set('agent_id_cards', [
      { id: 'card-keep-1', agent_id: keepAgent.id, qr_verification_token: 'qr-keep-1' },
      { id: 'card-test-del', agent_id: testAgent.id, qr_verification_token: 'qr-test-del' },
    ]);
    mockTables.set('agent_card_verifications', [
      { token: 'qr-keep-1', card_number: 'DAN-KEEP-1', agent_display_name: keepAgent.fullName },
      { token: 'qr-test-del', card_number: 'DAN-TEST-DEL', agent_display_name: testAgent.fullName },
    ]);

    // Test both fallback REST cascade (enableAtomicRpc = false) and verify effective role = service_role
    enableAtomicRpc = false;
    capturedRequests.length = 0;
    const delRes = await fetch(`${baseUrl}/api/admin/agents/${testAgent.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(delRes.status, 200);
    const delBody = (await delRes.json()) as { success: boolean; verified: boolean };
    assert.strictEqual(delBody.success, true);
    assert.strictEqual(delBody.verified, true);

    const acvDeleteCall = capturedRequests.find(
      (r) => r.method === 'DELETE' && r.pathname.includes('/rest/v1/agent_card_verifications')
    );
    assert(acvDeleteCall, 'Expected direct DELETE request on /rest/v1/agent_card_verifications');
    assert.strictEqual(acvDeleteCall.effectiveRole, 'service_role');

    // Controlled test row deleted; unrelated real agent row preserved
    assert.deepStrictEqual(
      (mockTables.get('agent_card_verifications') || []).map((r) => r.token),
      ['qr-keep-1']
    );

    // Now test atomic RPC path (migration 0014 enabled)
    enableAtomicRpc = true;
    const testAgent2 = createAgent('ag-test-del-2', 'Controlled Test Agent 2', 'tok-test-del-2', 'pu-001', '01/05/01/001');
    electionStore.state.agents.push(testAgent2);
    mockTables.get('polling_unit_agents')?.push({
      id: testAgent2.id,
      full_name: testAgent2.fullName,
      unique_token: testAgent2.token,
    });
    mockTables.get('agent_card_verifications')?.push({
      token: 'qr-test-del-2',
      card_number: 'DAN-TEST-DEL-2',
      agent_display_name: testAgent2.fullName,
    });
    mockTables.get('agent_id_cards')?.push({
      id: 'card-test-del-2',
      agent_id: testAgent2.id,
      qr_verification_token: 'qr-test-del-2',
    });

    capturedRequests.length = 0;
    const delRes2 = await fetch(`${baseUrl}/api/admin/agents/${testAgent2.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(delRes2.status, 200);
    const rpcDeleteCall = capturedRequests.find(
      (r) => r.method === 'POST' && r.pathname === '/rest/v1/rpc/delete_agent_cascade_atomic'
    );
    assert(rpcDeleteCall, 'Expected atomic cascade RPC call');
    assert.strictEqual(rpcDeleteCall.effectiveRole, 'service_role');
    assert.deepStrictEqual(
      (mockTables.get('agent_card_verifications') || []).map((r) => r.token),
      ['qr-keep-1']
    );
  });

  test('GET /api/admin/diagnostics reports effective DB role & key metadata without exposing secrets', async () => {
    const res = await fetch(`${baseUrl}/api/admin/diagnostics`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(res.status, 200);
    const text = await res.text();
    assert(!text.includes(VALID_SERVICE_ROLE_JWT), 'Diagnostics response must never expose service_role JWT');
    assert(!text.includes('mock_sig_do_not_expose'), 'Diagnostics response must never expose JWT signature');

    const body = JSON.parse(text) as {
      authContext: {
        keyConfig: {
          keyFormat: string;
          effectiveKeyRole: string;
          projectRefMatches: boolean;
          isServiceRoleValid: boolean;
        };
        effectiveDbRoleProbe: {
          effectiveDbRole: string;
          isServiceRole: boolean;
          roleBypassRls: boolean;
          agentCardVerifications: {
            serviceRoleCanDelete: boolean;
            anonCanDelete: boolean;
            authenticatedCanDelete: boolean;
          };
        };
      };
    };

    assert.strictEqual(body.authContext.keyConfig.keyFormat, 'jwt');
    assert.strictEqual(body.authContext.keyConfig.effectiveKeyRole, 'service_role');
    assert.strictEqual(body.authContext.keyConfig.projectRefMatches, true);
    assert.strictEqual(body.authContext.keyConfig.isServiceRoleValid, true);
    assert.strictEqual(body.authContext.effectiveDbRoleProbe.effectiveDbRole, 'service_role');
    assert.strictEqual(body.authContext.effectiveDbRoleProbe.isServiceRole, true);
    assert.strictEqual(body.authContext.effectiveDbRoleProbe.roleBypassRls, true);
    assert.strictEqual(body.authContext.effectiveDbRoleProbe.agentCardVerifications.serviceRoleCanDelete, true);
    assert.strictEqual(body.authContext.effectiveDbRoleProbe.agentCardVerifications.anonCanDelete, false);
    assert.strictEqual(body.authContext.effectiveDbRoleProbe.agentCardVerifications.authenticatedCanDelete, false);
  });
});
