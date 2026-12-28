import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, ShieldAlert, X } from 'lucide-react';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title: string;
  itemName?: string;
  description: string;
  cascadeItems?: string[];
  cascadeLoading?: boolean;
  confirmLabel?: string;
  loadingLabel?: string;
  requireConfirmText?: string;
  confirmInputLabel?: string;
  tone?: 'danger' | 'warning';
  loading?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  itemName,
  description,
  cascadeItems,
  cascadeLoading = false,
  confirmLabel = 'Confirm Delete',
  loadingLabel = 'Processing...',
  requireConfirmText,
  confirmInputLabel,
  tone = 'danger',
  loading = false,
  error,
  onCancel,
  onConfirm,
}) => {
  const [typedText, setTypedText] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setTypedText('');
    }
  }, [isOpen]);
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onCancel]);

  if (!isOpen) return null;

  const isWarning = tone === 'warning';
  const expectedText = (requireConfirmText || '').trim();
  const isConfirmPhraseSatisfied =
    !expectedText || typedText.trim().toUpperCase() === expectedText.toUpperCase();

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-modal-title"
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className={`bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border max-h-[90vh] overflow-y-auto space-y-4 ${
          isWarning ? 'border-amber-300' : 'border-rose-200'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                isWarning ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'
              }`}
            >
              {isWarning ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <ShieldAlert className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h4
                id="confirm-delete-modal-title"
                className="font-['Manrope'] font-extrabold text-sm sm:text-base text-[#103C2E] uppercase leading-tight"
              >
                {title}
              </h4>
              {itemName && (
                <p className="text-xs font-bold text-stone-700 truncate mt-0.5">{itemName}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 disabled:opacity-40 cursor-pointer shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-stone-600 leading-relaxed">{description}</p>

        {(cascadeLoading || (cascadeItems && cascadeItems.length > 0)) && (
          <div
            className={`rounded-2xl p-3.5 border text-xs space-y-1.5 ${
              isWarning
                ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                : 'bg-rose-50/70 border-rose-200 text-rose-950'
            }`}
          >
            <span className="font-extrabold uppercase tracking-wider text-[10px] block">
              Affected Records &amp; Scope
            </span>
            {cascadeLoading && (
              <div className="flex items-center gap-2 text-[11px] font-semibold opacity-80 py-0.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Counting all records owned by this account...</span>
              </div>
            )}
            {cascadeItems && cascadeItems.length > 0 && (
              <ul className="space-y-1 list-disc list-inside text-[11px] leading-relaxed">
                {cascadeItems.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {expectedText && (
          <div className="space-y-1.5">
            <label
              htmlFor="confirm-delete-phrase-input"
              className="block text-[11px] font-bold text-stone-700"
            >
              {confirmInputLabel || `Type ${expectedText} to permanently confirm deletion`}
            </label>
            <input
              id="confirm-delete-phrase-input"
              type="text"
              value={typedText}
              disabled={loading}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder={expectedText}
              autoComplete="off"
              className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500 text-xs sm:text-sm font-mono uppercase tracking-wider text-stone-900 bg-white disabled:opacity-60"
            />
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 disabled:opacity-50 text-stone-700 font-bold text-xs uppercase cursor-pointer transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading || !isConfirmPhraseSatisfied}
            onClick={() => void onConfirm()}
            className={`w-full sm:w-auto min-h-[40px] px-5 py-2 rounded-xl text-white font-bold text-xs uppercase shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 transition ${
              isWarning
                ? 'bg-amber-700 hover:bg-amber-800'
                : 'bg-rose-700 hover:bg-rose-800'
            }`}
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{loading ? loadingLabel : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
