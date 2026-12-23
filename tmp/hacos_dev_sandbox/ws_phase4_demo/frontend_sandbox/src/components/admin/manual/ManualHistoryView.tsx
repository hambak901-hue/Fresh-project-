import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  History,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  UserCheck,
} from 'lucide-react';
import { api } from '../../../lib/api';
import {
  AdditionalInfoHistoryEntry,
  ManualAssignmentHistoryItem,
  ManualFulfilmentOrder,
  ModificationStatusHistoryItem,
} from '../../../types';
import {
  formatShortDateTime,
  getDomainLabel,
  getStatusBadgeClass,
  getStatusLabel,
} from './manualUtils';

interface ManualHistoryViewProps {
  orders: ManualFulfilmentOrder[];
  loadingOrders: boolean;
  onRefreshOrders: () => void;
  onOpenWorkspace: (order: ManualFulfilmentOrder) => void;
}

export function ManualHistoryView({
  orders,
  loadingOrders,
  onRefreshOrders,
  onOpenWorkspace,
}: ManualHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<ManualFulfilmentOrder | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [statusHistory, setStatusHistory] = useState<ModificationStatusHistoryItem[]>([]);
  const [assignmentHistory, setAssignmentHistory] = useState<ManualAssignmentHistoryItem[]>([]);
  const [clarificationHistory, setClarificationHistory] = useState<AdditionalInfoHistoryEntry[]>([]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(o =>
      [o.reference_number, o.service_name, o.customer_name, o.masked_identifier, o.assigned_staff_name]
        .filter(Boolean)
        .some(val => String(val).toLowerCase().includes(q))
    );
  }, [orders, search]);

  useEffect(() => {
    if (!selectedOrder && filteredOrders.length > 0) {
      setSelectedOrder(filteredOrders[0]);
    }
  }, [filteredOrders, selectedOrder]);

  const loadOrderHistory = async (order: ManualFulfilmentOrder) => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const res = await api.getManualFulfilmentHistory(order.domain, order.id);
      setStatusHistory(res.history || []);
      setAssignmentHistory(res.assignment_history || []);
      setClarificationHistory(res.additional_info_history || []);
    } catch (err: any) {
      setHistoryError(err?.message || 'Unable to load application history.');
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (selectedOrder) {
      loadOrderHistory(selectedOrder);
    }
  }, [selectedOrder?.domain, selectedOrder?.id]);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <History className="w-5 h-5 text-blue-600" />
            <span>Application Audit History Explorer</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Inspect complete status transitions, staff handoffs, and customer clarification timelines per application.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onRefreshOrders();
            if (selectedOrder) loadOrderHistory(selectedOrder);
          }}
          disabled={loadingOrders || loadingHistory}
          className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders || loadingHistory ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left List */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Find reference, service, customer..."
              className="w-full pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 pr-1">
            {filteredOrders.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                <Inbox className="w-6 h-6 text-slate-400 mx-auto mb-1" />
                No matching applications.
              </div>
            ) : (
              filteredOrders.map(order => {
                const active = selectedOrder?.id === order.id && selectedOrder?.domain === order.domain;
                return (
                  <button
                    key={`${order.domain}:${order.id}`}
                    type="button"
                    onClick={() => setSelectedOrder(order)}
                    className={`w-full text-left py-2.5 px-2.5 rounded-xl transition my-0.5 ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-500/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {order.reference_number}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${getStatusBadgeClass(
                          order.status,
                          order.awaiting_admin_review,
                          order.result_verification_status
                        )}`}
                      >
                        {getStatusLabel(order)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                      {order.service_name} &bull; {getDomainLabel(order.domain)}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Timeline */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-5">
          {!selectedOrder ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Select an application on the left to inspect its full history.
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                    {selectedOrder.reference_number}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedOrder.service_name} &bull; Created {formatShortDateTime(selectedOrder.created_at)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenWorkspace(selectedOrder)}
                  className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <span>Open Full Workspace</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {historyError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{historyError}</span>
                </div>
              )}

              {loadingHistory ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                  <span>Loading application audit records...</span>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Status Transitions */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Status Transition Log ({statusHistory.length})</span>
                    </h4>
                    {statusHistory.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">No status transition events recorded yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {statusHistory.map(item => (
                          <div
                            key={item.id}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {item.previous_status ? `${item.previous_status} → ` : ''}
                                <span className="text-blue-700 dark:text-blue-400">{item.new_status}</span>
                              </div>
                              <span className="text-[11px] font-mono text-slate-500">
                                {formatShortDateTime(item.created_at)}
                              </span>
                            </div>
                            {item.remarks && (
                              <p className="text-slate-700 dark:text-slate-300">{item.remarks}</p>
                            )}
                            <p className="text-[10px] font-mono text-slate-400">
                              Actor: {item.actor_type} {item.actor_id ? `(${item.actor_id})` : ''} &bull;{' '}
                              {item.is_customer_visible ? 'Customer Visible' : 'Internal Only'}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Assignment Handoff History */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Assignment &amp; Ownership History ({assignmentHistory.length})</span>
                    </h4>
                    {assignmentHistory.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">No assignment changes recorded yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {assignmentHistory.map(ah => (
                          <div
                            key={ah.id}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 dark:text-white uppercase text-[11px]">
                                {ah.action} {ah.new_assignee_name ? `→ ${ah.new_assignee_name}` : ''}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                {formatShortDateTime(ah.created_at)}
                              </span>
                            </div>
                            {ah.reason && <p className="text-slate-700 dark:text-slate-300">Reason: {ah.reason}</p>}
                            <p className="text-[10px] font-mono text-slate-400">By: {ah.actor_name}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Customer Clarification History */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Clarification Submissions ({clarificationHistory.length})</span>
                    </h4>
                    {clarificationHistory.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">No customer clarification submissions recorded.</p>
                    ) : (
                      <div className="space-y-2">
                        {clarificationHistory.map((entry, idx) => (
                          <div
                            key={entry.id || idx}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white capitalize">
                                Review State: {entry.review_state || entry.review_status || 'submitted'}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                {formatShortDateTime(entry.submitted_at)}
                              </span>
                            </div>
                            {entry.note && <p className="text-slate-700 dark:text-slate-300">Customer Note: {entry.note}</p>}
                            {entry.admin_feedback && (
                              <p className="text-blue-700 dark:text-blue-300">Staff Feedback: {entry.admin_feedback}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
