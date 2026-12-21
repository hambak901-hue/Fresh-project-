/**
 * @file PinVendingViews.tsx
 * Dedicated views for:
 * - Airtime PINs (Printable recharge cards)
 * - Data PINs (Printable data e-PIN cards)
 * Preserves live stock, denomination/plan selection, max_quantity caps, business card header name,
 * in-memory draft state, idempotent execution locks, voucher loading on completion/requery,
 * honest out-of-stock/error notices, and 4-step workflow.
 */

import React, { useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../../lib/idempotency';
import { AirtimePinDenomination, DataPinDenomination } from '../../../types';
import {
  AirtimePinDraft,
  CarrierCode,
  CARRIERS,
  CatalogStatusInfo,
  CustomerAccountSnapshot,
  DataPinDraft,
  formatNaira,
  normalizeOrderOutcome,
  ReviewDraft,
  TransactionExecutionResult,
  WorkflowStep,
} from './types';
import { CarrierLogo } from './CarrierLogo';
import {
  TelecomAccountStrip,
  TelecomCatalogNotice,
  TelecomReceiptPage,
  TelecomResultPage,
  TelecomReviewPage,
  TelecomStepProgress,
} from './TelecomShared';
import { AlertCircle, ArrowRight, CreditCard, Printer, RotateCcw } from 'lucide-react';

interface AirtimePinServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  denominations: AirtimePinDenomination[];
  catalogueStatus: string;
  draft: AirtimePinDraft;
  onDraftChange: (patch: Partial<AirtimePinDraft>) => void;
  onClearDraft: () => void;
  catalogStatus?: CatalogStatusInfo;
  serviceAvailable?: boolean;
  unavailableReason?: string;
  onRetryCatalog?: () => void;
  onAuthorizePin: (
    title: string,
    description: string,
    amount: number,
    action: (pin?: string) => Promise<void>
  ) => void;
  onTransactionComplete: () => Promise<void>;
  onOpenHistory: () => void;
}

export const AirtimePinServiceView: React.FC<AirtimePinServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  denominations,
  catalogueStatus,
  draft,
  onDraftChange,
  onClearDraft,
  catalogStatus,
  serviceAvailable = true,
  unavailableReason,
  onRetryCatalog,
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const idemp = useIdempotentOperation('APIN');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [execResult, setExecResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requerying, setRequerying] = useState(false);

  const { network, selectedId, quantity, businessName } = draft;

  const networkDenoms = useMemo(
    () => denominations.filter((d) => String(d.network || '').toUpperCase() === network),
    [denominations, network]
  );

  const chosen = useMemo(() => {
    return (
      networkDenoms.find((d) => d.id === selectedId && d.in_stock && d.available_stock > 0) ||
      networkDenoms.find((d) => d.in_stock && d.available_stock > 0) ||
      null
    );
  }, [networkDenoms, selectedId]);

  const hasAnyCatalogStock = useMemo(
    () => denominations.some((d) => d.in_stock && d.available_stock > 0),
    [denominations]
  );

  const catalogBlocked =
    !serviceAvailable ||
    catalogStatus?.status === 'loading' ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'invalid';

  const canPurchase = Boolean(!catalogBlocked && hasAnyCatalogStock && chosen && chosen.in_stock && chosen.available_stock > 0);

  const maxAllowed = chosen
    ? Math.max(1, Math.min(chosen.max_quantity || 50, chosen.available_stock || 0))
    : 1;
  const safeQty = Math.max(1, Math.min(maxAllowed, Number(quantity) || 1));
  const unitPrice = chosen ? Number(chosen.selling_price ?? chosen.price ?? 0) : 0;
  const totalCost = Math.round(unitPrice * safeQty * 100) / 100;

  const handleProceedToReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (catalogBlocked) {
      setFormError(unavailableReason || catalogueStatus || 'Airtime PIN catalogue is currently unavailable.');
      return;
    }
    if (!chosen) {
      setFormError(`No in-stock Airtime PIN denominations are currently available for ${network}.`);
      return;
    }
    if (!chosen.in_stock || chosen.available_stock <= 0) {
      setFormError(`${network} ${formatNaira(chosen.denomination)} Airtime PINs are currently out of stock.`);
      return;
    }
    if (safeQty < 1 || safeQty > maxAllowed) {
      setFormError(`Quantity must be between 1 and ${maxAllowed} cards.`);
      return;
    }

    const cleanBiz = (businessName || '').trim() || 'HAMBAKTECH';
    onDraftChange({ businessName: cleanBiz, quantity: safeQty, selectedId: chosen.id });

    setReviewDraft({
      serviceKey: 'airtime_pin',
      serviceTitle: 'Airtime PIN Generation',
      summarySubtitle: `${safeQty}x ${network} ${formatNaira(chosen.denomination)} Recharge e-PIN(s)`,
      networkOrProvider: network,
      recipientLabel: 'Printed Card Name',
      recipientValue: cleanBiz,
      nominalAmount: chosen.denomination * safeQty,
      netPayable: totalCost,
      confirmLabel: `Generate PINs (${formatNaira(totalCost)})`,
      pinTitle: 'Authorize Airtime PIN Generation',
      pinDescription: `Enter your Transaction PIN to purchase ${safeQty}x ${network} ${formatNaira(chosen.denomination)} Recharge PIN card(s) for ${formatNaira(totalCost)}.`,
      items: [
        { label: 'Service', value: 'Airtime Recharge PIN Cards' },
        { label: 'Network', value: network },
        { label: 'Card Denomination', value: formatNaira(chosen.denomination) },
        { label: 'Unit Selling Price', value: formatNaira(unitPrice) },
        { label: 'Quantity', value: `${safeQty} card(s)` },
        { label: 'Card Header Name', value: cleanBiz },
        { label: 'Total Wallet Charge', value: formatNaira(totalCost), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirmPurchase = () => {
    if (!reviewDraft || !chosen || submitting || idemp.isInFlight()) return;
    const snap = chosen;
    const qty = safeQty;
    const cleanBiz = reviewDraft.recipientValue;
    const opSig = buildOperationSignature(['airtime_pin', snap.id, snap.network, snap.denomination, qty, cleanBiz]);
    const idempotencyKey = idemp.acquireKey(opSig, 'APIN');

    onAuthorizePin(
      reviewDraft.pinTitle,
      reviewDraft.pinDescription,
      totalCost,
      async (verifiedPin?: string) => {
        if (!idemp.tryEnterFlight()) return;
        setSubmitting(true);
        setStep('result');
        setExecResult({
          outcome: 'processing',
          serviceKey: 'airtime_pin',
          serviceTitle: 'Airtime PIN Generation',
          message: 'Generating recharge card PINs and serial numbers...',
          reference: '',
          timestamp: new Date().toISOString(),
          networkOrProvider: snap.network,
          recipientLabel: 'Printed Card Name',
          recipientValue: cleanBiz,
          planOrDescription: `${qty}x ${snap.network} ${formatNaira(snap.denomination)} Airtime PINs`,
          nominalAmount: snap.denomination * qty,
          netPayable: totalCost,
        });

        try {
          const res = await api.purchaseAirtimePin(
            {
              denominationId: snap.id,
              network: snap.network,
              denomination: snap.denomination,
              quantity: qty,
              businessName: cleanBiz,
              card_name: cleanBiz,
              transaction_pin: verifiedPin || '',
              idempotency_key: idempotencyKey,
            },
            idempotencyKey
          );

          const rawStatus = res.status || res.order?.status;
          const normStatus = (res.order as any)?.normalized_status;
          const hasIncompleteVouchers = Boolean(res.incomplete_vouchers);
          const outcome = hasIncompleteVouchers
            ? 'pending'
            : rawStatus || normStatus
            ? normalizeOrderOutcome(String(rawStatus || ''), normStatus)
            : res.success
            ? 'successful'
            : 'failed';
          const ref =
            res.reference ||
            res.order?.reference ||
            res.order?.provider_ref ||
            res.order?.id ||
            idempotencyKey;

          if (outcome !== 'pending') {
            idemp.retireKey(idempotencyKey);
          }
          if (outcome === 'successful') {
            onClearDraft();
          }

          setExecResult({
            outcome,
            serviceKey: 'airtime_pin',
            serviceTitle: 'Airtime PIN Generation',
            message:
              res.message ||
              (outcome === 'successful'
                ? 'Recharge PINs generated.'
                : outcome === 'refunded'
                ? 'Airtime PIN order was refunded.'
                : hasIncompleteVouchers
                ? 'Your order was received, but not all voucher PINs were returned yet.'
                : 'Airtime PIN order is awaiting confirmation.'),
            reference: ref,
            timestamp: res.order?.created_at || new Date().toISOString(),
            networkOrProvider: snap.network,
            recipientLabel: 'Printed Card Name',
            recipientValue: cleanBiz,
            planOrDescription: `${qty}x ${snap.network} ${formatNaira(snap.denomination)} Airtime PINs`,
            nominalAmount: snap.denomination * qty,
            netPayable: res.order?.amount ?? totalCost,
            balanceAfter: res.balance_after ?? res.newBalance,
            order: res.order,
            vouchers: res.vouchers || res.pins || [],
            requerySupported: outcome === 'pending',
            warningBanner: hasIncompleteVouchers
              ? 'Some recharge card PINs are still synchronizing. Click "Check Status" or check Orders & Receipts before placing a new order.'
              : undefined,
          });
          await onTransactionComplete();
        } catch (err: any) {
          const uncertain = isUncertainNetworkOutcome(err);
          if (isTerminalRejectionError(err)) {
            idemp.retireKey(idempotencyKey);
          }
          setExecResult({
            outcome: uncertain ? 'pending' : 'failed',
            serviceKey: 'airtime_pin',
            serviceTitle: 'Airtime PIN Generation',
            message: uncertain
              ? 'Connection timed out while generating your Airtime PINs. Check status before retrying to avoid duplicate charges.'
              : err?.message || 'Airtime PIN generation failed.',
            reference: idempotencyKey,
            timestamp: new Date().toISOString(),
            networkOrProvider: snap.network,
            recipientLabel: 'Printed Card Name',
            recipientValue: cleanBiz,
            planOrDescription: `${qty}x ${snap.network} ${formatNaira(snap.denomination)} Airtime PINs`,
            nominalAmount: snap.denomination * qty,
            netPayable: totalCost,
            requerySupported: uncertain,
          });
          await onTransactionComplete().catch(() => {});
        } finally {
          setSubmitting(false);
          idemp.leaveFlight();
        }
      }
    );
  };

  const handleRequery = async (reference: string) => {
    if (requerying || !reference) return;
    setRequerying(true);
    try {
      const res = await api.verifyTelecomTransaction(reference);
      const updated = normalizeOrderOutcome(
        res.order?.status || res.result?.status,
        (res.order as any)?.normalized_status
      );
      const loadedVouchers = res.vouchers || res.order?.vouchers || [];
      if (
        updated === 'successful' ||
        updated === 'failed' ||
        updated === 'refunded' ||
        loadedVouchers.length > 0
      ) {
        const finalOutcome = updated === 'pending' && loadedVouchers.length > 0 ? 'successful' : updated;
        idemp.retireKey();
        if (finalOutcome === 'successful') onClearDraft();
        setExecResult((prev) =>
          prev
            ? {
                ...prev,
                outcome: finalOutcome,
                message:
                  finalOutcome === 'failed'
                    ? 'Airtime PIN order failed. Check your wallet ledger for any reversal.'
                    : finalOutcome === 'refunded'
                    ? 'Airtime PIN order was refunded to your wallet.'
                    : `Verified ${loadedVouchers.length} delivered recharge PIN card(s).`,
                vouchers: loadedVouchers.length > 0 ? loadedVouchers : prev.vouchers,
                order: res.order || prev.order,
                requerySupported: false,
                warningBanner: undefined,
              }
            : prev
        );
        await onTransactionComplete();
      }
    } catch (err: any) {
      setExecResult((prev) =>
        prev
          ? {
              ...prev,
              message: err?.message || 'Unable to verify order status right now. Please try again shortly.',
            }
          : prev
      );
    } finally {
      setRequerying(false);
    }
  };

  const handleReset = () => {
    idemp.retireKey();
    onClearDraft();
    setStep('form');
    setFormError(null);
    setReviewDraft(null);
    setExecResult(null);
  };

  return (
    <div className="space-y-6">
      {step !== 'form' && (
        <>
          <TelecomAccountStrip
            account={account}
            pendingPayable={step === 'review' ? totalCost : 0}
          />
          <TelecomStepProgress
            step={step}
            allowReceiptStep={execResult?.outcome === 'successful'}
          />
        </>
      )}

      {step === 'form' && (
        <form
          onSubmit={handleProceedToReview}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Airtime PINs</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {catalogueStatus || 'Generate printable recharge card PINs and serial numbers from live stock.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Airtime PINs"
              emptyMessage={
                catalogueStatus ||
                'No Airtime PIN denominations are currently stocked for purchase. Check back once inventory is loaded.'
              }
              unavailableMessage={unavailableReason || catalogueStatus}
              onRetry={onRetryCatalog}
            />
          )}

          {!catalogStatus && !hasAnyCatalogStock && (
            <TelecomCatalogNotice
              status={{ status: 'empty' }}
              serviceLabel="Airtime PINs"
              emptyMessage={
                catalogueStatus || 'No Airtime PIN stock is currently available for purchase.'
              }
              onRetry={onRetryCatalog}
            />
          )}

          {formError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Network */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Network
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {CARRIERS.map((carrier) => (
                <button
                  key={carrier.code}
                  type="button"
                  disabled={catalogBlocked}
                  onClick={() => {
                    onDraftChange({ network: carrier.code, selectedId: '', quantity: 1 });
                    setFormError(null);
                  }}
                  className={`min-h-[48px] px-3 py-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    network === carrier.code
                      ? carrier.borderActive
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <CarrierLogo carrier={carrier.code} size="sm" />
                  <span>{carrier.code}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Denomination */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Recharge Card Denomination
            </span>
            {networkDenoms.length === 0 ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 text-center">
                No Airtime PIN denominations currently available for {network}.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {networkDenoms.map((den) => {
                  const active = chosen?.id === den.id;
                  const outOfStock = !den.in_stock || den.available_stock <= 0;
                  return (
                    <button
                      key={den.id}
                      type="button"
                      disabled={outOfStock || catalogBlocked}
                      onClick={() => {
                        onDraftChange({ selectedId: den.id, quantity: 1 });
                        setFormError(null);
                      }}
                      className={`p-4 rounded-xl border text-left transition space-y-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                        outOfStock || catalogBlocked
                          ? 'opacity-55 cursor-not-allowed bg-slate-100 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                          : active
                          ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-black font-mono text-slate-900 dark:text-white tabular-nums">
                          {formatNaira(den.denomination)} Card
                        </span>
                        <span className="text-xs font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                          {formatNaira(den.selling_price ?? den.price)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {outOfStock ? 'Out of stock' : `Stock available: ${den.available_stock}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label
                htmlFor="airtime-pin-qty"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Quantity (1 – {maxAllowed})
              </label>
              <input
                id="airtime-pin-qty"
                type="number"
                min={1}
                max={maxAllowed}
                disabled={!canPurchase}
                value={safeQty}
                onChange={(e) =>
                  onDraftChange({
                    quantity: Math.max(1, Math.min(maxAllowed, Number(e.target.value) || 1)),
                  })
                }
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums disabled:opacity-50"
                required
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="airtime-pin-header"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Card Header / Business Name
              </label>
              <input
                id="airtime-pin-header"
                type="text"
                maxLength={40}
                disabled={!canPurchase}
                value={businessName}
                onChange={(e) => onDraftChange({ businessName: e.target.value })}
                placeholder="e.g. HAMBAKTECH"
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm text-slate-900 dark:text-white outline-none disabled:opacity-50"
                required
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Total Payable:{' '}
              <strong className="text-lg font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                {formatNaira(totalCost)}
              </strong>
            </div>
            <button
              type="submit"
              disabled={!canPurchase}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>
                {!canPurchase ? 'Out of Stock / Unavailable' : `Review ${safeQty} Recharge Card(s)`}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {step === 'review' && reviewDraft && (
        <TelecomReviewPage
          draft={reviewDraft}
          walletBalance={account.walletBalance}
          loading={submitting}
          onBack={() => setStep('form')}
          onConfirm={handleConfirmPurchase}
        />
      )}

      {step === 'result' && execResult && (
        <TelecomResultPage
          result={execResult}
          requerying={requerying}
          onRequery={handleRequery}
          onOpenReceipt={() => {
            if (execResult.outcome === 'successful') setStep('receipt');
          }}
          onNewOrder={handleReset}
          onEditRetry={() => setStep('form')}
          onOpenHistory={onOpenHistory}
        />
      )}

      {step === 'receipt' && execResult && (
        <TelecomReceiptPage
          result={execResult}
          customerName={customerName}
          customerEmail={customerEmail}
          onBack={() => setStep('result')}
          onNewOrder={handleReset}
        />
      )}
    </div>
  );
};

interface DataPinServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  denominations: DataPinDenomination[];
  available: boolean;
  catalogueStatus: string;
  draft: DataPinDraft;
  onDraftChange: (patch: Partial<DataPinDraft>) => void;
  onClearDraft: () => void;
  catalogStatus?: CatalogStatusInfo;
  unavailableReason?: string;
  onRetryCatalog?: () => void;
  onAuthorizePin: (
    title: string,
    description: string,
    amount: number,
    action: (pin?: string) => Promise<void>
  ) => void;
  onTransactionComplete: () => Promise<void>;
  onOpenHistory: () => void;
}

export const DataPinServiceView: React.FC<DataPinServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  denominations,
  available,
  catalogueStatus,
  draft,
  onDraftChange,
  onClearDraft,
  catalogStatus,
  unavailableReason,
  onRetryCatalog,
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const idemp = useIdempotentOperation('DPIN');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [execResult, setExecResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requerying, setRequerying] = useState(false);

  const { network, selectedId, quantity, businessName } = draft;

  const networkPlans = useMemo(
    () => denominations.filter((d) => String(d.network || '').toUpperCase() === network),
    [denominations, network]
  );

  const chosen = useMemo(() => {
    return (
      networkPlans.find((d) => d.id === selectedId && d.in_stock && d.available_stock > 0) ||
      networkPlans.find((d) => d.in_stock && d.available_stock > 0) ||
      null
    );
  }, [networkPlans, selectedId]);

  const hasAnyCatalogStock = useMemo(
    () => denominations.some((d) => d.in_stock && d.available_stock > 0),
    [denominations]
  );

  const catalogBlocked =
    !available ||
    catalogStatus?.status === 'loading' ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'invalid';

  const canPurchase = Boolean(!catalogBlocked && hasAnyCatalogStock && chosen && chosen.in_stock && chosen.available_stock > 0);

  const maxAllowed = chosen
    ? Math.max(1, Math.min(chosen.max_quantity || 50, chosen.available_stock || 0))
    : 1;
  const safeQty = Math.max(1, Math.min(maxAllowed, Number(quantity) || 1));
  const unitPrice = chosen ? Number(chosen.selling_price ?? chosen.price ?? 0) : 0;
  const totalCost = Math.round(unitPrice * safeQty * 100) / 100;

  const handleProceedToReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (catalogBlocked || !chosen) {
      setFormError(unavailableReason || catalogueStatus || 'No Data PIN plans are currently available for purchase.');
      return;
    }
    if (!chosen.in_stock || chosen.available_stock <= 0) {
      setFormError(`${network} ${chosen.size} Data PINs are currently out of stock.`);
      return;
    }
    if (safeQty < 1 || safeQty > maxAllowed) {
      setFormError(`Quantity must be between 1 and ${maxAllowed} cards.`);
      return;
    }

    const cleanBiz = (businessName || '').trim() || 'HAMBAKTECH';
    onDraftChange({ businessName: cleanBiz, quantity: safeQty, selectedId: chosen.id });

    setReviewDraft({
      serviceKey: 'data_pin',
      serviceTitle: 'Data PIN Generation',
      summarySubtitle: `${safeQty}x ${network} ${chosen.size} Data e-PIN Card(s)`,
      networkOrProvider: network,
      recipientLabel: 'Printed Card Name',
      recipientValue: cleanBiz,
      nominalAmount: totalCost,
      netPayable: totalCost,
      confirmLabel: `Generate Data PINs (${formatNaira(totalCost)})`,
      pinTitle: 'Authorize Data PIN Generation',
      pinDescription: `Enter your Transaction PIN to generate ${safeQty}x ${network} ${chosen.size} Data PIN card(s) for ${formatNaira(totalCost)}.`,
      items: [
        { label: 'Service', value: 'Printable Data e-PIN Cards' },
        { label: 'Network', value: network },
        { label: 'Data Bundle Size', value: `${chosen.size} (${chosen.plan_name || chosen.name || ''})` },
        { label: 'Unit Selling Price', value: formatNaira(unitPrice) },
        { label: 'Quantity', value: `${safeQty} card(s)` },
        { label: 'Card Header Name', value: cleanBiz },
        { label: 'Total Wallet Charge', value: formatNaira(totalCost), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirmPurchase = () => {
    if (!reviewDraft || !chosen || submitting || idemp.isInFlight()) return;
    const snap = chosen;
    const qty = safeQty;
    const cleanBiz = reviewDraft.recipientValue;
    const opSig = buildOperationSignature(['data_pin', snap.id, snap.network, qty, cleanBiz]);
    const idempotencyKey = idemp.acquireKey(opSig, 'DPIN');

    onAuthorizePin(
      reviewDraft.pinTitle,
      reviewDraft.pinDescription,
      totalCost,
      async (verifiedPin?: string) => {
        if (!idemp.tryEnterFlight()) return;
        setSubmitting(true);
        setStep('result');
        setExecResult({
          outcome: 'processing',
          serviceKey: 'data_pin',
          serviceTitle: 'Data PIN Generation',
          message: 'Generating Data PIN vouchers...',
          reference: '',
          timestamp: new Date().toISOString(),
          networkOrProvider: snap.network,
          recipientLabel: 'Printed Card Name',
          recipientValue: cleanBiz,
          planOrDescription: `${qty}x ${snap.network} ${snap.size} Data PINs`,
          nominalAmount: totalCost,
          netPayable: totalCost,
        });

        try {
          const res = await api.purchaseDataPin(
            {
              network: snap.network,
              planId: snap.id,
              quantity: qty,
              businessName: cleanBiz,
              card_name: cleanBiz,
              transaction_pin: verifiedPin || '',
              idempotency_key: idempotencyKey,
            },
            idempotencyKey
          );

          const rawStatus = res.status || res.order?.status;
          const normStatus = (res.order as any)?.normalized_status;
          const hasIncompleteVouchers = Boolean(res.incomplete_vouchers);
          const outcome = hasIncompleteVouchers
            ? 'pending'
            : rawStatus || normStatus
            ? normalizeOrderOutcome(String(rawStatus || ''), normStatus)
            : res.success
            ? 'successful'
            : 'failed';
          const ref =
            res.reference ||
            res.order?.reference ||
            res.order?.provider_ref ||
            res.order?.id ||
            idempotencyKey;

          if (outcome !== 'pending') {
            idemp.retireKey(idempotencyKey);
          }
          if (outcome === 'successful') {
            onClearDraft();
          }

          setExecResult({
            outcome,
            serviceKey: 'data_pin',
            serviceTitle: 'Data PIN Generation',
            message:
              res.message ||
              (outcome === 'successful'
                ? 'Data PIN order completed.'
                : outcome === 'refunded'
                ? 'Data PIN order was refunded.'
                : hasIncompleteVouchers
                ? 'Order received; voucher PINs are still synchronizing.'
                : 'Data PIN order awaiting confirmation.'),
            reference: ref,
            timestamp: res.order?.created_at || new Date().toISOString(),
            networkOrProvider: snap.network,
            recipientLabel: 'Printed Card Name',
            recipientValue: cleanBiz,
            planOrDescription: `${qty}x ${snap.network} ${snap.size} Data PINs`,
            nominalAmount: totalCost,
            netPayable: res.order?.amount ?? totalCost,
            balanceAfter: res.balance_after ?? res.newBalance,
            order: res.order,
            vouchers: res.vouchers || res.pins || [],
            requerySupported: outcome === 'pending',
            warningBanner: hasIncompleteVouchers
              ? 'Some Data PIN vouchers are still synchronizing. Click "Check Status" or check Orders & Receipts before retrying.'
              : undefined,
          });
          await onTransactionComplete();
        } catch (err: any) {
          const uncertain = isUncertainNetworkOutcome(err);
          if (isTerminalRejectionError(err)) {
            idemp.retireKey(idempotencyKey);
          }
          setExecResult({
            outcome: uncertain ? 'pending' : 'failed',
            serviceKey: 'data_pin',
            serviceTitle: 'Data PIN Generation',
            message: uncertain
              ? 'Connection timed out while generating Data PINs. Check status before retrying to avoid duplicate charges.'
              : err?.message || 'Data PIN generation failed.',
            reference: idempotencyKey,
            timestamp: new Date().toISOString(),
            networkOrProvider: snap.network,
            recipientLabel: 'Printed Card Name',
            recipientValue: cleanBiz,
            planOrDescription: `${qty}x ${snap.network} ${snap.size} Data PINs`,
            nominalAmount: totalCost,
            netPayable: totalCost,
            requerySupported: uncertain,
          });
          await onTransactionComplete().catch(() => {});
        } finally {
          setSubmitting(false);
          idemp.leaveFlight();
        }
      }
    );
  };

  const handleRequery = async (reference: string) => {
    if (requerying || !reference) return;
    setRequerying(true);
    try {
      const res = await api.verifyTelecomTransaction(reference);
      const updated = normalizeOrderOutcome(
        res.order?.status || res.result?.status,
        (res.order as any)?.normalized_status
      );
      const loadedVouchers = res.vouchers || res.order?.vouchers || [];
      if (
        updated === 'successful' ||
        updated === 'failed' ||
        updated === 'refunded' ||
        loadedVouchers.length > 0
      ) {
        const finalOutcome = updated === 'pending' && loadedVouchers.length > 0 ? 'successful' : updated;
        idemp.retireKey();
        if (finalOutcome === 'successful') onClearDraft();
        setExecResult((prev) =>
          prev
            ? {
                ...prev,
                outcome: finalOutcome,
                message:
                  finalOutcome === 'failed'
                    ? 'Data PIN order failed. Check your wallet ledger for any reversal.'
                    : finalOutcome === 'refunded'
                    ? 'Data PIN order was refunded to your wallet.'
                    : `Verified ${loadedVouchers.length} delivered Data PIN card(s).`,
                vouchers: loadedVouchers.length > 0 ? loadedVouchers : prev.vouchers,
                order: res.order || prev.order,
                requerySupported: false,
                warningBanner: undefined,
              }
            : prev
        );
        await onTransactionComplete();
      }
    } catch (err: any) {
      setExecResult((prev) =>
        prev
          ? {
              ...prev,
              message: err?.message || 'Unable to verify order status right now. Please try again shortly.',
            }
          : prev
      );
    } finally {
      setRequerying(false);
    }
  };

  const handleReset = () => {
    idemp.retireKey();
    onClearDraft();
    setStep('form');
    setFormError(null);
    setReviewDraft(null);
    setExecResult(null);
  };

  return (
    <div className="space-y-6">
      {step !== 'form' && (
        <>
          <TelecomAccountStrip
            account={account}
            pendingPayable={step === 'review' ? totalCost : 0}
          />
          <TelecomStepProgress
            step={step}
            allowReceiptStep={execResult?.outcome === 'successful'}
          />
        </>
      )}

      {step === 'form' && (
        <form
          onSubmit={handleProceedToReview}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <Printer className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Data PINs</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {catalogueStatus || 'Purchase printable Data e-PIN cards with PINs and serial numbers.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Data PINs"
              emptyMessage={
                catalogueStatus ||
                'No Data PIN packages are currently stocked for purchase. Check back once inventory is loaded.'
              }
              unavailableMessage={unavailableReason || catalogueStatus}
              onRetry={onRetryCatalog}
            />
          )}

          {!catalogStatus && (!available || !hasAnyCatalogStock) && (
            <TelecomCatalogNotice
              status={{ status: 'empty' }}
              serviceLabel="Data PINs"
              emptyMessage={
                catalogueStatus || 'No Data PIN stock is currently available for purchase.'
              }
              onRetry={onRetryCatalog}
            />
          )}

          {formError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Network */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Network
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {CARRIERS.map((carrier) => (
                <button
                  key={carrier.code}
                  type="button"
                  disabled={catalogBlocked}
                  onClick={() => {
                    onDraftChange({ network: carrier.code, selectedId: '', quantity: 1 });
                    setFormError(null);
                  }}
                  className={`min-h-[48px] px-3 py-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    network === carrier.code
                      ? carrier.borderActive
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <CarrierLogo carrier={carrier.code} size="sm" />
                  <span>{carrier.code}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Data PIN Plans */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Data PIN Package
            </span>
            {!available || networkPlans.length === 0 ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 text-center">
                {catalogueStatus || `No active Data PIN packages available for ${network}.`}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {networkPlans.map((plan) => {
                  const active = chosen?.id === plan.id;
                  const outOfStock = !plan.in_stock || plan.available_stock <= 0;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      disabled={outOfStock || catalogBlocked}
                      onClick={() => {
                        onDraftChange({ selectedId: plan.id, quantity: 1 });
                        setFormError(null);
                      }}
                      className={`p-4 rounded-xl border text-left transition space-y-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                        outOfStock || catalogBlocked
                          ? 'opacity-55 cursor-not-allowed bg-slate-100 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                          : active
                          ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-400'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-black text-slate-900 dark:text-white">
                          {plan.size}
                        </span>
                        <span className="text-xs font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                          {formatNaira(plan.selling_price ?? plan.price)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {plan.plan_name || plan.name} &bull;{' '}
                        {outOfStock ? 'Out of stock' : `Stock: ${plan.available_stock}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label
                htmlFor="data-pin-qty"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Quantity (1 – {maxAllowed})
              </label>
              <input
                id="data-pin-qty"
                type="number"
                min={1}
                max={maxAllowed}
                disabled={!canPurchase}
                value={safeQty}
                onChange={(e) =>
                  onDraftChange({
                    quantity: Math.max(1, Math.min(maxAllowed, Number(e.target.value) || 1)),
                  })
                }
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums disabled:opacity-50"
                required
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="data-pin-header"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Card Header / Business Name
              </label>
              <input
                id="data-pin-header"
                type="text"
                maxLength={40}
                disabled={!canPurchase}
                value={businessName}
                onChange={(e) => onDraftChange({ businessName: e.target.value })}
                placeholder="e.g. HAMBAKTECH"
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm text-slate-900 dark:text-white outline-none disabled:opacity-50"
                required
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Total Payable:{' '}
              <strong className="text-lg font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                {formatNaira(totalCost)}
              </strong>
            </div>
            <button
              type="submit"
              disabled={!canPurchase}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>{!canPurchase ? 'Out of Stock / Unavailable' : `Review ${safeQty} Data PIN(s)`}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {step === 'review' && reviewDraft && (
        <TelecomReviewPage
          draft={reviewDraft}
          walletBalance={account.walletBalance}
          loading={submitting}
          onBack={() => setStep('form')}
          onConfirm={handleConfirmPurchase}
        />
      )}

      {step === 'result' && execResult && (
        <TelecomResultPage
          result={execResult}
          requerying={requerying}
          onRequery={handleRequery}
          onOpenReceipt={() => {
            if (execResult.outcome === 'successful') setStep('receipt');
          }}
          onNewOrder={handleReset}
          onEditRetry={() => setStep('form')}
          onOpenHistory={onOpenHistory}
        />
      )}

      {step === 'receipt' && execResult && (
        <TelecomReceiptPage
          result={execResult}
          customerName={customerName}
          customerEmail={customerEmail}
          onBack={() => setStep('result')}
          onNewOrder={handleReset}
        />
      )}
    </div>
  );
};
