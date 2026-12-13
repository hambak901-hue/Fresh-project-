/**
 * @file src/components/hacos/HacosBreadcrumbs.tsx
 */

import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { HacosSectionKey } from '../../types/hacos';

const SECTION_TITLES: Record<HacosSectionKey, string> = {
  overview: 'Overview',
  command_centre: 'CEO Command Centre',
  tasks_projects: 'Tasks & Projects',
  department_workflows: 'Department Workflows & Templates',
  business_integrations: 'Business Integrations',
  customer_service: 'Customer Service Intelligence',
  finance_recon: 'Finance & Reconciliation',
  reports_automation: 'Reporting & Automation',
  security_compliance: 'Security, Privacy & Compliance',
  performance_resilience: 'Performance, Reliability & Resilience',
  operations_ops: 'Production Operations & Runbooks',
  scale_multitenancy: 'Scale, Multi-Tenant & Countries',
  organization: 'Organization & Roles',
  identity: 'Identity & Access',
  ai_employees: 'AI Employees',
  ai_providers: 'AI Providers & Models',
  ai_tools: 'AI Tool Registry',
  approvals: 'Governance Approvals',
  budgets_usage: 'Budgets & Usage',
  knowledge: 'Corporate Knowledge',
  commercial_admin: 'Commercial AI & Billing',
  developer_workforce: 'Developer Workforce',
  settings: 'Settings & Feature Flags',
  audit_preview: 'Audit Ledger',
};

interface HacosBreadcrumbsProps {
  section: HacosSectionKey;
  detailLabel?: string | null;
  onNavigateSection: (sec: HacosSectionKey) => void;
}

export function HacosBreadcrumbs({ section, detailLabel, onNavigateSection }: HacosBreadcrumbsProps) {
  return (
    <nav aria-label="HACOS Breadcrumb" className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 flex-wrap">
      <span>Admin Console</span>
      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      <button
        type="button"
        onClick={() => onNavigateSection('overview')}
        className="hover:text-slate-900 dark:hover:text-white transition whitespace-nowrap"
      >
        HACOS Executive OS
      </button>
      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      <button
        type="button"
        onClick={() => onNavigateSection(section)}
        className={`whitespace-nowrap ${
          detailLabel
            ? 'hover:text-slate-900 dark:hover:text-white transition'
            : 'text-slate-900 dark:text-white font-semibold'
        }`}
      >
        {SECTION_TITLES[section]}
      </button>
      {detailLabel && (
        <>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="text-slate-900 dark:text-white font-semibold whitespace-nowrap">{detailLabel}</span>
        </>
      )}
    </nav>
  );
}
