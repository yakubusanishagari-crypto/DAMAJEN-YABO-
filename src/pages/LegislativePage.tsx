import React, { useState } from 'react';
import { LegislativeRecord } from '../types';
import { 
  Award, FileText, Calendar, CheckCircle, Clock, ExternalLink, Search, 
  Landmark, Download, Share2, ChevronRight, X, UserCheck, Shield 
} from 'lucide-react';
import { Language, t, Translations } from '../utils/i18n';
import { openPersistentDocument } from '../components/PersistentMedia';
import { generateLegislativeRecordPdf, triggerPdfDownload } from '../utils/clientPdfGenerator';

interface Props {
  legislative: LegislativeRecord[];
  setCurrentTab?: (tab: string) => void;
  currentLang?: Language;
  translations?: Translations;
}

export const LegislativePage: React.FC<Props> = ({ 
  legislative, 
  setCurrentTab,
  currentLang = 'en', 
  translations 
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedStatus, setSelectedStatus] = useState<string>('All');
  const [activeGazette, setActiveGazette] = useState<LegislativeRecord | null>(null);

  const categories = ['All', 'Bill', 'Motion', 'Committee', 'Parliamentary Question'];
  const statuses = ['All', 'Passed', 'Pending', 'Introduced'];

  const filteredRecords = legislative.filter(l => {
    const matchesSearch = l.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          l.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCat = selectedCategory === 'All' || l.category === selectedCategory;
    const matchesStat = selectedStatus === 'All' || l.status === selectedStatus;
    return matchesSearch && matchesCat && matchesStat;
  });

  const getCategoryLabel = (cat: string) => {
    if (cat === 'All') return t('allLegCategories', currentLang, translations);
    if (currentLang === 'ha') {
      if (cat === 'Bill') return 'Kudurin Doka';
      if (cat === 'Motion') return 'Motsin Gaggawa';
      if (cat === 'Committee') return 'Aikin Kwamiti';
      if (cat === 'Parliamentary Question') return 'Tambayar Majalisa';
    }
    if (currentLang === 'ar') {
      if (cat === 'Bill') return 'مشروع قانون';
      if (cat === 'Motion') return 'ملتمس برلماني';
      if (cat === 'Committee') return 'عمل اللجان';
      if (cat === 'Parliamentary Question') return 'سؤال برلماني';
    }
    return cat;
  };

  const getStatusLabel = (stat: string) => {
    if (stat === 'Passed') return t('billStagePassed', currentLang, translations);
    if (stat === 'Pending') return t('billStagePending', currentLang, translations);
    if (stat === 'Introduced') return t('billStageIntroduced', currentLang, translations);
    return stat;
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
              {t('legPageBadge', currentLang, translations)}
            </span>
          </div>
          <h1 className="font-serif text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.1] max-w-3xl [text-wrap:balance]">
            {t('legPageTitle', currentLang, translations)}
          </h1>
          <p className="text-stone-200/90 text-[15px] sm:text-base leading-[1.7] max-w-[62ch] font-light">
            {t('legPageDesc', currentLang, translations)}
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
              placeholder={t('searchLegPlaceholder', currentLang, translations)}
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
                  {s === 'All' ? t('allLegStatuses', currentLang, translations) : getStatusLabel(s)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Legislative Ledger Entries */}
      <section className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14">
        <div className="divide-y divide-stone-200 border-t border-b border-stone-200">
          {filteredRecords.length === 0 ? (
            <div className="py-14 text-center text-stone-500 space-y-2">
              <Landmark className="w-9 h-9 text-stone-300 mx-auto" />
              <p className="font-serif text-xl text-[#09291F]">{t('noLegFound', currentLang, translations)}</p>
              <p className="text-xs text-stone-500">{t('noProjectsFoundSub', currentLang, translations)}</p>
            </div>
          ) : (
            filteredRecords.map((record, idx) => (
              <article
                key={record.id}
                className="py-8 space-y-5"
              >
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.12em]">
                    <span className="text-[#C6A15B] tabular-nums">{String(idx + 1).padStart(2, '0')}</span>
                    <span className="text-[#09291F] font-semibold">{getCategoryLabel(record.category)}</span>
                    <span aria-hidden="true" className="text-stone-300">·</span>
                    <span className={`font-semibold ${
                      record.status === 'Passed' ? 'text-emerald-800' :
                      record.status === 'Pending' ? 'text-amber-700' : 'text-stone-600'
                    }`}>
                      {getStatusLabel(record.status)}
                    </span>
                    <span aria-hidden="true" className="text-stone-300">·</span>
                    <span className="text-stone-500 inline-flex items-center gap-1 tabular-nums">
                      <Calendar className="w-3 h-3 text-[#C6A15B]" /> {record.date}
                    </span>
                  </div>

                  <button
                    onClick={() => setActiveGazette(record)}
                    className="bg-[#09291F] hover:bg-[#103C2E] text-white px-5 py-2.5 font-semibold text-xs inline-flex items-center gap-2 transition cursor-pointer uppercase tracking-[0.12em] min-h-[40px] shrink-0"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{currentLang === 'ha' ? 'DUBA KUNDIN DOKA' : currentLang === 'ar' ? 'عرض وثيقة الجريدة' : 'View Gazette Docket'}</span>
                  </button>
                </div>

                <div className="space-y-2.5 max-w-[70ch]">
                  <h3 className="font-serif font-semibold text-2xl text-[#09291F] leading-snug">
                    {record.title}
                  </h3>
                  <p className="text-sm sm:text-[15px] text-stone-600 leading-[1.72]">
                    {record.description}
                  </p>
                  {record.coSponsors && record.coSponsors.length > 0 && (
                    <p className="text-xs text-stone-500 flex items-center gap-1.5 pt-1">
                      <UserCheck className="w-3.5 h-3.5 text-[#C6A15B] shrink-0" />
                      <span>{t('coSponsorsLabel', currentLang, translations)}: <strong className="text-stone-800">{record.coSponsors.join(', ')}</strong></span>
                    </p>
                  )}
                </div>

                {/* Hairline Parliamentary Stage Strip */}
                <div className="pt-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 border border-stone-200 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 bg-[#FAF9F5]/70 text-xs">
                    <div className="p-3 flex items-center gap-2 text-[#09291F]">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <div>
                        <p className="font-semibold leading-tight">{currentLang === 'ha' ? 'Karatu na 1' : currentLang === 'ar' ? 'القراءة الأولى' : '1st Reading'}</p>
                        <p className="text-[10px] text-stone-500">{currentLang === 'ha' ? 'Gabatarwa a Zaure' : currentLang === 'ar' ? 'العرض الرسمي' : 'Presentation'}</p>
                      </div>
                    </div>

                    <div className={`p-3 flex items-center gap-2 ${
                      record.status === 'Passed' || record.status === 'Pending' ? 'text-[#09291F]' : 'text-stone-400'
                    }`}>
                      <CheckCircle className={`w-3.5 h-3.5 shrink-0 ${
                        record.status === 'Passed' || record.status === 'Pending' ? 'text-emerald-700' : 'text-stone-300'
                      }`} />
                      <div>
                        <p className="font-semibold leading-tight">{currentLang === 'ha' ? 'Karatu na 2' : currentLang === 'ar' ? 'القراءة الثانية' : '2nd Reading'}</p>
                        <p className="text-[10px] text-stone-500">{currentLang === 'ha' ? 'Muhawarar Zaure' : currentLang === 'ar' ? 'مناقشة عامة' : 'Floor Debate'}</p>
                      </div>
                    </div>

                    <div className={`p-3 flex items-center gap-2 ${
                      record.status === 'Passed' ? 'text-[#09291F]' : record.status === 'Pending' ? 'text-amber-800' : 'text-stone-400'
                    }`}>
                      <Clock className={`w-3.5 h-3.5 shrink-0 ${
                        record.status === 'Passed' ? 'text-emerald-700' : record.status === 'Pending' ? 'text-amber-600' : 'text-stone-300'
                      }`} />
                      <div>
                        <p className="font-semibold leading-tight">{currentLang === 'ha' ? 'Matakin Kwamiti' : currentLang === 'ar' ? 'مرحلة اللجان' : 'Committee Stage'}</p>
                        <p className="text-[10px] text-stone-500">{currentLang === 'ha' ? 'Jin Ra\'ayin Jama\'a' : currentLang === 'ar' ? 'جلسات استماع' : 'Public Hearing'}</p>
                      </div>
                    </div>

                    <div className={`p-3 flex items-center gap-2 ${
                      record.status === 'Passed' ? 'text-[#09291F]' : 'text-stone-400'
                    }`}>
                      <CheckCircle className={`w-3.5 h-3.5 shrink-0 ${
                        record.status === 'Passed' ? 'text-emerald-700' : 'text-stone-300'
                      }`} />
                      <div>
                        <p className="font-semibold leading-tight">{currentLang === 'ha' ? 'Karatu na 3 & Sa Hannu' : currentLang === 'ar' ? 'القراءة الثالثة والمصادقة' : '3rd Reading'}</p>
                        <p className="text-[10px] text-stone-500">{currentLang === 'ha' ? 'Zama Cikakkiyar Doka' : currentLang === 'ar' ? 'الإقرار النهائي' : 'Final Enactment'}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      </section>

      {/* Gazette Docket View — FULL SCREEN */}
      {activeGazette && (
        <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#C6A15B] text-[#09291F] flex items-center justify-center font-bold shrink-0">
                  <Landmark className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-bold font-['Manrope'] truncate">
                    {t('gazetteNotice', currentLang, translations)}
                  </h3>
                  <p className="text-xs text-white/80 truncate">
                    {t('legPageBadge', currentLang, translations)} • House of Representatives
                  </p>
                </div>
              </div>
              <button
                onClick={() => setActiveGazette(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close docket"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10 text-stone-800">
            <div className="max-w-4xl mx-auto w-full space-y-6">
              <div className="p-6 bg-white rounded-2xl border border-stone-200 space-y-2">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider">{getCategoryLabel(activeGazette.category)}</span>
                <h4 className="font-bold text-xl sm:text-2xl text-[#103C2E] font-['Manrope']">{activeGazette.title}</h4>
                <p className="text-xs text-stone-600">
                  {currentLang === 'ha' ? 'Mai Gabatarwa:' : currentLang === 'ar' ? 'النائب مقدم المشروع:' : 'Lead Sponsor:'} <strong>Hon. Umar Yusuf (Danmajen Yabo)</strong>
                </p>
                <p className="text-xs text-stone-600">
                  {currentLang === 'ha' ? 'Ranar Shigarwa:' : currentLang === 'ar' ? 'تاريخ النشر في الجريدة:' : 'Date Gazetted:'} <strong>{activeGazette.date}</strong>
                </p>
                <p className="text-xs text-stone-600">
                  {currentLang === 'ha' ? 'Madogara:' : currentLang === 'ar' ? 'المصدر الرسمي:' : 'Official Source:'} <strong>{activeGazette.source || 'Votes & Proceedings, House of Representatives'}</strong>
                </p>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-sm text-[#103C2E]">
                  {currentLang === 'ha' ? 'Takaitaccen Bayani' : currentLang === 'ar' ? 'ملخص مشروع القانون' : 'Substantive Summary'}
                </h5>
                <p className="text-sm leading-relaxed text-stone-700 bg-white p-6 rounded-2xl border border-stone-200 font-light">
                  {activeGazette.description}
                </p>
              </div>

              <div className="bg-emerald-50 p-5 rounded-2xl border border-emerald-200 text-xs text-emerald-900 space-y-1">
                <span className="font-bold flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-emerald-700" />
                  <span>{currentLang === 'ha' ? 'Tabbacin Dokar Majalisa' : currentLang === 'ar' ? 'حالة التوثيق الرسمي' : 'Public Verification Status'}</span>
                </span>
                <p className="font-light leading-relaxed">
                  {currentLang === 'ha'
                    ? 'Wannan bayani ya dace da rubutaccen kundi na ayyukan Majalisar Tarayya. Ana iya neman cikakkun takardun daga ofisoshinmu.'
                    : currentLang === 'ar'
                    ? 'هذا القيد مطابق تماماً للإجراءات التشريعية الموثقة في مضابط الجمعية الوطنية الرسمية.'
                    : 'This entry corresponds to verified legislative proceedings in the National Assembly Journal. Constituents may request full printed transcripts from the constituency liaison office.'}
                </p>
              </div>
            </div>
          </div>

          <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
            <div className="max-w-4xl mx-auto w-full flex flex-wrap justify-between items-center gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {activeGazette.documentUrl && (
                  <button
                    type="button"
                    onClick={() => void openPersistentDocument(activeGazette.documentUrl!, `${activeGazette.title}.pdf`, 'public')}
                    className="bg-[#103C2E] hover:bg-[#09291F] text-white font-bold px-4 py-2.5 rounded-xl text-xs flex items-center gap-1.5 shadow cursor-pointer uppercase tracking-wider min-h-[42px]"
                  >
                    <ExternalLink className="w-4 h-4 text-[#D4AF37]" />
                    <span>OPEN GAZETTE DOCUMENT</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    const pdfBytes = await generateLegislativeRecordPdf({
                      id: activeGazette.id,
                      title: activeGazette.title,
                      category: activeGazette.category,
                      status: activeGazette.status,
                      date: activeGazette.date,
                      description: activeGazette.description,
                      source: activeGazette.source,
                      coSponsors: activeGazette.coSponsors,
                      crestSrc: '/official_logo.png',
                    });
                    triggerPdfDownload(pdfBytes, `Legislative_Docket_${activeGazette.id}.pdf`);
                  }}
                  className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] font-bold px-4 py-2.5 rounded-xl text-xs flex items-center gap-1.5 shadow cursor-pointer uppercase tracking-wider min-h-[42px]"
                >
                  <Download className="w-4 h-4" />
                  <span>{currentLang === 'ha' ? 'SAUKE TAKARDAR DOKA (PDF)' : currentLang === 'ar' ? 'تحميل الوثيقة الرسمية (PDF)' : 'DOWNLOAD OFFICIAL PDF DOSSIER'}</span>
                </button>
              </div>

              <button
                onClick={() => setActiveGazette(null)}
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
