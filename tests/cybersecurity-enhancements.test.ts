import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, test } from 'node:test';
import {
  buildSignedQrVerificationQuery,
  computeAgentQrSignature,
  verifyAgentQrSignature,
} from '../server/qrSigning.ts';
import {
  computeIncidentPayloadHash,
  decryptIncidentDescription,
  encryptIncidentDescription,
  isEncryptedIncidentText,
} from '../server/incidentCrypto.ts';
import {
  createAgentTotpChallengeToken,
  verifyAgentTotpChallengeToken,
} from '../server/agentTotp.ts';
import { createApiApp } from '../server/app.ts';

describe('Cybersecurity Enhancements — Signed QR, Incident AES-256-GCM, Agent TOTP & CSP', () => {
  test('HMAC-SHA256 QR signatures validate cleanly and reject tampering or expiration', () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const { sig, exp } = computeAgentQrSignature({
      agentId: 'agent-101',
      token: 'tok-abc-123',
      cardNumber: 'DY-2026-0101',
      exp: futureExp,
    });
    assert.ok(sig.length > 20);
    assert.equal(exp, futureExp);

    const ok = verifyAgentQrSignature({
      agentId: 'agent-101',
      token: 'tok-abc-123',
      cardNumber: 'DY-2026-0101',
      sig,
      exp,
    });
    assert.equal(ok.state, 'VALID');

    // Tampered token must fail closed
    const tampered = verifyAgentQrSignature({
      agentId: 'agent-101',
      token: 'tok-TAMPERED',
      cardNumber: 'DY-2026-0101',
      sig,
      exp,
    });
    assert.equal(tampered.state, 'INVALID');

    // Expired signature must return EXPIRED
    const pastExp = Math.floor(Date.now() / 1000) - 60;
    const expiredSig = computeAgentQrSignature({
      agentId: 'agent-101',
      token: 'tok-abc-123',
      cardNumber: 'DY-2026-0101',
      exp: pastExp,
    });
    const expCheck = verifyAgentQrSignature({
      agentId: 'agent-101',
      token: 'tok-abc-123',
      cardNumber: 'DY-2026-0101',
      sig: expiredSig.sig,
      exp: expiredSig.exp,
    });
    assert.equal(expCheck.state, 'EXPIRED');

    // Legacy unsigned QR returns MISSING (backward-compatible)
    const missing = verifyAgentQrSignature({
      agentId: 'agent-101',
      token: 'tok-abc-123',
    });
    assert.equal(missing.state, 'MISSING');

    const query = buildSignedQrVerificationQuery({
      agentId: 'agent-101',
      token: 'tok-abc-123',
      cardNumber: 'DY-2026-0101',
    });
    assert.match(query, /verify_agent=agent-101/);
    assert.match(query, /sig=/);
    assert.match(query, /exp=/);
  });

  test('AES-256-GCM incident encryption protects narratives at rest and detects tampering', () => {
    const plain = 'Ballot box seal interrupted at polling unit entrance; security requested.';
    const encrypted = encryptIncidentDescription(plain);
    assert.equal(isEncryptedIncidentText(encrypted), true);
    assert.equal(encrypted.includes('Ballot box'), false);

    const decrypted = decryptIncidentDescription(encrypted);
    assert.equal(decrypted.encryptedAtRest, true);
    assert.equal(decrypted.decryptOk, true);
    assert.equal(decrypted.text, plain);

    // Tampered ciphertext must fail authentication tag check
    const broken = `${encrypted.slice(0, -4)}AAAA`;
    const failed = decryptIncidentDescription(broken);
    assert.equal(failed.encryptedAtRest, true);
    assert.equal(failed.decryptOk, false);

    // Plain legacy incident still readable
    const legacy = decryptIncidentDescription('Legacy plaintext note');
    assert.equal(legacy.encryptedAtRest, false);
    assert.equal(legacy.decryptOk, true);
    assert.equal(legacy.text, 'Legacy plaintext note');

    const hashA = computeIncidentPayloadHash({
      agentId: 'anonymous',
      category: 'Ballot Box Security',
      severity: 'Critical',
      description: plain,
      pollingUnitCode: '33-23-01-001',
    });
    const hashB = computeIncidentPayloadHash({
      agentId: 'anonymous',
      category: 'Ballot Box Security',
      severity: 'Critical',
      description: plain,
      pollingUnitCode: '33-23-01-001',
    });
    assert.match(hashA, /^[a-f0-9]{64}$/);
    assert.equal(hashA, hashB);
  });

  test('Agent TOTP challenge tokens verify cleanly and reject tampering', () => {
    const token = createAgentTotpChallengeToken('agent-2fa-test');
    const ok = verifyAgentTotpChallengeToken(token);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.agentId, 'agent-2fa-test');
    }

    const tampered = verifyAgentTotpChallengeToken(`${token.slice(0, -3)}xyz`);
    assert.equal(tampered.ok, false);
  });

  test('API emits Content-Security-Policy header and protects integrity-check and agent TOTP endpoints', async () => {
    const app = createApiApp({ disableAutoBackup: true });
    let server!: http.Server;
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert(addr && typeof addr === 'object');
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    try {
      const pubRes = await fetch(`${baseUrl}/api/election/master`);
      const csp = pubRes.headers.get('content-security-policy') || '';
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /object-src 'none'/);
      assert.match(csp, /base-uri 'self'/);
      assert.match(csp, /arcgisonline\.com/);

      // Unauthenticated integrity-check must reject with 401
      const integrityRes = await fetch(`${baseUrl}/api/admin/election/integrity-check`);
      assert.equal(integrityRes.status, 401);

      // Unauthenticated agent TOTP status must reject with 401
      const totpRes = await fetch(`${baseUrl}/api/agents/totp/status`);
      assert.equal(totpRes.status, 401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
