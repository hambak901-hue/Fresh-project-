/**
 * @file src/pages/admin/hacos/HacosPerformanceResiliencePage.tsx
 * HACOS Phase V — Performance, Reliability & Resilience Console
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Gauge, Zap, Shield, Server, Play } from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { hasHacosPermission } from '../../../lib/hacos/permissions';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosResilienceOverviewResponse,
} from '../../../types/hacos';
import { HacosSummaryCards, type HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import {
  HacosAccessDeniedView,
  HacosEmptyState,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';

interface HacosPerformanceResiliencePageProps {
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  refreshSignal?: number;
}

export function HacosPerformanceResiliencePage({
  actor,
  capabilities,
  refreshSignal = 0,
}: HacosPerformanceResiliencePageProps) {
  const canView = capabilities.can_view_resilience ?? hasHacosPermission(actor, 'hacos.resilience.view');
  const canManage = capabilities.can_manage_resilience ?? hasHacosPermission(actor, 'hacos.resilience.manage');

  const [data, setData] = useState<HacosResilienceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [maxConcurrent, setMaxConcurrent] = useState('12');
  const [failThresh, setFailThresh] = useState('3');
  const [cooldownSec, setCooldownSec] = useState('30');
  const [degradeMode, setDegradeMode] = useState<'normal' | 'read_only_fallback' | 'shed_non_critical'>('normal');

  const [drillType, setDrillType] = useState<'circuit_breaker' | 'backpressure_shed' | 'graceful_degradation' | 'queue_recovery'>('circuit_breaker');
  const [drillComponent, setDrillComponent] = useState('ai_provider_gateway');

  const loadOverview = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getResilienceOverview();
      setData(res);
      setMaxConcurrent(String(res.policies.max_concurrent_jobs));
      setFailThresh(String(res.policies.failure_threshold));
      setCooldownSec(String(res.policies.cooldown_seconds));
      setDegradeMode(res.policies.graceful_degradation_mode);
    } catch (err: any) {
      setError(err?.message || 'Failed to load performance & resilience posture.');
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  if (!canView) {
    return (
      <HacosAccessDeniedView
        title="Performance & Resilience Restricted"
        message="You need hacos.resilience.view permission to view circuit breakers and performance benchmarks."
      />
    );
  }
  if (loading) {
    return <HacosLoadingState label="Loading circuit breakers, backpressure limits & latency telemetry..." />;
  }
  if (error || !data) {
    return <HacosErrorState message={error || 'Unable to load resilience overview.'} onRetry={loadOverview} />;
  }

  const summaryCards: HacosSummaryCardItem[] = [
    {
      id: 'res-cb',
      label: 'Open Circuit Breakers',
      value: `${data.summary.open_circuit_breakers} / ${data.summary.total_providers_monitored}`,
      helper: 'Provider isolation state',
      icon: Zap,
      tone: data.summary.open_circuit_breakers > 0 ? 'amber' : 'emerald',
    },
    {
      id: 'res-mode',
      label: 'Degradation Mode',
      value: data.summary.graceful_degradation_mode,
      helper: `Concurrency cap: ${data.summary.max_concurrent_jobs}`,
      icon: Shield,
      tone: data.summary.graceful_degradation_mode === 'normal' ? 'indigo' : 'amber',
    },
    {
      id: 'res-dlq',
      label: 'Open Dead Letters',
      value: data.summary.open_dead_letters,
      helper: `${data.summary.drills_executed} drills completed`,
      icon: Server,
      tone: data.summary.open_dead_letters > 0 ? 'amber' : 'default',
    },
    {
      id: 'res-mem',
      label: 'Runtime Memory (RSS)',
      value: `${data.summary.memory_usage_mb} MB`,
      helper: `${data.summary.benchmarks_recorded} benchmarks logged`,
      icon: Gauge,
      tone: 'emerald',
    },
  ];

  const handleSavePolicies = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusyKey('policies');
    try {
      await hacosApi.updateResiliencePolicies({
        max_concurrent_jobs: Number(maxConcurrent),
        failure_threshold: Number(failThresh),
        cooldown_seconds: Number(cooldownSec),
        graceful_degradation_mode: degradeMode,
      });
      setNotice('Resilience & backpressure policies updated.');
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to update policies.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCircuitTransition = async (providerId: string, nextState: 'closed' | 'open' | 'half_open') => {
    setNotice(null);
    setBusyKey(`cb-${providerId}`);
    try {
      await hacosApi.transitionCircuitBreaker(providerId, { target_state: nextState });
      setNotice(`Circuit breaker updated to ${nextState}.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to transition circuit breaker.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunDrill = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusyKey('drill');
    try {
      const res = await hacosApi.runResilienceDrill({
        drill_type: drillType,
        target_component: drillComponent,
        requests_total: 40,
        injected_fault_rate: 50,
      });
      setNotice(`Resilience drill ${res.drill.drill_code} completed cleanly (${res.drill.requests_shed} shed).`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to run drill.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <HacosSummaryCards items={summaryCards} />

      {data.policies.cpanel_shared_hosting_note && (
        <div className="p-3.5 rounded-xl bg-slate-900/5 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
          <Activity className="w-4 h-4 text-indigo-500 shrink-0" />
          <span>{data.policies.cpanel_shared_hosting_note}</span>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-700/40 text-xs text-emerald-800 dark:text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <HacosDataPanel
          title="Backpressure & Graceful Degradation Controls"
          description="Shared-hosting-safe bounded concurrency limits and failure thresholds."
        >
          {canManage ? (
            <form onSubmit={handleSavePolicies} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Max Concurrent Jobs</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxConcurrent}
                  onChange={(e) => setMaxConcurrent(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Circuit Failure Threshold</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={failThresh}
                  onChange={(e) => setFailThresh(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Cooldown Seconds</label>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={cooldownSec}
                  onChange={(e) => setCooldownSec(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Graceful Degradation Mode</label>
                <select
                  value={degradeMode}
                  onChange={(e) => setDegradeMode(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="normal">Normal</option>
                  <option value="read_only_fallback">Read-Only Fallback</option>
                  <option value="shed_non_critical">Shed Non-Critical</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button type="submit" disabled={busyKey === 'policies'} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold">
                  Save Resilience Policies
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-slate-500">Requires hacos.resilience.manage permission.</p>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="Execute Deterministic Resilience Drill" description="Verify load shedding, circuit isolation, and zero-crash recovery.">
          {canManage ? (
            <form onSubmit={handleRunDrill} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={drillType}
                  onChange={(e) => setDrillType(e.target.value as any)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="circuit_breaker">Circuit Breaker Drill</option>
                  <option value="backpressure_shed">Backpressure Load Shed</option>
                  <option value="graceful_degradation">Graceful Degradation</option>
                  <option value="queue_recovery">Queue Recovery Drill</option>
                </select>
                <input
                  type="text"
                  value={drillComponent}
                  onChange={(e) => setDrillComponent(e.target.value)}
                  placeholder="Target component"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  required
                />
              </div>
              <button type="submit" disabled={busyKey === 'drill'} className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold flex items-center gap-1.5">
                <Play className="w-3.5 h-3.5" />
                <span>Run Resilience Drill</span>
              </button>
            </form>
          ) : (
            <p className="text-xs text-slate-500">Requires hacos.resilience.manage permission.</p>
          )}
        </HacosDataPanel>
      </div>

      <HacosDataPanel title="Provider Circuit Breakers" description="Live circuit state across registered AI & outbound providers.">
        {data.circuit_breakers.length === 0 ? (
          <HacosEmptyState title="No Providers Registered" description="Circuit breaker monitors appear once providers are configured." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {data.circuit_breakers.map((cb) => (
              <div key={cb.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">{cb.name} ({cb.provider_code})</p>
                  <p className="text-slate-500 font-mono text-[11px]">
                    State: {cb.circuit_state} &bull; Failures: {cb.consecutive_failures} &bull; Latency: {cb.last_latency_ms}ms
                  </p>
                </div>
                {canManage && (
                  <div className="flex gap-1.5 shrink-0">
                    {cb.circuit_state !== 'closed' && (
                      <button
                        type="button"
                        onClick={() => handleCircuitTransition(cb.id, 'closed')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                      >
                        Reset
                      </button>
                    )}
                    {cb.circuit_state === 'closed' && (
                      <button
                        type="button"
                        onClick={() => handleCircuitTransition(cb.id, 'open')}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold"
                      >
                        Trip
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </HacosDataPanel>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <HacosDataPanel title="Recent Resilience Drills" description="Audit trail of fault-injection and load-shedding drills.">
          {data.drills.length === 0 ? (
            <HacosEmptyState title="No Drills Run Yet" description="Execute a resilience drill above to verify recovery." />
          ) : (
            <div className="space-y-2 text-xs">
              {data.drills.map((d) => (
                <div key={d.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{d.drill_code}: {d.drill_type}</span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600">
                      Shed {d.requests_shed}/{d.requests_total}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{d.notes}</p>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>

        <HacosDataPanel title="Measured Performance Benchmarks" description="Latency percentiles (p50/p95/p99) and throughput under concurrency.">
          {data.benchmarks.length === 0 ? (
            <HacosEmptyState title="No Benchmarks Logged" description="Run the Phase V test suite or post benchmark telemetry." />
          ) : (
            <div className="space-y-2 text-xs">
              {data.benchmarks.map((b) => (
                <div key={b.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{b.benchmark_code}: {b.workload_name}</span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-600">
                      {b.throughput_rps} req/s
                    </span>
                  </div>
                  <p className="text-slate-500 font-mono text-[11px]">
                    p50={b.p50_ms}ms | p95={b.p95_ms}ms | p99={b.p99_ms}ms | ok={b.success_count} | shed={b.shed_count}
                  </p>
                </div>
              ))}
            </div>
          )}
        </HacosDataPanel>
      </div>
    </div>
  );
}
