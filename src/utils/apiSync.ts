import {
  ContactSubmission,
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  ProgramApplication,
  Project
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
