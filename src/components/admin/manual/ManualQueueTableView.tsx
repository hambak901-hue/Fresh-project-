import React, { useMemo } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Inbox,
  Loader2,
  RefreshCw,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ManualFulfilmentDomain,
  ManualFulfilmentOrder,
  ManualFulfilmentPagination,
  StaffAssigneeItem,
} from '../../../types';
import {
  DOMAIN_OPTIONS,
  STATUS_FILTER_OPTIONS,
  formatCurrencyNaira,
  formatCustomerReference,
  formatShortDateTime,
  formatSlaLabel,
  getDomainLabel,
  getStatusBadgeClass,
  getStatusLabel,
  isTerminalStatus,
} from './manualUtils';

export interface QueueFilterState {
  search: string;
  domain: ManualFulfilmentDomain;
  status: string;
  serviceKey: string;
  assignedTo: string;
  slaState: 'all' | 'breached' | 'within_sla';
  dateFrom: string;
  dateTo: string;
  sortBy: 'priority' | 'updated_at' | 'sla_due_at' | 'status' | 'customer_price' | 'created_at';
  sortDir: 'asc' | 'desc';
  page: number;
  limit: number;
}

interface ManualQueueTableViewProps {
  title: string;
  subtitle: string;
  orders: ManualFulfilmentOrder[];
  pagination?: ManualFulfilmentPagination;
  staffMembers: StaffAssigneeItem[];
  serviceOptions: Array<{ key: string; name: string }>;
  filters: QueueFilterState;
  onFiltersChange: (patch: Partial<QueueFilterState>) => void;
  onResetFilters: () => void;
  onRefresh: () => void;
  loading: boolean;
  error: string | null;
  selectedOrderKey?: string | null;
  onSelectOrder: (order: ManualFulfilmentOrder) => void;
  onQuickClaim?: (order: ManualFulfilmentOrder) => void;
  claimingKey?: string | null;
  canClaim: boolean;
  canViewCosts: boolean;
  showStatusFilter?: boolean;
  showStaffFilter?: boolean;
}

export function ManualQueueTableView({
  title,
  subtitle,
  orders,
  pagination,
  staffMembers,
  serviceOptions,
  filters,
  onFiltersChange,
  onResetFilters,
  onRefresh,
  loading,
  error,
  selectedOrderKey,
  onSelectOrder,
  onQuickClaim,
  claimingKey,
  canClaim,
  canViewCosts,
  showStatusFilter = true,
  showStaffFilter = true,
}: ManualQueueTableViewProps) {
  const hasFilterActive = useMemo(() => {
    return Boolean(
      filters.search ||
        filters.domain !== 'all' ||
        filters.status !== 'all' ||
        filters.serviceKey !== '' ||
        filters.assignedTo !== 'all' ||
        filters.slaState !== 'all' ||
        filters.dateFrom ||
        filters.dateTo
    );
  }, [filters]);

  const currentPage = pagination?.page || filters.page || 1;
  const totalPages = pagination?.total_pages || 1;
  const totalMatched = pagination?.total ?? orders.length;

  return (
    <div className="space-y-4">
      {/* Header + Filters Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
              {title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasFilterActive && (
              <button
                type="button"
                onClick={onResetFilters}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear Filters</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          {/* Search */}
          <div className="sm:col-span-2 lg:col-span-4 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.search}
              onChange={e => onFiltersChange({ search: e.target.value, page: 1 })}
              placeholder="Search reference, customer, NIN/BVN mask, service..."
              aria-label="Search applications"
              className="w-full pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
            />
          </div>

          {/* Domain */}
          <div className="lg:col-span-2">
            <select
              value={filters.domain}
              onChange={e => onFiltersChange({ domain: e.target.value as ManualFulfilmentDomain, page: 1 })}
              aria-label="Filter by domain"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            >
              {DOMAIN_OPTIONS.map(d => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {/* Service */}
          <div className="lg:col-span-2">
            <select
              value={filters.serviceKey}
              onChange={e => onFiltersChange({ serviceKey: e.target.value, page: 1 })}
              aria-label="Filter by service"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="">All Services</option>
              {serviceOptions.map(s => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Status */}
          {showStatusFilter && (
            <div className="lg:col-span-2">
              <select
                value={filters.status}
                onChange={e => onFiltersChange({ status: e.target.value, page: 1 })}
                aria-label="Filter by status"
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
              >
                {STATUS_FILTER_OPTIONS.map(s => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Staff */}
          {showStaffFilter && (
            <div className="lg:col-span-2">
              <select
                value={filters.assignedTo}
                onChange={e => onFiltersChange({ assignedTo: e.target.value, page: 1 })}
                aria-label="Filter by staff"
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="all">All Staff</option>
                <option value="me">Assigned to Me</option>
                <option value="unassigned">Unassigned Only</option>
                {staffMembers.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.full_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* SLA Filter */}
          <div className="lg:col-span-2">
            <select
              value={filters.slaState}
              onChange={e => onFiltersChange({ slaState: e.target.value as 'all' | 'breached' | 'within_sla', page: 1 })}
              aria-label="Filter by SLA state"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="all">All SLA States</option>
              <option value="breached">Overdue / SLA Breached</option>
              <option value="within_sla">Within SLA</option>
            </select>
          </div>

          {/* Date From */}
          <div className="lg:col-span-2">
            <input
              type="date"
              value={filters.dateFrom}
              onChange={e => onFiltersChange({ dateFrom: e.target.value, page: 1 })}
              aria-label="Application date from"
              title="Application date from"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            />
          </div>

          {/* Date To */}
          <div className="lg:col-span-2">
            <input
              type="date"
              value={filters.dateTo}
              onChange={e => onFiltersChange({ dateTo: e.target.value, page: 1 })}
              aria-label="Application date to"
              title="Application date to"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            />
          </div>

          {/* Sort */}
          <div className="lg:col-span-3">
            <select
              value={`${filters.sortBy}:${filters.sortDir}`}
              onChange={e => {
                const [sortBy, sortDir] = e.target.value.split(':') as [QueueFilterState['sortBy'], 'asc' | 'desc'];
                onFiltersChange({ sortBy, sortDir, page: 1 });
              }}
              aria-label="Sort applications"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="priority:desc">Sort: Priority (Active &amp; SLA Risk)</option>
              <option value="created_at:desc">Sort: Newest Applications</option>
              <option value="created_at:asc">Sort: Oldest Applications</option>
              <option value="sla_due_at:asc">Sort: Earliest SLA Deadline</option>
              <option value="updated_at:desc">Sort: Recently Updated</option>
              <option value="status:asc">Sort: Status</option>
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Table Container */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading && orders.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            <span className="text-xs">Loading manual applications...</span>
          </div>
        ) : orders.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-2">
            <Inbox className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No applications found</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              There are no HAMBAK MANUAL records matching your current queue and filter criteria.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[10px] font-semibold">
                    <th className="py-3 px-4">Application Reference</th>
                    <th className="py-3 px-3">Customer Reference</th>
                    <th className="py-3 px-3">Service</th>
                    <th className="py-3 px-3">Application Date</th>
                    <th className="py-3 px-3">Assigned Staff</th>
                    <th className="py-3 px-3">Current Status</th>
                    <th className="py-3 px-3">SLA Deadline</th>
                    <th className="py-3 px-3">Last Update</th>
                    <th className="py-3 px-4 text-right">Available Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {orders.map(order => {
                    const rowKey = `${order.domain}:${order.id}`;
                    const isSelected = selectedOrderKey === rowKey;
                    const sla = formatSlaLabel(order);
                    const hasAssignee = Boolean(order.assigned_to || order.claimed_by);
                    const terminal = isTerminalStatus(order.status);

                    return (
                      <tr
                        key={rowKey}
                        className={`transition ${
                          isSelected
                            ? 'bg-blue-50/80 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-3 px-4 align-top">
                          <button
                            type="button"
                            onClick={() => onSelectOrder(order)}
                            className="font-mono font-bold text-slate-900 dark:text-white hover:text-blue-700 dark:hover:text-blue-400 text-left transition"
                          >
                            {order.reference_number}
                          </button>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {getDomainLabel(order.domain)}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                            {formatCustomerReference(order)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                            {order.customer_name || order.customer_email || 'Customer'}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="font-semibold text-slate-900 dark:text-white max-w-[180px] truncate" title={order.service_name}>
                            {order.service_name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                            {formatCurrencyNaira(order.customer_price)}
                            {canViewCosts && Number(order.internal_fulfilment_cost) > 0 && (
                              <span className="ml-1.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                                (Net {formatCurrencyNaira(order.net_margin)})
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap text-slate-600 dark:text-slate-400">
                          {formatShortDateTime(order.created_at)}
                        </td>

                        <td className="py-3 px-3 align-top">
                          {hasAssignee ? (
                            <div>
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {order.assigned_staff_name || order.claimed_by_name || 'Assigned Staff'}
                              </span>
                              {order.assignment_accepted_at && (
                                <span className="block text-[10px] text-emerald-600 dark:text-emerald-400">
                                  Accepted
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[10px] font-semibold">
                              Unassigned
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap ${getStatusBadgeClass(
                              order.status,
                              order.awaiting_admin_review,
                              order.result_verification_status
                            )}`}
                          >
                            {getStatusLabel(order)}
                          </span>
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div
                            className={`text-[11px] font-semibold flex items-center gap-1 ${
                              sla.breached
                                ? 'text-rose-600 dark:text-rose-400'
                                : sla.urgent
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>{sla.text}</span>
                          </div>
                          {order.sla_due_at && (
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              {formatShortDateTime(order.sla_due_at)}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap text-slate-500 dark:text-slate-400">
                          {formatShortDateTime(order.updated_at || order.created_at)}
                        </td>

                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canClaim && !hasAssignee && !terminal && onQuickClaim && (
                              <button
                                type="button"
                                disabled={claimingKey === rowKey}
                                onClick={() => onQuickClaim(order)}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold text-[11px] inline-flex items-center gap-1 transition disabled:opacity-50"
                              >
                                {claimingKey === rowKey ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <UserPlus className="w-3 h-3" />
                                )}
                                <span>Claim</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectOrder(order)}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white font-semibold text-[11px] inline-flex items-center gap-1 transition"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Open</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {orders.map(order => {
                const rowKey = `${order.domain}:${order.id}`;
                const sla = formatSlaLabel(order);
                const hasAssignee = Boolean(order.assigned_to || order.claimed_by);
                const terminal = isTerminalStatus(order.status);

                return (
                  <div key={rowKey} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {order.reference_number}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {order.service_name} &bull; {getDomainLabel(order.domain)}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${getStatusBadgeClass(
                          order.status,
                          order.awaiting_admin_review,
                          order.result_verification_status
                        )}`}
                      >
                        {getStatusLabel(order)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                      <div>
                        <span className="text-slate-400 block">Customer Ref</span>
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          {formatCustomerReference(order)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Assigned Staff</span>
                        <span className="text-slate-800 dark:text-slate-200">
                          {order.assigned_staff_name || order.claimed_by_name || 'Unassigned'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Application Date</span>
                        <span>{formatShortDateTime(order.created_at)}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">SLA</span>
                        <span className={sla.breached ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}>
                          {sla.text}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      {canClaim && !hasAssignee && !terminal && onQuickClaim && (
                        <button
                          type="button"
                          disabled={claimingKey === rowKey}
                          onClick={() => onQuickClaim(order)}
                          className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold"
                        >
                          {claimingKey === rowKey ? 'Claiming...' : 'Claim'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectOrder(order)}
                        className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold"
                      >
                        Open Workspace
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          <div>
            Showing <span className="font-semibold text-slate-900 dark:text-white">{orders.length}</span> of{' '}
            <span className="font-semibold text-slate-900 dark:text-white">{totalMatched}</span> applications
          </div>

          <div className="flex items-center gap-2">
            <select
              value={filters.limit}
              onChange={e => onFiltersChange({ limit: Number(e.target.value), page: 1 })}
              aria-label="Rows per page"
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1 text-xs"
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value={200}>200 / page</option>
            </select>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={currentPage <= 1 || loading}
                onClick={() => onFiltersChange({ page: Math.max(1, currentPage - 1) })}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-mono text-[11px]">
                Page {currentPage} / {Math.max(1, totalPages)}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages || loading}
                onClick={() => onFiltersChange({ page: Math.min(totalPages, currentPage + 1) })}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Next page"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
