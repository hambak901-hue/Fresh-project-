/**
 * @file OrdersReceiptsView.tsx
 * Dedicated Orders & Receipts page:
 * - Service & status filters plus search across all Telecom & VTU orders
 * - Live reference status query tool (api.verifyTelecomTransaction) with per-row locking
 * - Clearly distinguishes Successful, Pending, Failed, and Refunded statuses
 * - Strictly gates Official Receipt generation to confirmed 'successful' transactions
 * - Loads stored PIN vouchers for Airtime/Data PIN orders on demand
 * - Responsive mobile card list + desktop table
 */

import React, { useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import { TelecomOrder } from '../../../types';
import {
  CatalogStatusInfo,
  CustomerAccountSnapshot,
  formatNaira,
  formatOrderTimestamp,
  normalizeOrderOutcome,
  TransactionExecutionResult,
} from './types';
import { TelecomCatalogNotice, TelecomReceiptPage } from './TelecomShared';
import { CarrierLogo } from './CarrierLogo';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';

interface OrdersReceiptsViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  orders: TelecomOrder[];
  ordersStatus?: CatalogStatusInfo;
  onRefreshOrders: () => Promise<void>;
  initialOrderToInspect?: TelecomOrder | null;
  onConsumeInitialOrder?: () => void;
}

const SERVICE_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Services' },
  { value: 'airtime', label: 'Airtime' },
  { value: 'data', label: 'Data Bundles' },
  { value: 'airtime_pin', label: 'Airtime PINs' },
  { value: 'data_pin', label: 'Data PINs' },
  { value: 'airtime_swap', label: 'Airtime to Cash' },
  { value: 'cable', label: 'Cable TV' },
  { value: 'electricity', label: 'Electricity' },
  { value: 'exam', label: 'Exam Cards' },
  { value: 'bulksms', label: 'Bulk SMS' },
];

const STATUS_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Statuses' },
  { value: 'successful', label: 'Successful' },
  { value: 'pending', label: 'Pending' },
  { value: 'refunded', label: 'Refunded' },
  { value: 'failed', label: 'Failed' },
];

function getStatusBadgeMeta(outcome: 'successful' | 'pending' | 'failed' | 'refunded') {
  if (outcome === 'successful') {
    return {
      label: 'Successful',
      colorClass: 'text-emerald-700 dark:text-emerald-400',
      Icon: CheckCircle2,
    };
  }
  if (outcome === 'pending') {
    return {
      label: 'Pending',
      colorClass: 'text-amber-700 dark:text-amber-400',
      Icon: Clock,
    };
  }
  if (outcome === 'refunded') {
    return {
      label: 'Refunded',
      colorClass: 'text-sky-700 dark:text-sky-400',
      Icon: RotateCcw,
    };
  }
  return {
    label: 'Failed',
    colorClass: 'text-rose-700 dark:text-rose-400',
    Icon: AlertCircle,
  };
}

export const OrdersReceiptsView: React.FC<OrdersReceiptsViewProps> = ({
  customerName,
  customerEmail,
  orders,
  ordersStatus,
  onRefreshOrders,
  initialOrderToInspect,
  onConsumeInitialOrder,
}) => {
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [queryRef, setQueryRef] = useState<string>('');
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [queryFeedback, setQueryFeedback] = useState<{
    tone: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [loadingOrderId, setLoadingOrderId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [activeReceipt, setActiveReceipt] = useState<TransactionExecutionResult | null>(null);

  React.useEffect(() => {
    if (!initialOrderToInspect) return;
    const outcome = normalizeOrderOutcome(
      initialOrderToInspect.status,
      (initialOrderToInspect as any).normalized_status
    );
    if (outcome === 'successful') {
      void handleOpenOfficialReceipt(initialOrderToInspect);
    } else {
      const ref =
        initialOrderToInspect.reference ||
        initialOrderToInspect.provider_ref ||
        initialOrderToInspect.id;
      setQueryRef(ref);
      setSearchTerm(ref);
    }
    onConsumeInitialOrder?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrderToInspect?.id]);

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((ord) => {
      const srv = (ord.service_type || ord.service || '').toLowerCase();
      if (serviceFilter !== 'all' && srv !== serviceFilter) return false;
      const outcome = normalizeOrderOutcome(ord.status, (ord as any).normalized_status);
      if (statusFilter !== 'all' && outcome !== statusFilter) return false;
      if (!q) return true;
      return (
        (ord.reference || '').toLowerCase().includes(q) ||
        (ord.provider_ref || '').toLowerCase().includes(q) ||
        (ord.phone || ord.recipient || '').toLowerCase().includes(q) ||
        (ord.plan || '').toLowerCase().includes(q) ||
        (ord.network || '').toLowerCase().includes(q)
      );
    });
  }, [orders, serviceFilter, statusFilter, searchTerm]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshOrders();
    } finally {
      setRefreshing(false);
    }
  };

  const handleVerifyRef = async (ref: string) => {
    const cleanRef = ref.trim();
    if (!cleanRef || verifyingRef) return;
    setVerifyingRef(cleanRef);
    setQueryFeedback(null);
    try {
      const res = await api.verifyTelecomTransaction(cleanRef);
      const nextRaw =
        res.order?.status ||
        (res.order as any)?.normalized_status ||
        res.result?.status ||
        'checked';
      const outcomeLabel = String(nextRaw).toUpperCase();
      setQueryFeedback({
        tone: outcomeLabel === 'SUCCESSFUL' || outcomeLabel === 'COMPLETED' ? 'success' : 'info',
        text: `Reference ${cleanRef}: current backend status is ${outcomeLabel}.`,
      });
      await onRefreshOrders();
    } catch (err: any) {
      setQueryFeedback({
        tone: 'error',
        text: err?.message || `Unable to verify reference ${cleanRef}. Please try again shortly.`,
      });
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleOpenOfficialReceipt = async (order: TelecomOrder) => {
    const outcome = normalizeOrderOutcome(order.status, (order as any).normalized_status);
    if (outcome !== 'successful') return;
    const srv = (order.service_type || order.service || 'data') as Exclude<
      TransactionExecutionResult['serviceKey'],
      'history'
    >;

    let loadedVouchers = Array.isArray(order.vouchers) ? order.vouchers : [];
    let voucherNote: string | undefined;
    if ((srv === 'airtime_pin' || srv === 'data_pin') && loadedVouchers.length === 0) {
      setLoadingOrderId(order.id);
      try {
        const res = await api.getTelecomOrderVouchers(order.id);
        loadedVouchers = res.vouchers || [];
        if (loadedVouchers.length === 0) {
          voucherNote =
            'No voucher PINs were returned for this historical order. Contact support with the transaction reference if needed.';
        }
      } catch {
        loadedVouchers = [];
        voucherNote =
          'Unable to load stored voucher PINs right now. Try again shortly or contact support with this reference.';
      } finally {
        setLoadingOrderId(null);
      }
    }

    const meta = typeof order.metadata === 'object' && order.metadata ? order.metadata : {};
    const examPins = Array.isArray(meta.cards) ? meta.cards : undefined;
    const examNote =
      srv === 'exam' && (!examPins || examPins.length === 0)
        ? 'Exam scratch card PINs are not retained on past order records after purchase. Please keep the copy shown immediately after checkout or contact support with your transaction reference.'
        : undefined;
    const smsNote =
      srv === 'bulksms'
        ? 'This receipt confirms order submission to the SMS gateway. It does not guarantee handset delivery.'
        : undefined;

    setActiveReceipt({
      outcome: 'successful',
      serviceKey: srv,
      serviceTitle:
        SERVICE_FILTER_OPTIONS.find((opt) => opt.value === srv)?.label || 'Telecom & VTU Service',
      message: 'Official confirmed transaction receipt',
      reference: order.reference || order.provider_ref || order.id,
      timestamp: order.created_at,
      networkOrProvider: order.network || 'HAMBAKTECH',
      recipientLabel:
        srv === 'cable'
          ? 'Smartcard / IUC'
          : srv === 'electricity'
          ? 'Meter Number'
          : srv === 'airtime_pin' || srv === 'data_pin'
          ? 'Card Order'
          : 'Recipient',
      recipientValue: order.phone || order.recipient || '—',
      planOrDescription: order.plan || srv.toUpperCase(),
      nominalAmount: Number(order.face_value ?? meta.face_value ?? order.amount ?? 0),
      discountAmount: Number(order.discount_saved ?? meta.discount_saved ?? 0),
      netPayable: Number(order.amount || 0),
      order,
      vouchers: loadedVouchers,
      electricityToken: order.token || meta.token,
      electricityUnits: order.units || meta.units,
      examPins,
      receiptNote: voucherNote || examNote || smsNote,
    });
  };

  if (activeReceipt) {
    return (
      <div className="space-y-6">
        <TelecomReceiptPage
          result={activeReceipt}
          customerName={customerName}
          customerEmail={customerEmail}
          onBack={() => setActiveReceipt(null)}
          onNewOrder={() => setActiveReceipt(null)}
        />
      </div>
    );
  }

  const isLoading = ordersStatus?.status === 'loading';
  const hasOrdersError =
    ordersStatus?.status === 'error' ||
    ordersStatus?.status === 'auth_expired' ||
    ordersStatus?.status === 'invalid';

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Receipt className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
              <span>Orders &amp; Receipts</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Track Telecom &amp; VTU transactions, verify pending orders, and print official receipts for confirmed successful orders.
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing || isLoading}
            onClick={() => void handleManualRefresh()}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2 disabled:opacity-50 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || isLoading ? 'animate-spin' : ''}`} />
            <span>{refreshing || isLoading ? 'Refreshing...' : 'Refresh History'}</span>
          </button>
        </div>

        {/* Status Query & Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-3">
            <label htmlFor="orders-service-filter" className="sr-only">
              Filter by service
            </label>
            <select
              id="orders-service-filter"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:border-blue-600 dark:focus:border-emerald-500"
            >
              {SERVICE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label htmlFor="orders-status-filter" className="sr-only">
              Filter by status
            </label>
            <select
              id="orders-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:border-blue-600 dark:focus:border-emerald-500"
            >
              {STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-3 relative">
            <label htmlFor="orders-search" className="sr-only">
              Search orders
            </label>
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="orders-search"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search phone, meter, IUC, ref..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-blue-600 dark:focus:border-emerald-500"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex gap-2">
            <label htmlFor="orders-verify-ref" className="sr-only">
              Verify transaction reference
            </label>
            <input
              id="orders-verify-ref"
              type="text"
              value={queryRef}
              onChange={(e) => setQueryRef(e.target.value)}
              placeholder="Verify reference (HT-...)"
              className="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-blue-600 dark:focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={() => void handleVerifyRef(queryRef)}
              disabled={Boolean(verifyingRef) || !queryRef.trim()}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-emerald-600 hover:opacity-90 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap transition"
            >
              {verifyingRef === queryRef.trim() && queryRef.trim() ? 'Checking...' : 'Verify'}
            </button>
          </div>
        </div>

        {queryFeedback && (
          <div
            role="status"
            className={`p-3.5 rounded-xl border text-xs ${
              queryFeedback.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
                : queryFeedback.tone === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200'
                : 'bg-blue-50 dark:bg-slate-950 border-blue-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
            }`}
          >
            {queryFeedback.text}
          </div>
        )}

        {hasOrdersError && ordersStatus && (
          <TelecomCatalogNotice
            status={ordersStatus}
            serviceLabel="Order History"
            onRetry={() => void handleManualRefresh()}
          />
        )}

        {/* Orders Content */}
        {isLoading && orders.length === 0 ? (
          <div className="space-y-2.5">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
              />
            ))}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
            {hasOrdersError
              ? 'Order history could not be loaded. Use Retry above.'
              : orders.length === 0
              ? 'You have no telecom transactions yet.'
              : 'No transactions match your current filters.'}
          </div>
        ) : (
          <>
            {/* Mobile Stacked Cards */}
            <div className="md:hidden space-y-3">
              {filteredOrders.map((order) => {
                const outcome = normalizeOrderOutcome(order.status, (order as any).normalized_status);
                const badge = getStatusBadgeMeta(outcome);
                const StatusIcon = badge.Icon;
                const displayRef = order.reference || order.provider_ref || order.id;
                const srvLabel =
                  SERVICE_FILTER_OPTIONS.find(
                    (o) => o.value === (order.service_type || order.service || '').toLowerCase()
                  )?.label || (order.service_type || order.service || 'Order').toUpperCase();
                const isRowVerifying = verifyingRef === displayRef;

                return (
                  <div
                    key={order.id}
                    className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          {order.network && <CarrierLogo carrier={order.network} size="xs" />}
                          <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {srvLabel}
                          </div>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                          {order.network ? `${order.network} · ` : ''}
                          {order.plan || '—'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                          {formatNaira(order.amount)}
                        </div>
                        <div
                          className={`inline-flex items-center gap-1 text-[11px] font-bold mt-0.5 ${badge.colorClass}`}
                        >
                          <StatusIcon className="w-3.5 h-3.5" />
                          <span>{badge.label}</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1 border-t border-slate-200/80 dark:border-slate-800 pt-2.5">
                      <div className="flex justify-between gap-3">
                        <span>Recipient</span>
                        <span className="font-mono text-slate-900 dark:text-slate-200 truncate">
                          {order.phone || order.recipient || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3">
                        <span>Reference</span>
                        <span className="font-mono text-slate-900 dark:text-slate-200 break-all text-right">
                          {displayRef}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3">
                        <span>Date</span>
                        <span className="font-mono tabular-nums">{formatOrderTimestamp(order.created_at)}</span>
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      {outcome === 'successful' ? (
                        <button
                          type="button"
                          disabled={loadingOrderId === order.id}
                          onClick={() => void handleOpenOfficialReceipt(order)}
                          className="min-h-[42px] px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{loadingOrderId === order.id ? 'Loading...' : 'View Receipt'}</span>
                        </button>
                      ) : outcome === 'pending' ? (
                        <button
                          type="button"
                          disabled={Boolean(verifyingRef)}
                          onClick={() => void handleVerifyRef(displayRef)}
                          className="min-h-[42px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5 transition disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isRowVerifying ? 'animate-spin' : ''}`} />
                          <span>{isRowVerifying ? 'Checking...' : 'Check Status'}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {outcome === 'refunded' ? 'Refunded — no receipt' : 'No receipt issued'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-bold">Date / Reference</th>
                    <th className="px-4 py-3 font-bold">Service &amp; Plan</th>
                    <th className="px-4 py-3 font-bold">Recipient</th>
                    <th className="px-4 py-3 font-bold text-right">Amount</th>
                    <th className="px-4 py-3 font-bold">Status</th>
                    <th className="px-4 py-3 font-bold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredOrders.map((order) => {
                    const outcome = normalizeOrderOutcome(
                      order.status,
                      (order as any).normalized_status
                    );
                    const badge = getStatusBadgeMeta(outcome);
                    const StatusIcon = badge.Icon;
                    const displayRef = order.reference || order.provider_ref || order.id;
                    const srvLabel =
                      SERVICE_FILTER_OPTIONS.find(
                        (o) => o.value === (order.service_type || order.service || '').toLowerCase()
                      )?.label || (order.service_type || order.service || 'Order').toUpperCase();
                    const isRowVerifying = verifyingRef === displayRef;

                    return (
                      <tr
                        key={order.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-950/60 transition"
                      >
                        <td className="px-4 py-3.5 align-top">
                          <div className="font-mono font-bold text-slate-900 dark:text-white break-all">
                            {displayRef}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            {formatOrderTimestamp(order.created_at)}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex items-center gap-2">
                            {order.network && <CarrierLogo carrier={order.network} size="xs" />}
                            <span className="font-bold text-slate-900 dark:text-white">{srvLabel}</span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                            {order.network ? `${order.network} · ` : ''}
                            {order.plan}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top font-mono text-slate-800 dark:text-slate-200">
                          {order.phone || order.recipient || '—'}
                        </td>
                        <td className="px-4 py-3.5 align-top text-right font-mono font-extrabold text-slate-900 dark:text-white tabular-nums">
                          {formatNaira(order.amount)}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <span
                            className={`inline-flex items-center gap-1 font-bold uppercase text-[11px] ${badge.colorClass}`}
                          >
                            <StatusIcon className="w-3.5 h-3.5" />
                            <span>{badge.label}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3.5 align-top text-right">
                          {outcome === 'successful' ? (
                            <button
                              type="button"
                              disabled={loadingOrderId === order.id}
                              onClick={() => void handleOpenOfficialReceipt(order)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5 transition"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>{loadingOrderId === order.id ? 'Loading...' : 'Receipt'}</span>
                            </button>
                          ) : outcome === 'pending' ? (
                            <button
                              type="button"
                              disabled={Boolean(verifyingRef)}
                              onClick={() => void handleVerifyRef(displayRef)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold inline-flex items-center gap-1.5 transition disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${isRowVerifying ? 'animate-spin' : ''}`}
                              />
                              <span>{isRowVerifying ? 'Checking...' : 'Check Status'}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {outcome === 'refunded' ? 'Refunded' : 'No receipt'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

