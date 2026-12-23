/**
 * @file NecoMultiPassportWorkbench.tsx
 * Phase 3 — Chunked Multi-Passport Uploader (10 files per sequential chunk, server cap <= 20)
 * + 4-Tier Auto-Matcher Summary + SHA-256 Duplicate Photo Alert + Visual Passport Assigner.
 * All protected passport previews load via Bearer-authenticated fetch -> URL.createObjectURL.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import type {
  NecoBatchCandidateItem,
  NecoBatchKpi,
  NecoBatchPassportUploadResultItem,
  NecoUnmatchedPassportItem,
} from '../../../types';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Link2,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';

interface NecoMultiPassportWorkbenchProps {
  open: boolean;
  batchId: string;
  candidates: NecoBatchCandidateItem[];
  onClose: () => void;
  onBatchUpdated: (payload: {
    kpi?: NecoBatchKpi;
    candidates?: NecoBatchCandidateItem[];
    message?: string;
  }) => void;
}

const CHUNK_SIZE = 10;

export function NecoMultiPassportWorkbench({
  open,
  batchId,
  candidates,
  onClose,
  onBatchUpdated,
}: NecoMultiPassportWorkbenchProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlsRef = useRef<Record<string, string>>({});

  const [uploading, setUploading] = useState(false);
  const [totalFilesQueued, setTotalFilesQueued] = useState(0);
  const [processedFilesCount, setProcessedFilesCount] = useState(0);
  const [chunkSummary, setChunkSummary] = useState<{
    uploaded: number;
    matched: number;
    unmatched: number;
    rejected: number;
  }>({ uploaded: 0, matched: 0, unmatched: 0, rejected: 0 });

  const [uploadResults, setUploadResults] = useState<NecoBatchPassportUploadResultItem[]>([]);
  const [duplicateWarnings, setDuplicateWarnings] = useState<string[]>([]);
  const [unmatchedPassports, setUnmatchedPassports] = useState<NecoUnmatchedPassportItem[]>([]);
  const [loadingPool, setLoadingPool] = useState(false);
  const [blobThumbs, setBlobThumbs] = useState<Record<string, string>>({});
  const [selectedCandidateMap, setSelectedCandidateMap] = useState<Record<string, string>>({});
  const [assigningDocId, setAssigningDocId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const revokeAllThumbs = useCallback(() => {
    Object.values(blobUrlsRef.current).forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
      }
    });
    blobUrlsRef.current = {};
    setBlobThumbs({});
  }, []);

  const loadPoolThumbnails = useCallback(async (items: NecoUnmatchedPassportItem[]) => {
    const nextThumbs: Record<string, string> = {};
    for (const item of items) {
      if (blobUrlsRef.current[item.id]) {
        nextThumbs[item.id] = blobUrlsRef.current[item.id];
        continue;
      }
      try {
        const res = await api.fetchNecoPassportBlobUrl(item.file_url || item.id);
        blobUrlsRef.current[item.id] = res.blobUrl;
        nextThumbs[item.id] = res.blobUrl;
      } catch {
      }
    }
    setBlobThumbs({ ...blobUrlsRef.current, ...nextThumbs });
  }, []);

  const fetchUnmatchedPool = useCallback(async () => {
    if (!batchId) return;
    setLoadingPool(true);
    try {
      const res = await api.listNecoBatchUnmatchedPassports(batchId);
      const list = res.unmatched_passports || [];
      setUnmatchedPassports(list);
      await loadPoolThumbnails(list);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load unmatched passport pool.');
    } finally {
      setLoadingPool(false);
    }
  }, [batchId, loadPoolThumbnails]);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setStatusMsg(null);
      fetchUnmatchedPool();
    } else {
      revokeAllThumbs();
    }
    return () => {
      if (!open) revokeAllThumbs();
    };
  }, [open, fetchUnmatchedPool, revokeAllThumbs]);

  useEffect(() => {
    return () => revokeAllThumbs();
  }, [revokeAllThumbs]);

  const sortedCandidateOptions = useMemo(() => {
    return [...candidates].sort((a, b) => {
      const aMissing = a.passport_document_ref ? 1 : 0;
      const bMissing = b.passport_document_ref ? 1 : 0;
      if (aMissing !== bMissing) return aMissing - bMissing;
      return (a.row_number ?? 0) - (b.row_number ?? 0);
    });
  }, [candidates]);

  if (!open) return null;

  const handleBulkFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const allFiles = Array.from(fileList);

    setErrorMsg(null);
    setStatusMsg(null);
    setUploading(true);
    setTotalFilesQueued(allFiles.length);
    setProcessedFilesCount(0);
    setUploadResults([]);
    setDuplicateWarnings([]);
    setChunkSummary({ uploaded: 0, matched: 0, unmatched: 0, rejected: 0 });

    let accUploaded = 0;
    let accMatched = 0;
    let accUnmatched = 0;
    let accRejected = 0;
    const accWarnings = new Set<string>();
    const accResults: NecoBatchPassportUploadResultItem[] = [];
    let latestKpi: NecoBatchKpi | undefined;
    let latestCandidates: NecoBatchCandidateItem[] | undefined;
    let latestPool: NecoUnmatchedPassportItem[] = unmatchedPassports;

    try {
      for (let i = 0; i < allFiles.length; i += CHUNK_SIZE) {
        const chunk = allFiles.slice(i, i + CHUNK_SIZE);
        const res = await api.uploadNecoBatchPassports(batchId, chunk);

        accUploaded += res.uploaded_count || 0;
        accMatched += res.matched_count || 0;
        accUnmatched += res.unmatched_count || 0;
        accRejected += res.rejected_count || 0;
        (res.duplicate_warnings || []).forEach((w) => accWarnings.add(w));
        (res.results || []).forEach((r) => accResults.push(r));

        latestKpi = res.kpi;
        latestCandidates = res.candidates;
        latestPool = res.unmatched_passports || latestPool;

        setProcessedFilesCount(Math.min(i + chunk.length, allFiles.length));
        setChunkSummary({
          uploaded: accUploaded,
          matched: accMatched,
          unmatched: accUnmatched,
          rejected: accRejected,
        });
        setDuplicateWarnings(Array.from(accWarnings));
        setUploadResults([...accResults]);
        setUnmatchedPassports(latestPool);
      }

      await loadPoolThumbnails(latestPool);
      onBatchUpdated({
        kpi: latestKpi,
        candidates: latestCandidates,
        message: `Processed ${allFiles.length} passport file(s): ${accMatched} auto-matched, ${accUnmatched} in pool, ${accRejected} rejected.`,
      });
      setStatusMsg(
        `Upload complete: ${accMatched} auto-matched, ${accUnmatched} waiting in Visual Assigner, ${accRejected} rejected.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Chunked passport upload was interrupted.');
    } finally {
      setUploading(false);
    }
  };

  const handleAssign = async (docId: string) => {
    const targetCandidateId = selectedCandidateMap[docId];
    if (!targetCandidateId) {
      setErrorMsg('Please select a candidate before clicking Assign.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setAssigningDocId(docId);
    try {
      const res = await api.assignNecoBatchPassport(batchId, targetCandidateId, docId);
      if (res.duplicate_warning) {
        setDuplicateWarnings((prev) => Array.from(new Set([...prev, res.duplicate_warning as string])));
      }
      setUnmatchedPassports(res.unmatched_passports || []);
      await loadPoolThumbnails(res.unmatched_passports || []);
      const refreshed = await api.getNecoBatch(batchId);
      onBatchUpdated({
        kpi: refreshed.kpi,
        candidates: refreshed.candidates,
        message: res.message || 'Passport assigned to candidate.',
      });
      setStatusMsg(res.message || 'Passport photograph assigned.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to assign passport to selected candidate.');
    } finally {
      setAssigningDocId(null);
    }
  };

  const progressPct = totalFilesQueued > 0 ? Math.round((processedFilesCount / totalFilesQueued) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl my-auto max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Multi-Passport Bulk Uploader &amp; Visual Assigner
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Files upload in sequential chunks of {CHUNK_SIZE} · Auto-matches by declared filename, serial/ref, 11-digit NIN hash, or Surname_FirstName.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close passport workbench"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {statusMsg && (
            <div className="rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {duplicateWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Duplicate Passport Image Checksum Warning (SHA-256)</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {duplicateWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Upload Zone */}
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 p-5 text-center space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,image/jpeg,image/png"
              className="hidden"
              onChange={(e) => {
                handleBulkFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 flex items-center justify-center mx-auto">
              {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Select Candidate Passport Photographs (JPG / PNG, under 1 MB, 150x150 – 2500x2500 px)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Example names: <span className="font-mono">001.jpg</span>, <span className="font-mono">ADEBAYO_OLUWASEUN.png</span>, or the exact <span className="font-mono">passport_filename</span> from your Excel sheet.
              </p>
            </div>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploading ? `Uploading ${processedFilesCount} / ${totalFilesQueued}...` : 'Select Multiple Passports'}</span>
            </button>

            {totalFilesQueued > 0 && (
              <div className="max-w-md mx-auto space-y-1.5 pt-1 text-left">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  <span>
                    Progress: {processedFilesCount} / {totalFilesQueued} files
                  </span>
                  <span>{progressPct}%</span>
                </div>
                <div className="w-full h-2 rounded-sm bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="grid grid-cols-4 gap-2 pt-1 text-[11px] font-mono tabular-nums text-center">
                  <div className="rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 py-1">
                    Up: {chunkSummary.uploaded}
                  </div>
                  <div className="rounded bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 py-1 text-emerald-700 dark:text-emerald-300">
                    Matched: {chunkSummary.matched}
                  </div>
                  <div className="rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 py-1 text-amber-700 dark:text-amber-300">
                    Pool: {chunkSummary.unmatched}
                  </div>
                  <div className="rounded bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 py-1 text-rose-700 dark:text-rose-300">
                    Rejected: {chunkSummary.rejected}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Last Upload Chunk Log */}
          {uploadResults.length > 0 && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Recent Upload &amp; Auto-Match Results ({uploadResults.length})
              </div>
              <div className="max-h-44 overflow-auto divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {uploadResults.map((res, idx) => (
                  <div key={idx} className="px-3.5 py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-slate-900 dark:text-white truncate">{res.original_name}</div>
                      {res.matched_candidate_name && (
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                          Matched Tier {res.match_tier}: {res.matched_candidate_name} ({res.matched_candidate_ref})
                        </div>
                      )}
                      {res.error && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400">{res.error}</div>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        res.status === 'matched'
                          ? 'border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                          : res.status === 'unmatched'
                          ? 'border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300'
                          : 'border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {res.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Visual Passport Assigner */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Visual Passport Assigner ({unmatchedPassports.length} Unmatched in Pool)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Assign any unmatched photograph below directly to a candidate missing a passport.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchUnmatchedPool}
                disabled={loadingPool}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingPool ? 'animate-spin' : ''}`} />
                <span>Refresh Pool</span>
              </button>
            </div>

            {unmatchedPassports.length === 0 ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                No unmatched passports waiting in this batch pool.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {unmatchedPassports.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-2.5"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-14 h-16 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 overflow-hidden flex items-center justify-center shrink-0">
                        {blobThumbs[item.id] ? (
                          <img
                            src={blobThumbs[item.id]}
                            alt={item.original_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Camera className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate">
                          {item.original_name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {(item.file_size / 1024).toFixed(1)} KB
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedCandidateMap[item.id] || ''}
                        onChange={(e) =>
                          setSelectedCandidateMap((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="flex-1 min-w-0 px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="">Choose candidate...</option>
                        {sortedCandidateOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.passport_document_ref ? '[Has Photo] ' : '[Needs Photo] '}
                            {c.serial_no ? `#${c.serial_no} ` : ''}
                            {c.surname} {c.first_name} ({c.application_reference})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={assigningDocId === item.id || !selectedCandidateMap[item.id]}
                        onClick={() => handleAssign(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                      >
                        {assigningDocId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5" />
                        )}
                        <span>Assign</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
