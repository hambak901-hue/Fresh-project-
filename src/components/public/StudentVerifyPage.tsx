/**
 * @file StudentVerifyPage.tsx
 * Public verification page (#verify-student & #verify-student/<student_id>).
 * Returns ONLY safe non-PII verification fields from GET /api/academy/verify.
 */

import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api';
import { StudentVerificationResult } from '../../types';
import {
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertCircle,
  GraduationCap,
  Calendar,
  Clock,
  Building2,
  ArrowLeft,
  Award,
  ShieldAlert,
} from 'lucide-react';

interface StudentVerifyPageProps {
  initialStudentId?: string;
  onNavigate?: (page: string) => void;
}

export const StudentVerifyPage: React.FC<StudentVerifyPageProps> = ({ initialStudentId = '', onNavigate }) => {
  const [lookupInput, setLookupInput] = useState(initialStudentId);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<StudentVerificationResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const performVerify = async (targetId: string) => {
    const clean = targetId.trim();
    if (!clean) return;
    setLoading(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const res = await api.verifyCredential(clean);
      setResult(res);
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to verify credential right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialStudentId) {
      setLookupInput(initialStudentId);
      performVerify(initialStudentId);
    }
  }, [initialStudentId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    performVerify(lookupInput);
  };

  const isRevoked = result?.certificate_status === 'revoked';

  return (
    <div className="max-w-3xl mx-auto py-8 space-y-8">
      {onNavigate && (
        <button
          type="button"
          onClick={() => onNavigate('academy')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Digital Training Academy</span>
        </button>
      )}

      {/* Header */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm space-y-4">
        <div className="inline-flex items-center gap-2 text-xs font-bold text-blue-700 dark:text-blue-400">
          <ShieldCheck className="w-4 h-4" />
          <span>HAMBAK TECH &amp; SERVICES DIGITAL TRAINING ACADEMY</span>
        </div>
        <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          Student ID &amp; Certificate Verification
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Enter an official Academy Student ID (e.g.{' '}
          <span className="font-mono font-semibold">HTDA/2026/0001</span>) or Certificate Number (e.g.{' '}
          <span className="font-mono font-semibold">HTDA-CERT-2026-0001</span>) to verify enrollment, graduation standing, and authenticity.
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3 pt-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              required
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder="Enter Student ID or Certificate No (e.g. HTDA/2026/0001)"
              className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-bold transition-colors shadow-sm whitespace-nowrap shrink-0"
          >
            {loading ? 'Verifying...' : 'Verify Credential'}
          </button>
        </form>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-5 flex items-center gap-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {result && (
        <div
          className={`rounded-2xl border p-6 sm:p-8 space-y-6 shadow-sm ${
            result.valid
              ? isRevoked
                ? 'bg-white dark:bg-slate-900 border-amber-300 dark:border-amber-500/40'
                : 'bg-white dark:bg-slate-900 border-emerald-300 dark:border-emerald-500/40'
              : 'bg-white dark:bg-slate-900 border-rose-300 dark:border-rose-500/40'
          }`}
        >
          {result.valid ? (
            <>
              {isRevoked && (
                <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/40 flex items-start gap-3 text-xs text-rose-800 dark:text-rose-200">
                  <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <div>
                    <div className="font-bold">Certificate Revoked</div>
                    <p className="mt-0.5 leading-relaxed">
                      This certificate number has been officially revoked by the Academy and is no longer valid for academic representation.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center ${
                      isRevoked
                        ? 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        : 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {result.verification_type === 'certificate' ? (
                      <Award className="w-6 h-6" />
                    ) : (
                      <CheckCircle2 className="w-6 h-6" />
                    )}
                  </div>
                  <div>
                    <div
                      className={`text-xs font-bold uppercase tracking-wider ${
                        isRevoked
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {result.verification_type === 'certificate'
                        ? isRevoked
                          ? 'Revoked Academy Certificate'
                          : 'Authentic Graduation Certificate'
                        : 'Authentic Academy Student Record'}
                    </div>
                    <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">{result.full_name}</h2>
                  </div>
                </div>
                <div className="text-left sm:text-right font-mono text-xs tabular-nums">
                  <div className="font-bold text-blue-700 dark:text-blue-300">{result.student_id}</div>
                  {result.certificate_no && (
                    <div className="text-slate-600 dark:text-slate-400 mt-0.5">{result.certificate_no}</div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-semibold mb-1">
                    <GraduationCap className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                    <span>Programme</span>
                  </div>
                  <div className="font-bold text-slate-900 dark:text-white text-sm">{result.course_title}</div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-semibold mb-1">
                    <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <span>Duration &amp; Academic Standing</span>
                  </div>
                  <div className="font-bold text-slate-900 dark:text-white text-sm capitalize">
                    {result.course_duration || '-'} &middot;{' '}
                    <span className="text-emerald-700 dark:text-emerald-400">{result.academic_status}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-semibold mb-1">
                    <Calendar className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                    <span>{result.issued_at ? 'Certificate Issued / Enrollment Date' : 'Enrollment Date'}</span>
                  </div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                    {result.issued_at
                      ? `${String(result.issued_at).slice(0, 10)} · Enrolled ${result.enrollment_date ? result.enrollment_date.slice(0, 10) : '-'}`
                      : result.enrollment_date
                      ? result.enrollment_date.slice(0, 10)
                      : '-'}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-semibold mb-1">
                    <Building2 className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                    <span>Issuing Authority</span>
                  </div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {result.academy?.name || 'HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY'} (
                    {result.academy?.business_reg_number || 'BN 9284726'})
                  </div>
                </div>
              </div>

              {(result.certificate_no || result.grade_label || result.final_score !== null && result.final_score !== undefined) && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs tabular-nums">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 font-medium">Grade Classification</div>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                      {result.grade_label || 'Completed'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 font-medium">Final Assessment Score</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                      {result.final_score !== null && result.final_score !== undefined
                        ? `${Number(result.final_score).toFixed(1)}%`
                        : '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400 font-medium">Verified Attendance</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                      {result.attendance_rate !== null && result.attendance_rate !== undefined
                        ? `${Number(result.attendance_rate).toFixed(1)}%`
                        : '-'}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-start gap-3 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-sm">Record Not Found</div>
                <p>{result.message || 'No matching student or certificate credential was found for that ID.'}</p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
