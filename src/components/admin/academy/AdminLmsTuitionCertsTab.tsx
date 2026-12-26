/**
 * @file AdminLmsTuitionCertsTab.tsx
 * Admin LMS Tuition Invoices, Bank Transfer Verification Queue, Manual Payments, PDF Receipts,
 * Graduation Eligibility Inspection, Audited Certificate Issuance/Override & Revocation.
 */

import React, { useState } from 'react';
import { Award, CheckCircle2, CreditCard, Download, ExternalLink, ShieldAlert, XCircle } from 'lucide-react';
import { api } from '../../../lib/api';
import { navHistory } from '../../../lib/navigationHistory';
import {
  AcademyCertificate,
  AcademyEligibilityStatus,
  AcademyPayment,
  AcademyStudent,
  AcademyTuitionInvoice,
} from '../../../types';

type PaymentItem = AcademyPayment & {
  has_proof?: boolean;
  receipt_download_url?: string | null;
  proof_download_url?: string | null;
};

type CertificateItem = AcademyCertificate & {
  pdf_download_url?: string;
};

interface AdminLmsTuitionCertsTabProps {
  students: AcademyStudent[];
  invoices: AcademyTuitionInvoice[];
  payments: PaymentItem[];
  certificates: CertificateItem[];
  onRefresh: () => Promise<void>;
  onFeedback: (fb: { type: 'success' | 'error'; message: string }) => void;
}

function formatNaira(n: number | null | undefined): string {
  return `₦${Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const AdminLmsTuitionCertsTab: React.FC<AdminLmsTuitionCertsTabProps> = ({
  students,
  invoices,
  payments,
  certificates,
  onRefresh,
  onFeedback,
}) => {
  const [manualForm, setManualForm] = useState({
    student_id: students[0]?.id || '',
    amount: '',
    channel: 'manual' as 'manual' | 'bank_transfer',
    payer_name: '',
    notes: '',
  });
  const [certStudentId, setCertStudentId] = useState(students[0]?.id || '');
  const [eligibilityCheck, setEligibilityCheck] = useState<AcademyEligibilityStatus | null>(null);
  const [overrideEligibility, setOverrideEligibility] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [gradeLabel, setGradeLabel] = useState('');
  const [busy, setBusy] = useState(false);

  const handleRecordManualPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStudentId = manualForm.student_id || students[0]?.id;
    if (!targetStudentId || !manualForm.amount) return;
    setBusy(true);
    try {
      const res = await api.recordAdminLmsManualPayment({
        student_id: targetStudentId,
        amount: Number(manualForm.amount),
        channel: manualForm.channel,
        payer_name: manualForm.payer_name.trim() || undefined,
        notes: manualForm.notes.trim() || undefined,
      });
      onFeedback({ type: 'success', message: res.message || 'Manual tuition payment confirmed.' });
      setManualForm((prev) => ({ ...prev, amount: '', payer_name: '', notes: '' }));
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to record manual payment.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPayment = async (paymentId: string, action: 'confirm' | 'reject') => {
    setBusy(true);
    try {
      const res = await api.verifyAdminLmsPayment(paymentId, { action });
      onFeedback({ type: 'success', message: res.message || `Payment ${action}ed.` });
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to verify payment.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckEligibility = async (sid: string) => {
    setCertStudentId(sid);
    setEligibilityCheck(null);
    if (!sid) return;
    try {
      const res = await api.checkAdminLmsStudentEligibility(sid);
      setEligibilityCheck(res.eligibility);
      setGradeLabel(res.eligibility.grade_label || '');
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to check eligibility.' });
    }
  };

  const handleIssueCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    const sid = certStudentId || students[0]?.id;
    if (!sid) return;
    if (overrideEligibility && overrideReason.trim().length < 6) {
      onFeedback({ type: 'error', message: 'Enter an explicit audit reason for eligibility override.' });
      return;
    }
    setBusy(true);
    try {
      const res = await api.issueAdminLmsCertificate(sid, {
        override_eligibility: overrideEligibility,
        override_reason: overrideEligibility ? overrideReason.trim() : undefined,
        grade_label: gradeLabel.trim() || undefined,
      });
      onFeedback({ type: 'success', message: res.message || 'Certificate issued!' });
      setOverrideEligibility(false);
      setOverrideReason('');
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to issue certificate.' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCertStatus = async (cert: CertificateItem) => {
    const nextStatus = cert.status === 'active' ? 'revoked' : 'active';
    setBusy(true);
    try {
      const res = await api.toggleAdminLmsCertificateStatus(cert.id, {
        status: nextStatus,
        reason: nextStatus === 'revoked' ? 'Revoked by Academy Registry' : 'Reinstated by Academy Registry',
      });
      onFeedback({ type: 'success', message: res.message || `Certificate ${nextStatus}.` });
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to update certificate status.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* TUITION MANAGEMENT ROW */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleRecordManualPayment}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-blue-600" />
            <span>Record Cash / Direct Payment</span>
          </h3>

          <select
            required
            value={manualForm.student_id || students[0]?.id || ''}
            onChange={(e) => setManualForm({ ...manualForm, student_id: e.target.value })}
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            {students.map((st) => (
              <option key={st.id} value={st.id}>
                {st.student_id} — {st.full_name}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="number"
              min={1}
              step="0.01"
              required
              value={manualForm.amount}
              onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })}
              placeholder="Amount NGN *"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
            />
            <select
              value={manualForm.channel}
              onChange={(e) => setManualForm({ ...manualForm, channel: e.target.value as any })}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="manual">Office Cash / POS</option>
              <option value="bank_transfer">Bank Transfer</option>
            </select>
          </div>

          <input
            type="text"
            value={manualForm.payer_name}
            onChange={(e) => setManualForm({ ...manualForm, payer_name: e.target.value })}
            placeholder="Payer Name (Optional)"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <input
            type="text"
            value={manualForm.notes}
            onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
            placeholder="Receipt note..."
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <button
            type="submit"
            disabled={busy || students.length === 0}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
          >
            Confirm &amp; Issue Receipt
          </button>
        </form>

        {/* Payments Verification & Receipt History */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Tuition Payments &amp; Transfer Verification Queue ({payments.length})
          </h3>
          {payments.length === 0 ? (
            <p className="text-slate-500">No tuition payments recorded yet.</p>
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Receipt / Channel</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payments.map((pm) => (
                    <tr key={pm.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-bold text-slate-900 dark:text-white">{pm.student_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{pm.student_code}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono text-[11px]">{pm.receipt_no}</div>
                        <div className="text-[11px] text-slate-500 capitalize">
                          {pm.channel.replace('_', ' ')} {pm.payer_name ? `· ${pm.payer_name}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-bold">{formatNaira(pm.amount)}</td>
                      <td className="py-2.5 pr-3 font-bold capitalize">{pm.status}</td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {pm.has_proof && pm.proof_download_url && (
                            <button
                              type="button"
                              onClick={() => api.downloadProtectedFile(pm.proof_download_url!, `proof-${pm.payment_ref}`)}
                              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                            >
                              Proof
                            </button>
                          )}
                          {pm.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleVerifyPayment(pm.id, 'confirm')}
                                className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Confirm</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleVerifyPayment(pm.id, 'reject')}
                                className="px-2 py-1 rounded-lg bg-rose-600 text-white font-bold inline-flex items-center gap-1"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>Reject</span>
                              </button>
                            </>
                          )}
                          {pm.status === 'confirmed' && pm.receipt_download_url && (
                            <button
                              type="button"
                              onClick={() => api.downloadProtectedFile(pm.receipt_download_url!, `${pm.receipt_no}.pdf`)}
                              className="px-2.5 py-1 rounded-lg bg-blue-700 text-white font-bold inline-flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              <span>PDF</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* INVOICES TABLE */}
      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Student Tuition Invoices ({invoices.length})
        </h3>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                <th className="py-2 pr-3">Invoice</th>
                <th className="py-2 pr-3">Student &amp; Course</th>
                <th className="py-2 pr-3">Total</th>
                <th className="py-2 pr-3">Paid</th>
                <th className="py-2 pr-3">Balance Due</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="py-2.5 pr-3 font-mono">{inv.invoice_no}</td>
                  <td className="py-2.5 pr-3">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {inv.student_name} (<span className="font-mono">{inv.student_code}</span>)
                    </div>
                    <div className="text-[11px] text-slate-500">{inv.course_title}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono">{formatNaira(inv.total_amount)}</td>
                  <td className="py-2.5 pr-3 font-mono text-emerald-700 dark:text-emerald-400">
                    {formatNaira(inv.paid_amount)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-bold">{formatNaira(inv.balance_due)}</td>
                  <td className="py-2.5 font-bold capitalize">{inv.status.replace('_', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* CERTIFICATES ISSUANCE & REVOCATION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleIssueCertificate}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Award className="w-4 h-4 text-blue-600" />
            <span>Issue Graduation Certificate</span>
          </h3>

          <select
            value={certStudentId || students[0]?.id || ''}
            onChange={(e) => handleCheckEligibility(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            {students.map((st) => (
              <option key={st.id} value={st.id}>
                {st.student_id} — {st.full_name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => handleCheckEligibility(certStudentId || students[0]?.id || '')}
            className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
          >
            Inspect Academic Eligibility
          </button>

          {eligibilityCheck && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 tabular-nums">
              <div
                className={`font-bold ${
                  eligibilityCheck.eligible ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {eligibilityCheck.eligible ? 'Eligible for Graduation' : 'Eligibility Thresholds Pending'}
              </div>
              <div>
                Lessons: {eligibilityCheck.lesson_completion_percent}% &middot; Attendance: {eligibilityCheck.attendance_percent}% &middot; Avg: {eligibilityCheck.assessment_average_percent}%
              </div>
              {!eligibilityCheck.eligible && eligibilityCheck.unmet_reasons.length > 0 && (
                <ul className="list-disc list-inside text-[11px] text-slate-500">
                  {eligibilityCheck.unmet_reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <input
            type="text"
            value={gradeLabel}
            onChange={(e) => setGradeLabel(e.target.value)}
            placeholder="Grade Label (e.g. Distinction / Merit / Credit)"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <label className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={overrideEligibility}
              onChange={(e) => setOverrideEligibility(e.target.checked)}
            />
            <span>Audited Eligibility Override</span>
          </label>

          {overrideEligibility && (
            <input
              type="text"
              required
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Mandatory override audit reason..."
              className="w-full px-3 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700"
            />
          )}

          <button
            type="submit"
            disabled={busy || students.length === 0}
            className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold"
          >
            Issue Official HTDA Certificate
          </button>
        </form>

        <div className="lg:col-span-2 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Issued Certificates Registry ({certificates.length})
          </h3>
          {certificates.length === 0 ? (
            <p className="text-slate-500">No graduation certificates issued yet.</p>
          ) : (
            <div className="space-y-2.5">
              {certificates.map((cert) => (
                <div
                  key={cert.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 tabular-nums"
                >
                  <div>
                    <div className="font-mono font-bold text-blue-700 dark:text-amber-400">
                      {cert.certificate_no} &middot; {cert.student_code}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                      {cert.student_name_snapshot} — {cert.course_title_snapshot}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Grade: {cert.grade_label} &middot; Score: {Number(cert.final_score).toFixed(1)}% &middot; Status:{' '}
                      <strong className="uppercase">{cert.status}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    {cert.pdf_download_url && (
                      <button
                        type="button"
                        onClick={() => api.downloadProtectedFile(cert.pdf_download_url!, `${cert.certificate_no}.pdf`)}
                        className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-bold inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        navHistory.pushRoute(
                          { phase: '02', publicPage: 'verify-student' },
                          `/#verify-student/${encodeURIComponent(cert.certificate_no)}`
                        )
                      }
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Verify</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggleCertStatus(cert)}
                      className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1 ${
                        cert.status === 'active'
                          ? 'border border-rose-200 text-rose-600'
                          : 'bg-emerald-600 text-white'
                      }`}
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>{cert.status === 'active' ? 'Revoke' : 'Restore'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
