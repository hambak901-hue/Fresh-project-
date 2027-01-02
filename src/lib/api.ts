/**
 * @file api.ts
 * Frontend HTTP client for HambakTech server APIs.
 */

import { User, Transaction, VerificationRecord, TelecomOrder, SystemStatusResponse, KycSubmission, ServiceSecurityRule, VirtualAccountItem, VirtualAccountStateResponse, PaystackDvaAdminStatusResponse, ActivityFootprint, FootprintStats, AdminCreateCustomerPayload, SessionPolicy } from '../types';
import { isAdminOrDiagnosticPath, sanitizeCustomerMessage, CUSTOMER_MESSAGES } from './customerMessages';

const TOKEN_KEY = 'hambaktech_auth_token';
const LAST_ACTIVITY_KEY = 'hambaktech_last_activity_at';

let lastSessionExpiredAt = 0;
let lastExpiredTokenValue: string | null = null;

const NON_EXPIRY_AUTH_ENDPOINTS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/mfa/verify',
  '/api/auth/mfa/disable',
  '/api/auth/forgot-password',
  '/api/auth/resend-otp',
  '/api/auth/verify-otp',
  '/api/auth/reset-password',
  '/api/auth/verify-email',
  '/api/auth/resend-verification',
  '/api/auth/logout',
  '/api/auth/pin-policy',
  '/api/auth/pin/request-otp',
  '/api/auth/pin/reset-otp',
  '/api/auth/set-pin',
  '/api/auth/verify-pin',
  '/api/auth/change-password',
  '/api/customer/verify-pin',
  '/api/customer/pin',
  '/api/customer/password',
];

const NON_EXPIRY_ERROR_CODES = new Set([
  'INVALID_PIN',
  'PIN_REQUIRED',
  'PIN_LOCKED',
  'PIN_SETUP_REQUIRED',
  'INVALID_OTP',
  'INVALID_VERIFICATION_CODE',
  'VERIFICATION_EXPIRED',
]);

export function shouldHandleSessionExpiry(
  endpoint: string,
  status: number,
  hadToken: boolean,
  payload?: any
): boolean {
  if (status !== 401 || !hadToken) return false;
  const code = String(payload?.code || '').toUpperCase();
  if (code === 'SESSION_EXPIRED') return true;
  if (NON_EXPIRY_ERROR_CODES.has(code)) return false;
  if (
    payload?.invalid_pin === true ||
    payload?.errors?.invalid_pin === true ||
    payload?.invalid_otp === true ||
    payload?.errors?.invalid_otp === true
  ) {
    return false;
  }
  const msg = String(payload?.message || payload?.error || '');
  if (/(?:transaction pin|current.*pin|incorrect.*pin|invalid.*(?:pin|otp)|verification code)/i.test(msg)) {
    return false;
  }
  const cleanEndpoint = endpoint.split('?')[0].toLowerCase();
  return !NON_EXPIRY_AUTH_ENDPOINTS.some(
    (prefix) => cleanEndpoint === prefix || cleanEndpoint.startsWith(`${prefix}/`)
  );
}

export function touchLastActivity(timestamp: number = Date.now()): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LAST_ACTIVITY_KEY, String(timestamp));
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function getLastActivity(): number | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LAST_ACTIVITY_KEY);
      const parsed = raw ? Number(raw) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

export function clearLastActivity(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LAST_ACTIVITY_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  statusCode?: number;
  isTimeout: boolean;
  isNetworkError: boolean;
  isEmptyResponse: boolean;
  payload?: any;

  constructor(
    message: string,
    opts?: {
      statusCode?: number;
      isTimeout?: boolean;
      isNetworkError?: boolean;
      isEmptyResponse?: boolean;
      payload?: any;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = opts?.statusCode;
    this.isTimeout = Boolean(opts?.isTimeout);
    this.isNetworkError = Boolean(opts?.isNetworkError);
    this.isEmptyResponse = Boolean(opts?.isEmptyResponse);
    this.payload = opts?.payload;
  }
}

const GENERIC_SERVICE_UNAVAILABLE = CUSTOMER_MESSAGES.unavailable;

function sanitizeClientFacingError(rawMessage: string, endpoint: string, payload?: any): string {
  const msg = String(rawMessage || '').trim();
  if (!msg) return GENERIC_SERVICE_UNAVAILABLE;

  // Never sanitize internal administrative/system/HACOS diagnostic endpoints used by authorized console staff
  if (
    isAdminOrDiagnosticPath(endpoint) ||
    endpoint.startsWith('/api/admin') ||
    endpoint.startsWith('/api/system') ||
    endpoint.startsWith('/api/kyc/admin')
  ) {
    return msg;
  }

  // Always preserve customer account, verification, PIN, and own-wallet messages
  if (
    payload?.code === 'EMAIL_VERIFICATION_REQUIRED' ||
    payload?.code === 'PIN_SETUP_REQUIRED' ||
    payload?.code === 'PIN_LOCKED' ||
    payload?.code === 'INVALID_PIN' ||
    payload?.code === 'INVALID_OTP' ||
    payload?.code === 'PIN_REQUIRED' ||
    payload?.code === 'VERIFICATION_COOLDOWN' ||
    payload?.code === 'VERIFICATION_EXPIRED' ||
    payload?.code === 'VERIFICATION_ATTEMPTS_EXCEEDED' ||
    payload?.code === 'VERIFICATION_ALREADY_USED' ||
    payload?.code === 'INVALID_VERIFICATION_CODE' ||
    payload?.code === 'EMAIL_DELIVERY_FAILED' ||
    /insufficient wallet balance|transaction pin|incorrect.*pin|invalid.*pin|weak pin|verify your email|verification (?:code|link)|otp|attempt\(s\) remaining/i.test(msg)
  ) {
    return msg;
  }

  return sanitizeCustomerMessage(msg, GENERIC_SERVICE_UNAVAILABLE);
}

export type ApiExecutionContext = 'CUSTOMER' | 'ADMIN_INTERNAL';
let __apiExecutionContext: ApiExecutionContext = 'CUSTOMER';

export function setApiExecutionContext(context: ApiExecutionContext): void {
  __apiExecutionContext = context;
}

export function getApiExecutionContext(): ApiExecutionContext {
  return __apiExecutionContext;
}

function ctxUrl(customerUrl: string, adminOpsUrl: string): string {
  return __apiExecutionContext === 'ADMIN_INTERNAL' ? adminOpsUrl : customerUrl;
}

type ApiRequestOptions = RequestInit & {
  timeoutMs?: number;
};

function withIdempotency(
  idempotencyKey?: string,
  extraHeaders?: Record<string, string>
): { headers: Record<string, string>; key?: string } {
  const cleanKey = typeof idempotencyKey === 'string' ? idempotencyKey.trim() : '';
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (cleanKey) {
    headers['X-Idempotency-Key'] = cleanKey;
  }
  return { headers, key: cleanKey || undefined };
}

async function request<T>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers as Record<string, string>),
  };

  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (token && token !== 'undefined' && token !== 'null') {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const { timeoutMs = 30000, signal: externalSignal, ...fetchOptions } = options;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let response: Response;
  let rawText = '';

  const shouldBypassCache =
    fetchOptions.cache !== undefined
      ? false
      : /\/api\/(additional-services\/catalog|admin\/ops\/(pricing|additional-services|verification|modifications|enrolments)|verification\/services|modifications\/(services|bvn-types)|enrolments\/services|telecom\/plans|me\/service-visibility|superadmin\/service-visibility|auth\/me)/.test(
          endpoint
        );

  try {
    response = await fetch(endpoint, {
      ...fetchOptions,
      ...(shouldBypassCache ? { cache: 'no-store' as RequestCache } : {}),
      headers,
      signal: controller.signal,
    });
    rawText = await response.text();
  } catch (err: any) {
    if (timedOut || err?.name === 'AbortError') {
      throw new ApiError(
        'Request timed out while waiting for a response from the server. We will check your saved verification status before retrying.',
        { isTimeout: true }
      );
    }
    throw new ApiError(
      err?.message || 'Network connection interrupted while contacting the server.',
      { isNetworkError: true }
    );
  } finally {
    window.clearTimeout(timerId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!rawText.trim()) {
    throw new ApiError(
      response.ok
        ? 'Empty response received from server. Checking saved verification status...'
        : `Request failed with status ${response.status}`,
      { statusCode: response.status, isEmptyResponse: true }
    );
  }

  let data: any;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new ApiError(
      response.ok
        ? 'Received a malformed response from the server. Checking saved verification status...'
        : `Request failed with status ${response.status}`,
      { statusCode: response.status }
    );
  }

  if (!response.ok) {
    const hadToken = Boolean(token && token !== 'undefined' && token !== 'null');
    if (
      typeof window !== 'undefined' &&
      shouldHandleSessionExpiry(endpoint, response.status, hadToken, data)
    ) {
      const now = Date.now();
      const shouldDispatch =
        token !== lastExpiredTokenValue || now - lastSessionExpiredAt > 1500;
      lastSessionExpiredAt = now;
      lastExpiredTokenValue = token;
      clearStoredToken();
      clearLastActivity();
      if (shouldDispatch) {
        const expMsg =
          data?.code === 'SESSION_EXPIRED' && (data?.message || data?.error)
            ? String(data.message || data.error)
            : 'Your session has expired. Please sign in again.';
        window.dispatchEvent(
          new CustomEvent('hambak:session-expired', {
            detail: {
              message: expMsg,
              endpoint,
              code: data?.code || 'SESSION_EXPIRED',
            },
          })
        );
      }
    }
    if (
      response.status === 403 &&
      (data?.code === 'PIN_SETUP_REQUIRED' || data?.requires_pin_setup || data?.data?.requires_pin_setup) &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('hambak:pin-setup-required', { detail: data }));
    }
    if (
      response.status === 403 &&
      (data?.code === 'EMAIL_VERIFICATION_REQUIRED' || data?.errors?.email_verification_required) &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('hambak:email-verification-required', { detail: data }));
    }
    const rawErr = data?.error || data?.message || `Request failed with status ${response.status}`;
    throw new ApiError(sanitizeClientFacingError(rawErr, endpoint, data), {
      statusCode: response.status,
      payload: data,
    });
  }

  // Handle both flat responses ({ token, user }) and wrapped responses ({ success: true, data: { token, user } })
  if (data && typeof data === 'object') {
    if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
      return {
        ...data.data,
        ...data,
        data: data.data,
      } as T;
    }
  }

  return data as T;
}

export const api = {
  // Auth
  async login(
    email: string,
    password: string
  ): Promise<{
    success: boolean;
    token?: string;
    user?: User;
    dashboard_config?: import('../types').RoleDashboardConfig;
    mfa_required?: boolean;
    challenge?: import('../types').MfaChallengeResponse;
    pin_policy?: import('../types').PinPolicy;
    session_policy?: SessionPolicy;
    service_visibility?: User['service_visibility'];
  }> {
    const res = await request<any>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (res.mfa_required || res.data?.mfa_required) {
      return {
        success: true,
        mfa_required: true,
        challenge: res.challenge || res.data?.challenge,
      };
    }
    const token = res.token || res.data?.token || '';
    const user = res.user || res.data?.user;
    const dashboardConfig = res.dashboard_config || res.data?.dashboard_config || user?.dashboard_config;
    if (token && token !== 'undefined') {
      setStoredToken(token);
      touchLastActivity();
    }
    return {
      success: true,
      token,
      user: user && dashboardConfig ? { ...user, dashboard_config: dashboardConfig } : user,
      dashboard_config: dashboardConfig,
      pin_policy: res.pin_policy || res.data?.pin_policy,
      session_policy: res.session_policy || res.data?.session_policy,
      service_visibility: res.service_visibility || res.data?.service_visibility,
    };
  },

  async verifyMfaChallenge(challengeToken: string, code: string): Promise<{
    success: boolean;
    token: string;
    user: User;
    dashboard_config?: import('../types').RoleDashboardConfig;
    pin_policy?: import('../types').PinPolicy;
    session_policy?: SessionPolicy;
  }> {
    const res = await request<any>('/api/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_token: challengeToken, code }),
    });
    const token = res.token || res.data?.token || '';
    const user = res.user || res.data?.user;
    const dashboardConfig = res.dashboard_config || res.data?.dashboard_config || user?.dashboard_config;
    if (token && token !== 'undefined') {
      setStoredToken(token);
      touchLastActivity();
    }
    return {
      success: true,
      token,
      user: user && dashboardConfig ? { ...user, dashboard_config: dashboardConfig } : user,
      dashboard_config: dashboardConfig,
      pin_policy: res.pin_policy || res.data?.pin_policy,
      session_policy: res.session_policy || res.data?.session_policy,
    };
  },

  async register(data: {
    email: string;
    password: string;
    full_name: string;
    phone_number: string;
    date_of_birth?: string;
    residential_address?: string;
    state?: string;
    lga?: string;
    id_type?: string;
    id_number?: string;
    nin?: string;
    bvn?: string;
    consent_obtained?: boolean;
    agree_terms?: boolean;
    referral_code?: string;
    campaign_code?: string;
    [key: string]: any;
  }): Promise<{
    success: boolean;
    token: string;
    user: User;
    dashboard_config?: import('../types').RoleDashboardConfig;
    pin_policy?: import('../types').PinPolicy;
    session_policy?: SessionPolicy;
    email_verification_required?: boolean;
    verification_sent?: boolean;
    verification_expires_in_minutes?: number;
    cooldown_seconds?: number;
    message?: string;
  }> {
    const res = await request<any>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    const token = res.token || res.data?.token || '';
    const user = res.user || res.data?.user;
    const dashboardConfig = res.dashboard_config || res.data?.dashboard_config || user?.dashboard_config;
    if (token && token !== 'undefined') {
      setStoredToken(token);
      touchLastActivity();
    }
    return {
      success: true,
      token,
      user: user && dashboardConfig ? { ...user, dashboard_config: dashboardConfig } : user,
      dashboard_config: dashboardConfig,
      pin_policy: res.pin_policy || res.data?.pin_policy,
      session_policy: res.session_policy || res.data?.session_policy,
      email_verification_required: Boolean(res.email_verification_required ?? res.data?.email_verification_required ?? user?.email_verification_required),
      verification_sent: Boolean(res.verification_sent ?? res.data?.verification_sent),
      verification_expires_in_minutes: Number(res.verification_expires_in_minutes ?? res.data?.verification_expires_in_minutes ?? 60),
      cooldown_seconds: Number(res.cooldown_seconds ?? res.data?.cooldown_seconds ?? 0),
      message: res.message || res.data?.message,
    };
  },

  async verifyEmail(params: {
    email?: string;
    otp_code?: string;
    token?: string;
  }): Promise<{
    success: boolean;
    verified?: boolean;
    already_verified?: boolean;
    message?: string;
    token?: string;
    user?: User;
  }> {
    const res = await request<any>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    const freshToken = res.token || res.data?.token || '';
    if (freshToken && freshToken !== 'undefined') {
      setStoredToken(freshToken);
    }
    return {
      success: true,
      verified: Boolean(res.verified ?? res.data?.verified ?? true),
      already_verified: Boolean(res.already_verified ?? res.data?.already_verified),
      message: res.message || res.data?.message || 'Email verified successfully.',
      token: freshToken || undefined,
      user: res.user || res.data?.user,
    };
  },

  async resendVerification(email?: string): Promise<{
    success: boolean;
    sent?: boolean;
    already_verified?: boolean;
    expires_in_minutes?: number;
    cooldown_seconds?: number;
    message?: string;
  }> {
    return request('/api/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify(email ? { email } : {}),
    });
  },

  async getMe(opts?: { timeoutMs?: number }): Promise<{
    success: boolean;
    user: User;
    dashboard_config?: import('../types').RoleDashboardConfig;
    pin_policy?: import('../types').PinPolicy;
    session_policy?: SessionPolicy;
    service_visibility?: User['service_visibility'];
  }> {
    const res = await request<any>('/api/auth/me', {
      ...(typeof opts?.timeoutMs === 'number' ? { timeoutMs: opts.timeoutMs } : {}),
    });
    const user = res.user || res.data?.user;
    const dashboardConfig = res.dashboard_config || res.data?.dashboard_config || user?.dashboard_config;
    const serviceVisibility = res.service_visibility || res.data?.service_visibility;
    return {
      success: true,
      user: user
        ? {
            ...user,
            ...(dashboardConfig ? { dashboard_config: dashboardConfig } : {}),
            ...(serviceVisibility ? { service_visibility: serviceVisibility } : {}),
          }
        : user,
      dashboard_config: dashboardConfig,
      pin_policy: res.pin_policy || res.data?.pin_policy,
      session_policy: res.session_policy || res.data?.session_policy,
      service_visibility: serviceVisibility,
    };
  },

  async logout(): Promise<void> {
    const token = getStoredToken();
    try {
      if (token && token !== 'undefined' && token !== 'null') {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        });
      }
    } catch {
      // Clear local session cleanly even if network call fails
    } finally {
      clearStoredToken();
      clearLastActivity();
    }
  },

  async logoutAll(): Promise<{ success: boolean; message?: string }> {
    const res = await request<{ success: boolean; message?: string }>('/api/auth/logout-all', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    clearStoredToken();
    return res;
  },

  async getPinPolicy(): Promise<{
    success: boolean;
    pin_policy: import('../types').PinPolicy;
    has_transaction_pin?: boolean;
    pin_is_locked?: boolean;
    pin_locked_until?: string | null;
  }> {
    return request('/api/auth/pin-policy');
  },

  async setTransactionPin(pin: string, currentPin?: string): Promise<{
    success: boolean;
    message?: string;
    has_transaction_pin?: boolean;
    pin_is_locked?: boolean;
    pin_failed_attempts?: number;
  }> {
    return request('/api/auth/set-pin', {
      method: 'POST',
      body: JSON.stringify({ pin, current_pin: currentPin }),
    });
  },

  async requestPinResetOtp(): Promise<{
    success: boolean;
    message: string;
    expires_in_minutes?: number;
  }> {
    return request('/api/auth/pin/request-otp', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async confirmPinResetOtp(otpCode: string, newPin: string): Promise<{
    success: boolean;
    message: string;
    has_transaction_pin?: boolean;
    pin_is_locked?: boolean;
    pin_failed_attempts?: number;
  }> {
    return request('/api/auth/pin/reset-otp', {
      method: 'POST',
      body: JSON.stringify({ otp_code: otpCode, new_pin: newPin }),
    });
  },

  async listSessions(): Promise<{ success: boolean; sessions: import('../types').UserSessionItem[] }> {
    return request('/api/auth/sessions');
  },

  async revokeOwnSession(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async getMfaStatus(): Promise<{
    success: boolean;
    mfa: import('../types').MfaStatus;
    policy: import('../types').MfaPolicy;
  }> {
    return request('/api/auth/mfa/status');
  },

  async beginTotpSetup(): Promise<{
    success: boolean;
    secret: string;
    otpauth_url: string;
    qr_url?: string;
    issuer?: string;
    message?: string;
  }> {
    return request('/api/auth/mfa/totp/setup', { method: 'POST', body: JSON.stringify({}) });
  },

  async confirmTotpSetup(code: string): Promise<{
    success: boolean;
    recovery_codes?: string[];
    message?: string;
  }> {
    return request('/api/auth/mfa/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async setEmailMfa(enabled: boolean): Promise<{
    success: boolean;
    recovery_codes?: string[];
    message?: string;
  }> {
    return request('/api/auth/mfa/email', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  },

  async disableMfa(password: string): Promise<{ success: boolean; message?: string }> {
    return request('/api/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  async forgotPassword(identifier: string): Promise<{
    success: boolean;
    message: string;
    email?: string;
    token?: string;
    expires_in_minutes?: number;
    cooldown_seconds?: number;
    channels?: string[];
    delivery?: any;
  }> {
    return request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: identifier, identifier }),
    });
  },

  async resendOtp(identifier: string): Promise<{
    success: boolean;
    message: string;
    expires_in_minutes?: number;
    cooldown_seconds?: number;
    channels?: string[];
  }> {
    return request('/api/auth/resend-otp', {
      method: 'POST',
      body: JSON.stringify({ email: identifier, identifier }),
    });
  },

  async verifyOtp(identifier: string, otp_code: string): Promise<{
    success: boolean;
    message: string;
    valid?: boolean;
    email?: string;
    token?: string;
  }> {
    return request('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email: identifier, identifier, otp_code }),
    });
  },

  async resetPassword(data: {
    email: string;
    identifier?: string;
    otp_code?: string;
    token?: string;
    new_password: string;
  }): Promise<{
    success: boolean;
    message: string;
    token?: string;
    user?: User;
  }> {
    const res = await request<any>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ ...data, identifier: data.identifier || data.email }),
    });
    const token = res.token || res.data?.token || '';
    if (token && token !== 'undefined') {
      setStoredToken(token);
    }
    if (res?.user && !res.user.dashboard_config && res.dashboard_config) {
      res.user.dashboard_config = res.dashboard_config;
    }
    return res;
  },

  async completeRequiredPasswordReset(data: {
    current_password?: string;
    new_password: string;
  }): Promise<{
    success: boolean;
    message?: string;
    token: string;
    user: User;
    dashboard_config?: import('../types').RoleDashboardConfig;
    pin_policy?: import('../types').PinPolicy;
  }> {
    const res = await request<any>('/api/auth/complete-required-password-reset', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    const token = res.token || res.data?.token || '';
    const user = res.user || res.data?.user;
    const dashboardConfig = res.dashboard_config || res.data?.dashboard_config || user?.dashboard_config;
    if (token && token !== 'undefined') {
      setStoredToken(token);
    }
    return {
      success: true,
      message: res.message || res.data?.message || 'Password updated successfully.',
      token,
      user: user && dashboardConfig ? { ...user, dashboard_config: dashboardConfig } : user,
      dashboard_config: dashboardConfig,
      pin_policy: res.pin_policy || res.data?.pin_policy,
    };
  },

  // System & Credentials Status
  async getSystemStatus(): Promise<SystemStatusResponse> {
    return request<SystemStatusResponse>('/api/system/status');
  },

  async testSmtp(toEmail?: string): Promise<{ connectionCheck: any; dispatchCheck: any }> {
    return request<{ connectionCheck: any; dispatchCheck: any }>('/api/system/test-smtp', {
      method: 'POST',
      body: JSON.stringify({ toEmail }),
    });
  },

  async getAuditLogs(): Promise<{ logs: any[] }> {
    return request<{ logs: any[] }>('/api/system/audit-logs');
  },

  // Wallet & Payment Gateways (Phase 7 Complete)
  async getWalletSummary(): Promise<{
    success: boolean;
    wallet_id: string;
    balance: number;
    currency: string;
    status: string;
    totalSpent: number;
    totalFunded: number;
    pendingFunding: number;
    transactionCount: number;
    recentTransactions: Transaction[];
    activeGateway: string;
    availableGateways: Array<{ id: string; name: string; status: string; is_active: boolean }>;
    bankDetails: { accountName: string; bank: string; accountNumber: string };
  }> {
    return request(ctxUrl('/api/wallet/summary', '/api/admin/ops/wallet/summary'));
  },

  async getWalletStatement(params?: { startDate?: string; endDate?: string; category?: string; type?: string }): Promise<any> {
    const clean = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== 'undefined') {
          clean.set(k, String(v));
        }
      });
    }
    const qs = clean.toString();
    return request(`/api/wallet/statement${qs ? `?${qs}` : ''}`);
  },

  async getWalletTransactions(params?: { page?: number; limit?: number; search?: string }): Promise<{
    success: boolean;
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    transactions: Transaction[];
  }> {
    const clean = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== 'undefined') {
          clean.set(k, String(v));
        }
      });
    }
    const qs = clean.toString();
    return request(`/api/wallet/transactions${qs ? `?${qs}` : ''}`);
  },

  async initializePaystack(amount: number, callbackUrl?: string, idempotencyKey?: string): Promise<{
    success: boolean;
    message: string;
    authorization_url: string;
    access_code: string;
    reference: string;
    amount: number;
    is_simulated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/wallet/paystack/initialize', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        gateway: 'paystack',
        amount,
        callback_url: callbackUrl,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async verifyPaystackPayment(reference: string): Promise<{
    success: boolean;
    message: string;
    balance: number;
    transaction: Transaction;
    already_credited?: boolean;
  }> {
    return request('/api/wallet/paystack/verify', {
      method: 'POST',
      body: JSON.stringify({ reference, gateway: 'paystack' }),
    });
  },

  async initializePayment(gateway: string, amount: number, callbackUrl?: string, idempotencyKey?: string): Promise<{
    success: boolean;
    message: string;
    authorization_url: string;
    link?: string;
    reference: string;
    tx_ref?: string;
    amount: number;
    gateway: string;
    transfer_details?: {
      account_number: string;
      bank_name: string;
      account_name: string;
      amount: number;
      currency: string;
      expires_at?: string;
      note?: string;
      reference: string;
    } | null;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/wallet/fund/initiate', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        gateway,
        amount,
        callback_url: callbackUrl,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async verifyFunding(reference: string, gateway?: string, transactionId?: string): Promise<{
    success: boolean;
    message: string;
    balance: number;
    transaction?: Transaction;
    already_credited?: boolean;
    settled?: boolean;
    pending?: boolean;
    status?: string;
    amount?: number;
  }> {
    return request('/api/wallet/fund/verify', {
      method: 'POST',
      body: JSON.stringify({
        reference,
        gateway,
        ...(transactionId ? { transaction_id: transactionId } : {}),
      }),
    });
  },

  async reverseTransaction(transactionId: string, reason: string, idempotencyKey?: string): Promise<{
    success: boolean;
    message: string;
    reversal_reference?: string;
    balance_after?: number;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/admin/transactions/reverse', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        transaction_id: transactionId,
        reason,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getPaymentGateways(): Promise<{
    activeGateway: string;
    gateways: Array<{ id: string; name: string; status: 'active' | 'coming_soon' | 'disabled'; is_active: boolean }>;
  }> {
    return request('/api/wallet/gateways');
  },

  async switchPaymentGateway(gatewayId: string): Promise<{ success: boolean; message: string; activeGateway: string }> {
    return request('/api/wallet/admin/gateways/switch', {
      method: 'POST',
      body: JSON.stringify({ gatewayId }),
    });
  },

  async fetchProtectedBlobUrl(url: string): Promise<{ blobUrl: string; contentType: string }> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch(url, { method: 'GET', headers });
    if (!response.ok) {
      let msg = `Failed to load protected file (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.message) msg = errJson.message;
      } catch {
      }
      throw new ApiError(msg, { statusCode: response.status });
    }
    const blob = await response.blob();
    const contentType = response.headers.get('Content-Type') || blob.type || 'application/octet-stream';
    return {
      blobUrl: URL.createObjectURL(blob),
      contentType,
    };
  },

  async adminAdjustWalletBalance(
    data: {
      customerId: string;
      type: 'credit' | 'debit';
      amount: number;
      reason: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{ success: boolean; message: string; newBalance: number; transaction: Transaction; idempotent_replay?: boolean }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/wallet/admin/adjust-balance', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getAdminFinancialReports(): Promise<{
    success: boolean;
    timestamp: string;
    reports: {
      funding: {
        totalFunding: number;
        paystackFunding: number;
        paystackCheckoutFunding?: number;
        paystackCheckoutGross?: number;
        paystackCheckoutFees?: number;
        paystackCheckoutCount?: number;
        paystackDvaNet?: number;
        paystackDvaGross?: number;
        paystackDvaFees?: number;
        paystackDvaCustomerFees?: number;
        paystackDvaMerchantFees?: number;
        paystackDvaNetSettlement?: number;
        paystackDvaReversed?: number;
        paystackDvaQuarantinedCount?: number;
        paystackDvaDisputedCount?: number;
        paystackDvaCount?: number;
        paystackDvaAccounts?: number;
        flutterwaveFunding?: number;
        manualFunding: number;
        otherGatewaysFunding?: number;
        otherGatewaysFees?: number;
        totalGrossDeposits?: number;
        totalGatewayFees?: number;
        totalNetSettlements?: number;
        totalWalletCredits?: number;
        fundingTransactionsCount: number;
      };
      sales: { totalServiceSales: number; telecomSales: number; identityVerificationSales: number };
      expenditure: { totalProviderExpenditure: number; telecomProviderCost: number; identityProviderCost: number };
      profit: { grossProfit: number; profitMarginPercent: number };
      float: { totalCustomerFloat: number; totalCustomers: number };
    };
  }> {
    return request('/api/wallet/admin/financial-reports');
  },

  async getAdminPaystackDvaStatus(params?: {
    search?: string;
    status?: string;
    kyc_status?: string;
    page?: number;
    limit?: number;
    tx_customer?: string;
    tx_status?: string;
    tx_reference?: string;
    date_from?: string;
    date_to?: string;
    tx_page?: number;
    tx_limit?: number;
  }): Promise<PaystackDvaAdminStatusResponse> {
    const qs = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          qs.set(k, String(v));
        }
      });
    }
    const queryStr = qs.toString();
    return request(`/api/admin/wallet/paystack/dva-status${queryStr ? `?${queryStr}` : ''}`);
  },

  async getAdminPaystackDvaCustomerDetail(userId: string): Promise<import('../types').PaystackDvaCustomerDetailResponse> {
    return request(`/api/admin/wallet/paystack/dva-customer/${encodeURIComponent(userId)}`);
  },

  async saveAdminPaystackDvaSettings(payload: {
    enable_paystack_dva: boolean;
    enable_virtual_accounts?: boolean;
    preferred_bank: string;
    fee_bearer: 'customer' | 'merchant';
    dva_rollout_mode: 'paused' | 'testing_allowlist' | 'all_eligible';
    dva_test_user_emails?: string;
    dva_require_bvn?: boolean;
    dva_auto_provision_on_register?: boolean;
    dva_auto_provision_on_wallet_open?: boolean;
  }): Promise<{
    success: boolean;
    message?: string;
    policy: PaystackDvaAdminStatusResponse['policy'];
  }> {
    return request('/api/admin/wallet/paystack/dva-settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async requeryAdminPaystackDva(userId: string, date?: string): Promise<{
    success: boolean;
    message: string;
    account: any;
  }> {
    return request('/api/admin/wallet/paystack/dva-requery', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, ...(date ? { date } : {}) }),
    });
  },

  async adminPaystackDvaAction(
    userId: string,
    action: 'provision' | 'suspend' | 'reactivate' | 'deactivate' | 'mark_under_review',
    reason?: string
  ): Promise<{
    success: boolean;
    message: string;
    account?: any;
  }> {
    return request('/api/admin/wallet/paystack/dva-action', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, action, ...(reason ? { reason } : {}) }),
    });
  },

  async resolvePaystackDvaSettlement(
    settlementId: string,
    action: 'reverify' | 'mark_failed' | 'verified_attribute',
    reason?: string,
    extra?: { target_user_id?: string; confirm_verified_attribution?: boolean }
  ): Promise<{
    success: boolean;
    message?: string;
    status?: string;
    settlement?: any;
  }> {
    return request('/api/admin/wallet/paystack/dva-resolve-settlement', {
      method: 'POST',
      body: JSON.stringify({
        settlement_id: settlementId,
        action,
        ...(reason ? { reason } : {}),
        ...(extra || {}),
      }),
    });
  },

  // Verification (Identity API)
  async getVerificationServices(): Promise<{
    success: boolean;
    activeProvider: string;
    services: import('../types').IdentityService[];
    categories: Record<string, import('../types').IdentityService[]>;
    execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
    slipTypes: Array<{ id: string; template_id?: string; name: string; description: string; price?: number | null; is_recommended?: boolean; badge?: string | null }>;
    bvnSlipTypes?: Array<{ id: string; template_id?: string; name: string; description: string; price?: number | null; is_recommended?: boolean; badge?: string | null }>;
    slipTemplates?: import('../types').SlipTemplateItem[];
  }> {
    return request(ctxUrl('/api/verification/services', '/api/admin/ops/verification/services'));
  },

  async executeIdentityService(
    serviceKey: string,
    payload: any,
    consent: boolean = true,
    idempotencyKey?: string,
    pin?: string,
    providerId?: string
  ): Promise<{
    success: boolean;
    pending?: boolean;
    duplicate?: boolean;
    message: string;
    reference: string;
    newBalance: number;
    cost?: number;
    slip_type?: string;
    slip_name?: string | null;
    verified_at?: string;
    recordId: string;
    result: any;
    service: { key: string; name: string; category: string };
  }> {
    const idemp = withIdempotency(idempotencyKey || payload?.idempotency_key);
    const chosenProvider = (__apiExecutionContext === 'ADMIN_INTERNAL' ? (providerId || payload?.provider_id) : undefined);
    return request(ctxUrl('/api/verification/verify', '/api/admin/ops/verify'), {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 55000,
      body: JSON.stringify({
        serviceKey,
        payload,
        consent,
        pin: pin || payload?.pin,
        ...(chosenProvider ? { provider_id: chosenProvider } : {}),
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async recoverVerification(params: {
    idempotencyKey?: string;
    reference?: string;
  }): Promise<{
    success: boolean;
    found: boolean;
    status: 'completed' | 'pending' | 'failed' | 'not_found';
    record_status?: 'completed' | 'pending' | 'failed' | 'not_found';
    recordId?: string;
    reference?: string;
    slip_type?: string;
    slip_name?: string | null;
    has_original_pdf?: boolean;
    balance_after?: number;
    newBalance?: number;
    record: import('../types').VerificationRecord | null;
    result: any;
    message?: string;
  }> {
    const qs = new URLSearchParams();
    if (params.idempotencyKey) qs.set('idempotency_key', params.idempotencyKey);
    if (params.reference) qs.set('reference', params.reference);
    const res = await request<any>(`/api/verification/recover?${qs.toString()}`, { timeoutMs: 20000 });
    const resolvedStatus =
      res?.record_status ||
      res?.record?.status ||
      res?.data?.record_status ||
      res?.data?.status ||
      (res?.found ? 'pending' : 'not_found');
    return {
      ...res,
      status: resolvedStatus,
    };
  },

  async verifyIdentity(type: string, identifier: string): Promise<{ success: boolean; newBalance: number; result: any }> {
    const isBvn = String(type || '').toUpperCase() === 'BVN';
    return request(ctxUrl('/api/verification/verify', '/api/admin/ops/verify'), {
      method: 'POST',
      timeoutMs: 55000,
      body: JSON.stringify({
        serviceKey: isBvn ? 'bvn_v1' : 'nin_v1',
        payload: isBvn
          ? { bvn: identifier, slip_type: 'bvnBasic' }
          : { nin: identifier, slip_type: 'ninStandard' },
        consent: true,
      }),
    });
  },

  async getBvnModificationBanks(): Promise<{ success: boolean; data: Array<{ bank_name: string; price: number }> }> {
    return request(ctxUrl('/api/verification/banks/modification', '/api/admin/ops/banks/modification'));
  },

  async getBvnEnrollmentBanks(): Promise<{
    success: boolean;
    data: Array<{ bank_name: string; price: number }>;
    supported?: boolean;
    status?: string;
    message?: string;
  }> {
    return request('/api/verification/banks/enrollment');
  },

  async pollVerificationStatus(reference: string): Promise<any> {
    return request(`/api/verification/status/${encodeURIComponent(reference)}`);
  },

  async pollVerificationRecord(idOrRef: string): Promise<{
    success: boolean;
    status: string;
    pending: boolean;
    message?: string;
    provider_status?: string;
    record_id?: string;
    reference?: string;
    record?: import('../types').VerificationRecord;
    result?: any;
    refund?: any;
  }> {
    return request(`/api/verification/${encodeURIComponent(idOrRef)}/poll`, {
      method: 'POST',
    });
  },

  async adminPollVerificationRecord(idOrRef: string): Promise<{
    success: boolean;
    status: string;
    pending: boolean;
    message?: string;
    provider_status?: string;
    record_id?: string;
    reference?: string;
    record?: import('../types').VerificationRecord;
    result?: any;
    refund?: any;
  }> {
    return request(`/api/admin/verification/${encodeURIComponent(idOrRef)}/poll`, {
      method: 'POST',
    });
  },

  async getVerificationHistory(category?: string, search?: string): Promise<{ success: boolean; count: number; verifications: import('../types').VerificationRecord[] }> {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (search) params.set('search', search);
    const qs = params.toString();
    return request(`/api/verification/history${qs ? `?${qs}` : ''}`);
  },

  async getVerificationRecord(id: string): Promise<{ success: boolean; has_original_pdf?: boolean; record: import('../types').VerificationRecord }> {
    return request(`/api/verification/record/${encodeURIComponent(id)}`);
  },

  // Telecom (Phase 6 Complete Ulamadata Integration)
  async getTelecomProviders(): Promise<{
    success: boolean;
    activeProvider: string;
    providers: import('../types').TelecomProviderStatus[];
    wallet_balance: number;
    message: string;
  }> {
    return request('/api/telecom/providers');
  },

  async switchTelecomProvider(providerId: string): Promise<{ success: boolean; message: string; activeProvider: string }> {
    return request('/api/telecom/providers/switch', {
      method: 'POST',
      body: JSON.stringify({ providerId }),
    });
  },

  async getTelecomConfig(): Promise<{
    success: boolean;
    airtime_discount_percent: number;
    airtime_swap_enabled: boolean;
    bulksms: {
      enabled: boolean;
      unit_price: number;
      max_recipients: number;
      default_sender: string;
    };
    bulksms_unit_price: number;
    bulksms_sender_id: string;
  }> {
    return request('/api/telecom/config');
  },

  async getTelecomPlans(network?: string): Promise<{
    activeProvider: string;
    plans: import('../types').TelecomPlanItem[];
    categories_by_network?: Record<string, string[]>;
    airtime_discount_percent?: number;
  }> {
    const qs = network ? `?network=${encodeURIComponent(network)}` : '';
    return request(`/api/telecom/plans${qs}`);
  },

  async validateTelecomPhone(
    network: string,
    phone: string,
    ported?: boolean
  ): Promise<{
    success: boolean;
    valid: boolean;
    matches_network: boolean;
    formatted_phone: string;
    detected_network: string | null;
    selected_network: string;
    message: string;
  }> {
    return request('/api/telecom/validate-phone', {
      method: 'POST',
      body: JSON.stringify({
        network,
        phone,
        ...(typeof ported === 'boolean' ? { ported } : {}),
      }),
    });
  },

  async purchaseData(
    planId: string,
    phone: string,
    network?: string,
    idempotencyKey?: string,
    transactionPin?: string,
    ported?: boolean
  ): Promise<{
    success: boolean;
    message: string;
    order: TelecomOrder;
    status?: string;
    reference?: string;
    newBalance: number;
    balance_after?: number;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/telecom/purchase-data', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        planId,
        phone,
        network,
        transaction_pin: transactionPin,
        ...(typeof ported === 'boolean' ? { ported } : {}),
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getAdminTelecomPlans(params?: { network?: string; category?: string }): Promise<{
    success: boolean;
    plans: import('../types').TelecomPlanItem[];
    categories_by_network: Record<string, string[]>;
    data_default_markup_percent: number;
    airtime_discount_percent: number;
    active_provider: string;
    sync_meta?: import('../types').TelecomSyncMeta;
  }> {
    const qs = new URLSearchParams();
    if (params?.network && params.network !== 'ALL') qs.set('network', params.network);
    if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
    const query = qs.toString();
    return request(`/api/admin/telecom/plans${query ? `?${query}` : ''}`);
  },

  async syncAdminTelecomPlans(recalculateUnlocked = false): Promise<{
    success: boolean;
    message: string;
    synced_count: number;
    preserved_overrides: number;
    reactivated_count?: number;
    anomalies_disabled?: number;
    missing_upstream_count?: number;
    total_fetched?: number;
    categories_by_network?: Record<string, string[]>;
    sync_meta?: import('../types').TelecomSyncMeta;
  }> {
    return request('/api/admin/telecom/plans/sync', {
      method: 'POST',
      timeoutMs: 45000,
      body: JSON.stringify({ recalculate_unlocked: recalculateUnlocked }),
    });
  },

  async updateAdminTelecomPlan(
    id: string,
    data: {
      pricing_mode?: string;
      fixed_price?: number | null;
      price?: number;
      markup_percent?: number | null;
      discount_percent?: number | null;
      is_active?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    plan: import('../types').TelecomPlanItem;
  }> {
    return request(`/api/admin/telecom/plans/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async bulkUpdateAdminTelecomPricing(data: {
    network?: string;
    category?: string;
    pricing_mode: 'markup_percent' | 'discount_percent' | 'default_markup';
    value?: number;
    skip_fixed_overrides?: boolean;
    data_default_markup_percent?: number;
  }): Promise<{
    success: boolean;
    message: string;
    updated_count: number;
    skipped_fixed: number;
    data_default_markup_percent: number;
  }> {
    return request('/api/admin/telecom/plans/bulk-pricing', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async toggleAdminTelecomCategory(data: {
    network: string;
    category: string;
    is_active: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    network: string;
    category: string;
    is_active: boolean;
  }> {
    return request('/api/admin/telecom/category-status', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async getAdminTelecomOrders(params?: { service?: string; status?: string; limit?: number }): Promise<{
    success: boolean;
    count: number;
    orders: TelecomOrder[];
  }> {
    const qs = new URLSearchParams();
    if (params?.service) qs.set('service', params.service);
    if (params?.status) qs.set('status', params.status);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return request(`/api/admin/telecom/orders${query ? `?${query}` : ''}`);
  },

  async purchaseAirtime(
    network: string,
    phone: string,
    amount: number,
    transactionPin?: string,
    idempotencyKey?: string,
    ported?: boolean
  ): Promise<{
    success: boolean;
    message: string;
    order: TelecomOrder;
    status?: string;
    reference?: string;
    face_value?: number;
    amount_charged?: number;
    discountSaved: number;
    newBalance: number;
    balance_after?: number;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/telecom/purchase-airtime', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        network,
        phone,
        amount,
        transaction_pin: transactionPin,
        ...(typeof ported === 'boolean' ? { ported } : {}),
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getAirtimePinDenominations(refresh = false): Promise<{
    denominations: import('../types').AirtimePinDenomination[];
    has_in_stock?: boolean;
    in_stock_count?: number;
    last_synced_at?: string | null;
    catalogue_status?: string;
  }> {
    return request(`/api/telecom/airtime-pins/denominations${refresh ? '?refresh=1' : ''}`);
  },

  async purchaseAirtimePin(
    data: {
      denominationId?: string;
      network: string;
      denomination: number;
      quantity: number;
      businessName?: string;
      card_name?: string;
      transaction_pin: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    status?: string;
    reference?: string;
    incomplete_vouchers?: boolean;
    deduplicated?: boolean;
    vouchers?: import('../types').TelecomVoucherItem[];
    pins: import('../types').TelecomVoucherItem[];
    order: TelecomOrder;
    newBalance: number;
    balance_after?: number;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/purchase-airtime-pin', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        card_name: data.card_name || data.businessName,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getAirtimeSwapConfig(): Promise<{ configs: import('../types').AirtimeSwapConfigItem[] }> {
    return request('/api/telecom/airtime-swap/config');
  },

  async initiateAirtimeSwap(
    data: {
      network: string;
      phone: string;
      amount: number;
      bankName?: string;
      accountNumber?: string;
      accountName?: string;
      transaction_pin?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    swapDetails: any;
    order: TelecomOrder;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/airtime-swap', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getCablePackages(): Promise<{ packages: Record<string, import('../types').CablePackageItem[]>; rawList: import('../types').CablePackageItem[] }> {
    return request('/api/telecom/cable-packages');
  },

  async verifySmartcard(provider: string, smartcardNumber: string): Promise<{
    success: boolean;
    provider: string;
    smartcardNumber: string;
    customerName: string;
    dueDate: string;
    status: string;
    bouquet?: string;
  }> {
    return request('/api/telecom/verify-smartcard', {
      method: 'POST',
      body: JSON.stringify({ provider, smartcardNumber }),
    });
  },

  async purchaseCable(
    data: {
      provider: string;
      smartcardNumber: string;
      packageId: string;
      phone?: string;
      transaction_pin?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    order: TelecomOrder;
    newBalance: number;
    balance_after?: number;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/purchase-cable', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getDataPinDenominations(): Promise<{
    denominations: import('../types').DataPinDenomination[];
    available_for_purchase?: boolean;
    catalogue_status?: string;
  }> {
    return request('/api/telecom/data-pins/denominations');
  },

  async purchaseDataPin(
    data: {
      network: string;
      planId: string;
      quantity: number;
      businessName?: string;
      card_name?: string;
      transaction_pin: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    status?: string;
    reference?: string;
    incomplete_vouchers?: boolean;
    deduplicated?: boolean;
    vouchers?: import('../types').TelecomVoucherItem[];
    pins: import('../types').TelecomVoucherItem[];
    order: TelecomOrder;
    newBalance: number;
    balance_after?: number;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/purchase-data-pin', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        card_name: data.card_name || data.businessName,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async sendBulkSms(
    data: {
      senderId: string;
      recipients: string[] | string;
      message: string;
      transaction_pin?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    messageId: string;
    pages: number;
    recipientCount: number;
    order: TelecomOrder;
    newBalance: number;
    balance_after?: number;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/send-bulksms', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getElectricityDiscos(): Promise<{ discos: import('../types').ElectricityDiscoItem[] }> {
    return request('/api/telecom/electricity-discos');
  },

  async verifyMeter(discoId: string, meterNumber: string, meterType?: string): Promise<{
    success: boolean;
    discoId: string;
    discoName: string;
    meterNumber: string;
    meterType: string;
    customerName: string;
    address: string;
    tariffClass: string;
  }> {
    return request('/api/telecom/verify-meter', {
      method: 'POST',
      body: JSON.stringify({ discoId, meterNumber, meterType }),
    });
  },

  async purchaseElectricity(
    data: {
      discoId: string;
      meterNumber: string;
      meterType?: string;
      amount: number;
      phone?: string;
      transaction_pin?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    token: string;
    units: string;
    order: TelecomOrder;
    newBalance: number;
    balance_after?: number;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/purchase-electricity', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getExamPackages(): Promise<{ packages: import('../types').ExamPackageItem[] }> {
    return request('/api/telecom/exam-packages');
  },

  async purchaseExamPin(
    data: {
      examId: string;
      quantity: number;
      phone?: string;
      transaction_pin?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    pins: Array<{ serial: string; pin: string; exam: string }>;
    order: TelecomOrder;
    newBalance: number;
    balance_after?: number;
    deduplicated?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/telecom/purchase-exam-pin', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async verifyTelecomTransaction(reference: string): Promise<{
    success: boolean;
    result: any;
    order?: TelecomOrder;
    vouchers?: import('../types').TelecomVoucherItem[];
  }> {
    return request(`/api/telecom/verify/${encodeURIComponent(reference)}`);
  },

  async getTelecomOrderVouchers(orderId: string): Promise<{
    success: boolean;
    order: TelecomOrder;
    vouchers: import('../types').TelecomVoucherItem[];
    voucher_count: number;
  }> {
    return request(`/api/telecom/vouchers/${encodeURIComponent(orderId)}`);
  },

  async getAdminAirtimePins(network?: string, refresh = false): Promise<{
    success: boolean;
    denominations: import('../types').AirtimePinDenomination[];
    in_stock_count?: number;
    pin_default_markup_percent: number;
    active_provider: string;
    sync_meta?: import('../types').TelecomSyncMeta;
  }> {
    const qs = new URLSearchParams();
    if (network && network !== 'ALL') qs.set('network', network);
    if (refresh) qs.set('refresh', '1');
    const query = qs.toString();
    return request(`/api/admin/telecom/airtime-pins${query ? `?${query}` : ''}`);
  },

  async syncAdminAirtimePins(recalculateUnlocked = false): Promise<{
    success: boolean;
    message: string;
    synced_count: number;
    inserted_count: number;
    updated_count: number;
    reactivated_count?: number;
    anomalies_disabled?: number;
    in_stock_count?: number;
    preserved_overrides: number;
    sync_meta?: import('../types').TelecomSyncMeta;
  }> {
    return request('/api/admin/telecom/airtime-pins/sync', {
      method: 'POST',
      timeoutMs: 45000,
      body: JSON.stringify({ recalculate_unlocked: recalculateUnlocked }),
    });
  },

  async updateAdminAirtimePin(
    id: string,
    data: {
      pricing_mode?: string;
      fixed_price?: number | null;
      price?: number;
      markup_percent?: number | null;
      discount_percent?: number | null;
      max_quantity?: number;
      is_active?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    denomination: import('../types').AirtimePinDenomination;
  }> {
    return request(`/api/admin/telecom/airtime-pins/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async bulkUpdateAdminAirtimePinPricing(data: {
    network?: string;
    pricing_mode: 'markup_percent' | 'discount_percent' | 'default_markup';
    value?: number;
    skip_fixed_overrides?: boolean;
    pin_default_markup_percent?: number;
  }): Promise<{
    success: boolean;
    message: string;
    updated_count: number;
    skipped_fixed: number;
    pin_default_markup_percent: number;
  }> {
    return request('/api/admin/telecom/airtime-pins/bulk-pricing', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getAdminDataPins(network?: string): Promise<{
    success: boolean;
    denominations: import('../types').DataPinDenomination[];
    pin_default_markup_percent: number;
    active_provider?: string;
    sync_meta?: import('../types').TelecomSyncMeta;
    catalogue_status?: string;
  }> {
    const qs = network && network !== 'ALL' ? `?network=${encodeURIComponent(network)}` : '';
    return request(`/api/admin/telecom/data-pins${qs}`);
  },

  async syncAdminDataPins(recalculateUnlocked = false): Promise<{
    success: boolean;
    message: string;
    catalogue_supported: boolean;
    synced_count: number;
    confirmed_count: number;
    error_detail?: string;
    sync_meta?: import('../types').TelecomSyncMeta;
  }> {
    return request('/api/admin/telecom/data-pins/sync', {
      method: 'POST',
      timeoutMs: 45000,
      body: JSON.stringify({ recalculate_unlocked: recalculateUnlocked }),
    });
  },

  async createAdminDataPin(data: {
    network: string;
    provider_plan_id: number;
    name: string;
    size: string;
    validity?: string;
    wholesale_cost: number;
    price: number;
    available_stock?: number;
    max_quantity?: number;
    is_active?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    id: string;
    denomination?: import('../types').DataPinDenomination;
  }> {
    return request('/api/admin/telecom/data-pins', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAdminDataPin(
    id: string,
    data: {
      name?: string;
      size?: string;
      validity?: string;
      wholesale_cost?: number;
      available_stock?: number;
      pricing_mode?: string;
      fixed_price?: number | null;
      price?: number;
      markup_percent?: number | null;
      discount_percent?: number | null;
      max_quantity?: number;
      is_active?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    denomination: import('../types').DataPinDenomination;
  }> {
    return request(`/api/admin/telecom/data-pins/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async bulkUpdateAdminDataPinPricing(data: {
    network?: string;
    pricing_mode: 'markup_percent' | 'discount_percent' | 'default_markup';
    value?: number;
    skip_fixed_overrides?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    updated_count: number;
    skipped_fixed: number;
  }> {
    return request('/api/admin/telecom/data-pins/bulk-pricing', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getTelecomHistory(service?: string, search?: string): Promise<{ success: boolean; count: number; orders: TelecomOrder[] }> {
    const params = new URLSearchParams();
    if (service) params.set('service', service);
    if (search) params.set('search', search);
    const qs = params.toString();
    return request(`/api/telecom/history${qs ? `?${qs}` : ''}`);
  },

  // cPanel Deployment & Server Management
  async getCpanelInfo(): Promise<any> {
    return request('/api/cpanel/info');
  },

  async testSftp(): Promise<{ success: boolean; message: string; connectionDetails: any }> {
    return request('/api/cpanel/test-sftp', { method: 'POST' });
  },

  async exportDeploymentPackage(): Promise<any> {
    return request('/api/cpanel/export-package');
  },

  // CMS & Branding (Phase 2)
  async getPublicCms(opts?: { timeoutMs?: number }): Promise<import('../types').PublicCmsResponse> {
    return request<import('../types').PublicCmsResponse>('/api/cms/public', {
      ...(typeof opts?.timeoutMs === 'number' ? { timeoutMs: opts.timeoutMs } : {}),
    });
  },

  async getAdminCms(): Promise<import('../types').AdminCmsResponse> {
    return request<import('../types').AdminCmsResponse>('/api/cms/admin');
  },

  async updateBranding(updates: Partial<import('../types').BrandSettings>): Promise<{ success: boolean; branding: import('../types').BrandSettings }> {
    return request('/api/cms/branding', {
      method: 'POST',
      body: JSON.stringify(updates),
    });
  },

  async updateCmsSections(updates: Partial<import('../types').CmsSections>): Promise<{ success: boolean; cms_sections: import('../types').CmsSections }> {
    return request('/api/cms/sections', {
      method: 'POST',
      body: JSON.stringify(updates),
    });
  },

  async updatePageVisibility(visibility: Partial<import('../types').CmsSections['pageVisibility']>): Promise<{ success: boolean; pageVisibility: import('../types').CmsSections['pageVisibility'] }> {
    return request('/api/cms/visibility', {
      method: 'POST',
      body: JSON.stringify(visibility),
    });
  },

  async createAnnouncement(data: { title: string; content: string; category?: string; target_audience?: string; target_user_id?: string; is_pinned?: boolean; status?: string; author?: string }): Promise<{ success: boolean; announcement: import('../types').AnnouncementItem; email_delivery?: any }> {
    return request('/api/cms/announcements', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAnnouncement(id: string, updates: Partial<import('../types').AnnouncementItem>): Promise<{ success: boolean; announcement: import('../types').AnnouncementItem; email_delivery?: any }> {
    return request(`/api/cms/announcements/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteAnnouncement(id: string): Promise<{ success: boolean }> {
    return request(`/api/cms/announcements/${id}`, {
      method: 'DELETE',
    });
  },

  async createFaq(data: { question: string; answer: string; category?: string; order?: number }): Promise<{ success: boolean; faq: import('../types').FaqItem }> {
    return request('/api/cms/faqs', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateFaq(id: string, updates: Partial<import('../types').FaqItem>): Promise<{ success: boolean; faq: import('../types').FaqItem }> {
    return request(`/api/cms/faqs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteFaq(id: string): Promise<{ success: boolean }> {
    return request(`/api/cms/faqs/${id}`, {
      method: 'DELETE',
    });
  },

  async updateNavigation(navigation: import('../types').NavMenuItem[]): Promise<{ success: boolean; navigation: import('../types').NavMenuItem[] }> {
    return request('/api/cms/navigation', {
      method: 'POST',
      body: JSON.stringify({ navigation }),
    });
  },

  async submitContact(data: { name: string; email: string; phone?: string; subject?: string; message: string }): Promise<{ success: boolean; message: string }> {
    return request('/api/cms/contact', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Customer Dashboard (Phase 3)
  async getCustomerSummary(): Promise<{
    success: boolean;
    user: User;
    metrics: {
      wallet_balance: number;
      total_transactions: number;
      successful_transactions: number;
      pending_transactions: number;
      failed_transactions: number;
      total_funded: number;
      total_spent: number;
      total_orders: number;
      total_verifications: number;
      unread_notifications_count: number;
    };
    recent_activities: Array<{
      id: string;
      category: string;
      type: string;
      title: string;
      amount: number;
      status: string;
      timestamp: string;
    }>;
    recent_orders: TelecomOrder[];
    recent_verifications: VerificationRecord[];
    notifications: import('../types').NotificationItem[];
    announcements: import('../types').AnnouncementItem[];
    bank_details: { accountName: string; bank: string; accountNumber: string };
  }> {
    return request('/api/customer/summary');
  },

  async updateCustomerProfile(updates: Partial<User>): Promise<{ success: boolean; message: string; user: User }> {
    return request('/api/customer/profile', {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async uploadAvatar(file: File): Promise<{ success: boolean; avatar_url: string; file_name?: string; user: User; message?: string }> {
    const fd = new FormData();
    fd.append('file', file);
    const res = await request<any>('/api/customer/avatar', {
      method: 'POST',
      body: fd,
    });
    return {
      success: Boolean(res.success ?? true),
      avatar_url: res.avatar_url || res.data?.avatar_url || res.user?.avatar_url || res.data?.user?.avatar_url || '',
      file_name: res.file_name || res.data?.file_name,
      user: res.user || res.data?.user,
      message: res.message,
    };
  },

  async updateCustomerPassword(passwords: { current_password: string; new_password: string }): Promise<{ success: boolean; message: string; token?: string }> {
    const res = await request<{ success: boolean; message: string; token?: string; data?: { token?: string } }>('/api/customer/password', {
      method: 'PUT',
      body: JSON.stringify(passwords),
    });
    const freshToken = res.token || res.data?.token || '';
    if (freshToken && freshToken !== 'undefined') {
      setStoredToken(freshToken);
    }
    return res;
  },

  async updateCustomerPin(pinData: { pin: string; current_pin?: string }): Promise<{ success: boolean; message: string; has_transaction_pin: boolean }> {
    return request('/api/customer/pin', {
      method: 'PUT',
      body: JSON.stringify(pinData),
    });
  },

  async verifyCustomerPin(pin: string): Promise<{ success: boolean; verified: boolean }> {
    return request('/api/customer/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },

  async updateCustomerPreferences(prefs: { notification_preferences?: any; security_settings?: any }): Promise<{ success: boolean; message: string; user: User }> {
    return request('/api/customer/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    });
  },

  async submitCustomerKyc(data: { id_type: string; id_number: string; doc_url?: string; notes?: string }): Promise<{ success: boolean; message: string; user: User }> {
    return request('/api/customer/kyc-submit', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },


  async getCustomerNotifications(limit = 50): Promise<{
    success: boolean;
    notifications: import('../types').NotificationItem[];
    unread_count: number;
    server_time?: string;
  }> {
    return request(`/api/customer/notifications?limit=${limit}`);
  },

  async markNotificationRead(id: string): Promise<{ success: boolean }> {
    return request(`/api/customer/notifications/${id}/read`, { method: 'PUT' });
  },

  async markAllNotificationsRead(): Promise<{ success: boolean; message: string }> {
    return request('/api/customer/notifications/read-all', { method: 'PUT' });
  },

  async getPushVapidPublicKey(): Promise<{ success: boolean; public_key: string }> {
    return request('/api/push/vapid-public-key');
  },

  async getCustomerPushStatus(): Promise<{
    success: boolean;
    subscribed: boolean;
    active_count: number;
    devices: import('../types').CustomerPushDevice[];
    public_key: string;
  }> {
    return request('/api/customer/push/status');
  },

  async subscribeCustomerPush(subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    contentEncoding?: string;
    device_label?: string;
  }): Promise<{
    success: boolean;
    id: string;
    platform: string;
    device_label: string;
    active_count: number;
    message?: string;
  }> {
    return request('/api/customer/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription }),
    });
  },

  async unsubscribeCustomerPush(endpoint?: string): Promise<{
    success: boolean;
    active_count: number;
    message?: string;
  }> {
    return request('/api/customer/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    });
  },

  async sendCustomerTestPush(): Promise<{
    success: boolean;
    notification_id: string;
    push_delivery: { targeted: number; sent: number; failed: number; expired?: number; skipped?: number };
    sent?: number;
    message?: string;
  }> {
    return request('/api/customer/push/test', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async getCustomerStatement(params?: { startDate?: string; endDate?: string }): Promise<any> {
    const query = new URLSearchParams(params as any).toString();
    return request(`/api/customer/statement${query ? `?${query}` : ''}`);
  },

  async submitSupportTicket(data: { subject: string; message: string; priority?: string }): Promise<{ success: boolean; ticketId: string; message: string }> {
    return request('/api/customer/support-ticket', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async sendSupportAssistantMessage(message: string): Promise<{
    success: boolean;
    reply: string;
    escalation_recommended?: boolean;
    escalation_reason?: string | null;
    source_type?: string;
    sources?: string[];
    suggested_topics?: string[];
    is_authenticated?: boolean;
  }> {
    return request('/api/support/assistant/message', {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
  },

  async escalateSupportAssistant(data: {
    subject: string;
    message: string;
    reason?: string;
    name?: string;
    email?: string;
    transcript?: Array<{ role: 'user' | 'assistant'; text: string }>;
  }): Promise<{
    success: boolean;
    escalated: boolean;
    mode: string;
    ticket_id: string;
    message: string;
  }> {
    return request('/api/support/assistant/escalate', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async uploadDocument(file: File, documentType: string = 'kyc_document'): Promise<{
    success: boolean;
    file_url: string;
    file_name: string;
    message: string;
  }> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('document_type', documentType);
    return request('/api/customer/upload', {
      method: 'POST',
      body: formData,
    });
  },


  // ---------------------------------------------------------------------------
  // Super Admin & Global Management (Phase 4)
  // ---------------------------------------------------------------------------
  async getAdminOverview(): Promise<import('../types').AdminOverviewData> {
    return request('/api/admin/overview');
  },

  async getCeoActionRegister(): Promise<CeoActionRegisterResponse> {
    return request('/api/admin/ceo-action-register');
  },

  async getAdminDiagnosticErrors(params?: {
    reference?: string;
    provider_id?: string;
    failure_origin?: string;
    request_outcome?: string;
    service_key?: string;
    severity?: string;
    date_from?: string;
    date_to?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<any> {
    const cleanParams: Record<string, string> = {};
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          cleanParams[k] = String(v);
        }
      });
    }
    const qs = new URLSearchParams(cleanParams).toString();
    return request(`/api/admin/diagnostics/errors${qs ? `?${qs}` : ''}`);
  },

  async getAdminDiagnosticSummary(hours: number = 24): Promise<any> {
    return request(`/api/admin/diagnostics/summary?hours=${encodeURIComponent(String(hours))}`);
  },

  async updateAiRuntimeNodeBearer(
    nodeId: string,
    payload: { outbound_bearer_token?: string | null; clear?: boolean }
  ): Promise<{ success: boolean; message?: string; has_outbound_bearer?: boolean }> {
    return request(`/api/admin/ai/runtime/nodes/${encodeURIComponent(nodeId)}/token`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminCustomers(params?: {
    search?: string;
    status?: string;
    tier?: string;
    role?: string;
    kyc_status?: string;
    filter?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    success: boolean;
    count: number;
    customers: User[];
    pagination?: {
      page: number;
      limit: number;
      total: number;
      total_pages: number;
      has_more: boolean;
    };
    summary?: {
      total: number;
      active: number;
      suspended: number;
      pending_kyc: number;
      verified_kyc: number;
      new_registrations: number;
      role_counts?: Record<string, number>;
    };
  }> {
    const cleanParams: Record<string, string> = {};
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          cleanParams[k] = String(v);
        }
      });
    }
    const query = new URLSearchParams(cleanParams).toString();
    return request(`/api/admin/customers${query ? `?${query}` : ''}`);
  },

  async getAdminCustomerDetail(id: string): Promise<{
    success: boolean;
    customer: User;
    transactions: Transaction[];
    orders: TelecomOrder[];
    verifications: VerificationRecord[];
    auditLogs: any[];
    kyc?: any;
    kyc_submissions?: any[];
    support_tickets?: any[];
    stats?: {
      total_funded: number;
      total_spent: number;
      tx_count: number;
      orders_count: number;
      verifications_count: number;
      tickets_count: number;
    };
  }> {
    return request(`/api/admin/customers/${id}`);
  },

  async updateAdminCustomer(
    id: string,
    updates: Partial<User> & {
      new_password?: string;
      residential_address?: string;
      date_of_birth?: string;
    }
  ): Promise<{ success: boolean; message: string; customer: User }> {
    return request(`/api/admin/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteAdminCustomer(id: string, force: boolean = false): Promise<{ success: boolean; message: string; deleted_id: string }> {
    return request(`/api/admin/customers/${id}${force ? '?force=true' : ''}`, {
      method: 'DELETE',
    });
  },

  async revealCustomerIdentity(
    id: string,
    field: 'nin' | 'bvn' | 'both' = 'both',
    reason = 'Authorized customer verification review'
  ): Promise<{ success: boolean; nin?: string | null; bvn?: string | null; message?: string }> {
    return request(`/api/admin/customers/${encodeURIComponent(id)}/reveal-identity`, {
      method: 'POST',
      body: JSON.stringify({ field, reason }),
    });
  },

  async reconcilePaystackPending(): Promise<{ success: boolean; message?: string; [key: string]: any }> {
    return request('/api/admin/wallet/paystack/reconcile', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async setCustomerStatus(id: string, status: 'active' | 'suspended', reason?: string): Promise<{ success: boolean; message: string; customer: User }> {
    return request(`/api/admin/customers/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
  },

  async adjustCustomerWallet(
    id: string,
    data: { type: 'credit' | 'debit'; amount: number; reason: string; idempotency_key?: string },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    newBalance: number;
    transaction: Transaction;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request(`/api/admin/customers/${id}/wallet-adjust`, {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async reviewCustomerKyc(id: string, data: { status: 'verified' | 'rejected' | 'pending'; tier?: number; review_notes?: string }): Promise<{
    success: boolean;
    message: string;
    customer: User;
  }> {
    return request(`/api/admin/customers/${id}/kyc`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async sendCustomerNotification(id: string, data: { title: string; message: string; type?: string }): Promise<{
    success: boolean;
    message: string;
    notification: any;
  }> {
    return request(`/api/admin/customers/${id}/notify`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async superAdminResetUserPassword(
    userId: string,
    data: {
      mode: 'temporary_password' | 'reset_link';
      reason: string;
      confirm_reset: boolean;
      temporary_password?: string;
      generate_random?: boolean;
      require_password_change?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    mode: 'temporary_password' | 'reset_link';
    target_user: {
      id: string;
      email: string;
      full_name: string;
      role: string;
      must_change_password?: boolean;
    };
    temporary_password?: string | null;
    temporary_password_issued?: boolean;
    must_change_password?: boolean;
    reset_url?: string;
    recovery_code?: string;
    expires_in_minutes?: number;
    sessions_revoked?: boolean;
    email_dispatched?: boolean;
  }> {
    return request(`/api/admin/users/${encodeURIComponent(userId)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getDashboardModules(): Promise<{ success: boolean; modules: import('../types').DashboardModuleConfig[] }> {
    return request('/api/admin/dashboard-modules');
  },

  async updateDashboardModule(id: string, data: Partial<import('../types').DashboardModuleConfig>): Promise<{
    success: boolean;
    message: string;
    module: import('../types').DashboardModuleConfig;
  }> {
    return request(`/api/admin/dashboard-modules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  // Role Catalog, Role Assignment & Central Dashboard Configs + Preview
  async getMyDashboardConfig(): Promise<{
    success: boolean;
    role: import('../types').UserRole;
    assigned_dashboard: import('../types').DashboardKey;
    config: import('../types').RoleDashboardConfig;
  }> {
    return request('/api/dashboard/config');
  },

  async getAdminRolesCatalog(): Promise<{
    success: boolean;
    roles: import('../types').RoleCatalogItem[];
    dashboards: import('../types').DashboardCatalogItem[];
    allowed_permissions: string[];
  }> {
    return request('/api/admin/roles');
  },

  async assignCustomerRole(
    id: string,
    data: {
      role: string;
      assigned_dashboard?: string;
      permissions?: string[];
    }
  ): Promise<{
    success: boolean;
    message: string;
    session_revoked?: boolean;
    customer: User;
  }> {
    return request(`/api/admin/customers/${encodeURIComponent(id)}/role`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getAdminDashboardConfigs(): Promise<{
    success: boolean;
    dashboards: import('../types').DashboardCatalogItem[];
    roles: import('../types').RoleCatalogItem[];
    configs: Record<string, import('../types').RoleDashboardConfigRecord>;
  }> {
    const res = await request<any>('/api/admin/dashboard-configs');
    const rawConfigs = res?.configs;
    const normalizedMap: Record<string, import('../types').RoleDashboardConfigRecord> = {};
    if (Array.isArray(rawConfigs)) {
      for (const item of rawConfigs) {
        if (item && typeof item === 'object' && item.dashboard_key) {
          normalizedMap[String(item.dashboard_key)] = item;
        }
      }
    } else if (rawConfigs && typeof rawConfigs === 'object') {
      Object.assign(normalizedMap, rawConfigs);
    }
    return {
      ...res,
      configs: normalizedMap,
    };
  },

  async saveAdminDashboardDraft(
    dashboardKey: string,
    config: Partial<import('../types').RoleDashboardConfig>
  ): Promise<{
    success: boolean;
    message: string;
    record: import('../types').RoleDashboardConfigRecord;
    configs?: Record<string, import('../types').RoleDashboardConfigRecord>;
  }> {
    return request(`/api/admin/dashboard-configs/${encodeURIComponent(dashboardKey)}`, {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  },

  async publishAdminDashboardConfig(
    dashboardKey: string,
    config?: Partial<import('../types').RoleDashboardConfig>
  ): Promise<{
    success: boolean;
    message: string;
    record: import('../types').RoleDashboardConfigRecord;
    configs?: Record<string, import('../types').RoleDashboardConfigRecord>;
  }> {
    return request(`/api/admin/dashboard-configs/${encodeURIComponent(dashboardKey)}/publish`, {
      method: 'POST',
      body: JSON.stringify(config || {}),
    });
  },

  async discardAdminDashboardDraft(
    dashboardKey: string
  ): Promise<{
    success: boolean;
    message: string;
    record: import('../types').RoleDashboardConfigRecord;
    configs?: Record<string, import('../types').RoleDashboardConfigRecord>;
  }> {
    return request(`/api/admin/dashboard-configs/${encodeURIComponent(dashboardKey)}/discard-draft`, {
      method: 'POST',
    });
  },

  async resetAdminDashboardDefault(
    dashboardKey: string
  ): Promise<{
    success: boolean;
    message: string;
    record: import('../types').RoleDashboardConfigRecord;
    configs?: Record<string, import('../types').RoleDashboardConfigRecord>;
  }> {
    return request(`/api/admin/dashboard-configs/${encodeURIComponent(dashboardKey)}/reset-default`, {
      method: 'POST',
    });
  },

  async previewAdminDashboard(
    dashboard: string,
    mode: 'published' | 'draft' = 'published'
  ): Promise<import('../types').AdminDashboardPreviewResponse> {
    const res = await request<any>('/api/admin/dashboard-preview', {
      method: 'POST',
      body: JSON.stringify({ dashboard, mode }),
    });
    if (res && !res.preview && res.target_dashboard && res.config) {
      return {
        ...res,
        preview: {
          target_role: res.target_role,
          target_dashboard: res.target_dashboard,
          mode: res.mode || mode,
          config: res.config,
          academy_preview: res.academy_preview || null,
        },
      };
    }
    return res;
  },

  async getAdminStaff(): Promise<{ success: boolean; staff: User[] }> {
    return request('/api/admin/staff');
  },

  async createStaffAccount(data: {
    full_name: string;
    email: string;
    phone_number?: string;
    password: string;
    role?: string;
    assigned_dashboard?: string;
    permissions?: string[];
    require_password_change?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    staff: User;
  }> {
    return request('/api/admin/staff', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateStaffAccount(id: string, updates: Partial<User>): Promise<{ success: boolean; message: string; staff: User }> {
    return request(`/api/admin/staff/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async getAdminServices(): Promise<{
    success: boolean;
    settings: any;
    store_items: import('../types').StoreItem[];
    academy_courses: import('../types').AcademyCourse[];
  }> {
    return request('/api/admin/services');
  },

  async updateServicePricing(pricing: any): Promise<{ success: boolean; message: string; settings: any }> {
    return request('/api/admin/services/pricing', {
      method: 'PUT',
      body: JSON.stringify(pricing),
    });
  },

  async updateServiceProviders(providers: any): Promise<{ success: boolean; message: string; settings: any }> {
    return request('/api/admin/services/providers', {
      method: 'PUT',
      body: JSON.stringify(providers),
    });
  },

  async createStoreItem(item: any): Promise<{ success: boolean; message: string; item: import('../types').StoreItem }> {
    return request('/api/admin/services/store', {
      method: 'POST',
      body: JSON.stringify(item),
    });
  },

  async updateStoreItem(id: string, updates: any): Promise<{ success: boolean; message: string; item: import('../types').StoreItem }> {
    return request(`/api/admin/services/store/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteStoreItem(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/services/store/${id}`, { method: 'DELETE' });
  },

  async createAcademyCourse(course: any): Promise<{ success: boolean; message: string; course: import('../types').AcademyCourse }> {
    return request('/api/admin/academy/course', {
      method: 'POST',
      body: JSON.stringify(course),
    });
  },

  async updateAcademyCourse(id: string, updates: any): Promise<{ success: boolean; message: string; course: import('../types').AcademyCourse }> {
    return request(`/api/admin/academy/course/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteAcademyCourse(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/academy/course/${id}`, { method: 'DELETE' });
  },

  async getAdminAuditLogs(params?: {
    action?: string;
    search?: string;
    outcome?: string;
    actor_role?: string;
    start_date?: string;
    end_date?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    success: boolean;
    count: number;
    total?: number;
    overall_total?: number;
    page?: number;
    limit?: number;
    pages?: number;
    pagination?: { total: number; page: number; limit: number; pages: number };
    actions?: string[];
    logs: import('../types').AuditLogItem[];
  }> {
    const query = new URLSearchParams();
    if (params?.action && params.action !== 'all') query.set('action', params.action);
    if (params?.search) query.set('search', params.search);
    if (params?.outcome && params.outcome !== 'all') query.set('outcome', params.outcome);
    if (params?.actor_role && params.actor_role !== 'all') query.set('actor_role', params.actor_role);
    if (params?.start_date) query.set('start_date', params.start_date);
    if (params?.end_date) query.set('end_date', params.end_date);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return request(`/api/admin/audit-logs${qs ? `?${qs}` : ''}`);
  },

  async downloadAuditLogsCsv(params?: {
    action?: string;
    search?: string;
    outcome?: string;
    actor_role?: string;
    start_date?: string;
    end_date?: string;
  }): Promise<{ blob: Blob; filename: string }> {
    const token = getStoredToken();
    const query = new URLSearchParams();
    if (params?.action && params.action !== 'all') query.set('action', params.action);
    if (params?.search) query.set('search', params.search);
    if (params?.outcome && params.outcome !== 'all') query.set('outcome', params.outcome);
    if (params?.actor_role && params.actor_role !== 'all') query.set('actor_role', params.actor_role);
    if (params?.start_date) query.set('start_date', params.start_date);
    if (params?.end_date) query.set('end_date', params.end_date);
    const qs = query.toString();
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch(`/api/admin/audit-logs/export${qs ? `?${qs}` : ''}`, { method: 'GET', headers });
    if (!response.ok) {
      let msg = `Failed to export audit logs (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.message) msg = errJson.message;
      } catch {
      }
      throw new ApiError(msg, { statusCode: response.status });
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
    const filename = match && match[1] ? decodeURIComponent(match[1].replace(/["']/g, '').trim()) : 'hambaktech_audit_logs.csv';
    return { blob: await response.blob(), filename };
  },

  // Phase 5 Admin Provider & Identity Pricing Management
  async getAdminProviders(): Promise<{
    success: boolean;
    primaryProviderId: string;
    providers: import('../types').ProviderConfigItem[];
    provider_service_mappings?: import('../types').ProviderServiceMapping[];
    routing?: {
      active_verification_provider: string;
      bvn_primary_provider: string;
      bvn_fallback_provider: string;
      bvn_auto_fallback: boolean;
      identity_auto_fallback: boolean;
    };
  }> {
    return request('/api/admin/providers');
  },

  async addAdminProvider(data: { id: string; name: string; base_url: string; api_key?: string; timeout_seconds?: number }): Promise<{ success: boolean; message: string; provider: import('../types').ProviderConfigItem }> {
    return request('/api/admin/providers', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAdminProvider(id: string, updates: Partial<import('../types').ProviderConfigItem>): Promise<{ success: boolean; message: string; provider: import('../types').ProviderConfigItem }> {
    return request(`/api/admin/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async testAdminProvider(id: string): Promise<{ success: boolean; message: string; latency_ms: number; provider: string; services_count?: number }> {
    return request(`/api/admin/providers/${id}/test`, {
      method: 'POST',
    });
  },

  async getAdminProviderLogs(params?: {
    provider?: string;
    status_group?: string;
    search?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    success: boolean;
    count: number;
    logs: import('../types').ProviderLogItem[];
    pagination?: import('../types').PaginationMeta;
  }> {
    const q = new URLSearchParams();
    if (params?.provider && params.provider !== 'all') q.set('provider', params.provider);
    if (params?.status_group && params.status_group !== 'all') q.set('status_group', params.status_group);
    if (params?.search) q.set('search', params.search);
    if (params?.date_from) q.set('date_from', params.date_from);
    if (params?.date_to) q.set('date_to', params.date_to);
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/admin/providers/logs${qs ? `?${qs}` : ''}`);
  },

  async getAdminVerificationPricing(): Promise<{ success: boolean; count: number; services: import('../types').IdentityService[] }> {
    return request('/api/admin/services/verification');
  },

  async updateAdminVerificationPricing(
    key: string,
    data: {
      selling_price?: number;
      wholesale_cost?: number;
      enabled?: boolean;
      provider?: string;
      name?: string;
      description?: string;
      endpoint?: string;
      required_fields?: string[];
      slip_type_supported?: boolean;
      processing_type?: string;
      manual_label?: string;
      estimated_turnaround?: string;
      category_id?: string;
    }
  ): Promise<{ success: boolean; message: string; service: import('../types').IdentityService }> {
    return request(`/api/admin/services/verification/${key}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async getAdminServiceCategories(): Promise<{ success: boolean; categories: import('../types').ServiceCategoryItem[] }> {
    return request('/api/admin/service-categories');
  },

  async saveAdminServiceCategory(data: {
    code: string;
    name: string;
    description?: string;
    icon?: string;
    display_order?: number;
    is_active?: boolean;
  }): Promise<{ success: boolean; message: string; category: import('../types').ServiceCategoryItem }> {
    return request('/api/admin/service-categories', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async createAdminCatalogService(data: {
    service_key: string;
    name: string;
    description?: string;
    category_id?: string;
    category_code?: string;
    provider_id?: string;
    endpoint: string;
    wholesale_cost: number;
    selling_price: number;
    processing_type?: 'instant' | 'manual';
    manual_label?: string;
    estimated_turnaround?: string;
    slip_type_supported?: boolean;
    is_active?: boolean;
    required_fields?: string[];
  }): Promise<{ success: boolean; message: string; service: import('../types').IdentityService }> {
    return request('/api/admin/services/catalog', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAdminCatalogService(
    key: string,
    data: Partial<{
      name: string;
      description: string;
      category_id: string;
      category_code: string;
      provider_id: string;
      endpoint: string;
      wholesale_cost: number;
      internal_fulfilment_cost: number;
      selling_price: number;
      processing_type: 'instant' | 'manual';
      manual_label: string;
      estimated_turnaround: string;
      slip_type_supported: boolean;
      is_active: boolean;
      required_fields: string[];
    }>
  ): Promise<{ success: boolean; message: string; service: import('../types').IdentityService }> {
    return request(`/api/admin/services/catalog/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminCatalogService(key: string): Promise<{ success: boolean; message: string; deleted_key: string }> {
    return request(`/api/admin/services/catalog/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    });
  },

  async syncWholesalePrices(): Promise<{ success: boolean; message: string; updatedCount: number }> {
    return request('/api/admin/services/verification/sync-wholesale', {
      method: 'POST',
    });
  },

  // Slip Templates Management (Stage 5)
  async getSlipTemplates(category?: string): Promise<{ success: boolean; count: number; templates: import('../types').SlipTemplateItem[] }> {
    const qs = category && category !== 'ALL' ? `?category=${encodeURIComponent(category)}` : '';
    return request(`/api/verification/slip-templates${qs}`);
  },

  async getAdminSlipTemplates(): Promise<{ success: boolean; count: number; templates: import('../types').SlipTemplateItem[] }> {
    return request('/api/admin/slip-templates');
  },

  async createAdminSlipTemplate(data: Partial<import('../types').SlipTemplateItem>): Promise<{ success: boolean; message: string; template: import('../types').SlipTemplateItem }> {
    return request('/api/admin/slip-templates', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAdminSlipTemplate(id: string, updates: Partial<import('../types').SlipTemplateItem>): Promise<{ success: boolean; message: string; template: import('../types').SlipTemplateItem }> {
    return request(`/api/admin/slip-templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteAdminSlipTemplate(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/slip-templates/${id}`, {
      method: 'DELETE',
    });
  },

  async uploadSlipSpecimen(fileDataUri: string): Promise<{ success: boolean; url: string; filename: string; message: string }> {
    return request('/api/admin/slip-templates/upload-specimen', {
      method: 'POST',
      body: JSON.stringify({ file_data: fileDataUri }),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: SMTP CONFIGURATION & MAIL GATEWAY
  // -------------------------------------------------------------
  async getAdminSmtpConfig(): Promise<{ success: boolean; config: import('../types').SmtpConfig; logs: import('../types').SmtpLogItem[] }> {
    return request('/api/admin/smtp');
  },

  async updateAdminSmtpConfig(config: Partial<import('../types').SmtpConfig>): Promise<{ success: boolean; message: string; config: import('../types').SmtpConfig }> {
    return request('/api/admin/smtp', {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  },

  async testSmtpHandshake(): Promise<{ success: boolean; message: string; details?: any }> {
    return request('/api/admin/smtp/test-connection', {
      method: 'POST',
    });
  },

  async sendTestSmtpEmail(data: { toEmail: string; subject?: string; body?: string }): Promise<{ success: boolean; message: string; details?: any }> {
    return request('/api/admin/smtp/send-test', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: EMAIL NOTIFICATION TEMPLATES
  // -------------------------------------------------------------
  async getAdminEmailTemplates(): Promise<{ success: boolean; templates: import('../types').EmailTemplateItem[] }> {
    return request('/api/admin/email-templates');
  },

  async updateAdminEmailTemplate(id: string, data: { subject?: string; html_body?: string; is_active?: boolean }): Promise<{ success: boolean; message: string; template: import('../types').EmailTemplateItem }> {
    return request(`/api/admin/email-templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async testAdminEmailTemplate(id: string, toEmail: string): Promise<{ success: boolean; message: string; details?: any }> {
    return request(`/api/admin/email-templates/${id}/test`, {
      method: 'POST',
      body: JSON.stringify({ toEmail }),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: SMS CONFIGURATION & TEMPLATES
  // -------------------------------------------------------------
  async getAdminSmsConfig(): Promise<{ success: boolean; config: import('../types').SmsConfig; logs: import('../types').SmsLogItem[] }> {
    return request('/api/admin/sms-config');
  },

  async updateAdminSmsConfig(config: Partial<import('../types').SmsConfig>): Promise<{ success: boolean; message: string; config: import('../types').SmsConfig }> {
    return request('/api/admin/sms-config', {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  },

  async updateAdminSmsTemplate(id: string, data: { content?: string; is_active?: boolean }): Promise<{ success: boolean; message: string; template: import('../types').SmsTemplateItem }> {
    return request(`/api/admin/sms-config/template/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async testAdminSmsDispatch(data: { phone: string; message: string }): Promise<{ success: boolean; message: string; log: import('../types').SmsLogItem; balance_units: number }> {
    return request('/api/admin/sms-config/test', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: DIGITAL SERVICES (CABLE TV & ELECTRICITY)
  // -------------------------------------------------------------
  async getAdminDigitalServices(): Promise<{
    success: boolean;
    active_telecom_provider?: string;
    telecom_providers?: Array<{ id: string; name: string; is_active: boolean; is_default: boolean; last_ping_status: string }>;
    cable_packages: import('../types').CablePackageItem[];
    electricity_discos: import('../types').ElectricityDiscoItem[];
  }> {
    return request('/api/admin/digital-services');
  },

  async syncAdminDigitalServices(
    target: 'all' | 'cable' | 'disco' = 'all',
    recalculateUnlocked = false
  ): Promise<{
    success: boolean;
    message: string;
    provider_id?: string;
    cable?: any;
    disco?: any;
  }> {
    return request('/api/admin/digital-services/sync', {
      method: 'POST',
      body: JSON.stringify({ target, recalculate_unlocked: recalculateUnlocked }),
    });
  },

  async updateAdminCablePackage(id: string, data: Partial<import('../types').CablePackageItem>): Promise<{ success: boolean; message: string; package: import('../types').CablePackageItem }> {
    return request(`/api/admin/digital-services/cable-package/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async createAdminCablePackage(data: Omit<import('../types').CablePackageItem, 'id'>): Promise<{ success: boolean; message: string; package: import('../types').CablePackageItem }> {
    return request('/api/admin/digital-services/cable-package', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminCablePackage(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/digital-services/cable-package/${id}`, {
      method: 'DELETE',
    });
  },

  async updateAdminElectricityDisco(id: string, data: Partial<import('../types').ElectricityDiscoItem>): Promise<{ success: boolean; message: string; disco: import('../types').ElectricityDiscoItem }> {
    return request(`/api/admin/digital-services/disco/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async createAdminElectricityDisco(data: Omit<import('../types').ElectricityDiscoItem, 'id'>): Promise<{ success: boolean; message: string; disco: import('../types').ElectricityDiscoItem }> {
    return request('/api/admin/digital-services/disco', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminElectricityDisco(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/digital-services/disco/${id}`, {
      method: 'DELETE',
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: STORE ADMINISTRATION & CUSTOMER STORE
  // -------------------------------------------------------------
  async getAdminStore(): Promise<{ success: boolean; items: import('../types').StoreItem[]; settings: import('../types').StoreSettings }> {
    return request('/api/admin/store');
  },

  async updateAdminStoreSettings(settings: Partial<import('../types').StoreSettings>): Promise<{ success: boolean; message: string; settings: import('../types').StoreSettings }> {
    return request('/api/admin/store/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  async createAdminStoreItem(data: Omit<import('../types').StoreItem, 'id' | 'created_at'>): Promise<{ success: boolean; message: string; item: import('../types').StoreItem }> {
    return request('/api/admin/store/item', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAdminStoreItem(id: string, data: Partial<import('../types').StoreItem>): Promise<{ success: boolean; message: string; item: import('../types').StoreItem }> {
    return request(`/api/admin/store/item/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminStoreItem(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/store/item/${id}`, {
      method: 'DELETE',
    });
  },

  async getCustomerStore(): Promise<{
    success: boolean;
    items: import('../types').StoreItem[];
    settings: import('../types').StoreSettings;
    waitlist_subscribed?: boolean;
    waitlist_email?: string;
  }> {
    return request('/api/customer/store');
  },

  async subscribeStoreWaitlist(email: string): Promise<{
    success: boolean;
    waitlist_subscribed: boolean;
    waitlist_email: string;
    message: string;
  }> {
    return request('/api/customer/store/waitlist', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  // -------------------------------------------------------------
  // PHASE 1: DIGITAL TRAINING ACADEMY (PUBLIC, CUSTOMER, ADMIN, VERIFY)
  // -------------------------------------------------------------
  async getPublicAcademy(): Promise<{
    success: boolean;
    courses: import('../types').AcademyCourse[];
    settings: import('../types').AcademySettings;
  }> {
    return request('/api/academy/public');
  },

  async submitAcademyApplication(payload: Record<string, any>): Promise<{
    success: boolean;
    message: string;
    application: import('../types').AcademyApplication;
    application_ref: string;
    account_notice?: string | null;
  }> {
    return request('/api/academy/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async checkAcademyApplicationStatus(ref: string, email: string): Promise<{
    success: boolean;
    application: import('../types').AcademyApplication;
    student?: import('../types').AcademyStudent | null;
    timeline?: import('../types').AcademyApplicationEvent[];
    resubmit_token?: string | null;
  }> {
    const q = new URLSearchParams({ ref, email }).toString();
    return request(`/api/academy/application-status?${q}`);
  },

  async validateAcademyInvitation(token: string): Promise<{
    success: boolean;
    valid: boolean;
    invitation: import('../types').AcademyInvitationInfo;
  }> {
    const q = new URLSearchParams({ token }).toString();
    return request(`/api/academy/invitations/validate?${q}`);
  },

  async activateAcademyAccount(payload: {
    token: string;
    password: string;
    full_name?: string;
    phone?: string;
  }): Promise<{
    success: boolean;
    message: string;
    user: import('../types').User;
    token: string;
  }> {
    return request('/api/academy/activate-account', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async resubmitAcademyApplication(
    id: string,
    payload: Record<string, any>
  ): Promise<{
    success: boolean;
    message: string;
    application: import('../types').AcademyApplication;
    timeline?: import('../types').AcademyApplicationEvent[];
  }> {
    return request(`/api/academy/applications/${id}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async uploadAcademyPassport(
    file: File,
    opts?: { resubmit_token?: string; application_id?: string }
  ): Promise<{ success: boolean; file_url: string; file_name: string; message?: string }> {
    const formData = new FormData();
    formData.append('file', file);
    if (opts?.resubmit_token) formData.append('resubmit_token', opts.resubmit_token);
    if (opts?.application_id) formData.append('application_id', opts.application_id);
    try {
      return await request('/api/academy/upload-passport', {
        method: 'POST',
        body: formData,
      });
    } catch (err) {
      // Fallback JSON data URL for Express dev mirror when multipart parser is skipped
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(err);
        reader.readAsDataURL(file);
      });
      if (!dataUrl.startsWith('data:image/')) throw err;
      return request('/api/academy/upload-passport', {
        method: 'POST',
        body: JSON.stringify({
          data_url: dataUrl,
          filename: file.name,
          resubmit_token: opts?.resubmit_token,
          application_id: opts?.application_id,
        }),
      });
    }
  },

  async verifyStudentById(lookup: string): Promise<import('../types').StudentVerificationResult> {
    const clean = lookup.trim();
    if (/^HTDA-CERT-/i.test(clean)) {
      const q = new URLSearchParams({ certificate_no: clean.toUpperCase() }).toString();
      return request(`/api/academy/verify?${q}`);
    }
    const q = new URLSearchParams({ student_id: clean }).toString();
    return request(`/api/academy/verify?${q}`);
  },

  async verifyCredential(lookup: string): Promise<import('../types').StudentVerificationResult> {
    return this.verifyStudentById(lookup);
  },

  async getAdminAcademy(): Promise<{
    success: boolean;
    courses: import('../types').AcademyCourse[];
    settings: import('../types').AcademySettings;
    applications?: import('../types').AcademyApplication[];
    students?: import('../types').AcademyStudent[];
  }> {
    return request('/api/admin/academy');
  },

  async updateAdminAcademySettings(settings: Partial<import('../types').AcademySettings>): Promise<{ success: boolean; message: string; settings: import('../types').AcademySettings }> {
    return request('/api/admin/academy/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  async createAdminAcademyCourse(data: Partial<import('../types').AcademyCourse>): Promise<{ success: boolean; message: string; course: import('../types').AcademyCourse }> {
    return request('/api/admin/academy/course', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateAdminAcademyCourse(id: string, data: Partial<import('../types').AcademyCourse>): Promise<{ success: boolean; message: string; course: import('../types').AcademyCourse }> {
    return request(`/api/admin/academy/course/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminAcademyCourse(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/academy/course/${id}`, {
      method: 'DELETE',
    });
  },

  async getAdminAcademyApplications(): Promise<{ success: boolean; applications: import('../types').AcademyApplication[] }> {
    return request('/api/admin/academy/applications');
  },

  async getAdminAcademyApplicationDetail(id: string): Promise<{
    success: boolean;
    application: import('../types').AcademyApplication;
    student?: import('../types').AcademyStudent | null;
    timeline: import('../types').AcademyApplicationEvent[];
    enrollment_requirements: import('../types').AcademyEnrollmentRequirements;
  }> {
    return request(`/api/admin/academy/applications/${id}`);
  },

  async reviewAcademyApplication(
    id: string,
    data: {
      action: 'start_review' | 'request_info' | 'approve' | 'reject' | 'enroll' | 'withdraw' | 'reconcile';
      admin_notes?: string;
      info_request_message?: string;
      approve_exception?: boolean;
      exception_reason?: string;
      withdrawal_reason?: string;
    }
  ): Promise<{
    success: boolean;
    message: string;
    status?: string;
    student?: import('../types').AcademyStudent;
    timeline?: import('../types').AcademyApplicationEvent[];
    linked?: boolean;
    invited?: boolean;
  }> {
    return request(`/api/admin/academy/applications/${id}/review`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminAcademyApplication(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/academy/applications/${id}`, {
      method: 'DELETE',
    });
  },

  async getAdminAcademyStudents(): Promise<{ success: boolean; students: import('../types').AcademyStudent[] }> {
    return request('/api/admin/academy/students');
  },

  async updateAcademyStudent(
    id: string,
    data: { academic_status?: string; completion_date?: string | null; course_id?: string }
  ): Promise<{ success: boolean; message: string; student: import('../types').AcademyStudent }> {
    return request(`/api/admin/academy/students/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async getCustomerAcademy(): Promise<{
    success: boolean;
    courses: import('../types').AcademyCourse[];
    settings: import('../types').AcademySettings;
    applications?: import('../types').AcademyApplication[];
    students?: import('../types').AcademyStudent[];
    access?: import('../types').AcademyAccessSummary;
  }> {
    return request('/api/customer/academy');
  },

  async submitCustomerAcademyApplication(payload: Record<string, any>): Promise<{
    success: boolean;
    message: string;
    application: import('../types').AcademyApplication;
    application_ref: string;
  }> {
    return request('/api/customer/academy/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async respondCustomerAcademyApplication(
    id: string,
    payload: Record<string, any>
  ): Promise<{
    success: boolean;
    message: string;
    application: import('../types').AcademyApplication;
    timeline?: import('../types').AcademyApplicationEvent[];
  }> {
    return request(`/api/customer/academy/applications/${id}/respond`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async completeCustomerAcademyEnrollment(id: string): Promise<{
    success: boolean;
    message: string;
    status: string;
    student: import('../types').AcademyStudent;
    timeline?: import('../types').AcademyApplicationEvent[];
  }> {
    return request(`/api/customer/academy/applications/${id}/enroll`, {
      method: 'POST',
    });
  },

  async withdrawCustomerAcademyApplication(id: string, reason?: string): Promise<{
    success: boolean;
    message: string;
    status: string;
    timeline?: import('../types').AcademyApplicationEvent[];
  }> {
    return request(`/api/customer/academy/applications/${id}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: REPORTS & RECONCILIATION
  // -------------------------------------------------------------
  async getAdminReports(): Promise<import('../types').AdminReportsData> {
    return request('/api/admin/reports');
  },

  async updateAdminReportsSettings(settings: Partial<import('../types').ReportsSettings>): Promise<{ success: boolean; message: string; settings: import('../types').ReportsSettings }> {
    return request('/api/admin/reports/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  async getCustomerReports(): Promise<{
    success: boolean;
    settings: import('../types').ReportsSettings;
    analytics: import('../types').CustomerReportsAnalytics;
    notify_subscribed?: boolean;
  }> {
    return request('/api/customer/reports');
  },

  async subscribeReportsNotify(subscribed: boolean): Promise<{
    success: boolean;
    notify_subscribed: boolean;
    message: string;
  }> {
    return request('/api/customer/reports/notify', {
      method: 'POST',
      body: JSON.stringify({ subscribed }),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8: BROADCAST NOTIFICATIONS & MESSAGES
  // -------------------------------------------------------------
  async broadcastNotification(data: { title: string; message: string; type?: string; target_role?: string }): Promise<{ success: boolean; message: string; announcement: any }> {
    return request('/api/admin/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getCustomerMessages(): Promise<{ success: boolean; count: number; unreadCount: number; messages: import('../types').CustomerMessage[] }> {
    return request('/api/customer/messages');
  },

  async markCustomerMessageRead(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/customer/messages/${id}/read`, {
      method: 'PUT',
    });
  },

  async verifyPin(pin: string): Promise<{ success: boolean; verified: boolean }> {
    return request('/api/customer/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },

  // -------------------------------------------------------------
  // PHASE 8 CONVENIENCE ALIASES
  // -------------------------------------------------------------
  async getSmtpConfig() { return this.getAdminSmtpConfig(); },
  async updateSmtpConfig(config: any) { return this.updateAdminSmtpConfig(config); },
  async getEmailTemplatesAdmin() { return this.getAdminEmailTemplates(); },
  async updateEmailTemplate(id: string, data: any) { return this.updateAdminEmailTemplate(id, data); },
  async sendTestEmailTemplate(id: string, toEmail: string) { return this.testAdminEmailTemplate(id, toEmail); },
  async getSmsConfigAdmin() { return this.getAdminSmsConfig(); },
  async updateSmsConfigAdmin(config: any) { return this.updateAdminSmsConfig(config); },
  async updateSmsTemplateAdmin(id: string, data: any) { return this.updateAdminSmsTemplate(id, data); },
  async sendTestSmsAdmin(data: { recipient?: string; phone?: string; message: string }) {
    return this.testAdminSmsDispatch({ phone: data.phone || data.recipient || '', message: data.message });
  },
  async getDigitalServicesAdmin() { return this.getAdminDigitalServices(); },
  async syncDigitalServicesAdmin(target: 'all' | 'cable' | 'disco' = 'all', recalculateUnlocked = false) {
    return this.syncAdminDigitalServices(target, recalculateUnlocked);
  },
  async updateCablePackage(id: string, data: any) { return this.updateAdminCablePackage(id, data); },
  async createCablePackage(data: any) { return this.createAdminCablePackage(data); },
  async deleteCablePackage(id: string) { return this.deleteAdminCablePackage(id); },
  async updateElectricityDisco(id: string, data: any) { return this.updateAdminElectricityDisco(id, data); },
  async createElectricityDisco(data: any) { return this.createAdminElectricityDisco(data); },
  async deleteElectricityDisco(id: string) { return this.deleteAdminElectricityDisco(id); },
  async getStoreAdmin() { return this.getAdminStore(); },
  async updateStoreSettings(settings: any) { return this.updateAdminStoreSettings(settings); },
  async getAcademyAdmin() { return this.getAdminAcademy(); },
  async updateAcademySettings(settings: any) { return this.updateAdminAcademySettings(settings); },
  async getReportsAdmin() { return this.getAdminReports(); },
  async updateReportsSettings(settings: any) { return this.updateAdminReportsSettings(settings); },

  // -------------------------------------------------------------
  // STAGE 4: KYC & TRANSACTION AUTHORIZATION APIS
  // -------------------------------------------------------------
  async getKycStatus(): Promise<{
    success: boolean;
    user: User;
    level_info: {
      level: number;
      name: string;
      daily_limit: number;
      description: string;
      allowed_services: string[];
    };
    active_submission: KycSubmission | null;
    virtual_account: VirtualAccountItem | null;
    virtual_account_state?: VirtualAccountStateResponse;
    rules: ServiceSecurityRule[];
  }> {
    return request('/api/kyc/status');
  },

  async submitKyc(
    data: {
      target_level: number;
      full_legal_name: string;
      date_of_birth: string;
      phone_number: string;
      email: string;
      residential_address: string;
      state: string;
      lga: string;
      nin?: string;
      bvn?: string;
      id_type: string;
      id_number: string;
      id_document_url?: string;
      selfie_url?: string;
      proof_of_address_url?: string;
      consent_obtained: boolean;
      dva_consent?: boolean;
      auto_verify?: boolean;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    submission: KycSubmission;
    instant_verified?: boolean;
    verification_reference?: string;
    virtual_account_state?: VirtualAccountStateResponse;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || data.idempotency_key);
    return request('/api/kyc/submit', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...data,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async authorizePurchase(data: {
    service_key: string;
    amount: number;
    pin?: string;
    details?: any;
  }): Promise<{
    success: boolean;
    authorized: boolean;
    message: string;
    balance_remaining: number;
    service_rule: ServiceSecurityRule;
  }> {
    return request('/api/kyc/authorize-purchase', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getVirtualAccount(syncPending: boolean = false): Promise<VirtualAccountStateResponse> {
    return request(`/api/wallet/virtual-account${syncPending ? '?sync=1' : ''}`);
  },

  async getDvaBanks(): Promise<{
    success: boolean;
    banks: Array<{ name: string; code: string; slug?: string }>;
  }> {
    return request('/api/wallet/virtual-account/banks');
  },

  async provisionVirtualAccount(
    payload?:
      | string
      | {
          preferred_bank?: string;
          dva_consent?: boolean;
          bvn?: string;
          bank_code?: string;
          account_number?: string;
          force_retry?: boolean;
        }
  ): Promise<VirtualAccountStateResponse & { message: string }> {
    const body = typeof payload === 'string' ? { preferred_bank: payload } : payload || {};
    return request('/api/wallet/virtual-account/provision', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async getAdminKycSubmissions(params: {
    status?: string;
    level?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    submissions: KycSubmission[];
    metrics: {
      total: number;
      pending: number;
      approved: number;
      rejected: number;
      info_requested: number;
    };
    total?: number;
    page?: number;
    limit?: number;
    pages?: number;
    pagination?: { total: number; page: number; limit: number; pages: number };
  }> {
    const q = new URLSearchParams();
    if (params.status) q.append('status', params.status);
    if (params.level) q.append('level', params.level);
    if (params.search) q.append('search', params.search);
    if (params.page) q.append('page', String(params.page));
    if (params.limit) q.append('limit', String(params.limit));
    const queryString = q.toString() ? `?${q.toString()}` : '';
    return request(`/api/kyc/admin/submissions${queryString}`);
  },

  async getAdminKycSubmission(id: string): Promise<{
    success: boolean;
    submission: KycSubmission;
    user: User;
  }> {
    return request(`/api/kyc/admin/submissions/${id}`);
  },

  async reviewKycSubmission(id: string, data: {
    action: 'approve' | 'reject' | 'request_info';
    notes: string;
    rejection_reason?: string;
    additional_info_requested?: string;
  }): Promise<{
    success: boolean;
    message: string;
    submission: KycSubmission;
  }> {
    return request(`/api/kyc/admin/submissions/${id}/review`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getAdminKycProviderConfig(checkBalance: boolean = false): Promise<{
    success: boolean;
    message?: string;
    selected_provider: string;
    selected_provider_label: string;
    allow_fallback: boolean;
    providers: Array<{
      id: string;
      label: string;
      name: string;
      base_url: string;
      is_active: boolean;
      has_credentials: boolean;
      configured: boolean;
      selected: boolean;
      supports_balance_check: boolean;
      wallet_balance: number | null;
      currency: string | null;
      balance_status: string;
      balance_message: string | null;
    }>;
  }> {
    return request(`/api/kyc/admin/provider-config${checkBalance ? '?check_balance=1' : ''}`);
  },

  async updateAdminKycProviderConfig(provider: string): Promise<{
    success: boolean;
    message: string;
    selected_provider: string;
    selected_provider_label: string;
    allow_fallback: boolean;
    providers: Array<{
      id: string;
      label: string;
      name: string;
      base_url: string;
      is_active: boolean;
      has_credentials: boolean;
      configured: boolean;
      selected: boolean;
      supports_balance_check: boolean;
      wallet_balance: number | null;
      currency: string | null;
      balance_status: string;
      balance_message: string | null;
    }>;
  }> {
    return request('/api/kyc/admin/provider-config', {
      method: 'PUT',
      body: JSON.stringify({ provider }),
    });
  },

  async autoVerifyKycSubmission(id: string): Promise<{
    success: boolean;
    message: string;
    error_type?: string;
    provider?: string;
    provider_label?: string;
    id_type_checked?: string;
    dob_checked?: boolean;
    dob_matched?: boolean | null;
    reason_code?: string;
    verification_status?: string;
    name_match?: boolean;
    verified?: boolean;
    result: {
      verified: boolean;
      provider: string;
      provider_label?: string;
      id_type_checked?: string;
      reference: string;
      name_matched: boolean;
      dob_checked?: boolean;
      dob_matched?: boolean | null;
      reason_code?: string;
      registry_name?: string;
      timestamp: string;
    };
  }> {
    return request(`/api/kyc/admin/submissions/${id}/auto-verify`, {
      method: 'POST',
    });
  },

  async getAdminServiceSecurityRules(): Promise<{
    success: boolean;
    rules: ServiceSecurityRule[];
    can_edit?: boolean;
  }> {
    return request('/api/kyc/admin/service-rules');
  },

  async updateAdminServiceSecurityRule(key: string, data: {
    requires_pin?: boolean;
    min_kyc_level?: number;
    daily_limit?: number;
    description?: string;
  }): Promise<{
    success: boolean;
    message: string;
    rule: ServiceSecurityRule;
  }> {
    return request(`/api/kyc/admin/service-rules/${key}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  // ─── Stage 8 Support & Help Centre ─────────────────────────────────────────
  async getSupportTickets(status?: string, category?: string): Promise<{
    success: boolean;
    tickets: any[];
  }> {
    const q = new URLSearchParams();
    if (status) q.append('status', status);
    if (category) q.append('category', category);
    const queryString = q.toString() ? `?${q.toString()}` : '';
    return request(`/api/support/tickets${queryString}`);
  },

  async createSupportTicket(data: {
    subject: string;
    category: string;
    priority?: string;
    message: string;
    attachments?: any[];
  }): Promise<{
    success: boolean;
    message: string;
    ticket?: any;
    ticket_id?: number;
    ticket_reference?: string;
  }> {
    return request('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getSupportTicketDetails(id: string | number): Promise<{
    success: boolean;
    ticket: any;
    replies: any[];
  }> {
    return request(`/api/support/tickets/${id}`);
  },

  async replySupportTicket(id: string | number, message: string, isInternalNote?: boolean): Promise<{
    success: boolean;
    message: string;
    reply: any;
  }> {
    return request(`/api/support/tickets/${id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message, is_internal_note: !!isInternalNote }),
    });
  },

  async getAdminSupportTickets(params?: {
    status?: string;
    priority?: string;
    category?: string;
    search?: string;
  }): Promise<{
    success: boolean;
    tickets: any[];
    staff_agents?: Array<{ id: string | number; full_name: string; email: string; role: string }>;
    pagination?: { page: number; limit: number; total: number; total_pages: number };
    metrics: {
      total: number;
      open: number;
      in_progress: number;
      waiting_customer: number;
      resolved: number;
      closed: number;
      urgent?: number;
      unassigned?: number;
    };
  }> {
    const q = new URLSearchParams();
    if (params?.status) q.append('status', params.status);
    if (params?.priority) q.append('priority', params.priority);
    if (params?.category) q.append('category', params.category);
    if (params?.search) q.append('search', params.search);
    const queryString = q.toString() ? `?${q.toString()}` : '';
    return request(`/api/admin/support/tickets${queryString}`);
  },

  async updateSupportTicketStatus(id: string | number, data: {
    status?: string;
    priority?: string;
    assigned_to?: number | string | null;
  }): Promise<{
    success: boolean;
    message: string;
  }> {
    return request(`/api/admin/support/tickets/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async deleteAdminSupportTicket(id: string | number): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/support/tickets/${id}`, {
      method: 'DELETE',
    });
  },

  // ─── Stage 8 Global Settings Reconciliation (22 Categories) ───────────────
  async getAdminAllSettings(): Promise<{
    success: boolean;
    settings: Record<string, Record<string, any>>;
    categories: string[];
  }> {
    return request('/api/admin/settings/all');
  },

  async updateAdminSettingsCategory(category: string, values: Record<string, any>): Promise<{
    success: boolean;
    message: string;
    updated: number;
  }> {
    return request('/api/admin/settings/update', {
      method: 'POST',
      body: JSON.stringify({ category, values }),
    });
  },

  // ─── Stage 8 Notification Administration ──────────────────────────────────
  async getAdminNotificationOverview(): Promise<{
    success: boolean;
    metrics: {
      total_in_app: number;
      unread_in_app: number;
      total_broadcasts: number;
      active_announcements: number;
      email_logs_count: number;
      sms_logs_count: number;
      active_push_subscriptions?: number;
      push_sent?: number;
      push_failed?: number;
      push_pending?: number;
    };
    push_stats?: import('../types').AdminPushStats;
    recent_broadcasts: any[];
    recent_logs: any[];
  }> {
    return request('/api/admin/notifications/overview');
  },

  async getAdminPushStats(): Promise<{ success: boolean } & import('../types').AdminPushStats> {
    return request('/api/admin/notifications/push-stats');
  },

  async retryAdminPushDelivery(id: string): Promise<{
    success: boolean;
    retried: boolean;
    status: string;
    http_status?: number;
    attempts?: number;
    error?: string | null;
    message?: string;
  }> {
    return request(`/api/admin/notifications/push-deliveries/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async getAdminBroadcasts(): Promise<{
    success: boolean;
    broadcasts: any[];
  }> {
    return request('/api/admin/notifications/broadcasts');
  },

  async sendAdminBroadcast(data: {
    title: string;
    message: string;
    channel: string;
    target_role?: string;
    user_id?: string | number | null;
    type?: string;
  }): Promise<{
    success: boolean;
    message: string;
    recipient_count?: number;
    email_delivery?: {
      triggered: boolean;
      total_targeted: number;
      sent: number;
      failed: number;
      skipped_duplicates: number;
      errors?: string[];
    } | null;
  }> {
    return request('/api/admin/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async getAdminAnnouncements(): Promise<{
    success: boolean;
    announcements: any[];
  }> {
    return request('/api/admin/announcements');
  },

  async saveAdminAnnouncement(data: {
    id?: number | string;
    title: string;
    message?: string;
    content?: string;
    type?: string;
    category?: string;
    target_audience?: string;
    target_user_id?: string;
    service_category?: string;
    scheduled_at?: string | null;
    expires_at?: string | null;
    status?: 'published' | 'draft' | 'scheduled' | 'cancelled';
    is_active?: boolean | number;
    is_pinned?: boolean;
    start_date?: string;
    end_date?: string;
  }): Promise<{
    success: boolean;
    id?: string;
    message: string;
    announcement?: any;
    in_app_notifications_created?: number;
    push_delivery?: {
      users: number;
      targeted: number;
      sent: number;
      failed: number;
      expired: number;
      skipped: number;
    };
    email_delivery?: {
      triggered: boolean;
      reason?: string;
      total_targeted: number;
      sent: number;
      failed: number;
      skipped_duplicates: number;
      errors?: string[];
    };
  }> {
    return request('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async cancelAdminAnnouncement(id: string | number): Promise<{
    success: boolean;
    id: string;
    status: string;
    message: string;
  }> {
    return request(`/api/admin/announcements/${encodeURIComponent(String(id))}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async retryAdminAnnouncementEmails(id: string | number): Promise<{
    success: boolean;
    message: string;
    email_delivery?: {
      total_targeted: number;
      sent: number;
      failed: number;
      skipped_duplicates: number;
      errors?: string[];
    };
  }> {
    return request(`/api/admin/announcements/${id}/retry-emails`, {
      method: 'POST',
    });
  },

  async deleteAdminAnnouncement(id: string | number): Promise<{
    success: boolean;
    message: string;
  }> {
    return request(`/api/admin/announcements/${id}`, {
      method: 'DELETE',
    });
  },

  // ─── Centralized Service Availability & Incident Notifications ──────────
  async getPublicServiceAvailability(): Promise<{
    success: boolean;
    catalog_version: string;
    telecom_categories: Record<string, boolean>;
    available_telecom_categories: string[];
    available_airtime_networks: string[];
    available_data_networks: string[];
    active_counts: Record<string, number>;
  }> {
    return request('/api/availability/public');
  },

  async getAdminAvailabilityOverview(params?: {
    bucket?: string;
    domain?: string;
    search?: string;
  }): Promise<{ success: boolean } & import('../types').ServiceAvailabilityOverview> {
    const q = new URLSearchParams();
    if (params?.bucket) q.set('bucket', params.bucket);
    if (params?.domain) q.set('domain', params.domain);
    if (params?.search) q.set('search', params.search);
    const qs = q.toString();
    return request(`/api/admin/availability/overview${qs ? `?${qs}` : ''}`);
  },

  async updateAdminServiceAvailability(payload: {
    service_domain: string;
    service_key: string;
    admin_status: string;
    reason?: string;
  }): Promise<{ success: boolean; message: string; catalog_version?: string; state?: any }> {
    return request('/api/admin/availability/status', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async markAdminServiceRecovered(payload: {
    service_domain: string;
    service_key: string;
    note?: string;
  }): Promise<{ success: boolean; message: string; state?: any }> {
    return request('/api/admin/availability/mark-recovered', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminAvailabilityEvents(domain: string, key: string, limit = 40): Promise<{
    success: boolean;
    events: import('../types').ServiceAvailabilityEventItem[];
  }> {
    const q = new URLSearchParams({ domain, key, limit: String(limit) });
    return request(`/api/admin/availability/events?${q.toString()}`);
  },

  async runAdminProviderHealthCheck(): Promise<{
    success: boolean;
    checked_at: string;
    providers: Record<string, any>;
    note?: string;
  }> {
    return request('/api/admin/availability/health-check', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async syncAdminUlamadataMonitor(): Promise<{
    success: boolean;
    message?: string;
    provider_health?: string;
    last_synced_at?: string | null;
    next_scheduled_at?: string | null;
    newly_discovered?: number;
    updated_prices?: number;
    auto_disabled?: number;
    auto_reactivated?: number;
    below_cost_paused?: number;
    missing_upstream?: number;
    pending_reconciliation?: number;
    wallet_balance?: number | null;
    cron_stale?: boolean;
    last_error?: string | null;
  }> {
    return request('/api/admin/availability/ulamadata-sync', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async runAdminAvailabilityHealthCheck(): Promise<{
    success: boolean;
    checked_at: string;
    providers: Record<string, any>;
    note?: string;
  }> {
    return this.runAdminProviderHealthCheck();
  },

  async getAdminAvailabilityNotificationsOverview(params?: {
    view?: string;
    search?: string;
  }): Promise<{ success: boolean } & import('../types').AvailabilityNotificationOverview> {
    const q = new URLSearchParams();
    if (params?.view) q.set('view', params.view);
    if (params?.search) q.set('search', params.search);
    const qs = q.toString();
    return request(`/api/admin/availability/notifications/overview${qs ? `?${qs}` : ''}`);
  },

  async saveAdminAvailabilityNotificationSettings(
    settings: Partial<import('../types').AvailabilityNotificationSettings>
  ): Promise<{
    success: boolean;
    message: string;
    settings: import('../types').AvailabilityNotificationSettings;
  }> {
    return request('/api/admin/availability/notifications/settings', {
      method: 'POST',
      body: JSON.stringify(settings),
    });
  },

  async updateAdminAvailabilityNotificationSettings(
    settings: Partial<import('../types').AvailabilityNotificationSettings>
  ): Promise<{
    success: boolean;
    message: string;
    settings: import('../types').AvailabilityNotificationSettings;
  }> {
    return this.saveAdminAvailabilityNotificationSettings(settings);
  },

  async markAdminAvailabilityIncidentRead(id: string): Promise<{ success: boolean; id: string; is_read: boolean }> {
    return request(`/api/admin/availability/notifications/incidents/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async markAllAdminAvailabilityIncidentsRead(): Promise<{ success: boolean; marked_all: boolean }> {
    return request('/api/admin/availability/notifications/mark-all-read', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async retryAdminAvailabilityDelivery(id: string): Promise<{
    success: boolean;
    status: string;
    message?: string;
  }> {
    return request(`/api/admin/availability/notifications/deliveries/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async processAdminAvailabilityNotificationQueue(): Promise<{
    success: boolean;
    message?: string;
    reminders_sent?: number;
    retries_attempted?: number;
    retries_succeeded?: number;
  }> {
    return request('/api/admin/availability/notifications/process-queue', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // ─── Stage 8 Detailed 11 Reports ──────────────────────────────────────────
  async getDetailedReportsAdmin(): Promise<{
    success: boolean;
    reports: {
      generated_at: string;
      customer_report: any;
      transaction_report: any;
      wallet_report: any;
      payment_report: any[];
      payment_summary?: any;
      nin_service_report: any;
      telecom_report: any;
      printing_report?: {
        summary: {
          total_orders: number;
          completed_orders: number;
          active_orders: number;
          cancelled_or_rejected_orders: number;
          total_revenue: number;
          total_cost: number;
          gross_profit: number;
          outstanding_balance: number;
        };
        categories: Array<{ category: string; orders_count: number; revenue: number; cost: number }>;
        payment_channels: Array<{ channel: string; payment_count: number; collected_amount: number }>;
      };
      provider_expenditure_report: any;
      profit_report: any;
      manual_funding_report: any;
      kyc_report: any;
      staff_activity_report: any;
    };
  }> {
    return request('/api/admin/reports/detailed');
  },

  // ─── Production Cleanup & Footprints Monitoring ───────────────────────────
  async getFootprints(params: {
    category?: string;
    status?: string;
    search?: string;
    start_date?: string;
    end_date?: string;
    limit?: number;
    page?: number;
  } = {}): Promise<{
    success: boolean;
    footprints: ActivityFootprint[];
    total?: number;
    page?: number;
    limit?: number;
    pages?: number;
    pagination?: {
      total: number;
      page: number;
      limit: number;
      pages: number;
    };
  }> {
    const query = new URLSearchParams();
    if (params.category && params.category !== 'all') query.set('category', params.category);
    if (params.status && params.status !== 'all') query.set('status', params.status);
    if (params.search) query.set('search', params.search);
    if (params.start_date) query.set('start_date', params.start_date);
    if (params.end_date) query.set('end_date', params.end_date);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.page) query.set('page', String(params.page));
    const qs = query.toString();
    return request(`/api/admin/footprints${qs ? `?${qs}` : ''}`);
  },

  async getFootprintStats(): Promise<{
    success: boolean;
    stats: FootprintStats;
    recent?: ActivityFootprint[];
    recent_activities?: ActivityFootprint[];
  }> {
    return request('/api/admin/footprints/stats');
  },

  /**
   * Bearer-authenticated CSV download (never embeds JWT in URL query string).
   */
  async downloadFootprintsCsv(params: {
    category?: string;
    status?: string;
    search?: string;
    start_date?: string;
    end_date?: string;
  } = {}): Promise<{ blob: Blob; filename: string }> {
    const token = getStoredToken();
    const query = new URLSearchParams();
    if (params.category && params.category !== 'all') query.set('category', params.category);
    if (params.status && params.status !== 'all') query.set('status', params.status);
    if (params.search) query.set('search', params.search);
    if (params.start_date) query.set('start_date', params.start_date);
    if (params.end_date) query.set('end_date', params.end_date);
    const qs = query.toString();
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch(`/api/admin/footprints/export${qs ? `?${qs}` : ''}`, { method: 'GET', headers });
    if (!response.ok) {
      let msg = `Failed to export footprints (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.message) msg = errJson.message;
      } catch {
      }
      throw new ApiError(msg, { statusCode: response.status });
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
    const filename = match && match[1] ? decodeURIComponent(match[1].replace(/["']/g, '').trim()) : 'hambaktech_footprints.csv';
    return { blob: await response.blob(), filename };
  },

  async createAdminCustomer(payload: AdminCreateCustomerPayload): Promise<{
    success: boolean;
    message: string;
    user: any;
    wallet: any;
  }> {
    return request('/api/admin/customers/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async uploadLogo(payload: {
    file_base64?: string;
    file_name?: string;
    mime_type?: string;
    image_url?: string;
  }): Promise<{
    success: boolean;
    message: string;
    logo_url: string;
  }> {
    return request('/api/admin/settings/upload-logo', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async removeLogo(): Promise<{
    success: boolean;
    message: string;
    logo_url: string;
  }> {
    return request('/api/admin/settings/remove-logo', {
      method: 'POST',
    });
  },

  // ─── Stage 3: Manual NIN & BVN Modifications ──────────────────────────────
  async getModificationServices(): Promise<{
    success: boolean;
    nin_modification: import('../types').ModificationServiceItem[];
    bvn_modification: import('../types').ModificationServiceItem[];
    counts: { nin: number; bvn: number };
    execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  }> {
    return request(ctxUrl('/api/modifications/services', '/api/admin/ops/modifications/services'));
  },

  async getModificationBvnTypes(refresh = false): Promise<{
    success: boolean;
    bvn_types: import('../types').ModificationBvnTypeItem[];
    count: number;
    live_synced: boolean;
    sync_note?: string;
    execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  }> {
    const suffix = refresh ? '?refresh=1' : '';
    return request(ctxUrl(`/api/modifications/bvn-types${suffix}`, `/api/admin/ops/modifications/bvn-types${suffix}`));
  },

  async uploadModificationDocument(file: File, docKey: string, serviceKey?: string): Promise<{
    success: boolean;
    message: string;
    document: import('../types').ModificationDocumentAttachment;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('doc_key', docKey);
    if (serviceKey) {
      fd.append('service_key', serviceKey);
    }
    return request('/api/modifications/upload-document', {
      method: 'POST',
      body: fd,
      timeoutMs: 60000,
    });
  },

  async submitModificationRequest(payload: {
    identity_type: 'NIN' | 'BVN';
    service_key: string;
    tier_key?: string;
    provider_id?: string;
    fields: Record<string, any>;
    document_ids?: Record<string, string>;
    supporting_documents?: Array<{ id: string; doc_key: string }>;
    consent: boolean;
    pin?: string;
    idempotency_key: string;
  }): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
    pending?: boolean;
    status?: string;
    balance_after?: number;
    newBalance?: number;
    payment_reference?: string;
    provider_reference?: string;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(payload.idempotency_key);
    return request(ctxUrl('/api/modifications/submit', '/api/admin/ops/modifications/submit'), {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify(payload),
      timeoutMs: 45000,
    });
  },

  async getModificationHistory(params: {
    identity_type?: 'NIN' | 'BVN' | 'ALL';
    status?: string;
    search?: string;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    count: number;
    requests: import('../types').ModificationRequestItem[];
  }> {
    const q = new URLSearchParams();
    if (params.identity_type) q.set('identity_type', params.identity_type);
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.search) q.set('search', params.search);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/modifications/history${qs ? `?${qs}` : ''}`);
  },

  async pollModificationStatus(id: string): Promise<{
    success: boolean;
    message: string;
    updated: boolean;
    request: import('../types').ModificationRequestItem;
    refund?: any;
  }> {
    return request(`/api/modifications/${encodeURIComponent(id)}/poll`, {
      method: 'POST',
    });
  },

  async submitModificationAdditionalInfo(id: string, payload: {
    note?: string;
    document_ids?: Record<string, string>;
  }): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
  }> {
    return request(`/api/modifications/${encodeURIComponent(id)}/submit-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async fetchProtectedDocumentBlob(url: string): Promise<string> {
    const token = getStoredToken();
    const res = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let errMsg = 'Unable to load protected document.';
      try {
        const json = await res.json();
        if (json?.message) {
          errMsg = sanitizeClientFacingError(String(json.message), url, json);
        }
      } catch {
      }
      throw new Error(errMsg);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async downloadProtectedFile(url: string, filename: string): Promise<void> {
    const blobUrl = await this.fetchProtectedDocumentBlob(url);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || 'document.pdf';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
      }
    }, 5000);
  },

  // Admin Modification Endpoints
  async getAdminModifications(params: {
    identity_type?: 'NIN' | 'BVN' | 'ALL';
    status?: string;
    service_key?: string;
    provider_id?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    requests: import('../types').ModificationRequestItem[];
    pagination: { total: number; page: number; limit: number; total_pages: number };
    stats: import('../types').ModificationAdminStats;
  }> {
    const q = new URLSearchParams();
    if (params.identity_type) q.set('identity_type', params.identity_type);
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.service_key && params.service_key !== 'all') q.set('service_key', params.service_key);
    if (params.provider_id && params.provider_id !== 'all') q.set('provider_id', params.provider_id);
    if (params.date_from) q.set('date_from', params.date_from);
    if (params.date_to) q.set('date_to', params.date_to);
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', String(params.page));
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/admin/modifications${qs ? `?${qs}` : ''}`);
  },

  async getAdminModificationDetail(id: string): Promise<{
    success: boolean;
    request: import('../types').ModificationRequestItem;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}`);
  },

  async pollAdminModificationStatus(id: string): Promise<{
    success: boolean;
    message: string;
    updated: boolean;
    request: import('../types').ModificationRequestItem;
    refund?: any;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/poll`, {
      method: 'POST',
    });
  },

  async updateAdminModificationRequest(id: string, payload: {
    status: string;
    provider_remarks?: string;
    admin_notes?: string;
    requested_corrections?: string;
    estimated_completion_text?: string;
    trigger_refund?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
    refund?: any;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/update`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminModificationStaff(): Promise<{
    success: boolean;
    staff: import('../types').StaffAssigneeItem[];
  }> {
    return request('/api/admin/modifications/staff');
  },

  async assignAdminModification(
    id: string,
    staffId: string,
    setAssignedStatus = true
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ staff_id: staffId, set_assigned_status: setAssignedStatus }),
    });
  },

  async updateAdminModificationChecklist(
    id: string,
    checklist: Record<string, { status: string; note?: string }>
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/checklist`, {
      method: 'POST',
      body: JSON.stringify({ checklist }),
    });
  },

  async reviewAdminModificationInfo(
    id: string,
    payload: {
      decision: 'approve' | 'request_more' | 'reject';
      remarks?: string;
      next_status?: 'under_review' | 'assigned' | 'processing';
    }
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
    refund?: any;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/review-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async retryAdminModificationResult(id: string): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/retry-result`, {
      method: 'POST',
    });
  },

  async uploadAdminModificationResultDocument(
    id: string,
    formData: FormData
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').ModificationRequestItem;
  }> {
    return request(`/api/admin/modifications/${encodeURIComponent(id)}/result-document`, {
      method: 'POST',
      body: formData,
    });
  },

  async getAdminModificationServices(): Promise<{
    success: boolean;
    nin_modification: import('../types').ModificationServiceItem[];
    bvn_modification: import('../types').ModificationServiceItem[];
    services: import('../types').ModificationServiceItem[];
  }> {
    return request('/api/admin/modifications/services');
  },

  async updateAdminModificationService(key: string, payload: Partial<import('../types').ModificationServiceItem>): Promise<{
    success: boolean;
    message: string;
    service: import('../types').ModificationServiceItem;
  }> {
    return request(`/api/admin/modifications/services/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async getAdminModificationBvnTypes(refresh = false): Promise<{
    success: boolean;
    bvn_types: import('../types').ModificationBvnTypeItem[];
    live_synced: boolean;
    sync_note?: string;
  }> {
    return request(`/api/admin/modifications/bvn-types${refresh ? '?refresh=1' : ''}`);
  },

  async createAdminModificationBvnType(payload: {
    enrollment_type: string;
    label: string;
    wholesale_cost: number;
    selling_price: number;
    is_active?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    bvn_type: import('../types').ModificationBvnTypeItem;
  }> {
    return request('/api/admin/modifications/bvn-types', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateAdminModificationBvnType(id: string, payload: {
    label?: string;
    selling_price?: number;
    wholesale_cost?: number;
    is_active?: boolean;
  }): Promise<{
    success: boolean;
    message: string;
    bvn_type: import('../types').ModificationBvnTypeItem;
  }> {
    return request(`/api/admin/modifications/bvn-types/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async syncAdminModificationCatalog(): Promise<{
    success: boolean;
    message: string;
    updated_services: number;
    bvn_types_count: number;
    bvn_live_synced: boolean;
    sync_note?: string;
  }> {
    return request('/api/admin/modifications/sync-catalog', {
      method: 'POST',
    });
  },

  // Stage 4 — HAMBAK Enrolment Centre (Customer Endpoints)
  async getEnrolmentServices(): Promise<{
    success: boolean;
    services: import('../types').EnrolmentServiceItem[];
    count: number;
    execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  }> {
    return request(ctxUrl('/api/enrolments/services', '/api/admin/ops/enrolments/services'));
  },

  async uploadEnrolmentDocument(
    file: File,
    docKey: string,
    serviceKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    document: import('../types').ModificationDocumentAttachment;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('doc_key', docKey);
    if (serviceKey) {
      fd.append('service_key', serviceKey);
    }
    return request('/api/enrolments/upload-document', {
      method: 'POST',
      body: fd,
      timeoutMs: 60000,
    });
  },

  async submitEnrolmentOrder(payload: {
    service_key: string;
    provider_id?: string;
    fields: Record<string, any>;
    document_ids?: Record<string, string>;
    supporting_documents?: Array<{ id: string; doc_key: string }>;
    consent: boolean;
    pin?: string;
    idempotency_key: string;
  }): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
    pending?: boolean;
    status?: string;
    balance_after?: number;
    newBalance?: number;
    payment_reference?: string;
    provider_reference?: string;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(payload.idempotency_key);
    return request(ctxUrl('/api/enrolments/submit', '/api/admin/ops/enrolments/submit'), {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify(payload),
      timeoutMs: 45000,
    });
  },

  async getEnrolmentHistory(params: {
    status?: string;
    search?: string;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    count: number;
    orders: import('../types').EnrolmentOrderItem[];
  }> {
    const q = new URLSearchParams();
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.search) q.set('search', params.search);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/enrolments/history${qs ? `?${qs}` : ''}`);
  },

  async getEnrolmentOrderStatus(id: string): Promise<{
    success: boolean;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/enrolments/${encodeURIComponent(id)}/status`);
  },

  async pollEnrolmentStatus(id: string): Promise<{
    success: boolean;
    message: string;
    updated: boolean;
    order: import('../types').EnrolmentOrderItem;
    refund?: any;
  }> {
    return request(`/api/enrolments/${encodeURIComponent(id)}/poll`, {
      method: 'POST',
    });
  },

  async submitEnrolmentAdditionalInfo(
    id: string,
    payload: {
      note?: string;
      document_ids?: Record<string, string>;
    }
  ): Promise<{
    success: boolean;
    message: string;
    review_state?: string;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/enrolments/${encodeURIComponent(id)}/submit-additional-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Stage 4 — HAMBAK Enrolment Centre (Admin Endpoints)
  async getAdminEnrolments(params: {
    service_key?: string;
    status?: string;
    provider_id?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    orders: import('../types').EnrolmentOrderItem[];
    pagination: { total: number; page: number; limit: number; total_pages: number };
    stats: import('../types').EnrolmentAdminStats;
  }> {
    const q = new URLSearchParams();
    if (params.service_key && params.service_key !== 'ALL') q.set('service_key', params.service_key);
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.provider_id && params.provider_id !== 'all') q.set('provider_id', params.provider_id);
    if (params.date_from) q.set('date_from', params.date_from);
    if (params.date_to) q.set('date_to', params.date_to);
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', String(params.page));
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/admin/enrolments${qs ? `?${qs}` : ''}`);
  },

  async getAdminEnrolmentDetail(id: string): Promise<{
    success: boolean;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}`);
  },

  async pollAdminEnrolmentStatus(id: string): Promise<{
    success: boolean;
    message: string;
    updated: boolean;
    order: import('../types').EnrolmentOrderItem;
    refund?: any;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/poll`, {
      method: 'POST',
    });
  },

  async updateAdminEnrolmentOrder(
    id: string,
    payload: {
      status: string;
      provider_remarks?: string;
      admin_notes?: string;
      requested_corrections?: string;
      estimated_completion_text?: string;
      trigger_refund?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
    refund?: any;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/update`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminEnrolmentStaff(): Promise<{
    success: boolean;
    staff: import('../types').StaffAssigneeItem[];
  }> {
    return request('/api/admin/enrolments/staff');
  },

  async assignAdminEnrolment(
    id: string,
    staffId: string,
    setAssignedStatus = true
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ staff_id: staffId, set_assigned_status: setAssignedStatus }),
    });
  },

  async updateAdminEnrolmentChecklist(
    id: string,
    checklist: Record<string, { status: string; note?: string }>
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/checklist`, {
      method: 'POST',
      body: JSON.stringify({ checklist }),
    });
  },

  async reviewAdminEnrolmentInfo(
    id: string,
    payload: {
      decision: 'approve' | 'request_more' | 'reject';
      remarks?: string;
      next_status?: 'under_review' | 'assigned' | 'processing';
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
    refund?: any;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/review-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Phase 4 — Verified Async Clearance, Validation, Personalisation & NPC Services
  async getAdditionalServicesCatalog(): Promise<{
    success: boolean;
    services: import('../types').AdditionalServiceCatalogItem[];
    count: number;
    unverified_services: import('../types').UnverifiedServiceNotice[];
    execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  }> {
    return request(ctxUrl('/api/additional-services/catalog', '/api/admin/ops/additional-services/catalog'));
  },

  async uploadAdditionalServiceDocument(
    file: File,
    docKey: string,
    serviceKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    document: import('../types').ModificationDocumentAttachment;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('doc_key', docKey);
    if (serviceKey) {
      fd.append('service_key', serviceKey);
    }
    return request('/api/additional-services/upload', {
      method: 'POST',
      body: fd,
      timeoutMs: 60000,
    });
  },

  async submitAdditionalServiceRequest(payload: {
    service_key: string;
    provider_id?: string;
    fields: Record<string, any>;
    document_ids?: Record<string, string>;
    supporting_documents?: Array<{ id: string; doc_key: string }>;
    consent: boolean;
    pin?: string;
    idempotency_key: string;
  }): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
    pending?: boolean;
    status?: string;
    balance_after?: number;
    newBalance?: number;
    payment_reference?: string;
    provider_reference?: string;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(payload.idempotency_key);
    return request(ctxUrl('/api/additional-services/submit', '/api/admin/ops/additional/submit'), {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify(payload),
      timeoutMs: 45000,
    });
  },

  async getAdditionalServiceHistory(params: {
    status?: string;
    service_key?: string;
    search?: string;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    count: number;
    requests: import('../types').AdditionalServiceRequest[];
  }> {
    const q = new URLSearchParams();
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.service_key && params.service_key !== 'all') q.set('service_key', params.service_key);
    if (params.search) q.set('search', params.search);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/additional-services/history${qs ? `?${qs}` : ''}`);
  },

  async getAdditionalServiceStatus(id: string): Promise<{
    success: boolean;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/additional-services/${encodeURIComponent(id)}/status`);
  },

  async pollAdditionalServiceStatus(id: string): Promise<{
    success: boolean;
    message: string;
    updated: boolean;
    request: import('../types').AdditionalServiceRequest;
    refund?: any;
  }> {
    return request(`/api/additional-services/${encodeURIComponent(id)}/poll`, {
      method: 'POST',
    });
  },

  async submitAdditionalServiceInfo(
    id: string,
    payload: {
      note?: string;
      document_ids?: Record<string, string>;
    }
  ): Promise<{
    success: boolean;
    message: string;
    review_state?: string;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/additional-services/${encodeURIComponent(id)}/submit-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async submitBatchNinValidation(payload: {
    nins_text?: string;
    nins?: string[];
    sub_type?: string;
    provider_id?: string;
    consent: boolean;
    pin?: string;
    idempotency_key: string;
  }): Promise<{
    success: boolean;
    message: string;
    batch_id: string;
    submitted_count: number;
    accepted_count: number;
    completed_count: number;
    pending_count: number;
    failed_refunded_count: number;
    duplicates_ignored: number;
    invalid_count: number;
    invalid_tokens?: string[];
    unit_price: number;
    total_charged: number;
    refunded_amount?: number;
    requests: import('../types').AdditionalServiceRequest[];
    balance_after?: number | null;
    newBalance?: number | null;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(payload.idempotency_key);
    return request(ctxUrl('/api/additional-services/validation/batch', '/api/admin/ops/additional/validation/batch'), {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify(payload),
      timeoutMs: 120000,
    });
  },

  async submitBatchAdditionalService(payload: {
    service_key: 'ipe_clearance' | 'nin_personalization' | 'nin_personalization_2' | 'personalization' | 'personalization_2';
    tracking_ids_text?: string;
    tracking_ids?: string[];
    sub_type?: string;
    type?: string;
    provider_id?: string;
    consent: boolean;
    pin?: string;
    idempotency_key: string;
  }): Promise<{
    success: boolean;
    message: string;
    batch_id: string;
    service_key: string;
    submitted_count: number;
    accepted_count: number;
    completed_count: number;
    pending_count: number;
    failed_count?: number;
    failed_refunded_count: number;
    duplicates_ignored: number;
    invalid_count: number;
    invalid_tokens?: string[];
    unit_price: number;
    total_charged: number;
    refunded_amount?: number;
    requests: import('../types').AdditionalServiceRequest[];
    balance_after?: number | null;
    newBalance?: number | null;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(payload.idempotency_key);
    return request(ctxUrl('/api/additional-services/batch', '/api/admin/ops/additional/batch'), {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify(payload),
      timeoutMs: 120000,
    });
  },

  async manualCheckNinValidation(nin: string): Promise<{
    success: boolean;
    found: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest | null;
    lookup: {
      nin: string;
      status: string;
      sent_at?: string | null;
      name?: string | null;
      dob?: string | null;
      tracking_id?: string | null;
      reply?: string | null;
      has_photo?: boolean;
      photo?: string | null;
      result_photo_document?: import('../types').ResultDocumentMeta | null;
    };
  }> {
    return request('/api/additional-services/validation/check-nin', {
      method: 'POST',
      body: JSON.stringify({ nin }),
      timeoutMs: 45000,
    });
  },

  async manualCheckByTracking(payload: {
    tracking_id: string;
    service_group?: 'ipe_clearance' | 'modification_clearance' | 'personalization' | 'all';
    service_key?: string;
  }): Promise<{
    success: boolean;
    found: boolean;
    source?: 'ledger' | 'thegreendome_live' | string;
    message?: string;
    request: import('../types').AdditionalServiceRequest | null;
    lookup: {
      service_group: string;
      service_key: string;
      tracking_id: string;
      new_tracking_id?: string | null;
      name?: string | null;
      nin?: string | null;
      dob?: string | null;
      date?: string | null;
      status: string;
      is_express?: boolean;
      reply?: string | null;
      has_photo?: boolean;
      photo?: string | null;
      result_photo_document?: import('../types').ResultDocumentMeta | null;
      report_layout?: string | null;
    };
  }> {
    return request('/api/additional-services/check-tracking', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 95000,
    });
  },

  // Phase 4 Admin Additional & Clearance Services Endpoints
  async getAdminAdditionalServices(params: {
    status?: string;
    service_key?: string;
    provider_id?: string;
    date_from?: string;
    date_to?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    requests: import('../types').AdditionalServiceRequest[];
    pagination: { total: number; page: number; limit: number; total_pages: number };
    stats: import('../types').AdditionalServicesAdminStats;
  }> {
    const q = new URLSearchParams();
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.service_key && params.service_key !== 'all') q.set('service_key', params.service_key);
    if (params.provider_id && params.provider_id !== 'all') q.set('provider_id', params.provider_id);
    if (params.date_from) q.set('date_from', params.date_from);
    if (params.date_to) q.set('date_to', params.date_to);
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', String(params.page));
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/admin/additional-services${qs ? `?${qs}` : ''}`);
  },

  async getAdminAdditionalServiceDetail(id: string): Promise<{
    success: boolean;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}`);
  },

  async pollAdminAdditionalServiceStatus(id: string): Promise<{
    success: boolean;
    message: string;
    updated: boolean;
    request: import('../types').AdditionalServiceRequest;
    refund?: any;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/poll`, {
      method: 'POST',
    });
  },

  async updateAdminAdditionalServiceRequest(
    id: string,
    payload: {
      status: string;
      provider_remarks?: string;
      admin_notes?: string;
      requested_corrections?: string;
      estimated_completion_text?: string;
      trigger_refund?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
    refund?: any;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/update`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async retryAdminAdditionalServiceResult(id: string): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/retry-result`, {
      method: 'POST',
    });
  },

  async uploadAdminAdditionalServiceResultDocument(
    id: string,
    formData: FormData
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/result-document`, {
      method: 'POST',
      body: formData,
    });
  },

  async getAdminAdditionalServicesCatalog(): Promise<{
    success: boolean;
    services: import('../types').AdditionalServiceCatalogItem[];
    unverified_services: import('../types').UnverifiedServiceNotice[];
  }> {
    return request('/api/admin/additional-services/services');
  },

  async updateAdminAdditionalServiceConfig(
    key: string,
    payload: Partial<import('../types').AdditionalServiceCatalogItem>
  ): Promise<{
    success: boolean;
    message: string;
    service: import('../types').AdditionalServiceCatalogItem;
  }> {
    return request(`/api/admin/additional-services/services/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async syncAdminAdditionalServicesCatalog(): Promise<{
    success: boolean;
    message: string;
    updated_services: number;
  }> {
    return request('/api/admin/additional-services/sync-catalog', {
      method: 'POST',
    });
  },

  async getAdminAdditionalServiceStaff(): Promise<{
    success: boolean;
    staff: import('../types').StaffAssigneeItem[];
  }> {
    return request('/api/admin/additional-services/staff');
  },

  async assignAdminAdditionalService(
    id: string,
    staffId: string,
    setAssignedStatus = true
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ staff_id: staffId, set_assigned_status: setAssignedStatus }),
    });
  },

  async updateAdminAdditionalServiceChecklist(
    id: string,
    checklist: Record<string, { status: string; note?: string }>
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/checklist`, {
      method: 'POST',
      body: JSON.stringify({ checklist }),
    });
  },

  async reviewAdminAdditionalServiceInfo(
    id: string,
    payload: {
      decision: 'approve' | 'request_more' | 'reject';
      remarks?: string;
      next_status?: 'under_review' | 'assigned' | 'processing';
    }
  ): Promise<{
    success: boolean;
    message: string;
    request: import('../types').AdditionalServiceRequest;
    refund?: any;
  }> {
    return request(`/api/admin/additional-services/${encodeURIComponent(id)}/review-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async retryAdminEnrolmentResult(id: string): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/retry-result`, {
      method: 'POST',
    });
  },

  async uploadAdminEnrolmentResultDocument(
    id: string,
    formData: FormData
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').EnrolmentOrderItem;
  }> {
    return request(`/api/admin/enrolments/${encodeURIComponent(id)}/result-document`, {
      method: 'POST',
      body: formData,
    });
  },

  async getAdminEnrolmentServices(): Promise<{
    success: boolean;
    services: import('../types').EnrolmentServiceItem[];
    unverified_services: import('../types').EnrolmentUnverifiedNotice[];
  }> {
    return request('/api/admin/enrolments/services');
  },

  async updateAdminEnrolmentService(
    key: string,
    payload: Partial<import('../types').EnrolmentServiceItem>
  ): Promise<{
    success: boolean;
    message: string;
    service: import('../types').EnrolmentServiceItem;
  }> {
    return request(`/api/admin/enrolments/services/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async uploadAdminEnrolmentSample(
    serviceKey: string,
    file: File,
    title: string,
    description = ''
  ): Promise<{
    success: boolean;
    message: string;
    sample: import('../types').EnrolmentSampleDocument;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', title);
    if (description) {
      fd.append('description', description);
    }
    return request(`/api/admin/enrolments/services/${encodeURIComponent(serviceKey)}/sample`, {
      method: 'POST',
      body: fd,
      timeoutMs: 60000,
    });
  },

  async deleteAdminEnrolmentSample(id: string): Promise<{
    success: boolean;
    deleted: boolean;
    message: string;
  }> {
    return request(`/api/admin/enrolments/samples/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async syncAdminEnrolmentCatalog(): Promise<{
    success: boolean;
    message: string;
    updated_services: number;
  }> {
    return request('/api/admin/enrolments/sync-catalog', {
      method: 'POST',
    });
  },

  // ---------------------------------------------------------------------------
  // Phase 11 — Referral, Rewards, Points, Cash Withdrawal, PIN & Security Admin
  // ---------------------------------------------------------------------------
  async getReferralPublicConfig(): Promise<{
    success: boolean;
    program: import('../types').ReferralPublicProgram;
    pin_policy: import('../types').PinPolicy;
  }> {
    return request('/api/referrals/public-config');
  },

  async validateReferralCode(code: string): Promise<{
    success: boolean;
    valid: boolean;
    code?: string;
    referrer_name_masked?: string;
    program?: import('../types').ReferralPublicProgram;
    message?: string;
  }> {
    return request(`/api/referrals/validate-code?code=${encodeURIComponent(code)}`);
  },

  async getReferralDashboard(): Promise<
    { success: boolean } & import('../types').ReferralDashboardData
  > {
    return request('/api/referrals/dashboard');
  },

  async convertReferralToWallet(
    amount: number,
    pin: string,
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    converted_amount: number;
    fee_amount?: number;
    net_credited?: number;
    new_wallet_balance?: number;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/referrals/convert-to-wallet', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        amount,
        pin,
        transaction_pin: pin,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async convertReferralPoints(
    points: number,
    pin: string,
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    points_converted: number;
    naira_credited: number;
    new_wallet_balance?: number;
  }> {
    const idemp = withIdempotency(idempotencyKey);
    return request('/api/referrals/convert-points', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        points,
        pin,
        transaction_pin: pin,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async listCustomerWithdrawals(): Promise<{
    success: boolean;
    withdrawals: import('../types').ReferralWithdrawalItem[];
  }> {
    return request('/api/referrals/withdrawals');
  },

  async requestReferralWithdrawal(
    payload: {
      amount: number;
      bank_name: string;
      account_number: string;
      account_name: string;
      pin: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    withdrawal: import('../types').ReferralWithdrawalItem;
  }> {
    const idemp = withIdempotency(idempotencyKey || payload.idempotency_key);
    return request('/api/referrals/withdrawals', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...payload,
        transaction_pin: payload.pin,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async cancelReferralWithdrawal(id: string): Promise<{
    success: boolean;
    message: string;
  }> {
    return request(`/api/referrals/withdrawals/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // Admin & Super Admin Referrals
  async getAdminReferralOverview(): Promise<{
    success: boolean;
    config: import('../types').ReferralProgramConfig;
    campaigns: import('../types').ReferralCampaign[];
    tiers: import('../types').ReferralTier[];
    referrals: import('../types').ReferralRecordItem[];
    rewards: import('../types').ReferralRewardItem[];
    audit_logs: any[];
    report: import('../types').ReferralGrowthReport;
  }> {
    return request('/api/admin/referrals/overview');
  },

  async updateAdminReferralConfig(
    config: Partial<import('../types').ReferralProgramConfig>
  ): Promise<{
    success: boolean;
    message: string;
    config: import('../types').ReferralProgramConfig;
  }> {
    return request('/api/admin/referrals/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  },

  async saveAdminReferralCampaign(
    payload: Partial<import('../types').ReferralCampaign>,
    id?: string
  ): Promise<{ success: boolean; message: string; campaign: import('../types').ReferralCampaign }> {
    return request(id ? `/api/admin/referrals/campaigns/${encodeURIComponent(id)}` : '/api/admin/referrals/campaigns', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminReferralCampaign(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/referrals/campaigns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async saveAdminReferralTier(
    payload: Partial<import('../types').ReferralTier>,
    id?: string
  ): Promise<{ success: boolean; message: string; tier: import('../types').ReferralTier }> {
    return request(id ? `/api/admin/referrals/tiers/${encodeURIComponent(id)}` : '/api/admin/referrals/tiers', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminReferralTier(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/referrals/tiers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async adminReferralRewardAction(
    id: string,
    action: 'settle' | 'reverse' | 'flag',
    reason?: string
  ): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/referrals/rewards/${encodeURIComponent(id)}/action`, {
      method: 'POST',
      body: JSON.stringify({ action, reason }),
    });
  },

  async adminUpdateReferralStatus(
    id: string,
    status: 'registered' | 'qualified' | 'flagged' | 'blocked',
    reason?: string
  ): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/referrals/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    });
  },

  async adminSettleMatureReferrals(): Promise<{
    success: boolean;
    message: string;
    settled_count: number;
  }> {
    return request('/api/admin/referrals/settle', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // Admin Withdrawals Queue
  async getAdminWithdrawals(
    filter?: string | { status?: string; search?: string }
  ): Promise<{
    success: boolean;
    withdrawals: import('../types').ReferralWithdrawalItem[];
    stats: {
      pending_count: number;
      pending_payout_total: number;
      processing_count: number;
      paid_count: number;
      paid_total: number;
      rejected_count: number;
    };
  }> {
    const status = typeof filter === 'string' ? filter : filter?.status;
    const search = typeof filter === 'object' ? filter?.search : undefined;
    const qs = new URLSearchParams();
    if (status && status !== 'all') qs.set('status', status);
    if (search && search.trim()) qs.set('search', search.trim());
    const str = qs.toString();
    return request(`/api/admin/withdrawals${str ? `?${str}` : ''}`);
  },

  async adminProcessWithdrawal(
    id: string,
    action: 'approve' | 'process' | 'mark_paid' | 'reject' | 'fail',
    payload: {
      payment_reference?: string;
      rejection_reason?: string;
      admin_note?: string;
      receipt_url?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{ success: boolean; message: string }> {
    const idemp = withIdempotency(idempotencyKey || payload?.idempotency_key);
    return request(`/api/admin/withdrawals/${encodeURIComponent(id)}/action`, {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        action,
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  // Admin PIN Governance & MFA/Session Security
  async getAdminPinOverview(): Promise<{
    success: boolean;
    policy: import('../types').PinPolicy;
    summary: {
      total_customers: number;
      pin_activated_count: number;
      pin_missing_count: number;
      pin_locked_count: number;
    };
    users: import('../types').PinUserStatusRow[];
  }> {
    return request('/api/admin/pin/overview');
  },

  async updateAdminPinPolicy(
    policy: Partial<import('../types').PinPolicy>
  ): Promise<{
    success: boolean;
    message: string;
    policy: import('../types').PinPolicy;
  }> {
    return request('/api/admin/pin/policy', {
      method: 'PUT',
      body: JSON.stringify(policy),
    });
  },

  async adminUnlockUserPin(userId: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/pin/users/${encodeURIComponent(userId)}/unlock`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async adminResetUserPin(
    userId: string,
    mode: 'force_reactivate' | 'set_temp_pin',
    newPin?: string
  ): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/pin/users/${encodeURIComponent(userId)}/reset`, {
      method: 'POST',
      body: JSON.stringify({ mode, new_pin: newPin }),
    });
  },

  async getAdminSecurityOverview(): Promise<{
    success: boolean;
    security_settings: import('../types').SessionSecuritySettings;
    mfa_policy: import('../types').MfaPolicy;
    pin_policy: import('../types').PinPolicy;
    active_sessions: import('../types').UserSessionItem[];
    failed_logins: any[];
    mfa_stats: {
      admin_mfa_enabled: number;
      total_admins: number;
      customer_mfa_enabled: number;
    };
    caller_is_superadmin: boolean;
  }> {
    return request('/api/admin/security/overview');
  },

  async adminRevokeSession(sessionId: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/security/sessions/${encodeURIComponent(sessionId)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async updateAdminMfaSecurityPolicy(payload: {
    mfa_policy?: Partial<import('../types').MfaPolicy>;
    security_settings?: Partial<import('../types').SessionSecuritySettings>;
  }): Promise<{
    success: boolean;
    message: string;
    mfa_policy: import('../types').MfaPolicy;
    security_settings: import('../types').SessionSecuritySettings;
  }> {
    return request('/api/admin/security/mfa-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async getAdminReferralGrowthReport(params?: {
    date_from?: string;
    date_to?: string;
    campaign_code?: string;
  }): Promise<{
    success: boolean;
    report: import('../types').ReferralGrowthReport;
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.campaign_code) qs.set('campaign_code', params.campaign_code);
    const str = qs.toString();
    return request(`/api/admin/reports/referral-growth${str ? `?${str}` : ''}`);
  },

  // ---------------------------------------------------------------------------
  // Integrated Business Management & Accounting (11 Modules)
  // ---------------------------------------------------------------------------
  async getAccountingOverview(params?: { date_from?: string; date_to?: string }): Promise<{
    success: boolean;
    lagos_now: string;
    sync_result: any;
    period_summary: import('../types').AccountingPeriodSummary;
    today_summary: import('../types').AccountingPeriodSummary;
    yesterday_summary: import('../types').AccountingPeriodSummary;
    month_summary: import('../types').AccountingPeriodSummary;
    wallet_liabilities: import('../types').AccountingWalletLiabilitySummary;
    channel_balances: import('../types').AccountingChannelBalance[];
    low_stock_count: number;
    low_stock_items: import('../types').AccountingInventoryItem[];
    daily_trend: Array<{
      entry_date: string;
      website_revenue: number | string;
      physical_revenue: number | string;
      other_income: number | string;
      cogs: number | string;
      expenses_fees: number | string;
      net_profit: number | string;
      wallet_funding: number | string;
    }>;
    recent_entries: import('../types').AccountingEntryItem[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    const str = qs.toString();
    return request(`/api/admin/accounting/overview${str ? `?${str}` : ''}`);
  },

  async syncAccountingWebsiteTransactions(force = false): Promise<{
    success: boolean;
    message: string;
    synced_at_lagos: string;
    inserted: number;
    updated: number;
    skipped: number;
    total_source_transactions: number;
  }> {
    return request('/api/admin/accounting/sync', {
      method: 'POST',
      body: JSON.stringify({ force }),
    });
  },

  async getAccountingWebsiteTransactions(params?: {
    date_from?: string;
    date_to?: string;
    entry_category?: string;
    service_domain?: string;
    search?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    period: { date_from: string; date_to: string };
    summary: import('../types').AccountingPeriodSummary;
    entries: import('../types').AccountingEntryItem[];
    pending_manual_funding: { count: number; amount: number };
    pending_gateway_payments: { count: number; amount: number };
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.entry_category) qs.set('entry_category', params.entry_category);
    if (params?.service_domain) qs.set('service_domain', params.service_domain);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    const str = qs.toString();
    return request(`/api/admin/accounting/website-transactions${str ? `?${str}` : ''}`);
  },

  async getAccountingWalletLiabilities(): Promise<{
    success: boolean;
    summary: import('../types').AccountingWalletLiabilitySummary;
    mismatches: any[];
    holders: Array<{
      id: string;
      full_name: string;
      email: string;
      phone_number: string;
      role: string;
      status: string;
      balance: number | string;
      wallet_status?: string;
      lifetime_funded: number | string;
      lifetime_spent: number | string;
      lifetime_refunded: number | string;
    }>;
    recent_movements: any[];
  }> {
    return request('/api/admin/accounting/wallet-liabilities');
  },

  async getAccountingExpensesIncome(params?: {
    date_from?: string;
    date_to?: string;
    record_type?: string;
    category?: string;
    status?: string;
  }): Promise<{
    success: boolean;
    period: { date_from: string; date_to: string };
    summary: {
      total_expenses: number;
      total_other_income: number;
      total_fees: number;
      expense_count: number;
      income_count: number;
    };
    by_category: Array<{ record_type: string; category: string; items_count: number; total_amount: number | string }>;
    records: import('../types').AccountingExpenseIncomeItem[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.record_type) qs.set('record_type', params.record_type);
    if (params?.category) qs.set('category', params.category);
    if (params?.status) qs.set('status', params.status);
    const str = qs.toString();
    return request(`/api/admin/accounting/expenses-income${str ? `?${str}` : ''}`);
  },

  async createAccountingExpenseOrIncome(payload: {
    record_type: 'expense' | 'other_income';
    entry_date?: string;
    category: string;
    title: string;
    description?: string;
    party_name?: string;
    amount: number;
    fee_amount?: number;
    payment_method: 'cash' | 'pos' | 'bank_transfer' | 'wallet' | 'other';
    reference?: string;
    attachment_note?: string;
  }): Promise<{ success: boolean; message: string; record: import('../types').AccountingExpenseIncomeItem }> {
    return request('/api/admin/accounting/expenses-income', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async voidAccountingExpenseOrIncome(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/accounting/expenses-income/${encodeURIComponent(id)}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async getAccountingPhysicalSales(params?: {
    date_from?: string;
    date_to?: string;
    service_category?: string;
    payment_mode?: string;
    status?: string;
    search?: string;
  }): Promise<{
    success: boolean;
    period: { date_from: string; date_to: string };
    summary: {
      completed_count: number;
      voided_count: number;
      gross_sales: number;
      discounts: number;
      net_revenue: number;
      direct_cost: number;
      pos_fees: number;
      net_profit: number;
      cash_total: number;
      pos_total: number;
      transfer_total: number;
    };
    by_service: Array<{ service_category: string; sales_count: number; net_revenue: number | string; direct_cost: number | string }>;
    by_staff: Array<{ attendant_name: string; sales_count: number; net_revenue: number | string }>;
    sales: import('../types').AccountingPhysicalSaleItem[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.service_category) qs.set('service_category', params.service_category);
    if (params?.payment_mode) qs.set('payment_mode', params.payment_mode);
    if (params?.status) qs.set('status', params.status);
    if (params?.search) qs.set('search', params.search);
    const str = qs.toString();
    return request(`/api/admin/accounting/physical-sales${str ? `?${str}` : ''}`);
  },

  async createAccountingPhysicalSale(payload: {
    sale_date?: string;
    customer_name?: string;
    customer_phone?: string;
    service_category: string;
    service_name: string;
    description?: string;
    quantity: number;
    unit_price: number;
    discount_amount?: number;
    direct_cost?: number;
    inventory_item_id?: string;
    inventory_qty_used?: number;
    payment_mode: 'cash' | 'pos' | 'transfer' | 'split';
    cash_amount?: number;
    pos_amount?: number;
    transfer_amount?: number;
    pos_fee?: number;
    pos_rrn?: string;
    bank_reference?: string;
  }): Promise<{ success: boolean; message: string; sale: import('../types').AccountingPhysicalSaleItem }> {
    return request('/api/admin/accounting/physical-sales', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async voidAccountingPhysicalSale(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/accounting/physical-sales/${encodeURIComponent(id)}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async getAccountingInventory(): Promise<{
    success: boolean;
    summary: {
      total_items: number;
      low_stock_count: number;
      total_stock_valuation: number;
      potential_retail_value: number;
    };
    items: import('../types').AccountingInventoryItem[];
    movements: import('../types').AccountingInventoryMovement[];
  }> {
    return request('/api/admin/accounting/inventory');
  },

  async saveAccountingInventoryItem(
    payload: Partial<import('../types').AccountingInventoryItem> & { initial_stock?: number; unit_cost?: number },
    id?: string
  ): Promise<{ success: boolean; message: string; item: import('../types').AccountingInventoryItem }> {
    return request(id ? `/api/admin/accounting/inventory/items/${encodeURIComponent(id)}` : '/api/admin/accounting/inventory/items', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  },

  async recordAccountingInventoryMovement(payload: {
    item_id: string;
    movement_type: 'purchase' | 'usage' | 'wastage' | 'adjustment_in' | 'adjustment_out';
    quantity: number;
    unit_cost?: number;
    payment_method?: string;
    supplier_name?: string;
    reference?: string;
    notes?: string;
    entry_date?: string;
    record_as_expense?: boolean;
  }): Promise<{ success: boolean; message: string; summary: any; items: import('../types').AccountingInventoryItem[]; movements: import('../types').AccountingInventoryMovement[] }> {
    return request('/api/admin/accounting/inventory/movements', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAccountingReconciliations(params?: { date_from?: string; date_to?: string }): Promise<{
    success: boolean;
    channel_balances: import('../types').AccountingChannelBalance[];
    reconciliations: import('../types').AccountingReconciliationItem[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    const str = qs.toString();
    return request(`/api/admin/accounting/reconciliations${str ? `?${str}` : ''}`);
  },

  async previewAccountingReconciliation(date: string, accountCode: string): Promise<{
    success: boolean;
    reconcile_date: string;
    account: import('../types').AccountingAccountRecord;
    opening_balance: number;
    expected_gross_inflow?: number;
    expected_inflow: number;
    expected_outflow: number;
    expected_customer_fees?: number;
    expected_fees: number;
    expected_closing: number;
    dva_reconciliation?: {
      gross_deposits: number;
      customer_borne_fees: number;
      merchant_borne_fees: number;
      net_settlement: number;
      wallet_liability_created: number;
      reversals_amount: number;
    } | null;
    entries: any[];
  }> {
    const qs = new URLSearchParams({ date, account_code: accountCode });
    return request(`/api/admin/accounting/reconciliations/preview?${qs.toString()}`);
  },

  async submitAccountingReconciliation(payload: {
    reconcile_date: string;
    account_code: string;
    actual_counted: number;
    notes?: string;
  }): Promise<{ success: boolean; message: string; reconciliation: import('../types').AccountingReconciliationItem }> {
    return request('/api/admin/accounting/reconciliations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async approveAccountingReconciliation(id: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/accounting/reconciliations/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async getAccountingLedger(params?: {
    date_from?: string;
    date_to?: string;
    source_origin?: string;
    entry_category?: string;
    payment_channel?: string;
    reconciliation_status?: string;
    search?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    period: { date_from: string; date_to: string };
    totals: {
      entries_count: number;
      total_revenue: number;
      total_costs: number;
      total_fees: number;
      total_expenses: number;
      total_net_profit: number;
      net_wallet_delta: number;
    };
    entries: import('../types').AccountingEntryItem[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.source_origin) qs.set('source_origin', params.source_origin);
    if (params?.entry_category) qs.set('entry_category', params.entry_category);
    if (params?.payment_channel) qs.set('payment_channel', params.payment_channel);
    if (params?.reconciliation_status) qs.set('reconciliation_status', params.reconciliation_status);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    const str = qs.toString();
    return request(`/api/admin/accounting/ledger${str ? `?${str}` : ''}`);
  },

  async downloadAccountingLedgerCsv(params?: Record<string, string | undefined>): Promise<void> {
    const qs = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') qs.set(k, v);
      });
    }
    const token = getStoredToken();
    const res = await fetch(`/api/admin/accounting/ledger/export?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error('Failed to export accounting ledger CSV.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hambaktech_accounting_ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async reverseAccountingLedgerEntry(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/accounting/ledger/${encodeURIComponent(id)}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async getAccountingAnalytics(params?: { date_from?: string; date_to?: string }): Promise<{
    success: boolean;
    period: { date_from: string; date_to: string };
    summary: import('../types').AccountingPeriodSummary;
    daily_series: any[];
    top_services: any[];
    expense_breakdown: any[];
    staff_performance: any[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    const str = qs.toString();
    return request(`/api/admin/accounting/analytics${str ? `?${str}` : ''}`);
  },

  async previewAccountingDailyReport(params?: { date?: string; cutoff?: string }): Promise<{
    success: boolean;
    report: any;
    logs: import('../types').AccountingReportLog[];
  }> {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.cutoff) qs.set('cutoff', params.cutoff);
    const str = qs.toString();
    return request(`/api/admin/accounting/daily-report/preview${str ? `?${str}` : ''}`);
  },

  async sendAccountingDailyReportNow(recipients?: string[]): Promise<{
    success: boolean;
    message: string;
    recipients: string[];
    report_key: string;
    snapshot: any;
  }> {
    return request('/api/admin/accounting/daily-report/send', {
      method: 'POST',
      body: JSON.stringify(recipients && recipients.length > 0 ? { recipients } : {}),
    });
  },

  async getAccountingConfig(): Promise<{
    success: boolean;
    config: import('../types').AccountingConfig;
    accounts: import('../types').AccountingAccountRecord[];
  }> {
    return request('/api/admin/accounting/config');
  },

  async updateAccountingConfig(payload: Partial<import('../types').AccountingConfig>): Promise<{
    success: boolean;
    message: string;
    config: import('../types').AccountingConfig;
  }> {
    return request('/api/admin/accounting/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async updateAccountingAccount(
    code: string,
    payload: Partial<import('../types').AccountingAccountRecord>
  ): Promise<{ success: boolean; message: string; account: import('../types').AccountingAccountRecord }> {
    return request(`/api/admin/accounting/accounts/${encodeURIComponent(code)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // ============================================================================
  // PRINTING & DOCUMENT SERVICES MODULE
  // ============================================================================

  async getPrintingCatalog(): Promise<{
    success: boolean;
    categories: import('../types').PrintingCategory[];
    delivery_zones: import('../types').PrintingDeliveryZone[];
    settings: import('../types').PrintingSettings;
    statuses: import('../types').PrintingOrderStatus[];
    bank_details?: { bank: string; accountNumber: string; accountName: string };
  }> {
    return request('/api/printing/catalog');
  },

  async estimatePrintingOrder(payload: {
    category_key: string;
    quantity: number;
    page_count?: number;
    color_mode?: string;
    paper_size?: string;
    width_ft?: number;
    height_ft?: number;
    finishing_requirements?: string[];
    is_urgent?: boolean;
    collection_method?: 'office_collection' | 'paid_delivery';
    delivery_zone_id?: string;
  }): Promise<{ success: boolean } & import('../types').PrintingEstimate> {
    return request('/api/printing/estimate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async uploadPrintingFile(file: File): Promise<{
    success: boolean;
    message: string;
    id: string;
    file_name: string;
    file_url: string;
    mime_type: string;
    file_size: number;
  }> {
    const formData = new FormData();
    formData.append('file', file);
    return request('/api/printing/upload', {
      method: 'POST',
      body: formData,
    });
  },

  async fetchPrintingFileBlobUrl(fileUrl: string): Promise<{ blobUrl: string; mimeType: string }> {
    const token = getStoredToken();
    const res = await fetch(fileUrl, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error('Unable to load uploaded file preview.');
    }
    const blob = await res.blob();
    return {
      blobUrl: URL.createObjectURL(blob),
      mimeType: blob.type || 'application/octet-stream',
    };
  },

  async getPrintingOrders(status?: string): Promise<{
    success: boolean;
    orders: import('../types').PrintingOrder[];
  }> {
    const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/api/printing/orders${qs}`);
  },

  async getPrintingOrderDetail(id: string): Promise<{
    success: boolean;
    order: import('../types').PrintingOrder;
    history: import('../types').PrintingOrderHistoryItem[];
    messages: import('../types').PrintingOrderMessage[];
    payments: import('../types').PrintingPaymentRecord[];
  }> {
    return request(`/api/printing/orders/${encodeURIComponent(id)}`);
  },

  async createPrintingOrder(
    payload: Record<string, any>,
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').PrintingOrder;
    estimate: import('../types').PrintingEstimate;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || payload?.idempotency_key);
    return request('/api/printing/orders', {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async respondPrintingQuote(
    id: string,
    decision: 'approve' | 'decline',
    reason?: string
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    return request(`/api/printing/orders/${encodeURIComponent(id)}/quote-response`, {
      method: 'POST',
      body: JSON.stringify({ decision, reason }),
    });
  },

  async payPrintingOrder(
    id: string,
    payload: {
      gateway: 'wallet' | 'paystack';
      payment_scope?: 'full' | 'deposit' | 'balance' | 'delivery';
      transaction_pin?: string;
      callback_url?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    payment_id?: string;
    reference?: string;
    status?: string;
    amount?: number;
    wallet_balance?: number;
    authorization_url?: string;
    link?: string;
    order?: import('../types').PrintingOrder;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || payload?.idempotency_key);
    return request(`/api/printing/orders/${encodeURIComponent(id)}/pay`, {
      method: 'POST',
      headers: idemp.headers,
      timeoutMs: 45000,
      body: JSON.stringify({
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async verifyPrintingPayment(
    id: string,
    reference: string,
    transactionId?: string
  ): Promise<{
    success: boolean;
    already_confirmed?: boolean;
    message: string;
    order: import('../types').PrintingOrder;
  }> {
    return request(`/api/printing/orders/${encodeURIComponent(id)}/pay/verify`, {
      method: 'POST',
      body: JSON.stringify({ reference, transaction_id: transactionId }),
    });
  },

  async cancelPrintingOrder(
    id: string,
    reason?: string
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    return request(`/api/printing/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async sendPrintingMessage(
    id: string,
    message: string,
    attachmentUrl?: string
  ): Promise<{ success: boolean; message: string }> {
    return request(`/api/printing/orders/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message, attachment_url: attachmentUrl }),
    });
  },

  // --- ADMIN PRINTING MANAGEMENT ---

  async getAdminPrintingMetrics(): Promise<import('../types').PrintingAdminMetrics> {
    return request('/api/admin/printing/metrics');
  },

  async getAdminPrintingOrders(params?: {
    status?: string;
    category_key?: string;
    assigned_staff_id?: string;
    search?: string;
  }): Promise<{ success: boolean; orders: import('../types').PrintingOrder[] }> {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.category_key && params.category_key !== 'all') qs.set('category_key', params.category_key);
    if (params?.assigned_staff_id && params.assigned_staff_id !== 'all') qs.set('assigned_staff_id', params.assigned_staff_id);
    if (params?.search) qs.set('search', params.search);
    const str = qs.toString();
    return request(`/api/admin/printing/orders${str ? `?${str}` : ''}`);
  },

  async getAdminPrintingOrderDetail(id: string): Promise<{
    success: boolean;
    order: import('../types').PrintingOrder;
    history: import('../types').PrintingOrderHistoryItem[];
    messages: import('../types').PrintingOrderMessage[];
    payments: import('../types').PrintingPaymentRecord[];
  }> {
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}`);
  },

  async sendAdminPrintingQuote(
    id: string,
    payload: {
      printing_charge: number;
      finishing_charge: number;
      urgent_charge: number;
      discount_amount: number;
      delivery_charge: number;
      free_delivery_authorized: boolean;
      deposit_enabled: boolean;
      deposit_percent?: number;
      deposit_amount?: number;
      internal_production_cost?: number;
      due_date?: string | null;
      quote_notes?: string;
    }
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}/quote`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateAdminPrintingStatus(
    id: string,
    payload: {
      status: import('../types').PrintingOrderStatus;
      note?: string;
      tracking_note?: string;
      refund_to_wallet?: boolean;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    const idemp = withIdempotency(idempotencyKey || payload?.idempotency_key);
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async assignAdminPrintingStaff(
    id: string,
    staffId: string
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ staff_id: staffId }),
    });
  },

  async confirmAdminPrintingDispatch(
    id: string,
    payload: { tracking_note?: string; mark_out_for_delivery?: boolean }
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}/confirm-dispatch`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async recordAdminPrintingPayment(
    id: string,
    payload: {
      amount: number;
      payment_scope: 'full' | 'deposit' | 'balance' | 'delivery';
      gateway: 'cash' | 'pos' | 'manual_transfer' | 'paystack';
      reference?: string;
      remarks?: string;
      idempotency_key?: string;
    },
    idempotencyKey?: string
  ): Promise<{ success: boolean; message: string; order: import('../types').PrintingOrder }> {
    const idemp = withIdempotency(idempotencyKey || payload?.idempotency_key);
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}/payments`, {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async getAdminPrintingPayments(): Promise<{
    success: boolean;
    payments: import('../types').PrintingPaymentRecord[];
  }> {
    return request('/api/admin/printing/payments');
  },

  async reviewAdminPrintingPayment(
    pid: string,
    action: 'confirm' | 'reject',
    remarks?: string
  ): Promise<{ success: boolean; message: string; order?: import('../types').PrintingOrder }> {
    return request(`/api/admin/printing/payments/${encodeURIComponent(pid)}/review`, {
      method: 'POST',
      body: JSON.stringify({ action, remarks }),
    });
  },

  async sendAdminPrintingMessage(
    id: string,
    message: string,
    isInternal: boolean = false
  ): Promise<{ success: boolean; message: string }> {
    return request(`/api/admin/printing/orders/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message, is_internal: isInternal }),
    });
  },

  async getAdminPrintingReports(): Promise<import('../types').PrintingReportsData> {
    return request('/api/admin/printing/reports');
  },

  async getAdminPrintingStaffList(): Promise<{
    success: boolean;
    staff: Array<{ id: string; full_name: string; email: string; role: string }>;
  }> {
    return request('/api/admin/printing/staff-list');
  },

  async getAdminPrintingCategories(): Promise<{
    success: boolean;
    categories: import('../types').PrintingCategory[];
  }> {
    return request('/api/admin/printing/categories');
  },

  async saveAdminPrintingCategory(
    payload: Partial<import('../types').PrintingCategory>,
    id?: string
  ): Promise<{ success: boolean; message: string; category: import('../types').PrintingCategory }> {
    if (id) {
      return request(`/api/admin/printing/categories/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/printing/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminPrintingDeliveryZones(): Promise<{
    success: boolean;
    zones: import('../types').PrintingDeliveryZone[];
  }> {
    return request('/api/admin/printing/delivery-zones');
  },

  async saveAdminPrintingZone(
    payload: Partial<import('../types').PrintingDeliveryZone>,
    id?: string
  ): Promise<{ success: boolean; message: string; zone: import('../types').PrintingDeliveryZone }> {
    if (id) {
      return request(`/api/admin/printing/delivery-zones/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/printing/delivery-zones', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminPrintingSettings(): Promise<{
    success: boolean;
    settings: import('../types').PrintingSettings;
  }> {
    return request('/api/admin/printing/settings');
  },

  async updateAdminPrintingSettings(
    payload: Partial<import('../types').PrintingSettings>
  ): Promise<{ success: boolean; message: string; settings: import('../types').PrintingSettings }> {
    return request('/api/admin/printing/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // ===========================================================================
  // Phase 3 — Unified Service Routing & Fulfilment Engine + HAMBAK MANUAL Desk
  // ===========================================================================

  async getRoutingServices(): Promise<{
    success: boolean;
    services: import('../types').ServiceRoutingItem[];
    providers: Array<{ id: string; name: string; provider_type?: string; is_active?: boolean; is_configured?: boolean }>;
    hambak_manual_active: boolean;
    application_summary?: import('../types').RoutingApplicationSummary;
    provider_mappings?: import('../types').ProviderServiceMappingItem[];
  }> {
    return request('/api/admin/routing/services');
  },

  async updateServiceRouting(
    serviceKey: string,
    payload: {
      fulfilment_mode: import('../types').FulfilmentMode;
      provider_id?: string;
      wholesale_cost?: number;
      internal_fulfilment_cost?: number;
      selling_price?: number;
      sla_hours?: number | null;
      manual_label?: string;
      internal_manual_eligible?: boolean;
      provider_schema_verified?: boolean;
      eligibility_notes?: string;
      is_active?: boolean;
      reason: string;
    }
  ): Promise<{
    success: boolean;
    message: string;
    service: import('../types').ServiceRoutingItem;
  }> {
    return request(`/api/admin/routing/services/${encodeURIComponent(serviceKey)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async getRoutingAuditLogs(params: {
    service_key?: string;
    limit?: number;
  } = {}): Promise<{
    success: boolean;
    logs: import('../types').RoutingAuditLogItem[];
  }> {
    const q = new URLSearchParams();
    if (params.service_key) q.set('service_key', params.service_key);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/admin/routing/audit-logs${qs ? `?${qs}` : ''}`);
  },

  async getRoutingProviderMappings(params: {
    service_key?: string;
    provider_id?: string;
  } = {}): Promise<{
    success: boolean;
    mappings: import('../types').ProviderServiceMappingItem[];
  }> {
    const q = new URLSearchParams();
    if (params.service_key) q.set('service_key', params.service_key);
    if (params.provider_id) q.set('provider_id', params.provider_id);
    const qs = q.toString();
    return request(`/api/admin/routing/provider-mappings${qs ? `?${qs}` : ''}`);
  },

  async createRoutingProviderMapping(payload: {
    provider_id: string;
    service_key: string;
    provider_endpoint: string;
    provider_plan_code: string;
    wholesale_cost: number;
    is_active: boolean;
    schema_verified: boolean;
    schema_verification_notes?: string;
  }): Promise<{
    success: boolean;
    message: string;
    mapping: import('../types').ProviderServiceMappingItem;
  }> {
    return request('/api/admin/routing/provider-mappings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateRoutingProviderMapping(
    id: string,
    payload: {
      provider_id: string;
      service_key: string;
      provider_endpoint: string;
      provider_plan_code: string;
      wholesale_cost: number;
      is_active: boolean;
      schema_verified: boolean;
      schema_verification_notes?: string;
    }
  ): Promise<{
    success: boolean;
    message: string;
    mapping: import('../types').ProviderServiceMappingItem;
  }> {
    return request(`/api/admin/routing/provider-mappings/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteRoutingProviderMapping(id: string): Promise<{
    success: boolean;
    message: string;
  }> {
    return request(`/api/admin/routing/provider-mappings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getManualFulfilmentOrders(params: {
    queue?: import('../types').ManualFulfilmentQueueKey;
    domain?: import('../types').ManualFulfilmentDomain;
    status?: string;
    service_key?: string;
    sla_state?: 'all' | 'breached' | 'within_sla';
    search?: string;
    assigned_to?: string;
    sort_by?: 'priority' | 'updated_at' | 'sla_due_at' | 'status' | 'customer_price' | 'created_at';
    sort_dir?: 'asc' | 'desc';
    page?: number;
    limit?: number;
  } = {}): Promise<import('../types').ManualFulfilmentOrdersResponse> {
    const q = new URLSearchParams();
    if (params.queue) q.set('queue', params.queue);
    if (params.domain) q.set('domain', params.domain);
    if (params.status && params.status !== 'all') q.set('status', params.status);
    if (params.service_key) q.set('service_key', params.service_key);
    if (params.sla_state && params.sla_state !== 'all') q.set('sla_state', params.sla_state);
    if (params.search) q.set('search', params.search);
    if (params.assigned_to && params.assigned_to !== 'all') q.set('assigned_to', params.assigned_to);
    if (params.sort_by) q.set('sort_by', params.sort_by);
    if (params.sort_dir) q.set('sort_dir', params.sort_dir);
    if (params.page) q.set('page', String(params.page));
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return request(`/api/admin/manual-fulfilment/orders${qs ? `?${qs}` : ''}`);
  },

  async getManualFulfilmentOrderDetail(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string
  ): Promise<{
    success: boolean;
    order: import('../types').ManualFulfilmentOrder;
    staff_members: import('../types').StaffAssigneeItem[];
    can_approve_completion: boolean;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}`);
  },

  async claimManualFulfilmentOrder(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    action: 'claim' | 'unclaim' | 'release' = 'claim',
    reason?: string
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/claim`, {
      method: 'POST',
      body: JSON.stringify({ action, ...(reason ? { reason } : {}) }),
    });
  },

  async assignManualFulfilmentOrder(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    staffId: string,
    reason?: string
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ staff_id: staffId, ...(reason ? { reason } : {}) }),
    });
  },

  async acceptManualFulfilmentAssignment(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    decision: 'accept' | 'decline',
    reason?: string
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/accept`, {
      method: 'POST',
      body: JSON.stringify({ decision, ...(reason ? { reason } : {}) }),
    });
  },

  async getManualFulfilmentNotes(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string
  ): Promise<{
    success: boolean;
    notes: import('../types').ManualInternalNoteItem[];
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/notes`);
  },

  async addManualFulfilmentNote(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    content: string,
    category: import('../types').ManualNoteCategory = 'general'
  ): Promise<{
    success: boolean;
    message: string;
    note: import('../types').ManualInternalNoteItem;
    notes: import('../types').ManualInternalNoteItem[];
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content, category }),
    });
  },

  async updateManualFulfilmentChecklist(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    checklist: Record<string, { status: 'pending' | 'verified' | 'rejected' | 'needs_reupload'; note?: string }>
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/checklist`, {
      method: 'POST',
      body: JSON.stringify({ checklist }),
    });
  },

  async requestManualFulfilmentClarification(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload:
      | string
      | {
          title?: string;
          explanation: string;
          required_information?: string[];
          document_requirements?: Array<string | import('../types').ManualClarificationDocRequirement>;
          submission_deadline?: string | null;
        }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    const body =
      typeof payload === 'string'
        ? { requested_corrections: payload, explanation: payload }
        : {
            title: payload.title || 'Additional Information Required',
            explanation: payload.explanation,
            requested_corrections: payload.explanation,
            required_information: payload.required_information || [],
            document_requirements: payload.document_requirements || [],
            ...(payload.submission_deadline ? { submission_deadline: payload.submission_deadline } : {}),
          };
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/request-clarification`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async reviewManualFulfilmentClarification(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload: {
      decision: 'approve' | 'request_more' | 'reject';
      remarks?: string;
      next_status?: 'under_review' | 'assigned' | 'processing';
      submission_deadline?: string | null;
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/review-clarification`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateManualFulfilmentStatus(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload: {
      status?: string;
      submit_for_completion_review?: boolean;
      provider_remarks?: string;
      remarks?: string;
      admin_notes?: string;
      trigger_refund?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async uploadManualFulfilmentResultDocument(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    file: File,
    opts?: {
      tracking_id?: string;
      provider_remarks?: string;
    }
  ): Promise<{
    success: boolean;
    message: string;
    document?: import('../types').ResultDocumentMeta;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    if (opts?.tracking_id) {
      fd.append('tracking_id', opts.tracking_id);
    }
    if (opts?.provider_remarks) {
      fd.append('provider_remarks', opts.provider_remarks);
    }
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/upload-result`, {
      method: 'POST',
      body: fd,
      timeoutMs: 60000,
    });
  },

  async verifyManualFulfilmentResult(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload: {
      decision: 'verify' | 'reject';
      notes?: string;
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/verify-result`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async approveManualFulfilmentCompletion(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload: {
      verification_note?: string;
      tracking_id?: string;
    } = {}
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/approve-completion`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async rejectManualFulfilmentOrder(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload: {
      reason: string;
      trigger_refund?: boolean;
      admin_notes?: string;
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async cancelManualFulfilmentOrder(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string,
    payload: {
      reason: string;
      trigger_refund?: boolean;
    }
  ): Promise<{
    success: boolean;
    message: string;
    order: import('../types').ManualFulfilmentOrder;
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getManualFulfilmentHistory(
    domain: Exclude<import('../types').ManualFulfilmentDomain, 'all'>,
    id: string
  ): Promise<{
    success: boolean;
    history: import('../types').ModificationStatusHistoryItem[];
    additional_info_history: import('../types').AdditionalInfoHistoryEntry[];
    assignment_history?: import('../types').ManualAssignmentHistoryItem[];
  }> {
    return request(`/api/admin/manual-fulfilment/orders/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/history`);
  },

  // ===========================================================================
  // Phase 7G — Confidential HAMBAK MANUAL Costs & External Provider Price Audit
  // ===========================================================================

  async getManualCostOverview(): Promise<import('../types').ManualCostsOverviewResponse> {
    return request('/api/admin/manual-costs');
  },

  async updateManualCostService(
    serviceKey: string,
    payload: {
      tier_key?: string;
      tier_label?: string;
      internal_cost: number;
      selling_price?: number | null;
      is_customer_selectable?: boolean;
      turnaround_min_value: number;
      turnaround_max_value?: number | null;
      turnaround_unit: 'hours' | 'days';
      sla_hours?: number;
      estimated_turnaround?: string;
      is_default?: boolean;
      reason: string;
    }
  ): Promise<import('../types').ManualCostsOverviewResponse & { message?: string }> {
    return request(`/api/admin/manual-costs/${encodeURIComponent(serviceKey)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async getProviderPriceAudit(): Promise<import('../types').ProviderPriceAuditResponse> {
    return request('/api/admin/provider-price-audit');
  },

  async refreshProviderPriceAudit(): Promise<
    import('../types').ProviderPriceAuditResponse & { message?: string }
  > {
    return request('/api/admin/provider-price-audit/refresh', {
      method: 'POST',
    });
  },

  async updateProviderOptionPrice(
    id: string,
    payload: {
      customer_selling_price?: number | null;
      wholesale_cost?: number | null;
      notes?: string;
    }
  ): Promise<import('../types').ProviderPriceAuditResponse & { message?: string }> {
    return request(`/api/admin/provider-price-audit/options/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async getVerificationServiceOptions(
    serviceKey?: string
  ): Promise<{ services: import('../types').CustomerServiceOptionsGroup[]; updated_at: string }> {
    const q = serviceKey ? `?service_key=${encodeURIComponent(serviceKey)}` : '';
    return request(`/api/verification/service-options${q}`);
  },

  async getRoutingIntelligence(): Promise<import('../types').RoutingIntelligenceResponse> {
    return request('/api/admin/routing/intelligence');
  },

  async refreshRoutingIntelligence(): Promise<
    import('../types').RoutingIntelligenceResponse & { message?: string }
  > {
    return request('/api/admin/routing/intelligence/refresh', {
      method: 'POST',
    });
  },

  // ===========================================================================
  // Financial Loss Prevention & Pricing Safeguard Governance (Admin Only)
  // ===========================================================================

  async getPricingSafeguardOverview(): Promise<any> {
    return request('/api/admin/pricing/safeguard/overview');
  },

  async updateAirtimeSafeguardConfig(payload: {
    customer_discount_percent: number;
    provider_wholesale_discount_percent: number;
    evidence_note?: string;
  }): Promise<any> {
    return request('/api/admin/pricing/safeguard/airtime', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async approvePricingException(payload: {
    service_domain: string;
    service_key: string;
    service_name?: string;
    approved_selling_price?: number | null;
    approved_discount_percent?: number | null;
    max_expected_loss_per_txn: number;
    reason: string;
    expires_at?: string | null;
  }): Promise<any> {
    return request('/api/admin/pricing/safeguard/exceptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async revokePricingException(id: string, reason: string): Promise<any> {
    return request(`/api/admin/pricing/safeguard/exceptions/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async verifyServiceCost(payload: {
    service_domain: string;
    service_key: string;
    selling_price?: number | null;
    provider_cost?: number | null;
    internal_fulfilment_cost?: number | null;
    evidence_note: string;
  }): Promise<any> {
    return request('/api/admin/pricing/safeguard/verify-cost', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ===========================================================================
  // Accounting Repair, Full Reconciliation (A–J) & Controlled Adjustments
  // ===========================================================================

  async getFullAccountingReconciliation(): Promise<any> {
    return request('/api/admin/accounting/reconciliation/full');
  },

  async validateAccountingIntegrity(): Promise<any> {
    return request('/api/admin/accounting/reconciliation/validate');
  },

  async listAccountingAdjustments(params?: {
    status?: string;
    adjustment_type?: string;
    original_reference?: string;
  }): Promise<any> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.adjustment_type) qs.set('adjustment_type', params.adjustment_type);
    if (params?.original_reference) qs.set('original_reference', params.original_reference);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/admin/accounting/adjustments${suffix}`);
  },

  async getAccountingAdjustmentLogs(id: string): Promise<any> {
    return request(`/api/admin/accounting/adjustments/${encodeURIComponent(id)}/logs`);
  },

  async createAccountingAdjustment(payload: {
    original_reference: string;
    original_entry_id?: string | null;
    adjustment_type: string;
    account_affected: string;
    user_id?: string | null;
    original_amount: number;
    corrected_amount: number;
    external_provider_cost?: number | null;
    internal_fulfilment_cost?: number | null;
    other_direct_cost?: number | null;
    discrepancy_classification?: string;
    reason: string;
    supporting_evidence: string;
    idempotency_key?: string;
  }): Promise<any> {
    return request('/api/admin/accounting/adjustments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async approveAccountingAdjustment(id: string, note: string): Promise<any> {
    return request(`/api/admin/accounting/adjustments/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  async rejectAccountingAdjustment(id: string, reason: string): Promise<any> {
    return request(`/api/admin/accounting/adjustments/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async voidAccountingAdjustment(id: string, reason: string): Promise<any> {
    return request(`/api/admin/accounting/adjustments/${encodeURIComponent(id)}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // ===========================================================================
  // Accounting Business Intelligence, Shortage Alerts, Periodic Reports & Exports
  // ===========================================================================

  async getAccountingBiExecutive(dateFrom?: string, dateTo?: string): Promise<any> {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    const suffix = qs.toString();
    return request(`/api/admin/accounting/bi/executive${suffix ? `?${suffix}` : ''}`);
  },

  async getAccountingBiServices(dateFrom?: string, dateTo?: string, service?: string): Promise<any> {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    if (service) qs.set('service', service);
    const suffix = qs.toString();
    return request(`/api/admin/accounting/bi/services${suffix ? `?${suffix}` : ''}`);
  },

  async getAccountingBiServiceTransactions(
    domain: string,
    params?: { date_from?: string; date_to?: string; page?: number; limit?: number; search?: string }
  ): Promise<any> {
    const qs = new URLSearchParams();
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString();
    return request(
      `/api/admin/accounting/bi/services/${encodeURIComponent(domain)}/transactions${suffix ? `?${suffix}` : ''}`
    );
  },

  async getAccountingBiProviders(dateFrom?: string, dateTo?: string): Promise<any> {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    const suffix = qs.toString();
    return request(`/api/admin/accounting/bi/providers${suffix ? `?${suffix}` : ''}`);
  },

  async listAccountingBiAlerts(params?: { status?: string; severity?: string }): Promise<any> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.severity) qs.set('severity', params.severity);
    const suffix = qs.toString();
    return request(`/api/admin/accounting/bi/alerts${suffix ? `?${suffix}` : ''}`);
  },

  async runAccountingBiAlertScan(persist = true): Promise<any> {
    return request('/api/admin/accounting/bi/alerts/scan', {
      method: 'POST',
      body: JSON.stringify({ persist }),
    });
  },

  async updateAccountingBiAlert(
    id: string,
    payload: {
      status?: string;
      assigned_to?: string;
      assigned_to_name?: string;
      investigation_notes?: string;
      resolution_note?: string;
    }
  ): Promise<any> {
    return request(`/api/admin/accounting/bi/alerts/${encodeURIComponent(id)}/update`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAccountingBiPeriodicReport(
    period: 'daily' | 'weekly' | 'monthly' | 'yearly',
    date?: string
  ): Promise<any> {
    const qs = new URLSearchParams();
    if (date) qs.set('date', date);
    const suffix = qs.toString();
    return request(`/api/admin/accounting/bi/reports/${encodeURIComponent(period)}${suffix ? `?${suffix}` : ''}`);
  },

  async sendAccountingBiPeriodicReport(
    period: 'daily' | 'weekly' | 'monthly' | 'yearly',
    payload?: { force?: boolean; date?: string }
  ): Promise<any> {
    return request(`/api/admin/accounting/bi/reports/${encodeURIComponent(period)}/send`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  async downloadAccountingBiExport(
    dataset: 'executive' | 'services' | 'providers' | 'alerts' | 'expenses',
    format: 'csv' | 'xls',
    dateFrom?: string,
    dateTo?: string
  ): Promise<void> {
    const qs = new URLSearchParams({ dataset, format });
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);
    const token = getStoredToken();
    const res = await fetch(`/api/admin/accounting/bi/export?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let msg = `Failed to export ${dataset} (${format.toUpperCase()}).`;
      try {
        const err = await res.json();
        if (err?.message) msg = err.message;
      } catch {
        // ignore JSON parse failure on non-JSON error body
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hambak-${dataset}-${dateFrom || new Date().toISOString().slice(0, 10)}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // ===========================================================================
  // NECO NCEE Registration (Phase 2 — Individual Customer Registration)
  // ===========================================================================

  async getNecoConfig(params?: {
    session_id?: string;
    state?: string;
  }): Promise<import('../types').NecoConfigResponse> {
    const qs = new URLSearchParams();
    if (params?.session_id) qs.set('session_id', params.session_id);
    if (params?.state) qs.set('state', params.state);
    const suffix = qs.toString();
    return request(`/api/neco/config${suffix ? `?${suffix}` : ''}`);
  },

  async listNecoSessions(status?: string): Promise<{
    success: boolean;
    sessions: import('../types').NecoExamSessionItem[];
  }> {
    return request(`/api/neco/sessions${status ? `?status=${encodeURIComponent(status)}` : ''}`);
  },

  async uploadNecoPassport(file: File): Promise<{
    success: boolean;
    message: string;
    passport: import('../types').NecoPassportUploadResult;
  }> {
    const formData = new FormData();
    formData.append('passport', file);
    return request('/api/neco/passport/upload', {
      method: 'POST',
      body: formData,
      timeoutMs: 60000,
    });
  },

  async fetchNecoPassportBlobUrl(docIdOrUrl: string): Promise<{ blobUrl: string; contentType: string }> {
    const trimmed = String(docIdOrUrl || '').trim();
    const target = trimmed.startsWith('/api/') ? trimmed : `/api/neco/passport/${encodeURIComponent(trimmed)}`;
    return api.fetchProtectedBlobUrl(target);
  },

  async createIndividualNecoApplication(
    payload: {
      mode?: 'draft' | 'partial_draft' | 'submit';
      session_id: string;
      idempotency_key?: string;
      [key: string]: any;
    },
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    application: import('../types').NecoCandidateApplication;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || payload.idempotency_key);
    return request('/api/neco/applications/individual', {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async updateIndividualNecoApplication(
    idOrRef: string,
    payload: Record<string, any>
  ): Promise<{
    success: boolean;
    message: string;
    application: import('../types').NecoCandidateApplication;
  }> {
    return request(`/api/neco/applications/${encodeURIComponent(idOrRef)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async submitIndividualNecoApplication(
    idOrRef: string,
    payload: Record<string, any>,
    idempotencyKey?: string
  ): Promise<{
    success: boolean;
    message: string;
    application: import('../types').NecoCandidateApplication;
    idempotent_replay?: boolean;
  }> {
    const idemp = withIdempotency(idempotencyKey || payload.idempotency_key);
    return request(`/api/neco/applications/${encodeURIComponent(idOrRef)}/submit`, {
      method: 'POST',
      headers: idemp.headers,
      body: JSON.stringify({
        ...payload,
        ...(idemp.key ? { idempotency_key: idemp.key } : {}),
      }),
    });
  },

  async listIndividualNecoApplications(params?: {
    session_id?: string;
  }): Promise<{
    success: boolean;
    total: number;
    applications: import('../types').NecoCandidateApplication[];
  }> {
    const qs = new URLSearchParams();
    qs.set('registration_type', 'individual');
    if (params?.session_id) qs.set('session_id', params.session_id);
    return request(`/api/neco/applications?${qs.toString()}`);
  },

  async getIndividualNecoApplication(idOrRef: string): Promise<{
    success: boolean;
    application: import('../types').NecoCandidateApplication;
    status_history: import('../types').NecoStatusHistoryItem[];
  }> {
    return request(`/api/neco/applications/${encodeURIComponent(idOrRef)}`);
  },

  // ===========================================================================
  // NECO NCEE Registration (Phase 3 — School Bulk Registration, No Payment)
  // ===========================================================================

  async fetchProtectedDownload(url: string, fallbackFilename: string): Promise<string> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch(url, { method: 'GET', headers });
    if (!response.ok) {
      let msg = `Failed to download file (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.message) msg = errJson.message;
      } catch {
      }
      throw new ApiError(msg, { statusCode: response.status });
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
    const filename = match && match[1]
      ? decodeURIComponent(match[1].replace(/["']/g, '').trim())
      : fallbackFilename;

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    return filename;
  },

  async downloadNecoTemplate(format: 'xlsx' | 'csv' = 'xlsx', sessionId?: string): Promise<string> {
    const qs = new URLSearchParams({ format });
    if (sessionId) qs.set('session_id', sessionId);
    const ext = format === 'csv' ? 'csv' : 'xlsx';
    return api.fetchProtectedDownload(
      `/api/neco/template?${qs.toString()}`,
      `neco_ncee_bulk_template.${ext}`
    );
  },

  async getNecoSchoolProfile(): Promise<{
    success: boolean;
    school_profile: import('../types').NecoSchoolProfile | null;
  }> {
    return request('/api/neco/school-profile');
  },

  async saveNecoSchoolProfile(payload: {
    school_name: string;
    school_type: string;
    registration_number?: string;
    principal_name?: string;
    contact_person: string;
    phone_number: string;
    email: string;
    country?: string;
    state: string;
    lga: string;
    address: string;
  }): Promise<{
    success: boolean;
    message: string;
    school_profile: import('../types').NecoSchoolProfile;
  }> {
    return request('/api/neco/school-profile', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listNecoBatches(): Promise<{
    success: boolean;
    batches: import('../types').NecoBatchSummary[];
  }> {
    return request('/api/neco/batches');
  },

  async createNecoBatch(payload: {
    session_id: string;
    batch_title?: string;
    school_profile_id?: string;
  }): Promise<{
    success: boolean;
    message: string;
    batch: import('../types').NecoBatchSummary;
    candidates: import('../types').NecoBatchCandidateItem[];
  }> {
    return request('/api/neco/batches', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateNecoBatch(
    batchIdOrRef: string,
    payload: { batch_title: string }
  ): Promise<{
    success: boolean;
    message: string;
    batch: import('../types').NecoBatchSummary;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteNecoBatch(batchIdOrRef: string): Promise<{
    success: boolean;
    message: string;
    deleted_batch_id: string;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}`, {
      method: 'DELETE',
    });
  },

  async getNecoBatch(batchIdOrRef: string): Promise<{
    success: boolean;
    batch: import('../types').NecoBatchSummary;
    kpi: import('../types').NecoBatchKpi;
    candidates: import('../types').NecoBatchCandidateItem[];
    status_history: import('../types').NecoStatusHistoryItem[];
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}`);
  },

  async addNecoBatchCandidates(
    batchIdOrRef: string,
    payload: {
      candidates?: Array<Record<string, any>>;
      strict_validation?: boolean;
      [key: string]: any;
    }
  ): Promise<{
    success: boolean;
    message: string;
    batch: import('../types').NecoBatchSummary;
    kpi: import('../types').NecoBatchKpi;
    added_candidates: import('../types').NecoBatchCandidateItem[];
    added_count: number;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/candidates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateNecoBatchCandidate(
    batchIdOrRef: string,
    candidateIdOrRef: string,
    payload: Record<string, any>
  ): Promise<{
    success: boolean;
    message: string;
    candidate: import('../types').NecoBatchCandidateItem;
    batch: import('../types').NecoBatchSummary;
    kpi: import('../types').NecoBatchKpi;
  }> {
    return request(
      `/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/candidates/${encodeURIComponent(candidateIdOrRef)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  async deleteNecoBatchCandidate(
    batchIdOrRef: string,
    candidateIdOrRef: string
  ): Promise<{
    success: boolean;
    message: string;
    deleted_candidate_id: string;
    batch: import('../types').NecoBatchSummary;
    kpi: import('../types').NecoBatchKpi;
  }> {
    return request(
      `/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/candidates/${encodeURIComponent(candidateIdOrRef)}`,
      { method: 'DELETE' }
    );
  },

  async importNecoBatchExcel(
    batchIdOrRef: string,
    file: File,
    mode: 'preview' | 'commit'
  ): Promise<import('../types').NecoExcelImportResponse> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', mode);
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/import-excel`, {
      method: 'POST',
      body: fd,
      timeoutMs: 90000,
    });
  },

  async uploadNecoBatchPassports(
    batchIdOrRef: string,
    files: File[]
  ): Promise<import('../types').NecoBatchPassportUploadResponse> {
    const fd = new FormData();
    files.forEach((f) => fd.append('passports[]', f));
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/passports/upload`, {
      method: 'POST',
      body: fd,
      timeoutMs: 90000,
    });
  },

  async listNecoBatchUnmatchedPassports(batchIdOrRef: string): Promise<{
    success: boolean;
    batch_id: string;
    unmatched_passports: import('../types').NecoUnmatchedPassportItem[];
    total: number;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/passports/unmatched`);
  },

  async assignNecoBatchPassport(
    batchIdOrRef: string,
    candidateId: string,
    documentId: string
  ): Promise<{
    success: boolean;
    message: string;
    candidate: import('../types').NecoBatchCandidateItem;
    duplicate_warning?: string | null;
    unmatched_passports: import('../types').NecoUnmatchedPassportItem[];
    kpi: import('../types').NecoBatchKpi;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/passports/assign`, {
      method: 'POST',
      body: JSON.stringify({ candidate_id: candidateId, document_id: documentId }),
    });
  },

  async downloadNecoCandidateDocument(candidateIdOrRef: string, fallbackFilename?: string): Promise<string> {
    const safeName = fallbackFilename || `neco_ncee_document_${candidateIdOrRef}.pdf`;
    return api.fetchProtectedDownload(
      `/api/neco/candidates/${encodeURIComponent(candidateIdOrRef)}/document`,
      safeName
    );
  },

  async getNecoBatchReport(batchIdOrRef: string): Promise<import('../types').NecoBatchReportResponse> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/report?format=json`);
  },

  async downloadNecoBatchReportCsv(batchIdOrRef: string, batchRef?: string): Promise<string> {
    const safeRef = (batchRef || batchIdOrRef).replace(/[^A-Za-z0-9_-]/g, '_');
    return api.fetchProtectedDownload(
      `/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/report?format=csv`,
      `neco_school_report_${safeRef}.csv`
    );
  },

  // --- NECO NCEE Phase 4: Wallet Checkout, Receipts & Self-Cancellation ---
  async quoteNecoIndividualApplication(
    idOrRef: string
  ): Promise<{ success: boolean; quote: import('../types').NecoIndividualQuote }> {
    return request(`/api/neco/applications/${encodeURIComponent(idOrRef)}/quote`);
  },

  async payNecoIndividualApplication(
    idOrRef: string,
    payload: { transaction_pin: string; idempotency_key: string }
  ): Promise<{
    success: boolean;
    message?: string;
    payment: import('../types').NecoPaymentReceipt;
    application: import('../types').NecoCandidateApplication | null;
    wallet_balance_after: number | null;
    idempotent_replay?: boolean;
  }> {
    return request(`/api/neco/applications/${encodeURIComponent(idOrRef)}/pay`, {
      method: 'POST',
      headers: {
        'X-Idempotency-Key': payload.idempotency_key,
      },
      body: JSON.stringify(payload),
    });
  },

  async cancelNecoIndividualApplication(
    idOrRef: string,
    reason?: string
  ): Promise<{
    success: boolean;
    message?: string;
    cancellation: import('../types').NecoCancellationResult;
    application: import('../types').NecoCandidateApplication | null;
  }> {
    return request(`/api/neco/applications/${encodeURIComponent(idOrRef)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || '' }),
    });
  },

  async quoteNecoBatchCheckout(
    batchIdOrRef: string,
    candidateIds?: string[]
  ): Promise<{ success: boolean; quote: import('../types').NecoBatchCheckoutQuote }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/checkout-quote`, {
      method: 'POST',
      body: JSON.stringify(
        candidateIds && candidateIds.length > 0 ? { candidate_ids: candidateIds } : {}
      ),
    });
  },

  async payNecoBatchCheckout(
    batchIdOrRef: string,
    payload: { transaction_pin: string; idempotency_key: string; candidate_ids?: string[] }
  ): Promise<{
    success: boolean;
    message?: string;
    payment: import('../types').NecoPaymentReceipt;
    committed_batch: import('../types').NecoBatchSummary | null;
    source_batch: import('../types').NecoBatchSummary | null;
    was_split: boolean;
    wallet_balance_after: number | null;
    idempotent_replay?: boolean;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/pay`, {
      method: 'POST',
      headers: {
        'X-Idempotency-Key': payload.idempotency_key,
      },
      body: JSON.stringify(payload),
    });
  },

  async cancelNecoBatchCheckout(
    batchIdOrRef: string,
    reason?: string
  ): Promise<{
    success: boolean;
    message?: string;
    cancellation: import('../types').NecoCancellationResult;
    batch: import('../types').NecoBatchSummary | null;
  }> {
    return request(`/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason || '' }),
    });
  },

  async listNecoPayments(
    limit: number = 50
  ): Promise<{ success: boolean; payments: import('../types').NecoPaymentReceipt[] }> {
    return request(`/api/neco/payments?limit=${encodeURIComponent(String(limit))}`);
  },

  async getNecoPaymentReceipt(
    reference: string
  ): Promise<{ success: boolean; payment: import('../types').NecoPaymentReceipt }> {
    return request(`/api/neco/payments/${encodeURIComponent(reference)}`);
  },

  // --- NECO NCEE Phase 5: Admin Manual Processing & Fulfilment ---
  async adminListNecoQueue(params: {
    registration_type?: 'all' | 'individual' | 'school_bulk';
    status?: string;
    verification_status?: string;
    assignee?: string;
    session_id?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<import('../types').NecoAdminQueueResponse> {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/admin/neco/queue${suffix}`);
  },

  async adminGetNecoBatchDetail(
    batchIdOrRef: string
  ): Promise<import('../types').NecoAdminBatchDetailResponse> {
    return request(`/api/admin/neco/batches/${encodeURIComponent(batchIdOrRef)}`);
  },

  async adminSaveNecoQuotaReference(
    batchIdOrRef: string,
    payload: {
      remita_rrr?: string;
      neco_quota_reference?: string;
      quota_slots_purchased?: number | null;
      mark_processing?: boolean;
    }
  ): Promise<import('../types').NecoAdminBatchDetailResponse> {
    return request(`/api/admin/neco/batches/${encodeURIComponent(batchIdOrRef)}/quota-reference`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminDownloadNecoOperatorSheet(batchIdOrRef: string, batchRef?: string): Promise<string> {
    const safeRef = (batchRef || batchIdOrRef).replace(/[^A-Za-z0-9_-]/g, '_');
    return api.fetchProtectedDownload(
      `/api/admin/neco/batches/${encodeURIComponent(batchIdOrRef)}/export-sheet`,
      `NECO_NCEE_Operator_Sheet_${safeRef}.csv`
    );
  },

  async adminDownloadNecoPassportsZip(batchIdOrRef: string, batchRef?: string): Promise<string> {
    const safeRef = (batchRef || batchIdOrRef).replace(/[^A-Za-z0-9_-]/g, '_');
    return api.fetchProtectedDownload(
      `/api/admin/neco/batches/${encodeURIComponent(batchIdOrRef)}/passports-zip`,
      `NECO_NCEE_Passports_${safeRef}.zip`
    );
  },

  async adminUpdateNecoCandidateStatus(
    candidateIdOrRef: string,
    payload: {
      status: 'under_review' | 'processing' | 'query_required';
      clarification_note?: string;
      neco_exam_number?: string;
    }
  ): Promise<import('../types').NecoAdminBatchDetailResponse> {
    return request(`/api/admin/neco/candidates/${encodeURIComponent(candidateIdOrRef)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminUploadNecoCandidatePhotocard(
    candidateIdOrRef: string,
    file: File,
    necoExamNumber?: string,
    note?: string
  ): Promise<{
    success: boolean;
    message?: string;
    document: {
      id: string;
      original_name: string;
      mime_type: string;
      file_size: number;
      sha256_hash: string;
      version_number: number;
      verification_status: string;
      release_status: string;
    };
    detail: import('../types').NecoAdminBatchDetailResponse;
  }> {
    const fd = new FormData();
    fd.append('file', file);
    if (necoExamNumber && necoExamNumber.trim() !== '') {
      fd.append('neco_exam_number', necoExamNumber.trim());
    }
    if (note && note.trim() !== '') {
      fd.append('note', note.trim());
    }
    return request(`/api/admin/neco/candidates/${encodeURIComponent(candidateIdOrRef)}/upload-photocard`, {
      method: 'POST',
      body: fd,
      timeoutMs: 90000,
    });
  },

  async adminVerifyNecoCandidatePhotocard(
    candidateIdOrRef: string,
    decision: 'verify' | 'reject',
    notes?: string
  ): Promise<import('../types').NecoAdminBatchDetailResponse> {
    return request(`/api/admin/neco/candidates/${encodeURIComponent(candidateIdOrRef)}/verify-photocard`, {
      method: 'POST',
      body: JSON.stringify({ decision, notes: notes || '' }),
    });
  },

  async adminApproveNecoCompletion(
    batchIdOrRef: string,
    payload: { candidate_id?: string; notes?: string } = {}
  ): Promise<{
    success: boolean;
    message?: string;
    approval: {
      released_count: number;
      completed_candidate_count: number;
      total_active_candidates: number;
      batch_completed: boolean;
    };
    detail: import('../types').NecoAdminBatchDetailResponse;
  }> {
    return request(`/api/admin/neco/batches/${encodeURIComponent(batchIdOrRef)}/approve-completion`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminRejectNecoBatch(
    batchIdOrRef: string,
    reason: string
  ): Promise<{
    success: boolean;
    message?: string;
    rejection: {
      batch_id: string;
      batch_reference: string;
      payment_reference: string | null;
      refund_reference: string | null;
      refund_amount: number;
      candidates_refunded: number;
      slots_released: number;
      reason: string;
    };
    detail: import('../types').NecoAdminBatchDetailResponse;
  }> {
    return request(`/api/admin/neco/batches/${encodeURIComponent(batchIdOrRef)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  // --- NECO NCEE Phase 6: Customer & School Tracking, Secure Downloads & Notifications ---
  async getNecoTrackingOverview(): Promise<import('../types').NecoTrackingOverviewResponse> {
    return request('/api/neco/tracking/overview');
  },

  async listNecoNotifications(limit = 40): Promise<{
    success?: boolean;
    notifications: import('../types').NecoNotificationItem[];
    count: number;
  }> {
    return request(`/api/neco/notifications?limit=${encodeURIComponent(String(limit))}`);
  },

  async downloadNecoCandidatePhotocard(candidateIdOrRef: string, fallbackFilename?: string): Promise<string> {
    const safeRef = candidateIdOrRef.replace(/[^A-Za-z0-9_-]/g, '_');
    return api.fetchProtectedDownload(
      `/api/neco/candidates/${encodeURIComponent(candidateIdOrRef)}/photocard`,
      fallbackFilename || `NECO_PhotoCard_${safeRef}.pdf`
    );
  },

  async downloadNecoBatchPhotocardsZip(batchIdOrRef: string, batchRef?: string): Promise<string> {
    const safeRef = (batchRef || batchIdOrRef).replace(/[^A-Za-z0-9_-]/g, '_');
    return api.fetchProtectedDownload(
      `/api/neco/batches/${encodeURIComponent(batchIdOrRef)}/photocards-zip`,
      `NECO_NCEE_PhotoCards_${safeRef}.zip`
    );
  },

  async downloadNecoMultiPhotocardsZip(
    candidateIds: string[],
    batchId?: string,
    fallbackFilename?: string
  ): Promise<string> {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (token && token !== 'undefined' && token !== 'null') {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch('/api/neco/photocards/download-zip', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        candidate_ids: candidateIds,
        ...(batchId ? { batch_id: batchId } : {}),
      }),
    });
    if (!response.ok) {
      let msg = `Failed to download photo cards archive (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.message) msg = errJson.message;
      } catch {
      }
      throw new ApiError(msg, { statusCode: response.status });
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
    const filename =
      match && match[1]
        ? decodeURIComponent(match[1].replace(/["']/g, '').trim())
        : fallbackFilename || `NECO_NCEE_PhotoCards_${candidateIds.length}_selected.zip`;

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    return filename;
  },

  // --- NECO NCEE Admin Catalog Configuration (Sessions, Unity Colleges & Exam Centres) ---
  async adminListNecoSessions(): Promise<{
    success: boolean;
    sessions: import('../types').NecoAdminSessionRecord[];
  }> {
    return request('/api/admin/neco/sessions');
  },

  async adminSaveNecoSession(
    payload: import('../types').NecoAdminSessionPayload,
    id?: string
  ): Promise<{
    success: boolean;
    message?: string;
    session: import('../types').NecoAdminSessionRecord;
  }> {
    const targetId = (id || payload.id || '').trim();
    if (targetId) {
      return request(`/api/admin/neco/sessions/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/neco/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminListNecoUnityColleges(): Promise<{
    success: boolean;
    unity_colleges: import('../types').NecoUnityCollegeItem[];
  }> {
    return request('/api/admin/neco/unity-colleges');
  },

  async adminSaveNecoUnityCollege(
    payload: import('../types').NecoAdminUnityCollegePayload
  ): Promise<{
    success: boolean;
    message?: string;
    unity_college: import('../types').NecoUnityCollegeItem;
  }> {
    return request('/api/admin/neco/unity-colleges', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminListNecoExamCentres(sessionId?: string): Promise<{
    success: boolean;
    exam_centres: import('../types').NecoExamCentreItem[];
  }> {
    const qs = sessionId && sessionId.trim() !== ''
      ? `?session_id=${encodeURIComponent(sessionId.trim())}`
      : '';
    return request(`/api/admin/neco/exam-centres${qs}`);
  },

  async adminSaveNecoExamCentre(
    payload: import('../types').NecoAdminExamCentrePayload
  ): Promise<{
    success: boolean;
    message?: string;
    exam_centre: import('../types').NecoExamCentreItem;
  }> {
    return request('/api/admin/neco/exam-centres', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // =========================================================================
  // HAMBAK TECH DIGITAL TRAINING ACADEMY (HTDA LMS)
  // =========================================================================

  // --- Student LMS Endpoints ---
  async getStudentLmsWorkspace(studentId?: string): Promise<{
    success: boolean;
    enrolled: boolean;
    message?: string;
    students: import('../types').AcademyStudent[];
    active_student?: import('../types').AcademyStudent & {
      cohort?: import('../types').AcademyCohort | null;
      instructor?: import('../types').AcademyInstructor | null;
      instructor_whatsapp_url?: string | null;
      lesson_completion_percent?: number;
      lessons_completed?: number;
      lessons_total?: number;
    };
    eligibility?: import('../types').AcademyEligibilityStatus;
    modules?: import('../types').AcademyModule[];
    lessons?: Array<
      import('../types').AcademyLesson & {
        has_resource?: boolean;
        resource_download_url?: string | null;
      }
    >;
    timetable?: import('../types').AcademyTimetableSession[];
    attendance?: import('../types').AcademyAttendanceRecord[];
    labs?: import('../types').AcademyLab[];
    workstations?: import('../types').AcademyWorkstation[];
    practical_bookings?: import('../types').AcademyPracticalBooking[];
    assessments?: Array<
      import('../types').AcademyAssessment & {
        questions?: import('../types').AcademyAssessmentQuestion[];
        submission?: (import('../types').AcademySubmission & {
          attachment_download_url?: string | null;
          answers?: Record<string, string>;
        }) | null;
      }
    >;
    invoice?: import('../types').AcademyTuitionInvoice;
    payments?: Array<
      import('../types').AcademyPayment & {
        has_proof?: boolean;
        receipt_download_url?: string | null;
        proof_download_url?: string | null;
      }
    >;
    certificates?: Array<
      import('../types').AcademyCertificate & {
        pdf_download_url?: string;
      }
    >;
    announcements?: import('../types').AcademyAnnouncement[];
    academy_settings?: import('../types').AcademySettings & { whatsapp_url?: string | null };
    bank_transfer_details?: {
      bank_name?: string;
      account_name?: string;
      account_number?: string;
    };
  }> {
    const qs = studentId ? `?student_id=${encodeURIComponent(studentId)}` : '';
    return request(`/api/student/academy/workspace${qs}`);
  },

  async toggleStudentLessonProgress(
    lessonId: string,
    payload: {
      student_id?: string;
      status: 'not_started' | 'in_progress' | 'completed';
      progress_percent?: number;
      time_spent_mins?: number;
    }
  ): Promise<{
    success: boolean;
    message?: string;
    eligibility?: import('../types').AcademyEligibilityStatus;
  }> {
    return request(`/api/student/academy/lessons/${encodeURIComponent(lessonId)}/progress`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async bookStudentPracticalSlot(payload: {
    student_id?: string;
    lab_id: string;
    workstation_id: string;
    booking_date: string;
    slot_label: string;
    purpose?: string;
    lesson_id?: string;
  }): Promise<{
    success: boolean;
    message?: string;
    booking?: import('../types').AcademyPracticalBooking;
  }> {
    return request('/api/student/academy/practicals/book', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async cancelStudentPracticalBooking(bookingId: string): Promise<{
    success: boolean;
    message?: string;
  }> {
    return request(`/api/student/academy/practicals/${encodeURIComponent(bookingId)}/cancel`, {
      method: 'POST',
    });
  },

  async uploadStudentAssessmentFile(
    file: File,
    studentId?: string
  ): Promise<{
    success: boolean;
    stored_name: string;
    original_name: string;
    mime: string;
    size: number;
  }> {
    const formData = new FormData();
    formData.append('file', file);
    if (studentId) formData.append('student_id', studentId);
    return request('/api/student/academy/assessments/upload', {
      method: 'POST',
      body: formData,
    });
  },

  async submitStudentAssessment(
    assessmentId: string,
    payload: {
      student_id?: string;
      answers?: Record<string, string>;
      text_response?: string;
      attachment_path?: string;
      attachment_name?: string;
    }
  ): Promise<{
    success: boolean;
    message?: string;
    submission?: import('../types').AcademySubmission;
    eligibility?: import('../types').AcademyEligibilityStatus;
  }> {
    return request(`/api/student/academy/assessments/${encodeURIComponent(assessmentId)}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async payStudentTuitionWithWallet(payload: {
    student_id?: string;
    amount: number;
    pin: string;
    idempotency_key?: string;
  }): Promise<{
    success: boolean;
    message?: string;
    payment?: import('../types').AcademyPayment;
    invoice?: import('../types').AcademyTuitionInvoice;
    wallet_balance?: number;
    receipt_download_url?: string;
    eligibility?: import('../types').AcademyEligibilityStatus;
    idempotent_replay?: boolean;
  }> {
    const idem = payload.idempotency_key || `htda_tuition_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return request('/api/student/academy/tuition/pay-wallet', {
      method: 'POST',
      headers: { 'X-Idempotency-Key': idem },
      body: JSON.stringify({ ...payload, idempotency_key: idem }),
    });
  },

  async initStudentTuitionPaystack(payload: {
    student_id?: string;
    amount: number;
    callback_url?: string;
  }): Promise<{
    success: boolean;
    message?: string;
    payment_id: string;
    reference: string;
    authorization_url: string;
    access_code?: string | null;
    amount: number;
  }> {
    return request('/api/student/academy/tuition/pay-paystack/init', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async verifyStudentTuitionPaystack(reference: string): Promise<{
    success: boolean;
    message?: string;
    payment?: import('../types').AcademyPayment;
    invoice?: import('../types').AcademyTuitionInvoice;
    receipt_download_url?: string;
  }> {
    return request('/api/student/academy/tuition/pay-paystack/verify', {
      method: 'POST',
      body: JSON.stringify({ reference }),
    });
  },

  async uploadStudentTuitionProof(
    file: File,
    studentId?: string
  ): Promise<{
    success: boolean;
    stored_name: string;
    original_name: string;
    mime: string;
    size: number;
  }> {
    const formData = new FormData();
    formData.append('file', file);
    if (studentId) formData.append('student_id', studentId);
    return request('/api/student/academy/tuition/upload-proof', {
      method: 'POST',
      body: formData,
    });
  },

  async submitStudentTuitionBankTransfer(payload: {
    student_id?: string;
    amount: number;
    payer_name: string;
    gateway_reference: string;
    proof_file_path?: string;
    notes?: string;
  }): Promise<{
    success: boolean;
    message?: string;
    payment?: import('../types').AcademyPayment;
  }> {
    return request('/api/student/academy/tuition/submit-transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // --- Instructor LMS Endpoints ---
  async getInstructorLmsOverview(): Promise<{
    success: boolean;
    instructor: import('../types').AcademyInstructor | null;
    is_admin: boolean;
    courses: import('../types').AcademyCourse[];
    cohorts: import('../types').AcademyCohort[];
    students: import('../types').AcademyStudent[];
    modules: import('../types').AcademyModule[];
    lessons: Array<
      import('../types').AcademyLesson & {
        has_resource?: boolean;
        resource_download_url?: string | null;
      }
    >;
    timetable: import('../types').AcademyTimetableSession[];
    attendance: import('../types').AcademyAttendanceRecord[];
    assessments: Array<
      import('../types').AcademyAssessment & {
        questions?: import('../types').AcademyAssessmentQuestion[];
      }
    >;
    submissions: Array<
      import('../types').AcademySubmission & {
        assessment_title?: string;
        assessment_type?: string;
        attachment_download_url?: string | null;
        answers?: Record<string, string>;
      }
    >;
    practical_bookings: import('../types').AcademyPracticalBooking[];
    announcements: import('../types').AcademyAnnouncement[];
  }> {
    return request('/api/instructor/academy/overview');
  },

  async updateInstructorLmsProfile(payload: Partial<import('../types').AcademyInstructor>): Promise<{
    success: boolean;
    message?: string;
    instructor: import('../types').AcademyInstructor;
  }> {
    return request('/api/instructor/academy/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async updateInstructorCohort(
    cohortId: string,
    payload: Partial<import('../types').AcademyCohort>
  ): Promise<{ success: boolean; message?: string; cohort: import('../types').AcademyCohort }> {
    return request(`/api/instructor/academy/cohorts/${encodeURIComponent(cohortId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async saveLmsModule(
    payload: Partial<import('../types').AcademyModule>,
    id?: string
  ): Promise<{ success: boolean; message?: string; module: import('../types').AcademyModule }> {
    if (id) {
      return request(`/api/instructor/academy/modules/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/instructor/academy/modules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteLmsModule(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/instructor/academy/modules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async uploadLmsLessonMaterial(file: File): Promise<{
    success: boolean;
    stored_name: string;
    original_name: string;
    mime: string;
    size: number;
  }> {
    const formData = new FormData();
    formData.append('file', file);
    return request('/api/instructor/academy/lessons/upload', {
      method: 'POST',
      body: formData,
    });
  },

  async saveLmsLesson(
    payload: Partial<import('../types').AcademyLesson>,
    id?: string
  ): Promise<{ success: boolean; message?: string; lesson: import('../types').AcademyLesson }> {
    if (id) {
      return request(`/api/instructor/academy/lessons/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/instructor/academy/lessons', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteLmsLesson(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/instructor/academy/lessons/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async saveLmsTimetableSession(
    payload: Partial<import('../types').AcademyTimetableSession>,
    id?: string
  ): Promise<{ success: boolean; message?: string; session: import('../types').AcademyTimetableSession }> {
    if (id) {
      return request(`/api/instructor/academy/timetable/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/instructor/academy/timetable', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteLmsTimetableSession(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/instructor/academy/timetable/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async markLmsAttendance(payload: {
    cohort_id: string;
    class_date: string;
    session_topic?: string;
    records: Array<{
      student_id: string;
      status: 'present' | 'absent' | 'late' | 'excused';
      notes?: string;
    }>;
  }): Promise<{ success: boolean; message?: string }> {
    return request('/api/instructor/academy/attendance/mark', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async verifyLmsPracticalBooking(
    bookingId: string,
    payload: {
      status: 'checked_in' | 'completed' | 'no_show' | 'cancelled';
      completion_notes?: string;
    }
  ): Promise<{ success: boolean; message?: string }> {
    return request(`/api/instructor/academy/practicals/${encodeURIComponent(bookingId)}/verify`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async saveLmsAssessment(
    payload: Partial<import('../types').AcademyAssessment> & {
      questions?: import('../types').AcademyAssessmentQuestion[];
    },
    id?: string
  ): Promise<{ success: boolean; message?: string; assessment: import('../types').AcademyAssessment }> {
    if (id) {
      return request(`/api/instructor/academy/assessments/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/instructor/academy/assessments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteLmsAssessment(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/instructor/academy/assessments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async gradeLmsSubmission(
    submissionId: string,
    payload: {
      score: number;
      status?: 'graded' | 'returned';
      feedback?: string;
    }
  ): Promise<{ success: boolean; message?: string; submission?: import('../types').AcademySubmission }> {
    return request(`/api/instructor/academy/submissions/${encodeURIComponent(submissionId)}/grade`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async postInstructorAnnouncement(payload: {
    course_id?: string | null;
    cohort_id?: string | null;
    target_role?: 'all' | 'student' | 'instructor';
    title: string;
    message: string;
    priority?: 'normal' | 'important' | 'urgent';
    send_email?: boolean;
  }): Promise<{ success: boolean; message?: string; announcement?: import('../types').AcademyAnnouncement }> {
    return request('/api/instructor/academy/announcements', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // --- Admin LMS Endpoints ---
  async getAdminAcademyLmsOverview(): Promise<{
    success: boolean;
    instructors: import('../types').AcademyInstructor[];
    cohorts: import('../types').AcademyCohort[];
    timetable: import('../types').AcademyTimetableSession[];
    modules: import('../types').AcademyModule[];
    lessons: Array<
      import('../types').AcademyLesson & {
        has_resource?: boolean;
        resource_download_url?: string | null;
      }
    >;
    labs: import('../types').AcademyLab[];
    workstations: import('../types').AcademyWorkstation[];
    practical_bookings: import('../types').AcademyPracticalBooking[];
    assessments: Array<
      import('../types').AcademyAssessment & {
        questions?: import('../types').AcademyAssessmentQuestion[];
      }
    >;
    submissions: Array<
      import('../types').AcademySubmission & {
        assessment_title?: string;
        assessment_type?: string;
        attachment_download_url?: string | null;
        answers?: Record<string, string>;
      }
    >;
    invoices: import('../types').AcademyTuitionInvoice[];
    payments: Array<
      import('../types').AcademyPayment & {
        has_proof?: boolean;
        receipt_download_url?: string | null;
        proof_download_url?: string | null;
      }
    >;
    certificates: Array<
      import('../types').AcademyCertificate & {
        pdf_download_url?: string;
      }
    >;
    announcements: import('../types').AcademyAnnouncement[];
    portal_users: Array<{
      id: string;
      full_name: string;
      email: string;
      phone_number?: string;
      role: string;
      assigned_dashboard?: string;
      status: string;
    }>;
    reports: import('../types').AcademyReportSummary;
  }> {
    return request('/api/admin/academy/lms/overview');
  },

  async saveAdminLmsInstructor(
    payload: Partial<import('../types').AcademyInstructor>,
    id?: string
  ): Promise<{ success: boolean; message?: string; instructor: import('../types').AcademyInstructor }> {
    if (id) {
      return request(`/api/admin/academy/lms/instructors/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/academy/lms/instructors', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminLmsInstructor(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/academy/lms/instructors/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async saveAdminLmsCohort(
    payload: Partial<import('../types').AcademyCohort>,
    id?: string
  ): Promise<{ success: boolean; message?: string; cohort: import('../types').AcademyCohort }> {
    if (id) {
      return request(`/api/admin/academy/lms/cohorts/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/academy/lms/cohorts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminLmsCohort(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/academy/lms/cohorts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async assignAdminLmsStudentCohort(
    studentRecordId: string,
    payload: {
      cohort_id?: string | null;
      instructor_id?: string | null;
      delivery_mode?: string;
    }
  ): Promise<{ success: boolean; message?: string; student?: import('../types').AcademyStudent }> {
    return request(`/api/admin/academy/lms/students/${encodeURIComponent(studentRecordId)}/assign-cohort`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async saveAdminLmsLab(
    payload: Partial<import('../types').AcademyLab>,
    id?: string
  ): Promise<{ success: boolean; message?: string; lab: import('../types').AcademyLab }> {
    if (id) {
      return request(`/api/admin/academy/lms/labs/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/academy/lms/labs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminLmsLab(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/academy/lms/labs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async saveAdminLmsWorkstation(
    payload: Partial<import('../types').AcademyWorkstation>,
    id?: string
  ): Promise<{ success: boolean; message?: string; workstation: import('../types').AcademyWorkstation }> {
    if (id) {
      return request(`/api/admin/academy/lms/workstations/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    return request('/api/admin/academy/lms/workstations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminLmsWorkstation(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/academy/lms/workstations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async adjustAdminLmsInvoice(
    invoiceId: string,
    payload: {
      total_amount?: number;
      waived?: boolean;
      installment_allowed?: boolean;
      min_initial_amount?: number;
      due_date?: string | null;
      notes?: string;
    }
  ): Promise<{ success: boolean; message?: string; invoice: import('../types').AcademyTuitionInvoice }> {
    return request(`/api/admin/academy/lms/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async verifyAdminLmsPayment(
    paymentId: string,
    payload: { action: 'confirm' | 'reject'; notes?: string }
  ): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/academy/lms/payments/${encodeURIComponent(paymentId)}/verify`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async recordAdminLmsManualPayment(payload: {
    student_id: string;
    amount: number;
    channel?: 'manual' | 'bank_transfer';
    payer_name?: string;
    notes?: string;
  }): Promise<{
    success: boolean;
    message?: string;
    payment?: import('../types').AcademyPayment;
    invoice?: import('../types').AcademyTuitionInvoice;
  }> {
    return request('/api/admin/academy/lms/payments/manual', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async checkAdminLmsStudentEligibility(studentRecordId: string): Promise<{
    success: boolean;
    student?: import('../types').AcademyStudent;
    eligibility: import('../types').AcademyEligibilityStatus;
  }> {
    return request(`/api/admin/academy/lms/students/${encodeURIComponent(studentRecordId)}/eligibility`);
  },

  async issueAdminLmsCertificate(
    studentRecordId: string,
    payload: {
      override_eligibility?: boolean;
      override_reason?: string;
      grade_label?: string;
    }
  ): Promise<{
    success: boolean;
    message?: string;
    certificate?: import('../types').AcademyCertificate & { pdf_download_url?: string };
  }> {
    return request(`/api/admin/academy/lms/students/${encodeURIComponent(studentRecordId)}/issue-certificate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async toggleAdminLmsCertificateStatus(
    certificateId: string,
    payload: { status: 'active' | 'revoked'; reason?: string }
  ): Promise<{ success: boolean; message?: string; certificate?: import('../types').AcademyCertificate }> {
    return request(`/api/admin/academy/lms/certificates/${encodeURIComponent(certificateId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async postAdminLmsAnnouncement(payload: {
    course_id?: string | null;
    cohort_id?: string | null;
    target_role?: 'all' | 'student' | 'instructor';
    title: string;
    message: string;
    priority?: 'normal' | 'important' | 'urgent';
    send_email?: boolean;
  }): Promise<{ success: boolean; message?: string; announcement?: import('../types').AcademyAnnouncement }> {
    return request('/api/admin/academy/lms/announcements', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminLmsAnnouncement(id: string): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/academy/lms/announcements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getAdminLmsReports(): Promise<{
    success: boolean;
    reports: import('../types').AcademyReportSummary;
  }> {
    return request('/api/admin/academy/lms/reports');
  },
  async getDeveloperPortalOverview(): Promise<any> {
    return request('/api/developer-portal/overview');
  },
  async getDeveloperPortalBilling(): Promise<any> {
    return request('/api/developer-portal/billing');
  },
  async saveDeveloperPortalProfile(payload: {
    organization_name: string;
    website_url: string;
    primary_use_case: string;
    technical_contact_email: string;
    webhook_default_url: string;
    accept_terms: boolean;
  }): Promise<any> {
    return request('/api/developer-portal/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  async createDeveloperPortalApp(payload: {
    app_name: string;
    description: string;
    environment: 'sandbox' | 'production';
    allowed_scopes: string[];
    ip_allowlist: string[];
  }): Promise<any> {
    return request('/api/developer-portal/apps', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async issueDeveloperPortalKey(payload: {
    app_id: string;
    key_label: string;
    rotate_from_key_id?: string;
  }): Promise<any> {
    return request('/api/developer-portal/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async revokeDeveloperPortalKey(keyId: string): Promise<any> {
    return request(`/api/developer-portal/keys/${encodeURIComponent(keyId)}`, {
      method: 'DELETE',
    });
  },
  async submitDeveloperPortalFeedback(payload: {
    endpoint_key: string;
    category: string;
    rating: number;
    comment: string;
  }): Promise<any> {
    return request('/api/developer-portal/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async listDeveloperWebhooks(): Promise<any> {
    return request('/api/developer-portal/webhooks');
  },
  async createDeveloperWebhook(payload: {
    webhook_url: string;
    description?: string;
    subscribed_events: string[];
    environment?: 'sandbox' | 'production';
    app_id?: string;
  }): Promise<any> {
    return request('/api/developer-portal/webhooks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async updateDeveloperWebhook(
    id: string,
    payload: { webhook_url?: string; subscribed_events?: string[]; status?: string }
  ): Promise<any> {
    return request(`/api/developer-portal/webhooks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  async retryDeveloperWebhookDelivery(id: string): Promise<any> {
    return request(`/api/developer-portal/webhook-deliveries/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    });
  },
  async listDeveloperIncidents(): Promise<any> {
    return request('/api/developer-portal/incidents');
  },
  async submitDeveloperIncident(payload: {
    title: string;
    description: string;
    endpoint_key?: string;
    request_id?: string;
  }): Promise<any> {
    return request('/api/developer-portal/incidents', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async runDeveloperSandboxExplorer(params: {
    method: string;
    path: string;
    apiKey?: string;
    idempotencyKey?: string;
    body?: string;
  }): Promise<{ status: number; requestId: string; body: string }> {
    const cleanPath = params.path.startsWith('/') ? params.path : `/${params.path}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Api-Environment': 'sandbox',
    };
    if (params.apiKey?.trim()) headers['X-Api-Key'] = params.apiKey.trim();
    if (params.method === 'POST' && params.idempotencyKey?.trim()) {
      headers['Idempotency-Key'] = params.idempotencyKey.trim();
    }
    const r = await fetch(cleanPath, {
      method: params.method,
      headers,
      body: params.method === 'POST' ? params.body : undefined,
    });
    const text = await r.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // leave raw
    }
    return {
      status: r.status,
      requestId: r.headers.get('x-request-id') || '—',
      body: formatted,
    };
  },
  // Super Admin Global Service Activity & Monthly Reporting
  async getGlobalActivityDashboard(params?: {
    month?: string;
    date_from?: string;
    date_to?: string;
    sync?: boolean;
  }): Promise<any> {
    const qs = new URLSearchParams();
    if (params?.month) qs.set('month', params.month);
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.sync === false) qs.set('sync', '0');
    const q = qs.toString();
    return request(`/api/superadmin/global-service-activity/dashboard${q ? `?${q}` : ''}`);
  },
  async syncGlobalActivity(month?: string): Promise<any> {
    return request('/api/superadmin/global-service-activity/sync', {
      method: 'POST',
      body: JSON.stringify(month ? { month } : {}),
    });
  },
  async getGlobalActivityLogs(params?: {
    month?: string;
    date_from?: string;
    date_to?: string;
    category?: string;
    provider?: string;
    execution_method?: string;
    reassigned_only?: boolean;
    status?: string;
    actor_type?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<any> {
    const qs = new URLSearchParams();
    if (params?.month) qs.set('month', params.month);
    if (params?.date_from) qs.set('date_from', params.date_from);
    if (params?.date_to) qs.set('date_to', params.date_to);
    if (params?.category) qs.set('category', params.category);
    if (params?.provider) qs.set('provider', params.provider);
    if (params?.execution_method) qs.set('execution_method', params.execution_method);
    if (params?.reassigned_only) qs.set('reassigned_only', '1');
    if (params?.status) qs.set('status', params.status);
    if (params?.actor_type) qs.set('actor_type', params.actor_type);
    if (params?.search) qs.set('search', params.search);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return request(`/api/superadmin/global-service-activity/logs${q ? `?${q}` : ''}`);
  },
  async getGlobalActivityLogDetail(id: string): Promise<any> {
    return request(`/api/superadmin/global-service-activity/logs/${encodeURIComponent(id)}`);
  },
  async generateGlobalActivityArchive(payload: {
    month: string;
    send_email: boolean;
    clear_after_verify: boolean;
    confirm_phrase?: string;
  }): Promise<any> {
    return request('/api/superadmin/global-service-activity/archives/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async downloadGlobalActivityArchive(archiveId: string, format: 'pdf' | 'xlsx' | 'json', fallbackFilename: string): Promise<void> {
    const token = getStoredToken();
    const res = await fetch(
      `/api/superadmin/global-service-activity/archives/${encodeURIComponent(archiveId)}/download/${encodeURIComponent(format)}`,
      {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      throw new Error(`Archive download failed (HTTP ${res.status}).`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async updateGlobalActivitySettings(payload: {
    auto_archive_enabled: boolean;
    extra_recipient_email: string;
  }): Promise<any> {
    return request('/api/superadmin/global-service-activity/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  async retryExpressSlip(id: string): Promise<{
    slip_result: {
      ok: boolean;
      status: string;
      already_completed?: boolean;
      document_id?: string;
      slip_type?: string;
      slip_label?: string;
      error?: string;
    };
    request: any;
    message?: string;
  }> {
    return request(`/api/additional-services/${encodeURIComponent(id)}/retry-express-slip`, {
      method: 'POST',
    });
  },
  async getMyServiceVisibility(): Promise<{
    is_superadmin: boolean;
    disabled_domains: string[];
    disabled_categories: string[];
    disabled_services: string[];
    disabled_options: Array<{ service_domain: string; service_key: string | null; option_key: string }>;
    active_rules_count: number;
  }> {
    return request('/api/me/service-visibility', { cache: 'no-store' });
  },
  async getServiceVisibilityRules(): Promise<{ rules: any[]; count: number }> {
    return request('/api/superadmin/service-visibility/rules', { cache: 'no-store' });
  },
  async getServiceVisibilityOptions(): Promise<{
    staff_users: Array<{ id: string; full_name: string; email: string; role: string; status: string }>;
    services: Array<{ service_key: string; name: string; provider_id: string; selling_price: number; is_active: number; category_code: string; category_name: string }>;
    categories: Array<{ code: string; name: string }>;
    domains: string[];
    scopes: string[];
    express_slip_options: Array<{ key: string; label: string; description: string }>;
  }> {
    return request('/api/superadmin/service-visibility/options');
  },
  async upsertServiceVisibilityRule(payload: {
    id?: string;
    scope_type: 'global' | 'group' | 'staff';
    target_user_id?: string | null;
    target_group?: string | null;
    service_domain: string;
    category_key?: string | null;
    service_key?: string | null;
    option_key?: string | null;
    is_enabled: boolean;
    reason?: string;
  }): Promise<{ rule: any; message?: string }> {
    return request('/api/superadmin/service-visibility/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async deleteServiceVisibilityRule(id: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/superadmin/service-visibility/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  async getRevenueAllocations(params?: { limit?: number; provider_id?: string; status?: string }): Promise<{
    allocations: any[];
    summary: Array<{ provider_id: string; allocation_role: string; status: string; entry_count: number; total_amount: number }>;
  }> {
    const q = new URLSearchParams();
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.provider_id) q.set('provider_id', params.provider_id);
    if (params?.status) q.set('status', params.status);
    const qs = q.toString();
    return request(`/api/superadmin/revenue-allocations${qs ? `?${qs}` : ''}`);
  },
};

export interface AdminOpsWalletSummary {
  id: string;
  user_id: string;
  wallet_code: string;
  balance: number;
  total_approved_funding: number;
  total_expenditure: number;
  total_refunded: number;
  pending_funding_count: number;
  pending_funding_amount: number;
  total_transactions: number;
  completed_transactions: number;
  pending_transactions: number;
  failed_transactions: number;
  currency: string;
  status: string;
  ledger_version: number;
  updated_at: string;
}

export interface AdminOpsPricingItem {
  service_key: string;
  name: string;
  category_code: string;
  provider_id: string;
  provider_name: string;
  provider_endpoint: string;
  provider_cost: number | null;
  base_provider_cost?: number;
  markup_type?: 'none' | 'fixed' | 'percentage';
  markup_rate?: number;
  markup_amount?: number;
  total_charge?: number;
  currency: string;
  cost_source: string;
  provider_options?: import('../types').AdminOpsProviderOption[];
  supports_subtypes?: boolean;
  subtypes?: import('../types').ProviderSubtypeOption[];
  executable: boolean;
  error: string | null;
}

export interface AdminOpsServiceMarkup {
  service_key: string;
  markup_type: 'inherit' | 'none' | 'fixed' | 'percentage';
  fixed_amount: number;
  percentage_rate: number;
  is_active: boolean;
  updated_at?: string | null;
}

export interface AdminOpsMarkupSettings {
  enabled: boolean;
  markup_type: 'none' | 'fixed' | 'percentage';
  fixed_amount: number;
  percentage_rate: number;
  updated_by?: string | null;
  updated_at?: string | null;
  service_overrides: AdminOpsServiceMarkup[];
}

export interface AdminOpsDailyReportSettings {
  daily_report_enabled: boolean;
  daily_report_email: string;
  daily_report_timezone: string;
  daily_report_time: string;
  has_cron_token: boolean;
  updated_at?: string | null;
}

export interface AdminOpsDailyReportLog {
  id: string;
  report_date: string;
  report_key: string;
  trigger_source: 'cron' | 'manual' | 'test';
  recipient_email: string;
  status: 'sent' | 'skipped' | 'failed';
  subject: string;
  snapshot?: Record<string, any> | null;
  error_message?: string | null;
  sent_at?: string | null;
  created_at: string;
}

export interface AdminOpsServiceBreakdownRow {
  service_key: string;
  service_name: string;
  provider_id: string;
  tx_count: number;
  failed_or_refunded: number;
  provider_costs: number;
  company_markup: number;
  wallet_debited: number;
  refund_total: number;
  realized_profit: number;
}

export interface AdminOpsFundingRequest {
  id: string;
  request_reference: string;
  wallet_id: string;
  wallet_code?: string;
  requested_by: string;
  requester_name?: string;
  requester_email?: string;
  requester_role?: string;
  amount: number;
  currency: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approved_by?: string | null;
  approver_email?: string | null;
  rejected_by?: string | null;
  rejector_email?: string | null;
  funding_source?: string | null;
  funding_reference?: string | null;
  rejection_reason?: string | null;
  credited_ledger_id?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface AdminOpsLedgerEntry {
  id: string;
  reference: string;
  entry_type: 'CREDIT' | 'DEBIT' | 'REFUND' | 'ADJUSTMENT';
  amount: number;
  balance_before: number;
  balance_after: number;
  category: string;
  provider_id?: string | null;
  service_key?: string | null;
  description: string;
  admin_name?: string;
  admin_email?: string;
  wallet_code?: string;
  created_at: string;
}

export interface AdminOpsTransactionRow {
  id: string;
  reference: string;
  execution_context: string;
  domain: string;
  service_key: string;
  service_name?: string;
  provider_id: string;
  provider_cost: number;
  actual_provider_cost: number | null;
  wallet_debited: number;
  refund_amount: number;
  status: string;
  masked_identifier?: string | null;
  admin_name?: string;
  admin_email?: string;
  wallet_code?: string;
  created_at: string;
}

export interface AdminOpsAccountingReport {
  summary: {
    funding_requests_total: number;
    approved_funding_count: number;
    approved_funding_amount: number;
    rejected_funding_count: number;
    rejected_funding_amount: number;
    pending_funding_count: number;
    pending_funding_amount: number;
    total_wallet_credits: number;
    total_wallet_debits: number;
    total_wallet_refunds: number;
    successful_nin_transactions: number;
    successful_bvn_transactions: number;
    failed_transactions: number;
    refunded_transactions: number;
    total_refund_amount: number;
    gross_provider_costs?: number;
    total_company_markup?: number;
    total_provider_cost_refunded?: number;
    total_markup_refunded?: number;
    realized_company_profit?: number;
    actual_provider_expenditure: number;
    thegreendome_direct_transactions?: number;
    thegreendome_direct_spend?: number;
    current_total_wallet_balance: number;
  };
  reconciliation: {
    expected_balance: number;
    actual_balance: number;
    variance: number;
    balanced: boolean;
    global_credits: number;
    global_debits: number;
    global_refunds: number;
  };
  wallets: Array<Record<string, any>>;
  per_admin: Array<Record<string, any>>;
  service_breakdown?: AdminOpsServiceBreakdownRow[];
}

export interface AdminOpsProviderWalletSnapshot {
  provider_id: string;
  provider_name: string;
  balance: number | null;
  currency: string;
  reachable: boolean;
  status: string;
  http_code?: number | null;
  latency_ms?: number;
  checked_at: string | null;
  error?: string | null;
}

export const adminOpsApi = {
  async getWalletSummary(entryType?: string): Promise<{ success: boolean; wallet: AdminOpsWalletSummary; ledger: AdminOpsLedgerEntry[] }> {
    const q = entryType ? `?entry_type=${encodeURIComponent(entryType)}` : '';
    return request(`/api/admin/ops/wallet${q}`);
  },
  async getTheGreenDomeWallet(): Promise<{ success: boolean; wallet: AdminOpsProviderWalletSnapshot }> {
    return request('/api/admin/ops/thegreendome-wallet');
  },
  async getPricingCatalog(): Promise<{ success: boolean; execution_context: string; pricing_mode: string; services: AdminOpsPricingItem[] }> {
    return request('/api/admin/ops/pricing');
  },
  async getTransactions(filters?: { admin_id?: string; service_key?: string; status?: string; start_date?: string; end_date?: string }): Promise<{ success: boolean; transactions: AdminOpsTransactionRow[] }> {
    const qs = new URLSearchParams();
    Object.entries(filters || {}).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const s = qs.toString();
    return request(`/api/admin/ops/transactions${s ? `?${s}` : ''}`);
  },
  async listFundingRequests(filters?: { status?: string; admin_id?: string; start_date?: string; end_date?: string }): Promise<{ success: boolean; requests: AdminOpsFundingRequest[] }> {
    const qs = new URLSearchParams();
    Object.entries(filters || {}).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const s = qs.toString();
    return request(`/api/admin/ops/funding-requests${s ? `?${s}` : ''}`);
  },
  async createFundingRequest(payload: { amount: number; reason: string; idempotency_key?: string }): Promise<{ success: boolean; message?: string; request: AdminOpsFundingRequest }> {
    const { headers, key } = withIdempotency(payload.idempotency_key);
    return request('/api/admin/ops/funding-requests', {
      method: 'POST',
      headers,
      body: JSON.stringify({ amount: payload.amount, reason: payload.reason, idempotency_key: key }),
    });
  },
  async approveFundingRequest(id: string, payload: { funding_source: string; funding_reference: string }): Promise<{ success: boolean; message?: string; wallet_balance_after: number }> {
    return request(`/api/admin/ops/funding-requests/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async rejectFundingRequest(id: string, payload: { rejection_reason: string }): Promise<{ success: boolean; message?: string }> {
    return request(`/api/admin/ops/funding-requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async getAccountingReport(filters?: { start_date?: string; end_date?: string; admin_id?: string; service_key?: string }): Promise<{ success: boolean } & AdminOpsAccountingReport> {
    const qs = new URLSearchParams();
    Object.entries(filters || {}).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const s = qs.toString();
    return request(`/api/admin/ops/accounting${s ? `?${s}` : ''}`);
  },
  async downloadAccountingCsv(kind: 'transactions' | 'funding' | 'ledger', filters?: { start_date?: string; end_date?: string; admin_id?: string; service_key?: string }): Promise<void> {
    const token = getStoredToken();
    const qs = new URLSearchParams({ kind });
    Object.entries(filters || {}).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const resp = await fetch(`/api/admin/ops/accounting/export?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) throw new Error('Unable to export CSV report.');
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `admin_ops_${kind}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async getMarkupSettings(): Promise<{ success: boolean; settings: AdminOpsMarkupSettings }> {
    return request('/api/admin/ops/markup-settings');
  },
  async saveMarkupSettings(payload: {
    enabled: boolean;
    markup_type: 'none' | 'fixed' | 'percentage';
    fixed_amount: number;
    percentage_rate: number;
  }): Promise<{ success: boolean; message?: string; settings: AdminOpsMarkupSettings }> {
    return request('/api/admin/ops/markup-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  async saveServiceMarkup(
    serviceKey: string,
    payload: {
      markup_type: 'inherit' | 'none' | 'fixed' | 'percentage';
      fixed_amount: number;
      percentage_rate: number;
      is_active?: boolean;
    }
  ): Promise<{ success: boolean; message?: string; settings: AdminOpsMarkupSettings }> {
    return request(`/api/admin/ops/markup-settings/services/${encodeURIComponent(serviceKey)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  async getDailyReportSettings(): Promise<{ success: boolean; settings: AdminOpsDailyReportSettings }> {
    return request('/api/admin/ops/daily-report/settings');
  },
  async saveDailyReportSettings(payload: {
    daily_report_enabled: boolean;
    daily_report_email: string;
  }): Promise<{ success: boolean; message?: string; settings: AdminOpsDailyReportSettings }> {
    return request('/api/admin/ops/daily-report/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  async listDailyReportLogs(limit = 30): Promise<{ success: boolean; logs: AdminOpsDailyReportLog[] }> {
    return request(`/api/admin/ops/daily-report/logs?limit=${encodeURIComponent(String(limit))}`);
  },
  async sendDailyReportNow(payload?: {
    date?: string;
    recipient_email?: string;
  }): Promise<{ success: boolean; message?: string; report_key?: string; recipient?: string; summary?: Record<string, any> }> {
    return request('/api/admin/ops/daily-report/send-now', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },
};

export interface CeoActionRegisterApprovalHistory {
  approval_code: string;
  department_code: string;
  action_type: string;
  risk_level: string;
  status: string;
  reason: string;
  decided_by: string;
  decided_at: string;
}

export interface CeoActionRegisterItem {
  id: string;
  category: string;
  title: string;
  amount_ngn?: number;
  reason: string;
  evidence: string[];
  risk: string;
  owner: string;
  status: string;
  approval_history?: CeoActionRegisterApprovalHistory[];
  safe_next_action: string;
}

export interface CeoActionRegisterResponse {
  success: boolean;
  generated_at_utc: string;
  requested_by: string;
  read_only: boolean;
  summary: {
    ceo_decisions: number;
    developer_defects: number;
    external_blockers: number;
    total_amount_at_risk_ngn: number;
    unreconciled_funding_entries: number;
    delayed_orders_24h: number;
    open_awaiting_approval_tasks: number;
    open_knowledge_conflicts: number;
    open_escalations_on_closed_tickets: number;
    stuck_running_tasks: number;
    online_private_ai_nodes: number;
  };
  ceo_decisions: CeoActionRegisterItem[];
  developer_defects: CeoActionRegisterItem[];
  external_blockers: CeoActionRegisterItem[];
  recent_approval_history: CeoActionRegisterApprovalHistory[];
}
