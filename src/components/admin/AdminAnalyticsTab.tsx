import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  Eye,
  FileCheck,
  Filter,
  Landmark,
  Monitor,
  RefreshCw,
  Smartphone,
  Tablet,
  Trash2,
  Users
} from 'lucide-react';
import {
  ContactSubmission,
  EmpowermentProgram,
  LegislativeRecord,
  NewsArticle,
  ProgramApplication,
  Project
} from '../../types';
import { AnalyticsStore } from '../../utils/analytics';

interface Props {
  analyticsStore: AnalyticsStore;
  analyticsRefreshing: boolean;
  onRefreshAnalytics: () => void;
  onResetAnalytics: () => void;
  isChiefAdmin?: boolean;
  projects?: Project[];
  programs?: EmpowermentProgram[];
  applications?: ProgramApplication[];
  petitions?: ProgramApplication[];
  contacts?: ContactSubmission[];
  legislative?: LegislativeRecord[];
  news?: NewsArticle[];
}

export const AdminAnalyticsTab: React.FC<Props> = ({
  analyticsStore,
  analyticsRefreshing,
  onRefreshAnalytics,
  onResetAnalytics,
  isChiefAdmin = false,
  projects = [],
  programs = [],
  applications = [],
  petitions = [],
  contacts = [],
  legislative = [],
  news = []
}) => {
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7days' | '30days'>('all');
  const [deviceFilter, setDeviceFilter] = useState<'ALL' | 'Mobile' | 'Desktop' | 'Tablet'>('ALL');
  const [activitySearch, setActivitySearch] = useState('');
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const baselineDateFormatted = analyticsStore.baselineDate
    ? new Date(analyticsStore.baselineDate).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : 'Current Baseline';

  // Daily series filtered by time range
  const dailyEntries = useMemo(() => {
    const now = Date.now();
    const todayStr = new Date().toISOString().split('T')[0];
    return Object.values(analyticsStore.dailyVisits || {})
      .filter(d => {
        if (dateFilter === 'all') return true;
        if (dateFilter === 'today') return d.date === todayStr;
        const dateMs = new Date(d.date).getTime();
        if (Number.isNaN(dateMs)) return true;
        const diffDays = (now - dateMs) / (1000 * 60 * 60 * 24);
        if (dateFilter === '7days') return diffDays <= 7;
        if (dateFilter === '30days') return diffDays <= 30;
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [analyticsStore.dailyVisits, dateFilter]);

  const totalViews =
    dateFilter === 'all'
      ? analyticsStore.totalPageViews
      : dailyEntries.reduce((sum, d) => sum + d.views, 0);
  const totalVisits =
    dateFilter === 'all'
      ? analyticsStore.totalVisits
      : dailyEntries.reduce((sum, d) => sum + d.visits, 0);
  const uniqueVisitorsCount = analyticsStore.uniqueVisitors ? analyticsStore.uniqueVisitors.length : 0;
  const pagesPerVisit = totalVisits > 0 ? (totalViews / totalVisits).toFixed(1) : '0.0';

  const pagesList = useMemo(
    () => Object.values(analyticsStore.topPages || {}).sort((a, b) => b.views - a.views),
    [analyticsStore.topPages]
  );
  const topPage = pagesList[0] || null;
  const allTimeViews = Math.max(analyticsStore.totalPageViews, 1);

  const mobileCount = analyticsStore.deviceCategories?.mobile || 0;
  const desktopCount = analyticsStore.deviceCategories?.desktop || 0;
  const tabletCount = analyticsStore.deviceCategories?.tablet || 0;
  const totalDevices = mobileCount + desktopCount + tabletCount;
  const mobilePct = totalDevices > 0 ? Math.round((mobileCount / totalDevices) * 100) : 0;
  const desktopPct = totalDevices > 0 ? Math.round((desktopCount / totalDevices) * 100) : 0;
  const tabletPct = totalDevices > 0 ? Math.round((tabletCount / totalDevices) * 100) : 0;

  const trafficEntries = useMemo(
    () => Object.entries(analyticsStore.trafficSources || {}).sort((a, b) => b[1] - a[1]),
    [analyticsStore.trafficSources]
  );
  const totalTrafficEvents = trafficEntries.reduce((acc, [, count]) => acc + count, 0);

  // Constituency Operations Intelligence (100% real portal records)
  const projectStats = useMemo(() => {
    const completed = projects.filter(p => p.status === 'Completed').length;
    const ongoing = projects.filter(p => p.status === 'Ongoing').length;
    const proposed = projects.filter(p => p.status === 'Proposed' || p.status === 'Suspended').length;
    const total = projects.length;
    const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { completed, ongoing, proposed, total, completionPct };
  }, [projects]);

  const applicationFunnel = useMemo(() => {
    const total = applications.length;
    const underReview = applications.filter(a =>
      [
        'INITIAL REVIEW',
        'DOCUMENT VERIFICATION',
        'ELIGIBILITY ASSESSMENT',
        'FINAL REVIEW',
        'Reviewing',
        'APPROVED'
      ].includes(a.status)
    ).length;
    const finalStageOrApproved = applications.filter(a =>
      ['ELIGIBILITY ASSESSMENT', 'FINAL REVIEW', 'APPROVED'].includes(a.status)
    ).length;
    const approved = applications.filter(a => a.status === 'APPROVED').length;
    const rejected = applications.filter(a => a.status === 'REJECTED' || a.status === 'Declined').length;

    const wardCounts: Record<string, number> = {};
    for (const app of applications) {
      const ward = (app.wardOrTown || app.lga || 'Unspecified Ward').trim();
      wardCounts[ward] = (wardCounts[ward] || 0) + 1;
    }
    const topWards = Object.entries(wardCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);

    return { total, underReview, finalStageOrApproved, approved, rejected, topWards };
  }, [applications]);

  const citizenCasework = useMemo(() => {
    const resolvedPetitions = petitions.filter(p => ['APPROVED', 'COMPLETED', 'RESOLVED'].includes(p.status)).length;
    const resolvedContacts = contacts.filter(c => c.status === 'Resolved' || c.status === 'In Progress').length;
    const totalCases = petitions.length + contacts.length;
    const resolvedCases = resolvedPetitions + resolvedContacts;
    const resolutionRate = totalCases > 0 ? Math.round((resolvedCases / totalCases) * 100) : 0;
    return {
      petitionsTotal: petitions.length,
      resolvedPetitions,
      contactsTotal: contacts.length,
      unreadContacts: contacts.filter(c => c.status === 'Unread').length,
      resolutionRate
    };
  }, [petitions, contacts]);

  const filteredActivity = useMemo(() => {
    const rows = analyticsStore.recentActivity || [];
    return rows.filter(item => {
      if (deviceFilter !== 'ALL' && item.device !== deviceFilter) return false;
      if (activitySearch.trim()) {
        const q = activitySearch.trim().toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.path.toLowerCase().includes(q) ||
          item.source.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [analyticsStore.recentActivity, deviceFilter, activitySearch]);

  // SVG Chart Geometry
  const maxDailyViews = Math.max(...dailyEntries.map(d => d.views), 4);
  const chartHeight = 190;
  const chartWidth = Math.max(dailyEntries.length * 64, 560);
  const padX = 36;
  const padY = 20;
  const plotHeight = chartHeight - padY * 2;
  const plotWidth = chartWidth - padX * 2;

  const handleExportCsv = () => {
    const lines: string[] = [
      'Section,Metric,Value,Details',
      `Traffic,Baseline Started,"${analyticsStore.baselineDate}",Server-Synced Portal Telemetry`,
      `Traffic,Total Page Views,${analyticsStore.totalPageViews},Filtered=${totalViews}`,
      `Traffic,Distinct Visits,${analyticsStore.totalVisits},Filtered=${totalVisits}`,
      `Traffic,Unique Visitors,${uniqueVisitorsCount},All-Time Distinct Browsers`,
      `Traffic,Mobile Views,${mobileCount},${mobilePct}%`,
      `Traffic,Desktop Views,${desktopCount},${desktopPct}%`,
      `Traffic,Tablet Views,${tabletCount},${tabletPct}%`,
      `Constituency,Projects Completed,${projectStats.completed},Total=${projectStats.total}`,
      `Constituency,Empowerment Applications,${applicationFunnel.total},Approved=${applicationFunnel.approved}`,
      `Constituency,Petitions Logged,${citizenCasework.petitionsTotal},Resolved=${citizenCasework.resolvedPetitions}`,
      `Constituency,Citizen Enquiries,${citizenCasework.contactsTotal},Unread=${citizenCasework.unreadContacts}`,
      '',
      'Daily Date,Page Views,Distinct Visits'
    ];
    for (const day of dailyEntries) {
      lines.push(`${day.date},${day.views},${day.visits}`);
    }
    lines.push('', 'Route Path,Page Title,Views,Last Active');
    for (const p of pagesList) {
      lines.push(`"${p.path}","${p.title.replace(/"/g, '""')}",${p.views},"${p.lastVisited}"`);
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `danmaje-portal-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Executive Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-stone-200 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] tracking-tight">
              Portal Analytics &amp; Constituency Intelligence
            </h3>
            <span className="text-xs font-semibold text-stone-500">
              Server-Synchronized · Baseline {baselineDateFormatted}
            </span>
          </div>
          <p className="text-xs text-stone-500 mt-1">
            Live public visitor telemetry combined with empowerment, infrastructure, and citizen casework conversion metrics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onRefreshAnalytics}
            className="bg-white hover:bg-stone-50 text-[#103C2E] px-3.5 py-2 rounded-xl text-xs font-bold border border-stone-300 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C6A15B] ${analyticsRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Export CSV</span>
          </button>

          {isChiefAdmin && (
            <button
              type="button"
              onClick={() => setShowResetConfirm(true)}
              className="bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white px-3.5 py-2 rounded-xl text-xs font-bold border border-rose-200 flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Reset Baseline</span>
            </button>
          )}
        </div>
      </div>

      {/* Time Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-3 rounded-2xl border border-stone-200">
        <div className="flex items-center gap-2 text-xs font-bold text-[#103C2E]">
          <Filter className="w-3.5 h-3.5 text-[#C6A15B]" />
          <span>Traffic Window</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'all', label: 'All Time' },
            { id: 'today', label: 'Today' },
            { id: '7days', label: 'Last 7 Days' },
            { id: '30days', label: 'Last 30 Days' }
          ] as const).map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setDateFilter(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                dateFilter === item.id
                  ? 'bg-[#103C2E] text-white'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Top 4 Executive Traffic KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
            <span>Total Page Views</span>
            <Eye className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {totalViews.toLocaleString()}
          </div>
          <p className="text-[11px] text-stone-500">Authenticated admin views excluded</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
            <span>Distinct Browsing Visits</span>
            <Activity className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {totalVisits.toLocaleString()}
          </div>
          <p className="text-[11px] text-stone-500 tabular-nums">
            Avg {pagesPerVisit} pages per visit
          </p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
            <span>Unique Citizen Visitors</span>
            <Users className="w-4 h-4 text-[#103C2E]" />
          </div>
          <div className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
            {uniqueVisitorsCount.toLocaleString()}
          </div>
          <p className="text-[11px] text-stone-500">Deduplicated browser clients</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-stone-200 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-stone-500">
            <span>Top Portal Section</span>
            <ArrowUpRight className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <div
            className="text-base font-extrabold font-['Manrope'] text-[#103C2E] truncate pt-1"
            title={topPage ? topPage.title : 'Awaiting visitor traffic'}
          >
            {topPage ? topPage.title : 'Awaiting Visits'}
          </div>
          <p className="text-[11px] text-emerald-700 font-semibold tabular-nums">
            {topPage
              ? `${topPage.views.toLocaleString()} views · ${Math.round((topPage.views / allTimeViews) * 100)}% share`
              : 'Zero baseline ready'}
          </p>
        </div>
      </div>

      {/* Interactive SVG Daily Traffic Trend Chart */}
      <div className="bg-white p-6 rounded-2xl border border-stone-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
              Daily Portal Traffic Trend
            </h4>
            <p className="text-xs text-stone-500">
              Page views vs. distinct visitor sessions recorded across public portal sections.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-stone-600 font-medium tabular-nums">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#103C2E]" />
              Page Views
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#C6A15B]" />
              Distinct Visits
            </span>
            <span className="font-mono text-stone-400">{dailyEntries.length} day(s)</span>
          </div>
        </div>

        {dailyEntries.length === 0 ? (
          <div className="py-12 text-center space-y-2 text-xs text-stone-500">
            <BarChart3 className="w-8 h-8 mx-auto text-stone-300" />
            <p className="font-semibold text-stone-700">No traffic recorded for the selected window</p>
            <p className="text-stone-400">
              Public visits to Home, Projects, Legislative, Empowerment, and News automatically appear here.
            </p>
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight + 28}`}
              className="w-full min-w-[520px] h-56 overflow-visible"
              role="img"
              aria-label="Daily page views and distinct visits chart"
            >
              {/* Horizontal Y-gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => {
                const y = padY + plotHeight * (1 - ratio);
                const val = Math.round(maxDailyViews * ratio);
                return (
                  <g key={idx}>
                    <line
                      x1={padX}
                      y1={y}
                      x2={chartWidth - padX}
                      y2={y}
                      stroke="#E7E5E4"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padX - 8}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-stone-400 text-[10px] font-mono"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {/* Bars + Visits Polyline */}
              {dailyEntries.map((day, idx) => {
                const slotW = plotWidth / Math.max(dailyEntries.length, 1);
                const barW = Math.min(34, Math.max(14, slotW * 0.45));
                const cx = padX + slotW * idx + slotW / 2;
                const barH = Math.max(4, (day.views / maxDailyViews) * plotHeight);
                const barY = padY + plotHeight - barH;
                const isHovered = hoveredDayIdx === idx;

                return (
                  <g
                    key={day.date}
                    onMouseEnter={() => setHoveredDayIdx(idx)}
                    onMouseLeave={() => setHoveredDayIdx(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={cx - slotW / 2}
                      y={padY}
                      width={slotW}
                      height={plotHeight}
                      fill="transparent"
                    />
                    <rect
                      x={cx - barW / 2}
                      y={barY}
                      width={barW}
                      height={barH}
                      rx={4}
                      fill={isHovered ? '#09291F' : '#103C2E'}
                      opacity={isHovered ? 1 : 0.88}
                    />
                    <text
                      x={cx}
                      y={chartHeight + 8}
                      textAnchor="middle"
                      className="fill-stone-500 text-[10px] font-mono"
                    >
                      {day.date.slice(5)}
                    </text>
                  </g>
                );
              })}

              {/* Distinct Visits Overlay Line & Points */}
              {dailyEntries.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#C6A15B"
                  strokeWidth={2.25}
                  points={dailyEntries
                    .map((day, idx) => {
                      const slotW = plotWidth / Math.max(dailyEntries.length, 1);
                      const cx = padX + slotW * idx + slotW / 2;
                      const vy = padY + plotHeight - (day.visits / maxDailyViews) * plotHeight;
                      return `${cx},${vy}`;
                    })
                    .join(' ')}
                />
              )}

              {dailyEntries.map((day, idx) => {
                const slotW = plotWidth / Math.max(dailyEntries.length, 1);
                const cx = padX + slotW * idx + slotW / 2;
                const vy = padY + plotHeight - (day.visits / maxDailyViews) * plotHeight;
                return (
                  <circle
                    key={`pt-${day.date}`}
                    cx={cx}
                    cy={vy}
                    r={hoveredDayIdx === idx ? 5 : 3.5}
                    fill="#C6A15B"
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                );
              })}
            </svg>

            {hoveredDayIdx !== null && dailyEntries[hoveredDayIdx] && (
              <div className="mt-2 flex items-center justify-between bg-[#09291F] text-white px-4 py-2 rounded-xl text-xs font-mono tabular-nums">
                <span>Date: {dailyEntries[hoveredDayIdx].date}</span>
                <span>
                  {dailyEntries[hoveredDayIdx].views.toLocaleString()} page views ·{' '}
                  {dailyEntries[hoveredDayIdx].visits.toLocaleString()} distinct visits
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Constituency Operations Intelligence (Real CMS Data) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Citizen Empowerment Conversion Funnel */}
        <div className="lg:col-span-6 bg-white p-6 rounded-2xl border border-stone-200 space-y-5">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Citizen Empowerment Funnel
              </h4>
              <p className="text-xs text-stone-500">
                Real conversion pipeline across {programs.length} active constituency programme(s).
              </p>
            </div>
            <Users className="w-4 h-4 text-[#C6A15B]" />
          </div>

          <div className="space-y-3 text-xs">
            {[
              {
                label: 'Total Applications Logged',
                value: applicationFunnel.total,
                pct: 100,
                barColor: 'bg-[#103C2E]'
              },
              {
                label: 'In Review / Verification',
                value: applicationFunnel.underReview,
                pct:
                  applicationFunnel.total > 0
                    ? Math.round((applicationFunnel.underReview / applicationFunnel.total) * 100)
                    : 0,
                barColor: 'bg-emerald-600'
              },
              {
                label: 'Eligibility & Final Review',
                value: applicationFunnel.finalStageOrApproved,
                pct:
                  applicationFunnel.total > 0
                    ? Math.round((applicationFunnel.finalStageOrApproved / applicationFunnel.total) * 100)
                    : 0,
                barColor: 'bg-[#C6A15B]'
              },
              {
                label: 'Final Grant Approved',
                value: applicationFunnel.approved,
                pct:
                  applicationFunnel.total > 0
                    ? Math.round((applicationFunnel.approved / applicationFunnel.total) * 100)
                    : 0,
                barColor: 'bg-emerald-700'
              }
            ].map(stage => (
              <div key={stage.label} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-stone-700">{stage.label}</span>
                  <span className="font-mono font-bold text-[#103C2E] tabular-nums">
                    {stage.value.toLocaleString()} ({stage.pct}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${stage.barColor}`}
                    style={{ width: `${Math.max(stage.pct, stage.value > 0 ? 4 : 0)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {applicationFunnel.topWards.length > 0 && (
            <div className="pt-3 border-t border-stone-100">
              <span className="text-[11px] font-bold uppercase text-stone-500 block mb-2">
                Top Participating Wards &amp; Towns
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {applicationFunnel.topWards.map(([ward, count]) => (
                  <div
                    key={ward}
                    className="flex items-center justify-between px-3 py-2 bg-stone-50 rounded-xl border border-stone-200/80"
                  >
                    <span className="truncate font-semibold text-[#103C2E]">{ward}</span>
                    <span className="font-mono font-bold text-stone-600 tabular-nums shrink-0 ml-2">
                      {count}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Constituency Delivery & Casework Scorecard */}
        <div className="lg:col-span-6 bg-white p-6 rounded-2xl border border-stone-200 space-y-5">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Constituency Delivery &amp; Casework
              </h4>
              <p className="text-xs text-stone-500">
                Project execution status, legislative output, and citizen enquiry response rate.
              </p>
            </div>
            <Award className="w-4 h-4 text-[#C6A15B]" />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-stone-700">Infrastructure Completion Rate</span>
              <span className="font-mono font-bold text-[#103C2E] tabular-nums">
                {projectStats.completed} / {projectStats.total} projects ({projectStats.completionPct}%)
              </span>
            </div>
            <div className="w-full h-3 bg-stone-100 rounded-full overflow-hidden flex">
              <div
                className="bg-emerald-700 h-full"
                style={{
                  width: `${projectStats.total > 0 ? (projectStats.completed / projectStats.total) * 100 : 0}%`
                }}
                title={`Completed: ${projectStats.completed}`}
              />
              <div
                className="bg-[#C6A15B] h-full"
                style={{
                  width: `${projectStats.total > 0 ? (projectStats.ongoing / projectStats.total) * 100 : 0}%`
                }}
                title={`Ongoing: ${projectStats.ongoing}`}
              />
              <div
                className="bg-stone-300 h-full"
                style={{
                  width: `${projectStats.total > 0 ? (projectStats.proposed / projectStats.total) * 100 : 0}%`
                }}
                title={`Proposed / Other: ${projectStats.proposed}`}
              />
            </div>
            <div className="flex items-center gap-4 text-[11px] text-stone-500 tabular-nums">
              <span>{projectStats.completed} Completed</span>
              <span>{projectStats.ongoing} Ongoing</span>
              <span>{projectStats.proposed} Proposed</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200/80 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-stone-500 font-semibold">
                <span>Legislative</span>
                <Landmark className="w-3.5 h-3.5 text-[#103C2E]" />
              </div>
              <strong className="text-xl font-extrabold text-[#103C2E] block tabular-nums">
                {legislative.length}
              </strong>
              <span className="text-[11px] text-stone-500">Bills &amp; motions</span>
            </div>

            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200/80 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-stone-500 font-semibold">
                <span>Press Releases</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              </div>
              <strong className="text-xl font-extrabold text-[#103C2E] block tabular-nums">
                {news.length}
              </strong>
              <span className="text-[11px] text-stone-500">Published items</span>
            </div>

            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200/80 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-stone-500 font-semibold">
                <span>Casework</span>
                <FileCheck className="w-3.5 h-3.5 text-[#C6A15B]" />
              </div>
              <strong className="text-xl font-extrabold text-[#103C2E] block tabular-nums">
                {citizenCasework.resolutionRate}%
              </strong>
              <span className="text-[11px] text-stone-500 tabular-nums">
                {citizenCasework.unreadContacts} unread msg
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Top Pages & Device/Channel Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Top Pages Data Grid */}
        <div className="lg:col-span-7 bg-white p-6 rounded-2xl border border-stone-200 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Most Visited Portal Sections
              </h4>
              <p className="text-xs text-stone-500">Cumulative view share per route.</p>
            </div>
            <span className="text-xs font-mono font-bold text-stone-500 tabular-nums">
              {pagesList.length} routes
            </span>
          </div>

          {pagesList.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No route visits logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-500 uppercase">
                    <th className="py-2.5 pr-3">Section</th>
                    <th className="py-2.5 px-2">Share</th>
                    <th className="py-2.5 px-2 text-right">Views</th>
                    <th className="py-2.5 pl-2 text-right">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {pagesList.map(page => {
                    const pct = Math.round((page.views / allTimeViews) * 100);
                    return (
                      <tr key={page.path} className="hover:bg-stone-50">
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-[#103C2E]">{page.title}</div>
                          <div className="font-mono text-[11px] text-stone-400">{page.path}</div>
                        </td>
                        <td className="py-2.5 px-2 w-32">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-stone-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#103C2E] rounded-full"
                                style={{ width: `${Math.max(pct, 4)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-stone-500 tabular-nums w-8 text-right">
                              {pct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-bold text-[#103C2E] tabular-nums">
                          {page.views.toLocaleString()}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono text-[11px] text-stone-400 tabular-nums whitespace-nowrap">
                          {page.lastVisited}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Device Viewport & Referral Channels */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white p-6 rounded-2xl border border-stone-200 space-y-4">
            <div className="border-b border-stone-100 pb-3">
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Device Breakdown
              </h4>
              <p className="text-xs text-stone-500">Viewport distribution across citizen sessions.</p>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 bg-stone-50 rounded-xl border border-stone-200/80 space-y-1">
                <Smartphone className="w-4 h-4 mx-auto text-emerald-700" />
                <span className="text-[11px] font-bold text-stone-500 block">Mobile</span>
                <strong className="text-lg font-extrabold text-[#103C2E] block tabular-nums">
                  {mobilePct}%
                </strong>
                <span className="text-[11px] text-stone-400 font-mono tabular-nums">
                  {mobileCount.toLocaleString()}
                </span>
              </div>

              <div className="p-3 bg-stone-50 rounded-xl border border-stone-200/80 space-y-1">
                <Monitor className="w-4 h-4 mx-auto text-[#103C2E]" />
                <span className="text-[11px] font-bold text-stone-500 block">Desktop</span>
                <strong className="text-lg font-extrabold text-[#103C2E] block tabular-nums">
                  {desktopPct}%
                </strong>
                <span className="text-[11px] text-stone-400 font-mono tabular-nums">
                  {desktopCount.toLocaleString()}
                </span>
              </div>

              <div className="p-3 bg-stone-50 rounded-xl border border-stone-200/80 space-y-1">
                <Tablet className="w-4 h-4 mx-auto text-[#C6A15B]" />
                <span className="text-[11px] font-bold text-stone-500 block">Tablet</span>
                <strong className="text-lg font-extrabold text-[#103C2E] block tabular-nums">
                  {tabletPct}%
                </strong>
                <span className="text-[11px] text-stone-400 font-mono tabular-nums">
                  {tabletCount.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="w-full bg-stone-100 h-2.5 rounded-full overflow-hidden flex">
              <div className="bg-emerald-700 h-full" style={{ width: `${mobilePct}%` }} />
              <div className="bg-[#103C2E] h-full" style={{ width: `${desktopPct}%` }} />
              <div className="bg-[#C6A15B] h-full" style={{ width: `${tabletPct}%` }} />
            </div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-stone-200 space-y-4">
            <div className="border-b border-stone-100 pb-3">
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Acquisition Channels
              </h4>
              <p className="text-xs text-stone-500">Detected referrers &amp; direct portal entries.</p>
            </div>

            {trafficEntries.length === 0 ? (
              <div className="py-6 text-center text-xs text-stone-400">
                No referral sources logged yet.
              </div>
            ) : (
              <div className="divide-y divide-stone-100 text-xs">
                {trafficEntries.map(([source, count]) => {
                  const pct = totalTrafficEvents > 0 ? Math.round((count / totalTrafficEvents) * 100) : 0;
                  return (
                    <div key={source} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Compass className="w-3.5 h-3.5 text-[#C6A15B] shrink-0" />
                        <span className="font-semibold text-[#103C2E] truncate">{source}</span>
                      </div>
                      <span className="font-mono font-bold text-stone-600 tabular-nums shrink-0">
                        {count.toLocaleString()} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Visitor Activity Stream */}
      <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-stone-100 pb-4">
          <div>
            <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
              Recent Visitor Telemetry Stream
            </h4>
            <p className="text-xs text-stone-500">
              Latest verified public portal views across visitor devices.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              placeholder="Filter page or source..."
              value={activitySearch}
              onChange={e => setActivitySearch(e.target.value)}
              className="px-3 py-1.5 bg-stone-50 border border-stone-200 rounded-lg text-xs w-44"
            />
            <div className="flex items-center gap-1 bg-stone-100 p-1 rounded-lg">
              {(['ALL', 'Mobile', 'Desktop', 'Tablet'] as const).map(dev => (
                <button
                  key={dev}
                  type="button"
                  onClick={() => setDeviceFilter(dev)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${
                    deviceFilter === dev ? 'bg-[#103C2E] text-white' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {dev}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredActivity.length === 0 ? (
          <div className="py-10 text-center text-xs text-stone-400 space-y-1.5">
            <Clock className="w-7 h-7 mx-auto text-stone-300" />
            <p>No matching visitor events recorded yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-500 uppercase">
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 px-2">Section</th>
                  <th className="py-2.5 px-2">Route</th>
                  <th className="py-2.5 px-2">Device</th>
                  <th className="py-2.5 px-2">Origin</th>
                  <th className="py-2.5 pl-2 text-right">Client ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredActivity.map(act => (
                  <tr key={act.id} className="hover:bg-stone-50">
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-stone-500 tabular-nums whitespace-nowrap">
                      {act.timestamp}
                    </td>
                    <td className="py-2.5 px-2 font-semibold text-[#103C2E] whitespace-nowrap">
                      {act.title}
                    </td>
                    <td className="py-2.5 px-2 font-mono text-[11px] text-stone-500">{act.path}</td>
                    <td className="py-2.5 px-2 font-semibold text-stone-700">{act.device}</td>
                    <td className="py-2.5 px-2 text-stone-600">{act.source}</td>
                    <td className="py-2.5 pl-2 text-right font-mono text-[11px] text-stone-400 tabular-nums">
                      {act.visitorIdShort}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reset Baseline Confirmation Modal */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full border border-rose-200 shadow-xl space-y-4">
            <div className="flex items-center gap-3 text-rose-700">
              <AlertCircle className="w-7 h-7 shrink-0" />
              <div>
                <h4 className="font-['Manrope'] font-extrabold text-base text-rose-950">
                  Reset Server Analytics Baseline
                </h4>
                <span className="text-xs text-rose-700">Starts counting fresh from zero</span>
              </div>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed">
              This clears accumulated visitor pageviews, session tallies, and referrer counts to zero across the server analytics store. Projects, applications, petitions, and enquiries remain untouched.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-stone-600 hover:bg-stone-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetAnalytics();
                  setShowResetConfirm(false);
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
              >
                Confirm Zero Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
