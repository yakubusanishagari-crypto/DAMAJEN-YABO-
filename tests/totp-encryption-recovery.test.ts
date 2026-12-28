import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  getTotpEncryptionDiagnostics,
} from '../server/auth.ts';
import { computeTotpCodeForStep, hydrateTotpStateFromPayload } from '../server/totp.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const INITIAL_PASS = 'InitialTotpTest#2026';
const CHIEF_PASS = 'RotatedTotpChief#2026!';
const CHIEF_EMAIL = 'yakubusanishagari@gmail.com';
const TOTP_KEY_HEX = crypto.randomBytes(32).toString('hex');
const TOTP_KEY_HEX_NEW = crypto.randomBytes(32).toString('hex');
const TOTP_KEY_BASE64 = crypto.randomBytes(32).toString('base64');
const SESSION_SECRET = crypto.randomBytes(32).toString('hex');

describe('TOTP Encryption Persistence, Recovery Codes & Authorized Reset Suite', () => {
  let server: http.Server;
  let baseUrl = '';
  let tmpDir = '';
  let chiefToken = '';
  let managerToken = '';
  let enrolledSecret = '';
  let currentRecoveryCodes: string[] = [];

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

  async function loginAdmin(email: string, password: string, rotateTo?: string): Promise<any> {
    const res = await origFetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe: false }),
    });
    const data = (await res.json()) as any;
    assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(data)}`);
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
      assert.equal(chRes.status, 200);
      return chData;
    }
    return data;
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-totp-test-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = 'mock-anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-test';
    process.env.ADMIN_EMAIL = CHIEF_EMAIL;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_PASS;
    process.env.SESSION_SECRET = SESSION_SECRET;
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_HEX;
    delete process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.VERCEL;

    installMockSupabase();

    const app = createApiApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const chiefLogin = await loginAdmin(CHIEF_EMAIL, INITIAL_PASS, CHIEF_PASS);
    chiefToken = chiefLogin.token;
    currentRecoveryCodes = chiefLogin.recoveryCodes || [];

    const createMgr = await origFetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${chiefToken}`,
      },
      body: JSON.stringify({
        name: 'Content Manager Test',
        email: 'mgr-totp-test@danmajeyabo.gov.ng',
        role: 'Content Manager',
        initialPassword: 'ManagerInitPass#2026!',
      }),
    });
    assert.equal(createMgr.status, 201);
    const mgrLogin = await loginAdmin(
      'mgr-totp-test@danmajeyabo.gov.ng',
      'ManagerInitPass#2026!',
      'ManagerRotatedPass#2026!'
    );
    managerToken = mgrLogin.token;
  });

  after(async () => {
    globalThis.fetch = origFetch;
    process.env = { ...origEnv };
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('1. supports hex, base64, and UTF-8 passphrase encryption keys and rejects missing/short keys without generating random keys', () => {
    // Hex
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_HEX;
    const hexDiag = getTotpEncryptionDiagnostics();
    assert.equal(hexDiag.configured, true);
    assert.equal(hexDiag.format, 'hex');
    const hexEnc = encryptTotpSecret('JBSWY3DPEHPK3PXP');
    assert.equal(hexEnc.ok, true);
    if (hexEnc.ok) {
      assert.ok(hexEnc.ciphertext.startsWith('gcm:v2:'));
      const hexDec = decryptTotpSecret(hexEnc.ciphertext);
      assert.equal(hexDec.ok, true);
      if (hexDec.ok) assert.equal(hexDec.plaintext, 'JBSWY3DPEHPK3PXP');
    }

    // Base64
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_BASE64;
    const b64Diag = getTotpEncryptionDiagnostics();
    assert.equal(b64Diag.configured, true);
    assert.equal(b64Diag.format, 'base64');
    const b64Enc = encryptTotpSecret('KBSWY3DPEHPK3PXP');
    assert.equal(b64Enc.ok, true);
    if (b64Enc.ok) {
      const b64Dec = decryptTotpSecret(b64Enc.ciphertext);
      assert.equal(b64Dec.ok, true);
      if (b64Dec.ok) assert.equal(b64Dec.plaintext, 'KBSWY3DPEHPK3PXP');
    }

    // Strong UTF-8 passphrase
    process.env.TOTP_ENCRYPTION_KEY = 'danmaje-yabo-strong-passphrase-for-totp-2026-test!';
    const utfDiag = getTotpEncryptionDiagnostics();
    assert.equal(utfDiag.configured, true);
    assert.equal(utfDiag.format, 'utf8-sha256');

    // Short / invalid key MUST fail cleanly (no silent fallback!)
    process.env.TOTP_ENCRYPTION_KEY = 'too-short';
    const badDiag = getTotpEncryptionDiagnostics();
    assert.equal(badDiag.configured, false);
    const badEnc = encryptTotpSecret('JBSWY3DPEHPK3PXP');
    assert.equal(badEnc.ok, false);
    if (!badEnc.ok) assert.equal(badEnc.reason, 'INVALID_KEY');

    // Missing both TOTP_ENCRYPTION_KEY and SESSION_SECRET MUST fail cleanly (no random key!)
    delete process.env.TOTP_ENCRYPTION_KEY;
    delete process.env.SESSION_SECRET;
    delete process.env.JWT_SECRET;
    const missingEnc = encryptTotpSecret('JBSWY3DPEHPK3PXP');
    assert.equal(missingEnc.ok, false);
    if (!missingEnc.ok) assert.equal(missingEnc.reason, 'MISSING_KEY');

    // Restore valid stable keys
    process.env.SESSION_SECRET = SESSION_SECRET;
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_HEX;
  });

  test('2. enrolls TOTP, stores encrypted gcm:v2 secret (never plaintext), rejects invalid code, and activates with valid 6-digit code', async () => {
    const setupRes = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setupRes.status, 200);
    const setup = (await setupRes.json()) as { manualKey: string; keySource: string };
    assert.ok(setup.manualKey.length >= 16);
    assert.equal(setup.keySource, 'TOTP_ENCRYPTION_KEY');
    enrolledSecret = setup.manualKey;

    // Confirm plaintext secret is NOT stored in portal_settings
    const settingRow = (mockTables.get('portal_settings') || []).find((r) => r.key === 'admin_totp_state');
    assert.ok(settingRow, 'admin_totp_state should be persisted to portal_settings');
    const serialized = JSON.stringify(settingRow.payload);
    assert.equal(serialized.includes(enrolledSecret), false, 'Plaintext TOTP secret must never be stored');
    assert.ok(serialized.includes('gcm:v2:'), 'Secret must use gcm:v2 encryption');

    // Invalid 6-digit code rejected
    const badConfirm = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: '000001' }),
    });
    assert.equal(badConfirm.status, 400);

    // Valid current code activates 2FA
    const currentStep = Math.floor(Date.now() / 1000 / 30);
    const validCode = computeTotpCodeForStep(enrolledSecret, currentStep);
    const okConfirm = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: validCode }),
    });
    assert.equal(okConfirm.status, 200);
    const okJson = (await okConfirm.json()) as { enabled: boolean };
    assert.equal(okJson.enabled, true);
  });

  test('3. full login flow after simulated Vercel redeployment succeeds with valid TOTP and rejects invalid/replayed codes', async () => {
    // Simulate cold start / fresh serverless memory cache from Supabase payload
    hydrateTotpStateFromPayload({});

    // Password login now requires TOTP challenge
    const pwdLogin = await loginAdmin(CHIEF_EMAIL, CHIEF_PASS);
    assert.equal(pwdLogin.requiresTotp, true);
    assert.ok(pwdLogin.totpChallengeToken);

    // Invalid TOTP code rejected (401)
    const badVerify = await origFetch(`${baseUrl}/api/admin/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totpChallengeToken: pwdLogin.totpChallengeToken, code: '123456' }),
    });
    assert.equal(badVerify.status, 401);

    // Valid next step TOTP code succeeds (full login!)
    const nextStep = Math.floor(Date.now() / 1000 / 30) + 1;
    const validCode = computeTotpCodeForStep(enrolledSecret, nextStep);
    const okVerify = await origFetch(`${baseUrl}/api/admin/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totpChallengeToken: pwdLogin.totpChallengeToken, code: validCode }),
    });
    assert.equal(okVerify.status, 200);
    const sessionData = (await okVerify.json()) as { token: string; user: { email: string } };
    assert.ok(sessionData.token);
    assert.equal(sessionData.user.email, CHIEF_EMAIL);
    chiefToken = sessionData.token;

    // Replay of the exact same code in the same step MUST be rejected
    const replayVerify = await origFetch(`${baseUrl}/api/admin/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totpChallengeToken: pwdLogin.totpChallengeToken, code: validCode }),
    });
    assert.equal(replayVerify.status, 401);
  });

  test('4. supports planned key rotation via TOTP_ENCRYPTION_KEY_PREVIOUS and transparently re-encrypts', async () => {
    process.env.TOTP_ENCRYPTION_KEY_PREVIOUS = TOTP_KEY_HEX;
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_HEX_NEW;

    const statusRes = await origFetch(`${baseUrl}/api/admin/security/totp`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.diagnostics.secretReadable, true);
    assert.equal(statusJson.diagnostics.needsReencrypt, true);

    // Restore primary key for remaining tests
    process.env.TOTP_ENCRYPTION_KEY = TOTP_KEY_HEX;
    delete process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
  });

  test('5. wrong key preserves stored secret, blocks unauth/non-Chief resets, allows single-use recovery code login + invalidation + re-enrollment with fresh recovery codes', async () => {
    // Rotate to an unrelated key without TOTP_ENCRYPTION_KEY_PREVIOUS to simulate mismatch
    process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

    const statusRes = await origFetch(`${baseUrl}/api/admin/security/totp`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.enabled, true, 'Existing secret MUST NOT be deleted automatically on decryption failure');
    assert.equal(statusJson.diagnostics.secretReadable, false);
    assert.equal(statusJson.diagnostics.recoveryRecommended, true);

    // Unauthenticated & non-Chief callers MUST NOT be allowed to reset 2FA
    const unauthReset = await origFetch(`${baseUrl}/api/admin/security/totp/recovery-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: CHIEF_PASS }),
    });
    assert.equal(unauthReset.status, 401);

    const mgrReset = await origFetch(`${baseUrl}/api/admin/security/totp/recovery-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({ currentPassword: CHIEF_PASS }),
    });
    assert.equal(mgrReset.status, 403);

    // Login challenge with undecryptable key returns DECRYPTION_FAILED (and preserves secret)
    const pwdLogin = await loginAdmin(CHIEF_EMAIL, CHIEF_PASS);
    assert.equal(pwdLogin.requiresTotp, true);
    const decFailRes = await origFetch(`${baseUrl}/api/admin/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totpChallengeToken: pwdLogin.totpChallengeToken, code: '111222' }),
    });
    assert.equal(decFailRes.status, 401);
    const decFailBody = (await decFailRes.json()) as { code: string };
    assert.equal(decFailBody.code, 'DECRYPTION_FAILED');

    // Recover using a single-use recovery code during password-verified challenge
    assert.ok(currentRecoveryCodes.length >= 1, 'Initial recovery codes must exist');
    const codeToUse = currentRecoveryCodes[0];
    const recLoginRes = await origFetch(`${baseUrl}/api/admin/auth/verify-recovery-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        totpChallengeToken: pwdLogin.totpChallengeToken,
        recoveryCode: codeToUse,
        resetTotp: true,
      }),
    });
    assert.equal(recLoginRes.status, 200);
    const recLogin = (await recLoginRes.json()) as { token: string; totpResetCompleted: boolean };
    assert.equal(recLogin.totpResetCompleted, true);
    chiefToken = recLogin.token;

    // Reusing the SAME recovery code MUST fail with 401
    const reuseRes = await origFetch(`${baseUrl}/api/admin/auth/verify-recovery-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        totpChallengeToken: pwdLogin.totpChallengeToken,
        recoveryCode: codeToUse,
      }),
    });
    assert.equal(reuseRes.status, 401);

    // Re-enroll TOTP with the new stable key and confirm fresh single-use recovery codes are issued
    const setup2Res = await origFetch(`${baseUrl}/api/admin/security/totp/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(setup2Res.status, 200);
    const setup2 = (await setup2Res.json()) as { manualKey: string };
    const code2 = computeTotpCodeForStep(setup2.manualKey, Math.floor(Date.now() / 1000 / 30));
    const confirm2Res = await origFetch(`${baseUrl}/api/admin/security/totp/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ code: code2 }),
    });
    assert.equal(confirm2Res.status, 200);
    const confirm2 = (await confirm2Res.json()) as { enabled: boolean; recoveryCodes?: string[] };
    assert.equal(confirm2.enabled, true);
    assert.ok(Array.isArray(confirm2.recoveryCodes) && confirm2.recoveryCodes.length === 6);

    // Confirm recovery codes are stored ONLY as salted hashes (never plaintext!)
    const adminRows = JSON.stringify(mockTables.get('admin_users') || []);
    for (const fresh of confirm2.recoveryCodes!) {
      assert.equal(adminRows.includes(fresh), false, 'Plaintext recovery code must never be stored');
    }

    // Confirm password login + new Google Authenticator code succeeds immediately
    const finalLogin = await loginAdmin(CHIEF_EMAIL, CHIEF_PASS);
    assert.equal(finalLogin.requiresTotp, true);
    const finalCode = computeTotpCodeForStep(setup2.manualKey, Math.floor(Date.now() / 1000 / 30) + 1);
    const finalVerify = await origFetch(`${baseUrl}/api/admin/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totpChallengeToken: finalLogin.totpChallengeToken, code: finalCode }),
    });
    assert.equal(finalVerify.status, 200);
    const finalSession = (await finalVerify.json()) as { token: string };
    assert.ok(finalSession.token);
  });
});
