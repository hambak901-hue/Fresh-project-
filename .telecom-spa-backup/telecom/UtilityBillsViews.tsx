/**
 * @file UtilityBillsViews.tsx
 * Utility & Bill Payment views: Cable TV, Electricity, Exam Scratch Cards, and Bulk SMS.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import { CablePackageItem, ElectricityDiscoItem, ExamPackageItem } from '../../../types';
import {
  createIdempotencyKey,
  CustomerAccountSnapshot,
  formatNaira,
  ReviewDraft,
  TransactionExecutionResult,
  WorkflowStep,
} from './types';
import {
  TelecomAccountStrip,
  TelecomReceiptPage,
  TelecomResultPage,
  TelecomReviewPage,
  TelecomStepProgress,
} from './TelecomShared';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  GraduationCap,
  Loader2,
  MessageSquare,
  Search,
  Tv,
  Zap,
} from 'lucide-react';

interface CableTvServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  packagesByProvider: Record<string, CablePackageItem[]>;
  onAuthorizePin: (
    title: string,
    description: string,
    amount: number,
    action: (pin?: string) => Promise<void>
  ) => void;
  onTransactionComplete: () => Promise<void>;
  onOpenHistory: () => void;
}

export const CableTvServiceView: React.FC<CableTvServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  packagesByProvider,
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const [step, setStep] = useState<WorkflowStep>('form');
  const [provider, setProvider] = useState<string>('GOTV');
  const [smartcardNumber, setSmartcardNumber] = useState('');
  const [selectedPkgId, setSelectedPkgId] = useState('');
  const [verifiedSub, setVerifiedSub] = useState<{
    customerName: string;
    bouquet?: string;
    status?: string;
    dueDate?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);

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

  const handleVerifySmartcard = async () => {
    setFormError(null);
    const clean = smartcardNumber.trim();
    if (clean.length < 8) {
      setFormError('Please enter a valid smartcard or IUC number (at least 8 digits).');
      return;
    }
    setVerifying(true);
    try {
      const res = await api.verifySmartcard(provider, clean);
      if (res.success) {
        setVerifiedSub(res);
      } else {
        setFormError('Smartcard validation could not confirm customer details.');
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
    if (!selectedPkg) {
      setFormError('Please select a Cable TV bouquet.');
      return;
    }
    if (!verifiedSub) {
      setFormError('Please click "Verify Smartcard" to confirm the subscriber account before proceeding.');
      return;
    }
    const price = Number(selectedPkg.price || 0);
    setDraft({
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
    if (!draft || !selectedPkg) return;
    const pkg = selectedPkg;
    const price = Number(pkg.price || 0);
    const card = draft.recipientValue;
    const subName = verifiedSub?.customerName || '';

    onAuthorizePin(draft.pinTitle, draft.pinDescription, price, async (pin) => {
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
        const res = await api.purchaseCable({
          provider,
          smartcardNumber: card,
          packageId: pkg.id,
          transaction_pin: pin,
        });
        const outcome =
          String(res.order?.status || 'successful').toLowerCase() === 'pending'
            ? 'pending'
            : res.success
            ? 'successful'
            : 'failed';
        const ref = res.order?.reference || res.order?.provider_ref || res.order?.id || createIdempotencyKey('CAB');
        setResult({
          outcome,
          serviceKey: 'cable',
          serviceTitle: `${provider} Cable TV Subscription`,
          message: res.message || 'Cable TV subscription renewed.',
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
        setResult({
          outcome: 'failed',
          serviceKey: 'cable',
          serviceTitle: `${provider} Cable TV Subscription`,
          message: err?.message || 'Cable TV subscription failed.',
          reference: '',
          timestamp: new Date().toISOString(),
          networkOrProvider: provider,
          recipientLabel: 'Smartcard / IUC Number',
          recipientValue: card,
          planOrDescription: `${provider} ${pkg.name}`,
          nominalAmount: price,
          netPayable: price,
        });
        await onTransactionComplete().catch(() => {});
      }
    });
  };

  const resetWorkflow = () => {
    setStep('form');
    setSmartcardNumber('');
    setVerifiedSub(null);
    setFormError(null);
    setDraft(null);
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
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6 shadow-xs"
        >
          <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Tv className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
              <span>Cable TV</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Verify your decoder Smartcard/IUC number and select your subscription bouquet.
            </p>
          </div>

          {formError && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              1. Select Cable Provider
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {['GOTV', 'DSTV', 'STARTIMES', 'SHOWMAX'].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setProvider(p);
                    setSelectedPkgId('');
                    setVerifiedSub(null);
                    setFormError(null);
                  }}
                  className={`min-h-[48px] px-3 py-3 rounded-xl border text-xs font-bold transition ${
                    provider === p
                      ? 'bg-blue-700 dark:bg-emerald-600 border-blue-700 dark:border-emerald-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              2. Smartcard / IUC Number
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={smartcardNumber}
                onChange={(e) => {
                  setSmartcardNumber(e.target.value.trim());
                  setVerifiedSub(null);
                  setFormError(null);
                }}
                placeholder="Enter Smartcard or IUC number"
                className="flex-1 min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white outline-none"
                required
              />
              <button
                type="button"
                onClick={handleVerifySmartcard}
                disabled={verifying || smartcardNumber.trim().length < 8}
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
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              3. Select Bouquet Package
            </label>
            {packages.length === 0 ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 text-center">
                No bouquets found for {provider}.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[300px] overflow-y-auto pr-1">
                {packages.map((pkg) => {
                  const isSelected = selectedPkg?.id === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => {
                        setSelectedPkgId(pkg.id);
                        setFormError(null);
                      }}
                      className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between gap-1.5 ${
                        isSelected
                          ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-400'
                      }`}
                    >
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{pkg.name}</span>
                      <span className="text-sm font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                        {formatNaira(pkg.price)}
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
              disabled={!selectedPkg || !verifiedSub}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>Review Cable Renewal</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {step === 'review' && draft && (
        <TelecomReviewPage
          draft={draft}
          walletBalance={account.walletBalance}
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

interface ElectricityServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  discos: ElectricityDiscoItem[];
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
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const [step, setStep] = useState<WorkflowStep>('form');
  const [discoId, setDiscoId] = useState<string>(discos[0]?.id || 'ikedc');
  const [meterType, setMeterType] = useState<'prepaid' | 'postpaid'>('prepaid');
  const [meterNumber, setMeterNumber] = useState('');
  const [amount, setAmount] = useState<number>(2000);
  const [verifiedMeter, setVerifiedMeter] = useState<{
    discoName?: string;
    customerName: string;
    address?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);

  const selectedDisco = discos.find((d) => d.id === discoId) || discos[0] || null;
  const minAmount = Number(selectedDisco?.min_amount ?? (selectedDisco as any)?.minimum_amount ?? 500);
  const safeAmount = Math.max(0, Number(amount) || 0);

  const handleVerifyMeter = async () => {
    setFormError(null);
    const clean = meterNumber.trim();
    if (clean.length < 8) {
      setFormError('Please enter a valid meter number (at least 8 digits).');
      return;
    }
    setVerifying(true);
    try {
      const res = await api.verifyMeter(selectedDisco?.id || discoId, clean, meterType);
      if (res.success) {
        setVerifiedMeter(res);
      } else {
        setFormError('Meter verification returned no customer details.');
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
    if (!verifiedMeter) {
      setFormError('Please verify your meter number before proceeding.');
      return;
    }
    if (safeAmount < minAmount) {
      setFormError(`Minimum electricity payment for ${selectedDisco?.name || discoId} is ${formatNaira(minAmount)}.`);
      return;
    }
    const discoName = selectedDisco?.name || verifiedMeter.discoName || discoId.toUpperCase();
    setDraft({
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
    if (!draft) return;
    const resolvedDiscoId = selectedDisco?.id || discoId;
    const discoName = draft.networkOrProvider;
    const cleanMeter = draft.recipientValue;
    const custName = verifiedMeter?.customerName || '';
    const custAddr = verifiedMeter?.address || '';

    onAuthorizePin(draft.pinTitle, draft.pinDescription, safeAmount, async (pin) => {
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
        const res = await api.purchaseElectricity({
          discoId: resolvedDiscoId,
          meterNumber: cleanMeter,
          meterType,
          amount: safeAmount,
          transaction_pin: pin,
        });
        const outcome =
          String(res.order?.status || 'successful').toLowerCase() === 'pending'
            ? 'pending'
            : res.success
            ? 'successful'
            : 'failed';
        const ref = res.order?.reference || res.order?.provider_ref || res.order?.id || createIdempotencyKey('ELE');
        setResult({
          outcome,
          serviceKey: 'electricity',
          serviceTitle: 'Electricity Utility Payment',
          message: res.message || 'Electricity payment completed.',
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: discoName,
          recipientLabel: 'Meter Number',
          recipientValue: cleanMeter,
          planOrDescription: res.order?.plan || `${discoName} (${meterType.toUpperCase()})`,
          nominalAmount: safeAmount,
          netPayable: safeAmount,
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
        setResult({
          outcome: 'failed',
          serviceKey: 'electricity',
          serviceTitle: 'Electricity Utility Payment',
          message: err?.message || 'Electricity vending failed.',
          reference: '',
          timestamp: new Date().toISOString(),
          networkOrProvider: discoName,
          recipientLabel: 'Meter Number',
          recipientValue: cleanMeter,
          planOrDescription: `${discoName} (${meterType.toUpperCase()})`,
          nominalAmount: safeAmount,
          netPayable: safeAmount,
        });
        await onTransactionComplete().catch(() => {});
      }
    });
  };

  const resetWorkflow = () => {
    setStep('form');
    setMeterNumber('');
    setVerifiedMeter(null);
    setFormError(null);
    setDraft(null);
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
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6 shadow-xs"
        >
          <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Zap className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
              <span>Electricity</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Verify your prepaid or postpaid meter number and vend instant electricity tokens.
            </p>
          </div>

          {formError && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Electricity Distribution Company (Disco)
              </label>
              <select
                value={selectedDisco?.id || discoId}
                onChange={(e) => {
                  setDiscoId(e.target.value);
                  setVerifiedMeter(null);
                  setFormError(null);
                }}
                className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
              >
                {discos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} {(d as any).state ? `(${(d as any).state})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Meter Type
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {(['prepaid', 'postpaid'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setMeterType(t);
                      setVerifiedMeter(null);
                    }}
                    className={`min-h-[46px] px-3 py-2.5 rounded-xl border text-xs font-bold uppercase transition ${
                      meterType === t
                        ? 'bg-blue-700 dark:bg-emerald-600 border-blue-700 dark:border-emerald-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Meter Number
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={meterNumber}
                onChange={(e) => {
                  setMeterNumber(e.target.value.trim());
                  setVerifiedMeter(null);
                  setFormError(null);
                }}
                placeholder="Enter electricity meter number"
                className="flex-1 min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white outline-none"
                required
              />
              <button
                type="button"
                onClick={handleVerifyMeter}
                disabled={verifying || meterNumber.trim().length < 8}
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
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Recharge Amount (Min {formatNaira(minAmount)})
            </label>
            <input
              type="number"
              min={minAmount}
              step={100}
              value={amount || ''}
              onChange={(e) => {
                setAmount(Number(e.target.value));
                setFormError(null);
              }}
              className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums"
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
              disabled={!verifiedMeter || safeAmount < minAmount}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>Review Electricity Payment</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {step === 'review' && draft && (
        <TelecomReviewPage
          draft={draft}
          walletBalance={account.walletBalance}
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

interface ExamCardsServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  packages: ExamPackageItem[];
  onAuthorizePin: (
    title: string,
    description: string,
    amount: number,
    action: (pin?: string) => Promise<void>
  ) => void;
  onTransactionComplete: () => Promise<void>;
  onOpenHistory: () => void;
}

export const ExamCardsServiceView: React.FC<ExamCardsServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  packages,
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const [step, setStep] = useState<WorkflowStep>('form');
  const [examId, setExamId] = useState<string>(packages[0]?.id || 'waec');
  const [quantity, setQuantity] = useState<number>(1);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);

  const selectedPkg = packages.find((p) => p.id === examId) || packages[0] || null;
  const totalPayable = selectedPkg ? Math.round(Number(selectedPkg.price || 0) * quantity * 100) / 100 : 0;

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!selectedPkg) {
      setFormError('No examination package selected.');
      return;
    }
    if (quantity < 1 || quantity > 10) {
      setFormError('Quantity must be between 1 and 10 PINs per order.');
      return;
    }
    setDraft({
      serviceKey: 'exam',
      serviceTitle: 'Exam Scratch Card PINs',
      summarySubtitle: `${quantity}x ${selectedPkg.name} Result Checker PIN(s)`,
      networkOrProvider: selectedPkg.name,
      recipientLabel: 'Customer Account',
      recipientValue: customerEmail,
      nominalAmount: totalPayable,
      netPayable: totalPayable,
      confirmLabel: `Purchase PINs (${formatNaira(totalPayable)})`,
      pinTitle: 'Authorize Exam PIN Purchase',
      pinDescription: `Enter your Transaction PIN to purchase ${quantity}x ${selectedPkg.name} PIN card(s) for ${formatNaira(totalPayable)}.`,
      items: [
        { label: 'Service', value: 'Examination Result Checker Cards' },
        { label: 'Examination Board', value: selectedPkg.name, emphasize: true },
        { label: 'Unit Price', value: formatNaira(selectedPkg.price) },
        { label: 'Quantity', value: `${quantity} PIN(s)` },
        { label: 'Total Wallet Charge', value: formatNaira(totalPayable), tone: 'blue', emphasize: true },
      ],
    });
    setStep('review');
  };

  const handleConfirm = () => {
    if (!draft || !selectedPkg) return;
    const pkg = selectedPkg;
    const qty = quantity;

    onAuthorizePin(draft.pinTitle, draft.pinDescription, totalPayable, async (pin) => {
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
        const res = await api.purchaseExamPin({
          examId: pkg.id,
          quantity: qty,
          transaction_pin: pin,
        });
        const outcome =
          String(res.order?.status || 'successful').toLowerCase() === 'pending'
            ? 'pending'
            : res.success
            ? 'successful'
            : 'failed';
        const ref = res.order?.reference || res.order?.provider_ref || res.order?.id || createIdempotencyKey('EXM');
        setResult({
          outcome,
          serviceKey: 'exam',
          serviceTitle: 'Exam Scratch Card PINs',
          message: res.message || `${qty}x ${pkg.name} PINs generated.`,
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: pkg.name,
          recipientLabel: 'Customer Account',
          recipientValue: customerEmail,
          planOrDescription: res.order?.plan || `${qty}x ${pkg.name} PINs`,
          nominalAmount: totalPayable,
          netPayable: totalPayable,
          balanceAfter: res.newBalance,
          order: res.order,
          examPins: (res.pins || []).map((p) => ({
            pin: p.pin,
            serial: p.serial || '',
            exam: p.exam || pkg.name,
          })),
        });
        await onTransactionComplete();
      } catch (err: any) {
        setResult({
          outcome: 'failed',
          serviceKey: 'exam',
          serviceTitle: 'Exam Scratch Card PINs',
          message: err?.message || 'Exam card generation failed.',
          reference: '',
          timestamp: new Date().toISOString(),
          networkOrProvider: pkg.name,
          recipientLabel: 'Customer Account',
          recipientValue: customerEmail,
          planOrDescription: `${qty}x ${pkg.name} PINs`,
          nominalAmount: totalPayable,
          netPayable: totalPayable,
        });
        await onTransactionComplete().catch(() => {});
      }
    });
  };

  const resetWorkflow = () => {
    setStep('form');
    setQuantity(1);
    setFormError(null);
    setDraft(null);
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
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6 shadow-xs"
        >
          <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
              <span>Exam Cards</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Purchase WAEC, NECO, NABTEB, and JAMB result checker PINs and serial numbers.
            </p>
          </div>

          {formError && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {packages.map((pkg) => {
              const isSelected = selectedPkg?.id === pkg.id;
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => {
                    setExamId(pkg.id);
                    setFormError(null);
                  }}
                  className={`p-4 rounded-xl border text-left transition space-y-1.5 ${
                    isSelected
                      ? 'border-blue-700 dark:border-emerald-500 bg-blue-50/70 dark:bg-emerald-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-blue-400'
                  }`}
                >
                  <div className="text-sm font-extrabold text-slate-900 dark:text-white">{pkg.name}</div>
                  <div className="text-base font-black font-mono text-blue-700 dark:text-emerald-400 tabular-nums">
                    {formatNaira(pkg.price)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{pkg.description}</div>
                </button>
              );
            })}
          </div>

          <div className="max-w-xs space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Quantity (1 – 10)
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
              className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono font-bold text-slate-900 dark:text-white outline-none tabular-nums"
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
              disabled={!selectedPkg}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>Review {quantity} Exam Card(s)</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {step === 'review' && draft && (
        <TelecomReviewPage
          draft={draft}
          walletBalance={account.walletBalance}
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

interface BulkSmsServiceViewProps {
  account: CustomerAccountSnapshot;
  customerName: string;
  customerEmail: string;
  unitPrice?: number;
  defaultSenderId?: string;
  onAuthorizePin: (
    title: string,
    description: string,
    amount: number,
    action: (pin?: string) => Promise<void>
  ) => void;
  onTransactionComplete: () => Promise<void>;
  onOpenHistory: () => void;
}

export const BulkSmsServiceView: React.FC<BulkSmsServiceViewProps> = ({
  account,
  customerName,
  customerEmail,
  unitPrice = 3.5,
  defaultSenderId = 'HAMBAKTECH',
  onAuthorizePin,
  onTransactionComplete,
  onOpenHistory,
}) => {
  const [step, setStep] = useState<WorkflowStep>('form');
  const [senderId, setSenderId] = useState(defaultSenderId);
  const [senderEdited, setSenderEdited] = useState(false);
  const [recipientsText, setRecipientsText] = useState('');
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [result, setResult] = useState<TransactionExecutionResult | null>(null);

  useEffect(() => {
    if (!senderEdited && defaultSenderId) {
      setSenderId(defaultSenderId);
    }
  }, [defaultSenderId, senderEdited]);

  const parsedRecipients = useMemo(
    () =>
      recipientsText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.replace(/\D+/g, '').length >= 10),
    [recipientsText]
  );

  const pages = Math.ceil(Math.max(1, message.length) / 160);
  const billableUnits = parsedRecipients.length * pages;
  const totalPayable = Math.round(billableUnits * unitPrice * 100) / 100;

  const handleReview = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanSender = senderId.trim();
    if (!cleanSender || cleanSender.length > 11) {
      setFormError('Sender ID must be between 1 and 11 characters.');
      return;
    }
    if (parsedRecipients.length === 0) {
      setFormError('Please enter at least one valid phone number recipient.');
      return;
    }
    if (!message.trim()) {
      setFormError('Please enter the SMS message text.');
      return;
    }
    setDraft({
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
    if (!draft) return;
    const cleanSender = senderId.trim();
    const recips = parsedRecipients.join(',');
    const msgText = message.trim();

    onAuthorizePin(draft.pinTitle, draft.pinDescription, totalPayable, async (pin) => {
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
        const res = await api.sendBulkSms({
          senderId: cleanSender,
          recipients: recips,
          message: msgText,
          transaction_pin: pin,
        });
        const outcome =
          String(res.order?.status || 'successful').toLowerCase() === 'pending'
            ? 'pending'
            : res.success
            ? 'successful'
            : 'failed';
        const ref = res.order?.reference || res.messageId || res.order?.id || createIdempotencyKey('SMS');
        setResult({
          outcome,
          serviceKey: 'bulksms',
          serviceTitle: 'Bulk SMS Dispatch',
          message: res.message || 'Bulk SMS campaign dispatched.',
          reference: ref,
          timestamp: res.order?.created_at || new Date().toISOString(),
          networkOrProvider: cleanSender,
          recipientLabel: 'Recipients',
          recipientValue: `${res.recipientCount ?? parsedRecipients.length} recipient(s)`,
          planOrDescription: res.order?.plan || `Bulk SMS (${billableUnits} units)`,
          nominalAmount: totalPayable,
          netPayable: totalPayable,
          balanceAfter: res.newBalance,
          order: res.order,
          smsDetails: {
            senderId: cleanSender,
            pages: res.pages ?? pages,
            recipientCount: res.recipientCount ?? parsedRecipients.length,
          },
        });
        await onTransactionComplete();
      } catch (err: any) {
        setResult({
          outcome: 'failed',
          serviceKey: 'bulksms',
          serviceTitle: 'Bulk SMS Dispatch',
          message: err?.message || 'Bulk SMS dispatch failed.',
          reference: '',
          timestamp: new Date().toISOString(),
          networkOrProvider: cleanSender,
          recipientLabel: 'Recipients',
          recipientValue: `${parsedRecipients.length} recipient(s)`,
          planOrDescription: `Bulk SMS (${billableUnits} units)`,
          nominalAmount: totalPayable,
          netPayable: totalPayable,
        });
        await onTransactionComplete().catch(() => {});
      }
    });
  };

  const resetWorkflow = () => {
    setStep('form');
    setRecipientsText('');
    setMessage('');
    setFormError(null);
    setDraft(null);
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
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6 shadow-xs"
        >
          <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-blue-700 dark:text-emerald-400" />
              <span>Bulk SMS</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Compose and broadcast SMS messages with custom Sender ID at {formatNaira(unitPrice)} per 160-character page unit.
            </p>
          </div>

          {formError && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-2 max-w-sm">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Sender ID (Max 11 characters)
            </label>
            <input
              type="text"
              maxLength={11}
              value={senderId}
              onChange={(e) => {
                setSenderEdited(true);
                setSenderId(e.target.value);
              }}
              placeholder={`e.g. ${defaultSenderId}`}
              className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-bold text-slate-900 dark:text-white outline-none"
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                Recipient Phone Numbers (comma, semicolon, or line separated)
              </label>
              <span className="font-mono font-bold text-blue-700 dark:text-emerald-400 tabular-nums">
                {parsedRecipients.length} valid recipient(s)
              </span>
            </div>
            <textarea
              rows={3}
              value={recipientsText}
              onChange={(e) => setRecipientsText(e.target.value)}
              placeholder="08031234567, 08021234567"
              className="w-full px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white outline-none"
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label className="font-semibold text-slate-700 dark:text-slate-300">SMS Message</label>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {message.length} chars • {pages} page(s)
              </span>
            </div>
            <textarea
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Type your SMS broadcast message here..."
              className="w-full px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white outline-none"
              required
            />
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
              disabled={parsedRecipients.length === 0 || !message.trim()}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-700 hover:bg-blue-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <span>Review Bulk SMS Campaign</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {step === 'review' && draft && (
        <TelecomReviewPage
          draft={draft}
          walletBalance={account.walletBalance}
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
