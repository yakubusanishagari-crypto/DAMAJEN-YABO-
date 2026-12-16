import React, { useState } from 'react';
import {
  Activity, AlertCircle, BarChart3, CheckCircle2, Clock, Compass, Eye,
  Filter, Monitor, RefreshCw, Smartphone, Tablet, Trash2, TrendingUp, Users
} from 'lucide-react';
import { AnalyticsStore } from '../../utils/analytics';

interface Props {
  analyticsStore: AnalyticsStore;
  analyticsRefreshing: boolean;
  onRefreshAnalytics: () => void;
  onResetAnalytics: () => void;
}

export const AdminAnalyticsTab: React.FC<Props> = ({
  analyticsStore,
  analyticsRefreshing,
  onRefreshAnalytics,
  onResetAnalytics
}) => {
  const [analyticsDateFilter, setAnalyticsDateFilter] = useState<'all' | 'today' | '7days' | '30days'>('all');
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const totalViews = analyticsStore.totalPageViews;
  const totalVisits = analyticsStore.totalVisits;
  const uniqueVisitorsCount = analyticsStore.uniqueVisitors ? analyticsStore.uniqueVisitors.length : 0;

  const baselineDateFormatted = analyticsStore.baselineDate
    ? new Date(analyticsStore.baselineDate).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : 'Initial Session';

  const pagesList = Object.values(analyticsStore.topPages || {}).sort((a, b) => b.views - a.views);
  const topPage = pagesList[0] || null;

  const totalDevices =
    (analyticsStore.deviceCategories?.mobile || 0) +
    (analyticsStore.deviceCategories?.desktop || 0) +
    (analyticsStore.deviceCategories?.tablet || 0);
  const mobilePct = totalDevices > 0 ? Math.round(((analyticsStore.deviceCategories?.mobile || 0) / totalDevices) * 100) : 0;
  const desktopPct = totalDevices > 0 ? Math.round(((analyticsStore.deviceCategories?.desktop || 0) / totalDevices) * 100) : 0;
  const tabletPct = totalDevices > 0 ? Math.round(((analyticsStore.deviceCategories?.tablet || 0) / totalDevices) * 100) : 0;

  const now = Date.now();
  const dailyEntries = Object.values(analyticsStore.dailyVisits || {})
    .filter(d => {
      if (analyticsDateFilter === 'all') return true;
      const dateMs = new Date(d.date).getTime();
      if (Number.isNaN(dateMs)) return true;
      const diffDays = (now - dateMs) / (1000 * 60 * 60 * 24);
      if (analyticsDateFilter === 'today') return d.date === new Date().toISOString().split('T')[0];
      if (analyticsDateFilter === '7days') return diffDays <= 7;
      if (analyticsDateFilter === '30days') return diffDays <= 30;
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const maxDailyViews = Math.max(...dailyEntries.map(d => d.views), 1);

  const trafficEntries = Object.entries(analyticsStore.trafficSources || {}).sort((a, b) => b[1] - a[1]);
  const totalTrafficEvents = trafficEntries.reduce((acc, curr) => acc + curr[1], 0);

  return (
    <div className="w-full min-w-0 space-y-8 animate-fadeIn">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-stone-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-['Manrope'] font-black text-2xl text-[#103C2E] uppercase tracking-wide">
              2. VISITORS ANALYTICS &amp; TRAFFIC INTELLIGENCE
            </h3>
            <span className="inline-flex items-center gap-1.5 bg-emerald-100 text-emerald-800 text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full border border-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              LIVE EVENT TRACKING ACTIVE
            </span>
          </div>
          <p className="text-xs text-stone-500 mt-1">
            Genuine recorded activity starting from baseline established on <strong className="text-[#103C2E]">{baselineDateFormatted}</strong>. Admin actions and automated crawlers are excluded.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={onRefreshAnalytics}
            className="bg-white hover:bg-stone-50 active:scale-[0.98] text-[#103C2E] px-3.5 py-2 rounded-xl text-xs font-bold border border-stone-300 shadow-xs flex items-center gap-1.5 transition cursor-pointer uppercase tracking-wider"
            title="Poll latest visitor activity"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${analyticsRefreshing ? 'animate-spin' : ''}`} />
            <span>REFRESH DATA</span>
          </button>

          <button
            onClick={() => setShowResetConfirm(true)}
            className="bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white active:scale-[0.98] px-3.5 py-2 rounded-xl text-xs font-bold border border-rose-200 shadow-xs flex items-center gap-1.5 transition cursor-pointer uppercase tracking-wider"
            title="Clear tracking and establish a new zero baseline"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>RESET TO ZERO BASELINE</span>
          </button>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-stone-200 shadow-xs">
        <div className="flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5 text-[#C6A15B]" />
          <span className="text-xs font-black uppercase text-[#103C2E]">TIME RANGE FILTER:</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'today', '7days', '30days'] as const).map(filterKey => (
            <button
              key={filterKey}
              onClick={() => setAnalyticsDateFilter(filterKey)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold uppercase transition cursor-pointer ${
                analyticsDateFilter === filterKey
                  ? 'bg-[#103C2E] text-white shadow-xs'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
              }`}
            >
              {filterKey === 'all' ? 'ALL TIME (ZERO BASELINE)' : filterKey === 'today' ? 'TODAY' : filterKey === '7days' ? 'LAST 7 DAYS' : 'LAST 30 DAYS'}
            </button>
          ))}
        </div>
      </div>

      {/* Top Metric KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm space-y-2 hover:border-[#103C2E]/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-wider text-stone-500">TOTAL PAGE VIEWS</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Eye className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl sm:text-4xl font-black font-['Manrope'] text-[#103C2E]">
            {totalViews.toLocaleString()}
          </div>
          <div className="text-xs text-stone-500 flex items-center gap-1 font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            <span>Verified page navigation events</span>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm space-y-2 hover:border-[#103C2E]/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-wider text-stone-500">TOTAL VISITS</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl sm:text-4xl font-black font-['Manrope'] text-[#103C2E]">
            {totalVisits.toLocaleString()}
          </div>
          <div className="text-xs text-stone-500 flex items-center gap-1 font-medium">
            <span>Distinct 30-min browsing sessions</span>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm space-y-2 hover:border-[#103C2E]/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-wider text-stone-500">UNIQUE VISITORS</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl sm:text-4xl font-black font-['Manrope'] text-[#103C2E]">
            {uniqueVisitorsCount.toLocaleString()}
          </div>
          <div className="text-xs text-stone-500 flex items-center gap-1 font-medium">
            <span>Reliably measurable client devices</span>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm space-y-2 hover:border-[#103C2E]/40 transition">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-wider text-stone-500">TOP-PERFORMING PAGE</span>
            <div className="w-8 h-8 rounded-xl bg-[#C6A15B]/15 text-[#C6A15B] flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-lg font-black font-['Manrope'] text-[#103C2E] truncate" title={topPage ? topPage.title : 'No visits recorded yet'}>
            {topPage ? topPage.title : 'Awaiting Visits'}
          </div>
          <div className="text-xs text-emerald-700 font-bold">
            {topPage ? `${topPage.views} views (${totalViews > 0 ? Math.round((topPage.views / totalViews) * 100) : 0}% of traffic)` : 'Zero baseline initial state'}
          </div>
        </div>
      </div>

      {totalViews === 0 && (
        <div className="bg-emerald-50 border border-emerald-200 p-6 rounded-3xl flex items-start gap-4">
          <div className="p-2.5 rounded-xl bg-emerald-100 text-emerald-800 shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h4 className="font-bold text-[#103C2E] text-sm uppercase">
              GENUINE ZERO-BASELINE TRACKING ACTIVATED
            </h4>
            <p className="text-xs text-stone-600 leading-relaxed">
              The analytics system is configured to record real visitor interactions exclusively. As citizens navigate the public portal, genuine events are logged and reflected here in real time.
            </p>
          </div>
        </div>
      )}

      {/* Visits by Date Timeline */}
      <div className="bg-white p-6 sm:p-7 rounded-3xl border border-stone-200 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h4 className="font-['Manrope'] font-black text-base text-[#103C2E] uppercase">
              VISITS &amp; VIEWS BY DATE (GENUINE RECORDED TIMELINE)
            </h4>
            <span className="text-xs text-stone-500">
              Daily breakdown of genuine public website traffic.
            </span>
          </div>
          <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
            {dailyEntries.length} ACTIVE RECORDING DAY(S)
          </span>
        </div>

        {dailyEntries.length === 0 ? (
          <div className="py-12 text-center text-xs text-stone-400 space-y-2">
            <BarChart3 className="w-8 h-8 mx-auto text-stone-300" />
            <p className="font-medium">No recorded daily traffic yet for this period.</p>
            <p className="text-[11px] text-stone-400">Events appear here automatically as public visitors browse pages.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-end gap-3 h-48 pt-6 pb-2 px-2 border-b border-stone-200 overflow-x-auto">
              {dailyEntries.map((day, idx) => {
                const heightPct = Math.max(Math.round((day.views / maxDailyViews) * 100), 12);
                return (
                  <div key={idx} className="flex-1 min-w-[50px] max-w-[90px] flex flex-col items-center gap-2 group h-full justify-end">
                    <span className="text-[10px] font-bold text-stone-500 group-hover:text-[#103C2E]">
                      {day.views}
                    </span>
                    <div
                      style={{ height: `${heightPct}%` }}
                      className="w-full bg-gradient-to-t from-[#103C2E] to-emerald-600 rounded-t-xl transition-all duration-300 group-hover:brightness-110 shadow-xs relative"
                    >
                      <div className="opacity-0 group-hover:opacity-100 absolute -top-8 left-1/2 -translate-x-1/2 bg-[#09291F] text-white text-[10px] px-2 py-0.5 rounded shadow whitespace-nowrap pointer-events-none z-10 transition">
                        {day.views} views • {day.visits} visits
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-stone-500 truncate w-full text-center">
                      {day.date.substring(5)}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-xs text-stone-500 pt-1">
              <span>Baseline Date: {dailyEntries[0]?.date || 'Today'}</span>
              <span className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded bg-[#103C2E]"></span>
                <span>Daily Recorded Views</span>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Top Pages & Device Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white p-6 sm:p-7 rounded-3xl border border-stone-200 shadow-sm space-y-5">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-black text-base text-[#103C2E] uppercase">
                TOP-PERFORMING WEBSITE PAGES
              </h4>
              <span className="text-xs text-stone-500">
                Ranked by total genuine page-view volume.
              </span>
            </div>
            <span className="text-xs font-bold text-[#103C2E] bg-stone-100 px-2.5 py-1 rounded-lg">
              {pagesList.length} PAGES TRACKED
            </span>
          </div>

          {pagesList.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No pages recorded yet. Navigate the website to start recording.
            </div>
          ) : (
            <div className="space-y-3">
              {pagesList.map((p, idx) => {
                const pct = totalViews > 0 ? Math.round((p.views / totalViews) * 100) : 0;
                return (
                  <div key={idx} className="p-3.5 bg-stone-50 hover:bg-stone-100/80 rounded-2xl border border-stone-200/80 space-y-2 transition">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="w-5 h-5 rounded-md bg-[#103C2E] text-white text-[10px] font-black flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <strong className="text-xs sm:text-sm font-bold text-[#103C2E] truncate block">
                            {p.title}
                          </strong>
                        </div>
                        <span className="text-[11px] font-mono text-stone-500 pl-7 block">
                          {p.path}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="bg-[#103C2E] text-white text-xs font-black px-2.5 py-1 rounded-lg inline-block">
                          {p.views.toLocaleString()} VIEWS
                        </span>
                        <span className="text-[10px] text-stone-400 block pt-0.5">
                          {pct}% OF TRAFFIC
                        </span>
                      </div>
                    </div>
                    <div className="w-full bg-stone-200 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-gradient-to-r from-emerald-600 to-[#C6A15B] h-full rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(pct, 4)}%` }}
                      ></div>
                    </div>
                    <div className="text-[10px] text-stone-400 flex items-center justify-between">
                      <span>Last Activity: {p.lastVisited}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm space-y-5">
            <div className="border-b border-stone-100 pb-3">
              <h4 className="font-['Manrope'] font-black text-base text-[#103C2E] uppercase">
                DEVICE CATEGORIES
              </h4>
              <span className="text-xs text-stone-500">
                Measured device viewport categories.
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 text-center space-y-1">
                <Smartphone className="w-5 h-5 mx-auto text-emerald-700" />
                <span className="text-[11px] font-black uppercase text-stone-500 block">MOBILE</span>
                <strong className="text-lg font-black text-[#103C2E] block">{mobilePct}%</strong>
                <span className="text-[10px] text-stone-400 font-medium">({analyticsStore.deviceCategories?.mobile || 0} views)</span>
              </div>

              <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 text-center space-y-1">
                <Monitor className="w-5 h-5 mx-auto text-blue-700" />
                <span className="text-[11px] font-black uppercase text-stone-500 block">DESKTOP</span>
                <strong className="text-lg font-black text-[#103C2E] block">{desktopPct}%</strong>
                <span className="text-[10px] text-stone-400 font-medium">({analyticsStore.deviceCategories?.desktop || 0} views)</span>
              </div>

              <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 text-center space-y-1">
                <Tablet className="w-5 h-5 mx-auto text-amber-700" />
                <span className="text-[11px] font-black uppercase text-stone-500 block">TABLET</span>
                <strong className="text-lg font-black text-[#103C2E] block">{tabletPct}%</strong>
                <span className="text-[10px] text-stone-400 font-medium">({analyticsStore.deviceCategories?.tablet || 0} views)</span>
              </div>
            </div>

            <div className="w-full bg-stone-100 h-3 rounded-full overflow-hidden flex">
              <div className="bg-emerald-600 h-full" style={{ width: `${mobilePct}%` }} title={`Mobile: ${mobilePct}%`}></div>
              <div className="bg-blue-600 h-full" style={{ width: `${desktopPct}%` }} title={`Desktop: ${desktopPct}%`}></div>
              <div className="bg-amber-500 h-full" style={{ width: `${tabletPct}%` }} title={`Tablet: ${tabletPct}%`}></div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm space-y-4">
            <div className="border-b border-stone-100 pb-3">
              <h4 className="font-['Manrope'] font-black text-base text-[#103C2E] uppercase">
                TRAFFIC SOURCES &amp; REFERRALS
              </h4>
              <span className="text-xs text-stone-500">
                Identified traffic origins and channels.
              </span>
            </div>

            {trafficEntries.length === 0 ? (
              <div className="py-6 text-center text-xs text-stone-400">
                No traffic source events recorded yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {trafficEntries.map(([source, count], idx) => {
                  const sourcePct = totalTrafficEvents > 0 ? Math.round((count / totalTrafficEvents) * 100) : 0;
                  return (
                    <div key={idx} className="flex items-center justify-between p-3 bg-stone-50 rounded-xl border border-stone-200/80 text-xs">
                      <div className="flex items-center gap-2">
                        <Compass className="w-3.5 h-3.5 text-[#C6A15B]" />
                        <span className="font-bold text-[#103C2E] uppercase">{source}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-stone-700">{count} visits</span>
                        <span className="text-[10px] bg-stone-200 text-stone-700 px-2 py-0.5 rounded-full font-bold">
                          {sourcePct}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Real-Time Visitor Activity Stream */}
      <div className="bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden space-y-4 p-6 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-100 pb-4">
          <div>
            <h4 className="font-['Manrope'] font-black text-base text-[#103C2E] uppercase flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#C6A15B]" />
              <span>RECENT VISITOR ACTIVITY (REAL-TIME AUDIT STREAM)</span>
            </h4>
            <p className="text-xs text-stone-500 mt-0.5">
              Live stream of the latest recorded visitor pageviews across the portal.
            </p>
          </div>
          <span className="text-xs font-bold text-[#103C2E] bg-stone-100 px-3 py-1 rounded-full border border-stone-200">
            SHOWING LATEST {analyticsStore.recentActivity?.length || 0} EVENTS
          </span>
        </div>

        {!analyticsStore.recentActivity || analyticsStore.recentActivity.length === 0 ? (
          <div className="py-12 text-center text-xs text-stone-400 space-y-2">
            <Clock className="w-8 h-8 mx-auto text-stone-300" />
            <p className="font-medium">No recent visitor activity recorded yet.</p>
            <p className="text-[11px] text-stone-400">Events appear here automatically as visitors navigate.</p>
          </div>
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#103C2E] text-white">
                  <th className="p-3.5 uppercase text-[11px] font-black tracking-wider">TIMESTAMP</th>
                  <th className="p-3.5 uppercase text-[11px] font-black tracking-wider">PAGE / SECTION</th>
                  <th className="p-3.5 uppercase text-[11px] font-black tracking-wider">PATH</th>
                  <th className="p-3.5 uppercase text-[11px] font-black tracking-wider">DEVICE</th>
                  <th className="p-3.5 uppercase text-[11px] font-black tracking-wider">TRAFFIC ORIGIN</th>
                  <th className="p-3.5 uppercase text-[11px] font-black tracking-wider text-right">VISITOR ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {analyticsStore.recentActivity.map((act) => (
                  <tr key={act.id} className="hover:bg-stone-50 transition">
                    <td className="p-3.5 font-mono text-stone-500 whitespace-nowrap">{act.timestamp}</td>
                    <td className="p-3.5 font-bold text-[#103C2E] whitespace-nowrap">{act.title}</td>
                    <td className="p-3.5 font-mono text-stone-500">{act.path}</td>
                    <td className="p-3.5">
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-[#103C2E]/10 text-[#103C2E]">
                        {act.device}
                      </span>
                    </td>
                    <td className="p-3.5 text-stone-600 font-semibold uppercase text-[11px]">{act.source}</td>
                    <td className="p-3.5 text-right font-mono text-stone-400 text-[11px]">{act.visitorIdShort}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reset Confirmation Modal */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full border border-rose-300 shadow-2xl space-y-5">
            <div className="flex items-center gap-3 text-rose-600">
              <AlertCircle className="w-8 h-8 shrink-0" />
              <div>
                <h4 className="font-['Manrope'] font-black text-lg text-rose-900 uppercase">
                  CONFIRM ANALYTICS RESET
                </h4>
                <span className="text-xs text-rose-700">Establish New Zero Baseline</span>
              </div>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed">
              Are you sure you want to reset visitor analytics? This will reset all page views, unique visits, and traffic history to a fresh zero baseline starting from this exact moment. All database items remain completely preserved.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-stone-600 hover:bg-stone-100 transition cursor-pointer uppercase"
              >
                CANCEL
              </button>
              <button
                onClick={() => {
                  onResetAnalytics();
                  setShowResetConfirm(false);
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white px-5 py-2 rounded-xl text-xs font-black transition shadow-sm cursor-pointer uppercase tracking-wider"
              >
                CONFIRM RESET TO ZERO
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
