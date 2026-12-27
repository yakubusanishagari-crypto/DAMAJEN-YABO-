import React, { useEffect, useRef, useState } from 'react';
import { ProgramApplication } from '../types';
import { 
  Printer, Download, X, Award, CheckCircle2, ShieldCheck, 
  MapPin, Calendar, FileText, Building2, User 
} from 'lucide-react';
import { getInMemoryAuthToken } from '../utils/adminAuth';
import { persistentStorage } from '../utils/persistentStorage';

interface Props {
  application: ProgramApplication;
  onClose: () => void;
}

export const CongratulationOfferModal: React.FC<Props> = ({ application, onClose }) => {
  const offerRef = useRef<HTMLDivElement>(null);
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

  const grantPackageDescription = application.awardGrantPackage || 
    (application.programCategory === 'Agriculture' ? '1x Complete Solar Irrigation Pumping Unit + Industrial Hose + ₦50,000 Agricultural Input Support Grant' :
     application.programCategory === 'Skills Acquisition' ? '1x Heavy-Duty Tailoring/Trade Machine + Complete Tooling Kit + ₦40,000 Apprenticeship Seed Fund' :
     application.programCategory === 'Small Business Grant' ? '₦150,000 Direct Non-Refundable Business Working Capital Grant + MSME Financial Record Book' :
     'Constituency Vocational Starter Kit & Direct Financial Empowerment Grant');

  const escapeHtml = (value: unknown): string =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const safeImageSrc = (rawUrl: string): string => {
    const trimmed = (rawUrl || '').trim();
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed)) return trimmed;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return '';
  };

  const handleDownloadOffer = () => {
    const safePassportSrc = safeImageSrc(resolvedPassportPhoto);
    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Official_Offer_Letter_${escapeHtml(application.referenceNumber)}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm; }
    body { font-family: 'Times New Roman', Times, serif; color: #103C2E; background: #fff; margin: 0; padding: 25px; line-height: 1.5; }
    .header { text-align: center; border-bottom: 3px double #103C2E; padding-bottom: 15px; margin-bottom: 25px; }
    .crest { width: 75px; height: 75px; margin: 0 auto 10px; }
    .title-republic { font-size: 13px; font-weight: bold; letter-spacing: 2px; text-transform: uppercase; margin: 0; color: #103C2E; }
    .title-nass { font-size: 17px; font-weight: 900; color: #103C2E; margin: 3px 0; text-transform: uppercase; }
    .title-office { font-size: 13px; font-weight: bold; color: #9A7B38; text-transform: uppercase; margin: 2px 0; }
    .title-award { font-size: 19px; font-weight: 900; color: #09291F; background: #eaf3ee; display: inline-block; padding: 7px 25px; border-radius: 6px; margin-top: 15px; border: 2px solid #103C2E; letter-spacing: 1.5px; text-transform: uppercase; }
    .top-meta { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; font-family: sans-serif; font-size: 12px; }
    .photo-frame { width: 110px; height: 135px; border: 2px solid #9A7B38; padding: 3px; background: #faf9f5; text-align: center; }
    .photo-frame img { width: 100%; height: 100%; object-fit: cover; }
    .congrats-banner { background: #0e3d2f; color: #D4AF37; padding: 12px 18px; border-radius: 6px; font-family: sans-serif; font-size: 14px; font-weight: bold; text-align: center; margin: 20px 0; letter-spacing: 0.5px; }
    .content-p { font-size: 14px; text-align: justify; margin: 12px 0; line-height: 1.6; }
    .package-box { background: #faf8f2; border: 1.5px solid #D4AF37; padding: 15px; border-radius: 6px; margin: 20px 0; font-family: sans-serif; }
    .package-title { font-size: 12px; font-weight: 900; color: #103C2E; text-transform: uppercase; margin-bottom: 6px; }
    .package-item { font-size: 14px; font-weight: bold; color: #09291F; }
    .instructions-box { background: #fdfbf7; border-left: 4px solid #103C2E; padding: 12px 16px; font-family: sans-serif; font-size: 12px; margin: 20px 0; }
    .footer-seal { margin-top: 35px; display: flex; justify-content: space-between; align-items: flex-end; padding-top: 20px; border-top: 1px solid #c2cfc7; }
    .seal-stamp { border: 2px double #103C2E; padding: 10px 16px; border-radius: 6px; text-align: center; font-family: sans-serif; font-size: 10px; font-weight: bold; text-transform: uppercase; color: #103C2E; }
    .signature-box { text-align: right; font-family: sans-serif; font-size: 12px; }
    .sig-line { width: 200px; border-bottom: 1.5px solid #103C2E; margin-bottom: 6px; display: inline-block; }
  </style>
</head>
<body>
  <div class="header">
    <p class="title-republic">FEDERAL REPUBLIC OF NIGERIA</p>
    <p class="title-nass">HOUSE OF REPRESENTATIVES • NATIONAL ASSEMBLY</p>
    <p class="title-office">Office of Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo)</p>
    <p style="font-size: 11px; margin: 0; color: #3a5043;">Member Representing Yabo/Shagari Federal Constituency, Sokoto State</p>
    <div class="title-award">OFFICIAL NOTIFICATION OF EMPOWERMENT SELECTION & AWARD</div>
  </div>

  <div class="top-meta">
    <div>
      <div><strong>OFFICIAL REF NO:</strong> <span style="font-family: monospace; font-size: 14px; color: #103C2E;">${escapeHtml(application.referenceNumber)}</span></div>
      <div><strong>DATE OF ISSUANCE:</strong> ${escapeHtml(application.date)}</div>
      <div><strong>SCHEME:</strong> ${escapeHtml(application.programTitle)}</div>
      <div><strong>LGA / WARD:</strong> ${escapeHtml(application.lga || 'Yabo/Shagari')} • ${escapeHtml(application.wardOrTown)}</div>
    </div>
    <div class="photo-frame">
      ${safePassportSrc ? `<img src="${escapeHtml(safePassportSrc)}" alt="Applicant Photo" />` : '<div style="display:flex;height:100%;align-items:center;justify-content:center;font-size:10px;color:#888;">OFFICIAL BIOMETRIC PHOTO</div>'}
    </div>
  </div>

  <div class="congrats-banner">
    CONGRATULATIONS — YOU HAVE BEEN OFFICIALLY SELECTED &amp; APPROVED
  </div>

  <p class="content-p">
    <strong>Dear ${escapeHtml((application.applicantName || '').toUpperCase())},</strong>
  </p>

  <p class="content-p">
    On behalf of <strong>Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo)</strong>, Member representing Yabo/Shagari Federal Constituency in the House of Representatives, 10th National Assembly, we take immense pleasure in informing you that your application for the <strong>"${escapeHtml(application.programTitle)}"</strong> has successfully completed the rigorous screening and verification exercise and has been <strong>OFFICIALLY APPROVED</strong>.
  </p>

  <div class="package-box">
    <div class="package-title">APPROVED EMPOWERMENT ALLOCATION &amp; AWARD SPECIFICATION:</div>
    <div class="package-item">${escapeHtml(grantPackageDescription)}</div>
  </div>

  <div class="instructions-box">
    <strong>MANDATORY INSTRUCTIONS FOR COLLECTION & INDUCTION:</strong><br/>
    1. <strong>Physical Orientation & Induction:</strong> You are scheduled to attend the orientation and physical hand-over session at the Yabo Constituency Central Secretariat / Liaison Headquarters.<br/>
    2. <strong>Mandatory Credentials to Bring:</strong> You must present this printed Official Congratulatory Offer Letter, your original National Identity Card (NIN slip), and Local Government Indigene Certificate.<br/>
    3. <strong>Identity Verification:</strong> Your physical appearance must match the official biometric passport photograph affixed to this offer document.
  </div>

  <p class="content-p" style="font-size: 13px; font-style: italic;">
    "This empowerment award is conferred upon you in trust to foster self-reliance, local enterprise, and economic advancement across Yabo and Shagari." — Hon. Umar Yusuf Yabo.
  </p>

  <div class="footer-seal">
    <div class="seal-stamp">
      OFFICIALLY APPROVED & CERTIFIED<br/>
      CONSTITUENCY EMPOWERMENT BOARD<br/>
      NATIONAL ASSEMBLY • ABUJA
    </div>
    <div class="signature-box">
      <div class="sig-line"></div><br/>
      <strong>Hon. (Dr.) Umar Yusuf Yabo</strong><br/>
      Member, House of Representatives<br/>
      Yabo/Shagari Federal Constituency
    </div>
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Official_Offer_Letter_${application.referenceNumber}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-100 flex flex-col w-full h-full overflow-hidden print:p-0 print:bg-white print:static print:h-auto print:overflow-visible">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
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
            padding: 10mm 15mm;
            border: none !important;
            box-shadow: none !important;
            background: white !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}} />

      {/* Full-Screen Top Bar */}
      <div className="no-print shrink-0 bg-[#103C2E] text-white px-4 sm:px-8 py-4 border-b border-[#D4AF37]/50">
        <div className="max-w-5xl mx-auto w-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Award className="w-5 h-5 text-[#D4AF37] shrink-0" />
            <h3 className="font-['Manrope'] font-bold text-sm sm:text-base uppercase tracking-wider text-white truncate">
              OFFICIAL CONGRATULATORY OFFER & AWARD CERTIFICATE
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handlePrint}
              className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-3 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm uppercase tracking-wide transition min-h-[38px] whitespace-nowrap"
              title="Print Official Award Document"
            >
              <Printer className="w-4 h-4" />
              <span className="hidden sm:inline">PRINT OFFER</span>
            </button>
            <button
              onClick={handleDownloadOffer}
              className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] text-xs font-bold px-3 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm uppercase tracking-wide transition min-h-[38px] whitespace-nowrap"
              title="Download Standalone Document"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">DOWNLOAD OFFER</span>
            </button>
            <button
              onClick={onClose}
              className="text-stone-300 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Award Document Canvas */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10 print:p-0 print:overflow-visible">
        <div
          className="max-w-5xl mx-auto w-full bg-white rounded-2xl shadow-sm border-2 border-[#D4AF37]/70 p-6 sm:p-10 space-y-6 text-[#103C2E] print:rounded-none print:border-none print:shadow-none print:p-0"
          id="official-congrat-offer"
          ref={offerRef}
        >
          
          {/* Official Letterhead Header */}
          <div className="text-center space-y-2 border-b-2 border-[#103C2E] pb-6 relative">
            <div className="flex justify-center items-center gap-3">
              <img
                src="/official_logo.png"
                alt="Federal Crest"
                className="w-16 h-16 rounded-full object-contain border-2 border-[#D4AF37] shadow-md bg-[#07241A] p-1"
              />
            </div>
            <div>
              <p className="text-[11px] font-extrabold tracking-[0.25em] text-[#103C2E] uppercase">
                FEDERAL REPUBLIC OF NIGERIA
              </p>
              <h2 className="text-base sm:text-xl font-black font-['Manrope'] text-[#103C2E] uppercase tracking-wide">
                NATIONAL ASSEMBLY • HOUSE OF REPRESENTATIVES
              </h2>
              <p className="text-xs font-bold text-[#8C6D2B] uppercase tracking-wider">
                OFFICE OF HON. (DR.) UMAR YUSUF YABO (DAN MAJEN YABO)
              </p>
              <p className="text-[11px] text-stone-500 font-medium">
                Member Representing Yabo/Shagari Federal Constituency, Sokoto State
              </p>
            </div>

            <div className="inline-block mt-2 bg-gradient-to-r from-[#103C2E] via-[#09291F] to-[#103C2E] text-[#D4AF37] px-6 py-1.5 rounded-full text-xs font-black tracking-widest uppercase border border-[#D4AF37] shadow-sm">
              OFFICIAL EMPOWERMENT SELECTION OFFER & AWARD NOTIFICATION
            </div>
          </div>

          {/* Top Meta Bar + Passport Photo */}
          <div className="bg-[#FAF9F5] border border-[#C6A15B]/50 rounded-2xl p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div className="space-y-1.5 text-xs">
              <div>
                <span className="text-[10px] text-stone-500 uppercase font-bold block">OFFICIAL BENEFICIARY REF:</span>
                <span className="font-mono text-base font-black text-[#103C2E] tracking-wider select-all">
                  {application.referenceNumber}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs pt-1">
                <div>
                  <span className="text-[10px] text-stone-500 uppercase font-bold block">DATE OF APPROVAL:</span>
                  <span className="font-bold text-[#103C2E]">{application.date}</span>
                </div>
                <div>
                  <span className="text-[10px] text-stone-500 uppercase font-bold block">CONSTITUENCY:</span>
                  <span className="font-bold text-[#103C2E]">{application.lga || 'Yabo/Shagari'} ({application.wardOrTown})</span>
                </div>
              </div>
            </div>

            {/* Prominent Biometric Passport Photo */}
            <div className="w-24 h-28 sm:w-28 sm:h-32 rounded-xl overflow-hidden border-2 border-[#D4AF37] bg-stone-100 shadow-md shrink-0 flex flex-col items-center justify-center relative p-0.5">
              {resolvedPassportPhoto ? (
                <img
                  src={resolvedPassportPhoto}
                  alt={application.applicantName}
                  className="w-full h-full object-cover rounded-lg"
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-2 text-center text-stone-400">
                  <User className="w-8 h-8 text-stone-400" />
                  <span className="text-[9px] font-bold uppercase mt-1">Verified Photo</span>
                </div>
              )}
              <div className="absolute bottom-0 inset-x-0 bg-[#103C2E]/90 text-[#D4AF37] text-[8px] font-bold py-0.5 text-center uppercase tracking-wider">
                Official Photo
              </div>
            </div>
          </div>

          {/* Congratulations Highlight Banner */}
          <div className="bg-gradient-to-r from-[#103C2E] to-[#0A261E] text-white p-4 rounded-2xl border border-[#D4AF37]/60 flex items-center gap-3 shadow-md">
            <div className="w-10 h-10 rounded-full bg-[#D4AF37]/20 flex items-center justify-center text-[#D4AF37] shrink-0 border border-[#D4AF37]">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h4 className="font-['Manrope'] font-bold text-sm sm:text-base text-[#D4AF37] uppercase tracking-wide">
                CONGRATULATIONS, {application.applicantName.toUpperCase()}!
              </h4>
              <p className="text-xs text-emerald-100">
                You have been selected as an official beneficiary for the <strong>{application.programTitle}</strong>.
              </p>
            </div>
          </div>

          {/* Formal Body of Letter */}
          <div className="space-y-3 text-xs sm:text-sm text-stone-800 leading-relaxed">
            <p>
              We are pleased to formally notify you that following the thorough, merit-based screening conducted by the Constituency Screening Committee, your application has been <strong>OFFICIALLY APPROVED</strong>.
            </p>

            {/* Award Package Specifications */}
            <div className="bg-[#FAF8F2] border-2 border-[#C6A15B]/60 p-4 rounded-2xl space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-[#103C2E] block">
                CERTIFIED EMPOWERMENT GRANT / ALLOCATION PACKAGE:
              </span>
              <p className="font-extrabold text-sm sm:text-base text-[#09291F]">
                {grantPackageDescription}
              </p>
            </div>

            {/* Instructions */}
            <div className="bg-stone-50 border border-stone-200 p-4 rounded-xl space-y-1.5 text-xs">
              <strong className="text-[#103C2E] uppercase font-bold block">
                NEXT STEPS & INDUCTION PROTOCOL:
              </strong>
              <ul className="list-disc list-inside space-y-1 text-stone-700">
                <li>Present this printed Offer Letter at the Constituency Liaison Office during designated distribution dates.</li>
                <li>Bring your original National Identity Number (NIN) Slip/Card and Local Government Indigene Certificate for physical matching.</li>
                <li>Disbursement and equipment handover will be executed strictly to the verified beneficiary matching the biometric photograph above.</li>
              </ul>
            </div>
          </div>

          {/* Official Signatures and Seal */}
          <div className="pt-6 border-t-2 border-[#103C2E] flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 text-xs">
            <div className="border-2 border-double border-[#103C2E] p-3 rounded-xl text-center">
              <span className="text-[9px] font-black uppercase text-[#103C2E] tracking-widest block">
                OFFICIAL SEAL OF APPROVAL
              </span>
              <span className="text-[11px] font-black text-emerald-800 block">
                CONSTITUENCY EMPOWERMENT BOARD
              </span>
              <span className="text-[9px] text-stone-500 font-mono">10TH NATIONAL ASSEMBLY • NIGERIA</span>
            </div>

            <div className="text-right space-y-1 self-end">
              <div className="w-48 border-b-2 border-[#103C2E] ml-auto mb-1"></div>
              <strong className="text-xs font-black text-[#103C2E] block">
                HON. (DR.) UMAR YUSUF YABO
              </strong>
              <span className="text-[10px] text-stone-600 block">Member, House of Representatives</span>
              <span className="text-[10px] text-[#8C6D2B] font-bold block">Yabo/Shagari Federal Constituency</span>
            </div>
          </div>
        </div>
      </div>

      {/* Full-Screen Bottom Action Bar */}
      <div className="no-print shrink-0 bg-white px-4 sm:px-8 py-4 border-t border-stone-200">
        <div className="max-w-5xl mx-auto w-full flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-stone-600">
            Beneficiary Ref: <strong className="font-mono text-[#103C2E]">{application.referenceNumber}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handlePrint}
              className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm uppercase tracking-wide min-h-[40px]"
            >
              <Printer className="w-4 h-4" />
              <span>PRINT OFFER</span>
            </button>
            <button
              onClick={handleDownloadOffer}
              className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm uppercase tracking-wide min-h-[40px]"
            >
              <Download className="w-4 h-4" />
              <span>DOWNLOAD OFFER</span>
            </button>
            <button
              onClick={onClose}
              className="bg-stone-200 hover:bg-stone-300 text-stone-700 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition uppercase tracking-wide min-h-[40px]"
            >
              CLOSE
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
