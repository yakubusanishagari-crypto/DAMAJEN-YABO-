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
    <div className={`fixed inset-0 z-50 bg-[#FAF9F5] flex flex-col w-full h-full overflow-hidden animate-fadeIn ${isRtl ? 'rtl text-right' : ''}`}>
      <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#C6A15B]/40">
        <div className="max-w-4xl mx-auto w-full flex items-center justify-between gap-4">
          <div className="flex items-center space-x-3 rtl:space-x-reverse min-w-0">
            <ShieldCheck className="w-6 h-6 text-[#C6A15B] shrink-0" />
            <h3 className="text-base sm:text-xl font-bold font-['Manrope'] uppercase truncate">
              {t('privacyPolicy', currentLang, translations).toUpperCase()}
            </h3>
          </div>
          <button onClick={onClose} className="bg-[#09291F] hover:bg-rose-700 text-white p-2 rounded-xl border border-[#C6A15B]/40 transition shadow-sm cursor-pointer shrink-0" title="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10">
        <div className="max-w-4xl mx-auto w-full bg-white rounded-2xl border border-stone-200 shadow-sm p-6 sm:p-10 space-y-5 text-[#242824] text-sm sm:text-base leading-relaxed">
          <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-xl text-xs sm:text-sm text-[#103C2E]">
            <strong>{t('privacyAssuranceTitle', currentLang, translations)}:</strong> {t('privacyAssuranceText', currentLang, translations)}
          </div>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-2">
            {t('privacySec1Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec1Text', currentLang, translations)}
          </p>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-2">
            {t('privacySec2Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec2Text', currentLang, translations)}
          </p>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-2">
            {t('privacySec3Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec3Text', currentLang, translations)}
          </p>

          <h4 className="font-bold text-base sm:text-lg text-[#103C2E] pt-2">
            {t('privacySec4Title', currentLang, translations)}
          </h4>
          <p className="text-stone-600 font-normal">
            {t('privacySec4Text', currentLang, translations)}
          </p>
        </div>
      </div>

      <div className="shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
        <div className="max-w-4xl mx-auto w-full flex justify-end">
          <button onClick={onClose} className="bg-[#103C2E] text-white px-6 py-2.5 rounded-xl font-bold text-xs hover:bg-[#09291F] transition cursor-pointer uppercase tracking-wider min-h-[40px]">
            {t('closeBtn', currentLang, translations).toUpperCase()}
          </button>
        </div>
      </div>
    </div>
  );
};
