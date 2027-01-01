/**
 * Danmajen Yabo Official Web Portal
 * Real Visitor Analytics Engine (Zero Baseline Tracking)
 * 
 * Features:
 * - Real-time client-side page navigation tracking
 * - Persistent storage with a zero-baseline reset capability
 * - Deduplication of page refreshes vs genuine unique visits
 * - Automatic session management (30-minute inactivity boundary)
 * - Device category detection (Mobile, Tablet, Desktop)
 * - Referrer and traffic source categorization (Direct, Search, Social, Referrals)
 * - Exclusion of automated bots and authenticated admin users
 */

export interface AnalyticsEvent {
  id: string;
  path: string;
  title: string;
  timestamp: number;
  dateStr: string; // YYYY-MM-DD
  device: 'Desktop' | 'Mobile' | 'Tablet';
  source: string;
  visitorIdShort: string;
}

export interface AnalyticsStore {
  baselineDate: string; // ISO date string of tracking baseline start
  totalPageViews: number;
  totalVisits: number; // Unique visitor sessions
  uniqueVisitors: string[]; // Array of unique visitor IDs
  topPages: Record<string, { path: string; title: string; views: number; lastVisited: string }>;
  deviceCategories: { desktop: number; mobile: number; tablet: number };
  trafficSources: Record<string, number>;
  dailyVisits: Record<string, { views: number; visits: number; date: string }>;
  recentActivity: Array<{
    id: string;
    path: string;
    title: string;
    timestamp: string;
    device: 'Desktop' | 'Mobile' | 'Tablet';
    source: string;
    visitorIdShort: string;
  }>;
}

const VISITOR_ID_KEY = 'danmaje_visitor_id';
const SESSION_ID_KEY = 'danmaje_session_id';
const SESSION_TIMESTAMP_KEY = 'danmaje_session_ts';
let inMemoryVisitorId = '';

const TAB_PAGE_TITLES: Record<string, string> = {
  home: 'Official Home Portal',
  biography: 'Hon. Umar Yusuf Biography & Profile',
  about: 'About the Representative',
  projects: 'Constituency Projects Tracker',
  legislative: 'Legislative Bills & Parliamentary Motions',
  empowerment: 'Empowerment & Welfare Grant Portal',
  news: 'Official News & Press Releases',
  gallery: 'Constituency Media, Photos & Speeches',
  contact: 'Constituency Liaison & Citizen Office',
  privacy: 'Official Privacy Policy',
  terms: 'Terms of Use & Legal Notice',
  accessibility: 'Accessibility Declaration',
};

/**
 * Returns or generates an anonymous per-tab visitor identifier without localStorage.
 */
function getOrCreateVisitorId(): string {
  try {
    let visitorId = sessionStorage.getItem(VISITOR_ID_KEY);
    if (!visitorId) {
      visitorId = inMemoryVisitorId || 'vis_' + Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
      inMemoryVisitorId = visitorId;
      sessionStorage.setItem(VISITOR_ID_KEY, visitorId);
    }
    return visitorId;
  } catch {
    if (!inMemoryVisitorId) {
      inMemoryVisitorId = 'vis_' + Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
    }
    return inMemoryVisitorId;
  }
}

/**
 * Checks if a session is currently active or generates a new session if expired (>30 mins).
 * Returns { sessionId, isNewSession }
 */
function getSessionInfo(): { sessionId: string; isNewSession: boolean } {
  try {
    const now = Date.now();
    const existingSession = sessionStorage.getItem(SESSION_ID_KEY);
    const existingTs = sessionStorage.getItem(SESSION_TIMESTAMP_KEY);

    const THIRTY_MINUTES = 30 * 60 * 1000;
    if (existingSession && existingTs && now - parseInt(existingTs, 10) < THIRTY_MINUTES) {
      sessionStorage.setItem(SESSION_TIMESTAMP_KEY, now.toString());
      return { sessionId: existingSession, isNewSession: false };
    }

    const newSessionId = 'ses_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
    sessionStorage.setItem(SESSION_ID_KEY, newSessionId);
    sessionStorage.setItem(SESSION_TIMESTAMP_KEY, now.toString());
    return { sessionId: newSessionId, isNewSession: true };
  } catch {
    return { sessionId: 'ses_temp', isNewSession: false };
  }
}

/**
 * Detects device category from window & navigator.
 */
function detectDevice(): 'Desktop' | 'Mobile' | 'Tablet' {
  if (typeof window === 'undefined') return 'Desktop';
  const width = window.innerWidth;
  const ua = navigator.userAgent.toLowerCase();

  if (/ipad|tablet|(android(?!.*mobile))/.test(ua) || (width >= 640 && width < 1024)) {
    return 'Tablet';
  }
  if (/mobile|iphone|ipod|android.*mobile|blackberry|phone/.test(ua) || width < 640) {
    return 'Mobile';
  }
  return 'Desktop';
}

/**
 * Classifies traffic source from referrer and URL params.
 */
function detectTrafficSource(): string {
  if (typeof window === 'undefined') return 'Direct';
  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = params.get('utm_source');
    if (utmSource) return utmSource.toUpperCase();

    const ref = document.referrer;
    if (!ref) return 'Direct / Liaison Desk';

    const hostname = new URL(ref).hostname.toLowerCase();
    if (hostname.includes('google')) return 'Google Search';
    if (hostname.includes('bing') || hostname.includes('yahoo')) return 'Search Engine';
    if (hostname.includes('facebook') || hostname.includes('fb.me')) return 'Facebook';
    if (hostname.includes('twitter') || hostname.includes('x.com')) return 'X (Twitter)';
    if (hostname.includes('whatsapp')) return 'WhatsApp Liaison';
    if (hostname.includes('instagram')) return 'Instagram';
    if (hostname.includes(window.location.hostname)) return 'Internal Navigation';

    return hostname.replace('www.', '');
  } catch {
    return 'Direct';
  }
}

/**
 * Creates a pristine zero-baseline analytics store.
 */
export function createZeroBaselineStore(baselineDate?: string): AnalyticsStore {
  return {
    baselineDate: baselineDate || new Date().toISOString(),
    totalPageViews: 0,
    totalVisits: 0,
    uniqueVisitors: [],
    topPages: {},
    deviceCategories: { desktop: 0, mobile: 0, tablet: 0 },
    trafficSources: {},
    dailyVisits: {},
    recentActivity: [],
  };
}

/**
 * Returns an empty analytics baseline structure while live telemetry loads from /api/analytics.
 */
export function getAnalyticsStore(): AnalyticsStore {
  return createZeroBaselineStore();
}

/**
 * No-op retained for backwards compatibility; analytics persist exclusively on the backend server.
 */
export function saveAnalyticsStore(_store: AnalyticsStore): void {
  // Persisted on backend via /api/analytics/track
}

/**
 * Returns an empty zero-baseline analytics store.
 */
export function resetAnalyticsBaseline(): AnalyticsStore {
  return createZeroBaselineStore(new Date().toISOString());
}

// Memory cache to debounce duplicate rapid triggers on same tab in single turn
let lastTrackedTab = '';
let lastTrackedTime = 0;

/**
 * Records a genuine page-view event directly to the backend analytics store.
 */
export function recordPageView(tab: string, customTitle?: string): void {
  if (typeof window === 'undefined') return;

  if (navigator.webdriver) {
    return;
  }

  const now = Date.now();
  if (lastTrackedTab === tab && now - lastTrackedTime < 500) {
    return;
  }
  lastTrackedTab = tab;
  lastTrackedTime = now;

  const visitorId = getOrCreateVisitorId();
  const { isNewSession } = getSessionInfo();
  const device = detectDevice();
  const source = detectTrafficSource();
  const path = `/${tab === 'home' ? '' : tab}`;
  const title = customTitle || TAB_PAGE_TITLES[tab] || `Constituency ${tab.toUpperCase()} Portal`;

  try {
    void fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        path,
        title,
        device,
        source,
        visitorId,
        isNewSession
      })
    }).catch(() => {
      // Telemetry is non-blocking
    });
  } catch {
    // Non-blocking
  }
}
