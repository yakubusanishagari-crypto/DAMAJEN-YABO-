import React from 'react';
import {
  Activity, Award, CheckCircle, CheckCircle2, Clock, FileText, Landmark, Mail, Users
} from 'lucide-react';
import {
  ContactSubmission,
  EmpowermentProgram,
  GalleryItem,
  LegislativeRecord,
  NewsArticle,
  ProgramApplication,
  Project
} from '../../types';
import { AuthAuditLogItem } from '../../utils/adminAuth';
import { DashboardTab, LocalActivityLog } from './types';

interface Props {
  projects: Project[];
  news: NewsArticle[];
  legislative: LegislativeRecord[];
  programs: EmpowermentProgram[];
  applications: ProgramApplication[];
  contacts: ContactSubmission[];
  gallery: GalleryItem[];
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
  contacts,
  gallery,
  allowedTabs,
  setActiveTab,
  activityLogs,
  serverAuditLogs
}) => {
  return (
    <div className="w-full min-w-0 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-4">
        <div>
          <h3 className="font-['Manrope'] font-extrabold text-2xl text-[#103C2E] uppercase">
            1. SYSTEM OVERVIEW &amp; EXECUTIVE CONTROL
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Real-time operational summary, database metrics, and key performance indicators.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full text-xs font-bold shrink-0">
          <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> All Portal Services Operational
        </span>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div
          onClick={() => allowedTabs.includes('projects') && setActiveTab('projects')}
          className={`bg-white p-5 rounded-2xl border border-stone-200 shadow-sm transition space-y-1 ${allowedTabs.includes('projects') ? 'hover:border-[#103C2E] hover:shadow-md cursor-pointer' : ''}`}
        >
          <div className="flex justify-between items-center text-stone-400">
            <span className="text-[10px] font-bold uppercase">Projects</span>
            <Award className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <strong className="text-3xl font-extrabold text-[#103C2E] block">{projects.length}</strong>
          <span className="text-[10px] text-emerald-600 font-semibold">Active Records</span>
        </div>

        <div
          onClick={() => allowedTabs.includes('news') && setActiveTab('news')}
          className={`bg-white p-5 rounded-2xl border border-stone-200 shadow-sm transition space-y-1 ${allowedTabs.includes('news') ? 'hover:border-[#103C2E] hover:shadow-md cursor-pointer' : ''}`}
        >
          <div className="flex justify-between items-center text-stone-400">
            <span className="text-[10px] font-bold uppercase">News Articles</span>
            <FileText className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <strong className="text-3xl font-extrabold text-[#103C2E] block">{news.length}</strong>
          <span className="text-[10px] text-emerald-600 font-semibold">Press Releases</span>
        </div>

        <div
          onClick={() => allowedTabs.includes('legislative') && setActiveTab('legislative')}
          className={`bg-white p-5 rounded-2xl border border-stone-200 shadow-sm transition space-y-1 ${allowedTabs.includes('legislative') ? 'hover:border-[#103C2E] hover:shadow-md cursor-pointer' : ''}`}
        >
          <div className="flex justify-between items-center text-stone-400">
            <span className="text-[10px] font-bold uppercase">Legislative</span>
            <Landmark className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <strong className="text-3xl font-extrabold text-[#103C2E] block">{legislative.length}</strong>
          <span className="text-[10px] text-emerald-600 font-semibold">Bills &amp; Motions</span>
        </div>

        <div
          onClick={() => allowedTabs.includes('empowerment') && setActiveTab('empowerment')}
          className={`bg-white p-5 rounded-2xl border border-stone-200 shadow-sm transition space-y-1 ${allowedTabs.includes('empowerment') ? 'hover:border-[#103C2E] hover:shadow-md cursor-pointer' : ''}`}
        >
          <div className="flex justify-between items-center text-stone-400">
            <span className="text-[10px] font-bold uppercase">Programmes</span>
            <Users className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <strong className="text-3xl font-extrabold text-[#103C2E] block">{programs.length}</strong>
          <span className="text-[10px] text-emerald-600 font-semibold">Active Schemes</span>
        </div>

        <div
          onClick={() => allowedTabs.includes('applications') && setActiveTab('applications')}
          className={`bg-white p-5 rounded-2xl border border-stone-200 shadow-sm transition space-y-1 ${allowedTabs.includes('applications') ? 'hover:border-[#103C2E] hover:shadow-md cursor-pointer' : ''}`}
        >
          <div className="flex justify-between items-center text-stone-400">
            <span className="text-[10px] font-bold uppercase">Applications</span>
            <CheckCircle2 className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <strong className="text-3xl font-extrabold text-[#103C2E] block">{applications.length}</strong>
          <span className="text-[10px] text-amber-700 font-semibold">
            {applications.filter(a => a.status === 'APPROVED').length} Approved
          </span>
        </div>

        <div
          onClick={() => allowedTabs.includes('enquiries') && setActiveTab('enquiries')}
          className={`bg-white p-5 rounded-2xl border border-stone-200 shadow-sm transition space-y-1 ${allowedTabs.includes('enquiries') ? 'hover:border-[#103C2E] hover:shadow-md cursor-pointer' : ''}`}
        >
          <div className="flex justify-between items-center text-stone-400">
            <span className="text-[10px] font-bold uppercase">Enquiries</span>
            <Mail className="w-4 h-4 text-[#C6A15B]" />
          </div>
          <strong className="text-3xl font-extrabold text-[#103C2E] block">{contacts.length}</strong>
          <span className="text-[10px] text-stone-500 font-semibold">Citizen Messages</span>
        </div>
      </div>

      {/* Quick Jump Modules */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl shadow-sm border border-stone-200 p-6 space-y-4">
          <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E] uppercase flex items-center justify-between">
            <span>RECENT ADMINISTRATIVE ACTIVITY LOGS</span>
            <Activity className="w-4 h-4 text-[#C6A15B]" />
          </h4>
          <div className="space-y-3">
            {(activityLogs.length > 0
              ? activityLogs.slice(0, 5)
              : serverAuditLogs.slice(0, 5).map(s => ({
                  id: s.id,
                  action: `${s.action}: ${s.details}`,
                  user: s.email,
                  role: s.role,
                  timestamp: s.timestamp.replace('T', ' ').slice(0, 16)
                }))
            ).map(log => (
              <div key={log.id} className="p-3 bg-stone-50 rounded-xl border border-stone-200 text-xs flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <strong className="text-[#103C2E] block truncate">{log.action}</strong>
                  <span className="text-stone-400 text-[11px]">{log.user} ({log.role})</span>
                </div>
                <span className="text-stone-400 font-mono text-[10px] shrink-0">{log.timestamp}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-3xl shadow-sm border border-stone-200 p-6 space-y-4">
          <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E] uppercase flex items-center justify-between">
            <span>PRIORITY CONSTITUENCY TASKS</span>
            <Clock className="w-4 h-4 text-[#C6A15B]" />
          </h4>
          <div className="space-y-3">
            <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-200 flex items-center justify-between">
              <div>
                <strong className="text-amber-900 block text-xs">Review Pending Programme Applicants</strong>
                <span className="text-amber-700 text-[11px]">
                  {applications.filter(a => a.status === 'SUBMITTED' || a.status === 'INITIAL REVIEW').length} applicant dossiers awaiting verification
                </span>
              </div>
              {allowedTabs.includes('applications') && (
                <button
                  onClick={() => setActiveTab('applications')}
                  className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer uppercase"
                >
                  REVIEW
                </button>
              )}
            </div>

            <div className="p-3.5 bg-emerald-50 rounded-xl border border-emerald-200 flex items-center justify-between">
              <div>
                <strong className="text-emerald-900 block text-xs">Publish Video Broadcast Updates</strong>
                <span className="text-emerald-700 text-[11px]">
                  {gallery.filter(g => g.showOnHomepage).length} official video currently featured on homepage
                </span>
              </div>
              {allowedTabs.includes('gallery') && (
                <button
                  onClick={() => setActiveTab('gallery')}
                  className="bg-[#103C2E] hover:bg-[#09291F] text-[#D4AF37] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer uppercase"
                >
                  MANAGE
                </button>
              )}
            </div>

            <div className="p-3.5 bg-stone-50 rounded-xl border border-stone-200 flex items-center justify-between">
              <div>
                <strong className="text-stone-800 block text-xs">Review Citizen Enquiries</strong>
                <span className="text-stone-500 text-[11px]">{contacts.length} total logged enquiries</span>
              </div>
              {allowedTabs.includes('enquiries') && (
                <button
                  onClick={() => setActiveTab('enquiries')}
                  className="bg-stone-200 hover:bg-stone-300 text-stone-800 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer uppercase"
                >
                  VIEW
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
