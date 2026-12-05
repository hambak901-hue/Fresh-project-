/**
 * @file NecoPaymentCheckoutModal.tsx
 * Shared NECO NCEE Phase 4 Wallet Checkout & Itemized Payment Receipt Modal.
 *
 * Supports:
 *  - Individual candidate wallet checkout (`mode === 'individual'`)
 *  - Selected-candidate or full school bulk batch checkout (`mode === 'school_bulk'`)
 *  - Viewing an existing payment receipt (`mode === 'receipt'`)
 *  - Stable idempotency keys via `useIdempotentOperation` (retired only on terminal outcome;
 *    preserved across timeouts/5xx for safe retry with zero double-debit).
 *  - Server-side Transaction PIN authorization via the existing `TransactionPinModal`.
 *  - Full Light & Dark mode contrast.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  X,
  Wallet,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  Receipt,
  Building2,
  Users,
  RefreshCw,
} from 'lucide-react';
import { api } from '../../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../../lib/idempotency';
import { TransactionPinModal } from '../TransactionPinModal';
import { useAuth } from '../../../context/AuthContext';
import type {
  NecoBatchCheckoutQuote,
  NecoIndividualQuote,
  NecoPaymentReceipt,
} from '../../../types';

interface NecoPaymentCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'individual' | 'school_bulk' | 'receipt';
  targetId?: string;
  targetLabel?: string;
  selectedCandidateIds?: string[];
  paymentReference?: string;
  onPaymentSuccess?: (receipt: NecoPaymentReceipt, meta?: { wasSplit?: boolean; committedBatchId?: string | null }) => void;
  onNavigateToWallet?: () => void;
}

const formatNaira = (amount: number): string =>
  `₦${Number(amount || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function NecoPaymentCheckoutModal({
  isOpen,
  onClose,
  mode,
  targetId,
  targetLabel,
  selectedCandidateIds,
  paymentReference,
  onPaymentSuccess,
  onNavigateToWallet,
}: NecoPaymentCheckoutModalProps) {
  const { user, refreshUser } = useAuth();
  const idemp = useIdempotentOperation(mode === 'individual' ? 'necoind' : 'necoblk');

  const [loading, setLoading] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertainError, setUncertainError] = useState(false);

  const [indQuote, setIndQuote] = useState<NecoIndividualQuote | null>(null);
  const [bulkQuote, setBulkQuote] = useState<NecoBatchCheckoutQuote | null>(null);
  const [receipt, setReceipt] = useState<NecoPaymentReceipt | null>(null);
  const [wasSplit, setWasSplit] = useState(false);

  const [pinModalOpen, setPinModalOpen] = useState(false);

  const loadData = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    setError(null);
    setUncertainError(false);

    try {
      if (mode === 'receipt' && paymentReference) {
        const res = await api.getNecoPaymentReceipt(paymentReference);
        setReceipt(res.payment);
      } else if (mode === 'individual' && targetId) {
        const res = await api.quoteNecoIndividualApplication(targetId);
        setIndQuote(res.quote);
      } else if (mode === 'school_bulk' && targetId) {
        const res = await api.quoteNecoBatchCheckout(targetId, selectedCandidateIds);
        setBulkQuote(res.quote);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load payment details. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [isOpen, mode, targetId, paymentReference, selectedCandidateIds]);

  useEffect(() => {
    if (isOpen) {
      setReceipt(null);
      setIndQuote(null);
      setBulkQuote(null);
      setWasSplit(false);
      setPinModalOpen(false);
      loadData();
    }
  }, [isOpen, loadData]);

  if (!isOpen) return null;

  const activeTotal = mode === 'individual'
    ? (indQuote?.total_amount ?? 0)
    : (bulkQuote?.total_amount ?? 0);

  const activeBalance = mode === 'individual'
    ? (indQuote?.wallet_balance ?? 0)
    : (bulkQuote?.wallet_balance ?? 0);

  const activeShortfall = mode === 'individual'
    ? (indQuote?.shortfall ?? 0)
    : (bulkQuote?.shortfall ?? 0);

  const canPay = mode === 'individual'
    ? Boolean(indQuote?.can_pay)
    : Boolean(bulkQuote?.can_pay);

  const hasSufficient = mode === 'individual'
    ? Boolean(indQuote?.has_sufficient_balance)
    : Boolean(bulkQuote?.has_sufficient_balance);

  const executePaymentWithPin = async (verifiedPin?: string) => {
    setPinModalOpen(false);
    const pin = (verifiedPin || '').trim();
    if (!pin || !targetId) {
      setError('Transaction PIN is required to authorize payment.');
      return;
    }

    // Synchronous double-click lock
    if (!idemp.tryEnterFlight()) {
      return;
    }

    const sortedCandIds =
      mode === 'school_bulk'
        ? [...(selectedCandidateIds && selectedCandidateIds.length > 0
            ? selectedCandidateIds
            : (bulkQuote?.eligible_candidate_ids || []))].sort()
        : [targetId];

    const signature = buildOperationSignature([
      'neco_pay',
      mode,
      user?.id || '',
      targetId,
      sortedCandIds,
      activeTotal,
    ]);
    const idempotencyKey = idemp.acquireKey(signature);

    setPaying(true);
    setError(null);
    setUncertainError(false);

    try {
      if (mode === 'individual') {
        const res = await api.payNecoIndividualApplication(targetId, {
          transaction_pin: pin,
          idempotency_key: idempotencyKey,
        });
        idemp.retireKey(signature);
        setReceipt(res.payment);
        await refreshUser().catch(() => {});
        onPaymentSuccess?.(res.payment);
      } else if (mode === 'school_bulk') {
        const res = await api.payNecoBatchCheckout(targetId, {
          transaction_pin: pin,
          idempotency_key: idempotencyKey,
          candidate_ids: sortedCandIds,
        });
        idemp.retireKey(signature);
        setWasSplit(Boolean(res.was_split));
        setReceipt(res.payment);
        await refreshUser().catch(() => {});
        onPaymentSuccess?.(res.payment, {
          wasSplit: Boolean(res.was_split),
          committedBatchId: res.committed_batch?.id ?? res.payment.batch_id,
        });
      }
    } catch (err: any) {
      if (isUncertainNetworkOutcome(err)) {
        // Keep the idempotency key so the retry safely replays the same logical operation!
        setUncertainError(true);
        setError(
          'Network response was interrupted. Your payment may still have been processed—click "Retry Safely" to check and complete without double-debiting.'
        );
      } else {
        if (isTerminalRejectionError(err)) {
          idemp.retireKey(signature);
        }
        setError(err?.message || 'Payment could not be completed.');
      }
    } finally {
      idemp.leaveFlight();
      setPaying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
              {receipt ? <Receipt className="w-5 h-5" /> : <Wallet className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {receipt
                  ? 'NECO NCEE Payment Receipt'
                  : mode === 'individual'
                  ? 'Individual Wallet Checkout'
                  : 'School Bulk Wallet Checkout'}
              </h3>
              {targetLabel && !receipt && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{targetLabel}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={paying}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close checkout modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-600 dark:text-emerald-400" />
              <p className="text-sm font-medium">Calculating verified server quote…</p>
            </div>
          ) : receipt ? (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                    {receipt.status === 'refunded'
                      ? 'Payment Refunded to Wallet'
                      : receipt.idempotent_replay
                      ? 'Existing Payment Receipt Retrieved (No Double Debit)'
                      : 'Payment Successful — Queued for HAMBAK Manual Processing'}
                  </p>
                  <p className="text-emerald-800/80 dark:text-emerald-300/80 text-xs mt-0.5">
                    Reference: <span className="font-mono font-semibold">{receipt.payment_reference}</span>
                    {wasSplit && ' • Selected candidates were split into a new committed batch; unselected drafts remain untouched.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Candidates</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">{receipt.candidate_count}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Paid</div>
                  <div className="text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">{formatNaira(receipt.total_amount)}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Status</div>
                  <div className="text-sm font-bold uppercase text-slate-900 dark:text-white mt-1.5">{receipt.status}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Paid At</div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-1.5">
                    {receipt.paid_at ? new Date(receipt.paid_at).toLocaleString() : '—'}
                  </div>
                </div>
              </div>

              {receipt.batch_reference && (
                <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                  <span>Committed Batch Reference</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">{receipt.batch_reference}</span>
                </div>
              )}

              {receipt.items && receipt.items.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Itemized Candidates ({receipt.items.length})
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                    {receipt.items.map(it => (
                      <div key={it.id} className="px-4 py-2.5 flex items-center justify-between text-xs gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">{it.candidate_name}</div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                            {it.application_reference}
                            {it.exam_centre_name ? ` • ${it.exam_centre_name}` : ''}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-bold text-slate-900 dark:text-white">{formatNaira(it.unit_price)}</div>
                          <div className={`text-[10px] font-semibold uppercase ${
                            it.refund_status === 'refunded'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}>
                            {it.refund_status === 'refunded' ? 'Refunded' : it.payment_status}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {error && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="flex-1">{error}</div>
                </div>
              )}

              {/* Financial Summary */}
              {(indQuote || bulkQuote) && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" /> Payable Candidates
                      </div>
                      <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">
                        {mode === 'individual' ? 1 : bulkQuote?.eligible_count ?? 0}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {formatNaira(mode === 'individual' ? (indQuote?.unit_price ?? 0) : (bulkQuote?.unit_price ?? 0))} / candidate
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                      <div className="text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                        Total Due (Server-Verified)
                      </div>
                      <div className="text-xl font-bold text-emerald-800 dark:text-emerald-300 mt-1">
                        {formatNaira(activeTotal)}
                      </div>
                      <div className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80 mt-0.5">
                        Single atomic wallet debit
                      </div>
                    </div>

                    <div className={`p-3.5 rounded-xl border ${
                      hasSufficient
                        ? 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                        : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800'
                    }`}>
                      <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Wallet Balance
                      </div>
                      <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">
                        {formatNaira(activeBalance)}
                      </div>
                      <div className={`text-[11px] font-medium mt-0.5 ${
                        hasSufficient
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}>
                        {hasSufficient ? 'Sufficient funds' : `Shortfall: ${formatNaira(activeShortfall)}`}
                      </div>
                    </div>
                  </div>

                  {/* Partial Split Notice */}
                  {mode === 'school_bulk' && bulkQuote?.will_split_batch && (
                    <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200">
                      <strong>Partial Batch Checkout:</strong> Paying for <strong>{bulkQuote.eligible_count}</strong> of{' '}
                      <strong>{bulkQuote.total_in_batch}</strong> candidates will automatically move the paid candidates into a new committed batch queued for processing. The remaining unpaid candidates stay in your draft batch.
                    </div>
                  )}

                  {/* Exam Centre Capacity Preview */}
                  {((mode === 'individual' && indQuote?.centre) || (mode === 'school_bulk' && bulkQuote && bulkQuote.centres.length > 0)) && (
                    <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5" /> Exam Centre Slot Reservation
                      </div>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                        {(mode === 'individual' ? [indQuote!.centre!] : bulkQuote!.centres).map(ec => (
                          <div key={ec.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-slate-900 dark:text-white">{ec.centre_name}</span>
                              {ec.centre_code && (
                                <span className="ml-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">({ec.centre_code})</span>
                              )}
                              {!ec.available && ec.reason && (
                                <div className="text-rose-600 dark:text-rose-400 text-[11px] mt-0.5">{ec.reason}</div>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <span className={`font-semibold ${ec.available ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {ec.needed_slots} slot{ec.needed_slots > 1 ? 's' : ''}
                              </span>
                              {ec.remaining_slots !== null && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {ec.remaining_slots} left
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Eligibility Issues */}
                  {mode === 'individual' && indQuote && indQuote.issues.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                      <p className="font-semibold">Resolve these items before paying:</p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {indQuote.issues.map((iss, idx) => <li key={idx}>{iss}</li>)}
                      </ul>
                    </div>
                  )}

                  {mode === 'school_bulk' && bulkQuote && bulkQuote.ineligible_candidates.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                      <p className="font-semibold">
                        {bulkQuote.ineligible_candidates.length} candidate(s) cannot be paid yet:
                      </p>
                      <div className="max-h-32 overflow-y-auto space-y-1">
                        {bulkQuote.ineligible_candidates.slice(0, 10).map(ic => (
                          <div key={ic.candidate_id} className="text-[11px]">
                            <span className="font-semibold">{ic.candidate_name}</span> ({ic.application_reference}): {ic.issues.join(' ')}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Security Notice */}
                  <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>
                      Protected by Transaction PIN, idempotency replay guard, and atomic slot locking. Fulfilment is processed by HAMBAK Manual Operations. You may self-cancel for an instant wallet refund only while the order remains pending and unclaimed.
                    </span>
                  </div>
                </>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={paying}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium transition-colors"
                >
                  Cancel
                </button>

                {!hasSufficient && onNavigateToWallet && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateToWallet();
                    }}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors"
                  >
                    Fund Wallet ({formatNaira(activeShortfall)} needed)
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setPinModalOpen(true)}
                  disabled={paying || (!canPay && !uncertainError)}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  {paying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Processing…
                    </>
                  ) : uncertainError ? (
                    <>
                      <RefreshCw className="w-4 h-4" /> Retry Safely
                    </>
                  ) : (
                    <>
                      <Wallet className="w-4 h-4" /> Pay {formatNaira(activeTotal)} with PIN
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <TransactionPinModal
        isOpen={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onSuccess={executePaymentWithPin}
        title="Authorize NECO NCEE Payment"
        description={`Confirm debit of ${formatNaira(activeTotal)} from your wallet for ${
          mode === 'individual'
            ? '1 individual NECO NCEE registration'
            : `${bulkQuote?.eligible_count ?? 0} NECO NCEE candidate(s)`
        }.`}
        amount={activeTotal}
      />
    </div>
  );
}
