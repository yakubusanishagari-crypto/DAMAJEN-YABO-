import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  FileText,
  HeartHandshake,
  Image as ImageIcon,
  Newspaper,
  Search,
  X,
} from 'lucide-react';
import type {
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  Project,
} from '../types';
import type { Language } from '../utils/i18n';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (tab: string) => void;
  projects: Project[];
  legislative: LegislativeRecord[];
  programs: EmpowermentProgram[];
  news: NewsArticle[];
  gallery: GalleryItem[];
  currentLang: Language;
}

type ResultCategory = 'All' | 'Projects' | 'Bills' | 'Empowerment' | 'News' | 'Media';

interface SearchResultItem {
  id: string;
  category: Exclude<ResultCategory, 'All'>;
  title: string;
  subtitle: string;
  targetTab: string;
}

export const GlobalSearchModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onNavigate,
  projects,
  legislative,
  programs,
  news,
  gallery,
  currentLang,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ResultCategory>('All');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTimeout(() => inputRef.current?.focus(), 40);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const allItems = useMemo<SearchResultItem[]>(() => {
    const out: SearchResultItem[] = [];
    for (const p of projects) {
      out.push({
        id: `proj-${p.id}`,
        category: 'Projects',
        title: p.title,
        subtitle: [p.location, p.category, p.status].filter(Boolean).join(' · '),
        targetTab: 'projects',
      });
    }
    for (const l of legislative) {
      out.push({
        id: `leg-${l.id}`,
        category: 'Bills',
        title: l.title,
        subtitle: [l.category, l.status, l.date].filter(Boolean).join(' · '),
        targetTab: 'legislative',
      });
    }
    for (const pr of programs) {
      out.push({
        id: `prog-${pr.id}`,
        category: 'Empowerment',
        title: pr.title,
        subtitle: [pr.category, pr.status, pr.deadline].filter(Boolean).join(' · '),
        targetTab: 'empowerment',
      });
    }
    for (const n of news) {
      out.push({
        id: `news-${n.id}`,
        category: 'News',
        title: n.title,
        subtitle: [n.category, n.date].filter(Boolean).join(' · '),
        targetTab: 'news',
      });
    }
    for (const g of gallery) {
      out.push({
        id: `gal-${g.id}`,
        category: 'Media',
        title: g.title || g.description || 'Constituency Media Item',
        subtitle: [g.type === 'video' ? 'Video' : 'Photo', g.category, g.date].filter(Boolean).join(' · '),
        targetTab: 'gallery',
      });
    }
    return out;
  }, [projects, legislative, programs, news, gallery]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems
      .filter((item) => {
        if (category !== 'All' && item.category !== category) return false;
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [allItems, query, category]);

  if (!isOpen) return null;

  const placeholder =
    currentLang === 'ha'
      ? 'Binciki ayyuka, kudurori, tallafi, ko labarai...'
      : currentLang === 'ar'
      ? 'ابحث في المشاريع، القوانين، التمكين، أو الأخبار...'
      : 'Search projects, bills, empowerment programs, news, or media...';

  const categoryIcon = (cat: Exclude<ResultCategory, 'All'>) => {
    switch (cat) {
      case 'Projects':
        return <Building2 className="w-4 h-4 text-[#103C2E]" />;
      case 'Bills':
        return <FileText className="w-4 h-4 text-[#103C2E]" />;
      case 'Empowerment':
        return <HeartHandshake className="w-4 h-4 text-[#103C2E]" />;
      case 'News':
        return <Newspaper className="w-4 h-4 text-[#103C2E]" />;
      case 'Media':
        return <ImageIcon className="w-4 h-4 text-[#103C2E]" />;
    }
  };

  const categories: ResultCategory[] = ['All', 'Projects', 'Bills', 'Empowerment', 'News', 'Media'];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 pt-12 sm:pt-20"
      role="dialog"
      aria-modal="true"
      aria-label="Global Portal Search"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[82dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-stone-200 bg-[#FAF9F5]">
          <Search className="w-5 h-5 text-[#103C2E] shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="flex-1 min-w-0 bg-transparent text-sm sm:text-base text-[#103C2E] placeholder:text-stone-400 focus:outline-none"
            aria-label="Search portal content"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs font-semibold text-stone-500 hover:text-stone-800 px-2 py-1 cursor-pointer"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 cursor-pointer"
            aria-label="Close search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="px-4 py-2.5 border-b border-stone-100 flex items-center gap-1.5 overflow-x-auto bg-white">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                category === cat
                  ? 'bg-[#103C2E] text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-[#103C2E]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto divide-y divide-stone-100">
          {results.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-1.5">
              <p className="text-sm font-semibold text-[#103C2E]">No matching records found</p>
              <p className="text-xs text-stone-500">Try a different keyword or select “All” categories.</p>
            </div>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.targetTab);
                  onClose();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="w-full px-4 py-3.5 text-left hover:bg-emerald-50/60 transition flex items-center justify-between gap-3 cursor-pointer min-h-[56px]"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-stone-100 flex items-center justify-center shrink-0 mt-0.5">
                    {categoryIcon(item.category)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#103C2E] truncate">{item.title}</div>
                    <div className="text-xs text-stone-500 truncate mt-0.5">
                      <span>{item.category}</span>
                      {item.subtitle ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{item.subtitle}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-stone-400 shrink-0" />
              </button>
            ))
          )}
        </div>

        {/* Quiet Footer */}
        <div className="px-4 py-2.5 bg-[#FAF9F5] border-t border-stone-200 flex items-center justify-between text-[11px] text-stone-500">
          <span className="tabular-nums">{results.length} result{results.length === 1 ? '' : 's'} shown</span>
          <span>Press Esc to close · Ctrl+K to search</span>
        </div>
      </div>
    </div>
  );
};
