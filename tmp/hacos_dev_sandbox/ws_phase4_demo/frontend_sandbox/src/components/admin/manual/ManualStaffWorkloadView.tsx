import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import { ManualFulfilmentOrder, StaffAssigneeItem } from '../../../types';
import { isTerminalStatus } from './manualUtils';

interface ManualStaffWorkloadViewProps {
  orders: ManualFulfilmentOrder[];
  staffMembers: StaffAssigneeItem[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onInspectStaffQueue: (staffId: string) => void;
}

interface StaffRowStats {
  staffId: string;
  fullName: string;
  email: string;
  role: string;
  activeTotal: number;
  processing: number;
  awaitingCustomer: number;
  awaitingVerification: number;
  awaitingApproval: number;
  slaBreached: number;
  completed: number;
  rejected: number;
}

export function ManualStaffWorkloadView({
  orders,
  staffMembers,
  loading,
  error,
  onRefresh,
  onInspectStaffQueue,
}: ManualStaffWorkloadViewProps) {
  const [search, setSearch] = useState('');

  const { staffRows, unassignedCount, unassignedOverdue } = useMemo(() => {
    const map = new Map<string, StaffRowStats>();

    for (const s of staffMembers) {
      map.set(s.id, {
        staffId: s.id,
        fullName: s.full_name,
        email: s.email,
        role: s.role,
        activeTotal: 0,
        processing: 0,
        awaitingCustomer: 0,
        awaitingVerification: 0,
        awaitingApproval: 0,
        slaBreached: 0,
        completed: 0,
        rejected: 0,
      });
    }

    let unassigned = 0;
    let unassignedBreached = 0;

    for (const o of orders) {
      const assigneeId = String(o.assigned_to || o.claimed_by || '').trim();
      const st = String(o.status || 'pending').toLowerCase();
      const term = isTerminalStatus(st);
      const verif = String(o.result_verification_status || 'none').toLowerCase();

      if (!assigneeId) {
        if (!term) {
          unassigned++;
          if (o.sla_breached) unassignedBreached++;
        }
        continue;
      }

      if (!map.has(assigneeId)) {
        map.set(assigneeId, {
          staffId: assigneeId,
          fullName: o.assigned_staff_name || o.claimed_by_name || 'Staff Member',
          email: '',
          role: 'staff',
          activeTotal: 0,
          processing: 0,
          awaitingCustomer: 0,
          awaitingVerification: 0,
          awaitingApproval: 0,
          slaBreached: 0,
          completed: 0,
          rejected: 0,
        });
      }

      const row = map.get(assigneeId)!;
      if (st === 'completed') {
        row.completed++;
      } else if (['rejected', 'refunded', 'failed', 'cancelled'].includes(st)) {
        row.rejected++;
      } else {
        row.activeTotal++;
        if (o.sla_breached) row.slaBreached++;
        if (st === 'query_required') row.awaitingCustomer++;
        else if (verif === 'pending_verification') row.awaitingVerification++;
        else if (o.awaiting_admin_review) row.awaitingApproval++;
        else row.processing++;
      }
    }

    const q = search.trim().toLowerCase();
    const list = Array.from(map.values())
      .filter(r => !q || r.fullName.toLowerCase().includes(q) || r.email.toLowerCase().includes(q))
      .sort((a, b) => b.activeTotal - a.activeTotal || b.completed - a.completed);

    return {
      staffRows: list,
      unassignedCount: unassigned,
      unassignedOverdue: unassignedBreached,
    };
  }, [orders, staffMembers, search]);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-600" />
              <span>Staff Workload &amp; Capacity</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live assignment distribution, stage breakdown, and SLA compliance across authorized manual operators.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-[11px] text-slate-500 font-semibold uppercase">Unassigned Active</p>
              <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{unassignedCount}</p>
            </div>
            <button
              type="button"
              onClick={() => onInspectStaffQueue('unassigned')}
              className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-semibold"
            >
              Inspect Pool
            </button>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-[11px] text-slate-500 font-semibold uppercase">Unassigned Overdue</p>
              <p className="text-xl font-extrabold text-rose-600 dark:text-rose-400 mt-0.5">{unassignedOverdue}</p>
            </div>
            <AlertTriangle className="w-5 h-5 text-rose-500" />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <p className="text-[11px] text-slate-500 font-semibold uppercase">Eligible Operators</p>
              <p className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{staffMembers.length}</p>
            </div>
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
          </div>
        </div>

        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter staff by name or email..."
            className="w-full pl-8 pr-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading && orders.length === 0 ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span>Computing staff workload...</span>
          </div>
        ) : staffRows.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Inbox className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-xs text-slate-500">No staff workload records found.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[10px] font-semibold">
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-3 text-center">Active Queue</th>
                  <th className="py-3 px-3 text-center">Processing</th>
                  <th className="py-3 px-3 text-center">Awaiting Customer</th>
                  <th className="py-3 px-3 text-center">Awaiting Verify</th>
                  <th className="py-3 px-3 text-center">Awaiting Approval</th>
                  <th className="py-3 px-3 text-center">SLA Overdue</th>
                  <th className="py-3 px-3 text-center">Completed</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {staffRows.map(row => (
                  <tr key={row.staffId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4">
                      <p className="font-bold text-slate-900 dark:text-white">{row.fullName}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {row.email || row.role} &bull; <span className="uppercase">{row.role}</span>
                      </p>
                    </td>
                    <td className="py-3 px-3 text-center font-bold text-slate-900 dark:text-white">
                      {row.activeTotal}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-blue-600 dark:text-blue-400">
                      {row.processing}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-amber-600 dark:text-amber-400">
                      {row.awaitingCustomer}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-indigo-600 dark:text-indigo-400">
                      {row.awaitingVerification}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-purple-600 dark:text-purple-400">
                      {row.awaitingApproval}
                    </td>
                    <td className="py-3 px-3 text-center">
                      {row.slaBreached > 0 ? (
                        <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 font-mono font-bold">
                          {row.slaBreached}
                        </span>
                      ) : (
                        <span className="text-slate-400 font-mono">0</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                      {row.completed}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectStaffQueue(row.staffId)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition"
                      >
                        <Clock className="w-3 h-3" />
                        <span>View Queue</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
