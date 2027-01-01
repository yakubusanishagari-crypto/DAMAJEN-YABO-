import React, { useState } from 'react';
import { Project, ProjectStatus } from '../types';
import { Search, MapPin, Calendar, CheckCircle, Clock, X, ChevronRight, Filter, Building2, Shield, ArrowRight } from 'lucide-react';
import { Language, t, Translations } from '../utils/i18n';
import { PersistentImg } from '../components/PersistentMedia';

interface Props {
  projects: Project[];
  setCurrentTab?: (tab: string) => void;
  currentLang?: Language;
  translations?: Translations;
}

export const ProjectsPage: React.FC<Props> = ({ 
  projects, 
  setCurrentTab, 
  currentLang = 'en', 
  translations 
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedStatus, setSelectedStatus] = useState<string>('All');
  const [activeProject, setActiveProject] = useState<Project | null>(null);

  const categories = ['All', 'Water & Sanitation', 'Education', 'Roads & Infrastructure', 'Healthcare', 'Youth Development'];
  const statuses = ['All', 'Completed', 'Ongoing', 'Proposed'];

  const filteredProjects = projects.filter(p => {
    const matchesSearch = p.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          p.location.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          p.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = selectedCategory === 'All' || p.category === selectedCategory;
    const matchesStatus = selectedStatus === 'All' || p.status === selectedStatus;
    return matchesSearch && matchesCategory && matchesStatus;
  });

  const getStatusLabel = (status: ProjectStatus) => {
    if (status === 'Completed') return t('statusCompleted', currentLang, translations);
    if (status === 'Ongoing') return t('statusOngoing', currentLang, translations);
    if (status === 'Proposed') return t('statusProposed', currentLang, translations);
    return status;
  };

  const getCategoryLabel = (cat: string) => {
    if (cat === 'All') return t('allCategories', currentLang, translations);
    if (currentLang === 'ha') {
      if (cat === 'Water & Sanitation') return 'Ruwa da Tsaftar Muhalli';
      if (cat === 'Education') return 'Ilimi da Makarantu';
      if (cat === 'Roads & Infrastructure') return 'Hanyoyi da Gine-gine';
      if (cat === 'Healthcare') return 'Kiwan Lafiya';
      if (cat === 'Youth Development') return 'Ci Gaban Matasa';
    }
    if (currentLang === 'ar') {
      if (cat === 'Water & Sanitation') return 'المياه والإصحاح البيئي';
      if (cat === 'Education') return 'التعليم والمدارس';
      if (cat === 'Roads & Infrastructure') return 'الطرق والبنية التحتية';
      if (cat === 'Healthcare') return 'الرعاية الصحية';
      if (cat === 'Youth Development') return 'تنمية وتأهيل الشباب';
    }
    return cat;
  };

  const isRtl = currentLang === 'ar';

  return (
    <div className={`animate-fadeIn ${isRtl ? 'rtl text-right' : ''}`} dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Editorial Masthead */}
      <section className="relative overflow-hidden bg-[#09291F] text-white border-b border-[#C6A15B]/35">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(198,161,91,0.12),transparent_50%)]"
        />
        <div className="relative max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14 space-y-4">
          <div className="flex items-center gap-3">
            <img src="/official_logo.png" alt="Official Seal" className="w-8 h-8 rounded-full object-contain border border-[#C6A15B]/55 bg-[#061B14] p-0.5 shrink-0" />
            <span className="font-['JetBrains_Mono'] text-[11px] uppercase tracking-[0.18em] text-[#D4AF37]">
              {t('projectsPageBadge', currentLang, translations)}
            </span>
          </div>
          <h1 className="font-serif text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.1] max-w-3xl [text-wrap:balance]">
            {t('projectsPageTitle', currentLang, translations)}
          </h1>
          <p className="text-stone-200/90 text-[15px] sm:text-base leading-[1.7] max-w-[62ch] font-light">
            {t('projectsPageDesc', currentLang, translations)}
          </p>
        </div>
      </section>

      {/* Hairline Filter Bar */}
      <section className="bg-[#FAF9F5] border-b border-stone-200">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-4 grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 items-center">
          <div className="relative md:col-span-6">
            <Search className={`w-4 h-4 text-stone-400 absolute top-3 ${isRtl ? 'right-3.5' : 'left-3.5'}`} />
            <input
              type="text"
              placeholder={t('searchProjectsPlaceholder', currentLang, translations)}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className={`w-full py-2.5 bg-white border border-stone-300 text-xs sm:text-sm focus:outline-none focus:border-[#09291F] transition-colors ${isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'}`}
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-white border border-stone-300 text-xs sm:text-sm focus:outline-none focus:border-[#09291F] transition-colors text-stone-800"
            >
              {categories.map(c => (
                <option key={c} value={c}>{getCategoryLabel(c)}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-white border border-stone-300 text-xs sm:text-sm focus:outline-none focus:border-[#09291F] transition-colors text-stone-800"
            >
              {statuses.map(s => (
                <option key={s} value={s}>
                  {s === 'All' ? t('allStatuses', currentLang, translations) : getStatusLabel(s as ProjectStatus)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Projects Grid */}
      <section className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
          {filteredProjects.length === 0 ? (
            <div className="col-span-full py-14 text-center text-stone-500 border-y border-stone-200 space-y-2">
              <Building2 className="w-9 h-9 text-stone-300 mx-auto" />
              <p className="font-serif text-xl text-[#09291F]">{t('noProjectsFound', currentLang, translations)}</p>
              <p className="text-xs text-stone-500">{t('noProjectsFoundSub', currentLang, translations)}</p>
            </div>
          ) : (
            filteredProjects.map((project) => (
              <article
                key={project.id}
                className="bg-white border border-stone-200 flex flex-col justify-between group hover:border-[#09291F]/50 transition-colors"
              >
                <div>
                  <div className="relative aspect-[16/10] overflow-hidden bg-stone-100 border-b border-stone-200">
                    <PersistentImg
                      src={project.images[0] || '/official_logo.png'}
                      alt={project.title}
                      fallbackSrc="/official_logo.png"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-500"
                    />
                  </div>

                  <div className="p-5 sm:p-6 space-y-3">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.1em]">
                      <span className="text-[#8C6D2B] truncate">{getCategoryLabel(project.category)}</span>
                      <span className={`shrink-0 font-semibold ${
                        project.status === 'Completed' ? 'text-emerald-800' :
                        project.status === 'Ongoing' ? 'text-amber-700' : 'text-stone-600'
                      }`}>
                        {getStatusLabel(project.status)}
                      </span>
                    </div>

                    <h3 className="font-serif font-semibold text-xl text-[#09291F] leading-snug group-hover:text-[#8C6D2B] transition-colors">
                      {project.title}
                    </h3>

                    <p className="text-xs text-stone-500 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#C6A15B] shrink-0" />
                      <span className="truncate">{project.location}</span>
                    </p>

                    <p className="text-[13px] text-stone-600 line-clamp-3 leading-[1.65]">
                      {project.description}
                    </p>
                  </div>
                </div>

                <div className="px-5 sm:px-6 py-4 border-t border-stone-200/80 bg-[#FAF9F5]/60 flex items-center justify-between gap-3">
                  <div className="text-[11px] font-['JetBrains_Mono'] tabular-nums flex flex-col">
                    <span className="text-[#09291F] font-semibold">{project.year || '2026'}</span>
                    <span className="text-stone-500 truncate">
                      {project.expenditure ? `${project.currency || '₦'} ${project.expenditure}` : 'Constituency Record'}
                    </span>
                  </div>

                  <button
                    onClick={() => setActiveProject(project)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-[#09291F] hover:text-[#8C6D2B] border-b border-[#09291F]/40 pb-0.5 transition cursor-pointer shrink-0"
                  >
                    <span>{t('viewDetails', currentLang, translations)}</span>
                    <ChevronRight className={`w-3.5 h-3.5 ${isRtl ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      </section>

      {/* Project Detail View — FULL SCREEN */}
      {activeProject && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider block">
                  {getCategoryLabel(activeProject.category)}
                </span>
                <h3 className="text-lg sm:text-2xl font-bold font-['Manrope'] mt-0.5 truncate">
                  {activeProject.title}
                </h3>
              </div>
              <button
                onClick={() => setActiveProject(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close project detail"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10 text-stone-800">
            <div className="max-w-4xl mx-auto w-full space-y-6">
              {/* Photo Showcase */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {activeProject.images.map((img, i) => (
                  <div key={i} className="aspect-[16/10] rounded-2xl overflow-hidden shadow-sm bg-stone-200">
                    <PersistentImg
                      src={img}
                      alt={`Project site ${i + 1}`}
                      fallbackSrc="/official_logo.png"
                      className="w-full h-full object-cover"
                    />
                  </div>
                ))}
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-white p-5 rounded-2xl border border-stone-200 text-xs">
                <div>
                  <span className="text-stone-500 block">STATUS</span>
                  <span className="font-bold text-[#103C2E] text-sm">{getStatusLabel(activeProject.status)}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">LOCATION</span>
                  <span className="font-bold text-[#103C2E] text-sm">{activeProject.location}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">PROJECT YEAR</span>
                  <span className="font-bold text-[#103C2E] text-sm">{activeProject.year || '2026'}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">EXPENDITURE</span>
                  <span className="font-bold text-[#103C2E] text-sm">{activeProject.expenditure ? `${activeProject.currency || '₦'} ${activeProject.expenditure}` : 'FULLY FUNDED'}</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 bg-white p-5 rounded-2xl border border-stone-200 text-xs">
                <div>
                  <span className="text-stone-500 block">START DATE</span>
                  <span className="font-bold text-[#103C2E] text-sm">{activeProject.startDate}</span>
                </div>
                <div>
                  <span className="text-stone-500 block">COMPLETION DATE</span>
                  <span className="font-bold text-[#103C2E] text-sm">{activeProject.completionDate || 'ONGOING'}</span>
                </div>
              </div>

              {/* Description */}
              <div className="space-y-2">
                <h4 className="font-bold font-['Manrope'] text-[#103C2E] text-base">
                  {currentLang === 'ha' ? 'Bayani da Tasirin Aiki' : currentLang === 'ar' ? 'نطاق المشروع والأثر المجتمعي' : 'Project Scope & Community Impact'}
                </h4>
                <p className="text-xs sm:text-sm leading-relaxed text-stone-700 bg-white p-5 rounded-2xl border border-stone-200 font-light">
                  {activeProject.description}
                </p>
              </div>

              {/* Milestone Updates */}
              {activeProject.updates.length > 0 && (
                <div className="space-y-3">
                  <h4 className="font-bold font-['Manrope'] text-[#103C2E] text-base">
                    {currentLang === 'ha' ? 'Tsayayyun Matakan Aiki' : currentLang === 'ar' ? 'مراحل الإنجاز وسجل التقدم' : 'Execution Milestones & Progress Log'}
                  </h4>
                  <div className="space-y-2.5">
                    {activeProject.updates.map(up => (
                      <div key={up.id} className="bg-white p-4 rounded-2xl border border-stone-200 space-y-1">
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-bold text-[#103C2E]">{up.title}</span>
                          <span className="text-stone-500 font-medium">{up.date}</span>
                        </div>
                        <p className="text-xs text-stone-600 leading-relaxed font-light">{up.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
            <div className="max-w-4xl mx-auto w-full flex flex-wrap justify-between items-center gap-3">
              {setCurrentTab && (
                <button
                  onClick={() => {
                    setActiveProject(null);
                    setCurrentTab('contact');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] px-4 py-2.5 rounded-xl font-bold text-xs shadow flex items-center gap-1 cursor-pointer uppercase tracking-wider min-h-[42px]"
                >
                  <span>{currentLang === 'ha' ? 'AIKA TAMBAYA KAN WANNAN AIKI' : currentLang === 'ar' ? 'إرسال استفسار بشأن هذا المشروع' : 'SUBMIT INQUIRY REGARDING THIS PROJECT'}</span>
                  <ArrowRight className={`w-3.5 h-3.5 ${isRtl ? 'rotate-180' : ''}`} />
                </button>
              )}

              <button
                onClick={() => setActiveProject(null)}
                className="bg-[#103C2E] text-white px-5 py-2.5 rounded-xl font-bold text-xs hover:bg-[#09291F] transition cursor-pointer ml-auto uppercase tracking-wider min-h-[42px]"
              >
                {t('closeBtn', currentLang, translations).toUpperCase()}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
