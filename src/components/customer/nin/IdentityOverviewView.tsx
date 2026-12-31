import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Award,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Fingerprint,
  GraduationCap,
  History,
  Landmark,
  LayoutGrid,
  Link2Off,
  MessageSquare,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AdditionalServiceCatalogItem,
  AdditionalServiceRequest,
  EnrolmentOrderItem,
  EnrolmentServiceItem,
  IdentityService,
  ModificationRequestItem,
  ModificationServiceItem,
  SlipTemplateItem,
  User,
  VerificationRecord,
} from '../../../types';
import { IdentityNavSelection, WalletOverviewSummary } from './types';
import { useAdminOpsWorkbench } from '../../../context/AdminOpsWorkbenchContext';

interface IdentityOverviewViewProps {
  user: User | null;
  walletBalance: number;
  walletSummary: WalletOverviewSummary | null;
  services: IdentityService[];
  activeNinSlips: SlipTemplateItem[];
  activeBvnSlips: SlipTemplateItem[];
  demoVerificationAvailable: boolean;
  vninAvailable: boolean;
  bvnRetrievalAvailable: boolean;
  ninModServices: ModificationServiceItem[];
  bvnModServices: ModificationServiceItem[];
  modBanks: Array<{ bank_name: string; price: number }>;
  enrolmentServices: EnrolmentServiceItem[];
  additionalCatalog: AdditionalServiceCatalogItem[];
  history: VerificationRecord[];
  modHistory: ModificationRequestItem[];
  enrolmentHistory: EnrolmentOrderItem[];
  additionalHistory: AdditionalServiceRequest[];
  pendingQueryCount: number;
  loadingServices: boolean;
  onNavigate: (selection: IdentityNavSelection) => void;
  onOpenVerificationRecord: (record: VerificationRecord) => void;
}

function getInitials(name?: string): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'HB';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function maskVal(val?: string | null): string {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 4) return s;
  return `${'*'.repeat(Math.min(7, Math.max(3, s.length - 4)))}${s.slice(-4)}`;
}

function formatShortDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isSameCalendarDay(dateA: Date, dateB: Date): boolean {
  return (
    dateA.getFullYear() === dateB.getFullYear() &&
    dateA.getMonth() === dateB.getMonth() &&
    dateA.getDate() === dateB.getDate()
  );
}

interface UnifiedActivityRow {
  id: string;
  title: string;
  subtitle: string;
  status: string;
  amount: number;
  createdAt: string;
  source: 'verification' | 'nin_mod' | 'bvn_mod' | 'enrolment' | 'additional';
  rawVerification?: VerificationRecord;
}

export const IdentityOverviewView: React.FC<IdentityOverviewViewProps> = ({
  user,
  walletBalance,
  walletSummary,
  services,
  activeNinSlips,
  activeBvnSlips,
  demoVerificationAvailable,
  vninAvailable,
  bvnRetrievalAvailable,
  ninModServices,
  bvnModServices,
  modBanks,
  enrolmentServices,
  additionalCatalog,
  history,
  modHistory,
  enrolmentHistory,
  additionalHistory,
  pendingQueryCount,
  loadingServices,
  onNavigate,
  onOpenVerificationRecord,
}) => {
  const isAdminOps = Boolean(useAdminOpsWorkbench()?.active);
  const [hideBalance, setHideBalance] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);

  const initials = getInitials(user?.full_name);

  // Resolve real virtual account from user or walletSummary (never show customer personal DVA in Admin Ops mode)
  const dvaAccountNumber =
    (isAdminOps ? '' : user?.virtual_account?.account_number) || walletSummary?.bankDetails?.accountNumber || '';
  const dvaBankName =
    (isAdminOps ? '' : user?.virtual_account?.bank_name) || walletSummary?.bankDetails?.bank || '';

  const handleCopyAccount = async () => {
    if (!dvaAccountNumber) return;
    try {
      await navigator.clipboard.writeText(dvaAccountNumber);
      setCopiedAccount(true);
      window.setTimeout(() => setCopiedAccount(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  // Resolve live backend starting prices for verification cards
  const lowestNinSlipPrice = useMemo(() => {
    if (!isAdminOps) {
      const prices = activeNinSlips
        .map(s => Number(s.price ?? 0))
        .filter(p => Number.isFinite(p) && p > 0);
      if (prices.length > 0) return Math.min(...prices);
    }
    const enabled = services.filter(s => s.enabled !== false);
    const svc =
      ['nin_v1', 'nin_v2', 'nin_v3'].map(k => enabled.find(s => s.key === k)).find(Boolean) ||
      enabled.find(s => s.key.startsWith('nin_'));
    return Number(svc?.price ?? 0);
  }, [activeNinSlips, services, isAdminOps]);

  const lowestBvnSlipPrice = useMemo(() => {
    if (!isAdminOps) {
      const prices = activeBvnSlips
        .map(s => Number(s.price ?? 0))
        .filter(p => Number.isFinite(p) && p > 0);
      if (prices.length > 0) return Math.min(...prices);
    }
    const enabled = services.filter(s => s.enabled !== false);
    const svc =
      ['bvn_v1', 'bvn_v2', 'bvn_v3'].map(k => enabled.find(s => s.key === k)).find(Boolean) ||
      enabled.find(s => s.key.startsWith('bvn_') && s.key !== 'bvn_retrieval');
    return Number(svc?.price ?? 0);
  }, [activeBvnSlips, services, isAdminOps]);

  const phonePrice = useMemo(() => {
    const svc = services.find(s => s.key.startsWith('phone_') && s.enabled !== false);
    const svcPrice = Number(svc?.price ?? 0);
    return svcPrice > 0 ? svcPrice : lowestNinSlipPrice;
  }, [services, lowestNinSlipPrice]);

  const demoPrice = useMemo(() => {
    const svc = services.find(s => s.key.startsWith('demo_') && s.enabled !== false);
    const svcPrice = Number(svc?.price ?? 0);
    return svcPrice > 0 ? svcPrice : lowestNinSlipPrice;
  }, [services, lowestNinSlipPrice]);

  const vninPrice = useMemo(() => {
    const svc = services.find(s => s.key === 'vnin_verification' && s.enabled !== false);
    return Number(svc?.price ?? 0);
  }, [services]);

  const bvnRetrievalPrice = useMemo(() => {
    const svc = services.find(s => s.key === 'bvn_retrieval' && s.enabled !== false);
    return Number(svc?.price ?? 0);
  }, [services]);

  const additionalByKey = useMemo(() => {
    const map = new Map<string, AdditionalServiceCatalogItem>();
    for (const item of additionalCatalog) {
      map.set(item.service_key, item);
    }
    return map;
  }, [additionalCatalog]);

  const ipeItem = additionalByKey.get('ipe_clearance');
  const validationItem = additionalByKey.get('nin_validation');
  const personalItem = additionalByKey.get('nin_personalization') || additionalByKey.get('nin_personalization_2');
  const expressPersonalItem = additionalByKey.get('nin_express_personalization');

  const enabledNinModServices = useMemo(
    () => ninModServices.filter(s => s.enabled !== false && s.is_active !== false),
    [ninModServices]
  );

  const enabledBvnModServices = useMemo(
    () => bvnModServices.filter(s => s.enabled !== false && s.is_active !== false),
    [bvnModServices]
  );

  const enabledEnrolmentServices = useMemo(
    () => enrolmentServices.filter(s => s.enabled !== false && s.is_active !== false),
    [enrolmentServices]
  );

  const enabledAdditionalServices = useMemo(
    () => additionalCatalog.filter(s => s.enabled !== false && s.is_active !== false),
    [additionalCatalog]
  );

  // Real statistics computed strictly from customer records
  const stats = useMemo(() => {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    let ninCount = 0;
    let bvnCount = 0;
    let phoneCount = 0;
    let demoCount = 0;
    let ipeCount = 0;
    let validationCount = 0;
    let spentToday = 0;
    let spentYesterday = 0;
    let totalIdentitySpent = 0;

    const recordSpend = (costRaw: any, statusRaw: any, dateRaw?: string | null) => {
      const status = String(statusRaw || '').toLowerCase();
      if (status === 'refunded' || status === 'failed' || status === 'rejected') return;
      const amt = Number(costRaw || 0);
      if (!Number.isFinite(amt) || amt <= 0) return;
      totalIdentitySpent += amt;
      if (dateRaw) {
        const dt = new Date(dateRaw);
        if (!Number.isNaN(dt.getTime())) {
          if (isSameCalendarDay(dt, now)) spentToday += amt;
          else if (isSameCalendarDay(dt, yesterday)) spentYesterday += amt;
        }
      }
    };

    for (const v of history) {
      const key = String((v as any).service_key || v.type || '').toLowerCase();
      if (key.includes('phone') || key.includes('bvn_retrieval')) phoneCount += 1;
      else if (key.includes('demo')) demoCount += 1;
      else if (key.includes('bvn')) bvnCount += 1;
      else if (key.includes('ipe')) ipeCount += 1;
      else if (key.includes('valid')) validationCount += 1;
      else ninCount += 1;
      recordSpend(v.cost, v.status, v.created_at);
    }

    for (const m of modHistory) {
      recordSpend(m.customer_price, m.status, m.created_at);
    }
    for (const e of enrolmentHistory) {
      recordSpend(e.customer_price, e.status, e.created_at);
    }
    for (const a of additionalHistory) {
      const k = String(a.service_key || '').toLowerCase();
      if (k.includes('ipe')) ipeCount += 1;
      if (k.includes('validation')) validationCount += 1;
      recordSpend(a.customer_price, a.status, a.created_at);
    }

    const totalRequests =
      history.length + modHistory.length + enrolmentHistory.length + additionalHistory.length;

    return {
      ninCount,
      bvnCount,
      phoneCount,
      demoCount,
      ipeCount,
      validationCount,
      modAndEnrolCount: modHistory.length + enrolmentHistory.length,
      totalRequests,
      spentToday,
      spentYesterday,
      totalIdentitySpent,
      lifetimeFunded: Number(walletSummary?.totalFunded ?? 0),
    };
  }, [history, modHistory, enrolmentHistory, additionalHistory, walletSummary]);

  // Unified recent verification & service feed
  const recentRows = useMemo<UnifiedActivityRow[]>(() => {
    const rows: UnifiedActivityRow[] = [];

    for (const item of history) {
      const masked = maskVal(item.search_value);
      rows.push({
        id: `ver_${item.id}`,
        title: `${item.type || 'Identity Verification'}${masked ? ` - ${masked}` : ''}`,
        subtitle: item.reference || item.id,
        status: String(item.status || 'completed').toUpperCase(),
        amount: Number(item.cost || 0),
        createdAt: item.created_at,
        source: 'verification',
        rawVerification: item,
      });
    }

    for (const m of modHistory) {
      rows.push({
        id: `mod_${m.id}`,
        title: `${m.service_name}${m.masked_identifier ? ` - ${m.masked_identifier}` : ''}`,
        subtitle: m.request_number,
        status: String(m.status || 'pending').toUpperCase(),
        amount: Number(m.customer_price || 0),
        createdAt: m.created_at,
        source: m.identity_type === 'BVN' ? 'bvn_mod' : 'nin_mod',
      });
    }

    for (const e of enrolmentHistory) {
      rows.push({
        id: `enr_${e.id}`,
        title: `${e.service_name}${e.applicant_name ? ` - ${e.applicant_name}` : ''}`,
        subtitle: e.order_number,
        status: String(e.status || 'pending').toUpperCase(),
        amount: Number(e.customer_price || 0),
        createdAt: e.created_at,
        source: 'enrolment',
      });
    }

    for (const a of additionalHistory) {
      rows.push({
        id: `add_${a.id}`,
        title: `${a.service_name}${a.masked_identifier ? ` - ${a.masked_identifier}` : ''}`,
        subtitle: a.request_number,
        status: String(a.status || 'pending').toUpperCase(),
        amount: Number(a.customer_price || 0),
        createdAt: a.created_at,
        source: 'additional',
      });
    }

    rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return rows.slice(0, 8);
  }, [history, modHistory, enrolmentHistory, additionalHistory]);

  const cardBase =
    'group rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-500/70 dark:hover:border-blue-400/70 p-4 text-left transition-all shadow-xs hover:shadow-md flex flex-col justify-between gap-2.5 min-h-[126px]';

  const iconBox =
    'w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0 group-hover:bg-blue-700 group-hover:text-white transition-colors';

  const sectionHeaderClass =
    'flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200';

  return (
    <div className="space-y-6">
      {/* Hero Wallet & Quick Account Card */}
      <section className="rounded-3xl bg-gradient-to-br from-slate-900 via-blue-950 to-blue-800 text-white p-5 sm:p-6 shadow-lg border border-blue-900/60">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-blue-600/35 border border-white/20 flex items-center justify-center font-extrabold text-sm tracking-wide shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight truncate">
                {user?.full_name || 'HAMBAK Customer'}
              </h2>
              <p className="text-[11px] font-mono uppercase tracking-wider text-blue-200/90 mt-0.5">
                {user?.status === 'active' ? 'Account · Active' : 'Account · Review'} · KYC Tier {user?.tier || 1}
              </p>
            </div>
          </div>

          <div className="sm:text-right">
            <span className="text-[10px] font-bold uppercase tracking-widest text-blue-200 block">
              Available Balance
            </span>
            <div className="flex items-center sm:justify-end gap-2 mt-0.5">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums tracking-tight">
                {hideBalance
                  ? '₦••••••'
                  : `₦${walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`}
              </span>
              <button
                type="button"
                onClick={() => setHideBalance(prev => !prev)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-blue-100 transition"
                aria-label={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
              >
                {hideBalance ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="border-t border-white/15 my-4" />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {dvaAccountNumber ? (
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200/80 block">
                  Funding Account
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-sm sm:text-base font-mono font-bold tabular-nums tracking-wide">
                    {dvaAccountNumber}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyAccount}
                    className="p-1 rounded-md bg-white/10 hover:bg-white/20 text-blue-100 transition"
                    title="Copy funding account number"
                    aria-label="Copy funding account number"
                  >
                    {copiedAccount ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
              {dvaBankName && (
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200/80 block">
                    Bank
                  </span>
                  <span className="text-sm font-semibold text-white block mt-0.5 truncate max-w-[200px]">
                    {dvaBankName}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200/80 block">
                  Workspace Mode
                </span>
                <span className="text-sm font-bold text-white block mt-0.5">
                  NIN &amp; BVN Identity Console
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200/80 block">
                  Currency
                </span>
                <span className="text-sm font-mono font-bold text-white block mt-0.5">NGN (₦)</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate({ category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null })}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-white hover:bg-blue-50 text-blue-950 text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm transition whitespace-nowrap"
            >
              <span>Verify NIN Now</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ category: 'history', dedicatedService: null })}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              <span>History ({stats.totalRequests})</span>
            </button>
          </div>
        </div>
      </section>

      {/* 1. IDENTITY & VERIFICATION SERVICES */}
      <section className="space-y-3">
        <div className={sectionHeaderClass}>
          <LayoutGrid className="w-4 h-4 text-blue-700 dark:text-blue-400" />
          <h3>Identity &amp; Verification Services</h3>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-3.5">
          <button
            type="button"
            onClick={() => onNavigate({ category: 'nin_verify', ninSearchType: 'nin_v1', dedicatedService: null })}
            className={cardBase}
          >
            <div className={iconBox}>
              <Fingerprint className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                NIN Verification
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Identity query</div>
            </div>
            {lowestNinSlipPrice > 0 && (
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                From ₦{lowestNinSlipPrice.toLocaleString('en-NG')}
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ category: 'bvn_verify', bvnSearchMode: 'bvn_number', dedicatedService: null })}
            className={cardBase}
          >
            <div className={iconBox}>
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                BVN Verification
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Banking validation</div>
            </div>
            {lowestBvnSlipPrice > 0 && (
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                From ₦{lowestBvnSlipPrice.toLocaleString('en-NG')}
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ category: 'nin_verify', ninSearchType: 'phone_v1', dedicatedService: null })}
            className={cardBase}
          >
            <div className={iconBox}>
              <Phone className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                Phone Verification
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">NIN via MSISDN</div>
            </div>
            {phonePrice > 0 && (
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                From ₦{phonePrice.toLocaleString('en-NG')}
              </div>
            )}
          </button>

          {demoVerificationAvailable && (
            <button
              type="button"
              onClick={() => onNavigate({ category: 'nin_verify', ninSearchType: 'demo_v1', dedicatedService: null })}
              className={cardBase}
            >
              <div className={iconBox}>
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  Demographic Check
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Biodata profile</div>
              </div>
              {demoPrice > 0 && (
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  From ₦{demoPrice.toLocaleString('en-NG')}
                </div>
              )}
            </button>
          )}

          {vninAvailable && (
            <button
              type="button"
              onClick={() =>
                onNavigate({ category: 'nin_verify', ninSearchType: 'vnin_verification', dedicatedService: null })
              }
              className={cardBase}
            >
              <div className={iconBox}>
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  Virtual NIN (VNIN)
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Tokenized lookup</div>
              </div>
              {vninPrice > 0 && (
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  ₦{vninPrice.toLocaleString('en-NG')}
                </div>
              )}
            </button>
          )}

          {bvnRetrievalAvailable && (
            <button
              type="button"
              onClick={() =>
                onNavigate({ category: 'bvn_verify', bvnSearchMode: 'bvn_retrieval', dedicatedService: null })
              }
              className={cardBase}
            >
              <div className={iconBox}>
                <Search className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  BVN Retrieval
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Find BVN by phone</div>
              </div>
              {bvnRetrievalPrice > 0 && (
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  ₦{bvnRetrievalPrice.toLocaleString('en-NG')}
                </div>
              )}
            </button>
          )}

          {ipeItem && (
            <button
              type="button"
              onClick={() => onNavigate({ dedicatedService: 'ipe_clearance' })}
              className={cardBase}
            >
              <div className={iconBox}>
                <Award className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  IPE Clearance
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Clearance audit</div>
              </div>
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                ₦{Number(ipeItem.price ?? ipeItem.selling_price ?? 0).toLocaleString('en-NG')}
              </div>
            </button>
          )}

          {personalItem && (
            <button
              type="button"
              onClick={() => onNavigate({ dedicatedService: 'nin_personalization' })}
              className={cardBase}
            >
              <div className={iconBox}>
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  Personalization
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Registry alignment</div>
              </div>
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                ₦{Number(personalItem.price ?? personalItem.selling_price ?? 0).toLocaleString('en-NG')}
              </div>
            </button>
          )}

          {expressPersonalItem && (
            <button
              type="button"
              onClick={() => onNavigate({ dedicatedService: 'nin_express_personalization' })}
              className={cardBase}
            >
              <div className={iconBox}>
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  Express Personalisation
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Fast-track Tracking ID</div>
              </div>
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                ₦{Number(expressPersonalItem.price ?? expressPersonalItem.selling_price ?? 0).toLocaleString('en-NG')}
              </div>
            </button>
          )}

          {validationItem && (
            <button
              type="button"
              onClick={() => onNavigate({ dedicatedService: 'nin_validation' })}
              className={cardBase}
            >
              <div className={iconBox}>
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  Record Validation
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Integrity verify</div>
              </div>
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                ₦{Number(validationItem.price ?? validationItem.selling_price ?? 0).toLocaleString('en-NG')}
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate({ category: 'history', dedicatedService: null })}
            className={cardBase}
          >
            <div className={iconBox}>
              <History className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                Reports History
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Query log archive</div>
            </div>
            <div className="text-xs font-mono font-bold text-slate-600 dark:text-slate-300 tabular-nums">
              {stats.totalRequests} Records
            </div>
          </button>
        </div>
      </section>

      {/* 2. BVN MODIFICATION */}
      {(enabledBvnModServices.length > 0 || modBanks.length > 0) && (
        <section className="space-y-3">
          <div className={sectionHeaderClass}>
            <Landmark className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3>BVN Modification</h3>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-3.5">
            {enabledBvnModServices.map(srv => (
              <button
                key={srv.service_key || srv.key}
                type="button"
                onClick={() =>
                  onNavigate({
                    category: 'bvn_mod',
                    dedicatedService: null,
                    modServiceKey: srv.service_key || srv.key,
                  })
                }
                className={cardBase}
              >
                <div className={iconBox}>
                  <Landmark className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                    {srv.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">BVN Modification</div>
                </div>
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  ₦{Number(srv.price ?? srv.selling_price ?? 0).toLocaleString('en-NG')}
                </div>
              </button>
            ))}

            {modBanks.map(bank => (
              <button
                key={bank.bank_name}
                type="button"
                onClick={() => onNavigate({ category: 'bvn_mod', dedicatedService: null })}
                className={cardBase}
              >
                <div className={iconBox}>
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                    {bank.bank_name} BVN Mod
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Bank BVN Tier</div>
                </div>
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  ₦{Number(bank.price || 0).toLocaleString('en-NG')}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 3. NIN MODIFICATION */}
      <section className="space-y-3">
        <div className={sectionHeaderClass}>
          <Fingerprint className="w-4 h-4 text-blue-700 dark:text-blue-400" />
          <h3>NIN Modification</h3>
        </div>

        {loadingServices && enabledNinModServices.length === 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map(n => (
              <div
                key={n}
                className="h-32 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : enabledNinModServices.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
            No NIN modification services are active at the moment.
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-3.5">
            {enabledNinModServices.map(srv => (
              <button
                key={srv.service_key || srv.key}
                type="button"
                onClick={() =>
                  onNavigate({
                    category: 'nin_mod',
                    dedicatedService: null,
                    modServiceKey: srv.service_key || srv.key,
                  })
                }
                className={cardBase}
              >
                <div className={iconBox}>
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                    {srv.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">NIN Modification</div>
                </div>
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  ₦{Number(srv.price ?? srv.selling_price ?? 0).toLocaleString('en-NG')}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 4. NIN ENROLMENT & CLEARANCE SERVICES */}
      <section className="space-y-3">
        <div className={sectionHeaderClass}>
          <GraduationCap className="w-4 h-4 text-blue-700 dark:text-blue-400" />
          <h3>Enrolment, Clearance &amp; Additional Services</h3>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-3.5">
          {enabledEnrolmentServices.map(enr => (
            <button
              key={enr.service_key}
              type="button"
              onClick={() => onNavigate({ dedicatedService: enr.service_key })}
              className={cardBase}
            >
              <div className={iconBox}>
                <GraduationCap className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  {enr.name}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {enr.estimated_turnaround || 'Enrolment Desk'}
                </div>
              </div>
              <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                ₦{Number(enr.price ?? enr.selling_price ?? 0).toLocaleString('en-NG')}
              </div>
            </button>
          ))}

          {enabledAdditionalServices.map(svc => {
            const targetKey =
              svc.service_key === 'nin_personalization_2'
                ? 'nin_personalization'
                : svc.service_key;
            const Icon =
              svc.service_key === 'modification_clearance'
                ? FileCheck2
                : svc.service_key === 'npc_attestation'
                ? FileText
                : svc.service_key === 'nin_delinking'
                ? Link2Off
                : svc.service_key === 'ipe_clearance'
                ? Award
                : svc.service_key === 'nin_validation'
                ? CheckCircle2
                : UserCheck;

            return (
              <button
                key={svc.service_key}
                type="button"
                onClick={() => onNavigate({ dedicatedService: targetKey })}
                className={cardBase}
              >
                <div className={iconBox}>
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                    {svc.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {svc.estimated_turnaround || 'Clearance Service'}
                  </div>
                </div>
                <div className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                  ₦{Number(svc.price ?? svc.selling_price ?? 0).toLocaleString('en-NG')}
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onNavigate({ dedicatedService: 'additional_info' })}
            className={cardBase}
          >
            <div className={iconBox}>
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                Additional Info &amp; Queries
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Query &amp; doc replies
              </div>
            </div>
            <div className="text-xs font-mono font-bold text-amber-700 dark:text-amber-300 tabular-nums">
              {pendingQueryCount > 0 ? `${pendingQueryCount} Pending Query` : 'No Open Queries'}
            </div>
          </button>
        </div>

        {/* Unavailable / Hold Notices (No Fake Prices) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong className="text-slate-800 dark:text-slate-200">On Hold:</strong> NIN Tracking, BVN Enrolment, and NIN / BVN Arrangement are currently unverified and unavailable for payment.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate({ dedicatedService: 'nin_tracking' })}
            className="text-xs font-bold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap self-start sm:self-auto"
          >
            View Status Notices &rarr;
          </button>
        </div>
      </section>

      {/* 5. ACCOUNT ACTIVITY & STATISTICS */}
      <section className="space-y-3">
        <div className={sectionHeaderClass}>
          <BarChart3 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
          <h3>Account Activity &amp; Statistics</h3>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'NIN Queries', value: stats.ninCount.toLocaleString('en-NG'), icon: Fingerprint, accent: 'text-slate-900 dark:text-white' },
            { label: 'BVN Queries', value: stats.bvnCount.toLocaleString('en-NG'), icon: CreditCard, accent: 'text-slate-900 dark:text-white' },
            { label: 'Phone Queries', value: stats.phoneCount.toLocaleString('en-NG'), icon: Phone, accent: 'text-slate-900 dark:text-white' },
            { label: 'Demographic', value: stats.demoCount.toLocaleString('en-NG'), icon: Users, accent: 'text-slate-900 dark:text-white' },
            { label: 'IPE Clearance', value: stats.ipeCount.toLocaleString('en-NG'), icon: Award, accent: 'text-slate-900 dark:text-white' },
            { label: 'Validations', value: stats.validationCount.toLocaleString('en-NG'), icon: ShieldCheck, accent: 'text-slate-900 dark:text-white' },
            { label: 'Mod & Enrolment', value: stats.modAndEnrolCount.toLocaleString('en-NG'), icon: Edit3, accent: 'text-slate-900 dark:text-white' },
            { label: 'Total Requests', value: stats.totalRequests.toLocaleString('en-NG'), icon: Activity, accent: 'text-blue-700 dark:text-blue-400' },
            { label: 'Spent Today', value: `₦${stats.spentToday.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`, icon: Calendar, accent: 'text-slate-900 dark:text-white' },
            { label: 'Spent Yesterday', value: `₦${stats.spentYesterday.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`, icon: Clock, accent: 'text-slate-900 dark:text-white' },
            { label: 'Identity Spend', value: `₦${stats.totalIdentitySpent.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`, icon: CreditCard, accent: 'text-rose-700 dark:text-rose-400' },
            { label: 'Lifetime Funded', value: `₦${stats.lifetimeFunded.toLocaleString('en-NG', { minimumFractionDigits: 2 })}`, icon: Wallet, accent: 'text-emerald-700 dark:text-emerald-400' },
          ].map(stat => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    {stat.label}
                  </span>
                  <Icon className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                </div>
                <div className={`text-base sm:text-lg font-extrabold font-mono tabular-nums ${stat.accent}`}>
                  {stat.value}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. RECENT VERIFICATIONS */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className={sectionHeaderClass}>
            <FileText className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3>Recent Verifications &amp; Requests</h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate({ category: 'history', dedicatedService: null })}
            className="text-xs font-bold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            View All
          </button>
        </div>

        {recentRows.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-slate-400 mx-auto" />
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              No identity verifications or modification requests yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select any service card above to submit your first query.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {recentRows.map(row => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  if (row.source === 'verification' && row.rawVerification) {
                    onOpenVerificationRecord(row.rawVerification);
                  } else {
                    onNavigate({
                      category: 'history',
                      dedicatedService: null,
                      historyTab:
                        row.source === 'nin_mod'
                          ? 'nin_mod'
                          : row.source === 'bvn_mod'
                          ? 'bvn_mod'
                          : row.source === 'enrolment'
                          ? 'enrolment'
                          : row.source === 'additional'
                          ? 'additional'
                          : 'instant',
                    });
                  }
                }}
                className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {row.title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {formatShortDateTime(row.createdAt)} · {row.subtitle}
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-1">
                  <span
                    className={`inline-block text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                      row.status === 'COMPLETED'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                        : row.status === 'FAILED' || row.status === 'REJECTED'
                        ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                        : row.status === 'QUERY_REQUIRED'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {row.status}
                  </span>
                  <div className="text-xs sm:text-sm font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                    ₦{row.amount.toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
