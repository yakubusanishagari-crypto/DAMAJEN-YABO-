import React, { useState } from 'react';
import { LegislativeRecord } from '../types';
import { 
  Award, FileText, Calendar, CheckCircle, Clock, ExternalLink, Search, 
  Landmark, Download, Share2, ChevronRight, X, UserCheck, Shield 
} from 'lucide-react';
import { Language, t, Translations } from '../utils/i18n';
import { openPersistentDocument } from '../components/PersistentMedia';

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
    <div className={`max-w-7xl mx-auto px-4 sm:px-8 py-12 space-y-12 ${isRtl ? 'rtl text-right' : ''}`}>
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0A261E] text-white rounded-3xl p-8 sm:p-14 shadow-xl space-y-4 relative overflow-hidden border border-emerald-500/30">
        <div className="relative z-10 max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-emerald-900/60 border border-emerald-500/40 text-xs font-bold uppercase tracking-wider text-emerald-200">
            <img src="/official_logo.png" alt="Official Seal" className="w-5 h-5 rounded-full object-contain shrink-0" />
            <span>{t('legPageBadge', currentLang, translations)}</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold font-['Manrope']">
            {t('legPageTitle', currentLang, translations)}
          </h1>
          <p className="text-stone-300 text-sm sm:text-base leading-relaxed font-light">
            {t('legPageDesc', currentLang, translations)}
          </p>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white p-6 rounded-2xl shadow-sm border border-stone-200 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="relative">
          <Search className={`w-4 h-4 text-stone-400 absolute top-3.5 ${isRtl ? 'right-3.5' : 'left-3.5'}`} />
          <input
            type="text"
            placeholder={t('searchLegPlaceholder', currentLang, translations)}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E] transition-colors ${isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'}`}
          />
        </div>

        <div>
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E] transition-colors text-stone-700"
          >
            {categories.map(c => (
              <option key={c} value={c}>{getCategoryLabel(c)}</option>
            ))}
          </select>
        </div>

        <div>
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="w-full px-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-[#103C2E] transition-colors text-stone-700"
          >
            {statuses.map(s => (
              <option key={s} value={s}>
                {s === 'All' ? t('allLegStatuses', currentLang, translations) : getStatusLabel(s)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Legislative Cards with Stages Progression */}
      <div className="space-y-6">
        {filteredRecords.length === 0 ? (
          <div className="py-16 text-center text-stone-500 bg-white rounded-2xl border border-stone-200 space-y-2">
            <Landmark className="w-10 h-10 text-stone-300 mx-auto" />
            <p className="text-lg font-semibold text-[#103C2E]">{t('noLegFound', currentLang, translations)}</p>
            <p className="text-xs text-stone-500">{t('noProjectsFoundSub', currentLang, translations)}</p>
          </div>
        ) : (
          filteredRecords.map((record) => (
            <div 
              key={record.id} 
              className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-stone-200 hover:border-[#C6A15B]/60 transition-all duration-300 space-y-5"
            >
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-stone-100 pb-4">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className="bg-[#103C2E]/10 text-[#103C2E] px-2.5 py-1 rounded-md font-bold">
                    {getCategoryLabel(record.category)}
                  </span>
                  <span aria-hidden="true" className="text-stone-300">·</span>
                  <span className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                    record.status === 'Passed' ? 'bg-emerald-100 text-emerald-800' :
                    record.status === 'Pending' ? 'bg-amber-100 text-amber-800' :
                    record.status === 'Introduced' ? 'bg-blue-100 text-blue-800' : 'bg-stone-100 text-stone-700'
                  }`}>
                    {getStatusLabel(record.status)}
                  </span>
                  <span aria-hidden="true" className="text-stone-300">·</span>
                  <span className="text-stone-500 flex items-center gap-1 font-medium">
                    <Calendar className="w-3.5 h-3.5 text-[#C6A15B]" /> {record.date}
                  </span>
                </div>

                <button
                  onClick={() => setActiveGazette(record)}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow transition-all cursor-pointer uppercase tracking-wider"
                >
                  <FileText className="w-4 h-4 text-[#C6A15B]" /> 
                  <span>{currentLang === 'ha' ? 'DUBA KUNDIN DOKA' : currentLang === 'ar' ? 'عرض وثيقة الجريدة' : 'VIEW GAZETTE DOCKET'}</span>
                </button>
              </div>

              <div className="space-y-3">
                <h3 className="font-['Manrope'] font-bold text-xl sm:text-2xl text-[#103C2E] leading-snug">
                  {record.title}
                </h3>
                <p className="text-xs sm:text-sm text-stone-700 leading-relaxed max-w-4xl font-light">
                  {record.description}
                </p>

                {record.coSponsors && record.coSponsors.length > 0 && (
                  <div className="text-xs text-stone-600 flex items-center gap-2 pt-1 font-medium">
                    <UserCheck className="w-3.5 h-3.5 text-[#C6A15B]" />
                    <span>{t('coSponsorsLabel', currentLang, translations)}: <strong>{record.coSponsors.join(', ')}</strong></span>
                  </div>
                )}
              </div>

              {/* Parliamentary Stage Timeline */}
              <div className="pt-3 border-t border-stone-100">
                <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500 block mb-2">
                  {currentLang === 'ha' ? 'Matakan Tafiyar Doka a Majalisa' : currentLang === 'ar' ? 'المراحل البرلمانية للمشروع' : 'Parliamentary Progress Timeline'}
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-lg p-2.5 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                    <div>
                      <p className="font-bold">{currentLang === 'ha' ? 'Karatu na 1' : currentLang === 'ar' ? 'القراءة الأولى' : '1st Reading'}</p>
                      <p className="text-[10px] text-emerald-700">{currentLang === 'ha' ? 'Gabatarwa a Zaure' : currentLang === 'ar' ? 'العرض الرسمي' : 'Formal Presentation'}</p>
                    </div>
                  </div>

                  <div className={`p-2.5 rounded-lg flex items-center gap-2 border ${
                    record.status === 'Passed' || record.status === 'Pending' 
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200' 
                      : 'bg-stone-50 text-stone-400 border-stone-200'
                  }`}>
                    <CheckCircle className={`w-4 h-4 shrink-0 ${record.status === 'Passed' || record.status === 'Pending' ? 'text-emerald-600' : 'text-stone-300'}`} />
                    <div>
                      <p className="font-bold">{currentLang === 'ha' ? 'Karatu na 2' : currentLang === 'ar' ? 'القراءة الثانية' : '2nd Reading'}</p>
                      <p className="text-[10px]">{currentLang === 'ha' ? 'Muhawarar Zaure' : currentLang === 'ar' ? 'مناقشة عامة' : 'Floor Debate'}</p>
                    </div>
                  </div>

                  <div className={`p-2.5 rounded-lg flex items-center gap-2 border ${
                    record.status === 'Passed'
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200' 
                      : record.status === 'Pending'
                      ? 'bg-amber-50 text-amber-900 border-amber-200'
                      : 'bg-stone-50 text-stone-400 border-stone-200'
                  }`}>
                    <Clock className={`w-4 h-4 shrink-0 ${record.status === 'Passed' ? 'text-emerald-600' : record.status === 'Pending' ? 'text-amber-600' : 'text-stone-300'}`} />
                    <div>
                      <p className="font-bold">{currentLang === 'ha' ? 'Matakin Kwamiti' : currentLang === 'ar' ? 'مرحلة اللجان' : 'Committee Stage'}</p>
                      <p className="text-[10px]">{currentLang === 'ha' ? 'Jin Ra\'ayin Jama\'a' : currentLang === 'ar' ? 'جلسات استماع' : 'Public Hearing'}</p>
                    </div>
                  </div>

                  <div className={`p-2.5 rounded-lg flex items-center gap-2 border ${
                    record.status === 'Passed'
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                      : 'bg-stone-50 text-stone-400 border-stone-200'
                  }`}>
                    <CheckCircle className={`w-4 h-4 shrink-0 ${record.status === 'Passed' ? 'text-emerald-600' : 'text-stone-300'}`} />
                    <div>
                      <p className="font-bold">{currentLang === 'ha' ? 'Karatu na 3 & Sa Hannu' : currentLang === 'ar' ? 'القراءة الثالثة والمصادقة' : '3rd Reading & Assent'}</p>
                      <p className="text-[10px]">{currentLang === 'ha' ? 'Zama Cikakkiyar Doka' : currentLang === 'ar' ? 'الإقرار النهائي' : 'Final Enactment'}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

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
                  {currentLang === 'ha' ? 'Mai Gabatarwa:' : currentLang === 'ar' ? 'النائب مقدم المشروع:' : 'Lead Sponsor:'} <strong>Hon. Umar Yusuf (Danmaje Yabo)</strong>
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
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(activeGazette, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `gazette_${activeGazette.id}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] font-bold px-4 py-2.5 rounded-xl text-xs flex items-center gap-1.5 shadow cursor-pointer uppercase tracking-wider min-h-[42px]"
                >
                  <Download className="w-4 h-4" />
                  <span>{currentLang === 'ha' ? 'SAUKE TAKARDAR DOKA' : currentLang === 'ar' ? 'تحميل الوثيقة الرسمية' : 'DOWNLOAD OFFICIAL RECORD'}</span>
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
