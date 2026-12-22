import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { auth, db, googleProvider, storage } from '../firebase';
import {
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  Project,
  TownHallTopic,
} from '../types';
import { Translations } from './i18n';
import { OperationType, handleFirestoreError } from './firestoreError';

export interface CloudPortalBundle {
  projects?: Project[];
  legislative?: LegislativeRecord[];
  programs?: EmpowermentProgram[];
  news?: NewsArticle[];
  gallery?: GalleryItem[];
  stats?: {
    projectsCount: string;
    billsCount: string;
    citizensCount: string;
    wardsCount: string;
  };
  translations?: Translations;
}

export interface CloudVaultAssetInput {
  id: string;
  url: string;
  cloudUrl?: string;
  cloudPath?: string;
  originalName: string;
  mimeType: string;
  assetKind?: 'image' | 'video' | 'audio' | 'document' | 'archive';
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
  createdAt?: unknown;
  updatedAt?: unknown;
}

let connectionTested = false;

export async function testConnection(): Promise<boolean> {
  if (connectionTested) return true;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration or network connection.');
    }
    return false;
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export async function signInCloudAdmin(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutCloudAdmin(): Promise<void> {
  await signOut(auth);
}

export function getCloudAdminUser(): User | null {
  return auth.currentUser;
}

export function subscribeCloudAdminAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

function sanitizeId(raw: string, fallback: string): string {
  const clean = (raw || fallback).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return clean || fallback;
}

function sanitizeCloudMediaUrl(rawUrl: string | undefined, fallback: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  if (rawUrl.startsWith('data:')) return fallback;
  return rawUrl.slice(0, 500);
}

function serializeTimestampToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

export async function uploadBlobToCloudStorage(params: {
  blob: Blob;
  assetId: string;
  fileName: string;
  visibility?: 'public' | 'private';
}): Promise<{ cloudUrl: string; cloudPath: string } | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return null;
  }
  const safeAssetId = sanitizeId(params.assetId, `upl_${Date.now()}`);
  const safeName = (params.fileName || 'file.bin').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160) || 'file.bin';
  const rootFolder = params.visibility === 'private' ? 'media-vault-private' : 'media-vault';
  const cloudPath = `${rootFolder}/${user.uid}/${safeAssetId}/${safeName}`;
  const fileRef = storageRef(storage, cloudPath);
  await uploadBytes(fileRef, params.blob, {
    contentType: params.blob.type || 'application/octet-stream',
  });
  const cloudUrl = await getDownloadURL(fileRef);
  return { cloudUrl, cloudPath };
}

export async function deleteBlobFromCloudStorage(cloudPath?: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !cloudPath) return;
  try {
    await deleteObject(storageRef(storage, cloudPath));
  } catch {
    // Ignore if already removed or missing
  }
}

export async function syncVaultAssetToFirestore(asset: CloudVaultAssetInput): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const id = sanitizeId(asset.id, `upl_${Date.now()}`);
  const ref = doc(db, 'portal_media_vault', id);
  try {
    const existingSnap = await getDoc(ref);
    const createdAtValue = existingSnap.exists()
      ? existingSnap.data().createdAt || serverTimestamp()
      : serverTimestamp();

    const payload: Record<string, unknown> = {
      id,
      url: String(asset.url || `/api/files/${id}`).slice(0, 500),
      originalName: String(asset.originalName || 'file').slice(0, 200),
      mimeType: String(asset.mimeType || 'application/octet-stream').slice(0, 160),
      assetKind:
        asset.assetKind && ['image', 'video', 'audio', 'document', 'archive'].includes(asset.assetKind)
          ? asset.assetKind
          : 'document',
      sizeBytes: Math.max(0, Math.floor(Number(asset.sizeBytes) || 0)),
      sha256: String(asset.sha256 || '').slice(0, 128),
      visibility: asset.visibility === 'private' ? 'private' : 'public',
      category: String(asset.category || 'general').slice(0, 64),
      folder: String(asset.folder || 'General Archive').slice(0, 64),
      createdAt: createdAtValue,
      updatedAt: serverTimestamp(),
    };

    if (asset.cloudUrl) payload.cloudUrl = String(asset.cloudUrl).slice(0, 1200);
    if (asset.cloudPath) payload.cloudPath = String(asset.cloudPath).slice(0, 300);
    if (asset.blobHash) payload.blobHash = String(asset.blobHash).slice(0, 128);
    if (Array.isArray(asset.tags) && asset.tags.length > 0) {
      payload.tags = asset.tags.slice(0, 12).map((t) => String(t).slice(0, 120));
    }
    if (asset.notes) payload.notes = String(asset.notes).slice(0, 500);
    if (asset.pinned !== undefined) payload.pinned = Boolean(asset.pinned);
    if (asset.uploadedBy) payload.uploadedBy = String(asset.uploadedBy).slice(0, 120);

    await setDoc(ref, payload);
  } catch (error) {
    console.warn('Firestore vault asset sync skipped:', error);
  }
}

export async function fetchVaultAssetsFromFirestore(): Promise<CloudVaultAssetInput[]> {
  try {
    const user = auth.currentUser;
    const isVerifiedCloudUser = Boolean(user && user.emailVerified);
    const vaultQuery = isVerifiedCloudUser
      ? query(collection(db, 'portal_media_vault'), limit(250))
      : query(collection(db, 'portal_media_vault'), where('visibility', '==', 'public'), limit(250));

    const snap = await getDocs(vaultQuery);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id || d.id),
        url: String(data.url || `/api/files/${d.id}`),
        ...(data.cloudUrl ? { cloudUrl: String(data.cloudUrl) } : {}),
        ...(data.cloudPath ? { cloudPath: String(data.cloudPath) } : {}),
        originalName: String(data.originalName || 'file'),
        mimeType: String(data.mimeType || 'application/octet-stream'),
        assetKind: (data.assetKind as CloudVaultAssetInput['assetKind']) || 'document',
        sizeBytes: Number(data.sizeBytes || 0),
        sha256: String(data.sha256 || ''),
        ...(data.blobHash ? { blobHash: String(data.blobHash) } : {}),
        visibility: data.visibility === 'private' ? 'private' : 'public',
        category: String(data.category || 'general'),
        folder: String(data.folder || 'General Archive'),
        ...(Array.isArray(data.tags) ? { tags: data.tags.map(String) } : {}),
        ...(data.notes ? { notes: String(data.notes) } : {}),
        ...(typeof data.pinned === 'boolean' ? { pinned: data.pinned } : {}),
        ...(data.uploadedBy ? { uploadedBy: String(data.uploadedBy) } : {}),
        createdAt: serializeTimestampToIso(data.createdAt),
        updatedAt: serializeTimestampToIso(data.updatedAt),
      };
    });
  } catch {
    return [];
  }
}

export async function deleteVaultAssetFromFirestore(id: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  try {
    await deleteDoc(doc(db, 'portal_media_vault', sanitizeId(id, id)));
  } catch {
    // Non-fatal
  }
}

export async function fetchPublicPortalFromFirestore(): Promise<CloudPortalBundle> {
  const bundle: CloudPortalBundle = {};

  try {
    const [projSnap, legSnap, progSnap, newsSnap, galSnap, statsSnap, transSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'portal_projects'), limit(100))),
        getDocs(query(collection(db, 'portal_legislative'), limit(100))),
        getDocs(query(collection(db, 'portal_programs'), limit(100))),
        getDocs(query(collection(db, 'portal_news'), limit(100))),
        getDocs(query(collection(db, 'portal_gallery'), limit(100))),
        getDoc(doc(db, 'portal_config', 'stats')),
        getDoc(doc(db, 'portal_config', 'translations')),
      ]);

    if (!projSnap.empty) {
      bundle.projects = projSnap.docs.map((d) => d.data() as Project);
    }
    if (!legSnap.empty) {
      bundle.legislative = legSnap.docs.map((d) => d.data() as LegislativeRecord);
    }
    if (!progSnap.empty) {
      bundle.programs = progSnap.docs.map((d) => d.data() as EmpowermentProgram);
    }
    if (!newsSnap.empty) {
      bundle.news = newsSnap.docs.map((d) => d.data() as NewsArticle);
    }
    if (!galSnap.empty) {
      bundle.gallery = galSnap.docs.map((d) => d.data() as GalleryItem);
    }
    if (statsSnap.exists()) {
      const payload = statsSnap.data()?.payload;
      if (payload && typeof payload === 'object') {
        bundle.stats = payload;
      }
    }
    if (transSnap.exists()) {
      const payload = transSnap.data()?.payload;
      if (payload && typeof payload === 'object') {
        bundle.translations = payload as Translations;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'portal_projects');
  }

  return bundle;
}

async function loadExistingCreatedAtMap(colName: string): Promise<Map<string, unknown>> {
  const map = new Map<string, unknown>();
  try {
    const snap = await getDocs(query(collection(db, colName), limit(150)));
    for (const d of snap.docs) {
      const ts = d.data()?.createdAt;
      if (ts) map.set(d.id, ts);
    }
  } catch {
    // Non-fatal
  }
  return map;
}

export async function syncPortalBundleToFirestore(input: {
  projects: Project[];
  legislative: LegislativeRecord[];
  programs: EmpowermentProgram[];
  news: NewsArticle[];
  gallery: GalleryItem[];
  townHallTopics?: TownHallTopic[];
  stats: {
    projectsCount: string;
    billsCount: string;
    citizensCount: string;
    wardsCount: string;
  };
  translations: Translations;
}): Promise<{ syncedRecords: number; backupId: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Please connect your verified administrator Google account before syncing to Cloud Firestore.');
  }

  const [
    projCreated,
    legCreated,
    progCreated,
    newsCreated,
    galCreated,
    thCreated,
    statsSnap,
    transSnap,
  ] = await Promise.all([
    loadExistingCreatedAtMap('portal_projects'),
    loadExistingCreatedAtMap('portal_legislative'),
    loadExistingCreatedAtMap('portal_programs'),
    loadExistingCreatedAtMap('portal_news'),
    loadExistingCreatedAtMap('portal_gallery'),
    loadExistingCreatedAtMap('portal_townhall'),
    getDoc(doc(db, 'portal_config', 'stats')).catch(() => null),
    getDoc(doc(db, 'portal_config', 'translations')).catch(() => null),
  ]);

  const updatedBy = (user.email || user.uid).slice(0, 120);
  const batch = writeBatch(db);
  let syncedRecords = 0;

  for (const p of input.projects.slice(0, 60)) {
    const id = sanitizeId(p.id, `proj-${syncedRecords}`);
    const ref = doc(db, 'portal_projects', id);
    batch.set(ref, {
      id,
      title: String(p.title || 'Project').slice(0, 200),
      category: String(p.category || 'Infrastructure').slice(0, 80),
      location: String(p.location || 'Yabo/Shagari').slice(0, 160),
      status: ['Proposed', 'Ongoing', 'Completed', 'Suspended'].includes(p.status)
        ? p.status
        : 'Ongoing',
      description: String(p.description || 'Constituency project').slice(0, 5000),
      date: String(p.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      images: Array.isArray(p.images)
        ? p.images
            .slice(0, 20)
            .map((s) => sanitizeCloudMediaUrl(String(s), ''))
            .filter(Boolean)
        : [],
      isFeatured: Boolean(p.isFeatured),
      updatedBy,
      createdAt: projCreated.get(id) || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const l of input.legislative.slice(0, 60)) {
    const id = sanitizeId(l.id, `leg-${syncedRecords}`);
    batch.set(doc(db, 'portal_legislative', id), {
      id,
      title: String(l.title || 'Legislative Record').slice(0, 240),
      category: String(l.category || 'Bill').slice(0, 64),
      status: String(l.status || 'Introduced').slice(0, 32),
      date: String(l.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      description: String(l.description || 'Legislative item').slice(0, 5000),
      updatedBy,
      createdAt: legCreated.get(id) || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const pr of input.programs.slice(0, 60)) {
    const id = sanitizeId(pr.id, `prog-${syncedRecords}`);
    batch.set(doc(db, 'portal_programs', id), {
      id,
      title: String(pr.title || 'Empowerment Program').slice(0, 200),
      category: String(pr.category || 'Skills Acquisition').slice(0, 80),
      status: ['Active', 'Upcoming', 'Closed'].includes(pr.status) ? pr.status : 'Active',
      description: String(pr.description || 'Empowerment initiative').slice(0, 5000),
      deadline: String(pr.deadline || '2026-12-31').slice(0, 40),
      requirements: Array.isArray(pr.requirements)
        ? pr.requirements.slice(0, 25).map((r) => String(r).slice(0, 500))
        : [],
      isPublished: pr.isPublished !== false,
      updatedBy,
      createdAt: progCreated.get(id) || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const n of input.news.slice(0, 60)) {
    const id = sanitizeId(n.id, `news-${syncedRecords}`);
    const safeVideo = n.videoUrl ? sanitizeCloudMediaUrl(n.videoUrl, '') : '';
    batch.set(doc(db, 'portal_news', id), {
      id,
      title: String(n.title || 'Official Update').slice(0, 240),
      excerpt: String(n.excerpt || n.title || 'News update').slice(0, 600),
      content: String(n.content || n.excerpt || 'Details forthcoming.').slice(0, 15000),
      category: String(n.category || 'Press Release').slice(0, 64),
      date: String(n.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      imageUrl: sanitizeCloudMediaUrl(n.imageUrl, '/official_logo.png'),
      ...(safeVideo ? { videoUrl: safeVideo } : {}),
      author: String(n.author || 'Media Office').slice(0, 120),
      tags: Array.isArray(n.tags) ? n.tags.slice(0, 20).map((t) => String(t).slice(0, 500)) : [],
      isFeatured: Boolean(n.isFeatured),
      showOnHomepage: n.showOnHomepage !== false,
      updatedBy,
      createdAt: newsCreated.get(id) || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const g of input.gallery.slice(0, 60)) {
    const id = sanitizeId(g.id, `gal-${syncedRecords}`);
    const safeVideo = g.videoUrl ? sanitizeCloudMediaUrl(g.videoUrl, '') : '';
    batch.set(doc(db, 'portal_gallery', id), {
      id,
      title: String(g.title || 'Gallery Media').slice(0, 200),
      type: g.type === 'video' ? 'video' : 'photo',
      category: String(g.category || 'Projects').slice(0, 64),
      imageUrl: sanitizeCloudMediaUrl(g.imageUrl, '/official_logo.png'),
      ...(safeVideo ? { videoUrl: safeVideo } : {}),
      showOnHomepage: g.showOnHomepage !== false,
      date: String(g.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      description: String(g.description || '').slice(0, 2000),
      updatedBy,
      createdAt: galCreated.get(id) || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const th of (input.townHallTopics || []).slice(0, 40)) {
    const id = sanitizeId(th.id, `th-${syncedRecords}`);
    batch.set(doc(db, 'portal_townhall', id), {
      id,
      title: String(th.title || 'Town Hall Proposal').slice(0, 200),
      category: String(th.category || 'Water & Infrastructure').slice(0, 64),
      description: String(th.description || 'Constituency proposal').slice(0, 3000),
      author: String(th.author || 'Constituent').slice(0, 120),
      date: String(th.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      votes: Math.max(0, Math.floor(Number(th.votes) || 0)),
      commentsCount: Math.max(0, Math.floor(Number(th.commentsCount) || 0)),
      status: ['Open', 'Under Review', 'Scheduled for Debate'].includes(th.status) ? th.status : 'Open',
      updatedBy,
      createdAt: thCreated.get(id) || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  batch.set(doc(db, 'portal_config', 'stats'), {
    kind: 'stats',
    payload: input.stats,
    updatedBy,
    createdAt: statsSnap?.exists() ? statsSnap.data()?.createdAt || serverTimestamp() : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'portal_config', 'translations'), {
    kind: 'translations',
    payload: input.translations,
    updatedBy,
    createdAt: transSnap?.exists() ? transSnap.data()?.createdAt || serverTimestamp() : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const backupId = `cloud-${Date.now()}`;
  const checksumSource = `${input.projects.length}:${input.legislative.length}:${input.programs.length}:${input.news.length}:${input.gallery.length}:${Date.now()}`;
  const checksum = Array.from(checksumSource)
    .reduce((acc, ch) => ((acc << 5) - acc + ch.charCodeAt(0)) >>> 0, 2166136261)
    .toString(16)
    .padStart(16, '0');

  batch.set(doc(db, 'portal_backups', backupId), {
    id: backupId,
    checksum,
    trigger: 'cloud-sync',
    recordCounts: {
      projects: input.projects.length,
      legislative: input.legislative.length,
      programs: input.programs.length,
      news: input.news.length,
      gallery: input.gallery.length,
    },
    createdBy: updatedBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { syncedRecords, backupId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'portal_backups');
  }
}

function normalizeFirestoreTimestamp(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate?: unknown }).toDate === 'function') {
    try {
      return ((val as { toDate: () => Date }).toDate()).toISOString();
    } catch {
      return '';
    }
  }
  return '';
}

export async function fetchElectionOverviewFromFirestore(): Promise<{
  agents: Array<Record<string, any>>;
  electionReports: Array<Record<string, any>>;
  incidents: Array<Record<string, any>>;
  idCards: Array<Record<string, any>>;
} | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return null;
  }

  try {
    const [agentSnap, reportSnap, incidentSnap, cardSnap] = await Promise.all([
      getDocs(query(collection(db, 'agents'), orderBy('updatedAt', 'desc'), limit(200))),
      getDocs(query(collection(db, 'election_reports'), orderBy('updatedAt', 'desc'), limit(250))),
      getDocs(query(collection(db, 'election_incidents'), orderBy('updatedAt', 'desc'), limit(200))),
      getDocs(query(collection(db, 'agent_id_cards'), orderBy('updatedAt', 'desc'), limit(200))),
    ]);

    const agents = agentSnap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: data.id || d.id,
        uniqueToken: data.uniqueToken || data.token || d.id,
        token: data.token || d.id,
        password: '',
        isUsed: Boolean(data.isUsed),
        createdAt: normalizeFirestoreTimestamp(data.createdAt) || new Date().toISOString(),
        updatedAt: normalizeFirestoreTimestamp(data.updatedAt) || new Date().toISOString(),
      };
    });

    const electionReports = reportSnap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: data.id || d.id,
        createdAt: normalizeFirestoreTimestamp(data.createdAt) || new Date().toISOString(),
        updatedAt: normalizeFirestoreTimestamp(data.updatedAt) || new Date().toISOString(),
      };
    });

    const incidents = incidentSnap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: data.id || d.id,
        linkId: data.linkId || data.agentId || d.id,
        submittedAt: data.submittedAt || normalizeFirestoreTimestamp(data.createdAt) || new Date().toISOString(),
        createdAt: normalizeFirestoreTimestamp(data.createdAt) || new Date().toISOString(),
        updatedAt: normalizeFirestoreTimestamp(data.updatedAt) || new Date().toISOString(),
      };
    });

    const idCards = cardSnap.docs.map((d) => {
      const data = d.data();
      return {
        ...data,
        id: data.id || d.id,
        createdAt: normalizeFirestoreTimestamp(data.createdAt) || new Date().toISOString(),
        updatedAt: normalizeFirestoreTimestamp(data.updatedAt) || new Date().toISOString(),
      };
    });

    return { agents, electionReports, incidents, idCards };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'agents');
  }
}

export async function syncElectionOverviewToFirestore(overview: {
  agents: Array<Record<string, any>>;
  electionReports: Array<Record<string, any>>;
  incidents: Array<Record<string, any>>;
  idCards: Array<Record<string, any>>;
  ec8aDocuments: Array<Record<string, any>>;
  candidateVoteScores: Array<Record<string, any>>;
  notifications: Array<Record<string, any>>;
  verificationRecords: Array<Record<string, any>>;
  auditLogs: Array<Record<string, any>>;
  master: {
    elections: Array<Record<string, any>>;
    politicalParties: Array<Record<string, any>>;
    candidates: Array<Record<string, any>>;
    lgas: Array<Record<string, any>>;
    wards: Array<Record<string, any>>;
    pollingUnits: Array<Record<string, any>>;
    agentAssignments?: Array<Record<string, any>>;
  };
}): Promise<{ syncedRecords: number }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Connect your verified administrator Google account before syncing election records to Firestore.');
  }

  const adminUid = sanitizeId(user.uid, 'admin-uid');

  const [
    elecCreated,
    ptyCreated,
    candCreated,
    lgaCreated,
    wardCreated,
    puCreated,
    agentCreated,
    verCreated,
    cardCreated,
    reportCreated,
    incCreated,
  ] = await Promise.all([
    loadExistingCreatedAtMap('elections'),
    loadExistingCreatedAtMap('political_parties'),
    loadExistingCreatedAtMap('candidates'),
    loadExistingCreatedAtMap('lgas'),
    loadExistingCreatedAtMap('wards'),
    loadExistingCreatedAtMap('polling_units'),
    loadExistingCreatedAtMap('agents'),
    loadExistingCreatedAtMap('agent_card_verifications'),
    loadExistingCreatedAtMap('agent_id_cards'),
    loadExistingCreatedAtMap('election_reports'),
    loadExistingCreatedAtMap('election_incidents'),
  ]);

  const ops: Array<{ ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];

  for (const el of (overview.master?.elections || []).slice(0, 10)) {
    const id = sanitizeId(el.id, `elec-${ops.length}`);
    ops.push({
      ref: doc(db, 'elections', id),
      data: {
        id,
        title: String(el.title || 'Constituency Election').slice(0, 200),
        constituency: String(el.constituency || 'Yabo / Shagari Federal Constituency').slice(0, 160),
        electionType: String(el.electionType || 'House of Representatives').slice(0, 80),
        electionDate: String(el.electionDate || '2026-10-18').slice(0, 40),
        status: ['UPCOMING', 'ACTIVE', 'CLOSED'].includes(el.status) ? el.status : 'ACTIVE',
        createdAt: elecCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const pt of (overview.master?.politicalParties || []).slice(0, 20)) {
    const id = sanitizeId(pt.id, `pty-${ops.length}`);
    ops.push({
      ref: doc(db, 'political_parties', id),
      data: {
        id,
        code: String(pt.code || 'APC').slice(0, 24),
        name: String(pt.name || 'Political Party').slice(0, 160),
        colorHex: String(pt.colorHex || '#103C2E').slice(0, 16),
        ...(pt.logoUrl ? { logoUrl: String(pt.logoUrl).slice(0, 500) } : {}),
        createdAt: ptyCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const cand of (overview.master?.candidates || []).slice(0, 20)) {
    const id = sanitizeId(cand.id, `cand-${ops.length}`);
    ops.push({
      ref: doc(db, 'candidates', id),
      data: {
        id,
        electionId: sanitizeId(cand.electionId || 'elec-2026-yabo-shagari', 'elec-2026-yabo-shagari'),
        partyId: sanitizeId(cand.partyId || 'pty-apc', 'pty-apc'),
        partyCode: String(cand.partyCode || 'APC').slice(0, 24),
        fullName: String(cand.fullName || 'Candidate').slice(0, 160),
        isPrimaryCandidate: Boolean(cand.isPrimaryCandidate),
        createdAt: candCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const lga of (overview.master?.lgas || []).slice(0, 10)) {
    const id = sanitizeId(lga.id, `lga-${ops.length}`);
    ops.push({
      ref: doc(db, 'lgas', id),
      data: {
        id,
        name: String(lga.name || 'Yabo').slice(0, 120),
        state: String(lga.state || 'Sokoto').slice(0, 80),
        code: String(lga.code || '01/05').slice(0, 32),
        createdAt: lgaCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const ward of (overview.master?.wards || []).slice(0, 40)) {
    const id = sanitizeId(ward.id, `ward-${ops.length}`);
    ops.push({
      ref: doc(db, 'wards', id),
      data: {
        id,
        lgaId: sanitizeId(ward.lgaId || 'lga-yabo', 'lga-yabo'),
        lgaName: String(ward.lgaName || 'Yabo').slice(0, 120),
        name: String(ward.name || 'Ward').slice(0, 120),
        code: String(ward.code || '01/05/01').slice(0, 32),
        createdAt: wardCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const pu of (overview.master?.pollingUnits || []).slice(0, 40)) {
    const id = sanitizeId(pu.id, `pu-${ops.length}`);
    ops.push({
      ref: doc(db, 'polling_units', id),
      data: {
        id,
        lgaId: sanitizeId(pu.lgaId || 'lga-yabo', 'lga-yabo'),
        wardId: sanitizeId(pu.wardId || 'ward-yabo-1', 'ward-yabo-1'),
        lgaName: String(pu.lgaName || 'Yabo').slice(0, 120),
        wardName: String(pu.wardName || 'Yabo Central Ward').slice(0, 120),
        name: String(pu.name || 'Polling Unit').slice(0, 160),
        code: String(pu.code || '01/05/01/001').slice(0, 40),
        registeredVoters: Math.max(0, Number(pu.registeredVoters) || 0),
        createdAt: puCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const ag of (overview.agents || []).slice(0, 100)) {
    const id = sanitizeId(ag.id, `ag-${ops.length}`);
    const token = sanitizeId(ag.token || ag.uniqueToken || id, id);
    const photoUrl = typeof ag.passportPhotoUrl === 'string' && !ag.passportPhotoUrl.startsWith('data:')
      ? ag.passportPhotoUrl.slice(0, 500)
      : '';
    const status = ['ACTIVE', 'PENDING', 'SUBMITTED', 'VERIFIED', 'REVOKED', 'SUSPENDED'].includes(ag.status)
      ? ag.status
      : 'ACTIVE';
    const idCardStatus = ['NOT_ENROLLED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(ag.idCardStatus)
      ? ag.idCardStatus
      : 'NOT_ENROLLED';

    // Never sync raw passwords or password hashes to Firestore
    ops.push({
      ref: doc(db, 'agents', id),
      data: {
        id,
        ownerUid: sanitizeId(ag.ownerUid || adminUid, adminUid),
        token,
        agentName: String(ag.agentName || ag.fullName || 'Agent').slice(0, 120),
        ...(ag.fullName ? { fullName: String(ag.fullName).slice(0, 120) } : {}),
        ...(ag.gender ? { gender: String(ag.gender).slice(0, 16) } : {}),
        phone: String(ag.phone || '').slice(0, 32),
        ...(ag.email ? { email: String(ag.email).slice(0, 120) } : {}),
        localGovernment: String(ag.localGovernment || 'Yabo').slice(0, 120),
        ward: String(ag.ward || ag.wardName || 'Ward').slice(0, 120),
        pollingUnitName: String(ag.pollingUnitName || 'Polling Unit').slice(0, 160),
        pollingUnitCode: String(ag.pollingUnitCode || '').slice(0, 40),
        partyName: String(ag.partyName || 'APC').slice(0, 40),
        designation: String(ag.designation || 'Polling Unit Agent').slice(0, 80),
        ...(photoUrl ? { passportPhotoUrl: photoUrl } : {}),
        status,
        idCardStatus,
        ...(ag.idCardNumber ? { idCardNumber: String(ag.idCardNumber).slice(0, 64) } : {}),
        createdAt: agentCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });

    const verStatus = status === 'REVOKED' || status === 'SUSPENDED'
      ? status
      : ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(idCardStatus)
      ? idCardStatus
      : 'PENDING_APPROVAL';
    ops.push({
      ref: doc(db, 'agent_card_verifications', token),
      data: {
        token,
        cardNumber: String(ag.idCardNumber || `DAN-${id.slice(-4).toUpperCase()}`).slice(0, 64),
        agentDisplayName: String(ag.fullName || ag.agentName || 'Agent').slice(0, 120),
        partyName: String(ag.partyName || 'APC').slice(0, 40),
        designation: String(ag.designation || 'Polling Unit Agent').slice(0, 80),
        localGovernment: String(ag.localGovernment || 'Yabo').slice(0, 120),
        ward: String(ag.ward || ag.wardName || 'Ward').slice(0, 120),
        pollingUnitName: String(ag.pollingUnitName || 'Polling Unit').slice(0, 160),
        verificationStatus: verStatus,
        issueDate: String(ag.idCardReviewedAt || ag.createdAt || '2026-10-18').slice(0, 40),
        expiryDate: '31 Dec 2027',
        createdAt: verCreated.get(token) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const card of (overview.idCards || []).slice(0, 80)) {
    const id = sanitizeId(card.id, `card-${ops.length}`);
    const photoUrl = typeof card.passportPhotoUrl === 'string' && !card.passportPhotoUrl.startsWith('data:')
      ? card.passportPhotoUrl.slice(0, 500)
      : '/official_logo.png';
    ops.push({
      ref: doc(db, 'agent_id_cards', id),
      data: {
        id,
        ownerUid: sanitizeId(card.ownerUid || adminUid, adminUid),
        agentId: sanitizeId(card.agentId || id, id),
        cardNumber: String(card.cardNumber || 'DAN-0001').slice(0, 64),
        fullName: String(card.fullName || 'Agent').slice(0, 120),
        gender: String(card.gender || 'Verified').slice(0, 16),
        phone: String(card.phone || '+234 803 000 0000').slice(0, 32),
        partyName: String(card.partyName || 'APC').slice(0, 40),
        designation: String(card.designation || 'Polling Unit Agent').slice(0, 80),
        localGovernment: String(card.localGovernment || 'Yabo').slice(0, 120),
        ward: String(card.ward || 'Ward').slice(0, 120),
        pollingUnitName: String(card.pollingUnitName || 'Polling Unit').slice(0, 160),
        pollingUnitCode: String(card.pollingUnitCode || '').slice(0, 40),
        passportPhotoUrl: photoUrl,
        verificationStatus: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVOKED', 'SUSPENDED'].includes(card.verificationStatus)
          ? card.verificationStatus
          : 'PENDING_APPROVAL',
        issueDate: String(card.issueDate || '2026-10-18').slice(0, 40),
        expiryDate: String(card.expiryDate || '31 Dec 2027').slice(0, 40),
        qrVerificationToken: String(card.qrVerificationToken || id).slice(0, 128),
        ...(card.adminNotes ? { adminNotes: String(card.adminNotes).slice(0, 1000) } : {}),
        createdAt: cardCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const rep of (overview.electionReports || []).slice(0, 120)) {
    const id = sanitizeId(rep.id, `rep-${ops.length}`);
    const ec8aUrl = typeof rep.ec8aPhotoUrl === 'string' && !rep.ec8aPhotoUrl.startsWith('data:')
      ? rep.ec8aPhotoUrl.slice(0, 500)
      : '';
    ops.push({
      ref: doc(db, 'election_reports', id),
      data: {
        id,
        ownerUid: sanitizeId(rep.ownerUid || adminUid, adminUid),
        electionId: 'elec-2026-yabo-shagari',
        agentId: sanitizeId(rep.linkId || id, id),
        linkId: String(rep.linkId || id).slice(0, 128),
        agentName: String(rep.agentName || 'Agent').slice(0, 120),
        localGovernment: String(rep.localGovernment || 'Yabo').slice(0, 120),
        ward: String(rep.ward || 'Ward').slice(0, 120),
        pollingUnitName: String(rep.pollingUnitName || 'Polling Unit').slice(0, 160),
        pollingUnitCode: String(rep.pollingUnitCode || '').slice(0, 40),
        totalRegisteredVoters: Math.max(0, Number(rep.totalRegisteredVoters) || 0),
        totalAccreditedVoters: Math.max(0, Number(rep.totalAccreditedVoters) || 0),
        totalValidVotes: Math.max(0, Number(rep.totalValidVotes) || 0),
        rejectedVotes: Math.max(0, Number(rep.rejectedVotes) || 0),
        danmajeVotes: Math.max(0, Number(rep.danmajeVotes) || 0),
        opponentVotes: Math.max(0, Number(rep.opponentVotes) || 0),
        otherPartyVotes: Math.max(0, Number(rep.otherPartyVotes) || 0),
        ...(ec8aUrl ? { ec8aPhotoUrl: ec8aUrl } : {}),
        verificationStatus: ['PENDING', 'VERIFIED', 'REJECTED'].includes(rep.verificationStatus) ? rep.verificationStatus : 'PENDING',
        ...(rep.evidenceVerifiedStatus && ['PENDING', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'].includes(rep.evidenceVerifiedStatus)
          ? { evidenceVerifiedStatus: rep.evidenceVerifiedStatus }
          : {}),
        ...(rep.notes ? { notes: String(rep.notes).slice(0, 2000) } : {}),
        ...(rep.inquiryDetails ? { inquiryDetails: String(rep.inquiryDetails).slice(0, 2000) } : {}),
        ...(rep.adminResponse ? { adminResponse: String(rep.adminResponse).slice(0, 2000) } : {}),
        submittedAt: String(rep.submittedAt || new Date().toISOString()).slice(0, 64),
        createdAt: reportCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const inc of (overview.incidents || []).slice(0, 80)) {
    const id = sanitizeId(inc.id, `inc-${ops.length}`);
    ops.push({
      ref: doc(db, 'election_incidents', id),
      data: {
        id,
        ownerUid: sanitizeId(inc.ownerUid || adminUid, adminUid),
        agentId: sanitizeId(inc.agentId || id, id),
        pollingUnitCode: String(inc.pollingUnitCode || '').slice(0, 40),
        pollingUnitName: String(inc.pollingUnitName || 'Polling Unit').slice(0, 160),
        category: String(inc.category || 'Observation').slice(0, 80),
        severity: ['Low', 'Medium', 'High', 'Critical'].includes(inc.severity) ? inc.severity : 'Medium',
        description: String(inc.description || 'Field observation recorded.').slice(0, 4000),
        status: ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'].includes(inc.status) ? inc.status : 'OPEN',
        ...(inc.adminResponse ? { adminResponse: String(inc.adminResponse).slice(0, 2000) } : {}),
        createdAt: incCreated.get(id) || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  try {
    const CHUNK_SIZE = 350;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const item of ops.slice(i, i + CHUNK_SIZE)) {
        batch.set(item.ref, item.data);
      }
      await batch.commit();
    }
    return { syncedRecords: ops.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agents');
  }
}
