import React, { useState } from 'react';
import { Download, Printer, FileText } from 'lucide-react';
import { LegislativeRecord, Project, EmpowermentProgram } from '../types';
import { generateParliamentaryGazettePdf, triggerPdfDownload } from '../utils/clientPdfGenerator';

interface Props {
  legislative: LegislativeRecord[];
  projects: Project[];
  programs: EmpowermentProgram[];
  currentLang: string;
}

export const ParliamentaryGazetteExporter: React.FC<Props> = ({
  legislative,
  projects,
  programs,
}) => {
  const [exporting, setExporting] = useState(false);

  const generatedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const handleDownloadGazettePdf = async () => {
    setExporting(true);
    try {
      const pdfBytes = await generateParliamentaryGazettePdf({
        generatedDate,
        crestSrc: '/official_logo.png',
        legislative: legislative.map((l) => ({
          title: l.title,
          category: l.category,
          status: l.status,
          date: l.date,
        })),
        projects: projects.map((p) => ({
          title: p.title,
          category: p.category,
          location: p.location,
          status: p.status,
        })),
        programs: programs.map((pr) => ({
          title: pr.title,
          category: pr.category,
          targetBeneficiaries: pr.targetBeneficiaries,
          status: pr.status,
        })),
      });
      triggerPdfDownload(
        pdfBytes,
        `Official_Parliamentary_Gazette_${new Date().toISOString().slice(0, 10)}.pdf`
      );
    } finally {
      setExporting(false);
    }
  };

  const handlePrintGazette = () => {
    window.print();
  };

  return (
    <div className="portal-narrow-page space-y-6 animate-fadeIn print:p-0 print:max-w-none">
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4 portrait; margin: 12mm; }
        @media print {
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
          }
          body * {
            visibility: hidden;
          }
          #official-parliamentary-gazette, #official-parliamentary-gazette * {
            visibility: visible;
          }
          #official-parliamentary-gazette {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0;
            padding: 8mm;
            box-shadow: none !important;
            background: white !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}} />

      {/* Header Banner & Action Controls */}
      <div className="no-print bg-[#09291F] text-white rounded-2xl p-6 sm:p-8 shadow-sm border border-[#C6A15B]/40 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="space-y-1.5 max-w-xl">
          <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#D4AF37] block">
            Official Parliamentary Gazette &amp; Hansard
          </span>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-white leading-tight">
            Parliamentary Scorecard &amp; Gazette Exporter
          </h1>
          <p className="text-stone-200 text-xs sm:text-sm leading-relaxed">
            Preview, download as a multi-page archival A4 PDF, or print the certified constituency scorecard for Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleDownloadGazettePdf()}
            disabled={exporting}
            className="bg-[#D4AF37] hover:bg-[#C6A15B] text-[#09291F] px-4 py-2.5 rounded-lg font-extrabold text-xs uppercase tracking-wide transition cursor-pointer flex items-center gap-2 min-h-[40px] whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>{exporting ? 'Generating Gazette...' : 'Download Official Gazette PDF'}</span>
          </button>
          <button
            type="button"
            onClick={handlePrintGazette}
            className="bg-emerald-700 hover:bg-emerald-600 text-white px-4 py-2.5 rounded-lg font-bold text-xs uppercase tracking-wide transition cursor-pointer flex items-center gap-2 min-h-[40px] whitespace-nowrap"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>Print Gazette</span>
          </button>
        </div>
      </div>

      {/* Live Archival Gazette Document Sheet */}
      <div
        id="official-parliamentary-gazette"
        className="bg-white border-2 border-[#09291F] p-2 sm:p-3 shadow-lg print:shadow-none print:p-1"
      >
        <div className="border border-[#C6A15B] bg-[#FFFDF9] p-5 sm:p-8 space-y-6 text-[#1C1917] relative">
          <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-[#09291F]" />
          <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-[#09291F]" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-[#09291F]" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-[#09291F]" />

          {/* Gazette Letterhead */}
          <header className="text-center space-y-2 border-b-2 border-[#09291F] pb-5">
            <div className="flex justify-center">
              <div className="w-16 h-16 rounded-full border-2 border-[#D4AF37] bg-[#09291F] p-1">
                <img
                  src="/official_logo.png"
                  alt="National Assembly Seal"
                  className="w-full h-full rounded-full object-contain"
                />
              </div>
            </div>
            <p className="text-[11px] font-bold tracking-[0.22em] text-[#103C2E] uppercase pt-1">
              Federal Republic of Nigeria
            </p>
            <h2 className="text-lg sm:text-2xl font-serif font-bold text-[#09291F]">
              House of Representatives · National Assembly, Abuja
            </h2>
            <p className="text-xs font-bold text-[#8C6D2B] uppercase tracking-wider">
              Office of Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo)
            </p>
            <p className="text-xs font-serif italic text-stone-600">
              Member Representing Yabo / Shagari Federal Constituency, Sokoto State
            </p>
            <div className="pt-2">
              <span className="inline-block bg-[#09291F] text-[#D4AF37] px-6 py-2 text-[11px] font-extrabold tracking-[0.14em] uppercase border border-[#D4AF37]">
                Official Parliamentary &amp; Constituency Gazette (2026)
              </span>
            </div>
          </header>

          {/* Executive Summary */}
          <div className="bg-[#F3EFE5] border border-[#C6A15B] p-4 sm:p-5 text-sm font-serif leading-relaxed text-stone-800">
            <strong className="font-sans text-[11px] uppercase tracking-wider text-[#09291F] block mb-1">
              Executive Summary
            </strong>
            This certified legislative gazette compiles the verified bills sponsored, motions moved, constituency infrastructure projects executed, and human-capital empowerment allocations facilitated by Hon. (Dr.) Umar Yusuf Yabo during the 10th National Assembly session.
          </div>

          {/* 3-Column Scorecard Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#103C2E] p-4">
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 block">
                Legislative Bills &amp; Motions
              </span>
              <strong className="text-2xl font-mono tabular-nums font-extrabold text-[#09291F] block mt-1">
                {legislative.length}
              </strong>
              <span className="text-[11px] text-stone-600">Recorded in 10th Assembly</span>
            </div>
            <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#103C2E] p-4">
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 block">
                Constituency Projects
              </span>
              <strong className="text-2xl font-mono tabular-nums font-extrabold text-[#09291F] block mt-1">
                {projects.length}
              </strong>
              <span className="text-[11px] text-stone-600">Across Yabo &amp; Shagari Wards</span>
            </div>
            <div className="bg-[#FAF9F5] border border-stone-200 border-t-[3px] border-t-[#C6A15B] p-4">
              <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500 block">
                Empowerment Schemes
              </span>
              <strong className="text-2xl font-mono tabular-nums font-extrabold text-[#09291F] block mt-1">
                {programs.length}
              </strong>
              <span className="text-[11px] text-stone-600">Active human-capital tracks</span>
            </div>
          </div>

          {/* Section 1: Legislative Bills & Motions */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
              01. Key Legislative Bills &amp; Motions ({legislative.length} Recorded)
            </h3>
            <div className="overflow-x-auto border border-stone-200">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#09291F] text-[#D4AF37] uppercase text-[10px] tracking-wider">
                    <th className="p-2.5 font-bold">Bill / Motion Title</th>
                    <th className="p-2.5 font-bold">Category</th>
                    <th className="p-2.5 font-bold">Stage / Status</th>
                    <th className="p-2.5 font-bold text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {legislative.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-4 text-center font-serif italic text-stone-500">
                        No legislative bills recorded in this schedule yet.
                      </td>
                    </tr>
                  ) : (
                    legislative.map((l, idx) => (
                      <tr key={l.id || idx} className={idx % 2 === 0 ? 'bg-[#FAF9F5]' : 'bg-white'}>
                        <td className="p-2.5 font-bold text-[#09291F]">{l.title}</td>
                        <td className="p-2.5 text-stone-700">{l.category}</td>
                        <td className="p-2.5 font-bold text-emerald-800">{l.status}</td>
                        <td className="p-2.5 font-mono tabular-nums text-right text-stone-600 whitespace-nowrap">{l.date}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 2: Constituency Projects */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
              02. Constituency Infrastructure &amp; Development Projects ({projects.length} Executed)
            </h3>
            <div className="overflow-x-auto border border-stone-200">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#09291F] text-[#D4AF37] uppercase text-[10px] tracking-wider">
                    <th className="p-2.5 font-bold">Project Title</th>
                    <th className="p-2.5 font-bold">Sector</th>
                    <th className="p-2.5 font-bold">Ward / Location</th>
                    <th className="p-2.5 font-bold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {projects.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-4 text-center font-serif italic text-stone-500">
                        No constituency infrastructure projects recorded yet.
                      </td>
                    </tr>
                  ) : (
                    projects.map((p, idx) => (
                      <tr key={p.id || idx} className={idx % 2 === 0 ? 'bg-[#FAF9F5]' : 'bg-white'}>
                        <td className="p-2.5 font-bold text-[#09291F]">{p.title}</td>
                        <td className="p-2.5 text-stone-700">{p.category}</td>
                        <td className="p-2.5 text-stone-700">{p.location}</td>
                        <td className="p-2.5 font-bold text-emerald-800 text-right">{p.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 3: Empowerment Schemes */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#09291F] border-b border-[#C6A15B]/60 pb-1">
              03. Human Capital &amp; Empowerment Schemes ({programs.length} Active Schemes)
            </h3>
            <div className="overflow-x-auto border border-stone-200">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#09291F] text-[#D4AF37] uppercase text-[10px] tracking-wider">
                    <th className="p-2.5 font-bold">Scheme Title</th>
                    <th className="p-2.5 font-bold">Category</th>
                    <th className="p-2.5 font-bold">Target Beneficiaries</th>
                    <th className="p-2.5 font-bold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {programs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-4 text-center font-serif italic text-stone-500">
                        No empowerment schemes published yet.
                      </td>
                    </tr>
                  ) : (
                    programs.map((pr, idx) => (
                      <tr key={pr.id || idx} className={idx % 2 === 0 ? 'bg-[#FAF9F5]' : 'bg-white'}>
                        <td className="p-2.5 font-bold text-[#09291F]">{pr.title}</td>
                        <td className="p-2.5 text-stone-700">{pr.category}</td>
                        <td className="p-2.5 text-stone-700">{pr.targetBeneficiaries}</td>
                        <td className="p-2.5 font-bold text-emerald-800 text-right">{pr.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Verification Seal Footer */}
          <footer className="pt-4 border-t border-stone-300 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-[#EBF4EF] border border-[#C6A15B]/70 p-4 text-xs">
            <div className="flex items-start gap-2.5">
              <FileText className="w-4 h-4 text-[#09291F] shrink-0 mt-0.5" />
              <div>
                <strong className="uppercase text-[#09291F] block tracking-wider text-[11px]">
                  Certified True Copy · Official Parliamentary Record
                </strong>
                <span className="text-stone-700 font-serif">
                  National Assembly Complex, Three Arms Zone, Abuja
                </span>
              </div>
            </div>
            <div className="sm:text-right font-mono tabular-nums text-[11px] text-[#09291F]">
              <strong className="block uppercase font-sans text-[10px] tracking-wider text-[#8C6D2B]">
                Certification Date
              </strong>
              <span>{generatedDate}</span>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
};
