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
  HacosCommandCentreOverviewResponse,
  HacosCommercialAuthorizationGate,
  HacosCommercialCustomerOverride,
  HacosCommercialOverviewResponse,
  HacosCommercialService,
  HacosCosAttachment,
  HacosCosLinkPreview,
  HacosCosMessage,
  HacosCosThread,
  HacosCustomerApiAccount,
  HacosCustomerApiKey,
  HacosCustomerApiUsageLog,
  HacosDepartment,
  HacosDepartmentDetailResponse,
  HacosDepartmentModelPolicy,
  HacosDepartmentReport,
  HacosDepartmentTask,
  HacosDevChangeRequest,
  HacosDevCodebaseIntelligence,
  HacosDeveloperAuditSnapshot,
  HacosDeveloperEscalation,
  HacosDeveloperOverviewResponse,
  HacosDeveloperSourceSearchResponse,
  HacosDeveloperTask,
  HacosDevIntelligenceQueryResponse,
  HacosDevRepository,
  HacosDevRole,
  HacosDevTestRun,
  HacosEmployeeTransfer,
  HacosExecutiveAlert,
  HacosExecutiveBrief,
  HacosExecutiveDecision,
  HacosFeatureFlags,
  HacosGatewayAdapterCapability,
  HacosGatewayExecutePayload,
  HacosGatewayExecuteResponse,
  HacosGatewayJob,
  HacosHumanEmployee,
  HacosIdentityDirectoryResponse,
  HacosKnowledgeConflict,
  HacosKnowledgeDocument,
  HacosKnowledgeOverviewResponse,
  HacosKnowledgeRetrieveResponse,
  HacosKnowledgeVersion,
  HacosKnowledgeChunk,
  HacosLearningLesson,
  HacosOrganizationResponse,
  HacosOrgChartResponse,
  HacosOverviewResponse,
  HacosPerformanceMetrics,
  HacosPermissionHistoryResponse,
  HacosPermissionOverride,
  HacosPosition,
  HacosProviderCostSnapshot,
  HacosPublicKnowledgeArticle,
  HacosRoutingSimulationResult,
  HacosSafetyPrerequisitesMap,
  HacosSessionPolicy,
  HacosSessionsResponse,
  HacosSettingsResponse,
  HacosStaffModelAssignment,
  HacosUserDepartmentScope,
  HacosUserIdentityInspectionResponse,
  HacosUserRoleAssignment,
  HacosProject,
  HacosProjectTask,
  HacosTaskDependency,
  HacosTasksProjectsOverviewResponse,
  HacosPositionTemplate,
  HacosDepartmentWorkflow,
  HacosDepartmentWorkflowRun,
  HacosDepartmentWorkflowsOverviewResponse,
  HacosBusinessIntegrationAdapter,
  HacosBusinessIntegrationSnapshot,
  HacosBusinessActionProposal,
  HacosIntegrationsOverviewResponse,
  HacosCsTicketAnalysis,
  HacosCsReplyDraft,
  HacosCsEscalation,
  HacosCustomerServiceOverviewResponse,
  HacosFinanceCorrectionProposal,
  HacosFinanceAuditBrief,
  HacosFinanceOverviewResponse,
  HacosOutboundProvider,
  HacosServiceProviderRoute,
  HacosOutboundProviderProposal,
  HacosOutboundOverviewResponse,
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
    confirm_activation?: boolean;
  }): Promise<{
    success: boolean;
    feature_flags: HacosFeatureFlags;
    prerequisites?: HacosSafetyPrerequisitesMap;
    message?: string;
  }> {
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

  getWorkforceStatus(): Promise<{
    success: boolean;
    departments_count: number;
    positions_count: number;
    ai_employees_count: number;
    active_ai_employees_count: number;
    department_heads_count: number;
    mr_cris_retained: boolean;
    live_text_model_available: boolean;
    live_text_model_note: string;
    department_coverage: Array<{
      dept_code: string;
      name: string;
      ai_count: number;
      has_ai_head: boolean;
      is_independent_oversight: boolean;
      readiness: string;
    }>;
  }> {
    return hacosRequest('/api/v1/hacos/workforce/status');
  },

  provisionCompleteWorkforce(): Promise<{
    success: boolean;
    message: string;
    summary: {
      departments_total: number;
      positions_created: number;
      positions_reused: number;
      ai_created: number;
      ai_updated_or_reused: number;
      mr_cris_retained: boolean;
      mr_cris_id: string;
      total_ai_employees: number;
      tools_assigned_total: number;
      live_text_model_available: boolean;
      live_text_model_note: string;
    };
  }> {
    return hacosRequest('/api/v1/hacos/workforce/provision', { method: 'POST', body: JSON.stringify({}) });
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

  getModels(
    filtersOrCategory?:
      | string
      | { category?: string; provider_id?: string; q?: string; page?: number; limit?: number },
    providerId?: string
  ): Promise<{
    success: boolean;
    models: HacosAiModel[];
    total?: number;
    page?: number;
    limit?: number;
    total_pages?: number;
  }> {
    const p = new URLSearchParams();
    if (typeof filtersOrCategory === 'object' && filtersOrCategory !== null) {
      if (filtersOrCategory.category) p.set('category', filtersOrCategory.category);
      if (filtersOrCategory.provider_id) p.set('provider_id', filtersOrCategory.provider_id);
      if (filtersOrCategory.q) p.set('q', filtersOrCategory.q);
      if (filtersOrCategory.page) p.set('page', String(filtersOrCategory.page));
      if (filtersOrCategory.limit) p.set('limit', String(filtersOrCategory.limit));
    } else {
      if (filtersOrCategory) p.set('category', filtersOrCategory);
      if (providerId) p.set('provider_id', providerId);
    }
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

  getModelDetail(modelId: string): Promise<{
    success: boolean;
    model: HacosAiModel;
    cost_snapshots: HacosProviderCostSnapshot[];
    staff_assignments: HacosStaffModelAssignment[];
  }> {
    return hacosRequest(`/api/v1/hacos/models/${encodeURIComponent(modelId)}`);
  },

  verifyModelCapabilities(
    modelId: string,
    payload: {
      capabilities?: string[];
      supported_parameters?: string[];
      model_schema?: Record<string, unknown>;
      verified?: boolean;
      capability_source?: string;
    } = {}
  ): Promise<{ success: boolean; model: HacosAiModel; message?: string }> {
    return hacosRequest(`/api/v1/hacos/models/${encodeURIComponent(modelId)}/verify-capabilities`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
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
    payload: {
      decision: 'approved' | 'rejected';
      note?: string;
      decision_channel?: string;
      original_phrase?: string;
      interpreted_action?: string;
      decision_language?: string;
    }
  ): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  clarifyApproval(
    approvalId: string,
    payload: { question: string; decision_channel?: string; decision_language?: string }
  ): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/clarify`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  respondApprovalClarification(
    approvalId: string,
    payload: { response: string }
  ): Promise<{ success: boolean; approval: HacosApproval }> {
    return hacosRequest(`/api/v1/hacos/approvals/${encodeURIComponent(approvalId)}/respond-clarification`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  interpretApprovalDecision(payload: {
    phrase: string;
    approval_id?: string;
    approval_code?: string;
    confirm?: boolean;
    note?: string;
    preferred_language?: string;
    decision_channel?: string;
  }): Promise<{
    success: boolean;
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
  }> {
    return hacosRequest('/api/v1/hacos/approvals/interpret-decision', {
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

  // Developer Workforce
  getDeveloperOverview(): Promise<HacosDeveloperOverviewResponse> {
    return hacosRequest<HacosDeveloperOverviewResponse>('/api/v1/hacos/developer/overview');
  },

  searchDeveloperSource(query = '', root = ''): Promise<HacosDeveloperSourceSearchResponse> {
    const p = new URLSearchParams();
    if (query.trim()) p.set('q', query.trim());
    if (root.trim()) p.set('root', root.trim());
    const qs = p.toString();
    return hacosRequest<HacosDeveloperSourceSearchResponse>(`/api/v1/hacos/developer/source-search${qs ? `?${qs}` : ''}`);
  },

  createDeveloperTask(payload: {
    title: string;
    objective: string;
    target_area: string;
    target_environment: 'local' | 'staging' | 'production_plan_only';
    risk_level: 'low' | 'medium' | 'high' | 'critical';
    affected_files?: string[];
    task_category?: string;
    department_code?: string;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    project_id?: string;
    owner_type?: 'human' | 'ai_employee';
    owner_ai_employee_id?: string;
    acceptance_criteria?: string[];
    defect_severity?: 'none' | 'low' | 'medium' | 'high' | 'critical';
    reproduction_steps?: string;
    release_tag?: string;
  }): Promise<{ success: boolean; task: HacosDeveloperTask }> {
    return hacosRequest('/api/v1/hacos/developer/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  advanceDeveloperTaskStep(
    taskId: string,
    payload: { step: number; step_status: 'pending' | 'in_progress' | 'done' | 'blocked'; notes?: string }
  ): Promise<{ success: boolean; task: HacosDeveloperTask }> {
    return hacosRequest(`/api/v1/hacos/developer/tasks/${encodeURIComponent(taskId)}/step`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createDeveloperEscalation(payload: {
    title: string;
    summary: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    category: string;
    task_id?: string;
    recommended_action?: string;
  }): Promise<{ success: boolean; escalation: HacosDeveloperEscalation }> {
    return hacosRequest('/api/v1/hacos/developer/escalations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDeveloperEscalation(
    escId: string,
    payload: { status: 'acknowledged' | 'resolved' | 'rejected'; resolution_notes?: string }
  ): Promise<{ success: boolean; escalation: HacosDeveloperEscalation }> {
    return hacosRequest(`/api/v1/hacos/developer/escalations/${encodeURIComponent(escId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  runDeveloperAudit(): Promise<{ success: boolean; snapshot: HacosDeveloperAuditSnapshot }> {
    return hacosRequest('/api/v1/hacos/developer/audit/run', { method: 'POST' });
  },

  // ---- PHASE O — SOFTWARE DEVELOPMENT DEPARTMENT ----
  getDeveloperIntelligence(): Promise<{ success: boolean; intelligence: HacosDevCodebaseIntelligence }> {
    return hacosRequest('/api/v1/hacos/developer/intelligence');
  },

  queryDeveloperIntelligence(question: string): Promise<HacosDevIntelligenceQueryResponse> {
    return hacosRequest('/api/v1/hacos/developer/intelligence/query', {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },

  getDeveloperRoles(): Promise<{ success: boolean; roles: HacosDevRole[] }> {
    return hacosRequest('/api/v1/hacos/developer/roles');
  },

  updateDeveloperRole(
    roleCode: string,
    payload: {
      assigned_user_id?: string | null;
      assigned_ai_employee_id?: string | null;
      title?: string;
      is_active?: boolean;
    }
  ): Promise<{ success: boolean; role: HacosDevRole }> {
    return hacosRequest(`/api/v1/hacos/developer/roles/${encodeURIComponent(roleCode)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getDeveloperRepositories(): Promise<{ success: boolean; repositories: HacosDevRepository[] }> {
    return hacosRequest('/api/v1/hacos/developer/repositories');
  },

  saveDeveloperRepository(payload: {
    repo_slug: string;
    provider?: string;
    remote_url?: string;
    default_branch?: string;
    staging_branch?: string;
    production_branch?: string;
    protected_branches?: string[];
    last_commit_sha?: string;
  }): Promise<{ success: boolean; repository: HacosDevRepository }> {
    return hacosRequest('/api/v1/hacos/developer/repositories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getDeveloperChangeRequests(): Promise<{ success: boolean; change_requests: HacosDevChangeRequest[] }> {
    return hacosRequest('/api/v1/hacos/developer/change-requests');
  },

  createDeveloperChangeRequest(payload: {
    title: string;
    summary: string;
    branch_name: string;
    base_branch?: string;
    target_environment?: 'local' | 'staging' | 'production_plan_only';
    developer_task_id?: string;
    repository_id?: string;
    affected_files?: string[];
    diff_patch?: string;
    rollback_plan: string;
    proposed_by_type?: 'human' | 'ai_employee';
    direct_production_apply?: boolean;
  }): Promise<{ success: boolean; change_request: HacosDevChangeRequest }> {
    return hacosRequest('/api/v1/hacos/developer/change-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  transitionDeveloperChangeRequest(
    crId: string,
    payload: { target_stage: string; notes?: string; release_approval_id?: string }
  ): Promise<{ success: boolean; change_request: HacosDevChangeRequest }> {
    return hacosRequest(`/api/v1/hacos/developer/change-requests/${encodeURIComponent(crId)}/transition`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitDeveloperChangeReview(
    crId: string,
    payload: {
      review_type: 'code_review' | 'security_review';
      decision: 'approved' | 'changes_requested' | 'rejected';
      reviewer_role_code?: string;
      reviewer_type?: 'human' | 'ai_employee';
      comments: string;
      checklist?: string[];
    }
  ): Promise<{ success: boolean; change_request: HacosDevChangeRequest }> {
    return hacosRequest(`/api/v1/hacos/developer/change-requests/${encodeURIComponent(crId)}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  requestDeveloperReleaseApproval(crId: string): Promise<{
    success: boolean;
    approval: Record<string, unknown>;
    change_request_id: string;
  }> {
    return hacosRequest(`/api/v1/hacos/developer/change-requests/${encodeURIComponent(crId)}/request-release`, {
      method: 'POST',
    });
  },

  getDeveloperTestRuns(changeRequestId?: string): Promise<{ success: boolean; test_runs: HacosDevTestRun[] }> {
    const qs = changeRequestId ? `?change_request_id=${encodeURIComponent(changeRequestId)}` : '';
    return hacosRequest(`/api/v1/hacos/developer/test-runs${qs}`);
  },

  recordDeveloperTestRun(payload: {
    change_request_id?: string;
    developer_task_id?: string;
    commit_sha?: string;
    test_category: string;
    test_suite_name: string;
    command_or_scope: string;
    environment?: 'local' | 'ci' | 'staging';
    is_mandatory?: boolean;
    status: 'passed' | 'failed' | 'blocked' | 'skipped';
    passed_count?: number;
    failed_count?: number;
    skipped_count?: number;
    duration_ms?: number;
    evidence_summary: string;
    artifacts?: string[];
  }): Promise<{ success: boolean; test_run: HacosDevTestRun }> {
    return hacosRequest('/api/v1/hacos/developer/test-runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Phase F/G — Commercial AI & Billing Administration
  getCommercialOverview(): Promise<HacosCommercialOverviewResponse> {
    return hacosRequest<HacosCommercialOverviewResponse>('/api/v1/hacos/commercial/overview');
  },

  updateCommercialAuthorizations(payload: {
    customer_api_access_enabled?: boolean;
    live_wallet_billing_enabled?: boolean;
    runware_standalone_api_blocked?: boolean;
    runware_written_permission_verified?: boolean;
    written_permission_reference?: string | null;
    terms_review_notes?: string | null;
  }): Promise<{
    success: boolean;
    authorizations: HacosCommercialAuthorizationGate;
    prerequisites?: HacosSafetyPrerequisitesMap;
  }> {
    return hacosRequest('/api/v1/hacos/commercial/authorizations', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  syncProviderCatalogue(
    providerId: string,
    payload: { search?: string; limit?: number; page?: number; offset?: number; category?: string } = {}
  ): Promise<{
    success: boolean;
    synced: boolean;
    provider_code: string;
    synced_count: number;
    page?: number;
    limit?: number;
    offset?: number;
    total_results?: number;
    models?: HacosAiModel[];
    model_ids?: string[];
    message: string;
  }> {
    return hacosRequest(
      `/api/v1/hacos/commercial/providers/${encodeURIComponent(providerId)}/sync-catalogue`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  discoverProviderModels(
    providerId: string,
    payload: { search?: string; limit?: number; page?: number; offset?: number; category?: string; persist?: boolean } = {}
  ): Promise<{
    success: boolean;
    synced: boolean;
    provider_code: string;
    synced_count: number;
    page?: number;
    limit?: number;
    offset?: number;
    total_results?: number;
    models: HacosAiModel[];
    model_ids?: string[];
    message: string;
  }> {
    return hacosRequest(
      `/api/v1/hacos/commercial/providers/${encodeURIComponent(providerId)}/discover-models`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getModelCostSnapshots(modelId: string): Promise<{
    success: boolean;
    model: HacosAiModel;
    snapshots: HacosProviderCostSnapshot[];
  }> {
    return hacosRequest(
      `/api/v1/hacos/commercial/models/${encodeURIComponent(modelId)}/cost-snapshots`
    );
  },

  recordCostSnapshot(
    modelId: string,
    payload: {
      pricing_unit?: string;
      pricing_basis?: string;
      cost_currency?: string;
      input_cost_usd?: number;
      output_cost_usd?: number;
      unit_cost_usd?: number;
      pricing_source?: string;
      pricing_notes?: string;
      pricing_verified?: boolean;
      effective_date?: string;
      description?: string;
      schema_pricing_rules?: Record<string, unknown>;
      model_schema?: Record<string, unknown>;
      supported_parameters?: string[];
    }
  ): Promise<{ success: boolean; snapshot: HacosProviderCostSnapshot }> {
    return hacosRequest(
      `/api/v1/hacos/commercial/models/${encodeURIComponent(modelId)}/cost-snapshots`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  saveStaffAssignment(
    payload: {
      assignment_code?: string;
      assignment_scope: 'department' | 'role' | 'human_user' | 'ai_employee';
      department_code: string;
      role_slug?: string | null;
      user_id?: string | null;
      ai_employee_id?: string | null;
      task_category: string;
      primary_model_id: string;
      fallback_model_ids?: string[];
      required_capabilities?: string[];
      max_tokens_cap?: number;
      temperature_cap?: number;
      budget_daily_usd?: number | null;
      budget_monthly_usd?: number | null;
      daily_request_limit?: number | null;
      monthly_request_limit?: number | null;
      require_human_review?: boolean;
      workflow_step?: HacosStaffModelAssignment['workflow_step'];
      workflow_stage?: string;
      staff_selection_reason?: string;
      status?: 'draft' | 'active' | 'paused' | 'disabled';
      notes?: string;
    },
    assignmentId?: string
  ): Promise<{ success: boolean; assignment: HacosStaffModelAssignment }> {
    const url = assignmentId
      ? `/api/v1/hacos/commercial/staff-assignments/${encodeURIComponent(assignmentId)}`
      : '/api/v1/hacos/commercial/staff-assignments';
    return hacosRequest(url, {
      method: assignmentId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveCommercialService(
    payload: {
      service_code: string;
      service_name: string;
      description?: string;
      category: 'text' | 'image' | 'video' | 'audio_tts' | 'audio_stt' | 'embedding' | 'multimodal';
      provider_id?: string | null;
      model_id?: string | null;
      plan_tier?: string;
      package_name?: string;
      pricing_unit?: string;
      internal_provider_cost_usd: number;
      customer_price_usd: number;
      customer_price_ngn: number;
      min_charge_usd?: number;
      usage_allowance?: number;
      usage_limit?: number | null;
      currency_code?: string;
      availability_status?: 'available' | 'paused' | 'disabled';
      effective_date?: string;
      change_reason?: string;
    },
    serviceId?: string
  ): Promise<{ success: boolean; service: HacosCommercialService }> {
    const url = serviceId
      ? `/api/v1/hacos/commercial/services/${encodeURIComponent(serviceId)}`
      : '/api/v1/hacos/commercial/services';
    return hacosRequest(url, {
      method: serviceId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveCustomerOverride(payload: {
    user_id: string;
    service_id: string;
    custom_price_usd?: number | null;
    custom_price_ngn?: number | null;
    custom_min_charge_usd?: number | null;
    custom_usage_allowance?: number | null;
    custom_usage_limit?: number | null;
    discount_pct?: number;
    effective_date?: string;
    expires_at?: string | null;
    status?: 'active' | 'paused' | 'revoked';
    notes?: string;
  }): Promise<{ success: boolean; override: HacosCommercialCustomerOverride }> {
    return hacosRequest('/api/v1/hacos/commercial/customer-overrides', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveCustomerApiAccount(
    payload: {
      user_id?: string;
      plan_tier?: string;
      allowed_service_codes?: string[];
      rpm_limit?: number;
      daily_request_limit?: number;
      monthly_request_limit?: number;
      monthly_spend_cap_ngn?: number;
      status?: 'disabled' | 'active' | 'suspended' | 'revoked';
      notes?: string;
    },
    accountId?: string
  ): Promise<{ success: boolean; api_account: HacosCustomerApiAccount }> {
    const url = accountId
      ? `/api/v1/hacos/commercial/api-accounts/${encodeURIComponent(accountId)}`
      : '/api/v1/hacos/commercial/api-accounts';
    return hacosRequest(url, {
      method: accountId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  issueCustomerApiKey(
    accountId: string,
    payload: {
      key_label: string;
      allowed_service_codes?: string[];
      rpm_limit_override?: number | null;
      expires_at?: string | null;
    }
  ): Promise<{
    success: boolean;
    api_key: HacosCustomerApiKey;
    plaintext_key_once: string;
    one_time_secret_warning: string;
  }> {
    return hacosRequest(
      `/api/v1/hacos/commercial/api-accounts/${encodeURIComponent(accountId)}/keys`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  revokeCustomerApiKey(keyId: string): Promise<{ success: boolean; id: string; status: string }> {
    return hacosRequest(`/api/v1/hacos/commercial/api-keys/${encodeURIComponent(keyId)}`, {
      method: 'DELETE',
    });
  },

  executeCommercialUsage(payload: {
    api_account_id: string;
    service_id: string;
    units_consumed: number;
    mode: 'dry_run' | 'live_charge';
    fx_ngn_per_usd?: number;
    idempotency_key?: string;
  }): Promise<{
    success: boolean;
    usage_log: HacosCustomerApiUsageLog;
    idempotent_replay: boolean;
    blocked: boolean;
    block_reason?: string | null;
  }> {
    return hacosRequest('/api/v1/hacos/commercial/usage/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE H — CORPORATE KNOWLEDGE REPOSITORY ----
  getKnowledgeOverview(): Promise<HacosKnowledgeOverviewResponse> {
    return hacosRequest<HacosKnowledgeOverviewResponse>('/api/v1/hacos/knowledge/overview');
  },

  getKnowledgeDocuments(filters?: {
    status?: string;
    department?: string;
    classification?: string;
    q?: string;
    limit?: number;
  }): Promise<{ success: boolean; documents: HacosKnowledgeDocument[]; count: number }> {
    const p = new URLSearchParams();
    if (filters?.status) p.set('status', filters.status);
    if (filters?.department) p.set('department', filters.department);
    if (filters?.classification) p.set('classification', filters.classification);
    if (filters?.q) p.set('q', filters.q);
    if (filters?.limit) p.set('limit', String(filters.limit));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/knowledge/documents${qs ? `?${qs}` : ''}`);
  },

  getKnowledgeDocumentDetail(docId: string): Promise<{
    success: boolean;
    document: HacosKnowledgeDocument;
    versions: HacosKnowledgeVersion[];
    chunks: HacosKnowledgeChunk[];
    conflicts: HacosKnowledgeConflict[];
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/documents/${encodeURIComponent(docId)}`);
  },

  createKnowledgeDocument(payload: {
    doc_code?: string;
    title: string;
    summary?: string;
    topic_key?: string;
    department_code: string;
    shared_departments?: string[];
    country_code?: string;
    classification: string;
    audience_scope: string;
    source_type: string;
    original_filename?: string;
    mime_type?: string;
    file_content_base64?: string;
    content_text?: string;
    tags?: string[];
    expires_at?: string;
    review_due_at?: string;
    change_notes?: string;
    submit_for_approval?: boolean;
  }): Promise<{
    success: boolean;
    document: HacosKnowledgeDocument;
    versions: HacosKnowledgeVersion[];
    chunks: HacosKnowledgeChunk[];
    conflicts: HacosKnowledgeConflict[];
  }> {
    return hacosRequest('/api/v1/hacos/knowledge/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createKnowledgeVersion(
    docId: string,
    payload: {
      source_type?: string;
      original_filename?: string;
      mime_type?: string;
      file_content_base64?: string;
      content_text?: string;
      change_notes?: string;
    }
  ): Promise<{
    success: boolean;
    document: HacosKnowledgeDocument;
    versions: HacosKnowledgeVersion[];
    chunks: HacosKnowledgeChunk[];
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/documents/${encodeURIComponent(docId)}/versions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitKnowledgeDocument(docId: string): Promise<{
    success: boolean;
    document: HacosKnowledgeDocument;
    versions: HacosKnowledgeVersion[];
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/documents/${encodeURIComponent(docId)}/submit`, {
      method: 'POST',
    });
  },

  publishKnowledgeDocument(
    docId: string,
    payload: { decision?: 'publish' | 'reject'; acknowledge_sanitized?: boolean } = {}
  ): Promise<{
    success: boolean;
    document: HacosKnowledgeDocument;
    versions: HacosKnowledgeVersion[];
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/documents/${encodeURIComponent(docId)}/publish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  archiveKnowledgeDocument(docId: string): Promise<{
    success: boolean;
    document: HacosKnowledgeDocument;
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/documents/${encodeURIComponent(docId)}/archive`, {
      method: 'POST',
    });
  },

  retrieveKnowledge(payload: {
    query: string;
    department_code?: string;
    country_code?: string;
    top_k?: number;
  }): Promise<HacosKnowledgeRetrieveResponse> {
    return hacosRequest<HacosKnowledgeRetrieveResponse>('/api/v1/hacos/knowledge/retrieve', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  scanKnowledgeFreshness(): Promise<{
    success: boolean;
    marked_stale: number;
    conflicts_created: number;
    open_conflicts: HacosKnowledgeConflict[];
  }> {
    return hacosRequest('/api/v1/hacos/knowledge/scan-freshness', {
      method: 'POST',
    });
  },

  resolveKnowledgeConflict(
    conflictId: string,
    payload: { status: 'resolved' | 'dismissed'; resolution_notes?: string }
  ): Promise<{ success: boolean; id: string; status: string; resolution_notes: string }> {
    return hacosRequest(`/api/v1/hacos/knowledge/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getLearningLessons(filters?: {
    status?: string;
    department?: string;
    limit?: number;
  }): Promise<{ success: boolean; lessons: HacosLearningLesson[]; count: number }> {
    const p = new URLSearchParams();
    if (filters?.status) p.set('status', filters.status);
    if (filters?.department) p.set('department', filters.department);
    if (filters?.limit) p.set('limit', String(filters.limit));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/knowledge/learning${qs ? `?${qs}` : ''}`);
  },

  captureLearningLesson(payload: {
    title: string;
    lesson_text: string;
    source_type?: string;
    source_ref_id?: string;
    department_code?: string;
    country_code?: string;
    topic_key?: string;
    classification?: string;
    audience_scope?: string;
  }): Promise<{ success: boolean; lesson: HacosLearningLesson }> {
    return hacosRequest('/api/v1/hacos/knowledge/learning', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  distillLearningCandidates(payload?: {
    department_code?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    distilled_count: number;
    created_lessons: HacosLearningLesson[];
    candidate_pool_checked: number;
  }> {
    return hacosRequest('/api/v1/hacos/knowledge/learning/distill', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  reviewLearningLesson(
    lessonId: string,
    payload: {
      decision: 'approve' | 'reject';
      notes?: string;
      acknowledge_sanitized?: boolean;
    }
  ): Promise<{
    success: boolean;
    lesson: HacosLearningLesson | null;
    published_document_id?: string | null;
    doc_code?: string;
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/learning/${encodeURIComponent(lessonId)}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  withdrawLearningLesson(
    lessonId: string,
    payload?: {
      reason?: string;
      notes?: string;
    }
  ): Promise<{
    success: boolean;
    lesson: HacosLearningLesson;
    archived_document_id?: string | null;
  }> {
    return hacosRequest(`/api/v1/hacos/knowledge/learning/${encodeURIComponent(lessonId)}/withdraw`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  recordLearningFeedback(
    lessonId: string,
    verdict: 'helpful' | 'needs_revision'
  ): Promise<{ success: boolean; lesson: HacosLearningLesson }> {
    return hacosRequest(`/api/v1/hacos/knowledge/learning/${encodeURIComponent(lessonId)}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ verdict }),
    });
  },

  getPublicCustomerKnowledge(q = '', department = ''): Promise<{
    success: boolean;
    articles: HacosPublicKnowledgeArticle[];
    count: number;
  }> {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (department.trim()) p.set('department', department.trim());
    const qs = p.toString();
    return hacosRequest(`/api/v1/knowledge/public${qs ? `?${qs}` : ''}`);
  },

  // ---- PROVIDER & API DOCUMENTATION INTAKE (AI-INDEPENDENT DETERMINISTIC) ----
  getProviderIntakeOverview(): Promise<{
    success: boolean;
    capability_status: string;
    ai_model_required: boolean;
    supported_formats: string[];
    max_file_mb: number;
    total_intakes: number;
    by_status: Record<string, number>;
    recent_intakes: Array<Record<string, any>>;
  }> {
    return hacosRequest('/api/v1/hacos/provider-intake/overview');
  },

  listProviderIntakes(status?: string, limit = 50): Promise<{
    success: boolean;
    intakes: Array<Record<string, any>>;
  }> {
    const p = new URLSearchParams();
    if (status?.trim()) p.set('status', status.trim());
    if (limit) p.set('limit', String(limit));
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/provider-intake/intakes${qs ? `?${qs}` : ''}`);
  },

  submitProviderIntake(payload: {
    provider_name?: string;
    service_domain?: string;
    content_text?: string;
    source_url?: string;
    filename?: string;
    file_base64?: string;
    notes?: string;
    create_dev_task?: boolean;
    allow_duplicate?: boolean;
  }): Promise<{
    success: boolean;
    duplicate_document?: boolean;
    existing_intake?: Record<string, any>;
    intake?: Record<string, any>;
    message?: string;
    governance_notice?: string;
  }> {
    return hacosRequest('/api/v1/hacos/provider-intake/intakes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProviderIntakeDetail(idOrCode: string): Promise<{
    success: boolean;
    intake: Record<string, any>;
  }> {
    return hacosRequest(`/api/v1/hacos/provider-intake/intakes/${encodeURIComponent(idOrCode)}`);
  },

  assignProviderIntakeDevTask(idOrCode: string): Promise<{
    success: boolean;
    already_assigned: boolean;
    task_code: string | null;
  }> {
    return hacosRequest(`/api/v1/hacos/provider-intake/intakes/${encodeURIComponent(idOrCode)}/dev-task`, {
      method: 'POST',
    });
  },

  approveProviderIntake(
    idOrCode: string,
    payload: { decision: 'approve' | 'reject'; notes?: string }
  ): Promise<{
    success: boolean;
    intake_code: string;
    status: string;
    production_activated: boolean;
  }> {
    return hacosRequest(`/api/v1/hacos/provider-intake/intakes/${encodeURIComponent(idOrCode)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  publishProviderIntakeToKb(idOrCode: string): Promise<{
    success: boolean;
    already_published: boolean;
    doc_code: string;
    lifecycle_status?: string;
    chunks_created?: number;
  }> {
    return hacosRequest(`/api/v1/hacos/provider-intake/intakes/${encodeURIComponent(idOrCode)}/publish-kb`, {
      method: 'POST',
    });
  },

  // ---- HOCOS OPERATIONAL MEMORY, RUNBOOKS & AI-INDEPENDENT WORKFLOWS ----
  getOpsMemoryOverview(): Promise<any> {
    return hacosRequest('/api/v1/hacos/knowledge/ops-memory/overview');
  },

  searchOpsMemory(payload: {
    q?: string;
    department?: string;
    category?: string;
    status?: string;
    limit?: number;
  }): Promise<any> {
    return hacosRequest('/api/v1/hacos/knowledge/ops-memory/search', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  listOpsRunbooks(filters?: {
    department?: string;
    category?: string;
    q?: string;
  }): Promise<any> {
    const p = new URLSearchParams();
    if (filters?.department?.trim()) p.set('department', filters.department.trim());
    if (filters?.category?.trim()) p.set('category', filters.category.trim());
    if (filters?.q?.trim()) p.set('q', filters.q.trim());
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/knowledge/runbooks${qs ? `?${qs}` : ''}`);
  },

  getOpsRunbook(code: string): Promise<any> {
    return hacosRequest(`/api/v1/hacos/knowledge/runbooks/${encodeURIComponent(code)}`);
  },

  listOpsWorkflows(): Promise<any> {
    return hacosRequest('/api/v1/hacos/knowledge/workflows');
  },

  executeOpsWorkflow(
    code: string,
    payload?: {
      mode?: 'AI_INDEPENDENT' | 'AI_ASSISTED';
      inputs?: Record<string, any>;
    }
  ): Promise<any> {
    return hacosRequest(`/api/v1/hacos/knowledge/workflows/${encodeURIComponent(code)}/execute`, {
      method: 'POST',
      body: JSON.stringify(payload || { mode: 'AI_INDEPENDENT', inputs: {} }),
    });
  },

  getOpsWorkflowExecutions(limit = 30): Promise<any> {
    return hacosRequest(`/api/v1/hacos/knowledge/workflows/executions?limit=${encodeURIComponent(String(limit))}`);
  },

  scanOpsMemoryStaleness(): Promise<any> {
    return hacosRequest('/api/v1/hacos/knowledge/ops-memory/staleness-scan', {
      method: 'POST',
    });
  },

  syncOpsMemory(): Promise<any> {
    return hacosRequest('/api/v1/hacos/knowledge/ops-memory/sync', {
      method: 'POST',
    });
  },

  // ---- PHASE I — CHIEF OF STAFF & CEO COMMAND CENTRE ----
  getCommandCentreOverview(): Promise<HacosCommandCentreOverviewResponse> {
    return hacosRequest<HacosCommandCentreOverviewResponse>('/api/v1/hacos/command-centre/overview');
  },

  createCosThread(payload: {
    title: string;
    department_scope?: string;
    country_code?: string;
    brief_mode?: string;
    is_private?: boolean;
  }): Promise<{ success: boolean; thread: HacosCosThread }> {
    return hacosRequest('/api/v1/hacos/command-centre/threads', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCosThreadMessages(threadId: string): Promise<{
    success: boolean;
    thread: HacosCosThread;
    messages: HacosCosMessage[];
    draft_attachments?: HacosCosAttachment[];
  }> {
    return hacosRequest(`/api/v1/hacos/command-centre/threads/${encodeURIComponent(threadId)}/messages`);
  },

  sendCosMessage(
    threadId: string,
    payload: {
      message: string;
      preferred_language?: string;
      confirm_approval_id?: string;
      confirm?: boolean;
      note?: string;
      attachment_ids?: string[];
      submitted_urls?: string[];
      client_message_id?: string;
    }
  ): Promise<{
    success: boolean;
    thread: HacosCosThread;
    messages: HacosCosMessage[];
  }> {
    return hacosRequest(`/api/v1/hacos/command-centre/threads/${encodeURIComponent(threadId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async sendCosMessageStream(
    threadId: string,
    payload: {
      message: string;
      preferred_language?: string;
      confirm_approval_id?: string;
      confirm?: boolean;
      note?: string;
      attachment_ids?: string[];
      submitted_urls?: string[];
      client_message_id?: string;
    },
    handlers: {
      onStatus?: (message: string, stage?: string, status?: 'active' | 'done' | 'skipped' | 'error') => void;
      onDelta?: (chunk: string, messageId?: string) => void;
    },
    signal?: AbortSignal
  ): Promise<{
    success: boolean;
    thread: HacosCosThread;
    messages: HacosCosMessage[];
  }> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Country-Scope': 'NG',
    };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const res = await fetch(
      `/api/v1/hacos/command-centre/threads/${encodeURIComponent(threadId)}/messages/stream`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        signal,
      }
    );

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
      let parsed: any = null;
      try {
        parsed = await res.json();
      } catch {
        // ignore non-json error body
      }
      throw new ApiError(
        parsed?.message || parsed?.error || `Chief of Staff stream failed with HTTP ${res.status}`,
        { statusCode: res.status, payload: parsed }
      );
    }

    // If proxy/server buffered and returned plain JSON
    if (!contentType.includes('text/event-stream') || !res.body) {
      const json = await res.json();
      if (json?.success === false) {
        throw new ApiError(json?.message || json?.error || 'Chief of Staff request failed.', {
          statusCode: res.status,
          payload: json,
        });
      }
      return json;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalPayload: { success: boolean; thread: HacosCosThread; messages: HacosCosMessage[] } | null = null;
    let streamError: ApiError | null = null;

    const processEventBlock = (block: string) => {
      const trimmed = block.trim();
      if (!trimmed) return;
      // Handle rare case where PHP emitted a JSON error directly after SSE headers
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const obj = JSON.parse(trimmed);
          if (obj && obj.success === false) {
            streamError = new ApiError(obj.message || obj.error || 'Chief of Staff request failed.', {
              payload: obj,
            });
          } else if (obj && obj.messages) {
            finalPayload = obj;
          }
          return;
        } catch {
          // continue parsing as SSE
        }
      }
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of trimmed.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const dataStr = dataLines.join('\n');
      let parsed: any = null;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        return;
      }
      if (eventName === 'status') {
        handlers.onStatus?.(parsed?.message || 'Processing...', parsed?.stage, parsed?.status);
      } else if (eventName === 'delta') {
        if (typeof parsed?.chunk === 'string') {
          handlers.onDelta?.(parsed.chunk, parsed?.message_id);
        }
      } else if (eventName === 'done') {
        finalPayload = parsed;
      } else if (eventName === 'error') {
        streamError = new ApiError(parsed?.message || parsed?.error || 'Streaming failed.', {
          payload: parsed,
        });
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          processEventBlock(chunk);
        }
      }
      if (buffer.trim()) {
        processEventBlock(buffer);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      throw new ApiError(err?.message || 'Connection interrupted during streaming.', {
        isNetworkError: true,
      });
    }

    if (streamError) {
      throw streamError;
    }
    if (!finalPayload) {
      throw new ApiError('Stream closed before a complete Chief of Staff response was confirmed.');
    }
    return finalPayload;
  },

  uploadCosAttachments(
    threadId: string,
    files: File[],
    language = 'auto',
    onProgress?: (percent: number) => void
  ): Promise<{
    success: boolean;
    attachments: HacosCosAttachment[];
    errors: Array<{ filename: string; error: string }>;
  }> {
    return new Promise((resolve, reject) => {
      const token = getStoredToken();
      const formData = new FormData();
      formData.append('language', language);
      files.forEach(file => formData.append('files[]', file, file.name));

      const xhr = new XMLHttpRequest();
      xhr.open(
        'POST',
        `/api/v1/hacos/command-centre/threads/${encodeURIComponent(threadId)}/attachments`,
        true
      );
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      xhr.setRequestHeader('X-Country-Scope', 'NG');
      if (token && token !== 'undefined' && token !== 'null') {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      xhr.upload.onprogress = event => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };

      xhr.onload = () => {
        let parsed: any = null;
        try {
          parsed = JSON.parse(xhr.responseText || '{}');
        } catch {
          reject(
            new ApiError('Unexpected server response during file upload.', {
              statusCode: xhr.status,
            })
          );
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300 || parsed?.success === false) {
          reject(
            new ApiError(
              parsed?.message || parsed?.error || `Upload failed with HTTP ${xhr.status}`,
              { statusCode: xhr.status, payload: parsed }
            )
          );
          return;
        }
        resolve({
          success: true,
          attachments: parsed?.attachments || [],
          errors: parsed?.errors || [],
        });
      };

      xhr.onerror = () => {
        reject(new ApiError('Network error occurred during file upload.', { isNetworkError: true }));
      };

      xhr.onabort = () => {
        reject(new ApiError('File upload was cancelled.'));
      };

      xhr.send(formData);
    });
  },

  deleteCosAttachment(attachmentId: string): Promise<{ success: boolean; deleted: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/command-centre/attachments/${encodeURIComponent(attachmentId)}`, {
      method: 'DELETE',
    });
  },

  async downloadCosAttachmentBlob(attachmentId: string, fallbackName = 'attachment'): Promise<{ blob: Blob; filename: string }> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
      'X-Country-Scope': 'NG',
    };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(
      `/api/v1/hacos/command-centre/attachments/${encodeURIComponent(attachmentId)}/download`,
      { method: 'GET', headers, credentials: 'same-origin' }
    );
    if (!res.ok) {
      let msg = `Download failed with HTTP ${res.status}`;
      try {
        const j = await res.json();
        msg = j?.message || j?.error || msg;
      } catch {
        // ignore
      }
      throw new ApiError(msg, { statusCode: res.status });
    }
    const disp = res.headers.get('content-disposition') || '';
    const m = disp.match(/filename="?([^";]+)"?/i);
    const filename = m ? m[1] : fallbackName;
    const blob = await res.blob();
    return { blob, filename };
  },

  previewCosLink(
    threadId: string,
    url: string
  ): Promise<HacosCosLinkPreview & { success?: boolean }> {
    return hacosRequest(`/api/v1/hacos/command-centre/threads/${encodeURIComponent(threadId)}/link-preview`, {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  async transcribeCosAudio(
    threadId: string,
    file: File | Blob,
    language = 'auto',
    filename = 'voice-note.webm'
  ): Promise<{
    ok: boolean;
    code?: string;
    transcript?: string;
    message?: string;
    provider_used?: string;
    language_requested?: string;
  }> {
    const token = getStoredToken();
    const formData = new FormData();
    formData.append('language', language);
    formData.append('file', file, file instanceof File ? file.name : filename);
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
      'X-Country-Scope': 'NG',
    };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(
      `/api/v1/hacos/command-centre/threads/${encodeURIComponent(threadId)}/transcribe`,
      { method: 'POST', headers, body: formData, credentials: 'same-origin' }
    );
    let parsed: any = null;
    try {
      parsed = await res.json();
    } catch {
      return { ok: false, code: 'INVALID_RESPONSE', message: `Unexpected HTTP ${res.status} response from server transcription endpoint.` };
    }
    if (!res.ok || parsed?.success === false || parsed?.ok === false) {
      return {
        ok: false,
        code: parsed?.error_code || parsed?.code || 'STT_UNAVAILABLE',
        language_requested: parsed?.details?.language_requested || parsed?.language_requested || language,
        message: parsed?.details?.message || parsed?.message || parsed?.error || 'Server-side speech-to-text is currently unavailable.',
      };
    }
    return {
      ok: true,
      transcript: parsed?.transcript || '',
      provider_used: parsed?.provider_used,
      language_requested: parsed?.language_requested || language,
    };
  },

  generateExecutiveBrief(payload: {
    period_type: 'daily' | 'weekly' | 'monthly' | 'ad_hoc';
    period_label?: string;
    country_code?: string;
    department_scope?: string;
  }): Promise<{ success: boolean; brief: HacosExecutiveBrief }> {
    return hacosRequest('/api/v1/hacos/command-centre/briefs/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitDepartmentReport(payload: {
    department_code: string;
    period_type: 'daily' | 'weekly' | 'monthly';
    period_label?: string;
    country_code?: string;
    risk_status: 'green' | 'amber' | 'red';
    summary: string;
    kpi_highlights?: string[];
    blockers?: string[];
  }): Promise<{ success: boolean; report: HacosDepartmentReport }> {
    return hacosRequest('/api/v1/hacos/command-centre/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createDepartmentTask(payload: {
    title: string;
    description?: string;
    department_code: string;
    country_code?: string;
    priority: 'low' | 'medium' | 'high' | 'critical';
    due_at?: string;
    approval_id?: string;
  }): Promise<{ success: boolean; task: HacosDepartmentTask }> {
    return hacosRequest('/api/v1/hacos/command-centre/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDepartmentTaskStatus(
    taskId: string,
    payload: { status: HacosDepartmentTask['status']; resolution_notes?: string }
  ): Promise<{ success: boolean; task: HacosDepartmentTask }> {
    return hacosRequest(`/api/v1/hacos/command-centre/tasks/${encodeURIComponent(taskId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  escalateDepartmentTask(
    taskId: string,
    payload: { escalation_reason: string; severity?: 'warning' | 'high' | 'critical' }
  ): Promise<{ success: boolean; task: HacosDepartmentTask; alert: HacosExecutiveAlert }> {
    return hacosRequest(`/api/v1/hacos/command-centre/tasks/${encodeURIComponent(taskId)}/escalate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  recordExecutiveDecision(payload: {
    title: string;
    decision_summary: string;
    department_code: string;
    country_code?: string;
    risk_level: 'low' | 'medium' | 'high' | 'critical';
    status: 'proposed' | 'awaiting_approval' | 'approved' | 'rejected' | 'executed';
    approval_id?: string;
    expected_action_type?: string;
    payload_snapshot?: Record<string, unknown>;
  }): Promise<{ success: boolean; decision: HacosExecutiveDecision }> {
    return hacosRequest('/api/v1/hacos/command-centre/decisions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  acknowledgeExecutiveAlert(
    alertId: string,
    payload: { status: 'acknowledged' | 'resolved' }
  ): Promise<{ success: boolean; alert: HacosExecutiveAlert }> {
    return hacosRequest(`/api/v1/hacos/command-centre/alerts/${encodeURIComponent(alertId)}/ack`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE J — CENTRAL TASK & PROJECT ENGINE ----
  getProjectsOverview(filters?: {
    q?: string;
    department_code?: string;
    status?: string;
    priority?: string;
    project_id?: string;
    include_archived?: boolean;
  }): Promise<HacosTasksProjectsOverviewResponse> {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.department_code && filters.department_code !== 'all') params.set('department_code', filters.department_code);
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters?.priority && filters.priority !== 'all') params.set('priority', filters.priority);
    if (filters?.project_id && filters.project_id !== 'all') params.set('project_id', filters.project_id);
    if (filters?.include_archived) params.set('include_archived', '1');
    const qs = params.toString();
    return hacosRequest<HacosTasksProjectsOverviewResponse>(`/api/v1/hacos/projects/overview${qs ? `?${qs}` : ''}`);
  },

  getProjectDetail(projectId: string): Promise<import('../../types/hacos').HacosProjectDetailResponse> {
    return hacosRequest(`/api/v1/hacos/projects/${encodeURIComponent(projectId)}`);
  },

  createProject(payload: {
    title: string;
    objective?: string;
    scope?: string;
    department_code: string;
    country_code?: string;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    owner_user_id?: string;
    target_date?: string;
    budget_usd?: number;
    resource_allocation?: string;
    status?: 'draft' | 'active' | 'blocked';
    idempotency_key?: string;
  }): Promise<{ success: boolean; project: HacosProject }> {
    return hacosRequest('/api/v1/hacos/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateProject(
    projectId: string,
    payload: Partial<{
      title: string;
      objective: string;
      scope: string;
      department_code: string;
      priority: 'low' | 'medium' | 'high' | 'critical';
      owner_user_id: string;
      target_date: string | null;
      budget_usd: number;
      resource_allocation: string;
      status: HacosProject['status'];
    }>
  ): Promise<{ success: boolean; project: HacosProject }> {
    return hacosRequest(`/api/v1/hacos/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  archiveProject(projectId: string): Promise<{ success: boolean; project: HacosProject }> {
    return hacosRequest(`/api/v1/hacos/projects/${encodeURIComponent(projectId)}/archive`, {
      method: 'POST',
    });
  },

  closeProject(
    projectId: string,
    payload: { closure_notes?: string; closure_approval_id?: string } = {}
  ): Promise<{ success: boolean; project: HacosProject }> {
    return hacosRequest(`/api/v1/hacos/projects/${encodeURIComponent(projectId)}/close`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  addProjectMilestone(
    projectId: string,
    payload: { title: string; description?: string; deliverable_notes?: string; due_date?: string; display_order?: number }
  ): Promise<{ success: boolean; milestone: import('../../types/hacos').HacosProjectMilestone }> {
    return hacosRequest(`/api/v1/hacos/projects/${encodeURIComponent(projectId)}/milestones`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateProjectMilestone(
    milestoneId: string,
    payload: Partial<{
      title: string;
      description: string;
      deliverable_notes: string;
      due_date: string | null;
      status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
    }>
  ): Promise<{ success: boolean; milestone: import('../../types/hacos').HacosProjectMilestone }> {
    return hacosRequest(`/api/v1/hacos/project-milestones/${encodeURIComponent(milestoneId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteProjectMilestone(milestoneId: string): Promise<{ success: boolean; deleted: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/project-milestones/${encodeURIComponent(milestoneId)}`, {
      method: 'DELETE',
    });
  },

  addProjectDependency(
    projectId: string,
    payload: { depends_on_project_id: string; dependency_type?: 'finish_to_start' | 'approval_gate' }
  ): Promise<{ success: boolean; dependency: import('../../types/hacos').HacosProjectDependency }> {
    return hacosRequest(`/api/v1/hacos/projects/${encodeURIComponent(projectId)}/dependencies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  removeProjectDependency(depId: string): Promise<{ success: boolean; deleted: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/project-dependencies/${encodeURIComponent(depId)}`, {
      method: 'DELETE',
    });
  },

  getTaskDetail(taskId: string): Promise<import('../../types/hacos').HacosTaskDetailResponse> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}`);
  },

  createProjectTask(payload: {
    project_id?: string | null;
    milestone_id?: string | null;
    title: string;
    description?: string;
    acceptance_criteria?: string;
    department_code: string;
    country_code?: string;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    assignee_type?: 'human' | 'ai_employee' | 'unassigned';
    assignee_user_id?: string | null;
    assignee_ai_employee_id?: string | null;
    requires_approval?: boolean;
    due_at?: string;
    idempotency_key?: string;
  }): Promise<{ success: boolean; task: HacosProjectTask }> {
    return hacosRequest('/api/v1/hacos/project-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateProjectTask(
    taskId: string,
    payload: Partial<{
      title: string;
      description: string;
      acceptance_criteria: string;
      department_code: string;
      project_id: string | null;
      milestone_id: string | null;
      priority: 'low' | 'medium' | 'high' | 'critical';
      requires_approval: boolean;
      due_at: string | null;
      deliverable_summary: string;
      evidence_summary: string;
    }>
  ): Promise<{ success: boolean; task: HacosProjectTask }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  archiveProjectTask(taskId: string): Promise<{ success: boolean; task: HacosProjectTask }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/archive`, {
      method: 'POST',
    });
  },

  assignProjectTask(
    taskId: string,
    payload: {
      assignee_type: 'human' | 'ai_employee' | 'unassigned';
      assignee_user_id?: string | null;
      assignee_ai_employee_id?: string | null;
    }
  ): Promise<{ success: boolean; task: HacosProjectTask }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/assign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  addTaskDependency(
    taskId: string,
    payload: { depends_on_task_id: string; dependency_type?: 'finish_to_start' | 'approval_gate' }
  ): Promise<{ success: boolean; dependency: HacosTaskDependency }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/dependencies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  removeTaskDependency(taskId: string, depId: string): Promise<{ success: boolean; deleted: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/dependencies/${encodeURIComponent(depId)}`, {
      method: 'DELETE',
    });
  },

  transitionProjectTaskStatus(
    taskId: string,
    payload: {
      status: HacosProjectTask['status'];
      deliverable_summary?: string;
      evidence_summary?: string;
      verification_notes?: string;
      rejection_reason?: string;
    }
  ): Promise<{ success: boolean; task: HacosProjectTask }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  executeProjectTaskAiRun(
    taskId: string,
    payload: { ai_employee_id?: string | null; idempotency_key?: string; prompt?: string; instructions?: string } = {}
  ): Promise<{
    success: boolean;
    run_id: string;
    task_id: string;
    status: string;
    task_status?: string;
    provider_id?: string | null;
    model_id?: string | null;
    model_name?: string | null;
    request_id?: string | null;
    input_tokens?: number;
    output_tokens?: number;
    tokens_used?: number;
    estimated_cost_usd?: number;
    actual_cost_usd?: number | null;
    cost_basis?: string;
    latency_ms?: number;
    idempotent_replay?: boolean;
    output_summary: string;
    citations: Array<{ doc_code?: string; title?: string; citation?: string }>;
  }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/execute`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  orchestrateProjectTasks(
    payload: { department_code?: string; limit?: number } = {}
  ): Promise<{
    success: boolean;
    task_orchestration_enabled: boolean;
    unblocked_tasks: Array<{ id: string; task_code: string; department_code: string; status: string }>;
    ready_for_dispatch: Array<{ id: string; task_code: string; department_code: string; ai_employee_id: string }>;
    halted_by_guardrails: Array<{ id: string; task_code: string; reason: string }>;
  }> {
    return hacosRequest('/api/v1/hacos/project-tasks/orchestrate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProjectTaskComments(taskId: string): Promise<{ success: boolean; comments: import('../../types/hacos').HacosTaskComment[] }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/comments`);
  },

  addProjectTaskComment(
    taskId: string,
    payload: { comment_text: string }
  ): Promise<{ success: boolean; comment: import('../../types/hacos').HacosTaskComment }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listProjectTaskAttachments(taskId: string): Promise<{ success: boolean; attachments: import('../../types/hacos').HacosTaskAttachment[] }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/attachments`);
  },

  addProjectTaskAttachment(
    taskId: string,
    payload: {
      file_name: string;
      artifact_type?: import('../../types/hacos').HacosTaskAttachment['artifact_type'];
      storage_ref: string;
      sha256_checksum?: string;
    }
  ): Promise<{ success: boolean; attachment: import('../../types/hacos').HacosTaskAttachment }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/attachments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteProjectTaskAttachment(taskId: string, attId: string): Promise<{ success: boolean; deleted: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/project-tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(attId)}`, {
      method: 'DELETE',
    });
  },

  // ---- PHASE K — DEPARTMENT WORKFLOWS & 40 CANONICAL POSITION TEMPLATES ----
  getWorkflowsOverview(opts?: { include_inactive?: boolean; include_archived?: boolean }): Promise<HacosDepartmentWorkflowsOverviewResponse> {
    const params = new URLSearchParams();
    if (opts?.include_inactive !== undefined) params.set('include_inactive', opts.include_inactive ? '1' : '0');
    if (opts?.include_archived !== undefined) params.set('include_archived', opts.include_archived ? '1' : '0');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return hacosRequest<HacosDepartmentWorkflowsOverviewResponse>(`/api/v1/hacos/workflows/overview${qs}`);
  },

  getPositionTemplates(department?: string, includeInactive = true): Promise<{ success: boolean; position_templates: HacosPositionTemplate[] }> {
    const params = new URLSearchParams();
    if (department) params.set('department', department);
    params.set('include_inactive', includeInactive ? '1' : '0');
    return hacosRequest(`/api/v1/hacos/position-templates?${params.toString()}`);
  },

  togglePositionTemplateStatus(
    templateCode: string,
    isActive: boolean
  ): Promise<{ success: boolean; position_template: HacosPositionTemplate }> {
    return hacosRequest(`/api/v1/hacos/position-templates/${encodeURIComponent(templateCode)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    });
  },

  instantiatePositionTemplate(
    templateCode: string,
    payload: { title?: string; country_code?: string; allow_multiple?: boolean } = {}
  ): Promise<{
    success: boolean;
    position_id: string;
    position_code: string;
    template_code: string;
    department_code: string;
    reports_to_position_id?: string | null;
  }> {
    return hacosRequest(`/api/v1/hacos/position-templates/${encodeURIComponent(templateCode)}/instantiate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createDepartmentWorkflow(payload: {
    department_code: string;
    country_code?: string;
    name: string;
    description?: string;
    objective?: string;
    trigger_type?: string;
    sla_hours?: number;
    status?: 'draft' | 'active' | 'paused';
    steps?: Array<{
      step_title: string;
      description?: string;
      owner_template_code?: string | null;
      actor_type?: 'human' | 'ai_employee' | 'human_approval';
      requires_approval?: boolean;
      approval_tier?: number;
      instructions?: string;
      expected_inputs?: string[];
      expected_outputs?: string[];
      sla_hours?: number | null;
      retry_limit?: number;
    }>;
  }): Promise<{ success: boolean; workflow: HacosDepartmentWorkflow }> {
    return hacosRequest('/api/v1/hacos/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDepartmentWorkflow(
    workflowId: string,
    payload: {
      name?: string;
      description?: string;
      objective?: string;
      trigger_type?: string;
      sla_hours?: number;
      steps?: Array<{
        step_title: string;
        description?: string;
        owner_template_code?: string | null;
        actor_type?: 'human' | 'ai_employee' | 'human_approval';
        requires_approval?: boolean;
        approval_tier?: number;
        instructions?: string;
        expected_inputs?: string[];
        expected_outputs?: string[];
        sla_hours?: number | null;
        retry_limit?: number;
      }>;
    }
  ): Promise<{ success: boolean; workflow: HacosDepartmentWorkflow }> {
    return hacosRequest(`/api/v1/hacos/workflows/${encodeURIComponent(workflowId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  setDepartmentWorkflowStatus(
    workflowId: string,
    status: 'draft' | 'active' | 'paused' | 'archived'
  ): Promise<{ success: boolean; workflow: HacosDepartmentWorkflow }> {
    return hacosRequest(`/api/v1/hacos/workflows/${encodeURIComponent(workflowId)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
  },

  versionDepartmentWorkflow(
    workflowId: string,
    payload: {
      name?: string;
      description?: string;
      objective?: string;
      sla_hours?: number;
      steps?: Array<{
        step_title: string;
        owner_template_code?: string | null;
        actor_type?: 'human' | 'ai_employee' | 'human_approval';
        requires_approval?: boolean;
        approval_tier?: number;
        instructions?: string;
        sla_hours?: number | null;
        retry_limit?: number;
      }>;
    } = {}
  ): Promise<{ success: boolean; workflow: HacosDepartmentWorkflow }> {
    return hacosRequest(`/api/v1/hacos/workflows/${encodeURIComponent(workflowId)}/version`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  startWorkflowRun(
    workflowId: string,
    payload: { context?: Record<string, unknown>; create_linked_task?: boolean } = {}
  ): Promise<{ success: boolean; run: HacosDepartmentWorkflowRun }> {
    return hacosRequest(`/api/v1/hacos/workflows/${encodeURIComponent(workflowId)}/runs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getWorkflowRun(runId: string): Promise<{ success: boolean; run: HacosDepartmentWorkflowRun }> {
    return hacosRequest(`/api/v1/hacos/workflow-runs/${encodeURIComponent(runId)}`);
  },

  advanceWorkflowRun(runId: string, payload: { output_summary?: string } = {}): Promise<{ success: boolean; run: HacosDepartmentWorkflowRun }> {
    return hacosRequest(`/api/v1/hacos/workflow-runs/${encodeURIComponent(runId)}/advance`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  failWorkflowRun(runId: string, payload: { error_message: string }): Promise<{ success: boolean; run: HacosDepartmentWorkflowRun }> {
    return hacosRequest(`/api/v1/hacos/workflow-runs/${encodeURIComponent(runId)}/fail`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  retryWorkflowRun(runId: string): Promise<{ success: boolean; run: HacosDepartmentWorkflowRun }> {
    return hacosRequest(`/api/v1/hacos/workflow-runs/${encodeURIComponent(runId)}/retry`, {
      method: 'POST',
    });
  },

  cancelWorkflowRun(runId: string, payload: { reason?: string } = {}): Promise<{ success: boolean; run: HacosDepartmentWorkflowRun }> {
    return hacosRequest(`/api/v1/hacos/workflow-runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE L — READ-ONLY BUSINESS INTEGRATION ADAPTERS ----
  getIntegrationsOverview(): Promise<HacosIntegrationsOverviewResponse> {
    return hacosRequest<HacosIntegrationsOverviewResponse>('/api/v1/hacos/integrations/overview');
  },

  toggleIntegrationAdapter(
    adapterKey: string,
    payload: { is_enabled: boolean }
  ): Promise<{ success: boolean; adapter: HacosBusinessIntegrationAdapter }> {
    return hacosRequest(`/api/v1/hacos/integrations/adapters/${encodeURIComponent(adapterKey)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  captureIntegrationSnapshot(adapterKey: string): Promise<{ success: boolean; snapshot: HacosBusinessIntegrationSnapshot }> {
    return hacosRequest(`/api/v1/hacos/integrations/adapters/${encodeURIComponent(adapterKey)}/snapshot`, {
      method: 'POST',
    });
  },

  proposeBusinessAction(payload: {
    adapter_key: string;
    action_type: string;
    rationale: string;
    target_ref?: string | null;
    approval_tier?: number;
    proposed_payload?: Record<string, unknown>;
  }): Promise<{ success: boolean; proposal: HacosBusinessActionProposal }> {
    return hacosRequest('/api/v1/hacos/integrations/proposals', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE M — CUSTOMER SERVICE INTELLIGENCE ----
  getCustomerServiceOverview(opts?: { search?: string; status?: string }): Promise<HacosCustomerServiceOverviewResponse> {
    const params = new URLSearchParams();
    if (opts?.search) params.set('search', opts.search);
    if (opts?.status) params.set('status', opts.status);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return hacosRequest<HacosCustomerServiceOverviewResponse>(`/api/v1/hacos/customer-service/overview${qs}`);
  },

  getCsTicketContext(ticketId: string, revealPii = false): Promise<import('../../types/hacos').HacosCsTicketContextResponse> {
    const qs = revealPii ? '?reveal_pii=1' : '';
    return hacosRequest(`/api/v1/hacos/customer-service/tickets/${encodeURIComponent(ticketId)}/context${qs}`);
  },

  triageCustomerTicket(payload: {
    ticket_id: string;
    subject?: string;
    message?: string;
    requested_action?: string;
  }): Promise<{ success: boolean; analysis: HacosCsTicketAnalysis }> {
    return hacosRequest('/api/v1/hacos/customer-service/triage', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createCsReplyDraft(payload: {
    ticket_id: string;
    subject?: string;
    guidance?: string;
    draft_text?: string;
  }): Promise<{ success: boolean; reply_draft: HacosCsReplyDraft }> {
    return hacosRequest('/api/v1/hacos/customer-service/drafts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  editCsReplyDraft(
    draftId: string,
    payload: { draft_text: string; resubmit?: boolean; review_notes?: string }
  ): Promise<{ success: boolean; reply_draft: HacosCsReplyDraft }> {
    return hacosRequest(`/api/v1/hacos/customer-service/drafts/${encodeURIComponent(draftId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  approveCsReplyDraft(
    draftId: string,
    payload: { decision: 'approve' | 'reject'; edited_text?: string; review_notes?: string }
  ): Promise<{ success: boolean; reply_draft: HacosCsReplyDraft }> {
    return hacosRequest(`/api/v1/hacos/customer-service/drafts/${encodeURIComponent(draftId)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  escalateCsTicket(payload: {
    ticket_id: string;
    target_department_code: string;
    severity?: 'medium' | 'high' | 'critical';
    reason: string;
    evidence_summary?: string;
  }): Promise<{ success: boolean; escalation: HacosCsEscalation }> {
    return hacosRequest('/api/v1/hacos/customer-service/escalations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCsEscalation(
    escalationId: string,
    payload: { status: 'open' | 'acknowledged' | 'resolved'; resolution_notes?: string; assigned_to_user_id?: string }
  ): Promise<{ success: boolean; escalation: HacosCsEscalation }> {
    return hacosRequest(`/api/v1/hacos/customer-service/escalations/${encodeURIComponent(escalationId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE N — FINANCE & RECONCILIATION GOVERNANCE ----
  getFinanceOverview(countryCode?: string): Promise<HacosFinanceOverviewResponse> {
    const qs = countryCode ? `?country_code=${encodeURIComponent(countryCode)}` : '';
    return hacosRequest<HacosFinanceOverviewResponse>(`/api/v1/hacos/finance/overview${qs}`);
  },

  runFinanceReconciliation(countryCode?: string): Promise<{
    success: boolean;
    non_destructive: boolean;
    recon_run?: import('../../types/hacos').HacosFinanceReconRun | null;
    suite_overview: Record<string, unknown>;
    suite_summary?: import('../../types/hacos').HacosFinanceSuiteSummary;
    newly_recorded_discrepancies: unknown[];
    updated_discrepancies?: unknown[];
  }> {
    const qs = countryCode ? `?country_code=${encodeURIComponent(countryCode)}` : '';
    return hacosRequest(`/api/v1/hacos/finance/reconcile${qs}`, {
      method: 'POST',
    });
  },

  linkFinanceDiscrepancyToTask(discrepancyId: string): Promise<{
    success: boolean;
    discrepancy_id: string;
    linked_task_id: string;
    task_code: string;
    status: string;
  }> {
    return hacosRequest(`/api/v1/hacos/finance/discrepancies/${encodeURIComponent(discrepancyId)}/link-task`, {
      method: 'POST',
    });
  },

  createFinanceCorrectionProposal(payload: {
    discrepancy_id?: string | null;
    adjustment_type: string;
    account_code: string;
    amount_ngn: number;
    rationale: string;
    country_code?: string;
  }): Promise<{ success: boolean; proposal: HacosFinanceCorrectionProposal }> {
    return hacosRequest('/api/v1/hacos/finance/proposals', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  generateFinanceAuditBrief(payload: { period_label?: string; country_code?: string } = {}): Promise<{
    success: boolean;
    brief: HacosFinanceAuditBrief;
  }> {
    return hacosRequest('/api/v1/hacos/finance/briefs/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE P — OUTBOUND PROVIDER INTEGRATIONS ----
  getOutboundIntegrationsOverview(): Promise<HacosOutboundOverviewResponse> {
    return hacosRequest<HacosOutboundOverviewResponse>('/api/v1/hacos/integrations/outbound/overview');
  },

  saveOutboundProvider(
    payload: Partial<HacosOutboundProvider> & {
      provider_key?: string;
      display_name?: string;
      base_url?: string;
      credentials?: Record<string, string>;
      approval_id?: string;
      rationale?: string;
    },
    providerKey?: string
  ): Promise<{
    success: boolean;
    approval_required?: boolean;
    provider?: HacosOutboundProvider;
    proposal?: HacosOutboundProviderProposal;
    approval?: Record<string, unknown>;
  }> {
    const url = providerKey
      ? `/api/v1/hacos/integrations/outbound/providers/${encodeURIComponent(providerKey)}`
      : '/api/v1/hacos/integrations/outbound/providers';
    return hacosRequest(url, {
      method: providerKey ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  rotateOutboundCredentials(
    providerKey: string,
    payload: { credentials?: Record<string, string>; api_key?: string; secret_key?: string; public_key?: string }
  ): Promise<{ success: boolean; provider: HacosOutboundProvider }> {
    return hacosRequest(`/api/v1/hacos/integrations/outbound/providers/${encodeURIComponent(providerKey)}/credentials/rotate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeOutboundCredentials(
    providerKey: string,
    payload: { reason?: string } = {}
  ): Promise<{ success: boolean; provider: HacosOutboundProvider }> {
    return hacosRequest(`/api/v1/hacos/integrations/outbound/providers/${encodeURIComponent(providerKey)}/credentials/revoke`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  testOutboundProviderHealth(providerKey: string): Promise<{
    success: boolean;
    provider: HacosOutboundProvider;
    health_result: {
      ok: boolean;
      health_status: string;
      execution_mode: string;
      latency_ms: number;
      http_status: number | null;
      message: string;
      normalized_error_code: string | null;
    };
  }> {
    return hacosRequest(`/api/v1/hacos/integrations/outbound/providers/${encodeURIComponent(providerKey)}/health-test`, {
      method: 'POST',
    });
  },

  resetOutboundCircuit(providerKey: string): Promise<{ success: boolean; provider: HacosOutboundProvider }> {
    return hacosRequest(`/api/v1/hacos/integrations/outbound/providers/${encodeURIComponent(providerKey)}/circuit-reset`, {
      method: 'POST',
    });
  },

  saveOutboundRoute(payload: {
    business_service_key: string;
    provider_key: string;
    linked_adapter_key?: string;
    country_code?: string;
    priority_order?: number;
    is_primary?: boolean;
    is_enabled?: boolean;
    failover_enabled?: boolean;
  }): Promise<{ success: boolean; route: HacosServiceProviderRoute }> {
    return hacosRequest('/api/v1/hacos/integrations/outbound/routes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  executeOutbound(payload: {
    business_service_key: string;
    operation: string;
    country_code?: string;
    mode?: 'sandbox_test' | 'dry_run' | 'live';
    idempotency_key?: string;
    simulate_error?: string;
    simulate_provider_failures?: Record<string, string>;
    payload?: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return hacosRequest('/api/v1/hacos/integrations/outbound/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE Q — PUBLIC API GATEWAY ADMIN ----
  getPublicGatewayOverview(): Promise<import('../../types/hacos').HacosPublicGatewayOverviewResponse> {
    return hacosRequest('/api/v1/hacos/public-gateway/overview');
  },

  savePublicApiApp(
    payload: {
      api_account_id?: string;
      app_name?: string;
      description?: string;
      environment?: 'sandbox' | 'production';
      allowed_scopes?: string[];
      ip_allowlist?: string[];
      webhook_url?: string;
      max_payload_bytes?: number;
      status?: 'pending_approval' | 'active' | 'suspended' | 'revoked';
      approval_id?: string;
    },
    appId?: string
  ): Promise<{ success: boolean; app: import('../../types/hacos').HacosPublicApiApp }> {
    const url = appId
      ? `/api/v1/hacos/public-gateway/apps/${encodeURIComponent(appId)}`
      : '/api/v1/hacos/public-gateway/apps';
    return hacosRequest(url, {
      method: appId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  updatePublicApiEndpoint(
    endpointKey: string,
    payload: {
      is_enabled?: boolean;
      production_supported?: boolean;
      rate_limit_rpm?: number;
      max_payload_bytes?: number;
    }
  ): Promise<{ success: boolean; endpoint: import('../../types/hacos').HacosPublicApiEndpoint }> {
    return hacosRequest(`/api/v1/hacos/public-gateway/endpoints/${encodeURIComponent(endpointKey)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  issueOrRotatePublicApiKey(
    accountId: string,
    payload: {
      app_id?: string;
      environment?: 'sandbox' | 'production';
      key_label?: string;
      scopes?: string[];
      ip_allowlist?: string[];
      allowed_service_codes?: string[];
      rpm_limit_override?: number;
      expires_at?: string;
      rotate_from_key_id?: string;
    }
  ): Promise<{
    success: boolean;
    api_key: HacosCustomerApiKey & { app_id?: string | null; environment?: string; scopes?: string[] | null; ip_allowlist?: string[] | null; rotated_from_key_id?: string | null };
    plaintext_key_once: string;
    one_time_secret_warning: string;
  }> {
    return hacosRequest(`/api/v1/hacos/public-gateway/api-accounts/${encodeURIComponent(accountId)}/keys`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listPublicGatewayRequests(params: {
    page?: number;
    limit?: number;
    q?: string;
    status?: string;
    environment?: string;
    billing_mode?: string;
    endpoint_key?: string;
    http_method?: string;
    error_code?: string;
    date_from?: string;
    date_to?: string;
  } = {}): Promise<{
    success: boolean;
    requests: Array<Record<string, any>>;
    pagination: { page: number; limit: number; total: number; total_pages: number };
  }> {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') sp.set(k, String(v));
    });
    const qs = sp.toString();
    return hacosRequest(`/api/v1/hacos/public-gateway/requests${qs ? `?${qs}` : ''}`);
  },

  getPublicGatewayRequestDetail(idOrRequestId: string): Promise<{
    success: boolean;
    request: Record<string, any>;
    wallet_transaction: Record<string, any> | null;
    webhook_deliveries: Array<Record<string, any>>;
  }> {
    return hacosRequest(`/api/v1/hacos/public-gateway/requests/${encodeURIComponent(idOrRequestId)}`);
  },

  listPublicGatewayWebhooks(params: {
    q?: string;
    status?: string;
    environment?: string;
    event_type?: string;
  } = {}): Promise<{
    success: boolean;
    webhooks: Array<Record<string, any>>;
    deliveries: Array<Record<string, any>>;
  }> {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') sp.set(k, String(v));
    });
    const qs = sp.toString();
    return hacosRequest(`/api/v1/hacos/public-gateway/webhooks${qs ? `?${qs}` : ''}`);
  },

  retryPublicGatewayWebhookDelivery(deliveryId: string): Promise<any> {
    return hacosRequest(`/api/v1/hacos/public-gateway/webhook-deliveries/${encodeURIComponent(deliveryId)}/retry`, {
      method: 'POST',
    });
  },

  processDuePublicGatewayWebhookRetries(): Promise<{ success: boolean; processed: number; delivered: number; failed: number }> {
    return hacosRequest('/api/v1/hacos/public-gateway/webhook-deliveries/process-retries', {
      method: 'POST',
    });
  },

  clearPublicGatewayAbuseCounter(counterId: string): Promise<{ success: boolean; cleared: boolean; id: string }> {
    return hacosRequest(`/api/v1/hacos/public-gateway/abuse-counters/${encodeURIComponent(counterId)}`, {
      method: 'DELETE',
    });
  },

  // ---- PHASE 5A + PHASE 5 ADDITION — AI API OPS & DEVELOPER PRICING ----
  getApiOpsOverview(): Promise<any> {
    return hacosRequest('/api/v1/hacos/api-ops/overview');
  },

  runApiOpsScan(): Promise<any> {
    return hacosRequest('/api/v1/hacos/api-ops/scan', { method: 'POST' });
  },

  getApiOpsIncident(id: string): Promise<{ success: boolean; incident: any }> {
    return hacosRequest(`/api/v1/hacos/api-ops/incidents/${encodeURIComponent(id)}`);
  },

  executeApiOpsRepair(
    id: string,
    payload: { approval_id?: string; resolution_summary?: string } = {}
  ): Promise<any> {
    return hacosRequest(`/api/v1/hacos/api-ops/incidents/${encodeURIComponent(id)}/repair`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getDeveloperPricing(domain?: string): Promise<any> {
    const qs = domain ? `?domain=${encodeURIComponent(domain)}` : '';
    return hacosRequest(`/api/v1/hacos/developer-pricing${qs}`);
  },

  updateDeveloperPricing(
    id: string,
    payload: {
      developer_unit_price_ngn?: number;
      developer_fee_ngn?: number;
      status?: string;
      ceo_approved?: boolean;
      notes?: string;
    }
  ): Promise<any> {
    return hacosRequest(`/api/v1/hacos/developer-pricing/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE S — BILLING, USAGE & COMMERCIAL MANAGEMENT ----
  getCommercialBillingOverview(): Promise<import('../../types/hacos').HacosCommercialBillingOverviewResponse> {
    return hacosRequest('/api/v1/hacos/commercial-billing/overview');
  },

  saveCommercialPlan(
    payload: Partial<import('../../types/hacos').HacosCommercialPlan> & {
      plan_code: string;
      plan_name: string;
    },
    planId?: string
  ): Promise<{ success: boolean; plan: import('../../types/hacos').HacosCommercialPlan }> {
    const url = planId
      ? `/api/v1/hacos/commercial-billing/plans/${encodeURIComponent(planId)}`
      : '/api/v1/hacos/commercial-billing/plans';
    return hacosRequest(url, {
      method: planId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  assignCommercialSubscription(payload: {
    api_account_id: string;
    plan_id: string;
    period_key?: string;
    custom_discount_pct?: number;
  }): Promise<{ success: boolean; subscription: import('../../types/hacos').HacosCommercialSubscription }> {
    return hacosRequest('/api/v1/hacos/commercial-billing/subscriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  recordCommercialBillingUsage(payload: {
    api_account_id: string;
    source_request_id: string;
    service_code?: string;
    period_key?: string;
    units_consumed?: number;
    billing_mode: 'sandbox_dry_run' | 'statement_only' | 'live_wallet';
    external_provider_cost_ngn?: number;
    internal_operational_cost_ngn?: number;
    unit_list_price_ngn?: number;
    discount_pct?: number;
  }): Promise<{
    success: boolean;
    usage_record: import('../../types/hacos').HacosBillingUsageRecord;
    idempotent_replay: boolean;
  }> {
    return hacosRequest('/api/v1/hacos/commercial-billing/usage', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  generateCommercialInvoice(payload: {
    api_account_id: string;
    period_key?: string;
  }): Promise<{
    success: boolean;
    invoice: import('../../types/hacos').HacosCommercialInvoice;
    usage_records_linked: number;
  }> {
    return hacosRequest('/api/v1/hacos/commercial-billing/invoices', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE T — REPORTING, SCHEDULES & AUTOMATION ----
  getReportingOverview(): Promise<import('../../types/hacos').HacosReportingOverviewResponse> {
    return hacosRequest('/api/v1/hacos/reporting/overview');
  },

  saveReportDefinition(
    payload: {
      definition_code?: string;
      title: string;
      audience?: string;
      cadence?: string;
      department_code?: string;
      country_code?: string;
      selected_metrics?: string[];
      recipients?: string[];
      status?: 'active' | 'paused' | 'archived';
    },
    defId?: string
  ): Promise<{ success: boolean; definition: import('../../types/hacos').HacosReportDefinition }> {
    const url = defId
      ? `/api/v1/hacos/reporting/definitions/${encodeURIComponent(defId)}`
      : '/api/v1/hacos/reporting/definitions';
    return hacosRequest(url, {
      method: defId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  generateReport(payload: {
    definition_id?: string;
    title?: string;
    report_type?: string;
    audience?: string;
    department_code?: string;
    country_code?: string;
    period_key?: string;
    timezone?: string;
    selected_metrics?: string[];
  }): Promise<{ success: boolean; report: import('../../types/hacos').HacosReportSnapshot }> {
    return hacosRequest('/api/v1/hacos/reporting/reports/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  exportReport(
    reportId: string,
    format: 'csv' | 'pdf' | 'pdf_prepare' | 'json' = 'csv'
  ): Promise<{
    success: boolean;
    report: import('../../types/hacos').HacosReportSnapshot;
    format: string;
    csv_content: string;
    file_size_bytes?: number;
    sha256_hash?: string;
    filename: string;
  }> {
    return hacosRequest(`/api/v1/hacos/reporting/reports/${encodeURIComponent(reportId)}/export?format=${encodeURIComponent(format)}`);
  },

  confirmReportExport(
    reportId: string,
    payload: { format: 'pdf' | 'csv' | 'json'; file_size_bytes: number; sha256_hash?: string }
  ): Promise<{
    success: boolean;
    delivery: import('../../types/hacos').HacosReportDelivery;
    report: import('../../types/hacos').HacosReportSnapshot;
  }> {
    return hacosRequest(`/api/v1/hacos/reporting/reports/${encodeURIComponent(reportId)}/confirm-export`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deliverReportEmail(
    reportId: string,
    payload: { recipient_email: string }
  ): Promise<{
    success: boolean;
    status: 'sent' | 'failed' | 'not_configured' | string;
    delivered: boolean;
    delivery: import('../../types/hacos').HacosReportDelivery;
    report: import('../../types/hacos').HacosReportSnapshot;
  }> {
    return hacosRequest(`/api/v1/hacos/reporting/reports/${encodeURIComponent(reportId)}/deliver-email`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveAutomationSchedule(
    payload: {
      schedule_code?: string;
      name: string;
      schedule_kind?: 'report_generation' | 'workflow_execution';
      target_id: string;
      department_code?: string;
      country_code?: string;
      cadence?: 'daily' | 'weekly' | 'monthly' | 'interval_minutes';
      timezone?: string;
      run_hour?: number;
      run_minute?: number;
      day_of_week?: number | null;
      day_of_month?: number | null;
      interval_minutes?: number | null;
      missed_job_policy?: 'run_once_catchup' | 'skip_to_next';
      status?: 'active' | 'paused' | 'archived';
    },
    scheduleId?: string
  ): Promise<{ success: boolean; schedule: import('../../types/hacos').HacosAutomationSchedule }> {
    const url = scheduleId
      ? `/api/v1/hacos/reporting/schedules/${encodeURIComponent(scheduleId)}`
      : '/api/v1/hacos/reporting/schedules';
    return hacosRequest(url, {
      method: scheduleId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  runAutomationSchedule(
    scheduleId: string,
    payload: { window_key?: string; simulated_utc_now?: string } = {}
  ): Promise<{
    success: boolean;
    duplicate_blocked?: boolean;
    skipped_missed_window?: boolean;
    catchup_recovered?: boolean;
    window_key: string;
    next_run_at_utc?: string;
    run?: import('../../types/hacos').HacosAutomationRun;
    report?: import('../../types/hacos').HacosReportSnapshot | null;
    message?: string;
  }> {
    return hacosRequest(`/api/v1/hacos/reporting/schedules/${encodeURIComponent(scheduleId)}/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveAutomationWorkflow(
    payload: {
      workflow_code?: string;
      name: string;
      department_code?: string;
      trigger_type?: string;
      action_type: string;
      requires_approval?: boolean;
      approval_tier?: number;
      ai_governed?: boolean;
      ai_guardrail_mode?: string;
      retry_max_attempts?: number;
      timeout_seconds?: number;
      budget_cap_usd?: number;
      input_schema?: Record<string, unknown>;
      status?: 'active' | 'paused' | 'archived';
    },
    workflowId?: string
  ): Promise<{ success: boolean; workflow: import('../../types/hacos').HacosAutomationWorkflow }> {
    const url = workflowId
      ? `/api/v1/hacos/reporting/workflows/${encodeURIComponent(workflowId)}`
      : '/api/v1/hacos/reporting/workflows';
    return hacosRequest(url, {
      method: workflowId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  executeAutomationWorkflow(
    workflowId: string,
    payload: {
      input?: Record<string, unknown>;
      approval_id?: string;
      idempotency_key?: string;
      estimated_cost_usd?: number;
      simulate_failure?: boolean;
    } = {}
  ): Promise<{
    success: boolean;
    approval_required?: boolean;
    dead_lettered?: boolean;
    approval?: Record<string, unknown>;
    run?: import('../../types/hacos').HacosAutomationRun;
    dead_letter?: import('../../types/hacos').HacosJobDeadLetter;
  }> {
    return hacosRequest(`/api/v1/hacos/reporting/workflows/${encodeURIComponent(workflowId)}/execute`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  replayDeadLetter(
    dlqId: string,
    payload: { action?: 'replay' | 'discard' | 'resolve'; notes?: string } = {}
  ): Promise<{
    success: boolean;
    dead_letter: import('../../types/hacos').HacosJobDeadLetter;
    replayed_run?: import('../../types/hacos').HacosAutomationRun;
  }> {
    return hacosRequest(`/api/v1/hacos/reporting/dead-letters/${encodeURIComponent(dlqId)}/replay`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE U — SECURITY, PRIVACY & COMPLIANCE HARDENING ----
  getSecurityOverview(): Promise<import('../../types/hacos').HacosSecurityOverviewResponse> {
    return hacosRequest('/api/v1/hacos/security/overview');
  },

  runSecuritySanitizeScan(payload: {
    payload_text: string;
    destination_type?: string;
    source_channel?: string;
    department_code?: string;
  }): Promise<{
    success: boolean;
    scan: {
      destination_type: string;
      source_channel?: string;
      blocked: boolean;
      block_reason_code?: string | null;
      secret_matches_count: number;
      pii_matches_count: number;
      injection_matches: string[];
      redacted_text: string;
    };
    security_event: import('../../types/hacos').HacosSecurityEvent;
  }> {
    return hacosRequest('/api/v1/hacos/security/scan-sanitize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyAuditLedger(): Promise<{
    success: boolean;
    audit_chain_status: import('../../types/hacos').HacosAuditChainStatus;
    evidence_digest_sha256: string;
    generated_at_utc: string;
    read_only: boolean;
  }> {
    return hacosRequest('/api/v1/hacos/security/audit-ledger/verify');
  },

  runAuditSelfTest(): Promise<import('../../types/hacos').HacosSyntheticAuditTestResult> {
    return hacosRequest('/api/v1/hacos/security/audit-ledger/self-test', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  verifySecurityControls(): Promise<import('../../types/hacos').HacosControlTestSuiteResult> {
    return hacosRequest('/api/v1/hacos/security/controls/verify', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  savePrivacyFlow(
    payload: {
      flow_code?: string;
      name: string;
      source_table: string;
      destination_type: string;
      redaction_mode: string;
      ai_vendor_pii_blocked?: boolean;
      retention_days?: number;
      lawful_basis?: string;
      department_code?: string;
    },
    id?: string
  ): Promise<{ success: boolean; privacy_flow: import('../../types/hacos').HacosPrivacyDataFlow }> {
    const url = id
      ? `/api/v1/hacos/security/privacy-flows/${encodeURIComponent(id)}`
      : '/api/v1/hacos/security/privacy-flows';
    return hacosRequest(url, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveComplianceEvidence(
    payload: {
      framework: string;
      control_ref: string;
      title: string;
      evidence_summary: string;
      verification_status?: 'verified' | 'in_review' | 'gap_flagged' | 'expired';
      artifact_ref?: string;
      department_code?: string;
    },
    id?: string
  ): Promise<{ success: boolean; compliance_evidence: import('../../types/hacos').HacosComplianceEvidence }> {
    const url = id
      ? `/api/v1/hacos/security/compliance-evidence/${encodeURIComponent(id)}`
      : '/api/v1/hacos/security/compliance-evidence';
    return hacosRequest(url, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  createAccessReview(payload: {
    target_type: 'human_user' | 'ai_employee' | 'api_account' | 'service_role';
    target_id: string;
    target_label: string;
    decision: 'pending' | 'certified' | 'revoke_recommended' | 'remediate';
    findings_summary: string;
    department_code?: string;
  }): Promise<{ success: boolean; access_review: import('../../types/hacos').HacosAccessReview }> {
    return hacosRequest('/api/v1/hacos/security/access-reviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  exportDsarSubject(payload: {
    subject_user_id?: string;
    subject_email?: string;
    lawful_basis?: string;
    department_code?: string;
  }): Promise<{
    success: boolean;
    retention_request: import('../../types/hacos').HacosRetentionRequest;
    dsar_bundle: Record<string, unknown>;
  }> {
    return hacosRequest('/api/v1/hacos/security/dsar-export', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createRetentionRequest(payload: {
    request_type: 'anonymize' | 'retention_archive' | 'legal_hold';
    subject_user_id: string;
    lawful_basis: string;
    notes?: string;
    department_code?: string;
  }): Promise<{
    success: boolean;
    retention_request: import('../../types/hacos').HacosRetentionRequest;
    approval_id: string;
  }> {
    return hacosRequest('/api/v1/hacos/security/retention-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resolveSecurityEvent(
    id: string,
    payload: { status?: 'mitigated' | 'resolved'; notes?: string } = {}
  ): Promise<{ success: boolean; security_event: import('../../types/hacos').HacosSecurityEvent }> {
    return hacosRequest(`/api/v1/hacos/security/events/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE V — PERFORMANCE, RELIABILITY & RESILIENCE ----
  getResilienceOverview(): Promise<import('../../types/hacos').HacosResilienceOverviewResponse> {
    return hacosRequest('/api/v1/hacos/resilience/overview');
  },

  updateResiliencePolicies(payload: {
    max_concurrent_jobs?: number;
    failure_threshold?: number;
    cooldown_seconds?: number;
    backpressure_queue_limit?: number;
    graceful_degradation_mode?: 'normal' | 'read_only_fallback' | 'shed_non_critical';
  }): Promise<{ success: boolean; policies: import('../../types/hacos').HacosResiliencePolicy }> {
    return hacosRequest('/api/v1/hacos/resilience/policies', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  transitionCircuitBreaker(
    providerId: string,
    payload: { target_state: 'closed' | 'open' | 'half_open'; reason?: string }
  ): Promise<{ success: boolean; circuit_breaker: import('../../types/hacos').HacosCircuitBreakerRow }> {
    return hacosRequest(`/api/v1/hacos/resilience/circuit-breakers/${encodeURIComponent(providerId)}/transition`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runResilienceDrill(payload: {
    drill_type: 'circuit_breaker' | 'backpressure_shed' | 'graceful_degradation' | 'queue_recovery';
    target_component: string;
    requests_total?: number;
    injected_fault_rate?: number;
    notes?: string;
  }): Promise<{ success: boolean; drill: import('../../types/hacos').HacosResilienceDrill }> {
    return hacosRequest('/api/v1/hacos/resilience/drills', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  recordPerformanceBenchmark(payload: {
    workload_name: string;
    concurrency: number;
    total_requests: number;
    success_count: number;
    shed_count?: number;
    p50_ms: number;
    p95_ms: number;
    p99_ms: number;
    throughput_rps: number;
    environment?: 'local' | 'ci' | 'staging';
  }): Promise<{ success: boolean; benchmark: import('../../types/hacos').HacosPerformanceBenchmark }> {
    return hacosRequest('/api/v1/hacos/resilience/benchmarks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE X — PRODUCTION OPERATIONS & CONTINUOUS IMPROVEMENT ----
  getOperationsOverview(): Promise<import('../../types/hacos').HacosOperationsOverviewResponse> {
    return hacosRequest('/api/v1/hacos/operations/overview');
  },

  saveOpsIncident(
    payload: {
      title: string;
      severity: 'sev1' | 'sev2' | 'sev3' | 'sev4';
      status?: 'open' | 'investigating' | 'mitigated' | 'resolved' | 'closed';
      affected_component: string;
      summary: string;
      department_code?: string;
      postmortem_id?: string | null;
    },
    id?: string
  ): Promise<{ success: boolean; incident: import('../../types/hacos').HacosOpsIncident }> {
    return hacosRequest(
      id ? `/api/v1/hacos/operations/incidents/${encodeURIComponent(id)}` : '/api/v1/hacos/operations/incidents',
      {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  createOpsPostmortem(payload: {
    incident_id: string;
    title?: string;
    root_cause_summary: string;
    impact_summary: string;
    action_items?: Array<{ owner?: string; action: string; due_date?: string }>;
  }): Promise<{ success: boolean; postmortem: import('../../types/hacos').HacosOpsPostmortem }> {
    return hacosRequest('/api/v1/hacos/operations/postmortems', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createOpsChange(payload: {
    title: string;
    change_type: 'config' | 'migration' | 'deployment' | 'security_patch' | 'ai_policy';
    target_environment: 'local' | 'staging' | 'production';
    risk_level: 'low' | 'medium' | 'high' | 'critical';
    department_code?: string;
    rollback_plan: string;
    verification_evidence?: string;
  }): Promise<{ success: boolean; change: import('../../types/hacos').HacosOpsChangeRecord }> {
    return hacosRequest('/api/v1/hacos/operations/changes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  transitionOpsChange(
    id: string,
    payload: { action: 'approve' | 'execute' | 'rollback' }
  ): Promise<{ success: boolean; change: import('../../types/hacos').HacosOpsChangeRecord }> {
    return hacosRequest(`/api/v1/hacos/operations/changes/${encodeURIComponent(id)}/transition`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveOpsRelease(payload: {
    version_tag: string;
    target_environment: 'staging' | 'production';
    change_record_id?: string | null;
    department_code?: string;
    test_suite_summary: string;
    tests_passed_count: number;
    tests_failed_count: number;
    rollback_snapshot_ref?: string;
    status?: string;
  }): Promise<{ success: boolean; release: import('../../types/hacos').HacosOpsReleaseRecord }> {
    return hacosRequest('/api/v1/hacos/operations/releases', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveOpsReview(payload: {
    review_type: string;
    title: string;
    department_code?: string;
    cadence_days?: number;
    findings_notes?: string;
  }): Promise<{ success: boolean; periodic_review: import('../../types/hacos').HacosOpsPeriodicReview }> {
    return hacosRequest('/api/v1/hacos/operations/reviews', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  completeOpsReview(
    id: string,
    payload: { findings_notes?: string } = {}
  ): Promise<{ success: boolean; periodic_review: import('../../types/hacos').HacosOpsPeriodicReview }> {
    return hacosRequest(`/api/v1/hacos/operations/reviews/${encodeURIComponent(id)}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ---- PHASE Y — SCALE, MULTI-TENANT, COUNTRY, PRICING & MOBILE READINESS ----
  getPlatformScaleOverview(params?: {
    tenant_id?: string;
    page?: number;
    limit?: number;
  }): Promise<import('../../types/hacos').HacosPlatformScaleOverviewResponse> {
    const qs = new URLSearchParams();
    if (params?.tenant_id) qs.set('tenant_id', params.tenant_id);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return hacosRequest(`/api/v1/hacos/platform/overview${suffix}`);
  },

  saveTenant(
    payload: {
      tenant_code: string;
      display_name: string;
      legal_entity_name?: string;
      primary_country_code?: string;
      default_currency?: string;
      isolation_mode?: 'strict_row_scoped' | 'dedicated_schema_ready';
      status?: 'onboarding' | 'active' | 'suspended' | 'archived';
    },
    id?: string
  ): Promise<{ success: boolean; tenant: import('../../types/hacos').HacosTenant }> {
    return hacosRequest(
      id ? `/api/v1/hacos/platform/tenants/${encodeURIComponent(id)}` : '/api/v1/hacos/platform/tenants',
      {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  assignTenantMembership(payload: {
    tenant_id: string;
    user_id: string;
    membership_role?: 'tenant_owner' | 'tenant_admin' | 'dept_head' | 'operator' | 'auditor' | 'viewer';
    country_code?: string;
    department_code?: string;
    status?: 'active' | 'suspended' | 'revoked';
    is_platform_override?: boolean;
  }): Promise<{ success: boolean; membership: import('../../types/hacos').HacosTenantMembership }> {
    return hacosRequest('/api/v1/hacos/platform/memberships', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveCountryConfig(
    payload: {
      country_code: string;
      country_name: string;
      currency_code: string;
      currency_precision?: number;
      timezone: string;
      date_format?: string;
      time_format?: string;
      locale?: string;
      regulatory_approved?: boolean;
      status?: 'draft' | 'active' | 'disabled';
    },
    code?: string
  ): Promise<{ success: boolean; country: import('../../types/hacos').HacosPlatformCountryConfig }> {
    return hacosRequest(
      code ? `/api/v1/hacos/platform/countries/${encodeURIComponent(code)}` : '/api/v1/hacos/platform/countries',
      {
        method: code ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  saveTenantPricing(payload: {
    tenant_id?: string;
    country_code: string;
    service_code: string;
    service_name: string;
    currency_code: string;
    upstream_provider_cost: number;
    upstream_cost_currency?: string;
    customer_price: number;
    exchange_rate_ref?: string;
    exchange_rate_value?: number | null;
    pricing_code?: string;
  }): Promise<{ success: boolean; pricing: import('../../types/hacos').HacosTenantCountryPricing }> {
    return hacosRequest('/api/v1/hacos/platform/pricing', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  saveIntegrationContract(
    payload: {
      tenant_id?: string;
      country_code?: string;
      business_unit?: string;
      service_category: string;
      adapter_class: string;
      provider_key: string;
      rate_limit_rpm?: number;
      health_status?: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
      status?: 'draft' | 'active' | 'paused' | 'disabled';
    },
    id?: string
  ): Promise<{ success: boolean; contract: import('../../types/hacos').HacosIntegrationContract }> {
    return hacosRequest(
      id ? `/api/v1/hacos/platform/contracts/${encodeURIComponent(id)}` : '/api/v1/hacos/platform/contracts',
      {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getMobileBootstrap(params?: {
    tenant_id?: string;
    app_version?: string;
  }): Promise<{
    success: boolean;
    api_version: string;
    min_supported_version: string;
    client_version: string;
    tenant: import('../../types/hacos').HacosTenant | null;
    country: import('../../types/hacos').HacosPlatformCountryConfig | null;
    mobile_boundaries: Record<string, any>;
  }> {
    const qs = new URLSearchParams();
    if (params?.tenant_id) qs.set('tenant_id', params.tenant_id);
    if (params?.app_version) qs.set('app_version', params.app_version);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return hacosRequest(`/api/v1/mobile/v1/bootstrap${suffix}`);
  },

  registerMobileDevice(payload: {
    tenant_id?: string;
    device_uuid: string;
    platform: 'android' | 'ios' | 'web';
    device_label: string;
    app_version?: string;
    push_channel?: 'fcm' | 'apns' | 'webpush' | 'none';
    push_token?: string;
  }): Promise<{ success: boolean; device: import('../../types/hacos').HacosMobileDevice }> {
    return hacosRequest('/api/v1/mobile/v1/devices/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeMobileDevice(deviceId: string): Promise<{ success: boolean; device: import('../../types/hacos').HacosMobileDevice }> {
    return hacosRequest(`/api/v1/hacos/platform/mobile-devices/${encodeURIComponent(deviceId)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // ---- PHASE AC-3 — CEO-CONTROLLED CREDENTIAL ACCESS & MR CRIS AUTHORITY ----
  getCredentialAccessOverview(): Promise<import('../../types/hacos').HacosCredentialAccessOverviewResponse> {
    return hacosRequest('/api/v1/hacos/identity/credentials/overview');
  },

  getCredentialSecretReferences(category?: string): Promise<{
    success: boolean;
    references: import('../../types/hacos').HacosSecretReference[];
  }> {
    const qs = category ? `?category=${encodeURIComponent(category)}` : '';
    return hacosRequest(`/api/v1/hacos/identity/credentials/references${qs}`);
  },

  createCredentialAccessRequest(payload: {
    requester_identity_type: import('../../types/hacos').HacosCredentialIdentityType;
    requester_identity_id: string;
    requester_label?: string;
    task_reference: string;
    category_key: string;
    secret_ref_ids: string[];
    justification: string;
    affected_system: string;
    environment: import('../../types/hacos').HacosCredentialEnvironment;
    requested_access_level: import('../../types/hacos').HacosCredentialAccessLevel;
    requested_duration_minutes: number;
  }): Promise<{
    success: boolean;
    request: import('../../types/hacos').HacosCredentialAccessRequest;
    message?: string;
  }> {
    return hacosRequest('/api/v1/hacos/identity/credentials/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  decideCredentialAccessRequest(
    requestId: string,
    payload: {
      decision: 'approve' | 'restrict_approve' | 'reject';
      approved_access_level?: import('../../types/hacos').HacosCredentialAccessLevel;
      approved_duration_minutes?: number;
      approved_secret_ref_ids?: string[];
      decision_note?: string;
    }
  ): Promise<{
    success: boolean;
    request: import('../../types/hacos').HacosCredentialAccessRequest;
    grant: import('../../types/hacos').HacosCredentialGrant | null;
    message?: string;
  }> {
    return hacosRequest(`/api/v1/hacos/identity/credentials/requests/${encodeURIComponent(requestId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  assignCredentialGrant(payload: {
    identity_type: import('../../types/hacos').HacosCredentialIdentityType;
    identity_id: string;
    identity_label: string;
    department_code?: string;
    category_key: string;
    secret_ref_ids: string[];
    environment: import('../../types/hacos').HacosCredentialEnvironment;
    access_level: import('../../types/hacos').HacosCredentialAccessLevel;
    task_reference?: string;
    reason: string;
    duration_minutes: number;
  }): Promise<{
    success: boolean;
    grant: import('../../types/hacos').HacosCredentialGrant;
    message?: string;
  }> {
    return hacosRequest('/api/v1/hacos/identity/credentials/grants', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeCredentialGrant(
    grantId: string,
    reason?: string
  ): Promise<{
    success: boolean;
    grant: import('../../types/hacos').HacosCredentialGrant;
    message?: string;
  }> {
    return hacosRequest(`/api/v1/hacos/identity/credentials/grants/${encodeURIComponent(grantId)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || 'Revoked by CEO' }),
    });
  },

  executeCredentialOperation(payload: {
    identity_type: import('../../types/hacos').HacosCredentialIdentityType;
    identity_id: string;
    identity_label?: string;
    category_key: string;
    secret_ref_id?: string;
    environment: import('../../types/hacos').HacosCredentialEnvironment;
    operation: string;
    task_reference?: string;
  }): Promise<{
    success: boolean;
    allowed: boolean;
    outcome: string;
    grant_code?: string;
    raw_secret_exposed: boolean;
    secret_status?: string;
    message?: string;
  }> {
    return hacosRequest('/api/v1/hacos/identity/credentials/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCredentialUsageHistory(limit = 120): Promise<{
    success: boolean;
    history: import('../../types/hacos').HacosCredentialUsageLog[];
  }> {
    return hacosRequest(`/api/v1/hacos/identity/credentials/history?limit=${limit}`);
  },

  // CEO Directive — Live Provider Model Sync & Governance Ops
  syncProviderModels(
    providerId: string,
    payload: { persist?: boolean; include_legacy?: boolean; search?: string; limit?: number } = {}
  ): Promise<{
    success: boolean;
    synced: boolean;
    provider_code: string;
    synced_count: number;
    persisted_count?: number;
    skipped_legacy_count?: number;
    model_ids?: string[];
    models?: HacosAiModel[];
    latency_ms?: number;
    message: string;
  }> {
    return hacosRequest(`/api/v1/hacos/providers/${encodeURIComponent(providerId)}/sync-models`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAuditIssues(filters?: {
    audit_part?: string;
    severity?: string;
    status?: string;
    department_code?: string;
    q?: string;
  }): Promise<{
    success: boolean;
    issues: import('../../types/hacos').HacosAuditIssue[];
    summary: import('../../types/hacos').HacosAuditIssuesSummary;
  }> {
    const p = new URLSearchParams();
    if (filters?.audit_part) p.set('audit_part', filters.audit_part);
    if (filters?.severity) p.set('severity', filters.severity);
    if (filters?.status) p.set('status', filters.status);
    if (filters?.department_code) p.set('department_code', filters.department_code);
    if (filters?.q) p.set('q', filters.q);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/governance/audit-issues${qs ? `?${qs}` : ''}`);
  },

  updateAuditIssueStatus(
    idOrCode: string,
    payload: { status: import('../../types/hacos').HacosAuditIssueStatus; verification_evidence?: string }
  ): Promise<{
    success: boolean;
    issue: import('../../types/hacos').HacosAuditIssue;
  }> {
    return hacosRequest(`/api/v1/hacos/governance/audit-issues/${encodeURIComponent(idOrCode)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getHandovers(filters?: { department_code?: string; status?: string }): Promise<{
    success: boolean;
    handovers: import('../../types/hacos').HacosTaskHandover[];
  }> {
    const p = new URLSearchParams();
    if (filters?.department_code) p.set('department_code', filters.department_code);
    if (filters?.status) p.set('status', filters.status);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/governance/handovers${qs ? `?${qs}` : ''}`);
  },

  submitHandover(payload: {
    task_id?: string | null;
    task_type?: string;
    department_code: string;
    from_actor_type?: 'human' | 'ai_employee' | 'chief_of_staff' | 'system';
    from_actor_id?: string;
    to_actor_type?: 'human' | 'ai_employee' | 'chief_of_staff' | 'ceo';
    to_actor_id?: string | null;
    task_title: string;
    objective: string;
    status?: 'draft' | 'submitted' | 'blocked';
    work_completed: string;
    evidence: string[];
    affected_resources: string[];
    risks_or_side_effects?: string;
    tests_performed: string;
    unfinished_items?: string;
    blockers?: string;
    required_approval?: string;
    recommended_next_action: string;
  }): Promise<{
    success: boolean;
    handover: import('../../types/hacos').HacosTaskHandover;
  }> {
    return hacosRequest('/api/v1/hacos/governance/handovers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getRecommendations(filters?: { status?: string }): Promise<{
    success: boolean;
    recommendations: import('../../types/hacos').HacosRecommendation[];
  }> {
    const p = new URLSearchParams();
    if (filters?.status) p.set('status', filters.status);
    const qs = p.toString();
    return hacosRequest(`/api/v1/hacos/governance/recommendations${qs ? `?${qs}` : ''}`);
  },

  decideRecommendation(
    idOrCode: string,
    payload: {
      status: 'under_review' | 'approved' | 'rejected' | 'implemented' | 'archived';
      decision_note?: string;
    }
  ): Promise<{
    success: boolean;
    recommendation: import('../../types/hacos').HacosRecommendation;
  }> {
    return hacosRequest(`/api/v1/hacos/governance/recommendations/${encodeURIComponent(idOrCode)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};







