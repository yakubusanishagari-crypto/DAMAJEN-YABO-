import React from 'react';
import {
  Activity,
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  FileCheck,
  FileText,
  Landmark,
  Mail,
  Shield,
  Users
} from 'lucide-react';
import {
  ContactSubmission,
  ElectionReport,
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  PollingUnitAgentLink,
  ProgramApplication,
  Project,
  TownHallTopic
} from '../../types';
import { AuthAuditLogItem } from '../../utils/adminAuth';
import { AnalyticsStore } from '../../utils/analytics';
import { DashboardTab, LocalActivityLog } from './types';

interface Props {
  projects: Project[];
  news: NewsArticle[];
  legislative: LegislativeRecord[];
  programs: EmpowermentProgram[];
  applications: ProgramApplication[];
  petitions?: ProgramApplication[];
  contacts: ContactSubmission[];
  gallery: GalleryItem[];
  townHallTopics?: TownHallTopic[];
  agents?: PollingUnitAgentLink[];
  electionReports?: ElectionReport[];
  openElectionIncidents?: number;
  analyticsStore?: AnalyticsStore;
  allowedTabs: DashboardTab[];
  setActiveTab: (tab: DashboardTab) => void;
  activityLogs: LocalActivityLog[];
  serverAuditLogs: AuthAuditLogItem[];
}

export const AdminOverviewTab: React.FC<Props> = ({
  projects,
  news,
  legislative,
  programs,
  applications,
  petitions = [],
  contacts,
  gallery,
  townHallTopics = [],
  agents = [],
  electionReports = [],
  openElectionIncidents = 0,
  analyticsStore,
  allowedTabs,
  setActiveTab,
  activityLogs,
  serverAuditLogs
}) => {
  const pendingApplications = applications.filter(
    a => a.status === 'SUBMITTED' || a.status === 'INITIAL REVIEW'
  ).length;
  const approvedApplications = applications.filter(a => a.status === 'APPROVED').length;
  const completedProjects = projects.filter(p => p.status === 'Completed').length;
  const openPetitions = petitions.filter(
    p => !['APPROVED', 'COMPLETED', 'RESOLVED', 'REJECTED'].includes(p.status)
  ).length;
  const unreadContacts = contacts.filter(c => c.status === 'Unread').length;
  const openTownHallCount = townHallTopics.filter(t => t.status === 'Open').length;
  const pendingIdCards = agents.filter(a => a.idCardStatus === 'PENDING_APPROVAL').length;
  const pendingReportsCount = electionReports.filter(
    r => !r.verificationStatus || r.verificationStatus === 'PENDING' || r.evidenceVerifiedStatus === 'PENDING_REVIEW'
  ).length;
  const featuredBroadcastCount = gallery.filter(g => g.showOnHomepage).length;

  const recentFeed =
    activityLogs.length > 0
      ? activityLogs.slice(0, 6).map(l => ({
          id: l.id,
          title: l.action,
          actor: `${l.user} · ${l.role}`,
          timestamp: l.timestamp
        }))
      : serverAuditLogs.slice(0, 6).map(s => ({
          id: s.id,
          title: s.action,
          actor: `${s.email} · ${s.status}`,
          timestamp: s.timestamp.replace('T', ' ').slice(0, 16)
        }));

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Executive Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-5">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] tracking-tight">
            Executive Overview &amp; Constituency Control
          </h3>
          <p className="text-xs text-stone-500 mt-1">
            Live database totals, pending citizen dossiers, and administrative activity across all portal modules.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {allowedTabs.includes('analytics') && (
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className="bg-white hover:bg-stone-50 text-[#103C2E] px-3.5 py-2 rounded-xl text-xs font-bold border border-stone-300 flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#C6A15B]" />
              <span>View Traffic Analytics</span>
            </button>
          )}
          {allowedTabs.includes('cybersecurity') && (
            <button
              type="button"
              onClick={() => setActiveTab('cybersecurity')}
              className="bg-[#103C2E] hover:bg-[#09291F] text-white px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
            >
              <Shield className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Security Operations</span>
            </button>
          )}
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          {
            tab: 'projects' as DashboardTab,
            label: 'Projects',
            value: projects.length,
            sub: `${completedProjects} completed`,
            icon: Award
          },
          {
            tab: 'news' as DashboardTab,
            label: 'Press & News',
            value: news.length,
            sub: 'Published releases',
            icon: FileText
          },
          {
            tab: 'legislative' as DashboardTab,
            label: 'Legislative',
            value: legislative.length,
            sub: 'Bills & motions',
            icon: Landmark
          },
          {
            tab: 'empowerment' as DashboardTab,
            label: 'Programmes',
            value: programs.length,
            sub: 'Active schemes',
            icon: Users
          },
          {
            tab: 'applications' as DashboardTab,
            label: 'Applications',
            value: applications.length,
            sub: `${approvedApplications} approved`,
            icon: CheckCircle2
          },
          {
            tab: 'enquiries' as DashboardTab,
            label: 'Enquiries',
            value: contacts.length,
            sub: `${unreadContacts} unread`,
            icon: Mail
          }
        ].map(card => {
          const Icon = card.icon;
          const clickable = allowedTabs.includes(card.tab);
          return (
            <button
              key={card.tab}
              type="button"
              disabled={!clickable}
              onClick={() => clickable && setActiveTab(card.tab)}
              className={`text-left bg-white p-5 rounded-2xl border border-stone-200 transition space-y-1.5 ${
                clickable
                  ? 'hover:border-[#103C2E]/50 hover:bg-stone-50/40 cursor-pointer'
                  : 'cursor-default'
              }`}
            >
              <div className="flex justify-between items-center text-stone-500">
                <span className="text-[11px] font-bold uppercase tracking-wide">{card.label}</span>
                <Icon className="w-4 h-4 text-[#C6A15B]" />
              </div>
              <strong className="text-3xl font-extrabold font-['Manrope'] text-[#103C2E] block tabular-nums">
                {card.value.toLocaleString()}
              </strong>
              <span className="text-[11px] text-stone-500 font-medium block tabular-nums">
                {card.sub}
              </span>
            </button>
          );
        })}
      </div>

      {/* Portal Traffic Snapshot Strip */}
      {analyticsStore && (
        <div className="bg-white rounded-2xl border border-stone-200 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <span className="text-[11px] font-bold uppercase text-stone-400 block">
                Portal Page Views
              </span>
              <strong className="text-xl font-extrabold text-[#103C2E] font-['Manrope'] tabular-nums">
                {analyticsStore.totalPageViews.toLocaleString()}
              </strong>
            </div>
            <div className="h-8 w-px bg-stone-200 hidden sm:block" />
            <div>
              <span className="text-[11px] font-bold uppercase text-stone-400 block">
                Distinct Visits
              </span>
              <strong className="text-xl font-extrabold text-[#103C2E] font-['Manrope'] tabular-nums">
                {analyticsStore.totalVisits.toLocaleString()}
              </strong>
            </div>
            <div className="h-8 w-px bg-stone-200 hidden sm:block" />
            <div>
              <span className="text-[11px] font-bold uppercase text-stone-400 block">
                Unique Browsers
              </span>
              <strong className="text-xl font-extrabold text-[#103C2E] font-['Manrope'] tabular-nums">
                {(analyticsStore.uniqueVisitors || []).length.toLocaleString()}
              </strong>
            </div>
            <div className="h-8 w-px bg-stone-200 hidden sm:block" />
            <div>
              <span className="text-[11px] font-bold uppercase text-stone-400 block">
                Open Petitions
              </span>
              <strong className="text-xl font-extrabold text-[#103C2E] font-['Manrope'] tabular-nums">
                {openPetitions.toLocaleString()}
              </strong>
            </div>
          </div>

          {allowedTabs.includes('analytics') && (
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className="text-xs font-bold text-[#103C2E] hover:text-[#09291F] flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>Open Full Analytics</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Activity Feed & Priority Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Recent Administrative &amp; Security Events
              </h4>
              <p className="text-xs text-stone-500">Latest server-logged admin actions and auth events.</p>
            </div>
            <Activity className="w-4 h-4 text-[#C6A15B]" />
          </div>

          {recentFeed.length === 0 ? (
            <div className="py-8 text-center text-xs text-stone-400">
              No administrative activity recorded in this session yet.
            </div>
          ) : (
            <div className="divide-y divide-stone-100">
              {recentFeed.map(item => (
                <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <strong className="text-[#103C2E] font-semibold block truncate">
                      {item.title}
                    </strong>
                    <span className="text-stone-400 text-[11px] block truncate">{item.actor}</span>
                  </div>
                  <span className="text-stone-400 font-mono text-[11px] shrink-0 tabular-nums">
                    {item.timestamp}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div>
              <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
                Priority Constituency Queue
              </h4>
              <p className="text-xs text-stone-500">Items requiring administrative verification or response.</p>
            </div>
            <Clock className="w-4 h-4 text-[#C6A15B]" />
          </div>

          <div className="space-y-3">
            <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200/80 flex items-center justify-between gap-3">
              <div>
                <strong className="text-amber-950 block text-xs">
                  Empowerment Applicant Dossiers
                </strong>
                <span className="text-amber-800 text-[11px] tabular-nums">
                  {pendingApplications} dossier(s) awaiting initial review
                </span>
              </div>
              {allowedTabs.includes('applications') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('applications')}
                  className="bg-amber-700 hover:bg-amber-800 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer shrink-0"
                >
                  Review
                </button>
              )}
            </div>

            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 flex items-center justify-between gap-3">
              <div>
                <strong className="text-[#103C2E] block text-xs">
                  Constituency Petitions &amp; Service Tickets
                </strong>
                <span className="text-stone-600 text-[11px] tabular-nums">
                  {openPetitions} open ticket(s) out of {petitions.length} total
                </span>
              </div>
              {allowedTabs.includes('petitions') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('petitions')}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer shrink-0 inline-flex items-center gap-1"
                >
                  <FileCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>Open</span>
                </button>
              )}
            </div>

            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 flex items-center justify-between gap-3">
              <div>
                <strong className="text-[#103C2E] block text-xs">
                  Homepage Video Broadcasts
                </strong>
                <span className="text-stone-600 text-[11px] tabular-nums">
                  {featuredBroadcastCount} featured broadcast active on homepage
                </span>
              </div>
              {allowedTabs.includes('gallery') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('gallery')}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer shrink-0"
                >
                  Manage
                </button>
              )}
            </div>

            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 flex items-center justify-between gap-3">
              <div>
                <strong className="text-[#103C2E] block text-xs">Citizen Enquiries Inbox</strong>
                <span className="text-stone-600 text-[11px] tabular-nums">
                  {unreadContacts} unread · {contacts.length} total messages
                </span>
              </div>
              {allowedTabs.includes('enquiries') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('enquiries')}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer shrink-0"
                >
                  Inbox
                </button>
              )}
            </div>

            {allowedTabs.includes('townhall') && (
              <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 flex items-center justify-between gap-3">
                <div>
                  <strong className="text-[#103C2E] block text-xs">Town Hall Proposals</strong>
                  <span className="text-stone-600 text-[11px] tabular-nums">
                    {openTownHallCount} open · {townHallTopics.length} total forum topics
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('townhall')}
                  className="bg-white hover:bg-stone-100 text-[#103C2E] border border-stone-300 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer shrink-0"
                >
                  Moderate
                </button>
              </div>
            )}

            {allowedTabs.includes('election') && (
              <div className="p-3.5 bg-emerald-50/80 rounded-xl border border-emerald-200 flex items-center justify-between gap-3">
                <div>
                  <strong className="text-[#103C2E] block text-xs">
                    Election Command &amp; Agent Credentials
                  </strong>
                  <span className="text-emerald-900 text-[11px] tabular-nums">
                    {pendingIdCards} ID card(s) · {pendingReportsCount} report/EC8A · {openElectionIncidents} open incident(s)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('election')}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer shrink-0"
                >
                  Command
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
