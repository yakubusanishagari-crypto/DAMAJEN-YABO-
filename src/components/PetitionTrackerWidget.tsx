import React, { useState } from 'react';
import { Search, CheckCircle2, Clock, ShieldCheck, AlertCircle, FileText, ArrowRight, Plus, X, Copy, Check } from 'lucide-react';
import { ProgramApplication } from '../types';
import { submitCitizenPetition, trackCitizenPetition } from '../utils/apiSync';

interface Props {
  currentLang: string;
}

export const PetitionTrackerWidget: React.FC<Props> = ({ currentLang }) => {
  const [searchRef, setSearchRef] = useState('');
  const [searchedResult, setSearchedResult] = useState<ProgramApplication | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [isTracking, setIsTracking] = useState(false);
  const [trackError, setTrackError] = useState('');

  // Modal / Form state for generating new ticket
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('Constituency Petition');
  const [applicantName, setApplicantName] = useState('');
  const [applicantPhone, setApplicantPhone] = useState('');
  const [ward, setWard] = useState('');
  const [description, setDescription] = useState('');
  const [justGeneratedRef, setJustGeneratedRef] = useState<string | null>(null);
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [submitTicketError, setSubmitTicketError] = useState('');
  const [honeypotWebsite, setHoneypotWebsite] = useState('');
  const [copied, setCopied] = useState(false);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchRef.trim();
    if (!q) return;

    setIsTracking(true);
    setHasSearched(true);
    setTrackError('');

    try {
      const serverFound = await trackCitizenPetition(q);
      if (serverFound) {
        setSearchedResult(serverFound);
      } else {
        setSearchedResult(null);
        setTrackError(`No petition or application ticket was found matching reference "${q.toUpperCase()}". Please verify your reference number or submit a new petition.`);
      }
    } catch (err) {
      setSearchedResult(null);
      setTrackError(err instanceof Error ? err.message : 'Unable to reach petition tracking service. Please try again.');
    } finally {
      setIsTracking(false);
    }
  };

  const handleGenerateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applicantName.trim() || !newTitle.trim() || !description.trim()) return;
    setSubmittingTicket(true);
    setSubmitTicketError('');

    const refCode = `DAN-PET-2026-${Math.floor(10000 + Math.random() * 90000)}`;
    const now = new Date();

    const newTicket: ProgramApplication & { website?: string } = {
      id: `ticket-${Date.now()}`,
      referenceNumber: refCode,
      programId: 'prog-custom-ticket',
      programTitle: newTitle.trim(),
      programCategory: newCategory,
      applicantName: applicantName.trim(),
      email: 'constituent@danmayeyabo.gov.ng',
      phone: applicantPhone.trim() || '+234 803 000 0000',
      wardOrTown: ward.trim() || 'Yabo/Shagari Constituency',
      qualifications: newCategory,
      statement: description.trim(),
      date: now.toISOString().split('T')[0],
      status: 'SUBMITTED',
      currentStage: 'SUBMITTED',
      notes: 'Generated via citizen petition and service ticket portal.',
      website: honeypotWebsite,
      timeline: [
        {
          stage: 'SUBMITTED',
          timestamp: now.toLocaleString(),
          title: 'Ticket Generated & Authenticated',
          note: description.trim(),
          actor: applicantName.trim()
        }
      ]
    };

    try {
      const savedTicket = await submitCitizenPetition(newTicket);
      setJustGeneratedRef(savedTicket.referenceNumber);
      setSearchRef(savedTicket.referenceNumber);
      setSearchedResult(savedTicket);
      setTrackError('');
      setHasSearched(true);
      setShowGenerateModal(false);

      // Reset form
      setNewTitle('');
      setApplicantName('');
      setApplicantPhone('');
      setWard('');
      setDescription('');
    } catch (err) {
      setSubmitTicketError(
        err instanceof Error ? err.message : 'Unable to save petition to backend server. Please try again.'
      );
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleCopyRef = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const isRtl = currentLang === 'ar';

  return (
    <div className={`portal-narrow-page space-y-6 animate-fadeIn ${isRtl ? 'rtl text-right' : ''}`} dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Header Banner */}
      <div className="bg-gradient-to-br from-[#09291F] via-[#103C2E] to-[#0A261E] text-white rounded-2xl p-5 sm:p-8 shadow-lg space-y-3 border border-emerald-500/30 text-center relative overflow-hidden">
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#D4AF37] block">
          {currentLang === 'ha'
            ? 'OFISHIN BIBIYAR KOKE-KOKE DA TIKITI'
            : isRtl
            ? 'مكتب الشفافية ومتابعة العرائض والطلبات'
            : 'Constituency Transparency & Tracking Desk'}
        </span>
        <h1 className="text-xl sm:text-3xl font-extrabold font-['Manrope'] text-white leading-tight">
          {currentLang === 'ha'
            ? 'Bibiyar Koke-Koke & Tikitin Tallafi'
            : isRtl
            ? 'متابعة حالة العرائض وتذاكر الخدمة'
            : 'Petition & Application Ticket Tracker'}
        </h1>
        <p className="text-stone-200 text-xs sm:text-sm max-w-xl mx-auto leading-relaxed">
          {currentLang === 'ha'
            ? 'Bude sabon koken al\'umma ko shigar da lambar shaidar ku domin duba halin da ake ciki a kwamiti.'
            : isRtl
            ? 'أنشئ عريضة أو تذكرة خدمة جديدة، أو أدخل رقمك المرجعي للاطلاع على مراحل المراجعة في اللجنة.'
            : 'Generate a new tracking ticket or petition, or enter your official reference number to inspect live committee progress.'}
        </p>

        {/* Action Buttons */}
        <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowGenerateModal(true)}
            className="w-full sm:w-auto justify-center bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-5 py-2.5 rounded-xl font-extrabold text-xs uppercase tracking-wider shadow-sm transition cursor-pointer border border-[#E5C16C] flex items-center gap-2 min-h-[42px]"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>
              {currentLang === 'ha'
                ? 'Rubuta Sabon Koke / Tikiti'
                : isRtl
                ? 'تقديم عريضة أو تذكرة جديدة'
                : 'Generate New Petition / Ticket'}
            </span>
          </button>
        </div>

        {/* Search Bar Form */}
        <form onSubmit={handleTrack} className="max-w-xl mx-auto pt-1 flex flex-col sm:flex-row gap-2.5 w-full">
          <input
            type="text"
            required
            placeholder={
              currentLang === 'ha'
                ? 'Shigar da lambar shaida misali DAN-PET-2026-...'
                : isRtl
                ? 'أدخل الرقم المرجعي مثل DAN-PET-2026-...'
                : 'Enter reference e.g. DAN-PET-2026-...'
            }
            value={searchRef}
            onChange={(e) => setSearchRef(e.target.value)}
            className="flex-1 min-w-0 px-4 py-3 bg-white text-[#09291F] rounded-xl font-mono text-xs sm:text-sm shadow-sm focus:outline-none"
          />
          <button
            type="submit"
            disabled={isTracking}
            className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-6 py-3 rounded-xl font-extrabold text-xs uppercase tracking-wider shadow-sm transition cursor-pointer border border-emerald-400 shrink-0 min-h-[42px]"
          >
            {isTracking
              ? currentLang === 'ha'
                ? 'Ana Dubawa...'
                : isRtl
                ? 'جارٍ البحث...'
                : 'Checking...'
              : currentLang === 'ha'
              ? 'Duba Matsayi'
              : isRtl
              ? 'تتبع الحالة'
              : 'Track Status'}
          </button>
        </form>
      </div>

      {hasSearched && trackError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 p-5 rounded-3xl flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm space-y-1">
            <strong className="font-bold block uppercase text-rose-900">Ticket Not Found</strong>
            <p>{trackError}</p>
          </div>
        </div>
      )}

      {/* Success Notification if Just Generated */}
      {justGeneratedRef && (
        <div className="bg-emerald-50 border-2 border-emerald-500 p-5 rounded-3xl text-emerald-900 space-y-2 shadow-lg animate-fadeIn">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-black text-sm uppercase">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
              <span>Ticket Generated Successfully!</span>
            </div>
            <button
              onClick={() => setJustGeneratedRef(null)}
              className="text-stone-400 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-stone-700">
            Your unique reference ticket code has been generated and logged into the constituency database:
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-3 rounded-xl border border-emerald-200 font-mono text-sm">
            <strong className="text-[#103C2E] font-black break-all min-w-0">{justGeneratedRef}</strong>
            <button
              onClick={() => handleCopyRef(justGeneratedRef)}
              className="bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-2 rounded-lg text-xs font-bold uppercase cursor-pointer flex items-center gap-1.5 shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied!' : 'Copy Code'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Generate Ticket Centered Modal */}
      {showGenerateModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto animate-fadeIn">
          <div className="w-full max-w-2xl max-h-[92dvh] bg-white rounded-2xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden">
          {/* Top Header */}
          <div className="shrink-0 bg-[#103C2E] text-white px-4 sm:px-6 py-3.5 border-b border-[#C6A15B]/40">
            <div className="w-full flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-[#C6A15B] shrink-0" />
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#C6A15B] block truncate">
                    Constituency Liaison &amp; Grievance Desk
                  </span>
                  <h3 className="font-['Manrope'] font-extrabold text-sm sm:text-base uppercase truncate">
                    Generate New Petition / Service Ticket
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGenerateModal(false)}
                className="bg-white/10 hover:bg-rose-700 text-white p-2 rounded-lg transition cursor-pointer shrink-0"
                aria-label="Close Petition Form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Form Canvas */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
            <form
              id="petition-ticket-form"
              onSubmit={handleGenerateTicket}
              className="w-full space-y-4 text-xs sm:text-sm relative"
            >
              <div className="absolute -left-[9999px] h-0 overflow-hidden" aria-hidden="true">
                <input
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypotWebsite}
                  onChange={(e) => setHoneypotWebsite(e.target.value)}
                />
              </div>
              {submitTicketError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{submitTicketError}</span>
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Your Full Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Aliyu Dan-Yabo"
                  value={applicantName}
                  onChange={(e) => setApplicantName(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-medium focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#103C2E] uppercase block">Phone Number *</label>
                  <input
                    type="tel"
                    required
                    placeholder="+234 803 000 0000"
                    value={applicantPhone}
                    onChange={(e) => setApplicantPhone(e.target.value)}
                    className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-medium focus:outline-none focus:border-[#103C2E]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#103C2E] uppercase block">Ward / LGA *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Yabo Central Ward"
                    value={ward}
                    onChange={(e) => setWard(e.target.value)}
                    className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-medium focus:outline-none focus:border-[#103C2E]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Category *</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-medium focus:outline-none focus:border-[#103C2E]"
                >
                  <option value="Constituency Petition">Constituency Petition / Grievance</option>
                  <option value="Water Infrastructure Request">Water Infrastructure Request</option>
                  <option value="Educational Scholarship Query">Educational Scholarship Query</option>
                  <option value="Agricultural Support Request">Agricultural Support Request</option>
                  <option value="General Service Ticket">General Service Ticket</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Ticket / Petition Subject *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={200}
                  placeholder="e.g. Request for solar borehole repair in ward"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full px-4 py-3 bg-stone-50 border border-stone-200 rounded-xl font-bold focus:outline-none focus:border-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#103C2E] uppercase block">Detailed Description *</label>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  maxLength={5000}
                  placeholder="Provide details regarding your petition, request, or service ticket (min 10 chars)..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl font-medium focus:outline-none focus:border-[#103C2E]"
                ></textarea>
              </div>
            </form>
          </div>

          {/* Bottom Action Bar */}
          <div className="shrink-0 bg-stone-50 px-4 sm:px-6 py-3.5 border-t border-stone-200">
            <div className="w-full flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowGenerateModal(false)}
                className="w-full sm:w-auto bg-white hover:bg-stone-100 border border-stone-300 text-stone-700 px-5 py-2.5 rounded-xl text-xs font-bold uppercase cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="petition-ticket-form"
                disabled={submittingTicket}
                className="w-full sm:w-auto bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white px-5 py-2.5 rounded-xl text-xs font-bold uppercase shadow-sm cursor-pointer"
              >
                {submittingTicket ? 'Submitting...' : 'Generate Ticket & Reference'}
              </button>
            </div>
          </div>
          </div>
        </div>
      )}

      {/* Result Card */}
      {hasSearched && searchedResult && (
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-stone-200 space-y-5 animate-fadeIn">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-stone-100 pb-5">
            <div>
              <span className="text-xs font-bold text-stone-500 uppercase tracking-wider">Reference Number</span>
              <h3 className="font-mono font-black text-xl text-[#103C2E]">{searchedResult.referenceNumber}</h3>
            </div>
            <span className="bg-emerald-100 text-emerald-800 px-4 py-2 rounded-full text-xs font-black uppercase tracking-wider border border-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              <span>STATUS: {searchedResult.status}</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 bg-stone-50 p-6 rounded-2xl border border-stone-200 text-xs">
            <div className="space-y-1">
              <span className="text-stone-400 font-bold uppercase">Applicant Name</span>
              <strong className="text-[#103C2E] text-sm block">{searchedResult.applicantName}</strong>
            </div>
            <div className="space-y-1">
              <span className="text-stone-400 font-bold uppercase">Subject / Program</span>
              <strong className="text-[#103C2E] text-sm block">{searchedResult.programTitle}</strong>
            </div>
            <div className="space-y-1">
              <span className="text-stone-400 font-bold uppercase">Ward & LGA</span>
              <span className="text-stone-800 font-medium block">{searchedResult.wardOrTown}</span>
            </div>
            <div className="space-y-1">
              <span className="text-stone-400 font-bold uppercase">Date Logged</span>
              <span className="text-stone-800 font-mono block">{searchedResult.date}</span>
            </div>
          </div>

          {/* Timeline */}
          <div className="space-y-4 pt-2">
            <h4 className="font-bold text-sm text-[#103C2E] uppercase">Committee Review Timeline & Audit Trail</h4>
            <div className="space-y-3">
              {(searchedResult.timeline || [
                { stage: 'SUBMITTED', timestamp: searchedResult.date, title: 'Dossier successfully received' },
                { stage: searchedResult.status, timestamp: 'Active', title: searchedResult.notes || 'Under review by constituency board' }
              ]).map((item, idx) => (
                <div key={idx} className="flex items-start gap-4 p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200">
                  <div className="w-8 h-8 rounded-full bg-[#103C2E] text-white flex items-center justify-center shrink-0 font-bold text-xs">
                    {idx + 1}
                  </div>
                  <div>
                    <strong className="text-[#103C2E] text-xs font-bold block uppercase">{item.stage} • {item.title}</strong>
                    <span className="text-[11px] text-stone-500 font-mono block mt-0.5">{item.timestamp}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
