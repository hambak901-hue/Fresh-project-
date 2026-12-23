import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSearch,
  Filter,
  Inbox,
  Layers,
  Loader2,
  MessageSquareWarning,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserMinus,
  XCircle,
} from 'lucide-react';
import {
  ManualFulfilmentDomain,
  ManualFulfilmentOrder,
  ManualFulfilmentSectionKey,
  StaffAssigneeItem,
} from '../../../types';
import {
  DOMAIN_OPTIONS,
  filterOrdersByDateRange,
  formatCurrencyNaira,
  formatShortDateTime,
  formatSlaLabel,
  getDomainLabel,
  getStatusBadgeClass,
  getStatusLabel,
  isTerminalStatus,
} from './manualUtils';
import { canAccessManualSection } from '../../../lib/manualPermissions';
import { useAuth } from '../../../context/AuthContext';

interface ManualOverviewViewProps {
  orders: ManualFulfilmentOrder[];
  queueCounts: Record<string, number>;
  staffMembers: StaffAssigneeItem[];
  loading: boolean;
  error: string | null;
  canViewCosts: boolean;
  onRefresh: () => void;
  onSelectOrder: (order: ManualFulfilmentOrder) => void;
  onNavigateSection: (
    section: ManualFulfilmentSectionKey,
    presetFilters?: {
      status?: string;
      slaState?: 'all' | 'breached' | 'within_sla';
      assignedTo?: string;
      domain?: ManualFulfilmentDomain;
      dateFrom?: string;
      dateTo?: string;
    }
  ) => void;
}

type DatePreset = 'all' | 'today' | '7d' | '30d' | 'custom';

function getPresetDates(preset: Exclude<DatePreset, 'all' | 'custom'>): { from: string; to: string } {
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const start = new Date(now);
  if (preset === '7d') {
    start.setDate(start.getDate() - 6);
  } else if (preset === '30d') {
    start.setDate(start.getDate() - 29);
  }
  const from = start.toISOString().slice(0, 10);
  return { from, to };
}

export function ManualOverviewView({
  orders,
  queueCounts,
  staffMembers,
  loading,
  error,
  canViewCosts,
  onRefresh,
  onSelectOrder,
  onNavigateSection,
}: ManualOverviewViewProps) {
  const { user } = useAuth();
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [domainFilter, setDomainFilter] = useState<ManualFulfilmentDomain>('all');
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');

  const handlePresetChange = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
    } else if (preset !== 'custom') {
      const range = getPresetDates(preset);
      setDateFrom(range.from);
      setDateTo(range.to);
    }
  };

  const serviceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orders) {
      if (o.service_key) {
        map.set(o.service_key, o.service_name || o.service_key);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [orders]);

  const hasActiveFilters =
    dateFrom !== '' ||
    dateTo !== '' ||
    domainFilter !== 'all' ||
    serviceFilter !== 'all' ||
    staffFilter !== 'all';

  const filteredOrders = useMemo(() => {
    let list = orders;
    if (domainFilter !== 'all') {
      list = list.filter(o => o.domain === domainFilter);
    }
    if (serviceFilter !== 'all') {
      list = list.filter(o => o.service_key === serviceFilter);
    }
    if (staffFilter === 'unassigned') {
      list = list.filter(o => !o.assigned_to && !o.claimed_by);
    } else if (staffFilter !== 'all') {
      list = list.filter(o => o.assigned_to === staffFilter || o.claimed_by === staffFilter);
    }
    list = filterOrdersByDateRange(list, dateFrom, dateTo);
    return list;
  }, [orders, domainFilter, serviceFilter, staffFilter, dateFrom, dateTo]);

  const metrics = useMemo(() => {
    if (!hasActiveFilters && Object.keys(queueCounts).length > 0 && orders.length <= (queueCounts.all_manual || orders.length)) {
      // Compute directly from live records, and ensure total matches server queue_counts when full dataset loaded
    }

    let total = 0;
    let newApps = 0;
    let unassigned = 0;
    let assigned = 0;
    let processing = 0;
    let awaitingCustomer = 0;
    let awaitingVerification = 0;
    let awaitingApproval = 0;
    let completed = 0;
    let rejected = 0;
    let overdue = 0;
    let totalRevenue = 0;
    let totalInternalCost = 0;

    const byDomain: Record<string, number> = {
      nin_modification: 0,
      bvn_modification: 0,
      additional_service: 0,
      enrolment: 0,
      verification: 0,
    };

    for (const o of filteredOrders) {
      total++;
      const st = String(o.status || 'pending').toLowerCase();
      const term = isTerminalStatus(st);
      const hasStaff = Boolean(o.assigned_to || o.claimed_by);
      const verif = String(o.result_verification_status || 'none').toLowerCase();

      byDomain[o.domain] = (byDomain[o.domain] || 0) + 1;
      totalRevenue += Number(o.customer_price || 0);
      totalInternalCost += Number(o.internal_fulfilment_cost || 0);

      if (st === 'pending') newApps++;
      if (!hasStaff && !term) unassigned++;
      if (hasStaff && !term) assigned++;
      if (['under_review', 'assigned', 'processing'].includes(st) && !o.awaiting_admin_review && verif !== 'pending_verification') {
        processing++;
      }
      if (st === 'query_required') awaitingCustomer++;
      if (!term && verif === 'pending_verification') awaitingVerification++;
      if (!term && o.awaiting_admin_review && verif !== 'pending_verification') awaitingApproval++;
      if (st === 'completed') completed++;
      if (['rejected', 'refunded', 'failed', 'cancelled'].includes(st)) rejected++;
      if (!term && o.sla_breached) overdue++;
    }

    return {
      total,
      newApps,
      unassigned,
      assigned,
      processing,
      awaitingCustomer,
      awaitingVerification,
      awaitingApproval,
      completed,
      rejected,
      overdue,
      totalRevenue,
      totalInternalCost,
      byDomain,
    };
  }, [filteredOrders, hasActiveFilters, queueCounts, orders.length]);

  const urgentOrders = useMemo(() => {
    return filteredOrders
      .filter(o => !isTerminalStatus(o.status) && (o.sla_breached || (o.sla_remaining_minutes != null && o.sla_remaining_minutes <= 180)))
      .slice(0, 6);
  }, [filteredOrders]);

  const kpiCards: Array<{
    key: string;
    label: string;
    value: number;
    icon: React.FC<{ className?: string }>;
    tone: string;
    targetSection: ManualFulfilmentSectionKey;
    preset?: { status?: string; slaState?: 'all' | 'breached' | 'within_sla' };
  }> = [
    {
      key: 'total',
      label: 'Total Manual Applications',
      value: metrics.total,
      icon: Layers,
      tone: 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200',
      targetSection: 'queue',
    },
    {
      key: 'new',
      label: 'New Applications',
      value: metrics.newApps,
      icon: Sparkles,
      tone: 'border-sky-200 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-950/20 text-sky-700 dark:text-sky-300',
      targetSection: 'queue',
      preset: { status: 'pending' },
    },
    {
      key: 'unassigned',
      label: 'Unassigned Applications',
      value: metrics.unassigned,
      icon: UserMinus,
      tone: 'border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/20 text-amber-700 dark:text-amber-300',
      targetSection: 'unassigned',
    },
    {
      key: 'assigned',
      label: 'Assigned Applications',
      value: metrics.assigned,
      icon: UserCheck,
      tone: 'border-blue-200 dark:border-blue-500/30 bg-blue-50/70 dark:bg-blue-950/20 text-blue-700 dark:text-blue-300',
      targetSection: 'queue',
    },
    {
      key: 'processing',
      label: 'Processing Applications',
      value: metrics.processing,
      icon: Clock,
      tone: 'border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-950/20 text-indigo-700 dark:text-indigo-300',
      targetSection: 'queue',
      preset: { status: 'processing' },
    },
    {
      key: 'awaiting_customer',
      label: 'Awaiting Customers',
      value: metrics.awaitingCustomer,
      icon: MessageSquareWarning,
      tone: 'border-orange-200 dark:border-orange-500/30 bg-orange-50/70 dark:bg-orange-950/20 text-orange-700 dark:text-orange-300',
      targetSection: 'clarifications',
    },
    {
      key: 'awaiting_verification',
      label: 'Awaiting Result Verification',
      value: metrics.awaitingVerification,
      icon: FileSearch,
      tone: 'border-violet-200 dark:border-violet-500/30 bg-violet-50/70 dark:bg-violet-950/20 text-violet-700 dark:text-violet-300',
      targetSection: 'result_verification',
    },
    {
      key: 'awaiting_approval',
      label: 'Awaiting Approval',
      value: metrics.awaitingApproval,
      icon: ShieldCheck,
      tone: 'border-purple-200 dark:border-purple-500/30 bg-purple-50/70 dark:bg-purple-950/20 text-purple-700 dark:text-purple-300',
      targetSection: 'completion_approval',
    },
    {
      key: 'completed',
      label: 'Completed Applications',
      value: metrics.completed,
      icon: CheckCircle2,
      tone: 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300',
      targetSection: 'completed',
    },
    {
      key: 'rejected',
      label: 'Rejected / Cancelled',
      value: metrics.rejected,
      icon: XCircle,
      tone: 'border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-950/20 text-rose-700 dark:text-rose-300',
      targetSection: 'rejected_cancelled',
    },
    {
      key: 'overdue',
      label: 'Overdue Applications',
      value: metrics.overdue,
      icon: AlertTriangle,
      tone: 'border-red-300 dark:border-red-500/40 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-300',
      targetSection: 'queue',
      preset: { slaState: 'breached' },
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header + Filter Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-300 text-[11px] font-semibold mb-1.5">
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>HAMBAK MANUAL Operations Overview</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Manual Fulfilment Command Centre
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live operational metrics across manual identity, enrolment, clearance, and verification queues.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigateSection('queue', {
                  domain: domainFilter,
                  assignedTo: staffFilter !== 'all' ? staffFilter : undefined,
                  dateFrom: dateFrom || undefined,
                  dateTo: dateTo || undefined,
                })
              }
              className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <span>Open Queue</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Date Range & Dimension Filters */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-5 space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" />
              <span>Date Range</span>
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All Time' },
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: '7 Days' },
                  { id: '30d', label: '30 Days' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePresetChange(p.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    datePreset === p.id
                      ? 'bg-blue-700 border-blue-700 text-white'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {datePreset === 'custom' && (
            <>
              <div className="lg:col-span-2 space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">From Date</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={e => setDateFrom(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="lg:col-span-2 space-y-1">
                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">To Date</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={e => setDateTo(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </>
          )}

          <div className={`${datePreset === 'custom' ? 'lg:col-span-3' : 'lg:col-span-2'} space-y-1`}>
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Filter className="w-3 h-3" />
              <span>Domain</span>
            </label>
            <select
              value={domainFilter}
              onChange={e => setDomainFilter(e.target.value as ManualFulfilmentDomain)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              {DOMAIN_OPTIONS.map(d => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div className={`${datePreset === 'custom' ? 'lg:col-span-6' : 'lg:col-span-3'} space-y-1`}>
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Service</label>
            <select
              value={serviceFilter}
              onChange={e => setServiceFilter(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="all">All Services</option>
              {serviceOptions.map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className={`${datePreset === 'custom' ? 'lg:col-span-6' : 'lg:col-span-2'} space-y-1`}>
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Staff Assignee</label>
            <select
              value={staffFilter}
              onChange={e => setStaffFilter(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
            >
              <option value="all">All Staff</option>
              <option value="unassigned">Unassigned Only</option>
              {staffMembers.map(s => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 11 Required KPI Cards */}
      {loading && orders.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <span className="text-xs">Loading live HAMBAK MANUAL metrics...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {kpiCards.map(card => {
            const Icon = card.icon;
            const accessible = canAccessManualSection(user, card.targetSection);
            return (
              <button
                key={card.key}
                type="button"
                disabled={!accessible}
                onClick={() =>
                  accessible &&
                  onNavigateSection(card.targetSection, {
                    ...card.preset,
                    domain: domainFilter,
                    assignedTo: staffFilter !== 'all' ? staffFilter : undefined,
                    dateFrom: dateFrom || undefined,
                    dateTo: dateTo || undefined,
                  })
                }
                className={`text-left rounded-2xl border p-4 transition ${card.tone} ${
                  accessible ? 'hover:shadow-md hover:-translate-y-0.5 cursor-pointer' : 'opacity-80 cursor-default'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{card.label}</p>
                    <p className="text-2xl font-extrabold mt-1.5 tracking-tight">{card.value.toLocaleString()}</p>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-white/70 dark:bg-slate-950/40 border border-current/15 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                </div>
                {accessible && (
                  <p className="text-[11px] font-medium mt-2.5 inline-flex items-center gap-1 opacity-80">
                    <span>View applications</span>
                    <ArrowRight className="w-3 h-3" />
                  </p>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Domain Mix & Priority SLA Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Domain Breakdown + Optional Cost Summary (authorized only) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Volume by Service Domain</h3>
            <span className="text-[11px] text-slate-500 font-mono">{metrics.total} total</span>
          </div>

          <div className="space-y-3">
            {DOMAIN_OPTIONS.filter(d => d.key !== 'all').map(dom => {
              const count = metrics.byDomain[dom.key] || 0;
              const pct = metrics.total > 0 ? Math.round((count / metrics.total) * 100) : 0;
              return (
                <div key={dom.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">{dom.label}</span>
                    <span className="font-mono text-slate-600 dark:text-slate-400">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {canViewCosts && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] text-slate-500">Customer Billed Value</p>
                <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                  {formatCurrencyNaira(metrics.totalRevenue)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] text-slate-500">Est. Internal Margin</p>
                <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {formatCurrencyNaira(metrics.totalRevenue - metrics.totalInternalCost)}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Urgent / SLA Watchlist */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">SLA Priority &amp; Overdue Watchlist</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Active applications already overdue or within 3 hours of SLA deadline.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('queue', { slaState: 'breached' })}
              className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
            >
              View All Overdue &rarr;
            </button>
          </div>

          {urgentOrders.length === 0 ? (
            <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              <Inbox className="w-7 h-7 text-emerald-500 mx-auto" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                No overdue or SLA-critical applications in the selected filter range.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {urgentOrders.map(order => {
                const sla = formatSlaLabel(order);
                return (
                  <div
                    key={`${order.domain}-${order.id}`}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {order.reference_number}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${getStatusBadgeClass(
                            order.status,
                            order.awaiting_admin_review,
                            order.result_verification_status
                          )}`}
                        >
                          {getStatusLabel(order)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                            sla.breached
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {sla.text}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                        {order.service_name} &bull; {getDomainLabel(order.domain)} &bull;{' '}
                        {order.assigned_staff_name ? `Assigned: ${order.assigned_staff_name}` : 'Unassigned'}
                      </p>
                      <p className="text-[11px] text-slate-400 font-mono">
                        SLA Due: {formatShortDateTime(order.sla_due_at)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectOrder(order)}
                      className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold shrink-0 self-start sm:self-center transition"
                    >
                      Open Workspace
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
