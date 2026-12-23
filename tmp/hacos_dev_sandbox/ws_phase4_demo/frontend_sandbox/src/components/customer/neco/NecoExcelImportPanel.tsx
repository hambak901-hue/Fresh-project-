/**
 * @file NecoExcelImportPanel.tsx
 * Phase 3 — Official NECO .xlsx / .csv Template Downloader + Dry-Run Validation Preview + Commit.
 */

import React, { useRef, useState } from 'react';
import { api } from '../../../lib/api';
import type {
  NecoBatchCandidateItem,
  NecoBatchKpi,
  NecoBatchSummary,
  NecoExcelImportResponse,
} from '../../../types';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';

interface NecoExcelImportPanelProps {
  open: boolean;
  batchId: string;
  sessionId: string;
  currentCandidateCount: number;
  onClose: () => void;
  onCommitted: (payload: {
    batch?: NecoBatchSummary;
    kpi?: NecoBatchKpi;
    candidates?: NecoBatchCandidateItem[];
    message: string;
  }) => void;
}

export function NecoExcelImportPanel({
  open,
  batchId,
  sessionId,
  currentCandidateCount,
  onClose,
  onCommitted,
}: NecoExcelImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [downloadingFormat, setDownloadingFormat] = useState<'xlsx' | 'csv' | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [commitBusy, setCommitBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<NecoExcelImportResponse | null>(null);

  if (!open) return null;

  const handleDownloadTemplate = async (format: 'xlsx' | 'csv') => {
    setErrorMsg(null);
    setDownloadingFormat(format);
    try {
      await api.downloadNecoTemplate(format, sessionId);
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to download ${format.toUpperCase()} template.`);
    } finally {
      setDownloadingFormat(null);
    }
  };

  const handleRunPreview = async (file: File) => {
    setSelectedFile(file);
    setErrorMsg(null);
    setPreviewData(null);
    setPreviewBusy(true);
    try {
      const res = await api.importNecoBatchExcel(batchId, file, 'preview');
      setPreviewData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to parse spreadsheet. Ensure you use the official HAMBAK NECO template.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!selectedFile) return;
    setErrorMsg(null);
    setCommitBusy(true);
    try {
      const res = await api.importNecoBatchExcel(batchId, selectedFile, 'commit');
      onCommitted({
        batch: res.batch,
        kpi: res.kpi,
        candidates: res.candidates,
        message:
          res.message ||
          `Imported ${res.imported_count ?? 0} candidate rows (${res.auto_matched_passports ?? 0} passports auto-matched).`,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to commit imported spreadsheet rows.');
    } finally {
      setCommitBusy(false);
    }
  };

  const remainingCapacity = Math.max(0, 500 - currentCandidateCount);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl my-auto max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Bulk Candidate Import (.xlsx / .csv)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Supports up to 500 candidates per batch · Remaining draft slots:{' '}
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {remainingCapacity}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Excel import modal"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {errorMsg && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 1: Official Templates */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                Step 1 · Download Official NECO NCEE Bulk Template
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                The `.xlsx` workbook includes Sheet 1 (<span className="font-mono">Candidates_Import</span> with text-formatted NIN/DOB/serial columns) and Sheet 2 (<span className="font-mono">Reference_Codes</span>) listing valid Centre &amp; Unity College codes for this session.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                disabled={downloadingFormat !== null}
                onClick={() => handleDownloadTemplate('xlsx')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {downloadingFormat === 'xlsx' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Download .XLSX Template</span>
              </button>
              <button
                type="button"
                disabled={downloadingFormat !== null}
                onClick={() => handleDownloadTemplate('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {downloadingFormat === 'csv' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Download .CSV</span>
              </button>
            </div>
          </div>

          {/* Step 2: Upload & Dry-Run Preview */}
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 text-center space-y-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleRunPreview(f);
                e.target.value = '';
              }}
            />
            <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 flex items-center justify-center mx-auto">
              {previewBusy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Step 2 · Select Completed .xlsx or .csv File for Dry-Run Validation (Max 5 MB)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedFile
                  ? `Selected: ${selectedFile.name} (${(selectedFile.size / 1024).toFixed(1)} KB)`
                  : 'Macros (.xlsm) and formula-prefixed injection cells are blocked automatically.'}
              </p>
            </div>
            <button
              type="button"
              disabled={previewBusy || commitBusy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{previewBusy ? 'Validating Spreadsheet...' : selectedFile ? 'Choose Another File' : 'Select Spreadsheet'}</span>
            </button>
          </div>

          {/* Dry-Run Preview Table */}
          {previewData && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Parsed Rows</div>
                  <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {previewData.total_rows ?? previewData.rows?.length ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 p-3">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Valid Biodata</div>
                  <div className="text-base font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-200">
                    {previewData.valid_count}
                  </div>
                </div>
                <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/10 p-3">
                  <div className="text-[11px] text-rose-700 dark:text-rose-300">Needs Fix</div>
                  <div className="text-base font-bold font-mono tabular-nums text-rose-800 dark:text-rose-200">
                    {previewData.invalid_count}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50/60 dark:bg-amber-500/10 p-3">
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">Awaiting Photo Match</div>
                  <div className="text-base font-bold font-mono tabular-nums text-amber-800 dark:text-amber-200">
                    {previewData.needs_passport_count ?? previewData.valid_count}
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800">
                      <tr className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-3">Row</th>
                        <th className="py-2 px-3">Serial</th>
                        <th className="py-2 px-3">Candidate Name</th>
                        <th className="py-2 px-3">Sex · DOB</th>
                        <th className="py-2 px-3">Origin / Centre</th>
                        <th className="py-2 px-3">Passport File</th>
                        <th className="py-2 px-3">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(previewData.rows || []).map((row) => (
                        <tr
                          key={row.excel_row_number}
                          className={
                            row.status === 'invalid'
                              ? 'bg-rose-50/60 dark:bg-rose-500/5'
                              : 'bg-white dark:bg-slate-900'
                          }
                        >
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {row.excel_row_number}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">
                            {row.serial_no || '—'}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                            {row.surname} {row.first_name} {row.middle_name || ''}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {row.gender || '?'} · {row.date_of_birth || '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                            {row.state_of_origin || '—'} · {row.exam_centre_code || 'No Centre'}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {row.passport_filename || '—'}
                          </td>
                          <td className="py-2 px-3">
                            {row.status === 'valid' ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="w-3 h-3" />
                                Biodata OK
                              </span>
                            ) : (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-500/30 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                  Needs Fix
                                </span>
                                <ul className="text-[11px] text-rose-700 dark:text-rose-300 space-y-0.5">
                                  {(row.errors || []).slice(0, 3).map((er, i) => (
                                    <li key={i}>
                                      {typeof er === 'string' ? er : `${er.field}: ${er.message}`}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Committed rows enter the draft batch immediately; invalid rows remain flagged until edited inline.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={commitBusy}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!previewData || commitBusy || previewBusy}
              onClick={handleCommit}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {commitBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>
                Commit {previewData?.total_rows ?? previewData?.rows?.length ?? 0} Row(s) to Draft Batch
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
