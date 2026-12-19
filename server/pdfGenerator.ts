/**
 * Pure TypeScript PDF 1.4 binary builder with zero native/browser dependencies.
 * Supports CR80 standard ID cards (85.60mm x 53.98mm => 242.65pt x 153.01pt)
 * and A4 portrait executive analytics reports (595.28pt x 841.89pt).
 */

interface PdfPageSpec {
  widthPt: number;
  heightPt: number;
  commands: string[];
}

function escapePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .slice(0, 140);
}

function rgbFill(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`;
}

function rgbStroke(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`;
}

function drawRect(x: number, y: number, w: number, h: number, fill?: [number, number, number], stroke?: [number, number, number]): string {
  const ops: string[] = [];
  if (fill) ops.push(rgbFill(fill[0], fill[1], fill[2]));
  if (stroke) ops.push(rgbStroke(stroke[0], stroke[1], stroke[2]));
  ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
  if (fill && stroke) ops.push('B');
  else if (fill) ops.push('f');
  else ops.push('S');
  return ops.join('\n');
}

function drawText(x: number, y: number, text: string, size: number, bold = false, color: [number, number, number] = [20, 20, 20]): string {
  const font = bold ? '/F2' : '/F1';
  return [
    'BT',
    `${font} ${size.toFixed(1)} Tf`,
    rgbFill(color[0], color[1], color[2]),
    `${x.toFixed(2)} ${y.toFixed(2)} Td`,
    `(${escapePdfText(text)}) Tj`,
    'ET'
  ].join('\n');
}

function buildPdfDocument(pages: PdfPageSpec[]): Buffer {
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  // Reserve 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds: number[] = [];

  for (const page of pages) {
    const streamData = page.commands.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(streamData, 'utf-8')} >>\nstream\n${streamData}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.widthPt.toFixed(2)} ${page.heightPt.toFixed(2)}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let byteOffset = Buffer.byteLength(chunks[0], 'utf-8');

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    chunks.push(entry);
    byteOffset += Buffer.byteLength(entry, 'utf-8');
  }

  const xrefStart = byteOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    chunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return Buffer.from(chunks.join(''), 'utf-8');
}

export interface AgentIdCardPdfInput {
  cardNumber: string;
  fullName: string;
  gender: string;
  phone: string;
  partyName: string;
  designation: string;
  localGovernment: string;
  ward: string;
  pollingUnitName: string;
  pollingUnitCode: string;
  verificationStatus: string;
  issueDate: string;
  expiryDate: string;
  verificationUrl: string;
}

/**
 * Generates an official 2-page CR80 (85.60mm x 53.98mm) Digital ID Card PDF.
 */
export function buildAgentIdCardPdf(input: AgentIdCardPdfInput): Buffer {
  const widthPt = 242.65; // 85.60 mm
  const heightPt = 153.01; // 53.98 mm

  const green: [number, number, number] = [16, 60, 46];
  const darkGreen: [number, number, number] = [9, 41, 31];
  const gold: [number, number, number] = [212, 175, 55];
  const white: [number, number, number] = [255, 255, 255];
  const stoneBg: [number, number, number] = [250, 249, 245];
  const slateText: [number, number, number] = [68, 64, 60];
  const badgeColor: [number, number, number] =
    input.verificationStatus === 'APPROVED' ? [5, 150, 105] : [190, 18, 60];

  const frontCommands: string[] = [
    drawRect(0, 0, widthPt, heightPt, stoneBg),
    drawRect(0, heightPt - 34, widthPt, 34, darkGreen),
    drawRect(0, heightPt - 36, widthPt, 2, gold),
    drawText(10, heightPt - 14, 'FEDERAL CONSTITUENCY AGENT ACCREDITATION', 6.5, true, gold),
    drawText(10, heightPt - 25, 'HON. UMAR YUSUF (DANMAJE YABO) • YABO/SHAGARI', 5.8, false, white),

    // ID Photo Placeholder Box
    drawRect(10, 42, 46, 56, [235, 238, 236], green),
    drawText(15, 68, 'VERIFIED', 5.5, true, green),
    drawText(17, 60, 'PHOTO', 5.5, true, green),

    // Core Identity Fields
    drawText(64, 96, input.fullName.toUpperCase(), 8.5, true, darkGreen),
    drawText(64, 86, `${input.designation} • ${input.partyName}`, 6.4, true, green),
    drawText(64, 74, `ID NO: ${input.cardNumber}`, 6.5, true, [15, 23, 42]),
    drawText(64, 64, `LGA: ${input.localGovernment} | Ward: ${input.ward}`, 5.8, false, slateText),
    drawText(64, 54, `PU: ${input.pollingUnitName} (${input.pollingUnitCode})`, 5.6, false, slateText),
    drawText(64, 44, `Gender: ${input.gender || 'Verified'} | Tel: ${input.phone}`, 5.6, false, slateText),

    // Bottom verification ribbon
    drawRect(0, 0, widthPt, 24, green),
    drawRect(10, 5, 68, 13, badgeColor),
    drawText(15, 9, input.verificationStatus, 5.8, true, white),
    drawText(86, 11, `Issued: ${input.issueDate}`, 5.2, false, white),
    drawText(168, 11, `Expires: ${input.expiryDate}`, 5.2, true, gold)
  ];

  const backCommands: string[] = [
    drawRect(0, 0, widthPt, heightPt, white),
    drawRect(0, heightPt - 24, widthPt, 24, darkGreen),
    drawText(10, heightPt - 15, 'OFFICIAL AGENT VERIFICATION & SECURITY NOTICE', 6.3, true, gold),

    drawText(10, heightPt - 40, '1. This CR80 card authorizes the bearer as an accredited party agent', 5.6, false, slateText),
    drawText(10, heightPt - 49, '   for Yabo/Shagari Federal Constituency election collation.', 5.6, false, slateText),
    drawText(10, heightPt - 61, '2. Validity is subject to real-time Central Command status check.', 5.6, false, slateText),
    drawText(10, heightPt - 70, '   Revoked or suspended credentials become void immediately.', 5.6, false, slateText),

    drawRect(10, 26, widthPt - 20, 42, stoneBg, green),
    drawText(16, 56, `CARD NUMBER: ${input.cardNumber}`, 6.5, true, darkGreen),
    drawText(16, 46, `ASSIGNMENT: ${input.pollingUnitName} (${input.pollingUnitCode})`, 5.6, false, slateText),
    drawText(16, 36, `QR VERIFY: ${input.verificationUrl.slice(0, 58)}`, 5.0, false, green),

    drawRect(0, 0, widthPt, 16, green),
    drawText(10, 6, 'OFFICE OF HON. UMAR YUSUF (DANMAJE YABO) • CENTRAL COMMAND', 5.2, true, white)
  ];

  return buildPdfDocument([
    { widthPt, heightPt, commands: frontCommands },
    { widthPt, heightPt, commands: backCommands }
  ]);
}

export interface AnalyticsPdfSummaryInput {
  generatedAt: string;
  electionTitle: string;
  totalAssignedPUs: number;
  totalReportsReceived: number;
  verifiedReportsCount: number;
  pendingReportsCount: number;
  rejectedReportsCount: number;
  reportedIncidentsCount: number;
  coveragePercentage: number;
  totalRegisteredVoters: number;
  totalAccreditedVoters: number;
  totalValidVotes: number;
  totalInvalidVotes: number;
  voterTurnoutPct: string;
  danmajeVotes: number;
  opponentVotes: number;
  otherVotes: number;
  reports: Array<{
    pollingUnitName: string;
    pollingUnitCode: string;
    ward: string;
    localGovernment: string;
    danmajeVotes: number;
    opponentVotes: number;
    totalValidVotes: number;
    verificationStatus: string;
  }>;
}

/**
 * Generates an A4 executive election analytics & collation PDF report.
 */
export function buildElectionAnalyticsPdf(input: AnalyticsPdfSummaryInput): Buffer {
  const widthPt = 595.28;
  const heightPt = 841.89;
  const darkGreen: [number, number, number] = [9, 41, 31];
  const green: [number, number, number] = [16, 60, 46];
  const gold: [number, number, number] = [212, 175, 55];
  const white: [number, number, number] = [255, 255, 255];
  const slate: [number, number, number] = [60, 60, 60];
  const lightBox: [number, number, number] = [245, 247, 245];

  const commands: string[] = [
    drawRect(0, heightPt - 92, widthPt, 92, darkGreen),
    drawRect(0, heightPt - 95, widthPt, 3, gold),
    drawText(36, heightPt - 34, 'OFFICIAL CONSTITUENCY ELECTION ANALYTICS REPORT', 14, true, gold),
    drawText(36, heightPt - 54, input.electionTitle, 10.5, true, white),
    drawText(36, heightPt - 72, `Generated: ${input.generatedAt} • Field Observations & Collation Summary`, 8.5, false, [210, 230, 220]),

    // Section 1: Reporting Coverage
    drawText(36, heightPt - 125, '1. REPORTING COVERAGE & VERIFICATION METRICS', 10.5, true, darkGreen),
    drawRect(36, heightPt - 220, 523, 84, lightBox, green),
    drawText(48, heightPt - 150, `Assigned Polling Units: ${input.totalAssignedPUs}`, 9, true, slate),
    drawText(220, heightPt - 150, `Reports Received: ${input.totalReportsReceived}`, 9, true, slate),
    drawText(395, heightPt - 150, `Coverage: ${input.coveragePercentage}%`, 9, true, green),
    drawText(48, heightPt - 172, `Verified Reports: ${input.verifiedReportsCount}`, 9, false, slate),
    drawText(220, heightPt - 172, `Pending Verification: ${input.pendingReportsCount}`, 9, false, slate),
    drawText(395, heightPt - 172, `Rejected/Flagged: ${input.rejectedReportsCount}`, 9, false, slate),
    drawText(48, heightPt - 194, `Incident Logs Recorded: ${input.reportedIncidentsCount}`, 9, false, slate),
    drawText(220, heightPt - 194, `Notice: Field agent tallies (non-INEC official declaration)`, 8, false, [120, 60, 40]),

    // Section 2: Turnout & Vote Share
    drawText(36, heightPt - 250, '2. VOTER TURNOUT & CANDIDATE VOTE COLLATIONS', 10.5, true, darkGreen),
    drawRect(36, heightPt - 340, 523, 80, lightBox, green),
    drawText(48, heightPt - 274, `Registered Voters: ${input.totalRegisteredVoters.toLocaleString()}`, 9, true, slate),
    drawText(235, heightPt - 274, `Accredited Voters: ${input.totalAccreditedVoters.toLocaleString()}`, 9, true, slate),
    drawText(420, heightPt - 274, `Turnout: ${input.voterTurnoutPct}%`, 9, true, green),
    drawText(48, heightPt - 296, `Total Valid Votes: ${input.totalValidVotes.toLocaleString()}`, 9, false, slate),
    drawText(235, heightPt - 296, `Invalid / Rejected Votes: ${input.totalInvalidVotes.toLocaleString()}`, 9, false, slate),
    drawText(48, heightPt - 320, `Hon. Umar Yusuf (Danmaje): ${input.danmajeVotes.toLocaleString()}`, 9.5, true, green),
    drawText(260, heightPt - 320, `Main Opponent: ${input.opponentVotes.toLocaleString()}`, 9.5, true, [180, 30, 50]),
    drawText(425, heightPt - 320, `Other Parties: ${input.otherVotes.toLocaleString()}`, 9, false, slate),

    // Section 3: Polling Unit Breakdown
    drawText(36, heightPt - 372, '3. POLLING UNIT TRANSMISSION BREAKDOWN (TOP 18 UNITS)', 10.5, true, darkGreen),
    drawRect(36, heightPt - 398, 523, 20, darkGreen),
    drawText(42, heightPt - 391, 'Polling Unit', 8, true, white),
    drawText(215, heightPt - 391, 'Ward / LGA', 8, true, white),
    drawText(340, heightPt - 391, 'Danmaje', 8, true, gold),
    drawText(405, heightPt - 391, 'Opponent', 8, true, white),
    drawText(465, heightPt - 391, 'Valid', 8, true, white),
    drawText(510, heightPt - 391, 'Status', 8, true, white),
  ];

  let y = heightPt - 416;
  const rows = input.reports.slice(0, 18);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (i % 2 === 0) {
      commands.push(drawRect(36, y - 4, 523, 18, [248, 248, 246]));
    }
    commands.push(drawText(42, y, `${r.pollingUnitName.slice(0, 28)} (${r.pollingUnitCode})`, 7.5, false, slate));
    commands.push(drawText(215, y, `${r.ward.slice(0, 16)} • ${r.localGovernment}`, 7.5, false, slate));
    commands.push(drawText(342, y, String(r.danmajeVotes), 7.8, true, green));
    commands.push(drawText(408, y, String(r.opponentVotes), 7.8, false, slate));
    commands.push(drawText(466, y, String(r.totalValidVotes), 7.8, false, slate));
    commands.push(drawText(510, y, r.verificationStatus.slice(0, 10), 7.2, true, darkGreen));
    y -= 20;
  }

  commands.push(drawRect(0, 0, widthPt, 28, darkGreen));
  commands.push(drawText(36, 10, 'CONFIDENTIAL • OFFICE OF HON. UMAR YUSUF (DANMAJE YABO) • ELECTION ANALYTICS ENGINE', 7.5, true, gold));

  return buildPdfDocument([{ widthPt, heightPt, commands }]);
}
