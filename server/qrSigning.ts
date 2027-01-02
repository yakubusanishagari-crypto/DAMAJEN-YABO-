import crypto from 'crypto';

/**
 * Cryptographic HMAC-SHA256 signing & verification for Agent ID Card QR payloads.
 * Ensures field verification scanners can detect altered, fabricated, or expired QR codes
 * while preserving full compatibility with legacy database-bound QR tokens.
 */

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getQrSigningKey(): Buffer {
  const configured =
    (process.env.QR_SIGNING_SECRET || '').trim() ||
    (process.env.SESSION_SECRET || '').trim() ||
    EPHEMERAL_FALLBACK_KEY;
  return crypto.createHash('sha256').update(`danmaje-qr-v1:${configured}`, 'utf8').digest();
}

export interface SignedQrParams {
  agentId: string;
  token: string;
  cardNumber?: string;
  /** Unix epoch seconds. Defaults to 1 year from issuance. */
  exp?: number;
}

export function computeAgentQrSignature(params: SignedQrParams): { sig: string; exp: number } {
  const exp =
    typeof params.exp === 'number' && Number.isFinite(params.exp) && params.exp > 0
      ? Math.floor(params.exp)
      : Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  const canonical = [
    'v1',
    params.agentId.trim(),
    params.token.trim(),
    (params.cardNumber || '').trim(),
    String(exp),
  ].join('|');
  const sig = crypto
    .createHmac('sha256', getQrSigningKey())
    .update(canonical, 'utf8')
    .digest('base64url');
  return { sig, exp };
}

export type QrSignatureVerificationStatus =
  | { state: 'VALID'; exp: number }
  | { state: 'MISSING' }
  | { state: 'EXPIRED'; exp: number }
  | { state: 'INVALID' };

export function verifyAgentQrSignature(params: {
  agentId: string;
  token: string;
  cardNumber?: string;
  sig?: string;
  exp?: string | number;
}): QrSignatureVerificationStatus {
  const providedSig = (params.sig || '').trim();
  const rawExp = params.exp !== undefined ? String(params.exp).trim() : '';

  if (!providedSig && !rawExp) {
    return { state: 'MISSING' };
  }
  if (!providedSig || !rawExp) {
    return { state: 'INVALID' };
  }

  const parsedExp = Number(rawExp);
  if (!Number.isInteger(parsedExp) || parsedExp <= 0) {
    return { state: 'INVALID' };
  }

  const { sig: expectedSig } = computeAgentQrSignature({
    agentId: params.agentId,
    token: params.token,
    cardNumber: params.cardNumber,
    exp: parsedExp,
  });

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    // Also check without cardNumber in case scanner passed bare agentId+token signature
    if (params.cardNumber) {
      const alt = computeAgentQrSignature({
        agentId: params.agentId,
        token: params.token,
        cardNumber: '',
        exp: parsedExp,
      });
      const altBuf = Buffer.from(alt.sig, 'utf8');
      if (a.length !== altBuf.length || !crypto.timingSafeEqual(a, altBuf)) {
        return { state: 'INVALID' };
      }
    } else {
      return { state: 'INVALID' };
    }
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (parsedExp < nowSec) {
    return { state: 'EXPIRED', exp: parsedExp };
  }

  return { state: 'VALID', exp: parsedExp };
}

export function buildSignedQrVerificationQuery(params: {
  agentId: string;
  token: string;
  cardNumber?: string;
  exp?: number;
}): string {
  const { sig, exp } = computeAgentQrSignature(params);
  const qs = new URLSearchParams({
    verify_agent: params.agentId,
    token: params.token,
    exp: String(exp),
    sig,
  });
  return qs.toString();
}
