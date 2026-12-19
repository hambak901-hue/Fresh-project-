/**
 * @file src/pages/admin/hacos/HacosFinancePage.tsx
 * Phase N — Finance & Reconciliation Governance UI.
 * Reuses authoritative AccountingReconciliationService & BudgetUsage without any second wallet ledger.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Scale,
  Wallet,
  FileSpreadsheet,
  ShieldCheck,
  Link2,
  FileText,
  RefreshCw,
  AlertTriangle,
  History,
  CheckCircle2,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosFinanceOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosFinancePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

export function HacosFinancePage({
  actor,
  capabilities,
  refreshSignal,
}: HacosFinancePageProps) {
  const [data, setData] = useState<HacosFinanceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [selectedDiscId, setSelectedDiscId] = useState('');
  const [adjType, setAdjType] = useState('wallet_reconciliation');
  const [accountCode, setAccountCode] = useState('LIABILITY_CUSTOMER_WALLETS');
  const [amountNgn, setAmountNgn] = useState('0');
  const [rationale, setRationale] = useState('');
  const [periodLabel, setPeriodLabel] = useState(new Date().toISOString().slice(0, 7));
  const [countryCode, setCountryCode] = useState((actor.country_scope || 'NG').toUpperCase());

  const canReconcileFinance = Boolean(
    capabilities.can_reconcile_finance ?? hasHacosPermission(actor, 'hacos.finance.reconcile')
  );
  const canProposeCorrection = Boolean(
    capabilities.can_propose_finance_correction ?? hasHacosPermission(actor, 'hacos.finance.propose_correction')
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getFinanceOverview(countryCode);
      setData(res);
      if (res.allowed_adjustment_types?.[0]) {
        setAdjType(prev => (res.allowed_adjustment_types.includes(prev) ? prev : res.allowed_adjustment_types[0]));
      }
      if (res.allowed_accounts?.[0]) {
        setAccountCode(prev => (res.allowed_accounts.includes(prev) ? prev : res.allowed_accounts[0]));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Finance & Reconciliation Governance.');
    } finally {
      setLoading(false);
    }
  }, [countryCode]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleRunReconcile = async () => {
    setBusyId('reconcile');
    setFeedback(null);
    try {
      const res = await hacosApi.runFinanceReconciliation(countryCode);
      const updatedCount = res.updated_discrepancies?.length ?? 0;
      const runCode = res.recon_run?.run_code ? ` (${res.recon_run.run_code})` : '';
      setFeedback({
        type: 'success',
        text: `Non-destructive A–J reconciliation completed${runCode}: ${res.newly_recorded_discrepancies.length} new, ${updatedCount} refreshed open discrepancy item(s).`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Reconciliation failed.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleLinkTask = async (discId: string) => {
    setBusyId(discId);
    setFeedback(null);
    try {
      const res = await hacosApi.linkFinanceDiscrepancyToTask(discId);
      setFeedback({ type: 'success', text: `Linked to Finance investigation task ${res.task_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to link discrepancy.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleProposeCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rationale.trim()) return;
    setBusyId('propose');
    setFeedback(null);
    try {
      const res = await hacosApi.createFinanceCorrectionProposal({
        discrepancy_id: selectedDiscId || null,
        adjustment_type: adjType,
        account_code: accountCode,
        amount_ngn: Number(amountNgn || 0),
        rationale: rationale.trim(),
        country_code: countryCode,
      });
      setRationale('');
      setAmountNgn('0');
      setFeedback({
        type: 'success',
        text: `Correction proposal ${res.proposal.proposal_code} submitted for Tier ${res.proposal.approval_tier} approval.`,
      });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to submit proposal.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateBrief = async () => {
    setBusyId('brief');
    setFeedback(null);
    try {
      const res = await hacosApi.generateFinanceAuditBrief({ period_label: periodLabel, country_code: countryCode });
      setFeedback({ type: 'success', text: `Generated Finance Audit Brief ${res.brief.brief_code}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to generate audit brief.' });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Finance & Reconciliation Governance..." />;
  if (error || !data) return <HacosErrorState message={error || 'Finance overview unavailable.'} onRetry={loadOverview} />;

  const summary = data.summary;
  const currency = summary.currency || 'NGN';
  const customerLiab = summary.customer_wallet_liability_ngn ?? summary.authoritative_wallet_liability_ngn;
  const totalActiveWallets = summary.total_wallet_balance_ngn ?? customerLiab;
  const scanStatus = summary.scan_status ?? (data.recon_runs && data.recon_runs.length > 0 ? (summary.open_discrepancies > 0 ? 'discrepancies_open' : 'clean_verified') : 'never_scanned');

  const formatMoney = (v: unknown) => {
    const n = Number(v ?? 0);
    return `${currency} ${Number.isFinite(n) ? n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00'}`;
  };

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'customer_liability',
      label: 'Customer Wallet Liability',
      value: formatMoney(customerLiab),
      helper: `${summary.customer_wallet_accounts ?? 0} customer account(s) · ${summary.country_code || countryCode}`,
      icon: Wallet,
      tone: 'indigo',
    },
    {
      id: 'total_active_wallets',
      label: 'Total Active Wallets',
      value: formatMoney(totalActiveWallets),
      helper: `${summary.total_active_accounts ?? 0} active incl. admin/internal`,
      icon: ShieldCheck,
      tone: 'default',
    },
    {
      id: 'discrepancies',
      label: 'Open Discrepancies',
      value: scanStatus === 'never_scanned' ? 'Not Scanned' : summary.open_discrepancies,
      helper: `${summary.pending_correction_proposals} awaiting Tier 3/4 sign-off`,
      icon: Scale,
      tone: scanStatus === 'clean_verified' ? 'emerald' : 'amber',
    },
    {
      id: 'ai_spend',
      label: 'AI Workforce Spend',
      value: `$${summary.ai_spend_usd_total.toFixed(4)}`,
      helper: `${summary.audit_briefs_count} brief(s) · Zero 2nd ledger: ${summary.zero_duplicate_ledgers ? 'OK' : 'ALERT'}`,
      icon: FileSpreadsheet,
      tone: 'default',
    },
  ];

  const suite = data.latest_suite_summary;
  const sectionRows: Array<{ code: string; label: string; metric: string; detail: string; flagged: boolean }> = suite
    ? [
        {
          code: 'A',
          label: 'Wallets vs Ledger',
          metric: `${suite.A_wallets_vs_ledger?.discrepancy_count ?? 0} drift acct(s)`,
          detail: `Delta ${formatMoney(suite.A_wallets_vs_ledger?.delta_ngn ?? 0)} (${suite.A_wallets_vs_ledger?.accounts_scanned ?? 0} scanned)`,
          flagged: Number(suite.A_wallets_vs_ledger?.discrepancy_count ?? 0) > 0,
        },
        {
          code: 'B',
          label: 'Deductions vs Orders',
          metric: formatMoney(suite.B_deductions_vs_orders?.difference_vs_all_orders ?? 0),
          detail: `Debits ${formatMoney(suite.B_deductions_vs_orders?.successful_service_debits ?? 0)}`,
          flagged: Math.abs(Number(suite.B_deductions_vs_orders?.difference_vs_all_orders ?? 0)) > 0.01,
        },
        {
          code: 'C',
          label: 'Revenue vs Charges',
          metric: formatMoney(suite.C_revenue_vs_charges?.gross_charge_gap ?? 0),
          detail: `Net rev ${formatMoney(suite.C_revenue_vs_charges?.net_website_revenue ?? 0)}`,
          flagged: Math.abs(Number(suite.C_revenue_vs_charges?.gross_charge_gap ?? 0)) > 0.01,
        },
        {
          code: 'D',
          label: 'Provider Expenditure',
          metric: formatMoney(suite.D_provider_expenditure?.difference ?? 0),
          detail: `Recorded ${formatMoney(suite.D_provider_expenditure?.accounting_recorded_costs_total ?? 0)}`,
          flagged: Math.abs(Number(suite.D_provider_expenditure?.difference ?? 0)) > 0.01,
        },
        {
          code: 'E',
          label: 'Paystack Funding',
          metric: formatMoney(suite.E_paystack_funding?.difference ?? 0),
          detail: `${suite.E_paystack_funding?.paystack_tx_count ?? 0} tx · ${formatMoney(suite.E_paystack_funding?.paystack_tx_total ?? 0)}`,
          flagged: Math.abs(Number(suite.E_paystack_funding?.difference ?? 0)) > 0.01 || Math.abs(Number(suite.E_paystack_funding?.funding_wrongly_booked_as_revenue ?? 0)) > 0.01,
        },
        {
          code: 'F',
          label: 'Refund Reconciliation',
          metric: `${suite.F_refund_reconciliation?.unmatched_refund_count ?? 0} unmatched`,
          detail: `${suite.F_refund_reconciliation?.total_refunds ?? 0} refunds · ${suite.F_refund_reconciliation?.double_reversal_count ?? 0} double`,
          flagged: Number(suite.F_refund_reconciliation?.double_reversal_count ?? 0) > 0 || Number(suite.F_refund_reconciliation?.unmatched_refund_count ?? 0) > 0 || Number(suite.F_refund_reconciliation?.confirmed_provider_loss_total ?? 0) > 0.01,
        },
        {
          code: 'G',
          label: 'Commissions',
          metric: formatMoney(suite.G_commissions?.difference ?? 0),
          detail: `Total ${formatMoney(suite.G_commissions?.transactions_commission_total ?? 0)}`,
          flagged: Math.abs(Number(suite.G_commissions?.difference ?? 0)) > 0.01,
        },
        {
          code: 'H',
          label: 'Entries vs Transactions',
          metric: `${suite.H_entries_vs_transactions?.successful_tx_missing_entry_count ?? 0} missing`,
          detail: `${suite.H_entries_vs_transactions?.duplicate_active_entries_per_tx_count ?? 0} duplicate`,
          flagged: Number(suite.H_entries_vs_transactions?.successful_tx_missing_entry_count ?? 0) > 0 || Number(suite.H_entries_vs_transactions?.duplicate_active_entries_per_tx_count ?? 0) > 0,
        },
        {
          code: 'I',
          label: 'Cost Separation',
          metric: formatMoney(suite.I_cost_separation_and_manual?.unallocated_cost_difference ?? 0),
          detail: `${suite.I_cost_separation_and_manual?.incomplete_cost_separation_count ?? 0} incomplete · ${suite.I_cost_separation_and_manual?.unverified_cost_count ?? 0} unverified`,
          flagged: Number(suite.I_cost_separation_and_manual?.incomplete_cost_separation_count ?? 0) > 0 || Number(suite.I_cost_separation_and_manual?.unverified_cost_count ?? 0) > 0 || Math.abs(Number(suite.I_cost_separation_and_manual?.unallocated_cost_difference ?? 0)) > 0.01,
        },
        {
          code: 'J',
          label: 'Business Expenses',
          metric: formatMoney(suite.J_business_expenses?.difference ?? 0),
          detail: `Records ${formatMoney(suite.J_business_expenses?.expense_records_total ?? 0)}`,
          flagged: Math.abs(Number(suite.J_business_expenses?.difference ?? 0)) > 0.01,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Honest Scan Status Banner */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
          scanStatus === 'clean_verified'
            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
            : scanStatus === 'never_scanned'
            ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
            : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
        }`}
      >
        <div className="flex items-center gap-2 font-medium">
          {scanStatus === 'clean_verified' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>
            {scanStatus === 'never_scanned'
              ? 'NO RECONCILIATION SCAN RECORDED YET — Zero discrepancies does not mean books are clean. Run an A–J scan below.'
              : scanStatus === 'clean_verified'
              ? `Verified clean on last scan (${summary.last_recon_run_code || 'run'} · ${summary.last_recon_at || 'recent'}).`
              : `${summary.open_discrepancies} open discrepancy item(s) detected on ${summary.last_recon_run_code || 'latest scan'} (${summary.last_recon_at || ''}).`}
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <label htmlFor="fin-country-scope" className="opacity-75">SCOPE:</label>
          <select
            id="fin-country-scope"
            value={countryCode}
            onChange={e => setCountryCode(e.target.value)}
            className="px-2 py-1 rounded-lg border border-current/20 bg-white/80 dark:bg-slate-900/80 text-slate-900 dark:text-white font-mono text-[11px]"
          >
            <option value="NG">NG · NGN</option>
            <option value="GH">GH · GHS</option>
            <option value="KE">KE · KES</option>
          </select>
        </div>
      </div>

      <HacosSummaryCards items={cards} />

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {canReconcileFinance && (
        <HacosDataPanel
          title="Authoritative Reconciliation & Audit Brief Controls"
          description="Non-destructive A–J parity verification across customer wallets, Paystack settlements, refunds, and cost separation."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyId === 'reconcile'}
                onClick={handleRunReconcile}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Run Non-Destructive Reconciliation</span>
              </button>
              <input
                type="text"
                value={periodLabel}
                onChange={e => setPeriodLabel(e.target.value)}
                aria-label="Audit brief period"
                className="w-24 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
              />
              <button
                type="button"
                disabled={busyId === 'brief'}
                onClick={handleGenerateBrief}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Generate Audit Brief</span>
              </button>
            </div>
          }
        >
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Reconciliation scans read live balances and ledger entries without modifying customer wallets. Open discrepancies deduplicate across reruns. All proposed adjustments route to Tier 3/4 SHA-256 governance approvals.
          </p>
        </HacosDataPanel>
      )}

      {suite && (
        <HacosDataPanel
          title="A–J Reconciliation Suite Breakdown"
          description={`Run ${data.last_recon_run?.run_code || 'latest'} · Integrity Suite: ${suite.integrity_validation?.passed_count ?? 0}/${suite.integrity_validation?.total_count ?? 0} passed · Currency: ${currency}`}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {sectionRows.map(row => (
              <div
                key={row.code}
                className={`p-3 rounded-xl border space-y-1 ${
                  row.flagged
                    ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/60'
                    : 'bg-emerald-50/50 dark:bg-emerald-950/15 border-emerald-200 dark:border-emerald-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                    {row.code} · {row.label}
                  </span>
                </div>
                <p className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">{row.metric}</p>
                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{row.detail}</p>
              </div>
            ))}
          </div>
        </HacosDataPanel>
      )}

      {canProposeCorrection && (
        <HacosDataPanel
          title="Propose Governance Finance Correction (Tier 3/4 SHA-256)"
          description="Creates an immutable approval request bound to authoritative account codes and adjustment types."
        >
          <form onSubmit={handleProposeCorrection} className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <select
              value={selectedDiscId}
              onChange={e => setSelectedDiscId(e.target.value)}
              aria-label="Linked discrepancy"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="">Standalone proposal</option>
              {data.discrepancies.map(d => (
                <option key={d.id} value={d.id}>{d.discrepancy_code} · {d.source_check}</option>
              ))}
            </select>
            <select
              value={adjType}
              onChange={e => setAdjType(e.target.value)}
              aria-label="Adjustment type"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              {data.allowed_adjustment_types.map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select
              value={accountCode}
              onChange={e => setAccountCode(e.target.value)}
              aria-label="Account code"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              {data.allowed_accounts.map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <input
              type="number"
              step="0.01"
              value={amountNgn}
              onChange={e => setAmountNgn(e.target.value)}
              placeholder="Amount (NGN)"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white tabular-nums"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={rationale}
                onChange={e => setRationale(e.target.value)}
                placeholder="Audit rationale"
                required
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyId === 'propose'}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                Submit Proposal
              </button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel title="Detected Discrepancies" description="Link findings to Finance tasks or submit governance proposals.">
          {data.discrepancies.length === 0 ? (
            <HacosEmptyState title="No discrepancies detected" description="Run a non-destructive reconciliation scan above to audit parity across accounts." />
          ) : (
            <div className="space-y-3">
              {data.discrepancies.map(d => (
                <div key={d.id} className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{d.discrepancy_code} · {d.source_check}</span>
                    <HacosStatusBadge
                      label={d.status.replace(/_/g, ' ')}
                      tone={d.status === 'resolved' ? 'emerald' : d.severity === 'critical' ? 'red' : 'amber'}
                    />
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{d.description}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                    <span>{d.currency || currency} {Number(d.amount_ngn || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · {d.classification}</span>
                    {canReconcileFinance && !d.linked_task_id && (
                      <button
                        type="button"
                        disabled={busyId === d.id}
                        onClick={() => handleLinkTask(d.id)}
                        className="px-3 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Link Finance Task</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="Correction Proposals & Audit Briefs" description="SHA-256 governance adjustments and periodic Treasury briefs.">
          {data.correction_proposals.length === 0 && data.audit_briefs.length === 0 ? (
            <HacosEmptyState title="No proposals or briefs yet" description="Generate a Finance Audit Brief or submit a correction proposal above." />
          ) : (
            <div className="space-y-3">
              {data.correction_proposals.map(p => (
                <div key={p.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{p.proposal_code} · {p.account_code}</span>
                    <HacosStatusBadge
                      label={`Tier ${p.approval_tier} · ${p.status}`}
                      tone={p.status === 'approved' || p.status === 'executed' ? 'emerald' : p.status === 'rejected' || p.status === 'blocked' ? 'red' : 'amber'}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                    {p.adjustment_type} · {p.currency || currency} {Number(p.amount_ngn || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} — {p.rationale}
                  </p>
                  <div className="flex flex-wrap gap-3 text-[10px] font-mono text-slate-500">
                    {p.approval_code && <span>Approval: {p.approval_code} ({p.approval_status || p.status})</span>}
                    {p.payload_sha256 && <span>SHA-256: {p.payload_sha256.slice(0, 14)}…</span>}
                    {p.decision_note && <span>Note: {p.decision_note}</span>}
                  </div>
                </div>
              ))}
              {data.audit_briefs.map(b => (
                <div key={b.id} className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-indigo-800 dark:text-indigo-300">{b.brief_code} · {b.period_label}</span>
                    <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 tabular-nums">AI ${Number(b.ai_budget_usd_used || 0).toFixed(4)}</span>
                  </div>
                  <p className="text-[11px] text-indigo-900 dark:text-indigo-200">{b.summary_text}</p>
                  {b.brief_sha256 && (
                    <p className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                      SHA-256: {b.brief_sha256.slice(0, 20)}… · {b.country_code || countryCode} · {b.currency || currency}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>

      {/* Reconciliation Run History & Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel title="Reconciliation Scan History" description="Persistent non-destructive scan ledger with integrity check ratios.">
          {!data.recon_runs || data.recon_runs.length === 0 ? (
            <HacosEmptyState title="No scan runs recorded" description="Click 'Run Non-Destructive Reconciliation' above to persist the first A–J scan." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono uppercase text-slate-500">
                    <th className="py-2 pr-2">Run</th>
                    <th className="py-2 pr-2">Accounts</th>
                    <th className="py-2 pr-2">Detected</th>
                    <th className="py-2 pr-2">Integrity</th>
                    <th className="py-2">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.recon_runs.map(r => (
                    <tr key={r.id}>
                      <td className="py-2 pr-2 font-mono font-semibold text-slate-900 dark:text-white">{r.run_code}</td>
                      <td className="py-2 pr-2 font-mono tabular-nums">{r.accounts_scanned}</td>
                      <td className="py-2 pr-2 font-mono tabular-nums">
                        {r.discrepancy_count} ({r.new_discrepancy_count} new / {r.updated_discrepancy_count} upd)
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums">{r.integrity_passed_count}/{r.integrity_total_count}</td>
                      <td className="py-2 font-mono text-[11px] text-slate-500">{String(r.created_at || '').slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel
          title="Finance Governance Audit History"
          description="Immutable SHA-256-linked event ledger for scans, tasks, proposals, and briefs."
          actions={<History className="w-4 h-4 text-slate-400" />}
        >
          {!data.audit_history || data.audit_history.length === 0 ? (
            <HacosEmptyState title="No finance audit events yet" description="Actions taken in this module will appear in the governance ledger." />
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {data.audit_history.map(ev => (
                <div key={ev.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                  <div className="min-w-0">
                    <p className="font-mono font-bold text-slate-900 dark:text-white truncate">{ev.action}</p>
                    <p className="font-mono text-slate-500 truncate">{ev.actor_email || ev.actor_role || 'system'} · {ev.entity_type}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <HacosStatusBadge label={ev.outcome} tone={ev.outcome === 'success' ? 'emerald' : 'amber'} />
                    <p className="font-mono text-[10px] text-slate-400 mt-0.5">{String(ev.created_at || '').slice(0, 19).replace('T', ' ')}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>
    </div>
  );
}
