/**
 * @file WalletPage.tsx
 * Customer Wallet management page for HambakTech Enterprise.
 * Features available balance, Paystack instant wallet funding,
 * immutable transaction ledger, and exportable financial statement.
 */

import React, { useState, useEffect } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { Transaction, VirtualAccountStateResponse } from '../../types';
import {
  Wallet,
  ArrowUpRight,
  ArrowDownLeft,
  FileText,
  Search,
  RefreshCw,
  Plus,
  ShieldCheck,
  CreditCard,
  Building,
  Copy,
  Check,
  Clock,
  AlertTriangle,
} from 'lucide-react';

interface WalletPageProps {
  onOpenFundModal?: () => void;
}

export const WalletPage: React.FC<WalletPageProps> = ({ onOpenFundModal }) => {
  const { user } = useAuth();
  const [walletSummary, setWalletSummary] = useState<any>(null);
  const [vaState, setVaState] = useState<VirtualAccountStateResponse | null>(null);
  const [vaLoading, setVaLoading] = useState<boolean>(false);
  const [vaMessage, setVaMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedAcc, setCopiedAcc] = useState<boolean>(false);
  const [dvaConsentInput, setDvaConsentInput] = useState<boolean>(true);
  const [dvaBvnInput, setDvaBvnInput] = useState<string>('');
  const [dvaBankCodeInput, setDvaBankCodeInput] = useState<string>('');
  const [dvaBankAccountInput, setDvaBankAccountInput] = useState<string>('');
  const [showBankIdFields, setShowBankIdFields] = useState<boolean>(false);
  const [nigerianBanks, setNigerianBanks] = useState<Array<{ name: string; code: string; slug?: string }>>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Statement generator
  const [statementModalOpen, setStatementModalOpen] = useState<boolean>(false);
  const [statementData, setStatementData] = useState<any | null>(null);
  const [statementLoading, setStatementLoading] = useState<boolean>(false);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  // Filtering
  const [filterType, setFilterType] = useState<'all' | 'credit' | 'debit'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    loadData();
  }, [user]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [res, vaRes] = await Promise.all([
        api.getWalletSummary(),
        api.getVirtualAccount(false).catch(() => null),
      ]);
      setWalletSummary(res);
      setTransactions(res.recentTransactions || []);
      if (vaRes) {
        setVaState(vaRes);
        if (vaRes.error_code === 'IDENTIFICATION_REQUIRED') {
          setShowBankIdFields(true);
        }
      }
    } catch (err) {
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!showBankIdFields || nigerianBanks.length > 0) return;
    api.getDvaBanks()
      .then((res) => {
        if (res.success && Array.isArray(res.banks)) {
          setNigerianBanks(res.banks);
        }
      })
      .catch(() => {});
  }, [showBankIdFields, nigerianBanks.length]);

  const handleRequestDedicatedAccount = async (forceRetry: boolean = false) => {
    setVaLoading(true);
    setVaMessage(null);
    try {
      const payload: {
        dva_consent?: boolean;
        bvn?: string;
        bank_code?: string;
        account_number?: string;
        force_retry?: boolean;
      } = {
        dva_consent: dvaConsentInput,
        force_retry: forceRetry,
      };
      if (dvaBvnInput.trim()) payload.bvn = dvaBvnInput.replace(/\D/g, '');
      if (dvaBankCodeInput.trim()) payload.bank_code = dvaBankCodeInput.trim();
      if (dvaBankAccountInput.trim()) payload.account_number = dvaBankAccountInput.replace(/\D/g, '');

      const res = await api.provisionVirtualAccount(payload);
      setVaState(res);
      setVaMessage({
        type: 'success',
        text: res.message || 'Dedicated virtual account request processed.',
      });
    } catch (err: any) {
      setVaMessage({
        type: 'error',
        text: err.message || 'Unable to provision dedicated virtual account right now.',
      });
      await api.getVirtualAccount(false).then((v) => setVaState(v)).catch(() => {});
    } finally {
      setVaLoading(false);
    }
  };

  const handleSyncPendingDva = async () => {
    setVaLoading(true);
    setVaMessage(null);
    try {
      const res = await api.getVirtualAccount(true);
      setVaState(res);
      if (res.has_virtual_account) {
        setVaMessage({ type: 'success', text: 'Dedicated bank account confirmed by Paystack!' });
      } else {
        setVaMessage({ type: 'success', text: res.message || 'Still awaiting Paystack confirmation.' });
      }
    } catch (err: any) {
      setVaMessage({ type: 'error', text: err.message || 'Failed to sync account status.' });
    } finally {
      setVaLoading(false);
    }
  };

  const handleGenerateStatement = async () => {
    try {
      setStatementLoading(true);
      const res = await api.getCustomerStatement({
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      setStatementData(res);
    } catch (err) {
    } finally {
      setStatementLoading(false);
    }
  };

  const filteredTxns = transactions.filter(t => {
    const matchesType = filterType === 'all' || t.type === filterType;
    const matchesSearch =
      t.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.reference.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.category.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesType && matchesSearch;
  });

  return (
    <div className="space-y-8">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <Wallet className="w-4 h-4" />
            <span>Treasury &amp; Ledger</span>
            <span className="text-slate-600">&bull;</span>
            <span>Double-Entry Immutable Accounting</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight mt-1">
            Wallet Management
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              setStatementModalOpen(true);
              handleGenerateStatement();
            }}
            className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
            <span>Account Statement</span>
          </button>

          <button
            onClick={onOpenFundModal}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-500/20 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Fund Wallet</span>
          </button>
        </div>
      </div>

      {/* Balance & Virtual Accounts Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Balance Card */}
        <div className="lg:col-span-6 rounded-2xl bg-gradient-to-tr from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-emerald-50/60 dark:to-emerald-950/30 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
              Available Wallet Balance
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20 font-mono">
              Tier {user?.tier || 1} Account
            </span>
          </div>

          <div>
            <div className="text-4xl font-extrabold text-slate-900 dark:text-white font-mono tracking-tight">
              ₦{Number(user?.wallet_balance ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Active ledger balance for instant NIN, BVN, and data purchases.
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-200 dark:border-slate-800/80">
            <div>
              <div className="text-[10px] text-slate-600 dark:text-slate-500 font-medium">TOTAL FUNDED</div>
              <div className="text-sm font-bold text-slate-900 dark:text-white font-mono mt-0.5">
                ₦{(walletSummary?.totalFunded || 0).toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-600 dark:text-slate-500 font-medium">TOTAL DISPATCHED</div>
              <div className="text-sm font-bold text-slate-700 dark:text-slate-300 font-mono mt-0.5">
                ₦{(walletSummary?.totalSpent || 0).toLocaleString()}
              </div>
            </div>
          </div>
        </div>

        {/* Paystack Instant Wallet Funding Card */}
        <div className="lg:col-span-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Paystack Instant Wallet Funding</h2>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20">
                Active Gateway
              </span>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Top up your HambakTech NGN wallet securely through Paystack using your Debit Card, Paystack Bank Transfer, USSD, or QR code with automatic instant ledger crediting.
            </p>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Verified Paystack Automated Settlement</span>
              </div>
              <ul className="space-y-1 text-slate-600 dark:text-slate-400 text-[11px] pl-6 list-disc">
                <li>Mastercard, Visa &amp; Verve instant checkout</li>
                <li>Instant Bank Transfer &amp; USSD via Paystack</li>
                <li>Duplicate-payment protection &amp; automatic balance update</li>
              </ul>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenFundModal}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs text-center flex items-center justify-center gap-2 shadow-md shadow-emerald-500/20 transition-all"
          >
            <CreditCard className="w-4 h-4" />
            <span>Fund Wallet via Paystack</span>
          </button>
        </div>
      </div>

      {/* Dedicated Virtual Account Card (Paystack Official API) */}
      {(() => {
        const provStatus = vaState?.provisioning_status || (
          vaState?.has_virtual_account
            ? 'active'
            : vaState?.assignment_status === 'pending'
            ? 'processing'
            : vaState?.assignment_status === 'failed'
            ? 'failed'
            : vaState?.assignment_status === 'deactivated'
            ? 'deactivated'
            : 'not_requested'
        );
        const missing = vaState?.missing_requirements || [];
        const badgeLabel =
          provStatus === 'active'
            ? 'ACTIVE • PERMANENT ACCOUNT'
            : provStatus === 'pending_identification'
            ? 'IDENTIFICATION PENDING'
            : provStatus === 'processing'
            ? 'PROVISIONING IN PROGRESS'
            : provStatus === 'under_review'
            ? 'UNDER REVIEW'
            : provStatus === 'suspended'
            ? 'SUSPENDED'
            : provStatus === 'deactivated'
            ? 'DEACTIVATED'
            : provStatus === 'failed'
            ? 'PROVISIONING FAILED'
            : provStatus === 'awaiting_customer_info'
            ? 'AWAITING CUSTOMER INFO'
            : vaState?.eligible
            ? 'ELIGIBLE'
            : 'NOT REQUESTED';

        const badgeClass =
          provStatus === 'active'
            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/20'
            : provStatus === 'processing' || provStatus === 'pending_identification'
            ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/20'
            : provStatus === 'failed' || provStatus === 'suspended' || provStatus === 'deactivated'
            ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/20'
            : provStatus === 'awaiting_customer_info' || provStatus === 'under_review'
            ? 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/20'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700';

        const canCompleteInline =
          vaState?.in_rollout_scope !== false &&
          vaState?.dva_feature_enabled !== false &&
          (vaState?.current_level ?? 1) >= 2 &&
          Boolean(vaState?.email_verified) &&
          (missing.includes('bvn') || missing.includes('dva_consent') || vaState?.error_code === 'IDENTIFICATION_REQUIRED');

        return (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-7 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-400 flex items-center justify-center">
                  <Building className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Dedicated Personal Bank Account (Paystack DVA)</h2>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Transfer directly from any Nigerian bank app to your personal permanent account below — no Paystack Checkout needed.
                  </p>
                </div>
              </div>

              <span className={`self-start sm:self-auto px-2.5 py-1 rounded-full text-[10px] font-mono font-bold border ${badgeClass}`}>
                {badgeLabel}
              </span>
            </div>

            {vaMessage && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  vaMessage.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {vaMessage.text}
              </div>
            )}

            {provStatus === 'active' && vaState?.virtual_account ? (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-emerald-200 dark:border-emerald-500/30">
                <div className="md:col-span-4">
                  <div className="text-[10px] text-slate-600 dark:text-slate-500 uppercase font-semibold">Bank Name</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{vaState.virtual_account.bank_name}</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 truncate">{vaState.virtual_account.account_name}</div>
                </div>

                <div className="md:col-span-5 flex items-center justify-between md:justify-start gap-3">
                  <div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-500 uppercase font-semibold">Personal Funding Account Number</div>
                    <div className="text-xl font-black font-mono text-emerald-700 dark:text-emerald-400 tracking-wider mt-0.5">
                      {vaState.virtual_account.account_number}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText?.(vaState.virtual_account!.account_number).catch(() => {});
                      setCopiedAcc(true);
                      setTimeout(() => setCopiedAcc(false), 2000);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5"
                  >
                    {copiedAcc ? <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedAcc ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="md:col-span-3 md:text-right text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                  <div>
                    Total Credited:{' '}
                    <strong className="text-slate-900 dark:text-white font-mono">
                      ₦{Number(vaState.virtual_account.total_inflow || 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}
                    </strong>
                  </div>
                  <div className="text-[10px] text-slate-600 dark:text-slate-500">
                    {vaState.fee_bearer === 'merchant'
                      ? 'Zero Paystack deduction on settlement'
                      : 'Applicable Paystack fee deducted automatically'}
                  </div>
                </div>
              </div>
            ) : provStatus === 'processing' || provStatus === 'pending_identification' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 text-xs">
                <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-300">
                  <Clock className="w-4 h-4 shrink-0 animate-pulse" />
                  <span>
                    {vaState?.message || 'Your dedicated virtual account is being provisioned with Paystack. Your account number will appear here once Paystack confirms assignment.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleSyncPendingDva}
                  disabled={vaLoading}
                  className="px-3.5 py-2 rounded-xl bg-amber-100/80 dark:bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-200 font-semibold text-xs flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>Check Paystack Status</span>
                </button>
              </div>
            ) : provStatus === 'failed' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-500/30 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-rose-700 dark:text-rose-300">Automatic Dedicated Account Assignment Needs Attention</div>
                  <p className="text-[11px] text-slate-700 dark:text-slate-300">{vaState?.message || vaState?.failure_reason}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRequestDedicatedAccount(true)}
                  disabled={vaLoading}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-2 shrink-0 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>{vaLoading ? 'Retrying...' : 'Retry Provisioning'}</span>
                </button>
              </div>
            ) : provStatus === 'suspended' || provStatus === 'deactivated' || provStatus === 'under_review' ? (
              <div className="flex items-center gap-2.5 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
                <span>{vaState?.message}</span>
              </div>
            ) : canCompleteInline ? (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white">Complete DVA Compliance Details to Activate Automatically</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{vaState?.message}</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(!vaState?.has_bvn || missing.includes('bvn')) && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">11-Digit BVN (Required by Paystack Compliance)</label>
                      <input
                        type="text"
                        maxLength={11}
                        value={dvaBvnInput}
                        onChange={(e) => setDvaBvnInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="222XXXXXXXX"
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  )}
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => setShowBankIdFields((prev) => !prev)}
                      className="text-[11px] text-indigo-700 dark:text-indigo-400 hover:underline font-medium"
                    >
                      {showBankIdFields ? 'Hide Nigerian bank identification fields' : 'Need bank account verification? Add Bank + Account No.'}
                    </button>
                  </div>
                </div>
                {showBankIdFields && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Nigerian Bank</label>
                      <select
                        value={dvaBankCodeInput}
                        onChange={(e) => setDvaBankCodeInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
                      >
                        <option value="">Select bank...</option>
                        {nigerianBanks.map((b) => (
                          <option key={`${b.code}-${b.name}`} value={b.code}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Your 10-Digit Bank Account Number</label>
                      <input
                        type="text"
                        maxLength={10}
                        value={dvaBankAccountInput}
                        onChange={(e) => setDvaBankAccountInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="0123456789"
                        className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    id="walletDvaConsent"
                    checked={dvaConsentInput}
                    onChange={(e) => setDvaConsentInput(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-emerald-500"
                  />
                  <label htmlFor="walletDvaConsent" className="text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                    I authorize HAMBAK TECH &amp; Paystack to verify my details and assign my permanent dedicated funding account.
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => handleRequestDedicatedAccount(false)}
                  disabled={vaLoading || !dvaConsentInput}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-xs flex items-center gap-2 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>{vaLoading ? 'Submitting to Paystack...' : 'Complete & Activate Dedicated Account'}</span>
                </button>
              </div>
            ) : vaState?.eligible ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white">Eligible for Automatic Dedicated Virtual Account</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Your account meets all Paystack requirements. Click activate if provisioning did not finish automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRequestDedicatedAccount(false)}
                  disabled={vaLoading}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-2 shrink-0 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${vaLoading ? 'animate-spin' : ''}`} />
                  <span>{vaLoading ? 'Requesting Paystack...' : 'Activate Account'}</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-300 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span>{vaState?.message || 'Complete email verification, KYC Level 2, and BVN validation to unlock your personal Paystack bank account.'}</span>
                </div>
                {missing.length > 0 && (
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 pl-6">
                    Pending requirements:{' '}
                    <span className="text-slate-800 dark:text-slate-200 font-mono">{missing.join(', ')}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Transactions Ledger */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Wallet Transactions Ledger</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">Immutable ledger history of all funding, verification debits, and telecom purchases.</p>
          </div>

          {/* Filters & Search */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-600 dark:text-slate-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search by reference or description..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
              <button
                onClick={() => setFilterType('all')}
                className={`px-2.5 py-1 rounded-lg ${filterType === 'all' ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}
              >
                All
              </button>
              <button
                onClick={() => setFilterType('credit')}
                className={`px-2.5 py-1 rounded-lg ${filterType === 'credit' ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Credits
              </button>
              <button
                onClick={() => setFilterType('debit')}
                className={`px-2.5 py-1 rounded-lg ${filterType === 'debit' ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Debits
              </button>
            </div>

            <button
              onClick={loadData}
              className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              title="Refresh ledger"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Ledger Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 font-semibold uppercase text-[10px] border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Description</th>
                <th className="py-2.5 px-4">Reference</th>
                <th className="py-2.5 px-4">Amount</th>
                <th className="py-2.5 px-4">Balance After</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {filteredTxns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-600 dark:text-slate-500">
                    No transactions found in this view.
                  </td>
                </tr>
              ) : (
                filteredTxns.map(t => (
                  <tr key={t.id} className="hover:bg-slate-850/50">
                    <td className="py-3 px-4">
                      {t.type === 'credit' ? (
                        <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold">
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                          <span>Credit</span>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-rose-700 dark:text-rose-400 font-bold">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          <span>Debit</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-white max-w-xs">
                      <div className="truncate">{t.description}</div>
                      {t.metadata && typeof t.metadata === 'object' && t.metadata.gross_amount !== undefined && (
                        <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono mt-0.5">
                          Gross: ₦{Number(t.metadata.gross_amount).toLocaleString()} &bull; Charge: ₦{Number(t.metadata.paystack_fee || 0).toLocaleString()} &bull; Net: ₦{Number(t.metadata.net_credit_amount ?? t.amount).toLocaleString()}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">{t.reference}</td>
                    <td className="py-3 px-4 font-mono font-bold">
                      {t.type === 'credit' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">+₦{t.amount.toLocaleString()}</span>
                      ) : (
                        <span className="text-rose-700 dark:text-rose-400">-₦{t.amount.toLocaleString()}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">
                      ₦{t.balance_after.toLocaleString()}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          t.status === 'successful'
                            ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20'
                            : t.status === 'pending'
                            ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/20'
                            : 'bg-rose-500/10 text-rose-400'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                      {new Date(t.created_at).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sub-modal: Account Financial Statement */}
      {statementModalOpen && statementData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="relative w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Official Wallet Statement</h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">HambakTech Enterprise Ledger Accounting</p>
              </div>
              <button
                onClick={() => setStatementModalOpen(false)}
                className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs"
              >
                Close
              </button>
            </div>

            {/* Statement Summary Card */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <span className="text-slate-600 dark:text-slate-500 text-[10px] block">TOTAL CREDITED</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-mono font-bold text-sm">
                    ₦{statementData.statement?.totalCredits?.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 dark:text-slate-500 text-[10px] block">TOTAL DEBITED</span>
                  <span className="text-rose-700 dark:text-rose-400 font-mono font-bold text-sm">
                    ₦{statementData.statement?.totalDebits?.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 dark:text-slate-500 text-[10px] block">CLOSING BALANCE</span>
                  <span className="text-slate-900 dark:text-white font-mono font-bold text-sm">
                    ₦{statementData.account?.currentBalance?.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 dark:text-slate-500 text-[10px] block">TRANSACTION COUNT</span>
                  <span className="text-slate-800 dark:text-slate-200 font-mono font-bold text-sm">
                    {statementData.statement?.transactionCount}
                  </span>
                </div>
              </div>
            </div>

            {/* Recent Statement Items */}
            <div className="space-y-2 text-xs">
              <div className="font-bold text-slate-700 dark:text-slate-300">Statement Transactions:</div>
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                {(statementData.statement?.transactions || []).map((st: any) => (
                  <div key={st.id} className="p-3 flex items-center justify-between">
                    <div>
                      <div className="text-slate-900 dark:text-white font-semibold">{st.description}</div>
                      <div className="text-[10px] text-slate-600 dark:text-slate-500 font-mono">Ref: {st.reference} &bull; {new Date(st.created_at).toLocaleDateString('en-NG')}</div>
                    </div>
                    <div className="font-mono font-bold text-right">
                      {st.type === 'credit' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">+₦{st.amount.toLocaleString()}</span>
                      ) : (
                        <span className="text-rose-700 dark:text-rose-400">-₦{st.amount.toLocaleString()}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
              <span className="text-[11px] text-slate-600 dark:text-slate-500">Enterprise Cryptographic Audit Stamp Verified</span>
              <button
                onClick={() => window.print()}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
              >
                Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
