import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Wallet,
  Activity,
  AlertCircle,
  AlertTriangle,
  Shield,
  Server,
  RefreshCw,
  ChevronRight,
  ChevronDown,
  Loader2,
  ShieldCheck,
  Printer,
  LifeBuoy,
  Store,
  Scale,
  Landmark,
  BarChart3,
  Bot,
  FileText,
  ArrowUpRight,
  Info,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api, getStoredToken } from '../../lib/api';
import { isConsoleRole } from '../../lib/roles';
import type { AdminOverviewData, AdminAnalyticsPoint } from '../../types';

interface AdminOverviewProps {
  onNavigateToTab: (tab: string) => void;
}

type RangeKey = 'daily' | 'weekly' | 'monthly';

function formatNgn(val: number, opts?: { signed?: boolean; decimals?: number }): string {
  const num = Number.isFinite(val) ? val : 0;
  const decimals = opts?.decimals ?? (Math.abs(num) < 100000 ? 2 : 0);
  const abs = Math.abs(num).toLocaleString('en-NG', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (num < 0) return `-₦${abs}`;
  if (opts?.signed && num > 0) return `+₦${abs}`;
  return `₦${abs}`;
}

function formatCompactNgn(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}₦${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}₦${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${sign}₦${Math.round(abs)}`;
}

function severityClass(sev: string): string {
  const s = (sev || '').toLowerCase();
  if (s === 'critical') return 'text-rose-700 dark:text-rose-400';
  if (s === 'high') return 'text-amber-700 dark:text-amber-400';
  return 'text-slate-600 dark:text-slate-400';
}

function AccordionSection({
  title,
  meta,
  icon: Icon,
  isOpen,
  onToggle,
  action,
  children,
}: {
  title: string;
  meta?: string;
  icon: React.ComponentType<{ className?: string }>;
  isOpen: boolean;
  onToggle: () => void;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
        <button
          type="button"
          onClick={onToggle}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          aria-expanded={isOpen}
        >
          <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">{title}</span>
          {meta && (
            <span className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:inline tabular-nums">
              · {meta}
            </span>
          )}
        </button>
        <div className="flex items-center gap-3 shrink-0">
          {action}
          <button
            type="button"
            onClick={onToggle}
            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            aria-label={isOpen ? `Collapse ${title}` : `Expand ${title}`}
          >
            <ChevronDown className={`w-4 h-4 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
      {isOpen && (
        <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-4">
          {children}
        </div>
      )}
    </section>
  );
}

function FinancialBarChart({
  points,
  hoveredIdx,
  onHover,
}: {
  points: AdminAnalyticsPoint[];
  hoveredIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const maxVal = useMemo(() => {
    let m = 1000;
    for (const p of points) {
      m = Math.max(m, p.revenue, p.cost, p.funding);
    }
    return m * 1.12;
  }, [points]);

  const W = 680;
  const H = 200;
  const padL = 52;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const slotW = points.length > 0 ? chartW / points.length : chartW;
  const barW = Math.max(4, Math.min(18, slotW * 0.34));
  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  const activePoint = hoveredIdx !== null && points[hoveredIdx] ? points[hoveredIdx] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 dark:bg-emerald-500 inline-block" />
            Revenue
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-slate-400 dark:bg-slate-600 inline-block" />
            Cost
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" />
            Wallet funding
          </span>
        </div>
        {activePoint ? (
          <div className="font-mono text-[11px] text-slate-700 dark:text-slate-200 tabular-nums">
            <span className="font-semibold">{activePoint.label}</span>
            {' · '}Rev {formatNgn(activePoint.revenue, { decimals: 0 })}
            {' · '}Cost {formatNgn(activePoint.cost, { decimals: 0 })}
            {' · '}Margin{' '}
            <span className={activePoint.margin >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
              {formatNgn(activePoint.margin, { signed: true, decimals: 0 })}
            </span>
          </div>
        ) : (
          <span>Hover a period for exact figures</span>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-48 min-w-[440px]" role="img" aria-label="Platform revenue, cost, and wallet funding chart">
          {yTicks.map((t) => {
            const y = padT + chartH - t * chartH;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeWidth="1"
                  strokeDasharray={t === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                >
                  {formatCompactNgn(t * maxVal)}
                </text>
              </g>
            );
          })}

          {points.map((p, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const revH = Math.max(0, (p.revenue / maxVal) * chartH);
            const costH = Math.max(0, (p.cost / maxVal) * chartH);
            const fundH = Math.max(0, (p.funding / maxVal) * chartH);
            const isHovered = hoveredIdx === idx;
            const showLabel = points.length <= 8 || idx % 2 === 0 || idx === points.length - 1;
            return (
              <g
                key={p.key}
                onMouseEnter={() => onHover(idx)}
                onMouseLeave={() => onHover(null)}
                onClick={() => onHover(idx)}
                className="cursor-pointer"
              >
                <rect
                  x={padL + idx * slotW}
                  y={padT}
                  width={slotW}
                  height={chartH}
                  className={isHovered ? 'fill-slate-100/80 dark:fill-slate-800/60' : 'fill-transparent'}
                />
                <rect
                  x={cx - barW * 1.15}
                  y={padT + chartH - revH}
                  width={barW * 0.72}
                  height={revH}
                  rx="2"
                  className="fill-emerald-600 dark:fill-emerald-500"
                />
                <rect
                  x={cx - barW * 0.36}
                  y={padT + chartH - costH}
                  width={barW * 0.72}
                  height={costH}
                  rx="2"
                  className="fill-slate-400 dark:fill-slate-600"
                />
                <rect
                  x={cx + barW * 0.43}
                  y={padT + chartH - fundH}
                  width={barW * 0.65}
                  height={fundH}
                  rx="2"
                  className="fill-sky-500/85"
                />
                {showLabel && (
                  <text
                    x={cx}
                    y={H - 8}
                    textAnchor="middle"
                    className={`text-[10px] ${isHovered ? 'fill-slate-900 dark:fill-white font-semibold' : 'fill-slate-500 dark:fill-slate-400'}`}
                  >
                    {p.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function ActivityMiniChart({ points }: { points: AdminAnalyticsPoint[] }) {
  const maxTx = useMemo(() => Math.max(1, ...points.map((p) => p.tx_count)), [points]);
  const totalTx = useMemo(() => points.reduce((s, p) => s + p.tx_count, 0), [points]);
  const totalSignups = useMemo(() => points.reduce((s, p) => s + p.new_customers, 0), [points]);

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-1.5 h-28 pt-2">
        {points.map((p) => {
          const pct = Math.max(4, Math.round((p.tx_count / maxTx) * 100));
          return (
            <div key={p.key} className="flex-1 flex flex-col items-center justify-end h-full group relative">
              <div
                title={`${p.label}: ${p.tx_count} transactions, ${p.new_customers} new customers`}
                className="w-full max-w-[26px] rounded-t bg-indigo-500/80 dark:bg-indigo-400/80 group-hover:bg-indigo-600 dark:group-hover:bg-indigo-300 transition-colors"
                style={{ height: `${p.tx_count > 0 ? pct : 3}%`, opacity: p.tx_count > 0 ? 1 : 0.25 }}
              />
            </div>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
        <div>
          <div className="text-slate-500 dark:text-slate-400">Period transactions</div>
          <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">{totalTx.toLocaleString()}</div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">New customers</div>
          <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">{totalSignups.toLocaleString()}</div>
        </div>
      </div>
    </div>
  );
}

export function AdminOverview({ onNavigateToTab }: AdminOverviewProps) {
  const { user } = useAuth();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>('daily');
  const [hoveredBar, setHoveredBar] = useState<number | null>(null);

  // Compact accordions — keep overview concise on initial load
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    desks: false,
    verticals: false,
    dva: false,
    printing: false,
    registrations: false,
  });

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const fetchOverview = async () => {
    if (!user || !isConsoleRole(user.role)) {
      setLoading(false);
      setError('Internal console authentication token required to view console telemetry.');
      return;
    }

    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      setError('Administrator authentication token required to view enterprise telemetry.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminOverview();
      setData(res);
    } catch (e: any) {
      setError(e?.message || 'Failed to load admin overview metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOverview();
  }, [user]);

  const seriesPoints = useMemo(() => {
    const s = data?.analytics_series;
    if (!s) return [];
    return s[range] || s.daily || [];
  }, [data, range]);

  const activeProvidersCount = useMemo(() => {
    const list = (data as any)?.providers || [];
    if (Array.isArray(list) && list.length > 0) {
      return list.filter((p: any) => p.is_active === 1 || p.is_active === true).length;
    }
    return 0;
  }, [data]);

  if (loading && !data) {
    return (
      <div className="p-8 space-y-4">
        <div className="h-8 w-64 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-8 max-w-xl mx-auto my-12 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 rounded-xl text-center space-y-4">
        <div className="w-11 h-11 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center mx-auto">
          <AlertCircle className="w-5 h-5" />
        </div>
        <h3 className="text-base font-semibold text-slate-900 dark:text-white">Administrator Access Required</h3>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{error}</p>
        <div className="pt-1 flex justify-center">
          <button
            onClick={fetchOverview}
            className="px-4 py-2 bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold rounded-lg flex items-center gap-2 transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry connection</span>
          </button>
        </div>
      </div>
    );
  }

  const metrics: any = data?.metrics || {};
  const walletFloat = Number(metrics.totalWalletBalances ?? metrics.total_wallet_balances ?? 0);
  const serviceSales = Number(metrics.completed_service_revenue ?? metrics.totalServiceSales ?? metrics.total_service_sales ?? 0);
  const walletTxSales = Number(metrics.wallet_tx_service_sales ?? 0);
  const providerCost = Number(metrics.providerExpenditure ?? metrics.provider_expenditure ?? 0);
  const extCost = Number(metrics.external_provider_cost ?? 0);
  const intCost = Number(metrics.internal_fulfilment_cost ?? 0);
  const netMargin = Number(metrics.grossProfit ?? metrics.gross_profit ?? 0);
  const marginPct = serviceSales > 0 ? ((netMargin / serviceSales) * 100) : 0;
  const reconNote: string | null = metrics.reconciliation_note || null;
  const totalCustomers = Number(metrics.totalCustomers ?? metrics.total_customers ?? 0);
  const activeCustomers = Number(metrics.activeCustomers ?? metrics.active_customers ?? 0);
  const suspendedCustomers = Number(metrics.suspendedCustomers ?? metrics.suspended_customers ?? 0);
  const pendingKyc = Number(metrics.pendingKycCount ?? metrics.pending_kyc_count ?? 0);
  const succTx = Number(metrics.successfulTransactions ?? metrics.successful_transactions ?? 0);
  const pendTx = Number(metrics.pendingTransactions ?? metrics.pending_transactions ?? 0);
  const failTx = Number(metrics.failedTransactions ?? metrics.failed_transactions ?? 0);
  const pendingFundingsCount = Number(metrics.pendingFundingApprovals ?? metrics.pending_funding_approvals ?? 0);

  const hacos = data?.hacos_summary;
  const alertsPreview = data?.open_alerts_preview || [];
  const providersList: any[] = (data as any)?.providers || [];
  const dva = data?.paystack_dva_summary || data?.paystackDvaSummary || null;
  const printing = data?.printing_summary || data?.printingSummary || null;
  const verticals = data?.vertical_breakdown || null;
  const registrations: any[] = data?.recentRegistrations || (data as any)?.recent_registrations || [];

  const updatedDateLabel = data?.generated_at
    ? new Date(data.generated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  const deskLinks = [
    { id: 'customers', label: 'Customer Accounts', desc: 'Profiles, tiers & wallets', icon: Users },
    { id: 'wallet', label: 'Wallet & Funding', desc: `${pendingFundingsCount} pending approvals`, icon: Wallet },
    { id: 'kyc', label: 'KYC Review', desc: `${pendingKyc} awaiting review`, icon: ShieldCheck },
    { id: 'pos', label: 'Physical Counter', desc: 'Walk-in POS & receipts', icon: Store },
    { id: 'accounting_recon', label: 'Reconciliation', desc: 'Cash / POS / Bank recon', icon: Scale },
    { id: 'support', label: 'Support Centre', desc: 'Customer help tickets', icon: LifeBuoy },
    { id: 'staff', label: 'Staff & Roles', desc: 'Appointments & scopes', icon: Shield },
    { id: 'reports', label: 'Reports & Analytics', desc: '12 reports + global activity', icon: FileText },
  ];

  return (
    <div className="space-y-5 max-w-[1440px]">
      {/* Executive Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Executive Command Centre
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            HAMBAK TECH &amp; SERVICES · Live ·{' '}
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">Operational</span>
            {' · '}
            {updatedDateLabel}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
            {(['daily', 'weekly', 'monthly'] as RangeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setRange(key);
                  setHoveredBar(null);
                }}
                className={`px-2.5 py-1 rounded-md capitalize font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  range === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {key}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={fetchOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh telemetry</span>
          </button>
        </div>
      </div>

      {/* 4 Primary Financial KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Customer wallet float</span>
            <Wallet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2 tabular-nums tracking-tight">
            {formatNgn(walletFloat)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            Customer liability · {pendingFundingsCount} pending deposit{pendingFundingsCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Service sales</span>
            <BarChart3 className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2 tabular-nums tracking-tight">
            {formatNgn(serviceSales)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            Completed orders{walletTxSales > 0 ? ` · ${formatCompactNgn(walletTxSales)} wallet debits` : ''}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Provider costs</span>
            <Server className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2 tabular-nums tracking-tight">
            {formatNgn(providerCost)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {formatCompactNgn(extCost)} external · {formatCompactNgn(intCost)} internal
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Net platform margin</span>
            <Activity className={`w-4 h-4 ${netMargin >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`} />
          </div>
          <div className={`text-2xl font-bold mt-2 tabular-nums tracking-tight ${netMargin >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
            {formatNgn(netMargin, { signed: true })}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {netMargin >= 0
              ? `${marginPct.toFixed(1)}% gross margin on completed orders`
              : 'Requires reconciliation'}
          </div>
        </div>
      </div>

      {/* Transparent Financial Reconciliation Note (when applicable) */}
      {reconNote && (
        <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/5 text-xs text-amber-900 dark:text-amber-200">
          <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <span className="font-semibold">Reconciliation disclosure: </span>
            {reconNote}
          </div>
        </div>
      )}

      {/* Analytics Row: Financial Performance Chart + Customer & Transaction Velocity */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Platform financial performance</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Completed order revenue, wholesale/internal cost, and wallet funding ({range})
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateToTab('reports')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Full reports
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {seriesPoints.length > 0 ? (
            <FinancialBarChart points={seriesPoints} hoveredIdx={hoveredBar} onHover={setHoveredBar} />
          ) : (
            <div className="h-44 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              No chart telemetry available for this role scope.
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Platform operations &amp; velocity</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Transaction count ({range}) and account totals</p>
          </div>

          {seriesPoints.length > 0 && <ActivityMiniChart points={seriesPoints} />}

          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Customers</span>
              <span className="font-semibold text-slate-900 dark:text-white tabular-nums">{totalCustomers}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Active / Susp</span>
              <span className="font-semibold text-slate-900 dark:text-white tabular-nums">{activeCustomers}/{suspendedCustomers}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Pending KYC</span>
              <span className={`font-semibold tabular-nums ${pendingKyc > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'}`}>{pendingKyc}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Active gateways</span>
              <span className="font-semibold text-slate-900 dark:text-white tabular-nums">{activeProvidersCount}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Successful tx</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{succTx}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Pend / Fail tx</span>
              <span className={`font-semibold tabular-nums ${(pendTx + failTx) > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}`}>{pendTx}/{failTx}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Operational Intelligence Row: HACOS Executive Summary + Provider Health */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">HACOS &amp; operational alerts</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigateToTab('hacos_command_centre')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Command centre
            </button>
          </div>

          {hacos && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Workforce</div>
                <div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {hacos.active_ai_staff} AI · {hacos.active_departments} depts
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Open alerts</div>
                <div className={`font-semibold tabular-nums mt-0.5 ${hacos.open_alerts > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {hacos.open_alerts}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">CEO approvals</div>
                <div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                  {hacos.pending_approvals} pending
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">External LLM</div>
                <div className={`font-semibold mt-0.5 ${hacos.llm_providers_funded ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>
                  {hacos.llm_providers_funded ? 'Online' : 'Unfunded'}
                </div>
              </div>
            </div>
          )}

          {alertsPreview.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto pr-1">
              {alertsPreview.map((al) => (
                <div key={al.alert_code} className="py-2 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="text-slate-800 dark:text-slate-200 font-medium truncate">{al.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                      {al.department_code} · {al.alert_code}
                    </div>
                  </div>
                  <span className={`text-[11px] font-semibold uppercase whitespace-nowrap shrink-0 ${severityClass(al.severity)}`}>
                    {al.severity}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              No open executive alerts right now.
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Server className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">Provider health</h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
              {activeProvidersCount} active
            </span>
          </div>

          {providersList.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <th className="py-1.5 font-medium">Gateway</th>
                    <th className="py-1.5 font-medium">Category</th>
                    <th className="py-1.5 font-medium text-right">Status</th>
                    <th className="py-1.5 font-medium text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {providersList.map((p: any) => {
                    const active = p.is_active === 1 || p.is_active === true;
                    const pingOk = (p.last_ping_status || '').toLowerCase() === 'operational';
                    const isInternal = (p.provider_type || '').toLowerCase() === 'internal';
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2 pr-2 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {p.name}
                          {p.is_default ? <span className="text-[10px] text-slate-400 ml-1.5">Primary</span> : null}
                        </td>
                        <td className="py-2 pr-2 text-slate-500 dark:text-slate-400 capitalize">{p.provider_type || '—'}</td>
                        <td className={`py-2 pr-2 text-right font-medium whitespace-nowrap ${
                          !active
                            ? 'text-slate-400'
                            : isInternal || pingOk
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}>
                          {!active ? 'Disabled' : isInternal ? 'Internal active' : (p.last_ping_status || 'Configured')}
                        </td>
                        <td className="py-2 text-right font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {p.last_ping_latency ? `${p.last_ping_latency}ms` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              Provider telemetry is hidden for this role scope.
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Detail Sections */}
      <div className="space-y-2.5">
        <AccordionSection
          title="Quick Desk Access"
          meta="8 operational desks"
          icon={Shield}
          isOpen={openSections.desks}
          onToggle={() => toggleSection('desks')}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {deskLinks.map((desk) => {
              const Icon = desk.icon;
              return (
                <button
                  key={desk.id}
                  type="button"
                  onClick={() => onNavigateToTab(desk.id)}
                  className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left transition cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white truncate">
                      <Icon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span className="truncate">{desk.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{desk.desc}</div>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>
              );
            })}
          </div>
        </AccordionSection>

        {verticals && (
          <AccordionSection
            title="Business Verticals Breakdown"
            meta="Printing · NECO · Academy · Store"
            icon={BarChart3}
            isOpen={openSections.verticals}
            onToggle={() => toggleSection('verticals')}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                { key: 'printing', label: 'Printing Hub', info: verticals.printing },
                { key: 'neco', label: 'NECO Registrations', info: verticals.neco },
                { key: 'academy', label: 'Academy (HTDA)', info: verticals.academy },
                { key: 'store', label: 'Hardware Store', info: verticals.store },
              ].map(({ key, label, info }) => (
                <div key={key} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white">{label}</div>
                  <div className="flex justify-between text-slate-500 dark:text-slate-400">
                    <span>Realized revenue</span>
                    <span className="font-mono text-slate-900 dark:text-white tabular-nums">{formatNgn(info?.revenue || 0)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500 dark:text-slate-400">
                    <span>Realized cost</span>
                    <span className="font-mono text-slate-900 dark:text-white tabular-nums">{formatNgn(info?.cost || 0)}</span>
                  </div>
                  <div className="flex justify-between font-medium pt-1 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-slate-600 dark:text-slate-300">Net</span>
                    <span className={`font-mono tabular-nums ${(info?.profit || 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {formatNgn(info?.profit || 0, { signed: true })}
                    </span>
                  </div>
                  {info && 'unpaid_quote_cost' in info && Number(info.unpaid_quote_cost || 0) > 0 && (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400 pt-1">
                      Excludes {formatNgn(Number(info.unpaid_quote_cost))} unpaid quote est. cost
                    </div>
                  )}
                  {info && 'note' in info && typeof info.note === 'string' && info.note.length > 0 && (
                    <div className="text-[11px] text-slate-400 pt-1">{info.note}</div>
                  )}
                </div>
              ))}
            </div>
          </AccordionSection>
        )}

        {dva && (
          <AccordionSection
            title="Paystack Virtual Account Management (DVA)"
            meta={`${dva.active_accounts} active · ${formatNgn(dva.gross_deposits)} gross`}
            icon={Landmark}
            isOpen={openSections.dva}
            onToggle={() => toggleSection('dva')}
            action={
              <button
                type="button"
                onClick={() => onNavigateToTab('paystack_dva')}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap cursor-pointer"
              >
                Open DVA console
              </button>
            }
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <div><div className="text-slate-500">Eligible</div><div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">{dva.eligible_customers}</div></div>
              <div><div className="text-slate-500">Active accounts</div><div className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">{dva.active_accounts}</div></div>
              <div><div className="text-slate-500">Pending / Failed</div><div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">{dva.pending_accounts} / {dva.failed_accounts}</div></div>
              <div><div className="text-slate-500">Deposits</div><div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">{dva.successful_deposits}</div></div>
              <div><div className="text-slate-500">Gross / Fees</div><div className="font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">{formatCompactNgn(dva.gross_deposits)} / {formatCompactNgn(dva.total_fees)}</div></div>
              <div><div className="text-slate-500">Net credited</div><div className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">{formatNgn(dva.wallet_credits)}</div></div>
            </div>
            <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Rollout: {dva.dva_rollout_mode || 'paused'} · Status: {dva.enable_paystack_dva ? 'Enabled' : 'Disabled'} · Quarantined: {dva.quarantined_count} · Reversed/Disputed: {dva.reversed_disputed_count} ({formatNgn(dva.reversed_disputed_amount || 0)})
            </div>
          </AccordionSection>
        )}

        {printing && (
          <AccordionSection
            title="Printing & Document Desk Summary"
            meta={`${printing.total_orders} total · ${printing.awaiting_payment} awaiting payment`}
            icon={Printer}
            isOpen={openSections.printing}
            onToggle={() => toggleSection('printing')}
            action={
              <button
                type="button"
                onClick={() => onNavigateToTab('printing')}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap cursor-pointer"
              >
                Open printing desk
              </button>
            }
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs tabular-nums">
              <div><div className="text-slate-500">Total jobs</div><div className="font-semibold text-slate-900 dark:text-white mt-0.5">{printing.total_orders}</div></div>
              <div><div className="text-slate-500">Pending review</div><div className="font-semibold text-slate-900 dark:text-white mt-0.5">{printing.pending_review}</div></div>
              <div><div className="text-slate-500">Awaiting payment</div><div className="font-semibold text-amber-600 dark:text-amber-400 mt-0.5">{printing.awaiting_payment}</div></div>
              <div><div className="text-slate-500">In production</div><div className="font-semibold text-slate-900 dark:text-white mt-0.5">{printing.processing}</div></div>
              <div><div className="text-slate-500">Ready / Transit</div><div className="font-semibold text-slate-900 dark:text-white mt-0.5">{printing.ready_or_transit}</div></div>
              <div><div className="text-slate-500">Completed</div><div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">{printing.completed}</div></div>
            </div>
          </AccordionSection>
        )}

        <AccordionSection
          title="Recent Customer Registrations"
          meta={`${registrations.length} latest accounts`}
          icon={Users}
          isOpen={openSections.registrations}
          onToggle={() => toggleSection('registrations')}
          action={
            <button
              type="button"
              onClick={() => onNavigateToTab('customers')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              Manage customers
            </button>
          }
        >
          {registrations.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <th className="py-1.5 font-medium">Customer</th>
                    <th className="py-1.5 font-medium">Email</th>
                    <th className="py-1.5 font-medium">Tier</th>
                    <th className="py-1.5 font-medium text-right">Wallet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {registrations.map((u: any) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2 pr-2 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {u.full_name || 'Customer'}
                        {u.is_new && (
                          <span className="ml-2 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase">
                            New
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-2 text-slate-500 dark:text-slate-400 truncate max-w-[240px]">{u.email}</td>
                      <td className="py-2 pr-2 text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {u.status || 'active'} · Tier {u.tier || 1}
                      </td>
                      <td className="py-2 text-right font-mono font-medium text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                        {formatNgn(Number(u.wallet_balance || 0))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">No recent customer accounts visible.</div>
          )}
        </AccordionSection>
      </div>
    </div>
  );
}
