/**
 * @file src/pages/admin/hacos/HacosBudgetsUsagePage.tsx
 * Phase E — AI Spend Budgets, Token & Cost Ledger (Estimated vs Actual Reconciled USD),
 * Hard-Stop Exception Requests & Multi-Dimensional Performance Analytics.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Wallet,
  Receipt,
  BarChart3,
  Plus,
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
  X,
  Loader2,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosAiUsageLog,
  HacosBudget,
  HacosBudgetAlert,
  HacosDepartment,
  HacosPerformanceMetrics,
} from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosBudgetsUsagePageProps {
  actor: HacosActorContext;
  refreshSignal: number;
}

type BudgetSubTab = 'budgets' | 'usage_logs' | 'performance';

export function HacosBudgetsUsagePage({ actor, refreshSignal }: HacosBudgetsUsagePageProps) {
  const [subTab, setSubTab] = useState<BudgetSubTab>('budgets');
  const [budgets, setBudgets] = useState<HacosBudget[]>([]);
  const [alerts, setAlerts] = useState<HacosBudgetAlert[]>([]);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const [usageLogs, setUsageLogs] = useState<HacosAiUsageLog[]>([]);
  const [usageTotal, setUsageTotal] = useState(0);
  const [usagePage, setUsagePage] = useState(1);
  const [metrics, setMetrics] = useState<HacosPerformanceMetrics | null>(null);
  const [departments, setDepartments] = useState<HacosDepartment[]>([]);

  // Filters
  const [filterDept, setFilterDept] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canManageBudgets = hasHacosPermission(actor, 'hacos.budgets.manage');

  // Budget Modal
  const [bModalOpen, setBModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<HacosBudget | null>(null);
  const [bScopeType, setBScopeType] = useState<HacosBudget['scope_type']>('department');
  const [bScopeId, setBScopeId] = useState('OPS');
  const [bPeriodType, setBPeriodType] = useState<'daily' | 'monthly'>('monthly');
  const [bLimitUsd, setBLimitUsd] = useState(50);
  const [bWarnPct, setBWarnPct] = useState(80);
  const [bHardStop, setBHardStop] = useState(true);
  const [bStatus, setBStatus] = useState<HacosBudget['status']>('active');
  const [bSaving, setBSaving] = useState(false);

  // Exception Increase Modal
  const [incBudget, setIncBudget] = useState<HacosBudget | null>(null);
  const [incLimit, setIncLimit] = useState(100);
  const [incReason, setIncReason] = useState('');
  const [incSubmitting, setIncSubmitting] = useState(false);

  // Reconcile Actual Cost Modal
  const [reconcileLog, setReconcileLog] = useState<HacosAiUsageLog | null>(null);
  const [reconcileUsd, setReconcileUsd] = useState(0);
  const [reconciling, setReconciling] = useState(false);

  // Confirm pausing/locking an active budget
  const [confirmBudgetPause, setConfirmBudgetPause] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bdgRes, alertRes, logRes, perfRes, orgRes] = await Promise.all([
        hacosApi.getBudgets(),
        hacosApi.getBudgetAlerts().catch(() => ({ alerts: [] as HacosBudgetAlert[] })),
        hacosApi.getUsageLogs({
          department: filterDept || undefined,
          status: filterStatus || undefined,
          date_from: filterDateFrom || undefined,
          date_to: filterDateTo || undefined,
          page: usagePage,
        }),
        hacosApi.getPerformanceMetrics({
          department: filterDept || undefined,
          date_from: filterDateFrom || undefined,
          date_to: filterDateTo || undefined,
        }),
        hacosApi.getOrganization().catch(() => null),
      ]);
      setBudgets(bdgRes.budgets || []);
      setAlerts(alertRes.alerts || []);
      setUsageLogs(logRes.logs || []);
      setUsageTotal(logRes.total || 0);
      setMetrics(perfRes);
      if (orgRes?.departments) {
        setDepartments(orgRes.departments);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load AI budgets and usage ledger.');
    } finally {
      setLoading(false);
    }
  }, [filterDept, filterStatus, filterDateFrom, filterDateTo, usagePage]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  const openBudgetModal = (b?: HacosBudget) => {
    if (b) {
      setEditingBudget(b);
      setBScopeType(b.scope_type);
      setBScopeId(b.scope_id);
      setBPeriodType(b.period_type);
      setBLimitUsd(b.limit_usd);
      setBWarnPct(b.warning_threshold_pct);
      setBHardStop(b.hard_stop_enabled);
      setBStatus(b.status);
    } else {
      setEditingBudget(null);
      setBScopeType(actor.is_ceo ? 'global' : 'department');
      setBScopeId(actor.is_ceo ? 'GLOBAL' : departments[0]?.dept_code || 'OPS');
      setBPeriodType('monthly');
      setBLimitUsd(50);
      setBWarnPct(80);
      setBHardStop(true);
      setBStatus('active');
    }
    setBModalOpen(true);
  };

  const executeSaveBudget = async () => {
    setBSaving(true);
    setFeedback(null);
    try {
      await hacosApi.saveBudget(
        {
          scope_type: bScopeType,
          scope_id: bScopeType === 'global' ? 'GLOBAL' : bScopeId.trim(),
          period_type: bPeriodType,
          limit_usd: Number(bLimitUsd),
          warning_threshold_pct: Number(bWarnPct),
          hard_stop_enabled: bHardStop,
          status: bStatus,
        },
        editingBudget?.id
      );
      setConfirmBudgetPause(false);
      setBModalOpen(false);
      setFeedback({ type: 'success', text: 'AI budget ceiling saved.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to save budget.' });
    } finally {
      setBSaving(false);
    }
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingBudget && editingBudget.status === 'active' && (bStatus === 'paused' || bStatus === 'locked')) {
      setConfirmBudgetPause(true);
      return;
    }
    await executeSaveBudget();
  };

  const handleRequestIncrease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incBudget) return;
    setIncSubmitting(true);
    setFeedback(null);
    try {
      const res = await hacosApi.requestBudgetIncrease(incBudget.id, {
        requested_limit_usd: Number(incLimit),
        reason: incReason.trim(),
      });
      setIncBudget(null);
      setIncReason('');
      setFeedback({
        type: 'success',
        text: `Submitted Tier 4 CEO approval ${res.approval.approval_code} for budget increase.`,
      });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to submit exception request.' });
    } finally {
      setIncSubmitting(false);
    }
  };

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileLog) return;
    setReconciling(true);
    setFeedback(null);
    try {
      await hacosApi.reconcileUsageCost(reconcileLog.id, Number(reconcileUsd));
      setReconcileLog(null);
      setFeedback({ type: 'success', text: 'Reconciled provider-reported actual cost.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to reconcile usage cost.' });
    } finally {
      setReconciling(false);
    }
  };

  const handleAckAlert = async (alertId: string) => {
    setAcknowledgingId(alertId);
    setFeedback(null);
    try {
      await hacosApi.acknowledgeBudgetAlert(alertId);
      setFeedback({ type: 'success', text: 'Budget alert acknowledged.' });
      await loadAll();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to acknowledge alert.' });
    } finally {
      setAcknowledgingId(null);
    }
  };

  if (loading && !metrics) return <HacosLoadingState label="Loading AI budgets, usage ledger & performance telemetry..." />;
  if (error) return <HacosErrorState message={error} onRetry={loadAll} />;

  const totals = metrics?.totals;
  const summaryCards: HacosSummaryCardItem[] = totals
    ? [
        {
          id: 'requests',
          label: 'Gateway AI Requests',
          value: totals.total_requests,
          helper: `${totals.successful_requests} ok • ${totals.budget_blocked_requests} budget-blocked`,
          icon: BarChart3,
          tone: 'indigo',
        },
        {
          id: 'tokens',
          label: 'Total Tokens Consumed',
          value: totals.total_tokens.toLocaleString(),
          helper: `Avg latency ${totals.avg_latency_ms} ms`,
          icon: Receipt,
          tone: 'default',
        },
        {
          id: 'est_usd',
          label: 'Estimated Cost (USD)',
          value: `$${totals.estimated_cost_usd.toFixed(4)}`,
          helper: 'Catalog pricing calculation',
          icon: Wallet,
          tone: 'amber',
        },
        {
          id: 'actual_usd',
          label: 'Actual / Reconciled USD',
          value: `$${totals.actual_cost_usd.toFixed(4)}`,
          helper: `${totals.reconciled_count} provider-verified entries`,
          icon: CheckCircle2,
          tone: 'emerald',
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      {summaryCards.length > 0 && <HacosSummaryCards items={summaryCards} />}

      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 text-xs">
        {[
          { id: 'budgets' as const, label: `AI Budgets (${budgets.length})`, icon: Wallet },
          { id: 'usage_logs' as const, label: `Usage Ledger (${usageTotal})`, icon: Receipt },
          { id: 'performance' as const, label: 'Performance Analytics', icon: BarChart3 },
        ].map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3.5 py-2 rounded-xl font-semibold flex items-center gap-2 transition ${
                subTab === t.id
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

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

      {/* TAB 1: BUDGETS */}
      {subTab === 'budgets' && (
        <div className="space-y-5">
          <HacosDataPanel
            title={`Budget & Request Limit Alerts (${alerts.filter(a => a.status === 'unread').length} unread)`}
            description="Automatic threshold warnings, hard-stop blocks, and AI employee/model limit notifications generated pre-execution."
          >
            {alerts.length === 0 ? (
              <HacosEmptyState
                title="No Budget Alerts Triggered"
                description="Alerts appear automatically when spend crosses warning thresholds or when a hard-stop blocks execution."
              />
            ) : (
              <div className="space-y-2.5 text-xs">
                {alerts.map(a => {
                  const isCritical = a.severity === 'critical' || a.alert_type !== 'warning_threshold';
                  return (
                    <div
                      key={a.id}
                      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                        a.status === 'unread'
                          ? isCritical
                            ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30'
                            : 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 opacity-80'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <AlertTriangle
                            className={`w-3.5 h-3.5 ${
                              isCritical ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'
                            }`}
                          />
                          <HacosStatusBadge label={a.alert_type} tone={isCritical ? 'red' : 'amber'} />
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {a.scope_type.toUpperCase()}: {a.scope_id}
                          </span>
                          {a.budget_code && <span className="text-[10px] font-mono text-slate-500">({a.budget_code})</span>}
                          <HacosStatusBadge label={a.status} tone={a.status === 'unread' ? 'amber' : 'emerald'} />
                        </div>
                        <p className="text-slate-700 dark:text-slate-300">{a.message}</p>
                        <p className="text-[10px] font-mono text-slate-500">
                          Util: {a.utilization_pct}% &bull; Spent: ${Number(a.spent_usd).toFixed(4)} / Limit: ${Number(a.limit_usd).toFixed(2)} &bull;{' '}
                          {new Date(a.created_at).toLocaleString()}
                        </p>
                      </div>
                      {a.status === 'unread' && (
                        <button
                          type="button"
                          disabled={acknowledgingId === a.id}
                          onClick={() => handleAckAlert(a.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-semibold inline-flex items-center gap-1.5"
                        >
                          {acknowledgingId === a.id && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>Acknowledge</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </HacosDataPanel>

          <HacosDataPanel
            title="Multi-Scope AI Spend Ceilings"
            description="Hard-stop limits enforced pre-execution across global, department, AI employee, provider, and model scopes."
            actions={
              canManageBudgets ? (
                <button
                  type="button"
                  onClick={() => openBudgetModal()}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Budget</span>
                </button>
              ) : undefined
            }
          >
            {budgets.length === 0 ? (
              <HacosEmptyState title="No AI Budgets Configured" description="Configure daily or monthly USD spend ceilings." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {budgets.map(b => {
                  const pct = Math.min(100, Math.max(0, b.utilization_pct));
                  const warnHit = pct >= b.warning_threshold_pct;
                  return (
                    <div key={b.id} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            <span className="font-mono text-indigo-700 dark:text-indigo-400 mr-1.5">{b.scope_type.toUpperCase()}</span>
                            {b.scope_id}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {b.budget_code} &bull; {b.period_type} ({b.period_key})
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {b.hard_stop_enabled && <HacosStatusBadge label="Hard Stop" tone="red" />}
                          <HacosStatusBadge label={b.status} tone={b.status === 'active' ? 'emerald' : 'amber'} />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px]">
                          <span>
                            Est: ${b.spent_estimated_usd.toFixed(4)} &bull; Act: ${b.spent_actual_usd.toFixed(4)}
                            {Number(b.reserved_usd || 0) > 0 && (
                              <span className="text-amber-600 dark:text-amber-400">
                                {' '}
                                &bull; Res: ${Number(b.reserved_usd || 0).toFixed(4)}
                              </span>
                            )}
                          </span>
                          <span className="font-bold">${b.limit_usd.toFixed(2)} ({b.utilization_pct}%)</span>
                        </div>
                        <svg
                          className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
                          role="progressbar"
                          aria-valuenow={Math.round(pct)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Budget utilization ${b.utilization_pct}%`}
                        >
                          <rect
                            x="0"
                            y="0"
                            height="8"
                            width={`${pct}%`}
                            className={
                              pct >= 100 ? 'fill-red-600' : warnHit ? 'fill-amber-500' : 'fill-emerald-500'
                            }
                          />
                        </svg>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-slate-500 font-mono">Alert at {b.warning_threshold_pct}%</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setIncBudget(b);
                              setIncLimit(Number((b.limit_usd * 1.5).toFixed(2)));
                              setIncReason('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <ArrowUpRight className="w-3 h-3" />
                            <span>Request Increase</span>
                          </button>
                          {canManageBudgets && !(b.scope_type === 'global' && !actor.is_ceo) && (
                            <button
                              type="button"
                              onClick={() => openBudgetModal(b)}
                              className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-[11px] font-semibold"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </HacosDataPanel>
        </div>
      )}

      {/* TAB 2: USAGE LOGS */}
      {subTab === 'usage_logs' && (
        <HacosDataPanel
          title={`AI Token & Cost Ledger (${usageTotal})`}
          description="Clearly separates catalog-estimated USD charges from provider-reported or finance-reconciled actual costs."
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <select
                value={filterDept}
                onChange={e => { setUsagePage(1); setFilterDept(e.target.value); }}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="">All Departments</option>
                {departments.map(d => (
                  <option key={d.dept_code} value={d.dept_code}>{d.dept_code}</option>
                ))}
              </select>
              <select
                value={filterStatus}
                onChange={e => { setUsagePage(1); setFilterStatus(e.target.value); }}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <option value="">All Statuses</option>
                <option value="success">Success</option>
                <option value="budget_blocked">Budget Blocked</option>
                <option value="failed">Failed</option>
                <option value="blocked">Blocked</option>
              </select>
              <input
                type="date"
                value={filterDateFrom}
                onChange={e => { setUsagePage(1); setFilterDateFrom(e.target.value); }}
                aria-label="Filter from date"
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <input
                type="date"
                value={filterDateTo}
                onChange={e => { setUsagePage(1); setFilterDateTo(e.target.value); }}
                aria-label="Filter to date"
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>

            {usageLogs.length === 0 ? (
              <HacosEmptyState title="No Usage Records" description="AI gateway calls will appear here with token and USD cost breakdown." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-4">Agent &amp; Dept</th>
                      <th className="py-2 pr-4">Provider / Model</th>
                      <th className="py-2 pr-4">Tokens &amp; Units</th>
                      <th className="py-2 pr-4">Pricing Lineage</th>
                      <th className="py-2 pr-4">Est vs Actual USD</th>
                      <th className="py-2 pr-4">Basis &amp; Status</th>
                      {canManageBudgets && <th className="py-2 text-right">Reconcile</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {usageLogs.map(lg => (
                      <tr key={lg.id}>
                        <td className="py-2.5 pr-4">
                          <p className="font-semibold text-slate-900 dark:text-white">{lg.ai_employee_name || lg.employee_code || 'Gateway'}</p>
                          <p className="text-[10px] font-mono text-indigo-700 dark:text-indigo-400">
                            {lg.department_code}
                            {lg.triggered_by_name ? ` • ${lg.triggered_by_name}` : ''}
                          </p>
                          {lg.request_id && (
                            <p className="text-[10px] font-mono text-slate-400" title={lg.request_id}>
                              req:{lg.request_id.slice(0, 12)}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px]">
                          {lg.provider_code || '—'} / {lg.model_name || '—'}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] tabular-nums">
                          <div>{lg.total_tokens.toLocaleString()} ({lg.input_tokens}/{lg.output_tokens})</div>
                          {(lg.cached_tokens ?? 0) > 0 && (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                              {Number(lg.cached_tokens).toLocaleString()} cached
                            </div>
                          )}
                          {(lg.usage_units !== undefined && lg.usage_units !== null) && (
                            <div className="text-[10px] text-slate-500">
                              {Number(lg.usage_units).toLocaleString()} {lg.usage_unit_type || 'units'}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
                          <div>
                            v{lg.pricing_version ?? 1} &bull; {lg.pricing_basis || 'standard'}
                          </div>
                          <div className="text-slate-500 truncate max-w-[160px]" title={lg.cost_snapshot_id || undefined}>
                            {lg.pricing_source || 'catalog'}{lg.cost_snapshot_id ? ` • ${lg.cost_snapshot_id.slice(0, 8)}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] tabular-nums">
                          Est: ${lg.estimated_cost_usd.toFixed(6)}
                          <br />
                          Act: {lg.actual_cost_usd !== null && lg.actual_cost_usd !== undefined ? `$${lg.actual_cost_usd.toFixed(6)}` : 'Pending'}
                        </td>
                        <td className="py-2.5 pr-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <HacosStatusBadge
                              label={lg.cost_basis}
                              tone={
                                lg.cost_basis === 'reconciled'
                                  ? 'emerald'
                                  : lg.cost_basis === 'provider_reported'
                                  ? 'indigo'
                                  : lg.cost_basis === 'unknown'
                                  ? 'amber'
                                  : 'slate'
                              }
                            />
                            <HacosStatusBadge label={lg.status} tone={lg.status === 'success' ? 'emerald' : 'red'} />
                            {Boolean(lg.fallback_used) && (
                              <HacosStatusBadge label="Failover" tone="amber" />
                            )}
                          </div>
                        </td>
                        {canManageBudgets && (
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setReconcileLog(lg);
                                setReconcileUsd(lg.actual_cost_usd ?? lg.estimated_cost_usd);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold whitespace-nowrap shrink-0"
                            >
                              Reconcile
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {usageTotal > 30 && (
              <div className="flex items-center justify-between text-xs pt-2">
                <span className="text-slate-500">Page {usagePage} of {Math.ceil(usageTotal / 30)}</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={usagePage <= 1}
                    onClick={() => setUsagePage(p => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={usagePage * 30 >= usageTotal}
                    onClick={() => setUsagePage(p => p + 1)}
                    className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </HacosDataPanel>
      )}

      {/* TAB 3: PERFORMANCE ANALYTICS */}
      {subTab === 'performance' && metrics && (
        <div className="space-y-5">
          <HacosDataPanel title="Department Spend & Latency Breakdown" description="Aggregated AI consumption grouped by corporate department.">
            {metrics.by_department.length === 0 ? (
              <p className="text-xs text-slate-500 italic">No department usage recorded for current filter.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-4">Department</th>
                      <th className="py-2 pr-4">Requests</th>
                      <th className="py-2 pr-4">Tokens</th>
                      <th className="py-2 pr-4">Estimated USD</th>
                      <th className="py-2 pr-4">Actual USD</th>
                      <th className="py-2 text-right">Avg Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 font-mono">
                    {metrics.by_department.map(row => (
                      <tr key={row.department_code}>
                        <td className="py-2 pr-4 font-bold text-indigo-700 dark:text-indigo-400">{row.department_code}</td>
                        <td className="py-2 pr-4">{row.requests_count}</td>
                        <td className="py-2 pr-4">{row.total_tokens.toLocaleString()}</td>
                        <td className="py-2 pr-4">${row.estimated_cost_usd.toFixed(4)}</td>
                        <td className="py-2 pr-4">${row.actual_cost_usd.toFixed(4)}</td>
                        <td className="py-2 text-right">{row.avg_latency_ms} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </HacosDataPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <HacosDataPanel title="By Provider & Model" description="Cost and latency comparison across registered models.">
              {metrics.by_provider_model.length === 0 ? (
                <p className="text-xs text-slate-500 italic">No model metrics recorded yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {metrics.by_provider_model.map(m => (
                    <div key={`${m.provider_code}-${m.provider_model_id}`} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{m.model_name}</p>
                        <p className="text-[10px] font-mono text-slate-500">{m.provider_code} &bull; {m.requests_count} reqs</p>
                      </div>
                      <div className="text-right font-mono text-[11px]">
                        <p>${m.actual_cost_usd.toFixed(4)} act / ${m.estimated_cost_usd.toFixed(4)} est</p>
                        <p className="text-slate-500">{m.avg_latency_ms} ms</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>

            <HacosDataPanel title="By AI Employee" description="Top AI employee token & cost attribution.">
              {metrics.by_ai_employee.length === 0 ? (
                <p className="text-xs text-slate-500 italic">No AI employee usage recorded yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {metrics.by_ai_employee.map(a => (
                    <div key={a.ai_employee_id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{a.ai_employee_name}</p>
                        <p className="text-[10px] font-mono text-slate-500">{a.employee_code} ({a.department_code})</p>
                      </div>
                      <div className="text-right font-mono text-[11px]">
                        <p>{a.successful_requests}/{a.requests_count} ok &bull; ${a.actual_cost_usd.toFixed(4)}</p>
                        <p className="text-slate-500">{a.total_tokens.toLocaleString()} tok</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </HacosDataPanel>
          </div>
        </div>
      )}

      {/* BUDGET MODAL */}
      {bModalOpen && canManageBudgets && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveBudget} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingBudget ? `Edit Budget: ${editingBudget.budget_code}` : 'Create AI Spend Budget'}
              </h4>
              <button type="button" onClick={() => setBModalOpen(false)} className="text-slate-500"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Scope Type</label>
                <select value={bScopeType} onChange={e => setBScopeType(e.target.value as HacosBudget['scope_type'])} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {actor.is_ceo && <option value="global">Global (CEO Only)</option>}
                  <option value="department">Department</option>
                  <option value="ai_employee">AI Employee</option>
                  <option value="provider">Provider</option>
                  <option value="model">Model</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Scope ID</label>
                <input
                  type="text"
                  required
                  disabled={bScopeType === 'global'}
                  value={bScopeType === 'global' ? 'GLOBAL' : bScopeId}
                  onChange={e => setBScopeId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">Period</label>
                <select value={bPeriodType} onChange={e => setBPeriodType(e.target.value as 'daily' | 'monthly')} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <option value="daily">Daily</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Limit (USD)</label>
                <input type="number" step="0.01" min={0.01} value={bLimitUsd} onChange={e => setBLimitUsd(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Alert %</label>
                <input type="number" min={10} max={100} value={bWarnPct} onChange={e => setBWarnPct(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={bHardStop} onChange={e => setBHardStop(e.target.checked)} className="accent-indigo-600 rounded" />
                <span>Hard Stop at 100%</span>
              </label>
              <select value={bStatus} onChange={e => setBStatus(e.target.value as HacosBudget['status'])} className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="locked">Locked</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setBModalOpen(false)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={bSaving} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold flex items-center gap-1.5">
                {bSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Budget</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REQUEST BUDGET INCREASE MODAL */}
      {incBudget && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleRequestIncrease} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Request Tier 4 CEO Budget Increase</h4>
              <button type="button" onClick={() => setIncBudget(null)} className="text-slate-500"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Budget <strong>{incBudget.budget_code}</strong> current limit: <strong>${incBudget.limit_usd.toFixed(2)}</strong>
            </p>
            <div>
              <label className="block font-semibold mb-1">Requested New Limit (USD)</label>
              <input type="number" step="0.01" min={incBudget.limit_usd + 0.01} required value={incLimit} onChange={e => setIncLimit(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Business Justification</label>
              <textarea rows={3} required value={incReason} onChange={e => setIncReason(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setIncBudget(null)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={incSubmitting} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold flex items-center gap-1.5">
                {incSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Submit to CEO Queue</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RECONCILE ACTUAL COST MODAL */}
      {reconcileLog && canManageBudgets && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleReconcile} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Reconcile Actual Provider Cost</h4>
              <button type="button" onClick={() => setReconcileLog(null)} className="text-slate-500"><X className="w-4 h-4" /></button>
            </div>
            <p className="font-mono text-[11px] text-slate-500">Estimated Cost: ${reconcileLog.estimated_cost_usd.toFixed(6)}</p>
            <div>
              <label className="block font-semibold mb-1">Provider Invoice Actual (USD)</label>
              <input type="number" step="0.000001" min={0} required value={reconcileUsd} onChange={e => setReconcileUsd(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReconcileLog(null)} className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">Cancel</button>
              <button type="submit" disabled={reconciling} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5">
                {reconciling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Reconciled Cost</span>
              </button>
            </div>
          </form>
        </div>
      )}
      {/* CONFIRM PAUSE/LOCK ACTIVE BUDGET MODAL */}
      {confirmBudgetPause && editingBudget && (
        <div className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Set budget {editingBudget.budget_code} to {bStatus}?
                </h4>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                  Changing an active budget to {bStatus} affects hard-stop enforcement and spend tracking for {editingBudget.scope_type.toUpperCase()} {editingBudget.scope_id}.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={bSaving}
                onClick={() => setConfirmBudgetPause(false)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bSaving}
                onClick={executeSaveBudget}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold flex items-center gap-1.5"
              >
                {bSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm {bStatus}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
