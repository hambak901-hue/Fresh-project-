import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../lib/api';
import { hasManualPermission } from '../../lib/manualPermissions';
import { NecoAdminPhotocardWorkbenchModal } from './NecoAdminPhotocardWorkbenchModal';
import { NecoCatalogAdminSection } from './NecoCatalogAdminSection';
import type {
  ManualNoteCategory,
  NecoAdminBatchDetailResponse,
  NecoAdminBatchSummary,
  NecoAdminCandidateDetail,
  NecoAdminQueueKpis,
} from '../../types';

interface NecoAdminFulfilmentSectionProps {
  currentUser: {
    id?: string;
    role?: string;
    full_name?: string;
    email?: string;
    permissions?: string[];
  } | null;
}

const fmtNaira = (val: number | undefined | null): string =>
  `₦${Number(val ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtDateTime = (val: string | null | undefined): string => {
  if (!val) return '—';
  const d = new Date(val.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const statusBadgeClass = (status: string): string => {
  const s = (status || '').toLowerCase();
  if (s === 'completed' || s === 'verified' || s === 'released') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
  }
  if (s === 'processing' || s === 'under_review' || s === 'assigned' || s === 'photocard_uploaded') {
    return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30';
  }
  if (s === 'pending' || s === 'pending_verification' || s === 'query_required') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
  }
  if (s === 'rejected' || s === 'refunded' || s === 'cancelled' || s === 'failed') {
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
};

const prettyStatus = (status: string): string =>
  (status || 'unknown')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const TERMINAL_BATCH = ['completed', 'rejected', 'refunded', 'cancelled'];
const TERMINAL_CAND = ['completed', 'rejected', 'refunded', 'cancelled'];
const ZONES: Array<'NC' | 'NE' | 'NW' | 'SE' | 'SS' | 'SW'> = ['NC', 'NE', 'NW', 'SE', 'SS', 'SW'];

export const NecoAdminFulfilmentSection: React.FC<NecoAdminFulfilmentSectionProps> = ({ currentUser }) => {
  // Queue state
  const [queueType, setQueueType] = useState<'all' | 'individual' | 'school_bulk'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [verifFilter, setVerifFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [orders, setOrders] = useState<NecoAdminBatchSummary[]>([]);
  const [totalOrders, setTotalOrders] = useState<number>(0);
  const [kpis, setKpis] = useState<NecoAdminQueueKpis | null>(null);
  const [queueLoading, setQueueLoading] = useState<boolean>(true);
  const [queueError, setQueueError] = useState<string | null>(null);

  // Selected workspace state
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [detail, setDetail] = useState<NecoAdminBatchDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailTab, setDetailTab] = useState<'candidates' | 'notes' | 'history' | 'payments'>('candidates');
  const [expandedCandidateId, setExpandedCandidateId] = useState<string | null>(null);
  const [candidateSearch, setCandidateSearch] = useState<string>('');
  const [candidatePage, setCandidatePage] = useState<number>(1);
  const ADMIN_CAND_PAGE_SIZE = 25;

  // Inline feedback banner (replaces window.alert)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  // Remita RRR / quota reference form
  const [remitaRrr, setRemitaRrr] = useState('');
  const [quotaRef, setQuotaRef] = useState('');
  const [quotaSlots, setQuotaSlots] = useState('');
  const [markProcessing, setMarkProcessing] = useState(false);

  // Staff assignment
  const [assignStaffId, setAssignStaffId] = useState('');
  const [assignReason, setAssignReason] = useState('');

  // Internal notes
  const [noteContent, setNoteContent] = useState('');
  const [noteCategory, setNoteCategory] = useState<ManualNoteCategory>('general');

  // Modals
  const [previewModal, setPreviewModal] = useState<{
    title: string;
    subtitle?: string;
    blobUrl: string | null;
    contentType: string;
    loading: boolean;
    error: string | null;
    downloadUrl?: string;
    downloadName?: string;
  } | null>(null);

  const [uploadModal, setUploadModal] = useState<{
    candidate: NecoAdminCandidateDetail;
    examNo: string;
    note: string;
    file: File | null;
  } | null>(null);

  const [verifyModal, setVerifyModal] = useState<{
    candidate: NecoAdminCandidateDetail;
    decision: 'verify' | 'reject';
    notes: string;
  } | null>(null);

  const [statusModal, setStatusModal] = useState<{
    candidate: NecoAdminCandidateDetail;
    status: 'under_review' | 'processing' | 'query_required';
    clarificationNote: string;
    examNo: string;
  } | null>(null);

  const [approveModal, setApproveModal] = useState<{
    candidateId?: string;
    label: string;
    notes: string;
  } | null>(null);

  const [rejectModal, setRejectModal] = useState<{
    reason: string;
  } | null>(null);

  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [adminViewMode, setAdminViewMode] = useState<'queue' | 'catalog'>('queue');

  const blobUrlRef = useRef<string | null>(null);

  // Permissions
  const canClaim = hasManualPermission(currentUser, 'manual_fulfilment.claim');
  const canAssign = hasManualPermission(currentUser, 'manual_fulfilment.assign');
  const canProcess = hasManualPermission(currentUser, 'manual_fulfilment.process');
  const canQuery = hasManualPermission(currentUser, 'manual_fulfilment.query');
  const canUpload = hasManualPermission(currentUser, 'manual_fulfilment.upload_result');
  const canVerify = hasManualPermission(currentUser, 'manual_fulfilment.verify_result');
  const canReject = hasManualPermission(currentUser, 'manual_fulfilment.reject');
  const canManageCatalog = useMemo(() => {
    const role = (currentUser?.role || '').toLowerCase();
    const perms = Array.isArray(currentUser?.permissions) ? currentUser.permissions : [];
    return role === 'superadmin' || perms.includes('*') || perms.includes('services');
  }, [currentUser]);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  }, []);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    setQueueError(null);
    try {
      const res = await api.adminListNecoQueue({
        registration_type: queueType,
        status: statusFilter,
        verification_status: verifFilter,
        assignee: assigneeFilter,
        search: searchQuery,
        limit: 50,
      });
      setOrders(res.orders || []);
      setTotalOrders(res.total || 0);
      setKpis(res.kpis || null);
    } catch (e: unknown) {
      setQueueError(e instanceof Error ? e.message : 'Failed to load NECO NCEE fulfilment queue.');
    } finally {
      setQueueLoading(false);
    }
  }, [queueType, statusFilter, verifFilter, assigneeFilter, searchQuery]);

  const loadBatchDetail = useCallback(async (batchId: string) => {
    setDetailLoading(true);
    try {
      const res = await api.adminGetNecoBatchDetail(batchId);
      setDetail(res);
      setRemitaRrr(res.batch.remita_rrr || '');
      setQuotaRef(res.batch.neco_quota_reference || '');
      setQuotaSlots(
        res.batch.quota_slots_purchased !== null && res.batch.quota_slots_purchased !== undefined
          ? String(res.batch.quota_slots_purchased)
          : ''
      );
      setAssignStaffId(res.batch.assigned_to || '');
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to load NECO batch details.');
    } finally {
      setDetailLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  const openBatch = (batchId: string) => {
    setSelectedBatchId(batchId);
    setDetailTab('candidates');
    setExpandedCandidateId(null);
    setCandidateSearch('');
    setCandidatePage(1);
    loadBatchDetail(batchId);
  };

  const closeBatch = () => {
    setSelectedBatchId(null);
    setDetail(null);
    loadQueue();
  };

  const openProtectedPreview = async (
    url: string,
    title: string,
    subtitle?: string,
    downloadName?: string
  ) => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setPreviewModal({
      title,
      subtitle,
      blobUrl: null,
      contentType: '',
      loading: true,
      error: null,
      downloadUrl: url,
      downloadName,
    });
    try {
      const { blobUrl, contentType } = await api.fetchProtectedBlobUrl(url);
      blobUrlRef.current = blobUrl;
      setPreviewModal({
        title,
        subtitle,
        blobUrl,
        contentType,
        loading: false,
        error: null,
        downloadUrl: url,
        downloadName,
      });
    } catch (e: unknown) {
      setPreviewModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: e instanceof Error ? e.message : 'Unable to load secure document preview.',
            }
          : null
      );
    }
  };

  const closePreview = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setPreviewModal(null);
  };

  // Actions reusing existing HambakManualController endpoints
  const handleClaim = async (action: 'claim' | 'unclaim') => {
    if (!detail) return;
    setActionBusy(action);
    try {
      await api.claimManualFulfilmentOrder('neco_ncee', detail.batch.id, action);
      showToast('success', action === 'claim' ? 'Order claimed successfully.' : 'Order released back to queue.');
      await loadBatchDetail(detail.batch.id);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Claim action failed.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleAssign = async () => {
    if (!detail || !assignStaffId) return;
    setActionBusy('assign');
    try {
      await api.assignManualFulfilmentOrder('neco_ncee', detail.batch.id, assignStaffId, assignReason.trim() || undefined);
      setAssignReason('');
      showToast('success', 'Order assigned successfully.');
      await loadBatchDetail(detail.batch.id);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Assignment failed.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleAcceptAssignment = async () => {
    if (!detail) return;
    setActionBusy('accept');
    try {
      await api.acceptManualFulfilmentAssignment('neco_ncee', detail.batch.id, 'accept');
      showToast('success', 'Assignment accepted.');
      await loadBatchDetail(detail.batch.id);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to accept assignment.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !noteContent.trim()) return;
    setActionBusy('note');
    try {
      await api.addManualFulfilmentNote('neco_ncee', detail.batch.id, noteContent.trim(), noteCategory);
      setNoteContent('');
      showToast('success', 'Internal note added.');
      await loadBatchDetail(detail.batch.id);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to save internal note.');
    } finally {
      setActionBusy(null);
    }
  };

  // Phase 5 NECO-specific actions
  const handleSaveQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionBusy('quota');
    try {
      const updated = await api.adminSaveNecoQuotaReference(detail.batch.id, {
        remita_rrr: remitaRrr.trim(),
        neco_quota_reference: quotaRef.trim(),
        quota_slots_purchased: quotaSlots.trim() !== '' ? Number(quotaSlots) : null,
        mark_processing: markProcessing,
      });
      setDetail(updated);
      setMarkProcessing(false);
      showToast('success', 'NECO portal quota reference saved.');
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to save quota reference.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleExportCsv = async () => {
    if (!detail) return;
    setActionBusy('csv');
    try {
      await api.adminDownloadNecoOperatorSheet(detail.batch.id, detail.batch.batch_reference);
      showToast('success', 'Formula-safe operator CSV sheet downloaded.');
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to download operator CSV.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleDownloadPassportsZip = async () => {
    if (!detail) return;
    setActionBusy('zip');
    try {
      await api.adminDownloadNecoPassportsZip(detail.batch.id, detail.batch.batch_reference);
      showToast('success', 'Candidate passports ZIP archive downloaded.');
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to download passports ZIP.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSubmitCandidateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModal) return;
    setActionBusy('cand_status');
    try {
      const updated = await api.adminUpdateNecoCandidateStatus(statusModal.candidate.id, {
        status: statusModal.status,
        clarification_note: statusModal.clarificationNote.trim() || undefined,
        neco_exam_number: statusModal.examNo.trim() || undefined,
      });
      setDetail(updated);
      setStatusModal(null);
      showToast('success', 'Candidate status updated.');
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Failed to update candidate status.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSubmitPhotocardUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadModal || !uploadModal.file) return;
    setActionBusy('upload_pc');
    try {
      const res = await api.adminUploadNecoCandidatePhotocard(
        uploadModal.candidate.id,
        uploadModal.file,
        uploadModal.examNo.trim() || undefined,
        uploadModal.note.trim() || undefined
      );
      setDetail(res.detail);
      setUploadModal(null);
      showToast('success', 'Photo card uploaded (locked pending independent verification).');
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Photo card upload failed.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSubmitVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyModal) return;
    setActionBusy('verify_pc');
    try {
      const updated = await api.adminVerifyNecoCandidatePhotocard(
        verifyModal.candidate.id,
        verifyModal.decision,
        verifyModal.notes.trim()
      );
      setDetail(updated);
      setVerifyModal(null);
      showToast(
        'success',
        verifyModal.decision === 'verify'
          ? 'Photo card verified. Ready for senior release approval.'
          : 'Photo card rejected and flagged for re-upload.'
      );
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Verification action failed.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !approveModal) return;
    setActionBusy('approve');
    try {
      const res = await api.adminApproveNecoCompletion(detail.batch.id, {
        candidate_id: approveModal.candidateId,
        notes: approveModal.notes.trim() || undefined,
      });
      setDetail(res.detail);
      setApproveModal(null);
      showToast(
        'success',
        res.approval.batch_completed
          ? 'Batch completion approved and photo cards released.'
          : `Released ${res.approval.released_count} candidate photo card.`
      );
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Completion approval blocked.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !rejectModal) return;
    setActionBusy('reject');
    try {
      const res = await api.adminRejectNecoBatch(detail.batch.id, rejectModal.reason.trim());
      setDetail(res.detail);
      setRejectModal(null);
      showToast(
        'success',
        `Batch rejected. ${fmtNaira(res.rejection.refund_amount)} refunded (${res.rejection.slots_released} centre slot(s) released).`
      );
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : 'Batch rejection failed.');
    } finally {
      setActionBusy(null);
    }
  };

  const filteredCandidates = useMemo(() => {
    if (!detail) return [];
    const q = candidateSearch.trim().toLowerCase();
    if (!q) return detail.candidates;
    return detail.candidates.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.application_reference.toLowerCase().includes(q) ||
        (c.neco_exam_number || '').toLowerCase().includes(q) ||
        (c.exam_centre?.centre_code || '').toLowerCase().includes(q)
    );
  }, [detail, candidateSearch]);

  const totalCandidatePages = Math.max(1, Math.ceil(filteredCandidates.length / ADMIN_CAND_PAGE_SIZE));
  const safeCandidatePage = Math.min(totalCandidatePages, Math.max(1, candidatePage));
  const candidateStartIdx = (safeCandidatePage - 1) * ADMIN_CAND_PAGE_SIZE;
  const pagedFilteredCandidates = useMemo(
    () => filteredCandidates.slice(candidateStartIdx, candidateStartIdx + ADMIN_CAND_PAGE_SIZE),
    [filteredCandidates, candidateStartIdx]
  );

  // =========================================================================
  // RENDER: BATCH / INDIVIDUAL WORKSPACE DETAIL
  // =========================================================================
  if (selectedBatchId) {
    const batch = detail?.batch;
    const isTerminal = batch ? TERMINAL_BATCH.includes(batch.status) : false;
    const isAssignedToMe =
      !!batch &&
      !!currentUser?.id &&
      (batch.assigned_to === currentUser.id || batch.claimed_by === currentUser.id);
    const isUnassigned = !!batch && !batch.assigned_to && !batch.claimed_by;
    const progressPct =
      batch && batch.paid_candidate_count > 0
        ? Math.round((batch.completed_candidate_count / batch.paid_candidate_count) * 100)
        : 0;
    const allVerifiedForBatchRelease =
      !!detail &&
      detail.candidates.filter((c) => c.payment_status === 'paid' && !TERMINAL_CAND.includes(c.application_status)).length > 0 &&
      detail.candidates
        .filter((c) => c.payment_status === 'paid' && !['cancelled', 'refunded', 'rejected'].includes(c.application_status))
        .every((c) => c.result_verification_status === 'verified');

    return (
      <div className="space-y-5">
        {toast && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
              toast.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
              <span>{toast.text}</span>
            </div>
            <button onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={closeBatch}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to NECO Queue
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => loadBatchDetail(selectedBatchId)}
              disabled={detailLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 ${detailLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canProcess && batch && (
              <>
                <button
                  onClick={handleExportCsv}
                  disabled={actionBusy === 'csv'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Export CSV Sheet
                </button>
                <button
                  onClick={handleDownloadPassportsZip}
                  disabled={actionBusy === 'zip'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Archive className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  Passports ZIP
                </button>
              </>
            )}
            {canUpload && batch && !isTerminal && (
              <button
                type="button"
                onClick={() => setWorkbenchOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                Bulk Photo Card Workbench
              </button>
            )}
            {detail?.is_senior_approver && batch && !isTerminal && (
              <button
                onClick={() =>
                  setApproveModal({
                    label: `Full Batch (${batch.batch_reference})`,
                    notes: '',
                  })
                }
                disabled={!allVerifiedForBatchRelease}
                title={
                  allVerifiedForBatchRelease
                    ? 'Approve and release all verified photo cards'
                    : 'Every active paid candidate must have a verified photo card first'
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ShieldCheck className="h-4 w-4" />
                Approve &amp; Release Batch
              </button>
            )}
            {canReject && batch && !isTerminal && batch.completed_candidate_count === 0 && (
              <button
                onClick={() => setRejectModal({ reason: '' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25"
              >
                <XCircle className="h-4 w-4" />
                Reject &amp; Refund
              </button>
            )}
          </div>
        </div>

        {detailLoading && !batch ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            Loading NECO NCEE batch workspace...
          </div>
        ) : batch ? (
          <>
            {/* Summary Header Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                      {batch.registration_type === 'school_bulk' ? (
                        <Building2 className="h-3.5 w-3.5" />
                      ) : (
                        <User className="h-3.5 w-3.5" />
                      )}
                      {batch.registration_type === 'school_bulk' ? 'School Bulk Batch' : 'Individual Application'}
                    </span>
                    <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-mono font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {batch.fulfilment_mode}
                    </span>
                    <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(batch.status)}`}>
                      {prettyStatus(batch.status)}
                    </span>
                    <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(batch.result_verification_status)}`}>
                      Verification: {prettyStatus(batch.result_verification_status)}
                    </span>
                    {batch.sla_breached && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300">
                        <AlertTriangle className="h-3 w-3" />
                        SLA Breached
                      </span>
                    )}
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {batch.batch_reference}
                    {batch.school_name ? ` — ${batch.school_name}` : batch.batch_title ? ` — ${batch.batch_title}` : ''}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Session: <span className="font-medium text-slate-800 dark:text-slate-200">{batch.session_title || batch.session_code || '—'}</span>
                    {' · '}Customer: <span className="font-medium text-slate-800 dark:text-slate-200">{batch.customer_name || '—'}</span> ({batch.customer_email || '—'})
                    {' · '}Payment Ref: <span className="font-mono text-slate-800 dark:text-slate-200">{batch.payment_reference || '—'}</span>
                  </p>
                </div>

                <div className="text-right">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Customer Paid</div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">{fmtNaira(batch.total_amount)}</div>
                  {batch.total_refunded > 0 && (
                    <div className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      Refunded: {fmtNaira(batch.total_refunded)}
                    </div>
                  )}
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    SLA Due: {fmtDateTime(batch.sla_due_at)}
                  </div>
                </div>
              </div>

              {/* Batch Progress */}
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-5 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Paid Candidates</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">{batch.paid_candidate_count}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Photo Cards Uploaded</div>
                  <div className="text-lg font-bold text-blue-600 dark:text-blue-400">{batch.uploaded_photocard_count}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Awaiting Verification</div>
                  <div className="text-lg font-bold text-amber-600 dark:text-amber-400">{batch.pending_verification_count}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Verified</div>
                  <div className="text-lg font-bold text-indigo-600 dark:text-indigo-400">{batch.verified_candidate_count}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Completed / Released</div>
                  <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {batch.completed_candidate_count} ({progressPct}%)
                  </div>
                </div>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${Math.min(100, progressPct)}%` }}
                />
              </div>

              {/* Confidential Internal Cost Summary (Senior / Finance Roles ONLY) */}
              {detail.can_view_financial_costs && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs dark:border-amber-500/30 dark:bg-amber-500/10">
                  <div className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
                    <Lock className="h-3.5 w-3.5" />
                    Confidential Internal Cost Breakdown (Restricted)
                  </div>
                  <div className="flex flex-wrap items-center gap-5 text-slate-800 dark:text-slate-200">
                    <span>
                      NECO Portal Cost: <strong>{fmtNaira(batch.total_portal_cost)}</strong>
                    </span>
                    <span>
                      Internal Fulfilment Cost: <strong>{fmtNaira(batch.total_internal_cost)}</strong>
                    </span>
                    <span>
                      Est. Margin:{' '}
                      <strong className={(batch.estimated_margin ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
                        {fmtNaira(batch.estimated_margin)}
                      </strong>
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Staff Assignment + Remita RRR Quota Grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Assignment Panel (Reuses HambakManualController) */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    Staff Assignment
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {batch.assigned_staff_name ? `Assigned to ${batch.assigned_staff_name}` : 'Unassigned'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canClaim && !isTerminal && isUnassigned && (
                    <button
                      onClick={() => handleClaim('claim')}
                      disabled={actionBusy === 'claim'}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-700"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Claim Order
                    </button>
                  )}
                  {canClaim && !isTerminal && isAssignedToMe && (
                    <>
                      {!batch.assignment_accepted_at && batch.assigned_to === currentUser?.id && (
                        <button
                          onClick={handleAcceptAssignment}
                          disabled={actionBusy === 'accept'}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Accept Assignment
                        </button>
                      )}
                      <button
                        onClick={() => handleClaim('unclaim')}
                        disabled={actionBusy === 'unclaim'}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        Release to Queue
                      </button>
                    </>
                  )}
                </div>
                {canAssign && !isTerminal && detail.assignable_staff.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <select
                      value={assignStaffId}
                      onChange={(e) => setAssignStaffId(e.target.value)}
                      className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="">Select staff member...</option>
                      {detail.assignable_staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name} ({s.role})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={assignReason}
                      onChange={(e) => setAssignReason(e.target.value)}
                      placeholder="Optional note..."
                      className="w-36 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <button
                      onClick={handleAssign}
                      disabled={!assignStaffId || actionBusy === 'assign'}
                      className="rounded-lg border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                    >
                      Assign
                    </button>
                  </div>
                )}
              </div>

              {/* NECO Portal Quota / Remita RRR Panel */}
              <form
                onSubmit={handleSaveQuota}
                className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Wallet className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                    Official NECO Portal Quota / Remita RRR
                  </h3>
                  {batch.remita_rrr && (
                    <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      RRR: {batch.remita_rrr}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={remitaRrr}
                    onChange={(e) => setRemitaRrr(e.target.value)}
                    disabled={!canProcess || isTerminal}
                    placeholder="Remita RRR"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={quotaRef}
                    onChange={(e) => setQuotaRef(e.target.value)}
                    disabled={!canProcess || isTerminal}
                    placeholder="NECO Quota Ref"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    min={0}
                    value={quotaSlots}
                    onChange={(e) => setQuotaSlots(e.target.value)}
                    disabled={!canProcess || isTerminal}
                    placeholder="Slots Purchased"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                {canProcess && !isTerminal && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={markProcessing}
                        onChange={(e) => setMarkProcessing(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      Also transition batch &amp; candidates to Processing
                    </label>
                    <button
                      type="submit"
                      disabled={actionBusy === 'quota'}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-indigo-600 dark:hover:bg-indigo-700"
                    >
                      {actionBusy === 'quota' ? 'Saving...' : 'Save Quota Reference'}
                    </button>
                  </div>
                )}
              </form>
            </div>

            {/* Detail Sub-tabs */}
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800">
              {[
                { key: 'candidates', label: `Candidates (${detail.candidates.length})`, icon: Users },
                { key: 'notes', label: `Internal Notes (${detail.notes.length})`, icon: MessageSquare },
                { key: 'history', label: `Assignment History (${detail.assignment_history.length})`, icon: History },
                { key: 'payments', label: `Payments (${detail.payments.length})`, icon: Wallet },
              ].map((t) => {
                const Icon = t.icon;
                const active = detailTab === t.key;
                return (
                  <button
                    key={t.key}
                    onClick={() => setDetailTab(t.key as typeof detailTab)}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                        : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* TAB: CANDIDATES */}
            {detailTab === 'candidates' && (
              <div className="space-y-3">
                {detail.candidates.length > 3 && (
                  <div className="relative max-w-sm">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={candidateSearch}
                      onChange={(e) => {
                        setCandidateSearch(e.target.value);
                        setCandidatePage(1);
                      }}
                      placeholder="Filter candidate by name, ref, exam no..."
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                        <tr>
                          <th className="px-4 py-3">#</th>
                          <th className="px-4 py-3">Candidate</th>
                          <th className="px-4 py-3">Exam Centre</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">NECO Exam No</th>
                          <th className="px-4 py-3">Photo Card / Release</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {pagedFilteredCandidates.map((c) => {
                          const expanded = expandedCandidateId === c.id;
                          const candTerminal = TERMINAL_CAND.includes(c.application_status);
                          const rd = c.result_document;
                          return (
                            <React.Fragment key={c.id}>
                              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                                <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">{c.row_number}</td>
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-slate-900 dark:text-white">{c.full_name}</div>
                                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                    {c.application_reference} · {c.gender} · DOB {c.date_of_birth}
                                  </div>
                                  {c.clarification_note && (
                                    <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                                      Query: {c.clarification_note}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                                  {c.exam_centre ? (
                                    <>
                                      <div className="font-medium">{c.exam_centre.centre_code}</div>
                                      <div className="max-w-[180px] truncate text-slate-500 dark:text-slate-400">
                                        {c.exam_centre.centre_name}
                                      </div>
                                    </>
                                  ) : (
                                    <span className="text-slate-400">{c.exam_state || '—'}</span>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex flex-col items-start gap-1">
                                    <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(c.application_status)}`}>
                                      {prettyStatus(c.application_status)}
                                    </span>
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                      Pay: {prettyStatus(c.payment_status)}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-slate-800 dark:text-slate-200">
                                  {c.neco_exam_number || '—'}
                                </td>
                                <td className="px-4 py-3">
                                  {rd ? (
                                    <div className="flex flex-col items-start gap-1">
                                      <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(rd.verification_status)}`}>
                                        v{rd.version_number} · {prettyStatus(rd.verification_status)}
                                      </span>
                                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                                        {rd.release_status === 'released' ? (
                                          <>
                                            <Unlock className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                            Released
                                          </>
                                        ) : (
                                          <>
                                            <Lock className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                                            Locked (Internal)
                                          </>
                                        )}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-400">Not uploaded</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                                    {c.passport_url && (
                                      <button
                                        onClick={() =>
                                          openProtectedPreview(
                                            c.passport_url!,
                                            `Passport — ${c.full_name}`,
                                            c.application_reference,
                                            `${c.application_reference}_passport.jpg`
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                        title="Preview Passport"
                                      >
                                        <ImageIcon className="h-3.5 w-3.5" />
                                        Passport
                                      </button>
                                    )}
                                    {(canProcess || canQuery) && c.payment_status === 'paid' && !candTerminal && (
                                      <button
                                        onClick={() =>
                                          setStatusModal({
                                            candidate: c,
                                            status: c.application_status === 'processing' ? 'query_required' : 'processing',
                                            clarificationNote: c.clarification_note || '',
                                            examNo: c.neco_exam_number || '',
                                          })
                                        }
                                        className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                      >
                                        Status
                                      </button>
                                    )}
                                    {canUpload && c.payment_status === 'paid' && !['rejected', 'refunded', 'cancelled'].includes(c.application_status) && (
                                      <button
                                        onClick={() =>
                                          setUploadModal({
                                            candidate: c,
                                            examNo: c.neco_exam_number || '',
                                            note: '',
                                            file: null,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
                                      >
                                        <Upload className="h-3.5 w-3.5" />
                                        {rd ? 'Re-upload' : 'Upload Slip'}
                                      </button>
                                    )}
                                    {c.photocard_url && rd && (
                                      <button
                                        onClick={() =>
                                          openProtectedPreview(
                                            c.photocard_url!,
                                            `Photo Card — ${c.full_name}`,
                                            `${rd.original_name} · v${rd.version_number} · SHA-256: ${rd.sha256_hash.slice(0, 12)}…`,
                                            rd.original_name
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                        title="Preview Photo Card"
                                      >
                                        <Eye className="h-3.5 w-3.5" />
                                        Slip
                                      </button>
                                    )}
                                    {canVerify && rd && rd.verification_status === 'pending_verification' && c.application_status !== 'completed' && (
                                      <button
                                        onClick={() =>
                                          setVerifyModal({
                                            candidate: c,
                                            decision: 'verify',
                                            notes: '',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                                      >
                                        <FileCheck2 className="h-3.5 w-3.5" />
                                        Verify
                                      </button>
                                    )}
                                    {detail.is_senior_approver &&
                                      c.result_verification_status === 'verified' &&
                                      c.application_status !== 'completed' && (
                                        <button
                                          onClick={() =>
                                            setApproveModal({
                                              candidateId: c.id,
                                              label: `${c.full_name} (${c.application_reference})`,
                                              notes: '',
                                            })
                                          }
                                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                        >
                                          <ShieldCheck className="h-3.5 w-3.5" />
                                          Release
                                        </button>
                                      )}
                                    <button
                                      onClick={() => setExpandedCandidateId(expanded ? null : c.id)}
                                      className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                      aria-label="Toggle candidate details"
                                    >
                                      {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {expanded && (
                                <tr className="bg-slate-50/70 dark:bg-slate-800/30">
                                  <td colSpan={7} className="px-6 py-4">
                                    <div className="grid grid-cols-1 gap-4 text-xs md:grid-cols-3">
                                      <div className="space-y-1">
                                        <div className="font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                          Candidate Biodata
                                        </div>
                                        <div>State / LGA of Origin: <strong>{c.state_of_origin} / {c.lga_of_origin}</strong></div>
                                        <div>Primary School: <strong>{c.primary_school_name}</strong></div>
                                        <div>Disability: <strong>{c.disability_status}</strong></div>
                                        <div>NIN (Masked): <strong className="font-mono">{c.nin_last4 ? `*******${c.nin_last4}` : 'Not provided'}</strong></div>
                                        <div>Address: <strong>{c.contact_address}</strong></div>
                                      </div>
                                      <div className="space-y-1">
                                        <div className="font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                          Guardian &amp; Exam Centre
                                        </div>
                                        <div>Guardian: <strong>{c.guardian_name || '—'}</strong></div>
                                        <div>Phone: <strong>{c.guardian_phone || '—'}</strong></div>
                                        <div>Email: <strong>{c.guardian_email || '—'}</strong></div>
                                        <div>Exam State / LGA: <strong>{c.exam_state} / {c.exam_lga}</strong></div>
                                        {c.exam_centre && (
                                          <div>
                                            Centre Capacity:{' '}
                                            <strong>
                                              {c.exam_centre.hambak_committed_count} / {c.exam_centre.max_capacity ?? '∞'} ({c.exam_centre.portal_status})
                                            </strong>
                                          </div>
                                        )}
                                        {rd && (
                                          <div className="pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                            Uploaded by: {rd.uploaded_by_name || rd.uploaded_by || '—'} · SHA-256:{' '}
                                            <span className="font-mono">{rd.sha256_hash.slice(0, 16)}…</span>
                                          </div>
                                        )}
                                      </div>
                                      <div className="space-y-1">
                                        <div className="font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                          6 Federal Unity College Choices
                                        </div>
                                        {ZONES.map((z) => {
                                          const col = c.choices[z];
                                          return (
                                            <div key={z} className="truncate">
                                              <span className="inline-block w-8 font-mono font-semibold text-indigo-600 dark:text-indigo-400">{z}:</span>
                                              <span>{col ? `${col.college_code ? `${col.college_code} - ` : ''}${col.name} (${col.state})` : '—'}</span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                        {filteredCandidates.length === 0 && (
                          <tr>
                            <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                              No candidates match your filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {filteredCandidates.length > ADMIN_CAND_PAGE_SIZE && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                      <span className="tabular-nums">
                        Showing {candidateStartIdx + 1}–{Math.min(candidateStartIdx + ADMIN_CAND_PAGE_SIZE, filteredCandidates.length)} of {filteredCandidates.length} candidates
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCandidatePage((p) => Math.max(1, p - 1))}
                          disabled={safeCandidatePage <= 1}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                        >
                          Prev
                        </button>
                        <span className="px-2 font-semibold tabular-nums">
                          Page {safeCandidatePage} / {totalCandidatePages}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCandidatePage((p) => Math.min(totalCandidatePages, p + 1))}
                          disabled={safeCandidatePage >= totalCandidatePages}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: INTERNAL NOTES */}
            {detailTab === 'notes' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <form
                  onSubmit={handleAddNote}
                  className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Add Internal Note</h4>
                  <select
                    value={noteCategory}
                    onChange={(e) => setNoteCategory(e.target.value as ManualNoteCategory)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="general">General</option>
                    <option value="document_review">Document Review</option>
                    <option value="verification">Verification</option>
                    <option value="clarification">Clarification</option>
                    <option value="escalation">Escalation</option>
                    <option value="supervision">Supervision</option>
                  </select>
                  <textarea
                    rows={4}
                    value={noteContent}
                    onChange={(e) => setNoteContent(e.target.value)}
                    placeholder="Record portal reference, verification check, or handover note (never visible to customers)..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={!noteContent.trim() || actionBusy === 'note'}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    {actionBusy === 'note' ? 'Saving...' : 'Save Internal Note'}
                  </button>
                </form>
                <div className="space-y-2.5 lg:col-span-2">
                  {detail.notes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 text-sm dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{n.author_name}</span>
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {prettyStatus(n.category)}
                          </span>
                        </div>
                        <span className="text-slate-500 dark:text-slate-400">{fmtDateTime(n.created_at)}</span>
                      </div>
                      <p className="whitespace-pre-wrap text-slate-700 dark:text-slate-300">{n.content}</p>
                    </div>
                  ))}
                  {detail.notes.length === 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                      No internal notes recorded yet.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: ASSIGNMENT HISTORY */}
            {detailTab === 'history' && (
              <div className="space-y-2">
                {detail.assignment_history.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white">{h.actor_name}</span>{' '}
                      <span className="text-slate-600 dark:text-slate-300">{h.action}</span>
                      {h.new_assignee_name ? (
                        <span className="text-slate-600 dark:text-slate-300">
                          {' '}→ <strong className="text-slate-900 dark:text-white">{h.new_assignee_name}</strong>
                        </span>
                      ) : null}
                      {h.reason && <div className="text-xs text-slate-500 dark:text-slate-400">Reason: {h.reason}</div>}
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{fmtDateTime(h.created_at)}</span>
                  </div>
                ))}
                {detail.assignment_history.length === 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    No assignment activity logged yet.
                  </div>
                )}
              </div>
            )}

            {/* TAB: PAYMENTS */}
            {detailTab === 'payments' && (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                      <tr>
                        <th className="px-4 py-3">Payment Ref</th>
                        <th className="px-4 py-3">Candidates</th>
                        <th className="px-4 py-3">Total Paid</th>
                        <th className="px-4 py-3">Refunded</th>
                        {detail.can_view_financial_costs && (
                          <>
                            <th className="px-4 py-3">Portal Cost</th>
                            <th className="px-4 py-3">Internal Cost</th>
                          </>
                        )}
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Paid At</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {detail.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-3 font-mono text-xs text-slate-900 dark:text-white">{p.payment_reference}</td>
                          <td className="px-4 py-3">{p.candidate_count}</td>
                          <td className="px-4 py-3 font-semibold">{fmtNaira(p.total_amount)}</td>
                          <td className="px-4 py-3 text-rose-600 dark:text-rose-400">{fmtNaira(p.refunded_amount)}</td>
                          {detail.can_view_financial_costs && (
                            <>
                              <td className="px-4 py-3">{fmtNaira(p.portal_cost_total)}</td>
                              <td className="px-4 py-3">{fmtNaira(p.internal_cost_total)}</td>
                            </>
                          )}
                          <td className="px-4 py-3">
                            <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(p.status)}`}>
                              {prettyStatus(p.status)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">{fmtDateTime(p.paid_at)}</td>
                        </tr>
                      ))}
                      {detail.payments.length === 0 && (
                        <tr>
                          <td colSpan={detail.can_view_financial_costs ? 8 : 6} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                            No payment records linked.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        ) : null}

        {/* MODAL: PROTECTED DOCUMENT / PASSPORT PREVIEW */}
        {previewModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
            <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">{previewModal.title}</h4>
                  {previewModal.subtitle && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{previewModal.subtitle}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {previewModal.downloadUrl && (
                    <button
                      onClick={() =>
                        api.fetchProtectedDownload(
                          previewModal.downloadUrl!.includes('?')
                            ? `${previewModal.downloadUrl}&download=1`
                            : `${previewModal.downloadUrl}?download=1`,
                          previewModal.downloadName || 'document'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                  )}
                  <button
                    onClick={closePreview}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
                {previewModal.loading && <div className="text-sm text-slate-500">Loading secure file...</div>}
                {previewModal.error && <div className="text-sm text-rose-600 dark:text-rose-400">{previewModal.error}</div>}
                {previewModal.blobUrl && previewModal.contentType.includes('pdf') && (
                  <iframe
                    src={previewModal.blobUrl}
                    title={previewModal.title}
                    className="h-[70vh] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800"
                  />
                )}
                {previewModal.blobUrl && !previewModal.contentType.includes('pdf') && (
                  <img
                    src={previewModal.blobUrl}
                    alt={previewModal.title}
                    className="max-h-[70vh] max-w-full rounded-lg object-contain shadow"
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {/* MODAL: UPLOAD PHOTO CARD */}
        {uploadModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={handleSubmitPhotocardUpload}
              className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white">Upload Official Photo Card</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {uploadModal.candidate.full_name} ({uploadModal.candidate.application_reference})
                  </p>
                </div>
                <button type="button" onClick={() => setUploadModal(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                Uploaded photo cards stay <strong>locked</strong> until verified by an independent reviewer and released by a senior approver.
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  NECO Examination Number
                </label>
                <input
                  type="text"
                  value={uploadModal.examNo}
                  onChange={(e) => setUploadModal({ ...uploadModal, examNo: e.target.value })}
                  placeholder="e.g. NCEE/2026/001234"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Official Photo Card File (PDF, JPG, PNG, or WEBP — max 15 MB)
                </label>
                <input
                  type="file"
                  required
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => setUploadModal({ ...uploadModal, file: e.target.files?.[0] || null })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-emerald-50 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:file:bg-emerald-500/20 dark:file:text-emerald-300"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Internal Note (optional)
                </label>
                <input
                  type="text"
                  value={uploadModal.note}
                  onChange={(e) => setUploadModal({ ...uploadModal, note: e.target.value })}
                  placeholder="Portal confirmation remark..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadModal(null)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!uploadModal.file || actionBusy === 'upload_pc'}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {actionBusy === 'upload_pc' ? 'Uploading...' : 'Upload Photo Card'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: MAKER-CHECKER VERIFY / REJECT PHOTO CARD */}
        {verifyModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={handleSubmitVerify}
              className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white">Independent Photo Card Verification</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {verifyModal.candidate.full_name} ({verifyModal.candidate.application_reference})
                  </p>
                </div>
                <button type="button" onClick={() => setVerifyModal(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {verifyModal.candidate.result_document && !verifyModal.candidate.result_document.can_actor_verify && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <strong>Maker-Checker Control:</strong> You uploaded this document yourself. An independent reviewer must verify it (only rejection is permitted by the uploader).
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVerifyModal({ ...verifyModal, decision: 'verify' })}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                    verifyModal.decision === 'verify'
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  Verify (Matches Record)
                </button>
                <button
                  type="button"
                  onClick={() => setVerifyModal({ ...verifyModal, decision: 'reject' })}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                    verifyModal.decision === 'reject'
                      ? 'border-rose-600 bg-rose-50 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  Reject (Re-upload)
                </button>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Verification Notes {verifyModal.decision === 'reject' ? '(required)' : '(optional)'}
                </label>
                <textarea
                  rows={3}
                  required={verifyModal.decision === 'reject'}
                  value={verifyModal.notes}
                  onChange={(e) => setVerifyModal({ ...verifyModal, notes: e.target.value })}
                  placeholder={
                    verifyModal.decision === 'verify'
                      ? 'Confirmed surname, passport photo, exam number, and centre...'
                      : 'Explain what is wrong so the operator can re-upload...'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVerifyModal(null)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    actionBusy === 'verify_pc' ||
                    (verifyModal.decision === 'verify' &&
                      verifyModal.candidate.result_document !== null &&
                      !verifyModal.candidate.result_document.can_actor_verify)
                  }
                  className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-45 ${
                    verifyModal.decision === 'verify' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {actionBusy === 'verify_pc'
                    ? 'Submitting...'
                    : verifyModal.decision === 'verify'
                    ? 'Confirm Verification'
                    : 'Reject Photo Card'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: UPDATE CANDIDATE STATUS */}
        {statusModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={handleSubmitCandidateStatus}
              className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white">Update Candidate Status</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {statusModal.candidate.full_name} ({statusModal.candidate.application_reference})
                  </p>
                </div>
                <button type="button" onClick={() => setStatusModal(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Status</label>
                <select
                  value={statusModal.status}
                  onChange={(e) =>
                    setStatusModal({
                      ...statusModal,
                      status: e.target.value as 'under_review' | 'processing' | 'query_required',
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="under_review">Under Review</option>
                  <option value="processing">Processing on NECO Portal</option>
                  {canQuery && <option value="query_required">Query Required (Request Clarification)</option>}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  NECO Exam Number (optional)
                </label>
                <input
                  type="text"
                  value={statusModal.examNo}
                  onChange={(e) => setStatusModal({ ...statusModal, examNo: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Clarification / Processing Note {statusModal.status === 'query_required' ? '(required)' : '(optional)'}
                </label>
                <textarea
                  rows={3}
                  required={statusModal.status === 'query_required'}
                  value={statusModal.clarificationNote}
                  onChange={(e) => setStatusModal({ ...statusModal, clarificationNote: e.target.value })}
                  placeholder="Describe the discrepancy or clarification needed..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStatusModal(null)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy === 'cand_status'}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-700"
                >
                  {actionBusy === 'cand_status' ? 'Saving...' : 'Update Status'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: SENIOR APPROVE COMPLETION & RELEASE */}
        {approveModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={handleConfirmApprove}
              className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="text-base font-bold text-slate-900 dark:text-white">Approve Completion &amp; Release</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{approveModal.label}</p>
                </div>
                <button type="button" onClick={() => setApproveModal(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                The server will re-verify SHA-256 disk integrity and independent verification status before unlocking and releasing the official photo card(s) to the customer.
              </p>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Approval Note (optional)
                </label>
                <textarea
                  rows={2}
                  value={approveModal.notes}
                  onChange={(e) => setApproveModal({ ...approveModal, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setApproveModal(null)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy === 'approve'}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {actionBusy === 'approve' ? 'Releasing...' : 'Approve & Release'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* MODAL: REJECT & REFUND BATCH */}
        {rejectModal && batch && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={handleConfirmReject}
              className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="text-base font-bold text-rose-700 dark:text-rose-400">Reject Batch &amp; Issue Refund</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{batch.batch_reference}</p>
                </div>
                <button type="button" onClick={() => setRejectModal(null)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                This will atomically refund <strong>{fmtNaira(batch.total_amount - batch.total_refunded)}</strong> to the customer&apos;s wallet via guarded refund ledger and release all committed exam centre slots.
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Mandatory Rejection Reason
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={rejectModal.reason}
                  onChange={(e) => setRejectModal({ reason: e.target.value })}
                  placeholder="Provide clear reason for rejecting and refunding this batch..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectModal(null)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rejectModal.reason.trim().length < 5 || actionBusy === 'reject'}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {actionBusy === 'reject' ? 'Processing Refund...' : 'Confirm Reject & Refund'}
                </button>
              </div>
            </form>
          </div>
        )}
        {/* MODAL: BULK PHOTOCARD UPLOAD & MATCHING WORKBENCH */}
        {batch && detail && (
          <NecoAdminPhotocardWorkbenchModal
            isOpen={workbenchOpen}
            onClose={() => setWorkbenchOpen(false)}
            batchReference={batch.batch_reference}
            candidates={detail.candidates}
            onBatchDetailUpdated={(updatedDetail) => setDetail(updatedDetail)}
          />
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER: CATALOG & PRICING CONFIGURATION (PERMISSION-GATED: 'services')
  // =========================================================================
  if (adminViewMode === 'catalog' && canManageCatalog) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setAdminViewMode('queue')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to NECO Fulfilment Queue
          </button>
        </div>
        <NecoCatalogAdminSection />
      </div>
    );
  }

  // =========================================================================
  // RENDER: QUEUE OVERVIEW
  // =========================================================================
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900 dark:text-white">
            <GraduationCap className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            NECO NCEE Manual Fulfilment
          </h1>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            Process paid individual and school bulk NECO NCEE applications under HAMBAK MANUAL (<span className="font-mono text-xs">internal_manual</span>) with Maker-Checker verification.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManageCatalog && (
            <button
              type="button"
              onClick={() => setAdminViewMode('catalog')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Settings className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Catalog &amp; Pricing Setup
            </button>
          )}
          <button
            onClick={loadQueue}
            disabled={queueLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${queueLoading ? 'animate-spin' : ''}`} />
            Refresh Queue
          </button>
        </div>
      </div>

      <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
          <span className="font-bold text-slate-900 dark:text-white">Desk Readiness:</span>
          <span>
            {detail?.assignable_staff
              ? `${detail.assignable_staff.length} Assignable Operators · `
              : kpis
                ? `${kpis.total} Paid Orders · `
                : ''}
            Remita RRR Quota Tracking &middot; Maker-Checker Photo Card Verification
          </span>
        </div>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
          All batches execute under HAMBAK MANUAL (internal_manual)
        </span>
      </div>

      {/* KPI Strip */}
      {kpis && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {[
            { label: 'Total Paid Orders', value: kpis.total, accent: 'text-slate-900 dark:text-white' },
            { label: 'Pending / New', value: kpis.pending_count, accent: 'text-amber-600 dark:text-amber-400' },
            { label: 'In Progress', value: kpis.in_progress_count, accent: 'text-blue-600 dark:text-blue-400' },
            { label: 'Awaiting Verification', value: kpis.pending_verification_count, accent: 'text-indigo-600 dark:text-indigo-400' },
            { label: 'Ready to Release', value: kpis.ready_for_approval_count, accent: 'text-emerald-600 dark:text-emerald-400' },
            {
              label: 'SLA Breached',
              value: kpis.sla_breached_count,
              accent: kpis.sla_breached_count > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400',
            },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{k.label}</div>
              <div className={`mt-1 text-2xl font-bold ${k.accent}`}>{k.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Queue Mode Tabs & Filters */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800">
            {[
              { id: 'all', label: `All (${kpis?.total ?? 0})` },
              { id: 'individual', label: `Individual Queue (${kpis?.individual_count ?? 0})` },
              { id: 'school_bulk', label: `School Batch Queue (${kpis?.bulk_count ?? 0})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setQueueType(t.id as typeof queueType)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  queueType === t.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Candidates completed: <strong className="text-slate-800 dark:text-slate-200">{kpis?.total_completed_candidates ?? 0}</strong> /{' '}
            {kpis?.total_paid_candidates ?? 0}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search candidate name, ref, exam no, batch ref, school, or RRR..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="all">All Statuses</option>
            <option value="active">All Active</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="query_required">Query Required</option>
            <option value="completed">Completed</option>
            <option value="closed">Rejected / Refunded</option>
          </select>
          <div className="flex gap-2">
            <select
              value={verifFilter}
              onChange={(e) => setVerifFilter(e.target.value)}
              className="w-1/2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="all">Any Verif.</option>
              <option value="none">No Slip</option>
              <option value="pending_verification">Pending Verif.</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected Slip</option>
            </select>
            <select
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="w-1/2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="all">Any Staff</option>
              <option value="me">My Assigned</option>
              <option value="unassigned">Unassigned</option>
            </select>
          </div>
        </div>
      </div>

      {queueError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {queueError}
        </div>
      )}

      {/* Queue Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
              <tr>
                <th className="px-4 py-3">Order / Type</th>
                <th className="px-4 py-3">Applicant / School</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status &amp; Verification</th>
                <th className="px-4 py-3">Assignee</th>
                <th className="px-4 py-3">Submitted / SLA</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {queueLoading && orders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Loading NECO NCEE fulfilment queue...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No paid NECO NCEE orders match the current filters.
                  </td>
                </tr>
              ) : (
                orders.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => openBatch(o.id)}
                    className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {o.batch_reference}
                      </div>
                      <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                        {o.registration_type === 'school_bulk' ? (
                          <Building2 className="h-3 w-3" />
                        ) : (
                          <User className="h-3 w-3" />
                        )}
                        {o.registration_type === 'school_bulk' ? 'School Bulk' : 'Individual'}
                      </div>
                      {o.remita_rrr && (
                        <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          RRR: {o.remita_rrr}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {o.registration_type === 'school_bulk'
                          ? o.school_name || o.batch_title || o.customer_name || '—'
                          : o.primary_candidate_name || o.customer_name || '—'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {o.registration_type === 'individual' && o.primary_candidate_ref
                          ? o.primary_candidate_ref
                          : o.customer_email || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {o.completed_candidate_count} / {o.paid_candidate_count} done
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {o.uploaded_photocard_count} uploaded · {o.verified_candidate_count} verified
                      </div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                      {fmtNaira(o.total_amount)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(o.status)}`}>
                          {prettyStatus(o.status)}
                        </span>
                        {o.result_verification_status !== 'none' && (
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-medium ${statusBadgeClass(o.result_verification_status)}`}>
                            {prettyStatus(o.result_verification_status)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                      {o.assigned_staff_name || <span className="italic text-slate-400">Unassigned</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                      <div>{fmtDateTime(o.submitted_at || o.created_at)}</div>
                      {o.sla_breached && (
                        <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
                          <Clock className="h-3 w-3" /> SLA Breached
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openBatch(o.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-emerald-400 dark:hover:text-emerald-300"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Open
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {totalOrders > orders.length && (
          <div className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Showing {orders.length} of {totalOrders} matching orders.
          </div>
        )}
      </div>
    </div>
  );
};
