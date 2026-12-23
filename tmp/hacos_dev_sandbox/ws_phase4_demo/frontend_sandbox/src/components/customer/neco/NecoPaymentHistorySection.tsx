/**
 * @file NecoPaymentHistorySection.tsx
 * Customer & School NECO NCEE Payment History & Itemized Receipt Viewer.
 * Backed strictly by owner-scoped endpoints:
 *   - GET /api/neco/payments
 *   - GET /api/neco/payments/:reference (via NecoPaymentCheckoutModal mode="receipt")
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CreditCard,
  Loader2,
  Receipt,
  RefreshCw,
  Search,
  UserCheck,
} from 'lucide-react';
import { api } from '../../../lib/api';
import type { NecoPaymentReceipt } from '../../../types';
import { NecoPaymentCheckoutModal } from './NecoPaymentCheckoutModal';

const PAYMENT_PAGE_SIZE = 25;

const fmtNaira = (amount: number | undefined | null): string =>
  `₦${Number(amount || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtDateTime = (val?: string | null): string => {
  if (!val) return '—';
  const d = new Date(val.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

function statusBadgeMeta(status: string): { label: string; cls: string } {
  switch ((status || '').toLowerCase()) {
    case 'successful':
      return {
        label: 'Successful',
        cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
      };
    case 'partially_refunded':
      return {
        label: 'Partially Refunded',
        cls: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
      };
    case 'refunded':
      return {
        label: 'Refunded',
        cls: 'border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300',
      };
    case 'failed':
      return {
        label: 'Failed',
        cls: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300',
      };
    default:
      return {
        label: 'Pending',
        cls: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
  }
}

export function NecoPaymentHistorySection() {
  const [payments, setPayments] = useState<NecoPaymentReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'individual' | 'school_bulk'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [page, setPage] = useState(1);

  const [selectedReceiptRef, setSelectedReceiptRef] = useState<string | null>(null);

  const loadPayments = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await api.listNecoPayments(100);
      setPayments(res.payments || []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Unable to load NECO NCEE payment history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadPayments(false);
  }, [loadPayments]);

  const totals = useMemo(() => {
    let totalPaid = 0;
    let totalRefunded = 0;
    let settledCount = 0;
    for (const p of payments) {
      if (p.status === 'successful' || p.status === 'partially_refunded' || p.status === 'refunded') {
        totalPaid += Number(p.total_amount || 0);
        totalRefunded += Number(p.refunded_amount || 0);
        settledCount++;
      }
    }
    return {
      count: payments.length,
      settledCount,
      totalPaid,
      totalRefunded,
      netPaid: Math.max(0, totalPaid - totalRefunded),
    };
  }, [payments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (typeFilter !== 'all' && p.registration_type !== typeFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.payment_reference.toLowerCase().includes(q) ||
        (p.batch_reference || '').toLowerCase().includes(q) ||
        (p.batch_title || '').toLowerCase().includes(q) ||
        (p.transaction_id || '').toLowerCase().includes(q)
      );
    });
  }, [payments, typeFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAYMENT_PAGE_SIZE));
  const safePage = Math.min(totalPages, Math.max(1, page));
  const paged = useMemo(
    () => filtered.slice((safePage - 1) * PAYMENT_PAGE_SIZE, safePage * PAYMENT_PAGE_SIZE),
    [filtered, safePage]
  );

  return (
    <div className="space-y-4">
      {/* Header + Refresh */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 sm:px-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white tracking-tight">
              <CreditCard className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              NECO NCEE Payment History &amp; Receipts
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Review all wallet charges, candidate counts, refunds, and downloadable itemized receipts for your NECO NCEE submissions.
            </p>
          </div>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => loadPayments(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* KPI Cards */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Transactions</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {totals.count}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Paid</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {fmtNaira(totals.totalPaid)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Refunded</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums text-purple-700 dark:text-purple-400">
              {fmtNaira(totals.totalRefunded)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Net Settled</div>
            <div className="mt-0.5 text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {fmtNaira(totals.netPaid)}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 md:grid-cols-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="relative md:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search payment ref, batch ref, title, or wallet tx..."
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value as typeof typeFilter);
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">All Registration Types</option>
          <option value="individual">Individual Only</option>
          <option value="school_bulk">School Bulk Only</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="all">All Statuses</option>
          <option value="successful">Successful</option>
          <option value="partially_refunded">Partially Refunded</option>
          <option value="refunded">Refunded</option>
          <option value="pending">Pending</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
              <tr>
                <th className="px-4 py-3">Payment Ref</th>
                <th className="px-4 py-3">Type &amp; Batch</th>
                <th className="px-4 py-3">Candidates</th>
                <th className="px-4 py-3">Amount Paid</th>
                <th className="px-4 py-3">Refunded</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading payment history...
                    </span>
                  </td>
                </tr>
              ) : paged.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-500 dark:text-slate-400">
                    No NECO NCEE payment records match your filters.
                  </td>
                </tr>
              ) : (
                paged.map((p) => {
                  const st = statusBadgeMeta(p.status);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          {p.payment_reference}
                        </div>
                        {p.transaction_id && (
                          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            Wallet Tx: {p.transaction_id.slice(0, 14)}…
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                          {p.registration_type === 'school_bulk' ? (
                            <Building2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          )}
                          {p.registration_type === 'school_bulk' ? 'School Bulk' : 'Individual'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {p.batch_reference || '—'}
                          {p.batch_title ? ` · ${p.batch_title}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-900 dark:text-white">
                        {p.candidate_count}
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-900 dark:text-white">
                        {fmtNaira(p.total_amount)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-purple-700 dark:text-purple-400">
                        {p.refunded_amount > 0 ? fmtNaira(p.refunded_amount) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-500 dark:text-slate-400">
                        {fmtDateTime(p.paid_at || p.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedReceiptRef(p.payment_reference)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-emerald-400 dark:hover:text-emerald-300 whitespace-nowrap shrink-0"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          View Receipt
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > PAYMENT_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
            <span className="tabular-nums">
              Showing {(safePage - 1) * PAYMENT_PAGE_SIZE + 1}–
              {Math.min(safePage * PAYMENT_PAGE_SIZE, filtered.length)} of {filtered.length} payments
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
              >
                Prev
              </button>
              <span className="px-2 font-semibold tabular-nums">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Receipt Modal (reuses NecoPaymentCheckoutModal mode="receipt") */}
      <NecoPaymentCheckoutModal
        isOpen={!!selectedReceiptRef}
        onClose={() => setSelectedReceiptRef(null)}
        mode="receipt"
        paymentReference={selectedReceiptRef || undefined}
      />
    </div>
  );
}
