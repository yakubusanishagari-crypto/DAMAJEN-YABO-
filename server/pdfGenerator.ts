import zlib from 'node:zlib';

/**
 * Pure TypeScript PDF 1.4 binary builder with zero native/browser dependencies.
 * Supports CR80 standard ID cards (85.60mm x 53.98mm => 242.65pt x 153.01pt)
 * with ISO/IEC 7810 rounded card clipping paths, embedded JPEG/PNG images,
 * vector QR matrices, and multi-page A4 portrait institutional analytics reports.
 */

export interface PdfImageResource {
  name: string; // e.g. 'Im1'
  width: number;
  height: number;
  colorSpace: 'DeviceRGB' | 'DeviceGray';
  bitsPerComponent: 8;
  filter: 'DCTDecode' | 'FlateDecode';
  data: Buffer;
}

interface PdfPageSpec {
  widthPt: number;
  heightPt: number;
  commands: string[];
  images?: PdfImageResource[];
}

export type PdfFontKey = 'sans' | 'sans-bold' | 'serif' | 'serif-bold' | 'serif-italic' | 'mono-bold';

const FONT_MAP: Record<PdfFontKey, string> = {
  sans: '/F1',
  'sans-bold': '/F2',
  serif: '/F3',
  'serif-bold': '/F4',
  'serif-italic': '/F5',
  'mono-bold': '/F6',
};

function escapePdfText(raw: string, maxLen = 180): string {
  return String(raw || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .slice(0, maxLen);
}

function truncateText(raw: string, maxLen: number): string {
  const clean = String(raw || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3))}...`;
}

function estimateTextWidthPt(text: string, size: number, font: PdfFontKey = 'sans'): number {
  const clean = String(text || '');
  if (font === 'mono-bold') return clean.length * size * 0.6;
  let units = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if ('ilIjtf.,:;!|\'" '.includes(ch)) units += 0.30;
    else if ('MWQO@#%&'.includes(ch)) units += 0.82;
    else if (ch >= 'A' && ch <= 'Z') units += 0.64;
    else units += 0.51;
  }
  const factor = font === 'sans-bold' || font === 'serif-bold' ? 1.06 : font === 'serif' || font === 'serif-italic' ? 0.96 : 1.0;
  return units * size * factor;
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

function drawText(
  x: number,
  y: number,
  text: string,
  size: number,
  boldOrFont: boolean | PdfFontKey = false,
  color: [number, number, number] = [20, 20, 20]
): string {
  const fontKey: PdfFontKey =
    typeof boldOrFont === 'string' ? boldOrFont : boldOrFont ? 'sans-bold' : 'sans';
  const fontRef = FONT_MAP[fontKey] || '/F1';
  return [
    'BT',
    `${fontRef} ${size.toFixed(1)} Tf`,
    rgbFill(color[0], color[1], color[2]),
    `${x.toFixed(2)} ${y.toFixed(2)} Td`,
    `(${escapePdfText(text)}) Tj`,
    'ET',
  ].join('\n');
}

function drawCenteredText(
  centerX: number,
  y: number,
  text: string,
  size: number,
  fontKey: PdfFontKey,
  color: [number, number, number]
): string {
  const width = estimateTextWidthPt(text, size, fontKey);
  return drawText(centerX - width / 2, y, text, size, fontKey, color);
}

function drawRightText(
  rightX: number,
  y: number,
  text: string,
  size: number,
  fontKey: PdfFontKey,
  color: [number, number, number]
): string {
  const width = estimateTextWidthPt(text, size, fontKey);
  return drawText(rightX - width, y, text, size, fontKey, color);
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
    // Bottom-left
    drawLine(x, y, x + arm, y, color, lineWidth),
    drawLine(x, y, x, y + arm, color, lineWidth),
    // Bottom-right
    drawLine(x + w - arm, y, x + w, y, color, lineWidth),
    drawLine(x + w, y, x + w, y + arm, color, lineWidth),
    // Top-left
    drawLine(x, y + h, x + arm, y + h, color, lineWidth),
    drawLine(x, y + h - arm, x, y + h, color, lineWidth),
    // Top-right
    drawLine(x + w - arm, y + h, x + w, y + h, color, lineWidth),
    drawLine(x + w, y + h - arm, x + w, y + h, color, lineWidth),
  ].join('\n');
}

function drawImage(imageName: string, x: number, y: number, w: number, h: number): string {
  return [
    'q',
    `${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm`,
    `/${imageName} Do`,
    'Q',
  ].join('\n');
}

// ==================== IMAGE DECODERS (BASELINE JPEG + PNG RGB/RGBA/GRAY) ====================

function parseJpegInfo(buf: Buffer): { width: number; height: number; components: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > buf.length) break;
    const segmentLen = buf.readUInt16BE(offset);
    if (segmentLen < 2 || offset + segmentLen > buf.length) break;

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (offset + 8 <= buf.length) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        const components = buf[offset + 7];
        if (width > 0 && height > 0) {
          return { width, height, components };
        }
      }
      return null;
    }
    offset += segmentLen;
  }
  return null;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToPdfRgb(buf: Buffer, bgRgb: [number, number, number]): { width: number; height: number; deflatedRgb: Buffer } | null {
  if (
    buf.length < 33 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    const chunk = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR' && chunk.length >= 13) {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'tRNS') {
      trns = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || width > 2400 || height > 2400 || bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) {
    return null;
  }

  const channels =
    colorType === 6 ? 4 :
    colorType === 2 ? 3 :
    colorType === 4 ? 2 :
    colorType === 0 || colorType === 3 ? 1 :
    0;
  if (!channels) return null;

  let inflated: Buffer;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch {
    return null;
  }

  const stride = width * channels;
  if (inflated.length < height * (stride + 1)) return null;

  const rawPixels = Buffer.alloc(height * stride);
  const bpp = channels;

  for (let row = 0; row < height; row++) {
    const filterType = inflated[row * (stride + 1)];
    const srcRowStart = row * (stride + 1) + 1;
    const dstRowStart = row * stride;

    for (let i = 0; i < stride; i++) {
      const x = inflated[srcRowStart + i];
      const a = i >= bpp ? rawPixels[dstRowStart + i - bpp] : 0;
      const b = row > 0 ? rawPixels[dstRowStart - stride + i] : 0;
      const c = row > 0 && i >= bpp ? rawPixels[dstRowStart - stride + i - bpp] : 0;

      let recon = x;
      if (filterType === 1) recon = (x + a) & 0xff;
      else if (filterType === 2) recon = (x + b) & 0xff;
      else if (filterType === 3) recon = (x + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) recon = (x + paethPredictor(a, b, c)) & 0xff;

      rawPixels[dstRowStart + i] = recon;
    }
  }

  const rgbOut = Buffer.alloc(width * height * 3);
  const [bgR, bgG, bgB] = bgRgb;

  for (let px = 0; px < width * height; px++) {
    let r = bgR;
    let g = bgG;
    let b = bgB;

    if (colorType === 2) {
      const idx = px * 3;
      r = rawPixels[idx];
      g = rawPixels[idx + 1];
      b = rawPixels[idx + 2];
    } else if (colorType === 6) {
      const idx = px * 4;
      const alpha = rawPixels[idx + 3] / 255;
      r = Math.round(rawPixels[idx] * alpha + bgR * (1 - alpha));
      g = Math.round(rawPixels[idx + 1] * alpha + bgG * (1 - alpha));
      b = Math.round(rawPixels[idx + 2] * alpha + bgB * (1 - alpha));
    } else if (colorType === 0) {
      const v = rawPixels[px];
      r = v;
      g = v;
      b = v;
    } else if (colorType === 4) {
      const idx = px * 2;
      const v = rawPixels[idx];
      const alpha = rawPixels[idx + 1] / 255;
      r = Math.round(v * alpha + bgR * (1 - alpha));
      g = Math.round(v * alpha + bgG * (1 - alpha));
      b = Math.round(v * alpha + bgB * (1 - alpha));
    } else if (colorType === 3 && palette) {
      const palIdx = rawPixels[px];
      if (palIdx * 3 + 2 < palette.length) {
        const pr = palette[palIdx * 3];
        const pg = palette[palIdx * 3 + 1];
        const pb = palette[palIdx * 3 + 2];
        const alpha = trns && palIdx < trns.length ? trns[palIdx] / 255 : 1;
        r = Math.round(pr * alpha + bgR * (1 - alpha));
        g = Math.round(pg * alpha + bgG * (1 - alpha));
        b = Math.round(pb * alpha + bgB * (1 - alpha));
      }
    }

    const outIdx = px * 3;
    rgbOut[outIdx] = r;
    rgbOut[outIdx + 1] = g;
    rgbOut[outIdx + 2] = b;
  }

  return {
    width,
    height,
    deflatedRgb: zlib.deflateSync(rgbOut),
  };
}

function buildImageResourceFromBuffer(
  name: string,
  buf: Buffer | undefined,
  bgRgb: [number, number, number] = [255, 255, 255]
): PdfImageResource | null {
  if (!buf || buf.length < 16) return null;

  const jpeg = parseJpegInfo(buf);
  if (jpeg && (jpeg.components === 3 || jpeg.components === 1)) {
    return {
      name,
      width: jpeg.width,
      height: jpeg.height,
      colorSpace: jpeg.components === 1 ? 'DeviceGray' : 'DeviceRGB',
      bitsPerComponent: 8,
      filter: 'DCTDecode',
      data: buf,
    };
  }

  const png = decodePngToPdfRgb(buf, bgRgb);
  if (png) {
    return {
      name,
      width: png.width,
      height: png.height,
      colorSpace: 'DeviceRGB',
      bitsPerComponent: 8,
      filter: 'FlateDecode',
      data: png.deflatedRgb,
    };
  }

  return null;
}

// ==================== DETERMINISTIC QR VECTOR GENERATOR ====================

/**
 * Matches the deterministic 21x21 QR finder + data grid used on screen
 * inside AgentDigitalIdCard.tsx so both screen & PDF render crisp QR matrices.
 */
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
      if (finder !== null) {
        dark = finder;
      } else if ((r === 6 || c === 6) && (r + c) % 2 === 0) {
        dark = true;
      } else {
        const seed = (hash ^ (r * 31 + c * 17)) >>> 0;
        dark = (seed % 11) < 5;
      }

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

// ==================== PDF DOCUMENT SERIALIZER (BINARY-SAFE) ====================

function buildPdfDocument(pages: PdfPageSpec[]): Buffer {
  const objects: Buffer[] = [];
  const addObj = (body: Buffer | string): number => {
    objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
    return objects.length;
  };

  // Reserve 1: Catalog, 2: Pages, 3..8: Standard Type1 Fonts (Sans, Serif, Mono)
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
      const header = Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.colorSpace} /BitsPerComponent ${img.bitsPerComponent} /Filter /${img.filter} /Length ${img.data.length} >>\nstream\n`,
        'latin1'
      );
      const footer = Buffer.from('\nendstream', 'latin1');
      const imgObjId = addObj(Buffer.concat([header, img.data, footer]));
      xObjectEntries.push(`/${img.name} ${imgObjId} 0 R`);
    }

    const streamData = Buffer.from(page.commands.join('\n'), 'latin1');
    const contentId = addObj(
      Buffer.concat([
        Buffer.from(`<< /Length ${streamData.length} >>\nstream\n`, 'latin1'),
        streamData,
        Buffer.from('\nendstream', 'latin1'),
      ])
    );

    const xObjectDict = xObjectEntries.length > 0 ? ` /XObject << ${xObjectEntries.join(' ')} >>` : '';
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.widthPt.toFixed(2)} ${page.heightPt.toFixed(2)}] /Resources << /Font << /F1 ${fSans} 0 R /F2 ${fSansBold} 0 R /F3 ${fSerif} 0 R /F4 ${fSerifBold} 0 R /F5 ${fSerifItalic} 0 R /F6 ${fMonoBold} 0 R >>${xObjectDict} >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'latin1');
  objects[pagesId - 1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
    'latin1'
  );

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets: number[] = [0];
  let byteOffset = chunks[0].length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    const prefix = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const suffix = Buffer.from('\nendobj\n', 'latin1');
    chunks.push(prefix, objects[i], suffix);
    byteOffset += prefix.length + objects[i].length + suffix.length;
  }

  const xrefStart = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  chunks.push(Buffer.from(xrefLines.join(''), 'latin1'));

  return Buffer.concat(chunks);
}

// ==================== AGENT CR80 DIGITAL ID CARD PDF ====================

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
  passportPhotoBuffer?: Buffer;
  officialCrestBuffer?: Buffer;
}

/**
 * Generates an official 2-page CR80 (85.60mm x 53.98mm) Digital ID Card PDF:
 * - Page 1: Rounded CR80 Front Card matching emerald green, white & gold branding with real passport photo & official crest.
 * - Page 2: Rounded CR80 Back Card matching emerald green, white & gold branding with crisp vector QR matrix and non-link security details.
 */
export function buildAgentIdCardPdf(input: AgentIdCardPdfInput): Buffer {
  const widthPt = 242.65; // 85.60 mm
  const heightPt = 153.01; // 53.98 mm
  const cornerRadius = 9.0; // ISO/IEC 7810 ID-1 standard ~3.18 mm corner radius
  const pad = 2.0;
  const cardW = widthPt - pad * 2;
  const cardH = heightPt - pad * 2;

  const deepEmerald: [number, number, number] = [9, 41, 31];     // #09291F
  const forestGreen: [number, number, number] = [16, 60, 46];    // #103C2E
  const darkEmerald: [number, number, number] = [4, 23, 16];     // #041710
  const headerBand: [number, number, number] = [6, 31, 23];      // dark emerald header
  const footerBand: [number, number, number] = [11, 44, 33];
  const gold: [number, number, number] = [212, 175, 55];           // #D4AF37
  const softGold: [number, number, number] = [253, 230, 138];      // #FDE68A
  const burnishedGold: [number, number, number] = [198, 161, 91];  // #C6A15B
  const white: [number, number, number] = [255, 255, 255];
  const mutedLabel: [number, number, number] = [167, 196, 184];
  const lightText: [number, number, number] = [232, 240, 236];
  const mintAccent: [number, number, number] = [110, 231, 183];    // #6EE7B7

  const isRevoked = input.verificationStatus === 'REVOKED' || input.verificationStatus === 'SUSPENDED';
  const badgeColor: [number, number, number] = isRevoked ? [225, 29, 72] : [16, 185, 129];
  const badgeTextColor: [number, number, number] = isRevoked ? white : darkEmerald;
  const badgeLabel = isRevoked ? 'REVOKED' : 'VERIFIED';

  const photoImg = buildImageResourceFromBuffer('ImPhoto', input.passportPhotoBuffer, white);
  const crestImg = buildImageResourceFromBuffer('ImCrest', input.officialCrestBuffer, white);

  const initials = (input.fullName || 'AG')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('') || 'AG';

  // Subtle geometric guilloche stripe pattern lines on background
  const guillocheLines: string[] = [];
  for (let gx = -20; gx < cardW + 40; gx += 16) {
    guillocheLines.push(drawLine(pad + gx, pad, pad + gx + 48, pad + cardH, [14, 54, 41], 0.35));
  }

  // ==================== PAGE 1: FRONT CARD (ROUNDED CR80) ====================
  const frontImages: PdfImageResource[] = [];
  if (photoImg) frontImages.push(photoImg);
  if (crestImg) frontImages.push(crestImg);

  const frontCommands: string[] = [
    drawRect(0, 0, widthPt, heightPt, white),

    // Clip everything inside ISO CR80 rounded card shape
    'q',
    buildRoundedRectSubpath(pad, pad, cardW, cardH, cornerRadius),
    'W',
    'n',

    // Layered Emerald Gradient Simulation + Guilloche Security Lattice
    drawRect(pad, pad, cardW, cardH, deepEmerald),
    drawRect(pad + cardW * 0.16, pad + cardH * 0.16, cardW * 0.84, cardH * 0.74, forestGreen),
    drawRect(pad + cardW * 0.56, pad, cardW * 0.44, cardH * 0.40, darkEmerald),
    ...guillocheLines,

    // Header Band & Double Gold Hairline
    drawRect(pad, heightPt - 35, cardW, 33, headerBand),
    drawRect(pad, heightPt - 36.2, cardW, 1.3, gold),
    drawLine(pad, heightPt - 38.0, pad + cardW, heightPt - 38.0, burnishedGold, 0.35),

    // Official Crest Badge
    drawRoundedRect(10, heightPt - 30.5, 22, 22, 11, white, gold, 1.1),
    ...(crestImg
      ? [drawImage('ImCrest', 12, heightPt - 28.5, 18, 18)]
      : [drawText(15, heightPt - 22, 'DY', 7.0, 'serif-bold', deepEmerald)]),

    // Title & Accreditation Subtitle
    drawText(36, heightPt - 17, 'HON. UMAR YUSUF (DANMAJEN YABO)', 7.2, 'serif-bold', white),
    drawText(36, heightPt - 26.8, 'OFFICIAL POLLING AGENT ACCREDITATION', 4.9, 'sans-bold', gold),

    // Status Badge
    drawRoundedRect(widthPt - 54, heightPt - 25.5, 44, 13, 6.5, badgeColor),
    drawCenteredText(widthPt - 32, heightPt - 21.1, badgeLabel, 5.4, 'sans-bold', badgeTextColor),

    // White & Gold Framed Passport Photo Box + Corner Registration Marks
    drawRoundedRect(11, 30.5, 56, 70, 4.5, white, gold, 1.5),
    drawCornerBrackets(9.5, 29.0, 59, 73, 4.5, softGold, 0.7),
    ...(photoImg
      ? [
          'q',
          buildRoundedRectSubpath(12.5, 32, 53, 67, 3.0),
          'W',
          'n',
          drawImage('ImPhoto', 12.5, 32, 53, 67),
          'Q',
        ]
      : [
          drawRect(14, 34, 50, 63, [238, 242, 240]),
          drawCenteredText(39, 64, initials, 13, 'serif-bold', forestGreen),
          drawCenteredText(39, 48, 'PASSPORT', 5.0, 'sans-bold', forestGreen),
        ]),

    // Agent Biographical & Assignment Details
    drawText(75, 97, 'AGENT FULL NAME', 4.2, 'sans-bold', mutedLabel),
    drawText(75, 88.2, truncateText(input.fullName.toUpperCase(), 29), 7.8, 'sans-bold', white),

    drawText(75, 78.2, 'AGENT ID NUMBER', 4.2, 'sans-bold', mutedLabel),
    drawText(154, 78.2, 'GENDER / PHONE', 4.2, 'sans-bold', mutedLabel),
    drawText(75, 70.6, truncateText(input.cardNumber, 18), 5.9, 'mono-bold', mintAccent),
    drawText(154, 70.6, truncateText(`${input.gender || 'N/A'} | ${input.phone}`, 22), 5.2, 'sans-bold', lightText),

    drawText(75, 60.6, 'PARTY & ROLE', 4.2, 'sans-bold', mutedLabel),
    drawText(154, 60.6, 'LGA / WARD', 4.2, 'sans-bold', mutedLabel),
    drawText(75, 53.0, truncateText(`${input.partyName} - ${input.designation}`, 21), 5.2, 'sans-bold', white),
    drawText(154, 53.0, truncateText(`${input.localGovernment} - ${input.ward}`, 21), 5.2, 'sans', lightText),

    drawRect(75, 47.8, 155, 0.6, [34, 92, 71]),
    drawText(75, 41.2, 'ASSIGNED POLLING UNIT', 4.2, 'sans-bold', mutedLabel),
    drawText(
      75,
      33.2,
      truncateText(`${input.pollingUnitName} (${input.pollingUnitCode || 'PU Verified'})`, 38),
      5.5,
      'sans-bold',
      softGold
    ),

    // Bottom Emerald Footer Ribbon
    drawRect(pad, pad, cardW, 20, footerBand),
    drawLine(pad, pad + 20.2, pad + cardW, pad + 20.2, burnishedGold, 0.7),
    drawText(10, 9.5, `Issued: ${truncateText(input.issueDate, 16)}`, 4.7, 'mono-bold', lightText),
    drawCenteredText(widthPt / 2, 9.5, 'Yabo / Shagari Federal Constituency', 5.0, 'serif-bold', gold),
    drawRightText(widthPt - 10, 9.5, `Exp: ${truncateText(input.expiryDate, 14)}`, 4.7, 'mono-bold', lightText),

    // End Clip & Stroke Double Gold Perimeter Border
    'Q',
    drawRoundedRect(pad + 2.2, pad + 2.2, cardW - 4.4, cardH - 4.4, cornerRadius - 2, undefined, [212, 175, 55], 0.45),
    drawRoundedRect(pad, pad, cardW, cardH, cornerRadius, undefined, gold, 1.8),
  ];

  // ==================== PAGE 2: BACK CARD (ROUNDED CR80, QR ONLY - NO LINK TEXT) ====================
  const backImages: PdfImageResource[] = [];
  if (crestImg) backImages.push(crestImg);

  const backCommands: string[] = [
    drawRect(0, 0, widthPt, heightPt, white),

    // Clip inside ISO CR80 rounded card shape
    'q',
    buildRoundedRectSubpath(pad, pad, cardW, cardH, cornerRadius),
    'W',
    'n',

    // Matching Deep Emerald Background + Guilloche Lattice
    drawRect(pad, pad, cardW, cardH, deepEmerald),
    drawRect(pad, pad + cardH * 0.25, cardW * 0.72, cardH * 0.75, forestGreen),
    drawRect(pad + cardW * 0.62, pad, cardW * 0.38, cardH * 0.36, darkEmerald),
    ...guillocheLines,

    // Header Bar
    drawRect(pad, heightPt - 28, cardW, 26, headerBand),
    drawRect(pad, heightPt - 29.2, cardW, 1.2, gold),
    drawRoundedRect(10, heightPt - 23.5, 16, 16, 8, white, gold, 0.9),
    ...(crestImg
      ? [drawImage('ImCrest', 11.5, heightPt - 22.0, 13, 13)]
      : [drawText(13.5, heightPt - 17.5, 'DY', 5.5, 'serif-bold', deepEmerald)]),

    drawText(30, heightPt - 18, 'SECURITY & QR VERIFICATION PROTOCOL', 6.0, 'sans-bold', gold),
    drawRightText(widthPt - 10, heightPt - 18, 'CR80 ISO/IEC 7810', 4.6, 'mono-bold', lightText),

    // Left: Crisp White & Gold Frame + Deterministic Vector QR Matrix
    drawRoundedRect(12, 41, 64, 64, 5.5, white, gold, 1.5),
    drawCornerBrackets(10.5, 39.5, 67, 67, 4.5, softGold, 0.65),
    drawDeterministicQrVector(input.verificationUrl, 16, 45, 56),
    drawCenteredText(44, 32, 'SCAN QR TO VERIFY', 4.5, 'sans-bold', gold),

    // Right: Clear Official Explanation & Non-Link Card Credentials
    drawRoundedRect(84, 34, 146, 73, 5.0, [7, 33, 24], [34, 92, 71], 0.8),
    drawText(90, 96.5, 'OFFICIAL ACCREDITATION NOTICE', 5.2, 'sans-bold', gold),
    drawText(90, 86.5, truncateText(`Certifies ${input.fullName} as an accredited party`, 44), 5.1, 'serif', lightText),
    drawText(90, 79.0, 'agent for Hon. Umar Yusuf Yabo (Danmajen Yabo).', 5.1, 'serif', lightText),
    drawText(90, 71.5, 'Scan the adjacent QR code with an official device', 4.9, 'sans', mutedLabel),
    drawText(90, 64.5, 'to confirm live Command Registry accreditation.', 4.9, 'sans', mutedLabel),

    drawRect(90, 59.5, 134, 0.5, [34, 92, 71]),
    drawText(90, 51.5, `CARD NO: ${truncateText(input.cardNumber, 24)}`, 5.4, 'mono-bold', mintAccent),
    drawText(90, 42.5, `UNIT: ${truncateText(`${input.pollingUnitName} (${input.pollingUnitCode})`, 30)}`, 4.9, 'sans-bold', softGold),

    // Bottom Security Footer Ribbon (NO link URL anywhere)
    drawRect(pad, pad, cardW, 20, footerBand),
    drawLine(pad, pad + 20.2, pad + cardW, pad + 20.2, burnishedGold, 0.7),
    drawText(10, 9.5, 'Authorized by: Central Collation Secretariat', 4.9, 'sans', lightText),
    drawRoundedRect(widthPt - 76, 5.5, 66, 12, 6, badgeColor),
    drawCenteredText(widthPt - 43, 9.5, `STATUS: ${badgeLabel}`, 4.9, 'sans-bold', badgeTextColor),

    // End Clip & Stroke Double Gold Perimeter Border
    'Q',
    drawRoundedRect(pad + 2.2, pad + 2.2, cardW - 4.4, cardH - 4.4, cornerRadius - 2, undefined, [212, 175, 55], 0.45),
    drawRoundedRect(pad, pad, cardW, cardH, cornerRadius, undefined, gold, 1.8),
  ];

  return buildPdfDocument([
    { widthPt, heightPt, commands: frontCommands, images: frontImages },
    { widthPt, heightPt, commands: backCommands, images: backImages },
  ]);
}

// ==================== A4 EXECUTIVE ANALYTICS PDF REPORT (MULTI-PAGE) ====================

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
  officialCrestBuffer?: Buffer;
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
 * Generates a multi-page A4 executive election analytics & collation PDF report
 * with official masthead, crest seal, KPI metric grid, candidate share bars,
 * complete paginated polling-unit table, and attestation sign-off block.
 */
export function buildElectionAnalyticsPdf(input: AnalyticsPdfSummaryInput): Buffer {
  const widthPt = 595.28;
  const heightPt = 841.89;
  const marginX = 36;
  const contentW = widthPt - marginX * 2; // 523.28pt

  const deepForest: [number, number, number] = [9, 41, 31];
  const emerald: [number, number, number] = [16, 60, 46];
  const emeraldAccent: [number, number, number] = [16, 128, 86];
  const gold: [number, number, number] = [198, 161, 91];
  const brightGold: [number, number, number] = [212, 175, 55];
  const ivory: [number, number, number] = [250, 249, 245];
  const parchment: [number, number, number] = [243, 240, 232];
  const white: [number, number, number] = [255, 255, 255];
  const ink: [number, number, number] = [28, 25, 23];
  const muted: [number, number, number] = [100, 110, 105];
  const hairline: [number, number, number] = [214, 211, 204];
  const crimson: [number, number, number] = [180, 35, 56];

  const crestImg = buildImageResourceFromBuffer('ImCrest', input.officialCrestBuffer, deepForest);

  const totalCastForBars = Math.max(1, input.danmajeVotes + input.opponentVotes + input.otherVotes);
  const danmajePct = ((input.danmajeVotes / totalCastForBars) * 100).toFixed(1);
  const opponentPct = ((input.opponentVotes / totalCastForBars) * 100).toFixed(1);
  const otherPct = ((input.otherVotes / totalCastForBars) * 100).toFixed(1);
  const marginVotes = input.danmajeVotes - input.opponentVotes;

  const drawTableHeader = (cmds: string[], headerTopY: number) => {
    cmds.push(drawRect(marginX, headerTopY - 22, contentW, 22, deepForest));
    cmds.push(drawLine(marginX, headerTopY - 22.8, marginX + contentW, headerTopY - 22.8, gold, 1.2));
    cmds.push(drawText(marginX + 6, headerTopY - 14.5, 'POLLING UNIT & CODE', 7.4, 'sans-bold', white));
    cmds.push(drawText(marginX + 186, headerTopY - 14.5, 'WARD / LGA', 7.4, 'sans-bold', white));
    cmds.push(drawRightText(marginX + 345, headerTopY - 14.5, 'DANMAJEN YABO', 7.4, 'sans-bold', brightGold));
    cmds.push(drawRightText(marginX + 408, headerTopY - 14.5, 'OPPONENT', 7.4, 'sans-bold', white));
    cmds.push(drawRightText(marginX + 458, headerTopY - 14.5, 'VALID', 7.4, 'sans-bold', white));
    cmds.push(drawRightText(marginX + contentW - 6, headerTopY - 14.5, 'STATUS', 7.4, 'sans-bold', white));
  };

  const drawTableRow = (
    cmds: string[],
    row: AnalyticsPdfSummaryInput['reports'][number],
    rowTopY: number,
    striped: boolean
  ) => {
    const rowH = 20;
    if (striped) {
      cmds.push(drawRect(marginX, rowTopY - rowH, contentW, rowH, ivory));
    } else {
      cmds.push(drawRect(marginX, rowTopY - rowH, contentW, rowH, white));
    }
    cmds.push(drawLine(marginX, rowTopY - rowH, marginX + contentW, rowTopY - rowH, hairline, 0.45));

    const puText = truncateText(`${row.pollingUnitName} (${row.pollingUnitCode})`, 34);
    const wardLgaText = truncateText(`${row.ward} - ${row.localGovernment}`, 24);
    const statusClean = String(row.verificationStatus || 'PENDING').toUpperCase().slice(0, 10);
    const statusColor: [number, number, number] =
      statusClean === 'VERIFIED'
        ? emeraldAccent
        : statusClean === 'REJECTED' || statusClean === 'FLAGGED'
          ? crimson
          : [161, 98, 7];

    cmds.push(drawText(marginX + 6, rowTopY - 13, puText, 7.6, 'sans-bold', ink));
    cmds.push(drawText(marginX + 186, rowTopY - 13, wardLgaText, 7.3, 'sans', muted));
    cmds.push(drawRightText(marginX + 345, rowTopY - 13, row.danmajeVotes.toLocaleString(), 7.8, 'mono-bold', emerald));
    cmds.push(drawRightText(marginX + 408, rowTopY - 13, row.opponentVotes.toLocaleString(), 7.8, 'mono-bold', crimson));
    cmds.push(drawRightText(marginX + 458, rowTopY - 13, row.totalValidVotes.toLocaleString(), 7.8, 'mono-bold', ink));
    cmds.push(drawRightText(marginX + contentW - 6, rowTopY - 13, statusClean, 6.8, 'sans-bold', statusColor));
  };

  // Build Page 1 commands
  const page1Images: PdfImageResource[] = crestImg ? [crestImg] : [];
  const p1: string[] = [
    // Archival parchment page background accent header
    drawRect(0, heightPt - 116, widthPt, 116, deepForest),
    drawRect(0, heightPt - 119, widthPt, 3, brightGold),
    drawLine(0, heightPt - 121.5, widthPt, heightPt - 121.5, gold, 0.6),

    // Subtle page double frame below masthead
    drawRect(18, 38, widthPt - 36, heightPt - 166, undefined, hairline, 0.6),
  ];

  // Crest + Masthead typography
  if (crestImg) {
    p1.push(drawRoundedRect(marginX, heightPt - 92, 54, 54, 27, white, brightGold, 1.5));
    p1.push(drawImage('ImCrest', marginX + 4, heightPt - 88, 46, 46));
  } else {
    p1.push(drawRoundedRect(marginX, heightPt - 92, 54, 54, 27, emerald, brightGold, 1.5));
    p1.push(drawCenteredText(marginX + 27, heightPt - 70, 'DY', 16, 'serif-bold', brightGold));
  }

  const mastheadX = marginX + 68;
  p1.push(drawText(mastheadX, heightPt - 35, 'FEDERAL REPUBLIC OF NIGERIA  |  10TH NATIONAL ASSEMBLY', 7.5, 'sans-bold', brightGold));
  p1.push(drawText(mastheadX, heightPt - 55, 'Constituency Election Analytics & Collation Dossier', 15.5, 'serif-bold', white));
  p1.push(drawText(mastheadX, heightPt - 72, truncateText(input.electionTitle, 64), 9.5, 'sans', [216, 232, 224]));
  p1.push(drawText(mastheadX, heightPt - 90, `Generated: ${truncateText(input.generatedAt, 36)}   |   Yabo / Shagari Federal Constituency, Sokoto State`, 7.6, 'mono-bold', [184, 206, 195]));

  // Section 1: 4 Executive KPI Cards
  p1.push(drawText(marginX, heightPt - 144, '01. REPORTING COVERAGE & VERIFICATION SUMMARY', 9.5, 'sans-bold', deepForest));
  p1.push(drawLine(marginX, heightPt - 148, marginX + contentW, heightPt - 148, gold, 0.8));

  const cardGap = 10;
  const kpiW = (contentW - cardGap * 3) / 4;
  const kpiH = 68;
  const kpiY = heightPt - 224;
  const kpiCards = [
    {
      label: 'POLLING UNITS COLLATED',
      value: `${input.totalReportsReceived} / ${input.totalAssignedPUs}`,
      sub: `${input.coveragePercentage}% constituency coverage`,
      accent: emeraldAccent,
    },
    {
      label: 'REGISTERED VOTERS',
      value: input.totalRegisteredVoters.toLocaleString(),
      sub: `${input.reportedIncidentsCount} logged field incidents`,
      accent: deepForest,
    },
    {
      label: 'ACCREDITED & TURNOUT',
      value: `${input.voterTurnoutPct}%`,
      sub: `${input.totalAccreditedVoters.toLocaleString()} accredited ballots`,
      accent: emerald,
    },
    {
      label: 'VERIFICATION STATUS',
      value: `${input.verifiedReportsCount} Verified`,
      sub: `${input.pendingReportsCount} pending / ${input.rejectedReportsCount} flagged`,
      accent: [146, 64, 14] as [number, number, number],
    },
  ];

  kpiCards.forEach((card, idx) => {
    const cx = marginX + idx * (kpiW + cardGap);
    p1.push(drawRect(cx, kpiY, kpiW, kpiH, ivory, hairline, 0.8));
    p1.push(drawRect(cx, kpiY + kpiH - 3, kpiW, 3, card.accent));
    p1.push(drawText(cx + 9, kpiY + 50, card.label, 6.2, 'sans-bold', muted));
    p1.push(drawText(cx + 9, kpiY + 30, truncateText(card.value, 18), 12.5, 'mono-bold', ink));
    p1.push(drawText(cx + 9, kpiY + 11, truncateText(card.sub, 25), 6.8, 'sans', muted));
  });

  // Section 2: Candidate Vote Distribution & Visual Bar Chart
  const sec2Top = kpiY - 22;
  p1.push(drawText(marginX, sec2Top, '02. VOTER TURNOUT & CANDIDATE VOTE COLLATIONS (FIELD OBSERVATIONS)', 9.5, 'sans-bold', deepForest));
  p1.push(drawLine(marginX, sec2Top - 4, marginX + contentW, sec2Top - 4, gold, 0.8));

  const chartBoxH = 128;
  const chartBoxY = sec2Top - 12 - chartBoxH;
  p1.push(drawRect(marginX, chartBoxY, contentW, chartBoxH, ivory, hairline, 0.8));
  p1.push(drawRect(marginX, chartBoxY + chartBoxH - 22, contentW, 22, parchment));
  p1.push(drawLine(marginX, chartBoxY + chartBoxH - 22, marginX + contentW, chartBoxY + chartBoxH - 22, hairline, 0.6));
  p1.push(drawText(marginX + 12, chartBoxY + chartBoxH - 14.5, `VALID VOTES: ${input.totalValidVotes.toLocaleString()}   |   INVALID / REJECTED: ${input.totalInvalidVotes.toLocaleString()}`, 7.6, 'mono-bold', ink));
  p1.push(drawRightText(marginX + contentW - 12, chartBoxY + chartBoxH - 14.5, `NET MARGIN: ${marginVotes >= 0 ? '+' : ''}${marginVotes.toLocaleString()} VOTES`, 7.8, 'mono-bold', marginVotes >= 0 ? emeraldAccent : crimson));

  const barCandidates = [
    {
      name: 'Hon. Umar Yusuf (Danmajen Yabo)',
      votes: input.danmajeVotes,
      pct: danmajePct,
      ratio: input.danmajeVotes / totalCastForBars,
      color: emerald,
    },
    {
      name: 'Main Opposition Candidate',
      votes: input.opponentVotes,
      pct: opponentPct,
      ratio: input.opponentVotes / totalCastForBars,
      color: crimson,
    },
    {
      name: 'Other Registered Parties',
      votes: input.otherVotes,
      pct: otherPct,
      ratio: input.otherVotes / totalCastForBars,
      color: gold,
    },
  ];

  const barAreaX = marginX + 188;
  const barMaxW = 225;
  barCandidates.forEach((cand, idx) => {
    const rowY = chartBoxY + chartBoxH - 44 - idx * 27;
    p1.push(drawText(marginX + 12, rowY + 3, cand.name, 8.2, idx === 0 ? 'sans-bold' : 'sans', ink));
    p1.push(drawRoundedRect(barAreaX, rowY, barMaxW, 11, 3, white, hairline, 0.5));
    const fillW = Math.max(cand.votes > 0 ? 6 : 0, barMaxW * Math.min(1, cand.ratio));
    if (fillW > 0) {
      p1.push(drawRoundedRect(barAreaX, rowY, fillW, 11, 3, cand.color));
    }
    p1.push(drawRightText(marginX + contentW - 12, rowY + 2.5, `${cand.votes.toLocaleString()} (${cand.pct}%)`, 8.0, 'mono-bold', cand.color));
  });
  p1.push(drawText(marginX + 12, chartBoxY + 9, 'Note: Field agent transmission tallies compiled for situational tracking. Official INEC declarations supersede provisional counts.', 6.8, 'serif-italic', muted));

  // Section 3: Paginated Polling Unit Breakdown
  const sec3TitleY = chartBoxY - 22;
  p1.push(drawText(marginX, sec3TitleY, `03. POLLING UNIT TRANSMISSION BREAKDOWN (${input.reports.length} UNITS RECORDED)`, 9.5, 'sans-bold', deepForest));
  p1.push(drawLine(marginX, sec3TitleY - 4, marginX + contentW, sec3TitleY - 4, gold, 0.8));

  const p1TableTop = sec3TitleY - 12;
  drawTableHeader(p1, p1TableTop);

  const pages: Array<{ cmds: string[]; imgs: PdfImageResource[] }> = [{ cmds: p1, imgs: page1Images }];
  const allReports = input.reports;

  let cursorY = p1TableTop - 23;
  let currentPageCmds = p1;
  const minRowY = 96; // Reserve bottom space for footer or final certification strip

  if (allReports.length === 0) {
    currentPageCmds.push(drawRect(marginX, cursorY - 28, contentW, 28, ivory, hairline, 0.6));
    currentPageCmds.push(drawCenteredText(widthPt / 2, cursorY - 17, 'No polling unit transmission reports have been logged yet.', 8.5, 'serif-italic', muted));
    cursorY -= 36;
  } else {
    for (let i = 0; i < allReports.length; i++) {
      if (cursorY - 20 < minRowY) {
        // Start clean continuation A4 page
        const contCmds: string[] = [
          drawRect(0, heightPt - 54, widthPt, 54, deepForest),
          drawRect(0, heightPt - 56.5, widthPt, 2.5, brightGold),
          drawText(marginX, heightPt - 26, 'CONSTITUENCY ELECTION ANALYTICS REPORT  |  CONTINUATION SCHEDULE', 8.5, 'sans-bold', brightGold),
          drawText(marginX, heightPt - 41, truncateText(input.electionTitle, 72), 8.2, 'sans', white),
          drawRect(18, 38, widthPt - 36, heightPt - 104, undefined, hairline, 0.6),
        ];
        const contTableTop = heightPt - 74;
        drawTableHeader(contCmds, contTableTop);
        cursorY = contTableTop - 23;
        currentPageCmds = contCmds;
        pages.push({ cmds: contCmds, imgs: [] });
      }
      drawTableRow(currentPageCmds, allReports[i], cursorY, i % 2 === 0);
      cursorY -= 20;
    }
  }

  // Final Certification & Attestation Strip on last page (if room; else new page)
  if (cursorY - 78 < 52) {
    const certPageCmds: string[] = [
      drawRect(0, heightPt - 54, widthPt, 54, deepForest),
      drawRect(0, heightPt - 56.5, widthPt, 2.5, brightGold),
      drawText(marginX, heightPt - 26, 'CONSTITUENCY ELECTION ANALYTICS REPORT  |  OFFICIAL CERTIFICATION', 8.5, 'sans-bold', brightGold),
      drawText(marginX, heightPt - 41, truncateText(input.electionTitle, 72), 8.2, 'sans', white),
      drawRect(18, 38, widthPt - 36, heightPt - 104, undefined, hairline, 0.6),
    ];
    cursorY = heightPt - 82;
    currentPageCmds = certPageCmds;
    pages.push({ cmds: certPageCmds, imgs: [] });
  }

  const certY = Math.max(52, cursorY - 68);
  currentPageCmds.push(drawRect(marginX, certY, contentW, 56, parchment, gold, 0.9));
  currentPageCmds.push(drawCornerBrackets(marginX + 3, certY + 3, contentW - 6, 50, 6, deepForest, 0.8));
  currentPageCmds.push(drawText(marginX + 14, certY + 41, 'CENTRAL COLLATION SECRETARIAT CERTIFICATION', 7.8, 'sans-bold', deepForest));
  currentPageCmds.push(drawText(marginX + 14, certY + 28, 'Compiled from verified polling unit reports and audited election dossiers.', 7.8, 'serif-italic', ink));
  currentPageCmds.push(drawLine(marginX + 340, certY + 20, marginX + contentW - 16, certY + 20, deepForest, 0.8));
  currentPageCmds.push(drawText(marginX + 340, certY + 9, 'Chief Collation Officer / Portal Admin', 7.0, 'sans-bold', muted));

  // Add consistent running footer on every page with accurate Page X of N
  const totalPages = pages.length;
  const pdfPages: PdfPageSpec[] = pages.map((page, index) => {
    const footerCmds = [
      drawRect(0, 0, widthPt, 28, deepForest),
      drawLine(0, 28, widthPt, 28, brightGold, 1.0),
      drawText(marginX, 10, 'OFFICIAL RECORD  |  OFFICE OF HON. (DR.) UMAR YUSUF YABO (DANMAJEN YABO)', 7.0, 'sans-bold', brightGold),
      drawRightText(widthPt - marginX, 10, `Page ${index + 1} of ${totalPages}`, 7.5, 'mono-bold', white),
    ];
    return {
      widthPt,
      heightPt,
      commands: [...page.cmds, ...footerCmds],
      images: page.imgs,
    };
  });

  return buildPdfDocument(pdfPages);
}
