import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import {
  MANUAL_SECTION_DEFINITIONS,
  canAccessManualSection,
  canViewManualFinancialCosts,
  hasManualPermission,
} from '../../lib/manualPermissions';
import {
  ManualFulfilmentDomain,
  ManualFulfilmentOrder,
  ManualFulfilmentPagination,
  ManualFulfilmentQueueKey,
  ManualFulfilmentSectionKey,
  StaffAssigneeItem,
} from '../../types';
import { ManualApplicationWorkspace } from './manual/ManualApplicationWorkspace';
import { ManualHistoryView } from './manual/ManualHistoryView';
import { ManualOverviewView } from './manual/ManualOverviewView';
import { ManualQueueTableView, QueueFilterState } from './manual/ManualQueueTableView';
import { ManualStaffWorkloadView } from './manual/ManualStaffWorkloadView';
import { filterOrdersByDateRange } from './manual/manualUtils';

interface HambakManualDashboardProps {
  activeSection?: ManualFulfilmentSectionKey;
  onSelectSection?: (section: ManualFulfilmentSectionKey) => void;
}

const DEFAULT_FILTERS: QueueFilterState = {
  search: '',
  domain: 'all',
  status: 'all',
  serviceKey: '',
  assignedTo: 'all',
  slaState: 'all',
  dateFrom: '',
  dateTo: '',
  sortBy: 'priority',
  sortDir: 'desc',
  page: 1,
  limit: 50,
};

function mapSectionToBackendQueue(section: ManualFulfilmentSectionKey): ManualFulfilmentQueueKey {
  switch (section) {
    case 'my_assigned':
      return 'my_claimed';
    case 'unassigned':
      return 'unassigned';
    case 'doc_review':
      return 'awaiting_document_review';
    case 'clarifications':
      return 'awaiting_clarification';
    case 'result_verification':
      return 'awaiting_result_verification';
    case 'completion_approval':
      return 'awaiting_completion_approval';
    case 'completed':
      return 'completed';
    case 'rejected_cancelled':
    case 'overview':
    case 'queue':
    case 'history':
    case 'staff_workload':
    default:
      return 'all_manual';
  }
}

export function HambakManualDashboard({
  activeSection = 'overview',
  onSelectSection,
}: HambakManualDashboardProps) {
  const { user } = useAuth();
  const [filters, setFilters] = useState<QueueFilterState>(DEFAULT_FILTERS);
  const [orders, setOrders] = useState<ManualFulfilmentOrder[]>([]);
  const [pagination, setPagination] = useState<ManualFulfilmentPagination | undefined>(undefined);
  const [queueCounts, setQueueCounts] = useState<Record<string, number>>({});
  const [staffMembers, setStaffMembers] = useState<StaffAssigneeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<ManualFulfilmentOrder | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [claimingKey, setClaimingKey] = useState<string | null>(null);

  const sectionMeta = useMemo(
    () => MANUAL_SECTION_DEFINITIONS.find(s => s.key === activeSection) || MANUAL_SECTION_DEFINITIONS[0],
    [activeSection]
  );

  const sectionAccessible = canAccessManualSection(user, activeSection);
  const canClaim = hasManualPermission(user, 'manual_fulfilment.claim');
  const canViewCosts = canViewManualFinancialCosts(user);

  // Reset selected workspace & pagination when switching top-level HAMBAK MANUAL section
  useEffect(() => {
    setSelectedOrder(null);
    setFilters(prev => ({
      ...prev,
      page: 1,
      status: 'all',
    }));
  }, [activeSection]);

  const fetchOrders = useCallback(async () => {
    if (!sectionAccessible) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const isAggregateView =
        activeSection === 'overview' ||
        activeSection === 'staff_workload' ||
        activeSection === 'history' ||
        activeSection === 'rejected_cancelled';

      const backendQueue = mapSectionToBackendQueue(activeSection);
      const res = await api.getManualFulfilmentOrders({
        queue: backendQueue,
        domain: isAggregateView ? 'all' : filters.domain,
        status: isAggregateView ? undefined : filters.status,
        service_key: isAggregateView ? undefined : filters.serviceKey || undefined,
        sla_state: isAggregateView ? undefined : filters.slaState,
        search: isAggregateView ? undefined : filters.search.trim() || undefined,
        assigned_to: isAggregateView ? undefined : filters.assignedTo,
        sort_by: isAggregateView ? 'priority' : filters.sortBy,
        sort_dir: isAggregateView ? 'desc' : filters.sortDir,
        page: isAggregateView ? 1 : filters.page,
        limit: isAggregateView ? 200 : filters.limit,
      });

      setOrders(res.orders || []);
      setPagination(res.pagination);
      setQueueCounts(res.queue_counts || {});
      setStaffMembers(res.staff_members || []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load HAMBAK MANUAL applications.');
    } finally {
      setLoading(false);
    }
  }, [activeSection, filters, sectionAccessible]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const openOrderWorkspace = useCallback(async (order: ManualFulfilmentOrder) => {
    setSelectedOrder(order);
    setLoadingDetail(true);
    try {
      const res = await api.getManualFulfilmentOrderDetail(order.domain, order.id);
      if (res.order) {
        setSelectedOrder(res.order);
      }
      if (res.staff_members) {
        setStaffMembers(res.staff_members);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load full application details.');
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const refreshSelectedOrder = useCallback(async () => {
    if (!selectedOrder) return;
    setLoadingDetail(true);
    try {
      const res = await api.getManualFulfilmentOrderDetail(selectedOrder.domain, selectedOrder.id);
      if (res.order) {
        setSelectedOrder(res.order);
        setOrders(prev =>
          prev.map(item =>
            item.id === res.order.id && item.domain === res.order.domain ? res.order : item
          )
        );
      }
      await fetchOrders();
    } catch (err: any) {
      setError(err?.message || 'Failed to refresh order.');
    } finally {
      setLoadingDetail(false);
    }
  }, [selectedOrder, fetchOrders]);

  const handleOrderUpdated = useCallback(
    (updated: ManualFulfilmentOrder) => {
      setSelectedOrder(updated);
      setOrders(prev =>
        prev.map(item =>
          item.id === updated.id && item.domain === updated.domain ? updated : item
        )
      );
      fetchOrders();
    },
    [fetchOrders]
  );

  const handleQuickClaim = useCallback(
    async (order: ManualFulfilmentOrder) => {
      const key = `${order.domain}:${order.id}`;
      setClaimingKey(key);
      setError(null);
      try {
        const res = await api.claimManualFulfilmentOrder(order.domain, order.id, 'claim');
        if (res.order) {
          setOrders(prev =>
            prev.map(item =>
              item.id === res.order.id && item.domain === res.order.domain ? res.order : item
            )
          );
        }
        await fetchOrders();
      } catch (err: any) {
        setError(err?.message || 'Unable to claim application.');
      } finally {
        setClaimingKey(null);
      }
    },
    [fetchOrders]
  );

  const handleNavigateSection = useCallback(
    (
      target: ManualFulfilmentSectionKey,
      preset?: {
        status?: string;
        slaState?: 'all' | 'breached' | 'within_sla';
        assignedTo?: string;
        domain?: ManualFulfilmentDomain;
        dateFrom?: string;
        dateTo?: string;
      }
    ) => {
      setSelectedOrder(null);
      setFilters({
        ...DEFAULT_FILTERS,
        ...(preset?.status ? { status: preset.status } : {}),
        ...(preset?.slaState ? { slaState: preset.slaState } : {}),
        ...(preset?.assignedTo ? { assignedTo: preset.assignedTo } : {}),
        ...(preset?.domain ? { domain: preset.domain } : {}),
        ...(preset?.dateFrom ? { dateFrom: preset.dateFrom } : {}),
        ...(preset?.dateTo ? { dateTo: preset.dateTo } : {}),
      });
      if (onSelectSection) {
        onSelectSection(target);
      }
    },
    [onSelectSection]
  );

  const serviceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orders) {
      if (o.service_key) {
        map.set(o.service_key, o.service_name || o.service_key);
      }
    }
    return Array.from(map.entries())
      .map(([key, name]) => ({ key, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [orders]);

  // Apply client-side date filters + combined rejected/cancelled filtering cleanly
  const displayedQueueOrders = useMemo(() => {
    let list = orders;

    if (activeSection === 'rejected_cancelled') {
      list = list.filter(o => {
        const st = String(o.status || '').toLowerCase();
        if (!['rejected', 'refunded', 'failed', 'cancelled'].includes(st)) return false;
        if (filters.status !== 'all' && st !== filters.status) return false;
        if (filters.domain !== 'all' && o.domain !== filters.domain) return false;
        if (filters.serviceKey && o.service_key !== filters.serviceKey) return false;
        if (filters.search.trim()) {
          const q = filters.search.trim().toLowerCase();
          const hay = [
            o.reference_number,
            o.service_name,
            o.service_key,
            o.customer_name,
            o.customer_email,
            o.masked_identifier,
            o.assigned_staff_name,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    list = filterOrdersByDateRange(list, filters.dateFrom, filters.dateTo);
    return list;
  }, [orders, activeSection, filters]);

  if (!sectionAccessible) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-rose-500/30 rounded-2xl p-8 text-center space-y-3 max-w-xl mx-auto">
        <div className="w-11 h-11 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Access Restricted</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Your administrative account does not have permission to open <strong>{sectionMeta.label}</strong>.
          Contact a Super Admin to adjust your HAMBAK MANUAL RBAC permissions.
        </p>
      </div>
    );
  }

  if (selectedOrder) {
    return (
      <ManualApplicationWorkspace
        order={selectedOrder}
        loadingDetail={loadingDetail}
        staffMembers={staffMembers}
        currentUser={user}
        onBack={() => setSelectedOrder(null)}
        onRefreshOrder={refreshSelectedOrder}
        onOrderUpdated={handleOrderUpdated}
      />
    );
  }

  if (activeSection === 'overview') {
    return (
      <ManualOverviewView
        orders={orders}
        queueCounts={queueCounts}
        staffMembers={staffMembers}
        loading={loading}
        error={error}
        canViewCosts={canViewCosts}
        onRefresh={fetchOrders}
        onSelectOrder={openOrderWorkspace}
        onNavigateSection={handleNavigateSection}
      />
    );
  }

  if (activeSection === 'staff_workload') {
    return (
      <ManualStaffWorkloadView
        orders={orders}
        staffMembers={staffMembers}
        loading={loading}
        error={error}
        onRefresh={fetchOrders}
        onInspectStaffQueue={staffId => handleNavigateSection('queue', { assignedTo: staffId })}
      />
    );
  }

  if (activeSection === 'history') {
    return (
      <ManualHistoryView
        orders={orders}
        loadingOrders={loading}
        onRefreshOrders={fetchOrders}
        onOpenWorkspace={openOrderWorkspace}
      />
    );
  }

  return (
    <ManualQueueTableView
      title={sectionMeta.label}
      subtitle={sectionMeta.description}
      orders={displayedQueueOrders}
      pagination={
        activeSection === 'rejected_cancelled' || filters.dateFrom || filters.dateTo
          ? {
              total: displayedQueueOrders.length,
              page: 1,
              limit: displayedQueueOrders.length || filters.limit,
              offset: 0,
              total_pages: 1,
            }
          : pagination
      }
      staffMembers={staffMembers}
      serviceOptions={serviceOptions}
      filters={filters}
      onFiltersChange={patch => setFilters(prev => ({ ...prev, ...patch }))}
      onResetFilters={() => setFilters(DEFAULT_FILTERS)}
      onRefresh={fetchOrders}
      loading={loading}
      error={error}
      selectedOrderKey={null}
      onSelectOrder={openOrderWorkspace}
      onQuickClaim={handleQuickClaim}
      claimingKey={claimingKey}
      canClaim={canClaim}
      canViewCosts={canViewCosts}
      showStatusFilter={!['completed'].includes(activeSection)}
      showStaffFilter={!['unassigned', 'my_assigned'].includes(activeSection)}
    />
  );
}
