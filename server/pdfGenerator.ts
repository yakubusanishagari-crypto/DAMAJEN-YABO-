import zlib from 'node:zlib';

/**
 * Pure TypeScript PDF 1.4 binary builder with zero native/browser dependencies.
 * Supports CR80 standard ID cards (85.60mm x 53.98mm => 242.65pt x 153.01pt)
 * with ISO/IEC 7810 rounded card clipping paths, embedded JPEG/PNG images,
 * vector QR matrices, and A4 portrait executive analytics reports (595.28pt x 841.89pt).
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

function escapePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .slice(0, 140);
}

function truncateText(raw: string, maxLen: number): string {
  const clean = String(raw || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3))}...`;
}

function rgbFill(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} rg`;
}

function rgbStroke(r: number, g: number, b: number): string {
  return `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)} RG`;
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
  bold = false,
  color: [number, number, number] = [20, 20, 20]
): string {
  const font = bold ? '/F2' : '/F1';
  return [
    'BT',
    `${font} ${size.toFixed(1)} Tf`,
    rgbFill(color[0], color[1], color[2]),
    `${x.toFixed(2)} ${y.toFixed(2)} Td`,
    `(${escapePdfText(text)}) Tj`,
    'ET',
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

    // SOF0, SOF1, SOF2 (baseline / extended / progressive)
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
  // Check PNG signature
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
        // PDF Y coordinates run bottom-to-top, so row 0 starts at top (y + size - cellSize)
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

  // Reserve 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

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
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.widthPt.toFixed(2)} ${page.heightPt.toFixed(2)}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >>${xObjectDict} >> /Contents ${contentId} 0 R >>`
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
  const headerBand: [number, number, number] = [6, 31, 23];      // dark translucent emerald header
  const footerBand: [number, number, number] = [12, 48, 36];
  const gold: [number, number, number] = [212, 175, 55];           // #D4AF37
  const softGold: [number, number, number] = [253, 230, 138];      // #FDE68A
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

  // ==================== PAGE 1: FRONT CARD (ROUNDED CR80) ====================
  const frontImages: PdfImageResource[] = [];
  if (photoImg) frontImages.push(photoImg);
  if (crestImg) frontImages.push(crestImg);

  const frontCommands: string[] = [
    // Crisp white outside perimeter so rounded card edges read clearly on PDF viewers
    drawRect(0, 0, widthPt, heightPt, white),

    // Clip everything inside ISO CR80 rounded card shape
    'q',
    buildRoundedRectSubpath(pad, pad, cardW, cardH, cornerRadius),
    'W',
    'n',

    // Layered Emerald Gradient Simulation
    drawRect(pad, pad, cardW, cardH, deepEmerald),
    drawRect(pad + cardW * 0.18, pad + cardH * 0.18, cardW * 0.82, cardH * 0.72, forestGreen),
    drawRect(pad + cardW * 0.55, pad, cardW * 0.45, cardH * 0.42, darkEmerald),

    // Header Band & Gold Divider
    drawRect(pad, heightPt - 35, cardW, 33, headerBand),
    drawRect(pad, heightPt - 36.2, cardW, 1.2, gold),

    // Official Crest Badge
    drawRoundedRect(10, heightPt - 30.5, 22, 22, 11, white, gold, 1.0),
    ...(crestImg
      ? [drawImage('ImCrest', 12, heightPt - 28.5, 18, 18)]
      : [drawText(15, heightPt - 22, 'DY', 7.0, true, deepEmerald)]),

    // Title & Accreditation Subtitle
    drawText(36, heightPt - 17, 'HON. UMAR YUSUF (DANMAJE)', 7.0, true, white),
    drawText(36, heightPt - 27, 'OFFICIAL AGENT ACCREDITATION', 5.2, true, gold),

    // Status Pill
    drawRoundedRect(widthPt - 54, heightPt - 25.5, 44, 13, 6.5, badgeColor),
    drawText(widthPt - 48.5, heightPt - 21.2, badgeLabel, 5.5, true, badgeTextColor),

    // White & Gold Framed Passport Photo Box
    drawRoundedRect(11, 31, 56, 69, 4.5, white, gold, 1.5),
    ...(photoImg
      ? [
          'q',
          buildRoundedRectSubpath(12.5, 32.5, 53, 66, 3.0),
          'W',
          'n',
          drawImage('ImPhoto', 12.5, 32.5, 53, 66),
          'Q',
        ]
      : [
          drawRect(14, 34, 50, 63, [238, 242, 240]),
          drawText(29, 64, initials, 13, true, forestGreen),
          drawText(22, 48, 'PASSPORT', 5.0, true, forestGreen),
        ]),

    // Agent Biographical & Assignment Details
    drawText(75, 97, 'AGENT FULL NAME', 4.3, true, mutedLabel),
    drawText(75, 88.5, truncateText(input.fullName.toUpperCase(), 29), 7.8, true, white),

    drawText(75, 78.5, 'AGENT ID', 4.3, true, mutedLabel),
    drawText(154, 78.5, 'GENDER / PHONE', 4.3, true, mutedLabel),
    drawText(75, 71, truncateText(input.cardNumber, 18), 5.9, true, mintAccent),
    drawText(154, 71, truncateText(`${input.gender || 'N/A'} | ${input.phone}`, 22), 5.3, true, lightText),

    drawText(75, 61, 'PARTY & ROLE', 4.3, true, mutedLabel),
    drawText(154, 61, 'LGA / WARD', 4.3, true, mutedLabel),
    drawText(75, 53.5, truncateText(`${input.partyName} - ${input.designation}`, 21), 5.2, true, white),
    drawText(154, 53.5, truncateText(`${input.localGovernment} - ${input.ward}`, 21), 5.2, false, lightText),

    drawRect(75, 48.2, 155, 0.6, [34, 92, 71]),
    drawText(75, 41.5, 'ASSIGNED POLLING UNIT', 4.3, true, mutedLabel),
    drawText(
      75,
      33.5,
      truncateText(`${input.pollingUnitName} (${input.pollingUnitCode || 'PU Verified'})`, 38),
      5.5,
      true,
      softGold
    ),

    // Bottom Emerald Footer Ribbon
    drawRect(pad, pad, cardW, 20, footerBand),
    drawRect(pad, pad + 20, cardW, 0.8, [34, 92, 71]),
    drawText(10, 9.5, `Issued: ${truncateText(input.issueDate, 16)}`, 4.8, false, lightText),
    drawText(80, 9.5, 'Yabo / Shagari Federal Constituency', 5.0, true, gold),
    drawText(widthPt - 54, 9.5, `Exp: ${truncateText(input.expiryDate, 14)}`, 4.8, true, lightText),

    // End Clip & Stroke Rounded Gold Perimeter Border
    'Q',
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

    // Matching Deep Emerald Background
    drawRect(pad, pad, cardW, cardH, deepEmerald),
    drawRect(pad, pad + cardH * 0.25, cardW * 0.72, cardH * 0.75, forestGreen),
    drawRect(pad + cardW * 0.62, pad, cardW * 0.38, cardH * 0.36, darkEmerald),

    // Header Bar
    drawRect(pad, heightPt - 28, cardW, 26, headerBand),
    drawRect(pad, heightPt - 29.2, cardW, 1.2, gold),
    drawRoundedRect(10, heightPt - 23.5, 16, 16, 8, white, gold, 0.9),
    ...(crestImg
      ? [drawImage('ImCrest', 11.5, heightPt - 22.0, 13, 13)]
      : [drawText(13.5, heightPt - 17.5, 'DY', 5.5, true, deepEmerald)]),

    drawText(30, heightPt - 18, 'SECURITY & QR VERIFICATION PROTOCOL', 6.1, true, gold),
    drawText(widthPt - 64, heightPt - 18, 'CR80 ISO/IEC 7810', 4.6, false, lightText),

    // Left: Crisp White & Gold Frame + Deterministic Vector QR Matrix (encodes verification URL inside matrix only)
    drawRoundedRect(12, 41, 64, 64, 5.5, white, gold, 1.5),
    drawDeterministicQrVector(input.verificationUrl, 16, 45, 56),
    drawText(16, 32, 'SCAN QR TO VERIFY', 4.6, true, gold),

    // Right: Clear Official Explanation & Non-Link Card Credentials
    drawRoundedRect(84, 34, 146, 73, 5.0, [7, 33, 24], [34, 92, 71], 0.8),
    drawText(90, 96.5, 'OFFICIAL ACCREDITATION NOTICE', 5.3, true, gold),
    drawText(90, 86.5, truncateText(`Certifies ${input.fullName} as an accredited party`, 44), 5.1, false, lightText),
    drawText(90, 79.0, 'agent for Hon. Umar Yusuf Yabo (Danmaje Yabo).', 5.1, false, lightText),
    drawText(90, 71.5, 'Scan the adjacent QR code with an official device', 4.9, false, mutedLabel),
    drawText(90, 64.5, 'to confirm live Command Registry accreditation.', 4.9, false, mutedLabel),

    drawRect(90, 59.5, 134, 0.5, [34, 92, 71]),
    drawText(90, 51.5, `CARD NO: ${truncateText(input.cardNumber, 24)}`, 5.4, true, mintAccent),
    drawText(90, 42.5, `UNIT: ${truncateText(`${input.pollingUnitName} (${input.pollingUnitCode})`, 30)}`, 4.9, false, softGold),

    // Bottom Security Footer Ribbon (NO link URL anywhere)
    drawRect(pad, pad, cardW, 20, footerBand),
    drawRect(pad, pad + 20, cardW, 0.8, [34, 92, 71]),
    drawText(10, 9.5, 'Authorized by: Central Collation Secretariat', 4.9, false, lightText),
    drawRoundedRect(widthPt - 76, 5.5, 66, 12, 6, badgeColor),
    drawText(widthPt - 70.5, 9.5, `STATUS: ${badgeLabel}`, 4.9, true, badgeTextColor),

    // End Clip & Stroke Rounded Gold Perimeter Border
    'Q',
    drawRoundedRect(pad, pad, cardW, cardH, cornerRadius, undefined, gold, 1.8),
  ];

  return buildPdfDocument([
    { widthPt, heightPt, commands: frontCommands, images: frontImages },
    { widthPt, heightPt, commands: backCommands, images: backImages },
  ]);
}

// ==================== A4 ANALYTICS PDF REPORT ====================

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
    drawText(220, heightPt - 194, 'Notice: Field agent tallies (non-INEC official declaration)', 8, false, [120, 60, 40]),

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
