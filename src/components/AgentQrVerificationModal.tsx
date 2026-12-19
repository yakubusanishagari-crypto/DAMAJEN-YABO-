import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, X, CheckCircle2, XCircle, MapPin, Award, RefreshCw, Lock } from 'lucide-react';
import { verifyAgentQrApi, QrVerificationResponse } from '../utils/electionApi';

interface Props {
  agentId?: string;
  token?: string;
  onClose: () => void;
}

export const AgentQrVerificationModal: React.FC<Props> = ({ agentId, token, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QrVerificationResponse | null>(null);

  const runVerification = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await verifyAgentQrApi({ id: agentId, token });
      setResult(data);
    } catch (err: any) {
      setError(err?.message || 'Verification server unavailable.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runVerification();
  }, [agentId, token]);

  const isRevoked =
    result?.verificationStatus === 'REVOKED' ||
    result?.verificationStatus === 'SUSPENDED' ||
    result?.accountStatus === 'REVOKED' ||
    result?.accountStatus === 'SUSPENDED';

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border-2 border-[#C6A15B] space-y-5 relative my-8">
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <img src="/official_logo.png" alt="Crest" className="w-8 h-8 rounded-full object-contain" />
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-[#103C2E] block">
                OFFICIAL CREDENTIAL CHECK
              </span>
              <h2 className="font-['Manrope'] font-extrabold text-sm text-[#103C2E]">
                Agent QR Verification Registry
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
            aria-label="Close Verification Modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="py-12 text-center space-y-3">
            <RefreshCw className="w-8 h-8 text-[#103C2E] animate-spin mx-auto" />
            <p className="text-xs font-semibold text-stone-600">
              Verifying cryptographic QR signature against Central Registry...
            </p>
          </div>
        ) : error ? (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 text-center space-y-3 text-xs">
            <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
            <p className="font-bold text-rose-900">{error}</p>
            <button
              type="button"
              onClick={runVerification}
              className="bg-[#103C2E] text-white px-4 py-2 rounded-xl font-bold uppercase cursor-pointer"
            >
              Retry Verification
            </button>
          </div>
        ) : result?.valid ? (
          <div className="space-y-4 text-xs">
            <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 flex items-center gap-3">
              <CheckCircle2 className="w-8 h-8 text-emerald-700 shrink-0" />
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">
                  STATUS: VALID & ACTIVE CREDENTIAL
                </span>
                <strong className="text-sm font-extrabold text-emerald-950 block">
                  {result.agentDisplayName}
                </strong>
                <span className="font-mono text-[11px] text-emerald-800">{result.cardNumber}</span>
              </div>
            </div>

            <div className="bg-stone-50 rounded-2xl border border-stone-200 p-4 space-y-2.5">
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">Party & Role</span>
                <strong className="text-[#103C2E] text-right">
                  {result.partyName} • {result.designation}
                </strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">Constituency Location</span>
                <strong className="text-[#103C2E] text-right">
                  {result.ward} • {result.localGovernment} LGA
                </strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">Polling Unit</span>
                <strong className="text-[#103C2E] text-right">{result.pollingUnitName}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-stone-500">INEC PU Code</span>
                <strong className="font-mono text-[#103C2E]">{result.pollingUnitCode || 'Verified'}</strong>
              </div>
              <div className="flex justify-between gap-2 border-t border-stone-200 pt-2">
                <span className="text-stone-500">Issued / Expires</span>
                <span className="font-mono text-stone-700">
                  {result.issueDate} — {result.expiryDate}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-stone-500 bg-stone-50 p-3 rounded-xl border border-stone-200">
              <Lock className="w-4 h-4 text-[#103C2E] shrink-0" />
              <span>
                Zero-PII Verification: Personal phone numbers, addresses, and identity numbers are protected and omitted from public QR checks.
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="bg-rose-50 border border-rose-300 rounded-2xl p-5 text-center space-y-2">
              <XCircle className="w-10 h-10 text-rose-600 mx-auto" />
              <strong className="text-sm font-black uppercase text-rose-900 block">
                {isRevoked
                  ? `CREDENTIAL ${result?.verificationStatus || 'REVOKED'}`
                  : result?.verificationStatus === 'PENDING_APPROVAL'
                  ? 'CARD PENDING ADMIN APPROVAL'
                  : 'INVALID OR UNVERIFIED CREDENTIAL'}
              </strong>
              <p className="text-rose-800 leading-relaxed">
                {result?.error ||
                  (isRevoked
                    ? 'This agent accreditation has been suspended or revoked by Central Election Command and is no longer authorized.'
                    : 'This ID card has not been approved by Central Administration or could not be matched.')}
              </p>
            </div>
            {result?.cardNumber && (
              <div className="bg-stone-50 p-3.5 rounded-xl border border-stone-200 flex justify-between">
                <span className="text-stone-500">Card Reference</span>
                <strong className="font-mono text-stone-800">{result.cardNumber}</strong>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-[11px] text-stone-500">
          <span className="flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            <span>Hon. Umar Yusuf (Danmaje)</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-4 py-2 rounded-xl font-bold uppercase cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
