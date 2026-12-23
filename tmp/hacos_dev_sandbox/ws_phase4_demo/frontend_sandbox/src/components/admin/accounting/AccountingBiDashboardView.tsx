import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Mail,
  Printer,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../../../lib/api';

type BiSubTab = 'executive' | 'services' | 'providers' | 'alerts' | 'reports';
type PeriodType = 'daily' | 'weekly' | 'monthly' | 'yearly';
type ExportDataset = 'executive' | 'services' | 'providers' | 'alerts' | 'expenses';

interface AccountingBiDashboardViewProps {
  dateFrom: string;
  dateTo: string;
  refreshKey: number;
  canManageAlerts: boolean;
  canSendReports: boolean;
  onOpenReconciliation?: () => void;
}

const fmtNgn = (val: unknown): string => {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return '₦0.00';
  const sign = n < 0 ? '-' : '';
  return `${sign}₦${Math.abs(n).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const fmtInt = (val: unknown): string => {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? Math.round(n).toLocaleString('en-NG') : '0';
};

const severityClass = (sev: string): string => {
  switch (sev) {
    case 'critical':
      return 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900';
    case 'high':
      return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900';
    case 'medium':
      return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
};

const statusClass = (status: string): string => {
  switch (status) {
    case 'open':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900';
    case 'investigating':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900';
    case 'acknowledged':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900';
    case 'resolved':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
  }
};

export const AccountingBiDashboardView: React.FC<AccountingBiDashboardViewProps> = ({
  dateFrom,
  dateTo,
  refreshKey,
  canManageAlerts,
  canSendReports,
  onOpenReconciliation,
}) => {
  const [subTab, setSubTab] = useState<BiSubTab>('executive');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [execData, setExecData] = useState<any>(null);
  const [servicesData, setServicesData] = useState<any>(null);
  const [serviceSearch, setServiceSearch] = useState('');
  const [providersData, setProvidersData] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [alertStatusFilter, setAlertStatusFilter] = useState<string>('');
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<string>('');
  const [scanning, setScanning] = useState(false);

  const [reportPeriod, setReportPeriod] = useState<PeriodType>('weekly');
  const [reportDate, setReportDate] = useState<string>('');
  const [reportData, setReportData] = useState<any>(null);
  const [sendingReport, setSendingReport] = useState(false);

  const [exportDataset, setExportDataset] = useState<ExportDataset>('services');
  const [exporting, setExporting] = useState(false);

  // Drill-down modal state
  const [drillDomain, setDrillDomain] = useState<string | null>(null);
  const [drillLabel, setDrillLabel] = useState<string>('');
  const [drillPage, setDrillPage] = useState(1);
  const [drillSearch, setDrillSearch] = useState('');
  const [drillData, setDrillData] = useState<any>(null);
  const [drillLoading, setDrillLoading] = useState(false);

  // Alert update modal state
  const [editingAlert, setEditingAlert] = useState<any>(null);
  const [alertFormStatus, setAlertFormStatus] = useState('acknowledged');
  const [alertFormAssignee, setAlertFormAssignee] = useState('');
  const [alertFormNotes, setAlertFormNotes] = useState('');
  const [alertFormResolution, setAlertFormResolution] = useState('');
  const [savingAlert, setSavingAlert] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const loadActiveTab = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (subTab === 'executive') {
        const res = await api.getAccountingBiExecutive(dateFrom, dateTo);
        setExecData(res?.data ?? res);
      } else if (subTab === 'services') {
        const res = await api.getAccountingBiServices(dateFrom, dateTo);
        setServicesData(res?.data ?? res);
      } else if (subTab === 'providers') {
        const res = await api.getAccountingBiProviders(dateFrom, dateTo);
        setProvidersData(res?.data ?? res);
      } else if (subTab === 'alerts') {
        const res = await api.listAccountingBiAlerts({
          status: alertStatusFilter || undefined,
          severity: alertSeverityFilter || undefined,
        });
        const payload = res?.data ?? res;
        setAlerts(Array.isArray(payload?.alerts) ? payload.alerts : []);
      } else if (subTab === 'reports') {
        const res = await api.getAccountingBiPeriodicReport(reportPeriod, reportDate || undefined);
        setReportData(res?.data ?? res);
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load accounting BI data.');
    } finally {
      setLoading(false);
    }
  }, [subTab, dateFrom, dateTo, alertStatusFilter, alertSeverityFilter, reportPeriod, reportDate]);

  useEffect(() => {
    loadActiveTab();
  }, [loadActiveTab, refreshKey]);

  const loadDrilldown = useCallback(
    async (domain: string, page: number, search: string) => {
      setDrillLoading(true);
      try {
        const res = await api.getAccountingBiServiceTransactions(domain, {
          date_from: dateFrom,
          date_to: dateTo,
          page,
          limit: 25,
          search: search || undefined,
        });
        setDrillData(res?.data ?? res);
      } catch (e: any) {
        setError(e?.message || 'Failed to load transaction drill-down.');
      } finally {
        setDrillLoading(false);
      }
    },
    [dateFrom, dateTo]
  );

  const openServiceDrilldown = (domain: string, label: string) => {
    setDrillDomain(domain);
    setDrillLabel(label);
    setDrillPage(1);
    setDrillSearch('');
    loadDrilldown(domain, 1, '');
  };

  const handleExport = async (format: 'csv' | 'xls') => {
    setExporting(true);
    setError(null);
    try {
      await api.downloadAccountingBiExport(exportDataset, format, dateFrom, dateTo);
      showToast(`Exported ${exportDataset} report (${format.toUpperCase()}).`);
    } catch (e: any) {
      setError(e?.message || 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleRunScan = async () => {
    setScanning(true);
    setError(null);
    try {
      const res = await api.runAccountingBiAlertScan(true);
      const data = res?.data ?? res;
      showToast(
        `Shortage scan complete: ${fmtInt(data?.inserted ?? 0)} new, ${fmtInt(data?.updated ?? 0)} updated alerts.`
      );
      await loadActiveTab();
    } catch (e: any) {
      setError(e?.message || 'Failed to run shortage detection scan.');
    } finally {
      setScanning(false);
    }
  };

  const openAlertEditor = (alert: any) => {
    setEditingAlert(alert);
    setAlertFormStatus(alert.status === 'open' ? 'acknowledged' : alert.status || 'acknowledged');
    setAlertFormAssignee(alert.assigned_to_name || alert.assigned_to || '');
    setAlertFormNotes(alert.investigation_notes || '');
    setAlertFormResolution(alert.resolution_note || '');
  };

  const handleSaveAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAlert) return;
    setSavingAlert(true);
    setError(null);
    try {
      await api.updateAccountingBiAlert(editingAlert.id, {
        status: alertFormStatus,
        assigned_to_name: alertFormAssignee.trim() || undefined,
        investigation_notes: alertFormNotes.trim(),
        resolution_note: alertFormResolution.trim(),
      });
      setEditingAlert(null);
      showToast('Financial alert updated.');
      await loadActiveTab();
    } catch (err: any) {
      setError(err?.message || 'Failed to update alert.');
    } finally {
      setSavingAlert(false);
    }
  };

  const handleSendPeriodicEmail = async (force = false) => {
    setSendingReport(true);
    setError(null);
    try {
      const res = await api.sendAccountingBiPeriodicReport(reportPeriod, {
        force,
        date: reportDate || undefined,
      });
      const payload = res?.data ?? res;
      if (payload?.skipped) {
        showToast(payload?.reason || 'Report already sent for this period (deduplicated).');
      } else {
        showToast(
          `${reportPeriod.charAt(0).toUpperCase() + reportPeriod.slice(1)} report dispatched (${payload?.status || 'sent'}).`
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to send periodic report email.');
    } finally {
      setSendingReport(false);
    }
  };

  const filteredServices = useMemo(() => {
    const list: any[] = Array.isArray(servicesData?.services) ? servicesData.services : [];
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      s =>
        String(s.label || '').toLowerCase().includes(q) ||
        String(s.service_domain || '').toLowerCase().includes(q)
    );
  }, [servicesData, serviceSearch]);

  const kpis = execData?.kpis || {};
  const trend: any[] = Array.isArray(execData?.daily_trend) ? execData.daily_trend : [];
  const expenseCats: any[] = Array.isArray(execData?.expense_by_category) ? execData.expense_by_category : [];

  const maxTrendVal = useMemo(() => {
    let m = 0;
    for (const row of trend) {
      m = Math.max(m, Math.abs(Number(row.revenue || 0)), Math.abs(Number(row.provider_cost || 0)), Math.abs(Number(row.net_profit || 0)));
    }
    return m || 1;
  }, [trend]);

  const executiveCards = [
    { label: 'Total Service Revenue', value: fmtNgn(kpis.total_service_revenue), tone: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'Total Provider Costs', value: fmtNgn(kpis.total_provider_costs), tone: 'text-slate-900 dark:text-white' },
    { label: 'Internal Fulfilment Costs', value: fmtNgn(kpis.total_internal_fulfilment_costs), tone: 'text-slate-900 dark:text-white' },
    { label: 'Gross Profit', value: fmtNgn(kpis.gross_profit), tone: Number(kpis.gross_profit || 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400' },
    { label: 'Operating Expenses', value: fmtNgn(kpis.operating_expenses), tone: 'text-amber-700 dark:text-amber-400' },
    { label: 'Net Profit', value: fmtNgn(kpis.net_profit), tone: Number(kpis.net_profit || 0) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400', sub: `Margin: ${Number(kpis.profit_margin_percent || 0).toFixed(2)}%` },
    { label: 'Customer Wallet Liabilities', value: fmtNgn(kpis.customer_wallet_liabilities), tone: 'text-blue-700 dark:text-blue-400', sub: 'Balance sheet liability' },
    { label: 'Wallet Funding Received', value: fmtNgn(kpis.wallet_funding_received), tone: 'text-blue-700 dark:text-blue-400' },
    { label: 'Provider Expenditure', value: fmtNgn(kpis.provider_expenditure), tone: 'text-slate-900 dark:text-white' },
    { label: 'Gateway & POS Charges', value: fmtNgn(kpis.gateway_charges), tone: 'text-slate-900 dark:text-white' },
    { label: 'Refunds', value: fmtNgn(kpis.refunds), tone: 'text-amber-700 dark:text-amber-400' },
    { label: 'Reversals', value: fmtNgn(kpis.reversals), tone: 'text-slate-900 dark:text-white' },
    { label: 'Commissions', value: fmtNgn(kpis.commissions), tone: 'text-slate-900 dark:text-white' },
    { label: 'Outstanding Settlements', value: fmtNgn(kpis.outstanding_settlements), tone: 'text-amber-700 dark:text-amber-400' },
    { label: 'Unreconciled Transactions', value: fmtInt(kpis.unreconciled_transactions), tone: Number(kpis.unreconciled_transactions || 0) > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400' },
    { label: 'Confirmed Shortages', value: fmtNgn(kpis.confirmed_financial_shortages), tone: Number(kpis.confirmed_financial_shortages || 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400', sub: `Open alerts: ${fmtInt(kpis.open_alerts_count)} (${fmtInt(kpis.critical_alerts_count)} critical)` },
  ];

  return (
    <div className="space-y-4">
      {/* Sub-navigation + Formula-safe Export Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'executive', label: 'Executive & Trends', icon: BarChart3 },
            { key: 'services', label: 'Service Profitability', icon: Activity },
            { key: 'providers', label: 'Provider Performance', icon: Server },
            { key: 'alerts', label: 'Financial Alerts', icon: ShieldAlert },
            { key: 'reports', label: 'Periodic Reports', icon: Mail },
          ].map(item => {
            const Icon = item.icon;
            const active = subTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSubTab(item.key as BiSubTab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                  active
                    ? 'bg-blue-700 text-white border-blue-700 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
          {onOpenReconciliation && (
            <button
              type="button"
              onClick={onOpenReconciliation}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition"
            >
              Reconciliation Centre &rarr;
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <select
            value={exportDataset}
            onChange={e => setExportDataset(e.target.value as ExportDataset)}
            aria-label="Export dataset"
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-semibold text-xs"
          >
            <option value="executive">Executive Summary</option>
            <option value="services">Service Profitability</option>
            <option value="providers">Provider Performance</option>
            <option value="alerts">Financial Alerts</option>
            <option value="expenses">Expenses &amp; Income</option>
          </select>
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExport('xls')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {toast && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 text-xs font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {toast}
          </span>
          <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-200 text-xs font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={loadActiveTab} className="underline">
            Retry
          </button>
        </div>
      )}

      {loading && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
          Loading verified accounting records&hellip;
        </div>
      )}

      {/* TAB 1: EXECUTIVE & TRENDS */}
      {!loading && subTab === 'executive' && execData && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {executiveCards.map(c => (
              <div
                key={c.label}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5"
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {c.label}
                </p>
                <p className={`text-lg font-extrabold font-mono mt-1 ${c.tone}`}>{c.value}</p>
                {c.sub && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{c.sub}</p>
                )}
              </div>
            ))}
          </div>

          {/* Daily Revenue vs Provider Cost vs Net Profit SVG Chart (Real Accounting Data Only) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Daily Revenue, Provider Cost &amp; Net Profit Trend
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Window: {dateFrom} &rarr; {dateTo} (Africa/Lagos) &bull; Actual ledger entries only
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Revenue
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-400 inline-block" /> Provider Cost
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" /> Net Profit
                </span>
              </div>
            </div>

            {trend.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                No accounting entries recorded in the selected date window.
              </p>
            ) : (
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${Math.max(640, trend.length * 36)} 210`}
                  className="w-full h-52 min-w-[540px]"
                  role="img"
                  aria-label="Daily accounting trend chart"
                >
                  <line x1="0" y1="175" x2={Math.max(640, trend.length * 36)} y2="175" stroke="currentColor" className="text-slate-200 dark:text-slate-800" strokeWidth="1" />
                  {trend.map((d, idx) => {
                    const xBase = idx * 36 + 8;
                    const revH = Math.max(1, (Math.max(0, Number(d.revenue || 0)) / maxTrendVal) * 155);
                    const costH = Math.max(1, (Math.max(0, Number(d.provider_cost || 0)) / maxTrendVal) * 155);
                    const profVal = Number(d.net_profit || 0);
                    const profH = Math.max(1, (Math.abs(profVal) / maxTrendVal) * 155);
                    return (
                      <g key={d.date}>
                        <title>
                          {`${d.date} | Rev: ${fmtNgn(d.revenue)} | Cost: ${fmtNgn(d.provider_cost)} | Net: ${fmtNgn(d.net_profit)} | Tx: ${d.tx_count}`}
                        </title>
                        <rect x={xBase} y={175 - revH} width="8" height={revH} rx="2" className="fill-emerald-500" />
                        <rect x={xBase + 9} y={175 - costH} width="8" height={costH} rx="2" className="fill-slate-400 dark:fill-slate-600" />
                        <rect
                          x={xBase + 18}
                          y={175 - profH}
                          width="8"
                          height={profH}
                          rx="2"
                          className={profVal >= 0 ? 'fill-blue-600' : 'fill-red-500'}
                        />
                        {(trend.length <= 16 || idx % Math.ceil(trend.length / 12) === 0) && (
                          <text
                            x={xBase + 13}
                            y="194"
                            textAnchor="middle"
                            className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
                          >
                            {String(d.date).slice(5)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>

          {/* Top Services, Loss-Making Services & Expense Categories */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                Top Profitable Services
              </h4>
              {(execData.top_profitable_services || []).length === 0 ? (
                <p className="text-xs text-slate-500">No profitable service data in range.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {execData.top_profitable_services.slice(0, 6).map((s: any) => (
                    <li key={s.service_domain} className="py-2 flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{s.label || s.service_domain}</span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">{fmtNgn(s.net_contribution)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-red-700 dark:text-red-400">
                Loss-Making Services
              </h4>
              {(execData.loss_making_services || []).length === 0 ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                  No negative-margin services detected in this window.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {execData.loss_making_services.slice(0, 6).map((s: any) => (
                    <li key={s.service_domain} className="py-2 flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{s.label || s.service_domain}</span>
                      <span className="font-mono font-bold text-red-600 dark:text-red-400">{fmtNgn(s.net_contribution)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                Operating Expenses by Category
              </h4>
              {expenseCats.length === 0 ? (
                <p className="text-xs text-slate-500">No operating expenses recorded in range.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {expenseCats.slice(0, 8).map((c: any) => (
                    <li key={c.category || c.label} className="py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-300 truncate">{c.label || c.category}</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">{fmtNgn(c.total_amount ?? c.total ?? c.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SERVICE-BY-SERVICE PROFITABILITY */}
      {!loading && subTab === 'services' && servicesData && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Service-by-Service Profitability
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any service row to inspect paginated underlying accounting transactions.
              </p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={serviceSearch}
                onChange={e => setServiceSearch(e.target.value)}
                placeholder="Filter service..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="text-left px-3 py-2.5">Service</th>
                  <th className="text-right px-3 py-2.5">Tx (OK/Fail)</th>
                  <th className="text-right px-3 py-2.5">Net Revenue</th>
                  <th className="text-right px-3 py-2.5">Refunds</th>
                  <th className="text-right px-3 py-2.5">Ext. Cost</th>
                  <th className="text-right px-3 py-2.5">Int. Cost</th>
                  <th className="text-right px-3 py-2.5">Gross Profit</th>
                  <th className="text-right px-3 py-2.5">Margin %</th>
                  <th className="text-right px-3 py-2.5">Loss</th>
                  <th className="text-left px-3 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredServices.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                      No service records match the filter.
                    </td>
                  </tr>
                ) : (
                  filteredServices.map(s => (
                    <tr
                      key={s.service_domain}
                      onClick={() => openServiceDrilldown(s.service_domain, s.label || s.service_domain)}
                      className="cursor-pointer hover:bg-blue-50/60 dark:hover:bg-blue-950/30 transition"
                    >
                      <td className="px-3 py-2.5 font-bold text-blue-700 dark:text-blue-400">
                        {s.label || s.service_domain}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 dark:text-slate-300">
                        {fmtInt(s.total_transactions)} ({fmtInt(s.successful_transactions)}/{fmtInt(s.failed_transactions)})
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-white">
                        {fmtNgn(s.net_service_revenue)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-amber-700 dark:text-amber-400">
                        {fmtNgn(s.total_refunds)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 dark:text-slate-300">
                        {fmtNgn(s.external_provider_costs)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 dark:text-slate-300">
                        {fmtNgn(s.internal_fulfilment_costs)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-bold ${
                          Number(s.gross_profit || 0) >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {fmtNgn(s.gross_profit)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">
                        {Number(s.profit_margin_percent || 0).toFixed(2)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-red-600 dark:text-red-400">
                        {Number(s.confirmed_loss || 0) > 0 ? fmtNgn(s.confirmed_loss) : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
                          {s.reconciliation_status || 'ok'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PROVIDER PERFORMANCE */}
      {!loading && subTab === 'providers' && providersData && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Provider Expenditure &amp; Performance
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Live upstream wallet balances are shown only when a verified provider balance endpoint is available; unverified balances remain explicitly marked N/A and are never invented.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="text-left px-3 py-2.5">Provider</th>
                  <th className="text-right px-3 py-2.5">Volume</th>
                  <th className="text-right px-3 py-2.5">Success %</th>
                  <th className="text-right px-3 py-2.5">Customer Rev</th>
                  <th className="text-right px-3 py-2.5">Provider Cost</th>
                  <th className="text-right px-3 py-2.5">Internal Cost</th>
                  <th className="text-right px-3 py-2.5">Refunds</th>
                  <th className="text-right px-3 py-2.5">Net Profit</th>
                  <th className="text-right px-3 py-2.5">Live Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(providersData.providers || []).length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                      No provider activity recorded in this window.
                    </td>
                  </tr>
                ) : (
                  providersData.providers.map((p: any) => (
                    <tr key={p.provider_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2.5">
                        <p className="font-bold text-slate-900 dark:text-white">{p.provider_name}</p>
                        {Array.isArray(p.services_supplied) && p.services_supplied.length > 0 && (
                          <p className="text-[10px] text-slate-500">{p.services_supplied.join(', ')}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">
                        {fmtInt(p.transaction_volume)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">
                        {Number(p.success_rate_percent || 0).toFixed(1)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">{fmtNgn(p.customer_revenue)}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{fmtNgn(p.provider_costs)}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{fmtNgn(p.internal_costs)}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-amber-700 dark:text-amber-400">
                        {fmtNgn(p.refunds_amount)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-bold ${
                          Number(p.net_profit || 0) >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {fmtNgn(p.net_profit)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        {p.balance_endpoint_available && p.live_balance !== null
                          ? fmtNgn(p.live_balance)
                          : 'N/A (not fetched)'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: FINANCIAL SHORTAGE ALERTS */}
      {!loading && subTab === 'alerts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Automated Financial Shortage &amp; Integrity Alerts
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Deduplicated by trigger key. Scans negative-margin plans, airtime discounts, wallet drift, duplicate refunds, and incomplete cost separation.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={alertStatusFilter}
                onChange={e => setAlertStatusFilter(e.target.value)}
                aria-label="Filter alert status"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="">All Statuses</option>
                <option value="open">Open</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="investigating">Investigating</option>
                <option value="resolved">Resolved</option>
                <option value="dismissed">Dismissed</option>
              </select>
              <select
                value={alertSeverityFilter}
                onChange={e => setAlertSeverityFilter(e.target.value)}
                aria-label="Filter alert severity"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="info">Info</option>
              </select>
              {canManageAlerts && (
                <button
                  type="button"
                  disabled={scanning}
                  onClick={handleRunScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-700 text-white font-bold hover:bg-blue-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? 'Scanning…' : 'Run Shortage Scan'}
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {alerts.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                No financial alerts found for the selected filters.
              </p>
            ) : (
              alerts.map(a => (
                <div key={a.id} className="p-4 flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${severityClass(a.severity)}`}>
                        {a.severity}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase border ${statusClass(a.status)}`}>
                        {a.status}
                      </span>
                      {a.service_domain && (
                        <span className="text-[10px] font-mono text-slate-500 uppercase">
                          {a.service_domain}
                        </span>
                      )}
                      {a.transaction_reference && (
                        <span className="text-[10px] font-mono text-slate-500">
                          Ref: {a.transaction_reference}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-extrabold text-slate-900 dark:text-white">{a.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{a.explanation}</p>
                    {(a.difference_amount !== null && a.difference_amount !== undefined) && (
                      <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                        Expected: {fmtNgn(a.expected_amount)} &bull; Recorded: {fmtNgn(a.recorded_amount)} &bull; Diff:{' '}
                        <strong className="text-red-600 dark:text-red-400">{fmtNgn(a.difference_amount)}</strong>
                      </p>
                    )}
                    {a.assigned_to_name && (
                      <p className="text-[11px] text-slate-500">Assigned to: {a.assigned_to_name}</p>
                    )}
                    {a.investigation_notes && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 rounded-lg px-2.5 py-1.5 border border-slate-200 dark:border-slate-800">
                        Notes: {a.investigation_notes}
                      </p>
                    )}
                  </div>
                  {canManageAlerts && (
                    <button
                      type="button"
                      onClick={() => openAlertEditor(a)}
                      className="shrink-0 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Manage
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: PERIODIC REPORTS (DAILY / WEEKLY / MONTHLY / YEARLY) */}
      {!loading && subTab === 'reports' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['daily', 'weekly', 'monthly', 'yearly'] as PeriodType[]).map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setReportPeriod(p)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize border transition ${
                    reportPeriod === p
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {p}
                </button>
              ))}
              <input
                type="date"
                value={reportDate}
                onChange={e => setReportDate(e.target.value)}
                aria-label="Anchor date"
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
            </div>

            {canSendReports && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={sendingReport}
                  onClick={() => handleSendPeriodicEmail(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {sendingReport ? 'Sending…' : 'Send Report Email'}
                </button>
                <button
                  type="button"
                  disabled={sendingReport}
                  onClick={() => handleSendPeriodicEmail(true)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  Force Resend
                </button>
              </div>
            )}
          </div>

          {reportData && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <p className="text-[11px] font-mono uppercase text-blue-700 dark:text-blue-400 font-bold">
                    Key: {reportData.report_key} &bull; {reportData.timezone}
                  </p>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white capitalize">
                    {reportData.period_type} Executive Accounting Brief ({reportData.period_start} &rarr; {reportData.period_end})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Compared against {reportData.previous_period_start} &rarr; {reportData.previous_period_end}
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Generated: {reportData.generated_at_lagos}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Revenue vs Previous</p>
                  <p className="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                    {fmtNgn(reportData.kpis?.total_service_revenue)}
                  </p>
                  <p
                    className={`text-[11px] font-mono inline-flex items-center gap-0.5 mt-0.5 ${
                      Number(reportData.comparison?.revenue_delta || 0) >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {Number(reportData.comparison?.revenue_delta || 0) >= 0 ? (
                      <ArrowUpRight className="w-3 h-3" />
                    ) : (
                      <ArrowDownRight className="w-3 h-3" />
                    )}
                    {fmtNgn(reportData.comparison?.revenue_delta)}
                    {reportData.comparison?.revenue_change_percent !== null &&
                      reportData.comparison?.revenue_change_percent !== undefined &&
                      ` (${reportData.comparison.revenue_change_percent}%)`}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Net Profit vs Previous</p>
                  <p className="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                    {fmtNgn(reportData.kpis?.net_profit)}
                  </p>
                  <p
                    className={`text-[11px] font-mono inline-flex items-center gap-0.5 mt-0.5 ${
                      Number(reportData.comparison?.net_profit_delta || 0) >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {Number(reportData.comparison?.net_profit_delta || 0) >= 0 ? (
                      <ArrowUpRight className="w-3 h-3" />
                    ) : (
                      <ArrowDownRight className="w-3 h-3" />
                    )}
                    {fmtNgn(reportData.comparison?.net_profit_delta)}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Operating Expenses</p>
                  <p className="text-base font-extrabold font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                    {fmtNgn(reportData.kpis?.operating_expenses)}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Prev: {fmtNgn(reportData.comparison?.previous_expenses)}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Refunds &amp; Open Alerts</p>
                  <p className="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">
                    {fmtNgn(reportData.kpis?.refunds)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Prev: {fmtNgn(reportData.comparison?.previous_refunds)} &bull; Alerts: {fmtInt(reportData.kpis?.open_alerts_count)}
                  </p>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Note: The existing daily 12:00 PM WAT midday email report remains active in Module 10 (<code>daily_accounting_report.php</code>). Weekly, monthly, and yearly reports run via <code>periodic_accounting_reports.php</code> with duplicate-dispatch protection.
              </p>
            </div>
          )}
        </div>
      )}

      {/* SERVICE TRANSACTION DRILL-DOWN MODAL */}
      {drillDomain && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {drillLabel} &mdash; Underlying Transactions
                </h4>
                <p className="text-[11px] text-slate-500">
                  {dateFrom} &rarr; {dateTo} &bull; Total matching: {fmtInt(drillData?.total ?? 0)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrillDomain(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <input
                type="text"
                value={drillSearch}
                onChange={e => setDrillSearch(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    setDrillPage(1);
                    loadDrilldown(drillDomain, 1, drillSearch);
                  }
                }}
                placeholder="Search reference or description..."
                className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  setDrillPage(1);
                  loadDrilldown(drillDomain, 1, drillSearch);
                }}
                className="px-3 py-1.5 rounded-xl bg-blue-700 text-white text-xs font-bold"
              >
                Search
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              {drillLoading ? (
                <p className="p-8 text-center text-xs text-slate-500">Loading transactions&hellip;</p>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-[10px] uppercase text-slate-500 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2">Date</th>
                      <th className="text-left px-3 py-2">Reference</th>
                      <th className="text-left px-3 py-2">Description</th>
                      <th className="text-right px-3 py-2">Revenue</th>
                      <th className="text-right px-3 py-2">Cost</th>
                      <th className="text-right px-3 py-2">Net Impact</th>
                      <th className="text-left px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(drillData?.transactions || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No transactions found.
                        </td>
                      </tr>
                    ) : (
                      drillData.transactions.map((t: any) => (
                        <tr key={t.id || t.reference}>
                          <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                            {String(t.occurred_at || t.created_at || '').slice(0, 16)}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px]">{t.reference}</td>
                          <td className="px-3 py-2 max-w-xs truncate">{t.description || t.entry_category}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmtNgn(t.revenue_amount)}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmtNgn(t.cost_amount)}</td>
                          <td
                            className={`px-3 py-2 text-right font-mono font-bold ${
                              Number(t.net_profit_impact || 0) >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {fmtNgn(t.net_profit_impact)}
                          </td>
                          <td className="px-3 py-2 text-[11px]">{t.reconciliation_status || t.status || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-500">Page {drillPage}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={drillPage <= 1 || drillLoading}
                  onClick={() => {
                    const next = drillPage - 1;
                    setDrillPage(next);
                    loadDrilldown(drillDomain, next, drillSearch);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={
                    drillLoading ||
                    drillPage * (drillData?.limit || 25) >= Number(drillData?.total || 0)
                  }
                  onClick={() => {
                    const next = drillPage + 1;
                    setDrillPage(next);
                    loadDrilldown(drillDomain, next, drillSearch);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ALERT WORKFLOW MODAL */}
      {editingAlert && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAlert}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Update Financial Alert
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">{editingAlert.title}</p>
              </div>
              <button type="button" onClick={() => setEditingAlert(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block">
                <span className="font-bold text-slate-700 dark:text-slate-300">Status</span>
                <select
                  value={alertFormStatus}
                  onChange={e => setAlertFormStatus(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="investigating">Investigating</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </select>
              </label>

              <label className="block">
                <span className="font-bold text-slate-700 dark:text-slate-300">Assign To (Name / Email)</span>
                <input
                  type="text"
                  value={alertFormAssignee}
                  onChange={e => setAlertFormAssignee(e.target.value)}
                  placeholder="e.g. Finance Officer"
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </label>

              <label className="block">
                <span className="font-bold text-slate-700 dark:text-slate-300">Investigation Notes</span>
                <textarea
                  rows={3}
                  value={alertFormNotes}
                  onChange={e => setAlertFormNotes(e.target.value)}
                  placeholder="Document root cause, provider ticket, or verification evidence..."
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </label>

              {(alertFormStatus === 'resolved' || alertFormStatus === 'dismissed') && (
                <label className="block">
                  <span className="font-bold text-slate-700 dark:text-slate-300">Resolution Summary</span>
                  <input
                    type="text"
                    value={alertFormResolution}
                    onChange={e => setAlertFormResolution(e.target.value)}
                    placeholder="Summary of resolution or dismissal reason"
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingAlert(null)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAlert}
                className="px-4 py-1.5 rounded-xl bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 disabled:opacity-50"
              >
                {savingAlert ? 'Saving…' : 'Save Update'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
