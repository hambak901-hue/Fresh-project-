/**
 * @file src/types/hacos/index.ts
 * HACOS Phase C — Foundation Types & API Contracts
 */

export type HacosSectionKey = 'overview' | 'organization' | 'identity' | 'settings' | 'audit_preview';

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
  | 'hacos.identity.view'
  | 'hacos.roles.manage'
  | 'hacos.permissions.manage'
  | 'hacos.sessions.manage'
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
    settings: boolean;
    audit_preview: boolean;
  };
  future_phases: {
    ai_employee_runtime: boolean;
    ai_provider_gateway: boolean;
    model_registry: boolean;
    knowledge_rag: boolean;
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
  can_view_identity: boolean;
  can_manage_roles: boolean;
  can_manage_permissions: boolean;
  can_manage_sessions: boolean;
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
  status: 'active' | 'paused';
  assigned_ai_count: number;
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

export interface HacosOverviewResponse {
  success: boolean;
  phase: {
    current: string;
    status: string;
    ai_runtime_available: boolean;
    ai_runtime_message: string;
  };
  summary: {
    visible_departments_count: number;
    active_departments_count: number;
    governance_roles_count: number;
    active_console_humans_count: number;
    active_department_scopes_count: number;
    configured_countries_count: number;
    audit_events_count: number;
    provisioned_ai_employees_count: number;
    active_ai_tasks_count: number;
    pending_tier4_approvals_count: number;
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

export interface HacosSettingsResponse {
  success: boolean;
  feature_flags: HacosFeatureFlags;
  immutable_locks: string[];
  future_phase_keys: string[];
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
