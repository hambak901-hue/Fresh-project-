/**
 * @file src/pages/admin/hacos/HacosWorkspace.tsx
 * Main HACOS Phase E Container Shell managing access context, kill-switch handling, and section routing.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { hacosApi } from '../../../lib/hacos/api';
import { SECTION_REQUIRED_PERMISSION } from '../../../lib/hacos/permissions';
import type {
  HacosAccessContextResponse,
  HacosFeatureFlags,
  HacosSectionKey,
} from '../../../types/hacos';
import { HacosHeader } from '../../../components/hacos/HacosHeader';
import { HacosSectionNav } from '../../../components/hacos/HacosSectionNav';
import { HacosPermissionGuard } from '../../../components/hacos/HacosPermissionGuard';
import {
  HacosAccessDeniedView,
  HacosDisabledModuleView,
  HacosDisabledSubsectionView,
  HacosErrorState,
  HacosLoadingState,
} from '../../../components/hacos/HacosStateViews';
import { HacosOverviewPage } from './HacosOverviewPage';
import { HacosOrganizationPage } from './HacosOrganizationPage';
import { HacosIdentityPage } from './HacosIdentityPage';
import { HacosAiEmployeesPage } from './HacosAiEmployeesPage';
import { HacosAiProvidersPage } from './HacosAiProvidersPage';
import { HacosAiToolsPage } from './HacosAiToolsPage';
import { HacosApprovalsPage } from './HacosApprovalsPage';
import { HacosBudgetsUsagePage } from './HacosBudgetsUsagePage';
import { HacosSettingsPage } from './HacosSettingsPage';
import { HacosAuditPreviewPanel } from './HacosAuditPreviewPanel';
import { HacosCommercialPage } from './HacosCommercialPage';
import { HacosDeveloperWorkforcePage } from './HacosDeveloperWorkforcePage';
import { HacosKnowledgeRepositoryPage } from './HacosKnowledgeRepositoryPage';
import { HacosCommandCentrePage } from './HacosCommandCentrePage';
import { HacosTasksProjectsPage } from './HacosTasksProjectsPage';
import { HacosDepartmentWorkflowsPage } from './HacosDepartmentWorkflowsPage';
import { HacosIntegrationsPage } from './HacosIntegrationsPage';
import { HacosCustomerServicePage } from './HacosCustomerServicePage';
import { HacosFinancePage } from './HacosFinancePage';
import { HacosReportsAutomationPage } from './HacosReportsAutomationPage';
import { HacosSecurityCompliancePage } from './HacosSecurityCompliancePage';
import { HacosPerformanceResiliencePage } from './HacosPerformanceResiliencePage';
import { HacosOperationsPage } from './HacosOperationsPage';
import { HacosScaleMultiTenantPage } from './HacosScaleMultiTenantPage';
import { HacosOpsMemoryPanel } from '../../../components/hacos/HacosOpsMemoryPanel';

interface HacosWorkspaceProps {
  section?: HacosSectionKey;
  onSelectSection?: (sec: HacosSectionKey) => void;
}

const SECTION_LABELS: Record<HacosSectionKey, string> = {
  overview: 'Overview',
  command_centre: 'Chief of Staff & CEO Command Centre',
  tasks_projects: 'Tasks & Projects Engine',
  department_workflows: 'Department Workflows & Role Templates',
  business_integrations: 'Business Integration Adapters',
  customer_service: 'Customer Service Intelligence',
  finance_recon: 'Finance & Reconciliation Governance',
  reports_automation: 'Reporting, Schedules & Automation',
  security_compliance: 'Security, Privacy & Compliance',
  performance_resilience: 'Performance, Reliability & Resilience',
  operations_ops: 'Production Operations & Runbooks',
  scale_multitenancy: 'Scale, Multi-Tenant & Multi-Country Readiness',
  organization: 'Organization & Roles',
  identity: 'Identity & Access',
  ai_employees: 'AI Employees',
  ai_providers: 'AI Providers & Models',
  ai_tools: 'AI Tool Registry',
  approvals: 'Governance Approvals',
  budgets_usage: 'Budgets & Usage',
  knowledge: 'Knowledge Repository',
  commercial_admin: 'Commercial AI & Billing',
  developer_workforce: 'Developer Workforce',
  settings: 'Settings & Feature Flags',
  audit_preview: 'Audit Ledger',
};

export function HacosWorkspace({
  section = 'overview',
  onSelectSection,
}: HacosWorkspaceProps) {
  const [activeSection, setActiveSection] = useState<HacosSectionKey>(section);
  const [selectedDeptCode, setSelectedDeptCode] = useState<string | null>(null);
  const [context, setContext] = useState<HacosAccessContextResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deniedMsg, setDeniedMsg] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  useEffect(() => {
    setActiveSection(section);
  }, [section]);

  const loadContext = useCallback(async () => {
    setLoading(true);
    setError(null);
    setDeniedMsg(null);
    try {
      const res = await hacosApi.getAccessContext();
      setContext(res);
    } catch (err: any) {
      if (err?.statusCode === 403) {
        setDeniedMsg(err?.message || 'Access denied to HACOS governance workspace.');
      } else {
        setError(err?.message || 'Failed to resolve HACOS governance context.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const handleNavigateSection = (nextSec: HacosSectionKey) => {
    if (nextSec !== 'organization') {
      setSelectedDeptCode(null);
    }
    setActiveSection(nextSec);
    if (onSelectSection) {
      onSelectSection(nextSec);
    }
  };

  const handleOpenDepartment = (deptCode: string) => {
    setSelectedDeptCode(deptCode);
    setActiveSection('organization');
    if (onSelectSection) {
      onSelectSection('organization');
    }
  };

  const handleRefresh = () => {
    loadContext();
    setRefreshSignal(s => s + 1);
  };

  const handleFlagsUpdated = (updatedFlags: HacosFeatureFlags) => {
    setContext(prev => (prev ? { ...prev, feature_flags: updatedFlags } : prev));
    setRefreshSignal(s => s + 1);
  };

  if (loading) {
    return <HacosLoadingState label="Resolving HACOS governance access context..." />;
  }

  if (deniedMsg) {
    return <HacosAccessDeniedView title="HACOS Access Restricted" message={deniedMsg} />;
  }

  if (error || !context) {
    return <HacosErrorState message={error || 'Unable to load HACOS context.'} onRetry={loadContext} />;
  }

  const { actor, capabilities, feature_flags: flags } = context;
  const masterEnabled = Boolean(flags.hacos_master_enabled);
  const subsectionEnabled = Boolean(flags.subsections[activeSection]);
  const isCeoSettingsRecovery = activeSection === 'settings' && actor.is_ceo;

  return (
    <div className="space-y-5">
      <HacosHeader
        section={activeSection}
        actor={actor}
        flags={flags}
        refreshing={loading}
        onRefresh={handleRefresh}
        onNavigateSection={handleNavigateSection}
      />

      <HacosSectionNav
        activeSection={activeSection}
        actor={actor}
        capabilities={capabilities}
        flags={flags}
        onSelectSection={handleNavigateSection}
      />

      {!masterEnabled && !isCeoSettingsRecovery ? (
        <HacosDisabledModuleView
          isCeo={actor.is_ceo}
          onOpenSettings={() => handleNavigateSection('settings')}
        />
      ) : !subsectionEnabled && !isCeoSettingsRecovery ? (
        <HacosDisabledSubsectionView
          subsectionLabel={SECTION_LABELS[activeSection]}
          isCeo={actor.is_ceo}
          onOpenSettings={() => handleNavigateSection('settings')}
        />
      ) : (
        <HacosPermissionGuard
          actor={actor}
          permission={SECTION_REQUIRED_PERMISSION[activeSection]}
        >
          {activeSection === 'overview' && (
            <HacosOverviewPage
              actor={actor}
              capabilities={capabilities}
              flags={flags}
              refreshSignal={refreshSignal}
              onNavigateSection={handleNavigateSection}
              onOpenDepartment={handleOpenDepartment}
            />
          )}
          {activeSection === 'command_centre' && (
            <HacosCommandCentrePage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
              onNavigateSection={handleNavigateSection}
            />
          )}
          {activeSection === 'tasks_projects' && (
            <HacosTasksProjectsPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'department_workflows' && (
            <HacosDepartmentWorkflowsPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'business_integrations' && (
            <HacosIntegrationsPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'customer_service' && (
            <HacosCustomerServicePage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'finance_recon' && (
            <HacosFinancePage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'reports_automation' && (
            <HacosReportsAutomationPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'security_compliance' && (
            <HacosSecurityCompliancePage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'performance_resilience' && (
            <HacosPerformanceResiliencePage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'operations_ops' && (
            <HacosOperationsPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'scale_multitenancy' && (
            <HacosScaleMultiTenantPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'organization' && (
            <HacosOrganizationPage
              actor={actor}
              refreshSignal={refreshSignal}
              initialDepartmentCode={selectedDeptCode}
              onConsumedInitialDepartment={() => setSelectedDeptCode(null)}
            />
          )}
          {activeSection === 'identity' && (
            <HacosIdentityPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'ai_employees' && (
            <HacosAiEmployeesPage actor={actor} refreshSignal={refreshSignal} />
          )}
          {activeSection === 'ai_providers' && (
            <HacosAiProvidersPage actor={actor} refreshSignal={refreshSignal} />
          )}
          {activeSection === 'ai_tools' && (
            <HacosAiToolsPage actor={actor} refreshSignal={refreshSignal} />
          )}
          {activeSection === 'approvals' && (
            <HacosApprovalsPage actor={actor} refreshSignal={refreshSignal} />
          )}
          {activeSection === 'budgets_usage' && (
            <HacosBudgetsUsagePage actor={actor} refreshSignal={refreshSignal} />
          )}
          {activeSection === 'knowledge' && (
            <div className="space-y-5">
              <HacosOpsMemoryPanel
                actor={actor}
                refreshSignal={refreshSignal}
                initialTab="index"
              />
              <HacosKnowledgeRepositoryPage
                actor={actor}
                capabilities={capabilities}
                refreshSignal={refreshSignal}
              />
            </div>
          )}
          {activeSection === 'commercial_admin' && (
            <HacosCommercialPage
              actor={actor}
              capabilities={capabilities}
              refreshSignal={refreshSignal}
            />
          )}
          {activeSection === 'developer_workforce' && (
            <div className="space-y-5">
              <HacosOpsMemoryPanel
                actor={actor}
                refreshSignal={refreshSignal}
                initialTab="workflows"
              />
              <HacosDeveloperWorkforcePage
                actor={actor}
                capabilities={capabilities}
                refreshSignal={refreshSignal}
              />
            </div>
          )}
          {activeSection === 'settings' && (
            <HacosSettingsPage
              actor={actor}
              refreshSignal={refreshSignal}
              onFlagsUpdated={handleFlagsUpdated}
            />
          )}
          {activeSection === 'audit_preview' && (
            <HacosAuditPreviewPanel refreshSignal={refreshSignal} />
          )}
        </HacosPermissionGuard>
      )}
    </div>
  );
}

export default HacosWorkspace;
