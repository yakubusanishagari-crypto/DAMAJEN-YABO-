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

const MOCK_SUPABASE_ORIGIN = 'https://maptestproj.supabase.co';
const MOCK_PROJECT_REF = 'maptestproj';
const INITIAL_ADMIN_PASS = 'InitChiefMap#2026!';
const ROTATED_CHIEF_PASS = 'RotatedChiefMap#2026!';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.mock_sig_map`;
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

describe('Interactive Polling Unit Map — DB Relationships, Security, Zero-PII Public View & Coordinate Verification', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';
  let chiefToken = '';
  let simulateMissingCoordinateColumns = false;

  const mockTables = new Map<string, Array<Record<string, unknown>>>();

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-pu-map-test-'));
    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;
    process.env.SESSION_SECRET = 'test-session-secret-map-suite-0123456789abcdef';
    process.env.TOTP_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const now = '2026-12-29T10:00:00.000Z';

    mockTables.set('lgas', [
      { id: 'lga-yabo', name: 'Yabo', state: 'Sokoto', code: '33-23', created_at: now, updated_at: now },
      { id: 'lga-shagari', name: 'Shagari', state: 'Sokoto', code: '33-14', created_at: now, updated_at: now },
    ]);
    mockTables.set('wards', [
      { id: 'ward-yabo-toranka', lga_id: 'lga-yabo', lga_name: 'Yabo', name: 'Toranka', code: '33-23-04', created_at: now, updated_at: now },
      { id: 'ward-shagari-dandin', lga_id: 'lga-shagari', lga_name: 'Shagari', name: 'Dandin Mahe', code: '33-14-01', created_at: now, updated_at: now },
    ]);
    mockTables.set('polling_units', [
      {
        id: 'pu-1',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-toranka',
        lga_name: 'Yabo',
        ward_name: 'Toranka',
        name: 'Primary School Toranka I',
        code: '33-23-04-001',
        registered_voters: 650,
        latitude: 12.712345,
        longitude: 5.012345,
        coordinate_verified: true,
        coordinate_verified_at: now,
        coordinate_source: 'Field GPS',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'pu-2',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-toranka',
        lga_name: 'Yabo',
        ward_name: 'Toranka',
        name: 'Gidan Sarkin Toranka II',
        code: '33-23-04-002',
        registered_voters: 480,
        latitude: null,
        longitude: null,
        coordinate_verified: false,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'pu-3',
        lga_id: 'lga-shagari',
        ward_id: 'ward-shagari-dandin',
        lga_name: 'Shagari',
        ward_name: 'Dandin Mahe',
        name: 'Dandin Mahe Market Square',
        code: '33-14-01-001',
        registered_voters: 520,
        latitude: 12.6345,
        longitude: 4.9876,
        coordinate_verified: true,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'pu-4',
        lga_id: 'lga-shagari',
        ward_id: 'ward-shagari-dandin',
        lga_name: 'Shagari',
        ward_name: 'Dandin Mahe',
        name: 'Dandin Mahe Dispensary',
        code: '33-14-01-002',
        registered_voters: 390,
        latitude: null,
        longitude: null,
        coordinate_verified: false,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'pu-5',
        lga_id: 'lga-shagari',
        ward_id: 'ward-shagari-dandin',
        lga_name: 'Shagari',
        ward_name: 'Dandin Mahe',
        name: 'Dandin Mahe Borehole Area',
        code: '33-14-01-003',
        registered_voters: 410,
        latitude: 12.6411,
        longitude: 4.9912,
        coordinate_verified: false,
        created_at: now,
        updated_at: now,
      },
    ]);
    mockTables.set('polling_unit_agents', [
      {
        id: 'ag-active-no-report',
        agent_name: 'Musa Bello',
        full_name: 'Musa Bello',
        phone: '08030001111',
        auth_login_email: 'musa@example.org',
        local_government: 'Yabo',
        ward: 'Toranka',
        polling_unit_name: 'Primary School Toranka I',
        polling_unit_code: '33-23-04-001',
        unique_token: 'tok-pu-1',
        party_name: 'APC',
        status: 'ACTIVE',
        id_card_status: 'APPROVED',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'ag-pending',
        agent_name: 'Amina Yusuf',
        full_name: 'Amina Yusuf',
        phone: '08030002222',
        auth_login_email: 'amina@example.org',
        local_government: 'Yabo',
        ward: 'Toranka',
        polling_unit_name: 'Gidan Sarkin Toranka II',
        polling_unit_code: '33-23-04-002',
        unique_token: 'tok-pu-2',
        party_name: 'APC',
        status: 'PENDING',
        id_card_status: 'NOT_ENROLLED',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'ag-submitted',
        agent_name: 'Ibrahim Sani',
        full_name: 'Ibrahim Sani',
        phone: '08030003333',
        auth_login_email: 'ibrahim@example.org',
        local_government: 'Shagari',
        ward: 'Dandin Mahe',
        polling_unit_name: 'Dandin Mahe Market Square',
        polling_unit_code: '33-14-01-001',
        unique_token: 'tok-pu-3',
        party_name: 'APC',
        status: 'ACTIVE',
        id_card_status: 'APPROVED',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'ag-incident',
        agent_name: 'Zainab Umar',
        full_name: 'Zainab Umar',
        phone: '08030004444',
        auth_login_email: 'zainab@example.org',
        local_government: 'Shagari',
        ward: 'Dandin Mahe',
        polling_unit_name: 'Dandin Mahe Borehole Area',
        polling_unit_code: '33-14-01-003',
        unique_token: 'tok-pu-5',
        party_name: 'APC',
        status: 'ACTIVE',
        id_card_status: 'APPROVED',
        created_at: now,
        updated_at: now,
      },
    ]);
    mockTables.set('agent_assignments', [
      { id: 'asg-1', agent_id: 'ag-active-no-report', election_id: 'el-1', lga_id: 'lga-yabo', ward_id: 'ward-yabo-toranka', polling_unit_id: 'pu-1', status: 'ACTIVE', created_at: now, updated_at: now },
      { id: 'asg-3', agent_id: 'ag-submitted', election_id: 'el-1', lga_id: 'lga-shagari', ward_id: 'ward-shagari-dandin', polling_unit_id: 'pu-3', status: 'ACTIVE', created_at: now, updated_at: now },
      { id: 'asg-5', agent_id: 'ag-incident', election_id: 'el-1', lga_id: 'lga-shagari', ward_id: 'ward-shagari-dandin', polling_unit_id: 'pu-5', status: 'ACTIVE', created_at: now, updated_at: now },
    ]);
    mockTables.set('agent_id_cards', [
      { id: 'card-1', agent_id: 'ag-active-no-report', card_number: 'DY-2026-0001', verification_status: 'APPROVED', created_at: now, updated_at: now },
      { id: 'card-3', agent_id: 'ag-submitted', card_number: 'DY-2026-0003', verification_status: 'APPROVED', created_at: now, updated_at: now },
    ]);
    mockTables.set('election_reports', [
      {
        id: 'rep-pu-3',
        agent_id: 'ag-submitted',
        link_id: 'asg-3',
        agent_name: 'Ibrahim Sani',
        ward: 'Dandin Mahe',
        local_government: 'Shagari',
        polling_unit_name: 'Dandin Mahe Market Square',
        polling_unit_code: '33-14-01-001',
        total_registered_voters: 520,
        total_accredited_voters: 400,
        total_valid_votes: 390,
        rejected_votes: 10,
        danmaje_votes: 240,
        verification_status: 'VERIFIED',
        submitted_at: '2026-12-29T12:00:00.000Z',
      },
    ]);
    mockTables.set('election_incidents', [
      {
        id: 'inc-pu-5',
        agent_id: 'ag-incident',
        link_id: 'asg-5',
        agent_name: 'Zainab Umar',
        polling_unit_name: 'Dandin Mahe Borehole Area',
        polling_unit_code: '33-14-01-003',
        ward: 'Dandin Mahe',
        local_government: 'Shagari',
        category: 'Ballot Box Security',
        severity: 'Critical',
        description: 'Sensitive security incident reported for verification.',
        status: 'OPEN',
        submitted_at: '2026-12-29T12:30:00.000Z',
      },
    ]);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }
      const parsed = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();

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
        if (table === 'polling_units' && simulateMissingCoordinateColumns) {
          return new Response(
            JSON.stringify({ code: 'PGRST204', message: "Could not find the 'latitude' column of 'polling_units' in the schema cache" }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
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

    // Login & rotate initial Chief Admin password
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({ newPassword: ROTATED_CHIEF_PASS, confirmPassword: ROTATED_CHIEF_PASS }),
      });
      const rotJson = (await rotRes.json()) as Record<string, any>;
      assert.equal(rotRes.status, 200);
      tok = rotJson.token || rotJson.sessionToken;
    }
    chiefToken = tok;
    assert.ok(chiefToken);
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

  test('Public map endpoint enforces zero PII while authorized admin endpoint returns full relationship details', async () => {
    // 1. Admin endpoint must reject unauthenticated calls
    const unauthRes = await fetch(`${baseUrl}/api/admin/election/polling-units-map`);
    assert.equal(unauthRes.status, 401);

    // 2. Public endpoint must succeed with zero PII
    const pubRes = await fetch(`${baseUrl}/api/election/polling-units-map-public`);
    assert.equal(pubRes.status, 200);
    const pubJson = (await pubRes.json()) as Record<string, any>;
    const pubRaw = JSON.stringify(pubJson);
    assert.equal(pubRaw.includes('Musa Bello'), false);
    assert.equal(pubRaw.includes('08030001111'), false);
    assert.equal(pubRaw.includes('Sensitive security incident'), false);
    assert.equal(pubRaw.includes('DY-2026-0001'), false);
    assert.equal(pubRaw.includes('yakubusanishagari@gmail.com'), false);
    assert.equal(pubRaw.includes('coordinate_verified_by'), false);
    assert.equal(pubRaw.includes('coordinateVerifiedBy'), false);

    // 3. Stats calculated strictly from the 5 database polling units (never hardcoded 262)
    assert.equal(pubJson.stats.totalPollingUnits, 5);
    assert.equal(pubJson.stats.assignedPollingUnits, 4);
    assert.equal(pubJson.stats.unassignedPollingUnits, 1);
    assert.equal(pubJson.stats.reportsSubmitted, 1);
    assert.equal(pubJson.stats.reportsPending, 4);
    assert.equal(pubJson.stats.pollingUnitsWithIncidents, 1);
    assert.equal(pubJson.stats.criticalIncidentsCount, 1);
    assert.equal(pubJson.stats.unitsWithCoordinates, 3);
    assert.equal(pubJson.stats.unitsWithVerifiedCoordinates, 2);
    assert.equal(pubJson.stats.missingCoordinatesCount, 2);

    // 4. Authorized admin endpoint returns exact relationship statuses without confusing agent vs report status
    const adminRes = await fetch(`${baseUrl}/api/admin/election/polling-units-map`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.equal(adminRes.status, 200);
    const adminJson = (await adminRes.json()) as Record<string, any>;
    const byCode = new Map<string, any>(
      (adminJson.pollingUnits as any[]).map((pu) => [pu.code, pu])
    );

    const pu1 = byCode.get('33-23-04-001');
    assert.equal(pu1.agentStatus, 'ACTIVE');
    assert.equal(pu1.reportSubmissionStatus, 'PENDING');
    assert.equal(pu1.indicatorStatus, 'ACTIVE_AGENT');
    assert.equal(pu1.assignedAgent.fullName, 'Musa Bello');
    assert.equal(pu1.assignedAgent.idVerificationStatus, 'APPROVED');

    const pu2 = byCode.get('33-23-04-002');
    assert.equal(pu2.agentStatus, 'PENDING');
    assert.equal(pu2.reportSubmissionStatus, 'PENDING');
    assert.equal(pu2.indicatorStatus, 'PENDING_AGENT');
    assert.equal(pu2.hasCoordinates, false);
    assert.equal(pu2.latitude, null);
    assert.equal(pu2.longitude, null);

    const pu3 = byCode.get('33-14-01-001');
    assert.equal(pu3.agentStatus, 'ACTIVE');
    assert.equal(pu3.reportSubmissionStatus, 'VERIFIED');
    assert.equal(pu3.indicatorStatus, 'SUBMITTED_REPORT');
    assert.equal(pu3.latestReport.totalValidVotes, 390);

    const pu4 = byCode.get('33-14-01-002');
    assert.equal(pu4.agentStatus, null);
    assert.equal(pu4.assignmentStatus, 'UNASSIGNED');
    assert.equal(pu4.indicatorStatus, 'MISSING_AGENT');
    assert.equal(pu4.hasCoordinates, false);

    const pu5 = byCode.get('33-14-01-003');
    assert.equal(pu5.incidentStatus, 'CRITICAL');
    assert.equal(pu5.indicatorStatus, 'CRITICAL_INCIDENT');
    assert.equal(pu5.incidents[0].severity, 'Critical');
    assert.equal(pu5.hasCoordinates, true);
    assert.equal(pu5.coordinateVerified, false);

    // Ensure admin map response never contains coordinate_verified_by / coordinateVerifiedBy
    const adminRaw = JSON.stringify(adminJson);
    assert.equal(adminRaw.includes('coordinate_verified_by'), false);
    assert.equal(adminRaw.includes('coordinateVerifiedBy'), false);
  });

  test('Coordinate updates enforce RBAC, validation, fail-closed missing-column error, and verified persistence', async () => {
    // 1. Unauthenticated blocked
    const unauth = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latitude: 12.71, longitude: 5.01 }),
    });
    assert.equal(unauth.status, 401);

    // 2. Invalid coordinates rejected
    const badCoord = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ latitude: 95, longitude: 200 }),
    });
    assert.equal(badCoord.status, 400);

    // 2b. Verified coordinates with missing/null latitude or longitude rejected
    const nullLatVerified = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ latitude: null, longitude: 5.0211, verified: true }),
    });
    assert.equal(nullLatVerified.status, 400);

    const missingLngVerified = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ latitude: 12.7155, verified: true }),
    });
    assert.equal(missingLngVerified.status, 400);

    // 3. Missing DB coordinate columns fail closed with 409 COORDINATE_COLUMNS_MISSING
    simulateMissingCoordinateColumns = true;
    const missingColRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ latitude: 12.7155, longitude: 5.0211, source: 'Field GPS' }),
    });
    assert.equal(missingColRes.status, 409);
    const missingColJson = (await missingColRes.json()) as Record<string, any>;
    assert.equal(missingColJson.code, 'COORDINATE_COLUMNS_MISSING');
    // Cached state must remain untouched (null) when DB write fails
    const pu2AfterFail = mockTables.get('polling_units')!.find((r) => r.id === 'pu-2')!;
    assert.equal(pu2AfterFail.latitude, null);
    simulateMissingCoordinateColumns = false;

    // 4. Valid coordinates persist cleanly with verification metadata
    const saveRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ latitude: 12.7155, longitude: 5.0211, verified: true, source: 'Field GPS' }),
    });
    assert.equal(saveRes.status, 200);
    const saveJson = (await saveRes.json()) as Record<string, any>;
    assert.equal(saveJson.success, true);
    assert.equal(saveJson.pollingUnit.latitude, 12.7155);
    assert.equal(saveJson.pollingUnit.longitude, 5.0211);
    assert.equal(saveJson.pollingUnit.coordinateVerified, true);

    const pu2Db = mockTables.get('polling_units')!.find((r) => r.id === 'pu-2')!;
    assert.equal(pu2Db.latitude, 12.7155);
    assert.equal(pu2Db.longitude, 5.0211);
    assert.equal(pu2Db.coordinate_verified, true);
    assert.equal('coordinate_verified_by' in pu2Db, false);
    assert.equal('coordinateVerifiedBy' in saveJson.pollingUnit, false);
    assert.equal('coordinate_verified_by' in saveJson.pollingUnit, false);

    // 5. Clear coordinates resets back to null cleanly
    const clearRes = await fetch(`${baseUrl}/api/admin/polling-units/pu-2/coordinates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ clear: true }),
    });
    assert.equal(clearRes.status, 200);
    assert.equal(pu2Db.latitude, null);
    assert.equal(pu2Db.longitude, null);
    assert.equal(pu2Db.coordinate_verified, false);
  });

  test('Migration 0018 is strictly additive with zero destructive SQL statements', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/0018_polling_units_coordinates.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.match(sql, /ADD COLUMN IF NOT EXISTS latitude/i);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS longitude/i);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS coordinate_verified/i);
    assert.match(sql, /chk_polling_units_verified_requires_coords/i);
    assert.equal(/coordinate_verified_by/i.test(sql), false);
    assert.equal(/\b(DROP\s+TABLE|DELETE\s+FROM|TRUNCATE\s+TABLE|ON\s+DELETE\s+CASCADE)\b/i.test(sql), false);
  });
});
