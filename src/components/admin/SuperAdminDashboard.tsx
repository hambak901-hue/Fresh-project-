/**
 * @file SuperAdminDashboard.tsx
 * Phase 4 Super Admin Dashboard and Global Management container shell.
 * Provides complete administrative control over customers, manual funding,
 * global website CMS, customer dashboard modules, staff RBAC, service pricing & catalogs, and audit logs.
 */

import React, { Suspense, useState, useEffect, useRef } from 'react';
import { lazyRetry } from '../../lib/lazyWithRetry';
import { useAuth, MfaChallengeRequiredError } from '../../context/AuthContext';
import { useCms } from '../../context/CmsContext';
import { api } from '../../lib/api';
import { navHistory, useBackOverlay } from '../../lib/navigationHistory';
import {
  DASHBOARD_CATALOG_FALLBACK,
  getDashboardLabel,
  getRoleLabel,
  isConsoleRole as checkConsoleRole,
  shouldRouteToConsole,
} from '../../lib/roles';
import { DashboardKey, ManualFulfilmentSectionKey, MfaChallengeResponse, RoleDashboardConfig } from '../../types';
import { ThemeToggle } from '../ThemeToggle';
import { BrandLogo } from '../common/BrandLogo';
import { InstallAppButton } from '../pwa/InstallPromptSystem';
import {
  LayoutDashboard,
  Users,
  Clock,
  Globe,
  Layers,
  Cpu,
  ShieldAlert,
  FileText,
  Shield,
  ShieldCheck,
  Menu,
  X,
  ChevronRight,
  LogOut,
  ExternalLink,
  Sparkles,
  RefreshCw,
  Wallet,
  UserCheck,
  Tv,
  ShoppingBag,
  GraduationCap,
  BarChart3,
  Server,
  Mail,
  MessageSquare,
  Lock,
  AlertCircle,
  Loader2,
  ArrowRight,
  LifeBuoy,
  Bell,
  Sliders,
  Eye,
  EyeOff,
  Activity,
  KeyRound,
  Send,
  CheckCircle2,
  ArrowLeft,
  UserPlus,
  Gift,
  Banknote,
  Fingerprint,
  TrendingUp,
  Receipt,
  Store,
  Boxes,
  Scale,
  BookOpen,
  BarChart2,
  Settings,
  Printer,
  Landmark,
  ClipboardCheck,
  UserMinus,
  FileSearch,
  MessageSquareWarning,
  XCircle,
  History,
  ListChecks,
  Bot,
  Wrench,
  Terminal,
  Crown,
  FolderKanban,
  Workflow,
  Plug,
  Headset,
  ChevronDown,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  Briefcase,
} from 'lucide-react';
import {
  canAccessManualSection,
  hasManualPermission,
} from '../../lib/manualPermissions';

import type { AccountingModuleKey } from './accounting/BusinessManagementAccounting';

// Code-split admin modules so admin tabs and heavy analytics load on demand
const AdminOverview = lazyRetry(() => import('./AdminOverview'), 'AdminOverview');
const CustomerManagement = lazyRetry(() => import('./CustomerManagement'), 'CustomerManagement');
const ManualFundingQueue = lazyRetry(() => import('./ManualFundingQueue'), 'ManualFundingQueue');
const WebsiteManagement = lazyRetry(() => import('./WebsiteManagement'), 'WebsiteManagement');
const DashboardModuleManagement = lazyRetry(() => import('./DashboardModuleManagement'), 'DashboardModuleManagement');
const ServiceManagement = lazyRetry(() => import('./ServiceManagement'), 'ServiceManagement');
const StaffPermissionsManagement = lazyRetry(() => import('./StaffPermissionsManagement'), 'StaffPermissionsManagement');
const AuditLogsViewer = lazyRetry(() => import('./AuditLogsViewer'), 'AuditLogsViewer');
const FootprintsManagement = lazyRetry(() => import('./FootprintsManagement'), 'FootprintsManagement');
const DigitalServicesManagement = lazyRetry(() => import('./DigitalServicesManagement'), 'DigitalServicesManagement');
const StoreManagement = lazyRetry(() => import('./StoreManagement'), 'StoreManagement');
const AcademyManagement = lazyRetry(() => import('./AcademyManagement'), 'AcademyManagement');
const ReportsManagement = lazyRetry(() => import('./ReportsManagement'), 'ReportsManagement');
const SmtpSettings = lazyRetry(() => import('./SmtpSettings'), 'SmtpSettings');
const EmailTemplatesManagement = lazyRetry(() => import('./EmailTemplatesManagement'), 'EmailTemplatesManagement');
const SmsSettingsManagement = lazyRetry(() => import('./SmsSettingsManagement'), 'SmsSettingsManagement');
const AdminKycManagement = lazyRetry(() => import('./AdminKycManagement'), 'AdminKycManagement');
const SupportManagement = lazyRetry(() => import('./SupportManagement'), 'SupportManagement');
const NotificationManagement = lazyRetry(() => import('./NotificationManagement'), 'NotificationManagement');
const GlobalSettingsManagement = lazyRetry(() => import('./GlobalSettingsManagement'), 'GlobalSettingsManagement');
const ModificationManagement = lazyRetry(() => import('./ModificationManagement'), 'ModificationManagement');
const EnrolmentManagement = lazyRetry(() => import('./EnrolmentManagement'), 'EnrolmentManagement');
const AdminReferralCentre = lazyRetry(() => import('./AdminReferralCentre'), 'AdminReferralCentre');
const AdminWithdrawalCentre = lazyRetry(() => import('./AdminWithdrawalCentre'), 'AdminWithdrawalCentre');
const AdminSecurityPinManagement = lazyRetry(() => import('./AdminSecurityPinManagement'), 'AdminSecurityPinManagement');
const BusinessManagementAccounting = lazyRetry(() => import('./accounting/BusinessManagementAccounting'), 'BusinessManagementAccounting');
const AdminPrintingManagement = lazyRetry(() => import('./AdminPrintingManagement'), 'AdminPrintingManagement');
const PaystackDvaManagement = lazyRetry(() => import('./PaystackDvaManagement'), 'PaystackDvaManagement');
const HambakManualDashboard = lazyRetry(() => import('./HambakManualDashboard'), 'HambakManualDashboard');
const ManualProviderCostManagement = lazyRetry(() => import('./ManualProviderCostManagement'), 'ManualProviderCostManagement');
const NecoAdminFulfilmentSection = lazyRetry(() => import('./NecoAdminFulfilmentSection'), 'NecoAdminFulfilmentSection');
const NecoCatalogAdminSection = lazyRetry(() => import('./NecoCatalogAdminSection'), 'NecoCatalogAdminSection');
const AdminNinBvnOperationsSection = lazyRetry(
  () => import('./AdminNinBvnOperationsSection'),
  'AdminNinBvnOperationsSection'
);
const ServiceVisibilityControl = lazyRetry(
  () => import('./ServiceVisibilityControl'),
  'ServiceVisibilityControl'
);
const HacosWorkspace = lazyRetry(() => import('../../pages/admin/hacos/HacosWorkspace'), 'HacosWorkspace');
const DeveloperApiManagementPage = lazyRetry(
  () => import('../../pages/admin/DeveloperApiManagementPage'),
  'DeveloperApiManagementPage'
);
const PrivateAiStudioPage = lazyRetry(
  () => import('../../pages/admin/PrivateAiStudioPage'),
  'PrivateAiStudioPage'
);
const CeoActionRegister = lazyRetry(
  () => import('./CeoActionRegister'),
  'CeoActionRegister'
);

interface SuperAdminDashboardProps {
  onSwitchToCustomerPortal: () => void;
  onSwitchToPublic: () => void;
  onSwitchToPhaseConsole?: () => void;
  onLaunchPreview?: (dashboardKey: string, mode?: 'published' | 'draft') => void;
  previewConfig?: RoleDashboardConfig | null;
  previewDashboardKey?: DashboardKey | null;
  isPreviewMode?: boolean;
  sessionNotice?: string | null;
}

export type AdminTabKey =
  | 'overview'
  | 'customers'
  | 'funding'
  | 'paystack_dva'
  | 'footprints'
  | 'support_admin'
  | 'notifications_admin'
  | 'global_settings'
  | 'website'
  | 'modules'
  | 'services'
  | 'manual_cost_management'
  | 'hambak_manual'
  | 'hm_overview'
  | 'hm_queue'
  | 'hm_my_assigned'
  | 'hm_unassigned'
  | 'hm_doc_review'
  | 'hm_clarifications'
  | 'hm_result_verification'
  | 'hm_completion_approval'
  | 'hm_completed'
  | 'hm_rejected_cancelled'
  | 'hm_history'
  | 'hm_staff_workload'
  | 'neco_admin'
  | 'neco_catalog'
  | 'printing'
  | 'modifications_admin'
  | 'enrolments_admin'
  | 'additional_admin'
  | 'nin_bvn_ops'
  | 'service_visibility'
  | 'digital_services'
  | 'store_admin'
  | 'academy_admin'
  | 'referrals_admin'
  | 'withdrawals_admin'
  | 'reports_admin'
  | 'smtp'
  | 'email_templates'
  | 'sms'
  | 'staff'
  | 'kyc_admin'
  | 'security_admin'
  | 'audit'
  | 'acc_overview'
  | 'acc_website'
  | 'acc_liabilities'
  | 'acc_expenses_income'
  | 'acc_physical_sales'
  | 'acc_inventory'
  | 'acc_reconciliation'
  | 'acc_ledger'
  | 'acc_analytics'
  | 'acc_daily_report'
  | 'acc_config'
  | 'hacos_overview'
  | 'hacos_command_centre'
  | 'hacos_tasks_projects'
  | 'hacos_department_workflows'
  | 'hacos_business_integrations'
  | 'hacos_customer_service'
  | 'hacos_finance_recon'
  | 'hacos_reports_automation'
  | 'hacos_security_compliance'
  | 'hacos_performance_resilience'
  | 'hacos_operations_ops'
  | 'hacos_scale_multi_tenant'
  | 'hacos_organization'
  | 'hacos_identity'
  | 'hacos_ai_employees'
  | 'hacos_ai_providers'
  | 'hacos_ai_tools'
  | 'hacos_approvals'
  | 'hacos_budgets'
  | 'hacos_knowledge'
  | 'hacos_commercial'
  | 'hacos_developer'
  | 'hacos_settings'
  | 'hacos_audit'
  | 'developer_api_mgmt'
  | 'private_ai_studio'
  | 'ceo_action_register';

interface AdminNavItem {
  id: AdminTabKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  badge?: string;
  permission?: string;
  permissionsAny?: string[];
  superAdminOnly?: boolean;
  subGroup?: string;
}

interface AdminNavSection {
  title: string;
  icon?: React.FC<{ className?: string }>;
  items: AdminNavItem[];
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class AdminErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Admin Module Error caught by boundary:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 max-w-xl mx-auto my-8 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-500/30 rounded-2xl text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Module Display Error</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-mono">
            {this.state.error?.message || 'An unexpected rendering error occurred in this module.'}
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <button
              onClick={() => this.setState({ hasError: false, error: null })}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-xl flex items-center gap-2 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Module</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function isInternalConsoleRole(role?: string | null): boolean {
  return checkConsoleRole(role);
}

function resolveConfiguredConsoleTab(defaultTab?: string): AdminTabKey | null {
  const raw = (defaultTab || '').trim().toLowerCase();
  if (!raw) return null;
  const map: Record<string, AdminTabKey> = {
    overview: 'overview',
    dashboard: 'overview',
    customers: 'customers',
    funding: 'funding',
    paystack_dva: 'paystack_dva',
    support_admin: 'support_admin',
    support: 'support_admin',
    reports_admin: 'reports_admin',
    reports: 'reports_admin',
    printing_admin: 'printing',
    printing: 'printing',
    modifications_admin: 'modifications_admin',
    enrolments_admin: 'enrolments_admin',
    additional_admin: 'additional_admin',
    additional_services: 'additional_admin',
    nin_bvn_ops: 'nin_bvn_ops',
    admin_nin_bvn_ops: 'nin_bvn_ops',
    admin_ops_wallet: 'nin_bvn_ops',
    digital_services: 'digital_services',
    store_admin: 'store_admin',
    academy_admin: 'academy_admin',
    academy: 'academy_admin',
    kyc_admin: 'kyc_admin',
    kyc: 'kyc_admin',
    accounting: 'acc_overview',
    acc_overview: 'acc_overview',
    acc_website: 'acc_website',
    acc_liabilities: 'acc_liabilities',
    acc_expenses_income: 'acc_expenses_income',
    acc_physical_sales: 'acc_physical_sales',
    acc_inventory: 'acc_inventory',
    acc_reconciliation: 'acc_reconciliation',
    acc_ledger: 'acc_ledger',
    acc_analytics: 'acc_analytics',
    acc_daily_report: 'acc_daily_report',
    acc_config: 'acc_config',
    services: 'services',
    manual_cost_management: 'manual_cost_management',
    manual_costs: 'manual_cost_management',
    provider_price_audit: 'manual_cost_management',
    hambak_manual: 'hm_overview',
    manual_fulfilment: 'hm_overview',
    neco_admin: 'neco_admin',
    neco_catalog: 'neco_catalog',
    hm_overview: 'hm_overview',
    hm_queue: 'hm_queue',
    hm_my_assigned: 'hm_my_assigned',
    hm_unassigned: 'hm_unassigned',
    hm_doc_review: 'hm_doc_review',
    hm_clarifications: 'hm_clarifications',
    hm_result_verification: 'hm_result_verification',
    hm_completion_approval: 'hm_completion_approval',
    hm_completed: 'hm_completed',
    hm_rejected_cancelled: 'hm_rejected_cancelled',
    hm_history: 'hm_history',
    hm_staff_workload: 'hm_staff_workload',
    referrals_admin: 'referrals_admin',
    withdrawals_admin: 'withdrawals_admin',
    notifications_admin: 'notifications_admin',
    smtp: 'smtp',
    email_templates: 'email_templates',
    sms: 'sms',
    global_settings: 'global_settings',
    website: 'website',
    cms: 'website',
    staff: 'staff',
    modules: 'modules',
    security_audit: 'audit',
    security_admin: 'security_admin',
    audit: 'audit',
    footprints: 'footprints',
    hacos: 'hacos_overview',
    hacos_overview: 'hacos_overview',
    hacos_command_centre: 'hacos_command_centre',
    command_centre: 'hacos_command_centre',
    hacos_tasks_projects: 'hacos_tasks_projects',
    tasks_projects: 'hacos_tasks_projects',
    hacos_department_workflows: 'hacos_department_workflows',
    department_workflows: 'hacos_department_workflows',
    hacos_business_integrations: 'hacos_business_integrations',
    business_integrations: 'hacos_business_integrations',
    hacos_customer_service: 'hacos_customer_service',
    customer_service: 'hacos_customer_service',
    hacos_finance_recon: 'hacos_finance_recon',
    finance_recon: 'hacos_finance_recon',
    hacos_reports_automation: 'hacos_reports_automation',
    reports_automation: 'hacos_reports_automation',
    hacos_security_compliance: 'hacos_security_compliance',
    security_compliance: 'hacos_security_compliance',
    hacos_performance_resilience: 'hacos_performance_resilience',
    performance_resilience: 'hacos_performance_resilience',
    hacos_operations_ops: 'hacos_operations_ops',
    operations_ops: 'hacos_operations_ops',
    hacos_scale_multi_tenant: 'hacos_scale_multi_tenant',
    scale_multitenancy: 'hacos_scale_multi_tenant',
    hacos_organization: 'hacos_organization',
    hacos_identity: 'hacos_identity',
    hacos_ai_employees: 'hacos_ai_employees',
    hacos_ai_providers: 'hacos_ai_providers',
    hacos_ai_tools: 'hacos_ai_tools',
    hacos_approvals: 'hacos_approvals',
    hacos_budgets: 'hacos_budgets',
    hacos_budgets_usage: 'hacos_budgets',
    hacos_knowledge: 'hacos_knowledge',
    hacos_commercial: 'hacos_commercial',
    hacos_commercial_admin: 'hacos_commercial',
    hacos_developer: 'hacos_developer',
    hacos_developer_workforce: 'hacos_developer',
    hacos_settings: 'hacos_settings',
    hacos_audit: 'hacos_audit',
    developer_api: 'developer_api_mgmt',
    developer_api_mgmt: 'developer_api_mgmt',
    developer_api_management: 'developer_api_mgmt',
    public_api_admin: 'developer_api_mgmt',
    private_ai_studio: 'private_ai_studio',
    ai_studio: 'private_ai_studio',
    llm_studio: 'private_ai_studio',
    ceo_action_register: 'ceo_action_register',
    ceo_register: 'ceo_action_register',
    action_register: 'ceo_action_register',
  };
  return map[raw] || null;
}

const CONSOLE_TAB_MODULE_MAP: Record<string, string> = {
  overview: 'overview',
  customers: 'customers',
  funding: 'funding',
  paystack_dva: 'funding',
  support_admin: 'support_admin',
  reports_admin: 'reports_admin',
  printing: 'printing_admin',
  academy_admin: 'academy_admin',
  kyc_admin: 'kyc_admin',
  services: 'services',
  neco_catalog: 'services',
  manual_cost_management: 'services',
  modifications_admin: 'services',
  enrolments_admin: 'services',
  additional_admin: 'services',
  nin_bvn_ops: 'services',
  digital_services: 'services',
  store_admin: 'services',
  referrals_admin: 'referrals_admin',
  withdrawals_admin: 'referrals_admin',
  notifications_admin: 'notifications_admin',
  website: 'cms',
  staff: 'staff',
  modules: 'modules',
  security_admin: 'security_audit',
  audit: 'security_audit',
  footprints: 'security_audit',
  hacos_overview: 'hacos',
  hacos_command_centre: 'hacos',
  hacos_tasks_projects: 'hacos',
  hacos_department_workflows: 'hacos',
  hacos_business_integrations: 'hacos',
  hacos_customer_service: 'hacos',
  hacos_finance_recon: 'hacos',
  hacos_reports_automation: 'hacos',
  hacos_security_compliance: 'hacos',
  hacos_performance_resilience: 'hacos',
  hacos_operations_ops: 'hacos',
  hacos_scale_multi_tenant: 'hacos',
  hacos_organization: 'hacos',
  hacos_identity: 'hacos',
  hacos_ai_employees: 'hacos',
  hacos_ai_providers: 'hacos',
  hacos_ai_tools: 'hacos',
  hacos_approvals: 'hacos',
  hacos_budgets: 'hacos',
  hacos_knowledge: 'hacos',
  hacos_commercial: 'hacos',
  hacos_developer: 'hacos',
  hacos_settings: 'hacos',
  hacos_audit: 'hacos',
  developer_api_mgmt: 'hacos',
};

const CONSOLE_TAB_REQUIRED_PERMS: Record<string, string[]> = {
  customers: ['customers'],
  funding: ['wallet'],
  paystack_dva: ['wallet'],
  support_admin: ['support'],
  reports_admin: ['reports'],
  acc_overview: ['accounting', 'reports'],
  acc_website: ['accounting'],
  acc_liabilities: ['accounting', 'wallet'],
  acc_expenses_income: ['accounting', 'accounting_physical'],
  acc_physical_sales: ['accounting', 'accounting_physical'],
  acc_inventory: ['accounting', 'accounting_physical', 'accounting_reconcile'],
  acc_reconciliation: ['accounting', 'accounting_reconcile'],
  acc_ledger: ['accounting', 'accounting_reconcile'],
  acc_analytics: ['accounting', 'reports'],
  acc_daily_report: ['accounting', 'accounting_config'],
  acc_config: ['accounting', 'accounting_config'],
  services: ['services'],
  manual_cost_management: ['routing_config'],
  hambak_manual: ['manual_fulfilment'],
  neco_admin: ['manual_fulfilment'],
  neco_catalog: ['services'],
  printing: ['printing', 'printing_pricing'],
  modifications_admin: ['services'],
  enrolments_admin: ['services'],
  additional_admin: ['services'],
  nin_bvn_ops: ['services'],
  digital_services: ['services'],
  store_admin: ['services'],
  academy_admin: ['services', 'academy'],
  referrals_admin: ['referrals'],
  withdrawals_admin: ['withdrawals'],
  notifications_admin: ['notifications'],
  smtp: ['settings'],
  email_templates: ['settings'],
  sms: ['settings'],
  global_settings: ['settings'],
  website: ['cms'],
  modules: ['settings'],
  footprints: ['audit'],
  kyc_admin: ['kyc'],
  security_admin: ['security', 'pin_security'],
  staff: ['staff'],
  audit: ['audit'],
  hacos_overview: ['hacos', 'hacos.overview.view'],
  hacos_command_centre: ['hacos.command_centre.view', 'hacos.command_centre.manage', 'hacos.briefs.generate', 'hacos.tasks.view', 'hacos.tasks.manage', 'hacos.audit.read'],
  hacos_tasks_projects: ['hacos.projects.view', 'hacos.projects.manage', 'hacos.tasks.view', 'hacos.tasks.manage', 'hacos.tasks.assign', 'hacos.tasks.verify', 'hacos.audit.read'],
  hacos_department_workflows: ['hacos.workflows.view', 'hacos.workflows.manage', 'hacos.workflows.execute', 'hacos.organization.view', 'hacos.org.manage', 'hacos.audit.read'],
  hacos_business_integrations: ['hacos.integrations.view', 'hacos.integrations.manage', 'hacos.integrations.execute', 'hacos.audit.read'],
  hacos_customer_service: ['hacos.cs.view', 'hacos.cs.triage', 'hacos.cs.approve_reply', 'hacos.audit.read'],
  hacos_finance_recon: ['hacos.finance.view', 'hacos.finance.reconcile', 'hacos.finance.propose_correction', 'hacos.audit.read'],
  hacos_reports_automation: ['hacos.reports.view', 'hacos.reports.build', 'hacos.reports.export', 'hacos.schedules.view', 'hacos.schedules.manage', 'hacos.automation.manage', 'hacos.automation.execute', 'hacos.dead_letters.manage', 'hacos.audit.read'],
  hacos_security_compliance: ['hacos.security.view', 'hacos.security.manage', 'hacos.compliance.manage', 'hacos.privacy.manage', 'hacos.audit.read'],
  hacos_performance_resilience: ['hacos.resilience.view', 'hacos.resilience.manage', 'hacos.audit.read'],
  hacos_operations_ops: ['hacos.ops.view', 'hacos.ops.manage', 'hacos.incidents.manage', 'hacos.changes.manage', 'hacos.audit.read'],
  hacos_scale_multi_tenant: ['hacos.platform.view', 'hacos.platform.manage', 'hacos.tenants.manage', 'hacos.countries.manage', 'hacos.audit.read'],
  hacos_organization: ['hacos', 'hacos.organization.view'],
  hacos_identity: ['hacos.identity.view', 'hacos.roles.manage', 'hacos.permissions.manage', 'hacos.sessions.manage', 'hacos.audit.read'],
  hacos_ai_employees: ['hacos.ai_employees.view', 'hacos.ai_employees.manage', 'hacos.tools.execute', 'hacos.audit.read'],
  hacos_ai_providers: ['hacos.models.view', 'hacos.models.manage', 'hacos.providers.manage', 'hacos.audit.read'],
  hacos_ai_tools: ['hacos.tools.view', 'hacos.tools.manage', 'hacos.tools.execute', 'hacos.audit.read'],
  hacos_approvals: ['hacos.approvals.view', 'hacos.approvals.decide', 'hacos.audit.read'],
  hacos_budgets: ['hacos.budgets.view', 'hacos.budgets.manage', 'hacos.usage.view', 'hacos.audit.read'],
  hacos_knowledge: ['hacos.knowledge.view', 'hacos.knowledge.read', 'hacos.knowledge.write', 'hacos.knowledge.publish', 'hacos.knowledge.manage', 'hacos.audit.read'],
  hacos_commercial: ['hacos.commercial.view', 'hacos.commercial.manage', 'hacos.audit.read'],
  hacos_developer: ['hacos.developer.view', 'hacos.developer.audit', 'hacos.developer.execute', 'hacos.developer.escalate', 'hacos.role.developer', 'hacos.audit.read'],
  hacos_settings: ['hacos.settings.view'],
  hacos_audit: ['hacos.audit.read'],
  developer_api_mgmt: ['hacos.commercial.view', 'hacos.commercial.manage', 'hacos.audit.read'],
};

function isConsoleTabAllowedInConfig(
  tabId: AdminTabKey,
  config?: RoleDashboardConfig | null,
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin && (tabId === 'staff' || tabId === 'modules' || tabId === 'overview' || tabId === 'private_ai_studio' || tabId === 'ceo_action_register')) {
    return true;
  }
  const mods = config?.modules || [];
  if (mods.length === 0) return true;
  const modKey = tabId.startsWith('acc_') ? 'accounting' : CONSOLE_TAB_MODULE_MAP[tabId];
  if (!modKey) return true;
  const mod = mods.find(m => m.id === modKey);
  if (!mod) return true;
  return mod.visible && mod.status !== 'disabled';
}

function canUserAccessTab(
  tabId: AdminTabKey,
  u: { role?: string; permissions?: string[] } | null | undefined,
  config?: RoleDashboardConfig | null,
  isSuperAdmin = false
): boolean {
  if (tabId === 'private_ai_studio' || tabId === 'ceo_action_register' || tabId === 'service_visibility') return isSuperAdmin;
  if (!isConsoleTabAllowedInConfig(tabId, config, isSuperAdmin)) return false;
  if (!u) return tabId === 'overview';
  const perms = Array.isArray(u.permissions) ? u.permissions : [];
  if (isSuperAdmin || perms.includes('*')) return true;
  if (tabId === 'hambak_manual' || tabId === 'neco_admin') {
    return hasManualPermission(u, 'manual_fulfilment.view');
  }
  if (tabId.startsWith('hm_')) {
    const secKey = tabId.replace(/^hm_/, '') as ManualFulfilmentSectionKey;
    return canAccessManualSection(u, secKey);
  }
  const required = CONSOLE_TAB_REQUIRED_PERMS[tabId];
  if (!required || required.length === 0) return true;
  return required.some(p => perms.includes(p));
}

function getDefaultTabForUser(
  u: { role?: string; permissions?: string[]; dashboard_config?: RoleDashboardConfig } | null | undefined,
  config?: RoleDashboardConfig | null,
  isSuperAdmin = false
): AdminTabKey {
  if (typeof window !== 'undefined') {
    const hashLower = window.location.hash.toLowerCase();
    if (hashLower.includes('printing') && canUserAccessTab('printing', u, config, isSuperAdmin)) {
      return 'printing';
    }
    const qIdx = window.location.hash.indexOf('?');
    if (qIdx !== -1) {
      const hashTab = new URLSearchParams(window.location.hash.slice(qIdx + 1)).get('tab')?.toLowerCase();
      if (hashTab && hashTab.startsWith('hacos_')) {
        const hacosCandidate = hashTab as AdminTabKey;
        if (canUserAccessTab(hacosCandidate, u, config, isSuperAdmin)) {
          return hacosCandidate;
        }
      }
    }
  }
  const configuredTab = resolveConfiguredConsoleTab(config?.default_tab);
  if (configuredTab && canUserAccessTab(configuredTab, u, config, isSuperAdmin)) {
    return configuredTab;
  }
  if (!u) return 'overview';
  const perms = Array.isArray(u.permissions) ? u.permissions : [];
  if (u.role === 'support' && canUserAccessTab('support_admin', u, config, isSuperAdmin)) {
    return 'support_admin';
  }
  if (
    (u.role === 'superadmin' ||
      perms.includes('*') ||
      perms.includes('customers') ||
      perms.includes('wallet') ||
      perms.includes('reports')) &&
    canUserAccessTab('overview', u, config, isSuperAdmin)
  ) {
    return 'overview';
  }
  const priority: AdminTabKey[] = [
    'printing',
    'hm_overview',
    'hm_queue',
    'hm_my_assigned',
    'acc_physical_sales',
    'acc_reconciliation',
    'acc_overview',
    'acc_config',
    'support_admin',
    'kyc_admin',
    'services',
    'academy_admin',
    'website',
    'referrals_admin',
    'withdrawals_admin',
    'notifications_admin',
    'global_settings',
    'security_admin',
    'audit',
    'staff',
    'overview',
  ];
  for (const candidate of priority) {
    if (canUserAccessTab(candidate, u, config, isSuperAdmin)) {
      return candidate;
    }
  }
  return 'overview';
}

export function SuperAdminDashboard({
  onSwitchToCustomerPortal,
  onSwitchToPublic,
  onLaunchPreview,
  previewConfig,
  previewDashboardKey,
  isPreviewMode = false,
  sessionNotice = null,
}: SuperAdminDashboardProps) {
  const { user, loading: sessionLoading, login, completeMfaLogin, logout, refreshUser } = useAuth();
  const { branding } = useCms();
  const brandName = branding?.short_brand_name || 'HAMBAKTECH';
  const logoSrc = branding?.logo_url || '/logo.png';
  const activeConfig = isPreviewMode && previewConfig ? previewConfig : user?.dashboard_config || null;
  const effectiveConsoleRole = isPreviewMode && previewDashboardKey ? previewDashboardKey : user?.role || 'staff';
  const effectiveSuperAdmin = !isPreviewMode && user?.role === 'superadmin';
  const readAdminTabFromLocation = (): AdminTabKey | null => {
    if (typeof window === 'undefined') return null;
    const h = window.location.hash || '';
    if (h.toLowerCase().includes('#admin')) {
      const qIdx = h.indexOf('?');
      if (qIdx !== -1) {
        const t = new URLSearchParams(h.slice(qIdx + 1)).get('tab') as AdminTabKey | null;
        if (t) return t;
      }
    }
    return (navHistory.getCurrentEntry().adminTab as AdminTabKey | undefined) || null;
  };
  const [activeTab, setActiveTab] = useState<AdminTabKey>(
    () => readAdminTabFromLocation() || getDefaultTabForUser(user, activeConfig, effectiveSuperAdmin)
  );
  const lastAutoRoutedKeyRef = useRef<string>('');
  useEffect(() => {
    if (!user || !shouldRouteToConsole(user)) {
      lastAutoRoutedKeyRef.current = '';
      return;
    }
    const permSig = Array.isArray(user.permissions) ? [...user.permissions].sort().join(',') : '';
    const key = `${user.id}:${effectiveConsoleRole}:${isPreviewMode ? 'preview' : 'live'}:${activeConfig?.default_tab || ''}:${permSig}`;
    if (lastAutoRoutedKeyRef.current !== key) {
      lastAutoRoutedKeyRef.current = key;
      const previewPerms = isPreviewMode && activeConfig?.required_permissions
        ? activeConfig.required_permissions
        : user.permissions;
      const locTab = readAdminTabFromLocation();
      const resolved = locTab || getDefaultTabForUser(
        { role: effectiveConsoleRole, permissions: previewPerms },
        activeConfig,
        effectiveSuperAdmin
      );
      setActiveTab(resolved);
      navHistory.replaceRoute({ phase: '04', adminTab: resolved });
    }
  }, [user?.id, user?.role, effectiveConsoleRole, isPreviewMode, activeConfig?.default_tab, (user?.permissions || []).join(',')]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    return navHistory.subscribe(({ entry, source }) => {
      if (source !== 'pop' && source !== 'hash') return;
      if (entry.phase && entry.phase !== '04') return;
      const h = (window.location.hash || '').toLowerCase();
      if (!h.includes('admin') && entry.phase !== '04') return;
      const fromUrl = readAdminTabFromLocation();
      if (fromUrl) {
        setActiveTab(fromUrl);
      } else {
        setActiveTab(getDefaultTabForUser(user, activeConfig, effectiveSuperAdmin));
      }
    });
  }, [user, activeConfig, effectiveSuperAdmin]);
  const [initialPrintOrderRef] = useState<string | undefined>(() => {
    if (typeof window !== 'undefined' && window.location.hash.toLowerCase().includes('printing')) {
      const qIdx = window.location.hash.indexOf('?');
      if (qIdx !== -1) {
        const params = new URLSearchParams(window.location.hash.slice(qIdx + 1));
        return params.get('order') || undefined;
      }
    }
    return undefined;
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  useBackOverlay(mobileMenuOpen, () => setMobileMenuOpen(false), 'admin_mobile_drawer');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hambak_admin_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [navSearch, setNavSearch] = useState('');
  const [openNavSections, setOpenNavSections] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('hambak_admin_sidebar_sections_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return { 'Executive Intelligence': true };
  });
  const [openSubGroups, setOpenSubGroups] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('hambak_admin_sidebar_subgroups_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return { 'Command & Operations': true };
  });
  useEffect(() => {
    try {
      localStorage.setItem('hambak_admin_sidebar_collapsed_v1', sidebarCollapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);
  useEffect(() => {
    try {
      localStorage.setItem('hambak_admin_sidebar_sections_v1', JSON.stringify(openNavSections));
    } catch {
      // ignore storage errors
    }
  }, [openNavSections]);
  useEffect(() => {
    try {
      localStorage.setItem('hambak_admin_sidebar_subgroups_v1', JSON.stringify(openSubGroups));
    } catch {
      // ignore storage errors
    }
  }, [openSubGroups]);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'mfa_challenge' | 'forgot' | 'verify_otp' | 'reset_password'>('login');
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallengeResponse | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [recoveryMsg, setRecoveryMsg] = useState<string | null>(null);
  const [recoveryCooldown, setRecoveryCooldown] = useState(0);

  useEffect(() => {
    if (recoveryCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setRecoveryCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recoveryCooldown]);

  const hadAdminUserRef = useRef<boolean>(Boolean(user));
  useEffect(() => {
    if (hadAdminUserRef.current && !user) {
      setAdminPassword('');
      setMfaChallenge(null);
      setMfaCode('');
      setAuthMode('login');
    }
    hadAdminUserRef.current = Boolean(user);
  }, [user]);

  const handleAdminLogout = () => {
    setActiveTab('overview');
    setAdminPassword('');
    setAuthError(null);
    setRecoveryMsg(null);
    setMfaChallenge(null);
    setMfaCode('');
    setAuthMode('login');
    logout();
    if (typeof window !== 'undefined') {
      navHistory.replaceRoute({ phase: '04', adminTab: 'overview' }, '/#admin');
    }
  };

  const handleAdminLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    setRecoveryMsg(null);
    try {
      const logged = await login(adminEmail.trim().toLowerCase(), adminPassword);
      if (logged && !shouldRouteToConsole(logged)) {
        onSwitchToCustomerPortal();
      }
    } catch (err: any) {
      if (err instanceof MfaChallengeRequiredError) {
        setMfaChallenge(err.challenge);
        setMfaCode('');
        setAuthMode('mfa_challenge');
        setAuthError(null);
      } else {
        setAuthError(err?.message || 'Administrative authentication failed. Check credentials.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const logged = await completeMfaLogin(mfaChallenge.challenge_token, mfaCode.trim());
      setMfaChallenge(null);
      setMfaCode('');
      setAuthMode('login');
      if (logged && !shouldRouteToConsole(logged)) {
        onSwitchToCustomerPortal();
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid MFA verification or recovery code.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    setRecoveryMsg(null);
    const identifier = adminEmail.trim().toLowerCase();
    try {
      const res = await api.forgotPassword(identifier);
      setResetToken(res.token || '');
      setOtpCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setRecoveryCooldown(Number(res.cooldown_seconds || 45));
      setRecoveryMsg(res.message || 'If the account exists, a recovery verification code has been dispatched.');
      setAuthMode('verify_otp');
    } catch (err: any) {
      if (typeof err?.retry_after_seconds === 'number' && err.retry_after_seconds > 0) {
        setRecoveryCooldown(err.retry_after_seconds);
      }
      setAuthError(err?.message || 'Unable to send administrator recovery code.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminResendOtp = async () => {
    const identifier = adminEmail.trim().toLowerCase();
    if (!identifier || recoveryCooldown > 0 || authLoading) return;
    setAuthLoading(true);
    setAuthError(null);
    setRecoveryMsg(null);
    try {
      const res = await api.resendOtp(identifier);
      setResetToken('');
      setOtpCode('');
      setRecoveryCooldown(Number(res.cooldown_seconds || 45));
      setRecoveryMsg(res.message || 'If the account exists, a new verification code has been dispatched.');
    } catch (err: any) {
      if (typeof err?.retry_after_seconds === 'number' && err.retry_after_seconds > 0) {
        setRecoveryCooldown(err.retry_after_seconds);
      }
      setAuthError(err?.message || 'Unable to resend verification code.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    setRecoveryMsg(null);
    const cleanOtp = otpCode.replace(/\s+/g, '').trim();
    try {
      const res = await api.verifyOtp(adminEmail.trim().toLowerCase(), cleanOtp);
      if (res.token) setResetToken(res.token);
      setOtpCode(cleanOtp);
      setNewPassword('');
      setConfirmNewPassword('');
      setRecoveryMsg('Verification code confirmed. Set your new administrator password.');
      setAuthMode('reset_password');
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid or expired OTP code.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setRecoveryMsg(null);
    if (newPassword.length < 8) {
      setAuthError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthLoading(true);
    try {
      await api.resetPassword({
        email: adminEmail.trim().toLowerCase(),
        otp_code: otpCode.trim(),
        token: resetToken,
        new_password: newPassword,
      });
      await refreshUser();
      setAuthMode('login');
      setAdminPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setOtpCode('');
    } catch (err: any) {
      setAuthError(err?.message || 'Failed to update administrator password.');
    } finally {
      setAuthLoading(false);
    }
  };

  if (sessionLoading && !user) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-6 text-slate-600 dark:text-slate-300 gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        <p className="text-xs font-medium">Verifying administrator session...</p>
      </div>
    );
  }

  if (!user || !shouldRouteToConsole(user)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4 sm:p-6 text-slate-900 dark:text-slate-100 font-sans selection:bg-blue-700 selection:text-white transition-colors">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xl space-y-6">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-[10px] font-mono font-bold tracking-wider uppercase">
              Restricted &bull; Staff &amp; Admin Access
            </span>
            <ThemeToggle compact />
          </div>

          <div className="text-center space-y-2.5">
            <BrandLogo src={logoSrc} alt={brandName} variant="auth" />
            <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              {brandName} Staff &amp; Admin Console
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Sign in with authorized staff or administrative credentials to manage platform services, printing operations, academy admissions, CMS content, and system settings.
            </p>
          </div>

          {user && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between">
              <div>
                <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[220px]">{user.email}</p>
                <p className="text-[10px] text-amber-700 dark:text-amber-400/90 capitalize font-mono">Role: {user.role} (Non-Admin)</p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="px-2.5 py-1 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-[10px] font-medium transition"
              >
                Sign Out
              </button>
            </div>
          )}

          {sessionNotice && !authError && !recoveryMsg && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{sessionNotice}</span>
            </div>
          )}

          {authError && (
            <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          {recoveryMsg && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{recoveryMsg}</span>
            </div>
          )}

          {authMode !== 'login' && (
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setAuthError(null);
                setRecoveryMsg(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Admin Login</span>
            </button>
          )}

          {authMode === 'login' && (
            <form onSubmit={handleAdminLogin} className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Admin Email Address
                </label>
                <input
                  type="email"
                  required
                  placeholder="admin@hambaktech.com.ng"
                  value={adminEmail}
                  onChange={e => setAdminEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 font-mono"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setNewPassword('');
                      setConfirmNewPassword('');
                      setAuthMode('forgot');
                      setAuthError(null);
                      setRecoveryMsg(null);
                    }}
                    className="text-[11px] text-blue-700 dark:text-amber-400 hover:underline font-medium"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="••••••••••••"
                    value={adminPassword}
                    onChange={e => setAdminPassword(e.target.value)}
                    className="w-full pl-3.5 pr-10 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white transition"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authLoading || !adminEmail || !adminPassword}
                className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition shadow-lg shadow-blue-700/25"
              >
                {authLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Authenticate to Console</span>
                  </>
                )}
              </button>
            </form>
          )}

          {authMode === 'mfa_challenge' && mfaChallenge && (
            <form onSubmit={handleAdminMfaSubmit} className="space-y-4">
              <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-xl text-xs text-blue-700 dark:text-blue-300 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Multi-Factor Verification Required</span>
                </p>
                <p className="text-[11px] opacity-90">
                  {mfaChallenge.method === 'totp'
                    ? 'Enter the 6-digit code from your authenticator app or a backup recovery code.'
                    : `A 6-digit verification code was sent to ${mfaChallenge.masked_email}. Valid for ${mfaChallenge.expires_in_minutes} minutes.`}
                </p>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  MFA / Recovery Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={mfaCode}
                    onChange={e => setMfaCode(e.target.value.trim())}
                    placeholder="123456 or RECOVERY-CODE"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs font-mono tracking-widest text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={authLoading || !mfaCode}
                className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify &amp; Enter Console</span>}
              </button>
            </form>
          )}

          {authMode === 'forgot' && (
            <form onSubmit={handleAdminSendOtp} className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Administrator Email or Phone
                </label>
                <input
                  type="text"
                  required
                  placeholder="admin@hambaktech.com.ng or 080..."
                  value={adminEmail}
                  onChange={e => setAdminEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={authLoading || !adminEmail.trim()}
                className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Send Recovery OTP</span>
              </button>
            </form>
          )}

          {authMode === 'verify_otp' && (
            <form onSubmit={handleAdminVerifyOtp} className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  6-Digit Verification Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    required
                    maxLength={10}
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value.trim())}
                    placeholder="123456"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs font-mono tracking-widest text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={authLoading || !otpCode}
                className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify OTP</span>}
              </button>
              <div className="flex items-center justify-between pt-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('forgot');
                    setAuthError(null);
                  }}
                  className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition"
                >
                  Change identifier
                </button>
                <button
                  type="button"
                  onClick={handleAdminResendOtp}
                  disabled={authLoading || recoveryCooldown > 0}
                  className="font-semibold text-blue-700 dark:text-amber-400 disabled:text-slate-400 dark:disabled:text-slate-600 hover:underline transition tabular-nums"
                >
                  {recoveryCooldown > 0 ? `Resend OTP in ${recoveryCooldown}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}

          {authMode === 'reset_password' && (
            <form onSubmit={handleAdminResetPassword} className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  value={confirmNewPassword}
                  onChange={e => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition"
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Update Password &amp; Sign In</span>}
              </button>
            </form>
          )}

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={onSwitchToCustomerPortal}
              className="hover:text-blue-700 dark:hover:text-blue-400 transition"
            >
              &larr; Customer Portal
            </button>
            <button
              type="button"
              onClick={onSwitchToPublic}
              className="hover:text-amber-600 dark:hover:text-amber-400 transition"
            >
              Public Website &rarr;
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isRealSuperAdmin = user.role === 'superadmin';
  const isSuperAdmin = !isPreviewMode && isRealSuperAdmin;
  const userPermissions =
    isPreviewMode && activeConfig?.required_permissions
      ? activeConfig.required_permissions
      : Array.isArray(user.permissions)
      ? user.permissions
      : [];
  const hasPermission = (perm?: string, superAdminOnly?: boolean, permissionsAny?: string[], tabId?: AdminTabKey): boolean => {
    if (tabId === 'private_ai_studio' || tabId === 'ceo_action_register' || tabId === 'service_visibility') return isSuperAdmin;
    if (isSuperAdmin || userPermissions.includes('*')) return true;
    if (superAdminOnly) return false;
    const effectiveUser = { id: user.id, role: effectiveConsoleRole, permissions: userPermissions };
    if (tabId && tabId.startsWith('hm_')) {
      return canAccessManualSection(effectiveUser, tabId.replace(/^hm_/, '') as ManualFulfilmentSectionKey);
    }
    if (permissionsAny && permissionsAny.length > 0) {
      return permissionsAny.some(p =>
        p.startsWith('manual_fulfilment') ? hasManualPermission(effectiveUser, p) : userPermissions.includes(p)
      );
    }
    if (!perm) return true;
    if (perm.startsWith('manual_fulfilment')) {
      return hasManualPermission(effectiveUser, perm);
    }
    return userPermissions.includes(perm);
  };

  const isModuleAllowedByConfig = (tabId: AdminTabKey): boolean => {
    return isConsoleTabAllowedInConfig(tabId, activeConfig, isSuperAdmin);
  };
  const canPreviewDashboards = Boolean(
    !isPreviewMode &&
    onLaunchPreview &&
    (user.role === 'admin' || user.role === 'superadmin' || hasPermission('settings') || hasPermission('staff'))
  );

  const allNavSections: AdminNavSection[] = [
    {
      title: 'Executive Intelligence',
      icon: LayoutDashboard,
      items: [
        { id: 'overview', label: '1. Admin Overview', icon: LayoutDashboard },
        { id: 'ceo_action_register', label: 'CEO Action Register', icon: ShieldCheck, badge: 'CEO', superAdminOnly: true },
        { id: 'customers', label: '2. Customer Management', icon: Users, permission: 'customers' },
        { id: 'funding', label: '3. Wallet & Paystack', icon: Wallet, badge: 'Paystack', permission: 'wallet' },
        { id: 'paystack_dva', label: 'Paystack Virtual Accounts', icon: Landmark, badge: 'DVA', permission: 'wallet' },
        { id: 'support_admin', label: 'Support Centre', icon: LifeBuoy, permission: 'support' },
        { id: 'reports_admin', label: 'Reports & Analytics (12)', icon: BarChart3, badge: '12 Reports', permission: 'reports' },
      ],
    },
    {
      title: 'HAMBAK MANUAL',
      icon: ClipboardCheck,
      items: [
        { id: 'hm_overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'hm_queue', label: 'Application Queue', icon: ListChecks },
        { id: 'hm_my_assigned', label: 'My Assigned Applications', icon: UserCheck },
        { id: 'hm_unassigned', label: 'Unassigned Applications', icon: UserMinus },
        { id: 'hm_doc_review', label: 'Document Review', icon: ClipboardCheck },
        { id: 'hm_clarifications', label: 'Customer Information Requests', icon: MessageSquareWarning },
        { id: 'hm_result_verification', label: 'Result Verification', icon: FileSearch },
        { id: 'hm_completion_approval', label: 'Completion Approval', icon: ShieldCheck },
        { id: 'hm_completed', label: 'Completed Applications', icon: CheckCircle2 },
        { id: 'hm_rejected_cancelled', label: 'Rejected / Cancelled Applications', icon: XCircle },
        { id: 'hm_history', label: 'Application History', icon: History },
        { id: 'hm_staff_workload', label: 'Staff Workload', icon: Users },
        { id: 'neco_admin', label: 'NECO NCEE Fulfilment', icon: GraduationCap, permission: 'manual_fulfilment.view' },
      ],
    },
    {
      title: 'Business Management & Accounting',
      icon: TrendingUp,
      items: [
        { id: 'acc_overview', label: '1. Financial Overview', icon: TrendingUp, badge: 'WAT', permissionsAny: ['accounting', 'reports'] },
        { id: 'acc_website', label: '2. Website Accounting', icon: Globe, permission: 'accounting' },
        { id: 'acc_liabilities', label: '3. Wallet Liabilities', icon: Wallet, permissionsAny: ['accounting', 'wallet'] },
        { id: 'acc_expenses_income', label: '4. Income & Expenses', icon: Receipt, permissionsAny: ['accounting', 'accounting_physical'] },
        { id: 'acc_physical_sales', label: '5. Physical Counter Sales', icon: Store, badge: 'POS', permissionsAny: ['accounting', 'accounting_physical'] },
        { id: 'acc_inventory', label: '6. Inventory & Purchases', icon: Boxes, permissionsAny: ['accounting', 'accounting_physical', 'accounting_reconcile'] },
        { id: 'acc_reconciliation', label: '7. Cash / POS / Bank Recon', icon: Scale, permissionsAny: ['accounting', 'accounting_reconcile'] },
        { id: 'acc_ledger', label: '8. Accounting Ledger', icon: BookOpen, permissionsAny: ['accounting', 'accounting_reconcile'] },
        { id: 'acc_analytics', label: '9. Business Analytics', icon: BarChart2, permissionsAny: ['accounting', 'reports'] },
        { id: 'acc_daily_report', label: '10. Daily Email Report', icon: Mail, badge: '12 PM', permissionsAny: ['accounting', 'accounting_config'] },
        { id: 'acc_config', label: '11. Accounting Config', icon: Settings, permissionsAny: ['accounting', 'accounting_config'] },
      ],
    },
    {
      title: 'Commercial & Services',
      icon: Briefcase,
      items: [
        { id: 'services', label: 'Core Services & Pricing', icon: Cpu, permission: 'services' },
        { id: 'neco_catalog', label: 'NECO NCEE Catalog & Pricing', icon: GraduationCap, permission: 'services' },
        { id: 'manual_cost_management', label: 'Manual & Provider Cost Management', icon: Scale, badge: 'Costs', permission: 'routing_config' },
        { id: 'printing', label: 'Printing & Document Services', icon: Printer, badge: 'Print', permissionsAny: ['printing', 'printing_pricing'] },
        { id: 'modifications_admin', label: 'NIN & BVN Modifications', icon: ShieldCheck, badge: 'Stage 3', permission: 'services' },
        { id: 'enrolments_admin', label: 'Enrolment Centre', icon: UserPlus, badge: 'Stage 4', permission: 'services' },
        { id: 'additional_admin', label: 'Clearance & Additional Services', icon: ShieldCheck, badge: 'Phase 4', permission: 'services' },
        { id: 'nin_bvn_ops', label: 'NIN & BVN Operations', icon: Fingerprint, badge: 'Ops Wallet', permission: 'services' },
        { id: 'digital_services', label: 'Digital Utilities (Cable & Disco)', icon: Tv, badge: 'Phase 8', permission: 'services' },
        { id: 'store_admin', label: 'Hardware Store', icon: ShoppingBag, badge: 'Catalog', permission: 'services' },
        { id: 'academy_admin', label: 'Digital Training Academy', icon: GraduationCap, badge: '12 Courses', permissionsAny: ['services', 'academy'] },
        { id: 'referrals_admin', label: 'Referral & Rewards Centre', icon: Gift, badge: 'Growth', permission: 'referrals' },
        { id: 'withdrawals_admin', label: 'Cash Withdrawal Desk', icon: Banknote, badge: 'Payouts', permission: 'withdrawals' },
      ],
    },
    {
      title: 'Communication & Delivery',
      icon: Mail,
      items: [
        { id: 'notifications_admin', label: 'Broadcasts & Announcements', icon: Bell, permission: 'notifications' },
        { id: 'smtp', label: 'SMTP Server Settings', icon: Server, badge: 'Phase 8', permission: 'settings' },
        { id: 'email_templates', label: 'Email Templates (12)', icon: Mail, permission: 'settings' },
        { id: 'sms', label: 'SMS Gateway & Templates', icon: MessageSquare, permission: 'settings' },
      ],
    },
    {
      title: 'Content & User Experience',
      icon: Sliders,
      items: [
        { id: 'global_settings', label: 'Global Settings (25 Sections)', icon: Sliders, badge: '25 Tabs', permission: 'settings' },
        { id: 'website', label: 'Website Management (CMS)', icon: Globe, permission: 'cms' },
        { id: 'modules', label: 'Dashboard Management', icon: Layers, permission: 'settings' },
      ],
    },
    {
      title: 'Governance & Security',
      icon: ShieldAlert,
      items: [
        { id: 'footprints', label: 'Footprints & Telemetry', icon: Activity, badge: 'Live Audit', permission: 'audit' },
        { id: 'kyc_admin', label: 'KYC & PIN Policies', icon: ShieldCheck, badge: 'Compliance', permission: 'kyc' },
        { id: 'security_admin', label: 'PIN, MFA & Session Security', icon: Fingerprint, badge: 'Security', permissionsAny: ['security', 'pin_security'] },
        { id: 'staff', label: 'Staff & Permissions', icon: ShieldAlert, permission: 'staff' },
        { id: 'service_visibility', label: 'Service Visibility & Splits', icon: ShieldCheck, badge: 'Superadmin', superAdminOnly: true },
        { id: 'audit', label: 'Audit Logs', icon: FileText, permission: 'audit' },
      ],
    },
    {
      title: 'Executive Operating System (HACOS)',
      icon: Crown,
      items: [
        { id: 'hacos_overview', label: 'HACOS Overview', icon: LayoutDashboard, badge: 'Phase E', subGroup: 'Command & Operations', permissionsAny: ['hacos', 'hacos.overview.view'] },
        { id: 'hacos_command_centre', label: 'CEO Command Centre', icon: Crown, badge: 'Phase I', subGroup: 'Command & Operations', permissionsAny: ['hacos.command_centre.view', 'hacos.command_centre.manage', 'hacos.briefs.generate', 'hacos.tasks.view', 'hacos.tasks.manage', 'hacos.audit.read'] },
        { id: 'hacos_tasks_projects', label: 'Tasks & Projects', icon: FolderKanban, badge: 'Phase J', subGroup: 'Command & Operations', permissionsAny: ['hacos.projects.view', 'hacos.projects.manage', 'hacos.tasks.view', 'hacos.tasks.manage', 'hacos.tasks.assign', 'hacos.tasks.verify', 'hacos.audit.read'] },
        { id: 'hacos_department_workflows', label: 'Dept Workflows & Templates', icon: Workflow, badge: 'Phase K', subGroup: 'Command & Operations', permissionsAny: ['hacos.workflows.view', 'hacos.workflows.manage', 'hacos.workflows.execute', 'hacos.organization.view', 'hacos.org.manage', 'hacos.audit.read'] },
        { id: 'hacos_business_integrations', label: 'Business Integrations', icon: Plug, badge: 'Phase L', subGroup: 'Command & Operations', permissionsAny: ['hacos.integrations.view', 'hacos.integrations.manage', 'hacos.integrations.execute', 'hacos.audit.read'] },
        { id: 'hacos_customer_service', label: 'Customer Service AI', icon: Headset, badge: 'Phase M', subGroup: 'Command & Operations', permissionsAny: ['hacos.cs.view', 'hacos.cs.triage', 'hacos.cs.approve_reply', 'hacos.audit.read'] },
        { id: 'hacos_finance_recon', label: 'Finance & Reconciliation', icon: Scale, badge: 'Phase N', subGroup: 'Command & Operations', permissionsAny: ['hacos.finance.view', 'hacos.finance.reconcile', 'hacos.finance.propose_correction', 'hacos.audit.read'] },
        { id: 'hacos_reports_automation', label: 'Reporting & Automation', icon: BarChart3, badge: 'Phase T', subGroup: 'Command & Operations', permissionsAny: ['hacos.reports.view', 'hacos.reports.build', 'hacos.reports.export', 'hacos.schedules.view', 'hacos.schedules.manage', 'hacos.automation.manage', 'hacos.automation.execute', 'hacos.dead_letters.manage', 'hacos.audit.read'] },
        { id: 'hacos_performance_resilience', label: 'Perf & Resilience', icon: Activity, badge: 'Phase V', subGroup: 'Command & Operations', permissionsAny: ['hacos.resilience.view', 'hacos.resilience.manage', 'hacos.audit.read'] },
        { id: 'hacos_operations_ops', label: 'Production Operations', icon: ClipboardCheck, badge: 'Phase X', subGroup: 'Command & Operations', permissionsAny: ['hacos.ops.view', 'hacos.ops.manage', 'hacos.incidents.manage', 'hacos.changes.manage', 'hacos.audit.read'] },
        { id: 'hacos_scale_multi_tenant', label: 'Scale & Multi-Tenant', icon: Globe, badge: 'Phase Y', subGroup: 'Command & Operations', permissionsAny: ['hacos.platform.view', 'hacos.platform.manage', 'hacos.tenants.manage', 'hacos.countries.manage', 'hacos.audit.read'] },
        { id: 'hacos_organization', label: 'Organization & Staff', icon: Layers, badge: 'Phase E', subGroup: 'Identity, Security & Compliance', permissionsAny: ['hacos', 'hacos.organization.view'] },
        { id: 'hacos_identity', label: 'Identity & Access', icon: KeyRound, subGroup: 'Identity, Security & Compliance', permissionsAny: ['hacos.identity.view', 'hacos.roles.manage', 'hacos.permissions.manage', 'hacos.sessions.manage', 'hacos.audit.read'] },
        { id: 'hacos_security_compliance', label: 'Security & Compliance', icon: ShieldAlert, badge: 'Phase U', subGroup: 'Identity, Security & Compliance', permissionsAny: ['hacos.security.view', 'hacos.security.manage', 'hacos.compliance.manage', 'hacos.privacy.manage', 'hacos.audit.read'] },
        { id: 'hacos_audit', label: 'HACOS Audit Ledger', icon: ShieldCheck, subGroup: 'Identity, Security & Compliance', permission: 'hacos.audit.read' },
        { id: 'hacos_ai_employees', label: 'AI Employees', icon: Bot, badge: 'Phase E', subGroup: 'AI Workforce & Knowledge', permissionsAny: ['hacos.ai_employees.view', 'hacos.ai_employees.manage', 'hacos.tools.execute', 'hacos.audit.read'] },
        { id: 'hacos_ai_providers', label: 'AI Providers & Models', icon: Cpu, badge: 'Phase E', subGroup: 'AI Workforce & Knowledge', permissionsAny: ['hacos.models.view', 'hacos.models.manage', 'hacos.providers.manage', 'hacos.audit.read'] },
        { id: 'hacos_ai_tools', label: 'AI Tool Registry', icon: Wrench, subGroup: 'AI Workforce & Knowledge', permissionsAny: ['hacos.tools.view', 'hacos.tools.manage', 'hacos.tools.execute', 'hacos.audit.read'] },
        { id: 'hacos_approvals', label: 'Governance Approvals', icon: CheckCircle2, badge: 'Phase E', subGroup: 'AI Workforce & Knowledge', permissionsAny: ['hacos.approvals.view', 'hacos.approvals.decide', 'hacos.audit.read'] },
        { id: 'hacos_budgets', label: 'AI Budgets & Usage', icon: Wallet, badge: 'Phase E', subGroup: 'AI Workforce & Knowledge', permissionsAny: ['hacos.budgets.view', 'hacos.budgets.manage', 'hacos.usage.view', 'hacos.audit.read'] },
        { id: 'hacos_knowledge', label: 'Knowledge Repository', icon: BookOpen, badge: 'Phase H', subGroup: 'AI Workforce & Knowledge', permissionsAny: ['hacos.knowledge.view', 'hacos.knowledge.read', 'hacos.knowledge.write', 'hacos.knowledge.publish', 'hacos.knowledge.manage', 'hacos.audit.read'] },
        { id: 'hacos_commercial', label: 'Commercial AI & Billing', icon: Store, badge: 'Phase F/G', subGroup: 'Commercial, Dev & Studio', permissionsAny: ['hacos.commercial.view', 'hacos.commercial.manage', 'hacos.audit.read'] },
        { id: 'developer_api_mgmt', label: 'Developer API Management', icon: KeyRound, badge: 'Unified', subGroup: 'Commercial, Dev & Studio', permissionsAny: ['hacos.commercial.view', 'hacos.commercial.manage', 'hacos.audit.read'] },
        { id: 'hacos_developer', label: 'Developer Workforce', icon: Terminal, badge: 'Phase G', subGroup: 'Commercial, Dev & Studio', permissionsAny: ['hacos.developer.view', 'hacos.developer.audit', 'hacos.developer.execute', 'hacos.developer.escalate', 'hacos.role.developer', 'hacos.audit.read'] },
        { id: 'hacos_settings', label: 'HACOS Settings & Flags', icon: Sliders, subGroup: 'Commercial, Dev & Studio', permission: 'hacos.settings.view' },
        { id: 'private_ai_studio', label: 'Private AI Studio', icon: Cpu, badge: 'Private', subGroup: 'Commercial, Dev & Studio', superAdminOnly: true },
      ],
    },
  ];

  const navSections: AdminNavSection[] = allNavSections
    .map(section => ({
      ...section,
      items: section.items.filter(
        item =>
          hasPermission(item.permission, item.superAdminOnly, item.permissionsAny, item.id) &&
          isModuleAllowedByConfig(item.id)
      ),
    }))
    .filter(section => section.items.length > 0);

  const visibleTabIds = new Set(navSections.flatMap(sec => sec.items.map(i => i.id)));
  const firstVisibleTab = navSections[0]?.items[0]?.id || 'overview';
  const safeActiveTab: AdminTabKey = visibleTabIds.has(activeTab) ? activeTab : firstVisibleTab;

  const handleSelectTab = (tab: AdminTabKey) => {
    setMobileMenuOpen(false);
    setActiveTab(tab);
    const parentSection = navSections.find(sec => sec.items.some(i => i.id === tab));
    if (parentSection) {
      setOpenNavSections(prev => ({ ...prev, [parentSection.title]: true }));
      const matchedItem = parentSection.items.find(i => i.id === tab);
      if (matchedItem?.subGroup) {
        setOpenSubGroups(prev => ({ ...prev, [matchedItem.subGroup as string]: true }));
      }
    }
    const nextUrl = tab === 'overview' ? '/#admin' : `/#admin?tab=${encodeURIComponent(tab)}`;
    navHistory.pushRoute({ phase: '04', adminTab: tab }, nextUrl);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Resolve current active title & section
  let currentTitle = 'Admin Overview';
  let activeSectionTitle = '';
  let activeSubGroupTitle = '';
  for (const sec of navSections) {
    const item = sec.items.find(i => i.id === safeActiveTab);
    if (item) {
      currentTitle = item.label;
      activeSectionTitle = sec.title;
      activeSubGroupTitle = item.subGroup || '';
      break;
    }
  }

  const toggleSection = (title: string) => {
    setOpenNavSections(prev => ({ ...prev, [title]: !prev[title] }));
  };

  const toggleSubGroup = (name: string) => {
    setOpenSubGroups(prev => ({ ...prev, [name]: !prev[name] }));
  };

  const expandAllSections = () => {
    const nextSecs: Record<string, boolean> = {};
    const nextSubs: Record<string, boolean> = {};
    for (const sec of navSections) {
      nextSecs[sec.title] = true;
      for (const it of sec.items) {
        if (it.subGroup) nextSubs[it.subGroup] = true;
      }
    }
    setOpenNavSections(nextSecs);
    setOpenSubGroups(nextSubs);
  };

  const collapseAllSections = () => {
    const nextSecs: Record<string, boolean> = {};
    if (activeSectionTitle) nextSecs[activeSectionTitle] = true;
    setOpenNavSections(nextSecs);
    setOpenSubGroups(activeSubGroupTitle ? { [activeSubGroupTitle]: true } : {});
  };

  const trimmedQuery = navSearch.trim().toLowerCase();
  const filteredNavSections: AdminNavSection[] = trimmedQuery
    ? navSections
        .map(sec => ({
          ...sec,
          items: sec.items.filter(
            item =>
              item.label.toLowerCase().includes(trimmedQuery) ||
              (item.badge || '').toLowerCase().includes(trimmedQuery) ||
              sec.title.toLowerCase().includes(trimmedQuery) ||
              (item.subGroup || '').toLowerCase().includes(trimmedQuery)
          ),
        }))
        .filter(sec => sec.items.length > 0)
    : navSections;

  const renderNavItemButton = (item: AdminNavItem, compact = false) => {
    const Icon = item.icon;
    const isActive = safeActiveTab === item.id;
    if (compact) {
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => handleSelectTab(item.id)}
          title={item.badge ? `${item.label} (${item.badge})` : item.label}
          className={`w-full flex items-center justify-center p-2 rounded-xl transition ${
            isActive
              ? 'bg-blue-700 text-white shadow-md shadow-blue-700/20'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
          }`}
        >
          <Icon className="w-4 h-4 shrink-0" />
        </button>
      );
    }
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleSelectTab(item.id)}
        title={item.label}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12px] font-medium transition ${
          isActive
            ? 'bg-blue-700 text-white font-semibold shadow-sm shadow-blue-700/20'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
          <span className="truncate">{item.label}</span>
        </div>
        {item.badge && (
          <span
            className={`text-[9px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
              isActive
                ? 'bg-blue-800 text-blue-100'
                : 'bg-blue-500/10 text-blue-700 dark:bg-indigo-500/20 dark:text-indigo-300'
            }`}
          >
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex font-sans selection:bg-blue-700 selection:text-white transition-colors">
      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          data-nav-managed="true"
          className="fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        data-nav-managed="true"
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between transition-all duration-200 ease-in-out ${
          sidebarCollapsed ? 'w-72 lg:w-[70px]' : 'w-72'
        } ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex flex-col h-full min-h-0">
          {/* Header Brand */}
          <div className={`border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/50 shrink-0 ${sidebarCollapsed ? 'p-3 lg:flex-col lg:py-3' : 'p-3.5'}`}>
            <div className={`min-w-0 space-y-1 ${sidebarCollapsed ? 'lg:flex lg:flex-col lg:items-center lg:space-y-1' : ''}`}>
              <BrandLogo src={logoSrc} alt={brandName} variant="sidebar" />
              <div className={`flex items-center gap-1.5 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <span className="font-extrabold text-xs text-slate-900 dark:text-white tracking-tight truncate">
                  {brandName}
                </span>
                <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border uppercase shrink-0 ${
                  effectiveConsoleRole === 'superadmin'
                    ? 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30'
                    : effectiveConsoleRole === 'admin'
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                    : effectiveConsoleRole === 'manager'
                    ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/30'
                    : effectiveConsoleRole === 'support'
                    ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-500/30'
                    : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30'
                }`}>
                  {effectiveConsoleRole === 'superadmin' ? 'ROOT' : effectiveConsoleRole.toUpperCase()}
                </span>
              </div>
              <p className={`text-[11px] text-slate-500 dark:text-slate-400 truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                {activeConfig?.badge_text || getDashboardLabel(effectiveConsoleRole)}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(prev => !prev)}
                className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition"
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="lg:hidden p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white shrink-0"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Search & Expand/Collapse Controls (hidden in collapsed desktop rail) */}
          <div className={`px-3 pt-2.5 pb-2 border-b border-slate-200/80 dark:border-slate-800/80 space-y-1.5 shrink-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={navSearch}
                onChange={e => setNavSearch(e.target.value)}
                placeholder="Search menu..."
                aria-label="Search admin menu"
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
              />
              {navSearch && (
                <button
                  type="button"
                  onClick={() => setNavSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  aria-label="Clear menu search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center justify-between px-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
              <span>{navSections.length} Groups</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={expandAllSections}
                  className="hover:text-blue-700 dark:hover:text-indigo-300 transition"
                >
                  Expand all
                </button>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <button
                  type="button"
                  onClick={collapseAllSections}
                  className="hover:text-blue-700 dark:hover:text-indigo-300 transition"
                >
                  Collapse all
                </button>
              </div>
            </div>
          </div>

          {/* Nav Items List (Collapsible Accordions) */}
          <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2.5 space-y-1.5">
            {sidebarCollapsed && (
              <div className="hidden lg:flex flex-col space-y-1.5">
                {navSections.map(section => {
                  const SectionIcon = section.icon || LayoutDashboard;
                  const containsActive = section.title === activeSectionTitle;
                  return (
                    <button
                      key={section.title}
                      type="button"
                      onClick={() => {
                        setSidebarCollapsed(false);
                        setOpenNavSections(prev => ({ ...prev, [section.title]: true }));
                      }}
                      title={`${section.title} (${section.items.length})`}
                      className={`w-full flex items-center justify-center p-2.5 rounded-xl transition relative ${
                        containsActive
                          ? 'bg-blue-700 text-white shadow-sm shadow-blue-700/20'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <SectionIcon className="w-4 h-4 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}

            <div className={sidebarCollapsed ? 'lg:hidden space-y-1.5' : 'space-y-1.5'}>
              {filteredNavSections.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No menu items match &ldquo;{navSearch}&rdquo;.
                </p>
              ) : (
                filteredNavSections.map(section => {
                  const SectionIcon = section.icon || LayoutDashboard;
                  const containsActive = section.title === activeSectionTitle;
                  const isOpen = trimmedQuery
                    ? true
                    : openNavSections[section.title] !== undefined
                    ? Boolean(openNavSections[section.title])
                    : containsActive;

                  // Check if section uses nested sub-groups (e.g., HACOS)
                  const hasSubGroups = section.items.some(i => Boolean(i.subGroup));
                  const subGroupOrder: string[] = [];
                  const subGroupBuckets: Record<string, AdminNavItem[]> = {};
                  if (hasSubGroups) {
                    for (const it of section.items) {
                      const sg = it.subGroup || 'General';
                      if (!subGroupBuckets[sg]) {
                        subGroupBuckets[sg] = [];
                        subGroupOrder.push(sg);
                      }
                      subGroupBuckets[sg].push(it);
                    }
                  }

                  return (
                    <div
                      key={section.title}
                      className={`rounded-xl border transition-colors ${
                        isOpen
                          ? 'border-slate-200/80 dark:border-slate-800/90 bg-slate-50/60 dark:bg-slate-950/35'
                          : containsActive
                          ? 'border-blue-300/70 dark:border-blue-700/50 bg-blue-50/40 dark:bg-blue-950/20'
                          : 'border-transparent hover:bg-slate-100/60 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSection(section.title)}
                        aria-expanded={isOpen}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <SectionIcon
                            className={`w-3.5 h-3.5 shrink-0 ${
                              containsActive
                                ? 'text-blue-700 dark:text-indigo-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          />
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wide truncate ${
                              containsActive
                                ? 'text-blue-800 dark:text-indigo-300'
                                : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {section.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {containsActive && !isOpen && (
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-700 dark:bg-indigo-400" />
                          )}
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            {section.items.length}
                          </span>
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="px-1.5 pb-2 pt-0.5 space-y-1">
                          {hasSubGroups ? (
                            subGroupOrder.map(sgName => {
                              const sgItems = subGroupBuckets[sgName];
                              const sgContainsActive = sgItems.some(i => i.id === safeActiveTab);
                              const sgOpen = trimmedQuery
                                ? true
                                : openSubGroups[sgName] !== undefined
                                ? Boolean(openSubGroups[sgName])
                                : sgContainsActive;
                              return (
                                <div
                                  key={sgName}
                                  className="rounded-lg border border-slate-200/70 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/60"
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleSubGroup(sgName)}
                                    aria-expanded={sgOpen}
                                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition"
                                  >
                                    <span
                                      className={`text-[10px] font-semibold truncate ${
                                        sgContainsActive
                                          ? 'text-blue-700 dark:text-indigo-300'
                                          : 'text-slate-600 dark:text-slate-400'
                                      }`}
                                    >
                                      {sgName}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <span className="text-[9px] font-mono text-slate-400">{sgItems.length}</span>
                                      {sgOpen ? (
                                        <ChevronDown className="w-3 h-3 text-slate-400" />
                                      ) : (
                                        <ChevronRight className="w-3 h-3 text-slate-400" />
                                      )}
                                    </div>
                                  </button>
                                  {sgOpen && (
                                    <div className="px-1 pb-1.5 space-y-0.5">
                                      {sgItems.map(item => renderNavItemButton(item))}
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          ) : (
                            <div className="space-y-0.5">
                              {section.items.map(item => renderNavItemButton(item))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </nav>

          {/* Quick Switchers & User Session Card */}
          <div className={`border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 shrink-0 ${sidebarCollapsed ? 'p-3 lg:p-2 lg:flex lg:flex-col lg:items-center lg:gap-1.5' : 'p-2.5 space-y-1.5'}`}>
            <div className={sidebarCollapsed ? 'lg:hidden w-full space-y-1.5' : 'space-y-1.5'}>
              <InstallAppButton variant="sidebar" onAfterClick={() => setMobileMenuOpen(false)} />

              {/* Preview Customer Portal (Admin / SuperAdmin / Authorized Previewers Only) */}
              {canPreviewDashboards && (
                <button
                  type="button"
                  onClick={onSwitchToCustomerPortal}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] text-blue-700 dark:text-indigo-300 hover:text-blue-900 dark:hover:text-white bg-blue-50 dark:bg-transparent hover:bg-blue-100 dark:hover:bg-indigo-950/30 border border-blue-200 dark:border-indigo-500/20 transition"
                >
                  <div className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-blue-700 dark:text-indigo-400" />
                    <span>Preview Customer Portal</span>
                  </div>
                  <ChevronRight className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                </button>
              )}

              {/* Switch to Public Website */}
              <button
                type="button"
                onClick={onSwitchToPublic}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition"
              >
                <div className="flex items-center gap-2">
                  <ExternalLink className="w-3.5 h-3.5 text-amber-600 dark:text-emerald-400" />
                  <span>Back to Public Website</span>
                </div>
                <ChevronRight className="w-3 h-3 text-slate-400 dark:text-slate-500" />
              </button>
            </div>

            {/* Admin User info & logout */}
            <div className={`pt-1.5 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs ${sidebarCollapsed ? 'lg:border-t-0 lg:pt-0 lg:flex-col lg:gap-1' : 'px-1.5'}`}>
              <div className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <p className="font-semibold text-slate-900 dark:text-white truncate">{user?.full_name || 'Super Admin'}</p>
                <p className="text-[10px] text-amber-600 dark:text-amber-400 font-mono capitalize">Role: {user?.role || 'superadmin'}</p>
              </div>
              <button
                type="button"
                onClick={handleAdminLogout}
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg transition"
                title="Sign Out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        {/* Top Header */}
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-8 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono hidden sm:block truncate">
                HAMBAK TECH &amp; SERVICES &bull; {getRoleLabel(effectiveConsoleRole)} Console
              </p>
              <h1 className="text-sm sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight truncate">{currentTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {canPreviewDashboards && onLaunchPreview && (
              <select
                value=""
                onChange={e => {
                  if (e.target.value) {
                    onLaunchPreview(e.target.value, 'published');
                  }
                }}
                className="hidden md:block bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none"
                aria-label="Preview Role Dashboards"
              >
                <option value="">Preview Role Dashboard...</option>
                {DASHBOARD_CATALOG_FALLBACK.map(d => (
                  <option key={d.key} value={d.key}>
                    Preview: {d.name}
                  </option>
                ))}
              </select>
            )}

            <ThemeToggle compact />

            {/* Quick Customer Portal Preview Button (Authorized Roles Only) */}
            {canPreviewDashboards && (
              <button
                type="button"
                onClick={onSwitchToCustomerPortal}
                className="px-3 py-1.5 bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition shadow-sm"
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Preview Portal</span>
              </button>
            )}
          </div>
        </header>

        {/* View Router */}
        <main
          className={
            safeActiveTab === 'private_ai_studio'
              ? 'flex-1 w-full bg-[#131314] min-h-0 flex flex-col'
              : 'p-4 sm:p-8 max-w-7xl w-full mx-auto space-y-5'
          }
        >
          {safeActiveTab !== 'private_ai_studio' && activeConfig?.announcement_banner?.enabled && activeConfig.announcement_banner.message && (
            <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-indigo-900 dark:text-indigo-200 text-xs flex items-start gap-2.5">
              <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-slate-900 dark:text-white">{activeConfig.announcement_banner.title}</p>
                <p className="text-slate-700 dark:text-slate-300 mt-0.5">{activeConfig.announcement_banner.message}</p>
              </div>
            </div>
          )}

          <AdminErrorBoundary key={safeActiveTab}>
            <Suspense
              fallback={
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                  <p className="text-xs font-medium">Loading {currentTitle}...</p>
                </div>
              }
            >
              {safeActiveTab === 'overview' && (
                <AdminOverview onNavigateToTab={tab => handleSelectTab(tab as AdminTabKey)} />
              )}

              {safeActiveTab === 'customers' && <CustomerManagement />}

              {safeActiveTab === 'funding' && <ManualFundingQueue />}

              {safeActiveTab === 'paystack_dva' && <PaystackDvaManagement />}

              {safeActiveTab === 'footprints' && <FootprintsManagement />}

              {safeActiveTab === 'support_admin' && <SupportManagement />}

              {safeActiveTab === 'notifications_admin' && <NotificationManagement />}

              {safeActiveTab === 'global_settings' && <GlobalSettingsManagement />}

              {safeActiveTab === 'website' && <WebsiteManagement />}

              {safeActiveTab === 'modules' && (
                <DashboardModuleManagement onLaunchPreview={onLaunchPreview} />
              )}

              {safeActiveTab === 'services' && (
                <ServiceManagement onOpenAcademyAdmin={() => handleSelectTab('academy_admin')} />
              )}

              {safeActiveTab === 'manual_cost_management' && <ManualProviderCostManagement />}

              {(safeActiveTab === 'hambak_manual' || safeActiveTab.startsWith('hm_')) && (
                <HambakManualDashboard
                  activeSection={
                    safeActiveTab === 'hambak_manual'
                      ? 'overview'
                      : (safeActiveTab.replace(/^hm_/, '') as ManualFulfilmentSectionKey)
                  }
                  onSelectSection={sec => handleSelectTab(`hm_${sec}` as AdminTabKey)}
                />
              )}

              {safeActiveTab === 'neco_admin' && (
                <NecoAdminFulfilmentSection currentUser={user} />
              )}

              {safeActiveTab === 'neco_catalog' && (
                <NecoCatalogAdminSection />
              )}

              {safeActiveTab === 'printing' && (
                <AdminPrintingManagement initialOrderRef={initialPrintOrderRef} />
              )}

              {safeActiveTab === 'modifications_admin' && <ModificationManagement domainMode="modifications" />}

              {safeActiveTab === 'enrolments_admin' && <EnrolmentManagement />}

              {safeActiveTab === 'additional_admin' && <ModificationManagement domainMode="additional" />}

              {safeActiveTab === 'nin_bvn_ops' && <AdminNinBvnOperationsSection />}

              {safeActiveTab === 'service_visibility' && isSuperAdmin && <ServiceVisibilityControl />}

              {safeActiveTab === 'digital_services' && <DigitalServicesManagement />}

              {safeActiveTab === 'store_admin' && <StoreManagement />}

              {safeActiveTab === 'academy_admin' && <AcademyManagement />}

              {safeActiveTab === 'referrals_admin' && <AdminReferralCentre />}

              {safeActiveTab === 'withdrawals_admin' && <AdminWithdrawalCentre />}

              {safeActiveTab === 'reports_admin' && <ReportsManagement />}

              {safeActiveTab === 'smtp' && <SmtpSettings />}

              {safeActiveTab === 'email_templates' && <EmailTemplatesManagement />}

              {safeActiveTab === 'sms' && <SmsSettingsManagement />}

              {safeActiveTab === 'staff' && <StaffPermissionsManagement />}

              {safeActiveTab === 'kyc_admin' && <AdminKycManagement />}

              {safeActiveTab === 'security_admin' && <AdminSecurityPinManagement />}

              {safeActiveTab === 'audit' && <AuditLogsViewer />}

              {safeActiveTab.startsWith('acc_') && (
                <BusinessManagementAccounting
                  activeModule={safeActiveTab.replace(/^acc_/, '') as AccountingModuleKey}
                  onSelectModule={mod => handleSelectTab(`acc_${mod}` as AdminTabKey)}
                />
              )}

              {safeActiveTab === 'developer_api_mgmt' && <DeveloperApiManagementPage />}

              {safeActiveTab === 'private_ai_studio' && isSuperAdmin && <PrivateAiStudioPage />}

              {safeActiveTab === 'ceo_action_register' && isSuperAdmin && <CeoActionRegister />}

              {safeActiveTab.startsWith('hacos_') && (
                <HacosWorkspace
                  section={
                    safeActiveTab === 'hacos_command_centre'
                      ? 'command_centre'
                      : safeActiveTab === 'hacos_tasks_projects'
                      ? 'tasks_projects'
                      : safeActiveTab === 'hacos_department_workflows'
                      ? 'department_workflows'
                      : safeActiveTab === 'hacos_business_integrations'
                      ? 'business_integrations'
                      : safeActiveTab === 'hacos_customer_service'
                      ? 'customer_service'
                      : safeActiveTab === 'hacos_finance_recon'
                      ? 'finance_recon'
                      : safeActiveTab === 'hacos_reports_automation'
                      ? 'reports_automation'
                      : safeActiveTab === 'hacos_security_compliance'
                      ? 'security_compliance'
                      : safeActiveTab === 'hacos_performance_resilience'
                      ? 'performance_resilience'
                      : safeActiveTab === 'hacos_operations_ops'
                      ? 'operations_ops'
                      : safeActiveTab === 'hacos_scale_multi_tenant'
                      ? 'scale_multitenancy'
                      : safeActiveTab === 'hacos_organization'
                      ? 'organization'
                      : safeActiveTab === 'hacos_identity'
                      ? 'identity'
                      : safeActiveTab === 'hacos_ai_employees'
                      ? 'ai_employees'
                      : safeActiveTab === 'hacos_ai_providers'
                      ? 'ai_providers'
                      : safeActiveTab === 'hacos_ai_tools'
                      ? 'ai_tools'
                      : safeActiveTab === 'hacos_approvals'
                      ? 'approvals'
                      : safeActiveTab === 'hacos_budgets'
                      ? 'budgets_usage'
                      : safeActiveTab === 'hacos_knowledge'
                      ? 'knowledge'
                      : safeActiveTab === 'hacos_commercial'
                      ? 'commercial_admin'
                      : safeActiveTab === 'hacos_developer'
                      ? 'developer_workforce'
                      : safeActiveTab === 'hacos_settings'
                      ? 'settings'
                      : safeActiveTab === 'hacos_audit'
                      ? 'audit_preview'
                      : 'overview'
                  }
                  onSelectSection={sec =>
                    handleSelectTab(
                      `hacos_${
                        sec === 'audit_preview'
                          ? 'audit'
                          : sec === 'budgets_usage'
                          ? 'budgets'
                          : sec === 'commercial_admin'
                          ? 'commercial'
                          : sec === 'developer_workforce'
                          ? 'developer'
                          : sec
                      }` as AdminTabKey
                    )
                  }
                />
              )}
            </Suspense>
          </AdminErrorBoundary>
        </main>
      </div>
    </div>
  );
}
