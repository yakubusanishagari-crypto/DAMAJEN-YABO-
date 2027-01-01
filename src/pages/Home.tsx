import React, { useState, useEffect } from 'react';
import { Project, NewsArticle, EmpowermentProgram, LegislativeRecord, GalleryItem } from '../types';
import { ConstituencyStats } from '../App';
import { YouTubeVideoTheater } from '../components/YouTubeVideoTheater';
import { 
  ArrowRight, CheckCircle, MapPin, Award, Users, BookOpen, Shield, 
  ChevronRight, HeartHandshake, Landmark, FileText, Calendar, Building2, 
  GraduationCap, Droplet, Clock, X, ExternalLink, Check, Copy, AlertCircle,
  ThumbsUp, MessageSquare, Eye, Play
} from 'lucide-react';
import { Language, t, Translations } from '../utils/i18n';
import { resolveMediaThumbnail, getYouTubeEmbedUrl, extractYouTubeId, YOUTUBE_PLACEHOLDER_THUMBNAIL } from '../utils/youtube';
import { fetchMediaEngagement, submitCitizenApplication, toggleMediaLike } from '../utils/apiSync';
import { PersistentImg, PersistentVideo } from '../components/PersistentMedia';

interface Props {
  setCurrentTab: (tab: string) => void;
  projects: Project[];
  news: NewsArticle[];
  programs: EmpowermentProgram[];
  legislative: LegislativeRecord[];
  gallery: GalleryItem[];
  stats: ConstituencyStats;
  currentLang: Language;
  translations: Translations;
  onSelectProgram?: (programId: string) => void;
}

export const Home: React.FC<Props> = ({ 
  setCurrentTab, 
  projects, 
  news, 
  programs, 
  legislative,
  gallery = [],
  stats, 
  currentLang, 
  translations,
  onSelectProgram,
}) => {
  // Modal states for rich homepage interactions
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [activeNews, setActiveNews] = useState<NewsArticle | null>(null);
  const [activeLegItem, setActiveLegItem] = useState<LegislativeRecord | null>(null);
  const [applyProgram, setApplyProgram] = useState<EmpowermentProgram | null>(null);
  const [activeVideoTheater, setActiveVideoTheater] = useState<GalleryItem | null>(null);

  // Dynamic featured video selected by admin or first available video
  const featuredVideo: GalleryItem | undefined = gallery.find(g => (g.type === 'video' || !!g.videoUrl) && g.showOnHomepage)
    || gallery.find(g => g.type === 'video' || !!g.videoUrl);

  const [isPlayingInline, setIsPlayingInline] = useState<boolean>(false);
  const [homepageVideoLiked, setHomepageVideoLiked] = useState<boolean>(false);
  const [homepageLikesCount, setHomepageLikesCount] = useState<number>(0);
  const [homepageViewsCount, setHomepageViewsCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    setIsPlayingInline(false);
    if (!featuredVideo?.id) {
      setHomepageVideoLiked(false);
      setHomepageViewsCount(0);
      setHomepageLikesCount(0);
      return;
    }
    try {
      setHomepageVideoLiked(sessionStorage.getItem(`danmaje_liked_${featuredVideo.id}`) === 'true');
    } catch {
      setHomepageVideoLiked(false);
    }

    fetchMediaEngagement(featuredVideo.id)
      .then((item) => {
        if (!active) return;
        setHomepageViewsCount(item.views);
        setHomepageLikesCount(item.likes);
      })
      .catch(() => {
        // Leave initial zeros if offline
      });

    return () => {
      active = false;
    };
  }, [featuredVideo?.id]);

  const toggleHomepageLike = async () => {
    if (!featuredVideo?.id) return;
    const action = homepageVideoLiked ? 'unlike' : 'like';
    try {
      const updated = await toggleMediaLike(featuredVideo.id, action);
      setHomepageVideoLiked(!homepageVideoLiked);
      setHomepageLikesCount(updated.likes);
      setHomepageViewsCount(updated.views);
      try {
        sessionStorage.setItem(`danmaje_liked_${featuredVideo.id}`, (!homepageVideoLiked).toString());
      } catch {
        // SessionStorage unavailable
      }
    } catch {
      // Non-fatal UI error
    }
  };

  // Application form state
  const [appFormData, setAppFormData] = useState({
    applicantName: '',
    email: '',
    phone: '',
    wardOrTown: '',
    qualifications: '',
    statement: ''
  });
  const [appSubmitting, setAppSubmitting] = useState(false);
  const [appReceipt, setAppReceipt] = useState<{ ref: string; title: string; date: string } | null>(null);
  const [appError, setAppError] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);

  // Filter for featured projects sector on home page
  const [projectSectorFilter, setProjectSectorFilter] = useState<string>('All');

  const sectorCategories = ['All', 'Water & Sanitation', 'Education', 'Roads & Infrastructure', 'Healthcare'];

  const filteredFeaturedProjects = projects.filter(p => {
    if (projectSectorFilter === 'All') return p.isFeatured || true;
    return p.category === projectSectorFilter;
  }).slice(0, 3);

  const latestNews = news.filter(n => n.showOnHomepage !== false).slice(0, 3);
  const featuredLegislative = legislative.slice(0, 2);
  const featuredPrograms = programs.slice(0, 2);

  const navigateTo = (tab: string) => {
    setCurrentTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleQuickApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyProgram) return;
    setAppSubmitting(true);
    setAppError('');

    const refCode = `DAN-EMP-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
    const newApp = {
      id: `app-${Date.now()}`,
      programId: applyProgram.id,
      programTitle: applyProgram.title,
      programCategory: applyProgram.category,
      referenceNumber: refCode,
      ...appFormData,
      date: new Date().toISOString().split('T')[0],
      status: 'SUBMITTED' as const,
      currentStage: 'SUBMITTED'
    };

    try {
      const savedRecord = await submitCitizenApplication(newApp);
      setAppReceipt({
        ref: savedRecord.referenceNumber || refCode,
        title: applyProgram.title,
        date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
      });
    } catch (err: any) {
      setAppError(err instanceof Error && err.message ? err.message : 'Unable to save application to backend server. Please try again.');
    } finally {
      setAppSubmitting(false);
    }
  };

  const handleCopyRef = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 2500);
  };

  return (
    <div className="space-y-8 sm:space-y-10 pb-8 sm:pb-10 overflow-x-clip">
      {/* 1. EDITORIAL MASTHEAD HERO */}
      <section className="relative overflow-hidden bg-[#09291F] text-white border-b border-[#C6A15B]/35">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.10),transparent_50%),radial-gradient(circle_at_bottom_left,rgba(16,185,129,0.08),transparent_45%)]"
        />
        <div className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14 lg:py-16 relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between gap-7 min-w-0">
            <div className="space-y-5">
              {/* Unboxed Official Masthead Kicker */}
              <div className="flex items-center gap-3">
                <img
                  src="/official_logo.png"
                  alt="Official Constituency Seal"
                  className="w-10 h-10 rounded-full object-contain border border-[#C6A15B]/60 bg-[#061B14] p-0.5 shrink-0"
                />
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.18em] text-[#D4AF37] truncate">
                    {t('heroWelcome', currentLang, translations)} · 10th National Assembly
                  </p>
                  <p className="text-xs text-stone-300/90 truncate">
                    {t('constituencyTitle', currentLang, translations)}
                  </p>
                </div>
              </div>

              <div className="pt-3 space-y-2 border-t border-white/15">
                <h1 className="font-serif text-4xl sm:text-5xl lg:text-[3.75rem] font-semibold tracking-tight text-white leading-[1.06] [text-wrap:balance]">
                  Hon. Umar Yusuf
                  <span className="block font-serif italic font-normal text-[#D4AF37] text-2xl sm:text-4xl lg:text-[2.75rem] mt-1.5">
                    Danmajen Yabo
                  </span>
                </h1>
              </div>

              <p className="text-xs sm:text-sm font-['JetBrains_Mono'] text-emerald-200/90 tracking-wide">
                {t('constituencySubtitle', currentLang, translations)} · 20 Official Wards
              </p>

              <p className="text-[15px] sm:text-base text-stone-200/95 leading-[1.75] font-light max-w-[60ch]">
                {t('heroDescription', currentLang, translations)}
              </p>
            </div>

            <div className="space-y-5">
              {/* Customized Institutional Hero Action Buttons */}
              <div className="flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => navigateTo('projects')}
                  className="group bg-gradient-to-r from-[#D4AF37] via-[#E2C25B] to-[#C6A15B] hover:from-[#E5C866] hover:to-[#D4AF37] text-[#09291F] font-['Manrope'] font-extrabold px-6 py-3 rounded-xl border border-[#F2DA82]/70 shadow-lg shadow-[#D4AF37]/20 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.98] inline-flex items-center justify-center gap-2.5 text-xs uppercase tracking-[0.09em] whitespace-nowrap cursor-pointer min-h-[46px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <span>{t('exploreProjects', currentLang, translations)}</span>
                  <ArrowRight className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('contact')}
                  className="group bg-[#14533D] hover:bg-[#1B6A4E] text-white font-['Manrope'] font-bold px-6 py-3 rounded-xl border border-[#C6A15B]/60 hover:border-[#D4AF37] shadow-md shadow-black/25 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.98] inline-flex items-center justify-center gap-2.5 text-xs uppercase tracking-[0.09em] whitespace-nowrap cursor-pointer min-h-[46px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
                >
                  <MessageSquare className="w-4 h-4 shrink-0 text-[#D4AF37]" />
                  <span>{t('contactOffice', currentLang, translations)}</span>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('about')}
                  className="group bg-[#FAF9F5] hover:bg-white text-[#09291F] font-['Manrope'] font-bold px-5 py-3 rounded-xl border border-white/80 hover:border-[#D4AF37] shadow-md shadow-black/20 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.98] inline-flex items-center justify-center gap-2 text-xs uppercase tracking-[0.09em] whitespace-nowrap cursor-pointer min-h-[46px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
                >
                  <BookOpen className="w-4 h-4 shrink-0 text-[#103C2E]" />
                  <span>{t('readFullBio', currentLang, translations)}</span>
                  <ChevronRight className="w-4 h-4 shrink-0 text-[#8C6D2B] transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-3 text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.12em] text-stone-300/80">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>Verified Federal Representation</span>
                </span>
                <span aria-hidden="true">·</span>
                <span>Yabo LGA (10) &amp; Shagari LGA (10)</span>
              </div>
            </div>
          </div>

          {/* Museum-Framed Official Portrait */}
          <div className="lg:col-span-5 flex flex-col justify-center">
            <figure className="relative w-full max-w-md mx-auto bg-[#061B14] border border-[#C6A15B]/45 p-2.5 sm:p-3">
              <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#0A261E]">
                <img
                  src="/portrait_danmaje_yabo_1792063283391.jpg"
                  alt="Hon. Umar Yusuf Danmajen Yabo - Member House of Representatives"
                  loading="eager"
                  decoding="sync"
                  className="w-full h-full object-cover object-top"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/official_representative.jpg';
                  }}
                />
              </div>
              <figcaption className="pt-3 pb-1 px-1 flex items-center justify-between gap-3 border-t border-[#C6A15B]/25 mt-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src="/official_logo.png"
                    alt="Constituency Seal"
                    loading="eager"
                    decoding="sync"
                    className="w-8 h-8 rounded-full border border-[#C6A15B]/50 p-0.5 bg-[#09291F] shrink-0 object-contain"
                  />
                  <div className="min-w-0">
                    <p className="font-serif text-sm text-white leading-tight truncate">Hon. Umar Yusuf</p>
                    <p className="text-[11px] font-['JetBrains_Mono'] text-[#D4AF37] truncate">Danmajen Yabo</p>
                  </div>
                </div>
                <span className="text-[10px] font-['JetBrains_Mono'] uppercase tracking-[0.12em] text-stone-300 text-right shrink-0">
                  Federal Rep.
                </span>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* 2. KEY FIGURES / IMPACT HIGHLIGHTS BAR */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-6 sm:mt-8 relative z-10">
        <div className="bg-white rounded-2xl shadow-sm border border-stone-200 border-t-2 border-t-[#C6A15B] p-6 sm:p-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-y-7 gap-x-4 sm:gap-8">
            {/* Stat 1: Projects */}
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="flex flex-col items-center text-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] rounded-xl p-2 transition-transform hover:-translate-y-0.5"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-stone-100 flex items-center justify-center mb-3 text-[#103C2E] group-hover:bg-[#103C2E]/10 transition-colors">
                <Landmark className="w-5 h-5 text-[#103C2E]" />
              </div>
              <div className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-stone-900 leading-none mb-2 tabular-nums">
                {stats.projectsCount}
              </div>
              <div className="text-xs sm:text-sm font-bold text-stone-800 leading-tight">
                {t('statsProjects', currentLang, translations)}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-500 mt-1 leading-snug">
                Water, education &amp; rural roads
              </p>
            </button>

            {/* Stat 2: Bills */}
            <button
              type="button"
              onClick={() => navigateTo('legislative')}
              className="flex flex-col items-center text-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] rounded-xl p-2 transition-transform hover:-translate-y-0.5"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-stone-100 flex items-center justify-center mb-3 text-[#103C2E] group-hover:bg-[#103C2E]/10 transition-colors">
                <Award className="w-5 h-5 text-[#103C2E]" />
              </div>
              <div className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-stone-900 leading-none mb-2 tabular-nums">
                {stats.billsCount}
              </div>
              <div className="text-xs sm:text-sm font-bold text-stone-800 leading-tight">
                {t('statsBills', currentLang, translations)}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-500 mt-1 leading-snug">
                In green chamber &amp; gazettes
              </p>
            </button>

            {/* Mobile divider between Row 1 and Row 2 */}
            <div className="col-span-2 border-t border-stone-100 -my-1 lg:hidden" />

            {/* Stat 3: Citizens */}
            <button
              type="button"
              onClick={() => navigateTo('empowerment')}
              className="flex flex-col items-center text-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] rounded-xl p-2 transition-transform hover:-translate-y-0.5"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-stone-100 flex items-center justify-center mb-3 text-[#103C2E] group-hover:bg-[#103C2E]/10 transition-colors">
                <Users className="w-5 h-5 text-[#103C2E]" />
              </div>
              <div className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-stone-900 leading-none mb-2 tabular-nums">
                {stats.citizensCount}
              </div>
              <div className="text-xs sm:text-sm font-bold text-stone-800 leading-tight">
                {t('statsCitizens', currentLang, translations)}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-500 mt-1 leading-snug">
                Farmers, youth &amp; women grant
              </p>
            </button>

            {/* Stat 4: Wards */}
            <button
              type="button"
              onClick={() => navigateTo('about')}
              className="flex flex-col items-center text-center group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] rounded-xl p-2 transition-transform hover:-translate-y-0.5"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-stone-100 flex items-center justify-center mb-3 text-[#103C2E] group-hover:bg-[#103C2E]/10 transition-colors">
                <MapPin className="w-5 h-5 text-[#103C2E]" />
              </div>
              <div className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-stone-900 leading-none mb-2 tabular-nums">
                {stats.wardsCount === '22' ? '20' : stats.wardsCount}
              </div>
              <div className="text-xs sm:text-sm font-bold text-stone-800 leading-tight">
                {t('statsWards', currentLang, translations)}
              </div>
              <p className="text-[11px] sm:text-xs text-stone-500 mt-1 leading-snug">
                Across Yabo &amp; Shagari LGAs
              </p>
            </button>
          </div>

          {/* Verification Tagline */}
          <div className="mt-7 pt-4 border-t border-stone-100 flex flex-col sm:flex-row items-center justify-between text-xs text-stone-500 gap-2">
            <span className="flex items-center gap-1.5 font-normal text-[11px] sm:text-xs text-stone-600">
              <Shield className="w-3.5 h-3.5 text-[#C6A15B]" />
              <span>Official Public Record • Direct Constituency Service</span>
            </span>
            <span className="text-[10px] sm:text-[11px] text-stone-400">
              Configurable via Authorized Administrator Settings
            </span>
          </div>
        </div>
      </section>

      {/* 3. ABOUT THE REPRESENTATIVE (HOMEPAGE SPOTLIGHT) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-white rounded-2xl p-5 sm:p-8 shadow-sm border border-stone-200 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
          <div className="lg:col-span-5 relative">
            <div className="aspect-[4/3] rounded-2xl overflow-hidden bg-stone-100 shadow-md border border-stone-200">
              <img
                src="/national_assembly_chamber_1792063300782.jpg"
                alt="National Assembly Representation"
                className="w-full h-full object-cover transition-transform duration-500 hover:scale-105"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = '/official_logo.png';
                }}
              />
            </div>
            <div className="absolute -bottom-4 -right-2 sm:-right-4 flex items-center gap-2.5 bg-[#103C2E] text-white px-4 py-2.5 rounded-xl shadow-xl border border-[#C6A15B]/50 text-xs font-semibold">
              <img src="/official_logo.png" alt="Official Seal" className="w-6 h-6 rounded-full object-contain border border-[#D4AF37]" />
              <div>
                <span className="block font-bold text-white leading-tight">Yabo/Shagari Constituency</span>
                <span className="text-[10px] text-[#D4AF37]">10th National Assembly</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#C6A15B]">
              <Shield className="w-3.5 h-3.5" />
              <span>{t('aboutBriefTitle', currentLang, translations)}</span>
            </div>
            
            <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold font-['Manrope'] text-[#103C2E] leading-snug">
              {t('aboutBriefSubtitle', currentLang, translations).toUpperCase()}
            </h2>

            <p className="text-sm sm:text-base text-stone-600 leading-relaxed font-normal">
              Hon. Umar Yusuf (Danmajen Yabo) represents Yabo and Shagari Federal Constituency in the House of Representatives of Nigeria. Guided by a leadership philosophy rooted in humility, accessibility, and purposeful service, his legislative agenda focuses on empowering farming families, rehabilitating grassroots educational infrastructure, expanding clean water supply, and advancing high-impact national bills.
            </p>

            {/* Core Leadership Pillars */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="bg-[#FAF9F5] p-3.5 rounded-xl border border-stone-200">
                <p className="text-xs font-bold text-[#103C2E]">Grassroots First</p>
                <p className="text-[11px] text-stone-500 mt-0.5">Continuous liaison across all 20 wards</p>
              </div>
              <div className="bg-[#FAF9F5] p-3.5 rounded-xl border border-stone-200">
                <p className="text-xs font-bold text-[#103C2E]">Agrarian Focus</p>
                <p className="text-[11px] text-stone-500 mt-0.5">Subsidized fertilizers & access roads</p>
              </div>
              <div className="bg-[#FAF9F5] p-3.5 rounded-xl border border-stone-200">
                <p className="text-xs font-bold text-[#103C2E]">Human Capital</p>
                <p className="text-[11px] text-stone-500 mt-0.5">STEM education & women co-ops</p>
              </div>
            </div>

            <div className="pt-3">
              <button
                onClick={() => navigateTo('about')}
                className="bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white font-bold px-7 py-3.5 rounded-xl text-xs sm:text-sm transition-all duration-200 shadow-md inline-flex items-center gap-2 border border-[#C6A15B]/30 cursor-pointer uppercase tracking-wider"
              >
                <span>{t('readFullBio', currentLang, translations).toUpperCase()}</span>
                <ArrowRight className="w-4 h-4 text-[#C6A15B]" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 4. AREAS OF IMPACT */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8">
        <div className="text-center max-w-2xl mx-auto mb-6 sm:mb-8 space-y-2">
          <span className="text-xs font-bold uppercase tracking-wider text-[#C6A15B]">
            {t('areasOfImpact', currentLang, translations)}
          </span>
          <h2 className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E]">
            {t('grassrootsTransformation', currentLang, translations).toUpperCase()}
          </h2>
          <p className="text-stone-600 text-sm sm:text-base">
            Focused interventions across vital development sectors touching every community.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {/* Card 1 */}
          <div className="bg-white p-8 rounded-2xl shadow-sm border border-stone-200 hover:border-[#C6A15B]/60 transition-all duration-300 flex flex-col justify-between group hover:shadow-md">
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[#103C2E]/10 text-[#103C2E] flex items-center justify-center font-bold group-hover:bg-[#103C2E] group-hover:text-[#C6A15B] transition-colors">
                <Award className="w-6 h-6" />
              </div>
              <h3 className="font-['Manrope'] font-bold text-xl text-[#103C2E]">
                Legislative Representation
              </h3>
              <p className="text-sm text-stone-600 leading-relaxed">
                Advocating robust agricultural development bills, basic education enhancements, and urgent motions for federal ecological intervention in gully erosion sites across Sokoto State.
              </p>
            </div>
            <div className="pt-6">
              <button
                onClick={() => navigateTo('legislative')}
                className="w-full bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white px-4 py-3 rounded-xl font-bold text-xs transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
              >
                <span>{t('impactCardLegBtn', currentLang, translations).toUpperCase()}</span>
                <ChevronRight className="w-4 h-4 text-[#C6A15B]" />
              </button>
            </div>
          </div>

          {/* Card 2 */}
          <div className="bg-white p-8 rounded-2xl shadow-sm border border-stone-200 hover:border-[#C6A15B]/60 transition-all duration-300 flex flex-col justify-between group hover:shadow-md">
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[#103C2E]/10 text-[#103C2E] flex items-center justify-center font-bold group-hover:bg-[#103C2E] group-hover:text-[#C6A15B] transition-colors">
                <Droplet className="w-6 h-6" />
              </div>
              <h3 className="font-['Manrope'] font-bold text-xl text-[#103C2E]">
                Constituency Infrastructure
              </h3>
              <p className="text-sm text-stone-600 leading-relaxed">
                Delivering high-capacity solar-powered water schemes, science laboratory upgrades in secondary schools, maternity clinic extensions, and agricultural farm road grading.
              </p>
            </div>
            <div className="pt-6">
              <button
                onClick={() => navigateTo('projects')}
                className="w-full bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white px-4 py-3 rounded-xl font-bold text-xs transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
              >
                <span>{t('impactCardInfraBtn', currentLang, translations).toUpperCase()}</span>
                <ChevronRight className="w-4 h-4 text-[#C6A15B]" />
              </button>
            </div>
          </div>

          {/* Card 3 */}
          <div className="bg-white p-8 rounded-2xl shadow-sm border border-stone-200 hover:border-[#C6A15B]/60 transition-all duration-300 flex flex-col justify-between group hover:shadow-md">
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[#103C2E]/10 text-[#103C2E] flex items-center justify-center font-bold group-hover:bg-[#103C2E] group-hover:text-[#C6A15B] transition-colors">
                <HeartHandshake className="w-6 h-6" />
              </div>
              <h3 className="font-['Manrope'] font-bold text-xl text-[#103C2E]">
                Empowerment & Welfare
              </h3>
              <p className="text-sm text-stone-600 leading-relaxed">
                Supporting smallholder farmers with dry-season fertilizer subsidies, empowering unemployed youth with ICT toolkits, and financing rural women micro-cooperatives.
              </p>
            </div>
            <div className="pt-6">
              <button
                onClick={() => navigateTo('empowerment')}
                className="w-full bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white px-4 py-3 rounded-xl font-bold text-xs transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
              >
                <span>{t('impactCardWelfareBtn', currentLang, translations).toUpperCase()}</span>
                <ChevronRight className="w-4 h-4 text-[#C6A15B]" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. FEATURED CONSTITUENCY PROJECTS */}
      <section className="bg-stone-50 py-10 sm:py-12 border-y border-stone-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-10">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-[#C6A15B]">
                Verified Deliverables
              </span>
              <h2 className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] mt-1">
                FEATURED CONSTITUENCY PROJECTS
              </h2>
              <p className="text-xs sm:text-sm text-stone-500 mt-1">
                Direct evidence of infrastructure, water, and human capacity projects across Yabo and Shagari.
              </p>
            </div>
            <button
              onClick={() => navigateTo('projects')}
              className="bg-[#C6A15B] hover:bg-[#b59048] active:scale-[0.98] text-[#09291F] font-bold px-7 py-3 rounded-xl text-xs sm:text-sm transition-all shadow flex items-center gap-2 cursor-pointer border border-[#C6A15B] uppercase tracking-wider"
            >
              <span>{t('viewAllProjects', currentLang, translations).toUpperCase()}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Quick Sector Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <span className="text-xs text-stone-500 font-semibold mr-1">Sector:</span>
            {sectorCategories.map(cat => (
              <button
                key={cat}
                onClick={() => setProjectSectorFilter(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer uppercase tracking-wider ${
                  projectSectorFilter === cat
                    ? 'bg-[#103C2E] text-white shadow-sm'
                    : 'bg-white text-stone-600 border border-stone-200 hover:bg-stone-100'
                }`}
              >
                {cat === 'All' ? 'ALL INTERVENTIONS' : cat.toUpperCase()}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {filteredFeaturedProjects.length === 0 ? (
              <div className="col-span-full bg-white rounded-2xl border border-stone-200 p-6 sm:p-8 text-center space-y-2 text-stone-500">
                <Building2 className="w-9 h-9 text-stone-300 mx-auto" />
                <p className="text-sm font-bold text-[#103C2E]">No constituency projects published yet.</p>
                <p className="text-xs text-stone-500">Verified infrastructure records will appear here once published.</p>
              </div>
            ) : (
              filteredFeaturedProjects.map((project) => (
                <div 
                  key={project.id} 
                  className="bg-white rounded-2xl overflow-hidden shadow-sm border border-stone-200 flex flex-col justify-between group hover:shadow-lg transition-all duration-300 hover:-translate-y-1"
                >
                  <div>
                    <div className="relative aspect-[16/10] overflow-hidden bg-stone-200">
                      <PersistentImg
                        src={project.images[0] || '/official_logo.png'}
                        alt={project.title}
                        fallbackSrc="/official_logo.png"
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                      />
                      <div className="absolute top-3 right-3">
                        <span className={`px-2.5 py-1 rounded-md text-xs font-bold shadow ${
                          project.status === 'Completed' ? 'bg-emerald-700 text-white' :
                          project.status === 'Ongoing' ? 'bg-amber-600 text-white' : 'bg-blue-600 text-white'
                        }`}>
                          {project.status}
                        </span>
                      </div>
                    </div>

                    <div className="p-6 space-y-3">
                      <div className="text-xs text-stone-500 flex items-center gap-1.5 font-medium">
                        <span className="text-[#103C2E] font-semibold">{project.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 text-[#C6A15B] shrink-0" /> {project.location}
                        </span>
                      </div>

                      <h3 className="font-['Manrope'] font-bold text-lg text-[#103C2E] line-clamp-2 leading-snug group-hover:text-[#C6A15B] transition-colors">
                        {project.title}
                      </h3>

                      <p className="text-xs text-stone-600 line-clamp-3 leading-relaxed">
                        {project.description}
                      </p>
                    </div>
                  </div>

                  <div className="px-6 pb-6 pt-2">
                    <button
                      onClick={() => setActiveProject(project)}
                      className="w-full bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white py-3 rounded-xl font-bold text-xs transition-all shadow-sm text-center flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
                    >
                      <span>{t('viewDetails', currentLang, translations).toUpperCase()}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-[#C6A15B]" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 6. LEGISLATIVE ACTIVITIES (HOMEPAGE SHOWCASE) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 space-y-8">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#C6A15B]">
              National Assembly Record
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] mt-1">
              {t('legislativeSectionTitle', currentLang, translations).toUpperCase()}
            </h2>
            <p className="text-xs sm:text-sm text-stone-500 mt-1 max-w-2xl">
              {t('legislativeSectionDesc', currentLang, translations)}
            </p>
          </div>
          <button
            onClick={() => navigateTo('legislative')}
            className="bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white font-bold px-7 py-3 rounded-xl text-xs sm:text-sm transition-all shadow flex items-center gap-2 cursor-pointer border border-[#C6A15B]/30 uppercase tracking-wider"
          >
            <span>{t('viewAllLegislative', currentLang, translations).toUpperCase()}</span>
            <ArrowRight className="w-4 h-4 text-[#C6A15B]" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {featuredLegislative.length === 0 ? (
            <div className="col-span-full bg-white rounded-2xl border border-stone-200 p-6 sm:p-8 text-center space-y-2 text-stone-500">
              <Landmark className="w-9 h-9 text-stone-300 mx-auto" />
              <p className="text-sm font-bold text-[#103C2E]">No legislative records published yet.</p>
              <p className="text-xs text-stone-500">Bills, motions, and committee activities will appear here once published.</p>
            </div>
          ) : (
            featuredLegislative.map((item) => (
              <div key={item.id} className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-stone-200 flex flex-col justify-between space-y-4 hover:border-[#C6A15B]/50 transition-all hover:shadow-md">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-stone-500 font-semibold">
                    <span className="text-[#103C2E] bg-stone-100 px-2 py-0.5 rounded font-bold">{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700 font-bold">{item.status}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.date}</span>
                  </div>
                  <h3 className="font-['Manrope'] font-bold text-lg text-[#103C2E] leading-snug">
                    {item.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-600 leading-relaxed">
                    {item.description}
                  </p>
                </div>

                <div className="pt-2">
                  <button
                    onClick={() => setActiveLegItem(item)}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 bg-emerald-50 hover:bg-[#103C2E] text-[#103C2E] hover:text-white border border-emerald-300 hover:border-[#103C2E] px-4 py-2 rounded-xl font-bold text-xs shadow-xs transition-all uppercase tracking-wider cursor-pointer"
                  >
                    <span>TRACK BILL PROGRESS & GAZETTE</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 6B. FEATURED VIDEO & PARLIAMENTARY BROADCAST */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8">
        {featuredVideo ? (
          <div className="bg-gradient-to-br from-[#072118] via-[#0E3529] to-[#0A261E] rounded-2xl p-5 sm:p-8 text-white border border-emerald-500/40 shadow-lg relative overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="absolute right-0 bottom-0 w-80 h-80 bg-emerald-600/10 rounded-full blur-3xl pointer-events-none"></div>

            <div className="lg:col-span-6 space-y-4 relative z-10">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-900/60 border border-emerald-500/40 text-xs font-semibold text-emerald-200 uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0"></span>
                <span>Official Video Dispatch • {featuredVideo.category || 'Plenary Session'}</span>
              </div>

              <h2 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold font-['Manrope'] leading-tight">
                {featuredVideo.youtubeTitle || featuredVideo.title}
              </h2>

              <p className="text-stone-300 text-xs sm:text-sm leading-relaxed font-light">
                {featuredVideo.description || 'Watch plenary speeches, constituency inspections, and official debates by Hon. Umar Yusuf (Danmajen Yabo).'}
              </p>

              <div className="pt-2 flex flex-wrap gap-3 items-center">
                <button
                  onClick={() => {
                    setActiveVideoTheater(featuredVideo);
                  }}
                  className="bg-white hover:bg-emerald-50 active:scale-[0.98] text-[#09291F] font-extrabold px-6 py-3 rounded-xl shadow-lg transition-all flex items-center gap-2 text-xs sm:text-sm cursor-pointer border border-emerald-400 uppercase tracking-wider"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>WATCH WITH COMMENTS & REACTIONS</span>
                </button>

                <button
                  onClick={() => navigateTo('gallery')}
                  className="bg-[#0A261E] hover:bg-[#103C2E] active:scale-[0.98] text-[#D4AF37] font-bold px-6 py-3 rounded-xl transition-all flex items-center gap-2 text-xs sm:text-sm cursor-pointer border border-[#C6A15B]/50 shadow-md uppercase tracking-wider"
                >
                  <span>{t('media', currentLang, translations).toUpperCase()}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Embedded Video Player */}
            <div className="lg:col-span-6 relative z-10 space-y-3">
              <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden shadow-2xl border-2 border-[#C6A15B]/50 bg-black relative group">
                {isPlayingInline && featuredVideo.videoUrl ? (
                  extractYouTubeId(featuredVideo.videoUrl) ? (
                    <iframe
                      src={getYouTubeEmbedUrl(featuredVideo.videoUrl, true)}
                      title={featuredVideo.youtubeTitle || featuredVideo.title}
                      className="w-full h-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    ></iframe>
                  ) : (
                    <PersistentVideo
                      src={featuredVideo.videoUrl}
                      poster={resolveMediaThumbnail(featuredVideo)}
                      controls
                      autoPlay
                      playsInline
                      className="w-full h-full object-contain bg-black"
                    />
                  )
                ) : (
                  <div
                    onClick={() => setIsPlayingInline(true)}
                    className="relative w-full h-full cursor-pointer overflow-hidden group select-none"
                    title="Click to play video"
                  >
                    <PersistentImg
                      src={resolveMediaThumbnail(featuredVideo)}
                      alt={featuredVideo.title}
                      fallbackSrc={YOUTUBE_PLACEHOLDER_THUMBNAIL}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                    />

                    {/* High Visibility Play Overlay */}
                    <div className="absolute inset-0 bg-black/40 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                      <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-tr from-[#C6A15B] to-[#F3DB92] text-[#09291F] flex items-center justify-center shadow-2xl group-hover:scale-110 transition-transform duration-300 border-4 border-white/90">
                        <Play className="w-8 h-8 sm:w-9 sm:h-9 fill-current ml-1" />
                      </div>
                    </div>

                    {/* Video Caption Overlay */}
                    <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent p-4 flex items-center justify-between">
                      <div className="min-w-0 pr-3">
                        <p className="text-white font-bold text-xs sm:text-sm truncate">
                          {featuredVideo.youtubeTitle || featuredVideo.title}
                        </p>
                        <span className="text-[11px] text-[#D4AF37] font-semibold flex items-center gap-1">
                          <Play className="w-3 h-3 fill-current" /> Click to Play Now
                        </span>
                      </div>
                      <span className="bg-[#103C2E]/90 text-[#D4AF37] border border-[#C6A15B]/30 px-2.5 py-1 rounded text-[10px] font-bold shrink-0">
                        Official HD
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Interaction Toolbar */}
              <div className="bg-[#051C14]/90 backdrop-blur-md rounded-xl p-3 border border-[#C6A15B]/30 flex flex-wrap items-center justify-between gap-2 shadow-inner">
                <div className="flex items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5 text-stone-300 font-medium">
                    <Eye className="w-4 h-4 text-[#D4AF37]" />
                    <span>{homepageViewsCount.toLocaleString()} views</span>
                  </div>

                  <div className="w-1 h-1 rounded-full bg-stone-600"></div>

                  <button
                    onClick={toggleHomepageLike}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border shadow-sm ${
                      homepageVideoLiked
                        ? 'bg-[#D4AF37] text-[#09291F] border-[#E5C16C] shadow-md'
                        : 'bg-[#0A261E] hover:bg-[#103C2E] text-stone-100 border-[#C6A15B]/40'
                    }`}
                    title="Like this video"
                  >
                    <ThumbsUp className={`w-3.5 h-3.5 ${homepageVideoLiked ? 'fill-current' : ''}`} />
                    <span>{homepageLikesCount}</span>
                  </button>

                  <button
                    onClick={() => {
                      setActiveVideoTheater(featuredVideo);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-[#0A261E] hover:bg-[#103C2E] text-[#D4AF37] border border-[#C6A15B]/50 transition cursor-pointer shadow-sm uppercase tracking-wider"
                    title="View and post comments"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-[#C6A15B]" />
                    <span>CITIZEN REACTIONS</span>
                  </button>
                </div>

                <button
                  onClick={() => {
                    setActiveVideoTheater(featuredVideo);
                  }}
                  className="text-[11px] font-bold text-[#D4AF37] hover:underline flex items-center gap-1 cursor-pointer uppercase tracking-wider"
                >
                  <span>FULL INTERACTIVE DISCUSSION</span>
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-gradient-to-br from-[#072118] via-[#0E3529] to-[#0A261E] rounded-2xl p-5 sm:p-7 text-white border border-emerald-500/40 shadow-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">
                Official Video Dispatch
              </span>
              <h2 className="text-xl sm:text-2xl font-extrabold font-['Manrope']">
                No broadcast videos published yet.
              </h2>
              <p className="text-stone-300 text-xs sm:text-sm font-light">
                Verified parliamentary speeches and constituency broadcast recordings will appear here once published.
              </p>
            </div>
            <button
              onClick={() => navigateTo('gallery')}
              className="bg-[#0A261E] hover:bg-[#103C2E] text-[#D4AF37] font-bold px-6 py-3 rounded-xl transition-all flex items-center gap-2 text-xs sm:text-sm cursor-pointer border border-[#C6A15B]/50 uppercase tracking-wider shrink-0"
            >
              <span>{t('media', currentLang, translations).toUpperCase()}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* 7. EMPOWERMENT AND COMMUNITY PROGRAMMES */}
      <section className="bg-gradient-to-br from-[#103C2E]/5 to-[#103C2E]/10 py-10 sm:py-12 border-y border-[#C6A15B]/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 space-y-8">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-[#C6A15B]">
                Grassroots Opportunities
              </span>
              <h2 className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] mt-1">
                {t('empowermentSectionTitle', currentLang, translations).toUpperCase()}
              </h2>
              <p className="text-xs sm:text-sm text-stone-600 mt-1 max-w-2xl">
                {t('empowermentSectionDesc', currentLang, translations)}
              </p>
            </div>
            <button
              onClick={() => navigateTo('empowerment')}
              className="bg-[#C6A15B] hover:bg-[#b59048] active:scale-[0.98] text-[#09291F] font-bold px-7 py-3 rounded-xl text-xs sm:text-sm transition-all shadow flex items-center gap-2 cursor-pointer border border-[#C6A15B] uppercase tracking-wider"
            >
              <span>{t('viewAllEmpowerment', currentLang, translations).toUpperCase()}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {featuredPrograms.length === 0 ? (
              <div className="col-span-full bg-white rounded-2xl border border-stone-200 p-6 sm:p-8 text-center space-y-2 text-stone-500">
                <HeartHandshake className="w-9 h-9 text-stone-300 mx-auto" />
                <p className="text-sm font-bold text-[#103C2E]">No empowerment programmes open yet.</p>
                <p className="text-xs text-stone-500">Community grants, training tracks, and support initiatives will appear here once published.</p>
              </div>
            ) : (
              featuredPrograms.map((prog) => (
                <div key={prog.id} className="bg-white rounded-2xl shadow-sm border border-stone-200 overflow-hidden flex flex-col justify-between hover:shadow-md transition">
                  {prog.imageUrl && (
                    <div className="aspect-[16/9] w-full bg-stone-100 overflow-hidden border-b border-stone-200">
                      <PersistentImg
                        src={prog.imageUrl}
                        alt={prog.title}
                        fallbackSrc="/official_logo.png"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-xs text-stone-500 font-semibold">
                        <span className="bg-[#103C2E]/10 text-[#103C2E] px-2.5 py-0.5 rounded font-bold">{prog.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-700 font-bold">{prog.status}</span>
                        <span aria-hidden="true">·</span>
                        <span>Deadline: {prog.deadline}</span>
                      </div>
                      <h3 className="font-['Manrope'] font-bold text-lg text-[#103C2E] leading-snug">
                        {prog.title}
                      </h3>
                      <p className="text-xs sm:text-sm text-stone-600 leading-relaxed">
                        {prog.description}
                      </p>
                      <p className="text-xs text-[#103C2E] font-medium">
                        Target Beneficiaries: <strong>{prog.targetBeneficiaries}</strong>
                      </p>
                    </div>

                    <div className="pt-3">
                      <button
                        onClick={() => {
                          onSelectProgram?.(prog.id);
                          navigateTo('empowerment');
                        }}
                        className="w-full bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-[#D4AF37] hover:text-white border border-[#C6A15B]/50 px-6 py-3.5 rounded-xl font-black text-xs transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider"
                        title="View full guidelines and apply on empowerment portal"
                      >
                        <span>
                          {currentLang === 'ha' 
                            ? "DUBA KA'IDOJI" 
                            : currentLang === 'ar' 
                            ? 'عرض الشروط والإرشادات' 
                            : 'VIEW GUIDANCE'}
                        </span>
                        <ArrowRight className="w-4 h-4 text-[#C6A15B]" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 8. LATEST NEWS AND PRESS RELEASES */}
      <section className="max-w-7xl mx-auto px-4 sm:px-8 space-y-8">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#C6A15B]">
              Editorial Desk
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold font-['Manrope'] text-[#103C2E] mt-1">
              LATEST NEWS & OFFICIAL ANNOUNCEMENTS
            </h2>
          </div>
          <button
            onClick={() => navigateTo('news')}
            className="bg-[#103C2E] hover:bg-[#09291F] active:scale-[0.98] text-white font-bold px-7 py-3 rounded-xl text-xs sm:text-sm transition-all shadow flex items-center gap-2 cursor-pointer border border-[#C6A15B]/30 uppercase tracking-wider"
          >
            <span>VIEW ALL NEWS</span>
            <ArrowRight className="w-4 h-4 text-[#C6A15B]" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {latestNews.length === 0 ? (
            <div className="col-span-full bg-white rounded-2xl border border-stone-200 p-6 sm:p-8 text-center space-y-2 text-stone-500">
              <FileText className="w-9 h-9 text-stone-300 mx-auto" />
              <p className="text-sm font-bold text-[#103C2E]">No news articles published yet.</p>
              <p className="text-xs text-stone-500">Official constituency announcements and press releases will appear here once published.</p>
            </div>
          ) : (
            latestNews.map((article) => (
              <div 
                key={article.id} 
                className="bg-white rounded-2xl overflow-hidden shadow-sm border border-stone-200 flex flex-col justify-between group hover:shadow-md transition-shadow"
              >
                <div>
                  <div className="relative aspect-[16/10] overflow-hidden bg-stone-200">
                    <PersistentImg
                      src={resolveMediaThumbnail(article)}
                      alt={article.title}
                      fallbackSrc="/official_logo.png"
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                    />
                    <div className="absolute top-3 left-3">
                      <span className="bg-[#103C2E] text-white px-2.5 py-1 rounded text-xs font-bold shadow">
                        {article.category}
                      </span>
                    </div>
                    {article.videoUrl && (
                      <div className="absolute inset-0 bg-black/30 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                        <div className="w-12 h-12 rounded-full bg-[#C6A15B] text-[#09291F] flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-6 space-y-2.5">
                    <p className="text-xs text-stone-500 font-medium">
                      {article.date} · By {article.author}
                    </p>
                    <h3 className="font-['Manrope'] font-bold text-base text-[#103C2E] line-clamp-2 leading-snug group-hover:text-[#C6A15B] transition-colors">
                      {article.title}
                    </h3>
                    <p className="text-xs text-stone-600 line-clamp-3 leading-relaxed">
                      {article.excerpt}
                    </p>
                  </div>
                </div>

                <div className="px-6 pb-6 pt-2">
                  <button
                    onClick={() => setActiveNews(article)}
                    className="w-full bg-gradient-to-r from-[#103C2E] to-[#0A261E] hover:from-[#09291F] hover:to-[#061D16] text-white py-3 rounded-xl font-bold text-xs transition-all shadow-md text-center flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider border border-emerald-500/40"
                  >
                    <span>{t('readMore', currentLang, translations).toUpperCase()}</span>
                    <ChevronRight className="w-3.5 h-3.5 text-emerald-300" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 9. CITIZEN ENGAGEMENT AND ENQUIRY */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="bg-gradient-to-r from-[#072118] via-[#0E3529] to-[#0A261E] text-white rounded-2xl p-5 sm:p-8 relative overflow-hidden shadow-lg border border-emerald-500/30">
          <div className="relative z-10 max-w-2xl space-y-3">
            <span className="inline-block bg-emerald-700/80 text-white text-xs font-bold px-3 py-1 rounded-md border border-emerald-400/50 uppercase tracking-wider">
              CONSTITUENCY LIAISON DESK
            </span>
            <h2 className="text-xl sm:text-3xl font-extrabold font-['Manrope'] tracking-tight">
              {t('citizenEngagementTitle', currentLang, translations)}
            </h2>
            <p className="text-white/85 text-sm sm:text-base leading-relaxed font-light">
              {t('citizenEngagementDesc', currentLang, translations)}
            </p>
            <div className="pt-2 flex flex-wrap gap-3">
              <button
                onClick={() => navigateTo('contact')}
                className="bg-white hover:bg-emerald-50 active:scale-[0.98] text-[#09291F] font-extrabold px-5 sm:px-7 py-3 rounded-xl shadow-md transition-all text-xs sm:text-sm border border-emerald-400 cursor-pointer uppercase tracking-wider"
              >
                <span>{t('submitEnquiryBtn', currentLang, translations).toUpperCase()}</span>
              </button>
              <button
                onClick={() => navigateTo('empowerment')}
                className="bg-[#0B3B2C] hover:bg-[#07241A] active:scale-[0.98] text-white font-extrabold px-5 sm:px-7 py-3 rounded-xl shadow-md transition-all text-xs sm:text-sm border border-emerald-400/50 cursor-pointer uppercase tracking-wider"
              >
                <span>{t('applyEmpowermentBtn', currentLang, translations).toUpperCase()}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* --- HOMEPAGE MODALS FOR SEAMLESS REAL FUNCTIONALITY --- */}

      {/* A. PROJECT QUICK-VIEW — FULL SCREEN */}
      {activeProject && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider block">
                  {activeProject.category} · {activeProject.status}
                </span>
                <h3 className="font-['Manrope'] font-bold text-lg sm:text-2xl text-white truncate">
                  {activeProject.title}
                </h3>
              </div>
              <button
                onClick={() => setActiveProject(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close project view"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">
            <div className="max-w-4xl mx-auto w-full space-y-6">
              <div className="relative aspect-[16/9] bg-stone-100 rounded-2xl overflow-hidden shadow-md">
                <PersistentImg
                  src={activeProject.images[0]}
                  alt={activeProject.title}
                  fallbackSrc="/official_logo.png"
                  className="w-full h-full object-cover"
                />
                <div className="absolute bottom-4 left-4">
                  <span className={`px-3 py-1 rounded-md text-xs font-bold shadow text-white ${
                    activeProject.status === 'Completed' ? 'bg-emerald-700' :
                    activeProject.status === 'Ongoing' ? 'bg-amber-600' : 'bg-blue-600'
                  }`}>
                    {activeProject.status}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 font-semibold">
                <span className="text-[#103C2E]">{activeProject.category}</span>
                <span aria-hidden="true">·</span>
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#C6A15B]" /> {activeProject.location}
                </span>
              </div>

              <p className="text-sm sm:text-base text-stone-700 leading-relaxed bg-white p-5 sm:p-6 rounded-2xl border border-stone-200">
                {activeProject.description}
              </p>

              {/* Project Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="bg-white p-4 rounded-xl border border-stone-200">
                  <span className="text-stone-400 font-semibold block">Commencement Date</span>
                  <span className="font-bold text-[#103C2E] text-sm">{activeProject.startDate}</span>
                </div>
                {activeProject.contractor && (
                  <div className="bg-white p-4 rounded-xl border border-stone-200">
                    <span className="text-stone-400 font-semibold block">Supervising Contractor</span>
                    <span className="font-bold text-[#103C2E] text-sm">{activeProject.contractor}</span>
                  </div>
                )}
              </div>

              {/* Milestones / Updates */}
              {activeProject.updates && activeProject.updates.length > 0 && (
                <div className="space-y-3 pt-2">
                  <h4 className="font-bold text-sm text-[#103C2E] flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-[#C6A15B]" />
                    Verified Project Milestones
                  </h4>
                  <div className="space-y-2.5">
                    {activeProject.updates.map((u) => (
                      <div key={u.id} className="p-4 bg-white rounded-xl border border-stone-200 text-xs">
                        <div className="flex justify-between items-center text-stone-500 font-semibold mb-1">
                          <span>{u.title}</span>
                          <span>{u.date}</span>
                        </div>
                        <p className="text-stone-700 leading-relaxed">{u.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
            <div className="max-w-4xl mx-auto w-full flex flex-wrap justify-between items-center gap-3">
              <button
                onClick={() => {
                  setActiveProject(null);
                  navigateTo('projects');
                }}
                className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] px-4 py-2.5 rounded-xl font-bold text-xs shadow-xs transition flex items-center gap-1.5 cursor-pointer uppercase tracking-wider border border-[#E5C16C] min-h-[42px]"
              >
                <span>VIEW FULL PROJECTS DIRECTORY</span>
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => setActiveProject(null)}
                className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer uppercase tracking-wider min-h-[42px]"
              >
                CLOSE PREVIEW
              </button>
            </div>
          </div>
        </div>
      )}

      {/* B. NEWS ARTICLE READER — FULL SCREEN */}
      {activeNews && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider block">
                  {activeNews.category} · {activeNews.date}
                </span>
                <h3 className="font-['Manrope'] font-bold text-lg sm:text-xl text-white truncate">
                  {activeNews.title}
                </h3>
              </div>
              <button
                onClick={() => setActiveNews(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close article"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">
            <div className="max-w-4xl mx-auto w-full space-y-6">
              <div className="relative aspect-[16/9] bg-stone-100 rounded-2xl overflow-hidden shadow-md">
                <PersistentImg
                  src={activeNews.imageUrl}
                  alt={activeNews.title}
                  fallbackSrc="/official_logo.png"
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="max-w-3xl mx-auto space-y-4">
                <p className="text-xs text-stone-500 font-semibold">
                  {activeNews.category} · Published {activeNews.date} · By {activeNews.author}
                </p>

                <h2 className="font-['Manrope'] font-bold text-2xl sm:text-3xl text-[#103C2E]">
                  {activeNews.title}
                </h2>

                <div className="text-sm sm:text-base text-stone-700 leading-relaxed space-y-4 bg-white p-4 sm:p-6 rounded-2xl border border-stone-200">
                  {activeNews.content.split('\n\n').map((paragraph, idx) => (
                    <p key={idx}>{paragraph}</p>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
            <div className="max-w-4xl mx-auto w-full flex flex-wrap justify-between items-center gap-3">
              <button
                onClick={() => {
                  setActiveNews(null);
                  navigateTo('news');
                }}
                className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] px-4 py-2.5 rounded-xl font-bold text-xs shadow-xs transition flex items-center gap-1.5 cursor-pointer uppercase tracking-wider border border-[#E5C16C] min-h-[42px]"
              >
                <span>VIEW NEWS & PRESS HUB</span>
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => setActiveNews(null)}
                className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer uppercase tracking-wider min-h-[42px]"
              >
                CLOSE ARTICLE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* C. LEGISLATIVE DETAILS — FULL SCREEN */}
      {activeLegItem && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-5xl mx-auto w-full flex justify-between items-center gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider block">
                  National Assembly Gazette Record
                </span>
                <h3 className="font-['Manrope'] font-bold text-lg sm:text-2xl mt-0.5 truncate">
                  {activeLegItem.title}
                </h3>
                <p className="text-xs text-white/80 mt-0.5">
                  Sponsored by Hon. Umar Yusuf (Danmajen Yabo)
                </p>
              </div>
              <button
                onClick={() => setActiveLegItem(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close legislative record"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">
            <div className="max-w-4xl mx-auto w-full space-y-6">
              <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                <span className="font-bold text-[#103C2E]">{activeLegItem.category}</span>
                <span>·</span>
                <span className="font-bold text-emerald-700">{activeLegItem.status}</span>
                <span>·</span>
                <span>Introduced: {activeLegItem.date}</span>
              </div>

              <div className="space-y-2 bg-white p-6 rounded-2xl border border-stone-200">
                <h4 className="font-bold text-xs uppercase tracking-wider text-stone-400">Legislative Purpose & Scope</h4>
                <p className="text-sm sm:text-base text-stone-700 leading-relaxed">
                  {activeLegItem.description}
                </p>
              </div>

              {activeLegItem.coSponsors && (
                <div className="space-y-1 bg-white p-5 rounded-2xl border border-stone-200 text-xs">
                  <span className="font-bold text-[#103C2E] block">Parliamentary Co-Sponsors:</span>
                  <p className="text-stone-600">{activeLegItem.coSponsors.join(', ')}</p>
                </div>
              )}
            </div>
          </div>

          <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
            <div className="max-w-4xl mx-auto w-full flex flex-wrap justify-between items-center gap-3">
              <button
                onClick={() => {
                  setActiveLegItem(null);
                  navigateTo('legislative');
                }}
                className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] px-4 py-2.5 rounded-xl font-bold text-xs shadow-xs transition flex items-center gap-1.5 cursor-pointer uppercase tracking-wider border border-[#E5C16C] min-h-[42px]"
              >
                <span>FULL LEGISLATIVE TRACKER</span>
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => setActiveLegItem(null)}
                className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs transition cursor-pointer uppercase tracking-wider min-h-[42px]"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* D. QUICK EMPOWERMENT APPLICATION — FULL SCREEN */}
      {applyProgram && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-4xl mx-auto w-full flex justify-between items-center gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider block">
                  Constituency Empowerment Application
                </span>
                <h3 className="font-['Manrope'] font-bold text-lg sm:text-xl mt-0.5 truncate">
                  {applyProgram.title}
                </h3>
              </div>
              <button
                onClick={() => setApplyProgram(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close application form"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">
            <div className="max-w-3xl mx-auto w-full bg-white rounded-2xl border border-stone-200 p-5 sm:p-8 shadow-sm">
              {appReceipt ? (
                <div className="space-y-5 text-center py-4">
                  <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto shadow-sm">
                    <CheckCircle className="w-9 h-9" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="font-['Manrope'] font-bold text-2xl text-[#103C2E]">Application Submitted!</h4>
                    <p className="text-xs text-stone-600">Your application has been logged into the constituency database.</p>
                  </div>

                  <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200 text-left space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-stone-500 font-semibold">Tracking Code:</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-base text-[#103C2E] bg-white px-2.5 py-1 rounded border border-stone-200">
                          {appReceipt.ref}
                        </span>
                        <button
                          onClick={() => handleCopyRef(appReceipt.ref)}
                          className="p-1 hover:bg-stone-200 rounded text-stone-600 transition"
                          title="Copy tracking code"
                        >
                          {copiedRef ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div className="flex justify-between text-xs text-stone-500 border-t pt-2">
                      <span>Scheme:</span>
                      <span className="font-bold text-[#103C2E] truncate max-w-[200px]">{appReceipt.title}</span>
                    </div>
                    <div className="flex justify-between text-xs text-stone-500">
                      <span>Date Logged:</span>
                      <span className="font-bold text-[#103C2E]">{appReceipt.date}</span>
                    </div>
                  </div>

                  <p className="text-[11px] text-stone-500 leading-relaxed">
                    Please retain this tracking reference. The Constituency Screening Committee will contact qualified applicants via email.
                  </p>

                  <button
                    onClick={() => setApplyProgram(null)}
                    className="w-full bg-[#103C2E] hover:bg-[#09291F] text-white py-3 rounded-xl font-bold text-xs transition cursor-pointer uppercase tracking-wider"
                  >
                    CLOSE & FINISH
                  </button>
                </div>
              ) : (
                <form onSubmit={handleQuickApply} className="space-y-4">
                  {appError && (
                    <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3 rounded-xl text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{appError}</span>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E]">Full Name *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Ibrahim Abubakar"
                      value={appFormData.applicantName}
                      onChange={(e) => setAppFormData({ ...appFormData, applicantName: e.target.value })}
                      className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-[#103C2E]">Phone Number *</label>
                      <input
                        type="tel"
                        required
                        placeholder="080... or 070..."
                        value={appFormData.phone}
                        onChange={(e) => setAppFormData({ ...appFormData, phone: e.target.value })}
                        className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-bold text-[#103C2E]">Ward / Town *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Yabo Central / Dandin Mahe"
                        value={appFormData.wardOrTown}
                        onChange={(e) => setAppFormData({ ...appFormData, wardOrTown: e.target.value })}
                        className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E]">Email Address (Optional)</label>
                    <input
                      type="email"
                      placeholder="your.email@example.com"
                      value={appFormData.email}
                      onChange={(e) => setAppFormData({ ...appFormData, email: e.target.value })}
                      className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E]">Current Occupation / Background</label>
                    <input
                      type="text"
                      placeholder="e.g. Smallholder Farmer / Tradesperson / Graduate"
                      value={appFormData.qualifications}
                      onChange={(e) => setAppFormData({ ...appFormData, qualifications: e.target.value })}
                      className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[#103C2E]">Brief Statement of Purpose *</label>
                    <textarea
                      required
                      rows={3}
                      placeholder="Explain how this empowerment support will benefit you and your household..."
                      value={appFormData.statement}
                      onChange={(e) => setAppFormData({ ...appFormData, statement: e.target.value })}
                      className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E]"
                    />
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={appSubmitting}
                      className="w-full bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white py-3.5 rounded-xl font-bold text-xs sm:text-sm shadow flex items-center justify-center gap-2 cursor-pointer transition uppercase tracking-wider"
                    >
                      {appSubmitting ? (
                        <span>SUBMITTING APPLICATION...</span>
                      ) : (
                        <>
                          <span>SUBMIT VERIFIED APPLICATION</span>
                          <ArrowRight className="w-4 h-4 text-[#C6A15B]" />
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* D. INTERACTIVE YOUTUBE VIDEO THEATER (LIKES, VIEWS, COMMENTS) */}
      {activeVideoTheater && (
        <YouTubeVideoTheater
          key={activeVideoTheater.id}
          video={activeVideoTheater}
          allVideos={gallery.filter(g => g.type === 'video' || !!g.videoUrl)}
          onSelectVideo={(item) => setActiveVideoTheater(item)}
          onClose={() => setActiveVideoTheater(null)}
          onEngagementChange={(item) => {
            if (featuredVideo && item.mediaId === featuredVideo.id) {
              setHomepageViewsCount(item.views);
              setHomepageLikesCount(item.likes);
              try {
                setHomepageVideoLiked(sessionStorage.getItem(`danmaje_liked_${featuredVideo.id}`) === 'true');
              } catch {
                // Ignore
              }
            }
          }}
        />
      )}
    </div>
  );
};
