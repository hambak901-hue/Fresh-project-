/**
 * @file src/pages/admin/hacos/HacosSettingsPage.tsx
 * Phases C–N — CEO Master Kill Switch, Subsection Flags, Runtime Module Controls & Locked Autonomous Capabilities.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Power, Lock, ShieldCheck, AlertTriangle } from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import { formatFuturePhaseLabel, formatHacosLockLabel } from '../../../lib/hacos/permissions';
import type { HacosActorContext, HacosFeatureFlags, HacosSettingsResponse } from '../../../types/hacos';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosConfirmDialog } from '../../../components/hacos/HacosConfirmDialog';
import { HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosSettingsPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
  onFlagsUpdated: (flags: HacosFeatureFlags) => void;
}

const SUBSECTION_META: Array<{ key: keyof HacosFeatureFlags['subsections']; label: string; desc: string }> = [
  { key: 'overview', label: 'Executive Overview', desc: 'Master governance summary, KPI telemetry, and country baseline metrics.' },
  { key: 'organization', label: 'Organization, Positions & Staff', desc: 'Departments, reporting hierarchy, positions, structured human employees, transfers, and org chart.' },
  { key: 'identity', label: 'Identity & Access Control', desc: 'CEO governance, scoped role assignments, allow/deny permission overrides, sessions, and history.' },
  { key: 'ai_employees', label: 'AI Employees Console', desc: 'Non-login AI workforce profiles, lifecycle state machine, permission ceilings, and supervised task runs.' },
  { key: 'ai_providers', label: 'AI Providers & Model Policies', desc: 'AEAD-encrypted provider registry, TLS health checks, model catalog, and department routing.' },
  { key: 'ai_tools', label: 'AI Tool Registry & Logs', desc: 'Risk-classified AI tool allowlists, hard-blocked safety locks, and tool execution audit trail.' },
  { key: 'approvals', label: 'Human / CEO Approval Queue', desc: 'Anti-self-approval & SHA-256 tamper-protected Tier 1–4 governance workflows.' },
  { key: 'budgets_usage', label: 'AI Budgets & Usage Ledger', desc: 'Hard-stop USD spend limits, estimated vs actual cost tracking, and performance analytics.' },
  { key: 'commercial_admin', label: 'Commercial AI, Catalog & Billing', desc: 'Provider catalogue sync, immutable cost snapshots, staff assignments, customer tariffs, and CEO API safeguards.' },
  { key: 'developer_workforce', label: 'Developer Workforce & Code Intelligence', desc: 'Grounded architecture knowledge, secret-excluded source search, 16-step workflows, escalations, and quality audits.' },
  { key: 'knowledge', label: 'Corporate Knowledge Repository', desc: 'Dual-control SOP ingestion, injection sanitization, conflict detection, and hybrid RAG retrieval.' },
  { key: 'command_centre', label: 'Chief of Staff & CEO Command Centre', desc: 'Executive overview widgets, grounded Chief of Staff advisor, briefs, department reports, tasks, decisions, and alerts.' },
  { key: 'tasks_projects', label: 'Tasks & Projects Engine (Phase J)', desc: 'Central project/task DAG dependency board, human/AI assignment, grounded execution, and anti-self-verification.' },
  { key: 'department_workflows', label: 'Department Workflows & 40 Role Templates (Phase K)', desc: 'Standard workflows across 12 departments, 40 canonical position templates, and approval-gated workflow runs.' },
  { key: 'business_integrations', label: 'Read-Only Business Integrations (Phase L)', desc: 'PII-masked domain telemetry across 8 HambakTech operations with zero direct wallet/ledger mutations.' },
  { key: 'customer_service', label: 'Customer Service Intelligence (Phase M)', desc: 'PII-masked ticket triage, Phase H KB reply drafting, mandatory human dispatch review, and Phase I escalations.' },
  { key: 'finance_recon', label: 'Finance & Reconciliation Governance (Phase N)', desc: 'Authoritative wallet liability reconciliation, AI spend rollups, and Tier 3/4 SHA-256 correction proposals.' },
  { key: 'reports_automation', label: 'Reporting, Schedules & Automation (Phase T)', desc: 'Executive & department reports, DST-safe IANA schedules, workflow triggers, and dead-letter queue replay.' },
  { key: 'security_compliance', label: 'Security, Privacy & NDPA Compliance (Phase U)', desc: 'DLP secret/NIN/BVN scanning, prompt-injection defense, privacy data-flows, access reviews, and DSAR governance.' },
  { key: 'performance_resilience', label: 'Performance, Reliability & Resilience (Phase V)', desc: 'DB-backed concurrency limits, provider circuit breakers, load benchmarks, and chaos drills.' },
  { key: 'operations_ops', label: 'Production Operations & Runbooks (Phase X)', desc: 'Incident & SEV-1/2 postmortem gates, Tier-3/4 change approvals, release verification, and periodic reviews.' },
  { key: 'scale_multitenancy', label: 'Scale, Multi-Tenant & Countries (Phase Y)', desc: 'Tenant isolation boundaries, DB-driven country profiles, multi-currency tariffs, and mobile v1 readiness.' },
  { key: 'settings', label: 'Governance Settings', desc: 'Feature flags and immutable security locks (CEO always retains recovery access).' },
  { key: 'audit_preview', label: 'Audit Ledger', desc: 'Hash-chained append-only governance audit stream.' },
];

const PHASE_RUNTIME_KEYS: ReadonlyArray<keyof HacosFeatureFlags['future_phases']> = [
  'ai_employee_runtime',
  'ai_provider_gateway',
  'model_registry',
  'approval_workflows',
  'knowledge_rag',
  'ceo_command_centre',
];

const PHASE_IJ_LOCKED_KEYS: ReadonlyArray<keyof HacosFeatureFlags['future_phases']> = [
  'task_orchestration',
  'cron_worker',
];

export function HacosSettingsPage({ actor, refreshSignal, onFlagsUpdated }: HacosSettingsPageProps) {
  const [data, setData] = useState<HacosSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [pendingAction, setPendingAction] = useState<{
    title: string;
    description: string;
    tone: 'danger' | 'primary';
    payload: {
      hacos_master_enabled?: boolean;
      subsections?: Partial<HacosFeatureFlags['subsections']>;
      future_phases?: Partial<HacosFeatureFlags['future_phases']>;
    };
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getSettings();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load HACOS settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings, refreshSignal]);

  const handleConfirmUpdate = async () => {
    if (!pendingAction) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await hacosApi.updateFeatureFlags(pendingAction.payload);
      setData(prev => (prev ? { ...prev, feature_flags: res.feature_flags } : prev));
      onFlagsUpdated(res.feature_flags);
      setFeedback({ type: 'success', text: res.message || 'Governance feature flags updated.' });
      setPendingAction(null);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update governance flags.' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <HacosLoadingState label="Loading governance feature flags and security locks..." />;
  if (error || !data) {
    return <HacosErrorState message={error || 'Settings unavailable.'} onRetry={loadSettings} />;
  }

  const flags = data.feature_flags;
  const canMutate = Boolean(actor.is_ceo && data.can_mutate_flags);

  return (
    <div className="space-y-5">
      {!actor.is_ceo && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2.5">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            Read-only view: Only the verified CEO (Super Admin) can toggle the Master Kill Switch, subsection flags, or Phase E–I runtime modules.
          </span>
        </div>
      )}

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

      {/* CEO Master Kill Switch */}
      <HacosDataPanel
        title="Master Module Kill Switch"
        description="Immediately disables all operational HACOS endpoints across all console roles while keeping CEO recovery access intact."
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                flags.hacos_master_enabled
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400'
              }`}
            >
              <Power className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  HACOS Master Runtime Switch
                </span>
                <HacosStatusBadge
                  label={flags.hacos_master_enabled ? 'Enabled' : 'Disabled'}
                  tone={flags.hacos_master_enabled ? 'emerald' : 'red'}
                />
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {flags.updated_by
                  ? `Last modified by ${flags.updated_by}`
                  : 'Initialized with Phase E governance defaults.'}
              </p>
            </div>
          </div>

          {canMutate ? (
            <button
              type="button"
              onClick={() =>
                setPendingAction({
                  title: flags.hacos_master_enabled ? 'Disable HACOS Module?' : 'Re-Enable HACOS Module?',
                  description: flags.hacos_master_enabled
                    ? 'All non-CEO operational HACOS API routes and subsections will immediately return HTTP 403 HACOS_MODULE_DISABLED until you re-enable this switch.'
                    : 'Restores HACOS operational access according to individual subsection flags and RBAC roles.',
                  tone: flags.hacos_master_enabled ? 'danger' : 'primary',
                  payload: { hacos_master_enabled: !flags.hacos_master_enabled },
                })
              }
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                flags.hacos_master_enabled
                  ? 'bg-red-600 hover:bg-red-500 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {flags.hacos_master_enabled ? 'Disable HACOS' : 'Enable HACOS'}
            </button>
          ) : (
            <HacosStatusBadge label="CEO Only" tone="slate" />
          )}
        </div>
      </HacosDataPanel>

      {/* Subsection Flags */}
      <HacosDataPanel
        title="Workspace Subsection Controls (Phases C–N)"
        description={`Granular server-enforced toggles for all ${SUBSECTION_META.length} HACOS workspace sections.`}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {SUBSECTION_META.map(sub => {
            const enabled = Boolean(flags.subsections[sub.key]);
            return (
              <div
                key={sub.key}
                className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{sub.label}</span>
                    <HacosStatusBadge
                      label={enabled ? 'Active' : 'Disabled'}
                      tone={enabled ? 'emerald' : 'amber'}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{sub.desc}</p>
                </div>

                {canMutate ? (
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAction({
                        title: `${enabled ? 'Disable' : 'Enable'} ${sub.label}?`,
                        description: `Backend API endpoints for '${sub.key}' will ${
                          enabled ? 'return HTTP 403 HACOS_SUBSECTION_DISABLED' : 'resume normal RBAC enforcement'
                        }.`,
                        tone: enabled ? 'danger' : 'primary',
                        payload: { subsections: { [sub.key]: !enabled } },
                      })
                    }
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold transition whitespace-nowrap shrink-0 ${
                      enabled
                        ? 'bg-slate-200 dark:bg-slate-800 hover:bg-red-600 hover:text-white text-slate-800 dark:text-slate-200'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    }`}
                  >
                    {enabled ? 'Turn Off' : 'Turn On'}
                  </button>
                ) : (
                  <HacosStatusBadge label="Locked" tone="slate" />
                )}
              </div>
            );
          })}
        </div>
      </HacosDataPanel>

      {/* Runtime Modules (Phases E–I) */}
      <HacosDataPanel
        title="Runtime Module Controls (Phases E–I)"
        description="CEO-controlled runtime flags governing AI Employee execution, Gateway failover, Model Registry, Approvals, Knowledge RAG, and CEO Command Centre."
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PHASE_RUNTIME_KEYS.map(fk => {
            const info = formatFuturePhaseLabel(fk);
            const enabled = Boolean(flags.future_phases[fk]);
            return (
              <div
                key={fk}
                className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{info.label}</span>
                    <HacosStatusBadge
                      label={enabled ? 'Active' : 'Paused'}
                      tone={enabled ? 'emerald' : 'amber'}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{info.summary}</p>
                </div>

                {canMutate ? (
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAction({
                        title: `${enabled ? 'Pause' : 'Activate'} ${info.label}?`,
                        description: `Runtime module '${fk}' will immediately be ${enabled ? 'paused' : 'activated'} across HACOS.`,
                        tone: enabled ? 'danger' : 'primary',
                        payload: { future_phases: { [fk]: !enabled } },
                      })
                    }
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold transition whitespace-nowrap shrink-0 ${
                      enabled
                        ? 'bg-slate-200 dark:bg-slate-800 hover:bg-red-600 hover:text-white text-slate-800 dark:text-slate-200'
                        : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    }`}
                  >
                    {enabled ? 'Turn Off' : 'Turn On'}
                  </button>
                ) : (
                  <HacosStatusBadge label="CEO Only" tone="slate" />
                )}
              </div>
            );
          })}
        </div>
      </HacosDataPanel>

      {/* Immutable Governance Security Locks + Phase F Locked Capabilities */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel
          title="Immutable Governance Security Locks"
          description="Hard-coded safeguards that cannot be disabled by any role, including Chief of Staff."
        >
          <div className="space-y-2">
            {data.immutable_locks.map(lockKey => (
              <div
                key={lockKey}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {formatHacosLockLabel(lockKey)}
                  </span>
                </div>
                <HacosStatusBadge label="Locked On" tone="emerald" />
              </div>
            ))}
          </div>
        </HacosDataPanel>

        <HacosDataPanel
          title="Deferred Phase I/J Capabilities (Locked)"
          description="Explicitly out-of-scope until CEO authorizes Phase I/J. Server rejects any activation attempt with HTTP 422."
        >
          <div className="space-y-2">
            {PHASE_IJ_LOCKED_KEYS.map(fk => {
              const info = formatFuturePhaseLabel(fk);
              return (
                <div
                  key={fk}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {info.label}{' '}
                      <span className="text-[10px] font-mono text-slate-500">({info.phase})</span>
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">{info.summary}</p>
                  </div>
                  <HacosStatusBadge label="Phase I/J Locked" tone="slate" />
                </div>
              );
            })}
          </div>
        </HacosDataPanel>
      </div>

      {data.ceo_recovery_mode && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>CEO Recovery Mode active: Master Kill Switch is currently OFF; click Enable HACOS above to restore operational governance access.</span>
        </div>
      )}

      <HacosConfirmDialog
        open={pendingAction !== null}
        title={pendingAction?.title || ''}
        description={pendingAction?.description || ''}
        tone={pendingAction?.tone || 'primary'}
        loading={saving}
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirmUpdate}
      />
    </div>
  );
}
