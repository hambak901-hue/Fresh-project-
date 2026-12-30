import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Loader2,
  Search,
  Lock,
  X,
  Eye,
  MoreVertical,
  Clock,
  Send,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
} from 'lucide-react';
import { api } from '../../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../../lib/idempotency';
import { useAuth } from '../../../context/AuthContext';
import { useAdminOpsWorkbench } from '../../../context/AdminOpsWorkbenchContext';
import { ServiceSubmissionCallout } from './ServiceSubmissionCallout';
import { ProtectedResultPhoto } from './ProtectedResultPhoto';
import { AdditionalServiceCatalogItem, AdditionalServiceRequest } from '../../../types';
import { sanitizeCustomerReply } from '../../../lib/customerMessage';

interface NinValidationWorkspaceProps {
  service: AdditionalServiceCatalogItem;
  visibleCatalogServices: AdditionalServiceCatalogItem[];
  isDedicatedMode: boolean;
  serviceTitleOverride?: string;
  onSelectService: (serviceKey: string) => void;
  walletBalance: number;
  requests: AdditionalServiceRequest[];
  loadingHistory: boolean;
  pollingId: string | null;
  onPollRow: (req: AdditionalServiceRequest) => Promise<void>;
  onRefreshHistory: () => Promise<void>;
  onOpenDetail: (req: AdditionalServiceRequest) => void;
  onOpenHistoryTab?: () => void;
  onBatchSubmitted: () => Promise<void>;
  onUpsertRequest: (req: AdditionalServiceRequest) => void;
}

interface ParsedValidationFields {
  nin: string;
  name: string;
  dob: string;
  trackingId: string;
  reply: string;
  sentLabel: string;
  statusKey: string;
  statusLabel: string;
  statusClass: string;
  photoUrl: string | null;
  photoDownloadUrl: string | null;
  photoFilename: string;
  extraFields: Array<{ label: string; value: string }>;
}

const OMITTED_EXTRA_KEYS = new Set([
  'nin',
  'name',
  'full_name',
  'fullname',
  'firstname',
  'first_name',
  'middlename',
  'middle_name',
  'surname',
  'last_name',
  'dob',
  'birthdate',
  'date_of_birth',
  'tracking_id',
  'nimc_tracking_id',
  'reply',
  'response',
  'remarks',
  'remark',
  'admin_note',
  'message',
  'status',
  'photo',
  'image',
  'picture',
  'passport',
  'passport_photo',
  'avatar',
  'face',
  'img',
  'base64image',
  'base64_image',
  'photo_base64',
  'photo_url',
  'image_url',
  'passport_url',
  'picture_url',
  'avatar_url',
  'photo_document_id',
  'secondary_document_id',
  'result_document_id',
  'result_photo_document',
  'has_photo',
  'success',
  'code',
  'error',
]);

function getValidationStatusMeta(
  status: string,
  providerRefunded?: boolean | null,
  refundReference?: string | null,
  isAdminOps?: boolean
): {
  key: string;
  label: string;
  badgeClass: string;
} {
  const st = String(status || 'pending').toLowerCase();
  if (st === 'completed') {
    return {
      key: 'completed',
      label: 'COMPLETED',
      badgeClass:
        'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (st === 'refunded') {
    return {
      key: 'refunded',
      label: 'REFUNDED',
      badgeClass:
        'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
    };
  }
  if (st === 'failed' || st === 'rejected') {
    if (providerRefunded) {
      if (refundReference) {
        return {
          key: 'refunded',
          label: 'REFUNDED',
          badgeClass:
            'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
        };
      }
      if (isAdminOps) {
        return {
          key: 'refunded',
          label: 'PROVIDER REFUNDED',
          badgeClass:
            'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
        };
      }
      return {
        key: 'failed',
        label: 'FAILED · PENDING REFUND',
        badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
      };
    }
    return {
      key: 'failed',
      label: st === 'failed' ? 'FAILED' : 'REJECTED',
      badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  }
  if (st === 'query_required') {
    return {
      key: 'query_required',
      label: 'QUERY NEEDED',
      badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    };
  }
  if (st === 'not_found') {
    return {
      key: 'not_found',
      label: 'NOT FOUND',
      badgeClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    };
  }
  return {
    key: 'in_progress',
    label: 'IN-PROGRESS',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  };
}

function formatSentTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function extractValidationFields(
  req: AdditionalServiceRequest,
  isAdminOps = false
): ParsedValidationFields {
  const fields = (req.submitted_fields && typeof req.submitted_fields === 'object'
    ? req.submitted_fields
    : {}) as Record<string, any>;
  const details = (req.result_details && typeof req.result_details === 'object'
    ? req.result_details
    : {}) as Record<string, any>;

  const nin = String(fields.nin || req.masked_identifier || '—').trim() || '—';

  let name = String(details.name || details.full_name || details.fullname || '').trim();
  if (!name) {
    name = [
      details.firstname || details.first_name || '',
      details.middlename || details.middle_name || '',
      details.surname || details.last_name || '',
    ]
      .map(v => String(v || '').trim())
      .filter(Boolean)
      .join(' ');
  }

  const dob = String(details.dob || details.birthdate || details.date_of_birth || '').trim() || '—';
  const trackingId =
    String(
      req.provider_tracking_id || details.tracking_id || details.nimc_tracking_id || ''
    ).trim() || '—';
  const reqStatusLower = String(req.status || 'pending').toLowerCase();
  const isTerminalFailureOrRefund =
    reqStatusLower === 'refunded' || reqStatusLower === 'failed' || reqStatusLower === 'rejected';
  const reply = sanitizeCustomerReply(
    (isTerminalFailureOrRefund ? req.provider_remarks : '') ||
      details.reply ||
      details.remarks ||
      details.remark ||
      details.admin_note ||
      req.provider_remarks ||
      details.message ||
      ''
  );

  const st = getValidationStatusMeta(
    req.status,
    Boolean((req as { provider_refunded?: boolean | null }).provider_refunded),
    (req as { refund_reference?: string | null }).refund_reference ?? null,
    isAdminOps
  );
  const photoDoc = req.result_photo_document || null;
  const photoUrl = photoDoc?.preview_url || photoDoc?.file_url || null;
  const photoDownloadUrl = photoDoc?.download_url || photoUrl;
  const photoFilename = photoDoc?.original_name || `nin_photo_${nin}.jpg`;

  const extraFields: Array<{ label: string; value: string }> = [];
  for (const [k, rawVal] of Object.entries(details)) {
    const lk = k.toLowerCase();
    if (OMITTED_EXTRA_KEYS.has(lk)) continue;
    if (rawVal === null || rawVal === undefined) continue;
    if (typeof rawVal === 'object') continue;
    const val = String(rawVal).trim();
    if (!val || val.length > 180) continue;
    if (val.toLowerCase().startsWith('data:image/')) continue;
    if (val.includes('[BINARY_OMITTED')) continue;
    const label = k
      .replace(/_/g, ' ')
      .replace(/\b\w/g, ch => ch.toUpperCase());
    extraFields.push({ label, value: val });
    if (extraFields.length >= 6) break;
  }

  return {
    nin,
    name: name || '—',
    dob,
    trackingId,
    reply,
    sentLabel: formatSentTimestamp(req.created_at),
    statusKey: st.key,
    statusLabel: st.label,
    statusClass: st.badgeClass,
    photoUrl,
    photoDownloadUrl,
    photoFilename,
    extraFields,
  };
}

export const NinValidationWorkspace: React.FC<NinValidationWorkspaceProps> = ({
  service,
  visibleCatalogServices,
  isDedicatedMode,
  serviceTitleOverride,
  onSelectService,
  walletBalance,
  requests,
  loadingHistory,
  pollingId,
  onPollRow,
  onRefreshHistory,
  onOpenDetail,
  onOpenHistoryTab,
  onBatchSubmitted,
  onUpsertRequest,
}) => {
  const { user, pinPolicy } = useAuth();
  const pinLength = pinPolicy?.pin_length || 4;
  const opsCtx = useAdminOpsWorkbench();
  const isAdminOps = Boolean(opsCtx?.active);
  const [selectedProviderId, setSelectedProviderId] = useState<string>(
    () => service.selected_provider_id || service.provider_id || ''
  );

  // Batch submission state
  const [batchInput, setBatchInput] = useState('');
  const [subType, setSubType] = useState('fast');
  const [consentChecked, setConsentChecked] = useState(false);
  const [nonRefundableAck, setNonRefundableAck] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinValue, setPinValue] = useState('');
  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const batchIdemp = useIdempotentOperation('VALB');

  // Manual check state
  const [manualNin, setManualNin] = useState('');
  const [checkingManual, setCheckingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [bulkExportRange, setBulkExportRange] = useState<'today' | '7d' | '30d' | 'all'>('today');
  const [manualLookup, setManualLookup] = useState<{
    found: boolean;
    message: string;
    request: AdditionalServiceRequest | null;
    lookup: {
      nin: string;
      status: string;
      sent_at?: string | null;
      name?: string | null;
      dob?: string | null;
      tracking_id?: string | null;
      reply?: string | null;
      has_photo?: boolean;
      photo?: string | null;
      result_photo_document?: AdditionalServiceRequest['result_photo_document'];
    };
  } | null>(null);

  // Sent Validations wide table controls
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_progress' | 'completed' | 'refunded' | 'failed'>('all');
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState<number>(1);
  const [autoCheckEnabled, setAutoCheckEnabled] = useState<boolean>(true);
  const [autoCheckingCycle, setAutoCheckingCycle] = useState<boolean>(false);
  const [lastAutoCheckedAt, setLastAutoCheckedAt] = useState<string | null>(null);

  const selectedProviderOption = useMemo(() => {
    if (!isAdminOps) return null;
    const opts = service.provider_options || [];
    if (opts.length === 0) return null;
    return (
      opts.find(o => o.provider_id === selectedProviderId) ||
      opts.find(o => o.provider_id === (service.selected_provider_id || service.provider_id)) ||
      opts.find(o => o.is_default) ||
      opts[0] ||
      null
    );
  }, [isAdminOps, service.provider_options, service.selected_provider_id, service.provider_id, selectedProviderId]);

  const effectiveProviderId = isAdminOps
    ? selectedProviderOption?.provider_id || service.selected_provider_id || service.provider_id || undefined
    : service.provider_id || undefined;

  const supportsSubtypes = useMemo(() => {
    if (isAdminOps && selectedProviderOption) {
      if (selectedProviderOption.supports_subtypes !== undefined) {
        return Boolean(selectedProviderOption.supports_subtypes);
      }
      if (Array.isArray(selectedProviderOption.subtypes)) {
        return selectedProviderOption.subtypes.length > 0;
      }
      return String(selectedProviderOption.provider_id || '').toLowerCase() === '2sureverify';
    }
    if (service.supports_subtypes !== undefined) {
      return Boolean(service.supports_subtypes);
    }
    if (service.provider_id) {
      return String(service.provider_id).toLowerCase() === '2sureverify';
    }
    return (service.form_schema || []).some(f => f.key === 'sub_type');
  }, [isAdminOps, selectedProviderOption, service.supports_subtypes, service.provider_id, service.form_schema]);

  const subTypeOptions = useMemo(() => {
    if (!supportsSubtypes) return [];
    const providerSubtypes = isAdminOps
      ? selectedProviderOption?.subtypes
      : service.subtype_options;
    if (providerSubtypes && providerSubtypes.length > 0) {
      return providerSubtypes.map(st => ({
        value: st.key,
        label: st.label || st.key,
        price: st.total_charge ?? st.price ?? st.provider_cost ?? null,
      }));
    }
    const schemaField = (service.form_schema || []).find(f => f.key === 'sub_type');
    if (schemaField?.options && schemaField.options.length > 0) {
      return schemaField.options.map(o => ({ value: o.value, label: o.label, price: null as number | null }));
    }
    return [
      { value: 'fast', label: 'Fast Validation Queue', price: null as number | null },
      { value: 'no_record', label: 'No Record Found', price: null as number | null },
      { value: 'sim', label: 'SIM Validation', price: null as number | null },
      { value: 'v.nin_validation', label: 'vNIN Validation', price: null as number | null },
      { value: 'update_records', label: 'Update Records', price: null as number | null },
      { value: 'bank_validation', label: 'Bank Validation', price: null as number | null },
      { value: 'modification', label: 'Modification Validation', price: null as number | null },
      { value: 'photo_error', label: 'Photo Error Validation', price: null as number | null },
    ];
  }, [supportsSubtypes, isAdminOps, selectedProviderOption, service.subtype_options, service.form_schema]);

  useEffect(() => {
    if (supportsSubtypes && subTypeOptions.length > 0 && !subTypeOptions.some(o => o.value === subType)) {
      setSubType(subTypeOptions[0].value);
    }
  }, [supportsSubtypes, subTypeOptions, subType]);

  const parsedBatch = useMemo(() => {
    const rawTokens = batchInput
      .split(/[\s,;]+/)
      .map(t => t.trim())
      .filter(Boolean);

    const seen = new Set<string>();
    const validNins: string[] = [];
    let duplicatesIgnored = 0;
    const invalidTokens: string[] = [];

    for (const tok of rawTokens) {
      const digits = tok.replace(/\D/g, '');
      if (digits.length === 11 && /^[0-9\-\s]+$/.test(tok)) {
        if (seen.has(digits)) {
          duplicatesIgnored++;
        } else {
          seen.add(digits);
          validNins.push(digits);
        }
      } else {
        invalidTokens.push(tok.slice(0, 24));
      }
    }

    return {
      validNins,
      duplicatesIgnored,
      invalidTokens,
      exceedsMax: validNins.length > 100,
    };
  }, [batchInput]);

  useEffect(() => {
    if (!isAdminOps) return;
    const opts = service.provider_options || [];
    if (opts.length === 0) return;
    if (!selectedProviderId || !opts.some(o => o.provider_id === selectedProviderId)) {
      const def =
        opts.find(o => o.provider_id === (service.selected_provider_id || service.provider_id)) ||
        opts.find(o => o.is_default) ||
        opts[0];
      if (def) setSelectedProviderId(def.provider_id);
    }
  }, [isAdminOps, service.provider_options, service.selected_provider_id, service.provider_id, selectedProviderId]);

  const unitPrice = useMemo(() => {
    if (supportsSubtypes) {
      const matchedSub = subTypeOptions.find(o => o.value === subType);
      if (matchedSub && matchedSub.price !== null && matchedSub.price !== undefined && Number(matchedSub.price) > 0) {
        return Number(matchedSub.price);
      }
    }
    if (isAdminOps && selectedProviderOption) {
      return Number(
        selectedProviderOption.price ??
          selectedProviderOption.total_charge ??
          selectedProviderOption.provider_cost ??
          0
      );
    }
    return Number(service.selling_price ?? service.price ?? 0);
  }, [supportsSubtypes, subTypeOptions, subType, isAdminOps, selectedProviderOption, service.selling_price, service.price]);

  const billableCount = parsedBatch.validNins.length;
  const totalDebit = Number((billableCount * unitPrice).toFixed(2));
  const isTgdDirectWallet = isAdminOps && String(effectiveProviderId || '').toLowerCase() === 'thegreendome';
  const tgdWallet = opsCtx?.theGreenDomeWallet;
  const tgdUnavailable = isTgdDirectWallet && (!tgdWallet || !tgdWallet.reachable || tgdWallet.balance === null);
  const activeWalletBalance = isTgdDirectWallet ? Number(tgdWallet?.balance ?? 0) : walletBalance;
  const insufficientBalance = isTgdDirectWallet
    ? (billableCount > 0 && (tgdUnavailable || activeWalletBalance < totalDebit))
    : (billableCount > 0 && walletBalance < totalDebit);

  const validationRows = useMemo(() => {
    return requests
      .filter(r => r.service_key === 'nin_validation' || r.service_key === 'validation')
      .map(req => ({
        req,
        parsed: extractValidationFields(req, isAdminOps),
      }));
  }, [requests, isAdminOps]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return validationRows.filter(({ req, parsed }) => {
      if (statusFilter !== 'all' && parsed.statusKey !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        parsed.nin.toLowerCase().includes(q) ||
        parsed.name.toLowerCase().includes(q) ||
        parsed.trackingId.toLowerCase().includes(q) ||
        parsed.reply.toLowerCase().includes(q) ||
        String(req.request_number || '').toLowerCase().includes(q)
      );
    });
  }, [validationRows, statusFilter, searchTerm]);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, statusFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  const pendingPollableRows = useMemo(() => {
    return validationRows
      .filter(({ req }) => {
        const st = String(req.status || '').toLowerCase();
        const isManual = req.fulfilment_mode === 'internal_manual' || req.provider_id === 'hambak_manual';
        return !isManual && ['pending', 'processing', 'under_review', 'assigned'].includes(st);
      })
      .map(item => item.req);
  }, [validationRows]);

  const pollBatchLockRef = useRef(false);
  const pendingRowsRef = useRef<AdditionalServiceRequest[]>([]);
  pendingRowsRef.current = pendingPollableRows;
  const onPollRowRef = useRef(onPollRow);
  onPollRowRef.current = onPollRow;

  const runPendingChecksNow = async () => {
    if (pollBatchLockRef.current) return;
    const targets = pendingRowsRef.current.slice(0, 8);
    if (targets.length === 0) {
      await onRefreshHistory();
      setLastAutoCheckedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      return;
    }
    pollBatchLockRef.current = true;
    setAutoCheckingCycle(true);
    try {
      for (const row of targets) {
        try {
          await onPollRowRef.current(row);
        } catch {
          // Continue polling remaining items cleanly
        }
      }
      setLastAutoCheckedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } finally {
      pollBatchLockRef.current = false;
      setAutoCheckingCycle(false);
    }
  };

  useEffect(() => {
    if (!autoCheckEnabled || pendingPollableRows.length === 0) return;
    const timer = window.setInterval(() => {
      void runPendingChecksNow();
    }, 120000);
    return () => window.clearInterval(timer);
  }, [autoCheckEnabled, pendingPollableRows.length]);

  const handleOpenBatchPinModal = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (parsedBatch.validNins.length === 0) {
      setError('Enter at least one valid 11-digit NIN separated by commas or newlines.');
      return;
    }
    if (parsedBatch.exceedsMax) {
      setError(`Maximum 100 unique NINs allowed per batch. You entered ${parsedBatch.validNins.length}.`);
      return;
    }
    if (isAdminOps && selectedProviderOption && !selectedProviderOption.executable) {
      setError(selectedProviderOption.unavailable_reason || 'Selected provider route is not configured for Admin Operations.');
      return;
    }
    if (unitPrice <= 0) {
      setError('NIN Validation pricing is not currently available. Please refresh or contact support.');
      return;
    }
    if (isTgdDirectWallet && billableCount > 0 && tgdUnavailable) {
      setError(
        `TheGreenDome live wallet balance is unavailable${tgdWallet?.error ? ` (${tgdWallet.error})` : ''}. Request blocked — your HAMBAK Operations Wallet will NOT be charged.`
      );
      return;
    }
    if (insufficientBalance) {
      setError(
        isTgdDirectWallet
          ? `Insufficient TheGreenDome account balance (₦${activeWalletBalance.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
            })} available). Required for ${billableCount} NIN(s): ₦${totalDebit.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
            })}. Please fund your TheGreenDome account directly. HAMBAK Operations Wallet will NOT be charged.`
          : `Insufficient wallet balance (₦${walletBalance.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
            })}). Required for ${billableCount} NIN(s): ₦${totalDebit.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
            })}.`
      );
      return;
    }
    if (!consentChecked) {
      setError('Please confirm customer authorization consent before submitting.');
      return;
    }
    if (!service.is_refundable && !nonRefundableAck) {
      setError('Please acknowledge the non-refundable policy before proceeding.');
      return;
    }

    setPinValue('');
    setPinModalOpen(true);
  };

  const handleConfirmBatchSubmit = async () => {
    const cleanPin = pinValue.replace(/\D/g, '');
    if (cleanPin.length !== pinLength) {
      setError(`Please enter your ${pinLength}-digit Transaction PIN.`);
      return;
    }
    if (!batchIdemp.tryEnterFlight()) return;
    setSubmittingBatch(true);
    setError(null);

    const opSig = buildOperationSignature([
      'submitBatchNinValidation',
      user?.id || '',
      supportsSubtypes ? subType : 'standard',
      effectiveProviderId || '',
      unitPrice,
      parsedBatch.validNins,
    ]);
    const idempotencyKey = batchIdemp.acquireKey(opSig, 'VALB');

    try {
      const res = await api.submitBatchNinValidation({
        nins_text: batchInput,
        nins: parsedBatch.validNins,
        ...(supportsSubtypes ? { sub_type: subType } : {}),
        ...(isAdminOps && effectiveProviderId ? { provider_id: effectiveProviderId } : {}),
        consent: true,
        pin: pinValue.trim(),
        idempotency_key: idempotencyKey,
      });

      batchIdemp.retireKey(opSig);
      setPinModalOpen(false);
      setPinValue('');

      if (res.accepted_count > 0) {
        setBatchInput('');
        setConsentChecked(false);
        setNonRefundableAck(false);
      }

      const summaryParts = [
        res.message || `Submitted ${res.accepted_count} of ${res.submitted_count} NIN validation(s).`,
      ];
      if (res.failed_refunded_count > 0) {
        summaryParts.push(
          `${res.failed_refunded_count} could not be accepted upstream and were automatically refunded (₦${Number(
            res.refunded_amount || 0
          ).toLocaleString('en-NG', { minimumFractionDigits: 2 })}).`
        );
      }
      setSuccessMsg(summaryParts.join(' '));
      if (isAdminOps) {
        if (isTgdDirectWallet) {
          void opsCtx?.refreshTheGreenDomeWallet?.();
        } else {
          const nextBal = (res as any).balance_after ?? (res as any).newBalance;
          opsCtx?.refreshOpsWallet(typeof nextBal === 'number' ? nextBal : undefined);
        }
      }
      await onBatchSubmitted();
    } catch (e: any) {
      setPinModalOpen(false);
      if (isUncertainNetworkOutcome(e)) {
        setError(
          e?.message ||
            'Connection timed out during batch submission. Your idempotency key was preserved so retrying will not double-charge.'
        );
      } else {
        if (isTerminalRejectionError(e)) {
          batchIdemp.retireKey(opSig);
        }
        setError(e?.message || 'Batch validation submission failed.');
      }
    } finally {
      batchIdemp.leaveFlight();
      setSubmittingBatch(false);
    }
  };

  const handleManualCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const digits = manualNin.replace(/\D/g, '');
    if (digits.length !== 11) {
      setManualError('Enter a valid 11-digit NIN to look up its validation result.');
      return;
    }

    setCheckingManual(true);
    try {
      const res = await api.manualCheckNinValidation(digits);
      setManualLookup({
        found: res.found,
        message: res.message,
        request: res.request,
        lookup: res.lookup,
      });
      if (res.request) {
        onUpsertRequest(res.request);
      }
    } catch (e: any) {
      setManualError(e?.message || 'Unable to check NIN validation result right now.');
    } finally {
      setCheckingManual(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Service Header + Callout */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                {serviceTitleOverride || service.name || 'NIN Validation'}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Validate up to 100 NINs at once, separated by commas or newlines. Track live status, Name, DOB, Tracking ID, and remarks below.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {onOpenHistoryTab && (
              <button
                type="button"
                onClick={onOpenHistoryTab}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition"
              >
                Full History
              </button>
            )}
          </div>
        </div>

        {/* Service Switcher when browsing Additional Services Hub */}
        {!isDedicatedMode && visibleCatalogServices.length > 1 && (
          <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Verified Clearance &amp; Additional Services ({visibleCatalogServices.length})
            </label>
            <div className="flex flex-wrap gap-2">
              {visibleCatalogServices.map(srv => {
                const active = srv.service_key === service.service_key;
                const srvPrice = Number(srv.selling_price ?? srv.price ?? 0);
                return (
                  <button
                    key={srv.service_key}
                    type="button"
                    onClick={() => onSelectService(srv.service_key)}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition flex items-center gap-2 ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                    }`}
                  >
                    <span>{srv.name}</span>
                    <span className="font-mono tabular-nums opacity-85">
                      ₦{srvPrice.toLocaleString('en-NG')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <ServiceSubmissionCallout
          title={isAdminOps ? 'Admin Operations Charge' : 'Service Charge'}
          description={`₦${unitPrice.toLocaleString('en-NG', {
            minimumFractionDigits: 2,
          })} per NIN (max 100 per batch). Each NIN must be exactly 11 digits.`}
          exampleLabel="Example"
          exampleText="12345678901, 98765432109"
          footnote={
            !service.is_refundable
              ? 'Important: Once accepted into NIMC processing, validation requests are strictly non-refundable.'
              : 'If a request cannot be submitted, the affected amount is automatically refunded to your wallet per NIN.'
          }
        />

        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1 leading-relaxed">{error}</div>
          </div>
        )}

        {successMsg && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1 leading-relaxed">{successMsg}</div>
          </div>
        )}
      </div>

      {/* Top 2-Column Workspace: Left = Submit Batch Validation, Right = Manual Check */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Submit Batch Validation */}
        <form
          onSubmit={handleOpenBatchPinModal}
          className="lg:col-span-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Submit Batch Validation
                </h3>
              </div>
              <span className="text-xs font-mono tabular-nums font-semibold text-slate-600 dark:text-slate-300">
                ₦{unitPrice.toLocaleString('en-NG')} / NIN
              </span>
            </div>

            {isAdminOps && (service.provider_options?.length ?? 0) > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="batch-ops-provider-select"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    API Provider
                  </label>
                  <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    ₦{unitPrice.toLocaleString('en-NG', { minimumFractionDigits: 2 })} / NIN
                  </span>
                </div>
                <select
                  id="batch-ops-provider-select"
                  value={effectiveProviderId || ''}
                  onChange={e => {
                    setSelectedProviderId(e.target.value);
                    setError(null);
                  }}
                  className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  {(service.provider_options || []).map(opt => {
                    const unavailable = opt.selectable === false || opt.executable === false;
                    const priceVal = opt.price ?? opt.total_charge ?? opt.provider_cost;
                    const priceLabel =
                      opt.supported !== false && priceVal !== null && priceVal !== undefined
                        ? ` — ₦${Number(priceVal).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`
                        : '';
                    return (
                      <option key={opt.provider_id} value={opt.provider_id} disabled={unavailable}>
                        {opt.provider_name}{priceLabel}
                        {unavailable ? ` — ${opt.reason_tag || opt.unavailable_reason || 'Unavailable'}` : ''}
                      </option>
                    );
                  })}
                </select>
                {selectedProviderOption && (selectedProviderOption.selectable === false || selectedProviderOption.executable === false) && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {selectedProviderOption.reason_detail || selectedProviderOption.unavailable_reason || 'Provider API route is unavailable.'}
                  </p>
                )}
              </div>
            )}

            {/* Issue / Processing Queue Type (2SureVerify only; omitted for TheGreenDome { nin } endpoint) */}
            {supportsSubtypes ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="batch-sub-type"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Validation Issue Type
                </label>
                <select
                  id="batch-sub-type"
                  value={subType}
                  onChange={e => setSubType(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  {subTypeOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                      {opt.price !== null && opt.price !== undefined && Number(opt.price) > 0
                        ? ` (₦${Number(opt.price).toLocaleString('en-NG')})`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 px-3.5 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                Standard NIMC NIN Validation (direct NIN submission without subtype selection).
              </div>
            )}

            {/* Multi-NIN Textarea */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="batch-nin-textarea"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  NIN Numbers
                </label>
                <span
                  className={`text-xs font-mono tabular-nums font-semibold ${
                    parsedBatch.exceedsMax
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {parsedBatch.validNins.length} / 100
                </span>
              </div>
              <textarea
                id="batch-nin-textarea"
                rows={5}
                value={batchInput}
                onChange={e => {
                  setBatchInput(e.target.value);
                  setError(null);
                }}
                placeholder={'12345678901, 98765432109\nor paste a list line by line'}
                className="w-full px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {/* Live Batch Parser & Wallet Debit Summary */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
                  <span>
                    Valid NINs:{' '}
                    <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {billableCount}
                    </strong>
                  </span>
                  {parsedBatch.duplicatesIgnored > 0 && (
                    <>
                      <span aria-hidden="true">&middot;</span>
                      <span className="text-amber-700 dark:text-amber-300 tabular-nums">
                        {parsedBatch.duplicatesIgnored} duplicate removed
                      </span>
                    </>
                  )}
                  {parsedBatch.invalidTokens.length > 0 && (
                    <>
                      <span aria-hidden="true">&middot;</span>
                      <span className="text-rose-600 dark:text-rose-400 tabular-nums">
                        {parsedBatch.invalidTokens.length} invalid ignored
                      </span>
                    </>
                  )}
                </div>
                <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                  Total: ₦{totalDebit.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                </div>
              </div>

              {parsedBatch.invalidTokens.length > 0 && (
                <div className="px-3.5 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                  Invalid entries (ignored until corrected to 11 digits):{' '}
                  <span className="font-mono">
                    {parsedBatch.invalidTokens.slice(0, 6).join(', ')}
                    {parsedBatch.invalidTokens.length > 6
                      ? ` (+${parsedBatch.invalidTokens.length - 6} more)`
                      : ''}
                  </span>
                </div>
              )}

              <div className={`px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 ${isTgdDirectWallet ? 'bg-teal-50/70 dark:bg-teal-950/30' : ''}`}>
                <span className="text-slate-500 dark:text-slate-400">
                  {isTgdDirectWallet ? 'TheGreenDome Live Balance: ' : 'Wallet Balance: '}
                  <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                    {isTgdDirectWallet && tgdUnavailable
                      ? tgdWallet?.loading
                        ? 'Checking…'
                        : 'Unavailable'
                      : `₦${activeWalletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
                  </span>
                  {isTgdDirectWallet && (
                    <span className="ml-2 rounded bg-teal-100 dark:bg-teal-900/60 px-1.5 py-0.5 text-[10px] font-bold uppercase text-teal-800 dark:text-teal-200">
                      Direct Debit • Ops Wallet Not Charged
                    </span>
                  )}
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    insufficientBalance
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {isTgdDirectWallet && tgdUnavailable
                    ? 'Wallet Unavailable'
                    : insufficientBalance
                      ? isTgdDirectWallet
                        ? 'Insufficient TheGreenDome Funds'
                        : 'Insufficient Balance'
                      : `After Debit: ₦${Math.max(0, activeWalletBalance - totalDebit).toLocaleString('en-NG', {
                          minimumFractionDigits: 2,
                        })}`}
                </span>
              </div>
            </div>

            {/* Consent Checkboxes */}
            <div className="space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={e => setConsentChecked(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="leading-relaxed">
                  I confirm authorization from each identity holder and verify that the submitted 11-digit NINs are accurate.
                </span>
              </label>

              {!service.is_refundable && (
                <label className="flex items-start gap-2.5 cursor-pointer text-xs text-amber-800 dark:text-amber-300">
                  <input
                    type="checkbox"
                    checked={nonRefundableAck}
                    onChange={e => setNonRefundableAck(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                  />
                  <span className="leading-relaxed">
                    I acknowledge that accepted validation jobs are non-refundable once dispatched upstream.
                  </span>
                </label>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={
              submittingBatch ||
              billableCount === 0 ||
              parsedBatch.exceedsMax ||
              insufficientBalance
            }
            className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-55 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition"
          >
            {submittingBatch ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>
              {billableCount > 0
                ? `Submit Validation · ${billableCount} NIN${billableCount > 1 ? 's' : ''} (₦${totalDebit.toLocaleString(
                    'en-NG'
                  )})`
                : 'Submit Validation'}
            </span>
          </button>
        </form>

        {/* Right: Manual Check */}
        <div className="lg:col-span-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Search className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Manual Check
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter a single 11-digit NIN to look up its live validation result.
              </p>
            </div>

            <form onSubmit={handleManualCheck} className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="manual-check-nin"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  11-digit NIN
                </label>
                <input
                  id="manual-check-nin"
                  type="text"
                  inputMode="numeric"
                  maxLength={11}
                  value={manualNin}
                  onChange={e => {
                    setManualNin(e.target.value.replace(/\D/g, '').slice(0, 11));
                    setManualError(null);
                  }}
                  placeholder="11-digit NIN"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm tracking-wider text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <button
                type="submit"
                disabled={checkingManual || manualNin.length !== 11}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 dark:hover:bg-emerald-600 disabled:opacity-55 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap transition"
              >
                {checkingManual ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Search className="w-4 h-4 shrink-0" />
                )}
                <span>{checkingManual ? 'Checking Result...' : 'Check Result'}</span>
              </button>
            </form>

            {manualError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{manualError}</span>
              </div>
            )}

            {manualLookup ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-3 text-xs shadow-xs">
                <div className="flex items-center justify-between gap-2.5 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-3 min-w-0">
                    <ProtectedResultPhoto
                      url={
                        manualLookup.lookup.result_photo_document?.preview_url ||
                        manualLookup.request?.result_photo_document?.preview_url ||
                        null
                      }
                      downloadUrl={
                        manualLookup.lookup.result_photo_document?.download_url ||
                        manualLookup.request?.result_photo_document?.download_url ||
                        null
                      }
                      downloadFilename={
                        manualLookup.lookup.result_photo_document?.original_name ||
                        manualLookup.request?.result_photo_document?.original_name ||
                        `nin_photo_${manualLookup.lookup.nin}.jpg`
                      }
                      directDataUri={manualLookup.lookup.photo || null}
                      alt={`${manualLookup.lookup.name || manualLookup.lookup.nin} photograph`}
                      meta={{
                        identifier: manualLookup.lookup.nin,
                        name: manualLookup.lookup.name || undefined,
                        trackingId: manualLookup.lookup.tracking_id || undefined,
                      }}
                    />
                    <span className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400 tabular-nums truncate">
                      {manualLookup.lookup.nin}
                    </span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap shrink-0 ${
                      getValidationStatusMeta(manualLookup.lookup.status).badgeClass
                    }`}
                  >
                    {getValidationStatusMeta(manualLookup.lookup.status).label}
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">Sent</span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 text-right">
                      {formatSentTimestamp(manualLookup.lookup.sent_at)}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">Name</span>
                    <span className="font-semibold text-slate-900 dark:text-white text-right">
                      {manualLookup.lookup.name || '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">DOB</span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 text-right">
                      {manualLookup.lookup.dob || '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">Tracking ID</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200 text-right break-all">
                      {manualLookup.lookup.tracking_id || '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-3 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                    <span className="text-slate-500 dark:text-slate-400 shrink-0">Reply</span>
                    <span className="text-slate-700 dark:text-slate-300 text-right leading-relaxed">
                      {sanitizeCustomerReply(manualLookup.lookup.reply || manualLookup.message || '')}
                    </span>
                  </div>
                </div>

                {manualLookup.request && (
                  <button
                    type="button"
                    onClick={() => onOpenDetail(manualLookup.request!)}
                    className="w-full py-2 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Open Full Order Details</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Look up any submitted 11-digit NIN to retrieve the latest status, citizen name, DOB, NIMC Tracking ID, and provider reply.
              </div>
            )}
          </div>

          {/* Bulk Jobs Excel Export Card (matching TheGreenDome Console layout) */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Bulk jobs</h4>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Export your validation results as an Excel-compatible spreadsheet.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
              <label
                htmlFor="bulk-export-range"
                className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
              >
                Excel of bulk jobs
              </label>
              <select
                id="bulk-export-range"
                value={bulkExportRange}
                onChange={e => setBulkExportRange(e.target.value as 'today' | '7d' | '30d' | 'all')}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="today">Today</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="all">All Records</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const now = Date.now();
                  const filtered = validationRows.filter(({ req }) => {
                    if (bulkExportRange === 'all') return true;
                    const ts = new Date(req.created_at || '').getTime();
                    if (Number.isNaN(ts)) return false;
                    if (bulkExportRange === 'today') {
                      const d = new Date(ts);
                      const t = new Date();
                      return d.toDateString() === t.toDateString();
                    }
                    const days = bulkExportRange === '7d' ? 7 : 30;
                    return now - ts <= days * 86400000;
                  });
                  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
                  const header = ['Request No', 'NIN', 'Name', 'DOB', 'Tracking ID', 'Status', 'Reply', 'Date'].join(',');
                  const lines = filtered.map(({ req, parsed }) => {
                    return [
                      req.request_number,
                      parsed.nin || req.masked_identifier || '',
                      parsed.name || '',
                      parsed.dob || '',
                      parsed.trackingId || '',
                      req.status,
                      parsed.reply || '',
                      req.created_at || '',
                    ]
                      .map(esc)
                      .join(',');
                  });
                  const csv = '\uFEFF' + [header, ...lines].join('\r\n');
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `nin_validation_jobs_${bulkExportRange}.csv`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-950 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Excel</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Full-Width Wide Table: Sent Validations (100+ rows capacity) */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        {/* Toolbar Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Sent Validations
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {validationRows.length} total &middot; {pendingPollableRows.length} active
              {lastAutoCheckedAt ? ` · Checked ${lastAutoCheckedAt}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              aria-pressed={autoCheckEnabled}
              onClick={() => setAutoCheckEnabled(prev => !prev)}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition ${
                autoCheckEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${autoCheckingCycle ? 'animate-spin' : ''}`} />
              <span>
                {autoCheckEnabled ? 'Auto-check every 2 min: On' : 'Auto-check every 2 min: Off'}
              </span>
            </button>

            {pendingPollableRows.length > 0 && (
              <button
                type="button"
                disabled={autoCheckingCycle}
                onClick={() => void runPendingChecksNow()}
                className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition"
              >
                {autoCheckingCycle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Check Pending</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void onRefreshHistory()}
              disabled={loadingHistory}
              aria-label="Reload validation history"
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Search, Status Filter & Page Size Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search NIN, Name, Tracking ID, Reply, or Ref..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'in_progress', label: 'In Progress' },
                  { key: 'completed', label: 'Completed' },
                  { key: 'refunded', label: 'Refunded' },
                  { key: 'failed', label: 'Failed' },
                ] as const
              ).map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition ${
                    statusFilter === tab.key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={e => setPageSize(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-200"
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value={200}>200 / page</option>
            </select>
          </div>
        </div>

        {/* Table Content */}
        {loadingHistory ? (
          <div className="py-14 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading sent validations...</span>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-12 px-4 text-center rounded-2xl bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
            <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              No sent NIN validations match this view
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              Submit up to 100 11-digit NINs using the batch form above to track live processing status and recovered NIMC fields here.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Wide Table */}
            <div className="hidden md:block overflow-auto max-h-[700px] border border-slate-200 dark:border-slate-800 rounded-2xl">
              <table className="w-full min-w-[980px] text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shadow-xs">
                  <tr>
                    <th className="py-3 px-3.5 w-12 font-mono">#</th>
                    <th className="py-3 px-3 w-14 whitespace-nowrap">Photo</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">NIN</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">Status</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">Sent</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">Name</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">DOB</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">Tracking ID</th>
                    <th className="py-3 px-3.5 min-w-[220px]">Reply</th>
                    <th className="py-3 px-3.5 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {paginatedRows.map(({ req, parsed }, idx) => {
                    const rowNumber = (safePage - 1) * pageSize + idx + 1;
                    const isManualDesk =
                      req.fulfilment_mode === 'internal_manual' ||
                      req.provider_id === 'hambak_manual';
                    const isPolling = pollingId === req.id;

                    return (
                      <tr
                        key={req.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-3.5 font-mono tabular-nums text-slate-400">
                          {rowNumber}
                        </td>
                        <td className="py-2.5 px-3">
                          {parsed.photoUrl ? (
                            <ProtectedResultPhoto
                              url={parsed.photoUrl}
                              downloadUrl={parsed.photoDownloadUrl}
                              downloadFilename={parsed.photoFilename}
                              alt={`${parsed.name !== '—' ? parsed.name : parsed.nin} photograph`}
                              className="w-10 h-10 rounded-lg object-cover object-top border border-slate-200 dark:border-slate-700 shrink-0"
                              meta={{
                                identifier: parsed.nin,
                                name: parsed.name,
                                trackingId: parsed.trackingId,
                              }}
                            />
                          ) : (
                            <span className="text-slate-400 font-mono text-[11px]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3.5 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {parsed.nin}
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${parsed.statusClass}`}
                          >
                            {parsed.statusLabel}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {parsed.sentLabel}
                        </td>
                        <td className="py-3 px-3.5 font-medium text-slate-900 dark:text-slate-100 max-w-[180px] truncate">
                          {parsed.name}
                        </td>
                        <td className="py-3 px-3.5 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {parsed.dob}
                        </td>
                        <td className="py-3 px-3.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {parsed.trackingId}
                        </td>
                        <td className="py-3 px-3.5 text-slate-600 dark:text-slate-300 max-w-[280px]">
                          <div className="line-clamp-2 leading-relaxed" title={parsed.reply}>
                            {parsed.reply}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!isManualDesk && (
                              <button
                                type="button"
                                onClick={() => void onPollRow(req)}
                                disabled={isPolling}
                                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
                              >
                                {isPolling ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3 h-3" />
                                )}
                                <span>CHECK</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenDetail(req)}
                              aria-label={`View details for ${parsed.nin}`}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List (TheGreenDome layout with original provider photograph) */}
            <div className="md:hidden space-y-3">
              {paginatedRows.map(({ req, parsed }) => {
                const isManualDesk =
                  req.fulfilment_mode === 'internal_manual' ||
                  req.provider_id === 'hambak_manual';
                const isPolling = pollingId === req.id;

                return (
                  <div
                    key={req.id}
                    className="p-4 rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        {parsed.photoUrl && (
                          <ProtectedResultPhoto
                            url={parsed.photoUrl}
                            downloadUrl={parsed.photoDownloadUrl}
                            downloadFilename={parsed.photoFilename}
                            alt={`${parsed.name !== '—' ? parsed.name : parsed.nin} photograph`}
                            className="w-12 h-12 rounded-xl object-cover object-top border border-slate-200 dark:border-slate-700 shrink-0"
                            meta={{
                              identifier: parsed.nin,
                              name: parsed.name,
                              trackingId: parsed.trackingId,
                            }}
                          />
                        )}
                        <span className="font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400 truncate">
                          {parsed.nin}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap ${parsed.statusClass}`}
                        >
                          {parsed.statusLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenDetail(req)}
                          aria-label={`Details for ${parsed.nin}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">Sent</span>
                        <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 text-right">
                          {parsed.sentLabel}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">Name</span>
                        <span className="font-semibold text-slate-900 dark:text-white text-right">
                          {parsed.name}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">DOB</span>
                        <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 text-right">
                          {parsed.dob}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">Tracking ID</span>
                        <span className="font-mono text-slate-800 dark:text-slate-200 text-right break-all">
                          {parsed.trackingId}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">Reply</span>
                        <span className="text-slate-700 dark:text-slate-300 text-right leading-relaxed">
                          {parsed.reply}
                        </span>
                      </div>
                      {parsed.extraFields.map(field => (
                        <div key={field.label} className="flex items-start justify-between gap-3">
                          <span className="text-slate-500 dark:text-slate-400 shrink-0">
                            {field.label}
                          </span>
                          <span className="text-slate-800 dark:text-slate-200 text-right break-words">
                            {field.value}
                          </span>
                        </div>
                      ))}
                    </div>

                    {!isManualDesk && (
                      <button
                        type="button"
                        onClick={() => void onPollRow(req)}
                        disabled={isPolling}
                        className="w-full min-h-[42px] py-2.5 px-4 rounded-xl bg-emerald-800 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap transition"
                      >
                        {isPolling ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-4 h-4" />
                        )}
                        <span>CHECK</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Pagination Footer */}
            {filteredRows.length > pageSize && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-mono tabular-nums">
                  Showing {(safePage - 1) * pageSize + 1}–
                  {Math.min(safePage * pageSize, filteredRows.length)} of {filteredRows.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-50 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Previous</span>
                  </button>
                  <span className="font-mono tabular-nums px-2">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-50 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Transaction PIN Modal for Batch Validation */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-emerald-600/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Authorize Batch Validation
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {billableCount} unique 11-digit NIN{billableCount > 1 ? 's' : ''} &middot;{' '}
                    {subTypeOptions.find(o => o.value === subType)?.label || subType}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span>Calculation</span>
                <span className="font-mono tabular-nums">
                  {billableCount} &times; ₦{unitPrice.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-200 dark:border-slate-800">
                <span className="text-slate-700 dark:text-slate-300 font-semibold">
                  Wallet Debit Amount
                </span>
                <span className="font-mono tabular-nums font-extrabold text-slate-900 dark:text-white">
                  ₦{totalDebit.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {!service.is_refundable && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Accepted upstream validations are non-refundable.</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="batch-tx-pin"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {pinLength}-Digit Transaction PIN
              </label>
              <input
                id="batch-tx-pin"
                name="hambak_batch_tx_pin"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
                maxLength={pinLength}
                autoFocus
                value={pinValue}
                onChange={e => setPinValue(e.target.value.replace(/\D/g, '').slice(0, pinLength))}
                placeholder={'•'.repeat(pinLength)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono text-center tracking-widest text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmBatchSubmit()}
                disabled={submittingBatch || pinValue.replace(/\D/g, '').length !== pinLength}
                className="flex-1 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {submittingBatch ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>{submittingBatch ? 'Submitting Batch...' : 'Confirm & Pay'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
