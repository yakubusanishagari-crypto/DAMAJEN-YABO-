import React, { useState } from 'react';
import { GalleryItem } from '../types';
import { 
  Image as ImageIcon, Video, Calendar, X, ZoomIn, Play, 
  ExternalLink, Shield, Film, Filter, Share2, ArrowLeft, ArrowRight 
} from 'lucide-react';
import { YouTubeVideoTheater } from '../components/YouTubeVideoTheater';
import { Language, t, Translations } from '../utils/i18n';
import { resolveMediaThumbnail, YOUTUBE_PLACEHOLDER_THUMBNAIL } from '../utils/youtube';
import { PersistentImg } from '../components/PersistentMedia';

interface Props {
  gallery: GalleryItem[];
  setCurrentTab?: (tab: string) => void;
  currentLang?: Language;
  translations?: Translations;
}

export const GalleryPage: React.FC<Props> = ({ 
  gallery, 
  setCurrentTab,
  currentLang = 'en', 
  translations 
}) => {
  const [mediaTypeFilter, setMediaTypeFilter] = useState<'all' | 'video' | 'photo'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  
  // Modals
  const [activeVideo, setActiveVideo] = useState<GalleryItem | null>(null);
  const [activePhoto, setActivePhoto] = useState<GalleryItem | null>(null);

  const categories = ['All', 'National Assembly', 'Projects', 'Constituency Visits', 'Town Halls', 'Empowerment'];

  const filteredMedia = gallery.filter(item => {
    const matchesType = mediaTypeFilter === 'all' || 
      (mediaTypeFilter === 'video' && (item.type === 'video' || !!item.videoUrl)) ||
      (mediaTypeFilter === 'photo' && (item.type !== 'video' && !item.videoUrl));
    
    const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
    return matchesType && matchesCategory;
  });

  const getCategoryLabel = (cat: string) => {
    if (cat === 'All') return t('allCategories', currentLang, translations);
    if (currentLang === 'ha') {
      if (cat === 'National Assembly') return 'Majalisar Tarayya';
      if (cat === 'Projects') return 'Ayyukan Raya Kasa';
      if (cat === 'Constituency Visits') return 'Ziyarar Mazaba';
      if (cat === 'Town Halls') return 'Ganawa da Jama\'a';
      if (cat === 'Empowerment') return 'Karfafa Al\'umma';
    }
    if (currentLang === 'ar') {
      if (cat === 'National Assembly') return 'الجمعية الوطنية';
      if (cat === 'Projects') return 'مشاريع الدائرة';
      if (cat === 'Constituency Visits') return 'الجولات الميدانية';
      if (cat === 'Town Halls') return 'اللقاءات الشعبية';
      if (cat === 'Empowerment') return 'برامج التمكين';
    }
    return cat;
  };

  const videoCount = gallery.filter(g => g.type === 'video' || !!g.videoUrl).length;
  const photoCount = gallery.filter(g => g.type !== 'video' && !g.videoUrl).length;

  const isRtl = currentLang === 'ar';

  return (
    <div className={`portal-page space-y-6 ${isRtl ? 'rtl text-right' : ''}`}>
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#072118] via-[#0E3529] to-[#0A261E] text-white rounded-2xl p-5 sm:p-8 shadow-lg relative overflow-hidden border border-emerald-500/30">
        <div className="relative z-10 max-w-3xl space-y-2.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-900/60 border border-emerald-500/40 text-xs font-semibold text-emerald-200 tracking-wider uppercase">
            <img src="/official_logo.png" alt="Official Seal" className="w-5 h-5 rounded-full object-contain shrink-0" />
            <span>{t('galleryPageBadge', currentLang, translations)}</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-extrabold font-['Manrope']">
            {t('galleryPageTitle', currentLang, translations)}
          </h1>
          <p className="text-stone-300 text-sm sm:text-base leading-relaxed font-light">
            {t('galleryPageDesc', currentLang, translations)}
          </p>
        </div>
      </div>

      {/* Control Bar: Media Type Filter & Category Selector */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-stone-200 flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3 sm:gap-4">
        {/* Media Type Switcher */}
        <div className="flex items-center gap-1.5 p-1 bg-stone-100 rounded-xl w-full md:w-auto">
          <button
            onClick={() => setMediaTypeFilter('all')}
            className={`flex-1 md:flex-initial px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider ${
              mediaTypeFilter === 'all'
                ? 'bg-[#103C2E] text-white shadow-sm'
                : 'text-stone-600 hover:text-[#103C2E]'
            }`}
          >
            <span>{t('allMediaLabel', currentLang, translations).toUpperCase()}</span>
            <span className="text-[11px] opacity-80">({gallery.length})</span>
          </button>

          <button
            onClick={() => setMediaTypeFilter('video')}
            className={`flex-1 md:flex-initial px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider ${
              mediaTypeFilter === 'video'
                ? 'bg-[#103C2E] text-white shadow-sm'
                : 'text-stone-600 hover:text-[#103C2E]'
            }`}
          >
            <Video className="w-4 h-4 text-[#C6A15B]" />
            <span>{t('videosOnlyLabel', currentLang, translations).toUpperCase()}</span>
            <span className="text-[11px] opacity-80">({videoCount})</span>
          </button>

          <button
            onClick={() => setMediaTypeFilter('photo')}
            className={`flex-1 md:flex-initial px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider ${
              mediaTypeFilter === 'photo'
                ? 'bg-[#103C2E] text-white shadow-sm'
                : 'text-stone-600 hover:text-[#103C2E]'
            }`}
          >
            <ImageIcon className="w-4 h-4 text-[#C6A15B]" />
            <span>{t('photosOnlyLabel', currentLang, translations).toUpperCase()}</span>
            <span className="text-[11px] opacity-80">({photoCount})</span>
          </button>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-2 w-full md:w-auto justify-start md:justify-end">
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                selectedCategory === cat
                  ? 'bg-[#C6A15B] text-[#09291F] font-bold shadow-sm'
                  : 'bg-stone-50 text-stone-600 hover:bg-stone-100 border border-stone-200'
              }`}
            >
              {getCategoryLabel(cat)}
            </button>
          ))}
        </div>
      </div>

      {/* Media Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
        {filteredMedia.length === 0 ? (
          <div className="col-span-full py-10 sm:py-12 text-center text-stone-500 bg-white rounded-3xl border border-stone-200 space-y-2">
            <Film className="w-10 h-10 text-stone-300 mx-auto" />
            <p className="text-base font-semibold text-[#103C2E]">{t('noProjectsFound', currentLang, translations)}</p>
            <p className="text-xs text-stone-400">{t('noProjectsFoundSub', currentLang, translations)}</p>
          </div>
        ) : (
          filteredMedia.map((item) => {
            const isVideo = item.type === 'video' || !!item.videoUrl;

            return (
              <div
                key={item.id}
                onClick={() => {
                  if (isVideo) {
                    setActiveVideo(item);
                  } else {
                    setActivePhoto(item);
                  }
                }}
                className="bg-white rounded-2xl overflow-hidden shadow-sm border border-stone-200 group cursor-pointer flex flex-col hover:shadow-xl hover:border-[#C6A15B]/50 transition-all duration-300 hover:-translate-y-1"
              >
                {/* Media Preview Container */}
                <div className="relative aspect-[16/10] overflow-hidden bg-stone-900">
                  <PersistentImg
                    src={resolveMediaThumbnail(item)}
                    alt={item.title}
                    fallbackSrc={
                      isVideo
                        ? YOUTUBE_PLACEHOLDER_THUMBNAIL
                        : '/official_logo.png'
                    }
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-700"
                  />

                  {/* Video Play Badge / Photo Zoom Overlay */}
                  {isVideo ? (
                    <div className="absolute inset-0 bg-black/40 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                      <div className="w-14 h-14 rounded-full bg-[#D4AF37] text-[#09291F] flex items-center justify-center shadow-xl group-hover:scale-110 transition-transform">
                        <Play className="w-6 h-6 fill-current ml-0.5" />
                      </div>
                      <div className={`absolute bottom-3 ${isRtl ? 'left-3' : 'right-3'} bg-black/70 text-white px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase flex items-center gap-1`}>
                        <Video className="w-3 h-3 text-[#D4AF37]" />
                        <span>{t('clickToPlayVideo', currentLang, translations)}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="bg-[#D4AF37] text-[#09291F] p-3 rounded-full shadow-lg transform scale-90 group-hover:scale-100 transition-transform">
                        <ZoomIn className="w-6 h-6" />
                      </span>
                    </div>
                  )}

                  {/* Category Chip */}
                  <div className={`absolute top-3 ${isRtl ? 'right-3' : 'left-3'}`}>
                    <span className="bg-[#103C2E]/90 text-white px-2.5 py-1 rounded text-[11px] font-bold shadow backdrop-blur-sm">
                      {getCategoryLabel(item.category)}
                    </span>
                  </div>
                </div>

                {/* Text Content */}
                <div className="p-6 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-xs text-stone-500 flex items-center gap-1 mb-1 font-medium">
                      <Calendar className="w-3.5 h-3.5 text-[#C6A15B]" /> {item.date}
                    </div>
                    <h3 className="font-['Manrope'] font-bold text-base text-[#103C2E] group-hover:text-[#C6A15B] transition leading-snug">
                      {item.title}
                    </h3>
                  </div>

                  <p className="text-xs text-stone-600 line-clamp-2 leading-relaxed font-light">
                    {item.description}
                  </p>

                  <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-xs font-bold text-[#103C2E]">
                    <span>{isVideo ? t('clickToPlayVideo', currentLang, translations) : t('viewHighResPhoto', currentLang, translations)}</span>
                    <span className="text-[#C6A15B]">{isRtl ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}</span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* A. VIDEO PLAYBACK THEATER MODAL (Plays ONLY inside the website with views, likes, comments) */}
      {activeVideo && (
        <YouTubeVideoTheater
          key={activeVideo.id}
          video={activeVideo}
          allVideos={gallery.filter(g => g.type === 'video' || !!g.videoUrl)}
          onSelectVideo={(item) => setActiveVideo(item)}
          onClose={() => setActiveVideo(null)}
        />
      )}

      {/* B. PHOTOGRAPH LIGHTBOX — FULL SCREEN */}
      {activePhoto && (
        <div className="fixed inset-0 z-50 bg-[#0A1D16] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
            <div className="max-w-6xl mx-auto w-full flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#C6A15B] uppercase tracking-wider block">
                  {getCategoryLabel(activePhoto.category)} · {activePhoto.date}
                </span>
                <h3 className="text-base sm:text-xl font-bold font-['Manrope'] mt-0.5 truncate">
                  {activePhoto.title}
                </h3>
              </div>
              <button
                onClick={() => setActivePhoto(null)}
                className="bg-rose-950/60 hover:bg-rose-900 text-rose-100 border border-rose-700/50 px-3 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs font-bold shrink-0 min-h-[40px]"
                aria-label="Close image"
              >
                <X className="w-5 h-5" />
                <span className="hidden sm:inline uppercase">Close</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 flex flex-col items-center justify-center gap-6">
            <div className="max-w-5xl w-full flex-1 flex items-center justify-center min-h-[260px]">
              <PersistentImg
                src={activePhoto.imageUrl}
                alt={activePhoto.title}
                className="max-h-[68vh] w-auto max-w-full object-contain rounded-xl shadow-2xl mx-auto"
              />
            </div>

            <div className="max-w-4xl w-full text-left rtl:text-right space-y-1 bg-white/95 p-5 rounded-2xl border border-[#C6A15B]/30">
              <div className="text-xs text-stone-500 font-semibold">
                {t('startDate', currentLang, translations)}: {activePhoto.date}
              </div>
              <p className="text-xs sm:text-sm text-stone-800 leading-relaxed font-light">
                {activePhoto.description}
              </p>
            </div>
          </div>

          <div className="shrink-0 px-4 sm:px-8 py-4 bg-[#071913] border-t border-white/10">
            <div className="max-w-6xl mx-auto w-full flex justify-end">
              <button
                onClick={() => setActivePhoto(null)}
                className="bg-[#C6A15B] hover:bg-[#b59048] text-[#09291F] px-6 py-2.5 rounded-xl text-xs font-bold cursor-pointer uppercase tracking-wider min-h-[42px]"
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
