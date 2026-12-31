import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  Archive,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Lock,
  Mail,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

type SubTab = 'overview' | 'providers' | 'users' | 'logs' | 'archives' | 'settings';

interface GainLossWindow {
  start_date: string;
  end_date: string;
  total_count: number;
  completed_count: number;
  pending_count: number;
  failed_count: number;
  revenue: number;
  provider_cost: number;
  net_profit_loss: number;
  outcome: 'gain' | 'loss' | 'break_even';
}

const formatNaira = (val: unknown): string => {
  const num = Number(val || 0);
  const abs = Math.abs(num).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-₦${abs}` : `₦${abs}`;
};

const statusColor = (status: string): string => {
  if (status === 'completed') return 'text-emerald-700 dark:text-emerald-400';
  if (status === 'failed') return 'text-red-700 dark:text-red-400';
  return 'text-amber-700 dark:text-amber-400';
};

const methodLabel = (method?: string): string => {
  if (method === 'HAMBAK_MANUAL') return 'HAMBAK MANUAL';
  if (method === 'INTERNAL_SERVICE') return 'INTERNAL SERVICE';
  if (method === 'FALLBACK_REASSIGNED') return 'FALLBACK / REASSIGNED';
  return 'EXTERNAL PROVIDER';
};

const sourceLabel = (sourceTable?: string): string => {
  switch (sourceTable) {
    case 'verification_records': return 'Verification Order';
    case 'modification_requests': return 'Modification Order';
    case 'enrolment_orders': return 'Enrolment Order';
    case 'telecom_orders': return 'VTU / Telecom Order';
    case 'printing_orders': return 'Printing Order';
    case 'kyc_submissions': return 'KYC Submission';
    case 'payment_records': return 'Payment Gateway';
    case 'admin_ops_transactions': return 'Admin Ops';
    case 'wallet_ledger': return 'Wallet Ledger';
    case 'transactions': return 'Wallet Transaction';
    case 'activity_footprints': return 'Customer Action';
    case 'provider_logs': return 'Provider API Call';
    case 'provider_routing_decisions': return 'Routing Audit';
    case 'neco_batch_payments': return 'NECO Batch';
    case 'academy_payments': return 'Academy Payment';
    case 'accounting_physical_sales': return 'Counter POS';
    case 'referrals': return 'Referral';
    case 'referral_rewards': return 'Referral Reward';
    case 'ProductOrder': return 'Store Order';
    case 'PaymentTransaction': return 'Store Payment';
    default: return sourceTable || 'Activity';
  }
};

export const GlobalServiceActivityTab: React.FC = () => {
  const { user } = useAuth();
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [summaryMode, setSummaryMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [dashboard, setDashboard] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [copiedCron, setCopiedCron] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Logs & filters
  const [logsData, setLogsData] = useState<{ rows: any[]; total: number; page: number; pages: number }>({
    rows: [],
    total: 0,
    page: 1,
    pages: 1,
  });
  const [logsLoading, setLogsLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterProvider, setFilterProvider] = useState('');
  const [filterMethod, setFilterMethod] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterActor, setFilterActor] = useState('');
  const [reassignedOnly, setReassignedOnly] = useState(false);

  // Single Transaction Audit Drawer
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedTx, setSelectedTx] = useState<any | null>(null);

  // Archive Modal
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [archiveSendEmail, setArchiveSendEmail] = useState(true);
  const [archiveClearMonth, setArchiveClearMonth] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');

  // Settings
  const [autoArchiveEnabled, setAutoArchiveEnabled] = useState(true);
  const [extraEmail, setExtraEmail] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const loadDashboard = useCallback(async (opts?: { month?: string; df?: string; dt?: string; sync?: boolean }) => {
    setLoading(true);
    try {
      const m = opts?.month !== undefined ? opts.month : selectedMonth;
      const df = opts?.df !== undefined ? opts.df : dateFrom;
      const dt = opts?.dt !== undefined ? opts.dt : dateTo;
      const res = await api.getGlobalActivityDashboard({
        month: m || undefined,
        date_from: df || undefined,
        date_to: dt || undefined,
        sync: opts?.sync ?? false,
      });
      if (res?.success && res?.data) {
        setDashboard(res.data);
        if (!selectedMonth && res.data.selected_month) {
          setSelectedMonth(res.data.selected_month);
        }
        if (res.data.settings) {
          setAutoArchiveEnabled(Boolean(res.data.settings.auto_archive_enabled));
          setExtraEmail(String(res.data.settings.extra_recipient_email || ''));
        }
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed loading Global Service Activity.' });
    } finally {
      setLoading(false);
    }
  }, [selectedMonth, dateFrom, dateTo]);

  const loadLogs = useCallback(async (page = 1) => {
    setLogsLoading(true);
    try {
      const res = await api.getGlobalActivityLogs({
        month: !dateFrom && !dateTo ? selectedMonth || undefined : undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        category: filterCategory || undefined,
        provider: filterProvider || undefined,
        execution_method: filterMethod || undefined,
        reassigned_only: reassignedOnly || undefined,
        status: filterStatus || undefined,
        actor_type: filterActor || undefined,
        search: search.trim() || undefined,
        page,
        limit: 40,
      });
      if (res?.success && res?.data) {
        setLogsData(res.data);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed loading activity logs.' });
    } finally {
      setLogsLoading(false);
    }
  }, [selectedMonth, dateFrom, dateTo, filterCategory, filterProvider, filterMethod, reassignedOnly, filterStatus, filterActor, search]);

  useEffect(() => {
    if (user?.role === 'superadmin') {
      void loadDashboard({ month: '', sync: true });
    }
  }, [user?.role]);

  useEffect(() => {
    if (user?.role === 'superadmin' && subTab === 'logs' && (selectedMonth || dateFrom || dateTo)) {
      void loadLogs(1);
    }
  }, [user?.role, subTab, selectedMonth, dateFrom, dateTo, filterCategory, filterProvider, filterMethod, reassignedOnly, filterStatus, filterActor]);

  if (user?.role !== 'superadmin') {
    return null;
  }

  const handleOpenDetail = async (txId: string) => {
    setDetailLoading(true);
    setSelectedTx({ id: txId, _loading: true });
    try {
      const res = await api.getGlobalActivityLogDetail(txId);
      if (res?.success && res?.data) {
        setSelectedTx(res.data);
      } else {
        setSelectedTx(null);
      }
    } catch (err: any) {
      setSelectedTx(null);
      setFeedback({ type: 'error', message: err?.message || 'Unable to load transaction details.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.syncGlobalActivity();
      setFeedback({ type: 'success', message: res?.message || 'All platform service records synchronized.' });
      await loadDashboard({ sync: false });
      if (subTab === 'logs') await loadLogs(1);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Sync failed.' });
    } finally {
      setSyncing(false);
    }
  };

  const handleApplyDateRange = async () => {
    await loadDashboard({ df: dateFrom, dt: dateTo, sync: false });
    if (subTab === 'logs') await loadLogs(1);
  };

  const handleClearDateRange = async () => {
    setDateFrom('');
    setDateTo('');
    await loadDashboard({ df: '', dt: '', sync: false });
    if (subTab === 'logs') await loadLogs(1);
  };

  const handleMonthChange = async (month: string) => {
    setSelectedMonth(month);
    setDateFrom('');
    setDateTo('');
    await loadDashboard({ month, df: '', dt: '', sync: false });
  };

  const handleGenerateArchive = async () => {
    if (!selectedMonth) return;
    setArchiving(true);
    setFeedback(null);
    try {
      const res = await api.generateGlobalActivityArchive({
        month: selectedMonth,
        send_email: archiveSendEmail,
        clear_after_verify: archiveClearMonth,
        confirm_phrase: archiveClearMonth ? confirmPhrase.trim() : undefined,
      });
      setFeedback({ type: 'success', message: res?.message || 'Verified archive generated successfully.' });
      setArchiveModalOpen(false);
      setArchiveClearMonth(false);
      setConfirmPhrase('');
      await loadDashboard({ sync: false });
      setSubTab('archives');
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Archive generation failed.' });
    } finally {
      setArchiving(false);
    }
  };

  const handleDownload = async (archiveId: string, format: 'pdf' | 'xlsx' | 'json', filename: string) => {
    try {
      await api.downloadGlobalActivityArchive(archiveId, format, filename);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || `Failed downloading ${format.toUpperCase()} file.` });
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setFeedback(null);
    try {
      const res = await api.updateGlobalActivitySettings({
        auto_archive_enabled: autoArchiveEnabled,
        extra_recipient_email: extraEmail.trim(),
      });
      setFeedback({ type: 'success', message: res?.message || 'Reporting settings saved.' });
      await loadDashboard({ sync: false });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed saving settings.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCopyCron = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCron(true);
      setTimeout(() => setCopiedCron(false), 2000);
    } catch {
      setFeedback({ type: 'error', message: 'Copy manually from the command box below.' });
    }
  };

  const renderGainLossCard = (title: string, w?: GainLossWindow) => {
    if (!w) return null;
    const isLoss = w.outcome === 'loss';
    const isGain = w.outcome === 'gain';
    const valueColor = isGain
      ? 'text-emerald-700 dark:text-emerald-400'
      : isLoss
      ? 'text-red-700 dark:text-red-400'
      : 'text-slate-900 dark:text-white';
    return (
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-400">{title}</p>
          {isGain ? (
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          ) : isLoss ? (
            <TrendingDown className="w-4 h-4 text-red-600 dark:text-red-400" />
          ) : (
            <Activity className="w-4 h-4 text-slate-400" />
          )}
        </div>
        <p className={`text-xl font-bold tabular-nums mt-1.5 ${valueColor}`}>{formatNaira(w.net_profit_loss)}</p>
        <p className="text-[10px] font-semibold uppercase tracking-wide mt-0.5 text-slate-500">
          {isGain ? 'Net Gain' : isLoss ? 'Net Loss' : 'Break-Even'} &bull; {w.total_count} txns
        </p>
        <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex justify-between tabular-nums">
          <span>Rev: <strong className="text-slate-900 dark:text-slate-200">{formatNaira(w.revenue)}</strong></span>
          <span>Cost: <strong className="text-slate-900 dark:text-slate-200">{formatNaira(w.provider_cost)}</strong></span>
        </div>
      </div>
    );
  };

  const isActiveCurrentMonth = dashboard && selectedMonth === dashboard.current_month;

  return (
    <div className="space-y-4">
      {/* Compact Toolbar */}
      <div className="p-3.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400 mr-1">
            <Lock className="w-3.5 h-3.5" /> Super Admin
          </span>
          {dashboard?.available_months && (
            <select
              value={selectedMonth}
              onChange={(e) => void handleMonthChange(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              {dashboard.available_months.map((m: string) => (
                <option key={m} value={m}>
                  {m}{m === dashboard.current_month ? ' (Current)' : ''}
                </option>
              ))}
            </select>
          )}
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            title="Start date"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            title="End date"
          />
          <button
            type="button"
            onClick={() => void handleApplyDateRange()}
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 dark:bg-slate-700 text-white hover:bg-slate-700"
          >
            Apply Range
          </button>
          <button
            type="button"
            onClick={() => {
              const todayWat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
              setDateFrom(todayWat);
              setDateTo(todayWat);
              void loadDashboard({ df: todayWat, dt: todayWat, sync: true });
            }}
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Today
          </button>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => void handleClearDateRange()}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white underline"
            >
              Reset
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 border border-slate-300 dark:border-slate-700 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setArchiveClearMonth(false);
              setConfirmPhrase('');
              setArchiveModalOpen(true);
            }}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Archive</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl flex items-center justify-between text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
              : 'bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
          <button type="button" onClick={() => setFeedback(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {loading && !dashboard ? (
        <div className="py-16 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-600" />
          <p className="text-xs">Synchronizing global platform activity &amp; provider routing logs...</p>
        </div>
      ) : dashboard ? (
        <>
          {/* Gain / Loss KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {renderGainLossCard('Today (WAT)', dashboard.gain_loss?.today)}
            {renderGainLossCard('This Week', dashboard.gain_loss?.this_week)}
            {renderGainLossCard('This Month', dashboard.gain_loss?.this_month)}
            {renderGainLossCard(
              dateFrom && dateTo ? `${dateFrom} → ${dateTo}` : `Selected (${dashboard.selected_month})`,
              dashboard.gain_loss?.selected_month
            )}
          </div>

          {/* Actor + Reassignment Summary Line */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-5">
              <span className="text-slate-600 dark:text-slate-400">
                Customer: <strong className="text-slate-900 dark:text-white">{dashboard.actor_split?.customer_actions ?? 0}</strong>
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                Staff / Admin: <strong className="text-slate-900 dark:text-white">{dashboard.actor_split?.staff_actions ?? 0}</strong>
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                Reassigned / Fallback:{' '}
                <strong className={Number(dashboard.actor_split?.reassigned_count || 0) > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-white'}>
                  {dashboard.actor_split?.reassigned_count ?? 0}
                </strong>
              </span>
            </div>
            <span className="text-[11px] text-slate-500">
              Automation: <strong className="text-slate-700 dark:text-slate-300">{dashboard.automation_status?.last_cron_status === 'success' ? 'Active' : 'Awaiting cPanel Cron'}</strong>
            </span>
          </div>

          {/* Sub Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'overview', label: 'Period Summary', icon: Activity },
                { id: 'providers', label: 'Provider Performance', icon: TrendingUp },
                { id: 'logs', label: 'All Transactions', icon: Search },
                { id: 'users', label: 'User Activity', icon: Users },
                { id: 'archives', label: `Archives (${dashboard.archives?.length ?? 0})`, icon: Archive },
                { id: 'settings', label: 'Automation & Settings', icon: Settings },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`px-3 py-2 text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 border-b-2 transition ${
                    active
                      ? 'border-indigo-600 text-indigo-700 dark:text-indigo-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Period Summary */}
          {subTab === 'overview' && (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">Daily / Weekly / Monthly Summary</h4>
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
                    {(['daily', 'weekly', 'monthly'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSummaryMode(m)}
                        className={`px-3 py-1 font-semibold capitalize ${
                          summaryMode === m ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-4">Period</th>
                        <th className="py-2.5 px-3">Total</th>
                        <th className="py-2.5 px-3">OK</th>
                        <th className="py-2.5 px-3">Pend</th>
                        <th className="py-2.5 px-3">Fail</th>
                        <th className="py-2.5 px-3 text-right">Revenue</th>
                        <th className="py-2.5 px-3 text-right">Cost</th>
                        <th className="py-2.5 px-4 text-right">Gain / Loss</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(summaryMode === 'daily' ? dashboard.daily_summary : summaryMode === 'weekly' ? dashboard.weekly_summary : dashboard.monthly_summary)?.map((row: any, i: number) => {
                        const pl = Number(row.profit_loss || 0);
                        const lbl = summaryMode === 'daily' ? row.day : summaryMode === 'weekly' ? `${row.week_start} → ${row.week_end}` : row.month;
                        return (
                          <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">{lbl}</td>
                            <td className="py-2.5 px-3">{row.total_count}</td>
                            <td className="py-2.5 px-3 text-emerald-700 dark:text-emerald-400">{row.completed_count}</td>
                            <td className="py-2.5 px-3 text-amber-700 dark:text-amber-400">{row.pending_count}</td>
                            <td className="py-2.5 px-3 text-red-700 dark:text-red-400">{row.failed_count}</td>
                            <td className="py-2.5 px-3 text-right">{formatNaira(row.revenue)}</td>
                            <td className="py-2.5 px-3 text-right">{formatNaira(row.provider_cost)}</td>
                            <td className={`py-2.5 px-4 text-right font-bold ${pl > 0 ? 'text-emerald-700 dark:text-emerald-400' : pl < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>
                              {formatNaira(pl)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">Service Categories</h4>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-4">Category</th>
                        <th className="py-2.5 px-3">Total</th>
                        <th className="py-2.5 px-3">OK / Pend / Fail</th>
                        <th className="py-2.5 px-3 text-right">Revenue</th>
                        <th className="py-2.5 px-3 text-right">Cost</th>
                        <th className="py-2.5 px-4 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {(dashboard.categories || []).map((c: any, i: number) => (
                        <tr key={i}>
                          <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">{c.category}</td>
                          <td className="py-2.5 px-3">{c.total_count}</td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{c.completed_count} / {c.pending_count} / {c.failed_count}</td>
                          <td className="py-2.5 px-3 text-right">{formatNaira(c.revenue)}</td>
                          <td className="py-2.5 px-3 text-right">{formatNaira(c.provider_cost)}</td>
                          <td className="py-2.5 px-4 text-right font-semibold">{formatNaira(c.profit_loss)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Provider Performance Report */}
          {subTab === 'providers' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">Provider Performance Report (Assigned vs. Executed)</h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Click any provider to filter its individual transactions and inspect assignment vs. actual execution.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4">Provider</th>
                      <th className="py-2.5 px-3">Method</th>
                      <th className="py-2.5 px-2 text-right">Assigned</th>
                      <th className="py-2.5 px-2 text-right">Executed</th>
                      <th className="py-2.5 px-2 text-right">Reasgn In/Out</th>
                      <th className="py-2.5 px-3 text-center">OK / P / F</th>
                      <th className="py-2.5 px-3 text-right">Success / Fail %</th>
                      <th className="py-2.5 px-3 text-right">Cost</th>
                      <th className="py-2.5 px-3 text-right">Revenue</th>
                      <th className="py-2.5 px-4 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {(dashboard.providers || []).map((p: any, i: number) => {
                      const pl = Number(p.profit_loss || 0);
                      return (
                        <tr
                          key={i}
                          onClick={() => {
                            setFilterProvider(p.provider);
                            setSubTab('logs');
                          }}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-slate-900 dark:text-white">{p.provider_name || p.provider}</div>
                            <div className="text-[10px] font-mono text-slate-500">{p.provider}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                            {methodLabel(p.execution_method)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-medium">{p.assigned_count ?? 0}</td>
                          <td className="py-2.5 px-2 text-right font-semibold text-slate-900 dark:text-white">{p.executed_count ?? p.total_count}</td>
                          <td className="py-2.5 px-2 text-right text-amber-700 dark:text-amber-400">
                            {p.reassigned_in_count ?? 0} / {p.reassigned_out_count ?? 0}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span className="text-emerald-700 dark:text-emerald-400">{p.completed_count}</span>
                            {' / '}
                            <span className="text-amber-700 dark:text-amber-400">{p.pending_count}</span>
                            {' / '}
                            <span className="text-red-700 dark:text-red-400">{p.failed_count}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{Number(p.success_rate || 0).toFixed(1)}%</span>
                            {' / '}
                            <span className="text-red-700 dark:text-red-400">{Number(p.failure_rate || 0).toFixed(1)}%</span>
                          </td>
                          <td className="py-2.5 px-3 text-right">{formatNaira(p.provider_cost)}</td>
                          <td className="py-2.5 px-3 text-right">{formatNaira(p.revenue)}</td>
                          <td className={`py-2.5 px-4 text-right font-bold ${pl > 0 ? 'text-emerald-700 dark:text-emerald-400' : pl < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>
                            {formatNaira(pl)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* All Transactions Feed */}
          {subTab === 'logs' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void loadLogs(1)}
                    placeholder="Search reference, provider ref, service, customer..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                </div>
                <select value={filterProvider} onChange={(e) => setFilterProvider(e.target.value)} className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                  <option value="">All Providers</option>
                  {(dashboard.providers || []).map((p: any) => (
                    <option key={p.provider} value={p.provider}>{p.provider_name || p.provider}</option>
                  ))}
                </select>
                <select value={filterMethod} onChange={(e) => setFilterMethod(e.target.value)} className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                  <option value="">All Methods</option>
                  <option value="EXTERNAL_PROVIDER">External Provider</option>
                  <option value="HAMBAK_MANUAL">HAMBAK Manual</option>
                  <option value="INTERNAL_SERVICE">Internal Service</option>
                  <option value="FALLBACK_REASSIGNED">Fallback / Reassigned</option>
                </select>
                <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                  <option value="">All Categories</option>
                  {(dashboard.categories || []).map((c: any) => (
                    <option key={c.category} value={c.category}>{c.category}</option>
                  ))}
                </select>
                <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                  <option value="">All Statuses</option>
                  <option value="completed">Completed</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                </select>
                <select value={filterActor} onChange={(e) => setFilterActor(e.target.value)} className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                  <option value="">All Actors</option>
                  <option value="customer">Customer</option>
                  <option value="staff">Staff / Admin</option>
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer px-1">
                  <input type="checkbox" checked={reassignedOnly} onChange={(e) => setReassignedOnly(e.target.checked)} className="accent-amber-600" />
                  <span>Reassigned only</span>
                </label>
                <button type="button" onClick={() => void loadLogs(1)} className="px-3 py-1.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg">
                  Filter
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3">Date / Time</th>
                      <th className="py-2.5 px-3">Service / Customer</th>
                      <th className="py-2.5 px-3">Assigned → Executed Provider</th>
                      <th className="py-2.5 px-3">Provider Ref</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Charge / Cost / Net</th>
                      <th className="py-2.5 px-3 text-right">Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {logsLoading ? (
                      <tr><td colSpan={7} className="py-10 text-center text-slate-500">Loading transactions...</td></tr>
                    ) : logsData.rows.length === 0 ? (
                      <tr><td colSpan={7} className="py-10 text-center text-slate-500">No matching records found.</td></tr>
                    ) : (
                      logsData.rows.map((r: any) => {
                        const reasgn = Number(r.was_reassigned) === 1;
                        return (
                          <tr
                            key={r.id}
                            onClick={() => void handleOpenDetail(r.id)}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                          >
                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-600 dark:text-slate-400">
                              {String(r.occurred_at || '').slice(0, 16)}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-white">{r.service_name}</div>
                              <div className="text-[11px] text-slate-500">
                                {r.user_name} &bull; {r.category} &bull; <span className="font-medium text-indigo-600 dark:text-indigo-400">{sourceLabel(r.source_table)}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1">
                                <span>{r.provider_name || r.execution_provider}</span>
                                {reasgn && <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {reasgn
                                  ? `Assigned: ${r.assigned_provider} → Executed: ${r.execution_provider}`
                                  : methodLabel(r.execution_method)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 max-w-[160px] truncate">
                              {r.provider_reference || r.reference || '-'}
                            </td>
                            <td className={`py-2.5 px-3 font-semibold uppercase text-[10px] ${statusColor(r.status)}`}>{r.status}</td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span className="text-slate-700 dark:text-slate-300">
                                {formatNaira(r.customer_price ?? r.revenue)}
                              </span>
                              {' / '}
                              <span className="text-slate-500">{formatNaira(r.wholesale_cost ?? r.provider_cost)}</span>
                              {' / '}
                              <strong className={Number(r.profit_loss) > 0 ? 'text-emerald-700 dark:text-emerald-400' : Number(r.profit_loss) < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-500'}>
                                {formatNaira(r.profit_loss)}
                              </strong>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleOpenDetail(r.id);
                                }}
                                className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-indigo-700 dark:text-indigo-400"
                                title="Inspect provider details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                {logsData.pages > 1 && (
                  <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Page {logsData.page} of {logsData.pages} ({logsData.total} rows)</span>
                    <div className="flex gap-2">
                      <button type="button" disabled={logsData.page <= 1} onClick={() => void loadLogs(logsData.page - 1)} className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40">Prev</button>
                      <button type="button" disabled={logsData.page >= logsData.pages} onClick={() => void loadLogs(logsData.page + 1)} className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40">Next</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* User Activity */}
          {subTab === 'users' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4">User</th>
                    <th className="py-2.5 px-3">Type / Role</th>
                    <th className="py-2.5 px-3">Total</th>
                    <th className="py-2.5 px-3">OK / Pend / Fail</th>
                    <th className="py-2.5 px-3 text-right">Revenue</th>
                    <th className="py-2.5 px-4 text-right">Gain / Loss</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(dashboard.users || []).map((u: any, i: number) => (
                    <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{u.user_name}</div>
                        {u.user_email && <div className="text-[11px] text-slate-500">{u.user_email}</div>}
                      </td>
                      <td className="py-2.5 px-3 uppercase text-[10px] font-semibold text-slate-600 dark:text-slate-400">{u.actor_type} &bull; {u.user_role}</td>
                      <td className="py-2.5 px-3 font-semibold">{u.total_count}</td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{u.completed_count} / {u.pending_count} / {u.failed_count}</td>
                      <td className="py-2.5 px-3 text-right">{formatNaira(u.revenue)}</td>
                      <td className="py-2.5 px-4 text-right font-semibold">{formatNaira(u.profit_loss)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Monthly Archives */}
          {subTab === 'archives' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4">Archive Month</th>
                    <th className="py-2.5 px-3">Records</th>
                    <th className="py-2.5 px-3 text-right">Net P&amp;L</th>
                    <th className="py-2.5 px-3">Integrity</th>
                    <th className="py-2.5 px-3">Email</th>
                    <th className="py-2.5 px-3">Logs</th>
                    <th className="py-2.5 px-4 text-right">Downloads</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(dashboard.archives || []).map((a: any) => (
                    <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{a.archive_label}</div>
                        <div className="text-[11px] text-slate-500">{a.period_start} → {a.period_end}</div>
                      </td>
                      <td className="py-2.5 px-3">{a.total_records}</td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${Number(a.net_profit_loss) >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>{formatNaira(a.net_profit_loss)}</td>
                      <td className="py-2.5 px-3 text-emerald-700 dark:text-emerald-400 font-semibold">{Number(a.checksum_verified) === 1 ? 'SHA-256 Verified' : 'Unverified'}</td>
                      <td className="py-2.5 px-3 capitalize">{a.email_status}</td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{a.cleared_at ? `${a.cleared_records_count} cleared` : 'Preserved'}</td>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button type="button" onClick={() => void handleDownload(a.id, 'pdf', a.pdf_filename)} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 font-semibold"><FileText className="w-3.5 h-3.5 text-red-600" /> PDF</button>
                          <button type="button" onClick={() => void handleDownload(a.id, 'xlsx', a.xlsx_filename)} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 font-semibold"><FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Excel</button>
                          <button type="button" onClick={() => void handleDownload(a.id, 'json', a.json_filename)} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 font-semibold"><FileJson className="w-3.5 h-3.5 text-indigo-600" /> JSON</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Automation & Settings */}
          {subTab === 'settings' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">Automatic Monthly Archive &amp; Safe Clear</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Clears ONLY temporary rows in <code>global_service_activity_logs</code> after PDF, Excel, JSON SHA-256 verification AND successful Super Admin email delivery.
                    </p>
                  </div>
                  <input type="checkbox" checked={autoArchiveEnabled} onChange={(e) => setAutoArchiveEnabled(e.target.checked)} className="w-4 h-4 accent-indigo-600 mt-1" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Optional Extra Super Admin Email</label>
                  <input type="email" value={extraEmail} onChange={(e) => setExtraEmail(e.target.value)} placeholder="Optional executive backup email..." className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700" />
                </div>
                <button type="button" onClick={() => void handleSaveSettings()} disabled={savingSettings} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg disabled:opacity-60">
                  {savingSettings ? 'Saving...' : 'Save Settings'}
                </button>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <Clock className="w-4 h-4 text-indigo-600" />
                  <span>cPanel Monthly Cron Schedule</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {dashboard.automation_status?.cron_command_note || 'Server runs in UTC (+00:00), so 00:00 UTC equals 01:00 AM Nigerian time (WAT).'}
                </p>
                <div className="p-2.5 rounded-lg bg-slate-950 text-emerald-300 font-mono text-[11px] break-all flex items-start justify-between gap-2">
                  <span>{dashboard.automation_status?.cron_command_utc_server}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCron(dashboard.automation_status?.cron_command_utc_server || '')}
                    className="p-1 rounded hover:bg-slate-800 text-slate-300 shrink-0"
                    title="Copy cron command"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
                {copiedCron && <p className="text-[11px] text-emerald-600 font-semibold">Copied to clipboard.</p>}
                <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                  <div>Last run: <strong className="text-slate-700 dark:text-slate-300">{dashboard.automation_status?.last_cron_run_at || 'Not run yet'}</strong></div>
                  <div>Status: <strong className="text-slate-700 dark:text-slate-300">{dashboard.automation_status?.last_cron_status}</strong></div>
                  <div>{dashboard.automation_status?.last_cron_message}</div>
                </div>
              </div>
            </div>
          )}
        </>
      ) : null}

      {/* Single Transaction Provider Audit Drawer/Modal */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setSelectedTx(null)}>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto p-6 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                  Transaction &amp; Provider Audit
                </p>
                <h4 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                  {selectedTx._loading ? 'Loading details...' : selectedTx.service_name}
                </h4>
              </div>
              <button type="button" onClick={() => setSelectedTx(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading || selectedTx._loading ? (
              <div className="py-12 text-center text-slate-500 text-xs">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-600" />
                Loading provider routing record...
              </div>
            ) : (
              <>
                {Number(selectedTx.was_reassigned) === 1 && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      <strong>Provider Reassigned:</strong> Assigned to <code>{selectedTx.assigned_provider}</code>, executed by <code>{selectedTx.execution_provider}</code>.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs tabular-nums">
                  {[
                    ['Customer / Actor', `${selectedTx.user_name} (${String(selectedTx.actor_type || '').toUpperCase()})`],
                    ['Service Category', selectedTx.category],
                    ['Assigned Provider', `${selectedTx.assigned_provider_name || selectedTx.assigned_provider} (${selectedTx.assigned_provider})`],
                    ['Actual Execution Provider', `${selectedTx.provider_name || selectedTx.execution_provider} (${selectedTx.execution_provider})`],
                    ['Execution Method', methodLabel(selectedTx.execution_method)],
                    ['Service Code / Endpoint', selectedTx.provider_service_code || '-'],
                    ['Provider Reference', selectedTx.provider_reference || '-'],
                    ['Provider Transaction ID', selectedTx.provider_transaction_id || '-'],
                    ['HAMBAK Reference', selectedTx.reference || '-'],
                    ['Source Module', `${selectedTx.source_table}`],
                    ['Customer Charge', formatNaira(selectedTx.customer_price ?? selectedTx.revenue)],
                    ['Wholesale / API Cost', formatNaira(selectedTx.wholesale_cost ?? selectedTx.provider_cost)],
                    ['Realized Revenue', formatNaira(selectedTx.revenue)],
                    ['Net Gain / Loss', formatNaira(selectedTx.profit_loss)],
                    ['Status', String(selectedTx.status || '').toUpperCase()],
                    ['Date & Time (WAT)', String(selectedTx.occurred_at || '')],
                  ].map(([k, v]) => (
                    <div key={k} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{k}</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 break-all">{v}</div>
                    </div>
                  ))}
                </div>

                {/* Provider Routing & Assignment History Timeline */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Provider Assignment &amp; Routing History
                  </h5>
                  {(selectedTx.provider_history || []).length === 0 ? (
                    <p className="text-xs text-slate-500">No routing transitions recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {selectedTx.provider_history.map((h: any, i: number) => (
                        <div key={i} className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex items-start justify-between gap-3">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white capitalize">
                              {String(h.event || 'event').replace(/_/g, ' ')}
                              {h.provider_name ? ` — ${h.provider_name}` : ''}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {h.from_provider && h.to_provider ? `${h.from_provider} → ${h.to_provider} • ` : ''}
                              {h.endpoint ? `Endpoint: ${h.endpoint} • ` : ''}
                              {h.http_status ? `HTTP ${h.http_status} • ` : ''}
                              {h.call_count ? `${h.call_count} call(s) • ` : ''}
                              {h.reason || h.source || ''}
                            </div>
                          </div>
                          {h.timestamp && <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap">{h.timestamp}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Generate Archive Modal */}
      {archiveModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-slate-900 dark:text-white">Generate Verified Archive ({selectedMonth})</h4>
              <button type="button" onClick={() => setArchiveModalOpen(false)} className="text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Exports complete <strong>PDF</strong>, <strong>Excel (.xlsx)</strong>, and <strong>JSON</strong> archives including assigned vs. execution providers, with SHA-256 verification.
            </p>
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input type="checkbox" checked={archiveSendEmail} onChange={(e) => setArchiveSendEmail(e.target.checked)} className="mt-0.5 accent-indigo-600" />
              <span><strong className="flex items-center gap-1"><Mail className="w-3.5 h-3.5" /> Email all 3 files to Super Admins</strong>Logs will NOT clear unless email delivery succeeds.</span>
            </label>
            <label className={`flex items-start gap-2.5 text-xs cursor-pointer ${isActiveCurrentMonth ? 'opacity-50 pointer-events-none' : 'text-slate-700 dark:text-slate-300'}`}>
              <input type="checkbox" disabled={Boolean(isActiveCurrentMonth)} checked={archiveClearMonth} onChange={(e) => setArchiveClearMonth(e.target.checked)} className="mt-0.5 accent-red-600" />
              <span>
                <strong className="flex items-center gap-1 text-red-700 dark:text-red-400"><ShieldAlert className="w-3.5 h-3.5" /> Clear temporary logs after verification</strong>
                {isActiveCurrentMonth ? 'Disabled for active current month.' : 'Clears ONLY temporary rows in global_service_activity_logs after hash + email verification.'}
              </span>
            </label>
            {archiveClearMonth && !isActiveCurrentMonth && (
              <div>
                <label className="block text-[11px] font-semibold text-red-700 dark:text-red-400 mb-1">Type <code>CLEAR {selectedMonth}</code>:</label>
                <input value={confirmPhrase} onChange={(e) => setConfirmPhrase(e.target.value)} placeholder={`CLEAR ${selectedMonth}`} className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-red-300 dark:border-red-700 bg-white dark:bg-slate-950" />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setArchiveModalOpen(false)} className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700">Cancel</button>
              <button type="button" disabled={archiving || (archiveClearMonth && confirmPhrase.trim() !== `CLEAR ${selectedMonth}`)} onClick={() => void handleGenerateArchive()} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:opacity-50">
                {archiving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                <span>{archiving ? 'Archiving...' : 'Generate Archive'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
