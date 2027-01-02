import { useEffect } from 'react';

interface PageSeoMeta {
  title: string;
  description: string;
  path: string;
}

const SITE_NAME = 'Hon. Umar Yusuf (Danmajen Yabo)';
const DEFAULT_IMAGE = '/portrait_danmaje_yabo_1792063283391.jpg';

const PAGE_SEO: Record<string, PageSeoMeta> = {
  home: {
    title: 'Hon. Umar Yusuf (Danmajen Yabo) | Official Constituency Portal',
    description:
      'Official representative portal for Yabo/Shagari Federal Constituency, Sokoto State — projects, 10th National Assembly bills, empowerment programs, and polling unit updates.',
    path: '/',
  },
  biography: {
    title: 'Biography & Leadership | Hon. Umar Yusuf (Danmajen Yabo)',
    description:
      'Explore the education, career, public service record, and community vision of Hon. Umar Yusuf (Danmajen Yabo), Member, House of Representatives (ADC).',
    path: '/biography',
  },
  about: {
    title: 'Biography & Leadership | Hon. Umar Yusuf (Danmajen Yabo)',
    description:
      'Explore the education, career, public service record, and community vision of Hon. Umar Yusuf (Danmajen Yabo), Member, House of Representatives (ADC).',
    path: '/biography',
  },
  projects: {
    title: 'Constituency Projects | Yabo & Shagari Federal Constituency',
    description:
      'Track water boreholes, solar installations, schools, healthcare clinics, and rural road projects delivered across Yabo and Shagari LGAs.',
    path: '/projects',
  },
  legislative: {
    title: 'Legislative Tracker | Bills & Motions — Danmajen Yabo',
    description:
      'Review sponsored bills, motions, and plenary interventions presented in Nigeria’s 10th House of Representatives for Yabo/Shagari.',
    path: '/legislative',
  },
  empowerment: {
    title: 'Empowerment Programs | Grants, Skills & Support — Danmajen Yabo',
    description:
      'Browse active youth, women, agriculture, and educational empowerment opportunities and apply online across Yabo and Shagari wards.',
    path: '/empowerment',
  },
  news: {
    title: 'Press Releases & News | Office of Hon. Umar Yusuf',
    description:
      'Read verified announcements, constituency briefings, town hall updates, and press statements from the Office of Danmajen Yabo.',
    path: '/news',
  },
  gallery: {
    title: 'Media Gallery & Videos | Hon. Umar Yusuf (Danmajen Yabo)',
    description:
      'View verified photos, project inspection reels, and parliamentary speech recordings from Yabo/Shagari Federal Constituency.',
    path: '/gallery',
  },
  contact: {
    title: 'Contact Constituency Office | Yabo/Shagari Representative',
    description:
      'Reach the constituency liaison office, submit community requests, or connect with Hon. Umar Yusuf’s official representation team.',
    path: '/contact',
  },
  townhall: {
    title: 'Town Hall & Civic Debates | Yabo/Shagari Portal',
    description:
      'Submit civic proposals, vote on local priorities, and join moderated public discussions across all Yabo and Shagari wards.',
    path: '/townhall',
  },
  petitions: {
    title: 'Petition & Ticket Tracker | Danmajen Yabo Office',
    description:
      'File constituency petitions and track official response tickets with real-time case status updates.',
    path: '/petitions',
  },
  gazette: {
    title: 'Parliamentary Gazette Exporter | Official PDF Briefs',
    description:
      'Generate and download verified constituency performance briefs and legislative gazettes in official PDF format.',
    path: '/gazette',
  },
  privacy: {
    title: 'Privacy Policy | Office of Hon. Umar Yusuf (Danmajen Yabo)',
    description: 'Read how citizen submissions, privacy protections, and data safeguards operate on the official portal.',
    path: '/privacy',
  },
  terms: {
    title: 'Terms of Use | Office of Hon. Umar Yusuf (Danmajen Yabo)',
    description: 'Review the official terms governing citizen portal access, verification records, and public content.',
    path: '/terms',
  },
  accessibility: {
    title: 'Accessibility Statement | Hon. Umar Yusuf Portal',
    description: 'Learn about our commitment to readable, mobile-friendly, multilingual access for all constituents.',
    path: '/accessibility',
  },
};

function upsertMeta(selector: string, attrs: Record<string, string>, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    Object.entries(attrs).forEach(([k, v]) => el!.setAttribute(k, v));
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function usePageSeo(currentTab: string): void {
  useEffect(() => {
    const meta = PAGE_SEO[currentTab] || PAGE_SEO.home;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const canonicalUrl = origin ? `${origin}${meta.path}` : meta.path;
    const ogImageUrl = origin ? `${origin}${DEFAULT_IMAGE}` : DEFAULT_IMAGE;

    document.title = meta.title;
    upsertMeta('meta[name="description"]', { name: 'description' }, meta.description);
    upsertMeta('meta[property="og:title"]', { property: 'og:title' }, meta.title);
    upsertMeta('meta[property="og:description"]', { property: 'og:description' }, meta.description);
    upsertMeta('meta[property="og:url"]', { property: 'og:url' }, canonicalUrl);
    upsertMeta('meta[property="og:image"]', { property: 'og:image' }, ogImageUrl);
    upsertMeta('meta[property="og:site_name"]', { property: 'og:site_name' }, SITE_NAME);
    upsertMeta('meta[name="twitter:title"]', { name: 'twitter:title' }, meta.title);
    upsertMeta('meta[name="twitter:description"]', { name: 'twitter:description' }, meta.description);
    upsertMeta('meta[name="twitter:image"]', { name: 'twitter:image' }, ogImageUrl);

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', canonicalUrl);
  }, [currentTab]);
}
