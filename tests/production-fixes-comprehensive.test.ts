import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { buildUniqueAgentCardNumber, electionStore } from '../server/election.ts';
import { LEGACY_CLEANUP_BACKUP_TABLE } from '../server/recycleBin.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { resetVaultInitFlagForTests } from '../server/uploads.ts';

const MOCK_SUPABASE_ORIGIN = 'https://nfnoeejwdtcrmynxffud.supabase.co';
const MOCK_PROJECT_REF = 'nfnoeejwdtcrmynxffud';
const INITIAL_ADMIN_PASS = 'InitChiefPass#2026!';
const ROTATED_CHIEF_PASS = 'RotatedChiefPass#2026!';
const CM_INIT_PASS = 'InitCmPass#2026!';
const CM_ROTATED_PASS = 'RotatedCmPass#2026!';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.mock_sig_prod_fixes`;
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

function getPkColumn(table: string): string {
  switch (table) {
    case 'agent_card_verifications':
      return 'token';
    case 'portal_settings':
      return 'key';
    case 'blocked_ips':
      return 'ip_address';
    case 'translations':
      return 'lang';
    case 'global_deleted_records':
      return 'id';
    default:
      return 'id';
  }
}

describe('Critical Production Fixes — Agent Identity, Global Backup/Restore, and ID Card Integrity', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  let tmpDir = '';
  let server: http.Server;
  let baseUrl = '';
  let chiefToken = '';
  let contentMgrToken = '';

  const mockTables = new Map<string, Array<Record<string, unknown>>>();
  const mockStorage = new Map<string, { bytes: Buffer; mimeType: string }>();
  const legacyTableMutations: Array<{ method: string; pathname: string }> = [];

  function resolveMockRole(headers: Headers): string {
    const auth = headers.get('authorization') || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const apiKey = headers.get('apikey') || '';
    const tok = bearer || apiKey;
    if (tok === VALID_SERVICE_ROLE_JWT) return 'service_role';
    if (tok === ANON_ROLE_JWT) return 'anon';
    return 'anon';
  }

  async function loginAdmin(email: string, password: string, rotateTo?: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe: false }),
    });
    assert.strictEqual(res.status, 200, `Login failed for ${email}`);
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

  function resetMockTables(): void {
    mockTables.clear();
    mockStorage.clear();
    legacyTableMutations.length = 0;

    const allTables = [
      'admin_users',
      'blocked_ips',
      'admin_sessions',
      'audit_logs',
      'portal_settings',
      'portal_stats',
      'translations',
      'projects',
      'legislative_records',
      'empowerment_programs',
      'news_articles',
      'gallery_media',
      'contact_messages',
      'empowerment_applications',
      'application_drafts',
      'petitions',
      'town_hall_topics',
      'media_vault_assets',
      'media_engagement',
      'analytics_events',
      'portal_backups',
      'recycle_bin_entries',
      'recycle_bin_audit_logs',
      'global_deleted_records',
      LEGACY_CLEANUP_BACKUP_TABLE,
      'polling_unit_agents',
      'agent_assignments',
      'agent_id_cards',
      'agent_card_verifications',
      'election_reports',
      'candidate_vote_scores',
      'ec8a_documents',
      'election_incidents',
      'notifications',
      'verification_records',
      'election_audit_logs',
      'custom_future_table',
    ];
    for (const t of allTables) {
      mockTables.set(t, []);
    }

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
    mockTables.set('wards', [
      { id: 'ward-yabo-1', lga_id: 'lga-yabo', lga_name: 'Yabo', name: 'Yabo Central Ward', code: '01/05/01' },
    ]);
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
      {
        id: 'pu-002',
        lga_id: 'lga-yabo',
        ward_id: 'ward-yabo-1',
        lga_name: 'Yabo',
        ward_name: 'Yabo Central Ward',
        code: '01/05/01/002',
        name: 'Magajin Gari Yabo',
        registered_voters: 450,
      },
    ]);

    // Seed legacy 19-record table row to confirm it stays strictly untouched
    mockTables.set(LEGACY_CLEANUP_BACKUP_TABLE, [
      {
        id: 'legacy-19-01',
        storage_bucket: 'media-vault',
        storage_path: 'agents/orphaned/legacy-1.jpg',
        original_name: 'legacy-1.jpg',
        size_bytes: 1024,
      },
    ]);
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'danmaje-prod-fixes-'));
    resetMockTables();

    process.env.PERSISTENT_DATA_DIR = tmpDir;
    process.env.SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.VITE_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
    process.env.SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.VITE_SUPABASE_ANON_KEY = ANON_ROLE_JWT;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SERVICE_ROLE_JWT;
    process.env.ADMIN_INITIAL_PASSWORD = INITIAL_ADMIN_PASS;
    process.env.PORTAL_BACKUP_SECRET = 'test-prod-fixes-secret-key-32-chars!!';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
        return origFetch(input, init);
      }

      const parsed = new URL(urlStr);
      const pathname = parsed.pathname;
      const method = (init?.method || 'GET').toUpperCase();
      const headers = new Headers(init?.headers);
      const role = resolveMockRole(headers);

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
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (pathname.startsWith('/storage/v1/object/')) {
        const rest = pathname.replace('/storage/v1/object/', '');
        const withoutPublic = rest.startsWith('public/') ? rest.slice('public/'.length) : rest;
        const slashIdx = withoutPublic.indexOf('/');
        const bucket = decodeURIComponent(slashIdx >= 0 ? withoutPublic.slice(0, slashIdx) : withoutPublic);
        const objPath = decodeURIComponent(slashIdx >= 0 ? withoutPublic.slice(slashIdx + 1) : '');
        const storageKey = `${bucket}/${objPath}`;

        if (method === 'HEAD' || method === 'GET') {
          const item = mockStorage.get(storageKey);
          if (!item) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
          return new Response(method === 'HEAD' ? null : new Uint8Array(item.bytes), {
            status: 200,
            headers: { 'Content-Type': item.mimeType, 'Content-Length': String(item.bytes.length) },
          });
        }
        if (method === 'POST' || method === 'PUT') {
          const buf =
            init?.body instanceof Uint8Array || Buffer.isBuffer(init?.body)
              ? Buffer.from(init.body as Uint8Array)
              : Buffer.from(String(init?.body || ''), 'utf8');
          mockStorage.set(storageKey, {
            bytes: buf,
            mimeType: headers.get('content-type') || 'application/octet-stream',
          });
          return new Response(JSON.stringify({ Key: storageKey }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'DELETE') {
          mockStorage.delete(storageKey);
          return new Response(JSON.stringify({ message: 'Deleted' }), { status: 200 });
        }
      }

      if (pathname.startsWith('/auth/v1/admin/users')) {
        if (method === 'POST') {
          const authBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
          const uid = `auth-uid-${Math.random().toString(36).slice(2, 10)}`;
          const user = { id: uid, ...authBody };
          return new Response(JSON.stringify({ id: uid, user }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ users: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname.startsWith('/auth/v1/')) {
        return new Response(JSON.stringify({ users: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (pathname.startsWith('/rest/v1/rpc/')) {
        const rpcName = pathname.replace('/rest/v1/rpc/', '');
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

        if (rpcName === 'attach_global_delete_trigger_to_all_tables') {
          return new Response(
            JSON.stringify({ ok: true, table_count: 46, attached_tables: ['custom_future_table'] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (rpcName === 'restore_global_deleted_record' || rpcName === 'restore_deleted_record') {
          const backupId = String(body.p_backup_id || '');
          const gdrRows = mockTables.get('global_deleted_records') || [];
          const rec = gdrRows.find((r) => String(r.id) === backupId);
          if (!rec) {
            return new Response(
              JSON.stringify({ ok: false, error: `Backup ${backupId} not found` }),
              { status: 404, headers: { 'Content-Type': 'application/json' } }
            );
          }
          const tableName = String(rec.source_table || '');
          const rowData = (rec.row_data || {}) as Record<string, unknown>;
          const targetRows = mockTables.get(tableName) || [];

          // Simulate FK dependency check: election_reports require polling_unit_agents row when agent_id is set
          if (tableName === 'election_reports' && rowData.agent_id) {
            const parentExists = (mockTables.get('polling_unit_agents') || []).some(
              (a) => String(a.id) === String(rowData.agent_id)
            );
            if (!parentExists) {
              return new Response(
                JSON.stringify({
                  ok: false,
                  error: `violates foreign key constraint: agent_id "${String(rowData.agent_id)}" not found`,
                  code: '23503',
                }),
                { status: 409, headers: { 'Content-Type': 'application/json' } }
              );
            }
          }

          const pkCol = getPkColumn(tableName);
          const idx = targetRows.findIndex((r) => String(r[pkCol]) === String(rowData[pkCol]));
          if (idx >= 0) {
            return new Response(
              JSON.stringify({
                ok: false,
                code: 'DUPLICATE_ID',
                error: `Duplicate primary key in ${tableName}`,
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } }
            );
          }
          targetRows.push({ ...rowData });
          mockTables.set(tableName, targetRows);

          rec.status = 'restored';
          rec.restored_at = new Date().toISOString();
          rec.restored_by = String(body.p_restored_by || 'admin');

          return new Response(
            JSON.stringify({
              ok: true,
              backup_id: backupId,
              table_name: tableName,
              record_id: rec.record_id,
              restored_row: rowData,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        // Fall through to REST fallback for deactivate_agent_soft / reactivate_agent_soft / delete_single_election_report
        return new Response(
          JSON.stringify({ code: 'PGRST202', message: `RPC ${rpcName} not mocked` }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.replace('/rest/v1/', '').split('/')[0];
        if (table === LEGACY_CLEANUP_BACKUP_TABLE && method !== 'GET' && method !== 'HEAD') {
          legacyTableMutations.push({ method, pathname });
          return new Response(
            JSON.stringify({ code: '42501', message: 'Legacy table is immutable' }),
            { status: 403 }
          );
        }

        const rows = mockTables.get(table) || [];

        if (method === 'GET' || method === 'HEAD') {
          let matched = rows.filter((r) => rowMatchesUrlFilters(r, parsed.searchParams));
          const orderSpec = parsed.searchParams.get('order');
          if (orderSpec) {
            const [col, dir] = orderSpec.split('.');
            matched = [...matched].sort((a, b) => {
              const av = String(a[col] ?? '');
              const bv = String(b[col] ?? '');
              return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
            });
          }
          const limit = parsed.searchParams.get('limit') ? Number(parsed.searchParams.get('limit')) : undefined;
          const offset = parsed.searchParams.get('offset') ? Number(parsed.searchParams.get('offset')) : 0;
          if (offset > 0) matched = matched.slice(offset);
          if (limit !== undefined && Number.isFinite(limit)) matched = matched.slice(0, limit);
          return new Response(method === 'HEAD' ? null : JSON.stringify(matched), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Range': `0-${Math.max(0, matched.length - 1)}/${matched.length}`,
            },
          });
        }

        if (role !== 'service_role') {
          return new Response(JSON.stringify({ code: '42501', message: `permission denied for ${table}` }), {
            status: 403,
          });
        }

        if (table === 'recycle_bin_audit_logs') {
          const preferHeader = headers.get('prefer') || '';
          if (method !== 'POST' || preferHeader.includes('resolution=merge-duplicates')) {
            return new Response(
              JSON.stringify({
                code: '42501',
                message: 'recycle_bin_audit_logs is strictly append-only (no UPDATE, DELETE, or merge-duplicates UPSERT)',
              }),
              { status: 403 }
            );
          }
        }

        if (table === 'global_deleted_records' && method === 'PATCH') {
          const payload = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
          const validCols = new Set(['status', 'restored_at', 'restored_by']);
          for (const col of Object.keys(payload)) {
            if (!validCols.has(col)) {
              return new Response(
                JSON.stringify({
                  code: 'PGRST204',
                  message: `Could not find column '${col}' of 'global_deleted_records' in schema cache`,
                }),
                { status: 400 }
              );
            }
          }
        }

        if (method === 'POST' || method === 'PATCH') {
          const payload = init?.body ? JSON.parse(String(init.body)) : [];
          const incoming = Array.isArray(payload) ? payload : [payload];
          const pkCol = parsed.searchParams.get('on_conflict') || getPkColumn(table);
          const prefer = headers.get('prefer') || '';
          const isUpsert = prefer.includes('resolution=merge-duplicates') || method === 'PATCH';

          if (method === 'PATCH' && parsed.searchParams.size > 0) {
            for (const row of rows) {
              if (rowMatchesUrlFilters(row, parsed.searchParams)) {
                Object.assign(row, incoming[0]);
              }
            }
            mockTables.set(table, rows);
            return new Response(JSON.stringify(incoming), { status: 200 });
          }

          for (const item of incoming) {
            const keyVal = item[pkCol];
            const idx = keyVal !== undefined && keyVal !== null ? rows.findIndex((r) => r[pkCol] === keyVal) : -1;
            if (idx >= 0) {
              if (!isUpsert && prefer.includes('resolution=ignore-duplicates')) continue;
              rows[idx] = { ...rows[idx], ...item };
            } else {
              rows.push({ ...item });
            }
          }
          mockTables.set(table, rows);
          return new Response(JSON.stringify(incoming), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'DELETE') {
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

    const cmRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        name: 'Content Manager QA',
        email: 'cm-qa@danmajeyabo.test',
        role: 'Content Manager',
        initialPassword: CM_INIT_PASS,
      }),
    });
    assert.strictEqual(cmRes.status, 201);
    contentMgrToken = await loginAdmin('cm-qa@danmajeyabo.test', CM_INIT_PASS, CM_ROTATED_PASS);
  });

  after(async () => {
    globalThis.fetch = origFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in origEnv)) delete process.env[key];
    }
    Object.assign(process.env, origEnv);
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Issue 1: Single report delete, assignment removal, deactivate/archive, and reactivate preserve agent identity & credentials', async () => {
    const regPassword = 'AgentStrongPassword#2026!';
    const regRes = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Usman Bello Identity',
        username: 'usman.identity',
        gender: 'Male',
        phone: '+2348034445566',
        email: 'usman.identity@example.test',
        lgaId: 'lga-yabo',
        localGovernment: 'Yabo',
        wardId: 'ward-yabo-1',
        ward: 'Yabo Central Ward',
        pollingUnitId: 'pu-001',
        pollingUnitName: 'Primary School Yabo',
        pollingUnitCode: '01/05/01/001',
        password: regPassword,
        confirmPassword: regPassword,
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const regBody = (await regRes.json()) as { agentToken: string; agent: { id: string } };
    const agentId = regBody.agent.id;

    // Approve agent
    const approveRes = await fetch(`${baseUrl}/api/admin/agents/${agentId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ decision: 'APPROVE', notes: 'Approved for election day' }),
    });
    assert.strictEqual(approveRes.status, 200);

    // Agent logs in and submits an election report
    const loginRes1 = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.identity', password: regPassword }),
    });
    assert.strictEqual(loginRes1.status, 200);
    const session1 = ((await loginRes1.json()) as { agentToken: string }).agentToken;

    const repRes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session1}` },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 310,
        totalValidVotes: 300,
        rejectedVotes: 10,
        danmajeVotes: 200,
        opponentVotes: 100,
        otherPartyVotes: 0,
        notes: 'Initial report submitted',
      }),
    });
    assert.strictEqual(repRes.status, 201);
    const reportId = ((await repRes.json()) as { report: { id: string } }).report.id;

    // 1A. Delete ONLY the single report -> agent identity, password, PU, and credentials MUST remain intact
    const delRepRes = await fetch(`${baseUrl}/api/admin/reports/${reportId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ reason: 'Erroneous tally — agent to re-submit', resetAgentSubmissionStatus: true }),
    });
    assert.strictEqual(delRepRes.status, 200);
    const delRepBody = (await delRepRes.json()) as {
      success: boolean;
      backupEntryId?: string;
      agentPreserved: boolean;
    };
    assert.strictEqual(delRepBody.success, true);
    assert.strictEqual(delRepBody.agentPreserved, true);
    assert.ok(delRepBody.backupEntryId, 'Single report deletion must create Recycle Bin backup');
    assert.ok(!electionStore.state.electionReports.some((r) => r.id === reportId));

    const preservedAgentAfterRepDel = electionStore.state.agents.find((a) => a.id === agentId);
    assert.ok(preservedAgentAfterRepDel, 'Agent record must NEVER be deleted when removing a report');
    assert.strictEqual(preservedAgentAfterRepDel.fullName, 'Usman Bello Identity');
    assert.strictEqual(preservedAgentAfterRepDel.pollingUnitName, 'Primary School Yabo');
    assert.strictEqual(preservedAgentAfterRepDel.isUsed, false);

    // Agent can log in with same credentials and submit a corrected report!
    const loginRes2 = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.identity', password: regPassword }),
    });
    assert.strictEqual(loginRes2.status, 200);
    const session2 = ((await loginRes2.json()) as { agentToken: string }).agentToken;

    const resubmitRes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session2}` },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 320,
        totalValidVotes: 315,
        rejectedVotes: 5,
        danmajeVotes: 225,
        opponentVotes: 90,
        otherPartyVotes: 0,
        notes: 'Corrected report submission',
      }),
    });
    assert.strictEqual(resubmitRes.status, 201);

    // 1B. Remove polling unit assignment ONLY -> agent keeps identity & login, cannot submit new report
    const removeAsgRes = await fetch(`${baseUrl}/api/admin/agents/${agentId}/assignment`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ mode: 'DELETE', reason: 'Reassigning polling unit' }),
    });
    assert.strictEqual(removeAsgRes.status, 200);
    const removeAsgBody = (await removeAsgRes.json()) as {
      success: boolean;
      backupEntryId?: string;
      identityPreserved: boolean;
      agent: { pollingUnitName: string };
    };
    assert.strictEqual(removeAsgBody.success, true);
    assert.strictEqual(removeAsgBody.identityPreserved, true);
    assert.strictEqual(removeAsgBody.agent.pollingUnitName, 'Unassigned — Awaiting Assignment');
    assert.ok(removeAsgBody.backupEntryId, 'Assignment removal must back up into agent_assignments module');

    // Login still works while unassigned, but report submission returns 400 AGENT_UNASSIGNED
    const loginUnassigned = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.identity', password: regPassword }),
    });
    assert.strictEqual(loginUnassigned.status, 200);
    const sessionUnassigned = ((await loginUnassigned.json()) as { agentToken: string }).agentToken;

    const blockedRepRes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionUnassigned}` },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 200,
        totalValidVotes: 195,
        rejectedVotes: 5,
        danmajeVotes: 120,
        opponentVotes: 75,
        otherPartyVotes: 0,
      }),
    });
    assert.strictEqual(blockedRepRes.status, 400);
    const blockedRepBody = (await blockedRepRes.json()) as { code?: string };
    assert.strictEqual(blockedRepBody.code, 'AGENT_UNASSIGNED');

    // 1C. Soft deactivate -> login returns 403 AGENT_DEACTIVATED with accountPreserved: true
    const deactRes = await fetch(`${baseUrl}/api/admin/agents/${agentId}/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ mode: 'DEACTIVATE', reason: 'Temporary leave', revokeAssignment: true }),
    });
    assert.strictEqual(deactRes.status, 200);

    const loginDeact = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.identity', password: regPassword }),
    });
    assert.strictEqual(loginDeact.status, 403);
    const loginDeactBody = (await loginDeact.json()) as { code?: string; accountPreserved?: boolean };
    assert.strictEqual(loginDeactBody.code, 'AGENT_DEACTIVATED');
    assert.strictEqual(loginDeactBody.accountPreserved, true);

    // Archive -> login returns 403 AGENT_ARCHIVED with accountPreserved: true
    const archRes = await fetch(`${baseUrl}/api/admin/agents/${agentId}/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ mode: 'ARCHIVE', reason: 'Moved out of ward', revokeAssignment: true }),
    });
    assert.strictEqual(archRes.status, 200);
    const loginArch = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.identity', password: regPassword }),
    });
    assert.strictEqual(loginArch.status, 403);
    const loginArchBody = (await loginArch.json()) as { code?: string; accountPreserved?: boolean };
    assert.strictEqual(loginArchBody.code, 'AGENT_ARCHIVED');
    assert.strictEqual(loginArchBody.accountPreserved, true);

    // 1D. Reactivate -> same account & credentials immediately work again without re-registration!
    const reactRes = await fetch(`${baseUrl}/api/admin/agents/${agentId}/reactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({ targetStatus: 'VERIFIED', reactivateAssignment: true }),
    });
    assert.strictEqual(reactRes.status, 200);

    const loginReact = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'usman.identity', password: regPassword }),
    });
    assert.strictEqual(loginReact.status, 200);
    const reactBody = (await loginReact.json()) as { agent: { id: string; status: string } };
    assert.strictEqual(reactBody.agent.id, agentId);
    assert.strictEqual(reactBody.agent.status, 'ACTIVE');
  });

  test('Issue 2: Global trigger records across modules use verified schema, restore safely, append audit logs strictly, and guard unauthorized restores', async () => {
    const nowIso = new Date().toISOString();
    mockTables.set('global_deleted_records', [
      {
        id: 101,
        source_schema: 'public',
        source_table: 'projects',
        record_id: { id: 'proj-gdr-101' },
        deleted_by: 'service_role',
        deleted_by_email: 'yakubusanishagari@gmail.com',
        deleted_at: nowIso,
        restored_at: null,
        restored_by: null,
        status: 'deleted',
        row_data: {
          id: 'proj-gdr-101',
          title: 'Shagari Solar Water Scheme',
          category: 'Water & Sanitation',
          location: 'Shagari',
          status: 'Completed',
          description: 'Restored via global delete trigger.',
        },
      },
      {
        id: 102,
        source_schema: 'public',
        source_table: 'election_reports',
        record_id: { id: 'rep-gdr-orphan-102' },
        deleted_by: 'postgres',
        deleted_by_email: 'db_trigger_direct',
        deleted_at: nowIso,
        restored_at: null,
        restored_by: null,
        status: 'deleted',
        row_data: {
          id: 'rep-gdr-orphan-102',
          agent_id: 'ag-missing-parent-999',
          danmaje_votes: 120,
          opponent_votes: 45,
        },
      },
      {
        id: 103,
        source_schema: 'public',
        source_table: 'custom_future_table',
        record_id: { id: 'fut-103' },
        deleted_by: 'postgres',
        deleted_by_email: 'migration_test',
        deleted_at: nowIso,
        restored_at: null,
        restored_by: null,
        status: 'deleted',
        row_data: {
          id: 'fut-103',
          label: 'Future Migration Record',
        },
      },
      {
        id: 104,
        source_schema: 'public',
        source_table: 'agent_id_cards',
        record_id: { id: 'card-unauth-104' },
        deleted_by: 'postgres',
        deleted_by_email: 'db_trigger_direct',
        deleted_at: nowIso,
        restored_at: null,
        restored_by: null,
        status: 'deleted',
        row_data: {
          id: 'card-unauth-104',
          agent_id: 'ag-deactivated-parent-104',
          card_number: 'DAN-YAB-UNAUTH104',
          full_name: 'Deactivated Agent Name',
          verification_status: 'APPROVED',
          qr_verification_token: 'qr-unauth-104',
        },
      },
    ]);

    mockTables.set('polling_unit_agents', [
      {
        id: 'ag-deactivated-parent-104',
        full_name: 'Deactivated Agent Name',
        status: 'DEACTIVATED',
        id_card_status: 'NOT_ENROLLED',
        is_active: false,
      },
    ]);

    // List all Recycle Bin entries and verify gdr_* records surface across all modules
    const listAllRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries?limit=100`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(listAllRes.status, 200);
    const listAll = (await listAllRes.json()) as {
      entries: Array<{ id: string; moduleKey: string; sourceTable: string; sourceRecordId: string; isVirtualGlobalTrigger?: boolean }>;
      moduleBreakdown?: Record<string, number>;
    };
    const gdrProj = listAll.entries.find((e) => e.id === 'gdr_101');
    const gdrRep = listAll.entries.find((e) => e.id === 'gdr_102');
    const gdrFuture = listAll.entries.find((e) => e.id === 'gdr_103');
    assert.ok(gdrProj && gdrProj.moduleKey === 'projects' && gdrProj.sourceRecordId === 'proj-gdr-101' && gdrProj.isVirtualGlobalTrigger);
    assert.ok(gdrRep && gdrRep.moduleKey === 'election_reports' && gdrRep.isVirtualGlobalTrigger);
    assert.ok(gdrFuture && gdrFuture.moduleKey === 'database_records' && gdrFuture.isVirtualGlobalTrigger);

    // Filter by future database_records module
    const filterFutureRes = await fetch(
      `${baseUrl}/api/admin/recycle-bin/entries?module=database_records`,
      { headers: { Authorization: `Bearer ${chiefToken}` } }
    );
    assert.strictEqual(filterFutureRes.status, 200);
    const filterFuture = (await filterFutureRes.json()) as { entries: Array<{ id: string }> };
    assert.ok(filterFuture.entries.some((e) => e.id === 'gdr_103'));
    assert.ok(!filterFuture.entries.some((e) => e.id === 'gdr_101'));

    // Restore project trigger snapshot -> updates global_deleted_records.status = 'restored' & inserts row
    const restoreProjRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/gdr_101/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(restoreProjRes.status, 200);
    assert.ok((mockTables.get('projects') || []).some((p) => p.id === 'proj-gdr-101'));
    const gdr101After = (mockTables.get('global_deleted_records') || []).find((r) => String(r.id) === '101');
    assert.strictEqual(gdr101After?.status, 'restored');

    // Append-only recycle_bin_audit_logs check: restore succeeded logged cleanly without UPDATE/UPSERT failure
    const auditLogs = mockTables.get('recycle_bin_audit_logs') || [];
    assert.ok(auditLogs.some((l) => l.action === 'RESTORE_SUCCEEDED' && l.entry_id === 'gdr_101'));

    // Restore unauthorized ID card whose parent agent is DEACTIVATED/NOT_ENROLLED -> blocked safely (409 NOT_ELIGIBLE)
    const restoreUnauthCardRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/gdr_104/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(restoreUnauthCardRes.status, 409);

    // Restore report whose FK parent agent is missing -> must fail safely (non-2xx) without crashing
    const restoreOrphanRes = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/gdr_102/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.ok(restoreOrphanRes.status >= 400 && restoreOrphanRes.status < 500);

    // Health endpoint reports globalTriggerTableReachable & row count
    const healthRes = await fetch(`${baseUrl}/api/admin/recycle-bin/health`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      globalTriggerTableReachable?: boolean;
      globalTriggerRowCount?: number;
    };
    assert.strictEqual(health.globalTriggerTableReachable, true);
    assert.strictEqual(health.globalTriggerRowCount, 4);

    // ensure-triggers: Chief Admin succeeds; Content Manager blocked with 403
    const deniedTrigRes = await fetch(`${baseUrl}/api/admin/recycle-bin/ensure-triggers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${contentMgrToken}` },
    });
    assert.strictEqual(deniedTrigRes.status, 403);

    const okTrigRes = await fetch(`${baseUrl}/api/admin/recycle-bin/ensure-triggers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(okTrigRes.status, 200);
    const trigBody = (await okTrigRes.json()) as { ok: boolean; tableCount?: number };
    assert.strictEqual(trigBody.ok, true);
    assert.strictEqual(trigBody.tableCount, 46);

    // Non-Chief Admin permanent delete blocked with 403
    const deniedPermDel = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/gdr_103/permanent-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${contentMgrToken}` },
      body: JSON.stringify({
        confirmPermanentDelete: true,
        confirmBackupNoLongerNeeded: true,
        confirmationPhrase: 'PERMANENTLY DELETE',
        reason: 'Unauthorized role attempt',
      }),
    });
    assert.strictEqual(deniedPermDel.status, 403);

    // Chief Admin permanent delete on gdr_103 uses verified schema (status = 'permanently_deleted') & creates tombstone
    const chiefPermDel = await fetch(`${baseUrl}/api/admin/recycle-bin/entries/gdr_103/permanent-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chiefToken}` },
      body: JSON.stringify({
        confirmPermanentDelete: true,
        confirmBackupNoLongerNeeded: true,
        confirmationPhrase: 'PERMANENTLY DELETE',
        reason: 'Verified permanent delete of future test table record',
      }),
    });
    assert.strictEqual(chiefPermDel.status, 200);
    const gdr103After = (mockTables.get('global_deleted_records') || []).find((r) => String(r.id) === '103');
    assert.strictEqual(gdr103After?.status, 'permanently_deleted');

    // Legacy 19-record table stays completely untouched
    assert.strictEqual(legacyTableMutations.length, 0);
    assert.strictEqual(mockTables.get(LEGACY_CLEANUP_BACKUP_TABLE)?.length, 1);

    // No SUPABASE_SERVICE_ROLE_KEY secret usage in frontend src/
    const srcFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) srcFiles.push(full);
      }
    };
    walk(path.join(process.cwd(), 'src'));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      assert.ok(
        !/process\.env\.SUPABASE_SERVICE_ROLE_KEY|import\.meta\.env\.[A-Z_]*SERVICE_ROLE/.test(content),
        `Service role key must never be read inside frontend file ${file}`
      );
    }
  });

  test('Issue 3: Unique card numbers, strict QR identity binding, required admin PDF agentId, and mismatch audit/reconcile', async () => {
    const nowIso = new Date().toISOString();

    // 3A. Verify card number collision resistance for identical LGA + shared last-4 suffix
    const agA = { id: 'ag-abc1-9999', localGovernment: 'Yabo' } as any;
    const agB = { id: 'ag-xyz2-9999', localGovernment: 'Yabo' } as any;
    const cardNumA = buildUniqueAgentCardNumber(agA, [agA, agB], []);
    const cardNumB = buildUniqueAgentCardNumber(agB, [agA, agB], [{ agentId: agA.id, cardNumber: cardNumA }] as any);
    assert.notStrictEqual(cardNumA, cardNumB, 'Two agents sharing last-4 ID characters must get distinct card numbers');

    // 3B. Seed two real agents with valid cards + deliberately corrupt card B's display name/PU
    const agent1 = {
      id: 'ag-card-bind-1',
      fullName: 'Aminu Yabo One',
      agentName: 'Aminu Yabo One',
      phone: '+2348010000001',
      email: 'aminu1@example.test',
      ward: 'Yabo Central Ward',
      wardName: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Primary School Yabo',
      pollingUnitCode: '01/05/01/001',
      electionId: 'elec-2026-yabo-shagari',
      token: 'tok-bind-1',
      uniqueToken: 'tok-bind-1',
      password: 'hashed_password_1',
      isUsed: false,
      status: 'VERIFIED' as const,
      idCardStatus: 'APPROVED' as const,
      idCardNumber: 'DAN-YAB-BIND01',
      createdAt: nowIso,
    };
    const agent2 = {
      id: 'ag-card-bind-2',
      fullName: 'Halima Shagari Two',
      agentName: 'Halima Shagari Two',
      phone: '+2348010000002',
      email: 'halima2@example.test',
      ward: 'Yabo Central Ward',
      wardName: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Magajin Gari Yabo',
      pollingUnitCode: '01/05/01/002',
      electionId: 'elec-2026-yabo-shagari',
      token: 'tok-bind-2',
      uniqueToken: 'tok-bind-2',
      password: 'hashed_password_2',
      isUsed: false,
      status: 'VERIFIED' as const,
      idCardStatus: 'APPROVED' as const,
      idCardNumber: 'DAN-YAB-BIND02',
      createdAt: nowIso,
    };
    electionStore.state.agents.push(agent1, agent2);
    electionStore.state.agentIdCards.push(
      {
        id: 'card-bind-1',
        agentId: agent1.id,
        cardNumber: 'DAN-YAB-BIND01',
        fullName: agent1.fullName,
        gender: 'Male',
        phone: agent1.phone,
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
        qrVerificationToken: 'qr-bind-1',
        history: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'card-bind-2',
        agentId: agent2.id,
        // Deliberately mismatched card name & PU!
        cardNumber: 'DAN-YAB-BIND02',
        fullName: 'WRONG PERSON NAME',
        gender: 'Female',
        phone: agent2.phone,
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
        qrVerificationToken: 'qr-bind-2',
        history: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      }
    );
    mockTables.set('polling_unit_agents', [
      {
        id: agent1.id,
        full_name: agent1.fullName,
        agent_name: agent1.agentName,
        phone: agent1.phone,
        email: agent1.email,
        local_government: agent1.localGovernment,
        ward: agent1.ward,
        polling_unit_name: agent1.pollingUnitName,
        polling_unit_code: agent1.pollingUnitCode,
        unique_token: agent1.uniqueToken,
        status: agent1.status,
        id_card_status: agent1.idCardStatus,
        id_card_number: agent1.idCardNumber,
        is_active: true,
        is_used: false,
        election_id: agent1.electionId,
        created_at: nowIso,
      },
      {
        id: agent2.id,
        full_name: agent2.fullName,
        agent_name: agent2.agentName,
        phone: agent2.phone,
        email: agent2.email,
        local_government: agent2.localGovernment,
        ward: agent2.ward,
        polling_unit_name: agent2.pollingUnitName,
        polling_unit_code: agent2.pollingUnitCode,
        unique_token: agent2.uniqueToken,
        status: agent2.status,
        id_card_status: agent2.idCardStatus,
        id_card_number: agent2.idCardNumber,
        is_active: true,
        is_used: false,
        election_id: agent2.electionId,
        created_at: nowIso,
      },
    ]);
    mockTables.set('agent_id_cards', [
      {
        id: 'card-bind-1',
        agent_id: agent1.id,
        card_number: 'DAN-YAB-BIND01',
        full_name: agent1.fullName,
        phone: agent1.phone,
        party_name: 'APC',
        designation: 'Polling Unit Agent',
        local_government: 'Yabo',
        ward: 'Yabo Central Ward',
        polling_unit_name: 'Primary School Yabo',
        polling_unit_code: '01/05/01/001',
        verification_status: 'APPROVED',
        qr_verification_token: 'qr-bind-1',
        issue_date: '2026-01-01',
        expiry_date: '2028-01-01',
        created_at: nowIso,
      },
      {
        id: 'card-bind-2',
        agent_id: agent2.id,
        card_number: 'DAN-YAB-BIND02',
        full_name: 'WRONG PERSON NAME',
        phone: agent2.phone,
        party_name: 'APC',
        designation: 'Polling Unit Agent',
        local_government: 'Yabo',
        ward: 'Yabo Central Ward',
        polling_unit_name: 'Primary School Yabo',
        polling_unit_code: '01/05/01/001',
        verification_status: 'APPROVED',
        qr_verification_token: 'qr-bind-2',
        issue_date: '2026-01-01',
        expiry_date: '2028-01-01',
        created_at: nowIso,
      },
    ]);

    // 3C. QR verification strictly rejects cross-agent id + token mismatch with 409 QR_IDENTITY_MISMATCH
    const mismatchQrRes = await fetch(
      `${baseUrl}/api/agents/verify-qr?id=${encodeURIComponent(agent1.id)}&token=${encodeURIComponent('qr-bind-2')}`
    );
    assert.strictEqual(mismatchQrRes.status, 409);
    const mismatchQrBody = (await mismatchQrRes.json()) as { code?: string };
    assert.strictEqual(mismatchQrBody.code, 'QR_IDENTITY_MISMATCH');

    // Valid matching QR returns canonical agentId & identity
    const validQrRes = await fetch(
      `${baseUrl}/api/agents/verify-qr?id=${encodeURIComponent(agent1.id)}&token=${encodeURIComponent('qr-bind-1')}`
    );
    assert.strictEqual(validQrRes.status, 200);
    const validQrBody = (await validQrRes.json()) as { valid: boolean; agentId?: string; agentDisplayName?: string };
    assert.strictEqual(validQrBody.valid, true);
    assert.strictEqual(validQrBody.agentId, agent1.id);
    assert.strictEqual(validQrBody.agentDisplayName, agent1.fullName);

    // 3D. Admin PDF download without ?agentId= returns 400 AGENT_ID_REQUIRED even with an unrelated agent session cookie
    const agentSes = electionStore.createAgentSession(agent1, '127.0.0.1');
    const missingIdPdfRes = await fetch(`${baseUrl}/api/agents/id-card/pdf`, {
      headers: {
        Authorization: `Bearer ${chiefToken}`,
        Cookie: `danmaje_agent_session=${encodeURIComponent(agentSes.token)}`,
      },
    });
    assert.strictEqual(missingIdPdfRes.status, 400);
    const missingIdPdfBody = (await missingIdPdfRes.json()) as { code?: string };
    assert.strictEqual(missingIdPdfBody.code, 'AGENT_ID_REQUIRED');

    // Admin PDF download WITH explicit agentId returns 200 PDF
    const okPdfRes = await fetch(`${baseUrl}/api/agents/id-card/pdf?agentId=${encodeURIComponent(agent1.id)}`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(okPdfRes.status, 200);
    assert.match(okPdfRes.headers.get('content-type') || '', /application\/pdf/);

    // 3E. Audit detects corrupted card-to-agent mismatch & Chief Admin reconcile repairs it cleanly
    const auditRes = await fetch(`${baseUrl}/api/admin/id-cards/audit-mismatches`, {
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(auditRes.status, 200);
    const auditBody = (await auditRes.json()) as {
      mismatchCount: number;
      mismatches: Array<{ agentId: string; cardId?: string; issues: string[] }>;
    };
    assert.ok(auditBody.mismatchCount >= 1);
    assert.ok(auditBody.mismatches.some((m) => m.agentId === agent2.id && m.cardId === 'card-bind-2'));

    // Non-Chief Admin cannot run reconcile (403)
    const deniedReconcile = await fetch(`${baseUrl}/api/admin/id-cards/reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${contentMgrToken}` },
    });
    assert.strictEqual(deniedReconcile.status, 403);

    // Chief Admin reconcile repairs card-bind-2 to Halima Shagari Two's exact canonical data
    const reconcileRes = await fetch(`${baseUrl}/api/admin/id-cards/reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chiefToken}` },
    });
    assert.strictEqual(reconcileRes.status, 200);
    const reconcileBody = (await reconcileRes.json()) as {
      success: boolean;
      reconciledCardsCount: number;
      remainingMismatches: unknown[];
    };
    assert.strictEqual(reconcileBody.success, true);
    assert.ok(reconcileBody.reconciledCardsCount >= 1);
    assert.strictEqual(reconcileBody.remainingMismatches.length, 0);

    const repairedCard2 = electionStore.state.agentIdCards.find((c) => c.id === 'card-bind-2');
    assert.strictEqual(repairedCard2?.fullName, 'Halima Shagari Two');
    assert.strictEqual(repairedCard2?.pollingUnitName, 'Magajin Gari Yabo');
    assert.strictEqual(repairedCard2?.pollingUnitCode, '01/05/01/002');
  });
});
