/**
 * @file CustomerLoginScreen.tsx
 * Dedicated full-page Customer Portal Sign-In & OTP Password Recovery Screen.
 * Shown whenever a customer signs out or an unauthenticated visitor opens #portal / #login.
 */

import React, { useState, useEffect } from 'react';
import { useAuth, MfaChallengeRequiredError } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { api } from '../../lib/api';
import { navHistory } from '../../lib/navigationHistory';
import { ThemeToggle } from '../ThemeToggle';
import { BrandLogo } from '../common/BrandLogo';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  KeyRound,
  Send,
  RefreshCw,
  UserPlus,
  Shield,
  LogOut,
} from 'lucide-react';
import { MfaChallengeResponse, User } from '../../types';

interface CustomerLoginScreenProps {
  onSuccess: (user?: User | null, options?: { limitedAccess?: boolean; verifiedMessage?: string }) => void;
  onOpenRegister: () => void;
  onSwitchToPublic: () => void;
  onSwitchToAdmin: () => void;
  onVerifyPendingChange?: (pending: boolean) => void;
  notice?: string | null;
  initialMode?: 'login' | 'forgot' | 'verify_otp' | 'reset_password' | 'verify_email';
  initialEmail?: string;
  initialResetToken?: string;
}

export const CustomerLoginScreen: React.FC<CustomerLoginScreenProps> = ({
  onSuccess,
  onOpenRegister,
  onSwitchToPublic,
  onSwitchToAdmin,
  onVerifyPendingChange,
  notice,
  initialMode,
  initialEmail,
  initialResetToken,
}) => {
  const { login, completeMfaLogin, refreshUser, logout } = useAuth();
  const { branding } = useCms();

  const [mode, setMode] = useState<'login' | 'forgot' | 'verify_otp' | 'reset_password' | 'mfa_challenge' | 'verify_email'>(
    initialMode || 'login'
  );
  const [email, setEmail] = useState(initialEmail || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [otpCode, setOtpCode] = useState('');
  const [emailVerifyCode, setEmailVerifyCode] = useState('');
  const [pendingVerifyUser, setPendingVerifyUser] = useState<User | null>(null);
  const [verifyNeedsResend, setVerifyNeedsResend] = useState(false);
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [resendCooldown, setResendCooldown] = useState(0);

  const [mfaChallenge, setMfaChallenge] = useState<MfaChallengeResponse | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  const brandName = branding?.short_brand_name || 'HAMBAKTECH';
  const companyName = branding?.company_name || 'HAMBAK TECH & SERVICES';
  const logoSrc = branding?.logo_url || '/logo.png';

  useEffect(() => {
    if (initialMode) setMode(initialMode);
    if (initialEmail !== undefined && initialEmail !== '') setEmail(initialEmail);
    if (initialResetToken !== undefined && initialResetToken !== '') setResetToken(initialResetToken);
  }, [initialMode, initialEmail, initialResetToken]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    onVerifyPendingChange?.(mode === 'verify_email');
  }, [mode, onVerifyPendingChange]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!email.trim() || !password) {
      setError('Please enter your registered email address and password.');
      return;
    }
    try {
      setLoading(true);
      onVerifyPendingChange?.(true);
      const loggedUser = await login(email.trim().toLowerCase(), password);
      if (loggedUser?.email_verification_required && !loggedUser?.email_verified) {
        setPendingVerifyUser(loggedUser);
        setEmailVerifyCode('');
        setVerifyNeedsResend(false);
        setResendCooldown(0);
        setMode('verify_email');
        setSuccessMsg(`Signed in! Enter the 6-digit verification code sent to ${loggedUser.email || email} to unlock full portal features.`);
        return;
      }
      onVerifyPendingChange?.(false);
      onSuccess(loggedUser);
    } catch (err: any) {
      onVerifyPendingChange?.(false);
      if (err instanceof MfaChallengeRequiredError) {
        setMfaChallenge(err.challenge);
        setMfaCode('');
        setMode('mfa_challenge');
        setSuccessMsg(
          err.challenge.method === 'totp'
            ? 'Enter the 6-digit code from your authenticator app or a recovery code.'
            : `We dispatched a 6-digit verification code to ${err.challenge.masked_email || (err.challenge as any).masked_destination || email}.`
        );
      } else if (err?.payload?.code === 'EMAIL_VERIFICATION_REQUIRED' || err?.payload?.errors?.email_verification_required) {
        setPendingVerifyUser(null);
        setEmailVerifyCode('');
        setVerifyNeedsResend(false);
        setResendCooldown(0);
        setMode('verify_email');
        setSuccessMsg(err.message || 'Please enter the 6-digit verification code sent to your email.');
      } else {
        setError(err?.message || 'Sign in failed. Please check your credentials and try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setVerifyNeedsResend(false);
    if (emailVerifyCode.trim().length < 6) {
      setError('Please enter the 6-digit verification code sent to your email.');
      return;
    }
    try {
      setLoading(true);
      const res = await api.verifyEmail({
        email: (pendingVerifyUser?.email || email).trim().toLowerCase(),
        otp_code: emailVerifyCode.trim(),
      });
      await refreshUser();
      onVerifyPendingChange?.(false);
      onSuccess(res.user || pendingVerifyUser, {
        verifiedMessage: res.message || 'Email verified successfully! Full portal access is now active.',
      });
    } catch (err: any) {
      const codeStr = String(err?.payload?.code || '');
      const msg = err?.message || 'Invalid or expired verification code.';
      setError(msg);
      if (
        codeStr === 'VERIFICATION_EXPIRED' ||
        codeStr === 'VERIFICATION_ATTEMPTS_EXCEEDED' ||
        codeStr === 'VERIFICATION_ALREADY_USED' ||
        /expired|maximum verification attempts|already been used/i.test(msg)
      ) {
        setVerifyNeedsResend(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendEmailVerification = async () => {
    setError(null);
    setSuccessMsg(null);
    setVerifyNeedsResend(false);
    const targetEmail = (pendingVerifyUser?.email || email).trim().toLowerCase();
    if (!targetEmail) {
      setError('Please provide your email address.');
      return;
    }
    try {
      setLoading(true);
      const res = await api.resendVerification(targetEmail);
      setResendCooldown(res.cooldown_seconds || 60);
      setEmailVerifyCode('');
      setSuccessMsg(res.message || `Verification code dispatched to ${targetEmail}.`);
    } catch (err: any) {
      const waitSec = Number(err?.payload?.errors?.retry_after_seconds || 0);
      if (waitSec > 0) setResendCooldown(waitSec);
      setError(err?.message || 'Unable to resend verification email right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!mfaChallenge || !mfaCode.trim()) {
      setError('Please enter your verification code.');
      return;
    }
    try {
      setLoading(true);
      const loggedUser = await completeMfaLogin(mfaChallenge.challenge_token, mfaCode.trim());
      onSuccess(loggedUser);
    } catch (err: any) {
      setError(err?.message || 'Invalid or expired MFA code.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const targetIdent = email.trim();
    if (!targetIdent || targetIdent.length < 4) {
      setError('Please enter your registered email address or phone number.');
      return;
    }
    try {
      setLoading(true);
      const res = await api.forgotPassword(targetIdent);
      setResetToken(res.token || '');
      setSuccessMsg(res.message || 'A 6-digit recovery code has been dispatched.');
      setMode('verify_otp');
      setResendCooldown(res.cooldown_seconds || 45);
    } catch (err: any) {
      const waitSec = Number(err?.payload?.errors?.retry_after_seconds || 0);
      if (waitSec > 0) setResendCooldown(waitSec);
      setError(err?.message || 'Unable to dispatch recovery code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendRecoveryOtp = async () => {
    setError(null);
    setSuccessMsg(null);
    const targetIdent = email.trim();
    if (!targetIdent) {
      setError('Registered email or phone number is required.');
      return;
    }
    try {
      setLoading(true);
      const res = await api.resendOtp(targetIdent);
      setResendCooldown(res.cooldown_seconds || 45);
      setOtpCode('');
      setSuccessMsg(res.message || 'A fresh 6-digit recovery code has been dispatched.');
    } catch (err: any) {
      const waitSec = Number(err?.payload?.errors?.retry_after_seconds || 0);
      if (waitSec > 0) setResendCooldown(waitSec);
      setError(err?.message || 'Unable to resend verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const cleanOtp = otpCode.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Please enter the 6-digit verification code.');
      return;
    }
    try {
      setLoading(true);
      const res = await api.verifyOtp(email.trim(), cleanOtp);
      if (res.email) setEmail(res.email);
      if (res.token) setResetToken(res.token);
      setSuccessMsg('Code verified. Set your new password below.');
      setMode('reset_password');
    } catch (err: any) {
      setError(err?.message || 'Invalid or expired verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (password.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    try {
      setLoading(true);
      const res = await api.resetPassword({
        email: email.trim().toLowerCase(),
        otp_code: otpCode.trim(),
        token: resetToken,
        new_password: password,
      });
      if (typeof window !== 'undefined') {
        const hLower = (window.location.hash || '').toLowerCase();
        if (hLower.startsWith('#reset-password') || window.location.search.toLowerCase().includes('reset_password=')) {
          navHistory.replaceRoute({ phase: '02', publicPage: 'home' }, '/');
        }
      }
      await refreshUser();
      onSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || 'Failed to reset password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4 sm:p-6 text-slate-900 dark:text-slate-100 font-sans transition-colors">
      <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-400 text-[10px] font-mono font-bold tracking-wider uppercase">
            <ShieldCheck className="w-3 h-3" />
            Customer Portal Login
          </span>
          <ThemeToggle compact />
        </div>

        <div className="text-center space-y-2.5">
          <BrandLogo src={logoSrc} alt={brandName} variant="auth" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            {mode === 'login' && `${brandName} Customer Portal`}
            {mode === 'forgot' && 'Password Recovery'}
            {mode === 'verify_otp' && 'Verify Security Code'}
            {mode === 'reset_password' && 'Set New Password'}
            {mode === 'mfa_challenge' && 'Two-Factor Verification'}
            {mode === 'verify_email' && 'Verify Email Address'}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {mode === 'login' && 'Sign in to access your Naira wallet, identity verification, telecom bundles, and Academy services.'}
            {mode === 'forgot' && 'Enter your registered email address or phone number to receive a 6-digit recovery code.'}
            {mode === 'verify_otp' && `Enter the 6-digit code dispatched for ${email || 'your account'}.`}
            {mode === 'reset_password' && 'Choose a strong password of at least 8 characters.'}
            {mode === 'verify_email' && `Enter the 6-digit verification code sent to ${pendingVerifyUser?.email || email || 'your email'}.`}
            {mode === 'mfa_challenge' && (
              mfaChallenge?.method === 'totp'
                ? 'Enter the 6-digit authenticator code or a backup recovery code.'
                : `Enter the 6-digit code sent to ${mfaChallenge?.masked_email || (mfaChallenge as any)?.masked_destination || email}.`
            )}
          </p>
        </div>

        {notice && !error && !successMsg && (
          <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20 text-blue-800 dark:text-blue-300 text-xs flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-700 dark:text-rose-400 text-xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {mode === 'verify_email' && verifyNeedsResend && (
              <button
                type="button"
                disabled={loading || resendCooldown > 0}
                onClick={handleResendEmailVerification}
                className="w-full py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>
                  {resendCooldown > 0
                    ? `Request New Code in ${resendCooldown}s`
                    : 'Request New Verification Code'}
                </span>
              </button>
            )}
          </div>
        )}

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {mode !== 'login' && (
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
              setSuccessMsg(null);
            }}
            className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </button>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setError(null);
                    setSuccessMsg(null);
                  }}
                  className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full pl-9 pr-10 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !email || !password}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition shadow-lg shadow-blue-700/25"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Sign In to Customer Portal</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenRegister}
              className="w-full py-2.5 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition border border-slate-200 dark:border-slate-700"
            >
              <UserPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Create New Customer Account</span>
            </button>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Registered Email Address or Phone Number
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com or 08012345678"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{loading ? 'Sending...' : 'Send Recovery Code'}</span>
            </button>
          </form>
        )}

        {mode === 'verify_otp' && (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                6-Digit Security Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  maxLength={10}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.trim())}
                  placeholder="123456"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-sm font-mono tracking-widest text-blue-700 dark:text-amber-400 font-bold focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify Code</span>}
            </button>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Didn&apos;t receive the code?</span>
              <button
                type="button"
                disabled={loading || resendCooldown > 0}
                onClick={handleResendRecoveryOtp}
                className="text-blue-700 dark:text-blue-400 disabled:text-slate-400 flex items-center gap-1 font-medium"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}</span>
              </button>
            </div>
          </form>
        )}

        {mode === 'reset_password' && (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New Password (min 8 chars)
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Reset Password &amp; Sign In</span>}
            </button>
          </form>
        )}

        {mode === 'mfa_challenge' && mfaChallenge && (
          <form onSubmit={handleVerifyMfa} className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {mfaChallenge.method === 'totp' ? 'Authenticator or Recovery Code' : '6-Digit Email Security Code'}
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.trim())}
                  placeholder={mfaChallenge.method === 'totp' ? '123456 or ABCD-EFGH' : '123456'}
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-sm font-mono tracking-widest text-blue-700 dark:text-amber-400 font-bold focus:outline-none focus:border-blue-600"
                  autoFocus
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading || !mfaCode.trim()}
              className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify &amp; Sign In</span>}
            </button>
          </form>
        )}

        {mode === 'verify_email' && (
          <form onSubmit={handleVerifyEmailCode} className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                6-Digit Email Verification Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={emailVerifyCode}
                  onChange={(e) => setEmailVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-sm font-mono tracking-widest text-blue-700 dark:text-emerald-400 font-bold focus:outline-none focus:border-blue-600"
                  autoFocus
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading || emailVerifyCode.trim().length < 6}
              className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify Email &amp; Continue</span>}
            </button>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Didn&apos;t receive the code?</span>
              <button
                type="button"
                disabled={loading || resendCooldown > 0}
                onClick={handleResendEmailVerification}
                className="text-blue-700 dark:text-blue-400 disabled:text-slate-400 flex items-center gap-1 font-medium"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>{resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}</span>
              </button>
            </div>
            {pendingVerifyUser && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    onVerifyPendingChange?.(false);
                    onSuccess(pendingVerifyUser, { limitedAccess: true });
                  }}
                  className="w-full py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl transition"
                >
                  Continue to Portal (Limited Access)
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    onVerifyPendingChange?.(false);
                    setPendingVerifyUser(null);
                    setEmailVerifyCode('');
                    setError(null);
                    setSuccessMsg(null);
                    setVerifyNeedsResend(false);
                    setMode('login');
                  }}
                  className="w-full py-2 border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out &amp; Switch Account</span>
                </button>
              </div>
            )}
          </form>
        )}

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={onSwitchToPublic}
            className="hover:text-blue-700 dark:hover:text-blue-400 transition"
          >
            &larr; Public Website
          </button>
          <button
            type="button"
            onClick={onSwitchToAdmin}
            className="inline-flex items-center gap-1 hover:text-amber-600 dark:hover:text-amber-400 transition"
          >
            <Shield className="w-3 h-3" />
            <span>Admin Console &rarr;</span>
          </button>
        </div>

        <p className="text-[10px] text-center text-slate-400">
          {companyName} &bull; Encrypted Portal Session
        </p>
      </div>
    </div>
  );
};
