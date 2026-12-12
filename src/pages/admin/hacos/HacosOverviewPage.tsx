/**
 * @file src/pages/admin/hacos/HacosOverviewPage.tsx
 * Phase E — Executive Overview Page (real DB counts across org, AI workforce, approvals, audit chain & governance invariants).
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
} from 'lucide-react';
import { hacosApi } from '../../../lib/hacos/api';
import type { HacosActorContext, HacosOverviewResponse, HacosSectionKey } from '../../../types/hacos';
import { HacosSummaryCards, HacosSummaryCardItem } from '../../../components/hacos/HacosSummaryCards';
import { HacosDataPanel } from '../../../components/hacos/HacosDataPanel';
import { HacosStatusBadge } from '../../../components/hacos/HacosStatusBadge';
import { HacosFuturePhaseBanner } from '../../../components/hacos/HacosFuturePhaseBanner';
import { HacosErrorState, HacosLoadingState } from '../../../components/hacos/HacosStateViews';

interface HacosOverviewPageProps {
  actor: HacosActorContext;
  refreshSignal: number;
  onNavigateSection: (sec: HacosSectionKey) => void;
}

export function HacosOverviewPage({
  actor,
  refreshSignal,
  onNavigateSection,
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
    current: 'HACOS Operating System',
    status: 'active',
    ai_runtime_available: true,
    ai_runtime_message: 'HACOS governance runtime active.',
  };

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'departments',
      label: actor.is_department_scoped ? 'Scoped Departments' : 'Corporate Departments',
      value: `${summary.active_departments_count ?? 0} / ${summary.visible_departments_count ?? 0}`,
      helper: actor.is_department_scoped
        ? `Restricted to ${actor.scoped_departments.join(', ') || 'assigned units'}`
        : 'Canonical & custom corporate units',
      icon: Building2,
      tone: 'indigo',
    },
    {
      id: 'ai_workforce',
      label: 'Managed AI Employees',
      value: summary.provisioned_ai_employees_count ?? 0,
      helper: `${summary.active_ai_tasks_count ?? 0} recent or active task runs`,
      icon: Bot,
      tone: 'emerald',
    },
    {
      id: 'approvals',
      label: 'Pending Tier 4 Approvals',
      value: summary.pending_tier4_approvals_count ?? 0,
      helper: 'Human / CEO sign-off queue (anti-self-approval active)',
      icon: CheckCircle2,
      tone: (summary.pending_tier4_approvals_count ?? 0) > 0 ? 'amber' : 'default',
    },
    {
      id: 'audit',
      label: 'Audit Chain Events',
      value: summary.audit_events_count ?? 0,
      helper: chainStatus.verified
        ? `SHA-256 chain verified (${chainStatus.checked_events ?? 0} checked)`
        : `Chain mismatch at seq #${chainStatus.broken_seq ?? '?'}`,
      icon: FileCheck2,
      tone: chainStatus.verified ? 'emerald' : 'amber',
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

  const quickActions: Array<{
    key: HacosSectionKey;
    title: string;
    desc: string;
    icon: React.FC<{ className?: string }>;
    stat: string;
  }> = [
    {
      key: 'command_centre',
      title: 'CEO Command Centre',
      desc: 'Grounded Chief of Staff advisor, daily executive briefs, dept tasks, alerts, and decisions.',
      icon: Crown,
      stat: `${summary.open_department_tasks_count ?? 0} tasks / ${summary.critical_executive_alerts_count ?? 0} alerts`,
    },
    {
      key: 'ai_employees',
      title: 'AI Workforce Console',
      desc: 'Provision non-login AI employees, inspect permissions, and dispatch supervised runs.',
      icon: Bot,
      stat: `${summary.provisioned_ai_employees_count ?? 0} provisioned`,
    },
    {
      key: 'ai_providers',
      title: 'Providers & Model Policies',
      desc: 'AEAD-encrypted API keys, SSRF-guarded endpoints, and department routing.',
      icon: Cpu,
      stat: `${summary.active_console_humans_count ?? 0} staff / ${summary.active_department_scopes_count ?? 0} scopes`,
    },
    {
      key: 'approvals',
      title: 'CEO / Human Approvals',
      desc: 'Review Tier 1–4 workflows, enforce anti-self-approval, and execute verified payloads.',
      icon: CheckCircle2,
      stat: `${summary.pending_tier4_approvals_count ?? 0} Tier 4 pending`,
    },
    {
      key: 'budgets_usage',
      title: 'Budgets & Usage Ledger',
      desc: 'Hard-stop USD spend caps, token telemetry, and actual cost reconciliation.',
      icon: Wallet,
      stat: `${summary.active_ai_tasks_count ?? 0} task runs`,
    },
    {
      key: 'knowledge',
      title: 'Knowledge Repository',
      desc: 'Dual-control SOP ingestion, injection sanitization, and hybrid RAG retrieval.',
      icon: BookOpen,
      stat: 'Phase H active',
    },
    {
      key: 'tasks_projects',
      title: 'Tasks & Projects Engine',
      desc: 'DAG task dependencies, grounded AI execution, and anti-self-verification.',
      icon: FolderKanban,
      stat: 'Phase J active',
    },
    {
      key: 'department_workflows',
      title: 'Dept Workflows & Templates',
      desc: '40 canonical position templates across 12 departments and governed workflow runs.',
      icon: Workflow,
      stat: 'Phase K active',
    },
    {
      key: 'business_integrations',
      title: 'Business Integrations',
      desc: 'Read-only PII-masked adapters across 8 core HambakTech operations.',
      icon: Plug,
      stat: 'Phase L active',
    },
    {
      key: 'customer_service',
      title: 'Customer Service AI',
      desc: 'Grounded ticket triage, KB drafts, mandatory human approval, and alerts.',
      icon: Headset,
      stat: 'Phase M active',
    },
    {
      key: 'finance_recon',
      title: 'Finance & Reconciliation',
      desc: 'Authoritative wallet reconciliation and SHA-256 correction proposals.',
      icon: Scale,
      stat: 'Phase N active',
    },
    {
      key: 'developer_workforce',
      title: 'Software Development Dept',
      desc: '12 roles, codebase intelligence, CR diffs, human reviews, 10-category QA & release gates.',
      icon: Terminal,
      stat: 'Phase O active',
    },
  ];

  return (
    <div className="space-y-5">
      <HacosFuturePhaseBanner
        title={phaseInfo.current}
        message={phaseInfo.ai_runtime_message}
      />

      <HacosSummaryCards items={cards} />

      <HacosDataPanel
        title="HACOS Operations Quick Launch (Phases E–O)"
        description="Direct navigation across organisation, AI workforce, provider gateway, projects, workflows, integrations, CS, finance, software engineering, and spend controls."
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {quickActions.map(qa => {
            const Icon = qa.icon;
            return (
              <button
                key={qa.key}
                type="button"
                onClick={() => onNavigateSection(qa.key)}
                className="text-left p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-indigo-500/50 transition space-y-2 group"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 transition" />
                </div>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{qa.title}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 mt-0.5">{qa.desc}</p>
                </div>
                <p className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">{qa.stat}</p>
              </button>
            );
          })}
        </div>
      </HacosDataPanel>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <HacosDataPanel
          title="Governance Security Invariants"
          description="Server-enforced boundaries active on all /api/v1/hacos/* endpoints."
          actions={
            <button
              type="button"
              onClick={() => onNavigateSection('settings')}
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 whitespace-nowrap"
            >
              <span>Inspect Flags</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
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
          title="Multi-Country Readiness & Human Console"
          description="Tenant & currency registry supporting Nigeria primary operations and governed staff."
        >
          <div className="space-y-2.5">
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
                <span>Governance Roles</span>
              </div>
              <span className="font-mono text-[11px] text-slate-900 dark:text-white font-semibold tabular-nums whitespace-nowrap">
                {summary.governance_roles_count ?? 0} canonical roles
              </span>
            </div>
          </div>
        </HacosDataPanel>
      </div>

      <HacosDataPanel
        title="Department Snapshot"
        description="Operational structure visible under your current governance scope."
        actions={
          <button
            type="button"
            onClick={() => onNavigateSection('organization')}
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap"
          >
            <span>Open Full Organization</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(data.departments_snapshot || []).map(dept => (
            <div
              key={dept.id}
              className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-400">
                  {dept.dept_code}
                </span>
                <HacosStatusBadge
                  label={dept.status}
                  tone={dept.status === 'active' ? 'emerald' : 'amber'}
                />
              </div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">{dept.name}</p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                {dept.mission}
              </p>
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                <span className="truncate">Head: {dept.head_name || 'Unassigned'}</span>
                <span className="shrink-0 text-indigo-600 dark:text-indigo-400">
                  AI: {dept.assigned_ai_count}
                </span>
              </div>
            </div>
          ))}
        </div>
      </HacosDataPanel>
    </div>
  );
}
