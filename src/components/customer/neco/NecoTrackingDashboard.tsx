/**
 * @file NecoTrackingDashboard.tsx
 * NECO NCEE Registration — Phase 6: Customer & School Tracking, Secure Document Downloads
 * and Lifecycle Notification History.
 *
 * Strictly scoped to authenticated user's own records. Zero internal/portal costs exposed.
 * Supports:
 *   - Individual customer registration history + single/multi-select photo card downloads
 *   - School bulk batch dashboard with real actual counts & partial-completion progress
 *   - Batch photo cards ZIP, selected candidates ZIP, and completion report (CSV + modal preview)
 *   - NECO notification history feed powered by shared CustomerNotificationDispatcher records
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Bell,
  Building2,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Square,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../../../lib/api';
import type {
  NecoBatchReportResponse,
  NecoNotificationItem,
  NecoTrackingBatch,
  NecoTrackingCandidate,
  NecoTrackingOverviewResponse,
} from '../../../types';

interface Props {
  initialRef?: string | null;
}

type SubView = 'all' | 'individual' | 'batches' | 'notifications';

function formatDate(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateTime(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function paymentBadgeClass(status: string): string {
  switch (status.toLowerCase()) {
    case 'paid':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'refunded':
      return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/10 dark:text-purple-300 dark:border-purple-500/30';
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30';
  }
}

function appStatusBadge(status: string): { label: string; cls: string } {
  switch (status.toLowerCase()) {
    case 'completed':
      return {
        label: 'Completed',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
      };
    case 'verified':
      return {
        label: 'Verified',
        cls: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/30',
      };
    case 'photocard_uploaded':
      return {
        label: 'Awaiting Verification',
        cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
      };
    case 'processing':
    case 'assigned':
    case 'under_review':
      return {
        label: status.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()),
        cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30',
      };
    case 'pending':
      return {
        label: 'Queued',
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30',
      };
    case 'query_required':
      return {
        label: 'Action Required',
        cls: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40',
      };
    case 'rejected':
    case 'cancelled':
      return {
        label: status === 'rejected' ? 'Rejected' : 'Cancelled',
        cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
      };
    case 'refunded':
      return {
        label: 'Refunded',
        cls: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/10 dark:text-purple-300 dark:border-purple-500/30',
      };
    default:
      return {
        label: 'Draft',
        cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
  }
}

function batchStateBadge(batch: NecoTrackingBatch): { label: string; cls: string } {
  const st = batch.totals.batch_completion_state;
  if (st === 'completed' && batch.totals.is_fully_completed) {
    return {
      label: 'Completed (100%)',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30',
    };
  }
  if (st === 'partially_completed' || batch.totals.is_partially_completed) {
    return {
      label: `Partially Completed (${batch.totals.completed_candidates}/${batch.totals.paid_candidates})`,
      cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30',
    };
  }
  if (st === 'query_required') {
    return {
      label: 'Action Required',
      cls: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40',
    };
  }
  if (st === 'closed') {
    return {
      label: 'Closed / Refunded',
      cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30',
    };
  }
  if (st === 'in_progress') {
    return {
      label: 'In Progress',
      cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/30',
    };
  }
  return {
    label: 'Draft (Unpaid)',
    cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  };
}

function notifEventMeta(eventType: string): { label: string; cls: string } {
  switch (eventType) {
    case 'application_received':
      return { label: 'Received', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' };
    case 'payment_confirmed':
      return { label: 'Payment', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' };
    case 'processing_started':
      return { label: 'Processing', cls: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' };
    case 'additional_info_required':
      return { label: 'Action Required', cls: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' };
    case 'registration_completed':
      return { label: 'Completed', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200' };
    case 'photocard_available':
      return { label: 'Photo Card Ready', cls: 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300' };
    default:
      return { label: 'Update', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' };
  }
}

export function NecoTrackingDashboard({ initialRef }: Props) {
  const [overview, setOverview] = useState<NecoTrackingOverviewResponse | null>(null);
  const [notifications, setNotifications] = useState<NecoNotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [subView, setSubView] = useState<SubView>('all');
  const [searchQuery, setSearchQuery] = useState(initialRef || '');
  const [expandedBatchIds, setExpandedBatchIds] = useState<Record<string, boolean>>({});
  const [batchCandPage, setBatchCandPage] = useState<Record<string, number>>({});
  const [selectedIndIds, setSelectedIndIds] = useState<string[]>([]);
  const [selectedBatchCandIds, setSelectedBatchCandIds] = useState<Record<string, string[]>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const TRACKING_CAND_PAGE_SIZE = 25;

  const [reportModal, setReportModal] = useState<{
    open: boolean;
    loading: boolean;
    batchRef: string;
    data: NecoBatchReportResponse | null;
    error: string | null;
  }>({ open: false, loading: false, batchRef: '', data: null, error: null });

  useEffect(() => {
    if (initialRef && initialRef.trim() !== '') {
      setSearchQuery(initialRef.trim());
    }
  }, [initialRef]);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [ov, nt] = await Promise.all([
        api.getNecoTrackingOverview(),
        api.listNecoNotifications(40),
      ]);
      setOverview(ov);
      setNotifications(nt.notifications || []);

      // Auto-expand first batch or any batch matching initialRef
      if (ov.school_batches.length > 0) {
        setExpandedBatchIds((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          const matched = initialRef
            ? ov.school_batches.find(
                (b) =>
                  b.batch_reference.toLowerCase().includes(initialRef.toLowerCase()) ||
                  b.candidates.some((c) => c.application_reference.toLowerCase().includes(initialRef.toLowerCase()))
              )
            : ov.school_batches[0];
          return matched ? { [matched.id]: true } : { [ov.school_batches[0].id]: true };
        });
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load NECO tracking records right now.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [initialRef]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const q = searchQuery.trim().toLowerCase();

  const filteredIndividuals = useMemo(() => {
    const list = overview?.individual_applications || [];
    if (!q) return list;
    return list.filter(
      (c) =>
        c.application_reference.toLowerCase().includes(q) ||
        c.candidate_name.toLowerCase().includes(q) ||
        (c.neco_exam_number || '').toLowerCase().includes(q) ||
        String(c.exam_year || '').includes(q)
    );
  }, [overview, q]);

  const filteredBatches = useMemo(() => {
    const list = overview?.school_batches || [];
    if (!q) return list;
    return list.filter(
      (b) =>
        b.batch_reference.toLowerCase().includes(q) ||
        (b.batch_title || '').toLowerCase().includes(q) ||
        String(b.exam_year || '').includes(q) ||
        b.candidates.some(
          (c) =>
            c.application_reference.toLowerCase().includes(q) ||
            c.candidate_name.toLowerCase().includes(q) ||
            (c.neco_exam_number || '').toLowerCase().includes(q)
        )
    );
  }, [overview, q]);

  const releasedIndividuals = useMemo(
    () => filteredIndividuals.filter((c) => c.photocard_released),
    [filteredIndividuals]
  );

  const toggleIndSelect = (id: string) => {
    setSelectedIndIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAllReleasedInd = () => {
    const allIds = releasedIndividuals.map((c) => c.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedIndIds.includes(id));
    setSelectedIndIds(allSelected ? [] : allIds);
  };

  const toggleBatchCandSelect = (batchId: string, candId: string) => {
    setSelectedBatchCandIds((prev) => {
      const cur = prev[batchId] || [];
      const next = cur.includes(candId) ? cur.filter((x) => x !== candId) : [...cur, candId];
      return { ...prev, [batchId]: next };
    });
  };

  const toggleAllReleasedInBatch = (batch: NecoTrackingBatch) => {
    const relIds = batch.candidates.filter((c) => c.photocard_released).map((c) => c.id);
    setSelectedBatchCandIds((prev) => {
      const cur = prev[batch.id] || [];
      const allSelected = relIds.length > 0 && relIds.every((id) => cur.includes(id));
      return { ...prev, [batch.id]: allSelected ? [] : relIds };
    });
  };

  const handleDownloadSingle = async (cand: NecoTrackingCandidate) => {
    setBusyKey(`single:${cand.id}`);
    setFeedback(null);
    try {
      const safeRef = cand.application_reference.replace(/[^A-Za-z0-9_-]/g, '_');
      const safeName = cand.surname.replace(/[^A-Za-z0-9]/g, '');
      const filename = await api.downloadNecoCandidatePhotocard(
        cand.id,
        `NECO_PhotoCard_${safeRef}_${safeName}.pdf`
      );
      setFeedback({ kind: 'success', text: `Downloaded ${filename}` });
      void loadData(true);
    } catch (e: any) {
      setFeedback({ kind: 'error', text: e?.message || 'Unable to download photo card.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadBatchZip = async (batch: NecoTrackingBatch) => {
    setBusyKey(`bzip:${batch.id}`);
    setFeedback(null);
    try {
      const filename = await api.downloadNecoBatchPhotocardsZip(batch.id, batch.batch_reference);
      setFeedback({ kind: 'success', text: `Downloaded batch archive ${filename}` });
    } catch (e: any) {
      setFeedback({ kind: 'error', text: e?.message || 'Unable to download batch photo cards ZIP.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadMultiZip = async (candidateIds: string[], batchId?: string, label = 'selected') => {
    if (candidateIds.length === 0) return;
    setBusyKey(batchId ? `mzip:${batchId}` : 'mzip:ind');
    setFeedback(null);
    try {
      const filename = await api.downloadNecoMultiPhotocardsZip(
        candidateIds,
        batchId,
        `NECO_NCEE_PhotoCards_${label}.zip`
      );
      setFeedback({ kind: 'success', text: `Downloaded ${filename} (${candidateIds.length} selected)` });
    } catch (e: any) {
      setFeedback({ kind: 'error', text: e?.message || 'Unable to download selected photo cards ZIP.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadReportCsv = async (batch: NecoTrackingBatch) => {
    setBusyKey(`csv:${batch.id}`);
    setFeedback(null);
    try {
      const filename = await api.downloadNecoBatchReportCsv(batch.id, batch.batch_reference);
      setFeedback({ kind: 'success', text: `Downloaded completion report ${filename}` });
    } catch (e: any) {
      setFeedback({ kind: 'error', text: e?.message || 'Unable to download batch report CSV.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenReportModal = async (batch: NecoTrackingBatch) => {
    setReportModal({
      open: true,
      loading: true,
      batchRef: batch.batch_reference,
      data: null,
      error: null,
    });
    try {
      const res = await api.getNecoBatchReport(batch.id);
      setReportModal({
        open: true,
        loading: false,
        batchRef: batch.batch_reference,
        data: res,
        error: null,
      });
    } catch (e: any) {
      setReportModal({
        open: true,
        loading: false,
        batchRef: batch.batch_reference,
        data: null,
        error: e?.message || 'Failed to load batch report.',
      });
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
        <p className="text-xs font-medium">Loading your NECO NCEE tracking history &amp; documents…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-500/30 p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Could not load tracking data</p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{error}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadData(false)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const summary = overview?.summary;
  const showIndividual = subView === 'all' || subView === 'individual';
  const showBatches = subView === 'all' || subView === 'batches';
  const showNotifications = subView === 'all' || subView === 'notifications';

  return (
    <div className="space-y-4">
      {/* Feedback banner */}
      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium ${
            feedback.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-300'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-500/10 dark:border-rose-500/30 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Summary KPI Grid */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Candidates', value: summary.total_candidates, tone: 'text-slate-900 dark:text-white' },
            { label: 'Paid', value: summary.paid_candidates, tone: 'text-emerald-700 dark:text-emerald-400' },
            { label: 'In Progress', value: summary.in_progress_candidates, tone: 'text-blue-700 dark:text-blue-400' },
            { label: 'Action Required', value: summary.query_required_candidates, tone: 'text-amber-700 dark:text-amber-400' },
            { label: 'Completed', value: summary.completed_candidates, tone: 'text-emerald-700 dark:text-emerald-400' },
            { label: 'Photo Cards Ready', value: summary.released_photocards_count, tone: 'text-teal-700 dark:text-teal-400' },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 py-3"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{item.label}</div>
              <div className={`text-xl font-bold mt-0.5 tabular-nums ${item.tone}`}>{item.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Filter & Sub-view Toolbar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'all', label: 'All Overview' },
              { key: 'individual', label: `Individual (${overview?.individual_applications.length ?? 0})` },
              { key: 'batches', label: `School Batches (${overview?.school_batches.length ?? 0})` },
              { key: 'notifications', label: `Notifications (${notifications.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubView(t.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                subView === t.key
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ref, name, exam no…"
              className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* INDIVIDUAL CUSTOMER REGISTRATION HISTORY */}
      {showIndividual && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Individual Registration History
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                ({filteredIndividuals.length})
              </span>
            </div>
            {releasedIndividuals.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleAllReleasedInd}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                >
                  {releasedIndividuals.every((c) => selectedIndIds.includes(c.id)) ? (
                    <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                  ) : (
                    <Square className="w-3.5 h-3.5" />
                  )}
                  Select Released ({releasedIndividuals.length})
                </button>
                {selectedIndIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadMultiZip(selectedIndIds, undefined, 'individual')}
                    disabled={busyKey === 'mzip:ind'}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    {busyKey === 'mzip:ind' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Archive className="w-3 h-3" />
                    )}
                    Download ZIP ({selectedIndIds.length})
                  </button>
                )}
              </div>
            )}
          </div>

          {filteredIndividuals.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {q
                ? 'No individual NECO registrations match your search.'
                : 'You have no individual NECO NCEE applications yet.'}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pl-4 pr-2 w-8" />
                      <th className="py-2.5 px-3 font-semibold">Application Ref</th>
                      <th className="py-2.5 px-3 font-semibold">Candidate</th>
                      <th className="py-2.5 px-3 font-semibold">Exam Year</th>
                      <th className="py-2.5 px-3 font-semibold">Payment</th>
                      <th className="py-2.5 px-3 font-semibold">Processing</th>
                      <th className="py-2.5 px-3 font-semibold">Submitted</th>
                      <th className="py-2.5 px-3 font-semibold">Latest Status Update</th>
                      <th className="py-2.5 pl-3 pr-4 font-semibold text-right">Photo Card</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredIndividuals.map((c) => {
                      const sb = appStatusBadge(c.application_status);
                      const isSel = selectedIndIds.includes(c.id);
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-3 pl-4 pr-2 align-top">
                            {c.photocard_released ? (
                              <button
                                type="button"
                                onClick={() => toggleIndSelect(c.id)}
                                aria-label={`Select ${c.candidate_name}`}
                                className="text-slate-500 hover:text-blue-600"
                              >
                                {isSel ? (
                                  <CheckSquare className="w-4 h-4 text-blue-600" />
                                ) : (
                                  <Square className="w-4 h-4" />
                                )}
                              </button>
                            ) : (
                              <span className="inline-block w-4 h-4" />
                            )}
                          </td>
                          <td className="py-3 px-3 align-top font-mono text-[11px] font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            <div>{c.application_reference}</div>
                            {c.neco_exam_number && (
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-normal mt-0.5">
                                Exam: {c.neco_exam_number}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top">
                            <div className="font-semibold text-slate-900 dark:text-white">{c.candidate_name}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {c.exam_centre_name || c.exam_state || '—'}
                            </div>
                          </td>
                          <td className="py-3 px-3 align-top text-slate-700 dark:text-slate-300 tabular-nums">
                            {c.exam_year ?? '—'}
                          </td>
                          <td className="py-3 px-3 align-top">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold capitalize ${paymentBadgeClass(
                                c.payment_status
                              )}`}
                            >
                              {c.payment_status}
                            </span>
                          </td>
                          <td className="py-3 px-3 align-top">
                            <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${sb.cls}`}>
                              {sb.label}
                            </span>
                          </td>
                          <td className="py-3 px-3 align-top text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatDate(c.submitted_at)}
                          </td>
                          <td className="py-3 px-3 align-top text-slate-600 dark:text-slate-300 max-w-xs">
                            <div className="line-clamp-2">{c.latest_status_update}</div>
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              Updated {formatDateTime(c.updated_at)}
                            </div>
                          </td>
                          <td className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap">
                            {c.photocard_released ? (
                              <div className="inline-flex flex-col items-end gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadSingle(c)}
                                  disabled={busyKey === `single:${c.id}`}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                >
                                  {busyKey === `single:${c.id}` ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                  Download
                                </button>
                                {c.download_count > 0 && (
                                  <span className="text-[10px] text-slate-400">
                                    Downloaded {c.download_count}×
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                                <Lock className="w-3 h-3" />
                                Not Released
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredIndividuals.map((c) => {
                  const sb = appStatusBadge(c.application_status);
                  return (
                    <div key={c.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">{c.candidate_name}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {c.application_reference} • {c.exam_year ?? '—'}
                          </div>
                          {c.neco_exam_number && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                              Exam No: {c.neco_exam_number}
                            </div>
                          )}
                        </div>
                        <span className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${sb.cls}`}>
                          {sb.label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold capitalize ${paymentBadgeClass(
                            c.payment_status
                          )}`}
                        >
                          {c.payment_status}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          Submitted {formatDate(c.submitted_at)}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 rounded-lg px-2.5 py-2 border border-slate-100 dark:border-slate-800">
                        {c.latest_status_update}
                      </p>

                      <div className="flex items-center justify-between pt-0.5">
                        {c.photocard_released ? (
                          <button
                            type="button"
                            onClick={() => void handleDownloadSingle(c)}
                            disabled={busyKey === `single:${c.id}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                          >
                            {busyKey === `single:${c.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            Download Photo Card
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Lock className="w-3 h-3" />
                            Photo card locked until released
                          </span>
                        )}
                        {c.download_count > 0 && (
                          <span className="text-[10px] text-slate-400">{c.download_count}× downloaded</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* SCHOOL BULK BATCH TRACKING DASHBOARD */}
      {showBatches && (
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-0.5">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                School Batch Tracking Dashboard
              </h2>
              {overview?.school_profile?.school_name && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  — {overview.school_profile.school_name}
                </span>
              )}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Counts reflect actual candidate records. Partial releases never mark incomplete batches as completed.
            </span>
          </div>

          {filteredBatches.length === 0 ? (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {q
                ? 'No school bulk batches match your search.'
                : 'No school bulk registration batches found on your account.'}
            </div>
          ) : (
            filteredBatches.map((batch) => {
              const t = batch.totals;
              const isOpen = !!expandedBatchIds[batch.id];
              const badge = batchStateBadge(batch);
              const releasedInBatch = batch.candidates.filter((c) => c.photocard_released);
              const selectedIds = selectedBatchCandIds[batch.id] || [];

              return (
                <div
                  key={batch.id}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  {/* Batch Header */}
                  <div className="p-4 space-y-3">
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                            {batch.batch_reference}
                          </span>
                          <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {batch.exam_year && (
                            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                              Exam Year: {batch.exam_year}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          {batch.batch_title && <span className="font-medium text-slate-700 dark:text-slate-300">{batch.batch_title}</span>}
                          <span>Submitted: {formatDate(batch.submitted_at || batch.created_at)}</span>
                          {batch.completed_at && t.is_fully_completed && (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              Completed: {formatDate(batch.completed_at)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Batch Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2">
                        {t.released_photocards_count > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadBatchZip(batch)}
                            disabled={busyKey === `bzip:${batch.id}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                          >
                            {busyKey === `bzip:${batch.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                            All Released ZIP ({t.released_photocards_count})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDownloadReportCsv(batch)}
                          disabled={busyKey === `csv:${batch.id}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold disabled:opacity-50"
                        >
                          {busyKey === `csv:${batch.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                          )}
                          Report CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenReportModal(batch)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          View Report
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBatchIds((prev) => ({ ...prev, [batch.id]: !prev[batch.id] }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {isOpen ? (
                            <>
                              Hide <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              Candidates ({batch.candidates.length}) <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Actual Count Breakdown */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Total Registered</div>
                        <div className="font-bold text-slate-900 dark:text-white tabular-nums">{t.total_registered}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Paid</div>
                        <div className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{t.paid_candidates}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Completed</div>
                        <div className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{t.completed_candidates}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Outstanding</div>
                        <div className="font-bold text-blue-700 dark:text-blue-400 tabular-nums">{t.outstanding_candidates}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Rejected / Cancelled</div>
                        <div className="font-bold text-rose-700 dark:text-rose-400 tabular-nums">{t.rejected_cancelled_candidates}</div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Released Cards</div>
                        <div className="font-bold text-teal-700 dark:text-teal-400 tabular-nums">{t.released_photocards_count}</div>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                        <span>
                          Batch Progress: {t.completed_candidates} of {t.paid_candidates} paid candidate(s) completed
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                          {t.progress_percent}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            t.is_fully_completed ? 'bg-emerald-600' : 'bg-blue-600'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, t.progress_percent))}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Expanded Candidate Records */}
                  {isOpen && (
                    <div className="border-t border-slate-200 dark:border-slate-800">
                      {releasedInBatch.length > 0 && (
                        <div className="px-4 py-2 bg-slate-50/80 dark:bg-slate-950/40 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => toggleAllReleasedInBatch(batch)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                          >
                            {releasedInBatch.every((c) => selectedIds.includes(c.id)) ? (
                              <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <Square className="w-3.5 h-3.5" />
                            )}
                            Select all released cards in batch ({releasedInBatch.length})
                          </button>
                          {selectedIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleDownloadMultiZip(selectedIds, batch.id, batch.batch_reference)
                              }
                              disabled={busyKey === `mzip:${batch.id}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              {busyKey === `mzip:${batch.id}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Archive className="w-3 h-3" />
                              )}
                              Download Selected ZIP ({selectedIds.length})
                            </button>
                          )}
                        </div>
                      )}

                      {batch.candidates.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          No candidates in this batch yet.
                        </div>
                      ) : (
                        (() => {
                          const totalCandPages = Math.max(1, Math.ceil(batch.candidates.length / TRACKING_CAND_PAGE_SIZE));
                          const curCandPage = Math.min(totalCandPages, Math.max(1, batchCandPage[batch.id] || 1));
                          const pageStartIdx = (curCandPage - 1) * TRACKING_CAND_PAGE_SIZE;
                          const pagedBatchCandidates = batch.candidates.slice(
                            pageStartIdx,
                            pageStartIdx + TRACKING_CAND_PAGE_SIZE
                          );
                          return (
                        <>
                          {/* Desktop Candidate Table */}
                          <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                  <th className="py-2 pl-4 pr-2 w-8" />
                                  <th className="py-2 px-2 font-semibold">#</th>
                                  <th className="py-2 px-3 font-semibold">Application Ref</th>
                                  <th className="py-2 px-3 font-semibold">Candidate Name</th>
                                  <th className="py-2 px-3 font-semibold">Payment</th>
                                  <th className="py-2 px-3 font-semibold">Processing</th>
                                  <th className="py-2 px-3 font-semibold">NECO Exam No</th>
                                  <th className="py-2 px-3 font-semibold">Latest Update</th>
                                  <th className="py-2 pl-3 pr-4 font-semibold text-right">Photo Card</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                                {pagedBatchCandidates.map((c) => {
                                  const sb = appStatusBadge(c.application_status);
                                  const isSel = selectedIds.includes(c.id);
                                  return (
                                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                                      <td className="py-2.5 pl-4 pr-2">
                                        {c.photocard_released ? (
                                          <button
                                            type="button"
                                            onClick={() => toggleBatchCandSelect(batch.id, c.id)}
                                            aria-label={`Select ${c.candidate_name}`}
                                            className="text-slate-500 hover:text-blue-600"
                                          >
                                            {isSel ? (
                                              <CheckSquare className="w-4 h-4 text-blue-600" />
                                            ) : (
                                              <Square className="w-4 h-4" />
                                            )}
                                          </button>
                                        ) : (
                                          <span className="inline-block w-4 h-4" />
                                        )}
                                      </td>
                                      <td className="py-2.5 px-2 text-slate-500 tabular-nums">{c.row_number}</td>
                                      <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                        {c.application_reference}
                                      </td>
                                      <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">
                                        {c.candidate_name}
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <span
                                          className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold capitalize ${paymentBadgeClass(
                                            c.payment_status
                                          )}`}
                                        >
                                          {c.payment_status}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3">
                                        <span className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap ${sb.cls}`}>
                                          {sb.label}
                                        </span>
                                      </td>
                                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                        {c.neco_exam_number || '—'}
                                      </td>
                                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                                        {c.latest_status_update}
                                      </td>
                                      <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                                        {c.photocard_released ? (
                                          <button
                                            type="button"
                                            onClick={() => void handleDownloadSingle(c)}
                                            disabled={busyKey === `single:${c.id}`}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                          >
                                            {busyKey === `single:${c.id}` ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                              <Download className="w-3 h-3" />
                                            )}
                                            Download
                                          </button>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                            <Lock className="w-3 h-3" />
                                            Pending
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          {/* Mobile Candidate Cards */}
                          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                            {pagedBatchCandidates.map((c) => {
                              const sb = appStatusBadge(c.application_status);
                              return (
                                <div key={c.id} className="p-3 space-y-2">
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                                        #{c.row_number} {c.candidate_name}
                                      </div>
                                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                        {c.application_reference}
                                      </div>
                                      {c.neco_exam_number && (
                                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                          Exam No: {c.neco_exam_number}
                                        </div>
                                      )}
                                    </div>
                                    <span className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${sb.cls}`}>
                                      {sb.label}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold capitalize ${paymentBadgeClass(
                                        c.payment_status
                                      )}`}
                                    >
                                      {c.payment_status}
                                    </span>
                                    {c.photocard_released ? (
                                      <button
                                        type="button"
                                        onClick={() => void handleDownloadSingle(c)}
                                        disabled={busyKey === `single:${c.id}`}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                      >
                                        {busyKey === `single:${c.id}` ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Download className="w-3 h-3" />
                                        )}
                                        Photo Card
                                      </button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                        <Lock className="w-3 h-3" />
                                        Not Released
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {batch.candidates.length > TRACKING_CAND_PAGE_SIZE && (
                            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                              <span className="tabular-nums">
                                Showing {pageStartIdx + 1}–{Math.min(pageStartIdx + TRACKING_CAND_PAGE_SIZE, batch.candidates.length)} of {batch.candidates.length} candidates
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setBatchCandPage((p) => ({ ...p, [batch.id]: Math.max(1, curCandPage - 1) }))}
                                  disabled={curCandPage <= 1}
                                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold disabled:opacity-40"
                                >
                                  Prev
                                </button>
                                <span className="px-2 font-semibold tabular-nums">
                                  Page {curCandPage} / {totalCandPages}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setBatchCandPage((p) => ({ ...p, [batch.id]: Math.min(totalCandPages, curCandPage + 1) }))}
                                  disabled={curCandPage >= totalCandPages}
                                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold disabled:opacity-40"
                                >
                                  Next
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                          );
                        })()
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* NECO NOTIFICATION HISTORY */}
      {showNotifications && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                NECO Notification History
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">({notifications.length})</span>
            </div>
          </div>

          {notifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No NECO NCEE notifications yet. Status updates and photo card release alerts will appear here.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.map((n) => {
                const em = notifEventMeta(n.event_type);
                return (
                  <div key={n.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`inline-flex px-2 py-0.5 rounded text-[10px] font-semibold ${em.cls}`}>
                          {em.label}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {n.title}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {n.message}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 shrink-0 whitespace-nowrap">
                      <Clock className="w-3 h-3" />
                      {formatDateTime(n.created_at)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* BATCH COMPLETION REPORT MODAL */}
      {reportModal.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Batch Completion Report — {reportModal.batchRef}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Live candidate completion summary generated from verified records.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setReportModal({ open: false, loading: false, batchRef: '', data: null, error: null })
                }
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close report modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1 space-y-4">
              {reportModal.loading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading report…
                </div>
              ) : reportModal.error ? (
                <div className="p-4 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs">
                  {reportModal.error}
                </div>
              ) : reportModal.data ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
                      <div className="text-[10px] text-slate-500">Total Candidates</div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {reportModal.data.candidates.length}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
                      <div className="text-[10px] text-slate-500">Paid</div>
                      <div className="font-bold text-emerald-700 dark:text-emerald-400">
                        {reportModal.data.candidates.filter((c) => c.payment_status === 'paid').length}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
                      <div className="text-[10px] text-slate-500">Completed</div>
                      <div className="font-bold text-emerald-700 dark:text-emerald-400">
                        {reportModal.data.candidates.filter((c) => c.application_status === 'completed').length}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
                      <div className="text-[10px] text-slate-500">Photo Cards Released</div>
                      <div className="font-bold text-teal-700 dark:text-teal-400">
                        {reportModal.data.candidates.filter((c) => c.result_available).length}
                      </div>
                    </div>
                  </div>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase text-slate-500">
                          <th className="py-2 px-2.5">#</th>
                          <th className="py-2 px-2.5">Ref</th>
                          <th className="py-2 px-2.5">Candidate</th>
                          <th className="py-2 px-2.5">Payment</th>
                          <th className="py-2 px-2.5">Status</th>
                          <th className="py-2 px-2.5">Exam No</th>
                          <th className="py-2 px-2.5">Photo Card</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {reportModal.data.candidates.map((r) => (
                          <tr key={r.application_reference}>
                            <td className="py-2 px-2.5 text-slate-500">{r.row_number}</td>
                            <td className="py-2 px-2.5 font-mono text-[11px] text-slate-900 dark:text-white">
                              {r.application_reference}
                            </td>
                            <td className="py-2 px-2.5 text-slate-900 dark:text-white">{r.full_name}</td>
                            <td className="py-2 px-2.5 capitalize text-slate-700 dark:text-slate-300">{r.payment_status}</td>
                            <td className="py-2 px-2.5 capitalize text-slate-700 dark:text-slate-300">
                              {r.application_status.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2 px-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                              {r.neco_exam_number || '—'}
                            </td>
                            <td className="py-2 px-2.5">
                              {r.result_available ? (
                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Released</span>
                              ) : (
                                <span className="text-slate-400">Pending</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
