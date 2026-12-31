import React, { useEffect, useRef, useState } from 'react';
import { ProgramApplication } from '../types';
import { Printer, Download, X, ShieldCheck, ArrowRight, Award, User } from 'lucide-react';
import { CongratulationOfferModal } from './CongratulationOfferModal';
import { getInMemoryAuthToken } from '../utils/adminAuth';
import { persistentStorage } from '../utils/persistentStorage';
import { generateApplicationSlipPdf, triggerPdfDownload } from '../utils/clientPdfGenerator';

interface Props {
  application: ProgramApplication;
  onClose: () => void;
  onTrack?: (ref: string) => void;
}

const VerificationQrSvg: React.FC<{ value: string; size?: number }> = ({ value, size = 68 }) => {
  const grid = 21;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const isFinder = (r: number, c: number) => {
    const inTopLeft = r < 7 && c < 7;
    const inTopRight = r < 7 && c >= grid - 7;
    const inBottomLeft = r >= grid - 7 && c < 7;
    if (!inTopLeft && !inTopRight && !inBottomLeft) return null;
    const lr = r >= grid - 7 ? r - (grid - 7) : r;
    const lc = c >= grid - 7 ? c - (grid - 7) : c;
    if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
    if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
    return false;
  };
  const cells: React.ReactNode[] = [];
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const finder = isFinder(r, c);
      let dark = false;
      if (finder !== null) dark = finder;
      else if ((r === 6 || c === 6) && (r + c) % 2 === 0) dark = true;
      else dark = (((hash ^ (r * 31 + c * 17)) >>> 0) % 11) < 5;
      if (dark) cells.push(<rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#09291F" />);
    }
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${grid} ${grid}`} className="bg-white" aria-label="Document Verification Seal QR">
      <rect width={grid} height={grid} fill="#ffffff" />
      {cells}
    </svg>
  );
};

export const ApplicationSlipModal: React.FC<Props> = ({ application, onClose, onTrack }) => {
  const slipRef = useRef<HTMLDivElement>(null);
  const [showCongratOffer, setShowCongratOffer] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [resolvedPassportPhoto, setResolvedPassportPhoto] = useState<string>(
    application.passportPhoto && !application.passportPhoto.startsWith('/api/files/')
      ? application.passportPhoto
      : ''
  );

  useEffect(() => {
    let active = true;
    const raw = application.passportPhoto || '';
    if (!raw) {
      setResolvedPassportPhoto('');
      return;
    }
    if (!raw.startsWith('/api/files/')) {
      setResolvedPassportPhoto(raw);
      return;
    }

    const token = getInMemoryAuthToken();
    const fetcher = (url: string) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      return fetch(url, { headers, credentials: 'same-origin' });
    };

    const blobToDataUrl = (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Invalid blob read'));
        };
        reader.onerror = () => reject(new Error('Blob read failed'));
        reader.readAsDataURL(blob);
      });

    (async () => {
      try {
        const localBlob = await persistentStorage.getVaultBlob(raw);
        if (localBlob) {
          const dataUrl = await blobToDataUrl(localBlob);
          if (active) setResolvedPassportPhoto(dataUrl);
          return;
        }
        const resolvedUrl = await persistentStorage.resolvePersistentMediaUrl(raw, { fetcher });
        if (!resolvedUrl) {
          if (active) setResolvedPassportPhoto('');
          return;
        }
        if (resolvedUrl.startsWith('data:')) {
          if (active) setResolvedPassportPhoto(resolvedUrl);
          return;
        }
        const res = await fetch(resolvedUrl);
        if (!res.ok) throw new Error('Resolved file unreadable');
        const blob = await res.blob();
        const dataUrl = await blobToDataUrl(blob);
        if (active) setResolvedPassportPhoto(dataUrl);
      } catch {
        if (active) setResolvedPassportPhoto('');
      }
    })();

    return () => {
      active = false;
    };
  }, [application.passportPhoto]);

  const isPetition = Boolean(
    application.referenceNumber?.startsWith('DAN-PET') ||
    application.programCategory?.toLowerCase().includes('petition') ||
    application.programId?.includes('ticket') ||
    application.programId?.includes('petition')
  );

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const pdfBytes = await generateApplicationSlipPdf({
        id: application.id,
        referenceNumber: application.referenceNumber,
        programTitle: application.programTitle,
        programCategory: application.programCategory,
        applicantName: application.applicantName,
        nin: application.nin,
        phone: application.phone,
        email: application.email,
        lga: application.lga,
        wardOrTown: application.wardOrTown,
        date: application.date,
        submissionTime: application.submissionTime,
        status: application.status || 'SUBMITTED',
        highestEducation: application.highestEducation,
        employmentStatus: application.employmentStatus,
        qualifications: application.qualifications,
        statement: application.statement,
        isPetition,
        passportPhotoSrc: resolvedPassportPhoto,
        crestSrc: '/official_logo.png',
      });
      const safeRef = (application.referenceNumber || application.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      triggerPdfDownload(pdfBytes, `${isPetition ? 'Petition_Docket' : 'Application_Slip'}_${safeRef}.pdf`);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const statusTextColor = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return 'text-emerald-800';
      case 'UNDER REVIEW':
      case 'INITIAL REVIEW':
      case 'DOCUMENT VERIFICATION':
      case 'ELIGIBILITY ASSESSMENT':
      case 'FINAL REVIEW':
        return 'text-amber-800';
      case 'WAITLISTED':
        return 'text-blue-800';
      case 'REJECTED':
        return 'text-rose-800';
      default:
        return 'text-[#103C2E]';
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#EBE6DF] flex flex-col w-full h-full overflow-hidden print:p-0 print:bg-white print:static print:h-auto print:overflow-visible">
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4 portrait; margin: 10mm; }
        @media print {
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
          }
          body * {
            visibility: hidden;
          }
          #official-print-slip, #official-print-slip * {
            visibility: visible;
          }
          #official-print-slip {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0;
            padding: 8mm 10mm;
            box-shadow: none !important;
            background: white !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}} />

      {/* Full-Screen Top Action Bar (Hidden in Print) */}
      <div className="no-print shrink-0 bg-[#09291F] text-white px-4 sm:px-8 py-3.5 border-b border-[#C6A15B]/50">
        <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-[#D4AF37] shrink-0" />
            <h3 className="font-['Manrope'] font-bold text-sm sm:text-base tracking-wide truncate">
              {isPetition ? 'Official Constituency Petition Docket' : 'Official Application Acknowledgment Slip'}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold px-3.5 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap shrink-0"
              title="Print Official Slip"
            >
              <Printer className="w-4 h-4" />
              <span className="hidden sm:inline">Print Slip</span>
            </button>
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadPdf()}
              className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] text-xs font-extrabold px-4 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap shrink-0 disabled:opacity-60"
              title="Download Official A4 PDF"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingPdf ? 'Generating PDF...' : 'Download PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-stone-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Archival Paper Sheet Canvas */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-6 sm:py-8 print:p-0 print:overflow-visible">
        <div
          className="max-w-[820px] mx-auto w-full bg-white shadow-xl border-2 border-[#09291F] p-2 sm:p-3 print:shadow-none print:p-2"
          id="official-print-slip"
          ref={slipRef}
        >
          {/* Inner Burnished Gold Double Rule + Corner Brackets */}
          <div className="border border-[#C6A15B] p-5 sm:p-8 space-y-6 text-[#1C1917] relative bg-[#FFFDF9]">
            <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-[#09291F]" />
            <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-[#09291F]" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-[#09291F]" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-[#09291F]" />

            {/* Ceremonial Letterhead */}
            <header className="text-center space-y-2 border-b-2 border-[#09291F] pb-5">
              <div className="flex justify-center">
                <div className="w-16 h-16 rounded-full border-2 border-[#D4AF37] bg-[#09291F] p-1 shadow-sm">
                  <img
                    src="/official_logo.png"
                    alt="Official Constituency Seal"
                    className="w-full h-full rounded-full object-contain"
                  />
                </div>
              </div>
              <p className="text-[11px] font-bold tracking-[0.22em] text-[#103C2E] uppercase pt-1">
                Federal Republic of Nigeria
              </p>
              <h1 className="text-lg sm:text-2xl font-serif font-bold text-[#09291F] tracking-tight">
                National Assembly · House of Representatives
              </h1>
              <p className="text-xs font-bold text-[#8C6D2B] uppercase tracking-wider">
                Office of Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo)
              </p>
              <p className="text-xs font-serif italic text-stone-600">
                Member Representing Yabo / Shagari Federal Constituency, Sokoto State
              </p>

              <div className="pt-2">
                <span className="inline-block bg-[#09291F] text-[#D4AF37] px-6 py-2 text-[11px] font-extrabold tracking-[0.14em] uppercase border border-[#D4AF37]">
                  {isPetition
                    ? 'Official Constituency Petition & Service Docket'
                    : 'Constituency Empowerment Acknowledgment Slip'}
                </span>
              </div>
            </header>

            {/* Accession Reference Bar */}
            <div className="bg-[#FAF9F5] border border-[#C6A15B] border-t-[3px] border-t-[#09291F] p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
              <div>
                <span className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                  {isPetition ? 'Petition Reference Code' : 'Application Reference Code'}
                </span>
                <span className="text-base sm:text-lg font-extrabold font-mono tabular-nums text-[#09291F] tracking-wide select-all">
                  {application.referenceNumber}
                </span>
              </div>
              <div className="sm:border-l sm:border-stone-200 sm:pl-4">
                <span className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                  Date &amp; Time Logged
                </span>
                <span className="text-xs font-bold font-mono tabular-nums text-[#1C1917]">
                  {application.date} · {application.submissionTime || 'WAT'}
                </span>
              </div>
              <div className="sm:border-l sm:border-stone-200 sm:pl-4">
                <span className="text-[10px] font-bold text-stone-500 uppercase tracking-widest block">
                  Verification Stage
                </span>
                <span className={`text-xs font-extrabold uppercase tracking-wider ${statusTextColor(application.status)}`}>
                  {application.status || 'SUBMITTED'}
                </span>
              </div>
            </div>

            {/* Special Award Banner (Screen Only) */}
            {application.status === 'APPROVED' && (
              <div className="no-print bg-[#09291F] border border-[#D4AF37] p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4 text-white">
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 bg-[#D4AF37]/20 border border-[#D4AF37] flex items-center justify-center text-[#D4AF37] shrink-0">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-serif font-bold text-sm sm:text-base text-[#D4AF37]">
                      Selection &amp; Empowerment Award Approved
                    </h4>
                    <p className="text-xs text-emerald-100">
                      This dossier has been approved. Open your official Congratulatory Offer &amp; Award Certificate PDF.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCongratOffer(true)}
                  className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-4 py-2.5 rounded-lg font-extrabold text-xs uppercase tracking-wide flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Award className="w-4 h-4" />
                  <span>View Award Offer</span>
                </button>
              </div>
            )}

            {/* 01. Subject Details */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
                01. {isPetition ? 'Petition Subject & Classification' : 'Programme & Scheme Information'}
              </h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 border border-stone-200 bg-[#FAF9F5]">
                <div className="p-3.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                    {isPetition ? 'Petition Title' : 'Programme Name'}
                  </dt>
                  <dd className="font-bold text-sm text-[#09291F] mt-0.5">{application.programTitle}</dd>
                </div>
                <div className="p-3.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Category</dt>
                  <dd className="font-semibold text-xs text-stone-800 mt-0.5">
                    {application.programCategory || (isPetition ? 'Constituency Petition' : 'Empowerment Initiative')}
                  </dd>
                </div>
              </dl>
            </section>

            {/* 02. Personal Profile & Photo */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
                02. {isPetition ? 'Citizen Petitioner Identification & Contacts' : 'Applicant Profile & Biometric Photograph'}
              </h2>
              <div className="flex flex-col sm:flex-row items-center sm:items-stretch gap-5 border border-stone-200 bg-[#FAF9F5] p-4">
                {!isPetition && (
                  <div className="w-24 h-28 sm:w-28 sm:h-32 border-2 border-[#C6A15B] bg-white shrink-0 flex flex-col items-center justify-between overflow-hidden">
                    <div className="flex-1 w-full flex items-center justify-center overflow-hidden">
                      {resolvedPassportPhoto ? (
                        <img
                          src={resolvedPassportPhoto}
                          alt={application.applicantName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center p-2 text-stone-400">
                          <User className="w-8 h-8 mx-auto" />
                          <span className="text-[9px] font-bold uppercase mt-1 block">Passport</span>
                        </div>
                      )}
                    </div>
                    <div className="w-full bg-[#09291F] text-[#D4AF37] text-[8px] font-bold py-0.5 text-center uppercase tracking-widest">
                      Biometric ID
                    </div>
                  </div>
                )}

                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3 text-xs flex-1 w-full">
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                      {isPetition ? 'Petitioner Full Name' : 'Applicant Full Name'}
                    </dt>
                    <dd className="font-bold text-sm text-[#09291F] mt-0.5">{application.applicantName}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                      {isPetition ? 'Identifier / NIN' : 'National Identity Number'}
                    </dt>
                    <dd className="font-bold font-mono tabular-nums text-[#09291F] mt-0.5">
                      {application.nin || 'On file with Committee'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Primary Telephone</dt>
                    <dd className="font-bold font-mono tabular-nums text-[#1C1917] mt-0.5">{application.phone}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Email Address</dt>
                    <dd className="font-medium text-stone-800 mt-0.5 break-all">{application.email || 'None Provided'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Local Government Area</dt>
                    <dd className="font-bold text-[#09291F] mt-0.5">{application.lga || 'Yabo / Shagari'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Ward / Community</dt>
                    <dd className="font-bold text-[#09291F] mt-0.5">{application.wardOrTown}</dd>
                  </div>
                </dl>
              </div>
            </section>

            {/* 03. Educational & Socio-economic */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
                03. {isPetition ? 'Classification & Filing Notes' : 'Educational & Socio-Economic Background'}
              </h2>
              <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 border border-stone-200 bg-[#FAF9F5] text-xs">
                <div className="p-3.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Highest Qualification</dt>
                  <dd className="font-bold text-[#09291F] mt-0.5">{application.highestEducation || 'Verified on Screening'}</dd>
                </div>
                <div className="p-3.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Employment Status</dt>
                  <dd className="font-bold text-[#09291F] mt-0.5">{application.employmentStatus || 'Artisan / Constituent'}</dd>
                </div>
                <div className="p-3.5">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Trade / Qualifications</dt>
                  <dd className="font-bold text-[#09291F] mt-0.5 truncate">{application.qualifications || 'General Track'}</dd>
                </div>
              </dl>
            </section>

            {/* 04. Statement */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
                04. {isPetition ? 'Grievance Statement & Citizen Plea' : 'Statement of Intent & Community Impact'}
              </h2>
              <blockquote className="bg-[#F5F2EA] border border-stone-200 px-5 py-4 text-sm font-serif italic text-stone-800 leading-relaxed">
                &ldquo;{application.statement}&rdquo;
              </blockquote>
            </section>

            {/* Instructions */}
            <div className="bg-[#EBF4EF] border border-[#C6A15B]/70 p-4 space-y-1.5 text-xs text-stone-800">
              <strong className="font-extrabold uppercase tracking-wider text-[#09291F] block text-[11px]">
                Verification Instructions &amp; Collection Notice
              </strong>
              <ol className="list-decimal list-inside space-y-1 text-xs leading-relaxed">
                <li>Retain this official acknowledgment slip for screening identification at the Constituency Liaison Office.</li>
                <li>Verification committee officers review dossiers sequentially and notify shortlisted constituents via email.</li>
                <li>When invited for screening, present this slip alongside your original NIN slip and Local Government Indigene Certificate.</li>
                <li>
                  Track live progress at <strong>danmayeyabo.gov.ng</strong> using reference{' '}
                  <strong className="font-mono text-[#09291F]">{application.referenceNumber}</strong>.
                </li>
              </ol>
            </div>

            {/* Footer Seal + QR + Signatory */}
            <footer className="pt-5 border-t border-stone-300 flex flex-col sm:flex-row justify-between items-center sm:items-end gap-5">
              <div className="flex items-center gap-3.5">
                <div className="p-1.5 bg-white border border-[#C6A15B] shrink-0">
                  <VerificationQrSvg value={`REF:${application.referenceNumber}|ID:${application.id}`} size={58} />
                </div>
                <div className="border border-[#09291F] bg-[#FAF9F5] px-3.5 py-2 space-y-0.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#09291F] block">
                    Official Registration Seal
                  </span>
                  <span className="text-[10px] font-bold text-[#8C6D2B] uppercase block">
                    {isPetition ? 'Constituency Petition Desk' : 'Empowerment Screening Desk'}
                  </span>
                  <span className="text-[9px] text-stone-500 font-mono tabular-nums block">
                    Checksum: {application.id.toUpperCase().slice(0, 8)}-{application.referenceNumber.replace(/[^A-Z0-9]/g, '').slice(-8)}
                  </span>
                </div>
              </div>

              <div className="text-center sm:text-right space-y-1">
                <div className="w-52 border-b border-[#09291F] mx-auto sm:ml-auto mb-1.5"></div>
                <p className="text-xs font-bold text-[#09291F]">Screening Committee Secretary</p>
                <p className="text-[11px] font-serif italic text-stone-600">
                  Yabo / Shagari Constituency Empowerment Board
                </p>
              </div>
            </footer>
          </div>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="no-print shrink-0 bg-white px-4 sm:px-8 py-3.5 border-t border-stone-200">
        <div className="max-w-5xl mx-auto w-full flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-stone-600">
            Reference Code: <strong className="font-mono tabular-nums text-[#09291F]">{application.referenceNumber}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onTrack && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTrack(application.referenceNumber);
                }}
                className="bg-[#09291F] text-white hover:bg-[#103C2E] px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap"
              >
                <span>Track Application</span>
                <ArrowRight className="w-4 h-4 text-[#D4AF37]" />
              </button>
            )}
            <button
              type="button"
              onClick={handlePrint}
              className="bg-emerald-700 text-white hover:bg-emerald-600 px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>Print Slip</span>
            </button>
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadPdf()}
              className="bg-[#D4AF37] text-[#09291F] hover:bg-[#C6A15B] px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingPdf ? 'Generating PDF...' : 'Download PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="bg-stone-200 text-stone-800 hover:bg-stone-300 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition min-h-[38px]"
            >
              Close
            </button>
          </div>
        </div>
      </div>

      {showCongratOffer && (
        <CongratulationOfferModal
          application={application}
          onClose={() => setShowCongratOffer(false)}
        />
      )}
    </div>
  );
};
