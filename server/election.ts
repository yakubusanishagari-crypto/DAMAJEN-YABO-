import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { INITIAL_AGENTS, MASTER_CAMPAIGN_KEY } from '../src/data/initialAgents.ts';
import type {
  AgentIncidentReport,
  ElectionReport,
  IdCardAuditEvent,
  IdCardEnrollmentStatus,
  PollingUnitAgentLink,
} from '../src/types.ts';
import {
  authEngine,
  decryptAdminSecret,
  encryptAdminSecret,
  hashPassword,
  requireAdminAuth,
  signStatelessPayload,
  verifyPasswordHash,
  verifySignedToken,
  verifyStatelessPayload,
  type AuthenticatedRequest,
} from './auth.ts';
import { buildAgentIdCardPdf, buildElectionAnalyticsPdf } from './pdfGenerator.ts';
import { storageBackend } from './storageBackend.ts';
import {
  extractSupabaseFailureDetail,
  isSupabaseConfigured,
  supabaseAdminEnsureAuthUser,
  supabaseAuthSignInPassword,
  type SupabaseFailureDetail,
} from './supabaseClient.ts';
import {
  deleteAgentFromSupabase,
  isSupabaseDbReady,
  loadElectionStateFromSupabase,
  pushFullElectionStateToSupabase,
  syncAgentIdCardToSupabase,
  syncAgentToSupabase,
  syncCandidateVoteScoresToSupabase,
  syncEc8aDocumentToSupabase,
  syncElectionAuditLogToSupabase,
  syncElectionIncidentToSupabase,
  syncElectionMasterToSupabase,
  syncElectionReportToSupabase,
  syncNotificationToSupabase,
  syncPrimaryElectionReportToSupabase,
  syncVerificationRecordToSupabase,
  updateAgentSubmissionStatusInSupabase,
} from './supabaseDb.ts';
import { loadStoredUpload, registerCloudBackedUpload, saveValidatedUpload } from './uploads.ts';
import {
  adminCreateAgentSchema,
  adminRehydrateElectionSchema,
  adminResetAgentPasswordSchema,
  adminReviewDecisionSchema,
  agentIdEnrollmentSchema,
  agentIncidentSchema,
  agentLoginSchema,
  agentSelfRegisterSchema,
  ec8aUploadSchema,
  electionReportSubmitSchema,
  formatZodError,
  isTrustedCloudMediaUrl,
  verifyMagicBytes,
} from './validation.ts';

export const AGENT_COOKIE_NAME = 'danmaje_agent_ses';

function getElectionStorePath(): string {
  return storageBackend.getStoreFilePath('election-store.json');
}

// ==================== DATABASE COLLECTION TYPES ====================

export interface ElectionRecord {
  id: string;
  title: string;
  constituency: string;
  electionType: string;
  electionDate: string;
  status: 'UPCOMING' | 'ACTIVE' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
}

export interface PoliticalPartyRecord {
  id: string;
  code: string;
  name: string;
  colorHex: string;
  logoUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateRecord {
  id: string;
  electionId: string;
  partyId: string;
  partyCode: string;
  fullName: string;
  isPrimaryCandidate: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LgaRecord {
  id: string;
  name: string;
  state: string;
  code: string;
  createdAt: string;
  updatedAt: string;
}

export interface WardRecord {
  id: string;
  lgaId: string;
  lgaName: string;
  name: string;
  code: string;
  createdAt: string;
  updatedAt: string;
}

export interface PollingUnitRecord {
  id: string;
  lgaId: string;
  wardId: string;
  lgaName: string;
  wardName: string;
  name: string;
  code: string;
  registeredVoters: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredAgentRecord extends PollingUnitAgentLink {
  passwordHash?: string;
  passwordSalt?: string;
  encryptedPassword?: string;
  passwordUpdatedAt?: string;
  ownerUid?: string;
  electionId?: string;
  updatedAt?: string;
}

export interface AgentAssignmentRecord {
  id: string;
  agentId: string;
  electionId: string;
  lgaId: string;
  wardId: string;
  pollingUnitId: string;
  status: 'ACTIVE' | 'REASSIGNED' | 'REVOKED';
  createdAt: string;
  updatedAt: string;
}

export interface AgentIdCardRecord {
  id: string;
  agentId: string;
  cardNumber: string;
  fullName: string;
  gender: string;
  phone: string;
  partyName: string;
  designation: string;
  localGovernment: string;
  ward: string;
  pollingUnitName: string;
  pollingUnitCode: string;
  passportPhotoUrl: string;
  verificationStatus: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'REVOKED' | 'SUSPENDED';
  issueDate: string;
  expiryDate: string;
  qrVerificationToken: string;
  adminNotes?: string;
  history: IdCardAuditEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface CandidateVoteScoreRecord {
  id: string;
  reportId: string;
  electionId: string;
  candidateId: string;
  partyCode: string;
  votes: number;
  createdAt: string;
  updatedAt: string;
}

export interface Ec8aDocumentRecord {
  id: string;
  reportId: string;
  agentId: string;
  electionId: string;
  pollingUnitCode: string;
  pollingUnitName: string;
  ward: string;
  localGovernment: string;
  fileUrl: string;
  storagePath: string;
  sha256: string;
  verificationStatus: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  recipientId: string;
  recipientRole: 'ADMIN' | 'AGENT';
  title: string;
  message: string;
  category: string;
  isRead: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationRecordEntry {
  id: string;
  targetType: 'AGENT' | 'ID_CARD' | 'ELECTION_REPORT' | 'EC8A_DOCUMENT' | 'INCIDENT';
  targetId: string;
  agentId: string;
  decision: string;
  reviewerEmail: string;
  notes: string;
  createdAt: string;
}

export interface ElectionAuditEntry {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  status: 'SUCCESS' | 'WARNING' | 'BLOCKED';
  ip: string;
  details: string;
  createdAt: string;
}

export interface AgentSessionRecord {
  id: string;
  agentId: string;
  token: string;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  ip: string;
}

export interface ElectionDatabaseState {
  elections: ElectionRecord[];
  politicalParties: PoliticalPartyRecord[];
  candidates: CandidateRecord[];
  lgas: LgaRecord[];
  wards: WardRecord[];
  pollingUnits: PollingUnitRecord[];
  agents: StoredAgentRecord[];
  agentAssignments: AgentAssignmentRecord[];
  agentIdCards: AgentIdCardRecord[];
  electionReports: ElectionReport[];
  candidateVoteScores: CandidateVoteScoreRecord[];
  ec8aDocuments: Ec8aDocumentRecord[];
  electionIncidents: AgentIncidentReport[];
  notifications: NotificationRecord[];
  verificationRecords: VerificationRecordEntry[];
  auditLogs: ElectionAuditEntry[];
  agentSessions: AgentSessionRecord[];
  revokedSessionIds?: string[];
  storedUploads: Record<string, any>;
}

// ==================== INITIAL MASTER SEED DATA ====================

function createInitialSeedState(): ElectionDatabaseState {
  const nowIso = new Date().toISOString();

  const elections: ElectionRecord[] = [
    {
      id: 'elec-2026-yabo-shagari',
      title: 'Yabo / Shagari Federal Constituency General Election',
      constituency: 'Yabo / Shagari Federal Constituency, Sokoto State',
      electionType: 'House of Representatives',
      electionDate: '2026-10-18',
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const politicalParties: PoliticalPartyRecord[] = [
    { id: 'pty-apc', code: 'APC', name: 'All Progressives Congress', colorHex: '#103C2E', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-pdp', code: 'PDP', name: 'Peoples Democratic Party', colorHex: '#B91C1C', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-lp', code: 'LP', name: 'Labour Party', colorHex: '#059669', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-nnpp', code: 'NNPP', name: 'New Nigeria Peoples Party', colorHex: '#2563EB', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-apga', code: 'APGA', name: 'All Progressives Grand Alliance', colorHex: '#D97706', createdAt: nowIso, updatedAt: nowIso },
  ];

  const candidates: CandidateRecord[] = [
    {
      id: 'cand-danmaje',
      electionId: 'elec-2026-yabo-shagari',
      partyId: 'pty-apc',
      partyCode: 'APC',
      fullName: 'Hon. Umar Yusuf (Danmaje Yabo)',
      isPrimaryCandidate: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'cand-opponent',
      electionId: 'elec-2026-yabo-shagari',
      partyId: 'pty-pdp',
      partyCode: 'PDP',
      fullName: 'Main Challenger (PDP)',
      isPrimaryCandidate: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'cand-others',
      electionId: 'elec-2026-yabo-shagari',
      partyId: 'pty-lp',
      partyCode: 'OTHERS',
      fullName: 'Other Registered Parties',
      isPrimaryCandidate: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const lgas: LgaRecord[] = [
    { id: 'lga-yabo', name: 'Yabo', state: 'Sokoto', code: '01/05', createdAt: nowIso, updatedAt: nowIso },
    { id: 'lga-shagari', name: 'Shagari', state: 'Sokoto', code: '01/06', createdAt: nowIso, updatedAt: nowIso },
  ];

  const yaboWards = [
    'Yabo Central Ward', 'Kuchi Ward', 'Kilgori Ward', 'Bingaje Ward', 'Birnin Ruwa Ward',
    'Fakka Ward', 'Ruggar Iya Ward', 'Toranka Ward', 'Bakale Ward', 'Muza Ward',
  ];
  const shagariWards = [
    'Shagari South Ward', 'Shagari North Ward', 'Dandin Mahe Ward', 'Gangam Ward', 'Horo Birni Ward',
    'Jaredi Ward', 'Kajiji Ward', 'Kambama Ward', 'Lambara Ward', 'Mandera Ward', 'Sanyinna Ward', 'Shalla Ward',
  ];

  const wards: WardRecord[] = [
    ...yaboWards.map((name, i) => ({
      id: `ward-yabo-${i + 1}`,
      lgaId: 'lga-yabo',
      lgaName: 'Yabo',
      name,
      code: `01/05/${String(i + 1).padStart(2, '0')}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    })),
    ...shagariWards.map((name, i) => ({
      id: `ward-shagari-${i + 1}`,
      lgaId: 'lga-shagari',
      lgaName: 'Shagari',
      name,
      code: `01/06/${String(i + 1).padStart(2, '0')}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    })),
  ];

  const agents: StoredAgentRecord[] = INITIAL_AGENTS.map((ag) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(ag.password || 'DANMAJE2026', salt);
    return {
      ...ag,
      passwordHash,
      passwordSalt: salt,
      password: '', // never persist plaintext passwords on disk once hashed
      partyName: ag.partyName || 'APC',
      designation: ag.designation || 'Polling Unit Agent',
      idCardStatus: ag.idCardStatus || 'NOT_ENROLLED',
      electionId: 'elec-2026-yabo-shagari',
      updatedAt: nowIso,
    };
  });

  const pollingUnits: PollingUnitRecord[] = agents.map((ag, idx) => ({
    id: `pu-${idx + 1}`,
    lgaId: ag.localGovernment.toLowerCase().includes('shagari') ? 'lga-shagari' : 'lga-yabo',
    wardId: wards.find(w => w.name.toLowerCase() === (ag.ward || '').toLowerCase())?.id || 'ward-yabo-1',
    lgaName: ag.localGovernment,
    wardName: ag.ward || ag.wardName || 'Yabo Central Ward',
    name: ag.pollingUnitName,
    code: ag.pollingUnitCode || `01/05/00/${String(idx + 1).padStart(3, '0')}`,
    registeredVoters: 1100,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const agentAssignments: AgentAssignmentRecord[] = agents.map((ag, idx) => ({
    id: `assign-${ag.id}`,
    agentId: ag.id,
    electionId: 'elec-2026-yabo-shagari',
    lgaId: ag.localGovernment.toLowerCase().includes('shagari') ? 'lga-shagari' : 'lga-yabo',
    wardId: wards.find(w => w.name.toLowerCase() === (ag.ward || '').toLowerCase())?.id || 'ward-yabo-1',
    pollingUnitId: pollingUnits[idx]?.id || `pu-${idx + 1}`,
    status: 'ACTIVE',
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const initialReports: ElectionReport[] = [
    {
      id: 'rep-1',
      linkId: 'yabo-central-001',
      agentName: 'Aliyu Dan-Yabo',
      ward: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Town Hall Polling Unit 001',
      pollingUnitCode: '01/05/02/001',
      phone: '+234 803 456 7890',
      totalRegisteredVoters: 1250,
      totalAccreditedVoters: 780,
      totalValidVotes: 760,
      rejectedVotes: 20,
      danmajeVotes: 495,
      danmajePartyName: 'APC',
      opponentVotes: 240,
      opponentPartyName: 'PDP',
      otherPartyVotes: 25,
      otherPartyName: 'Other Parties',
      notes: 'Peaceful voting process. High turnout recorded. All party agents present during count.',
      verificationStatus: 'VERIFIED',
      submittedAt: '2026-10-18 15:30',
    },
    {
      id: 'rep-2',
      linkId: 'yabo-central-002',
      agentName: 'Sani Shehu',
      ward: 'Yabo Central Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Primary School Gate PU 002',
      pollingUnitCode: '01/05/02/002',
      phone: '+234 802 333 4455',
      totalRegisteredVoters: 980,
      totalAccreditedVoters: 620,
      totalValidVotes: 610,
      rejectedVotes: 10,
      danmajeVotes: 380,
      danmajePartyName: 'APC',
      opponentVotes: 200,
      opponentPartyName: 'PDP',
      otherPartyVotes: 30,
      otherPartyName: 'Other Parties',
      notes: 'Smooth exercise. Zero incident reported.',
      verificationStatus: 'VERIFIED',
      submittedAt: '2026-10-18 16:05',
    },
    {
      id: 'rep-3',
      linkId: 'kuchi-001',
      agentName: 'Musa Garba Kuchi',
      ward: 'Kuchi Ward',
      localGovernment: 'Yabo',
      pollingUnitName: 'Market Square PU 001',
      pollingUnitCode: '01/05/01/001',
      phone: '+234 805 111 2233',
      totalRegisteredVoters: 1400,
      totalAccreditedVoters: 890,
      totalValidVotes: 875,
      rejectedVotes: 15,
      danmajeVotes: 560,
      danmajePartyName: 'APC',
      opponentVotes: 285,
      opponentPartyName: 'PDP',
      otherPartyVotes: 30,
      otherPartyName: 'Other Parties',
      notes: 'Voters came out en masse. Result signed by INEC official and all agents.',
      verificationStatus: 'VERIFIED',
      submittedAt: '2026-10-18 16:40',
    },
    {
      id: 'rep-4',
      linkId: 'shagari-south-001',
      agentName: 'Garba Shagari',
      ward: 'Shagari South Ward',
      localGovernment: 'Shagari',
      pollingUnitName: 'Magajin Gari Open Space',
      pollingUnitCode: '01/06/01/001',
      phone: '+234 803 999 1122',
      totalRegisteredVoters: 1100,
      totalAccreditedVoters: 700,
      totalValidVotes: 685,
      rejectedVotes: 15,
      danmajeVotes: 430,
      danmajePartyName: 'APC',
      opponentVotes: 225,
      opponentPartyName: 'PDP',
      otherPartyVotes: 30,
      otherPartyName: 'Other Parties',
      notes: 'Collation completed successfully. Hon. Umar Yusuf leads comfortably.',
      verificationStatus: 'VERIFIED',
      submittedAt: '2026-10-18 17:10',
    },
  ];

  const candidateVoteScores: CandidateVoteScoreRecord[] = initialReports.flatMap((rep) => [
    {
      id: `score-${rep.id}-danmaje`,
      reportId: rep.id,
      electionId: 'elec-2026-yabo-shagari',
      candidateId: 'cand-danmaje',
      partyCode: rep.danmajePartyName || 'APC',
      votes: rep.danmajeVotes,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: `score-${rep.id}-opponent`,
      reportId: rep.id,
      electionId: 'elec-2026-yabo-shagari',
      candidateId: 'cand-opponent',
      partyCode: rep.opponentPartyName || 'PDP',
      votes: rep.opponentVotes,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: `score-${rep.id}-others`,
      reportId: rep.id,
      electionId: 'elec-2026-yabo-shagari',
      candidateId: 'cand-others',
      partyCode: 'OTHERS',
      votes: rep.otherPartyVotes || 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ]);

  return {
    elections,
    politicalParties,
    candidates,
    lgas,
    wards,
    pollingUnits,
    agents,
    agentAssignments,
    agentIdCards: [],
    electionReports: initialReports,
    candidateVoteScores,
    ec8aDocuments: [],
    electionIncidents: [],
    notifications: [],
    verificationRecords: [],
    auditLogs: [
      {
        id: `eaud_${Date.now().toString(36)}`,
        actorEmail: 'system@danmayeyabo.gov.ng',
        actorRole: 'System',
        action: 'Election Database Initialized',
        entityType: 'system',
        entityId: 'elec-2026-yabo-shagari',
        status: 'SUCCESS',
        ip: '127.0.0.1',
        details: 'Initialized 17-collection constituency election and agent registry schema.',
        createdAt: nowIso,
      },
    ],
    agentSessions: [],
    revokedSessionIds: [],
    storedUploads: {},
  };
}

// ==================== CRYPTOGRAPHIC & CREDENTIAL HELPERS ====================

function generateUniqueAgentToken(ward: string, agents: StoredAgentRecord[]): string {
  const cleanWard = ward.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pu';
  const taken = new Set(
    agents.flatMap((a) => [String(a.token || '').toLowerCase(), String(a.uniqueToken || '').toLowerCase()]).filter(Boolean)
  );
  for (let attempt = 0; attempt < 16; attempt++) {
    const suffixLen = attempt < 8 ? 2 : 3;
    const candidate = `${cleanWard}-${crypto.randomBytes(suffixLen).toString('hex')}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${cleanWard}-${Date.now().toString(36).slice(-4)}${crypto.randomBytes(1).toString('hex')}`;
}

function generateStrongAgentPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 4; i++) {
    p1 += alphabet[bytes[i] % alphabet.length];
    p2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `DMJ-${p1}-${p2}`;
}

function generateUniquePollingUnitCode(lga: string, agents: StoredAgentRecord[]): string {
  const prefix = lga.toLowerCase().includes('shagari') ? 'SHG' : 'YAB';
  const taken = new Set(agents.map((a) => String(a.pollingUnitCode || '').toUpperCase()));
  for (let attempt = 0; attempt < 25; attempt++) {
    const num = String((crypto.randomBytes(2).readUInt16BE(0) % 899) + 100);
    const code = `${prefix}/PU/${num}`;
    if (!taken.has(code)) return code;
  }
  return `${prefix}/PU/${Date.now().toString().slice(-4)}`;
}

// ==================== INTERNAL STORE MANAGER ====================

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function setAgentCookie(res: express.Response, signedToken: string, req: express.Request) {
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production' || req.secure);
  res.cookie(AGENT_COOKIE_NAME, signedToken, {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    path: '/api',
    maxAge: 24 * 60 * 60 * 1000,
  });
}

function clearAgentCookie(res: express.Response, req: express.Request) {
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production' || req.secure);
  res.clearCookie(AGENT_COOKIE_NAME, {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    path: '/api',
  });
}

function normalizeCredentialInput(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
}

export class ElectionBackendStore {
  public state: ElectionDatabaseState;
  private pendingSupabaseSyncs: Promise<void>[] = [];

  constructor() {
    this.state = this.loadState();
    storageBackend.registerHydrationListener((changedKeys) => {
      if (!changedKeys || changedKeys.includes('election-store.json')) {
        this.reloadState();
      }
    });
  }

  public enqueueSupabaseSync(op: Promise<void>): void {
    if (!isSupabaseDbReady()) return;
    op.catch(() => undefined);
    this.pendingSupabaseSyncs.push(op);
  }

  public async flushSupabaseSyncs(): Promise<void> {
    if (this.pendingSupabaseSyncs.length === 0) return;
    const batch = this.pendingSupabaseSyncs.splice(0, this.pendingSupabaseSyncs.length);
    const settled = await Promise.allSettled(batch);
    for (const outcome of settled) {
      if (outcome.status === 'rejected') {
        console.warn(
          '[Election] Non-fatal Supabase background sync warning:',
          outcome.reason instanceof Error ? outcome.reason.message : outcome.reason
        );
      }
    }
  }

  public async hydrateFromSupabase(
    remote: Partial<ElectionDatabaseState> & { failedTables?: string[] }
  ): Promise<void> {
    const failedTables = remote.failedTables || [];
    const hasSeededMaster =
      (Array.isArray(remote.agents) && remote.agents.length > 0) ||
      (Array.isArray(remote.electionReports) && remote.electionReports.length > 0) ||
      (Array.isArray(remote.elections) &&
        remote.elections.length > 0 &&
        Array.isArray(remote.lgas) &&
        remote.lgas.length > 0);

    if (!hasSeededMaster && failedTables.length === 0) {
      await pushFullElectionStateToSupabase(this.state, { onlyInsertMissing: true });
      return;
    }

    const failedSet = new Set(failedTables);
    const seed = createInitialSeedState();
    const agentsList = Array.isArray(remote.agents) ? remote.agents : [];
    const cardsList = Array.isArray(remote.agentIdCards) ? remote.agentIdCards : [];
    const cardsByAgentId = new Map(cardsList.map((c) => [c.agentId, c]));
    const agentsById = new Map(
      (failedSet.has('polling_unit_agents') ? this.state.agents : agentsList).map((a) => [a.id, a])
    );
    const existingIncidentsById = new Map(this.state.electionIncidents.map((inc) => [inc.id, inc]));

    const localAgentsById = new Map(this.state.agents.map((a) => [a.id, a]));
    const enrichedAgents: StoredAgentRecord[] = agentsList.map((ag) => {
      const card = cardsByAgentId.get(ag.id);
      const localMatch = localAgentsById.get(ag.id);
      return {
        ...ag,
        token: ag.token || ag.uniqueToken,
        wardName: ag.wardName || ag.ward,
        passwordHash: !ag.passwordHash && localMatch?.passwordHash ? localMatch.passwordHash : ag.passwordHash,
        passwordSalt: !ag.passwordSalt && localMatch?.passwordSalt ? localMatch.passwordSalt : ag.passwordSalt,
        encryptedPassword: !ag.encryptedPassword && localMatch?.encryptedPassword ? localMatch.encryptedPassword : ag.encryptedPassword,
        passwordUpdatedAt: ag.passwordUpdatedAt || localMatch?.passwordUpdatedAt,
        ...(card?.history && !ag.idCardHistory ? { idCardHistory: card.history } : {}),
      };
    });

    const enrichedIncidents: AgentIncidentReport[] = (remote.electionIncidents || []).map((inc) => {
      const ag = agentsById.get(inc.agentId);
      const existingInc = existingIncidentsById.get(inc.id);
      const resolvedLinkId =
        ag?.token ||
        ag?.uniqueToken ||
        (inc.linkId && inc.linkId !== inc.agentId ? inc.linkId : '') ||
        existingInc?.linkId ||
        inc.agentId ||
        '';
      const resolvedAgentName =
        ag?.fullName ||
        ag?.agentName ||
        (inc.agentName && inc.agentName !== 'Polling Unit Agent' ? inc.agentName : '') ||
        existingInc?.agentName ||
        'Polling Unit Agent';
      return {
        ...inc,
        linkId: resolvedLinkId,
        agentName: resolvedAgentName,
        submittedAt: inc.submittedAt || inc.createdAt || new Date().toISOString(),
      };
    });

    const mergeById = <T extends { id: string }>(localList: T[], remoteList: T[]): T[] => {
      const map = new Map<string, T>();
      for (const item of remoteList) map.set(item.id, item);
      for (const item of localList) {
        if (!map.has(item.id)) {
          map.set(item.id, item);
        }
      }
      return Array.from(map.values());
    };

    this.state = {
      ...this.state,
      elections: failedSet.has('elections')
        ? this.state.elections
        : remote.elections && remote.elections.length > 0
          ? remote.elections
          : seed.elections,
      politicalParties: failedSet.has('political_parties')
        ? this.state.politicalParties
        : remote.politicalParties && remote.politicalParties.length > 0
          ? remote.politicalParties
          : seed.politicalParties,
      candidates: failedSet.has('candidates')
        ? this.state.candidates
        : remote.candidates && remote.candidates.length > 0
          ? remote.candidates
          : seed.candidates,
      lgas: failedSet.has('lgas')
        ? this.state.lgas
        : remote.lgas && remote.lgas.length > 0
          ? remote.lgas
          : seed.lgas,
      wards: failedSet.has('wards')
        ? this.state.wards
        : remote.wards && remote.wards.length > 0
          ? remote.wards
          : seed.wards,
      pollingUnits: failedSet.has('polling_units')
        ? this.state.pollingUnits
        : remote.pollingUnits && remote.pollingUnits.length > 0
          ? remote.pollingUnits
          : seed.pollingUnits,
      agents: failedSet.has('polling_unit_agents') ? this.state.agents : mergeById(this.state.agents, enrichedAgents),
      agentAssignments: failedSet.has('agent_assignments')
        ? this.state.agentAssignments
        : remote.agentAssignments && remote.agentAssignments.length > 0
          ? remote.agentAssignments
          : seed.agentAssignments,
      agentIdCards: failedSet.has('agent_id_cards') ? this.state.agentIdCards : mergeById(this.state.agentIdCards, cardsList),
      electionReports: failedSet.has('election_reports') ? this.state.electionReports : mergeById(this.state.electionReports, remote.electionReports || []),
      candidateVoteScores: failedSet.has('candidate_vote_scores') ? this.state.candidateVoteScores : mergeById(this.state.candidateVoteScores, remote.candidateVoteScores || []),
      ec8aDocuments: failedSet.has('ec8a_documents') ? this.state.ec8aDocuments : mergeById(this.state.ec8aDocuments, remote.ec8aDocuments || []),
      electionIncidents: failedSet.has('election_incidents') ? this.state.electionIncidents : mergeById(this.state.electionIncidents, enrichedIncidents),
      notifications: failedSet.has('notifications') ? this.state.notifications : mergeById(this.state.notifications, remote.notifications || []),
      verificationRecords: failedSet.has('verification_records') ? this.state.verificationRecords : mergeById(this.state.verificationRecords, remote.verificationRecords || []),
      auditLogs: failedSet.has('election_audit_logs') ? this.state.auditLogs : mergeById(this.state.auditLogs, remote.auditLogs || []),
    };
    this.saveState();
  }

  public reloadState(): void {
    this.state = this.loadState();
  }

  private loadState(): ElectionDatabaseState {
    const seed = createInitialSeedState();
    const storePath = getElectionStorePath();
    const bundledSeedPath = path.join(process.cwd(), 'data', 'election-store.json');
    const sourcePath = fs.existsSync(storePath)
      ? storePath
      : fs.existsSync(bundledSeedPath)
        ? bundledSeedPath
        : null;
    try {
      if (sourcePath) {
        const raw = fs.readFileSync(sourcePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<ElectionDatabaseState>;
        const hydrated = {
          ...seed,
          ...parsed,
          elections: Array.isArray(parsed.elections) && parsed.elections.length > 0 ? parsed.elections : seed.elections,
          politicalParties: Array.isArray(parsed.politicalParties) && parsed.politicalParties.length > 0 ? parsed.politicalParties : seed.politicalParties,
          candidates: Array.isArray(parsed.candidates) && parsed.candidates.length > 0 ? parsed.candidates : seed.candidates,
          lgas: Array.isArray(parsed.lgas) && parsed.lgas.length > 0 ? parsed.lgas : seed.lgas,
          wards: Array.isArray(parsed.wards) && parsed.wards.length > 0 ? parsed.wards : seed.wards,
          pollingUnits: Array.isArray(parsed.pollingUnits) && parsed.pollingUnits.length > 0 ? parsed.pollingUnits : seed.pollingUnits,
          agents: Array.isArray(parsed.agents) && parsed.agents.length > 0 ? parsed.agents : seed.agents,
          agentAssignments: Array.isArray(parsed.agentAssignments) ? parsed.agentAssignments : seed.agentAssignments,
          agentIdCards: Array.isArray(parsed.agentIdCards) ? parsed.agentIdCards : [],
          electionReports: Array.isArray(parsed.electionReports) ? parsed.electionReports : seed.electionReports,
          candidateVoteScores: Array.isArray(parsed.candidateVoteScores) ? parsed.candidateVoteScores : seed.candidateVoteScores,
          ec8aDocuments: Array.isArray(parsed.ec8aDocuments) ? parsed.ec8aDocuments : [],
          electionIncidents: Array.isArray(parsed.electionIncidents) ? parsed.electionIncidents : [],
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
          verificationRecords: Array.isArray(parsed.verificationRecords) ? parsed.verificationRecords : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : seed.auditLogs,
          agentSessions: Array.isArray(parsed.agentSessions) ? parsed.agentSessions : [],
          revokedSessionIds: Array.isArray(parsed.revokedSessionIds) ? parsed.revokedSessionIds : [],
          storedUploads: parsed.storedUploads && typeof parsed.storedUploads === 'object' ? parsed.storedUploads : {},
        };
        if (sourcePath !== storePath) {
          storageBackend.writeLocalAtomic(storePath, JSON.stringify(hydrated, null, 2), 0o600);
        }
        return hydrated;
      }
    } catch {
      // Fallback to seed state
    }
    this.saveState(seed);
    return seed;
  }

  public saveState(targetState = this.state): void {
    storageBackend.writeStateFile(getElectionStorePath(), 'election-store.json', JSON.stringify(targetState, null, 2));
  }

  public sanitizeAgentForClient(agent: StoredAgentRecord): PollingUnitAgentLink {
    const { passwordHash: _ph, passwordSalt: _ps, encryptedPassword: _ep, ...safe } = agent;
    return {
      ...safe,
      password: '', // never transmit credentials in non-admin or public endpoints
    };
  }

  public sanitizeAgentForAdmin(agent: StoredAgentRecord): PollingUnitAgentLink {
    const { passwordHash: _ph, passwordSalt: _ps, encryptedPassword, ...safe } = agent;
    const recoveredPassword = decryptAdminSecret(encryptedPassword) || agent.password || '';
    return {
      ...safe,
      password: recoveredPassword,
    };
  }

  public logAudit(params: {
    actorEmail: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    status?: 'SUCCESS' | 'WARNING' | 'BLOCKED';
    ip?: string;
    details: string;
    skipSupabaseEnqueue?: boolean;
  }) {
    const entry: ElectionAuditEntry = {
      id: `eaud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      actorEmail: params.actorEmail.slice(0, 120),
      actorRole: params.actorRole.slice(0, 64),
      action: params.action.slice(0, 160),
      entityType: params.entityType.slice(0, 64),
      entityId: params.entityId.slice(0, 128),
      status: params.status || 'SUCCESS',
      ip: params.ip || '127.0.0.1',
      details: params.details.slice(0, 1000),
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs.unshift(entry);
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 500);
    }
    this.saveState();
    if (!params.skipSupabaseEnqueue) {
      this.enqueueSupabaseSync(
        syncElectionAuditLogToSupabase(entry).catch((err) => {
          console.warn('Supabase election_audit_logs sync warning:', err instanceof Error ? err.message : err);
        })
      );
    }
    return entry;
  }

  public pushNotification(params: {
    recipientId: string;
    recipientRole: 'ADMIN' | 'AGENT';
    title: string;
    message: string;
    category: string;
    skipSupabaseEnqueue?: boolean;
  }) {
    const nowIso = new Date().toISOString();
    const note: NotificationRecord = {
      id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      recipientId: params.recipientId,
      recipientRole: params.recipientRole,
      title: params.title.slice(0, 160),
      message: params.message.slice(0, 1000),
      category: params.category.slice(0, 40),
      isRead: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.state.notifications.unshift(note);
    if (this.state.notifications.length > 600) {
      this.state.notifications = this.state.notifications.slice(0, 600);
    }
    this.saveState();
    if (!params.skipSupabaseEnqueue) {
      this.enqueueSupabaseSync(
        syncNotificationToSupabase(note).catch((err) => {
          console.warn('Supabase notifications sync warning:', err instanceof Error ? err.message : err);
        })
      );
    }
    return note;
  }

  public recordVerification(params: {
    targetType: VerificationRecordEntry['targetType'];
    targetId: string;
    agentId: string;
    decision: string;
    reviewerEmail: string;
    notes: string;
  }) {
    const rec: VerificationRecordEntry = {
      id: `ver_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      targetType: params.targetType,
      targetId: params.targetId,
      agentId: params.agentId,
      decision: params.decision,
      reviewerEmail: params.reviewerEmail,
      notes: params.notes.slice(0, 1000),
      createdAt: new Date().toISOString(),
    };
    this.state.verificationRecords.unshift(rec);
    if (this.state.verificationRecords.length > 500) {
      this.state.verificationRecords = this.state.verificationRecords.slice(0, 500);
    }
    this.saveState();
    this.enqueueSupabaseSync(
      syncVerificationRecordToSupabase(rec).catch((err) => {
        console.warn('Supabase verification_records sync warning:', err instanceof Error ? err.message : err);
      })
    );
    return rec;
  }

  public createAgentSession(agent: StoredAgentRecord, ip: string): { token: string; session: AgentSessionRecord } {
    const now = Date.now();
    const expiresAt = now + 24 * 60 * 60 * 1000;
    const sessionId = crypto.randomBytes(24).toString('hex');
    const session: AgentSessionRecord = {
      id: sessionId,
      agentId: agent.id,
      token: agent.token || agent.uniqueToken,
      createdAt: now,
      lastActivityAt: now,
      expiresAt,
      ip,
    };
    this.state.agentSessions = this.state.agentSessions.filter((s) => s.expiresAt > now).slice(-250);
    this.state.agentSessions.push(session);
    this.saveState();
    const statelessToken = signStatelessPayload({
      v: 1,
      sid: sessionId,
      aid: agent.id,
      tok: agent.token || agent.uniqueToken,
      iat: now,
      exp: expiresAt,
    });
    return { token: statelessToken, session };
  }

  public revokeAgentSession(sessionId: string): void {
    const now = Date.now();
    this.state.agentSessions = this.state.agentSessions.filter((s) => s.id !== sessionId);
    const revoked = Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : [];
    if (!revoked.includes(sessionId)) {
      this.state.revokedSessionIds = [...revoked.slice(-400), sessionId];
    }
    this.state.agentSessions = this.state.agentSessions.filter((s) => s.expiresAt > now);
    this.saveState();
  }

  public resolveAgentSession(req: express.Request): { session: AgentSessionRecord | null; agent: StoredAgentRecord | null } {
    const authHeader = req.headers.authorization;
    let rawToken = '';
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      rawToken = authHeader.slice(7).trim();
    } else if (typeof req.headers['x-agent-session'] === 'string') {
      rawToken = req.headers['x-agent-session'].trim();
    } else {
      const cookies = parseCookies(req);
      rawToken = cookies[AGENT_COOKIE_NAME] || '';
    }

    if (!rawToken) return { session: null, agent: null };

    const now = Date.now();
    const revoked = new Set(Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : []);

    // 1. Check signed stateless token (survives Vercel cold starts without ephemeral memory)
    if (rawToken.startsWith('s1.')) {
      const claims = verifyStatelessPayload<{ v?: number; sid?: string; aid?: string; tok?: string; iat?: number; exp?: number }>(rawToken);
      if (!claims || !claims.sid || !claims.aid || !claims.exp || claims.exp <= now || revoked.has(claims.sid)) {
        return { session: null, agent: null };
      }
      const agent =
        this.state.agents.find((a) => a.id === claims.aid) ||
        (claims.tok ? this.state.agents.find((a) => a.token === claims.tok || a.uniqueToken === claims.tok) : undefined) ||
        null;
      if (!agent) return { session: null, agent: null };

      let existingSession = this.state.agentSessions.find((s) => s.id === claims.sid);
      if (!existingSession) {
        existingSession = {
          id: claims.sid,
          agentId: agent.id,
          token: agent.token || agent.uniqueToken,
          createdAt: claims.iat || now,
          lastActivityAt: now,
          expiresAt: claims.exp,
          ip: authEngine.getClientIp(req),
        };
        this.state.agentSessions.push(existingSession);
      } else {
        existingSession.lastActivityAt = now;
      }
      return { session: existingSession, agent };
    }

    // 2. Fallback: legacy HMAC sessionId token
    const sessionId = verifySignedToken(rawToken);
    if (!sessionId || revoked.has(sessionId)) return { session: null, agent: null };

    const session = this.state.agentSessions.find((s) => s.id === sessionId);
    if (!session || session.expiresAt <= now) {
      return { session: null, agent: null };
    }

    const agent = this.state.agents.find((a) => a.id === session.agentId) || null;
    if (!agent) return { session: null, agent: null };

    session.lastActivityAt = now;
    return { session, agent };
  }

  public computeAnalyticsSummary() {
    const map = new Map<string, ElectionReport>();
    for (const r of this.state.electionReports) {
      const key = r.pollingUnitCode || r.linkId || r.pollingUnitName || r.id;
      map.set(key, r);
    }
    const deduplicatedReports = Array.from(map.values());
    const totalAssignedPUs = Math.max(this.state.agents.length, deduplicatedReports.length, 1);
    const totalReportsReceived = deduplicatedReports.length;
    const verifiedReportsCount = deduplicatedReports.filter((r) => r.verificationStatus === 'VERIFIED').length;
    const pendingReportsCount = deduplicatedReports.filter((r) => !r.verificationStatus || r.verificationStatus === 'PENDING').length;
    const rejectedReportsCount = deduplicatedReports.filter((r) => r.verificationStatus === 'REJECTED').length;
    const pusYetToSubmit = Math.max(0, totalAssignedPUs - totalReportsReceived);
    const reportedIncidentsCount =
      this.state.electionIncidents.length +
      deduplicatedReports.filter((r) => r.notes && r.notes.toLowerCase().includes('incident')).length;
    const coveragePercentage = Math.min(100, Math.round((totalReportsReceived / totalAssignedPUs) * 100));

    const totalRegisteredVoters = deduplicatedReports.reduce((acc, r) => acc + (r.totalRegisteredVoters || 0), 0);
    const totalAccreditedVoters = deduplicatedReports.reduce((acc, r) => acc + (r.totalAccreditedVoters || 0), 0);
    const totalValidVotes = deduplicatedReports.reduce((acc, r) => acc + (r.totalValidVotes || 0), 0);
    const totalInvalidVotes = deduplicatedReports.reduce((acc, r) => acc + (r.rejectedVotes || 0), 0);
    const danmajeVotes = deduplicatedReports.reduce((acc, r) => acc + (r.danmajeVotes || 0), 0);
    const opponentVotes = deduplicatedReports.reduce((acc, r) => acc + (r.opponentVotes || 0), 0);
    const otherVotes = deduplicatedReports.reduce((acc, r) => acc + (r.otherPartyVotes || 0), 0);
    const voterTurnoutPct = totalRegisteredVoters > 0
      ? ((totalAccreditedVoters / totalRegisteredVoters) * 100).toFixed(1)
      : '0.0';

    return {
      deduplicatedReports,
      totalAssignedPUs,
      totalReportsReceived,
      verifiedReportsCount,
      pendingReportsCount,
      rejectedReportsCount,
      pusYetToSubmit,
      reportedIncidentsCount,
      coveragePercentage,
      totalRegisteredVoters,
      totalAccreditedVoters,
      totalValidVotes,
      totalInvalidVotes,
      voterTurnoutPct,
      danmajeVotes,
      opponentVotes,
      otherVotes,
      netMargin: danmajeVotes - opponentVotes,
    };
  }
}

export const electionStore = new ElectionBackendStore();

// ==================== EXPRESS ROUTES ====================

let inFlightElectionRefresh: Promise<void> | null = null;

export async function ensureElectionFreshFromSupabase(): Promise<void> {
  if (!isSupabaseDbReady()) return;
  if (!inFlightElectionRefresh) {
    inFlightElectionRefresh = (async () => {
      try {
        const remote = await loadElectionStateFromSupabase();
        await electionStore.hydrateFromSupabase(remote);
      } finally {
        inFlightElectionRefresh = null;
      }
    })();
  }
  await inFlightElectionRefresh;
}

async function requireAgentAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  await ensureElectionFreshFromSupabase().catch(() => undefined);
  let resolved = electionStore.resolveAgentSession(req);
  if ((!resolved.session || !resolved.agent) && storageBackend.isRemoteEnabled()) {
    await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    resolved = electionStore.resolveAgentSession(req);
  }
  if (!resolved.session || !resolved.agent) {
    return res.status(401).json({
      error: 'Agent session required. Please log in with your Polling Unit Agent credentials.',
      code: 'AGENT_UNAUTHENTICATED',
    });
  }
  if (resolved.agent.status === 'REVOKED' || resolved.agent.status === 'SUSPENDED') {
    return res.status(403).json({
      error: `Your agent accreditation is currently ${resolved.agent.status}. Contact Central Election Command.`,
      code: 'AGENT_REVOKED',
    });
  }
  (req as express.Request & { agentRecord?: StoredAgentRecord }).agentRecord = resolved.agent;
  next();
}

async function provisionAgentSupabaseSession(agent: StoredAgentRecord, plainPassword?: string) {
  if (!isSupabaseConfigured()) return null;
  const adminEmails = new Set(authEngine.listUsers().map(u => u.email.trim().toLowerCase()));
  const agentEmailLower = (agent.email || '').trim().toLowerCase();
  const isColliding = agentEmailLower && adminEmails.has(agentEmailLower);
  const loginEmail = (isColliding || !agent.email ? `${agent.id}@agents.danmajeyabo.local` : agent.email).trim().toLowerCase();
  const effectivePwd = plainPassword || decryptAdminSecret(agent.encryptedPassword) || agent.password;
  if (!effectivePwd) return null;
  try {
    const ensured = await supabaseAdminEnsureAuthUser({
      email: loginEmail,
      password: effectivePwd,
      fullName: agent.fullName || agent.agentName,
      role: 'AGENT',
    });
    if (ensured?.id && agent.ownerUid !== ensured.id) {
      agent.ownerUid = ensured.id;
    }
    return await supabaseAuthSignInPassword(loginEmail, effectivePwd);
  } catch {
    return null;
  }
}

export function mountElectionRoutes(app: express.Application) {
  type AgentReq = express.Request & { agentRecord?: StoredAgentRecord };

  // 1. Public Master Catalog (Elections, Parties, Candidates, LGAs, Wards, Polling Units, Non-PII Assigned PU Tokens)
  app.get('/api/election/master', async (_req, res) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    return res.json({
      elections: electionStore.state.elections,
      politicalParties: electionStore.state.politicalParties,
      candidates: electionStore.state.candidates,
      lgas: electionStore.state.lgas,
      wards: electionStore.state.wards,
      pollingUnits: electionStore.state.pollingUnits,
      assignedUnits: electionStore.state.agents
        .filter((a) => a.status !== 'REVOKED' && a.status !== 'SUSPENDED')
        .map((a) => ({
          id: a.id,
          token: a.token || a.uniqueToken,
          pollingUnitName: a.pollingUnitName,
          pollingUnitCode: a.pollingUnitCode || '',
          ward: a.ward || a.wardName || '',
          localGovernment: a.localGovernment,
          status: a.status || 'ACTIVE',
        })),
    });
  });

  // 2. Public Zero-PII QR Agent Verification Endpoint
  app.get('/api/agents/verify-qr', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'qr-verify', 60, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Too many verification requests. Please wait a moment.' });
    }
    await ensureElectionFreshFromSupabase().catch(() => undefined);

    const idParam = String(req.query.id || '').trim();
    const tokenParam = String(req.query.token || '').trim();
    if (!idParam && !tokenParam) {
      return res.status(400).json({ error: 'Agent verification ID or token is required.' });
    }

    const matched = electionStore.state.agents.find(
      (a) =>
        (tokenParam && (a.token === tokenParam || a.uniqueToken === tokenParam || a.idCardNumber === tokenParam)) ||
        (idParam && a.id === idParam)
    );

    if (!matched) {
      return res.status(404).json({
        valid: false,
        error: 'No accredited party agent card matches this QR verification signature.',
      });
    }

    const card = electionStore.state.agentIdCards.find((c) => c.agentId === matched.id);
    const isRevoked = matched.status === 'REVOKED' || matched.status === 'SUSPENDED';
    const effectiveStatus = isRevoked
      ? matched.status
      : matched.idCardStatus || 'NOT_ENROLLED';
    const isValid = !isRevoked && effectiveStatus === 'APPROVED';

    electionStore.logAudit({
      actorEmail: 'QR Verifier',
      actorRole: 'Public',
      action: 'QR ID Card Verified',
      entityType: 'agent_id_card',
      entityId: matched.id,
      status: isValid ? 'SUCCESS' : 'WARNING',
      ip,
      details: `QR check for ${matched.id} returned ${effectiveStatus}.`,
    });

    // Strictly non-PII public response (no phone, email, NIN, voter ID, address, or password)
    return res.json({
      valid: isValid,
      verificationStatus: effectiveStatus,
      accountStatus: matched.status || 'PENDING',
      cardNumber:
        matched.idCardNumber ||
        card?.cardNumber ||
        `DAN-${(matched.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${matched.id.slice(-4).toUpperCase()}`,
      agentDisplayName: matched.fullName || matched.agentName,
      partyName: matched.partyName || 'APC',
      designation: matched.designation || 'Polling Unit Agent',
      localGovernment: matched.localGovernment,
      ward: matched.ward || matched.wardName || '',
      pollingUnitName: matched.pollingUnitName,
      pollingUnitCode: matched.pollingUnitCode || '',
      passportPhotoUrl: isValid ? matched.passportPhotoUrl || '' : '',
      issueDate: matched.idCardReviewedAt || card?.issueDate || matched.createdAt || '2026-10-18',
      expiryDate: card?.expiryDate || '31 Dec 2027',
      checkedAt: new Date().toISOString(),
    });
  });

  // 3. Agent Self-Registration (Pending Admin Approval)
  app.post('/api/agents/register', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-register', 10, 15 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many registration requests. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
    }

    await ensureElectionFreshFromSupabase().catch(() => undefined);
    if (storageBackend.isRemoteEnabled()) {
      await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    }

    const parsed = agentSelfRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const d = parsed.data;
    const normPhone = d.phone.replace(/\D/g, '').slice(-10);
    const duplicate = electionStore.state.agents.find(
      (a) => a.phone.replace(/\D/g, '').slice(-10) === normPhone
    );
    if (duplicate) {
      return res.status(409).json({
        error: 'An agent account with this phone number already exists. Please sign in with your assigned token.',
      });
    }

    const token = generateUniqueAgentToken(d.ward, electionStore.state.agents);
    const plainPassword = normalizeCredentialInput(d.password);
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(plainPassword, salt);
    const encryptedPassword = encryptAdminSecret(plainPassword);
    const nowDisplay = new Date().toLocaleString();
    const nowIso = new Date().toISOString();
    const id = `ag-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

    const newAgent: StoredAgentRecord = {
      id,
      uniqueToken: token,
      token,
      password: '',
      passwordHash,
      passwordSalt: salt,
      encryptedPassword,
      passwordUpdatedAt: nowIso,
      agentName: d.fullName,
      fullName: d.fullName,
      gender: d.gender,
      phone: d.phone,
      email: d.email || undefined,
      localGovernment: d.localGovernment,
      ward: d.ward,
      wardName: d.ward,
      pollingUnitName: d.pollingUnitName,
      pollingUnitCode: d.pollingUnitCode,
      partyName: d.partyName.toUpperCase(),
      designation: d.designation,
      residentialAddress: d.residentialAddress,
      status: 'PENDING',
      isUsed: false,
      idCardStatus: 'NOT_ENROLLED',
      electionId: 'elec-2026-yabo-shagari',
      createdAt: nowDisplay,
      updatedAt: nowIso,
    };

    const assignment: AgentAssignmentRecord = {
      id: `assign-${id}`,
      agentId: id,
      electionId: 'elec-2026-yabo-shagari',
      lgaId: d.localGovernment.toLowerCase().includes('shagari') ? 'lga-shagari' : 'lga-yabo',
      wardId: electionStore.state.wards.find((w) => w.name.toLowerCase() === d.ward.toLowerCase())?.id || 'ward-yabo-1',
      pollingUnitId: `pu-${id}`,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const supabaseSession = await provisionAgentSupabaseSession(newAgent, plainPassword);
    electionStore.state.agents.unshift(newAgent);
    electionStore.state.agentAssignments.unshift(assignment);
    electionStore.saveState();

    electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: 'New Agent Registration',
      message: `${d.fullName} registered for ${d.pollingUnitName} (${d.ward}, ${d.localGovernment}) and awaits verification.`,
      category: 'AGENT_REGISTRATION',
    });

    electionStore.logAudit({
      actorEmail: d.email || d.phone,
      actorRole: 'Agent',
      action: 'Agent Self-Registered',
      entityType: 'agent',
      entityId: id,
      status: 'SUCCESS',
      ip,
      details: `Registered ${d.fullName} for ${d.pollingUnitName} (${token}).`,
    });

    const { token: sessionToken } = electionStore.createAgentSession(newAgent, ip);
    try {
      await syncAgentToSupabase(newAgent, assignment);
      await electionStore.flushSupabaseSyncs();
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to persist agent registration to PostgreSQL.',
      });
    }
    await storageBackend.flushPendingWrites();
    setAgentCookie(res, sessionToken, req);

    return res.status(201).json({
      agentToken: sessionToken,
      assignedToken: token,
      agent: electionStore.sanitizeAgentForClient(newAgent),
      supabaseSession,
      reports: [],
      incidents: [],
      notifications: [],
    });
  });

  // 4. Agent Secure Login
  app.post('/api/agents/login', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-login', 25, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many login attempts. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
    }

    const parsed = agentLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    await ensureElectionFreshFromSupabase().catch(() => undefined);
    if (storageBackend.isRemoteEnabled()) {
      await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    }

    let rawIdentifier = normalizeCredentialInput(parsed.data.identifier);
    let rawPassword = normalizeCredentialInput(parsed.data.password);

    if (rawIdentifier.includes('agent_token=') || rawIdentifier.includes('http')) {
      try {
        const noHash = rawIdentifier.split('#')[0];
        const q = noHash.includes('?') ? noHash.split('?')[1] : noHash;
        const sp = new URLSearchParams(q);
        const t = sp.get('agent_token') || sp.get('token');
        const p = sp.get('pwd') || sp.get('password');
        if (t) rawIdentifier = normalizeCredentialInput(t);
        if (p && !rawPassword) rawPassword = normalizeCredentialInput(p);
      } catch {
        // ignore URL parse error
      }
    }

    const normAlpha = rawIdentifier.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normEmail = rawIdentifier.toLowerCase();
    const normDigits = rawIdentifier.replace(/\D/g, '').replace(/^234/, '').replace(/^0/, '');

    // Match in deterministic priority order so placeholder dummy PU codes/phones never shadow exact matches:
    // 1. Exact uniqueToken / token
    let matched =
      electionStore.state.agents.find((ag) => {
        const t1 = (ag.uniqueToken || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const t2 = (ag.token || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return Boolean(normAlpha) && (t1 === normAlpha || t2 === normAlpha);
      }) || null;

    // 2. Exact case-insensitive email
    if (!matched && normEmail.includes('@')) {
      matched =
        electionStore.state.agents.find((ag) => (ag.email || '').trim().toLowerCase() === normEmail) || null;
    }

    // 3. Exact ID card number
    if (!matched && normAlpha.length >= 4) {
      matched =
        electionStore.state.agents.find(
          (ag) => (ag.idCardNumber || '').toLowerCase().replace(/[^a-z0-9]/g, '') === normAlpha
        ) || null;
    }

    // 4. Unique non-placeholder polling unit code
    if (!matched && normAlpha.length >= 4 && normAlpha !== '010500000') {
      const puMatches = electionStore.state.agents.filter((ag) => {
        const pu = (ag.pollingUnitCode || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return pu.length >= 4 && pu !== '010500000' && pu === normAlpha;
      });
      if (puMatches.length === 1) {
        matched = puMatches[0];
      }
    }

    // 5. Unique non-placeholder phone number
    if (!matched && normDigits.length >= 7 && normDigits !== '8030000000') {
      const phoneMatches = electionStore.state.agents.filter((ag) => {
        const phone = (ag.phone || '').replace(/\D/g, '').replace(/^234/, '').replace(/^0/, '');
        return phone.length >= 7 && phone !== '8030000000' && (phone === normDigits || phone.endsWith(normDigits));
      });
      if (phoneMatches.length === 1) {
        matched = phoneMatches[0];
      }
    }

    if (!matched) {
      electionStore.logAudit({
        actorEmail: rawIdentifier,
        actorRole: 'Agent',
        action: 'Agent Login Failed',
        entityType: 'agent',
        entityId: 'unknown',
        status: 'WARNING',
        ip,
        details: `Unknown agent identifier attempted login: ${rawIdentifier}.`,
      });
      return res.status(401).json({
        error: 'Unrecognized Agent Username/Token, Email, Polling Unit Code, or Phone Number.',
        code: 'AGENT_NOT_FOUND',
      });
    }

    if (matched.status === 'REVOKED' || matched.status === 'SUSPENDED') {
      return res.status(403).json({
        error: `This Agent Account is currently ${matched.status}. Contact Central Command to reactivate access.`,
        code: 'AGENT_SUSPENDED',
      });
    }

    const isSeededInitial = INITIAL_AGENTS.find((i) => i.id === matched.id || i.token === matched.token);
    const pwdValid =
      (matched.passwordHash && matched.passwordSalt
        ? verifyPasswordHash(rawPassword, matched.passwordSalt, matched.passwordHash)
        : false) ||
      (matched.password && matched.password === rawPassword) ||
      (isSeededInitial && !matched.passwordUpdatedAt && rawPassword.toUpperCase() === MASTER_CAMPAIGN_KEY);

    let supaAuthValid = false;
    if (!pwdValid && isSupabaseConfigured()) {
      const adminEmails = new Set(authEngine.listUsers().map(u => u.email.trim().toLowerCase()));
      const agentEmailLower = (matched.email || '').trim().toLowerCase();
      const isColliding = agentEmailLower && adminEmails.has(agentEmailLower);
      const loginEmail = (isColliding || !matched.email ? `${matched.id}@agents.danmajeyabo.local` : matched.email).trim().toLowerCase();
      const supaRes = await supabaseAuthSignInPassword(loginEmail, rawPassword);
      if (supaRes) {
        supaAuthValid = true;
      }
    }

    const pwdValidFinal = pwdValid || supaAuthValid;
    if (!pwdValidFinal) {
      electionStore.logAudit({
        actorEmail: matched.token || matched.id,
        actorRole: 'Agent',
        action: 'Agent Login Failed',
        entityType: 'agent',
        entityId: matched.id,
        status: 'WARNING',
        ip,
        details: 'Incorrect password entered for agent account.',
      });
      return res.status(401).json({
        error: 'Incorrect Agent Password. Please check uppercase/lowercase characters or request a password reset from Admin.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    if (supaAuthValid && (!matched.passwordHash || !matched.passwordSalt)) {
      const salt = crypto.randomBytes(16).toString('hex');
      matched.passwordSalt = salt;
      matched.passwordHash = hashPassword(rawPassword, salt);
      matched.encryptedPassword = encryptAdminSecret(rawPassword);
      matched.passwordUpdatedAt = new Date().toISOString();
      electionStore.saveState();
      await syncAgentToSupabase(matched).catch(() => undefined);
    }

    const supabaseSession = await provisionAgentSupabaseSession(matched, rawPassword);
    matched.lastLoginAt = new Date().toISOString();
    const { token: sessionToken } = electionStore.createAgentSession(matched, ip);
    await syncAgentToSupabase(matched).catch((err) => {
      console.warn('Supabase agent login timestamp sync warning:', err instanceof Error ? err.message : err);
    });
    await electionStore.flushSupabaseSyncs();
    await storageBackend.flushPendingWrites();
    setAgentCookie(res, sessionToken, req);

    electionStore.logAudit({
      actorEmail: matched.token || matched.id,
      actorRole: 'Agent',
      action: 'Agent Login Successful',
      entityType: 'agent',
      entityId: matched.id,
      status: 'SUCCESS',
      ip,
      details: `Authenticated Polling Unit Agent for ${matched.pollingUnitName}.`,
    });

    const effectiveToken = matched.token || matched.uniqueToken;
    const reports = electionStore.state.electionReports.filter(
      (r) => r.linkId === effectiveToken || r.linkId === matched.id || r.linkId === matched.token
    );
    const incidents = electionStore.state.electionIncidents.filter(
      (i) => i.agentId === matched.id || i.linkId === effectiveToken
    );
    const notifications = electionStore.state.notifications.filter(
      (n) => n.recipientRole === 'AGENT' && (n.recipientId === matched.id || n.recipientId === effectiveToken)
    );

    return res.json({
      agentToken: sessionToken,
      agent: electionStore.sanitizeAgentForClient(matched),
      supabaseSession,
      reports,
      incidents,
      notifications,
    });
  });

  app.post('/api/agents/logout', async (req, res) => {
    const resolved = electionStore.resolveAgentSession(req);
    if (resolved.session) {
      electionStore.revokeAgentSession(resolved.session.id);
      await storageBackend.flushPendingWrites();
    }
    clearAgentCookie(res, req);
    return res.json({ success: true });
  });

  // 5. Restore Authenticated Agent Session & Latest Server Data (Two-way Sync)
  app.get('/api/agents/session', requireAgentAuth, (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const effectiveToken = agent.token || agent.uniqueToken;
    const reports = electionStore.state.electionReports.filter(
      (r) => r.linkId === effectiveToken || r.linkId === agent.id || r.linkId === agent.token
    );
    const incidents = electionStore.state.electionIncidents.filter(
      (i) => i.agentId === agent.id || i.linkId === effectiveToken
    );
    const notifications = electionStore.state.notifications.filter(
      (n) => n.recipientRole === 'AGENT' && (n.recipientId === agent.id || n.recipientId === effectiveToken)
    );
    return res.json({
      agent: electionStore.sanitizeAgentForClient(agent),
      reports,
      incidents,
      notifications,
    });
  });

  // 6. Agent Passport Photo Validated Upload (supports base64 or direct Supabase cloud object registration)
  app.post('/api/agents/upload-passport', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-upload', 15, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: `Upload limit reached. Retry in ${rate.retryAfterSeconds}s.` });
    }

    const parsed = ec8aUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    try {
      if (!parsed.data.dataBase64 && parsed.data.storagePath && parsed.data.cloudDownloadUrl) {
        if (!isTrustedCloudMediaUrl(parsed.data.cloudDownloadUrl)) {
          return res.status(400).json({ error: 'Untrusted Supabase storage URL for passport upload.' });
        }
        const saved = await registerCloudBackedUpload({
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          sizeBytes: parsed.data.sizeBytes || 1024,
          sha256: parsed.data.sha256 || crypto.createHash('sha256').update(`${agent.id}:${parsed.data.storagePath}`).digest('hex'),
          visibility: 'private',
          category: 'agent-passport',
          folder: 'Election & Agents',
          uploadedBy: agent.token || agent.id,
          ownerAgentId: agent.id,
          cloudUrl: parsed.data.cloudDownloadUrl,
          cloudPath: parsed.data.storagePath,
        });
        await storageBackend.flushPendingWrites();
        return res.status(201).json(saved);
      }

      const rawBase64 = (
        (parsed.data.dataBase64 || '').includes(',')
          ? (parsed.data.dataBase64 || '').split(',').pop() || ''
          : (parsed.data.dataBase64 || '')
      ).replace(/\s+/g, '');
      const buffer = Buffer.from(rawBase64, 'base64');
      if (!buffer.length || buffer.length > 25 * 1024 * 1024) {
        return res.status(413).json({ error: 'Passport photograph must be under 25 MB.' });
      }
      if (!verifyMagicBytes(buffer, parsed.data.mimeType)) {
        return res.status(400).json({ error: 'Uploaded passport file does not match valid JPEG/PNG/WEBP image bytes.' });
      }

      const saved = await saveValidatedUpload({
        buffer,
        mimeType: parsed.data.mimeType,
        originalName: parsed.data.fileName,
        visibility: 'private',
        category: 'agent-passport',
        folder: 'Election & Agents',
        uploadedBy: agent.token || agent.id,
        ownerAgentId: agent.id,
      });
      await storageBackend.flushPendingWrites();

      return res.status(201).json(saved);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to store passport photograph on server.',
      });
    }
  });

  // 7. Agent Digital ID Card Enrollment Submission
  app.post('/api/agents/id-card/enroll', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const parsed = agentIdEnrollmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const d = parsed.data;
    const nowDisplay = new Date().toLocaleString();
    const nowIso = new Date().toISOString();
    const cardNumber =
      agent.idCardNumber ||
      `DAN-${(agent.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${agent.id.slice(-4).toUpperCase()}`;

    const historyEvent: IdCardAuditEvent = {
      action: agent.idCardStatus === 'REJECTED' ? 'RESUBMITTED_ENROLLMENT' : 'ENROLLED_FOR_APPROVAL',
      timestamp: nowDisplay,
      actor: d.fullName,
      note: 'Submitted full credentials and passport photograph for Admin approval.',
    };

    const idx = electionStore.state.agents.findIndex((a) => a.id === agent.id);
    if (idx === -1) return res.status(404).json({ error: 'Agent record not found.' });

    const updatedAgent: StoredAgentRecord = {
      ...electionStore.state.agents[idx],
      agentName: d.fullName,
      fullName: d.fullName,
      gender: d.gender,
      phone: d.phone,
      dateOfBirth: d.dateOfBirth,
      email: d.email || undefined,
      nin: d.nin,
      votersCardNumber: d.votersCardNumber,
      partyName: d.partyName.toUpperCase(),
      designation: d.designation,
      residentialAddress: d.residentialAddress,
      emergencyContact: d.emergencyContact,
      passportPhotoUrl: d.passportPhotoUrl,
      idCardStatus: 'PENDING_APPROVAL',
      idCardSubmittedAt: nowDisplay,
      idCardAdminNotes: undefined,
      idCardNumber: cardNumber,
      idCardHistory: [...(agent.idCardHistory || []), historyEvent],
      updatedAt: nowIso,
    };

    const existingCardIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
    const cardRecord: AgentIdCardRecord = {
      id: existingCardIdx >= 0 ? electionStore.state.agentIdCards[existingCardIdx].id : `card-${agent.id}`,
      agentId: agent.id,
      cardNumber,
      fullName: d.fullName,
      gender: d.gender,
      phone: d.phone,
      partyName: d.partyName.toUpperCase(),
      designation: d.designation,
      localGovernment: updatedAgent.localGovernment,
      ward: updatedAgent.ward || updatedAgent.wardName || '',
      pollingUnitName: updatedAgent.pollingUnitName,
      pollingUnitCode: updatedAgent.pollingUnitCode || '',
      passportPhotoUrl: d.passportPhotoUrl,
      verificationStatus: 'PENDING_APPROVAL',
      issueDate: nowDisplay,
      expiryDate: '31 Dec 2027',
      qrVerificationToken: updatedAgent.token || updatedAgent.uniqueToken,
      history: updatedAgent.idCardHistory || [historyEvent],
      createdAt: existingCardIdx >= 0 ? electionStore.state.agentIdCards[existingCardIdx].createdAt : nowIso,
      updatedAt: nowIso,
    };

    electionStore.state.agents[idx] = updatedAgent;
    if (existingCardIdx >= 0) {
      electionStore.state.agentIdCards[existingCardIdx] = cardRecord;
    } else {
      electionStore.state.agentIdCards.unshift(cardRecord);
    }

    electionStore.saveState();
    electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: 'ID Card Enrollment Pending Approval',
      message: `${d.fullName} (${updatedAgent.pollingUnitName}) submitted ID card enrollment for review.`,
      category: 'ID_CARD_ENROLLMENT',
    });
    electionStore.logAudit({
      actorEmail: updatedAgent.token || updatedAgent.id,
      actorRole: 'Agent',
      action: 'ID Card Enrollment Submitted',
      entityType: 'agent_id_card',
      entityId: cardRecord.id,
      status: 'SUCCESS',
      ip,
      details: `Agent ${d.fullName} enrolled ID card ${cardNumber} pending approval.`,
    });

    try {
      await syncAgentToSupabase(updatedAgent);
      await syncAgentIdCardToSupabase(cardRecord);
      await electionStore.flushSupabaseSyncs();
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to save ID card enrollment to PostgreSQL.',
      });
    }

    await storageBackend.flushPendingWrites();
    return res.json({
      agent: electionStore.sanitizeAgentForClient(updatedAgent),
      idCard: cardRecord,
    });
  });

  // 8. Official CR80 Agent ID Card PDF Download (Authenticated Agent OR Admin)
  app.get('/api/agents/id-card/pdf', async (req, res) => {
    await Promise.all([
      authEngine.ensureFreshFromDatabase().catch(() => undefined),
      ensureElectionFreshFromSupabase().catch(() => undefined),
    ]);
    const adminCheck = authEngine.resolveSessionFromToken(
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : ''
    );
    const agentCheck = electionStore.resolveAgentSession(req);
    const requestedAgentId = String(req.query.agentId || '').trim();

    let targetAgent: StoredAgentRecord | undefined;
    if (adminCheck.session && adminCheck.session.scope === 'FULL_ACCESS' && requestedAgentId) {
      targetAgent = electionStore.state.agents.find((a) => a.id === requestedAgentId);
    } else if (agentCheck.agent) {
      targetAgent = agentCheck.agent;
    }

    if (!targetAgent) {
      return res.status(401).json({ error: 'Authentication required to download official Agent ID Card PDF.' });
    }

    if (targetAgent.idCardStatus !== 'APPROVED' && !adminCheck.session) {
      return res.status(403).json({
        error: 'Official ID Card PDF is available only after administrator verification and approval.',
      });
    }

    const origin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const cardNumber =
      targetAgent.idCardNumber ||
      `DAN-${(targetAgent.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${targetAgent.id.slice(-4).toUpperCase()}`;

    let passportPhotoBuffer: Buffer | undefined;
    const rawPhotoUrl = String(targetAgent.passportPhotoUrl || '').trim();
    if (rawPhotoUrl.startsWith('/api/files/')) {
      const uploadId = rawPhotoUrl.slice('/api/files/'.length).split('?')[0].trim();
      const loaded = await loadStoredUpload(uploadId);
      if (loaded?.buffer?.length) {
        passportPhotoBuffer = loaded.buffer;
      }
    } else if (rawPhotoUrl.startsWith('data:image/') && rawPhotoUrl.includes(';base64,')) {
      try {
        const b64 = rawPhotoUrl.split(';base64,').pop() || '';
        const decoded = Buffer.from(b64, 'base64');
        if (decoded.length > 0) passportPhotoBuffer = decoded;
      } catch {
        // Ignore malformed inline image fallback
      }
    }

    let officialCrestBuffer: Buffer | undefined;
    try {
      const crestPath = path.join(process.cwd(), 'public', 'official_logo.png');
      if (fs.existsSync(crestPath)) {
        officialCrestBuffer = fs.readFileSync(crestPath);
      }
    } catch {
      // Optional crest fallback
    }

    const pdf = buildAgentIdCardPdf({
      cardNumber,
      fullName: targetAgent.fullName || targetAgent.agentName,
      gender: targetAgent.gender || 'Verified',
      phone: targetAgent.phone,
      partyName: targetAgent.partyName || 'APC',
      designation: targetAgent.designation || 'Polling Unit Agent',
      localGovernment: targetAgent.localGovernment,
      ward: targetAgent.ward || targetAgent.wardName || '',
      pollingUnitName: targetAgent.pollingUnitName,
      pollingUnitCode: targetAgent.pollingUnitCode || '01/05/00/000',
      verificationStatus:
        targetAgent.status === 'REVOKED' || targetAgent.status === 'SUSPENDED'
          ? targetAgent.status
          : targetAgent.idCardStatus || 'APPROVED',
      issueDate: targetAgent.idCardReviewedAt || targetAgent.createdAt || '2026-10-18',
      expiryDate: '31 Dec 2027',
      verificationUrl: `${origin}/?verify_agent=${encodeURIComponent(targetAgent.id)}&token=${encodeURIComponent(
        targetAgent.token || targetAgent.uniqueToken
      )}`,
      passportPhotoBuffer,
      officialCrestBuffer,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Agent_ID_Card_${cardNumber}.pdf"`);
    return res.send(pdf);
  });

  // 9. Polling Unit Election Report Submission (Two-Stage Primary Commit + Secondary Sync & Duplicate Prevention)
  app.post('/api/agents/reports', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-report', 25, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: `Report rate limit reached. Wait ${rate.retryAfterSeconds}s.` });
    }

    const parsed = electionReportSubmitSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const d = parsed.data;
    if (d.totalAccreditedVoters > d.totalRegisteredVoters) {
      return res.status(400).json({ error: 'Accredited voters cannot exceed total registered voters.' });
    }
    if (d.totalValidVotes + d.rejectedVotes > d.totalAccreditedVoters) {
      return res.status(400).json({
        error: 'Total Valid Votes plus Rejected Votes cannot exceed Total Accredited Voters.',
      });
    }
    if (d.danmajeVotes + d.opponentVotes + d.otherPartyVotes > d.totalValidVotes) {
      return res.status(400).json({
        error: 'Sum of candidate votes (Danmaje + Opponent + Other Parties) cannot exceed Total Valid Votes.',
      });
    }

    const effectiveToken = agent.token || agent.uniqueToken || agent.id;
    const nowDisplay = new Date().toLocaleString();
    const nowIso = new Date().toISOString();

    const existingIdx = electionStore.state.electionReports.findIndex((r) => {
      const repAgentId = (r as unknown as { agentId?: string }).agentId;
      return (
        r.linkId === effectiveToken ||
        r.linkId === agent.id ||
        (repAgentId && repAgentId === agent.id) ||
        (agent.pollingUnitCode && r.pollingUnitCode === agent.pollingUnitCode && r.linkId === effectiveToken)
      );
    });
    const existingReport = existingIdx >= 0 ? electionStore.state.electionReports[existingIdx] : undefined;
    const reportId = existingReport?.id || `rep_${Date.now().toString(36)}`;

    const report: ElectionReport = {
      id: reportId,
      linkId: effectiveToken,
      agentName: agent.fullName || agent.agentName,
      ward: agent.ward || agent.wardName || 'Constituency Ward',
      localGovernment: agent.localGovernment || 'Yabo',
      pollingUnitName: agent.pollingUnitName,
      pollingUnitCode: agent.pollingUnitCode || '01/05/00/000',
      phone: agent.phone,
      totalRegisteredVoters: d.totalRegisteredVoters,
      totalAccreditedVoters: d.totalAccreditedVoters,
      totalValidVotes: d.totalValidVotes,
      rejectedVotes: d.rejectedVotes,
      danmajeVotes: d.danmajeVotes,
      danmajePartyName: d.danmajePartyName,
      opponentVotes: d.opponentVotes,
      opponentPartyName: d.opponentPartyName,
      otherPartyVotes: d.otherPartyVotes,
      otherPartyName: d.otherPartyName,
      notes: d.notes,
      inquiryDetails: d.inquiryDetails,
      ec8aPhotoUrl: existingReport?.ec8aPhotoUrl,
      evidenceVerifiedStatus: existingReport?.evidenceVerifiedStatus,
      verificationStatus: existingReport?.verificationStatus === 'VERIFIED' ? 'PENDING' : existingReport?.verificationStatus || 'PENDING',
      adminResponse: existingReport?.adminResponse,
      adminRespondedAt: existingReport?.adminRespondedAt,
      adminRespondedBy: existingReport?.adminRespondedBy,
      submittedAt: nowDisplay,
    };

    const scoreRecords: CandidateVoteScoreRecord[] = [
      {
        id: `score-${reportId}-danmaje`,
        reportId,
        electionId: d.electionId,
        candidateId: 'cand-danmaje',
        partyCode: d.danmajePartyName,
        votes: d.danmajeVotes,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: `score-${reportId}-opponent`,
        reportId,
        electionId: d.electionId,
        candidateId: 'cand-opponent',
        partyCode: d.opponentPartyName,
        votes: d.opponentVotes,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: `score-${reportId}-others`,
        reportId,
        electionId: d.electionId,
        candidateId: 'cand-others',
        partyCode: 'OTHERS',
        votes: d.otherPartyVotes,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const knownAgentIds = new Set(electionStore.state.agents.map((a) => a.id));
    const knownElectionIds = new Set(electionStore.state.elections.map((e) => e.id));

    // STAGE 1: Commit primary record (election_reports) BEFORE mutating persistent local state
    try {
      await syncPrimaryElectionReportToSupabase(
        { ...(report as unknown as Record<string, unknown>), agentId: agent.id, electionId: d.electionId },
        {
          knownAgentIds,
          knownElectionIds,
          masterState: electionStore.state,
          agentRecord: agent,
        }
      );
    } catch (err) {
      const failure = extractSupabaseFailureDetail(err, 'election_reports', 'UPSERT');
      return res.status(500).json({
        primarySaved: false,
        error: failure.message,
        failure,
      });
    }

    // Primary write confirmed -> commit local state atomically
    if (existingIdx >= 0) {
      electionStore.state.electionReports[existingIdx] = report;
    } else {
      electionStore.state.electionReports.unshift(report);
    }

    electionStore.state.candidateVoteScores = [
      ...electionStore.state.candidateVoteScores.filter((s) => s.reportId !== reportId),
      ...scoreRecords,
    ];

    const agIdx = electionStore.state.agents.findIndex((a) => a.id === agent.id);
    let updatedAgent: StoredAgentRecord | undefined;
    if (agIdx >= 0) {
      updatedAgent = {
        ...electionStore.state.agents[agIdx],
        isUsed: true,
        status: electionStore.state.agents[agIdx].status === 'VERIFIED' ? 'VERIFIED' : 'SUBMITTED',
        updatedAt: nowIso,
      };
      electionStore.state.agents[agIdx] = updatedAgent;
    }

    const note = electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: 'Polling Unit Result Transmitted',
      message: `${agent.pollingUnitName} (${agent.ward}) transmitted tallies: Danmaje ${d.danmajeVotes} vs Opponent ${d.opponentVotes}.`,
      category: 'RESULT_SUBMISSION',
      skipSupabaseEnqueue: true,
    });
    const auditEntry = electionStore.logAudit({
      actorEmail: effectiveToken,
      actorRole: 'Agent',
      action: existingReport ? 'Election Report Updated' : 'Election Report Submitted',
      entityType: 'election_report',
      entityId: reportId,
      status: 'SUCCESS',
      ip,
      details: `PU ${agent.pollingUnitCode}: Valid=${d.totalValidVotes}, Danmaje=${d.danmajeVotes}, Opp=${d.opponentVotes}.`,
      skipSupabaseEnqueue: true,
    });

    electionStore.saveState();
    await storageBackend.flushPendingWrites();

    // STAGE 2: Secondary database operations (each isolated so primary save is never masked as failed)
    const secondaryFailures: SupabaseFailureDetail[] = [];

    if (isSupabaseDbReady()) {
      try {
        await syncCandidateVoteScoresToSupabase(scoreRecords, electionStore.state);
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'candidate_vote_scores', 'UPSERT');
        secondaryFailures.push(detail);
        console.warn('Secondary Supabase sync failed (candidate_vote_scores):', detail);
      }

      if (updatedAgent) {
        try {
          await updateAgentSubmissionStatusInSupabase(updatedAgent, knownElectionIds);
        } catch (err) {
          const detail = extractSupabaseFailureDetail(err, 'polling_unit_agents', 'UPDATE');
          secondaryFailures.push(detail);
          console.warn('Secondary Supabase sync failed (polling_unit_agents):', detail);
        }
      }

      try {
        await syncNotificationToSupabase(note);
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'notifications', 'UPSERT');
        secondaryFailures.push(detail);
        console.warn('Secondary Supabase sync failed (notifications):', detail);
      }

      try {
        await syncElectionAuditLogToSupabase(auditEntry);
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'election_audit_logs', 'UPSERT');
        secondaryFailures.push(detail);
        console.warn('Secondary Supabase sync failed (election_audit_logs):', detail);
      }

      try {
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'supabase_background_sync', 'UPSERT');
        secondaryFailures.push(detail);
      }
    }

    return res.status(existingReport ? 200 : 201).json({
      primarySaved: true,
      secondarySyncStatus: secondaryFailures.length > 0 ? 'partial_failure' : 'synced',
      secondaryFailures,
      ...(secondaryFailures.length > 0
        ? {
            warning: `Application report saved (${report.id}), but ${secondaryFailures.length} secondary database operation(s) failed: ${secondaryFailures
              .map((f) => `${f.table} (${f.status}${f.code ? `/${f.code}` : ''})`)
              .join(', ')}.`,
          }
        : {}),
      report,
      agent: updatedAgent ? electionStore.sanitizeAgentForClient(updatedAgent) : undefined,
    });
  });

  // 10. Direct INEC Form EC8A Camera Upload & Binding (Two-Stage Primary Commit + Duplicate Prevention)
  app.post('/api/agents/ec8a/upload', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'ec8a-upload', 15, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({ error: `EC8A upload rate limit reached. Wait ${rate.retryAfterSeconds}s.` });
    }

    const parsed = ec8aUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    let saved: { url: string; sha256: string };
    try {
      if (!parsed.data.dataBase64 && parsed.data.storagePath && parsed.data.cloudDownloadUrl) {
        if (!isTrustedCloudMediaUrl(parsed.data.cloudDownloadUrl)) {
          return res.status(400).json({ error: 'Untrusted Supabase storage URL for EC8A upload.' });
        }
        saved = await registerCloudBackedUpload({
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          sizeBytes: parsed.data.sizeBytes || 1024,
          sha256: parsed.data.sha256 || crypto.createHash('sha256').update(`${agent.id}:${parsed.data.storagePath}`).digest('hex'),
          visibility: 'private',
          category: 'ec8a-evidence',
          folder: 'Election & Agents',
          uploadedBy: agent.token || agent.id,
          ownerAgentId: agent.id,
          cloudUrl: parsed.data.cloudDownloadUrl,
          cloudPath: parsed.data.storagePath,
        });
      } else {
        const rawBase64 = (
          (parsed.data.dataBase64 || '').includes(',')
            ? (parsed.data.dataBase64 || '').split(',').pop() || ''
            : (parsed.data.dataBase64 || '')
        ).replace(/\s+/g, '');
        const buffer = Buffer.from(rawBase64, 'base64');
        if (!buffer.length || buffer.length > 25 * 1024 * 1024) {
          return res.status(413).json({ error: 'Form EC8A photograph must be under 25 MB.' });
        }
        if (!verifyMagicBytes(buffer, parsed.data.mimeType)) {
          electionStore.logAudit({
            actorEmail: agent.token || agent.id,
            actorRole: 'Agent',
            action: 'Invalid EC8A File Signature Blocked',
            entityType: 'ec8a_document',
            entityId: agent.id,
            status: 'BLOCKED',
            ip,
            details: `Magic-byte verification failed for ${parsed.data.fileName}.`,
          });
          return res.status(400).json({ error: 'Uploaded EC8A image failed binary signature validation.' });
        }

        saved = await saveValidatedUpload({
          buffer,
          mimeType: parsed.data.mimeType,
          originalName: parsed.data.fileName,
          visibility: 'private',
          category: 'ec8a-evidence',
          folder: 'Election & Agents',
          uploadedBy: agent.token || agent.id,
          ownerAgentId: agent.id,
        });
      }
      await storageBackend.flushPendingWrites();
    } catch (err) {
      return res.status(500).json({
        primarySaved: false,
        error: err instanceof Error ? err.message : 'Unable to store Form EC8A photograph on server.',
      });
    }

    const effectiveToken = agent.token || agent.uniqueToken || agent.id;
    const nowDisplay = new Date().toLocaleString();
    const nowIso = new Date().toISOString();
    const existingIdx = electionStore.state.electionReports.findIndex((r) => {
      const repAgentId = (r as unknown as { agentId?: string }).agentId;
      return (
        r.linkId === effectiveToken ||
        r.linkId === agent.id ||
        (repAgentId && repAgentId === agent.id) ||
        (parsed.data.reportId && r.id === parsed.data.reportId)
      );
    });

    const fileUrl = saved.url;
    const linkedReport: ElectionReport =
      existingIdx >= 0
        ? {
            ...electionStore.state.electionReports[existingIdx],
            ec8aPhotoUrl: fileUrl,
            evidenceVerifiedStatus: 'PENDING_REVIEW',
          }
        : {
            id: `rep_${Date.now().toString(36)}`,
            linkId: effectiveToken,
            agentName: agent.fullName || agent.agentName,
            ward: agent.ward || agent.wardName || 'Constituency Ward',
            localGovernment: agent.localGovernment || 'Yabo',
            pollingUnitName: agent.pollingUnitName,
            pollingUnitCode: agent.pollingUnitCode || '01/05/00/000',
            phone: agent.phone,
            totalRegisteredVoters: 0,
            totalAccreditedVoters: 0,
            totalValidVotes: 0,
            rejectedVotes: 0,
            danmajeVotes: 0,
            opponentVotes: 0,
            otherPartyVotes: 0,
            notes: 'Form EC8A result sheet uploaded via Camera Capture (tally pending agent submission).',
            submittedAt: nowDisplay,
            ec8aPhotoUrl: fileUrl,
            evidenceVerifiedStatus: 'PENDING_REVIEW',
            verificationStatus: 'PENDING',
          };

    // Reuse matching EC8A document entry on retry (prevent duplicate ec8a_documents rows)
    const existingEc8aIdx = electionStore.state.ec8aDocuments.findIndex(
      (doc) =>
        doc.reportId === linkedReport.id &&
        (doc.sha256 === saved.sha256 ||
          doc.storagePath === (parsed.data.storagePath || saved.url))
    );
    const existingEc8a = existingEc8aIdx >= 0 ? electionStore.state.ec8aDocuments[existingEc8aIdx] : undefined;

    const ec8aDoc: Ec8aDocumentRecord = {
      id: existingEc8a?.id || `ec8a_${Date.now().toString(36)}`,
      reportId: linkedReport.id,
      agentId: agent.id,
      electionId: 'elec-2026-yabo-shagari',
      pollingUnitCode: linkedReport.pollingUnitCode,
      pollingUnitName: linkedReport.pollingUnitName,
      ward: linkedReport.ward,
      localGovernment: linkedReport.localGovernment,
      fileUrl,
      storagePath: parsed.data.storagePath || saved.url,
      sha256: saved.sha256,
      verificationStatus: 'PENDING_REVIEW',
      createdAt: existingEc8a?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const knownAgentIds = new Set(electionStore.state.agents.map((a) => a.id));
    const knownElectionIds = new Set(electionStore.state.elections.map((e) => e.id));

    // STAGE 1: Commit primary report record (election_reports) BEFORE mutating local state
    try {
      await syncPrimaryElectionReportToSupabase(
        { ...(linkedReport as unknown as Record<string, unknown>), agentId: agent.id },
        {
          knownAgentIds,
          knownElectionIds,
          masterState: electionStore.state,
          agentRecord: agent,
        }
      );
    } catch (err) {
      const failure = extractSupabaseFailureDetail(err, 'election_reports', 'UPSERT');
      return res.status(500).json({
        primarySaved: false,
        error: failure.message,
        failure,
      });
    }

    // Primary write confirmed -> commit local state without creating duplicates
    if (existingIdx >= 0) {
      electionStore.state.electionReports[existingIdx] = linkedReport;
    } else {
      electionStore.state.electionReports.unshift(linkedReport);
    }

    if (existingEc8aIdx >= 0) {
      electionStore.state.ec8aDocuments[existingEc8aIdx] = ec8aDoc;
    } else {
      electionStore.state.ec8aDocuments.unshift(ec8aDoc);
    }

    const note = electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: 'Form EC8A Photograph Uploaded',
      message: `${linkedReport.pollingUnitName} (${linkedReport.pollingUnitCode}) uploaded signed Form EC8A evidence for review.`,
      category: 'EC8A_UPLOAD',
      skipSupabaseEnqueue: true,
    });
    const auditEntry = electionStore.logAudit({
      actorEmail: effectiveToken,
      actorRole: 'Agent',
      action: existingEc8a ? 'Form EC8A Evidence Re-synced' : 'Form EC8A Evidence Uploaded',
      entityType: 'ec8a_document',
      entityId: ec8aDoc.id,
      status: 'SUCCESS',
      ip,
      details: `Bound Form EC8A (${saved.sha256.slice(0, 12)}...) to Report ${linkedReport.id}.`,
      skipSupabaseEnqueue: true,
    });

    electionStore.saveState();
    await storageBackend.flushPendingWrites();

    // STAGE 2: Secondary database operations (ec8a_documents, notifications, election_audit_logs)
    const secondaryFailures: SupabaseFailureDetail[] = [];

    if (isSupabaseDbReady()) {
      try {
        await syncEc8aDocumentToSupabase(ec8aDoc, {
          masterState: electionStore.state,
          agentRecord: agent,
          knownElectionIds,
        });
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'ec8a_documents', 'UPSERT');
        secondaryFailures.push(detail);
        console.warn('Secondary Supabase sync failed (ec8a_documents):', detail);
      }

      try {
        await syncNotificationToSupabase(note);
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'notifications', 'UPSERT');
        secondaryFailures.push(detail);
        console.warn('Secondary Supabase sync failed (notifications):', detail);
      }

      try {
        await syncElectionAuditLogToSupabase(auditEntry);
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'election_audit_logs', 'UPSERT');
        secondaryFailures.push(detail);
        console.warn('Secondary Supabase sync failed (election_audit_logs):', detail);
      }

      try {
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        const detail = extractSupabaseFailureDetail(err, 'supabase_background_sync', 'UPSERT');
        secondaryFailures.push(detail);
      }
    }

    return res.status(existingEc8a ? 200 : 201).json({
      primarySaved: true,
      secondarySyncStatus: secondaryFailures.length > 0 ? 'partial_failure' : 'synced',
      secondaryFailures,
      ...(secondaryFailures.length > 0
        ? {
            warning: `Form EC8A report saved (${linkedReport.id}), but ${secondaryFailures.length} secondary database operation(s) failed: ${secondaryFailures
              .map((f) => `${f.table} (${f.status}${f.code ? `/${f.code}` : ''})`)
              .join(', ')}.`,
          }
        : {}),
      document: ec8aDoc,
      report: linkedReport,
      upload: saved,
    });
  });

  // 10b. Idempotent Secondary Sync Retry (never creates duplicate reports or EC8A rows)
  app.post('/api/agents/reports/:reportId/retry-sync', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const reportId = String(req.params.reportId || '').trim();
    const effectiveToken = agent.token || agent.uniqueToken || agent.id;

    const report = electionStore.state.electionReports.find((r) => r.id === reportId);
    if (!report) {
      return res.status(404).json({ primarySaved: false, error: 'Submitted election report not found.' });
    }
    const repAgentId = (report as unknown as { agentId?: string }).agentId;
    if (report.linkId !== effectiveToken && report.linkId !== agent.id && repAgentId !== agent.id) {
      return res.status(403).json({ primarySaved: false, error: 'Access denied for this election report.' });
    }

    const knownAgentIds = new Set(electionStore.state.agents.map((a) => a.id));
    const knownElectionIds = new Set(electionStore.state.elections.map((e) => e.id));

    try {
      await syncPrimaryElectionReportToSupabase(
        { ...(report as unknown as Record<string, unknown>), agentId: agent.id },
        { knownAgentIds, knownElectionIds, masterState: electionStore.state, agentRecord: agent }
      );
    } catch (err) {
      const failure = extractSupabaseFailureDetail(err, 'election_reports', 'UPSERT');
      return res.status(500).json({ primarySaved: false, error: failure.message, failure });
    }

    agent.isUsed = true;
    const agIdx = electionStore.state.agents.findIndex((a) => a.id === agent.id);
    if (agIdx >= 0) {
      electionStore.state.agents[agIdx].isUsed = true;
    }

    const secondaryFailures: SupabaseFailureDetail[] = [];
    const scores = electionStore.state.candidateVoteScores.filter((s) => s.reportId === report.id);
    const linkedDocs = electionStore.state.ec8aDocuments.filter((d) => d.reportId === report.id);
    const latestAgent = electionStore.state.agents.find((a) => a.id === agent.id) || agent;
    latestAgent.isUsed = true;

    if (isSupabaseDbReady()) {
      if (scores.length > 0) {
        try {
          await syncCandidateVoteScoresToSupabase(scores, electionStore.state);
        } catch (err) {
          secondaryFailures.push(extractSupabaseFailureDetail(err, 'candidate_vote_scores', 'UPSERT'));
        }
      }

      try {
        await updateAgentSubmissionStatusInSupabase(latestAgent, knownElectionIds);
      } catch (err) {
        secondaryFailures.push(extractSupabaseFailureDetail(err, 'polling_unit_agents', 'UPDATE'));
      }

      for (const doc of linkedDocs) {
        try {
          await syncEc8aDocumentToSupabase(doc, {
            masterState: electionStore.state,
            agentRecord: latestAgent,
            knownElectionIds,
          });
        } catch (err) {
          secondaryFailures.push(extractSupabaseFailureDetail(err, 'ec8a_documents', 'UPSERT'));
        }
      }
    }

    return res.status(200).json({
      primarySaved: true,
      secondarySyncStatus: secondaryFailures.length > 0 ? 'partial_failure' : 'synced',
      secondaryFailures,
      ...(secondaryFailures.length > 0
        ? {
            warning: `Primary report confirmed saved (${report.id}), but ${secondaryFailures.length} secondary sync operation(s) still failed: ${secondaryFailures
              .map((f) => `${f.table} (${f.status}${f.code ? `/${f.code}` : ''})`)
              .join(', ')}.`,
          }
        : {}),
      report,
      agent: electionStore.sanitizeAgentForClient(latestAgent),
      ...(linkedDocs[0] ? { document: linkedDocs[0] } : {}),
    });
  });

  // 11. Agent Field Incident Logging
  app.post('/api/agents/incidents', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const parsed = agentIncidentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const effectiveToken = agent.token || agent.uniqueToken || agent.id;
    const nowIso = new Date().toISOString();
    const incident: AgentIncidentReport = {
      id: `inc_${Date.now().toString(36)}`,
      agentId: agent.id,
      linkId: effectiveToken,
      agentName: agent.fullName || agent.agentName,
      pollingUnitName: agent.pollingUnitName,
      pollingUnitCode: agent.pollingUnitCode || '01/05/00/000',
      ward: agent.ward || agent.wardName || 'Constituency Ward',
      localGovernment: agent.localGovernment || 'Yabo',
      category: parsed.data.category,
      severity: parsed.data.severity,
      description: parsed.data.description,
      submittedAt: new Date().toLocaleString(),
      status: 'OPEN',
    };

    electionStore.state.electionIncidents.unshift(incident);
    electionStore.saveState();

    electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: `${parsed.data.severity} Severity Incident`,
      message: `${agent.pollingUnitName}: ${parsed.data.category} — ${parsed.data.description.slice(0, 100)}`,
      category: 'INCIDENT_ALERT',
    });
    electionStore.logAudit({
      actorEmail: effectiveToken,
      actorRole: 'Agent',
      action: 'Field Incident Logged',
      entityType: 'election_incident',
      entityId: incident.id,
      status: parsed.data.severity === 'Critical' ? 'WARNING' : 'SUCCESS',
      ip,
      details: `${parsed.data.category} (${parsed.data.severity}) at ${agent.pollingUnitName}.`,
    });

    try {
      await syncElectionIncidentToSupabase({ ...incident, createdAt: nowIso });
      await electionStore.flushSupabaseSyncs();
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to save incident report to PostgreSQL.',
      });
    }

    await storageBackend.flushPendingWrites();
    return res.status(201).json(incident);
  });

  app.post('/api/agents/notifications/:id/read', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const effectiveToken = agent.token || agent.uniqueToken;
    const note = electionStore.state.notifications.find(
      (n) => n.id === req.params.id && (n.recipientId === agent.id || n.recipientId === effectiveToken)
    );
    if (!note) return res.status(404).json({ error: 'Notification not found.' });
    note.isRead = true;
    note.updatedAt = new Date().toISOString();
    electionStore.saveState();
    await syncNotificationToSupabase(note).catch(() => undefined);
    await storageBackend.flushPendingWrites();
    return res.json(note);
  });

  // ==================== ADMIN ELECTION MANAGEMENT & VERIFICATION ROUTES ====================

  app.get(
    '/api/admin/election/overview',
    requireAdminAuth(),
    async (_req, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      if (storageBackend.isRemoteEnabled()) {
        await storageBackend.refreshStateNow('election-store.json').catch(() => false);
      }
      const analytics = electionStore.computeAnalyticsSummary();
      return res.json({
        agents: electionStore.state.agents.map((a) => electionStore.sanitizeAgentForAdmin(a)),
        electionReports: electionStore.state.electionReports,
        incidents: electionStore.state.electionIncidents,
        idCards: electionStore.state.agentIdCards,
        ec8aDocuments: electionStore.state.ec8aDocuments,
        candidateVoteScores: electionStore.state.candidateVoteScores,
        notifications: electionStore.state.notifications.filter((n) => n.recipientRole === 'ADMIN').slice(0, 60),
        verificationRecords: electionStore.state.verificationRecords.slice(0, 100),
        auditLogs: electionStore.state.auditLogs.slice(0, 150),
        master: {
          elections: electionStore.state.elections,
          politicalParties: electionStore.state.politicalParties,
          candidates: electionStore.state.candidates,
          lgas: electionStore.state.lgas,
          wards: electionStore.state.wards,
          pollingUnits: electionStore.state.pollingUnits,
          agentAssignments: electionStore.state.agentAssignments,
        },
        analytics,
      });
    }
  );

  // Admin creates & assigns a new Polling Unit Agent
  app.post(
    '/api/admin/agents',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const ip = authEngine.getClientIp(req);
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const parsed = adminCreateAgentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      const d = parsed.data;
      const token = generateUniqueAgentToken(d.ward, electionStore.state.agents);
      const plainPassword = (d.password || '').trim() || generateStrongAgentPassword();
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(plainPassword, salt);
      const encryptedPassword = encryptAdminSecret(plainPassword);
      const id = `ag-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
      const nowIso = new Date().toISOString();
      const puCode = (d.pollingUnitCode || '').trim() || generateUniquePollingUnitCode(d.localGovernment, electionStore.state.agents);

      const created: StoredAgentRecord = {
        id,
        uniqueToken: token,
        token,
        password: '',
        passwordHash,
        passwordSalt: salt,
        encryptedPassword,
        passwordUpdatedAt: nowIso,
        localGovernment: d.localGovernment,
        ward: d.ward,
        wardName: d.ward,
        pollingUnitName: d.pollingUnitName,
        pollingUnitCode: puCode,
        agentName: d.agentName,
        fullName: d.agentName,
        phone: (d.phone || '').trim(),
        email: (d.email || '').trim() || undefined,
        partyName: d.partyName.toUpperCase(),
        designation: d.designation,
        status: d.status || 'ACTIVE',
        isUsed: false,
        idCardStatus: 'NOT_ENROLLED',
        electionId: 'elec-2026-yabo-shagari',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const assignment: AgentAssignmentRecord = {
        id: `assign-${id}`,
        agentId: id,
        electionId: 'elec-2026-yabo-shagari',
        lgaId: d.localGovernment.toLowerCase().includes('shagari') ? 'lga-shagari' : 'lga-yabo',
        wardId: electionStore.state.wards.find((w) => w.name.toLowerCase() === d.ward.toLowerCase())?.id || 'ward-yabo-1',
        pollingUnitId: `pu-${id}`,
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await provisionAgentSupabaseSession(created, plainPassword);
      electionStore.state.agents.unshift(created);
      electionStore.state.agentAssignments.unshift(assignment);
      electionStore.saveState();

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Admin Assigned Polling Unit Agent',
        entityType: 'agent',
        entityId: id,
        status: 'SUCCESS',
        ip,
        details: `Created token ${token} (${created.status}) for ${d.agentName} at ${d.pollingUnitName}.`,
      });

      try {
        await syncAgentToSupabase(created, assignment);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save new agent to PostgreSQL.',
        });
      }
      await storageBackend.flushPendingWrites();

      const safeAdminAgent = electionStore.sanitizeAgentForAdmin(created);
      return res.status(201).json({
        agent: {
          ...safeAdminAgent,
          password: plainPassword,
        },
        loginPath: `/?agent_token=${encodeURIComponent(token)}`,
      });
    }
  );

  // Admin resets or sets an agent's password cleanly (hashes with scrypt + updates encrypted admin vault)
  app.post(
    '/api/admin/agents/:id/reset-password',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });

      const parsed = adminResetAgentPasswordSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      const plainPassword = (parsed.data.password || '').trim() || generateStrongAgentPassword();
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(plainPassword, salt);
      const encryptedPassword = encryptAdminSecret(plainPassword);
      const nowIso = new Date().toISOString();

      electionStore.state.agents[idx] = {
        ...electionStore.state.agents[idx],
        password: '',
        passwordHash,
        passwordSalt: salt,
        encryptedPassword,
        passwordUpdatedAt: nowIso,
        updatedAt: nowIso,
      };
      await provisionAgentSupabaseSession(electionStore.state.agents[idx], plainPassword);
      electionStore.saveState();

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Admin Reset Agent Password',
        entityType: 'agent',
        entityId: electionStore.state.agents[idx].id,
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Updated login password for agent ${electionStore.state.agents[idx].token}.`,
      });

      try {
        await syncAgentToSupabase(electionStore.state.agents[idx]);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save updated agent password to PostgreSQL.',
        });
      }
      await storageBackend.flushPendingWrites();

      return res.json({
        agent: {
          ...electionStore.sanitizeAgentForAdmin(electionStore.state.agents[idx]),
          password: plainPassword,
        },
        password: plainPassword,
      });
    }
  );

  // Admin rehydrates server election database from durable IndexedDB/Firestore mirror after serverless cold start
  app.post(
    '/api/admin/election/rehydrate',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = adminRehydrateElectionSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      await ensureElectionFreshFromSupabase().catch(() => undefined);
      if (storageBackend.isRemoteEnabled()) {
        await storageBackend.refreshStateNow('election-store.json').catch(() => false);
      }

      const d = parsed.data;
      let restoredAgents = 0;
      let restoredReports = 0;
      let restoredIncidents = 0;
      let restoredCards = 0;
      let restoredEc8a = 0;

      for (const raw of d.agents) {
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        const tok = typeof raw.uniqueToken === 'string' ? raw.uniqueToken.trim() : typeof raw.token === 'string' ? raw.token.trim() : '';
        const name = typeof raw.agentName === 'string' ? raw.agentName.trim() : typeof raw.fullName === 'string' ? raw.fullName.trim() : '';
        if (!id || !tok || !name) continue;

        const existingIdx = electionStore.state.agents.findIndex((a) => a.id === id || a.token === tok || a.uniqueToken === tok);
        const rawPwd = normalizeCredentialInput(typeof raw.password === 'string' ? raw.password : '');
        if (existingIdx === -1) {
          const salt = rawPwd.length >= 4 ? crypto.randomBytes(16).toString('hex') : undefined;
          const passwordHash = rawPwd.length >= 4 && salt ? hashPassword(rawPwd, salt) : undefined;
          const encryptedPassword = rawPwd.length >= 4 ? encryptAdminSecret(rawPwd) : undefined;
          const nowIso = new Date().toISOString();
          const newAgent: StoredAgentRecord = {
            id,
            agentName: name,
            fullName: (typeof raw.fullName === 'string' && raw.fullName.trim()) || name,
            localGovernment: typeof raw.localGovernment === 'string' ? raw.localGovernment.trim() : 'Yabo',
            ward: typeof raw.ward === 'string' ? raw.ward.trim() : 'Yabo Central',
            wardName: typeof raw.wardName === 'string' ? raw.wardName.trim() : (typeof raw.ward === 'string' ? raw.ward.trim() : 'Yabo Central'),
            pollingUnitName: typeof raw.pollingUnitName === 'string' ? raw.pollingUnitName.trim() : 'Polling Unit',
            pollingUnitCode: typeof raw.pollingUnitCode === 'string' ? raw.pollingUnitCode.trim() : '',
            phone: typeof raw.phone === 'string' ? raw.phone.trim() : '',
            email: typeof raw.email === 'string' && raw.email.trim() ? raw.email.trim() : undefined,
            uniqueToken: tok,
            token: typeof raw.token === 'string' && raw.token.trim() ? raw.token.trim() : tok,
            password: '',
            passwordHash,
            passwordSalt: salt,
            encryptedPassword,
            passwordUpdatedAt: encryptedPassword
              ? (typeof raw.passwordUpdatedAt === 'string' && raw.passwordUpdatedAt) || nowIso
              : undefined,
            partyName: typeof raw.partyName === 'string' && raw.partyName.trim() ? raw.partyName.trim() : 'APC',
            designation: typeof raw.designation === 'string' && raw.designation.trim() ? raw.designation.trim() : 'Polling Unit Agent',
            status: typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : 'ACTIVE',
            isUsed: Boolean(raw.isUsed),
            idCardStatus: (typeof raw.idCardStatus === 'string' ? raw.idCardStatus : 'NOT_ENROLLED') as IdCardEnrollmentStatus,
            idCardNumber: typeof raw.idCardNumber === 'string' ? raw.idCardNumber : undefined,
            passportPhotoUrl: typeof raw.passportPhotoUrl === 'string' ? raw.passportPhotoUrl : undefined,
            electionId: 'elec-2026-yabo-shagari',
            createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
            updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso,
          };
          electionStore.state.agents.push(newAgent);
          restoredAgents++;
        } else {
          // Synchronize credentials cleanly even when bundled seed or prior deploy already had an older passwordHash
          const existing = electionStore.state.agents[existingIdx];
          let modified = false;
          if (rawPwd.length >= 4) {
            const currentPlain = existing.encryptedPassword ? decryptAdminSecret(existing.encryptedPassword) : '';
            const alreadyMatchesHash = Boolean(
              existing.passwordHash &&
                existing.passwordSalt &&
                verifyPasswordHash(rawPwd, existing.passwordSalt, existing.passwordHash)
            );
            const incomingPwdTime = Date.parse(String(raw.passwordUpdatedAt || raw.updatedAt || '')) || 0;
            const existingPwdTime = Date.parse(String(existing.passwordUpdatedAt || '')) || 0;

            if (!alreadyMatchesHash && (!existing.encryptedPassword || incomingPwdTime >= existingPwdTime)) {
              const salt = crypto.randomBytes(16).toString('hex');
              existing.passwordSalt = salt;
              existing.passwordHash = hashPassword(rawPwd, salt);
              existing.encryptedPassword = encryptAdminSecret(rawPwd);
              existing.passwordUpdatedAt =
                (typeof raw.passwordUpdatedAt === 'string' && raw.passwordUpdatedAt) || new Date().toISOString();
              existing.updatedAt = new Date().toISOString();
              modified = true;
            } else if (alreadyMatchesHash && currentPlain !== rawPwd) {
              existing.encryptedPassword = encryptAdminSecret(rawPwd);
              if (!existing.passwordUpdatedAt && typeof raw.passwordUpdatedAt === 'string' && raw.passwordUpdatedAt) {
                existing.passwordUpdatedAt = raw.passwordUpdatedAt;
              }
              modified = true;
            }
          }

          const incomingUpdated = Date.parse(String(raw.updatedAt || '')) || 0;
          const existingUpdated = Date.parse(String(existing.updatedAt || '')) || 0;
          if (incomingUpdated > existingUpdated) {
            if (typeof raw.status === 'string' && raw.status.trim() && existing.status !== 'VERIFIED') {
              existing.status = raw.status.trim();
            }
            if (typeof raw.idCardNumber === 'string' && raw.idCardNumber.trim() && !existing.idCardNumber) {
              existing.idCardNumber = raw.idCardNumber.trim();
            }
            if (typeof raw.passportPhotoUrl === 'string' && raw.passportPhotoUrl.trim() && !existing.passportPhotoUrl) {
              existing.passportPhotoUrl = raw.passportPhotoUrl.trim();
            }
            existing.updatedAt = String(raw.updatedAt);
            modified = true;
          }

          if (modified) {
            restoredAgents++;
          }
        }
      }

      for (const raw of d.electionReports) {
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        if (!id || electionStore.state.electionReports.some((r) => r.id === id)) continue;
        electionStore.state.electionReports.push(raw as unknown as ElectionReport);
        restoredReports++;
      }

      for (const raw of d.incidents) {
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        if (!id || electionStore.state.electionIncidents.some((i) => i.id === id)) continue;
        electionStore.state.electionIncidents.push(raw as unknown as AgentIncidentReport);
        restoredIncidents++;
      }

      for (const raw of d.idCards) {
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        if (!id || electionStore.state.agentIdCards.some((c) => c.id === id)) continue;
        electionStore.state.agentIdCards.push(raw as unknown as AgentIdCardRecord);
        restoredCards++;
      }

      for (const raw of d.ec8aDocuments) {
        const id = typeof raw.id === 'string' ? raw.id.trim() : '';
        if (!id || electionStore.state.ec8aDocuments.some((doc) => doc.id === id)) continue;
        electionStore.state.ec8aDocuments.push(raw as unknown as Ec8aDocumentRecord);
        restoredEc8a++;
      }

      if (restoredAgents + restoredReports + restoredIncidents + restoredCards + restoredEc8a > 0) {
        electionStore.saveState();
        electionStore.logAudit({
          actorEmail: req.adminSession!.email,
          actorRole: req.adminSession!.role,
          action: 'Rehydrated Election Registry from Persistent Storage',
          entityType: 'system',
          entityId: 'rehydrate',
          status: 'SUCCESS',
          ip: authEngine.getClientIp(req),
          details: `Merged ${restoredAgents} agents, ${restoredReports} reports, ${restoredIncidents} incidents, ${restoredCards} cards, ${restoredEc8a} EC8A docs.`,
        });
        await pushFullElectionStateToSupabase(electionStore.state, { onlyInsertMissing: true }).catch((err) => {
          console.warn('Supabase election rehydrate sync warning:', err instanceof Error ? err.message : err);
        });
        await electionStore.flushSupabaseSyncs();
        await storageBackend.flushPendingWrites();
      }

      const analytics = electionStore.computeAnalyticsSummary();
      return res.json({
        success: true,
        restored: {
          agents: restoredAgents,
          reports: restoredReports,
          incidents: restoredIncidents,
          idCards: restoredCards,
          ec8aDocuments: restoredEc8a,
        },
        agents: electionStore.state.agents.map((a) => electionStore.sanitizeAgentForAdmin(a)),
        electionReports: electionStore.state.electionReports,
        incidents: electionStore.state.electionIncidents,
        idCards: electionStore.state.agentIdCards,
        ec8aDocuments: electionStore.state.ec8aDocuments,
        analytics,
      });
    }
  );

  // Admin updates agent assignments or status
  app.put(
    '/api/admin/agents/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });
      const existing = electionStore.state.agents[idx];
      const allowedUpdates: Partial<StoredAgentRecord> = {};
      if (typeof req.body.agentName === 'string' && req.body.agentName.trim()) {
        allowedUpdates.agentName = req.body.agentName.trim().slice(0, 120);
        allowedUpdates.fullName = allowedUpdates.agentName;
      }
      if (typeof req.body.phone === 'string') allowedUpdates.phone = req.body.phone.trim().slice(0, 32);
      if (typeof req.body.email === 'string') allowedUpdates.email = req.body.email.trim().slice(0, 120) || undefined;
      if (typeof req.body.partyName === 'string' && req.body.partyName.trim()) allowedUpdates.partyName = req.body.partyName.trim().toUpperCase().slice(0, 40);
      if (typeof req.body.localGovernment === 'string') allowedUpdates.localGovernment = req.body.localGovernment.trim().slice(0, 120);
      if (typeof req.body.ward === 'string') {
        allowedUpdates.ward = req.body.ward.trim().slice(0, 120);
        allowedUpdates.wardName = allowedUpdates.ward;
      }
      if (typeof req.body.pollingUnitName === 'string') allowedUpdates.pollingUnitName = req.body.pollingUnitName.trim().slice(0, 160);
      if (typeof req.body.pollingUnitCode === 'string') allowedUpdates.pollingUnitCode = req.body.pollingUnitCode.trim().slice(0, 40);
      if (typeof req.body.designation === 'string') allowedUpdates.designation = req.body.designation.trim().slice(0, 80);
      if (typeof req.body.status === 'string') allowedUpdates.status = req.body.status.trim().slice(0, 24);

      electionStore.state.agents[idx] = {
        ...existing,
        ...allowedUpdates,
        updatedAt: new Date().toISOString(),
      };
      electionStore.saveState();

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Updated Agent Assignment',
        entityType: 'agent',
        entityId: existing.id,
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Updated agent ${electionStore.state.agents[idx].agentName} (${electionStore.state.agents[idx].status}).`,
      });

      try {
        await syncAgentToSupabase(electionStore.state.agents[idx]);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save agent update to PostgreSQL.',
        });
      }
      await storageBackend.flushPendingWrites();

      return res.json(electionStore.sanitizeAgentForAdmin(electionStore.state.agents[idx]));
    }
  );

  app.delete(
    '/api/admin/agents/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const before = electionStore.state.agents.length;
      electionStore.state.agents = electionStore.state.agents.filter((a) => a.id !== req.params.id);
      if (electionStore.state.agents.length === before) {
        return res.status(404).json({ error: 'Agent not found.' });
      }
      electionStore.state.agentAssignments = electionStore.state.agentAssignments.filter((asg) => asg.agentId !== req.params.id);
      electionStore.saveState();

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Deleted Agent Record',
        entityType: 'agent',
        entityId: req.params.id,
        status: 'WARNING',
        ip: authEngine.getClientIp(req),
        details: `Removed agent ${req.params.id} from constituency register.`,
      });

      try {
        await deleteAgentFromSupabase(req.params.id);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to delete agent from PostgreSQL.',
        });
      }
      await storageBackend.flushPendingWrites();
      return res.json({ success: true });
    }
  );

  // Admin ID Card Approve / Reject / Revoke / Bulk Issue
  app.post(
    '/api/admin/id-cards/:agentId/approve',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.agentId);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });
      const agent = electionStore.state.agents[idx];
      const nowDisplay = new Date().toLocaleString();
      const nowIso = new Date().toISOString();
      const cardNumber =
        agent.idCardNumber ||
        `DAN-${(agent.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${agent.id.slice(-4).toUpperCase()}`;
      const note =
        (typeof req.body?.notes === 'string' && req.body.notes.trim()) ||
        'Credentials and passport photograph verified. Official ID Card issued.';

      const historyEvent: IdCardAuditEvent = {
        action: 'APPROVED_AND_ISSUED',
        timestamp: nowDisplay,
        actor: req.adminSession!.email,
        note,
      };

      const updated: StoredAgentRecord = {
        ...agent,
        status: 'VERIFIED',
        idCardStatus: 'APPROVED',
        idCardNumber: cardNumber,
        idCardReviewedAt: nowDisplay,
        idCardReviewedBy: req.adminSession!.email,
        idCardAdminNotes: note,
        idCardHistory: [...(agent.idCardHistory || []), historyEvent],
        updatedAt: nowIso,
      };
      electionStore.state.agents[idx] = updated;

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
      const cardRecord: AgentIdCardRecord = cIdx >= 0
        ? {
            ...electionStore.state.agentIdCards[cIdx],
            cardNumber,
            verificationStatus: 'APPROVED',
            issueDate: nowDisplay,
            adminNotes: note,
            history: updated.idCardHistory || [historyEvent],
            updatedAt: nowIso,
          }
        : {
            id: `card-${agent.id}`,
            agentId: agent.id,
            cardNumber,
            fullName: updated.fullName || updated.agentName,
            gender: updated.gender || 'Male',
            phone: updated.phone,
            partyName: updated.partyName || 'APC',
            designation: updated.designation || 'Polling Unit Agent',
            localGovernment: updated.localGovernment,
            ward: updated.ward || updated.wardName || '',
            pollingUnitName: updated.pollingUnitName,
            pollingUnitCode: updated.pollingUnitCode || '',
            passportPhotoUrl: updated.passportPhotoUrl || '',
            verificationStatus: 'APPROVED',
            issueDate: nowDisplay,
            expiryDate: '31 Dec 2027',
            qrVerificationToken: updated.token || updated.uniqueToken,
            adminNotes: note,
            history: updated.idCardHistory || [historyEvent],
            createdAt: nowIso,
            updatedAt: nowIso,
          };
      if (cIdx >= 0) {
        electionStore.state.agentIdCards[cIdx] = cardRecord;
      } else {
        electionStore.state.agentIdCards.unshift(cardRecord);
      }

      electionStore.saveState();
      electionStore.recordVerification({
        targetType: 'ID_CARD',
        targetId: cardNumber,
        agentId: agent.id,
        decision: 'APPROVED',
        reviewerEmail: req.adminSession!.email,
        notes: note,
      });
      electionStore.pushNotification({
        recipientId: agent.id,
        recipientRole: 'AGENT',
        title: 'Digital ID Card Approved',
        message: `Your official Agent ID Card (${cardNumber}) has been approved and issued.`,
        category: 'ID_CARD_APPROVED',
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Approved Agent Digital ID Card',
        entityType: 'agent_id_card',
        entityId: cardNumber,
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Approved ID card ${cardNumber} for ${updated.fullName || updated.agentName}.`,
      });

      try {
        await syncAgentToSupabase(updated);
        await syncAgentIdCardToSupabase(cardRecord);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save ID card approval to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json(electionStore.sanitizeAgentForAdmin(updated));
    }
  );

  app.post(
    '/api/admin/id-cards/:agentId/reject',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.agentId);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });
      const agent = electionStore.state.agents[idx];
      const nowDisplay = new Date().toLocaleString();
      const nowIso = new Date().toISOString();
      const note =
        (typeof req.body?.notes === 'string' && req.body.notes.trim()) ||
        'Enrollment rejected: please ensure your full name, phone number, and clear passport photograph meet verification standards.';

      const historyEvent: IdCardAuditEvent = {
        action: 'REJECTED',
        timestamp: nowDisplay,
        actor: req.adminSession!.email,
        note,
      };

      const updated: StoredAgentRecord = {
        ...agent,
        idCardStatus: 'REJECTED',
        idCardReviewedAt: nowDisplay,
        idCardReviewedBy: req.adminSession!.email,
        idCardAdminNotes: note,
        idCardHistory: [...(agent.idCardHistory || []), historyEvent],
        updatedAt: nowIso,
      };
      electionStore.state.agents[idx] = updated;

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
      let updatedCard: AgentIdCardRecord | undefined;
      if (cIdx >= 0) {
        updatedCard = {
          ...electionStore.state.agentIdCards[cIdx],
          verificationStatus: 'REJECTED',
          adminNotes: note,
          history: updated.idCardHistory || [historyEvent],
          updatedAt: nowIso,
        };
        electionStore.state.agentIdCards[cIdx] = updatedCard;
      }

      electionStore.saveState();
      electionStore.recordVerification({
        targetType: 'ID_CARD',
        targetId: agent.idCardNumber || agent.id,
        agentId: agent.id,
        decision: 'REJECTED',
        reviewerEmail: req.adminSession!.email,
        notes: note,
      });
      electionStore.pushNotification({
        recipientId: agent.id,
        recipientRole: 'AGENT',
        title: 'ID Card Enrollment Requires Correction',
        message: note,
        category: 'ID_CARD_REJECTED',
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Rejected Agent ID Card Enrollment',
        entityType: 'agent_id_card',
        entityId: agent.id,
        status: 'WARNING',
        ip: authEngine.getClientIp(req),
        details: `Rejected enrollment for ${agent.fullName || agent.agentName}: ${note}`,
      });

      try {
        await syncAgentToSupabase(updated);
        if (updatedCard) await syncAgentIdCardToSupabase(updatedCard);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save ID card rejection to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json(electionStore.sanitizeAgentForAdmin(updated));
    }
  );

  app.post(
    '/api/admin/id-cards/:agentId/revoke',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.agentId);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });
      const agent = electionStore.state.agents[idx];
      const currentlyRevoked = agent.status === 'REVOKED' || agent.status === 'SUSPENDED';
      const nextStatus = currentlyRevoked ? 'VERIFIED' : 'REVOKED';
      const nowDisplay = new Date().toLocaleString();
      const nowIso = new Date().toISOString();
      const note = currentlyRevoked
        ? 'Agent ID card reactivated by Central Administrator.'
        : 'Agent ID card suspended/revoked by Central Administrator.';

      const updated: StoredAgentRecord = {
        ...agent,
        status: nextStatus,
        idCardAdminNotes: note,
        idCardHistory: [
          ...(agent.idCardHistory || []),
          {
            action: currentlyRevoked ? 'REACTIVATED' : 'REVOKED',
            timestamp: nowDisplay,
            actor: req.adminSession!.email,
            note,
          },
        ],
        updatedAt: nowIso,
      };
      electionStore.state.agents[idx] = updated;

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
      let updatedCard: AgentIdCardRecord | undefined;
      if (cIdx >= 0) {
        updatedCard = {
          ...electionStore.state.agentIdCards[cIdx],
          verificationStatus: currentlyRevoked ? 'APPROVED' : 'REVOKED',
          adminNotes: note,
          updatedAt: nowIso,
        };
        electionStore.state.agentIdCards[cIdx] = updatedCard;
      }

      electionStore.saveState();
      electionStore.recordVerification({
        targetType: 'ID_CARD',
        targetId: agent.idCardNumber || agent.id,
        agentId: agent.id,
        decision: nextStatus,
        reviewerEmail: req.adminSession!.email,
        notes: note,
      });
      electionStore.pushNotification({
        recipientId: agent.id,
        recipientRole: 'AGENT',
        title: currentlyRevoked ? 'ID Card Reactivated' : 'ID Card Revoked',
        message: note,
        category: currentlyRevoked ? 'ID_CARD_REACTIVATED' : 'ID_CARD_REVOKED',
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: currentlyRevoked ? 'Reactivated Agent ID Card' : 'Revoked Agent ID Card',
        entityType: 'agent_id_card',
        entityId: agent.id,
        status: 'WARNING',
        ip: authEngine.getClientIp(req),
        details: note,
      });

      try {
        await syncAgentToSupabase(updated);
        if (updatedCard) await syncAgentIdCardToSupabase(updatedCard);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save revocation status to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json(electionStore.sanitizeAgentForAdmin(updated));
    }
  );

  app.post(
    '/api/admin/id-cards/bulk-issue',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const nowDisplay = new Date().toLocaleString();
      const nowIso = new Date().toISOString();
      let issuedCount = 0;
      const updatedAgents: StoredAgentRecord[] = [];
      const updatedCards: AgentIdCardRecord[] = [];

      electionStore.state.agents = electionStore.state.agents.map((ag) => {
        if (ag.idCardStatus === 'PENDING_APPROVAL' && ag.passportPhotoUrl) {
          issuedCount += 1;
          const cardNumber =
            ag.idCardNumber ||
            `DAN-${(ag.localGovernment || 'YAB').substring(0, 3).toUpperCase()}-${ag.id.slice(-4).toUpperCase()}`;
          const nextAg: StoredAgentRecord = {
            ...ag,
            status: 'VERIFIED',
            idCardStatus: 'APPROVED' as IdCardEnrollmentStatus,
            idCardNumber: cardNumber,
            idCardReviewedAt: nowDisplay,
            idCardReviewedBy: req.adminSession!.email,
            idCardAdminNotes: 'Bulk verified and issued by Chief Administrator.',
            idCardHistory: [
              ...(ag.idCardHistory || []),
              {
                action: 'BULK_APPROVED_AND_ISSUED',
                timestamp: nowDisplay,
                actor: req.adminSession!.email,
                note: 'Bulk ID card issuance run.',
              },
            ],
            updatedAt: nowIso,
          };
          updatedAgents.push(nextAg);
          const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === ag.id);
          if (cIdx >= 0) {
            const card: AgentIdCardRecord = {
              ...electionStore.state.agentIdCards[cIdx],
              cardNumber,
              verificationStatus: 'APPROVED',
              issueDate: nowDisplay,
              adminNotes: 'Bulk verified and issued by Chief Administrator.',
              history: nextAg.idCardHistory || [],
              updatedAt: nowIso,
            };
            electionStore.state.agentIdCards[cIdx] = card;
            updatedCards.push(card);
          }
          return nextAg;
        }
        return ag;
      });
      electionStore.saveState();
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Bulk ID Card Issuance Completed',
        entityType: 'agent_id_card',
        entityId: 'bulk',
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Approved and issued ${issuedCount} pending agent ID cards.`,
      });

      try {
        for (const ag of updatedAgents) await syncAgentToSupabase(ag);
        for (const card of updatedCards) await syncAgentIdCardToSupabase(card);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save bulk ID card issuance to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json({
        issuedCount,
        agents: electionStore.state.agents.map((a) => electionStore.sanitizeAgentForAdmin(a)),
      });
    }
  );

  // Admin Election Report Verify & Two-way Reply
  app.put(
    '/api/admin/reports/:id/verify',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = adminReviewDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.electionReports.findIndex((r) => r.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Election report not found.' });

      const status = (parsed.data.status || 'VERIFIED') as 'PENDING' | 'VERIFIED' | 'REJECTED';
      const reply =
        parsed.data.response ||
        parsed.data.notes ||
        (status === 'VERIFIED'
          ? 'Result verified and cleared by Central Collation Desk.'
          : 'Reviewed by Central Collation Desk.');
      const nowDisplay = new Date().toLocaleString();

      const updated: ElectionReport = {
        ...electionStore.state.electionReports[idx],
        verificationStatus: status,
        adminResponse: reply,
        auditNotes: reply,
        adminRespondedAt: nowDisplay,
        adminRespondedBy: req.adminSession!.email,
      };
      electionStore.state.electionReports[idx] = updated;
      electionStore.saveState();

      const matchedAgent = electionStore.state.agents.find(
        (a) => a.token === updated.linkId || a.uniqueToken === updated.linkId || a.id === updated.linkId
      );
      if (matchedAgent) {
        electionStore.recordVerification({
          targetType: 'ELECTION_REPORT',
          targetId: updated.id,
          agentId: matchedAgent.id,
          decision: status,
          reviewerEmail: req.adminSession!.email,
          notes: reply,
        });
        electionStore.pushNotification({
          recipientId: matchedAgent.id,
          recipientRole: 'AGENT',
          title: `Election Report ${status}`,
          message: reply,
          category: 'REPORT_VERIFICATION',
        });
      }

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: `Election Report Marked ${status}`,
        entityType: 'election_report',
        entityId: updated.id,
        status: status === 'REJECTED' ? 'WARNING' : 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `PU ${updated.pollingUnitName}: ${reply}`,
      });

      try {
        await syncElectionReportToSupabase({
          ...(updated as unknown as Record<string, unknown>),
          ...(matchedAgent ? { agentId: matchedAgent.id } : {}),
        });
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save report verification status to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json(updated);
    }
  );

  // Admin Form EC8A Evidence Review
  app.put(
    '/api/admin/ec8a/:reportId/review',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = adminReviewDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.electionReports.findIndex((r) => r.id === req.params.reportId);
      if (idx === -1) return res.status(404).json({ error: 'Report with EC8A evidence not found.' });

      const decision = parsed.data.status === 'REJECTED' ? 'REJECTED' : 'APPROVED';
      const note =
        parsed.data.notes ||
        (decision === 'APPROVED'
          ? 'Form EC8A photograph verified against entered tallies.'
          : 'Form EC8A rejected due to discrepancy or blurriness. Please recapture.');
      const nowIso = new Date().toISOString();

      const updated: ElectionReport = {
        ...electionStore.state.electionReports[idx],
        evidenceVerifiedStatus: decision,
        verificationStatus: decision === 'APPROVED' ? 'VERIFIED' : electionStore.state.electionReports[idx].verificationStatus,
        auditNotes: note,
        adminResponse: note,
        adminRespondedAt: new Date().toLocaleString(),
        adminRespondedBy: req.adminSession!.email,
      };
      electionStore.state.electionReports[idx] = updated;

      const updatedDocs: Ec8aDocumentRecord[] = [];
      electionStore.state.ec8aDocuments = electionStore.state.ec8aDocuments.map((doc) => {
        if (doc.reportId === updated.id) {
          const nextDoc: Ec8aDocumentRecord = {
            ...doc,
            verificationStatus: decision,
            reviewNotes: note,
            reviewedBy: req.adminSession!.email,
            reviewedAt: nowIso,
            updatedAt: nowIso,
          };
          updatedDocs.push(nextDoc);
          return nextDoc;
        }
        return doc;
      });
      electionStore.saveState();

      const matchedAgent = electionStore.state.agents.find(
        (a) => a.token === updated.linkId || a.uniqueToken === updated.linkId || a.id === updated.linkId
      );
      if (matchedAgent) {
        electionStore.recordVerification({
          targetType: 'EC8A_DOCUMENT',
          targetId: updated.id,
          agentId: matchedAgent.id,
          decision,
          reviewerEmail: req.adminSession!.email,
          notes: note,
        });
        electionStore.pushNotification({
          recipientId: matchedAgent.id,
          recipientRole: 'AGENT',
          title: `Form EC8A Evidence ${decision}`,
          message: note,
          category: 'EC8A_REVIEW',
        });
      }

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: `Form EC8A Evidence ${decision}`,
        entityType: 'ec8a_document',
        entityId: updated.id,
        status: decision === 'REJECTED' ? 'WARNING' : 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `${updated.pollingUnitName}: ${note}`,
      });

      try {
        await syncElectionReportToSupabase({
          ...(updated as unknown as Record<string, unknown>),
          ...(matchedAgent ? { agentId: matchedAgent.id } : {}),
        });
        for (const doc of updatedDocs) {
          await syncEc8aDocumentToSupabase(doc);
        }
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save EC8A review to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json(updated);
    }
  );

  // Admin Responds to Agent Field Incident
  app.put(
    '/api/admin/incidents/:id/respond',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      const parsed = adminReviewDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.electionIncidents.findIndex((i) => i.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Incident not found.' });

      const status = (parsed.data.status || 'RESOLVED') as 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
      const reply =
        parsed.data.response ||
        parsed.data.notes ||
        'Situation Room acknowledged your report and dispatched field coordinators.';

      const updated: AgentIncidentReport = {
        ...electionStore.state.electionIncidents[idx],
        status,
        adminResponse: reply,
        adminRespondedAt: new Date().toLocaleString(),
        adminRespondedBy: req.adminSession!.email,
      };
      electionStore.state.electionIncidents[idx] = updated;
      electionStore.saveState();

      electionStore.pushNotification({
        recipientId: updated.agentId,
        recipientRole: 'AGENT',
        title: `Incident ${status}: ${updated.category}`,
        message: reply,
        category: 'INCIDENT_RESPONSE',
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: `Responded to Field Incident (${status})`,
        entityType: 'election_incident',
        entityId: updated.id,
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `${updated.pollingUnitName}: ${reply}`,
      });

      try {
        await syncElectionIncidentToSupabase(updated);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save incident response to PostgreSQL.',
        });
      }

      await storageBackend.flushPendingWrites();
      return res.json(updated);
    }
  );

  // ==================== AUTOMATED SERVER EXPORTS (CSV, EXCEL, PDF) ====================

  app.get('/api/admin/election/export/csv', requireAdminAuth(), async (req: AuthenticatedRequest, res) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const summary = electionStore.computeAnalyticsSummary();
    const headers = [
      'Report ID', 'Polling Unit Name', 'PU Code', 'Ward', 'LGA',
      'Registered Voters', 'Accredited Voters', 'Valid Votes', 'Rejected Votes',
      'Danmaje Votes', 'Opponent Votes', 'Other Votes', 'Verification Status', 'Submitted At',
    ];
    const rows = summary.deduplicatedReports.map((r) => [
      r.id,
      r.pollingUnitName,
      r.pollingUnitCode,
      r.ward,
      r.localGovernment,
      r.totalRegisteredVoters,
      r.totalAccreditedVoters,
      r.totalValidVotes,
      r.rejectedVotes,
      r.danmajeVotes,
      r.opponentVotes,
      r.otherPartyVotes || 0,
      r.verificationStatus || 'PENDING',
      r.submittedAt,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');

    electionStore.logAudit({
      actorEmail: req.adminSession!.email,
      actorRole: req.adminSession!.role,
      action: 'Exported Election CSV Dataset',
      entityType: 'export',
      entityId: 'csv',
      status: 'SUCCESS',
      ip: authEngine.getClientIp(req),
      details: `Exported ${rows.length} deduplicated polling unit reports.`,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="election_analytics_${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(csv);
  });

  app.get('/api/admin/election/export/excel', requireAdminAuth(), async (req: AuthenticatedRequest, res) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const summary = electionStore.computeAnalyticsSummary();
    const xmlEscape = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const reportRowsXml = summary.deduplicatedReports
      .map(
        (r) => `<Row>
          <Cell><Data ss:Type="String">${xmlEscape(r.pollingUnitName)}</Data></Cell>
          <Cell><Data ss:Type="String">${xmlEscape(r.pollingUnitCode)}</Data></Cell>
          <Cell><Data ss:Type="String">${xmlEscape(r.ward)}</Data></Cell>
          <Cell><Data ss:Type="String">${xmlEscape(r.localGovernment)}</Data></Cell>
          <Cell><Data ss:Type="Number">${r.totalRegisteredVoters || 0}</Data></Cell>
          <Cell><Data ss:Type="Number">${r.totalAccreditedVoters || 0}</Data></Cell>
          <Cell><Data ss:Type="Number">${r.totalValidVotes || 0}</Data></Cell>
          <Cell><Data ss:Type="Number">${r.rejectedVotes || 0}</Data></Cell>
          <Cell><Data ss:Type="Number">${r.danmajeVotes || 0}</Data></Cell>
          <Cell><Data ss:Type="Number">${r.opponentVotes || 0}</Data></Cell>
          <Cell><Data ss:Type="String">${xmlEscape(r.verificationStatus || 'PENDING')}</Data></Cell>
        </Row>`
      )
      .join('\n');

    const workbookXml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Executive Summary">
  <Table>
   <Row><Cell><Data ss:Type="String">CONSTITUENCY ELECTION ANALYTICS SUMMARY</Data></Cell><Cell><Data ss:Type="String">Yabo / Shagari Federal Constituency</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Generated At</Data></Cell><Cell><Data ss:Type="String">${xmlEscape(new Date().toISOString())}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Total Reports Received</Data></Cell><Cell><Data ss:Type="Number">${summary.totalReportsReceived}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Verified Reports</Data></Cell><Cell><Data ss:Type="Number">${summary.verifiedReportsCount}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Reporting Coverage %</Data></Cell><Cell><Data ss:Type="Number">${summary.coveragePercentage}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Voter Turnout %</Data></Cell><Cell><Data ss:Type="String">${summary.voterTurnoutPct}%</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Hon. Umar Yusuf (Danmaje) Votes</Data></Cell><Cell><Data ss:Type="Number">${summary.danmajeVotes}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Main Opponent Votes</Data></Cell><Cell><Data ss:Type="Number">${summary.opponentVotes}</Data></Cell></Row>
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Polling Unit Collation">
  <Table>
   <Row>
    <Cell><Data ss:Type="String">Polling Unit</Data></Cell>
    <Cell><Data ss:Type="String">PU Code</Data></Cell>
    <Cell><Data ss:Type="String">Ward</Data></Cell>
    <Cell><Data ss:Type="String">LGA</Data></Cell>
    <Cell><Data ss:Type="String">Registered</Data></Cell>
    <Cell><Data ss:Type="String">Accredited</Data></Cell>
    <Cell><Data ss:Type="String">Valid Votes</Data></Cell>
    <Cell><Data ss:Type="String">Invalid Votes</Data></Cell>
    <Cell><Data ss:Type="String">Danmaje Votes</Data></Cell>
    <Cell><Data ss:Type="String">Opponent Votes</Data></Cell>
    <Cell><Data ss:Type="String">Verification</Data></Cell>
   </Row>
   ${reportRowsXml}
  </Table>
 </Worksheet>
</Workbook>`;

    electionStore.logAudit({
      actorEmail: req.adminSession!.email,
      actorRole: req.adminSession!.role,
      action: 'Exported Election Excel Workbook',
      entityType: 'export',
      entityId: 'excel',
      status: 'SUCCESS',
      ip: authEngine.getClientIp(req),
      details: 'Generated multi-sheet SpreadsheetML Excel workbook.',
    });

    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="election_analytics_${new Date().toISOString().slice(0, 10)}.xls"`);
    return res.send(workbookXml);
  });

  app.get('/api/admin/election/export/pdf', requireAdminAuth(), async (req: AuthenticatedRequest, res) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const summary = electionStore.computeAnalyticsSummary();
    const pdf = buildElectionAnalyticsPdf({
      generatedAt: new Date().toLocaleString(),
      electionTitle: electionStore.state.elections[0]?.title || 'Yabo / Shagari Federal Constituency Election',
      totalAssignedPUs: summary.totalAssignedPUs,
      totalReportsReceived: summary.totalReportsReceived,
      verifiedReportsCount: summary.verifiedReportsCount,
      pendingReportsCount: summary.pendingReportsCount,
      rejectedReportsCount: summary.rejectedReportsCount,
      reportedIncidentsCount: summary.reportedIncidentsCount,
      coveragePercentage: summary.coveragePercentage,
      totalRegisteredVoters: summary.totalRegisteredVoters,
      totalAccreditedVoters: summary.totalAccreditedVoters,
      totalValidVotes: summary.totalValidVotes,
      totalInvalidVotes: summary.totalInvalidVotes,
      voterTurnoutPct: summary.voterTurnoutPct,
      danmajeVotes: summary.danmajeVotes,
      opponentVotes: summary.opponentVotes,
      otherVotes: summary.otherVotes,
      reports: summary.deduplicatedReports.map((r) => ({
        pollingUnitName: r.pollingUnitName,
        pollingUnitCode: r.pollingUnitCode,
        ward: r.ward,
        localGovernment: r.localGovernment,
        danmajeVotes: r.danmajeVotes,
        opponentVotes: r.opponentVotes,
        totalValidVotes: r.totalValidVotes,
        verificationStatus: r.verificationStatus || 'PENDING',
      })),
    });

    electionStore.logAudit({
      actorEmail: req.adminSession!.email,
      actorRole: req.adminSession!.role,
      action: 'Exported Executive Analytics PDF',
      entityType: 'export',
      entityId: 'pdf',
      status: 'SUCCESS',
      ip: authEngine.getClientIp(req),
      details: 'Generated A4 Executive Election Analytics PDF report.',
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Election_Analytics_Report_${new Date().toISOString().slice(0, 10)}.pdf"`);
    return res.send(pdf);
  });

  app.get('/api/admin/id-cards/export/csv', requireAdminAuth(), async (_req, res) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const headers = [
      'ID Card Number', 'Full Name', 'Gender', 'Phone', 'LGA', 'Ward',
      'Polling Unit', 'PU Code', 'Party', 'Designation', 'ID Enrollment Status',
      'Account Status', 'Submitted At', 'Reviewed At',
    ];
    const rows = electionStore.state.agents.map((a) => [
      a.idCardNumber || 'Pending',
      a.fullName || a.agentName,
      a.gender || 'N/A',
      a.phone,
      a.localGovernment,
      a.ward || a.wardName || '',
      a.pollingUnitName,
      a.pollingUnitCode || '',
      a.partyName || 'APC',
      a.designation || 'Polling Unit Agent',
      a.idCardStatus || 'NOT_ENROLLED',
      a.status || 'PENDING',
      a.idCardSubmittedAt || '',
      a.idCardReviewedAt || '',
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="danmaje-agent-id-register-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(csv);
  });

  app.get('/api/admin/election/audit-logs', requireAdminAuth(), async (_req, res) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    return res.json({
      auditLogs: electionStore.state.auditLogs,
      verificationRecords: electionStore.state.verificationRecords,
    });
  });

  app.post(
    '/api/admin/election/master',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const entity = String(req.body?.entity || '').trim();
      const record = req.body?.record;
      if (!record || typeof record !== 'object') {
        return res.status(400).json({ error: 'Valid record payload is required.' });
      }

      const nowIso = new Date().toISOString();
      const id = typeof record.id === 'string' && record.id.trim()
        ? record.id.trim().slice(0, 128)
        : `${entity || 'item'}-${Date.now().toString(36)}`;

      let createdOrUpdated: unknown = null;
      switch (entity) {
        case 'election': {
          const next: ElectionRecord = {
            id,
            title: String(record.title || 'Constituency Election').slice(0, 200),
            constituency: String(record.constituency || 'Yabo / Shagari Federal Constituency').slice(0, 160),
            electionType: String(record.electionType || 'House of Representatives').slice(0, 80),
            electionDate: String(record.electionDate || nowIso.slice(0, 10)).slice(0, 40),
            status: ['UPCOMING', 'ACTIVE', 'CLOSED'].includes(record.status) ? record.status : 'ACTIVE',
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.elections.findIndex((e) => e.id === id);
          if (idx >= 0) electionStore.state.elections[idx] = { ...electionStore.state.elections[idx], ...next, createdAt: electionStore.state.elections[idx].createdAt };
          else electionStore.state.elections.unshift(next);
          electionStore.logAudit({
            actorEmail: req.adminSession!.email,
            actorRole: req.adminSession!.role,
            action: 'Updated Election Catalog',
            entityType: 'election',
            entityId: id,
            status: 'SUCCESS',
            ip: authEngine.getClientIp(req),
            details: `Saved election record ${next.title}.`,
          });
          createdOrUpdated = next;
          break;
        }
        case 'party': {
          const next: PoliticalPartyRecord = {
            id,
            code: String(record.code || 'APC').toUpperCase().slice(0, 24),
            name: String(record.name || 'Political Party').slice(0, 160),
            colorHex: String(record.colorHex || '#103C2E').slice(0, 16),
            logoUrl: typeof record.logoUrl === 'string' ? record.logoUrl.slice(0, 500) : undefined,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.politicalParties.findIndex((p) => p.id === id);
          if (idx >= 0) electionStore.state.politicalParties[idx] = { ...electionStore.state.politicalParties[idx], ...next, createdAt: electionStore.state.politicalParties[idx].createdAt };
          else electionStore.state.politicalParties.push(next);
          createdOrUpdated = next;
          break;
        }
        case 'candidate': {
          const next: CandidateRecord = {
            id,
            electionId: String(record.electionId || 'elec-2026-yabo-shagari').slice(0, 128),
            partyId: String(record.partyId || 'pty-apc').slice(0, 128),
            partyCode: String(record.partyCode || 'APC').toUpperCase().slice(0, 24),
            fullName: String(record.fullName || 'Candidate').slice(0, 160),
            isPrimaryCandidate: Boolean(record.isPrimaryCandidate),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.candidates.findIndex((c) => c.id === id);
          if (idx >= 0) electionStore.state.candidates[idx] = { ...electionStore.state.candidates[idx], ...next, createdAt: electionStore.state.candidates[idx].createdAt };
          else electionStore.state.candidates.push(next);
          createdOrUpdated = next;
          break;
        }
        case 'lga': {
          const next: LgaRecord = {
            id,
            name: String(record.name || 'LGA').slice(0, 120),
            state: String(record.state || 'Sokoto').slice(0, 80),
            code: String(record.code || '01/05').slice(0, 32),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.lgas.findIndex((l) => l.id === id);
          if (idx >= 0) electionStore.state.lgas[idx] = { ...electionStore.state.lgas[idx], ...next, createdAt: electionStore.state.lgas[idx].createdAt };
          else electionStore.state.lgas.push(next);
          createdOrUpdated = next;
          break;
        }
        case 'ward': {
          const next: WardRecord = {
            id,
            lgaId: String(record.lgaId || 'lga-yabo').slice(0, 128),
            lgaName: String(record.lgaName || 'Yabo').slice(0, 120),
            name: String(record.name || 'Ward').slice(0, 120),
            code: String(record.code || '01/05/01').slice(0, 32),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.wards.findIndex((w) => w.id === id);
          if (idx >= 0) electionStore.state.wards[idx] = { ...electionStore.state.wards[idx], ...next, createdAt: electionStore.state.wards[idx].createdAt };
          else electionStore.state.wards.push(next);
          createdOrUpdated = next;
          break;
        }
        case 'pollingUnit': {
          const next: PollingUnitRecord = {
            id,
            lgaId: String(record.lgaId || 'lga-yabo').slice(0, 128),
            wardId: String(record.wardId || 'ward-yabo-1').slice(0, 128),
            lgaName: String(record.lgaName || 'Yabo').slice(0, 120),
            wardName: String(record.wardName || 'Yabo Central Ward').slice(0, 120),
            name: String(record.name || 'Polling Unit').slice(0, 160),
            code: String(record.code || '01/05/01/001').slice(0, 40),
            registeredVoters: Math.max(0, Number(record.registeredVoters) || 0),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.pollingUnits.findIndex((p) => p.id === id);
          if (idx >= 0) electionStore.state.pollingUnits[idx] = { ...electionStore.state.pollingUnits[idx], ...next, createdAt: electionStore.state.pollingUnits[idx].createdAt };
          else electionStore.state.pollingUnits.push(next);
          createdOrUpdated = next;
          break;
        }
        default:
          return res.status(400).json({ error: 'Unsupported master entity type.' });
      }

      electionStore.saveState();
      try {
        await syncElectionMasterToSupabase(electionStore.state);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save election master catalog to PostgreSQL.',
        });
      }
      await storageBackend.flushPendingWrites();
      return res.status(201).json(createdOrUpdated);
    }
  );
}
