/**
 * @file UtilityBillsViews.tsx
 * Utility & Bill Payment views: Cable TV, Electricity, Exam Scratch Cards, and Bulk SMS.
 * Upgraded with in-memory draft state, idempotent execution locks, requery support,
 * honest availability/error states, Exam PIN retention warnings, Bulk SMS delivery disclaimers,
 * refunded status handling, and accessible responsive controls.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../../lib/idempotency';
import { CablePackageItem, ElectricityDiscoItem, ExamPackageItem } from '../../../types';
import {
  BulkSmsDraft,
  CableDraft,
  CatalogStatusInfo,
  CustomerAccountSnapshot,
  ElectricityDraft,
  ExamDraft,
  formatNaira,
  normalizeOrderOutcome,
  ReviewDraft,
  TransactionExecutionResult,
  WorkflowStep,
} from './types';
import {
  TelecomAccountStrip,
  TelecomCatalogNotice,
  TelecomReceiptPage,
  TelecomResultPage,
  TelecomReviewPage,
  TelecomStepProgress,
} from './TelecomShared';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GraduationCap,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  Tv,
  Zap,
} from 'lucide-react';

interface CableTvServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  packagesByProvider: Record<string, CablePackageItem[]>;
  draft: CableDraft;
  onDraftChange: (patch: Partial<CableDraft>) => void;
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

const CABLE_PROVIDERS = ['GOTV', 'DSTV', 'STARTIMES', 'SHOWMAX'];

export const CableTvServiceView: React.FC<CableTvServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  packagesByProvider,
  draft: cableDraft,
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
  const idemp = useIdempotentOperation('CAB');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [verifiedSub, setVerifiedSub] = useState<{
    customerName: string;
    bouquet?: string;
    status?: string;
    dueDate?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requerying, setRequerying] = useState(false);

  const { provider, smartcardNumber, selectedPkgId } = cableDraft;

  const packages = useMemo(
    () =>
      packagesByProvider[provider] ||
      packagesByProvider[provider.toLowerCase()] ||
      packagesByProvider[provider.toUpperCase()] ||
      [],
    [packagesByProvider, provider]
  );

  const selectedPkg = useMemo(
    () => packages.find((p) => p.id === selectedPkgId) || packages[0] || null,
    [packages, selectedPkgId]
  );

  const blocked =
    !serviceAvailable ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'invalid';

  const handleVerifySmartcard = async () => {
    if (blocked) return;
    setFormError(null);
    const clean = smartcardNumber.trim();
    if (clean.length < 8) {
      setFormError('Please enter a valid smartcard or IUC number (at least 8 digits).');
      return;
    }
    setVerifying(true);
    try {
      const res = await api.verifySmartcard(provider, clean);
      if (res.success && res.customerName) {
        setVerifiedSub(res);
      } else {
        setVerifiedSub(null);
        setFormError('Smartcard validation could not confirm subscriber details. Double-check the provider and IUC number.');
      }
    } catch (err: any) {
      setVerifiedSub(null);
      setFormError(err?.message || 'Unable to verify smartcard number.');
    } finally {
      setVerifying(false);
    }
  };

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (blocked) {
      setFormError(unavailableReason || 'Cable TV service is currently unavailable.');
      return;
    }
    if (!selectedPkg) {
      setFormError('Please select a Cable TV bouquet.');
      return;
    }
    if (Number(selectedPkg.price ?? 0) <= 0) {
      setFormError('Selected bouquet price is not configured. Please choose another package.');
      return;
    }
    if (!verifiedSub) {
      setFormError('Please click "Verify Smartcard" to confirm the subscriber account before proceeding.');
      return;
    }
    const price = Number(selectedPkg.price || 0);
    onDraftChange({ selectedPkgId: selectedPkg.id });
    setReviewDraft({
      serviceKey: 'cable',
      serviceTitle: `${provider} Cable TV Subscription`,
      summarySubtitle: `${selectedPkg.name} • Subscriber: ${verifiedSub.customerName}`,
      networkOrProvider: provider,
      recipientLabel: 'Smartcard / IUC Number',
      recipientValue: smartcardNumber.trim(),
      nominalAmount: price,
      netPayable: price,
      confirmLabel: `Renew ${provider} (${formatNaira(price)})`,
      pinTitle: 'Authorize Cable TV Subscription',
      pinDescription: `Enter your Transaction PIN to renew ${provider} ${selectedPkg.name} for ${verifiedSub.customerName} (IUC: ${smartcardNumber.trim()}) at ${formatNaira(price)}.`,
      items: [
        { label: 'Service', value: 'Cable TV Subscription' },
        { label: 'Provider', value: provider },
        { label: 'Bouquet Package', value: selectedPkg.name, emphasize: true },
        { label: 'Smartcard / IUC Number', value: smartcardNumber.trim(), emphasize: true },
        { label: 'Subscriber Name', value: verifiedSub.customerName },
        { label: 'Amount Deducted', value: formatNaira(price), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirm = () => {
    if (!reviewDraft || !selectedPkg || submitting || idemp.isInFlight()) return;
    const pkg = selectedPkg;
    const price = Number(pkg.price || 0);
    const card = reviewDraft.recipientValue;
    const subName = verifiedSub?.customerName || '';
    const opSig = buildOperationSignature(['cable', provider, card, pkg.id, price]);
    const idempotencyKey = idemp.acquireKey(opSig, 'CAB');

    onAuthorizePin(reviewDraft.pinTitle, reviewDraft.pinDescription, price, async (pin) => {
      if (!idemp.tryEnterFlight()) return;
      setSubmitting(true);
      setStep('result');
      setResult({
        outcome: 'processing',
        serviceKey: 'cable',
        serviceTitle: `${provider} Cable TV Subscription`,
        message: 'Renewing cable television bouquet...',
        reference: '',
        timestamp: new Date().toISOString(),
        networkOrProvider: provider,
        recipientLabel: 'Smartcard / IUC Number',
        recipientValue: card,
        planOrDescription: `${provider} ${pkg.name}`,
        nominalAmount: price,
        netPayable: price,
        cableCustomerName: subName,
      });

      try {
        const res = await api.purchaseCable(
          {
            provider,
            smartcardNumber: card,
            packageId: pkg.id,
            transaction_pin: pin,
          },
          idempotencyKey
        );
        const rawStatus = (res as any).status || res.order?.status;
        const normStatus = (res.order as any)?.normalized_status;
        const outcome =
          rawStatus || normStatus
            ? normalizeOrderOutcome(String(rawStatus || ''), normStatus)
            : res.success
            ? 'successful'
            : 'failed';
        const ref =
          res.order?.reference || res.order?.provider_ref || res.order?.id || idempotencyKey;

        if (outcome !== 'pending') idemp.retireKey(idempotencyKey);
        if (outcome === 'successful') {
          onClearDraft();
          setVerifiedSub(null);
        }

        setResult({
          outcome,
          serviceKey: 'cable',
          serviceTitle: `${provider} Cable TV Subscription`,
          message:
            res.message ||
            (outcome === 'successful'
              ? 'Cable TV subscription renewed.'
              : outcome === 'refunded'
              ? 'Cable TV order was refunded.'
              : 'Cable TV renewal awaiting confirmation.'),
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: provider,
          recipientLabel: 'Smartcard / IUC Number',
          recipientValue: card,
          planOrDescription: res.order?.plan || `${provider} ${pkg.name}`,
          nominalAmount: price,
          netPayable: price,
          balanceAfter: res.newBalance,
          order: res.order,
          cableCustomerName: subName,
          requerySupported: outcome === 'pending',
        });
        await onTransactionComplete();
      } catch (err: any) {
        const uncertain = isUncertainNetworkOutcome(err);
        if (isTerminalRejectionError(err)) idemp.retireKey(idempotencyKey);
        setResult({
          outcome: uncertain ? 'pending' : 'failed',
          serviceKey: 'cable',
          serviceTitle: `${provider} Cable TV Subscription`,
          message: uncertain
            ? 'Connection timed out while submitting your Cable TV renewal. Check status before retrying to avoid duplicate charges.'
            : err?.message || 'Cable TV subscription failed.',
          reference: idempotencyKey,
          timestamp: new Date().toISOString(),
          networkOrProvider: provider,
          recipientLabel: 'Smartcard / IUC Number',
          recipientValue: card,
          planOrDescription: `${provider} ${pkg.name}`,
          nominalAmount: price,
          netPayable: price,
          cableCustomerName: subName,
          requerySupported: uncertain,
        });
        await onTransactionComplete().catch(() => {});
      } finally {
        setSubmitting(false);
        idemp.leaveFlight();
      }
    });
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
      if (updated === 'successful' || updated === 'failed' || updated === 'refunded') {
        idemp.retireKey();
        if (updated === 'successful') {
          onClearDraft();
          setVerifiedSub(null);
        }
        setResult((prev) =>
          prev
            ? {
                ...prev,
                outcome: updated,
                message:
                  updated === 'successful'
                    ? 'Cable TV subscription confirmed successful.'
                    : updated === 'refunded'
                    ? 'Cable TV order was refunded to your wallet.'
                    : 'Cable TV order failed on verification. Check your wallet ledger for any reversal.',
                order: res.order || prev.order,
                requerySupported: false,
              }
            : prev
        );
        await onTransactionComplete();
      }
    } catch (err: any) {
      setResult((prev) =>
        prev
          ? { ...prev, message: err?.message || 'Unable to verify status right now. Please try again shortly.' }
          : prev
      );
    } finally {
      setRequerying(false);
    }
  };

  const resetWorkflow = () => {
    idemp.retireKey();
    onClearDraft();
    setStep('form');
    setVerifiedSub(null);
    setFormError(null);
    setReviewDraft(null);
    setResult(null);
  };

  return (
    <div className="space-y-6">
      {step !== 'form' && (
        <>
          <TelecomAccountStrip account={account} pendingPayable={step === 'review' ? Number(selectedPkg?.price || 0) : 0} />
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
                <Tv className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Cable TV</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Verify your decoder Smartcard/IUC number and select your subscription bouquet.
              </p>
            </div>
            <button
              type="button"
              onClick={resetWorkflow}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Cable TV"
              unavailableMessage={unavailableReason}
              emptyMessage="No Cable TV bouquets are currently available."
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

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              1. Select Cable Provider
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {CABLE_PROVIDERS.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    onDraftChange({ provider: p, selectedPkgId: '' });
                    setVerifiedSub(null);
                    setFormError(null);
                  }}
                  className={`min-h-[48px] px-3 py-3 rounded-xl border text-xs font-bold transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    provider === p
                      ? 'bg-blue-700 dark:bg-emerald-600 border-blue-700 dark:border-emerald-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="cable-smartcard-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              2. Smartcard / IUC Number
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="cable-smartcard-input"
                type="text"
                inputMode="numeric"
                disabled={blocked}
                value={smartcardNumber}
                onChange={(e) => {
                  onDraftChange({ smartcardNumber: e.target.value.trim() });
                  setVerifiedSub(null);
                  setFormError(null);
                }}
                placeholder="Enter Smartcard or IUC number"
                className="flex-1 min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-mono text-slate-900 dark:text-white outline-none disabled:opacity-50"
                required
              />
              <button
                type="button"
                onClick={handleVerifySmartcard}
                disabled={blocked || verifying || smartcardNumber.trim().length < 8}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>{verifying ? 'Verifying...' : 'Verify Smartcard'}</span>
              </button>
            </div>
            {verifiedSub && (
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Subscriber: {verifiedSub.customerName}</div>
                  {verifiedSub.bouquet && <div className="opacity-85">Current Bouquet: {verifiedSub.bouquet}</div>}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              3. Select Bouquet Package
            </span>
            {packages.length === 0 ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 text-center">
                No bouquets found for {provider}.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[300px] overflow-y-auto pr-1">
                {packages.map((pkg) => {
                  const priceValid = Number(pkg.price ?? 0) > 0;
                  const isSelected = selectedPkg?.id === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      disabled={blocked || !priceValid}
                      onClick={() => {
                        onDraftChange({ selectedPkgId: pkg.id });
                        setFormError(null);
                      }}
                      className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between gap-1.5 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                        isSelected
                          ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-400'
                      }`}
                    >
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{pkg.name}</span>
                      <span className="text-sm font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                        {priceValid ? formatNaira(pkg.price) : 'Price Not Configured'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Selected Package:{' '}
              <strong className="text-slate-900 dark:text-white">
                {selectedPkg ? `${selectedPkg.name} (${formatNaira(selectedPkg.price)})` : 'None'}
              </strong>
            </div>
            <button
              type="submit"
              disabled={blocked || !selectedPkg || Number(selectedPkg.price ?? 0) <= 0 || !verifiedSub}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>{blocked ? 'Service Unavailable' : 'Review Cable Renewal'}</span>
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
          requerying={requerying}
          onRequery={handleRequery}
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

interface ElectricityServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  discos: ElectricityDiscoItem[];
  draft: ElectricityDraft;
  onDraftChange: (patch: Partial<ElectricityDraft>) => void;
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

export const ElectricityServiceView: React.FC<ElectricityServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  discos,
  draft: eleDraft,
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
  const idemp = useIdempotentOperation('ELE');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [verifiedMeter, setVerifiedMeter] = useState<{
    discoName?: string;
    customerName: string;
    address?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requerying, setRequerying] = useState(false);

  const { discoId, meterType, meterNumber, amount } = eleDraft;

  const selectedDisco = discos.find((d) => d.id === discoId) || discos[0] || null;
  const minAmount = Number(selectedDisco?.min_amount ?? (selectedDisco as any)?.minimum_amount ?? 500);
  const maxAmountRaw = Number((selectedDisco as any)?.max_amount ?? (selectedDisco as any)?.maximum_amount ?? 0);
  const hasMaxLimit = Number.isFinite(maxAmountRaw) && maxAmountRaw > 0;
  const safeAmount = Math.max(0, Number(amount) || 0);

  const blocked =
    !serviceAvailable ||
    discos.length === 0 ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'invalid';

  const handleVerifyMeter = async () => {
    if (blocked || !selectedDisco) return;
    setFormError(null);
    const clean = meterNumber.trim();
    if (clean.length < 8) {
      setFormError('Please enter a valid meter number (at least 8 digits).');
      return;
    }
    setVerifying(true);
    try {
      const res = await api.verifyMeter(selectedDisco.id, clean, meterType);
      if (res.success && res.customerName) {
        setVerifiedMeter(res);
      } else {
        setVerifiedMeter(null);
        setFormError('Meter verification returned no customer details. Check the Disco, meter type, and number.');
      }
    } catch (err: any) {
      setVerifiedMeter(null);
      setFormError(err?.message || 'Unable to verify meter number.');
    } finally {
      setVerifying(false);
    }
  };

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (blocked || !selectedDisco) {
      setFormError(unavailableReason || 'Electricity payment is currently unavailable.');
      return;
    }
    if (!verifiedMeter) {
      setFormError('Please verify your meter number before proceeding.');
      return;
    }
    if (safeAmount < minAmount) {
      setFormError(`Minimum electricity payment for ${selectedDisco.name} is ${formatNaira(minAmount)}.`);
      return;
    }
    if (hasMaxLimit && safeAmount > maxAmountRaw) {
      setFormError(`Maximum electricity payment for ${selectedDisco.name} is ${formatNaira(maxAmountRaw)}.`);
      return;
    }
    onDraftChange({ discoId: selectedDisco.id });
    const discoName = selectedDisco.name || verifiedMeter.discoName || selectedDisco.id.toUpperCase();
    setReviewDraft({
      serviceKey: 'electricity',
      serviceTitle: 'Electricity Utility Payment',
      summarySubtitle: `${discoName} • ${meterType.toUpperCase()} Meter`,
      networkOrProvider: discoName,
      recipientLabel: 'Meter Number',
      recipientValue: meterNumber.trim(),
      nominalAmount: safeAmount,
      netPayable: safeAmount,
      confirmLabel: `Vend ${formatNaira(safeAmount)} Token`,
      pinTitle: 'Authorize Electricity Payment',
      pinDescription: `Enter your Transaction PIN to pay ${formatNaira(safeAmount)} for ${discoName} meter ${meterNumber.trim()} (${verifiedMeter.customerName}).`,
      items: [
        { label: 'Service', value: `Electricity (${meterType.toUpperCase()})` },
        { label: 'Distribution Company', value: discoName },
        { label: 'Meter Number', value: meterNumber.trim(), emphasize: true },
        { label: 'Customer Name', value: verifiedMeter.customerName },
        { label: 'Service Address', value: verifiedMeter.address || 'Registered Premises' },
        { label: 'Amount Deducted', value: formatNaira(safeAmount), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirm = () => {
    if (!reviewDraft || !selectedDisco || submitting || idemp.isInFlight()) return;
    const resolvedDiscoId = selectedDisco.id;
    const discoName = reviewDraft.networkOrProvider;
    const cleanMeter = reviewDraft.recipientValue;
    const custName = verifiedMeter?.customerName || '';
    const custAddr = verifiedMeter?.address || '';
    const opSig = buildOperationSignature(['electricity', resolvedDiscoId, meterType, cleanMeter, safeAmount]);
    const idempotencyKey = idemp.acquireKey(opSig, 'ELE');

    onAuthorizePin(reviewDraft.pinTitle, reviewDraft.pinDescription, safeAmount, async (pin) => {
      if (!idemp.tryEnterFlight()) return;
      setSubmitting(true);
      setStep('result');
      setResult({
        outcome: 'processing',
        serviceKey: 'electricity',
        serviceTitle: 'Electricity Utility Payment',
        message: 'Generating electricity token...',
        reference: '',
        timestamp: new Date().toISOString(),
        networkOrProvider: discoName,
        recipientLabel: 'Meter Number',
        recipientValue: cleanMeter,
        planOrDescription: `${discoName} (${meterType.toUpperCase()})`,
        nominalAmount: safeAmount,
        netPayable: safeAmount,
        meterCustomerName: custName,
        meterAddress: custAddr,
      });

      try {
        const res = await api.purchaseElectricity(
          {
            discoId: resolvedDiscoId,
            meterNumber: cleanMeter,
            meterType,
            amount: safeAmount,
            transaction_pin: pin,
          },
          idempotencyKey
        );
        const rawStatus = (res as any).status || res.order?.status;
        const normStatus = (res.order as any)?.normalized_status;
        const outcome =
          rawStatus || normStatus
            ? normalizeOrderOutcome(String(rawStatus || ''), normStatus)
            : res.success
            ? 'successful'
            : 'failed';
        const ref =
          res.order?.reference || res.order?.provider_ref || res.order?.id || idempotencyKey;

        if (outcome !== 'pending') idemp.retireKey(idempotencyKey);
        if (outcome === 'successful') {
          onClearDraft();
          setVerifiedMeter(null);
        }

        setResult({
          outcome,
          serviceKey: 'electricity',
          serviceTitle: 'Electricity Utility Payment',
          message:
            res.message ||
            (outcome === 'successful'
              ? 'Electricity payment completed.'
              : outcome === 'refunded'
              ? 'Electricity order was refunded.'
              : 'Electricity payment awaiting confirmation.'),
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: discoName,
          recipientLabel: 'Meter Number',
          recipientValue: cleanMeter,
          planOrDescription: res.order?.plan || `${discoName} (${meterType.toUpperCase()})`,
          nominalAmount: safeAmount,
          netPayable: res.order?.amount ?? safeAmount,
          balanceAfter: res.newBalance,
          order: res.order,
          electricityToken: res.token,
          electricityUnits: res.units,
          meterCustomerName: custName,
          meterAddress: custAddr,
          requerySupported: outcome === 'pending',
        });
        await onTransactionComplete();
      } catch (err: any) {
        const uncertain = isUncertainNetworkOutcome(err);
        if (isTerminalRejectionError(err)) idemp.retireKey(idempotencyKey);
        setResult({
          outcome: uncertain ? 'pending' : 'failed',
          serviceKey: 'electricity',
          serviceTitle: 'Electricity Utility Payment',
          message: uncertain
            ? 'Connection timed out while vending your electricity token. Check status before retrying to avoid duplicate charges.'
            : err?.message || 'Electricity vending failed.',
          reference: idempotencyKey,
          timestamp: new Date().toISOString(),
          networkOrProvider: discoName,
          recipientLabel: 'Meter Number',
          recipientValue: cleanMeter,
          planOrDescription: `${discoName} (${meterType.toUpperCase()})`,
          nominalAmount: safeAmount,
          netPayable: safeAmount,
          meterCustomerName: custName,
          meterAddress: custAddr,
          requerySupported: uncertain,
        });
        await onTransactionComplete().catch(() => {});
      } finally {
        setSubmitting(false);
        idemp.leaveFlight();
      }
    });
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
      if (updated === 'successful' || updated === 'failed' || updated === 'refunded') {
        idemp.retireKey();
        if (updated === 'successful') {
          onClearDraft();
          setVerifiedMeter(null);
        }
        const tokenFromOrder = (res.order as any)?.token || (res.result as any)?.token;
        const unitsFromOrder = (res.order as any)?.units || (res.result as any)?.units;
        setResult((prev) =>
          prev
            ? {
                ...prev,
                outcome: updated,
                message:
                  updated === 'successful'
                    ? 'Electricity payment confirmed successful.'
                    : updated === 'refunded'
                    ? 'Electricity order was refunded to your wallet.'
                    : 'Electricity order failed on verification. Check your wallet ledger for any reversal.',
                electricityToken: tokenFromOrder || prev.electricityToken,
                electricityUnits: unitsFromOrder || prev.electricityUnits,
                order: res.order || prev.order,
                requerySupported: false,
              }
            : prev
        );
        await onTransactionComplete();
      }
    } catch (err: any) {
      setResult((prev) =>
        prev
          ? { ...prev, message: err?.message || 'Unable to verify status right now. Please try again shortly.' }
          : prev
      );
    } finally {
      setRequerying(false);
    }
  };

  const resetWorkflow = () => {
    idemp.retireKey();
    onClearDraft();
    setStep('form');
    setVerifiedMeter(null);
    setFormError(null);
    setReviewDraft(null);
    setResult(null);
  };

  return (
    <div className="space-y-6">
      {step !== 'form' && (
        <>
          <TelecomAccountStrip account={account} pendingPayable={step === 'review' ? safeAmount : 0} />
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
                <Zap className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Electricity</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Verify your prepaid or postpaid meter number and vend electricity tokens. Final charges are confirmed server-side.
              </p>
            </div>
            <button
              type="button"
              onClick={resetWorkflow}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Electricity"
              unavailableMessage={unavailableReason}
              emptyMessage="No electricity distribution companies are currently available."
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label
                htmlFor="electricity-disco-select"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Electricity Distribution Company (Disco)
              </label>
              <select
                id="electricity-disco-select"
                disabled={blocked}
                value={selectedDisco?.id || ''}
                onChange={(e) => {
                  onDraftChange({ discoId: e.target.value });
                  setVerifiedMeter(null);
                  setFormError(null);
                }}
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm text-slate-900 dark:text-white outline-none disabled:opacity-50"
              >
                {discos.length === 0 ? (
                  <option value="">No Discos loaded</option>
                ) : (
                  discos.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} {(d as any).state ? `(${(d as any).state})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Meter Type
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                {(['prepaid', 'postpaid'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      onDraftChange({ meterType: t });
                      setVerifiedMeter(null);
                    }}
                    className={`min-h-[46px] px-3 py-2.5 rounded-xl border text-xs font-bold uppercase transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                      meterType === t
                        ? 'bg-blue-700 dark:bg-emerald-600 border-blue-700 dark:border-emerald-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="electricity-meter-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Meter Number
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="electricity-meter-input"
                type="text"
                inputMode="numeric"
                disabled={blocked}
                value={meterNumber}
                onChange={(e) => {
                  onDraftChange({ meterNumber: e.target.value.trim() });
                  setVerifiedMeter(null);
                  setFormError(null);
                }}
                placeholder="Enter electricity meter number"
                className="flex-1 min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-mono text-slate-900 dark:text-white outline-none disabled:opacity-50"
                required
              />
              <button
                type="button"
                onClick={handleVerifyMeter}
                disabled={blocked || verifying || meterNumber.trim().length < 8}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>{verifying ? 'Verifying...' : 'Verify Meter'}</span>
              </button>
            </div>
            {verifiedMeter && (
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Customer: {verifiedMeter.customerName}</div>
                  {verifiedMeter.address && <div className="opacity-85">{verifiedMeter.address}</div>}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label
              htmlFor="electricity-amount-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Recharge Amount (Min {formatNaira(minAmount)}
              {hasMaxLimit ? `, Max ${formatNaira(maxAmountRaw)}` : ''})
            </label>
            <input
              id="electricity-amount-input"
              type="number"
              min={minAmount}
              max={hasMaxLimit ? maxAmountRaw : undefined}
              step={100}
              disabled={blocked}
              value={amount || ''}
              onChange={(e) => {
                onDraftChange({ amount: Number(e.target.value) });
                setFormError(null);
              }}
              className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums disabled:opacity-50"
              required
            />
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Total Payable:{' '}
              <strong className="text-lg font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                {formatNaira(safeAmount)}
              </strong>
            </div>
            <button
              type="submit"
              disabled={blocked || !verifiedMeter || safeAmount < minAmount || (hasMaxLimit && safeAmount > maxAmountRaw)}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>{blocked ? 'Service Unavailable' : 'Review Electricity Payment'}</span>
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
          requerying={requerying}
          onRequery={handleRequery}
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

interface ExamCardsServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  packages: ExamPackageItem[];
  draft: ExamDraft;
  onDraftChange: (patch: Partial<ExamDraft>) => void;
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

const EXAM_RETENTION_WARNING =
  'Important: Save, copy, or print your Exam PIN(s) and serial numbers immediately before leaving this screen. Past order history does not retain Exam PIN values.';

export const ExamCardsServiceView: React.FC<ExamCardsServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  packages,
  draft: examDraft,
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
  const idemp = useIdempotentOperation('EXM');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requerying, setRequerying] = useState(false);

  const { examId, quantity } = examDraft;
  const selectedPkg = packages.find((p) => p.id === examId) || packages[0] || null;
  const safeQty = Math.max(1, Math.min(10, Number(quantity) || 1));
  const totalPayable = selectedPkg ? Math.round(Number(selectedPkg.price || 0) * safeQty * 100) / 100 : 0;

  const blocked =
    !serviceAvailable ||
    packages.length === 0 ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'invalid';

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (blocked || !selectedPkg) {
      setFormError(unavailableReason || 'No examination package is currently available.');
      return;
    }
    if (Number(selectedPkg.price ?? 0) <= 0) {
      setFormError('Selected examination package price is not configured.');
      return;
    }
    if (safeQty < 1 || safeQty > 10) {
      setFormError('Quantity must be between 1 and 10 PINs per order.');
      return;
    }
    onDraftChange({ examId: selectedPkg.id, quantity: safeQty });
    setReviewDraft({
      serviceKey: 'exam',
      serviceTitle: 'Exam Scratch Card PINs',
      summarySubtitle: `${safeQty}x ${selectedPkg.name} Result Checker PIN(s)`,
      networkOrProvider: selectedPkg.name,
      recipientLabel: 'Customer Account',
      recipientValue: customerEmail,
      nominalAmount: totalPayable,
      netPayable: totalPayable,
      confirmLabel: `Purchase PINs (${formatNaira(totalPayable)})`,
      pinTitle: 'Authorize Exam PIN Purchase',
      pinDescription: `Enter your Transaction PIN to purchase ${safeQty}x ${selectedPkg.name} PIN card(s) for ${formatNaira(totalPayable)}.`,
      items: [
        { label: 'Service', value: 'Examination Result Checker Cards' },
        { label: 'Examination Board', value: selectedPkg.name, emphasize: true },
        { label: 'Unit Price', value: formatNaira(selectedPkg.price) },
        { label: 'Quantity', value: `${safeQty} PIN(s)` },
        { label: 'Total Wallet Charge', value: formatNaira(totalPayable), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirm = () => {
    if (!reviewDraft || !selectedPkg || submitting || idemp.isInFlight()) return;
    const pkg = selectedPkg;
    const qty = safeQty;
    const opSig = buildOperationSignature(['exam', pkg.id, qty, totalPayable]);
    const idempotencyKey = idemp.acquireKey(opSig, 'EXM');

    onAuthorizePin(reviewDraft.pinTitle, reviewDraft.pinDescription, totalPayable, async (pin) => {
      if (!idemp.tryEnterFlight()) return;
      setSubmitting(true);
      setStep('result');
      setResult({
        outcome: 'processing',
        serviceKey: 'exam',
        serviceTitle: 'Exam Scratch Card PINs',
        message: `Generating ${qty}x ${pkg.name} PINs...`,
        reference: '',
        timestamp: new Date().toISOString(),
        networkOrProvider: pkg.name,
        recipientLabel: 'Customer Account',
        recipientValue: customerEmail,
        planOrDescription: `${qty}x ${pkg.name} PINs`,
        nominalAmount: totalPayable,
        netPayable: totalPayable,
      });

      try {
        const res = await api.purchaseExamPin(
          {
            examId: pkg.id,
            quantity: qty,
            transaction_pin: pin,
          },
          idempotencyKey
        );
        const rawStatus = (res as any).status || res.order?.status;
        const normStatus = (res.order as any)?.normalized_status;
        const outcome =
          rawStatus || normStatus
            ? normalizeOrderOutcome(String(rawStatus || ''), normStatus)
            : res.success
            ? 'successful'
            : 'failed';
        const ref =
          res.order?.reference || res.order?.provider_ref || res.order?.id || idempotencyKey;
        const pins = (res.pins || []).map((p) => ({
          pin: p.pin,
          serial: p.serial || '',
          exam: p.exam || pkg.name,
        }));

        if (outcome !== 'pending') idemp.retireKey(idempotencyKey);
        if (outcome === 'successful') onClearDraft();

        setResult({
          outcome,
          serviceKey: 'exam',
          serviceTitle: 'Exam Scratch Card PINs',
          message:
            res.message ||
            (outcome === 'successful'
              ? `${qty}x ${pkg.name} PINs generated.`
              : outcome === 'refunded'
              ? 'Exam PIN order was refunded.'
              : 'Exam PIN order awaiting confirmation.'),
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: pkg.name,
          recipientLabel: 'Customer Account',
          recipientValue: customerEmail,
          planOrDescription: res.order?.plan || `${qty}x ${pkg.name} PINs`,
          nominalAmount: totalPayable,
          netPayable: res.order?.amount ?? totalPayable,
          balanceAfter: res.newBalance,
          order: res.order,
          examPins: pins,
          requerySupported: outcome === 'pending',
          warningBanner: outcome === 'successful' ? EXAM_RETENTION_WARNING : undefined,
          receiptNote: outcome === 'successful' ? EXAM_RETENTION_WARNING : undefined,
        });
        await onTransactionComplete();
      } catch (err: any) {
        const uncertain = isUncertainNetworkOutcome(err);
        if (isTerminalRejectionError(err)) idemp.retireKey(idempotencyKey);
        setResult({
          outcome: uncertain ? 'pending' : 'failed',
          serviceKey: 'exam',
          serviceTitle: 'Exam Scratch Card PINs',
          message: uncertain
            ? 'Connection timed out while purchasing Exam PINs. Check status before retrying to avoid duplicate charges.'
            : err?.message || 'Exam card generation failed.',
          reference: idempotencyKey,
          timestamp: new Date().toISOString(),
          networkOrProvider: pkg.name,
          recipientLabel: 'Customer Account',
          recipientValue: customerEmail,
          planOrDescription: `${qty}x ${pkg.name} PINs`,
          nominalAmount: totalPayable,
          netPayable: totalPayable,
          requerySupported: uncertain,
        });
        await onTransactionComplete().catch(() => {});
      } finally {
        setSubmitting(false);
        idemp.leaveFlight();
      }
    });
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
      if (updated === 'successful' || updated === 'failed' || updated === 'refunded') {
        idemp.retireKey();
        if (updated === 'successful') onClearDraft();
        setResult((prev) =>
          prev
            ? {
                ...prev,
                outcome: updated,
                message:
                  updated === 'successful'
                    ? 'Exam PIN order confirmed successful. If PINs are not displayed here, contact support with your reference.'
                    : updated === 'refunded'
                    ? 'Exam PIN order was refunded to your wallet.'
                    : 'Exam PIN order failed on verification. Check your wallet ledger for any reversal.',
                order: res.order || prev.order,
                requerySupported: false,
                warningBanner: updated === 'successful' ? EXAM_RETENTION_WARNING : undefined,
                receiptNote: updated === 'successful' ? EXAM_RETENTION_WARNING : undefined,
              }
            : prev
        );
        await onTransactionComplete();
      }
    } catch (err: any) {
      setResult((prev) =>
        prev
          ? { ...prev, message: err?.message || 'Unable to verify status right now. Please try again shortly.' }
          : prev
      );
    } finally {
      setRequerying(false);
    }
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
          <TelecomAccountStrip account={account} pendingPayable={step === 'review' ? totalPayable : 0} />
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
                <GraduationCap className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Exam Cards</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Purchase available examination result checker PINs and serial numbers.
              </p>
            </div>
            <button
              type="button"
              onClick={resetWorkflow}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Exam Cards"
              unavailableMessage={unavailableReason}
              emptyMessage="No examination card packages are currently available."
              onRetry={onRetryCatalog}
            />
          )}

          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Save immediately after purchase:</strong> Copy or print your Exam PIN(s) on the completion screen. Past order history does not store Exam PIN values.
            </span>
          </div>

          {formError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {packages.length === 0 ? (
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 text-center">
              No exam packages loaded.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {packages.map((pkg) => {
                const priceValid = Number(pkg.price ?? 0) > 0;
                const isSelected = selectedPkg?.id === pkg.id;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    disabled={blocked || !priceValid}
                    onClick={() => {
                      onDraftChange({ examId: pkg.id });
                      setFormError(null);
                    }}
                    className={`p-4 rounded-xl border text-left transition space-y-1.5 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                      isSelected
                        ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-400'
                    }`}
                  >
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white">{pkg.name}</div>
                    <div className="text-base font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                      {priceValid ? formatNaira(pkg.price) : 'Price Not Configured'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{pkg.description}</div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="max-w-xs space-y-2">
            <label
              htmlFor="exam-qty-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Quantity (1 – 10)
            </label>
            <input
              id="exam-qty-input"
              type="number"
              min={1}
              max={10}
              disabled={blocked}
              value={safeQty}
              onChange={(e) =>
                onDraftChange({ quantity: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })
              }
              className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums disabled:opacity-50"
              required
            />
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Total Payable:{' '}
              <strong className="text-lg font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                {formatNaira(totalPayable)}
              </strong>
            </div>
            <button
              type="submit"
              disabled={blocked || !selectedPkg || Number(selectedPkg.price ?? 0) <= 0}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>{blocked ? 'Service Unavailable' : `Review ${safeQty} Exam Card(s)`}</span>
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
          requerying={requerying}
          onRequery={handleRequery}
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

interface BulkSmsServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  enabled?: boolean;
  unitPrice?: number;
  maxRecipients?: number;
  defaultSenderId?: string;
  draft: BulkSmsDraft;
  onDraftChange: (patch: Partial<BulkSmsDraft>) => void;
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

const BULK_SMS_DELIVERY_DISCLAIMER =
  'Gateway submission confirmed. Final delivery to individual handsets depends on mobile network routing and DND restrictions and is not guaranteed by submission alone.';

export const BulkSmsServiceView: React.FC<BulkSmsServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  enabled = true,
  unitPrice = 3.5,
  maxRecipients = 500,
  defaultSenderId = 'HAMBAK',
  draft: smsDraft,
  onDraftChange,
  onClearDraft,
  catalogStatus,
  unavailableReason,
  onRetryCatalog,
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const idemp = useIdempotentOperation('SMS');
  const [step, setStep] = useState<WorkflowStep>('form');
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requerying, setRequerying] = useState(false);

  const { senderId, senderEdited, recipientsText, message } = smsDraft;

  useEffect(() => {
    if (!senderEdited && defaultSenderId && senderId !== defaultSenderId) {
      onDraftChange({ senderId: defaultSenderId });
    }
  }, [defaultSenderId, senderEdited, senderId, onDraftChange]);

  const parsedRecipients = useMemo(
    () =>
      recipientsText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.replace(/\D+/g, '').length >= 10),
    [recipientsText]
  );

  const exceedsMaxRecipients = maxRecipients > 0 && parsedRecipients.length > maxRecipients;
  const pages = Math.ceil(Math.max(1, message.length) / 160);
  const billableUnits = parsedRecipients.length * pages;
  const totalPayable = Math.round(billableUnits * unitPrice * 100) / 100;

  const blocked =
    !enabled ||
    catalogStatus?.status === 'loading' ||
    catalogStatus?.status === 'unavailable' ||
    catalogStatus?.status === 'error' ||
    catalogStatus?.status === 'auth_expired' ||
    catalogStatus?.status === 'invalid';

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (blocked) {
      setFormError(unavailableReason || 'Bulk SMS is currently unavailable.');
      return;
    }
    const cleanSender = (senderId || defaultSenderId).trim();
    if (!cleanSender || cleanSender.length > 11) {
      setFormError('Sender ID must be between 1 and 11 characters.');
      return;
    }
    if (parsedRecipients.length === 0) {
      setFormError('Please enter at least one valid phone number recipient.');
      return;
    }
    if (exceedsMaxRecipients) {
      setFormError(`Maximum ${maxRecipients} recipients per broadcast. You currently entered ${parsedRecipients.length}.`);
      return;
    }
    if (!message.trim()) {
      setFormError('Please enter the SMS message text.');
      return;
    }
    onDraftChange({ senderId: cleanSender });
    setReviewDraft({
      serviceKey: 'bulksms',
      serviceTitle: 'Bulk SMS Dispatch',
      summarySubtitle: `${parsedRecipients.length} recipient(s) • ${pages} SMS page(s) • ${formatNaira(unitPrice)}/unit`,
      networkOrProvider: cleanSender,
      recipientLabel: 'Recipients Count',
      recipientValue: `${parsedRecipients.length} recipient(s)`,
      nominalAmount: totalPayable,
      netPayable: totalPayable,
      confirmLabel: `Send Bulk SMS (${formatNaira(totalPayable)})`,
      pinTitle: 'Authorize Bulk SMS Broadcast',
      pinDescription: `Enter your Transaction PIN to send Bulk SMS from "${cleanSender}" to ${parsedRecipients.length} recipient(s) (${billableUnits} units = ${formatNaira(totalPayable)}).`,
      items: [
        { label: 'Service', value: 'Bulk SMS Broadcast' },
        { label: 'Sender ID', value: cleanSender, emphasize: true },
        { label: 'Recipients', value: `${parsedRecipients.length} phone number(s)` },
        { label: 'Message Length', value: `${message.length} chars (${pages} page${pages > 1 ? 's' : ''})` },
        { label: 'Billable Units', value: `${billableUnits} units @ ${formatNaira(unitPrice)}/unit` },
        { label: 'Total Wallet Charge', value: formatNaira(totalPayable), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirm = () => {
    if (!reviewDraft || submitting || idemp.isInFlight()) return;
    const cleanSender = (senderId || defaultSenderId).trim();
    const recips = parsedRecipients.join(',');
    const msgText = message.trim();
    const opSig = buildOperationSignature(['bulksms', cleanSender, recips, msgText]);
    const idempotencyKey = idemp.acquireKey(opSig, 'SMS');

    onAuthorizePin(reviewDraft.pinTitle, reviewDraft.pinDescription, totalPayable, async (pin) => {
      if (!idemp.tryEnterFlight()) return;
      setSubmitting(true);
      setStep('result');
      setResult({
        outcome: 'processing',
        serviceKey: 'bulksms',
        serviceTitle: 'Bulk SMS Dispatch',
        message: `Dispatching SMS to ${parsedRecipients.length} recipient(s)...`,
        reference: '',
        timestamp: new Date().toISOString(),
        networkOrProvider: cleanSender,
        recipientLabel: 'Recipients',
        recipientValue: `${parsedRecipients.length} recipient(s)`,
        planOrDescription: `Bulk SMS (${billableUnits} units)`,
        nominalAmount: totalPayable,
        netPayable: totalPayable,
      });

      try {
        const res = await api.sendBulkSms(
          {
            senderId: cleanSender,
            recipients: recips,
            message: msgText,
            transaction_pin: pin,
          },
          idempotencyKey
        );
        const rawStatus = (res as any).status || res.order?.status;
        const normStatus = (res.order as any)?.normalized_status;
        const outcome =
          rawStatus || normStatus
            ? normalizeOrderOutcome(String(rawStatus || ''), normStatus)
            : res.success
            ? 'successful'
            : 'failed';
        const ref =
          res.order?.reference || res.messageId || res.order?.id || idempotencyKey;

        if (outcome !== 'pending') idemp.retireKey(idempotencyKey);
        if (outcome === 'successful') onClearDraft();

        setResult({
          outcome,
          serviceKey: 'bulksms',
          serviceTitle: 'Bulk SMS Dispatch',
          message:
            res.message ||
            (outcome === 'successful'
              ? 'Bulk SMS campaign submitted to gateway.'
              : outcome === 'refunded'
              ? 'Bulk SMS order was refunded.'
              : 'Bulk SMS campaign awaiting confirmation.'),
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: cleanSender,
          recipientLabel: 'Recipients',
          recipientValue: `${res.recipientCount ?? parsedRecipients.length} recipient(s)`,
          planOrDescription: res.order?.plan || `Bulk SMS (${billableUnits} units)`,
          nominalAmount: totalPayable,
          netPayable: res.order?.amount ?? totalPayable,
          balanceAfter: res.newBalance,
          order: res.order,
          smsDetails: {
            senderId: cleanSender,
            pages: res.pages ?? pages,
            recipientCount: res.recipientCount ?? parsedRecipients.length,
          },
          requerySupported: outcome === 'pending',
          warningBanner: outcome === 'successful' ? BULK_SMS_DELIVERY_DISCLAIMER : undefined,
          receiptNote: outcome === 'successful' ? BULK_SMS_DELIVERY_DISCLAIMER : undefined,
        });
        await onTransactionComplete();
      } catch (err: any) {
        const uncertain = isUncertainNetworkOutcome(err);
        if (isTerminalRejectionError(err)) idemp.retireKey(idempotencyKey);
        setResult({
          outcome: uncertain ? 'pending' : 'failed',
          serviceKey: 'bulksms',
          serviceTitle: 'Bulk SMS Dispatch',
          message: uncertain
            ? 'Connection timed out while submitting your Bulk SMS broadcast. Check status before retrying to avoid duplicate charges.'
            : err?.message || 'Bulk SMS dispatch failed.',
          reference: idempotencyKey,
          timestamp: new Date().toISOString(),
          networkOrProvider: cleanSender,
          recipientLabel: 'Recipients',
          recipientValue: `${parsedRecipients.length} recipient(s)`,
          planOrDescription: `Bulk SMS (${billableUnits} units)`,
          nominalAmount: totalPayable,
          netPayable: totalPayable,
          requerySupported: uncertain,
        });
        await onTransactionComplete().catch(() => {});
      } finally {
        setSubmitting(false);
        idemp.leaveFlight();
      }
    });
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
      if (updated === 'successful' || updated === 'failed' || updated === 'refunded') {
        idemp.retireKey();
        if (updated === 'successful') onClearDraft();
        setResult((prev) =>
          prev
            ? {
                ...prev,
                outcome: updated,
                message:
                  updated === 'successful'
                    ? 'Bulk SMS order confirmed submitted.'
                    : updated === 'refunded'
                    ? 'Bulk SMS order was refunded to your wallet.'
                    : 'Bulk SMS order failed on verification. Check your wallet ledger for any reversal.',
                order: res.order || prev.order,
                requerySupported: false,
                warningBanner: updated === 'successful' ? BULK_SMS_DELIVERY_DISCLAIMER : undefined,
                receiptNote: updated === 'successful' ? BULK_SMS_DELIVERY_DISCLAIMER : undefined,
              }
            : prev
        );
        await onTransactionComplete();
      }
    } catch (err: any) {
      setResult((prev) =>
        prev
          ? { ...prev, message: err?.message || 'Unable to verify status right now. Please try again shortly.' }
          : prev
      );
    } finally {
      setRequerying(false);
    }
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
          <TelecomAccountStrip account={account} pendingPayable={step === 'review' ? totalPayable : 0} />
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
                <MessageSquare className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
                <span>Bulk SMS</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
                Compose and submit SMS messages with custom Sender ID at {formatNaira(unitPrice)} per 160-character page unit (max {maxRecipients} recipients per batch).
              </p>
            </div>
            <button
              type="button"
              onClick={resetWorkflow}
              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {catalogStatus && (
            <TelecomCatalogNotice
              status={catalogStatus}
              serviceLabel="Bulk SMS"
              unavailableMessage={unavailableReason || 'Bulk SMS is currently disabled or unavailable.'}
              onRetry={onRetryCatalog}
            />
          )}

          {!catalogStatus && !enabled && (
            <TelecomCatalogNotice
              status={{ status: 'unavailable' }}
              serviceLabel="Bulk SMS"
              unavailableMessage={unavailableReason || 'Bulk SMS is currently disabled.'}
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

          <div className="space-y-2 max-w-sm">
            <label
              htmlFor="bulksms-sender-id"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Sender ID (Max 11 characters)
            </label>
            <input
              id="bulksms-sender-id"
              type="text"
              maxLength={11}
              disabled={blocked}
              value={senderId}
              onChange={(e) =>
                onDraftChange({ senderEdited: true, senderId: e.target.value })
              }
              placeholder={`e.g. ${defaultSenderId}`}
              className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm font-bold text-slate-900 dark:text-white outline-none disabled:opacity-50"
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label
                htmlFor="bulksms-recipients"
                className="font-semibold text-slate-700 dark:text-slate-300"
              >
                Recipient Phone Numbers (comma, semicolon, or line separated)
              </label>
              <span
                className={`font-mono font-bold tabular-nums ${
                  exceedsMaxRecipients
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-blue-700 dark:text-emerald-400'
                }`}
              >
                {parsedRecipients.length} / {maxRecipients} recipient(s)
              </span>
            </div>
            <textarea
              id="bulksms-recipients"
              rows={3}
              disabled={blocked}
              value={recipientsText}
              onChange={(e) => onDraftChange({ recipientsText: e.target.value })}
              placeholder="08031234567, 08021234567"
              className={`w-full px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border text-sm font-mono text-slate-900 dark:text-white outline-none disabled:opacity-50 ${
                exceedsMaxRecipients
                  ? 'border-rose-500 focus:border-rose-600'
                  : 'border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500'
              }`}
              required
            />
            {exceedsMaxRecipients && (
              <p className="text-xs text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Recipient limit exceeded. Please keep each broadcast to {maxRecipients} recipients or fewer.</span>
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="bulksms-message"
                className="font-semibold text-slate-700 dark:text-slate-300"
              >
                SMS Message
              </label>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {message.length} chars • {pages} page(s)
              </span>
            </div>
            <textarea
              id="bulksms-message"
              rows={4}
              disabled={blocked}
              value={message}
              onChange={(e) => onDraftChange({ message: e.target.value })}
              placeholder="Type your SMS broadcast message here..."
              className="w-full px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-600 dark:focus:border-emerald-500 text-sm text-slate-900 dark:text-white outline-none disabled:opacity-50"
              required
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Note: Gateway submission confirms acceptance by the SMS provider; handset delivery may vary due to carrier filtering or DND settings.
            </p>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              {billableUnits} unit(s) × {formatNaira(unitPrice)} ={' '}
              <strong className="text-lg font-black font-mono text-blue-700 dark:text-emerald-400">
                {formatNaira(totalPayable)}
              </strong>
            </div>
            <button
              type="submit"
              disabled={blocked || parsedRecipients.length === 0 || exceedsMaxRecipients || !message.trim()}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>{blocked ? 'Service Unavailable' : 'Review Bulk SMS Campaign'}</span>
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
          requerying={requerying}
          onRequery={handleRequery}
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
