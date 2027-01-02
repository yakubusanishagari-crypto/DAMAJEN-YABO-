import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Loader2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  confirmAgentTotpSetupApi,
  disableAgentTotpApi,
  fetchAgentTotpStatusApi,
  startAgentTotpSetupApi,
  type AgentTotpSetupResponse,
  type AgentTotpStatusResponse,
} from '../../utils/electionApi';

export const AgentSecurityCard: React.FC = () => {
  const [status, setStatus] = useState<AgentTotpStatusResponse | null>(null);
  const [setup, setSetup] = useState<AgentTotpSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    fetchAgentTotpStatusApi()
      .then((s) => setStatus(s))
      .catch(() => setStatus({ enabled: false, pendingSetup: false, enabledAt: null }));
  }, []);

  const handleStart = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await startAgentTotpSetupApi();
      setSetup(res);
      setCode('');
      setFeedback({
        type: 'ok',
        text: 'Scan the QR code in Google Authenticator or Authy, then enter the 6-digit code below.',
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Unable to start 2FA setup.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await confirmAgentTotpSetupApi(code.replace(/\D/g, ''));
      setSetup(null);
      setCode('');
      setStatus({ enabled: true, pendingSetup: false, enabledAt: res.enabledAt || new Date().toISOString() });
      setFeedback({
        type: 'ok',
        text: 'Two-factor authentication is now active. Future sign-ins will require your 6-digit authenticator code.',
      });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Invalid 6-digit code.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await disableAgentTotpApi(disableCode.replace(/\D/g, ''));
      setDisableCode('');
      setStatus({ enabled: false, pendingSetup: false, enabledAt: null });
      setFeedback({ type: 'ok', text: 'Two-factor authentication has been turned off.' });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Unable to disable 2FA.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-stone-200 p-4 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-100 pb-3">
        <div className="flex items-center gap-2.5">
          <Smartphone className="w-5 h-5 text-[#103C2E] shrink-0" />
          <div>
            <h4 className="font-['Manrope'] font-bold text-sm sm:text-base text-[#103C2E]">
              Two-Factor Authentication (Google Authenticator / Authy)
            </h4>
            <p className="text-xs text-stone-500">
              Protect your field agent account with a 6-digit time-based verification code on sign-in.
            </p>
          </div>
        </div>
        <span className={`text-xs font-bold whitespace-nowrap ${status?.enabled ? 'text-emerald-700' : 'text-stone-500'}`}>
          {status === null ? 'Checking...' : status.enabled ? 'Enabled' : 'Not enabled'}
        </span>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {status?.enabled ? (
        <form onSubmit={handleDisable} className="space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Your account is protected with 2FA
              {status.enabledAt ? ` since ${status.enabledAt.slice(0, 10)}` : ''}.
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter 6-digit code to disable"
              className="flex-1 px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-mono text-sm min-h-[44px]"
            />
            <button
              type="submit"
              disabled={busy || disableCode.length !== 6}
              className="px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-rose-50 text-stone-800 hover:text-rose-800 border border-stone-300 font-bold text-xs cursor-pointer disabled:opacity-50 min-h-[44px] whitespace-nowrap"
            >
              {busy ? 'Disabling...' : 'Disable 2FA'}
            </button>
          </div>
        </form>
      ) : setup ? (
        <form onSubmit={handleConfirm} className="space-y-4 text-xs">
          <div className="flex flex-col sm:flex-row items-center gap-4 bg-stone-50 p-4 rounded-xl border border-stone-200">
            <img
              src={setup.qrCodeDataUrl}
              alt="Agent 2FA QR code"
              className="w-36 h-36 rounded-lg border border-stone-200 bg-white p-1 shrink-0"
            />
            <div className="space-y-2 min-w-0 w-full">
              <p className="text-xs font-semibold text-[#103C2E]">
                Scan with Google Authenticator or Authy, or copy the setup key:
              </p>
              <div className="flex items-center gap-2 bg-white border border-stone-200 rounded-lg px-2.5 py-2">
                <code className="font-mono text-xs text-stone-900 truncate flex-1 select-all">
                  {setup.manualKey}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(setup.manualKey).catch(() => undefined);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="text-xs font-bold text-[#103C2E] inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter 6-digit code from app"
              className="flex-1 px-3 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-mono text-sm min-h-[44px]"
            />
            <button
              type="submit"
              disabled={busy || code.length !== 6}
              className="px-5 py-2.5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] text-white font-bold text-xs cursor-pointer disabled:opacity-50 min-h-[44px] inline-flex items-center justify-center gap-1.5"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Confirm &amp; Enable</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSetup(null);
                setCode('');
              }}
              className="px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold text-xs cursor-pointer min-h-[44px]"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          disabled={busy || status === null}
          onClick={() => void handleStart()}
          className="px-5 py-2.5 rounded-xl bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-50 text-white font-bold text-xs cursor-pointer inline-flex items-center gap-2 min-h-[44px]"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-4 h-4 text-[#C6A15B]" />}
          <span>Set Up Two-Factor Authentication</span>
        </button>
      )}
    </div>
  );
};
