/**
 * @file AirtimeSwapView.tsx
 * Airtime-to-Cash conversion workflow (manual airtime transfer flow) with
 * strictly enabled-carrier filtering, draft preservation, server phone check,
 * client idempotency key, and PIN authorization.
 */

import React, { useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../../lib/idempotency';
import { AirtimeSwapConfigItem } from '../../../types';
import {
  AirtimeSwapDraft,
  analyzeNigerianPhone,
  CarrierCode,
  CARRIERS,
  CatalogStatusInfo,
  CustomerAccountSnapshot,
  formatNaira,
  ReviewDraft,
  TransactionExecutionResult,
  WorkflowStep,
} from './types';
import { TelecomPhoneField } from './TelecomPhoneField';
import { CarrierLogo } from './CarrierLogo';
import {
  TelecomAccountStrip,
  TelecomCatalogNotice,
  TelecomReceiptPage,
  TelecomResultPage,
  TelecomReviewPage,
  TelecomStepProgress,
} from './TelecomShared';
import { AlertCircle, ArrowLeftRight, ArrowRight, RotateCcw } from 'lucide-react';

interface AirtimeSwapViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  configs: AirtimeSwapConfigItem[];
  serviceEnabled?: boolean;
  catalogStatus?: CatalogStatusInfo;
  unavailableReason?: string;
  onRetryCatalog?: () => void;
  draft: AirtimeSwapDraft;
  onDraftChange: (patch: Partial<AirtimeSwapDraft>) => void;
  onClearDraft: () => void;
  onAuthorizePin: (
    title: string,
    description: string,
    amount: number,
    action: (pin?: string) => Promise<void>
  ) => void;
  onTransactionComplete: () => Promise<void>;
  onOpenHistory: () => void;
}

export const AirtimeSwapView: React.FC<AirtimeSwapViewProps> = ({
  account,
  customerName,
  customerEmail,
  configs,
  serviceEnabled = true,
  catalogStatus,
  unavailableReason,
  onRetryCatalog,
  draft,
  onDraftChange,
  onClearDraft,
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const idemp = useIdempotentOperation('SWAP');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { network, phone, ported, amount, payoutMethod, bankName, accountNumber, accountName } =
    draft;

  const enabledConfigs = useMemo(
    () => configs.filter((c) => c.enabled !== false),
    [configs]
  );

  const visibleCarriers = useMemo(() => {
    if (enabledConfigs.length === 0) return [];
    const allowed = new Set(enabledConfigs.map((c) => String(c.network).toUpperCase()));
    return CARRIERS.filter((c) => allowed.has(c.code));
  }, [enabledConfigs]);

  React.useEffect(() => {
    if (visibleCarriers.length > 0 && !visibleCarriers.some((c) => c.code === network)) {
      onDraftChange({ network: visibleCarriers[0].code });
    }
  }, [visibleCarriers, network, onDraftChange]);

  const activeConfig = useMemo(
    () => enabledConfigs.find((c) => String(c.network).toUpperCase() === network) || null,
    [enabledConfigs, network]
  );

  const blocked =
    !serviceEnabled ||
    enabledConfigs.length === 0 ||
    !activeConfig ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'loading';

  const rate = activeConfig
    ? Number(
        activeConfig.conversion_rate ??
          (activeConfig as any).conversion_rate_percent ??
          (activeConfig as any).rate ??
          0
      )
    : 0;
  const minAmount = activeConfig ? Number(activeConfig.min_amount || 500) : 500;
  const maxAmount = activeConfig ? Number(activeConfig.max_amount || 50000) : 50000;
  const safeAmount = Math.max(0, Number(amount) || 0);
  const estimatedPayout = rate > 0 ? Math.round(((safeAmount * rate) / 100) * 100) / 100 : 0;

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (blocked || !activeConfig) {
      setFormError(
        unavailableReason || 'Airtime to Cash is currently unavailable for the selected network.'
      );
      return;
    }

    const analysis = analyzeNigerianPhone(phone);
    if (!analysis.valid) {
      setFormError(analysis.reason || 'Please enter a valid 11-digit Nigerian sender phone number.');
      return;
    }

    if (safeAmount < minAmount || safeAmount > maxAmount) {
      setFormError(
        `Airtime transfer amount for ${network} must be between ${formatNaira(minAmount)} and ${formatNaira(maxAmount)}.`
      );
      return;
    }

    if (
      payoutMethod === 'bank' &&
      (!bankName.trim() || accountNumber.replace(/\D+/g, '').length !== 10 || !accountName.trim())
    ) {
      setFormError('Please provide your Bank Name, 10-digit NUBAN Account Number, and Account Name.');
      return;
    }

    const cleanPhone = analysis.normalized;
    onDraftChange({ phone: cleanPhone });
    const resolvedBank = payoutMethod === 'wallet' ? 'Wallet Direct Credit' : bankName.trim();

    setReviewDraft({
      serviceKey: 'airtime_swap',
      serviceTitle: 'Airtime to Cash Conversion',
      summarySubtitle: `${network} manual airtime transfer at ${rate}% payout rate`,
      networkOrProvider: network,
      recipientLabel: 'Sender Phone Number',
      recipientValue: cleanPhone,
      nominalAmount: safeAmount,
      netPayable: 0,
      confirmLabel: 'Authorize & Generate Transfer Details',
      pinTitle: 'Authorize Airtime to Cash',
      pinDescription: `Enter your Transaction PIN to initiate a ${formatNaira(safeAmount)} ${network} airtime conversion (estimated payout: ${formatNaira(estimatedPayout)} after verification).`,
      items: [
        { label: 'Service', value: 'Airtime to Cash (Manual Transfer)' },
        { label: 'Network', value: network },
        { label: 'Sender Phone Number', value: cleanPhone, emphasize: true },
        { label: 'Airtime Amount to Transfer', value: formatNaira(safeAmount), emphasize: true },
        { label: 'Conversion Rate', value: `${rate}%` },
        { label: 'Estimated Cash Payout', value: formatNaira(estimatedPayout), tone: 'emerald', emphasize: true },
        {
          label: 'Payout Destination',
          value:
            payoutMethod === 'wallet'
              ? 'Wallet Direct Credit'
              : `${resolvedBank} · ${accountNumber.trim()} (${accountName.trim()})`,
        },
        { label: 'Immediate Wallet Debit', value: '₦0 (Transfer airtime after authorization)', tone: 'blue' },
      ],
    });
    setStep('review');
  };

  const handleConfirm = () => {
    if (!reviewDraft || submitting || idemp.isInFlight()) return;
    const cleanPhone = reviewDraft.recipientValue;
    const resolvedBank = payoutMethod === 'wallet' ? 'Wallet Direct Credit' : bankName.trim();
    const opSig = buildOperationSignature([
      'airtime_swap',
      network,
      cleanPhone,
      safeAmount,
      payoutMethod,
      resolvedBank,
      payoutMethod === 'bank' ? accountNumber.trim() : '',
    ]);
    const idempotencyKey = idemp.acquireKey(opSig, 'SWAP');

    onAuthorizePin(reviewDraft.pinTitle, reviewDraft.pinDescription, 0, async (pin) => {
      if (!idemp.tryEnterFlight()) return;
      setSubmitting(true);
      setStep('result');
      setResult({
        outcome: 'processing',
        serviceKey: 'airtime_swap',
        serviceTitle: 'Airtime to Cash Conversion',
        message: 'Creating airtime swap request and retrieving transfer instructions...',
        reference: '',
        timestamp: new Date().toISOString(),
        networkOrProvider: network,
        recipientLabel: 'Sender Phone Number',
        recipientValue: cleanPhone,
        planOrDescription: `${network} ${formatNaira(safeAmount)} Airtime to Cash`,
        nominalAmount: safeAmount,
        netPayable: 0,
      });

      try {
        const res = await api.initiateAirtimeSwap(
          {
            network,
            phone: cleanPhone,
            amount: safeAmount,
            bankName: resolvedBank,
            accountNumber: payoutMethod === 'bank' ? accountNumber.trim() : '',
            accountName: payoutMethod === 'bank' ? accountName.trim() : '',
            transaction_pin: pin,
            idempotency_key: idempotencyKey,
          },
          idempotencyKey
        );
        const ref = res.order?.reference || res.order?.provider_ref || res.order?.id || idempotencyKey;
        idemp.retireKey(idempotencyKey);
        onClearDraft();
        setResult({
          outcome: 'pending',
          serviceKey: 'airtime_swap',
          serviceTitle: 'Airtime to Cash Conversion',
          message:
            res.message ||
            'Swap request created. Complete the manual airtime transfer to the merchant line below for review.',
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: network,
          recipientLabel: 'Sender Phone Number',
          recipientValue: cleanPhone,
          planOrDescription: `${network} ${formatNaira(safeAmount)} Airtime → ${formatNaira(estimatedPayout)} Est. Payout`,
          nominalAmount: safeAmount,
          netPayable: 0,
          order: res.order,
          swapDetails: res.swapDetails,
          requerySupported: false,
          warningBanner:
            'Airtime to Cash is NOT instant. After sending the airtime via your network transfer code, payout is credited only after manual verification in Orders & Receipts.',
        });
        await onTransactionComplete();
      } catch (err: any) {
        const uncertain = isUncertainNetworkOutcome(err);
        if (isTerminalRejectionError(err)) {
          idemp.retireKey(idempotencyKey);
        }
        setResult({
          outcome: uncertain ? 'pending' : 'failed',
          serviceKey: 'airtime_swap',
          serviceTitle: 'Airtime to Cash Conversion',
          message: uncertain
            ? 'Connection timed out while creating your swap request. Check Orders & Receipts before retrying to avoid duplicate requests.'
            : err?.message || 'Unable to initiate airtime swap.',
          reference: idempotencyKey,
          timestamp: new Date().toISOString(),
          networkOrProvider: network,
          recipientLabel: 'Sender Phone Number',
          recipientValue: cleanPhone,
          planOrDescription: `${network} ${formatNaira(safeAmount)} Airtime to Cash`,
          nominalAmount: safeAmount,
          netPayable: 0,
          requerySupported: false,
        });
      } finally {
        setSubmitting(false);
        idemp.leaveFlight();
      }
    });
  };

  const resetWorkflow = () => {
    idemp.retireKey();
    onClearDraft();
    setStep('form');
    setFormError(null);
    setReviewDraft(null);
    setResult(null);
  };

  return (
    <div className="space-y-6">
      {step !== 'form' && (
        <>
          <TelecomAccountStrip account={account} pendingPayable={0} />
          <TelecomStepProgress step={step} allowReceiptStep={result?.outcome === 'successful'} />
        </>
      )}

      {step === 'form' && (
        <form
          onSubmit={handleReview}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <ArrowLeftRight className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Airtime to Cash</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Manual airtime transfer conversion. Payout is released only after transfer verification.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeConfig && rate > 0 && (
                <span className="text-xs font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                  Rate: {rate}% Payout
                </span>
              )}
              <button
                type="button"
                onClick={resetWorkflow}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Airtime to Cash"
              emptyMessage="No networks are currently enabled for Airtime to Cash."
              unavailableMessage={unavailableReason}
              onRetry={onRetryCatalog}
            />
          )}

          {!blocked && unavailableReason && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{unavailableReason}</span>
            </div>
          )}

          {formError && (
            <div role="alert" className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Select Active Network
            </span>
            {visibleCarriers.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                No enabled Airtime to Cash networks are available right now.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {visibleCarriers.map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      onDraftChange({ network: c.code as CarrierCode, ported: false });
                      setFormError(null);
                    }}
                    className={`min-h-[48px] px-3 py-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 ${
                      network === c.code
                        ? c.borderActive
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <CarrierLogo carrier={c.code} size="sm" />
                    <span>{c.code}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <TelecomPhoneField
              label="Sender Phone Number (Transferring Airtime)"
              selectedNetwork={network}
              value={phone}
              ported={ported}
              useServerValidation={true}
              disabled={blocked}
              onChange={(val) => {
                onDraftChange({ phone: val });
                setFormError(null);
              }}
              onPortedChange={(p) => onDraftChange({ ported: p })}
              onSelectNetwork={(net) => onDraftChange({ network: net })}
            />

            <div className="space-y-2">
              <label htmlFor="swap-amount-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Airtime Amount to Swap ({formatNaira(minAmount)} – {formatNaira(maxAmount)})
              </label>
              <input
                id="swap-amount-input"
                type="number"
                min={minAmount}
                max={maxAmount}
                step={100}
                disabled={blocked}
                value={amount || ''}
                onChange={(e) => {
                  onDraftChange({ amount: Number(e.target.value) });
                  setFormError(null);
                }}
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums disabled:opacity-50"
                required
              />
              <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums">
                Estimated Cash Payout ({rate}%): {formatNaira(estimatedPayout)}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Payout Method
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={blocked}
                onClick={() => onDraftChange({ payoutMethod: 'wallet' })}
                className={`min-h-[48px] p-3.5 rounded-xl border text-left text-xs font-bold transition disabled:opacity-50 ${
                  payoutMethod === 'wallet'
                    ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30 text-blue-900 dark:text-emerald-200'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                }`}
              >
                Wallet Direct Credit (after manual verification)
              </button>
              <button
                type="button"
                disabled={blocked}
                onClick={() => onDraftChange({ payoutMethod: 'bank' })}
                className={`min-h-[48px] p-3.5 rounded-xl border text-left text-xs font-bold transition disabled:opacity-50 ${
                  payoutMethod === 'bank'
                    ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30 text-blue-900 dark:text-emerald-200'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                }`}
              >
                Bank Account Settlement
              </button>
            </div>

            {payoutMethod === 'bank' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <input
                  type="text"
                  disabled={blocked}
                  value={bankName}
                  onChange={(e) => onDraftChange({ bankName: e.target.value })}
                  placeholder="Bank Name (e.g. GTBank)"
                  className="min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none disabled:opacity-50"
                  required
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  disabled={blocked}
                  value={accountNumber}
                  onChange={(e) =>
                    onDraftChange({ accountNumber: e.target.value.replace(/\D+/g, '') })
                  }
                  placeholder="10-Digit Account Number"
                  className="min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white outline-none disabled:opacity-50"
                  required
                />
                <input
                  type="text"
                  disabled={blocked}
                  value={accountName}
                  onChange={(e) => onDraftChange({ accountName: e.target.value })}
                  placeholder="Account Holder Name"
                  className="min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none disabled:opacity-50"
                  required
                />
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Estimated payout after verification:{' '}
              <strong className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatNaira(estimatedPayout)}
              </strong>
            </div>
            <button
              type="submit"
              disabled={blocked}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>{blocked ? 'Service Unavailable' : 'Review Airtime Conversion'}</span>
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
          onConfirm={handleConfirm}
        />
      )}

      {step === 'result' && result && (
        <TelecomResultPage
          result={result}
          onOpenReceipt={() => {
            if (result.outcome === 'successful') setStep('receipt');
          }}
          onNewOrder={resetWorkflow}
          onEditRetry={() => setStep('form')}
          onOpenHistory={onOpenHistory}
        />
      )}

      {step === 'receipt' && result && (
        <TelecomReceiptPage
          result={result}
          customerName={customerName}
          customerEmail={customerEmail}
          onBack={() => setStep('result')}
          onNewOrder={resetWorkflow}
        />
      )}
    </div>
  );
};

