/**
 * @file NecoAdminPhotocardWorkbenchModal.tsx
 * Multi-File Admin Photo Card Upload & Candidate Matching Workbench for NECO NCEE Phase 5/7.
 *
 * Reuses the verified single-candidate backend endpoint:
 *   POST /api/admin/neco/candidates/:id/upload-photocard
 * (Backend Note: no unmatched server-side admin photocard pool endpoint exists; matching is performed
 * deterministically in-browser against eligible paid batch candidates with inline preview, manual
 * override, duplicate-target protection, and sequential transactional uploads.)
 *
 * Uploaded slips strictly remain locked (`release_status = 'locked'`, `verification_status = 'pending_verification'`)
 * pending independent Maker-Checker verification and Senior Release Approval.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import type { NecoAdminBatchDetailResponse, NecoAdminCandidateDetail } from '../../types';

interface NecoAdminPhotocardWorkbenchModalProps {
  isOpen: boolean;
  onClose: () => void;
  batchReference: string;
  candidates: NecoAdminCandidateDetail[];
  onBatchDetailUpdated: (detail: NecoAdminBatchDetailResponse) => void;
}

type MatchMethod = 'reference' | 'exam_number' | 'serial_or_row' | 'name' | 'manual' | 'unmatched';
type UploadRowStatus = 'pending' | 'uploading' | 'uploaded' | 'error';

interface QueuedPhotocardFile {
  localId: string;
  file: File;
  fileError: string | null;
  candidateId: string;
  matchMethod: MatchMethod;
  examNumber: string;
  note: string;
  status: UploadRowStatus;
  errorMessage: string | null;
  sha256Short: string | null;
  versionNumber: number | null;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB (ResultDocumentService::MAX_PDF_BYTES)
const ALLOWED_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
const TERMINAL_EXCLUDE = ['rejected', 'refunded', 'cancelled'];

function normalizeToken(val: string): string {
  return (val || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokenizeWords(val: string): string[] {
  return (val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function extractExamNumberHint(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '');
  const m = base.match(/(NCEE[\/\-_ ]?\d{4}[\/\-_ ]?\d{3,10})/i);
  if (m) {
    return m[1].replace(/\s+/g, '').replace(/_/g, '/');
  }
  return '';
}

function validatePhotocardFile(file: File): string | null {
  if (!file || file.size <= 0) return 'File is empty (0 bytes).';
  if (file.size > MAX_FILE_BYTES) return 'Exceeds 15 MB limit.';
  const parts = file.name.split('.');
  if (parts.length < 2) return 'Missing file extension (.pdf, .jpg, .png, .webp).';
  const ext = (parts[parts.length - 1] || '').toLowerCase();
  if (!ALLOWED_EXTS.includes(ext)) {
    return `Unsupported extension .${ext}. Use PDF, JPG, PNG, or WEBP.`;
  }
  return null;
}

function autoMatchCandidate(
  fileName: string,
  eligible: NecoAdminCandidateDetail[],
  alreadyClaimedIds: Set<string>
): { candidate: NecoAdminCandidateDetail | null; method: MatchMethod } {
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const normBase = normalizeToken(baseName);
  const fileWords = new Set(tokenizeWords(baseName));

  // Tier 1: Exact application reference match
  for (const c of eligible) {
    if (alreadyClaimedIds.has(c.id)) continue;
    const normRef = normalizeToken(c.application_reference);
    if (normRef && normBase.includes(normRef)) {
      return { candidate: c, method: 'reference' };
    }
  }

  // Tier 2: Existing NECO exam number match
  for (const c of eligible) {
    if (alreadyClaimedIds.has(c.id) || !c.neco_exam_number) continue;
    const normExam = normalizeToken(c.neco_exam_number);
    if (normExam.length >= 4 && normBase.includes(normExam)) {
      return { candidate: c, method: 'exam_number' };
    }
  }

  // Tier 3: Row number token (e.g. ROW_12 / CAND_001 / 001_Surname)
  for (const c of eligible) {
    if (alreadyClaimedIds.has(c.id)) continue;
    const rowStr = String(c.row_number);
    const rowPadded = rowStr.padStart(3, '0');
    const rowPattern = new RegExp(`(?:^|[^0-9])(row|cand|sn)?0*${rowStr}(?:[^0-9]|$)`, 'i');
    if (
      fileWords.has(rowPadded) ||
      fileWords.has(`row${rowStr}`) ||
      fileWords.has(`cand${rowStr}`) ||
      (baseName.match(/^\d{1,3}[_\-\s.]/) && rowPattern.test(baseName))
    ) {
      return { candidate: c, method: 'serial_or_row' };
    }
  }

  // Tier 4: Unambiguous surname + first_name word match
  const nameMatches: NecoAdminCandidateDetail[] = [];
  for (const c of eligible) {
    if (alreadyClaimedIds.has(c.id)) continue;
    const sur = tokenizeWords(c.surname);
    const fir = tokenizeWords(c.first_name);
    if (sur.length > 0 && fir.length > 0) {
      const hasSur = sur.every((w) => fileWords.has(w));
      const hasFir = fir.every((w) => fileWords.has(w));
      if (hasSur && hasFir) {
        nameMatches.push(c);
      }
    }
  }
  if (nameMatches.length === 1) {
    return { candidate: nameMatches[0], method: 'name' };
  }

  return { candidate: null, method: 'unmatched' };
}

function matchBadge(method: MatchMethod): { label: string; cls: string } {
  switch (method) {
    case 'reference':
      return {
        label: 'Ref Match',
        cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
      };
    case 'exam_number':
      return {
        label: 'Exam No Match',
        cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
      };
    case 'serial_or_row':
      return {
        label: 'Serial / Row Match',
        cls: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300',
      };
    case 'name':
      return {
        label: 'Name Match',
        cls: 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300',
      };
    case 'manual':
      return {
        label: 'Manual Match',
        cls: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
    default:
      return {
        label: 'Unmatched',
        cls: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
      };
  }
}

export const NecoAdminPhotocardWorkbenchModal: React.FC<NecoAdminPhotocardWorkbenchModalProps> = ({
  isOpen,
  onClose,
  batchReference,
  candidates,
  onBatchDetailUpdated,
}) => {
  const [rows, setRows] = useState<QueuedPhotocardFile[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'unmatched' | 'matched'>('all');
  const [sharedNote, setSharedNote] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingAll, setUploadingAll] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [previewState, setPreviewState] = useState<{
    name: string;
    mime: string;
    url: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const eligibleCandidates = useMemo(
    () =>
      candidates.filter(
        (c) => c.payment_status === 'paid' && !TERMINAL_EXCLUDE.includes((c.application_status || '').toLowerCase())
      ),
    [candidates]
  );

  const candidateById = useMemo(() => {
    const map = new Map<string, NecoAdminCandidateDetail>();
    eligibleCandidates.forEach((c) => map.set(c.id, c));
    return map;
  }, [eligibleCandidates]);

  const closeLocalPreview = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewState(null);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      closeLocalPreview();
      setRows([]);
      setBanner(null);
      setProgressText(null);
      setSharedNote('');
      setFilterMode('all');
    }
  }, [isOpen, closeLocalPreview]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;

      setRows((prev) => {
        const claimed = new Set<string>(
          prev
            .filter((r) => r.candidateId && r.status !== 'error')
            .map((r) => r.candidateId)
        );
        const existingFileKeys = new Set(prev.map((r) => `${r.file.name}::${r.file.size}`));

        const additions: QueuedPhotocardFile[] = [];
        for (const f of files) {
          const fKey = `${f.name}::${f.size}`;
          if (existingFileKeys.has(fKey)) continue;
          existingFileKeys.add(fKey);

          const fileError = validatePhotocardFile(f);
          let matched: NecoAdminCandidateDetail | null = null;
          let method: MatchMethod = 'unmatched';

          if (!fileError) {
            const res = autoMatchCandidate(f.name, eligibleCandidates, claimed);
            matched = res.candidate;
            method = res.method;
            if (matched) claimed.add(matched.id);
          }

          const examHint = matched?.neco_exam_number || extractExamNumberHint(f.name);
          additions.push({
            localId: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            file: f,
            fileError,
            candidateId: matched?.id || '',
            matchMethod: method,
            examNumber: examHint,
            note: '',
            status: fileError ? 'error' : 'pending',
            errorMessage: fileError,
            sha256Short: null,
            versionNumber: null,
          });
        }
        return [...prev, ...additions];
      });
      setBanner(null);
    },
    [eligibleCandidates]
  );

  // Detect duplicate candidate selections among queued (not-yet-uploaded) rows
  const duplicateCandidateIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (r.candidateId && r.status !== 'uploaded') {
        counts.set(r.candidateId, (counts.get(r.candidateId) || 0) + 1);
      }
    }
    const dups = new Set<string>();
    counts.forEach((cnt, cid) => {
      if (cnt > 1) dups.add(cid);
    });
    return dups;
  }, [rows]);

  const stats = useMemo(() => {
    let matched = 0;
    let unmatched = 0;
    let uploaded = 0;
    let readyToUpload = 0;
    let invalidOrError = 0;
    for (const r of rows) {
      if (r.status === 'uploaded') {
        uploaded++;
      } else if (r.fileError || r.status === 'error') {
        invalidOrError++;
      } else if (!r.candidateId) {
        unmatched++;
      } else {
        matched++;
        if (!duplicateCandidateIds.has(r.candidateId)) {
          readyToUpload++;
        }
      }
    }
    return { total: rows.length, matched, unmatched, uploaded, readyToUpload, invalidOrError };
  }, [rows, duplicateCandidateIds]);

  const visibleRows = useMemo(() => {
    if (filterMode === 'unmatched') {
      return rows.filter((r) => !r.candidateId && r.status !== 'uploaded');
    }
    if (filterMode === 'matched') {
      return rows.filter((r) => !!r.candidateId || r.status === 'uploaded');
    }
    return rows;
  }, [rows, filterMode]);

  const updateRowCandidate = (localId: string, candidateId: string) => {
    const cand = candidateById.get(candidateId);
    setRows((prev) =>
      prev.map((r) =>
        r.localId === localId
          ? {
              ...r,
              candidateId,
              matchMethod: candidateId ? 'manual' : 'unmatched',
              examNumber: r.examNumber || cand?.neco_exam_number || '',
              status: r.fileError ? 'error' : 'pending',
              errorMessage: r.fileError,
            }
          : r
      )
    );
  };

  const updateRowField = (localId: string, patch: Partial<Pick<QueuedPhotocardFile, 'examNumber' | 'note'>>) => {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, ...patch } : r)));
  };

  const removeRow = (localId: string) => {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
  };

  const openFilePreview = (file: File) => {
    closeLocalPreview();
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    setPreviewState({
      name: file.name,
      mime: isPdf ? 'application/pdf' : file.type || 'image/*',
      url,
    });
  };

  const handleUploadAllMatched = async () => {
    if (duplicateCandidateIds.size > 0) {
      setBanner({
        type: 'error',
        text: 'Duplicate candidate target detected. Assign each queued photo card file to a distinct candidate before uploading.',
      });
      return;
    }

    const targets = rows.filter(
      (r) => r.status !== 'uploaded' && !r.fileError && r.candidateId.trim() !== ''
    );
    if (targets.length === 0) {
      setBanner({ type: 'error', text: 'Match at least one valid photo card file to an eligible candidate.' });
      return;
    }

    setUploadingAll(true);
    setBanner(null);
    let successCount = 0;
    let failCount = 0;
    let latestDetail: NecoAdminBatchDetailResponse | null = null;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      setProgressText(`Uploading ${i + 1} of ${targets.length}: ${target.file.name}`);
      setRows((prev) =>
        prev.map((r) => (r.localId === target.localId ? { ...r, status: 'uploading', errorMessage: null } : r))
      );

      try {
        const effectiveNote = [sharedNote.trim(), target.note.trim()].filter(Boolean).join(' · ') || undefined;
        const res = await api.adminUploadNecoCandidatePhotocard(
          target.candidateId,
          target.file,
          target.examNumber.trim() || undefined,
          effectiveNote
        );
        latestDetail = res.detail;
        successCount++;
        setRows((prev) =>
          prev.map((r) =>
            r.localId === target.localId
              ? {
                  ...r,
                  status: 'uploaded',
                  errorMessage: null,
                  sha256Short: res.document.sha256_hash ? res.document.sha256_hash.slice(0, 12) : null,
                  versionNumber: res.document.version_number,
                }
              : r
          )
        );
      } catch (err: unknown) {
        failCount++;
        const msg = err instanceof Error ? err.message : 'Upload failed.';
        setRows((prev) =>
          prev.map((r) =>
            r.localId === target.localId ? { ...r, status: 'error', errorMessage: msg } : r
          )
        );
      }
    }

    if (latestDetail) {
      onBatchDetailUpdated(latestDetail);
    }

    setUploadingAll(false);
    setProgressText(null);
    if (failCount === 0) {
      setBanner({
        type: 'success',
        text: `${successCount} photo card(s) uploaded and locked pending independent Maker-Checker verification.`,
      });
    } else {
      setBanner({
        type: 'error',
        text: `${successCount} uploaded, ${failCount} failed. Review the highlighted errors below.`,
      });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-5 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bulk Photo Card Upload and Candidate Matching Workbench"
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Photo Card Multi-Upload &amp; Matching Workbench
              </h3>
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {batchReference}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Drop multiple NECO photo cards (PDF, JPG, PNG, WEBP up to 15 MB), verify candidate matching, and upload into locked Maker-Checker verification.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploadingAll}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800"
            aria-label="Close workbench"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Governance Notice */}
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Maker-Checker Security Control:</strong> Every matched file commits via the protected single-candidate endpoint and remains strictly <strong>locked</strong> (<code className="font-mono">pending_verification</code>) until an independent staff verifier checks the slip and a senior manager approves release.
            </div>
          </div>

          {banner && (
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                banner.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {banner.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{banner.text}</span>
              </div>
              <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Dropzone + Shared Batch Remark */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (!uploadingAll && e.dataTransfer.files) {
                  addFiles(e.dataTransfer.files);
                }
              }}
              className={`lg:col-span-2 flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition-colors ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/70 dark:border-emerald-400 dark:bg-emerald-500/10'
                  : 'border-slate-300 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40'
              }`}
            >
              <Upload className="h-6 w-6 text-slate-500 dark:text-slate-400" />
              <div className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Drag and drop multiple photo cards here, or browse files
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Tip: Name files with candidate reference (e.g. <span className="font-mono">NCEE-BLK-...pdf</span>), exam number, row/serial number, or <span className="font-mono">Surname_FirstName</span> for automatic matching.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploadingAll || eligibleCandidates.length === 0}
                onClick={() => fileInputRef.current?.click()}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                Select Photo Card Files
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 dark:border-slate-800 dark:bg-slate-800/30 flex flex-col justify-between gap-2.5">
              <div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Eligible Paid Candidates
                </div>
                <div className="mt-0.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {eligibleCandidates.length}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {eligibleCandidates.filter((c) => !c.result_document).length} currently without a slip
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Shared Operator Note (optional)
                </label>
                <input
                  type="text"
                  value={sharedNote}
                  disabled={uploadingAll}
                  onChange={(e) => setSharedNote(e.target.value)}
                  placeholder="e.g. Uploaded from NECO portal batch slip export"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Summary & Filters */}
          {rows.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Files: {stats.total}
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    Ready: {stats.readyToUpload}
                  </span>
                  <span className="text-amber-700 dark:text-amber-400 font-semibold">
                    Unmatched: {stats.unmatched}
                  </span>
                  <span className="text-blue-700 dark:text-blue-400 font-semibold">
                    Uploaded: {stats.uploaded}
                  </span>
                  {stats.invalidOrError > 0 && (
                    <span className="text-rose-700 dark:text-rose-400 font-semibold">
                      Errors: {stats.invalidOrError}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    {(
                      [
                        { id: 'all', label: `All (${rows.length})` },
                        { id: 'unmatched', label: `Needs Match (${stats.unmatched})` },
                        { id: 'matched', label: `Matched / Done (${stats.matched + stats.uploaded})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFilterMode(f.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          filterMode === f.id
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={uploadingAll}
                    onClick={() => setRows([])}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    Clear List
                  </button>
                </div>
              </div>

              {duplicateCandidateIds.size > 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  Multiple queued files are mapped to the same candidate. Assign each file to a unique candidate before uploading.
                </div>
              )}

              {/* Matching Table */}
              <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                      <tr>
                        <th className="px-3.5 py-2.5">Uploaded File</th>
                        <th className="px-3.5 py-2.5">Match</th>
                        <th className="px-3.5 py-2.5 min-w-[260px]">Assigned Candidate</th>
                        <th className="px-3.5 py-2.5 min-w-[155px]">NECO Exam No</th>
                        <th className="px-3.5 py-2.5">Status</th>
                        <th className="px-3.5 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {visibleRows.map((row) => {
                        const badge = matchBadge(row.matchMethod);
                        const isDup = !!row.candidateId && row.status !== 'uploaded' && duplicateCandidateIds.has(row.candidateId);
                        const isPdf = row.file.name.toLowerCase().endsWith('.pdf');
                        const selectedCand = row.candidateId ? candidateById.get(row.candidateId) : undefined;
                        return (
                          <tr key={row.localId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center gap-2">
                                {isPdf ? (
                                  <FileText className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                                ) : (
                                  <ImageIcon className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                                )}
                                <div className="min-w-0">
                                  <div className="max-w-[210px] truncate font-medium text-slate-900 dark:text-white" title={row.file.name}>
                                    {row.file.name}
                                  </div>
                                  <div className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                    {(row.file.size / 1024).toFixed(1)} KB
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <select
                                value={row.candidateId}
                                disabled={uploadingAll || row.status === 'uploaded' || !!row.fileError}
                                onChange={(e) => updateRowCandidate(row.localId, e.target.value)}
                                className={`w-full rounded-lg border bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none disabled:opacity-60 dark:bg-slate-900 dark:text-slate-100 ${
                                  isDup
                                    ? 'border-rose-400 focus:border-rose-500 dark:border-rose-500/60'
                                    : 'border-slate-200 focus:border-emerald-500 dark:border-slate-700'
                                }`}
                              >
                                <option value="">— Select Candidate —</option>
                                {eligibleCandidates.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    #{c.row_number} · {c.full_name} ({c.application_reference})
                                    {c.result_document ? ` [Has v${c.result_document.version_number}]` : ''}
                                  </option>
                                ))}
                              </select>
                              {selectedCand?.result_document && row.status !== 'uploaded' && (
                                <div className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">
                                  Replaces current v{selectedCand.result_document.version_number} ({selectedCand.result_document.verification_status})
                                </div>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <input
                                type="text"
                                value={row.examNumber}
                                disabled={uploadingAll || row.status === 'uploaded' || !!row.fileError}
                                onChange={(e) => updateRowField(row.localId, { examNumber: e.target.value })}
                                placeholder="e.g. NCEE/2026/..."
                                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="px-3.5 py-2.5">
                              {row.status === 'uploading' && (
                                <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-300 font-medium">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  Uploading...
                                </span>
                              )}
                              {row.status === 'uploaded' && (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                                    <FileCheck2 className="h-3 w-3" />
                                    Locked (v{row.versionNumber ?? 1})
                                  </span>
                                  {row.sha256Short && (
                                    <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                      SHA: {row.sha256Short}…
                                    </div>
                                  )}
                                </div>
                              )}
                              {(row.status === 'error' || row.fileError) && (
                                <span className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                                  {row.errorMessage || row.fileError}
                                </span>
                              )}
                              {row.status === 'pending' && !row.fileError && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {row.candidateId ? 'Ready to upload' : 'Awaiting match'}
                                </span>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openFilePreview(row.file)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                                >
                                  <Eye className="h-3 w-3" />
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  disabled={uploadingAll || row.status === 'uploading'}
                                  onClick={() => removeRow(row.localId)}
                                  className="rounded-md border border-slate-200 bg-white p-1 text-slate-500 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                                  aria-label="Remove file"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Inline Preview Sub-Drawer */}
          {previewState && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Local Preview: {previewState.name}
                </span>
                <button
                  type="button"
                  onClick={closeLocalPreview}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Close Preview
                </button>
              </div>
              {previewState.mime.includes('pdf') ? (
                <iframe
                  src={previewState.url}
                  title={previewState.name}
                  className="h-80 w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
                />
              ) : (
                <div className="flex justify-center">
                  <img
                    src={previewState.url}
                    alt={previewState.name}
                    className="max-h-80 rounded-lg border border-slate-200 object-contain dark:border-slate-800"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-600 dark:text-slate-400">
            {progressText ||
              (stats.readyToUpload > 0
                ? `${stats.readyToUpload} matched file(s) ready for sequential upload.`
                : 'Select and match photo card files above to begin uploading.')}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={uploadingAll}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Close
            </button>
            <button
              type="button"
              disabled={uploadingAll || stats.readyToUpload === 0 || duplicateCandidateIds.size > 0}
              onClick={handleUploadAllMatched}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {uploadingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {uploadingAll
                ? 'Uploading...'
                : `Upload ${stats.readyToUpload} Matched Photo Card${stats.readyToUpload === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
