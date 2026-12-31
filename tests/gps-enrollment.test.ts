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
import { resetVaultInitFlagForTests } from '../server/uploads.ts';
import {
  assessGpsAccuracy,
  captureDeviceGps,
  classifyCoordinateWorkflowStatus,
  computeGpsCoverageStats,
  generatePollingUnitsCsv,
  parseAndValidateCoordinateCsv,
  validateCoordinatePair,
} from '../src/utils/gpsCoordinates.ts';

const MOCK_SUPABASE_ORIGIN = 'https://gpstestproj.supabase.co';
const MOCK_PROJECT_REF = 'gpstestproj';
const INITIAL_ADMIN_PASS = 'InitChiefGps#2026!';
const ROTATED_CHIEF_PASS = 'RotatedChiefGps#2026!';
const EDITOR_PASS = 'EditorGps#2026!';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.mock_sig_gps`;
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
    if (rawFilter.startsWith('eq.')) {
      if (cell !== rawFilter.slice(3)) return false;
    }
  }
  return true;
}

describe('GPS Coordinate Enrollment & Verification System — Complete Acceptance Suite', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';
  let chiefToken = '';
  let editorToken = '';

  const mockTables = new Map<string, Array<Record<string, unknown>>>();

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-gps-enroll-test-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;
    process.env.SESSION_SECRET = 'test-session-secret-gps-enroll-0123456789abcdef';
    process.env.TOTP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const now = '2026-12-30T08:00:00.000Z';

    mockTables.set('lgas', [
      { id: 'lga-yabo', name: 'Yabo', state: 'Sokoto', code: '01/05', created_at: now, updated_at: now },
      { id: 'lga-shagari', name: 'Shagari', state: 'Sokoto', code: '01/06', created_at: now, updated_at: now },
    ]);
    mockTables.set('wards', [
      { id: 'ward-yabo-toranka', lga_id: 'lga-yabo', lga_name: 'Yabo', name: 'Toranka', code: '01/05/04', created_at: now, updated_at: now },
      { id: 'ward-shagari-dandin', lga_id: 'lga-shagari', lga_name: 'Shagari', name: 'Dandin Mahe', code: '01/06/01', created_at: now, updated_at: now },
    ]);
    mockTables.set('polling_units', [
      {
        id: 'pu-a',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-toranka',
        lga_name: 'Yabo',
        ward_name: 'Toranka',
        name: 'Toranka Primary School',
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
      {
        id: 'pu-b',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-toranka',
        lga_name: 'Yabo',
        ward_name: 'Toranka',
        name: 'Gidan Sarkin Toranka',
        code: '33-23-04-002',
        registered_voters: 430,
        latitude: null,
        longitude: null,
        coordinate_verified: false,
        coordinate_verified_at: null,
        coordinate_source: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'pu-c',
        lga_id: 'lga-shagari',
        ward_id: 'ward-shagari-dandin',
        lga_name: 'Shagari',
        ward_name: 'Dandin Mahe',
        name: 'Dandin Mahe Market',
        code: '33-14-01-001',
        registered_voters: 620,
        latitude: 12.6345,
        longitude: 4.9876,
        coordinate_verified: true,
        coordinate_verified_at: now,
        coordinate_source: 'Field Survey Team',
        created_at: now,
        updated_at: now,
      },
    ]);
    mockTables.set('polling_unit_agents', []);
    mockTables.set('agent_assignments', []);
    mockTables.set('agent_id_cards', []);
    mockTables.set('election_reports', []);
    mockTables.set('election_incidents', []);

    const mockAuthUsers = new Map<
      string,
      { id: string; email: string; password: string; user_metadata: Record<string, unknown> }
    >();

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
        const id = `auth_gps_${mockAuthUsers.size + 1}`;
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
        if (!found) {
          return new Response(JSON.stringify({ error: 'User not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
        }
        if (typeof payload.password === 'string') found.password = payload.password;
        if (payload.user_metadata && typeof payload.user_metadata === 'object') {
          found.user_metadata = { ...found.user_metadata, ...(payload.user_metadata as Record<string, unknown>) };
        }
        return new Response(JSON.stringify({ id: found.id, email: found.email, user_metadata: found.user_metadata }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (parsed.pathname === '/auth/v1/token' && method === 'POST') {
        const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        const email = String(payload.email || '').trim().toLowerCase();
        const found = mockAuthUsers.get(email);
        if (!found || found.password !== payload.password) {
          return new Response(JSON.stringify({ error: 'Invalid credentials' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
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
        // Strictly reject coordinate_verified_by as production does not have that column
        if (table === 'polling_units' && 'coordinate_verified_by' in body) {
          return new Response(
            JSON.stringify({ code: 'PGRST204', message: "Could not find the 'coordinate_verified_by' column" }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const updated: Array<Record<string, unknown>> = [];
        for (const row of rows) {
          if (rowMatchesUrlFilters(row, parsed.searchParams)) {
            Object.assign(row, body);
            updated.push({ ...row });
          }
        }
        return new Response(JSON.stringify(updated), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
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

    // Login Chief Administrator
    const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: INITIAL_ADMIN_PASS }),
    });
    const loginJson = (await loginRes.json()) as Record<string, any>;
    assert.equal(loginRes.status, 200);
    let tok = loginJson.token || loginJson.sessionToken;
    if (loginJson.requiresPasswordChange) {
      const rotRes = await fetch(`${baseUrl}/api/admin/auth/complete-first-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ newPassword: ROTATED_CHIEF_PASS, confirmPassword: ROTATED_CHIEF_PASS }),
      });
      const rotJson = (await rotRes.json()) as Record<string, any>;
      assert.equal(rotRes.status, 200);
      tok = rotJson.token || rotJson.sessionToken;
    }
    chiefToken = tok;
    assert.ok(chiefToken);

    // Provision a lower-privilege News Editor to verify 403 unauthorized verification attempts
    const createEditorRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        name: 'Map Reviewer Editor',
        email: 'news.editor.gps@example.org',
        role: 'News Editor',
        temporaryPassword: EDITOR_PASS,
      }),
    });
    if (createEditorRes.status === 200 || createEditorRes.status === 201) {
      const edLoginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'news.editor.gps@example.org', password: EDITOR_PASS }),
      });
      const edJson = (await edLoginRes.json()) as Record<string, any>;
      editorToken = edJson.token || edJson.sessionToken || '';
      if (edJson.requiresPasswordChange && editorToken) {
        const edRotRes = await fetch(`${baseUrl}/api/admin/auth/complete-first-login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${editorToken}` },
          body: JSON.stringify({ newPassword: `${EDITOR_PASS}9`, confirmPassword: `${EDITOR_PASS}9` }),
        });
        const edRotJson = (await edRotRes.json()) as Record<string, any>;
        editorToken = edRotJson.token || edRotJson.sessionToken || editorToken;
      }
    }
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    globalThis.fetch = origFetch;
    process.env = origEnv;
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('1-2. Device GPS handles permission denied, unavailable, unsupported, timeout, and poor accuracy', async () => {
    // 1. Permission denied
    const denied = await captureDeviceGps({
      geolocation: {
        getCurrentPosition: (_ok, err) => err({ code: 1, message: 'User denied Geolocation' }),
      },
    });
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.error.code, 'PERMISSION_DENIED');

    // 2a. Position unavailable
    const unavailable = await captureDeviceGps({
      geolocation: {
        getCurrentPosition: (_ok, err) => err({ code: 2, message: 'Position unavailable' }),
      },
    });
    assert.equal(unavailable.ok, false);
    if (!unavailable.ok) assert.equal(unavailable.error.code, 'POSITION_UNAVAILABLE');

    // 2b. Geolocation API unsupported
    const unsupported = await captureDeviceGps({ geolocation: null });
    assert.equal(unsupported.ok, false);
    if (!unsupported.ok) assert.equal(unsupported.error.code, 'UNSUPPORTED');

    // Invalid reading rejected
    const badReading = await captureDeviceGps({
      geolocation: {
        getCurrentPosition: (ok) => ok({ coords: { latitude: 120, longitude: 5.0, accuracy: 10 }, timestamp: Date.now() }),
      },
    });
    assert.equal(badReading.ok, false);
    if (!badReading.ok) assert.equal(badReading.error.code, 'INVALID_READING');

    // Poor accuracy warning surfaced cleanly
    const poor = await captureDeviceGps({
      geolocation: {
        getCurrentPosition: (ok) => ok({ coords: { latitude: 12.712345, longitude: 5.012345, accuracy: 95 }, timestamp: Date.now() }),
      },
    });
    assert.equal(poor.ok, true);
    if (poor.ok) {
      assert.equal(poor.accuracyLevel, 'poor');
      assert.ok(poor.warning && poor.warning.toLowerCase().includes('poor'));
    }

    assert.equal(assessGpsAccuracy(8).level, 'good');
    assert.equal(assessGpsAccuracy(300).level, 'unusable');
  });

  test('3-6. Coordinate validation rejects invalid latitude, invalid longitude, missing latitude, and missing longitude', async () => {
    assert.equal(validateCoordinatePair(95, 5.01).valid, false);
    assert.equal(validateCoordinatePair(-91, 5.01).valid, false);
    assert.equal(validateCoordinatePair(12.7, 185).valid, false);
    assert.equal(validateCoordinatePair(12.7, -181).valid, false);
    assert.equal(validateCoordinatePair('', 5.01).valid, false);
    assert.equal(validateCoordinatePair(12.7, '').valid, false);
    assert.equal(validateCoordinatePair(null, 5.01).valid, false);
    assert.equal(validateCoordinatePair(12.7, null).valid, false);
    assert.equal(validateCoordinatePair(12.712345, 5.012345).valid, true);

    // Server API checks
    const invalidLat = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'SAVE_UNVERIFIED', latitude: 99.1, longitude: 5.01 }),
    });
    assert.equal(invalidLat.status, 400);

    const invalidLng = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'SAVE_UNVERIFIED', latitude: 12.71, longitude: 190.5 }),
    });
    assert.equal(invalidLng.status, 400);

    const missingLat = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'SAVE_UNVERIFIED', latitude: null, longitude: 5.01 }),
    });
    assert.equal(missingLat.status, 400);

    const missingLng = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'SAVE_UNVERIFIED', latitude: 12.71 }),
    });
    assert.equal(missingLng.status, 400);
  });

  test('7-11 & 14-15. RBAC blocks unauthorized verification, workflow transitions work, public API hides unverified coords & admin email', async () => {
    // 7a. Unauthenticated verification blocked (401)
    const unauth = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'VERIFY', latitude: 12.71, longitude: 5.01 }),
    });
    assert.equal(unauth.status, 401);

    // 7b. Unauthorized role (News Editor) verification blocked (403)
    if (editorToken) {
      const forbidden = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${editorToken}` },
        body: JSON.stringify({ action: 'VERIFY', latitude: 12.71, longitude: 5.01 }),
      });
      assert.equal(forbidden.status, 403);
    }

    // 10. Reject verification without coordinates
    const verifyNoCoords = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'VERIFY' }),
    });
    assert.equal(verifyNoCoords.status, 400);

    // 8. Valid coordinate submission saved as UNVERIFIED (NO_COORDINATES -> COORDINATES_SUBMITTED)
    const saveUnverified = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        action: 'SAVE_UNVERIFIED',
        latitude: 12.712345,
        longitude: 5.012345,
        source: 'Device GPS',
      }),
    });
    assert.equal(saveUnverified.status, 200);
    const saveJson = (await saveUnverified.json()) as Record<string, any>;
    assert.equal(saveJson.pollingUnit.coordinateVerified, false);
    assert.equal(saveJson.pollingUnit.coordinateVerifiedAt, null);
    assert.equal(saveJson.pollingUnit.coordinateWorkflowStatus, 'COORDINATES_SUBMITTED');

    // 14 & 15. Public map API MUST exclude unverified coordinates & expose NO admin email or coordinate_verified_by
    const pubRes = await fetch(`${baseUrl}/api/election/polling-units-map-public`);
    assert.equal(pubRes.status, 200);
    const pubText = await pubRes.text();
    const pubJson = JSON.parse(pubText) as Record<string, any>;
    assert.equal(pubText.includes('yakubusanishagari@gmail.com'), false);
    assert.equal(pubText.includes('coordinate_verified_by'), false);
    assert.equal(pubText.includes('coordinateVerifiedBy'), false);
    const pubPuA = pubJson.pollingUnits.find((u: any) => u.id === 'pu-a');
    assert.equal(pubPuA.coordinateVerified, false);
    assert.equal(pubPuA.hasCoordinates, false);
    assert.equal(pubPuA.latitude, null);
    assert.equal(pubPuA.longitude, null);
    assert.equal(pubPuA.coordinateSource, null);

    // Admin view DOES see unverified coordinates for review
    const admRes = await fetch(`${baseUrl}/api/admin/election/polling-units-map`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(admRes.status, 200);
    const admJson = (await admRes.json()) as Record<string, any>;
    const admPuA = admJson.pollingUnits.find((u: any) => u.id === 'pu-a');
    assert.equal(admPuA.latitude, 12.712345);
    assert.equal(admPuA.longitude, 5.012345);
    assert.equal(admPuA.coordinateVerified, false);
    assert.equal(admPuA.coordinateWorkflowStatus, 'COORDINATES_SUBMITTED');
    assert.equal(admJson.stats.pendingVerificationCount, 1);

    // 9. Verify valid coordinate pair (COORDINATES_SUBMITTED -> VERIFIED)
    const verifyRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'VERIFY' }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as Record<string, any>;
    assert.equal(verifyJson.pollingUnit.coordinateVerified, true);
    assert.ok(verifyJson.pollingUnit.coordinateVerifiedAt);
    assert.equal(verifyJson.pollingUnit.coordinateWorkflowStatus, 'VERIFIED');

    // Now public map includes pu-a
    const pubAfterVerify = await (await fetch(`${baseUrl}/api/election/polling-units-map-public`)).json() as Record<string, any>;
    const pubPuAAfterVerify = pubAfterVerify.pollingUnits.find((u: any) => u.id === 'pu-a');
    assert.equal(pubPuAAfterVerify.coordinateVerified, true);
    assert.equal(pubPuAAfterVerify.latitude, 12.712345);

    // 11. Revoke verification (preserves coordinates, hides from public map again)
    const revokeRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'REVOKE_VERIFICATION' }),
    });
    assert.equal(revokeRes.status, 200);
    const revokeJson = (await revokeRes.json()) as Record<string, any>;
    assert.equal(revokeJson.pollingUnit.coordinateVerified, false);
    assert.equal(revokeJson.pollingUnit.coordinateVerifiedAt, null);
    assert.equal(revokeJson.pollingUnit.latitude, 12.712345);
    assert.equal(revokeJson.pollingUnit.longitude, 5.012345);
    assert.equal(revokeJson.pollingUnit.coordinateWorkflowStatus, 'COORDINATES_SUBMITTED');

    // Confirm audit log captured the full sequence server-side
    const auditRes = await fetch(`${baseUrl}/api/admin/election/polling-units/coordinates/audit`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as { auditLogs: Array<Record<string, any>> };
    assert.ok(auditJson.auditLogs.length >= 3);
    assert.equal(auditJson.auditLogs[0].actorEmail, 'yakubusanishagari@gmail.com');
  });

  test('12-13 & 16. CSV preview/import rejects duplicates & unknown IDs, never auto-verifies, protects verified coords & preserves identity fields', async () => {
    // Verify export works
    const exportRes = await fetch(`${baseUrl}/api/admin/election/polling-units/coordinates/export-csv`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(exportRes.status, 200);
    const exportedCsv = await exportRes.text();
    assert.match(exportedCsv, /33-23-04-001/);
    assert.match(exportedCsv, /33-14-01-001/);

    // Duplicate + Unknown ID + Valid unverified row
    const mixedCsv = [
      'id,code,latitude,longitude,coordinate_source',
      'pu-b,33-23-04-002,12.7201,5.0202,Field Team CSV',
      'pu-b,33-23-04-002,12.7209,5.0209,Duplicate Entry',
      'pu-does-not-exist,99-99-99-999,12.7000,5.0000,Unknown ID',
    ].join('\n');

    const previewRes = await fetch(`${baseUrl}/api/admin/election/polling-units/coordinates/import-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ csv: mixedCsv }),
    });
    assert.equal(previewRes.status, 200);
    const previewJson = (await previewRes.json()) as Record<string, any>;
    assert.equal(previewJson.validRows.length, 1);
    assert.equal(previewJson.duplicateCount, 1);
    assert.equal(previewJson.unknownIdCount, 1);
    assert.equal(previewJson.errors.length, 2);

    // Import commits valid row strictly as UNVERIFIED
    const commitRes = await fetch(`${baseUrl}/api/admin/election/polling-units/coordinates/import-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ csv: mixedCsv }),
    });
    assert.equal(commitRes.status, 200);
    const commitJson = (await commitRes.json()) as Record<string, any>;
    assert.equal(commitJson.importedCount, 1);
    const puBDb = mockTables.get('polling_units')!.find((r) => r.id === 'pu-b')!;
    assert.equal(puBDb.latitude, 12.7201);
    assert.equal(puBDb.longitude, 5.0202);
    assert.equal(puBDb.coordinate_verified, false);
    assert.equal(puBDb.coordinate_verified_at, null);
    assert.equal('coordinate_verified_by' in puBDb, false);

    // Overwriting verified coordinate (pu-c) is BLOCKED without explicit confirmation
    const overwriteCsv = [
      'id,code,latitude,longitude,coordinate_source',
      'pu-c,33-14-01-001,12.6355,4.9888,Updated Survey',
    ].join('\n');

    const blockedOverwrite = await fetch(`${baseUrl}/api/admin/election/polling-units/coordinates/import-confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ csv: overwriteCsv, confirmOverwriteVerified: false }),
    });
    assert.equal(blockedOverwrite.status, 409);
    const puCDb = mockTables.get('polling_units')!.find((r) => r.id === 'pu-c')!;
    assert.equal(puCDb.coordinate_verified, true);
    assert.equal(puCDb.latitude, 12.6345);

    // Existing polling-unit identity & relationship fields remain completely intact
    assert.equal(puCDb.lga_id, 'lga-shagari');
    assert.equal(puCDb.ward_id, 'ward-shagari-dandin');
    assert.equal(puCDb.code, '33-14-01-001');
    assert.equal(mockTables.get('polling_units')!.length, 3);

    // Unit helpers double-check
    const generated = generatePollingUnitsCsv([
      {
        id: 'pu-b',
        code: '33-23-04-002',
        lgaName: 'Yabo',
        wardName: 'Toranka',
        name: 'Gidan Sarkin Toranka',
        latitude: 12.7201,
        longitude: 5.0202,
        coordinateVerified: false,
        coordinateSource: 'Field Team CSV',
      },
    ]);
    const roundTrip = parseAndValidateCoordinateCsv(generated, [
      {
        id: 'pu-b',
        code: '33-23-04-002',
        lgaName: 'Yabo',
        wardName: 'Toranka',
        name: 'Gidan Sarkin Toranka',
        latitude: null,
        longitude: null,
        coordinateVerified: false,
        coordinateSource: null,
      },
    ]);
    assert.equal(roundTrip.validRows.length, 1);
    assert.equal(classifyCoordinateWorkflowStatus(12.7, 5.0, false), 'COORDINATES_SUBMITTED');
    const stats = computeGpsCoverageStats([
      { latitude: null, longitude: null, coordinateVerified: false },
      { latitude: 12.7, longitude: 5.0, coordinateVerified: false },
      { latitude: 12.6, longitude: 4.9, coordinateVerified: true },
    ]);
    assert.equal(stats.totalPollingUnits, 3);
    assert.equal(stats.unitsWithCoordinates, 2);
    assert.equal(stats.verifiedUnits, 1);
    assert.equal(stats.pendingVerification, 1);
    assert.equal(stats.unitsWithoutCoordinates, 1);
    assert.equal(stats.coordinateCoveragePercent, 66.7);
    assert.equal(stats.verificationCompletionPercent, 33.3);
  });

  test('17. Agent Dashboard GPS capture, assignment isolation, public hiding, Admin Reject/Recapture, and multi-PU assignment work end-to-end', async () => {
    // Unauthenticated requests to Agent GPS endpoints must be blocked
    const unauthGet = await fetch(`${baseUrl}/api/agents/polling-units/gps`);
    assert.equal(unauthGet.status, 401);
    const unauthPut = await fetch(`${baseUrl}/api/agents/polling-units/pu-a/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latitude: 12.71, longitude: 5.01 }),
    });
    assert.equal(unauthPut.status, 401);

    // Clear pu-a and pu-b first so workflow starts clean on pu-a / pu-b
    await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'CLEAR' }),
    });
    await fetch(`${baseUrl}/api/admin/polling-units/pu-b/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'CLEAR' }),
    });

    // Register a field agent for pu-a (starts as PENDING)
    const agentPassword = 'AgentGpsPass#2026!';
    const regRes = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Bello Toranka',
        username: 'bello.toranka.gps',
        email: 'bello.toranka.gps@example.com',
        gender: 'Male',
        phone: '+2348061234567',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-toranka',
        ward: 'Toranka',
        pollingUnitId: 'pu-a',
        pollingUnitName: 'Toranka Primary School',
        pollingUnitCode: '33-23-04-001',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        password: agentPassword,
        confirmPassword: agentPassword,
        residentialAddress: 'Toranka Town, Yabo LGA',
      }),
    });
    assert.equal(regRes.status, 201);
    const regJson = (await regRes.json()) as {
      agent: { id: string; status: string };
      agentToken: string;
    };
    const pendingToken = regJson.agentToken;
    assert.equal(regJson.agent.status, 'PENDING');

    // PENDING agent sees canSubmitGps=false and is blocked 403 from submitting
    const pendingGpsRes = await fetch(`${baseUrl}/api/agents/polling-units/gps`, {
      headers: { 'X-Agent-Session': pendingToken },
    });
    assert.equal(pendingGpsRes.status, 200);
    const pendingGpsJson = (await pendingGpsRes.json()) as Record<string, any>;
    assert.equal(pendingGpsJson.canSubmitGps, false);
    assert.equal(pendingGpsJson.assignedPollingUnits.length, 0);

    const pendingSubmitRes = await fetch(`${baseUrl}/api/agents/polling-units/pu-a/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': pendingToken },
      body: JSON.stringify({ latitude: 12.710555, longitude: 5.018888, accuracyMeters: 14 }),
    });
    assert.equal(pendingSubmitRes.status, 403);
    assert.equal(((await pendingSubmitRes.json()) as { code: string }).code, 'AGENT_NOT_ACTIVE');

    // Admin approves agent -> ACTIVE and assigns pu-a
    const approveRes = await fetch(`${baseUrl}/api/admin/agents/${encodeURIComponent(regJson.agent.id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        decision: 'APPROVE',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-toranka',
        ward: 'Toranka',
        pollingUnitId: 'pu-a',
        pollingUnitName: 'Toranka Primary School',
        pollingUnitCode: '33-23-04-001',
        notes: 'Approved for GPS capture test',
      }),
    });
    assert.equal(approveRes.status, 200);

    // Agent logs in and checks session + dedicated GPS endpoint
    const loginRes = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'bello.toranka.gps', password: agentPassword }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as {
      agentToken: string;
      assignedPollingUnits: Array<Record<string, any>>;
    };
    const agentToken = loginJson.agentToken;
    assert.equal(loginJson.assignedPollingUnits.length, 1);
    assert.equal(loginJson.assignedPollingUnits[0].pollingUnitId, 'pu-a');
    assert.equal(loginJson.assignedPollingUnits[0].gpsStatus, 'NOT_SUBMITTED');

    // Agent MUST be blocked (403) from submitting to another polling unit even in the same ward (pu-b)
    const siblingPuAttempt = await fetch(`${baseUrl}/api/agents/polling-units/pu-b/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentToken },
      body: JSON.stringify({ latitude: 12.7201, longitude: 5.0202, accuracyMeters: 12 }),
    });
    assert.equal(siblingPuAttempt.status, 403);
    assert.equal(((await siblingPuAttempt.json()) as { code: string }).code, 'POLLING_UNIT_NOT_ASSIGNED');

    // Agent submits valid GPS coordinates for assigned pu-a
    const capturedAt = '2026-12-30T10:15:00.000Z';
    const agentSubmitRes = await fetch(`${baseUrl}/api/agents/polling-units/pu-a/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentToken },
      body: JSON.stringify({
        latitude: 12.710555,
        longitude: 5.018888,
        accuracyMeters: 14,
        capturedAt,
        source: 'Device GPS (Field Agent)',
      }),
    });
    assert.equal(agentSubmitRes.status, 200);
    const agentSubmitJson = (await agentSubmitRes.json()) as Record<string, any>;
    assert.equal(agentSubmitJson.pollingUnit.coordinateVerified, false);
    assert.equal(agentSubmitJson.pollingUnit.latitude, 12.710555);
    assert.equal(agentSubmitJson.pollingUnit.longitude, 5.018888);
    assert.equal(agentSubmitJson.assignedPollingUnit.gpsStatus, 'PENDING_ADMIN_REVIEW');
    assert.equal(agentSubmitJson.assignedPollingUnit.accuracyMeters, 14);

    // Public master & public map MUST NOT expose unverified agent-submitted coordinates
    const masterAfterAgent = (await (await fetch(`${baseUrl}/api/election/master`)).json()) as {
      pollingUnits: Array<Record<string, any>>;
    };
    const masterPuA = masterAfterAgent.pollingUnits.find((u) => u.id === 'pu-a')!;
    assert.equal(masterPuA.latitude, null);
    assert.equal(masterPuA.longitude, null);
    assert.equal(masterPuA.coordinateVerified, false);

    const publicMapAfterAgent = (await (await fetch(`${baseUrl}/api/election/polling-units-map-public`)).json()) as {
      pollingUnits: Array<Record<string, any>>;
    };
    const publicPuA = publicMapAfterAgent.pollingUnits.find((u) => u.id === 'pu-a')!;
    assert.equal(publicPuA.latitude, null);
    assert.equal(publicPuA.longitude, null);
    assert.equal(publicPuA.coordinateVerified, false);

    // Admin REQUEST_RECAPTURE requires a reason
    const recaptureMissingReason = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'REQUEST_RECAPTURE', reason: '' }),
    });
    assert.equal(recaptureMissingReason.status, 400);

    // Admin requests recapture with clear reason -> resets coordinates and notifies agent
    const recaptureReason = 'Captured outside school gate; recapture inside primary school courtyard.';
    const recaptureRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'REQUEST_RECAPTURE', reason: recaptureReason }),
    });
    assert.equal(recaptureRes.status, 200);
    const recaptureJson = (await recaptureRes.json()) as Record<string, any>;
    assert.equal(recaptureJson.pollingUnit.latitude, null);
    assert.equal(recaptureJson.pollingUnit.longitude, null);
    assert.equal(recaptureJson.pollingUnit.coordinateWorkflowStatus, 'NO_COORDINATES');

    // Agent sees RECAPTURE_REQUIRED + admin reason on GPS endpoint
    const gpsAfterRecapture = (await (
      await fetch(`${baseUrl}/api/agents/polling-units/gps`, {
        headers: { 'X-Agent-Session': agentToken },
      })
    ).json()) as { assignedPollingUnits: Array<Record<string, any>> };
    assert.equal(gpsAfterRecapture.assignedPollingUnits[0].gpsStatus, 'RECAPTURE_REQUIRED');
    assert.equal(gpsAfterRecapture.assignedPollingUnits[0].rejectionReason, recaptureReason);

    // Agent recaptures & resubmits; Admin tests REJECT with reason; Agent resubmits again
    const resubmit1 = await fetch(`${baseUrl}/api/agents/polling-units/pu-a/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentToken },
      body: JSON.stringify({ latitude: 12.711111, longitude: 5.019111, accuracyMeters: 22 }),
    });
    assert.equal(resubmit1.status, 200);

    const rejectReason = 'Accuracy too poor; please retry closer to booth.';
    const rejectRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'REJECT', reason: rejectReason }),
    });
    assert.equal(rejectRes.status, 200);

    const gpsAfterReject = (await (
      await fetch(`${baseUrl}/api/agents/polling-units/gps`, {
        headers: { 'X-Agent-Session': agentToken },
      })
    ).json()) as { assignedPollingUnits: Array<Record<string, any>> };
    assert.equal(gpsAfterReject.assignedPollingUnits[0].gpsStatus, 'REJECTED');
    assert.equal(gpsAfterReject.assignedPollingUnits[0].rejectionReason, rejectReason);

    // Agent submits final high-accuracy reading and Admin VERIFYs it
    const resubmit2 = await fetch(`${baseUrl}/api/agents/polling-units/pu-a/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentToken },
      body: JSON.stringify({ latitude: 12.711444, longitude: 5.019444, accuracyMeters: 6 }),
    });
    assert.equal(resubmit2.status, 200);

    const verifyFinal = await fetch(`${baseUrl}/api/admin/polling-units/pu-a/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ action: 'VERIFY' }),
    });
    assert.equal(verifyFinal.status, 200);

    // Once verified, agent cannot overwrite verified coordinates
    const overwriteAttempt = await fetch(`${baseUrl}/api/agents/polling-units/pu-a/gps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Session': agentToken },
      body: JSON.stringify({ latitude: 12.719, longitude: 5.021, accuracyMeters: 8 }),
    });
    assert.equal(overwriteAttempt.status, 403);
    assert.equal(((await overwriteAttempt.json()) as { code: string }).code, 'COORDINATES_ALREADY_VERIFIED');

    // Multi-PU assignment: assigning a second PU to the agent exposes both units independently
    const secondAssign = {
      id: 'assign-multi-pu-b',
      agentId: regJson.agent.id,
      electionId: electionStore.state.elections[0]?.id || 'el-default',
      lgaId: 'lga-yabo',
      wardId: 'ward-yabo-toranka',
      pollingUnitId: 'pu-b',
      assignedBy: 'yakubusanishagari@gmail.com',
      assignedAt: '2026-12-30T11:00:00.000Z',
      createdAt: '2026-12-30T11:00:00.000Z',
      updatedAt: '2026-12-30T11:00:00.000Z',
      status: 'ACTIVE' as const,
    };
    electionStore.state.agentAssignments.push(secondAssign);
    mockTables.get('agent_assignments')!.push({
      id: secondAssign.id,
      agent_id: secondAssign.agentId,
      election_id: secondAssign.electionId,
      lga_id: secondAssign.lgaId,
      ward_id: secondAssign.wardId,
      polling_unit_id: secondAssign.pollingUnitId,
      assigned_by: secondAssign.assignedBy,
      assigned_at: secondAssign.assignedAt,
      status: secondAssign.status,
      created_at: secondAssign.assignedAt,
      updated_at: secondAssign.assignedAt,
    });
    const multiUnitRes = (await (
      await fetch(`${baseUrl}/api/agents/polling-units/gps`, {
        headers: { 'X-Agent-Session': agentToken },
      })
    ).json()) as { assignedPollingUnits: Array<Record<string, any>> };
    assert.equal(multiUnitRes.assignedPollingUnits.length, 2);
    const puAEntry = multiUnitRes.assignedPollingUnits.find((u) => u.pollingUnitId === 'pu-a')!;
    const puBEntry = multiUnitRes.assignedPollingUnits.find((u) => u.pollingUnitId === 'pu-b')!;
    assert.equal(puAEntry.gpsStatus, 'VERIFIED');
    assert.equal(puBEntry.gpsStatus, 'NOT_SUBMITTED');
  });
});
