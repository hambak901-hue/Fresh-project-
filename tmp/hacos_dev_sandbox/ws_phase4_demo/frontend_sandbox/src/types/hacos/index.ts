/**
 * @file src/types/hacos/index.ts
 * HACOS Phase C — Foundation Types & API Contracts
 */

export type HacosSectionKey =
  | 'overview'
  | 'organization'
  | 'identity'
  | 'ai_employees'
  | 'ai_providers'
  | 'ai_tools'
  | 'approvals'
  | 'budgets_usage'
  | 'knowledge'
  | 'command_centre'
  | 'tasks_projects'
  | 'department_workflows'
  | 'business_integrations'
  | 'customer_service'
  | 'finance_recon'
  | 'reports_automation'
  | 'security_compliance'
  | 'performance_resilience'
  | 'operations_ops'
  | 'scale_multitenancy'
  | 'commercial_admin'
  | 'developer_workforce'
  | 'settings'
  | 'audit_preview';

export type HacosRoleSlug =
  | 'ceo'
  | 'chief_of_staff'
  | 'dept_head'
  | 'ai_employee'
  | 'admin'
  | 'manager'
  | 'auditor'
  | 'developer'
  | 'reviewer';

export type HacosPermissionKey =
  | 'hacos'
  | 'hacos.overview.view'
  | 'hacos.organization.view'
  | 'hacos.org.manage'
  | 'hacos.employees.manage'
  | 'hacos.identity.view'
  | 'hacos.roles.manage'
  | 'hacos.permissions.manage'
  | 'hacos.sessions.manage'
  | 'hacos.ai_employees.view'
  | 'hacos.ai_employees.manage'
  | 'hacos.providers.manage'
  | 'hacos.models.view'
  | 'hacos.models.manage'
  | 'hacos.tools.view'
  | 'hacos.tools.manage'
  | 'hacos.tools.execute'
  | 'hacos.approvals.view'
  | 'hacos.approvals.decide'
  | 'hacos.budgets.view'
  | 'hacos.budgets.manage'
  | 'hacos.usage.view'
  | 'hacos.developer.view'
  | 'hacos.developer.audit'
  | 'hacos.developer.execute'
  | 'hacos.developer.escalate'
  | 'hacos.commercial.view'
  | 'hacos.commercial.manage'
  | 'hacos.knowledge.view'
  | 'hacos.knowledge.read'
  | 'hacos.knowledge.write'
  | 'hacos.knowledge.publish'
  | 'hacos.knowledge.manage'
  | 'hacos.command_centre.view'
  | 'hacos.command_centre.manage'
  | 'hacos.briefs.generate'
  | 'hacos.tasks.view'
  | 'hacos.tasks.manage'
  | 'hacos.projects.view'
  | 'hacos.projects.manage'
  | 'hacos.tasks.assign'
  | 'hacos.tasks.verify'
  | 'hacos.workflows.view'
  | 'hacos.workflows.manage'
  | 'hacos.workflows.execute'
  | 'hacos.integrations.view'
  | 'hacos.integrations.manage'
  | 'hacos.integrations.execute'
  | 'hacos.cs.view'
  | 'hacos.cs.triage'
  | 'hacos.cs.approve_reply'
  | 'hacos.finance.view'
  | 'hacos.finance.reconcile'
  | 'hacos.finance.propose_correction'
  | 'hacos.reports.view'
  | 'hacos.reports.build'
  | 'hacos.reports.export'
  | 'hacos.schedules.view'
  | 'hacos.schedules.manage'
  | 'hacos.automation.manage'
  | 'hacos.automation.execute'
  | 'hacos.dead_letters.manage'
  | 'hacos.security.view'
  | 'hacos.security.manage'
  | 'hacos.compliance.manage'
  | 'hacos.privacy.manage'
  | 'hacos.resilience.view'
  | 'hacos.resilience.manage'
  | 'hacos.ops.view'
  | 'hacos.ops.manage'
  | 'hacos.incidents.manage'
  | 'hacos.changes.manage'
  | 'hacos.platform.tenants.view'
  | 'hacos.platform.tenants.manage'
  | 'hacos.countries.manage'
  | 'hacos.mobile_api.manage'
  | 'hacos.settings.view'
  | 'hacos.audit.read'
  | 'hacos.ceo.governance'
  | 'hacos.role.ceo'
  | 'hacos.role.chief_of_staff'
  | 'hacos.role.dept_head'
  | 'hacos.role.auditor'
  | 'hacos.role.developer'
  | 'hacos.role.reviewer'
  | 'hacos.data.read'
  | 'hacos.data.write';

export interface HacosFeatureFlags {
  hacos_master_enabled: boolean;
  phase: string;
  subsections: {
    overview: boolean;
    organization: boolean;
    identity: boolean;
    ai_employees: boolean;
    ai_providers: boolean;
    ai_tools: boolean;
    approvals: boolean;
    budgets_usage: boolean;
    knowledge?: boolean;
    command_centre?: boolean;
    tasks_projects?: boolean;
    department_workflows?: boolean;
    business_integrations?: boolean;
    customer_service?: boolean;
    finance_recon?: boolean;
    reports_automation?: boolean;
    security_compliance?: boolean;
    performance_resilience?: boolean;
    operations_ops?: boolean;
    scale_multitenancy?: boolean;
    commercial_admin?: boolean;
    developer_workforce?: boolean;
    settings: boolean;
    audit_preview: boolean;
  };
  future_phases: {
    ai_employee_runtime: boolean;
    ai_provider_gateway: boolean;
    model_registry: boolean;
    knowledge_rag: boolean;
    ceo_command_centre?: boolean;
    task_orchestration: boolean;
    approval_workflows: boolean;
    cron_worker: boolean;
  };
  governance_locks: {
    ceo_override_protection: boolean;
    chief_of_staff_ceo_bypass_blocked: boolean;
    ai_actor_login_forbidden: boolean;
    ai_shell_execution_forbidden: boolean;
    ai_direct_wallet_write_forbidden: boolean;
    strict_server_rbac_enforcement: boolean;
  };
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface HacosActorContext {
  user_id: string;
  full_name: string;
  email: string;
  platform_role: string;
  hacos_role: HacosRoleSlug;
  is_ceo: boolean;
  is_primary_superadmin?: boolean;
  ceo_country_scope?: string;
  is_chief_of_staff: boolean;
  is_auditor: boolean;
  is_read_only: boolean;
  is_department_scoped: boolean;
  scoped_departments: string[];
  scoped_countries?: string[];
  country_scope: string;
  permissions: string[];
  denied_permissions?: string[];
}

export interface HacosCapabilities {
  can_view_overview: boolean;
  can_view_organization: boolean;
  can_manage_org?: boolean;
  can_manage_employees?: boolean;
  can_view_identity: boolean;
  can_manage_roles: boolean;
  can_manage_permissions: boolean;
  can_manage_sessions: boolean;
  can_view_ai_employees?: boolean;
  can_manage_ai_employees?: boolean;
  can_manage_providers?: boolean;
  can_view_models?: boolean;
  can_manage_models?: boolean;
  can_view_tools?: boolean;
  can_manage_tools?: boolean;
  can_execute_tools?: boolean;
  can_view_approvals?: boolean;
  can_decide_approvals?: boolean;
  can_view_budgets?: boolean;
  can_manage_budgets?: boolean;
  can_view_usage?: boolean;
  can_view_developer?: boolean;
  can_audit_developer?: boolean;
  can_execute_developer?: boolean;
  can_escalate_developer?: boolean;
  can_review_developer?: boolean;
  can_release_developer?: boolean;
  can_view_commercial?: boolean;
  can_manage_commercial?: boolean;
  can_view_knowledge?: boolean;
  can_read_knowledge?: boolean;
  can_write_knowledge?: boolean;
  can_publish_knowledge?: boolean;
  can_manage_knowledge?: boolean;
  can_view_command_centre?: boolean;
  can_manage_command_centre?: boolean;
  can_generate_briefs?: boolean;
  can_view_tasks?: boolean;
  can_manage_tasks?: boolean;
  can_view_projects?: boolean;
  can_manage_projects?: boolean;
  can_assign_tasks?: boolean;
  can_verify_tasks?: boolean;
  can_view_workflows?: boolean;
  can_manage_workflows?: boolean;
  can_execute_workflows?: boolean;
  can_view_integrations?: boolean;
  can_manage_integrations?: boolean;
  can_execute_integrations?: boolean;
  can_view_cs?: boolean;
  can_triage_cs?: boolean;
  can_approve_cs_reply?: boolean;
  can_view_finance?: boolean;
  can_reconcile_finance?: boolean;
  can_propose_finance_correction?: boolean;
  can_view_reports?: boolean;
  can_build_reports?: boolean;
  can_export_reports?: boolean;
  can_view_schedules?: boolean;
  can_manage_schedules?: boolean;
  can_manage_automation?: boolean;
  can_execute_automation?: boolean;
  can_manage_dead_letters?: boolean;
  can_view_security?: boolean;
  can_manage_security?: boolean;
  can_manage_compliance?: boolean;
  can_manage_privacy?: boolean;
  can_view_resilience?: boolean;
  can_manage_resilience?: boolean;
  can_view_ops?: boolean;
  can_manage_ops?: boolean;
  can_manage_incidents?: boolean;
  can_manage_changes?: boolean;
  can_view_platform_scale?: boolean;
  can_manage_tenants?: boolean;
  can_manage_countries?: boolean;
  can_manage_mobile_api?: boolean;
  can_view_settings: boolean;
  can_read_audit: boolean;
  can_manage_ceo_governance: boolean;
  can_manage_ceo_appointments?: boolean;
}

export interface HacosAccessContextResponse {
  success: boolean;
  actor: HacosActorContext;
  capabilities: HacosCapabilities;
  feature_flags: HacosFeatureFlags;
}

export interface HacosDepartment {
  id: string;
  tenant_id: string;
  country_code: string;
  dept_code: string;
  name: string;
  mission: string;
  reporting_line: string;
  head_user_id?: string | null;
  head_name?: string | null;
  head_email?: string | null;
  is_independent_oversight: boolean;
  kpi_summary: string[];
  display_order: number;
  status: 'active' | 'paused' | 'disabled';
  parent_dept_id?: string | null;
  assigned_ai_count: number;
  positions_count?: number;
  ai_head_name?: string | null;
  ai_head_code?: string | null;
  ai_head_title?: string | null;
}

export interface HacosEmployeeRole {
  id: string;
  role_slug: HacosRoleSlug;
  display_name: string;
  actor_class: 'human' | 'ai_employee';
  hierarchy_rank: number;
  description: string;
  default_permissions: string[];
  restrictions: string[];
  is_system_locked: boolean;
  available_in_phase_c: boolean;
}

export interface HacosUserDepartmentScope {
  id: string;
  user_id: string;
  country_code: string;
  department_code: string;
  hacos_role_override?: string | null;
  is_department_head: number | boolean;
  status: 'active' | 'revoked';
  created_at: string;
  full_name: string;
  email: string;
  platform_role: string;
  user_status?: string;
}

export interface HacosCountryConfig {
  id: string;
  tenant_id: string;
  country_code: string;
  country_name: string;
  currency_code: string;
  timezone: string;
  regulatory_profile: string;
  status: 'active' | 'planned' | 'paused';
}

export interface HacosAuditEvent {
  seq_no: number;
  id: string;
  actor_type: 'human' | 'ai_employee' | 'system' | 'worker';
  human_user_id?: string | null;
  department_id?: string | null;
  country_code: string;
  action: string;
  resource_type: string;
  resource_id?: string | null;
  request_id: string;
  before_after_diff: Record<string, unknown>;
  result_status: 'success' | 'denied' | 'failed' | 'escalated' | 'blocked';
  ip_address?: string | null;
  prev_hash: string;
  event_hash: string;
  created_at_utc: string;
  actor_name?: string | null;
  actor_email?: string | null;
  actor_platform_role?: string | null;
}

export interface HacosChainIntegrity {
  verified: boolean;
  checked_events: number;
  broken_seq: number | null;
}

export interface HacosOverviewProviderHealth {
  id: string;
  provider_code: string;
  display_name: string;
  status: string;
  health_status: string;
  circuit_state: string;
  consecutive_failures: number;
}

export interface HacosOverviewResponse {
  success: boolean;
  phase: {
    current: string;
    status: string;
    ai_runtime_available: boolean;
    live_llm_available?: boolean;
    ai_runtime_message: string;
  };
  system_health?: {
    live_llm_available: boolean;
    providers: HacosOverviewProviderHealth[];
    open_circuit_breakers_count: number;
    open_dead_letters_count: number;
    open_incidents_count: number;
    cron_worker_enabled: boolean;
  };
  summary: {
    visible_departments_count: number;
    active_departments_count: number;
    governance_roles_count: number;
    active_console_humans_count: number;
    active_department_scopes_count: number;
    configured_countries_count: number;
    expansion_countries_count?: number;
    active_countries_count?: number;
    audit_events_count: number;
    positions_count?: number;
    human_employees_count?: number;
    provisioned_ai_employees_count: number;
    ai_department_heads_count?: number;
    active_ai_tasks_count: number;
    total_ai_task_runs_count?: number;
    pending_approvals_count?: number;
    pending_tier4_approvals_count: number;
    pending_tier3_approvals_count?: number;
    providers_count?: number;
    active_providers_count?: number;
    healthy_providers_count?: number;
    unhealthy_providers_count?: number;
    open_circuit_breakers_count?: number;
    models_count?: number;
    active_models_count?: number;
    tools_count?: number;
    enabled_tools_count?: number;
    hard_blocked_tools_count?: number;
    budgets_count?: number;
    budget_limit_usd_total?: number;
    ai_spend_usd_total?: number;
    open_department_tasks_count?: number;
    open_executive_alerts_count?: number;
    critical_executive_alerts_count?: number;
    total_knowledge_docs_count?: number;
    published_knowledge_docs_count?: number;
    knowledge_chunks_count?: number;
    total_projects_count?: number;
    active_projects_count?: number;
    open_project_tasks_count?: number;
    position_templates_count?: number;
    workflow_departments_covered_count?: number;
    active_workflows_count?: number;
    business_adapters_count?: number;
    enabled_business_adapters_count?: number;
    open_cs_tickets_count?: number;
    pending_cs_drafts_count?: number;
    open_cs_escalations_count?: number;
    open_finance_discrepancies_count?: number;
    pending_correction_proposals_count?: number;
    authoritative_wallet_liability_ngn?: number | null;
    dev_roles_count?: number;
    dev_open_tasks_count?: number;
    report_definitions_count?: number;
    reports_generated_count?: number;
    active_schedules_count?: number;
    open_security_events_count?: number;
    verified_compliance_controls_count?: number;
    total_compliance_controls_count?: number;
    open_dead_letters_count?: number;
    open_incidents_count?: number;
    total_releases_count?: number;
    tenants_count?: number;
    active_tenants_count?: number;
    commercial_services_count?: number;
    public_api_endpoints_count?: number;
  };
  feature_flags: HacosFeatureFlags;
  countries: HacosCountryConfig[];
  departments_snapshot: HacosDepartment[];
  recent_audit_events: HacosAuditEvent[];
  governance_posture: {
    ceo_authority_locked_to_superadmin: boolean;
    chief_of_staff_override_blocked: boolean;
    ai_actor_login_blocked: boolean;
    portal_role_isolation_active: boolean;
    audit_hash_chain_status: HacosChainIntegrity;
  };
}

export interface HacosEligibleConsoleUser {
  id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
}

export interface HacosOrganizationResponse {
  success: boolean;
  departments: HacosDepartment[];
  roles: HacosEmployeeRole[];
  department_scopes: HacosUserDepartmentScope[];
  eligible_console_users: HacosEligibleConsoleUser[];
  countries: HacosCountryConfig[];
  ai_workforce_status: {
    phase_c_status: string;
    provisioned_count: number;
    message: string;
  };
}

export interface HacosDepartmentDetailResponse {
  success: boolean;
  department: HacosDepartment;
  assigned_humans: HacosUserDepartmentScope[];
  ai_employees: unknown[];
  ai_employees_phase_notice: string;
}

export interface HacosPrerequisiteCheck {
  key: string;
  label: string;
  met: boolean;
}

export interface HacosFeaturePrerequisiteState {
  ready: boolean;
  unlock_ready?: boolean;
  active_schedules_count?: number;
  checks: HacosPrerequisiteCheck[];
  missing: string[];
}

export interface HacosSafetyPrerequisitesMap {
  task_orchestration?: HacosFeaturePrerequisiteState;
  cron_worker?: HacosFeaturePrerequisiteState;
  customer_api_access_enabled?: HacosFeaturePrerequisiteState;
  live_wallet_billing_enabled?: HacosFeaturePrerequisiteState;
  runware_standalone_api_blocked?: HacosFeaturePrerequisiteState;
}

export interface HacosSettingsResponse {
  success: boolean;
  feature_flags: HacosFeatureFlags;
  immutable_locks: string[];
  future_phase_keys: string[];
  controlled_safety_keys?: string[];
  prerequisites?: HacosSafetyPrerequisitesMap;
  commercial_authorizations?: HacosCommercialAuthorizationGate;
  ceo_recovery_mode: boolean;
  can_mutate_flags: boolean;
}

export interface HacosAuditResponse {
  success: boolean;
  events: HacosAuditEvent[];
  chain_integrity: HacosChainIntegrity;
}

export interface HacosCeoAppointment {
  id: string;
  user_id: string;
  tenant_id: string;
  country_code: string;
  appointment_type: 'bootstrap_superadmin' | 'appointed_ceo' | 'regional_ceo';
  title: string;
  appointed_by_user_id?: string | null;
  appointed_by_name?: string | null;
  is_primary: number | boolean;
  status: 'active' | 'suspended' | 'revoked';
  effective_from: string;
  expires_at?: string | null;
  revoked_at?: string | null;
  notes?: string | null;
  user_name?: string;
  user_email?: string;
  platform_role?: string;
}

export interface HacosUserRoleAssignment {
  id: string;
  user_id: string;
  role_slug: string;
  tenant_id: string;
  country_code: string;
  department_code?: string | null;
  assigned_by_user_id?: string | null;
  assigned_by_name?: string | null;
  reason?: string | null;
  status: 'active' | 'suspended' | 'revoked';
  expires_at?: string | null;
  created_at: string;
  user_name?: string;
  user_email?: string;
}

export interface HacosPermissionOverride {
  id: string;
  user_id: string;
  permission_key: string;
  effect: 'allow' | 'deny';
  tenant_id: string;
  country_code: string;
  department_code?: string | null;
  granted_by_user_id?: string | null;
  granted_by_name?: string | null;
  reason?: string | null;
  status: 'active' | 'revoked';
  expires_at?: string | null;
  created_at: string;
  user_name?: string;
  user_email?: string;
}

export interface HacosSessionPolicy {
  id: string;
  policy_key: string;
  display_name: string;
  idle_timeout_minutes: number;
  max_concurrent_sessions: number;
  require_mfa_for_ceo_actions: boolean;
  require_ua_binding: boolean;
  revoke_on_role_change: boolean;
  allow_ai_interactive_login: boolean;
  updated_at?: string;
}

export interface HacosConsoleSession {
  id: string;
  user_id: string;
  jti_prefix: string;
  ip_address?: string | null;
  device_label?: string | null;
  is_revoked: number | boolean;
  last_seen_at?: string | null;
  expires_at: string;
  created_at: string;
  user_name?: string;
  user_email?: string;
  platform_role?: string;
  mfa_enabled?: number | boolean;
}

export interface HacosAiIdentityPlaceholder {
  id: string;
  employee_code: string;
  display_name: string;
  department_code: string;
  department_name?: string | null;
  country_code: string;
  supervisor_user_id?: string | null;
  supervisor_name?: string | null;
  permission_ceiling: string[];
  login_blocked: boolean;
  status: 'locked_phase_d' | 'inactive' | 'retired';
  created_at: string;
}

export interface HacosPermissionHistoryEntry {
  seq_no: number;
  id: string;
  target_user_id?: string | null;
  target_name?: string | null;
  target_email?: string | null;
  actor_user_id?: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  change_type: string;
  role_slug?: string | null;
  permission_key?: string | null;
  country_code: string;
  department_code?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  request_id: string;
  ip_address?: string | null;
  created_at_utc: string;
}

export interface HacosIdentityEmployee {
  user_id: string;
  full_name: string;
  email: string;
  platform_role: string;
  hacos_role: HacosRoleSlug;
  status: string;
  mfa_enabled: boolean;
  mfa_method: string;
  last_login_at?: string | null;
  is_ceo: boolean;
  is_primary_superadmin: boolean;
  departments: string[];
  countries: string[];
  role_assignments: HacosUserRoleAssignment[];
  permission_overrides: HacosPermissionOverride[];
  department_scopes: HacosUserDepartmentScope[];
  effective_permissions: string[];
  denied_permissions: string[];
  active_sessions_count: number;
}

export interface HacosIdentityDirectoryResponse {
  success: boolean;
  summary: {
    visible_employees_count: number;
    active_ceo_appointments_count: number;
    active_role_assignments_count: number;
    active_permission_overrides_count: number;
    active_console_sessions_count: number;
    ai_identity_placeholders_count: number;
  };
  employees: HacosIdentityEmployee[];
  ceo_appointments: HacosCeoAppointment[];
  role_assignments: HacosUserRoleAssignment[];
  permission_overrides: HacosPermissionOverride[];
  session_policies: HacosSessionPolicy[];
  ai_identities: HacosAiIdentityPlaceholder[];
  departments: Array<{ dept_code: string; name: string; country_code: string; status: string }>;
  roles: Array<{ role_slug: HacosRoleSlug; display_name: string; actor_class: string; hierarchy_rank: number; is_system_locked: number | boolean }>;
  countries: Array<{ country_code: string; country_name: string; currency_code: string; status: string }>;
  assignable_permissions: string[];
}

export interface HacosUserIdentityInspectionResponse {
  success: boolean;
  employee: HacosIdentityEmployee;
  active_sessions: HacosConsoleSession[];
  permission_history: HacosPermissionHistoryEntry[];
  base_role: string;
}

export interface HacosSessionsResponse {
  success: boolean;
  sessions: HacosConsoleSession[];
  policies: HacosSessionPolicy[];
}

export interface HacosPermissionHistoryResponse {
  success: boolean;
  history: HacosPermissionHistoryEntry[];
}

// ---- PHASE E DOMAIN TYPES ----

export interface HacosPosition {
  id: string;
  tenant_id: string;
  country_code: string;
  position_code: string;
  department_code: string;
  department_name?: string | null;
  title: string;
  level_rank: number;
  reports_to_position_id?: string | null;
  reports_to_title?: string | null;
  reports_to_code?: string | null;
  employment_type: 'human' | 'ai_employee' | 'hybrid';
  description?: string | null;
  is_head_position: boolean;
  status: 'active' | 'paused' | 'archived';
}

export interface HacosHumanEmployee {
  id: string;
  employee_code: string;
  user_id?: string | null;
  department_code: string;
  department_name?: string | null;
  country_code: string;
  position_id?: string | null;
  position_title?: string | null;
  manager_employee_id?: string | null;
  manager_name?: string | null;
  full_name: string;
  work_email: string;
  job_title: string;
  employment_status: 'active' | 'suspended' | 'on_leave' | 'archived';
  platform_role?: string | null;
  hired_at?: string | null;
  notes?: string | null;
}

export interface HacosEmployeeTransfer {
  id: string;
  employee_type: 'human' | 'ai_employee';
  employee_id: string;
  from_department_code?: string | null;
  to_department_code: string;
  reason: string;
  authorized_by_name?: string | null;
  request_id: string;
  created_at: string;
}

export interface HacosOrgChartAiEmployee {
  id: string;
  employee_code: string;
  display_name: string;
  job_title: string;
  status: string;
  position_id?: string | null;
  reports_to_ai_employee_id?: string | null;
  reports_to_label?: string | null;
  is_department_head?: boolean;
  assigned_dashboard_label?: string | null;
  assigned_modules?: string[];
  knowledge_domains?: string[];
  assigned_tools?: string[];
  operational_readiness?: string;
  login_blocked?: boolean;
}

export interface HacosOrgChartResponse {
  success: boolean;
  ceos: Array<{ id: string; user_id: string; title: string; country_code: string; full_name: string; email: string }>;
  chiefs_of_staff: Array<{ user_id: string; full_name: string; email: string; country_code: string }>;
  ai_chiefs_of_staff?: HacosOrgChartAiEmployee[];
  workforce_summary?: {
    departments_count: number;
    positions_count: number;
    human_employees_count: number;
    ai_employees_count: number;
    active_ai_employees_count: number;
    department_heads_count: number;
    mr_cris_retained: boolean;
    live_text_model_available: boolean;
    live_text_model_note: string;
  };
  departments: Array<{
    id: string;
    dept_code: string;
    name: string;
    reporting_line: string;
    status: string;
    is_independent_oversight: boolean;
    head_name?: string | null;
    ai_head?: HacosOrgChartAiEmployee | null;
    human_employees: Array<{ id: string; employee_code: string; full_name: string; job_title: string; employment_status: string }>;
    ai_employees: HacosOrgChartAiEmployee[];
  }>;
}

export interface HacosAiProvider {
  id: string;
  provider_code: string;
  display_name: string;
  vendor_type: string;
  base_url: string;
  auth_mode: 'bearer' | 'header_key' | 'query_key' | 'none';
  auth_header_name?: string | null;
  has_api_key: boolean;
  secret_masked?: string | null;
  key_version: number;
  modalities: string[];
  rpm_limit: number;
  tpm_limit: number;
  timeout_sec: number;
  data_retention_policy: string;
  health_status: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  last_health_check_at?: string | null;
  last_health_message?: string | null;
  status: 'active' | 'paused' | 'disabled';
  circuit_state?: string;
  consecutive_failures?: number;
  last_latency_ms?: number;
  total_requests?: number;
  total_failures?: number;
}

export interface HacosAiModel {
  id: string;
  provider_id: string;
  provider_code?: string;
  provider_name?: string;
  provider_status?: 'active' | 'paused' | 'disabled';
  provider_model_id: string;
  display_name: string;
  category: 'text' | 'image' | 'video' | 'audio_tts' | 'audio_stt' | 'embedding' | 'multimodal';
  capabilities: string[];
  input_modalities?: string[];
  output_modalities?: string[];
  context_window_tokens: number;
  max_input_tokens: number;
  max_output_tokens: number;
  supports_tool_calling: boolean;
  supports_structured_output: boolean;
  pricing_unit: string;
  input_cost_usd: number;
  output_cost_usd: number;
  unit_cost_usd: number;
  rpm_limit?: number | null;
  tpm_limit?: number | null;
  daily_request_limit?: number | null;
  monthly_request_limit?: number | null;
  pricing_notes?: string | null;
  pricing_verified?: boolean;
  is_default_for_category: boolean;
  availability_status: 'available' | 'degraded' | 'unavailable' | 'deprecated';
  health_status?: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  last_health_check_at?: string | null;
  last_health_message?: string | null;
  consecutive_failures?: number;
  avg_latency_ms?: number;
  total_requests?: number;
  total_failures?: number;
  description?: string | null;
  model_schema?: Record<string, unknown> | null;
  supported_parameters?: string[];
  schema_pricing_rules?: Record<string, unknown> | null;
  cost_currency?: string;
  pricing_basis?: string;
  pricing_source?: string;
  pricing_version?: number;
  pricing_effective_date?: string | null;
  last_synced_at?: string | null;
  provider_sync_source?: string | null;
  capabilities_verified?: boolean;
  capabilities_verified_at?: string | null;
  capabilities_verified_by?: string | null;
  capability_source?: string | null;
  discovery_metadata?: Record<string, unknown> | null;
  provider_health_status?: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  provider_health_message?: string | null;
  provider_circuit_state?: string | null;
  provider_circuit_open_until?: string | null;
  effective_health_status?: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  effective_availability_status?: 'available' | 'degraded' | 'unavailable' | 'deprecated';
  effective_health_reason?: string | null;
  blocked_by_provider?: boolean;
  status: 'active' | 'paused' | 'disabled';
}

export interface HacosDepartmentModelPolicy {
  id: string;
  department_code: string;
  department_name?: string;
  country_code: string;
  task_category: string;
  primary_model_id?: string | null;
  primary_model_name?: string | null;
  fallback_model_id?: string | null;
  fallback_model_name?: string | null;
  max_tokens_cap: number;
  temperature_cap: number;
  require_human_review: boolean;
  allowed_model_ids: string[];
  status: 'active' | 'paused';
}

export type HacosAiEmployeeStatus = 'draft' | 'active' | 'paused' | 'suspended' | 'disabled' | 'archived';

export interface HacosAiEmployee {
  id: string;
  employee_code: string;
  identity_registry_id?: string | null;
  display_name: string;
  job_title: string;
  country_code: string;
  department_code: string;
  department_name?: string | null;
  position_id?: string | null;
  position_title?: string | null;
  supervisor_user_id?: string | null;
  supervisor_name?: string | null;
  provider_id?: string | null;
  provider_code?: string | null;
  primary_model_id?: string | null;
  primary_model_name?: string | null;
  fallback_model_id?: string | null;
  fallback_model_name?: string | null;
  system_instructions?: string | null;
  responsibilities: string[];
  data_access_scopes: string[];
  permission_ceiling: string[];
  budget_daily_usd: number;
  budget_monthly_usd: number;
  daily_request_limit?: number | null;
  monthly_request_limit?: number | null;
  max_tokens_per_run: number;
  max_steps_per_run: number;
  max_concurrent_tasks: number;
  timeout_sec: number;
  retry_limit: number;
  schedule_cron?: string | null;
  approval_required_risk_level: 'low' | 'medium' | 'high' | 'critical';
  status: HacosAiEmployeeStatus;
  login_blocked: boolean;
  reports_to_ai_employee_id?: string | null;
  reports_to_label?: string | null;
  is_department_head?: boolean;
  assigned_dashboard_label?: string | null;
  assigned_modules?: string[];
  knowledge_domains?: string[];
  approval_boundaries?: string[];
  measurable_kpis?: string[];
  assigned_tools?: string[];
  assigned_tools_count?: number;
  assigned_tool_keys?: string[];
  operational_readiness?: string;
  total_runs_count?: number;
  total_spend_usd?: number;
}

export interface HacosAiEmployeePermission {
  id: string;
  ai_employee_id: string;
  permission_key: string;
  effect: 'allow' | 'deny';
  granted_by_name?: string | null;
  status: 'active' | 'revoked';
}

export interface HacosAiTool {
  id: string;
  tool_key: string;
  display_name: string;
  category: string;
  description?: string | null;
  required_permission_key: string;
  permitted_departments: string[];
  risk_classification: 'low' | 'medium' | 'high' | 'critical';
  requires_human_approval: boolean;
  approval_tier: number;
  rate_limit_per_hour: number;
  timeout_sec: number;
  is_hard_blocked: boolean;
  availability_status: 'available' | 'maintenance' | 'disabled';
  status: 'active' | 'paused' | 'disabled';
  assigned_ai_count?: number;
}

export interface HacosAiToolExecutionLog {
  id: string;
  request_id: string;
  ai_employee_id: string;
  ai_employee_name?: string | null;
  employee_code?: string | null;
  tool_key: string;
  department_code: string;
  approval_id?: string | null;
  result_status: 'success' | 'denied' | 'failed' | 'blocked' | 'pending_approval';
  error_code?: string | null;
  error_message?: string | null;
  duration_ms: number;
  executed_at: string;
}

export interface HacosAiTaskHumanReport {
  requested: string;
  completed: string;
  unfinished: string;
  blockers: string;
  cost_comparison: string;
  needs_human_review: string;
}

export interface HacosAiTaskRun {
  id: string;
  run_code: string;
  ai_employee_id: string;
  ai_employee_name?: string | null;
  employee_code?: string | null;
  department_code: string;
  task_title: string;
  input_summary?: string | null;
  output_summary?: string | null;
  provider_code?: string | null;
  model_name?: string | null;
  status: 'queued' | 'running' | 'pending_approval' | 'completed' | 'failed' | 'cancelled' | 'blocked';
  steps_taken: number;
  tool_calls_count: number;
  tokens_used: number;
  estimated_cost_usd: number;
  actual_cost_usd?: number | null;
  duration_ms: number;
  error_code?: string | null;
  error_message?: string | null;
  human_report?: HacosAiTaskHumanReport;
  created_at: string;
}

export interface HacosApprovalPlainSummary {
  requester: string;
  proposed_action: string;
  why_needed: string;
  estimated_cost: string;
  risks: string;
  impact_if_approved: string;
  impact_if_rejected: string;
  reversibility: string;
}

export interface HacosApproval {
  id: string;
  approval_code: string;
  tier: number;
  action_type: string;
  resource_type: string;
  resource_id?: string | null;
  department_code: string;
  country_code: string;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  reason: string;
  requested_by_type: 'human' | 'ai_employee' | 'system';
  requested_by_user_id?: string | null;
  requested_by_user_name?: string | null;
  requested_by_ai_id?: string | null;
  requested_by_ai_name?: string | null;
  required_role: string;
  payload_snapshot: Record<string, unknown>;
  payload_sha256: string;
  status: 'pending' | 'clarification_requested' | 'approved' | 'rejected' | 'cancelled' | 'expired' | 'executed' | 'failed';
  plain_summary?: HacosApprovalPlainSummary;
  decision_channel?: string;
  original_phrase?: string | null;
  interpreted_action?: string | null;
  decision_language?: string;
  clarification_question?: string | null;
  clarification_response?: string | null;
  decided_by_name?: string | null;
  decision_note?: string | null;
  decided_at?: string | null;
  expires_at: string;
  executed_by_name?: string | null;
  executed_at?: string | null;
  execution_result?: Record<string, unknown> | null;
  is_ai_hard_blocked_action?: boolean;
  created_at: string;
}

export interface HacosApprovalHistoryEntry {
  id: string;
  from_status?: string | null;
  to_status: string;
  actor_type: string;
  actor_name?: string | null;
  note?: string | null;
  audit_ref: string;
  created_at: string;
}

export interface HacosBudget {
  id: string;
  budget_code: string;
  scope_type: 'global' | 'department' | 'ai_employee' | 'provider' | 'model';
  scope_id: string;
  period_type: 'daily' | 'monthly';
  period_key: string;
  currency_code: string;
  limit_usd: number;
  spent_estimated_usd: number;
  spent_actual_usd: number;
  reserved_usd?: number;
  warning_threshold_pct: number;
  hard_stop_enabled: boolean;
  utilization_pct: number;
  status: 'active' | 'paused' | 'locked' | 'archived';
}

export interface HacosAiUsageLog {
  id: string;
  request_id: string;
  ai_employee_id?: string | null;
  ai_employee_name?: string | null;
  employee_code?: string | null;
  department_code: string;
  provider_code?: string | null;
  model_name?: string | null;
  capability: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens?: number;
  total_tokens: number;
  triggered_by_user_id?: string | null;
  triggered_by_name?: string | null;
  fallback_used?: boolean;
  estimated_cost_usd: number;
  actual_cost_usd?: number | null;
  cost_basis: 'estimated' | 'provider_reported' | 'reconciled' | 'unknown';
  cost_snapshot_id?: string | null;
  pricing_version?: number | null;
  pricing_basis?: string | null;
  pricing_source?: string | null;
  usage_units?: number;
  usage_unit_type?: string | null;
  latency_ms: number;
  status: 'success' | 'failed' | 'blocked' | 'budget_blocked';
  error_code?: string | null;
  created_at: string;
}

export interface HacosPerformanceMetrics {
  success: boolean;
  totals: {
    total_requests: number;
    successful_requests: number;
    failed_requests: number;
    budget_blocked_requests: number;
    total_tokens: number;
    estimated_cost_usd: number;
    actual_cost_usd: number;
    reconciled_count: number;
    avg_latency_ms: number;
    completed_runs: number;
    failed_runs: number;
  };
  by_department: Array<{
    department_code: string;
    requests_count: number;
    total_tokens: number;
    estimated_cost_usd: number;
    actual_cost_usd: number;
    avg_latency_ms: number;
  }>;
  by_provider_model: Array<{
    provider_code: string;
    provider_name: string;
    model_name: string;
    provider_model_id: string;
    requests_count: number;
    total_tokens: number;
    estimated_cost_usd: number;
    actual_cost_usd: number;
    avg_latency_ms: number;
  }>;
  by_ai_employee: Array<{
    ai_employee_id: string;
    employee_code: string;
    ai_employee_name: string;
    department_code: string;
    requests_count: number;
    successful_requests: number;
    total_tokens: number;
    estimated_cost_usd: number;
    actual_cost_usd: number;
    avg_latency_ms: number;
  }>;
}

// ---- PHASE F: AI PROVIDER GATEWAY & RUNWARE ----

export interface HacosGatewayAdapterCapability {
  vendor_type: string;
  display_name: string;
  official_endpoint?: string;
  supported_categories: string[];
  unsupported_categories: string[];
  supports_tool_calling: boolean;
  supports_structured_output: boolean;
  supports_async_polling: boolean;
  supports_provider_cost_reporting: boolean;
  auth_modes: string[];
  url_retention_note?: string;
}

export interface HacosGatewayNormalizedMediaItem {
  kind: 'image' | 'video' | 'audio';
  uuid?: string | null;
  url?: string | null;
  base64_data?: string | null;
  data_uri?: string | null;
  url_ephemeral_ttl_warning?: boolean;
}

export interface HacosGatewayJob {
  id: string;
  request_id: string;
  task_uuid?: string | null;
  provider_id: string;
  provider_code?: string;
  vendor_type: string;
  model_id: string;
  model_name?: string;
  department_code: string;
  category: string;
  status: 'completed' | 'processing' | 'failed';
  retry_count: number;
  finish_reason?: string | null;
  input_tokens: number;
  output_tokens: number;
  media_units: number;
  estimated_cost_usd: number;
  actual_cost_usd?: number | null;
  cost_basis: 'estimated' | 'provider_reported' | 'reconciled' | 'unknown';
  cost_snapshot_id?: string | null;
  pricing_version?: number | null;
  pricing_basis?: string | null;
  pricing_source?: string | null;
  usage_units?: number;
  usage_unit_type?: string | null;
  latency_ms: number;
  http_status?: number | null;
  error_code?: string | null;
  error_message?: string | null;
  created_at: string;
}

export interface HacosGatewayExecutePayload {
  category: 'text' | 'image' | 'video' | 'audio_tts' | 'audio_stt' | 'embedding' | 'multimodal';
  department_code?: string;
  country_code?: string;
  user_id?: string;
  role_slug?: string;
  ai_employee_id?: string;
  task_type?: string;
  model_id?: string;
  prompt?: string;
  system_prompt?: string;
  max_tokens?: number;
  temperature?: number;
  required_capabilities?: string[];
  required_input_modalities?: string[];
  required_output_modalities?: string[];
  require_tool_calling?: boolean;
  require_structured_output?: boolean;
  width?: number;
  height?: number;
  steps?: number;
  number_results?: number;
  output_format?: 'JPG' | 'PNG' | 'WEBP';
  output_type?: 'URL' | 'base64Data' | 'dataURI';
  duration?: number;
  delivery_method?: 'sync' | 'async';
  idempotency_key?: string;
  simulate_error?: string;
}

export interface HacosGatewayExecuteResponse {
  success: boolean;
  ok: boolean;
  request_id?: string;
  provider_id?: string;
  provider_code?: string;
  vendor_type: string;
  model_id?: string;
  model_display_name?: string;
  category: string;
  status: 'completed' | 'processing' | 'failed';
  progress?: number;
  task_uuid?: string | null;
  output_text: string;
  tool_calls: Array<Record<string, unknown>>;
  media: HacosGatewayNormalizedMediaItem[];
  input_tokens: number;
  output_tokens: number;
  media_units: number;
  estimated_cost_usd?: number;
  actual_cost_usd: number | null;
  cost_basis: 'estimated' | 'provider_reported' | 'reconciled' | 'unknown';
  cost_snapshot_id?: string | null;
  pricing_version?: number | null;
  pricing_basis?: string | null;
  pricing_source?: string | null;
  usage_units?: number;
  usage_unit_type?: string | null;
  latency_ms: number;
  http_status: number;
  finish_reason: string;
  retry_count?: number;
  failover_used?: boolean;
  idempotent_replay?: boolean;
  error_code?: string;
  message?: string;
}

// ---- PHASE G: AI MODEL MANAGEMENT, ROUTING RULES & BUDGET ALERTS ----

export type HacosRoutingStrategy = 'priority_order' | 'lowest_cost' | 'lowest_latency' | 'capability_match';

export interface HacosAiRoutingRule {
  id: string;
  rule_code: string;
  name: string;
  priority: number;
  country_code: string;
  department_code: string;
  ai_employee_id?: string | null;
  ai_employee_name?: string | null;
  ai_employee_code?: string | null;
  task_type: string;
  task_category: 'text' | 'image' | 'video' | 'audio_tts' | 'audio_stt' | 'embedding' | 'multimodal' | '*';
  routing_strategy: HacosRoutingStrategy;
  primary_model_id?: string | null;
  primary_model_name?: string | null;
  primary_provider_model_id?: string | null;
  fallback_model_ids: string[];
  required_capabilities: string[];
  required_input_modalities: string[];
  required_output_modalities: string[];
  require_tool_calling: boolean;
  require_structured_output: boolean;
  max_tokens_cap: number;
  temperature_cap: number;
  status: 'active' | 'paused' | 'disabled';
  created_at?: string;
  updated_at?: string;
}

export interface HacosRoutingSimulationCandidate {
  id: string;
  provider_model_id: string;
  display_name: string;
  provider_id: string;
  provider_code?: string;
  provider_name?: string;
  input_cost_usd: number;
  output_cost_usd: number;
  unit_cost_usd: number;
  avg_latency_ms?: number;
  health_status?: string;
}

export interface HacosRoutingSkippedCandidate {
  model_id: string;
  display_name?: string | null;
  provider_code?: string | null;
  source?: string;
  reason: string;
}

export interface HacosRoutingSimulationResult {
  success?: boolean;
  matched_source: string;
  matched_rule_id?: string | null;
  matched_rule_code?: string | null;
  routing_strategy: string;
  selected_model?: HacosRoutingSimulationCandidate | null;
  fallback_chain: HacosRoutingSimulationCandidate[];
  skipped_candidates: HacosRoutingSkippedCandidate[];
}

export interface HacosBudgetAlert {
  id: string;
  budget_id?: string | null;
  budget_code?: string | null;
  scope_type: 'global' | 'department' | 'ai_employee' | 'provider' | 'model';
  scope_id: string;
  alert_type: 'warning_threshold' | 'hard_stop_blocked' | 'employee_limit_exceeded' | 'request_limit_exceeded';
  severity?: 'info' | 'warning' | 'critical';
  utilization_pct: number;
  limit_usd: number;
  spent_usd: number;
  message: string;
  status: 'unread' | 'acknowledged' | 'resolved';
  acknowledged_by_user_id?: string | null;
  acknowledged_by_name?: string | null;
  acknowledged_at?: string | null;
  created_at: string;
}

export interface HacosDeveloperWorkflowStepDef {
  step: number;
  code: string;
  title: string;
  phase: string;
  status?: 'pending' | 'in_progress' | 'done' | 'blocked';
  notes?: string;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface HacosDeveloperTask {
  id: string;
  task_code: string;
  title: string;
  objective: string;
  task_category?:
    | 'development_request'
    | 'bug_report'
    | 'feature_request'
    | 'technical_investigation'
    | 'architecture_change'
    | 'refactoring'
    | 'security_remediation'
    | 'testing_assignment'
    | 'release_preparation'
    | 'documentation_task'
    | string;
  department_code?: string;
  priority?: 'low' | 'medium' | 'high' | 'critical';
  project_id?: string | null;
  project_task_id?: string | null;
  project_task_code?: string | null;
  owner_type?: 'human' | 'ai_employee' | string;
  owner_ai_employee_id?: string | null;
  owner_ai_name?: string | null;
  acceptance_criteria?: string[];
  defect_severity?: 'none' | 'low' | 'medium' | 'high' | 'critical' | string;
  reproduction_steps?: string | null;
  release_tag?: string | null;
  target_area: string;
  target_environment: 'local' | 'staging' | 'production_plan_only';
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  current_step: number;
  step_states: HacosDeveloperWorkflowStepDef[];
  affected_files: string[];
  status: 'open' | 'in_progress' | 'awaiting_approval' | 'escalated' | 'verified' | 'closed' | 'blocked';
  escalation_reason?: string | null;
  assigned_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HacosDevRole {
  id: string;
  role_code: string;
  title: string;
  department_code: string;
  position_template_code: string;
  actor_class: 'human' | 'ai_assisted' | string;
  reporting_to_role_code?: string | null;
  hierarchy_order: number;
  responsibilities: string[];
  permissions: string[];
  can_approve_code_review: boolean;
  can_approve_security_review: boolean;
  can_approve_release: boolean;
  assigned_user_id?: string | null;
  assigned_user_name?: string | null;
  assigned_user_email?: string | null;
  assigned_ai_employee_id?: string | null;
  assigned_ai_name?: string | null;
  is_active: boolean;
  is_system_locked: boolean;
  created_at: string;
  updated_at: string;
}

export interface HacosDevRepository {
  id: string;
  repo_slug: string;
  provider: string;
  remote_url?: string | null;
  default_branch: string;
  staging_branch: string;
  production_branch: string;
  protected_branches: string[];
  require_mandatory_tests: boolean;
  require_code_review: boolean;
  require_security_review: boolean;
  require_ceo_release_approval: boolean;
  ai_direct_production_blocked: boolean;
  last_commit_sha?: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface HacosDevChangeReview {
  id: string;
  change_request_id: string;
  review_type: 'code_review' | 'security_review';
  decision: 'approved' | 'changes_requested' | 'rejected';
  reviewer_user_id: string;
  reviewer_name?: string | null;
  reviewer_email?: string | null;
  reviewer_role_code: string;
  comments: string;
  checklist: string[];
  created_at: string;
}

export interface HacosDevTestRun {
  id: string;
  run_code: string;
  change_request_id?: string | null;
  cr_code?: string | null;
  cr_title?: string | null;
  developer_task_id?: string | null;
  commit_sha?: string | null;
  test_category: string;
  test_suite_name: string;
  command_or_scope: string;
  environment: 'local' | 'ci' | 'staging' | string;
  is_mandatory: boolean;
  status: 'passed' | 'failed' | 'blocked' | 'skipped' | string;
  passed_count: number;
  failed_count: number;
  skipped_count: number;
  duration_ms: number;
  evidence_summary: string;
  artifacts: string[];
  executed_by_user_id: string;
  executor_name?: string | null;
  created_at: string;
}

export interface HacosDevChangeRequest {
  id: string;
  cr_code: string;
  title: string;
  summary: string;
  developer_task_id?: string | null;
  task_code?: string | null;
  developer_task_title?: string | null;
  project_task_id?: string | null;
  repository_id?: string | null;
  repo_slug?: string | null;
  branch_name: string;
  base_branch: string;
  base_commit_sha?: string | null;
  head_commit_sha?: string | null;
  target_environment: 'local' | 'staging' | 'production_plan_only';
  current_stage: string;
  stage_history: Array<{ stage: string; at: string; by_user_id?: string; notes?: string }>;
  affected_files: string[];
  diff_patch?: string | null;
  rollback_plan: string;
  proposed_by_type: 'human' | 'ai_employee' | string;
  proposed_by_user_id?: string | null;
  proposer_name?: string | null;
  proposed_by_ai_id?: string | null;
  plan_approval_id?: string | null;
  release_approval_id?: string | null;
  mandatory_tests_passed: boolean;
  code_review_status: 'pending' | 'approved' | 'changes_requested' | 'rejected' | string;
  security_review_status: 'pending' | 'approved' | 'changes_requested' | 'rejected' | string;
  staging_validated: boolean;
  release_status: string;
  reviews?: HacosDevChangeReview[];
  test_runs?: HacosDevTestRun[];
  created_at: string;
  updated_at: string;
}

export interface HacosDevCodebaseIntelligence {
  indexed_at: string;
  counts: {
    php_routes: number;
    express_routes: number;
    controllers: number;
    services: number;
    adapters: number;
    test_suites: number;
    schema_tables: number;
    env_variable_names: number;
    docs_count: number;
    runtime_dependencies: number;
  };
  php_routes: Array<{ method: string; path: string; handler: string; source: string }>;
  express_routes: Array<{ method: string; path: string; source: string }>;
  controllers: string[];
  services: string[];
  adapters: string[];
  test_suites: string[];
  env_variable_names: string[];
  dependencies: {
    runtime: Array<{ name: string; version: string }>;
    dev: Array<{ name: string; version: string }>;
  };
  docs: string[];
  rbac_summary: {
    canonical_roles: string[];
    permissions_count: number;
    ceo_locked_permissions: string[];
  };
  schema_tables: Record<string, string[]>;
  secret_exclusion_guarantee: string;
}

export interface HacosDevIntelligenceQueryResponse {
  success: boolean;
  question: string;
  tokens: string[];
  answer_summary: string;
  citations: Array<{ kind: string; ref: string; detail: string }>;
  matched_routes: Array<{ method: string; path: string; handler: string; source: string }>;
  matched_tables: Array<{ table: string; columns_count: number; sample_columns: string[] }>;
  matched_files: string[];
  source_hits: Array<{ path: string; line: number; preview: string }>;
  missing_context_flags: string[];
  truthfulness_guarantee: string;
}

export interface HacosDeveloperEscalation {
  id: string;
  task_id?: string | null;
  task_code?: string | null;
  task_title?: string | null;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  title: string;
  summary: string;
  recommended_action?: string | null;
  escalated_to_role: string;
  status: 'open' | 'acknowledged' | 'resolved' | 'rejected';
  resolution_notes?: string | null;
  creator_name?: string | null;
  resolver_name?: string | null;
  created_at: string;
  resolved_at?: string | null;
}

export interface HacosDeveloperAuditSnapshot {
  id: string;
  audit_type: string;
  total_files_scanned: number;
  code_files_count: number;
  docs_files_count: number;
  secrets_excluded_count: number;
  coverage_score: number;
  findings: Array<{ check: string; status: string; detail: string }>;
  summary: Record<string, any>;
  auditor_name?: string | null;
  created_at: string;
}

export interface HacosDeveloperOverviewResponse {
  success: boolean;
  system_knowledge: {
    platform_name: string;
    architecture_stack: Record<string, string>;
    live_metrics: Record<string, number>;
    domains: Array<{
      domain: string;
      stack: string;
      key_tables: string[];
      security_controls: string;
    }>;
    database_tables: Array<{ table: string; approx_rows: number; engine: string }>;
  };
  project_knowledge: {
    scannable_roots: Record<string, { files_count: number; bytes: number }>;
    indexed_files_total: number;
    excluded_sensitive_files_count: number;
    hacos_runtime_phase: string;
    migrations_inventory: Array<{
      migration_key: string;
      upgrade_file: string;
      has_rollback: boolean;
      rollback_file?: string | null;
    }>;
    documentation_inventory: Array<{ path: string; size_bytes: number; status: string }>;
    truthfulness_rule: string;
  };
  environments: {
    current_runtime: Record<string, any>;
    environments: Array<{
      name: string;
      domain: string;
      web_docroot: string;
      api_path: string;
      env_isolation: string;
      developer_policy: string;
    }>;
    deployment_checklists: Record<string, string[]>;
  };
  workflow_steps: HacosDeveloperWorkflowStepDef[];
  escalation_rules: Array<{
    id: string;
    category: string;
    severity: string;
    trigger: string;
    escalates_to: string;
    mandatory_action: string;
  }>;
  tasks: HacosDeveloperTask[];
  escalations: HacosDeveloperEscalation[];
  audit_snapshots: HacosDeveloperAuditSnapshot[];
  roles?: HacosDevRole[];
  repositories?: HacosDevRepository[];
  change_requests?: HacosDevChangeRequest[];
  test_runs?: HacosDevTestRun[];
  codebase_intelligence?: HacosDevCodebaseIntelligence;
  task_categories?: string[];
  test_categories?: string[];
  change_stages?: string[];
  dashboard_metrics?: {
    open_tasks: number;
    open_defects: number;
    pending_code_reviews: number;
    pending_security_reviews: number;
    failing_mandatory_tests: number;
    total_test_runs: number;
    open_escalations: number;
    release_ready_count: number;
    roles_count: number;
    repositories_count: number;
  };
}

export interface HacosDeveloperSourceSearchResponse {
  success: boolean;
  query: string;
  root_filter: string;
  scanned_roots: string[];
  total_safe_files_indexed: number;
  excluded_sensitive_files_count: number;
  results: Array<{
    path: string;
    root: string;
    ext: string;
    size_bytes: number;
    mtime: string;
    line_hits: Array<{ line: number; preview: string }>;
  }>;
}

// ---- PHASE F/G — COMMERCIAL AI ADMINISTRATION ----

export interface HacosCommercialAuthorizationGate {
  id: string;
  policy_key: string;
  customer_api_access_enabled: boolean;
  live_wallet_billing_enabled: boolean;
  runware_standalone_api_blocked: boolean;
  runware_written_permission_verified: boolean;
  written_permission_reference?: string | null;
  terms_review_notes?: string | null;
  approved_by_ceo_user_id?: string | null;
  approved_by_ceo_name?: string | null;
  approved_at?: string | null;
}

export interface HacosProviderCostSnapshot {
  id: string;
  model_id: string;
  model_name?: string;
  provider_model_id?: string;
  provider_id: string;
  provider_code?: string;
  version_number: number;
  cost_currency: string;
  pricing_unit: string;
  pricing_basis: string;
  input_cost_usd: number;
  output_cost_usd: number;
  unit_cost_usd: number;
  schema_pricing_rules?: Record<string, unknown> | null;
  pricing_source: string;
  pricing_notes?: string | null;
  pricing_verified: boolean;
  effective_date: string;
  created_at: string;
}

export interface HacosStaffModelAssignment {
  id: string;
  assignment_code: string;
  assignment_scope: 'department' | 'role' | 'human_user' | 'ai_employee';
  department_code: string;
  department_name?: string | null;
  role_slug?: string | null;
  user_id?: string | null;
  user_name?: string | null;
  user_email?: string | null;
  ai_employee_id?: string | null;
  ai_employee_name?: string | null;
  ai_employee_code?: string | null;
  task_category: string;
  provider_id?: string | null;
  provider_code?: string | null;
  primary_model_id: string;
  primary_model_name?: string | null;
  primary_provider_model_id?: string | null;
  fallback_model_ids: string[];
  required_capabilities: string[];
  max_tokens_cap: number;
  temperature_cap: number;
  budget_daily_usd?: number | null;
  budget_monthly_usd?: number | null;
  daily_request_limit?: number | null;
  monthly_request_limit?: number | null;
  require_human_review: boolean;
  workflow_step: 'catalogue' | 'model_selected' | 'department_assigned' | 'employee_assigned' | 'budget_configured' | 'activated';
  workflow_stage?: string;
  staff_selection_reason?: string | null;
  activation_readiness?: Record<string, boolean>;
  status: 'draft' | 'active' | 'paused' | 'disabled';
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface HacosCommercialService {
  id: string;
  service_code: string;
  service_name: string;
  description?: string | null;
  category: 'text' | 'image' | 'video' | 'audio_tts' | 'audio_stt' | 'embedding' | 'multimodal';
  provider_id?: string | null;
  provider_code?: string | null;
  vendor_type?: string | null;
  model_id?: string | null;
  model_name?: string | null;
  provider_model_id?: string | null;
  plan_tier: string;
  package_name?: string | null;
  pricing_unit: string;
  internal_provider_cost_usd: number;
  customer_price_usd: number;
  customer_price_ngn: number;
  min_charge_usd: number;
  gross_margin_usd: number;
  margin_pct: number;
  usage_allowance: number;
  usage_limit?: number | null;
  currency_code: string;
  availability_status: 'available' | 'paused' | 'disabled';
  current_version: number;
  effective_date: string;
}

export interface HacosCommercialPricingVersion {
  id: string;
  service_id: string;
  service_code?: string;
  service_name?: string;
  version_number: number;
  pricing_unit: string;
  internal_provider_cost_usd: number;
  customer_price_usd: number;
  customer_price_ngn: number;
  min_charge_usd: number;
  usage_allowance: number;
  usage_limit?: number | null;
  effective_date: string;
  change_reason?: string | null;
  created_at: string;
}

export interface HacosCommercialCustomerOverride {
  id: string;
  user_id: string;
  customer_name?: string;
  customer_email?: string;
  service_id: string;
  service_code?: string;
  service_name?: string;
  custom_price_usd?: number | null;
  custom_price_ngn?: number | null;
  custom_min_charge_usd?: number | null;
  custom_usage_allowance?: number | null;
  custom_usage_limit?: number | null;
  discount_pct: number;
  effective_date: string;
  expires_at?: string | null;
  status: 'active' | 'paused' | 'revoked';
  notes?: string | null;
}

export interface HacosCustomerApiAccount {
  id: string;
  user_id: string;
  customer_name?: string;
  customer_email?: string;
  user_wallet_balance: number;
  account_code: string;
  plan_tier: string;
  allowed_service_codes: string[];
  rpm_limit: number;
  daily_request_limit: number;
  monthly_request_limit: number;
  monthly_spend_cap_ngn: number;
  status: 'disabled' | 'active' | 'suspended' | 'revoked';
  notes?: string | null;
  created_at: string;
}

export interface HacosCustomerApiKey {
  id: string;
  api_account_id: string;
  account_code?: string;
  user_id: string;
  customer_email?: string;
  key_label: string;
  key_prefix: string;
  secret_masked: string;
  allowed_service_codes?: string[] | null;
  rpm_limit_override?: number | null;
  status: 'active' | 'revoked' | 'expired';
  last_used_at?: string | null;
  expires_at?: string | null;
  revoked_at?: string | null;
  created_at: string;
}

export interface HacosCustomerApiUsageLog {
  id: string;
  request_id: string;
  idempotency_key?: string | null;
  api_account_id: string;
  account_code?: string;
  user_id: string;
  customer_name?: string;
  customer_email?: string;
  service_id: string;
  service_code?: string;
  service_name?: string;
  provider_code?: string | null;
  model_name?: string | null;
  units_consumed: number;
  internal_provider_cost_usd: number;
  customer_selling_price_usd: number;
  customer_charged_amount_ngn: number;
  actual_provider_cost_usd?: number | null;
  gross_margin_usd: number;
  wallet_transaction_id?: string | null;
  status: 'success' | 'blocked' | 'failed' | 'dry_run';
  block_reason?: string | null;
  created_at: string;
}

export interface HacosCommercialOverviewResponse {
  success: boolean;
  authorizations: HacosCommercialAuthorizationGate;
  prerequisites?: HacosSafetyPrerequisitesMap;
  providers: HacosAiProvider[];
  models: HacosAiModel[];
  cost_snapshots: HacosProviderCostSnapshot[];
  staff_assignments: HacosStaffModelAssignment[];
  services: HacosCommercialService[];
  pricing_versions: HacosCommercialPricingVersion[];
  customer_overrides: HacosCommercialCustomerOverride[];
  api_accounts: HacosCustomerApiAccount[];
  api_keys: HacosCustomerApiKey[];
  usage_logs: HacosCustomerApiUsageLog[];
  reference_lists: {
    departments: Array<{ dept_code: string; name: string; status: string }>;
    roles: Array<{ role_slug: string; display_name: string; actor_class: string }>;
    console_users: Array<{ id: string; full_name: string; email: string; role: string }>;
    ai_employees: Array<{ id: string; employee_code: string; display_name: string; department_code: string; status: string }>;
    customer_users: Array<{ id: string; full_name: string; email: string; role: string; wallet_balance: number }>;
    workflow_steps: string[];
    workflow_stages?: string[];
  };
}

// ---- PHASE H — CORPORATE KNOWLEDGE REPOSITORY ----

export type HacosKnowledgeClassification = 'public' | 'internal' | 'confidential' | 'restricted';
export type HacosKnowledgeAudienceScope = 'internal_staff' | 'customer_approved' | 'executive_only';
export type HacosKnowledgeLifecycleStatus =
  | 'draft'
  | 'pending_approval'
  | 'published'
  | 'stale'
  | 'archived'
  | 'rejected';

export interface HacosKnowledgeStats {
  total_documents: number;
  published_count: number;
  pending_approval_count: number;
  stale_count: number;
  injection_flagged_count: number;
  customer_portal_count: number;
  total_chunks: number;
  open_conflicts: number;
}

export interface HacosKnowledgeDocument {
  id: string;
  doc_code: string;
  title: string;
  summary?: string | null;
  source_type: string;
  original_filename?: string | null;
  mime_type?: string | null;
  file_size_bytes: number;
  storage_ref?: string | null;
  source_checksum: string;
  topic_key?: string | null;
  department_code: string;
  shared_departments: string[];
  country_code: string;
  classification: HacosKnowledgeClassification;
  audience_scope: HacosKnowledgeAudienceScope;
  owner_user_id?: string | null;
  owner_name?: string | null;
  approved_by_user_id?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  published_at?: string | null;
  review_due_at?: string | null;
  expires_at?: string | null;
  current_version: number;
  processing_status: string;
  lifecycle_status: HacosKnowledgeLifecycleStatus;
  prompt_injection_flagged: boolean;
  injection_findings: Array<{ pattern: string; match: string }>;
  conflict_count: number;
  tags: string[];
  extraction_error?: string | null;
  created_by_user_id?: string | null;
  created_by_name?: string | null;
  updated_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HacosKnowledgeVersion {
  id: string;
  document_id: string;
  version_number: number;
  checksum_sha256: string;
  extracted_text: string;
  extracted_char_count: number;
  chunk_count: number;
  embedding_model_id: string;
  change_notes?: string | null;
  status: string;
  created_by_user_id?: string | null;
  created_by_name?: string | null;
  approved_by_user_id?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  created_at: string;
}

export interface HacosKnowledgeChunk {
  id: string;
  document_id: string;
  version_number: number;
  chunk_index: number;
  heading_path?: string | null;
  content_text: string;
  token_count: number;
  keywords: string[];
  embedding_model_id: string;
  department_code: string;
  country_code: string;
  classification: HacosKnowledgeClassification;
  audience_scope: HacosKnowledgeAudienceScope;
  created_at: string;
}

export interface HacosKnowledgeConflict {
  id: string;
  document_id: string;
  conflicting_document_id: string;
  doc_code?: string;
  doc_title?: string;
  conflicting_doc_code?: string;
  conflicting_doc_title?: string;
  conflict_type: string;
  severity: string;
  summary: string;
  status: 'open' | 'resolved' | 'dismissed';
  resolution_notes?: string | null;
  resolved_by_user_id?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

export interface HacosKnowledgeIngestionJob {
  id: string;
  document_id: string;
  doc_code?: string;
  title?: string;
  version_number: number;
  validation_status: string;
  extraction_status: string;
  extracted_chars: number;
  chunks_created: number;
  injection_flagged: boolean;
  duration_ms: number;
  error_message?: string | null;
  created_at: string;
}

export interface HacosKnowledgeRetrievalResult {
  chunk_id: string;
  document_id: string;
  doc_code: string;
  title: string;
  version_number: number;
  chunk_index: number;
  heading_path: string;
  department_code: string;
  country_code: string;
  classification: HacosKnowledgeClassification;
  audience_scope: HacosKnowledgeAudienceScope;
  citation: string;
  hybrid_score: number;
  fulltext_score: number;
  semantic_score: number;
  injection_sanitized: boolean;
  excerpt: string;
  fenced_context: string;
}

export interface HacosKnowledgeRetrievalLog {
  id: string;
  request_id: string;
  actor_type: string;
  actor_id?: string | null;
  actor_name?: string | null;
  department_code?: string | null;
  country_code: string;
  routing_class: 'structured_db' | 'live_api' | 'knowledge_rag';
  query_text: string;
  matched_doc_ids: string[];
  citations: Array<{ document_id: string; doc_code: string; citation: string; score: number }>;
  result_count: number;
  injection_blocked_count: number;
  latency_ms: number;
  created_at: string;
}

export interface HacosKnowledgeRetrieveResponse {
  success: boolean;
  request_id: string;
  routing_class: 'structured_db' | 'live_api' | 'knowledge_rag';
  routing_notice: string;
  results: HacosKnowledgeRetrievalResult[];
  citations: Array<{ document_id: string; doc_code: string; citation: string; score: number }>;
  latency_ms: number;
}

export type HacosLearningSourceType =
  | 'ai_task_run'
  | 'cos_feedback'
  | 'cos_conversation'
  | 'incident_resolution'
  | 'customer_support'
  | 'manual_lesson';

export type HacosLearningStatus = 'pending_approval' | 'approved_published' | 'rejected' | 'withdrawn';

export interface HacosLearningLesson {
  id: string;
  lesson_code: string;
  source_type: HacosLearningSourceType | string;
  source_ref_id?: string | null;
  department_code: string;
  country_code: string;
  topic_key?: string | null;
  title: string;
  lesson_text: string;
  classification: HacosKnowledgeClassification;
  audience_scope: HacosKnowledgeAudienceScope;
  prompt_injection_flagged: boolean;
  pii_redacted: boolean;
  status: HacosLearningStatus;
  distillation_mode: 'deterministic' | 'live_gateway' | string;
  helpful_count: number;
  needs_revision_count: number;
  published_document_id?: string | null;
  created_by_user_id?: string | null;
  created_by_name?: string | null;
  reviewed_by_user_id?: string | null;
  reviewed_by_name?: string | null;
  review_note?: string | null;
  reviewed_at?: string | null;
  conflict_warning?: string | null;
  similar_lessons?: Array<{
    id: string;
    lesson_code: string;
    title: string;
    status: string;
  }>;
  created_at: string;
  updated_at: string;
}

export interface HacosLearningStats {
  total_lessons: number;
  pending_approval_count: number;
  approved_published_count: number;
  rejected_count: number;
  withdrawn_count?: number;
  helpful_total: number;
}

export interface HacosKnowledgeOverviewResponse {
  success: boolean;
  stats: HacosKnowledgeStats;
  learning_stats?: HacosLearningStats;
  learning_lessons?: HacosLearningLesson[];
  documents: HacosKnowledgeDocument[];
  conflicts: HacosKnowledgeConflict[];
  ingestion_jobs: HacosKnowledgeIngestionJob[];
  retrieval_logs: HacosKnowledgeRetrievalLog[];
  departments: Array<{ dept_code: string; name: string; status: string }>;
}

export interface HacosPublicKnowledgeArticle {
  id: string;
  doc_code: string;
  title: string;
  summary?: string | null;
  department_code: string;
  country_code: string;
  version: number;
  published_at?: string | null;
  tags: string[];
  content_preview: string;
}

// ---- PHASE I — CHIEF OF STAFF & CEO COMMAND CENTRE ----

export interface HacosCosAttachment {
  id: string;
  thread_id: string;
  message_id?: string | null;
  original_filename: string;
  mime_type: string;
  extension: string;
  file_category: 'image' | 'pdf' | 'document' | 'spreadsheet' | 'text' | 'audio' | 'video' | 'archive' | string;
  size_bytes: number;
  sha256_hash?: string;
  extraction_status: 'ready' | 'partial' | 'failed' | 'pending' | string;
  excerpt?: string;
  extracted_length?: number;
  metadata?: {
    width?: number;
    height?: number;
    page_count?: number;
    total_entries?: number;
    uncompressed_bytes?: number;
    compression_ratio?: number;
    safety_flags?: string[];
    extracted_to_disk?: boolean;
    ai_analysis_status?: string;
    transcription_status?: string;
    analysis_status?: string;
    vision_model_used?: string;
    stt_model_used?: string;
    capability_note?: string;
    entries_preview?: Array<{
      name: string;
      size_bytes: number;
      compressed_bytes: number;
      is_dir: boolean;
      flagged: boolean;
    }>;
    [key: string]: any;
  };
  error_message?: string | null;
  download_url: string;
  created_at: string;
}

export interface HacosCosLinkPreview {
  ok: boolean;
  url: string;
  original_url?: string;
  domain?: string;
  http_status?: number;
  content_type?: string;
  title?: string;
  description?: string;
  excerpt?: string;
  fetched_at?: string;
  truncated?: boolean;
  error?: string;
  blocked_reason?: string;
}

export interface HacosCosThread {
  id: string;
  thread_code: string;
  title: string;
  department_scope: string;
  country_code: string;
  brief_mode: 'interactive' | 'daily_brief' | 'weekly_brief' | 'monthly_brief' | 'risk_review';
  is_private?: boolean;
  status: 'active' | 'archived';
  created_by_user_id: string;
  created_by_name?: string;
  last_message_at?: string | null;
  message_count?: number;
  created_at: string;
  updated_at: string;
}

export interface HacosCosMessageCitation {
  type: 'knowledge' | 'database' | 'governance' | 'attachment' | 'external_link';
  ref: string;
  title: string;
  timestamp: string;
}

export interface HacosApprovalDecisionInterpretation {
  matched: boolean;
  executed: boolean;
  confirmation_required: boolean;
  ambiguity?: boolean;
  intent: 'approved' | 'rejected' | 'clarify' | 'none';
  detected_language: string;
  interpreted_action: string;
  approval?: HacosApproval;
  candidates?: HacosApproval[];
  reply: string;
}

export type HacosCosActionPreview =
  | {
      type: 'company_summary';
      date: string;
      reports_submitted: number;
      active_departments: number;
      missing_reports: number;
      open_tasks: number;
      pending_approvals: number;
      open_alerts: number;
    }
  | {
      type: 'department_status';
      department_code: string;
      department_name: string;
      open_tasks: number;
      escalated_tasks: number;
      latest_report?: HacosDepartmentReport | null;
    }
  | {
      type: 'task_created';
      task: HacosDepartmentTask;
    }
  | {
      type: 'ai_report';
      report: HacosAiTaskHumanReport;
      recent_runs?: HacosAiTaskRun[];
    }
  | {
      type: 'pending_approvals';
      approvals: HacosApproval[];
    }
  | {
      type: 'approval_decision';
      decision: HacosApprovalDecisionInterpretation;
    }
  | {
      type: 'activation_plan';
      safety_locks: {
        customer_api_access_enabled: boolean;
        live_wallet_billing_enabled: boolean;
        runware_standalone_api_blocked: boolean;
      };
      prerequisites: {
        orchestration_ready: boolean;
        cron_ready: boolean;
      };
    }
  | {
      type: 'payment_issues';
      issues: Array<{
        kind: string;
        customer_ref: string;
        amount_ngn: string;
        status: string;
        plain_explanation: string;
      }>;
    }
  | {
      type: 'audit_recommendation';
      response_mode?: 'executive' | 'technical';
      department_code?: string;
      delegated_to?: string | null;
      blocker_code?: string;
      requires_ceo_approval?: boolean;
      audit_scope?: string;
      evidence_counts?: {
        verified: number;
        missing: number;
        blocked: number;
        assumptions: number;
      };
    }
  | {
      type: 'approval_created';
      response_mode?: 'executive' | 'technical';
      department_code?: string;
      approval_code?: string;
      source_intent?: string;
      executed?: boolean;
    }
  | {
      type: 'execution_gate';
      response_mode?: 'executive' | 'technical';
      department_code?: string;
      executed?: boolean;
      requires_ceo_approval?: boolean;
    }
  | {
      type: string;
      [key: string]: unknown;
    };

export interface HacosCosProcessingStage {
  stage: string;
  message: string;
  status: 'active' | 'done' | 'skipped' | 'error';
  timestamp?: string;
  detail?: string;
}

export interface HacosCosMessage {
  id: string;
  thread_id: string;
  sender_role: 'executive' | 'chief_of_staff' | 'system';
  sender_user_id?: string | null;
  sender_name?: string | null;
  client_message_id?: string | null;
  message_text: string;
  detected_language?: string;
  response_language?: string;
  intent_key?: string | null;
  action_preview?: HacosCosActionPreview | null;
  attachments?: HacosCosAttachment[];
  submitted_urls?: HacosCosLinkPreview[];
  routing_mode: 'structured_db' | 'knowledge_rag' | 'hybrid' | 'policy_refusal' | 'brief' | 'conversational';
  model_used?: string | null;
  model_invocation_status?:
    | 'live_gateway'
    | 'grounded_synthesis'
    | 'unavailable_disclosed'
    | 'llm_failed_disclosed'
    | 'direct_conversational'
    | 'refused';
  verified_facts: string[];
  missing_data_gaps: string[];
  recommended_actions: string[];
  citations: HacosCosMessageCitation[];
  tool_trace: Array<{ tool: string; scope: string; status: string; summary: string }>;
  processing_stages?: HacosCosProcessingStage[];
  optimistic?: boolean;
  send_error?: string;
  created_at: string;
}

export interface HacosExecutiveBrief {
  id: string;
  brief_code: string;
  period_type: 'daily' | 'weekly' | 'monthly' | 'ad_hoc';
  period_label: string;
  country_code: string;
  department_scope: string;
  generated_by_user_id: string;
  generated_by_name?: string | null;
  executive_summary: string;
  verified_facts: Array<{ domain: string; metric: string; value: string; observed_at: string }>;
  missing_reports: Array<{ dept_code: string; department_name: string; status: string; reason: string }>;
  active_alerts_snapshot: Array<{ alert_code: string; severity: string; title: string }>;
  recommended_actions: Array<{ priority: string; department_code: string; action: string; requires_approval: boolean }>;
  citations: HacosCosMessageCitation[];
  model_used?: string | null;
  status: 'draft' | 'published' | 'archived';
  created_at: string;
}

export interface HacosDepartmentTask {
  id: string;
  task_code: string;
  title: string;
  description: string;
  department_code: string;
  department_name?: string | null;
  country_code: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'in_progress' | 'blocked' | 'awaiting_approval' | 'escalated' | 'completed' | 'cancelled';
  assigned_to_user_id?: string | null;
  assigned_to_name?: string | null;
  assigned_ai_employee_id?: string | null;
  assigned_ai_employee_name?: string | null;
  due_at?: string | null;
  is_overdue?: boolean;
  approval_id?: string | null;
  escalation_reason?: string | null;
  resolution_notes?: string | null;
  created_by_user_id: string;
  created_by_name?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HacosDepartmentReport {
  id: string;
  report_code: string;
  department_code: string;
  department_name?: string | null;
  country_code: string;
  period_type: 'daily' | 'weekly' | 'monthly';
  period_label: string;
  summary: string;
  kpi_highlights: string[];
  blockers: string[];
  risk_status: 'green' | 'amber' | 'red';
  submitted_by_user_id: string;
  submitted_by_name?: string | null;
  submitted_at: string;
}

export interface HacosExecutiveDecision {
  id: string;
  decision_code: string;
  title: string;
  decision_summary: string;
  department_code: string;
  country_code: string;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  status: 'proposed' | 'awaiting_approval' | 'approved' | 'rejected' | 'executed';
  approval_id?: string | null;
  approval_status?: string | null;
  payload_snapshot?: Record<string, unknown>;
  decided_by_user_id?: string | null;
  decided_by_name?: string | null;
  decided_at?: string | null;
  created_by_user_id: string;
  created_by_name?: string | null;
  created_at: string;
}

export interface HacosExecutiveAlert {
  id: string;
  alert_code: string;
  source_module: string;
  department_code: string;
  country_code: string;
  severity: 'info' | 'warning' | 'high' | 'critical';
  title: string;
  details: string;
  status: 'open' | 'acknowledged' | 'resolved';
  acknowledged_by_user_id?: string | null;
  acknowledged_by_name?: string | null;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

export interface HacosCommandCentreOverviewResponse {
  success: boolean;
  generated_at: string;
  widgets: {
    company_operational_status: {
      total_users: number;
      active_orders_or_tx: number;
      pending_manual_funding: number;
      wallet_liability_ngn: number;
      printing_orders_count: number;
      neco_batches_count: number;
      data_scope_note: string;
    };
    department_health: {
      total_departments: number;
      active_departments: number;
      reports_submitted_current_period: number;
      missing_reports_count: number;
      missing_departments: Array<{ dept_code: string; name: string }>;
    };
    tasks_summary: {
      total: number;
      open: number;
      in_progress: number;
      blocked: number;
      escalated: number;
      overdue: number;
      completed: number;
    };
    pending_approvals: {
      total_pending: number;
      tier4_critical: number;
      high_risk: number;
    };
    cos_activity: {
      active_threads: number;
      briefs_generated: number;
      decisions_total: number;
      decisions_awaiting_approval: number;
    };
    alerts_summary: {
      open_total: number;
      critical_unacknowledged: number;
      high_unacknowledged: number;
    };
    ai_usage_spend: {
      total_requests: number;
      estimated_cost_usd: number;
      actual_cost_usd: number;
      active_budgets_count: number;
      unread_budget_alerts: number;
    };
    provider_model_health: {
      active_providers: number;
      healthy_providers: number;
      active_models: number;
      effective_healthy_models?: number;
      blocked_by_provider_models?: number;
      unhealthy_models: number;
      outbound_providers_active?: number;
      outbound_providers_healthy?: number;
      outbound_open_circuits?: number;
    };
    workforce_readiness?: {
      human_active: number;
      ai_total: number;
      ai_active: number;
      ai_with_model: number;
      ai_model_ready: number;
      ai_model_blocked: number;
      staff_model_assignments: number;
    };
    audit_issues_summary?: {
      total: number;
      open: number;
      p0_open: number;
      p1_open: number;
      awaiting_ceo_approval: number;
      verified_fixed: number;
    };
    handovers_summary?: {
      total: number;
      pending_review: number;
      evidence_verified: number;
    };
    recommendations_summary?: {
      total: number;
      proposed: number;
      approved: number;
    };
    automation_status?: {
      workflows_defined: number;
      workflows_active: number;
      schedules_active: number;
      cron_secret_configured: boolean;
      finance_discrepancies_open: number;
    };
    developer_workforce: {
      open_tasks: number;
      open_defects?: number;
      pending_code_reviews?: number;
      failing_mandatory_tests?: number;
      release_ready_count?: number;
      open_escalations: number;
      critical_escalations: number;
    };
    commercial_api: {
      customer_api_access_enabled: boolean;
      live_wallet_billing_enabled: boolean;
      runware_standalone_api_blocked: boolean;
      api_accounts_count: number;
      services_count: number;
      public_api_apps_active?: number;
      public_api_endpoints_enabled?: number;
      public_api_requests_count?: number;
    };
    knowledge_posture: {
      published_docs: number;
      stale_docs: number;
      open_conflicts: number;
      injection_flagged_docs: number;
    };
    audit_posture: {
      total_events: number;
      chain_verified: boolean;
      broken_seq: number | null;
    };
  };
  threads: HacosCosThread[];
  briefs: HacosExecutiveBrief[];
  tasks: HacosDepartmentTask[];
  department_reports: HacosDepartmentReport[];
  decisions: HacosExecutiveDecision[];
  alerts: HacosExecutiveAlert[];
  departments: Array<{ dept_code: string; name: string; status: string }>;
  approvals_available: Array<{ id: string; approval_code: string; action_type: string; status: string; tier: number; department_code: string }>;
}

// ---- PHASE J — TASKS & PROJECTS ENGINE ----

export type HacosProjectTaskStatus =
  | 'draft'
  | 'queued'
  | 'blocked'
  | 'assigned'
  | 'in_progress'
  | 'awaiting_approval'
  | 'completed_pending_verify'
  | 'revision_requested'
  | 'verified'
  | 'rejected'
  | 'failed'
  | 'cancelled'
  | 'archived';

export interface HacosDepartmentOption {
  dept_code: string;
  name: string;
  status: string;
}

export interface HacosProject {
  id: string;
  project_code: string;
  title: string;
  objective?: string;
  scope?: string | null;
  description?: string;
  department_code: string;
  department_name?: string | null;
  country_code: string;
  priority?: 'low' | 'medium' | 'high' | 'critical';
  owner_user_id?: string | null;
  owner_name?: string | null;
  target_date?: string | null;
  budget_usd?: number;
  resource_allocation?: string | null;
  progress_pct?: number;
  status: 'draft' | 'active' | 'blocked' | 'completed' | 'cancelled' | 'archived';
  closure_approval_id?: string | null;
  closed_by_user_id?: string | null;
  closed_by_name?: string | null;
  closure_notes?: string | null;
  completed_at?: string | null;
  archived_at?: string | null;
  created_by_user_id?: string;
  updated_by_user_id?: string | null;
  created_at: string;
  task_stats?: {
    total: number;
    verified: number;
    pending_verify: number;
    blocked: number;
    overdue: number;
    open: number;
  };
  milestone_stats?: {
    total: number;
    completed: number;
  };
}

export interface HacosProjectMilestone {
  id: string;
  project_id: string;
  title: string;
  description?: string | null;
  deliverable_notes?: string | null;
  due_date?: string | null;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  display_order: number;
  completed_by_user_id?: string | null;
  completed_by_name?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface HacosProjectDependency {
  id: string;
  project_id: string;
  depends_on_project_id: string;
  dependency_type: 'finish_to_start' | 'approval_gate';
  project_code?: string;
  depends_on_project_code?: string;
  depends_on_project_title?: string;
  depends_on_status?: string;
  created_at: string;
}

export interface HacosProjectTask {
  id: string;
  task_code: string;
  project_id?: string | null;
  project_code?: string | null;
  project_title?: string | null;
  milestone_id?: string | null;
  milestone_title?: string | null;
  department_code: string;
  country_code: string;
  title: string;
  description: string;
  acceptance_criteria?: string | null;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: HacosProjectTaskStatus;
  assignee_type: 'human' | 'ai_employee' | 'unassigned';
  assignee_user_id?: string | null;
  assignee_name?: string | null;
  assignee_ai_employee_id?: string | null;
  assignee_ai_name?: string | null;
  assignee_ai_dept?: string | null;
  requires_approval: boolean | number;
  approval_id?: string | null;
  due_at?: string | null;
  is_overdue?: boolean;
  deliverable_summary?: string | null;
  evidence_summary?: string | null;
  verification_notes?: string | null;
  verification_evidence_json?: string | null;
  verification_evidence?: Record<string, any> | null;
  rejection_reason?: string | null;
  revision_count?: number;
  verified_by_user_id?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  archived_at?: string | null;
  comments_count?: number;
  attachments_count?: number;
  runs_count?: number;
  created_by_user_id?: string;
  created_by_name?: string | null;
  created_at: string;
}

export interface HacosTaskDependency {
  id: string;
  task_id: string;
  depends_on_task_id: string;
  dependency_type: 'finish_to_start' | 'approval_gate';
  task_code?: string;
  depends_on_task_code?: string;
  depends_on_title?: string;
  depends_on_status?: string;
  created_at: string;
}

export interface HacosTaskComment {
  id: string;
  task_id: string;
  author_type: 'human' | 'ai_employee' | 'system';
  author_user_id?: string | null;
  author_name?: string | null;
  author_ai_employee_id?: string | null;
  author_ai_name?: string | null;
  comment_text: string;
  created_at: string;
}

export interface HacosTaskAttachment {
  id: string;
  task_id: string;
  file_name: string;
  artifact_type: 'report' | 'evidence' | 'screenshot' | 'specification' | 'document' | 'log' | 'link' | 'other';
  storage_ref: string;
  sha256_checksum: string;
  uploaded_by_user_id?: string | null;
  uploaded_by_name?: string | null;
  created_at: string;
}

export interface HacosAuditActivityItem {
  id: string;
  actor_type: string;
  actor_name?: string | null;
  action: string;
  resource_type: string;
  result_status: string;
  before_after_diff_json?: string | null;
  created_at_utc: string;
}

export interface HacosDepartmentWorkload {
  department_code: string;
  department_name: string;
  active_projects: number;
  total_tasks: number;
  in_progress: number;
  pending_verify: number;
  blocked: number;
  overdue: number;
  verified: number;
  rejected: number;
  revision_requested: number;
  ai_runs: number;
  ai_cost_usd: number;
}

export interface HacosTaskExecutionRun {
  id: string;
  task_id: string;
  ai_employee_id?: string | null;
  ai_employee_name?: string | null;
  triggered_by_name?: string | null;
  provider_id?: string | null;
  model_id?: string | null;
  model_name?: string | null;
  request_id?: string | null;
  idempotency_key?: string | null;
  prompt_summary?: string | null;
  output_summary: string;
  citations?: Array<{ doc_code?: string; title?: string; citation?: string }>;
  citations_json?: string;
  input_tokens?: number;
  output_tokens?: number;
  tokens_used?: number;
  estimated_cost_usd: number;
  actual_cost_usd?: number | null;
  cost_basis?: 'estimated' | 'provider_reported' | 'reconciled' | 'unknown';
  latency_ms?: number;
  error_code?: string | null;
  error_message?: string | null;
  status: string;
  created_at: string;
}

export interface HacosProjectDetailResponse {
  success: boolean;
  project: HacosProject;
  milestones: HacosProjectMilestone[];
  tasks: HacosProjectTask[];
  upstream_dependencies: Array<{ id: string; depends_on_project_id: string; project_code: string; title: string; status: string; dependency_type: string }>;
  downstream_dependencies: Array<{ id: string; project_id: string; project_code: string; title: string; status: string; dependency_type: string }>;
  closure_readiness: {
    ready: boolean;
    active_task_count: number;
    verified_task_count: number;
    unverified_task_count: number;
  };
  activity: HacosAuditActivityItem[];
}

export interface HacosTaskDetailResponse {
  success: boolean;
  task: HacosProjectTask;
  upstream_dependencies: Array<{ id: string; depends_on_task_id: string; task_code: string; title: string; status: string; department_code: string; dependency_type: string }>;
  downstream_dependencies: Array<{ id: string; task_id: string; task_code: string; title: string; status: string; department_code: string; dependency_type: string }>;
  comments: HacosTaskComment[];
  attachments: HacosTaskAttachment[];
  execution_runs: HacosTaskExecutionRun[];
  activity: HacosAuditActivityItem[];
}

export interface HacosTasksProjectsOverviewResponse {
  success: boolean;
  summary: {
    total_projects: number;
    active_projects: number;
    completed_projects: number;
    total_tasks: number;
    queued_tasks: number;
    assigned_tasks: number;
    in_progress_tasks: number;
    pending_verify_tasks: number;
    revision_requested_tasks: number;
    verified_tasks: number;
    rejected_tasks: number;
    blocked_tasks: number;
    overdue_tasks: number;
    execution_runs_count: number;
    total_ai_tokens: number;
    total_ai_cost_usd: number;
  };
  department_workload: HacosDepartmentWorkload[];
  departments: HacosDepartmentOption[];
  projects: HacosProject[];
  milestones: HacosProjectMilestone[];
  project_dependencies: HacosProjectDependency[];
  tasks: HacosProjectTask[];
  dependencies: HacosTaskDependency[];
  execution_runs: HacosTaskExecutionRun[];
}

// ---- PHASE K — DEPARTMENT WORKFLOWS & 40 CANONICAL POSITION TEMPLATES ----

export interface HacosLiveDepartmentRef {
  dept_code: string;
  name: string;
  country_code?: string;
  reporting_line?: string;
  is_independent_oversight?: number | boolean;
  display_order?: number;
}

export interface HacosPositionTemplate {
  id: string;
  template_code: string;
  department_code: string;
  title: string;
  actor_class: 'human' | 'ai_employee' | 'hybrid';
  hierarchy_level: number;
  reports_to_template_code?: string | null;
  default_permissions?: string[];
  default_permissions_json?: string;
  responsibilities?: string[];
  responsibilities_json?: string;
  restrictions?: string[];
  restrictions_json?: string;
  qualifications?: string[];
  qualifications_json?: string;
  is_active?: boolean | number;
  active_instances_count?: number;
  parent_position_id?: string | null;
  instantiated_positions?: Array<{
    id: string;
    position_code: string;
    title: string;
    reports_to_position_id?: string | null;
    country_code?: string;
    status: string;
  }>;
}

export interface HacosDepartmentWorkflowStep {
  id: string;
  workflow_id: string;
  step_order: number;
  step_title: string;
  description?: string | null;
  owner_template_code?: string | null;
  actor_type: 'human' | 'ai_employee' | 'human_approval';
  requires_approval: boolean | number;
  approval_tier: number;
  instructions?: string;
  expected_inputs?: string[];
  expected_outputs?: string[];
  sla_hours?: number | null;
  depends_on_step_order?: number | null;
  retry_limit?: number;
}

export interface HacosDepartmentWorkflow {
  id: string;
  workflow_code: string;
  department_code: string;
  country_code: string;
  name: string;
  description: string;
  objective?: string | null;
  trigger_type: string;
  sla_hours: number;
  version?: number;
  parent_workflow_id?: string | null;
  is_latest_version?: number | boolean;
  status: 'draft' | 'active' | 'paused' | 'archived';
  runs_count?: number;
  active_runs_count?: number;
  completed_runs_count?: number;
  steps: HacosDepartmentWorkflowStep[];
  created_at: string;
  updated_at?: string;
}

export interface HacosDepartmentWorkflowRunStep {
  id: string;
  run_id: string;
  workflow_id: string;
  step_order: number;
  step_title: string;
  owner_template_code?: string | null;
  actor_type: 'human' | 'ai_employee' | 'human_approval';
  requires_approval: boolean | number;
  approval_tier: number;
  depends_on_step_order?: number | null;
  retry_limit: number;
  attempt_count: number;
  sla_hours?: number | null;
  status: 'pending' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'skipped' | 'cancelled';
  linked_task_id?: string | null;
  approval_id?: string | null;
  output_summary?: string | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface HacosDepartmentWorkflowRun {
  id: string;
  run_code: string;
  workflow_id: string;
  workflow_name?: string;
  workflow_code?: string;
  workflow_version?: number;
  total_steps?: number;
  department_code: string;
  country_code: string;
  current_step_order: number;
  status: 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  approval_id?: string | null;
  linked_task_id?: string | null;
  outcome_summary?: string | null;
  failure_reason?: string | null;
  approval?: {
    id: string;
    action_type: string;
    status: string;
    tier: number;
    risk_level: string;
    reason?: string;
  } | null;
  steps?: HacosDepartmentWorkflowRunStep[];
  started_by_user_id?: string;
  completed_at?: string | null;
  created_at: string;
}

export interface HacosDepartmentWorkflowsOverviewResponse {
  success: boolean;
  summary: {
    position_templates_count: number;
    position_templates_inactive?: number;
    templates_instantiated_count?: number;
    departments_covered: number;
    live_departments_count?: number;
    workflows_count: number;
    active_workflows: number;
    paused_workflows?: number;
    workflow_runs_count: number;
    running_runs?: number;
    awaiting_approval_runs: number;
    completed_runs?: number;
    failed_runs?: number;
  };
  departments?: HacosLiveDepartmentRef[];
  department_template_counts: Record<string, number>;
  position_templates: HacosPositionTemplate[];
  workflows: HacosDepartmentWorkflow[];
  runs: HacosDepartmentWorkflowRun[];
}

// ---- PHASE L — BUSINESS INTEGRATION ADAPTERS ----

export interface HacosBusinessIntegrationAdapter {
  id: string;
  adapter_key: string;
  domain_name: string;
  department_code: string;
  source_table: string;
  read_only: boolean | number;
  pii_masking_enabled: boolean | number;
  is_enabled: boolean | number;
  last_synced_at?: string | null;
}

export interface HacosBusinessIntegrationSnapshot {
  id: string;
  adapter_key: string;
  department_code: string;
  country_code?: string;
  summary_metrics?: Record<string, unknown>;
  summary_metrics_json?: string;
  masked_sample?: Array<Record<string, unknown>>;
  masked_sample_json?: string;
  captured_by_user_id?: string | null;
  captured_at: string;
}

export interface HacosBusinessActionProposal {
  id: string;
  proposal_code: string;
  adapter_key: string;
  department_code: string;
  country_code?: string;
  action_type: string;
  target_ref?: string | null;
  rationale: string;
  approval_tier: number;
  approval_id?: string | null;
  status: 'awaiting_approval' | 'approved' | 'rejected' | 'executed' | 'blocked';
  proposed_by_user_id?: string;
  created_at: string;
}

export interface HacosIntegrationsOverviewResponse {
  success: boolean;
  summary: {
    adapters_count: number;
    enabled_adapters: number;
    snapshots_count: number;
    awaiting_approval_proposals: number;
    zero_duplicate_ledgers: boolean;
  };
  adapters: HacosBusinessIntegrationAdapter[];
  snapshots: HacosBusinessIntegrationSnapshot[];
  proposals: HacosBusinessActionProposal[];
}

// ---- PHASE M — CUSTOMER SERVICE INTELLIGENCE ----

export interface HacosCsTicketAnalysis {
  id: string;
  ticket_id: string;
  ticket_reference?: string;
  department_code: string;
  country_code?: string;
  intent_category: string;
  sentiment: string;
  sla_risk: string;
  priority_recommendation?: string;
  recommended_department?: string;
  suggested_next_action?: string | null;
  confidence_score?: number | string;
  uncertainty_note?: string | null;
  masked_customer_label: string;
  grounded_summary: string;
  citations?: Array<{ doc_code?: string; title?: string; citation?: string }>;
  citations_json?: string;
  analyzed_by_user_id?: string | null;
  created_at: string;
}

export interface HacosCsReplyDraft {
  id: string;
  draft_code: string;
  ticket_id: string;
  department_code: string;
  draft_text: string;
  citations?: Array<{ doc_code?: string; title?: string; citation?: string }>;
  citations_json?: string;
  generation_mode?: string;
  model_name?: string | null;
  requires_human_review: boolean | number;
  status: 'pending_approval' | 'approved_sent' | 'rejected' | 'superseded';
  delivery_status?: 'pending_approval' | 'pending_dispatch' | 'sent' | 'dispatch_failed' | 'rejected';
  delivery_error?: string | null;
  dispatch_attempts?: number;
  created_by_user_id?: string | null;
  reviewed_by_user_id?: string | null;
  review_notes?: string | null;
  reviewed_at?: string | null;
  dispatched_at?: string | null;
  created_at: string;
}

export interface HacosCsEscalation {
  id: string;
  escalation_code: string;
  ticket_id: string;
  from_department_code: string;
  target_department_code: string;
  severity: string;
  reason: string;
  evidence_summary?: string | null;
  sla_due_at?: string | null;
  resolution_notes?: string | null;
  assigned_to_user_id?: string | null;
  linked_task_id?: string | null;
  linked_alert_id?: string | null;
  status: 'open' | 'acknowledged' | 'resolved';
  escalated_by_user_id?: string;
  resolved_by_user_id?: string | null;
  resolved_at?: string | null;
  created_at: string;
}

export interface HacosCustomerServiceOverviewResponse {
  success: boolean;
  summary: {
    open_tickets_count: number;
    analyses_count: number;
    pending_reply_drafts: number;
    approved_replies_sent: number;
    failed_dispatches?: number;
    open_escalations: number;
    resolved_escalations?: number;
    pii_masking_active?: boolean;
  };
  tickets: Array<{
    id: string;
    ticket_number?: string;
    subject: string;
    category: string;
    priority: string;
    status: string;
    masked_customer: string;
    created_at: string;
  }>;
  analyses: HacosCsTicketAnalysis[];
  reply_drafts: HacosCsReplyDraft[];
  escalations: HacosCsEscalation[];
}

export interface HacosCsTicketContextResponse {
  success: boolean;
  ticket: {
    id: string;
    ticket_number?: string;
    subject: string;
    description: string;
    category: string;
    priority: string;
    status: string;
    masked_customer: string;
    pii_revealed: boolean;
    created_at?: string | null;
  };
  replies: Array<{
    id: string;
    is_staff: boolean;
    is_internal_note: boolean;
    message: string;
    created_at: string;
  }>;
  analyses: HacosCsTicketAnalysis[];
  drafts: HacosCsReplyDraft[];
  escalations: HacosCsEscalation[];
}

// ---- PHASE N — FINANCE & RECONCILIATION GOVERNANCE ----

export interface HacosFinanceAuditEvent {
  id: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  outcome: string;
  actor_email?: string | null;
  actor_role?: string | null;
  metadata_json?: string | null;
  created_at: string;
}

export interface HacosFinanceReconRun {
  id: string;
  run_code: string;
  department_code: string;
  country_code: string;
  currency: string;
  non_destructive: boolean | number;
  accounts_scanned: number;
  discrepancy_count: number;
  new_discrepancy_count: number;
  updated_discrepancy_count: number;
  customer_wallet_liability_ngn: number;
  total_wallet_balance_ngn: number;
  integrity_passed_count: number;
  integrity_total_count: number;
  suite_overview_json?: string | null;
  run_by_user_id?: string | null;
  created_at: string;
}

export interface HacosFinanceSuiteSummary {
  overview?: Record<string, unknown>;
  A_wallets_vs_ledger?: {
    accounts_scanned?: number;
    discrepancy_count?: number;
    customer_wallet_liability_ngn?: number;
    customer_ledger_net_ngn?: number;
    delta_ngn?: number;
  };
  B_deductions_vs_orders?: Record<string, unknown>;
  C_revenue_vs_charges?: Record<string, unknown>;
  D_provider_expenditure?: Record<string, unknown>;
  E_paystack_funding?: Record<string, unknown>;
  F_refund_reconciliation?: {
    total_refunds?: number;
    total_refund_amount?: number;
    double_reversal_count?: number;
    unmatched_refund_count?: number;
    confirmed_provider_loss_total?: number;
    phantom_loss_distortion_total?: number;
  };
  G_commissions?: Record<string, unknown>;
  H_entries_vs_transactions?: Record<string, unknown>;
  I_cost_separation_and_manual?: {
    active_sale_entries?: number;
    total_recorded_cost?: number;
    total_external_provider_cost?: number;
    total_internal_fulfilment_cost?: number;
    unallocated_cost_difference?: number;
    incomplete_cost_separation_count?: number;
    unverified_cost_count?: number;
  };
  J_business_expenses?: Record<string, unknown>;
  integrity_validation?: {
    passed_count?: number;
    total_count?: number;
    all_passed?: boolean;
  };
}

export interface HacosFinanceDiscrepancy {
  id: string;
  discrepancy_code: string;
  source_check: string;
  department_code?: string;
  country_code?: string;
  currency?: string;
  recon_run_id?: string | null;
  severity: 'low' | 'medium' | 'high' | 'critical';
  classification: string;
  amount_ngn: number;
  description: string;
  reference_entity: string;
  metadata_json?: string | null;
  status: 'open' | 'investigating' | 'proposal_submitted' | 'resolved';
  linked_task_id?: string | null;
  created_at: string;
}

export interface HacosFinanceCorrectionProposal {
  id: string;
  proposal_code: string;
  discrepancy_id?: string | null;
  department_code?: string;
  country_code?: string;
  currency?: string;
  adjustment_type: string;
  account_code: string;
  amount_ngn: number;
  rationale: string;
  approval_tier: number;
  approval_id?: string | null;
  approval_code?: string | null;
  approval_status?: string | null;
  payload_sha256?: string | null;
  decision_note?: string | null;
  decided_by_user_id?: string | null;
  decided_at?: string | null;
  status: 'awaiting_approval' | 'approved' | 'rejected' | 'executed' | 'blocked';
  proposed_by_user_id?: string;
  created_at: string;
}

export interface HacosFinanceAuditBrief {
  id: string;
  brief_code: string;
  period_label: string;
  department_code?: string;
  country_code?: string;
  currency?: string;
  recon_run_id?: string | null;
  summary_text: string;
  metrics_snapshot?: Record<string, unknown>;
  metrics_snapshot_json?: string;
  brief_sha256?: string | null;
  discrepancy_count: number;
  customer_wallet_liability_ngn?: number;
  total_wallet_balance_ngn?: number;
  ai_budget_usd_used: number;
  generated_by_user_id?: string;
  created_at: string;
}

export interface HacosFinanceOverviewResponse {
  success: boolean;
  summary: {
    authoritative_wallet_liability_ngn: number;
    customer_wallet_liability_ngn?: number;
    customer_wallet_accounts?: number;
    total_wallet_balance_ngn?: number;
    total_active_accounts?: number;
    open_discrepancies: number;
    pending_correction_proposals: number;
    audit_briefs_count: number;
    ai_spend_usd_total: number;
    zero_duplicate_ledgers: boolean;
    country_code?: string;
    currency?: string;
    scan_status?: 'never_scanned' | 'discrepancies_open' | 'clean_verified';
    last_recon_at?: string | null;
    last_recon_run_code?: string | null;
    recon_runs_count?: number;
  };
  allowed_adjustment_types: string[];
  allowed_accounts: string[];
  last_recon_run?: HacosFinanceReconRun | null;
  latest_suite_summary?: HacosFinanceSuiteSummary | null;
  recon_runs?: HacosFinanceReconRun[];
  discrepancies: HacosFinanceDiscrepancy[];
  correction_proposals: HacosFinanceCorrectionProposal[];
  audit_briefs: HacosFinanceAuditBrief[];
  audit_history?: HacosFinanceAuditEvent[];
}

// ---- PHASE P — OUTBOUND PROVIDER INTEGRATIONS ----

export interface HacosOutboundProvider {
  id: string;
  provider_key: string;
  display_name: string;
  category:
    | 'telecom'
    | 'payment'
    | 'identity'
    | 'messaging_sms'
    | 'messaging_email'
    | 'ai'
    | 'education'
    | 'storage_media'
    | 'custom_http';
  service_description?: string | null;
  adapter_class: string;
  base_url: string;
  auth_method: 'bearer' | 'header_key' | 'basic' | 'hmac' | 'query_key' | 'smtp_auth' | 'none';
  auth_header_name: string;
  api_version: string;
  supported_operations: string[];
  supported_countries: string[];
  capabilities: Record<string, unknown>;
  timeout_ms: number;
  retry_max: number;
  retry_backoff_ms?: number;
  rate_limit_rpm: number;
  health_status:
    | 'unknown'
    | 'healthy'
    | 'sandbox'
    | 'paused'
    | 'configuration_missing'
    | 'authentication_failure'
    | 'degraded'
    | 'unavailable'
    | 'unhealthy';
  availability_status: 'active' | 'paused' | 'degraded' | 'disabled' | 'maintenance';
  environment_assignment: 'sandbox' | 'staging' | 'production';
  pricing_metadata: Record<string, unknown>;
  docs_ref?: string | null;
  operational_limits: Record<string, unknown>;
  linked_core_provider_id?: string | null;
  linked_ai_provider_id?: string | null;
  has_credentials: boolean;
  core_credentials_detected?: boolean;
  credential_source?: string;
  key_version: number;
  key_fingerprint?: string | null;
  secret_masked?: string | null;
  last_rotated_at?: string | null;
  revoked_at?: string | null;
  circuit_state: 'closed' | 'open' | 'half_open';
  consecutive_failures: number;
  circuit_opened_at?: string | null;
  last_health_check_at?: string | null;
  last_health_message?: string | null;
  last_latency_ms: number;
  department_code: string;
  created_at?: string;
  updated_at?: string;
}

export interface HacosServiceProviderRoute {
  id: string;
  route_code: string;
  business_service_key: string;
  linked_adapter_key: string;
  country_code: string;
  provider_key: string;
  priority_order: number;
  is_primary: boolean;
  is_enabled: boolean;
  failover_enabled: boolean;
  operational_limits?: Record<string, unknown>;
  approval_id?: string | null;
}

export interface HacosOutboundProviderLog {
  id: string;
  request_id: string;
  idempotency_key?: string | null;
  business_service_key: string;
  operation: string;
  provider_key: string;
  fallback_from_provider_key?: string | null;
  attempt_number: number;
  execution_mode: 'simulated_sandbox' | 'live_provider' | 'dry_run' | 'health_probe' | 'unconfigured';
  environment_assignment: 'sandbox' | 'staging' | 'production';
  status: 'success' | 'failed' | 'replayed' | 'circuit_open' | 'rate_limited' | 'blocked' | 'unconfigured';
  normalized_error_code?: string | null;
  http_status?: number | null;
  latency_ms: number;
  usage_units: number;
  estimated_cost_ngn: number;
  estimated_cost_usd: number;
  request_summary?: Record<string, unknown>;
  response_summary?: Record<string, unknown>;
  created_at: string;
}

export interface HacosOutboundProviderProposal {
  id: string;
  proposal_code: string;
  provider_key: string;
  change_type: string;
  department_code: string;
  country_code: string;
  rationale: string;
  requested_changes?: Record<string, unknown>;
  approval_tier: number;
  approval_id?: string | null;
  status: 'awaiting_approval' | 'approved' | 'rejected' | 'executed';
  created_at: string;
}

export interface HacosOutboundOverviewResponse {
  success: boolean;
  summary: {
    providers_count: number;
    active_providers_count: number;
    healthy_providers_count: number;
    sandbox_providers_count?: number;
    paused_providers_count?: number;
    unconfigured_providers_count?: number;
    open_circuits_count: number;
    credentials_configured_count: number;
    core_credentials_configured_count?: number;
    total_credentials_detected_count?: number;
    routes_count: number;
    logs_count: number;
    awaiting_approval_proposals: number;
    outbound_boundary_isolated: boolean;
  };
  providers: HacosOutboundProvider[];
  routes: HacosServiceProviderRoute[];
  logs: HacosOutboundProviderLog[];
  proposals: HacosOutboundProviderProposal[];
  categories: string[];
  auth_methods: string[];
}

// ---- PHASE Q — PUBLIC API GATEWAY ----

export interface HacosPublicApiApp {
  id: string;
  api_account_id: string;
  user_id: string;
  account_code?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  app_code: string;
  app_name: string;
  description?: string | null;
  environment: 'sandbox' | 'production';
  allowed_scopes: string[];
  ip_allowlist: string[];
  webhook_url?: string | null;
  max_payload_bytes: number;
  status: 'pending_approval' | 'active' | 'suspended' | 'revoked';
  approval_id?: string | null;
  terms_accepted_at?: string | null;
  approved_by_user_id?: string | null;
  approved_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HacosPublicApiEndpoint {
  id: string;
  endpoint_key: string;
  http_method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path_pattern: string;
  service_category: string;
  summary: string;
  linked_commercial_service_code?: string | null;
  outbound_service_code?: string | null;
  required_scope: string;
  requires_wallet_billing: boolean;
  sandbox_supported: boolean;
  production_supported: boolean;
  is_enabled: boolean;
  is_runware_derived: boolean;
  rate_limit_rpm: number;
  max_payload_bytes: number;
  updated_at?: string;
}

export interface HacosPublicApiRequestLog {
  id: string;
  request_id: string;
  idempotency_key?: string | null;
  api_account_id?: string | null;
  api_key_id?: string | null;
  app_id?: string | null;
  user_id?: string | null;
  account_code?: string | null;
  customer_email?: string | null;
  endpoint_key?: string | null;
  http_method: string;
  request_path: string;
  environment: string;
  billing_mode: string;
  sandbox_simulated: boolean;
  status: string;
  http_status: number;
  latency_ms: number;
  request_bytes: number;
  error_code?: string | null;
  client_ip_hash?: string;
  units_consumed: number;
  charged_amount_ngn: number;
  wallet_transaction_id?: string | null;
  created_at: string;
}

export interface HacosPublicApiAbuseCounter {
  id: string;
  subject_key: string;
  failure_count: number;
  window_started_at: string;
  blocked_until?: string | null;
  last_error_code?: string | null;
  updated_at: string;
}

export interface HacosPublicGatewayOverviewResponse {
  success: boolean;
  summary: {
    customer_api_access_enabled: boolean;
    live_wallet_billing_enabled: boolean;
    runware_standalone_api_blocked: boolean;
    apps_total: number;
    apps_active: number;
    endpoints_total: number;
    endpoints_enabled: number;
    requests_logged: number;
    blocked_abuse_subjects: number;
  };
  apps: HacosPublicApiApp[];
  endpoints: HacosPublicApiEndpoint[];
  requests: HacosPublicApiRequestLog[];
  abuse_counters: HacosPublicApiAbuseCounter[];
  valid_scopes: string[];
}

// ---- PHASE S — BILLING, USAGE & COMMERCIAL MANAGEMENT ----

export interface HacosCommercialPlan {
  id: string;
  plan_code: string;
  plan_name: string;
  description?: string | null;
  billing_cycle: 'monthly' | 'quarterly' | 'annual' | 'payg';
  base_fee_ngn: number;
  included_requests: number;
  overage_unit_ngn: number;
  default_discount_pct: number;
  rpm_limit: number;
  status: 'draft' | 'active' | 'paused' | 'archived';
  effective_date: string;
  created_at?: string;
  updated_at?: string;
}

export interface HacosCommercialSubscription {
  id: string;
  api_account_id: string;
  user_id: string;
  plan_id: string;
  plan_code: string;
  period_key: string;
  included_requests_snapshot: number;
  requests_consumed: number;
  overage_requests: number;
  custom_discount_pct: number;
  status: 'active' | 'paused' | 'cancelled' | 'expired';
  started_at?: string;
  expires_at?: string | null;
}

export interface HacosBillingUsageRecord {
  id: string;
  api_account_id: string;
  user_id: string;
  source_request_id: string;
  service_code: string;
  period_key: string;
  units_consumed: number;
  covered_by_allowance: boolean | number;
  billing_mode: 'sandbox_dry_run' | 'live_wallet' | 'statement_only';
  external_provider_cost_ngn: number;
  internal_operational_cost_ngn: number;
  gross_list_price_ngn: number;
  discount_amount_ngn: number;
  net_billable_ngn: number;
  gross_margin_ngn: number;
  wallet_transaction_id?: string | null;
  invoice_id?: string | null;
  reconciliation_status: 'unbilled' | 'sandbox_exempt' | 'invoiced' | 'reconciled' | 'variance_flagged';
  created_at: string;
}

export interface HacosCommercialInvoice {
  id: string;
  invoice_number: string;
  api_account_id: string;
  user_id: string;
  period_key: string;
  currency_code: string;
  base_fee_ngn: number;
  usage_subtotal_ngn: number;
  discount_total_ngn: number;
  net_total_ngn: number;
  provider_cost_total_ngn: number;
  internal_cost_total_ngn: number;
  gross_margin_ngn: number;
  wallet_settled_ngn: number;
  authoritative_wallet_tx_id?: string | null;
  status: 'draft' | 'issued' | 'paid' | 'void';
  created_at: string;
}

export interface HacosCommercialBillingReconciliation {
  authoritative_source: string;
  live_rated_usage_ngn: number;
  authoritative_wallet_debits_ngn: number;
  variance_ngn: number;
  balanced: boolean;
  zero_duplicate_ledgers: boolean;
}

export interface HacosCommercialBillingOverviewResponse {
  success: boolean;
  gate_status: {
    live_wallet_billing_enabled: boolean;
    customer_api_access_enabled: boolean;
  };
  summary: {
    plans_count: number;
    active_subscriptions_count: number;
    usage_records_count: number;
    invoices_count: number;
    net_billable_revenue_ngn: number;
    external_provider_cost_ngn: number;
    internal_operational_cost_ngn: number;
    discounts_total_ngn: number;
    gross_margin_ngn: number;
    zero_duplicate_ledgers: boolean;
  };
  reconciliation: HacosCommercialBillingReconciliation;
  plans: HacosCommercialPlan[];
  subscriptions: HacosCommercialSubscription[];
  usage_records: HacosBillingUsageRecord[];
  invoices: HacosCommercialInvoice[];
}

// ---- PHASE T — REPORTING, SCHEDULES & AUTOMATION ----

export interface HacosCollectedMetricCell {
  value: string | number;
  status: 'collected' | 'unavailable';
  source: string;
}

export interface HacosReportDefinition {
  id: string;
  definition_code: string;
  title: string;
  audience: string;
  cadence: string;
  department_code: string;
  country_code: string;
  selected_metrics?: string[];
  selected_metrics_json?: string;
  recipients?: string[];
  recipients_json?: string;
  export_formats?: string[];
  status: 'active' | 'paused' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface HacosReportSnapshot {
  id: string;
  report_code: string;
  definition_id?: string | null;
  title: string;
  report_type: string;
  audience: string;
  department_code: string;
  country_code: string;
  period_key: string;
  timezone: string;
  summary_markdown: string;
  metrics_snapshot?: Record<string, HacosCollectedMetricCell>;
  metrics_snapshot_json?: string;
  citations?: string[];
  citations_json?: string;
  missing_data_flags?: string[];
  missing_data_flags_json?: string;
  schedule_id?: string | null;
  generated_by_user_id?: string | null;
  generated_by_name?: string | null;
  snapshot_sha256?: string | null;
  linked_finance_brief_id?: string | null;
  email_delivery_status?: 'not_sent' | 'sent' | 'failed' | 'not_configured' | string | null;
  last_delivered_at?: string | null;
  export_count: number;
  last_exported_at?: string | null;
  created_at: string;
}

export interface HacosReportDelivery {
  id: string;
  report_id: string;
  report_code: string;
  channel: 'csv_export' | 'pdf_export' | 'json_export' | 'email' | string;
  recipient?: string | null;
  status: 'generated' | 'downloaded' | 'sent' | 'failed' | 'not_configured' | string;
  file_size_bytes: number;
  sha256_hash?: string | null;
  smtp_response?: string | null;
  error_message?: string | null;
  department_code: string;
  country_code: string;
  actor_user_id?: string | null;
  created_at: string;
}

export interface HacosSmtpCronLog {
  id: string | number;
  report_key: string;
  report_type: string;
  lagos_report_date: string;
  recipients: string;
  status: string;
  error_message?: string | null;
  triggered_by?: string | null;
  sent_at?: string | null;
  created_at: string;
}

export interface HacosAutomationSchedule {
  id: string;
  schedule_code: string;
  name: string;
  schedule_kind: 'report_generation' | 'workflow_execution';
  target_id: string;
  department_code: string;
  country_code: string;
  cadence: 'daily' | 'weekly' | 'monthly' | 'interval_minutes' | 'custom';
  cron_expression?: string | null;
  timezone: string;
  run_hour: number;
  run_minute: number;
  day_of_week?: number | null;
  day_of_month?: number | null;
  interval_minutes?: number | null;
  missed_job_policy: 'run_once_catchup' | 'skip_to_next';
  missed_runs_recovered: number;
  last_period_window_key?: string | null;
  last_run_at_utc?: string | null;
  next_run_at_utc?: string | null;
  status: 'active' | 'paused' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface HacosAutomationWorkflow {
  id: string;
  workflow_code: string;
  name: string;
  version: number;
  owner_user_id?: string | null;
  owner_role?: string | null;
  department_code: string;
  country_code: string;
  trigger_type: string;
  action_type: string;
  input_schema?: Record<string, unknown>;
  input_schema_json?: string;
  required_permission: string;
  requires_approval: boolean | number;
  approval_tier: number;
  ai_governed: boolean | number;
  ai_guardrail_mode: string;
  retry_max_attempts: number;
  timeout_seconds: number;
  budget_cap_usd: number;
  failure_route: string;
  status: 'active' | 'paused' | 'archived';
  created_at: string;
  updated_at: string;
}

export interface HacosAutomationRun {
  id: string;
  run_code: string;
  workflow_id?: string | null;
  schedule_id?: string | null;
  idempotency_key: string;
  trigger_source: string;
  department_code: string;
  country_code: string;
  status: 'pending_approval' | 'running' | 'completed' | 'failed' | 'dead_lettered';
  attempt_count: number;
  max_attempts: number;
  approval_id?: string | null;
  approval_status: string;
  estimated_cost_usd: number;
  input_payload?: Record<string, unknown>;
  output_summary?: Record<string, unknown> | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface HacosJobDeadLetter {
  id: string;
  dlq_code: string;
  source_type: string;
  source_run_id?: string | null;
  workflow_id?: string | null;
  schedule_id?: string | null;
  department_code: string;
  country_code: string;
  error_code: string;
  error_message: string;
  payload_snapshot?: Record<string, unknown>;
  attempt_count: number;
  status: 'open' | 'replayed' | 'discarded' | 'resolved';
  replayed_run_id?: string | null;
  resolved_by_user_id?: string | null;
  resolved_notes?: string | null;
  created_at: string;
}

export interface HacosReportingOverviewResponse {
  success: boolean;
  summary: {
    definitions: number;
    reports: number;
    active_schedules: number;
    workflows: number;
    runs: number;
    open_dead_letters: number;
    deliveries?: number;
  };
  cron_worker_enabled?: boolean;
  definitions: HacosReportDefinition[];
  reports: HacosReportSnapshot[];
  schedules: HacosAutomationSchedule[];
  workflows: HacosAutomationWorkflow[];
  runs: HacosAutomationRun[];
  dead_letters: HacosJobDeadLetter[];
  deliveries?: HacosReportDelivery[];
  audit_history?: HacosFinanceAuditEvent[];
  smtp_cron_logs?: HacosSmtpCronLog[];
  finance_briefs?: HacosFinanceAuditBrief[];
  live_snapshot: {
    department_code: string;
    country_code: string;
    currency?: string;
    collected_at_utc: string;
    linked_finance_brief?: Partial<HacosFinanceAuditBrief> | null;
    metrics: Record<string, HacosCollectedMetricCell>;
    citations: string[];
    missing_data_flags: string[];
  };
}

export interface HacosSecurityEvent {
  id: string;
  event_code: string;
  category: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  action_taken: string;
  source_channel?: string | null;
  department_code: string;
  country_code: string;
  summary: string;
  redacted_payload?: Record<string, unknown>;
  redacted_payload_json?: string;
  status: 'open' | 'mitigated' | 'resolved';
  created_at: string;
}

export interface HacosPrivacyDataFlow {
  id: string;
  flow_code: string;
  name: string;
  source_table: string;
  destination_type: string;
  pii_fields?: string[];
  pii_fields_json?: string;
  redaction_mode: string;
  ai_vendor_pii_blocked: boolean | number;
  retention_days: number;
  lawful_basis: string;
  department_code: string;
  country_code: string;
  status: string;
  updated_at?: string;
}

export interface HacosComplianceEvidence {
  id: string;
  evidence_code: string;
  framework: string;
  control_ref: string;
  title: string;
  owner_role: string;
  department_code: string;
  country_code: string;
  verification_status: 'verified' | 'in_review' | 'gap_flagged' | 'expired';
  evidence_summary: string;
  artifact_ref?: string | null;
  last_test_result_json?: string | Record<string, unknown> | null;
  last_tested_at?: string | null;
  verified_at?: string | null;
  updated_at?: string;
}

export interface HacosAccessReview {
  id: string;
  review_code: string;
  target_type: string;
  target_id: string;
  target_label: string;
  department_code: string;
  reviewer_name?: string | null;
  decision: 'pending' | 'certified' | 'revoke_recommended' | 'remediate';
  findings_summary: string;
  reviewed_at?: string | null;
  next_due_at?: string | null;
  created_at: string;
}

export interface HacosRetentionRequest {
  id: string;
  request_code: string;
  request_type: string;
  subject_user_id?: string | null;
  subject_email_masked: string;
  identity_verified_at?: string | null;
  identity_verified_by?: string | null;
  department_code: string;
  lawful_basis: string;
  status: string;
  approval_id?: string | null;
  approval_status?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
  redacted_export?: Record<string, unknown>;
  redacted_export_json?: string;
  data_discovery_json?: string | Record<string, number> | null;
  retention_exceptions_json?: string | Array<Record<string, unknown>> | null;
  notes?: string | null;
  created_at: string;
}

export interface HacosAuditChainStatus {
  verified: boolean;
  linkage_verified?: boolean;
  strict_payload_verified?: boolean;
  checked_events: number;
  total_events?: number;
  first_seq?: number | null;
  last_seq?: number | null;
  tip_hash?: string;
  seq_gaps?: number;
  broken_seq?: number | null;
  tampered_seq?: number | null;
  mismatch_count: number;
  v2_canon_events_count?: number;
  v2_payload_verified_count?: number;
  v2_payload_tampered_count?: number;
  legacy_events_count?: number;
  legacy_payload_exact_match_count?: number;
  legacy_json_reordered_count?: number;
  note?: string;
  verified_at_utc?: string;
}

export interface HacosRoleInventoryItem {
  role: string;
  active: number;
  suspended: number;
  other: number;
  total: number;
  privileged: boolean;
}

export interface HacosSyntheticAuditTestResult {
  success?: boolean;
  isolated_in_memory: boolean;
  production_rows_touched: number;
  all_passed: boolean;
  cases: Array<{ name: string; passed: boolean; detail: Record<string, unknown> }>;
  executed_at_utc: string;
}

export interface HacosControlTestSuiteResult {
  success?: boolean;
  executed_at_utc: string;
  checks_total: number;
  checks_passed: number;
  checks_with_gaps: number;
  results: Array<{ control_id: string | null; check: string; passed: boolean; detail: unknown }>;
  legal_disclaimer: string;
}

export interface HacosSecurityOverviewResponse {
  success: boolean;
  summary: {
    security_events_count: number;
    open_high_critical_events: number;
    ai_vendor_exfiltration_blocks: number;
    active_privacy_flows: number;
    verified_controls_count: number;
    total_controls_count: number;
    pending_access_reviews: number;
    retention_requests_count: number;
    audit_ledger_events_count: number;
    pending_governance_approvals: number;
    phase_n_open_discrepancies_count?: number;
    encryption_posture: string;
    hash_chain_posture: string;
  };
  audit_chain_status?: HacosAuditChainStatus;
  role_inventory?: HacosRoleInventoryItem[];
  legal_disclaimer?: string;
  security_events: HacosSecurityEvent[];
  privacy_data_flows: HacosPrivacyDataFlow[];
  compliance_evidence: HacosComplianceEvidence[];
  access_reviews: HacosAccessReview[];
  retention_requests: HacosRetentionRequest[];
}

export interface HacosResiliencePolicy {
  max_concurrent_jobs: number;
  failure_threshold: number;
  cooldown_seconds: number;
  backpressure_queue_limit: number;
  graceful_degradation_mode: 'normal' | 'read_only_fallback' | 'shed_non_critical';
  cpanel_shared_hosting_note?: string;
  updated_at?: string | null;
}

export interface HacosCircuitBreakerRow {
  id: string;
  provider_code: string;
  name: string;
  circuit_state: 'closed' | 'open' | 'half_open';
  consecutive_failures: number;
  last_latency_ms: number;
  status: string;
}

export interface HacosResilienceDrill {
  id: string;
  drill_code: string;
  drill_type: string;
  target_component: string;
  department_code: string;
  injected_fault_rate: number;
  requests_total: number;
  requests_shed: number;
  recovered_cleanly: boolean | number;
  degraded_mode_active: boolean | number;
  notes: string;
  created_at: string;
}

export interface HacosPerformanceBenchmark {
  id: string;
  benchmark_code: string;
  workload_name: string;
  department_code: string;
  concurrency: number;
  total_requests: number;
  success_count: number;
  shed_count: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  throughput_rps: number;
  memory_mb: number;
  environment: string;
  created_at: string;
}

export interface HacosResilienceOverviewResponse {
  success: boolean;
  summary: {
    open_circuit_breakers: number;
    total_providers_monitored: number;
    open_dead_letters: number;
    drills_executed: number;
    benchmarks_recorded: number;
    graceful_degradation_mode: string;
    max_concurrent_jobs: number;
    backpressure_queue_limit: number;
    memory_usage_mb: number;
  };
  policies: HacosResiliencePolicy;
  circuit_breakers: HacosCircuitBreakerRow[];
  drills: HacosResilienceDrill[];
  benchmarks: HacosPerformanceBenchmark[];
}

export interface HacosOpsIncident {
  id: string;
  incident_code: string;
  title: string;
  severity: 'sev1' | 'sev2' | 'sev3' | 'sev4';
  status: 'open' | 'investigating' | 'mitigated' | 'resolved' | 'closed';
  department_code: string;
  country_code: string;
  affected_component: string;
  summary: string;
  postmortem_id?: string | null;
  postmortem_required: boolean | number;
  resolved_at?: string | null;
  created_at: string;
}

export interface HacosOpsPostmortem {
  id: string;
  postmortem_code: string;
  incident_id: string;
  title: string;
  department_code: string;
  root_cause_summary: string;
  impact_summary: string;
  blameless_verified: boolean | number;
  status: string;
  published_at?: string | null;
  created_at: string;
}

export interface HacosOpsChangeRecord {
  id: string;
  change_code: string;
  title: string;
  change_type: 'config' | 'migration' | 'deployment' | 'security_patch' | 'ai_policy';
  target_environment: 'local' | 'staging' | 'production';
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  department_code: string;
  rollback_plan: string;
  verification_evidence?: string | null;
  approval_id?: string | null;
  approval_tier: number;
  approval_status: 'not_required' | 'pending' | 'approved' | 'rejected';
  status: 'draft' | 'pending_approval' | 'approved' | 'executed' | 'rolled_back' | 'rejected';
  executed_at?: string | null;
  created_at: string;
}

export interface HacosOpsReleaseRecord {
  id: string;
  release_code: string;
  version_tag: string;
  target_environment: 'staging' | 'production';
  change_record_id?: string | null;
  department_code: string;
  test_suite_summary: string;
  tests_passed_count: number;
  tests_failed_count: number;
  rollback_snapshot_ref?: string | null;
  status: string;
  released_at?: string | null;
  created_at: string;
}

export interface HacosOpsPeriodicReview {
  id: string;
  review_code: string;
  review_type: string;
  title: string;
  department_code: string;
  owner_role: string;
  cadence_days: number;
  last_completed_at?: string | null;
  next_due_at: string;
  status: string;
  findings_notes?: string | null;
  created_at: string;
}

export interface HacosOperationsOverviewResponse {
  success: boolean;
  summary: {
    open_incidents: number;
    high_sev_open_incidents: number;
    postmortems_published: number;
    pending_change_approvals: number;
    total_releases: number;
    periodic_reviews_total: number;
    due_or_overdue_reviews: number;
  };
  incidents: HacosOpsIncident[];
  postmortems: HacosOpsPostmortem[];
  changes: HacosOpsChangeRecord[];
  releases: HacosOpsReleaseRecord[];
  periodic_reviews: HacosOpsPeriodicReview[];
}

export interface HacosTenant {
  id: string;
  tenant_code: string;
  display_name: string;
  legal_entity_name: string;
  primary_country_code: string;
  default_currency: string;
  branding: Record<string, any>;
  feature_overrides: Record<string, any>;
  settings: Record<string, any>;
  usage_limits: Record<string, any>;
  isolation_mode: 'strict_row_scoped' | 'dedicated_schema_ready';
  status: 'onboarding' | 'active' | 'suspended' | 'archived';
  created_at: string;
  updated_at?: string;
}

export interface HacosTenantMembership {
  id: string;
  tenant_id: string;
  user_id: string;
  full_name?: string | null;
  email?: string | null;
  platform_role?: string | null;
  membership_role: 'tenant_owner' | 'tenant_admin' | 'dept_head' | 'operator' | 'auditor' | 'viewer';
  is_platform_override: boolean | number;
  country_code: string;
  department_code: string;
  status: 'active' | 'suspended' | 'revoked';
  created_at: string;
}

export interface HacosPlatformCountryConfig {
  id: string;
  country_code: string;
  country_name: string;
  currency_code: string;
  currency_precision: number;
  timezone: string;
  date_format: string;
  time_format: string;
  locale: string;
  tax_config: Record<string, any>;
  available_services: string[];
  payment_providers: string[];
  legal_compliance: Record<string, any>;
  regulatory_approved: boolean;
  config_does_not_grant_regulatory_approval: boolean;
  status: 'draft' | 'active' | 'disabled';
  created_at: string;
}

export interface HacosTenantCountryPricing {
  id: string;
  pricing_code: string;
  tenant_id: string;
  country_code: string;
  service_code: string;
  service_name: string;
  currency_code: string;
  upstream_provider_cost: number;
  upstream_cost_currency: string;
  customer_price: number;
  exchange_rate_ref?: string | null;
  exchange_rate_value?: number | null;
  pricing_version: number;
  approval_status: string;
  status: string;
  upstream_cost_preserved_separately: boolean;
  created_at: string;
}

export interface HacosMobileDevice {
  id: string;
  tenant_id: string;
  user_id: string;
  device_uuid: string;
  platform: 'android' | 'ios' | 'web';
  device_label: string;
  app_version: string;
  min_supported_version: string;
  push_channel: 'fcm' | 'apns' | 'webpush' | 'none';
  push_token_masked?: string | null;
  token_version: number;
  api_version: string;
  status: 'active' | 'revoked' | 'upgrade_required';
  last_seen_at?: string | null;
  created_at: string;
}

export interface HacosIntegrationContract {
  id: string;
  contract_code: string;
  tenant_id: string;
  country_code: string;
  business_unit: string;
  service_category: string;
  adapter_class: string;
  provider_key: string;
  config: Record<string, any>;
  rate_limit_rpm: number;
  pricing_config: Record<string, any>;
  health_status: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  approval_required: boolean;
  status: 'draft' | 'active' | 'paused' | 'disabled';
  created_at: string;
}

export interface HacosPlatformScaleOverviewResponse {
  success: boolean;
  cache_hit: boolean;
  query_time_ms: number;
  active_tenant_id: string;
  hierarchy: string[];
  pagination: {
    page: number;
    limit: number;
    tenants_total: number;
  };
  summary: {
    tenants_count: number;
    active_tenants_count: number;
    tenant_memberships_count: number;
    countries_count: number;
    active_countries_count: number;
    pricing_rules_count: number;
    mobile_devices_count: number;
    integration_contracts_count: number;
  };
  safety_locks: {
    task_orchestration: boolean;
    cron_worker: boolean;
    customer_api_access_enabled: boolean;
    live_wallet_billing_enabled: boolean;
    runware_standalone_api_blocked: boolean;
    runware_written_permission_verified: boolean;
  };
  tenants: HacosTenant[];
  memberships: HacosTenantMembership[];
  countries: HacosPlatformCountryConfig[];
  pricing: HacosTenantCountryPricing[];
  mobile_devices: HacosMobileDevice[];
  integration_contracts: HacosIntegrationContract[];
}

// ============================================================================
// PHASE AC-3 — CEO-Controlled Credential Access & MR CRIS Developer Authority
// ============================================================================

export type HacosCredentialIdentityType = 'human_user' | 'ai_employee' | 'service_identity';
export type HacosCredentialEnvironment = 'local' | 'staging' | 'production';
export type HacosCredentialAccessLevel = 'metadata_only' | 'read_status' | 'use_only' | 'scoped_ops';

export interface HacosCredentialCategory {
  category_key: string;
  display_name: string;
  description: string;
  risk_tier: 'low' | 'medium' | 'high' | 'critical';
  env_vars: string[];
  default_max_duration_minutes: number;
  requires_ceo_approval: boolean;
  mr_cris_eligible: boolean;
  mr_cris_max_level: 'none' | HacosCredentialAccessLevel;
}

export interface HacosSecretReference {
  secret_id: string;
  env_var: string;
  category_key: string;
  provider: string;
  environment: string;
  purpose: string;
  is_secret: boolean;
  status: 'configured' | 'missing';
  length: number;
  rotation_guide: string;
  requires_ceo_approval_to_modify: boolean;
}

export interface HacosMrCrisProfile {
  identity_type: 'ai_employee';
  identity_id: string;
  employee_code: string;
  display_name: string;
  department_code: string;
  status: string;
  is_developer_exception: boolean;
  login_blocked: boolean;
  can_inspect_approved_metadata: boolean;
  can_request_task_credentials: boolean;
  requires_ceo_approval_before_use: boolean;
  raw_secret_exposure_allowed: boolean;
  env_full_access_allowed: boolean;
  unrestricted_shell_sftp_ssh_allowed: boolean;
  financial_mutations_allowed: boolean;
  customer_kyc_edits_allowed: boolean;
  privilege_escalation_allowed: boolean;
  approved_tools: string[];
  hard_blocked_operations: string[];
}

export interface HacosCredentialAccessRequest {
  id: string;
  request_code: string;
  requester_identity_type: HacosCredentialIdentityType;
  requester_identity_id: string;
  requester_label: string;
  requested_by_user_id: string | null;
  requested_by_name?: string | null;
  task_reference: string;
  category_key: string;
  secret_ref_ids: string[];
  justification: string;
  affected_system: string;
  environment: HacosCredentialEnvironment;
  requested_access_level: HacosCredentialAccessLevel;
  requested_duration_minutes: number;
  approved_access_level: HacosCredentialAccessLevel | null;
  approved_duration_minutes: number | null;
  approved_secret_ref_ids: string[];
  status: 'pending' | 'approved' | 'restricted_approved' | 'rejected' | 'cancelled' | 'expired';
  decided_by_user_id: string | null;
  decided_by_name?: string | null;
  decision_note: string | null;
  decided_at: string | null;
  created_grant_id: string | null;
  expires_at: string;
  created_at: string;
}

export interface HacosCredentialGrant {
  id: string;
  grant_code: string;
  identity_type: HacosCredentialIdentityType;
  identity_id: string;
  identity_label: string;
  department_code: string | null;
  category_key: string;
  secret_ref_ids: string[];
  environment: HacosCredentialEnvironment;
  access_level: HacosCredentialAccessLevel;
  task_reference: string | null;
  request_id: string | null;
  granted_by_user_id: string;
  granted_by_name?: string | null;
  approved_by_ceo_user_id: string;
  approved_by_ceo_name?: string | null;
  reason: string;
  status: 'active' | 'revoked' | 'expired';
  starts_at: string;
  expires_at: string;
  revoked_by_user_id: string | null;
  revoked_by_name?: string | null;
  revoked_reason: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  use_count: number;
  created_at: string;
}

export interface HacosCredentialUsageLog {
  id: string;
  grant_id: string | null;
  request_id: string | null;
  identity_type: HacosCredentialIdentityType;
  identity_id: string;
  identity_label: string;
  actor_user_id: string | null;
  actor_name?: string | null;
  approver_user_id: string | null;
  approver_name?: string | null;
  category_key: string;
  secret_ref_id: string | null;
  environment: HacosCredentialEnvironment;
  operation: string;
  task_reference: string | null;
  outcome:
    | 'allowed'
    | 'denied_unapproved'
    | 'denied_expired'
    | 'denied_revoked'
    | 'denied_scope'
    | 'denied_boundary'
    | 'denied_secret_exposure';
  detail_sanitized: string;
  created_at: string;
}

export interface HacosCredentialAccessOverviewResponse {
  success: boolean;
  summary: {
    pending_requests: number;
    active_grants: number;
    total_categories: number;
    total_secret_references: number;
    denied_attempts_recent: number;
    zero_raw_secrets_exposed: boolean;
  };
  mr_cris_profile: HacosMrCrisProfile;
  categories: HacosCredentialCategory[];
  secret_references: HacosSecretReference[];
  requests: HacosCredentialAccessRequest[];
  grants: HacosCredentialGrant[];
  history: HacosCredentialUsageLog[];
  assignable_identities: Array<{
    identity_type: HacosCredentialIdentityType;
    identity_id: string;
    label: string;
    department_code: string;
  }>;
  blocked_boundary_operations: string[];
}

// ---- CEO DIRECTIVE: AUDIT ISSUES, 13-FIELD HANDOVERS & RECOMMENDATIONS ----

export type HacosAuditIssueSeverity = 'P0' | 'P1' | 'P2' | 'P3';

export type HacosAuditIssueStatus =
  | 'open'
  | 'investigating'
  | 'awaiting_approval'
  | 'in_progress'
  | 'blocked'
  | 'pending_verification'
  | 'verified'
  | 'closed'
  | 'wont_fix';

export interface HacosAuditIssue {
  id: string;
  issue_code: string;
  audit_part: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  category?: string;
  severity: HacosAuditIssueSeverity;
  department_code: string;
  owner_department_code?: string | null;
  owner_role_or_employee?: string | null;
  title: string;
  affected_component: string;
  affected_ref?: string | null;
  business_impact: string;
  evidence_summary: string;
  evidence_source?: string;
  recommended_fix: string;
  required_permission?: string | null;
  requires_ceo_approval: boolean;
  status: HacosAuditIssueStatus;
  verification_evidence?: string | null;
  verified_by_user_id?: string | null;
  verified_at?: string | null;
  source_audit_date?: string;
  created_at?: string;
  updated_at?: string;
}

export interface HacosAuditIssuesSummary {
  total: number;
  open: number;
  p0_open: number;
  p1_open: number;
  p2_open: number;
  awaiting_approval: number;
  verified_or_closed: number;
}

export interface HacosTaskHandover {
  id: string;
  handover_code: string;
  task_id?: string | null;
  task_type: string;
  department_code: string;
  from_actor_type: 'human' | 'ai_employee' | 'chief_of_staff' | 'system';
  from_actor_id: string;
  to_actor_type: 'human' | 'ai_employee' | 'chief_of_staff' | 'ceo';
  to_actor_id?: string | null;
  task_title: string;
  objective: string;
  status: 'draft' | 'submitted' | 'revision_requested' | 'verified' | 'rejected' | 'blocked';
  work_completed: string;
  evidence: string[];
  affected_resources: string[];
  risks_or_side_effects?: string | null;
  tests_performed: string;
  unfinished_items?: string | null;
  blockers?: string | null;
  required_approval?: string | null;
  recommended_next_action: string;
  created_at?: string;
}

export interface HacosRecommendation {
  id: string;
  rec_code: string;
  submitted_by_actor_type?: string;
  submitted_by_actor_id?: string | null;
  department_code: string;
  category: string;
  title: string;
  summary: string;
  evidence_basis: string;
  source_classification?: string;
  expected_impact?: string | null;
  estimated_cost_usd?: number | null;
  estimated_cost_ngn?: number | null;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  requires_ceo_approval: boolean;
  linked_issue_code?: string | null;
  status: 'proposed' | 'under_review' | 'approved' | 'rejected' | 'implemented' | 'archived';
  decision_note?: string | null;
  decided_by_user_id?: string | null;
  decided_at?: string | null;
  created_at?: string;
}











