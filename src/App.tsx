/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useState, useEffect, useCallback } from 'react';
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
import { Project, LegislativeRecord, EmpowermentProgram, NewsArticle, GalleryItem, ContactSubmission, PollingUnitAgentLink, ElectionReport } from './types';
import { Language, Translations, DEFAULT_TRANSLATIONS } from './utils/i18n';
import { sanitizeGalleryList } from './utils/youtube';
import { recordPageView } from './utils/analytics';
import { fetchPublicPortalBootstrap } from './utils/apiSync';
import { persistentStorage } from './utils/persistentStorage';
import { TownHallWidget } from './components/TownHallWidget';
import { PetitionTrackerWidget } from './components/PetitionTrackerWidget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { AgentQrVerificationModal } from './components/AgentQrVerificationModal';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { usePageSeo } from './utils/seo';

const AdminDashboard = lazy(() => import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AgentElectionPortal = lazy(() =>
  import('./components/AgentElectionPortal').then((m) => ({ default: m.AgentElectionPortal }))
);
const ParliamentaryGazetteExporter = lazy(() =>
  import('./components/ParliamentaryGazetteExporter').then((m) => ({ default: m.ParliamentaryGazetteExporter }))
);

export interface ConstituencyStats {
  projectsCount: string;
  billsCount: string;
  citizensCount: string;
  wardsCount: string;
}

function isRecoveryLocation(loc: Location): boolean {
  const searchParams = new URLSearchParams(loc.search);
  const resetToken = searchParams.get('reset_token') || '';
  if (resetToken.trim().length >= 10) return true;
  const hash = loc.hash;
  const hashParams = new URLSearchParams(hash.replace(/^#/, ''));
  return (
    hashParams.get('type') === 'recovery' ||
    Boolean(hashParams.get('access_token') && hash.includes('recovery')) ||
    Boolean(searchParams.get('error_code') === 'otp_expired' || hashParams.get('error_code') === 'otp_expired')
  );
}

const PUBLIC_PATH_TO_TAB: Record<string, string> = {
  '/biography': 'biography',
  '/about': 'biography',
  '/projects': 'projects',
  '/legislative': 'legislative',
  '/empowerment': 'empowerment',
  '/news': 'news',
  '/gallery': 'gallery',
  '/media': 'gallery',
  '/contact': 'contact',
  '/townhall': 'townhall',
  '/petitions': 'petitions',
  '/gazette': 'gazette',
  '/privacy': 'privacy',
  '/terms': 'terms',
  '/accessibility': 'accessibility',
};

const TAB_TO_PUBLIC_PATH: Record<string, string> = {
  home: '/',
  biography: '/biography',
  about: '/biography',
  projects: '/projects',
  legislative: '/legislative',
  empowerment: '/empowerment',
  news: '/news',
  gallery: '/gallery',
  contact: '/contact',
  townhall: '/townhall',
  petitions: '/petitions',
  gazette: '/gazette',
  privacy: '/privacy',
  terms: '/terms',
  accessibility: '/accessibility',
};

function resolveTabFromLocation(loc: Location): string {
  const params = new URLSearchParams(loc.search);
  const pathLower = loc.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (params.get('register') === 'agent' || params.get('mode') === 'register') {
    if (
      params.get('register') === 'agent' ||
      pathLower.startsWith('/agentportal') ||
      pathLower.includes('agent') ||
      params.get('portal') === 'agent'
    ) {
      return 'agent-register';
    }
  }
  if (
    isRecoveryLocation(loc) ||
    params.get('portal') === 'agent' ||
    params.get('agent') === 'true' ||
    pathLower === '/agentportal' ||
    pathLower.startsWith('/agentportal/') ||
    pathLower.includes('agent')
  ) {
    return 'agent-portal';
  }
  const queryTab = (params.get('tab') || '').trim().toLowerCase();
  if (queryTab && TAB_TO_PUBLIC_PATH[queryTab]) {
    return queryTab;
  }
  if (PUBLIC_PATH_TO_TAB[pathLower]) {
    return PUBLIC_PATH_TO_TAB[pathLower];
  }
  return 'home';
}

export default function App() {
  const urlParams = new URLSearchParams(window.location.search);
  const [qrVerifyParams, setQrVerifyParams] = useState<{
    agentId?: string;
    token?: string;
    sig?: string;
    exp?: string;
  } | null>(() => {
    const vAgent = urlParams.get('verify_agent');
    const vToken = urlParams.get('verify_token') || (vAgent ? urlParams.get('token') : null);
    const vSig = urlParams.get('sig');
    const vExp = urlParams.get('exp');
    if (vAgent || vToken) {
      return {
        agentId: vAgent || undefined,
        token: vToken || undefined,
        sig: vSig || undefined,
        exp: vExp || undefined,
      };
    }
    return null;
  });

  const isInitialRecoveryRoute = isRecoveryLocation(window.location);

  const [currentTab, setCurrentTab] = useState(() => resolveTabFromLocation(window.location));
  const [currentLang, setCurrentLang] = useState<Language>('en');
  const [adminOpen, setAdminOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [targetProgramId, setTargetProgramId] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  usePageSeo(currentTab);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const navigateTab = useCallback((nextTab: string) => {
    setCurrentTab(nextTab);
    if (nextTab === 'agent-portal') {
      const target = '/agentportal';
      if (window.location.pathname !== target || window.location.search) {
        window.history.pushState({ tab: nextTab }, '', target);
      }
      return;
    }
    if (nextTab === 'agent-register') {
      const target = '/agentportal?mode=register';
      if (`${window.location.pathname}${window.location.search}` !== target) {
        window.history.pushState({ tab: nextTab }, '', target);
      }
      return;
    }
    const targetPath = TAB_TO_PUBLIC_PATH[nextTab] || '/';
    if (window.location.pathname !== targetPath || window.location.search) {
      window.history.pushState({ tab: nextTab }, '', targetPath);
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setCurrentTab(resolveTabFromLocation(window.location));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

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

  const [stats, setStats] = useState<ConstituencyStats>({
    projectsCount: '0',
    billsCount: '0',
    citizensCount: '0',
    wardsCount: '20',
  });

  const [translations, setTranslations] = useState<Translations>(DEFAULT_TRANSLATIONS);

  useEffect(() => {
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = currentLang;
  }, [currentLang]);

  const [projects, setProjects] = useState<Project[]>([]);
  const [legislative, setLegislative] = useState<LegislativeRecord[]>([]);
  const [programs, setPrograms] = useState<EmpowermentProgram[]>([]);
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);

  // Protected admin-only collections (hydrated strictly after authenticated admin sign-in)
  const [contacts, setContacts] = useState<ContactSubmission[]>([]);
  const [agents, setAgents] = useState<PollingUnitAgentLink[]>([]);
  const [electionReports, setElectionReports] = useState<ElectionReport[]>([]);

  useEffect(() => {
    persistentStorage.purgeLegacyBrowserSnapshots();
  }, []);

  const hydratePublicBootstrap = useCallback(async () => {
    try {
      const serverRes = await fetchPublicPortalBootstrap();

      const nextTranslations = serverRes.translations
        ? { ...DEFAULT_TRANSLATIONS, ...serverRes.translations }
        : DEFAULT_TRANSLATIONS;
      const nextStats = serverRes.stats;
      const nextProjects = Array.isArray(serverRes.projects) ? serverRes.projects : [];
      const nextLeg = Array.isArray(serverRes.legislative) ? serverRes.legislative : [];
      const nextProg = Array.isArray(serverRes.programs) ? serverRes.programs : [];
      const nextNews = Array.isArray(serverRes.news) ? serverRes.news : [];
      const nextGallery = Array.isArray(serverRes.gallery) ? sanitizeGalleryList(serverRes.gallery) : [];

      setBootstrapError(null);
      if (nextStats) setStats(nextStats);
      setTranslations(nextTranslations);
      setProjects(nextProjects);
      setLegislative(nextLeg);
      setPrograms(nextProg);
      setNews(nextNews);
      setGallery(nextGallery);
    } catch (err: any) {
      setBootstrapError(
        err?.message || 'Unable to load live constituency records from the database server.'
      );
    }
  }, []);

  // Synchronize public portal datasets from server storage on mount, focus/visibility, and every 20s across Android & laptop
  useEffect(() => {
    if (adminOpen) return;
    void hydratePublicBootstrap();

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void hydratePublicBootstrap();
      }
    }, 120000);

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
  }, [adminOpen, hydratePublicBootstrap]);

  return (
    <ErrorBoundary>
      <div className={`min-h-screen flex flex-col bg-[#FAF9F5] text-[#242824] selection:bg-[#C6A15B] selection:text-[#09291F] ${currentLang === 'ar' ? 'font-serif' : ''}`}>
        <OfflineIndicator />
        <Navbar
          currentTab={currentTab}
          setCurrentTab={navigateTab}
          currentLang={currentLang}
          setCurrentLang={setCurrentLang}
          translations={translations}
          onOpenAdmin={() => setAdminOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
        />

      <main className="flex-1">
        {bootstrapError && (
          <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-6">
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs font-semibold">
              <span>{bootstrapError}</span>
              <button
                type="button"
                onClick={() => void hydratePublicBootstrap()}
                className="bg-rose-700 hover:bg-rose-800 text-white px-3 py-1.5 rounded-lg font-bold uppercase cursor-pointer"
              >
                Retry
              </button>
            </div>
          </div>
        )}
        {currentTab === 'home' && (
          <Home
            setCurrentTab={navigateTab}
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
            setCurrentTab={navigateTab}
            currentLang={currentLang}
            translations={translations}
            projectsCount={projects.length}
            billsCount={legislative.length}
          />
        )}
        {currentTab === 'projects' && (
          <ProjectsPage 
            projects={projects} 
            setCurrentTab={navigateTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'legislative' && (
          <LegislativePage 
            legislative={legislative} 
            setCurrentTab={navigateTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'empowerment' && (
          <EmpowermentPage 
            programs={programs} 
            setCurrentTab={navigateTab}
            currentLang={currentLang}
            translations={translations}
            targetProgramId={targetProgramId}
            onClearTargetProgram={() => setTargetProgramId(null)}
          />
        )}
        {currentTab === 'news' && (
          <NewsPage 
            news={news} 
            setCurrentTab={navigateTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
        {currentTab === 'gallery' && (
          <GalleryPage 
            gallery={gallery} 
            setCurrentTab={navigateTab}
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
        {currentTab === 'townhall' && (
          <TownHallWidget currentLang={currentLang} />
        )}
        {currentTab === 'petitions' && (
          <PetitionTrackerWidget currentLang={currentLang} />
        )}
        {currentTab === 'gazette' && (
          <Suspense fallback={<div className="py-12 text-center text-sm text-stone-500">Loading Gazette Exporter...</div>}>
            <ParliamentaryGazetteExporter legislative={legislative} projects={projects} programs={programs} currentLang={currentLang} />
          </Suspense>
        )}
        {(currentTab === 'agent-portal' || currentTab === 'agent-register') && (
          <Suspense fallback={<div className="py-12 text-center text-sm font-semibold text-[#103C2E]">Loading Election Agent Portal...</div>}>
            <AgentElectionPortal
              embedded
              initialMode={currentTab === 'agent-register' ? 'register' : isInitialRecoveryRoute ? 'recovery' : 'login'}
              currentLang={currentLang}
              translations={translations}
              onBackToHome={() => navigateTab('home')}
            />
          </Suspense>
        )}
        {(currentTab === 'privacy' || currentTab === 'terms' || currentTab === 'accessibility') && (
          <LegalPage
            type={currentTab as 'privacy' | 'terms' | 'accessibility'}
            setCurrentTab={navigateTab}
            currentLang={currentLang}
            translations={translations}
          />
        )}
      </main>

      {!adminOpen && (
        <Footer
          setCurrentTab={navigateTab}
          currentLang={currentLang}
          translations={translations}
          onOpenAdmin={() => setAdminOpen(true)}
          projectsCount={projects.length}
        />
      )}

      {adminOpen && (
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-[#FAF9F5] text-[#103C2E] text-sm font-semibold">Loading Admin Command Center...</div>}>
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
        </Suspense>
      )}

      {qrVerifyParams && (
        <AgentQrVerificationModal
          agentId={qrVerifyParams.agentId}
          token={qrVerifyParams.token}
          sig={qrVerifyParams.sig}
          exp={qrVerifyParams.exp}
          onClose={() => {
            setQrVerifyParams(null);
            window.history.replaceState({}, '', '/');
          }}
        />
      )}

      <GlobalSearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigate={navigateTab}
        projects={projects}
        legislative={legislative}
        programs={programs}
        news={news}
        gallery={gallery}
        currentLang={currentLang}
      />
      </div>
    </ErrorBoundary>
  );
}
