import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';

describe('Constituency Portal & Security Test Suite', () => {
  const app = createApiApp({ disableAutoBackup: true });

  test('Primary admin credential yakubusanishagari@gmail.com and password Shagari234# authenticate correctly', () => {
    const result = authEngine.authenticateLogin('yakubusanishagari@gmail.com', 'Shagari234#', false, '127.0.0.1');
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.user?.email, 'yakubusanishagari@gmail.com');
    assert.strictEqual(result.requiresPasswordChange, false);
  });
});
