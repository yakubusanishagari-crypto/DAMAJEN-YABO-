import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  runElectionIntegrityCheckApi,
  type ElectionIntegrityReport,
} from '../../utils/electionApi';

export const ElectionIntegrityPanel: React.FC = () => {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<ElectionIntegrityReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRunCheck = async () => {
    setRunning(true);
    setError(null);
    try {
      const data = await runElectionIntegrityCheckApi();
      setReport(data);
    } catch (err: any) {
      setError(err?.message || 'Unable to run EC8A SHA-256 integrity audit.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-100 pb-4">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-[#C6A15B]" />
            <h4 className="font-['Manrope'] font-bold text-base text-[#103C2E]">
              EC8A Result Sheet Integrity &amp; Election Security Audit
            </h4>
          </div>
          <p className="text-xs text-stone-500">
            Re-computes SHA-256 digests on stored EC8A result sheet blobs to detect tampering, and tracks Agent 2FA adoption and AES-256-GCM incident encryption.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void handleRunCheck()}
          className="bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
        >
          {running ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6A15B]" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 text-[#C6A15B]" />
          )}
          <span>{running ? 'Verifying Hashes...' : 'Run Integrity Check'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!report && !running ? (
        <div className="py-8 text-center text-xs text-stone-500 border border-dashed border-stone-200 rounded-xl">
          Click <strong className="text-[#103C2E]">Run Integrity Check</strong> to verify stored EC8A SHA-256 hashes, Agent 2FA enrollment, and encrypted incident coverage.
        </div>
      ) : report ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-1">
              <div className="text-stone-500 font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                <span>EC8A Verified</span>
              </div>
              <div className="text-2xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
                {report.verifiedCount}
                <span className="text-xs font-medium text-stone-400"> / {report.totalChecked}</span>
              </div>
            </div>

            <div className={`p-3.5 rounded-xl border space-y-1 ${report.tamperedCount > 0 ? 'bg-rose-50 border-rose-300' : 'bg-stone-50 border-stone-200'}`}>
              <div className="text-stone-500 font-semibold flex items-center gap-1.5">
                <AlertTriangle className={`w-3.5 h-3.5 ${report.tamperedCount > 0 ? 'text-rose-600' : 'text-stone-400'}`} />
                <span>Hash Mismatches</span>
              </div>
              <div className={`text-2xl font-extrabold font-['Manrope'] tabular-nums ${report.tamperedCount > 0 ? 'text-rose-700' : 'text-[#103C2E]'}`}>
                {report.tamperedCount}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-1">
              <div className="text-stone-500 font-semibold flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>Agents with 2FA</span>
              </div>
              <div className="text-2xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
                {report.agentsWithTotpEnabled}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-1">
              <div className="text-stone-500 font-semibold flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#103C2E]" />
                <span>Encrypted Incidents</span>
              </div>
              <div className="text-2xl font-extrabold font-['Manrope'] text-[#103C2E] tabular-nums">
                {report.encryptedIncidentsCount}
                <span className="text-xs font-medium text-stone-400"> / {report.totalIncidents}</span>
              </div>
            </div>
          </div>

          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
              report.overallStatus === 'CLEAN'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-300 text-rose-900'
            }`}
          >
            <span className="flex items-center gap-2">
              {report.overallStatus === 'CLEAN' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>
                {report.overallStatus === 'CLEAN'
                  ? 'All checked EC8A records passed SHA-256 verification without tampering.'
                  : `${report.tamperedCount} EC8A file(s) failed SHA-256 integrity verification — investigate immediately.`}
              </span>
            </span>
            <span className="font-mono text-[11px] opacity-75 whitespace-nowrap">
              {report.checkedAt.replace('T', ' ').slice(0, 19)}
            </span>
          </div>

          {report.items.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-500">
                    <th className="py-2 pr-3">Polling Unit</th>
                    <th className="py-2 px-2">Recorded SHA-256</th>
                    <th className="py-2 px-2">Computed SHA-256</th>
                    <th className="py-2 pl-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {report.items.map((item) => (
                    <tr key={item.id} className="hover:bg-stone-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#103C2E]">{item.pollingUnitName}</div>
                        <div className="text-[11px] font-mono text-stone-500">{item.pollingUnitCode}</div>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-stone-600">
                        {item.recordedSha256 ? `${item.recordedSha256.slice(0, 14)}…` : '—'}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-stone-600">
                        {item.computedSha256 ? `${item.computedSha256.slice(0, 14)}…` : 'External URL'}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-bold whitespace-nowrap">
                        <span
                          className={
                            item.status === 'VERIFIED'
                              ? 'text-emerald-700'
                              : item.status === 'TAMPERED'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }
                        >
                          {item.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
