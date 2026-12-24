import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';
import { storageBackend } from '../server/storageBackend.ts';
import { initializeAndRepairMediaVault, resetVaultInitFlagForTests } from '../server/uploads.ts';
import { mergeRecordsById } from '../src/utils/persistentStorage.ts';

// Minimal valid 1x1 PNG binary (with PNG magic bytes & IHDR/IDAT/IEND chunks)
const VALID_1X1_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const APP_STORE_FILE = path.join(process.cwd(), 'data', 'app-store.json');
const AUTH_STORE_FILE = path.join(process.cwd(), 'data', 'auth-store.json');
const ELECTION_STORE_FILE = path.join(process.cwd(), 'data', 'election-store.json');
const UPLOAD_INDEX_FILE = path.join(process.cwd(), 'data', 'uploads', 'index.json');
const UPLOADS_DIR = path.join(process.cwd(), 'data', 'uploads');

describe('Constituency Portal & Internal Election Backend Suite', () => {
  const app = createApiApp({ disableAutoBackup: true });
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';

  let initialAppStoreExisted = false;
  let initialAppStoreContent = '';
  let initialAuthStoreExisted = false;
  let initialAuthStoreContent = '';
  let initialElectionStoreExisted = false;
  let initialElectionStoreContent = '';
  let initialUploadKeys = new Set<string>();
  let initialBlobFiles = new Set<string>();
  let initialUploadIndexExisted = false;
  let initialUploadIndexContent = '';

  // Shared workflow state across sequential integration tests
  let registeredAgentId = '';
  let registeredAgentToken = '';
  let registeredSessionToken = '';
  let otherAgentSessionToken = '';
  let uploadedPassportPath = '';
  let createdReportId = '';
  let createdIncidentId = '';

  before(async () => {
    initialAppStoreExisted = fs.existsSync(APP_STORE_FILE);
    if (initialAppStoreExisted) {
      initialAppStoreContent = fs.readFileSync(APP_STORE_FILE, 'utf-8');
    }

    initialAuthStoreExisted = fs.existsSync(AUTH_STORE_FILE);
    if (initialAuthStoreExisted) {
      initialAuthStoreContent = fs.readFileSync(AUTH_STORE_FILE, 'utf-8');
    }

    initialElectionStoreExisted = fs.existsSync(ELECTION_STORE_FILE);
    if (initialElectionStoreExisted) {
      initialElectionStoreContent = fs.readFileSync(ELECTION_STORE_FILE, 'utf-8');
    }

    const blobsDir = path.join(UPLOADS_DIR, 'blobs');
    if (fs.existsSync(blobsDir)) {
      initialBlobFiles = new Set(fs.readdirSync(blobsDir));
    }

    initialUploadIndexExisted = fs.existsSync(UPLOAD_INDEX_FILE);
    if (initialUploadIndexExisted) {
      initialUploadIndexContent = fs.readFileSync(UPLOAD_INDEX_FILE, 'utf-8');
      try {
        initialUploadKeys = new Set(Object.keys(JSON.parse(initialUploadIndexContent)));
      } catch {
        initialUploadKeys = new Set();
      }
    }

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
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Restore original store snapshots on disk so tests do not leave junk records behind
    if (initialAppStoreExisted) {
      fs.writeFileSync(APP_STORE_FILE, initialAppStoreContent, 'utf-8');
    } else if (fs.existsSync(APP_STORE_FILE)) {
      fs.unlinkSync(APP_STORE_FILE);
    }

    if (initialAuthStoreExisted) {
      fs.writeFileSync(AUTH_STORE_FILE, initialAuthStoreContent, 'utf-8');
      authEngine.reloadState();
    } else if (fs.existsSync(AUTH_STORE_FILE)) {
      fs.unlinkSync(AUTH_STORE_FILE);
    }

    if (initialElectionStoreExisted) {
      fs.writeFileSync(ELECTION_STORE_FILE, initialElectionStoreContent, 'utf-8');
      electionStore.reloadState();
    } else if (fs.existsSync(ELECTION_STORE_FILE)) {
      fs.unlinkSync(ELECTION_STORE_FILE);
    }

    // Remove any upload blobs or staging files created solely by this test suite
    if (fs.existsSync(UPLOAD_INDEX_FILE)) {
      try {
        const idx = JSON.parse(fs.readFileSync(UPLOAD_INDEX_FILE, 'utf-8')) as Record<string, { mimeType?: string }>;
        for (const key of Object.keys(idx)) {
          if (!initialUploadKeys.has(key)) {
            const candidateFiles = fs.readdirSync(UPLOADS_DIR).filter((f) => f.startsWith(key));
            for (const f of candidateFiles) {
              try {
                fs.unlinkSync(path.join(UPLOADS_DIR, f));
              } catch {
                // ignore
              }
            }
          }
        }
      } catch {
        // ignore
      }
      if (initialUploadIndexExisted) {
        fs.writeFileSync(UPLOAD_INDEX_FILE, initialUploadIndexContent, 'utf-8');
      } else {
        fs.writeFileSync(UPLOAD_INDEX_FILE, '{}', 'utf-8');
      }
    }

    const blobsDir = path.join(UPLOADS_DIR, 'blobs');
    if (fs.existsSync(blobsDir)) {
      for (const blobFile of fs.readdirSync(blobsDir)) {
        if (!initialBlobFiles.has(blobFile)) {
          try {
            fs.unlinkSync(path.join(blobsDir, blobFile));
          } catch {
            // ignore
          }
        }
      }
    }

    const stagingDir = path.join(UPLOADS_DIR, '.staging');
    if (fs.existsSync(stagingDir)) {
      for (const stageFile of fs.readdirSync(stagingDir)) {
        try {
          fs.unlinkSync(path.join(stagingDir, stageFile));
        } catch {
          // ignore
        }
      }
    }
  });

  test('Primary admin credential authenticates cleanly via HTTP and returns Bearer session token', async () => {
    const authRes = authEngine.authenticateLogin('yakubusanishagari@gmail.com', 'Shagari234#', false, '127.0.0.1');
    assert.strictEqual(authRes.ok, true);
    assert.strictEqual(authRes.user?.email, 'yakubusanishagari@gmail.com');

    const httpRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'yakubusanishagari@gmail.com',
        password: 'Shagari234#',
        rememberMe: false,
      }),
    });
    assert.strictEqual(httpRes.status, 200);
    const data = await httpRes.json() as { token: string; user: { role: string } };
    assert.ok(data.token && data.token.length > 20);
    assert.strictEqual(data.user.role, 'Chief Administrator');
    adminToken = data.token;
  });

  test('Unauthenticated callers are rejected (401) from protected Admin & Agent endpoints', async () => {
    const adminOverviewRes = await fetch(`${baseUrl}/api/admin/election/overview`);
    assert.strictEqual(adminOverviewRes.status, 401);

    const agentSessionRes = await fetch(`${baseUrl}/api/agents/session`);
    assert.strictEqual(agentSessionRes.status, 401);

    const masterRes = await fetch(`${baseUrl}/api/election/master`);
    assert.strictEqual(masterRes.status, 200);
    const masterData = await masterRes.json() as { lgas: unknown[]; pollingUnits: unknown[] };
    assert.ok(Array.isArray(masterData.lgas) && masterData.lgas.length >= 2);
  });

  test('Agent self-registration, scrypt login, and bad password rejection work cleanly', async () => {
    const regRes = await fetch(`${baseUrl}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Malam Test Agent',
        gender: 'Male',
        phone: '+2348091234599',
        email: 'test.agent@danmayeyabo.gov.ng',
        localGovernment: 'Yabo',
        ward: 'Yabo Central Ward',
        pollingUnitName: 'Test Model School PU 099',
        pollingUnitCode: '01/05/01/099',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        password: 'StrongPassword2026!',
        residentialAddress: 'No 14 Yabo Central Road',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const regData = await regRes.json() as {
      agentToken: string;
      assignedToken: string;
      agent: { id: string; token: string; idCardStatus: string; password?: string };
    };
    assert.ok(regData.agentToken);
    assert.ok(regData.assignedToken);
    assert.strictEqual(regData.agent.idCardStatus, 'NOT_ENROLLED');
    assert.strictEqual(Boolean(regData.agent.password), false);

    registeredAgentId = regData.agent.id;
    registeredAgentToken = regData.assignedToken;
    registeredSessionToken = regData.agentToken;

    // Bad password rejected
    const badLogin = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: registeredAgentToken, password: 'WrongPassword!' }),
    });
    assert.strictEqual(badLogin.status, 401);

    // Correct scrypt login succeeds
    const goodLogin = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: registeredAgentToken, password: 'StrongPassword2026!' }),
    });
    assert.strictEqual(goodLogin.status, 200);
    const goodData = await goodLogin.json() as { agentToken: string };
    registeredSessionToken = goodData.agentToken;

    // Also authenticate a seeded second agent to test cross-agent isolation later
    const seededLogin = await fetch(`${baseUrl}/api/agents/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'yabo-central-001', password: 'DANMAJE2026' }),
    });
    assert.strictEqual(seededLogin.status, 200);
    const seededData = await seededLogin.json() as { agentToken: string };
    otherAgentSessionToken = seededData.agentToken;
  });

  test('Passport magic-byte rejection & owner-isolated private file delivery (/api/files/:id)', async () => {
    const forgedUpload = await fetch(`${baseUrl}/api/agents/upload-passport`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${registeredSessionToken}`,
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        fileName: 'forged.png',
        mimeType: 'image/png',
        dataBase64: Buffer.from('NOT_A_REAL_PNG_FILE').toString('base64'),
      }),
    });
    assert.strictEqual(forgedUpload.status, 400);

    const validUpload = await fetch(`${baseUrl}/api/agents/upload-passport`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${registeredSessionToken}`,
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        fileName: 'passport.png',
        mimeType: 'image/png',
        dataBase64: VALID_1X1_PNG_BASE64,
      }),
    });
    assert.strictEqual(validUpload.status, 201);
    const uploadData = await validUpload.json() as { url: string; id: string };
    assert.ok(uploadData.url.startsWith('/api/files/'));
    uploadedPassportPath = uploadData.url;

    // Unauthenticated blocked
    const anonFetch = await fetch(`${baseUrl}${uploadedPassportPath}`);
    assert.strictEqual(anonFetch.status, 401);

    // Different agent blocked
    const crossAgentFetch = await fetch(`${baseUrl}${uploadedPassportPath}`, {
      headers: { 'X-Agent-Session': otherAgentSessionToken },
    });
    assert.strictEqual(crossAgentFetch.status, 401);

    // Owning agent allowed
    const ownerFetch = await fetch(`${baseUrl}${uploadedPassportPath}`, {
      headers: { 'X-Agent-Session': registeredSessionToken },
    });
    assert.strictEqual(ownerFetch.status, 200);

    // Admin allowed
    const adminFileFetch = await fetch(`${baseUrl}${uploadedPassportPath}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(adminFileFetch.status, 200);
  });

  test('Digital ID Card enrollment -> Admin approval -> CR80 PDF generation -> Non-PII public QR verification', async () => {
    const enrollRes = await fetch(`${baseUrl}/api/agents/id-card/enroll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        fullName: 'Malam Test Agent',
        gender: 'Male',
        phone: '+2348091234599',
        email: 'test.agent@danmayeyabo.gov.ng',
        partyName: 'APC',
        designation: 'Polling Unit Agent',
        residentialAddress: 'No 14 Yabo Central Road',
        passportPhotoUrl: uploadedPassportPath,
      }),
    });
    assert.strictEqual(enrollRes.status, 200);
    const enrollData = await enrollRes.json() as { agent: { idCardStatus: string } };
    assert.strictEqual(enrollData.agent.idCardStatus, 'PENDING_APPROVAL');

    // Before approval, agent PDF download is denied (403)
    const preApprovePdf = await fetch(`${baseUrl}/api/agents/id-card/pdf`, {
      headers: { 'X-Agent-Session': registeredSessionToken },
    });
    assert.strictEqual(preApprovePdf.status, 403);

    // Admin approves ID card
    const approveRes = await fetch(`${baseUrl}/api/admin/id-cards/${encodeURIComponent(registeredAgentId)}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ notes: 'Verified for integration suite.' }),
    });
    assert.strictEqual(approveRes.status, 200);
    const approvedAgent = await approveRes.json() as { idCardStatus: string; idCardNumber: string };
    assert.strictEqual(approvedAgent.idCardStatus, 'APPROVED');
    assert.ok(approvedAgent.idCardNumber.startsWith('DAN-'));

    // Approved agent downloads 2-page rounded CR80 PDF binary (Front & Back, photo embedded, zero link text on back)
    const pdfRes = await fetch(`${baseUrl}/api/agents/id-card/pdf`, {
      headers: { 'X-Agent-Session': registeredSessionToken },
    });
    assert.strictEqual(pdfRes.status, 200);
    assert.strictEqual(pdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    const pdfText = pdfBytes.toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4'));
    assert.ok(pdfText.includes('/Count 2'));
    assert.ok(pdfText.includes('/Subtype /Image'));
    assert.ok(pdfText.includes('W\nn\n'));
    assert.strictEqual(pdfText.includes('verify_agent='), false);
    assert.strictEqual(pdfText.includes('QR VERIFY:'), false);
    assert.strictEqual(pdfText.includes('http://'), false);
    assert.strictEqual(pdfText.includes('https://'), false);

    // Public QR verification returns valid=true and strips all PII
    const qrRes = await fetch(`${baseUrl}/api/agents/verify-qr?id=${encodeURIComponent(registeredAgentId)}&token=${encodeURIComponent(registeredAgentToken)}`);
    assert.strictEqual(qrRes.status, 200);
    const qrData = await qrRes.json() as Record<string, unknown>;
    assert.strictEqual(qrData.valid, true);
    assert.strictEqual(qrData.verificationStatus, 'APPROVED');
    assert.strictEqual('phone' in qrData, false);
    assert.strictEqual('email' in qrData, false);
    assert.strictEqual('nin' in qrData, false);
    assert.strictEqual('password' in qrData, false);
    assert.strictEqual('passwordHash' in qrData, false);
  });

  test('Polling unit report math validation, Form EC8A camera capture binding, Admin review & Incident round-trip', async () => {
    // Reject sum of votes > valid votes
    const invalidReportRes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 400,
        totalValidVotes: 300,
        rejectedVotes: 10,
        danmajeVotes: 250,
        danmajePartyName: 'APC',
        opponentVotes: 100,
        opponentPartyName: 'PDP',
        otherPartyVotes: 0,
        otherPartyName: 'Others',
      }),
    });
    assert.strictEqual(invalidReportRes.status, 400);

    // Valid polling unit submission
    const validReportRes = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 400,
        totalValidVotes: 380,
        rejectedVotes: 20,
        danmajeVotes: 260,
        danmajePartyName: 'APC',
        opponentVotes: 100,
        opponentPartyName: 'PDP',
        otherPartyVotes: 20,
        otherPartyName: 'LP, NNPP',
        notes: 'All party agents signed Form EC8A.',
        inquiryDetails: 'Confirm collation desk receipt.',
      }),
    });
    assert.strictEqual(validReportRes.status, 201);
    const reportData = await validReportRes.json() as { report: { id: string } };
    createdReportId = reportData.report.id;

    // Upload EC8A photograph bound to this polling unit report
    const ec8aRes = await fetch(`${baseUrl}/api/agents/ec8a/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        fileName: 'ec8a_capture.png',
        mimeType: 'image/png',
        dataBase64: VALID_1X1_PNG_BASE64,
        reportId: createdReportId,
      }),
    });
    assert.strictEqual(ec8aRes.status, 201);
    const ec8aData = await ec8aRes.json() as { report: { id: string; ec8aPhotoUrl: string; evidenceVerifiedStatus: string } };
    assert.strictEqual(ec8aData.report.id, createdReportId);
    assert.strictEqual(ec8aData.report.evidenceVerifiedStatus, 'PENDING_REVIEW');
    assert.ok(ec8aData.report.ec8aPhotoUrl.startsWith('/api/files/'));

    // Admin verifies report & approves Form EC8A evidence
    const verifyReportRes = await fetch(`${baseUrl}/api/admin/reports/${encodeURIComponent(createdReportId)}/verify`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'VERIFIED', response: 'Tally confirmed by Central Desk.' }),
    });
    assert.strictEqual(verifyReportRes.status, 200);

    const reviewEc8aRes = await fetch(`${baseUrl}/api/admin/ec8a/${encodeURIComponent(createdReportId)}/review`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'APPROVED', notes: 'Form EC8A stamp and signatures verified.' }),
    });
    assert.strictEqual(reviewEc8aRes.status, 200);
    const reviewedReport = await reviewEc8aRes.json() as { evidenceVerifiedStatus: string };
    assert.strictEqual(reviewedReport.evidenceVerifiedStatus, 'APPROVED');

    // Agent logs field incident -> Admin responds -> Agent sees response & notification
    const incRes = await fetch(`${baseUrl}/api/agents/incidents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        category: 'Accreditation / BVAS',
        severity: 'Medium',
        description: 'Temporary BVAS battery swap completed smoothly.',
      }),
    });
    assert.strictEqual(incRes.status, 201);
    const incData = await incRes.json() as { id: string };
    createdIncidentId = incData.id;

    const respondIncRes = await fetch(`${baseUrl}/api/admin/incidents/${encodeURIComponent(createdIncidentId)}/respond`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'RESOLVED', response: 'Backup power bank noted and cleared.' }),
    });
    assert.strictEqual(respondIncRes.status, 200);

    // Agent session fetch verifies report approval, incident reply, and server notifications
    const sessionRes = await fetch(`${baseUrl}/api/agents/session`, {
      headers: { 'X-Agent-Session': registeredSessionToken },
    });
    assert.strictEqual(sessionRes.status, 200);
    const sessionData = await sessionRes.json() as {
      reports: Array<{ id: string; evidenceVerifiedStatus?: string }>;
      incidents: Array<{ id: string; status: string; adminResponse?: string }>;
      notifications: Array<{ id: string; category: string }>;
    };
    assert.strictEqual(sessionData.reports.find((r) => r.id === createdReportId)?.evidenceVerifiedStatus, 'APPROVED');
    assert.strictEqual(sessionData.incidents.find((i) => i.id === createdIncidentId)?.status, 'RESOLVED');
    assert.ok(sessionData.notifications.length >= 3);
  });

  test('Revocation blocks report submission & flips public QR check to REVOKED; CSV, Excel, PDF & Audit Logs succeed', async () => {
    // Admin revokes agent ID card & account
    const revokeRes = await fetch(`${baseUrl}/api/admin/id-cards/${encodeURIComponent(registeredAgentId)}/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.strictEqual(revokeRes.status, 200);

    // Revoked agent is blocked (403) from submitting reports
    const blockedReport = await fetch(`${baseUrl}/api/agents/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Session': registeredSessionToken,
      },
      body: JSON.stringify({
        totalRegisteredVoters: 500,
        totalAccreditedVoters: 400,
        totalValidVotes: 380,
        rejectedVotes: 20,
        danmajeVotes: 260,
        danmajePartyName: 'APC',
        opponentVotes: 100,
        opponentPartyName: 'PDP',
        otherPartyVotes: 20,
        otherPartyName: 'LP',
      }),
    });
    assert.strictEqual(blockedReport.status, 403);

    // Public QR verification immediately reflects REVOKED
    const qrRevoked = await fetch(`${baseUrl}/api/agents/verify-qr?id=${encodeURIComponent(registeredAgentId)}`);
    assert.strictEqual(qrRevoked.status, 200);
    const qrRevokedData = await qrRevoked.json() as { valid: boolean; verificationStatus: string };
    assert.strictEqual(qrRevokedData.valid, false);
    assert.strictEqual(qrRevokedData.verificationStatus, 'REVOKED');

    // Exports & Audit Logs
    const csvRes = await fetch(`${baseUrl}/api/admin/election/export/csv`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(csvRes.status, 200);
    assert.ok((await csvRes.text()).includes('Test Model School PU 099'));

    const excelRes = await fetch(`${baseUrl}/api/admin/election/export/excel`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(excelRes.status, 200);
    assert.ok((await excelRes.text()).includes('Workbook'));

    const pdfRes = await fetch(`${baseUrl}/api/admin/election/export/pdf`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBuf.toString('ascii', 0, 8).startsWith('%PDF-1.4'));

    const auditRes = await fetch(`${baseUrl}/api/admin/election/audit-logs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(auditRes.status, 200);
    const auditData = await auditRes.json() as { auditLogs: unknown[]; verificationRecords: unknown[] };
    assert.ok(auditData.auditLogs.length > 0 && auditData.verificationRecords.length > 0);
  });

  test('Town Hall Forum & Video Media Engagement persist proposals, votes, views, likes, and comments to backend', async () => {
    // 1. Town Hall list + create + vote + comment + admin moderation
    const initialTownHallRes = await fetch(`${baseUrl}/api/townhall`);
    assert.strictEqual(initialTownHallRes.status, 200);
    const initialTopics = await initialTownHallRes.json() as Array<{ id: string }>;
    assert.ok(Array.isArray(initialTopics) && initialTopics.length >= 1);

    const createTopicRes = await fetch(`${baseUrl}/api/townhall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Solar Borehole Expansion for Binji-Yabo Road',
        category: 'Water & Infrastructure',
        description: 'Requesting two additional solar boreholes along the Yabo rural feeder communities.',
        author: 'Mallam Bello Yabo',
      }),
    });
    assert.strictEqual(createTopicRes.status, 201);
    const createdTopic = await createTopicRes.json() as { id: string; votes: number; commentsCount: number; status: string };
    assert.strictEqual(createdTopic.votes, 1);
    assert.strictEqual(createdTopic.commentsCount, 0);
    assert.strictEqual(createdTopic.status, 'Open');

    const voteRes = await fetch(`${baseUrl}/api/townhall/${encodeURIComponent(createdTopic.id)}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(voteRes.status, 200);
    const votedTopic = await voteRes.json() as { votes: number };
    assert.strictEqual(votedTopic.votes, 2);

    const topicCommentRes = await fetch(`${baseUrl}/api/townhall/${encodeURIComponent(createdTopic.id)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        author: 'Hajiya Amina Shagari',
        text: 'Strong community priority ahead of the dry season.',
      }),
    });
    assert.strictEqual(topicCommentRes.status, 201);
    const commentedTopic = await topicCommentRes.json() as { commentsCount: number; comments: Array<{ author: string }> };
    assert.strictEqual(commentedTopic.commentsCount, 1);
    assert.strictEqual(commentedTopic.comments[0].author, 'Hajiya Amina Shagari');

    // Unauthenticated callers cannot moderate or delete town hall proposals
    const anonStatusRes = await fetch(`${baseUrl}/api/townhall/${encodeURIComponent(createdTopic.id)}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Under Review' }),
    });
    assert.strictEqual(anonStatusRes.status, 401);

    const adminStatusRes = await fetch(`${baseUrl}/api/townhall/${encodeURIComponent(createdTopic.id)}/status`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'Under Review' }),
    });
    assert.strictEqual(adminStatusRes.status, 200);
    const moderatedTopic = await adminStatusRes.json() as { status: string };
    assert.strictEqual(moderatedTopic.status, 'Under Review');

    // 2. Video & Media Engagement persistence
    const mediaMapRes = await fetch(`${baseUrl}/api/media/engagement`);
    assert.strictEqual(mediaMapRes.status, 200);
    const mediaMap = await mediaMapRes.json() as Record<string, { views: number; likes: number; comments: unknown[] }>;
    assert.ok(mediaMap['gal-vid-1']);
    const initialViews = mediaMap['gal-vid-1'].views;
    const initialLikes = mediaMap['gal-vid-1'].likes;

    const viewRes = await fetch(`${baseUrl}/api/media/gal-vid-1/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(viewRes.status, 200);
    const viewed = await viewRes.json() as { views: number };
    assert.strictEqual(viewed.views, initialViews + 1);

    const likeRes = await fetch(`${baseUrl}/api/media/gal-vid-1/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'like' }),
    });
    assert.strictEqual(likeRes.status, 200);
    const liked = await likeRes.json() as { likes: number };
    assert.strictEqual(liked.likes, initialLikes + 1);

    const unlikeRes = await fetch(`${baseUrl}/api/media/gal-vid-1/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unlike' }),
    });
    assert.strictEqual(unlikeRes.status, 200);
    const unliked = await unlikeRes.json() as { likes: number };
    assert.strictEqual(unliked.likes, initialLikes);

    const mediaCommentRes = await fetch(`${baseUrl}/api/media/gal-vid-1/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        author: 'Sani Yabo',
        ward: 'Yabo Central',
        text: 'Clear legislative presentation for our agricultural zone.',
      }),
    });
    assert.strictEqual(mediaCommentRes.status, 201);
    const commentedMedia = await mediaCommentRes.json() as { comments: Array<{ author: string }> };
    assert.strictEqual(commentedMedia.comments[0].author, 'Sani Yabo');
  });

  test('Citizen Contacts, Applications, Drafts, Petitions, Analytics & CMS survive full server restart on disk', async () => {
    // 1. Contact enquiry persistence
    const contactRes = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Kabiru Shagari',
        phone: '+2348035551122',
        email: 'kabiru.shagari@example.com',
        category: 'Community Issue',
        message: 'Confirming upcoming constituency medical outreach schedule in Shagari.',
      }),
    });
    assert.strictEqual(contactRes.status, 201);
    const savedContact = await contactRes.json() as { id: string; status: string };
    assert.strictEqual(savedContact.status, 'Unread');

    // 2. Empowerment Draft save & resume
    const draftSaveRes = await fetch(`${baseUrl}/api/applications/drafts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        programId: 'prog-1',
        step: 2,
        data: {
          applicantName: 'Zainab Musa',
          phone: '+2348021112233',
          wardOrTown: 'Kilgori Ward',
          statement: 'Applying for vocational skills grant.',
        },
      }),
    });
    assert.strictEqual(draftSaveRes.status, 201);
    const savedDraft = await draftSaveRes.json() as { draftKey: string; step: number; data: { applicantName?: string } };
    assert.ok(savedDraft.draftKey.startsWith('DRF-'));

    // 3. Program application submission & masked public tracking
    const appRes = await fetch(`${baseUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referenceNumber: 'DAN-EMP-2026-88421',
        programId: 'prog-1',
        programTitle: 'Youth Vocational Empowerment Grant',
        programCategory: 'Empowerment',
        applicantName: 'Zainab Musa',
        email: 'zainab.musa@example.com',
        phone: '+2348021112233',
        wardOrTown: 'Kilgori Ward',
        qualifications: 'NCE Holder',
        statement: 'Dedicated to building tailoring cooperative for 12 women in Kilgori Ward.',
      }),
    });
    assert.strictEqual(appRes.status, 201);

    const trackAppRes = await fetch(`${baseUrl}/api/applications/track?ref=DAN-EMP-2026-88421&verifier=${encodeURIComponent('+2348021112233')}`);
    assert.strictEqual(trackAppRes.status, 200);
    const trackedApp = await trackAppRes.json() as { applicantName: string; phone: string; email: string; status: string };
    assert.strictEqual(trackedApp.applicantName, 'Zainab Musa');
    assert.strictEqual(trackedApp.status, 'SUBMITTED');
    assert.ok(trackedApp.phone.includes('*'));
    assert.ok(trackedApp.email.includes('***@'));

    const missingTrackRes = await fetch(`${baseUrl}/api/applications/track?ref=DAN-MISSING-000`);
    assert.strictEqual(missingTrackRes.status, 404);

    // Optional empty email & alphanumeric ID format must still succeed & reach Admin applications queue
    const optionalEmailAppRes = await fetch(`${baseUrl}/api/applications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referenceNumber: 'DAN-EMP-2026-88422',
        programId: 'prog-1',
        programTitle: 'Youth Agro-Allied Grant 2026',
        programCategory: 'Agricultural Support',
        applicantName: 'Ibrahim Bello Shagari',
        nin: '90F5B842109A',
        email: '',
        phone: '+2348035556677',
        lga: 'Shagari',
        wardOrTown: 'Shagari Ward',
        qualifications: 'Farm Cooperative Member',
        statement: 'Requesting irrigation pump support for dry season farming in Shagari.',
      }),
    });
    assert.strictEqual(optionalEmailAppRes.status, 201);

    const adminAppsRes = await fetch(`${baseUrl}/api/applications`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(adminAppsRes.status, 200);
    const adminApps = await adminAppsRes.json() as Array<{ referenceNumber: string; applicantName: string }>;
    assert.ok(adminApps.some((a) => a.referenceNumber === 'DAN-EMP-2026-88421'));
    assert.ok(adminApps.some((a) => a.referenceNumber === 'DAN-EMP-2026-88422' && a.applicantName === 'Ibrahim Bello Shagari'));

    // 4. Petition ticket creation & public lookup
    const petRes = await fetch(`${baseUrl}/api/petitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referenceNumber: 'DAN-PET-2026-77319',
        programTitle: 'Culvert Drainage Repair Petition',
        programCategory: 'Public Infrastructure Petition',
        applicantName: 'Musa Dandin Mahe',
        phone: '+2348094443322',
        wardOrTown: 'Dandin Mahe Ward',
        statement: 'Requesting flood culvert reinforcement near the central market road.',
      }),
    });
    assert.strictEqual(petRes.status, 201);

    const trackPetRes = await fetch(`${baseUrl}/api/petitions/track?ref=DAN-PET-2026-77319`);
    assert.strictEqual(trackPetRes.status, 200);
    const trackedPet = await trackPetRes.json() as { programTitle: string; phone: string };
    assert.strictEqual(trackedPet.programTitle, 'Culvert Drainage Repair Petition');
    assert.ok(trackedPet.phone.includes('*'));

    // 5. Analytics & Admin CMS persistence
    const trackViewRes = await fetch(`${baseUrl}/api/analytics/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 ConstituencyBrowser/1.0',
      },
      body: JSON.stringify({
        path: '/townhall',
        title: 'Town Hall Forum',
        device: 'Mobile',
        source: 'Direct / Liaison Desk',
        visitorId: 'vis_persist_01',
        isNewSession: true,
      }),
    });
    assert.strictEqual(trackViewRes.status, 202);

    const createProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Persistence Verification Clinic Ward Upgrade',
        category: 'Healthcare',
        location: 'Yabo Central, Yabo LGA',
        status: 'Ongoing',
        year: '2026',
        description: 'Automated persistence verification project entry.',
        images: ['https://images.unsplash.com/photo-1584982751601-97dcc096659c?auto=format&fit=crop&q=80&w=800'],
      }),
    });
    assert.strictEqual(createProjRes.status, 201);
    const createdProj = await createProjRes.json() as { id: string; title: string };

    // 6. Boot a brand-new Express app instance reading from disk to verify cross-restart persistence
    const restartedApp = createApiApp({ disableAutoBackup: true });
    let restartedServer: http.Server | undefined;
    try {
      const restartedUrl = await new Promise<string>((resolve) => {
        restartedServer = restartedApp.listen(0, '127.0.0.1', () => {
          const addr = restartedServer!.address();
          assert(addr && typeof addr === 'object');
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      });

      const restartedDraftRes = await fetch(`${restartedUrl}/api/applications/drafts/${encodeURIComponent(savedDraft.draftKey)}`);
      assert.strictEqual(restartedDraftRes.status, 200);
      const restartedDraft = await restartedDraftRes.json() as { data: { applicantName?: string } };
      assert.strictEqual(restartedDraft.data.applicantName, 'Zainab Musa');

      const restartedProjectsRes = await fetch(`${restartedUrl}/api/projects`);
      assert.strictEqual(restartedProjectsRes.status, 200);
      const restartedProjects = await restartedProjectsRes.json() as Array<{ id: string }>;
      assert.ok(restartedProjects.some((p) => p.id === createdProj.id));

      const restartedTownHallRes = await fetch(`${restartedUrl}/api/townhall`);
      const restartedTopics = await restartedTownHallRes.json() as Array<{ title: string; status: string }>;
      assert.ok(restartedTopics.some((t) => t.title === 'Solar Borehole Expansion for Binji-Yabo Road' && t.status === 'Under Review'));

      const restartedContactsRes = await fetch(`${restartedUrl}/api/contacts`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.strictEqual(restartedContactsRes.status, 200);
      const restartedContacts = await restartedContactsRes.json() as Array<{ id: string }>;
      assert.ok(restartedContacts.some((c) => c.id === savedContact.id));

      const restartedAnalyticsRes = await fetch(`${restartedUrl}/api/analytics`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.strictEqual(restartedAnalyticsRes.status, 200);
      const restartedAnalytics = await restartedAnalyticsRes.json() as { totalPageViews: number; topPages: Record<string, { views: number }> };
      assert.ok(restartedAnalytics.totalPageViews >= 1);
      assert.ok(restartedAnalytics.topPages['/townhall']?.views >= 1);
    } finally {
      if (restartedServer) {
        await new Promise<void>((resolve) => restartedServer!.close(() => resolve()));
      }
    }
  });

  test('Upload pipeline supports public CMS media, enforces private ACL downgrade, 4.5MB images, mobile MIME/PDF BOM, magic-bytes, and JSON 413 errors', async () => {
    // 1. Admin public upload (also testing image/jpg normalization) + end-to-end CMS Gallery / News / Project links
    const jpegHeaderBytes = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]),
      Buffer.alloc(128, 0x20),
    ]);
    const jpgDataUri = `data:image/jpg;base64,${jpegHeaderBytes.toString('base64')}`;

    const publicUploadRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        fileName: 'gallery-photo.JPG',
        mimeType: 'image/jpg',
        dataBase64: jpgDataUri,
        visibility: 'public',
      }),
    });
    assert.strictEqual(publicUploadRes.status, 201);
    const publicUpload = await publicUploadRes.json() as { url: string; visibility: string; mimeType: string };
    assert.strictEqual(publicUpload.visibility, 'public');
    assert.strictEqual(publicUpload.mimeType, 'image/jpeg');
    assert.ok(publicUpload.url.startsWith('/api/files/'));

    // Public file must load without auth
    const publicFetchRes = await fetch(`${baseUrl}${publicUpload.url}`);
    assert.strictEqual(publicFetchRes.status, 200);

    // Works inside /api/gallery, /api/news, and /api/projects (previously failed with raw base64 >1000 chars)
    const galRes = await fetch(`${baseUrl}/api/gallery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        type: 'photo',
        title: 'Yabo Solar Hub Launch',
        description: 'Commissioned constituency center.',
        date: '2026-04-01',
        category: 'Projects',
        imageUrl: publicUpload.url,
      }),
    });
    assert.strictEqual(galRes.status, 201);

    const newsRes = await fetch(`${baseUrl}/api/news`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Constituency Outreach Press Brief',
        excerpt: 'Briefing summary for constituency upload verification test.',
        content: 'Detailed press briefing confirming uploaded banner persistence.',
        date: '2026-04-01',
        author: 'Media Directorate',
        category: 'Constituency News',
        imageUrl: publicUpload.url,
      }),
    });
    assert.strictEqual(newsRes.status, 201);

    const projWithUploadRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Shagari Feeder Road Culvert',
        category: 'Roads & Infrastructure',
        location: 'Shagari Central',
        status: 'Ongoing',
        year: '2026',
        description: 'Project using validated /api/uploads URL.',
        images: [publicUpload.url],
      }),
    });
    assert.strictEqual(projWithUploadRes.status, 201);

    // 2. Unauthenticated caller requesting visibility:'public' MUST be downgraded to 'private'
    const anonUploadRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'citizen-passport.png',
        mimeType: 'image/png',
        dataBase64: VALID_1X1_PNG_BASE64,
        visibility: 'public',
      }),
    });
    assert.strictEqual(anonUploadRes.status, 201);
    const anonUpload = await anonUploadRes.json() as { url: string; visibility: string };
    assert.strictEqual(anonUpload.visibility, 'private');

    const anonPrivateGet = await fetch(`${baseUrl}${anonUpload.url}`);
    assert.strictEqual(anonPrivateGet.status, 401);

    const adminPrivateGet = await fetch(`${baseUrl}${anonUpload.url}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(adminPrivateGet.status, 200);

    // 3. Valid 4.5 MB JPEG upload succeeds under new 5 MB binary / 16 MB JSON limits
    const largeJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]),
      Buffer.alloc(4.5 * 1024 * 1024, 0xab),
    ]);
    const largeUploadRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'high-res-camera.jpg',
        mimeType: 'image/jpeg',
        dataBase64: `data:image/jpeg;base64,${largeJpeg.toString('base64')}`,
      }),
    });
    assert.strictEqual(largeUploadRes.status, 201);

    // 4. PDF with leading UTF-8 BOM passes magic-byte check
    const bomPdfBuffer = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('%PDF-1.4\n%Danmaje test PDF\n%%EOF\n', 'utf-8'),
    ]);
    const pdfUploadRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'supporting-doc.pdf',
        mimeType: 'application/pdf',
        dataBase64: `data:application/pdf;base64,${bomPdfBuffer.toString('base64')}`,
      }),
    });
    assert.strictEqual(pdfUploadRes.status, 201);

    // 5. Spoofed MIME / invalid magic bytes rejected with 400 JSON
    const badMagicRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'fake-image.jpg',
        mimeType: 'image/jpeg',
        dataBase64: `data:image/jpeg;base64,${Buffer.from('not-a-real-jpeg').toString('base64')}`,
      }),
    });
    assert.strictEqual(badMagicRes.status, 400);
    const badMagicBody = await badMagicRes.json() as { error: string };
    assert.ok(typeof badMagicBody.error === 'string' && badMagicBody.error.length > 0);

    // 6. Oversized >16 MB JSON payload returns structured JSON 413 instead of HTML error page
    const hugeBody = JSON.stringify({
      fileName: 'huge.jpg',
      mimeType: 'image/jpeg',
      dataBase64: 'A'.repeat(17 * 1024 * 1024),
    });
    const tooLargeRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugeBody,
    });
    assert.strictEqual(tooLargeRes.status, 413);
    assert.ok((tooLargeRes.headers.get('content-type') || '').includes('application/json'));
    const tooLargeBody = await tooLargeRes.json() as { error: string };
    assert.ok(tooLargeBody.error.toLowerCase().includes('large'));

    // 7. Admin Media Storage Vault enumerates stored files and supports permanent deletion
    const vaultAnonRes = await fetch(`${baseUrl}/api/admin/uploads`);
    assert.strictEqual(vaultAnonRes.status, 401);

    const vaultListRes = await fetch(`${baseUrl}/api/admin/uploads`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(vaultListRes.status, 200);
    const vaultList = await vaultListRes.json() as {
      files: Array<{ id: string; url: string; sizeBytes: number }>;
      stats: { count: number; totalBytes: number };
    };
    const uploadedPublicId = publicUpload.url.split('/').pop()!;
    assert.ok(vaultList.files.some((f) => f.id === uploadedPublicId));
    assert.ok(vaultList.stats.count >= 1 && vaultList.stats.totalBytes > 0);

    const delAnonRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(uploadedPublicId)}`, {
      method: 'DELETE',
    });
    assert.strictEqual(delAnonRes.status, 401);

    const delAdminRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(uploadedPublicId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delAdminRes.status, 200);

    // Deleted file is permanently gone from both Vault list and /api/files/:id
    const afterDeleteFileRes = await fetch(`${baseUrl}${publicUpload.url}`);
    assert.strictEqual(afterDeleteFileRes.status, 404);

    const vaultAfterRes = await fetch(`${baseUrl}/api/admin/uploads`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const vaultAfter = await vaultAfterRes.json() as { files: Array<{ id: string }> };
    assert.strictEqual(vaultAfter.files.some((f) => f.id === uploadedPublicId), false);
  });

  test('Enterprise Storage Vault handles chunked binary uploads, SHA-256 deduplication, pin protection, and HTTP 206 Byte-Range streaming', async () => {
    // Construct a synthetic valid MP4 binary payload (ftypisom header + repeatable payload bytes)
    const mp4Header = Buffer.from([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // 'ftyp'
      0x69, 0x73, 0x6f, 0x6d, // 'isom'
      0x00, 0x00, 0x02, 0x00,
      0x69, 0x73, 0x6f, 0x6d,
      0x69, 0x73, 0x6f, 0x32,
    ]);
    const mp4Body = Buffer.from('CONSTITUENCY_TOWN_HALL_HD_STREAM_BYTES_'.repeat(64), 'utf-8');
    const mp4Payload = Buffer.concat([mp4Header, mp4Body]);
    const splitPoint = Math.floor(mp4Payload.length / 2);

    // 1. Blocked executable/HTML uploads must be rejected at init
    const blockedExeRes = await fetch(`${baseUrl}/api/admin/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fileName: 'payload.exe',
        mimeType: 'application/octet-stream',
        totalBytes: 1024,
        visibility: 'public',
        folder: 'General Archive',
      }),
    });
    assert.strictEqual(blockedExeRes.status, 400);

    // 2. Chunked streaming upload #1 (2 binary slices)
    const initRes1 = await fetch(`${baseUrl}/api/admin/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fileName: 'townhall-speech.mp4',
        mimeType: 'video/mp4',
        totalBytes: mp4Payload.length,
        visibility: 'public',
        folder: 'Gallery & Videos',
        tags: ['townhall', 'video'],
        pinned: true,
      }),
    });
    assert.strictEqual(initRes1.status, 201);
    const session1 = await initRes1.json() as { uploadId: string; chunkSize: number };
    assert.ok(session1.uploadId);

    const chunk1A = await fetch(`${baseUrl}/api/admin/uploads/chunk/${encodeURIComponent(session1.uploadId)}?offset=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${adminToken}` },
      body: mp4Payload.subarray(0, splitPoint),
    });
    assert.strictEqual(chunk1A.status, 200);
    const progA = await chunk1A.json() as { receivedBytes: number };
    assert.strictEqual(progA.receivedBytes, splitPoint);

    // Offset mismatch check must reject cleanly with 409
    const badOffsetRes = await fetch(`${baseUrl}/api/admin/uploads/chunk/${encodeURIComponent(session1.uploadId)}?offset=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${adminToken}` },
      body: mp4Payload.subarray(splitPoint),
    });
    assert.strictEqual(badOffsetRes.status, 409);

    const chunk1B = await fetch(`${baseUrl}/api/admin/uploads/chunk/${encodeURIComponent(session1.uploadId)}?offset=${splitPoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${adminToken}` },
      body: mp4Payload.subarray(splitPoint),
    });
    assert.strictEqual(chunk1B.status, 200);

    const complete1 = await fetch(`${baseUrl}/api/admin/uploads/complete/${encodeURIComponent(session1.uploadId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.strictEqual(complete1.status, 201);
    const complete1Json = await complete1.json() as {
      file: {
        id: string;
        url: string;
        assetKind: string;
        folder: string;
        pinned?: boolean;
        blobHash: string;
        deduplicated?: boolean;
        sizeBytes: number;
      };
    };
    const asset1 = complete1Json.file;
    assert.strictEqual(asset1.assetKind, 'video');
    assert.strictEqual(asset1.folder, 'Gallery & Videos');
    assert.strictEqual(asset1.sizeBytes, mp4Payload.length);
    assert.ok(asset1.blobHash.length === 64);

    // Pin asset1 via PATCH
    const pinRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(asset1.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ pinned: true }),
    });
    assert.strictEqual(pinRes.status, 200);
    const pinJson = await pinRes.json() as { file: { pinned: boolean } };
    assert.strictEqual(pinJson.file.pinned, true);

    // 3. Upload identical MP4 bytes a second time -> SHA-256 deduplication kicks in
    const initRes2 = await fetch(`${baseUrl}/api/admin/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fileName: 'townhall-speech-copy.mp4',
        mimeType: 'video/mp4',
        totalBytes: mp4Payload.length,
        visibility: 'public',
        folder: 'News & Press',
      }),
    });
    assert.strictEqual(initRes2.status, 201);
    const session2 = await initRes2.json() as { uploadId: string };

    const chunk2 = await fetch(`${baseUrl}/api/admin/uploads/chunk/${encodeURIComponent(session2.uploadId)}?offset=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${adminToken}` },
      body: mp4Payload,
    });
    assert.strictEqual(chunk2.status, 200);

    const complete2 = await fetch(`${baseUrl}/api/admin/uploads/complete/${encodeURIComponent(session2.uploadId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    assert.strictEqual(complete2.status, 201);
    const complete2Json = await complete2.json() as {
      file: { id: string; url: string; blobHash: string; deduplicated?: boolean };
    };
    const asset2 = complete2Json.file;
    assert.strictEqual(asset2.blobHash, asset1.blobHash);
    assert.strictEqual(asset2.deduplicated, true);

    // Telemetry reports dedup savings & disk capacity
    const telemetryRes = await fetch(`${baseUrl}/api/admin/uploads`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(telemetryRes.status, 200);
    const telemetry = await telemetryRes.json() as {
      stats: { dedupSavedBytes: number; freeDiskBytes: number; totalDiskBytes: number };
    };
    assert.ok(telemetry.stats.dedupSavedBytes >= mp4Payload.length);
    assert.ok(telemetry.stats.freeDiskBytes > 0 && telemetry.stats.totalDiskBytes > 0);

    // 4. HTTP 206 Partial Content Byte-Range streaming + ETag / 304 Not Modified
    const rangeRes = await fetch(`${baseUrl}${asset1.url}`, {
      headers: { Range: 'bytes=0-15' },
    });
    assert.strictEqual(rangeRes.status, 206);
    assert.strictEqual(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.strictEqual(rangeRes.headers.get('content-range'), `bytes 0-15/${mp4Payload.length}`);
    const rangeBytes = Buffer.from(await rangeRes.arrayBuffer());
    assert.strictEqual(rangeBytes.length, 16);
    assert.ok(rangeBytes.equals(mp4Payload.subarray(0, 16)));
    const etag = rangeRes.headers.get('etag');
    assert.ok(etag);

    const notModifiedRes = await fetch(`${baseUrl}${asset1.url}`, {
      headers: { 'If-None-Match': etag! },
    });
    assert.strictEqual(notModifiedRes.status, 304);

    // 5. Pin protection blocks delete with 409; unpinning via PATCH allows clean deletion while preserving deduped copy
    const blockedDeleteRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(asset1.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(blockedDeleteRes.status, 409);

    const patchRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(asset1.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ pinned: false, originalName: 'townhall-keynote-final.mp4' }),
    });
    assert.strictEqual(patchRes.status, 200);
    const patchedJson = await patchRes.json() as { file: { pinned?: boolean; originalName: string } };
    assert.strictEqual(Boolean(patchedJson.file.pinned), false);
    assert.strictEqual(patchedJson.file.originalName, 'townhall-keynote-final.mp4');

    // Deleting asset1 leaves shared CAS blob readable for asset2
    const delAsset1Res = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(asset1.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delAsset1Res.status, 200);

    const asset2StillReadableRes = await fetch(`${baseUrl}${asset2.url}`);
    assert.strictEqual(asset2StillReadableRes.status, 200);

    // Cleanup asset2 also unlinks the shared CAS blob cleanly
    const delAsset2Res = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(asset2.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delAsset2Res.status, 200);
  });

  test('Seeded constituency media files load cleanly over HTTP and private document/video stream tokens authorize preview & download', async () => {
    const listRes = await fetch(`${baseUrl}/api/admin/uploads`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(listRes.status, 200);
    const listJson = await listRes.json() as {
      files: Array<{ id: string; url: string; blobAvailable: boolean; sizeBytes: number }>;
      stats: { storageMode: string; isDurable: boolean };
    };

    const seedAsset = listJson.files.find((f) => f.id === 'upl_seed_nass_chamber');
    assert.ok(seedAsset, 'Expected genuine constituency seed image in vault');
    assert.strictEqual(seedAsset.blobAvailable, true);
    assert.ok(seedAsset.sizeBytes > 1000);

    const seedFileRes = await fetch(`${baseUrl}${seedAsset.url}`);
    assert.strictEqual(seedFileRes.status, 200);
    assert.strictEqual(seedFileRes.headers.get('content-type'), 'image/jpeg');
    const seedBytes = Buffer.from(await seedFileRes.arrayBuffer());
    assert.strictEqual(seedBytes.length, seedAsset.sizeBytes);

    // Upload a private PDF document via single-POST endpoint and verify signed stream-token preview & download
    const pdfPayload = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf-8');
    const singleRes = await fetch(`${baseUrl}/api/admin/uploads/single`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fileName: 'private-committee-brief.pdf',
        mimeType: 'application/pdf',
        dataBase64: `data:application/pdf;base64,${pdfPayload.toString('base64')}`,
        visibility: 'private',
        folder: 'Legislative Docs',
        tags: ['gazette', 'private'],
        notes: 'Confidential committee draft',
      }),
    });
    assert.strictEqual(singleRes.status, 201);
    const singleJson = await singleRes.json() as { file: { id: string; url: string; assetKind: string } };
    assert.strictEqual(singleJson.file.assetKind, 'document');

    // Unauthenticated direct fetch is blocked (401)
    const unauthRes = await fetch(`${baseUrl}${singleJson.file.url}`);
    assert.strictEqual(unauthRes.status, 401);

    // Obtain signed short-lived stream & download URLs
    const tokenRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(singleJson.file.id)}/access-token`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(tokenRes.status, 200);
    const tokenJson = await tokenRes.json() as { streamUrl: string; downloadUrl: string };

    const streamRes = await fetch(`${baseUrl}${tokenJson.streamUrl}`);
    assert.strictEqual(streamRes.status, 200);
    assert.strictEqual(streamRes.headers.get('content-type'), 'application/pdf');
    assert.ok((streamRes.headers.get('content-disposition') || '').startsWith('inline;'));
    const downloadedStream = Buffer.from(await streamRes.arrayBuffer());
    assert.ok(downloadedStream.equals(pdfPayload));

    const dlRes = await fetch(`${baseUrl}${tokenJson.downloadUrl}`);
    assert.strictEqual(dlRes.status, 200);
    assert.ok((dlRes.headers.get('content-disposition') || '').startsWith('attachment;'));

    // Cleanup private test file
    const delRes = await fetch(`${baseUrl}/api/admin/uploads/${encodeURIComponent(singleJson.file.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delRes.status, 200);
  });
});

describe('Persistent Storage Cross-Restart & Cloud Object Storage (S3/R2 & Vercel Blob) Suite', () => {
  const savedEnv = { ...process.env };
  const tempDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  function restoreEnvAndStorageState() {
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) {
        delete process.env[key];
      }
    }
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetVaultInitFlagForTests();
    storageBackend.resetHydrationStateForTests();
    authEngine.reloadState();
    electionStore.reloadState();
  }

  after(() => {
    restoreEnvAndStorageState();
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup
      }
    }
  });

  test('Hostinger VPS persistent disk survives simulated full server restart across images, videos, and documents', async () => {
    const persistentDir = makeTempDir('danmaje-vps-');
    process.env.PERSISTENT_DATA_DIR = persistentDir;
    delete process.env.VERCEL;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.S3_BUCKET;
    delete process.env.R2_BUCKET;

    resetVaultInitFlagForTests();
    storageBackend.resetHydrationStateForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    // Server lifecycle #1
    const app1 = createApiApp({ disableAutoBackup: true });
    let srv1: http.Server | null = null;
    const url1 = await new Promise<string>((resolve) => {
      srv1 = app1.listen(0, '127.0.0.1', () => {
        const a = srv1!.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    const login1 = await fetch(`${url1}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: 'Shagari234#' }),
    });
    const { token: tok1 } = (await login1.json()) as { token: string };

    // Upload a CSV document via chunked binary endpoint
    const csvPayload = Buffer.from('Ward,PollingUnit,RegisteredVoters\nYabo Central,Town Hall,1250\n', 'utf-8');
    const initRes = await fetch(`${url1}/api/admin/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok1}` },
      body: JSON.stringify({
        fileName: 'yabo-voters-summary.csv',
        mimeType: 'text/csv',
        totalBytes: csvPayload.length,
        visibility: 'public',
        folder: 'General Archive',
        notes: 'Persists across VPS restart',
      }),
    });
    assert.strictEqual(initRes.status, 201);
    const { uploadId } = (await initRes.json()) as { uploadId: string };

    const chunkRes = await fetch(`${url1}/api/admin/uploads/chunk/${encodeURIComponent(uploadId)}?offset=0`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${tok1}` },
      body: csvPayload,
    });
    assert.strictEqual(chunkRes.status, 200);

    const compRes = await fetch(`${url1}/api/admin/uploads/complete/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok1}` },
      body: JSON.stringify({}),
    });
    assert.strictEqual(compRes.status, 201);
    const { file: savedAsset } = (await compRes.json()) as { file: { id: string; url: string } };

    // Create a CMS project to verify JSON store survival too
    const projRes = await fetch(`${url1}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok1}` },
      body: JSON.stringify({
        title: 'Solar Borehole Phase II - Persistent Test',
        location: 'Shagari LGA',
        category: 'Water & Sanitation',
        status: 'Completed',
        year: '2026',
        description: 'Testing persistent storage across restarts.',
        imageUrl: savedAsset.url,
      }),
    });
    assert.strictEqual(projRes.status, 201);

    srv1!.closeAllConnections?.();
    await new Promise<void>((r) => srv1!.close(() => r()));

    // Simulate brand-new server boot reading same PERSISTENT_DATA_DIR
    resetVaultInitFlagForTests();
    storageBackend.resetHydrationStateForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app2 = createApiApp({ disableAutoBackup: true });
    let srv2: http.Server | null = null;
    const url2 = await new Promise<string>((resolve) => {
      srv2 = app2.listen(0, '127.0.0.1', () => {
        const a = srv2!.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    try {
      const readRes = await fetch(`${url2}${savedAsset.url}`);
      assert.strictEqual(readRes.status, 200);
      const readBytes = Buffer.from(await readRes.arrayBuffer());
      assert.ok(readBytes.equals(csvPayload));

      const projs2 = (await (await fetch(`${url2}/api/projects`)).json()) as Array<{ title: string }>;
      assert.ok(projs2.some((p) => p.title === 'Solar Borehole Phase II - Persistent Test'));

      const health = (await (await fetch(`${url2}/api/health`)).json()) as {
        storage: { mode: string; isDurable: boolean };
      };
      assert.strictEqual(health.storage.mode, 'persistent-disk');
      assert.strictEqual(health.storage.isDurable, true);
    } finally {
      srv2!.closeAllConnections?.();
      await new Promise<void>((r) => srv2!.close(() => r()));
      restoreEnvAndStorageState();
    }
  });

  test('Vercel serverless + S3-compatible remote storage survives full local cache wipe (cold redeploy recovery)', async () => {
    const s3Objects = new Map<string, { body: Buffer; contentType: string }>();

    // Minimal HTTP S3 path-style server supporting PUT / GET (with Range) / HEAD / DELETE
    const mockS3 = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const key = decodeURIComponent(urlPath.replace(/^\/+/, ''));
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (req.method === 'PUT') {
          assert.ok(String(req.headers.authorization || '').startsWith('AWS4-HMAC-SHA256 '), 'Expected AWS SigV4 Auth');
          s3Objects.set(key, {
            body,
            contentType: String(req.headers['content-type'] || 'application/octet-stream'),
          });
          res.writeHead(200, { ETag: '"mock"' });
          return res.end();
        }
        if (req.method === 'HEAD') {
          const obj = s3Objects.get(key);
          if (!obj) {
            res.writeHead(404);
            return res.end();
          }
          res.writeHead(200, { 'Content-Length': String(obj.body.length), 'Content-Type': obj.contentType });
          return res.end();
        }
        if (req.method === 'GET') {
          const obj = s3Objects.get(key);
          if (!obj) {
            res.writeHead(404);
            return res.end();
          }
          const range = req.headers.range;
          if (range) {
            const m = /^bytes=(\d*)-(\d*)$/.exec(String(range));
            if (m) {
              const start = m[1] ? Number.parseInt(m[1], 10) : 0;
              const end = m[2] ? Math.min(Number.parseInt(m[2], 10), obj.body.length - 1) : obj.body.length - 1;
              const slice = obj.body.subarray(start, end + 1);
              res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${obj.body.length}`,
                'Content-Length': String(slice.length),
                'Content-Type': obj.contentType,
              });
              return res.end(slice);
            }
          }
          res.writeHead(200, { 'Content-Length': String(obj.body.length), 'Content-Type': obj.contentType });
          return res.end(obj.body);
        }
        if (req.method === 'DELETE') {
          s3Objects.delete(key);
          res.writeHead(204);
          return res.end();
        }
        res.writeHead(405);
        return res.end();
      });
    });

    const s3Url = await new Promise<string>((resolve) => {
      mockS3.listen(0, '127.0.0.1', () => {
        const a = mockS3.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    const cacheDir1 = makeTempDir('danmaje-vercel-s3-1-');
    const cacheDir2 = makeTempDir('danmaje-vercel-s3-2-');

    try {
      process.env.VERCEL = '1';
      process.env.PERSISTENT_DATA_DIR = cacheDir1;
      process.env.S3_BUCKET = 'danmaje-media';
      process.env.S3_ENDPOINT = s3Url;
      process.env.S3_REGION = 'auto';
      process.env.S3_ACCESS_KEY_ID = 'test-access-key';
      process.env.S3_SECRET_ACCESS_KEY = 'test-secret-key';
      process.env.S3_PREFIX = 'vault-prod';
      process.env.S3_FORCE_PATH_STYLE = 'true';
      delete process.env.BLOB_READ_WRITE_TOKEN;

      resetVaultInitFlagForTests();
      storageBackend.resetHydrationStateForTests();
      authEngine.reloadState();
      electionStore.reloadState();

      const app1 = createApiApp({ disableAutoBackup: true });
      let srv1: http.Server | null = null;
      const url1 = await new Promise<string>((resolve) => {
        srv1 = app1.listen(0, '127.0.0.1', () => {
          const a = srv1!.address();
          assert(a && typeof a === 'object');
          resolve(`http://127.0.0.1:${a.port}`);
        });
      });

      const { token } = (await (
        await fetch(`${url1}/api/admin/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: 'Shagari234#' }),
        })
      ).json()) as { token: string };

      const mp4Hdr = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x32]);
      const vidPayload = Buffer.concat([mp4Hdr, Buffer.from('S3_DURABLE_VIDEO_BYTES_'.repeat(32), 'utf-8')]);

      const initRes = await fetch(`${url1}/api/admin/uploads/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fileName: 'plenary-s3.mp4',
          mimeType: 'video/mp4',
          totalBytes: vidPayload.length,
          visibility: 'public',
          folder: 'Gallery & Videos',
        }),
      });
      assert.strictEqual(initRes.status, 201);
      const { uploadId } = (await initRes.json()) as { uploadId: string };

      const half = Math.floor(vidPayload.length / 2);
      assert.strictEqual(
        (
          await fetch(`${url1}/api/admin/uploads/chunk/${uploadId}?offset=0`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}` },
            body: vidPayload.subarray(0, half),
          })
        ).status,
        200
      );
      assert.strictEqual(
        (
          await fetch(`${url1}/api/admin/uploads/chunk/${uploadId}?offset=${half}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}` },
            body: vidPayload.subarray(half),
          })
        ).status,
        200
      );

      const compRes = await fetch(`${url1}/api/admin/uploads/complete/${uploadId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({}),
      });
      assert.strictEqual(compRes.status, 201);
      const { file: savedS3 } = (await compRes.json()) as { file: { id: string; url: string; blobHash: string } };
      assert.ok(s3Objects.has(`danmaje-media/vault-prod/blobs/${savedS3.blobHash}.bin`));

      srv1!.closeAllConnections?.();
      await new Promise<void>((r) => srv1!.close(() => r()));

      // Simulate cold Vercel redeploy onto brand-new empty local disk (cacheDir2)
      process.env.PERSISTENT_DATA_DIR = cacheDir2;
      resetVaultInitFlagForTests();
      storageBackend.resetHydrationStateForTests();
      authEngine.reloadState();
      electionStore.reloadState();

      const app2 = createApiApp({ disableAutoBackup: true });
      let srv2: http.Server | null = null;
      const url2 = await new Promise<string>((resolve) => {
        srv2 = app2.listen(0, '127.0.0.1', () => {
          const a = srv2!.address();
          assert(a && typeof a === 'object');
          resolve(`http://127.0.0.1:${a.port}`);
        });
      });

      try {
        // Delete local blob from cacheDir2 if anything somehow existed, ensuring pure remote S3 streaming
        const localBlob2 = path.join(cacheDir2, 'uploads', 'blobs', `${savedS3.blobHash}.bin`);
        assert.strictEqual(fs.existsSync(localBlob2), false);

        const health = (await (await fetch(`${url2}/api/health`)).json()) as {
          storage: { mode: string; isDurable: boolean };
        };
        assert.strictEqual(health.storage.mode, 's3-object-storage');
        assert.strictEqual(health.storage.isDurable, true);

        const rangeRes = await fetch(`${url2}${savedS3.url}`, { headers: { Range: 'bytes=0-15' } });
        assert.strictEqual(rangeRes.status, 206);
        const partial = Buffer.from(await rangeRes.arrayBuffer());
        assert.ok(partial.equals(vidPayload.subarray(0, 16)));

        const fullRes = await fetch(`${url2}${savedS3.url}`);
        assert.strictEqual(fullRes.status, 200);
        assert.ok(Buffer.from(await fullRes.arrayBuffer()).equals(vidPayload));
      } finally {
        srv2!.closeAllConnections?.();
        await new Promise<void>((r) => srv2!.close(() => r()));
      }
    } finally {
      mockS3.closeAllConnections?.();
      await new Promise<void>((r) => mockS3.close(() => r()));
      restoreEnvAndStorageState();
    }
  });

  test('Vercel Blob remote backend stores, hydrates after cold container wipe, and deletes cleanly', async () => {
    const blobStore = new Map<string, { body: Buffer; contentType: string }>();
    let blobBaseUrl = '';

    const mockBlob = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', blobBaseUrl || 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (req.method === 'PUT') {
          const pathname = decodeURIComponent(urlObj.pathname.replace(/^\/+/, ''));
          blobStore.set(pathname, {
            body,
            contentType: String(req.headers['x-content-type'] || req.headers['content-type'] || 'application/octet-stream'),
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(
            JSON.stringify({
              url: `${blobBaseUrl}/files/${pathname}`,
              downloadUrl: `${blobBaseUrl}/files/${pathname}`,
              pathname,
            })
          );
        }
        if (req.method === 'GET' && urlObj.pathname === '/') {
          const prefix = urlObj.searchParams.get('prefix') || '';
          const blobs = Array.from(blobStore.entries())
            .filter(([p]) => p.startsWith(prefix))
            .map(([p, v]) => ({
              url: `${blobBaseUrl}/files/${p}`,
              pathname: p,
              size: v.body.length,
            }));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ blobs }));
        }
        if (req.method === 'GET' && urlObj.pathname.startsWith('/files/')) {
          const pathname = decodeURIComponent(urlObj.pathname.slice('/files/'.length));
          const obj = blobStore.get(pathname);
          if (!obj) {
            res.writeHead(404);
            return res.end();
          }
          res.writeHead(200, { 'Content-Length': String(obj.body.length), 'Content-Type': obj.contentType });
          return res.end(obj.body);
        }
        if (req.method === 'HEAD' && urlObj.pathname.startsWith('/files/')) {
          const pathname = decodeURIComponent(urlObj.pathname.slice('/files/'.length));
          const obj = blobStore.get(pathname);
          res.writeHead(obj ? 200 : 404, obj ? { 'Content-Length': String(obj.body.length) } : {});
          return res.end();
        }
        if (req.method === 'POST' && urlObj.pathname === '/delete') {
          const parsed = JSON.parse(body.toString('utf-8')) as { urls: string[] };
          for (const u of parsed.urls || []) {
            const targetPath = decodeURIComponent(new URL(u).pathname.replace(/^\/files\//, ''));
            blobStore.delete(targetPath);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ deleted: true }));
        }
        res.writeHead(404);
        return res.end();
      });
    });

    blobBaseUrl = await new Promise<string>((resolve) => {
      mockBlob.listen(0, '127.0.0.1', () => {
        const a = mockBlob.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    const cache1 = makeTempDir('danmaje-vblob-1-');
    const cache2 = makeTempDir('danmaje-vblob-2-');

    try {
      process.env.VERCEL = '1';
      process.env.PERSISTENT_DATA_DIR = cache1;
      process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_mock_token_12345';
      process.env.VERCEL_BLOB_API_URL = blobBaseUrl;
      delete process.env.S3_BUCKET;
      delete process.env.R2_BUCKET;

      resetVaultInitFlagForTests();
      storageBackend.resetHydrationStateForTests();
      authEngine.reloadState();
      electionStore.reloadState();

      const app1 = createApiApp({ disableAutoBackup: true });
      let srv1: http.Server | null = null;
      const url1 = await new Promise<string>((resolve) => {
        srv1 = app1.listen(0, '127.0.0.1', () => {
          const a = srv1!.address();
          assert(a && typeof a === 'object');
          resolve(`http://127.0.0.1:${a.port}`);
        });
      });

      const { token } = (await (
        await fetch(`${url1}/api/admin/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: 'Shagari234#' }),
        })
      ).json()) as { token: string };

      const docxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, ...Buffer.from('BILL_DRAFT_DOCUMENT_CONTENT')]);
      const upRes = await fetch(`${url1}/api/admin/uploads/single`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fileName: 'yabo-education-bill.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          dataBase64: docxBytes.toString('base64'),
          visibility: 'public',
          folder: 'Legislative Docs',
        }),
      });
      assert.strictEqual(upRes.status, 201);
      const { file: blobAsset } = (await upRes.json()) as { file: { id: string; url: string } };
      srv1!.closeAllConnections?.();
      await new Promise<void>((r) => srv1!.close(() => r()));

      // Wipe container storage and simulate cold start on cache2
      process.env.PERSISTENT_DATA_DIR = cache2;
      resetVaultInitFlagForTests();
      storageBackend.resetHydrationStateForTests();
      authEngine.reloadState();
      electionStore.reloadState();

      const app2 = createApiApp({ disableAutoBackup: true });
      let srv2: http.Server | null = null;
      const url2 = await new Promise<string>((resolve) => {
        srv2 = app2.listen(0, '127.0.0.1', () => {
          const a = srv2!.address();
          assert(a && typeof a === 'object');
          resolve(`http://127.0.0.1:${a.port}`);
        });
      });

      try {
        const health = (await (await fetch(`${url2}/api/health`)).json()) as {
          storage: { mode: string; isDurable: boolean };
        };
        assert.strictEqual(health.storage.mode, 'vercel-blob');
        assert.strictEqual(health.storage.isDurable, true);

        const dlRes = await fetch(`${url2}${blobAsset.url}`);
        assert.strictEqual(dlRes.status, 200);
        assert.ok(Buffer.from(await dlRes.arrayBuffer()).equals(docxBytes));

        // Deleting asset also removes remote blob cleanly
        const delRes = await fetch(`${url2}/api/admin/uploads/${encodeURIComponent(blobAsset.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.strictEqual(delRes.status, 200);

        const afterDelRes = await fetch(`${url2}${blobAsset.url}`);
        assert.strictEqual(afterDelRes.status, 404);
      } finally {
        srv2!.closeAllConnections?.();
        await new Promise<void>((r) => srv2!.close(() => r()));
      }
    } finally {
      mockBlob.closeAllConnections?.();
      await new Promise<void>((r) => mockBlob.close(() => r()));
      restoreEnvAndStorageState();
    }
  });

  test('Canonical upload IDs, register-cloud registration, 302 redirect fallback, and repair preservation work reliably', async () => {
    const persistentDir = makeTempDir('danmaje-cloud-reg-');
    process.env.PERSISTENT_DATA_DIR = persistentDir;
    delete process.env.VERCEL;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.S3_BUCKET;
    delete process.env.R2_BUCKET;

    resetVaultInitFlagForTests();
    storageBackend.resetHydrationStateForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app1 = createApiApp({ disableAutoBackup: true });
    let srv1: http.Server | null = null;
    const url1 = await new Promise<string>((resolve) => {
      srv1 = app1.listen(0, '127.0.0.1', () => {
        const a = srv1!.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    try {
      const loginRes = await fetch(`${url1}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: 'Shagari234#' }),
      });
      const { token } = (await loginRes.json()) as { token: string };

      // 1. Canonical ID preserved on single upload
      const singleCanonicalId = 'upl_canonical_single_987654';
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf-8');
      const singleRes = await fetch(`${url1}/api/admin/uploads/single`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          id: singleCanonicalId,
          fileName: 'canonical-single.pdf',
          mimeType: 'application/pdf',
          dataBase64: pdfBytes.toString('base64'),
          visibility: 'public',
          folder: 'Legislative Docs',
        }),
      });
      assert.strictEqual(singleRes.status, 201);
      const singleJson = (await singleRes.json()) as { file: { id: string; url: string } };
      assert.strictEqual(singleJson.file.id, singleCanonicalId);
      assert.strictEqual(singleJson.file.url, `/api/files/${singleCanonicalId}`);

      // 2. Canonical ID preserved on chunked upload
      const chunkCanonicalId = 'upl_canonical_chunk_123456';
      const csvBytes = Buffer.from('Ward,Unit,Count\nShagari,01,420\n', 'utf-8');
      const initRes = await fetch(`${url1}/api/admin/uploads/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          id: chunkCanonicalId,
          fileName: 'canonical-chunk.csv',
          mimeType: 'text/csv',
          totalBytes: csvBytes.length,
          visibility: 'public',
          folder: 'General Archive',
        }),
      });
      assert.strictEqual(initRes.status, 201);
      const { uploadId } = (await initRes.json()) as { uploadId: string };

      const chunkRes = await fetch(`${url1}/api/admin/uploads/chunk/${encodeURIComponent(uploadId)}?offset=0`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}` },
        body: csvBytes,
      });
      assert.strictEqual(chunkRes.status, 200);

      const completeRes = await fetch(`${url1}/api/admin/uploads/complete/${encodeURIComponent(uploadId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({}),
      });
      assert.strictEqual(completeRes.status, 201);
      const completeJson = (await completeRes.json()) as { file: { id: string; url: string } };
      assert.strictEqual(completeJson.file.id, chunkCanonicalId);
      assert.strictEqual(completeJson.file.url, `/api/files/${chunkCanonicalId}`);

      // 3. Register Firebase cloud-backed asset without needing local blob binary
      const cloudAssetId = 'upl_firebase_cloud_000111';
      const cloudMediaUrl = 'https://firebasestorage.googleapis.com/v0/b/peppy-command-tsjh2.firebasestorage.app/o/vault%2Fupl_firebase_cloud_000111?alt=media';
      const regRes = await fetch(`${url1}/api/admin/uploads/register-cloud`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          id: cloudAssetId,
          fileName: 'constitutency-gazette-2026.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 4096,
          sha256: 'a'.repeat(64),
          visibility: 'public',
          category: 'legislative-docs',
          folder: 'Legislative Docs',
          cloudUrl: cloudMediaUrl,
          cloudPath: 'vault/upl_firebase_cloud_000111',
          pinned: true,
        }),
      });
      assert.strictEqual(regRes.status, 201);
      const regJson = (await regRes.json()) as { file: { id: string; url: string; cloudUrl?: string } };
      assert.strictEqual(regJson.file.id, cloudAssetId);
      assert.strictEqual(regJson.file.cloudUrl, cloudMediaUrl);

      // 4. Clear local blobs directory and run initializeAndRepairMediaVault():
      // cloudUrl-backed record MUST survive repair and GET /api/files/:id MUST 302 redirect to cloudUrl
      const blobsDir = path.join(persistentDir, 'uploads', '_blobs');
      if (fs.existsSync(blobsDir)) {
        fs.rmSync(blobsDir, { recursive: true, force: true });
      }
      resetVaultInitFlagForTests();
      await initializeAndRepairMediaVault();

      const listRes = await fetch(`${url1}/api/admin/uploads`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.strictEqual(listRes.status, 200);
      const listJson = (await listRes.json()) as { files: Array<{ id: string; cloudUrl?: string }> };
      const surviving = listJson.files.find((f) => f.id === cloudAssetId);
      assert.ok(surviving, 'Cloud-backed asset record must survive initializeAndRepairMediaVault after local blobs cleared');
      assert.strictEqual(surviving.cloudUrl, cloudMediaUrl);

      const redirectRes = await fetch(`${url1}/api/files/${encodeURIComponent(cloudAssetId)}`, {
        redirect: 'manual',
      });
      assert.strictEqual(redirectRes.status, 302);
      assert.strictEqual(redirectRes.headers.get('location'), cloudMediaUrl);
    } finally {
      srv1!.closeAllConnections?.();
      await new Promise<void>((r) => srv1!.close(() => r()));
      restoreEnvAndStorageState();
    }
  });

  test('E2E: Election Agent generation, credential visibility, login flows, cold-start sessions, password reset & rehydration persistence', async () => {
    const persistentDir = makeTempDir('danmaje-agent-e2e-');
    process.env.PERSISTENT_DATA_DIR = persistentDir;
    delete process.env.VERCEL;
    delete process.env.BLOB_READ_WRITE_TOKEN;
    delete process.env.S3_BUCKET;
    delete process.env.R2_BUCKET;

    resetVaultInitFlagForTests();
    storageBackend.resetHydrationStateForTests();
    authEngine.reloadState();
    electionStore.reloadState();

    const app1 = createApiApp({ disableAutoBackup: true });
    let srv1: http.Server | null = null;
    const url1 = await new Promise<string>((resolve) => {
      srv1 = app1.listen(0, '127.0.0.1', () => {
        const a = srv1!.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    try {
      const adminLoginRes = await fetch(`${url1}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: 'Shagari234#' }),
      });
      assert.strictEqual(adminLoginRes.status, 200);
      const { token: e2eAdminToken } = (await adminLoginRes.json()) as { token: string };

      // 1. Admin generates Election Agent with auto-generated strong password and minimal optional fields
      const createAgentRes = await fetch(`${url1}/api/admin/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${e2eAdminToken}` },
        body: JSON.stringify({
          agentName: 'Mallam Garba Yabo',
          email: 'garba.yabo@danmayeyabo.gov.ng',
          phone: '+2348097778899',
          localGovernment: 'Yabo',
          ward: 'Kilgori Ward',
          pollingUnitName: 'Kilgori Model Primary School',
          partyName: 'APC',
          designation: 'Ward Collation Coordinator',
        }),
      });
      assert.strictEqual(createAgentRes.status, 201);
      const createPayload = (await createAgentRes.json()) as {
        agent: {
          id: string;
          token: string;
          password?: string;
          status: string;
          pollingUnitCode: string;
          email?: string;
          phone?: string;
        };
        loginPath?: string;
      };
      const createdAgent = createPayload.agent;
      assert.ok(createdAgent && createdAgent.id && createdAgent.token);
      assert.ok(createPayload.loginPath && createPayload.loginPath.includes(`?agent_token=${createdAgent.token}`));
      assert.ok(createdAgent.password && createdAgent.password.startsWith('DMJ-'));
      assert.strictEqual(createdAgent.status, 'ACTIVE');
      assert.ok(createdAgent.pollingUnitCode && createdAgent.pollingUnitCode.startsWith('YAB/PU/'));

      const generatedPassword = createdAgent.password!;

      // 2. Activated Accounts fetch preserves admin password & complete details; public/agent endpoints never leak secrets
      const overviewRes = await fetch(`${url1}/api/admin/election/overview`, {
        headers: { Authorization: `Bearer ${e2eAdminToken}` },
      });
      assert.strictEqual(overviewRes.status, 200);
      const overview = (await overviewRes.json()) as {
        agents: Array<Record<string, unknown>>;
      };
      const listedAgent = overview.agents.find((a) => a.id === createdAgent.id);
      assert.ok(listedAgent, 'Generated agent must immediately appear in Activated Accounts');
      assert.strictEqual(listedAgent.status, 'ACTIVE');
      assert.strictEqual(listedAgent.password, generatedPassword);
      assert.strictEqual(listedAgent.agentName, 'Mallam Garba Yabo');
      assert.strictEqual(listedAgent.email, 'garba.yabo@danmayeyabo.gov.ng');

      // Master catalog exposes assignedUnits without leaking password, hash, or PII
      const masterRes = await fetch(`${url1}/api/election/master`);
      assert.strictEqual(masterRes.status, 200);
      const masterData = (await masterRes.json()) as { assignedUnits?: Array<Record<string, unknown>> };
      const unitEntry = masterData.assignedUnits?.find((u) => u.token === createdAgent.token);
      assert.ok(unitEntry, 'Master catalog must expose generated polling unit for portal quick-select');
      assert.strictEqual('password' in unitEntry, false);
      assert.strictEqual('phone' in unitEntry, false);
      assert.strictEqual('email' in unitEntry, false);

      // 3. Test Agent Login across all accepted identifier formats + error diagnostics
      const loginFormats = [
        createdAgent.token,
        createdAgent.email!,
        createdAgent.pollingUnitCode,
        createdAgent.phone!,
        `https://portal.example.org/?agent_token=${createdAgent.token}`,
      ];

      let statelessBearer = '';
      for (const identifier of loginFormats) {
        const loginRes = await fetch(`${url1}/api/agents/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier, password: generatedPassword }),
        });
        assert.strictEqual(loginRes.status, 200, `Expected login via ${identifier} to succeed`);
        const loginJson = (await loginRes.json()) as {
          agentToken: string;
          agent: Record<string, unknown>;
        };
        assert.ok(loginJson.agentToken.startsWith('s1.'));
        assert.strictEqual(loginJson.agent.password, '');
        assert.strictEqual('passwordHash' in loginJson.agent, false);
        statelessBearer = loginJson.agentToken;
      }

      // Wrong password returns 401 INVALID_CREDENTIALS
      const wrongPassRes = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: createdAgent.token, password: 'WrongPass999!' }),
      });
      assert.strictEqual(wrongPassRes.status, 401);
      const wrongPassBody = (await wrongPassRes.json()) as { code?: string };
      assert.strictEqual(wrongPassBody.code, 'INVALID_CREDENTIALS');

      // Unknown username returns 401 AGENT_NOT_FOUND
      const missingRes = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'nonexistent-unit-999', password: generatedPassword }),
      });
      assert.strictEqual(missingRes.status, 401);
      const missingBody = (await missingRes.json()) as { code?: string };
      assert.strictEqual(missingBody.code, 'AGENT_NOT_FOUND');

      // Suspending agent returns 403 AGENT_SUSPENDED, reactivating restores access
      const suspendRes = await fetch(`${url1}/api/admin/agents/${encodeURIComponent(createdAgent.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${e2eAdminToken}` },
        body: JSON.stringify({ status: 'SUSPENDED' }),
      });
      assert.strictEqual(suspendRes.status, 200);

      const suspendedLogin = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: createdAgent.token, password: generatedPassword }),
      });
      assert.strictEqual(suspendedLogin.status, 403);
      const suspendedBody = (await suspendedLogin.json()) as { code?: string };
      assert.strictEqual(suspendedBody.code, 'AGENT_SUSPENDED');

      const activateRes = await fetch(`${url1}/api/admin/agents/${encodeURIComponent(createdAgent.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${e2eAdminToken}` },
        body: JSON.stringify({ status: 'ACTIVE' }),
      });
      assert.strictEqual(activateRes.status, 200);

      // 4. Cold-start / browser restart simulation: wipe in-memory sessions -> s1. token STILL authenticates & submits report
      electionStore.state.agentSessions = [];

      const coldSessionRes = await fetch(`${url1}/api/agents/session`, {
        headers: { 'X-Agent-Session': statelessBearer },
      });
      assert.strictEqual(coldSessionRes.status, 200);

      const submitReportRes = await fetch(`${url1}/api/agents/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Session': statelessBearer },
        body: JSON.stringify({
          totalRegisteredVoters: 600,
          totalAccreditedVoters: 450,
          totalValidVotes: 440,
          rejectedVotes: 10,
          danmajeVotes: 320,
          danmajePartyName: 'APC',
          opponentVotes: 110,
          opponentPartyName: 'PDP',
          otherPartyVotes: 10,
          otherPartyName: 'Others',
          notes: 'Kilgori polling unit tallies balanced.',
        }),
      });
      assert.strictEqual(submitReportRes.status, 201);
      const reportJson = (await submitReportRes.json()) as { report: { id: string } };

      // 5. Reset password rotates scrypt hash & encrypted admin password cleanly
      const resetRes = await fetch(`${url1}/api/admin/agents/${encodeURIComponent(createdAgent.id)}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${e2eAdminToken}` },
        body: JSON.stringify({}),
      });
      assert.strictEqual(resetRes.status, 200);
      const resetData = (await resetRes.json()) as { password: string };
      assert.ok(resetData.password && resetData.password !== generatedPassword);

      const oldLoginAfterReset = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: createdAgent.token, password: generatedPassword }),
      });
      assert.strictEqual(oldLoginAfterReset.status, 401);

      const newLoginAfterReset = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: createdAgent.token, password: resetData.password }),
      });
      assert.strictEqual(newLoginAfterReset.status, 200);
      const newSessionJson = (await newLoginAfterReset.json()) as { agentToken: string };

      // Logout revokes even stateless s1. token
      const logoutRes = await fetch(`${url1}/api/agents/logout`, {
        method: 'POST',
        headers: { 'X-Agent-Session': newSessionJson.agentToken },
      });
      assert.strictEqual(logoutRes.status, 200);

      const revokedSessionCheck = await fetch(`${url1}/api/agents/session`, {
        headers: { 'X-Agent-Session': newSessionJson.agentToken },
      });
      assert.strictEqual(revokedSessionCheck.status, 401);

      // 6. Verify disk reload persistence & client-to-server cold rehydration recovery
      await storageBackend.flushPendingWrites();
      electionStore.reloadState();
      const reloadedAgent = electionStore.state.agents.find((a) => a.id === createdAgent.id);
      assert.ok(reloadedAgent, 'Agent must survive reloadState from election-store.json');

      // Snapshot records, simulate completely wiped ephemeral server container, then rehydrate
      const overviewBeforeWipe = (await (
        await fetch(`${url1}/api/admin/election/overview`, {
          headers: { Authorization: `Bearer ${e2eAdminToken}` },
        })
      ).json()) as {
        agents: Array<Record<string, unknown>>;
        electionReports: Array<Record<string, unknown>>;
      };

      electionStore.state.agents = electionStore.state.agents.filter((a) => a.id !== createdAgent.id);
      electionStore.state.electionReports = electionStore.state.electionReports.filter((r) => r.id !== reportJson.report.id);

      const rehydrateRes = await fetch(`${url1}/api/admin/election/rehydrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${e2eAdminToken}` },
        body: JSON.stringify({
          agents: overviewBeforeWipe.agents,
          electionReports: overviewBeforeWipe.electionReports,
          incidents: [],
          idCards: [],
          ec8aDocuments: [],
        }),
      });
      assert.strictEqual(rehydrateRes.status, 200);
      const rehydrated = (await rehydrateRes.json()) as {
        restored: { agents: number; reports: number };
        agents: Array<{ id: string; password?: string }>;
      };
      assert.ok(rehydrated.restored.agents >= 1);
      assert.ok(rehydrated.restored.reports >= 1);
      assert.strictEqual(rehydrated.agents.find((a) => a.id === createdAgent.id)?.password, resetData.password);

      // Restored agent can log in immediately using the restored credentials
      const postRehydrateLogin = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: createdAgent.token, password: resetData.password }),
      });
      assert.strictEqual(postRehydrateLogin.status, 200);

      // 7. IndexedDB mergeRecordsById preserves cached admin passwords if server returns blank
      const merged = mergeRecordsById(
        [{ id: createdAgent.id, status: 'ACTIVE', password: '' }],
        [{ id: createdAgent.id, status: 'PENDING', password: resetData.password }]
      );
      assert.strictEqual(merged[0].status, 'ACTIVE');
      assert.strictEqual(merged[0].password, resetData.password);

      // Timestamp-aware merge prefers strictly newer passwordUpdatedAt across local vs Firestore mirrors
      const newerCloudMerge = mergeRecordsById(
        [{ id: createdAgent.id, password: 'OLD-PWD-1', passwordUpdatedAt: '2026-12-20T10:00:00.000Z' }],
        [{ id: createdAgent.id, password: 'NEW-PWD-2', passwordUpdatedAt: '2026-12-22T12:00:00.000Z' }]
      );
      assert.strictEqual(newerCloudMerge[0].password, 'NEW-PWD-2');
    } finally {
      srv1!.closeAllConnections?.();
      await new Promise<void>((r) => srv1!.close(() => r()));
      restoreEnvAndStorageState();
    }
  });

  test('E2E: Vercel post-deploy warm lambda cache sync & bundled seed rehydrate password override succeed on login', async () => {
    const blobStore = new Map<string, { body: Buffer; contentType: string }>();
    let blobBaseUrl = '';

    const mockBlob = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', blobBaseUrl || 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (req.method === 'PUT') {
          const pathname = decodeURIComponent(urlObj.pathname.replace(/^\/+/, ''));
          blobStore.set(pathname, {
            body,
            contentType: String(req.headers['x-content-type'] || req.headers['content-type'] || 'application/octet-stream'),
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(
            JSON.stringify({
              url: `${blobBaseUrl}/files/${pathname}`,
              downloadUrl: `${blobBaseUrl}/files/${pathname}`,
              pathname,
            })
          );
        }
        if (req.method === 'GET' && urlObj.pathname === '/') {
          const prefix = urlObj.searchParams.get('prefix') || '';
          const blobs = Array.from(blobStore.entries())
            .filter(([p]) => p.startsWith(prefix))
            .map(([p, v]) => ({
              url: `${blobBaseUrl}/files/${p}`,
              downloadUrl: `${blobBaseUrl}/files/${p}`,
              pathname: p,
              size: v.body.length,
            }));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ blobs }));
        }
        if (req.method === 'GET' && urlObj.pathname.startsWith('/files/')) {
          const pathname = decodeURIComponent(urlObj.pathname.slice('/files/'.length));
          const obj = blobStore.get(pathname);
          if (!obj) {
            res.writeHead(404);
            return res.end();
          }
          res.writeHead(200, { 'Content-Length': String(obj.body.length), 'Content-Type': obj.contentType });
          return res.end(obj.body);
        }
        res.writeHead(404);
        return res.end();
      });
    });

    blobBaseUrl = await new Promise<string>((resolve) => {
      mockBlob.listen(0, '127.0.0.1', () => {
        const a = mockBlob.address();
        assert(a && typeof a === 'object');
        resolve(`http://127.0.0.1:${a.port}`);
      });
    });

    const cache1 = makeTempDir('danmaje-vercel-drift-');
    const app1 = createApiApp({ disableAutoBackup: true });
    let srv1: http.Server | undefined;

    try {
      process.env.VERCEL = '1';
      process.env.PERSISTENT_DATA_DIR = cache1;
      process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_mock_token_12345';
      process.env.VERCEL_BLOB_API_URL = blobBaseUrl;
      delete process.env.S3_BUCKET;
      delete process.env.R2_BUCKET;

      resetVaultInitFlagForTests();
      storageBackend.resetHydrationStateForTests();
      authEngine.reloadState();
      electionStore.reloadState();

      srv1 = app1.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => srv1!.once('listening', resolve));
      const a1 = srv1.address();
      assert(a1 && typeof a1 === 'object');
      const url1 = `http://127.0.0.1:${a1.port}`;

      const adminLoginRes = await fetch(`${url1}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'yakubusanishagari@gmail.com', password: 'Shagari234#' }),
      });
      assert.strictEqual(adminLoginRes.status, 200);
      const { token: adminTokenLocal } = (await adminLoginRes.json()) as { token: string };

      // Scenario A: Seeded/bundled agent ALREADY has a passwordHash on disk (e.g. ag-1 / ag-mxyk9nco).
      // Client/Firestore rehydrates with an updated password -> server MUST update hash & accept new password.
      const rehydratedPassword = 'DMJ-REHY-8844';
      const seededAgent = electionStore.state.agents.find((a) => a.id === 'ag-1');
      assert.ok(seededAgent && seededAgent.passwordHash, 'Bundled ag-1 must already have passwordHash');
      seededAgent.encryptedPassword = undefined;

      const rehydrateSeedRes = await fetch(`${url1}/api/admin/election/rehydrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenLocal}` },
        body: JSON.stringify({
          agents: [
            {
              id: seededAgent.id,
              uniqueToken: seededAgent.uniqueToken,
              token: seededAgent.token,
              agentName: seededAgent.agentName,
              password: rehydratedPassword,
              passwordUpdatedAt: new Date(Date.now() + 5000).toISOString(),
              status: 'VERIFIED',
            },
          ],
          electionReports: [],
          incidents: [],
          idCards: [],
          ec8aDocuments: [],
        }),
      });
      assert.strictEqual(rehydrateSeedRes.status, 200);
      const rehydrateJson = (await rehydrateSeedRes.json()) as {
        restored: { agents: number };
        agents: Array<{ id: string; password?: string }>;
      };
      assert.ok(rehydrateJson.restored.agents >= 1);
      assert.strictEqual(rehydrateJson.agents.find((a) => a.id === 'ag-1')?.password, rehydratedPassword);

      // Login with invisible zero-width clipboard artifacts + full URL + new password MUST succeed
      const cleanLogin = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: `https://danmaje.vercel.app/?agent_token=${seededAgent.token}\u200B#top`,
          password: `\uFEFF${rehydratedPassword}\u200B`,
        }),
      });
      assert.strictEqual(cleanLogin.status, 200);

      // Old bundled password / master key no longer bypasses rotated password
      const oldPwdAttempt = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: seededAgent.token, password: 'YABO001' }),
      });
      assert.strictEqual(oldPwdAttempt.status, 401);

      // Scenario B: Warm Vercel Lambda B cache drift -> Lambda A updates password in Blob while Lambda B stays warm (hydratedOnce=true)
      const createRes = await fetch(`${url1}/api/admin/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenLocal}` },
        body: JSON.stringify({
          agentName: 'Suleiman Warm Lambda Test',
          localGovernment: 'Shagari',
          ward: 'Shagari North Ward',
          pollingUnitName: 'Warm Cache Primary School',
          password: 'DMJ-WARM-1111',
        }),
      });
      assert.strictEqual(createRes.status, 201);
      const { agent: warmAgent } = (await createRes.json()) as { agent: { id: string; token: string } };

      // Capture Lambda B's stale state BEFORE Lambda A resets password to DMJ-WARM-2222
      const staleElectionFile = fs.readFileSync(path.join(cache1, 'election-store.json'));

      const resetWarmRes = await fetch(`${url1}/api/admin/agents/${encodeURIComponent(warmAgent.id)}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTokenLocal}` },
        body: JSON.stringify({ password: 'DMJ-WARM-2222' }),
      });
      assert.strictEqual(resetWarmRes.status, 200);
      await storageBackend.flushPendingWrites();

      // Roll ONLY local cache1 + in-memory electionStore back to V1 while keeping remote Blob at V2 and hydratedOnce=true!
      fs.writeFileSync(path.join(cache1, 'election-store.json'), staleElectionFile);
      electionStore.reloadState();

      // Warm Lambda B handles login with DMJ-WARM-2222 -> MUST refresh from Blob and return 200 OK
      const driftedLogin = await fetch(`${url1}/api/agents/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: warmAgent.token, password: 'DMJ-WARM-2222' }),
      });
      assert.strictEqual(driftedLogin.status, 200);
    } finally {
      await storageBackend.flushPendingWrites();
      if (srv1) {
        srv1.closeAllConnections?.();
        await new Promise<void>((r) => srv1!.close(() => r()));
      }
      mockBlob.closeAllConnections?.();
      await new Promise<void>((r) => mockBlob.close(() => r()));
      restoreEnvAndStorageState();
    }
  });
});



