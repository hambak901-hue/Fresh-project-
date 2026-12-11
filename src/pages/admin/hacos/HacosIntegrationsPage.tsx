/**
 * @file src/pages/admin/hacos/HacosIntegrationsPage.tsx
 * Phase L — Read-Only Business Integration Adapters across 8 HambakTech Domains.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Plug,
  Camera,
  ShieldCheck,
  Send,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosIntegrationsOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosIntegrationsPageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal: number;
}

export function HacosIntegrationsPage({
  actor,
  capabilities,
  refreshSignal,
}: HacosIntegrationsPageProps) {
  const [data, setData] = useState<HacosIntegrationsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [propAdapter, setPropAdapter] = useState('telecom_vtu');
  const [propActionType, setPropActionType] = useState('recheck_fulfilment_queue');
  const [propTargetRef, setPropTargetRef] = useState('');
  const [propRationale, setPropRationale] = useState('');

  const canManage = Boolean(capabilities.can_manage_integrations ?? hasHacosPermission(actor, 'hacos.integrations.manage'));
  const canExecute = Boolean(capabilities.can_execute_integrations ?? hasHacosPermission(actor, 'hacos.integrations.execute'));

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getIntegrationsOverview();
      setData(res);
      if (res.adapters?.[0]) {
        setPropAdapter(prev => (res.adapters.some(a => a.adapter_key === prev) ? prev : res.adapters[0].adapter_key));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Business Integration Adapters.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleToggle = async (adapterKey: string, currentEnabled: boolean) => {
    setBusyKey(adapterKey);
    setFeedback(null);
    try {
      await hacosApi.toggleIntegrationAdapter(adapterKey, { is_enabled: !currentEnabled });
      setFeedback({ type: 'success', text: `Adapter ${adapterKey} ${!currentEnabled ? 'enabled' : 'paused'}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to toggle adapter.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCaptureSnapshot = async (adapterKey: string) => {
    setBusyKey(`snap_${adapterKey}`);
    setFeedback(null);
    try {
      await hacosApi.captureIntegrationSnapshot(adapterKey);
      setFeedback({ type: 'success', text: `Captured PII-masked read-only snapshot for ${adapterKey}.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to capture snapshot.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleProposeAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propRationale.trim()) return;
    setBusyKey('propose');
    setFeedback(null);
    try {
      const res = await hacosApi.proposeBusinessAction({
        adapter_key: propAdapter,
        action_type: propActionType.trim(),
        target_ref: propTargetRef.trim() || null,
        rationale: propRationale.trim(),
        approval_tier: 3,
      });
      setPropRationale('');
      setPropTargetRef('');
      setFeedback({ type: 'success', text: `Proposal ${res.proposal.proposal_code} queued for SHA-256 governance review.` });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Proposal rejected.' });
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading Business Integration Adapters..." />;
  if (error || !data) return <HacosErrorState message={error || 'Integrations overview unavailable.'} onRetry={loadOverview} />;

  const summary = data.summary;

  const cards: HacosSummaryCardItem[] = [
    { id: 'adapters', label: 'Domain Adapters', value: `${summary.enabled_adapters} / ${summary.adapters_count}`, helper: 'Read-only PII-masked views', icon: Plug, tone: 'indigo' },
    { id: 'snapshots', label: 'Captured Snapshots', value: summary.snapshots_count, helper: 'Live authoritative aggregates', icon: Camera, tone: 'default' },
    { id: 'proposals', label: 'Awaiting Approval', value: summary.awaiting_approval_proposals, helper: 'Tier 3/4 SHA-256 action queue', icon: Send, tone: summary.awaiting_approval_proposals > 0 ? 'amber' : 'default' },
    { id: 'ledger', label: 'Zero Duplicate Ledger', value: summary.zero_duplicate_ledgers ? 'Enforced' : 'Alert', helper: 'Authoritative tables only', icon: ShieldCheck, tone: summary.zero_duplicate_ledgers ? 'emerald' : 'amber' },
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

      <HacosDataPanel
        title="8 Canonical Read-Only Business Domain Adapters"
        description="Adapters expose aggregate operational telemetry without creating duplicate wallets or transaction ledgers."
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {data.adapters.map(adp => {
            const enabled = Boolean(adp.is_enabled);
            return (
              <div key={adp.adapter_key} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">{adp.department_code}</span>
                    <HacosStatusBadge label={enabled ? 'Active' : 'Paused'} tone={enabled ? 'emerald' : 'amber'} />
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{adp.domain_name}</p>
                  <p className="text-[11px] font-mono text-slate-500 truncate">
                    {adp.source_table} · Masked Read-Only
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!enabled || busyKey === `snap_${adp.adapter_key}`}
                    onClick={() => handleCaptureSnapshot(adp.adapter_key)}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Capture</span>
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      disabled={busyKey === adp.adapter_key}
                      onClick={() => handleToggle(adp.adapter_key, enabled)}
                      aria-label={`Toggle ${adp.adapter_key}`}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500"
                    >
                      {enabled ? <ToggleRight className="w-4 h-4 text-emerald-600" /> : <ToggleLeft className="w-4 h-4 text-slate-400" />}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </HacosDataPanel>

      {canExecute && (
        <HacosDataPanel
          title="Propose Governed Operational Action (Tier 3/4 Approval)"
          description="Direct wallet writes, credits, debits, and refunds are permanently blocked."
        >
          <form onSubmit={handleProposeAction} className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select
              value={propAdapter}
              onChange={e => setPropAdapter(e.target.value)}
              aria-label="Adapter domain"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              {data.adapters.map(a => (
                <option key={a.adapter_key} value={a.adapter_key}>{a.adapter_key} ({a.department_code})</option>
              ))}
            </select>
            <input
              type="text"
              value={propActionType}
              onChange={e => setPropActionType(e.target.value)}
              placeholder="Action key (e.g. recheck_queue)"
              required
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={propTargetRef}
              onChange={e => setPropTargetRef(e.target.value)}
              placeholder="Target record ref (optional)"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={propRationale}
                onChange={e => setPropRationale(e.target.value)}
                placeholder="Governance rationale"
                required
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={busyKey === 'propose'}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap"
              >
                Propose
              </button>
            </div>
          </form>
        </HacosDataPanel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel title="Recent Masked Domain Snapshots" description="Live read-only telemetry with masked entity identifiers.">
          {data.snapshots.length === 0 ? (
            <HacosEmptyState title="No snapshots captured yet" description="Click Capture on any active adapter card above to inspect domain telemetry." />
          ) : (
            <div className="space-y-2.5">
              {data.snapshots.slice(0, 8).map(snap => {
                const metrics = snap.summary_metrics || (snap.summary_metrics_json ? JSON.parse(snap.summary_metrics_json) : {});
                return (
                  <div key={snap.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{snap.adapter_key}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">{snap.captured_at}</span>
                    </div>
                    <p className="text-[11px] font-mono text-slate-700 dark:text-slate-300 break-words">
                      {JSON.stringify(metrics)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="Approval-Gated Action Proposals" description="Tracked against immutable SHA-256 governance approval payloads.">
          {data.proposals.length === 0 ? (
            <HacosEmptyState title="No proposals submitted" description="Submitted domain proposals appear here with linked approval IDs." />
          ) : (
            <div className="space-y-2.5">
              {data.proposals.map(p => (
                <div key={p.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">{p.proposal_code} · Tier {p.approval_tier}</span>
                    <HacosStatusBadge label={p.status.replace(/_/g, ' ')} tone={p.status === 'approved' ? 'emerald' : p.status === 'blocked' ? 'red' : 'amber'} />
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{p.action_type} ({p.adapter_key}) — {p.rationale}</p>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>
    </div>
  );
}
