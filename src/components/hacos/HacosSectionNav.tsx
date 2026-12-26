/**
 * @file src/components/hacos/HacosSectionNav.tsx
 */

import React from 'react';
import {
  LayoutDashboard,
  Building2,
  KeyRound,
  Bot,
  Cpu,
  Wrench,
  CheckCircle2,
  Wallet,
  SlidersHorizontal,
  FileCheck2,
  Lock,
  Terminal,
  Store,
  BookOpen,
  Crown,
  FolderKanban,
  Workflow,
  Plug,
  Headset,
  Scale,
  BarChart3,
  ShieldCheck,
  Activity,
  ClipboardCheck,
  Globe2,
  RefreshCw,
} from 'lucide-react';
import type { HacosActorContext, HacosCapabilities, HacosFeatureFlags, HacosSectionKey } from '../../types/hacos';

interface HacosSectionNavProps {
  activeSection: HacosSectionKey;
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  flags: HacosFeatureFlags;
  onSelectSection: (sec: HacosSectionKey) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

const NAV_ITEMS: Array<{
  key: HacosSectionKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  capKey: keyof HacosCapabilities;
}> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard, capKey: 'can_view_overview' },
  { key: 'command_centre', label: 'CEO Command Centre', icon: Crown, capKey: 'can_view_command_centre' },
  { key: 'tasks_projects', label: 'Tasks & Projects', icon: FolderKanban, capKey: 'can_view_projects' },
  { key: 'department_workflows', label: 'Dept Workflows & Templates', icon: Workflow, capKey: 'can_view_workflows' },
  { key: 'business_integrations', label: 'Business Integrations', icon: Plug, capKey: 'can_view_integrations' },
  { key: 'customer_service', label: 'Customer Service AI', icon: Headset, capKey: 'can_view_cs' },
  { key: 'finance_recon', label: 'Finance & Recon', icon: Scale, capKey: 'can_view_finance' },
  { key: 'reports_automation', label: 'Reporting & Automation', icon: BarChart3, capKey: 'can_view_reports' },
  { key: 'security_compliance', label: 'Security & Compliance', icon: ShieldCheck, capKey: 'can_view_security' },
  { key: 'performance_resilience', label: 'Perf & Resilience', icon: Activity, capKey: 'can_view_resilience' },
  { key: 'operations_ops', label: 'Production Operations', icon: ClipboardCheck, capKey: 'can_view_ops' },
  { key: 'scale_multitenancy', label: 'Scale & Multi-Tenant', icon: Globe2, capKey: 'can_view_platform_scale' },
  { key: 'organization', label: 'Organization & Roles', icon: Building2, capKey: 'can_view_organization' },
  { key: 'identity', label: 'Identity & Access', icon: KeyRound, capKey: 'can_view_identity' },
  { key: 'ai_employees', label: 'AI Employees', icon: Bot, capKey: 'can_view_ai_employees' },
  { key: 'ai_providers', label: 'AI Providers & Models', icon: Cpu, capKey: 'can_view_models' },
  { key: 'ai_tools', label: 'AI Tools', icon: Wrench, capKey: 'can_view_tools' },
  { key: 'approvals', label: 'Approvals', icon: CheckCircle2, capKey: 'can_view_approvals' },
  { key: 'budgets_usage', label: 'Budgets & Usage', icon: Wallet, capKey: 'can_view_budgets' },
  { key: 'knowledge', label: 'Knowledge Repository', icon: BookOpen, capKey: 'can_view_knowledge' },
  { key: 'commercial_admin', label: 'Commercial AI & Billing', icon: Store, capKey: 'can_view_commercial' },
  { key: 'developer_workforce', label: 'Developer Workforce', icon: Terminal, capKey: 'can_view_developer' },
  { key: 'settings', label: 'Settings & Flags', icon: SlidersHorizontal, capKey: 'can_view_settings' },
  { key: 'audit_preview', label: 'Audit Ledger', icon: FileCheck2, capKey: 'can_read_audit' },
];

export function HacosSectionNav({
  activeSection,
  actor,
  capabilities,
  flags,
  onSelectSection,
  onRefresh,
  refreshing = false,
}: HacosSectionNavProps) {
  const visibleItems = NAV_ITEMS.filter(item => Boolean(capabilities[item.capKey]));
  const activeItem = visibleItems.find(item => item.key === activeSection) || visibleItems[0];
  const ActiveIcon = activeItem?.icon || LayoutDashboard;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 flex items-center justify-between gap-2">
      {/* Compact mobile section switcher so Overview & content stay above the fold */}
      <div className="sm:hidden flex-1 min-w-0 flex items-center gap-2 p-0.5">
        <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
          <ActiveIcon className="w-4 h-4" />
        </div>
        <select
          aria-label="HACOS Section Navigation"
          value={activeSection}
          onChange={e => onSelectSection(e.target.value as HacosSectionKey)}
          className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          {visibleItems.map(item => {
            const subsectionEnabled = Boolean(flags.subsections[item.key]);
            const isCeoRecovery = item.key === 'settings' && actor.is_ceo;
            const disabled = !flags.hacos_master_enabled && !isCeoRecovery;
            return (
              <option key={item.key} value={item.key} disabled={disabled}>
                {item.label}{!subsectionEnabled ? ' (Disabled)' : ''}
              </option>
            );
          })}
        </select>
      </div>

      {/* Tablet & desktop full navigation */}
      <div className="hidden sm:flex sm:flex-wrap items-center gap-1.5 flex-1 min-w-0">
        {visibleItems.map(item => {
          const Icon = item.icon;
          const subsectionEnabled = Boolean(flags.subsections[item.key]);
          const isCeoRecovery = item.key === 'settings' && actor.is_ceo;
          const disabled = !flags.hacos_master_enabled && !isCeoRecovery;
          const isActive = activeSection === item.key;

          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectSection(item.key)}
              disabled={disabled}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{item.label}</span>
              {!subsectionEnabled && (
                <Lock className="w-3 h-3 text-amber-500 shrink-0" aria-label="Subsection disabled" />
              )}
            </button>
          );
        })}
      </div>

      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh"
          title="Refresh"
          className="px-2.5 sm:px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      )}
    </div>
  );
}
