/**
 * @file NecoSchoolBulkSection.tsx
 * Phase 3 — School Bulk NECO NCEE Registration Workspace (20, 50, 100 & up to 500 candidates per batch).
 *
 * STRICT PHASE 3 NON-PAYMENT BOUNDARY:
 *  - Zero wallet debits, zero Paystack/Flutterwave calls, zero Pay/Checkout buttons.
 *  - All candidate rows save strictly as unpaid draft cohorts awaiting Phase 4 bulk checkout.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { NIGERIA_STATES, getLgasForState, normalizeNigeriaState } from '../../../data/nigeriaGeoData';
import type {
  NecoBatchCandidateItem,
  NecoBatchKpi,
  NecoBatchSummary,
  NecoConfigResponse,
  NecoSchoolProfile,
} from '../../../types';
import { NecoBatchCandidateModal } from './NecoBatchCandidateModal';
import { NecoBatchReportModal } from './NecoBatchReportModal';
import { NecoExcelImportPanel } from './NecoExcelImportPanel';
import { NecoMultiPassportWorkbench } from './NecoMultiPassportWorkbench';
import { NecoPaymentCheckoutModal } from './NecoPaymentCheckoutModal';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Info,
  Loader2,
  PenLine,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';

type CandidateFilterTab = 'all' | 'valid' | 'needs_passport' | 'invalid';

const COHORT_SIZE_PRESETS = [20, 50, 100, 250, 500];
const PAGE_SIZE = 25;

function formatNaira(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₦0.00';
  return `₦${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function NecoSchoolBulkSection() {
  const [config, setConfig] = useState<NecoConfigResponse | null>(null);
  const [schoolProfile, setSchoolProfile] = useState<NecoSchoolProfile | null>(null);
  const [batches, setBatches] = useState<NecoBatchSummary[]>([]);
  const [activeBatchId, setActiveBatchId] = useState<string>('');
  const [activeBatch, setActiveBatch] = useState<NecoBatchSummary | null>(null);
  const [kpi, setKpi] = useState<NecoBatchKpi | null>(null);
  const [candidates, setCandidates] = useState<NecoBatchCandidateItem[]>([]);

  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // School profile editor state
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [spName, setSpName] = useState('');
  const [spType, setSpType] = useState('private_primary');
  const [spRegNo, setSpRegNo] = useState('');
  const [spPrincipal, setSpPrincipal] = useState('');
  const [spContact, setSpContact] = useState('');
  const [spPhone, setSpPhone] = useState('');
  const [spEmail, setSpEmail] = useState('');
  const [spCountry, setSpCountry] = useState('Nigeria');
  const [spState, setSpState] = useState('');
  const [spLga, setSpLga] = useState('');
  const [spAddress, setSpAddress] = useState('');

  // New batch creator state
  const [showNewBatchBox, setShowNewBatchBox] = useState(false);
  const [newBatchSessionId, setNewBatchSessionId] = useState('');
  const [newBatchTitle, setNewBatchTitle] = useState('');
  const [targetCohortPreset, setTargetCohortPreset] = useState<number>(50);
  const [creatingBatch, setCreatingBatch] = useState(false);

  // Rename / Delete batch state
  const [renamingBatch, setRenamingBatch] = useState(false);
  const [renameTitleValue, setRenameTitleValue] = useState('');
  const [confirmDeleteBatch, setConfirmDeleteBatch] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);

  // Modals / workbenches
  const [candidateModalOpen, setCandidateModalOpen] = useState(false);
  const [editingCandidate, setEditingCandidate] = useState<NecoBatchCandidateItem | null>(null);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [passportWorkbenchOpen, setPassportWorkbenchOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  // Table filter & pagination & inline actions
  const [filterTab, setFilterTab] = useState<CandidateFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [confirmDeleteCandId, setConfirmDeleteCandId] = useState<string | null>(null);
  const [deletingCandId, setDeletingCandId] = useState<string | null>(null);

  // Phase 4 selected-candidate bulk checkout, receipts & safe batch cancellation
  const [selectedCandIds, setSelectedCandIds] = useState<string[]>([]);
  const [checkoutModal, setCheckoutModal] = useState<{
    open: boolean;
    mode: 'school_bulk' | 'receipt';
    candidateIds?: string[];
    paymentReference?: string;
  }>({ open: false, mode: 'school_bulk' });
  const [confirmCancelBatch, setConfirmCancelBatch] = useState(false);
  const [cancellingBatch, setCancellingBatch] = useState(false);

  const eligibleUnpaidIds = useMemo(
    () =>
      candidates
        .filter(
          (c) =>
            c.payment_status === 'unpaid' &&
            c.validation_status === 'valid' &&
            Boolean(c.passport_document_ref) &&
            Boolean(c.exam_centre_id)
        )
        .map((c) => c.id),
    [candidates]
  );

  useEffect(() => {
    setSelectedCandIds((prev) => prev.filter((id) => eligibleUnpaidIds.includes(id)));
  }, [eligibleUnpaidIds, activeBatchId]);

  const toggleSelectCandidate = (id: string) => {
    setSelectedCandIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllEligible = () => {
    if (eligibleUnpaidIds.length === 0) return;
    const allSelected = eligibleUnpaidIds.every((id) => selectedCandIds.includes(id));
    setSelectedCandIds(allSelected ? [] : [...eligibleUnpaidIds]);
  };

  const handleCancelPaidBatch = async () => {
    if (!activeBatch) return;
    setCancellingBatch(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await api.cancelNecoBatchCheckout(
        activeBatch.id,
        'School requested batch self-cancellation prior to staff claim.'
      );
      setBannerSuccess(
        `Batch ${activeBatch.batch_reference} cancelled and ${formatNaira(res.cancellation.refund_amount)} refunded to your wallet (Ref: ${res.cancellation.refund_reference}).`
      );
      setConfirmCancelBatch(false);
      await loadBatchDetails(activeBatch.id);
      const listRes = await api.listNecoBatches();
      if (Array.isArray(listRes.batches)) setBatches(listRes.batches);
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to cancel this batch.');
    } finally {
      setCancellingBatch(false);
    }
  };
  const [downloadingCandDocId, setDownloadingCandDocId] = useState<string | null>(null);

  // Protected passport lightbox preview
  const [previewCand, setPreviewCand] = useState<NecoBatchCandidateItem | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const previewBlobRef = useRef<string | null>(null);

  const revokePreviewBlob = useCallback(() => {
    if (previewBlobRef.current) {
      URL.revokeObjectURL(previewBlobRef.current);
      previewBlobRef.current = null;
    }
    setPreviewBlobUrl(null);
  }, []);

  useEffect(() => {
    return () => revokePreviewBlob();
  }, [revokePreviewBlob]);

  const populateSchoolProfileForm = useCallback((p: NecoSchoolProfile | null) => {
    if (!p) return;
    setSpName(p.school_name || '');
    setSpType(p.school_type || 'private_primary');
    setSpRegNo(p.registration_number || '');
    setSpPrincipal(p.principal_name || '');
    setSpContact(p.contact_person || '');
    setSpPhone(p.phone_number || '');
    setSpEmail(p.email || '');
    setSpCountry(p.country || 'Nigeria');
    setSpState(normalizeNigeriaState(p.state || '') || p.state || '');
    setSpLga(p.lga || '');
    setSpAddress(p.address || '');
  }, []);

  const loadBatchDetails = useCallback(async (batchId: string) => {
    if (!batchId) {
      setActiveBatch(null);
      setKpi(null);
      setCandidates([]);
      return;
    }
    setLoadingBatch(true);
    setBannerError(null);
    try {
      const res = await api.getNecoBatch(batchId);
      setActiveBatch(res.batch);
      setKpi(res.kpi);
      setCandidates(res.candidates || []);
      setRenameTitleValue(res.batch?.batch_title || '');
      setPage(1);
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to load batch details.');
    } finally {
      setLoadingBatch(false);
    }
  }, []);

  const loadWorkspace = useCallback(async () => {
    setLoadingInit(true);
    setBannerError(null);
    try {
      const [cfgRes, spRes, batchesRes] = await Promise.all([
        api.getNecoConfig(),
        api.getNecoSchoolProfile(),
        api.listNecoBatches(),
      ]);
      setConfig(cfgRes);
      const openSess =
        cfgRes.sessions.find((s) => s.status === 'open' || s.status === 'late_open') ||
        cfgRes.sessions[0];
      if (openSess) setNewBatchSessionId(openSess.id);

      setSchoolProfile(spRes.school_profile);
      if (spRes.school_profile) {
        populateSchoolProfileForm(spRes.school_profile);
      } else {
        setEditingProfile(true);
      }

      const list = batchesRes.batches || [];
      setBatches(list);
      if (list.length > 0) {
        const targetId = activeBatchId && list.some((b) => b.id === activeBatchId) ? activeBatchId : list[0].id;
        setActiveBatchId(targetId);
        await loadBatchDetails(targetId);
      } else {
        setActiveBatchId('');
        setActiveBatch(null);
        setKpi(null);
        setCandidates([]);
      }
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to load School Bulk NECO workspace.');
    } finally {
      setLoadingInit(false);
    }
  }, [activeBatchId, loadBatchDetails, populateSchoolProfileForm]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const spStateLgas = useMemo(() => getLgasForState(spState), [spState]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return candidates.filter((c) => {
      if (filterTab === 'valid') {
        const ok = c.validation_status === 'valid' && Boolean(c.passport_document_ref);
        if (!ok) return false;
      } else if (filterTab === 'needs_passport') {
        const missingPhoto = !c.passport_document_ref && c.validation_status !== 'invalid';
        if (!missingPhoto && c.validation_status !== 'needs_passport') return false;
      } else if (filterTab === 'invalid') {
        if (c.validation_status !== 'invalid') return false;
      }
      if (!q) return true;
      const haystack = [
        c.application_reference,
        c.serial_no,
        c.surname,
        c.first_name,
        c.middle_name,
        c.nin_last4,
        c.state_of_origin,
        c.primary_school_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [candidates, filterTab, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredCandidates.length / PAGE_SIZE));
  const pagedCandidates = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredCandidates.slice(start, start + PAGE_SIZE);
  }, [filteredCandidates, page, totalPages]);

  const handleSaveSchoolProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setBannerSuccess(null);
    setSavingProfile(true);
    try {
      const res = await api.saveNecoSchoolProfile({
        school_name: spName.trim(),
        school_type: spType,
        registration_number: spRegNo.trim() || undefined,
        principal_name: spPrincipal.trim() || undefined,
        contact_person: spContact.trim(),
        phone_number: spPhone.trim(),
        email: spEmail.trim(),
        country: spCountry.trim() || 'Nigeria',
        state: spState.trim(),
        lga: spLga.trim(),
        address: spAddress.trim(),
      });
      setSchoolProfile(res.school_profile);
      setEditingProfile(false);
      setBannerSuccess(res.message || 'School profile saved.');
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to save school profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBatchSessionId) {
      setBannerError('Please select an active NECO examination session.');
      return;
    }
    setBannerError(null);
    setBannerSuccess(null);
    setCreatingBatch(true);
    try {
      const computedTitle =
        newBatchTitle.trim() ||
        `${schoolProfile?.school_name || 'School'} — Cohort (${targetCohortPreset} Target)`;
      const res = await api.createNecoBatch({
        session_id: newBatchSessionId,
        batch_title: computedTitle,
        school_profile_id: schoolProfile?.id,
      });
      const created = res.batch;
      setBatches((prev) => [created, ...prev]);
      setActiveBatchId(created.id);
      setShowNewBatchBox(false);
      setNewBatchTitle('');
      await loadBatchDetails(created.id);
      setBannerSuccess(`Draft batch ${created.batch_reference} created.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to create draft batch.');
    } finally {
      setCreatingBatch(false);
    }
  };

  const handleRenameBatch = async () => {
    if (!activeBatch || !renameTitleValue.trim()) return;
    setBannerError(null);
    try {
      const res = await api.updateNecoBatch(activeBatch.id, { batch_title: renameTitleValue.trim() });
      setActiveBatch(res.batch);
      setBatches((prev) => prev.map((b) => (b.id === res.batch.id ? { ...b, ...res.batch } : b)));
      setRenamingBatch(false);
      setBannerSuccess('Batch title updated.');
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to rename draft batch.');
    }
  };

  const handleDeleteBatch = async () => {
    if (!activeBatch) return;
    setBannerError(null);
    setDeletingBatch(true);
    try {
      const deletedId = activeBatch.id;
      await api.deleteNecoBatch(deletedId);
      const remaining = batches.filter((b) => b.id !== deletedId);
      setBatches(remaining);
      setConfirmDeleteBatch(false);
      if (remaining.length > 0) {
        setActiveBatchId(remaining[0].id);
        await loadBatchDetails(remaining[0].id);
      } else {
        setActiveBatchId('');
        setActiveBatch(null);
        setKpi(null);
        setCandidates([]);
      }
      setBannerSuccess('Draft batch deleted.');
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to delete batch.');
    } finally {
      setDeletingBatch(false);
    }
  };

  const handleDeleteCandidate = async (candidateId: string) => {
    if (!activeBatch) return;
    setDeletingCandId(candidateId);
    setBannerError(null);
    try {
      const res = await api.deleteNecoBatchCandidate(activeBatch.id, candidateId);
      setCandidates((prev) => prev.filter((c) => c.id !== candidateId));
      setActiveBatch(res.batch);
      setKpi(res.kpi);
      setConfirmDeleteCandId(null);
      setBannerSuccess(res.message || 'Candidate removed from draft batch.');
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to delete candidate row.');
    } finally {
      setDeletingCandId(null);
    }
  };

  const handleOpenPassportPreview = async (cand: NecoBatchCandidateItem) => {
    if (!cand.passport_document_ref) return;
    revokePreviewBlob();
    setPreviewCand(cand);
    setLoadingPreview(true);
    try {
      const res = await api.fetchNecoPassportBlobUrl(cand.passport_url || cand.passport_document_ref);
      previewBlobRef.current = res.blobUrl;
      setPreviewBlobUrl(res.blobUrl);
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to load candidate passport image.');
      setPreviewCand(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadResultDoc = async (cand: NecoBatchCandidateItem) => {
    setDownloadingCandDocId(cand.id);
    setBannerError(null);
    try {
      await api.downloadNecoCandidateDocument(
        cand.id,
        `${cand.application_reference}_${cand.surname}.pdf`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Result document is not released yet for this candidate.');
    } finally {
      setDownloadingCandDocId(null);
    }
  };

  if (loadingInit) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-600 dark:text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
        <span>Loading School Bulk NECO workspace...</span>
      </div>
    );
  }

  const isDraftBatch = activeBatch?.status === 'draft';

  return (
    <div className="space-y-4">
      {/* Phase 3 No-Payment Notice */}
      <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-blue-900 dark:text-blue-200">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" />
          <div>
            <span className="font-bold">School Bulk Registration &amp; Wallet Checkout:</span>{' '}
            Prepare 20, 50, 100, or up to 500 candidates per school batch via manual entry or Excel/CSV import + chunked passport uploads. Select ready candidates for atomic wallet checkout with Transaction PIN authorization.
          </div>
        </div>
        <span className="font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 text-blue-800 dark:text-blue-300">
          UNPAID DRAFT WORKSPACE
        </span>
      </div>

      {bannerError && (
        <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button type="button" onClick={() => setBannerError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bannerSuccess}</span>
          </div>
          <button type="button" onClick={() => setBannerSuccess(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. School Profile Section */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                School / Tutorial Centre Profile
              </h2>
              {schoolProfile && !editingProfile && (
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {schoolProfile.school_name}
                  </span>{' '}
                  · {schoolProfile.state} ({schoolProfile.lga}) · Contact: {schoolProfile.contact_person} (
                  <span className="font-mono">{schoolProfile.phone_number}</span>)
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setEditingProfile((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>{editingProfile ? 'Hide Form' : schoolProfile ? 'Edit School Profile' : 'Setup School Profile'}</span>
          </button>
        </div>

        {editingProfile && (
          <form onSubmit={handleSaveSchoolProfile} className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  School / Centre Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={spName}
                  onChange={(e) => setSpName(e.target.value)}
                  placeholder="e.g. Al-Ameen Model Primary School"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Institution Type <span className="text-rose-500">*</span>
                </label>
                <select
                  value={spType}
                  onChange={(e) => setSpType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="private_primary">Private Primary School</option>
                  <option value="public_primary">Public Primary School</option>
                  <option value="tutorial_centre">Tutorial / Coaching Centre</option>
                  <option value="registered_agent">Accredited Registration Agent</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  MOE / RC Registration No
                </label>
                <input
                  type="text"
                  value={spRegNo}
                  onChange={(e) => setSpRegNo(e.target.value)}
                  placeholder="Optional registration code"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Head Teacher / Principal
                </label>
                <input
                  type="text"
                  value={spPrincipal}
                  onChange={(e) => setSpPrincipal(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Coordinator Contact Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={spContact}
                  onChange={(e) => setSpContact(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Phone Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  value={spPhone}
                  onChange={(e) => setSpPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  School Email <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={spEmail}
                  onChange={(e) => setSpEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  State <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={spState}
                  onChange={(e) => {
                    setSpState(e.target.value);
                    setSpLga('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select state</option>
                  {NIGERIA_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  LGA <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={spLga}
                  onChange={(e) => setSpLga(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select LGA</option>
                  {spStateLgas.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  School Street Address <span className="text-rose-500">*</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={spAddress}
                    onChange={(e) => setSpAddress(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                  >
                    {savingProfile ? 'Saving...' : 'Save Profile'}
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* 2. Batch Selector & Creator */}
      {schoolProfile && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap flex-1">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 shrink-0">
                Active Batch:
              </label>
              <select
                value={activeBatchId}
                onChange={(e) => {
                  const id = e.target.value;
                  setActiveBatchId(id);
                  loadBatchDetails(id);
                }}
                className="min-w-[260px] flex-1 max-w-md px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-medium"
              >
                {batches.length === 0 && <option value="">No batches created yet</option>}
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batch_reference} · {b.batch_title} ({b.candidate_count} candidates · {b.status})
                  </option>
                ))}
              </select>

              {activeBatch && isDraftBatch && !renamingBatch && (
                <button
                  type="button"
                  onClick={() => {
                    setRenameTitleValue(activeBatch.batch_title);
                    setRenamingBatch(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <PenLine className="w-3.5 h-3.5" />
                  <span>Rename</span>
                </button>
              )}
              {activeBatch && isDraftBatch && !confirmDeleteBatch && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteBatch(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Draft</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowNewBatchBox((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 shrink-0 self-start md:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showNewBatchBox ? 'Cancel New Batch' : 'New Draft Batch'}</span>
            </button>
          </div>

          {renamingBatch && activeBatch && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={renameTitleValue}
                onChange={(e) => setRenameTitleValue(e.target.value)}
                className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleRenameBatch}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
              >
                Save Title
              </button>
              <button
                type="button"
                onClick={() => setRenamingBatch(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
            </div>
          )}

          {confirmDeleteBatch && activeBatch && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 p-3 flex items-center justify-between gap-3 flex-wrap text-xs text-rose-900 dark:text-rose-200">
              <span>
                Delete draft batch <strong>{activeBatch.batch_reference}</strong> and its {activeBatch.candidate_count} unpaid candidate(s)?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={deletingBatch}
                  onClick={handleDeleteBatch}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold disabled:opacity-50"
                >
                  {deletingBatch ? 'Deleting...' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteBatch(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {showNewBatchBox && (
            <form
              onSubmit={handleCreateBatch}
              className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Exam Session <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={newBatchSessionId}
                  onChange={(e) => setNewBatchSessionId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {(config?.sessions || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.session_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Cohort Scale
                </label>
                <div className="flex items-center gap-1 flex-wrap">
                  {COHORT_SIZE_PRESETS.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setTargetCohortPreset(sz)}
                      className={`px-2 py-1.5 rounded-md border text-[11px] font-mono tabular-nums font-semibold ${
                        targetCohortPreset === sz
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Batch Title
                </label>
                <input
                  type="text"
                  value={newBatchTitle}
                  onChange={(e) => setNewBatchTitle(e.target.value)}
                  placeholder={`${schoolProfile.school_name} — ${targetCohortPreset} Cohort`}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={creatingBatch}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {creatingBatch ? 'Creating Batch...' : 'Create Draft Batch'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* 3. Active Batch KPI Strip, Toolbar & Candidate Register */}
      {activeBatch && (
        <>
          {kpi && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Candidates</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {kpi.total_candidates} <span className="text-xs font-normal text-slate-400">/ 500</span>
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-400">Ready (Valid + Photo)</div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {kpi.valid_count}
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-amber-700 dark:text-amber-400">Needs Passport</div>
                <div className="text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300 mt-0.5">
                  {kpi.needs_passport_count}
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-rose-700 dark:text-rose-400">Needs Fix</div>
                <div className="text-lg font-bold font-mono tabular-nums text-rose-700 dark:text-rose-300 mt-0.5">
                  {kpi.invalid_count}
                </div>
              </div>
              <div className="col-span-2 md:col-span-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Estimated Batch Cost</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {formatNaira(kpi.estimated_total_amount)}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Unpaid Draft Estimate</div>
              </div>
            </div>
          )}

          {kpi && kpi.duplicate_photo_warnings > 0 && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                <strong>{kpi.duplicate_photo_warnings}</strong> candidate row(s) currently share identical passport photo SHA-256 hashes. Review passport matches before finalizing.
              </span>
            </div>
          )}

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Toolbar */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                {isDraftBatch && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCandidate(null);
                        setCandidateModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Candidate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExcelModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel / CSV Import</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPassportWorkbenchOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>
                        Multi-Passport Upload
                        {kpi && kpi.unmatched_passports_count > 0 ? ` (${kpi.unmatched_passports_count} Pool)` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={eligibleUnpaidIds.length === 0}
                      onClick={() =>
                        setCheckoutModal({
                          open: true,
                          mode: 'school_bulk',
                          candidateIds:
                            selectedCandIds.length > 0 ? selectedCandIds : eligibleUnpaidIds,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>
                        {selectedCandIds.length > 0
                          ? `Pay Selected (${selectedCandIds.length})`
                          : `Pay Ready (${eligibleUnpaidIds.length})`}
                      </span>
                    </button>
                  </>
                )}
                {activeBatch.payment_reference && (
                  <button
                    type="button"
                    onClick={() =>
                      setCheckoutModal({
                        open: true,
                        mode: 'receipt',
                        paymentReference: activeBatch.payment_reference || undefined,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Payment Receipt</span>
                  </button>
                )}
                {activeBatch.status === 'pending' &&
                  Boolean(activeBatch.payment_reference) &&
                  !activeBatch.claimed_by &&
                  !activeBatch.assigned_to &&
                  (confirmCancelBatch ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={cancellingBatch}
                        onClick={handleCancelPaidBatch}
                        className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {cancellingBatch ? 'Refunding…' : 'Confirm Batch Refund'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCancelBatch(false)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                      >
                        Keep
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmCancelBatch(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-700/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Cancel &amp; Refund</span>
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => setReportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>School Report &amp; CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => loadBatchDetails(activeBatch.id)}
                  disabled={loadingBatch}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingBatch ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5">
                  {(
                    [
                      ['all', 'All'],
                      ['valid', 'Ready'],
                      ['needs_passport', 'Needs Photo'],
                      ['invalid', 'Needs Fix'],
                    ] as Array<[CandidateFilterTab, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setFilterTab(key);
                        setPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        filterTab === key
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search name, ref, S/N..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white w-48"
                  />
                </div>
              </div>
            </div>

            {/* Table */}
            {loadingBatch ? (
              <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                <span>Refreshing candidate register...</span>
              </div>
            ) : pagedCandidates.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {candidates.length === 0
                    ? 'This draft batch has no candidates yet.'
                    : 'No candidates match the current filter or search.'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Use Add Candidate for manual entry or Excel / CSV Import to load 20, 50, 100, or up to 500 students.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    <tr>
                      {isDraftBatch && (
                        <th className="py-2.5 px-3 w-9">
                          <input
                            type="checkbox"
                            aria-label="Select all ready candidates"
                            disabled={eligibleUnpaidIds.length === 0}
                            checked={
                              eligibleUnpaidIds.length > 0 &&
                              eligibleUnpaidIds.every((id) => selectedCandIds.includes(id))
                            }
                            onChange={toggleSelectAllEligible}
                            className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                          />
                        </th>
                      )}
                      <th className="py-2.5 px-3"># / S/N</th>
                      <th className="py-2.5 px-3">Candidate &amp; Ref</th>
                      <th className="py-2.5 px-3">Sex · DOB · NIN</th>
                      <th className="py-2.5 px-3">Origin / Choices</th>
                      <th className="py-2.5 px-3">Passport</th>
                      <th className="py-2.5 px-3">Validation</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {pagedCandidates.map((cand) => {
                      const choicesFilled = [
                        cand.choice_nc_college_id,
                        cand.choice_ne_college_id,
                        cand.choice_nw_college_id,
                        cand.choice_se_college_id,
                        cand.choice_ss_college_id,
                        cand.choice_sw_college_id,
                      ].filter(Boolean).length;
                      const resultReady =
                        cand.application_status === 'completed' && Boolean(cand.result_document_ref);
                      const isSelectable =
                        cand.payment_status === 'unpaid' &&
                        cand.validation_status === 'valid' &&
                        Boolean(cand.passport_document_ref) &&
                        Boolean(cand.exam_centre_id);

                      return (
                        <tr
                          key={cand.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top"
                        >
                          {isDraftBatch && (
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                aria-label={`Select ${cand.surname} ${cand.first_name}`}
                                disabled={!isSelectable}
                                checked={selectedCandIds.includes(cand.id)}
                                onChange={() => toggleSelectCandidate(cand.id)}
                                className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500 disabled:opacity-35"
                              />
                            </td>
                          )}
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            <div>#{cand.row_number ?? '—'}</div>
                            {cand.serial_no && (
                              <div className="text-[10px] text-slate-500">S/N {cand.serial_no}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {cand.surname} {cand.first_name} {cand.middle_name || ''}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {cand.application_reference}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            <div>
                              {cand.gender} · {cand.date_of_birth}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              NIN: {cand.nin_masked || 'Not set'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                            <div>
                              {cand.state_of_origin || '—'} / {cand.lga_of_origin || '—'}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              Zones: {choicesFilled}/6 · Centre: {cand.exam_centre_id ? 'Set' : 'Missing'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            {cand.passport_document_ref ? (
                              <button
                                type="button"
                                onClick={() => handleOpenPassportPreview(cand)}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Uploaded</span>
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                Missing Photo
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 max-w-xs">
                            {cand.validation_status === 'valid' && cand.passport_document_ref ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-500/30 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="w-3 h-3" />
                                Ready
                              </span>
                            ) : cand.validation_status === 'invalid' ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center rounded-md border border-rose-200 dark:border-rose-500/30 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                  Needs Fix
                                </span>
                                {Array.isArray(cand.validation_errors) && cand.validation_errors.length > 0 && (
                                  <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                    {typeof cand.validation_errors[0] === 'string'
                                      ? cand.validation_errors[0]
                                      : cand.validation_errors[0]?.message}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center rounded-md border border-amber-200 dark:border-amber-500/30 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                Needs Passport
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            <div>{cand.application_status}</div>
                            <div className="text-slate-400">{cand.payment_status}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {isDraftBatch && cand.payment_status === 'unpaid' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCandidate(cand);
                                      setCandidateModalOpen(true);
                                    }}
                                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                                  >
                                    Edit
                                  </button>
                                  {confirmDeleteCandId === cand.id ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={deletingCandId === cand.id}
                                        onClick={() => handleDeleteCandidate(cand.id)}
                                        className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold disabled:opacity-50"
                                      >
                                        {deletingCandId === cand.id ? '...' : 'Confirm'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteCandId(null)}
                                        className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px]"
                                      >
                                        No
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteCandId(cand.id)}
                                      className="px-2 py-1 rounded-md border border-rose-200 dark:border-rose-500/30 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </>
                              )}
                              <button
                                type="button"
                                disabled={!resultReady || downloadingCandDocId === cand.id}
                                title={
                                  resultReady
                                    ? 'Download verified NECO result document'
                                    : 'Available only after completion and document release'
                                }
                                onClick={() => handleDownloadResultDoc(cand)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 disabled:opacity-40"
                              >
                                <Download className="w-3 h-3" />
                                <span>Result</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            {filteredCandidates.length > PAGE_SIZE && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span className="font-mono tabular-nums">
                  Showing {(Math.min(page, totalPages) - 1) * PAGE_SIZE + 1}–
                  {Math.min(Math.min(page, totalPages) * PAGE_SIZE, filteredCandidates.length)} of{' '}
                  {filteredCandidates.length} candidates
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="font-mono tabular-nums px-2">
                    {Math.min(page, totalPages)} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Protected Passport Preview Lightbox */}
      {previewCand && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                {previewCand.surname} {previewCand.first_name} ({previewCand.application_reference})
              </div>
              <button
                type="button"
                onClick={() => {
                  revokePreviewBlob();
                  setPreviewCand(null);
                }}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="w-full aspect-square rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
              {loadingPreview ? (
                <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              ) : previewBlobUrl ? (
                <img
                  src={previewBlobUrl}
                  alt={`${previewCand.surname} passport`}
                  className="w-full h-full object-contain"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Sub-Modals */}
      {activeBatch && (
        <>
          <NecoBatchCandidateModal
            open={candidateModalOpen}
            batchId={activeBatch.id}
            sessionId={activeBatch.session_id}
            schoolProfile={schoolProfile}
            examCentres={config?.exam_centres || []}
            unityColleges={config?.unity_colleges || []}
            editingCandidate={editingCandidate}
            onClose={() => {
              setCandidateModalOpen(false);
              setEditingCandidate(null);
            }}
            onSaved={async ({ message }) => {
              setBannerSuccess(message);
              await loadBatchDetails(activeBatch.id);
            }}
          />

          <NecoExcelImportPanel
            open={excelModalOpen}
            batchId={activeBatch.id}
            sessionId={activeBatch.session_id}
            currentCandidateCount={kpi?.total_candidates ?? candidates.length}
            onClose={() => setExcelModalOpen(false)}
            onCommitted={({ batch, kpi: nextKpi, candidates: nextCands, message }) => {
              if (batch) setActiveBatch(batch);
              if (nextKpi) setKpi(nextKpi);
              if (nextCands) setCandidates(nextCands);
              setBannerSuccess(message);
              setPage(1);
            }}
          />

          <NecoMultiPassportWorkbench
            open={passportWorkbenchOpen}
            batchId={activeBatch.id}
            candidates={candidates}
            onClose={() => setPassportWorkbenchOpen(false)}
            onBatchUpdated={({ kpi: nextKpi, candidates: nextCands, message }) => {
              if (nextKpi) setKpi(nextKpi);
              if (nextCands) setCandidates(nextCands);
              if (message) setBannerSuccess(message);
            }}
          />

          <NecoBatchReportModal
            open={reportModalOpen}
            batchId={activeBatch.id}
            onClose={() => setReportModalOpen(false)}
          />

          <NecoPaymentCheckoutModal
            isOpen={checkoutModal.open}
            onClose={() => setCheckoutModal({ open: false, mode: 'school_bulk' })}
            mode={checkoutModal.mode}
            targetId={activeBatch.id}
            targetLabel={`${activeBatch.batch_title || activeBatch.batch_reference} (${activeBatch.batch_reference})`}
            selectedCandidateIds={checkoutModal.candidateIds}
            paymentReference={checkoutModal.paymentReference}
            onPaymentSuccess={async (receipt, meta) => {
              setSelectedCandIds([]);
              setBannerSuccess(
                meta?.wasSplit
                  ? `Paid ${receipt.candidate_count} candidate(s) (${receipt.payment_reference}). A new committed batch was created for processing; remaining drafts stayed here.`
                  : `Batch paid (${receipt.payment_reference}) and queued for HAMBAK manual processing.`
              );
              try {
                const listRes = await api.listNecoBatches();
                if (Array.isArray(listRes.batches)) {
                  setBatches(listRes.batches);
                }
              } catch {
                // ignore list refresh error
              }
              await loadBatchDetails(activeBatch.id);
            }}
          />
        </>
      )}
    </div>
  );
}
