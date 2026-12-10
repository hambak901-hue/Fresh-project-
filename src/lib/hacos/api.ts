/**
 * @file src/lib/hacos/api.ts
 * Typed HTTP client for `/api/v1/hacos/*` Phase C Foundation endpoints.
 */

import { ApiError, getStoredToken } from '../api';
import type {
  HacosAccessContextResponse,
  HacosAiEmployee,
  HacosAiEmployeePermission,
  HacosAiEmployeeStatus,
  HacosAiIdentityPlaceholder,
  HacosAiModel,
  HacosAiProvider,
  HacosAiRoutingRule,
  HacosAiTaskRun,
  HacosAiTool,
  HacosAiToolExecutionLog,
  HacosAiUsageLog,
  HacosApproval,
  HacosApprovalHistoryEntry,
  HacosAuditResponse,
  HacosBudget,
  HacosBudgetAlert,
  HacosCeoAppointment,
  HacosDepartment,
  HacosDepartmentDetailResponse,
  HacosDepartmentModelPolicy,
  HacosEmployeeTransfer,
  HacosFeatureFlags,
  HacosGatewayAdapterCapability,
  HacosGatewayExecutePayload,
  HacosGatewayExecuteResponse,
  HacosGatewayJob,
  HacosHumanEmployee,
  HacosIdentityDirectoryResponse,
  HacosOrganizationResponse,
  HacosOrgChartResponse,
  HacosOverviewResponse,
  HacosPerformanceMetrics,
  HacosPermissionHistoryResponse,
  HacosPermissionOverride,
  HacosPosition,
  HacosRoutingSimulationResult,
  HacosSessionPolicy,
  HacosSessionsResponse,
  HacosSettingsResponse,
  HacosUserDepartmentScope,
  HacosUserIdentityInspectionResponse,
  HacosUserRoleAssignment,
} from '../../types/hacos';

async function hacosRequest<T>(
  endpoint: string,
  options: RequestInit & { countryScope?: string } = {}
): Promise<T> {
  const token = getStoredToken();
  const { countryScope = 'NG', headers: extraHeaders, ...fetchOptions } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'X-Country-Scope': countryScope,
    ...(extraHeaders as Record<string, string>),
  };

  if (token && token !== 'undefined' && token !== 'null') {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(endpoint, {
      ...fetchOptions,
      headers,
      credentials: 'same-origin',
    });
  } catch (err: any) {
    throw new ApiError(err?.message || 'Unable to reach HACOS governance backend.', {
      isNetworkError: true,
    });
  }

  const rawText = await res.text();
  let parsed: any = null;
  if (rawText.trim() !== '') {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new ApiError('Unexpected non-JSON response received from HACOS API.', {
        statusCode: res.status,
      });
    }
  }

  if (!res.ok || (parsed && parsed.success === false)) {
    throw new ApiError(
      parsed?.message || parsed?.error || `HACOS request failed with HTTP ${res.status}`,
      {
        statusCode: res.status,
        payload: parsed,
      }
    );
  }

  return parsed as T;
}

export const hacosApi = {
  getAccessContext(): Promise<HacosAccessContextResponse> {
    return hacosRequest<HacosAccessContextResponse>('/api/v1/hacos/access-context');
  },

  getOverview(): Promise<HacosOverviewResponse> {
    return hacosRequest<HacosOverviewResponse>('/api/v1/hacos/overview');
  },

  getOrganization(departmentCode?: string): Promise<HacosOrganizationResponse> {
    const qs = departmentCode ? `?department=${encodeURIComponent(departmentCode)}` : '';
    return hacosRequest<HacosOrganizationResponse>(`/api/v1/hacos/organization${qs}`);
  },

  getDepartmentDetail(code: string): Promise<HacosDepartmentDetailResponse> {
    return hacosRequest<HacosDepartmentDetailResponse>(
      `/api/v1/hacos/departments/${encodeURIComponent(code)}`
    );
  },

  updateDepartment(
    code: string,
    payload: { status?: 'active' | 'paused'; head_user_id?: string | null; mission?: string }
  ): Promise<{ success: boolean; department: HacosDepartment; message?: string }> {
    return hacosRequest(`/api/v1/hacos/departments/${encodeURIComponent(code)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  assignDepartmentScope(payload: {
    user_id: string;
    department_code: string;
    country_code?: string;
    hacos_role_override?: string;
    is_department_head?: boolean;
  }): Promise<{ success: boolean; scope: HacosUserDepartmentScope; message?: string }> {
    return hacosRequest('/api/v1/hacos/organization/scopes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeDepartmentScope(scopeId: string): Promise<{ success: boolean; revoked_id: string }> {
    return hacosRequest(`/api/v1/hacos/organization/scopes/${encodeURIComponent(scopeId)}`, {
      method: 'DELETE',
    });
  },

  getSettings(): Promise<HacosSettingsResponse> {
    return hacosRequest<HacosSettingsResponse>('/api/v1/hacos/settings');
  },

  updateFeatureFlags(payload: {
    hacos_master_enabled?: boolean;
    subsections?: Partial<HacosFeatureFlags['subsections']>;
    future_phases?: Partial<HacosFeatureFlags['future_phases']>;
  }): Promise<{ success: boolean; feature_flags: HacosFeatureFlags; message?: string }> {
    return hacosRequest('/api/v1/hacos/settings/flags', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getAuditEvents(limit = 50): Promise<HacosAuditResponse> {
    return hacosRequest<HacosAuditResponse>(`/api/v1/hacos/audit?limit=${encodeURIComponent(String(limit))}`);
  },

  // Phase D — Identity & Access Control
  getIdentityDirectory(filters?: {
    q?: string;
    department?: string;
    country?: string;
    role?: string;
  }): Promise<HacosIdentityDirectoryResponse> {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.department) params.set('department', filters.department);
    if (filters?.country) params.set('country', filters.country);
    if (filters?.role) params.set('role', filters.role);
    const qs = params.toString();
    return hacosRequest<HacosIdentityDirectoryResponse>(
      `/api/v1/hacos/identity/directory${qs ? `?${qs}` : ''}`
    );
  },

  inspectUserIdentity(userId: string): Promise<HacosUserIdentityInspectionResponse> {
    return hacosRequest<HacosUserIdentityInspectionResponse>(
      `/api/v1/hacos/identity/users/${encodeURIComponent(userId)}`
    );
  },

  appointCeo(payload: {
    user_id: string;
    appointment_type: 'appointed_ceo' | 'regional_ceo';
    country_code: string;
    title: string;
    notes?: string;
  }): Promise<{ success: boolean; appointment: HacosCeoAppointment; message?: string }> {
    return hacosRequest('/api/v1/hacos/identity/ceo/appoint', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeCeoAppointment(id: string): Promise<{ success: boolean; revoked_id: string; message?: string }> {
    return hacosRequest(`/api/v1/hacos/identity/ceo/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  assignIdentityRole(payload: {
    user_id: string;
    role_slug: string;
    country_code: string;
    department_code?: string;
    reason?: string;
  }): Promise<{ success: boolean; assignment: HacosUserRoleAssignment; message?: string }> {
    return hacosRequest('/api/v1/hacos/identity/roles', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeIdentityRole(id: string): Promise<{ success: boolean; revoked_id: string; message?: string }> {
    return hacosRequest(`/api/v1/hacos/identity/roles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  setPermissionOverride(payload: {
    user_id: string;
    permission_key: string;
    effect: 'allow' | 'deny';
    country_code: string;
    department_code?: string;
    reason?: string;
  }): Promise<{ success: boolean; override: HacosPermissionOverride; message?: string }> {
    return hacosRequest('/api/v1/hacos/identity/permissions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokePermissionOverride(id: string): Promise<{ success: boolean; revoked_id: string; message?: string }> {
    return hacosRequest(`/api/v1/hacos/identity/permissions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  registerAiIdentity(payload: {
    employee_code: string;
    display_name: string;
    department_code: string;
    country_code: string;
    supervisor_user_id?: string;
    permission_ceiling: string[];
  }): Promise<{ success: boolean; ai_identity: HacosAiIdentityPlaceholder; message?: string }> {
    return hacosRequest('/api/v1/hacos/identity/ai-identities', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getIdentitySessions(userId?: string): Promise<HacosSessionsResponse> {
    const qs = userId ? `?user_id=${encodeURIComponent(userId)}` : '';
    return hacosRequest<HacosSessionsResponse>(`/api/v1/hacos/identity/sessions${qs}`);
  },

  revokeIdentitySession(sessionId: string): Promise<{ success: boolean; revoked_session_id: string; message?: string }> {
    return hacosRequest(`/api/v1/hacos/identity/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
  },

  revokeAllUserSessions(userId: string): Promise<{ success: boolean; user_id: string; message?: string }> {
    return hacosRequest(`/api/v1/hacos/identity/users/${encodeURIComponent(userId)}/revoke-sessions`, {
      method: 'POST',
    });
  },

  updateSessionPolicy(payload: {
    policy_key: string;
    idle_timeout_minutes: number;
    max_concurrent_sessions: number;
    require_mfa_for_ceo_actions: boolean;
    require_ua_binding: boolean;
    revoke_on_role_change: boolean;
  }): Promise<{ success: boolean; policy: HacosSessionPolicy; message?: string }> {
    return hacosRequest('/api/v1/hacos/identity/session-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getPermissionHistory(limit = 80, userId?: string): Promise<HacosPermissionHistoryResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (userId) params.set('user_id', userId);
    return hacosRequest<HacosPermissionHistoryResponse>(`/api/v1/hacos/identity/history?${params.toString()}`);
  },

  // ---- PHASE E — ORGANISATION, POSITIONS, HUMAN EMPLOYEES, TRANSFERS & ORG CHART ----
  createDepartment(payload: {
    dept_code: string;
    name: string;
    mission?: string;
    reporting_line?: string;
    country_code?: string;
    parent_dept_id?: string | null;
    head_user_id?: string | null;
    is_independent_oversight?: boolean;
    status?: 'active' | 'paused' | 'disabled';
  }): Promise<{ success: boolean; department: HacosDepartment }> {
    return hacosRequest('/api/v1/hacos/org/departments', { method: 'POST', body: JSON.stringify(payload) });
  },

  updateDepartmentFull(
    code: string,
    payload: {
      name?: string;
      mission?: string;
      reporting_line?: string;
      head_user_id?: string | null;
      parent_dept_id?: string | null;
      status?: 'active' | 'paused' | 'disabled';
    }
  ): Promise<{ success: boolean; department: HacosDepartment }> {
    return hacosRequest(`/api/v1/hacos/org/departments/${encodeURIComponent(code)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getPositions(department?: string): Promise<{ success: boolean; positions: HacosPosition[] }> {
    const qs = department ? `?department=${encodeURIComponent(department)}` : '';
    return hacosRequest(`/api/v1/hacos/org/positions${qs}`);
  },

  savePosition(
    payload: Partial<HacosPosition> & { department_code: string; title: string },
    positionId?: string
  ): Promise<{ success: boolean; position: HacosPosition }> {
    const url = positionId ? `/api/v1/hacos/org/positions/${encodeURIComponent(positionId)}` : '/api/v1/hacos/org/positions';
    return hacosRequest(url, { method: positionId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  getHumanEmployees(filters?: {
    q?: string;
    department?: string;
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<{ success: boolean; employees: HacosHumanEmployee[]; total: number; page: number; limit: number; transfers: HacosEmployeeTransfer[] }> {
    const p = new URLSearchParams();
    if (filters?.q) p.set('q', filters.q);
    if (filters?.department) p.set('department', filters.department);
    if (filters?.status) p.set('status', filters.status);
    if (filters?.page) p.set('page', String(filters.page));
    if (filters?.limit) p.set('limit', String(filters.limit));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/org/human-employees${qs ? `?${qs}` : ''}`);
  },

  saveHumanEmployee(
    payload: Partial<HacosHumanEmployee> & { full_name: string; work_email: string; job_title: string; department_code: string },
    empId?: string
  ): Promise<{ success: boolean; employee: HacosHumanEmployee }> {
    const url = empId ? `/api/v1/hacos/org/human-employees/${encodeURIComponent(empId)}` : '/api/v1/hacos/org/human-employees';
    return hacosRequest(url, { method: empId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  updateHumanEmployeeStatus(
    empId: string,
    payload: { employment_status: 'active' | 'suspended' | 'on_leave' | 'archived'; reason?: string }
  ): Promise<{ success: boolean; employee: HacosHumanEmployee }> {
    return hacosRequest(`/api/v1/hacos/org/human-employees/${encodeURIComponent(empId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  transferEmployee(payload: {
    employee_type: 'human' | 'ai_employee';
    employee_id: string;
    to_department_code: string;
    to_position_id?: string | null;
    to_manager_id?: string | null;
    reason: string;
  }): Promise<{ success: boolean; transfer: HacosEmployeeTransfer }> {
    return hacosRequest('/api/v1/hacos/org/transfers', { method: 'POST', body: JSON.stringify(payload) });
  },

  getOrgChart(): Promise<HacosOrgChartResponse> {
    return hacosRequest('/api/v1/hacos/org/chart');
  },

  // ---- PHASE E — AI EMPLOYEES, PROVIDERS, MODELS & TOOLS ----
  getAiEmployees(filters?: {
    q?: string;
    department?: string;
    status?: string;
    page?: number;
  }): Promise<{ success: boolean; ai_employees: HacosAiEmployee[]; total: number; page: number; limit: number }> {
    const p = new URLSearchParams();
    if (filters?.q) p.set('q', filters.q);
    if (filters?.department) p.set('department', filters.department);
    if (filters?.status) p.set('status', filters.status);
    if (filters?.page) p.set('page', String(filters.page));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/ai-employees${qs ? `?${qs}` : ''}`);
  },

  getAiEmployeeDetail(aiId: string): Promise<{
    success: boolean;
    ai_employee: HacosAiEmployee;
    permissions: HacosAiEmployeePermission[];
    assigned_tools: Array<Record<string, any>>;
    recent_runs: HacosAiTaskRun[];
    allowed_transitions: HacosAiEmployeeStatus[];
  }> {
    return hacosRequest(`/api/v1/hacos/ai-employees/${encodeURIComponent(aiId)}`);
  },

  saveAiEmployee(
    payload: Partial<HacosAiEmployee> & { display_name: string; job_title: string; department_code: string },
    aiId?: string
  ): Promise<{ success: boolean; ai_employee: HacosAiEmployee }> {
    const url = aiId ? `/api/v1/hacos/ai-employees/${encodeURIComponent(aiId)}` : '/api/v1/hacos/ai-employees';
    return hacosRequest(url, { method: aiId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  transitionAiEmployeeStatus(
    aiId: string,
    payload: { status: HacosAiEmployeeStatus; reason?: string }
  ): Promise<{ success: boolean; ai_employee: HacosAiEmployee }> {
    return hacosRequest(`/api/v1/hacos/ai-employees/${encodeURIComponent(aiId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  setAiEmployeePermission(
    aiId: string,
    payload: { permission_key: string; effect: 'allow' | 'deny'; status: 'active' | 'revoked' }
  ): Promise<{ success: boolean; permissions: HacosAiEmployeePermission[] }> {
    return hacosRequest(`/api/v1/hacos/ai-employees/${encodeURIComponent(aiId)}/permissions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runAiControlledTask(
    aiId: string,
    payload: { task_title: string; input_summary?: string; tool_key?: string; approval_id?: string }
  ): Promise<{ success: boolean; task_run: HacosAiTaskRun }> {
    return hacosRequest(`/api/v1/hacos/ai-employees/${encodeURIComponent(aiId)}/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAiTaskRuns(aiEmployeeId?: string): Promise<{ success: boolean; task_runs: HacosAiTaskRun[] }> {
    const qs = aiEmployeeId ? `?ai_employee_id=${encodeURIComponent(aiEmployeeId)}` : '';
    return hacosRequest(`/api/v1/hacos/ai-task-runs${qs}`);
  },

  getProviders(): Promise<{ success: boolean; providers: HacosAiProvider[] }> {
    return hacosRequest('/api/v1/hacos/providers');
  },

  saveProvider(
    payload: Partial<HacosAiProvider> & { provider_code: string; display_name: string; base_url: string; api_key?: string },
    providerId?: string
  ): Promise<{ success: boolean; provider: HacosAiProvider }> {
    const url = providerId ? `/api/v1/hacos/providers/${encodeURIComponent(providerId)}` : '/api/v1/hacos/providers';
    return hacosRequest(url, { method: providerId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  testProviderHealth(providerId: string): Promise<{
    success: boolean;
    provider: HacosAiProvider;
    health_status: string;
    message: string;
    latency_ms: number;
  }> {
    return hacosRequest(`/api/v1/hacos/providers/${encodeURIComponent(providerId)}/health-test`, { method: 'POST' });
  },

  getModels(category?: string, providerId?: string): Promise<{ success: boolean; models: HacosAiModel[] }> {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (providerId) p.set('provider_id', providerId);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/models${qs ? `?${qs}` : ''}`);
  },

  saveModel(
    payload: Partial<HacosAiModel> & { provider_id: string; provider_model_id: string; display_name: string },
    modelId?: string
  ): Promise<{ success: boolean; model: HacosAiModel }> {
    const url = modelId ? `/api/v1/hacos/models/${encodeURIComponent(modelId)}` : '/api/v1/hacos/models';
    return hacosRequest(url, { method: modelId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  getModelPolicies(): Promise<{ success: boolean; policies: HacosDepartmentModelPolicy[] }> {
    return hacosRequest('/api/v1/hacos/model-policies');
  },

  saveModelPolicy(payload: {
    department_code: string;
    task_category: string;
    primary_model_id?: string | null;
    fallback_model_id?: string | null;
    max_tokens_cap?: number;
    temperature_cap?: number;
    require_human_review?: boolean;
    status?: 'active' | 'paused';
  }): Promise<{ success: boolean; policy: HacosDepartmentModelPolicy }> {
    return hacosRequest('/api/v1/hacos/model-policies', { method: 'POST', body: JSON.stringify(payload) });
  },

  getTools(): Promise<{ success: boolean; tools: HacosAiTool[] }> {
    return hacosRequest('/api/v1/hacos/tools');
  },

  saveTool(
    payload: Partial<HacosAiTool> & { tool_key: string; display_name: string },
    toolId?: string
  ): Promise<{ success: boolean; tool: HacosAiTool }> {
    const url = toolId ? `/api/v1/hacos/tools/${encodeURIComponent(toolId)}` : '/api/v1/hacos/tools';
    return hacosRequest(url, { method: toolId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  assignEmployeeTool(
    aiId: string,
    payload: { tool_id: string; status: 'active' | 'revoked'; max_calls_per_run?: number; requires_approval_override?: boolean | null }
  ): Promise<{ success: boolean; assigned_tools: Array<Record<string, any>> }> {
    return hacosRequest(`/api/v1/hacos/ai-employees/${encodeURIComponent(aiId)}/tools`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getToolLogs(filters?: { ai_employee_id?: string; tool_key?: string; result_status?: string }): Promise<{
    success: boolean;
    tool_logs: HacosAiToolExecutionLog[];
  }> {
    const p = new URLSearchParams();
    if (filters?.ai_employee_id) p.set('ai_employee_id', filters.ai_employee_id);
    if (filters?.tool_key) p.set('tool_key', filters.tool_key);
    if (filters?.result_status) p.set('result_status', filters.result_status);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/tool-logs${qs ? `?${qs}` : ''}`);
  },

  // ---- PHASE E — APPROVALS, BUDGETS, USAGE & PERFORMANCE ----
  getApprovals(filters?: {
    status?: string;
    department?: string;
    tier?: number;
    page?: number;
  }): Promise<{
    success: boolean;
    approvals: HacosApproval[];
    total: number;
    pending_count: number;
    hard_blocked_ai_actions: string[];
  }> {
    const p = new URLSearchParams();
    if (filters?.status) p.set('status', filters.status);
    if (filters?.department) p.set('department', filters.department);
    if (filters?.tier) p.set('tier', String(filters.tier));
    if (filters?.page) p.set('page', String(filters.page));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/approvals${qs ? `?${qs}` : ''}`);
  },

  createApproval(payload: {
    action_type: string;
    resource_type: string;
    resource_id?: string;
    department_code: string;
    tier: number;
    risk_level: 'low' | 'medium' | 'high' | 'critical';
    reason: string;
    payload_snapshot?: Record<string, unknown>;
  }): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest('/api/v1/hacos/approvals', { method: 'POST', body: JSON.stringify(payload) });
  },

  decideApproval(
    approvalId: string,
    payload: { decision: 'approved' | 'rejected'; note?: string }
  ): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelApproval(approvalId: string, reason?: string): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  executeApproval(approvalId: string): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/execute`, { method: 'POST' });
  },

  getApprovalHistory(approvalId: string): Promise<{
    success: boolean;
    approval: HacosApproval;
    history: HacosApprovalHistoryEntry[];
  }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/history`);
  },

  getBudgets(): Promise<{ success: boolean; budgets: HacosBudget[] }> {
    return hacosRequest('/api/v1/hacos/budgets');
  },

  saveBudget(
    payload: Partial<HacosBudget> & { scope_type: string; scope_id: string; period_type: 'daily' | 'monthly'; limit_usd: number },
    budgetId?: string
  ): Promise<{ success: boolean; budget: HacosBudget }> {
    const url = budgetId ? `/api/v1/hacos/budgets/${encodeURIComponent(budgetId)}` : '/api/v1/hacos/budgets';
    return hacosRequest(url, { method: budgetId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  requestBudgetIncrease(
    budgetId: string,
    payload: { requested_limit_usd: number; reason: string }
  ): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/budgets/${encodeURIComponent(budgetId)}/request-increase`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getUsageLogs(filters?: {
    department?: string;
    ai_employee_id?: string;
    provider_id?: string;
    model_id?: string;
    status?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
  }): Promise<{ success: boolean; logs: HacosAiUsageLog[]; total: number; page: number; limit: number }> {
    const p = new URLSearchParams();
    if (filters?.department) p.set('department', filters.department);
    if (filters?.ai_employee_id) p.set('ai_employee_id', filters.ai_employee_id);
    if (filters?.provider_id) p.set('provider_id', filters.provider_id);
    if (filters?.model_id) p.set('model_id', filters.model_id);
    if (filters?.status) p.set('status', filters.status);
    if (filters?.date_from) p.set('date_from', filters.date_from);
    if (filters?.date_to) p.set('date_to', filters.date_to);
    if (filters?.page) p.set('page', String(filters.page));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/usage-logs${qs ? `?${qs}` : ''}`);
  },

  reconcileUsageCost(usageId: string, actualCostUsd: number): Promise<{ success: boolean; usage_log: HacosAiUsageLog }> {
    return hacosRequest(`/api/v1/hacos/usage-logs/${encodeURIComponent(usageId)}/reconcile`, {
      method: 'POST',
      body: JSON.stringify({ actual_cost_usd: actualCostUsd }),
    });
  },

  getPerformanceMetrics(filters?: {
    department?: string;
    ai_employee_id?: string;
    provider_id?: string;
    model_id?: string;
    date_from?: string;
    date_to?: string;
  }): Promise<HacosPerformanceMetrics> {
    const p = new URLSearchParams();
    if (filters?.department) p.set('department', filters.department);
    if (filters?.ai_employee_id) p.set('ai_employee_id', filters.ai_employee_id);
    if (filters?.provider_id) p.set('provider_id', filters.provider_id);
    if (filters?.model_id) p.set('model_id', filters.model_id);
    if (filters?.date_from) p.set('date_from', filters.date_from);
    if (filters?.date_to) p.set('date_to', filters.date_to);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/performance${qs ? `?${qs}` : ''}`);
  },

  // ---- PHASE F — AI PROVIDER GATEWAY & RUNWARE ----
  getGatewayAdapters(): Promise<{ success: boolean; adapters: HacosGatewayAdapterCapability[] }> {
    return hacosRequest('/api/v1/hacos/gateway/adapters');
  },

  getGatewayJobs(limit = 25): Promise<{ success: boolean; jobs: HacosGatewayJob[] }> {
    return hacosRequest(`/api/v1/hacos/gateway/jobs?limit=${encodeURIComponent(String(limit))}`);
  },

  executeGateway(payload: HacosGatewayExecutePayload): Promise<HacosGatewayExecuteResponse> {
    return hacosRequest('/api/v1/hacos/gateway/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  pollGatewayTask(taskUuid: string): Promise<HacosGatewayExecuteResponse> {
    return hacosRequest('/api/v1/hacos/gateway/poll', {
      method: 'POST',
      body: JSON.stringify({ task_uuid: taskUuid }),
    });
  },

  // ---- PHASE G — MODEL HEALTH, ROUTING RULES & BUDGET ALERTS ----
  testModelHealth(modelId: string): Promise<{
    success: boolean;
    model: HacosAiModel;
    health_status: string;
    message: string;
    latency_ms: number;
  }> {
    return hacosRequest(`/api/v1/hacos/models/${encodeURIComponent(modelId)}/health-test`, { method: 'POST' });
  },

  getRoutingRules(): Promise<{ success: boolean; routing_rules: HacosAiRoutingRule[] }> {
    return hacosRequest('/api/v1/hacos/routing-rules');
  },

  saveRoutingRule(
    payload: Partial<HacosAiRoutingRule> & { name: string },
    ruleId?: string
  ): Promise<{ success: boolean; routing_rule: HacosAiRoutingRule }> {
    const url = ruleId
      ? `/api/v1/hacos/routing-rules/${encodeURIComponent(ruleId)}`
      : '/api/v1/hacos/routing-rules';
    return hacosRequest(url, { method: ruleId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  },

  deleteRoutingRule(ruleId: string): Promise<{ success: boolean; deleted: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/routing-rules/${encodeURIComponent(ruleId)}`, { method: 'DELETE' });
  },

  simulateRouting(payload: {
    category: string;
    department_code?: string;
    country_code?: string;
    ai_employee_id?: string;
    task_type?: string;
    model_id?: string;
    required_capabilities?: string[];
    required_input_modalities?: string[];
    required_output_modalities?: string[];
    require_tool_calling?: boolean;
    require_structured_output?: boolean;
  }): Promise<HacosRoutingSimulationResult> {
    return hacosRequest('/api/v1/hacos/routing/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getBudgetAlerts(filters?: { status?: string; alert_type?: string }): Promise<{
    success: boolean;
    alerts: HacosBudgetAlert[];
  }> {
    const p = new URLSearchParams();
    if (filters?.status) p.set('status', filters.status);
    if (filters?.alert_type) p.set('alert_type', filters.alert_type);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/budgets/alerts${qs ? `?${qs}` : ''}`);
  },

  acknowledgeBudgetAlert(alertId: string): Promise<{ success: boolean; alert: HacosBudgetAlert }> {
    return hacosRequest(`/api/v1/hacos/budgets/alerts/${encodeURIComponent(alertId)}/ack`, { method: 'POST' });
  },
};


