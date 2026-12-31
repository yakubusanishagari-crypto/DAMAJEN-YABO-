import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';
import {
  resetNotificationStateForTesting,
  setEmailTransportForTesting,
  type EmailTransportPayload,
} from '../server/notifications.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';

const MOCK_SUPABASE_ORIGIN = 'https://pwresetproj.supabase.co';
const MOCK_PROJECT_REF = 'pwresetproj';
const INITIAL_ADMIN_PASS = 'InitChiefReset#2026!';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.mock_sig_pwreset`;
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
    if (rawFilter.startsWith('eq.') && cell !== rawFilter.slice(3)) return false;
  }
  return true;
}

describe('Agent Forgot Password & Email Reset Link Integration Suite', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';

  const mockTables = new Map<string, Array<Record<string, unknown>>>();
  const mockAuthUsers = new Map<
    string,
    { id: string; email: string; password: string; user_metadata: Record<string, unknown> }
  >();
  const recoverCalls: Array<{ email: string; redirectTo: string | null }> = [];
  const sentEmails: EmailTransportPayload[] = [];

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-agent-pw-reset-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;
    process.env.SESSION_SECRET = 'test-session-secret-agent-pw-reset-0123456789';
    process.env.TOTP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.RESEND_API_KEY;
    delete process.env.APP_URL;

    const now = '2026-12-30T08:00:00.000Z';
    mockTables.set('lgas', [
      { id: 'lga-yabo', name: 'Yabo', state: 'Sokoto', code: '01/05', created_at: now, updated_at: now },
    ]);
    mockTables.set('wards', [
      { id: 'ward-yabo-toranka', lga_id: 'lga-yabo', lga_name: 'Yabo', name: 'Toranka', code: '01/05/04', created_at: now, updated_at: now },
    ]);
    mockTables.set('polling_units', [
      {
        id: 'pu-reset-1',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-toranka',
        lga_name: 'Yabo',
        ward_name: 'Toranka',
        name: 'Toranka Model School',
        code: '33-23-04-001',
        registered_voters: 500,
        latitude: null,
        longitude: null,
        coordinate_verified: false,
        coordinate_verified_at: null,
        coordinate_source: null,
        created_at: now,
        updated_at: now,
      },
    ]);
    mockTables.set('polling_unit_agents', []);
    mockTables.set('agent_assignments', []);
    mockTables.set('agent_id_cards', []);
    mockTables.set('election_reports', []);
    mockTables.set('election_incidents', []);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }
      const parsed = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();

      if (parsed.pathname === '/auth/v1/admin/users' && method === 'GET') {
        const filter = (parsed.searchParams.get('filter') || '').trim().toLowerCase();
        const users = Array.from(mockAuthUsers.values())
          .filter((u) => !filter || u.email.toLowerCase().includes(filter))
          .map((u) => ({ id: u.id, email: u.email, user_metadata: u.user_metadata }));
        return new Response(JSON.stringify({ users }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (parsed.pathname === '/auth/v1/admin/users' && method === 'POST') {
        const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        const email = String(payload.email || '').trim().toLowerCase();
        const id = `auth_pwr_${mockAuthUsers.size + 1}`;
        mockAuthUsers.set(email, {
          id,
          email,
          password: String(payload.password || ''),
          user_metadata: (payload.user_metadata as Record<string, unknown>) || {},
        });
        return new Response(JSON.stringify({ id, email, user_metadata: payload.user_metadata || {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (parsed.pathname.startsWith('/auth/v1/admin/users/') && method === 'PUT') {
        const targetId = decodeURIComponent(parsed.pathname.slice('/auth/v1/admin/users/'.length));
        const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        const found = Array.from(mockAuthUsers.values()).find((u) => u.id === targetId);
        if (!found) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        if (typeof payload.password === 'string') found.password = payload.password;
        return new Response(JSON.stringify({ id: found.id, email: found.email }), { status: 200 });
      }
      if (parsed.pathname === '/auth/v1/token' && method === 'POST') {
        const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        const email = String(payload.email || '').trim().toLowerCase();
        const found = mockAuthUsers.get(email);
        if (!found || found.password !== payload.password) {
          return new Response(JSON.stringify({ error: 'Invalid credentials' }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            access_token: `supa_jwt_${found.id}`,
            refresh_token: `supa_ref_${found.id}`,
            expires_in: 3600,
            user: { id: found.id, email: found.email, user_metadata: found.user_metadata },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (parsed.pathname === '/auth/v1/recover' && method === 'POST') {
        const payload = init?.body ? (JSON.parse(String(init.body)) as { email?: string }) : {};
        recoverCalls.push({
          email: String(payload.email || '').toLowerCase(),
          redirectTo: parsed.searchParams.get('redirect_to'),
        });
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (parsed.pathname === '/auth/v1/user' && method === 'GET') {
        const headersObj = new Headers(init?.headers);
        const authHdr = headersObj.get('Authorization') || headersObj.get('authorization') || '';
        const tok = authHdr.replace(/^Bearer\s+/i, '').trim();
        const match = Array.from(mockAuthUsers.values()).find((u) => tok === `supa_recovery_${u.id}`);
        if (!match) return new Response(JSON.stringify({ error: 'Invalid token' }), { status: 401 });
        return new Response(JSON.stringify({ id: match.id, email: match.email }), { status: 200 });
      }
      if (parsed.pathname === '/auth/v1/user' && method === 'PUT') {
        const headersObj = new Headers(init?.headers);
        const authHdr = headersObj.get('Authorization') || headersObj.get('authorization') || '';
        const tok = authHdr.replace(/^Bearer\s+/i, '').trim();
        const payload = init?.body ? (JSON.parse(String(init.body)) as { password?: string }) : {};
        const match = Array.from(mockAuthUsers.values()).find((u) => tok === `supa_recovery_${u.id}`);
        if (!match || !payload.password) return new Response(JSON.stringify({ error: 'Invalid token' }), { status: 401 });
        match.password = payload.password;
        return new Response(JSON.stringify({ id: match.id, email: match.email }), { status: 200 });
      }

      if (parsed.pathname.startsWith('/rest/v1/rpc/')) {
        return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      const table = parsed.pathname.replace(/^\/rest\/v1\//, '');
      const rows = mockTables.get(table) || [];
      if (method === 'GET') {
        const matched = rows.filter((r) => rowMatchesUrlFilters(r, parsed.searchParams));
        return new Response(JSON.stringify(matched), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Content-Range': `0-${Math.max(0, matched.length - 1)}/${matched.length}` },
        });
      }
      if (method === 'PATCH') {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        const updated: Array<Record<string, unknown>> = [];
        for (const row of rows) {
          if (rowMatchesUrlFilters(row, parsed.searchParams)) {
            Object.assign(row, body);
            updated.push({ ...row });
          }
        }
        return new Response(JSON.stringify(updated), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'POST') {
        const raw = init?.body ? JSON.parse(String(init.body)) : [];
        const items = Array.isArray(raw) ? raw : [raw];
        if (!mockTables.has(table)) mockTables.set(table, []);
        const target = mockTables.get(table)!;
        for (const item of items) {
          const idx = target.findIndex((r) => String(r.id) === String(item.id));
          if (idx >= 0) target[idx] = { ...target[idx], ...item };
          else target.push({ ...item });
        }
        return new Response(JSON.stringify(items), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof globalThis.fetch;

    resetNotificationStateForTesting();
    setEmailTransportForTesting(async (payload) => {
      sentEmails.push(payload);
      return { ok: true, provider: 'test-transport', httpStatus: 250 };
    });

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
  });

  after(async () => {
    setEmailTransportForTesting(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = origFetch;
    for (const k of Object.keys(process.env)) {
      if (!(k in origEnv)) delete process.env[k];
    }
    Object.assign(process.env, origEnv);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('sends signed single-use reset link to registered email, enforces replay protection, and updates password', async () => {
    const initialPassword = 'OldAgentPassword#2026';
    const nextPassword = 'NewAgentPassword#2026';

    const regRes = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Musa Reset Tester',
        username: 'musa.reset',
        email: 'musa.reset@example.com',
        gender: 'Male',
        phone: '+2348069998877',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-toranka',
        ward: 'Toranka',
        pollingUnitId: 'pu-reset-1',
        pollingUnitName: 'Toranka Model School',
        pollingUnitCode: '33-23-04-001',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        password: initialPassword,
        confirmPassword: initialPassword,
        residentialAddress: 'Toranka Ward, Yabo',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as { agentToken: string; agent: { id: string } };
    const preResetSessionToken = regJson.agentToken;
    sentEmails.length = 0;

    // Unknown identifier returns uniform 200 without sending any email
    const unknownRes = await fetch(`${baseUrl}/api/agents/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'no.such.agent@example.com' }),
    });
    assert.equal(unknownRes.status, 200);
    assert.equal(sentEmails.length, 0);

    // Valid forgot-password by username with hostile forwarded host -> host header rejected safely
    const forgotRes = await fetch(`${baseUrl}/api/agents/forgot-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Host': 'evil.attacker/phish@example.com',
      },
      body: JSON.stringify({ identifier: 'musa.reset' }),
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(sentEmails.length, 1);

    const dispatched = sentEmails[0];
    assert.deepEqual(dispatched.to, ['musa.reset@example.com']);
    assert.ok(!dispatched.html.includes('evil.attacker'));

    const tokenMatch = dispatched.text.match(/\/agentportal\?reset_token=([^\s]+)/);
    assert.ok(tokenMatch && tokenMatch[1], 'Email must include /agentportal?reset_token=... CTA URL');
    const resetToken = decodeURIComponent(tokenMatch[1]);
    assert.ok(resetToken.startsWith('s1.'));

    // Reset token MUST NEVER grant session auth on protected agent endpoints
    const misuseSession = await fetch(`${baseUrl}/api/agents/session`, {
      headers: { Authorization: `Bearer ${resetToken}` },
    });
    assert.equal(misuseSession.status, 401);

    // Confirm password reset using the emailed token
    const confirmRes = await fetch(`${baseUrl}/api/agents/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resetToken,
        newPassword: nextPassword,
        confirmPassword: nextPassword,
      }),
    });
    assert.equal(confirmRes.status, 200);

    // Previous active agent session must be revoked after password reset
    const oldSessionCheck = await fetch(`${baseUrl}/api/agents/session`, {
      headers: { 'X-Agent-Session': preResetSessionToken },
    });
    assert.equal(oldSessionCheck.status, 401);

    // Replaying the same reset link MUST fail (strict single-use enforcement)
    const replayRes = await fetch(`${baseUrl}/api/agents/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resetToken,
        newPassword: 'ThirdPassword#2026',
        confirmPassword: 'ThirdPassword#2026',
      }),
    });
    assert.equal(replayRes.status, 401);

    // Old password cannot log in; new password logs in cleanly
    const oldLoginRes = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'musa.reset@example.com', password: initialPassword }),
    });
    assert.equal(oldLoginRes.status, 401);

    const newLoginRes = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'musa.reset@example.com', password: nextPassword }),
    });
    assert.equal(newLoginRes.status, 200);
  });

  test('falls back to Supabase Auth recovery email when SMTP/Resend is unconfigured and accepts Supabase recovery accessToken', async () => {
    setEmailTransportForTesting(null);
    recoverCalls.length = 0;

    const forgotFallbackRes = await fetch(`${baseUrl}/api/agents/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'musa.reset@example.com' }),
    });
    assert.equal(forgotFallbackRes.status, 200);
    assert.equal(recoverCalls.length, 1);
    assert.equal(recoverCalls[0].email, 'musa.reset@example.com');
    assert.ok(recoverCalls[0].redirectTo?.endsWith('/agentportal'));

    const authUser = mockAuthUsers.get('musa.reset@example.com');
    assert.ok(authUser);
    const supaRecoveryAccessToken = `supa_recovery_${authUser.id}`;
    const thirdPassword = 'SupaRecoveredPass#2026';

    const confirmSupaRes = await fetch(`${baseUrl}/api/agents/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken: supaRecoveryAccessToken,
        newPassword: thirdPassword,
        confirmPassword: thirdPassword,
      }),
    });
    assert.equal(confirmSupaRes.status, 200);

    const loginAfterSupa = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'musa.reset', password: thirdPassword }),
    });
    assert.equal(loginAfterSupa.status, 200);
  });
});
