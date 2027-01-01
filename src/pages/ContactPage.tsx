import React, { useState } from 'react';
import { MapPin, Mail, Phone, Clock, Send, CheckCircle, Shield, Building2, AlertCircle } from 'lucide-react';
import { Language, t, Translations } from '../utils/i18n';
import { submitCitizenContact } from '../utils/apiSync';
import { ContactSubmission } from '../types';

interface Props {
  currentLang?: Language;
  translations?: Translations;
}

export const ContactPage: React.FC<Props> = ({ currentLang = 'en', translations }) => {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    category: 'General Inquiry',
    message: '',
    website: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const isRtl = currentLang === 'ar';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError('');

    try {
      await submitCitizenContact(formData as any);
      setSuccess(true);
      setFormData({ name: '', email: '', phone: '', category: 'General Inquiry', message: '', website: '' });
    } catch (err: any) {
      setSubmitError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to reach backend server. Please check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={`animate-fadeIn ${isRtl ? 'rtl text-right' : ''}`} dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Editorial Masthead */}
      <section className="relative overflow-hidden bg-[#09291F] text-white border-b border-[#C6A15B]/35">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(198,161,91,0.12),transparent_50%)]"
        />
        <div className="relative max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14 space-y-4">
          <div className="flex items-center gap-3">
            <img src="/official_logo.png" alt="Official Seal" className="w-8 h-8 rounded-full border border-[#C6A15B]/55 object-contain bg-[#061B14] p-0.5 shrink-0" />
            <span className="font-['JetBrains_Mono'] text-[11px] uppercase tracking-[0.18em] text-[#D4AF37]">
              {currentLang === 'ha' ? 'OFISHIN SADARWA NA MAZABA' : currentLang === 'ar' ? 'مكتب التواصل وخدمة الدائرة' : 'Constituency Liaison'}
            </span>
          </div>
          <h1 className="font-serif text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.1] text-white [text-wrap:balance]">
            {currentLang === 'en' ? 'Contact the Office' : t('contactOffice', currentLang, translations)}
          </h1>
          <p className="text-stone-200/90 text-[15px] sm:text-base max-w-[62ch] leading-[1.7] font-light">
            {currentLang === 'ha'
              ? 'Yi magana kai tsaye da ofishin Hon. Umar Yusuf (Danmajen Yabo). Aika bukatun aiki, korafe-korafe, ko shawarwarin cigaban al\'umma.'
              : currentLang === 'ar'
              ? 'تواصل مباشرة مع مكتب سعادة النائب عمر يوسف (دانماجن يابو). أرسل استفساراتك، مقترحاتك ومطالبك التنموية للدائرة.'
              : 'Get in touch directly with the office of Hon. Umar Yusuf (Danmajen Yabo). Submit enquiries, community petitions, or developmental recommendations.'}
          </p>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-5 sm:px-8 lg:px-10 py-10 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
        {/* Left: Hairline-Ruled Office Information */}
        <div className="lg:col-span-5 space-y-6 min-w-0">
          <div className="space-y-1">
            <p className="font-['JetBrains_Mono'] text-[11px] uppercase tracking-[0.18em] text-[#8C6D2B]">
              Official Desks
            </p>
            <h2 className="font-serif font-semibold text-2xl text-[#09291F]">
              {currentLang === 'en' ? 'Office Locations & Hours' : t('officeLocationsTitle', currentLang, translations)}
            </h2>
          </div>

          <ul className="divide-y divide-stone-200 border-t border-b border-stone-200 text-sm text-[#242824]">
            <li className="py-4 flex items-start gap-3.5">
              <Building2 className="w-4 h-4 text-[#C6A15B] shrink-0 mt-1" />
              <div>
                <strong className="block text-[#09291F] font-serif text-base font-semibold">
                  {currentLang === 'ha' ? 'Majalisar Tarayya Abuja' : currentLang === 'ar' ? 'مكتب الجمعية الوطنية بأبوجا' : 'Abuja Parliamentary Office'}
                </strong>
                <span className="text-stone-600 text-sm leading-relaxed block mt-0.5">
                  {t('abujaOfficeAddress', currentLang, translations)}
                </span>
              </div>
            </li>

            <li className="py-4 flex items-start gap-3.5">
              <MapPin className="w-4 h-4 text-[#C6A15B] shrink-0 mt-1" />
              <div>
                <strong className="block text-[#09291F] font-serif text-base font-semibold">
                  {currentLang === 'ha' ? 'Ofishin Mazaba a Yabo' : currentLang === 'ar' ? 'مكتب الدائرة في يابو' : 'Yabo Liaison Desk'}
                </strong>
                <span className="text-stone-600 text-sm leading-relaxed block mt-0.5">
                  {t('yaboOfficeAddress', currentLang, translations)}
                </span>
              </div>
            </li>

            <li className="py-4 flex items-start gap-3.5">
              <MapPin className="w-4 h-4 text-[#C6A15B] shrink-0 mt-1" />
              <div>
                <strong className="block text-[#09291F] font-serif text-base font-semibold">
                  {currentLang === 'ha' ? 'Ofishin Mazaba a Shagari' : currentLang === 'ar' ? 'مكتب الدائرة في شاغاري' : 'Shagari Liaison Desk'}
                </strong>
                <span className="text-stone-600 text-sm leading-relaxed block mt-0.5">
                  {t('shagariOfficeAddress', currentLang, translations)}
                </span>
              </div>
            </li>

            <li className="py-4 flex items-start gap-3.5">
              <Mail className="w-4 h-4 text-[#C6A15B] shrink-0 mt-1" />
              <div>
                <strong className="block text-[#09291F] font-serif text-base font-semibold">
                  {currentLang === 'ha' ? 'Imel na Ofis' : currentLang === 'ar' ? 'البريد الرسمي' : 'Official Email'}
                </strong>
                <span className="text-stone-700 font-['JetBrains_Mono'] text-xs sm:text-sm select-all">contact@danmayeyabo.gov.ng</span>
              </div>
            </li>

            <li className="py-4 flex items-start gap-3.5">
              <Clock className="w-4 h-4 text-[#C6A15B] shrink-0 mt-1" />
              <div>
                <strong className="block text-[#09291F] font-serif text-base font-semibold">
                  {currentLang === 'ha' ? 'Lokutan Aiki' : currentLang === 'ar' ? 'أوقات الدوام' : 'Office Hours'}
                </strong>
                <span className="text-stone-600 text-sm">
                  {currentLang === 'ha' ? 'Litinin – Juma\'a: 9:00 na safe – 4:00 na yamma' : currentLang === 'ar' ? 'الاثنين – الجمعة: 9:00 صباحاً – 4:00 مساءً' : 'Monday – Friday: 9:00 AM – 4:00 PM (WAT)'}
                </span>
              </div>
            </li>
          </ul>

          <div className="bg-[#FAF9F5] p-5 border border-stone-200 text-xs text-stone-600 space-y-1 leading-relaxed">
            <span className="font-['JetBrains_Mono'] text-[11px] uppercase tracking-[0.14em] text-[#8C6D2B] block">
              {currentLang === 'ha' ? 'Sanarwar Ofishin Sadarwa' : currentLang === 'ar' ? 'ملاحظة مكتب التواصل' : 'Constituency Liaison Note'}
            </span>
            <p>
              {currentLang === 'ha'
                ? 'Duk wani sako da aka aiko ana bincika shi tare da kai shi ga Kwamitin Kula da Bukatun Al\'umma cikin sauri.'
                : currentLang === 'ar'
                ? 'تتم مراجعة كافة الرسائل وتوثيقها رسمياً ومتابعتها من قبل لجنة شؤون المواطنين بالدائرة.'
                : 'Submissions are logged securely into the official constituency tracking database and reviewed daily by the correspondence committee.'}
            </p>
          </div>
        </div>

        {/* Right: Correspondence Form */}
        <div className="lg:col-span-7 min-w-0">
          <div className="bg-white p-6 sm:p-8 border border-stone-200 space-y-6">
            <div className="border-b border-stone-200 pb-4 space-y-1">
              <p className="font-['JetBrains_Mono'] text-[11px] uppercase tracking-[0.18em] text-[#8C6D2B]">
                Direct Submission
              </p>
              <h2 className="font-serif font-semibold text-2xl text-[#09291F]">
                {currentLang === 'en' ? 'Send Official Message or Petition' : currentLang === 'ha' ? 'Aika Sako ko Korafi' : 'إرسال رسالة أو تقديم طلب'}
              </h2>
            </div>

            {success ? (
              <div className="bg-[#FAF9F5] border border-emerald-200 text-[#09291F] p-8 text-center space-y-4 animate-fadeIn">
                <CheckCircle className="w-12 h-12 text-emerald-700 mx-auto" />
                <h3 className="font-semibold text-2xl font-serif">
                  {currentLang === 'ha' ? 'An Aika Sakonku Cikin Nasara' : currentLang === 'ar' ? 'تم إرسال رسالتكم بنجاح' : 'Message Sent Successfully'}
                </h3>
                <p className="text-sm text-stone-600 max-w-md mx-auto leading-relaxed">
                  {currentLang === 'ha'
                    ? 'Mun gode da sakonku. Ofishin Hon. Umar Yusuf (Danmajen Yabo) zai tuntube ku cikin gaggawa.'
                    : currentLang === 'ar'
                    ? 'شكراً لتواصلكم. تم تسجيل رسالتكم رسمياً وسيقوم مكتب سعادة النائب بالمتابعة والرد.'
                    : 'Thank you for reaching out. Your enquiry has been securely logged with the constituency office and correspondence team.'}
                </p>
                <button
                  onClick={() => setSuccess(false)}
                  className="bg-[#09291F] hover:bg-[#103C2E] text-white px-7 py-3 font-semibold text-xs transition cursor-pointer uppercase tracking-[0.12em]"
                >
                  {currentLang === 'ha' ? 'AIKA WANI SAKON' : currentLang === 'ar' ? 'إرسال رسالة أخرى' : 'Send Another Message'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="absolute -left-[9999px] h-0 overflow-hidden" aria-hidden="true">
                  <label htmlFor="contact-website-hp">Leave blank</label>
                  <input
                    id="contact-website-hp"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={formData.website}
                    onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                  />
                </div>
                {submitError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3.5 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.1em] text-stone-600 block">
                      {currentLang === 'ha' ? 'Cikakken Suna *' : currentLang === 'ar' ? 'الاسم الكامل *' : 'Full Name *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData({...formData, name: e.target.value})}
                      placeholder={currentLang === 'ha' ? 'misali Malam Aminu Yabo' : currentLang === 'ar' ? 'مثال: محمد يوسف' : 'e.g. Malam Umar Yabo'}
                      className="w-full px-4 py-3 bg-[#FAF9F5] border border-stone-300 text-sm focus:outline-none focus:border-[#09291F]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.1em] text-stone-600 block">
                      {currentLang === 'ha' ? 'Adireshin Imel *' : currentLang === 'ar' ? 'البريد الإلكتروني *' : 'Email Address *'}
                    </label>
                    <input
                      type="email"
                      required
                      value={formData.email}
                      onChange={(e) => setFormData({...formData, email: e.target.value})}
                      placeholder="citizen@gmail.com"
                      className="w-full px-4 py-3 bg-[#FAF9F5] border border-stone-300 text-sm focus:outline-none focus:border-[#09291F]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.1em] text-stone-600 block">
                      {currentLang === 'ha' ? 'Lambar Waya *' : currentLang === 'ar' ? 'رقم الهاتف للتواصل *' : 'Phone Number *'}
                    </label>
                    <input
                      type="tel"
                      required
                      value={formData.phone}
                      onChange={(e) => setFormData({...formData, phone: e.target.value})}
                      placeholder="+234 803 000 0000"
                      className="w-full px-4 py-3 bg-[#FAF9F5] border border-stone-300 text-sm focus:outline-none focus:border-[#09291F]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.1em] text-stone-600 block">
                      {currentLang === 'ha' ? 'Rukuni *' : currentLang === 'ar' ? 'نوع الطلب / الفئة *' : 'Enquiry Category *'}
                    </label>
                    <select
                      value={formData.category}
                      onChange={(e) => setFormData({...formData, category: e.target.value})}
                      className="w-full px-4 py-3 bg-[#FAF9F5] border border-stone-300 text-sm focus:outline-none focus:border-[#09291F]"
                    >
                      <option value="General Inquiry">
                        {currentLang === 'ha' ? 'Bukatun Gama Gari' : currentLang === 'ar' ? 'استفسار عام' : 'General Inquiry'}
                      </option>
                      <option value="Project Support">
                        {currentLang === 'ha' ? 'Neman Aikin Raya Kasa' : currentLang === 'ar' ? 'طلب مشروع تنموي' : 'Project Support & Request'}
                      </option>
                      <option value="Community Issue">
                        {currentLang === 'ha' ? 'Korafe-korafe na Al\'umma' : currentLang === 'ar' ? 'شكوى أو قضية مجتمعية' : 'Community Issue / Grievance'}
                      </option>
                      <option value="Empowerment Inquiry">
                        {currentLang === 'ha' ? 'Bayanin Shirye-shiryen Agaji' : currentLang === 'ar' ? 'استفسار عن برامج التمكين' : 'Empowerment Programme Inquiry'}
                      </option>
                      <option value="Media Request">
                        {currentLang === 'ha' ? 'Bukatar Sadarwa ko Labarai' : currentLang === 'ar' ? 'طلب إعلامي وصحفي' : 'Media & Press Request'}
                      </option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.1em] text-stone-600 block">
                    {currentLang === 'ha' ? 'Bayanin Sakonku ko Korafe-korafenku *' : currentLang === 'ar' ? 'نص الرسالة أو تفاصيل الطلب *' : 'Your Message or Community Issue *'}
                  </label>
                  <textarea
                    rows={5}
                    required
                    minLength={10}
                    maxLength={4000}
                    value={formData.message}
                    onChange={(e) => setFormData({...formData, message: e.target.value})}
                    placeholder={currentLang === 'ha' ? 'Rubuta cikakken bayanin sakonka anan...' : currentLang === 'ar' ? 'يرجى كتابة تفاصيل استفساركم أو مقترحكم هنا...' : 'Provide details of your message, enquiry, or community petition (min 10 chars)...'}
                    className="w-full px-4 py-3 bg-[#FAF9F5] border border-stone-300 text-sm focus:outline-none focus:border-[#09291F]"
                  ></textarea>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full bg-[#09291F] hover:bg-[#103C2E] disabled:opacity-70 text-white py-3.5 font-semibold text-xs transition flex items-center justify-center gap-2 cursor-pointer uppercase tracking-[0.14em] min-h-[46px]"
                  >
                    <Send className="w-4 h-4 text-[#D4AF37]" />
                    <span>
                      {submitting
                        ? (currentLang === 'ha' ? 'ANA AIKA SAKO...' : currentLang === 'ar' ? 'جارٍ الإرسال...' : 'Sending Message…')
                        : (currentLang === 'ha' ? 'AIKA SAKON OFIS' : currentLang === 'ar' ? 'إرسال الرسالة الرسمية' : 'Submit Official Message')}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
