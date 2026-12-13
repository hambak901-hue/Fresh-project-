/**
 * @file SuperAdminPasswordResetModal.tsx
 * Governed Super Admin modal to initiate a temporary password reset or single-use recovery link
 * for any non-superadmin account (Customer, Student, Agent, Instructor, Support, Staff, Manager, Admin).
 * Never retrieves or displays any existing plaintext password.
 */

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { getRoleBadgeClasses, getRoleLabel, normalizeRole } from '../../lib/roles';
import { User } from '../../types';

interface SuperAdminPasswordResetModalProps {
  isOpen: boolean;
  targetUser: User | null;
  onClose: () => void;
  onCompleted?: () => void;
}

const AUDIT_REASON_PRESETS = [
  'User locked out / OTP email unreachable',
  'Administrator credential recovery',
  'Suspected credential compromise',
  'Account onboarding / credential handoff',
];

export const SuperAdminPasswordResetModal: React.FC<SuperAdminPasswordResetModalProps> = ({
  isOpen,
  targetUser,
  onClose,
  onCompleted,
}) => {
  const [mode, setMode] = useState<'temporary_password' | 'reset_link'>('temporary_password');
  const [generateRandom, setGenerateRandom] = useState(true);
  const [customPassword, setCustomPassword] = useState('');
  const [requirePasswordChange, setRequirePasswordChange] = useState(true);
  const [reason, setReason] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [result, setResult] = useState<{
    message: string;
    mode: 'temporary_password' | 'reset_link';
    temporary_password?: string | null;
    must_change_password?: boolean;
    reset_url?: string;
    recovery_code?: string;
    expires_in_minutes?: number;
    sessions_revoked?: boolean;
    email_dispatched?: boolean;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode('temporary_password');
      setGenerateRandom(true);
      setCustomPassword('');
      setRequirePasswordChange(true);
      setReason('');
      setConfirmReset(false);
      setSubmitting(false);
      setError(null);
      setCopiedField(null);
      setResult(null);
    }
  }, [isOpen, targetUser?.id]);

  if (!isOpen || !targetUser) return null;

  const targetRole = normalizeRole(targetUser.role);
  const isProtected = targetRole === 'superadmin';
  const isSuspended = targetUser.status !== 'active';

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(prev => (prev === label ? null : prev)), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProtected || isSuspended) return;

    setError(null);
    const cleanReason = reason.trim();
    if (cleanReason.length < 5) {
      setError('Please enter a clear administrative audit reason (at least 5 characters).');
      return;
    }
    if (!confirmReset) {
      setError('Please confirm that you intend to reset this account password and terminate active sessions.');
      return;
    }
    if (mode === 'temporary_password' && !generateRandom && customPassword.length < 8) {
      setError('Custom temporary password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.superAdminResetUserPassword(targetUser.id, {
        mode,
        reason: cleanReason,
        confirm_reset: true,
        generate_random: mode === 'temporary_password' ? generateRandom : undefined,
        temporary_password: mode === 'temporary_password' && !generateRandom ? customPassword : undefined,
        require_password_change: mode === 'temporary_password' ? requirePasswordChange : true,
      });
      setResult({
        message: res.message,
        mode: res.mode,
        temporary_password: res.temporary_password,
        must_change_password: res.must_change_password,
        reset_url: res.reset_url,
        recovery_code: res.recovery_code,
        expires_in_minutes: res.expires_in_minutes,
        sessions_revoked: res.sessions_revoked,
        email_dispatched: res.email_dispatched,
      });
      setCustomPassword('');
      onCompleted?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to reset user password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="superadmin-password-reset-heading"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl text-xs">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="superadmin-password-reset-heading"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                Super Admin Password Recovery
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Governed credential reset &bull; Session revocation &bull; Immutable audit log
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            aria-label="Close password reset modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Target Account Summary */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <span>{targetUser.full_name}</span>
                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${getRoleBadgeClasses(targetRole)}`}>
                  {getRoleLabel(targetRole)}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                {targetUser.email}
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${
                isSuspended
                  ? 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {targetUser.status}
            </span>
          </div>

          {isProtected ? (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
              <Lock className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Protected Super Admin Account</p>
                <p className="text-[11px] mt-1 leading-relaxed">
                  Super Admin accounts cannot be password-reset by another administrator. The account owner must use Security Settings or standard recovery.
                </p>
              </div>
            </div>
          ) : isSuspended ? (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Account Currently Suspended</p>
                <p className="text-[11px] mt-1 leading-relaxed">
                  Reactivate this account before initiating administrative password recovery.
                </p>
              </div>
            </div>
          ) : result ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="font-bold">Password Recovery Completed</p>
                  <p className="text-[11px] mt-0.5 leading-relaxed">{result.message}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                  Active sessions revoked: Yes
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                  Email security alert: {result.email_dispatched ? 'Dispatched' : 'Queued / In-App Alert Sent'}
                </span>
                {result.must_change_password && (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 font-semibold">
                    Mandatory password change on next login
                  </span>
                )}
              </div>

              {result.mode === 'temporary_password' && result.temporary_password && (
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-amber-900 dark:text-amber-200">
                      One-Time Temporary Password
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('temp_password', result.temporary_password!)}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold inline-flex items-center gap-1"
                    >
                      {copiedField === 'temp_password' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedField === 'temp_password' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 font-mono text-sm font-bold text-slate-900 dark:text-white tracking-wide select-all">
                    {result.temporary_password}
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    Share this temporary password through a verified private channel. It is hashed immediately and cannot be viewed again after you close this dialog.
                  </p>
                </div>
              )}

              {result.mode === 'reset_link' && result.reset_url && (
                <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-indigo-900 dark:text-indigo-200">
                        One-Time Reset URL (Expires in {result.expires_in_minutes || 60} mins)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('reset_url', result.reset_url!)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1"
                      >
                        {copiedField === 'reset_url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedField === 'reset_url' ? 'Copied' : 'Copy Link'}</span>
                      </button>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all select-all">
                      {result.reset_url}
                    </div>
                  </div>

                  {result.recovery_code && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-indigo-200 dark:border-indigo-800/60">
                      <div>
                        <span className="text-[11px] text-indigo-800 dark:text-indigo-300 block">Backup 6-Digit Recovery Code</span>
                        <span className="font-mono text-sm font-bold text-indigo-950 dark:text-white tracking-widest">
                          {result.recovery_code}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy('recovery_code', result.recovery_code!)}
                        className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-semibold inline-flex items-center gap-1"
                      >
                        {copiedField === 'recovery_code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedField === 'recovery_code' ? 'Copied' : 'Copy Code'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold"
                >
                  Done &amp; Close
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 flex items-start gap-2.5 leading-relaxed">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  Existing passwords are one-way hashed and can never be viewed. Completing this reset immediately signs out all active sessions for <strong>{targetUser.full_name}</strong>, clears login lockouts, notifies the account owner, and records an immutable audit event.
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center gap-2 font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Recovery Mode Selection */}
              <div className="space-y-2">
                <label className="font-semibold text-slate-700 dark:text-slate-300 block">
                  Recovery Method
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMode('temporary_password')}
                    className={`p-3 rounded-xl border text-left transition ${
                      mode === 'temporary_password'
                        ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-500 text-indigo-900 dark:text-indigo-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Temporary Password</span>
                    </div>
                    <p className="text-[11px] opacity-80 mt-1">
                      Assigns a fresh password and forces rotation on next login.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMode('reset_link')}
                    className={`p-3 rounded-xl border text-left transition ${
                      mode === 'reset_link'
                        ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-500 text-indigo-900 dark:text-indigo-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5" />
                      <span>One-Time Reset Link</span>
                    </div>
                    <p className="text-[11px] opacity-80 mt-1">
                      Issues a single-use 60-min recovery link &amp; 6-digit code.
                    </p>
                  </button>
                </div>
              </div>

              {mode === 'temporary_password' && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer text-slate-800 dark:text-slate-200 font-medium">
                    <input
                      type="checkbox"
                      checked={generateRandom}
                      onChange={e => setGenerateRandom(e.target.checked)}
                      className="accent-indigo-600 rounded"
                    />
                    <span>Auto-generate strong 14-character temporary password</span>
                  </label>

                  {!generateRandom && (
                    <div className="space-y-1">
                      <label className="text-slate-600 dark:text-slate-400 block">
                        Custom Temporary Password (min 8 chars) *
                      </label>
                      <input
                        type="password"
                        required={!generateRandom}
                        minLength={8}
                        autoComplete="new-password"
                        value={customPassword}
                        onChange={e => setCustomPassword(e.target.value)}
                        placeholder="Enter at least 8 characters"
                        className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  )}

                  <label className="flex items-center gap-2 cursor-pointer text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={requirePasswordChange}
                      onChange={e => setRequirePasswordChange(e.target.checked)}
                      className="accent-indigo-600 rounded"
                    />
                    <span>Require user to choose a new permanent password on next sign-in</span>
                  </label>
                </div>
              )}

              {/* Audit Reason */}
              <div className="space-y-1.5">
                <label className="font-semibold text-slate-700 dark:text-slate-300 block">
                  Administrative Audit Reason (min 5 chars) *
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {AUDIT_REASON_PRESETS.map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReason(preset)}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-[10px] text-slate-700 dark:text-slate-300 transition"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  required
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="Document why this Super Admin password reset is being performed..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Explicit Confirmation */}
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmReset}
                  onChange={e => setConfirmReset(e.target.checked)}
                  className="mt-0.5 accent-amber-600 rounded"
                />
                <span className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  I confirm I am resetting the password for <strong>{targetUser.full_name}</strong> ({getRoleLabel(targetRole)}) and terminating all their existing active sessions.
                </span>
              </label>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !confirmReset || reason.trim().length < 5}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 transition"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>{submitting ? 'Resetting...' : 'Confirm Password Reset'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
