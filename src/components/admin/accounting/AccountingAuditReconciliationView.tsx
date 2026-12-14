/**
 * @file AccountingAuditReconciliationView.tsx
 * Module 12: Historical Financial Reconciliation (A–J), Integrity Validator &
 * Auditable Controlled Accounting Adjustments (Prompt 2).
 */

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  History,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../../lib/api';

interface Props {
  refreshKey: number;
  canAdjust: boolean;
  onDataChanged: () => void;
}

const fmtNaira = (val: number | string | null | undefined): string => {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (Number.isNaN(n)) return '—';
  return `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const AccountingAuditReconciliationView: React.FC<Props> = ({
  refreshKey,
  canAdjust,
  onDataChanged,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [subView, setSubView] = useState<'summary' | 'refunds' | 'costs' | 'wallets' | 'adjustments'>('summary');

  const [report, setReport] = useState<any>(null);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [selectedLogs, setSelectedLogs] = useState<{ ref: string; logs: any[] } | null>(null);

  // Create controlled adjustment modal
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [origRef, setOrigRef] = useState('');
  const [adjType, setAdjType] = useState('refund_correction');
  const [accountAffected, setAccountAffected] = useState('REVENUE_WEBSITE');
  const [origAmount, setOrigAmount] = useState('0');
  const [corrAmount, setCorrAmount] = useState('0');
  const [extCost, setExtCost] = useState('');
  const [intCost, setIntCost] = useState('');
  const [otherCost, setOtherCost] = useState('');
  const [classification, setClassification] = useState('accounting_distortion');
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, aRes] = await Promise.all([
        api.getFullAccountingReconciliation(),
        api.listAccountingAdjustments(),
      ]);
      setReport(rRes?.data ?? rRes);
      const aData = aRes?.data ?? aRes;
      setAdjustments(aData?.adjustments || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load financial reconciliation diagnostics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [refreshKey]);

  const openAdjustmentModal = (preset?: {
    original_reference?: string;
    adjustment_type?: string;
    account_affected?: string;
    original_amount?: number;
    corrected_amount?: number;
    classification?: string;
    user_id?: string;
  }) => {
    setOrigRef(preset?.original_reference ?? '');
    setAdjType(preset?.adjustment_type ?? 'refund_correction');
    setAccountAffected(preset?.account_affected ?? 'REVENUE_WEBSITE');
    setOrigAmount(String(preset?.original_amount ?? 0));
    setCorrAmount(String(preset?.corrected_amount ?? 0));
    setExtCost('');
    setIntCost('');
    setOtherCost('');
    setClassification(preset?.classification ?? 'accounting_distortion');
    setUserId(preset?.user_id ?? '');
    setReason('');
    setEvidence('');
    setModalOpen(true);
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const idempKey = `adj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await api.createAccountingAdjustment({
        original_reference: origRef.trim(),
        adjustment_type: adjType,
        account_affected: accountAffected,
        user_id: userId.trim() || null,
        original_amount: Number(origAmount),
        corrected_amount: Number(corrAmount),
        external_provider_cost: extCost !== '' ? Number(extCost) : null,
        internal_fulfilment_cost: intCost !== '' ? Number(intCost) : null,
        other_direct_cost: otherCost !== '' ? Number(otherCost) : null,
        discrepancy_classification: classification,
        reason: reason.trim(),
        supporting_evidence: evidence.trim(),
        idempotency_key: idempKey,
      });
      setModalOpen(false);
      setNotice('Controlled accounting adjustment created in PENDING status. No wallet balances were modified.');
      await load();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Unable to record adjustment.');
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id: string, action: 'approve' | 'reject' | 'void') => {
    setError(null);
    setNotice(null);
    try {
      if (action === 'approve') {
        await api.approveAccountingAdjustment(id, 'Approved via Reconciliation Console');
        setNotice('Adjustment approved and logged.');
      } else if (action === 'reject') {
        await api.rejectAccountingAdjustment(id, 'Rejected during reconciliation review');
        setNotice('Adjustment rejected.');
      } else {
        await api.voidAccountingAdjustment(id, 'Voided during reconciliation review');
        setNotice('Adjustment voided and linked accounting entry reversed.');
      }
      await load();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || `Failed to ${action} adjustment.`);
    }
  };

  const viewLogs = async (adj: any) => {
    try {
      const res = await api.getAccountingAdjustmentLogs(adj.id);
      const data = res?.data ?? res;
      setSelectedLogs({ ref: adj.adjustment_reference, logs: data?.logs || [] });
    } catch (err: any) {
      setError(err?.message || 'Unable to load audit history.');
    }
  };

  const ov = report?.overview || {};
  const integrity = report?.integrity_validation || { checks: [], passed_count: 0, total_count: 0 };
  const walletsSec = report?.A_wallets_vs_ledger || { accounts: [] };
  const refundsSec = report?.F_refund_reconciliation || { records: [] };
  const costsSec = report?.I_cost_separation_and_manual || { incomplete_entries: [], unverified_entries: [] };
  const deltaPreview = Number(corrAmount || 0) - Number(origAmount || 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-blue-600" />
            <span>Historical Financial Reconciliation (A–J) &amp; Controlled Adjustments</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Non-destructive audit comparing wallets, wallet_ledger, transactions, service orders, refunds, and accounting_entries. Zero automatic balance changes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canAdjust && (
            <button
              type="button"
              onClick={() => openAdjustmentModal()}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Controlled Adjustment</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Re-run Audit</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}><X className="w-4 h-4" /></button>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Integrity Checks', val: `${integrity.passed_count}/${integrity.total_count}`, tone: integrity.all_passed ? 'text-emerald-600' : 'text-amber-600' },
          { label: 'Refunds Audited', val: ov.refund_records_audited ?? 0, tone: 'text-slate-900 dark:text-white' },
          { label: 'Double-Reversal Distortion', val: fmtNaira(ov.refund_phantom_loss_total ?? 0), tone: (ov.refund_double_reversal_count ?? 0) > 0 ? 'text-amber-600' : 'text-emerald-600' },
          { label: 'Confirmed Provider Loss', val: fmtNaira(ov.refund_confirmed_provider_loss_total ?? 0), tone: (ov.refund_confirmed_provider_loss_total ?? 0) > 0 ? 'text-red-600' : 'text-slate-700 dark:text-slate-300' },
          { label: 'Incomplete Cost Splits', val: ov.incomplete_cost_separation_count ?? 0, tone: (ov.incomplete_cost_separation_count ?? 0) > 0 ? 'text-orange-600' : 'text-emerald-600' },
          { label: 'Wallet Drift Accounts', val: ov.wallet_discrepancy_accounts ?? 0, tone: (ov.wallet_discrepancy_accounts ?? 0) > 0 ? 'text-rose-600' : 'text-emerald-600' },
        ].map(c => (
          <div key={c.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.label}</div>
            <div className={`text-lg font-bold mt-1 tabular-nums ${c.tone}`}>{c.val}</div>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'summary', label: 'A–J Summary & Integrity' },
          { id: 'refunds', label: `Refund Audit (${refundsSec.records?.length ?? 0})` },
          { id: 'costs', label: `Cost Separation (${costsSec.incomplete_entries?.length ?? 0})` },
          { id: 'wallets', label: `Wallet Discrepancies (${walletsSec.accounts?.length ?? 0})` },
          { id: 'adjustments', label: `Controlled Adjustments (${adjustments.length})` },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubView(t.id as any)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
              subView === t.id
                ? 'bg-slate-900 dark:bg-blue-700 text-white border-transparent'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* VIEW: A–J Summary & Integrity */}
      {subView === 'summary' && report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Accounting Integrity Checks (Section 8)</span>
            </h4>
            {(integrity.checks || []).map((chk: any) => (
              <div key={chk.code} className="flex items-start justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">{chk.label}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{chk.detail}</div>
                </div>
                {chk.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
              </div>
            ))}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Reconciliation Totals (A–J)</h4>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {[
                ['A. Customer Wallet Liability', fmtNaira(report.A_wallets_vs_ledger?.total_customer_wallet_liability)],
                ['B. Completed Orders vs Service Debits', `${fmtNaira(report.B_deductions_vs_orders?.completed_orders_total)} / ${fmtNaira(report.B_deductions_vs_orders?.successful_service_debits)}`],
                ['B. In-Flight Timing Differences', fmtNaira(report.B_deductions_vs_orders?.in_flight_timing_total)],
                ['C. Net Website Revenue', fmtNaira(report.C_revenue_vs_charges?.net_website_revenue)],
                ['D. Completed Order Costs vs Recorded', `${fmtNaira(report.D_provider_expenditure?.completed_order_costs_total)} / ${fmtNaira(report.D_provider_expenditure?.accounting_recorded_costs_total)}`],
                ['E. Paystack Funding (Tx vs Entries)', `${fmtNaira(report.E_paystack_funding?.paystack_tx_total)} / ${fmtNaira(report.E_paystack_funding?.accounting_funding_total)}`],
                ['F. Total Verified Refund Credits', fmtNaira(report.F_refund_reconciliation?.total_refund_amount)],
                ['G. Commissions (Tx vs Entries)', `${fmtNaira(report.G_commissions?.transactions_commission_total)} / ${fmtNaira(report.G_commissions?.accounting_commission_total)}`],
                ['H. Unsynced Successful Transactions', String(report.H_entries_vs_transactions?.successful_tx_missing_entry_count ?? 0)],
                ['I. External vs Internal Costs', `${fmtNaira(report.I_cost_separation_and_manual?.total_external_provider_cost)} / ${fmtNaira(report.I_cost_separation_and_manual?.total_internal_fulfilment_cost)}`],
                ['J. Business Expenses (Src vs Entries)', `${fmtNaira(report.J_business_expenses?.expense_records_total)} / ${fmtNaira(report.J_business_expenses?.accounting_expense_entries_total)}`],
              ].map(([k, v]) => (
                <div key={k} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300">{k}</span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* VIEW: Refund Reconciliation */}
      {subView === 'refunds' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Refund / Original Ref</th>
                <th className="px-3 py-2.5 text-right">Orig Charge</th>
                <th className="px-3 py-2.5 text-right">Refund Amt</th>
                <th className="px-3 py-2.5 text-right">Orig Rev Entry</th>
                <th className="px-3 py-2.5 text-right">Refund Rev Entry</th>
                <th className="px-3 py-2.5 text-right">Provider Cost</th>
                <th className="px-3 py-2.5">Classification</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(refundsSec.records || []).map((r: any) => (
                <tr key={r.refund_tx_id}>
                  <td className="px-3 py-2">
                    <div className="font-mono text-[11px] font-semibold">{r.refund_reference}</div>
                    <div className="font-mono text-[10px] text-slate-400">Orig: {r.original_reference} ({r.provider_fulfilment_status})</div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(r.original_customer_charge)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(r.refund_amount)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(r.original_revenue_entry)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(r.refund_revenue_entry)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(r.original_provider_cost)}</td>
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      r.classification === 'confirmed_loss'
                        ? 'bg-red-100 text-red-700'
                        : r.classification === 'accounting_distortion'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}>
                      {r.classification}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canAdjust && r.classification !== 'reconciled' && (
                      <button
                        type="button"
                        onClick={() => openAdjustmentModal({
                          original_reference: r.original_reference,
                          adjustment_type: 'refund_correction',
                          account_affected: 'REVENUE_WEBSITE',
                          original_amount: r.combined_recorded_revenue,
                          corrected_amount: r.expected_net_revenue,
                          classification: r.classification === 'confirmed_loss' ? 'confirmed_loss' : 'accounting_distortion',
                        })}
                        className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold"
                      >
                        Log Adj
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && (refundsSec.records || []).length === 0 && (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">No refund records found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW: Cost Separation */}
      {subView === 'costs' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Entry / Reference</th>
                <th className="px-3 py-2.5">Domain</th>
                <th className="px-3 py-2.5 text-right">Gross</th>
                <th className="px-3 py-2.5 text-right">Cost Amount</th>
                <th className="px-3 py-2.5">Cost Source</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(costsSec.incomplete_entries || []).map((c: any) => (
                <tr key={c.entry_id}>
                  <td className="px-3 py-2">
                    <div className="font-mono text-[11px] font-semibold">{c.entry_number}</div>
                    <div className="font-mono text-[10px] text-slate-400">{c.reference}</div>
                  </td>
                  <td className="px-3 py-2">{c.service_domain}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(c.gross_amount)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(c.cost_amount)}</td>
                  <td className="px-3 py-2 text-slate-500">{c.cost_source}</td>
                  <td className="px-3 py-2">
                    <span className="px-2 py-0.5 rounded bg-orange-100 text-orange-800 text-[10px] font-semibold">{c.status}</span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canAdjust && (
                      <button
                        type="button"
                        onClick={() => openAdjustmentModal({
                          original_reference: c.reference,
                          adjustment_type: 'cost_separation',
                          account_affected: 'COST_EXTERNAL_PROVIDER',
                          original_amount: c.cost_amount,
                          corrected_amount: c.cost_amount,
                          classification: 'accounting_distortion',
                        })}
                        className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold"
                      >
                        Split Cost
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && (costsSec.incomplete_entries || []).length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">All active service entries have explicit cost separation.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW: Wallet Discrepancies */}
      {subView === 'wallets' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Account</th>
                <th className="px-3 py-2.5 text-right">users.wallet_balance</th>
                <th className="px-3 py-2.5 text-right">wallets.balance</th>
                <th className="px-3 py-2.5 text-right">Ledger Net</th>
                <th className="px-3 py-2.5 text-right">Tx Net</th>
                <th className="px-3 py-2.5">Likely Cause</th>
                <th className="px-3 py-2.5 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(walletsSec.accounts || []).map((a: any) => (
                <tr key={a.user_id}>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900 dark:text-white">{a.full_name || a.email}</div>
                    <div className="text-[10px] text-slate-400">{a.email} · {a.role}</div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(a.users_wallet_balance)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(a.wallets_balance)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(a.wallet_ledger_net)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtNaira(a.transactions_net)}</td>
                  <td className="px-3 py-2">
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold">
                      {a.likely_classification}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canAdjust && (
                      <button
                        type="button"
                        onClick={() => openAdjustmentModal({
                          original_reference: `WALLET-${a.user_id}`,
                          adjustment_type: 'wallet_reconciliation',
                          account_affected: 'LIABILITY_CUSTOMER_WALLETS',
                          original_amount: a.wallets_balance,
                          corrected_amount: a.wallet_ledger_net,
                          classification: a.likely_classification,
                          user_id: a.user_id,
                        })}
                        className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold"
                      >
                        Record Note
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && (walletsSec.accounts || []).length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Zero wallet vs ledger discrepancies found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW: Controlled Adjustments */}
      {subView === 'adjustments' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Adj Ref / Orig Ref</th>
                <th className="px-3 py-2.5">Type / Account</th>
                <th className="px-3 py-2.5 text-right">Orig → Corrected</th>
                <th className="px-3 py-2.5 text-right">Delta</th>
                <th className="px-3 py-2.5">Reason &amp; Evidence</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {adjustments.map(adj => (
                <tr key={adj.id}>
                  <td className="px-3 py-2">
                    <div className="font-mono text-[11px] font-semibold">{adj.adjustment_reference}</div>
                    <div className="font-mono text-[10px] text-slate-400">{adj.original_reference}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{adj.adjustment_type}</div>
                    <div className="text-[10px] text-slate-400">{adj.account_affected}</div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {fmtNaira(adj.original_amount)} → {fmtNaira(adj.corrected_amount)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                    {Number(adj.delta_amount) >= 0 ? '+' : ''}{fmtNaira(adj.delta_amount)}
                  </td>
                  <td className="px-3 py-2 max-w-xs">
                    <div className="text-slate-700 dark:text-slate-200">{adj.reason}</div>
                    <div className="text-[10px] text-slate-400">Evidence: {adj.supporting_evidence}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                      adj.approval_status === 'approved'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                        : adj.approval_status === 'pending'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}>
                      {adj.approval_status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                    <button
                      type="button"
                      onClick={() => void viewLogs(adj)}
                      className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold"
                      title="Audit history"
                    >
                      <History className="w-3 h-3 inline" />
                    </button>
                    {canAdjust && adj.approval_status === 'pending' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleAction(adj.id, 'approve')}
                          className="px-2 py-1 rounded bg-emerald-600 text-white text-[10px] font-semibold"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAction(adj.id, 'reject')}
                          className="px-2 py-1 rounded bg-red-600 text-white text-[10px] font-semibold"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {canAdjust && adj.approval_status === 'approved' && (
                      <button
                        type="button"
                        onClick={() => void handleAction(adj.id, 'void')}
                        className="px-2 py-1 rounded bg-slate-600 text-white text-[10px] font-semibold"
                      >
                        Void
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {adjustments.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No controlled adjustments logged yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL: Create Controlled Adjustment */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAdjustment}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Record Controlled Accounting Adjustment</h4>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <p className="text-[11px] text-slate-500">
              Unexplained balancing figures are rejected server-side. Customer wallet balances are never automatically altered.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Original Reference *</label>
                <input required value={origRef} onChange={e => setOrigRef(e.target.value)} className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Adjustment Type *</label>
                <select value={adjType} onChange={e => setAdjType(e.target.value)} className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                  <option value="refund_correction">refund_correction</option>
                  <option value="cost_separation">cost_separation</option>
                  <option value="wallet_reconciliation">wallet_reconciliation</option>
                  <option value="revenue_correction">revenue_correction</option>
                  <option value="provider_cost_correction">provider_cost_correction</option>
                  <option value="fee_correction">fee_correction</option>
                  <option value="expense_correction">expense_correction</option>
                  <option value="opening_balance_note">opening_balance_note</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Account Affected *</label>
                <select value={accountAffected} onChange={e => setAccountAffected(e.target.value)} className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                  <option value="REVENUE_WEBSITE">REVENUE_WEBSITE</option>
                  <option value="COST_EXTERNAL_PROVIDER">COST_EXTERNAL_PROVIDER</option>
                  <option value="COST_INTERNAL_MANUAL">COST_INTERNAL_MANUAL</option>
                  <option value="COST_OTHER_DIRECT">COST_OTHER_DIRECT</option>
                  <option value="LIABILITY_CUSTOMER_WALLETS">LIABILITY_CUSTOMER_WALLETS</option>
                  <option value="FEE_GATEWAY">FEE_GATEWAY</option>
                  <option value="EXPENSE_OPERATING">EXPENSE_OPERATING</option>
                  <option value="COMMISSION_REFERRAL">COMMISSION_REFERRAL</option>
                  <option value="REFUND_REVERSAL">REFUND_REVERSAL</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Classification</label>
                <select value={classification} onChange={e => setClassification(e.target.value)} className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                  <option value="accounting_distortion">accounting_distortion</option>
                  <option value="confirmed_loss">confirmed_loss</option>
                  <option value="legacy_migration">legacy_migration</option>
                  <option value="opening_balance">opening_balance</option>
                  <option value="internal_admin_activity">internal_admin_activity</option>
                  <option value="missing_ledger_entry">missing_ledger_entry</option>
                  <option value="duplicate_entry">duplicate_entry</option>
                  <option value="timing_difference">timing_difference</option>
                  <option value="unresolved">unresolved</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Original (₦) *</label>
                <input type="number" step="0.01" required value={origAmount} onChange={e => setOrigAmount(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Corrected (₦) *</label>
                <input type="number" step="0.01" required value={corrAmount} onChange={e => setCorrAmount(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Exact Delta</label>
                <div className="px-2.5 py-2 text-xs font-bold rounded-xl bg-slate-100 dark:bg-slate-800 tabular-nums">
                  {deltaPreview >= 0 ? '+' : ''}{fmtNaira(deltaPreview)}
                </div>
              </div>
            </div>
            {adjType === 'cost_separation' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">External Cost (₦)</label>
                  <input type="number" step="0.01" min="0" value={extCost} onChange={e => setExtCost(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Internal Cost (₦)</label>
                  <input type="number" step="0.01" min="0" value={intCost} onChange={e => setIntCost(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Other Direct (₦)</label>
                  <input type="number" step="0.01" min="0" value={otherCost} onChange={e => setOtherCost(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
                </div>
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold mb-1">Documented Reason (min 10 chars) *</label>
              <textarea required minLength={10} rows={2} value={reason} onChange={e => setReason(e.target.value)} className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Supporting Evidence (min 8 chars) *</label>
              <input required minLength={8} value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="Provider receipt ID, wallet_ledger reference, Paystack settlement ref..." className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50">
                {saving ? 'Saving…' : 'Create Pending Adjustment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Audit Log History */}
      {selectedLogs && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold">Audit History — {selectedLogs.ref}</h4>
              <button type="button" onClick={() => setSelectedLogs(null)}><XCircle className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
              {selectedLogs.logs.map((l: any) => (
                <div key={l.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="flex justify-between font-semibold">
                    <span className="uppercase">{l.action}</span>
                    <span className="text-[10px] text-slate-400">{l.created_at}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{l.note}</div>
                  <div className="text-[10px] text-slate-400">By: {l.actor_name || l.actor_id} ({l.actor_role})</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
