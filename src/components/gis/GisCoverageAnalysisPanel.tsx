import React, { useMemo } from 'react';
import { BarChart3, CheckCircle2, Clock, Crosshair, MapPinOff, X } from 'lucide-react';
import type { PollingUnitMapItem } from './types';

interface Props {
  pollingUnits: PollingUnitMapItem[];
  isAdminMode: boolean;
  onFocusWard: (lgaId: string, wardId: string) => void;
  onFocusLga: (lgaId: string) => void;
  onClose: () => void;
}

export const GisCoverageAnalysisPanel: React.FC<Props> = ({
  pollingUnits,
  isAdminMode,
  onFocusWard,
  onFocusLga,
  onClose,
}) => {
  const lgaBreakdown = useMemo(() => {
    const map = new Map<
      string,
      {
        lgaId: string;
        lgaName: string;
        total: number;
        verified: number;
        pending: number;
        missing: number;
      }
    >();
    for (const pu of pollingUnits) {
      const row = map.get(pu.lgaId) || {
        lgaId: pu.lgaId,
        lgaName: pu.lgaName,
        total: 0,
        verified: 0,
        pending: 0,
        missing: 0,
      };
      row.total += 1;
      if (pu.coordinateVerified && pu.hasCoordinates) row.verified += 1;
      else if (isAdminMode && pu.hasCoordinates) row.pending += 1;
      else row.missing += 1;
      map.set(pu.lgaId, row);
    }
    return Array.from(map.values()).sort((a, b) => a.lgaName.localeCompare(b.lgaName));
  }, [pollingUnits, isAdminMode]);

  const wardBreakdown = useMemo(() => {
    const map = new Map<
      string,
      {
        wardId: string;
        wardName: string;
        lgaId: string;
        lgaName: string;
        total: number;
        verified: number;
        pending: number;
        missing: number;
      }
    >();
    for (const pu of pollingUnits) {
      const row = map.get(pu.wardId) || {
        wardId: pu.wardId,
        wardName: pu.wardName,
        lgaId: pu.lgaId,
        lgaName: pu.lgaName,
        total: 0,
        verified: 0,
        pending: 0,
        missing: 0,
      };
      row.total += 1;
      if (pu.coordinateVerified && pu.hasCoordinates) row.verified += 1;
      else if (isAdminMode && pu.hasCoordinates) row.pending += 1;
      else row.missing += 1;
      map.set(pu.wardId, row);
    }
    return Array.from(map.values()).sort((a, b) => {
      const lgaCmp = a.lgaName.localeCompare(b.lgaName);
      return lgaCmp !== 0 ? lgaCmp : a.wardName.localeCompare(b.wardName);
    });
  }, [pollingUnits, isAdminMode]);

  return (
    <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden shadow-sm">
      <div className="px-4 py-3 border-b border-stone-200 bg-[#FAF9F5] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#103C2E]" />
          <div>
            <h4 className="font-['Manrope'] font-bold text-xs sm:text-sm text-[#103C2E]">
              Verified vs. Missing GPS Coverage Analysis
            </h4>
            <p className="text-[11px] text-stone-500">
              Live database distribution across LGAs and Wards · Click any row to focus the map
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200/70 cursor-pointer"
          aria-label="Close coverage analysis"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* LGA Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {lgaBreakdown.map((lga) => {
            const verifiedPct = lga.total > 0 ? Math.round((lga.verified / lga.total) * 100) : 0;
            const pendingPct = lga.total > 0 ? Math.round((lga.pending / lga.total) * 100) : 0;
            return (
              <button
                key={lga.lgaId}
                type="button"
                onClick={() => onFocusLga(lga.lgaId)}
                className="text-left p-3.5 rounded-xl border border-stone-200 bg-stone-50/70 hover:border-[#103C2E] hover:bg-white transition cursor-pointer space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-['Manrope'] font-extrabold text-sm text-[#103C2E]">
                    {lga.lgaName} LGA
                  </span>
                  <span className="font-mono text-xs font-bold text-stone-700 tabular-nums">
                    {lga.total} Polling Units
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-stone-200 overflow-hidden flex">
                  <div
                    className="bg-emerald-600 h-full transition-all"
                    style={{ width: `${verifiedPct}%` }}
                  />
                  {isAdminMode && (
                    <div
                      className="bg-amber-400 h-full transition-all"
                      style={{ width: `${pendingPct}%` }}
                    />
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {lga.verified} Verified ({verifiedPct}%)
                  </span>
                  {isAdminMode && (
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                      <Clock className="w-3.5 h-3.5" /> {lga.pending} Pending
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 font-semibold text-stone-600">
                    <MapPinOff className="w-3.5 h-3.5" /> {lga.missing} Missing
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Ward Breakdown Table */}
        <div className="overflow-x-auto border border-stone-200 rounded-xl">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-stone-50 border-b border-stone-200 text-[11px] font-bold text-stone-500">
              <tr>
                <th className="py-2.5 px-3">Ward</th>
                <th className="py-2.5 px-3">LGA</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Verified</th>
                {isAdminMode && <th className="py-2.5 px-3 text-right">Pending</th>}
                <th className="py-2.5 px-3 text-right">Missing</th>
                <th className="py-2.5 px-3 text-right">Coverage</th>
                <th className="py-2.5 px-3 text-right">Focus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {wardBreakdown.map((w) => {
                const cov = w.total > 0 ? Math.round(((w.verified + w.pending) / w.total) * 100) : 0;
                return (
                  <tr
                    key={w.wardId}
                    onClick={() => onFocusWard(w.lgaId, w.wardId)}
                    className="hover:bg-emerald-50/50 cursor-pointer transition"
                  >
                    <td className="py-2 px-3 font-bold text-[#103C2E]">{w.wardName}</td>
                    <td className="py-2 px-3 text-stone-600">{w.lgaName}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{w.total}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                      {w.verified}
                    </td>
                    {isAdminMode && (
                      <td className="py-2 px-3 text-right font-mono font-semibold text-amber-700 tabular-nums">
                        {w.pending}
                      </td>
                    )}
                    <td className="py-2 px-3 text-right font-mono text-stone-600 tabular-nums">
                      {w.missing}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-[#103C2E] tabular-nums">
                      {cov}%
                    </td>
                    <td className="py-2 px-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#103C2E]">
                        <Crosshair className="w-3 h-3" /> Zoom
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
