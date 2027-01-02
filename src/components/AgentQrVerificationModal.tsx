import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, X, CheckCircle2, XCircle, MapPin, Award, RefreshCw, Lock } from 'lucide-react';
import { verifyAgentQrApi, QrVerificationResponse } from '../utils/electionApi';

interface Props {
  agentId?: string;
  token?: string;
  sig?: string;
  exp?: string;
  onClose: () => void;
}

export const AgentQrVerificationModal: React.FC<Props> = ({ agentId, token, sig, exp, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QrVerificationResponse | null>(null);

  const runVerification = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await verifyAgentQrApi({ id: agentId, token, sig, exp });
      if (agentId && data.agentId && data.agentId !== agentId) {
        setResult(null);
        setError('QR verification identity mismatch: returned agent record does not match the scanned agent ID.');
        return;
      }
      setResult(data);
    } catch (err: any) {
      setError(err?.message || 'Verification server unavailable.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runVerification();
  }, [agentId, token, sig, exp]);

  const isRevoked =
    result?.verificationStatus === 'REVOKED' ||
    result?.verificationStatus === 'SUSPENDED' ||
    result?.verificationStatus === 'DEACTIVATED' ||
    result?.verificationStatus === 'ARCHIVED' ||
    result?.accountStatus === 'REVOKED' ||
    result?.accountStatus === 'SUSPENDED' ||
    result?.accountStatus === 'DEACTIVATED' ||
    result?.accountStatus === 'ARCHIVED';

  return (
    <div className="fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn">
      {/* Top Sticky Header */}
      <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
        <div className="max-w-3xl mx-auto w-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/official_logo.png" alt="Crest" className="w-9 h-9 rounded-full object-contain bg-[#07241A] p-0.5 border border-[#C6A15B] shrink-0" />
            <div className="min-w-0">
              <span className="text-[10px] font-black uppercase tracking-widest text-[#C6A15B] block">
                OFFICIAL CREDENTIAL CHECK
              </span>
              <h2 className="font-['Manrope'] font-extrabold text-sm sm:text-base text-white truncate">
                Agent QR Verification Registry
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-white bg-white/10 hover:bg-rose-700 cursor-pointer transition shrink-0"
            aria-label="Close Verification View"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
        <div className="max-w-2xl mx-auto w-full bg-white rounded-2xl p-4 sm:p-6 shadow-sm border border-[#C6A15B]/60 space-y-5">
          {loading ? (
            <div className="py-10 text-center space-y-3">
              <RefreshCw className="w-8 h-8 text-[#103C2E] animate-spin mx-auto" />
              <p className="text-xs sm:text-sm font-semibold text-stone-600">
                Verifying cryptographic QR signature against Central Registry...
              </p>
            </div>
          ) : error ? (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center space-y-3 text-xs sm:text-sm">
              <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
              <p className="font-bold text-rose-900">{error}</p>
              <button
                type="button"
                onClick={runVerification}
                className="bg-[#103C2E] text-white px-5 py-2.5 rounded-xl font-bold uppercase cursor-pointer"
              >
                Retry Verification
              </button>
            </div>
          ) : result?.valid ? (
            <div className="space-y-5 text-xs sm:text-sm">
              <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-5 flex items-center gap-4">
                <CheckCircle2 className="w-9 h-9 text-emerald-700 shrink-0" />
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">
                    STATUS: VALID & ACTIVE CREDENTIAL
                  </span>
                  <strong className="text-base font-extrabold text-emerald-950 block">
                    {result.agentDisplayName}
                  </strong>
                  <span className="font-mono text-xs text-emerald-800">{result.cardNumber}</span>
                </div>
              </div>

              <div className="bg-stone-50 rounded-2xl border border-stone-200 p-5 space-y-3">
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
                <div className="flex justify-between gap-2 border-t border-stone-200 pt-3">
                  <span className="text-stone-500">Issued / Expires</span>
                  <span className="font-mono text-stone-700">
                    {result.issueDate} — {result.expiryDate}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2 text-xs text-stone-600 bg-stone-50 p-3.5 rounded-xl border border-stone-200">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className={`w-4 h-4 shrink-0 ${result.signatureVerified ? 'text-emerald-700' : 'text-amber-600'}`} />
                  <span>
                    {result.signatureVerified
                      ? 'Cryptographic HMAC-SHA256 signature verified against Central Registry.'
                      : 'Verified via Central Registry database token (legacy unsigned QR badge).'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-stone-500">
                  <Lock className="w-4 h-4 text-[#103C2E] shrink-0" />
                  <span>
                    Zero-PII Verification: Personal phone numbers, addresses, and identity numbers are omitted from public QR checks.
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4 text-xs sm:text-sm">
              <div className="bg-rose-50 border border-rose-300 rounded-2xl p-6 text-center space-y-2">
                <XCircle className="w-10 h-10 text-rose-600 mx-auto" />
                <strong className="text-sm sm:text-base font-black uppercase text-rose-900 block">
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
                <div className="bg-stone-50 p-4 rounded-xl border border-stone-200 flex justify-between">
                  <span className="text-stone-500">Card Reference</span>
                  <strong className="font-mono text-stone-800">{result.cardNumber}</strong>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Footer Bar */}
      <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
        <div className="max-w-3xl mx-auto w-full flex items-center justify-between text-xs text-stone-500">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            <span>Hon. Umar Yusuf (Danmajen Yabo)</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="bg-[#103C2E] hover:bg-[#09291F] text-white px-5 py-2.5 rounded-xl font-bold uppercase cursor-pointer min-h-[40px]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
