/**
 * @file NinServicesPage.tsx
 * Customer NIN & Identity Services Workspace.
 * Clean, responsive, Light/Dark-mode workflow for NIN Verification (Search Type + Slip Type +
 * Dynamic Specimen Preview & Pricing + Consent + Verify & Debit Wallet + Authentic Report & PDF/Print),
 * alongside BVN, Modification, Enrolment, Additional Services, and Verification History.
 */

import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../../lib/api';
import { isPdfDocument } from '../../lib/resultFormat';
import { navHistory } from '../../lib/navigationHistory';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../lib/idempotency';
import { useAuth } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { useAdminOpsWorkbench } from '../../context/AdminOpsWorkbenchContext';
import {
  VerificationRecord,
  IdentityService,
  SlipTemplateItem,
  ModificationServiceItem,
  ModificationRequestItem,
  EnrolmentOrderItem,
  EnrolmentServiceItem,
  AdditionalServiceCatalogItem,
  AdditionalServiceRequest,
} from '../../types';
import { IdentitySlipModal } from './IdentitySlipModal';
import { TransactionPinModal } from './TransactionPinModal';
import { ModificationSection } from './ModificationSection';
import { EnrolmentSection } from './EnrolmentSection';
import { AdditionalServicesSection } from './AdditionalServicesSection';
import { AdditionalInfoSubmissionSection } from './AdditionalInfoSubmissionSection';
import { DedicatedUnverifiedNoticeCard, UnverifiedServiceKey } from './DedicatedUnverifiedNoticeCard';
import { IdentityConsoleShell } from './nin/IdentityConsoleShell';
import { IdentityOverviewView } from './nin/IdentityOverviewView';
import { ServiceSubmissionCallout } from './nin/ServiceSubmissionCallout';
import { SlipFormatPicker } from './nin/SlipFormatPicker';
import { VerificationHistoryView } from './nin/VerificationHistoryView';
import {
  IdentityHubCategory,
  IdentityNavSelection,
  WalletOverviewSummary,
} from './nin/types';
import {
  downloadVerificationReportPdf,
  extractVerificationReport,
  fetchVerificationPdfBlobUrl,
  printOfficialPdf,
} from '../../lib/pdfReport';
import {
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertCircle,
  Download,
  Printer,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  FileText,
  Phone,
  Eye,
  Loader2,
  Lock,
  X,
  Clock,
  Fingerprint,
  CreditCard,
  Wallet,
} from 'lucide-react';

type HubCategory = IdentityHubCategory;
type NinSearchType = 'nin_v1' | 'phone_v1' | 'demo_v1' | 'vnin_verification';
type BvnSearchMode = 'bvn_number' | 'bvn_retrieval';

export interface DedicatedServiceDirectoryItem {
  key: string;
  label: string;
  subtitle: string;
  badge?: string;
  supported: boolean;
}

export const DEDICATED_11_SERVICES: DedicatedServiceDirectoryItem[] = [
  { key: 'ipe_clearance', label: 'IPE Clearance', subtitle: 'Clear NIN Ticket ID', supported: true },
  { key: 'nin_validation', label: 'NIN Validation', subtitle: 'Validate / Fix NIN Error', supported: true },
  { key: 'nin_personalization', label: 'NIN Personalisation', subtitle: 'Standard, V2 & Express', supported: true },
  { key: 'nin_express_personalization', label: 'Express Personalisation', subtitle: 'Fast-Track Tracking ID', supported: true },
  { key: 'npc_attestation', label: 'NPC Birth Attestation', subtitle: '3-Section Attestation', supported: true },
  { key: 'modification_clearance', label: 'Self-MOD IPE', subtitle: 'Mod Clearance + Slip', supported: true },
  { key: 'nin_tracking', label: 'NIN Tracking', subtitle: 'Not Yet Supported', badge: 'Unavailable', supported: false },
  { key: 'bvn_enroll_adult', label: 'NIN Adult Enrolment', subtitle: 'Adult Biodata + Passport', supported: true },
  { key: 'bvn_enroll_child', label: 'NIN Child Enrolment', subtitle: 'Child Biodata + Passport', supported: true },
  { key: 'bvn_enrolment', label: 'BVN Enrolment', subtitle: 'Not Yet Supported', badge: 'Unavailable', supported: false },
  { key: 'nin_bvn_arrangement', label: 'NIN / BVN Arrangement', subtitle: 'Not Yet Supported', badge: 'Unavailable', supported: false },
  { key: 'additional_info', label: 'Additional Info Submit', subtitle: 'Query & Doc Replies', supported: true },
];

const SUPPORTED_DEDICATED_KEYS = new Set<string>([
  ...DEDICATED_11_SERVICES.map(s => s.key),
  'nin_delinking',
  'nin_express_personalization',
]);

function readServiceFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const h = window.location.hash || '';
    const qIdx = h.indexOf('?');
    if (qIdx !== -1) {
      const params = new URLSearchParams(h.slice(qIdx + 1));
      const svc = params.get('service');
      if (svc && SUPPORTED_DEDICATED_KEYS.has(svc)) return svc;
    }
    const searchParams = new URLSearchParams(window.location.search || '');
    const fromSearch = searchParams.get('service');
    if (fromSearch && SUPPORTED_DEDICATED_KEYS.has(fromSearch)) return fromSearch;
  } catch {
  }
  return null;
}

interface NinServicesPageProps {
  initialServiceView?: string | null;
  onServiceViewConsumed?: () => void;
}

const PENDING_RECOVERY_KEY = 'hambak_pending_nin_recovery';

interface PendingRecoveryAttempt {
  idempotencyKey: string;
  serviceKey: string;
  searchValue?: string;
  slipType?: string;
  slipName?: string;
  startedAt: string;
}

function maskSearchIdentifier(val: string): string {
  const s = String(val || '').trim();
  if (s.length <= 4) return s ? '****' : '';
  return `${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-4)}`;
}

export const NinServicesPage: React.FC<NinServicesPageProps> = ({
  initialServiceView,
  onServiceViewConsumed,
}) => {
  const { user, refreshUser, updateBalance, openPinSetupModal } = useAuth();
  const opsCtx = useAdminOpsWorkbench();
  const isAdminOps = Boolean(opsCtx?.active);
  const { branding } = useCms();
  const companyName = branding?.company_name || 'HAMBAK TECH & SERVICES';
  const [selectedProviderByService, setSelectedProviderByService] = useState<Record<string, string>>({});

  const [activeCategory, setActiveCategory] = useState<HubCategory>(() => {
    const entryCat = navHistory.getCurrentEntry().ninCategory as HubCategory | undefined;
    if (entryCat) return entryCat;
    if (typeof window !== 'undefined') {
      try {
        const h = window.location.hash || '';
        const qIdx = h.indexOf('?');
        if (h.toLowerCase().startsWith('#nin') && qIdx !== -1) {
          const cat = new URLSearchParams(h.slice(qIdx + 1)).get('cat') as HubCategory | null;
          if (cat) return cat;
        }
      } catch {
        // ignore
      }
    }
    return 'overview';
  });
  const [dedicatedService, setDedicatedService] = useState<string | null>(() => {
    if (initialServiceView && SUPPORTED_DEDICATED_KEYS.has(initialServiceView)) {
      return initialServiceView;
    }
    return readServiceFromLocation();
  });
  const [selectedModServiceKey, setSelectedModServiceKey] = useState<string | null>(null);
  const [enrolmentServices, setEnrolmentServices] = useState<EnrolmentServiceItem[]>([]);
  const [additionalCatalog, setAdditionalCatalog] = useState<AdditionalServiceCatalogItem[]>([]);
  const [disabledServiceKeys, setDisabledServiceKeys] = useState<string[]>(() =>
    Array.isArray(user?.service_visibility?.disabled_services)
      ? user!.service_visibility!.disabled_services.map(k => String(k || '').toLowerCase())
      : []
  );
  const [walletSummary, setWalletSummary] = useState<WalletOverviewSummary | null>(null);
  const [services, setServices] = useState<IdentityService[]>([]);
  const [categories, setCategories] = useState<Record<string, IdentityService[]>>({});
  const [slipTemplates, setSlipTemplates] = useState<SlipTemplateItem[]>([]);
  const [previewModalTemplate, setPreviewModalTemplate] = useState<SlipTemplateItem | null>(null);
  const [loadingServices, setLoadingServices] = useState<boolean>(true);

  // NIN Verification Form State (includes NIN Number, Phone Number, Demographic Verification)
  const [ninSearchType, setNinSearchType] = useState<NinSearchType>(() => {
    const entryMode = navHistory.getCurrentEntry().ninMode;
    if (entryMode === 'nin_v1' || entryMode === 'phone_v1' || entryMode === 'demo_v1' || entryMode === 'vnin_verification') {
      return entryMode;
    }
    if (typeof window !== 'undefined') {
      try {
        const h = window.location.hash || '';
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          const m = new URLSearchParams(h.slice(qIdx + 1)).get('mode');
          if (m === 'nin_v1' || m === 'phone_v1' || m === 'demo_v1' || m === 'vnin_verification') return m;
        }
      } catch {
        // ignore
      }
    }
    return 'nin_v1';
  });
  const [ninInputValue, setNinInputValue] = useState<string>('');
  const [demoFirstName, setDemoFirstName] = useState<string>('');
  const [demoLastName, setDemoLastName] = useState<string>('');
  const [demoDob, setDemoDob] = useState<string>('');
  const [demoGender, setDemoGender] = useState<'m' | 'f'>('m');
  const [selectedSlipId, setSelectedSlipId] = useState<string>('');

  // BVN Verification Form State
  const [bvnSearchMode, setBvnSearchMode] = useState<BvnSearchMode>(() => {
    const entryMode = navHistory.getCurrentEntry().ninMode;
    if (entryMode === 'bvn_number' || entryMode === 'bvn_retrieval') {
      return entryMode;
    }
    if (typeof window !== 'undefined') {
      try {
        const h = window.location.hash || '';
        const qIdx = h.indexOf('?');
        if (qIdx !== -1) {
          const m = new URLSearchParams(h.slice(qIdx + 1)).get('mode');
          if (m === 'bvn_number' || m === 'bvn_retrieval') return m;
        }
      } catch {
        // ignore
      }
    }
    return 'bvn_number';
  });
  const [bvnInputValue, setBvnInputValue] = useState<string>('');
  const [bvnFirstName, setBvnFirstName] = useState<string>('');
  const [bvnLastName, setBvnLastName] = useState<string>('');
  const [selectedBvnSlipId, setSelectedBvnSlipId] = useState<string>('');

  const [selectedServiceKey, setSelectedServiceKey] = useState<string>('nin_v1');
  const [formData, setFormData] = useState<Record<string, any>>({
    slip_type: 'ninStandard',
    tier: 'basic',
    gender: 'F',
  });

  const [consentAccepted, setConsentAccepted] = useState<boolean>(false);

  const [modBanks, setModBanks] = useState<Array<{ bank_name: string; price: number }>>([]);
  const [modBanksLoading, setModBanksLoading] = useState<boolean>(false);
  const [modBanksError, setModBanksError] = useState<string | null>(null);
  const prevUserIdRef = React.useRef<string | null>(user?.id ?? null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const verifyIdemp = useIdempotentOperation('VRF');
  const [recoveryAttempt, setRecoveryAttempt] = useState<PendingRecoveryAttempt | null>(() => {
    try {
      const saved = sessionStorage.getItem(PENDING_RECOVERY_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [recovering, setRecovering] = useState<boolean>(false);

  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [verifiedRecord, setVerifiedRecord] = useState<any | null>(null);
  const [pendingVerification, setPendingVerification] = useState<{
    id: string;
    reference: string;
    serviceName: string;
    fulfilmentMode: string;
    slaDueAt?: string | null;
    message: string;
    searchValue?: string;
    slipType?: string;
    slipName?: string;
  } | null>(null);
  const [activeSlipRecord, setActiveSlipRecord] = useState<any | null>(null);
  const [slipModalOpen, setSlipModalOpen] = useState<boolean>(false);
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
  const [inlinePdfBlobUrl, setInlinePdfBlobUrl] = useState<string | null>(null);
  const [loadingInlinePdf, setLoadingInlinePdf] = useState<boolean>(false);
  const [inlinePdfError, setInlinePdfError] = useState<string | null>(null);
  const [photoLoadError, setPhotoLoadError] = useState<boolean>(false);
  const [matchedRecordIdx, setMatchedRecordIdx] = useState<number>(0);

  const [history, setHistory] = useState<VerificationRecord[]>([]);
  const [modHistory, setModHistory] = useState<ModificationRequestItem[]>([]);
  const [enrolmentHistory, setEnrolmentHistory] = useState<EnrolmentOrderItem[]>([]);
  const [additionalHistory, setAdditionalHistory] = useState<AdditionalServiceRequest[]>([]);
  const [historyTabFilter, setHistoryTabFilter] = useState<'instant' | 'nin_mod' | 'bvn_mod' | 'enrolment' | 'additional'>('instant');
  const [ninModServices, setNinModServices] = useState<ModificationServiceItem[]>([]);
  const [bvnModServices, setBvnModServices] = useState<ModificationServiceItem[]>([]);
  const [loadingModServices, setLoadingModServices] = useState<boolean>(true);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [loadingRecordId, setLoadingRecordId] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [pollingRef, setPollingRef] = useState<string | null>(null);
  const [loadingOfficialDocId, setLoadingOfficialDocId] = useState<string | null>(null);
  const [officialDocPreview, setOfficialDocPreview] = useState<{
    name: string;
    mimeType: string;
    blobUrl: string;
  } | null>(null);

  const handleOfficialResultFile = async (
    key: string,
    fileUrl: string,
    filename: string,
    mimeType: string = 'application/pdf',
    mode: 'preview' | 'download' = 'preview'
  ) => {
    try {
      setLoadingOfficialDocId(key);
      setError(null);
      if (mode === 'download') {
        await api.downloadProtectedFile(fileUrl, filename);
      } else {
        const previewTargetUrl = fileUrl.startsWith('/api/')
          ? fileUrl.replace(/([?&])download=1(&|$)/, '$1').replace(/[?&]$/, '')
          : fileUrl;
        const blobUrl = await api.fetchProtectedDocumentBlob(previewTargetUrl);
        setOfficialDocPreview({ name: filename, mimeType, blobUrl });
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load official result document.');
    } finally {
      setLoadingOfficialDocId(null);
    }
  };

  useEffect(() => {
    setPhotoLoadError(false);
    setMatchedRecordIdx(0);
  }, [verifiedRecord]);

  useEffect(() => {
    if (initialServiceView && SUPPORTED_DEDICATED_KEYS.has(initialServiceView)) {
      setDedicatedService(initialServiceView);
      onServiceViewConsumed?.();
    }
  }, [initialServiceView, onServiceViewConsumed]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    return navHistory.subscribe(({ entry, source }) => {
      if (
        source === 'push' &&
        entry.phase === '03' &&
        entry.customerPage === 'nin' &&
        entry.ninCategory === 'overview' &&
        entry.ninService === null
      ) {
        setDedicatedService(null);
        setActiveCategory('overview');
        return;
      }
      if (source !== 'pop' && source !== 'hash') return;
      if (entry.phase && entry.phase !== '03' && entry.phase !== '05') return;
      const h = (window.location.hash || '').toLowerCase();
      if (!h.startsWith('#nin') && entry.customerPage !== 'nin' && entry.phase !== '05') return;

      const svc = readServiceFromLocation();
      if (svc) {
        setDedicatedService(svc);
        return;
      }
      if (entry.ninService && SUPPORTED_DEDICATED_KEYS.has(entry.ninService)) {
        setDedicatedService(entry.ninService);
        return;
      }
      setDedicatedService(null);

      const qIdx = (window.location.hash || '').indexOf('?');
      const hashParams = qIdx !== -1 ? new URLSearchParams((window.location.hash || '').slice(qIdx + 1)) : null;
      const modeParam = hashParams?.get('mode') || entry.ninMode || null;
      if (modeParam === 'nin_v1' || modeParam === 'phone_v1' || modeParam === 'demo_v1' || modeParam === 'vnin_verification') {
        setNinSearchType(modeParam);
      } else if (modeParam === 'bvn_number' || modeParam === 'bvn_retrieval') {
        setBvnSearchMode(modeParam);
      }

      const catParam = hashParams?.get('cat') as HubCategory | null;
      if (catParam) {
        setActiveCategory(catParam);
        return;
      }
      if (entry.ninCategory) {
        setActiveCategory(entry.ninCategory as HubCategory);
      } else {
        setActiveCategory('overview');
      }
    });
  }, []);

  useEffect(() => {
    if (Array.isArray(user?.service_visibility?.disabled_services)) {
      setDisabledServiceKeys(
        user!.service_visibility!.disabled_services.map(k => String(k || '').toLowerCase())
      );
    }
  }, [user?.service_visibility]);

  useEffect(() => {
    loadCatalog();
  }, [user?.id]);

  useEffect(() => {
    const currentId = user?.id ?? null;
    if (prevUserIdRef.current !== null && prevUserIdRef.current !== currentId) {
      setNinInputValue('');
      setBvnInputValue('');
      setDemoFirstName('');
      setDemoLastName('');
      setDemoDob('');
      setBvnFirstName('');
      setBvnLastName('');
      setConsentAccepted(false);
      setVerifiedRecord(null);
      setPendingVerification(null);
      setActiveSlipRecord(null);
      setSlipModalOpen(false);
      setPinModalOpen(false);
      setHistory([]);
    }
    prevUserIdRef.current = currentId;
    if (user?.id) {
      loadHistory();
    }
  }, [user?.id, historySearch]);

  const loadCatalog = async () => {
    try {
      setLoadingServices(true);
      setLoadingModServices(true);
      const [verRes, modRes, enrRes, addRes, bankRes, walletRes, visRes] = await Promise.allSettled([
        api.getVerificationServices(),
        api.getModificationServices(),
        api.getEnrolmentServices(),
        api.getAdditionalServicesCatalog(),
        api.getBvnModificationBanks(),
        api.getWalletSummary(),
        user?.id ? api.getMyServiceVisibility() : Promise.resolve(null),
      ]);

      const visVal = visRes.status === 'fulfilled' ? visRes.value : null;
      if (visVal && Array.isArray(visVal.disabled_services)) {
        setDisabledServiceKeys(visVal.disabled_services.map(k => String(k || '').toLowerCase()));
      }

      const modVal = modRes.status === 'fulfilled' ? modRes.value : null;
      if (modVal?.success) {
        setNinModServices(modVal.nin_modification || []);
        setBvnModServices(modVal.bvn_modification || []);
      }

      const enrVal = enrRes.status === 'fulfilled' ? enrRes.value : null;
      if (enrVal?.success) {
        setEnrolmentServices(Array.isArray(enrVal.services) ? enrVal.services : []);
      } else {
        setEnrolmentServices([]);
      }

      const addVal = addRes.status === 'fulfilled' ? addRes.value : null;
      if (addVal?.success) {
        setAdditionalCatalog(Array.isArray(addVal.services) ? addVal.services : []);
      } else {
        // Fail closed so a network error never leaves stale restricted services visible
        setAdditionalCatalog([]);
      }

      const bankVal = bankRes.status === 'fulfilled' ? bankRes.value : null;
      if (bankVal?.success && Array.isArray(bankVal.data)) {
        setModBanks(bankVal.data);
      }

      const walletVal = walletRes.status === 'fulfilled' ? walletRes.value : null;
      if (walletVal?.success) {
        setWalletSummary({
          totalSpent: walletVal.totalSpent,
          totalFunded: walletVal.totalFunded,
          bankDetails: walletVal.bankDetails,
        });
      }

      const res = verRes.status === 'fulfilled' ? verRes.value : null;
      if (res && res.success) {
        setServices(res.services || []);
        setCategories(res.categories || {});
        let templates: SlipTemplateItem[] = res.slipTemplates || [];
        if (templates.length === 0) {
          const st = await api.getSlipTemplates().catch(() => null);
          if (st?.templates) templates = st.templates;
        }
        setSlipTemplates(templates);

        const activeNinSlipsList = templates
          .filter(t => t.category === 'NIN' && t.is_active !== false)
          .sort((a, b) => a.display_order - b.display_order);

        if (activeNinSlipsList.length > 0 && !selectedSlipId) {
          const recommended = activeNinSlipsList.find(s => s.is_recommended) || activeNinSlipsList[0];
          setSelectedSlipId(recommended.id);
        }

        const activeBvnSlipsList = templates
          .filter(t => t.category === 'BVN' && t.is_active !== false)
          .sort((a, b) => a.display_order - b.display_order);

        if (activeBvnSlipsList.length > 0 && !selectedBvnSlipId) {
          const recommendedBvn = activeBvnSlipsList.find(s => s.is_recommended) || activeBvnSlipsList[0];
          setSelectedBvnSlipId(recommendedBvn.id);
        }
      }
    } catch (e) {
      console.warn('Unable to load identity services catalog:', e);
    } finally {
      setLoadingServices(false);
      setLoadingModServices(false);
    }
  };

  const loadHistory = async () => {
    try {
      setHistoryLoading(true);
      const [verRes, modRes, enrRes, addRes] = await Promise.all([
        api.getVerificationHistory(undefined, historySearch.trim() || undefined),
        api.getModificationHistory({
          identity_type: 'ALL',
          search: historySearch.trim() || undefined,
          limit: 50,
        }).catch(() => null),
        api.getEnrolmentHistory({
          search: historySearch.trim() || undefined,
          limit: 50,
        }).catch(() => null),
        api.getAdditionalServiceHistory({
          search: historySearch.trim() || undefined,
          limit: 50,
        }).catch(() => null),
      ]);
      if (verRes && verRes.success) {
        setHistory(verRes.verifications || []);
      }
      if (modRes && modRes.success) {
        setModHistory(modRes.requests || []);
      }
      if (enrRes && enrRes.success) {
        setEnrolmentHistory(enrRes.orders || []);
      }
      if (addRes && addRes.success) {
        setAdditionalHistory(addRes.requests || []);
      }
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (selectedServiceKey === 'bvn_modification' && modBanks.length === 0 && !modBanksLoading && !modBanksError) {
      setModBanksLoading(true);
      api.getBvnModificationBanks()
        .then(res => {
          if (res.success && Array.isArray(res.data) && res.data.length > 0) {
            setModBanks(res.data);
          } else {
            setModBanksError('Bank list is temporarily unavailable. Please try again shortly.');
          }
        })
        .catch(() => {
          setModBanksError('Unable to load available banks right now. Please refresh and try again.');
        })
        .finally(() => {
          setModBanksLoading(false);
        });
    }
  }, [selectedServiceKey, modBanks.length, modBanksLoading, modBanksError]);

  const activeNinSlips = useMemo(() => {
    return slipTemplates
      .filter(t => t.category === 'NIN' && t.is_active !== false)
      .sort((a, b) => a.display_order - b.display_order);
  }, [slipTemplates]);

  const activeBvnSlips = useMemo(() => {
    return slipTemplates
      .filter(t => t.category === 'BVN' && t.is_active !== false)
      .sort((a, b) => a.display_order - b.display_order);
  }, [slipTemplates]);

  useEffect(() => {
    if (activeNinSlips.length === 0) return;
    const exists = activeNinSlips.some(s => s.id === selectedSlipId || s.slip_code === selectedSlipId);
    if (!selectedSlipId || !exists) {
      const recommended = activeNinSlips.find(s => s.is_recommended) || activeNinSlips[0];
      setSelectedSlipId(recommended.id);
    }
  }, [activeNinSlips, selectedSlipId]);

  useEffect(() => {
    if (activeBvnSlips.length === 0) return;
    const exists = activeBvnSlips.some(s => s.id === selectedBvnSlipId || s.slip_code === selectedBvnSlipId);
    if (!selectedBvnSlipId || !exists) {
      const recommended = activeBvnSlips.find(s => s.is_recommended) || activeBvnSlips[0];
      setSelectedBvnSlipId(recommended.id);
    }
  }, [activeBvnSlips, selectedBvnSlipId]);

  const selectedNinSlip = useMemo(() => {
    return activeNinSlips.find(s => s.id === selectedSlipId || s.slip_code === selectedSlipId) || activeNinSlips[0] || null;
  }, [activeNinSlips, selectedSlipId]);

  const selectedBvnSlip = useMemo(() => {
    return activeBvnSlips.find(s => s.id === selectedBvnSlipId || s.slip_code === selectedBvnSlipId) || activeBvnSlips[0] || null;
  }, [activeBvnSlips, selectedBvnSlipId]);

  const enabledServices = useMemo(() => {
    return services.filter(s => s.enabled !== false);
  }, [services]);

  const ninNumberServiceKey = useMemo(() => {
    for (const k of ['nin_v1', 'nin_v2', 'nin_v3']) {
      if (enabledServices.some(s => s.key === k)) return k;
    }
    return 'nin_v1';
  }, [enabledServices]);

  const ninPhoneServiceKey = useMemo(() => {
    for (const k of ['phone_v1', 'phone_v2', 'phone_v3']) {
      if (enabledServices.some(s => s.key === k)) return k;
    }
    return 'phone_v1';
  }, [enabledServices]);

  const ninDemoServiceKey = useMemo(() => {
    for (const k of ['demo_v1', 'demo_v2', 'demo_v3']) {
      if (enabledServices.some(s => s.key === k)) return k;
    }
    return 'demo_v1';
  }, [enabledServices]);

  const vninAvailable = useMemo(() => {
    if (services.length === 0) return false;
    return enabledServices.some(s => s.key === 'vnin_verification');
  }, [services.length, enabledServices]);

  const ninTargetServiceKey =
    ninSearchType === 'phone_v1'
      ? ninPhoneServiceKey
      : ninSearchType === 'demo_v1'
      ? ninDemoServiceKey
      : ninSearchType === 'vnin_verification'
      ? 'vnin_verification'
      : ninNumberServiceKey;

  const bvnServicesList = useMemo(() => {
    return (categories.bvn_verification || services.filter(s => s.category === 'bvn_verification'))
      .filter(s => s.enabled !== false);
  }, [categories, services]);

  const bvnNumberServiceKey = useMemo(() => {
    const preferred = ['bvn_v1', 'bvn_v2', 'bvn_v3'];
    for (const k of preferred) {
      if (bvnServicesList.some(s => s.key === k)) return k;
    }
    return bvnServicesList.find(s => s.key !== 'bvn_retrieval')?.key || 'bvn_v1';
  }, [bvnServicesList]);

  const bvnRetrievalAvailable = useMemo(() => {
    if (services.length === 0) return true;
    return bvnServicesList.some(s => s.key === 'bvn_retrieval');
  }, [services.length, bvnServicesList]);

  const bvnTargetServiceKey = bvnSearchMode === 'bvn_retrieval' ? 'bvn_retrieval' : bvnNumberServiceKey;

  const demoVerificationAvailable = useMemo(() => {
    if (services.length === 0) return true;
    return ['demo_v1', 'demo_v2', 'demo_v3'].some(k => enabledServices.some(s => s.key === k));
  }, [services.length, enabledServices]);

  const activeServiceKey =
    activeCategory === 'nin_verify'
      ? ninTargetServiceKey
      : activeCategory === 'bvn_verify'
      ? bvnTargetServiceKey
      : selectedServiceKey;

  const currentService = useMemo(() => {
    return (
      services.find(s => s.key === activeServiceKey) ||
      services[0] || {
        key: activeServiceKey,
        name:
          ninSearchType === 'phone_v1'
            ? 'NIN Search via Phone Number'
            : ninSearchType === 'demo_v1'
            ? 'NIN Verification via Demographic Data'
            : ninSearchType === 'vnin_verification'
            ? 'Virtual NIN (VNIN) Verification'
            : activeServiceKey === 'bvn_retrieval'
            ? 'BVN Retrieval via Phone Number'
            : activeServiceKey.startsWith('bvn_')
            ? 'BVN Verification'
            : 'NIN Verification',
        category: activeCategory === 'bvn_verify' ? 'bvn_verification' : 'nin_verification',
        price: isAdminOps ? 0 : activeServiceKey === 'bvn_retrieval' ? 1500 : activeCategory === 'bvn_verify' ? 250 : 150,
        required_fields:
          activeServiceKey.startsWith('phone_') || activeServiceKey === 'bvn_retrieval'
            ? ['phone', 'slip_type']
            : activeServiceKey.startsWith('demo_')
            ? ['firstname', 'lastname', 'dob', 'gender', 'slip_type']
            : activeServiceKey.startsWith('bvn_')
            ? ['bvn', 'slip_type']
            : ['nin', 'slip_type'],
        description:
          activeCategory === 'bvn_verify'
            ? 'Verify Bank Verification Number details and generate an authorized BVN slip report.'
            : 'Verify National Identification Number details.',
        slip_type_supported: activeServiceKey !== 'vnin_verification',
      }
    );
  }, [services, activeServiceKey, activeCategory, ninSearchType, isAdminOps]);

  const getSelectedProviderOption = (srv: IdentityService | null | undefined) => {
    if (!isAdminOps || !srv) return null;
    const opts = srv.provider_options || [];
    if (opts.length === 0) return null;
    const chosenId = selectedProviderByService[srv.key] || srv.selected_provider_id || srv.provider_id;
    return opts.find(o => o.provider_id === chosenId) || opts.find(o => o.is_default) || opts[0] || null;
  };

  const selectedProviderOption = useMemo(
    () => getSelectedProviderOption(currentService),
    [isAdminOps, currentService, selectedProviderByService]
  );

  const selectedProviderId = isAdminOps
    ? selectedProviderOption?.provider_id ||
      (currentService as any)?.selected_provider_id ||
      (currentService as any)?.provider_id ||
      undefined
    : undefined;

  const getEffectiveServiceCharge = (srv: IdentityService | null | undefined): number => {
    if (!srv) return 0;
    if (isAdminOps) {
      const opt = getSelectedProviderOption(srv);
      if (opt) {
        return Number(opt.price ?? opt.total_charge ?? opt.provider_cost ?? 0);
      }
    }
    return Number((srv as any).price ?? (srv as any).selling_price ?? 0);
  };

  const computeBvnSlipPrice = (slip: SlipTemplateItem | null): number => {
    if (isAdminOps) {
      return getEffectiveServiceCharge(currentService);
    }
    const servicePrice = Number((currentService as any).price ?? (currentService as any).selling_price ?? 0);
    if (bvnSearchMode === 'bvn_retrieval') {
      return servicePrice > 0 ? servicePrice : 1200;
    }
    const slipPrice =
      slip?.price !== null && slip?.price !== undefined && Number(slip.price) > 0
        ? Number(slip.price)
        : 0;
    if ((currentService as any).slip_type_supported === false && servicePrice > 0) {
      return servicePrice;
    }
    return slipPrice > 0 ? slipPrice : servicePrice;
  };

  const finalCharge = useMemo(() => {
    if (isAdminOps) {
      return getEffectiveServiceCharge(currentService);
    }
    const servicePrice = Number((currentService as any).price ?? (currentService as any).selling_price ?? 0);
    if (activeCategory === 'nin_verify') {
      if ((currentService as any).slip_type_supported === false && servicePrice > 0) {
        return servicePrice;
      }
      if (selectedNinSlip?.price !== null && selectedNinSlip?.price !== undefined && Number(selectedNinSlip.price) > 0) {
        return Number(selectedNinSlip.price);
      }
    }
    if (activeCategory === 'bvn_verify') {
      return computeBvnSlipPrice(selectedBvnSlip);
    }
    return servicePrice;
  }, [isAdminOps, activeCategory, selectedNinSlip, selectedBvnSlip, currentService, bvnSearchMode, selectedProviderByService]);

  const walletBalance = isAdminOps ? Number(opsCtx?.opsBalance ?? 0) : Number(user?.wallet_balance ?? 0);
  const isTgdDirectWallet = isAdminOps && String(selectedProviderId || '').toLowerCase() === 'thegreendome';
  const tgdWallet = opsCtx?.theGreenDomeWallet;
  const tgdUnavailable = isTgdDirectWallet && (!tgdWallet || !tgdWallet.reachable || tgdWallet.balance === null);
  const activeWalletBalance = isTgdDirectWallet ? Number(tgdWallet?.balance ?? 0) : walletBalance;
  const insufficientBalance = isTgdDirectWallet
    ? (tgdUnavailable || activeWalletBalance < finalCharge)
    : walletBalance < finalCharge;

  const syncWalletBalance = (nextBal?: number | null) => {
    if (isTgdDirectWallet) {
      void opsCtx?.refreshTheGreenDomeWallet?.();
      return;
    }
    if (typeof nextBal === 'number' && Number.isFinite(nextBal)) {
      if (isAdminOps) opsCtx?.refreshOpsWallet(nextBal);
      else updateBalance(nextBal);
    } else if (isAdminOps) {
      opsCtx?.refreshOpsWallet();
    }
  };

  const refreshActiveWallet = () => {
    if (isAdminOps) {
      if (isTgdDirectWallet) {
        void opsCtx?.refreshTheGreenDomeWallet?.();
      } else {
        opsCtx?.refreshOpsWallet();
      }
      return Promise.resolve();
    }
    return refreshUser();
  };

  const resetIdempotency = () => {
    verifyIdemp.retireKey();
  };

  const handleFieldChange = (field: string, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setError(null);
  };

  const pendingQueryCount = useMemo(() => {
    const all = [...modHistory, ...enrolmentHistory, ...additionalHistory];
    return all.filter(
      item =>
        String(item.status || '').toLowerCase() === 'query_required' &&
        String(item.query_review_status || '').toLowerCase() !== 'submitted_for_admin_review'
    ).length;
  }, [modHistory, enrolmentHistory, additionalHistory]);

  const getNinRouteBase = () => {
    const curPhase = navHistory.getCurrentEntry().phase;
    const isStandaloneIdentity = curPhase === '05';
    return {
      phase: isStandaloneIdentity ? '05' : '03',
      hashBase: isStandaloneIdentity ? '/#identity' : '/#nin',
    };
  };

  const openDedicatedService = (serviceKey: string | null) => {
    setDedicatedService(serviceKey);
    setVerifiedRecord(null);
    setError(null);
    setSuccessMessage(null);
    if (typeof window !== 'undefined' && !isAdminOps) {
      const { phase, hashBase } = getNinRouteBase();
      const nextUrl = serviceKey
        ? `${hashBase}?service=${encodeURIComponent(serviceKey)}`
        : (activeCategory !== 'overview' ? `${hashBase}?cat=${encodeURIComponent(activeCategory)}` : hashBase);
      navHistory.pushRoute(
        {
          phase,
          ...(phase === '03' ? { customerPage: 'nin' } : {}),
          ninCategory: activeCategory,
          ninService: serviceKey,
          ninMode: null,
        },
        nextUrl
      );
    }
  };

  const handleSwitchCategory = (cat: HubCategory, modeOverride?: string | null) => {
    setDedicatedService(null);
    setActiveCategory(cat);
    setVerifiedRecord(null);
    setPendingVerification(null);
    setError(null);
    setSuccessMessage(null);
    resetIdempotency();
    if (typeof window !== 'undefined' && !isAdminOps) {
      const { phase, hashBase } = getNinRouteBase();
      const activeMode =
        modeOverride !== undefined
          ? modeOverride
          : cat === 'nin_verify'
          ? ninSearchType
          : cat === 'bvn_verify'
          ? bvnSearchMode
          : null;
      const params = new URLSearchParams();
      if (cat !== 'overview') {
        params.set('cat', cat);
      }
      if (activeMode && (cat === 'nin_verify' || cat === 'bvn_verify')) {
        params.set('mode', activeMode);
      }
      const qs = params.toString();
      const nextUrl = qs ? `${hashBase}?${qs}` : hashBase;
      navHistory.pushRoute(
        {
          phase,
          ...(phase === '03' ? { customerPage: 'nin' } : {}),
          ninCategory: cat,
          ninService: null,
          ninMode: activeMode,
        },
        nextUrl
      );
    }

    if (cat === 'nin_verify') setSelectedServiceKey(ninTargetServiceKey);
    if (cat === 'bvn_verify') setSelectedServiceKey(bvnTargetServiceKey);
    if (cat === 'nin_mod') {
      const firstMod = (ninModServices || categories.nin_modification || [])[0];
      setSelectedServiceKey(firstMod?.key || 'nin_mod_name');
    }
    if (cat === 'nin_mod' || cat === 'bvn_mod') {
      void api.getModificationServices().then(modRes => {
        if (modRes?.success) {
          setNinModServices(modRes.nin_modification || []);
          setBvnModServices(modRes.bvn_modification || []);
        }
      }).catch(() => {});
    }
    if (cat === 'additional') {
      const firstAdd = (categories.additional_services || []).filter(s => !s.key.toLowerCase().startsWith('demo_'))[0];
      setSelectedServiceKey(firstAdd?.key || '');
    }
  };

  const handleConsoleNavigate = (selection: IdentityNavSelection) => {
    if (selection.dedicatedService) {
      setSelectedModServiceKey(null);
      openDedicatedService(selection.dedicatedService);
      return;
    }

    if (selection.ninSearchType) {
      setNinSearchType(selection.ninSearchType);
      setNinInputValue('');
    }
    if (selection.bvnSearchMode) {
      setBvnSearchMode(selection.bvnSearchMode);
      setBvnInputValue('');
    }
    if (selection.modServiceKey !== undefined) {
      setSelectedModServiceKey(selection.modServiceKey);
    } else if (selection.category !== 'nin_mod' && selection.category !== 'bvn_mod') {
      setSelectedModServiceKey(null);
    }
    if (selection.historyTab) {
      setHistoryTabFilter(selection.historyTab);
    }

    const nextCategory = selection.category || 'overview';
    const nextMode =
      nextCategory === 'nin_verify'
        ? (selection.ninSearchType || ninSearchType)
        : nextCategory === 'bvn_verify'
        ? (selection.bvnSearchMode || bvnSearchMode)
        : null;

    if (nextCategory === 'overview') {
      setDedicatedService(null);
      setActiveCategory('overview');
      setVerifiedRecord(null);
      setPendingVerification(null);
      setError(null);
      setSuccessMessage(null);
      resetIdempotency();
      if (typeof window !== 'undefined' && !isAdminOps) {
        const { phase, hashBase } = getNinRouteBase();
        navHistory.pushRoute(
          {
            phase,
            ...(phase === '03' ? { customerPage: 'nin' } : {}),
            ninCategory: 'overview',
            ninService: null,
            ninMode: null,
          },
          hashBase
        );
      }
      return;
    }

    handleSwitchCategory(nextCategory, nextMode);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || verifyIdemp.isInFlight()) return;

    setError(null);
    setSuccessMessage(null);

    if (!consentAccepted) {
      setError('Please confirm that you have obtained authorization from the individual before submitting.');
      return;
    }

    if (activeCategory === 'nin_verify') {
      if ((currentService as any).slip_type_supported !== false && !selectedNinSlip) {
        setError('No active slip format is currently available. Please contact support.');
        return;
      }
      if (ninSearchType === 'demo_v1') {
        if (!demoFirstName.trim() || !demoLastName.trim()) {
          setError('Please enter both First Name and Surname for Demographic Verification.');
          return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(demoDob)) {
          setError('Please select a valid Date of Birth (YYYY-MM-DD) for Demographic Verification.');
          return;
        }
      } else if (ninSearchType === 'vnin_verification') {
        const digitsOnly = ninInputValue.replace(/\s+/g, '');
        if (!/^\d{11}$/.test(digitsOnly)) {
          setError('Please enter a valid 11-digit NIN for VNIN slip verification.');
          return;
        }
      } else {
        const digitsOnly = ninInputValue.replace(/\s+/g, '');
        if (ninSearchType === 'nin_v1') {
          if (!/^\d{11}$/.test(digitsOnly)) {
            setError('Please enter a valid 11-digit National Identification Number (NIN).');
            return;
          }
        } else {
          if (!/^\d{11}$/.test(digitsOnly)) {
            setError('Please enter a valid 11-digit Nigerian Phone Number (e.g. 08012345678).');
            return;
          }
        }
      }
      if (insufficientBalance) {
        setError(
          isTgdDirectWallet
            ? (tgdUnavailable
              ? `TheGreenDome live wallet balance is unavailable${tgdWallet?.error ? ` (${tgdWallet.error})` : ''}. Request blocked — your HAMBAK Operations Wallet will NOT be charged.`
              : `Insufficient TheGreenDome account balance. Available: ₦${activeWalletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please fund your TheGreenDome account directly. HAMBAK Operations Wallet will NOT be charged.`)
            : `Insufficient wallet balance. Available: ₦${walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please fund your wallet.`
        );
        return;
      }
    } else if (activeCategory === 'bvn_verify') {
      if (bvnSearchMode === 'bvn_number' && !selectedBvnSlip) {
        setError('No active BVN slip format is currently available. Please contact support.');
        return;
      }
      const digitsOnly = bvnInputValue.replace(/\s+/g, '');
      if (bvnSearchMode === 'bvn_number') {
        if (!/^\d{11}$/.test(digitsOnly)) {
          setError('Please enter a valid 11-digit Bank Verification Number (BVN).');
          return;
        }
      } else {
        if (!bvnFirstName.trim() || !bvnLastName.trim()) {
          setError('Please enter both First Name and Last Name for BVN Retrieval.');
          return;
        }
        if (!/^\d{11}$/.test(digitsOnly)) {
          setError('Please enter a valid 11-digit Phone Number linked to the BVN (e.g. 08012345678).');
          return;
        }
      }
      if (insufficientBalance) {
        setError(
          isTgdDirectWallet
            ? (tgdUnavailable
              ? `TheGreenDome live wallet balance is unavailable${tgdWallet?.error ? ` (${tgdWallet.error})` : ''}. Request blocked — your HAMBAK Operations Wallet will NOT be charged.`
              : `Insufficient TheGreenDome account balance. Available: ₦${activeWalletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please fund your TheGreenDome account directly. HAMBAK Operations Wallet will NOT be charged.`)
            : `Insufficient wallet balance. Available: ₦${walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please fund your wallet.`
        );
        return;
      }
    } else {
      for (const field of currentService.required_fields || []) {
        if (!formData[field] || String(formData[field]).trim() === '') {
          setError(`Please complete the required field: ${field.replace(/_/g, ' ').toUpperCase()}.`);
          return;
        }
      }
      if (formData.nin && !/^\d{11}$/.test(String(formData.nin).trim()) && currentService.key !== 'vnin_verification') {
        setError('National Identification Number (NIN) must be exactly 11 digits.');
        return;
      }
      if (formData.bvn && !/^\d{11}$/.test(String(formData.bvn).trim())) {
        setError('Bank Verification Number (BVN) must be exactly 11 digits.');
        return;
      }
    }

    if (isAdminOps) {
      if (selectedProviderOption && !selectedProviderOption.executable) {
        setError(selectedProviderOption.unavailable_reason || 'Selected provider route is not configured for Admin Operations.');
        return;
      }
      if ((currentService as any).cost_configured === false || finalCharge <= 0) {
        setError((currentService as any).cost_error || 'Verified provider API cost is not configured for this service.');
        return;
      }
      if (insufficientBalance) {
        setError(
          isTgdDirectWallet
            ? (tgdUnavailable
              ? `TheGreenDome live wallet balance is unavailable${tgdWallet?.error ? ` (${tgdWallet.error})` : ''}. Request blocked — your HAMBAK Operations Wallet will NOT be charged.`
              : `Insufficient TheGreenDome account balance. Available: ₦${activeWalletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please fund your TheGreenDome account directly. HAMBAK Operations Wallet will NOT be charged.`)
            : `Insufficient Operations Wallet balance. Available: ₦${walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Required: ₦${finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}.`
        );
        return;
      }
    }

    if (!user?.has_transaction_pin || user?.requires_pin_setup) {
      setError('Please activate your Transaction PIN first to authorize identity verifications.');
      openPinSetupModal();
      return;
    }
    setPinModalOpen(true);
  };

  const clearRecoveryAttempt = () => {
    setRecoveryAttempt(null);
    try {
      sessionStorage.removeItem(PENDING_RECOVERY_KEY);
    } catch {
    }
  };

  const saveRecoveryAttempt = (attempt: PendingRecoveryAttempt) => {
    setRecoveryAttempt(attempt);
    try {
      sessionStorage.setItem(PENDING_RECOVERY_KEY, JSON.stringify(attempt));
    } catch {
    }
  };

  const applyRecoveredRecord = (
    rec: any,
    fallbackMeta?: { serviceKey?: string; searchValue?: string; slipType?: string; slipName?: string | null }
  ) => {
    const recordObj = rec.record || {};
    const resultData = rec.result || recordObj.result || {};
    const recordPayload = {
      id: rec.recordId || recordObj.id,
      data: resultData,
      result: resultData,
      service_key: recordObj.service_key || fallbackMeta?.serviceKey || activeServiceKey,
      type: recordObj.type || currentService.category,
      search_value: recordObj.search_value || fallbackMeta?.searchValue || '',
      reference: rec.reference || recordObj.reference,
      slip_type: rec.slip_type || recordObj.slip_type || fallbackMeta?.slipType,
      slip_name: rec.slip_name || fallbackMeta?.slipName,
      has_original_pdf: Boolean(
        rec.has_original_pdf ||
          recordObj.has_original_pdf ||
          rec.has_result_document ||
          recordObj.has_result_document ||
          rec.result_document?.file_url ||
          recordObj.result_document?.file_url ||
          resultData?.pdf_base64 ||
          resultData?.pdf_url
      ),
      has_result_document: Boolean(
        rec.has_result_document ||
          recordObj.has_result_document ||
          rec.result_document?.file_url ||
          recordObj.result_document?.file_url
      ),
      result_document: rec.result_document ?? recordObj.result_document ?? null,
      secondary_result_document: rec.secondary_result_document ?? recordObj.secondary_result_document ?? null,
      result_photo_document: rec.result_photo_document ?? recordObj.result_photo_document ?? null,
      fulfilment_mode: rec.fulfilment_mode || recordObj.fulfilment_mode || 'provider_instant',
      result_availability_state: rec.result_availability_state ?? recordObj.result_availability_state ?? null,
      status: 'completed',
      verified_at: recordObj.created_at || new Date().toISOString(),
      created_at: recordObj.created_at || new Date().toISOString(),
    };
    setVerifiedRecord(recordPayload);
    setActiveSlipRecord(recordPayload);
    if (typeof rec.newBalance === 'number') {
      syncWalletBalance(rec.newBalance);
    }
    clearRecoveryAttempt();
    resetIdempotency();
    void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
  };

  const handleRecoverAttempt = async (attemptOverride?: PendingRecoveryAttempt) => {
    const target = attemptOverride || recoveryAttempt;
    if (!target || recovering) return;

    setRecovering(true);
    setError(null);
    try {
      const rec = await api.recoverVerification({ idempotencyKey: target.idempotencyKey });
      if (rec && rec.found) {
        if (rec.status === 'completed') {
          applyRecoveredRecord(rec, target);
          setSuccessMessage(
            `Recovered completed verification result safely (Ref: ${rec.reference}) without any duplicate charge.`
          );
          return;
        }
        if (rec.status === 'failed') {
          if (typeof rec.newBalance === 'number') {
            syncWalletBalance(rec.newBalance);
          }
          clearRecoveryAttempt();
          resetIdempotency();
          setError('The previous verification attempt did not succeed and your wallet was automatically refunded.');
          void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
          return;
        }
        if (rec.status === 'pending') {
          setError(
            `Verification is still finalizing on the server (Ref: ${rec.reference || target.idempotencyKey}). Please wait a moment and click Recover Result again.`
          );
          return;
        }
      }
      setError('No completed transaction was found for that interrupted request. Your wallet was not debited or check Verification History.');
      clearRecoveryAttempt();
      resetIdempotency();
    } catch (recErr: any) {
      setError(recErr?.message || 'Unable to check recovery status right now. Please check Verification History.');
    } finally {
      setRecovering(false);
    }
  };

  const executeVerification = async (verifiedPin?: string) => {
    if (!verifyIdemp.tryEnterFlight()) return;
    setSubmitting(true);
    setError(null);
    setSuccessMessage(null);
    setPendingVerification(null);

    const cleanSearchVal =
      activeCategory === 'nin_verify'
        ? ninSearchType === 'demo_v1'
          ? `${demoFirstName.trim().toUpperCase()} ${demoLastName.trim().toUpperCase()} (${demoDob})`
          : ninInputValue.replace(/\s+/g, '')
        : activeCategory === 'bvn_verify'
        ? bvnInputValue.replace(/\s+/g, '')
        : String(formData.nin || formData.bvn || formData.phone || '').trim();
    const targetKey =
      activeCategory === 'nin_verify'
        ? ninTargetServiceKey
        : activeCategory === 'bvn_verify'
        ? bvnTargetServiceKey
        : currentService.key;
    const resolvedSlipType =
      activeCategory === 'nin_verify'
        ? (ninSearchType === 'vnin_verification' ? 'ninVnin' : selectedNinSlip?.slip_code)
        : activeCategory === 'bvn_verify'
        ? (bvnSearchMode === 'bvn_retrieval' ? undefined : selectedBvnSlip?.slip_code)
        : formData.slip_type;
    const resolvedSlipName =
      activeCategory === 'nin_verify'
        ? (ninSearchType === 'vnin_verification' ? 'VNIN Slip' : selectedNinSlip?.name)
        : activeCategory === 'bvn_verify'
        ? (bvnSearchMode === 'bvn_retrieval' ? 'BVN Retrieval Report' : selectedBvnSlip?.name)
        : currentService.name;

    const opSig = buildOperationSignature([
      'executeIdentity',
      user?.id || '',
      activeCategory,
      targetKey,
      selectedProviderId || '',
      cleanSearchVal,
      resolvedSlipType || '',
      finalCharge,
      consentAccepted,
      activeCategory === 'nin_verify' && ninSearchType === 'demo_v1'
        ? { demoFirstName, demoLastName, demoDob, demoGender }
        : activeCategory === 'bvn_verify' && bvnSearchMode === 'bvn_retrieval'
        ? { bvnFirstName, bvnLastName }
        : activeCategory !== 'nin_verify' && activeCategory !== 'bvn_verify'
        ? formData
        : null,
    ]);
    const activeIkey = verifyIdemp.acquireKey(opSig, 'VRF');

    const attemptSnapshot: PendingRecoveryAttempt = {
      idempotencyKey: activeIkey,
      serviceKey: targetKey,
      searchValue: maskSearchIdentifier(cleanSearchVal),
      slipType: resolvedSlipType,
      slipName: resolvedSlipName,
      startedAt: new Date().toISOString(),
    };
    saveRecoveryAttempt(attemptSnapshot);

    try {
      const payload: Record<string, any> =
        activeCategory === 'nin_verify'
          ? ninSearchType === 'demo_v1'
            ? {
                search_type: 'demo',
                firstname: demoFirstName.trim().toUpperCase(),
                lastname: demoLastName.trim().toUpperCase(),
                dob: demoDob,
                gender: demoGender,
                slip_type: selectedNinSlip?.slip_code || 'ninStandard',
                slip_template_id: selectedNinSlip?.id,
                idempotency_key: activeIkey,
              }
            : ninSearchType === 'vnin_verification'
            ? {
                search_type: 'vnin',
                tier: 'vnin',
                nin: cleanSearchVal,
                slip_type: 'ninVnin',
                slip_template_id: selectedNinSlip?.id,
                idempotency_key: activeIkey,
              }
            : {
                search_type: ninSearchType === 'phone_v1' ? 'phone' : 'nin',
                nin: ninSearchType === 'nin_v1' ? cleanSearchVal : undefined,
                phone: ninSearchType === 'phone_v1' ? cleanSearchVal : undefined,
                slip_type: selectedNinSlip?.slip_code || 'ninStandard',
                slip_template_id: selectedNinSlip?.id,
                idempotency_key: activeIkey,
              }
          : activeCategory === 'bvn_verify'
          ? {
              search_type: bvnSearchMode === 'bvn_retrieval' ? 'phone' : 'bvn',
              bvn: bvnSearchMode === 'bvn_number' ? cleanSearchVal : undefined,
              phone: bvnSearchMode === 'bvn_retrieval' ? cleanSearchVal : undefined,
              phone_number: bvnSearchMode === 'bvn_retrieval' ? cleanSearchVal : undefined,
              first_name: bvnSearchMode === 'bvn_retrieval' ? bvnFirstName.trim().toUpperCase() : undefined,
              last_name: bvnSearchMode === 'bvn_retrieval' ? bvnLastName.trim().toUpperCase() : undefined,
              slip_type: bvnSearchMode === 'bvn_retrieval' ? undefined : (selectedBvnSlip?.slip_code || 'bvnBasic'),
              slip_template_id: bvnSearchMode === 'bvn_retrieval' ? undefined : selectedBvnSlip?.id,
              idempotency_key: activeIkey,
            }
          : {
              ...formData,
              idempotency_key: activeIkey,
            };

      const res = await api.executeIdentityService(
        targetKey,
        payload,
        consentAccepted,
        activeIkey,
        verifiedPin,
        isAdminOps ? selectedProviderId : undefined
      );

      if (res && res.success === true && ((res as any).pending === true || (res as any).status === 'pending')) {
        const pId = String(res.recordId || (res as any).verification_id || res.reference || '');
        const pMode = String((res as any).fulfilment_mode || currentService.fulfilment_mode || 'provider_async');
        const pMsg =
          res.message ||
          (pMode === 'internal_manual'
            ? 'Your request has been queued with our fulfilment desk and will be processed within the stated turnaround window.'
            : 'Your verification request has been submitted to the registry queue. You can check status shortly.');

        setVerifiedRecord(null);
        setPendingVerification({
          id: pId,
          reference: String(res.reference || pId),
          serviceName: String((res as any).service?.name || currentService.name || targetKey),
          fulfilmentMode: pMode,
          slaDueAt: (res as any).sla_due_at || null,
          message: pMsg,
          searchValue: cleanSearchVal,
          slipType: res.slip_type || undefined,
          slipName: res.slip_name || undefined,
        });
        setSuccessMessage(pMsg);
        setNinInputValue('');
        setBvnInputValue('');
        setDemoFirstName('');
        setDemoLastName('');
        setDemoDob('');
        setBvnFirstName('');
        setBvnLastName('');
        setConsentAccepted(false);
        clearRecoveryAttempt();
        verifyIdemp.retireKey(opSig);

        if (typeof res.newBalance === 'number') {
          syncWalletBalance(res.newBalance);
        }

        void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
      } else if (res && res.success === true && (res.result || res.reference)) {
        const normalizedResult = res.result || (res as any).data?.result || (res as any).data || {};
        const resolvedFallbackSlip = activeCategory === 'bvn_verify' ? selectedBvnSlip : selectedNinSlip;
        const recordPayload = {
          id: res.recordId || (res as any).verification_id,
          data: normalizedResult,
          result: normalizedResult,
          service_key: targetKey,
          type: currentService.category,
          search_value: cleanSearchVal,
          reference: res.reference,
          slip_type: res.slip_type || resolvedFallbackSlip?.slip_code,
          slip_name: res.slip_name || resolvedFallbackSlip?.name,
          has_original_pdf: Boolean(
            (res as any).has_original_pdf ||
              (res as any).has_result_document ||
              (res as any).result_document?.file_url ||
              normalizedResult?.pdf_base64 ||
              normalizedResult?.pdf_url
          ),
          has_result_document: Boolean(
            (res as any).has_result_document || (res as any).result_document?.file_url
          ),
          result_document: (res as any).result_document ?? null,
          secondary_result_document: (res as any).secondary_result_document ?? null,
          result_photo_document: (res as any).result_photo_document ?? null,
          fulfilment_mode: (res as any).fulfilment_mode || 'provider_instant',
          result_availability_state: (res as any).result_availability_state ?? null,
          status: 'completed',
          verified_at: res.verified_at || new Date().toISOString(),
          created_at: res.verified_at || new Date().toISOString(),
        };

        setPendingVerification(null);
        setMatchedRecordIdx(0);
        setSuccessMessage(res.message || 'Verification completed successfully.');
        setVerifiedRecord(recordPayload);
        setActiveSlipRecord(recordPayload);
        setNinInputValue('');
        setBvnInputValue('');
        setDemoFirstName('');
        setDemoLastName('');
        setDemoDob('');
        setBvnFirstName('');
        setBvnLastName('');
        setConsentAccepted(false);
        clearRecoveryAttempt();
        verifyIdemp.retireKey(opSig);

        if (typeof res.newBalance === 'number') {
          syncWalletBalance(res.newBalance);
        }

        void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
      } else {
        throw new Error(
          res?.message || 'Verification returned an incomplete response. Please check Verification History.'
        );
      }
    } catch (err: any) {
      const errData = err?.payload?.errors && typeof err.payload.errors === 'object' ? err.payload.errors : err?.payload || {};
      const isPendingConflict = err?.payload?.code === 'VERIFICATION_IN_PROGRESS' || err?.statusCode === 409;
      const explicitRefunded = Boolean(err?.payload?.refunded ?? errData?.refunded);
      const explicitRefundPending = Boolean(err?.payload?.refund_pending ?? errData?.refund_pending);
      const explicitRefundBalance =
        typeof err?.payload?.newBalance === 'number'
          ? err.payload.newBalance
          : typeof err?.payload?.balance_after === 'number'
            ? err.payload.balance_after
            : typeof errData?.balance_after === 'number'
              ? errData.balance_after
              : null;

      if (explicitRefunded || explicitRefundPending) {
        if (explicitRefundBalance !== null) {
          syncWalletBalance(explicitRefundBalance);
        }
        clearRecoveryAttempt();
        verifyIdemp.retireKey(opSig);
        const backendReason = String(err?.payload?.message || err?.message || '').trim();
        const fallbackRefundMsg = explicitRefunded
          ? 'Verification could not be completed. Your wallet has been automatically refunded.'
          : 'Verification could not be completed. Your refund is being processed; please check transaction history.';
        setError(backendReason || fallbackRefundMsg);
        void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
      } else if (isUncertainNetworkOutcome(err) || isPendingConflict) {
        try {
          const rec = await api.recoverVerification({ idempotencyKey: activeIkey });
          if (rec && rec.found && rec.status === 'completed') {
            applyRecoveredRecord(rec, attemptSnapshot);
            setSuccessMessage(
              `Connection was interrupted, but your verification completed! Retrieved saved report (Ref: ${rec.reference}) without any duplicate charge.`
            );
            return;
          }
          if (rec && rec.found && rec.status === 'failed') {
            const recBal = typeof rec.newBalance === 'number' ? rec.newBalance : rec.balance_after;
            if (typeof recBal === 'number') {
              syncWalletBalance(recBal);
            }
            clearRecoveryAttempt();
            verifyIdemp.retireKey(opSig);
            const recErr = String((rec as any)?.result?.error || err?.message || '').trim();
            setError(
              recErr
                ? `${recErr} Your wallet has been automatically refunded.`
                : 'Verification could not be completed. Your wallet has been automatically refunded.'
            );
            void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
            return;
          }
        } catch {
        }

        setError(
          err?.message ||
            'Connection timed out before the result arrived. Use "Recover Result" below to retrieve any completed transaction safely without being charged again.'
        );
      } else {
        clearRecoveryAttempt();
        if (isTerminalRejectionError(err)) {
          verifyIdemp.retireKey(opSig);
        }
        if (explicitRefundBalance !== null) {
          syncWalletBalance(explicitRefundBalance);
        }
        setError(err?.message || 'Verification could not be completed. Please try again.');
        void Promise.allSettled([refreshActiveWallet(), loadHistory()]);
      }
    } finally {
      verifyIdemp.leaveFlight();
      setSubmitting(false);
    }
  };

  const handleOpenHistoryRecord = async (item: VerificationRecord) => {
    setError(null);
    setLoadingRecordId(item.id);
    try {
      const res = await api.getVerificationRecord(item.id);
      if (res && res.success && res.record) {
        setActiveSlipRecord(res.record);
        setSlipModalOpen(true);
        return;
      }
      setActiveSlipRecord(item);
      setSlipModalOpen(true);
    } catch (err: any) {
      setError(err?.message || 'Unable to load full verification document right now.');
    } finally {
      setLoadingRecordId(null);
    }
  };

  const handlePollStatus = async (idOrRef: string, isInternalManual = false) => {
    if (isInternalManual) {
      setSuccessMessage('This request is handled by our fulfilment desk and cannot be polled externally.');
      return;
    }
    try {
      setPollingRef(idOrRef);
      setError(null);
      const res = await api.pollVerificationRecord(idOrRef);
      if (res.status === 'completed' && (res.result || res.record)) {
        const recObj: any = res.record
          ? {
              ...res.record,
              has_original_pdf: Boolean(
                (res.record as any).has_original_pdf ||
                  (res as any).has_original_pdf ||
                  res.record.has_result_document ||
                  (res as any).has_result_document ||
                  res.record.result_document?.file_url ||
                  (res as any).result_document?.file_url ||
                  res.result?.pdf_base64 ||
                  res.result?.pdf_url
              ),
              has_result_document: Boolean(
                res.record.has_result_document ||
                  (res as any).has_result_document ||
                  res.record.result_document?.file_url ||
                  (res as any).result_document?.file_url
              ),
              result_document: res.record.result_document ?? (res as any).result_document ?? null,
              secondary_result_document:
                (res.record as any).secondary_result_document ?? (res as any).secondary_result_document ?? null,
              result_photo_document:
                (res.record as any).result_photo_document ?? (res as any).result_photo_document ?? null,
              result_availability_state:
                res.record.result_availability_state ?? (res as any).result_availability_state ?? null,
              fulfilment_mode: res.record.fulfilment_mode || (res as any).fulfilment_mode || 'provider_async',
            }
          : {
              id: res.record_id || idOrRef,
              reference: res.reference || idOrRef,
              service_key: (res as any).service_key,
              type: res.result?.type,
              slip_type: (res as any).slip_type,
              result: res.result,
              data: res.result,
              has_original_pdf: Boolean(
                (res as any).has_original_pdf ||
                  (res as any).has_result_document ||
                  (res as any).result_document?.file_url ||
                  res.result?.pdf_base64 ||
                  res.result?.pdf_url
              ),
              has_result_document: Boolean(
                (res as any).has_result_document || (res as any).result_document?.file_url
              ),
              result_document: (res as any).result_document ?? null,
              secondary_result_document: (res as any).secondary_result_document ?? null,
              result_photo_document: (res as any).result_photo_document ?? null,
              result_availability_state: (res as any).result_availability_state ?? null,
              fulfilment_mode: (res as any).fulfilment_mode || 'provider_async',
              status: 'completed',
              created_at: new Date().toISOString(),
            };
        setPendingVerification(null);
        setVerifiedRecord(recObj);
        setActiveSlipRecord(recObj);
        setSuccessMessage(res.message || 'Verification completed successfully.');
        await Promise.allSettled([loadHistory(), refreshActiveWallet()]);
      } else if (res.pending || res.status === 'pending') {
        const msg = res.message || 'Request is still processing in the upstream queue. Please check again shortly.';
        setSuccessMessage(msg);
        setPendingVerification(prev => (prev ? { ...prev, message: msg } : prev));
      } else if (res.status === 'failed' || res.status === 'refunded') {
        setPendingVerification(null);
        setError(res.message || 'Verification could not be completed and any eligible amount was refunded.');
        await Promise.allSettled([loadHistory(), refreshActiveWallet()]);
      } else {
        setSuccessMessage(res.message || 'Verification status checked.');
        await loadHistory();
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to check verification status');
    } finally {
      setPollingRef(null);
    }
  };

  const handleDirectDownloadPdf = async (recordObj: any) => {
    if (!recordObj) return;
    setDownloadingPdf(true);
    setError(null);
    try {
      const normalized = extractVerificationReport(recordObj);
      await downloadVerificationReportPdf(recordObj, companyName, {
        allowGeneratedSummaryFallback: normalized.isBvnReport && !normalized.hasOriginalPdf,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to prepare verification PDF download.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadHistorySummaryPdf = async (item: VerificationRecord) => {
    setError(null);
    setLoadingOfficialDocId(`ver_sum_${item.id}`);
    try {
      const res = await api.getVerificationRecord(item.id);
      const targetRec = res && res.success && res.record ? res.record : item;
      await downloadVerificationReportPdf(targetRec, companyName, {
        allowGeneratedSummaryFallback: true,
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to generate BVN summary PDF right now.');
    } finally {
      setLoadingOfficialDocId(null);
    }
  };

  const matchedRecordsList: any[] = Array.isArray(verifiedRecord?.result?.matched_records)
    ? verifiedRecord.result.matched_records
    : Array.isArray(verifiedRecord?.data?.matched_records)
    ? verifiedRecord.data.matched_records
    : [];
  const safeMatchedIdx =
    matchedRecordsList.length > 0 ? Math.min(Math.max(matchedRecordIdx, 0), matchedRecordsList.length - 1) : 0;
  const activeMatchedSlice = matchedRecordsList.length > 1 ? matchedRecordsList[safeMatchedIdx] : null;
  const activeDisplayRecord =
    verifiedRecord && activeMatchedSlice
      ? {
          ...verifiedRecord,
          result: { ...(verifiedRecord.result || {}), ...activeMatchedSlice },
          data: { ...(verifiedRecord.data || {}), ...activeMatchedSlice },
        }
      : verifiedRecord;
  const report = activeDisplayRecord ? extractVerificationReport(activeDisplayRecord) : null;

  useEffect(() => {
    if (!activeDisplayRecord || !report?.hasOriginalPdf) {
      setInlinePdfBlobUrl(prev => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return null;
      });
      setLoadingInlinePdf(false);
      setInlinePdfError(null);
      return;
    }

    let cancelled = false;
    let createdBlobUrl: string | null = null;
    setLoadingInlinePdf(true);
    setInlinePdfError(null);

    fetchVerificationPdfBlobUrl(activeDisplayRecord)
      .then(res => {
        if (cancelled) {
          if (res.blobUrl.startsWith('blob:')) URL.revokeObjectURL(res.blobUrl);
          return;
        }
        createdBlobUrl = res.blobUrl;
        setInlinePdfBlobUrl(prev => {
          if (prev && prev.startsWith('blob:') && prev !== res.blobUrl) {
            URL.revokeObjectURL(prev);
          }
          return res.blobUrl;
        });
      })
      .catch((err: any) => {
        if (cancelled) return;
        setInlinePdfError(err?.message || 'Unable to load the official verification slip preview.');
        setInlinePdfBlobUrl(prev => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return null;
        });
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingInlinePdf(false);
        }
      });

    return () => {
      cancelled = true;
      if (createdBlobUrl && createdBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [
    activeDisplayRecord?.id,
    activeDisplayRecord?.reference,
    report?.hasOriginalPdf,
    report?.previewUrl,
    report?.pdfUrl,
    report?.pdfBase64,
  ]);

  const handleRetryInlinePdf = async () => {
    if (!activeDisplayRecord || !report?.hasOriginalPdf) return;
    setLoadingInlinePdf(true);
    setInlinePdfError(null);
    try {
      const res = await fetchVerificationPdfBlobUrl(activeDisplayRecord);
      setInlinePdfBlobUrl(prev => {
        if (prev && prev.startsWith('blob:') && prev !== res.blobUrl) {
          URL.revokeObjectURL(prev);
        }
        return res.blobUrl;
      });
    } catch (err: any) {
      setInlinePdfError(err?.message || 'Unable to load the official verification slip preview.');
    } finally {
      setLoadingInlinePdf(false);
    }
  };

  const handlePrintResult = async () => {
    if (!activeDisplayRecord || !report) return;
    if (!report.hasOriginalPdf) {
      window.print();
      return;
    }
    setError(null);
    try {
      await printOfficialPdf(activeDisplayRecord, inlinePdfBlobUrl);
    } catch (err: any) {
      setError(err?.message || 'Unable to open print preview for the official verification slip.');
    }
  };
  const reportFields = report
    ? [
        { label: 'First Name', value: report.firstName },
        { label: 'Middle Name', value: report.middleName },
        { label: 'Surname', value: report.surname },
        { label: 'BVN Number', value: report.bvn, mono: true },
        { label: 'NIN Number', value: report.nin, mono: true },
        { label: 'Date of Birth', value: report.dateOfBirth, mono: true },
        { label: 'Gender', value: report.gender },
        { label: 'Nationality', value: report.nationality },
        { label: 'Phone Number', value: report.phoneNumber, mono: true },
        { label: 'Email Address', value: report.email },
        { label: 'Residential Address', value: [report.address, report.lga, report.state].filter(Boolean).join(', ') || null },
        { label: 'Enrollment Bank', value: report.enrollmentBank },
        { label: 'Enrollment Branch', value: report.enrollmentBranch },
        { label: 'Account Level', value: report.levelOfAccount },
        { label: 'Watchlisted', value: report.watchListed },
        { label: 'Marital Status', value: report.maritalStatus },
        { label: 'Name on Card', value: report.nameOnCard },
        { label: 'Registration Date', value: report.registrationDate, mono: true },
        { label: 'Tracking Reference', value: report.trackingId, mono: true },
      ].filter(item => Boolean(item.value))
    : [];

  const isSuperadminUser = String(user?.role || '').toLowerCase() === 'superadmin';
  const disabledServiceSet = useMemo(() => {
    if (isSuperadminUser) return new Set<string>();
    const s = new Set<string>();
    for (const k of disabledServiceKeys) {
      if (k) s.add(k.toLowerCase());
    }
    if (Array.isArray(user?.service_visibility?.disabled_services)) {
      for (const k of user!.service_visibility!.disabled_services) {
        if (k) s.add(String(k).toLowerCase());
      }
    }
    return s;
  }, [isSuperadminUser, disabledServiceKeys, user?.service_visibility]);

  const visibleAdditionalCatalog = useMemo(
    () => additionalCatalog.filter(s => !disabledServiceSet.has(String(s.service_key || '').toLowerCase())),
    [additionalCatalog, disabledServiceSet]
  );

  const visibleEnrolmentServices = useMemo(
    () => enrolmentServices.filter(s => !disabledServiceSet.has(String(s.service_key || '').toLowerCase())),
    [enrolmentServices, disabledServiceSet]
  );

  const isDedicatedServiceRestricted = useMemo(() => {
    if (!dedicatedService || isSuperadminUser) return false;
    const dk = dedicatedService.toLowerCase();
    if (disabledServiceSet.has(dk)) return true;
    // Express Personalisation must be strictly present in the live filtered catalog after load.
    if (dk === 'nin_express_personalization' && !loadingModServices) {
      return !visibleAdditionalCatalog.some(s => String(s.service_key || '').toLowerCase() === dk);
    }
    return false;
  }, [dedicatedService, isSuperadminUser, disabledServiceSet, loadingModServices, visibleAdditionalCatalog]);

  const activeViewLabel = dedicatedService
    ? isDedicatedServiceRestricted
      ? 'Service Unavailable'
      : DEDICATED_11_SERVICES.find(s => s.key === dedicatedService)?.label ||
        (dedicatedService === 'nin_delinking' ? 'NIN Delinking' : dedicatedService.replace(/_/g, ' '))
    : activeCategory === 'nin_verify'
    ? 'NIN Verification'
    : activeCategory === 'bvn_verify'
    ? 'BVN Verification'
    : activeCategory === 'nin_mod'
    ? 'NIN Modification'
    : activeCategory === 'bvn_mod'
    ? 'BVN Modification'
    : activeCategory === 'enrolment'
    ? 'NIN Enrolment'
    : activeCategory === 'additional'
    ? 'Clearance & Additional Services'
    : activeCategory === 'history'
    ? 'Verification & Request History'
    : 'Overview';

  return (
    <>
      <IdentityConsoleShell
        companyName={companyName}
        logoUrl={branding?.logo_url}
        userFullName={user?.full_name}
        userTier={user?.tier || 1}
        walletBalance={walletBalance}
        activeCategory={activeCategory}
        dedicatedService={dedicatedService}
        ninSearchType={ninSearchType}
        bvnSearchMode={bvnSearchMode}
        demoVerificationAvailable={demoVerificationAvailable}
        vninAvailable={vninAvailable}
        bvnRetrievalAvailable={bvnRetrievalAvailable}
        allowedAdditionalKeys={loadingModServices ? new Set<string>() : new Set(visibleAdditionalCatalog.map(s => s.service_key))}
        allowedEnrolmentKeys={loadingModServices ? new Set<string>() : new Set(visibleEnrolmentServices.map(s => s.service_key))}
        hasNinVerify={loadingServices ? true : services.some(s => String(s.key || '').startsWith('nin_v'))}
        hasPhoneVerify={loadingServices ? true : services.some(s => String(s.key || '').startsWith('phone_v'))}
        hasBvnVerify={loadingServices ? true : services.some(s => String(s.key || '').startsWith('bvn_v'))}
        hasNinMod={loadingModServices ? true : ninModServices.length > 0}
        hasBvnMod={loadingModServices ? true : bvnModServices.length > 0}
        pendingQueryCount={pendingQueryCount}
        totalHistoryCount={
          history.length + modHistory.length + enrolmentHistory.length + additionalHistory.length
        }
        onNavigate={handleConsoleNavigate}
      >
        {(dedicatedService || activeCategory !== 'overview') && (
          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-2.5 shadow-xs">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => handleConsoleNavigate({ category: 'overview', dedicatedService: null })}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 dark:text-blue-400 hover:underline min-h-[36px] shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Overview</span>
              </button>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">|</span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 truncate hidden sm:inline">
                {activeViewLabel}
              </span>
            </div>
            <div className="sm:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200/80 dark:border-blue-500/30 text-[11px] font-bold text-blue-800 dark:text-blue-300 shrink-0 tabular-nums">
              <Wallet className="w-3.5 h-3.5" />
              <span>₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}</span>
            </div>
          </div>
        )}

      {/* Main Workspace */}
      {!dedicatedService && activeCategory === 'overview' ? (
        <IdentityOverviewView
          user={user}
          walletBalance={walletBalance}
          walletSummary={walletSummary}
          services={services}
          activeNinSlips={activeNinSlips}
          activeBvnSlips={activeBvnSlips}
          demoVerificationAvailable={demoVerificationAvailable}
          vninAvailable={vninAvailable}
          bvnRetrievalAvailable={bvnRetrievalAvailable}
          ninModServices={ninModServices}
          bvnModServices={bvnModServices}
          modBanks={modBanks}
          enrolmentServices={visibleEnrolmentServices}
          additionalCatalog={visibleAdditionalCatalog}
          history={history}
          modHistory={modHistory}
          enrolmentHistory={enrolmentHistory}
          additionalHistory={additionalHistory}
          pendingQueryCount={pendingQueryCount}
          loadingServices={loadingServices || loadingModServices}
          onNavigate={handleConsoleNavigate}
          onOpenVerificationRecord={item => void handleOpenHistoryRecord(item)}
        />
      ) : dedicatedService === 'additional_info' ? (
        <AdditionalInfoSubmissionSection
          key="dedicated-additional-info"
          onBackToHub={() => openDedicatedService(null)}
          onSubmitted={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            openDedicatedService(null);
            setHistoryTabFilter('nin_mod');
            setActiveCategory('history');
          }}
        />
      ) : dedicatedService === 'bvn_enroll_adult' || dedicatedService === 'bvn_enroll_child' ? (
        <EnrolmentSection
          key={`dedicated-${dedicatedService}`}
          lockedServiceKey={dedicatedService}
          onBackToHub={() => openDedicatedService(null)}
          onOrderUpdated={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            openDedicatedService(null);
            setHistoryTabFilter('enrolment');
            setActiveCategory('history');
          }}
        />
      ) : dedicatedService === 'nin_tracking' ||
        dedicatedService === 'bvn_enrolment' ||
        dedicatedService === 'nin_bvn_arrangement' ? (
        <DedicatedUnverifiedNoticeCard
          key={`dedicated-unverified-${dedicatedService}`}
          serviceKey={dedicatedService as UnverifiedServiceKey}
          onBackToHub={() => openDedicatedService(null)}
          onNavigateService={targetKey => openDedicatedService(targetKey)}
        />
      ) : isDedicatedServiceRestricted ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm max-w-2xl mx-auto text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6 text-amber-700 dark:text-amber-400" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Service Currently Unavailable
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              This service is currently disabled by administration and cannot accept new requests or debit your wallet.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => handleConsoleNavigate({ category: 'overview', dedicatedService: null })}
              className="px-4 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to Services Overview</span>
            </button>
          </div>
        </div>
      ) : dedicatedService === 'nin_express_personalization' && !isSuperadminUser && loadingModServices ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 shadow-sm max-w-2xl mx-auto flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Checking service availability...</span>
        </div>
      ) : dedicatedService === 'nin_express_personalization' ? (
        <AdditionalServicesSection
          key="dedicated-nin-express-personalization"
          lockedServiceKey="nin_express_personalization"
          serviceTitleOverride="NIN Express Personalisation"
          onBackToHub={() => openDedicatedService(null)}
          onRequestUpdated={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            openDedicatedService(null);
            setHistoryTabFilter('additional');
            setActiveCategory('history');
          }}
        />
      ) : dedicatedService === 'nin_personalization' ? (
        <AdditionalServicesSection
          key="dedicated-nin-personalization"
          allowedServiceKeys={['nin_personalization', 'nin_personalization_2', 'nin_express_personalization'].filter(
            k => !disabledServiceSet.has(k)
          )}
          serviceTitleOverride="NIN Personalisation"
          onBackToHub={() => openDedicatedService(null)}
          onRequestUpdated={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            openDedicatedService(null);
            setHistoryTabFilter('additional');
            setActiveCategory('history');
          }}
        />
      ) : dedicatedService ? (
        <AdditionalServicesSection
          key={`dedicated-${dedicatedService}`}
          lockedServiceKey={dedicatedService}
          serviceTitleOverride={
            dedicatedService === 'modification_clearance'
              ? 'Self-MOD IPE / Modification Clearance'
              : dedicatedService === 'npc_attestation'
              ? 'Attestation (NPC Birth Attestation)'
              : undefined
          }
          onBackToHub={() => openDedicatedService(null)}
          onRequestUpdated={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            openDedicatedService(null);
            setHistoryTabFilter('additional');
            setActiveCategory('history');
          }}
        />
      ) : activeCategory === 'nin_mod' ? (
        <ModificationSection
          key="nin-mod-workspace"
          mode="NIN"
          services={ninModServices}
          loadingServices={loadingModServices}
          initialServiceKey={selectedModServiceKey}
          onOpenHistoryTab={() => {
            setHistoryTabFilter('nin_mod');
            handleSwitchCategory('history');
          }}
        />
      ) : activeCategory === 'bvn_mod' ? (
        <ModificationSection
          key="bvn-mod-workspace"
          mode="BVN"
          services={bvnModServices}
          loadingServices={loadingModServices}
          onOpenHistoryTab={() => {
            setHistoryTabFilter('bvn_mod');
            handleSwitchCategory('history');
          }}
        />
      ) : activeCategory === 'enrolment' ? (
        <EnrolmentSection
          key="enrolment-workspace"
          onOrderUpdated={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            setHistoryTabFilter('enrolment');
            handleSwitchCategory('history');
          }}
        />
      ) : activeCategory === 'additional' ? (
        <AdditionalServicesSection
          key="additional-services-workspace"
          onRequestUpdated={() => {
            void loadHistory();
          }}
          onOpenHistoryTab={() => {
            setHistoryTabFilter('additional');
            handleSwitchCategory('history');
          }}
        />
      ) : activeCategory !== 'history' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left Column: Clean Form */}
          <div className="no-print lg:col-span-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5 shadow-sm">
            {activeCategory === 'nin_verify' ? (
              <>
                {/* Service Header Block */}
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <Fingerprint className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                      {ninSearchType === 'phone_v1'
                        ? 'Phone Verification'
                        : ninSearchType === 'demo_v1'
                        ? 'Demographic Search'
                        : ninSearchType === 'vnin_verification'
                        ? 'Virtual NIN Verification'
                        : 'NIN Verification'}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {ninSearchType === 'phone_v1'
                        ? 'Verify NIN records using a registered 11-digit Nigerian phone number.'
                        : ninSearchType === 'demo_v1'
                        ? 'Look up verified NIN identity using first name, surname, date of birth, and gender.'
                        : ninSearchType === 'vnin_verification'
                        ? 'Validate a NIMC Virtual NIN (VNIN) token securely.'
                        : 'Verify National Identification Number details and generate an official slip.'}
                    </p>
                  </div>
                </div>

                {/* Quick Search Mode Tabs */}
                <div className="flex flex-wrap gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {[
                    { id: 'nin_v1' as NinSearchType, label: 'NIN Number', show: true },
                    { id: 'phone_v1' as NinSearchType, label: 'Phone Number', show: true },
                    { id: 'demo_v1' as NinSearchType, label: 'Demographic', show: demoVerificationAvailable },
                    { id: 'vnin_verification' as NinSearchType, label: 'Virtual NIN', show: vninAvailable },
                  ]
                    .filter(m => m.show)
                    .map(m => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setNinSearchType(m.id);
                          setNinInputValue('');
                          setError(null);
                          setSuccessMessage(null);
                          resetIdempotency();
                        }}
                        className={`flex-1 min-w-[90px] px-2.5 py-2 rounded-xl text-[11px] font-bold whitespace-nowrap transition ${
                          ninSearchType === m.id
                            ? 'bg-blue-700 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                </div>

                {/* Dark Navy Submission Format Callout */}
                <ServiceSubmissionCallout
                  title="Submission Format"
                  description={
                    ninSearchType === 'phone_v1'
                      ? 'Enter the exact 11-digit Nigerian phone number linked to the applicant NIN record, select your slip format, and authorize.'
                      : ninSearchType === 'demo_v1'
                      ? 'Enter the applicant exact First Name, Surname (not Middle Name), Date of Birth, and Gender as registered on NIMC.'
                      : ninSearchType === 'vnin_verification'
                      ? 'Enter the 11-digit NIN or authorized Virtual NIN reference to retrieve the verified report.'
                      : 'Enter an 11-digit NIN (numeric digits only), select a slip format below, and authorize with your PIN.'
                  }
                  exampleLabel="Format Example"
                  exampleText={
                    ninSearchType === 'phone_v1'
                      ? '08012345678'
                      : ninSearchType === 'demo_v1'
                      ? 'FIRSTNAME: AHMAD · SURNAME: BELLO · DOB: 1995-04-12'
                      : '12345678901'
                  }
                  footnote={
                    Number(currentService?.no_record_charge ?? 0) > 0
                      ? `Provider policy: A no-record lookup on this channel incurs a ₦${Number(currentService.no_record_charge).toLocaleString('en-NG', { minimumFractionDigits: 2 })} verification fee.`
                      : undefined
                  }
                />

                {error && (
                  <div className="space-y-2.5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="flex-1 leading-relaxed">{error}</div>
                    </div>
                    {recoveryAttempt && !submitting && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleRecoverAttempt()}
                          disabled={recovering}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${recovering ? 'animate-spin' : ''}`} />
                          <span>{recovering ? 'Checking Saved Result...' : 'Recover Completed Result'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearRecoveryAttempt}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 transition"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {!error && recoveryAttempt && !submitting && (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-amber-800 dark:text-amber-300 text-xs">
                    <span>An earlier verification check was interrupted.</span>
                    <button
                      type="button"
                      onClick={() => handleRecoverAttempt()}
                      disabled={recovering}
                      className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${recovering ? 'animate-spin' : ''}`} />
                      <span>{recovering ? 'Recovering...' : 'Recover Result'}</span>
                    </button>
                  </div>
                )}

                {successMessage && (
                  <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-xs">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1 leading-relaxed">{successMessage}</div>
                  </div>
                )}

                <form onSubmit={handleFormSubmit} className="space-y-4">
                  {/* Accessible Search Type Selector Sync */}
                  <div className="sr-only">
                    <label htmlFor="nin-search-type">Select Search Type</label>
                    <select
                      id="nin-search-type"
                      value={ninSearchType}
                      onChange={e => {
                        setNinSearchType(e.target.value as NinSearchType);
                        setNinInputValue('');
                        setError(null);
                        setSuccessMessage(null);
                        resetIdempotency();
                      }}
                    >
                      <option value="nin_v1">NIN Number</option>
                      <option value="phone_v1">Phone Number</option>
                      {demoVerificationAvailable && (
                        <option value="demo_v1">Demographic Verification (Name, DOB &amp; Gender)</option>
                      )}
                      {vninAvailable && (
                        <option value="vnin_verification">Virtual NIN (VNIN)</option>
                      )}
                    </select>
                  </div>

                  {/* Card Section Header */}
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="inline-flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
                      {ninSearchType === 'phone_v1' ? (
                        <Phone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      ) : (
                        <Fingerprint className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      )}
                      <span>
                        {ninSearchType === 'phone_v1'
                          ? 'Verify Phone'
                          : ninSearchType === 'demo_v1'
                          ? 'Demographic Check'
                          : ninSearchType === 'vnin_verification'
                          ? 'Verify Virtual NIN'
                          : 'Verify NIN'}
                      </span>
                    </span>
                    <span className="text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      {ninSearchType === 'demo_v1'
                        ? '4 fields'
                        : `${ninInputValue.replace(/\D/g, '').length}/11`}
                    </span>
                  </div>

                  {isAdminOps && (currentService.provider_options?.length ?? 0) > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="nin-ops-provider-select"
                          className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                        >
                          API Provider
                        </label>
                        <span className="text-[11px] font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                          ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <select
                        id="nin-ops-provider-select"
                        value={selectedProviderId || ''}
                        onChange={e => {
                          const nextPid = e.target.value;
                          setSelectedProviderByService(prev => ({ ...prev, [currentService.key]: nextPid }));
                          setError(null);
                          resetIdempotency();
                        }}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {(currentService.provider_options || []).map(opt => {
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

                  {/* Step 1: Visual Slip Format Grid */}
                  {(currentService as any).slip_type_supported !== false && (
                    <SlipFormatPicker
                      slips={activeNinSlips}
                      selectedSlip={selectedNinSlip}
                      loading={loadingServices}
                      emptyMessage="No active NIN slip formats are currently available. Please contact support."
                      getPrice={slip =>
                        isAdminOps
                          ? getEffectiveServiceCharge(currentService)
                          : slip.price !== null && slip.price !== undefined
                          ? Number(slip.price)
                          : Number((currentService as any).price ?? (currentService as any).selling_price ?? 0)
                      }
                      onSelect={id => {
                        setSelectedSlipId(id);
                        setError(null);
                        resetIdempotency();
                      }}
                      onPreviewSpecimen={slip => setPreviewModalTemplate(slip)}
                      stepLabel="Step 1: Choose Slip Format"
                    />
                  )}

                  {/* Step 2: Dynamic Input Field(s) */}
                  {ninSearchType === 'demo_v1' ? (
                    <div className="space-y-3 rounded-2xl bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3.5">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 block">
                        Step 2: Applicant Demographic Details
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="demo-first-name"
                            className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1"
                          >
                            First Name
                          </label>
                          <input
                            id="demo-first-name"
                            type="text"
                            value={demoFirstName}
                            onChange={e => {
                              setDemoFirstName(e.target.value);
                              setError(null);
                              resetIdempotency();
                            }}
                            placeholder="e.g. AHMAD"
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
                            required
                          />
                          <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                            Exact NIMC first name only
                          </p>
                        </div>
                        <div>
                          <label
                            htmlFor="demo-last-name"
                            className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1"
                          >
                            Surname
                          </label>
                          <input
                            id="demo-last-name"
                            type="text"
                            value={demoLastName}
                            onChange={e => {
                              setDemoLastName(e.target.value);
                              setError(null);
                              resetIdempotency();
                            }}
                            placeholder="e.g. BELLO"
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
                            required
                          />
                          <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                            Enter Surname only — do not enter Middle Name
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="demo-dob"
                            className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1"
                          >
                            Date of Birth
                          </label>
                          <input
                            id="demo-dob"
                            type="date"
                            max={new Date().toISOString().split('T')[0]}
                            value={demoDob}
                            onChange={e => {
                              setDemoDob(e.target.value);
                              setError(null);
                              resetIdempotency();
                            }}
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                            required
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="demo-gender"
                            className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1"
                          >
                            Gender
                          </label>
                          <select
                            id="demo-gender"
                            value={demoGender}
                            onChange={e => {
                              setDemoGender(e.target.value as 'm' | 'f');
                              setError(null);
                              resetIdempotency();
                            }}
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                          >
                            <option value="m">Male</option>
                            <option value="f">Female</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="nin-search-value"
                          className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                        >
                          {(currentService as any).slip_type_supported !== false ? 'Step 2: ' : ''}
                          {ninSearchType === 'nin_v1'
                            ? 'NIN Number'
                            : ninSearchType === 'vnin_verification'
                            ? 'Virtual NIN / NIN Number'
                            : 'Phone Number'}
                        </label>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {ninInputValue.replace(/\D/g, '').length}/11 digits
                        </span>
                      </div>
                      <div className="relative">
                        {ninSearchType === 'phone_v1' ? (
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        ) : (
                          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                        )}
                        <input
                          id="nin-search-value"
                          type={ninSearchType === 'phone_v1' ? 'tel' : 'text'}
                          inputMode="numeric"
                          maxLength={11}
                          value={ninInputValue}
                          onChange={e => {
                            const val = e.target.value.replace(/\D/g, '').slice(0, 11);
                            setNinInputValue(val);
                            setError(null);
                            resetIdempotency();
                          }}
                          placeholder={
                            ninSearchType === 'nin_v1'
                              ? 'Enter 11-digit NIN (e.g. 12345678901)'
                              : ninSearchType === 'vnin_verification'
                              ? 'Enter 11-digit NIN for VNIN slip'
                              : 'e.g. 08012345678'
                          }
                          className="w-full min-h-[46px] pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono tabular-nums"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {/* Wallet & Final Charge Breakdown */}
                  <div
                    className={`rounded-2xl border p-4 space-y-2 text-xs ${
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
                      <span>{isTgdDirectWallet ? 'TheGreenDome Live Balance' : 'Available Wallet Balance'}</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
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
                            : 'Final Customer Charge'}
                      </span>
                      <span className="font-mono font-extrabold text-blue-700 dark:text-blue-400 tabular-nums">
                        ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between font-semibold">
                      <span className="text-slate-700 dark:text-slate-300">
                        {isTgdDirectWallet ? 'Est. TheGreenDome Balance After' : 'Balance After Verification'}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          insufficientBalance
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {tgdUnavailable
                          ? 'Wallet Unavailable'
                          : insufficientBalance
                            ? isTgdDirectWallet
                              ? 'Insufficient TheGreenDome Funds'
                              : 'Insufficient Balance'
                            : `₦${(activeWalletBalance - finalCharge).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
                      </span>
                    </div>
                    {isTgdDirectWallet && (
                      <p className="pt-1 text-[10px] text-teal-800/80 dark:text-teal-200/80">
                        HAMBAK Operations Wallet (₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}) will NOT be charged for this request.
                      </p>
                    )}
                  </div>

                  {/* Legal Authorization / Consent Checkbox */}
                  <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={e => {
                        setConsentAccepted(e.target.checked);
                        setError(null);
                      }}
                      className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      <strong className="text-slate-900 dark:text-white">Authorization Consent:</strong> I confirm that I have received explicit legal consent from the NIN holder to perform this verification under applicable Nigerian data protection laws (NDPR).
                    </span>
                  </label>

                  {/* Verify & Debit Wallet Button */}
                  <button
                    type="submit"
                    disabled={submitting || ((currentService as any).slip_type_supported !== false && activeNinSlips.length === 0)}
                    className="w-full min-h-[48px] py-3.5 px-4 rounded-2xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-bold transition-all shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying &amp; Processing...</span>
                      </>
                    ) : (
                      <>
                        <span>
                          Verify {ninSearchType === 'phone_v1' ? 'Phone' : ninSearchType === 'demo_v1' ? 'Demographic' : 'NIN'} · ₦{finalCharge.toLocaleString('en-NG')}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>Protected wallet debit with automatic refund if verification fails</span>
                  </p>
                </form>
              </>
            ) : activeCategory === 'bvn_verify' ? (
              <>
                {/* Service Header Block */}
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                      {bvnSearchMode === 'bvn_retrieval' ? 'BVN Retrieval' : 'BVN Verification'}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {bvnSearchMode === 'bvn_retrieval'
                        ? 'Retrieve a registered Bank Verification Number using applicant name and linked phone number.'
                        : 'Verify a Bank Verification Number, choose your BVN slip format, and download your report.'}
                    </p>
                  </div>
                </div>

                {/* BVN Mode Tabs */}
                {bvnRetrievalAvailable && (
                  <div className="flex flex-wrap gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    {[
                      { id: 'bvn_number' as BvnSearchMode, label: 'BVN Number' },
                      { id: 'bvn_retrieval' as BvnSearchMode, label: 'BVN Retrieval (Phone)' },
                    ].map(m => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setBvnSearchMode(m.id);
                          setBvnInputValue('');
                          setError(null);
                          setSuccessMessage(null);
                          resetIdempotency();
                        }}
                        className={`flex-1 px-3 py-2 rounded-xl text-[11px] font-bold whitespace-nowrap transition ${
                          bvnSearchMode === m.id
                            ? 'bg-blue-700 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}

                <ServiceSubmissionCallout
                  title="Submission Format"
                  description={
                    bvnSearchMode === 'bvn_retrieval'
                      ? 'Provide the registered first name, surname, and 11-digit phone number linked to the BVN record.'
                      : 'Enter an 11-digit Bank Verification Number (digits only), select your BVN slip format, and verify.'
                  }
                  exampleLabel="Format Example"
                  exampleText={
                    bvnSearchMode === 'bvn_retrieval'
                      ? 'MUSA IBRAHIM · 08012345678'
                      : '22123456789'
                  }
                  footnote={
                    Number(currentService?.no_record_charge ?? 0) > 0
                      ? `Provider policy: A no-record lookup on this channel incurs a ₦${Number(currentService.no_record_charge).toLocaleString('en-NG', { minimumFractionDigits: 2 })} verification fee.`
                      : undefined
                  }
                />

                {error && (
                  <div className="space-y-2.5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div className="flex-1 leading-relaxed">{error}</div>
                    </div>
                    {recoveryAttempt && !submitting && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleRecoverAttempt()}
                          disabled={recovering}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${recovering ? 'animate-spin' : ''}`} />
                          <span>{recovering ? 'Checking Saved Result...' : 'Recover Completed Result'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearRecoveryAttempt}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 transition"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {!error && recoveryAttempt && !submitting && (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-amber-800 dark:text-amber-300 text-xs">
                    <span>An earlier verification check was interrupted.</span>
                    <button
                      type="button"
                      onClick={() => handleRecoverAttempt()}
                      disabled={recovering}
                      className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${recovering ? 'animate-spin' : ''}`} />
                      <span>{recovering ? 'Recovering...' : 'Recover Result'}</span>
                    </button>
                  </div>
                )}

                {successMessage && (
                  <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-xs">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1 leading-relaxed">{successMessage}</div>
                  </div>
                )}

                <form onSubmit={handleFormSubmit} className="space-y-4">
                  {/* Accessible BVN Mode Select */}
                  <div className="sr-only">
                    <label htmlFor="bvn-search-type">Select Search Type</label>
                    <select
                      id="bvn-search-type"
                      value={bvnSearchMode}
                      onChange={e => {
                        setBvnSearchMode(e.target.value as BvnSearchMode);
                        setBvnInputValue('');
                        setError(null);
                        setSuccessMessage(null);
                        resetIdempotency();
                      }}
                    >
                      <option value="bvn_number">BVN Number</option>
                      {bvnRetrievalAvailable && (
                        <option value="bvn_retrieval">Phone Number (BVN Retrieval)</option>
                      )}
                    </select>
                  </div>

                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="inline-flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
                      <CreditCard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>{bvnSearchMode === 'bvn_retrieval' ? 'Retrieve BVN' : 'Verify BVN'}</span>
                    </span>
                    <span className="text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      {bvnInputValue.replace(/\D/g, '').length}/11
                    </span>
                  </div>

                  {isAdminOps && (currentService.provider_options?.length ?? 0) > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="bvn-ops-provider-select"
                          className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                        >
                          API Provider
                        </label>
                        <span className="text-[11px] font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                          ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <select
                        id="bvn-ops-provider-select"
                        value={selectedProviderId || ''}
                        onChange={e => {
                          const nextPid = e.target.value;
                          setSelectedProviderByService(prev => ({ ...prev, [currentService.key]: nextPid }));
                          setError(null);
                          resetIdempotency();
                        }}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {(currentService.provider_options || []).map(opt => {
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

                  {/* Step 1: Visual BVN Slip Grid (BVN Number mode) OR BVN Retrieval Info (Phone retrieval mode) */}
                  {bvnSearchMode === 'bvn_number' ? (
                    <SlipFormatPicker
                      slips={activeBvnSlips}
                      selectedSlip={selectedBvnSlip}
                      loading={loadingServices}
                      emptyMessage="No active BVN slip formats are currently available. Please contact support."
                      getPrice={slip => computeBvnSlipPrice(slip)}
                      onSelect={id => {
                        setSelectedBvnSlipId(id);
                        setError(null);
                        resetIdempotency();
                      }}
                      onPreviewSpecimen={slip => setPreviewModalTemplate(slip)}
                      stepLabel="Step 1: Choose BVN Slip Format"
                    />
                  ) : (
                    <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                          Step 1: BVN Retrieval Service
                        </span>
                        <span className="font-mono text-xs font-extrabold text-blue-700 dark:text-blue-400 tabular-nums">
                          ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        Retrieves the citizen&apos;s 11-digit BVN and verified registry biodata via linked phone number. Once completed, you can view and download your HAMBAK BVN Summary Report PDF.
                      </p>
                    </div>
                  )}

                  {bvnSearchMode === 'bvn_retrieval' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="bvn-ret-firstname"
                          className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5"
                        >
                          First Name
                        </label>
                        <input
                          id="bvn-ret-firstname"
                          type="text"
                          value={bvnFirstName}
                          onChange={e => {
                            setBvnFirstName(e.target.value);
                            setError(null);
                            resetIdempotency();
                          }}
                          placeholder="e.g. MUSA"
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 uppercase"
                          required
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="bvn-ret-lastname"
                          className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5"
                        >
                          Last Name (Surname)
                        </label>
                        <input
                          id="bvn-ret-lastname"
                          type="text"
                          value={bvnLastName}
                          onChange={e => {
                            setBvnLastName(e.target.value);
                            setError(null);
                            resetIdempotency();
                          }}
                          placeholder="e.g. IBRAHIM"
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 uppercase"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {/* Step 2: BVN / Phone Input Field */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="bvn-search-value"
                        className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
                      >
                        Step 2: {bvnSearchMode === 'bvn_number' ? 'BVN Number (11 Digits)' : 'Phone Number (11 Digits)'}
                      </label>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {bvnInputValue.replace(/\D/g, '').length}/11 digits
                      </span>
                    </div>
                    <div className="relative">
                      {bvnSearchMode === 'bvn_number' ? (
                        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                      ) : (
                        <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                      )}
                      <input
                        id="bvn-search-value"
                        type={bvnSearchMode === 'bvn_number' ? 'text' : 'tel'}
                        inputMode="numeric"
                        maxLength={11}
                        value={bvnInputValue}
                        onChange={e => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                          setBvnInputValue(digits);
                          setError(null);
                          resetIdempotency();
                        }}
                        placeholder={
                          bvnSearchMode === 'bvn_number'
                            ? 'Enter 11-digit BVN (e.g. 22123456789)'
                            : 'e.g. 08012345678'
                        }
                        className="w-full min-h-[46px] pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono tabular-nums"
                        required
                      />
                    </div>
                  </div>

                  {/* Wallet & Final Charge Breakdown */}
                  <div
                    className={`rounded-2xl border p-4 space-y-2 text-xs ${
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
                      <span>{isTgdDirectWallet ? 'TheGreenDome Live Balance' : 'Available Wallet Balance'}</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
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
                            : 'Final Customer Charge'}
                      </span>
                      <span className="font-mono font-extrabold text-blue-700 dark:text-blue-400 tabular-nums">
                        ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between font-semibold">
                      <span className="text-slate-700 dark:text-slate-300">
                        {isTgdDirectWallet ? 'Est. TheGreenDome Balance After' : 'Balance After Verification'}
                      </span>
                      <span
                        className={`font-mono tabular-nums ${
                          insufficientBalance
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {tgdUnavailable
                          ? 'Wallet Unavailable'
                          : insufficientBalance
                            ? isTgdDirectWallet
                              ? 'Insufficient TheGreenDome Funds'
                              : 'Insufficient Balance'
                            : `₦${(activeWalletBalance - finalCharge).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
                      </span>
                    </div>
                    {isTgdDirectWallet && (
                      <p className="pt-1 text-[10px] text-teal-800/80 dark:text-teal-200/80">
                        HAMBAK Operations Wallet (₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}) will NOT be charged for this request.
                      </p>
                    )}
                  </div>

                  {/* Legal Authorization / Consent Checkbox */}
                  <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={e => {
                        setConsentAccepted(e.target.checked);
                        setError(null);
                      }}
                      className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      <strong className="text-slate-900 dark:text-white">Authorization Consent:</strong> I confirm that I have received explicit legal consent from the BVN holder to perform this verification under Nigerian data protection laws (NDPR) and CBN/NIBSS guidelines.
                    </span>
                  </label>

                  {/* Verify & Debit Wallet Button */}
                  <button
                    type="submit"
                    disabled={submitting || (bvnSearchMode === 'bvn_number' && activeBvnSlips.length === 0)}
                    className="w-full min-h-[48px] py-3.5 px-4 rounded-2xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-bold transition-all shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying BVN Record...</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {bvnSearchMode === 'bvn_retrieval' ? 'Retrieve BVN' : 'Verify BVN'} · ₦{finalCharge.toLocaleString('en-NG')}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>Protected wallet debit with automatic refund if verification fails</span>
                  </p>
                </form>
              </>
            ) : (
              /* Enrolment / Additional Services */
              <>
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-blue-600 dark:text-emerald-400 font-bold">
                    {String(currentService.category || '').replace(/_/g, ' ')}
                  </span>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{currentService.name}</h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{currentService.description}</p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Select Service</label>
                  <div className="grid grid-cols-1 gap-1.5 max-h-52 overflow-y-auto pr-1">
                    {(() => {
                      const catList: IdentityService[] = (categories as any)['additional_services'] || [];
                      const filteredList = catList.filter(s => !s.key.toLowerCase().startsWith('demo_'));
                      if (filteredList.length === 0) {
                        return (
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                            No active services are currently listed under this section.
                          </div>
                        );
                      }
                      return filteredList.map((srv: IdentityService) => {
                        const isSelected = selectedServiceKey === srv.key;
                        return (
                          <button
                            key={srv.key}
                            type="button"
                            onClick={() => {
                              setSelectedServiceKey(srv.key);
                              setError(null);
                              setSuccessMessage(null);
                              resetIdempotency();
                            }}
                            className={`flex items-center justify-between p-2.5 rounded-xl border text-xs text-left transition ${
                              isSelected
                                ? 'bg-blue-50 dark:bg-emerald-500/10 border-blue-500 dark:border-emerald-500/60 text-slate-900 dark:text-white font-semibold'
                                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            <span className="truncate pr-2">{srv.name}</span>
                            <span className="font-mono font-bold text-blue-700 dark:text-emerald-400 shrink-0">
                              ₦{getEffectiveServiceCharge(srv).toLocaleString()}
                            </span>
                          </button>
                        );
                      });
                    })()}
                  </div>
                </div>

                {error && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-rose-700 dark:text-rose-400 text-xs">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1 leading-relaxed">{error}</div>
                  </div>
                )}

                {successMessage && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1 leading-relaxed">{successMessage}</div>
                  </div>
                )}

                <form onSubmit={handleFormSubmit} className="space-y-4">
                  {isAdminOps && (currentService.provider_options?.length ?? 0) > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="fallback-ops-provider-select"
                          className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          API Provider
                        </label>
                        <span className="text-xs font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                          ₦{finalCharge.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <select
                        id="fallback-ops-provider-select"
                        value={selectedProviderId || ''}
                        onChange={e => {
                          const nextPid = e.target.value;
                          setSelectedProviderByService(prev => ({ ...prev, [currentService.key]: nextPid }));
                          setError(null);
                          resetIdempotency();
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white"
                      >
                        {(currentService.provider_options || []).map(opt => (
                          <option key={opt.provider_id} value={opt.provider_id}>
                            {opt.provider_name} — ₦{Number(opt.price ?? opt.total_charge ?? opt.provider_cost ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                            {!opt.executable ? ` (${opt.unavailable_reason || 'Unavailable'})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {(currentService.required_fields || []).includes('nin') && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        National Identification Number (NIN)
                      </label>
                      <input
                        type="text"
                        maxLength={16}
                        value={formData.nin || ''}
                        onChange={e => handleFieldChange('nin', e.target.value)}
                        placeholder="11-digit NIN"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white font-mono"
                        required
                      />
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('bvn') && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Bank Verification Number (BVN)
                      </label>
                      <input
                        type="text"
                        maxLength={11}
                        value={formData.bvn || ''}
                        onChange={e => handleFieldChange('bvn', e.target.value)}
                        placeholder="11-digit BVN"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white font-mono"
                        required
                      />
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('phone') && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Phone Number
                      </label>
                      <input
                        type="tel"
                        value={formData.phone || ''}
                        onChange={e => handleFieldChange('phone', e.target.value)}
                        placeholder="e.g. 08012345678"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white font-mono"
                        required
                      />
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('firstname') && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">First Name</label>
                        <input
                          type="text"
                          value={formData.firstname || ''}
                          onChange={e => handleFieldChange('firstname', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white uppercase"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Surname</label>
                        <input
                          type="text"
                          value={formData.lastname || ''}
                          onChange={e => handleFieldChange('lastname', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white uppercase"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('dob') && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Date of Birth</label>
                        <input
                          type="date"
                          value={formData.dob || ''}
                          onChange={e => handleFieldChange('dob', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Gender</label>
                        <select
                          value={formData.gender || 'F'}
                          onChange={e => handleFieldChange('gender', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="F">Female</option>
                          <option value="M">Male</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('first_name') && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">New First Name</label>
                        <input
                          type="text"
                          value={formData.first_name || ''}
                          onChange={e => handleFieldChange('first_name', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white uppercase"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">New Last Name</label>
                        <input
                          type="text"
                          value={formData.last_name || ''}
                          onChange={e => handleFieldChange('last_name', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white uppercase"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('address') && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Residential Address</label>
                        <input
                          type="text"
                          value={formData.address || ''}
                          onChange={e => handleFieldChange('address', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                          required
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <input
                          type="text"
                          placeholder="State"
                          value={formData.state || ''}
                          onChange={e => handleFieldChange('state', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                          required
                        />
                        <input
                          type="text"
                          placeholder="LGA"
                          value={formData.lga || ''}
                          onChange={e => handleFieldChange('lga', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                          required
                        />
                      </div>
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('bank_name') && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Bank</label>
                      {modBanks.length > 0 ? (
                        <select
                          value={formData.bank_name || modBanks[0].bank_name}
                          onChange={e => handleFieldChange('bank_name', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white"
                          required
                        >
                          {modBanks.map(b => (
                            <option key={b.bank_name} value={b.bank_name}>
                              {b.bank_name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                          {modBanksLoading
                            ? 'Loading available banks...'
                            : (modBanksError || 'No banks are currently available from the server. Please refresh later.')}
                        </div>
                      )}
                    </div>
                  )}

                  {(currentService.required_fields || []).includes('business_name') && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Business Name</label>
                      <input
                        type="text"
                        value={formData.business_name || ''}
                        onChange={e => handleFieldChange('business_name', e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white uppercase"
                        required
                      />
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={e => setConsentAccepted(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      <strong className="text-slate-900 dark:text-white">Authorization Consent:</strong> I confirm I have obtained legal authorization from the identity holder to submit this request.
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 px-4 rounded-2xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold transition-all shadow-lg shadow-blue-600/20 flex items-center justify-center gap-2"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Processing Request...</span>
                      </>
                    ) : (
                      <>
                        <span>Verify &amp; Debit Wallet (₦{finalCharge.toLocaleString('en-NG')})</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>
              </>
            )}
          </div>

          <div className="lg:col-span-7 space-y-4">
            {submitting ? (
              <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 sm:p-14 text-center space-y-4 shadow-sm">
                <Loader2 className="w-10 h-10 text-blue-600 dark:text-blue-400 animate-spin mx-auto" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Verifying Identity Record</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
                    Please hold on while we retrieve and format your verification report. Do not close or refresh this page.
                  </p>
                </div>
              </div>
            ) : pendingVerification ? (
              <div className="no-print rounded-3xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 p-6 sm:p-8 space-y-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                      <Clock className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 block">
                        {pendingVerification.fulfilmentMode === 'internal_manual'
                          ? 'Manual Processing'
                          : 'Asynchronous Provider Processing'}
                      </span>
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                        {pendingVerification.serviceName}
                      </h3>
                    </div>
                  </div>
                  {pendingVerification.fulfilmentMode !== 'internal_manual' && (
                    <button
                      type="button"
                      onClick={() => handlePollStatus(pendingVerification.id || pendingVerification.reference, false)}
                      disabled={pollingRef === (pendingVerification.id || pendingVerification.reference)}
                      className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          pollingRef === (pendingVerification.id || pendingVerification.reference) ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {pollingRef === (pendingVerification.id || pendingVerification.reference)
                          ? 'Checking...'
                          : 'Check Status'}
                      </span>
                    </button>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {pendingVerification.message}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] uppercase font-semibold text-slate-500 block">
                      Reference
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white mt-0.5 block break-all">
                      {pendingVerification.reference}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] uppercase font-semibold text-slate-500 block">
                      Status
                    </span>
                    <span className="font-bold text-amber-700 dark:text-amber-300 mt-0.5 block">
                      PENDING
                    </span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] uppercase font-semibold text-slate-500 block">
                      {pendingVerification.slaDueAt ? 'Target SLA' : 'Fulfilment Channel'}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white mt-0.5 block">
                      {pendingVerification.slaDueAt
                        ? new Date(pendingVerification.slaDueAt).toLocaleString('en-NG')
                        : pendingVerification.fulfilmentMode === 'internal_manual'
                        ? 'Manual Desk'
                        : 'Registry Async'}
                    </span>
                  </div>
                </div>
              </div>
            ) : report && verifiedRecord ? (
              <div className={`rounded-3xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-500/30 p-5 sm:p-8 space-y-6 shadow-sm ${slipModalOpen ? 'no-print' : 'print-only-area'}`}>
                {/* Report Top Bar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-blue-600/15 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wide">
                        {companyName}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-0.5">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {report.isBvnReport ? 'BVN Verification Report' : 'NIN Verification Report'} &bull; {report.slipTypeName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                            report.hasOriginalPdf
                              ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20'
                          }`}
                        >
                          {report.hasOriginalPdf
                            ? report.isProviderIssued
                              ? 'Original Provider PDF'
                              : 'Verified Official PDF'
                            : report.isBvnReport
                            ? 'Biodata Summary'
                            : 'Biodata Only (No PDF)'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="no-print flex items-center gap-2 flex-wrap">
                    {report.hasOriginalPdf && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSlipRecord(activeDisplayRecord);
                          setSlipModalOpen(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview Official PDF</span>
                      </button>
                    )}
                    {(report.hasOriginalPdf || report.isBvnReport) && (
                      <button
                        type="button"
                        onClick={() => handleDirectDownloadPdf(activeDisplayRecord)}
                        disabled={downloadingPdf}
                        className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs whitespace-nowrap"
                      >
                        {downloadingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                        <span>
                          {downloadingPdf
                            ? 'Preparing PDF...'
                            : report.hasOriginalPdf
                            ? 'Download Original PDF'
                            : 'Download Summary PDF'}
                        </span>
                      </button>
                    )}
                    {activeDisplayRecord?.secondary_result_document && (
                      <button
                        type="button"
                        onClick={() => {
                          const doc = activeDisplayRecord.secondary_result_document;
                          const url = doc?.download_url || doc?.file_url;
                          if (url) {
                            void api.downloadProtectedFile(url, doc?.original_name || `${report.reference}_report.pdf`);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-600 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{activeDisplayRecord.secondary_result_document.source_label || 'Report PDF'}</span>
                      </button>
                    )}
                    {activeDisplayRecord?.result_photo_document && (
                      <button
                        type="button"
                        onClick={() => {
                          const doc = activeDisplayRecord.result_photo_document;
                          const url = doc?.download_url || doc?.file_url;
                          if (url) {
                            void api.downloadProtectedFile(url, doc?.original_name || `${report.reference}_photo.jpg`);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{activeDisplayRecord.result_photo_document.source_label || 'Subject Photo'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handlePrintResult()}
                      className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{report.hasOriginalPdf ? 'Print Slip' : 'Print'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSlipRecord(activeDisplayRecord);
                        setSlipModalOpen(true);
                      }}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Full View</span>
                    </button>
                  </div>
                </div>

                {matchedRecordsList.length > 1 && (
                  <div className="no-print rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="text-xs text-blue-900 dark:text-blue-200 font-medium">
                      Multiple demographic matches found ({matchedRecordsList.length} records). Select a record to preview or print:
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {matchedRecordsList.map((mRec, idx) => (
                        <button
                          key={`match-${idx}`}
                          type="button"
                          onClick={() => {
                            setPhotoLoadError(false);
                            setMatchedRecordIdx(idx);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                            safeMatchedIdx === idx
                              ? 'bg-blue-700 text-white'
                              : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          Record {idx + 1}{mRec?.nin ? ` (${String(mRec.nin).slice(-4)})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {report.hasOriginalPdf ? (
                  <div className="no-print rounded-2xl border border-blue-200 dark:border-blue-500/30 bg-slate-50 dark:bg-slate-950 overflow-hidden shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            Official Verification Slip &bull; {report.slipTypeName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            Ref: {report.reference} &bull; {report.status}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSlipRecord(activeDisplayRecord);
                            setSlipModalOpen(true);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Fullscreen</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDirectDownloadPdf(activeDisplayRecord)}
                          disabled={downloadingPdf}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          {downloadingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePrintResult()}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print</span>
                        </button>
                      </div>
                    </div>

                    <div className="h-[520px] sm:h-[620px] w-full bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
                      {loadingInlinePdf ? (
                        <div className="flex flex-col items-center gap-2.5 text-slate-600 dark:text-slate-300 text-xs">
                          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                          <span>Loading official verification slip PDF...</span>
                        </div>
                      ) : inlinePdfBlobUrl ? (
                        <iframe
                          src={inlinePdfBlobUrl}
                          title={`Official Verification Slip ${report.reference}`}
                          className="w-full h-full border-0 bg-white"
                        />
                      ) : (
                        <div className="p-6 text-center space-y-3 max-w-md">
                          <AlertCircle className="w-7 h-7 text-amber-500 mx-auto" />
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {inlinePdfError || 'The official slip preview could not be rendered inline. You can retry previewing or download the PDF directly.'}
                          </p>
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleRetryInlinePdf()}
                              className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Retry Preview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDirectDownloadPdf(activeDisplayRecord)}
                              className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download PDF</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  !report.isBvnReport ? (
                    <div className="no-print rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
                      The official provider PDF slip was not returned for this query. Verified identity fields remain visible below; no manual substitute slip will be generated.
                    </div>
                  ) : (
                    <div className="no-print rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60 px-4 py-3 text-xs text-blue-800 dark:text-blue-200">
                      Verified BVN biodata was returned without a provider-issued PDF slip. Use <strong>Download Summary PDF</strong> or <strong>Print</strong> above to save your formatted HAMBAK BVN Summary Report.
                    </div>
                  )
                )}

                {/* Readable Identity Report Card */}
                <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
                    {report.photo && !photoLoadError ? (
                      <div className="w-28 h-34 rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0 shadow-sm">
                        <img
                          src={report.photo}
                          alt={report.fullName || 'Verified Subject Photograph'}
                          className="w-full h-full object-cover"
                          onError={() => setPhotoLoadError(true)}
                        />
                      </div>
                    ) : (
                      <div className="w-28 h-32 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60 shrink-0 flex flex-col items-center justify-center p-2 text-center">
                        <FileText className="w-6 h-6 text-slate-400 mb-1" />
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                          {photoLoadError ? 'Photo unavailable' : 'No photo returned'}
                        </span>
                      </div>
                    )}

                    <div className="flex-1 w-full space-y-3">
                      {report.fullName && (
                        <div>
                          <div className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400">Full Name</div>
                          <div className="text-lg font-extrabold text-slate-900 dark:text-white">{report.fullName}</div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        {reportFields.map(field => (
                          <div key={field.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
                            <div className="text-slate-500 dark:text-slate-400 text-[10px] uppercase font-bold">
                              {field.label}
                            </div>
                            <div
                              className={`text-slate-900 dark:text-white font-semibold mt-0.5 break-words ${
                                field.mono ? 'font-mono' : ''
                              }`}
                            >
                              {field.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Transaction & Verification Metadata */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold block">
                        Transaction Reference
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">{report.reference}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold block">
                        Verification Date
                      </span>
                      <span className="text-slate-700 dark:text-slate-300 font-medium">{report.verifiedAt}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold block">
                        Verification Status
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold font-mono">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{report.status}</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Legal Notice */}
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    This {companyName} verification report is provided for authorized identity validation and KYC records. It does not replace {report.isBvnReport ? 'official banking credentials issued directly by CBN/NIBSS' : 'an official government-issued NIMC identity card'}.
                  </span>
                </div>
              </div>
            ) : (
              /* Clean Empty State */
              <div className="no-print rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 sm:p-12 text-center space-y-4 shadow-sm">
                <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 mx-auto flex items-center justify-center">
                  <FileText className="w-7 h-7" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Ready to Verify</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1 leading-relaxed">
                    {activeCategory === 'bvn_verify'
                      ? 'Pick your preferred BVN slip format, enter the 11-digit BVN or linked phone number, and click '
                      : 'Choose a search method, select your preferred slip format, enter the NIN or phone number, and click '}
                    <strong>Verify</strong> to view your report.
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-w-md mx-auto text-left text-xs space-y-1.5">
                  <div className="font-semibold text-blue-700 dark:text-blue-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Automatic Wallet Protection</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed">
                    If a verification query cannot be completed, your wallet is automatically refunded immediately with a full ledger reference.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <VerificationHistoryView
          history={history}
          modHistory={modHistory}
          enrolmentHistory={enrolmentHistory}
          additionalHistory={additionalHistory}
          historyTabFilter={historyTabFilter}
          historySearch={historySearch}
          historyLoading={historyLoading}
          pollingRef={pollingRef}
          loadingRecordId={loadingRecordId}
          loadingOfficialDocId={loadingOfficialDocId}
          onChangeTab={tab => setHistoryTabFilter(tab)}
          onChangeSearch={q => setHistorySearch(q)}
          onRefresh={() => void loadHistory()}
          onPollInstantStatus={(idOrRef, isManual) => void handlePollStatus(idOrRef, isManual)}
          onOpenInstantReport={item => void handleOpenHistoryRecord(item)}
          onOfficialResultFile={(key, url, name, mime, mode) =>
            void handleOfficialResultFile(key, url, name, mime, mode)
          }
          onDownloadHistorySummaryPdf={item => void handleDownloadHistorySummaryPdf(item)}
          onSwitchWorkspace={cat => handleSwitchCategory(cat)}
        />
      )}

      {/* Printable & Downloadable Report Modal */}
      <IdentitySlipModal
        isOpen={slipModalOpen}
        onClose={() => setSlipModalOpen(false)}
        record={activeSlipRecord}
      />

      {/* Transaction PIN Authorization Modal */}
      <TransactionPinModal
        isOpen={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onSuccess={(verifiedPin) => {
          setPinModalOpen(false);
          void executeVerification(verifiedPin);
        }}
        title="Authorize Verification"
        description={(() => {
          const rawTarget =
            activeCategory === 'nin_verify'
              ? (ninSearchType === 'demo_v1'
                  ? `${demoFirstName.trim().toUpperCase()} ${demoLastName.trim().toUpperCase()}`.trim()
                  : ninInputValue.replace(/\s+/g, ''))
              : activeCategory === 'bvn_verify'
              ? bvnInputValue.replace(/\s+/g, '')
              : String(formData.nin || formData.bvn || formData.phone || '').trim();
          const maskedTarget = rawTarget ? maskSearchIdentifier(rawTarget) : '';
          const svcLabel = currentService?.name || 'Identity Verification';
          return maskedTarget
            ? `Service: ${svcLabel} • Target: ${maskedTarget}. Enter your ${user?.pin_length || 4}-digit Transaction PIN to authorize and debit ₦${finalCharge.toLocaleString('en-NG')}.`
            : `Service: ${svcLabel}. Enter your ${user?.pin_length || 4}-digit Transaction PIN to authorize and debit ₦${finalCharge.toLocaleString('en-NG')}.`;
        })()}
        amount={finalCharge}
      />

      {/* Specimen Zoom Preview Modal */}
      {previewModalTemplate && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl my-8">
            <div className="flex items-center justify-between px-5 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  {previewModalTemplate.name}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-bold">
                  SAMPLE SPECIMEN
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalTemplate(null)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center max-h-[60vh]">
                <img
                  src={previewModalTemplate.demo_image_url}
                  alt={previewModalTemplate.name}
                  className="w-full h-auto object-contain max-h-[58vh]"
                />
                <div className="absolute inset-0 bg-slate-950/20 flex items-center justify-center pointer-events-none select-none">
                  <div className="border-2 border-dashed border-amber-400/80 bg-amber-950/85 text-amber-200 px-4 py-2 rounded-xl text-xs font-mono font-black tracking-widest rotate-[-8deg] shadow-2xl">
                    {previewModalTemplate.watermark_text || 'SAMPLE SPECIMEN'}
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">{previewModalTemplate.name}</span>
                  {(isAdminOps || (previewModalTemplate.price !== null && previewModalTemplate.price !== undefined)) && (
                    <span className="font-mono font-bold text-blue-700 dark:text-emerald-400">
                      ₦{Number(isAdminOps ? finalCharge : previewModalTemplate.price).toLocaleString('en-NG')}
                    </span>
                  )}
                </div>
                <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed">
                  {previewModalTemplate.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (previewModalTemplate.category === 'BVN') {
                    setSelectedBvnSlipId(previewModalTemplate.id);
                  } else {
                    setSelectedSlipId(previewModalTemplate.id);
                  }
                  setPreviewModalTemplate(null);
                  resetIdempotency();
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl transition"
              >
                Use This Slip Format
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Official Result PDF Preview Modal (History) */}
      {officialDocPreview && (
        <div className="no-print fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 text-xs">
              <span className="font-bold text-slate-900 dark:text-white truncate pr-4">
                {officialDocPreview.name}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={officialDocPreview.blobUrl}
                  download={officialDocPreview.name}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      URL.revokeObjectURL(officialDocPreview.blobUrl);
                    } catch {
                    }
                    setOfficialDocPreview(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 dark:bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              {isPdfDocument(officialDocPreview.mimeType, officialDocPreview.name) ? (
                <iframe
                  src={officialDocPreview.blobUrl}
                  title={officialDocPreview.name}
                  className="w-full h-[65vh] rounded-xl bg-white"
                />
              ) : (
                <img
                  src={officialDocPreview.blobUrl}
                  alt={officialDocPreview.name}
                  className="max-w-full max-h-[68vh] object-contain rounded-xl"
                />
              )}
            </div>
          </div>
        </div>
      )}
      </IdentityConsoleShell>
    </>
  );
};
