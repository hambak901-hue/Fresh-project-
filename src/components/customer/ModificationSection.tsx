/**
 * @file ModificationSection.tsx
 * Stage 3 Customer Workspace for Manual NIN Modification and Manual BVN Modification.
 * Strictly isolates NIN Modification and BVN Modification workflows, dynamic schemas,
 * supporting document uploads, wallet balance & dynamic charge validation,
 * pending manual confirmation, live status polling, and admin query responses.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import {
  fallbackResultFilename,
  getResultTypeLabel,
  isPdfDocument,
} from '../../lib/resultFormat';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../lib/idempotency';
import { useAuth } from '../../context/AuthContext';
import { useAdminOpsWorkbench } from '../../context/AdminOpsWorkbenchContext';
import {
  ModificationBvnTypeItem,
  ModificationDocumentAttachment,
  ModificationFormField,
  ModificationProcessingTier,
  ModificationRequestItem,
  ModificationServiceItem,
} from '../../types';
import { TransactionPinModal } from './TransactionPinModal';
import { ResultAvailabilityBadge } from '../common/ResultAvailabilityBadge';
import { getChecklistStatusBadge } from './AdditionalServicesSection';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Info,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';

interface ModificationSectionProps {
  mode: 'NIN' | 'BVN';
  services: ModificationServiceItem[];
  loadingServices?: boolean;
  initialServiceKey?: string | null;
  onOpenHistoryTab?: () => void;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getModificationStatusStyle(status: string): {
  label: string;
  classes: string;
} {
  const s = String(status || 'pending').toLowerCase();
  if (s === 'completed') {
    return {
      label: 'Completed',
      classes: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25',
    };
  }
  if (s === 'processing') {
    return {
      label: 'Processing',
      classes: 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25',
    };
  }
  if (s === 'under_review') {
    return {
      label: 'Under Review',
      classes: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    };
  }
  if (s === 'assigned') {
    return {
      label: 'Assigned to Staff',
      classes: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
    };
  }
  if (s === 'query_required') {
    return {
      label: 'Action / Info Required',
      classes: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
    };
  }
  if (s === 'refunded') {
    return {
      label: 'Refunded to Wallet',
      classes: 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/25',
    };
  }
  if (s === 'failed' || s === 'rejected') {
    return {
      label: s === 'rejected' ? 'Rejected' : 'Failed',
      classes: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/25',
    };
  }
  return {
    label: 'Pending Manual Processing',
    classes: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  };
}

function isFieldVisible(field: ModificationFormField, values: Record<string, string>): boolean {
  if (!field.conditional_on || !field.conditional_on.field || !Array.isArray(field.conditional_on.values)) {
    return true;
  }
  const current = String(values[field.conditional_on.field] ?? '').trim();
  return field.conditional_on.values.includes(current);
}

export const ModificationSection: React.FC<ModificationSectionProps> = ({
  mode,
  services,
  loadingServices = false,
  initialServiceKey = null,
  onOpenHistoryTab,
}) => {
  const { user, refreshUser, updateBalance, openPinSetupModal } = useAuth();
  const opsCtx = useAdminOpsWorkbench();
  const isAdminOps = Boolean(opsCtx?.active);
  const [selectedProviderByService, setSelectedProviderByService] = useState<Record<string, string>>({});

  // Strictly scope services to active identity domain (NIN or BVN only)
  const domainServices = useMemo(() => {
    const targetCat = mode === 'BVN' ? 'bvn_modification' : 'nin_modification';
    return (services || []).filter(
      s =>
        s.enabled !== false &&
        s.is_active !== false &&
        (s.identity_type === mode || s.category === targetCat)
    );
  }, [services, mode]);

  const [selectedServiceKey, setSelectedServiceKey] = useState<string>('');
  const [selectedTierKey, setSelectedTierKey] = useState<string>('');
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [docErrors, setDocErrors] = useState<Record<string, string>>({});
  const [passwordVisible, setPasswordVisible] = useState<boolean>(false);
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, ModificationDocumentAttachment>>({});
  const [localDocPreviewUrls, setLocalDocPreviewUrls] = useState<Record<string, string>>({});
  const [uploadingDocKey, setUploadingDocKey] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState<boolean>(false);

  // BVN Modification enrollment types
  const [bvnTypes, setBvnTypes] = useState<ModificationBvnTypeItem[]>([]);
  const [loadingBvnTypes, setLoadingBvnTypes] = useState<boolean>(false);
  const [bvnTypesNote, setBvnTypesNote] = useState<string | null>(null);

  // Submission & Confirmation state
  const [submitting, setSubmitting] = useState<boolean>(false);
  const serviceSeqRef = useRef<number>(0);
  const modIdemp = useIdempotentOperation('MOD');
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitSuccessMsg, setSubmitSuccessMsg] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<ModificationRequestItem | null>(null);

  // Domain-scoped request history & tracker
  const [requests, setRequests] = useState<ModificationRequestItem[]>([]);
  const [loadingRequests, setLoadingRequests] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [pollingId, setPollingId] = useState<string | null>(null);

  // Query response inline state
  const [queryTargetId, setQueryTargetId] = useState<string | null>(null);
  const [queryNote, setQueryNote] = useState<string>('');
  const [queryDocs, setQueryDocs] = useState<Record<string, ModificationDocumentAttachment>>({});
  const [uploadingQueryDoc, setUploadingQueryDoc] = useState<boolean>(false);
  const [submittingQuery, setSubmittingQuery] = useState<boolean>(false);

  // Protected Document Preview Modal
  const [previewDoc, setPreviewDoc] = useState<{
    name: string;
    mimeType?: string;
    blobUrl: string;
    isTemporaryObjectUrl?: boolean;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  // Reset form completely when mode switches (ensures zero NIN/BVN field leakage)
  useEffect(() => {
    serviceSeqRef.current += 1;
    Object.values(localDocPreviewUrls).forEach(u => {
      try {
        URL.revokeObjectURL(u);
      } catch {
      }
    });
    setFormValues({});
    setFieldErrors({});
    setDocErrors({});
    setUploadedDocs({});
    setLocalDocPreviewUrls({});
    setUploadingDocKey(null);
    setConsentChecked(false);
    setFormError(null);
    setSubmitSuccessMsg(null);
    setSubmittedRequest(null);
    setPasswordVisible(false);
    setQueryTargetId(null);
    setSelectedTierKey('');
    modIdemp.retireKey();
    if (mode === 'BVN' && domainServices.length > 0) {
      setSelectedServiceKey(domainServices[0].key || domainServices[0].service_key);
    } else if (initialServiceKey && domainServices.some(s => (s.key || s.service_key) === initialServiceKey)) {
      setSelectedServiceKey(initialServiceKey);
    } else {
      setSelectedServiceKey('');
    }
  }, [mode]);

  useEffect(() => {
    if (!initialServiceKey || domainServices.length === 0) return;
    if (domainServices.some(s => (s.key || s.service_key) === initialServiceKey)) {
      setSelectedServiceKey(initialServiceKey);
    }
  }, [initialServiceKey, domainServices]);

  // Ensure selected service stays valid in current domain without auto-selecting a NIN card before user chooses
  useEffect(() => {
    if (domainServices.length === 0) return;
    const valid = domainServices.some(s => (s.key || s.service_key) === selectedServiceKey);
    if (mode === 'NIN') {
      if (selectedServiceKey && !valid) {
        setSelectedServiceKey('');
      }
      return;
    }
    if (!selectedServiceKey || !valid) {
      setSelectedServiceKey(domainServices[0].key || domainServices[0].service_key);
    }
  }, [domainServices, selectedServiceKey, mode]);

  // Fetch BVN Enrollment Types strictly in BVN mode
  useEffect(() => {
    if (mode === 'BVN') {
      loadBvnTypes(false);
    }
  }, [mode]);

  useEffect(() => {
    loadRequests();
  }, [mode, statusFilter]);

  const loadBvnTypes = async (refresh = false) => {
    try {
      setLoadingBvnTypes(true);
      const res = await api.getModificationBvnTypes(refresh);
      if (res?.success) {
        const list = (res.bvn_types || []).filter(t => t.is_active !== false);
        setBvnTypes(list);
        setBvnTypesNote(res.sync_note || null);
        if (list.length > 0 && !formValues.enrollment_type) {
          setFormValues(prev => ({
            ...prev,
            enrollment_type: prev.enrollment_type || list[0].enrollment_type,
          }));
        }
      }
    } catch (err: any) {
      setBvnTypesNote(err?.message || 'Unable to load enrollment types right now.');
    } finally {
      setLoadingBvnTypes(false);
    }
  };

  const loadRequests = async () => {
    try {
      setLoadingRequests(true);
      const res = await api.getModificationHistory({
        identity_type: mode,
        status: statusFilter,
        limit: 30,
      });
      if (res?.success) {
        setRequests(res.requests || []);
      }
    } catch {
      setRequests([]);
    } finally {
      setLoadingRequests(false);
    }
  };

  const selectedService = useMemo(() => {
    if (domainServices.length === 0) return null;
    if (mode === 'NIN') {
      if (!selectedServiceKey) return null;
      return domainServices.find(s => (s.key || s.service_key) === selectedServiceKey) || null;
    }
    return (
      domainServices.find(s => (s.key || s.service_key) === selectedServiceKey) ||
      domainServices[0] ||
      null
    );
  }, [domainServices, selectedServiceKey, mode]);

  const activeBvnTypes = useMemo(() => {
    return bvnTypes.filter(t => t.is_active !== false);
  }, [bvnTypes]);

  const selectedBvnType = useMemo(() => {
    if (mode !== 'BVN') return null;
    const chosen = formValues.enrollment_type;
    if (chosen) {
      return activeBvnTypes.find(t => t.enrollment_type === chosen) || null;
    }
    return activeBvnTypes[0] || null;
  }, [mode, formValues.enrollment_type, activeBvnTypes]);

  const availableTiers = useMemo<ModificationProcessingTier[]>(() => {
    const tiers = selectedService?.processing_tiers || [];
    return tiers.length > 1 ? tiers : [];
  }, [selectedService]);

  const selectedTier = useMemo<ModificationProcessingTier | null>(() => {
    if (availableTiers.length === 0) return null;
    if (selectedTierKey) {
      const matched = availableTiers.find(t => t.tier_key === selectedTierKey);
      if (matched) return matched;
    }
    return availableTiers.find(t => t.is_default) || availableTiers[0] || null;
  }, [availableTiers, selectedTierKey]);

  const activeTurnaroundText = useMemo(() => {
    if (selectedTier) {
      return selectedTier.turnaround_label;
    }
    return selectedService?.estimated_turnaround || '3 – 10 Business Days';
  }, [selectedTier, selectedService]);

  const getModProviderOption = (srv: ModificationServiceItem | null | undefined) => {
    if (!isAdminOps || !srv) return null;
    const opts = srv.provider_options || [];
    if (opts.length === 0) return null;
    const key = srv.key || srv.service_key;
    const chosenId = selectedProviderByService[key] || srv.selected_provider_id || srv.provider_id;
    return opts.find(o => o.provider_id === chosenId) || opts.find(o => o.is_default) || opts[0] || null;
  };

  const selectedProviderOption = useMemo(
    () => getModProviderOption(selectedService),
    [isAdminOps, selectedService, selectedProviderByService]
  );

  const selectedProviderId = isAdminOps
    ? selectedProviderOption?.provider_id ||
      selectedService?.selected_provider_id ||
      selectedService?.provider_id ||
      undefined
    : undefined;

  const finalCharge = useMemo(() => {
    if (!selectedService) return 0;
    if (isAdminOps) {
      if (mode === 'BVN') {
        if (selectedProviderId === 'hambak_manual' && selectedProviderOption) {
          return Number(
            selectedProviderOption.price ??
              selectedProviderOption.total_charge ??
              selectedProviderOption.provider_cost ??
              0
          );
        }
        if (selectedBvnType) {
          return Number(selectedBvnType.selling_price ?? selectedBvnType.price ?? 0);
        }
      }
      if (availableTiers.length > 1 && selectedTier) {
        return Number(selectedTier.selling_price ?? selectedTier.price ?? 0);
      }
      if (selectedProviderOption) {
        return Number(
          selectedProviderOption.price ??
            selectedProviderOption.total_charge ??
            selectedProviderOption.provider_cost ??
            0
        );
      }
      return Number(selectedService.selling_price ?? selectedService.price ?? 0);
    }
    if (mode === 'BVN' && selectedBvnType && Number(selectedBvnType.selling_price) > 0) {
      return Number(selectedBvnType.selling_price);
    }
    if (selectedTier && Number(selectedTier.selling_price) > 0) {
      return Number(selectedTier.selling_price);
    }
    return Number(selectedService.selling_price ?? selectedService.price ?? 0);
  }, [
    selectedService,
    isAdminOps,
    mode,
    selectedBvnType,
    selectedTier,
    availableTiers.length,
    selectedProviderId,
    selectedProviderOption,
  ]);

  const walletBalance = isAdminOps ? Number(opsCtx?.opsBalance ?? 0) : Number(user?.wallet_balance ?? 0);
  const insufficientBalance = walletBalance < finalCharge;

  const syncWalletBalance = (nextBal?: number | null) => {
    if (typeof nextBal === 'number' && Number.isFinite(nextBal)) {
      if (isAdminOps) opsCtx?.refreshOpsWallet(nextBal);
      else updateBalance(nextBal);
    } else if (isAdminOps) {
      opsCtx?.refreshOpsWallet();
    }
  };

  const refreshActiveWallet = () => {
    if (isAdminOps) {
      opsCtx?.refreshOpsWallet();
      return Promise.resolve();
    }
    return refreshUser();
  };

  const visibleSchemaFields = useMemo(() => {
    if (!selectedService) return [];
    return (selectedService.form_schema || []).filter(f => isFieldVisible(f, formValues));
  }, [selectedService, formValues]);

  const checklistProgress = useMemo(() => {
    const reqFields = visibleSchemaFields.filter(f => f.required);
    const filledReqFields = reqFields.filter(f => String(formValues[f.key] ?? '').trim() !== '').length;
    const reqDocs = (selectedService?.required_documents || []).filter(d => d.required);
    const uploadedReqDocs = reqDocs.filter(d => Boolean(uploadedDocs[d.key])).length;
    return {
      totalReqFields: reqFields.length,
      filledReqFields,
      totalReqDocs: reqDocs.length,
      uploadedReqDocs,
    };
  }, [visibleSchemaFields, formValues, selectedService, uploadedDocs]);

  const handleSelectService = (srv: ModificationServiceItem | null) => {
    serviceSeqRef.current += 1;
    Object.values(localDocPreviewUrls).forEach(u => {
      try {
        URL.revokeObjectURL(u);
      } catch {
      }
    });
    setSelectedServiceKey(srv ? (srv.key || srv.service_key) : '');
    const tiers = srv?.processing_tiers || [];
    if (tiers.length > 1) {
      const defTier = tiers.find(t => t.is_default) || tiers[0];
      setSelectedTierKey(defTier?.tier_key || '');
    } else {
      setSelectedTierKey('');
    }
    setFormValues(prev => {
      const next: Record<string, string> = {};
      if (mode === 'BVN' && prev.enrollment_type) {
        next.enrollment_type = prev.enrollment_type;
      }
      return next;
    });
    setFieldErrors({});
    setDocErrors({});
    setUploadedDocs({});
    setLocalDocPreviewUrls({});
    setUploadingDocKey(null);
    setConsentChecked(false);
    setPasswordVisible(false);
    setFormError(null);
    setSubmitSuccessMsg(null);
    setSubmittedRequest(null);
    modIdemp.retireKey();
  };

  const handleFieldChange = (key: string, val: string) => {
    setFormValues(prev => {
      const next = { ...prev, [key]: val };
      // Clear any newly hidden conditional fields so stale data never leaks
      if (selectedService) {
        for (const f of selectedService.form_schema || []) {
          if (f.conditional_on && !isFieldVisible(f, next) && next[f.key] !== undefined) {
            delete next[f.key];
          }
        }
      }
      return next;
    });
    setFieldErrors(prev => {
      if (!prev[key]) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
    setFormError(null);
  };

  const handleDocumentUpload = async (
    docKey: string,
    file: File | null,
    acceptedFormats?: string[],
    maxSizeMb?: number
  ) => {
    if (!file) return;
    setFormError(null);
    setDocErrors(prev => {
      const copy = { ...prev };
      delete copy[docKey];
      return copy;
    });

    const allowedExts = (acceptedFormats && acceptedFormats.length > 0 ? acceptedFormats : ['JPG', 'PNG', 'WEBP', 'PDF'])
      .flatMap(f => {
        const lower = f.toLowerCase().trim();
        return lower === 'jpg' ? ['jpg', 'jpeg'] : [lower];
      });
    const maxBytes = (maxSizeMb && maxSizeMb > 0 ? maxSizeMb : 5) * 1024 * 1024;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!allowedExts.includes(ext)) {
      const msg = `Invalid format (.${ext || 'unknown'}). Allowed: ${(acceptedFormats || ['JPG', 'PNG', 'WEBP', 'PDF']).join(', ')}.`;
      setDocErrors(prev => ({ ...prev, [docKey]: msg }));
      setFormError(msg);
      return;
    }
    if (file.size > maxBytes) {
      const msg = `"${file.name}" exceeds the ${maxSizeMb || 5}MB maximum file limit.`;
      setDocErrors(prev => ({ ...prev, [docKey]: msg }));
      setFormError(msg);
      return;
    }

    const uploadSeq = serviceSeqRef.current;
    try {
      setUploadingDocKey(docKey);
      const activeSvcKey = selectedService?.key || selectedService?.service_key;
      const res = await api.uploadModificationDocument(file, docKey, activeSvcKey);
      if (serviceSeqRef.current !== uploadSeq) {
        return;
      }
      if (res?.success && res.document) {
        const objUrl = URL.createObjectURL(file);
        setLocalDocPreviewUrls(prev => {
          if (prev[docKey]) {
            try {
              URL.revokeObjectURL(prev[docKey]);
            } catch {
            }
          }
          return { ...prev, [docKey]: objUrl };
        });
        setUploadedDocs(prev => ({
          ...prev,
          [docKey]: res.document,
        }));
      } else {
        const msg = 'Document upload did not return file confirmation.';
        setDocErrors(prev => ({ ...prev, [docKey]: msg }));
        setFormError(msg);
      }
    } catch (err: any) {
      if (serviceSeqRef.current !== uploadSeq) {
        return;
      }
      const msg = err?.message || 'Unable to upload supporting document. Please try again.';
      setDocErrors(prev => ({ ...prev, [docKey]: msg }));
      setFormError(msg);
    } finally {
      if (serviceSeqRef.current === uploadSeq) {
        setUploadingDocKey(null);
      }
    }
  };

  const handleRemoveDocument = (docKey: string) => {
    setUploadedDocs(prev => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
    setLocalDocPreviewUrls(prev => {
      if (prev[docKey]) {
        try {
          URL.revokeObjectURL(prev[docKey]);
        } catch {
        }
      }
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
    setDocErrors(prev => {
      const next = { ...prev };
      delete next[docKey];
      return next;
    });
  };

  const validateBeforeSubmit = (): string | null => {
    if (!selectedService) {
      return `No ${mode} Modification service is currently active.`;
    }

    const nextFieldErrors: Record<string, string> = {};
    const nextDocErrors: Record<string, string> = {};
    let firstError: string | null = null;

    const schema: ModificationFormField[] = selectedService.form_schema || [];
    for (const f of schema) {
      if (!isFieldVisible(f, formValues)) continue;
      const val = String(formValues[f.key] ?? '').trim();
      if (f.required && !val) {
        const msg = `${f.label} is required.`;
        nextFieldErrors[f.key] = msg;
        if (!firstError) firstError = msg;
        continue;
      }
      if (val) {
        if (['nin', 'parent_nin', 'bvn'].includes(f.key)) {
          const digits = val.replace(/\D/g, '');
          if (digits.length !== 11) {
            const msg = `${f.label} must be exactly 11 digits.`;
            nextFieldErrors[f.key] = msg;
            if (!firstError) firstError = msg;
          }
        }
        if (['phone', 'previous_phone', 'phone_number', 'new_phone_number'].includes(f.key)) {
          const digits = val.replace(/\D/g, '');
          if (digits.length < 10 || digits.length > 13) {
            const msg = `${f.label} must be a valid Nigerian phone number (10–13 digits).`;
            nextFieldErrors[f.key] = msg;
            if (!firstError) firstError = msg;
          }
        }
        if (f.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
          const msg = 'Please provide a valid email address.';
          nextFieldErrors[f.key] = msg;
          if (!firstError) firstError = msg;
        }
        if (f.type === 'date') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
            const msg = `${f.label} must be a valid date (YYYY-MM-DD).`;
            nextFieldErrors[f.key] = msg;
            if (!firstError) firstError = msg;
          } else {
            const parsed = new Date(`${val}T00:00:00`);
            const todayIso = new Date().toISOString().split('T')[0];
            if (Number.isNaN(parsed.getTime()) || val > todayIso) {
              const msg = `${f.label} cannot be in the future.`;
              nextFieldErrors[f.key] = msg;
              if (!firstError) firstError = msg;
            }
          }
        }
      }
    }

    if (mode === 'BVN' && activeBvnTypes.length > 0 && !formValues.enrollment_type && !selectedBvnType) {
      const msg = 'Please select your BVN Modification enrollment bank / type.';
      nextFieldErrors.enrollment_type = msg;
      if (!firstError) firstError = msg;
    }

    const reqDocs = selectedService.required_documents || [];
    for (const d of reqDocs) {
      if (d.required && !uploadedDocs[d.key]) {
        const msg = `Required document missing: ${d.label}.`;
        nextDocErrors[d.key] = msg;
        if (!firstError) firstError = msg;
      }
    }

    setFieldErrors(nextFieldErrors);
    setDocErrors(nextDocErrors);

    if (firstError) {
      return firstError;
    }

    if (!consentChecked) {
      return 'Please accept the legal authorization declaration before submitting your request.';
    }

    if (isAdminOps) {
      if (selectedProviderOption && !selectedProviderOption.executable) {
        return selectedProviderOption.unavailable_reason || 'Selected provider route is not configured for Admin Operations.';
      }
      if (finalCharge <= 0) {
        return selectedService.cost_error || 'Verified provider API cost is not configured for this modification service.';
      }
    }

    if (insufficientBalance) {
      return `Insufficient wallet balance. Available: ₦${walletBalance.toLocaleString('en-NG', {
        minimumFractionDigits: 2,
      })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}.`;
    }

    return null;
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || modIdemp.isInFlight()) return;

    const validationError = validateBeforeSubmit();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    if (!user?.has_transaction_pin || user?.requires_pin_setup) {
      setFormError('Please activate your Transaction PIN first before submitting modification orders.');
      openPinSetupModal();
      return;
    }
    setPinModalOpen(true);
  };

  const executeSubmit = async (verifiedPin?: string) => {
    if (!selectedService) return;
    if (!modIdemp.tryEnterFlight()) return;
    setSubmitting(true);
    setFormError(null);
    setSubmitSuccessMsg(null);

    const payloadFields: Record<string, any> = {};
    for (const f of visibleSchemaFields) {
      const v = formValues[f.key];
      if (v !== undefined && String(v).trim() !== '') {
        payloadFields[f.key] = String(v).trim();
      }
    }
    if (mode === 'BVN' && !payloadFields.enrollment_type && selectedBvnType) {
      payloadFields.enrollment_type = selectedBvnType.enrollment_type;
    }

    const documentIdsMap: Record<string, string> = {};
    const supportingDocsArr: Array<{ id: string; doc_key: string }> = [];
    Object.entries(uploadedDocs).forEach(([key, doc]) => {
      if (doc?.id) {
        documentIdsMap[key] = doc.id;
        supportingDocsArr.push({ id: doc.id, doc_key: doc.doc_key || key });
      }
    });

    const serviceKey = selectedService.key || selectedService.service_key;
    const tierKeyToSend = selectedTier?.tier_key || undefined;
    const opSig = buildOperationSignature([
      'submitModification',
      user?.id || '',
      mode,
      serviceKey,
      selectedProviderId || '',
      tierKeyToSend || '',
      finalCharge,
      payloadFields,
      documentIdsMap,
    ]);
    const idempotencyKey = modIdemp.acquireKey(opSig, 'MOD');

    try {
      const res = await api.submitModificationRequest({
        identity_type: mode,
        service_key: serviceKey,
        tier_key: tierKeyToSend,
        ...(isAdminOps && selectedProviderId ? { provider_id: selectedProviderId } : {}),
        fields: payloadFields,
        document_ids: documentIdsMap,
        supporting_documents: supportingDocsArr,
        consent: true,
        pin: verifiedPin,
        idempotency_key: idempotencyKey,
      });

      if (res?.success && res.request) {
        modIdemp.retireKey(opSig);
        if (typeof res.balance_after === 'number') {
          syncWalletBalance(res.balance_after);
        } else if (typeof res.newBalance === 'number') {
          syncWalletBalance(res.newBalance);
        }

        setSubmittedRequest(res.request);
        setSubmitSuccessMsg(
          res.message ||
            `${mode} modification request ${res.request.request_number} submitted for manual processing.`
        );
        // Clear sensitive fields cleanly after successful submission
        setFormValues(prev => {
          const next: Record<string, string> = {};
          if (mode === 'BVN' && prev.enrollment_type) {
            next.enrollment_type = prev.enrollment_type;
          }
          return next;
        });
        setFieldErrors({});
        setDocErrors({});
        setUploadedDocs({});
        setLocalDocPreviewUrls({});
        setConsentChecked(false);
        setPasswordVisible(false);
        void Promise.allSettled([refreshActiveWallet(), loadRequests()]);
      } else {
        modIdemp.retireKey(opSig);
        setFormError(res?.message || 'Unable to submit modification request.');
      }
    } catch (err: any) {
      if (err?.payload?.requires_pin || err?.payload?.data?.requires_pin) {
        setPinModalOpen(true);
        setFormError(null);
      } else if (isUncertainNetworkOutcome(err)) {
        try {
          const hist = await api.getModificationHistory({ identity_type: mode, limit: 15 });
          if (hist?.success && Array.isArray(hist.requests)) {
            setRequests(hist.requests);
            const matched = hist.requests.find(
              r => (r as any).idempotency_key === idempotencyKey
            );
            if (matched) {
              modIdemp.retireKey(opSig);
              setSubmittedRequest(matched);
              setSubmitSuccessMsg(
                `Connection was interrupted, but your ${mode} modification request (${matched.request_number}) was received safely without a duplicate debit.`
              );
              void refreshActiveWallet();
              return;
            }
          }
        } catch {
        }
        setFormError(
          err?.message ||
            'Connection interrupted while submitting modification request. Check your request history or retry safely without creating a duplicate charge.'
        );
      } else {
        if (isTerminalRejectionError(err)) {
          modIdemp.retireKey(opSig);
        }
        setFormError(err?.message || 'Modification submission failed. Please review your details and try again.');
        void Promise.allSettled([refreshActiveWallet(), loadRequests()]);
      }
    } finally {
      modIdemp.leaveFlight();
      setSubmitting(false);
    }
  };

  const handlePollStatus = async (reqId: string) => {
    try {
      setPollingId(reqId);
      setFormError(null);
      const res = await api.pollModificationStatus(reqId);
      if (res?.success && res.request) {
        setSubmitSuccessMsg(res.message);
        if (submittedRequest?.id === reqId) {
          setSubmittedRequest(res.request);
        }
        await Promise.allSettled([loadRequests(), refreshActiveWallet()]);
      }
    } catch (err: any) {
      setFormError(err?.message || 'Unable to refresh live status right now.');
    } finally {
      setPollingId(null);
    }
  };

  const handleViewDocument = async (doc: ModificationDocumentAttachment) => {
    try {
      setLoadingPreviewId(doc.id);
      const blobUrl = await api.fetchProtectedDocumentBlob(doc.file_url);
      setPreviewDoc({
        name: doc.original_name || doc.file_name || doc.doc_key,
        mimeType: doc.mime_type,
        blobUrl,
      });
    } catch (err: any) {
      setFormError(err?.message || 'Unable to open document preview.');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handlePreviewResultDocument = async (req: ModificationRequestItem) => {
    if (!req.result_document?.file_url) return;
    try {
      const previewKey = `res_${req.id}`;
      setLoadingPreviewId(previewKey);
      setFormError(null);
      const blobUrl = await api.fetchProtectedDocumentBlob(req.result_document.file_url);
      setPreviewDoc({
        name: fallbackResultFilename(
          `HAMBAK_RESULT_${req.request_number}`,
          req.result_document.mime_type,
          req.result_document.original_name
        ),
        mimeType: req.result_document.mime_type || 'application/pdf',
        blobUrl,
        isTemporaryObjectUrl: true,
      });
    } catch (err: any) {
      setFormError(err?.message || 'Unable to load official result document preview.');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleDownloadResultDocument = async (req: ModificationRequestItem) => {
    if (!req.result_document?.file_url) return;
    try {
      const dlKey = `res_dl_${req.id}`;
      setLoadingPreviewId(dlKey);
      setFormError(null);
      const filename = fallbackResultFilename(
        `HAMBAK_RESULT_${req.request_number}`,
        req.result_document.mime_type,
        req.result_document.original_name
      );
      await api.downloadProtectedFile(req.result_document.file_url, filename);
    } catch (err: any) {
      setFormError(err?.message || 'Unable to download official result document.');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleUploadQueryDoc = async (file: File | null) => {
    if (!file) return;
    const allowedExts = ['jpg', 'jpeg', 'png', 'webp', 'pdf'];
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!allowedExts.includes(ext)) {
      setFormError('Invalid file format. Upload JPG, PNG, WEBP, or PDF files only.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFormError('File exceeds the 5MB maximum size limit.');
      return;
    }
    try {
      setUploadingQueryDoc(true);
      const key = `query_doc_${Object.keys(queryDocs).length + 1}`;
      const res = await api.uploadModificationDocument(file, key);
      if (res?.success && res.document) {
        setQueryDocs(prev => ({ ...prev, [key]: res.document }));
      }
    } catch (err: any) {
      setFormError(err?.message || 'Failed to upload additional document.');
    } finally {
      setUploadingQueryDoc(false);
    }
  };

  const handleSubmitQueryInfo = async (reqId: string) => {
    if (!queryNote.trim() && Object.keys(queryDocs).length === 0) {
      setFormError('Enter an explanation note or upload a requested document before sending.');
      return;
    }
    try {
      setSubmittingQuery(true);
      const docIds: Record<string, string> = {};
      Object.entries(queryDocs).forEach(([k, d]) => {
        if (d?.id) docIds[k] = d.id;
      });
      const res = await api.submitModificationAdditionalInfo(reqId, {
        note: queryNote.trim(),
        document_ids: docIds,
      });
      if (res?.success) {
        setSubmitSuccessMsg(res.message || 'Additional information submitted for review.');
        setQueryTargetId(null);
        setQueryNote('');
        setQueryDocs({});
        await loadRequests();
      }
    } catch (err: any) {
      setFormError(err?.message || 'Unable to submit response to query.');
    } finally {
      setSubmittingQuery(false);
    }
  };

  const sectionTitle = mode === 'BVN' ? 'BVN Modification Services' : 'NIN Modification Services';
  const sectionSubtitle =
    mode === 'BVN'
      ? 'Manual Bank Verification Number (BVN) updates submitted for official NIBSS / bank processing. Supporting documents and legal consent are required.'
      : 'Select a specific NIMC NIN Modification service below. Every request requires accurate supporting details, documents, and manual verification processing.';

  return (
    <div className="space-y-6 font-sans">
      {submittedRequest && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Request Submitted for Manual Processing
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {submittedRequest.service_name}
                  {submittedRequest.processing_tier_label ? ` (${submittedRequest.processing_tier_label})` : ''} &middot; Ref{' '}
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                    {submittedRequest.request_number}
                  </span>
                </div>
              </div>
            </div>
            {submittedRequest.fulfilment_mode !== 'internal_manual' &&
            submittedRequest.provider_id !== 'hambak_manual' ? (
              <button
                type="button"
                onClick={() => handlePollStatus(submittedRequest.id)}
                disabled={pollingId === submittedRequest.id}
                className="px-3.5 py-2 min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pollingId === submittedRequest.id ? 'animate-spin' : ''}`} />
                <span>Check Live Status</span>
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold whitespace-nowrap shrink-0">
                Fulfilment Desk{submittedRequest.sla_due_at ? ` · Due ${new Date(submittedRequest.sla_due_at).toLocaleDateString('en-NG')}` : ''}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                Current Status
              </span>
              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                <span className="font-bold text-amber-700 dark:text-amber-300">
                  {getModificationStatusStyle(submittedRequest.status).label}
                </span>
                <ResultAvailabilityBadge state={submittedRequest.result_availability_state} />
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                Amount Charged
              </span>
              <span className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 block tabular-nums">
                ₦{Number(submittedRequest.customer_price).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                Payment Reference
              </span>
              <span className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 block break-all">
                {submittedRequest.payment_reference}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                Submitted &amp; Est. Time
              </span>
              <span className="font-semibold text-slate-900 dark:text-white mt-0.5 block">
                {submittedRequest.estimated_completion_text}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                {new Date(submittedRequest.created_at).toLocaleString('en-NG')}
              </span>
            </div>
          </div>

          {submittedRequest.provider_tracking_id && (
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-700 dark:text-slate-200">
                Official Tracking ID:{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  {submittedRequest.provider_tracking_id}
                </strong>
              </span>
            </div>
          )}

          {submittedRequest.has_result_document && submittedRequest.result_document?.file_url ? (
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold text-emerald-800 dark:text-emerald-300">
                  {submittedRequest.result_document.is_provider_issued
                    ? 'Provider-Issued Official Document Ready'
                    : 'Admin-Uploaded Official Document Ready'}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  {submittedRequest.result_document.original_name}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handlePreviewResultDocument(submittedRequest)}
                  disabled={loadingPreviewId === `res_${submittedRequest.id}`}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-semibold inline-flex items-center gap-1.5"
                >
                  {loadingPreviewId === `res_${submittedRequest.id}` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Preview Official{' '}
                    {getResultTypeLabel(
                      submittedRequest.result_document.mime_type,
                      submittedRequest.result_document.original_name
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadResultDocument(submittedRequest)}
                  disabled={loadingPreviewId === `res_dl_${submittedRequest.id}`}
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-semibold inline-flex items-center gap-1.5"
                >
                  {loadingPreviewId === `res_dl_${submittedRequest.id}` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Download Official{' '}
                    {getResultTypeLabel(
                      submittedRequest.result_document.mime_type,
                      submittedRequest.result_document.original_name
                    )}
                  </span>
                </button>
              </div>
            </div>
          ) : String(submittedRequest.status).toLowerCase() === 'completed' ? (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
              Modification status is completed. No downloadable official result document is available for this request.
            </div>
          ) : null}
        </div>
      )}

      {/* Compact NIN Modification Selector — Always Visible; Selecting Immediately Loads Service Form */}
      {mode === 'NIN' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                NIN Modification
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Choose a NIMC modification service below to immediately load its required fields, document uploads, and pricing.
              </p>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 shrink-0 tabular-nums">
              <span className="font-medium text-amber-700 dark:text-amber-300">Manual Processing</span>
              <span aria-hidden="true">&middot;</span>
              <span className="font-mono font-semibold">{domainServices.length} Services</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1 max-w-2xl space-y-2">
              <label
                htmlFor="nin-modification-select"
                className="block text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200"
              >
                Select a modification service:
              </label>
              {loadingServices && domainServices.length === 0 ? (
                <div className="min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  <span>Loading NIN modification services...</span>
                </div>
              ) : (
                <select
                  id="nin-modification-select"
                  value={selectedServiceKey}
                  onChange={e => {
                    const key = e.target.value;
                    const found = domainServices.find(s => (s.key || s.service_key) === key) || null;
                    handleSelectService(found);
                  }}
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Choose NIN Modification</option>
                  {domainServices.map(srv => {
                    const key = srv.key || srv.service_key;
                    const opt = getModProviderOption(srv);
                    const price = opt
                      ? Number(opt.price ?? opt.total_charge ?? opt.provider_cost ?? 0)
                      : Number(srv.selling_price ?? srv.price ?? 0);
                    return (
                      <option key={key} value={key}>
                        {srv.name} — ₦{price.toLocaleString('en-NG')} ({srv.estimated_turnaround || 'Manual Processing'})
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            {selectedService && (
              <button
                type="button"
                id="nin-mod-clear-btn"
                onClick={() => handleSelectService(null)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 transition"
              >
                Clear Selection
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Split Workspace: Immediately Renders Selected Service Form (Keyed to Unmount Previous Form on Switch) */}
      {(mode === 'BVN' || selectedService) && (
        <div
          key={selectedServiceKey || mode}
          data-service-form={selectedServiceKey || mode}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          {/* Column 1: Mandatory Checklist & Service Summary */}
          <div className="lg:col-span-5 space-y-4">
              {mode === 'BVN' && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold uppercase tracking-wider text-blue-700 dark:text-emerald-400">
                      NIBSS / Bank BVN Workflow
                    </span>
                    <span className="font-medium text-amber-700 dark:text-amber-300 inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Manual Processing</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                      {sectionTitle}
                    </h2>
                    <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                      {domainServices.length} {domainServices.length === 1 ? 'Service' : 'Services'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {sectionSubtitle}
                  </p>
                </div>
              )}

              {/* Mandatory Requirements Summary Card for Selected Service */}
              {selectedService && (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Service Checklist &amp; Requirements
                    </h3>
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <Clock className="w-3 h-3" />
                      <span>{selectedService.manual_label || 'Manual Processing'}</span>
                    </span>
                  </div>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {selectedService.description}
              </p>

              {selectedService.supported_notes && (
                <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200/80 dark:border-blue-500/20 text-[11px] text-blue-900 dark:text-blue-200 flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                  <span className="leading-relaxed">{selectedService.supported_notes}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                    {isAdminOps ? 'Operations Cost' : 'Customer Price'}
                  </span>
                  <span className="text-sm font-extrabold font-mono text-blue-700 dark:text-emerald-400 tabular-nums mt-0.5 block">
                    ₦{finalCharge.toLocaleString('en-NG')}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] uppercase font-semibold text-slate-500 dark:text-slate-400 block">
                    Estimated Turnaround
                  </span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white mt-0.5 block">
                    {activeTurnaroundText}
                  </span>
                </div>
              </div>

              {/* Required Information Checklist */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Required Information
                </h4>
                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                  {visibleSchemaFields.map(field => (
                    <li key={field.key} className="flex items-center gap-2">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          String(formValues[field.key] ?? '').trim()
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      />
                      <span>
                        {field.label}
                        {!field.required && (
                          <span className="text-slate-400 ml-1">(Optional)</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Required Supporting Documents Checklist */}
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Required Supporting Documents
                </h4>
                {(selectedService.required_documents || []).length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                    {selectedService.required_documents.map(doc => (
                      <li key={doc.key} className="flex items-start gap-2">
                        <Paperclip className="w-3.5 h-3.5 text-blue-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-medium">
                            {doc.label}
                            {doc.required ? ' (Required)' : ' (Optional)'}
                          </span>
                          {doc.description && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {doc.description}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No mandatory document upload required for this request type (optional upload available).
                  </p>
                )}
              </div>

              {/* Manual Wallet Refund Policy Note */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <strong className="text-slate-800 dark:text-slate-200">Processing &amp; Refund Policy:</strong>{' '}
                Your wallet is debited when submitted. Because this service undergoes manual processing, wallet balance remains held while Pending or Processing. A single automatic refund is issued if a request is confirmed failed or rejected.
              </div>
            </div>
          )}
        </div>

        {/* Column 2: Dynamic Submission Form */}
        <div className="lg:col-span-7 space-y-5">
          {selectedService ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5 shadow-sm">
              {/* Focused Inner Service Banner Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                        {mode === 'BVN' ? 'Agency / Bank BVN Modification' : 'NIMC NIN Modification'}
                      </span>
                      <span className="text-[11px] text-slate-400">&middot;</span>
                      <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        {selectedService.manual_label || 'Manual Processing'}
                      </span>
                    </div>
                    <h3 className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {selectedService.name}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Complete all required details accurately and attach clear supporting documents.
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200/80 dark:border-blue-500/30 shrink-0 self-start sm:self-center">
                  <span className="text-base font-extrabold font-mono text-blue-800 dark:text-blue-300 tabular-nums">
                    ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {formError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="flex-1 leading-relaxed">{formError}</span>
                </div>
              )}

              {submitSuccessMsg && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-xs flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="flex-1 leading-relaxed">{submitSuccessMsg}</span>
                </div>
              )}

              <form
                key={selectedServiceKey || mode}
                id={`mod-form-${selectedServiceKey || mode}`}
                onSubmit={handleSubmitForm}
                noValidate
                className="space-y-5"
              >
                {isAdminOps && (selectedService.provider_options?.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`mod-ops-provider-select-${mode}`}
                        className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                      >
                        API Provider
                      </label>
                      <span className="text-[11px] font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                        ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <select
                      id={`mod-ops-provider-select-${mode}`}
                      value={selectedProviderId || ''}
                      onChange={e => {
                        const nextPid = e.target.value;
                        const sKey = selectedService.key || selectedService.service_key;
                        setSelectedProviderByService(prev => ({ ...prev, [sKey]: nextPid }));
                        setFormError(null);
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {(selectedService.provider_options || []).map(opt => {
                        const optPrice =
                          mode === 'BVN' && selectedBvnType && opt.provider_id !== 'hambak_manual'
                            ? Number(selectedBvnType.selling_price ?? selectedBvnType.price ?? 0)
                            : Number(opt.price ?? opt.total_charge ?? opt.provider_cost ?? 0);
                        return (
                          <option key={opt.provider_id} value={opt.provider_id}>
                            {opt.provider_name} — ₦{optPrice.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                            {!opt.executable ? ` (${opt.unavailable_reason || 'Unavailable'})` : ''}
                          </option>
                        );
                      })}
                    </select>
                    {selectedProviderOption && !selectedProviderOption.executable && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {selectedProviderOption.unavailable_reason || 'Provider API cost is not configured for this route.'}
                      </p>
                    )}
                  </div>
                )}

                {availableTiers.length > 1 && (
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Select Processing Speed / Turnaround Option <span className="text-rose-500">*</span>
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Price updates automatically
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {availableTiers.map(tier => {
                        const isChosen = selectedTier?.tier_key === tier.tier_key;
                        return (
                          <button
                            key={tier.tier_key}
                            type="button"
                            onClick={() => {
                              setSelectedTierKey(tier.tier_key);
                              setFormError(null);
                            }}
                            className={`p-3 rounded-xl border text-left transition ${
                              isChosen
                                ? 'bg-blue-600/10 dark:bg-emerald-500/10 border-blue-600 dark:border-emerald-400 ring-1 ring-blue-600/30 dark:ring-emerald-400/30'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {tier.turnaround_label}
                              </span>
                              <span className="text-sm font-extrabold font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                                ₦{Number(tier.selling_price).toLocaleString('en-NG')}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                              {tier.tier_label}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Dynamic Input Fields Grouped by Requirements / Old Records / New Records */}
                {(() => {
                  const renderModField = (field: ModificationFormField) => {
                    const helpMsg = field.help_text || field.helper || '';
                    const inlineErr = fieldErrors[field.key];
                    const isFullWidth =
                      field.type === 'textarea' ||
                      field.type === 'bvn_enrollment_type' ||
                      field.key === 'address' ||
                      field.key === 'reason' ||
                      field.key === 'password';

                    if (field.type === 'bvn_enrollment_type') {
                      return (
                        <div key={field.key} className="sm:col-span-2 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={`mod-field-${field.key}`}
                              className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                            >
                              {field.label} {field.required && <span className="text-rose-500">*</span>}
                            </label>
                            <button
                              type="button"
                              onClick={() => loadBvnTypes(true)}
                              disabled={loadingBvnTypes}
                              className="text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                            >
                              <RefreshCw className={`w-3 h-3 ${loadingBvnTypes ? 'animate-spin' : ''}`} />
                              <span>Refresh Bank List</span>
                            </button>
                          </div>

                          <select
                            id={`mod-field-${field.key}`}
                            value={formValues[field.key] || selectedBvnType?.enrollment_type || ''}
                            onChange={e => handleFieldChange(field.key, e.target.value)}
                            required={field.required}
                            aria-invalid={Boolean(inlineErr)}
                            className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border text-xs sm:text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                              inlineErr
                                ? 'border-rose-500 focus:ring-rose-500'
                                : 'border-slate-300 dark:border-slate-700 focus:ring-blue-500'
                            }`}
                          >
                            {activeBvnTypes.length === 0 ? (
                              <option value="">
                                {loadingBvnTypes ? 'Loading BVN enrollment types...' : 'Standard BVN Enrollment Bank'}
                              </option>
                            ) : (
                              activeBvnTypes.map(bt => (
                                <option key={bt.id} value={bt.enrollment_type}>
                                  {bt.label} — ₦{Number(bt.selling_price).toLocaleString('en-NG')}
                                </option>
                              ))
                            )}
                          </select>

                          {bvnTypesNote && activeBvnTypes.length === 0 && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400">
                              {bvnTypesNote}
                            </p>
                          )}
                          {inlineErr ? (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">{inlineErr}</p>
                          ) : (
                            helpMsg && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">{helpMsg}</p>
                            )
                          )}
                        </div>
                      );
                    }

                    if (field.type === 'select') {
                      return (
                        <div key={field.key} className={isFullWidth ? 'sm:col-span-2' : ''}>
                          <label
                            htmlFor={`mod-field-${field.key}`}
                            className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-1.5"
                          >
                            {field.label} {field.required && <span className="text-rose-500">*</span>}
                          </label>
                          <select
                            id={`mod-field-${field.key}`}
                            value={formValues[field.key] || ''}
                            onChange={e => handleFieldChange(field.key, e.target.value)}
                            required={field.required}
                            aria-invalid={Boolean(inlineErr)}
                            className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                              inlineErr
                                ? 'border-rose-500 focus:ring-rose-500'
                                : 'border-slate-300 dark:border-slate-700 focus:ring-blue-500'
                            }`}
                          >
                            <option value="">Select {field.label}</option>
                            {(field.options || []).map(opt => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          {inlineErr ? (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-1">{inlineErr}</p>
                          ) : (
                            helpMsg && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{helpMsg}</p>
                            )
                          )}
                        </div>
                      );
                    }

                    if (field.type === 'textarea') {
                      return (
                        <div key={field.key} className="sm:col-span-2">
                          <label
                            htmlFor={`mod-field-${field.key}`}
                            className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-1.5"
                          >
                            {field.label} {field.required && <span className="text-rose-500">*</span>}
                          </label>
                          <textarea
                            id={`mod-field-${field.key}`}
                            rows={3}
                            value={formValues[field.key] || ''}
                            onChange={e => handleFieldChange(field.key, e.target.value)}
                            placeholder={field.placeholder || ''}
                            required={field.required}
                            aria-invalid={Boolean(inlineErr)}
                            className={`w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 ${
                              inlineErr
                                ? 'border-rose-500 focus:ring-rose-500'
                                : 'border-slate-300 dark:border-slate-700 focus:ring-blue-500'
                            }`}
                          />
                          {inlineErr ? (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-1">{inlineErr}</p>
                          ) : (
                            helpMsg && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{helpMsg}</p>
                            )
                          )}
                        </div>
                      );
                    }

                    if (field.type === 'password') {
                      return (
                        <div key={field.key} className="sm:col-span-2">
                          <label
                            htmlFor={`mod-field-${field.key}`}
                            className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-1.5"
                          >
                            {field.label} {field.required && <span className="text-rose-500">*</span>}
                          </label>
                          <div className="relative">
                            <input
                              id={`mod-field-${field.key}`}
                              type={passwordVisible ? 'text' : 'password'}
                              value={formValues[field.key] || ''}
                              onChange={e => handleFieldChange(field.key, e.target.value)}
                              placeholder={field.placeholder || 'Enter portal password'}
                              required={field.required}
                              autoComplete="new-password"
                              aria-invalid={Boolean(inlineErr)}
                              className={`w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                                inlineErr
                                  ? 'border-rose-500 focus:ring-rose-500'
                                  : 'border-slate-300 dark:border-slate-700 focus:ring-blue-500'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setPasswordVisible(v => !v)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                              tabIndex={-1}
                            >
                              {passwordVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                          {inlineErr ? (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-1">{inlineErr}</p>
                          ) : (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                              <Lock className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span>
                                {helpMsg ||
                                  'Used strictly for encrypted portal submission and never stored in plain text.'}
                              </span>
                            </p>
                          )}
                        </div>
                      );
                    }

                    const isDigitId = ['nin', 'parent_nin', 'bvn'].includes(field.key);
                    return (
                      <div key={field.key} className={isFullWidth ? 'sm:col-span-2' : ''}>
                        <label
                          htmlFor={`mod-field-${field.key}`}
                          className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 mb-1.5"
                        >
                          {field.label} {field.required && <span className="text-rose-500">*</span>}
                        </label>
                        <input
                          id={`mod-field-${field.key}`}
                          type={field.type === 'date' ? 'date' : field.type === 'email' ? 'email' : field.type === 'tel' ? 'tel' : 'text'}
                          max={field.type === 'date' ? new Date().toISOString().split('T')[0] : undefined}
                          maxLength={field.maxLength || (isDigitId ? 11 : field.type === 'tel' ? 13 : undefined)}
                          inputMode={isDigitId || field.type === 'tel' ? 'numeric' : undefined}
                          value={formValues[field.key] || ''}
                          onChange={e => {
                            const val = isDigitId
                              ? e.target.value.replace(/\D/g, '').slice(0, 11)
                              : e.target.value;
                            handleFieldChange(field.key, val);
                          }}
                          placeholder={field.placeholder || ''}
                          required={field.required}
                          aria-invalid={Boolean(inlineErr)}
                          className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 ${
                            inlineErr
                              ? 'border-rose-500 focus:ring-rose-500'
                              : 'border-slate-300 dark:border-slate-700 focus:ring-blue-500'
                          } ${isDigitId || field.type === 'tel' ? 'font-mono tracking-wider' : ''}`}
                        />
                        {inlineErr ? (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-1">{inlineErr}</p>
                        ) : (
                          helpMsg && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                              {helpMsg}
                            </p>
                          )
                        )}
                      </div>
                    );
                  };

                  const isOldField = (f: ModificationFormField) => {
                    const k = f.key.toLowerCase();
                    const l = f.label.toLowerCase();
                    return k.startsWith('old_') || k.startsWith('current_') || l.startsWith('old ') || l.startsWith('current ');
                  };
                  const isNewField = (f: ModificationFormField) => {
                    const k = f.key.toLowerCase();
                    const l = f.label.toLowerCase();
                    return (
                      k.startsWith('new_') ||
                      k.startsWith('requested_') ||
                      k.startsWith('updated_') ||
                      k.startsWith('corrected_') ||
                      l.startsWith('new ') ||
                      l.startsWith('requested ') ||
                      l.startsWith('updated ') ||
                      l.startsWith('corrected ')
                    );
                  };

                  const oldFields = visibleSchemaFields.filter(isOldField);
                  const newFields = visibleSchemaFields.filter(f => !isOldField(f) && isNewField(f));
                  const requirementFields = visibleSchemaFields.filter(f => !isOldField(f) && !isNewField(f));

                  const sections = [
                    { id: 'requirements', title: 'Requirements', fields: requirementFields },
                    { id: 'old', title: 'Old / Current Records', fields: oldFields },
                    { id: 'new', title: 'New / Requested Details', fields: newFields },
                  ].filter(s => s.fields.length > 0);

                  return (
                    <div className="space-y-5">
                      {sections.map(sec => (
                        <div key={sec.id} className="space-y-3">
                          <div className="pb-1.5 border-b border-slate-200 dark:border-slate-800">
                            <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                              {sec.title}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {sec.fields.map(renderModField)}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {/* Supporting Document Upload Section */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div>
                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                      Supporting Documents
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Private, role-restricted identity uploads. Accepted formats and size limits are shown on each document card.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {((selectedService.required_documents || []).length > 0
                      ? selectedService.required_documents
                      : [
                          {
                            key: 'supporting_document',
                            label: 'Supporting Evidence / Slip (Optional)',
                            required: false,
                            accepted_formats: ['JPG', 'PNG', 'WEBP', 'PDF'],
                            max_size_mb: 5,
                            description: 'Optional clear photo or PDF copy.',
                          },
                        ]
                    ).map(docSpec => {
                      const uploaded = uploadedDocs[docSpec.key];
                      const isUploading = uploadingDocKey === docSpec.key;
                      const dErr = docErrors[docSpec.key];
                      const formats = docSpec.accepted_formats && docSpec.accepted_formats.length > 0
                        ? docSpec.accepted_formats
                        : ['JPG', 'PNG', 'WEBP', 'PDF'];
                      const maxMb = docSpec.max_size_mb || 5;
                      const acceptAttr = formats
                        .flatMap(f => {
                          const l = f.toLowerCase().trim();
                          return l === 'jpg' ? ['.jpg', '.jpeg'] : [`.${l}`];
                        })
                        .join(',');

                      return (
                        <div
                          key={`${selectedServiceKey}_${docSpec.key}`}
                          className={`p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border space-y-2.5 ${
                            dErr
                              ? 'border-rose-400 dark:border-rose-500/50'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                                {docSpec.label}
                                {docSpec.required && <span className="text-rose-500 ml-1">*</span>}
                              </span>
                              {docSpec.description && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 leading-snug">
                                  {docSpec.description}
                                </span>
                              )}
                              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 block mt-1">
                                Formats: {formats.join(', ')} &middot; Max {maxMb}MB
                              </span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                uploaded
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : docSpec.required
                                  ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {uploaded ? 'Uploaded' : docSpec.required ? 'Required' : 'Optional'}
                            </span>
                          </div>

                          {uploaded ? (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                  <FileCheck2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-900 dark:text-white truncate">
                                      {uploaded.original_name || uploaded.file_name || docSpec.label}
                                    </p>
                                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                      {formatFileSize(uploaded.file_size ?? uploaded.size_bytes)}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const localUrl = localDocPreviewUrls[docSpec.key];
                                      if (localUrl) {
                                        setPreviewDoc({
                                          name: uploaded.original_name || uploaded.file_name || docSpec.label,
                                          mimeType: uploaded.mime_type,
                                          blobUrl: localUrl,
                                          isTemporaryObjectUrl: false,
                                        });
                                      } else {
                                        void handleViewDocument(uploaded);
                                      }
                                    }}
                                    className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-600"
                                    title="Preview uploaded file"
                                  >
                                    Preview
                                  </button>
                                  <label
                                    className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-600 cursor-pointer"
                                    title="Replace document"
                                  >
                                    Replace
                                    <input
                                      type="file"
                                      accept={acceptAttr}
                                      className="sr-only"
                                      disabled={isUploading}
                                      onChange={e => {
                                        const f = e.target.files?.[0] || null;
                                        e.target.value = '';
                                        void handleDocumentUpload(docSpec.key, f, formats, maxMb);
                                      }}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveDocument(docSpec.key)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition"
                                    title="Remove document"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-emerald-500 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer transition">
                              {isUploading ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                                  <span>Uploading...</span>
                                </>
                              ) : (
                                <>
                                  <Upload className="w-4 h-4 text-blue-600 dark:text-emerald-400" />
                                  <span>Choose File</span>
                                </>
                              )}
                              <input
                                type="file"
                                accept={acceptAttr}
                                className="sr-only"
                                disabled={isUploading}
                                onChange={e => {
                                  const f = e.target.files?.[0] || null;
                                  e.target.value = '';
                                  void handleDocumentUpload(docSpec.key, f, formats, maxMb);
                                }}
                              />
                            </label>
                          )}

                          {dErr && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">{dErr}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Pre-Submit Summary & Wallet Charge Breakdown */}
                <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="font-bold text-slate-900 dark:text-white">Pre-Submission Summary</span>
                    <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      {selectedService.manual_label || 'Manual Processing'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Selected Service</span>
                      <span className="font-semibold text-slate-900 dark:text-white truncate max-w-[180px] text-right">
                        {selectedService.name}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Required Fields Completed</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {checklistProgress.filledReqFields} / {checklistProgress.totalReqFields}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Required Documents Attached</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {checklistProgress.uploadedReqDocs} / {checklistProgress.totalReqDocs}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Estimated Turnaround</span>
                      <span className="font-semibold text-slate-900 dark:text-white truncate max-w-[180px] text-right">
                        {activeTurnaroundText}
                      </span>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Wallet className="w-3.5 h-3.5" />
                        <span>Available Wallet Balance</span>
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        ₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>{isAdminOps ? 'Admin Operations Charge' : 'Customer Service Charge'}</span>
                      <span className="font-mono font-extrabold text-blue-700 dark:text-emerald-400 tabular-nums">
                        ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-semibold">
                      <span className="text-slate-700 dark:text-slate-300">Balance After Submission</span>
                      <span
                        className={`font-mono tabular-nums ${
                          insufficientBalance
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {insufficientBalance
                          ? 'Insufficient Wallet Balance'
                          : `₦${(walletBalance - finalCharge).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Legal Authorization & Consent Checkbox */}
                <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <input
                    id="mod-consent-checkbox"
                    type="checkbox"
                    checked={consentChecked}
                    onChange={e => {
                      setConsentChecked(e.target.checked);
                      setFormError(null);
                    }}
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    <strong className="text-slate-900 dark:text-white">Authorization Declaration:</strong>{' '}
                    {mode === 'BVN'
                      ? 'I confirm that all BVN modification details and uploaded documents are genuine and submitted with explicit legal consent from the BVN holder in compliance with CBN, NIBSS, and Nigerian data protection laws (NDPR).'
                      : 'I confirm that all NIN modification details and uploaded documents are genuine and submitted with explicit legal consent from the identity holder in compliance with NIMC regulations and Nigerian data protection laws (NDPR).'}
                  </span>
                </label>

                <button
                  id="nin-mod-continue-btn"
                  type="submit"
                  disabled={submitting || uploadingDocKey !== null}
                  className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-bold transition-all shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Submitting Request...</span>
                    </>
                  ) : (
                    <>
                      <span>Submit Request · ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          ) : null}
        </div>
      </div>
      )}

      {/* Domain-Isolated Modification Requests Tracker */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>My Requests ({requests.length})</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Track live {mode} modification progress, respond to queries, or download official documents.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap max-w-full">
            <div className="flex items-center flex-wrap gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-w-full">
              {[
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'under_review', label: 'Under Review' },
                { id: 'assigned', label: 'Assigned' },
                { id: 'processing', label: 'Processing' },
                { id: 'query_required', label: 'Query' },
                { id: 'completed', label: 'Completed' },
                { id: 'refunded', label: 'Refunded' },
              ].map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition ${
                    statusFilter === f.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadRequests}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition"
              title="Refresh requests"
            >
              <RefreshCw className={`w-4 h-4 ${loadingRequests ? 'animate-spin' : ''}`} />
            </button>
            {onOpenHistoryTab && (
              <button
                type="button"
                onClick={onOpenHistoryTab}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition"
              >
                Full History
              </button>
            )}
          </div>
        </div>

        {loadingRequests && requests.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 flex flex-col items-center gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span>Loading {mode} modification requests...</span>
          </div>
        ) : requests.length === 0 ? (
          <div className="py-10 text-center rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            You have not submitted any {mode} modification requests yet.
          </div>
        ) : (
          <div className="space-y-3">
            {requests.map(req => {
              const st = getModificationStatusStyle(req.status);
              const isQueryOpen = queryTargetId === req.id;
              const isCompleted = String(req.status).toLowerCase() === 'completed';
              const hasResultPdf = Boolean(req.has_result_document && req.result_document?.file_url);
              const resultEntries = Object.entries(req.result_details || {}).filter(
                ([, val]) => val !== null && val !== undefined && String(val).trim() !== ''
              );
              const awaitingAdminReview = req.query_review_status === 'submitted_for_admin_review';
              const queryHistory = Array.isArray(req.additional_info_history) ? req.additional_info_history : [];

              return (
                <div
                  key={req.id}
                  className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {req.request_number}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${st.classes}`}>
                          {st.label}
                        </span>
                        <ResultAvailabilityBadge state={req.result_availability_state} />
                        {awaitingAdminReview && req.status === 'query_required' && (
                          <span className="px-2 py-0.5 rounded border border-blue-500/25 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                            Response Submitted — Awaiting Admin Review
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(req.created_at).toLocaleString('en-NG')}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {req.service_name}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 flex items-center flex-wrap gap-2">
                        <span>
                          {req.identity_type}: <strong className="font-mono">{req.masked_identifier}</strong>
                        </span>
                        {req.enrollment_type && (
                          <>
                            <span>&middot;</span>
                            <span>Bank / Type: {req.enrollment_type}</span>
                          </>
                        )}
                        {req.provider_tracking_id && (
                          <>
                            <span>&middot;</span>
                            <span>
                              Tracking ID: <strong className="font-mono text-slate-900 dark:text-white">{req.provider_tracking_id}</strong>
                            </span>
                          </>
                        )}
                        {req.processing_tier_label && (
                          <>
                            <span>&middot;</span>
                            <span>Speed: {req.processing_tier_label}</span>
                          </>
                        )}
                        <span>&middot;</span>
                        <span>Est: {req.estimated_completion_text}</span>
                        {req.completed_at && (
                          <>
                            <span>&middot;</span>
                            <span>Completed: {new Date(req.completed_at).toLocaleString('en-NG')}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 self-start sm:self-center">
                      <div className="text-left sm:text-right">
                        <span className="text-xs font-extrabold font-mono text-slate-900 dark:text-white tabular-nums block">
                          ₦{Number(req.customer_price).toLocaleString('en-NG')}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {req.payment_reference}
                        </span>
                      </div>

                      {['pending', 'under_review', 'assigned', 'processing', 'query_required'].includes(String(req.status).toLowerCase()) &&
                        (req.fulfilment_mode !== 'internal_manual' && req.provider_id !== 'hambak_manual' ? (
                          <button
                            type="button"
                            onClick={() => handlePollStatus(req.id)}
                            disabled={pollingId === req.id}
                            className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${pollingId === req.id ? 'animate-spin' : ''}`} />
                            <span>Check Status</span>
                          </button>
                        ) : (
                          <span className="px-2.5 py-1 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-[10px] font-semibold whitespace-nowrap shrink-0">
                            Manual Desk{req.sla_due_at ? ` · Due ${new Date(req.sla_due_at).toLocaleDateString('en-NG')}` : ''}
                          </span>
                        ))}
                    </div>
                  </div>

                  {req.requested_corrections && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">Requested Corrections / Admin Query:</span>
                        <span>{req.requested_corrections}</span>
                      </div>
                    </div>
                  )}

                  {req.provider_remarks && (
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-bold text-slate-900 dark:text-white">Update Note: </span>
                      {req.provider_remarks}
                    </div>
                  )}

                  {req.refund_reference && (
                    <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/25 text-xs text-purple-800 dark:text-purple-200 flex items-center justify-between gap-2">
                      <span>
                        Wallet Refund Issued: <strong className="font-mono">{req.refund_reference}</strong>
                      </span>
                    </div>
                  )}

                  {/* Official Result Details & Provider/Admin Result Document */}
                  {(hasResultPdf || isCompleted || resultEntries.length > 0 || req.provider_tracking_id) && (
                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-white">
                            Official Result &amp; Delivery
                          </span>
                          {hasResultPdf && req.result_document && (
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                                req.result_document.is_provider_issued
                                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                  : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25'
                              }`}
                            >
                              {req.result_document.is_provider_issued
                                ? 'Provider-Issued Official Document'
                                : 'Admin-Uploaded Official Document'}
                            </span>
                          )}
                        </div>

                        {hasResultPdf && req.result_document && (() => {
                          const docLabel = getResultTypeLabel(
                            req.result_document.mime_type,
                            req.result_document.original_name
                          );
                          return (
                            <div className="flex items-center gap-2 shrink-0 flex-wrap">
                              <button
                                type="button"
                                onClick={() => handlePreviewResultDocument(req)}
                                disabled={loadingPreviewId === `res_${req.id}`}
                                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition"
                              >
                                {loadingPreviewId === `res_${req.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                                <span>Preview Official {docLabel}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadResultDocument(req)}
                                disabled={loadingPreviewId === `res_dl_${req.id}`}
                                className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                              >
                                {loadingPreviewId === `res_dl_${req.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" />
                                )}
                                <span>Download Official {docLabel}</span>
                              </button>
                            </div>
                          );
                        })()}
                      </div>

                      {resultEntries.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          {resultEntries.map(([key, val]) => (
                            <div
                              key={key}
                              className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                            >
                              <span className="text-[10px] uppercase text-slate-500 block">
                                {key.replace(/_/g, ' ')}
                              </span>
                              <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white break-words">
                                {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {hasResultPdf && req.result_document ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          File: <span className="font-mono">{req.result_document.original_name}</span>
                          {req.result_document.file_size > 0
                            ? ` (${formatFileSize(req.result_document.file_size)})`
                            : ''}
                          {req.result_document.created_at
                            ? ` · Stored ${new Date(req.result_document.created_at).toLocaleString('en-NG')}`
                            : ''}
                        </p>
                      ) : isCompleted ? (
                        <p className="text-[11px] text-slate-600 dark:text-slate-400">
                          {req.result_availability_message ||
                            'Your modification is marked Completed. No downloadable result document is available for this request.'}
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* Additional Info Submission History */}
                  {queryHistory.length > 0 && (
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]">
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        Submitted Clarification History (Admin Review)
                      </div>
                      {queryHistory.map((entry, idx) => (
                        <div
                          key={`${entry.submitted_at}_${idx}`}
                          className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 mb-0.5">
                            <span>{entry.submitted_at ? new Date(entry.submitted_at).toLocaleString('en-NG') : 'Submitted'}</span>
                            <span className="font-semibold text-blue-700 dark:text-blue-300">
                              {entry.review_status === 'submitted_for_admin_review' ? 'Awaiting Admin Review' : (entry.review_status || 'Recorded')}
                            </span>
                          </div>
                          {entry.note && <p>{entry.note}</p>}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Chronological Status History Timeline */}
                  {Array.isArray(req.status_history) && req.status_history.length > 0 && (
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-[11px]">
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        Status Timeline
                      </div>
                      <div className="space-y-1.5">
                        {req.status_history.map(item => (
                          <div
                            key={item.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {item.previous_status && (
                                  <>
                                    <span className="font-mono text-[10px] text-slate-500 uppercase">
                                      {item.previous_status}
                                    </span>
                                    <span className="text-slate-400">&rarr;</span>
                                  </>
                                )}
                                <span className="font-mono text-[10px] font-bold text-slate-900 dark:text-white uppercase">
                                  {item.new_status}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 capitalize">
                                  {item.actor_type}
                                </span>
                              </div>
                              {item.remarks && (
                                <p className="text-slate-600 dark:text-slate-300">{item.remarks}</p>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-500 font-mono shrink-0">
                              {new Date(item.created_at).toLocaleString('en-NG')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Supporting Documents & Query Action Row */}
                  <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {(req.supporting_documents || []).map(doc => {
                        const chk = req.document_review_checklist?.[doc.doc_key];
                        const badge = chk ? getChecklistStatusBadge(chk.status) : null;
                        return (
                          <div key={doc.id} className="inline-flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleViewDocument(doc)}
                              disabled={loadingPreviewId === doc.id}
                              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500 text-[11px] font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 transition"
                            >
                              {loadingPreviewId === doc.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <FileText className="w-3 h-3 text-blue-600 dark:text-emerald-400" />
                              )}
                              <span>{doc.original_name || doc.file_name || doc.doc_key}</span>
                              {badge && (
                                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${badge.className}`}>
                                  {badge.label}
                                </span>
                              )}
                            </button>
                            {chk?.note && (
                              <span className="text-[10px] text-amber-700 dark:text-amber-300">
                                ({chk.note})
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {req.status === 'query_required' && !awaitingAdminReview && (
                      <button
                        type="button"
                        onClick={() => {
                          setQueryTargetId(isQueryOpen ? null : req.id);
                          setQueryNote('');
                          setQueryDocs({});
                        }}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{isQueryOpen ? 'Close Response' : 'Respond to Query'}</span>
                      </button>
                    )}

                    {req.status === 'query_required' && awaitingAdminReview && (
                      <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                        Clarification queued for administrator review. Duplicate submissions are paused until reviewed.
                      </span>
                    )}
                  </div>

                  {/* Respond to Admin Query Drawer */}
                  {isQueryOpen && !awaitingAdminReview && (
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 space-y-3">
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                          Submit Clarification / Additional Document for Admin Review
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Your note and uploaded documents are delivered to our review team for follow-up processing.
                        </p>
                      </div>
                      <textarea
                        rows={3}
                        value={queryNote}
                        onChange={e => setQueryNote(e.target.value)}
                        placeholder="Provide the requested explanation or updated details..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                      />
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer w-fit">
                          {uploadingQueryDoc ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          <span>Attach Supporting File</span>
                          <input
                            type="file"
                            accept=".jpg,.jpeg,.png,.webp,.pdf"
                            className="sr-only"
                            disabled={uploadingQueryDoc}
                            onChange={e => {
                              const f = e.target.files?.[0] || null;
                              e.target.value = '';
                              void handleUploadQueryDoc(f);
                            }}
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => handleSubmitQueryInfo(req.id)}
                          disabled={submittingQuery || uploadingQueryDoc}
                          className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition"
                        >
                          {submittingQuery && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>Submit for Admin Review</span>
                        </button>
                      </div>

                      {Object.values(queryDocs).length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {Object.entries(queryDocs).map(([k, d]) => (
                            <span
                              key={k}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px]"
                            >
                              <FileCheck2 className="w-3 h-3" />
                              <span>{d.original_name || d.file_name || k}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Transaction PIN Modal */}
      <TransactionPinModal
        isOpen={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onSuccess={pin => {
          setPinModalOpen(false);
          void executeSubmit(pin);
        }}
        title={`Authorize ${mode} Modification`}
        description={`Enter your ${user?.pin_length || 4}-digit Transaction PIN to submit this manual request and debit ₦${finalCharge.toLocaleString('en-NG')}.`}
        amount={finalCharge}
      />

      {/* Protected Supporting Document Viewer Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate pr-4">
                {previewDoc.name}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewDoc.blobUrl}
                  download={previewDoc.name}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                >
                  Download
                </a>
                <button
                  type="button"
                  onClick={() => {
                    if (previewDoc.isTemporaryObjectUrl !== false) {
                      URL.revokeObjectURL(previewDoc.blobUrl);
                    }
                    setPreviewDoc(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 dark:bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              {isPdfDocument(previewDoc.mimeType, previewDoc.name) ? (
                <iframe
                  src={previewDoc.blobUrl}
                  title={previewDoc.name}
                  className="w-full h-[65vh] rounded-lg bg-white"
                />
              ) : (
                <img
                  src={previewDoc.blobUrl}
                  alt={previewDoc.name}
                  className="max-w-full max-h-[65vh] object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
