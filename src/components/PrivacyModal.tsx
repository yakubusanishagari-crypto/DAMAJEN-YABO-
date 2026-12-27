import React from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { Language, t, Translations } from '../utils/i18n';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentLang?: Language;
  translations?: Translations;
}

export const PrivacyModal: React.FC<Props> = ({ isOpen, onClose, currentLang = 'en', translations }) => {
  if (!isOpen) return null;
  const isRtl = currentLang === 'ar';

  return (
    <div className={`fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 animate-fadeIn ${isRtl ? 'rtl text-right' : ''}`}>
      <div className="w-full max-w-3xl max-h-[90dvh] bg-white rounded-2xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-6 py-3.5 border-b border-[#C6A15B]/40 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2.5 rtl:space-x-reverse min-w-0">
            <ShieldCheck className="w-5 h-5 text-[#C6A15B] shrink-0" />
            <h3 className="text-sm sm:text-lg font-bold font-['Manrope'] uppercase truncate">
              {t('privacyPolicy', currentLang, translations).toUpperCase()}
            </h3>
          </div>
          <button onClick={onClose} className="bg-[#09291F] hover:bg-rose-700 text-white p-2 rounded-xl border border-[#C6A15B]/40 transition shadow-sm cursor-pointer shrink-0" title="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 text-[#242824] text-sm sm:text-base leading-relaxed">
          <div className="bg-emerald-50 border border-emerald-200 p-3.5 sm:p-4 rounded-xl text-xs sm:text-sm text-[#103C2E]">
            <strong>{t('privacyAssuranceTitle', currentLang, translations)}:</strong> {t('privacyAssuranceText', currentLang, translations)}
          </div>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-1">
            {t('privacySec1Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec1Text', currentLang, translations)}
          </p>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-1">
            {t('privacySec2Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec2Text', currentLang, translations)}
          </p>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-1">
            {t('privacySec3Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec3Text', currentLang, translations)}
          </p>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-1">
            {t('privacySec4Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec4Text', currentLang, translations)}
          </p>
        </div>

        <div className="shrink-0 bg-stone-50 px-4 sm:px-6 py-3 border-t border-stone-200 flex justify-end">
          <button onClick={onClose} className="w-full sm:w-auto bg-[#103C2E] text-white px-6 py-2.5 rounded-xl font-bold text-xs hover:bg-[#09291F] transition cursor-pointer uppercase tracking-wider min-h-[40px]">
            {t('closeBtn', currentLang, translations).toUpperCase()}
          </button>
        </div>
      </div>
    </div>
  );
};
