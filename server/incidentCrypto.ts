import crypto from 'crypto';

/**
 * Authenticated AES-256-GCM encryption for sensitive field incident narratives.
 * Protects confidential security alerts (such as ballot obstruction or intimidation)
 * stored at rest in local snapshots and PostgreSQL.
 */

const ENVELOPE_PREFIX = 'enc:v1:';
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getIncidentEncryptionKey(): Buffer {
  const raw =
    (process.env.INCIDENT_ENCRYPTION_KEY || '').trim() ||
    (process.env.TOTP_ENCRYPTION_KEY || '').trim() ||
    (process.env.SESSION_SECRET || '').trim() ||
    EPHEMERAL_FALLBACK_KEY;
  return crypto.createHash('sha256').update(`danmaje-incident-aes256:${raw}`, 'utf8').digest();
}

export function isEncryptedIncidentText(value?: string | null): boolean {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX);
}

export function encryptIncidentDescription(plainText: string): string {
  const text = String(plainText ?? '');
  if (!text || isEncryptedIncidentText(text)) return text;

  const key = getIncidentEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptIncidentDescription(storedValue?: string | null): {
  text: string;
  encryptedAtRest: boolean;
  decryptOk: boolean;
} {
  const raw = String(storedValue ?? '');
  if (!isEncryptedIncidentText(raw)) {
    return { text: raw, encryptedAtRest: false, decryptOk: true };
  }

  const parts = raw.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    return { text: '[Encrypted incident report — malformed envelope]', encryptedAtRest: true, decryptOk: false };
  }

  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const key = getIncidentEncryptionKey();

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return { text: decrypted, encryptedAtRest: true, decryptOk: true };
  } catch {
    return {
      text: '[Encrypted incident report — unable to decrypt with current server key]',
      encryptedAtRest: true,
      decryptOk: false,
    };
  }
}

export function computeIncidentPayloadHash(params: {
  agentId: string;
  category: string;
  severity: string;
  description: string;
  pollingUnitCode?: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      `${params.agentId}|${params.category}|${params.severity}|${params.pollingUnitCode || ''}|${params.description}`,
      'utf8'
    )
    .digest('hex');
}
