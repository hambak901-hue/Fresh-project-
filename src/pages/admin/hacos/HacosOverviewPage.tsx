/**
 * @file src/pages/admin/hacos/HacosOverviewPage.tsx
 * Executive Overview Page — real live database counts across all 13 departments,
 * AI workforce, provider/circuit health, governance invariants, approvals, budgets, and modules.
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2,
  Users,
  ShieldCheck,
  Globe2,
  Bot,
  CheckCircle2,
  Wallet,
  Cpu,
  FileCheck2,
  ArrowRight,
  Activity,
  BookOpen,
  Crown,
  FolderKanban,
  Workflow,
  Plug,
  Headset,
  Scale,
  Terminal,
  Wrench,
  KeyRound,
  BarChart3,
  ClipboardCheck,
  Store,
  SlidersHorizontal,
  AlertTriangle,
  Lock,
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import type {
  HacosActorContext,
  HacosCapabilities,
  HacosFeatureFlags,
  HacosOverviewResponse,
  HacosSectionKey,
} from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosFuturePhaseBanner } from '../../../components/hacos/HacosFuturePhaseBanner';
import { HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosOverviewPageProps {
  actor: HacosActorContext;
  capabilities?: HacosCapabilities;
  flags?: HacosFeatureFlags;
  refreshSignal: number;
  onNavigateSection: (sec: HacosSectionKey) => void;
  onOpenDepartment?: (deptCode: string) => void;
}

interface QuickActionDef {
  key: HacosSectionKey;
  title: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
  capKey: keyof HacosCapabilities;
  stat: string;
  alert?: boolean;
}

function formatUsd(val?: number | null): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '$0.00';
  return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatNgn(val?: number | null): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return 'NGN 0.00';
  return `NGN ${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function HacosOverviewPage({
  actor,
  capabilities,
  flags,
  refreshSignal,
  onNavigateSection,
  onOpenDepartment,
}: HacosOverviewPageProps) {
  const [data, setData] = useState<HacosOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await hacosApi.getOverview();
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load HACOS executive overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshSignal]);

  if (loading) return <HacosLoadingState label="Loading HACOS executive overview..." />;
  if (error || !data) {
    return <HacosErrorState message={error || 'Overview unavailable.'} onRetry={loadOverview} />;
  }

  const summary = data.summary || ({} as Partial<HacosOverviewResponse['summary']>);
  const posture = data.governance_posture || {
    ceo_authority_locked_to_superadmin: true,
    chief_of_staff_override_blocked: true,
    ai_actor_login_blocked: true,
    portal_role_isolation_active: true,
    audit_hash_chain_status: { verified: true, checked_events: 0, broken_seq: null },
  };
  const chainStatus = posture.audit_hash_chain_status || { verified: true, checked_events: 0, broken_seq: null };
  const phaseInfo = data.phase || {
    current: 'HACOS Executive Operating System',
    status: 'operational',
    ai_runtime_available: true,
    live_llm_available: false,
    ai_runtime_message: 'HACOS governance runtime active.',
  };
  const systemHealth = data.system_health;
  const activeFlags = flags || data.feature_flags;
  const canView = (capKey: keyof HacosCapabilities) => (capabilities ? Boolean(capabilities[capKey]) : true);
  const isSubsectionEnabled = (key: HacosSectionKey) =>
    activeFlags?.subsections ? Boolean(activeFlags.subsections[key]) : true;

  const liveLlmAvailable =
    typeof phaseInfo.live_llm_available === 'boolean'
      ? phaseInfo.live_llm_available
      : Boolean(systemHealth?.live_llm_available);
  const openBreakers = summary.open_circuit_breakers_count ?? systemHealth?.open_circuit_breakers_count ?? 0;
  const unhealthyProviders = summary.unhealthy_providers_count ?? 0;
  const totalPendingApprovals = summary.pending_approvals_count ?? summary.pending_tier4_approvals_count ?? 0;
  const pendingTier4 = summary.pending_tier4_approvals_count ?? 0;
  const pendingTier3 = summary.pending_tier3_approvals_count ?? 0;

  const approvalBreakdown =
    totalPendingApprovals === 0
      ? 'No approvals pending (anti-self-approval active)'
      : `${pendingTier4} Tier 4 · ${pendingTier3} Tier 3 · anti-self-approval active`;

  const bannerTone: 'healthy' | 'warning' | 'locked' = !activeFlags?.hacos_master_enabled
    ? 'locked'
    : liveLlmAvailable && openBreakers === 0
      ? 'healthy'
      : 'warning';

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'departments',
      label: actor.is_department_scoped ? 'Scoped Departments' : 'Corporate Departments',
      value: `${summary.active_departments_count ?? 0} / ${summary.visible_departments_count ?? 0}`,
      helper: actor.is_department_scoped
        ? `Restricted to ${actor.scoped_departments.join(', ') || 'assigned units'}`
        : `${summary.ai_department_heads_count ?? 0} AI heads · ${summary.positions_count ?? 0} positions`,
      icon: Building2,
      tone: 'indigo',
      onClick: canView('can_view_organization') ? () => onNavigateSection('organization') : undefined,
    },
    {
      id: 'ai_workforce',
      label: 'Managed AI Employees',
      value: summary.provisioned_ai_employees_count ?? 0,
      helper:
        typeof summary.total_ai_task_runs_count === 'number'
          ? `${summary.active_ai_tasks_count ?? 0} active/pending · ${summary.total_ai_task_runs_count} total runs`
          : `${summary.active_ai_tasks_count ?? 0} active or pending task runs`,
      icon: Bot,
      tone: liveLlmAvailable ? 'emerald' : 'amber',
      onClick: canView('can_view_ai_employees') ? () => onNavigateSection('ai_employees') : undefined,
    },
    {
      id: 'approvals',
      label: 'Pending Approvals',
      value: totalPendingApprovals,
      helper: approvalBreakdown,
      icon: CheckCircle2,
      tone: totalPendingApprovals > 0 ? 'amber' : 'default',
      onClick: canView('can_view_approvals') ? () => onNavigateSection('approvals') : undefined,
    },
    {
      id: 'audit',
      label: 'Audit Ledger Events',
      value: summary.audit_events_count ?? 0,
      helper: chainStatus.verified
        ? `SHA-256 chain verified (${chainStatus.checked_events ?? 0} checked)`
        : `Chain mismatch at seq #${chainStatus.broken_seq ?? '?'}`,
      icon: FileCheck2,
      tone: chainStatus.verified ? 'emerald' : 'amber',
      onClick: canView('can_read_audit') ? () => onNavigateSection('audit_preview') : undefined,
    },
  ];

  const postureItems = [
    {
      label: 'CEO Authority Bound to Active Super Admin',
      ok: Boolean(posture.ceo_authority_locked_to_superadmin),
    },
    {
      label: 'Chief of Staff CEO-Override Blocked',
      ok: Boolean(posture.chief_of_staff_override_blocked),
    },
    {
      label: 'AI Actor Interactive Login Blocked',
      ok: Boolean(posture.ai_actor_login_blocked),
    },
    {
      label: 'Customer / Portal Role Isolation Active',
      ok: Boolean(posture.portal_role_isolation_active),
    },
  ];

  const moduleGroups: Array<{ title: string; items: QuickActionDef[] }> = [
    {
      title: 'Executive & Workforce',
      items: [
        {
          key: 'command_centre',
          title: 'CEO Command Centre',
          desc: 'Chief of Staff advisor, executive briefs, delegated tasks, alerts, and decisions.',
          icon: Crown,
          capKey: 'can_view_command_centre',
          stat: `${summary.open_department_tasks_count ?? 0} open tasks · ${summary.critical_executive_alerts_count ?? 0} critical alerts`,
          alert: (summary.critical_executive_alerts_count ?? 0) > 0,
        },
        {
          key: 'organization',
          title: 'Organization & Roles',
          desc: 'Corporate departments, positions, human staff directory, and org chart.',
          icon: Building2,
          capKey: 'can_view_organization',
          stat: `${summary.visible_departments_count ?? 0} departments · ${summary.positions_count ?? 0} positions`,
        },
        {
          key: 'ai_employees',
          title: 'AI Employees',
          desc: 'Manage non-login AI workforce profiles, tool ceilings, and supervised runs.',
          icon: Bot,
          capKey: 'can_view_ai_employees',
          stat: `${summary.provisioned_ai_employees_count ?? 0} active · ${summary.ai_department_heads_count ?? 0} dept heads`,
        },
        {
          key: 'identity',
          title: 'Identity & Access',
          desc: 'Console staff roles, department scope bindings, and active session controls.',
          icon: KeyRound,
          capKey: 'can_view_identity',
          stat: `${summary.active_console_humans_count ?? 0} staff · ${summary.active_department_scopes_count ?? 0} scopes`,
        },
      ],
    },
    {
      title: 'AI Platform, Knowledge & Engineering',
      items: [
        {
          key: 'ai_providers',
          title: 'AI Providers & Models',
          desc: 'Encrypted provider keys, health probes, model catalog, and routing policies.',
          icon: Cpu,
          capKey: 'can_view_models',
          stat: `${summary.providers_count ?? 0} provider(s)${unhealthyProviders > 0 ? ` (${unhealthyProviders} unhealthy)` : ''} · ${summary.active_models_count ?? 0}/${summary.models_count ?? 0} models active`,
          alert: unhealthyProviders > 0 || (summary.providers_count ?? 0) === 0,
        },
        {
          key: 'ai_tools',
          title: 'AI Tool Registry',
          desc: 'Governed tool allowlists, department boundaries, and hard-blocked actions.',
          icon: Wrench,
          capKey: 'can_view_tools',
          stat: `${summary.enabled_tools_count ?? 0} enabled · ${summary.hard_blocked_tools_count ?? 0} hard-blocked`,
        },
        {
          key: 'knowledge',
          title: 'Knowledge Repository',
          desc: 'Published SOPs, dual-control versioning, sanitization, and hybrid retrieval.',
          icon: BookOpen,
          capKey: 'can_view_knowledge',
          stat: `${summary.published_knowledge_docs_count ?? 0}/${summary.total_knowledge_docs_count ?? summary.published_knowledge_docs_count ?? 0} published · ${(summary.knowledge_chunks_count ?? 0).toLocaleString()} chunks`,
        },
        {
          key: 'developer_workforce',
          title: 'Developer Workforce',
          desc: 'Codebase intelligence, engineering roles, change reviews, QA, and release locks.',
          icon: Terminal,
          capKey: 'can_view_developer',
          stat: `${summary.dev_roles_count ?? 0} roles · ${summary.dev_open_tasks_count ?? 0} open dev tasks`,
        },
      ],
    },
    {
      title: 'Operations, Finance & Commercial',
      items: [
        {
          key: 'tasks_projects',
          title: 'Tasks & Projects',
          desc: 'Cross-department project boards, task dependencies, and deliverable verification.',
          icon: FolderKanban,
          capKey: 'can_view_projects',
          stat: `${summary.active_projects_count ?? 0} active projects · ${summary.open_project_tasks_count ?? 0} open tasks`,
        },
        {
          key: 'department_workflows',
          title: 'Dept Workflows & Templates',
          desc: 'Canonical role templates and approval-gated departmental workflows.',
          icon: Workflow,
          capKey: 'can_view_workflows',
          stat: `${summary.position_templates_count ?? 0} templates · ${summary.workflow_departments_covered_count ?? 0} depts · ${summary.active_workflows_count ?? 0} active`,
        },
        {
          key: 'business_integrations',
          title: 'Business Integrations',
          desc: 'Read-only PII-masked adapters across core HambakTech service domains.',
          icon: Plug,
          capKey: 'can_view_integrations',
          stat: `${summary.enabled_business_adapters_count ?? 0}/${summary.business_adapters_count ?? 0} adapters enabled`,
        },
        {
          key: 'customer_service',
          title: 'Customer Service AI',
          desc: 'Grounded ticket triage, draft review queue, and mandatory human sign-off.',
          icon: Headset,
          capKey: 'can_view_cs',
          stat: `${summary.open_cs_tickets_count ?? 0} open tickets · ${summary.pending_cs_drafts_count ?? 0} pending drafts`,
        },
        {
          key: 'finance_recon',
          title: 'Finance & Reconciliation',
          desc: 'Authoritative wallet reconciliation and SHA-256 correction proposals.',
          icon: Scale,
          capKey: 'can_view_finance',
          stat:
            typeof summary.authoritative_wallet_liability_ngn === 'number'
              ? `${summary.open_finance_discrepancies_count ?? 0} discrepancies · ${formatNgn(summary.authoritative_wallet_liability_ngn)}`
              : `${summary.open_finance_discrepancies_count ?? 0} discrepancies · ${summary.pending_correction_proposals_count ?? 0} proposals`,
          alert: (summary.open_finance_discrepancies_count ?? 0) > 0,
        },
        {
          key: 'budgets_usage',
          title: 'Budgets & Usage',
          desc: 'USD spend caps, token telemetry, and provider cost reconciliation.',
          icon: Wallet,
          capKey: 'can_view_budgets',
          stat: `${summary.budgets_count ?? 0} budget(s) · ${formatUsd(summary.ai_spend_usd_total)} / ${formatUsd(summary.budget_limit_usd_total)}`,
        },
        {
          key: 'commercial_admin',
          title: 'Commercial AI & Billing',
          desc: 'Service availability, pricing versions, developer plans, and API controls.',
          icon: Store,
          capKey: 'can_view_commercial',
          stat: `${summary.commercial_services_count ?? 0} services · ${summary.public_api_endpoints_count ?? 0} API endpoints`,
        },
        {
          key: 'reports_automation',
          title: 'Reporting & Automation',
          desc: 'Executive report definitions, snapshots, and timezone-safe schedules.',
          icon: BarChart3,
          capKey: 'can_view_reports',
          stat: `${summary.report_definitions_count ?? 0} definitions · ${summary.reports_generated_count ?? 0} reports · ${summary.active_schedules_count ?? 0} schedules`,
        },
      ],
    },
    {
      title: 'Governance, Security & Scale',
      items: [
        {
          key: 'approvals',
          title: 'Governance Approvals',
          desc: 'Tier 1–4 approval workflows with anti-self-approval and payload hashing.',
          icon: CheckCircle2,
          capKey: 'can_view_approvals',
          stat: `${totalPendingApprovals} pending (${pendingTier4} T4 · ${pendingTier3} T3)`,
          alert: totalPendingApprovals > 0,
        },
        {
          key: 'security_compliance',
          title: 'Security & Compliance',
          desc: 'Security events, privacy data flows, NDPA/CBN controls, and access reviews.',
          icon: ShieldCheck,
          capKey: 'can_view_security',
          stat: `${summary.open_security_events_count ?? 0} high/crit events · ${summary.verified_compliance_controls_count ?? 0}/${summary.total_compliance_controls_count ?? 0} controls`,
          alert: (summary.open_security_events_count ?? 0) > 0,
        },
        {
          key: 'performance_resilience',
          title: 'Perf & Resilience',
          desc: 'Provider circuit breakers, backpressure limits, drills, and dead-letter queue.',
          icon: Activity,
          capKey: 'can_view_resilience',
          stat: `${openBreakers} open breaker(s) · ${summary.open_dead_letters_count ?? 0} dead letters`,
          alert: openBreakers > 0 || (summary.open_dead_letters_count ?? 0) > 0,
        },
        {
          key: 'operations_ops',
          title: 'Production Operations',
          desc: 'Incidents, postmortems, change approvals, releases, and periodic reviews.',
          icon: ClipboardCheck,
          capKey: 'can_view_ops',
          stat: `${summary.open_incidents_count ?? 0} open incidents · ${summary.total_releases_count ?? 0} releases`,
          alert: (summary.open_incidents_count ?? 0) > 0,
        },
        {
          key: 'scale_multitenancy',
          title: 'Scale & Multi-Tenant',
          desc: 'Tenant isolation, country expansion configs, pricing rules, and mobile API.',
          icon: Globe2,
          capKey: 'can_view_platform_scale',
          stat: `${summary.active_tenants_count ?? 0}/${summary.tenants_count ?? 0} tenants · ${summary.active_countries_count ?? summary.configured_countries_count ?? 0}/${summary.expansion_countries_count ?? summary.configured_countries_count ?? 0} countries active`,
        },
        {
          key: 'audit_preview',
          title: 'Audit Ledger',
          desc: 'Tamper-evident SHA-256 hash-chained governance event history.',
          icon: FileCheck2,
          capKey: 'can_read_audit',
          stat: `${summary.audit_events_count ?? 0} events · ${chainStatus.verified ? 'verified' : 'mismatch'}`,
          alert: !chainStatus.verified,
        },
        {
          key: 'settings',
          title: 'Settings & Flags',
          desc: 'Master kill switch, module toggles, immutable locks, and safety gates.',
          icon: SlidersHorizontal,
          capKey: 'can_view_settings',
          stat: `${activeFlags?.hacos_master_enabled ? 'Master enabled' : 'Master disabled'} · Cron ${systemHealth?.cron_worker_enabled ? 'on' : 'locked'}`,
        },
      ],
    },
  ];

  const departments = data.departments_snapshot || [];
  const providers = systemHealth?.providers || [];

  return (
    <div className="space-y-5">
      <HacosFuturePhaseBanner
        title={phaseInfo.current}
        message={phaseInfo.ai_runtime_message}
        tone={bannerTone}
        action={
          !liveLlmAvailable && (canView('can_view_models') || canView('can_view_resilience')) ? (
            <>
              {canView('can_view_models') && (
                <button
                  type="button"
                  onClick={() => onNavigateSection('ai_providers')}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1 transition whitespace-nowrap"
                >
                  <span>Inspect Providers</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {openBreakers > 0 && canView('can_view_resilience') && (
                <button
                  type="button"
                  onClick={() => onNavigateSection('performance_resilience')}
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-500/20 text-xs font-semibold transition whitespace-nowrap"
                >
                  View Circuit Breakers
                </button>
              )}
            </>
          ) : undefined
        }
      />

      <HacosSummaryCards items={cards} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel
          title="Governance Security Invariants"
          description="Server-enforced boundaries active on all /api/v1/hacos/* endpoints."
          actions={
            canView('can_view_settings') ? (
              <button
                type="button"
                onClick={() => onNavigateSection('settings')}
                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 whitespace-nowrap"
              >
                <span>Inspect Flags</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2.5">
            {postureItems.map(item => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  {item.label}
                </span>
                <HacosStatusBadge
                  label={item.ok ? 'Enforced' : 'Alert'}
                  tone={item.ok ? 'emerald' : 'red'}
                />
              </div>
            ))}
          </div>
        </HacosDataPanel>

        <HacosDataPanel
          title="Live System Health & Country Readiness"
          description="Real-time AI provider status, circuit breakers, active country baseline, and staff counts."
        >
          <div className="space-y-2.5">
            {providers.length > 0 ? (
              providers.map(p => {
                const isDegraded = p.health_status !== 'healthy' || p.circuit_state === 'open';
                return (
                  <div
                    key={p.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isDegraded ? (
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      ) : (
                        <Cpu className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          AI Provider: {p.display_name}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                          Circuit: {p.circuit_state} &bull; Failures: {p.consecutive_failures}
                        </p>
                      </div>
                    </div>
                    <HacosStatusBadge
                      label={p.health_status || p.status}
                      tone={isDegraded ? 'amber' : 'emerald'}
                    />
                  </div>
                );
              })
            ) : (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <Cpu className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>AI Inference Providers</span>
                </div>
                <HacosStatusBadge label="None configured" tone="amber" />
              </div>
            )}

            {(data.countries || []).map(c => (
              <div
                key={c.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Globe2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      {c.country_name} ({c.country_code}) &bull; {c.currency_code}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                      {c.timezone} &bull; {c.regulatory_profile}
                    </p>
                  </div>
                </div>
                <HacosStatusBadge
                  label={c.status}
                  tone={c.status === 'active' ? 'emerald' : 'slate'}
                />
              </div>
            ))}

            {typeof summary.expansion_countries_count === 'number' &&
              summary.expansion_countries_count > (data.countries || []).length && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <Globe2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Country Expansion Registry</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-900 dark:text-white font-semibold tabular-nums whitespace-nowrap">
                    {summary.active_countries_count ?? 1} active / {summary.expansion_countries_count} total
                  </span>
                </div>
              )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Console Staff / Active Scopes</span>
              </div>
              <span className="font-mono text-[11px] text-slate-900 dark:text-white font-semibold tabular-nums whitespace-nowrap">
                {summary.active_console_humans_count ?? 0} humans / {summary.active_department_scopes_count ?? 0} scopes
              </span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Canonical Governance Roles</span>
              </div>
              <span className="font-mono text-[11px] text-slate-900 dark:text-white font-semibold tabular-nums whitespace-nowrap">
                {summary.governance_roles_count ?? 0} roles
              </span>
            </div>
          </div>
        </HacosDataPanel>
      </div>

      <HacosDataPanel
        title={`Department Directory (${departments.length})`}
        description="Complete live operational structure visible under your current governance scope. Select any department to inspect its staff, positions, and AI team."
        actions={
          canView('can_view_organization') ? (
            <button
              type="button"
              onClick={() => onNavigateSection('organization')}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <span>Open Full Organization</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : undefined
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {departments.map(dept => {
            const headLabel = dept.head_name
              ? `Head: ${dept.head_name}`
              : dept.ai_head_name
                ? `AI Head: ${dept.ai_head_name}`
                : 'Head: Unassigned';
            const cardBody = (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-400">
                      {dept.dept_code}
                    </span>
                    {dept.is_independent_oversight && (
                      <HacosStatusBadge label="Oversight" tone="indigo" />
                    )}
                  </div>
                  <HacosStatusBadge
                    label={dept.status}
                    tone={dept.status === 'active' ? 'emerald' : 'amber'}
                  />
                </div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">{dept.name}</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                  {dept.mission}
                </p>
                <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800/70 space-y-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  <p className="truncate" title={headLabel}>
                    {headLabel}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-600 dark:text-slate-400">
                      {typeof dept.positions_count === 'number' ? `Pos: ${dept.positions_count}` : dept.country_code}
                    </span>
                    <span className="shrink-0 text-indigo-600 dark:text-indigo-400 font-semibold">
                      AI: {dept.assigned_ai_count}
                    </span>
                  </div>
                </div>
              </>
            );

            if (canView('can_view_organization')) {
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() =>
                    onOpenDepartment ? onOpenDepartment(dept.dept_code) : onNavigateSection('organization')
                  }
                  className="text-left p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2 flex flex-col justify-between"
                >
                  {cardBody}
                </button>
              );
            }

            return (
              <div
                key={dept.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 flex flex-col justify-between"
              >
                {cardBody}
              </div>
            );
          })}
        </div>
      </HacosDataPanel>

      <HacosDataPanel
        title="HACOS Module Directory"
        description="Live operational metrics across every governance, workforce, engineering, and operations module."
      >
        <div className="space-y-5">
          {moduleGroups.map(group => {
            const visibleItems = group.items.filter(item => canView(item.capKey));
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.title} className="space-y-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {group.title}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {visibleItems.map(qa => {
                    const Icon = qa.icon;
                    const enabled = isSubsectionEnabled(qa.key);
                    return (
                      <button
                        key={qa.key}
                        type="button"
                        onClick={() => onNavigateSection(qa.key)}
                        className="text-left p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2 group flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                                qa.alert
                                  ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                  : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="flex items-center gap-1.5">
                              {!enabled && <Lock className="w-3 h-3 text-amber-500" aria-label="Disabled" />}
                              <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 transition" />
                            </div>
                          </div>
                          <div>
                            <p className="text-xs font-bold text-slate-900 dark:text-white">{qa.title}</p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 mt-0.5">
                              {qa.desc}
                            </p>
                          </div>
                        </div>
                        <p
                          className={`text-[10px] font-mono leading-snug ${
                            qa.alert
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {qa.stat}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </HacosDataPanel>
    </div>
  );
}
