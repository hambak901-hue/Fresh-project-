/**
 * @file src/lib/hacos/api.ts
 * Typed HTTP client for `/api/v1/hacos/*` Phase C Foundation endpoints.
 */

import { ApiError, getStoredToken } from '../api';
import type {
  HacosAccessContextResponse,
  HacosAiIdentityPlaceholder,
  HacosAuditResponse,
  HacosCeoAppointment,
  HacosDepartment,
  HacosDepartmentDetailResponse,
  HacosFeatureFlags,
  HacosIdentityDirectoryResponse,
  HacosOrganizationResponse,
  HacosOverviewResponse,
  HacosPermissionHistoryResponse,
  HacosPermissionOverride,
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
      parsed?.message || `HACOS request failed with HTTP ${res.status}`,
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
};
