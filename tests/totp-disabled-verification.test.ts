import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { test } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-totp-disabled-test-'));
process.env.PERSISTENT_DATA_DIR = tmpDir;
process.env.DATA_DIR = tmpDir;
process.env.NODE_ENV = 'test';
// Ensure NO Supabase or encryption key env vars interfere or get generated
delete process.env.SUPABASE_URL;
delete process.env.VITE_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.TOTP_ENCRYPTION_KEY;
delete process.env.TOTP_ENCRYPTION_SECRET;
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.VITE_ADMIN_INITIAL_PASSWORD;

async function startTestServer() {
  const { createApiApp } = await import('../server/app.ts');
  const app = createApiApp({ disableAutoBackup: true });
  return new Promise<{ server: Server; baseUrl: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('TOTP 2FA is disabled globally while preserving normal email/password login, accounts, recovery codes, and audit logs', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const adminEmail = 'chief.disable-test@danmajeyabo.org';
  const adminPassword = 'StrongTestPassword!2026';

  const { authEngine, hashPassword } = await import('../server/auth.ts');
  const { TOTP_2FA_DISABLED_GLOBALLY, hydrateTotpStateFromPayload } = await import('../server/totp.ts');

  assert.equal(TOTP_2FA_DISABLED_GLOBALLY, true);

  // 1. Configure the isolated test Chief Administrator inside tmpDir with a known password and 6 recovery codes
  const chiefRecord = authEngine.getPrimaryAdmin();
  const salt = '0123456789abcdef0123456789abcdef';
  chiefRecord.email = adminEmail;
  chiefRecord.name = 'Chief Tester';
  chiefRecord.role = 'Chief Administrator';
  chiefRecord.status = 'Active';
  chiefRecord.salt = salt;
  chiefRecord.passwordHash = hashPassword(adminPassword, salt);
  chiefRecord.mustChangePassword = false;
  chiefRecord.failedAttempts = 0;
  chiefRecord.lockedUntil = null;
  const recCodes = authEngine.regenerateRecoveryCodesForUser(chiefRecord.id, '127.0.0.1', 'Seed test recovery codes');
  assert.ok(Array.isArray(recCodes) && recCodes.length === 6);

  const usersBefore = authEngine.listUsers().map((u) => ({
    id: u.id,
    email: u.email,
    role: u.role,
    status: u.status,
    recoveryCodesRemaining: u.recoveryCodesRemaining,
  }));
  const chief = usersBefore.find((u) => u.email === adminEmail);
  assert.ok(chief);
  assert.equal(chief.role, 'Chief Administrator');
  assert.equal(chief.recoveryCodesRemaining, 6);

  // 2. Plant a stale active TOTP record directly on disk and in memory to simulate an enrolled pre-disable database
  const stalePayload = {
    [chief.id]: {
      enabled: true,
      encryptedSecret: 'v2:stale:ciphertext:should-be-cleared',
      pendingEncryptedSecret: null,
      enabledAt: '2026-12-28T10:00:00.000Z',
      lastVerifiedStep: 123456,
      resetAt: null,
      keySource: 'TOTP_ENCRYPTION_KEY' as const,
      updatedAt: '2026-12-28T10:00:00.000Z',
    },
  };
  const totpFile = path.join(tmpDir, 'admin-totp-state.json');
  fs.writeFileSync(totpFile, JSON.stringify(stalePayload, null, 2));
  hydrateTotpStateFromPayload(stalePayload);

  // 3. Normal email + password login must succeed WITHOUT requiring any TOTP code
  const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: adminEmail, password: adminPassword, rememberMe: false }),
  });
  const loginJson = (await loginRes.json()) as Record<string, any>;
  assert.equal(loginRes.status, 200, JSON.stringify(loginJson));
  assert.equal(loginJson.requiresTotp, undefined);
  assert.equal(loginJson.totpChallengeToken, undefined);
  assert.ok(typeof loginJson.token === 'string' && loginJson.token.length > 10);
  assert.equal(loginJson.user?.email, adminEmail);
  assert.equal(loginJson.user?.role, 'Chief Administrator');

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${loginJson.token}`,
  };

  // 4. Stale TOTP record on disk must have been genuinely cleared to enabled: false with no secret
  const persistedTotp = JSON.parse(fs.readFileSync(totpFile, 'utf8')) as Record<string, any>;
  assert.equal(persistedTotp[chief.id].enabled, false);
  assert.equal(persistedTotp[chief.id].encryptedSecret, null);
  assert.equal(persistedTotp[chief.id].pendingEncryptedSecret, null);
  assert.equal(persistedTotp[chief.id].keySource, null);

  // 5. Security audit log must record 'TOTP 2FA Disabled Globally'
  const rawAuthStore = JSON.parse(fs.readFileSync(path.join(tmpDir, 'auth-store.json'), 'utf8')) as {
    auditLogs?: Array<{ action: string; status: string; role: string }>;
  };
  const disableLog = (rawAuthStore.auditLogs || []).find((l) => l.action === 'TOTP 2FA Disabled Globally');
  assert.ok(disableLog, 'Expected TOTP 2FA Disabled Globally audit log entry');
  assert.equal(disableLog.status, 'WARNING');

  // 6. Status endpoint reports disabled & enforcementDisabled: true
  const statusRes = await fetch(`${baseUrl}/api/admin/security/totp`, { headers: authHeaders });
  const statusJson = (await statusRes.json()) as Record<string, any>;
  assert.equal(statusRes.status, 200);
  assert.equal(statusJson.enabled, false);
  assert.equal(statusJson.pendingSetup, false);
  assert.equal(statusJson.enforcementDisabled, true);

  // 7. Setup, confirm, verify-totp, and verify-recovery-code are all blocked safely without generating keys
  const setupRes = await fetch(`${baseUrl}/api/admin/security/totp/setup`, {
    method: 'POST',
    headers: authHeaders,
  });
  const setupJson = (await setupRes.json()) as Record<string, any>;
  assert.equal(setupRes.status, 403);
  assert.equal(setupJson.code, 'TOTP_DISABLED');
  assert.equal(process.env.TOTP_ENCRYPTION_KEY, undefined);

  const confirmRes = await fetch(`${baseUrl}/api/admin/security/totp/confirm`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ code: '123456' }),
  });
  const confirmJson = (await confirmRes.json()) as Record<string, any>;
  assert.equal(confirmRes.status, 403);
  assert.equal(confirmJson.code, 'TOTP_DISABLED');

  const verifyTotpRes = await fetch(`${baseUrl}/api/admin/auth/verify-totp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ totpChallengeToken: 'dummy', code: '123456' }),
  });
  const verifyTotpJson = (await verifyTotpRes.json()) as Record<string, any>;
  assert.equal(verifyTotpRes.status, 410);
  assert.equal(verifyTotpJson.code, 'TOTP_DISABLED');

  const verifyRecRes = await fetch(`${baseUrl}/api/admin/auth/verify-recovery-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ totpChallengeToken: 'dummy', recoveryCode: 'AAAA-BBBB' }),
  });
  const verifyRecJson = (await verifyRecRes.json()) as Record<string, any>;
  assert.equal(verifyRecRes.status, 410);
  assert.equal(verifyRecJson.code, 'TOTP_DISABLED');

  // 8. Disable and recovery-reset endpoints remain safe and idempotent
  const disableRes = await fetch(`${baseUrl}/api/admin/security/totp/disable`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({}),
  });
  const disableJson = (await disableRes.json()) as Record<string, any>;
  assert.equal(disableRes.status, 200);
  assert.equal(disableJson.enabled, false);
  assert.equal(disableJson.enforcementDisabled, true);

  const resetRes = await fetch(`${baseUrl}/api/admin/security/totp/recovery-reset`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({}),
  });
  const resetJson = (await resetRes.json()) as Record<string, any>;
  assert.equal(resetRes.status, 200);
  assert.equal(resetJson.ok, true);
  assert.equal(resetJson.enabled, false);
  assert.equal(resetJson.enforcementDisabled, true);

  // 9. Admin account, role, status, and backup recovery codes remain completely preserved
  const usersAfter = authEngine.listUsers().map((u) => ({
    id: u.id,
    email: u.email,
    role: u.role,
    status: u.status,
    recoveryCodesRemaining: u.recoveryCodesRemaining,
  }));
  assert.deepEqual(usersAfter, usersBefore);
});
