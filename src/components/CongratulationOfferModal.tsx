import React, { useEffect, useRef, useState } from 'react';
import { ProgramApplication } from '../types';
import { Printer, Download, X, Award, User } from 'lucide-react';
import { getInMemoryAuthToken } from '../utils/adminAuth';
import { persistentStorage } from '../utils/persistentStorage';
import { generateOfferLetterPdf, triggerPdfDownload } from '../utils/clientPdfGenerator';

interface Props {
  application: ProgramApplication;
  onClose: () => void;
}

const OfferQrSvg: React.FC<{ value: string; size?: number }> = ({ value, size = 64 }) => {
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
    <svg width={size} height={size} viewBox={`0 0 ${grid} ${grid}`} className="bg-white" aria-label="Award Verification QR">
      <rect width={grid} height={grid} fill="#ffffff" />
      {cells}
    </svg>
  );
};

export const CongratulationOfferModal: React.FC<Props> = ({ application, onClose }) => {
  const offerRef = useRef<HTMLDivElement>(null);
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

  const handlePrint = () => {
    window.print();
  };

  const grantPackageDescription =
    application.awardGrantPackage ||
    (application.programCategory === 'Agriculture'
      ? '1x Complete Solar Irrigation Pumping Unit + Industrial Hose + NGN 50,000 Agricultural Input Support Grant'
      : application.programCategory === 'Skills Acquisition'
        ? '1x Heavy-Duty Tailoring/Trade Machine + Complete Tooling Kit + NGN 40,000 Apprenticeship Seed Fund'
        : application.programCategory === 'Small Business Grant'
          ? 'NGN 150,000 Direct Non-Refundable Business Working Capital Grant + MSME Financial Record Book'
          : 'Constituency Vocational Starter Kit & Direct Financial Empowerment Grant');

  const handleDownloadOfferPdf = async () => {
    setDownloadingPdf(true);
    try {
      const pdfBytes = await generateOfferLetterPdf({
        id: application.id,
        referenceNumber: application.referenceNumber,
        programTitle: application.programTitle,
        programCategory: application.programCategory,
        applicantName: application.applicantName,
        lga: application.lga,
        wardOrTown: application.wardOrTown,
        date: application.date,
        grantPackageDescription,
        passportPhotoSrc: resolvedPassportPhoto,
        crestSrc: '/official_logo.png',
      });
      const safeRef = (application.referenceNumber || application.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      triggerPdfDownload(pdfBytes, `Official_Offer_Letter_${safeRef}.pdf`);
    } finally {
      setDownloadingPdf(false);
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
          #official-congrat-offer, #official-congrat-offer * {
            visibility: visible;
          }
          #official-congrat-offer {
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

      {/* Top Action Bar */}
      <div className="no-print shrink-0 bg-[#09291F] text-white px-4 sm:px-8 py-3.5 border-b border-[#D4AF37]/50">
        <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award className="w-5 h-5 text-[#D4AF37] shrink-0" />
            <h3 className="font-['Manrope'] font-bold text-sm sm:text-base tracking-wide text-white truncate">
              Official Congratulatory Offer &amp; Award Certificate
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold px-3.5 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              <span className="hidden sm:inline">Print Offer</span>
            </button>
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadOfferPdf()}
              className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] text-xs font-extrabold px-4 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingPdf ? 'Generating PDF...' : 'Download Offer PDF'}</span>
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

      {/* Archival Award Document Canvas */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-6 sm:py-8 print:p-0 print:overflow-visible">
        <div
          className="max-w-[820px] mx-auto w-full bg-white shadow-xl border-2 border-[#09291F] p-2 sm:p-3 print:shadow-none print:p-2"
          id="official-congrat-offer"
          ref={offerRef}
        >
          {/* Inner Burnished Gold Double Frame */}
          <div className="border-2 border-[#D4AF37] p-5 sm:p-8 space-y-6 text-[#1C1917] relative bg-[#FFFDF9]">
            <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-5 h-5 border-t-2 border-l-2 border-[#09291F]" />
            <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-5 h-5 border-t-2 border-r-2 border-[#09291F]" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-5 h-5 border-b-2 border-l-2 border-[#09291F]" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-5 h-5 border-b-2 border-r-2 border-[#09291F]" />

            {/* Official Letterhead */}
            <header className="text-center space-y-2 border-b-2 border-[#09291F] pb-5">
              <div className="flex justify-center">
                <div className="w-16 h-16 rounded-full border-2 border-[#D4AF37] bg-[#09291F] p-1 shadow-sm">
                  <img
                    src="/official_logo.png"
                    alt="Federal Crest"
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
                  Official Empowerment Selection Offer &amp; Award Certificate
                </span>
              </div>
            </header>

            {/* Beneficiary Accession Metadata + Biometric Portrait */}
            <div className="bg-[#FAF9F5] border border-[#C6A15B] p-4 sm:p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-5">
              <dl className="space-y-3 flex-1 w-full">
                <div>
                  <dt className="text-[10px] text-stone-500 uppercase tracking-widest font-bold">
                    Official Beneficiary Reference
                  </dt>
                  <dd className="font-mono tabular-nums text-base sm:text-lg font-extrabold text-[#09291F] tracking-wider select-all">
                    {application.referenceNumber}
                  </dd>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-stone-200">
                  <div>
                    <dt className="text-[10px] text-stone-500 uppercase tracking-wider font-bold">Date of Approval</dt>
                    <dd className="font-mono tabular-nums font-bold text-[#1C1917] mt-0.5">{application.date}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-stone-500 uppercase tracking-wider font-bold">Approved Scheme</dt>
                    <dd className="font-bold text-[#09291F] mt-0.5">{application.programTitle}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-stone-500 uppercase tracking-wider font-bold">Constituency Ward</dt>
                    <dd className="font-bold text-[#09291F] mt-0.5">
                      {application.lga || 'Yabo/Shagari'} · {application.wardOrTown}
                    </dd>
                  </div>
                </div>
              </dl>

              <div className="w-24 h-28 sm:w-28 sm:h-32 border-2 border-[#D4AF37] bg-white shrink-0 flex flex-col items-center justify-between overflow-hidden self-center sm:self-auto">
                <div className="flex-1 w-full flex items-center justify-center overflow-hidden">
                  {resolvedPassportPhoto ? (
                    <img
                      src={resolvedPassportPhoto}
                      alt={application.applicantName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center p-2 text-center text-stone-400">
                      <User className="w-8 h-8 text-stone-400" />
                      <span className="text-[9px] font-bold uppercase mt-1">Photo</span>
                    </div>
                  )}
                </div>
                <div className="w-full bg-[#09291F] text-[#D4AF37] text-[8px] font-bold py-0.5 text-center uppercase tracking-widest">
                  Official Photo
                </div>
              </div>
            </div>

            {/* Ceremonial Congratulations Banner */}
            <div className="bg-[#09291F] text-white px-5 py-4 border border-[#D4AF37] text-center space-y-1">
              <h2 className="font-serif font-bold text-base sm:text-lg text-[#D4AF37] tracking-wide">
                Congratulations, {application.applicantName.toUpperCase()}
              </h2>
              <p className="text-xs text-emerald-100">
                You have been officially selected &amp; approved as a beneficiary of{' '}
                <strong className="text-white">{application.programTitle}</strong>.
              </p>
            </div>

            {/* Formal Body Citation */}
            <div className="space-y-4 text-sm font-serif text-stone-800 leading-relaxed">
              <p>
                On behalf of <strong>Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo)</strong>, Member representing Yabo/Shagari Federal Constituency in the House of Representatives, 10th National Assembly, we are pleased to formally inform you that following the merit-based screening conducted by the Constituency Empowerment Committee, your application has been <strong>OFFICIALLY APPROVED</strong>.
              </p>

              {/* Certified Grant Specification Plaque */}
              <div className="bg-[#F3EFE5] border border-[#D4AF37] border-t-[3px] border-t-[#103C2E] p-4 sm:p-5 space-y-1.5 font-sans">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8C6D2B] block">
                  Certified Empowerment Allocation &amp; Grant Specification
                </span>
                <p className="font-extrabold text-sm sm:text-base text-[#09291F]">
                  {grantPackageDescription}
                </p>
              </div>

              {/* Induction Protocol */}
              <div className="bg-[#FAF9F5] border border-stone-200 p-4 space-y-1.5 text-xs font-sans">
                <strong className="text-[#09291F] uppercase tracking-wider font-extrabold block text-[11px]">
                  Mandatory Protocol for Collection &amp; Induction
                </strong>
                <ol className="list-decimal list-inside space-y-1 text-stone-700 leading-relaxed">
                  <li>Present this printed Official Offer Letter at the Yabo/Shagari Constituency Liaison Office during scheduled distribution.</li>
                  <li>Bring your original National Identity Number (NIN) slip/card and Local Government Indigene Certificate for verification.</li>
                  <li>Disbursement and equipment handover will be executed strictly to the verified beneficiary matching the photograph above.</li>
                </ol>
              </div>

              <p className="text-xs sm:text-sm font-serif italic text-center text-stone-600 pt-1">
                &ldquo;This empowerment award is conferred in trust to foster self-reliance, local enterprise, and lasting economic advancement across Yabo and Shagari.&rdquo; — Hon. Umar Yusuf Yabo
              </p>
            </div>

            {/* Footer Seal + QR + Hon. Member Signature */}
            <footer className="pt-5 border-t-2 border-[#09291F] flex flex-col sm:flex-row justify-between items-center sm:items-end gap-5">
              <div className="flex items-center gap-3.5">
                <div className="p-1.5 bg-white border border-[#D4AF37] shrink-0">
                  <OfferQrSvg value={`OFFER:${application.referenceNumber}|ID:${application.id}`} size={58} />
                </div>
                <div className="border-2 border-double border-[#09291F] bg-[#EBF4EF] px-4 py-2.5 text-left">
                  <span className="text-[9px] font-extrabold uppercase text-[#09291F] tracking-widest block">
                    Officially Approved &amp; Certified
                  </span>
                  <span className="text-[11px] font-extrabold text-emerald-900 block">
                    Constituency Empowerment Board
                  </span>
                  <span className="text-[9px] text-stone-600 font-mono block">
                    10th National Assembly · Abuja
                  </span>
                </div>
              </div>

              <div className="text-center sm:text-right space-y-1">
                <div className="w-52 border-b-2 border-[#09291F] mx-auto sm:ml-auto mb-1.5"></div>
                <strong className="text-xs font-extrabold text-[#09291F] block">
                  HON. (DR.) UMAR YUSUF YABO
                </strong>
                <span className="text-[11px] font-serif italic text-stone-600 block">
                  Member, House of Representatives
                </span>
                <span className="text-[10px] text-[#8C6D2B] font-bold uppercase tracking-wider block">
                  Yabo / Shagari Federal Constituency
                </span>
              </div>
            </footer>
          </div>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="no-print shrink-0 bg-white px-4 sm:px-8 py-3.5 border-t border-stone-200">
        <div className="max-w-5xl mx-auto w-full flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-stone-600">
            Beneficiary Ref: <strong className="font-mono tabular-nums text-[#09291F]">{application.referenceNumber}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="bg-emerald-700 hover:bg-emerald-600 text-white px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>Print Offer</span>
            </button>
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadOfferPdf()}
              className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition min-h-[38px] whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingPdf ? 'Generating PDF...' : 'Download Offer PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="bg-stone-200 hover:bg-stone-300 text-stone-800 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition min-h-[38px]"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
