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
import { adminFetch } from './adminAuth';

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

async function fetchPublicJson<T>(url: string): Promise<T | undefined> {
  try {
    const res = await fetch(url);
    if (!res.ok) return undefined;
    return (await res.json()) as T;
  } catch {
    return undefined;
  }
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

export async function uploadValidatedMedia(payload: {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  dataBase64: string;
  visibility?: 'public' | 'private';
  category?: string;
  useAdminAuth?: boolean;
}): Promise<UploadedMediaResponse> {
  const body = JSON.stringify({
    fileName: payload.fileName,
    mimeType: payload.mimeType,
    dataBase64: payload.dataBase64,
    visibility: payload.visibility || 'private',
    category: payload.category || 'general'
  });

  const res = payload.useAdminAuth
    ? await adminFetch('/api/uploads', { method: 'POST', body })
    : await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body
      });

  return parseJsonOrThrow<UploadedMediaResponse>(res, 'File upload validation failed');
}

export async function prepareAndUploadImageFile(
  file: File,
  options: {
    visibility?: 'public' | 'private';
    category?: string;
    useAdminAuth?: boolean;
    maxDim?: number;
    fixedWidth?: number;
    fixedHeight?: number;
  } = {}
): Promise<UploadedMediaResponse & { previewDataUrl: string }> {
  const detectedMime = inferUploadMimeType(file);
  if (!detectedMime || detectedMime === 'application/pdf') {
    throw new Error('Please select a valid image file (JPG, PNG, or WEBP).');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Selected image file is too large (over 20 MB). Please pick a smaller image.');
  }

  const optimized = await optimizeImageFileToDataUrl(file, {
    maxDim: options.maxDim ?? 1600,
    fixedWidth: options.fixedWidth,
    fixedHeight: options.fixedHeight
  });

  const uploaded = await uploadValidatedMedia({
    fileName: optimized.fileName,
    mimeType: optimized.mimeType,
    dataBase64: optimized.dataUrl,
    visibility: options.visibility || 'private',
    category: options.category || 'general',
    useAdminAuth: options.useAdminAuth
  });

  return {
    ...uploaded,
    previewDataUrl: optimized.dataUrl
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
  storageMode?: 'persistent-disk' | 's3-object-storage' | 'vercel-blob' | 'ephemeral-tmp';
  isDurable?: boolean;
  deploymentTarget?: 'node-vps' | 'vercel-serverless';
  persistenceWarning?: string | null;
  byKind?: Record<VaultAssetKind, { count: number; bytes: number }>;
}

export interface AdminUploadVaultResponse {
  files: StoredUploadRecord[];
  stats: StorageVolumeTelemetry;
}

export async function fetchAdminStoredUploads(): Promise<AdminUploadVaultResponse> {
  const res = await adminFetch('/api/admin/uploads');
  return parseJsonOrThrow<AdminUploadVaultResponse>(res, 'Failed to fetch stored uploads');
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
  item: Pick<StoredUploadRecord, 'id' | 'url' | 'originalName' | 'visibility'>
): Promise<void> {
  let targetUrl = `${item.url}?download=1`;
  if (item.visibility !== 'public') {
    const access = await fetchAdminUploadAccessToken(item.id);
    targetUrl = access.downloadUrl;
  }
  const res = item.visibility === 'public' ? await fetch(targetUrl) : await adminFetch(targetUrl);
  if (!res.ok) {
    throw new Error(`Unable to download "${item.originalName}" (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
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
  }
): Promise<AdminUploadVaultResponse & { file: StoredUploadRecord }> {
  const res = await adminFetch(`/api/admin/uploads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch)
  });
  return parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
    res,
    'Failed to update asset metadata'
  );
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
    onProgress?: (progress: { uploadedBytes: number; totalBytes: number; percent: number }) => void;
  } = {}
): Promise<AdminUploadVaultResponse & { file: StoredUploadRecord }> {
  // Files <= 2.5 MB encode under Vercel's 4.5 MB JSON body cap; larger files stream in 2 MB binary chunks
  if (file.size <= 2.5 * 1024 * 1024) {
    options.onProgress?.({ uploadedBytes: 0, totalBytes: file.size, percent: 10 });
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    options.onProgress?.({ uploadedBytes: Math.round(file.size * 0.5), totalBytes: file.size, percent: 50 });

    const res = await adminFetch('/api/admin/uploads/single', {
      method: 'POST',
      signal: options.signal,
      body: JSON.stringify({
        fileName: file.name || `upload-${Date.now()}`,
        mimeType: file.type || 'application/octet-stream',
        dataBase64,
        visibility: options.visibility || 'public',
        category: options.category || 'admin-vault',
        folder: options.folder || 'General Archive',
        tags: options.tags || [],
        notes: options.notes || '',
      }),
    });
    options.onProgress?.({ uploadedBytes: file.size, totalBytes: file.size, percent: 100 });
    return parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
      res,
      'Failed to store uploaded file'
    );
  }

  const initRes = await adminFetch('/api/admin/uploads/init', {
    method: 'POST',
    signal: options.signal,
    body: JSON.stringify({
      fileName: file.name || `upload-${Date.now()}`,
      mimeType: file.type || '',
      totalBytes: file.size,
      visibility: options.visibility || 'public',
      category: options.category || 'admin-vault',
      folder: options.folder || 'General Archive',
      tags: options.tags || [],
      notes: options.notes || ''
    })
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
        throw new Error('Upload cancelled.');
      }
      const nextEnd = Math.min(offset + chunkSize, file.size);
      const slice = file.slice(offset, nextEnd);
      const chunkRes = await adminFetch(
        `/api/admin/uploads/chunk/${encodeURIComponent(session.uploadId)}?offset=${offset}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream'
          },
          body: slice,
          signal: options.signal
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
        percent: Math.min(100, Math.round((offset / Math.max(1, file.size)) * 100))
      });
    }

    const completeRes = await adminFetch(
      `/api/admin/uploads/complete/${encodeURIComponent(session.uploadId)}`,
      {
        method: 'POST',
        signal: options.signal
      }
    );
    return parseJsonOrThrow<AdminUploadVaultResponse & { file: StoredUploadRecord }>(
      completeRes,
      'Failed to verify and store uploaded file'
    );
  } catch (err) {
    // Clean up abandoned staging file on failure or cancel
    void adminFetch(`/api/admin/uploads/session/${encodeURIComponent(session.uploadId)}`, {
      method: 'DELETE'
    }).catch(() => undefined);
    throw err;
  }
}

export async function deleteAdminStoredUpload(id: string): Promise<AdminUploadVaultResponse> {
  const res = await adminFetch(`/api/admin/uploads/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  });
  return parseJsonOrThrow<AdminUploadVaultResponse>(res, 'Failed to delete stored file');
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

export interface BackupDashboardResponse {
  backups: BackupSnapshotMetadata[];
  uploadStats: { count: number; totalBytes: number };
  schedule: string;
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

// ==================== TOWN HALL & MEDIA ENGAGEMENT ENDPOINTS ====================

export async function fetchTownHallTopics(): Promise<TownHallTopic[]> {
  const res = await fetch('/api/townhall');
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
  const res = await fetch('/api/media/engagement');
  return parseJsonOrThrow<Record<string, MediaEngagementItem>>(res, 'Failed to load media metrics');
}

export async function fetchMediaEngagement(mediaId: string): Promise<MediaEngagementItem> {
  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}/engagement`);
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


