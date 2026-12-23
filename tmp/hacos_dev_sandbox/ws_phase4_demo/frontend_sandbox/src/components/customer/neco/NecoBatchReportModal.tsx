/**
 * @file NecoBatchReportModal.tsx
 * Phase 3 — School Bulk Batch Summary Report (Print View + Formula-Safe CSV Export).
 * Strictly omits internal fulfilment costs and contains zero payment/checkout actions.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import type { NecoBatchReportResponse } from '../../../types';
import { Download, FileText, Loader2, Printer, X } from 'lucide-react';

interface NecoBatchReportModalProps {
  open: boolean;
  batchId: string;
  onClose: () => void;
}

function formatNaira(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₦0.00';
  return `₦${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function NecoBatchReportModal({ open, batchId, onClose }: NecoBatchReportModalProps) {
  const [report, setReport] = useState<NecoBatchReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloadingCsv, setDownloadingCsv] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getNecoBatchReport(batchId);
      setReport(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to generate school batch report.');
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    if (open) loadReport();
  }, [open, loadReport]);

  if (!open) return null;

  const handleDownloadCsv = async () => {
    setErrorMsg(null);
    setDownloadingCsv(true);
    try {
      await api.downloadNecoBatchReportCsv(batchId, report?.batch?.batch_reference);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to download CSV report.');
    } finally {
      setDownloadingCsv(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-6xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl my-auto max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                School Bulk Registration Report
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Print-ready school cohort register and formula-safe CSV export.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={downloadingCsv || loading || !report}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {downloadingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={loading || !report}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report modal"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {errorMsg && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <span>Generating school batch summary...</span>
            </div>
          ) : report ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 text-xs space-y-1">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {report.school_profile?.school_name || report.batch.school_name || 'Registered School'}
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">
                    {report.school_profile?.address || ''} · {report.school_profile?.lga || ''}, {report.school_profile?.state || ''}
                  </div>
                  <div className="text-slate-600 dark:text-slate-400 font-mono">
                    Contact: {report.school_profile?.contact_person || '—'} · {report.school_profile?.phone_number || '—'}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 text-xs space-y-1 font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Batch Ref:</span>
                    <span className="font-semibold text-slate-900 dark:text-white">{report.batch.batch_reference}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Candidates / Ready / Fix:</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {report.summary.total_candidates} / {report.summary.valid_count} / {report.summary.invalid_count}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Estimated Fee (Unpaid Draft):</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatNaira(report.summary.estimated_total_amount)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <tr>
                        <th className="py-2 px-2.5">#</th>
                        <th className="py-2 px-2.5">Ref / Serial</th>
                        <th className="py-2 px-2.5">Full Name</th>
                        <th className="py-2 px-2.5">Sex · DOB</th>
                        <th className="py-2 px-2.5">NIN</th>
                        <th className="py-2 px-2.5">Centre</th>
                        <th className="py-2 px-2.5">6 Choices (NC/NE/NW/SE/SS/SW)</th>
                        <th className="py-2 px-2.5">Photo</th>
                        <th className="py-2 px-2.5">Status</th>
                        <th className="py-2 px-2.5 text-right">Fee</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {report.candidates.map((c) => (
                        <tr key={c.application_reference} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2 px-2.5 font-mono tabular-nums text-slate-500">{c.row_number}</td>
                          <td className="py-2 px-2.5 font-mono text-[11px]">
                            <div className="font-semibold text-slate-900 dark:text-white">{c.application_reference}</div>
                            {c.serial_no && <div className="text-slate-500">S/N: {c.serial_no}</div>}
                          </td>
                          <td className="py-2 px-2.5 font-medium text-slate-900 dark:text-white">{c.full_name}</td>
                          <td className="py-2 px-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {c.gender} · {c.date_of_birth}
                          </td>
                          <td className="py-2 px-2.5 font-mono text-slate-600 dark:text-slate-300">
                            {c.nin_masked || '—'}
                          </td>
                          <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">
                            {c.exam_centre_code || '—'}
                          </td>
                          <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {[c.choice_nc_code, c.choice_ne_code, c.choice_nw_code, c.choice_se_code, c.choice_ss_code, c.choice_sw_code]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </td>
                          <td className="py-2 px-2.5 font-mono text-[11px]">
                            <span
                              className={
                                c.passport_status === 'uploaded'
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-amber-700 dark:text-amber-300'
                              }
                            >
                              {c.passport_status}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-[11px]">
                            <div>{c.validation_status}</div>
                            <div className="text-slate-500 font-mono">
                              {c.application_status} · {c.payment_status}
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                            {formatNaira(c.unit_price)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
