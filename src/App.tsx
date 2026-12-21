/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { Home } from './pages/Home';
import { BiographyPage } from './pages/BiographyPage';
import { About } from './pages/About';
import { ProjectsPage } from './pages/ProjectsPage';
import { LegislativePage } from './pages/LegislativePage';
import { EmpowermentPage } from './pages/EmpowermentPage';
import { NewsPage } from './pages/NewsPage';
import { GalleryPage } from './pages/GalleryPage';
import { ContactPage } from './pages/ContactPage';
import { LegalPage } from './pages/LegalPage';
import { AdminDashboard } from './pages/AdminDashboard';
import { INITIAL_PROJECTS, INITIAL_LEGISLATIVE, INITIAL_PROGRAMS, INITIAL_NEWS, INITIAL_GALLERY } from './data/initialData';
import { Project, LegislativeRecord, EmpowermentProgram, NewsArticle, GalleryItem, ContactSubmission, PollingUnitAgentLink, ElectionReport } from './types';
import { Language, Translations, DEFAULT_TRANSLATIONS } from './utils/i18n';
import { sanitizeGalleryList } from './utils/youtube';
import { recordPageView } from './utils/analytics';
import { fetchPublicPortalBootstrap } from './utils/apiSync';
import { persistentStorage } from './utils/persistentStorage';
import { fetchPublicPortalFromFirestore } from './utils/firestoreService';
import { AgentElectionPortal } from './components/AgentElectionPortal';
import { ConstituencyGISMap } from './components/ConstituencyGISMap';
import { TownHallWidget } from './components/TownHallWidget';
import { PetitionTrackerWidget } from './components/PetitionTrackerWidget';
import { ParliamentaryGazetteExporter } from './components/ParliamentaryGazetteExporter';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AgentQrVerificationModal } from './components/AgentQrVerificationModal';

export interface ConstituencyStats {
  projectsCount: string;
  billsCount: string;
  citizensCount: string;
  wardsCount: string;
}

const PORTAL_SNAPSHOT_STORAGE_KEY = 'danmaje_portal_snapshot_v1';

interface CachedPortalSnapshot {
  stats?: ConstituencyStats;
  translations?: Translations;
  projects?: Project[];
  legislative?: LegislativeRecord[];
  programs?: EmpowermentProgram[];
  news?: NewsArticle[];
  gallery?: GalleryItem[];
  savedAt?: string;
  lastLocalMutationAt?: string;
}

function readCachedPortalSnapshot(): CachedPortalSnapshot | null {
  try {
    const raw = window.localStorage.getItem(PORTAL_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPortalSnapshot;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function mergeById<T extends { id: string }>(primary?: T[], secondary?: T[], tertiary?: T[]): T[] | undefined {
  const map = new Map<string, T>();
  for (const list of [tertiary, secondary, primary]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
  }
  return map.size > 0 ? Array.from(map.values()) : undefined;
}

function writeCachedPortalSnapshot(snapshot: CachedPortalSnapshot): void {
  try {
    window.localStorage.setItem(
      PORTAL_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({ ...snapshot, savedAt: new Date().toISOString() })
    );
  } catch {
    // Ignore browser quota or private-mode storage restrictions
  }
  void persistentStorage
    .savePortalSnapshot({
      stats: snapshot.stats,
      translations: snapshot.translations as unknown as Record<string, unknown>,
      projects: snapshot.projects,
      legislative: snapshot.legislative,
      programs: snapshot.programs,
      news: snapshot.news,
      gallery: snapshot.gallery,
      lastLocalMutationAt: snapshot.lastLocalMutationAt,
    })
    .catch(() => undefined);
}

export default function App() {
  const urlParams = new URLSearchParams(window.location.search);
  const agentToken = urlParams.get('agent_token');
  const [qrVerifyParams, setQrVerifyParams] = useState<{ agentId?: string; token?: string } | null>(() => {
    const vAgent = urlParams.get('verify_agent');
    const vToken = urlParams.get('verify_token') || (vAgent ? urlParams.get('token') : null);
    if (vAgent || vToken) {
      return { agentId: vAgent || undefined, token: vToken || undefined };
    }
    return null;
  });

  const [currentTab, setCurrentTab] = useState('home');
  const [currentLang, setCurrentLang] = useState<Language>('en');
  const [adminOpen, setAdminOpen] = useState(false);
  const [targetProgramId, setTargetProgramId] = useState<string | null>(null);

  // Track genuine public visitor navigation events directly on backend
  useEffect(() => {
    if (!adminOpen) {
      recordPageView(currentTab);
    }
  }, [currentTab, adminOpen]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wantsAdmin =
      window.location.pathname.toLowerCase().includes('admin') ||
      window.location.hash.toLowerCase() === '#admin' ||
      params.get('admin') === '1' ||
      params.get('admin') === 'true';

    if (wantsAdmin) {
      setAdminOpen(true);
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const [initialCache] = useState<CachedPortalSnapshot | null>(() => readCachedPortalSnapshot());

  const [stats, setStats] = useState<ConstituencyStats>(() =>
    initialCache?.stats || {
      projectsCount: '24+',
      billsCount: '12+',
      citizensCount: '4,500+',
      wardsCount: '22'
    }
  );

  const [translations, setTranslations] = useState<Translations>(() =>
    initialCache?.translations ? { ...DEFAULT_TRANSLATIONS, ...initialCache.translations } : DEFAULT_TRANSLATIONS
  );

  useEffect(() => {
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = currentLang;
  }, [currentLang]);

  const [projects, setProjects] = useState<Project[]>(() =>
    Array.isArray(initialCache?.projects) ? initialCache.projects : INITIAL_PROJECTS
  );
  const [legislative, setLegislative] = useState<LegislativeRecord[]>(() =>
    Array.isArray(initialCache?.legislative) ? initialCache.legislative : INITIAL_LEGISLATIVE
  );
  const [programs, setPrograms] = useState<EmpowermentProgram[]>(() =>
    Array.isArray(initialCache?.programs) ? initialCache.programs : INITIAL_PROGRAMS
  );
  const [news, setNews] = useState<NewsArticle[]>(() =>
    Array.isArray(initialCache?.news) ? initialCache.news : INITIAL_NEWS
  );
  const [gallery, setGallery] = useState<GalleryItem[]>(() =>
    sanitizeGalleryList(Array.isArray(initialCache?.gallery) ? initialCache.gallery : INITIAL_GALLERY)
  );

  // Protected admin-only collections (hydrated strictly after authenticated admin sign-in)
  const [contacts, setContacts] = useState<ContactSubmission[]>([]);
  const [agents, setAgents] = useState<PollingUnitAgentLink[]>([]);
  const [electionReports, setElectionReports] = useState<ElectionReport[]>([]);
  const lastLocalMutationAtRef = useRef<string | undefined>(initialCache?.lastLocalMutationAt);

  useEffect(() => {
    void persistentStorage
      .loadPortalSnapshot()
      .then((snap) => {
        if (!snap) return;
        if (snap.lastLocalMutationAt) {
          lastLocalMutationAtRef.current = snap.lastLocalMutationAt;
        }
        if (snap.stats) setStats(snap.stats);
        if (snap.translations) setTranslations({ ...DEFAULT_TRANSLATIONS, ...(snap.translations as Translations) });
        if (Array.isArray(snap.projects) && snap.projects.length > 0) setProjects(snap.projects as Project[]);
        if (Array.isArray(snap.legislative) && snap.legislative.length > 0) setLegislative(snap.legislative as LegislativeRecord[]);
        if (Array.isArray(snap.programs) && snap.programs.length > 0) setPrograms(snap.programs as EmpowermentProgram[]);
        if (Array.isArray(snap.news) && snap.news.length > 0) setNews(snap.news as NewsArticle[]);
        if (Array.isArray(snap.gallery) && snap.gallery.length > 0) setGallery(sanitizeGalleryList(snap.gallery as GalleryItem[]));
      })
      .catch(() => undefined);
  }, []);

  const hydratePublicBootstrap = useCallback(async () => {
    try {
      const [serverRes, firestoreRes, idbSnap] = await Promise.all([
        fetchPublicPortalBootstrap().catch(() => undefined),
        fetchPublicPortalFromFirestore().catch(() => undefined),
        persistentStorage.loadPortalSnapshot().catch(() => null),
      ]);

      const localMutationAt = idbSnap?.lastLocalMutationAt || lastLocalMutationAtRef.current;
      if (localMutationAt) {
        lastLocalMutationAtRef.current = localMutationAt;
      }

      const rawTranslations =
        serverRes?.translations ||
        firestoreRes?.translations ||
        (idbSnap?.translations as Translations | undefined);
      const nextTranslations = rawTranslations ? { ...DEFAULT_TRANSLATIONS, ...rawTranslations } : undefined;
      const nextStats = serverRes?.stats || firestoreRes?.stats || idbSnap?.stats;

      const localProjects = idbSnap?.projects as Project[] | undefined;
      const localLeg = idbSnap?.legislative as LegislativeRecord[] | undefined;
      const localProg = idbSnap?.programs as EmpowermentProgram[] | undefined;
      const localNews = idbSnap?.news as NewsArticle[] | undefined;
      const localGallery = idbSnap?.gallery as GalleryItem[] | undefined;

      // Merge Firestore cloud records & local snapshot with live server response so cold serverless restarts never erase added records
      const preferLocalOverSeed = Boolean(localMutationAt);
      const mergedProjects = mergeById(
        preferLocalOverSeed ? localProjects : serverRes?.projects,
        firestoreRes?.projects,
        preferLocalOverSeed ? serverRes?.projects : undefined
      );
      const mergedLeg = mergeById(
        preferLocalOverSeed ? localLeg : serverRes?.legislative,
        firestoreRes?.legislative,
        preferLocalOverSeed ? serverRes?.legislative : undefined
      );
      const mergedProg = mergeById(
        preferLocalOverSeed ? localProg : serverRes?.programs,
        firestoreRes?.programs,
        preferLocalOverSeed ? serverRes?.programs : undefined
      );
      const mergedNews = mergeById(
        preferLocalOverSeed ? localNews : serverRes?.news,
        firestoreRes?.news,
        preferLocalOverSeed ? serverRes?.news : undefined
      );
      const rawGallery = mergeById(
        preferLocalOverSeed ? localGallery : serverRes?.gallery,
        firestoreRes?.gallery,
        preferLocalOverSeed ? serverRes?.gallery : undefined
      );
      const nextGallery = Array.isArray(rawGallery) ? sanitizeGalleryList(rawGallery) : undefined;

      if (nextStats) setStats(nextStats);
      if (nextTranslations) setTranslations(nextTranslations);
      if (Array.isArray(mergedProjects)) setProjects(mergedProjects);
      if (Array.isArray(mergedLeg)) setLegislative(mergedLeg);
      if (Array.isArray(mergedProg)) setPrograms(mergedProg);
      if (Array.isArray(mergedNews)) setNews(mergedNews);
      if (nextGallery) setGallery(nextGallery);

      writeCachedPortalSnapshot({
        stats: nextStats,
        translations: nextTranslations,
        projects: mergedProjects,
        legislative: mergedLeg,
        programs: mergedProg,
        news: mergedNews,
        gallery: nextGallery,
        lastLocalMutationAt: localMutationAt,
      });
    } catch {
      // Transient backend error: retain rendered/cached state without crashing
    }
  }, []);

  const isAgentPortalRoute =
    Boolean(agentToken) ||
    urlParams.get('portal') === 'agent' ||
    urlParams.get('agent') === 'true' ||
    window.location.pathname.includes('agent');

  // Synchronize public portal datasets from server storage on mount, focus/visibility, and every 20s across Android & laptop
  useEffect(() => {
    if (adminOpen || isAgentPortalRoute) return;
    void hydratePublicBootstrap();

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void hydratePublicBootstrap();
      }
    }, 20000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void hydratePublicBootstrap();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('online', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('online', handleVisibilityOrFocus);
    };
  }, [adminOpen, isAgentPortalRoute, hydratePublicBootstrap]);

  if (isAgentPortalRoute) {
    return (
      <AgentElectionPortal
        initialToken={agentToken || ''}
        currentLang={currentLang}
        translations={translations}
        onBackToHome={() => {
          setCurrentTab('home');
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  return (
    <ErrorBoundary>
      <div className={`min-h-screen flex flex-col bg-[#FAF9F5] text-[#242824] selection:bg-[#C6A15B] selection:text-[#09291F] ${currentLang === 'ar' ? 'font-serif' : ''}`}>
        <OfflineIndicator />
        <Navbar
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          currentLang={currentLang}
          setCurrentLang={setCurrentLang}
          translations={translations}
          onOpenAdmin={() => setAdminOpen(true)}
        />

      <main className="flex-1">
        {currentTab === 'home' && (
          <Home
            setCurrentTab={setCurrentTab}
            projects={projects}
            news={news}
            programs={programs}
            legislative={legislative}
            gallery={gallery}
            stats={stats}
            currentLang={currentLang}
            translations={translations}
            onSelectProgram={(programId) => setTargetProgramId(programId)}
          />
        )}
        {(currentTab === 'biography' || currentTab === 'about') && (
          <BiographyPage 
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'projects' && (
          <ProjectsPage 
            projects={projects} 
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'legislative' && (
          <LegislativePage 
            legislative={legislative} 
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'empowerment' && (
          <EmpowermentPage 
            programs={programs} 
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
            targetProgramId={targetProgramId}
            onClearTargetProgram={() => setTargetProgramId(null)}
          />
        )}
        {currentTab === 'news' && (
          <NewsPage 
            news={news} 
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'gallery' && (
          <GalleryPage 
            gallery={gallery} 
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'contact' && (
          <ContactPage 
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'gis-map' && (
          <ConstituencyGISMap projects={projects} currentLang={currentLang} />
        )}
        {currentTab === 'townhall' && (
          <TownHallWidget currentLang={currentLang} />
        )}
        {currentTab === 'petitions' && (
          <PetitionTrackerWidget currentLang={currentLang} />
        )}
        {currentTab === 'gazette' && (
          <ParliamentaryGazetteExporter legislative={legislative} projects={projects} programs={programs} currentLang={currentLang} />
        )}
        {(currentTab === 'privacy' || currentTab === 'terms' || currentTab === 'accessibility') && (
          <LegalPage
            type={currentTab as 'privacy' | 'terms' | 'accessibility'}
            setCurrentTab={setCurrentTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
      </main>

      {!adminOpen && (
        <Footer
          setCurrentTab={setCurrentTab}
          currentLang={currentLang}
          translations={translations}
          onOpenAdmin={() => setAdminOpen(true)}
        />
      )}

      {adminOpen && (
        <AdminDashboard
          projects={projects}
          setProjects={setProjects}
          legislative={legislative}
          setLegislative={setLegislative}
          programs={programs}
          setPrograms={setPrograms}
          news={news}
          setNews={setNews}
          gallery={gallery}
          setGallery={setGallery}
          contacts={contacts}
          setContacts={setContacts}
          agents={agents}
          setAgents={setAgents}
          electionReports={electionReports}
          setElectionReports={setElectionReports}
          translations={translations}
          setTranslations={setTranslations}
          stats={stats}
          setStats={setStats}
          currentLang={currentLang}
          onClose={() => setAdminOpen(false)}
        />
      )}

      {qrVerifyParams && (
        <AgentQrVerificationModal
          agentId={qrVerifyParams.agentId}
          token={qrVerifyParams.token}
          onClose={() => {
            setQrVerifyParams(null);
            window.history.replaceState({}, '', '/');
          }}
        />
      )}
      </div>
    </ErrorBoundary>
  );
}
