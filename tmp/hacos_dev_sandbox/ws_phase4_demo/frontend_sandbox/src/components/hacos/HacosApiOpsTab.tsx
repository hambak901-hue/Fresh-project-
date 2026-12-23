/**
 * @file src/components/hacos/HacosApiOpsTab.tsx
 * HOCOS Phase 5 Addition — AI-Operated API Management & Error Resolution Dashboard.
 * Integrated directly into the existing Command Centre (`HacosCommandCentrePage`).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Lock,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Webhook,
  Wrench,
  X,
} from 'lucide-react';
import { hacosApi } from '../../lib/hacos/api';
import { HacosDataPanel } from './HacosDataPanel';
import { HacosStatusBadge, type HacosBadgeTone } from './HacosStatusBadge';
import { HacosEmptyState, HacosErrorState, HacosLoadingState } from './HacosStateViews';

interface HacosApiOpsTabProps {
  canManage: boolean;
  refreshSignal: number;
}

function severityTone(sev: string): HacosBadgeTone {
  if (sev === 'critical') return 'red';
  if (sev === 'high') return 'amber';
  if (sev === 'medium') return 'indigo';
  return 'slate';
}

function incidentStatusTone(st: string): HacosBadgeTone {
  if (['resolved', 'closed'].includes(st)) return 'emerald';
  if (['awaiting_approval', 'blocked'].includes(st)) return 'amber';
  if (['open', 'investigating', 'repairing', 'verifying'].includes(st)) return 'indigo';
  return 'slate';
}

export function HacosApiOpsTab({ canManage, refreshSignal }: HacosApiOpsTabProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [repairBusyId, setRepairBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getApiOpsOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load AI API Operations overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  const handleScan = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const res = await hacosApi.runApiOpsScan();
      setNotice({
        type: 'success',
        text: `Automated error scan finished. ${res.incidents_detected_or_updated ?? 0} incident(s) detected or refreshed.`,
      });
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Automated scan failed.' });
    } finally {
      setScanning(false);
    }
  };

  const openIncident = async (id: string) => {
    setDetailLoading(true);
    setNotice(null);
    try {
      const res = await hacosApi.getApiOpsIncident(id);
      setSelectedIncident(res.incident);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load incident timeline.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRepair = async (inc: any) => {
    setRepairBusyId(inc.id);
    setNotice(null);
    try {
      const res = await hacosApi.executeApiOpsRepair(inc.id);
      if (res.blocked) {
        setNotice({
          type: 'warning',
          text: res.message || 'Blocked pending mandatory CEO approval.',
        });
      } else if (res.ok) {
        setNotice({ type: 'success', text: res.message || 'Controlled repair verified and resolved.' });
      } else {
        setNotice({ type: 'error', text: res.message || 'Repair did not complete.' });
      }
      if (res.incident) setSelectedIncident(res.incident);
      await loadOverview();
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Repair execution failed.' });
    } finally {
      setRepairBusyId(null);
    }
  };

  if (loading) return <HacosLoadingState label="Loading AI API Operations telemetry..." />;
  if (error) return <HacosErrorState message={error} onRetry={loadOverview} />;
  if (!data) return null;

  const req = data.requests_24h || {};
  const counts = data.incident_counts || {};
  const wh = data.webhook_stats || {};
  const pricing = data.pricing_summary || {};
  const operator = data.assigned_ai_operator || {};
  const gate = data.gate_status || {};

  return (
    <div className="space-y-5">
      {/* Header strip + AI Operator Governance */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 shrink-0">
            <Bot className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {operator.display_name || 'MR CRIS (Developer AI)'}
              </h3>
              <HacosStatusBadge label={operator.employee_code || 'AIDEV'} tone="indigo" />
              <HacosStatusBadge label="Login Blocked" tone="emerald" />
              <HacosStatusBadge label="No Self-Approval" tone="amber" />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Monitors API health, detects anomalies, and executes only low-risk repairs (OpenAPI resync, safe webhook retry). Code changes, pricing, routing, auth policies, and wallet mutations remain CEO-gated.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadOverview}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          {canManage && (
            <button
              type="button"
              onClick={handleScan}
              disabled={scanning}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-indigo-600 text-white hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-50 whitespace-nowrap"
            >
              <ScanSearch className="w-3.5 h-3.5" />
              {scanning ? 'Scanning...' : 'Scan Now'}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
              : notice.type === 'warning'
              ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          { label: 'Public Endpoints', value: data.exposed_endpoints_count ?? 0, sub: 'Zero Runware resale', tone: 'text-slate-900 dark:text-slate-100' },
          { label: 'Availability (24h)', value: `${Number(req.availability_pct ?? 100).toFixed(1)}%`, sub: `${req.total ?? 0} total reqs`, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Error Rate (24h)', value: `${Number(req.error_rate_pct ?? 0).toFixed(1)}%`, sub: `${req.failed ?? 0} failed · ${req.blocked ?? 0} blocked`, tone: (req.failed ?? 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100' },
          { label: 'Active Incidents', value: counts.active_unresolved ?? 0, sub: `${counts.auto_repair_eligible ?? 0} auto-repairable`, tone: (counts.active_unresolved ?? 0) > 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-900 dark:text-slate-100' },
          { label: 'Awaiting CEO Gate', value: counts.awaiting_ceo_approval ?? 0, sub: 'Restricted repairs', tone: (counts.awaiting_ceo_approval ?? 0) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100' },
          { label: 'Loss-Protected Plans', value: pricing.loss_protected_count ?? 0, sub: `${pricing.discrepancy_count ?? 0} below cost`, tone: (pricing.loss_protected_count ?? 0) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{kpi.label}</div>
            <div className={`mt-1 text-xl font-semibold tabular-nums ${kpi.tone}`}>{kpi.value}</div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2">
          <HacosDataPanel
            title="Detected & Reported API Incidents"
            description="Automated scans, webhook failures, pricing safeguards, and tenant-isolated developer support reports."
          >
            {(!data.incidents || data.incidents.length === 0) ? (
              <HacosEmptyState
                title="No API incidents recorded"
                description="Run an automated scan to verify endpoint completeness, webhook deliveries, circuits, and pricing margins."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3 font-medium">Incident</th>
                      <th className="py-2 pr-3 font-medium">Severity</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 pr-3 font-medium">Policy</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {data.incidents.map((inc: any) => {
                      const resolved = ['resolved', 'closed'].includes(inc.status);
                      const isLow = inc.repair_classification === 'low_risk_auto_eligible' && !inc.requires_ceo_approval;
                      return (
                        <tr key={inc.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 pr-3 max-w-[260px]">
                            <button
                              type="button"
                              onClick={() => openIncident(inc.id)}
                              className="text-left group"
                            >
                              <div className="font-mono text-[10px] text-slate-500">{inc.incident_code} · {inc.assigned_to_code}</div>
                              <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 truncate">
                                {inc.title}
                              </div>
                            </button>
                          </td>
                          <td className="py-2.5 pr-3">
                            <HacosStatusBadge label={inc.severity} tone={severityTone(inc.severity)} />
                          </td>
                          <td className="py-2.5 pr-3">
                            <HacosStatusBadge label={inc.status.replace(/_/g, ' ')} tone={incidentStatusTone(inc.status)} />
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            {isLow ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                                <Wrench className="w-3 h-3" /> Low-Risk Auto
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                                <Lock className="w-3 h-3" /> CEO Approval
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openIncident(inc.id)}
                              className="px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Trace
                            </button>
                            {canManage && !resolved && (
                              <button
                                type="button"
                                disabled={repairBusyId === inc.id}
                                onClick={() => handleRepair(inc)}
                                className={`px-2 py-1 text-[11px] font-medium rounded-md disabled:opacity-50 ${
                                  isLow
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                    : 'border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                                }`}
                              >
                                {repairBusyId === inc.id ? 'Working...' : isLow ? 'Auto-Repair' : 'Check Gate'}
                              </button>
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
        </div>

        {/* Right Side: Governance, Webhooks & Latency */}
        <div className="space-y-4">
          <HacosDataPanel title="Production Safety Gates" description="Live controls remain fail-closed until CEO authorization.">
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400">Customer API Access</span>
                <HacosStatusBadge label={gate.customer_api_access_enabled ? 'ENABLED' : 'LOCKED'} tone={gate.customer_api_access_enabled ? 'emerald' : 'red'} />
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400">Live Wallet Billing</span>
                <HacosStatusBadge label={gate.live_wallet_billing_enabled ? 'ENABLED' : 'LOCKED'} tone={gate.live_wallet_billing_enabled ? 'emerald' : 'red'} />
              </div>
              <div className="flex items-center justify-between py-1.5">
                <span className="text-slate-600 dark:text-slate-400">Runware Resale Block</span>
                <HacosStatusBadge label={gate.runware_standalone_api_blocked ? 'ENFORCED' : 'OPEN'} tone={gate.runware_standalone_api_blocked ? 'emerald' : 'red'} />
              </div>
            </div>
          </HacosDataPanel>

          <HacosDataPanel title="Webhook Delivery Health" description="Signed HMAC-SHA256 outbound notifications.">
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 flex items-center gap-1"><Webhook className="w-3 h-3" /> Active URLs</div>
                <div className="mt-1 text-base font-semibold tabular-nums">{wh.endpoints_active ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-emerald-500" /> Delivered</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{wh.delivered ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Retrying</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-amber-600 dark:text-amber-400">{wh.retrying ?? 0}</div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Dead Letter</div>
                <div className="mt-1 text-base font-semibold tabular-nums text-red-600 dark:text-red-400">{wh.dead_letter ?? 0}</div>
              </div>
            </div>
          </HacosDataPanel>

          <HacosDataPanel title="Slowest Endpoints (7d)" description="Average gateway execution latency.">
            {(!data.slow_endpoints || data.slow_endpoints.length === 0) ? (
              <p className="text-xs text-slate-500 py-3">No gateway calls recorded in the last 7 days.</p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {data.slow_endpoints.slice(0, 6).map((ep: any) => (
                  <div key={ep.endpoint_key} className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800/70 last:border-b-0">
                    <span className="font-mono text-[11px] truncate pr-2">{ep.endpoint_key}</span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                      {ep.avg_ms} ms
                    </span>
                  </div>
                ))}
              </div>
            )}
          </HacosDataPanel>
        </div>
      </div>

      {/* Incident 12-Step Timeline Detail Panel */}
      {(selectedIncident || detailLoading) && (
        <HacosDataPanel
          title={selectedIncident ? `${selectedIncident.incident_code} — ${selectedIncident.title}` : 'Loading incident timeline...'}
          description="Tamper-evident 12-step AI diagnosis & controlled resolution audit trail."
          actions={
            <button
              type="button"
              onClick={() => setSelectedIncident(null)}
              className="p-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          }
        >
          {detailLoading || !selectedIncident ? (
            <HacosLoadingState label="Loading incident evidence..." />
          ) : (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60">
                <div>
                  <span className="text-slate-500 block">Root Cause</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{selectedIncident.root_cause || 'Under investigation'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Recommended Fix</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{selectedIncident.recommended_fix || 'Pending trace inspection'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Verification Status</span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {selectedIncident.live_verified ? (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Verified & Closed
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> {selectedIncident.status}
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                {(selectedIncident.events || []).map((ev: any) => (
                  <div key={ev.id} className="flex items-start gap-3 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="w-6 h-6 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center font-mono text-[10px] font-semibold shrink-0">
                      {ev.step_number}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{ev.step_name.replace(/_/g, ' ')}</span>
                        <HacosStatusBadge label={ev.actor_code || ev.actor_type} tone="slate" />
                        <span className="text-[10px] text-slate-500 font-mono">{ev.created_at}</span>
                      </div>
                      <p className="mt-0.5 text-slate-600 dark:text-slate-300">{ev.message}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </HacosDataPanel>
      )}
    </div>
  );
}

export default HacosApiOpsTab;
