import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { z } from 'zod';
import type {
  AgentIncidentReport,
  ElectionReport,
  IdCardAuditEvent,
  IdCardEnrollmentStatus,
  PollingUnitAgentLink,
} from '../src/types.ts';
import {
  classifyCoordinateWorkflowStatus,
  computeGpsCoverageStats,
  generatePollingUnitsCsv,
  isOutsideSokotoRegion,
  parseAndValidateCoordinateCsv,
  validateCoordinatePair,
} from '../src/utils/gpsCoordinates.ts';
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
import { dispatchEmailNotification, getEffectiveEmailProvider } from './notifications.ts';
import {
  buildSignedQrVerificationQuery,
  verifyAgentQrSignature,
} from './qrSigning.ts';
import {
  computeIncidentPayloadHash,
  decryptIncidentDescription,
  encryptIncidentDescription,
} from './incidentCrypto.ts';
import {
  confirmAgentTotpSetup,
  countAgentsWithTotpEnabled,
  createAgentTotpChallengeToken,
  disableAgentTotp,
  getAgentTotpStatus,
  startAgentTotpSetup,
  verifyAgentLoginTotp,
  verifyAgentTotpChallengeToken,
} from './agentTotp.ts';
import { storageBackend } from './storageBackend.ts';
import {
  extractSupabaseFailureDetail,
  isSupabaseAdminConfigured,
  isSupabaseConfigured,
  supabaseAdminCreateAuthUserStrict,
  supabaseAdminEnsureAuthUser,
  supabaseAuthSignInPassword,
  supabaseGetAuthUserByAccessToken,
  supabaseSendPasswordRecoveryEmail,
  supabaseUpdateUserPasswordByToken,
  type SupabaseFailureDetail,
} from './supabaseClient.ts';
import {
  auditAgentIdCardMismatchesInSupabase,
  deactivateAgentSoftInSupabase,
  deleteAgentCascadeFromSupabase,
  deleteOrphanedReportsFromSupabase,
  deleteSingleElectionReportFromSupabase,
  discoverAgentRecordsInSupabase,
  fetchRawRowsByEq,
  fetchRawRowsIn,
  isSessionRevokedInSupabase,
  isSupabaseDbReady,
  loadElectionStateFromSupabase,
  mapAgentToRow,
  mapElectionReportToRow,
  mapIdCardToRow,
  mapIdCardToVerificationRow,
  mapRowToAgent,
  mapRowToElectionReport,
  mapRowToIdCard,
  persistRevokedSessionToSupabase,
  reactivateAgentSoftInSupabase,
  removeAgentAssignmentsInSupabase,
  syncAgentAssignmentToSupabase,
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
  updatePollingUnitCoordinatesInSupabase,
  verifyAgentDeletionInSupabase,
} from './supabaseDb.ts';
import {
  deleteFileFromSupabaseStorage,
  deleteSupabaseVaultAssetRow,
  getSupabaseVaultAssetById,
  listSupabaseStoragePrefix,
  parseSupabaseStorageUrl,
} from './supabaseStorage.ts';
import {
  cleanupExclusiveUploadIds,
  extractUploadIdFromUrl,
  findAgentOwnedUploadIds,
  getStoredUploadMetaSync,
  loadStoredUpload,
  mapSupabaseVaultRowToMetadata,
  registerCloudBackedUpload,
  saveValidatedUpload,
} from './uploads.ts';
import {
  createVerifiedDeleteBackup,
  recordLiveDeletionOutcome,
  registerRecycleBinAdapters,
  type MediaCandidateToArchive,
} from './recycleBin.ts';
import {
  adminDeactivateAgentSchema,
  adminDeleteSingleReportSchema,
  adminRemoveAssignmentSchema,
  adminReviewAgentApplicationSchema,
  adminReviewDecisionSchema,
  adminUpdateAgentSchema,
  agentForgotPasswordSchema,
  agentIdEnrollmentSchema,
  agentIncidentSchema,
  agentLoginSchema,
  agentResetPasswordConfirmSchema,
  agentSelfRegisterSchema,
  ec8aUploadSchema,
  electionReportSubmitSchema,
  formatZodError,
  isTrustedCloudMediaUrl,
  normalizeAgentStatusStrict,
  normalizeIdCardStatusStrict,
  verifyMagicBytes,
} from './validation.ts';
import {
  OFFICIAL_LGAS_CATALOG,
  OFFICIAL_WARDS_CATALOG,
  resolveCanonicalLga,
  resolveCanonicalPollingUnit,
  resolveCanonicalWard,
} from '../shared/constituency.ts';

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
  latitude?: number | null;
  longitude?: number | null;
  coordinateVerified?: boolean;
  coordinateVerifiedAt?: string | null;
  coordinateSource?: string | null;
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
  authLoginEmail?: string;
  updatedAt?: string;
}

export interface AgentAssignmentRecord {
  id: string;
  agentId: string;
  electionId: string;
  lgaId: string;
  wardId: string;
  pollingUnitId: string;
  status: 'ACTIVE' | 'REASSIGNED' | 'REVOKED' | 'SUSPENDED';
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

// ==================== AUTHORITATIVE EMPTY STATE ====================

function createStructuralCatalog(): Pick<
  ElectionDatabaseState,
  'elections' | 'politicalParties' | 'candidates' | 'lgas' | 'wards'
> {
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
    { id: 'pty-adc', code: 'ADC', name: 'African Democratic Congress', colorHex: '#103C2E', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-apc', code: 'APC', name: 'All Progressives Congress', colorHex: '#0284C7', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-pdp', code: 'PDP', name: 'Peoples Democratic Party', colorHex: '#B91C1C', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-lp', code: 'LP', name: 'Labour Party', colorHex: '#059669', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-nnpp', code: 'NNPP', name: 'New Nigeria Peoples Party', colorHex: '#2563EB', createdAt: nowIso, updatedAt: nowIso },
    { id: 'pty-apga', code: 'APGA', name: 'All Progressives Grand Alliance', colorHex: '#D97706', createdAt: nowIso, updatedAt: nowIso },
  ];

  const candidates: CandidateRecord[] = [
    {
      id: 'cand-danmaje',
      electionId: 'elec-2026-yabo-shagari',
      partyId: 'pty-adc',
      partyCode: 'ADC',
      fullName: 'Hon. Umar Yusuf (Danmajen Yabo)',
      isPrimaryCandidate: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'cand-opponent',
      electionId: 'elec-2026-yabo-shagari',
      partyId: 'pty-apc',
      partyCode: 'APC',
      fullName: 'Main Challenger (APC)',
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

  const lgas: LgaRecord[] = OFFICIAL_LGAS_CATALOG.map((l) => ({
    id: l.id,
    name: l.name,
    state: l.state || 'Sokoto',
    code: l.code,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const wards: WardRecord[] = OFFICIAL_WARDS_CATALOG.map((w) => ({
    id: w.id,
    lgaId: w.lgaId,
    lgaName: w.lgaName,
    name: w.name,
    code: w.code,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  return { elections, politicalParties, candidates, lgas, wards };
}

function createEmptyElectionState(): ElectionDatabaseState {
  const catalog = createStructuralCatalog();
  return {
    ...catalog,
    pollingUnits: [],
    agents: [],
    agentAssignments: [],
    agentIdCards: [],
    electionReports: [],
    candidateVoteScores: [],
    ec8aDocuments: [],
    electionIncidents: [],
    notifications: [],
    verificationRecords: [],
    auditLogs: [],
    agentSessions: [],
    revokedSessionIds: [],
    storedUploads: {},
  };
}

// ==================== CRYPTOGRAPHIC & IDENTIFIER HELPERS ====================

function generateUniqueAgentToken(wardOrUsername: string, agents: StoredAgentRecord[]): string {
  const cleanBase = wardOrUsername.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';
  const taken = new Set(
    agents.flatMap((a) => [String(a.token || '').toLowerCase(), String(a.uniqueToken || '').toLowerCase()]).filter(Boolean)
  );
  for (let attempt = 0; attempt < 16; attempt++) {
    const suffixLen = attempt < 8 ? 2 : 3;
    const candidate = `${cleanBase}-${crypto.randomBytes(suffixLen).toString('hex')}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${cleanBase}-${Date.now().toString(36).slice(-4)}${crypto.randomBytes(1).toString('hex')}`;
}

export function buildUniqueAgentCardNumber(
  agent: { id: string; localGovernment?: string; idCardNumber?: string },
  allAgents: StoredAgentRecord[] = [],
  allCards: AgentIdCardRecord[] = []
): string {
  const takenByOther = (candidate: string): boolean => {
    const norm = candidate.trim().toUpperCase();
    if (!norm) return true;
    return (
      allAgents.some((a) => a.id !== agent.id && (a.idCardNumber || '').trim().toUpperCase() === norm) ||
      allCards.some((c) => c.agentId !== agent.id && (c.cardNumber || '').trim().toUpperCase() === norm)
    );
  };
  if (agent.idCardNumber && agent.idCardNumber.trim() && !takenByOther(agent.idCardNumber)) {
    return agent.idCardNumber.trim().toUpperCase();
  }
  const lgaPrefix =
    (agent.localGovernment || 'CON')
      .replace(/[^a-zA-Z0-9]/g, '')
      .substring(0, 3)
      .toUpperCase() || 'CON';
  const cleanId = String(agent.id || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const baseSlug = (cleanId.slice(-6) || cleanId).padStart(4, '0');
  const candidate = `DAN-${lgaPrefix}-${baseSlug}`;
  if (!takenByOther(candidate)) return candidate;
  const hashSuffix = crypto.createHash('sha256').update(String(agent.id || '')).digest('hex').slice(0, 6).toUpperCase();
  return `DAN-${lgaPrefix}-${hashSuffix}`;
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

function isAgentHttpsRequest(req: express.Request): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.NODE_ENV === 'production' ||
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https'
  );
}

function setAgentCookie(res: express.Response, signedToken: string, req: express.Request) {
  const isProd = isAgentHttpsRequest(req);
  const attrs = [
    `${AGENT_COOKIE_NAME}=${encodeURIComponent(signedToken)}`,
    'Path=/api',
    'HttpOnly',
    `Max-Age=${24 * 60 * 60}`,
  ];
  if (isProd) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearAgentCookie(res: express.Response, req: express.Request) {
  const isProd = isAgentHttpsRequest(req);
  const attrs = [
    `${AGENT_COOKIE_NAME}=`,
    'Path=/api',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isProd) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isSameOriginOrAgentClientHeader(req: express.Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'DanmajeAgentClient' || customHeader === 'DanmajeAdminClient') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost.toLowerCase() === host.split(',')[0].trim().toLowerCase();
    } catch {
      return false;
    }
  }
  return false;
}

function normalizeCredentialInput(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
}

function resolveSafePortalOrigin(req: express.Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/|$)/i.test(envUrl)) {
    try {
      return new URL(envUrl).origin;
    } catch {
      // fall through
    }
  }
  const prodHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '').trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const rawHost = forwardedHost || String(req.get('host') || '').trim() || prodHost;
  const proto = isAgentHttpsRequest(req) ? 'https' : 'http';
  if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost) && !rawHost.includes('..')) {
    return `${proto}://${rawHost}`;
  }
  if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(prodHost) && !prodHost.includes('..')) {
    return `https://${prodHost}`;
  }
  return 'http://localhost:3000';
}

function computeAgentPasswordFingerprint(agent: StoredAgentRecord): string {
  const basis = `${agent.passwordHash || ''}|${agent.passwordSalt || ''}|${agent.passwordUpdatedAt || ''}|${agent.updatedAt || agent.createdAt || ''}`;
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 24);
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

    const failedSet = new Set(failedTables);
    const catalog = createStructuralCatalog();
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

    this.state = {
      ...this.state,
      elections: failedSet.has('elections')
        ? this.state.elections
        : remote.elections && remote.elections.length > 0
          ? remote.elections
          : catalog.elections,
      politicalParties: failedSet.has('political_parties')
        ? this.state.politicalParties
        : remote.politicalParties && remote.politicalParties.length > 0
          ? remote.politicalParties
          : catalog.politicalParties,
      candidates: failedSet.has('candidates')
        ? this.state.candidates
        : remote.candidates && remote.candidates.length > 0
          ? remote.candidates
          : catalog.candidates,
      lgas: failedSet.has('lgas')
        ? this.state.lgas
        : Array.isArray(remote.lgas)
          ? remote.lgas
          : this.state.lgas,
      wards: failedSet.has('wards')
        ? this.state.wards
        : Array.isArray(remote.wards)
          ? remote.wards
          : this.state.wards,
      pollingUnits: failedSet.has('polling_units') ? this.state.pollingUnits : remote.pollingUnits || [],
      agents: failedSet.has('polling_unit_agents') ? this.state.agents : enrichedAgents,
      agentAssignments: failedSet.has('agent_assignments') ? this.state.agentAssignments : remote.agentAssignments || [],
      agentIdCards: failedSet.has('agent_id_cards') ? this.state.agentIdCards : cardsList,
      electionReports: failedSet.has('election_reports') ? this.state.electionReports : remote.electionReports || [],
      candidateVoteScores: failedSet.has('candidate_vote_scores')
        ? this.state.candidateVoteScores
        : remote.candidateVoteScores || [],
      ec8aDocuments: failedSet.has('ec8a_documents') ? this.state.ec8aDocuments : remote.ec8aDocuments || [],
      electionIncidents: failedSet.has('election_incidents') ? this.state.electionIncidents : enrichedIncidents,
      notifications: failedSet.has('notifications') ? this.state.notifications : remote.notifications || [],
      verificationRecords: failedSet.has('verification_records')
        ? this.state.verificationRecords
        : remote.verificationRecords || [],
      auditLogs: failedSet.has('election_audit_logs') ? this.state.auditLogs : remote.auditLogs || [],
      revokedSessionIds: Array.from(
        new Set([
          ...(Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : []),
          ...(Array.isArray(remote.revokedSessionIds) ? remote.revokedSessionIds : []),
        ])
      ).slice(-500),
    };
    this.saveState();
  }

  public reloadState(): void {
    this.state = this.loadState();
  }

  private loadState(): ElectionDatabaseState {
    const emptyBase = createEmptyElectionState();
    if (process.env.VERCEL && isSupabaseDbReady()) {
      return emptyBase;
    }
    const storePath = getElectionStorePath();
    const allowBundledFallback = !isSupabaseDbReady() && !process.env.VERCEL;
    const bundledSeedPath = path.join(process.cwd(), 'data', 'election-store.json');
    const sourcePath = fs.existsSync(storePath)
      ? storePath
      : allowBundledFallback && fs.existsSync(bundledSeedPath)
        ? bundledSeedPath
        : null;
    try {
      if (sourcePath) {
        const raw = fs.readFileSync(sourcePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<ElectionDatabaseState>;
        const hydrated: ElectionDatabaseState = {
          ...emptyBase,
          ...parsed,
          elections: Array.isArray(parsed.elections) && parsed.elections.length > 0 ? parsed.elections : emptyBase.elections,
          politicalParties:
            Array.isArray(parsed.politicalParties) && parsed.politicalParties.length > 0
              ? parsed.politicalParties
              : emptyBase.politicalParties,
          candidates:
            Array.isArray(parsed.candidates) && parsed.candidates.length > 0 ? parsed.candidates : emptyBase.candidates,
          lgas: Array.isArray(parsed.lgas) && parsed.lgas.length > 0 ? parsed.lgas : emptyBase.lgas,
          wards: Array.isArray(parsed.wards) && parsed.wards.length > 0 ? parsed.wards : emptyBase.wards,
          pollingUnits: Array.isArray(parsed.pollingUnits) ? parsed.pollingUnits : emptyBase.pollingUnits,
          agents: Array.isArray(parsed.agents) ? parsed.agents : emptyBase.agents,
          agentAssignments: Array.isArray(parsed.agentAssignments) ? parsed.agentAssignments : emptyBase.agentAssignments,
          agentIdCards: Array.isArray(parsed.agentIdCards) ? parsed.agentIdCards : [],
          electionReports: Array.isArray(parsed.electionReports) ? parsed.electionReports : emptyBase.electionReports,
          candidateVoteScores: Array.isArray(parsed.candidateVoteScores)
            ? parsed.candidateVoteScores
            : emptyBase.candidateVoteScores,
          ec8aDocuments: Array.isArray(parsed.ec8aDocuments) ? parsed.ec8aDocuments : [],
          electionIncidents: Array.isArray(parsed.electionIncidents) ? parsed.electionIncidents : [],
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
          verificationRecords: Array.isArray(parsed.verificationRecords) ? parsed.verificationRecords : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : emptyBase.auditLogs,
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
      // Fallback to authoritative empty base state
    }
    this.saveState(emptyBase);
    return emptyBase;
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
    const { passwordHash, passwordSalt, encryptedPassword, password: _plainPwd, ...safe } = agent;
    return {
      ...safe,
      // Zero-plaintext credential policy: never transmit decrypted passwords to browsers.
      password: '',
      hasPasswordConfigured: Boolean(passwordHash && passwordSalt) || Boolean(encryptedPassword) || Boolean(_plainPwd),
    } as PollingUnitAgentLink;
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

  public async isAgentSessionRevokedDistributed(sessionId: string): Promise<boolean> {
    if (!sessionId) return true;
    const revokedList = Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : [];
    if (revokedList.includes(sessionId)) return true;
    if (isSupabaseDbReady()) {
      const revokedRemote = await isSessionRevokedInSupabase(sessionId).catch(() => false);
      if (revokedRemote) {
        this.state.revokedSessionIds = [...revokedList.slice(-499), sessionId];
        return true;
      }
    }
    return false;
  }

  public revokeAgentSession(sessionId: string, expiresAtMs?: number): void {
    const now = Date.now();
    const target = this.state.agentSessions.find((s) => s.id === sessionId);
    const expiry = expiresAtMs || target?.expiresAt || now + 24 * 60 * 60 * 1000;
    this.state.agentSessions = this.state.agentSessions.filter((s) => s.id !== sessionId);
    const revoked = Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : [];
    if (!revoked.includes(sessionId)) {
      this.state.revokedSessionIds = [...revoked.slice(-499), sessionId];
    }
    this.state.agentSessions = this.state.agentSessions.filter((s) => s.expiresAt > now);
    this.saveState();
    this.enqueueSupabaseSync(persistRevokedSessionToSupabase(sessionId, 'agent', expiry));
  }

  public resolveAgentSession(req: express.Request): {
    session: AgentSessionRecord | null;
    agent: StoredAgentRecord | null;
    source: 'bearer' | 'header' | 'cookie' | null;
  } {
    const authHeader = req.headers.authorization;
    let rawToken = '';
    let source: 'bearer' | 'header' | 'cookie' | null = null;
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      rawToken = authHeader.slice(7).trim();
      source = 'bearer';
    } else if (typeof req.headers['x-agent-session'] === 'string') {
      rawToken = req.headers['x-agent-session'].trim();
      source = 'header';
    } else {
      const cookies = parseCookies(req);
      rawToken = cookies[AGENT_COOKIE_NAME] || '';
      if (rawToken) source = 'cookie';
    }

    if (!rawToken) return { session: null, agent: null, source: null };

    const now = Date.now();
    const revoked = new Set(Array.isArray(this.state.revokedSessionIds) ? this.state.revokedSessionIds : []);

    // 1. Check signed stateless token (survives Vercel cold starts without ephemeral memory)
    if (rawToken.startsWith('s1.')) {
      const claims = verifyStatelessPayload<{ purpose?: string; v?: number; sid?: string; aid?: string; tok?: string; iat?: number; exp?: number }>(rawToken);
      if (
        !claims ||
        claims.purpose === 'agent_pw_reset' ||
        !claims.sid ||
        !claims.aid ||
        !claims.exp ||
        claims.exp <= now ||
        revoked.has(claims.sid)
      ) {
        return { session: null, agent: null, source: null };
      }
      const agent =
        this.state.agents.find((a) => a.id === claims.aid) ||
        (claims.tok ? this.state.agents.find((a) => a.token === claims.tok || a.uniqueToken === claims.tok) : undefined) ||
        null;
      if (!agent) return { session: null, agent: null, source: null };
      const pwUpdatedMs = agent.passwordUpdatedAt ? Date.parse(agent.passwordUpdatedAt) : 0;
      if (Number.isFinite(pwUpdatedMs) && pwUpdatedMs > 0 && (!claims.iat || claims.iat < pwUpdatedMs)) {
        return { session: null, agent: null, source: null };
      }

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
      return { session: existingSession, agent, source };
    }

    // 2. Fallback: legacy HMAC sessionId token
    const sessionId = verifySignedToken(rawToken);
    if (!sessionId || revoked.has(sessionId)) return { session: null, agent: null, source: null };

    const session = this.state.agentSessions.find((s) => s.id === sessionId);
    if (!session || session.expiresAt <= now) {
      return { session: null, agent: null, source: null };
    }

    const agent = this.state.agents.find((a) => a.id === session.agentId) || null;
    if (!agent) return { session: null, agent: null, source: null };
    const pwUpdatedMs = agent.passwordUpdatedAt ? Date.parse(agent.passwordUpdatedAt) : 0;
    if (Number.isFinite(pwUpdatedMs) && pwUpdatedMs > 0 && session.createdAt < pwUpdatedMs) {
      return { session: null, agent: null, source: null };
    }

    session.lastActivityAt = now;
    return { session, agent, source };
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

export function restoreElectionRowIntoMemory(tableName: string, r: Record<string, unknown>): boolean {
  if (!r || typeof r !== 'object') return false;
  const txt = (v: unknown, fb = ''): string => (typeof v === 'string' ? v.trim() || fb : v === null || v === undefined ? fb : String(v).trim() || fb);
  const mergeById = <T extends { id: string }>(arr: T[], item: T): T[] => {
    if (!item.id) return arr;
    return [item, ...arr.filter((x) => x.id !== item.id)];
  };

  switch (tableName) {
    case 'polling_unit_agents': {
      const item = mapRowToAgent(r);
      if (!item.id) return false;
      electionStore.state.agents = mergeById(electionStore.state.agents, item);
      electionStore.saveState();
      return true;
    }
    case 'agent_assignments': {
      const item: AgentAssignmentRecord = {
        id: txt(r.id),
        agentId: txt(r.agent_id || r.agentId),
        electionId: txt(r.election_id || r.electionId),
        lgaId: txt(r.lga_id || r.lgaId),
        wardId: txt(r.ward_id || r.wardId),
        pollingUnitId: txt(r.polling_unit_id || r.pollingUnitId),
        status: txt(r.status, 'ACTIVE') as AgentAssignmentRecord['status'],
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.agentAssignments = mergeById(electionStore.state.agentAssignments, item);
      electionStore.saveState();
      return true;
    }
    case 'agent_id_cards': {
      const item = mapRowToIdCard(r);
      if (!item.id) return false;
      electionStore.state.agentIdCards = mergeById(electionStore.state.agentIdCards, item);
      electionStore.saveState();
      return true;
    }
    case 'agent_card_verifications': {
      const aid = txt(r.agent_id || r.agentId);
      const tok = txt(r.token || r.qr_verification_token);
      if (aid || tok) {
        const cardIdx = electionStore.state.agentIdCards.findIndex(
          (c) => (aid && c.agentId === aid) || (tok && c.qrVerificationToken === tok)
        );
        if (cardIdx >= 0) {
          electionStore.state.agentIdCards[cardIdx] = {
            ...electionStore.state.agentIdCards[cardIdx],
            cardNumber: txt(r.card_number, electionStore.state.agentIdCards[cardIdx].cardNumber),
            verificationStatus: txt(
              r.verification_status,
              electionStore.state.agentIdCards[cardIdx].verificationStatus
            ) as AgentIdCardRecord['verificationStatus'],
          };
          electionStore.saveState();
          return true;
        }
      }
      return false;
    }
    case 'election_reports': {
      const item = mapRowToElectionReport(r) as unknown as ElectionReport;
      if (!item.id) return false;
      electionStore.state.electionReports = mergeById(electionStore.state.electionReports, item);
      electionStore.saveState();
      return true;
    }
    case 'candidate_vote_scores': {
      const item: CandidateVoteScoreRecord = {
        id: txt(r.id),
        reportId: txt(r.report_id || r.reportId),
        electionId: txt(r.election_id || r.electionId),
        candidateId: txt(r.candidate_id || r.candidateId),
        partyCode: txt(r.party_code || r.partyCode),
        votes: Number(r.votes || 0),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.candidateVoteScores = mergeById(electionStore.state.candidateVoteScores, item);
      electionStore.saveState();
      return true;
    }
    case 'ec8a_documents': {
      const item: Ec8aDocumentRecord = {
        id: txt(r.id),
        reportId: txt(r.report_id || r.reportId),
        agentId: txt(r.agent_id || r.agentId),
        electionId: txt(r.election_id || r.electionId),
        pollingUnitCode: txt(r.polling_unit_code || r.pollingUnitCode),
        pollingUnitName: txt(r.polling_unit_name || r.pollingUnitName),
        ward: txt(r.ward),
        localGovernment: txt(r.local_government || r.localGovernment),
        fileUrl: txt(r.file_url || r.fileUrl),
        storagePath: txt(r.storage_path || r.storagePath),
        sha256: txt(r.sha256),
        verificationStatus: txt(r.verification_status || r.verificationStatus, 'PENDING_REVIEW') as Ec8aDocumentRecord['verificationStatus'],
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.ec8aDocuments = mergeById(electionStore.state.ec8aDocuments, item);
      electionStore.saveState();
      return true;
    }
    case 'election_incidents': {
      const aId = txt(r.agent_id || r.agentId);
      const matchedAg = electionStore.state.agents.find((a) => a.id === aId);
      const item: AgentIncidentReport = {
        id: txt(r.id),
        agentId: aId,
        linkId: txt(r.link_id || r.linkId, matchedAg?.token || matchedAg?.uniqueToken || aId),
        agentName: txt(r.agent_name || r.agentName, matchedAg?.fullName || matchedAg?.agentName || 'Polling Unit Agent'),
        pollingUnitCode: txt(r.polling_unit_code || r.pollingUnitCode),
        pollingUnitName: txt(r.polling_unit_name || r.pollingUnitName),
        ward: txt(r.ward),
        localGovernment: txt(r.local_government || r.localGovernment),
        category: txt(r.category),
        severity: txt(r.severity, 'Medium') as AgentIncidentReport['severity'],
        description: txt(r.description),
        status: txt(r.status, 'OPEN') as AgentIncidentReport['status'],
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        submittedAt: txt(r.submitted_at || r.created_at, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.electionIncidents = mergeById(electionStore.state.electionIncidents, item);
      electionStore.saveState();
      return true;
    }
    case 'notifications': {
      const item: NotificationRecord = {
        id: txt(r.id),
        recipientId: txt(r.recipient_id || r.recipientId),
        recipientRole: txt(r.recipient_role || r.recipientRole) === 'ADMIN' ? 'ADMIN' : 'AGENT',
        title: txt(r.title),
        message: txt(r.message),
        category: txt(r.category, 'GENERAL'),
        isRead: Boolean(r.is_read ?? r.isRead),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.notifications = mergeById(electionStore.state.notifications, item);
      electionStore.saveState();
      return true;
    }
    case 'verification_records': {
      const item: VerificationRecordEntry = {
        id: txt(r.id),
        targetType: txt(r.target_type || r.targetType) as VerificationRecordEntry['targetType'],
        targetId: txt(r.target_id || r.targetId),
        agentId: txt(r.agent_id || r.agentId),
        decision: txt(r.decision),
        reviewerEmail: txt(r.reviewer_email || r.reviewerEmail),
        notes: txt(r.notes),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.verificationRecords = mergeById(electionStore.state.verificationRecords, item);
      electionStore.saveState();
      return true;
    }
    case 'elections': {
      const item: ElectionRecord = {
        id: txt(r.id),
        title: txt(r.title),
        constituency: txt(r.constituency),
        electionType: txt(r.election_type || r.electionType),
        electionDate: txt(r.election_date || r.electionDate),
        status: txt(r.status, 'ACTIVE') as ElectionRecord['status'],
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.elections = mergeById(electionStore.state.elections, item);
      electionStore.saveState();
      return true;
    }
    case 'political_parties': {
      const item: PoliticalPartyRecord = {
        id: txt(r.id),
        code: txt(r.code),
        name: txt(r.name),
        colorHex: txt(r.color_hex || r.colorHex, '#103C2E'),
        ...(r.logo_url || r.logoUrl ? { logoUrl: txt(r.logo_url || r.logoUrl) } : {}),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.politicalParties = mergeById(electionStore.state.politicalParties, item);
      electionStore.saveState();
      return true;
    }
    case 'candidates': {
      const item: CandidateRecord = {
        id: txt(r.id),
        electionId: txt(r.election_id || r.electionId),
        partyId: txt(r.party_id || r.partyId),
        partyCode: txt(r.party_code || r.partyCode),
        fullName: txt(r.full_name || r.fullName),
        isPrimaryCandidate: Boolean(r.is_primary_candidate ?? r.isPrimaryCandidate),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.candidates = mergeById(electionStore.state.candidates, item);
      electionStore.saveState();
      return true;
    }
    case 'lgas': {
      const item: LgaRecord = {
        id: txt(r.id),
        name: txt(r.name),
        state: txt(r.state, 'Sokoto'),
        code: txt(r.code),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.lgas = mergeById(electionStore.state.lgas, item);
      electionStore.saveState();
      return true;
    }
    case 'wards': {
      const item: WardRecord = {
        id: txt(r.id),
        lgaId: txt(r.lga_id || r.lgaId),
        lgaName: txt(r.lga_name || r.lgaName),
        name: txt(r.name),
        code: txt(r.code),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.wards = mergeById(electionStore.state.wards, item);
      electionStore.saveState();
      return true;
    }
    case 'polling_units': {
      const item: PollingUnitRecord = {
        id: txt(r.id),
        lgaId: txt(r.lga_id || r.lgaId),
        wardId: txt(r.ward_id || r.wardId),
        lgaName: txt(r.lga_name || r.lgaName),
        wardName: txt(r.ward_name || r.wardName),
        name: txt(r.name),
        code: txt(r.code),
        registeredVoters: Number(r.registered_voters ?? r.registeredVoters ?? 0),
        createdAt: txt(r.created_at || r.createdAt, new Date().toISOString()),
        updatedAt: txt(r.updated_at || r.updatedAt, new Date().toISOString()),
      };
      if (!item.id) return false;
      electionStore.state.pollingUnits = mergeById(electionStore.state.pollingUnits, item);
      electionStore.saveState();
      return true;
    }
    default:
      return false;
  }
}

// ==================== EXPRESS ROUTES ====================

let inFlightElectionRefresh: Promise<void> | null = null;

export async function ensureElectionFreshFromSupabase(): Promise<void> {
  if (!isSupabaseDbReady()) return;
  if (!inFlightElectionRefresh) {
    inFlightElectionRefresh = (async () => {
      try {
        const remote = await loadElectionStateFromSupabase();
        await electionStore.hydrateFromSupabase(remote);
        const criticalTables = [
          'lgas',
          'wards',
          'polling_units',
          'polling_unit_agents',
          'election_reports',
          'ec8a_documents',
          'agent_id_cards',
          'election_incidents',
        ];
        const failedCritical = (remote.failedTables || []).filter((t) => criticalTables.includes(t));
        if (failedCritical.length > 0) {
          throw new Error(`Supabase read failure on table(s): ${failedCritical.join(', ')}`);
        }
      } finally {
        inFlightElectionRefresh = null;
      }
    })();
  }
  await inFlightElectionRefresh;
}

function findOrphanedElectionRecords(state: ElectionDatabaseState) {
  const validAgentIds = new Set<string>();
  const validAgentTokensLower = new Set<string>();
  for (const ag of state.agents) {
    if (ag.id) {
      validAgentIds.add(ag.id);
      validAgentTokensLower.add(ag.id.trim().toLowerCase());
    }
    if (ag.token) validAgentTokensLower.add(ag.token.trim().toLowerCase());
    if (ag.uniqueToken) validAgentTokensLower.add(ag.uniqueToken.trim().toLowerCase());
  }

  const orphanedReports = state.electionReports.filter((r) => {
    const repAgentId = String((r as unknown as { agentId?: string }).agentId || '').trim();
    if (repAgentId && validAgentIds.has(repAgentId)) return false;
    const linkVal = String(r.linkId || (r as unknown as { linkToken?: string }).linkToken || '')
      .trim()
      .toLowerCase();
    if (linkVal && validAgentTokensLower.has(linkVal)) return false;
    return true;
  });
  const orphanedReportIds = new Set(orphanedReports.map((r) => r.id));

  const orphanedEc8a = state.ec8aDocuments.filter((d) => {
    if (d.agentId && validAgentIds.has(d.agentId)) return false;
    if (orphanedReportIds.has(d.reportId)) return true;
    const hasSurvivingReport = state.electionReports.some(
      (r) => r.id === d.reportId && !orphanedReportIds.has(r.id)
    );
    return !hasSurvivingReport && (!d.agentId || !validAgentIds.has(d.agentId));
  });

  const orphanedIncidents = state.electionIncidents.filter((inc) => {
    if (inc.agentId && validAgentIds.has(inc.agentId)) return false;
    const linkVal = String(inc.linkId || '').trim().toLowerCase();
    if (linkVal && validAgentTokensLower.has(linkVal)) return false;
    return true;
  });

  return { orphanedReports, orphanedEc8a, orphanedIncidents };
}

async function requireAgentAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    await ensureElectionFreshFromSupabase();
  } catch (err: any) {
    return res.status(503).json({
      error: err?.message || 'Unable to verify agent records against database.',
      code: 'DATABASE_UNAVAILABLE',
    });
  }
  let resolved = electionStore.resolveAgentSession(req);
  if ((!resolved.session || !resolved.agent) && storageBackend.isRemoteEnabled()) {
    await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    resolved = electionStore.resolveAgentSession(req);
  }
  if (!resolved.session || !resolved.agent || (await electionStore.isAgentSessionRevokedDistributed(resolved.session.id))) {
    return res.status(401).json({
      error: 'Agent session required. Please log in with your Polling Unit Agent credentials.',
      code: 'AGENT_UNAUTHENTICATED',
    });
  }
  if (resolved.source === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!isSameOriginOrAgentClientHeader(req)) {
      return res.status(403).json({
        error: 'Cross-site request blocked. Please reload the agent portal and retry.',
        code: 'CSRF_CHECK_FAILED',
      });
    }
  }
  if (
    resolved.agent.status === 'DEACTIVATED' ||
    resolved.agent.status === 'ARCHIVED' ||
    resolved.agent.isActive === false
  ) {
    const isArchived = resolved.agent.status === 'ARCHIVED';
    return res.status(403).json({
      error: isArchived
        ? 'Your agent account is currently archived. Your registration profile and identity remain preserved; contact Central Election Command to reactivate.'
        : 'Your agent account is currently deactivated. Your registration profile and identity remain preserved; contact Central Election Command to reactivate.',
      code: isArchived ? 'AGENT_ARCHIVED' : 'AGENT_DEACTIVATED',
    });
  }
  if (resolved.agent.status === 'REVOKED' || resolved.agent.status === 'SUSPENDED' || resolved.agent.status === 'REJECTED') {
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
  const isColliding = Boolean(
    agentEmailLower && (
      adminEmails.has(agentEmailLower) ||
      (agentEmailLower === 'yakubusanishagari@gmail.com' && agent.id !== 'ag-mxyk9nco') ||
      electionStore.state.agents.some((other) => other.id !== agent.id && (other.email || '').trim().toLowerCase() === agentEmailLower)
    )
  );
  const loginEmail = (
    agent.authLoginEmail ||
    (isColliding || !agent.email ? `${agent.id}@agents.danmajeyabo.local` : agent.email)
  ).trim().toLowerCase();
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

export function mountElectionRoutes(
  app: express.Application,
  options?: { collectExternalReferencedUploadIds?: () => Set<string> }
) {
  type AgentReq = express.Request & { agentRecord?: StoredAgentRecord };

  async function buildElectionMediaCandidates(
    uploadIds: Iterable<string>,
    storageObjects: Map<string, { bucket: string; storagePath: string }>,
    stillReferencedIds: Set<string>,
    stillReferencedStorageKeys: Set<string>
  ): Promise<MediaCandidateToArchive[]> {
    const candidates: MediaCandidateToArchive[] = [];
    const seenUploadIds = new Set<string>();
    const seenStorageKeys = new Set<string>();

    for (const rawId of uploadIds) {
      const uid = String(rawId || '').trim();
      if (!uid || stillReferencedIds.has(uid) || seenUploadIds.has(uid)) continue;
      seenUploadIds.add(uid);
      let meta = getStoredUploadMetaSync(uid);
      if (!meta && isSupabaseAdminConfigured()) {
        const dbRow = await getSupabaseVaultAssetById(uid).catch(() => null);
        if (dbRow && dbRow.id) {
          meta = mapSupabaseVaultRowToMetadata(dbRow);
        }
      }
      const b = meta?.storageBucket || (meta?.visibility === 'public' ? 'portal-public-media' : 'media-vault');
      const p = meta?.cloudPath || '';
      if (b && p) seenStorageKeys.add(`${b}:${p}`);
      candidates.push({
        uploadId: uid,
        storageBucket: b,
        storagePath: p || undefined,
        originalName: meta?.originalName,
        mimeType: meta?.mimeType,
        sizeBytes: meta?.sizeBytes,
        sha256: meta?.sha256,
        meta: meta ? ({ ...meta } as unknown as Record<string, unknown>) : undefined,
      });
    }

    for (const [key, ref] of storageObjects.entries()) {
      if (stillReferencedStorageKeys.has(key) || seenStorageKeys.has(key)) continue;
      seenStorageKeys.add(key);
      candidates.push({
        storageBucket: ref.bucket,
        storagePath: ref.storagePath,
      });
    }

    return candidates;
  }

  registerRecycleBinAdapters({
    election: {
      hasElection: (id) => electionStore.state.elections.some((e) => e.id === id),
      hasCandidate: (id) => electionStore.state.candidates.some((c) => c.id === id),
      hasLga: (id) => electionStore.state.lgas.some((l) => l.id === id),
      hasWard: (id) => electionStore.state.wards.some((w) => w.id === id),
      hasPollingUnit: (id) => electionStore.state.pollingUnits.some((pu) => pu.id === id),
      hasAgent: (id, token, email) =>
        electionStore.state.agents.some(
          (a) =>
            (id && a.id === id) ||
            (token && (a.uniqueToken === token || a.token === token)) ||
            (email && (a.authLoginEmail || '').trim().toLowerCase() === email.trim().toLowerCase())
        ),
      hasActiveAssignmentSlot: (electionId, pollingUnitId) =>
        electionStore.state.agentAssignments.some(
          (asg) => asg.electionId === electionId && asg.pollingUnitId === pollingUnitId && asg.status === 'ACTIVE'
        ),
      hasReport: (id) => electionStore.state.electionReports.some((r) => r.id === id),
      restoreAgentCascade: async (snap) => {
        const mergeList = <T extends { id: string }>(current: T[], incoming: unknown): T[] => {
          if (!Array.isArray(incoming) || incoming.length === 0) return current;
          const map = new Map(current.map((item) => [item.id, item]));
          for (const rawItem of incoming as T[]) {
            if (rawItem && rawItem.id) map.set(rawItem.id, rawItem);
          }
          return Array.from(map.values());
        };
        const ag = snap.agent as StoredAgentRecord | undefined;
        if (ag && ag.id) {
          electionStore.state.agents = mergeList(electionStore.state.agents, [ag]);
        }
        electionStore.state.agentAssignments = mergeList(electionStore.state.agentAssignments, snap.assignments);
        electionStore.state.agentIdCards = mergeList(electionStore.state.agentIdCards, snap.idCards);
        electionStore.state.electionReports = mergeList(electionStore.state.electionReports, snap.electionReports);
        electionStore.state.candidateVoteScores = mergeList(
          electionStore.state.candidateVoteScores,
          snap.candidateVoteScores
        );
        electionStore.state.ec8aDocuments = mergeList(electionStore.state.ec8aDocuments, snap.ec8aDocuments);
        electionStore.state.electionIncidents = mergeList(electionStore.state.electionIncidents, snap.incidents);
        electionStore.state.notifications = mergeList(electionStore.state.notifications, snap.notifications);
        electionStore.state.verificationRecords = mergeList(
          electionStore.state.verificationRecords,
          snap.verificationRecords
        );
        electionStore.saveState();
        await storageBackend.flushPendingWrites();
      },
      restoreOrphanedReportsBatch: async (snap) => {
        const mergeList = <T extends { id: string }>(current: T[], incoming: unknown): T[] => {
          if (!Array.isArray(incoming) || incoming.length === 0) return current;
          const map = new Map(current.map((item) => [item.id, item]));
          for (const rawItem of incoming as T[]) {
            if (rawItem && rawItem.id) map.set(rawItem.id, rawItem);
          }
          return Array.from(map.values());
        };
        electionStore.state.electionReports = mergeList(electionStore.state.electionReports, snap.electionReports);
        electionStore.state.candidateVoteScores = mergeList(
          electionStore.state.candidateVoteScores,
          snap.candidateVoteScores
        );
        electionStore.state.ec8aDocuments = mergeList(electionStore.state.ec8aDocuments, snap.ec8aDocuments);
        electionStore.state.electionIncidents = mergeList(electionStore.state.electionIncidents, snap.incidents);
        electionStore.state.verificationRecords = mergeList(
          electionStore.state.verificationRecords,
          snap.verificationRecords
        );
        electionStore.saveState();
        await storageBackend.flushPendingWrites();
      },
    },
  });

  // 1. Public Master Catalog (Elections, Parties, Candidates, LGAs, Wards, Polling Units, Non-PII Assigned PU Tokens)
  app.get('/api/election/master', async (_req, res) => {
    try {
      await ensureElectionFreshFromSupabase();
    } catch (err: any) {
      return res.status(503).json({
        error: err?.message || 'Unable to load election catalog from database.',
        code: 'DATABASE_UNAVAILABLE',
      });
    }
    return res.json({
      elections: electionStore.state.elections,
      politicalParties: electionStore.state.politicalParties,
      candidates: electionStore.state.candidates,
      lgas: electionStore.state.lgas,
      wards: electionStore.state.wards,
      pollingUnits: (electionStore.state.pollingUnits || []).map((pu) => {
        const hasValidCoords =
          typeof pu.latitude === 'number' &&
          typeof pu.longitude === 'number' &&
          Number.isFinite(pu.latitude) &&
          Number.isFinite(pu.longitude);
        const isVerified = Boolean(pu.coordinateVerified) && hasValidCoords;
        return {
          ...pu,
          latitude: isVerified ? pu.latitude : null,
          longitude: isVerified ? pu.longitude : null,
          coordinateVerified: isVerified,
          coordinateVerifiedAt: isVerified ? pu.coordinateVerifiedAt || null : null,
          coordinateSource: isVerified ? pu.coordinateSource || null : null,
        };
      }),
      assignedUnits: electionStore.state.agents
        .filter((a) => a.status !== 'REVOKED' && a.status !== 'SUSPENDED' && a.status !== 'REJECTED')
        .map((a) => ({
          id: a.id,
          token: a.token || a.uniqueToken,
          pollingUnitName: a.pollingUnitName,
          pollingUnitCode: a.pollingUnitCode || '',
          ward: a.ward || a.wardName || '',
          localGovernment: a.localGovernment,
          status: a.status,
        })),
    });
  });

  // ==================== INTERACTIVE POLLING UNIT MAP ENDPOINTS ====================

  type MapIndicatorStatus =
    | 'ACTIVE_AGENT'
    | 'PENDING_AGENT'
    | 'SUBMITTED_REPORT'
    | 'MISSING_AGENT'
    | 'REPORT_PENDING'
    | 'CRITICAL_INCIDENT';

  const normalizeCode = (v?: string | null): string => String(v || '').trim().toUpperCase();
  const normalizeText = (v?: string | null): string =>
    String(v || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');

  const isFiniteCoordPair = (lat: unknown, lng: unknown): lat is number =>
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  type AgentGpsSubmissionStatus =
    | 'NOT_SUBMITTED'
    | 'PENDING_ADMIN_REVIEW'
    | 'VERIFIED'
    | 'REJECTED'
    | 'RECAPTURE_REQUIRED';

  const resolveAgentActiveAssignments = (agent: StoredAgentRecord): AgentAssignmentRecord[] => {
    return (electionStore.state.agentAssignments || []).filter(
      (asg) => asg.agentId === agent.id && asg.status === 'ACTIVE'
    );
  };

  const resolveAgentAssignedGpsUnits = (agent: StoredAgentRecord) => {
    const pollingUnits = electionStore.state.pollingUnits || [];
    const activeAssignments = resolveAgentActiveAssignments(agent);
    const effectiveToken = agent.token || agent.uniqueToken;
    const isAuthorizedAgent =
      agent.isActive !== false &&
      (agent.status === 'ACTIVE' || agent.status === 'VERIFIED' || agent.status === 'SUBMITTED');

    const matchedPairs: Array<{ pu: PollingUnitRecord; assignment: AgentAssignmentRecord | null }> = [];
    const seenPuIds = new Set<string>();

    for (const asg of activeAssignments) {
      const pu = pollingUnits.find(
        (p) => p.id === asg.pollingUnitId || (asg.pollingUnitId && normalizeCode(p.code) === normalizeCode(asg.pollingUnitId))
      );
      if (pu && !seenPuIds.has(pu.id)) {
        seenPuIds.add(pu.id);
        matchedPairs.push({ pu, assignment: asg });
      }
    }

    // Legacy fallback ONLY when an authorized agent has no agent_assignments rows yet:
    // match ONLY their exact assigned polling unit (never ward-wide).
    if (matchedPairs.length === 0 && isAuthorizedAgent) {
      const agentPuCode = normalizeCode(agent.pollingUnitCode);
      const agentPuName = normalizeText(agent.pollingUnitName);
      const agentWard = normalizeText(agent.ward || agent.wardName);
      const fallbackPu = pollingUnits.find((p) => {
        if (agentPuCode && normalizeCode(p.code) === agentPuCode) return true;
        if (agentPuName && normalizeText(p.name) === agentPuName) {
          return !agentWard || normalizeText(p.wardName) === agentWard;
        }
        return false;
      });
      if (fallbackPu && !seenPuIds.has(fallbackPu.id)) {
        seenPuIds.add(fallbackPu.id);
        matchedPairs.push({ pu: fallbackPu, assignment: null });
      }
    }

    const notifications = (electionStore.state.notifications || [])
      .filter(
        (n) =>
          n.recipientRole === 'AGENT' &&
          (n.recipientId === agent.id || (effectiveToken && n.recipientId === effectiveToken)) &&
          (n.category === 'GPS_REJECTED' || n.category === 'GPS_RECAPTURE_REQUIRED')
      )
      .sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));

    return matchedPairs.map(({ pu, assignment }) => {
      const hasCoords = isFiniteCoordPair(pu.latitude, pu.longitude);
      const isVerified = hasCoords && Boolean(pu.coordinateVerified);

      const puLogs = (electionStore.state.auditLogs || [])
        .filter((entry) => entry.entityType === 'polling_units' && entry.entityId === pu.id)
        .sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
      const latestSubmitLog = puLogs.find((e) => e.action === 'Agent GPS Coordinate Submission') || null;
      const latestReviewRejectLog =
        puLogs.find(
          (e) =>
            e.action === 'Polling Unit GPS Rejected' ||
            e.action === 'Polling Unit GPS Recapture Requested'
        ) || null;

      const matchedNotif =
        notifications.find(
          (n) =>
            n.message.includes(pu.code) ||
            n.message.includes(pu.name) ||
            n.message.includes(pu.id)
        ) || null;

      let accuracyMeters: number | null = null;
      if (latestSubmitLog?.details) {
        const accMatch = latestSubmitLog.details.match(/accuracy=([\d.]+)m/i);
        if (accMatch) {
          const parsedAcc = Number(accMatch[1]);
          if (Number.isFinite(parsedAcc)) accuracyMeters = parsedAcc;
        }
      }

      let rejectionReason: string | null = null;
      const extractReason = (text?: string | null) => {
        if (!text) return null;
        const m = text.match(/reason=([^|]+)/i);
        return m ? m[1].trim() : null;
      };

      const submitTs = latestSubmitLog ? Date.parse(latestSubmitLog.createdAt || '') : 0;
      const rejectTs = latestReviewRejectLog ? Date.parse(latestReviewRejectLog.createdAt || '') : 0;
      const notifTs = matchedNotif ? Date.parse(matchedNotif.createdAt || '') : 0;
      const hasNewerRejectOrRecapture =
        !hasCoords &&
        ((latestReviewRejectLog !== null && rejectTs >= submitTs) ||
          (matchedNotif !== null && notifTs >= submitTs));

      let gpsStatus: AgentGpsSubmissionStatus;
      if (isVerified) {
        gpsStatus = 'VERIFIED';
      } else if (hasCoords) {
        gpsStatus = 'PENDING_ADMIN_REVIEW';
      } else if (hasNewerRejectOrRecapture) {
        const useAuditAction =
          latestReviewRejectLog !== null && (matchedNotif === null || rejectTs >= notifTs);
        const isRecapture = useAuditAction
          ? latestReviewRejectLog!.action === 'Polling Unit GPS Recapture Requested'
          : matchedNotif?.category === 'GPS_RECAPTURE_REQUIRED';
        gpsStatus = isRecapture ? 'RECAPTURE_REQUIRED' : 'REJECTED';
        rejectionReason = useAuditAction
          ? extractReason(latestReviewRejectLog?.details) ||
            matchedNotif?.message ||
            'Admin requested updated GPS coordinates from the polling unit.'
          : matchedNotif?.message ||
            extractReason(latestReviewRejectLog?.details) ||
            'Admin requested updated GPS coordinates from the polling unit.';
      } else {
        gpsStatus = 'NOT_SUBMITTED';
      }

      return {
        pollingUnitId: pu.id,
        code: pu.code,
        name: pu.name,
        lgaId: pu.lgaId,
        lgaName: pu.lgaName,
        wardId: pu.wardId,
        wardName: pu.wardName,
        assignmentId: assignment?.id || null,
        assignmentStatus: assignment?.status || (isAuthorizedAgent ? 'ACTIVE' : String(agent.status || 'PENDING')),
        gpsStatus,
        latitude: hasCoords ? Number(pu.latitude) : null,
        longitude: hasCoords ? Number(pu.longitude) : null,
        coordinateVerified: isVerified,
        coordinateVerifiedAt: isVerified ? pu.coordinateVerifiedAt || null : null,
        coordinateSource: hasCoords ? pu.coordinateSource || null : null,
        lastSubmittedAt: latestSubmitLog?.createdAt || (hasCoords ? pu.updatedAt || null : null),
        accuracyMeters,
        rejectionReason,
        reviewedAt: latestReviewRejectLog?.createdAt || (isVerified ? pu.coordinateVerifiedAt || null : null),
      };
    });
  };

  const buildPollingUnitMapDataset = (includeSensitive: boolean) => {
    const pollingUnits = electionStore.state.pollingUnits || [];
    const agents = electionStore.state.agents || [];
    const assignments = electionStore.state.agentAssignments || [];
    const reports = electionStore.state.electionReports || [];
    const incidents = electionStore.state.electionIncidents || [];
    const idCards = electionStore.state.agentIdCards || [];

    const agentById = new Map<string, StoredAgentRecord>();
    for (const ag of agents) {
      agentById.set(ag.id, ag);
    }

    const cardByAgentId = new Map<string, AgentIdCardRecord>();
    for (const card of idCards) {
      const existing = cardByAgentId.get(card.agentId);
      if (!existing || String(card.updatedAt || '') >= String(existing.updatedAt || '')) {
        cardByAgentId.set(card.agentId, card);
      }
    }

    let assignedCount = 0;
    let unassignedCount = 0;
    let reportsSubmittedCount = 0;
    let reportsPendingCount = 0;
    let unitsWithIncidentsCount = 0;
    let criticalIncidentsCount = 0;
    let unitsWithCoordinatesCount = 0;
    let unitsWithVerifiedCoordinatesCount = 0;
    let missingCoordinatesCount = 0;

    const inactiveStatuses = new Set(['REVOKED', 'REJECTED', 'DEACTIVATED', 'ARCHIVED']);
    const activeAgentsCount = agents.filter((ag) => {
      const s = String(ag.status || '').toUpperCase();
      return ag.isActive !== false && (s === 'ACTIVE' || s === 'VERIFIED' || s === 'SUBMITTED');
    }).length;
    const pendingAgentsCount = agents.filter((ag) => {
      const s = String(ag.status || '').toUpperCase();
      return ag.isActive !== false && s === 'PENDING';
    }).length;

    const coordAuditByPuId = new Map<
      string,
      Array<{
        id: string;
        action: string;
        status: string;
        timestamp: string;
        actorRole: string;
        summary: string;
      }>
    >();
    if (includeSensitive) {
      for (const entry of electionStore.state.auditLogs || []) {
        if (entry.entityType !== 'polling_units' || !entry.entityId) continue;
        const arr = coordAuditByPuId.get(entry.entityId) || [];
        if (arr.length < 15) {
          arr.push({
            id: entry.id,
            action: entry.action,
            status: entry.status,
            timestamp: entry.createdAt,
            actorRole: entry.actorRole,
            summary: entry.details,
          });
          coordAuditByPuId.set(entry.entityId, arr);
        }
      }
    }

    const enrichedUnits = pollingUnits.map((pu) => {
      const puCode = normalizeCode(pu.code);
      const puNameNorm = normalizeText(pu.name);
      const puWardNorm = normalizeText(pu.wardName);

      // 1. Resolve assignment relationships for this PU strictly via ID/code
      const puAssignments = assignments.filter(
        (asg) => asg.pollingUnitId === pu.id || (puCode && normalizeCode(asg.pollingUnitId) === puCode)
      );
      const activeAssignment = puAssignments.find((asg) => asg.status === 'ACTIVE') || null;
      const latestAssignment =
        activeAssignment ||
        puAssignments.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] ||
        null;

      // 2. Resolve assigned agent (prefer active assignment's agent, else direct PU code/name match)
      let matchedAgent: StoredAgentRecord | null = null;
      if (activeAssignment) {
        const assignedAg = agentById.get(activeAssignment.agentId);
        if (assignedAg && !inactiveStatuses.has(String(assignedAg.status || '').toUpperCase())) {
          matchedAgent = assignedAg;
        }
      }
      if (!matchedAgent) {
        matchedAgent =
          agents.find((ag) => {
            if (inactiveStatuses.has(String(ag.status || '').toUpperCase())) return false;
            const agCode = normalizeCode(ag.pollingUnitCode);
            if (puCode && agCode && agCode === puCode) return true;
            if (!agCode && ag.pollingUnitName && normalizeText(ag.pollingUnitName) === puNameNorm) {
              const agWard = normalizeText(ag.ward || ag.wardName);
              return !agWard || !puWardNorm || agWard === puWardNorm;
            }
            return false;
          }) || null;
      }

      const matchedCard = matchedAgent ? cardByAgentId.get(matchedAgent.id) || null : null;

      // 3. Determine assignment status independently of report status
      const rawAgentStatus = matchedAgent ? String(matchedAgent.status || 'PENDING').toUpperCase() : null;
      const hasActiveOrPendingAgent = Boolean(matchedAgent);
      let assignmentStatus: 'ASSIGNED' | 'PENDING_ASSIGNMENT' | 'UNASSIGNED' | 'REASSIGNED' | 'SUSPENDED' | 'REVOKED' =
        'UNASSIGNED';
      if (matchedAgent) {
        if (rawAgentStatus === 'PENDING') {
          assignmentStatus = 'PENDING_ASSIGNMENT';
        } else if (rawAgentStatus === 'SUSPENDED') {
          assignmentStatus = 'SUSPENDED';
        } else {
          assignmentStatus = 'ASSIGNED';
        }
      } else if (latestAssignment) {
        if (latestAssignment.status === 'ACTIVE') assignmentStatus = 'ASSIGNED';
        else if (latestAssignment.status === 'REASSIGNED') assignmentStatus = 'REASSIGNED';
        else if (latestAssignment.status === 'SUSPENDED') assignmentStatus = 'SUSPENDED';
        else if (latestAssignment.status === 'REVOKED') assignmentStatus = 'REVOKED';
      }

      if (hasActiveOrPendingAgent && rawAgentStatus !== 'SUSPENDED') {
        assignedCount += 1;
      } else {
        unassignedCount += 1;
      }

      // 4. Match reports strictly to this PU (avoid misattributing after reassignment)
      const unitReports = reports
        .filter((r) => {
          const rCode = normalizeCode(r.pollingUnitCode);
          if (puCode && rCode) return rCode === puCode;
          if (!rCode && r.pollingUnitName && normalizeText(r.pollingUnitName) === puNameNorm) {
            const rWard = normalizeText(r.ward);
            return !rWard || !puWardNorm || rWard === puWardNorm;
          }
          return false;
        })
        .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));

      const latestReport = unitReports[0] || null;
      const reportVerification = latestReport
        ? String(latestReport.verificationStatus || 'PENDING').toUpperCase()
        : null;
      let reportSubmissionStatus: 'SUBMITTED' | 'VERIFIED' | 'REJECTED' | 'PENDING' = 'PENDING';
      if (latestReport) {
        if (reportVerification === 'VERIFIED') reportSubmissionStatus = 'VERIFIED';
        else if (reportVerification === 'REJECTED') reportSubmissionStatus = 'REJECTED';
        else reportSubmissionStatus = 'SUBMITTED';
      }
      if (reportSubmissionStatus === 'SUBMITTED' || reportSubmissionStatus === 'VERIFIED') {
        reportsSubmittedCount += 1;
      } else {
        reportsPendingCount += 1;
      }

      // 5. Match incidents strictly to this PU
      const unitIncidents = incidents
        .filter((inc) => {
          const iCode = normalizeCode(inc.pollingUnitCode);
          if (puCode && iCode) return iCode === puCode;
          if (!iCode && inc.pollingUnitName && normalizeText(inc.pollingUnitName) === puNameNorm) {
            const iWard = normalizeText(inc.ward);
            return !iWard || !puWardNorm || iWard === puWardNorm;
          }
          return false;
        })
        .sort((a, b) =>
          String(b.submittedAt || b.createdAt || '').localeCompare(String(a.submittedAt || a.createdAt || ''))
        );

      const openOrAckIncidents = unitIncidents.filter((inc) => inc.status !== 'RESOLVED');
      const hasCriticalOpen = openOrAckIncidents.some((inc) => {
        const sev = String(inc.severity || '').toLowerCase();
        return sev === 'critical' || sev === 'high';
      });
      const incidentStatus: 'CRITICAL' | 'OPEN' | 'RESOLVED' | 'NONE' =
        unitIncidents.length === 0
          ? 'NONE'
          : hasCriticalOpen
            ? 'CRITICAL'
            : openOrAckIncidents.length > 0
              ? 'OPEN'
              : 'RESOLVED';

      if (unitIncidents.length > 0) {
        unitsWithIncidentsCount += 1;
      }
      if (hasCriticalOpen) {
        criticalIncidentsCount += 1;
      }

      // 6. Coordinates strictly from database — NEVER fabricated
      const hasCoords = isFiniteCoordPair(pu.latitude, pu.longitude) && isFiniteCoordPair(pu.longitude, pu.latitude);
      const isCoordVerified = hasCoords && Boolean(pu.coordinateVerified);
      if (hasCoords) {
        unitsWithCoordinatesCount += 1;
        if (isCoordVerified) unitsWithVerifiedCoordinatesCount += 1;
      } else {
        missingCoordinatesCount += 1;
      }

      // 7. Compute display status from actual relationships without confusing agent vs report status
      let indicatorStatus: MapIndicatorStatus = 'MISSING_AGENT';
      if (hasCriticalOpen) {
        indicatorStatus = 'CRITICAL_INCIDENT';
      } else if (reportSubmissionStatus === 'SUBMITTED' || reportSubmissionStatus === 'VERIFIED') {
        indicatorStatus = 'SUBMITTED_REPORT';
      } else if (matchedAgent) {
        if (rawAgentStatus === 'PENDING') {
          indicatorStatus = 'PENDING_AGENT';
        } else if (rawAgentStatus === 'ACTIVE' || rawAgentStatus === 'VERIFIED' || rawAgentStatus === 'SUBMITTED') {
          indicatorStatus = 'ACTIVE_AGENT';
        } else {
          indicatorStatus = 'REPORT_PENDING';
        }
      } else if (activeAssignment) {
        indicatorStatus = 'REPORT_PENDING';
      } else {
        indicatorStatus = 'MISSING_AGENT';
      }

      const lastActivityTimestamp =
        latestReport?.submittedAt ||
        unitIncidents[0]?.submittedAt ||
        unitIncidents[0]?.createdAt ||
        matchedAgent?.updatedAt ||
        latestAssignment?.updatedAt ||
        pu.updatedAt ||
        null;

      const coordinateWorkflowStatus = classifyCoordinateWorkflowStatus(
        pu.latitude,
        pu.longitude,
        pu.coordinateVerified
      );

      const base = {
        id: pu.id,
        lgaId: pu.lgaId,
        wardId: pu.wardId,
        lgaName: pu.lgaName,
        wardName: pu.wardName,
        name: pu.name,
        code: pu.code,
        registeredVoters: Number(pu.registeredVoters || 0),
        // Public API strictly exposes ONLY verified coordinates; unverified coordinates stay admin-only.
        hasCoordinates: includeSensitive ? hasCoords : isCoordVerified,
        latitude: (includeSensitive ? hasCoords : isCoordVerified) ? Number(pu.latitude) : null,
        longitude: (includeSensitive ? hasCoords : isCoordVerified) ? Number(pu.longitude) : null,
        coordinateVerified: isCoordVerified,
        coordinateVerifiedAt: isCoordVerified ? pu.coordinateVerifiedAt || null : null,
        coordinateSource: (includeSensitive ? hasCoords : isCoordVerified) ? pu.coordinateSource || null : null,
        coordinateWorkflowStatus: includeSensitive
          ? coordinateWorkflowStatus
          : isCoordVerified
            ? 'VERIFIED'
            : 'NO_COORDINATES',
        agentStatus: rawAgentStatus,
        assignmentStatus,
        reportSubmissionStatus,
        incidentStatus,
        incidentCount: unitIncidents.length,
        openIncidentCount: openOrAckIncidents.length,
        reportsSubmittedCount: unitReports.length,
        lastActivityTimestamp,
        indicatorStatus,
      };

      if (!includeSensitive) {
        return {
          ...base,
          assignedAgent: null,
          latestReport: null,
          incidents: [],
          gpsHistory: [],
        };
      }

      return {
        ...base,
        assignedAgent: matchedAgent
          ? {
              id: matchedAgent.id,
              fullName: matchedAgent.fullName || matchedAgent.agentName || 'Assigned Agent',
              phone: matchedAgent.phone || '',
              status: rawAgentStatus || 'PENDING',
              idVerificationStatus:
                matchedCard?.verificationStatus || matchedAgent.idCardStatus || 'NOT_ENROLLED',
              cardNumber: matchedCard?.cardNumber || matchedAgent.idCardNumber || null,
            }
          : null,
        latestReport: latestReport
          ? {
              id: latestReport.id,
              totalValidVotes: Number(latestReport.totalValidVotes || 0),
              totalAccreditedVoters: Number(latestReport.totalAccreditedVoters || 0),
              danmajeVotes: Number(latestReport.danmajeVotes || 0),
              submittedAt: latestReport.submittedAt,
              verificationStatus: latestReport.verificationStatus || 'PENDING',
              evidenceVerifiedStatus: latestReport.evidenceVerifiedStatus || 'PENDING',
            }
          : null,
        incidents: unitIncidents.map((inc) => ({
          id: inc.id,
          category: inc.category || 'General Incident',
          severity: inc.severity || 'Medium',
          status: inc.status || 'OPEN',
          description: inc.description || '',
          submittedAt: inc.submittedAt || inc.createdAt || '',
        })),
        gpsHistory: coordAuditByPuId.get(pu.id) || [],
      };
    });

    const pendingVerificationCount = Math.max(0, unitsWithCoordinatesCount - unitsWithVerifiedCoordinatesCount);
    const coordinateCoveragePercent =
      pollingUnits.length > 0 ? Number(((unitsWithCoordinatesCount / pollingUnits.length) * 100).toFixed(1)) : 0;
    const verificationCompletionPercent =
      pollingUnits.length > 0
        ? Number(((unitsWithVerifiedCoordinatesCount / pollingUnits.length) * 100).toFixed(1))
        : 0;

    return {
      pollingUnits: enrichedUnits,
      stats: {
        totalPollingUnits: pollingUnits.length,
        assignedPollingUnits: assignedCount,
        unassignedPollingUnits: unassignedCount,
        activeAgentsCount,
        pendingAgentsCount,
        reportsSubmitted: reportsSubmittedCount,
        reportsPending: reportsPendingCount,
        pollingUnitsWithIncidents: unitsWithIncidentsCount,
        criticalIncidentsCount,
        unitsWithCoordinates: unitsWithCoordinatesCount,
        unitsWithVerifiedCoordinates: unitsWithVerifiedCoordinatesCount,
        pendingVerificationCount,
        missingCoordinatesCount,
        coordinateCoveragePercent,
        verificationCompletionPercent,
      },
      lgas: electionStore.state.lgas || [],
      wards: electionStore.state.wards || [],
      coordinateSchemaNote:
        'Coordinates are read strictly from existing public.polling_units columns (latitude, longitude, coordinate_verified, coordinate_verified_at, coordinate_source). Unverified coordinates are never exposed on the public map API.',
    };
  };

  // Authorized Admin Map Endpoint (includes agent details, ID verification, latest report, and incidents)
  app.get(
    '/api/admin/election/polling-units-map',
    requireAdminAuth({
      allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'],
    }),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        await ensureElectionFreshFromSupabase();
      } catch (err: any) {
        return res.status(503).json({
          error: err?.message || 'Unable to load polling unit map data from database.',
          code: 'DATABASE_UNAVAILABLE',
        });
      }
      return res.json(buildPollingUnitMapDataset(true));
    }
  );

  // Public Zero-PII Map Endpoint (NO agent names, phones, emails, ID cards, incident text, or unpublished votes)
  app.get('/api/election/polling-units-map-public', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await ensureElectionFreshFromSupabase();
    } catch (err: any) {
      return res.status(503).json({
        error: err?.message || 'Unable to load polling unit directory from database.',
        code: 'DATABASE_UNAVAILABLE',
      });
    }
    return res.json(buildPollingUnitMapDataset(false));
  });

  // Fail-closed Admin Coordinate Enrollment & Verification Endpoint (controlled workflow: NO_COORDINATES -> COORDINATES_SUBMITTED -> VERIFIED)
  const updatePollingUnitCoordinatesSchema = z.object({
    action: z
      .enum(['SAVE_UNVERIFIED', 'VERIFY', 'REVOKE_VERIFICATION', 'CLEAR', 'REJECT', 'REQUEST_RECAPTURE'])
      .optional(),
    latitude: z.union([z.number(), z.string(), z.null()]).optional(),
    longitude: z.union([z.number(), z.string(), z.null()]).optional(),
    verified: z.boolean().optional(),
    source: z.string().trim().max(120).optional(),
    reason: z.string().trim().max(400).optional(),
    clear: z.boolean().optional(),
  });

  app.put(
    '/api/admin/polling-units/:id/coordinates',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const puId = String(req.params.id || '').trim();
        if (!puId) {
          return res.status(400).json({ error: 'Polling unit ID is required.' });
        }
        const parsed = updatePollingUnitCoordinatesSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'Invalid coordinate payload.',
            details: parsed.error.flatten(),
          });
        }

        await ensureElectionFreshFromSupabase();
        const pu = electionStore.state.pollingUnits.find((p) => p.id === puId || p.code === puId);
        if (!pu) {
          return res.status(404).json({ error: 'Polling unit not found.' });
        }

        const previousSnapshot = {
          latitude: pu.latitude ?? null,
          longitude: pu.longitude ?? null,
          coordinateVerified: Boolean(pu.coordinateVerified),
          coordinateVerifiedAt: pu.coordinateVerifiedAt ?? null,
          coordinateSource: pu.coordinateSource ?? null,
        };

        const effectiveAction = parsed.data.clear
          ? 'CLEAR'
          : parsed.data.action
            ? parsed.data.action
            : parsed.data.verified === false
              ? 'SAVE_UNVERIFIED'
              : 'LEGACY_SAVE_VERIFIED';

        const nowIso = new Date().toISOString();
        let latNum: number | null = null;
        let lngNum: number | null = null;
        let verifiedFlag = false;
        let verifiedAt: string | null = null;
        let sourceText: string | null = null;
        let auditActionLabel = 'Polling Unit Coordinates Updated';
        const rejectReasonText = (parsed.data.reason || '').replace(/\|/g, '/').trim();

        const hasBodyLat = parsed.data.latitude !== undefined;
        const hasBodyLng = parsed.data.longitude !== undefined;

        if (effectiveAction === 'REJECT' || effectiveAction === 'REQUEST_RECAPTURE') {
          if (!rejectReasonText) {
            return res.status(400).json({
              error: 'A clear reason is required when rejecting GPS coordinates or requesting recapture.',
              code: 'REASON_REQUIRED',
            });
          }
          latNum = null;
          lngNum = null;
          verifiedFlag = false;
          verifiedAt = null;
          sourceText = null;
          auditActionLabel =
            effectiveAction === 'REQUEST_RECAPTURE'
              ? 'Polling Unit GPS Recapture Requested'
              : 'Polling Unit GPS Rejected';
        } else if (effectiveAction === 'CLEAR') {
          latNum = null;
          lngNum = null;
          verifiedFlag = false;
          verifiedAt = null;
          sourceText = null;
          auditActionLabel = 'Polling Unit Coordinates Cleared';
        } else if (effectiveAction === 'REVOKE_VERIFICATION') {
          const checkSourceLat = hasBodyLat ? parsed.data.latitude : pu.latitude;
          const checkSourceLng = hasBodyLng ? parsed.data.longitude : pu.longitude;
          const check = validateCoordinatePair(checkSourceLat, checkSourceLng);
          if (!check.valid || check.latitude === null || check.longitude === null) {
            return res.status(400).json({
              error: check.error || 'Polling unit has no valid coordinates to revoke verification for.',
              code: 'INVALID_COORDINATES',
            });
          }
          latNum = check.latitude;
          lngNum = check.longitude;
          verifiedFlag = false;
          verifiedAt = null;
          sourceText = parsed.data.source?.trim() || pu.coordinateSource || 'Manual Admin Entry';
          auditActionLabel = 'Polling Unit Coordinate Verification Revoked';
        } else if (effectiveAction === 'VERIFY') {
          const checkSourceLat = hasBodyLat || hasBodyLng ? parsed.data.latitude : pu.latitude;
          const checkSourceLng = hasBodyLat || hasBodyLng ? parsed.data.longitude : pu.longitude;
          const check = validateCoordinatePair(checkSourceLat, checkSourceLng);
          if (!check.valid || check.latitude === null || check.longitude === null) {
            return res.status(400).json({
              error: check.error || 'Verified coordinates require both valid latitude and longitude values.',
              code: 'INVALID_COORDINATES',
            });
          }
          latNum = check.latitude;
          lngNum = check.longitude;
          verifiedFlag = true;
          verifiedAt = nowIso;
          sourceText = parsed.data.source?.trim() || pu.coordinateSource || 'Admin Verified Entry';
          auditActionLabel = 'Polling Unit Coordinates Verified';
        } else if (effectiveAction === 'SAVE_UNVERIFIED') {
          const check = validateCoordinatePair(parsed.data.latitude, parsed.data.longitude);
          if (!check.valid || check.latitude === null || check.longitude === null) {
            return res.status(400).json({
              error: check.error || 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required.',
              code: 'INVALID_COORDINATES',
            });
          }
          latNum = check.latitude;
          lngNum = check.longitude;
          verifiedFlag = false;
          verifiedAt = null;
          sourceText = parsed.data.source?.trim() || 'Manual Admin Entry';
          auditActionLabel = 'Polling Unit Coordinates Submitted (Unverified)';
        } else {
          const check = validateCoordinatePair(parsed.data.latitude, parsed.data.longitude);
          if (!check.valid || check.latitude === null || check.longitude === null) {
            return res.status(400).json({
              error: check.error || 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required.',
              code: 'INVALID_COORDINATES',
            });
          }
          latNum = check.latitude;
          lngNum = check.longitude;
          verifiedFlag = parsed.data.verified !== false;
          verifiedAt = verifiedFlag ? nowIso : null;
          sourceText = parsed.data.source?.trim() || 'Admin Verified Entry';
          auditActionLabel = verifiedFlag
            ? 'Polling Unit Coordinates Verified'
            : 'Polling Unit Coordinates Submitted (Unverified)';
        }

        // Fail-closed: persist to PostgreSQL BEFORE mutating cached state.
        // Administrator identity is recorded strictly in server-side audit logs, NEVER in public.polling_units.
        if (isSupabaseDbReady()) {
          await updatePollingUnitCoordinatesInSupabase({
            id: pu.id,
            latitude: latNum,
            longitude: lngNum,
            coordinateVerified: verifiedFlag,
            coordinateVerifiedAt: verifiedAt,
            coordinateSource: sourceText,
          });
        }

        pu.latitude = latNum;
        pu.longitude = lngNum;
        pu.coordinateVerified = verifiedFlag;
        pu.coordinateVerifiedAt = verifiedAt;
        pu.coordinateSource = sourceText;
        pu.updatedAt = nowIso;
        electionStore.saveState();

        // Notify assigned agent(s) on rejection or recapture request so the reason shows cleanly in Agent Dashboard
        if (effectiveAction === 'REJECT' || effectiveAction === 'REQUEST_RECAPTURE') {
          const puCodeNorm = normalizeCode(pu.code);
          const assignedAgentIds = new Set(
            (electionStore.state.agentAssignments || [])
              .filter(
                (asg) =>
                  asg.status === 'ACTIVE' &&
                  (asg.pollingUnitId === pu.id || (puCodeNorm && normalizeCode(asg.pollingUnitId) === puCodeNorm))
              )
              .map((asg) => asg.agentId)
          );
          for (const ag of electionStore.state.agents || []) {
            if (
              ag.isActive !== false &&
              (ag.status === 'ACTIVE' || ag.status === 'VERIFIED' || ag.status === 'SUBMITTED') &&
              (assignedAgentIds.has(ag.id) || (puCodeNorm && normalizeCode(ag.pollingUnitCode) === puCodeNorm))
            ) {
              electionStore.pushNotification({
                recipientId: ag.id,
                recipientRole: 'AGENT',
                title:
                  effectiveAction === 'REQUEST_RECAPTURE'
                    ? `GPS Recapture Required — ${pu.name}`
                    : `GPS Submission Rejected — ${pu.name}`,
                message: `Polling Unit ${pu.name} (${pu.code}): ${rejectReasonText}`,
                category: effectiveAction === 'REQUEST_RECAPTURE' ? 'GPS_RECAPTURE_REQUIRED' : 'GPS_REJECTED',
              });
            }
          }
          await electionStore.flushSupabaseSyncs();
          await storageBackend.flushPendingWrites();
        }

        const outsideSokotoWarning =
          latNum !== null && lngNum !== null && isOutsideSokotoRegion(latNum, lngNum)
            ? 'Warning: coordinates appear outside the typical Sokoto State / Yabo-Shagari region. Please double-check latitude and longitude.'
            : null;

        const prevStr =
          previousSnapshot.latitude !== null && previousSnapshot.longitude !== null
            ? `${previousSnapshot.latitude}, ${previousSnapshot.longitude} (verified=${previousSnapshot.coordinateVerified})`
            : 'none';
        const nextStr =
          latNum !== null && lngNum !== null
            ? `${latNum}, ${lngNum} (verified=${verifiedFlag})`
            : 'none';

        electionStore.logAudit({
          actorEmail: req.adminSession!.email,
          actorRole: req.adminSession!.role,
          action: auditActionLabel,
          entityType: 'polling_units',
          entityId: pu.id,
          status: outsideSokotoWarning || effectiveAction === 'REJECT' || effectiveAction === 'REQUEST_RECAPTURE' ? 'WARNING' : 'SUCCESS',
          ip: authEngine.getClientIp(req),
          details: `PU ${pu.name} (${pu.code}) | action=${effectiveAction} | prev=${prevStr} | next=${nextStr} | source=${sourceText || 'none'}${rejectReasonText ? ` | reason=${rejectReasonText}` : ''} | ts=${nowIso}`,
        });

        authEngine.logEvent(
          req.adminSession!.email,
          req.adminSession!.role,
          auditActionLabel,
          'SUCCESS',
          authEngine.getClientIp(req),
          `PU ${pu.name} (${pu.code}) | prev=${prevStr} | next=${nextStr} | source=${sourceText || 'none'}`
        );

        return res.json({
          success: true,
          pollingUnit: {
            ...pu,
            coordinateWorkflowStatus: classifyCoordinateWorkflowStatus(
              pu.latitude,
              pu.longitude,
              pu.coordinateVerified
            ),
          },
          ...(outsideSokotoWarning ? { warning: outsideSokotoWarning } : {}),
        });
      } catch (err: any) {
        const statusCode =
          typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Failed to update polling unit coordinates.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }
    }
  );

  // Agent Assigned Polling Unit GPS Status Endpoint
  app.get('/api/agents/polling-units/gps', requireAgentAuth, async (req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const agent = (req as AgentReq).agentRecord!;
    const isAuthorized =
      agent.isActive !== false &&
      (agent.status === 'ACTIVE' || agent.status === 'VERIFIED' || agent.status === 'SUBMITTED');
    const activeAssignments = resolveAgentActiveAssignments(agent);
    const assignedPollingUnits = resolveAgentAssignedGpsUnits(agent);
    return res.json({
      agentStatus: agent.status || 'ACTIVE',
      canSubmitGps: isAuthorized,
      assignments: activeAssignments,
      assignedPollingUnits,
    });
  });

  // Agent GPS Coordinate Submission Endpoint (Restricted to authorized ACTIVE agents assigned to the polling unit)
  const agentGpsSubmitSchema = z.object({
    latitude: z.union([z.number(), z.string()]),
    longitude: z.union([z.number(), z.string()]),
    source: z.string().trim().max(120).optional(),
    accuracyMeters: z.number().finite().min(0).optional(),
    capturedAt: z.string().trim().max(64).optional(),
  });

  app.put(
    '/api/agents/polling-units/:id/gps',
    requireAgentAuth,
    async (req: express.Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const agentReq = req as AgentReq;
        const agent = agentReq.agentRecord!;
        if (
          agent.isActive === false ||
          (agent.status !== 'ACTIVE' && agent.status !== 'VERIFIED' && agent.status !== 'SUBMITTED')
        ) {
          return res.status(403).json({
            error: 'Only authorized active agents can submit polling unit GPS coordinates.',
            code: 'AGENT_NOT_ACTIVE',
          });
        }

        const puId = String(req.params.id || '').trim();
        if (!puId) {
          return res.status(400).json({ error: 'Polling unit ID is required.' });
        }

        await ensureElectionFreshFromSupabase();
        const pu = electionStore.state.pollingUnits.find((p) => p.id === puId || p.code === puId);
        if (!pu) {
          return res.status(404).json({ error: 'Polling unit not found.' });
        }

        // Strict ownership check: agent can ONLY submit for their own assigned polling unit(s) (never unassigned PUs or entire wards)
        const assignedList = resolveAgentAssignedGpsUnits(agent);
        const isAssignedToPu = assignedList.some((item) => item.pollingUnitId === pu.id);
        if (!isAssignedToPu) {
          return res.status(403).json({
            error: 'Access denied. You are not assigned to this polling unit.',
            code: 'POLLING_UNIT_NOT_ASSIGNED',
          });
        }

        const parsed = agentGpsSubmitSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            error: 'Invalid GPS coordinate payload.',
            details: parsed.error.flatten(),
          });
        }

        const check = validateCoordinatePair(parsed.data.latitude, parsed.data.longitude);
        if (!check.valid || check.latitude === null || check.longitude === null) {
          return res.status(400).json({
            error: check.error || 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required.',
            code: 'INVALID_COORDINATES',
          });
        }

        // Prevent agents from verifying or overwriting Admin-verified coordinates
        if (pu.coordinateVerified) {
          return res.status(403).json({
            error: 'This polling unit coordinate has already been verified by Admin and cannot be overwritten by agent submission.',
            code: 'COORDINATES_ALREADY_VERIFIED',
          });
        }

        const nowIso = new Date().toISOString();
        const capturedIso =
          parsed.data.capturedAt && !Number.isNaN(Date.parse(parsed.data.capturedAt))
            ? new Date(parsed.data.capturedAt).toISOString()
            : nowIso;
        const accLabel =
          typeof parsed.data.accuracyMeters === 'number' && Number.isFinite(parsed.data.accuracyMeters)
            ? `±${Math.round(parsed.data.accuracyMeters)}m`
            : null;
        const sourceText = (
          parsed.data.source?.trim() ||
          `Device GPS - Agent (${agent.fullName || agent.agentName || 'Assigned Agent'}${accLabel ? `, ${accLabel}` : ''})`
        ).slice(0, 120);

        if (isSupabaseDbReady()) {
          await updatePollingUnitCoordinatesInSupabase({
            id: pu.id,
            latitude: check.latitude,
            longitude: check.longitude,
            coordinateVerified: false,
            coordinateVerifiedAt: null,
            coordinateSource: sourceText,
          });
        }

        pu.latitude = check.latitude;
        pu.longitude = check.longitude;
        pu.coordinateVerified = false;
        pu.coordinateVerifiedAt = null;
        pu.coordinateSource = sourceText;
        pu.updatedAt = nowIso;
        electionStore.saveState();

        const outsideSokotoWarning = isOutsideSokotoRegion(check.latitude, check.longitude)
          ? 'Warning: captured coordinates appear outside the typical Sokoto State / Yabo-Shagari region.'
          : null;

        const detailMsg = `Agent ${agent.fullName || agent.agentName} (${agent.id}) submitted GPS for PU ${pu.name} (${pu.code}) | lat=${check.latitude} | lng=${check.longitude} | accuracy=${parsed.data.accuracyMeters ?? 'unknown'}m | capturedAt=${capturedIso} | source=${sourceText}`;

        electionStore.logAudit({
          actorEmail: agent.username || agent.authLoginEmail || agent.phone || agent.id,
          actorRole: 'Polling Unit Agent',
          action: 'Agent GPS Coordinate Submission',
          entityType: 'polling_units',
          entityId: pu.id,
          status: outsideSokotoWarning ? 'WARNING' : 'SUCCESS',
          ip: authEngine.getClientIp(req),
          details: detailMsg,
        });

        electionStore.pushNotification({
          recipientId: 'admin',
          recipientRole: 'ADMIN',
          title: `Agent GPS Submitted — ${pu.name}`,
          message: `${agent.fullName || agent.agentName} submitted GPS (${check.latitude}, ${check.longitude}${accLabel ? `, ${accLabel}` : ''}) for ${pu.name} (${pu.code}). Pending Admin verification.`,
          category: 'AGENT_GPS_SUBMISSION',
        });

        await electionStore.flushSupabaseSyncs();
        await storageBackend.flushPendingWrites();

        const refreshedUnit = resolveAgentAssignedGpsUnits(agent).find((item) => item.pollingUnitId === pu.id) || null;

        return res.json({
          success: true,
          message: 'GPS coordinates submitted successfully and queued for Admin review.',
          pollingUnit: {
            ...pu,
            coordinateWorkflowStatus: 'COORDINATES_SUBMITTED',
          },
          assignedPollingUnit: refreshedUnit,
          ...(outsideSokotoWarning ? { warning: outsideSokotoWarning } : {}),
        });
      } catch (err: any) {
        const statusCode =
          typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Failed to submit polling unit GPS coordinates.',
        });
      }
    }
  );

  // Admin Bulk CSV Export for Field GPS Collection
  app.get(
    '/api/admin/election/polling-units/coordinates/export-csv',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        await ensureElectionFreshFromSupabase();
        const lgaId = typeof req.query.lgaId === 'string' ? req.query.lgaId.trim() : '';
        const wardId = typeof req.query.wardId === 'string' ? req.query.wardId.trim() : '';
        const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';

        const filtered = (electionStore.state.pollingUnits || []).filter((pu) => {
          if (lgaId && lgaId !== 'All' && pu.lgaId !== lgaId && pu.lgaName.toLowerCase() !== lgaId.toLowerCase()) {
            return false;
          }
          if (wardId && wardId !== 'All' && pu.wardId !== wardId && pu.wardName.toLowerCase() !== wardId.toLowerCase()) {
            return false;
          }
          if (statusFilter && statusFilter !== 'ALL') {
            const st = classifyCoordinateWorkflowStatus(pu.latitude ?? null, pu.longitude ?? null, pu.coordinateVerified);
            if (st !== statusFilter) return false;
          }
          return true;
        });

        const csv = generatePollingUnitsCsv(
          filtered.map((pu) => ({
            id: pu.id,
            code: pu.code,
            lgaName: pu.lgaName,
            wardName: pu.wardName,
            name: pu.name,
            latitude: pu.latitude ?? null,
            longitude: pu.longitude ?? null,
            coordinateVerified: Boolean(pu.coordinateVerified),
            coordinateSource: pu.coordinateSource ?? null,
          }))
        );

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="polling-units-gps-collection.csv"');
        return res.send(csv);
      } catch (err: any) {
        return res.status(503).json({
          error: err instanceof Error ? err.message : 'Unable to export polling units CSV.',
        });
      }
    }
  );

  const csvImportBodySchema = z.object({
    csv: z.string().min(1, 'CSV content is required.').max(2_000_000, 'CSV payload is too large.'),
    defaultSource: z.string().trim().max(120).optional(),
    confirmOverwriteVerified: z.boolean().optional(),
  });

  // Admin Bulk CSV Import Preview (read-only validation, zero DB writes)
  app.post(
    '/api/admin/election/polling-units/coordinates/import-preview',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = csvImportBodySchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid CSV preview request.',
        });
      }
      try {
        await ensureElectionFreshFromSupabase();
        const refs = (electionStore.state.pollingUnits || []).map((pu) => ({
          id: pu.id,
          code: pu.code,
          lgaName: pu.lgaName,
          wardName: pu.wardName,
          name: pu.name,
          latitude: pu.latitude ?? null,
          longitude: pu.longitude ?? null,
          coordinateVerified: Boolean(pu.coordinateVerified),
          coordinateSource: pu.coordinateSource ?? null,
        }));
        const preview = parseAndValidateCoordinateCsv(
          parsed.data.csv,
          refs,
          parsed.data.defaultSource || 'CSV Field Import'
        );
        return res.json(preview);
      } catch (err: any) {
        return res.status(503).json({
          error: err instanceof Error ? err.message : 'Unable to validate CSV against database.',
        });
      }
    }
  );

  // Admin Bulk CSV Import Commit (ALWAYS imports as UNVERIFIED; blocks overwriting verified coords without explicit confirmation)
  app.post(
    '/api/admin/election/polling-units/coordinates/import-confirm',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = csvImportBodySchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid CSV import request.',
        });
      }
      try {
        await ensureElectionFreshFromSupabase();
        const pollingUnits = electionStore.state.pollingUnits || [];
        const refs = pollingUnits.map((pu) => ({
          id: pu.id,
          code: pu.code,
          lgaName: pu.lgaName,
          wardName: pu.wardName,
          name: pu.name,
          latitude: pu.latitude ?? null,
          longitude: pu.longitude ?? null,
          coordinateVerified: Boolean(pu.coordinateVerified),
          coordinateSource: pu.coordinateSource ?? null,
        }));

        const preview = parseAndValidateCoordinateCsv(
          parsed.data.csv,
          refs,
          parsed.data.defaultSource || 'CSV Field Import'
        );

        if (preview.errors.length > 0 && preview.validRows.length === 0) {
          return res.status(400).json({
            error: 'No valid rows found in CSV import.',
            code: 'CSV_VALIDATION_FAILED',
            preview,
          });
        }

        if (preview.overwriteVerifiedCount > 0 && parsed.data.confirmOverwriteVerified !== true) {
          return res.status(409).json({
            error: `${preview.overwriteVerifiedCount} row(s) would overwrite existing verified coordinates. Explicit administrator confirmation is required.`,
            code: 'OVERWRITE_VERIFIED_CONFIRMATION_REQUIRED',
            preview,
          });
        }

        const nowIso = new Date().toISOString();
        const importedIds: string[] = [];
        const failedRows: Array<{ pollingUnitId: string; code: string; reason: string }> = [];

        for (const item of preview.validRows) {
          const pu = pollingUnits.find((p) => p.id === item.pollingUnitId);
          if (!pu) {
            failedRows.push({
              pollingUnitId: item.pollingUnitId,
              code: item.code,
              reason: 'Polling unit record disappeared before save.',
            });
            continue;
          }
          try {
            // Imported coordinates are ALWAYS saved as UNVERIFIED (coordinate_verified = false, coordinate_verified_at = null).
            if (isSupabaseDbReady()) {
              await updatePollingUnitCoordinatesInSupabase({
                id: pu.id,
                latitude: item.newLatitude,
                longitude: item.newLongitude,
                coordinateVerified: false,
                coordinateVerifiedAt: null,
                coordinateSource: item.coordinateSource,
              });
            }
            const prevStr =
              pu.latitude !== null && pu.latitude !== undefined && pu.longitude !== null && pu.longitude !== undefined
                ? `${pu.latitude}, ${pu.longitude} (verified=${Boolean(pu.coordinateVerified)})`
                : 'none';
            pu.latitude = item.newLatitude;
            pu.longitude = item.newLongitude;
            pu.coordinateVerified = false;
            pu.coordinateVerifiedAt = null;
            pu.coordinateSource = item.coordinateSource;
            pu.updatedAt = nowIso;
            importedIds.push(pu.id);

            electionStore.logAudit({
              actorEmail: req.adminSession!.email,
              actorRole: req.adminSession!.role,
              action: item.overwritesVerified
                ? 'Polling Unit Coordinates Overwritten via CSV (Unverified)'
                : 'Polling Unit Coordinates Imported via CSV (Unverified)',
              entityType: 'polling_units',
              entityId: pu.id,
              status: item.regionWarning ? 'WARNING' : 'SUCCESS',
              ip: authEngine.getClientIp(req),
              details: `PU ${pu.name} (${pu.code}) | prev=${prevStr} | next=${item.newLatitude}, ${item.newLongitude} (verified=false) | source=${item.coordinateSource} | ts=${nowIso}`,
            });
          } catch (rowErr: any) {
            if (rowErr?.code === 'COORDINATE_COLUMNS_MISSING') {
              return res.status(409).json({
                error: rowErr.message,
                code: 'COORDINATE_COLUMNS_MISSING',
              });
            }
            failedRows.push({
              pollingUnitId: pu.id,
              code: pu.code,
              reason: rowErr instanceof Error ? rowErr.message : 'Database update failed.',
            });
          }
        }

        if (importedIds.length > 0) {
          electionStore.saveState();
          authEngine.logEvent(
            req.adminSession!.email,
            req.adminSession!.role,
            'Polling Unit GPS CSV Import',
            failedRows.length > 0 || preview.errors.length > 0 ? 'WARNING' : 'SUCCESS',
            authEngine.getClientIp(req),
            `Imported ${importedIds.length} coordinate row(s) as UNVERIFIED (${preview.errors.length} rejected, ${failedRows.length} failed, overwriteConfirmed=${Boolean(parsed.data.confirmOverwriteVerified)}).`
          );
        }

        return res.json({
          success: true,
          importedCount: importedIds.length,
          importedIds,
          rejectedCount: preview.errors.length,
          errors: preview.errors,
          failedRows,
          overwriteVerifiedCount: preview.overwriteVerifiedCount,
          stats: computeGpsCoverageStats(
            pollingUnits.map((pu) => ({
              latitude: pu.latitude ?? null,
              longitude: pu.longitude ?? null,
              coordinateVerified: Boolean(pu.coordinateVerified),
            }))
          ),
        });
      } catch (err: any) {
        const statusCode =
          typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'CSV import failed.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }
    }
  );

  // Admin-only Coordinate Audit Log Endpoint
  app.get(
    '/api/admin/election/polling-units/coordinates/audit',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager', 'News Editor'] }),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        await ensureElectionFreshFromSupabase();
        const logs = (electionStore.state.auditLogs || [])
          .filter((entry) => entry.entityType === 'polling_units')
          .slice(0, 100);
        return res.json({ auditLogs: logs });
      } catch (err: any) {
        return res.status(503).json({
          error: err instanceof Error ? err.message : 'Unable to load coordinate audit logs.',
        });
      }
    }
  );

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

    let matched: StoredAgentRecord | undefined;
    if (idParam) {
      // Strictly resolve by primary unique agent_id first — NEVER match another agent by tokenParam!
      matched = electionStore.state.agents.find((a) => a.id === idParam);
      if (!matched) {
        return res.status(404).json({
          valid: false,
          error: 'No accredited party agent card matches this agent ID.',
        });
      }
      if (tokenParam) {
        const ownCard = electionStore.state.agentIdCards.find((c) => c.agentId === matched!.id);
        const tokenMatchesThisAgent =
          matched.token === tokenParam ||
          matched.uniqueToken === tokenParam ||
          matched.idCardNumber === tokenParam ||
          (ownCard &&
            (ownCard.qrVerificationToken === tokenParam || ownCard.cardNumber === tokenParam));
        if (!tokenMatchesThisAgent) {
          return res.status(409).json({
            valid: false,
            code: 'QR_IDENTITY_MISMATCH',
            error:
              'QR verification token does not match the specified agent ID. This QR code may be corrupted or mismatched.',
          });
        }
      }
    } else {
      // Token-only lookup: search agent tokens directly, or uniquely bound agentIdCards
      matched = electionStore.state.agents.find(
        (a) =>
          a.token === tokenParam ||
          a.uniqueToken === tokenParam ||
          a.idCardNumber === tokenParam
      );
      if (!matched) {
        const matchedCard = electionStore.state.agentIdCards.find(
          (c) => c.qrVerificationToken === tokenParam || c.cardNumber === tokenParam
        );
        if (matchedCard?.agentId) {
          matched = electionStore.state.agents.find((a) => a.id === matchedCard.agentId);
        }
      }
    }

    if (!matched) {
      return res.status(404).json({
        valid: false,
        error: 'No accredited party agent card matches this QR verification signature.',
      });
    }

    // Strictly match ID card where card.agentId === matched.id
    const card = electionStore.state.agentIdCards.find((c) => c.agentId === matched.id);
    const activeAssignment = electionStore.state.agentAssignments.find(
      (asg) => asg.agentId === matched.id && asg.status === 'ACTIVE'
    );
    const assignedPu = activeAssignment
      ? electionStore.state.pollingUnits.find((pu) => pu.id === activeAssignment.pollingUnitId)
      : undefined;
    const assignedWard = activeAssignment
      ? electionStore.state.wards.find((w) => w.id === activeAssignment.wardId)
      : undefined;
    const assignedLga = activeAssignment
      ? electionStore.state.lgas.find((l) => l.id === activeAssignment.lgaId)
      : undefined;

    const isRevoked =
      matched.status === 'REVOKED' ||
      matched.status === 'SUSPENDED' ||
      matched.status === 'REJECTED' ||
      matched.status === 'DEACTIVATED' ||
      matched.status === 'ARCHIVED' ||
      matched.isActive === false;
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

    const canonicalCardNumber = buildUniqueAgentCardNumber(
      {
        id: matched.id,
        localGovernment: assignedLga?.name || matched.localGovernment,
        idCardNumber: matched.idCardNumber || card?.cardNumber,
      },
      electionStore.state.agents,
      electionStore.state.agentIdCards
    );

    const sigParam = String(req.query.sig || '').trim();
    const expParam = req.query.exp !== undefined ? String(req.query.exp).trim() : '';
    const effectiveQrToken = tokenParam || matched.token || matched.uniqueToken || card?.qrVerificationToken || '';
    const sigCheck = verifyAgentQrSignature({
      agentId: matched.id,
      token: effectiveQrToken,
      cardNumber: canonicalCardNumber,
      sig: sigParam,
      exp: expParam,
    });

    if (sigCheck.state === 'INVALID') {
      electionStore.logAudit({
        actorEmail: 'QR Verifier',
        actorRole: 'Public',
        action: 'QR Signature Tamper Rejected',
        entityType: 'agent_id_card',
        entityId: matched.id,
        status: 'BLOCKED',
        ip,
        details: `Invalid HMAC-SHA256 QR signature detected for ${matched.id}.`,
      });
      return res.status(409).json({
        valid: false,
        code: 'QR_SIGNATURE_INVALID',
        signatureVerified: false,
        signatureMode: 'INVALID_HMAC',
        error: 'Cryptographic QR signature check failed. This ID badge QR may have been altered or counterfeited.',
      });
    }

    if (sigCheck.state === 'EXPIRED') {
      return res.status(410).json({
        valid: false,
        code: 'QR_SIGNATURE_EXPIRED',
        signatureVerified: false,
        signatureMode: 'EXPIRED_HMAC',
        error: 'This signed QR credential has expired. Ask the agent to refresh or reissue their official digital ID card.',
      });
    }

    const signatureVerified = sigCheck.state === 'VALID';
    const signatureMode = signatureVerified ? 'HMAC_SHA256' : 'LEGACY_DB_TOKEN';

    // Strictly non-PII public response derived canonically from matched.id
    return res.json({
      valid: isValid,
      agentId: matched.id,
      verificationStatus: effectiveStatus,
      accountStatus: matched.status || 'PENDING',
      cardNumber: canonicalCardNumber,
      agentDisplayName: matched.fullName || matched.agentName,
      partyName: matched.partyName || 'ADC',
      designation: matched.designation || 'Polling Unit Agent',
      localGovernment: assignedLga?.name || matched.localGovernment,
      ward: assignedWard?.name || matched.ward || matched.wardName || '',
      pollingUnitName: assignedPu?.name || matched.pollingUnitName,
      pollingUnitCode: assignedPu?.code || matched.pollingUnitCode || '',
      passportPhotoUrl: isValid ? matched.passportPhotoUrl || '' : '',
      issueDate: matched.idCardReviewedAt || card?.issueDate || matched.createdAt || '2026-10-18',
      expiryDate: card?.expiryDate || '31 Dec 2027',
      signatureVerified,
      signatureMode,
      ...(sigCheck.state === 'VALID' ? { signatureExpiresAt: new Date(sigCheck.exp * 1000).toISOString() } : {}),
      checkedAt: new Date().toISOString(),
    });
  });

  // 3. Public Agent Registration (Username + Email + Supabase Auth, Pending Admin Review)
  app.post('/api/agents/register', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-register', 10, 15 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many registration requests. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
    }

    try {
      await ensureElectionFreshFromSupabase();
    } catch (err: any) {
      return res.status(503).json({
        error: err?.message || 'Unable to load election catalog from database.',
        code: 'DATABASE_UNAVAILABLE',
      });
    }
    if (storageBackend.isRemoteEnabled()) {
      await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    }

    const parsed = agentSelfRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const d = parsed.data;
    const wardHierarchyCheck = resolveCanonicalWard(
      {
        lgaId: d.lgaId,
        localGovernment: d.localGovernment,
        wardId: d.wardId,
        ward: d.ward,
      },
      electionStore.state.lgas,
      electionStore.state.wards
    );
    if (!wardHierarchyCheck.ok) {
      return res.status(wardHierarchyCheck.status).json({
        error: wardHierarchyCheck.error,
        code: wardHierarchyCheck.code,
      });
    }

    const submittedPollingUnitId = d.pollingUnitId?.trim() || '';
    if (!submittedPollingUnitId) {
      return res.status(400).json({
        error: `Please select an official polling unit from the database dropdown for ${wardHierarchyCheck.ward.name}. Manual polling unit entry is not permitted.`,
        code: 'POLLING_UNIT_SELECTION_REQUIRED',
      });
    }

    const puCheck = resolveCanonicalPollingUnit(
      {
        pollingUnitId: submittedPollingUnitId,
        lgaId: wardHierarchyCheck.lga.id,
        localGovernment: wardHierarchyCheck.lga.name,
        wardId: wardHierarchyCheck.ward.id,
        ward: wardHierarchyCheck.ward.name,
        pollingUnitName: d.pollingUnitName,
        pollingUnitCode: d.pollingUnitCode || undefined,
      },
      electionStore.state.lgas,
      electionStore.state.wards,
      electionStore.state.pollingUnits
    );
    if (!puCheck.ok) {
      return res.status(puCheck.status).json({ error: puCheck.error, code: puCheck.code });
    }
    const resolvedPuRecord: PollingUnitRecord = puCheck.pollingUnit;

    const normUsername = d.username.trim().toLowerCase();
    const normEmail = d.email.trim().toLowerCase();
    const normPhone = (d.phone || '').replace(/\D/g, '').slice(-10);

    const duplicateUsername = electionStore.state.agents.find(
      (a) => (a.username || '').trim().toLowerCase() === normUsername
    );
    if (duplicateUsername) {
      return res.status(409).json({
        error: 'That username is already taken. Please choose a different unique username.',
        code: 'USERNAME_TAKEN',
      });
    }

    const adminEmails = new Set(authEngine.listUsers().map((u) => u.email.trim().toLowerCase()));
    const duplicateEmail =
      adminEmails.has(normEmail) ||
      electionStore.state.agents.some(
        (a) =>
          (a.email || '').trim().toLowerCase() === normEmail ||
          (a.authLoginEmail || '').trim().toLowerCase() === normEmail
      );
    if (duplicateEmail) {
      return res.status(409).json({
        error: 'An account with this email address already exists. Please sign in or use Forgot Password.',
        code: 'EMAIL_TAKEN',
      });
    }

    if (normPhone.length >= 7) {
      const duplicatePhone = electionStore.state.agents.find(
        (a) => (a.phone || '').replace(/\D/g, '').slice(-10) === normPhone
      );
      if (duplicatePhone) {
        return res.status(409).json({
          error: 'An agent account with this phone number already exists.',
          code: 'PHONE_TAKEN',
        });
      }
    }

    const plainPassword = normalizeCredentialInput(d.password);
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(plainPassword, salt);
    const nowDisplay = new Date().toLocaleString();
    const nowIso = new Date().toISOString();
    const id = `ag-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const internalToken = generateUniqueAgentToken(normUsername, electionStore.state.agents);

    let ownerUid: string | undefined;
    let supabaseSession: Awaited<ReturnType<typeof supabaseAuthSignInPassword>> = null;
    if (isSupabaseAdminConfigured()) {
      const authCreated = await supabaseAdminCreateAuthUserStrict({
        email: normEmail,
        password: plainPassword,
        fullName: d.fullName,
        role: 'ELECTION_AGENT',
      });
      if (!authCreated.ok) {
        return res.status(authCreated.exists ? 409 : 502).json({
          error: authCreated.error,
          code: authCreated.exists ? 'AUTH_EMAIL_EXISTS' : 'AUTH_CREATE_FAILED',
        });
      }
      ownerUid = authCreated.id;
      supabaseSession = await supabaseAuthSignInPassword(normEmail, plainPassword);
    }

    const activeElection =
      electionStore.state.elections.find((e) => e.status === 'ACTIVE') ||
      electionStore.state.elections[0] ||
      null;

    const newAgent: StoredAgentRecord = {
      id,
      uniqueToken: internalToken,
      token: internalToken,
      username: normUsername,
      password: '',
      passwordHash,
      passwordSalt: salt,
      passwordUpdatedAt: nowIso,
      ownerUid,
      agentName: d.fullName,
      fullName: d.fullName,
      gender: d.gender,
      phone: (d.phone || '').trim(),
      email: normEmail,
      authLoginEmail: normEmail,
      localGovernment: wardHierarchyCheck.lga.name,
      ward: wardHierarchyCheck.ward.name,
      wardName: wardHierarchyCheck.ward.name,
      pollingUnitName: resolvedPuRecord.name,
      pollingUnitCode: resolvedPuRecord.code,
      partyName: (d.partyName || 'ADC').toUpperCase(),
      designation: d.designation || 'Polling Unit Agent',
      residentialAddress: d.residentialAddress,
      status: 'PENDING',
      isUsed: false,
      idCardStatus: 'NOT_ENROLLED',
      ...(activeElection ? { electionId: activeElection.id } : {}),
      createdAt: nowDisplay,
      updatedAt: nowIso,
    };

    // IMPORTANT: Public self-registration MUST NOT create an agent_assignments row
    // or synthesize a polling_unit_id. Admins verify and assign a real polling_units.id on approval.
    try {
      await syncAgentToSupabase(newAgent);
      await electionStore.flushSupabaseSyncs();
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to persist agent registration to PostgreSQL.',
      });
    }

    electionStore.state.agents.unshift(newAgent);
    electionStore.saveState();

    electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: 'New Agent Registration Application',
      message: `${d.fullName} (@${normUsername}) applied for ${resolvedPuRecord.name} (${wardHierarchyCheck.ward.name}, ${wardHierarchyCheck.lga.name}) and awaits Admin review.`,
      category: 'AGENT_REGISTRATION',
    });

    electionStore.logAudit({
      actorEmail: normEmail,
      actorRole: 'Agent',
      action: 'Agent Registration Application Submitted',
      entityType: 'agent',
      entityId: id,
      status: 'SUCCESS',
      ip,
      details: `Registered ${d.fullName} (@${normUsername}) as PENDING for ${resolvedPuRecord.name} (${resolvedPuRecord.code}, no assignment created until admin review).`,
    });

    const { token: sessionToken } = electionStore.createAgentSession(newAgent, ip);
    await storageBackend.flushPendingWrites();
    setAgentCookie(res, sessionToken, req);

    void dispatchEmailNotification({
      event: 'AGENT_REGISTERED',
      subject: `New Agent Registration: ${d.fullName}`,
      heading: 'New Agent Registration Submitted',
      intro: `${d.fullName} (@${normUsername}) registered as a polling unit agent and awaits administrator review.`,
      summary: `New agent registration: ${d.fullName} for ${resolvedPuRecord.name}`,
      severity: 'info',
      dedupeKey: `agent-register:${id}`,
      recipientEmails: normEmail ? [normEmail] : undefined,
      details: [
        { label: 'Agent Name', value: d.fullName },
        { label: 'Username', value: `@${normUsername}` },
        { label: 'Email', value: normEmail },
        { label: 'Requested Polling Unit', value: `${resolvedPuRecord.name} (${resolvedPuRecord.code})` },
        { label: 'Ward / LGA', value: `${wardHierarchyCheck.ward.name} · ${wardHierarchyCheck.lga.name}` },
        { label: 'Status', value: 'PENDING (Awaiting Admin Review)' },
      ],
    }).catch(() => undefined);

    return res.status(201).json({
      agentToken: sessionToken,
      message:
        'Registration submitted successfully. Your account status is PENDING and awaits Admin review and official polling-unit assignment.',
      agent: electionStore.sanitizeAgentForClient(newAgent),
      supabaseSession,
      reports: [],
      incidents: [],
      notifications: [],
    });
  });

  // 4. Agent Secure Login (Username or Email + Password via Supabase Auth)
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

    const rawIdentifier = normalizeCredentialInput(parsed.data.identifier);
    const rawPassword = normalizeCredentialInput(parsed.data.password);
    const normLower = rawIdentifier.toLowerCase();
    const normAlpha = normLower.replace(/[^a-z0-9]/g, '');

    // Match order: (1) exact username, (2) exact email, (3) legacy token/uniqueToken (for pre-existing records)
    let matched =
      electionStore.state.agents.find((ag) => (ag.username || '').trim().toLowerCase() === normLower) || null;

    if (!matched && normLower.includes('@')) {
      matched =
        electionStore.state.agents.find(
          (ag) =>
            (ag.email || '').trim().toLowerCase() === normLower ||
            (ag.authLoginEmail || '').trim().toLowerCase() === normLower
        ) || null;
    }

    if (!matched && normAlpha) {
      matched =
        electionStore.state.agents.find((ag) => {
          const t1 = (ag.uniqueToken || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const t2 = (ag.token || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          return t1 === normAlpha || t2 === normAlpha;
        }) || null;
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
        details: `Unknown username or email attempted login: ${rawIdentifier}.`,
      });
      return res.status(401).json({
        error: 'Invalid username/email or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    if (matched.status === 'DEACTIVATED' || matched.status === 'ARCHIVED' || matched.isActive === false) {
      const isArchived = matched.status === 'ARCHIVED';
      return res.status(403).json({
        error: isArchived
          ? 'Your agent account is currently ARCHIVED, but your original identity, registration details, and history remain preserved. Please contact an Administrator to reactivate your account — do not register again.'
          : 'Your agent account is currently DEACTIVATED, but your original identity, registration details, and history remain preserved. Please contact an Administrator to reactivate your account — do not register again.',
        code: isArchived ? 'AGENT_ARCHIVED' : 'AGENT_DEACTIVATED',
        accountPreserved: true,
        agentId: matched.id,
      });
    }

    if (matched.status === 'REVOKED' || matched.status === 'SUSPENDED') {
      return res.status(403).json({
        error: `This Agent Account is currently ${matched.status}. Contact Central Command to reactivate access.`,
        code: 'AGENT_SUSPENDED',
      });
    }

    if (matched.status === 'REJECTED') {
      return res.status(403).json({
        error: matched.approvalNotes
          ? `Your registration application was rejected: ${matched.approvalNotes}`
          : 'Your registration application was rejected by the administrator.',
        code: 'AGENT_REJECTED',
      });
    }

    let supabaseSession: Awaited<ReturnType<typeof supabaseAuthSignInPassword>> = null;
    const authEmail = (matched.authLoginEmail || matched.email || '').trim().toLowerCase();
    if (isSupabaseConfigured() && authEmail) {
      supabaseSession = await supabaseAuthSignInPassword(authEmail, rawPassword);
    }

    const localPwdValid =
      (matched.passwordHash && matched.passwordSalt
        ? verifyPasswordHash(rawPassword, matched.passwordSalt, matched.passwordHash)
        : false) ||
      Boolean(matched.password && matched.password === rawPassword);

    if (!supabaseSession && !localPwdValid) {
      electionStore.logAudit({
        actorEmail: matched.username || matched.email || matched.id,
        actorRole: 'Agent',
        action: 'Agent Login Failed',
        entityType: 'agent',
        entityId: matched.id,
        status: 'WARNING',
        ip,
        details: 'Incorrect password entered for agent account.',
      });
      return res.status(401).json({
        error: 'Invalid username/email or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    if (supabaseSession && !localPwdValid) {
      const salt = crypto.randomBytes(16).toString('hex');
      matched.passwordSalt = salt;
      matched.passwordHash = hashPassword(rawPassword, salt);
      matched.passwordUpdatedAt = new Date().toISOString();
    }

    if (!supabaseSession && localPwdValid && isSupabaseAdminConfigured()) {
      supabaseSession = await provisionAgentSupabaseSession(matched, rawPassword);
    }

    // Enforce RFC 6238 TOTP 2FA if this agent has opted in and confirmed enrollment
    const totpStatus = await getAgentTotpStatus(matched.id).catch(() => ({
      enabled: false,
      pendingSetup: false,
      enabledAt: null,
    }));
    if (totpStatus.enabled) {
      const providedCode = String(parsed.data.totpCode || '').replace(/\D/g, '');
      if (!providedCode) {
        const challengeToken = createAgentTotpChallengeToken(matched.id);
        return res.json({
          requiresTotp: true,
          challengeToken,
          expiresInSeconds: 300,
          message: 'Enter the 6-digit code from your authenticator app to complete sign-in.',
        });
      }
      const totpCheck = await verifyAgentLoginTotp({ agentId: matched.id, code: providedCode });
      if (!totpCheck.ok) {
        electionStore.logAudit({
          actorEmail: matched.username || matched.email || matched.id,
          actorRole: 'Agent',
          action: 'Agent 2FA Verification Failed',
          entityType: 'agent',
          entityId: matched.id,
          status: 'WARNING',
          ip,
          details: 'Invalid 6-digit authenticator code provided during agent sign-in.',
        });
        return res.status(401).json({
          error: totpCheck.error || 'Invalid 6-digit authenticator code.',
          code: 'INVALID_TOTP_CODE',
        });
      }
    }

    matched.lastLoginAt = new Date().toISOString();
    const { token: sessionToken } = electionStore.createAgentSession(matched, ip);
    await syncAgentToSupabase(matched).catch((err) => {
      console.warn('Supabase agent login timestamp sync warning:', err instanceof Error ? err.message : err);
    });
    await electionStore.flushSupabaseSyncs();
    await storageBackend.flushPendingWrites();
    setAgentCookie(res, sessionToken, req);

    electionStore.logAudit({
      actorEmail: matched.username || matched.email || matched.id,
      actorRole: 'Agent',
      action: 'Agent Login Successful',
      entityType: 'agent',
      entityId: matched.id,
      status: 'SUCCESS',
      ip,
      details: `Authenticated Polling Unit Agent for ${matched.pollingUnitName}${totpStatus.enabled ? ' (2FA verified)' : ''}.`,
    });

    const effectiveToken = matched.token || matched.uniqueToken;
    const reports = electionStore.state.electionReports.filter((r) => {
      const repAgentId = (r as unknown as { agentId?: string }).agentId;
      return (
        repAgentId === matched.id ||
        r.linkId === effectiveToken ||
        r.linkId === matched.id ||
        r.linkId === matched.token
      );
    });
    const incidents = electionStore.state.electionIncidents
      .filter((i) => i.agentId === matched.id || i.linkId === effectiveToken)
      .map((i) => {
        const dec = decryptIncidentDescription(i.description);
        return { ...i, description: dec.text, isEncryptedAtRest: dec.encryptedAtRest };
      });
    const notifications = electionStore.state.notifications.filter(
      (n) => n.recipientRole === 'AGENT' && (n.recipientId === matched.id || n.recipientId === effectiveToken)
    );
    const activeAssignments = resolveAgentActiveAssignments(matched);
    const activeAssignment = activeAssignments[0] || null;
    const assignedPollingUnits = resolveAgentAssignedGpsUnits(matched);

    return res.json({
      agentToken: sessionToken,
      agent: electionStore.sanitizeAgentForClient(matched),
      assignment: activeAssignment,
      assignments: activeAssignments,
      assignedPollingUnits,
      supabaseSession,
      reports,
      incidents,
      notifications,
      totpEnabled: totpStatus.enabled,
    });
  });

  // 4b. Agent Forgot Password (sends single-use reset link to registered email via Portal Email / Supabase Auth)
  app.post('/api/agents/forgot-password', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-forgot', 10, 15 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many password reset requests. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
    }

    const parsed = agentForgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    await ensureElectionFreshFromSupabase().catch(() => undefined);
    if (storageBackend.isRemoteEnabled()) {
      await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    }

    const identifier = normalizeCredentialInput(parsed.data.identifier).toLowerCase();
    let matched =
      electionStore.state.agents.find((a) => (a.username || '').trim().toLowerCase() === identifier) || null;
    if (!matched && identifier.includes('@')) {
      matched =
        electionStore.state.agents.find(
          (a) =>
            (a.email || '').trim().toLowerCase() === identifier ||
            (a.authLoginEmail || '').trim().toLowerCase() === identifier
        ) || null;
    }

    const rawCandidateEmail = matched
      ? (matched.email || matched.authLoginEmail || '').trim().toLowerCase()
      : '';
    const hasDeliverableEmail =
      Boolean(rawCandidateEmail) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawCandidateEmail) &&
      !rawCandidateEmail.endsWith('.local');

    const isAccountBlocked =
      !matched ||
      matched.isActive === false ||
      matched.status === 'REVOKED' ||
      matched.status === 'REJECTED' ||
      matched.status === 'DEACTIVATED' ||
      matched.status === 'ARCHIVED';

    if (matched && !isAccountBlocked && hasDeliverableEmail) {
      const origin = resolveSafePortalOrigin(req);
      let deliveredVia = 'none';

      const resetToken = signStatelessPayload({
        purpose: 'agent_pw_reset',
        v: 1,
        aid: matched.id,
        email: rawCandidateEmail,
        pwFp: computeAgentPasswordFingerprint(matched),
        iat: Date.now(),
        exp: Date.now() + 30 * 60 * 1000,
      });
      const resetUrl = `${origin}/agentportal?reset_token=${encodeURIComponent(resetToken)}`;

      if (getEffectiveEmailProvider()) {
        const delivery = await dispatchEmailNotification({
          event: 'AGENT_PASSWORD_RESET',
          subject: 'Password Reset Link — Danmajen Yabo Election Agent Portal',
          heading: 'Reset Your Election Agent Password',
          intro: `We received a request to reset the password for your Election Agent account (@${matched.username || matched.token || 'agent'}). Click the button below to choose a new password. This link expires in 30 minutes and can only be used once.`,
          summary: `Password reset link sent to registered email for agent @${matched.username || matched.id}.`,
          details: [
            { label: 'Agent Name', value: matched.fullName || matched.agentName || 'Polling Unit Agent' },
            { label: 'Username', value: matched.username ? `@${matched.username}` : 'N/A' },
            { label: 'Validity', value: '30 minutes (Single-use link)' },
          ],
          recipientEmails: [rawCandidateEmail],
          includeAdmins: false,
          ctaLabel: 'Reset My Password',
          ctaUrl: resetUrl,
          severity: 'info',
        });
        if (delivery.status === 'SENT') {
          deliveredVia = delivery.provider || 'portal-email';
        }
      }

      if (deliveredVia === 'none' && isSupabaseConfigured()) {
        const supaSent = await supabaseSendPasswordRecoveryEmail(rawCandidateEmail, `${origin}/agentportal`);
        if (supaSent) {
          deliveredVia = 'supabase-auth';
        }
      }

      electionStore.logAudit({
        actorEmail: rawCandidateEmail,
        actorRole: 'Agent',
        action: 'Agent Password Reset Requested',
        entityType: 'agent',
        entityId: matched.id,
        status: deliveredVia !== 'none' ? 'SUCCESS' : 'WARNING',
        ip,
        details: `delivery=${deliveredVia} | username=${matched.username || 'none'}`,
      });
    }

    return res.json({
      success: true,
      message: 'If an account matches that username or email, a password reset link has been sent to the registered email address.',
    });
  });

  // 4c. Agent Confirm Password Reset (supports signed portal ?reset_token= link AND Supabase recovery #access_token=)
  app.post('/api/agents/reset-password', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-reset-confirm', 15, 15 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many password reset attempts. Try again in ${rate.retryAfterSeconds} seconds.`,
      });
    }

    const parsed = agentResetPasswordConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    await ensureElectionFreshFromSupabase().catch(() => undefined);
    if (storageBackend.isRemoteEnabled()) {
      await storageBackend.refreshStateNow('election-store.json').catch(() => false);
    }

    const rawResetToken = (parsed.data.resetToken || parsed.data.accessToken || '').trim();
    let updatedIdx = -1;

    if (rawResetToken.startsWith('s1.')) {
      const claims = verifyStatelessPayload<{
        purpose?: string;
        v?: number;
        aid?: string;
        email?: string;
        pwFp?: string;
        exp?: number;
      }>(rawResetToken);

      if (
        !claims ||
        claims.purpose !== 'agent_pw_reset' ||
        claims.v !== 1 ||
        !claims.aid ||
        !claims.email ||
        !claims.pwFp ||
        typeof claims.exp !== 'number' ||
        claims.exp <= Date.now()
      ) {
        return res.status(401).json({
          error: 'Invalid or expired password reset link. Please request a new reset link.',
          code: 'INVALID_OR_EXPIRED_RESET_LINK',
        });
      }

      const idx = electionStore.state.agents.findIndex((a) => a.id === claims.aid);
      const agent = idx >= 0 ? electionStore.state.agents[idx] : null;
      const agentEmail = (agent?.email || agent?.authLoginEmail || '').trim().toLowerCase();
      const isBlocked =
        !agent ||
        agent.isActive === false ||
        agent.status === 'REVOKED' ||
        agent.status === 'REJECTED' ||
        agent.status === 'DEACTIVATED' ||
        agent.status === 'ARCHIVED';

      if (
        !agent ||
        isBlocked ||
        agentEmail !== claims.email.trim().toLowerCase() ||
        computeAgentPasswordFingerprint(agent) !== claims.pwFp
      ) {
        return res.status(401).json({
          error: 'This password reset link has already been used or is no longer valid. Please request a new reset link.',
          code: 'RESET_LINK_ALREADY_USED',
        });
      }

      const salt = crypto.randomBytes(16).toString('hex');
      const nowIso = new Date().toISOString();
      const updatedAgent: StoredAgentRecord = {
        ...agent,
        password: '',
        passwordSalt: salt,
        passwordHash: hashPassword(parsed.data.newPassword, salt),
        passwordUpdatedAt: nowIso,
        updatedAt: nowIso,
      };
      electionStore.state.agents[idx] = updatedAgent;
      for (const ses of electionStore.state.agentSessions.filter((s) => s.agentId === updatedAgent.id)) {
        electionStore.revokeAgentSession(ses.id, ses.expiresAt);
      }
      electionStore.saveState();

      if (isSupabaseDbReady()) {
        await syncAgentToSupabase(updatedAgent);
        await electionStore.flushSupabaseSyncs();
      }
      if (isSupabaseAdminConfigured() && agentEmail && !agentEmail.endsWith('.local')) {
        await supabaseAdminEnsureAuthUser({
          email: agentEmail,
          password: parsed.data.newPassword,
          fullName: updatedAgent.fullName || updatedAgent.agentName,
          role: 'ELECTION_AGENT',
        }).catch(() => undefined);
      }
      updatedIdx = idx;
    } else {
      const user = await supabaseGetAuthUserByAccessToken(rawResetToken);
      if (!user) {
        return res.status(401).json({ error: 'Invalid or expired password recovery link. Please request a new reset link.' });
      }

      const updated = await supabaseUpdateUserPasswordByToken(rawResetToken, parsed.data.newPassword);
      if (!updated) {
        return res.status(502).json({ error: 'Unable to update password right now. Please try again.' });
      }

      const idx = electionStore.state.agents.findIndex(
        (a) =>
          a.ownerUid === user.id ||
          (a.authLoginEmail || '').trim().toLowerCase() === user.email ||
          (a.email || '').trim().toLowerCase() === user.email
      );
      if (idx >= 0) {
        const salt = crypto.randomBytes(16).toString('hex');
        const nowIso = new Date().toISOString();
        const updatedAgent: StoredAgentRecord = {
          ...electionStore.state.agents[idx],
          password: '',
          passwordSalt: salt,
          passwordHash: hashPassword(parsed.data.newPassword, salt),
          passwordUpdatedAt: nowIso,
          updatedAt: nowIso,
        };
        electionStore.state.agents[idx] = updatedAgent;
        for (const ses of electionStore.state.agentSessions.filter((s) => s.agentId === updatedAgent.id)) {
          electionStore.revokeAgentSession(ses.id, ses.expiresAt);
        }
        electionStore.saveState();
        await syncAgentToSupabase(updatedAgent).catch(() => undefined);
        updatedIdx = idx;
      }
    }

    if (updatedIdx >= 0) {
      const target = electionStore.state.agents[updatedIdx];
      electionStore.logAudit({
        actorEmail: target.email || target.username || target.id,
        actorRole: 'Agent',
        action: 'Agent Password Reset Completed',
        entityType: 'agent',
        entityId: target.id,
        status: 'SUCCESS',
        ip,
        details: `Password updated via reset link for agent @${target.username || target.id}`,
      });
      await electionStore.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
    }

    return res.json({
      success: true,
      message: 'Your password has been updated. You can now sign in with your new password.',
    });
  });

  app.post('/api/agents/logout', async (req, res) => {
    const resolved = electionStore.resolveAgentSession(req);
    if (resolved.session) {
      electionStore.revokeAgentSession(resolved.session.id, resolved.session.expiresAt);
      await electionStore.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();
    }
    clearAgentCookie(res, req);
    return res.json({ success: true });
  });

  // 5. Restore Authenticated Agent Session & Latest Server Data (Two-way Sync)
  app.get('/api/agents/session', requireAgentAuth, (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const effectiveToken = agent.token || agent.uniqueToken;
    const reports = electionStore.state.electionReports.filter((r) => {
      const repAgentId = (r as unknown as { agentId?: string }).agentId;
      return (
        repAgentId === agent.id ||
        r.linkId === effectiveToken ||
        r.linkId === agent.id ||
        r.linkId === agent.token
      );
    });
    const incidents = electionStore.state.electionIncidents.filter(
      (i) => i.agentId === agent.id || i.linkId === effectiveToken
    );
    const notifications = electionStore.state.notifications.filter(
      (n) => n.recipientRole === 'AGENT' && (n.recipientId === agent.id || n.recipientId === effectiveToken)
    );
    const activeAssignments = resolveAgentActiveAssignments(agent);
    const activeAssignment = activeAssignments[0] || null;
    const assignedPollingUnits = resolveAgentAssignedGpsUnits(agent);
    return res.json({
      agent: electionStore.sanitizeAgentForClient(agent),
      assignment: activeAssignment,
      assignments: activeAssignments,
      assignedPollingUnits,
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

    const idx = electionStore.state.agents.findIndex((a) => a.id === agent.id);
    if (idx === -1) return res.status(404).json({ error: 'Agent record not found.' });

    const currentAgent = electionStore.state.agents[idx];
    if (
      currentAgent.status === 'REJECTED' ||
      currentAgent.status === 'REVOKED' ||
      currentAgent.status === 'SUSPENDED' ||
      currentAgent.status === 'DEACTIVATED' ||
      currentAgent.status === 'ARCHIVED' ||
      currentAgent.isActive === false
    ) {
      return res.status(403).json({
        error: `Cannot submit ID card enrollment while agent account status is ${currentAgent.status}.`,
        code: 'AGENT_ACCOUNT_BLOCKED',
      });
    }

    const cardNumber = buildUniqueAgentCardNumber(
      currentAgent,
      electionStore.state.agents,
      electionStore.state.agentIdCards
    );

    const historyEvent: IdCardAuditEvent = {
      action: agent.idCardStatus === 'REJECTED' ? 'RESUBMITTED_ENROLLMENT' : 'ENROLLED_FOR_APPROVAL',
      timestamp: nowDisplay,
      actor: d.fullName,
      note: 'Submitted full credentials and passport photograph for Admin approval.',
    };
    const statusCheck = normalizeAgentStatusStrict(currentAgent.status);
    if (!statusCheck.ok) {
      return res.status(400).json({ error: statusCheck.error, code: 'INVALID_AGENT_STATUS' });
    }

    const updatedAgent: StoredAgentRecord = {
      ...currentAgent,
      status: statusCheck.value,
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

    try {
      await syncAgentToSupabase(updatedAgent);
      await syncAgentIdCardToSupabase(cardRecord);
      await electionStore.flushSupabaseSyncs();
    } catch (err: any) {
      const codeNum = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
      return res.status(codeNum).json({
        error: err instanceof Error ? err.message : 'Unable to save ID card enrollment to PostgreSQL.',
        ...(err?.code ? { code: err.code } : {}),
      });
    }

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
    if (adminCheck.session && adminCheck.session.scope === 'FULL_ACCESS') {
      if (!requestedAgentId) {
        return res.status(400).json({
          error: 'Explicit agentId query parameter is required when an administrator exports an ID card PDF.',
          code: 'AGENT_ID_REQUIRED',
        });
      }
      targetAgent = electionStore.state.agents.find((a) => a.id === requestedAgentId);
      if (!targetAgent) {
        return res.status(404).json({ error: 'Requested agent ID card record was not found.' });
      }
    } else if (agentCheck.agent) {
      if (requestedAgentId && requestedAgentId !== agentCheck.agent.id) {
        return res.status(403).json({
          error: 'Agents can only download their own official ID Card PDF.',
          code: 'FORBIDDEN_AGENT_CARD',
        });
      }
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

    const card = electionStore.state.agentIdCards.find((c) => c.agentId === targetAgent!.id);
    const activeAssignment = electionStore.state.agentAssignments.find(
      (asg) => asg.agentId === targetAgent!.id && asg.status === 'ACTIVE'
    );
    const assignedPu = activeAssignment
      ? electionStore.state.pollingUnits.find((pu) => pu.id === activeAssignment.pollingUnitId)
      : undefined;
    const assignedWard = activeAssignment
      ? electionStore.state.wards.find((w) => w.id === activeAssignment.wardId)
      : undefined;
    const assignedLga = activeAssignment
      ? electionStore.state.lgas.find((l) => l.id === activeAssignment.lgaId)
      : undefined;

    const origin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const cardNumber = buildUniqueAgentCardNumber(
      {
        id: targetAgent.id,
        localGovernment: assignedLga?.name || targetAgent.localGovernment,
        idCardNumber: targetAgent.idCardNumber || card?.cardNumber,
      },
      electionStore.state.agents,
      electionStore.state.agentIdCards
    );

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
      partyName: targetAgent.partyName || 'ADC',
      designation: targetAgent.designation || 'Polling Unit Agent',
      localGovernment: assignedLga?.name || targetAgent.localGovernment,
      ward: assignedWard?.name || targetAgent.ward || targetAgent.wardName || '',
      pollingUnitName: assignedPu?.name || targetAgent.pollingUnitName,
      pollingUnitCode: assignedPu?.code || targetAgent.pollingUnitCode || '01/05/00/000',
      verificationStatus:
        targetAgent.status === 'REVOKED' ||
        targetAgent.status === 'SUSPENDED' ||
        targetAgent.status === 'REJECTED' ||
        targetAgent.status === 'DEACTIVATED' ||
        targetAgent.status === 'ARCHIVED' ||
        targetAgent.isActive === false
          ? targetAgent.status || 'DEACTIVATED'
          : targetAgent.idCardStatus || 'APPROVED',
      issueDate: targetAgent.idCardReviewedAt || card?.issueDate || targetAgent.createdAt || '2026-10-18',
      expiryDate: card?.expiryDate || '31 Dec 2027',
      verificationUrl: `${origin}/?${buildSignedQrVerificationQuery({
        agentId: targetAgent.id,
        token: targetAgent.token || targetAgent.uniqueToken,
        cardNumber,
      })}`,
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

    const agentLga = (agent.localGovernment || '').trim();
    const agentWard = (agent.ward || agent.wardName || '').trim();
    const agentPuName = (agent.pollingUnitName || '').trim();
    if (!agentPuName || agentPuName === 'Unassigned — Awaiting Assignment') {
      return res.status(400).json({
        error: 'Your polling unit assignment has been removed. Please wait for an administrator to assign you to a polling unit before submitting results.',
        code: 'AGENT_UNASSIGNED',
      });
    }
    if (!agentLga || !agentWard) {
      return res.status(400).json({
        error: 'Agent profile is missing valid Local Government Area or Ward assignment.',
        code: 'INVALID_AGENT_LOCATION',
      });
    }

    const report: ElectionReport = {
      id: reportId,
      agentId: agent.id,
      linkId: effectiveToken,
      agentName: agent.fullName || agent.agentName,
      ward: agentWard,
      localGovernment: agentLga,
      pollingUnitName: agent.pollingUnitName,
      pollingUnitCode: (agent.pollingUnitCode || '').trim(),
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

    void dispatchEmailNotification({
      event: 'REPORT_SUBMITTED',
      subject: `Election Report ${existingReport ? 'Updated' : 'Submitted'}: ${agent.pollingUnitName}`,
      heading: `Polling Unit Report ${existingReport ? 'Updated' : 'Transmitted'}`,
      intro: `An election result docket was transmitted for ${agent.pollingUnitName} (${agent.pollingUnitCode || 'N/A'}).`,
      summary: `Election report ${existingReport ? 'updated' : 'submitted'} for ${agent.pollingUnitName}`,
      severity: 'info',
      dedupeKey: `report-submit:${reportId}:${nowIso.slice(0, 16)}`,
      details: [
        { label: 'Report ID', value: reportId },
        { label: 'Polling Unit', value: `${agent.pollingUnitName} (${agent.pollingUnitCode || 'N/A'})` },
        { label: 'Ward / LGA', value: [agent.ward, agent.localGovernment].filter(Boolean).join(' · ') },
        { label: 'Valid Votes', value: String(d.totalValidVotes ?? 0) },
        { label: 'Danmaje Votes', value: String(d.danmajeVotes ?? 0) },
        { label: 'Opponent Votes', value: String(d.opponentVotes ?? 0) },
        { label: 'Action', value: existingReport ? 'Updated Submission' : 'New Submission' },
      ],
    }).catch(() => undefined);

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

    const agentLga = (agent.localGovernment || '').trim();
    const agentWard = (agent.ward || agent.wardName || '').trim();
    if (!agentLga || !agentWard) {
      return res.status(400).json({
        error: 'Agent profile is missing valid Local Government Area or Ward assignment.',
        code: 'INVALID_AGENT_LOCATION',
      });
    }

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
            agentId: agent.id,
            linkId: effectiveToken,
            agentName: agent.fullName || agent.agentName,
            ward: agentWard,
            localGovernment: agentLga,
            pollingUnitName: agent.pollingUnitName,
            pollingUnitCode: (agent.pollingUnitCode || '').trim(),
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

    const agentLga = (agent.localGovernment || '').trim();
    const agentWard = (agent.ward || agent.wardName || '').trim();
    if (!agentLga || !agentWard) {
      return res.status(400).json({
        error: 'Agent profile is missing valid Local Government Area or Ward assignment.',
        code: 'INVALID_AGENT_LOCATION',
      });
    }

    const effectiveToken = agent.token || agent.uniqueToken || agent.id;
    const nowIso = new Date().toISOString();
    const isAnonymous = Boolean(parsed.data.anonymous);
    const encryptedDescription = encryptIncidentDescription(parsed.data.description);
    const payloadHash = computeIncidentPayloadHash({
      agentId: isAnonymous ? 'anonymous' : agent.id,
      category: parsed.data.category,
      severity: parsed.data.severity,
      description: parsed.data.description,
      pollingUnitCode: (agent.pollingUnitCode || '').trim(),
    });

    const incident: AgentIncidentReport = {
      id: `inc_${Date.now().toString(36)}`,
      agentId: agent.id,
      linkId: effectiveToken,
      agentName: isAnonymous ? 'Anonymous Field Reporter (Protected)' : agent.fullName || agent.agentName,
      pollingUnitName: agent.pollingUnitName,
      pollingUnitCode: (agent.pollingUnitCode || '').trim(),
      ward: agentWard,
      localGovernment: agentLga,
      category: parsed.data.category,
      severity: parsed.data.severity,
      description: encryptedDescription,
      submittedAt: new Date().toLocaleString(),
      status: 'OPEN',
    };

    electionStore.state.electionIncidents.unshift(incident);
    electionStore.saveState();

    electionStore.pushNotification({
      recipientId: 'admin',
      recipientRole: 'ADMIN',
      title: `${parsed.data.severity} Severity Encrypted Incident`,
      message: `${agent.pollingUnitName}: ${parsed.data.category}${isAnonymous ? ' (Anonymous)' : ''} — open Admin Security Review to decrypt.`,
      category: 'INCIDENT_ALERT',
    });
    electionStore.logAudit({
      actorEmail: isAnonymous ? 'Anonymous Agent' : effectiveToken,
      actorRole: 'Agent',
      action: 'Encrypted Field Incident Logged',
      entityType: 'election_incident',
      entityId: incident.id,
      status: parsed.data.severity === 'Critical' ? 'WARNING' : 'SUCCESS',
      ip: isAnonymous ? 'redacted' : ip,
      details: `${parsed.data.category} (${parsed.data.severity}) at ${agent.pollingUnitName}. AES-256-GCM encrypted (SHA-256: ${payloadHash.slice(0, 12)}…).`,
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
    return res.status(201).json({
      ...incident,
      description: parsed.data.description,
      isEncryptedAtRest: true,
      anonymous: isAnonymous,
      payloadSha256: payloadHash,
    });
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
      try {
        await ensureElectionFreshFromSupabase();
      } catch (err: any) {
        return res.status(503).json({
          error: err?.message || 'Unable to load election overview from database.',
          code: 'DATABASE_UNAVAILABLE',
        });
      }
      const analytics = electionStore.computeAnalyticsSummary();
      const orphaned = findOrphanedElectionRecords(electionStore.state);
      return res.json({
        agents: electionStore.state.agents.map((a) => electionStore.sanitizeAgentForAdmin(a)),
        electionReports: electionStore.state.electionReports,
        incidents: electionStore.state.electionIncidents.map((inc) => {
          const dec = decryptIncidentDescription(inc.description);
          return {
            ...inc,
            description: dec.text,
            isEncryptedAtRest: dec.encryptedAtRest,
            decryptionOk: dec.decryptOk,
          };
        }),
        idCards: electionStore.state.agentIdCards,
        ec8aDocuments: electionStore.state.ec8aDocuments,
        candidateVoteScores: electionStore.state.candidateVoteScores,
        notifications: electionStore.state.notifications.filter((n) => n.recipientRole === 'ADMIN').slice(0, 60),
        verificationRecords: electionStore.state.verificationRecords.slice(0, 100),
        auditLogs: electionStore.state.auditLogs.slice(0, 150),
        orphanedReportIds: orphaned.orphanedReports.map((r) => r.id),
        orphanedIncidentsCount: orphaned.orphanedIncidents.length,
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

  app.post(
    '/api/admin/election/purge-orphaned-reports',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      try {
        await ensureElectionFreshFromSupabase();
      } catch (err: any) {
        return res.status(503).json({
          error: err?.message || 'Unable to verify election records against database.',
          code: 'DATABASE_UNAVAILABLE',
        });
      }

      const orphaned = findOrphanedElectionRecords(electionStore.state);
      const reportIds = orphaned.orphanedReports.map((r) => r.id);
      const ec8aIds = orphaned.orphanedEc8a.map((d) => d.id);
      const incidentIds = orphaned.orphanedIncidents.map((i) => i.id);
      const reportIdSet = new Set(reportIds);
      const ec8aIdSet = new Set(ec8aIds);
      const incidentIdSet = new Set(incidentIds);

      if (reportIds.length === 0 && ec8aIds.length === 0 && incidentIds.length === 0) {
        return res.json({
          success: true,
          purgedCounts: {
            electionReports: 0,
            candidateVoteScores: 0,
            ec8aDocuments: 0,
            incidents: 0,
            mediaAssets: 0,
            storageFiles: 0,
          },
        });
      }

      // Collect exclusive media/storage references from orphaned records only
      const candidateMediaIds = new Set<string>();
      const candidateStorageObjects = new Map<string, { bucket: string; storagePath: string }>();
      const addUploadFromUrl = (set: Set<string>, rawUrl?: string | null) => {
        const extracted = extractUploadIdFromUrl(rawUrl);
        if (extracted) set.add(extracted);
      };
      const addStorageFromUrl = (rawUrl?: string | null) => {
        const parsed = parseSupabaseStorageUrl(rawUrl);
        if (parsed && !parsed.storagePath.includes('..')) {
          candidateStorageObjects.set(`${parsed.bucket}:${parsed.storagePath}`, parsed);
        }
      };
      for (const r of orphaned.orphanedReports) {
        addUploadFromUrl(candidateMediaIds, r.ec8aPhotoUrl);
        addStorageFromUrl(r.ec8aPhotoUrl);
      }
      for (const d of orphaned.orphanedEc8a) {
        addUploadFromUrl(candidateMediaIds, d.fileUrl);
        addStorageFromUrl(d.fileUrl);
      }

      // Protect any media still referenced by surviving agents, cards, reports, EC8A docs, or CMS pages
      const stillReferencedIds = options?.collectExternalReferencedUploadIds
        ? options.collectExternalReferencedUploadIds()
        : new Set<string>();
      const stillReferencedStorageKeys = new Set<string>();
      const protectUrl = (rawUrl?: string | null) => {
        addUploadFromUrl(stillReferencedIds, rawUrl);
        const parsed = parseSupabaseStorageUrl(rawUrl);
        if (parsed) stillReferencedStorageKeys.add(`${parsed.bucket}:${parsed.storagePath}`);
      };
      for (const ag of electionStore.state.agents) protectUrl(ag.passportPhotoUrl);
      for (const card of electionStore.state.agentIdCards) protectUrl(card.passportPhotoUrl);
      for (const rep of electionStore.state.electionReports) {
        if (!reportIdSet.has(rep.id)) protectUrl(rep.ec8aPhotoUrl);
      }
      for (const doc of electionStore.state.ec8aDocuments) {
        if (!ec8aIdSet.has(doc.id)) protectUrl(doc.fileUrl);
      }

      const voteScoresToArchive = electionStore.state.candidateVoteScores.filter((s) => reportIdSet.has(s.reportId));
      const voteScoreCount = voteScoresToArchive.length;
      const verificationsToArchive = electionStore.state.verificationRecords.filter(
        (v) =>
          reportIdSet.has(v.targetId || '') ||
          ec8aIdSet.has(v.targetId || '') ||
          incidentIdSet.has(v.targetId || '')
      );

      // Gather exact PostgreSQL rows + archive media BEFORE deleting any orphaned records
      const relatedRecordsSnapshot: Array<{ table: string; onConflict?: string; rows: Record<string, unknown>[] }> = [];
      let primaryReportRow: Record<string, unknown> = {};
      if (isSupabaseDbReady()) {
        const [rawReports, rawScores, rawEc8a, rawIncidents, rawVerif] = await Promise.all([
          reportIds.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('election_reports', 'id', reportIds).catch(() => []) : Promise.resolve([]),
          reportIds.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('candidate_vote_scores', 'report_id', reportIds).catch(() => []) : Promise.resolve([]),
          ec8aIds.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('ec8a_documents', 'id', ec8aIds).catch(() => []) : Promise.resolve([]),
          incidentIds.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('election_incidents', 'id', incidentIds).catch(() => []) : Promise.resolve([]),
          Promise.resolve([]),
        ]);
        const targetIdsAll = [...reportIds, ...ec8aIds, ...incidentIds];
        const verifRows =
          targetIdsAll.length > 0
            ? await fetchRawRowsIn<Record<string, unknown>>('verification_records', 'target_id', targetIdsAll).catch(() => rawVerif)
            : [];
        if (rawReports.length > 0) {
          primaryReportRow = rawReports[0];
          relatedRecordsSnapshot.push({ table: 'election_reports', onConflict: 'id', rows: rawReports });
        }
        if (rawScores.length > 0) relatedRecordsSnapshot.push({ table: 'candidate_vote_scores', onConflict: 'id', rows: rawScores });
        if (rawEc8a.length > 0) relatedRecordsSnapshot.push({ table: 'ec8a_documents', onConflict: 'id', rows: rawEc8a });
        if (rawIncidents.length > 0) relatedRecordsSnapshot.push({ table: 'election_incidents', onConflict: 'id', rows: rawIncidents });
        if (verifRows.length > 0) relatedRecordsSnapshot.push({ table: 'verification_records', onConflict: 'id', rows: verifRows });
      } else if (orphaned.orphanedReports.length > 0) {
        const repRows = orphaned.orphanedReports.map((r) => mapElectionReportToRow(r as unknown as Record<string, unknown>));
        primaryReportRow = repRows[0] || {};
        relatedRecordsSnapshot.push({ table: 'election_reports', onConflict: 'id', rows: repRows });
      }

      const mediaItemsToArchive = await buildElectionMediaCandidates(
        candidateMediaIds,
        candidateStorageObjects,
        stillReferencedIds,
        stillReferencedStorageKeys
      );

      let backupEntryId: string;
      try {
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'election_reports',
          sourceTable: 'election_reports',
          sourceRecordId: reportIds[0] || ec8aIds[0] || incidentIds[0] || `orphan_${Date.now()}`,
          recordTitle: `Orphaned Election Reports Batch (${reportIds.length} report(s))`,
          recordSummary: `Reports: ${reportIds.length} • Vote Scores: ${voteScoreCount} • EC8A Docs: ${ec8aIds.length} • Incidents: ${incidentIds.length}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Purged orphaned election reports from deleted agents',
          primaryRowSnapshot: primaryReportRow,
          relatedRecordsSnapshot,
          storeSnapshot: {
            electionReports: orphaned.orphanedReports,
            candidateVoteScores: voteScoresToArchive,
            ec8aDocuments: orphaned.orphanedEc8a,
            incidents: orphaned.orphanedIncidents,
            verificationRecords: verificationsToArchive,
          },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          dependenciesSummary: {
            reportCount: reportIds.length,
            voteScoreCount,
            ec8aCount: ec8aIds.length,
            incidentCount: incidentIds.length,
            exclusiveMediaCount: mediaItemsToArchive.length,
          },
        });
        backupEntryId = backupEntry.id;
      } catch (backupErr: any) {
        const statusCode =
          typeof backupErr?.statusCode === 'number' && backupErr.statusCode >= 400 && backupErr.statusCode < 600
            ? backupErr.statusCode
            : 500;
        return res.status(statusCode).json({
          error:
            backupErr instanceof Error
              ? backupErr.message
              : 'Pre-delete backup failed; orphaned reports were NOT deleted.',
          code: backupErr?.code || 'BACKUP_VERIFICATION_FAILED',
        });
      }

      // Delete from PostgreSQL FIRST (fail-closed)
      try {
        await deleteOrphanedReportsFromSupabase({ reportIds, ec8aIds, incidentIds });
      } catch (err: any) {
        await recordLiveDeletionOutcome({
          entryId: backupEntryId,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'election_reports',
          sourceTable: 'election_reports',
          sourceRecordId: reportIds[0] || 'orphaned-batch',
          succeeded: false,
          errorMessage: err instanceof Error ? err.message : 'PostgreSQL delete failed',
        }).catch(() => undefined);
        const statusCode =
          typeof err?.status === 'number' && err.status >= 400 && err.status < 600
            ? err.status
            : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to purge orphaned election reports from PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      let deletedMediaIds: string[] = [];
      let deletedStorageObjectsCount = 0;
      const storageWarnings: string[] = [];
      try {
        deletedMediaIds = await cleanupExclusiveUploadIds(candidateMediaIds, stillReferencedIds, {
          force: true,
        });
      } catch (mediaErr: any) {
        storageWarnings.push(mediaErr instanceof Error ? mediaErr.message : String(mediaErr));
      }
      if (isSupabaseAdminConfigured()) {
        for (const [key, ref] of candidateStorageObjects.entries()) {
          if (stillReferencedStorageKeys.has(key)) continue;
          try {
            await deleteFileFromSupabaseStorage(ref.bucket, ref.storagePath);
            deletedStorageObjectsCount += 1;
          } catch (stErr: any) {
            storageWarnings.push(`${ref.bucket}/${ref.storagePath}: ${stErr instanceof Error ? stErr.message : String(stErr)}`);
          }
        }
      }

      electionStore.state.electionReports = electionStore.state.electionReports.filter(
        (r) => !reportIdSet.has(r.id)
      );
      electionStore.state.candidateVoteScores = electionStore.state.candidateVoteScores.filter(
        (s) => !reportIdSet.has(s.reportId)
      );
      electionStore.state.ec8aDocuments = electionStore.state.ec8aDocuments.filter(
        (d) => !ec8aIdSet.has(d.id)
      );
      electionStore.state.electionIncidents = electionStore.state.electionIncidents.filter(
        (i) => !incidentIdSet.has(i.id)
      );
      electionStore.state.verificationRecords = electionStore.state.verificationRecords.filter(
        (v) =>
          !reportIdSet.has(v.targetId || '') &&
          !ec8aIdSet.has(v.targetId || '') &&
          !incidentIdSet.has(v.targetId || '')
      );
      electionStore.saveState();
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Purged Orphaned Election Reports from Deleted Agents',
        entityType: 'election_report',
        entityId: 'orphaned-cleanup',
        status: 'WARNING',
        ip: authEngine.getClientIp(req),
        details: `Purged orphaned records (Recycle Bin backup ${backupEntryId}): reports=${reportIds.length}, voteScores=${voteScoreCount}, ec8a=${ec8aIds.length}, incidents=${incidentIds.length}, mediaAssets=${deletedMediaIds.length}, storageObjects=${deletedStorageObjectsCount}.`,
      });
      await recordLiveDeletionOutcome({
        entryId: backupEntryId,
        actor: { email: req.adminSession!.email, role: req.adminSession!.role },
        moduleKey: 'election_reports',
        sourceTable: 'election_reports',
        sourceRecordId: reportIds[0] || 'orphaned-batch',
        succeeded: true,
      }).catch(() => undefined);
      await electionStore.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();

      return res.json({
        success: true,
        backupEntryId,
        purgedCounts: {
          electionReports: reportIds.length,
          candidateVoteScores: voteScoreCount,
          ec8aDocuments: ec8aIds.length,
          incidents: incidentIds.length,
          mediaAssets: deletedMediaIds.length,
          storageFiles: deletedStorageObjectsCount,
        },
        ...(storageWarnings.length > 0 ? { storageWarnings } : {}),
      });
    }
  );

  // Deprecated: Admin no longer creates agent accounts, passwords, or activation links
  app.post(
    '/api/admin/agents',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (_req, res) => {
      return res.status(410).json({
        error: 'Manual agent account creation and activation links have been retired. Prospective agents must self-register via the public registration page and be reviewed here.',
        code: 'AGENT_CREATION_DEPRECATED',
      });
    }
  );

  // Deprecated: Agents reset their own passwords via Forgot Password email recovery
  app.post(
    '/api/admin/agents/:id/reset-password',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    (_req, res) => {
      return res.status(410).json({
        error: 'Admin password assignment has been disabled. Agents reset their own password using the Forgot Password recovery link.',
        code: 'PASSWORD_RESET_DEPRECATED',
      });
    }
  );

  // Helper: Resolve and strictly verify an existing real polling unit & active election for admin assignment.
  const resolveVerifiedElectionAndPollingUnit = (params: {
    agentId: string;
    electionId?: string;
    pollingUnitId?: string;
    lgaId?: string;
    localGovernment?: string;
    wardId?: string;
    ward?: string;
    pollingUnitName?: string;
    pollingUnitCode?: string;
    ignoreConflict?: boolean;
  }):
    | {
        ok: true;
        election: ElectionRecord;
        lga: LgaRecord;
        ward: WardRecord;
        pollingUnit: PollingUnitRecord;
      }
    | { ok: false; status: number; code: string; error: string } => {
    const election = params.electionId?.trim()
      ? electionStore.state.elections.find((e) => e.id === params.electionId!.trim())
      : electionStore.state.elections.find((e) => e.status === 'ACTIVE') || electionStore.state.elections[0];

    if (!election) {
      return {
        ok: false,
        status: 400,
        code: params.electionId?.trim() ? 'INVALID_ELECTION' : 'NO_ACTIVE_ELECTION',
        error: params.electionId?.trim()
          ? `Election "${params.electionId.trim()}" does not exist in Supabase.`
          : 'No active election record exists in Supabase. Create or activate an election before assigning agents.',
      };
    }

    const puResolved = resolveCanonicalPollingUnit(
      {
        pollingUnitId: params.pollingUnitId,
        lgaId: params.lgaId,
        localGovernment: params.localGovernment,
        wardId: params.wardId,
        ward: params.ward,
        pollingUnitName: params.pollingUnitName,
        pollingUnitCode: params.pollingUnitCode,
      },
      electionStore.state.lgas,
      electionStore.state.wards,
      electionStore.state.pollingUnits
    );
    if (!puResolved.ok) {
      return puResolved;
    }

    if (!params.ignoreConflict) {
      const activeConflict = electionStore.state.agentAssignments.find(
        (a) =>
          a.status === 'ACTIVE' &&
          a.electionId === election.id &&
          a.pollingUnitId === puResolved.pollingUnit.id &&
          a.agentId !== params.agentId
      );
      if (activeConflict) {
        return {
          ok: false,
          status: 409,
          code: 'POLLING_UNIT_ALREADY_ASSIGNED',
          error: `Polling unit "${puResolved.pollingUnit.name}" (${puResolved.pollingUnit.code}) already has an active assignment to another agent (${activeConflict.agentId}) for this election.`,
        };
      }
    }

    return {
      ok: true,
      election,
      lga: puResolved.lga,
      ward: puResolved.ward,
      pollingUnit: puResolved.pollingUnit,
    };
  };

  // Persist a verified agent assignment, marking any prior active assignment for the same agent/election as REASSIGNED.
  const buildVerifiedAssignmentChanges = (
    agentId: string,
    verified: { election: ElectionRecord; lga: LgaRecord; ward: WardRecord; pollingUnit: PollingUnitRecord },
    nowIso: string,
    reactivateExistingId?: string
  ): { toPersist: AgentAssignmentRecord[]; updatedActive: AgentAssignmentRecord } => {
    const existingForAgentAndElection = electionStore.state.agentAssignments.filter(
      (a) => a.agentId === agentId && a.electionId === verified.election.id && a.status === 'ACTIVE'
    );
    const sameUnit =
      existingForAgentAndElection.find((a) => a.pollingUnitId === verified.pollingUnit.id) ||
      (reactivateExistingId
        ? electionStore.state.agentAssignments.find(
            (a) =>
              a.id === reactivateExistingId &&
              a.agentId === agentId &&
              a.electionId === verified.election.id
          )
        : undefined);
    const toPersist: AgentAssignmentRecord[] = [];

    for (const prev of existingForAgentAndElection) {
      if (prev.id !== sameUnit?.id) {
        toPersist.push({
          ...prev,
          status: 'REASSIGNED',
          updatedAt: nowIso,
        });
      }
    }

    const updatedActive: AgentAssignmentRecord = sameUnit
      ? {
          ...sameUnit,
          lgaId: verified.lga.id,
          wardId: verified.ward.id,
          pollingUnitId: verified.pollingUnit.id,
          status: 'ACTIVE',
          updatedAt: nowIso,
        }
      : {
          id: `assign-${agentId}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
          agentId,
          electionId: verified.election.id,
          lgaId: verified.lga.id,
          wardId: verified.ward.id,
          pollingUnitId: verified.pollingUnit.id,
          status: 'ACTIVE',
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    toPersist.push(updatedActive);
    return { toPersist, updatedActive };
  };

  const buildRevokedAssignmentChanges = (agentId: string, nowIso: string): AgentAssignmentRecord[] => {
    return electionStore.state.agentAssignments
      .filter((a) => a.agentId === agentId && a.status === 'ACTIVE')
      .map((a) => ({
        ...a,
        status: 'REVOKED' as const,
        updatedAt: nowIso,
      }));
  };

  const findLatestAgentAssignment = (
    agentId: string,
    preferredElectionId?: string
  ): AgentAssignmentRecord | undefined => {
    const matches = electionStore.state.agentAssignments.filter(
      (a) =>
        a.agentId === agentId &&
        (!preferredElectionId || a.electionId === preferredElectionId)
    );
    return (
      matches.find((a) => a.status === 'ACTIVE') ||
      matches.find((a) => a.status === 'REVOKED') ||
      matches[0]
    );
  };

  const syncCardRecordWithAgent = (
    card: AgentIdCardRecord,
    agent: StoredAgentRecord,
    nowIso: string
  ): AgentIdCardRecord => ({
    ...card,
    agentId: agent.id,
    cardNumber: buildUniqueAgentCardNumber(
      {
        id: agent.id,
        localGovernment: agent.localGovernment,
        idCardNumber: agent.idCardNumber || card.cardNumber,
      },
      electionStore.state.agents,
      electionStore.state.agentIdCards
    ),
    fullName: agent.fullName || agent.agentName,
    gender: agent.gender || card.gender || 'Male',
    phone: agent.phone || '',
    partyName: agent.partyName || card.partyName || 'ADC',
    designation: agent.designation || card.designation || 'Polling Unit Agent',
    localGovernment: agent.localGovernment,
    ward: agent.ward || agent.wardName || card.ward,
    pollingUnitName: agent.pollingUnitName,
    pollingUnitCode: agent.pollingUnitCode || '',
    passportPhotoUrl: agent.passportPhotoUrl || card.passportPhotoUrl || '',
    qrVerificationToken: agent.token || agent.uniqueToken || card.qrVerificationToken,
    updatedAt: nowIso,
  });

  const applyAssignmentChangesToMemory = (changes: AgentAssignmentRecord[]) => {
    for (const item of changes) {
      const aIdx = electionStore.state.agentAssignments.findIndex((a) => a.id === item.id);
      if (aIdx === -1) {
        electionStore.state.agentAssignments.unshift(item);
      } else {
        electionStore.state.agentAssignments[aIdx] = item;
      }
    }
  };

  // Persist agent, assignments, and optional ID card with compensating Supabase rollback if a multi-table step fails.
  const persistAgentGraphToSupabase = async (params: {
    prevAgent: StoredAgentRecord;
    nextAgent: StoredAgentRecord;
    assignmentChanges: AgentAssignmentRecord[];
    prevCard?: AgentIdCardRecord;
    nextCard?: AgentIdCardRecord;
  }): Promise<void> => {
    const prevAssignmentSnapshots = params.assignmentChanges
      .map((chg) => electionStore.state.agentAssignments.find((a) => a.id === chg.id))
      .filter((a): a is AgentAssignmentRecord => Boolean(a));

    let wroteAgent = false;
    const writtenAssignmentIds: string[] = [];

    try {
      await syncAgentToSupabase(params.nextAgent);
      wroteAgent = true;

      for (const asg of params.assignmentChanges) {
        await syncAgentAssignmentToSupabase(asg);
        writtenAssignmentIds.push(asg.id);
      }

      if (params.nextCard) {
        await syncAgentIdCardToSupabase(params.nextCard);
      }

      await electionStore.flushSupabaseSyncs();
    } catch (err) {
      // Best-effort compensating rollback so Supabase does not retain partial cross-table mutations
      if (wroteAgent) {
        await syncAgentToSupabase(params.prevAgent).catch(() => undefined);
      }
      for (const prevAsg of prevAssignmentSnapshots) {
        if (writtenAssignmentIds.includes(prevAsg.id)) {
          await syncAgentAssignmentToSupabase(prevAsg).catch(() => undefined);
        }
      }
      if (params.prevCard) {
        await syncAgentIdCardToSupabase(params.prevCard).catch(() => undefined);
      }
      throw err;
    }
  };

  // Admin reviews agent registration applications (Approve / Reject / Suspend / Reactivate)
  app.post(
    '/api/admin/agents/:id/review',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Agent application not found.' });

      const parsed = adminReviewAgentApplicationSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      const existing = electionStore.state.agents[idx];
      const {
        decision,
        notes,
        lgaId,
        localGovernment,
        wardId,
        ward,
        pollingUnitName,
        pollingUnitCode,
        pollingUnitId,
        electionId,
      } = parsed.data;
      const nowIso = new Date().toISOString();

      let nextStatusRaw: string;
      if (decision === 'APPROVE') nextStatusRaw = 'ACTIVE';
      else if (decision === 'REJECT') nextStatusRaw = 'REJECTED';
      else if (decision === 'SUSPEND') nextStatusRaw = 'SUSPENDED';
      else if (decision === 'DEACTIVATE') nextStatusRaw = 'DEACTIVATED';
      else if (decision === 'ARCHIVE') nextStatusRaw = 'ARCHIVED';
      else if (decision === 'REACTIVATE') {
        nextStatusRaw = existing.idCardStatus === 'APPROVED' ? 'VERIFIED' : 'ACTIVE';
      } else {
        return res.status(400).json({ error: `Unsupported review decision "${String(decision)}".`, code: 'INVALID_REVIEW_DECISION' });
      }

      const nextStatusCheck = normalizeAgentStatusStrict(nextStatusRaw);
      if (!nextStatusCheck.ok) {
        return res.status(400).json({ error: nextStatusCheck.error, code: 'INVALID_AGENT_STATUS' });
      }
      const nextStatus = nextStatusCheck.value;

      const hasExplicitPuId = Boolean(pollingUnitId?.trim());
      const hasExplicitLocationParams = Boolean(
        lgaId?.trim() ||
          localGovernment?.trim() ||
          wardId?.trim() ||
          ward?.trim() ||
          pollingUnitName?.trim() ||
          pollingUnitCode?.trim()
      );

      let verifiedResult:
        | {
            election: ElectionRecord;
            lga: LgaRecord;
            ward: WardRecord;
            pollingUnit: PollingUnitRecord;
          }
        | null = null;
      let reactivateAssignmentId: string | undefined;
      let canonicalNonActiveWard: { lga: LgaRecord; ward: WardRecord } | null = null;

      if (decision === 'APPROVE') {
        const check = hasExplicitPuId
          ? resolveVerifiedElectionAndPollingUnit({
              agentId: existing.id,
              electionId,
              pollingUnitId: pollingUnitId!.trim(),
              lgaId,
              localGovernment,
              wardId,
              ward,
              pollingUnitName,
              pollingUnitCode: pollingUnitCode || undefined,
            })
          : resolveVerifiedElectionAndPollingUnit({
              agentId: existing.id,
              electionId,
              lgaId,
              localGovernment: localGovernment ?? existing.localGovernment,
              wardId,
              ward: ward ?? existing.ward ?? existing.wardName,
              pollingUnitName: pollingUnitName ?? existing.pollingUnitName,
              pollingUnitCode: pollingUnitCode ?? existing.pollingUnitCode,
            });
        if (!check.ok) {
          return res.status(check.status).json({ error: check.error, code: check.code });
        }
        verifiedResult = {
          election: check.election,
          lga: check.lga,
          ward: check.ward,
          pollingUnit: check.pollingUnit,
        };
      } else if (decision === 'REACTIVATE') {
        if (hasExplicitPuId || hasExplicitLocationParams) {
          const check = hasExplicitPuId
            ? resolveVerifiedElectionAndPollingUnit({
                agentId: existing.id,
                electionId,
                pollingUnitId: pollingUnitId!.trim(),
                lgaId,
                localGovernment,
                wardId,
                ward,
                pollingUnitName,
                pollingUnitCode: pollingUnitCode || undefined,
              })
            : resolveVerifiedElectionAndPollingUnit({
                agentId: existing.id,
                electionId,
                lgaId,
                localGovernment: localGovernment ?? existing.localGovernment,
                wardId,
                ward: ward ?? existing.ward ?? existing.wardName,
                pollingUnitName: pollingUnitName ?? existing.pollingUnitName,
                pollingUnitCode: pollingUnitCode ?? existing.pollingUnitCode,
              });
          if (!check.ok) {
            return res.status(check.status).json({ error: check.error, code: check.code });
          }
          verifiedResult = {
            election: check.election,
            lga: check.lga,
            ward: check.ward,
            pollingUnit: check.pollingUnit,
          };
        } else {
          const priorAssignment = findLatestAgentAssignment(existing.id, electionId || existing.electionId);
          const check = priorAssignment
            ? resolveVerifiedElectionAndPollingUnit({
                agentId: existing.id,
                electionId: priorAssignment.electionId,
                pollingUnitId: priorAssignment.pollingUnitId,
              })
            : resolveVerifiedElectionAndPollingUnit({
                agentId: existing.id,
                electionId: electionId || existing.electionId,
                localGovernment: existing.localGovernment,
                ward: existing.ward ?? existing.wardName,
                pollingUnitName: existing.pollingUnitName,
                pollingUnitCode: existing.pollingUnitCode,
              });
          if (!check.ok) {
            return res.status(check.status).json({ error: check.error, code: check.code });
          }
          verifiedResult = {
            election: check.election,
            lga: check.lga,
            ward: check.ward,
            pollingUnit: check.pollingUnit,
          };
          reactivateAssignmentId = priorAssignment?.id;
        }
      } else {
        // REJECT / SUSPEND: never block plain { decision, notes } rejections on an applicant's bad location.
        // Only validate if the admin explicitly supplied a pollingUnitId or location override fields.
        if (hasExplicitPuId) {
          const puCheck = resolveVerifiedElectionAndPollingUnit({
            agentId: existing.id,
            electionId,
            pollingUnitId: pollingUnitId!.trim(),
            lgaId,
            localGovernment,
            wardId,
            ward,
            pollingUnitName,
            pollingUnitCode: pollingUnitCode || undefined,
            ignoreConflict: true,
          });
          if (!puCheck.ok) {
            return res.status(puCheck.status).json({ error: puCheck.error, code: puCheck.code });
          }
          canonicalNonActiveWard = { lga: puCheck.lga, ward: puCheck.ward };
          verifiedResult = null;
        } else if (lgaId?.trim() || localGovernment?.trim() || wardId?.trim() || ward?.trim()) {
          const wardCheck = resolveCanonicalWard(
            {
              lgaId,
              localGovernment: localGovernment ?? existing.localGovernment,
              wardId,
              ward: ward ?? existing.ward ?? existing.wardName,
            },
            electionStore.state.lgas,
            electionStore.state.wards
          );
          if (!wardCheck.ok) {
            return res.status(wardCheck.status).json({ error: wardCheck.error, code: wardCheck.code });
          }
          canonicalNonActiveWard = { lga: wardCheck.lga, ward: wardCheck.ward };
        }
      }

      const updated: StoredAgentRecord = {
        ...existing,
        status: nextStatus,
        isActive: nextStatus !== 'DEACTIVATED' && nextStatus !== 'ARCHIVED' && nextStatus !== 'SUSPENDED' && nextStatus !== 'REVOKED' && nextStatus !== 'REJECTED',
        ...(nextStatus === 'DEACTIVATED'
          ? {
              deactivatedAt: nowIso,
              deactivatedBy: req.adminSession!.email,
              deactivationReason: notes || 'Deactivated by administrator',
            }
          : nextStatus === 'ARCHIVED'
          ? {
              archivedAt: nowIso,
              archivedBy: req.adminSession!.email,
              archiveReason: notes || 'Archived by administrator',
            }
          : decision === 'REACTIVATE'
          ? {
              deactivatedAt: undefined,
              deactivatedBy: undefined,
              deactivationReason: undefined,
              archivedAt: undefined,
              archivedBy: undefined,
              archiveReason: undefined,
            }
          : {}),
        approvalNotes: notes || existing.approvalNotes,
        reviewedBy: req.adminSession!.email,
        reviewedAt: nowIso,
        ...(verifiedResult
          ? {
              electionId: verifiedResult.election.id,
              localGovernment: verifiedResult.lga.name,
              ward: verifiedResult.ward.name,
              wardName: verifiedResult.ward.name,
              pollingUnitName: verifiedResult.pollingUnit.name,
              pollingUnitCode: verifiedResult.pollingUnit.code,
            }
          : canonicalNonActiveWard
          ? {
              localGovernment: canonicalNonActiveWard.lga.name,
              ward: canonicalNonActiveWard.ward.name,
              wardName: canonicalNonActiveWard.ward.name,
              ...(hasExplicitPuId && pollingUnitName ? { pollingUnitName } : {}),
              ...(hasExplicitPuId && pollingUnitCode !== undefined ? { pollingUnitCode } : {}),
            }
          : {}),
        updatedAt: nowIso,
      };

      let assignmentChanges: AgentAssignmentRecord[] = [];
      let activeAssignment: AgentAssignmentRecord | null = null;
      if (verifiedResult) {
        const built = buildVerifiedAssignmentChanges(
          existing.id,
          verifiedResult,
          nowIso,
          reactivateAssignmentId
        );
        assignmentChanges = built.toPersist;
        activeAssignment = built.updatedActive;
      } else if (decision === 'REJECT' || decision === 'SUSPEND' || decision === 'DEACTIVATE' || decision === 'ARCHIVE') {
        assignmentChanges = buildRevokedAssignmentChanges(existing.id, nowIso);
      }

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === existing.id);
      const prevCard = cIdx >= 0 ? electionStore.state.agentIdCards[cIdx] : undefined;
      const nextCard = prevCard ? syncCardRecordWithAgent(prevCard, updated, nowIso) : undefined;

      try {
        await persistAgentGraphToSupabase({
          prevAgent: existing,
          nextAgent: updated,
          assignmentChanges,
          prevCard,
          nextCard,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to save application review decision to PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      electionStore.state.agents[idx] = updated;
      if (assignmentChanges.length > 0) {
        applyAssignmentChangesToMemory(assignmentChanges);
      }
      if (cIdx >= 0 && nextCard) {
        electionStore.state.agentIdCards[cIdx] = nextCard;
      }
      electionStore.saveState();

      electionStore.recordVerification({
        targetType: 'AGENT',
        targetId: updated.id,
        agentId: updated.id,
        decision,
        reviewerEmail: req.adminSession!.email,
        notes:
          notes ||
          (activeAssignment
            ? `Application ${decision === 'REACTIVATE' ? 'reactivated' : 'approved'} and assigned to verified polling unit ${updated.pollingUnitName} (${updated.pollingUnitCode}).`
            : `Application ${decision.toLowerCase()}d by administrator.`),
      });
      electionStore.pushNotification({
        recipientId: updated.id,
        recipientRole: 'AGENT',
        title: `Registration Application ${decision === 'APPROVE' ? 'Approved' : decision === 'REJECT' ? 'Rejected' : decision === 'SUSPEND' ? 'Suspended' : 'Reactivated'}`,
        message:
          notes ||
          (decision === 'APPROVE'
            ? `Your agent account for ${updated.pollingUnitName} (${updated.pollingUnitCode}) is approved and active.`
            : decision === 'REJECT'
            ? 'Your agent registration application was rejected. Contact the constituency office for details.'
            : decision === 'SUSPEND'
            ? 'Your agent account has been temporarily suspended.'
            : 'Your agent account has been reactivated.'),
        category: `AGENT_${decision}`,
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: `Agent Application ${decision}`,
        entityType: 'agent',
        entityId: updated.id,
        status: decision === 'REJECT' || decision === 'SUSPEND' ? 'WARNING' : 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `${decision} for ${updated.fullName || updated.agentName} (@${updated.username || updated.token}). ${activeAssignment ? `Assigned polling_unit_id=${activeAssignment.pollingUnitId}. ` : ''}${notes || ''}`.trim(),
      });

      await storageBackend.flushPendingWrites();

      const agentDecisionEvent =
        decision === 'APPROVE'
          ? 'AGENT_APPROVED'
          : decision === 'REJECT'
          ? 'AGENT_REJECTED'
          : decision === 'SUSPEND'
          ? 'AGENT_SUSPENDED'
          : 'AGENT_REACTIVATED';
      const agentDecisionVerb =
        decision === 'APPROVE'
          ? 'Approved'
          : decision === 'REJECT'
          ? 'Rejected'
          : decision === 'SUSPEND'
          ? 'Suspended'
          : 'Reactivated';

      void dispatchEmailNotification({
        event: agentDecisionEvent,
        subject: `Agent Application ${agentDecisionVerb}: ${updated.fullName || updated.agentName}`,
        heading: `Agent Registration ${agentDecisionVerb}`,
        intro:
          notes ||
          `Agent account for ${updated.fullName || updated.agentName} (${updated.pollingUnitName || 'Polling Unit'}) was ${agentDecisionVerb.toLowerCase()} by ${req.adminSession!.email}.`,
        summary: `Agent ${updated.fullName || updated.agentName} marked ${agentDecisionVerb}`,
        severity: decision === 'REJECT' || decision === 'SUSPEND' ? 'warning' : 'success',
        dedupeKey: `agent-review:${updated.id}:${decision}`,
        recipientEmails: updated.email ? [updated.email] : undefined,
        details: [
          { label: 'Agent Name', value: String(updated.fullName || updated.agentName || '') },
          { label: 'Username', value: updated.username ? `@${updated.username}` : '' },
          { label: 'Decision', value: agentDecisionVerb },
          { label: 'Polling Unit', value: `${updated.pollingUnitName || 'Pending'} (${updated.pollingUnitCode || 'N/A'})` },
          { label: 'Reviewed By', value: req.adminSession!.email },
          { label: 'Notes', value: notes || '' },
        ],
      }).catch(() => undefined);

      return res.json({
        ...electionStore.sanitizeAgentForAdmin(updated),
        ...(activeAssignment ? { assignment: activeAssignment } : {}),
      });
    }
  );

  // Admin updates agent profile, assignments, or status
  app.put(
    '/api/admin/agents/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });
      const existing = electionStore.state.agents[idx];
      const parsedUpdate = adminUpdateAgentSchema.safeParse(req.body || {});
      if (!parsedUpdate.success) {
        return res.status(400).json({ error: formatZodError(parsedUpdate.error) });
      }

      const d = parsedUpdate.data;
      const allowedUpdates: Partial<StoredAgentRecord> = {};
      if (typeof d.agentName === 'string' && d.agentName.trim()) {
        allowedUpdates.agentName = d.agentName.trim().slice(0, 120);
        allowedUpdates.fullName = allowedUpdates.agentName;
      }
      if (typeof d.phone === 'string') allowedUpdates.phone = d.phone.trim().slice(0, 32);
      if (typeof d.email === 'string') allowedUpdates.email = d.email.trim().slice(0, 120) || undefined;
      if (typeof d.partyName === 'string' && d.partyName.trim()) {
        allowedUpdates.partyName = d.partyName.trim().toUpperCase().slice(0, 40);
      }
      if (typeof d.designation === 'string' && d.designation.trim()) {
        allowedUpdates.designation = d.designation.trim().slice(0, 80);
      }

      if (d.status !== undefined) {
        const statusCheck = normalizeAgentStatusStrict(d.status);
        if (!statusCheck.ok) {
          return res.status(400).json({ error: statusCheck.error, code: 'INVALID_AGENT_STATUS' });
        }
        allowedUpdates.status = statusCheck.value;
      } else {
        const existingStatusCheck = normalizeAgentStatusStrict(existing.status);
        if (!existingStatusCheck.ok) {
          return res.status(400).json({ error: existingStatusCheck.error, code: 'INVALID_AGENT_STATUS' });
        }
      }

      if (d.idCardStatus !== undefined) {
        const idCardCheck = normalizeIdCardStatusStrict(d.idCardStatus);
        if (!idCardCheck.ok) {
          return res.status(400).json({ error: idCardCheck.error, code: 'INVALID_ID_CARD_STATUS' });
        }
        allowedUpdates.idCardStatus = idCardCheck.value;
      }

      const suppliedPuId = (d.pollingUnitId || '').trim();
      const suppliedLgaId = (d.lgaId || '').trim();
      const suppliedWardId = (d.wardId || '').trim();
      const suppliedElectionId = (d.electionId || '').trim() || undefined;
      const hasLocationInput = Boolean(
        suppliedPuId ||
          suppliedLgaId ||
          d.localGovernment !== undefined ||
          suppliedWardId ||
          d.ward !== undefined ||
          d.pollingUnitName !== undefined ||
          d.pollingUnitCode !== undefined
      );

      const targetStatus = allowedUpdates.status ?? existing.status;
      const isOperationalTarget =
        targetStatus === 'ACTIVE' || targetStatus === 'VERIFIED' || targetStatus === 'SUBMITTED';
      const wasOperational =
        existing.status === 'ACTIVE' || existing.status === 'VERIFIED' || existing.status === 'SUBMITTED';

      let verifiedResult:
        | {
            election: ElectionRecord;
            lga: LgaRecord;
            ward: WardRecord;
            pollingUnit: PollingUnitRecord;
          }
        | null = null;
      let reactivateAssignmentId: string | undefined;
      let canonicalNonActiveWard: { lga: LgaRecord; ward: WardRecord } | null = null;

      if (suppliedPuId) {
        const check = resolveVerifiedElectionAndPollingUnit({
          agentId: existing.id,
          electionId: suppliedElectionId,
          pollingUnitId: suppliedPuId,
          lgaId: suppliedLgaId || undefined,
          localGovernment: d.localGovernment,
          wardId: suppliedWardId || undefined,
          ward: d.ward,
          pollingUnitName: d.pollingUnitName,
          pollingUnitCode: d.pollingUnitCode,
          ignoreConflict: !isOperationalTarget,
        });
        if (!check.ok) {
          return res.status(check.status).json({ error: check.error, code: check.code });
        }
        verifiedResult = {
          election: check.election,
          lga: check.lga,
          ward: check.ward,
          pollingUnit: check.pollingUnit,
        };
      } else if (hasLocationInput) {
        if (isOperationalTarget) {
          const check = resolveVerifiedElectionAndPollingUnit({
            agentId: existing.id,
            electionId: suppliedElectionId,
            lgaId: suppliedLgaId || undefined,
            localGovernment: d.localGovernment ?? existing.localGovernment,
            wardId: suppliedWardId || undefined,
            ward: d.ward ?? existing.ward ?? existing.wardName,
            pollingUnitName: d.pollingUnitName ?? existing.pollingUnitName,
            pollingUnitCode: d.pollingUnitCode ?? existing.pollingUnitCode,
          });
          if (!check.ok) {
            return res.status(check.status).json({ error: check.error, code: check.code });
          }
          verifiedResult = {
            election: check.election,
            lga: check.lga,
            ward: check.ward,
            pollingUnit: check.pollingUnit,
          };
        } else {
          const wardCheck = resolveCanonicalWard(
            {
              lgaId: suppliedLgaId || undefined,
              localGovernment: d.localGovernment ?? existing.localGovernment,
              wardId: suppliedWardId || undefined,
              ward: d.ward ?? existing.ward ?? existing.wardName,
            },
            electionStore.state.lgas,
            electionStore.state.wards
          );
          if (!wardCheck.ok) {
            return res.status(wardCheck.status).json({ error: wardCheck.error, code: wardCheck.code });
          }
          canonicalNonActiveWard = { lga: wardCheck.lga, ward: wardCheck.ward };
        }
      } else if (isOperationalTarget && !wasOperational) {
        const priorAssignment = findLatestAgentAssignment(existing.id, suppliedElectionId || existing.electionId);
        const check = priorAssignment
          ? resolveVerifiedElectionAndPollingUnit({
              agentId: existing.id,
              electionId: priorAssignment.electionId,
              pollingUnitId: priorAssignment.pollingUnitId,
            })
          : resolveVerifiedElectionAndPollingUnit({
              agentId: existing.id,
              electionId: suppliedElectionId || existing.electionId,
              localGovernment: existing.localGovernment,
              ward: existing.ward ?? existing.wardName,
              pollingUnitName: existing.pollingUnitName,
              pollingUnitCode: existing.pollingUnitCode,
            });
        if (!check.ok) {
          return res.status(check.status).json({ error: check.error, code: check.code });
        }
        verifiedResult = {
          election: check.election,
          lga: check.lga,
          ward: check.ward,
          pollingUnit: check.pollingUnit,
        };
        reactivateAssignmentId = priorAssignment?.id;
      }

      const nowIso = new Date().toISOString();
      const updated: StoredAgentRecord = {
        ...existing,
        ...allowedUpdates,
        ...(verifiedResult
          ? {
              electionId: verifiedResult.election.id,
              localGovernment: verifiedResult.lga.name,
              ward: verifiedResult.ward.name,
              wardName: verifiedResult.ward.name,
              pollingUnitName: verifiedResult.pollingUnit.name,
              pollingUnitCode: verifiedResult.pollingUnit.code,
            }
          : {
              ...(canonicalNonActiveWard
                ? {
                    localGovernment: canonicalNonActiveWard.lga.name,
                    ward: canonicalNonActiveWard.ward.name,
                    wardName: canonicalNonActiveWard.ward.name,
                  }
                : {}),
              ...(d.pollingUnitName !== undefined ? { pollingUnitName: d.pollingUnitName } : {}),
              ...(d.pollingUnitCode !== undefined ? { pollingUnitCode: d.pollingUnitCode } : {}),
            }),
        updatedAt: nowIso,
      };

      let assignmentChanges: AgentAssignmentRecord[] = [];
      let activeAssignment: AgentAssignmentRecord | null = null;
      if (isOperationalTarget && verifiedResult) {
        const built = buildVerifiedAssignmentChanges(
          existing.id,
          verifiedResult,
          nowIso,
          reactivateAssignmentId
        );
        assignmentChanges = built.toPersist;
        activeAssignment = built.updatedActive;
      } else if (!isOperationalTarget) {
        assignmentChanges = buildRevokedAssignmentChanges(existing.id, nowIso);
      }

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === existing.id);
      const prevCard = cIdx >= 0 ? electionStore.state.agentIdCards[cIdx] : undefined;
      let nextCard = prevCard ? syncCardRecordWithAgent(prevCard, updated, nowIso) : undefined;
      if (nextCard && allowedUpdates.idCardStatus) {
        if (
          allowedUpdates.idCardStatus === 'APPROVED' ||
          allowedUpdates.idCardStatus === 'REJECTED' ||
          allowedUpdates.idCardStatus === 'PENDING_APPROVAL'
        ) {
          nextCard = { ...nextCard, verificationStatus: allowedUpdates.idCardStatus };
        }
      }

      try {
        await persistAgentGraphToSupabase({
          prevAgent: existing,
          nextAgent: updated,
          assignmentChanges,
          prevCard,
          nextCard,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to save agent update to PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      electionStore.state.agents[idx] = updated;
      if (assignmentChanges.length > 0) {
        applyAssignmentChangesToMemory(assignmentChanges);
      }
      if (cIdx >= 0 && nextCard) {
        electionStore.state.agentIdCards[cIdx] = nextCard;
      }
      electionStore.saveState();

      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Updated Agent Assignment',
        entityType: 'agent',
        entityId: existing.id,
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Updated agent ${updated.agentName} (${updated.status}).${activeAssignment ? ` Assigned polling_unit_id=${activeAssignment.pollingUnitId}.` : ''}`,
      });
      await storageBackend.flushPendingWrites();

      return res.json({
        ...electionStore.sanitizeAgentForAdmin(updated),
        ...(activeAssignment ? { assignment: activeAssignment } : {}),
      });
    }
  );

  app.get(
    '/api/admin/agents/:id/delete-preview',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      try {
        await ensureElectionFreshFromSupabase();
      } catch (err: any) {
        return res.status(503).json({
          error: err?.message || 'Unable to verify agent records against database.',
          code: 'DATABASE_UNAVAILABLE',
        });
      }

      const target = electionStore.state.agents.find((a) => a.id === req.params.id);
      if (!target) {
        return res.status(404).json({ error: 'Agent not found.' });
      }

      const targetTokens = Array.from(
        new Set(
          [target.id, target.token, target.uniqueToken]
            .map((t) => String(t || '').trim())
            .filter(Boolean)
        )
      );
      const tokenSet = new Set(targetTokens);

      const memReports = electionStore.state.electionReports.filter((r) => {
        const repAgentId = (r as unknown as { agentId?: string }).agentId;
        if (repAgentId === target.id) return true;
        return Boolean(r.linkId && tokenSet.has(String(r.linkId).trim()));
      });
      const memReportIds = new Set(memReports.map((r) => r.id));

      const memEc8a = electionStore.state.ec8aDocuments.filter((d) =>
        d.agentId ? d.agentId === target.id : Boolean(d.reportId && memReportIds.has(d.reportId))
      );
      const memIncidents = electionStore.state.electionIncidents.filter((inc) =>
        inc.agentId ? inc.agentId === target.id : Boolean(inc.linkId && tokenSet.has(String(inc.linkId).trim()))
      );
      const memCards = electionStore.state.agentIdCards.filter((c) => c.agentId === target.id);
      const memAssignments = electionStore.state.agentAssignments.filter((asg) => asg.agentId === target.id);
      const memScores = electionStore.state.candidateVoteScores.filter((s) => memReportIds.has(s.reportId));
      const memNotifications = electionStore.state.notifications.filter(
        (n) =>
          n.recipientRole === 'AGENT' &&
          (n.recipientId === target.id || tokenSet.has(String(n.recipientId || '').trim()))
      );
      const memVerifications = electionStore.state.verificationRecords.filter((v) => v.agentId === target.id);

      const discovered = await discoverAgentRecordsInSupabase({
        agentId: target.id,
        tokens: targetTokens,
        knownCardTokens: memCards.map((c) => c.qrVerificationToken).filter(Boolean),
      });

      const allReportIds = new Set([...memReportIds, ...discovered.reportIds]);
      const allEc8aIds = new Set([...memEc8a.map((d) => d.id), ...discovered.ec8aIds]);
      const allIncidentIds = new Set([...memIncidents.map((i) => i.id), ...discovered.incidentIds]);
      const allCardIds = new Set([...memCards.map((c) => c.id), ...discovered.cardIds]);
      const allNotificationIds = new Set([...memNotifications.map((n) => n.id), ...discovered.notificationIds]);
      const allVerificationIds = new Set([...memVerifications.map((v) => v.id), ...discovered.verificationRecordIds]);

      const mediaIdSet = new Set<string>([
        ...findAgentOwnedUploadIds(target.id),
        ...discovered.ownedMediaAssets.map((m) => m.id),
      ]);
      for (const rawUrl of [
        target.passportPhotoUrl,
        discovered.agentPassportPhotoUrl,
        ...memCards.map((c) => c.passportPhotoUrl),
        ...discovered.cardPhotoUrls,
        ...memReports.map((r) => r.ec8aPhotoUrl),
        ...discovered.reportUrls,
        ...memEc8a.map((d) => d.fileUrl),
        ...discovered.ec8aUrls,
      ]) {
        const extracted = extractUploadIdFromUrl(rawUrl);
        if (extracted) mediaIdSet.add(extracted);
      }

      const reportStatusBreakdown = { ...discovered.reportStatusCounts };
      for (const r of memReports) {
        if (discovered.reportIds.includes(r.id)) continue;
        const st = String((r as unknown as { status?: string; verificationStatus?: string }).verificationStatus || (r as unknown as { status?: string }).status || '').trim().toUpperCase();
        if (st === 'VERIFIED' || st === 'APPROVED') reportStatusBreakdown.approved += 1;
        else if (st === 'REJECTED') reportStatusBreakdown.rejected += 1;
        else if (st === 'DRAFT') reportStatusBreakdown.draft += 1;
        else reportStatusBreakdown.pending += 1;
      }

      return res.json({
        agentId: target.id,
        fullName: target.fullName || target.agentName,
        pollingUnitCode: target.pollingUnitCode || target.pollingUnitName || 'Unassigned',
        counts: {
          assignments: Math.max(memAssignments.length, discovered.assignmentCount),
          idCards: allCardIds.size,
          electionReports: allReportIds.size,
          reportStatusBreakdown,
          candidateVoteScores: Math.max(memScores.length, discovered.voteScoreCount),
          ec8aDocuments: allEc8aIds.size,
          incidents: allIncidentIds.size,
          notifications: allNotificationIds.size,
          verificationRecords: allVerificationIds.size,
          mediaAssets: mediaIdSet.size,
        },
      });
    }
  );

  // ==================== LIFECYCLE SEPARATION: DEACTIVATE / REACTIVATE / ASSIGNMENT REMOVAL / SINGLE REPORT DELETE ====================

  app.post(
    '/api/admin/agents/:id/deactivate',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });

      const parsed = adminDeactivateAgentSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      const existing = electionStore.state.agents[idx];
      const { mode, reason, revokeAssignment } = parsed.data;
      const nowIso = new Date().toISOString();
      const targetStatus = mode === 'ARCHIVE' ? 'ARCHIVED' : 'DEACTIVATED';
      const cleanReason =
        reason || (mode === 'ARCHIVE' ? 'Archived by administrator (account & identity preserved).' : 'Deactivated by administrator (account & identity preserved).');

      try {
        await deactivateAgentSoftInSupabase({
          agentId: existing.id,
          mode,
          actorEmail: req.adminSession!.email,
          reason: cleanReason,
          revokeAssignment,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to deactivate agent in database.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      const updated: StoredAgentRecord = {
        ...existing,
        status: targetStatus,
        isActive: false,
        approvalNotes: cleanReason,
        reviewedBy: req.adminSession!.email,
        reviewedAt: nowIso,
        updatedAt: nowIso,
        ...(mode === 'ARCHIVE'
          ? { archivedAt: nowIso, archivedBy: req.adminSession!.email, archiveReason: cleanReason }
          : { deactivatedAt: nowIso, deactivatedBy: req.adminSession!.email, deactivationReason: cleanReason }),
      };

      electionStore.state.agents[idx] = updated;
      if (revokeAssignment) {
        electionStore.state.agentAssignments = electionStore.state.agentAssignments.map((asg) =>
          asg.agentId === existing.id && asg.status === 'ACTIVE'
            ? { ...asg, status: 'SUSPENDED', updatedAt: nowIso }
            : asg
        );
      }
      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === existing.id);
      if (cIdx >= 0) {
        electionStore.state.agentIdCards[cIdx] = {
          ...electionStore.state.agentIdCards[cIdx],
          verificationStatus: 'REVOKED',
          adminNotes: cleanReason,
          updatedAt: nowIso,
        };
      }

      const sessionsToRevoke = electionStore.state.agentSessions.filter((s) => s.agentId === existing.id);
      for (const ses of sessionsToRevoke) {
        electionStore.revokeAgentSession(ses.id, ses.expiresAt);
      }

      electionStore.saveState();
      electionStore.recordVerification({
        targetType: 'AGENT',
        targetId: updated.id,
        agentId: updated.id,
        decision: targetStatus,
        reviewerEmail: req.adminSession!.email,
        notes: cleanReason,
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: mode === 'ARCHIVE' ? 'Archived Agent Account (Preserved Identity)' : 'Deactivated Agent Account (Preserved Identity)',
        entityType: 'agent',
        entityId: updated.id,
        status: 'WARNING',
        ip: authEngine.getClientIp(req),
        details: `${targetStatus} agent ${updated.fullName || updated.agentName} (@${updated.username || updated.token}). Credentials, registration details, and submitted reports remain intact.`,
      });
      await storageBackend.flushPendingWrites();

      return res.json({
        success: true,
        agent: electionStore.sanitizeAgentForAdmin(updated),
      });
    }
  );

  app.post(
    '/api/admin/agents/:id/reactivate',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const idx = electionStore.state.agents.findIndex((a) => a.id === req.params.id);
      if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });

      const existing = electionStore.state.agents[idx];
      const nowIso = new Date().toISOString();
      const targetStatus: 'VERIFIED' | 'ACTIVE' = existing.idCardStatus === 'APPROVED' ? 'VERIFIED' : 'ACTIVE';

      const priorAssignment = findLatestAgentAssignment(existing.id, existing.electionId);
      let canRestoreAssignment = false;
      if (priorAssignment) {
        const occupied = electionStore.state.agentAssignments.some(
          (asg) =>
            asg.agentId !== existing.id &&
            asg.electionId === priorAssignment.electionId &&
            asg.pollingUnitId === priorAssignment.pollingUnitId &&
            asg.status === 'ACTIVE'
        );
        canRestoreAssignment = !occupied;
      }

      try {
        await reactivateAgentSoftInSupabase({
          agentId: existing.id,
          actorEmail: req.adminSession!.email,
          targetStatus,
          reactivateAssignment: canRestoreAssignment,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to reactivate agent account.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      const updated: StoredAgentRecord = {
        ...existing,
        status: targetStatus,
        isActive: true,
        deactivatedAt: undefined,
        deactivatedBy: undefined,
        deactivationReason: undefined,
        archivedAt: undefined,
        archivedBy: undefined,
        archiveReason: undefined,
        reviewedBy: req.adminSession!.email,
        reviewedAt: nowIso,
        updatedAt: nowIso,
      };
      electionStore.state.agents[idx] = updated;

      let restoredAssignment: AgentAssignmentRecord | null = null;
      if (priorAssignment && canRestoreAssignment) {
        electionStore.state.agentAssignments = electionStore.state.agentAssignments.map((asg) => {
          if (asg.id === priorAssignment.id) {
            restoredAssignment = { ...asg, status: 'ACTIVE', updatedAt: nowIso };
            return restoredAssignment;
          }
          return asg;
        });
      }

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === existing.id);
      if (cIdx >= 0) {
        const restoredCard: AgentIdCardRecord = {
          ...syncCardRecordWithAgent(electionStore.state.agentIdCards[cIdx], updated, nowIso),
          verificationStatus: existing.idCardStatus === 'APPROVED' ? 'APPROVED' : 'PENDING_APPROVAL',
          adminNotes: 'Reactivated by administrator.',
        };
        electionStore.state.agentIdCards[cIdx] = restoredCard;
        await syncAgentIdCardToSupabase(restoredCard).catch(() => undefined);
      }

      electionStore.saveState();
      electionStore.recordVerification({
        targetType: 'AGENT',
        targetId: updated.id,
        agentId: updated.id,
        decision: 'REACTIVATED',
        reviewerEmail: req.adminSession!.email,
        notes: 'Agent account reactivated with preserved identity and credentials.',
      });
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Reactivated Agent Account',
        entityType: 'agent',
        entityId: updated.id,
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Reactivated agent ${updated.fullName || updated.agentName} (${targetStatus}).`,
      });
      await storageBackend.flushPendingWrites();

      return res.json({
        success: true,
        agent: electionStore.sanitizeAgentForAdmin(updated),
        assignmentRestored: Boolean(restoredAssignment),
        ...(restoredAssignment ? { assignment: restoredAssignment } : {}),
      });
    }
  );

  const handleRemoveAgentAssignment = async (req: AuthenticatedRequest, res: express.Response) => {
    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const agentId = req.params.id || req.params.agentId;
    const idx = electionStore.state.agents.findIndex((a) => a.id === agentId);
    if (idx === -1) return res.status(404).json({ error: 'Agent not found.' });

    const parsed = adminRemoveAssignmentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: formatZodError(parsed.error) });
    }

    const existing = electionStore.state.agents[idx];
    const mode = parsed.data.mode;
    const nowIso = new Date().toISOString();
    const assignments = electionStore.state.agentAssignments.filter((a) => a.agentId === existing.id);
    let rawAssignmentRows: Record<string, unknown>[] = [];
    if (isSupabaseDbReady()) {
      rawAssignmentRows = await fetchRawRowsByEq<Record<string, unknown>>('agent_assignments', 'agent_id', existing.id).catch(() => []);
    }

    if (assignments.length === 0 && rawAssignmentRows.length === 0) {
      return res.status(404).json({
        error: 'No polling unit assignment found for this agent.',
        code: 'NO_ASSIGNMENT_FOUND',
      });
    }

    const primaryRow = rawAssignmentRows[0] || (assignments[0] as unknown as Record<string, unknown>);
    const primaryAssignmentId = String((primaryRow as Record<string, unknown>).id || `asg-${existing.id}`);
    const reason =
      parsed.data.reason ||
      'Polling unit assignment removed by administrator (agent identity, credentials, and reports preserved).';

    let backupEntryId: string | undefined;
    if (mode === 'DELETE') {
      const backupEntry = await createVerifiedDeleteBackup({
        moduleKey: 'agent_assignments',
        sourceTable: 'agent_assignments',
        sourceRecordId: primaryAssignmentId,
        recordTitle: `PU Assignment — ${existing.fullName || existing.agentName} (${existing.pollingUnitName})`,
        recordSummary: `Agent ID: ${existing.id} • PU: ${existing.pollingUnitCode || existing.pollingUnitName} • Ward: ${existing.ward || existing.wardName}`,
        actor: { email: req.adminSession!.email, role: req.adminSession!.role },
        deletionReason: reason,
        primaryRowSnapshot: primaryRow,
        relatedRecordsSnapshot:
          rawAssignmentRows.length > 1
            ? [{ table: 'agent_assignments', onConflict: 'id', rows: rawAssignmentRows }]
            : [],
        storeSnapshot: {
          agentId: existing.id,
          assignments,
        },
        dependenciesSummary: {
          agentId: existing.id,
          assignmentCount: Math.max(assignments.length, rawAssignmentRows.length),
          identityPreserved: true,
        },
      });
      backupEntryId = backupEntry.id;
    }

    try {
      await removeAgentAssignmentsInSupabase({ agentId: existing.id, mode });
    } catch (err: any) {
      if (backupEntryId) {
        await recordLiveDeletionOutcome({
          entryId: backupEntryId,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'agent_assignments',
          sourceTable: 'agent_assignments',
          sourceRecordId: primaryAssignmentId,
          succeeded: false,
          errorMessage: err instanceof Error ? err.message : 'Assignment removal failed in PostgreSQL',
        }).catch(() => undefined);
      }
      const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Unable to remove polling unit assignment.',
        ...(err?.code ? { code: err.code } : {}),
      });
    }

    if (mode === 'DELETE') {
      electionStore.state.agentAssignments = electionStore.state.agentAssignments.filter(
        (asg) => asg.agentId !== existing.id
      );
    } else {
      electionStore.state.agentAssignments = electionStore.state.agentAssignments.map((asg) =>
        asg.agentId === existing.id ? { ...asg, status: 'SUSPENDED', updatedAt: nowIso } : asg
      );
    }

    // Preserve agent's identity, credentials, status, ID card status, and historical reports;
    // only mark polling unit as Unassigned and allow login to continue.
    const updatedAgent: StoredAgentRecord = {
      ...existing,
      pollingUnitName: 'Unassigned — Awaiting Assignment',
      pollingUnitCode: '',
      approvalNotes: reason,
      updatedAt: nowIso,
    };
    electionStore.state.agents[idx] = updatedAgent;
    await syncAgentToSupabase(updatedAgent).catch(() => undefined);

    if (backupEntryId) {
      await recordLiveDeletionOutcome({
        entryId: backupEntryId,
        actor: { email: req.adminSession!.email, role: req.adminSession!.role },
        moduleKey: 'agent_assignments',
        sourceTable: 'agent_assignments',
        sourceRecordId: primaryAssignmentId,
        succeeded: true,
      }).catch(() => undefined);
    }

    electionStore.saveState();
    electionStore.logAudit({
      actorEmail: req.adminSession!.email,
      actorRole: req.adminSession!.role,
      action: 'Removed Agent Polling Unit Assignment',
      entityType: 'agent_assignment',
      entityId: primaryAssignmentId,
      status: 'WARNING',
      ip: authEngine.getClientIp(req),
      details: `Removed assignment (${mode}) for ${existing.fullName || existing.agentName} (${existing.id}). Original agent identity, credentials, and reports preserved.`,
    });
    await electionStore.flushSupabaseSyncs();
    await storageBackend.flushPendingWrites();

    return res.json({
      success: true,
      ...(backupEntryId ? { backupEntryId } : {}),
      agent: electionStore.sanitizeAgentForAdmin(updatedAgent),
      identityPreserved: true,
    });
  };

  app.delete(
    '/api/admin/agents/:id/assignment',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    handleRemoveAgentAssignment
  );
  app.delete(
    '/api/admin/assignments/:agentId',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    handleRemoveAgentAssignment
  );

  // Safe Single Election Report Deletion — NEVER deletes or modifies the submitting agent's identity/credentials/assignment!
  app.delete(
    '/api/admin/reports/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const reportIdx = electionStore.state.electionReports.findIndex((r) => r.id === req.params.id);
      if (reportIdx === -1) {
        return res.status(404).json({ error: 'Election report not found.' });
      }
      const parsed = adminDeleteSingleReportSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: formatZodError(parsed.error) });
      }

      const targetReport = electionStore.state.electionReports[reportIdx];
      const repAgentId = (targetReport as unknown as { agentId?: string }).agentId;
      const matchedAgentIdx = electionStore.state.agents.findIndex(
        (a) =>
          (repAgentId && a.id === repAgentId) ||
          (targetReport.linkId &&
            (a.id === targetReport.linkId || a.token === targetReport.linkId || a.uniqueToken === targetReport.linkId))
      );
      const matchedAgent = matchedAgentIdx >= 0 ? electionStore.state.agents[matchedAgentIdx] : undefined;

      const voteScoresToDelete = electionStore.state.candidateVoteScores.filter(
        (s) => s.reportId === targetReport.id
      );
      const ec8aToDelete = electionStore.state.ec8aDocuments.filter(
        (d) => d.reportId === targetReport.id
      );
      const ec8aIdSet = new Set(ec8aToDelete.map((d) => d.id));
      const verifsToDelete = electionStore.state.verificationRecords.filter(
        (v) => v.targetId === targetReport.id || ec8aIdSet.has(v.targetId || '')
      );

      // Determine whether this agent has any other reports left after deleting this one
      const remainingAgentReports = matchedAgent
        ? electionStore.state.electionReports.filter((r) => {
            if (r.id === targetReport.id) return false;
            const rAid = (r as unknown as { agentId?: string }).agentId;
            return (
              rAid === matchedAgent.id ||
              r.linkId === matchedAgent.id ||
              r.linkId === matchedAgent.token ||
              r.linkId === matchedAgent.uniqueToken
            );
          })
        : [];
      const shouldResetIsUsed =
        Boolean(matchedAgent) &&
        remainingAgentReports.length === 0 &&
        parsed.data.resetAgentSubmissionStatus !== false;

      // Collect media exclusive to this report (never touching passport photos or other reports)
      const candidateMediaIds = new Set<string>();
      const candidateStorageObjects = new Map<string, { bucket: string; storagePath: string }>();
      const stillReferencedIds = options?.collectExternalReferencedUploadIds
        ? options.collectExternalReferencedUploadIds()
        : new Set<string>();
      const stillReferencedStorageKeys = new Set<string>();

      const addUploadFromUrl = (set: Set<string>, rawUrl?: string | null) => {
        const extracted = extractUploadIdFromUrl(rawUrl);
        if (extracted) set.add(extracted);
      };
      const addStorageFromUrl = (map: Map<string, { bucket: string; storagePath: string }>, rawUrl?: string | null) => {
        const parsedUrl = parseSupabaseStorageUrl(rawUrl);
        if (parsedUrl && !parsedUrl.storagePath.includes('..')) {
          map.set(`${parsedUrl.bucket}:${parsedUrl.storagePath}`, parsedUrl);
        }
      };
      addUploadFromUrl(candidateMediaIds, targetReport.ec8aPhotoUrl);
      addStorageFromUrl(candidateStorageObjects, targetReport.ec8aPhotoUrl);
      for (const doc of ec8aToDelete) {
        addUploadFromUrl(candidateMediaIds, doc.fileUrl);
        addStorageFromUrl(candidateStorageObjects, doc.fileUrl);
      }

      const protectUrl = (rawUrl?: string | null) => {
        addUploadFromUrl(stillReferencedIds, rawUrl);
        const parsedUrl = parseSupabaseStorageUrl(rawUrl);
        if (parsedUrl) stillReferencedStorageKeys.add(`${parsedUrl.bucket}:${parsedUrl.storagePath}`);
      };
      for (const ag of electionStore.state.agents) protectUrl(ag.passportPhotoUrl);
      for (const card of electionStore.state.agentIdCards) protectUrl(card.passportPhotoUrl);
      for (const rep of electionStore.state.electionReports) {
        if (rep.id !== targetReport.id) protectUrl(rep.ec8aPhotoUrl);
      }
      for (const doc of electionStore.state.ec8aDocuments) {
        if (doc.reportId !== targetReport.id) protectUrl(doc.fileUrl);
      }

      let primaryReportRow = mapElectionReportToRow(targetReport as unknown as Record<string, unknown>);
      const relatedRecordsSnapshot: Array<{ table: string; onConflict?: string; rows: Record<string, unknown>[] }> = [];
      if (isSupabaseDbReady()) {
        const [rawReports, rawScores, rawEc8a, rawVerifs] = await Promise.all([
          fetchRawRowsByEq<Record<string, unknown>>('election_reports', 'id', targetReport.id).catch(() => []),
          fetchRawRowsByEq<Record<string, unknown>>('candidate_vote_scores', 'report_id', targetReport.id).catch(() => []),
          fetchRawRowsByEq<Record<string, unknown>>('ec8a_documents', 'report_id', targetReport.id).catch(() => []),
          fetchRawRowsIn<Record<string, unknown>>(
            'verification_records',
            'target_id',
            [targetReport.id, ...Array.from(ec8aIdSet)]
          ).catch(() => []),
        ]);
        if (rawReports.length > 0) primaryReportRow = rawReports[0];
        if (rawScores.length > 0) relatedRecordsSnapshot.push({ table: 'candidate_vote_scores', onConflict: 'id', rows: rawScores });
        if (rawEc8a.length > 0) relatedRecordsSnapshot.push({ table: 'ec8a_documents', onConflict: 'id', rows: rawEc8a });
        if (rawVerifs.length > 0) relatedRecordsSnapshot.push({ table: 'verification_records', onConflict: 'id', rows: rawVerifs });
      } else {
        if (voteScoresToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'candidate_vote_scores', onConflict: 'id', rows: voteScoresToDelete as unknown as Record<string, unknown>[] });
        }
        if (ec8aToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'ec8a_documents', onConflict: 'id', rows: ec8aToDelete as unknown as Record<string, unknown>[] });
        }
        if (verifsToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'verification_records', onConflict: 'id', rows: verifsToDelete as unknown as Record<string, unknown>[] });
        }
      }

      const mediaItemsToArchive = await buildElectionMediaCandidates(
        candidateMediaIds,
        candidateStorageObjects,
        stillReferencedIds,
        stillReferencedStorageKeys
      );

      let backupEntryId: string;
      try {
        const backupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'election_reports',
          sourceTable: 'election_reports',
          sourceRecordId: targetReport.id,
          recordTitle: `${targetReport.pollingUnitName || 'Polling Unit Report'} (${targetReport.pollingUnitCode || targetReport.id})`,
          recordSummary: `Agent: ${targetReport.agentName || matchedAgent?.fullName || 'Agent'} • Valid Votes: ${targetReport.totalValidVotes} • Danmaje: ${targetReport.danmajeVotes}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason:
            parsed.data.reason ||
            'Single election report deleted by administrator (agent identity, credentials, and assignment preserved)',
          primaryRowSnapshot: primaryReportRow,
          relatedRecordsSnapshot,
          storeSnapshot: {
            electionReports: [targetReport],
            candidateVoteScores: voteScoresToDelete,
            ec8aDocuments: ec8aToDelete,
            verificationRecords: verifsToDelete,
          },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          dependenciesSummary: {
            agentId: matchedAgent?.id || null,
            agentPreserved: true,
            voteScoresCount: voteScoresToDelete.length,
            ec8aCount: ec8aToDelete.length,
            verificationRecordsCount: verifsToDelete.length,
          },
        });
        backupEntryId = backupEntry.id;
      } catch (backupErr: any) {
        const statusCode =
          typeof backupErr?.statusCode === 'number' && backupErr.statusCode >= 400 && backupErr.statusCode < 600
            ? backupErr.statusCode
            : 500;
        return res.status(statusCode).json({
          error:
            backupErr instanceof Error
              ? backupErr.message
              : 'Pre-delete backup failed; election report was NOT deleted.',
          code: backupErr?.code || 'BACKUP_VERIFICATION_FAILED',
        });
      }

      try {
        await deleteSingleElectionReportFromSupabase({
          reportId: targetReport.id,
          agentId: matchedAgent?.id || null,
          resetAgentIsUsed: shouldResetIsUsed,
        });
      } catch (err: any) {
        await recordLiveDeletionOutcome({
          entryId: backupEntryId,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'election_reports',
          sourceTable: 'election_reports',
          sourceRecordId: targetReport.id,
          succeeded: false,
          errorMessage: err instanceof Error ? err.message : 'PostgreSQL report delete failed',
        }).catch(() => undefined);
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to delete election report in PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      // Clean up exclusive report EC8A media after backup & DB delete succeed
      await cleanupExclusiveUploadIds(candidateMediaIds, stillReferencedIds, { force: true }).catch(() => undefined);
      if (isSupabaseAdminConfigured()) {
        for (const [key, ref] of candidateStorageObjects.entries()) {
          if (stillReferencedStorageKeys.has(key)) continue;
          await deleteFileFromSupabaseStorage(ref.bucket, ref.storagePath).catch(() => undefined);
        }
      }

      // Mutate in-memory state for THIS report only — agent identity, credentials & assignment stay untouched!
      electionStore.state.electionReports = electionStore.state.electionReports.filter(
        (r) => r.id !== targetReport.id
      );
      electionStore.state.candidateVoteScores = electionStore.state.candidateVoteScores.filter(
        (s) => s.reportId !== targetReport.id
      );
      electionStore.state.ec8aDocuments = electionStore.state.ec8aDocuments.filter(
        (d) => d.reportId !== targetReport.id
      );
      electionStore.state.verificationRecords = electionStore.state.verificationRecords.filter(
        (v) => v.targetId !== targetReport.id && !ec8aIdSet.has(v.targetId || '')
      );

      let updatedAgent: StoredAgentRecord | undefined;
      if (matchedAgentIdx >= 0 && shouldResetIsUsed) {
        const cur = electionStore.state.agents[matchedAgentIdx];
        updatedAgent = {
          ...cur,
          isUsed: false,
          status: cur.status === 'SUBMITTED' ? (cur.idCardStatus === 'APPROVED' ? 'VERIFIED' : 'ACTIVE') : cur.status,
          updatedAt: new Date().toISOString(),
        };
        electionStore.state.agents[matchedAgentIdx] = updatedAgent;
      }

      await recordLiveDeletionOutcome({
        entryId: backupEntryId,
        actor: { email: req.adminSession!.email, role: req.adminSession!.role },
        moduleKey: 'election_reports',
        sourceTable: 'election_reports',
        sourceRecordId: targetReport.id,
        succeeded: true,
      }).catch(() => undefined);

      electionStore.saveState();
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Deleted Single Election Report (Agent Preserved)',
        entityType: 'election_report',
        entityId: targetReport.id,
        status: 'WARNING',
        ip: authEngine.getClientIp(req),
        details: `Deleted report ${targetReport.id} (${targetReport.pollingUnitName}). Agent ${matchedAgent?.id || 'N/A'} identity, registration details, and assignment were preserved.`,
      });
      await electionStore.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();

      return res.json({
        success: true,
        backupEntryId,
        deletedReportId: targetReport.id,
        agentPreserved: true,
        ...(updatedAgent ? { agent: electionStore.sanitizeAgentForAdmin(updatedAgent) } : {}),
      });
    }
  );

  app.delete(
    '/api/admin/agents/:id',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      try {
        await ensureElectionFreshFromSupabase();
      } catch (err: any) {
        return res.status(503).json({
          error: err?.message || 'Unable to verify agent records against database.',
          code: 'DATABASE_UNAVAILABLE',
        });
      }

      const target = electionStore.state.agents.find((a) => a.id === req.params.id);
      if (!target) {
        return res.status(404).json({ error: 'Agent not found.' });
      }

      const targetTokens = new Set(
        [target.id, target.token, target.uniqueToken]
          .map((t) => String(t || '').trim())
          .filter(Boolean)
      );

      // Authoritatively discover ALL records owned by this agent directly in Supabase (even on cold starts)
      const memCards = electionStore.state.agentIdCards.filter((c) => c.agentId === target.id);
      const discovered = await discoverAgentRecordsInSupabase({
        agentId: target.id,
        tokens: Array.from(targetTokens),
        knownCardTokens: memCards.map((c) => c.qrVerificationToken).filter(Boolean),
      });

      // Strictly scope all child operational records to THIS target agent ONLY.
      const reportsToDelete = electionStore.state.electionReports.filter((r) => {
        const repAgentId = (r as unknown as { agentId?: string }).agentId;
        if (repAgentId === target.id) return true;
        return Boolean(r.linkId && targetTokens.has(String(r.linkId).trim()));
      });
      const reportIdSet = new Set([...reportsToDelete.map((r) => r.id), ...discovered.reportIds]);

      const ec8aToDelete = electionStore.state.ec8aDocuments.filter((d) => {
        if (d.agentId) {
          return d.agentId === target.id;
        }
        return Boolean(d.reportId && reportIdSet.has(d.reportId));
      });
      const ec8aIdSet = new Set([...ec8aToDelete.map((d) => d.id), ...discovered.ec8aIds]);

      const incidentsToDelete = electionStore.state.electionIncidents.filter((inc) => {
        if (inc.agentId) {
          return inc.agentId === target.id;
        }
        return Boolean(inc.linkId && targetTokens.has(String(inc.linkId).trim()));
      });
      const incidentIdSet = new Set([...incidentsToDelete.map((i) => i.id), ...discovered.incidentIds]);

      const cardIdSet = new Set([...memCards.map((c) => c.id), ...discovered.cardIds]);
      const cardTokens = Array.from(
        new Set(
          [
            ...memCards.map((c) => c.qrVerificationToken),
            ...discovered.cardTokens,
            ...Array.from(targetTokens),
          ]
            .map((t) => String(t || '').trim())
            .filter(Boolean)
        )
      );

      const assignmentsToDelete = electionStore.state.agentAssignments.filter(
        (asg) => asg.agentId === target.id
      );

      const voteScoresToDeleteCount = Math.max(
        electionStore.state.candidateVoteScores.filter((s) => reportIdSet.has(s.reportId)).length,
        discovered.voteScoreCount
      );

      const notificationsToDelete = electionStore.state.notifications.filter(
        (n) =>
          n.recipientRole === 'AGENT' &&
          (n.recipientId === target.id || targetTokens.has(String(n.recipientId || '').trim()))
      );
      const notificationIdSet = new Set([
        ...notificationsToDelete.map((n) => n.id),
        ...discovered.notificationIds,
      ]);

      const verificationsToDelete = electionStore.state.verificationRecords.filter(
        (v) => v.agentId === target.id
      );
      const verificationIdSet = new Set([
        ...verificationsToDelete.map((v) => v.id),
        ...discovered.verificationRecordIds,
      ]);

      const activeSessionsToRevoke = electionStore.state.agentSessions.filter(
        (s) => s.agentId === target.id
      );

      // Collect ALL upload IDs & direct Supabase Storage object refs owned exclusively by this agent.
      const candidateMediaIds = new Set<string>([
        ...findAgentOwnedUploadIds(target.id),
        ...discovered.ownedMediaAssets.map((m) => m.id),
      ]);
      const candidateStorageObjects = new Map<string, { bucket: string; storagePath: string }>();

      const addUploadFromUrl = (set: Set<string>, rawUrl?: string | null) => {
        const extracted = extractUploadIdFromUrl(rawUrl);
        if (extracted) set.add(extracted);
      };
      const addStorageRef = (
        map: Map<string, { bucket: string; storagePath: string }>,
        bucket?: string | null,
        storagePath?: string | null
      ) => {
        const b = String(bucket || '').trim();
        const p = String(storagePath || '').replace(/^\/+/, '').trim();
        if (!b || !p || p.includes('..')) return;
        map.set(`${b}:${p}`, { bucket: b, storagePath: p });
      };
      const addStorageFromUrl = (
        map: Map<string, { bucket: string; storagePath: string }>,
        rawUrl?: string | null
      ) => {
        const parsed = parseSupabaseStorageUrl(rawUrl);
        if (parsed) addStorageRef(map, parsed.bucket, parsed.storagePath);
      };

      for (const m of discovered.ownedMediaAssets) {
        addStorageRef(candidateStorageObjects, m.storageBucket, m.storagePath);
        addStorageFromUrl(candidateStorageObjects, m.cloudUrl);
      }
      for (const rawUrl of [
        target.passportPhotoUrl,
        discovered.agentPassportPhotoUrl,
        ...memCards.map((c) => c.passportPhotoUrl),
        ...discovered.cardPhotoUrls,
        ...reportsToDelete.map((r) => r.ec8aPhotoUrl),
        ...discovered.reportUrls,
        ...ec8aToDelete.map((d) => d.fileUrl),
        ...discovered.ec8aUrls,
      ]) {
        addUploadFromUrl(candidateMediaIds, rawUrl);
        addStorageFromUrl(candidateStorageObjects, rawUrl);
      }

      // Protect any upload ID OR direct Storage object still referenced by portal pages or ANY OTHER agent/report/EC8A.
      const stillReferencedIds = options?.collectExternalReferencedUploadIds
        ? options.collectExternalReferencedUploadIds()
        : new Set<string>();
      const stillReferencedStorageKeys = new Set<string>();
      const protectUrl = (rawUrl?: string | null) => {
        addUploadFromUrl(stillReferencedIds, rawUrl);
        const parsed = parseSupabaseStorageUrl(rawUrl);
        if (parsed) {
          stillReferencedStorageKeys.add(`${parsed.bucket}:${parsed.storagePath}`);
        }
      };
      for (const ag of electionStore.state.agents) {
        if (ag.id === target.id) continue;
        protectUrl(ag.passportPhotoUrl);
      }
      for (const card of electionStore.state.agentIdCards) {
        if (cardIdSet.has(card.id)) continue;
        protectUrl(card.passportPhotoUrl);
      }
      for (const rep of electionStore.state.electionReports) {
        if (reportIdSet.has(rep.id)) continue;
        protectUrl(rep.ec8aPhotoUrl);
      }
      for (const doc of electionStore.state.ec8aDocuments) {
        if (ec8aIdSet.has(doc.id)) continue;
        protectUrl(doc.fileUrl);
      }

      const targetAuthEmail = (target.authLoginEmail || target.email || '').trim().toLowerCase();
      const adminUsesEmail = targetAuthEmail
        ? authEngine.listUsers().some((u) => (u.email || '').trim().toLowerCase() === targetAuthEmail)
        : false;
      const otherAgentSharesUid = Boolean(
        target.ownerUid &&
          electionStore.state.agents.some(
            (a) => a.id !== target.id && a.ownerUid && a.ownerUid === target.ownerUid
          )
      );
      const deleteAuthUser = Boolean(target.ownerUid && !adminUsesEmail && !otherAgentSharesUid);

      // Include any agent-prefixed files in private media-vault bucket BEFORE deleting
      if (isSupabaseAdminConfigured()) {
        const safeAgentFolder = target.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        if (safeAgentFolder) {
          const prefixedPaths = await listSupabaseStoragePrefix('media-vault', `agents/${safeAgentFolder}`).catch(() => []);
          for (const p of prefixedPaths) {
            addStorageRef(candidateStorageObjects, 'media-vault', p);
          }
        }
      }

      // Build complete verified pre-deletion backup (primary row + all cascade children + exclusive media binaries)
      const allReportIdsArr = Array.from(reportIdSet);
      const allEc8aIdsArr = Array.from(ec8aIdSet);
      const allIncidentIdsArr = Array.from(incidentIdSet);
      const allCardIdsArr = Array.from(cardIdSet);
      const allNotifIdsArr = Array.from(notificationIdSet);
      const allVerifIdsArr = Array.from(verificationIdSet);
      const voteScoresToArchive = electionStore.state.candidateVoteScores.filter((s) => reportIdSet.has(s.reportId));

      let primaryAgentRow = mapAgentToRow(target);
      const relatedRecordsSnapshot: Array<{ table: string; onConflict?: string; rows: Record<string, unknown>[] }> = [];

      if (isSupabaseDbReady()) {
        const [
          rawAgents,
          rawAssignments,
          rawCards,
          rawCardVerifs,
          rawReports,
          rawScores,
          rawEc8a,
          rawIncidents,
          rawNotifs,
          rawVerifs,
        ] = await Promise.all([
          fetchRawRowsByEq<Record<string, unknown>>('polling_unit_agents', 'id', target.id).catch(() => []),
          fetchRawRowsByEq<Record<string, unknown>>('agent_assignments', 'agent_id', target.id).catch(() => []),
          allCardIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('agent_id_cards', 'id', allCardIdsArr).catch(() => []) : Promise.resolve([]),
          cardTokens.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('agent_card_verifications', 'token', cardTokens).catch(() => []) : Promise.resolve([]),
          allReportIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('election_reports', 'id', allReportIdsArr).catch(() => []) : Promise.resolve([]),
          allReportIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('candidate_vote_scores', 'report_id', allReportIdsArr).catch(() => []) : Promise.resolve([]),
          allEc8aIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('ec8a_documents', 'id', allEc8aIdsArr).catch(() => []) : Promise.resolve([]),
          allIncidentIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('election_incidents', 'id', allIncidentIdsArr).catch(() => []) : Promise.resolve([]),
          allNotifIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('notifications', 'id', allNotifIdsArr).catch(() => []) : Promise.resolve([]),
          allVerifIdsArr.length > 0 ? fetchRawRowsIn<Record<string, unknown>>('verification_records', 'id', allVerifIdsArr).catch(() => []) : Promise.resolve([]),
        ]);
        if (rawAgents.length > 0) primaryAgentRow = rawAgents[0];
        if (rawAssignments.length > 0) relatedRecordsSnapshot.push({ table: 'agent_assignments', onConflict: 'id', rows: rawAssignments });
        if (rawCards.length > 0) relatedRecordsSnapshot.push({ table: 'agent_id_cards', onConflict: 'id', rows: rawCards });
        if (rawCardVerifs.length > 0) relatedRecordsSnapshot.push({ table: 'agent_card_verifications', onConflict: 'token', rows: rawCardVerifs });
        if (rawReports.length > 0) relatedRecordsSnapshot.push({ table: 'election_reports', onConflict: 'id', rows: rawReports });
        if (rawScores.length > 0) relatedRecordsSnapshot.push({ table: 'candidate_vote_scores', onConflict: 'id', rows: rawScores });
        if (rawEc8a.length > 0) relatedRecordsSnapshot.push({ table: 'ec8a_documents', onConflict: 'id', rows: rawEc8a });
        if (rawIncidents.length > 0) relatedRecordsSnapshot.push({ table: 'election_incidents', onConflict: 'id', rows: rawIncidents });
        if (rawNotifs.length > 0) relatedRecordsSnapshot.push({ table: 'notifications', onConflict: 'id', rows: rawNotifs });
        if (rawVerifs.length > 0) relatedRecordsSnapshot.push({ table: 'verification_records', onConflict: 'id', rows: rawVerifs });
      } else {
        if (assignmentsToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'agent_assignments', onConflict: 'id', rows: assignmentsToDelete as unknown as Record<string, unknown>[] });
        }
        if (memCards.length > 0) {
          relatedRecordsSnapshot.push({ table: 'agent_id_cards', onConflict: 'id', rows: memCards.map((c) => mapIdCardToRow(c)) });
          relatedRecordsSnapshot.push({ table: 'agent_card_verifications', onConflict: 'token', rows: memCards.map((c) => mapIdCardToVerificationRow(c)) });
        }
        if (reportsToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'election_reports', onConflict: 'id', rows: reportsToDelete.map((r) => mapElectionReportToRow(r as unknown as Record<string, unknown>)) });
        }
        if (voteScoresToArchive.length > 0) {
          relatedRecordsSnapshot.push({ table: 'candidate_vote_scores', onConflict: 'id', rows: voteScoresToArchive as unknown as Record<string, unknown>[] });
        }
        if (ec8aToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'ec8a_documents', onConflict: 'id', rows: ec8aToDelete as unknown as Record<string, unknown>[] });
        }
        if (incidentsToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'election_incidents', onConflict: 'id', rows: incidentsToDelete as unknown as Record<string, unknown>[] });
        }
        if (notificationsToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'notifications', onConflict: 'id', rows: notificationsToDelete as unknown as Record<string, unknown>[] });
        }
        if (verificationsToDelete.length > 0) {
          relatedRecordsSnapshot.push({ table: 'verification_records', onConflict: 'id', rows: verificationsToDelete as unknown as Record<string, unknown>[] });
        }
      }

      const mediaItemsToArchive = await buildElectionMediaCandidates(
        candidateMediaIds,
        candidateStorageObjects,
        stillReferencedIds,
        stillReferencedStorageKeys
      );

      let agentBackupEntryId: string;
      try {
        const agentBackupEntry = await createVerifiedDeleteBackup({
          moduleKey: 'election_agents',
          sourceTable: 'polling_unit_agents',
          sourceRecordId: target.id,
          recordTitle: `${target.fullName || target.agentName} (${target.pollingUnitName})`,
          recordSummary: `LGA: ${target.localGovernment} • Ward: ${target.ward || target.wardName} • Reports: ${reportIdSet.size} • ID Cards: ${cardIdSet.size}`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: typeof req.body?.reason === 'string' ? req.body.reason : 'Agent account & cascaded records deleted by Chief Administrator',
          primaryRowSnapshot: primaryAgentRow,
          relatedRecordsSnapshot,
          storeSnapshot: {
            agent: target,
            assignments: assignmentsToDelete,
            idCards: memCards,
            electionReports: reportsToDelete,
            candidateVoteScores: voteScoresToArchive,
            ec8aDocuments: ec8aToDelete,
            incidents: incidentsToDelete,
            notifications: notificationsToDelete,
            verificationRecords: verificationsToDelete,
          },
          mediaItemsToArchive,
          allowMissingMediaBytes: true,
          containsSensitivePii: true,
          dependenciesSummary: {
            electionId: target.electionId || null,
            assignmentsCount: assignmentsToDelete.length,
            idCardsCount: cardIdSet.size,
            reportsCount: reportIdSet.size,
            voteScoresCount: voteScoresToDeleteCount,
            ec8aCount: ec8aIdSet.size,
            incidentsCount: incidentIdSet.size,
            notificationsCount: notificationIdSet.size,
            verificationRecordsCount: verificationIdSet.size,
            exclusiveMediaCount: mediaItemsToArchive.length,
            authAccountRemoved: deleteAuthUser,
          },
        });
        agentBackupEntryId = agentBackupEntry.id;
      } catch (backupErr: any) {
        const statusCode =
          typeof backupErr?.statusCode === 'number' && backupErr.statusCode >= 400 && backupErr.statusCode < 600
            ? backupErr.statusCode
            : 500;
        return res.status(statusCode).json({
          error:
            backupErr instanceof Error
              ? backupErr.message
              : 'Pre-delete backup failed; agent account and operational records were NOT deleted.',
          code: backupErr?.code || 'BACKUP_VERIFICATION_FAILED',
        });
      }

      // Execute authoritative PostgreSQL cascade BEFORE mutating local state (fail closed).
      try {
        await deleteAgentCascadeFromSupabase({
          agentId: target.id,
          ownerUid: target.ownerUid,
          deleteAuthUser,
          tokens: Array.from(targetTokens),
          cardTokens,
          cardIds: Array.from(cardIdSet),
          reportIds: Array.from(reportIdSet),
          ec8aIds: Array.from(ec8aIdSet),
          incidentIds: Array.from(incidentIdSet),
          notificationIds: Array.from(notificationIdSet),
          verificationRecordIds: Array.from(verificationIdSet),
        });
      } catch (err: any) {
        await recordLiveDeletionOutcome({
          entryId: agentBackupEntryId,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          moduleKey: 'election_agents',
          sourceTable: 'polling_unit_agents',
          sourceRecordId: target.id,
          succeeded: false,
          errorMessage: err instanceof Error ? err.message : 'PostgreSQL cascade delete failed',
        }).catch(() => undefined);
        const statusCode =
          typeof err?.status === 'number' && err.status >= 400 && err.status < 600
            ? err.status
            : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to delete agent cascade in PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      // Clean up ALL exclusively owned media assets & Supabase Storage objects (including agent prefix folder).
      let deletedMediaIds: string[] = [];
      let deletedStorageObjectsCount = 0;
      const storageWarnings: string[] = [];
      try {
        deletedMediaIds = await cleanupExclusiveUploadIds(candidateMediaIds, stillReferencedIds, {
          force: true,
        });
      } catch (mediaErr: any) {
        storageWarnings.push(mediaErr instanceof Error ? mediaErr.message : String(mediaErr));
      }

      if (isSupabaseAdminConfigured()) {
        // Also sweep canonical agent-scoped folder inside private media-vault bucket: agents/<safeAgentId>/
        const safeAgentFolder = target.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        if (safeAgentFolder) {
          const prefixedPaths = await listSupabaseStoragePrefix('media-vault', `agents/${safeAgentFolder}`);
          for (const p of prefixedPaths) {
            addStorageRef(candidateStorageObjects, 'media-vault', p);
          }
        }

        // Remove every exclusive direct Supabase Storage object discovered
        for (const [key, ref] of candidateStorageObjects.entries()) {
          if (stillReferencedStorageKeys.has(key)) continue;
          try {
            await deleteFileFromSupabaseStorage(ref.bucket, ref.storagePath);
            deletedStorageObjectsCount += 1;
          } catch (stErr: any) {
            storageWarnings.push(`${ref.bucket}/${ref.storagePath}: ${stErr instanceof Error ? stErr.message : String(stErr)}`);
          }
        }

        // Ensure no exclusive media_vault_assets row owned by this agent remains
        for (const asset of discovered.ownedMediaAssets) {
          if (stillReferencedIds.has(asset.id)) continue;
          try {
            await deleteSupabaseVaultAssetRow(asset.id);
          } catch (rowErr: any) {
            storageWarnings.push(`media_vault_assets:${asset.id}: ${rowErr instanceof Error ? rowErr.message : String(rowErr)}`);
          }
        }
      }

      // Post-delete verification directly against Supabase PostgreSQL (fail loudly if anything remains!)
      const exclusiveOwnedMediaIds = Array.from(candidateMediaIds).filter((id) => !stillReferencedIds.has(id));
      const verification = await verifyAgentDeletionInSupabase({
        agentId: target.id,
        tokens: Array.from(targetTokens),
        cardTokens,
        reportIds: Array.from(reportIdSet),
        deletedMediaIds: exclusiveOwnedMediaIds,
      });

      // Now mutate in-memory state and revoke active agent sessions.
      electionStore.state.agents = electionStore.state.agents.filter((a) => a.id !== target.id);
      electionStore.state.agentAssignments = electionStore.state.agentAssignments.filter(
        (asg) => asg.agentId !== target.id
      );
      electionStore.state.agentIdCards = electionStore.state.agentIdCards.filter(
        (c) => !cardIdSet.has(c.id)
      );
      electionStore.state.electionReports = electionStore.state.electionReports.filter((r) => {
        if (reportIdSet.has(r.id)) return false;
        const repAgentId = (r as unknown as { agentId?: string }).agentId;
        if (repAgentId === target.id) return false;
        if (r.linkId && targetTokens.has(String(r.linkId).trim())) return false;
        return true;
      });
      electionStore.state.candidateVoteScores = electionStore.state.candidateVoteScores.filter(
        (s) => !reportIdSet.has(s.reportId)
      );
      electionStore.state.ec8aDocuments = electionStore.state.ec8aDocuments.filter(
        (d) => !ec8aIdSet.has(d.id) && d.agentId !== target.id && !reportIdSet.has(d.reportId)
      );
      electionStore.state.electionIncidents = electionStore.state.electionIncidents.filter(
        (i) => !incidentIdSet.has(i.id) && i.agentId !== target.id
      );
      electionStore.state.notifications = electionStore.state.notifications.filter(
        (n) => !notificationIdSet.has(n.id)
      );
      electionStore.state.verificationRecords = electionStore.state.verificationRecords.filter(
        (v) =>
          !verificationIdSet.has(v.id) &&
          v.agentId !== target.id &&
          !reportIdSet.has(v.targetId || '') &&
          !ec8aIdSet.has(v.targetId || '') &&
          !incidentIdSet.has(v.targetId || '') &&
          !cardIdSet.has(v.targetId || '')
      );

      for (const ses of activeSessionsToRevoke) {
        electionStore.revokeAgentSession(ses.id, ses.expiresAt);
      }

      electionStore.saveState();
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Deleted Agent & Cascaded Operational Records',
        entityType: 'agent',
        entityId: target.id,
        status: verification.verified ? 'WARNING' : 'BLOCKED',
        ip: authEngine.getClientIp(req),
        details: `Deleted agent ${target.fullName || target.agentName} (${target.id}) with cascade: reports=${reportIdSet.size}, voteScores=${voteScoresToDeleteCount}, ec8a=${ec8aIdSet.size}, incidents=${incidentIdSet.size}, idCards=${cardIdSet.size}, assignments=${assignmentsToDelete.length}, notifications=${notificationIdSet.size}, verificationRecords=${verificationIdSet.size}, mediaAssets=${deletedMediaIds.length}, storageObjects=${deletedStorageObjectsCount}, verified=${verification.verified}.`,
      });

      await recordLiveDeletionOutcome({
        entryId: agentBackupEntryId,
        actor: { email: req.adminSession!.email, role: req.adminSession!.role },
        moduleKey: 'election_agents',
        sourceTable: 'polling_unit_agents',
        sourceRecordId: target.id,
        succeeded: verification.verified,
        errorMessage: verification.verified ? undefined : 'Post-delete verification reported remaining records',
      }).catch(() => undefined);

      await electionStore.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();

      if (!verification.verified) {
        return res.status(500).json({
          success: false,
          backupEntryId: agentBackupEntryId,
          verified: false,
          code: 'DELETION_VERIFICATION_FAILED',
          error: 'Agent deletion completed with remaining database rows. Review remainingCounts and apply migration 0014.',
          deletedAgentId: target.id,
          remainingCounts: verification.remaining,
          storageWarnings,
        });
      }

      return res.json({
        success: true,
        backupEntryId: agentBackupEntryId,
        verified: true,
        deletedAgentId: target.id,
        deletedCounts: {
          assignments: Math.max(assignmentsToDelete.length, discovered.assignmentCount),
          idCards: cardIdSet.size,
          electionReports: reportIdSet.size,
          candidateVoteScores: voteScoresToDeleteCount,
          ec8aDocuments: ec8aIdSet.size,
          incidents: incidentIdSet.size,
          notifications: notificationIdSet.size,
          verificationRecords: verificationIdSet.size,
          mediaAssets: deletedMediaIds.length,
          storageFiles: deletedStorageObjectsCount,
        },
        remainingCounts: verification.remaining,
        ...(storageWarnings.length > 0 ? { storageWarnings } : {}),
      });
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
      const currentStatusCheck = normalizeAgentStatusStrict(agent.status);
      if (!currentStatusCheck.ok) {
        return res.status(400).json({ error: currentStatusCheck.error, code: 'INVALID_AGENT_STATUS' });
      }
      if (
        currentStatusCheck.value === 'REJECTED' ||
        currentStatusCheck.value === 'REVOKED' ||
        currentStatusCheck.value === 'SUSPENDED'
      ) {
        return res.status(409).json({
          error: `Cannot approve ID card while agent account status is ${currentStatusCheck.value}. Reactivate the agent account first.`,
          code: 'AGENT_ACCOUNT_BLOCKED',
        });
      }

      const nowDisplay = new Date().toLocaleString();
      const nowIso = new Date().toISOString();
      const cardNumber = buildUniqueAgentCardNumber(
        agent,
        electionStore.state.agents,
        electionStore.state.agentIdCards
      );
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

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
      const prevCard = cIdx >= 0 ? electionStore.state.agentIdCards[cIdx] : undefined;
      const cardRecord: AgentIdCardRecord = prevCard
        ? {
            ...syncCardRecordWithAgent(prevCard, updated, nowIso),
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
            partyName: updated.partyName || 'ADC',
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

      try {
        await persistAgentGraphToSupabase({
          prevAgent: agent,
          nextAgent: updated,
          assignmentChanges: [],
          prevCard,
          nextCard: cardRecord,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to save ID card approval to PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      electionStore.state.agents[idx] = updated;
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
      const currentStatusCheck = normalizeAgentStatusStrict(agent.status);
      if (!currentStatusCheck.ok) {
        return res.status(400).json({ error: currentStatusCheck.error, code: 'INVALID_AGENT_STATUS' });
      }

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

      // Rejecting an ID card updates ONLY idCardStatus and ID card review metadata;
      // the agent's account status is explicitly preserved intact.
      const updated: StoredAgentRecord = {
        ...agent,
        status: currentStatusCheck.value,
        idCardStatus: 'REJECTED',
        idCardReviewedAt: nowDisplay,
        idCardReviewedBy: req.adminSession!.email,
        idCardAdminNotes: note,
        idCardHistory: [...(agent.idCardHistory || []), historyEvent],
        updatedAt: nowIso,
      };

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
      const prevCard = cIdx >= 0 ? electionStore.state.agentIdCards[cIdx] : undefined;
      let updatedCard: AgentIdCardRecord | undefined;
      if (prevCard) {
        updatedCard = {
          ...syncCardRecordWithAgent(prevCard, updated, nowIso),
          verificationStatus: 'REJECTED',
          adminNotes: note,
          history: updated.idCardHistory || [historyEvent],
          updatedAt: nowIso,
        };
      }

      try {
        await persistAgentGraphToSupabase({
          prevAgent: agent,
          nextAgent: updated,
          assignmentChanges: [],
          prevCard,
          nextCard: updatedCard,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to save ID card rejection to PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      electionStore.state.agents[idx] = updated;
      if (cIdx >= 0 && updatedCard) {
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
        details: `Rejected ID card enrollment for ${agent.fullName || agent.agentName} (account status preserved: ${updated.status}): ${note}`,
      });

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
      const currentStatusCheck = normalizeAgentStatusStrict(agent.status);
      if (!currentStatusCheck.ok) {
        return res.status(400).json({ error: currentStatusCheck.error, code: 'INVALID_AGENT_STATUS' });
      }
      if (currentStatusCheck.value === 'REJECTED') {
        return res.status(409).json({
          error: 'Cannot toggle ID card revocation on a rejected agent application. Review or reactivate the agent application instead.',
          code: 'AGENT_APPLICATION_REJECTED',
        });
      }

      const currentlyRevoked =
        currentStatusCheck.value === 'REVOKED' || currentStatusCheck.value === 'SUSPENDED';
      const nextStatus = currentlyRevoked
        ? agent.idCardStatus === 'APPROVED'
          ? 'VERIFIED'
          : 'ACTIVE'
        : 'REVOKED';
      const nowDisplay = new Date().toLocaleString();
      const nowIso = new Date().toISOString();
      const note = currentlyRevoked
        ? 'Agent ID card reactivated by Central Administrator.'
        : 'Agent ID card suspended/revoked by Central Administrator.';

      let assignmentChanges: AgentAssignmentRecord[] = [];
      let verifiedPatch: Partial<StoredAgentRecord> = {};
      if (currentlyRevoked) {
        const priorAssignment = findLatestAgentAssignment(agent.id, agent.electionId);
        if (priorAssignment) {
          const check = resolveVerifiedElectionAndPollingUnit({
            agentId: agent.id,
            electionId: priorAssignment.electionId,
            pollingUnitId: priorAssignment.pollingUnitId,
          });
          if (!check.ok) {
            return res.status(check.status).json({ error: check.error, code: check.code });
          }
          const built = buildVerifiedAssignmentChanges(
            agent.id,
            {
              election: check.election,
              lga: check.lga,
              ward: check.ward,
              pollingUnit: check.pollingUnit,
            },
            nowIso,
            priorAssignment.id
          );
          assignmentChanges = built.toPersist;
          verifiedPatch = {
            electionId: check.election.id,
            localGovernment: check.lga.name,
            ward: check.ward.name,
            wardName: check.ward.name,
            pollingUnitName: check.pollingUnit.name,
            pollingUnitCode: check.pollingUnit.code,
          };
        }
      } else {
        assignmentChanges = buildRevokedAssignmentChanges(agent.id, nowIso);
      }

      const updated: StoredAgentRecord = {
        ...agent,
        ...verifiedPatch,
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

      const cIdx = electionStore.state.agentIdCards.findIndex((c) => c.agentId === agent.id);
      const prevCard = cIdx >= 0 ? electionStore.state.agentIdCards[cIdx] : undefined;
      let updatedCard: AgentIdCardRecord | undefined;
      if (prevCard) {
        updatedCard = {
          ...syncCardRecordWithAgent(prevCard, updated, nowIso),
          verificationStatus: currentlyRevoked ? 'APPROVED' : 'REVOKED',
          adminNotes: note,
          updatedAt: nowIso,
        };
      }

      try {
        await persistAgentGraphToSupabase({
          prevAgent: agent,
          nextAgent: updated,
          assignmentChanges,
          prevCard,
          nextCard: updatedCard,
        });
      } catch (err: any) {
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to save revocation status to PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      electionStore.state.agents[idx] = updated;
      if (assignmentChanges.length > 0) {
        applyAssignmentChangesToMemory(assignmentChanges);
      }
      if (cIdx >= 0 && updatedCard) {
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
      const agentSnapshots: Array<{ prev: StoredAgentRecord; next: StoredAgentRecord }> = [];
      const cardSnapshots: Array<{ prev?: AgentIdCardRecord; next: AgentIdCardRecord }> = [];
      const nextCardsSnapshot = [...electionStore.state.agentIdCards];

      const nextAgentsSnapshot = electionStore.state.agents.map((ag) => {
        const statusCheck = normalizeAgentStatusStrict(ag.status);
        const eligibleAccount =
          statusCheck.ok &&
          statusCheck.value !== 'REJECTED' &&
          statusCheck.value !== 'REVOKED' &&
          statusCheck.value !== 'SUSPENDED';

        if (eligibleAccount && ag.idCardStatus === 'PENDING_APPROVAL' && ag.passportPhotoUrl) {
          issuedCount += 1;
          const cardNumber = buildUniqueAgentCardNumber(
            ag,
            electionStore.state.agents,
            nextCardsSnapshot
          );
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
          agentSnapshots.push({ prev: ag, next: nextAg });
          const cIdx = nextCardsSnapshot.findIndex((c) => c.agentId === ag.id);
          if (cIdx >= 0) {
            const prevCard = nextCardsSnapshot[cIdx];
            const card: AgentIdCardRecord = {
              ...syncCardRecordWithAgent(prevCard, nextAg, nowIso),
              cardNumber,
              verificationStatus: 'APPROVED',
              issueDate: nowDisplay,
              adminNotes: 'Bulk verified and issued by Chief Administrator.',
              history: nextAg.idCardHistory || [],
              updatedAt: nowIso,
            };
            nextCardsSnapshot[cIdx] = card;
            cardSnapshots.push({ prev: prevCard, next: card });
          }
          return nextAg;
        }
        return ag;
      });

      const syncedAgents: StoredAgentRecord[] = [];
      const syncedCards: AgentIdCardRecord[] = [];
      try {
        for (const pair of agentSnapshots) {
          await syncAgentToSupabase(pair.next);
          syncedAgents.push(pair.prev);
        }
        for (const pair of cardSnapshots) {
          await syncAgentIdCardToSupabase(pair.next);
          if (pair.prev) syncedCards.push(pair.prev);
        }
        await electionStore.flushSupabaseSyncs();
      } catch (err: any) {
        for (const prevAg of syncedAgents) {
          await syncAgentToSupabase(prevAg).catch(() => undefined);
        }
        for (const prevCard of syncedCards) {
          await syncAgentIdCardToSupabase(prevCard).catch(() => undefined);
        }
        const statusCode = typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
        return res.status(statusCode).json({
          error: err instanceof Error ? err.message : 'Unable to save bulk ID card issuance to PostgreSQL.',
          ...(err?.code ? { code: err.code } : {}),
        });
      }

      electionStore.state.agents = nextAgentsSnapshot;
      electionStore.state.agentIdCards = nextCardsSnapshot;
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

      await storageBackend.flushPendingWrites();
      return res.json({
        issuedCount,
        agents: electionStore.state.agents.map((a) => electionStore.sanitizeAgentForAdmin(a)),
      });
    }
  );

  // Admin ID Card Identity Mismatch Audit & Reconciliation (Issue 3)
  const detectLocalIdCardMismatches = () => {
    const mismatches: Array<{
      type: 'CARD_AGENT_MISMATCH' | 'DUPLICATE_CARD_NUMBER' | 'DUPLICATE_QR_TOKEN' | 'ORPHANED_CARD';
      cardId: string;
      agentId: string;
      cardNumber: string;
      cardName: string;
      expectedName?: string;
      expectedPollingUnitCode?: string;
      cardPollingUnitCode?: string;
      differences: string[];
    }> = [];

    const agentById = new Map(electionStore.state.agents.map((a) => [a.id, a]));
    const byCardNum = new Map<string, AgentIdCardRecord[]>();
    const byQrTok = new Map<string, AgentIdCardRecord[]>();

    for (const card of electionStore.state.agentIdCards) {
      const normNum = (card.cardNumber || '').trim().toUpperCase();
      if (normNum) {
        const list = byCardNum.get(normNum) || [];
        list.push(card);
        byCardNum.set(normNum, list);
      }
      const normTok = (card.qrVerificationToken || '').trim().toLowerCase();
      if (normTok) {
        const list = byQrTok.get(normTok) || [];
        list.push(card);
        byQrTok.set(normTok, list);
      }

      const ag = agentById.get(card.agentId);
      if (!ag) {
        mismatches.push({
          type: 'ORPHANED_CARD',
          cardId: card.id,
          agentId: card.agentId,
          cardNumber: card.cardNumber,
          cardName: card.fullName,
          differences: ['Orphaned ID card references missing agent_id'],
        });
        continue;
      }

      const diffs: string[] = [];
      const expectedName = (ag.fullName || ag.agentName || '').trim();
      if (expectedName && card.fullName.trim() !== expectedName) {
        diffs.push(`fullName ("${card.fullName}" != "${expectedName}")`);
      }
      if ((ag.pollingUnitCode || '').trim() && (card.pollingUnitCode || '').trim() !== (ag.pollingUnitCode || '').trim()) {
        diffs.push(`pollingUnitCode ("${card.pollingUnitCode}" != "${ag.pollingUnitCode}")`);
      }
      if ((ag.pollingUnitName || '').trim() && (card.pollingUnitName || '').trim() !== (ag.pollingUnitName || '').trim()) {
        diffs.push(`pollingUnitName ("${card.pollingUnitName}" != "${ag.pollingUnitName}")`);
      }
      const expectedTok = (ag.token || ag.uniqueToken || '').trim();
      if (expectedTok && (card.qrVerificationToken || '').trim() !== expectedTok) {
        diffs.push(`qrVerificationToken mismatch`);
      }
      if ((ag.idCardNumber || '').trim() && (card.cardNumber || '').trim() !== (ag.idCardNumber || '').trim()) {
        diffs.push(`cardNumber ("${card.cardNumber}" != "${ag.idCardNumber}")`);
      }
      if ((ag.passportPhotoUrl || '').trim() && (card.passportPhotoUrl || '').trim() !== (ag.passportPhotoUrl || '').trim()) {
        diffs.push('passportPhotoUrl mismatch');
      }

      if (diffs.length > 0) {
        mismatches.push({
          type: 'CARD_AGENT_MISMATCH',
          cardId: card.id,
          agentId: ag.id,
          cardNumber: card.cardNumber,
          cardName: card.fullName,
          expectedName,
          expectedPollingUnitCode: ag.pollingUnitCode,
          cardPollingUnitCode: card.pollingUnitCode,
          differences: diffs,
        });
      }
    }

    for (const [cardNum, group] of byCardNum.entries()) {
      const distinctAgents = new Set(group.map((g) => g.agentId));
      if (distinctAgents.size > 1) {
        for (const c of group) {
          mismatches.push({
            type: 'DUPLICATE_CARD_NUMBER',
            cardId: c.id,
            agentId: c.agentId,
            cardNumber: cardNum,
            cardName: c.fullName,
            differences: [`Card number ${cardNum} is shared across ${distinctAgents.size} distinct agents`],
          });
        }
      }
    }

    for (const [tok, group] of byQrTok.entries()) {
      const distinctAgents = new Set(group.map((g) => g.agentId));
      if (distinctAgents.size > 1) {
        for (const c of group) {
          mismatches.push({
            type: 'DUPLICATE_QR_TOKEN',
            cardId: c.id,
            agentId: c.agentId,
            cardNumber: c.cardNumber,
            cardName: c.fullName,
            differences: [`QR verification token ${tok} is shared across ${distinctAgents.size} distinct agents`],
          });
        }
      }
    }

    return mismatches;
  };

  app.get(
    '/api/admin/id-cards/audit-mismatches',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Projects Manager'] }),
    async (_req, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const localMismatches = detectLocalIdCardMismatches();
      const remoteAudit = await auditAgentIdCardMismatchesInSupabase().catch(() => ({
        checkedCount: 0,
        mismatches: [],
      }));
      return res.json({
        totalAgentsChecked: electionStore.state.agents.length,
        totalCardsChecked: electionStore.state.agentIdCards.length,
        mismatchCount: localMismatches.length + remoteAudit.mismatches.length,
        mismatches: localMismatches,
        remoteMismatches: remoteAudit.mismatches,
      });
    }
  );

  app.post(
    '/api/admin/id-cards/reconcile',
    requireAdminAuth({ allowedRoles: ['Chief Administrator'] }),
    async (req: AuthenticatedRequest, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const nowIso = new Date().toISOString();
      const agentById = new Map(electionStore.state.agents.map((a) => [a.id, a]));
      const reconciledCards: AgentIdCardRecord[] = [];
      const orphanedCards: AgentIdCardRecord[] = [];
      let updatedAgentsCount = 0;
      let updatedCardsCount = 0;

      // Step 1: Ensure every agent has a globally unique card number
      const nextAgents = [...electionStore.state.agents];
      for (let i = 0; i < nextAgents.length; i++) {
        const ag = nextAgents[i];
        if (ag.idCardNumber) {
          const uniqueNum = buildUniqueAgentCardNumber(ag, nextAgents, electionStore.state.agentIdCards);
          if (uniqueNum !== ag.idCardNumber) {
            nextAgents[i] = { ...ag, idCardNumber: uniqueNum, updatedAt: nowIso };
            agentById.set(ag.id, nextAgents[i]);
            await syncAgentToSupabase(nextAgents[i]).catch(() => undefined);
            updatedAgentsCount += 1;
          }
        }
      }

      // Step 2: Reconcile all cards against their owning agent_id
      for (const card of electionStore.state.agentIdCards) {
        const ag = agentById.get(card.agentId);
        if (!ag) {
          orphanedCards.push(card);
          continue;
        }
        const expectedStatus: AgentIdCardRecord['verificationStatus'] =
          ag.status === 'REVOKED' || ag.status === 'SUSPENDED' || ag.status === 'DEACTIVATED' || ag.status === 'ARCHIVED' || ag.isActive === false
            ? 'REVOKED'
            : ag.idCardStatus === 'APPROVED'
            ? 'APPROVED'
            : ag.idCardStatus === 'REJECTED'
            ? 'REJECTED'
            : 'PENDING_APPROVAL';

        const synced: AgentIdCardRecord = {
          ...syncCardRecordWithAgent(card, ag, nowIso),
          verificationStatus: expectedStatus,
        };
        const changed =
          synced.fullName !== card.fullName ||
          synced.cardNumber !== card.cardNumber ||
          synced.pollingUnitCode !== card.pollingUnitCode ||
          synced.pollingUnitName !== card.pollingUnitName ||
          synced.qrVerificationToken !== card.qrVerificationToken ||
          synced.passportPhotoUrl !== card.passportPhotoUrl ||
          synced.verificationStatus !== card.verificationStatus;

        if (changed) {
          updatedCardsCount += 1;
          await syncAgentIdCardToSupabase(synced).catch(() => undefined);
        }
        reconciledCards.push(synced);
      }

      // Archive any orphaned ID cards into Recycle Bin before pruning
      if (orphanedCards.length > 0) {
        await createVerifiedDeleteBackup({
          moduleKey: 'agent_id_cards',
          sourceTable: 'agent_id_cards',
          sourceRecordId: orphanedCards[0].id,
          recordTitle: `Orphaned Agent ID Cards Cleanup (${orphanedCards.length})`,
          recordSummary: `Removed ${orphanedCards.length} orphaned card(s) with no matching polling_unit_agents row`,
          actor: { email: req.adminSession!.email, role: req.adminSession!.role },
          deletionReason: 'Orphaned ID cards pruned during Chief Admin ID card identity reconciliation',
          primaryRowSnapshot: mapIdCardToRow(orphanedCards[0]),
          relatedRecordsSnapshot: [
            { table: 'agent_id_cards', onConflict: 'id', rows: orphanedCards.map((c) => mapIdCardToRow(c)) },
          ],
          storeSnapshot: { orphanedCards },
        }).catch(() => undefined);
      }

      electionStore.state.agents = nextAgents;
      electionStore.state.agentIdCards = reconciledCards;
      electionStore.saveState();
      electionStore.logAudit({
        actorEmail: req.adminSession!.email,
        actorRole: req.adminSession!.role,
        action: 'Reconciled Agent ID Cards Identity',
        entityType: 'agent_id_card',
        entityId: 'reconcile',
        status: 'SUCCESS',
        ip: authEngine.getClientIp(req),
        details: `Reconciled ${updatedCardsCount} ID card(s), ${updatedAgentsCount} colliding card number(s), archived ${orphanedCards.length} orphaned card(s).`,
      });
      await electionStore.flushSupabaseSyncs();
      await storageBackend.flushPendingWrites();

      return res.json({
        success: true,
        reconciledCardsCount: updatedCardsCount,
        reconciledCardNumbersCount: updatedAgentsCount,
        orphanedCardsArchivedCount: orphanedCards.length,
        remainingMismatches: detectLocalIdCardMismatches(),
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

      if (status === 'VERIFIED' || status === 'REJECTED') {
        void dispatchEmailNotification({
          event: status === 'VERIFIED' ? 'REPORT_VERIFIED' : 'REPORT_REJECTED',
          subject: `Election Report ${status}: ${updated.pollingUnitName}`,
          heading: `Election Report ${status}`,
          intro: `The polling unit report for ${updated.pollingUnitName} (${updated.pollingUnitCode || updated.id}) has been marked ${status}.`,
          summary: `Election report ${status} for ${updated.pollingUnitName} (${updated.pollingUnitCode || updated.id})`,
          severity: status === 'VERIFIED' ? 'success' : 'warning',
          dedupeKey: `report-verify:${updated.id}:${status}`,
          recipientEmails: matchedAgent?.email ? [matchedAgent.email] : undefined,
          details: [
            { label: 'Report ID', value: updated.id },
            { label: 'Status', value: status },
            { label: 'Polling Unit', value: `${updated.pollingUnitName} (${updated.pollingUnitCode || 'N/A'})` },
            { label: 'Ward / LGA', value: [updated.ward, updated.localGovernment].filter(Boolean).join(' · ') },
            { label: 'Agent', value: String(matchedAgent?.fullName || matchedAgent?.agentName || updated.agentName || '') },
            { label: 'Reviewed By', value: req.adminSession!.email },
            { label: 'Review Note', value: reply },
          ],
        }).catch(() => undefined);
      }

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

      void dispatchEmailNotification({
        event: decision === 'APPROVED' ? 'EC8A_APPROVED' : 'EC8A_REJECTED',
        subject: `Form EC8A Evidence ${decision}: ${updated.pollingUnitName}`,
        heading: `Form EC8A Evidence ${decision}`,
        intro: `Form EC8A evidence for ${updated.pollingUnitName} (${updated.pollingUnitCode || updated.id}) was ${decision.toLowerCase()}.`,
        summary: `Form EC8A ${decision} for ${updated.pollingUnitName} (${updated.pollingUnitCode || updated.id})`,
        severity: decision === 'APPROVED' ? 'success' : 'warning',
        dedupeKey: `ec8a-review:${updated.id}:${decision}`,
        recipientEmails: matchedAgent?.email ? [matchedAgent.email] : undefined,
        details: [
          { label: 'Report ID', value: updated.id },
          { label: 'Decision', value: decision },
          { label: 'Polling Unit', value: `${updated.pollingUnitName} (${updated.pollingUnitCode || 'N/A'})` },
          { label: 'Ward / LGA', value: [updated.ward, updated.localGovernment].filter(Boolean).join(' · ') },
          { label: 'Agent', value: String(matchedAgent?.fullName || matchedAgent?.agentName || updated.agentName || '') },
          { label: 'Reviewed By', value: req.adminSession!.email },
          { label: 'Notes', value: note },
        ],
      }).catch(() => undefined);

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
    let officialCrestBuffer: Buffer | undefined;
    try {
      const crestPath = path.join(process.cwd(), 'public', 'official_logo.png');
      if (fs.existsSync(crestPath)) {
        officialCrestBuffer = fs.readFileSync(crestPath);
      }
    } catch {
      // Optional crest fallback
    }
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
      officialCrestBuffer,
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
      a.partyName || 'ADC',
      a.designation || 'Polling Unit Agent',
      a.idCardStatus || 'NOT_ENROLLED',
      a.status || '',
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

  // ==================== AGENT TOTP TWO-FACTOR AUTHENTICATION (RFC 6238) ====================

  app.get('/api/agents/totp/status', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const status = await getAgentTotpStatus(agent.id);
    return res.json(status);
  });

  app.post('/api/agents/totp/setup', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    try {
      const setup = await startAgentTotpSetup({
        agentId: agent.id,
        label: agent.username || agent.email || agent.fullName || agent.id,
      });
      return res.json(setup);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to start two-factor setup.' });
    }
  });

  app.post('/api/agents/totp/confirm', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const code = String(req.body?.code || '').trim();
    const result = await confirmAgentTotpSetup({ agentId: agent.id, code });
    if (!result.ok) {
      return res.status(400).json({ error: result.error || 'Verification failed.' });
    }
    electionStore.logAudit({
      actorEmail: agent.username || agent.email || agent.id,
      actorRole: 'Agent',
      action: 'Agent 2FA Enabled',
      entityType: 'agent',
      entityId: agent.id,
      status: 'SUCCESS',
      ip,
      details: 'Agent activated Google Authenticator / TOTP two-factor protection.',
    });
    return res.json({ success: true, enabled: true, enabledAt: result.enabledAt });
  });

  app.post('/api/agents/totp/disable', requireAgentAuth, async (req, res) => {
    const agent = (req as AgentReq).agentRecord!;
    const ip = authEngine.getClientIp(req);
    const code = String(req.body?.code || '').trim();
    const result = await disableAgentTotp({ agentId: agent.id, code });
    if (!result.ok) {
      return res.status(400).json({ error: result.error || 'Unable to disable two-factor authentication.' });
    }
    electionStore.logAudit({
      actorEmail: agent.username || agent.email || agent.id,
      actorRole: 'Agent',
      action: 'Agent 2FA Disabled',
      entityType: 'agent',
      entityId: agent.id,
      status: 'WARNING',
      ip,
      details: 'Agent disabled two-factor authentication after verifying TOTP code.',
    });
    return res.json({ success: true, enabled: false });
  });

  app.post('/api/agents/login/verify-totp', async (req, res) => {
    const ip = authEngine.getClientIp(req);
    const rate = authEngine.checkRateLimit(ip, 'agent-totp', 20, 5 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Too many verification attempts. Please wait ${rate.retryAfterSeconds} seconds.`,
      });
    }

    const challengeToken = String(req.body?.challengeToken || '').trim();
    const code = String(req.body?.code || '').replace(/\D/g, '');
    const challenge = verifyAgentTotpChallengeToken(challengeToken);
    if (!challenge.ok) {
      return res.status(401).json({ error: challenge.error, code: 'INVALID_CHALLENGE' });
    }

    await ensureElectionFreshFromSupabase().catch(() => undefined);
    const matched = electionStore.state.agents.find((a) => a.id === challenge.agentId);
    if (!matched || matched.isActive === false || ['REVOKED', 'SUSPENDED', 'REJECTED', 'DEACTIVATED', 'ARCHIVED'].includes(matched.status || '')) {
      return res.status(403).json({ error: 'Agent account is not eligible to sign in.' });
    }

    const check = await verifyAgentLoginTotp({ agentId: matched.id, code });
    if (!check.ok) {
      electionStore.logAudit({
        actorEmail: matched.username || matched.email || matched.id,
        actorRole: 'Agent',
        action: 'Agent 2FA Verification Failed',
        entityType: 'agent',
        entityId: matched.id,
        status: 'WARNING',
        ip,
        details: 'Incorrect 6-digit TOTP code entered during two-factor sign-in step.',
      });
      return res.status(401).json({ error: check.error || 'Invalid 6-digit verification code.', code: 'INVALID_TOTP_CODE' });
    }

    matched.lastLoginAt = new Date().toISOString();
    const { token: sessionToken } = electionStore.createAgentSession(matched, ip);
    await syncAgentToSupabase(matched).catch(() => undefined);
    await electionStore.flushSupabaseSyncs();
    await storageBackend.flushPendingWrites();
    setAgentCookie(res, sessionToken, req);

    const effectiveToken = matched.token || matched.uniqueToken;
    const reports = electionStore.state.electionReports.filter((r) => {
      const repAgentId = (r as unknown as { agentId?: string }).agentId;
      return repAgentId === matched.id || r.linkId === effectiveToken || r.linkId === matched.id;
    });
    const incidents = electionStore.state.electionIncidents
      .filter((i) => i.agentId === matched.id || i.linkId === effectiveToken)
      .map((i) => {
        const dec = decryptIncidentDescription(i.description);
        return { ...i, description: dec.text, isEncryptedAtRest: dec.encryptedAtRest };
      });
    const notifications = electionStore.state.notifications.filter(
      (n) => n.recipientRole === 'AGENT' && (n.recipientId === matched.id || n.recipientId === effectiveToken)
    );
    const activeAssignments = resolveAgentActiveAssignments(matched);
    const assignedPollingUnits = resolveAgentAssignedGpsUnits(matched);

    return res.json({
      agentToken: sessionToken,
      agent: electionStore.sanitizeAgentForClient(matched),
      assignment: activeAssignments[0] || null,
      assignments: activeAssignments,
      assignedPollingUnits,
      reports,
      incidents,
      notifications,
      totpEnabled: true,
    });
  });

  // ==================== ADMIN EC8A SHA-256 TAMPER VERIFICATION AUDIT ====================

  app.get(
    '/api/admin/election/integrity-check',
    requireAdminAuth({ allowedRoles: ['Chief Administrator', 'Content Manager', 'Analytics Viewer'] }),
    async (_req, res) => {
      await ensureElectionFreshFromSupabase().catch(() => undefined);
      const docs = electionStore.state.ec8aDocuments || [];
      const items: Array<{
        id: string;
        pollingUnitCode: string;
        pollingUnitName: string;
        recordedSha256: string;
        computedSha256: string | null;
        status: 'VERIFIED' | 'TAMPERED' | 'MISSING_BLOB' | 'EXTERNAL_HASH_RECORDED';
        checkedAt: string;
      }> = [];

      let verifiedCount = 0;
      let tamperedCount = 0;
      let missingBlobCount = 0;
      let externalCount = 0;

      for (const doc of docs.slice(0, 100)) {
        const checkedAt = new Date().toISOString();
        const recorded = (doc.sha256 || '').trim().toLowerCase();
        const uploadId = extractUploadIdFromUrl(doc.fileUrl || '');

        if (!uploadId) {
          externalCount += 1;
          items.push({
            id: doc.id,
            pollingUnitCode: doc.pollingUnitCode,
            pollingUnitName: doc.pollingUnitName,
            recordedSha256: recorded,
            computedSha256: null,
            status: 'EXTERNAL_HASH_RECORDED',
            checkedAt,
          });
          continue;
        }

        try {
          const loaded = await loadStoredUpload(uploadId);
          if (!loaded?.buffer?.length) {
            missingBlobCount += 1;
            items.push({
              id: doc.id,
              pollingUnitCode: doc.pollingUnitCode,
              pollingUnitName: doc.pollingUnitName,
              recordedSha256: recorded,
              computedSha256: null,
              status: 'MISSING_BLOB',
              checkedAt,
            });
            continue;
          }
          const computed = crypto.createHash('sha256').update(loaded.buffer).digest('hex').toLowerCase();
          if (recorded && computed !== recorded) {
            tamperedCount += 1;
            items.push({
              id: doc.id,
              pollingUnitCode: doc.pollingUnitCode,
              pollingUnitName: doc.pollingUnitName,
              recordedSha256: recorded,
              computedSha256: computed,
              status: 'TAMPERED',
              checkedAt,
            });
          } else {
            verifiedCount += 1;
            items.push({
              id: doc.id,
              pollingUnitCode: doc.pollingUnitCode,
              pollingUnitName: doc.pollingUnitName,
              recordedSha256: recorded || computed,
              computedSha256: computed,
              status: 'VERIFIED',
              checkedAt,
            });
          }
        } catch {
          missingBlobCount += 1;
          items.push({
            id: doc.id,
            pollingUnitCode: doc.pollingUnitCode,
            pollingUnitName: doc.pollingUnitName,
            recordedSha256: recorded,
            computedSha256: null,
            status: 'MISSING_BLOB',
            checkedAt,
          });
        }
      }

      const encryptedIncidentsCount = (electionStore.state.electionIncidents || []).filter((inc) =>
        typeof inc.description === 'string' && inc.description.startsWith('enc:v1:')
      ).length;

      return res.json({
        checkedAt: new Date().toISOString(),
        totalChecked: items.length,
        verifiedCount,
        tamperedCount,
        missingBlobCount,
        externalCount,
        agentsWithTotpEnabled: countAgentsWithTotpEnabled(),
        totalIncidents: (electionStore.state.electionIncidents || []).length,
        encryptedIncidentsCount,
        overallStatus: tamperedCount > 0 ? 'ALERT_TAMPER_DETECTED' : 'CLEAN',
        items,
      });
    }
  );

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
            code: String(record.code || 'ADC').toUpperCase().slice(0, 24),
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
            partyId: String(record.partyId || 'pty-adc').slice(0, 128),
            partyCode: String(record.partyCode || 'ADC').toUpperCase().slice(0, 24),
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
          const lgaCheck = resolveCanonicalLga(
            {
              lgaId: typeof record.lgaId === 'string' ? record.lgaId : undefined,
              localGovernment: typeof record.lgaName === 'string' ? record.lgaName : undefined,
            },
            electionStore.state.lgas
          );
          if (!lgaCheck.ok) {
            return res.status(lgaCheck.status).json({ error: lgaCheck.error, code: lgaCheck.code });
          }
          const wardName = typeof record.name === 'string' ? record.name.trim().slice(0, 120) : '';
          const wardCode = typeof record.code === 'string' ? record.code.trim().slice(0, 32) : '';
          if (!wardName || !wardCode) {
            return res.status(400).json({ error: 'Ward name and INEC ward code are required.', code: 'INVALID_WARD' });
          }
          const next: WardRecord = {
            id,
            lgaId: lgaCheck.lga.id,
            lgaName: lgaCheck.lga.name,
            name: wardName,
            code: wardCode,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.wards.findIndex((w) => w.id === id);
          const prevWards = [...electionStore.state.wards];
          if (idx >= 0) electionStore.state.wards[idx] = { ...electionStore.state.wards[idx], ...next, createdAt: electionStore.state.wards[idx].createdAt };
          else electionStore.state.wards.push(next);
          try {
            await syncElectionMasterToSupabase(electionStore.state);
            await electionStore.flushSupabaseSyncs();
          } catch (err) {
            electionStore.state.wards = prevWards;
            return res.status(500).json({
              error: err instanceof Error ? err.message : 'Unable to save election master catalog to PostgreSQL.',
            });
          }
          electionStore.saveState();
          await storageBackend.flushPendingWrites();
          return res.status(201).json(next);
        }
        case 'pollingUnit': {
          const wardCheck = resolveCanonicalWard(
            {
              lgaId: typeof record.lgaId === 'string' ? record.lgaId : undefined,
              localGovernment: typeof record.lgaName === 'string' ? record.lgaName : undefined,
              wardId: typeof record.wardId === 'string' ? record.wardId : undefined,
              ward: typeof record.wardName === 'string' ? record.wardName : undefined,
            },
            electionStore.state.lgas,
            electionStore.state.wards
          );
          if (!wardCheck.ok) {
            return res.status(wardCheck.status).json({ error: wardCheck.error, code: wardCheck.code });
          }
          const puName = typeof record.name === 'string' ? record.name.trim().slice(0, 160) : '';
          const puCode = typeof record.code === 'string' ? record.code.trim().slice(0, 40) : '';
          if (!puName || !puCode) {
            return res.status(400).json({ error: 'Polling unit name and INEC code are required.', code: 'INVALID_POLLING_UNIT' });
          }
          const next: PollingUnitRecord = {
            id,
            lgaId: wardCheck.lga.id,
            wardId: wardCheck.ward.id,
            lgaName: wardCheck.lga.name,
            wardName: wardCheck.ward.name,
            name: puName,
            code: puCode,
            registeredVoters: Math.max(0, Number(record.registeredVoters) || 0),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const idx = electionStore.state.pollingUnits.findIndex((p) => p.id === id);
          const prevPus = [...electionStore.state.pollingUnits];
          if (idx >= 0) electionStore.state.pollingUnits[idx] = { ...electionStore.state.pollingUnits[idx], ...next, createdAt: electionStore.state.pollingUnits[idx].createdAt };
          else electionStore.state.pollingUnits.push(next);
          try {
            await syncElectionMasterToSupabase(electionStore.state);
            await electionStore.flushSupabaseSyncs();
          } catch (err) {
            electionStore.state.pollingUnits = prevPus;
            return res.status(500).json({
              error: err instanceof Error ? err.message : 'Unable to save election master catalog to PostgreSQL.',
            });
          }
          electionStore.saveState();
          await storageBackend.flushPendingWrites();
          return res.status(201).json(next);
        }
        default:
          return res.status(400).json({ error: 'Unsupported master entity type.' });
      }

      try {
        await syncElectionMasterToSupabase(electionStore.state);
        await electionStore.flushSupabaseSyncs();
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to save election master catalog to PostgreSQL.',
        });
      }
      electionStore.saveState();
      await storageBackend.flushPendingWrites();
      return res.status(201).json(createdOrUpdated);
    }
  );
}
