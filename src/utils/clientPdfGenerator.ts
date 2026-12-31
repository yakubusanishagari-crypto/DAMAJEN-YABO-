/**
 * Pure TypeScript Client-Side Binary PDF 1.4 Generator.
 * Generates genuine, multi-page archival-grade A4 PDF documents directly in the browser
 * with zero external dependencies, popup blockers, or server round-trips.
 */

export type ClientPdfFontKey =
  | 'sans'
  | 'sans-bold'
  | 'serif'
  | 'serif-bold'
  | 'serif-italic'
  | 'mono-bold';

interface ClientPdfImage {
  name: string;
  width: number;
  height: number;
  data: Uint8Array;
}

interface ClientPdfPage {
  commands: string[];
  images?: ClientPdfImage[];
}

const FONT_MAP: Record<ClientPdfFontKey, string> = {
  sans: '/F1',
  'sans-bold': '/F2',
  serif: '/F3',
  'serif-bold': '/F4',
  'serif-italic': '/F5',
  'mono-bold': '/F6',
};

const A4_W = 595.28;
const A4_H = 841.89;

// Institutional Palette (Deep Forest, Burnished Gold, Archival Ivory)
const C_DEEP_FOREST: [number, number, number] = [9, 41, 31];     // #09291F
const C_EMERALD: [number, number, number] = [16, 60, 46];        // #103C2E
const C_EMERALD_BRIGHT: [number, number, number] = [16, 128, 86];
const C_GOLD: [number, number, number] = [198, 161, 91];         // #C6A15B
const C_BRIGHT_GOLD: [number, number, number] = [212, 175, 55];  // #D4AF37
const C_GOLD_DARK: [number, number, number] = [140, 109, 43];
const C_IVORY: [number, number, number] = [250, 249, 245];       // #FAF9F5
const C_PARCHMENT: [number, number, number] = [243, 239, 229];
const C_MINT_BG: [number, number, number] = [235, 244, 239];
const C_WHITE: [number, number, number] = [255, 255, 255];
const C_INK: [number, number, number] = [28, 25, 23];
const C_MUTED: [number, number, number] = [96, 104, 100];
const C_HAIRLINE: [number, number, number] = [214, 211, 204];
const C_CRIMSON: [number, number, number] = [176, 32, 52];

function latin1Encode(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out[i] = code <= 255 ? code : 0x20;
  }
  return out;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}

function sanitizeAscii(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '|')
    .replace(/\u20A6/g, 'NGN ')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function escapePdfString(raw: unknown, maxLen = 220): string {
  return sanitizeAscii(raw)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .slice(0, maxLen);
}

function truncateText(raw: unknown, maxLen: number): string {
  const clean = sanitizeAscii(raw).replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3))}...`;
}

function estimateTextWidthPt(text: string, size: number, font: ClientPdfFontKey = 'sans'): number {
  const clean = sanitizeAscii(text);
  if (font === 'mono-bold') return clean.length * size * 0.6;
  let units = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if ('ilIjtf.,:;!|\'" '.includes(ch)) units += 0.30;
    else if ('MWQO@#%&'.includes(ch)) units += 0.82;
    else if (ch >= 'A' && ch <= 'Z') units += 0.64;
    else units += 0.51;
  }
  const factor =
    font === 'sans-bold' || font === 'serif-bold'
      ? 1.06
      : font === 'serif' || font === 'serif-italic'
        ? 0.96
        : 1.0;
  return units * size * factor;
}

function wrapTextToLines(
  raw: unknown,
  maxWidthPt: number,
  fontSize: number,
  font: ClientPdfFontKey,
  maxLines = 24
): string[] {
  const paragraphs = sanitizeAscii(raw).split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (lines.length > 0 && lines.length < maxLines) lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (estimateTextWidthPt(candidate, fontSize, font) <= maxWidthPt) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          if (lines.length >= maxLines) break;
        }
        // Handle extra-long unbroken tokens (e.g. reference IDs)
        if (estimateTextWidthPt(word, fontSize, font) > maxWidthPt) {
          let slice = word;
          while (slice.length > 4 && estimateTextWidthPt(slice, fontSize, font) > maxWidthPt) {
            slice = slice.slice(0, -1);
          }
          current = slice;
        } else {
          current = word;
        }
      }
    }
    if (lines.length >= maxLines) break;
    if (current) {
      lines.push(current);
      if (lines.length >= maxLines) break;
    }
  }

  return lines.slice(0, maxLines);
}

function rgbFill(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`;
}

function rgbStroke(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`;
}

function drawLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: [number, number, number],
  lineWidth = 0.75
): string {
  return [
    `${lineWidth.toFixed(2)} w`,
    rgbStroke(stroke[0], stroke[1], stroke[2]),
    `${x1.toFixed(2)} ${y1.toFixed(2)} m`,
    `${x2.toFixed(2)} ${y2.toFixed(2)} l`,
    'S',
  ].join('\n');
}

function drawRect(
  x: number,
  y: number,
  w: number,
  h: number,
  fill?: [number, number, number],
  stroke?: [number, number, number],
  lineWidth = 1
): string {
  const ops: string[] = [];
  if (stroke) ops.push(`${lineWidth.toFixed(2)} w`);
  if (fill) ops.push(rgbFill(fill[0], fill[1], fill[2]));
  if (stroke) ops.push(rgbStroke(stroke[0], stroke[1], stroke[2]));
  ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
  if (fill && stroke) ops.push('B');
  else if (fill) ops.push('f');
  else ops.push('S');
  return ops.join('\n');
}

function buildRoundedRectSubpath(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.min(r, w / 2, h / 2);
  const k = 0.5522847498 * radius;
  const x0 = x;
  const y0 = y;
  const x1 = x + w;
  const y1 = y + h;

  return [
    `${(x0 + radius).toFixed(2)} ${y0.toFixed(2)} m`,
    `${(x1 - radius).toFixed(2)} ${y0.toFixed(2)} l`,
    `${(x1 - radius + k).toFixed(2)} ${y0.toFixed(2)} ${x1.toFixed(2)} ${(y0 + radius - k).toFixed(2)} ${x1.toFixed(2)} ${(y0 + radius).toFixed(2)} c`,
    `${x1.toFixed(2)} ${(y1 - radius).toFixed(2)} l`,
    `${x1.toFixed(2)} ${(y1 - radius + k).toFixed(2)} ${(x1 - radius + k).toFixed(2)} ${y1.toFixed(2)} ${(x1 - radius).toFixed(2)} ${y1.toFixed(2)} c`,
    `${(x0 + radius).toFixed(2)} ${y1.toFixed(2)} l`,
    `${(x0 + radius - k).toFixed(2)} ${y1.toFixed(2)} ${x0.toFixed(2)} ${(y1 - radius + k).toFixed(2)} ${x0.toFixed(2)} ${(y1 - radius).toFixed(2)} c`,
    `${x0.toFixed(2)} ${(y0 + radius).toFixed(2)} l`,
    `${x0.toFixed(2)} ${(y0 + radius - k).toFixed(2)} ${(x0 + radius - k).toFixed(2)} ${y0.toFixed(2)} ${(x0 + radius).toFixed(2)} ${y0.toFixed(2)} c`,
    'h',
  ].join('\n');
}

function drawRoundedRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill?: [number, number, number],
  stroke?: [number, number, number],
  lineWidth = 1
): string {
  const ops: string[] = [];
  if (stroke) ops.push(`${lineWidth.toFixed(2)} w`);
  if (fill) ops.push(rgbFill(fill[0], fill[1], fill[2]));
  if (stroke) ops.push(rgbStroke(stroke[0], stroke[1], stroke[2]));
  ops.push(buildRoundedRectSubpath(x, y, w, h, r));
  if (fill && stroke) ops.push('B');
  else if (fill) ops.push('f');
  else ops.push('S');
  return ops.join('\n');
}

function drawCornerBrackets(
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  color: [number, number, number],
  lineWidth = 1.2
): string {
  return [
    drawLine(x, y, x + arm, y, color, lineWidth),
    drawLine(x, y, x, y + arm, color, lineWidth),
    drawLine(x + w - arm, y, x + w, y, color, lineWidth),
    drawLine(x + w, y, x + w, y + arm, color, lineWidth),
    drawLine(x, y + h, x + arm, y + h, color, lineWidth),
    drawLine(x, y + h - arm, x, y + h, color, lineWidth),
    drawLine(x + w - arm, y + h, x + w, y + h, color, lineWidth),
    drawLine(x + w, y + h - arm, x + w, y + h, color, lineWidth),
  ].join('\n');
}

function drawText(
  x: number,
  y: number,
  text: string,
  size: number,
  font: ClientPdfFontKey = 'sans',
  color: [number, number, number] = C_INK
): string {
  return [
    'BT',
    `${FONT_MAP[font] || '/F1'} ${size.toFixed(1)} Tf`,
    rgbFill(color[0], color[1], color[2]),
    `${x.toFixed(2)} ${y.toFixed(2)} Td`,
    `(${escapePdfString(text)}) Tj`,
    'ET',
  ].join('\n');
}

function drawCenteredText(
  centerX: number,
  y: number,
  text: string,
  size: number,
  font: ClientPdfFontKey,
  color: [number, number, number]
): string {
  const width = estimateTextWidthPt(text, size, font);
  return drawText(centerX - width / 2, y, text, size, font, color);
}

function drawRightText(
  rightX: number,
  y: number,
  text: string,
  size: number,
  font: ClientPdfFontKey,
  color: [number, number, number]
): string {
  const width = estimateTextWidthPt(text, size, font);
  return drawText(rightX - width, y, text, size, font, color);
}

function drawImage(imageName: string, x: number, y: number, w: number, h: number): string {
  return [
    'q',
    `${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm`,
    `/${imageName} Do`,
    'Q',
  ].join('\n');
}

function drawDeterministicQrVector(value: string, x: number, y: number, size: number): string {
  const grid = 21;
  const cellSize = size / grid;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const isFinder = (r: number, c: number): boolean | null => {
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

  const ops: string[] = [
    rgbFill(255, 255, 255),
    `${x.toFixed(2)} ${y.toFixed(2)} ${size.toFixed(2)} ${size.toFixed(2)} re f`,
    rgbFill(9, 41, 31),
  ];

  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const finder = isFinder(r, c);
      let dark = false;
      if (finder !== null) dark = finder;
      else if ((r === 6 || c === 6) && (r + c) % 2 === 0) dark = true;
      else dark = (((hash ^ (r * 31 + c * 17)) >>> 0) % 11) < 5;

      if (dark) {
        const cx = x + c * cellSize;
        const cy = y + size - (r + 1) * cellSize;
        ops.push(`${cx.toFixed(2)} ${cy.toFixed(2)} ${cellSize.toFixed(2)} ${cellSize.toFixed(2)} re`);
      }
    }
  }
  ops.push('f');
  return ops.join('\n');
}

function serializeA4Pdf(pages: ClientPdfPage[]): Uint8Array {
  const objects: Uint8Array[] = [];
  const addObj = (body: Uint8Array | string): number => {
    objects.push(typeof body === 'string' ? latin1Encode(body) : body);
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fSans = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fSansBold = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const fSerif = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>');
  const fSerifBold = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>');
  const fSerifItalic = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>');
  const fMonoBold = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>');

  const pageIds: number[] = [];

  for (const page of pages) {
    const xObjectEntries: string[] = [];
    for (const img of page.images || []) {
      const header = latin1Encode(
        `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.data.length} >>\nstream\n`
      );
      const footer = latin1Encode('\nendstream');
      const imgObjId = addObj(concatUint8Arrays([header, img.data, footer]));
      xObjectEntries.push(`/${img.name} ${imgObjId} 0 R`);
    }

    const streamBytes = latin1Encode(page.commands.join('\n'));
    const contentId = addObj(
      concatUint8Arrays([
        latin1Encode(`<< /Length ${streamBytes.length} >>\nstream\n`),
        streamBytes,
        latin1Encode('\nendstream'),
      ])
    );

    const xObjectDict = xObjectEntries.length > 0 ? ` /XObject << ${xObjectEntries.join(' ')} >>` : '';
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4_W.toFixed(2)} ${A4_H.toFixed(2)}] /Resources << /Font << /F1 ${fSans} 0 R /F2 ${fSansBold} 0 R /F3 ${fSerif} 0 R /F4 ${fSerifBold} 0 R /F5 ${fSerifItalic} 0 R /F6 ${fMonoBold} 0 R >>${xObjectDict} >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = latin1Encode(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  objects[pagesId - 1] = latin1Encode(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  );

  const headerBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const chunks: Uint8Array[] = [headerBytes];
  const offsets: number[] = [0];
  let byteOffset = headerBytes.length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    const prefix = latin1Encode(`${i + 1} 0 obj\n`);
    const suffix = latin1Encode('\nendobj\n');
    chunks.push(prefix, objects[i], suffix);
    byteOffset += prefix.length + objects[i].length + suffix.length;
  }

  const xrefStart = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  chunks.push(latin1Encode(xrefLines.join('')));

  return concatUint8Arrays(chunks);
}

export async function loadCanvasJpegImage(
  src: string,
  name: string,
  targetW = 240,
  targetH = 240,
  bgColor = '#FFFFFF'
): Promise<ClientPdfImage | null> {
  if (!src || typeof document === 'undefined' || typeof Image === 'undefined') return null;

  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = src;
    });
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, targetW, targetH);

    // Preserve aspect ratio with contain for emblems or cover for photos
    const scale = targetW === targetH
      ? Math.min(targetW / img.naturalWidth, targetH / img.naturalHeight)
      : Math.max(targetW / img.naturalWidth, targetH / img.naturalHeight);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    ctx.drawImage(img, (targetW - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return null;
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

    return {
      name,
      width: targetW,
      height: targetH,
      data: bytes,
    };
  } catch {
    return null;
  }
}

export function triggerPdfDownload(pdfBytes: Uint8Array, filename: string): void {
  const safeBytes = new Uint8Array(pdfBytes);
  const blob = new Blob([safeBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// Shared ceremonial A4 archival border + running footer
function drawArchivalFrame(cmds: string[], margin = 20): void {
  cmds.push(drawRect(margin, margin, A4_W - margin * 2, A4_H - margin * 2, undefined, C_EMERALD, 1.4));
  cmds.push(drawRect(margin + 3.5, margin + 3.5, A4_W - (margin + 3.5) * 2, A4_H - (margin + 3.5) * 2, undefined, C_GOLD, 0.7));
  cmds.push(drawCornerBrackets(margin + 6, margin + 6, A4_W - (margin + 6) * 2, A4_H - (margin + 6) * 2, 12, C_EMERALD, 1.1));
}

function drawStandardFooter(
  cmds: string[],
  pageIndex: number,
  totalPages: number,
  leftNote: string
): void {
  cmds.push(drawRect(24, 24, A4_W - 48, 24, C_DEEP_FOREST));
  cmds.push(drawLine(24, 48.5, A4_W - 24, 48.5, C_BRIGHT_GOLD, 1.0));
  cmds.push(drawText(34, 33, truncateText(leftNote, 68), 6.8, 'sans-bold', C_BRIGHT_GOLD));
  cmds.push(drawRightText(A4_W - 34, 33, `Page ${pageIndex + 1} of ${totalPages}`, 7.2, 'mono-bold', C_WHITE));
}

function drawOfficialMasthead(
  cmds: string[],
  badgeTitle: string,
  crestImg: ClientPdfImage | null,
  topY = A4_H - 34
): number {
  const centerX = A4_W / 2;
  if (crestImg) {
    cmds.push(drawRoundedRect(centerX - 24, topY - 48, 48, 48, 24, C_WHITE, C_BRIGHT_GOLD, 1.4));
    cmds.push(drawImage(crestImg.name, centerX - 20, topY - 44, 40, 40));
  } else {
    cmds.push(drawRoundedRect(centerX - 24, topY - 48, 48, 48, 24, C_DEEP_FOREST, C_BRIGHT_GOLD, 1.4));
    cmds.push(drawCenteredText(centerX, topY - 30, 'DY', 15, 'serif-bold', C_BRIGHT_GOLD));
  }

  cmds.push(drawCenteredText(centerX, topY - 62, 'FEDERAL REPUBLIC OF NIGERIA', 8.5, 'sans-bold', C_EMERALD));
  cmds.push(drawCenteredText(centerX, topY - 78, 'NATIONAL ASSEMBLY  |  HOUSE OF REPRESENTATIVES', 13.5, 'serif-bold', C_DEEP_FOREST));
  cmds.push(drawCenteredText(centerX, topY - 93, 'OFFICE OF HON. (DR.) UMAR YUSUF YABO (DAN MAJEN YABO)', 8.8, 'sans-bold', C_GOLD_DARK));
  cmds.push(drawCenteredText(centerX, topY - 106, 'Member Representing Yabo / Shagari Federal Constituency, Sokoto State', 8.0, 'serif-italic', C_MUTED));

  // Ceremonial badge plaque
  const plaqueW = Math.min(468, Math.max(300, estimateTextWidthPt(badgeTitle, 9.2, 'sans-bold') + 44));
  const plaqueY = topY - 134;
  cmds.push(drawRoundedRect(centerX - plaqueW / 2, plaqueY, plaqueW, 22, 4, C_DEEP_FOREST, C_BRIGHT_GOLD, 1.1));
  cmds.push(drawCenteredText(centerX, plaqueY + 7.5, badgeTitle, 9.0, 'sans-bold', C_BRIGHT_GOLD));

  const dividerY = plaqueY - 10;
  cmds.push(drawLine(36, dividerY, A4_W - 36, dividerY, C_EMERALD, 1.1));
  cmds.push(drawLine(36, dividerY - 2.2, A4_W - 36, dividerY - 2.2, C_GOLD, 0.55));
  return dividerY - 10;
}

// ==================== 1. APPLICATION SLIP / PETITION DOCKET PDF ====================

export interface ApplicationSlipPdfInput {
  id: string;
  referenceNumber: string;
  programTitle: string;
  programCategory?: string;
  applicantName: string;
  nin?: string;
  phone: string;
  email?: string;
  lga?: string;
  wardOrTown: string;
  date: string;
  submissionTime?: string;
  status: string;
  highestEducation?: string;
  employmentStatus?: string;
  qualifications?: string;
  statement?: string;
  isPetition: boolean;
  passportPhotoSrc?: string;
  crestSrc?: string;
}

export async function generateApplicationSlipPdf(input: ApplicationSlipPdfInput): Promise<Uint8Array> {
  const [crestImg, photoImg] = await Promise.all([
    loadCanvasJpegImage(input.crestSrc || '/official_logo.png', 'ImCrest', 200, 200, '#FFFFFF'),
    !input.isPetition && input.passportPhotoSrc
      ? loadCanvasJpegImage(input.passportPhotoSrc, 'ImPhoto', 240, 290, '#FAF9F5')
      : Promise.resolve(null),
  ]);

  const marginX = 36;
  const contentW = A4_W - marginX * 2;
  const cmds: string[] = [];
  const imgs: ClientPdfImage[] = [];
  if (crestImg) imgs.push(crestImg);
  if (photoImg) imgs.push(photoImg);

  drawArchivalFrame(cmds);

  const badgeTitle = input.isPetition
    ? 'OFFICIAL CONSTITUENCY PETITION & SERVICE DOCKET'
    : 'CONSTITUENCY EMPOWERMENT ACKNOWLEDGMENT SLIP';
  let y = drawOfficialMasthead(cmds, badgeTitle, crestImg);

  // Reference Accession Plaque
  const refBoxH = 54;
  y -= refBoxH;
  cmds.push(drawRect(marginX, y, contentW, refBoxH, C_IVORY, C_GOLD, 0.9));
  cmds.push(drawLine(marginX, y + refBoxH - 3, marginX + contentW, y + refBoxH - 3, C_EMERALD, 2.2));

  cmds.push(drawText(marginX + 12, y + 36, input.isPetition ? 'PETITION REFERENCE CODE' : 'APPLICATION REFERENCE CODE', 6.8, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 12, y + 17, truncateText(input.referenceNumber, 28), 12.0, 'mono-bold', C_DEEP_FOREST));

  cmds.push(drawText(marginX + 220, y + 36, 'DATE & TIME LOGGED', 6.8, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 220, y + 18, truncateText(`${input.date} ${input.submissionTime || 'WAT'}`, 26), 9.0, 'sans-bold', C_INK));

  const statusText = String(input.status || 'SUBMITTED').toUpperCase();
  const statusColor: [number, number, number] =
    statusText === 'APPROVED' ? C_EMERALD_BRIGHT : statusText === 'REJECTED' ? C_CRIMSON : C_GOLD_DARK;
  cmds.push(drawText(marginX + 392, y + 36, 'CURRENT STATUS', 6.8, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 392, y + 18, truncateText(statusText, 22), 9.0, 'sans-bold', statusColor));

  // Section 01: Programme / Petition Subject
  y -= 18;
  cmds.push(drawText(marginX, y, input.isPetition ? '01. PETITION SUBJECT & CLASSIFICATION' : '01. PROGRAMME & SCHEME INFORMATION', 8.5, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawLine(marginX, y - 4, marginX + contentW, y - 4, C_GOLD, 0.7));

  y -= 48;
  cmds.push(drawRect(marginX, y, contentW, 40, C_IVORY, C_HAIRLINE, 0.7));
  cmds.push(drawText(marginX + 12, y + 25, input.isPetition ? 'PETITION TITLE' : 'PROGRAMME TITLE', 6.5, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 12, y + 11, truncateText(input.programTitle, 52), 9.5, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawText(marginX + 350, y + 25, 'CATEGORY', 6.5, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 350, y + 11, truncateText(input.programCategory || (input.isPetition ? 'Constituency Petition' : 'Empowerment Scheme'), 26), 9.0, 'sans-bold', C_INK));

  // Section 02: Applicant Profile + Biometric Photo
  y -= 18;
  cmds.push(drawText(marginX, y, input.isPetition ? '02. CITIZEN PETITIONER IDENTIFICATION & CONTACTS' : '02. APPLICANT PERSONAL PROFILE & BIOMETRIC PHOTOGRAPH', 8.5, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawLine(marginX, y - 4, marginX + contentW, y - 4, C_GOLD, 0.7));

  const profileH = 114;
  y -= profileH + 8;
  cmds.push(drawRect(marginX, y, contentW, profileH, C_IVORY, C_HAIRLINE, 0.7));

  const hasPhotoSlot = !input.isPetition;
  const gridLeft = hasPhotoSlot ? marginX + 104 : marginX + 14;
  if (hasPhotoSlot) {
    const px = marginX + 12;
    const py = y + 10;
    const pw = 76;
    const ph = 94;
    cmds.push(drawRoundedRect(px, py, pw, ph, 4, C_WHITE, C_GOLD, 1.4));
    if (photoImg) {
      cmds.push(drawImage(photoImg.name, px + 2, py + 14, pw - 4, ph - 16));
    } else {
      cmds.push(drawRect(px + 3, py + 15, pw - 6, ph - 18, C_PARCHMENT));
      cmds.push(drawCenteredText(px + pw / 2, py + 56, 'OFFICIAL', 7.0, 'sans-bold', C_MUTED));
      cmds.push(drawCenteredText(px + pw / 2, py + 44, 'PHOTO', 7.0, 'sans-bold', C_MUTED));
    }
    cmds.push(drawRect(px + 1, py + 1, pw - 2, 12, C_DEEP_FOREST));
    cmds.push(drawCenteredText(px + pw / 2, py + 4.5, 'BIOMETRIC ID', 5.8, 'sans-bold', C_BRIGHT_GOLD));
  }

  const col2X = gridLeft + (hasPhotoSlot ? 208 : 250);
  const fields: Array<[string, string, number, number, ClientPdfFontKey]> = [
    [input.isPetition ? 'PETITIONER FULL NAME' : 'APPLICANT FULL NAME', truncateText(input.applicantName, 32), gridLeft, y + 86, 'sans-bold'],
    [input.isPetition ? 'IDENTIFIER / NIN' : 'NATIONAL IDENTITY NO (NIN)', truncateText(input.nin || 'On file with Committee', 24), col2X, y + 86, 'mono-bold'],
    ['PRIMARY TELEPHONE', truncateText(input.phone, 24), gridLeft, y + 52, 'mono-bold'],
    ['EMAIL ADDRESS', truncateText(input.email || 'None Provided', 30), col2X, y + 52, 'sans'],
    ['LOCAL GOVERNMENT AREA', truncateText(input.lga || 'Yabo / Shagari', 26), gridLeft, y + 18, 'sans-bold'],
    ['CONSTITUENCY WARD / COMMUNITY', truncateText(input.wardOrTown, 28), col2X, y + 18, 'sans-bold'],
  ];

  for (const [label, value, fx, fy, fnt] of fields) {
    cmds.push(drawText(fx, fy + 11, label, 6.2, 'sans-bold', C_MUTED));
    cmds.push(drawText(fx, fy, value, 8.6, fnt, C_INK));
  }

  // Section 03: Educational & Socio-economic
  y -= 18;
  cmds.push(drawText(marginX, y, input.isPetition ? '03. PETITION CLASSIFICATION & SUPPORTING SUMMARY' : '03. EDUCATIONAL & SOCIO-ECONOMIC BACKGROUND', 8.5, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawLine(marginX, y - 4, marginX + contentW, y - 4, C_GOLD, 0.7));

  y -= 48;
  cmds.push(drawRect(marginX, y, contentW, 40, C_IVORY, C_HAIRLINE, 0.7));
  cmds.push(drawText(marginX + 12, y + 25, 'HIGHEST QUALIFICATION', 6.4, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 12, y + 11, truncateText(input.highestEducation || 'Verified on Screening', 24), 8.5, 'sans-bold', C_INK));
  cmds.push(drawText(marginX + 190, y + 25, 'EMPLOYMENT STATUS', 6.4, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 190, y + 11, truncateText(input.employmentStatus || 'Artisan / Constituent', 24), 8.5, 'sans-bold', C_INK));
  cmds.push(drawText(marginX + 365, y + 25, 'TRADE / SPECIALTY', 6.4, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 365, y + 11, truncateText(input.qualifications || 'General Track', 24), 8.5, 'sans-bold', C_INK));

  // Section 04: Statement of Intent / Plea (wrapped safely)
  y -= 18;
  cmds.push(drawText(marginX, y, input.isPetition ? '04. GRIEVANCE STATEMENT & CITIZEN PLEA' : '04. STATEMENT OF INTENT & COMMUNITY IMPACT', 8.5, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawLine(marginX, y - 4, marginX + contentW, y - 4, C_GOLD, 0.7));

  const stmtLines = wrapTextToLines(`"${input.statement || 'Submitted via Constituency Portal.'}"`, contentW - 24, 8.6, 'serif-italic', 6);
  const stmtBoxH = Math.max(46, stmtLines.length * 12 + 16);
  y -= stmtBoxH + 8;
  cmds.push(drawRect(marginX, y, contentW, stmtBoxH, C_PARCHMENT, C_HAIRLINE, 0.7));
  stmtLines.forEach((line, idx) => {
    cmds.push(drawText(marginX + 12, y + stmtBoxH - 16 - idx * 12, line, 8.6, 'serif-italic', C_INK));
  });

  // Verification Instructions Plaque
  y -= 78;
  cmds.push(drawRect(marginX, y, contentW, 68, C_MINT_BG, C_GOLD, 0.8));
  cmds.push(drawText(marginX + 12, y + 52, 'VERIFICATION INSTRUCTIONS & COLLECTION NOTICE', 7.6, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawText(marginX + 12, y + 38, '1. Keep this official slip safe for screening identification at the Constituency Liaison Office.', 7.6, 'sans', C_INK));
  cmds.push(drawText(marginX + 12, y + 25, '2. Bring this slip alongside your original NIN slip and Local Government Indigene Certificate.', 7.6, 'sans', C_INK));
  cmds.push(drawText(marginX + 12, y + 12, `3. Track live review milestones at danmayeyabo.gov.ng using reference: ${truncateText(input.referenceNumber, 28)}`, 7.6, 'sans-bold', C_DEEP_FOREST));

  // Bottom Seal + QR Verification + Signature Block
  const sealY = Math.max(66, y - 78);
  cmds.push(drawRoundedRect(marginX, sealY, 54, 54, 4, C_WHITE, C_GOLD, 1.0));
  cmds.push(drawDeterministicQrVector(`REF:${input.referenceNumber}|ID:${input.id}`, marginX + 4, sealY + 4, 46));

  cmds.push(drawRect(marginX + 64, sealY + 4, 210, 46, C_IVORY, C_EMERALD, 1.1));
  cmds.push(drawText(marginX + 74, sealY + 35, 'OFFICIAL REGISTRATION SEAL', 7.4, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawText(marginX + 74, sealY + 23, input.isPetition ? 'CONSTITUENCY PETITION DESK' : 'EMPOWERMENT SCREENING DESK', 6.8, 'sans-bold', C_GOLD_DARK));
  cmds.push(drawText(marginX + 74, sealY + 11, `CHECKSUM: ${truncateText(input.id.toUpperCase(), 12)}-${truncateText(input.referenceNumber.replace(/[^A-Z0-9]/g, ''), 12)}`, 6.2, 'mono-bold', C_MUTED));

  cmds.push(drawLine(A4_W - marginX - 185, sealY + 24, A4_W - marginX, sealY + 24, C_DEEP_FOREST, 1.0));
  cmds.push(drawRightText(A4_W - marginX, sealY + 12, 'Screening Committee Secretary', 8.0, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawRightText(A4_W - marginX, sealY + 2, 'Yabo / Shagari Constituency Board', 6.8, 'serif-italic', C_MUTED));

  drawStandardFooter(cmds, 0, 1, 'OFFICIAL CONSTITUENCY RECORD  |  YABO / SHAGARI FEDERAL CONSTITUENCY');

  return serializeA4Pdf([{ commands: cmds, images: imgs }]);
}

// ==================== 2. OFFICIAL CONGRATULATORY OFFER LETTER PDF ====================

export interface OfferLetterPdfInput {
  id: string;
  referenceNumber: string;
  programTitle: string;
  programCategory?: string;
  applicantName: string;
  lga?: string;
  wardOrTown: string;
  date: string;
  grantPackageDescription: string;
  passportPhotoSrc?: string;
  crestSrc?: string;
}

export async function generateOfferLetterPdf(input: OfferLetterPdfInput): Promise<Uint8Array> {
  const [crestImg, photoImg] = await Promise.all([
    loadCanvasJpegImage(input.crestSrc || '/official_logo.png', 'ImCrest', 200, 200, '#FFFFFF'),
    input.passportPhotoSrc
      ? loadCanvasJpegImage(input.passportPhotoSrc, 'ImPhoto', 240, 290, '#FAF9F5')
      : Promise.resolve(null),
  ]);

  const marginX = 36;
  const contentW = A4_W - marginX * 2;
  const cmds: string[] = [];
  const imgs: ClientPdfImage[] = [];
  if (crestImg) imgs.push(crestImg);
  if (photoImg) imgs.push(photoImg);

  // Ceremonial Outer Emerald + Double Gold Certificate Framing
  cmds.push(drawRect(16, 16, A4_W - 32, A4_H - 32, undefined, C_DEEP_FOREST, 2.0));
  cmds.push(drawRect(21, 21, A4_W - 42, A4_H - 42, undefined, C_BRIGHT_GOLD, 1.1));
  cmds.push(drawCornerBrackets(25, 25, A4_W - 50, A4_H - 50, 16, C_DEEP_FOREST, 1.4));

  let y = drawOfficialMasthead(cmds, 'OFFICIAL EMPOWERMENT SELECTION OFFER & AWARD NOTIFICATION', crestImg, A4_H - 36);

  // Top Metadata + Passport Frame
  const metaH = 104;
  y -= metaH;
  cmds.push(drawRect(marginX, y, contentW, metaH, C_IVORY, C_GOLD, 0.9));

  cmds.push(drawText(marginX + 14, y + 86, 'OFFICIAL BENEFICIARY REFERENCE NUMBER', 6.5, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 14, y + 68, truncateText(input.referenceNumber, 30), 12.5, 'mono-bold', C_DEEP_FOREST));

  cmds.push(drawText(marginX + 14, y + 48, 'DATE OF APPROVAL', 6.5, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 14, y + 36, truncateText(input.date, 22), 8.8, 'sans-bold', C_INK));

  cmds.push(drawText(marginX + 160, y + 48, 'APPROVED SCHEME', 6.5, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 160, y + 36, truncateText(input.programTitle, 38), 8.8, 'sans-bold', C_INK));

  cmds.push(drawText(marginX + 14, y + 18, 'CONSTITUENCY WARD / LGA', 6.5, 'sans-bold', C_MUTED));
  cmds.push(drawText(marginX + 14, y + 7, truncateText(`${input.lga || 'Yabo / Shagari'}  |  ${input.wardOrTown}`, 48), 8.5, 'sans-bold', C_INK));

  // Biometric Passport Frame (Right)
  const px = marginX + contentW - 88;
  const py = y + 6;
  const pw = 76;
  const ph = 92;
  cmds.push(drawRoundedRect(px, py, pw, ph, 4, C_WHITE, C_BRIGHT_GOLD, 1.4));
  if (photoImg) {
    cmds.push(drawImage(photoImg.name, px + 2, py + 13, pw - 4, ph - 15));
  } else {
    cmds.push(drawRect(px + 3, py + 14, pw - 6, ph - 17, C_PARCHMENT));
    cmds.push(drawCenteredText(px + pw / 2, py + 52, 'VERIFIED', 7.0, 'sans-bold', C_MUTED));
    cmds.push(drawCenteredText(px + pw / 2, py + 41, 'PHOTO', 7.0, 'sans-bold', C_MUTED));
  }
  cmds.push(drawRect(px + 1, py + 1, pw - 2, 11, C_DEEP_FOREST));
  cmds.push(drawCenteredText(px + pw / 2, py + 4, 'OFFICIAL PHOTO', 5.5, 'sans-bold', C_BRIGHT_GOLD));

  // Congratulations Ceremonial Banner
  y -= 54;
  cmds.push(drawRoundedRect(marginX, y, contentW, 42, 4, C_DEEP_FOREST, C_BRIGHT_GOLD, 1.2));
  cmds.push(drawCenteredText(A4_W / 2, y + 25, `CONGRATULATIONS, ${truncateText(input.applicantName.toUpperCase(), 38)}!`, 10.5, 'serif-bold', C_BRIGHT_GOLD));
  cmds.push(drawCenteredText(A4_W / 2, y + 10, `You have been officially selected & approved for ${truncateText(input.programTitle, 48)}`, 8.0, 'sans', [224, 242, 232]));

  // Formal Salutation & Body Prose (Authoritative Times Roman)
  y -= 24;
  cmds.push(drawText(marginX, y, `Dear ${truncateText(input.applicantName.toUpperCase(), 48)},`, 10.5, 'serif-bold', C_DEEP_FOREST));

  const bodyText =
    `On behalf of Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo), Member representing Yabo/Shagari Federal Constituency in the House of Representatives, 10th National Assembly, we are pleased to formally inform you that following the rigorous merit-based screening conducted by the Constituency Empowerment Committee, your application for "${input.programTitle}" has been OFFICIALLY APPROVED.`;
  const bodyLines = wrapTextToLines(bodyText, contentW, 10.0, 'serif', 6);
  y -= 18;
  bodyLines.forEach((line, idx) => {
    cmds.push(drawText(marginX, y - idx * 14, line, 10.0, 'serif', C_INK));
  });
  y -= bodyLines.length * 14 + 8;

  // Certified Grant Package Plaque
  const pkgLines = wrapTextToLines(input.grantPackageDescription, contentW - 28, 10.2, 'sans-bold', 3);
  const pkgH = Math.max(54, pkgLines.length * 14 + 28);
  y -= pkgH;
  cmds.push(drawRect(marginX, y, contentW, pkgH, C_PARCHMENT, C_BRIGHT_GOLD, 1.3));
  cmds.push(drawRect(marginX, y + pkgH - 3, contentW, 3, C_EMERALD));
  cmds.push(drawText(marginX + 14, y + pkgH - 18, 'CERTIFIED EMPOWERMENT ALLOCATION & GRANT SPECIFICATION:', 7.4, 'sans-bold', C_GOLD_DARK));
  pkgLines.forEach((line, idx) => {
    cmds.push(drawText(marginX + 14, y + pkgH - 35 - idx * 14, line, 10.0, 'sans-bold', C_DEEP_FOREST));
  });

  // Induction Protocol Box
  y -= 92;
  cmds.push(drawRect(marginX, y, contentW, 80, C_IVORY, C_HAIRLINE, 0.8));
  cmds.push(drawText(marginX + 14, y + 63, 'MANDATORY PROTOCOL FOR COLLECTION & INDUCTION:', 7.8, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawText(marginX + 14, y + 48, '1. Present this printed Official Offer Letter at the Yabo/Shagari Constituency Liaison Office.', 8.0, 'sans', C_INK));
  cmds.push(drawText(marginX + 14, y + 34, '2. Present your original National Identity Card (NIN slip) and LGA Indigene Certificate.', 8.0, 'sans', C_INK));
  cmds.push(drawText(marginX + 14, y + 20, '3. Equipment and grant disbursement are executed strictly to the verified beneficiary', 8.0, 'sans', C_INK));
  cmds.push(drawText(marginX + 24, y + 9, 'matching the biometric photograph affixed to this certificate.', 8.0, 'sans', C_INK));

  // Ceremonial Quote
  y -= 34;
  cmds.push(drawCenteredText(A4_W / 2, y + 12, '"This empowerment award is conferred in trust to foster self-reliance, local enterprise,', 9.2, 'serif-italic', C_MUTED));
  cmds.push(drawCenteredText(A4_W / 2, y, 'and lasting economic advancement across Yabo and Shagari." - Hon. Umar Yusuf Yabo', 9.2, 'serif-italic', C_MUTED));

  // Official Approval Seal + QR + Hon. Member Signature Block
  const footerTopY = Math.max(68, y - 78);
  cmds.push(drawRoundedRect(marginX, footerTopY, 52, 52, 4, C_WHITE, C_BRIGHT_GOLD, 1.0));
  cmds.push(drawDeterministicQrVector(`OFFER:${input.referenceNumber}|ID:${input.id}`, marginX + 4, footerTopY + 4, 44));

  cmds.push(drawRect(marginX + 62, footerTopY + 4, 200, 46, C_MINT_BG, C_DEEP_FOREST, 1.2));
  cmds.push(drawText(marginX + 72, footerTopY + 35, 'OFFICIALLY APPROVED & CERTIFIED', 7.2, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawText(marginX + 72, footerTopY + 23, 'CONSTITUENCY EMPOWERMENT BOARD', 7.2, 'sans-bold', C_EMERALD_BRIGHT));
  cmds.push(drawText(marginX + 72, footerTopY + 11, '10TH NATIONAL ASSEMBLY  |  ABUJA', 6.4, 'mono-bold', C_MUTED));

  cmds.push(drawLine(A4_W - marginX - 195, footerTopY + 30, A4_W - marginX, footerTopY + 30, C_DEEP_FOREST, 1.1));
  cmds.push(drawRightText(A4_W - marginX, footerTopY + 18, 'HON. (DR.) UMAR YUSUF YABO', 8.6, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawRightText(A4_W - marginX, footerTopY + 8, 'Member, House of Representatives', 7.2, 'serif-italic', C_MUTED));
  cmds.push(drawRightText(A4_W - marginX, footerTopY - 2, 'Yabo / Shagari Federal Constituency', 7.0, 'sans-bold', C_GOLD_DARK));

  drawStandardFooter(cmds, 0, 1, 'CERTIFIED CONSTITUENCY AWARD  |  NON-TRANSFERABLE INSTRUMENT');

  return serializeA4Pdf([{ commands: cmds, images: imgs }]);
}

// ==================== 3. OFFICIAL PARLIAMENTARY GAZETTE & HANSARD PDF ====================

export interface GazettePdfInput {
  generatedDate: string;
  crestSrc?: string;
  legislative: Array<{ title: string; category: string; status: string; date: string }>;
  projects: Array<{ title: string; category: string; location: string; status: string }>;
  programs: Array<{ title: string; category: string; targetBeneficiaries: string; status: string }>;
}

export async function generateParliamentaryGazettePdf(input: GazettePdfInput): Promise<Uint8Array> {
  const crestImg = await loadCanvasJpegImage(input.crestSrc || '/official_logo.png', 'ImCrest', 200, 200, '#FFFFFF');
  const marginX = 36;
  const contentW = A4_W - marginX * 2;
  const minY = 66;

  const pages: ClientPdfPage[] = [];
  let cmds: string[] = [];
  let imgs: ClientPdfImage[] = crestImg ? [crestImg] : [];

  const startContinuationPage = (subtitle: string) => {
    pages.push({ commands: cmds, images: imgs });
    cmds = [];
    imgs = [];
    drawArchivalFrame(cmds);
    cmds.push(drawRect(24, A4_H - 68, A4_W - 48, 42, C_DEEP_FOREST));
    cmds.push(drawLine(24, A4_H - 69.5, A4_W - 24, A4_H - 69.5, C_BRIGHT_GOLD, 1.2));
    cmds.push(drawText(marginX, A4_H - 42, 'OFFICIAL PARLIAMENTARY GAZETTE & HANSARD  |  CONTINUATION SCHEDULE', 7.6, 'sans-bold', C_BRIGHT_GOLD));
    cmds.push(drawText(marginX, A4_H - 56, subtitle, 9.2, 'serif-bold', C_WHITE));
    return A4_H - 86;
  };

  // Page 1 Cover Masthead
  drawArchivalFrame(cmds);
  let y = drawOfficialMasthead(cmds, 'OFFICIAL PARLIAMENTARY & CONSTITUENCY GAZETTE (2026)', crestImg);

  // Executive Summary Prose
  const execText =
    `EXECUTIVE SUMMARY: This certified parliamentary gazette compiles the verified legislative bills sponsored, motions moved, constituency infrastructure projects executed, and human-capital empowerment allocations facilitated by Hon. (Dr.) Umar Yusuf Yabo (Dan Majen Yabo) during the 10th National Assembly session.`;
  const execLines = wrapTextToLines(execText, contentW - 24, 9.4, 'serif', 5);
  const execBoxH = execLines.length * 13 + 16;
  y -= execBoxH;
  cmds.push(drawRect(marginX, y, contentW, execBoxH, C_PARCHMENT, C_GOLD, 0.8));
  execLines.forEach((line, idx) => {
    cmds.push(drawText(marginX + 12, y + execBoxH - 16 - idx * 13, line, 9.4, 'serif', C_INK));
  });

  // 3-Column Gazette Scorecard Strip
  y -= 62;
  const kpiW = (contentW - 20) / 3;
  const scorecard = [
    ['LEGISLATIVE BILLS & MOTIONS', String(input.legislative.length), 'Recorded in 10th Assembly'],
    ['INFRASTRUCTURE PROJECTS', String(input.projects.length), 'Across Yabo & Shagari Wards'],
    ['EMPOWERMENT SCHEMES', String(input.programs.length), 'Constituency Human Capital'],
  ];
  scorecard.forEach(([label, val, sub], idx) => {
    const cx = marginX + idx * (kpiW + 10);
    cmds.push(drawRect(cx, y, kpiW, 52, C_IVORY, C_HAIRLINE, 0.7));
    cmds.push(drawRect(cx, y + 49, kpiW, 3, C_EMERALD));
    cmds.push(drawText(cx + 10, y + 36, label, 6.4, 'sans-bold', C_MUTED));
    cmds.push(drawText(cx + 10, y + 18, val, 14, 'mono-bold', C_DEEP_FOREST));
    cmds.push(drawText(cx + 10, y + 7, sub, 6.6, 'sans', C_MUTED));
  });
  y -= 18;

  const drawPaginatedTable = (
    sectionTitle: string,
    headers: Array<{ label: string; offset: number; width: number }>,
    rows: Array<string[]>
  ) => {
    const renderHeader = (topY: number) => {
      cmds.push(drawText(marginX, topY, sectionTitle, 9.4, 'sans-bold', C_DEEP_FOREST));
      cmds.push(drawLine(marginX, topY - 4, marginX + contentW, topY - 4, C_GOLD, 0.8));
      const hY = topY - 26;
      cmds.push(drawRect(marginX, hY, contentW, 20, C_DEEP_FOREST));
      headers.forEach((h) => {
        cmds.push(drawText(marginX + h.offset, hY + 6.5, h.label, 7.2, 'sans-bold', C_BRIGHT_GOLD));
      });
      return hY - 2;
    };

    if (y - 54 < minY) {
      y = startContinuationPage(sectionTitle);
    }
    y = renderHeader(y);

    if (rows.length === 0) {
      y -= 24;
      cmds.push(drawRect(marginX, y, contentW, 24, C_IVORY, C_HAIRLINE, 0.5));
      cmds.push(drawCenteredText(A4_W / 2, y + 8, 'No records currently published in this schedule.', 8.2, 'serif-italic', C_MUTED));
      y -= 16;
      return;
    }

    rows.forEach((cols, rIdx) => {
      if (y - 22 < minY) {
        y = startContinuationPage(sectionTitle);
        y = renderHeader(y);
      }
      y -= 21;
      cmds.push(drawRect(marginX, y, contentW, 21, rIdx % 2 === 0 ? C_IVORY : C_WHITE));
      cmds.push(drawLine(marginX, y, marginX + contentW, y, C_HAIRLINE, 0.45));
      cols.forEach((cellVal, cIdx) => {
        const h = headers[cIdx];
        const maxChars = Math.max(8, Math.floor(h.width / 4.4));
        cmds.push(
          drawText(
            marginX + h.offset,
            y + 7,
            truncateText(cellVal, maxChars),
            7.6,
            cIdx === 0 || cIdx === cols.length - 1 ? 'sans-bold' : 'sans',
            cIdx === cols.length - 1 ? C_EMERALD : C_INK
          )
        );
      });
    });
    y -= 20;
  };

  drawPaginatedTable(
    `01. LEGISLATIVE BILLS & MOTIONS (${input.legislative.length} RECORDED)`,
    [
      { label: 'BILL / MOTION TITLE', offset: 8, width: 230 },
      { label: 'CATEGORY', offset: 252, width: 100 },
      { label: 'STAGE / STATUS', offset: 364, width: 85 },
      { label: 'DATE', offset: 458, width: 60 },
    ],
    input.legislative.map((l) => [l.title, l.category, l.status, l.date])
  );

  drawPaginatedTable(
    `02. CONSTITUENCY INFRASTRUCTURE PROJECTS (${input.projects.length} EXECUTED)`,
    [
      { label: 'PROJECT TITLE', offset: 8, width: 215 },
      { label: 'SECTOR', offset: 234, width: 95 },
      { label: 'WARD / LOCATION', offset: 338, width: 112 },
      { label: 'STATUS', offset: 456, width: 65 },
    ],
    input.projects.map((p) => [p.title, p.category, p.location, p.status])
  );

  drawPaginatedTable(
    `03. HUMAN CAPITAL & EMPOWERMENT SCHEMES (${input.programs.length} ACTIVE)`,
    [
      { label: 'SCHEME TITLE', offset: 8, width: 205 },
      { label: 'CATEGORY', offset: 224, width: 95 },
      { label: 'TARGET BENEFICIARIES', offset: 328, width: 120 },
      { label: 'STATUS', offset: 456, width: 65 },
    ],
    input.programs.map((pr) => [pr.title, pr.category, pr.targetBeneficiaries, pr.status])
  );

  // Certified True Copy Attestation Box
  if (y - 76 < minY) {
    y = startContinuationPage('OFFICIAL PARLIAMENTARY VERIFICATION SEAL');
  }
  const sealY = Math.max(66, y - 64);
  cmds.push(drawRect(marginX, sealY, contentW, 56, C_MINT_BG, C_GOLD, 0.9));
  cmds.push(drawText(marginX + 14, sealY + 38, 'CERTIFIED TRUE COPY  |  OFFICIAL PARLIAMENTARY RECORD', 8.0, 'sans-bold', C_DEEP_FOREST));
  cmds.push(drawText(marginX + 14, sealY + 23, 'National Assembly Complex, Three Arms Zone, Abuja  |  Danmaje Constituency Transparency Desk', 7.8, 'serif', C_INK));
  cmds.push(drawText(marginX + 14, sealY + 10, `Gazette Certified Date: ${truncateText(input.generatedDate, 32)}`, 7.2, 'mono-bold', C_EMERALD));

  pages.push({ commands: cmds, images: imgs });

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    drawStandardFooter(p.commands, idx, totalPages, 'OFFICIAL PARLIAMENTARY GAZETTE  |  HON. UMAR YUSUF YABO (DANMAJE YABO)');
  });

  return serializeA4Pdf(pages);
}

// ==================== 4. OFFICIAL ELECTION COLLATION CERTIFICATE PDF ====================

export interface CollationCertificatePdfInput {
  generatedAt: string;
  crestSrc?: string;
  totalCollated: number;
  totalAssigned: number;
  totalRegisteredVoters: number;
  totalAccreditedVoters: number;
  totalValidVotes: number;
  danmajeVotes: number;
  opponentVotes: number;
  netMargin: number;
  reports: Array<{
    pollingUnitCode: string;
    pollingUnitName: string;
    ward: string;
    localGovernment: string;
    agentName: string;
    phone: string;
    accredited: number;
    registered: number;
    danmajeVotes: number;
    opponentVotes: number;
    remarks: string;
  }>;
}

export async function generateElectionCollationCertificatePdf(
  input: CollationCertificatePdfInput
): Promise<Uint8Array> {
  const crestImg = await loadCanvasJpegImage(input.crestSrc || '/official_logo.png', 'ImCrest', 200, 200, '#FFFFFF');
  const marginX = 34;
  const contentW = A4_W - marginX * 2;
  const minY = 66;

  const pages: ClientPdfPage[] = [];
  let cmds: string[] = [];
  let imgs: ClientPdfImage[] = crestImg ? [crestImg] : [];

  drawArchivalFrame(cmds);
  let y = drawOfficialMasthead(cmds, 'OFFICIAL CONSTITUENCY ELECTION COLLATION CERTIFICATE (FORM EC8A)', crestImg);

  // 4 Metrics Strip
  y -= 58;
  const kpiW = (contentW - 24) / 4;
  const stats = [
    ['UNITS COLLATED', `${input.totalCollated} / ${input.totalAssigned}`],
    ['REGISTERED VOTERS', input.totalRegisteredVoters.toLocaleString()],
    ['ACCREDITED VOTERS', input.totalAccreditedVoters.toLocaleString()],
    ['TOTAL VALID BALLOTS', input.totalValidVotes.toLocaleString()],
  ];
  stats.forEach(([label, val], idx) => {
    const cx = marginX + idx * (kpiW + 8);
    cmds.push(drawRect(cx, y, kpiW, 50, C_IVORY, C_HAIRLINE, 0.7));
    cmds.push(drawRect(cx, y + 47, kpiW, 3, C_EMERALD));
    cmds.push(drawText(cx + 8, y + 34, label, 6.1, 'sans-bold', C_MUTED));
    cmds.push(drawText(cx + 8, y + 14, truncateText(val, 16), 12.0, 'mono-bold', C_DEEP_FOREST));
  });

  // Certified Candidate Lead Banner
  y -= 66;
  cmds.push(drawRoundedRect(marginX, y, contentW, 54, 4, C_DEEP_FOREST, C_BRIGHT_GOLD, 1.1));
  cmds.push(drawText(marginX + 14, y + 38, 'LEADING CANDIDATE', 6.4, 'sans-bold', C_BRIGHT_GOLD));
  cmds.push(drawText(marginX + 14, y + 23, 'HON. UMAR YUSUF (DANMAJE YABO)', 10.2, 'serif-bold', C_WHITE));
  cmds.push(drawText(marginX + 14, y + 10, `Total Votes: ${input.danmajeVotes.toLocaleString()}`, 8.2, 'mono-bold', [110, 231, 183]));

  cmds.push(drawText(marginX + 258, y + 38, 'MAIN OPPONENT', 6.4, 'sans-bold', [214, 211, 204]));
  cmds.push(drawText(marginX + 258, y + 23, 'OPPOSITION CANDIDATE', 9.2, 'sans-bold', [235, 235, 235]));
  cmds.push(drawText(marginX + 258, y + 10, `Total Votes: ${input.opponentVotes.toLocaleString()}`, 8.2, 'mono-bold', [253, 164, 175]));

  cmds.push(drawRoundedRect(marginX + contentW - 142, y + 7, 130, 40, 4, C_EMERALD, C_BRIGHT_GOLD, 0.8));
  cmds.push(drawText(marginX + contentW - 134, y + 33, 'CERTIFIED LEAD MARGIN', 6.0, 'sans-bold', C_BRIGHT_GOLD));
  cmds.push(drawText(marginX + contentW - 134, y + 15, `${input.netMargin >= 0 ? '+' : ''}${input.netMargin.toLocaleString()} Votes`, 11.2, 'mono-bold', C_WHITE));

  y -= 20;

  const drawCollationHeader = (topY: number) => {
    cmds.push(drawText(marginX, topY, 'COMPREHENSIVE POLLING UNIT TALLY & INQUIRIES SCHEDULE', 8.8, 'sans-bold', C_DEEP_FOREST));
    cmds.push(drawLine(marginX, topY - 4, marginX + contentW, topY - 4, C_GOLD, 0.8));
    const hY = topY - 25;
    cmds.push(drawRect(marginX, hY, contentW, 19, C_DEEP_FOREST));
    cmds.push(drawText(marginX + 6, hY + 6, 'PU CODE & NAME', 6.8, 'sans-bold', C_BRIGHT_GOLD));
    cmds.push(drawText(marginX + 160, hY + 6, 'WARD / LGA', 6.8, 'sans-bold', C_WHITE));
    cmds.push(drawText(marginX + 258, hY + 6, 'AGENT', 6.8, 'sans-bold', C_WHITE));
    cmds.push(drawRightText(marginX + 356, hY + 6, 'ACC/REG', 6.8, 'sans-bold', C_WHITE));
    cmds.push(drawRightText(marginX + 398, hY + 6, 'APC', 6.8, 'sans-bold', C_BRIGHT_GOLD));
    cmds.push(drawRightText(marginX + 436, hY + 6, 'OPP', 6.8, 'sans-bold', C_WHITE));
    cmds.push(drawText(marginX + 446, hY + 6, 'REMARKS', 6.8, 'sans-bold', C_WHITE));
    return hY - 1;
  };

  y = drawCollationHeader(y);

  if (input.reports.length === 0) {
    y -= 24;
    cmds.push(drawRect(marginX, y, contentW, 24, C_IVORY, C_HAIRLINE, 0.5));
    cmds.push(drawCenteredText(A4_W / 2, y + 8, 'No deduplicated election reports are available for collation yet.', 8.2, 'serif-italic', C_MUTED));
    y -= 16;
  } else {
    input.reports.forEach((rep, rIdx) => {
      if (y - 22 < minY) {
        pages.push({ commands: cmds, images: imgs });
        cmds = [];
        imgs = [];
        drawArchivalFrame(cmds);
        cmds.push(drawRect(24, A4_H - 66, A4_W - 48, 40, C_DEEP_FOREST));
        cmds.push(drawLine(24, A4_H - 67.5, A4_W - 24, A4_H - 67.5, C_BRIGHT_GOLD, 1.0));
        cmds.push(drawText(marginX, A4_H - 41, 'ELECTION COLLATION CERTIFICATE (FORM EC8A)  |  CONTINUATION', 7.4, 'sans-bold', C_BRIGHT_GOLD));
        cmds.push(drawText(marginX, A4_H - 54, 'Yabo / Shagari Federal Constituency, Sokoto State', 8.8, 'serif-bold', C_WHITE));
        y = drawCollationHeader(A4_H - 82);
      }
      y -= 20;
      cmds.push(drawRect(marginX, y, contentW, 20, rIdx % 2 === 0 ? C_IVORY : C_WHITE));
      cmds.push(drawLine(marginX, y, marginX + contentW, y, C_HAIRLINE, 0.45));

      cmds.push(drawText(marginX + 6, y + 6.5, truncateText(`${rep.pollingUnitCode} ${rep.pollingUnitName}`, 32), 6.9, 'sans-bold', C_INK));
      cmds.push(drawText(marginX + 160, y + 6.5, truncateText(`${rep.ward} / ${rep.localGovernment}`, 19), 6.9, 'sans', C_MUTED));
      cmds.push(drawText(marginX + 258, y + 6.5, truncateText(rep.agentName, 16), 6.9, 'sans', C_INK));
      cmds.push(drawRightText(marginX + 356, y + 6.5, `${rep.accredited}/${rep.registered || '-'}`, 6.9, 'mono-bold', C_INK));
      cmds.push(drawRightText(marginX + 398, y + 6.5, String(rep.danmajeVotes), 7.2, 'mono-bold', C_EMERALD));
      cmds.push(drawRightText(marginX + 436, y + 6.5, String(rep.opponentVotes), 7.2, 'mono-bold', C_CRIMSON));
      cmds.push(drawText(marginX + 446, y + 6.5, truncateText(rep.remarks || 'No irregularities', 18), 6.6, 'serif-italic', C_MUTED));
    });
  }

  // Attestation & 3-Column Signatories on Final Page
  if (y - 98 < minY) {
    pages.push({ commands: cmds, images: imgs });
    cmds = [];
    imgs = [];
    drawArchivalFrame(cmds);
    y = A4_H - 54;
  }

  const attY = Math.max(66, y - 88);
  cmds.push(drawRect(marginX, attY, contentW, 78, C_PARCHMENT, C_GOLD, 0.8));
  cmds.push(drawCenteredText(A4_W / 2, attY + 62, '"I hereby certify that this dossier represents a true, audited collation of transmitted Polling Unit reports."', 7.8, 'serif-italic', C_INK));

  const sigW = (contentW - 44) / 3;
  const sigLabels = [
    ['Chief Collation Officer', 'Constituency Secretariat'],
    ['Legal & Collation Agent', 'Accredited Representative'],
    ['Hon. (Dr.) Umar Yusuf Yabo', 'Member, House of Reps'],
  ];
  sigLabels.forEach(([title, sub], idx) => {
    const sx = marginX + 12 + idx * (sigW + 10);
    cmds.push(drawLine(sx, attY + 26, sx + sigW, attY + 26, C_DEEP_FOREST, 0.8));
    cmds.push(drawCenteredText(sx + sigW / 2, attY + 15, title, 7.2, 'sans-bold', C_DEEP_FOREST));
    cmds.push(drawCenteredText(sx + sigW / 2, attY + 6, sub, 6.2, 'serif-italic', C_MUTED));
  });

  pages.push({ commands: cmds, images: imgs });

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    drawStandardFooter(
      p.commands,
      idx,
      totalPages,
      `FORM EC8A CENTRAL COLLATION SERIES  |  GENERATED ${truncateText(input.generatedAt, 26)}`
    );
  });

  return serializeA4Pdf(pages);
}
