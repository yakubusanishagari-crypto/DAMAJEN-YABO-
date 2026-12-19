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
  const batch = writeBatch(db);
  let syncedRecords = 0;

  for (const el of (overview.master?.elections || []).slice(0, 10)) {
    const id = sanitizeId(el.id, `elec-${syncedRecords}`);
    batch.set(doc(db, 'elections', id), {
      id,
      title: String(el.title || 'Constituency Election').slice(0, 200),
      constituency: String(el.constituency || 'Yabo / Shagari Federal Constituency').slice(0, 160),
      electionType: String(el.electionType || 'House of Representatives').slice(0, 80),
      electionDate: String(el.electionDate || '2026-10-18').slice(0, 40),
      status: ['UPCOMING', 'ACTIVE', 'CLOSED'].includes(el.status) ? el.status : 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const pt of (overview.master?.politicalParties || []).slice(0, 20)) {
    const id = sanitizeId(pt.id, `pty-${syncedRecords}`);
    batch.set(doc(db, 'political_parties', id), {
      id,
      code: String(pt.code || 'APC').slice(0, 24),
      name: String(pt.name || 'Political Party').slice(0, 160),
      colorHex: String(pt.colorHex || '#103C2E').slice(0, 16),
      ...(pt.logoUrl ? { logoUrl: String(pt.logoUrl).slice(0, 500) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const cand of (overview.master?.candidates || []).slice(0, 20)) {
    const id = sanitizeId(cand.id, `cand-${syncedRecords}`);
    batch.set(doc(db, 'candidates', id), {
      id,
      electionId: sanitizeId(cand.electionId || 'elec-2026-yabo-shagari', 'elec-2026-yabo-shagari'),
      partyId: sanitizeId(cand.partyId || 'pty-apc', 'pty-apc'),
      partyCode: String(cand.partyCode || 'APC').slice(0, 24),
      fullName: String(cand.fullName || 'Candidate').slice(0, 160),
      isPrimaryCandidate: Boolean(cand.isPrimaryCandidate),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const lga of (overview.master?.lgas || []).slice(0, 10)) {
    const id = sanitizeId(lga.id, `lga-${syncedRecords}`);
    batch.set(doc(db, 'lgas', id), {
      id,
      name: String(lga.name || 'Yabo').slice(0, 120),
      state: String(lga.state || 'Sokoto').slice(0, 80),
      code: String(lga.code || '01/05').slice(0, 32),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const ward of (overview.master?.wards || []).slice(0, 40)) {
    const id = sanitizeId(ward.id, `ward-${syncedRecords}`);
    batch.set(doc(db, 'wards', id), {
      id,
      lgaId: sanitizeId(ward.lgaId || 'lga-yabo', 'lga-yabo'),
      lgaName: String(ward.lgaName || 'Yabo').slice(0, 120),
      name: String(ward.name || 'Ward').slice(0, 120),
      code: String(ward.code || '01/05/01').slice(0, 32),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const pu of (overview.master?.pollingUnits || []).slice(0, 40)) {
    const id = sanitizeId(pu.id, `pu-${syncedRecords}`);
    batch.set(doc(db, 'polling_units', id), {
      id,
      lgaId: sanitizeId(pu.lgaId || 'lga-yabo', 'lga-yabo'),
      wardId: sanitizeId(pu.wardId || 'ward-yabo-1', 'ward-yabo-1'),
      lgaName: String(pu.lgaName || 'Yabo').slice(0, 120),
      wardName: String(pu.wardName || 'Yabo Central Ward').slice(0, 120),
      name: String(pu.name || 'Polling Unit').slice(0, 160),
      code: String(pu.code || '01/05/01/001').slice(0, 40),
      registeredVoters: Math.max(0, Number(pu.registeredVoters) || 0),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const ag of (overview.agents || []).slice(0, 60)) {
    const id = sanitizeId(ag.id, `ag-${syncedRecords}`);
    const token = sanitizeId(ag.token || ag.uniqueToken || id, id);
    const photoUrl = typeof ag.passportPhotoUrl === 'string' && !ag.passportPhotoUrl.startsWith('data:')
      ? ag.passportPhotoUrl.slice(0, 500)
      : '';
    const status = ['PENDING', 'SUBMITTED', 'VERIFIED', 'REVOKED', 'SUSPENDED'].includes(ag.status)
      ? ag.status
      : 'PENDING';
    const idCardStatus = ['NOT_ENROLLED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(ag.idCardStatus)
      ? ag.idCardStatus
      : 'NOT_ENROLLED';

    batch.set(doc(db, 'agents', id), {
      id,
      ownerUid: sanitizeId(ag.ownerUid || adminUid, adminUid),
      token,
      agentName: String(ag.agentName || ag.fullName || 'Agent').slice(0, 120),
      ...(ag.fullName ? { fullName: String(ag.fullName).slice(0, 120) } : {}),
      ...(ag.gender ? { gender: String(ag.gender).slice(0, 16) } : {}),
      phone: String(ag.phone || '+234 803 000 0000').slice(0, 32),
      ...(ag.email ? { email: String(ag.email).slice(0, 120) } : {}),
      localGovernment: String(ag.localGovernment || 'Yabo').slice(0, 120),
      ward: String(ag.ward || ag.wardName || 'Ward').slice(0, 120),
      pollingUnitName: String(ag.pollingUnitName || 'Polling Unit').slice(0, 160),
      pollingUnitCode: String(ag.pollingUnitCode || '01/05/00/000').slice(0, 40),
      partyName: String(ag.partyName || 'APC').slice(0, 40),
      designation: String(ag.designation || 'Polling Unit Agent').slice(0, 80),
      ...(photoUrl ? { passportPhotoUrl: photoUrl } : {}),
      status,
      idCardStatus,
      ...(ag.idCardNumber ? { idCardNumber: String(ag.idCardNumber).slice(0, 64) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;

    // Keep public zero-PII verification ledger synced with latest status
    const verStatus = status === 'REVOKED' || status === 'SUSPENDED'
      ? status
      : ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(idCardStatus)
      ? idCardStatus
      : 'PENDING_APPROVAL';
    batch.set(doc(db, 'agent_card_verifications', token), {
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const card of (overview.idCards || []).slice(0, 40)) {
    const id = sanitizeId(card.id, `card-${syncedRecords}`);
    const photoUrl = typeof card.passportPhotoUrl === 'string' && !card.passportPhotoUrl.startsWith('data:')
      ? card.passportPhotoUrl.slice(0, 500)
      : '/official_logo.png';
    batch.set(doc(db, 'agent_id_cards', id), {
      id,
      ownerUid: adminUid,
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
      pollingUnitCode: String(card.pollingUnitCode || '01/05/00/000').slice(0, 40),
      passportPhotoUrl: photoUrl,
      verificationStatus: ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVOKED', 'SUSPENDED'].includes(card.verificationStatus)
        ? card.verificationStatus
        : 'PENDING_APPROVAL',
      issueDate: String(card.issueDate || '2026-10-18').slice(0, 40),
      expiryDate: String(card.expiryDate || '31 Dec 2027').slice(0, 40),
      qrVerificationToken: String(card.qrVerificationToken || id).slice(0, 128),
      ...(card.adminNotes ? { adminNotes: String(card.adminNotes).slice(0, 1000) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const rep of (overview.electionReports || []).slice(0, 60)) {
    const id = sanitizeId(rep.id, `rep-${syncedRecords}`);
    const ec8aUrl = typeof rep.ec8aPhotoUrl === 'string' && !rep.ec8aPhotoUrl.startsWith('data:')
      ? rep.ec8aPhotoUrl.slice(0, 500)
      : '';
    batch.set(doc(db, 'election_reports', id), {
      id,
      ownerUid: adminUid,
      electionId: 'elec-2026-yabo-shagari',
      agentId: sanitizeId(rep.linkId || id, id),
      linkId: String(rep.linkId || id).slice(0, 128),
      agentName: String(rep.agentName || 'Agent').slice(0, 120),
      localGovernment: String(rep.localGovernment || 'Yabo').slice(0, 120),
      ward: String(rep.ward || 'Ward').slice(0, 120),
      pollingUnitName: String(rep.pollingUnitName || 'Polling Unit').slice(0, 160),
      pollingUnitCode: String(rep.pollingUnitCode || '01/05/00/000').slice(0, 40),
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  for (const inc of (overview.incidents || []).slice(0, 40)) {
    const id = sanitizeId(inc.id, `inc-${syncedRecords}`);
    batch.set(doc(db, 'election_incidents', id), {
      id,
      ownerUid: adminUid,
      agentId: sanitizeId(inc.agentId || id, id),
      pollingUnitCode: String(inc.pollingUnitCode || '01/05/00/000').slice(0, 40),
      pollingUnitName: String(inc.pollingUnitName || 'Polling Unit').slice(0, 160),
      category: String(inc.category || 'Observation').slice(0, 80),
      severity: ['Low', 'Medium', 'High', 'Critical'].includes(inc.severity) ? inc.severity : 'Medium',
      description: String(inc.description || 'Field observation recorded.').slice(0, 4000),
      status: ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'].includes(inc.status) ? inc.status : 'OPEN',
      ...(inc.adminResponse ? { adminResponse: String(inc.adminResponse).slice(0, 2000) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedRecords += 1;
  }

  try {
    await batch.commit();
    return { syncedRecords };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'agents');
  }
}
