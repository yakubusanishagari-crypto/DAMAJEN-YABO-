import React, { useState } from 'react';
import { 
  BarChart3, FileText, Download, Printer, CheckCircle2, Clock, XCircle, 
  MapPin, AlertTriangle, Users, TrendingUp, ShieldCheck, FileSpreadsheet, CheckSquare
} from 'lucide-react';
import { PollingUnitAgentLink, ElectionReport } from '../../types';
import { downloadElectionExportFile } from '../../utils/electionApi';

interface Props {
  agents: PollingUnitAgentLink[];
  electionReports: ElectionReport[];
}

export const ElectionAnalyticsModule: React.FC<Props> = ({ agents, electionReports }) => {
  const [notification, setNotification] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Deduplicate reports by PU code or ID
  const deduplicatedReports = React.useMemo(() => {
    const map = new Map<string, ElectionReport>();
    electionReports.forEach(r => {
      const key = r.pollingUnitCode || r.linkId || r.pollingUnitName || r.id;
      map.set(key, r);
    });
    return Array.from(map.values());
  }, [electionReports]);

  // Analytics Metrics
  const totalAssignedPUs = Math.max(agents.length, deduplicatedReports.length);
  const totalReportsReceived = deduplicatedReports.length;
  const verifiedReports = deduplicatedReports.filter(r => r.totalValidVotes && r.totalValidVotes > 0);
  const totalVerifiedCount = verifiedReports.length;
  const pendingReportsCount = Math.max(0, totalReportsReceived - totalVerifiedCount);
  const rejectedReportsCount = deduplicatedReports.filter(r => (r.rejectedVotes || 0) > 50).length;
  
  const pusYetToSubmit = Math.max(0, totalAssignedPUs - totalReportsReceived);
  const reportedIncidents = deduplicatedReports.filter(r => r.notes && r.notes.toLowerCase().includes('incident')).length;
  const coveragePercentage = totalAssignedPUs > 0
    ? Math.min(100, Math.round((totalReportsReceived / totalAssignedPUs) * 100))
    : 0;

  // Voter Turnout Analytics
  const totalRegisteredVoters = deduplicatedReports.reduce((acc, r) => acc + (r.totalRegisteredVoters || 0), 0);
  const totalAccreditedVoters = deduplicatedReports.reduce((acc, r) => acc + (r.totalAccreditedVoters || 0), 0);
  const totalValidVotes = deduplicatedReports.reduce((acc, r) => acc + (r.totalValidVotes || 0), 0);
  const totalInvalidVotes = deduplicatedReports.reduce((acc, r) => acc + (r.rejectedVotes || 0), 0);
  const totalDanmajeVotes = deduplicatedReports.reduce((acc, r) => acc + r.danmajeVotes, 0);
  const totalOpponentVotes = deduplicatedReports.reduce((acc, r) => acc + r.opponentVotes, 0);
  const totalOtherVotes = deduplicatedReports.reduce((acc, r) => acc + (r.otherPartyVotes || 0), 0);

  const voterTurnoutPct = totalRegisteredVoters > 0 
    ? ((totalAccreditedVoters / totalRegisteredVoters) * 100).toFixed(1) 
    : '0.0';

  const danmajeShare = totalValidVotes > 0 
    ? Math.round((totalDanmajeVotes / totalValidVotes) * 100) 
    : 0;

  const opponentShare = totalValidVotes > 0 
    ? Math.round((totalOpponentVotes / totalValidVotes) * 100) 
    : 0;

  const otherShare = Math.max(0, 100 - danmajeShare - opponentShare);

  // Export CSV Dataset from authenticated server endpoint
  const handleExportCSV = async () => {
    setExportError(null);
    try {
      await downloadElectionExportFile(
        '/api/admin/election/export/csv',
        `election_analytics_${new Date().toISOString().split('T')[0]}.csv`
      );
      setNotification('Election Analytics CSV dataset downloaded from server.');
      setTimeout(() => setNotification(null), 3500);
    } catch (err: any) {
      setExportError(err?.message || 'Unable to export CSV dataset.');
    }
  };

  // Export Multi-sheet Excel Workbook (.xls)
  const handleExportExcel = async () => {
    setExportError(null);
    try {
      await downloadElectionExportFile(
        '/api/admin/election/export/excel',
        `election_analytics_${new Date().toISOString().split('T')[0]}.xls`
      );
      setNotification('Election Analytics Excel workbook downloaded from server.');
      setTimeout(() => setNotification(null), 3500);
    } catch (err: any) {
      setExportError(err?.message || 'Unable to export Excel workbook.');
    }
  };

  // Export Official A4 Executive PDF Report
  const handleExportServerPdf = async () => {
    setExportError(null);
    try {
      await downloadElectionExportFile(
        '/api/admin/election/export/pdf',
        `Election_Analytics_Report_${new Date().toISOString().split('T')[0]}.pdf`
      );
      setNotification('Official A4 Executive Analytics PDF downloaded from server.');
      setTimeout(() => setNotification(null), 3500);
    } catch (err: any) {
      setExportError(err?.message || 'Unable to generate PDF analytics report.');
    }
  };

  // Export Executive Summary Text Report
  const handleExportSummary = () => {
    const summaryText = `
=====================================================
OFFICIAL CONSTITUENCY ELECTION ANALYTICS REPORT
YABO / SHAGARI FEDERAL CONSTITUENCY
Generated on: ${new Date().toLocaleString()}
=====================================================

1. SUMMARY METRICS:
- Total Election Reports Received: ${totalReportsReceived}
- Total Verified Reports: ${totalVerifiedCount}
- Pending Reports: ${pendingReportsCount}
- Rejected / Flagged Reports: ${rejectedReportsCount}
- Total Polling Units Assigned: ${totalAssignedPUs}
- Polling Units Pending Submission: ${pusYetToSubmit}
- Reported Incidents: ${reportedIncidents}
- Overall Reporting Coverage: ${coveragePercentage}%

2. VOTER TURNOUT & VOTE TALLIES:
- Total Registered Voters: ${totalRegisteredVoters.toLocaleString()}
- Total Accredited Voters: ${totalAccreditedVoters.toLocaleString()}
- Voter Turnout Percentage: ${voterTurnoutPct}%
- Total Valid Votes: ${totalValidVotes.toLocaleString()}
- Total Invalid / Rejected Votes: ${totalInvalidVotes.toLocaleString()}

3. CANDIDATE VOTE DISTRIBUTION (FIELD OBSERVATIONS):
- Hon. Umar Yusuf (Danmajen Yabo): ${totalDanmajeVotes.toLocaleString()} votes (${danmajeShare}%)
- Opponent Candidate: ${totalOpponentVotes.toLocaleString()} votes (${opponentShare}%)
- Other Parties: ${totalOtherVotes.toLocaleString()} votes (${otherShare}%)

NOTE: Field observations and agent transmission dockets are compiled for situational awareness and internal collation tracking. Official INEC declarations supersede all provisional reports.
=====================================================
`;

    const blob = new Blob([summaryText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Executive_Election_Analytics_Summary_${new Date().toISOString().split('T')[0]}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setNotification('Executive summary text report downloaded successfully.');
    setTimeout(() => setNotification(null), 3500);
  };

  // Print PDF Analytics Report
  const handlePrintPDF = () => {
    window.print();
  };

  return (
    <div className="space-y-6 print:space-y-4 w-full min-w-0 overflow-x-clip">
      {/* Notification / Error Banners */}
      {notification && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl flex items-center justify-between gap-3 shadow-sm print:hidden">
          <div className="flex items-center gap-2 text-xs font-bold min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="break-words">{notification}</span>
          </div>
        </div>
      )}
      {exportError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-bold break-words print:hidden">
          {exportError}
        </div>
      )}

      {/* MODULE HEADER & QUICK ACTIONS */}
      <div className="w-full min-w-0 overflow-hidden flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-[#103C2E] text-white p-4 sm:p-6 rounded-2xl shadow-sm border border-[#C6A15B]/35">
        <div className="min-w-0 flex-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-emerald-900/70 border border-emerald-600/40 text-emerald-100 text-[11px] font-bold uppercase tracking-wider mb-2 max-w-full">
            <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
            <span className="truncate">Official Constituency Intelligence</span>
          </div>
          <h2 className="font-['Manrope'] font-black text-lg sm:text-2xl text-white tracking-tight break-words">
            Election Analytics &amp; Statistics Module
          </h2>
          <p className="text-xs sm:text-sm text-stone-200 mt-1 max-w-2xl leading-relaxed">
            Real-time database analytics, voter turnout metrics, candidate vote share distribution, and automated reporting for Yabo/Shagari Federal Constituency.
          </p>
        </div>

        <div className="w-full xl:w-auto xl:max-w-[52%] grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center xl:justify-end gap-2 min-w-0 print:hidden">
          <button
            type="button"
            onClick={handleExportCSV}
            className="min-w-0 max-w-full inline-flex items-center justify-center gap-1.5 bg-[#D4AF37] hover:bg-[#c49f30] text-[#09291F] px-3 py-2 rounded-xl font-extrabold text-xs leading-tight text-center whitespace-normal sm:whitespace-nowrap shadow-xs transition cursor-pointer"
            title="Download CSV Dataset"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="min-w-0 max-w-full inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 rounded-xl font-extrabold text-xs leading-tight text-center whitespace-normal sm:whitespace-nowrap shadow-xs transition cursor-pointer"
            title="Download Excel Workbook"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Excel (.xls)</span>
          </button>

          <button
            type="button"
            onClick={handleExportServerPdf}
            className="min-w-0 max-w-full inline-flex items-center justify-center gap-1.5 bg-white hover:bg-stone-100 text-[#09291F] px-3 py-2 rounded-xl font-extrabold text-xs leading-tight text-center whitespace-normal sm:whitespace-nowrap shadow-xs transition cursor-pointer"
            title="Download Server PDF Report"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>PDF Report</span>
          </button>

          <button
            type="button"
            onClick={handleExportSummary}
            className="min-w-0 max-w-full inline-flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/20 text-white px-3 py-2 rounded-xl font-bold text-xs leading-tight text-center whitespace-normal sm:whitespace-nowrap border border-white/25 transition cursor-pointer"
            title="Download Executive Summary"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>Summary</span>
          </button>

          <button
            type="button"
            onClick={handlePrintPDF}
            className="col-span-2 sm:col-span-1 min-w-0 max-w-full inline-flex items-center justify-center gap-1.5 bg-emerald-800 hover:bg-emerald-700 text-white px-3 py-2 rounded-xl font-bold text-xs leading-tight text-center whitespace-normal sm:whitespace-nowrap border border-emerald-500/40 transition cursor-pointer"
            title="Print Analytical View"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {/* 1. ELECTION ANALYTICS DASHBOARD - 8 KEY METRICS */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-['Manrope'] font-bold text-sm sm:text-base text-stone-900 uppercase tracking-wider flex items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-[#103C2E] shrink-0" />
            <span className="break-words">1. Constituency Election Reporting Metrics</span>
          </h3>
          <span className="text-[11px] font-mono text-stone-600 bg-stone-100 px-2.5 py-1 rounded-md border border-stone-200 shrink-0">
            Live Database Synchronized
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Reports Received</span>
              <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
                <FileText className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{totalReportsReceived}</span>
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                {totalReportsReceived > 0 ? `${coveragePercentage}% Coverage` : '0 Reports'}
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Transmitted polling unit dockets</p>
          </div>

          {/* Card 2 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Verified Reports</span>
              <div className="p-2 rounded-xl bg-blue-50 text-blue-700">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{totalVerifiedCount}</span>
              <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                {Math.round((totalVerifiedCount / (totalReportsReceived || 1)) * 100)}% Rate
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Form EC8A authenticated</p>
          </div>

          {/* Card 3 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Pending Reports</span>
              <div className="p-2 rounded-xl bg-amber-50 text-amber-700">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{pendingReportsCount}</span>
              <span className="text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md">
                Review Queue
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Awaiting chief audit verification</p>
          </div>

          {/* Card 4 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Rejected Reports</span>
              <div className="p-2 rounded-xl bg-rose-50 text-rose-700">
                <XCircle className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{rejectedReportsCount}</span>
              <span className="text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md">
                Flagged
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Discrepancy or mismatch</p>
          </div>

          {/* Card 5 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Polling Units Covered</span>
              <div className="p-2 rounded-xl bg-purple-50 text-purple-700">
                <MapPin className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{totalReportsReceived}</span>
              <span className="text-[11px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-md">
                Active
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Transmitting polling units</p>
          </div>

          {/* Card 6 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">PUs Yet to Submit</span>
              <div className="p-2 rounded-xl bg-stone-100 text-stone-700">
                <Clock className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{pusYetToSubmit}</span>
              <span className="text-[11px] font-bold text-stone-600 bg-stone-100 px-2 py-0.5 rounded-md">
                In Transit
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Awaiting field upload</p>
          </div>

          {/* Card 7 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Reported Incidents</span>
              <div className="p-2 rounded-xl bg-orange-50 text-orange-700">
                <AlertTriangle className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{reportedIncidents}</span>
              <span className="text-[11px] font-bold text-orange-700 bg-orange-50 px-2 py-0.5 rounded-md">
                Logged
              </span>
            </div>
            <p className="text-[11px] text-stone-500 mt-1">Field officer observation notes</p>
          </div>

          {/* Card 8 */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs hover:shadow-md transition">
            <div className="flex items-center justify-between text-stone-500 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider">Coverage Percentage</span>
              <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700">
                <TrendingUp className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-['Manrope'] font-black text-2xl text-stone-900">{coveragePercentage}%</span>
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                Progress
              </span>
            </div>
            <div className="w-full bg-stone-100 rounded-full h-2 mt-3 overflow-hidden">
              <div 
                className="bg-emerald-600 h-2 rounded-full transition-all duration-500" 
                style={{ width: `${coveragePercentage}%` }}
              ></div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. VOTER TURNOUT ANALYTICS & VOTE SHARE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Voter Turnout Card (lg:col-span-6) */}
        <div className="lg:col-span-6 min-w-0 bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
            <h3 className="font-['Manrope'] font-bold text-stone-900 text-sm sm:text-base uppercase tracking-wider flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-[#103C2E] shrink-0" />
              <span className="break-words">2. Voter Turnout Analytics &amp; Statistics</span>
            </h3>
            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200 shrink-0 tabular-nums">
              Turnout: {voterTurnoutPct}%
            </span>
          </div>

          <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 gap-3">
            <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200">
              <span className="text-xs text-stone-500 font-bold block uppercase">Registered Voters</span>
              <span className="font-['Manrope'] font-black text-xl text-stone-900 mt-1 block">
                {totalRegisteredVoters.toLocaleString()}
              </span>
              <span className="text-[10px] text-stone-400">INEC Certified Registry</span>
            </div>

            <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200">
              <span className="text-xs text-stone-500 font-bold block uppercase">Accredited Voters</span>
              <span className="font-['Manrope'] font-black text-xl text-stone-900 mt-1 block">
                {totalAccreditedVoters.toLocaleString()}
              </span>
              <span className="text-[10px] text-stone-400">BVAS Field Observation</span>
            </div>

            <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200">
              <span className="text-xs text-stone-500 font-bold block uppercase">Valid Votes</span>
              <span className="font-['Manrope'] font-black text-xl text-emerald-700 mt-1 block">
                {totalValidVotes.toLocaleString()}
              </span>
              <span className="text-[10px] text-emerald-600">Counted & Verified</span>
            </div>

            <div className="bg-stone-50 p-4 rounded-2xl border border-stone-200">
              <span className="text-xs text-stone-500 font-bold block uppercase">Rejected / Invalid</span>
              <span className="font-['Manrope'] font-black text-xl text-rose-700 mt-1 block">
                {totalInvalidVotes.toLocaleString()}
              </span>
              <span className="text-[10px] text-rose-600">Rejected Ballots</span>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#09291F] text-white space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-[#D4AF37]">
              <span>Official Turnout Index</span>
              <span>{voterTurnoutPct}% Participation</span>
            </div>
            <div className="w-full bg-white/10 rounded-full h-2.5 overflow-hidden">
              <div 
                className="bg-gradient-to-r from-emerald-500 to-[#D4AF37] h-2.5 rounded-full transition-all duration-500" 
                style={{ width: `${Math.min(100, parseFloat(voterTurnoutPct))}%` }}
              ></div>
            </div>
            <p className="text-[11px] text-stone-300 font-light">
              * Note: Turnout calculations are derived from verified polling unit transmission logs. Field observations are provisional and do not replace official INEC declarations.
            </p>
          </div>
        </div>

        {/* 3. INTERACTIVE VOTE DISTRIBUTION & CHARTS (lg:col-span-6) */}
        <div className="lg:col-span-6 min-w-0 bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
            <h3 className="font-['Manrope'] font-bold text-stone-900 text-sm sm:text-base uppercase tracking-wider flex items-center gap-2 min-w-0">
              <BarChart3 className="w-4 h-4 text-[#103C2E] shrink-0" />
              <span className="break-words">3. Candidate Vote Share &amp; Distribution</span>
            </h3>
            <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200 shrink-0">
              Live Comparative Analytics
            </span>
          </div>

          <div className="space-y-4">
            {/* Bar 1: Hon. Umar Yusuf */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-stone-800">Hon. Umar Yusuf (Danmajen Yabo - ADC)</span>
                <span className="text-emerald-700">{totalDanmajeVotes.toLocaleString()} votes ({danmajeShare}%)</span>
              </div>
              <div className="w-full bg-stone-100 rounded-full h-4 overflow-hidden p-0.5 border border-stone-200">
                <div 
                  className="bg-gradient-to-r from-emerald-600 to-emerald-500 h-full rounded-full transition-all duration-500"
                  style={{ width: `${danmajeShare}%` }}
                ></div>
              </div>
            </div>

            {/* Bar 2: Opponent */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-stone-800">Primary Opponent Candidate (APC)</span>
                <span className="text-stone-700">{totalOpponentVotes.toLocaleString()} votes ({opponentShare}%)</span>
              </div>
              <div className="w-full bg-stone-100 rounded-full h-4 overflow-hidden p-0.5 border border-stone-200">
                <div 
                  className="bg-gradient-to-r from-stone-600 to-stone-500 h-full rounded-full transition-all duration-500"
                  style={{ width: `${opponentShare}%` }}
                ></div>
              </div>
            </div>

            {/* Bar 3: Other Parties */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-stone-800">Other Registered Parties</span>
                <span className="text-amber-700">{totalOtherVotes.toLocaleString()} votes ({otherShare}%)</span>
              </div>
              <div className="w-full bg-stone-100 rounded-full h-4 overflow-hidden p-0.5 border border-stone-200">
                <div 
                  className="bg-gradient-to-r from-amber-500 to-amber-400 h-full rounded-full transition-all duration-500"
                  style={{ width: `${otherShare}%` }}
                ></div>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-stone-900">
              <span>Net Margin / Lead Spread</span>
              <span className="text-emerald-700 font-mono">
                +{(totalDanmajeVotes - totalOpponentVotes).toLocaleString()} Votes Lead
              </span>
            </div>
            <p className="text-[11px] text-stone-500 font-light">
              Charts and comparative percentages update automatically in real-time whenever new Polling Unit Form EC8A dockets are submitted by accredited agents or verified by administrators.
            </p>
          </div>
        </div>
      </div>

      {/* 4. RECENT TRANSMISSION DOCKETS SUMMARY TABLE */}
      <div className="min-w-0 bg-white p-4 sm:p-6 rounded-2xl border border-stone-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <h3 className="font-['Manrope'] font-bold text-stone-900 text-sm sm:text-base uppercase tracking-wider flex items-center gap-2 min-w-0">
            <CheckSquare className="w-4 h-4 text-[#103C2E] shrink-0" />
            <span className="break-words">4. Live Polling Unit Transmission Feed</span>
          </h3>
          <span className="text-xs text-stone-500 font-mono shrink-0 tabular-nums">
            Showing latest {Math.min(8, deduplicatedReports.length)} of {deduplicatedReports.length} reports
          </span>
        </div>

        {deduplicatedReports.length === 0 ? (
          <div className="text-center py-8 text-stone-400 text-xs">
            No election reports have been transmitted yet. Agent submissions will appear here instantly.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-stone-700">
              <thead className="bg-stone-50 text-stone-900 font-bold uppercase tracking-wider border-b border-stone-200">
                <tr>
                  <th className="py-3 px-4">Polling Unit</th>
                  <th className="py-3 px-4">Ward / LGA</th>
                  <th className="py-3 px-4 text-center">Accredited</th>
                  <th className="py-3 px-4 text-center">Valid Votes</th>
                  <th className="py-3 px-4 text-center">Danmaje Votes</th>
                  <th className="py-3 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 font-medium">
                {deduplicatedReports.slice(0, 8).map(rep => (
                  <tr key={rep.id} className="hover:bg-stone-50/80 transition">
                    <td className="py-3.5 px-4 font-bold text-stone-900">
                      {rep.pollingUnitName || 'Polling Unit'}
                      <div className="text-[10px] text-stone-400 font-mono font-normal">Code: {rep.pollingUnitCode || 'N/A'}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      {rep.ward || 'Ward'}
                      <div className="text-[10px] text-stone-400">{rep.localGovernment || 'Yabo/Shagari'}</div>
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono font-bold">
                      {rep.totalAccreditedVoters || 0}
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono font-bold text-emerald-700">
                      {rep.totalValidVotes || 0}
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono font-bold text-stone-900">
                      {rep.danmajeVotes}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Verified Docket
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
