import {
  ContactSubmission,
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  MediaEngagementItem,
  NewsArticle,
  ProgramApplication,
  Project,
  TownHallTopic
} from '../types';
import { Translations } from './i18n';
import { adminFetch, getInMemoryAuthToken } from './adminAuth';
import { getClientSupabaseConfig } from '../supabase';
import {
  uploadFileDirectToSupabaseStorage,
  uploadValidatedFileDirectToSupabase,
  registerDirectSupabaseMetadata,
  SupabaseMetadataSyncError,
  type PreservedStageAUpload,
  type SupabaseUploadProgress,
} from './supabaseStorageClient';
import {
  computeBlobSha256,
  dataUrlToBlob,
  persistentStorage,
  type PersistentVaultRecord,
} from './persistentStorage';

export { SupabaseMetadataSyncError, type PreservedStageAUpload };

export interface PortalStatsPayload {
  projectsCount: string;
  billsCount: string;
  citizensCount: string;
  wardsCount: string;
}

export interface PublicPortalBootstrap {
  stats?: PortalStatsPayload;
  translations?: Translations;
  projects?: Project[];
  legislative?: LegislativeRecord[];
  programs?: EmpowermentProgram[];
  news?: NewsArticle[];
  gallery?: GalleryItem[];
}

async function parseJsonOrThrow<T>(res: Response, fallbackMessage: string): Promise<T> {
  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(payload?.error || `${fallbackMessage} (HTTP ${res.status})`);
  }

  return payload as T;
}

async function fetchPublicJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  return parseJsonOrThrow<T>(res, `Unable to load portal data (${url})`);
}

export async function fetchPublicPortalBootstrap(): Promise<PublicPortalBootstrap> {
  const [stats, translations, projects, legislative, programs, news, gallery] = await Promise.all([
    fetchPublicJson<PortalStatsPayload>('/api/stats'),
    fetchPublicJson<Translations>('/api/translations'),
    fetchPublicJson<Project[]>('/api/projects'),
    fetchPublicJson<LegislativeRecord[]>('/api/legislative'),
    fetchPublicJson<EmpowermentProgram[]>('/api/programs'),
    fetchPublicJson<NewsArticle[]>('/api/news'),
    fetchPublicJson<GalleryItem[]>('/api/gallery')
  ]);

  return {
    stats,
    translations,
    projects,
    legislative,
    programs,
    news,
    gallery
  };
}

// ==================== PUBLIC CITIZEN PORTAL ENDPOINTS ====================

export async function submitCitizenApplication(
  application: Partial<ProgramApplication>
): Promise<ProgramApplication> {
  const res = await fetch('/api/applications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(application)
  });
  return parseJsonOrThrow<ProgramApplication>(res, 'Unable to submit application');
}

export async function trackCitizenApplication(
  referenceNumber: string,
  verifier?: string
): Promise<ProgramApplication | null> {
  const params = new URLSearchParams({ ref: referenceNumber.trim() });
  if (verifier && verifier.trim()) {
    params.set('verifier', verifier.trim());
  }
  const res = await fetch(`/api/applications/track?${params.toString()}`);
  if (res.status === 404) return null;
  return parseJsonOrThrow<ProgramApplication>(res, 'Unable to track application');
}

export async function submitCitizenContact(
  payload: Pick<ContactSubmission, 'name' | 'email' | 'phone' | 'category' | 'message'>
): Promise<ContactSubmission> {
  const res = await fetch('/api/contacts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseJsonOrThrow<ContactSubmission>(res, 'Unable to submit enquiry');
}

export async function submitCitizenPetition(
  petition: Partial<ProgramApplication>
): Promise<ProgramApplication> {
  const res = await fetch('/api/petitions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(petition)
  });
  return parseJsonOrThrow<ProgramApplication>(res, 'Unable to submit petition');
}

export async function trackCitizenPetition(
  referenceNumber: string
): Promise<ProgramApplication | null> {
  const params = new URLSearchParams({ ref: referenceNumber.trim() });
  const res = await fetch(`/api/petitions/track?${params.toString()}`);
  if (res.status === 404) return null;
  return parseJsonOrThrow<ProgramApplication>(res, 'Unable to track petition');
}

// ==================== PROTECTED ADMIN CMS ENDPOINTS ====================

export async function saveAdminStats(stats: PortalStatsPayload): Promise<PortalStatsPayload> {
  const res = await adminFetch('/api/stats', {
    method: 'PUT',
    body: JSON.stringify(stats)
  });
  return parseJsonOrThrow<PortalStatsPayload>(res, 'Failed to save headline statistics');
}

export async function saveAdminTranslations(translations: Translations): Promise<Translations> {
  const res = await adminFetch('/api/translations', {
    method: 'PUT',
    body: JSON.stringify(translations)
  });
  return parseJsonOrThrow<Translations>(res, 'Failed to save translations');
}

export async function createAdminProject(project: Partial<Project>): Promise<Project> {
  const res = await adminFetch('/api/projects', {
    method: 'POST',
    body: JSON.stringify(project)
  });
  return parseJsonOrThrow<Project>(res, 'Failed to create project');
}

export async function updateAdminProject(id: string, project: Partial<Project>): Promise<Project> {
  const res = await adminFetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(project)
  });
  return parseJsonOrThrow<Project>(res, 'Failed to update project');
}

export async function deleteAdminProject(id: string): Promise<void> {
  const res = await adminFetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete project');
}

export async function createAdminNews(article: Partial<NewsArticle>): Promise<NewsArticle> {
  const res = await adminFetch('/api/news', {
    method: 'POST',
    body: JSON.stringify(article)
  });
  return parseJsonOrThrow<NewsArticle>(res, 'Failed to publish news article');
}

export async function updateAdminNews(id: string, article: Partial<NewsArticle>): Promise<NewsArticle> {
  const res = await adminFetch(`/api/news/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(article)
  });
  return parseJsonOrThrow<NewsArticle>(res, 'Failed to update news article');
}

export async function deleteAdminNews(id: string): Promise<void> {
  const res = await adminFetch(`/api/news/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete news article');
}

export async function createAdminLegislative(record: Partial<LegislativeRecord>): Promise<LegislativeRecord> {
  const res = await adminFetch('/api/legislative', {
    method: 'POST',
    body: JSON.stringify(record)
  });
  return parseJsonOrThrow<LegislativeRecord>(res, 'Failed to create legislative record');
}

export async function deleteAdminLegislative(id: string): Promise<void> {
  const res = await adminFetch(`/api/legislative/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete legislative record');
}

export async function createAdminProgram(program: Partial<EmpowermentProgram>): Promise<EmpowermentProgram> {
  const res = await adminFetch('/api/programs', {
    method: 'POST',
    body: JSON.stringify(program)
  });
  return parseJsonOrThrow<EmpowermentProgram>(res, 'Failed to create empowerment programme');
}

export async function updateAdminProgram(
  id: string,
  program: Partial<EmpowermentProgram>
): Promise<EmpowermentProgram> {
  const res = await adminFetch(`/api/programs/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(program)
  });
  return parseJsonOrThrow<EmpowermentProgram>(res, 'Failed to update empowerment programme');
}

export async function deleteAdminProgram(id: string): Promise<void> {
  const res = await adminFetch(`/api/programs/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete empowerment programme');
}

export async function createAdminGallery(item: Partial<GalleryItem>): Promise<GalleryItem> {
  const res = await adminFetch('/api/gallery', {
    method: 'POST',
    body: JSON.stringify(item)
  });
  return parseJsonOrThrow<GalleryItem>(res, 'Failed to add media record');
}

export async function updateAdminGallery(id: string, item: Partial<GalleryItem>): Promise<GalleryItem> {
  const res = await adminFetch(`/api/gallery/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(item)
  });
  return parseJsonOrThrow<GalleryItem>(res, 'Failed to update media record');
}

export async function deleteAdminGallery(id: string): Promise<void> {
  const res = await adminFetch(`/api/gallery/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete media record');
}

export async function fetchAdminContacts(): Promise<ContactSubmission[]> {
  const res = await adminFetch('/api/contacts');
  return parseJsonOrThrow<ContactSubmission[]>(res, 'Failed to fetch enquiries');
}

export async function updateAdminContact(
  id: string,
  update: Partial<ContactSubmission>
): Promise<ContactSubmission> {
  const res = await adminFetch(`/api/contacts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(update)
  });
  return parseJsonOrThrow<ContactSubmission>(res, 'Failed to update enquiry status');
}

export async function deleteAdminContact(id: string): Promise<void> {
  const res = await adminFetch(`/api/contacts/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete enquiry');
}

export async function fetchAdminApplications(): Promise<ProgramApplication[]> {
  const res = await adminFetch('/api/applications');
  return parseJsonOrThrow<ProgramApplication[]>(res, 'Failed to fetch applications');
}

export async function updateAdminApplication(
  id: string,
  application: Partial<ProgramApplication>
): Promise<ProgramApplication> {
  const res = await adminFetch(`/api/applications/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(application)
  });
  return parseJsonOrThrow<ProgramApplication>(res, 'Failed to update application');
}

export async function deleteAdminApplication(id: string): Promise<void> {
  const res = await adminFetch(`/api/applications/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete application');
}

export async function fetchAdminPetitions(): Promise<ProgramApplication[]> {
  const res = await adminFetch('/api/petitions');
  return parseJsonOrThrow<ProgramApplication[]>(res, 'Failed to fetch petitions');
}

export async function updateAdminPetition(
  id: string,
  petition: Partial<ProgramApplication>
): Promise<ProgramApplication> {
  const res = await adminFetch(`/api/petitions/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(petition)
  });
  return parseJsonOrThrow<ProgramApplication>(res, 'Failed to update petition');
}

export async function deleteAdminPetition(id: string): Promise<void> {
  const res = await adminFetch(`/api/petitions/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete petition');
}

// ==================== SERVER ANALYTICS ENDPOINTS ====================

export interface ServerAnalyticsPayload {
  baselineDate: string;
  totalPageViews: number;
  totalVisits: number;
  uniqueVisitors: string[];
  topPages: Record<string, { path: string; title: string; views: number; lastVisited: string }>;
  deviceCategories: { desktop: number; mobile: number; tablet: number };
  trafficSources: Record<string, number>;
  dailyVisits: Record<string, { views: number; visits: number; date: string }>;
  recentActivity: Array<{
    id: string;
    path: string;
    title: string;
    timestamp: string;
    device: 'Desktop' | 'Mobile' | 'Tablet';
    source: string;
    visitorIdShort: string;
  }>;
}

export async function fetchAdminAnalytics(): Promise<ServerAnalyticsPayload> {
  const res = await adminFetch('/api/analytics');
  return parseJsonOrThrow<ServerAnalyticsPayload>(res, 'Failed to fetch portal analytics');
}

export async function resetAdminAnalytics(): Promise<ServerAnalyticsPayload> {
  const res = await adminFetch('/api/analytics/reset', {
    method: 'POST'
  });
  return parseJsonOrThrow<ServerAnalyticsPayload>(res, 'Failed to reset analytics baseline');
}

// ==================== LIVE CYBERSECURITY ENDPOINTS ====================

export interface SecurityBlockedIp {
  ip: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
}

export interface SecuritySessionItem {
  handle: string;
  userId: string;
  email: string;
  role: string;
  scope: 'PRE_CHANGE_ONLY' | 'FULL_ACCESS';
  rememberMe: boolean;
  ip: string;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  idleTimeoutMs: number;
  isCurrent: boolean;
}

export interface SecurityPostureItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface SecurityAuditLogItem {
  id: string;
  timestamp: string;
  email: string;
  role: string;
  action: string;
  status: 'SUCCESS' | 'WARNING' | 'BLOCKED';
  ip: string;
  details: string;
}

export interface SecurityOverviewPayload {
  emergencyLockdown: boolean;
  blockedIps: SecurityBlockedIp[];
  activeSessions: SecuritySessionItem[];
  auditLogs: SecurityAuditLogItem[];
  postureChecks: SecurityPostureItem[];
  telemetry: {
    activeSessionCount: number;
    blockedIpCount: number;
    blockedEvents24h: number;
    warningEvents24h: number;
    lockedAccountsCount: number;
    pendingPasswordChangeCount: number;
    recoveryCodesRemaining: number;
    activeAdminCount: number;
  };
}

export async function fetchSecurityOverview(): Promise<SecurityOverviewPayload> {
  const res = await adminFetch('/api/admin/security/overview');
  return parseJsonOrThrow<SecurityOverviewPayload>(res, 'Failed to load live security overview');
}

export async function toggleSecurityLockdown(enabled: boolean): Promise<{ emergencyLockdown: boolean }> {
  const res = await adminFetch('/api/admin/security/lockdown', {
    method: 'POST',
    body: JSON.stringify({ enabled })
  });
  return parseJsonOrThrow<{ emergencyLockdown: boolean }>(res, 'Failed to update security lockdown state');
}

export async function addSecurityBlockedIp(ip: string, reason: string): Promise<{ blockedIps: SecurityBlockedIp[] }> {
  const res = await adminFetch('/api/admin/security/blocked-ips', {
    method: 'POST',
    body: JSON.stringify({ ip, reason })
  });
  return parseJsonOrThrow<{ blockedIps: SecurityBlockedIp[] }>(res, 'Failed to add IP to firewall blocklist');
}

export async function removeSecurityBlockedIp(ip: string): Promise<{ blockedIps: SecurityBlockedIp[] }> {
  const res = await adminFetch(`/api/admin/security/blocked-ips/${encodeURIComponent(ip)}`, {
    method: 'DELETE'
  });
  return parseJsonOrThrow<{ blockedIps: SecurityBlockedIp[] }>(res, 'Failed to remove IP from firewall blocklist');
}

export async function revokeSecuritySession(handle: string): Promise<void> {
  const res = await adminFetch(`/api/admin/security/sessions/${encodeURIComponent(handle)}/revoke`, {
    method: 'POST'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to revoke administrator session');
}

// ==================== VALIDATED MEDIA UPLOAD HELPER ====================

export interface UploadedMediaResponse {
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  visibility: 'public' | 'private';
  cloudUrl?: string;
  cloudPath?: string;
  storageBucket?: string;
  syncedToServer?: boolean;
}

export function inferUploadMimeType(
  file: Pick<File, 'name' | 'type'>
): 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | null {
  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType === 'image/jpg' || rawType === 'image/jpeg') return 'image/jpeg';
  if (rawType === 'image/png') return 'image/png';
  if (rawType === 'image/webp') return 'image/webp';
  if (rawType === 'application/pdf') return 'application/pdf';

  const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'pdf') return 'application/pdf';
  if (rawType.startsWith('image/')) return 'image/jpeg';
  return null;
}

export async function optimizeImageFileToDataUrl(
  file: File,
  options: { maxDim?: number; quality?: number; fixedWidth?: number; fixedHeight?: number } = {}
): Promise<{ dataUrl: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; fileName: string }> {
  const maxDim = options.maxDim ?? 1600;
  const quality = options.quality ?? 0.86;

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });

  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let targetW = img.width || 1;
        let targetH = img.height || 1;

        if (options.fixedWidth && options.fixedHeight) {
          targetW = options.fixedWidth;
          targetH = options.fixedHeight;
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetW, targetH);
            const scale = Math.max(targetW / img.width, targetH / img.height);
            const drawW = img.width * scale;
            const drawH = img.height * scale;
            ctx.drawImage(img, (targetW - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);
          }
        } else {
          if (targetW > maxDim || targetH > maxDim) {
            const ratio = Math.min(maxDim / targetW, maxDim / targetH);
            targetW = Math.max(1, Math.round(targetW * ratio));
            targetH = Math.max(1, Math.round(targetH * ratio));
          }
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);
          }
        }

        const outDataUrl = canvas.toDataURL('image/jpeg', quality);
        const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '');
        resolve({
          dataUrl: outDataUrl,
          mimeType: 'image/jpeg',
          fileName: `${baseName || 'photo'}.jpg`
        });
      } catch {
        reject(new Error('Unable to compress selected image in browser.'));
      }
    };
    img.onerror = () => reject(new Error('Unsupported or corrupted image file. Please select a valid JPG, PNG, or WEBP photo.'));
    img.src = rawDataUrl;
  });
}

function inferFolderFromCategory(category?: string, explicitFolder?: string): string {
  if (explicitFolder && explicitFolder.trim()) return explicitFolder.trim().slice(0, 64);
  const c = (category || '').toLowerCase();
  if (c.includes('project')) return 'Projects';
  if (c.includes('news') || c.includes('national')) return 'News & Press';
  if (c.includes('gallery') || c.includes('video')) return 'Gallery & Videos';
  if (c.includes('legislat') || c.includes('bill') || c.includes('gazette')) return 'Legislative Docs';
  if (c.includes('empower') || c.includes('program')) return 'Empowerment';
  if (c.includes('ec8a') || c.includes('agent') || c.includes('passport')) return 'Election & Agents';
  if (c.includes('citizen') || c.includes('application')) return 'Citizen Dossiers';
  return 'General Archive';
}

function inferAssetKindFromMime(mimeType: string): VaultAssetKind {
  const lower = (mimeType || '').toLowerCase();
  if (lower.startsWith('image/')) return 'image';
  if (lower.startsWith('video/')) return 'video';
  if (lower.startsWith('audio/')) return 'audio';
  if (lower.includes('zip')) return 'archive';
  return 'document';
}

const VAULT_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  pdf: 'application/pdf',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  csv: 'text/csv',
  txt: 'text/plain',
};

const BLOCKED_CLIENT_EXT = new Set([
  'exe', 'msi', 'bat', 'cmd', 'sh', 'bash', 'zsh', 'ps1', 'vbs', 'js', 'mjs', 'cjs', 'php', 'py', 'rb', 'pl', 'cgi', 'html', 'htm', 'svg', 'dll', 'so', 'dylib', 'app', 'apk', 'jar',
]);

function inferClientVaultMime(file: Pick<File, 'name' | 'type'>): string | null {
  const cleanName = String(file.name || '').trim();
  const ext = cleanName.includes('.') ? cleanName.split('.').pop()!.toLowerCase() : '';
  if (ext && BLOCKED_CLIENT_EXT.has(ext)) return null;
  const raw = String(file.type || '').trim().toLowerCase().split(';')[0];
  if (raw && Object.values(VAULT_EXT_TO_MIME).includes(raw)) return raw;
  if (raw === 'image/jpg') return 'image/jpeg';
  if (ext && VAULT_EXT_TO_MIME[ext]) return VAULT_EXT_TO_MIME[ext];
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode file for upload.'));
    reader.readAsDataURL(blob);
  });
}

function generateCanonicalUploadId(): string {
  return `upl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function uploadValidatedMedia(payload: {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  dataBase64?: string;
  file?: File | Blob;
  blob?: Blob;
  visibility?: 'public' | 'private';
  category?: string;
  folder?: string;
  useAdminAuth?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: SupabaseUploadProgress) => void;
}): Promise<UploadedMediaResponse> {
  const rawBlob =
    payload.file ||
    payload.blob ||
    (payload.dataBase64 ? dataUrlToBlob(payload.dataBase64, payload.mimeType) : null);
  const visibility = payload.visibility || 'private';
  const category = payload.category || 'general';
  const supaCfg = getClientSupabaseConfig();

  if (supaCfg.isConfigured && rawBlob) {
    const uploaded = await uploadValidatedFileDirectToSupabase(rawBlob, {
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      visibility,
      category,
      folder: payload.folder || inferFolderFromCategory(category),
      scopePrefix: payload.useAdminAuth ? 'admin' : 'citizens',
      authBearer: payload.useAdminAuth ? getInMemoryAuthToken() : null,
      signal: payload.signal,
      onProgress: payload.onProgress,
    });

    try {
      const persistentRecord: PersistentVaultRecord = {
        id: uploaded.id,
        url: uploaded.url,
        originalName: uploaded.originalName,
        mimeType: uploaded.mimeType,
        assetKind: inferAssetKindFromMime(uploaded.mimeType),
        sizeBytes: uploaded.sizeBytes || rawBlob.size,
        sha256: uploaded.sha256,
        blobHash: uploaded.sha256,
        visibility: uploaded.visibility,
        category,
        folder: payload.folder || inferFolderFromCategory(category),
        cloudUrl: uploaded.cloudUrl,
        cloudPath: uploaded.cloudPath,
        syncedToServer: true,
        blobAvailable: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await persistentStorage.saveVaultAsset(persistentRecord, rawBlob);
    } catch {
      // IndexedDB cache is optional; Supabase + PostgreSQL already persisted the object & record
    }

    return uploaded;
  }

  let base64Payload = payload.dataBase64 || '';
  if (!base64Payload && rawBlob) {
    base64Payload = await blobToDataUrl(rawBlob);
  }

  payload.onProgress?.({
    loaded: 0,
    total: rawBlob?.size || base64Payload.length,
    percentage: 10,
    stage: 'uploading',
    uploadMethod: 'direct-xhr',
  });

  const body = JSON.stringify({
    fileName: payload.fileName,
    mimeType: payload.mimeType,
    dataBase64: base64Payload,
    visibility,
    category,
  });

  const res = payload.useAdminAuth
    ? await adminFetch('/api/uploads', { method: 'POST', body, signal: payload.signal })
    : await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        signal: payload.signal,
        body,
      });

  const uploaded = await parseJsonOrThrow<UploadedMediaResponse>(res, 'File upload validation failed');
  payload.onProgress?.({
    loaded: rawBlob?.size || uploaded.sizeBytes || 1,
    total: rawBlob?.size || uploaded.sizeBytes || 1,
    percentage: 100,
    stage: 'registering',
    uploadMethod: 'direct-xhr',
  });

  if (rawBlob) {
    try {
      await persistentStorage.saveVaultAsset(
        {
          id: uploaded.id,
          url: uploaded.url,
          originalName: uploaded.originalName,
          mimeType: uploaded.mimeType,
          assetKind: inferAssetKindFromMime(uploaded.mimeType),
          sizeBytes: uploaded.sizeBytes || rawBlob.size,
          sha256: uploaded.sha256,
          blobHash: uploaded.sha256,
          visibility: uploaded.visibility,
          category,
          folder: payload.folder || inferFolderFromCategory(category),
          ...(uploaded.cloudUrl ? { cloudUrl: uploaded.cloudUrl } : {}),
          ...(uploaded.cloudPath ? { cloudPath: uploaded.cloudPath } : {}),
          syncedToServer: true,
          blobAvailable: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        rawBlob
      );
    } catch {
      // Optional local cache
    }
  }

  return { ...uploaded, syncedToServer: true };
}

export async function prepareAndUploadImageFile(
  file: File,
  options: {
    visibility?: 'public' | 'private';
    category?: string;
    folder?: string;
    useAdminAuth?: boolean;
    maxDim?: number;
    fixedWidth?: number;
    fixedHeight?: number;
    signal?: AbortSignal;
    onProgress?: (progress: SupabaseUploadProgress) => void;
  } = {}
): Promise<UploadedMediaResponse & { previewDataUrl: string }> {
  const detectedMime = inferUploadMimeType(file);
  if (!detectedMime || detectedMime === 'application/pdf') {
    throw new Error('Please select a valid image file (JPG, PNG, or WEBP).');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Selected image file is too large (over 20 MB). Please pick a smaller image.');
  }

  options.onProgress?.({
    loaded: 0,
    total: file.size,
    percentage: 0,
    stage: 'preparing',
  });

  const optimized = await optimizeImageFileToDataUrl(file, {
    maxDim: options.maxDim ?? 1600,
    fixedWidth: options.fixedWidth,
    fixedHeight: options.fixedHeight,
  });
  const optimizedBlob = dataUrlToBlob(optimized.dataUrl, optimized.mimeType);

  const uploaded = await uploadValidatedMedia({
    fileName: optimized.fileName,
    mimeType: optimized.mimeType,
    dataBase64: optimized.dataUrl,
    blob: optimizedBlob || undefined,
    visibility: options.visibility || 'private',
    category: options.category || 'general',
    folder: options.folder,
    useAdminAuth: options.useAdminAuth,
    signal: options.signal,
    onProgress: options.onProgress,
  });

  return {
    ...uploaded,
    previewDataUrl: optimized.dataUrl,
  };
}

export async function retryDirectCloudAssetRegistration(
  stageA: PreservedStageAUpload,
  signal?: AbortSignal
): Promise<UploadedMediaResponse> {
  const registered = await registerDirectSupabaseMetadata(stageA, signal);
  return {
    id: registered.id,
    url: registered.url,
    originalName: registered.originalName,
    mimeType: registered.mimeType,
    sizeBytes: registered.sizeBytes,
    sha256: registered.sha256,
    visibility: registered.visibility,
    cloudUrl: registered.cloudUrl,
    cloudPath: registered.cloudPath,
    storageBucket: registered.storageBucket,
    syncedToServer: true,
  };
}

export type VaultAssetKind = 'image' | 'video' | 'audio' | 'document' | 'archive';

export interface StoredUploadRecord {
  id: string;
  url: string;
  originalName: string;
  mimeType: string;
  assetKind?: VaultAssetKind;
  sizeBytes: number;
  sha256: string;
  blobHash?: string;
  visibility: 'public' | 'private';
  category: string;
  folder?: string;
  tags?: string[];
  notes?: string;
  pinned?: boolean;
  uploadedBy?: string;
  ownerAgentId?: string;
  cloudUrl?: string;
  cloudPath?: string;
  syncedToServer?: boolean;
  createdAt: string;
  updatedAt?: string;
  deduplicated?: boolean;
  blobAvailable?: boolean;
}

export interface StorageVolumeTelemetry {
  count: number;
  totalBytes: number;
  logicalBytes?: number;
  physicalBytes?: number;
  dedupSavedBytes?: number;
  dedupRatioPercent?: number;
  totalDiskBytes?: number | null;
  freeDiskBytes?: number | null;
  usedDiskBytes?: number;
  storageEngine?: string;
  storageMode?: 'supabase' | 'persistent-disk' | 's3-object-storage' | 'vercel-blob' | 'ephemeral-tmp';
  isDurable?: boolean;
  deploymentTarget?: 'node-vps' | 'vercel-serverless';
  persistenceWarning?: string | null;
  byKind?: Record<VaultAssetKind, { count: number; bytes: number }>;
}

export interface AdminUploadVaultResponse {
  files: StoredUploadRecord[];
  stats: StorageVolumeTelemetry;
}

const sessionRehydratedIds = new Set<string>();

function computeMergedVaultStats(
  files: StoredUploadRecord[],
  baseStats?: StorageVolumeTelemetry
): StorageVolumeTelemetry {
  const seenBlobs = new Set<string>();
  let logicalBytes = 0;
  let physicalBytes = 0;
  const byKind: Record<VaultAssetKind, { count: number; bytes: number }> = {
    image: { count: 0, bytes: 0 },
    video: { count: 0, bytes: 0 },
    audio: { count: 0, bytes: 0 },
    document: { count: 0, bytes: 0 },
    archive: { count: 0, bytes: 0 },
  };

  for (const item of files) {
    const size = Math.max(0, Number(item.sizeBytes || 0));
    const kind = item.assetKind || inferAssetKindFromMime(item.mimeType);
    logicalBytes += size;
    byKind[kind].count += 1;
    byKind[kind].bytes += size;

    const key = item.blobHash || item.sha256 || item.id;
    if (!seenBlobs.has(key)) {
      seenBlobs.add(key);
      physicalBytes += size;
    }
  }

  const dedupSavedBytes = Math.max(0, logicalBytes - physicalBytes);
  const dedupRatioPercent = logicalBytes > 0 ? Math.round((dedupSavedBytes / logicalBytes) * 1000) / 10 : 0;

  return {
    ...(baseStats || {}),
    count: files.length,
    totalBytes: physicalBytes,
    logicalBytes,
    physicalBytes,
    dedupSavedBytes,
    dedupRatioPercent,
    byKind,
  };
}

async function rehydrateVaultAssetToServer(
  record: StoredUploadRecord,
  blob: Blob
): Promise<StoredUploadRecord | null> {
  if (!record.id || !blob || blob.size === 0) return null;
  try {
    if (blob.size <= 2.5 * 1024 * 1024) {
      const dataBase64 = await blobToDataUrl(blob);
      const res = await adminFetch('/api/admin/uploads/single', {
        method: 'POST',
        body: JSON.stringify({
          id: record.id,
          fileName: record.originalName,
          mimeType: record.mimeType,
          dataBase64,
          visibility: record.visibility || 'public',
          category: record.category || 'admin-vault',
          folder: record.folder || 'General Archive',
          tags: record.tags || [],
          notes: record.notes || '',
          ...(record.cloudUrl ? { cloudUrl: record.cloudUrl } : {}),
          ...(record.cloudPath ? { cloudPath: record.cloudPath } : {}),
        }),
      });
      if (!res.ok) return null;
      const payload = (await res.json()) as { file: StoredUploadRecord };
      await persistentStorage.saveVaultAsset(
        {
          ...record,
          ...payload.file,
          syncedToServer: true,
          blobAvailable: true,
        },
        blob
      );
      return { ...payload.file, syncedToServer: true, blobAvailable: true };
    }

    if (record.cloudUrl && record.sha256) {
      const regRes = await adminFetch('/api/admin/uploads/register-cloud', {
        method: 'POST',
        body: JSON.stringify({
          id: record.id,
          fileName: record.originalName,
          mimeType: record.mimeType,
          sizeBytes: blob.size,
          sha256: record.sha256,
          visibility: record.visibility || 'public',
          category: record.category || 'admin-vault',
          folder: record.folder || 'General Archive',
          tags: record.tags || [],
          notes: record.notes || '',
          pinned: Boolean(record.pinned),
          cloudUrl: record.cloudUrl,
          cloudPath: record.cloudPath,
        }),
      });
      if (regRes.ok) {
        const payload = (await regRes.json()) as { file: StoredUploadRecord };
        return { ...payload.file, syncedToServer: true, blobAvailable: true };
      }
    }

    // Attempt chunked rehydration for large local-only assets
    const initRes = await adminFetch('/api/admin/uploads/init', {
      method: 'POST',
      body: JSON.stringify({
        id: record.id,
        fileName: record.originalName,
        mimeType: record.mimeType,
        totalBytes: blob.size,
        visibility: record.visibility || 'public',
        category: record.category || 'admin-vault',
        folder: record.folder || 'General Archive',
        tags: record.tags || [],
        notes: record.notes || '',
        ...(record.cloudUrl ? { cloudUrl: record.cloudUrl } : {}),
        ...(record.cloudPath ? { cloudPath: record.cloudPath } : {}),
      }),
    });
    if (!initRes.ok) return null;
    const session = (await initRes.json()) as { uploadId: string; chunkSizeBytes: number };
    const chunkSize = Math.max(512 * 1024, Math.min(session.chunkSizeBytes || 2 * 1024 * 1024, 2 * 1024 * 1024));
    let offset = 0;
    while (offset < blob.size) {
      const nextEnd = Math.min(offset + chunkSize, blob.size);
      const chunkRes = await adminFetch(
        `/api/admin/uploads/chunk/${encodeURIComponent(session.uploadId)}?offset=${offset}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: blob.slice(offset, nextEnd),
        }
      );
      if (!chunkRes.ok) {
        void adminFetch(`/api/admin/uploads/session/${encodeURIComponent(session.uploadId)}`, { method: 'DELETE' }).catch(() => undefined);
        return null;
      }
      offset = nextEnd;
    }
    const completeRes = await adminFetch(`/api/admin/uploads/complete/${encodeURIComponent(session.uploadId)}`, {
      method: 'POST',
    });
    if (!completeRes.ok) return null;
    const completed = (await completeRes.json()) as { file: StoredUploadRecord };
    await persistentStorage.saveVaultAsset({ ...completed.file, syncedToServer: true, blobAvailable: true }, blob);
    return { ...completed.file, syncedToServer: true, blobAvailable: true };
  } catch {
    return null;
  }
}


export async function fetchAdminStoredUploads(): Promise<AdminUploadVaultResponse> {
  const res = await adminFetch('/api/admin/uploads', { cache: 'no-store' });
  const serverData = await parseJsonOrThrow<AdminUploadVaultResponse>(res, 'Failed to fetch stored uploads');

  const sortedFiles: StoredUploadRecord[] = (serverData.files || [])
    .filter((s) => Boolean(s && s.id))
    .map((s) => {
      const record: StoredUploadRecord = {
        ...s,
        blobAvailable: Boolean(s.blobAvailable || s.cloudUrl || s.cloudPath),
        syncedToServer: Boolean(s.blobAvailable || s.cloudUrl || s.cloudPath),
      };
      void persistentStorage.saveVaultAsset(record, null).catch(() => undefined);
      return record;
    })
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  return {
    files: sortedFiles,
    stats: computeMergedVaultStats(sortedFiles, serverData.stats),
  };
}

export async function fetchAdminUploadAccessToken(id: string): Promise<{
  token: string;
  expiresInSeconds: number;
  streamUrl: string;
  downloadUrl: string;
}> {
  const res = await adminFetch(`/api/admin/uploads/${encodeURIComponent(id)}/access-token`);
  return parseJsonOrThrow(res, 'Failed to authorize protected media preview');
}

export async function downloadAdminVaultFile(
  item: Pick<StoredUploadRecord, 'id' | 'url' | 'originalName' | 'visibility' | 'blobHash' | 'sha256' | 'cloudUrl'>
): Promise<void> {
  // 1. Fast, guaranteed offline-capable download directly from IndexedDB if cached locally
  let blob = await persistentStorage.getVaultBlob(item.id, item.blobHash || item.sha256);

  // 2. Otherwise fetch from server or cloudUrl
  if (!blob) {
    try {
      let targetUrl = `${item.url}?download=1`;
      if (item.visibility !== 'public') {
        const access = await fetchAdminUploadAccessToken(item.id);
        targetUrl = access.downloadUrl;
      }
      const res = item.visibility === 'public' ? await fetch(targetUrl) : await adminFetch(targetUrl);
      if (res.ok) {
        blob = await res.blob();
        void persistentStorage.saveVaultBlobForUrl(item.id, blob, item.sha256);
      }
    } catch {
      blob = null;
    }
  }

  if (!blob && item.cloudUrl) {
    const cloudRes = await fetch(item.cloudUrl);
    if (cloudRes.ok) {
      blob = await cloudRes.blob();
      void persistentStorage.saveVaultBlobForUrl(item.id, blob, item.sha256);
    }
  }

  if (!blob) {
    throw new Error(`Unable to download "${item.originalName}". File blob was not available.`);
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = item.originalName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
  }
}

export async function updateAdminStoredUpload(
  id: string,
  patch: {
    originalName?: string;
    visibility?: 'public' | 'private';
    folder?: string;
    category?: string;
    tags?: string[];
    notes?: string;
    pinned?: boolean;
    cloudUrl?: string;
    cloudPath?: string;
  }
): Promise<AdminUploadVaultResponse & { file: StoredUploadRecord }> {
  const res = await adminFetch(`/api/admin/uploads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });

  const serverResponse = await parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
    res,
    'Failed to update asset metadata'
  );
  const updatedFile: StoredUploadRecord = {
    ...serverResponse.file,
    syncedToServer: true,
    blobAvailable: true,
  };
  await persistentStorage.saveVaultAsset(updatedFile, null).catch(() => undefined);
  return { ...serverResponse, file: updatedFile };
}

export async function uploadLargeFileToVault(
  file: File,
  options: {
    visibility?: 'public' | 'private';
    folder?: string;
    category?: string;
    tags?: string[];
    notes?: string;
    signal?: AbortSignal;
    onProgress?: (progress: {
      uploadedBytes: number;
      totalBytes: number;
      percent: number;
      stage?: string;
      uploadMethod?: string;
    }) => void;
  } = {}
): Promise<AdminUploadVaultResponse & { file: StoredUploadRecord }> {
  const resolvedMime = inferClientVaultMime(file);
  if (!resolvedMime) {
    throw new Error(
      'Unsupported or restricted file format. Allowed: Images, MP4/WebM/MOV Videos, MP3/WAV/OGG Audio, PDF, Word/Excel/PowerPoint, CSV/TXT, and ZIP.'
    );
  }

  const canonicalId = generateCanonicalUploadId();
  const sha256 = await computeBlobSha256(file);
  const visibility = options.visibility || 'public';
  const category = options.category || 'admin-vault';
  const folder = inferFolderFromCategory(category, options.folder);
  const supaCfg = getClientSupabaseConfig();

  try {
    let serverResult: AdminUploadVaultResponse & { file: StoredUploadRecord };

    if (supaCfg.isConfigured) {
      const supaRes = await uploadFileDirectToSupabaseStorage(file, {
        fileName: file.name || `upload-${Date.now()}`,
        visibility,
        folder,
        scopePrefix: 'admin',
        authBearer: getInMemoryAuthToken(),
        signal: options.signal,
        onProgress: (p) => {
          options.onProgress?.({
            uploadedBytes: p.loaded,
            totalBytes: p.total,
            percent: p.percentage,
            stage: p.stage,
            uploadMethod: p.uploadMethod,
          });
        },
      });

      const regRes = await adminFetch('/api/admin/uploads/register-cloud', {
        method: 'POST',
        signal: options.signal,
        body: JSON.stringify({
          id: canonicalId,
          fileName: file.name || `upload-${Date.now()}`,
          mimeType: resolvedMime,
          sizeBytes: file.size,
          sha256: supaRes.sha256 || sha256,
          visibility,
          category,
          folder,
          tags: options.tags || [],
          notes: options.notes || '',
          cloudUrl: supaRes.publicUrl,
          cloudPath: supaRes.path,
          storageBucket: supaRes.bucket,
        }),
      });
      serverResult = await parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
        regRes,
        'File uploaded to Supabase Storage, but saving metadata to PostgreSQL failed'
      );
    } else if (file.size <= 2.5 * 1024 * 1024) {
      options.onProgress?.({
        uploadedBytes: 0,
        totalBytes: file.size,
        percent: 5,
        stage: 'preparing',
        uploadMethod: 'direct-xhr',
      });
      const dataBase64 = await blobToDataUrl(file);
      options.onProgress?.({
        uploadedBytes: Math.round(file.size * 0.4),
        totalBytes: file.size,
        percent: 40,
        stage: 'uploading',
        uploadMethod: 'direct-xhr',
      });

      const res = await adminFetch('/api/admin/uploads/single', {
        method: 'POST',
        signal: options.signal,
        body: JSON.stringify({
          id: canonicalId,
          fileName: file.name || `upload-${Date.now()}`,
          mimeType: resolvedMime,
          dataBase64,
          visibility,
          category,
          folder,
          tags: options.tags || [],
          notes: options.notes || '',
        }),
      });
      serverResult = await parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
        res,
        'Failed to store uploaded file'
      );
    } else {
      const initRes = await adminFetch('/api/admin/uploads/init', {
        method: 'POST',
        signal: options.signal,
        body: JSON.stringify({
          id: canonicalId,
          fileName: file.name || `upload-${Date.now()}`,
          mimeType: resolvedMime,
          totalBytes: file.size,
          visibility,
          category,
          folder,
          tags: options.tags || [],
          notes: options.notes || '',
        }),
      });

      const session = await parseJsonOrThrow<{
        uploadId: string;
        chunkSizeBytes: number;
        freeDiskBytes: number;
      }>(initRes, 'Unable to initialize large file upload');

      const chunkSize = Math.max(512 * 1024, Math.min(session.chunkSizeBytes || 2 * 1024 * 1024, 2 * 1024 * 1024));
      let offset = 0;

      try {
        while (offset < file.size) {
          if (options.signal?.aborted) {
            throw new Error('Upload cancelled by user.');
          }
          const nextEnd = Math.min(offset + chunkSize, file.size);
          const slice = file.slice(offset, nextEnd);
          const chunkRes = await adminFetch(
            `/api/admin/uploads/chunk/${encodeURIComponent(session.uploadId)}?offset=${offset}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: slice,
              signal: options.signal,
            }
          );
          await parseJsonOrThrow<{ receivedBytes: number; totalBytes: number }>(
            chunkRes,
            'Failed to transmit file chunk'
          );

          offset = nextEnd;
          options.onProgress?.({
            uploadedBytes: offset,
            totalBytes: file.size,
            percent: Math.min(95, Math.round((offset / Math.max(1, file.size)) * 95)),
            stage: 'uploading',
            uploadMethod: 'tus-resumable',
          });
        }

        const completeRes = await adminFetch(
          `/api/admin/uploads/complete/${encodeURIComponent(session.uploadId)}`,
          {
            method: 'POST',
            signal: options.signal,
          }
        );
        serverResult = await parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
          completeRes,
          'Failed to verify and store uploaded file'
        );
      } catch (chunkErr) {
        void adminFetch(`/api/admin/uploads/session/${encodeURIComponent(session.uploadId)}`, {
          method: 'DELETE',
        }).catch(() => undefined);
        throw chunkErr;
      }
    }

    const finalFile: StoredUploadRecord = {
      ...serverResult.file,
      syncedToServer: true,
      blobAvailable: true,
    };

    await persistentStorage.saveVaultAsset(finalFile, file).catch(() => undefined);
    options.onProgress?.({
      uploadedBytes: file.size,
      totalBytes: file.size,
      percent: 100,
      stage: 'registering',
    });

    const merged = await fetchAdminStoredUploads();
    return {
      file: finalFile,
      files: merged.files,
      stats: merged.stats,
    };
  } catch (err) {
    await persistentStorage.markVaultDeleted(canonicalId).catch(() => undefined);
    throw err;
  }
}

export async function deleteAdminStoredUpload(id: string): Promise<AdminUploadVaultResponse> {
  const res = await adminFetch(`/api/admin/uploads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

  if (res.status === 409) {
    await parseJsonOrThrow(res, 'Asset is pinned and cannot be deleted');
  }
  if (!res.ok) {
    await parseJsonOrThrow(res, 'Failed to delete stored file');
  }

  await persistentStorage.markVaultDeleted(id).catch(() => undefined);
  return fetchAdminStoredUploads();
}

// ==================== ADMIN BACKUP & RESTORE ENDPOINTS ====================

export interface BackupSnapshotMetadata {
  id: string;
  createdAt: string;
  dateKey: string;
  trigger: 'manual' | 'scheduled' | 'pre-restore';
  createdBy: string;
  sizeBytes: number;
  sha256: string;
  recordCounts: {
    projects: number;
    legislative: number;
    programs: number;
    news: number;
    gallery: number;
    contacts: number;
    applications: number;
    petitions: number;
  };
}

export interface BackupIntegrityItemResult {
  id: string;
  createdAt: string;
  trigger: 'manual' | 'scheduled' | 'pre-restore';
  sizeBytes: number;
  expectedSha256: string;
  computedSha256: string | null;
  ok: boolean;
  error?: string;
}

export interface BackupIntegrityReport {
  id: string;
  checkedAt: string;
  triggeredBy: string;
  totalChecked: number;
  passedCount: number;
  failedCount: number;
  status: 'HEALTHY' | 'DEGRADED' | 'EMPTY';
  results: BackupIntegrityItemResult[];
}

export interface BackupDashboardResponse {
  backups: BackupSnapshotMetadata[];
  uploadStats: { count: number; totalBytes: number };
  schedule: string;
  integrityReport?: BackupIntegrityReport | null;
}

export async function fetchAdminBackups(): Promise<BackupDashboardResponse> {
  const res = await adminFetch('/api/admin/backups');
  return parseJsonOrThrow<BackupDashboardResponse>(res, 'Failed to fetch backups');
}

export async function createAdminBackup(): Promise<BackupSnapshotMetadata> {
  const res = await adminFetch('/api/admin/backups', {
    method: 'POST'
  });
  return parseJsonOrThrow<BackupSnapshotMetadata>(res, 'Failed to create backup snapshot');
}

export async function restoreAdminBackup(
  id: string
): Promise<{ success: boolean; restoredFrom: string; backups: BackupSnapshotMetadata[] }> {
  const res = await adminFetch(`/api/admin/backups/${encodeURIComponent(id)}/restore`, {
    method: 'POST'
  });
  return parseJsonOrThrow<{ success: boolean; restoredFrom: string; backups: BackupSnapshotMetadata[] }>(
    res,
    'Failed to restore backup snapshot'
  );
}

export async function deleteAdminBackup(id: string): Promise<{ success: boolean; backups: BackupSnapshotMetadata[] }> {
  const res = await adminFetch(`/api/admin/backups/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  return parseJsonOrThrow<{ success: boolean; backups: BackupSnapshotMetadata[] }>(
    res,
    'Failed to delete backup snapshot'
  );
}

export async function downloadAdminBackupFile(id: string, fallbackFilename?: string): Promise<void> {
  const res = await adminFetch(`/api/admin/backups/${encodeURIComponent(id)}/download`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string })?.error || 'Failed to download backup archive.');
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fallbackFilename || `${id}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
  }
}

export interface SystemHealthStatus {
  status: 'ok' | 'degraded';
  database: {
    engine: string;
    configured: boolean;
    reachable: boolean;
    hydrated: boolean;
    error: string | null;
  };
  storage: {
    engine: string;
    supabaseConfigured: boolean;
    publicBucket: string;
    privateBucket: string;
    durable: boolean;
    warning: string | null;
  };
  auth: {
    supabaseConfigured: boolean;
  };
  backups?: {
    count: number;
    latestBackupAt: string | null;
    schedule: string;
  };
  uptimeSeconds: number;
}

export async function fetchSystemHealthStatus(): Promise<SystemHealthStatus> {
  const res = await fetch('/api/health', { cache: 'no-store', credentials: 'same-origin' });
  const data = await res.json().catch(() => null);
  if (!data) {
    throw new Error(`Health endpoint unreachable (HTTP ${res.status})`);
  }
  return data as SystemHealthStatus;
}

// ==================== TOWN HALL & MEDIA ENGAGEMENT ENDPOINTS ====================

export async function fetchTownHallTopics(): Promise<TownHallTopic[]> {
  const res = await fetch('/api/townhall', { cache: 'no-store' });
  return parseJsonOrThrow<TownHallTopic[]>(res, 'Failed to load Town Hall proposals');
}

export async function createTownHallTopic(payload: {
  title: string;
  category: string;
  description: string;
  author: string;
}): Promise<TownHallTopic> {
  const res = await fetch('/api/townhall', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseJsonOrThrow<TownHallTopic>(res, 'Failed to publish Town Hall proposal');
}

export async function voteTownHallTopic(topicId: string): Promise<TownHallTopic> {
  const res = await fetch(`/api/townhall/${encodeURIComponent(topicId)}/vote`, {
    method: 'POST'
  });
  return parseJsonOrThrow<TownHallTopic>(res, 'Failed to submit vote');
}

export async function addTownHallComment(
  topicId: string,
  payload: { author: string; text: string }
): Promise<TownHallTopic> {
  const res = await fetch(`/api/townhall/${encodeURIComponent(topicId)}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseJsonOrThrow<TownHallTopic>(res, 'Failed to post Town Hall comment');
}

export async function updateTownHallStatus(
  topicId: string,
  status: TownHallTopic['status']
): Promise<TownHallTopic> {
  const res = await adminFetch(`/api/townhall/${encodeURIComponent(topicId)}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status })
  });
  return parseJsonOrThrow<TownHallTopic>(res, 'Failed to update Town Hall status');
}

export async function deleteTownHallTopic(topicId: string): Promise<void> {
  const res = await adminFetch(`/api/townhall/${encodeURIComponent(topicId)}`, {
    method: 'DELETE'
  });
  await parseJsonOrThrow<{ success: boolean }>(res, 'Failed to delete Town Hall proposal');
}

export async function fetchAllMediaEngagement(): Promise<Record<string, MediaEngagementItem>> {
  const res = await fetch('/api/media/engagement', { cache: 'no-store' });
  return parseJsonOrThrow<Record<string, MediaEngagementItem>>(res, 'Failed to load media metrics');
}

export async function fetchMediaEngagement(mediaId: string): Promise<MediaEngagementItem> {
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/engagement`, { cache: 'no-store' });
  return parseJsonOrThrow<MediaEngagementItem>(res, 'Failed to load media metrics');
}

export async function recordMediaView(mediaId: string): Promise<MediaEngagementItem> {
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/view`, {
    method: 'POST'
  });
  return parseJsonOrThrow<MediaEngagementItem>(res, 'Failed to record view');
}

export async function toggleMediaLike(
  mediaId: string,
  action: 'like' | 'unlike'
): Promise<MediaEngagementItem> {
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/like`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action })
  });
  return parseJsonOrThrow<MediaEngagementItem>(res, 'Failed to update like');
}

export async function addMediaComment(
  mediaId: string,
  payload: { author?: string; ward?: string; text: string }
): Promise<MediaEngagementItem> {
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseJsonOrThrow<MediaEngagementItem>(res, 'Failed to post video comment');
}

// ==================== APPLICATION DRAFTS ENDPOINTS ====================

export interface ApplicationDraftPayload {
  draftKey: string;
  programId: string;
  step: number;
  data: Record<string, unknown>;
  savedAt: string;
}

export async function saveApplicationDraft(payload: {
  draftKey?: string;
  programId: string;
  step: number;
  data: Record<string, unknown>;
}): Promise<ApplicationDraftPayload> {
  const res = await fetch('/api/applications/drafts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseJsonOrThrow<ApplicationDraftPayload>(res, 'Failed to save draft to backend');
}

export async function loadApplicationDraft(draftKey: string): Promise<ApplicationDraftPayload> {
  const res = await fetch(`/api/applications/drafts/${encodeURIComponent(draftKey.trim())}`);
  return parseJsonOrThrow<ApplicationDraftPayload>(res, 'Failed to load application draft');
}

// ==================== TOTP 2FA, BACKUP INTEGRITY & NOTIFICATIONS ====================

export interface TotpEncryptionDiagnostics {
  configured: boolean;
  source: string | null;
  format: string | null;
  fingerprint?: string | null;
  hasDedicatedKey: boolean;
  hasPreviousKey: boolean;
  hasSessionSecret: boolean;
  error: string | null;
}

export interface TotpStatusResponse {
  enabled: boolean;
  pendingSetup: boolean;
  enforcementDisabled?: boolean;
  enabledAt: string | null;
  resetAt?: string | null;
  role: string;
  email: string;
  diagnostics?: {
    encryption: TotpEncryptionDiagnostics;
    ciphertextVersion: 'v2' | 'v1' | 'unknown' | null;
    secretReadable: boolean | null;
    needsReencrypt: boolean;
    decryptionError: string | null;
    recoveryRecommended: boolean;
    activeKeySource?: string | null;
    activeKeyFingerprint?: string | null;
    pendingCiphertextVersion?: 'v2' | 'v1' | 'unknown' | null;
    pendingReadable?: boolean | null;
    pendingKeySource?: string | null;
    pendingKeyFingerprint?: string | null;
    pendingKeyMatchesPrimary?: boolean | null;
    pendingCreatedAt?: string | null;
    pendingError?: string | null;
  };
}

export interface TotpSetupResponse {
  manualKey: string;
  otpauthUri: string;
  qrCodeDataUrl?: string;
  issuer: string;
  periodSeconds: number;
  keySource?: string;
  keyFingerprint?: string;
  replacedPendingSetup?: boolean;
}

export async function fetchTotpStatus(): Promise<TotpStatusResponse> {
  const res = await adminFetch('/api/admin/security/totp');
  return parseJsonOrThrow<TotpStatusResponse>(res, 'Failed to fetch two-factor authentication status');
}

export async function startTotpSetup(): Promise<TotpSetupResponse> {
  const res = await adminFetch('/api/admin/security/totp/setup', { method: 'POST' });
  return parseJsonOrThrow<TotpSetupResponse>(res, 'Failed to start two-factor authentication setup');
}

export async function cancelPendingTotpSetup(): Promise<{ ok: boolean; cleared: boolean; preservedActiveTotp: boolean }> {
  const res = await adminFetch('/api/admin/security/totp/cancel-pending', { method: 'POST' });
  return parseJsonOrThrow<{ ok: boolean; cleared: boolean; preservedActiveTotp: boolean }>(
    res,
    'Failed to cancel pending authenticator setup'
  );
}

export async function confirmTotpSetup(
  code: string
): Promise<{ enabled: boolean; enabledAt?: string; keySource?: string; keyFingerprint?: string; recoveryCodes?: string[] }> {
  const res = await adminFetch('/api/admin/security/totp/confirm', {
    method: 'POST',
    body: JSON.stringify({ code })
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const err = new Error(data.error || 'Failed to confirm authenticator code') as Error & {
      code?: string;
      pendingCleared?: boolean;
    };
    err.code = data.code;
    err.pendingCleared = Boolean(data.pendingCleared);
    throw err;
  }
  return data as { enabled: boolean; enabledAt?: string; keySource?: string; keyFingerprint?: string; recoveryCodes?: string[] };
}

export async function disableTotp(code: string): Promise<{ enabled: boolean }> {
  const res = await adminFetch('/api/admin/security/totp/disable', {
    method: 'POST',
    body: JSON.stringify({ code })
  });
  return parseJsonOrThrow<{ enabled: boolean }>(res, 'Failed to disable two-factor authentication');
}

export async function recoveryResetTotp(params: {
  currentPassword?: string;
  recoveryCode?: string;
}): Promise<{ ok: boolean; enabled: boolean; resetAt?: string; message?: string }> {
  const res = await adminFetch('/api/admin/security/totp/recovery-reset', {
    method: 'POST',
    body: JSON.stringify(params)
  });
  return parseJsonOrThrow<{ ok: boolean; enabled: boolean; resetAt?: string; message?: string }>(
    res,
    'Failed to reset authenticator enrollment'
  );
}

export async function fetchBackupIntegrityReport(): Promise<{ report: BackupIntegrityReport | null; intervalHours: number }> {
  const res = await adminFetch('/api/admin/backups/integrity');
  return parseJsonOrThrow<{ report: BackupIntegrityReport | null; intervalHours: number }>(
    res,
    'Failed to fetch backup integrity report'
  );
}

export async function runBackupIntegrityCheck(): Promise<BackupIntegrityReport> {
  const res = await adminFetch('/api/admin/backups/integrity/run', { method: 'POST' });
  return parseJsonOrThrow<BackupIntegrityReport>(res, 'Failed to run backup integrity check');
}

export interface EmailNotificationToggles {
  emailEnabled: boolean;
  notifyOnAgentEvents: boolean;
  notifyOnElectionReports: boolean;
  notifyOnContactForms: boolean;
  notifyOnApplicationsAndPetitions: boolean;
  notifyOnTownHall: boolean;
  notifyOnSecurityAlerts: boolean;
}

export interface EmailDeliveryLogEntry {
  id: string;
  event: string;
  channel: 'EMAIL';
  recipient: string;
  subject: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED_UNCONFIGURED' | 'DEDUPLICATED';
  httpStatus?: number | null;
  provider?: 'smtp' | 'resend' | 'test-transport' | 'none';
  summary: string;
  error?: string;
  createdAt: string;
}

export type ExactEnvKeyStatus = 'present' | 'empty' | 'missing';

export interface SafeEmailDiagnostics {
  runtimeEnvironment: {
    isVercel: boolean;
    vercelEnv: string;
    nodeEnv: string;
    serverTimestamp: string;
    vercelRegion?: string;
    gitCommitShort?: string;
    gitRepoSlug?: string;
    deploymentHost?: string;
  };
  detectedProvider: 'smtp' | 'resend' | 'test-transport' | 'none';
  smtp: {
    hostConfigured: boolean;
    hostRawSample: string;
    hostResolved: string;
    hostValid: boolean;
    port: number;
    secure: boolean;
    requireTls: boolean;
    tlsNegotiation: string;
    userConfigured: boolean;
    userDomain: string;
    passConfigured: boolean;
    passLength: number;
    isAppPasswordFormat: boolean;
    fromConfigured: boolean;
    fromFormatted: string;
    matchedKeys?: {
      host: string;
      port: string;
      user: string;
      pass: string;
      from: string;
    };
  };
  resend: {
    apiKeyConfigured: boolean;
    apiKeyPrefix: string;
  };
  exactKeyPresence?: Record<string, ExactEnvKeyStatus>;
  detectedMailEnvKeys?: Array<{ key: string; status: 'non-empty' | 'empty' }>;
  missingRequiredVars: string[];
}

export interface EmailNotificationConfigResponse {
  emailConfigured: boolean;
  emailProvider: 'smtp' | 'resend' | 'test-transport' | 'none';
  emailFromConfigured: boolean;
  missingEnvVars: string[];
  recipientEmails: string[];
  envRecipientEmails: string[];
  toggles: EmailNotificationToggles;
  updatedAt: string;
  updatedBy: string | null;
  recentDeliveries: EmailDeliveryLogEntry[];
  diagnostics?: SafeEmailDiagnostics;
}

export async function fetchNotificationConfig(): Promise<EmailNotificationConfigResponse> {
  const res = await adminFetch('/api/admin/notifications/config', { cache: 'no-store' });
  return parseJsonOrThrow<EmailNotificationConfigResponse>(res, 'Failed to fetch email notification settings');
}

export async function saveNotificationConfig(payload: {
  recipientEmails?: string[] | string;
  toggles?: Partial<EmailNotificationToggles>;
}): Promise<EmailNotificationConfigResponse> {
  const res = await adminFetch('/api/admin/notifications/config', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
  return parseJsonOrThrow<EmailNotificationConfigResponse>(res, 'Failed to save email notification settings');
}

export async function sendTestNotification(email?: string): Promise<{
  results: EmailDeliveryLogEntry[];
  config: EmailNotificationConfigResponse;
}> {
  const res = await adminFetch('/api/admin/notifications/test', {
    method: 'POST',
    body: JSON.stringify(email ? { email } : {})
  });
  return parseJsonOrThrow<{
    results: EmailDeliveryLogEntry[];
    config: EmailNotificationConfigResponse;
  }>(res, 'Failed to send test email notification');
}

export interface VerifySmtpResult {
  ok: boolean;
  provider: 'smtp' | 'resend' | 'test-transport' | 'none';
  host: string;
  port: number;
  secure: boolean;
  tlsMode: string;
  message: string;
  code?: string;
  diagnostics: SafeEmailDiagnostics;
}

export async function verifySmtpConnectionApi(): Promise<VerifySmtpResult> {
  const res = await adminFetch('/api/admin/notifications/verify-smtp', {
    method: 'POST',
    body: JSON.stringify({})
  });
  return parseJsonOrThrow<VerifySmtpResult>(res, 'Failed to verify SMTP connection');
}

// ==================== GLOBAL RECYCLE BIN & RESTORE API ====================

export type RecycleBinModuleKey =
  | 'election_agents'
  | 'agent_assignments'
  | 'agent_id_cards'
  | 'agent_card_verifications'
  | 'election_reports'
  | 'candidate_vote_scores'
  | 'ec8a_documents'
  | 'election_incidents'
  | 'verification_records'
  | 'election_master'
  | 'notifications'
  | 'projects'
  | 'legislative'
  | 'programs'
  | 'applications'
  | 'petitions'
  | 'news'
  | 'gallery'
  | 'contacts'
  | 'town_hall'
  | 'media_vault'
  | 'admin_users'
  | 'blocked_ips'
  | 'portal_backups'
  | 'database_records';

export type RecycleBinBackupStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'PARTIAL';
export type RecycleBinRestoreStatus =
  | 'DELETED'
  | 'RESTORING'
  | 'RESTORED'
  | 'PARTIALLY_RESTORED'
  | 'FAILED'
  | 'PERMANENTLY_DELETED';

export interface RecycleBinStorageBackupRef {
  index: number;
  uploadId?: string;
  originalBucket: string;
  originalPath: string;
  archiveBucket: string;
  archivePath: string;
  originalName?: string;
  mimeType?: string;
  sizeBytes: number;
  sha256: string;
  bytesArchived: boolean;
  archiveVerified: boolean;
  note?: string;
}

export interface RecycleBinEntryItem {
  id: string;
  sourceTable: string;
  sourceRecordId: string;
  moduleKey: RecycleBinModuleKey;
  recordTitle: string;
  recordSummary: string;
  backupStatus: RecycleBinBackupStatus;
  restoreStatus: RecycleBinRestoreStatus;
  deletedByEmail: string;
  deletedByRole: string;
  deletionReason: string;
  deletedAt: string;
  primaryRowSnapshot: Record<string, unknown>;
  relatedRecordsSnapshot: Array<{ table: string; onConflict?: string; rows: Record<string, unknown>[] }>;
  storageBackups: RecycleBinStorageBackupRef[];
  dependenciesSummary: Record<string, unknown>;
  containsSensitivePii: boolean;
  backupChecksum: string;
  backupVerifiedAt: string | null;
  restoredAt: string | null;
  restoredByEmail: string | null;
  restoredDetails: Record<string, unknown> | null;
  permanentlyDeletedAt: string | null;
  permanentlyDeletedByEmail: string | null;
  permanentDeleteReason: string | null;
  legacyBackupTable: string | null;
  legacyBackupId: string | null;
  isVirtualLegacy?: boolean;
  isVirtualGlobalTrigger?: boolean;
  globalTriggerBackupId?: string | null;
  restoreError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecycleBinOverviewStats {
  totalDeleted: number;
  totalBackedUp: number;
  availableForRestore: number;
  restored: number;
  permanentlyDeleted: number;
  notEligible: number;
  backupFailures: number;
  legacyCleanupRecords: number;
  byModule: Record<string, number>;
}

export interface RecycleBinDependencyIssue {
  code: 'MISSING_DEPENDENCY' | 'DUPLICATE_ID' | 'DUPLICATE_UNIQUE' | 'ARCHIVE_UNAVAILABLE' | 'NOT_ELIGIBLE';
  table: string;
  id: string;
  message: string;
}

export interface RecycleBinPreflightResult {
  entryId: string;
  canRestore: boolean;
  hasOptionalWarnings: boolean;
  blockingIssues: RecycleBinDependencyIssue[];
  warnings: RecycleBinDependencyIssue[];
  willRestoreCounts: Record<string, number>;
}

export interface RecycleBinEntriesResponse {
  items: RecycleBinEntryItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stats: RecycleBinOverviewStats;
  allowedModules: RecycleBinModuleKey[];
  moduleLabels: Record<RecycleBinModuleKey, string>;
}

export interface RecycleBinHealthResponse {
  checkedAt: string;
  supabaseConfigured: boolean;
  supabaseAdminReady: boolean;
  tablesDeployed: boolean;
  entriesTableReachable: boolean;
  auditTableReachable: boolean;
  legacyBackupTableReachable: boolean;
  legacyBackupRowCount: number;
  globalTriggerTableReachable?: boolean;
  globalTriggerRowCount?: number;
  archiveBucket: string;
  archivePrefix: string;
  localArchiveDir: string;
  stats: RecycleBinOverviewStats;
  recentFailures: Array<{
    id: string;
    action: string;
    moduleKey: RecycleBinModuleKey | null;
    sourceTable: string;
    sourceRecordId: string;
    details: string;
    createdAt: string;
  }>;
  warnings: string[];
}

export interface RecycleBinAuditLogItem {
  id: string;
  entryId: string | null;
  action: string;
  actorEmail: string;
  actorRole: string;
  moduleKey: RecycleBinModuleKey | null;
  sourceTable: string;
  sourceRecordId: string;
  status: 'SUCCESS' | 'WARNING' | 'FAILED' | 'BLOCKED';
  details: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export async function fetchRecycleBinEntries(params: {
  search?: string;
  module?: string;
  status?: string;
  backupStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  legacyOnly?: boolean;
  sortBy?: 'deletedAt' | 'recordTitle' | 'moduleKey' | 'restoreStatus';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
} = {}): Promise<RecycleBinEntriesResponse> {
  const qs = new URLSearchParams();
  if (params.search) qs.set('search', params.search);
  if (params.module && params.module !== 'ALL') qs.set('module', params.module);
  if (params.status && params.status !== 'ALL') qs.set('status', params.status);
  if (params.backupStatus && params.backupStatus !== 'ALL') qs.set('backupStatus', params.backupStatus);
  if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
  if (params.dateTo) qs.set('dateTo', params.dateTo);
  if (params.legacyOnly) qs.set('legacyOnly', '1');
  if (params.sortBy) qs.set('sortBy', params.sortBy);
  if (params.sortDir) qs.set('sortDir', params.sortDir);
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  const query = qs.toString();
  const res = await adminFetch(`/api/admin/recycle-bin/entries${query ? `?${query}` : ''}`, {
    cache: 'no-store',
  });
  return parseJsonOrThrow<RecycleBinEntriesResponse>(res, 'Failed to load Global Recycle Bin records');
}

export async function inspectRecycleBinEntry(entryId: string): Promise<{
  entry: RecycleBinEntryItem;
  preflight: RecycleBinPreflightResult;
}> {
  const res = await adminFetch(`/api/admin/recycle-bin/entries/${encodeURIComponent(entryId)}`, {
    cache: 'no-store',
  });
  return parseJsonOrThrow(res, 'Failed to inspect Recycle Bin backup record');
}

export async function restoreRecycleBinEntryApi(entryId: string): Promise<{
  success: boolean;
  entry: RecycleBinEntryItem;
  restoredCounts: Record<string, number>;
  restoredStorageFiles: number;
  warnings: string[];
}> {
  const res = await adminFetch(`/api/admin/recycle-bin/entries/${encodeURIComponent(entryId)}/restore`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res, 'Failed to restore record from Recycle Bin');
}

export async function permanentlyDeleteRecycleBinEntryApi(
  entryId: string,
  payload: {
    confirmPermanentDelete: boolean;
    confirmBackupNoLongerNeeded: boolean;
    confirmationPhrase: string;
    reason: string;
  }
): Promise<{
  success: boolean;
  entry: RecycleBinEntryItem;
  deletedArchiveObjects: number;
}> {
  const res = await adminFetch(
    `/api/admin/recycle-bin/entries/${encodeURIComponent(entryId)}/permanent-delete`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return parseJsonOrThrow(res, 'Failed to permanently delete Recycle Bin backup');
}

export async function fetchRecycleBinHealth(): Promise<RecycleBinHealthResponse> {
  const res = await adminFetch('/api/admin/recycle-bin/health', { cache: 'no-store' });
  return parseJsonOrThrow<RecycleBinHealthResponse>(res, 'Failed to load Recycle Bin backup health');
}

export async function ensureGlobalDeleteTriggersApi(): Promise<{
  ok: boolean;
  tableCount?: number;
  tables?: string[];
  error?: string;
}> {
  const res = await adminFetch('/api/admin/recycle-bin/ensure-triggers', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res, 'Failed to verify global database deletion triggers');
}

export async function fetchRecycleBinAuditLogs(params: {
  search?: string;
  status?: string;
  limit?: number;
} = {}): Promise<{ logs: RecycleBinAuditLogItem[]; total: number }> {
  const qs = new URLSearchParams();
  if (params.search) qs.set('search', params.search);
  if (params.status && params.status !== 'ALL') qs.set('status', params.status);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const res = await adminFetch(`/api/admin/recycle-bin/audit${query ? `?${query}` : ''}`, {
    cache: 'no-store',
  });
  return parseJsonOrThrow<{ logs: RecycleBinAuditLogItem[]; total: number }>(
    res,
    'Failed to load Recycle Bin audit trail'
  );
}

