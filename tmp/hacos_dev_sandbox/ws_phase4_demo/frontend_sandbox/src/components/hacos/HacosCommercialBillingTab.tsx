/**
 * @file src/components/hacos/HacosCommercialBillingTab.tsx
 * HACOS Phase S — Billing, Usage Rating, Subscriptions, Invoices & Authoritative Wallet Reconciliation.
 * Zero competing wallet/ledger: reconciles directly against authoritative `transactions` & `wallet_ledger`.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FileText, Plus, Receipt, RefreshCw, Scale, ShieldAlert } from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import type {
  HacosCommercialBillingOverviewResponse,
  HacosCustomerApiAccount,
} from '../../types/hacos';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from './HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from './HacosStateViews';

interface HacosCommercialBillingTabProps {
  canManage: boolean;
  apiAccounts: HacosCustomerApiAccount[];
  refreshSignal: number;
  onNotice: (notice: { type: 'success' | 'error'; text: string } | null) => void;
}

function fmtNgn(val: number | null | undefined): string {
  return `₦${Number(val || 0).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function statusTone(status: string): HacosBadgeTone {
  switch (status) {
    case 'active':
    case 'paid':
    case 'reconciled':
      return 'emerald';
    case 'paused':
    case 'draft':
    case 'unbilled':
    case 'invoiced':
    case 'sandbox_exempt':
      return 'amber';
    case 'variance_flagged':
    case 'void':
    case 'cancelled':
    case 'expired':
      return 'red';
    default:
      return 'slate';
  }
}

export function HacosCommercialBillingTab({
  canManage,
  apiAccounts,
  refreshSignal,
  onNotice,
}: HacosCommercialBillingTabProps) {
  const [data, setData] = useState<HacosCommercialBillingOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const currentPeriod = new Date().toISOString().slice(0, 7);

  const [planForm, setPlanForm] = useState({
    plan_code: '',
    plan_name: '',
    billing_cycle: 'monthly' as 'monthly' | 'quarterly' | 'annual' | 'payg',
    base_fee_ngn: '0',
    included_requests: '0',
    overage_unit_ngn: '25',
    default_discount_pct: '0',
    rpm_limit: '30',
    status: 'paused' as 'draft' | 'active' | 'paused' | 'archived',
  });

  const [subForm, setSubForm] = useState({
    api_account_id: apiAccounts[0]?.id || '',
    plan_id: '',
    period_key: currentPeriod,
    custom_discount_pct: '',
  });

  const [usageForm, setUsageForm] = useState({
    api_account_id: apiAccounts[0]?.id || '',
    source_request_id: '',
    service_code: 'PUB-AIRTIME',
    period_key: currentPeriod,
    units_consumed: '1',
    billing_mode: 'statement_only' as 'sandbox_dry_run' | 'statement_only' | 'live_wallet',
    external_provider_cost_ngn: '10',
    internal_operational_cost_ngn: '2.5',
    unit_list_price_ngn: '25',
  });

  const [invoiceForm, setInvoiceForm] = useState({
    api_account_id: apiAccounts[0]?.id || '',
    period_key: currentPeriod,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getCommercialBillingOverview();
      setData(res);
      if (res.plans.length > 0 && !subForm.plan_id) {
        setSubForm(prev => ({ ...prev, plan_id: res.plans[0].id }));
      }
      if (apiAccounts.length > 0) {
        setSubForm(prev => (prev.api_account_id ? prev : { ...prev, api_account_id: apiAccounts[0].id }));
        setUsageForm(prev => (prev.api_account_id ? prev : { ...prev, api_account_id: apiAccounts[0].id }));
        setInvoiceForm(prev => (prev.api_account_id ? prev : { ...prev, api_account_id: apiAccounts[0].id }));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load commercial billing overview.');
    } finally {
      setLoading(false);
    }
  }, [apiAccounts, subForm.plan_id]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshSignal]);

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('plan');
    onNotice(null);
    try {
      await hacosApi.saveCommercialPlan({
        plan_code: planForm.plan_code.trim().toUpperCase(),
        plan_name: planForm.plan_name.trim(),
        billing_cycle: planForm.billing_cycle,
        base_fee_ngn: Number(planForm.base_fee_ngn) || 0,
        included_requests: Number(planForm.included_requests) || 0,
        overage_unit_ngn: Number(planForm.overage_unit_ngn) || 25,
        default_discount_pct: Number(planForm.default_discount_pct) || 0,
        rpm_limit: Number(planForm.rpm_limit) || 30,
        status: planForm.status,
      });
      setPlanForm(prev => ({ ...prev, plan_code: '', plan_name: '' }));
      onNotice({ type: 'success', text: 'Commercial plan saved.' });
      await loadData();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to save commercial plan.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAssignSub = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('sub');
    onNotice(null);
    try {
      await hacosApi.assignCommercialSubscription({
        api_account_id: subForm.api_account_id,
        plan_id: subForm.plan_id,
        period_key: subForm.period_key,
        custom_discount_pct: subForm.custom_discount_pct !== '' ? Number(subForm.custom_discount_pct) : undefined,
      });
      onNotice({ type: 'success', text: 'Subscription assigned to customer API account.' });
      await loadData();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to assign subscription.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRecordUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('usage');
    onNotice(null);
    try {
      const reqId = usageForm.source_request_id.trim() || `req_${Date.now()}`;
      const res = await hacosApi.recordCommercialBillingUsage({
        api_account_id: usageForm.api_account_id,
        source_request_id: reqId,
        service_code: usageForm.service_code.trim().toUpperCase(),
        period_key: usageForm.period_key,
        units_consumed: Number(usageForm.units_consumed) || 1,
        billing_mode: usageForm.billing_mode,
        external_provider_cost_ngn: Number(usageForm.external_provider_cost_ngn) || 0,
        internal_operational_cost_ngn: Number(usageForm.internal_operational_cost_ngn) || 0,
        unit_list_price_ngn: Number(usageForm.unit_list_price_ngn) || 0,
      });
      setUsageForm(prev => ({ ...prev, source_request_id: '' }));
      onNotice({
        type: 'success',
        text: `Usage rated (${res.usage_record.billing_mode}): net ${fmtNgn(res.usage_record.net_billable_ngn)}, margin ${fmtNgn(res.usage_record.gross_margin_ngn)}${res.idempotent_replay ? ' [Idempotent Replay]' : ''}.`,
      });
      await loadData();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Usage rating rejected.' });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('invoice');
    onNotice(null);
    try {
      const res = await hacosApi.generateCommercialInvoice({
        api_account_id: invoiceForm.api_account_id,
        period_key: invoiceForm.period_key,
      });
      onNotice({
        type: 'success',
        text: `Invoice ${res.invoice.invoice_number} generated (${res.usage_records_linked} usage record(s) linked, net ${fmtNgn(res.invoice.net_total_ngn)}).`,
      });
      await loadData();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to generate invoice statement.' });
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) {
    return <HacosLoadingState label="Loading commercial billing, plans & wallet reconciliation..." />;
  }

  if (error || !data) {
    return <HacosErrorState message={error || 'Commercial billing data unavailable.'} onRetry={loadData} />;
  }

  const recon = data.reconciliation;

  return (
    <div className="space-y-5">
      {/* Fail-Closed Gate & Reconciliation Posture */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-500" />
              Live Wallet Billing Safety Gate
            </span>
            <HacosStatusBadge
              label={data.gate_status.live_wallet_billing_enabled ? 'LIVE DEBIT OPEN' : 'FAIL-CLOSED (LOCKED)'}
              tone={data.gate_status.live_wallet_billing_enabled ? 'emerald' : 'amber'}
            />
          </div>
          <p className="text-slate-600 dark:text-slate-400">
            Authoritative financial source of truth remains the existing HambakTech wallet and ledger. Live debit calls return <code className="font-mono">403 LIVE_WALLET_BILLING_DISABLED</code> until enabled under the CEO Commercialization Gate.
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Scale className="w-4 h-4 text-indigo-500" />
              Authoritative Wallet Reconciliation
            </span>
            <HacosStatusBadge
              label={recon.balanced ? 'BALANCED · ZERO DUPLICATE LEDGERS' : `VARIANCE ${fmtNgn(recon.variance_ngn)}`}
              tone={recon.balanced ? 'emerald' : 'red'}
            />
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1 tabular-nums">
            <div>
              <p className="text-slate-500">Live Rated Usage</p>
              <p className="font-bold text-slate-900 dark:text-white">{fmtNgn(recon.live_rated_usage_ngn)}</p>
            </div>
            <div>
              <p className="text-slate-500">Wallet Debits</p>
              <p className="font-bold text-slate-900 dark:text-white">{fmtNgn(recon.authoritative_wallet_debits_ngn)}</p>
            </div>
            <div>
              <p className="text-slate-500">Variance</p>
              <p className="font-bold text-slate-900 dark:text-white">{fmtNgn(recon.variance_ngn)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* 5-Part Cost, Revenue & Margin Separation Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-slate-500">Net Billable Revenue</p>
          <p className="text-base font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {fmtNgn(data.summary.net_billable_revenue_ngn)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-slate-500">External Provider Cost</p>
          <p className="text-base font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {fmtNgn(data.summary.external_provider_cost_ngn)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-slate-500">Internal Ops Cost</p>
          <p className="text-base font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {fmtNgn(data.summary.internal_operational_cost_ngn)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-slate-500">Discounts / Allowances</p>
          <p className="text-base font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {fmtNgn(data.summary.discounts_total_ngn)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-slate-500">Gross Margin</p>
          <p className="text-base font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
            {fmtNgn(data.summary.gross_margin_ngn)}
          </p>
        </div>
      </div>

      {/* Commercial Plans */}
      <HacosDataPanel
        title={`Commercial API Plans (${data.plans.length})`}
        description="Baseline plans ship paused until commercial and CEO approval gates pass."
        actions={
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Plan</th>
                  <th className="py-2 pr-3 font-semibold">Cycle</th>
                  <th className="py-2 pr-3 font-semibold">Base Fee</th>
                  <th className="py-2 pr-3 font-semibold">Allowance</th>
                  <th className="py-2 pr-3 font-semibold">Overage / Discount</th>
                  <th className="py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.plans.map(plan => (
                  <tr key={plan.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{plan.plan_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{plan.plan_code} · {plan.rpm_limit} rpm</div>
                    </td>
                    <td className="py-2.5 pr-3 uppercase font-mono">{plan.billing_cycle}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{fmtNgn(plan.base_fee_ngn)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{Number(plan.included_requests).toLocaleString()} req</td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      {fmtNgn(plan.overage_unit_ngn)} · {plan.default_discount_pct}% off
                    </td>
                    <td className="py-2.5">
                      <HacosStatusBadge label={plan.status} tone={statusTone(plan.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canManage && (
            <form onSubmit={handleSavePlan} className="grid grid-cols-2 md:grid-cols-4 gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
              <input
                type="text"
                required
                placeholder="PLAN_CODE"
                value={planForm.plan_code}
                onChange={e => setPlanForm(p => ({ ...p, plan_code: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <input
                type="text"
                required
                placeholder="Plan Name"
                value={planForm.plan_name}
                onChange={e => setPlanForm(p => ({ ...p, plan_name: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder="Base Fee (NGN)"
                value={planForm.base_fee_ngn}
                onChange={e => setPlanForm(p => ({ ...p, base_fee_ngn: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="number"
                min={0}
                placeholder="Included Requests"
                value={planForm.included_requests}
                onChange={e => setPlanForm(p => ({ ...p, included_requests: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={planForm.billing_cycle}
                onChange={e => setPlanForm(p => ({ ...p, billing_cycle: e.target.value as any }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="monthly">monthly</option>
                <option value="quarterly">quarterly</option>
                <option value="annual">annual</option>
                <option value="payg">payg</option>
              </select>
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder="Overage (NGN)"
                value={planForm.overage_unit_ngn}
                onChange={e => setPlanForm(p => ({ ...p, overage_unit_ngn: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={planForm.status}
                onChange={e => setPlanForm(p => ({ ...p, status: e.target.value as any }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="paused">paused (safe default)</option>
                <option value="draft">draft</option>
                <option value="active">active</option>
              </select>
              <button
                type="submit"
                disabled={busy === 'plan'}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Plan
              </button>
            </form>
          )}
        </div>
      </HacosDataPanel>

      {/* Subscriptions & Usage Rating Tester */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <HacosDataPanel
          title={`Account Subscriptions (${data.subscriptions.length})`}
          description="Monthly plan allowance snapshots per customer API account."
        >
          <div className="space-y-3 text-xs">
            {canManage && apiAccounts.length > 0 && (
              <form onSubmit={handleAssignSub} className="grid grid-cols-2 gap-2">
                <select
                  value={subForm.api_account_id}
                  onChange={e => setSubForm(p => ({ ...p, api_account_id: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {apiAccounts.map(a => (
                    <option key={a.id} value={a.id}>{a.account_code}</option>
                  ))}
                </select>
                <select
                  value={subForm.plan_id}
                  onChange={e => setSubForm(p => ({ ...p, plan_id: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {data.plans.map(pl => (
                    <option key={pl.id} value={pl.id}>{pl.plan_code}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={subForm.period_key}
                  onChange={e => setSubForm(p => ({ ...p, period_key: e.target.value }))}
                  placeholder="YYYY-MM"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
                <button
                  type="submit"
                  disabled={busy === 'sub'}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white font-semibold disabled:opacity-50"
                >
                  Assign Subscription
                </button>
              </form>
            )}
            {data.subscriptions.length === 0 ? (
              <HacosEmptyState title="No Active Subscriptions" description="Assign a plan to an API account to track monthly allowances." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 pr-2">Account / Plan</th>
                      <th className="py-1.5 pr-2">Period</th>
                      <th className="py-1.5 pr-2">Usage / Allowance</th>
                      <th className="py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.subscriptions.map(s => (
                      <tr key={s.id}>
                        <td className="py-2 pr-2 font-mono">{s.plan_code} · {s.api_account_id.slice(0, 10)}</td>
                        <td className="py-2 pr-2 font-mono">{s.period_key}</td>
                        <td className="py-2 pr-2 tabular-nums">
                          {s.requests_consumed} / {s.included_requests_snapshot} (over: {s.overage_requests})
                        </td>
                        <td className="py-2"><HacosStatusBadge label={s.status} tone={statusTone(s.status)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </HacosDataPanel>

        <HacosDataPanel
          title={`Usage Rating Tester (${data.usage_records.length} recorded)`}
          description="Idempotent 5-part cost/revenue/margin rating. live_wallet fails closed while gate is locked."
        >
          <div className="space-y-3 text-xs">
            {canManage && apiAccounts.length > 0 && (
              <form onSubmit={handleRecordUsage} className="grid grid-cols-2 md:grid-cols-3 gap-2">
                <select
                  value={usageForm.api_account_id}
                  onChange={e => setUsageForm(p => ({ ...p, api_account_id: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {apiAccounts.map(a => (
                    <option key={a.id} value={a.id}>{a.account_code}</option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Request ID (idempotent)"
                  value={usageForm.source_request_id}
                  onChange={e => setUsageForm(p => ({ ...p, source_request_id: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
                <select
                  value={usageForm.billing_mode}
                  onChange={e => setUsageForm(p => ({ ...p, billing_mode: e.target.value as any }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="statement_only">statement_only</option>
                  <option value="sandbox_dry_run">sandbox_dry_run</option>
                  <option value="live_wallet">live_wallet (gated)</option>
                </select>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="List Price (NGN)"
                  value={usageForm.unit_list_price_ngn}
                  onChange={e => setUsageForm(p => ({ ...p, unit_list_price_ngn: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder="Provider Cost (NGN)"
                  value={usageForm.external_provider_cost_ngn}
                  onChange={e => setUsageForm(p => ({ ...p, external_provider_cost_ngn: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={busy === 'usage'}
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  Rate Usage
                </button>
              </form>
            )}
            {data.usage_records.length === 0 ? (
              <HacosEmptyState title="No Rated Usage Yet" description="Rated API usage rows appear here with full cost and margin separation." />
            ) : (
              <div className="overflow-x-auto max-h-56">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 pr-2">Request / Mode</th>
                      <th className="py-1.5 pr-2">Net / Margin</th>
                      <th className="py-1.5">Recon</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.usage_records.slice(0, 15).map(u => (
                      <tr key={u.id}>
                        <td className="py-2 pr-2 font-mono">
                          <div>{u.source_request_id}</div>
                          <div className="text-[10px] text-slate-500">{u.service_code} · {u.billing_mode}</div>
                        </td>
                        <td className="py-2 pr-2 tabular-nums">
                          {fmtNgn(u.net_billable_ngn)} / <span className="text-emerald-600">{fmtNgn(u.gross_margin_ngn)}</span>
                        </td>
                        <td className="py-2"><HacosStatusBadge label={u.reconciliation_status} tone={statusTone(u.reconciliation_status)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </HacosDataPanel>
      </div>

      {/* Invoices & Monthly Statements */}
      <HacosDataPanel
        title={`Invoices & Billing Statements (${data.invoices.length})`}
        description="Draft statements link rated unbilled usage records and authoritative wallet settlement references."
        actions={
          canManage && apiAccounts.length > 0 ? (
            <form onSubmit={handleGenerateInvoice} className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={invoiceForm.api_account_id}
                onChange={e => setInvoiceForm(p => ({ ...p, api_account_id: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {apiAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.account_code}</option>
                ))}
              </select>
              <input
                type="text"
                value={invoiceForm.period_key}
                onChange={e => setInvoiceForm(p => ({ ...p, period_key: e.target.value }))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono w-28"
              />
              <button
                type="submit"
                disabled={busy === 'invoice'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white font-semibold disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                Generate Statement
              </button>
            </form>
          ) : undefined
        }
      >
        {data.invoices.length === 0 ? (
          <HacosEmptyState
            title="No Invoices Generated"
            description="Generate a draft statement for an API account to group unbilled usage records."
          />
        ) : (
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Invoice #</th>
                  <th className="py-2 pr-3 font-semibold">Period</th>
                  <th className="py-2 pr-3 font-semibold">Base / Usage / Disc</th>
                  <th className="py-2 pr-3 font-semibold">Net Total</th>
                  <th className="py-2 pr-3 font-semibold">Margin</th>
                  <th className="py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.invoices.map(inv => (
                  <tr key={inv.id}>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 dark:text-white">{inv.invoice_number}</td>
                    <td className="py-2.5 pr-3 font-mono">{inv.period_key}</td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      {fmtNgn(inv.base_fee_ngn)} / {fmtNgn(inv.usage_subtotal_ngn)} / -{fmtNgn(inv.discount_total_ngn)}
                    </td>
                    <td className="py-2.5 pr-3 font-bold tabular-nums">{fmtNgn(inv.net_total_ngn)}</td>
                    <td className="py-2.5 pr-3 text-emerald-700 dark:text-emerald-400 tabular-nums">{fmtNgn(inv.gross_margin_ngn)}</td>
                    <td className="py-2.5"><HacosStatusBadge label={inv.status} tone={statusTone(inv.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 text-[11px] text-slate-500">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
          <span>Source of truth: {recon.authoritative_source}</span>
        </div>
      </HacosDataPanel>
    </div>
  );
}

export default HacosCommercialBillingTab;
