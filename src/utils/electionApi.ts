import { AgentIncidentReport, ElectionReport, PollingUnitAgentLink } from '../types';
import { adminFetch } from './adminAuth';
import { dataUrlToBlob, persistentStorage } from './persistentStorage';
import { getClientSupabaseConfig } from '../supabase';
import {
  applySupabaseBackendSession,
  signOutSupabaseClient,
  uploadFileDirectToSupabaseStorage,
  type SupabaseUploadProgress,
} from './supabaseStorageClient';

export interface ElectionMasterCatalog {
  elections: Array<{
    id: string;
    title: string;
    constituency: string;
    electionType: string;
    electionDate: string;
    status: 'UPCOMING' | 'ACTIVE' | 'CLOSED';
  }>;
  politicalParties: Array<{
    id: string;
    code: string;
    name: string;
    colorHex: string;
    logoUrl?: string;
  }>;
  candidates: Array<{
    id: string;
    electionId: string;
    partyId: string;
    partyCode: string;
    fullName: string;
    isPrimaryCandidate: boolean;
  }>;
  lgas: Array<{ id: string; name: string; state: string; code: string }>;
  wards: Array<{ id: string; lgaId: string; lgaName: string; name: string; code: string }>;
  pollingUnits: Array<{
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
  }>;
  assignedUnits?: Array<{
    id: string;
    token: string;
    pollingUnitName: string;
    pollingUnitCode: string;
    ward: string;
    localGovernment: string;
    status: string;
  }>;
}

export type AgentGpsWorkflowStatus =
  | 'NOT_SUBMITTED'
  | 'PENDING_ADMIN_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'RECAPTURE_REQUIRED';

export interface AssignedPollingUnitGpsItem {
  pollingUnitId: string;
  code: string;
  name: string;
  lgaId: string;
  lgaName: string;
  wardId: string;
  wardName: string;
  assignmentId: string | null;
  assignmentStatus: string;
  gpsStatus: AgentGpsWorkflowStatus;
  latitude: number | null;
  longitude: number | null;
  coordinateVerified: boolean;
  coordinateVerifiedAt: string | null;
  coordinateSource: string | null;
  lastSubmittedAt: string | null;
  accuracyMeters: number | null;
  rejectionReason: string | null;
  reviewedAt: string | null;
}

export interface AgentNotificationItem {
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

export interface AgentSessionPayload {
  agentToken?: string;
  assignedToken?: string;
  requiresTotp?: boolean;
  challengeToken?: string;
  expiresInSeconds?: number;
  totpEnabled?: boolean;
  supabaseSession?: { accessToken?: string; refreshToken?: string } | null;
  message?: string;
  agent: PollingUnitAgentLink;
  assignment?: Record<string, any> | null;
  assignments?: Array<Record<string, any>>;
  assignedPollingUnits?: AssignedPollingUnitGpsItem[];
  reports: ElectionReport[];
  incidents: AgentIncidentReport[];
  notifications: AgentNotificationItem[];
}

export interface AdminElectionOverviewPayload {
  agents: PollingUnitAgentLink[];
  electionReports: ElectionReport[];
  incidents: AgentIncidentReport[];
  idCards: Array<Record<string, any>>;
  ec8aDocuments: Array<Record<string, any>>;
  candidateVoteScores: Array<Record<string, any>>;
  notifications: AgentNotificationItem[];
  verificationRecords: Array<Record<string, any>>;
  auditLogs: Array<{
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
  }>;
  orphanedReportIds?: string[];
  orphanedIncidentsCount?: number;
  master: ElectionMasterCatalog & { agentAssignments?: Array<Record<string, any>> };
  analytics: Record<string, any>;
}

export interface QrVerificationResponse {
  valid: boolean;
  agentId?: string;
  code?: string;
  verificationStatus: string;
  accountStatus: string;
  cardNumber: string;
  agentDisplayName: string;
  partyName: string;
  designation: string;
  localGovernment: string;
  ward: string;
  pollingUnitName: string;
  pollingUnitCode: string;
  passportPhotoUrl: string;
  issueDate: string;
  expiryDate: string;
  checkedAt: string;
  error?: string;
  signatureVerified?: boolean;
  signatureMode?: 'HMAC_SHA256' | 'LEGACY_DB_TOKEN' | 'INVALID_HMAC' | 'EXPIRED_HMAC';
  signatureExpiresAt?: string;
}

let inMemoryAgentToken: string | null = null;

export function getAgentSessionToken(): string | null {
  return inMemoryAgentToken;
}

export function setAgentSessionToken(token: string | null): void {
  inMemoryAgentToken = token;
}

export async function agentFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'DanmajeAgentClient');
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getAgentSessionToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('X-Agent-Session', token);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  if (res.status === 401) {
    setAgentSessionToken(null);
  }

  return res;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    accountPreserved?: boolean;
    agentId?: string;
  };
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed with status ${res.status}`) as Error & {
      status?: number;
      code?: string;
      accountPreserved?: boolean;
      agentId?: string;
    };
    err.status = res.status;
    if (data?.code) err.code = data.code;
    if (typeof data?.accountPreserved === 'boolean') err.accountPreserved = data.accountPreserved;
    if (data?.agentId) err.agentId = data.agentId;
    throw err;
  }
  return data as T;
}

// ==================== PUBLIC & AGENT API FUNCTIONS ====================

export async function fetchElectionMasterApi(): Promise<ElectionMasterCatalog> {
  const res = await fetch('/api/election/master', { credentials: 'same-origin', cache: 'no-store' });
  return parseJsonOrThrow<ElectionMasterCatalog>(res);
}

export async function verifyAgentQrApi(idOrToken: {
  id?: string;
  token?: string;
  sig?: string;
  exp?: string;
}): Promise<QrVerificationResponse> {
  const q = new URLSearchParams();
  if (idOrToken.id) q.set('id', idOrToken.id);
  if (idOrToken.token) q.set('token', idOrToken.token);
  if (idOrToken.sig) q.set('sig', idOrToken.sig);
  if (idOrToken.exp) q.set('exp', idOrToken.exp);
  const res = await fetch(`/api/agents/verify-qr?${q.toString()}`, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404 && res.status !== 409 && res.status !== 410) {
    throw new Error(data?.error || 'Unable to verify agent ID card.');
  }
  return {
    valid: false,
    verificationStatus: 'NOT_FOUND',
    accountStatus: 'UNKNOWN',
    cardNumber: '',
    agentDisplayName: '',
    partyName: '',
    designation: '',
    localGovernment: '',
    ward: '',
    pollingUnitName: '',
    pollingUnitCode: '',
    passportPhotoUrl: '',
    issueDate: '',
    expiryDate: '',
    checkedAt: new Date().toISOString(),
    ...data,
  } as QrVerificationResponse;
}

export async function registerAgentApi(payload: {
  fullName: string;
  username: string;
  email: string;
  gender?: 'Male' | 'Female' | 'Other';
  phone?: string;
  lgaId?: string;
  localGovernment: string;
  wardId?: string;
  ward: string;
  pollingUnitId?: string;
  pollingUnitName: string;
  pollingUnitCode?: string;
  partyName?: string;
  designation?: string;
  password: string;
  confirmPassword?: string;
  residentialAddress?: string;
}): Promise<AgentSessionPayload> {
  const res = await fetch('/api/agents/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<AgentSessionPayload>(res);
  if (data.agentToken) setAgentSessionToken(data.agentToken);
  if (data.supabaseSession) void applySupabaseBackendSession(data.supabaseSession);
  return data;
}

export async function loginAgentApi(identifier: string, password: string): Promise<AgentSessionPayload> {
  const res = await fetch('/api/agents/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ identifier, password }),
  });
  const data = await parseJsonOrThrow<AgentSessionPayload>(res);
  if (data.agentToken) setAgentSessionToken(data.agentToken);
  if (data.supabaseSession) void applySupabaseBackendSession(data.supabaseSession);
  return data;
}

export async function requestAgentPasswordResetApi(identifier: string): Promise<{ success: boolean; message: string }> {
  const res = await fetch('/api/agents/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ identifier }),
  });
  return parseJsonOrThrow<{ success: boolean; message: string }>(res);
}

export async function confirmAgentPasswordResetApi(
  token: string,
  newPassword: string,
  confirmPassword?: string
): Promise<{ success: boolean; message: string }> {
  const payload = token.startsWith('s1.')
    ? { resetToken: token, newPassword, confirmPassword }
    : { accessToken: token, newPassword, confirmPassword };
  const res = await fetch('/api/agents/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ success: boolean; message: string }>(res);
}

export async function logoutAgentApi(): Promise<void> {
  try {
    await agentFetch('/api/agents/logout', { method: 'POST' });
  } finally {
    setAgentSessionToken(null);
    void signOutSupabaseClient();
  }
}

export async function fetchAgentSessionApi(): Promise<AgentSessionPayload> {
  const res = await agentFetch('/api/agents/session', { cache: 'no-store' });
  const data = await parseJsonOrThrow<AgentSessionPayload>(res);
  if (data.agentToken) setAgentSessionToken(data.agentToken);
  if (data.supabaseSession) void applySupabaseBackendSession(data.supabaseSession);
  return data;
}

export async function uploadAgentPassportApi(payload: {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64?: string;
  blob?: Blob;
  agentId?: string;
  signal?: AbortSignal;
  onProgress?: (progress: SupabaseUploadProgress) => void;
}): Promise<{ id: string; url: string; sha256: string }> {
  const rawBlob = payload.blob || (payload.dataBase64 ? dataUrlToBlob(payload.dataBase64, payload.mimeType) : null);
  const supaCfg = getClientSupabaseConfig();

  let requestBody: Record<string, unknown>;
  if (supaCfg.isConfigured && rawBlob) {
    const supaRes = await uploadFileDirectToSupabaseStorage(rawBlob, {
      fileName: payload.fileName,
      visibility: 'private',
      folder: 'passports',
      scopePrefix: 'agents',
      agentId: payload.agentId || 'agent',
      agentToken: getAgentSessionToken(),
      signal: payload.signal,
      onProgress: payload.onProgress,
    });
    requestBody = {
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      sizeBytes: supaRes.sizeBytes,
      sha256: supaRes.sha256,
      storagePath: supaRes.path,
      cloudDownloadUrl: supaRes.publicUrl,
    };
  } else {
    payload.onProgress?.({
      loaded: 0,
      total: rawBlob?.size || 1,
      percentage: 15,
      stage: 'uploading',
      uploadMethod: 'direct-xhr',
    });
    requestBody = {
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      dataBase64: payload.dataBase64,
    };
  }

  const res = await agentFetch('/api/agents/upload-passport', {
    method: 'POST',
    signal: payload.signal,
    body: JSON.stringify(requestBody),
  });
  const result = await parseJsonOrThrow<{ id: string; url: string; sha256: string }>(res);
  payload.onProgress?.({
    loaded: rawBlob?.size || 1,
    total: rawBlob?.size || 1,
    percentage: 100,
    stage: 'registering',
    uploadMethod: supaCfg.isConfigured ? 'signed-xhr' : 'direct-xhr',
  });

  if (rawBlob && result.id) {
    try {
      await persistentStorage.saveVaultAsset(
        {
          id: result.id,
          url: result.url || `/api/files/${result.id}`,
          originalName: payload.fileName || 'agent_passport.jpg',
          mimeType: payload.mimeType,
          assetKind: 'image',
          sizeBytes: rawBlob.size,
          sha256: result.sha256,
          blobHash: result.sha256,
          visibility: 'private',
          category: 'agent-passport',
          folder: 'Election & Agents',
          ...(typeof requestBody.cloudDownloadUrl === 'string' ? { cloudUrl: requestBody.cloudDownloadUrl } : {}),
          ...(typeof requestBody.storagePath === 'string' ? { cloudPath: requestBody.storagePath } : {}),
          syncedToServer: true,
          blobAvailable: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        rawBlob
      );
    } catch {
      // Optional offline cache
    }
  }
  return result;
}

export async function enrollAgentIdCardApi(payload: {
  fullName: string;
  gender: 'Male' | 'Female' | 'Other';
  phone: string;
  dateOfBirth?: string;
  email?: string;
  nin?: string;
  votersCardNumber?: string;
  partyName: string;
  designation: string;
  residentialAddress: string;
  emergencyContact?: string;
  passportPhotoUrl: string;
}): Promise<{ agent: PollingUnitAgentLink; idCard: Record<string, any> }> {
  const res = await agentFetch('/api/agents/id-card/enroll', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ agent: PollingUnitAgentLink; idCard: Record<string, any> }>(res);
}

export async function downloadAgentIdCardPdfApi(
  agentId: string,
  viewerRole: 'agent' | 'admin' = 'agent',
  cardNumberFallback = 'Agent-ID-Card'
): Promise<void> {
  const url =
    viewerRole === 'admin'
      ? `/api/agents/id-card/pdf?agentId=${encodeURIComponent(agentId)}`
      : '/api/agents/id-card/pdf';
  const res = viewerRole === 'admin' ? await adminFetch(url) : await agentFetch(url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || 'Unable to generate CR80 ID Card PDF.');
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = `Agent_ID_Card_${cardNumberFallback.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

export interface SecondarySyncFailure {
  table: string;
  operation: 'SELECT' | 'UPSERT' | 'UPDATE' | 'DELETE';
  status: number;
  code: string | null;
  message: string;
  details?: string | null;
  hint?: string | null;
}

export interface AgentReportSyncResult {
  primarySaved?: boolean;
  secondarySyncStatus?: 'synced' | 'partial_failure';
  secondaryFailures?: SecondarySyncFailure[];
  warning?: string;
  report: ElectionReport;
  agent?: PollingUnitAgentLink;
  document?: Record<string, any>;
}

export async function submitAgentReportApi(payload: {
  electionId?: string;
  totalRegisteredVoters: number;
  totalAccreditedVoters: number;
  totalValidVotes: number;
  rejectedVotes: number;
  danmajeVotes: number;
  danmajePartyName: string;
  opponentVotes: number;
  opponentPartyName: string;
  otherPartyVotes: number;
  otherPartyName: string;
  notes?: string;
  inquiryDetails?: string;
}): Promise<AgentReportSyncResult> {
  const res = await agentFetch('/api/agents/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<AgentReportSyncResult>(res);
}

export async function retryAgentReportSecondarySyncApi(
  reportId: string
): Promise<AgentReportSyncResult> {
  const res = await agentFetch(`/api/agents/reports/${encodeURIComponent(reportId)}/retry-sync`, {
    method: 'POST',
  });
  return parseJsonOrThrow<AgentReportSyncResult>(res);
}

export async function uploadEc8aEvidenceApi(payload: {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64?: string;
  blob?: Blob;
  agentId?: string;
  reportId?: string;
  storagePath?: string;
  cloudDownloadUrl?: string;
  signal?: AbortSignal;
  onProgress?: (progress: SupabaseUploadProgress) => void;
}): Promise<{
  primarySaved?: boolean;
  secondarySyncStatus?: 'synced' | 'partial_failure';
  secondaryFailures?: SecondarySyncFailure[];
  warning?: string;
  document: Record<string, any>;
  report: ElectionReport;
  upload: Record<string, any>;
}> {
  const rawBlob = payload.blob || (payload.dataBase64 ? dataUrlToBlob(payload.dataBase64, payload.mimeType) : null);
  const supaCfg = getClientSupabaseConfig();

  let storagePath = payload.storagePath;
  let cloudDownloadUrl = payload.cloudDownloadUrl;
  let sizeBytes = rawBlob?.size;
  let sha256: string | undefined;

  if (supaCfg.isConfigured && rawBlob && (!storagePath || !cloudDownloadUrl)) {
    const supaRes = await uploadFileDirectToSupabaseStorage(rawBlob, {
      fileName: payload.fileName,
      visibility: 'private',
      folder: 'ec8a',
      scopePrefix: 'agents',
      agentId: payload.agentId || 'agent',
      agentToken: getAgentSessionToken(),
      signal: payload.signal,
      onProgress: payload.onProgress,
    });
    storagePath = supaRes.path;
    cloudDownloadUrl = supaRes.publicUrl;
    sizeBytes = supaRes.sizeBytes;
    sha256 = supaRes.sha256;
  } else {
    payload.onProgress?.({
      loaded: 0,
      total: rawBlob?.size || 1,
      percentage: 15,
      stage: 'uploading',
      uploadMethod: 'direct-xhr',
    });
  }

  const requestBody: Record<string, unknown> =
    storagePath && cloudDownloadUrl
      ? {
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          sizeBytes,
          sha256,
          reportId: payload.reportId,
          storagePath,
          cloudDownloadUrl,
        }
      : {
          fileName: payload.fileName,
          mimeType: payload.mimeType,
          dataBase64: payload.dataBase64,
          reportId: payload.reportId,
        };

  const res = await agentFetch('/api/agents/ec8a/upload', {
    method: 'POST',
    signal: payload.signal,
    body: JSON.stringify(requestBody),
  });
  const result = await parseJsonOrThrow<{
    primarySaved?: boolean;
    secondarySyncStatus?: 'synced' | 'partial_failure';
    secondaryFailures?: SecondarySyncFailure[];
    warning?: string;
    document: Record<string, any>;
    report: ElectionReport;
    upload: Record<string, any>;
  }>(res);
  payload.onProgress?.({
    loaded: rawBlob?.size || 1,
    total: rawBlob?.size || 1,
    percentage: 100,
    stage: 'registering',
    uploadMethod: supaCfg.isConfigured ? 'signed-xhr' : 'direct-xhr',
  });

  if (rawBlob) {
    try {
      const uplId = String(result.upload?.id || '');
      if (uplId) {
        await persistentStorage.saveVaultAsset(
          {
            id: uplId,
            url: String(result.upload?.url || `/api/files/${uplId}`),
            originalName: payload.fileName || 'ec8a_sheet.jpg',
            mimeType: payload.mimeType,
            assetKind: 'image',
            sizeBytes: rawBlob.size,
            sha256: String(result.upload?.sha256 || sha256 || ''),
            blobHash: String(result.upload?.sha256 || sha256 || ''),
            visibility: 'private',
            category: 'ec8a-evidence',
            folder: 'Election & Agents',
            ...(cloudDownloadUrl ? { cloudUrl: cloudDownloadUrl } : {}),
            ...(storagePath ? { cloudPath: storagePath } : {}),
            syncedToServer: true,
            blobAvailable: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          rawBlob
        );
      }
    } catch {
      // Optional offline cache
    }
  }
  return result;
}

export async function submitAgentIncidentApi(payload: {
  category: string;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  description: string;
  anonymous?: boolean;
}): Promise<AgentIncidentReport & { isEncryptedAtRest?: boolean; anonymous?: boolean; payloadSha256?: string }> {
  const res = await agentFetch('/api/agents/incidents', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<AgentIncidentReport & { isEncryptedAtRest?: boolean; anonymous?: boolean; payloadSha256?: string }>(res);
}

export async function markAgentNotificationReadApi(notificationId: string): Promise<AgentNotificationItem> {
  const res = await agentFetch(`/api/agents/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'POST',
  });
  return parseJsonOrThrow<AgentNotificationItem>(res);
}

export async function fetchAgentAssignedGpsApi(): Promise<{
  agentStatus: string;
  canSubmitGps: boolean;
  assignments: Array<Record<string, any>>;
  assignedPollingUnits: AssignedPollingUnitGpsItem[];
}> {
  const res = await agentFetch('/api/agents/polling-units/gps', { cache: 'no-store' });
  return parseJsonOrThrow(res);
}

export async function submitAgentGpsApi(
  pollingUnitId: string,
  payload: {
    latitude: number;
    longitude: number;
    accuracyMeters?: number;
    capturedAt?: string;
    source?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  warning?: string;
  pollingUnit: Record<string, unknown>;
  assignedPollingUnit?: AssignedPollingUnitGpsItem | null;
}> {
  const res = await agentFetch(`/api/agents/polling-units/${encodeURIComponent(pollingUnitId)}/gps`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

// ==================== ADMIN ELECTION API FUNCTIONS ====================

export async function fetchAdminElectionOverviewApi(): Promise<AdminElectionOverviewPayload> {
  const res = await adminFetch('/api/admin/election/overview', { cache: 'no-store' });
  return parseJsonOrThrow<AdminElectionOverviewPayload>(res);
}

export async function reviewAdminAgentApplicationApi(
  agentId: string,
  payload: {
    decision: 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'ARCHIVE';
    notes?: string;
    lgaId?: string;
    localGovernment?: string;
    wardId?: string;
    ward?: string;
    pollingUnitName?: string;
    pollingUnitCode?: string;
    pollingUnitId?: string;
    electionId?: string;
  }
): Promise<PollingUnitAgentLink> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}/review`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<PollingUnitAgentLink>(res);
}

export async function deactivateAdminAgentApi(
  agentId: string,
  payload: { mode?: 'DEACTIVATE' | 'ARCHIVE'; reason?: string; revokeAssignment?: boolean } = {}
): Promise<{ success: boolean; agent: PollingUnitAgentLink }> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}/deactivate`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ success: boolean; agent: PollingUnitAgentLink }>(res);
}

export async function reactivateAdminAgentApi(
  agentId: string
): Promise<{
  success: boolean;
  agent: PollingUnitAgentLink;
  assignmentRestored?: boolean;
  assignment?: Record<string, any>;
}> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}/reactivate`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res);
}

export async function removeAdminAgentAssignmentApi(
  agentId: string,
  payload: { mode?: 'DELETE' | 'SUSPEND'; reason?: string } = {}
): Promise<{
  success: boolean;
  backupEntryId?: string;
  agent: PollingUnitAgentLink;
  identityPreserved: boolean;
}> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}/assignment`, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function deleteAdminReportApi(
  reportId: string,
  payload: { reason?: string; resetAgentSubmissionStatus?: boolean } = {}
): Promise<{
  success: boolean;
  deletedReportId: string;
  backupEntryId?: string;
  agentPreserved: boolean;
}> {
  const res = await adminFetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function updateAdminAgentApi(
  agentId: string,
  payload: Partial<
    Pick<
      PollingUnitAgentLink,
      | 'agentName'
      | 'phone'
      | 'email'
      | 'partyName'
      | 'localGovernment'
      | 'ward'
      | 'pollingUnitName'
      | 'pollingUnitCode'
      | 'designation'
      | 'status'
    >
  > & {
    lgaId?: string;
    wardId?: string;
    pollingUnitId?: string;
    electionId?: string;
  }
): Promise<PollingUnitAgentLink> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<PollingUnitAgentLink>(res);
}

export interface AgentDeletePreviewResponse {
  agentId: string;
  fullName: string;
  pollingUnitCode: string;
  counts: {
    assignments: number;
    idCards: number;
    electionReports: number;
    reportStatusBreakdown: {
      pending: number;
      approved: number;
      rejected: number;
      draft: number;
    };
    candidateVoteScores: number;
    ec8aDocuments: number;
    incidents: number;
    notifications: number;
    verificationRecords: number;
    mediaAssets: number;
  };
}

export async function fetchAdminAgentDeletePreviewApi(
  agentId: string
): Promise<AgentDeletePreviewResponse> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}/delete-preview`, {
    method: 'GET',
  });
  return parseJsonOrThrow<AgentDeletePreviewResponse>(res);
}

export interface DeleteAdminAgentResponse {
  success: boolean;
  verified?: boolean;
  deletedAgentId?: string;
  deletedCounts?: {
    assignments: number;
    idCards: number;
    electionReports: number;
    candidateVoteScores: number;
    ec8aDocuments: number;
    incidents: number;
    notifications: number;
    verificationRecords?: number;
    mediaAssets: number;
    storageFiles?: number;
  };
  remainingCounts?: Record<string, number>;
  storageWarnings?: string[];
}

export async function deleteAdminAgentApi(agentId: string): Promise<DeleteAdminAgentResponse> {
  const res = await adminFetch(`/api/admin/agents/${encodeURIComponent(agentId)}`, {
    method: 'DELETE',
  });
  return parseJsonOrThrow<DeleteAdminAgentResponse>(res);
}

export interface PurgeOrphanedReportsResponse {
  success: boolean;
  purgedCounts: {
    electionReports: number;
    candidateVoteScores: number;
    ec8aDocuments: number;
    incidents: number;
    mediaAssets: number;
    storageFiles: number;
  };
  storageWarnings?: string[];
}

export async function purgeOrphanedReportsApi(): Promise<PurgeOrphanedReportsResponse> {
  const res = await adminFetch('/api/admin/election/purge-orphaned-reports', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow<PurgeOrphanedReportsResponse>(res);
}

export async function approveAdminIdCardApi(agentId: string, notes?: string): Promise<PollingUnitAgentLink> {
  const res = await adminFetch(`/api/admin/id-cards/${encodeURIComponent(agentId)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ notes: notes || '' }),
  });
  return parseJsonOrThrow<PollingUnitAgentLink>(res);
}

export async function rejectAdminIdCardApi(agentId: string, notes?: string): Promise<PollingUnitAgentLink> {
  const res = await adminFetch(`/api/admin/id-cards/${encodeURIComponent(agentId)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ notes: notes || '' }),
  });
  return parseJsonOrThrow<PollingUnitAgentLink>(res);
}

export async function revokeAdminIdCardApi(agentId: string): Promise<PollingUnitAgentLink> {
  const res = await adminFetch(`/api/admin/id-cards/${encodeURIComponent(agentId)}/revoke`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow<PollingUnitAgentLink>(res);
}

export async function bulkIssueAdminIdCardsApi(): Promise<{
  issuedCount: number;
  agents: PollingUnitAgentLink[];
}> {
  const res = await adminFetch('/api/admin/id-cards/bulk-issue', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow<{ issuedCount: number; agents: PollingUnitAgentLink[] }>(res);
}

export interface IdCardMismatchItem {
  cardId: string;
  agentId: string;
  type: string;
  details: string;
}

export interface AuditIdCardMismatchesResponse {
  totalAgentsChecked: number;
  totalCardsChecked: number;
  mismatchCount: number;
  mismatches: IdCardMismatchItem[];
  remoteMismatches: Array<Record<string, unknown>>;
}

export async function auditIdCardMismatchesApi(): Promise<AuditIdCardMismatchesResponse> {
  const res = await adminFetch('/api/admin/id-cards/audit-mismatches', {
    method: 'GET',
    cache: 'no-store',
  });
  return parseJsonOrThrow<AuditIdCardMismatchesResponse>(res);
}

export async function reconcileIdCardMismatchesApi(): Promise<{
  success: boolean;
  reconciledCardsCount: number;
  reconciledCardNumbersCount: number;
  orphanedCardsArchivedCount: number;
  remainingMismatches: IdCardMismatchItem[];
}> {
  const res = await adminFetch('/api/admin/id-cards/reconcile', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res);
}

export async function verifyAdminReportApi(
  reportId: string,
  status: 'PENDING' | 'VERIFIED' | 'REJECTED',
  response: string
): Promise<ElectionReport> {
  const res = await adminFetch(`/api/admin/reports/${encodeURIComponent(reportId)}/verify`, {
    method: 'PUT',
    body: JSON.stringify({ status, response, notes: response }),
  });
  return parseJsonOrThrow<ElectionReport>(res);
}

export async function reviewAdminEc8aApi(
  reportId: string,
  status: 'APPROVED' | 'REJECTED',
  notes: string
): Promise<ElectionReport> {
  const res = await adminFetch(`/api/admin/ec8a/${encodeURIComponent(reportId)}/review`, {
    method: 'PUT',
    body: JSON.stringify({ status, notes }),
  });
  return parseJsonOrThrow<ElectionReport>(res);
}

export async function respondAdminIncidentApi(
  incidentId: string,
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED',
  response: string
): Promise<AgentIncidentReport> {
  const res = await adminFetch(`/api/admin/incidents/${encodeURIComponent(incidentId)}/respond`, {
    method: 'PUT',
    body: JSON.stringify({ status, response, notes: response }),
  });
  return parseJsonOrThrow<AgentIncidentReport>(res);
}

export async function saveAdminMasterCatalogApi(
  entity: 'election' | 'party' | 'candidate' | 'lga' | 'ward' | 'pollingUnit',
  record: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const res = await adminFetch('/api/admin/election/master', {
    method: 'POST',
    body: JSON.stringify({ entity, record }),
  });
  return parseJsonOrThrow<Record<string, unknown>>(res);
}

export async function downloadElectionExportFile(endpoint: string, fallbackFilename: string): Promise<void> {
  const res = await adminFetch(endpoint);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || 'Export download failed.');
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fallbackFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

// ==================== AGENT TOTP TWO-FACTOR AUTHENTICATION ====================

export interface AgentTotpStatusResponse {
  enabled: boolean;
  pendingSetup: boolean;
  enabledAt: string | null;
}

export interface AgentTotpSetupResponse {
  manualKey: string;
  qrCodeDataUrl: string;
  otpauthUrl: string;
  issuer: string;
  accountLabel: string;
}

export async function fetchAgentTotpStatusApi(): Promise<AgentTotpStatusResponse> {
  const res = await agentFetch('/api/agents/totp/status');
  return parseJsonOrThrow<AgentTotpStatusResponse>(res);
}

export async function startAgentTotpSetupApi(): Promise<AgentTotpSetupResponse> {
  const res = await agentFetch('/api/agents/totp/setup', { method: 'POST' });
  return parseJsonOrThrow<AgentTotpSetupResponse>(res);
}

export async function confirmAgentTotpSetupApi(code: string): Promise<{ success: boolean; enabled: boolean; enabledAt?: string }> {
  const res = await agentFetch('/api/agents/totp/confirm', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
  return parseJsonOrThrow<{ success: boolean; enabled: boolean; enabledAt?: string }>(res);
}

export async function disableAgentTotpApi(code: string): Promise<{ success: boolean; enabled: boolean }> {
  const res = await agentFetch('/api/agents/totp/disable', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
  return parseJsonOrThrow<{ success: boolean; enabled: boolean }>(res);
}

export async function verifyAgentLoginTotpApi(payload: {
  challengeToken: string;
  code: string;
}): Promise<Record<string, any>> {
  const res = await fetch('/api/agents/login/verify-totp', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<Record<string, any>>(res);
  if (data.agentToken) {
    setAgentSessionToken(String(data.agentToken));
  }
  return data;
}

// ==================== ADMIN EC8A SHA-256 INTEGRITY VERIFICATION ====================

export interface ElectionIntegrityItem {
  id: string;
  pollingUnitCode: string;
  pollingUnitName: string;
  recordedSha256: string;
  computedSha256: string | null;
  status: 'VERIFIED' | 'TAMPERED' | 'MISSING_BLOB' | 'EXTERNAL_HASH_RECORDED';
  checkedAt: string;
}

export interface ElectionIntegrityReport {
  checkedAt: string;
  totalChecked: number;
  verifiedCount: number;
  tamperedCount: number;
  missingBlobCount: number;
  externalCount: number;
  agentsWithTotpEnabled: number;
  totalIncidents: number;
  encryptedIncidentsCount: number;
  overallStatus: 'CLEAN' | 'ALERT_TAMPER_DETECTED';
  items: ElectionIntegrityItem[];
}

export async function runElectionIntegrityCheckApi(): Promise<ElectionIntegrityReport> {
  const res = await adminFetch('/api/admin/election/integrity-check');
  return parseJsonOrThrow<ElectionIntegrityReport>(res);
}
