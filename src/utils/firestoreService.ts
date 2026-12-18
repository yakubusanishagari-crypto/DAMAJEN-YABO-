import { signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider } from '../firebase';
import {
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  Project,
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

export async function signInCloudAdmin(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutCloudAdmin(): Promise<void> {
  await signOut(auth);
}

function sanitizeId(raw: string, fallback: string): string {
  const clean = (raw || fallback).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return clean || fallback;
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

export async function syncPortalBundleToFirestore(input: {
  projects: Project[];
  legislative: LegislativeRecord[];
  programs: EmpowermentProgram[];
  news: NewsArticle[];
  gallery: GalleryItem[];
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
      images: Array.isArray(p.images) ? p.images.slice(0, 20).map((s) => String(s).slice(0, 500)) : [],
      isFeatured: Boolean(p.isFeatured),
      updatedBy,
      createdAt: serverTimestamp(),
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
      createdAt: serverTimestamp(),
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const n of input.news.slice(0, 60)) {
    const id = sanitizeId(n.id, `news-${syncedRecords}`);
    batch.set(doc(db, 'portal_news', id), {
      id,
      title: String(n.title || 'Official Update').slice(0, 240),
      excerpt: String(n.excerpt || n.title || 'News update').slice(0, 600),
      content: String(n.content || n.excerpt || 'Details forthcoming.').slice(0, 15000),
      category: String(n.category || 'Press Release').slice(0, 64),
      date: String(n.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      imageUrl: String(n.imageUrl || '/official_logo.png').slice(0, 500),
      ...(n.videoUrl ? { videoUrl: String(n.videoUrl).slice(0, 500) } : {}),
      author: String(n.author || 'Media Office').slice(0, 120),
      tags: Array.isArray(n.tags) ? n.tags.slice(0, 20).map((t) => String(t).slice(0, 500)) : [],
      isFeatured: Boolean(n.isFeatured),
      showOnHomepage: n.showOnHomepage !== false,
      updatedBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const g of input.gallery.slice(0, 60)) {
    const id = sanitizeId(g.id, `gal-${syncedRecords}`);
    batch.set(doc(db, 'portal_gallery', id), {
      id,
      title: String(g.title || 'Gallery Media').slice(0, 200),
      type: g.type === 'video' ? 'video' : 'photo',
      category: String(g.category || 'Projects').slice(0, 64),
      imageUrl: String(g.imageUrl || '/official_logo.png').slice(0, 500),
      ...(g.videoUrl ? { videoUrl: String(g.videoUrl).slice(0, 500) } : {}),
      showOnHomepage: g.showOnHomepage !== false,
      date: String(g.date || new Date().toISOString().slice(0, 10)).slice(0, 40),
      description: String(g.description || '').slice(0, 2000),
      updatedBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  batch.set(doc(db, 'portal_config', 'stats'), {
    kind: 'stats',
    payload: input.stats,
    updatedBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'portal_config', 'translations'), {
    kind: 'translations',
    payload: input.translations,
    updatedBy,
    createdAt: serverTimestamp(),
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
