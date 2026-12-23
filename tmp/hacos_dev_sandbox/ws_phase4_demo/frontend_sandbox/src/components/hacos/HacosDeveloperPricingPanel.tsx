/**
 * @file src/components/hacos/HacosDeveloperPricingPanel.tsx
 * Separate Developer API Pricing panel (distinct from retail customer pricing).
 * Preserves loss-protected plans (including the 7 Ulamadata plans) blocked for CEO review.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge } from './HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from './HacosStateViews';

interface Props {
  isPrimaryCeo: boolean;
  refreshSignal: number;
  onNotice: (n: { type: 'success' | 'error'; text: string }) => void;
}

export function HacosDeveloperPricingPanel({ isPrimaryCeo, refreshSignal, onNotice }: Props) {
  const [rows, setRows] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { unit: string; fee: string }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getDeveloperPricing();
      const list = res.pricing || [];
      setRows(list);
      setSummary(res.summary || null);
      const map: Record<string, { unit: string; fee: string }> = {};
      for (const r of list) {
        map[r.id] = {
          unit: String(r.developer_unit_price_ngn ?? 0),
          fee: String(r.developer_fee_ngn ?? 0),
        };
      }
      setDrafts(map);
    } catch (err: any) {
      setError(err?.message || 'Unable to load developer API pricing.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshSignal]);

  const handleSave = async (row: any, approve: boolean) => {
    setBusyId(row.id);
    try {
      const draft = drafts[row.id] || { unit: String(row.developer_unit_price_ngn), fee: String(row.developer_fee_ngn) };
      await hacosApi.updateDeveloperPricing(row.id, {
        developer_unit_price_ngn: Number(draft.unit),
        developer_fee_ngn: Number(draft.fee),
        ceo_approved: approve,
        status: approve ? 'approved' : undefined,
      });
      onNotice({ type: 'success', text: approve ? `Approved developer rate for ${row.service_key}.` : `Updated draft developer rate for ${row.service_key}.` });
      await load();
    } catch (err: any) {
      onNotice({ type: 'error', text: err?.message || 'Failed to save developer pricing.' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <HacosDataPanel
      title="Separate Developer API Pricing"
      description="Isolated from retail customer pricing. Loss-protected plans (below wholesale cost) remain blocked until CEO sets profitable rates."
      actions={
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      }
    >
      {summary && (
        <div className="mb-4 flex flex-wrap items-center gap-3 text-xs">
          <HacosStatusBadge label={`${summary.total} Total`} tone="slate" />
          <HacosStatusBadge label={`${summary.approved_count} Approved`} tone="emerald" />
          <HacosStatusBadge label={`${summary.pending_review_count} Pending Review`} tone="indigo" />
          <HacosStatusBadge label={`${summary.loss_protected_count} Loss-Protected`} tone={summary.loss_protected_count > 0 ? 'amber' : 'emerald'} />
        </div>
      )}

      {loading ? (
        <HacosLoadingState label="Loading developer API pricing table..." />
      ) : error ? (
        <HacosErrorState message={error} onRetry={load} />
      ) : rows.length === 0 ? (
        <HacosEmptyState title="No developer pricing rows synced yet" description="Tariffs sync read-only from commercial services, data plans, and cable packages." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3 font-medium">Service</th>
                <th className="py-2 pr-3 font-medium text-right">Wholesale</th>
                <th className="py-2 pr-3 font-medium text-right">Retail (Untouched)</th>
                <th className="py-2 pr-3 font-medium text-right">Dev Price (₦)</th>
                <th className="py-2 pr-3 font-medium text-right">Dev Fee (₦)</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 text-right font-medium">CEO Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {rows.slice(0, 40).map((r) => {
                const draft = drafts[r.id] || { unit: '0', fee: '0' };
                const totalDev = Number(draft.unit || 0) + Number(draft.fee || 0);
                const wholesale = Number(r.wholesale_cost_ngn || 0);
                const belowCost = wholesale > 0 && totalDev < wholesale;
                return (
                  <tr key={r.id} className={r.loss_protected ? 'bg-amber-50/40 dark:bg-amber-950/10' : ''}>
                    <td className="py-2 pr-3">
                      <div className="font-mono text-[10px] text-slate-500">{r.service_domain} · {r.service_key}</div>
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[210px]">{r.service_name}</div>
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums">₦{wholesale.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-500">₦{Number(r.retail_price_ngn || 0).toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!isPrimaryCeo}
                        value={draft.unit}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [r.id]: { ...draft, unit: e.target.value } }))}
                        className="w-24 px-2 py-1 text-right font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="py-2 pr-3 text-right">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!isPrimaryCeo}
                        value={draft.fee}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [r.id]: { ...draft, fee: e.target.value } }))}
                        className="w-20 px-2 py-1 text-right font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {r.loss_protected ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          <ShieldAlert className="w-3 h-3" /> Loss-Protected
                        </span>
                      ) : r.ceo_approved && r.status === 'approved' ? (
                        <HacosStatusBadge label="Approved" tone="emerald" />
                      ) : (
                        <HacosStatusBadge label={String(r.status).replace(/_/g, ' ')} tone="indigo" />
                      )}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      {isPrimaryCeo ? (
                        <button
                          type="button"
                          disabled={busyId === r.id || belowCost}
                          title={belowCost ? 'Total developer price cannot be below wholesale cost' : 'Approve developer rate'}
                          onClick={() => handleSave(r, true)}
                          className="px-2.5 py-1 text-[11px] font-medium rounded bg-slate-900 dark:bg-indigo-600 text-white hover:bg-slate-800 disabled:opacity-40"
                        >
                          {busyId === r.id ? 'Saving...' : belowCost ? 'Below Cost' : 'Approve'}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                          <Lock className="w-3 h-3" /> CEO Only
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </HacosDataPanel>
  );
}

export default HacosDeveloperPricingPanel;
