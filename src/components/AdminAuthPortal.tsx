import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Lock,
  Mail,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  ArrowLeft,
  RefreshCw,
  Copy,
  Check,
  Download,
  X,
  Clock,
  LogOut
} from 'lucide-react';
import {
  AuthenticatedAdminUser,
  AuthStatusResponse,
  SessionInfo,
  evaluatePasswordStrength,
  generateStrongRandomPassword,
  purgeLegacyClientSecrets,
  setInMemoryAuthToken
} from '../utils/adminAuth';
import { applySupabaseBackendSession, signOutSupabaseClient } from '../utils/supabaseStorageClient';

export type AuthView =
  | 'loading'
  | 'bootstrap'
  | 'login'
  | 'totp'
  | 'force_change'
  | 'recovery_codes'
  | 'reset';

interface Props {
  initialNotice?: string | null;
  onAuthenticated: (
    user: AuthenticatedAdminUser,
    token: string,
    sessionInfo: SessionInfo
  ) => void;
  onClose: () => void;
}

export const AdminAuthPortal: React.FC<Props> = ({
  initialNotice,
  onAuthenticated,
  onClose
}) => {
  const [view, setView] = useState<AuthView>('loading');
  const [statusData, setStatusData] = useState<AuthStatusResponse | null>(null);

  // Login form state — email defaults to yakubusanishagari@gmail.com, password ALWAYS starts empty
  const [email, setEmail] = useState('yakubusanishagari@gmail.com');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);

  // First-run bootstrap state (only when ADMIN_INITIAL_PASSWORD env var is unset and no hash exists)
  const [bootstrapPassword, setBootstrapPassword] = useState('');
  const [bootstrapConfirm, setBootstrapConfirm] = useState('');
  const [showBootstrapPwd, setShowBootstrapPwd] = useState(false);
  const [bootstrapSavedConfirmed, setBootstrapSavedConfirmed] = useState(false);
  const [copiedGenerated, setCopiedGenerated] = useState(false);

  // Mandatory Credential Update state
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [pendingUser, setPendingUser] = useState<AuthenticatedAdminUser | null>(null);
  const [pendingSessionInfo, setPendingSessionInfo] = useState<SessionInfo | null>(null);
  const [updateEmail, setUpdateEmail] = useState('yakubusanishagari@gmail.com');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  // Recovery codes after mandatory password update
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Password reset state
  const [resetEmail, setResetEmail] = useState('yakubusanishagari@gmail.com');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPwd, setResetNewPwd] = useState('');
  const [resetConfirmPwd, setResetConfirmPwd] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);

  // TOTP 2FA challenge state
  const [totpChallengeToken, setTotpChallengeToken] = useState<string | null>(null);
  const [totpEmail, setTotpEmail] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [useRecoveryDuringTotp, setUseRecoveryDuringTotp] = useState(false);
  const [totpRecoveryCode, setTotpRecoveryCode] = useState('');
  const [resetTotpOnRecovery, setResetTotpOnRecovery] = useState(false);
  const [totpKeyMismatchNotice, setTotpKeyMismatchNotice] = useState<string | null>(null);

  // UI feedback & security countdowns
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState(initialNotice || '');
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const onAuthenticatedRef = React.useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  const safeParseJson = async (res: Response): Promise<any> => {
    try {
      return await res.json();
    } catch {
      return {};
    }
  };

  // Initialize & check existing server session or first-run status
  useEffect(() => {
    purgeLegacyClientSecrets();
    let cancelled = false;

    async function checkAuthBootstrap() {
      try {
        const [statusRes, sessionRes] = await Promise.all([
          fetch('/api/admin/auth/status', { credentials: 'same-origin', cache: 'no-store' }),
          fetch('/api/admin/auth/session', { credentials: 'same-origin', cache: 'no-store' })
        ]);

        if (cancelled) return;

        let parsedStatus: AuthStatusResponse | null = null;
        if (statusRes.ok) {
          parsedStatus = await safeParseJson(statusRes);
          setStatusData(parsedStatus);
          if (parsedStatus?.defaultAdminEmail) {
            setEmail(parsedStatus.defaultAdminEmail);
            setUpdateEmail(parsedStatus.defaultAdminEmail);
            setResetEmail(parsedStatus.defaultAdminEmail);
          }
          if (parsedStatus?.lockoutRemainingSeconds && parsedStatus.lockoutRemainingSeconds > 0) {
            setLockoutSeconds(parsedStatus.lockoutRemainingSeconds);
          }
        } else {
          const errPayload = await safeParseJson(statusRes);
          setErrorMsg(
            errPayload?.error ||
              'Authentication service is temporarily unavailable. Please verify server configuration and retry.'
          );
          setView('login');
          return;
        }

        if (sessionRes.ok) {
          const ses = await safeParseJson(sessionRes);
          if (ses?.authenticated && ses?.token && ses?.user) {
            setInMemoryAuthToken(ses.token);
            void applySupabaseBackendSession(ses.supabaseSession);
            if (ses.requiresPasswordChange) {
              setPendingToken(ses.token);
              setPendingUser(ses.user);
              setPendingSessionInfo(ses.sessionInfo);
              setUpdateEmail(ses.user.email || parsedStatus?.defaultAdminEmail || 'yakubusanishagari@gmail.com');
              setView('force_change');
              return;
            }
            onAuthenticatedRef.current(ses.user, ses.token, ses.sessionInfo);
            return;
          }
        }

        if (parsedStatus?.serviceUnavailable) {
          setErrorMsg(
            parsedStatus.error ||
              'Authentication database is temporarily unavailable. Please retry in a moment.'
          );
          setView('login');
        } else if (parsedStatus?.needsBootstrap) {
          setView('bootstrap');
        } else {
          setView('login');
        }
      } catch {
        if (!cancelled) {
          setErrorMsg('Unable to reach authentication service. Please refresh and try again.');
          setView('login');
        }
      }
    }

    checkAuthBootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  // Countdown timer for temporary account lockout / rate-limit wait
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds(prev => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // ==================== HANDLERS ====================

  const handleGenerateInitialPassword = () => {
    const generated = generateStrongRandomPassword(16);
    setBootstrapPassword(generated);
    setBootstrapConfirm(generated);
    setShowBootstrapPwd(true);
    setBootstrapSavedConfirmed(false);
    setCopiedGenerated(false);
    setErrorMsg('');
  };

  const handleCopyBootstrapPassword = () => {
    if (!bootstrapPassword) return;
    navigator.clipboard.writeText(bootstrapPassword);
    setCopiedGenerated(true);
    setTimeout(() => setCopiedGenerated(false), 2500);
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const strength = evaluatePasswordStrength(bootstrapPassword);
    if (!strength.isValid) {
      setErrorMsg('Initial password must be at least 10 characters and include uppercase, lowercase, number, and symbol.');
      return;
    }
    if (bootstrapPassword !== bootstrapConfirm) {
      setErrorMsg('Initial password and confirmation do not match.');
      return;
    }
    if (!bootstrapSavedConfirmed) {
      setErrorMsg('Please confirm that you have copied or stored your initial password before continuing.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DanmajeAdminClient' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          initialPassword: bootstrapPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to initialize administrator credentials.');
        return;
      }

      // Clear bootstrap secrets from component memory, keep password empty on login screen
      setBootstrapPassword('');
      setBootstrapConfirm('');
      setPassword('');
      setSuccessMsg('Initial secure password configured. Sign in below to proceed to the mandatory password change.');
      setView('login');
    } catch {
      setErrorMsg('Network error during account initialization.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutSeconds > 0) return;
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DanmajeAdminClient' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
          rememberMe
        })
      });
      const data = await safeParseJson(res);

      if (!res.ok) {
        if (data.lockoutRemainingSeconds) {
          setLockoutSeconds(data.lockoutRemainingSeconds);
        } else if (data.retryAfterSeconds) {
          setLockoutSeconds(data.retryAfterSeconds);
        }
        setErrorMsg(data.error || `Authentication failed (HTTP ${res.status}).`);
        setPassword('');
        return;
      }

      if (data.requiresTotp && data.totpChallengeToken) {
        setPassword('');
        setTotpChallengeToken(data.totpChallengeToken);
        setTotpEmail(data.user?.email || email.trim().toLowerCase());
        setTotpCode('');
        setTotpRecoveryCode('');
        if (data.totpKeyUnreadable) {
          const diag = data.totpKeyDiagnostics;
          const fpNote =
            diag?.expectedFingerprint || diag?.currentFingerprint
              ? ` (Enrolled: ${diag.expectedSource || 'unknown'} fp:${diag.expectedFingerprint || 'n/a'} · Current server: ${diag.currentSource || 'UNSET'} fp:${diag.currentFingerprint || 'n/a'})`
              : '';
          setUseRecoveryDuringTotp(true);
          setResetTotpOnRecovery(true);
          setTotpKeyMismatchNotice(
            `${data.totpKeyNotice || 'The server encryption key on this deployment does not match the key used when your authenticator was enrolled.'}${fpNote}`
          );
          setSuccessMsg('');
        } else {
          setUseRecoveryDuringTotp(false);
          setResetTotpOnRecovery(false);
          setTotpKeyMismatchNotice(null);
          setSuccessMsg('Password verified. Enter the 6-digit code from your authenticator app.');
        }
        setView('totp');
        return;
      }

      if (!data.token || !data.user) {
        setErrorMsg('Unexpected response from authentication server. Please try again.');
        return;
      }

      // Clear plaintext password from input state immediately
      setPassword('');
      setInMemoryAuthToken(data.token);
      void applySupabaseBackendSession(data.supabaseSession);

      if (data.requiresPasswordChange) {
        setPendingToken(data.token);
        setPendingUser(data.user);
        setPendingSessionInfo(data.sessionInfo);
        setUpdateEmail(data.user?.email || email.trim().toLowerCase());
        setNewPassword('');
        setConfirmPassword('');
        setSuccessMsg('Initial password verified. Create a permanent strong password to unlock the dashboard.');
        setView('force_change');
        return;
      }

      onAuthenticatedRef.current(data.user, data.token, data.sessionInfo);
    } catch {
      setErrorMsg('Unable to connect to authentication server. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpChallengeToken) {
      setView('login');
      return;
    }

    if (useRecoveryDuringTotp) {
      const cleanRecovery = totpRecoveryCode.trim().toUpperCase();
      if (!cleanRecovery) {
        setErrorMsg('Enter one of your single-use backup recovery codes.');
        return;
      }
      setErrorMsg('');
      setSuccessMsg('');
      setSubmitting(true);
      try {
        const res = await fetch('/api/admin/auth/verify-recovery-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DanmajeAdminClient' },
          credentials: 'same-origin',
          cache: 'no-store',
          body: JSON.stringify({
            totpChallengeToken,
            recoveryCode: cleanRecovery,
            resetTotp: resetTotpOnRecovery,
          }),
        });
        const data = await safeParseJson(res);
        if (!res.ok) {
          if (data.retryAfterSeconds) {
            setLockoutSeconds(data.retryAfterSeconds);
          } else if (data.lockoutRemainingSeconds) {
            setLockoutSeconds(data.lockoutRemainingSeconds);
          }
          setErrorMsg(data.error || 'Recovery code verification failed.');
          setTotpRecoveryCode('');
          return;
        }
        if (!data.token || !data.user) {
          setErrorMsg('Unexpected verification response. Please sign in again.');
          return;
        }
        setTotpChallengeToken(null);
        setTotpRecoveryCode('');
        setUseRecoveryDuringTotp(false);
        setResetTotpOnRecovery(false);
        setInMemoryAuthToken(data.token);
        void applySupabaseBackendSession(data.supabaseSession);
        onAuthenticatedRef.current(data.user, data.token, data.sessionInfo);
      } catch {
        setErrorMsg('Unable to reach authentication server. Please try again.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanCode = totpCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setErrorMsg('Enter a valid 6-digit verification code from your authenticator app.');
      return;
    }
    setErrorMsg('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth/verify-totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DanmajeAdminClient' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({
          totpChallengeToken,
          code: cleanCode
        })
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        if (data.retryAfterSeconds) {
          setLockoutSeconds(data.retryAfterSeconds);
        }
        if (
          data.code === 'DECRYPTION_FAILED' ||
          data.code === 'MISSING_KEY' ||
          data.code === 'INVALID_KEY'
        ) {
          const diag = data.totpKeyDiagnostics;
          const fpNote =
            diag?.expectedFingerprint || diag?.currentFingerprint
              ? ` (Enrolled: ${diag.expectedSource || 'unknown'} fp:${diag.expectedFingerprint || 'n/a'} · Current server: ${diag.currentSource || 'UNSET'} fp:${diag.currentFingerprint || 'n/a'})`
              : '';
          setUseRecoveryDuringTotp(true);
          setResetTotpOnRecovery(true);
          setTotpKeyMismatchNotice(`${data.error || 'Authenticator key could not be decrypted with this deployment’s encryption key.'}${fpNote}`);
        }
        setErrorMsg(data.error || 'Authenticator verification failed.');
        setTotpCode('');
        return;
      }
      if (!data.token || !data.user) {
        setErrorMsg('Unexpected verification response. Please sign in again.');
        return;
      }
      setTotpChallengeToken(null);
      setTotpCode('');
      setInMemoryAuthToken(data.token);
      void applySupabaseBackendSession(data.supabaseSession);
      onAuthenticatedRef.current(data.user, data.token, data.sessionInfo);
    } catch {
      setErrorMsg('Unable to reach authentication server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForceChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const strength = evaluatePasswordStrength(newPassword);
    if (!strength.isValid) {
      setErrorMsg('New password does not meet all security requirements.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth/complete-first-login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'DanmajeAdminClient',
          ...(pendingToken ? { Authorization: `Bearer ${pendingToken}` } : {})
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          newPassword,
          confirmPassword,
          newEmail: updateEmail.trim().toLowerCase()
        })
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMsg(data.error || 'Unable to complete credential update.');
        return;
      }

      setNewPassword('');
      setConfirmPassword('');
      setInMemoryAuthToken(data.token);
      void applySupabaseBackendSession(data.supabaseSession);
      setPendingToken(data.token);
      setPendingUser(data.user);
      setPendingSessionInfo(data.sessionInfo);
      setRecoveryCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : []);

      if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
        setSuccessMsg('Credentials updated. Save your one-time backup recovery codes before entering the dashboard.');
        setView('recovery_codes');
      } else {
        onAuthenticated(data.user, data.token, data.sessionInfo);
      }
    } catch {
      setErrorMsg('Network error updating credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAbortForceChange = async () => {
    try {
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        headers: {
          'X-Requested-With': 'DanmajeAdminClient',
          ...(pendingToken ? { Authorization: `Bearer ${pendingToken}` } : {})
        },
        credentials: 'same-origin'
      });
    } catch {
      // Ignore logout network error
    }
    void signOutSupabaseClient();
    setInMemoryAuthToken(null);
    setPendingToken(null);
    setPendingUser(null);
    setNewPassword('');
    setConfirmPassword('');
    setPassword('');
    setErrorMsg('');
    setSuccessMsg('Signed out. Dashboard remains protected until credential update is completed.');
    setView('login');
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const strength = evaluatePasswordStrength(resetNewPwd);
    if (!strength.isValid) {
      setErrorMsg('New password does not meet all security requirements.');
      return;
    }
    if (resetNewPwd !== resetConfirmPwd) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DanmajeAdminClient' },
        credentials: 'same-origin',
        body: JSON.stringify({
          email: resetEmail.trim().toLowerCase(),
          recoveryCode: resetCode.trim(),
          newPassword: resetNewPwd,
          confirmPassword: resetConfirmPwd
        })
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.lockoutRemainingSeconds) {
          setLockoutSeconds(data.lockoutRemainingSeconds);
        }
        setErrorMsg(data.error || 'Password reset verification failed.');
        return;
      }

      setEmail(resetEmail.trim().toLowerCase());
      setResetCode('');
      setResetNewPwd('');
      setResetConfirmPwd('');
      setPassword('');
      setSuccessMsg('Password reset complete. Sign in with your new password.');
      setView('login');
    } catch {
      setErrorMsg('Network error during password reset.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecoveryCodes = () => {
    if (recoveryCodes.length === 0) return;
    navigator.clipboard.writeText(recoveryCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(() => setCopiedCodes(false), 2500);
  };

  const handleDownloadRecoveryCodes = () => {
    if (recoveryCodes.length === 0) return;
    const content = [
      'OFFICE OF HON. UMAR YUSUF (DANMAJEN YABO)',
      'ADMINISTRATOR BACKUP RECOVERY CODES',
      `Account: ${pendingUser?.email || updateEmail}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each recovery code can be used ONCE to reset your administrator password:',
      ...recoveryCodes.map((c, idx) => `${idx + 1}. ${c}`),
      '',
      'Store this document offline in a secure location.'
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `danmaje-admin-recovery-codes-${new Date().toISOString().split('T')[0]}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const renderStrengthChecklist = (pwd: string) => {
    const check = evaluatePasswordStrength(pwd);
    const bars = [1, 2, 3, 4, 5];
    return (
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-stone-600">Password strength</span>
          <span
            className={`font-semibold tabular-nums ${
              check.score <= 2
                ? 'text-rose-700'
                : check.score <= 4
                ? 'text-amber-700'
                : 'text-emerald-700'
            }`}
          >
            {check.score <= 2 ? 'Weak' : check.score <= 4 ? 'Moderate' : 'Strong'} ({check.score}/5)
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {bars.map(n => (
            <div
              key={n}
              className={`h-1.5 rounded-full transition-colors ${
                check.score >= n
                  ? check.score <= 2
                    ? 'bg-rose-500'
                    : check.score <= 4
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
                  : 'bg-stone-200'
              }`}
            />
          ))}
        </div>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-stone-600">
          <li className={`flex items-center gap-1.5 ${check.minLength ? 'text-emerald-700 font-medium' : ''}`}>
            <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${check.minLength ? 'text-emerald-600' : 'text-stone-300'}`} />
            <span>10+ characters</span>
          </li>
          <li className={`flex items-center gap-1.5 ${check.hasUpper ? 'text-emerald-700 font-medium' : ''}`}>
            <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${check.hasUpper ? 'text-emerald-600' : 'text-stone-300'}`} />
            <span>Uppercase letter (A-Z)</span>
          </li>
          <li className={`flex items-center gap-1.5 ${check.hasLower ? 'text-emerald-700 font-medium' : ''}`}>
            <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${check.hasLower ? 'text-emerald-600' : 'text-stone-300'}`} />
            <span>Lowercase letter (a-z)</span>
          </li>
          <li className={`flex items-center gap-1.5 ${check.hasNumber ? 'text-emerald-700 font-medium' : ''}`}>
            <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${check.hasNumber ? 'text-emerald-600' : 'text-stone-300'}`} />
            <span>Number (0-9)</span>
          </li>
          <li className={`flex items-center gap-1.5 sm:col-span-2 ${check.hasSpecial ? 'text-emerald-700 font-medium' : ''}`}>
            <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${check.hasSpecial ? 'text-emerald-600' : 'text-stone-300'}`} />
            <span>Special character (!@#$%^&*)</span>
          </li>
        </ul>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-gradient-to-br from-[#061B14] via-[#0B2E22] to-[#051610] overflow-y-auto flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl bg-white rounded-3xl border border-[#C6A15B]/30 shadow-[0_30px_80px_-15px_rgba(0,0,0,0.65)] overflow-hidden my-auto">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#C6A15B] via-[#E8CC88] to-[#C6A15B]" />
        <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left Institutional Context Column */}
        <div className="lg:col-span-5 bg-gradient-to-b from-[#0D3327] via-[#0A291F] to-[#071E17] text-white p-7 sm:p-9 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#C6A15B]/25">
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#072118] border border-[#C6A15B]/60 p-1.5 flex items-center justify-center shadow-lg ring-2 ring-[#C6A15B]/15">
                  <img src="/official_logo.png" alt="Official Constituency Crest" className="w-full h-full object-contain" />
                </div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/80 border border-[#C6A15B]/30 text-[10px] font-semibold tracking-wider uppercase text-[#E8CC88]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Verified Gateway
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A15B] cursor-pointer"
                aria-label="Return to Public Portal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#DFC07C] tracking-wide">
                10th National Assembly · Yabo/Shagari Constituency
              </div>
              <h1 className="font-['Manrope'] text-2xl sm:text-[26px] font-bold tracking-tight text-white leading-snug" style={{ textWrap: 'balance' }}>
                Executive Administration Portal
              </h1>
              <p className="text-sm text-emerald-100/85 leading-relaxed">
                Office of Hon. Umar Yusuf (Danmajen Yabo). Protected workspace for constituency projects, empowerment applications, legislative records, and media.
              </p>
            </div>
          </div>

          <div className="pt-8 mt-8 border-t border-white/10 space-y-3 text-xs text-emerald-100/85">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#DFC07C] shrink-0 mt-0.5" />
              <span>Salted cryptographic password hashing &amp; server-verified sessions</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-[#DFC07C] shrink-0 mt-0.5" />
              <span>Automatic inactivity expiration &amp; temporary lockout after 5 failed attempts</span>
            </div>
            <div className="flex items-start gap-2.5">
              <KeyRound className="w-4 h-4 text-[#DFC07C] shrink-0 mt-0.5" />
              <span>Role-based access controls &amp; offline backup recovery codes</span>
            </div>
          </div>
        </div>

        {/* Right Authentication Form Column */}
        <div className="lg:col-span-7 bg-white p-5 sm:p-8 flex flex-col justify-center relative min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="hidden lg:flex absolute top-5 right-5 min-w-[40px] min-h-[40px] items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E] cursor-pointer"
            title="Return to Public Portal"
            aria-label="Close Admin Portal"
          >
            <X className="w-5 h-5" />
          </button>

          {/* LOADING STATE */}
          {view === 'loading' && (
            <div className="py-8 space-y-4">
              <div className="h-6 w-48 bg-stone-200 rounded animate-pulse" />
              <div className="h-4 w-72 bg-stone-100 rounded animate-pulse" />
              <div className="space-y-3 pt-4">
                <div className="h-11 w-full bg-stone-100 rounded-xl animate-pulse" />
                <div className="h-11 w-full bg-stone-100 rounded-xl animate-pulse" />
                <div className="h-11 w-full bg-stone-200 rounded-xl animate-pulse" />
              </div>
            </div>
          )}

          {/* FEEDBACK ALERTS */}
          {view !== 'loading' && (errorMsg || successMsg || lockoutSeconds > 0) && (
            <div className="mb-5 space-y-2.5">
              {lockoutSeconds > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 font-medium">
                    <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>Temporary security cooldown active.</span>
                  </div>
                  <span className="font-mono font-bold tabular-nums text-amber-950">
                    {formatTimer(lockoutSeconds)}
                  </span>
                </div>
              )}

              {errorMsg && (
                <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="font-medium leading-relaxed">{errorMsg}</span>
                </div>
              )}

              {successMsg && (
                <div role="status" className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span className="font-medium leading-relaxed">{successMsg}</span>
                </div>
              )}
            </div>
          )}

          {/* VIEW 1: FIRST-RUN BOOTSTRAP (Only when ADMIN_INITIAL_PASSWORD env var is unset and no hash exists) */}
          {view === 'bootstrap' && (
            <form onSubmit={handleBootstrapSubmit} className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-emerald-800">First-Run Setup · Step 1 of 2</span>
                <h2 className="font-['Manrope'] text-xl sm:text-2xl font-bold text-[#103C2E]">
                  Initialize Administrator Access
                </h2>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Set or generate a one-time initial password for the default administrator account. After saving, sign in with this initial password to create your permanent credential.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="bootstrap-email" className="block text-xs font-semibold text-stone-700">
                  Default Administrator Username
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="bootstrap-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-300 rounded-xl text-sm text-stone-900 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="bootstrap-password" className="block text-xs font-semibold text-stone-700">
                    Initial Secure Password
                  </label>
                  <button
                    type="button"
                    onClick={handleGenerateInitialPassword}
                    className="text-xs font-semibold text-[#103C2E] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Generate Random Password</span>
                  </button>
                </div>

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="bootstrap-password"
                      type={showBootstrapPwd ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      placeholder="Enter or generate initial password"
                      value={bootstrapPassword}
                      onChange={(e) => setBootstrapPassword(e.target.value)}
                      className="w-full pl-10 pr-11 py-2.5 bg-white border border-stone-300 rounded-xl text-sm font-mono text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBootstrapPwd(!showBootstrapPwd)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-500 hover:text-stone-900 cursor-pointer"
                      aria-label={showBootstrapPwd ? 'Hide password' : 'Show password'}
                    >
                      {showBootstrapPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {bootstrapPassword && (
                    <button
                      type="button"
                      onClick={handleCopyBootstrapPassword}
                      className="px-3 py-2 bg-stone-100 hover:bg-stone-200 border border-stone-300 rounded-xl text-xs font-semibold text-stone-800 flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedGenerated ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                      <span>{copiedGenerated ? 'Copied' : 'Copy'}</span>
                    </button>
                  )}
                </div>

                {bootstrapPassword && renderStrengthChecklist(bootstrapPassword)}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="bootstrap-confirm" className="block text-xs font-semibold text-stone-700">
                  Confirm Initial Password
                </label>
                <input
                  id="bootstrap-confirm"
                  type={showBootstrapPwd ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  placeholder="Re-enter initial password"
                  value={bootstrapConfirm}
                  onChange={(e) => setBootstrapConfirm(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-stone-300 rounded-xl text-sm font-mono text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                />
              </div>

              <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={bootstrapSavedConfirmed}
                  onChange={(e) => setBootstrapSavedConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-stone-300 text-[#103C2E] focus:ring-[#103C2E]"
                />
                <span className="text-xs text-stone-600 leading-relaxed">
                  I have copied and safely noted this initial password so I can sign in and complete the mandatory password update.
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white font-semibold py-3 px-4 rounded-xl text-sm transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Securing Account...</span>
                  </>
                ) : (
                  <span>Initialize Administrator & Continue to Sign In</span>
                )}
              </button>
            </form>
          )}

          {/* VIEW 2: STANDARD ADMIN LOGIN */}
          {view === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-emerald-800">
                  {statusData?.firstLoginPending ? 'First Login Verification Required' : 'Authorized Personnel Only'}
                </span>
                <h2 className="font-['Manrope'] text-xl sm:text-2xl font-bold text-[#103C2E]">
                  Sign in to Admin Portal
                </h2>
                <p className="text-xs text-stone-600">
                  {statusData?.firstLoginPending
                    ? 'Enter your initial secure password. You will be prompted to set a new password immediately after sign-in.'
                    : 'Enter your authorized administrator credentials to manage constituency operations.'}
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="admin-login-email" className="block text-xs font-semibold text-stone-700">
                  Administrator Email / Username
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-login-email"
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="yakubusanishagari@gmail.com"
                    className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-300 rounded-xl text-sm text-stone-900 font-medium focus:outline-none focus:bg-white focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="admin-login-password" className="block text-xs font-semibold text-stone-700">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg('');
                      setSuccessMsg('');
                      setResetEmail(email || 'yakubusanishagari@gmail.com');
                      setView('reset');
                    }}
                    className="text-xs font-semibold text-[#103C2E] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>

                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="admin-login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="Enter administrator password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                    onKeyDown={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                    className="w-full min-h-[46px] pl-10 pr-12 py-2.5 bg-white border border-stone-300 rounded-xl text-sm text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-500 hover:text-stone-900 cursor-pointer rounded-lg hover:bg-stone-100 transition"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {capsLockOn && (
                  <p className="text-[11px] font-medium text-amber-700 flex items-center gap-1 pt-0.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Caps Lock is currently on. Passwords are case-sensitive.</span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded border-stone-300 text-[#103C2E] focus:ring-[#103C2E]"
                  />
                  <span className="text-xs font-medium text-stone-700">Remember this browser (7 days)</span>
                </label>
                <span className="text-[11px] text-stone-500 tabular-nums">
                  Idle limit: {rememberMe ? '24h' : `${statusData?.sessionIdleTimeoutMinutes || 30}m`}
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting || lockoutSeconds > 0}
                className="w-full min-h-[48px] bg-gradient-to-r from-[#103C2E] via-[#0D3327] to-[#103C2E] hover:from-[#09291F] hover:to-[#09291F] disabled:opacity-60 text-white font-semibold py-3 px-4 rounded-xl text-sm shadow-md hover:shadow-lg transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Verifying Credentials...</span>
                  </>
                ) : lockoutSeconds > 0 ? (
                  <span>Account Locked ({formatTimer(lockoutSeconds)})</span>
                ) : (
                  <>
                    <Lock className="w-4 h-4 text-[#DFC07C]" />
                    <span>Sign In to Dashboard</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-stone-500 text-center pt-1">
                All sign-in attempts and administrative actions are audited on the server.
              </p>
            </form>
          )}

          {/* VIEW 2B: TWO-FACTOR AUTHENTICATION (TOTP) CHALLENGE */}
          {view === 'totp' && (
            <form onSubmit={handleTotpSubmit} className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setTotpChallengeToken(null);
                    setTotpCode('');
                    setTotpRecoveryCode('');
                    setUseRecoveryDuringTotp(false);
                    setResetTotpOnRecovery(false);
                    setTotpKeyMismatchNotice(null);
                    setErrorMsg('');
                    setSuccessMsg('');
                    setView('login');
                  }}
                  className="text-xs font-semibold text-stone-600 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Sign In</span>
                </button>
                <span className="text-xs font-medium text-emerald-800">Step 2 of 2</span>
              </div>

              <div className="space-y-1">
                <h2 className="font-['Manrope'] text-xl sm:text-2xl font-bold text-[#103C2E]">
                  {useRecoveryDuringTotp ? 'Single-Use Recovery Code' : 'Authenticator Verification'}
                </h2>
                <p className="text-xs text-stone-600 leading-relaxed">
                  {useRecoveryDuringTotp ? (
                    <>
                      Enter one of your unused backup recovery codes for <strong className="text-stone-900">{totpEmail}</strong>. Each code can only be used once.
                    </>
                  ) : (
                    <>
                      Enter the 6-digit one-time code from your authenticator app for <strong className="text-stone-900">{totpEmail}</strong>.
                    </>
                  )}
                </p>
              </div>

              {totpKeyMismatchNotice && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 leading-relaxed space-y-1">
                  <div className="font-bold">Deployment Encryption Key Mismatch</div>
                  <p>{totpKeyMismatchNotice}</p>
                </div>
              )}

              {!useRecoveryDuringTotp ? (
                <div className="space-y-1.5">
                  <label htmlFor="admin-totp-code" className="block text-xs font-semibold text-stone-700">
                    6-Digit Verification Code
                  </label>
                  <input
                    id="admin-totp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    autoFocus
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full min-h-[52px] px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-center text-2xl font-mono font-bold tracking-[0.4em] text-[#103C2E] tabular-nums focus:outline-none focus:bg-white focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label htmlFor="admin-totp-recovery-code" className="block text-xs font-semibold text-stone-700">
                      Backup Recovery Code
                    </label>
                    <input
                      id="admin-totp-recovery-code"
                      type="text"
                      autoComplete="off"
                      required
                      autoFocus
                      placeholder="DMY-XXXX-XXXX"
                      value={totpRecoveryCode}
                      onChange={(e) => setTotpRecoveryCode(e.target.value.toUpperCase())}
                      className="w-full min-h-[48px] px-4 py-3 bg-stone-50 border border-stone-300 rounded-xl text-center text-base font-mono font-bold tracking-[0.15em] text-[#103C2E] uppercase focus:outline-none focus:bg-white focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                    />
                  </div>
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={resetTotpOnRecovery}
                      onChange={(e) => setResetTotpOnRecovery(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-amber-400 text-[#103C2E] focus:ring-[#103C2E]"
                    />
                    <span className="text-[11px] text-amber-950 leading-relaxed">
                      Reset my unreadable authenticator enrollment after sign-in so I can re-enroll Google Authenticator and receive fresh recovery codes.
                    </span>
                  </label>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  lockoutSeconds > 0 ||
                  (useRecoveryDuringTotp ? !totpRecoveryCode.trim() : totpCode.length !== 6)
                }
                className="w-full min-h-[48px] bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white font-semibold py-3 px-4 rounded-xl text-sm transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>{useRecoveryDuringTotp ? 'Verifying Recovery Code...' : 'Verifying Code...'}</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4 text-[#DFC07C]" />
                    <span>
                      {useRecoveryDuringTotp ? 'Verify Recovery Code & Enter' : 'Verify & Enter Dashboard'}
                    </span>
                  </>
                )}
              </button>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryDuringTotp(prev => !prev);
                    setErrorMsg('');
                    setSuccessMsg('');
                  }}
                  className="text-xs font-semibold text-[#103C2E] hover:underline cursor-pointer"
                >
                  {useRecoveryDuringTotp
                    ? 'Use 6-digit Google Authenticator code instead'
                    : 'Can’t access authenticator? Use a single-use recovery code'}
                </button>
              </div>

              <p className="text-[11px] text-stone-500 text-center">
                This challenge expires automatically after 5 minutes. Each code can only be used once.
              </p>
            </form>
          )}

          {/* VIEW 3: MANDATORY CREDENTIAL UPDATE ON FIRST LOGIN */}
          {view === 'force_change' && (
            <form onSubmit={handleForceChangeSubmit} className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-amber-800">Mandatory Security Step</span>
                <h2 className="font-['Manrope'] text-xl sm:text-2xl font-bold text-[#103C2E]">
                  Update Administrator Credentials
                </h2>
                <p className="text-xs text-stone-600 leading-relaxed">
                  For security, you must replace your initial password before accessing the dashboard. You may also update your administrator email below or keep the default.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="update-admin-email" className="block text-xs font-semibold text-stone-700">
                  Administrator Email / Username (Optional to change)
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="update-admin-email"
                    type="email"
                    required
                    value={updateEmail}
                    onChange={(e) => setUpdateEmail(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-300 rounded-xl text-sm text-stone-900 font-medium focus:outline-none focus:bg-white focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="new-strong-password" className="block text-xs font-semibold text-stone-700">
                  New Strong Password *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="new-strong-password"
                    type={showNewPwd ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    placeholder="Create a new unique strong password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full pl-10 pr-11 py-2.5 bg-white border border-stone-300 rounded-xl text-sm text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd(!showNewPwd)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-500 hover:text-stone-900 cursor-pointer"
                    aria-label={showNewPwd ? 'Hide new password' : 'Show new password'}
                  >
                    {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {renderStrengthChecklist(newPassword)}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="confirm-new-password" className="block text-xs font-semibold text-stone-700">
                  Confirm New Password *
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="confirm-new-password"
                    type={showConfirmPwd ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    placeholder="Re-enter your new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full pl-10 pr-11 py-2.5 bg-white border border-stone-300 rounded-xl text-sm text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPwd(!showConfirmPwd)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-500 hover:text-stone-900 cursor-pointer"
                    aria-label={showConfirmPwd ? 'Hide confirmation password' : 'Show confirmation password'}
                  >
                    {showConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 min-h-[44px] bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white font-semibold py-2.5 px-4 rounded-xl text-sm transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Updating...</span>
                    </>
                  ) : (
                    <span>Save Credentials & Unlock Dashboard</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleAbortForceChange}
                  className="min-h-[44px] px-4 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 font-semibold rounded-xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </form>
          )}

          {/* VIEW 4: ONE-TIME BACKUP RECOVERY CODES */}
          {view === 'recovery_codes' && (
            <div className="space-y-4">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-emerald-800">Account Protected</span>
                <h2 className="font-['Manrope'] text-xl sm:text-2xl font-bold text-[#103C2E]">
                  Save Your Backup Recovery Codes
                </h2>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Each code below can be used once to reset your password if you ever lose access. They will not be shown again after you leave this screen.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 p-4 bg-stone-50 border border-stone-200 rounded-xl">
                {recoveryCodes.map((code) => (
                  <div
                    key={code}
                    className="bg-white border border-stone-200 px-3 py-2 rounded-lg font-mono text-xs font-semibold text-stone-900 text-center tabular-nums select-all"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyRecoveryCodes}
                  className="flex-1 min-h-[40px] px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  {copiedCodes ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedCodes ? 'Copied All Codes' : 'Copy All Codes'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRecoveryCodes}
                  className="flex-1 min-h-[40px] px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <Download className="w-4 h-4" />
                  <span>Download (.txt)</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (pendingUser && pendingToken && pendingSessionInfo) {
                    onAuthenticated(pendingUser, pendingToken, pendingSessionInfo);
                  }
                }}
                className="w-full min-h-[44px] bg-[#103C2E] hover:bg-[#09291F] text-white font-semibold py-3 px-4 rounded-xl text-sm transition cursor-pointer"
              >
                I Have Saved My Codes — Enter Dashboard
              </button>
            </div>
          )}

          {/* VIEW 5: PASSWORD RESET VIA BACKUP RECOVERY CODE */}
          {view === 'reset' && (
            <form onSubmit={handleResetSubmit} className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg('');
                    setSuccessMsg('');
                    setView('login');
                  }}
                  className="text-xs font-semibold text-stone-600 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Sign In</span>
                </button>
                <span className="text-xs font-medium text-stone-500">Account Recovery</span>
              </div>

              <div className="space-y-1">
                <h2 className="font-['Manrope'] text-xl sm:text-2xl font-bold text-[#103C2E]">
                  Reset Administrator Password
                </h2>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Enter your administrator email and one unused Backup Recovery Code (format: DMJ-XXXX-XXXX) to set a new password.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-email" className="block text-xs font-semibold text-stone-700">
                  Administrator Email
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-300 rounded-xl text-sm text-stone-900 focus:outline-none focus:bg-white focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-code" className="block text-xs font-semibold text-stone-700">
                  Single-Use Backup Recovery Code
                </label>
                <input
                  id="reset-code"
                  type="text"
                  required
                  placeholder="DMJ-XXXX-XXXX"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 bg-white border border-stone-300 rounded-xl text-sm font-mono uppercase text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="reset-new-pwd" className="block text-xs font-semibold text-stone-700">
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="reset-new-pwd"
                      type={showResetPwd ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      placeholder="New strong password"
                      value={resetNewPwd}
                      onChange={(e) => setResetNewPwd(e.target.value)}
                      className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-stone-300 rounded-xl text-sm text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPwd(!showResetPwd)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-900 p-1 cursor-pointer"
                      aria-label={showResetPwd ? 'Hide password' : 'Show password'}
                    >
                      {showResetPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reset-confirm-pwd" className="block text-xs font-semibold text-stone-700">
                    Confirm Password
                  </label>
                  <input
                    id="reset-confirm-pwd"
                    type={showResetPwd ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    placeholder="Confirm new password"
                    value={resetConfirmPwd}
                    onChange={(e) => setResetConfirmPwd(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-stone-300 rounded-xl text-sm text-stone-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#103C2E]"
                  />
                </div>
              </div>

              {resetNewPwd && renderStrengthChecklist(resetNewPwd)}

              <button
                type="submit"
                disabled={submitting || lockoutSeconds > 0}
                className="w-full min-h-[44px] bg-[#103C2E] hover:bg-[#09291F] disabled:opacity-60 text-white font-semibold py-3 px-4 rounded-xl text-sm transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Verifying & Resetting...</span>
                  </>
                ) : (
                  <span>Verify Recovery Code & Reset Password</span>
                )}
              </button>

              <p className="text-[11px] text-stone-500 leading-relaxed pt-1">
                Server owner note: If recovery codes are unavailable, updating <code className="font-mono text-stone-700">ADMIN_INITIAL_PASSWORD</code> in server environment secrets restores first-login access.
              </p>
            </form>
          )}
        </div>
        </div>
      </div>
    </div>
  );
};
