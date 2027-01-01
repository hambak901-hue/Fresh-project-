import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  FileText,
  Upload,
  Lock,
  Loader2,
  Download,
  Eye,
  X,
  Search,
  Send,
  UserCheck,
  AlertTriangle,
  Info,
  ArrowLeft,
  ArrowRight,
  Ban,
} from 'lucide-react';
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
import { ServiceSubmissionCallout } from './nin/ServiceSubmissionCallout';
import { NinValidationWorkspace } from './nin/NinValidationWorkspace';
import { ProtectedResultPhoto } from './nin/ProtectedResultPhoto';
import { IpeClearanceResultCard } from './nin/IpeClearanceResultCard';
import {
  TheGreenDomePersonalizationCard,
  isTheGreenDomePersonalizationReport,
} from './nin/TheGreenDomePersonalizationCard';
import { IdentitySlipModal } from './IdentitySlipModal';
import {
  TrackingLookupResultData,
  TrackingLookupResultModal,
} from './nin/TrackingLookupResultModal';
import { TransactionPinModal } from './TransactionPinModal';
import {
  AdditionalServiceCatalogItem,
  AdditionalServiceRequest,
  DocumentChecklistEntry,
  ModificationDocumentAttachment,
  ModificationFormField,
  UnverifiedServiceNotice,
} from '../../types';

interface AdditionalServicesSectionProps {
  initialServiceKey?: string;
  lockedServiceKey?: string;
  allowedServiceKeys?: string[];
  serviceTitleOverride?: string;
  onBackToHub?: () => void;
  onRequestUpdated?: () => void;
  onOpenHistoryTab?: () => void;
}

export function getAdditionalServiceStatusStyle(status: string): {
  label: string;
  badgeClass: string;
} {
  const st = String(status || 'pending').toLowerCase();
  switch (st) {
    case 'completed':
      return {
        label: 'Completed',
        badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'processing':
      return {
        label: 'Processing',
        badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
      };
    case 'under_review':
      return {
        label: 'Under Review',
        badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
      };
    case 'assigned':
      return {
        label: 'Assigned to Staff',
        badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
      };
    case 'query_required':
      return {
        label: 'Query / Correction Needed',
        badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    case 'refunded':
      return {
        label: 'Refunded',
        badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
      };
    case 'failed':
    case 'rejected':
      return {
        label: st === 'failed' ? 'Failed' : 'Rejected',
        badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    default:
      return {
        label: 'Pending',
        badgeClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
  }
}

export function getChecklistStatusBadge(status?: string): {
  label: string;
  className: string;
} {
  const st = String(status || 'pending').toLowerCase();
  if (st === 'verified') {
    return {
      label: 'Verified',
      className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (st === 'needs_reupload') {
    return {
      label: 'Needs Re-upload',
      className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    };
  }
  if (st === 'rejected') {
    return {
      label: 'Rejected',
      className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  }
  return {
    label: 'Pending Review',
    className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  };
}

function isFieldConditionMet(field: ModificationFormField, values: Record<string, any>): boolean {
  const cond = field.conditional_on;
  if (!cond || !cond.field || !Array.isArray(cond.values)) {
    return true;
  }
  const actual = String(values[cond.field] ?? '').trim();
  if (!actual) return false;
  return cond.values.map(v => String(v)).includes(actual);
}

const SECTION_TITLES: Record<string, { title: string; subtitle: string }> = {
  applicant: {
    title: '1. Applicant Biodata & Residential Address',
    subtitle: 'Enter the applicant details exactly as required on the NPC Birth Attestation record.',
  },
  father: {
    title: "2. Father's Details",
    subtitle: 'Provide father biodata, origin state/LGA, and residential address.',
  },
  mother: {
    title: "3. Mother's Details",
    subtitle: 'Provide mother biodata, origin state/LGA, and residential address.',
  },
};

const DEFAULT_2SV_CATEGORY_META: Record<
  string,
  {
    key: string;
    label: string;
    help_text: string;
    options: Array<{ value: string; label: string }>;
  }
> = {
  ipe_clearance: {
    key: 'sub_type',
    label: 'Clearance Category',
    help_text: 'Choose the category that matches your NIMC IPE issue.',
    options: [
      { value: 'normal', label: 'Normal IPE Clearance' },
      { value: 'nc_or_hit', label: 'No Record / Biometric Hit (NC or Hit)' },
      { value: 'block', label: 'Blocked / Suspended IPE' },
      { value: 'modification', label: 'Modification IPE' },
    ],
  },
  nin_validation: {
    key: 'sub_type',
    label: 'Validation Type',
    help_text: 'Select the specific NIMC validation channel required.',
    options: [
      { value: 'fast', label: 'Fast Validation' },
      { value: 'no_record', label: 'No Record Found' },
      { value: 'sim', label: 'SIM Validation' },
      { value: 'v.nin_validation', label: 'VNIN Validation' },
      { value: 'update_records', label: 'Update Records' },
      { value: 'bank_validation', label: 'Bank Validation' },
      { value: 'modification', label: 'Modification Validation' },
      { value: 'photo_error', label: 'Photograph Error' },
    ],
  },
  nin_personalization: {
    key: 'type',
    label: 'Personalisation Slip Type',
    help_text: 'Choose the output slip format returned directly by the provider (default: Standard Slip).',
    options: [
      { value: 'standard', label: 'Standard Slip' },
      { value: 'info', label: 'Information Slip' },
      { value: 'premium', label: 'Premium Slip' },
    ],
  },
  personalization: {
    key: 'type',
    label: 'Personalisation Slip Type',
    help_text: 'Choose the output slip format returned directly by the provider (default: Standard Slip).',
    options: [
      { value: 'standard', label: 'Standard Slip' },
      { value: 'info', label: 'Information Slip' },
      { value: 'premium', label: 'Premium Slip' },
    ],
  },
  nin_personalization_2: {
    key: 'type',
    label: 'Personalisation Slip Type',
    help_text: 'Choose the output slip format returned directly by the provider (default: Standard Slip).',
    options: [
      { value: 'standard', label: 'Standard Slip' },
      { value: 'info', label: 'Information Slip' },
      { value: 'premium', label: 'Premium Slip' },
    ],
  },
  personalization_2: {
    key: 'type',
    label: 'Personalisation Slip Type',
    help_text: 'Choose the output slip format returned directly by the provider (default: Standard Slip).',
    options: [
      { value: 'standard', label: 'Standard Slip' },
      { value: 'info', label: 'Information Slip' },
      { value: 'premium', label: 'Premium Slip' },
    ],
  },
  nin_express_personalization: {
    key: 'type',
    label: 'Official NIN Slip Format',
    help_text: 'Express personalisation runs on TheGreenDome, then generates your genuine original PDF slip via 2SureVerify (default: Standard Slip).',
    options: [
      { value: 'ninStandard', label: 'Standard Slip' },
      { value: 'ninRegular', label: 'Regular Slip' },
      { value: 'ninBasic', label: 'Basic Slip' },
      { value: 'ninPremium', label: 'Premium Slip' },
      { value: 'ninVnin', label: 'VNIN Slip' },
      { value: 'ninSpecial', label: 'Special Slip' },
    ],
  },
  express_personalization: {
    key: 'type',
    label: 'Official NIN Slip Format',
    help_text: 'Express personalisation runs on TheGreenDome, then generates your genuine original PDF slip via 2SureVerify (default: Standard Slip).',
    options: [
      { value: 'ninStandard', label: 'Standard Slip' },
      { value: 'ninRegular', label: 'Regular Slip' },
      { value: 'ninBasic', label: 'Basic Slip' },
      { value: 'ninPremium', label: 'Premium Slip' },
      { value: 'ninVnin', label: 'VNIN Slip' },
      { value: 'ninSpecial', label: 'Special Slip' },
    ],
  },
  expresspersonalization: {
    key: 'type',
    label: 'Official NIN Slip Format',
    help_text: 'Express personalisation runs on TheGreenDome, then generates your genuine original PDF slip via 2SureVerify (default: Standard Slip).',
    options: [
      { value: 'ninStandard', label: 'Standard Slip' },
      { value: 'ninRegular', label: 'Regular Slip' },
      { value: 'ninBasic', label: 'Basic Slip' },
      { value: 'ninPremium', label: 'Premium Slip' },
      { value: 'ninVnin', label: 'VNIN Slip' },
      { value: 'ninSpecial', label: 'Special Slip' },
    ],
  },
  modification_clearance: {
    key: 'modification_type',
    label: 'Modification Category',
    help_text: 'Select the modification type that was completed.',
    options: [
      { value: 'name', label: 'Name Correction' },
      { value: 'dob', label: 'Date of Birth Correction' },
      { value: 'phone', label: 'Phone Number Correction' },
      { value: 'address', label: 'Residential Address' },
      { value: 'gender', label: 'Gender Correction' },
      { value: 'over_age', label: 'Over-Age DOB Adjustment' },
      { value: 'dob_name', label: 'DOB & Name Combination' },
      { value: 'name_phone', label: 'Name & Phone Combination' },
    ],
  },
  nin_delinking: {
    key: 'sub_type',
    label: 'Service Mode',
    help_text: 'Choose between retrieving the linked email or delinking and replacing it.',
    options: [
      { value: 'email_retrieval', label: 'Email Retrieval Only' },
      { value: 'delinking', label: 'Delink & Link New Email' },
    ],
  },
};

export const AdditionalServicesSection: React.FC<AdditionalServicesSectionProps> = ({
  initialServiceKey,
  lockedServiceKey,
  allowedServiceKeys,
  serviceTitleOverride,
  onBackToHub,
  onRequestUpdated,
  onOpenHistoryTab,
}) => {
  const { user, refreshUser, openPinSetupModal } = useAuth();
  const opsCtx = useAdminOpsWorkbench();
  const isAdminOps = Boolean(opsCtx?.active);
  const walletBalance = isAdminOps ? Number(opsCtx?.opsBalance ?? 0) : Number(user?.wallet_balance ?? 0);
  const [selectedProviderByService, setSelectedProviderByService] = useState<Record<string, string>>({});

  const scopedKeys = useMemo(() => {
    if (lockedServiceKey) return [lockedServiceKey];
    if (allowedServiceKeys && allowedServiceKeys.length > 0) return allowedServiceKeys;
    return null;
  }, [lockedServiceKey, allowedServiceKeys]);

  const isDedicatedMode = Boolean(scopedKeys && scopedKeys.length > 0);
  const preferredInitialKey = lockedServiceKey || allowedServiceKeys?.[0] || initialServiceKey || '';

  const [services, setServices] = useState<AdditionalServiceCatalogItem[]>([]);
  const [unverifiedServices, setUnverifiedServices] = useState<UnverifiedServiceNotice[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string>(preferredInitialKey);
  const [filterByActiveService, setFilterByActiveService] = useState<boolean>(isDedicatedMode);

  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [uploadedDocs, setUploadedDocs] = useState<Record<string, ModificationDocumentAttachment>>({});
  const [uploadingDocKey, setUploadingDocKey] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [nonRefundableAck, setNonRefundableAck] = useState(false);

  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const addSvcIdemp = useIdempotentOperation('ADD');
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // History / Tracker state
  const [requests, setRequests] = useState<AdditionalServiceRequest[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [retryingSlipId, setRetryingSlipId] = useState<string | null>(null);
  const [batchPolling, setBatchPolling] = useState(false);

  // IPE Clearance Manual Check state (owner/admin scoped, non-billable live check)
  const [ipeManualTracking, setIpeManualTracking] = useState('');
  const [ipeManualBusy, setIpeManualBusy] = useState(false);
  const [ipeManualError, setIpeManualError] = useState<string | null>(null);
  const [ipeManualMatchedId, setIpeManualMatchedId] = useState<string | null>(null);

  // Detail & Clarification Drawer/Modal
  const [detailReq, setDetailReq] = useState<AdditionalServiceRequest | null>(null);
  const [infoNote, setInfoNote] = useState('');
  const [infoDocs, setInfoDocs] = useState<Record<string, ModificationDocumentAttachment>>({});
  const [uploadingInfoDoc, setUploadingInfoDoc] = useState(false);
  const [submittingInfo, setSubmittingInfo] = useState(false);

  // Protected Result Preview
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string>('');
  const [previewMimeType, setPreviewMimeType] = useState<string>('application/pdf');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [slipModalRecord, setSlipModalRecord] = useState<Record<string, any> | null>(null);

  // Unified Tracking Manual Check + TheGreenDome-style Result Popup Modal
  const [trackingManualInput, setTrackingManualInput] = useState('');
  const [trackingManualBusy, setTrackingManualBusy] = useState(false);
  const [trackingManualError, setTrackingManualError] = useState<string | null>(null);
  const [trackingMatchedReq, setTrackingMatchedReq] = useState<AdditionalServiceRequest | null>(null);
  const [lookupModalOpen, setLookupModalOpen] = useState(false);
  const [lookupModalData, setLookupModalData] = useState<TrackingLookupResultData | null>(null);
  const [lookupModalReq, setLookupModalReq] = useState<AdditionalServiceRequest | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const res = await api.getAdditionalServicesCatalog();
      const list = Array.isArray(res.services) ? res.services : [];
      setServices(list);
      setUnverifiedServices(Array.isArray(res.unverified_services) ? res.unverified_services : []);
      if (list.length > 0) {
        setSelectedKey(prev => {
          if (lockedServiceKey && list.some(s => s.service_key === lockedServiceKey)) {
            return lockedServiceKey;
          }
          if (allowedServiceKeys && allowedServiceKeys.length > 0) {
            if (prev && allowedServiceKeys.includes(prev) && list.some(s => s.service_key === prev)) {
              return prev;
            }
            const firstMatch = list.find(s => allowedServiceKeys.includes(s.service_key));
            if (firstMatch) return firstMatch.service_key;
          }
          if (initialServiceKey && list.some(s => s.service_key === initialServiceKey)) {
            return initialServiceKey;
          }
          if (prev && list.some(s => s.service_key === prev)) {
            return prev;
          }
          return list[0].service_key;
        });
      }
    } catch (e: any) {
      setServices([]);
      setError(e?.message || 'Unable to load clearance & additional services catalog.');
    } finally {
      setLoadingCatalog(false);
    }
  }, [initialServiceKey, lockedServiceKey, allowedServiceKeys]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await api.getAdditionalServiceHistory({ limit: 250 });
      setRequests(Array.isArray(res.requests) ? res.requests : []);
    } catch {
      // Keep quiet on passive refresh
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    void loadHistory();
  }, [loadCatalog, loadHistory]);

  useEffect(() => {
    setFilterByActiveService(isDedicatedMode);
    if (lockedServiceKey) {
      setSelectedKey(lockedServiceKey);
    } else if (allowedServiceKeys && allowedServiceKeys.length > 0) {
      setSelectedKey(prev => (prev && allowedServiceKeys.includes(prev) ? prev : allowedServiceKeys[0]));
    } else if (initialServiceKey) {
      setSelectedKey(initialServiceKey);
    }
  }, [isDedicatedMode, lockedServiceKey, allowedServiceKeys, initialServiceKey]);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        try {
          URL.revokeObjectURL(previewBlobUrl);
        } catch {
        }
      }
    };
  }, [previewBlobUrl]);

  const visibleCatalogServices = useMemo(() => {
    if (!scopedKeys) return services;
    return services.filter(s => scopedKeys.includes(s.service_key));
  }, [services, scopedKeys]);

  const selectedService = useMemo(() => {
    if (visibleCatalogServices.length === 0) {
      return null;
    }
    return visibleCatalogServices.find(s => s.service_key === selectedKey) || visibleCatalogServices[0] || null;
  }, [visibleCatalogServices, selectedKey]);

  const getAddProviderOption = (srv: AdditionalServiceCatalogItem | null | undefined) => {
    if (!isAdminOps || !srv) return null;
    const opts = srv.provider_options || [];
    if (opts.length === 0) return null;
    const chosenId = selectedProviderByService[srv.service_key] || srv.selected_provider_id || srv.provider_id;
    return opts.find(o => o.provider_id === chosenId) || opts.find(o => o.is_default) || opts[0] || null;
  };

  const selectedProviderOption = useMemo(
    () => getAddProviderOption(selectedService),
    [isAdminOps, selectedService, selectedProviderByService]
  );

  const selectedProviderId = isAdminOps
    ? selectedProviderOption?.provider_id ||
      selectedService?.selected_provider_id ||
      selectedService?.provider_id ||
      undefined
    : undefined;

  const effectiveProviderIdLower = String(
    (isAdminOps ? selectedProviderId : selectedService?.provider_id) || ''
  ).toLowerCase();

  const is2svOnlySubtypeKey = Boolean(
    selectedService && ['ipe_clearance', 'nin_validation'].includes(selectedService.service_key)
  );
  const isSlipTierService = Boolean(
    selectedService &&
      [
        'nin_personalization',
        'personalization',
        'nin_personalization_2',
        'personalization_2',
        'nin_express_personalization',
        'express_personalization',
        'expresspersonalization',
      ].includes(selectedService.service_key)
  );

  const supportsSubtypes = useMemo(() => {
    if (!selectedService) return false;
    if (isAdminOps && selectedProviderOption) {
      if (selectedProviderOption.supports_subtypes !== undefined) {
        return Boolean(selectedProviderOption.supports_subtypes);
      }
      if (Array.isArray(selectedProviderOption.subtypes)) {
        return selectedProviderOption.subtypes.length > 0;
      }
      return (
        String(selectedProviderOption.provider_id || '').toLowerCase() === '2sureverify' &&
        Boolean(DEFAULT_2SV_CATEGORY_META[selectedService.service_key])
      );
    }
    if (isSlipTierService) {
      if (selectedService.supports_slip_type !== undefined) {
        return Boolean(selectedService.supports_slip_type);
      }
      return effectiveProviderIdLower === '2sureverify';
    }
    if (selectedService.supports_subtypes !== undefined) {
      return Boolean(selectedService.supports_subtypes);
    }
    return (
      String(selectedService.provider_id || '').toLowerCase() === '2sureverify' &&
      Boolean(DEFAULT_2SV_CATEGORY_META[selectedService.service_key])
    );
  }, [selectedService, isSlipTierService, isAdminOps, selectedProviderOption, effectiveProviderIdLower]);

  const supportsSlipType = useMemo(() => {
    if (!isSlipTierService) return false;
    const isExpressSvc = Boolean(
      selectedService &&
        ['nin_express_personalization', 'express_personalization', 'expresspersonalization'].includes(
          selectedService.service_key
        )
    );
    if (isAdminOps && selectedProviderOption?.supports_subtypes !== undefined) {
      return Boolean(selectedProviderOption.supports_subtypes);
    }
    if (!isAdminOps && selectedService?.supports_slip_type !== undefined) {
      return Boolean(selectedService.supports_slip_type);
    }
    if (effectiveProviderIdLower === 'thegreendome' && !isExpressSvc) return false;
    if (!isAdminOps && selectedService?.supports_subtypes !== undefined) {
      return Boolean(selectedService.supports_subtypes);
    }
    return effectiveProviderIdLower === '2sureverify' || isExpressSvc;
  }, [isSlipTierService, isAdminOps, selectedProviderOption, selectedService, effectiveProviderIdLower]);

  const activeSubtypeOptions = useMemo<
    Array<{
      key: string;
      label?: string;
      description?: string;
      total_charge?: number | null;
      price?: number | null;
      provider_cost?: number | null;
    }>
  >(() => {
    if (!selectedService) return [];
    const list = isAdminOps
      ? selectedProviderOption?.subtypes
      : selectedService.subtype_options;
    if (supportsSubtypes && Array.isArray(list) && list.length > 0) {
      return list;
    }
    if (supportsSubtypes && DEFAULT_2SV_CATEGORY_META[selectedService.service_key]) {
      return DEFAULT_2SV_CATEGORY_META[selectedService.service_key].options.map(o => ({
        key: o.value,
        label: o.label,
      }));
    }
    return [];
  }, [supportsSubtypes, selectedService, isAdminOps, selectedProviderOption]);

  const getEffectiveAdditionalCharge = (srv: AdditionalServiceCatalogItem | null | undefined): number => {
    if (!srv) return 0;
    if (supportsSubtypes && activeSubtypeOptions.length > 0 && formValues.sub_type) {
      const matched = activeSubtypeOptions.find(s => s.key === formValues.sub_type);
      const subPrice = matched?.total_charge ?? matched?.price ?? matched?.provider_cost;
      if (subPrice !== null && subPrice !== undefined && Number(subPrice) > 0) {
        return Number(subPrice);
      }
    }
    if (isAdminOps) {
      const opt = getAddProviderOption(srv);
      if (opt) {
        return Number(opt.price ?? opt.total_charge ?? opt.provider_cost ?? 0);
      }
    }
    return Number(srv.selling_price ?? srv.price ?? 0);
  };

  const effectiveCharge = useMemo(
    () => getEffectiveAdditionalCharge(selectedService),
    [selectedService, isAdminOps, selectedProviderByService, supportsSubtypes, activeSubtypeOptions, formValues.sub_type]
  );

  const isBatchTrackingService = Boolean(
    selectedService &&
      [
        'ipe_clearance',
        'nin_personalization',
        'nin_personalization_2',
        'nin_express_personalization',
        'express_personalization',
        'personalization',
        'personalization_2',
      ].includes(selectedService.service_key)
  );
  const trackingFieldKey = useMemo(() => {
    if (!selectedService) return 'tracking_id';
    if (selectedService.service_key === 'ipe_clearance') {
      const provLower = String(
        (isAdminOps ? selectedProviderId : selectedService.provider_id) || ''
      ).toLowerCase();
      if (provLower === 'thegreendome' || !supportsSubtypes) {
        return 'tracking_id';
      }
      return 'ticket_id';
    }
    return 'tracking_id';
  }, [selectedService, isAdminOps, selectedProviderId, supportsSubtypes]);

  const trackingMinLen = Math.max(1, Number(selectedService?.tracking_id_min_length ?? (effectiveProviderIdLower === 'thegreendome' ? 5 : 1)));
  const trackingMaxLen = Math.max(trackingMinLen, Number(selectedService?.tracking_id_max_length ?? 60));

  const parsedTrackingBatch = useMemo(() => {
    if (!isBatchTrackingService) {
      return { validIds: [] as string[], duplicatesIgnored: 0, invalidTokens: [] as string[], exceedsMax: false, hasInput: false };
    }
    const rawText = String(formValues[trackingFieldKey] ?? '');
    const tokens = rawText
      .split(/[\s,;]+/)
      .map(t => t.trim())
      .filter(Boolean);
    const seen = new Set<string>();
    const validIds: string[] = [];
    let duplicatesIgnored = 0;
    const invalidTokens: string[] = [];
    const trkRegex = new RegExp(`^[A-Za-z0-9\\-_]{${trackingMinLen},${trackingMaxLen}}$`);

    for (const tok of tokens) {
      const clean = tok.replace(/\s+/g, '');
      if (!clean) continue;
      if (trkRegex.test(clean)) {
        const upper = clean.toUpperCase();
        if (seen.has(upper)) {
          duplicatesIgnored++;
        } else {
          seen.add(upper);
          validIds.push(upper);
        }
      } else {
        invalidTokens.push(tok.slice(0, 24));
      }
    }

    return {
      validIds,
      duplicatesIgnored,
      invalidTokens,
      exceedsMax: validIds.length > 100,
      hasInput: tokens.length > 0,
    };
  }, [isBatchTrackingService, formValues, trackingFieldKey]);

  const trackingBillableCount = isBatchTrackingService
    ? (parsedTrackingBatch.validIds.length > 0 ? parsedTrackingBatch.validIds.length : 1)
    : 1;
  const totalSubmissionDebit = isBatchTrackingService
    ? Number((effectiveCharge * (parsedTrackingBatch.validIds.length > 0 ? parsedTrackingBatch.validIds.length : 0)).toFixed(2))
    : effectiveCharge;
  const displaySubmissionCharge = isBatchTrackingService
    ? (parsedTrackingBatch.validIds.length > 0 ? totalSubmissionDebit : effectiveCharge)
    : effectiveCharge;

  const isTgdDirectWallet = isAdminOps && effectiveProviderIdLower === 'thegreendome';
  const tgdWallet = opsCtx?.theGreenDomeWallet;
  const tgdUnavailable = isTgdDirectWallet && (!tgdWallet || !tgdWallet.reachable || tgdWallet.balance === null);
  const activeWalletBalance = isTgdDirectWallet ? Number(tgdWallet?.balance ?? 0) : walletBalance;

  const refreshActiveWallet = (nextBalance?: number | null) => {
    if (isAdminOps) {
      if (isTgdDirectWallet) {
        void opsCtx?.refreshTheGreenDomeWallet?.();
      } else {
        opsCtx?.refreshOpsWallet(typeof nextBalance === 'number' ? nextBalance : undefined);
      }
      return Promise.resolve();
    }
    return refreshUser();
  };

  // Reset form fields when the selected service changes
  useEffect(() => {
    if (!selectedService) return;
    setFormValues(() => {
      const next: Record<string, any> = {};
      for (const f of selectedService.form_schema || []) {
        if (f.key === 'sub_type' && is2svOnlySubtypeKey && !supportsSubtypes) continue;
        if (f.key === 'type' && isSlipTierService && !supportsSlipType) continue;
        if (f.type === 'select' && f.options && f.options.length > 0) {
          next[f.key] = f.options[0].value;
        }
      }
      const catMeta = DEFAULT_2SV_CATEGORY_META[selectedService.service_key];
      if (catMeta && ((is2svOnlySubtypeKey && supportsSubtypes) || (isSlipTierService && supportsSlipType))) {
        const defaultVal = activeSubtypeOptions[0]?.key || catMeta.options[0]?.value;
        if (defaultVal && !next[catMeta.key]) {
          next[catMeta.key] = defaultVal;
        }
      }
      return next;
    });
    setUploadedDocs({});
    setConsentChecked(false);
    setNonRefundableAck(false);
    setError(null);
    setSuccessMsg(null);
    addSvcIdemp.retireKey();
  }, [selectedService?.service_key]);

  // Preserve typed values and sync provider-specific category fields when switching provider
  useEffect(() => {
    if (!selectedService) return;
    const catMeta = DEFAULT_2SV_CATEGORY_META[selectedService.service_key];
    setFormValues(prev => {
      const next: Record<string, any> = { ...prev };
      if (selectedService.service_key === 'ipe_clearance') {
        const carried = String(prev.ticket_id ?? prev.tracking_id ?? '');
        if (carried && !next[trackingFieldKey]) {
          next[trackingFieldKey] = carried;
        }
      }
      if (catMeta) {
        if ((is2svOnlySubtypeKey && supportsSubtypes) || (isSlipTierService && supportsSlipType)) {
          const validKeys =
            activeSubtypeOptions.length > 0
              ? activeSubtypeOptions.map(o => o.key)
              : catMeta.options.map(o => o.value);
          if (!next[catMeta.key] || !validKeys.includes(String(next[catMeta.key]))) {
            next[catMeta.key] = validKeys[0] || '';
          }
        } else if (is2svOnlySubtypeKey && !supportsSubtypes) {
          delete next.sub_type;
        } else if (isSlipTierService && !supportsSlipType) {
          delete next.type;
        }
      }
      return next;
    });
    addSvcIdemp.retireKey();
  }, [selectedProviderId, supportsSubtypes, supportsSlipType, trackingFieldKey]);

  const visibleFields = useMemo(() => {
    if (!selectedService) return [];
    const sk = selectedService.service_key;
    const catMeta = DEFAULT_2SV_CATEGORY_META[sk];
    let schema = (selectedService.form_schema || []).filter(f => {
      if (f.key === 'sub_type' && is2svOnlySubtypeKey && !supportsSubtypes) return false;
      if (f.key === 'type' && isSlipTierService && !supportsSlipType) return false;
      return isFieldConditionMet(f, formValues);
    });

    if (sk === 'ipe_clearance') {
      schema = schema.map(f => {
        if (f.key === 'ticket_id' || f.key === 'tracking_id') {
          return trackingFieldKey === 'tracking_id'
            ? {
                ...f,
                key: 'tracking_id',
                label: 'NIMC Tracking ID',
                placeholder: 'Enter 15-character NIMC Tracking ID',
              }
            : {
                ...f,
                key: 'ticket_id',
                label: 'IPE Ticket ID',
                placeholder: 'Enter 15-character NIMC Tracking / Ticket ID',
              };
        }
        return f;
      });
    }

    if (catMeta) {
      const shouldShowCat =
        (is2svOnlySubtypeKey && supportsSubtypes) ||
        (isSlipTierService && supportsSlipType) ||
        (!is2svOnlySubtypeKey && !isSlipTierService);

      if (shouldShowCat) {
        const optionSource =
          activeSubtypeOptions.length > 0
            ? activeSubtypeOptions.map(st => {
                const subPrice = (st as any).total_charge ?? (st as any).price ?? (st as any).provider_cost;
                return {
                  value: st.key,
                  label:
                    subPrice !== null && subPrice !== undefined && Number(subPrice) > 0 && is2svOnlySubtypeKey
                      ? `${st.label || st.key} (₦${Number(subPrice).toLocaleString('en-NG')})`
                      : st.label || st.key,
                };
              })
            : catMeta.options;

        const existingIdx = schema.findIndex(f => f.key === catMeta.key);
        if (existingIdx >= 0) {
          schema = schema.map((f, idx) =>
            idx === existingIdx
              ? {
                  ...f,
                  options: f.options && f.options.length > 0 && activeSubtypeOptions.length === 0 ? f.options : optionSource,
                }
              : f
          );
        } else {
          const synthesized: ModificationFormField = {
            key: catMeta.key,
            provider_param: catMeta.key,
            label: catMeta.label,
            type: 'select',
            required: true,
            help_text: catMeta.help_text,
            options: optionSource,
          };
          schema = [...schema, synthesized];
        }
      }
    }

    return schema;
  }, [
    selectedService,
    formValues,
    supportsSubtypes,
    supportsSlipType,
    is2svOnlySubtypeKey,
    isSlipTierService,
    trackingFieldKey,
    activeSubtypeOptions,
  ]);

  const groupedFieldSections = useMemo(() => {
    const hasSections = visibleFields.some(f => Boolean(f.section));
    if (!hasSections) return null;
    const order: string[] = [];
    const map: Record<string, ModificationFormField[]> = {};
    for (const f of visibleFields) {
      const sec = f.section || 'other';
      if (!map[sec]) {
        map[sec] = [];
        order.push(sec);
      }
      map[sec].push(f);
    }
    return order.map(sec => ({
      key: sec,
      meta: SECTION_TITLES[sec] || { title: sec.replace(/_/g, ' '), subtitle: '' },
      fields: map[sec],
    }));
  }, [visibleFields]);

  const handleFieldChange = (key: string, val: any) => {
    setFormValues(prev => ({ ...prev, [key]: val }));
    setError(null);
  };

  const handleUploadDoc = async (docKey: string, file?: File | null) => {
    if (!file || !selectedService) return;
    setUploadingDocKey(docKey);
    setError(null);
    try {
      const res = await api.uploadAdditionalServiceDocument(file, docKey, selectedService.service_key);
      if (res.document) {
        setUploadedDocs(prev => ({ ...prev, [docKey]: res.document }));
      }
    } catch (e: any) {
      setError(e?.message || 'Document upload failed.');
    } finally {
      setUploadingDocKey(null);
    }
  };

  const validateBeforeSubmit = (): string | null => {
    if (!selectedService) return 'Please select a service.';
    if (isBatchTrackingService) {
      if (parsedTrackingBatch.validIds.length === 0) {
        return `Enter at least one valid NIMC Tracking / Ticket ID (${trackingMinLen}–${trackingMaxLen} alphanumeric characters).`;
      }
      if (parsedTrackingBatch.exceedsMax) {
        return `Maximum 100 unique tracking IDs allowed per batch. You entered ${parsedTrackingBatch.validIds.length}.`;
      }
    }
    for (const f of visibleFields) {
      if (isBatchTrackingService && f.key === trackingFieldKey) continue;
      const v = String(formValues[f.key] ?? '').trim();
      if (f.required && !v) {
        return `Please fill in ${f.label}.`;
      }
      if (f.maxLength && v.length > f.maxLength) {
        return `${f.label} cannot exceed ${f.maxLength} characters.`;
      }
      if (f.type === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        return `Please enter a valid ${f.label}.`;
      }
    }
    for (const d of selectedService.required_documents || []) {
      if (d.required && !uploadedDocs[d.key]?.id) {
        return `Please upload ${d.label}.`;
      }
    }
    if (!consentChecked) {
      return 'Please confirm authorization consent before submitting.';
    }
    if (!selectedService.is_refundable && !nonRefundableAck) {
      return 'Please acknowledge the Non-Refundable policy for this service before proceeding.';
    }
    if (isAdminOps) {
      if (selectedProviderOption && !selectedProviderOption.executable) {
        return selectedProviderOption.unavailable_reason || 'Selected provider route is not configured for Admin Operations.';
      }
      if (selectedService.cost_configured === false || effectiveCharge <= 0) {
        return selectedService.cost_error || 'Verified provider API cost is not configured for this service.';
      }
    }
    if (isTgdDirectWallet) {
      if (tgdUnavailable) {
        return `TheGreenDome live wallet balance is unavailable${tgdWallet?.error ? ` (${tgdWallet.error})` : ''}. Request blocked — your HAMBAK Operations Wallet will NOT be charged.`;
      }
      if (activeWalletBalance < displaySubmissionCharge) {
        return `Insufficient TheGreenDome account balance (₦${activeWalletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })} available, ₦${displaySubmissionCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })} required${trackingBillableCount > 1 ? ` for ${trackingBillableCount} tracking IDs` : ''}). Please fund your TheGreenDome account directly. HAMBAK Operations Wallet will NOT be charged.`;
      }
    } else if (walletBalance < displaySubmissionCharge) {
      return `Insufficient wallet balance (₦${walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}). Required${trackingBillableCount > 1 ? ` for ${trackingBillableCount} tracking IDs` : ''}: ₦${displaySubmissionCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}.`;
    }
    return null;
  };

  const handleOpenSubmitModal = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const err = validateBeforeSubmit();
    if (err) {
      setError(err);
      return;
    }
    if (!user?.has_transaction_pin) {
      openPinSetupModal();
      return;
    }
    setPinModalOpen(true);
  };

  const handleConfirmSubmit = async (verifiedPin?: string) => {
    if (!selectedService) return;
    const cleanPin = String(verifiedPin || '').trim();
    if (!cleanPin) {
      setError('Please enter your transaction PIN.');
      return;
    }
    if (!addSvcIdemp.tryEnterFlight()) return;
    setSubmitting(true);
    setError(null);

    const docIds: Record<string, string> = {};
    const supportingDocs: Array<{ id: string; doc_key: string }> = [];
    Object.entries(uploadedDocs).forEach(([dk, doc]) => {
      if (doc?.id) {
        docIds[dk] = doc.id;
        supportingDocs.push({ id: doc.id, doc_key: dk });
      }
    });

    const cleanFields: Record<string, any> = {};
    visibleFields.forEach(f => {
      const val = formValues[f.key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        cleanFields[f.key] = String(val).trim();
      }
    });

    const isMultiTrackingSubmit = isBatchTrackingService && parsedTrackingBatch.validIds.length > 1;
    if (isBatchTrackingService && parsedTrackingBatch.validIds.length === 1) {
      cleanFields[trackingFieldKey] = parsedTrackingBatch.validIds[0];
    }

    const opSig = buildOperationSignature([
      isMultiTrackingSubmit ? 'submitBatchAdditionalService' : 'submitAdditionalService',
      user?.id || '',
      selectedService.service_key,
      selectedProviderId || '',
      effectiveCharge,
      isMultiTrackingSubmit ? parsedTrackingBatch.validIds : cleanFields,
      cleanFields.sub_type || '',
      cleanFields.type || '',
      docIds,
    ]);
    const idempotencyKey = addSvcIdemp.acquireKey(opSig, isMultiTrackingSubmit ? 'TRKB' : 'ADD');

    try {
      if (isMultiTrackingSubmit) {
        const res = await api.submitBatchAdditionalService({
          service_key: selectedService.service_key as any,
          tracking_ids_text: String(formValues[trackingFieldKey] ?? ''),
          tracking_ids: parsedTrackingBatch.validIds,
          ...(selectedService.service_key === 'ipe_clearance' && supportsSubtypes
            ? { sub_type: cleanFields.sub_type || 'normal' }
            : {}),
          ...(isSlipTierService && supportsSlipType
            ? { type: cleanFields.type || selectedService.default_slip_type || 'standard' }
            : {}),
          ...(isAdminOps && selectedProviderId ? { provider_id: selectedProviderId } : {}),
          consent: consentChecked,
          pin: cleanPin,
          idempotency_key: idempotencyKey,
        });

        addSvcIdemp.retireKey(opSig);
        setPinModalOpen(false);
        const summaryParts = [
          res.message || `Submitted ${res.accepted_count} of ${res.submitted_count} tracking ID(s).`,
        ];
        if (res.failed_refunded_count > 0) {
          summaryParts.push(
            `${res.failed_refunded_count} could not be accepted upstream and were automatically refunded (₦${Number(
              res.refunded_amount || 0
            ).toLocaleString('en-NG', { minimumFractionDigits: 2 })}).`
          );
        }
        setSuccessMsg(summaryParts.join(' '));
        if (res.accepted_count > 0) {
          setFormValues(prev => {
            const reset: Record<string, any> = {};
            for (const f of selectedService.form_schema || []) {
              if (f.type === 'select' && f.options && f.options.length > 0) {
                reset[f.key] = prev[f.key] || f.options[0].value;
              }
            }
            return reset;
          });
          setUploadedDocs({});
          setConsentChecked(false);
          setNonRefundableAck(false);
        }
        const nextBal = (res as any).balance_after ?? (res as any).newBalance;
        await Promise.all([loadHistory(), refreshActiveWallet(nextBal)]);
        if (onRequestUpdated) onRequestUpdated();
      } else {
        const res = await api.submitAdditionalServiceRequest({
          service_key: selectedService.service_key,
          ...(isAdminOps && selectedProviderId ? { provider_id: selectedProviderId } : {}),
          fields: cleanFields,
          document_ids: docIds,
          supporting_documents: supportingDocs,
          consent: consentChecked,
          pin: cleanPin,
          idempotency_key: idempotencyKey,
        });

        addSvcIdemp.retireKey(opSig);
        setPinModalOpen(false);
        setSuccessMsg(res.message || `Submitted ${res.request?.request_number || ''} successfully.`);
        setFormValues(prev => {
          const reset: Record<string, any> = {};
          for (const f of selectedService.form_schema || []) {
            if (f.type === 'select' && f.options && f.options.length > 0) {
              reset[f.key] = prev[f.key] || f.options[0].value;
            }
          }
          return reset;
        });
        setUploadedDocs({});
        setConsentChecked(false);
        setNonRefundableAck(false);
        const nextBal = (res as any).balance_after ?? (res as any).newBalance;
        await Promise.all([loadHistory(), refreshActiveWallet(nextBal)]);
        if (onRequestUpdated) onRequestUpdated();
        if (res.request) {
          setDetailReq(res.request);
        }
      }
    } catch (e: any) {
      setPinModalOpen(false);
      if (isUncertainNetworkOutcome(e)) {
        try {
          const hist = await api.getAdditionalServiceHistory({
            service_key: selectedService.service_key,
            limit: 15,
          });
          if (hist?.success && Array.isArray(hist.requests)) {
            setRequests(hist.requests);
            const matched = hist.requests.find(
              (r: any) => r?.idempotency_key === idempotencyKey || r?.submitted_fields?.batch_idempotency_key === idempotencyKey
            );
            if (matched) {
              addSvcIdemp.retireKey(opSig);
              setSuccessMsg(
                `Connection interrupted, but your request (${matched.request_number}) was received safely without a duplicate charge.`
              );
              setDetailReq(matched);
              void refreshActiveWallet();
              if (onRequestUpdated) onRequestUpdated();
              return;
            }
          }
        } catch {
        }
        setError(
          e?.message ||
            'Connection timed out during submission. Your safety key is preserved so you can retry safely without duplicate charges.'
        );
      } else {
        if (isTerminalRejectionError(e)) {
          addSvcIdemp.retireKey(opSig);
        }
        setError(e?.message || 'Submission failed. Please check your details and try again.');
      }
    } finally {
      addSvcIdemp.leaveFlight();
      setSubmitting(false);
    }
  };

  const handlePollStatus = async (req: AdditionalServiceRequest) => {
    setPollingId(req.id);
    setError(null);
    try {
      const res = await api.pollAdditionalServiceStatus(req.id);
      if (res.request) {
        setRequests(prev => prev.map(r => (r.id === res.request.id ? res.request : r)));
        if (detailReq?.id === res.request.id) {
          setDetailReq(res.request);
        }
        if (res.refund?.refunded) {
          await refreshActiveWallet();
        }
      }
      setSuccessMsg(res.message || 'Status refreshed.');
      if (onRequestUpdated) onRequestUpdated();
    } catch (e: any) {
      setError(e?.message || 'Unable to poll live status right now.');
    } finally {
      setPollingId(null);
    }
  };

  const handleRetryExpressSlip = async (req: AdditionalServiceRequest) => {
    setRetryingSlipId(req.id);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.retryExpressSlip(req.id);
      if (res.request) {
        setRequests(prev => prev.map(r => (r.id === res.request.id ? res.request : r)));
        if (detailReq?.id === res.request.id) {
          setDetailReq(res.request);
        }
        if (trackingMatchedReq?.id === res.request.id) {
          setTrackingMatchedReq(res.request);
        }
      }
      if (res.slip_result?.ok) {
        setSuccessMsg(res.message || 'Official provider slip generated successfully.');
      } else {
        setError(res.message || res.slip_result?.error || 'Could not generate official provider slip right now.');
      }
      if (onRequestUpdated) onRequestUpdated();
    } catch (e: any) {
      setError(e?.message || 'Unable to retry official slip generation right now.');
    } finally {
      setRetryingSlipId(null);
    }
  };

  const handlePreviewPdf = async (
    req: AdditionalServiceRequest,
    docMeta?: AdditionalServiceRequest['result_document']
  ) => {
    const targetDoc = docMeta || req.result_document;
    const url =
      targetDoc?.preview_url ||
      targetDoc?.file_url ||
      `/api/additional-services/${encodeURIComponent(req.id)}/result-document`;
    setLoadingPreview(true);
    setError(null);
    try {
      const blobUrl = await api.fetchProtectedDocumentBlob(url);
      if (previewBlobUrl) {
        try {
          URL.revokeObjectURL(previewBlobUrl);
        } catch {
        }
      }
      setPreviewBlobUrl(blobUrl);
      setPreviewMimeType(targetDoc?.mime_type || 'application/pdf');
      const labelSuffix = docMeta && docMeta.id !== req.result_document?.id ? ` (${docMeta.source_label || 'Slip'})` : '';
      setPreviewTitle(`${req.service_name} — ${req.request_number}${labelSuffix}`);
    } catch (e: any) {
      setError(e?.message || 'Unable to load result document preview.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadPdf = async (
    req: AdditionalServiceRequest,
    docMeta?: AdditionalServiceRequest['result_document'],
    dlKeySuffix: string = 'primary'
  ) => {
    const targetDoc = docMeta || req.result_document;
    const url =
      targetDoc?.download_url ||
      (targetDoc?.file_url
        ? `${targetDoc.file_url}${targetDoc.file_url.includes('?') ? '&' : '?'}download=1`
        : `/api/additional-services/${encodeURIComponent(req.id)}/result-document?download=1`);
    setDownloadingId(`${req.id}_${dlKeySuffix}`);
    setError(null);
    try {
      const fname = fallbackResultFilename(
        `${req.request_number}_${dlKeySuffix}`,
        targetDoc?.mime_type,
        targetDoc?.original_name
      );
      await api.downloadProtectedFile(url, fname);
    } catch (e: any) {
      setError(e?.message || 'Unable to download result document.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleUploadClarificationDoc = async (file?: File | null) => {
    if (!file || !detailReq) return;
    setUploadingInfoDoc(true);
    try {
      const res = await api.uploadAdditionalServiceDocument(file, 'query_response', detailReq.service_key);
      if (res.document) {
        setInfoDocs(prev => ({ ...prev, [res.document.id]: res.document }));
      }
    } catch (e: any) {
      setError(e?.message || 'Clarification file upload failed.');
    } finally {
      setUploadingInfoDoc(false);
    }
  };

  const handleSubmitClarification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailReq) return;
    const docIds: Record<string, string> = {};
    Object.values(infoDocs).forEach((d, i) => {
      docIds[`query_doc_${i + 1}`] = d.id;
    });
    if (!infoNote.trim() && Object.keys(docIds).length === 0) {
      setError('Please enter a clarification note or attach a document.');
      return;
    }
    setSubmittingInfo(true);
    setError(null);
    try {
      const res = await api.submitAdditionalServiceInfo(detailReq.id, {
        note: infoNote.trim(),
        document_ids: docIds,
      });
      if (res.request) {
        setDetailReq(res.request);
        setRequests(prev => prev.map(r => (r.id === res.request.id ? res.request : r)));
      }
      setInfoNote('');
      setInfoDocs({});
      setSuccessMsg(res.message || 'Clarification submitted for administrator review.');
      if (onRequestUpdated) onRequestUpdated();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit clarification.');
    } finally {
      setSubmittingInfo(false);
    }
  };

  const filteredRequests = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return requests.filter(r => {
      if (filterByActiveService && scopedKeys && !scopedKeys.includes(r.service_key)) {
        return false;
      }
      if (statusFilter !== 'all' && String(r.status).toLowerCase() !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(r.request_number || '').toLowerCase().includes(q) ||
        String(r.service_name || '').toLowerCase().includes(q) ||
        String(r.masked_identifier || '').toLowerCase().includes(q) ||
        String(r.payment_reference || '').toLowerCase().includes(q)
      );
    });
  }, [requests, filterByActiveService, scopedKeys, statusFilter, searchTerm]);

  const pollableStatuses = ['pending', 'under_review', 'assigned', 'processing', 'query_required'];
  const useWideFormColumn = visibleFields.length > 6;

  const handlePollPendingBatch = async () => {
    if (batchPolling) return;
    const targets = filteredRequests
      .filter(req => {
        const isManualDesk = req.fulfilment_mode === 'internal_manual' || req.provider_id === 'hambak_manual';
        return !isManualDesk && pollableStatuses.includes(String(req.status || '').toLowerCase());
      })
      .slice(0, 12);
    if (targets.length === 0) {
      await loadHistory();
      return;
    }
    setBatchPolling(true);
    setError(null);
    try {
      for (const req of targets) {
        try {
          await handlePollStatus(req);
        } catch {
          // Continue checking remaining pending tracking IDs
        }
      }
    } finally {
      setBatchPolling(false);
    }
  };

  const renderFieldInput = (field: ModificationFormField) => {
    const val = formValues[field.key] ?? '';
    const isMultiTrackingField = isBatchTrackingService && field.key === trackingFieldKey;
    const isWide =
      isMultiTrackingField ||
      field.type === 'textarea' ||
      field.key === 'address' ||
      field.key === 'father_address' ||
      field.key === 'mother_address' ||
      field.key === 'email';
    return (
      <div key={field.key} className={`${isWide ? 'sm:col-span-2 ' : ''}space-y-1.5`}>
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`add-field-${field.key}`}
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            {isMultiTrackingField ? `${field.label} (Single or Multiple)` : field.label}
            {field.required && <span className="text-rose-500 ml-1">*</span>}
          </label>
          {isMultiTrackingField ? (
            <span
              className={`text-[11px] font-mono tabular-nums font-semibold ${
                parsedTrackingBatch.exceedsMax ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {parsedTrackingBatch.validIds.length} / 100
            </span>
          ) : (
            field.maxLength && (
              <span className="text-[10px] font-mono tabular-nums text-slate-400">
                {String(val).length}/{field.maxLength}
              </span>
            )
          )}
        </div>

        {isMultiTrackingField ? (
          <>
            <textarea
              id={`add-field-${field.key}`}
              rows={4}
              value={val}
              onChange={e => handleFieldChange(field.key, e.target.value)}
              placeholder={'0B1234567890XYZ, 0T9876543210ABC\nor paste one tracking ID per line (up to 100)'}
              required={field.required}
              className="w-full px-3.5 py-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-mono text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {parsedTrackingBatch.hasInput && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-[11px] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span>
                      Valid IDs:{' '}
                      <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                        {parsedTrackingBatch.validIds.length}
                      </strong>
                    </span>
                    {parsedTrackingBatch.duplicatesIgnored > 0 && (
                      <span className="text-amber-700 dark:text-amber-300 tabular-nums">
                        &middot; {parsedTrackingBatch.duplicatesIgnored} duplicate removed
                      </span>
                    )}
                    {parsedTrackingBatch.invalidTokens.length > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 tabular-nums">
                        &middot; {parsedTrackingBatch.invalidTokens.length} invalid ignored
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                    ₦{totalSubmissionDebit.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {parsedTrackingBatch.invalidTokens.length > 0 && (
                  <p className="text-[10px] text-rose-700 dark:text-rose-300 font-mono">
                    Ignored (must be {trackingMinLen}–{trackingMaxLen} alphanumeric chars): {parsedTrackingBatch.invalidTokens.slice(0, 6).join(', ')}
                    {parsedTrackingBatch.invalidTokens.length > 6 ? ` (+${parsedTrackingBatch.invalidTokens.length - 6} more)` : ''}
                  </p>
                )}
              </div>
            )}
          </>
        ) : field.type === 'select' ? (
          <select
            id={`add-field-${field.key}`}
            value={val}
            onChange={e => handleFieldChange(field.key, e.target.value)}
            required={field.required}
            className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {(field.options || []).map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : field.type === 'textarea' ? (
          <textarea
            id={`add-field-${field.key}`}
            rows={3}
            value={val}
            maxLength={field.maxLength}
            onChange={e => handleFieldChange(field.key, e.target.value)}
            placeholder={field.placeholder || ''}
            required={field.required}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        ) : (
          <input
            id={`add-field-${field.key}`}
            type={field.type === 'email' ? 'email' : field.type === 'tel' ? 'tel' : field.type === 'date' ? 'date' : 'text'}
            value={val}
            maxLength={field.maxLength}
            onChange={e => handleFieldChange(field.key, e.target.value)}
            placeholder={field.placeholder || ''}
            required={field.required}
            className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        )}

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {isMultiTrackingField
            ? 'Paste one tracking ID or up to 100 separated by commas, spaces, or newlines. Each tracking ID is submitted and tracked individually.'
            : field.help_text || field.helper || ''}
        </p>
      </div>
    );
  };

  const isValidationWorkspace = !loadingCatalog && selectedService?.service_key === 'nin_validation';

  return (
    <div className="space-y-6">
      {!loadingCatalog && visibleCatalogServices.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3 shadow-sm">
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            This service is currently unavailable for your account
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Access has been restricted or disabled by administration. Contact the Superadmin if you require access.
          </p>
          {onBackToHub && (
            <button
              type="button"
              onClick={onBackToHub}
              className="inline-flex items-center px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition"
            >
              Back to Available Services
            </button>
          )}
        </div>
      ) : isValidationWorkspace && selectedService ? (
        <NinValidationWorkspace
          service={selectedService}
          visibleCatalogServices={visibleCatalogServices}
          isDedicatedMode={isDedicatedMode}
          serviceTitleOverride={serviceTitleOverride}
          onSelectService={setSelectedKey}
          walletBalance={walletBalance}
          requests={requests}
          loadingHistory={loadingHistory}
          pollingId={pollingId}
          onPollRow={handlePollStatus}
          onRefreshHistory={loadHistory}
          onOpenDetail={req => {
            setDetailReq(req);
            setInfoNote('');
            setInfoDocs({});
          }}
          onOpenHistoryTab={onOpenHistoryTab}
          onBatchSubmitted={async () => {
            await Promise.all([loadHistory(), refreshActiveWallet()]);
            if (onRequestUpdated) onRequestUpdated();
          }}
          onUpsertRequest={updated => {
            setRequests(prev => {
              const exists = prev.some(r => r.id === updated.id);
              if (exists) return prev.map(r => (r.id === updated.id ? updated : r));
              return [updated, ...prev];
            });
          }}
        />
      ) : (
        /* Main Grid: Service Catalog + Form | Tracker */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Service Selection & Dynamic Submission Form */}
        <div className={`${useWideFormColumn ? 'lg:col-span-7' : 'lg:col-span-6'} space-y-5`}>
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                      {isDedicatedMode ? 'Identity & Clearance Service' : 'Clearance, Validation & Personalisation'}
                    </span>
                    {selectedService && (
                      <span className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 font-mono text-[11px] font-bold text-blue-800 dark:text-blue-300 tabular-nums">
                        ₦{effectiveCharge.toLocaleString('en-NG')}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                    {isDedicatedMode && !loadingCatalog && !selectedService
                      ? 'Service Currently Unavailable'
                      : serviceTitleOverride || (isDedicatedMode && selectedService ? selectedService.name : 'Clearance, Validation & Personalisation')}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {isDedicatedMode && !loadingCatalog && !selectedService
                      ? 'This service is not currently available for your account and cannot accept orders or debit your wallet.'
                      : isDedicatedMode && selectedService
                      ? selectedService.description
                      : 'Submit clearance, validation, personalisation, NPC attestation, or NIN delinking requests securely and track live status updates.'}
                  </p>
                </div>
              </div>
              {onOpenHistoryTab && (
                <button
                  type="button"
                  onClick={onOpenHistoryTab}
                  className="shrink-0 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap transition"
                >
                  Full History
                </button>
              )}
            </div>

            {selectedService && (
              <ServiceSubmissionCallout
                title={visibleCatalogServices.length > 1 ? 'Service Charges & Format' : 'Submission Format'}
                description={
                  selectedService.service_key === 'nin_validation'
                    ? 'Select the validation issue type, provide the exact 11-digit NIN or Tracking ID, and verify all details carefully before authorizing.'
                    : selectedService.service_key === 'ipe_clearance'
                    ? 'Enter one or multiple NIMC Tracking IDs (up to 100, separated by commas or newlines) to run IPE clearance and recover cleared identity records.'
                    : selectedService.service_key.includes('personalization')
                    ? selectedService.supports_pdf_slip === false
                      ? `Choose your preferred Personalisation option (${visibleCatalogServices
                          .map(s => `${s.name}: ₦${getEffectiveAdditionalCharge(s).toLocaleString('en-NG')}`)
                          .join(' · ')}) and enter one or multiple Tracking IDs (up to 100). This provider uses one fixed report format (verified biodata and portrait photo — no selectable slip types or PDF slip).`
                      : ['nin_express_personalization', 'express_personalization', 'expresspersonalization'].includes(selectedService.service_key)
                      ? `Express Personalisation (${visibleCatalogServices
                          .map(s => `${s.name}: ₦${getEffectiveAdditionalCharge(s).toLocaleString('en-NG')}`)
                          .join(' · ')}) completes on TheGreenDome and generates your genuine original PDF slip via 2SureVerify. Choose Standard Slip (default), Regular, Basic, Premium, VNIN, or Special Slip.`
                      : `Choose your preferred Personalisation tier (${visibleCatalogServices
                          .map(s => `${s.name}: ₦${getEffectiveAdditionalCharge(s).toLocaleString('en-NG')}`)
                          .join(' · ')}), select the provider slip format (Standard Slip default, Information Slip, or Premium Slip), and enter one or multiple Tracking IDs (up to 100).`
                    : selectedService.description || 'Complete every required field carefully before authorizing your request.'
                }
                exampleLabel={selectedService.service_key.includes('ipe') || selectedService.service_key.includes('personalization') ? 'Tracking ID Format' : 'Service Turnaround'}
                exampleText={
                  selectedService.service_key.includes('ipe') || selectedService.service_key.includes('personalization')
                    ? `S7Y0OG319000HEM  (${trackingMinLen}–${trackingMaxLen} characters · Est. ${selectedService.estimated_turnaround || 'Async'})`
                    : `${selectedService.name} · ${selectedService.estimated_turnaround || 'Standard Queue'}`
                }
                footnote={
                  !selectedService.is_refundable
                    ? 'Important: Once accepted into NIMC processing, this request is strictly non-refundable.'
                    : Number(selectedService.no_record_charge ?? 0) > 0
                    ? `Provider policy: A no-record lookup incurs a ₦${Number(selectedService.no_record_charge).toLocaleString('en-NG', { minimumFractionDigits: 2 })} fee.`
                    : undefined
                }
              />
            )}

            {loadingCatalog ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading verified services...</span>
              </div>
            ) : isDedicatedMode && !selectedService ? (
              <div className="p-4 sm:p-5 rounded-2xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-2 text-xs text-amber-900 dark:text-amber-200">
                <div className="font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Service Currently Unavailable</span>
                </div>
                <p className="leading-relaxed">
                  This service does not currently have an active, verified provider configuration and cannot accept orders or debit your wallet.
                </p>
              </div>
            ) : (
              <>
                {/* Service Picker (Full Grid in Hub Mode, Option Cards when multiple variants like Personalisation V1/V2) */}
                {(!isDedicatedMode || visibleCatalogServices.length > 1) && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      {isDedicatedMode
                        ? `Choose Personalisation Option (${visibleCatalogServices.length})`
                        : `Select Verified Service (${visibleCatalogServices.length})`}
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {visibleCatalogServices.map(srv => {
                        const active = selectedService?.service_key === srv.service_key;
                        const price = getEffectiveAdditionalCharge(srv);
                        return (
                          <button
                            key={srv.service_key}
                            type="button"
                            onClick={() => setSelectedKey(srv.service_key)}
                            className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-2 ${
                              active
                                ? 'bg-blue-50/90 dark:bg-blue-500/15 border-blue-600 dark:border-blue-400 ring-1 ring-blue-600/25'
                                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                                {srv.name}
                              </span>
                              <span className="font-mono tabular-nums text-xs font-extrabold text-blue-700 dark:text-blue-400 shrink-0">
                                ₦{price.toLocaleString('en-NG')}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {srv.category_label ? `${srv.category_label} · ` : ''}{srv.estimated_turnaround}
                              </span>
                              {srv.is_refundable ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold whitespace-nowrap">
                                  Auto-Refund
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-bold whitespace-nowrap">
                                  Non-Refundable
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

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

                {selectedService && (
                  <form onSubmit={handleOpenSubmitModal} className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          {selectedService.category_label && (
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              {selectedService.category_label}
                            </span>
                          )}
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{selectedService.name}</span>
                        </div>
                        <span className="font-mono tabular-nums text-xs font-extrabold text-blue-700 dark:text-blue-400 shrink-0">
                          ₦{effectiveCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {selectedService.description}
                      </p>
                      {selectedService.supported_notes && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
                          {selectedService.supported_notes}
                        </p>
                      )}
                    </div>

                    {isAdminOps && (selectedService.provider_options?.length ?? 0) > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="add-ops-provider-select"
                            className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                          >
                            API Provider
                          </label>
                          <span className="text-[11px] font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                            ₦{effectiveCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                        <select
                          id="add-ops-provider-select"
                          value={selectedProviderId || ''}
                          onChange={e => {
                            const nextPid = e.target.value;
                            setSelectedProviderByService(prev => ({
                              ...prev,
                              [selectedService.service_key]: nextPid,
                            }));
                            setError(null);
                          }}
                          className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          {(selectedService.provider_options || []).map(opt => {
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
                        {selectedProviderOption && selectedProviderOption.slip_addon_applied && Number(selectedProviderOption.slip_addon_cost || 0) > 0 && (
                          <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 text-[11px] text-blue-900 dark:text-blue-200 flex items-center justify-between gap-2 flex-wrap">
                            <span>
                              Provider Breakdown: <strong>TheGreenDome Express</strong> ₦{Number(selectedProviderOption.base_provider_cost || 295).toLocaleString('en-NG', { minimumFractionDigits: 2 })} + <strong>2SureVerify Slip</strong> ₦{Number(selectedProviderOption.slip_addon_cost || 85).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                            </span>
                            <span className="font-mono font-bold tabular-nums">
                              Total: ₦{Number(selectedProviderOption.total_charge ?? selectedProviderOption.price ?? 380).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                        {selectedProviderOption && (selectedProviderOption.selectable === false || selectedProviderOption.executable === false) && (
                          <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {selectedProviderOption.reason_detail || selectedProviderOption.unavailable_reason || 'This service option is currently unavailable.'}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Non-Refundable Warning Banner for NIN Personalisation 1 & 2 */}
                    {!selectedService.is_refundable && (
                      <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 space-y-2">
                        <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300 text-xs font-bold">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>Non-Refundable Service Policy</span>
                        </div>
                        <p className="text-[11px] text-amber-800/90 dark:text-amber-200/90 leading-relaxed">
                          Once accepted into processing, this service is <strong>strictly non-refundable</strong> even if the tracking ID cannot be cleared or is declined. Please verify your 15-character Tracking ID carefully before submitting.
                        </p>
                      </div>
                    )}

                    {/* Dynamic Form Schema Fields (Section-Grouped for NPC Attestation, Conditional-Aware) */}
                    {groupedFieldSections ? (
                      <div className="space-y-4">
                        {groupedFieldSections.map(group => (
                          <div
                            key={group.key}
                            className="p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3"
                          >
                            <div>
                              <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                                {group.meta.title}
                              </h4>
                              {group.meta.subtitle && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  {group.meta.subtitle}
                                </p>
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                              {group.fields.map(renderFieldInput)}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : visibleFields.length >= 4 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        {visibleFields.map(renderFieldInput)}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {visibleFields.map(renderFieldInput)}
                      </div>
                    )}

                    {/* Supporting Documents (Optional / Required per Catalog) */}
                    {(selectedService.required_documents || []).length > 0 && (
                      <div className="space-y-2.5 pt-1">
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Supporting Documents
                        </div>
                        {(selectedService.required_documents || []).map(doc => {
                          const uploaded = uploadedDocs[doc.key];
                          const isUploading = uploadingDocKey === doc.key;
                          return (
                            <div
                              key={doc.key}
                              className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    {doc.label}
                                    {doc.required ? (
                                      <span className="text-rose-500 ml-1">*</span>
                                    ) : (
                                      <span className="text-[10px] text-slate-400 ml-1.5">(Optional)</span>
                                    )}
                                  </div>
                                  {doc.description && (
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{doc.description}</p>
                                  )}
                                </div>
                                <label className="shrink-0 cursor-pointer px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                                  {isUploading ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Upload className="w-3.5 h-3.5" />
                                  )}
                                  <span>{uploaded ? 'Replace' : 'Upload'}</span>
                                  <input
                                    type="file"
                                    accept=".jpg,.jpeg,.png,.webp,.pdf"
                                    className="hidden"
                                    disabled={isUploading}
                                    onChange={e => {
                                      const f = e.target.files?.[0];
                                      void handleUploadDoc(doc.key, f);
                                      e.currentTarget.value = '';
                                    }}
                                  />
                                </label>
                              </div>
                              {uploaded && (
                                <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-2.5 py-1.5 rounded-xl">
                                  <span className="truncate">{uploaded.original_name || uploaded.file_name}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setUploadedDocs(prev => {
                                        const cp = { ...prev };
                                        delete cp[doc.key];
                                        return cp;
                                      })
                                    }
                                    className="text-rose-600 dark:text-rose-400 font-semibold ml-2"
                                  >
                                    Remove
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Wallet Balance Summary */}
                    <div
                      className={`rounded-2xl border p-3.5 space-y-1.5 text-xs ${
                        isTgdDirectWallet
                          ? 'bg-teal-50/70 dark:bg-teal-950/30 border-teal-200 dark:border-teal-800/60'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {isTgdDirectWallet && (
                        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-teal-200/80 dark:border-teal-800/50">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-teal-800 dark:text-teal-300">
                            Direct Provider Debit • TheGreenDome Wallet
                          </span>
                          <button
                            type="button"
                            onClick={() => void opsCtx?.refreshTheGreenDomeWallet?.()}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-900 dark:text-teal-300"
                          >
                            <RefreshCw className={`h-3 w-3 ${tgdWallet?.loading ? 'animate-spin' : ''}`} />
                            Refresh
                          </button>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                        <span>{isTgdDirectWallet ? 'TheGreenDome Live Balance' : 'Wallet Balance'}</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {isTgdDirectWallet && tgdUnavailable
                            ? tgdWallet?.loading
                              ? 'Checking…'
                              : 'Unavailable'
                            : `₦${activeWalletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                        <span>
                          {isTgdDirectWallet
                            ? 'TheGreenDome Direct Charge'
                            : isAdminOps
                              ? 'Admin Operations Charge'
                              : 'Service Charge'}
                          {isBatchTrackingService && parsedTrackingBatch.validIds.length > 1
                            ? ` (${parsedTrackingBatch.validIds.length} × ₦${effectiveCharge.toLocaleString('en-NG')})`
                            : ''}
                        </span>
                        <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-emerald-400">
                          ₦{displaySubmissionCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between font-semibold">
                        <span className="text-slate-700 dark:text-slate-300">
                          {isTgdDirectWallet ? 'Est. TheGreenDome Balance After' : 'Balance After Debit'}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            tgdUnavailable || activeWalletBalance < displaySubmissionCharge
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {tgdUnavailable
                            ? 'Wallet Unavailable'
                            : activeWalletBalance < displaySubmissionCharge
                              ? isTgdDirectWallet
                                ? 'Insufficient TheGreenDome Funds'
                                : 'Insufficient Balance'
                              : `₦${(activeWalletBalance - displaySubmissionCharge).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
                        </span>
                      </div>
                      {isTgdDirectWallet && (
                        <p className="pt-1 text-[10px] text-teal-800/80 dark:text-teal-200/80">
                          HAMBAK Operations Wallet (₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}) will NOT be charged for this request.
                        </p>
                      )}
                    </div>

                    {/* Authorization Consent */}
                    <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        onChange={e => setConsentChecked(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                        <strong className="text-slate-900 dark:text-white">Authorization Consent:</strong> I confirm that the identity holder authorized this NIMC/clearance submission and all submitted details are accurate.
                      </span>
                    </label>

                    {!selectedService.is_refundable && (
                      <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={nonRefundableAck}
                          onChange={e => setNonRefundableAck(e.target.checked)}
                          className="mt-0.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                        />
                        <span className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                          I understand this service is <strong>non-refundable</strong> once accepted for registry processing.
                        </span>
                      </label>
                    )}

                    <button
                      type="submit"
                      disabled={submitting || (isBatchTrackingService && parsedTrackingBatch.exceedsMax)}
                      className="w-full min-h-[48px] py-3.5 px-4 rounded-2xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-bold transition shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Lock className="w-4 h-4" />
                      <span>
                        {isBatchTrackingService && parsedTrackingBatch.validIds.length > 1
                          ? `Authorize & Submit · ${parsedTrackingBatch.validIds.length} IDs (₦${displaySubmissionCharge.toLocaleString('en-NG')})`
                          : `Authorize & Submit · ₦${displaySubmissionCharge.toLocaleString('en-NG')}`}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )}
              </>
            )}
          </div>

          {/* Unverified / Not Yet Supported Services Disclosure Panel */}
          {!isDedicatedMode && unverifiedServices.length > 0 && (
            <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-sm">
              <div className="flex items-center gap-2">
                <Ban className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Services Not Yet Supported
                </h3>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                The following requested identity services do not have an active, verified provider endpoint and cannot be purchased or submitted:
              </p>
              <div className="space-y-2">
                {unverifiedServices.map(notice => (
                  <div
                    key={notice.service_key}
                    className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 opacity-90"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {notice.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold whitespace-nowrap">
                        {notice.label || 'Not Yet Supported'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {notice.description}
                    </p>
                    {notice.alternative_label && notice.alternative_service_key && (
                      <button
                        type="button"
                        onClick={() => setSelectedKey(notice.alternative_service_key!)}
                        className="text-[11px] font-semibold text-blue-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        <span>{notice.alternative_label}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Customer Request Tracker & Status Polling */}
        {selectedService?.service_key === 'ipe_clearance' && filterByActiveService ? (() => {
          const ipeMatchedReq = ipeManualMatchedId
            ? requests.find(r => r.id === ipeManualMatchedId) || null
            : null;
          const handleIpeManualLookup = async (e: React.FormEvent) => {
            e.preventDefault();
            setIpeManualError(null);
            const cleanId = ipeManualTracking.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
            if (cleanId.length < 5) {
              setIpeManualError('Enter a valid Tracking ID (at least 5 characters).');
              return;
            }
            setIpeManualBusy(true);
            try {
              const res = await api.manualCheckByTracking({
                tracking_id: cleanId,
                service_group: 'ipe_clearance',
              });
              if (res.request) {
                setRequests(prev => {
                  const exists = prev.some(r => r.id === res.request!.id);
                  return exists
                    ? prev.map(r => (r.id === res.request!.id ? res.request! : r))
                    : [res.request!, ...prev];
                });
                setIpeManualMatchedId(res.request.id);
              } else {
                setIpeManualMatchedId(null);
              }
              if (res.lookup) {
                setLookupModalData(res.lookup);
                setLookupModalReq(res.request || null);
                setLookupModalOpen(true);
              }
              if (!res.found) {
                setIpeManualError(res.message || 'No IPE Clearance order with that Tracking ID was found.');
              }
            } catch (err: any) {
              setIpeManualError(err?.message || 'Unable to check IPE Clearance result right now.');
            } finally {
              setIpeManualBusy(false);
            }
          };

          return (
            <div className={`${useWideFormColumn ? 'lg:col-span-5' : 'lg:col-span-6'} space-y-4`}>
              {/* Top Manual Check Card */}
              <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-sm">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Search className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Manual Check
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enter a submitted Tracking ID to check its live clearance result.
                  </p>
                </div>

                <form onSubmit={e => void handleIpeManualLookup(e)} className="space-y-3">
                  <input
                    type="text"
                    value={ipeManualTracking}
                    onChange={e => {
                      setIpeManualTracking(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 28));
                      setIpeManualError(null);
                    }}
                    placeholder="15-character Tracking ID"
                    aria-label="IPE Clearance Tracking ID"
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm tracking-wider text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <button
                    type="submit"
                    disabled={ipeManualBusy || ipeManualTracking.trim().length < 8}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-emerald-950 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-600 disabled:opacity-55 text-white text-xs sm:text-sm font-bold tracking-wide flex items-center justify-center gap-2 whitespace-nowrap transition"
                  >
                    {ipeManualBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Search className="w-4 h-4 shrink-0" />
                    )}
                    <span>{ipeManualBusy ? 'CHECKING RESULT...' : 'CHECK RESULT'}</span>
                  </button>
                </form>

                {ipeManualError && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{ipeManualError}</span>
                  </div>
                )}

                {ipeMatchedReq && (
                  <IpeClearanceResultCard
                    req={ipeMatchedReq}
                    isAdmin={isAdminOps}
                    variant="standalone"
                    polling={pollingId === ipeMatchedReq.id}
                    downloadingKey={downloadingId}
                    onPollRow={r => void handlePollStatus(r)}
                    onOpenDetail={r => {
                      setDetailReq(r);
                      setInfoNote('');
                      setInfoDocs({});
                    }}
                    onPreviewDoc={r => void handlePreviewPdf(r)}
                    onDownloadDoc={r => void handleDownloadPdf(r)}
                  />
                )}
              </div>

              {/* Bottom Sent IPE Clearances Card */}
              <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                <div className="p-5 sm:px-5 pb-4 space-y-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                        <Clock className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                          Sent IPE Clearances
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {filteredRequests.length} total record{filteredRequests.length === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {filteredRequests.some(req => !(req.fulfilment_mode === 'internal_manual' || req.provider_id === 'hambak_manual') && pollableStatuses.includes(String(req.status || '').toLowerCase())) && (
                        <button
                          type="button"
                          onClick={() => void handlePollPendingBatch()}
                          disabled={batchPolling}
                          className="px-2.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-[11px] font-semibold text-white flex items-center gap-1 whitespace-nowrap"
                        >
                          {batchPolling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                          <span>Check Pending</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void loadHistory()}
                        disabled={loadingHistory}
                        aria-label="Refresh Sent IPE Clearances"
                        className="w-10 h-10 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center transition"
                      >
                        <RefreshCw className={`w-4 h-4 ${loadingHistory ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Search & Compact Status Filter */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                      placeholder="Search Tracking ID, New ID, Name, NIN..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { key: 'all', label: 'All' },
                      { key: 'completed', label: 'Cleared' },
                      { key: 'pending', label: 'Pending' },
                      { key: 'processing', label: 'Processing' },
                      { key: 'refunded', label: 'Refunded' },
                      { key: 'rejected', label: 'Rejected' },
                      { key: 'query_required', label: 'Query Needed' },
                    ].map(f => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setStatusFilter(f.key)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                          statusFilter === f.key
                            ? 'bg-emerald-900 dark:bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {loadingHistory ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading IPE clearance results...</span>
                  </div>
                ) : filteredRequests.length === 0 ? (
                  <div className="py-12 px-5 text-center space-y-2">
                    <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      No IPE clearance records found
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                      Submit a NIMC Tracking ID on the left to track clearance status and recovered details here.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[680px] overflow-y-auto">
                    {filteredRequests.map(req => (
                      <IpeClearanceResultCard
                        key={req.id}
                        req={req}
                        isAdmin={isAdminOps}
                        variant="list"
                        polling={pollingId === req.id}
                        downloadingKey={downloadingId}
                        onPollRow={r => void handlePollStatus(r)}
                        onOpenDetail={r => {
                          setDetailReq(r);
                          setInfoNote('');
                          setInfoDocs({});
                        }}
                        onPreviewDoc={r => void handlePreviewPdf(r)}
                        onDownloadDoc={r => void handleDownloadPdf(r)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })() : (() => {
          const activeSkLower = String(selectedService?.service_key || '').toLowerCase();
          const isPersonalizationSvc = [
            'nin_personalization',
            'personalization',
            'nin_personalization_2',
            'personalization_2',
            'nin_express_personalization',
            'express_personalization',
            'expresspersonalization',
          ].includes(activeSkLower);
          const isModClearanceSvc = ['modification_clearance', 'mod_clearance'].includes(activeSkLower);
          const showTrackingManualCard = isPersonalizationSvc || isModClearanceSvc;
          const manualServiceGroup: 'personalization' | 'modification_clearance' = isModClearanceSvc
            ? 'modification_clearance'
            : 'personalization';

          const handleTrackingManualLookup = async (e: React.FormEvent) => {
            e.preventDefault();
            setTrackingManualError(null);
            const cleanId = trackingManualInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
            if (cleanId.length < 5) {
              setTrackingManualError('Enter a valid Tracking ID (at least 5 characters).');
              return;
            }
            setTrackingManualBusy(true);
            try {
              const res = await api.manualCheckByTracking({
                tracking_id: cleanId,
                service_group: manualServiceGroup,
                service_key: selectedService?.service_key,
              });
              if (res.request) {
                setRequests(prev => {
                  const exists = prev.some(r => r.id === res.request!.id);
                  return exists
                    ? prev.map(r => (r.id === res.request!.id ? res.request! : r))
                    : [res.request!, ...prev];
                });
                setTrackingMatchedReq(res.request);
              } else {
                setTrackingMatchedReq(null);
              }
              if (res.lookup) {
                setLookupModalData(res.lookup);
                setLookupModalReq(res.request || null);
                setLookupModalOpen(true);
              }
              if (!res.found) {
                setTrackingManualError(
                  res.message ||
                    `No ${isModClearanceSvc ? 'Modification Clearance' : 'Personalization'} order with that Tracking ID was found.`
                );
              }
            } catch (err: any) {
              setTrackingManualError(err?.message || 'Unable to check result right now.');
            } finally {
              setTrackingManualBusy(false);
            }
          };

          return (
        <div className={`${useWideFormColumn ? 'lg:col-span-5' : 'lg:col-span-6'} space-y-4`}>
          {showTrackingManualCard && (
            <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-sm">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Search className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Manual Check
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isModClearanceSvc
                    ? 'Enter a submitted Tracking ID to look up its modification clearance result.'
                    : 'Enter a Tracking ID to look up its live personalization result.'}
                </p>
              </div>

              <form onSubmit={e => void handleTrackingManualLookup(e)} className="space-y-3">
                <input
                  type="text"
                  value={trackingManualInput}
                  onChange={e => {
                    setTrackingManualInput(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 60));
                    setTrackingManualError(null);
                  }}
                  placeholder="Enter Tracking ID"
                  aria-label="Manual Check Tracking ID"
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-sm tracking-wider text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
                <button
                  type="submit"
                  disabled={trackingManualBusy || trackingManualInput.trim().length < 5}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl bg-emerald-950 hover:bg-emerald-900 dark:bg-emerald-700 dark:hover:bg-emerald-600 disabled:opacity-55 text-white text-xs sm:text-sm font-bold tracking-wide flex items-center justify-center gap-2 whitespace-nowrap transition"
                >
                  {trackingManualBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Search className="w-4 h-4 shrink-0" />
                  )}
                  <span>{trackingManualBusy ? 'CHECKING RESULT...' : 'CHECK RESULT'}</span>
                </button>
              </form>

              {trackingManualError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{trackingManualError}</span>
                </div>
              )}

              {trackingMatchedReq && isTheGreenDomePersonalizationReport(trackingMatchedReq) && (
                <TheGreenDomePersonalizationCard
                  req={trackingMatchedReq}
                  isAdmin={isAdminOps}
                  polling={pollingId === trackingMatchedReq.id}
                  retryingSlip={retryingSlipId === trackingMatchedReq.id}
                  downloading={downloadingId === `${trackingMatchedReq.id}_primary`}
                  downloadingPhoto={downloadingId === `${trackingMatchedReq.id}_photo`}
                  onPollRow={r => void handlePollStatus(r)}
                  onRetrySlip={r => void handleRetryExpressSlip(r)}
                  onOpenDetail={r => {
                    setDetailReq(r);
                    setInfoNote('');
                    setInfoDocs({});
                  }}
                  onDownloadSlip={r => void handleDownloadPdf(r)}
                  onDownloadPhoto={r => r.result_photo_document && void handleDownloadPdf(r, r.result_photo_document, 'photo')}
                />
              )}
            </div>
          )}

          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {isPersonalizationSvc && (
                <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
              )}
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {isPersonalizationSvc
                    ? 'Recent Personalizations'
                    : isDedicatedMode && selectedService
                      ? `${selectedService.name} Tracker`
                      : 'Clearance & Additional Request Tracker'}
                </h3>
                {!isPersonalizationSvc && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Track live provider status, check document reviews, respond to queries, and download official PDFs.
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {isDedicatedMode && (
                <button
                  type="button"
                  onClick={() => setFilterByActiveService(prev => !prev)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition whitespace-nowrap"
                >
                  {filterByActiveService ? 'Show All Clearance Orders' : 'Filter to This Service'}
                </button>
              )}
              {filteredRequests.some(req => !(req.fulfilment_mode === 'internal_manual' || req.provider_id === 'hambak_manual') && pollableStatuses.includes(String(req.status || '').toLowerCase())) && (
                <button
                  type="button"
                  onClick={() => void handlePollPendingBatch()}
                  disabled={batchPolling}
                  className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
                >
                  {batchPolling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Check Pending</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadHistory()}
                disabled={loadingHistory}
                className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* Search & Status Filter Bar */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Search by Request ID, Service, or Payment Ref..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { key: 'all', label: 'All' },
                { key: 'pending', label: 'Pending' },
                { key: 'under_review', label: 'Under Review' },
                { key: 'assigned', label: 'Assigned' },
                { key: 'processing', label: 'Processing' },
                { key: 'query_required', label: 'Query Needed' },
                { key: 'completed', label: 'Completed' },
                { key: 'refunded', label: 'Refunded' },
                { key: 'rejected', label: 'Rejected' },
              ].map(f => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setStatusFilter(f.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                    statusFilter === f.key
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Requests List */}
          {loadingHistory ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading your submissions...</span>
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="py-12 px-4 text-center rounded-2xl bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
              <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                No clearance or additional service requests found
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                Select one of the verified services on the left to submit a clearance, validation, personalisation, NPC attestation, or delinking order.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
              {filteredRequests.map(req => {
                if (req.service_key === 'ipe_clearance' || req.service_key === 'ipe') {
                  return (
                    <IpeClearanceResultCard
                      key={req.id}
                      req={req}
                      isAdmin={isAdminOps}
                      variant="standalone"
                      polling={pollingId === req.id}
                      downloadingKey={downloadingId}
                      onPollRow={r => void handlePollStatus(r)}
                      onOpenDetail={r => {
                        setDetailReq(r);
                        setInfoNote('');
                        setInfoDocs({});
                      }}
                      onPreviewDoc={r => void handlePreviewPdf(r)}
                      onDownloadDoc={r => void handleDownloadPdf(r)}
                    />
                  );
                }
                if (isTheGreenDomePersonalizationReport(req)) {
                  return (
                    <TheGreenDomePersonalizationCard
                      key={req.id}
                      req={req}
                      isAdmin={isAdminOps}
                      polling={pollingId === req.id}
                      retryingSlip={retryingSlipId === req.id}
                      downloading={downloadingId === `${req.id}_primary`}
                      downloadingPhoto={downloadingId === `${req.id}_photo`}
                      onPollRow={r => void handlePollStatus(r)}
                      onRetrySlip={r => void handleRetryExpressSlip(r)}
                      onOpenDetail={r => {
                        setDetailReq(r);
                        setInfoNote('');
                        setInfoDocs({});
                      }}
                      onDownloadSlip={r => void handleDownloadPdf(r)}
                      onDownloadPhoto={r => r.result_photo_document && void handleDownloadPdf(r, r.result_photo_document, 'photo')}
                    />
                  );
                }
                const st = getAdditionalServiceStatusStyle(req.status);
                const isManualDesk = req.fulfilment_mode === 'internal_manual' || req.provider_id === 'hambak_manual';
                const canPoll = !isManualDesk && pollableStatuses.includes(String(req.status || '').toLowerCase());
                return (
                  <div
                    key={req.id}
                    className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                            {req.request_number}
                          </span>
                          <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold whitespace-nowrap ${st.badgeClass}`}>
                            {st.label}
                          </span>
                          {isManualDesk && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-[10px] font-semibold whitespace-nowrap">
                              Manual Desk{req.sla_due_at ? ` · Due ${new Date(req.sla_due_at).toLocaleDateString('en-NG')}` : ''}
                            </span>
                          )}
                          {req.is_refundable === false && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                              Non-Refundable
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-1">
                          {req.service_name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap mt-0.5">
                          <span className="font-mono">ID: {req.masked_identifier}</span>
                          <span>&bull;</span>
                          <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                            ₦{Number(req.customer_price || 0).toLocaleString('en-NG')}
                          </span>
                          <span>&bull;</span>
                          <span>{new Date(req.created_at).toLocaleDateString()}</span>
                        </div>
                      </div>
                    </div>

                    {req.requested_corrections && (
                      <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300">
                        <strong>Correction Requested:</strong> {req.requested_corrections}
                      </div>
                    )}

                    {req.provider_remarks && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800">
                        {req.provider_remarks}
                      </div>
                    )}

                    {req.result_details &&
                      Object.entries(req.result_details).some(([, v]) => v !== null && v !== undefined && String(v).trim() !== '') && (
                        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                          {Object.entries(req.result_details)
                            .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
                            .map(([k, v]) => (
                              <div
                                key={k}
                                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-emerald-500/25"
                              >
                                <span className="text-[9px] uppercase font-bold text-slate-500 block">
                                  {k.replace(/_/g, ' ')}
                                </span>
                                <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-emerald-300 break-all">
                                  {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                                </span>
                              </div>
                            ))}
                        </div>
                      )}

                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDetailReq(req);
                          setInfoNote('');
                          setInfoDocs({});
                        }}
                        className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{req.status === 'query_required' ? 'Respond / Details' : 'Details & Timeline'}</span>
                      </button>

                      {canPoll && (
                        <button
                          type="button"
                          onClick={() => void handlePollStatus(req)}
                          disabled={pollingId === req.id}
                          className="px-3 py-1.5 rounded-xl bg-blue-600/10 hover:bg-blue-600/20 text-blue-700 dark:text-emerald-300 text-[11px] font-semibold flex items-center gap-1.5"
                        >
                          {pollingId === req.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>Check Live Status</span>
                        </button>
                      )}

                      {req.has_result_document && (() => {
                        const docLabel = getResultTypeLabel(
                          req.result_document?.mime_type,
                          req.result_document?.original_name
                        );
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() => void handlePreviewPdf(req)}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1.5"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>Preview {docLabel}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownloadPdf(req)}
                              disabled={downloadingId === `${req.id}_primary`}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1.5"
                            >
                              {downloadingId === `${req.id}_primary` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>Download {docLabel}</span>
                            </button>
                          </>
                        );
                      })()}

                      {req.secondary_result_document && (
                        <button
                          type="button"
                          onClick={() => void handleDownloadPdf(req, req.secondary_result_document, 'secondary')}
                          disabled={downloadingId === `${req.id}_secondary`}
                          className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold flex items-center gap-1.5"
                        >
                          {downloadingId === `${req.id}_secondary` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>{req.secondary_result_document.source_label || 'Premium Slip PDF'}</span>
                        </button>
                      )}

                      {req.result_photo_document && (
                        <button
                          type="button"
                          onClick={() => void handleDownloadPdf(req, req.result_photo_document, 'photo')}
                          disabled={downloadingId === `${req.id}_photo`}
                          className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold flex items-center gap-1.5"
                        >
                          {downloadingId === `${req.id}_photo` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>{req.result_photo_document.source_label || 'Photo Portrait'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        </div>
        );
        })()}
      </div>
      )}

      {/* Transaction PIN Modal */}
      <TransactionPinModal
        isOpen={Boolean(pinModalOpen && selectedService)}
        onClose={() => setPinModalOpen(false)}
        title="Authorize Service Request"
        description={
          selectedService
            ? `${selectedService.name}${
                isBatchTrackingService && parsedTrackingBatch.validIds.length > 1
                  ? ` — ${parsedTrackingBatch.validIds.length} tracking IDs`
                  : ''
              }${!selectedService.is_refundable ? ' (Non-refundable once accepted upstream)' : ''}`
            : undefined
        }
        amount={displaySubmissionCharge}
        onSuccess={async (verifiedPin?: string) => {
          setPinModalOpen(false);
          await handleConfirmSubmit(verifiedPin);
        }}
      />

      {/* Request Detail, Document Checklist & Clarification Modal */}
      {detailReq && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-2xl my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold text-blue-600 dark:text-emerald-400">
                    {detailReq.request_number}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${
                      getAdditionalServiceStatusStyle(detailReq.status).badgeClass
                    }`}
                  >
                    {getAdditionalServiceStatusStyle(detailReq.status).label}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">
                  {detailReq.service_name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  Payment Ref: {detailReq.payment_reference} &bull; ₦{Number(detailReq.customer_price || 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailReq(null)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailReq.requested_corrections && (
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>Action / Correction Requested</span>
                </div>
                <p>{detailReq.requested_corrections}</p>
              </div>
            )}

            {detailReq.service_key === 'ipe_clearance' || detailReq.service_key === 'ipe' ? (
              <IpeClearanceResultCard
                req={detailReq}
                isAdmin={isAdminOps}
                variant="standalone"
                polling={pollingId === detailReq.id}
                downloadingKey={downloadingId}
                onPollRow={r => void handlePollStatus(r)}
                onPreviewDoc={r => void handlePreviewPdf(r)}
                onDownloadDoc={r => void handleDownloadPdf(r)}
              />
            ) : isTheGreenDomePersonalizationReport(detailReq) ? (
              <TheGreenDomePersonalizationCard
                req={detailReq}
                isAdmin={isAdminOps}
                polling={pollingId === detailReq.id}
                retryingSlip={retryingSlipId === detailReq.id}
                downloading={downloadingId === `${detailReq.id}_primary`}
                downloadingPhoto={downloadingId === `${detailReq.id}_photo`}
                onPollRow={r => void handlePollStatus(r)}
                onRetrySlip={r => void handleRetryExpressSlip(r)}
                onDownloadSlip={r => void handleDownloadPdf(r)}
                onDownloadPhoto={r => r.result_photo_document && void handleDownloadPdf(r, r.result_photo_document, 'photo')}
              />
            ) : (
              <>
            {detailReq.provider_remarks && (
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <div className="text-[11px] font-bold text-slate-500 uppercase">Status Remarks</div>
                <p>{detailReq.provider_remarks}</p>
              </div>
            )}

            {/* Official Result Document(s) & Returned Tracking / NIN Details */}
            {(() => {
              const isCompletedOrder = String(detailReq.status || '').toLowerCase() === 'completed';
              const hasAnyResultDoc = Boolean(
                detailReq.has_result_document ||
                  detailReq.secondary_result_document ||
                  detailReq.result_photo_document
              );
              const rawEntries = Object.entries(detailReq.result_details || {}).filter(
                ([, v]) => v !== null && v !== undefined && String(v).trim() !== ''
              );
              const substantiveEntries =
                isCompletedOrder || hasAnyResultDoc
                  ? rawEntries
                  : rawEntries.filter(([k, v]) => {
                      const keyLower = k.toLowerCase();
                      const valLower = String(v).trim().toLowerCase();
                      if (['status', 'message', 'reply', 'remarks'].includes(keyLower)) {
                        return !(
                          ['new', 'pending', 'processing', 'queued', 'submitted', 'inprogress', 'in_progress'].includes(valLower) ||
                          /pending|in\s*progress|inprogress|queued|validation inprogress/i.test(valLower)
                        );
                      }
                      if (keyLower === 'nin' || keyLower === 'bvn') {
                        return rawEntries.some(([ok]) =>
                          ['name', 'full_name', 'fullname', 'dob', 'birthdate', 'tracking_id', 'new_tracking_id', 'old_tracking_id'].includes(ok.toLowerCase())
                        );
                      }
                      return true;
                    });
              if (!hasAnyResultDoc && substantiveEntries.length === 0) {
                return null;
              }
              return (
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 space-y-3">
                {detailReq.has_result_document && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        Official Result {getResultTypeLabel(detailReq.result_document?.mime_type, detailReq.result_document?.original_name)} Available
                      </div>
                      <p className="text-[11px] text-emerald-700/90 dark:text-emerald-200/80">
                        {detailReq.result_document?.source_label || 'Verified Result Document'}
                        {detailReq.provider_tracking_id ? ` • Tracking ID: ${detailReq.provider_tracking_id}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void handlePreviewPdf(detailReq)}
                        disabled={loadingPreview}
                        className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-600 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5"
                      >
                        {loadingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf(detailReq)}
                        disabled={downloadingId === `${detailReq.id}_primary`}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                )}

                {detailReq.secondary_result_document && (
                  <div className="pt-2.5 border-t border-emerald-200/70 dark:border-emerald-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-indigo-800 dark:text-indigo-300">
                        {detailReq.secondary_result_document.source_label || 'Secondary Official Slip PDF'}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        {detailReq.secondary_result_document.original_name}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handlePreviewPdf(detailReq, detailReq.secondary_result_document)}
                        disabled={loadingPreview}
                        className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-500/50 text-xs font-semibold text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview Slip</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf(detailReq, detailReq.secondary_result_document, 'secondary')}
                        disabled={downloadingId === `${detailReq.id}_secondary`}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Slip</span>
                      </button>
                    </div>
                  </div>
                )}

                {detailReq.result_photo_document && (
                  <div className="pt-2.5 border-t border-emerald-200/70 dark:border-emerald-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ProtectedResultPhoto
                        url={detailReq.result_photo_document.preview_url || detailReq.result_photo_document.file_url}
                        downloadUrl={detailReq.result_photo_document.download_url}
                        downloadFilename={detailReq.result_photo_document.original_name || `verification_photo_${detailReq.request_number || detailReq.id}.jpg`}
                        alt={`${detailReq.request_number || detailReq.id} subject photograph`}
                        className="w-14 h-14 rounded-xl object-cover object-top border border-amber-300/70 dark:border-amber-500/40 shrink-0"
                        meta={{
                          identifier: detailReq.masked_identifier || detailReq.request_number || undefined,
                          trackingId: detailReq.provider_tracking_id || undefined,
                        }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-amber-800 dark:text-amber-300">
                          {detailReq.result_photo_document.source_label || 'Subject Photograph'}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          {detailReq.result_photo_document.original_name}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handlePreviewPdf(detailReq, detailReq.result_photo_document)}
                        disabled={loadingPreview}
                        className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/50 text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview Photo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf(detailReq, detailReq.result_photo_document, 'photo')}
                        disabled={downloadingId === `${detailReq.id}_photo`}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Photo</span>
                      </button>
                    </div>
                  </div>
                )}

                {substantiveEntries.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {substantiveEntries.map(([k, v]) => (
                          <div
                            key={k}
                            className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-slate-800"
                          >
                            <div className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">
                              {k.replace(/_/g, ' ')}
                            </div>
                            <div className="text-xs font-mono font-bold text-slate-900 dark:text-emerald-300 mt-0.5 break-all">
                              {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
              </div>
              );
            })()}
              </>
            )}

            {String(detailReq.status || '').toLowerCase() === 'completed' && !detailReq.has_result_document && !isTheGreenDomePersonalizationReport(detailReq) && (
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                {detailReq.document_status_message ||
                  detailReq.result_availability_message ||
                  'This service request is marked Completed. No downloadable PDF document is currently attached for this order.'}
              </div>
            )}

            {/* Submitted Parameters & Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(detailReq.submitted_fields || {})
                .filter(([k]) => !['query_review_status', 'customer_query_response', 'customer_query_responded_at', 'pin'].includes(k))
                .map(([k, v]) => (
                  <div
                    key={k}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                      {k.replace(/_/g, ' ')}
                    </div>
                    <div className="text-xs font-mono text-slate-900 dark:text-white mt-0.5 break-all">
                      {String(v || '—')}
                    </div>
                  </div>
                ))}
            </div>

            {/* Supporting Documents & Checklist Verification States */}
            {(detailReq.supporting_documents || []).length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Supporting Documents &amp; Review Checklist
                </div>
                <div className="space-y-2">
                  {(detailReq.supporting_documents || []).map(doc => {
                    const chk: DocumentChecklistEntry | undefined =
                      detailReq.document_review_checklist?.[doc.doc_key] ||
                      detailReq.document_review_checklist?.[doc.id];
                    const chkBadge = getChecklistStatusBadge(chk?.status);
                    return (
                      <div
                        key={doc.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {doc.original_name || doc.file_name || doc.doc_key}
                          </div>
                          {chk?.note && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                              Reviewer Note: {chk.note}
                            </div>
                          )}
                        </div>
                        <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold self-start sm:self-center ${chkBadge.className}`}>
                          {chkBadge.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Query Clarification Submission Box */}
            {detailReq.status === 'query_required' && (
              <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-3">
                <div className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  <span>Submit Clarification / Corrected Document</span>
                </div>
                {detailReq.query_review_status === 'submitted_for_admin_review' ? (
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    Your clarification response has been received and is currently queued for administrator review.
                  </p>
                ) : (
                  <form onSubmit={handleSubmitClarification} className="space-y-3">
                    <textarea
                      rows={3}
                      value={infoNote}
                      onChange={e => setInfoNote(e.target.value)}
                      placeholder="Explain corrections or provide requested details..."
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 text-xs text-slate-900 dark:text-white"
                    />
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="cursor-pointer px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 text-xs font-semibold text-amber-900 dark:text-amber-200 inline-flex items-center gap-1.5">
                        {uploadingInfoDoc ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        <span>Attach Corrected Document</span>
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,.pdf"
                          className="hidden"
                          disabled={uploadingInfoDoc}
                          onChange={e => {
                            void handleUploadClarificationDoc(e.target.files?.[0]);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={submittingInfo}
                        className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        {submittingInfo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                        <span>Submit Clarification</span>
                      </button>
                    </div>
                    {Object.values(infoDocs).length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {Object.values(infoDocs).map(d => (
                          <span key={d.id} className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 text-[11px] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {d.original_name}
                          </span>
                        ))}
                      </div>
                    )}
                  </form>
                )}
              </div>
            )}

            {/* Status History Timeline */}
            {(detailReq.status_history || []).length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Status Timeline</span>
                </div>
                <div className="space-y-2">
                  {(detailReq.status_history || []).map(ev => (
                    <div
                      key={ev.id}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs flex items-start justify-between gap-2"
                    >
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[10px]">
                          {ev.new_status.replace(/_/g, ' ')}
                        </span>
                        <span className="text-[10px] text-slate-400 ml-2">by {ev.actor_type}</span>
                        {ev.remarks && <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{ev.remarks}</p>}
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {ev.created_at ? new Date(ev.created_at).toLocaleString() : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Protected Result PDF Preview Modal */}
      {previewBlobUrl && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl h-[85vh] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{previewTitle}</div>
              <button
                type="button"
                onClick={() => {
                  try {
                    URL.revokeObjectURL(previewBlobUrl);
                  } catch {
                  }
                  setPreviewBlobUrl(null);
                }}
                className="p-1.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-auto p-3">
              {isPdfDocument(previewMimeType, previewTitle) ? (
                <iframe src={previewBlobUrl} title={previewTitle} className="w-full h-full rounded-xl bg-white" />
              ) : (
                <img
                  src={previewBlobUrl}
                  alt={previewTitle}
                  className="max-w-full max-h-full object-contain rounded-xl shadow-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <IdentitySlipModal
        isOpen={Boolean(slipModalRecord)}
        onClose={() => setSlipModalRecord(null)}
        record={slipModalRecord}
      />

      <TrackingLookupResultModal
        isOpen={lookupModalOpen}
        onClose={() => setLookupModalOpen(false)}
        lookup={lookupModalData}
        onOpenSlip={
          lookupModalData &&
          ['completed', 'complete', 'successful', 'success', 'cleared', 'done', 'delivered'].includes(
            String(lookupModalData.status || '').toLowerCase()
          ) &&
          lookupModalReq?.has_result_document
            ? () => {
                if (lookupModalReq?.has_result_document) {
                  void handleDownloadPdf(lookupModalReq);
                }
              }
            : undefined
        }
      />
    </div>
  );
};
