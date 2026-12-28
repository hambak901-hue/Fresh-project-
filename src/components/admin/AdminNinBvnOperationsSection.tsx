/**
 * @file AdminNinBvnOperationsSection.tsx
 * Private Admin NIN & BVN Operations Module.
 *
 * Reuses the existing customer <NinServicesPage /> presentation layer & backend service engines
 * inside ADMIN_INTERNAL execution context (strictly debits server-resolved provider API cost from
 * the isolated Admin Operations Wallet — zero Paystack, zero customer wallet mixing).
 */

import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  Wallet,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Download,
  AlertCircle,
  BarChart2,
  Lock,
  Layers,
  Send,
  Scale,
  Sliders,
  Mail,
  Save,
} from 'lucide-react';
import {
  adminOpsApi,
  setApiExecutionContext,
  type AdminOpsWalletSummary,
  type AdminOpsPricingItem,
  type AdminOpsFundingRequest,
  type AdminOpsLedgerEntry,
  type AdminOpsAccountingReport,
  type AdminOpsMarkupSettings,
  type AdminOpsServiceMarkup,
  type AdminOpsDailyReportSettings,
  type AdminOpsDailyReportLog,
} from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { NinServicesPage } from '../customer/NinServicesPage';
import {
  AdminOpsWorkbenchProvider,
  type AdminOpsProviderWalletState,
} from '../../context/AdminOpsWorkbenchContext';

type OpsTab = 'workbench' | 'wallet' | 'approvals' | 'accounting' | 'markup_email';

function formatNgn(val: number | null | undefined): string {
  const num = Number(val ?? 0);
  return `₦${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const AdminNinBvnOperationsSection: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = String(user?.role || '').toLowerCase() === 'superadmin';

  const [tab, setTab] = useState<OpsTab>('workbench');
  const [wallet, setWallet] = useState<AdminOpsWalletSummary | null>(null);
  const [theGreenDomeWallet, setTheGreenDomeWallet] = useState<AdminOpsProviderWalletState>({
    provider_id: 'thegreendome',
    provider_name: 'TheGreenDome',
    balance: null,
    currency: 'NGN',
    reachable: false,
    status: 'loading',
    checked_at: null,
    loading: true,
    error: null,
  });
  const [ledger, setLedger] = useState<AdminOpsLedgerEntry[]>([]);
  const [pricing, setPricing] = useState<AdminOpsPricingItem[]>([]);
  const [fundingRequests, setFundingRequests] = useState<AdminOpsFundingRequest[]>([]);
  const [accounting, setAccounting] = useState<AdminOpsAccountingReport | null>(null);
  const [showCostDrawer, setShowCostDrawer] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Manual funding request form
  const [fundAmount, setFundAmount] = useState('');
  const [fundReason, setFundReason] = useState('');
  const [submittingFund, setSubmittingFund] = useState(false);

  // Super Admin approval / rejection modals
  const [approveTarget, setApproveTarget] = useState<AdminOpsFundingRequest | null>(null);
  const [approveSource, setApproveSource] = useState('');
  const [approveRef, setApproveRef] = useState('');
  const [rejectTarget, setRejectTarget] = useState<AdminOpsFundingRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [reviewing, setReviewing] = useState(false);

  // Accounting filters
  const [acctStart, setAcctStart] = useState('');
  const [acctEnd, setAcctEnd] = useState('');
  const [acctAdminId, setAcctAdminId] = useState('');
  const [acctServiceKey, setAcctServiceKey] = useState('');
  const [reqStatusFilter, setReqStatusFilter] = useState<string>('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<string>('');

  // Super Admin-only Markup & Daily Report state (never loaded or rendered for standard admins)
  const [markupSettings, setMarkupSettings] = useState<AdminOpsMarkupSettings | null>(null);
  const [markupEnabled, setMarkupEnabled] = useState(false);
  const [markupType, setMarkupType] = useState<'none' | 'fixed' | 'percentage'>('none');
  const [markupFixed, setMarkupFixed] = useState('0');
  const [markupPercent, setMarkupPercent] = useState('0');
  const [savingMarkup, setSavingMarkup] = useState(false);
  const [serviceDrafts, setServiceDrafts] = useState<Record<string, { markup_type: 'inherit' | 'none' | 'fixed' | 'percentage'; fixed_amount: string; percentage_rate: string }>>({});
  const [savingServiceKey, setSavingServiceKey] = useState<string | null>(null);

  const [reportSettings, setReportSettings] = useState<AdminOpsDailyReportSettings | null>(null);
  const [reportEnabled, setReportEnabled] = useState(false);
  const [reportEmail, setReportEmail] = useState('admin@hambaktech.com.ng');
  const [reportDate, setReportDate] = useState('');
  const [savingReport, setSavingReport] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const [reportLogs, setReportLogs] = useState<AdminOpsDailyReportLog[]>([]);

  const [contextReady, setContextReady] = useState(false);

  // Activate ADMIN_INTERNAL routing synchronously before mounting child <NinServicesPage />
  useLayoutEffect(() => {
    setApiExecutionContext('ADMIN_INTERNAL');
    setContextReady(true);
    return () => {
      setApiExecutionContext('CUSTOMER');
    };
  }, []);

  const refreshTheGreenDomeWallet = useCallback(async () => {
    setTheGreenDomeWallet(prev => ({ ...prev, loading: true }));
    try {
      const res = await adminOpsApi.getTheGreenDomeWallet();
      const w = res.wallet;
      setTheGreenDomeWallet({
        provider_id: w.provider_id || 'thegreendome',
        provider_name: w.provider_name || 'TheGreenDome',
        balance: w.balance,
        currency: w.currency || 'NGN',
        reachable: Boolean(w.reachable),
        status: w.status || (w.reachable ? 'live' : 'unavailable'),
        http_code: w.http_code ?? null,
        latency_ms: w.latency_ms ?? 0,
        checked_at: w.checked_at || null,
        error: w.error || null,
        loading: false,
      });
    } catch (e: any) {
      setTheGreenDomeWallet(prev => ({
        ...prev,
        balance: null,
        reachable: false,
        status: 'error',
        loading: false,
        error: e?.message || 'Unable to load TheGreenDome wallet balance.',
      }));
    }
  }, []);

  const loadWalletAndPricing = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wRes, pRes] = await Promise.all([
        adminOpsApi.getWalletSummary(ledgerTypeFilter || undefined),
        adminOpsApi.getPricingCatalog(),
      ]);
      setWallet(wRes.wallet);
      setLedger(wRes.ledger || []);
      setPricing(pRes.services || []);
    } catch (e: any) {
      setError(e?.message || 'Unable to load Operations Wallet.');
    } finally {
      setLoading(false);
    }
  }, [ledgerTypeFilter]);

  const refreshOpsWallet = useCallback((nextBalance?: number) => {
    if (typeof nextBalance === 'number' && Number.isFinite(nextBalance)) {
      setWallet(prev => (prev ? { ...prev, balance: nextBalance } : prev));
    }
    void loadWalletAndPricing();
  }, [loadWalletAndPricing]);

  const loadFundingRequests = useCallback(async () => {
    try {
      const res = await adminOpsApi.listFundingRequests(reqStatusFilter ? { status: reqStatusFilter } : undefined);
      setFundingRequests(res.requests || []);
    } catch (e: any) {
      setError(e?.message || 'Unable to load funding requests.');
    }
  }, [reqStatusFilter]);

  const loadAccounting = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    try {
      const res = await adminOpsApi.getAccountingReport({
        start_date: acctStart || undefined,
        end_date: acctEnd || undefined,
        admin_id: acctAdminId || undefined,
        service_key: acctServiceKey || undefined,
      });
      setAccounting({
        summary: res.summary,
        reconciliation: res.reconciliation,
        wallets: res.wallets || [],
        per_admin: res.per_admin || [],
        service_breakdown: res.service_breakdown || [],
      });
    } catch (e: any) {
      setError(e?.message || 'Unable to load operations accounting report.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, acctStart, acctEnd, acctAdminId, acctServiceKey]);

  const loadMarkupAndReport = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [mRes, rRes, lRes] = await Promise.all([
        adminOpsApi.getMarkupSettings(),
        adminOpsApi.getDailyReportSettings(),
        adminOpsApi.listDailyReportLogs(30),
      ]);
      const ms = mRes.settings;
      setMarkupSettings(ms);
      setMarkupEnabled(Boolean(ms.enabled));
      setMarkupType(ms.markup_type || 'none');
      setMarkupFixed(String(ms.fixed_amount ?? 0));
      setMarkupPercent(String(ms.percentage_rate ?? 0));
      const drafts: Record<string, { markup_type: 'inherit' | 'none' | 'fixed' | 'percentage'; fixed_amount: string; percentage_rate: string }> = {};
      (ms.service_overrides || []).forEach((ov: AdminOpsServiceMarkup) => {
        drafts[ov.service_key] = {
          markup_type: ov.markup_type,
          fixed_amount: String(ov.fixed_amount ?? 0),
          percentage_rate: String(ov.percentage_rate ?? 0),
        };
      });
      setServiceDrafts(drafts);

      const rs = rRes.settings;
      setReportSettings(rs);
      setReportEnabled(Boolean(rs.daily_report_enabled));
      setReportEmail(rs.daily_report_email || 'admin@hambaktech.com.ng');
      setReportLogs(lRes.logs || []);
    } catch (e: any) {
      setError(e?.message || 'Unable to load markup and daily report settings.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    loadWalletAndPricing();
    loadFundingRequests();
    void refreshTheGreenDomeWallet();
  }, [loadWalletAndPricing, loadFundingRequests, refreshTheGreenDomeWallet]);

  useEffect(() => {
    if (tab === 'accounting' && isSuperAdmin) {
      loadAccounting();
    } else if (tab === 'markup_email' && isSuperAdmin) {
      loadMarkupAndReport();
    }
  }, [tab, isSuperAdmin, loadAccounting, loadMarkupAndReport]);

  const handleSubmitFunding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const amt = parseFloat(fundAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid funding amount greater than ₦0.');
      return;
    }
    if (fundReason.trim().length < 5) {
      setError('Provide a clear reason (at least 5 characters) for requesting operations funding.');
      return;
    }
    setSubmittingFund(true);
    try {
      const res = await adminOpsApi.createFundingRequest({
        amount: amt,
        reason: fundReason.trim(),
        idempotency_key: `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      setSuccess(`Funding request ${res.request?.request_reference || ''} submitted as PENDING for Super Admin approval.`);
      setFundAmount('');
      setFundReason('');
      await Promise.all([loadWalletAndPricing(), loadFundingRequests()]);
    } catch (e: any) {
      setError(e?.message || 'Failed to submit funding request.');
    } finally {
      setSubmittingFund(false);
    }
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget) return;
    setError(null);
    setSuccess(null);
    if (approveSource.trim().length < 3 || approveRef.trim().length < 4) {
      setError('Confirmed funding source and funding reference/receipt number are both required.');
      return;
    }
    setReviewing(true);
    try {
      const res = await adminOpsApi.approveFundingRequest(approveTarget.id, {
        funding_source: approveSource.trim(),
        funding_reference: approveRef.trim(),
      });
      setSuccess(`Approved ${approveTarget.request_reference}. Wallet balance is now ${formatNgn(res.wallet_balance_after)}.`);
      setApproveTarget(null);
      setApproveSource('');
      setApproveRef('');
      await Promise.all([loadWalletAndPricing(), loadFundingRequests(), isSuperAdmin ? loadAccounting() : Promise.resolve()]);
    } catch (e: any) {
      setError(e?.message || 'Approval failed.');
    } finally {
      setReviewing(false);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setError(null);
    setSuccess(null);
    if (rejectReason.trim().length < 4) {
      setError('Provide a clear rejection reason (at least 4 characters).');
      return;
    }
    setReviewing(true);
    try {
      await adminOpsApi.rejectFundingRequest(rejectTarget.id, { rejection_reason: rejectReason.trim() });
      setSuccess(`Rejected funding request ${rejectTarget.request_reference}. No funds were credited.`);
      setRejectTarget(null);
      setRejectReason('');
      await Promise.all([loadWalletAndPricing(), loadFundingRequests()]);
    } catch (e: any) {
      setError(e?.message || 'Rejection failed.');
    } finally {
      setReviewing(false);
    }
  };

  const handleExport = async (kind: 'transactions' | 'funding' | 'ledger') => {
    setError(null);
    try {
      await adminOpsApi.downloadAccountingCsv(kind, {
        start_date: acctStart || undefined,
        end_date: acctEnd || undefined,
        admin_id: acctAdminId || undefined,
        service_key: acctServiceKey || undefined,
      });
    } catch (e: any) {
      setError(e?.message || 'Unable to export CSV.');
    }
  };

  const handleSaveGlobalMarkup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setError(null);
    setSuccess(null);
    setSavingMarkup(true);
    try {
      const res = await adminOpsApi.saveMarkupSettings({
        enabled: markupEnabled,
        markup_type: markupType,
        fixed_amount: Math.max(0, parseFloat(markupFixed) || 0),
        percentage_rate: Math.max(0, parseFloat(markupPercent) || 0),
      });
      setMarkupSettings(res.settings);
      setSuccess('Global markup settings saved. Historical transactions are unchanged.');
      await loadWalletAndPricing();
    } catch (err: any) {
      setError(err?.message || 'Unable to save markup settings.');
    } finally {
      setSavingMarkup(false);
    }
  };

  const handleSaveServiceOverride = async (serviceKey: string) => {
    if (!isSuperAdmin) return;
    const draft = serviceDrafts[serviceKey] || { markup_type: 'inherit', fixed_amount: '0', percentage_rate: '0' };
    setError(null);
    setSuccess(null);
    setSavingServiceKey(serviceKey);
    try {
      const res = await adminOpsApi.saveServiceMarkup(serviceKey, {
        markup_type: draft.markup_type,
        fixed_amount: Math.max(0, parseFloat(draft.fixed_amount) || 0),
        percentage_rate: Math.max(0, parseFloat(draft.percentage_rate) || 0),
        is_active: true,
      });
      setMarkupSettings(res.settings);
      setSuccess(`Saved markup override for ${serviceKey}. Historical transactions remain unchanged.`);
      await loadWalletAndPricing();
    } catch (err: any) {
      setError(err?.message || `Unable to save markup override for ${serviceKey}.`);
    } finally {
      setSavingServiceKey(null);
    }
  };

  const handleSaveDailyReportSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setError(null);
    setSuccess(null);
    setSavingReport(true);
    try {
      const res = await adminOpsApi.saveDailyReportSettings({
        daily_report_enabled: reportEnabled,
        daily_report_email: reportEmail.trim(),
      });
      setReportSettings(res.settings);
      setSuccess('Daily 10:00 PM Africa/Lagos accounting email settings saved.');
    } catch (err: any) {
      setError(err?.message || 'Unable to save daily report settings.');
    } finally {
      setSavingReport(false);
    }
  };

  const handleSendReportNow = async () => {
    if (!isSuperAdmin) return;
    setError(null);
    setSuccess(null);
    setSendingReport(true);
    try {
      const res = await adminOpsApi.sendDailyReportNow({
        ...(reportDate ? { date: reportDate } : {}),
        ...(reportEmail.trim() ? { recipient_email: reportEmail.trim() } : {}),
      });
      setSuccess(`Daily accounting report dispatched to ${res.recipient || reportEmail.trim()}.`);
      const logsRes = await adminOpsApi.listDailyReportLogs(30);
      setReportLogs(logsRes.logs || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to send daily accounting report.');
    } finally {
      setSendingReport(false);
    }
  };

  const pendingApprovalsCount = fundingRequests.filter(r => r.status === 'PENDING').length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-gradient-to-r from-emerald-950 via-slate-900 to-slate-900 p-4 sm:p-5 text-white shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
              <Lock className="h-3.5 w-3.5" />
              <span>Private Administrative Module • ADMIN_INTERNAL</span>
            </div>
            <h2 className="mt-1 text-xl font-bold tracking-tight">NIN &amp; BVN Operations</h2>
            <p className="mt-1 text-sm text-slate-300">
              Executes the exact live NIN &amp; BVN service engine billed strictly at server-verified provider API cost from your isolated Operations Wallet.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-2.5 backdrop-blur">
              <div className="text-[11px] font-medium uppercase tracking-wide text-emerald-200">
                Ops Wallet ({wallet?.wallet_code || '—'})
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-white">
                {formatNgn(wallet?.balance)}
              </div>
              <div className="text-[10px] text-slate-300">2SureVerify • Veripine • Manual</div>
            </div>
            <div className="rounded-xl border border-teal-400/35 bg-teal-950/60 px-4 py-2.5 backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] font-medium uppercase tracking-wide text-teal-200">
                  TheGreenDome Wallet
                </span>
                <button
                  type="button"
                  onClick={() => void refreshTheGreenDomeWallet()}
                  disabled={Boolean(theGreenDomeWallet.loading)}
                  className="rounded p-0.5 text-teal-200 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
                  title="Refresh live TheGreenDome balance"
                >
                  <RefreshCw className={`h-3 w-3 ${theGreenDomeWallet.loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-xl font-bold tabular-nums text-white">
                  {theGreenDomeWallet.loading
                    ? '…'
                    : theGreenDomeWallet.reachable && theGreenDomeWallet.balance !== null
                      ? formatNgn(theGreenDomeWallet.balance)
                      : 'Unavailable'}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                    theGreenDomeWallet.reachable
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'bg-rose-500/25 text-rose-200'
                  }`}
                >
                  {theGreenDomeWallet.loading ? 'Checking' : theGreenDomeWallet.reachable ? 'Live' : 'Offline'}
                </span>
              </div>
              <div className="text-[10px] text-teal-100/80">Direct debit for TheGreenDome requests</div>
            </div>
            <button
              type="button"
              onClick={() => setTab('wallet')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-400"
            >
              <Send className="h-4 w-4" />
              Request Funding
            </button>
            <button
              type="button"
              onClick={() => {
                loadWalletAndPricing();
                loadFundingRequests();
                void refreshTheGreenDomeWallet();
                if (isSuperAdmin && tab === 'accounting') loadAccounting();
                if (isSuperAdmin && tab === 'markup_email') loadMarkupAndReport();
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-3.5 py-2.5 text-sm font-medium text-white transition hover:bg-white/15"
              title="Refresh Operations Data"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Status Alerts */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-xs font-semibold underline">Dismiss</button>
        </div>
      )}
      {success && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="flex-1">{success}</span>
          <button type="button" onClick={() => setSuccess(null)} className="text-xs font-semibold underline">Dismiss</button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex gap-2 overflow-x-auto border-b border-slate-200 dark:border-slate-800 pb-2 no-scrollbar">
        {([
          { id: 'workbench', label: 'NIN & BVN Services Workbench', icon: Layers, show: true },
          { id: 'wallet', label: 'Operations Wallet & Funding', icon: Wallet, show: true },
          { id: 'approvals', label: `Funding Approvals${pendingApprovalsCount ? ` (${pendingApprovalsCount})` : ''}`, icon: ShieldCheck, show: isSuperAdmin },
          { id: 'accounting', label: 'Operations Accounting', icon: BarChart2, show: isSuperAdmin },
          { id: 'markup_email', label: 'Markup & Daily Email', icon: Sliders, show: isSuperAdmin },
        ] as const).filter(t => t.show).map(item => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex min-h-[42px] shrink-0 whitespace-nowrap items-center gap-2 rounded-lg px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold transition ${
                active ? 'bg-slate-900 text-white shadow-sm dark:bg-emerald-600 dark:text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: SERVICES WORKBENCH (Reuses live NinServicesPage in ADMIN_INTERNAL cost mode) */}
      {tab === 'workbench' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-950 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <div>
                <strong>Cost-Mode Active:</strong> All submissions from this workbench route through{' '}
                <code className="rounded bg-amber-100 dark:bg-amber-900/50 px-1 py-0.5 text-xs">/api/admin/ops/*</code>, charging only the{' '}
                <strong>{isSuperAdmin ? 'server-verified provider API cost (plus markup if enabled)' : 'authorized operations rate'}</strong> to your Admin Operations Wallet (never customer selling prices or customer wallets).
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowCostDrawer(v => !v)}
              className="shrink-0 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50"
            >
              {showCostDrawer ? 'Hide Provider Cost Table' : `View Provider Cost Table (${pricing.length})`}
            </button>
          </div>

          {showCostDrawer && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
              <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Service</th>
                    <th className="px-4 py-3">Key</th>
                    <th className="px-4 py-3">Provider</th>
                    <th className="px-4 py-3">Endpoint</th>
                    <th className="px-4 py-3 text-right">{isSuperAdmin ? 'Provider Cost' : 'Operations Rate'}</th>
                    {isSuperAdmin && <th className="px-4 py-3 text-right">Markup</th>}
                    {isSuperAdmin && <th className="px-4 py-3 text-right">Total Debit</th>}
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {pricing.map(item => (
                    <tr key={item.service_key} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                        <div>{item.name}</div>
                        {(item.subtypes?.length ?? 0) > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.subtypes?.map(st => (
                              <span
                                key={st.key}
                                className="inline-flex items-center gap-1 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                              >
                                {st.key}: {formatNgn(isSuperAdmin ? (st.wholesale_cost ?? st.provider_cost ?? 0) : (st.total_charge ?? st.price ?? st.provider_cost ?? 0))}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">{item.service_key}</td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{item.provider_name || item.provider_id}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">{item.provider_endpoint || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {item.provider_cost !== null ? formatNgn(item.provider_cost) : 'Unavailable'}
                      </td>
                      {isSuperAdmin && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {item.executable ? formatNgn(item.markup_amount ?? 0) : '—'}
                        </td>
                      )}
                      {isSuperAdmin && (
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {item.executable ? formatNgn(item.total_charge ?? item.provider_cost) : '—'}
                        </td>
                      )}
                      <td className="px-4 py-2.5">
                        {item.executable ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-400">Ready</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 dark:bg-red-950/40 px-2 py-0.5 font-semibold text-red-700 dark:text-red-300" title={item.error || ''}>
                            {item.error?.toLowerCase().includes('not support') ? 'Not Supported' : item.error?.toLowerCase().includes('not configured') ? 'Not Configured' : 'Blocked'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 sm:p-4">
            {contextReady ? (
              <AdminOpsWorkbenchProvider
                value={{
                  active: true,
                  opsBalance: Number(wallet?.balance ?? 0),
                  refreshOpsWallet,
                  theGreenDomeWallet,
                  refreshTheGreenDomeWallet,
                }}
              >
                <NinServicesPage />
              </AdminOpsWorkbenchProvider>
            ) : null}
          </div>
        </div>
      )}

      {/* TAB 2: OPERATIONS WALLET & MANUAL FUNDING REQUEST */}
      {tab === 'wallet' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Available Balance</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{formatNgn(wallet?.balance)}</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Code: {wallet?.wallet_code || '—'}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Total Approved Funding</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">{formatNgn(wallet?.total_approved_funding)}</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Super Admin verified credits</div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Total Expenditure</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">{formatNgn(wallet?.total_expenditure)}</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Refunded: {formatNgn(wallet?.total_refunded)}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Pending Funding Requests</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">{formatNgn(wallet?.pending_funding_amount)}</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{wallet?.pending_funding_count ?? 0} request(s) awaiting review</div>
            </div>
          </div>

          {/* Admin-only Direct Provider Wallet Card */}
          <div className="rounded-2xl border border-teal-200 dark:border-teal-800/60 bg-teal-50/70 dark:bg-teal-950/30 p-5 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-teal-800 dark:text-teal-300">
                    TheGreenDome Live Account Wallet (Direct Provider Debit)
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      theGreenDomeWallet.reachable
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300'
                    }`}
                  >
                    {theGreenDomeWallet.loading ? 'Checking' : theGreenDomeWallet.reachable ? 'Live' : 'Unavailable'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-teal-900/80 dark:text-teal-200/80">
                  Admin-only live balance pulled straight from TheGreenDome. Whenever <strong>TheGreenDome</strong> is selected inside NIN &amp; BVN Operations, charges are taken directly from this wallet — never from your HAMBAK Operations Wallet ({wallet?.wallet_code || 'OPS'}). If this balance is insufficient, requests are blocked.
                </p>
                {theGreenDomeWallet.error && (
                  <p className="mt-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    {theGreenDomeWallet.error}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right">
                  <div className="font-mono text-2xl font-bold tabular-nums text-teal-950 dark:text-white">
                    {theGreenDomeWallet.loading
                      ? '…'
                      : theGreenDomeWallet.reachable && theGreenDomeWallet.balance !== null
                        ? formatNgn(theGreenDomeWallet.balance)
                        : 'Unavailable'}
                  </div>
                  <div className="text-[11px] text-teal-700 dark:text-teal-300">
                    {theGreenDomeWallet.checked_at
                      ? `Checked ${new Date(theGreenDomeWallet.checked_at).toLocaleTimeString()}${theGreenDomeWallet.latency_ms ? ` • ${theGreenDomeWallet.latency_ms}ms` : ''}`
                      : 'Not checked yet'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshTheGreenDomeWallet()}
                  disabled={Boolean(theGreenDomeWallet.loading)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/40 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${theGreenDomeWallet.loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <form onSubmit={handleSubmitFunding} className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm lg:col-span-1">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Request Manual Funding</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Manual Super Admin approval only. No Paystack, no customer wallet transfers, no direct balance edits.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Amount (NGN)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={fundAmount}
                  onChange={e => setFundAmount(e.target.value)}
                  placeholder="e.g. 25000"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-500/20"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Operational Reason</label>
                <textarea
                  rows={3}
                  required
                  value={fundReason}
                  onChange={e => setFundReason(e.target.value)}
                  placeholder="Explain the NIN/BVN operational purpose for this funding request..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-500/20"
                />
              </div>
              <button
                type="submit"
                disabled={submittingFund}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-60"
              >
                <Send className="h-4 w-4" />
                {submittingFund ? 'Submitting Request...' : 'Submit Funding Request (PENDING)'}
              </button>
            </form>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm lg:col-span-2">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Immutable Operations Wallet Ledger</h3>
                <select
                  value={ledgerTypeFilter}
                  onChange={e => setLedgerTypeFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium"
                >
                  <option value="">All Entry Types</option>
                  <option value="CREDIT">Credits (Approved Funding)</option>
                  <option value="DEBIT">Debits (Service Cost)</option>
                  <option value="REFUND">Refunds</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Type</th>
                      <th className="px-3 py-2.5">Reference</th>
                      <th className="px-3 py-2.5">Description</th>
                      <th className="px-3 py-2.5 text-right">Amount</th>
                      <th className="px-3 py-2.5 text-right">Balance After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {ledger.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">No Operations Wallet ledger entries yet.</td>
                      </tr>
                    ) : ledger.map(entry => (
                      <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500 dark:text-slate-400">{entry.created_at}</td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex rounded-full px-2 py-0.5 font-semibold ${
                            entry.entry_type === 'CREDIT' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400' :
                            entry.entry_type === 'REFUND' ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300' :
                            'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                          }`}>{entry.entry_type}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-700 dark:text-slate-300">{entry.reference}</td>
                        <td className="max-w-[260px] truncate px-3 py-2.5 text-slate-700 dark:text-slate-300" title={entry.description}>{entry.description}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {entry.entry_type === 'DEBIT' ? '-' : '+'}{formatNgn(entry.amount)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatNgn(entry.balance_after)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SUPER ADMIN FUNDING APPROVALS */}
      {tab === 'approvals' && isSuperAdmin && (
        <div className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Manual Funding Approval Queue</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Super Admin verification required. Self-approval and double-approval are blocked at the database layer.
              </p>
            </div>
            <select
              value={reqStatusFilter}
              onChange={e => setReqStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium"
            >
              <option value="">All Statuses</option>
              <option value="PENDING">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Ref</th>
                  <th className="px-3 py-2.5">Admin</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-3 py-2.5">Reason</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Funding Verification</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {fundingRequests.length === 0 ? (
                  <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">No funding requests found.</td></tr>
                ) : fundingRequests.map(req => {
                  const isSelf = String(req.requested_by) === String(user?.id);
                  return (
                    <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-700 dark:text-slate-300">{req.request_reference}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{req.requester_name || req.requested_by}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{req.requester_email}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">{formatNgn(req.amount)}</td>
                      <td className="max-w-[240px] px-3 py-2.5 text-slate-700 dark:text-slate-300">{req.reason}</td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                          req.status === 'APPROVED' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400' :
                          req.status === 'REJECTED' ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300' :
                          'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                        }`}>
                          {req.status === 'PENDING' && <Clock className="h-3 w-3" />}
                          {req.status === 'APPROVED' && <CheckCircle2 className="h-3 w-3" />}
                          {req.status === 'REJECTED' && <XCircle className="h-3 w-3" />}
                          {req.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">
                        {req.status === 'APPROVED' && `${req.funding_source || ''} • ${req.funding_reference || ''}`}
                        {req.status === 'REJECTED' && (req.rejection_reason || 'Rejected')}
                        {req.status === 'PENDING' && 'Awaiting verification'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        {req.status === 'PENDING' ? (
                          isSelf ? (
                            <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">Self-review blocked</span>
                          ) : (
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => setApproveTarget(req)}
                                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectTarget(req)}
                                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
                              >
                                Reject
                              </button>
                            </div>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">{req.reviewed_at || 'Reviewed'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: SUPER ADMIN OPERATIONS ACCOUNTING */}
      {tab === 'accounting' && isSuperAdmin && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">Start Date</label>
              <input type="date" value={acctStart} onChange={e => setAcctStart(e.target.value)} className="w-full sm:w-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">End Date</label>
              <input type="date" value={acctEnd} onChange={e => setAcctEnd(e.target.value)} className="w-full sm:w-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">Admin ID</label>
              <input type="text" value={acctAdminId} onChange={e => setAcctAdminId(e.target.value)} placeholder="Filter admin..." className="w-full sm:w-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">Service Key</label>
              <input type="text" value={acctServiceKey} onChange={e => setAcctServiceKey(e.target.value)} placeholder="e.g. nin_validation" className="w-full sm:w-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500" />
            </div>
            <button type="button" onClick={loadAccounting} className="w-full sm:w-auto rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500">Apply Filters</button>
            <div className="w-full sm:w-auto sm:ml-auto flex flex-wrap gap-2">
              <button type="button" onClick={() => handleExport('transactions')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <Download className="h-3.5 w-3.5" /> Export Txns CSV
              </button>
              <button type="button" onClick={() => handleExport('funding')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <Download className="h-3.5 w-3.5" /> Export Funding CSV
              </button>
              <button type="button" onClick={() => handleExport('ledger')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <Download className="h-3.5 w-3.5" /> Export Ledger CSV
              </button>
            </div>
          </div>

          {accounting && (
            <>
              <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-4 ${
                accounting.reconciliation.balanced ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100' : 'border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 text-red-950'
              }`}>
                <div className="flex items-center gap-3">
                  <Scale className="h-5 w-5" />
                  <div>
                    <div className="text-sm font-bold">
                      Ledger Reconciliation: {accounting.reconciliation.balanced ? 'BALANCED' : `VARIANCE DETECTED (${formatNgn(accounting.reconciliation.variance)})`}
                    </div>
                    <div className="text-xs opacity-80">
                      Credits ({formatNgn(accounting.reconciliation.global_credits)}) − Debits ({formatNgn(accounting.reconciliation.global_debits)}) + Refunds ({formatNgn(accounting.reconciliation.global_refunds)}) = Expected {formatNgn(accounting.reconciliation.expected_balance)} • Actual Wallet Sum {formatNgn(accounting.reconciliation.actual_balance)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ['Funding Requests', String(accounting.summary.funding_requests_total)],
                  ['Approved Funding', `${accounting.summary.approved_funding_count} (${formatNgn(accounting.summary.approved_funding_amount)})`],
                  ['Rejected Funding', `${accounting.summary.rejected_funding_count} (${formatNgn(accounting.summary.rejected_funding_amount)})`],
                  ['Awaiting Approval', `${accounting.summary.pending_funding_count} (${formatNgn(accounting.summary.pending_funding_amount)})`],
                  ['Total Wallet Credits', formatNgn(accounting.summary.total_wallet_credits)],
                  ['Total Wallet Debits', formatNgn(accounting.summary.total_wallet_debits)],
                  ['Successful NIN Txns', String(accounting.summary.successful_nin_transactions)],
                  ['Successful BVN Txns', String(accounting.summary.successful_bvn_transactions)],
                  ['Failed Txns', String(accounting.summary.failed_transactions)],
                  ['Refunds', `${accounting.summary.refunded_transactions} (${formatNgn(accounting.summary.total_refund_amount)})`],
                  ['Actual Provider Spend', formatNgn(accounting.summary.actual_provider_expenditure)],
                  ['Gross Provider Costs', formatNgn(accounting.summary.gross_provider_costs ?? 0)],
                  ['Company Markup (Gross)', formatNgn(accounting.summary.total_company_markup ?? 0)],
                  ['Markup Refunded', formatNgn(accounting.summary.total_markup_refunded ?? 0)],
                  ['Realized Profit (Net)', formatNgn(accounting.summary.realized_company_profit ?? 0)],
                  ['TheGreenDome Direct Spend', formatNgn(accounting.summary.thegreendome_direct_spend ?? 0)],
                  ['Total Wallet Balances', formatNgn(accounting.summary.current_total_wallet_balance)],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className={`rounded-xl border p-4 shadow-sm ${
                      label === 'Realized Profit (Net)' ? 'border-emerald-300 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/40' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
                    <div className={`mt-1 font-mono text-lg font-bold tabular-nums ${label === 'Realized Profit (Net)' ? 'text-emerald-800 dark:text-emerald-300' : 'text-slate-900 dark:text-slate-100'}`}>{value}</div>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
                <h3 className="mb-3 text-base font-bold text-slate-900 dark:text-slate-100">Service Breakdown (Provider Cost vs Company Profit)</h3>
                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">Service</th>
                      <th className="px-3 py-2.5">Provider</th>
                      <th className="px-3 py-2.5 text-right">Txns</th>
                      <th className="px-3 py-2.5 text-right">Failed/Rfd</th>
                      <th className="px-3 py-2.5 text-right">Provider Cost</th>
                      <th className="px-3 py-2.5 text-right">Markup</th>
                      <th className="px-3 py-2.5 text-right">Debited</th>
                      <th className="px-3 py-2.5 text-right">Refunded</th>
                      <th className="px-3 py-2.5 text-right">Realized Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {(!accounting.service_breakdown || accounting.service_breakdown.length === 0) ? (
                      <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">No service transactions recorded in this period.</td></tr>
                    ) : accounting.service_breakdown.map(row => (
                      <tr key={`${row.service_key}-${row.provider_id}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{row.service_name}</div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{row.service_key}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-400">{row.provider_id}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.tx_count}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.failed_or_refunded}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.provider_costs)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.company_markup)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.wallet_debited)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.refund_total)}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{formatNgn(row.realized_profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
                <h3 className="mb-3 text-base font-bold text-slate-900 dark:text-slate-100">Individual Administrator Activity</h3>
                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">Administrator</th>
                      <th className="px-3 py-2.5">Role</th>
                      <th className="px-3 py-2.5">Wallet Code</th>
                      <th className="px-3 py-2.5 text-right">Balance</th>
                      <th className="px-3 py-2.5 text-right">Funded</th>
                      <th className="px-3 py-2.5 text-right">Spent</th>
                      <th className="px-3 py-2.5 text-right">Refunded</th>
                      <th className="px-3 py-2.5 text-right">Realized Profit</th>
                      <th className="px-3 py-2.5 text-right">Txns</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {accounting.per_admin.length === 0 ? (
                      <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">No administrator activity recorded yet.</td></tr>
                    ) : accounting.per_admin.map((row: any) => (
                      <tr key={row.user_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{row.full_name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{row.email}</div>
                        </td>
                        <td className="px-3 py-2.5 uppercase text-slate-600 dark:text-slate-400">{row.role}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-300">{row.wallet_code}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums">{formatNgn(row.balance)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.total_approved_funding)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.total_expenditure)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatNgn(row.total_refunded)}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{formatNgn(row.realized_profit ?? 0)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.completed_count}/{row.tx_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: SUPER ADMIN CONFIDENTIAL — MARKUP SETTINGS & DAILY 10 PM EMAIL */}
      {tab === 'markup_email' && isSuperAdmin && (
        <div className="space-y-6">
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-700 bg-slate-900 dark:border-slate-700 dark:bg-slate-950 px-4 py-3 text-xs text-slate-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <strong className="text-white">Super Admin Confidential:</strong> Markup rules, company profit totals, and daily accounting emails are strictly restricted to Super Admin accounts. Standard administrators receive HTTP 403 and never see these settings or profit figures.
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Global Markup Settings */}
            <form onSubmit={handleSaveGlobalMarkup} className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                    <Sliders className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                    Operations Markup Settings
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Disabled by default. When enabled, new Admin Ops transactions deduct <strong className="text-slate-700 dark:text-slate-300">provider cost + markup</strong> and log markup separately as company profit.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={markupEnabled}
                    onChange={e => setMarkupEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-emerald-600 dark:text-emerald-400 focus:ring-emerald-500"
                  />
                  {markupEnabled ? 'Enabled' : 'Disabled'}
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Global Mode</label>
                  <select
                    value={markupType}
                    onChange={e => setMarkupType(e.target.value as 'none' | 'fixed' | 'percentage')}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-sm"
                  >
                    <option value="none">None (0 Markup)</option>
                    <option value="fixed">Fixed Amount (NGN)</option>
                    <option value="percentage">Percentage (%)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Fixed Amount (₦)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={markupFixed}
                    onChange={e => setMarkupFixed(e.target.value)}
                    disabled={markupType !== 'fixed'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Percentage Rate (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    step="0.01"
                    value={markupPercent}
                    onChange={e => setMarkupPercent(e.target.value)}
                    disabled={markupType !== 'percentage'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                Historical pricing preservation is enforced: updating markup settings applies only to future transactions and never alters past records.
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Last updated: {markupSettings?.updated_at || 'Default (disabled)'}
                </span>
                <button
                  type="submit"
                  disabled={savingMarkup}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingMarkup ? 'Saving...' : 'Save Markup Settings'}
                </button>
              </div>
            </form>

            {/* Automated Daily 10:00 PM Africa/Lagos Email */}
            <form onSubmit={handleSaveDailyReportSettings} className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
                    <Mail className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                    Automated Daily Accounting Email
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Scheduled daily at <strong className="text-slate-700 dark:text-slate-300">10:00 PM Africa/Lagos (WAT)</strong> / 21:00 UTC with strict duplicate-report protection.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={reportEnabled}
                    onChange={e => setReportEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-emerald-600 dark:text-emerald-400 focus:ring-emerald-500"
                  />
                  {reportEnabled ? 'Enabled' : 'Disabled'}
                </label>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Recipient Email Address</label>
                <input
                  type="email"
                  required
                  value={reportEmail}
                  onChange={e => setReportEmail(e.target.value)}
                  placeholder="admin@hambaktech.com.ng"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">Manual Report Date (Optional)</label>
                  <input
                    type="date"
                    value={reportDate}
                    onChange={e => setReportDate(e.target.value)}
                    className="w-full sm:w-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSendReportNow}
                  disabled={sendingReport}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  {sendingReport ? 'Sending...' : 'Send Report Now'}
                </button>
                <button
                  type="submit"
                  disabled={savingReport}
                  className="sm:ml-auto inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingReport ? 'Saving...' : 'Save Email Settings'}
                </button>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Timezone: {reportSettings?.daily_report_timezone || 'Africa/Lagos'} • Send Time: {reportSettings?.daily_report_time || '22:00'} WAT • Cron: <span className="font-mono">0 21 * * *</span> (UTC)
              </div>
            </form>
          </div>

          {/* Per-Service Custom Markup Overrides */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
            <h3 className="mb-1 text-base font-bold text-slate-900 dark:text-slate-100">Custom Per-Service Markup Overrides</h3>
            <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
              Override the global markup rule for individual NIN &amp; BVN services. Use <strong>inherit</strong> to follow the global setting (only active when global markup is enabled).
            </p>
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Service</th>
                  <th className="px-3 py-2.5 text-right">Base Cost</th>
                  <th className="px-3 py-2.5">Override Rule</th>
                  <th className="px-3 py-2.5">Fixed (₦)</th>
                  <th className="px-3 py-2.5">Percent (%)</th>
                  <th className="px-3 py-2.5 text-right">Live Markup</th>
                  <th className="px-3 py-2.5 text-right">Live Debit</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {pricing.map(item => {
                  const draft = serviceDrafts[item.service_key] || { markup_type: 'inherit', fixed_amount: '0', percentage_rate: '0' };
                  return (
                    <tr key={item.service_key} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{item.service_key} • {item.provider_id}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {item.executable ? formatNgn(item.base_provider_cost ?? item.provider_cost) : 'Blocked'}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={draft.markup_type}
                          onChange={e => setServiceDrafts(prev => ({ ...prev, [item.service_key]: { ...draft, markup_type: e.target.value as any } }))}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs"
                        >
                          <option value="inherit">Inherit Global</option>
                          <option value="none">None (0)</option>
                          <option value="fixed">Fixed (₦)</option>
                          <option value="percentage">Percent (%)</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={draft.fixed_amount}
                          disabled={draft.markup_type !== 'fixed'}
                          onChange={e => setServiceDrafts(prev => ({ ...prev, [item.service_key]: { ...draft, fixed_amount: e.target.value } }))}
                          className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2 py-1 font-mono text-xs tabular-nums disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min="0"
                          max="500"
                          step="0.01"
                          value={draft.percentage_rate}
                          disabled={draft.markup_type !== 'percentage'}
                          onChange={e => setServiceDrafts(prev => ({ ...prev, [item.service_key]: { ...draft, percentage_rate: e.target.value } }))}
                          className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2 py-1 font-mono text-xs tabular-nums disabled:bg-slate-100 dark:disabled:bg-slate-800/60"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {item.executable ? formatNgn(item.markup_amount ?? 0) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {item.executable ? formatNgn(item.total_charge ?? item.provider_cost) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          disabled={savingServiceKey === item.service_key}
                          onClick={() => handleSaveServiceOverride(item.service_key)}
                          className="rounded-lg bg-slate-900 dark:bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-50"
                        >
                          {savingServiceKey === item.service_key ? 'Saving...' : 'Save'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Daily Report Delivery Logs */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
            <h3 className="mb-3 text-base font-bold text-slate-900 dark:text-slate-100">Daily Accounting Email Delivery Logs</h3>
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Report Date</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Recipient</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Sent / Created At</th>
                  <th className="px-3 py-2.5">Notes / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {reportLogs.length === 0 ? (
                  <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">No daily accounting emails have been logged yet.</td></tr>
                ) : reportLogs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-800 dark:text-slate-200">{log.report_date}</td>
                    <td className="px-3 py-2.5 uppercase text-slate-600 dark:text-slate-400">{log.trigger_source}</td>
                    <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">{log.recipient_email}</td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex rounded-full px-2 py-0.5 font-semibold uppercase ${
                        log.status === 'sent' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400' :
                        log.status === 'skipped' ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300' :
                        'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                      }`}>{log.status}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-500 dark:text-slate-400">{log.sent_at || log.created_at}</td>
                    <td className="max-w-[260px] truncate px-3 py-2.5 text-slate-600 dark:text-slate-400" title={log.error_message || log.subject}>{log.error_message || log.report_key}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Approve Modal */}
      {approveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleApprove} className="w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Approve &amp; Verify Funding</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Request <strong>{approveTarget.request_reference}</strong> for <strong>{formatNgn(approveTarget.amount)}</strong> requested by {approveTarget.requester_name}. Confirm the actual external funding source and reference before crediting.
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Confirmed Funding Source</label>
              <input type="text" required value={approveSource} onChange={e => setApproveSource(e.target.value)} placeholder="e.g. GTBank Treasury Transfer" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Funding Reference / Receipt No.</label>
              <input type="text" required value={approveRef} onChange={e => setApproveRef(e.target.value)} placeholder="e.g. GTB-20261213-88412" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 text-sm font-mono" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setApproveTarget(null)} className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300">Cancel</button>
              <button type="submit" disabled={reviewing} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60">
                {reviewing ? 'Crediting...' : 'Confirm & Credit Once'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reject Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleReject} className="w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Reject Funding Request</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Request <strong>{rejectTarget.request_reference}</strong> ({formatNgn(rejectTarget.amount)}). Rejection is permanent and no funds will be credited.
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Rejection Reason</label>
              <textarea rows={3} required value={rejectReason} onChange={e => setRejectReason(e.target.value)} placeholder="State clearly why this funding request is rejected..." className="w-full rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2.5 text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRejectTarget(null)} className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300">Cancel</button>
              <button type="submit" disabled={reviewing} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-60">
                {reviewing ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
