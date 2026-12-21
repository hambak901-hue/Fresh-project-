/**
 * @file TelecomPage.tsx
 * HAMBAKTECH Fintech Telecommunications Customer Hub & SPA Workspace.
 * Integrates hash URL routing, per-user in-memory draft store, honest per-endpoint
 * catalog/error/availability states, refunded status display, responsive 3x3 service grid
 * (all 9 services visible with honest status badges), and dedicated 4-step workflows.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { BrandLogo } from '../common/BrandLogo';
import { TransactionPinModal } from './TransactionPinModal';
import { getInitialsAvatar } from '../../lib/avatar';
import {
  AirtimePinDenomination,
  AirtimeSwapConfigItem,
  CablePackageItem,
  DataPinDenomination,
  ElectricityDiscoItem,
  ExamPackageItem,
  TelecomOrder,
  TelecomPlanItem,
  VirtualAccountStateResponse,
} from '../../types';
import {
  CarrierCode,
  CatalogStatusInfo,
  classifyApiError,
  createInitialTelecomDrafts,
  CustomerAccountSnapshot,
  formatNaira,
  isValidTelecomTab,
  normalizeOrderOutcome,
  ServiceAvailabilityInfo,
  TelecomDraftStore,
  TelecomTab,
} from './telecom/types';
import { AirtimeServiceView } from './telecom/AirtimeServiceView';
import { DataServiceView } from './telecom/DataServiceView';
import { AirtimeSwapView } from './telecom/AirtimeSwapView';
import {
  AirtimePinServiceView,
  DataPinServiceView,
} from './telecom/PinVendingViews';
import {
  BulkSmsServiceView,
  CableTvServiceView,
  ElectricityServiceView,
  ExamCardsServiceView,
} from './telecom/UtilityBillsViews';
import { OrdersReceiptsView } from './telecom/OrdersReceiptsView';
import { CustomerPortalFooter, TelecomCatalogNotice } from './telecom/TelecomShared';
import { CarrierLogo } from './telecom/CarrierLogo';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Gift,
  GraduationCap,
  History,
  Home,
  LayoutGrid,
  MessageSquare,
  Phone,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  ShieldCheck,
  Signal,
  Tv,
  User as UserIcon,
  Wallet,
  X,
  Zap,
} from 'lucide-react';

export interface TelecomPageProps {
  onNavigateToPage?: (
    page: 'wallet' | 'referrals' | 'profile' | 'transactions' | 'orders' | 'nin' | 'support'
  ) => void;
  onOpenFundModal?: () => void;
}

type ActiveView = 'hub' | TelecomTab;
type PurchaseServiceKey = Exclude<TelecomTab, 'history'>;

interface ServiceTileConfig {
  id: PurchaseServiceKey;
  label: string;
  tileBg: string;
  circleBg: string;
  icon: React.FC<{ className?: string }>;
}

const SERVICE_TILES: ServiceTileConfig[] = [
  {
    id: 'airtime',
    label: 'Airtime',
    tileBg: 'bg-rose-50/90 hover:bg-rose-100/80 dark:bg-rose-950/35 dark:hover:bg-rose-950/55 border-rose-200/70 dark:border-rose-900/50',
    circleBg: 'bg-rose-600 text-white',
    icon: Phone,
  },
  {
    id: 'data',
    label: 'Data',
    tileBg: 'bg-sky-50/90 hover:bg-sky-100/80 dark:bg-sky-950/35 dark:hover:bg-sky-950/55 border-sky-200/70 dark:border-sky-900/50',
    circleBg: 'bg-cyan-600 text-white',
    icon: Signal,
  },
  {
    id: 'electricity',
    label: 'Electricity',
    tileBg: 'bg-lime-50/90 hover:bg-lime-100/80 dark:bg-lime-950/35 dark:hover:bg-lime-950/55 border-lime-200/70 dark:border-lime-900/50',
    circleBg: 'bg-lime-600 text-white',
    icon: Zap,
  },
  {
    id: 'data_pin',
    label: 'Data Pin',
    tileBg: 'bg-red-50/90 hover:bg-red-100/80 dark:bg-red-950/35 dark:hover:bg-red-950/55 border-red-200/70 dark:border-red-900/50',
    circleBg: 'bg-red-500 text-white',
    icon: Printer,
  },
  {
    id: 'exam',
    label: 'Exam Pin',
    tileBg: 'bg-amber-50/90 hover:bg-amber-100/80 dark:bg-amber-950/35 dark:hover:bg-amber-950/55 border-amber-200/70 dark:border-amber-900/50',
    circleBg: 'bg-amber-500 text-white',
    icon: GraduationCap,
  },
  {
    id: 'cable',
    label: 'Cable',
    tileBg: 'bg-blue-50/90 hover:bg-blue-100/80 dark:bg-blue-950/35 dark:hover:bg-blue-950/55 border-blue-200/70 dark:border-blue-900/50',
    circleBg: 'bg-sky-500 text-white',
    icon: Tv,
  },
  {
    id: 'airtime_pin',
    label: 'Airtime Pin',
    tileBg: 'bg-teal-50/90 hover:bg-teal-100/80 dark:bg-teal-950/35 dark:hover:bg-teal-950/55 border-teal-200/70 dark:border-teal-900/50',
    circleBg: 'bg-teal-600 text-white',
    icon: CreditCard,
  },
  {
    id: 'airtime_swap',
    label: 'Airtime2Cash',
    tileBg: 'bg-orange-50/90 hover:bg-orange-100/80 dark:bg-orange-950/35 dark:hover:bg-orange-950/55 border-orange-200/70 dark:border-orange-900/50',
    circleBg: 'bg-orange-600 text-white',
    icon: Repeat,
  },
  {
    id: 'bulksms',
    label: 'Bulk SMS',
    tileBg: 'bg-violet-50/90 hover:bg-violet-100/80 dark:bg-violet-950/35 dark:hover:bg-violet-950/55 border-violet-200/70 dark:border-violet-900/50',
    circleBg: 'bg-purple-600 text-white',
    icon: MessageSquare,
  },
];

const QUICK_SWITCH_TABS: Array<{ id: TelecomTab; label: string }> = [
  { id: 'airtime', label: 'Airtime' },
  { id: 'data', label: 'Data' },
  { id: 'electricity', label: 'Electricity' },
  { id: 'cable', label: 'Cable TV' },
  { id: 'exam', label: 'Exam PIN' },
  { id: 'airtime_pin', label: 'Airtime PIN' },
  { id: 'data_pin', label: 'Data PIN' },
  { id: 'airtime_swap', label: 'Airtime2Cash' },
  { id: 'bulksms', label: 'Bulk SMS' },
  { id: 'history', label: 'History' },
];

function readServiceFromHash(): { view: ActiveView; invalidValue: string | null } {
  try {
    const rawHash = window.location.hash || '';
    const qIdx = rawHash.indexOf('?');
    if (qIdx === -1) return { view: 'hub', invalidValue: null };
    const params = new URLSearchParams(rawHash.slice(qIdx + 1));
    const service = params.get('service');
    if (!service || service.trim().toLowerCase() === 'hub') {
      return { view: 'hub', invalidValue: null };
    }
    if (isValidTelecomTab(service)) {
      return { view: service.trim().toLowerCase() as TelecomTab, invalidValue: null };
    }
    return { view: 'hub', invalidValue: service };
  } catch {
    return { view: 'hub', invalidValue: null };
  }
}

function writeServiceToHash(view: ActiveView, mode: 'push' | 'replace' = 'push'): void {
  try {
    const rawHash = window.location.hash || '#portal?tab=telecom';
    const qIdx = rawHash.indexOf('?');
    const base = qIdx === -1 ? rawHash || '#portal' : rawHash.slice(0, qIdx);
    const params = new URLSearchParams(qIdx === -1 ? '' : rawHash.slice(qIdx + 1));
    if (!params.get('tab')) {
      params.set('tab', 'telecom');
    }
    if (view === 'hub') {
      params.delete('service');
    } else {
      params.set('service', view);
    }
    const qs = params.toString();
    const nextHash = qs ? `${base}?${qs}` : base;
    if (window.location.hash === nextHash) return;
    if (mode === 'replace') {
      window.history.replaceState(window.history.state, '', nextHash);
    } else {
      window.history.pushState(window.history.state, '', nextHash);
    }
  } catch {
    // ignore environments where history API is restricted
  }
}

function getActivityMeta(serviceRaw?: string): {
  title: string;
  icon: React.FC<{ className?: string }>;
  iconBoxClass: string;
} {
  const s = String(serviceRaw || '').toLowerCase();
  if (s === 'data') {
    return { title: 'Data', icon: Signal, iconBoxClass: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300' };
  }
  if (s === 'airtime') {
    return { title: 'Airtime', icon: Phone, iconBoxClass: 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300' };
  }
  if (s === 'electricity') {
    return { title: 'Electricity', icon: Zap, iconBoxClass: 'bg-lime-50 dark:bg-lime-950/50 text-lime-700 dark:text-lime-300' };
  }
  if (s === 'cable') {
    return { title: 'Cable TV', icon: Tv, iconBoxClass: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300' };
  }
  if (s === 'exam') {
    return { title: 'Exam PIN', icon: GraduationCap, iconBoxClass: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300' };
  }
  if (s === 'airtime_pin') {
    return { title: 'Airtime PIN', icon: CreditCard, iconBoxClass: 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300' };
  }
  if (s === 'data_pin') {
    return { title: 'Data PIN', icon: Printer, iconBoxClass: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300' };
  }
  if (s === 'airtime_swap') {
    return { title: 'Airtime2Cash', icon: Repeat, iconBoxClass: 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300' };
  }
  if (s === 'bulksms') {
    return { title: 'Bulk SMS', icon: MessageSquare, iconBoxClass: 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300' };
  }
  return { title: 'Telecom Order', icon: Receipt, iconBoxClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300' };
}

function renderStatusTone(info: ServiceAvailabilityInfo): string {
  if (info.status === 'available') return 'text-emerald-700 dark:text-emerald-400';
  if (info.status === 'info') return 'text-sky-700 dark:text-sky-400';
  if (info.status === 'loading') return 'text-slate-500 dark:text-slate-400';
  if (info.status === 'out_of_stock' || info.status === 'empty' || info.status === 'unavailable') {
    return 'text-amber-700 dark:text-amber-400';
  }
  return 'text-rose-700 dark:text-rose-400';
}

export const TelecomPage: React.FC<TelecomPageProps> = ({
  onNavigateToPage,
  onOpenFundModal,
}) => {
  const { user, refreshUser, openPinSetupModal } = useAuth();
  const { branding } = useCms();

  const [activeView, setActiveView] = useState<ActiveView>(() => readServiceFromHash().view);
  const [showMoreSheet, setShowMoreSheet] = useState<boolean>(false);
  const [hideBalance, setHideBalance] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('hambak_hide_balance') === '1';
    } catch {
      return false;
    }
  });
  const [copiedAccount, setCopiedAccount] = useState<boolean>(false);
  const [avatarFailed, setAvatarFailed] = useState<boolean>(false);

  // In-memory draft store (never persisted to localStorage/sessionStorage; cleared on user change/logout)
  const [drafts, setDrafts] = useState<TelecomDraftStore>(() =>
    createInitialTelecomDrafts(user?.full_name || '')
  );
  const prevUserIdRef = useRef<string | number | null>(user?.id ?? null);

  useEffect(() => {
    const currentId = user?.id ?? null;
    if (prevUserIdRef.current !== currentId) {
      prevUserIdRef.current = currentId;
      setDrafts(createInitialTelecomDrafts(user?.full_name || ''));
      setAvatarFailed(false);
    }
  }, [user?.id, user?.full_name]);

  const updateDraft = useCallback(
    <K extends keyof TelecomDraftStore>(key: K, patch: Partial<TelecomDraftStore[K]>) => {
      setDrafts((prev) => ({
        ...prev,
        [key]: { ...prev[key], ...patch },
      }));
    },
    []
  );

  const clearDraft = useCallback(
    <K extends keyof TelecomDraftStore>(key: K) => {
      const fresh = createInitialTelecomDrafts(user?.full_name || '');
      setDrafts((prev) => ({
        ...prev,
        [key]: fresh[key],
      }));
    },
    [user?.full_name]
  );

  // Loading & feedback
  const [refreshingHub, setRefreshingHub] = useState<boolean>(false);
  const [hubNotice, setHubNotice] = useState<string | null>(null);

  // Per-endpoint truthful catalog statuses
  const [plansStatus, setPlansStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [configStatus, setConfigStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [airtimePinStatus, setAirtimePinStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [dataPinStatus, setDataPinStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [swapStatus, setSwapStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [cableStatus, setCableStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [electricityStatus, setElectricityStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [examStatus, setExamStatus] = useState<CatalogStatusInfo>({ status: 'loading' });
  const [ordersStatus, setOrdersStatus] = useState<CatalogStatusInfo>({ status: 'loading' });

  // PIN authorization modal state
  const [isPinModalOpen, setIsPinModalOpen] = useState<boolean>(false);
  const [pendingPinAction, setPendingPinAction] = useState<
    ((verifiedPin?: string) => Promise<void>) | null
  >(null);
  const [pinModalTitle, setPinModalTitle] = useState<string>('Authorize Transaction');
  const [pinModalDesc, setPinModalDesc] = useState<string>('');
  const [pinModalAmount, setPinModalAmount] = useState<number | undefined>(undefined);

  // Backend catalog & availability states
  const [availableCategories, setAvailableCategories] = useState<Set<string> | null>(null);
  const [availableAirtimeNetworks, setAvailableAirtimeNetworks] = useState<CarrierCode[]>([
    'MTN',
    'AIRTEL',
    'GLO',
    '9MOBILE',
  ]);
  const [availableDataNetworks, setAvailableDataNetworks] = useState<CarrierCode[]>([
    'MTN',
    'AIRTEL',
    'GLO',
    '9MOBILE',
  ]);

  const [airtimeDiscountPercent, setAirtimeDiscountPercent] = useState<number>(0);
  const [dataPlans, setDataPlans] = useState<TelecomPlanItem[]>([]);
  const [categoriesByNetwork, setCategoriesByNetwork] = useState<Record<string, string[]>>({});

  const [airtimePinDenoms, setAirtimePinDenoms] = useState<AirtimePinDenomination[]>([]);
  const [airtimePinCatalogueStatus, setAirtimePinCatalogueStatus] = useState<string>('');
  const [dataPinDenoms, setDataPinDenoms] = useState<DataPinDenomination[]>([]);
  const [dataPinAvailable, setDataPinAvailable] = useState<boolean>(false);
  const [dataPinCatalogueStatus, setDataPinCatalogueStatus] = useState<string>('');

  const [swapConfigs, setSwapConfigs] = useState<AirtimeSwapConfigItem[]>([]);
  const [swapEndpointEnabled, setSwapEndpointEnabled] = useState<boolean>(false);
  const [configSwapEnabled, setConfigSwapEnabled] = useState<boolean | null>(null);

  const [cablePackages, setCablePackages] = useState<Record<string, CablePackageItem[]>>({});
  const [discos, setDiscos] = useState<ElectricityDiscoItem[]>([]);
  const [examPackages, setExamPackages] = useState<ExamPackageItem[]>([]);
  const [bulkSmsConfig, setBulkSmsConfig] = useState<{
    loaded: boolean;
    enabled: boolean;
    unit_price: number;
    max_recipients: number;
    default_sender: string;
  }>({
    loaded: false,
    enabled: false,
    unit_price: 3.5,
    max_recipients: 500,
    default_sender: 'HAMBAK',
  });

  // Hub wallet extras & orders
  const [virtualAccount, setVirtualAccount] = useState<VirtualAccountStateResponse | null>(null);
  const [referralBonus, setReferralBonus] = useState<number | null>(null);
  const [accountSnapshot, setAccountSnapshot] = useState<CustomerAccountSnapshot>({
    walletBalance: Number(user?.wallet_balance ?? 0),
    tier: Number(user?.tier ?? 1),
    pointsBalance: null,
    totalRefunded: null,
    loaded: false,
  });
  const [orders, setOrders] = useState<TelecomOrder[]>([]);
  const [inspectOrder, setInspectOrder] = useState<TelecomOrder | null>(null);

  // Sync URL on mount if ?service=... was invalid, and listen to browser back/forward
  useEffect(() => {
    const initial = readServiceFromHash();
    if (initial.invalidValue) {
      setHubNotice(`Unknown telecom service "${initial.invalidValue}". Returned to Telecom Hub.`);
      writeServiceToHash('hub', 'replace');
    }

    const handleLocationSync = () => {
      const next = readServiceFromHash();
      if (next.invalidValue) {
        setHubNotice(`Unknown telecom service "${next.invalidValue}". Returned to Telecom Hub.`);
        setActiveView('hub');
        writeServiceToHash('hub', 'replace');
      } else {
        setActiveView(next.view);
      }
    };

    window.addEventListener('hashchange', handleLocationSync);
    window.addEventListener('popstate', handleLocationSync);
    return () => {
      window.removeEventListener('hashchange', handleLocationSync);
      window.removeEventListener('popstate', handleLocationSync);
    };
  }, []);

  const navigateToView = useCallback((view: ActiveView) => {
    setActiveView(view);
    writeServiceToHash(view, 'push');
  }, []);

  useEffect(() => {
    setAccountSnapshot((prev) => ({
      ...prev,
      walletBalance: Number(user?.wallet_balance ?? 0),
      tier: Number(user?.tier ?? 1),
    }));
  }, [user?.wallet_balance, user?.tier]);

  const toggleHideBalance = () => {
    setHideBalance((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('hambak_hide_balance', next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  const loadOrders = useCallback(async () => {
    setOrdersStatus({ status: 'loading' });
    try {
      const res = await api.getTelecomHistory();
      if (!res || !Array.isArray(res.orders)) {
        setOrders([]);
        setOrdersStatus({
          status: 'invalid',
          message: 'Unexpected order history response format.',
        });
        return;
      }
      setOrders(res.orders);
      setOrdersStatus({ status: res.orders.length > 0 ? 'ready' : 'empty' });
    } catch (err) {
      setOrdersStatus(classifyApiError(err, 'Unable to load telecom order history.'));
    }
  }, []);

  const loadHubExtras = useCallback(async () => {
    const [vaRes, refRes, dashRes] = await Promise.all([
      api.getVirtualAccount(false).catch(() => null),
      api.getReferralDashboard().catch(() => null),
      api.getCustomerSummary().catch(() => null),
    ]);

    if (vaRes) setVirtualAccount(vaRes);
    const refBal: any = refRes?.balance || (refRes as any)?.summary || null;
    if (refBal) {
      const cash = Number(
        refBal.available_balance ??
          refBal.available_cash_reward ??
          refBal.cash_balance ??
          0
      );
      setReferralBonus(Number.isFinite(cash) ? cash : 0);
    }

    const dashUser: any = (dashRes as any)?.user || {};
    const dashMetrics: any = (dashRes as any)?.metrics || {};
    setAccountSnapshot({
      walletBalance: Number(dashUser.wallet_balance ?? dashMetrics.wallet_balance ?? user?.wallet_balance ?? 0),
      tier: Number(dashUser.tier ?? user?.tier ?? 1),
      pointsBalance:
        typeof refBal?.points_balance === 'number'
          ? refBal.points_balance
          : typeof dashUser.points_balance === 'number'
          ? dashUser.points_balance
          : null,
      totalRefunded:
        typeof dashMetrics.total_refunded === 'number' ? dashMetrics.total_refunded : null,
      loaded: true,
    });
  }, [user?.tier, user?.wallet_balance]);

  const loadAllCatalogs = useCallback(async () => {
    setPlansStatus({ status: 'loading' });
    setConfigStatus({ status: 'loading' });
    setAirtimePinStatus({ status: 'loading' });
    setDataPinStatus({ status: 'loading' });
    setSwapStatus({ status: 'loading' });
    setCableStatus({ status: 'loading' });
    setElectricityStatus({ status: 'loading' });
    setExamStatus({ status: 'loading' });

    const validNets: CarrierCode[] = ['MTN', 'AIRTEL', 'GLO', '9MOBILE'];

    const [
      plansOut,
      cfgOut,
      airtimePinOut,
      dataPinOut,
      swapOut,
      cableOut,
      discosOut,
      examOut,
    ] = await Promise.allSettled([
      api.getTelecomPlans(),
      api.getTelecomConfig(),
      api.getAirtimePinDenominations(false),
      api.getDataPinDenominations(),
      api.getAirtimeSwapConfig(),
      api.getCablePackages(),
      api.getElectricityDiscos(),
      api.getExamPackages(),
    ]);

    // 1. Plans & global categories
    if (plansOut.status === 'fulfilled') {
      const resAny: any = plansOut.value;
      if (!resAny || typeof resAny !== 'object' || !Array.isArray(resAny.plans)) {
        setPlansStatus({ status: 'invalid', message: 'Invalid telecom plans payload received.' });
      } else {
        setDataPlans(resAny.plans);
        setCategoriesByNetwork(resAny.categories_by_network || {});
        if (typeof resAny.airtime_discount_percent === 'number') {
          setAirtimeDiscountPercent(resAny.airtime_discount_percent);
        }
        if (Array.isArray(resAny.available_categories)) {
          setAvailableCategories(
            new Set<string>(resAny.available_categories.map((c: string) => String(c).toLowerCase()))
          );
        }
        if (Array.isArray(resAny.available_airtime_networks)) {
          const filtered = resAny.available_airtime_networks
            .map((n: string) => String(n).toUpperCase())
            .filter((n: string): n is CarrierCode => validNets.includes(n as CarrierCode));
          if (filtered.length > 0) setAvailableAirtimeNetworks(filtered);
        }
        if (Array.isArray(resAny.available_data_networks)) {
          const filteredData = resAny.available_data_networks
            .map((n: string) => String(n).toUpperCase())
            .filter((n: string): n is CarrierCode => validNets.includes(n as CarrierCode));
          if (filteredData.length > 0) setAvailableDataNetworks(filteredData);
        }
        setPlansStatus({ status: resAny.plans.length > 0 ? 'ready' : 'empty' });
      }
    } else {
      setPlansStatus(classifyApiError(plansOut.reason, 'Unable to load live telecom plans.'));
    }

    // 2. Telecom Config (Bulk SMS, Airtime discount, Swap flag)
    if (cfgOut.status === 'fulfilled') {
      const cfg = cfgOut.value;
      if (!cfg || typeof cfg !== 'object') {
        setConfigStatus({ status: 'invalid', message: 'Invalid telecom configuration received.' });
      } else {
        if (typeof cfg.airtime_discount_percent === 'number') {
          setAirtimeDiscountPercent(cfg.airtime_discount_percent);
        }
        if (typeof (cfg as any).airtime_swap_enabled === 'boolean') {
          setConfigSwapEnabled((cfg as any).airtime_swap_enabled);
        }
        if (cfg.bulksms && typeof cfg.bulksms === 'object') {
          setBulkSmsConfig({
            loaded: true,
            enabled: Boolean(cfg.bulksms.enabled),
            unit_price: Number(cfg.bulksms.unit_price ?? 3.5),
            max_recipients: Number(cfg.bulksms.max_recipients ?? 500),
            default_sender: String(cfg.bulksms.default_sender || 'HAMBAK'),
          });
        } else {
          setBulkSmsConfig((prev) => ({ ...prev, loaded: true, enabled: false }));
        }
        setConfigStatus({ status: 'ready' });
      }
    } else {
      setBulkSmsConfig((prev) => ({ ...prev, loaded: false, enabled: false }));
      setConfigStatus(classifyApiError(cfgOut.reason, 'Unable to load telecom service configuration.'));
    }

    // 3. Airtime PIN denominations
    if (airtimePinOut.status === 'fulfilled') {
      const res = airtimePinOut.value;
      if (!res || !Array.isArray(res.denominations)) {
        setAirtimePinDenoms([]);
        setAirtimePinStatus({ status: 'invalid', message: 'Invalid Airtime PIN response.' });
      } else {
        setAirtimePinDenoms(res.denominations);
        setAirtimePinCatalogueStatus(res.catalogue_status || '');
        const hasStock = res.denominations.some((d) => d.in_stock && d.available_stock > 0);
        setAirtimePinStatus({
          status: hasStock ? 'ready' : 'empty',
          message: hasStock
            ? undefined
            : res.catalogue_status || 'No Airtime PIN stock is currently available.',
        });
      }
    } else {
      setAirtimePinStatus(classifyApiError(airtimePinOut.reason, 'Unable to load Airtime PIN inventory.'));
    }

    // 4. Data PIN denominations
    if (dataPinOut.status === 'fulfilled') {
      const res = dataPinOut.value;
      if (!res || !Array.isArray(res.denominations)) {
        setDataPinDenoms([]);
        setDataPinAvailable(false);
        setDataPinStatus({ status: 'invalid', message: 'Invalid Data PIN response.' });
      } else {
        const isAvailable = Boolean(res.available_for_purchase);
        const hasStock = res.denominations.some((d) => d.in_stock && d.available_stock > 0);
        setDataPinDenoms(res.denominations);
        setDataPinAvailable(isAvailable);
        setDataPinCatalogueStatus(res.catalogue_status || '');
        setDataPinStatus({
          status: isAvailable && hasStock ? 'ready' : 'empty',
          message:
            isAvailable && hasStock
              ? undefined
              : res.catalogue_status || 'No Data PIN stock is currently available.',
        });
      }
    } else {
      setDataPinAvailable(false);
      setDataPinStatus(classifyApiError(dataPinOut.reason, 'Unable to load Data PIN inventory.'));
    }

    // 5. Airtime Swap config
    if (swapOut.status === 'fulfilled') {
      const res = swapOut.value;
      if (!res || !Array.isArray(res.configs)) {
        setSwapConfigs([]);
        setSwapEndpointEnabled(false);
        setSwapStatus({ status: 'invalid', message: 'Invalid Airtime-to-Cash configuration.' });
      } else {
        const enabledFlag = Boolean((res as any).enabled ?? true);
        const activeConfigs = res.configs.filter((c) => c.enabled !== false);
        setSwapConfigs(res.configs);
        setSwapEndpointEnabled(enabledFlag);
        setSwapStatus({
          status: !enabledFlag ? 'unavailable' : activeConfigs.length > 0 ? 'ready' : 'empty',
          message: !enabledFlag
            ? 'Airtime-to-Cash is currently disabled.'
            : activeConfigs.length === 0
            ? 'No active Airtime-to-Cash networks are currently configured.'
            : undefined,
        });
      }
    } else {
      setSwapEndpointEnabled(false);
      setSwapStatus(classifyApiError(swapOut.reason, 'Unable to load Airtime-to-Cash settings.'));
    }

    // 6. Cable TV packages
    if (cableOut.status === 'fulfilled') {
      const res = cableOut.value;
      if (!res || typeof res.packages !== 'object' || res.packages === null) {
        setCablePackages({});
        setCableStatus({ status: 'invalid', message: 'Invalid Cable TV bouquet response.' });
      } else {
        const normalized: Record<string, CablePackageItem[]> = {};
        let total = 0;
        Object.entries(res.packages).forEach(([k, list]) => {
          const arr = Array.isArray(list) ? list : [];
          normalized[k.toUpperCase()] = arr;
          total += arr.length;
        });
        setCablePackages(normalized);
        setCableStatus({
          status: total > 0 ? 'ready' : 'empty',
          message: total > 0 ? undefined : 'No Cable TV bouquets are currently available.',
        });
      }
    } else {
      setCableStatus(classifyApiError(cableOut.reason, 'Unable to load Cable TV packages.'));
    }

    // 7. Electricity discos
    if (discosOut.status === 'fulfilled') {
      const res = discosOut.value;
      if (!res || !Array.isArray(res.discos)) {
        setDiscos([]);
        setElectricityStatus({ status: 'invalid', message: 'Invalid Electricity providers response.' });
      } else {
        setDiscos(res.discos);
        setElectricityStatus({
          status: res.discos.length > 0 ? 'ready' : 'empty',
          message: res.discos.length > 0 ? undefined : 'No electricity Discos are currently configured.',
        });
      }
    } else {
      setElectricityStatus(classifyApiError(discosOut.reason, 'Unable to load electricity providers.'));
    }

    // 8. Exam packages
    if (examOut.status === 'fulfilled') {
      const res = examOut.value;
      if (!res || !Array.isArray(res.packages)) {
        setExamPackages([]);
        setExamStatus({ status: 'invalid', message: 'Invalid Exam packages response.' });
      } else {
        setExamPackages(res.packages);
        setExamStatus({
          status: res.packages.length > 0 ? 'ready' : 'empty',
          message: res.packages.length > 0 ? undefined : 'No Exam Card packages are currently available.',
        });
      }
    } else {
      setExamStatus(classifyApiError(examOut.reason, 'Unable to load Exam Card packages.'));
    }
  }, []);

  useEffect(() => {
    void loadAllCatalogs();
    void loadOrders();
    void loadHubExtras();
  }, [loadAllCatalogs, loadOrders, loadHubExtras]);

  // Authoritative per-service availability (reconciles plans, config, and endpoint responses honestly)
  const serviceAvailability = useMemo<Record<PurchaseServiceKey, ServiceAvailabilityInfo>>(() => {
    const catLoaded = availableCategories !== null;
    const catHas = (key: string) => !catLoaded || availableCategories.has(key);

    const airtimeAvail =
      plansStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : plansStatus.status === 'error' || plansStatus.status === 'auth_expired' || plansStatus.status === 'invalid'
        ? { available: false, status: plansStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: plansStatus.message }
        : !catHas('airtime')
        ? { available: false, status: 'unavailable' as const, label: 'Unavailable', reason: 'Airtime recharge is not currently enabled.' }
        : { available: true, status: 'available' as const, label: 'Active' };

    const dataAvail =
      plansStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : plansStatus.status === 'error' || plansStatus.status === 'auth_expired' || plansStatus.status === 'invalid'
        ? { available: false, status: plansStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: plansStatus.message }
        : !catHas('data')
        ? { available: false, status: 'unavailable' as const, label: 'Unavailable', reason: 'Data bundles are not currently enabled.' }
        : dataPlans.length === 0
        ? { available: false, status: 'empty' as const, label: 'No plans', reason: 'No active data plans are currently loaded.' }
        : { available: true, status: 'available' as const, label: 'Active' };

    const airtimePinHasStock = airtimePinDenoms.some((d) => d.in_stock && d.available_stock > 0);
    const airtimePinAvail =
      airtimePinStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : airtimePinStatus.status === 'error' || airtimePinStatus.status === 'auth_expired' || airtimePinStatus.status === 'invalid'
        ? { available: false, status: airtimePinStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: airtimePinStatus.message }
        : !airtimePinHasStock
        ? { available: false, status: 'out_of_stock' as const, label: 'Out of stock', reason: airtimePinCatalogueStatus || 'No Airtime PIN stock available.' }
        : { available: true, status: 'available' as const, label: 'In stock' };

    const dataPinHasStock = dataPinDenoms.some((d) => d.in_stock && d.available_stock > 0);
    const dataPinAvail =
      dataPinStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : dataPinStatus.status === 'error' || dataPinStatus.status === 'auth_expired' || dataPinStatus.status === 'invalid'
        ? { available: false, status: dataPinStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: dataPinStatus.message }
        : !dataPinAvailable || !dataPinHasStock
        ? { available: false, status: 'out_of_stock' as const, label: 'Out of stock', reason: dataPinCatalogueStatus || 'No Data PIN stock available.' }
        : { available: true, status: 'available' as const, label: 'In stock' };

    const activeSwapConfigs = swapConfigs.filter((c) => c.enabled !== false);
    const swapFlagEnabled = (configSwapEnabled ?? true) && swapEndpointEnabled;
    const swapOmittedFromPlans = catLoaded && !availableCategories.has('airtime_swap');
    const swapAvail =
      swapStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : swapStatus.status === 'error' || swapStatus.status === 'auth_expired' || swapStatus.status === 'invalid'
        ? { available: false, status: swapStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: swapStatus.message }
        : !swapFlagEnabled
        ? { available: false, status: 'unavailable' as const, label: 'Disabled', reason: 'Airtime-to-Cash is currently disabled.' }
        : activeSwapConfigs.length === 0
        ? { available: false, status: 'empty' as const, label: 'Unavailable', reason: 'No active Airtime-to-Cash networks configured.' }
        : {
            available: true,
            status: 'info' as const,
            label: 'Manual transfer',
            reason: swapOmittedFromPlans
              ? 'Manual transfer workflow is active per live Airtime-to-Cash config. Settlement happens after transfer confirmation.'
              : undefined,
          };

    const totalCablePkgs = Object.values(cablePackages).reduce((sum, list) => sum + list.length, 0);
    const cableAvail =
      cableStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : cableStatus.status === 'error' || cableStatus.status === 'auth_expired' || cableStatus.status === 'invalid'
        ? { available: false, status: cableStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: cableStatus.message }
        : !catHas('cable') || totalCablePkgs === 0
        ? { available: false, status: 'unavailable' as const, label: 'Unavailable', reason: 'Cable TV bouquets are currently unavailable.' }
        : { available: true, status: 'available' as const, label: 'Active' };

    const eleAvail =
      electricityStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : electricityStatus.status === 'error' || electricityStatus.status === 'auth_expired' || electricityStatus.status === 'invalid'
        ? { available: false, status: electricityStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: electricityStatus.message }
        : !catHas('electricity') || discos.length === 0
        ? { available: false, status: 'unavailable' as const, label: 'Unavailable', reason: 'Electricity providers are currently unavailable.' }
        : { available: true, status: 'available' as const, label: 'Active' };

    const examAvail =
      examStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : examStatus.status === 'error' || examStatus.status === 'auth_expired' || examStatus.status === 'invalid'
        ? { available: false, status: examStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: examStatus.message }
        : !catHas('exam') || examPackages.length === 0
        ? { available: false, status: 'unavailable' as const, label: 'Unavailable', reason: 'Exam packages are currently unavailable.' }
        : { available: true, status: 'available' as const, label: 'Active' };

    const smsAvail =
      configStatus.status === 'loading'
        ? { available: false, status: 'loading' as const, label: 'Loading' }
        : configStatus.status === 'error' || configStatus.status === 'auth_expired' || configStatus.status === 'invalid'
        ? { available: false, status: configStatus.status === 'auth_expired' ? ('auth_expired' as const) : ('error' as const), label: 'Error', reason: configStatus.message }
        : !bulkSmsConfig.loaded || !bulkSmsConfig.enabled || !catHas('bulksms')
        ? { available: false, status: 'unavailable' as const, label: 'Unavailable', reason: 'Bulk SMS is currently disabled or unavailable.' }
        : { available: true, status: 'available' as const, label: 'Active' };

    return {
      airtime: airtimeAvail,
      data: dataAvail,
      airtime_pin: airtimePinAvail,
      data_pin: dataPinAvail,
      airtime_swap: swapAvail,
      cable: cableAvail,
      electricity: eleAvail,
      exam: examAvail,
      bulksms: smsAvail,
    };
  }, [
    availableCategories,
    plansStatus,
    dataPlans.length,
    airtimePinStatus,
    airtimePinDenoms,
    airtimePinCatalogueStatus,
    dataPinStatus,
    dataPinDenoms,
    dataPinAvailable,
    dataPinCatalogueStatus,
    swapStatus,
    swapConfigs,
    swapEndpointEnabled,
    configSwapEnabled,
    cableStatus,
    cablePackages,
    electricityStatus,
    discos.length,
    examStatus,
    examPackages.length,
    configStatus,
    bulkSmsConfig.loaded,
    bulkSmsConfig.enabled,
  ]);

  const handleRefreshAll = async () => {
    setRefreshingHub(true);
    setHubNotice(null);
    try {
      await Promise.all([
        refreshUser().catch(() => {}),
        loadOrders(),
        loadHubExtras(),
        loadAllCatalogs(),
      ]);
      setHubNotice('Wallet balance and telecom services refreshed.');
      window.setTimeout(() => setHubNotice(null), 2500);
    } finally {
      setRefreshingHub(false);
    }
  };

  const handleTransactionComplete = async () => {
    await Promise.all([
      refreshUser().catch(() => {}),
      loadOrders(),
      loadHubExtras().catch(() => {}),
    ]);
  };

  const launchWithPin = (
    title: string,
    description: string,
    amount: number,
    action: (verifiedPin?: string) => Promise<void>
  ) => {
    if (!user?.has_transaction_pin || user?.requires_pin_setup) {
      setHubNotice('Activate your Transaction PIN first to authorize telecom purchases.');
      openPinSetupModal();
      return;
    }
    setPinModalTitle(title);
    setPinModalDesc(description);
    setPinModalAmount(amount);
    setPendingPinAction(() => action);
    setIsPinModalOpen(true);
  };

  const handleOpenFund = () => {
    if (onOpenFundModal) {
      onOpenFundModal();
      return;
    }
    if (onNavigateToPage) {
      onNavigateToPage('wallet');
      return;
    }
    setHubNotice('Open My Wallet from the sidebar to fund your HAMBAKTECH balance.');
  };

  const handleOpenReferrals = () => {
    if (onNavigateToPage) {
      onNavigateToPage('referrals');
      return;
    }
    setHubNotice('Open Referrals & Rewards from the sidebar to convert or withdraw bonus rewards.');
  };

  const handleOpenProfile = () => {
    if (onNavigateToPage) {
      onNavigateToPage('profile');
      return;
    }
    setHubNotice('Profile settings are available from the dashboard sidebar.');
  };

  const handleCopyVirtualAccount = async (accNum: string) => {
    try {
      await navigator.clipboard.writeText(accNum);
      setCopiedAccount(true);
      window.setTimeout(() => setCopiedAccount(false), 2200);
    } catch {
      setHubNotice('Could not copy automatically. Please copy the account number manually.');
    }
  };

  const hasGlobalCatalogError =
    plansStatus.status === 'error' ||
    plansStatus.status === 'auth_expired' ||
    configStatus.status === 'error' ||
    configStatus.status === 'auth_expired';

  const companyShort = branding?.short_brand_name || 'HAMBAKTECH';
  const supportWhatsapp = branding?.whatsapp_number || '09155104724';
  const supportEmail = branding?.support_email || 'support@hambaktech.com.ng';
  const customerName = user?.full_name || 'Valued Customer';
  const customerEmail = user?.email || '';
  const walletBalance = Number(user?.wallet_balance ?? 0);
  const formattedBalance = walletBalance.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const activeVa = virtualAccount?.has_virtual_account
    ? virtualAccount.virtual_account ||
      (virtualAccount.account_number
        ? {
            bank_name: virtualAccount.bank_name || 'Automated Funding Account',
            account_number: virtualAccount.account_number,
            account_name: virtualAccount.account_name || customerName,
          }
        : null)
    : null;

  const openOrderFromActivity = (order: TelecomOrder) => {
    setInspectOrder(order);
    navigateToView('history');
  };

  const statusIcon = (info: ServiceAvailabilityInfo) => {
    if (info.status === 'available') return <CheckCircle2 className="w-3 h-3 shrink-0" />;
    if (info.status === 'info') return <Clock className="w-3 h-3 shrink-0" />;
    if (info.status === 'loading') return null;
    return <AlertCircle className="w-3 h-3 shrink-0" />;
  };

  return (
    <div className="space-y-6 pb-20 md:pb-4">
      {hubNotice && (
        <div
          role="status"
          className="no-print p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3"
        >
          <span>{hubNotice}</span>
          <button
            type="button"
            onClick={() => setHubNotice(null)}
            className="p-1 rounded-lg hover:bg-emerald-500/15"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {hasGlobalCatalogError && activeView === 'hub' && (
        <div className="no-print">
          <TelecomCatalogNotice
            status={
              plansStatus.status === 'auth_expired' || configStatus.status === 'auth_expired'
                ? {
                    status: 'auth_expired',
                    message:
                      plansStatus.status === 'auth_expired'
                        ? plansStatus.message
                        : configStatus.message,
                  }
                : {
                    status: 'error',
                    message:
                      plansStatus.status === 'error'
                        ? plansStatus.message
                        : configStatus.message ||
                          'Some telecom services could not be refreshed. Please retry.',
                  }
            }
            serviceLabel="Telecom Catalogue"
            onRetry={() => void loadAllCatalogs()}
          />
        </div>
      )}

      {/* =================================================================== */}
      {/* HOME HUB VIEW (Fintech Hero + Action Sheet + 3x3 Tiles + Activity) */}
      {/* =================================================================== */}
      {activeView === 'hub' && (
        <div className="space-y-0">
          {/* Deep Navy Fintech Wallet Hero */}
          <section className="rounded-t-3xl rounded-b-xl sm:rounded-3xl bg-gradient-to-br from-[#061244] via-[#0a1c66] to-[#040c30] text-white p-5 sm:p-7 pb-9 sm:pb-10 shadow-lg">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              {/* Left Block: Welcome, Balance, Bonus */}
              <div className="space-y-4 flex-1 min-w-0">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm text-blue-200/90 font-medium">Welcome back</p>
                    <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white truncate">
                      {customerName}
                    </h2>
                  </div>

                  {/* Mobile / Tablet Profile & Refresh Controls */}
                  <div className="flex items-center gap-2 lg:hidden">
                    <button
                      type="button"
                      onClick={() => void handleRefreshAll()}
                      disabled={refreshingHub}
                      className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition"
                      aria-label="Refresh wallet and telecom catalog"
                      title="Refresh wallet"
                    >
                      <RefreshCw
                        className={`w-4 h-4 text-white ${refreshingHub ? 'animate-spin' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenProfile}
                      className="min-h-[44px] min-w-[44px] rounded-full bg-white text-[#061244] overflow-hidden border-2 border-white/80 flex items-center justify-center shadow-xs"
                      aria-label="Open profile"
                      title="My Profile"
                    >
                      <img
                        src={
                          user?.avatar_url && !avatarFailed
                            ? user.avatar_url
                            : getInitialsAvatar(customerName)
                        }
                        alt={customerName}
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarFailed(true)}
                        className="w-10 h-10 object-cover"
                      />
                    </button>
                  </div>
                </div>

                {/* Wallet Balance Display */}
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-blue-200/90 font-medium">Wallet Balance</p>
                    <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-white mt-0.5 tabular-nums">
                      {hideBalance ? '₦••••••••' : `₦${formattedBalance}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={toggleHideBalance}
                    className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition shrink-0"
                    aria-label={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
                    title={hideBalance ? 'Show balance' : 'Hide balance'}
                  >
                    {hideBalance ? (
                      <EyeOff className="w-5 h-5 text-white" />
                    ) : (
                      <Eye className="w-5 h-5 text-white" />
                    )}
                  </button>
                </div>

                {/* Bonus & Withdraw Control */}
                <div className="inline-flex items-center gap-3 px-3.5 py-2 rounded-full bg-white/10 border border-white/15 text-xs">
                  <span className="text-blue-100 font-medium tabular-nums">
                    Bonus:{' '}
                    <strong className="font-mono text-white">
                      {hideBalance
                        ? '₦•••'
                        : referralBonus !== null
                        ? formatNaira(referralBonus)
                        : '₦0'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenReferrals}
                    className="min-h-[30px] px-3 py-1 rounded-full border border-white/60 hover:bg-white hover:text-[#061244] text-white font-bold text-xs transition whitespace-nowrap"
                  >
                    Withdraw
                  </button>
                </div>
              </div>

              {/* Right Block: Dedicated Virtual Account + Profile Action (Desktop) */}
              <div className="lg:w-96 shrink-0 space-y-3">
                <div className="hidden lg:flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRefreshAll()}
                    disabled={refreshingHub}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshingHub ? 'animate-spin' : ''}`} />
                    <span>Sync Balance</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenProfile}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-2 transition"
                  >
                    <UserIcon className="w-3.5 h-3.5" />
                    <span>Profile</span>
                  </button>
                </div>

                {activeVa ? (
                  <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-blue-200/90 font-medium">
                        Automated Funding Account
                      </div>
                      <div className="text-sm font-bold text-white truncate mt-0.5">
                        {activeVa.bank_name}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-base sm:text-lg font-extrabold font-mono text-white tracking-wide tabular-nums">
                        {activeVa.account_number}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyVirtualAccount(activeVa.account_number)}
                        className="min-h-[40px] min-w-[40px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition"
                        aria-label="Copy virtual account number"
                        title="Copy account number"
                      >
                        {copiedAccount ? (
                          <Check className="w-4 h-4 text-emerald-300" />
                        ) : (
                          <Copy className="w-4 h-4 text-white" />
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-blue-200/90 font-medium">
                        Dedicated Bank Account
                      </div>
                      <div className="text-xs sm:text-sm font-semibold text-white mt-0.5">
                        {virtualAccount?.status === 'pending'
                          ? 'Paystack account provisioning in progress'
                          : 'Activate instant bank transfer account'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateToPage?.('wallet') ?? handleOpenFund()}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white text-[#061244] hover:bg-blue-50 text-xs font-extrabold whitespace-nowrap shrink-0 transition"
                    >
                      {virtualAccount?.status === 'pending' ? 'Check DVA' : 'Activate'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Overlapping Main Sheet */}
          <section className="-mt-5 sm:-mt-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xs space-y-6">
            {/* Primary Action Buttons */}
            <div className="grid grid-cols-2 gap-3 max-w-2xl mx-auto lg:max-w-none lg:grid-cols-4 lg:items-center">
              <button
                type="button"
                onClick={handleOpenFund}
                className="min-h-[48px] px-4 py-3 rounded-full bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition active:scale-[0.99] whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Money</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  navigateToView('history');
                  void loadOrders();
                }}
                className="min-h-[48px] px-4 py-3 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition active:scale-[0.99] whitespace-nowrap"
              >
                <History className="w-4 h-4" />
                <span>History</span>
              </button>

              <div className="col-span-2 text-center lg:text-right px-2 py-1">
                <p className="text-xs font-bold tracking-wide text-slate-700 dark:text-slate-200">
                  WHATSAPP SUPPORT {supportWhatsapp}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {companyShort} Telecom &bull; Helpdesk: {supportEmail}
                </p>
              </div>
            </div>

            {/* Responsive Two-Column Desktop Split */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 7 Columns: All 9 Services 3x3 Grid + Referral Promo Banner */}
              <div className="lg:col-span-7 space-y-6">
                <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
                  {SERVICE_TILES.map((tile) => {
                    const Icon = tile.icon;
                    const avail = serviceAvailability[tile.id];
                    const dimmed =
                      !avail.available &&
                      avail.status !== 'loading';
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        onClick={() => navigateToView(tile.id)}
                        className={`min-h-[108px] sm:min-h-[120px] p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center justify-center gap-1.5 sm:gap-2 transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                          tile.tileBg
                        } ${dimmed ? 'opacity-80' : ''}`}
                      >
                        <div
                          className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center shadow-xs ${tile.circleBg}`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                          {tile.label}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold leading-none ${renderStatusTone(avail)}`}
                        >
                          {statusIcon(avail)}
                          <span>{avail.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* HAMBAKTECH Branded Referral Promo Card (inline graphic, zero external asset dependency) */}
                <button
                  type="button"
                  onClick={handleOpenReferrals}
                  className="w-full text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-gradient-to-r from-slate-50 via-white to-blue-50/70 dark:from-slate-950 dark:via-slate-900 dark:to-slate-800/80 overflow-hidden shadow-xs hover:border-blue-400 dark:hover:border-emerald-500 transition group"
                >
                  <div className="grid grid-cols-12 items-stretch min-h-[126px]">
                    <div className="col-span-7 sm:col-span-8 p-4 sm:p-5 flex flex-col justify-center space-y-1.5">
                      <div className="flex items-center gap-2">
                        <BrandLogo
                          src={branding?.logo_url}
                          alt={companyShort}
                          variant="custom"
                          plateMode="always"
                          className="rounded-md px-1.5 py-0.5"
                          imgClassName="h-5 w-auto max-w-[84px] object-contain"
                        />
                        <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800 dark:text-emerald-400">
                          {companyShort} Rewards
                        </span>
                      </div>
                      <h3 className="text-base sm:text-xl font-extrabold text-[#0b2a7a] dark:text-white leading-tight text-balance">
                        Invite Friends,{' '}
                        <span className="text-slate-900 dark:text-emerald-400">
                          Get Bonuses!
                        </span>
                      </h3>
                      <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 leading-snug">
                        Share your referral link and earn rewards when friends complete eligible transactions on{' '}
                        <strong className="text-slate-900 dark:text-white">{companyShort}</strong>.
                      </p>
                    </div>

                    <div className="col-span-5 sm:col-span-4 relative overflow-hidden bg-gradient-to-br from-[#061244] via-[#0b2a7a] to-emerald-700 text-white p-4 flex flex-col items-center justify-center text-center">
                      <div
                        aria-hidden="true"
                        className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-emerald-400/20"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute -left-5 -bottom-5 w-20 h-20 rounded-full bg-white/10"
                      />
                      <div className="relative z-10 w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center mb-2 group-hover:scale-105 transition-transform">
                        <Gift className="w-6 h-6 text-emerald-200" />
                      </div>
                      <span className="relative z-10 text-xs font-extrabold tracking-tight">
                        Refer &amp; Earn
                      </span>
                      <span className="relative z-10 text-[10px] text-blue-100/90 mt-0.5">
                        Open Rewards
                      </span>
                    </div>
                  </div>
                </button>
              </div>

              {/* Right 5 Columns: Recent Activity List */}
              <div className="lg:col-span-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                    Recent Activity
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      navigateToView('history');
                      void loadOrders();
                    }}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold text-[#0b2a7a] dark:text-emerald-400 hover:bg-blue-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 transition whitespace-nowrap"
                  >
                    <span>View All</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {ordersStatus.status === 'loading' && orders.length === 0 ? (
                  <div className="space-y-2.5">
                    {[1, 2, 3, 4].map((idx) => (
                      <div
                        key={idx}
                        className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
                      />
                    ))}
                  </div>
                ) : (ordersStatus.status === 'error' ||
                    ordersStatus.status === 'auth_expired' ||
                    ordersStatus.status === 'invalid') &&
                  orders.length === 0 ? (
                  <TelecomCatalogNotice
                    status={ordersStatus}
                    serviceLabel="Recent Activity"
                    onRetry={() => void loadOrders()}
                  />
                ) : orders.length === 0 ? (
                  <div className="p-6 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center space-y-3">
                    <Receipt className="w-8 h-8 text-slate-400 mx-auto" />
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        No telecom transactions yet
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Your airtime top-ups, data bundles, utility tokens, and receipts will appear here.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigateToView('data')}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold"
                      >
                        Buy Data
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateToView('airtime')}
                        className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-bold"
                      >
                        Buy Airtime
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {orders.slice(0, 6).map((order) => {
                      const srv = order.service_type || order.service;
                      const meta = getActivityMeta(srv);
                      const Icon = meta.icon;
                      const outcome = normalizeOrderOutcome(
                        order.status,
                        (order as any)?.normalized_status
                      );
                      const isSuccess = outcome === 'successful';
                      const isPending = outcome === 'pending';
                      const isRefunded = outcome === 'refunded';
                      const targetDesc = order.plan || order.network || 'Transaction';
                      const recipientText = order.phone || order.recipient || '';
                      const descLine = recipientText
                        ? `${order.network ? `${order.network} ` : ''}${targetDesc} · ${recipientText}`
                        : `${order.network ? `${order.network} ` : ''}${targetDesc}`;

                      return (
                        <button
                          key={order.id}
                          type="button"
                          onClick={() => openOrderFromActivity(order)}
                          className="w-full text-left p-3.5 rounded-2xl bg-slate-50/70 hover:bg-slate-100/90 dark:bg-slate-950/70 dark:hover:bg-slate-800/80 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 transition"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${meta.iconBoxClass}`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                <span>{meta.title}</span>
                                <CarrierLogo carrier={order.network} size="xs" />
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {descLine}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0 space-y-0.5">
                            <div className="text-sm font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                              {isRefunded ? '+' : '-'}{formatNaira(order.amount)}
                            </div>
                            <div
                              className={`inline-flex items-center justify-end gap-1 text-[11px] font-semibold ${
                                isSuccess
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : isPending
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : isRefunded
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {isSuccess ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : isPending ? (
                                <Clock className="w-3 h-3" />
                              ) : isRefunded ? (
                                <RotateCcw className="w-3 h-3" />
                              ) : (
                                <AlertCircle className="w-3 h-3" />
                              )}
                              <span>
                                {isSuccess
                                  ? 'Successful'
                                  : isPending
                                  ? 'Pending'
                                  : isRefunded
                                  ? 'Refunded'
                                  : 'Failed'}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* =================================================================== */}
      {/* DEDICATED SERVICE SUB-VIEWS (Modular 4-Step Transaction Workflows)  */}
      {/* =================================================================== */}
      {activeView !== 'hub' && (
        <div className="space-y-5">
          {/* Sub-view Top Navigation Bar */}
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigateToView('hub')}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 transition whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Telecom Hub</span>
              </button>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                    Wallet Balance
                  </div>
                  <div className="text-sm font-extrabold font-mono text-blue-800 dark:text-emerald-400 tabular-nums">
                    {hideBalance ? '₦••••••' : `₦${formattedBalance}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOpenFund}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Money</span>
                </button>
              </div>
            </div>

            {/* Quick Service Switcher (all services visible with status dot/state) */}
            <nav aria-label="Telecom services" className="overflow-x-auto pb-1 scrollbar-none">
              <div className="flex items-center gap-1.5 w-max">
                {QUICK_SWITCH_TABS.map((tab) => {
                  const isActive = activeView === tab.id;
                  const avail =
                    tab.id !== 'history' ? serviceAvailability[tab.id] : null;
                  const showAlert =
                    avail &&
                    !avail.available &&
                    avail.status !== 'loading';
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        navigateToView(tab.id);
                        if (tab.id === 'history') void loadOrders();
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap inline-flex items-center gap-1.5 ${
                        isActive
                          ? 'bg-[#061244] dark:bg-emerald-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {showAlert && (
                        <AlertCircle
                          className={`w-3 h-3 shrink-0 ${
                            isActive ? 'text-amber-200' : 'text-amber-600 dark:text-amber-400'
                          }`}
                          aria-label={avail.label}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          {activeView === 'airtime' && (
            <AirtimeServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              discountPercent={airtimeDiscountPercent}
              allowedNetworks={availableAirtimeNetworks}
              draft={drafts.airtime}
              onDraftChange={(patch) => updateDraft('airtime', patch)}
              onClearDraft={() => clearDraft('airtime')}
              catalogStatus={plansStatus}
              serviceAvailable={serviceAvailability.airtime.available}
              unavailableReason={serviceAvailability.airtime.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'data' && (
            <DataServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              plans={dataPlans}
              categoriesByNetwork={categoriesByNetwork}
              allowedNetworks={availableDataNetworks}
              draft={drafts.data}
              onDraftChange={(patch) => updateDraft('data', patch)}
              onClearDraft={() => clearDraft('data')}
              catalogStatus={plansStatus}
              serviceAvailable={serviceAvailability.data.available}
              unavailableReason={serviceAvailability.data.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'airtime_pin' && (
            <AirtimePinServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              denominations={airtimePinDenoms}
              catalogueStatus={airtimePinCatalogueStatus}
              draft={drafts.airtime_pin}
              onDraftChange={(patch) => updateDraft('airtime_pin', patch)}
              onClearDraft={() => clearDraft('airtime_pin')}
              catalogStatus={airtimePinStatus}
              serviceAvailable={serviceAvailability.airtime_pin.available}
              unavailableReason={serviceAvailability.airtime_pin.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'data_pin' && (
            <DataPinServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              denominations={dataPinDenoms}
              available={dataPinAvailable}
              catalogueStatus={dataPinCatalogueStatus}
              draft={drafts.data_pin}
              onDraftChange={(patch) => updateDraft('data_pin', patch)}
              onClearDraft={() => clearDraft('data_pin')}
              catalogStatus={dataPinStatus}
              unavailableReason={serviceAvailability.data_pin.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'airtime_swap' && (
            <AirtimeSwapView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              configs={swapConfigs}
              serviceEnabled={serviceAvailability.airtime_swap.available}
              catalogStatus={swapStatus}
              unavailableReason={serviceAvailability.airtime_swap.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              draft={drafts.airtime_swap}
              onDraftChange={(patch) => updateDraft('airtime_swap', patch)}
              onClearDraft={() => clearDraft('airtime_swap')}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'cable' && (
            <CableTvServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              packagesByProvider={cablePackages}
              draft={drafts.cable}
              onDraftChange={(patch) => updateDraft('cable', patch)}
              onClearDraft={() => clearDraft('cable')}
              catalogStatus={cableStatus}
              serviceAvailable={serviceAvailability.cable.available}
              unavailableReason={serviceAvailability.cable.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'electricity' && (
            <ElectricityServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              discos={discos}
              draft={drafts.electricity}
              onDraftChange={(patch) => updateDraft('electricity', patch)}
              onClearDraft={() => clearDraft('electricity')}
              catalogStatus={electricityStatus}
              serviceAvailable={serviceAvailability.electricity.available}
              unavailableReason={serviceAvailability.electricity.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'exam' && (
            <ExamCardsServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              packages={examPackages}
              draft={drafts.exam}
              onDraftChange={(patch) => updateDraft('exam', patch)}
              onClearDraft={() => clearDraft('exam')}
              catalogStatus={examStatus}
              serviceAvailable={serviceAvailability.exam.available}
              unavailableReason={serviceAvailability.exam.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'bulksms' && (
            <BulkSmsServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              enabled={bulkSmsConfig.loaded && bulkSmsConfig.enabled}
              unitPrice={bulkSmsConfig.unit_price}
              maxRecipients={bulkSmsConfig.max_recipients}
              defaultSenderId={bulkSmsConfig.default_sender}
              draft={drafts.bulksms}
              onDraftChange={(patch) => updateDraft('bulksms', patch)}
              onClearDraft={() => clearDraft('bulksms')}
              catalogStatus={configStatus}
              unavailableReason={serviceAvailability.bulksms.reason}
              onRetryCatalog={() => void loadAllCatalogs()}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                navigateToView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'history' && (
            <OrdersReceiptsView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              orders={orders}
              ordersStatus={ordersStatus}
              onRefreshOrders={loadOrders}
              initialOrderToInspect={inspectOrder}
              onConsumeInitialOrder={() => setInspectOrder(null)}
            />
          )}
        </div>
      )}

      {/* Services Sheet / Modal (all 9 telecom services + portal links) */}
      {showMoreSheet && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowMoreSheet(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto sm:hidden" />
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  All {companyShort} Telecom &amp; Portal Services
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Launch any telecom service or portal module
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreSheet(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="Close services drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {SERVICE_TILES.map((tile) => {
                const Icon = tile.icon;
                const avail = serviceAvailability[tile.id];
                return (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => {
                      setShowMoreSheet(false);
                      navigateToView(tile.id);
                    }}
                    className="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 transition text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${tile.circleBg}`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {tile.label}
                        </div>
                        <div
                          className={`text-xs inline-flex items-center gap-1 ${renderStatusTone(avail)}`}
                        >
                          {statusIcon(avail)}
                          <span>{avail.label}</span>
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setShowMoreSheet(false);
                  navigateToView('history');
                  void loadOrders();
                }}
                className="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 transition text-left"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-blue-700 text-white flex items-center justify-center shrink-0">
                    <Receipt className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      Orders &amp; Official Receipts
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Verify references and print receipts
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </button>

              {onNavigateToPage && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreSheet(false);
                      onNavigateToPage('wallet');
                    }}
                    className="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 transition text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        <Wallet className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          My Wallet &amp; Bank DVA
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Manage dedicated bank account &amp; ledger
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreSheet(false);
                      onNavigateToPage('nin');
                    }}
                    className="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 transition text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-[#061244] text-white flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          NIN &amp; Identity Services
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Verification, BVN, modification &amp; slips
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Thumb Navigation Bar (Compact 56px) */}
      <nav
        aria-label="Telecom quick navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
      >
        <button
          type="button"
          onClick={() => navigateToView('hub')}
          aria-current={activeView === 'hub' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeView === 'hub'
              ? 'text-[#0b2a7a] dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Home className="w-4 h-4" />
          <span className="mt-0.5">Home</span>
        </button>

        <button
          type="button"
          onClick={() => setShowMoreSheet(true)}
          className="flex flex-col items-center justify-center h-full text-[10px] font-semibold text-slate-500 dark:text-slate-400"
        >
          <LayoutGrid className="w-4 h-4" />
          <span className="mt-0.5">Services</span>
        </button>

        <button
          type="button"
          onClick={() => {
            navigateToView('history');
            void loadOrders();
          }}
          aria-current={activeView === 'history' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center h-full text-[10px] font-semibold ${
            activeView === 'history'
              ? 'text-[#0b2a7a] dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span className="mt-0.5">History</span>
        </button>

        <button
          type="button"
          onClick={handleOpenReferrals}
          className="flex flex-col items-center justify-center h-full text-[10px] font-semibold text-slate-500 dark:text-slate-400"
        >
          <Gift className="w-4 h-4" />
          <span className="mt-0.5">Earn</span>
        </button>

        <button
          type="button"
          onClick={handleOpenProfile}
          className="flex flex-col items-center justify-center h-full text-[10px] font-semibold text-slate-500 dark:text-slate-400"
        >
          <UserIcon className="w-4 h-4" />
          <span className="mt-0.5">Profile</span>
        </button>
      </nav>

      {/* Customer Brand Footer */}
      <CustomerPortalFooter />

      {/* Transaction PIN Modal */}
      <TransactionPinModal
        isOpen={isPinModalOpen}
        onClose={() => {
          setIsPinModalOpen(false);
          setPendingPinAction(null);
        }}
        title={pinModalTitle}
        description={pinModalDesc}
        amount={pinModalAmount}
        onSuccess={async (verifiedPin?: string) => {
          setIsPinModalOpen(false);
          const fn = pendingPinAction;
          setPendingPinAction(null);
          if (fn) {
            await fn(verifiedPin);
          }
        }}
      />
    </div>
  );
};

export default TelecomPage;
