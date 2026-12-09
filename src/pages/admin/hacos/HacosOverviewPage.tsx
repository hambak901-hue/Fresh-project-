/**
 * @file src/pages/admin/hacos/HacosOverviewPage.tsx
 * Phase C — Executive Overview Page (real database counts + governance invariants + honest 0 AI counters).
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Building2, Users, ShieldCheck, Globe2, Lock, FileCheck2, ArrowRight } from 'lucide-react';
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

  const cards: HacosSummaryCardItem[] = [
    {
      id: 'departments',
      label: actor.is_department_scoped ? 'Scoped Departments' : 'Corporate Departments',
      value: `${data.summary.active_departments_count} / ${data.summary.visible_departments_count}`,
      helper: actor.is_department_scoped
        ? `Restricted to ${actor.scoped_departments.join(', ') || 'assigned units'}`
        : 'Canonical enterprise units seeded',
      icon: Building2,
      tone: 'indigo',
    },
    {
      id: 'roles',
      label: 'Governance Roles',
      value: data.summary.governance_roles_count,
      helper: '9 canonical roles (8 human + 1 locked AI spec)',
      icon: ShieldCheck,
      tone: 'emerald',
    },
    {
      id: 'humans',
      label: 'Console Humans & Scopes',
      value: `${data.summary.active_console_humans_count} / ${data.summary.active_department_scopes_count}`,
      helper: 'Active console staff / assigned dept bindings',
      icon: Users,
      tone: 'default',
    },
    {
      id: 'audit',
      label: 'Audit Chain Events',
      value: data.summary.audit_events_count,
      helper: data.governance_posture.audit_hash_chain_status.verified
        ? `SHA-256 chain verified (${data.governance_posture.audit_hash_chain_status.checked_events} checked)`
        : `Chain mismatch at seq #${data.governance_posture.audit_hash_chain_status.broken_seq}`,
      icon: FileCheck2,
      tone: data.governance_posture.audit_hash_chain_status.verified ? 'emerald' : 'amber',
    },
  ];

  const postureItems = [
    {
      label: 'CEO Authority Bound to Active Super Admin',
      ok: data.governance_posture.ceo_authority_locked_to_superadmin,
    },
    {
      label: 'Chief of Staff CEO-Override Blocked',
      ok: data.governance_posture.chief_of_staff_override_blocked,
    },
    {
      label: 'AI Actor Interactive Login Blocked',
      ok: data.governance_posture.ai_actor_login_blocked,
    },
    {
      label: 'Customer / Portal Role Isolation Active',
      ok: data.governance_posture.portal_role_isolation_active,
    },
  ];

  return (
    <div className="space-y-5">
      <HacosFuturePhaseBanner
        title={data.phase.current}
        message={data.phase.ai_runtime_message}
      />

      <HacosSummaryCards items={cards} />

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
          title="Multi-Country Readiness Baseline"
          description="Tenant & currency registry supporting Nigeria primary operations and future regional rollout."
        >
          <div className="space-y-2.5">
            {data.countries.map(c => (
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

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-300 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>AI Workforce / Model Telemetry (Phase D+)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                {data.summary.provisioned_ai_employees_count} Active / Locked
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
          {data.departments_snapshot.map(dept => (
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
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                Head: {dept.head_name || 'Unassigned'}
              </p>
            </div>
          ))}
        </div>
      </HacosDataPanel>
    </div>
  );
}
