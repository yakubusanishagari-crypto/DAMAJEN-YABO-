import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { authEngine } from '../server/auth.ts';
import { electionStore } from '../server/election.ts';

// Minimal valid 1x1 PNG binary (with PNG magic bytes & IHDR/IDAT/IEND chunks)
const VALID_1X1_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const APP_STORE_FILE = path.join(process.cwd(), 'data', 'app-store.json');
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
});

