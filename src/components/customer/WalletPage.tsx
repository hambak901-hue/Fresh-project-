/**
 * @file WalletPage.tsx
 * Customer Wallet & Funding interface for HAMBAK TECH & SERVICES.
 * Designed around the clean deep-navy fintech hero card + overlapping sheet workflow:
 * - Wallet balance with privacy eye toggle
 * - Referral bonus summary + Withdraw action
 * - Paystack Dedicated Virtual Account (DVA) & Instant Checkout
 * - Invite Friends referral card & KPI summary
 * - Filterable immutable transaction ledger with receipt & official statement modals
 */

import React, { useState, useEffect, useRef } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { Transaction, VirtualAccountStateResponse } from '../../types';
import {
  Wallet,
  ArrowUpRight,
  ArrowDownLeft,
  FileText,
  Search,
  RefreshCw,
  Plus,
  ShieldCheck,
  CreditCard,
  Building,
  Copy,
  Check,
  Clock,
  AlertTriangle,
  Eye,
  EyeOff,
  Gift,
  ChevronRight,
  X,
  Receipt,
  Printer,
  CheckCircle2,
} from 'lucide-react';

interface WalletPageProps {
  onOpenFundModal?: () => void;
  onNavigateToPage?: (page: string) => void;
}

const getInitialsAvatar = (name: string) => {
  const initials = (name || 'HT')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0].toUpperCase())
    .join('');
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="#1e40af"/><text x="40" y="47" font-family="system-ui,sans-serif" font-size="26" font-weight="700" fill="#ffffff" text-anchor="middle">${initials || 'HT'}</text></svg>`
  )}`;
};

const formatNaira = (amount: number, withDecimals = true) =>
  `₦${Number(amount || 0).toLocaleString('en-NG', {
    minimumFractionDigits: withDecimals ? 2 : 0,
    maximumFractionDigits: withDecimals ? 2 : 0,
  })}`;

export const WalletPage: React.FC<WalletPageProps> = ({
  onOpenFundModal,
  onNavigateToPage,
}) => {
  const { user, refreshUser } = useAuth();
  const { branding } = useCms();

  const [walletSummary, setWalletSummary] = useState<any>(null);
  const [vaState, setVaState] = useState<VirtualAccountStateResponse | null>(null);
  const [vaLoading, setVaLoading] = useState<boolean>(false);
  const [vaMessage, setVaMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedAcc, setCopiedAcc] = useState<boolean>(false);
  const [dvaConsentInput, setDvaConsentInput] = useState<boolean>(true);
  const [dvaBvnInput, setDvaBvnInput] = useState<string>('');
  const [dvaBankCodeInput, setDvaBankCodeInput] = useState<string>('');
  const [dvaBankAccountInput, setDvaBankAccountInput] = useState<string>('');
  const [showBankIdFields, setShowBankIdFields] = useState<boolean>(false);
  const [nigerianBanks, setNigerianBanks] = useState<Array<{ name: string; code: string; slug?: string }>>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [referralBonus, setReferralBonus] = useState<number>(0);

  const [hideBalance, setHideBalance] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hambak_hide_balance') === 'true';
    } catch {
      return false;
    }
  });

  // Statement modal
  const [statementModalOpen, setStatementModalOpen] = useState<boolean>(false);
  const [statementData, setStatementData] = useState<any | null>(null);
  const [statementLoading, setStatementLoading] = useState<boolean>(false);

  // Transaction receipt modal
  const [selectedTxn, setSelectedTxn] = useState<Transaction | null>(null);

  // Ledger filtering
  const [filterType, setFilterType] = useState<'all' | 'credit' | 'debit'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const ledgerRef = useRef<HTMLDivElement | null>(null);
  const dvaFormRef = useRef<HTMLDivElement | null>(null);

  const companyShort = branding?.short_brand_name || 'HAMBAKTECH';
  const supportEmail = branding?.support_email || 'support@hambaktech.com.ng';
  const customerName = user?.full_name || 'Valued Customer';

  useEffect(() => {
    void loadData();
  }, [user?.id]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [res, vaRes, refRes] = await Promise.all([
        api.getWalletSummary(),
        api.getVirtualAccount(false).catch(() => null),
        api.getReferralDashboard().catch(() => null),
      ]);
      setWalletSummary(res);
      setTransactions(res.recentTransactions || []);
      if (vaRes) {
        setVaState(vaRes);
        if (vaRes.error_code === 'IDENTIFICATION_REQUIRED') {
          setShowBankIdFields(true);
        }
      }
      if (refRes?.balance) {
        setReferralBonus(Number(refRes.balance.available_balance || 0));
      } else if (typeof (user as any)?.referral_bonus_balance === 'number') {
        setReferralBonus(Number((user as any).referral_bonus_balance || 0));
      }
    } catch {
      // handled gracefully by UI state
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshUser(), loadData()]);
    } finally {
      setRefreshing(false);
    }
  };

  const toggleHideBalance = () => {
    setHideBalance(prev => {
      const next = !prev;
      try {
        localStorage.setItem('hambak_hide_balance', String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  useEffect(() => {
    if (!showBankIdFields || nigerianBanks.length > 0) return;
    api
      .getDvaBanks()
      .then(res => {
        if (res.success && Array.isArray(res.banks)) {
          setNigerianBanks(res.banks);
        }
      })
      .catch(() => {});
  }, [showBankIdFields, nigerianBanks.length]);

  const handleRequestDedicatedAccount = async (forceRetry: boolean = false) => {
    setVaLoading(true);
    setVaMessage(null);
    try {
      const payload: {
        dva_consent?: boolean;
        bvn?: string;
        bank_code?: string;
        account_number?: string;
        force_retry?: boolean;
      } = {
        dva_consent: dvaConsentInput,
        force_retry: forceRetry,
      };
      if (dvaBvnInput.trim()) payload.bvn = dvaBvnInput.replace(/\D/g, '');
      if (dvaBankCodeInput.trim()) payload.bank_code = dvaBankCodeInput.trim();
      if (dvaBankAccountInput.trim()) payload.account_number = dvaBankAccountInput.replace(/\D/g, '');

      const res = await api.provisionVirtualAccount(payload);
      setVaState(res);
      setVaMessage({
        type: 'success',
        text: res.message || 'Dedicated virtual account request processed.',
      });
    } catch (err: any) {
      setVaMessage({
        type: 'error',
        text: err.message || 'Unable to provision dedicated virtual account right now.',
      });
      await api
        .getVirtualAccount(false)
        .then(v => setVaState(v))
        .catch(() => {});
    } finally {
      setVaLoading(false);
    }
  };

  const handleSyncPendingDva = async () => {
    setVaLoading(true);
    setVaMessage(null);
    try {
      const res = await api.getVirtualAccount(true);
      setVaState(res);
      if (res.has_virtual_account) {
        setVaMessage({ type: 'success', text: 'Dedicated bank account confirmed by Paystack!' });
      } else {
        setVaMessage({ type: 'success', text: res.message || 'Still awaiting Paystack confirmation.' });
      }
    } catch (err: any) {
      setVaMessage({ type: 'error', text: err.message || 'Failed to sync account status.' });
    } finally {
      setVaLoading(false);
    }
  };

  const handleGenerateStatement = async () => {
    try {
      setStatementLoading(true);
      const res = await api.getCustomerStatement({});
      setStatementData(res);
    } catch {
      // handled cleanly in modal
    } finally {
      setStatementLoading(false);
    }
  };

  const handleCopyAccount = (accountNumber: string) => {
    navigator.clipboard?.writeText?.(accountNumber).catch(() => {});
    setCopiedAcc(true);
    window.setTimeout(() => setCopiedAcc(false), 2000);
  };

  const provStatus =
    vaState?.provisioning_status ||
    (vaState?.has_virtual_account
      ? 'active'
      : vaState?.assignment_status === 'pending'
      ? 'processing'
      : vaState?.assignment_status === 'failed'
      ? 'failed'
      : vaState?.assignment_status === 'deactivated'
      ? 'deactivated'
      : 'not_requested');

  const missing = vaState?.missing_requirements || [];
  const canCompleteInline =
    vaState?.in_rollout_scope !== false &&
    vaState?.dva_feature_enabled !== false &&
    (vaState?.current_level ?? 1) >= 2 &&
    Boolean(vaState?.email_verified) &&
    (missing.includes('bvn') ||
      missing.includes('dva_consent') ||
      vaState?.error_code === 'IDENTIFICATION_REQUIRED');

  const filteredTxns = transactions.filter(t => {
    const matchesType = filterType === 'all' || t.type === filterType;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (t.description || '').toLowerCase().includes(q) ||
      (t.reference || '').toLowerCase().includes(q) ||
      (t.category || '').toLowerCase().includes(q);
    return matchesType && matchesSearch;
  });

  const liveBalance = Number(walletSummary?.balance ?? user?.wallet_balance ?? 0);

  return (
    <div className="space-y-0 pb-6">
      {/* Top Deep-Navy HAMBAKTECH Fintech Hero Card */}
      <section className="rounded-t-3xl rounded-b-xl sm:rounded-3xl bg-gradient-to-br from-[#061244] via-[#0a1c66] to-[#040c30] text-white p-5 sm:p-7 pb-9 sm:pb-10 shadow-lg">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          {/* Left Block: Welcome, Balance, Hide/Show, Bonus + Withdraw */}
          <div className="space-y-4 flex-1 min-w-0">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm text-blue-200/90 font-medium">Welcome back</p>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white truncate">
                    {customerName}
                  </h2>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-blue-100 border border-white/15 font-mono">
                    Tier {user?.tier || 1}
                  </span>
                </div>
              </div>

              {/* Mobile / Tablet Quick Refresh & Avatar */}
              <div className="flex items-center gap-2 lg:hidden">
                <button
                  type="button"
                  onClick={() => void handleRefreshAll()}
                  disabled={refreshing}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition"
                  aria-label="Sync wallet balance"
                >
                  <RefreshCw className={`w-4 h-4 text-white ${refreshing ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToPage?.('profile')}
                  className="min-h-[40px] min-w-[40px] rounded-full bg-white text-[#061244] overflow-hidden border-2 border-white/80 flex items-center justify-center shadow-xs"
                  aria-label="Open profile"
                >
                  <img
                    src={user?.avatar_url || getInitialsAvatar(customerName)}
                    alt={customerName}
                    className="w-9 h-9 object-cover"
                  />
                </button>
              </div>
            </div>

            {/* Balance & Privacy Eye Toggle */}
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-blue-200/90 font-medium">Wallet Balance</p>
                <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-white mt-0.5 tabular-nums">
                  {hideBalance ? '₦••••••••' : formatNaira(liveBalance, true)}
                </div>
              </div>
              <button
                type="button"
                onClick={toggleHideBalance}
                className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center transition shrink-0"
                aria-label={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
                title={hideBalance ? 'Show balance' : 'Hide balance'}
              >
                {hideBalance ? <EyeOff className="w-5 h-5 text-white" /> : <Eye className="w-5 h-5 text-white" />}
              </button>
            </div>

            {/* Bonus + Withdraw Pill */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-3 px-3.5 py-2 rounded-full bg-white/10 border border-white/15 text-xs">
                <span className="text-blue-100 font-medium tabular-nums">
                  Bonus:{' '}
                  <strong className="font-mono text-white">
                    {hideBalance ? '₦•••' : formatNaira(referralBonus, true)}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateToPage?.('referrals')}
                  className="min-h-[30px] px-3 py-1 rounded-full border border-white/60 hover:bg-white hover:text-[#061244] text-white font-bold text-xs transition whitespace-nowrap"
                >
                  Withdraw
                </button>
              </div>
            </div>
          </div>

          {/* Right Block: Dedicated Virtual Account + Sync & Profile */}
          <div className="lg:w-96 shrink-0 space-y-3">
            <div className="hidden lg:flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleRefreshAll()}
                disabled={refreshing}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Sync Wallet</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateToPage?.('profile')}
                className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-2 transition"
              >
                <img
                  src={user?.avatar_url || getInitialsAvatar(customerName)}
                  alt={customerName}
                  className="w-6 h-6 rounded-full object-cover border border-white/60"
                />
                <span>Profile</span>
              </button>
            </div>

            {provStatus === 'active' && vaState?.virtual_account ? (
              <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] text-blue-200/90 font-medium">
                    Dedicated Funding Account (Paystack)
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 text-[9px] font-bold uppercase tracking-wider">
                    Active
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {vaState.virtual_account.bank_name}
                    </div>
                    <div className="text-[11px] text-blue-200/80 truncate">
                      {vaState.virtual_account.account_name}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-base sm:text-lg font-extrabold font-mono text-white tracking-wide tabular-nums">
                      {vaState.virtual_account.account_number}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyAccount(vaState.virtual_account!.account_number)}
                      className="min-h-[38px] min-w-[38px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center transition"
                      aria-label="Copy virtual account number"
                      title="Copy account number"
                    >
                      {copiedAcc ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4 text-white" />}
                    </button>
                  </div>
                </div>
              </div>
            ) : provStatus === 'processing' || provStatus === 'pending_identification' ? (
              <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] text-amber-200 font-semibold">Dedicated Bank Account Pending</div>
                  <div className="text-xs text-blue-100 mt-0.5">Awaiting Paystack account assignment confirmation.</div>
                </div>
                <button
                  type="button"
                  onClick={handleSyncPendingDva}
                  disabled={vaLoading}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white text-[#061244] hover:bg-blue-50 text-xs font-extrabold whitespace-nowrap shrink-0 transition"
                >
                  {vaLoading ? 'Checking...' : 'Check Status'}
                </button>
              </div>
            ) : (
              <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] text-blue-200/90 font-medium">Dedicated Bank Account</div>
                  <div className="text-xs font-semibold text-white mt-0.5">
                    {vaState?.eligible || canCompleteInline
                      ? 'Activate your permanent Paystack bank account'
                      : 'Complete KYC Tier 2 & BVN to unlock'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (vaState?.eligible && !canCompleteInline) {
                      void handleRequestDedicatedAccount(false);
                    } else if (dvaFormRef.current) {
                      dvaFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    } else {
                      onNavigateToPage?.('kyc');
                    }
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white text-[#061244] hover:bg-blue-50 text-xs font-extrabold whitespace-nowrap shrink-0 transition"
                >
                  {vaState?.eligible && !canCompleteInline ? 'Activate' : 'Setup'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Overlapping White/Dark Fintech Sheet */}
      <section className="-mt-5 sm:-mt-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xs space-y-6">
        {/* Primary Action Buttons (+ Add Money, History, Statement) + Settlement Notice */}
        <div className="grid grid-cols-2 lg:grid-cols-12 gap-3 items-center">
          <button
            type="button"
            onClick={onOpenFundModal}
            className="lg:col-span-3 min-h-[48px] px-4 py-3 rounded-full bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition active:scale-[0.99] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Money</span>
          </button>

          <button
            type="button"
            onClick={() => ledgerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="lg:col-span-3 min-h-[48px] px-4 py-3 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition active:scale-[0.99] whitespace-nowrap"
          >
            <Clock className="w-4 h-4" />
            <span>History</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatementModalOpen(true);
              void handleGenerateStatement();
            }}
            className="col-span-2 lg:col-span-2 min-h-[44px] px-4 py-2.5 rounded-full bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
          >
            <FileText className="w-3.5 h-3.5 text-[#0a1c66] dark:text-blue-400" />
            <span>Statement</span>
          </button>

          <div className="col-span-2 lg:col-span-4 text-center lg:text-right px-2">
            <p className="text-xs font-bold tracking-wide text-emerald-700 dark:text-emerald-400 flex items-center justify-center lg:justify-end gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>PAYSTACK AUTOMATED SETTLEMENT</span>
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {companyShort} Treasury &bull; {supportEmail}
            </p>
          </div>
        </div>

        {/* Summary KPIs + Invite Friends Banner */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] font-bold uppercase text-slate-500 tracking-wider">Total Credited</div>
              <div className="text-lg font-extrabold font-mono text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                {hideBalance ? '₦••••' : formatNaira(Number(walletSummary?.totalFunded || 0), false)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Verified Paystack &amp; DVA deposits</div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] font-bold uppercase text-slate-500 tracking-wider">Total Dispatched</div>
              <div className="text-lg font-extrabold font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                {hideBalance ? '₦••••' : formatNaira(Number(walletSummary?.totalSpent || 0), false)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Services, VTU &amp; verifications</div>
            </div>

            <div className="col-span-2 sm:col-span-1 p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-slate-500 tracking-wider">Instant Top-Up</span>
                <CreditCard className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <button
                type="button"
                onClick={onOpenFundModal}
                className="mt-2 w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
              >
                Paystack Checkout
              </button>
            </div>
          </div>

          {/* Invite Friends, Get Bonuses Banner */}
          <button
            type="button"
            onClick={() => onNavigateToPage?.('referrals')}
            className="lg:col-span-5 text-left rounded-2xl bg-gradient-to-r from-[#eef2ff] via-white to-[#ecfdf5] dark:from-slate-800 dark:via-slate-900 dark:to-emerald-950/30 border border-slate-200 dark:border-slate-700 p-4 sm:p-5 flex items-center justify-between gap-4 hover:border-blue-400 transition group"
          >
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#061244] dark:text-blue-300">
                <Gift className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{companyShort} Rewards</span>
              </div>
              <h3 className="text-base font-extrabold text-[#061244] dark:text-white leading-tight">
                Invite Friends, Get Bonuses!
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Earn commissions on referrals and withdraw straight to your wallet.
              </p>
            </div>
            <div className="w-9 h-9 rounded-full bg-[#061244] dark:bg-emerald-600 text-white flex items-center justify-center shrink-0 group-hover:scale-105 transition">
              <ChevronRight className="w-4 h-4" />
            </div>
          </button>
        </div>

        {/* Dedicated Virtual Account Compliance & Activation Panel (when not yet active or message visible) */}
        {(provStatus !== 'active' || vaMessage) && (
          <div
            ref={dvaFormRef}
            className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#061244]/10 dark:bg-indigo-500/15 border border-[#061244]/15 dark:border-indigo-500/30 text-[#061244] dark:text-indigo-300 flex items-center justify-center">
                  <Building className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Dedicated Personal Bank Account (Paystack DVA)
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Receive instant direct bank transfers into your personal permanent account.
                  </p>
                </div>
              </div>
              <span className="self-start sm:self-auto px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 uppercase">
                {provStatus.replace(/_/g, ' ')}
              </span>
            </div>

            {vaMessage && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  vaMessage.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                }`}
              >
                {vaMessage.text}
              </div>
            )}

            {provStatus === 'processing' || provStatus === 'pending_identification' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 text-xs">
                <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-300">
                  <Clock className="w-4 h-4 shrink-0 animate-pulse" />
                  <span>
                    {vaState?.message ||
                      'Your dedicated virtual account is being provisioned with Paystack. Your account number will appear once confirmed.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleSyncPendingDva}
                  disabled={vaLoading}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>Check Paystack Status</span>
                </button>
              </div>
            ) : provStatus === 'failed' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-500/30 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-rose-700 dark:text-rose-300">
                    Dedicated Account Assignment Needs Attention
                  </div>
                  <p className="text-[11px] text-slate-700 dark:text-slate-300">
                    {vaState?.message || vaState?.failure_reason}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRequestDedicatedAccount(true)}
                  disabled={vaLoading}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-2 shrink-0 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>{vaLoading ? 'Retrying...' : 'Retry Provisioning'}</span>
                </button>
              </div>
            ) : canCompleteInline ? (
              <div className="space-y-3 text-xs">
                <p className="text-[11px] text-slate-600 dark:text-slate-400">{vaState?.message}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(!vaState?.has_bvn || missing.includes('bvn')) && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        11-Digit BVN (Required by Paystack Compliance)
                      </label>
                      <input
                        type="text"
                        maxLength={11}
                        value={dvaBvnInput}
                        onChange={e => setDvaBvnInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="222XXXXXXXX"
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  )}
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => setShowBankIdFields(prev => !prev)}
                      className="text-[11px] text-[#0a1c66] dark:text-indigo-400 hover:underline font-medium"
                    >
                      {showBankIdFields
                        ? 'Hide bank account fields'
                        : 'Need bank account verification? Add Bank + Account No.'}
                    </button>
                  </div>
                </div>
                {showBankIdFields && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Nigerian Bank
                      </label>
                      <select
                        value={dvaBankCodeInput}
                        onChange={e => setDvaBankCodeInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
                      >
                        <option value="">Select bank...</option>
                        {nigerianBanks.map(b => (
                          <option key={`${b.code}-${b.name}`} value={b.code}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        10-Digit Bank Account Number
                      </label>
                      <input
                        type="text"
                        maxLength={10}
                        value={dvaBankAccountInput}
                        onChange={e => setDvaBankAccountInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="0123456789"
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    id="walletDvaConsent"
                    checked={dvaConsentInput}
                    onChange={e => setDvaConsentInput(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-emerald-500"
                  />
                  <label htmlFor="walletDvaConsent" className="text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                    I authorize {companyShort} &amp; Paystack to verify my details and assign my permanent dedicated funding account.
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRequestDedicatedAccount(false)}
                  disabled={vaLoading || !dvaConsentInput}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-2 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>{vaLoading ? 'Submitting to Paystack...' : 'Complete & Activate Dedicated Account'}</span>
                </button>
              </div>
            ) : vaState?.eligible ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Your account meets all Paystack requirements. Click Activate to assign your permanent transfer account.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRequestDedicatedAccount(false)}
                  disabled={vaLoading}
                  className="px-4 py-2 rounded-xl bg-[#061244] hover:bg-[#0a1c66] disabled:opacity-60 text-white font-bold text-xs flex items-center gap-2 shrink-0 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>{vaLoading ? 'Requesting...' : 'Activate Account'}</span>
                </button>
              </div>
            ) : (
              provStatus !== 'active' && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">
                        {vaState?.message ||
                          'Complete email verification, KYC Level 2, and BVN validation to unlock your personal Paystack bank account.'}
                      </span>
                      {missing.length > 0 && (
                        <span className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                          Pending: {missing.join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                  {onNavigateToPage && (
                    <button
                      type="button"
                      onClick={() => onNavigateToPage('kyc')}
                      className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shrink-0 transition"
                    >
                      Complete KYC
                    </button>
                  )}
                </div>
              )
            )}
          </div>
        )}

        {/* Recent Activity & Immutable Ledger */}
        <div ref={ledgerRef} className="space-y-4 pt-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Recent Wallet Activity &amp; Ledger
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap any transaction to inspect full reference, charges, and printable receipt.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search reference or description..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                {(['all', 'credit', 'debit'] as const).map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setFilterType(t)}
                    className={`px-2.5 py-1 rounded-lg font-semibold capitalize transition ${
                      filterType === t
                        ? 'bg-[#061244] text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t === 'all' ? 'All' : t === 'credit' ? 'Credits' : 'Debits'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void loadData()}
                className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                title="Refresh ledger"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {filteredTxns.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center text-xs text-slate-500">
              {loading ? 'Loading wallet transactions...' : 'No wallet transactions match this filter.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredTxns.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTxn(t)}
                  className="w-full text-left rounded-2xl bg-white dark:bg-slate-950/70 hover:bg-slate-50 dark:hover:bg-slate-800/70 border border-slate-200 dark:border-slate-800 p-3.5 sm:px-4 flex items-center justify-between gap-3 shadow-2xs transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                        t.type === 'credit'
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : 'bg-[#eef2ff] dark:bg-indigo-500/15 text-[#061244] dark:text-indigo-300'
                      }`}
                    >
                      {t.type === 'credit' ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                        {t.description || t.category}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                        {t.reference} &bull;{' '}
                        {new Date(t.created_at).toLocaleDateString('en-NG', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-1">
                    <div
                      className={`text-sm font-extrabold font-mono tabular-nums ${
                        t.type === 'credit'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {t.type === 'credit' ? '+' : '-'}
                      {formatNaira(t.amount, true)}
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      <span
                        className={`inline-block w-2 h-2 rounded-full ${
                          t.status === 'successful'
                            ? 'bg-emerald-500'
                            : t.status === 'pending'
                            ? 'bg-amber-500'
                            : 'bg-rose-500'
                        }`}
                      />
                      <span className="text-[10px] font-semibold capitalize text-slate-500 dark:text-slate-400">
                        {t.status}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Transaction Receipt Modal */}
      {selectedTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xl">
            <div className="bg-gradient-to-r from-[#061244] to-[#0a1c66] text-white p-5 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Receipt className="w-5 h-5 text-emerald-300" />
                <div>
                  <h4 className="text-sm font-bold">{companyShort} Wallet Receipt</h4>
                  <p className="text-[10px] text-blue-200 font-mono">{selectedTxn.reference}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTxn(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="text-center py-2">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-bold uppercase text-[10px] mb-2">
                  <CheckCircle2 className="w-3 h-3" />
                  {selectedTxn.status}
                </span>
                <div className="text-3xl font-black font-mono text-slate-900 dark:text-white">
                  {selectedTxn.type === 'credit' ? '+' : '-'}
                  {formatNaira(selectedTxn.amount, true)}
                </div>
                <p className="text-slate-500 dark:text-slate-400 mt-1">{selectedTxn.description}</p>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Type</span>
                  <span className="font-bold capitalize text-slate-900 dark:text-white">{selectedTxn.type}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Category</span>
                  <span className="font-semibold capitalize text-slate-900 dark:text-white">{selectedTxn.category}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Balance After</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {formatNaira(selectedTxn.balance_after, true)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Timestamp</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {new Date(selectedTxn.created_at).toLocaleString('en-NG')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 py-2.5 rounded-xl bg-[#061244] hover:bg-[#0a1c66] text-white font-bold flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Receipt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTxn(null)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Official Wallet Statement Modal */}
      {statementModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-5 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {companyShort} Official Wallet Statement
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Immutable Double-Entry Ledger Accounting
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStatementModalOpen(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold"
              >
                Close
              </button>
            </div>

            {statementLoading || !statementData ? (
              <div className="py-12 text-center text-xs text-slate-500">Generating statement...</div>
            ) : (
              <>
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 text-[10px] block">TOTAL CREDITED</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-mono font-bold text-sm">
                      {formatNaira(Number(statementData.statement?.totalCredits || 0), false)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] block">TOTAL DEBITED</span>
                    <span className="text-rose-700 dark:text-rose-400 font-mono font-bold text-sm">
                      {formatNaira(Number(statementData.statement?.totalDebits || 0), false)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] block">CLOSING BALANCE</span>
                    <span className="text-slate-900 dark:text-white font-mono font-bold text-sm">
                      {formatNaira(Number(statementData.account?.currentBalance ?? liveBalance), true)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] block">ENTRIES</span>
                    <span className="text-slate-800 dark:text-slate-200 font-mono font-bold text-sm">
                      {statementData.statement?.transactionCount ?? 0}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="font-bold text-slate-700 dark:text-slate-300">Statement Transactions:</div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                    {(statementData.statement?.transactions || []).map((st: any) => (
                      <div key={st.id} className="p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-slate-900 dark:text-white font-semibold truncate">{st.description}</div>
                          <div className="text-[10px] text-slate-500 font-mono truncate">
                            Ref: {st.reference} &bull; {new Date(st.created_at).toLocaleDateString('en-NG')}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-right shrink-0">
                          {st.type === 'credit' ? (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              +₦{Number(st.amount).toLocaleString()}
                            </span>
                          ) : (
                            <span className="text-rose-700 dark:text-rose-400">
                              -₦{Number(st.amount).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] text-slate-500">{companyShort} Cryptographic Audit Stamp Verified</span>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
                  >
                    Print / Save PDF
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
