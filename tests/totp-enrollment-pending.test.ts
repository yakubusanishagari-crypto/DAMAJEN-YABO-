import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import {
  computeTotpCodeForStep,
  confirmTotpSetupForUser,
  hydrateTotpStateFromPayload,
} from '../server/totp.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const INITIAL_PASS = 'PendingTotpInit#2026';
const CHIEF_PASS = 'PendingTotpChief#2026!';
const CHIEF_EMAIL = 'yakubusanishagari@gmail.com';
const TOTP_KEY_PRIMARY = crypto.randomBytes(32).toString('hex');
const ENCRYPTION_KEY_LEGACY = crypto.randomBytes(32).toString('hex');
const TOTP_KEY_OTHER = crypto.randomBytes(32).toString('hex');
const SESSION_SECRET = crypto.randomBytes(32).toString('hex');

describe('Pending TOTP Enrollment, Cross-Instance Persistence & Safe Cleanup Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let tmpDir = '';
  let chiefToken = '';
  let chiefId = '';

  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;
  const mockTables = new Map<string, Array<Record<string, unknown>>>();

  function jsonRes(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function installMockSupabase() {
    mockTables.set('portal_settings', []);
    mockTables.set('admin_users', []);
    mockTables.set('auth_audit_logs', []);
    mockTables.set('blocked_ips', []);

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }
      const url = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();
      if (!url.pathname.startsWith('/rest/v1/')) {
        return jsonRes({ message: `Unhandled mock path ${url.pathname}` }, 500);
      }
      const table = url.pathname.slice('/rest/v1/'.length);
      const rows = mockTables.get(table) ?? [];
      if (!mockTables.has(table)) {
        return method === 'GET' ? jsonRes([], 200) : jsonRes([], 201);
      }

      if (method === 'GET') {
        const filtered = rows.filter((row) => {
          for (const [k, v] of url.searchParams.entries()) {
            if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
            if (v.startsWith('eq.')) {
              const expected = decodeURIComponent(v.slice(3));
              if (String(row[k] ?? '') !== expected) return false;
            }
          }
          return true;
        });
        return jsonRes(filtered, 200);
      }

      if (method === 'POST') {
        const bodyText = typeof init?.body === 'string' ? init.body : '';
        const payload = bodyText ? JSON.parse(bodyText) : {};
        const incoming = Array.isArray(payload) ? payload : [payload];
        const onConflict = url.searchParams.get('on_conflict');
        for (const rec of incoming) {
          if (onConflict) {
            const idx = rows.findIndex((r) => String(r[onConflict]) === String(rec[onConflict]));
            if (idx >= 0) {
              rows[idx] = { ...rows[idx], ...rec };
              continue;
            }
          }
          rows.push(rec);
        }
        mockTables.set(table, rows);
        return jsonRes(incoming, 201);
      }

      if (method === 'PATCH') {
        const bodyText = typeof init?.body === 'string' ? init.body : '';
        const patch = bodyText ? JSON.parse(bodyText) : {};
        for (let i = 0; i < rows.length; i++) {
          let match = true;
          for (const [k, v] of url.searchParams.entries()) {
            if (v.startsWith('eq.') && String(rows[i][k] ?? '') !== decodeURIComponent(v.slice(3))) {
              match = false;
            }
          }
          if (match) rows[i] = { ...rows[i], ...patch };
        }
        return jsonRes([], 200);
      }

      return jsonRes([], 200);
    }) as typeof fetch;
  }

  function getStoredTotpPayload(): Record<string, any> {
    const row = (mockTables.get('portal_settings') || []).find((r) => r.key === 'admin_totp_state');
    return (row?.payload || {}) as Record<string, any>;
  }

  async function loginChief(password: string, rotateTo?: string): Promise<any> {
    const res = await origFetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: CHIEF_EMAIL, password, rememberMe: false }),
    });
    const data = (await res.json()) as any;
    assert.equal(res.status, 200, JSON.stringify(data));
    if (data.requiresPasswordChange && rotateTo) {
      const chRes = await origFetch(`${baseUrl}/api/admin/auth/complete-first-login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.token}`,
        },
        body: JSON.stringify({ newPassword: rotateTo, confirmPassword: rotateTo }),
      });
      const chData = (await chRes.json()) as any;
      assert.equal(chRes.status, 200, JSON.stringify(chData));
      return chData;
    }
    return data;
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-totp-pending-test-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = 'mock-anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-test';
    process.env.ADMIN_EMAIL = CHIEF_EMAIL;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_PASS;
    process.env.SESSION_SECRET = SESSION_SECRET;
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_PRIMARY;
    delete process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.VERCEL;

    installMockSupabase();

    const app = createApiApp({ disableAutoBackup: true });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const login = await loginChief(INITIAL_PASS, CHIEF_PASS);
    chiefToken = login.token;
    chiefId = login.user.id;
  });

  after(async () => {
    globalThis.fetch = origFetch;
    process.env = { ...origEnv };
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('1. encrypts pending secret with round-trip verification, generates QR code PNG data URL, persists to Supabase, and confirms from a cold serverless instance', async () => {
    const setupRes = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setupRes.status, 200);
    const setup = (await setupRes.json()) as {
      manualKey: string;
      otpauthUri: string;
      qrCodeDataUrl: string;
      keySource: string;
      keyFingerprint: string;
    };
    assert.ok(setup.manualKey.length >= 16);
    assert.ok(setup.otpauthUri.startsWith('otpauth://totp/'));
    assert.ok(setup.qrCodeDataUrl.startsWith('data:image/png;base64,'));
    assert.equal(setup.keySource, 'TOTP_ENCRYPTION_KEY');
    assert.match(setup.keyFingerprint, /^[0-9a-f]{12}$/);

    // Stored record contains encrypted pending secret + non-secret key fingerprint, NEVER plaintext
    const stored = getStoredTotpPayload()[chiefId];
    assert.ok(stored);
    assert.equal(stored.enabled, false);
    assert.ok(typeof stored.pendingEncryptedSecret === 'string' && stored.pendingEncryptedSecret.startsWith('gcm:v2:'));
    assert.equal(stored.pendingEncryptedSecret.includes(setup.manualKey), false);
    assert.equal(stored.pendingKeySource, 'TOTP_ENCRYPTION_KEY');
    assert.equal(stored.pendingKeyFingerprint, setup.keyFingerprint);

    // Simulate a completely different cold Vercel serverless instance (empty in-memory cache)
    hydrateTotpStateFromPayload({});

    // Status on cold instance reads pending state authoritatively from Supabase
    const statusRes = await origFetch(`${baseUrl}/api/admin/security/totp`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as any;
    assert.equal(status.pendingSetup, true);
    assert.equal(status.diagnostics.pendingReadable, true);
    assert.equal(status.diagnostics.pendingKeyMatchesPrimary, true);

    // Wrong 6-digit code MUST reject and keep pending enrollment intact
    const badConfirm = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: '000001' }),
    });
    assert.equal(badConfirm.status, 400);
    const badBody = (await badConfirm.json()) as { code: string };
    assert.equal(badBody.code, 'INVALID_TOTP_CODE');
    assert.ok(getStoredTotpPayload()[chiefId]?.pendingEncryptedSecret);

    // Valid 6-digit code activates 2FA cleanly and clears pending fields
    const validCode = computeTotpCodeForStep(setup.manualKey, Math.floor(Date.now() / 1000 / 30));
    const okConfirm = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: validCode }),
    });
    assert.equal(okConfirm.status, 200);
    const okBody = (await okConfirm.json()) as { enabled: boolean; keyFingerprint: string };
    assert.equal(okBody.enabled, true);
    assert.equal(okBody.keyFingerprint, setup.keyFingerprint);

    const active = getStoredTotpPayload()[chiefId];
    assert.equal(active.enabled, true);
    assert.ok(active.encryptedSecret?.startsWith('gcm:v2:'));
    assert.equal(active.pendingEncryptedSecret, null);
    assert.equal(active.keyFingerprint, setup.keyFingerprint);

    // Verify login now enforces Google Authenticator code
    hydrateTotpStateFromPayload({});
    const loginChallenge = await loginChief(CHIEF_PASS);
    assert.equal(loginChallenge.requiresTotp, true);
    assert.ok(loginChallenge.totpChallengeToken);
    const nextCode = computeTotpCodeForStep(setup.manualKey, Math.floor(Date.now() / 1000 / 30) + 1);
    const verifyRes = await origFetch(`${baseUrl}/api/admin/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totpChallengeToken: loginChallenge.totpChallengeToken, code: nextCode }),
    });
    assert.equal(verifyRes.status, 200);
    const session = (await verifyRes.json()) as { token: string };
    assert.ok(session.token);
    chiefToken = session.token;
  });

  test('2. decrypts pending secret created with ENCRYPTION_KEY after TOTP_ENCRYPTION_KEY is added and upgrades it to primary key on activation', async () => {
    // Encrypt a pending secret under ENCRYPTION_KEY only
    delete process.env.TOTP_ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = ENCRYPTION_KEY_LEGACY;

    const setupRes = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setupRes.status, 200);
    const setup = (await setupRes.json()) as { manualKey: string; keySource: string; keyFingerprint: string };
    assert.equal(setup.keySource, 'ENCRYPTION_KEY');

    // Now add dedicated TOTP_ENCRYPTION_KEY (keeping ENCRYPTION_KEY present)
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_PRIMARY;
    hydrateTotpStateFromPayload({});

    const statusRes = await origFetch(`${baseUrl}/api/admin/security/totp`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as any;
    assert.equal(status.diagnostics.pendingReadable, true);

    const validCode = computeTotpCodeForStep(setup.manualKey, Math.floor(Date.now() / 1000 / 30));
    const confirmRes = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: validCode }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmJson = (await confirmRes.json()) as { enabled: boolean; keySource: string; keyFingerprint: string };
    assert.equal(confirmJson.enabled, true);
    assert.equal(confirmJson.keySource, 'TOTP_ENCRYPTION_KEY');
    assert.notEqual(confirmJson.keyFingerprint, setup.keyFingerprint);

    delete process.env.ENCRYPTION_KEY;
  });

  test('3. corrupted or wrong-key pending enrollment is safely cleared ONLY on pending fields while preserving existing active 2FA config', async () => {
    const activeBefore = { ...getStoredTotpPayload()[chiefId] };
    assert.equal(activeBefore.enabled, true);
    assert.ok(activeBefore.encryptedSecret);

    // Inject an unreadable/mismatched pendingEncryptedSecret alongside the VALID active encryptedSecret
    const settingsRow = (mockTables.get('portal_settings') || []).find((r) => r.key === 'admin_totp_state')!;
    settingsRow.payload = {
      ...getStoredTotpPayload(),
      [chiefId]: {
        ...activeBefore,
        pendingEncryptedSecret: 'gcm:v2:000000000000000000000000:11111111111111111111111111111111:deadbeef',
        pendingKeySource: 'TOTP_ENCRYPTION_KEY',
        pendingKeyFingerprint: 'aaaaaaaaaaaa',
        pendingCreatedAt: new Date().toISOString(),
      },
    };
    hydrateTotpStateFromPayload({});

    // Diagnostics report pendingReadable: false while active secretReadable remains true
    const statusRes = await origFetch(`${baseUrl}/api/admin/security/totp`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as any;
    assert.equal(status.enabled, true);
    assert.equal(status.diagnostics.secretReadable, true);
    assert.equal(status.pendingSetup, true);
    assert.equal(status.diagnostics.pendingReadable, false);
    assert.equal(status.diagnostics.pendingKeyMatchesPrimary, false);

    // Confirming clears ONLY the incomplete pending record and returns 409 PENDING_SETUP_CLEARED
    const confirmRes = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: '123456' }),
    });
    assert.equal(confirmRes.status, 409);
    const confirmJson = (await confirmRes.json()) as { code: string; pendingCleared: boolean };
    assert.equal(confirmJson.code, 'PENDING_SETUP_CLEARED');
    assert.equal(confirmJson.pendingCleared, true);

    // Active 2FA secret MUST be completely preserved untouched!
    const after = getStoredTotpPayload()[chiefId];
    assert.equal(after.enabled, true);
    assert.equal(after.encryptedSecret, activeBefore.encryptedSecret);
    assert.equal(after.pendingEncryptedSecret, null);
    assert.equal(after.pendingKeyFingerprint, null);

    // Audit log records the safe pending cleanup
    const auditLogs = mockTables.get('auth_audit_logs') || [];
    assert.ok(auditLogs.some((l) => l.action === 'TOTP Pending Setup Cleared'));
  });

  test('4. missing encryption key during confirm does NOT delete a valid pending enrollment record', async () => {
    const setupRes = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setupRes.status, 200);
    const setup = (await setupRes.json()) as { manualKey: string };
    const savedPending = getStoredTotpPayload()[chiefId]?.pendingEncryptedSecret;
    assert.ok(savedPending);

    // 4a. INVALID_KEY via HTTP (keeping SESSION_SECRET valid for auth) returns 503 and preserves pending secret
    process.env.TOTP_ENCRYPTION_KEY = 'too-short';
    const invalidKeyRes = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: '123456' }),
    });
    assert.equal(invalidKeyRes.status, 503);
    const invalidBody = (await invalidKeyRes.json()) as { code: string };
    assert.equal(invalidBody.code, 'INVALID_KEY');
    assert.equal(getStoredTotpPayload()[chiefId]?.pendingEncryptedSecret, savedPending);

    // 4b. MISSING_KEY (all encryption env vars unset) preserves pending secret
    delete process.env.TOTP_ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.SESSION_SECRET;
    delete process.env.JWT_SECRET;
    const missingDirect = await confirmTotpSetupForUser(chiefId, '123456');
    assert.equal(missingDirect.ok, false);
    assert.equal(missingDirect.code, 'MISSING_KEY');
    assert.equal(getStoredTotpPayload()[chiefId]?.pendingEncryptedSecret, savedPending);

    // Restore key and confirm enrollment succeeds immediately
    process.env.SESSION_SECRET = SESSION_SECRET;
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_PRIMARY;
    const validCode = computeTotpCodeForStep(setup.manualKey, Math.floor(Date.now() / 1000 / 30));
    const okRes = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: validCode }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(((await okRes.json()) as any).enabled, true);

    // Also confirm cancel-pending safely clears only pending fields while preserving active 2FA
    const setup2 = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setup2.status, 200);
    assert.ok(getStoredTotpPayload()[chiefId]?.pendingEncryptedSecret);

    const cancelRes = await origFetch(`${baseUrl}/api/admin/security/totp/cancel-pending`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(cancelRes.status, 200);
    const afterCancel = getStoredTotpPayload()[chiefId];
    assert.equal(afterCancel.enabled, true);
    assert.equal(afterCancel.pendingEncryptedSecret, null);
  });

  test('5. empty authoritative Supabase response does not serve stale cached pending key from another instance', async () => {
    // Seed an in-memory stale pending key that does NOT exist in Supabase
    hydrateTotpStateFromPayload({
      [chiefId]: {
        enabled: false,
        pendingEncryptedSecret: 'gcm:v2:stale:from:other:instance',
        updatedAt: new Date().toISOString(),
      },
    });
    mockTables.set('portal_settings', []);

    const statusRes = await origFetch(`${baseUrl}/api/admin/security/totp`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(statusRes.status, 200);
    const status = (await statusRes.json()) as any;
    assert.equal(status.pendingSetup, false);
    assert.equal(status.enabled, false);
  });

  test('6. unrelated key clears only mismatched pending record and allows fresh QR code enrollment to succeed', async () => {
    const setupRes = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setupRes.status, 200);
    const setup = (await setupRes.json()) as { manualKey: string };

    // Simulate switching to an unrelated TOTP_ENCRYPTION_KEY while keeping SESSION_SECRET unrelated to the pending key
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_OTHER;
    hydrateTotpStateFromPayload({});

    const confirmRes = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: computeTotpCodeForStep(setup.manualKey, Math.floor(Date.now() / 1000 / 30)) }),
    });
    assert.equal(confirmRes.status, 409);
    const confirmJson = (await confirmRes.json()) as { code: string; pendingCleared: boolean };
    assert.equal(confirmJson.code, 'PENDING_SETUP_CLEARED');
    assert.equal(confirmJson.pendingCleared, true);

    // Restore key and start fresh enrollment → succeeds end-to-end
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_PRIMARY;
    const freshRes = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(freshRes.status, 200);
    const fresh = (await freshRes.json()) as { manualKey: string; qrCodeDataUrl: string };
    assert.ok(fresh.qrCodeDataUrl.startsWith('data:image/png;base64,'));
    const activateRes = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: computeTotpCodeForStep(fresh.manualKey, Math.floor(Date.now() / 1000 / 30)) }),
    });
    assert.equal(activateRes.status, 200);
    assert.equal(((await activateRes.json()) as any).enabled, true);
  });
});
