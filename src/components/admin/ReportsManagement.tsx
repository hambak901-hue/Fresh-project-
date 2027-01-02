import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  Users,
  CreditCard,
  Wallet,
  Shield,
  Tv,
  Cpu,
  TrendingUp,
  UserCheck,
  FileText,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Layers,
  ArrowUpRight,
  Filter,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { GlobalServiceActivityTab } from './GlobalServiceActivityTab';
import { TechnicalDiagnosticsTab } from './TechnicalDiagnosticsTab';

type ReportKey =
  | 'customer'
  | 'transaction'
  | 'wallet'
  | 'payment'
  | 'nin'
  | 'telecom'
  | 'provider'
  | 'printing'
  | 'profit'
  | 'kyc'
  | 'staff'
  | 'referral_growth'
  | 'global_activity'
  | 'technical_diagnostics';

export const ReportsManagement: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';
  const [activeReport, setActiveReport] = useState<ReportKey>('customer');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    executive: true,
    customers: true,
    financial: true,
    services: true,
  });
  const [reportsData, setReportsData] = useState<any>(null);
  const [referralReport, setReferralReport] = useState<import('../../types').ReferralGrowthReport | null>(null);
  const [refDateFrom, setRefDateFrom] = useState('');
  const [refDateTo, setRefDateTo] = useState('');
  const [refCampaignCode, setRefCampaignCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadReports = async () => {
    setLoading(true);
    try {
      const [res, refRes] = await Promise.allSettled([
        api.getDetailedReportsAdmin(),
        api.getAdminReferralGrowthReport({
          date_from: refDateFrom || undefined,
          date_to: refDateTo || undefined,
          campaign_code: refCampaignCode || undefined,
        }),
      ]);
      if (res.status === 'fulfilled' && res.value && res.value.success && res.value.reports) {
        setReportsData(res.value.reports);
      }
      if (refRes.status === 'fulfilled' && refRes.value && refRes.value.success) {
        setReferralReport(refRes.value.report);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to fetch detailed reports' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReports();
  }, []);

  const handleExportJSON = () => {
    if (!reportsData) return;
    const payload = { ...reportsData, referral_growth_report: referralReport };
    const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(JSON.stringify(payload, null, 2))}`;
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', jsonString);
    downloadAnchor.setAttribute('download', `hambaktech_12_reports_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    setFeedback({ type: 'success', message: 'All 12 reports exported to JSON successfully.' });
  };

  const handleExportCSV = () => {
    if (!reportsData) return;
    const rows: string[][] = [
      ['HAMBAKTECH ENTERPRISE SYSTEM AUDIT REPORT', `Generated: ${reportsData.generated_at || new Date().toISOString()}`],
      [],
      ['1. CUSTOMER REPORT'],
      ['Total Customers', reportsData.customer_report?.total_customers ?? 0],
      ['Active Customers', reportsData.customer_report?.active_customers ?? 0],
      ['Suspended Customers', reportsData.customer_report?.suspended_customers ?? 0],
      ['Verified Customers', reportsData.customer_report?.verified_customers ?? 0],
      ['Total Customer Balances', `₦${reportsData.customer_report?.total_customer_balance ?? 0}`],
      [],
      ['2. TRANSACTION REPORT'],
      ['Total Turnover Volume', `₦${reportsData.transaction_report?.summary?.total_volume ?? 0}`],
      ['Total Transactions', reportsData.transaction_report?.summary?.total_count ?? 0],
      ['Successful Volume', `₦${reportsData.transaction_report?.summary?.successful_volume ?? 0}`],
      ['Success Count', reportsData.transaction_report?.summary?.successful_count ?? 0],
      ['Failed Count', reportsData.transaction_report?.summary?.failed_count ?? 0],
      ['Auto-Refund Credits', `₦${reportsData.transaction_report?.summary?.refund_credit_volume ?? 0} (${reportsData.transaction_report?.summary?.refund_count ?? 0})`],
      ['Transaction Reversals', `₦${reportsData.transaction_report?.summary?.reversal_volume ?? 0} (${reportsData.transaction_report?.summary?.reversal_count ?? 0})`],
      ['Manual Credit Adjustments', `₦${reportsData.transaction_report?.summary?.manual_adjustment_credit_volume ?? 0}`],
      ['Manual Debit Adjustments', `₦${reportsData.transaction_report?.summary?.manual_adjustment_debit_volume ?? 0}`],
      [],
      ['3. WALLET & FLOAT REPORT'],
      ['System Float in Circulation', `₦${reportsData.wallet_report?.system_float ?? 0}`],
      ['Active Wallets Count', reportsData.wallet_report?.total_wallets ?? 0],
      ['Average Wallet Float', `₦${reportsData.wallet_report?.average_balance ?? 0}`],
      ['Negative Balances', reportsData.wallet_report?.negative_wallets ?? 0],
      ['Ledger Drift', `₦${reportsData.wallet_report?.ledger_reconciliation?.drift ?? 0}`],
      ['Ledger Balanced', reportsData.wallet_report?.ledger_reconciliation?.is_balanced ? 'YES' : 'NO'],
      [],
      ['4. FINANCIAL PROFIT REPORT'],
      ['Total Service Sales', `₦${reportsData.profit_report?.total_revenue ?? 0}`],
      ['Wholesale Provider Costs', `₦${reportsData.profit_report?.total_expenditure ?? 0}`],
      ['Gross Operating Profit', `₦${reportsData.profit_report?.gross_profit ?? 0}`],
      ['Gross Operating Margin', `${reportsData.profit_report?.margin_percent ?? 0}%`],
      ['Telecom Profit', `₦${reportsData.profit_report?.telecom_profit ?? 0}`],
      ['Identity & NIN Profit', `₦${reportsData.profit_report?.nin_profit ?? 0}`],
      ['Printing Hub Profit', `₦${reportsData.profit_report?.printing_profit ?? 0}`],
      [],
      ['5. PAYMENT SUMMARY RECONCILIATION'],
      ['Paystack Checkout Credits', `₦${reportsData.payment_summary?.paystack_checkout?.wallet_credits ?? 0}`],
      ['Paystack Checkout Fees', `₦${reportsData.payment_summary?.paystack_checkout?.fees ?? 0}`],
      ['Paystack DVA Credits', `₦${reportsData.payment_summary?.paystack_dva?.wallet_credits ?? 0}`],
      ['Paystack DVA Fees', `₦${reportsData.payment_summary?.paystack_dva?.fees ?? 0}`],
      ['Other / Historical Gateways', `₦${reportsData.payment_summary?.other_gateways?.wallet_credits ?? 0}`],
      ['Total Unique Wallet Credits', `₦${reportsData.payment_summary?.total_wallet_credits ?? 0}`],
      [],
      ['8. PRINTING HUB REPORT'],
      ['Total Printing Orders', String(reportsData.printing_report?.summary?.total_orders ?? 0)],
      ['Completed Printing Orders', String(reportsData.printing_report?.summary?.completed_orders ?? 0)],
      ['Active Printing Orders', String(reportsData.printing_report?.summary?.active_orders ?? 0)],
      ['Printing Total Revenue', `₦${reportsData.printing_report?.summary?.total_revenue ?? 0}`],
      ['Printing Internal Cost', `₦${reportsData.printing_report?.summary?.total_cost ?? 0}`],
      ['Printing Gross Profit', `₦${reportsData.printing_report?.summary?.gross_profit ?? 0}`],
      ['Printing Outstanding Balance', `₦${reportsData.printing_report?.summary?.outstanding_balance ?? 0}`],
      [],
      ['12. REFERRAL & GROWTH ROI REPORT'],
      ['Total Referrals', String(referralReport?.summary?.total_referrals ?? 0)],
      ['Qualified Referrals', String(referralReport?.summary?.qualified_referrals ?? 0)],
      ['Referred Revenue', `₦${referralReport?.summary?.referred_revenue ?? 0}`],
      ['Total Reward Cost', `₦${referralReport?.summary?.total_reward_cost ?? 0}`],
      ['Net Referral Contribution', `₦${referralReport?.summary?.net_referral_contribution ?? 0}`],
      ['Referral ROI %', `${referralReport?.summary?.roi_percent ?? 0}%`],
    ];

    const escapeCsvCell = (raw: unknown): string => {
      let s = String(raw ?? '');
      if (/^[=+\-@\t\r]/.test(s)) {
        s = "'" + s;
      }
      if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };
    const csvContent = rows.map(r => r.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `hambaktech_enterprise_report_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'success', message: 'Report CSV exported securely.' });
  };

  const reportGroups = [
    {
      id: 'executive',
      label: 'Executive & Activity',
      icon: TrendingUp,
      items: [
        ...(isSuperAdmin
          ? [
              { key: 'global_activity' as ReportKey, label: 'Global Service Activity', icon: Layers },
              { key: 'technical_diagnostics' as ReportKey, label: 'Technical Diagnostics', icon: AlertCircle },
            ]
          : []),
        { key: 'profit' as ReportKey, label: '9. Profit Report', icon: TrendingUp },
      ],
    },
    {
      id: 'customers',
      label: 'Customers & Growth',
      icon: Users,
      items: [
        { key: 'customer' as ReportKey, label: '1. Customer Report', icon: Users },
        { key: 'kyc' as ReportKey, label: '10. KYC Report', icon: UserCheck },
        { key: 'staff' as ReportKey, label: '11. Staff Activity Report', icon: FileText },
        { key: 'referral_growth' as ReportKey, label: '12. Referral & Growth ROI', icon: ArrowUpRight },
      ],
    },
    {
      id: 'financial',
      label: 'Financial & Ledger',
      icon: Wallet,
      items: [
        { key: 'transaction' as ReportKey, label: '2. Transaction Report', icon: BarChart3 },
        { key: 'wallet' as ReportKey, label: '3. Wallet Report', icon: Wallet },
        { key: 'payment' as ReportKey, label: '4. Payment Report', icon: CreditCard },
      ],
    },
    {
      id: 'services',
      label: 'Services & Providers',
      icon: Shield,
      items: [
        { key: 'nin' as ReportKey, label: '5. NIN Service Report', icon: Shield },
        { key: 'telecom' as ReportKey, label: '6. Telecom Report', icon: Tv },
        { key: 'provider' as ReportKey, label: '7. Provider Expenditure', icon: Cpu },
        { key: 'printing' as ReportKey, label: '8. Printing Hub Report', icon: FileText },
      ],
    },
  ];

  const activeItemMeta = reportGroups
    .flatMap(g => g.items.map(item => ({ ...item, groupLabel: g.label })))
    .find(i => i.key === activeReport);

  const toggleGroup = (id: string) => {
    setOpenGroups(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelectReport = (key: ReportKey) => {
    setActiveReport(key);
    setMobileMenuOpen(false);
  };

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(v => !v)}
            className="lg:hidden p-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            aria-label="Toggle reports menu"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
              Reports &amp; Analytics &bull; {activeItemMeta?.groupLabel || 'Overview'}
            </p>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              {activeItemMeta?.label || 'Enterprise Reports'}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportJSON}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON (12)</span>
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition border border-slate-300 dark:border-slate-700"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={loadReports}
            className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg border border-slate-300 dark:border-slate-700 transition"
            title="Refresh Reports"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`p-3 rounded-xl flex items-center justify-between text-xs font-medium ${
          feedback.type === 'success'
            ? 'bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
            : 'bg-red-500/10 border border-red-500/30 text-red-400'
        }`}>
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)} className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">✕</button>
        </div>
      )}

      {/* Collapsible Sidebar + Report Workspace */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <aside
          className={`${
            mobileMenuOpen ? 'block' : 'hidden'
          } lg:block shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl transition-all lg:sticky lg:top-4 overflow-hidden ${
            sidebarCollapsed ? 'lg:w-[68px]' : 'w-full lg:w-[250px]'
          }`}
        >
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
            {!sidebarCollapsed && (
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Report Menu
              </span>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed(v => !v)}
              className="hidden lg:flex p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white ml-auto"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          <nav className="p-2 space-y-1 max-h-[calc(100vh-140px)] overflow-y-auto">
            {reportGroups.map(group => {
              const GIcon = group.icon;
              const isOpen = openGroups[group.id] !== false;
              const groupHasActive = group.items.some(i => i.key === activeReport);

              if (sidebarCollapsed) {
                return (
                  <div key={group.id} className="space-y-0.5 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    {group.items.map(item => {
                      const Icon = item.icon;
                      const active = activeReport === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => handleSelectReport(item.key)}
                          title={item.label}
                          className={`w-full flex items-center justify-center p-2 rounded-lg transition ${
                            active
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </button>
                      );
                    })}
                  </div>
                );
              }

              return (
                <div key={group.id} className="rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className={`w-full flex items-center justify-between px-2.5 py-2 text-xs font-bold rounded-lg transition ${
                      groupHasActive
                        ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-500/10'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <GIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{group.label}</span>
                    </span>
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    )}
                  </button>
                  {isOpen && (
                    <div className="mt-0.5 pl-2 space-y-0.5 pb-1">
                      {group.items.map(item => {
                        const Icon = item.icon;
                        const active = activeReport === item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => handleSelectReport(item.key)}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-left transition ${
                              active
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </aside>

        {/* Main Active Report Content */}
        <div className="flex-1 min-w-0 w-full">
          {activeReport === 'global_activity' && isSuperAdmin ? (
            <GlobalServiceActivityTab />
          ) : activeReport === 'technical_diagnostics' && isSuperAdmin ? (
            <TechnicalDiagnosticsTab />
          ) : loading ? (
            <div className="py-20 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-slate-600 dark:text-slate-400 space-y-2">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-indigo-700 dark:text-indigo-400" />
              <p className="text-xs">Aggregating live MySQL data for report...</p>
            </div>
          ) : !reportsData ? (
            <div className="p-12 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-slate-600 dark:text-slate-400">
              <AlertCircle className="w-8 h-8 mx-auto text-slate-600 mb-2" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">No Report Data Available</p>
            </div>
          ) : (
            <div className="space-y-6">
          {/* Report 1: Customer Report */}
          {activeReport === 'customer' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Registered Customers</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{reportsData.customer_report?.total_customers ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Active Account Status</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">{reportsData.customer_report?.active_customers ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-red-700 dark:text-red-400 font-medium">Suspended Accounts</p>
                  <p className="text-2xl font-bold text-red-700 dark:text-red-400 mt-1">{reportsData.customer_report?.suspended_customers ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-cyan-700 dark:text-cyan-400 font-medium">Verified KYC Accounts</p>
                  <p className="text-2xl font-bold text-cyan-700 dark:text-cyan-400 mt-1">{reportsData.customer_report?.verified_customers ?? 0}</p>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Customer Float & Tier Aggregation</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1">
                    <p className="text-slate-600 dark:text-slate-400">Total Customer Wallet Balance</p>
                    <p className="text-xl font-bold text-slate-900 dark:text-white font-mono">
                      ₦{parseFloat(reportsData.customer_report?.total_customer_balance || 0).toLocaleString()}
                    </p>
                  </div>
                  <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1">
                    <p className="text-slate-600 dark:text-slate-400">Tier 2+ (NIN/BVN Linked) Customers</p>
                    <p className="text-xl font-bold text-indigo-700 dark:text-indigo-400 font-mono">
                      {reportsData.customer_report?.tier2_plus_customers ?? 0}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Report 2: Transaction Report */}
          {activeReport === 'transaction' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Transactions</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{reportsData.transaction_report?.summary?.total_count ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Successful Volume</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    ₦{parseFloat(reportsData.transaction_report?.summary?.successful_volume || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">Pending Settlements</p>
                  <p className="text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">{reportsData.transaction_report?.summary?.pending_count ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-red-700 dark:text-red-400 font-medium">Failed Transactions</p>
                  <p className="text-2xl font-bold text-red-700 dark:text-red-400 mt-1">{reportsData.transaction_report?.summary?.failed_count ?? 0}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-cyan-700 dark:text-cyan-400 font-medium">Auto-Refund Credits</p>
                  <p className="text-lg font-bold text-cyan-700 dark:text-cyan-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.transaction_report?.summary?.refund_credit_volume || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5">
                    {reportsData.transaction_report?.summary?.refund_count ?? 0} refund entries
                  </p>
                </div>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-purple-700 dark:text-purple-400 font-medium">Ledger Reversals</p>
                  <p className="text-lg font-bold text-purple-700 dark:text-purple-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.transaction_report?.summary?.reversal_volume || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5">
                    {reportsData.transaction_report?.summary?.reversal_count ?? 0} reversal entries
                  </p>
                </div>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Manual Credits</p>
                  <p className="text-lg font-bold text-emerald-700 dark:text-emerald-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.transaction_report?.summary?.manual_adjustment_credit_volume || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5">Admin wallet credits</p>
                </div>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-rose-700 dark:text-rose-400 font-medium">Manual Debits</p>
                  <p className="text-lg font-bold text-rose-700 dark:text-rose-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.transaction_report?.summary?.manual_adjustment_debit_volume || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5">Admin wallet debits</p>
                </div>
              </div>

              {/* Category Breakdown Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Turnover by Service Category</h3>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Transaction Count</th>
                      <th className="py-3 px-4">Gross Turnover</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {(reportsData.transaction_report?.categories || []).map((cat: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white capitalize">{String(cat.category || 'general').replace(/_/g, ' ')}</td>
                        <td className="py-3 px-4 font-mono">{cat.count}</td>
                        <td className="py-3 px-4 font-mono text-emerald-700 dark:text-emerald-400">₦{parseFloat(cat.volume || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Report 3: Wallet Report */}
          {activeReport === 'wallet' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Customer Float</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    ₦{parseFloat(reportsData.wallet_report?.system_float || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Active Wallets</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{reportsData.wallet_report?.total_wallets ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Average Balance</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white font-mono mt-1">
                    ₦{parseFloat(reportsData.wallet_report?.average_balance || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Negative Float Count</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">{reportsData.wallet_report?.negative_wallets ?? 0}</p>
                </div>
              </div>

              {reportsData.wallet_report?.ledger_reconciliation && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Wallet Ledger Reconciliation</h3>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase ${
                        reportsData.wallet_report.ledger_reconciliation.is_balanced
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                      }`}
                    >
                      {reportsData.wallet_report.ledger_reconciliation.is_balanced ? 'Balanced' : 'Drift Detected'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl">
                      <p className="text-slate-600 dark:text-slate-400">Wallets Table Total</p>
                      <p className="text-base font-bold text-slate-900 dark:text-white font-mono mt-1">
                        ₦{Number(reportsData.wallet_report.ledger_reconciliation.wallets_total || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl">
                      <p className="text-slate-600 dark:text-slate-400">Users Mirror Total</p>
                      <p className="text-base font-bold text-slate-900 dark:text-white font-mono mt-1">
                        ₦{Number(reportsData.wallet_report.ledger_reconciliation.users_total || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl">
                      <p className="text-slate-600 dark:text-slate-400">Reconciliation Drift</p>
                      <p
                        className={`text-base font-bold font-mono mt-1 ${
                          reportsData.wallet_report.ledger_reconciliation.is_balanced ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        ₦{Number(reportsData.wallet_report.ledger_reconciliation.drift || 0).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Report 4: Payment Report */}
          {activeReport === 'payment' && (
            <div className="space-y-4">
              {reportsData.payment_summary && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                    <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Paystack Checkout Credits</p>
                    <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                      ₦{Number(reportsData.payment_summary.paystack_checkout?.wallet_credits || 0).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-500 font-mono mt-0.5">
                      Gross ₦{Number(reportsData.payment_summary.paystack_checkout?.gross || 0).toLocaleString()} &bull; Fees ₦{Number(reportsData.payment_summary.paystack_checkout?.fees || 0).toLocaleString()}
                    </p>
                  </div>
                  <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                    <p className="text-xs text-indigo-700 dark:text-indigo-400 font-medium">Paystack DVA Credits</p>
                    <p className="text-xl font-bold text-indigo-700 dark:text-indigo-400 font-mono mt-1">
                      ₦{Number(reportsData.payment_summary.paystack_dva?.wallet_credits || 0).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-500 font-mono mt-0.5">
                      Gross ₦{Number(reportsData.payment_summary.paystack_dva?.gross || 0).toLocaleString()} &bull; Fees ₦{Number(reportsData.payment_summary.paystack_dva?.fees || 0).toLocaleString()}
                    </p>
                  </div>
                  <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                    <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">Other / Historical Gateways</p>
                    <p className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono mt-1">
                      ₦{Number(reportsData.payment_summary.other_gateways?.wallet_credits || 0).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-500 font-mono mt-0.5">
                      Fees ₦{Number(reportsData.payment_summary.other_gateways?.fees || 0).toLocaleString()}
                    </p>
                  </div>
                  <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                    <p className="text-xs text-slate-700 dark:text-slate-300 font-medium">Total Wallet Credits (Unique)</p>
                    <p className="text-xl font-bold text-slate-900 dark:text-white font-mono mt-1">
                      ₦{Number(reportsData.payment_summary.total_wallet_credits || 0).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-500 font-mono mt-0.5">
                      Net Settlement ₦{Number(reportsData.payment_summary.total_net_settlement || 0).toLocaleString()}
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Payment Gateway Settlement Reconciliation (No Double-Counting)</h3>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">Paystack Checkout and Paystack DVA separated</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-3 px-4">Gateway Channel</th>
                        <th className="py-3 px-4 text-right">Gross Deposits</th>
                        <th className="py-3 px-4 text-right">Gateway Fees</th>
                        <th className="py-3 px-4 text-right">Net Settlement</th>
                        <th className="py-3 px-4 text-right">Wallet Credits</th>
                        <th className="py-3 px-4 text-right">Success</th>
                        <th className="py-3 px-4 text-right">Pending</th>
                        <th className="py-3 px-4 text-right">Failed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                      {(reportsData.payment_report || []).map((gw: any, idx: number) => (
                        <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white uppercase">
                            {String(gw.gateway || 'MANUAL').replace(/_/g, ' ')}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-900 dark:text-white">
                            ₦{parseFloat(gw.gross_amount ?? gw.total_amount ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-rose-700 dark:text-rose-400">
                            ₦{parseFloat(gw.fees || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-emerald-700 dark:text-emerald-300">
                            ₦{parseFloat(gw.net_settlement ?? gw.settled_amount ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            ₦{parseFloat(gw.settled_amount ?? gw.total_amount ?? 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-emerald-700 dark:text-emerald-400">{gw.successful_count}</td>
                          <td className="py-3 px-4 text-right font-mono text-amber-700 dark:text-amber-400">{gw.pending_count}</td>
                          <td className="py-3 px-4 text-right font-mono text-red-700 dark:text-red-400">{gw.failed_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Report 5: NIN Service Report */}
          {activeReport === 'nin' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Verifications</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{reportsData.nin_service_report?.summary?.total_requests ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Completed Lookups</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">{reportsData.nin_service_report?.summary?.completed_requests ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-cyan-700 dark:text-cyan-400 font-medium">Total Revenue</p>
                  <p className="text-2xl font-bold text-cyan-700 dark:text-cyan-400 font-mono mt-1">
                    ₦{parseFloat(reportsData.nin_service_report?.summary?.total_revenue || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Wholesale Cost</p>
                  <p className="text-2xl font-bold text-slate-700 dark:text-slate-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.nin_service_report?.summary?.total_wholesale_cost || 0).toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">NIN & BVN Service Code Performance</h3>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Service Code</th>
                      <th className="py-3 px-4">Lookups</th>
                      <th className="py-3 px-4">Completed</th>
                      <th className="py-3 px-4">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {(reportsData.nin_service_report?.breakdown || []).map((srv: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white uppercase">{srv.service_code}</td>
                        <td className="py-3 px-4 font-mono">{srv.count}</td>
                        <td className="py-3 px-4 font-mono text-emerald-700 dark:text-emerald-400">{srv.completed}</td>
                        <td className="py-3 px-4 font-mono text-cyan-700 dark:text-cyan-400">₦{parseFloat(srv.revenue || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Report 6: Telecom Report */}
          {activeReport === 'telecom' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Telecom Orders</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{reportsData.telecom_report?.summary?.total_orders ?? 0}</p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Total Telecom Sales</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    ₦{parseFloat(reportsData.telecom_report?.summary?.total_sales || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Cost Price</p>
                  <p className="text-2xl font-bold text-slate-700 dark:text-slate-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.telecom_report?.summary?.total_cost || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-cyan-700 dark:text-cyan-400 font-medium">Telecom Profit</p>
                  <p className="text-2xl font-bold text-cyan-700 dark:text-cyan-400 font-mono mt-1">
                    +₦{parseFloat(reportsData.telecom_report?.summary?.gross_profit || 0).toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Network Breakdown (MTN, GLO, AIRTEL, 9MOBILE)</h3>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Network</th>
                      <th className="py-3 px-4">Orders</th>
                      <th className="py-3 px-4">Sales</th>
                      <th className="py-3 px-4">Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {(reportsData.telecom_report?.networks || []).map((net: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-bold text-slate-900 dark:text-white uppercase">{net.network}</td>
                        <td className="py-3 px-4 font-mono">{net.orders_count}</td>
                        <td className="py-3 px-4 font-mono text-emerald-700 dark:text-emerald-400">₦{parseFloat(net.sales || 0).toLocaleString()}</td>
                        <td className="py-3 px-4 font-mono text-cyan-700 dark:text-cyan-400">+₦{parseFloat(net.profit || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Report 7: Provider Expenditure Report */}
          {activeReport === 'provider' && (
            <div className="space-y-4">
              <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Administrative Provider Expenditure Overview</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Internal upstream connection telemetry. Strictly withheld from non-admin customer interfaces.
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Total Upstream Wholesale Cost</span>
                  <p className="text-2xl font-bold font-mono text-indigo-700 dark:text-indigo-400">
                    ₦{parseFloat(reportsData.provider_expenditure_report?.total_cost || 0).toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Provider</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Active</th>
                      <th className="py-3 px-4">Balance</th>
                      <th className="py-3 px-4">Latency</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {(reportsData.provider_expenditure_report?.providers || []).map((p: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-bold text-slate-900 dark:text-white">{p.name}</td>
                        <td className="py-3 px-4 uppercase text-[10px] font-mono text-slate-600 dark:text-slate-400">{p.provider_type}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            p.is_active ? 'bg-emerald-100/80 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-500'
                          }`}>
                            {p.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-cyan-700 dark:text-cyan-400">₦{parseFloat(p.balance || 0).toLocaleString()}</td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{p.last_ping_latency || 'Not checked'}</td>
                        <td className="py-3 px-4">
                          <span className={p.last_ping_status ? 'text-slate-800 dark:text-slate-200 font-semibold' : 'text-slate-500 dark:text-slate-400 font-medium'}>
                            {p.last_ping_status || 'Not checked'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Report 8: Printing Hub Report */}
          {activeReport === 'printing' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Printing Orders</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white font-mono mt-1">
                    {reportsData.printing_report?.summary?.total_orders ?? 0}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                    Active: {reportsData.printing_report?.summary?.active_orders ?? 0} &bull; Completed:{' '}
                    {reportsData.printing_report?.summary?.completed_orders ?? 0}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Printing Revenue</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white font-mono mt-1">
                    ₦{Number(reportsData.printing_report?.summary?.total_revenue ?? 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                    Outstanding: ₦{Number(reportsData.printing_report?.summary?.outstanding_balance ?? 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Production Cost</p>
                  <p className="text-2xl font-bold text-slate-700 dark:text-slate-300 font-mono mt-1">
                    ₦{Number(reportsData.printing_report?.summary?.total_cost ?? 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-1">
                    Cancelled/Rejected: {reportsData.printing_report?.summary?.cancelled_or_rejected_orders ?? 0}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Printing Gross Profit</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    +₦{Number(reportsData.printing_report?.summary?.gross_profit ?? 0).toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Printing Revenue by Service Category</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-3 px-4">Category</th>
                          <th className="py-3 px-4 text-right">Orders</th>
                          <th className="py-3 px-4 text-right">Revenue</th>
                          <th className="py-3 px-4 text-right">Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                        {(reportsData.printing_report?.categories || []).length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-8 text-center text-slate-600 dark:text-slate-500">
                              No printing category records for this date range.
                            </td>
                          </tr>
                        ) : (
                          (reportsData.printing_report?.categories || []).map((cat: any, idx: number) => (
                            <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white capitalize">
                                {String(cat.category || 'general').replace(/_/g, ' ')}
                              </td>
                              <td className="py-3 px-4 text-right font-mono">{cat.orders_count ?? 0}</td>
                              <td className="py-3 px-4 text-right font-mono text-emerald-700 dark:text-emerald-400">
                                ₦{Number(cat.revenue ?? 0).toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-slate-600 dark:text-slate-400">
                                ₦{Number(cat.cost ?? 0).toLocaleString()}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Printing Payment Channel Reconciliation</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-3 px-4">Channel</th>
                          <th className="py-3 px-4 text-right">Confirmed Payments</th>
                          <th className="py-3 px-4 text-right">Collected Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                        {(reportsData.printing_report?.payment_channels || []).length === 0 ? (
                          <tr>
                            <td colSpan={3} className="py-8 text-center text-slate-600 dark:text-slate-500">
                              No confirmed printing payments for this date range.
                            </td>
                          </tr>
                        ) : (
                          (reportsData.printing_report?.payment_channels || []).map((ch: any, idx: number) => (
                            <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white uppercase">
                                {String(ch.channel || 'cash').replace(/_/g, ' ')}
                              </td>
                              <td className="py-3 px-4 text-right font-mono">{ch.payment_count ?? 0}</td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                ₦{Number(ch.collected_amount ?? 0).toLocaleString()}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Report 9: Profit Report */}
          {activeReport === 'profit' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Platform Sales</p>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white font-mono mt-1">
                    ₦{parseFloat(reportsData.profit_report?.total_revenue || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Wholesale COGS</p>
                  <p className="text-2xl font-bold text-slate-700 dark:text-slate-300 font-mono mt-1">
                    ₦{parseFloat(reportsData.profit_report?.total_expenditure || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Gross Profit</p>
                  <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    +₦{parseFloat(reportsData.profit_report?.gross_profit || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-cyan-700 dark:text-cyan-400 font-medium">Gross Profit Margin</p>
                  <p className="text-2xl font-bold text-cyan-700 dark:text-cyan-400 font-mono mt-1">
                    {reportsData.profit_report?.margin_percent || 0}%
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Telecom Vertical Profit</p>
                  <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    +₦{Number(reportsData.profit_report?.telecom_profit || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5 font-mono">
                    Sales ₦{Number(reportsData.telecom_report?.summary?.total_sales || 0).toLocaleString()} &bull; Cost ₦{Number(reportsData.telecom_report?.summary?.total_cost || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Identity, Mod &amp; Enrolment Profit</p>
                  <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    +₦{Number(reportsData.profit_report?.nin_profit || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5 font-mono">
                    Mod ₦{Number(reportsData.profit_report?.modification_revenue || 0).toLocaleString()} &bull; Enrol ₦{Number(reportsData.profit_report?.enrolment_revenue || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Printing Hub Profit</p>
                  <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 font-mono mt-1">
                    +₦{Number(reportsData.profit_report?.printing_profit || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-500 mt-0.5 font-mono">
                    Rev ₦{Number(reportsData.profit_report?.printing_revenue || 0).toLocaleString()} &bull; Cost ₦{Number(reportsData.profit_report?.printing_cost || 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Funding vs Refund Volume</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white font-mono mt-1">
                    ₦{Number(reportsData.profit_report?.funding_credits_volume || 0).toLocaleString()}
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5 font-mono">
                    Refunds: ₦{Number(reportsData.profit_report?.refund_credits_volume || 0).toLocaleString()}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Report 9: KYC Report */}
          {activeReport === 'kyc' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Total Submissions</p>
                <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{reportsData.kyc_report?.total_submissions ?? 0}</p>
              </div>
              <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">Approved Submissions</p>
                <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">{reportsData.kyc_report?.approved_count ?? 0}</p>
              </div>
              <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">Pending Review</p>
                <p className="text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1">{reportsData.kyc_report?.pending_count ?? 0}</p>
              </div>
              <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                <p className="text-xs text-indigo-700 dark:text-indigo-400 font-medium">Tier 2 Submissions</p>
                <p className="text-2xl font-bold text-indigo-700 dark:text-indigo-400 mt-1">{reportsData.kyc_report?.tier2_count ?? 0}</p>
              </div>
            </div>
          )}

          {/* Report 11: Staff Activity Report */}
          {activeReport === 'staff' && (
            <div className="space-y-4">
              <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Staff Activity & Compliance Audit Trail</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">Chronological record of root actions and administrative wallet adjustments.</p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Total Audit Events</span>
                  <p className="text-xl font-bold font-mono text-indigo-700 dark:text-indigo-400">
                    {reportsData.staff_activity_report?.total_audit_events ?? 0}
                  </p>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Entity</th>
                      <th className="py-3 px-4">Target ID</th>
                      <th className="py-3 px-4">IP Address</th>
                      <th className="py-3 px-4">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {(reportsData.staff_activity_report?.recent_events || []).map((ev: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono font-bold text-indigo-700 dark:text-indigo-400">{ev.action}</td>
                        <td className="py-3 px-4 capitalize text-slate-700 dark:text-slate-300">{ev.entity}</td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{ev.entity_id || 'System'}</td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{ev.ip_address || '—'}</td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-500 text-[11px]">
                          {ev.created_at ? new Date(ev.created_at).toLocaleString() : 'Recent'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Report 12: Referral & Growth ROI Report */}
          {activeReport === 'referral_growth' && (
            <div className="space-y-4">
              <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-wrap items-end gap-3 text-xs">
                <div>
                  <label className="block text-[10px] uppercase text-slate-600 dark:text-slate-400 mb-1">From Date</label>
                  <input
                    type="date"
                    value={refDateFrom}
                    onChange={(e) => setRefDateFrom(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-slate-600 dark:text-slate-400 mb-1">To Date</label>
                  <input
                    type="date"
                    value={refDateTo}
                    onChange={(e) => setRefDateTo(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-slate-600 dark:text-slate-400 mb-1">Campaign Code</label>
                  <input
                    type="text"
                    placeholder="Optional code"
                    value={refCampaignCode}
                    onChange={(e) => setRefCampaignCode(e.target.value.toUpperCase())}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadReports()}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
                >
                  Apply Filters
                </button>
              </div>

              {referralReport && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                      <p className="text-xs text-slate-600 dark:text-slate-400">Referred Revenue</p>
                      <p className="text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1">
                        ₦{Number(referralReport.summary.referred_revenue || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                      <p className="text-xs text-slate-600 dark:text-slate-400">Total Reward Cost</p>
                      <p className="text-2xl font-bold font-mono text-amber-700 dark:text-amber-400 mt-1">
                        ₦{Number(referralReport.summary.total_reward_cost || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                      <p className="text-xs text-slate-600 dark:text-slate-400">Net Contribution</p>
                      <p className="text-2xl font-bold font-mono text-cyan-700 dark:text-cyan-400 mt-1">
                        ₦{Number(referralReport.summary.net_referral_contribution || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                      <p className="text-xs text-slate-600 dark:text-slate-400">Conversion Rate / ROI</p>
                      <p className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
                        {referralReport.summary.conversion_rate_percent}% / {referralReport.summary.roi_percent}%
                      </p>
                    </div>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                    <div className="p-4 border-b border-slate-200 dark:border-slate-800">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Top Performing Affiliates</h3>
                    </div>
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-3 px-4">Referrer</th>
                          <th className="py-3 px-4">Code</th>
                          <th className="py-3 px-4">Referred / Qualified</th>
                          <th className="py-3 px-4">Generated Revenue</th>
                          <th className="py-3 px-4">Rewards Earned</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                        {referralReport.top_referrers.map((tr) => (
                          <tr key={tr.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{tr.full_name}</td>
                            <td className="py-3 px-4 font-mono text-indigo-700 dark:text-indigo-400">{tr.referral_code}</td>
                            <td className="py-3 px-4 font-mono">
                              {tr.total_referred} / <span className="text-emerald-700 dark:text-emerald-400">{tr.qualified_count}</span>
                            </td>
                            <td className="py-3 px-4 font-mono text-emerald-700 dark:text-emerald-400">
                              ₦{Number(tr.generated_revenue || 0).toLocaleString()}
                            </td>
                            <td className="py-3 px-4 font-mono text-cyan-700 dark:text-cyan-400">
                              ₦{Number(tr.rewards_earned || 0).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
        </div>
      </div>
    </div>
  );
};
