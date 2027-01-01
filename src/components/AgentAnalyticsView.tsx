import React from 'react';
import { BarChart3, PieChart, TrendingUp, Users, Award, Shield } from 'lucide-react';

interface Props {
  danmajeVotes: number;
  opponentVotes: number;
  otherVotes: number;
  danmajeParty: string;
  opponentParty: string;
  registered: number;
  accredited: number;
  valid: number;
  rejected: number;
}

export const AgentAnalyticsView: React.FC<Props> = ({
  danmajeVotes,
  opponentVotes,
  otherVotes,
  danmajeParty,
  opponentParty,
  registered,
  accredited,
  valid,
  rejected
}) => {
  const totalVotes = Math.max(1, danmajeVotes + opponentVotes + otherVotes);
  const danmajeShare = Math.round((danmajeVotes / totalVotes) * 100);
  const opponentShare = Math.round((opponentVotes / totalVotes) * 100);
  const otherShare = Math.max(0, 100 - danmajeShare - opponentShare);

  const turnoutPct = registered > 0 ? ((accredited / registered) * 100).toFixed(1) : '0.0';
  const validRatio = accredited > 0 ? Math.round((valid / accredited) * 100) : 0;

  return (
    <div className="space-y-5 bg-stone-50/70 p-4 sm:p-6 rounded-2xl border border-[#103C2E]/20 shadow-xs w-full min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="w-5 h-5 text-[#103C2E] shrink-0" />
          <h3 className="font-['Manrope'] font-extrabold text-sm sm:text-base text-[#103C2E] uppercase tracking-wider break-words">
            Polling Unit Analytics &amp; Visual Breakdown
          </h3>
        </div>
        <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-md shrink-0">
          Real-Time Chart Feed
        </span>
      </div>

      {/* 1. VOTE SHARE BAR CHART */}
      <div className="space-y-3 min-w-0">
        <span className="text-xs font-bold text-stone-700 uppercase tracking-wider flex items-center gap-1.5">
          <Award className="w-4 h-4 text-[#C6A15B] shrink-0" />
          <span>Candidate Vote Share (Bar Chart Comparison)</span>
        </span>

        <div className="space-y-2.5 bg-white p-4 rounded-xl border border-stone-200 shadow-xs min-w-0">
          {/* Bar 1: Danmaje */}
          <div className="space-y-1">
            <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-xs font-bold">
              <span className="text-emerald-900 min-w-0 break-words">{danmajeParty || 'ADC'} (Hon. Umar Yusuf)</span>
              <span className="text-emerald-700 font-mono tabular-nums shrink-0">{danmajeVotes} Votes ({danmajeShare}%)</span>
            </div>
            <div className="w-full bg-stone-100 h-5 rounded-lg overflow-hidden p-0.5 border border-emerald-200">
              <div 
                className="bg-gradient-to-r from-emerald-600 to-emerald-500 h-full rounded-md transition-all duration-500 shadow-xs"
                style={{ width: `${Math.min(100, danmajeShare)}%` }}
              ></div>
            </div>
          </div>

          {/* Bar 2: Opponent */}
          <div className="space-y-1">
            <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-xs font-bold">
              <span className="text-rose-900 min-w-0 break-words">{opponentParty || 'APC'} (Primary Opponent)</span>
              <span className="text-rose-700 font-mono tabular-nums shrink-0">{opponentVotes} Votes ({opponentShare}%)</span>
            </div>
            <div className="w-full bg-stone-100 h-5 rounded-lg overflow-hidden p-0.5 border border-rose-200">
              <div 
                className="bg-gradient-to-r from-rose-600 to-rose-500 h-full rounded-md transition-all duration-500 shadow-xs"
                style={{ width: `${Math.min(100, opponentShare)}%` }}
              ></div>
            </div>
          </div>

          {/* Bar 3: Others */}
          <div className="space-y-1">
            <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-xs font-bold">
              <span className="text-stone-700 min-w-0 break-words">Other Parties Combined</span>
              <span className="text-stone-600 font-mono tabular-nums shrink-0">{otherVotes} Votes ({otherShare}%)</span>
            </div>
            <div className="w-full bg-stone-100 h-5 rounded-lg overflow-hidden p-0.5 border border-stone-200">
              <div 
                className="bg-gradient-to-r from-amber-500 to-amber-400 h-full rounded-md transition-all duration-500 shadow-xs"
                style={{ width: `${Math.min(100, otherShare)}%` }}
              ></div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. PROPORTIONAL PIE / DONUT BREAKDOWN VIEW */}
      <div className="space-y-3">
        <span className="text-xs font-bold text-stone-700 uppercase tracking-wider block flex items-center gap-1.5">
          <PieChart className="w-4 h-4 text-[#103C2E]" />
          <span>Proportional Share & Voter Turnout (Donut Distribution)</span>
        </span>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Donut Card 1: Vote Distribution */}
          <div className="bg-white p-4 rounded-xl border border-stone-200 space-y-3 shadow-xs">
            <div className="flex justify-between items-center text-xs font-bold text-stone-800">
              <span>Vote Distribution</span>
              <span className="font-mono text-emerald-800">{totalVotes} Total Valid</span>
            </div>

            {/* Visual Multi-Segment Proportional Progress Bar (Pie/Donut representation) */}
            <div className="w-full bg-stone-200 h-6 rounded-xl overflow-hidden flex shadow-inner">
              <div style={{ width: `${danmajeShare}%` }} className="bg-emerald-600 h-full transition-all duration-500" title={`${danmajeParty}: ${danmajeShare}%`}></div>
              <div style={{ width: `${opponentShare}%` }} className="bg-rose-600 h-full transition-all duration-500" title={`${opponentParty}: ${opponentShare}%`}></div>
              <div style={{ width: `${otherShare}%` }} className="bg-amber-500 h-full transition-all duration-500" title={`Others: ${otherShare}%`}></div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] font-bold text-center">
              <div className="bg-emerald-50 text-emerald-900 p-1.5 rounded-lg border border-emerald-200">
                <span className="block text-[10px] text-emerald-700 uppercase">{danmajeParty || 'ADC'}</span>
                <span>{danmajeShare}%</span>
              </div>
              <div className="bg-rose-50 text-rose-900 p-1.5 rounded-lg border border-rose-200">
                <span className="block text-[10px] text-rose-700 uppercase">{opponentParty || 'APC'}</span>
                <span>{opponentShare}%</span>
              </div>
              <div className="bg-amber-50 text-amber-900 p-1.5 rounded-lg border border-amber-200">
                <span className="block text-[10px] text-amber-700 uppercase">Others</span>
                <span>{otherShare}%</span>
              </div>
            </div>
          </div>

          {/* Donut Card 2: Voter Turnout & Accreditation */}
          <div className="bg-white p-4 rounded-xl border border-stone-200 space-y-3 shadow-xs">
            <div className="flex justify-between items-center text-xs font-bold text-stone-800">
              <span>Voter Turnout & BVAS Index</span>
              <span className="font-mono text-blue-800">{turnoutPct}% Turnout</span>
            </div>

            <div className="w-full bg-stone-200 h-6 rounded-xl overflow-hidden flex shadow-inner">
              <div style={{ width: `${Math.min(100, parseFloat(turnoutPct))}%` }} className="bg-blue-600 h-full transition-all duration-500" title={`Accredited: ${turnoutPct}%`}></div>
              <div style={{ width: `${Math.max(0, 100 - parseFloat(turnoutPct))}%` }} className="bg-stone-300 h-full transition-all duration-500" title={`Unaccredited`}></div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-bold text-center">
              <div className="bg-blue-50 text-blue-900 p-1.5 rounded-lg border border-blue-200">
                <span className="block text-[10px] text-blue-700 uppercase">Accredited ({accredited})</span>
                <span>{turnoutPct}%</span>
              </div>
              <div className="bg-stone-100 text-stone-800 p-1.5 rounded-lg border border-stone-200">
                <span className="block text-[10px] text-stone-500 uppercase">Registered ({registered})</span>
                <span>100% Base</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
