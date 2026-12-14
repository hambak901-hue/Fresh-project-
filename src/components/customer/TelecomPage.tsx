/**
 * @file TelecomPage.tsx
 * HAMBAKTECH Fintech Telecommunications Customer Hub.
 * Combines the fintech wallet + 3x3 pastel service hub + referral promo + recent activity feed
 * with the dedicated 4-step modular telecom workflows and official receipt generator.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { BrandLogo } from '../common/BrandLogo';
import { TransactionPinModal } from './TransactionPinModal';
import { getInitialsAvatar } from '../../lib/avatar';
import referralFriendsImg from '../../assets/images/referral_promo_friends_1797214713429.jpg';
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
  CustomerAccountSnapshot,
  formatNaira,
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
import { CustomerPortalFooter } from './telecom/TelecomShared';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Building2,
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
  MoreHorizontal,
  Phone,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Signal,
  Smartphone,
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

interface ServiceTileConfig {
  id: TelecomTab | 'more';
  categoryKey?: TelecomTab;
  label: string;
  tileBg: string;
  circleBg: string;
  icon: React.FC<{ className?: string }>;
}

const SERVICE_TILES: ServiceTileConfig[] = [
  {
    id: 'airtime',
    categoryKey: 'airtime',
    label: 'Airtime',
    tileBg: 'bg-rose-50/90 hover:bg-rose-100/80 dark:bg-rose-950/35 dark:hover:bg-rose-950/55 border-rose-200/70 dark:border-rose-900/50',
    circleBg: 'bg-rose-600 text-white',
    icon: Phone,
  },
  {
    id: 'data',
    categoryKey: 'data',
    label: 'Data',
    tileBg: 'bg-sky-50/90 hover:bg-sky-100/80 dark:bg-sky-950/35 dark:hover:bg-sky-950/55 border-sky-200/70 dark:border-sky-900/50',
    circleBg: 'bg-cyan-600 text-white',
    icon: Signal,
  },
  {
    id: 'electricity',
    categoryKey: 'electricity',
    label: 'Electricity',
    tileBg: 'bg-lime-50/90 hover:bg-lime-100/80 dark:bg-lime-950/35 dark:hover:bg-lime-950/55 border-lime-200/70 dark:border-lime-900/50',
    circleBg: 'bg-lime-600 text-white',
    icon: Zap,
  },
  {
    id: 'data_pin',
    categoryKey: 'data_pin',
    label: 'Data Pin',
    tileBg: 'bg-red-50/90 hover:bg-red-100/80 dark:bg-red-950/35 dark:hover:bg-red-950/55 border-red-200/70 dark:border-red-900/50',
    circleBg: 'bg-red-500 text-white',
    icon: Printer,
  },
  {
    id: 'exam',
    categoryKey: 'exam',
    label: 'Exam Pin',
    tileBg: 'bg-amber-50/90 hover:bg-amber-100/80 dark:bg-amber-950/35 dark:hover:bg-amber-950/55 border-amber-200/70 dark:border-amber-900/50',
    circleBg: 'bg-amber-500 text-white',
    icon: GraduationCap,
  },
  {
    id: 'cable',
    categoryKey: 'cable',
    label: 'Cable',
    tileBg: 'bg-blue-50/90 hover:bg-blue-100/80 dark:bg-blue-950/35 dark:hover:bg-blue-950/55 border-blue-200/70 dark:border-blue-900/50',
    circleBg: 'bg-sky-500 text-white',
    icon: Tv,
  },
  {
    id: 'airtime_pin',
    categoryKey: 'airtime_pin',
    label: 'Airtime Pin',
    tileBg: 'bg-teal-50/90 hover:bg-teal-100/80 dark:bg-teal-950/35 dark:hover:bg-teal-950/55 border-teal-200/70 dark:border-teal-900/50',
    circleBg: 'bg-teal-600 text-white',
    icon: CreditCard,
  },
  {
    id: 'airtime_swap',
    categoryKey: 'airtime_swap',
    label: 'Airtime2Cash',
    tileBg: 'bg-orange-50/90 hover:bg-orange-100/80 dark:bg-orange-950/35 dark:hover:bg-orange-950/55 border-orange-200/70 dark:border-orange-900/50',
    circleBg: 'bg-orange-600 text-white',
    icon: Repeat,
  },
  {
    id: 'bulksms',
    categoryKey: 'bulksms',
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

function getActivityMeta(serviceRaw?: string): {
  title: string;
  icon: React.FC<{ className?: string }>;
  iconBoxClass: string;
} {
  const s = String(serviceRaw || '').toLowerCase();
  if (s === 'data') {
    return {
      title: 'Data',
      icon: Signal,
      iconBoxClass: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300',
    };
  }
  if (s === 'airtime') {
    return {
      title: 'Airtime',
      icon: Phone,
      iconBoxClass: 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300',
    };
  }
  if (s === 'electricity') {
    return {
      title: 'Electricity',
      icon: Zap,
      iconBoxClass: 'bg-lime-50 dark:bg-lime-950/50 text-lime-700 dark:text-lime-300',
    };
  }
  if (s === 'cable') {
    return {
      title: 'Cable TV',
      icon: Tv,
      iconBoxClass: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300',
    };
  }
  if (s === 'exam') {
    return {
      title: 'Exam PIN',
      icon: GraduationCap,
      iconBoxClass: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
    };
  }
  if (s === 'airtime_pin') {
    return {
      title: 'Airtime PIN',
      icon: CreditCard,
      iconBoxClass: 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300',
    };
  }
  if (s === 'data_pin') {
    return {
      title: 'Data PIN',
      icon: Printer,
      iconBoxClass: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300',
    };
  }
  if (s === 'airtime_swap') {
    return {
      title: 'Airtime2Cash',
      icon: Repeat,
      iconBoxClass: 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300',
    };
  }
  if (s === 'bulksms') {
    return {
      title: 'Bulk SMS',
      icon: MessageSquare,
      iconBoxClass: 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300',
    };
  }
  return {
    title: 'Telecom Order',
    icon: Receipt,
    iconBoxClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
  };
}

export const TelecomPage: React.FC<TelecomPageProps> = ({
  onNavigateToPage,
  onOpenFundModal,
}) => {
  const { user, refreshUser, openPinSetupModal } = useAuth();
  const { branding } = useCms();

  const [activeView, setActiveView] = useState<ActiveView>('hub');
  const [showMoreSheet, setShowMoreSheet] = useState<boolean>(false);
  const [hideBalance, setHideBalance] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('hambak_hide_balance') === '1';
    } catch {
      return false;
    }
  });
  const [copiedAccount, setCopiedAccount] = useState<boolean>(false);
  const [promoImageFailed, setPromoImageFailed] = useState<boolean>(false);

  // Loading & feedback
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [refreshingHub, setRefreshingHub] = useState<boolean>(false);
  const [hubNotice, setHubNotice] = useState<string | null>(null);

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
  const [cablePackages, setCablePackages] = useState<Record<string, CablePackageItem[]>>({});
  const [discos, setDiscos] = useState<ElectricityDiscoItem[]>([]);
  const [examPackages, setExamPackages] = useState<ExamPackageItem[]>([]);
  const [bulkSmsConfig, setBulkSmsConfig] = useState<{
    enabled: boolean;
    unit_price: number;
    max_recipients: number;
    default_sender: string;
  }>({
    enabled: true,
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
    try {
      const res = await api.getTelecomHistory();
      setOrders(res.orders || []);
    } catch {}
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
    setCatalogError(null);
    setCatalogLoading(true);
    try {
      const validNets: CarrierCode[] = ['MTN', 'AIRTEL', 'GLO', '9MOBILE'];

      const [
        plansRes,
        cfgRes,
        airtimePinRes,
        dataPinRes,
        swapRes,
        cableRes,
        discosRes,
        examRes,
      ] = await Promise.all([
        api.getTelecomPlans().catch((err: any) => {
          setCatalogError(
            err?.message || 'Unable to load live telecom catalog. Please check your connection and retry.'
          );
          return null;
        }),
        api.getTelecomConfig().catch(() => null),
        api.getAirtimePinDenominations(false).catch(() => null),
        api.getDataPinDenominations().catch(() => null),
        api.getAirtimeSwapConfig().catch(() => null),
        api.getCablePackages().catch(() => null),
        api.getElectricityDiscos().catch(() => null),
        api.getExamPackages().catch(() => null),
      ]);

      if (plansRes) {
        const resAny: any = plansRes;
        setDataPlans(resAny.plans || []);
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
      }

      if (cfgRes) {
        if (typeof cfgRes.airtime_discount_percent === 'number') {
          setAirtimeDiscountPercent(cfgRes.airtime_discount_percent);
        }
        if (cfgRes.bulksms) {
          setBulkSmsConfig({
            enabled: Boolean(cfgRes.bulksms.enabled),
            unit_price: Number(cfgRes.bulksms.unit_price ?? 3.5),
            max_recipients: Number(cfgRes.bulksms.max_recipients ?? 500),
            default_sender: String(cfgRes.bulksms.default_sender || 'HAMBAK'),
          });
        }
      }

      if (airtimePinRes) {
        setAirtimePinDenoms(airtimePinRes.denominations || []);
        setAirtimePinCatalogueStatus(airtimePinRes.catalogue_status || '');
      }

      if (dataPinRes) {
        setDataPinDenoms(dataPinRes.denominations || []);
        setDataPinAvailable(Boolean(dataPinRes.available_for_purchase));
        setDataPinCatalogueStatus(dataPinRes.catalogue_status || '');
      }

      if (swapRes) {
        setSwapConfigs(swapRes.configs || []);
      }

      if (cableRes) {
        const rawGroups = cableRes.packages || {};
        const normalized: Record<string, CablePackageItem[]> = {};
        Object.entries(rawGroups).forEach(([k, list]) => {
          normalized[k.toUpperCase()] = Array.isArray(list) ? list : [];
        });
        setCablePackages(normalized);
      }

      if (discosRes) {
        setDiscos(discosRes.discos || []);
      }

      if (examRes) {
        setExamPackages(examRes.packages || []);
      }
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllCatalogs();
    void loadOrders();
    void loadHubExtras();
  }, [loadAllCatalogs, loadOrders, loadHubExtras]);

  const handleRefreshAll = async () => {
    setRefreshingHub(true);
    setHubNotice(null);
    try {
      await Promise.all([
        refreshUser(),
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
    setHubNotice('Open My Wallet from the sidebar to fund your HAMBAKTECH balance via Paystack.');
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

  const handleCopyVirtualAccount = (accNum: string) => {
    navigator.clipboard.writeText(accNum);
    setCopiedAccount(true);
    window.setTimeout(() => setCopiedAccount(false), 2200);
  };

  // Build visible grid tiles filtered by backend availability; keep 3x3 balance with More tile
  const visibleGridTiles = useMemo(() => {
    const enabledServices = SERVICE_TILES.filter(
      (t) => !t.categoryKey || !availableCategories || availableCategories.has(t.categoryKey)
    );
    const primaryEight = enabledServices.slice(0, 8);
    const moreTile: ServiceTileConfig = {
      id: 'more',
      label: 'More',
      tileBg: 'bg-purple-50/90 hover:bg-purple-100/80 dark:bg-purple-950/35 dark:hover:bg-purple-950/55 border-purple-200/70 dark:border-purple-900/50',
      circleBg: 'bg-purple-600 text-white',
      icon: MoreHorizontal,
    };
    return [...primaryEight, moreTile];
  }, [availableCategories]);

  const visibleQuickSwitchTabs = useMemo(() => {
    return QUICK_SWITCH_TABS.filter(
      (t) => t.id === 'history' || !availableCategories || availableCategories.has(t.id)
    );
  }, [availableCategories]);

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
    setActiveView('history');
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

      {catalogError && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span className="font-semibold">{catalogError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAllCatalogs()}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold whitespace-nowrap"
          >
            Retry Load
          </button>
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
                      className="min-h-[40px] min-w-[40px] rounded-full bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition"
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
                      className="min-h-[40px] min-w-[40px] rounded-full bg-white text-[#061244] overflow-hidden border-2 border-white/80 flex items-center justify-center shadow-xs"
                      aria-label="Open profile"
                      title="My Profile"
                    >
                      {user?.avatar_url ? (
                        <img
                          src={user.avatar_url}
                          alt={customerName}
                          className="w-9 h-9 object-cover"
                        />
                      ) : (
                        <img
                          src={getInitialsAvatar(customerName)}
                          alt={customerName}
                          className="w-9 h-9 object-cover"
                        />
                      )}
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
                        onClick={() => handleCopyVirtualAccount(activeVa.account_number)}
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition"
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
            {/* Primary Action Buttons: + Add Money & History */}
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
                  setActiveView('history');
                  void loadOrders();
                }}
                className="min-h-[48px] px-4 py-3 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition active:scale-[0.99] whitespace-nowrap"
              >
                <History className="w-4 h-4" />
                <span>History</span>
              </button>

              {/* Notice Strip (spans remaining 2 cols on lg desktop, full width below buttons on mobile) */}
              <div className="col-span-2 text-center lg:text-right px-2 py-1">
                <p className="text-xs font-bold tracking-wide text-rose-700 dark:text-rose-400">
                  24/7 INSTANT DELIVERY &bull; WHATSAPP SUPPORT {supportWhatsapp}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {companyShort} Telecom &bull; Helpdesk: {supportEmail}
                </p>
              </div>
            </div>

            {/* Responsive Two-Column Desktop Split (Mobile stacks vertically matching Reference Screenshots) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 7 Columns: 3x3 Pastel Service Grid + Referral Promo Banner */}
              <div className="lg:col-span-7 space-y-6">
                {/* 3x3 Pastel Service Grid */}
                <div className="grid grid-cols-3 gap-3 sm:gap-4">
                  {visibleGridTiles.map((tile) => {
                    const Icon = tile.icon;
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        onClick={() => {
                          if (tile.id === 'more') {
                            setShowMoreSheet(true);
                          } else {
                            setActiveView(tile.id);
                          }
                        }}
                        className={`min-h-[104px] sm:min-h-[116px] p-3 rounded-2xl border flex flex-col items-center justify-center gap-2.5 transition active:scale-[0.98] ${tile.tileBg}`}
                      >
                        <div
                          className={`w-12 h-12 rounded-full flex items-center justify-center shadow-xs ${tile.circleBg}`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                          {tile.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* HAMBAKTECH Referral Promo Banner */}
                <button
                  type="button"
                  onClick={handleOpenReferrals}
                  className="w-full text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-gradient-to-r from-slate-50 via-white to-blue-50/70 dark:from-slate-950 dark:via-slate-900 dark:to-slate-800/80 overflow-hidden shadow-xs hover:border-blue-400 dark:hover:border-emerald-500 transition group"
                >
                  <div className="grid grid-cols-12 items-stretch min-h-[126px]">
                    <div className="col-span-7 sm:col-span-7 p-4 sm:p-5 flex flex-col justify-center space-y-1.5">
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
                        Join our Referral Program and earn cash rewards for every friend you invite to{' '}
                        <strong className="text-slate-900 dark:text-white">{companyShort}</strong>.
                      </p>
                    </div>

                    <div className="col-span-5 sm:col-span-5 relative overflow-hidden bg-slate-100 dark:bg-slate-800/60">
                      {!promoImageFailed ? (
                        <img
                          src={referralFriendsImg}
                          alt={`Invite friends to ${companyShort}`}
                          referrerPolicy="no-referrer"
                          onError={() => setPromoImageFailed(true)}
                          className="w-full h-full object-cover object-top group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-3 bg-gradient-to-br from-blue-700 to-emerald-600 text-white text-center">
                          <Gift className="w-8 h-8 mb-1" />
                          <span className="text-xs font-bold">Earn Cash Bonuses</span>
                        </div>
                      )}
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
                      setActiveView('history');
                      void loadOrders();
                    }}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold text-[#0b2a7a] dark:text-emerald-400 hover:bg-blue-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 transition whitespace-nowrap"
                  >
                    <span>View All</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {catalogLoading && orders.length === 0 ? (
                  <div className="space-y-2.5">
                    {[1, 2, 3, 4].map((idx) => (
                      <div
                        key={idx}
                        className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
                      />
                    ))}
                  </div>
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
                        onClick={() => setActiveView('data')}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold"
                      >
                        Buy Data
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveView('airtime')}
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
                      const statusLower = String(order.status || '').toLowerCase();
                      const isSuccess = statusLower === 'successful';
                      const isPending = statusLower === 'pending';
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
                              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {meta.title}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {descLine}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0 space-y-0.5">
                            <div className="text-sm font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                              -{formatNaira(order.amount)}
                            </div>
                            <div
                              className={`inline-flex items-center justify-end gap-1 text-[11px] font-semibold ${
                                isSuccess
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : isPending
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {isSuccess ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : isPending ? (
                                <Clock className="w-3 h-3" />
                              ) : (
                                <AlertCircle className="w-3 h-3" />
                              )}
                              <span>
                                {isSuccess ? 'Successful' : isPending ? 'Pending' : 'Failed'}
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
                onClick={() => setActiveView('hub')}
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
                    ₦{formattedBalance}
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

            {/* Quick Service Switcher */}
            <div className="overflow-x-auto pb-1 scrollbar-none">
              <div className="flex items-center gap-1.5 w-max">
                {visibleQuickSwitchTabs.map((tab) => {
                  const isActive = activeView === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setActiveView(tab.id);
                        if (tab.id === 'history') void loadOrders();
                      }}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                        isActive
                          ? 'bg-[#061244] dark:bg-emerald-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {activeView === 'airtime' && (
            <AirtimeServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              discountPercent={airtimeDiscountPercent}
              allowedNetworks={availableAirtimeNetworks}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
                void loadOrders();
              }}
            />
          )}

          {activeView === 'bulksms' && (
            <BulkSmsServiceView
              account={accountSnapshot}
              customerName={customerName}
              customerEmail={customerEmail}
              unitPrice={bulkSmsConfig.unit_price}
              defaultSenderId={bulkSmsConfig.default_sender}
              onAuthorizePin={launchWithPin}
              onTransactionComplete={handleTransactionComplete}
              onOpenHistory={() => {
                setActiveView('history');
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
              onRefreshOrders={loadOrders}
              initialOrderToInspect={inspectOrder}
              onConsumeInitialOrder={() => setInspectOrder(null)}
            />
          )}
        </div>
      )}

      {/* More Services Sheet / Modal */}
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
                  Quickly launch any active utility or account service
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreSheet(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="Close services drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {(!availableCategories || availableCategories.has('bulksms')) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreSheet(false);
                    setActiveView('bulksms');
                  }}
                  className="w-full p-3 rounded-2xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 transition text-left"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-purple-600 text-white flex items-center justify-center shrink-0">
                      <MessageSquare className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">Bulk SMS</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Custom Sender ID &bull; {formatNaira(bulkSmsConfig.unit_price)}/unit
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowMoreSheet(false);
                  setActiveView('history');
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

      {/* Mobile Bottom Thumb Navigation Bar (Compact 56px, <= 15% Sticky Cap) */}
      <nav
        aria-label="Telecom quick navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
      >
        <button
          type="button"
          onClick={() => setActiveView('hub')}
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
            setActiveView('history');
            void loadOrders();
          }}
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
        onClose={() => setIsPinModalOpen(false)}
        title={pinModalTitle}
        description={pinModalDesc}
        amount={pinModalAmount}
        onSuccess={async (verifiedPin?: string) => {
          setIsPinModalOpen(false);
          if (pendingPinAction) {
            await pendingPinAction(verifiedPin);
            setPendingPinAction(null);
          }
        }}
      />
    </div>
  );
};

export default TelecomPage;
