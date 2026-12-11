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
      const res = await hacosApi.getFinanceOverview();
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
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleRunReconcile = async () => {
    setBusyId('reconcile');
    setFeedback(null);
    try {
      const res = await hacosApi.runFinanceReconciliation();
      setFeedback({
        type: 'success',
        text: `Non-destructive reconciliation completed: ${res.newly_recorded_discrepancies.length} new discrepancy item(s) recorded.`,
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
      const res = await hacosApi.generateFinanceAuditBrief({ period_label: periodLabel });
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

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'liability',
      label: 'Wallet Liability (Authoritative)',
      value: `NGN ${summary.authoritative_wallet_liability_ngn.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      helper: 'Single authoritative wallet ledger',
      icon: Wallet,
      tone: 'indigo',
    },
    {
      id: 'discrepancies',
      label: 'Open Discrepancies',
      value: summary.open_discrepancies,
      helper: `${summary.pending_correction_proposals} awaiting Tier 3/4 sign-off`,
      icon: Scale,
      tone: summary.open_discrepancies > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'ai_spend',
      label: 'AI Workforce Spend',
      value: `$${summary.ai_spend_usd_total.toFixed(4)}`,
      helper: `${summary.audit_briefs_count} finance audit brief(s)`,
      icon: FileSpreadsheet,
      tone: 'default',
    },
    {
      id: 'guard',
      label: 'Zero Second Ledger',
      value: summary.zero_duplicate_ledgers ? 'Enforced' : 'Alert',
      helper: 'AI direct wallet writes blocked',
      icon: ShieldCheck,
      tone: summary.zero_duplicate_ledgers ? 'emerald' : 'amber',
    },
  ];

  return (
    <div className="space-y-5">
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
          description="Non-destructive parity verification across customer wallets, Paystack settlements, and cost separation."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyId === 'reconcile'}
                onClick={handleRunReconcile}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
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
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Generate Audit Brief</span>
              </button>
            </div>
          }
        >
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Reconciliation scans read live balances and ledger entries without modifying customer wallets. Any proposed adjustment routes to SHA-256 governance approvals.
          </p>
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
                    <span>NGN {Number(d.amount_ngn || 0).toLocaleString()}</span>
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
                    <HacosStatusBadge label={`Tier ${p.approval_tier} · ${p.status}`} tone={p.status === 'approved' ? 'emerald' : 'amber'} />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                    {p.adjustment_type} · NGN {Number(p.amount_ngn || 0).toLocaleString()} — {p.rationale}
                  </p>
                </div>
              ))}
              {data.audit_briefs.map(b => (
                <div key={b.id} className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-indigo-800 dark:text-indigo-300">{b.brief_code} · {b.period_label}</span>
                    <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 tabular-nums">AI ${Number(b.ai_budget_usd_used || 0).toFixed(4)}</span>
                  </div>
                  <p className="text-[11px] text-indigo-900 dark:text-indigo-200">{b.summary_text}</p>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>
    </div>
  );
}
