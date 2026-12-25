// Client-side in-memory authentication state and API utilities.
// Security rule: Session Bearer tokens stay strictly in JS memory (never localStorage or sessionStorage).

export type AdminRole =
  | 'Chief Administrator'
  | 'Content Manager'
  | 'News Editor'
  | 'Projects Manager'
  | 'Translation Manager'
  | 'Analytics Viewer';

export interface AuthenticatedAdminUser {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  status: 'Active' | 'Inactive';
  permissions: string;
  mustChangePassword: boolean;
  hasPassword: boolean;
  isLocked: boolean;
  lockedUntil: number | null;
  lastLoginAt: string | null;
  passwordUpdatedAt: string | null;
  createdAt: string;
  recoveryCodesRemaining: number;
}

export interface AuthStatusResponse {
  defaultAdminEmail: string;
  needsBootstrap: boolean;
  firstLoginPending: boolean;
  isLocked: boolean;
  lockoutRemainingSeconds: number;
  sessionIdleTimeoutMinutes: number;
  rememberSessionDays: number;
  envOverrideActive: boolean;
  serviceUnavailable?: boolean;
  error?: string;
}

export interface SessionInfo {
  rememberMe: boolean;
  expiresAt: number;
  idleTimeoutMs: number;
}

export interface AuthAuditLogItem {
  id: string;
  timestamp: string;
  email: string;
  role: string;
  action: string;
  status: 'SUCCESS' | 'WARNING' | 'BLOCKED';
  ip: string;
  details: string;
}

let inMemoryAuthToken: string | null = null;
let onSessionInvalidatedCallback: ((reason: 'EXPIRED' | 'PASSWORD_CHANGE_REQUIRED' | 'LOGOUT') => void) | null = null;

export function setInMemoryAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getInMemoryAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function registerSessionInvalidationHandler(
  handler: ((reason: 'EXPIRED' | 'PASSWORD_CHANGE_REQUIRED' | 'LOGOUT') => void) | null
): void {
  onSessionInvalidatedCallback = handler;
}

export async function adminFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'DanmajeAdminClient');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin'
  });

  if (res.status === 401) {
    inMemoryAuthToken = null;
    if (onSessionInvalidatedCallback) {
      onSessionInvalidatedCallback('EXPIRED');
    }
  } else if (res.status === 403) {
    try {
      const cloned = res.clone();
      const body = await cloned.json();
      if (body?.code === 'PASSWORD_CHANGE_REQUIRED' && onSessionInvalidatedCallback) {
        onSessionInvalidatedCallback('PASSWORD_CHANGE_REQUIRED');
      }
    } catch {
      // Ignore parse errors on non-JSON 403
    }
  }

  return res;
}

export interface PasswordCheckResult {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  score: number;
  isValid: boolean;
}

export function evaluatePasswordStrength(password: string): PasswordCheckResult {
  const minLength = password.length >= 10;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  const score = [minLength, hasUpper, hasLower, hasNumber, hasSpecial].filter(Boolean).length;
  return {
    minLength,
    hasUpper,
    hasLower,
    hasNumber,
    hasSpecial,
    score,
    isValid: score === 5
  };
}

/**
 * Generates a high-entropy random password using browser Web Crypto API.
 */
export function generateStrongRandomPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_+=';
  const all = upper + lower + digits + symbols;

  const array = new Uint32Array(length);
  window.crypto.getRandomValues(array);

  const chars: string[] = [
    upper[array[0] % upper.length],
    lower[array[1] % lower.length],
    digits[array[2] % digits.length],
    symbols[array[3] % symbols.length]
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[array[i] % all.length]);
  }

  // Fisher-Yates shuffle using Web Crypto
  const shuffleRand = new Uint32Array(chars.length);
  window.crypto.getRandomValues(shuffleRand);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleRand[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

/**
 * Cleans up any legacy insecure credential artifacts stored by older versions.
 */
export function purgeLegacyClientSecrets(): void {
  try {
    localStorage.removeItem('danmaje_admin_master_pwd');
    localStorage.removeItem('danmaje_admin_users');
  } catch {
    // Ignore storage access errors
  }
}
