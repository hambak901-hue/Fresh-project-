/**
 * @file AuthContext.tsx
 * Authentication context for session persistence, activity-aware idle expiry,
 * automatic session-expiry handling, and reactive user state.
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { MfaChallengeResponse, PinPolicy, SessionPolicy, User } from '../types';
import {
  api,
  ApiError,
  getStoredToken,
  clearStoredToken,
  touchLastActivity,
  getLastActivity,
  clearLastActivity,
} from '../lib/api';
import { isConsoleRole } from '../lib/roles';
import { recordStartupDiagnostic } from '../lib/startupDiagnostics';

export const DEFAULT_PIN_POLICY: PinPolicy = {
  enforce_transaction_pin: true,
  require_pin_activation_for_all_customers: true,
  pin_length: 4,
  allow_weak_pins: true,
  pin_max_attempts: 5,
  pin_lockout_minutes: 15,
  otp_reset_expiry_minutes: 15,
  protected_categories: {
    nin_verification: true,
    bvn_verification: true,
    nin_modification: true,
    bvn_modification: true,
    nin_enrolment: true,
    identity_verification: true,
    identity_modification: true,
    identity_enrolment: true,
    telecom_data: true,
    telecom_airtime: true,
    telecom_pins: true,
    telecom_swap: true,
    telecom_bills: true,
    telecom_bulksms: true,
    telecom_sms: true,
    wallet_transfer: true,
    referral_wallet_conversion: true,
    referral_withdrawal: true,
  },
};

const DEFAULT_ADMIN_IDLE_MINUTES = 120;
const DEFAULT_CUSTOMER_IDLE_MINUTES = 1440;
const ACTIVITY_WRITE_THROTTLE_MS = 5 * 1000;
const KEEPALIVE_INTERVAL_MS = 5 * 60 * 1000;
const IDLE_CHECK_INTERVAL_MS = 30 * 1000;

export class MfaChallengeRequiredError extends Error {
  challenge: MfaChallengeResponse;

  constructor(challenge: MfaChallengeResponse, message = 'Multi-factor authentication verification required.') {
    super(message);
    this.name = 'MfaChallengeRequiredError';
    this.challenge = challenge;
  }
}

export interface VerificationDispatchState {
  sent: boolean;
  expires_in_minutes?: number;
  cooldown_seconds?: number;
  message?: string;
}

export interface SessionExpiredNotice {
  message: string;
  target: 'customer' | 'admin';
  shouldRedirect: boolean;
  timestamp: number;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  token: string | null;
  pinPolicy: PinPolicy;
  sessionPolicy: SessionPolicy | null;
  sessionExpiredNotice: SessionExpiredNotice | null;
  clearSessionExpiredNotice: () => void;
  lastVerificationDispatch: VerificationDispatchState | null;
  clearVerificationDispatch: () => void;
  login: (email: string, pass: string) => Promise<User | null>;
  completeMfaLogin: (challengeToken: string, code: string) => Promise<User | null>;
  register: (data: Record<string, any>) => Promise<User | null>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshDashboardConfig: () => Promise<void>;
  refreshPinPolicy: () => Promise<void>;
  updateBalance: (balance: number) => void;
  openPinSetupModal: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function mergeUserConfig(
  user?: User | null,
  dashboardConfig?: import('../types').RoleDashboardConfig | null,
  serviceVisibility?: User['service_visibility']
): User | null {
  if (!user) return null;
  if (dashboardConfig || serviceVisibility) {
    return {
      ...user,
      ...(dashboardConfig ? { dashboard_config: dashboardConfig } : {}),
      ...(serviceVisibility ? { service_visibility: serviceVisibility } : {}),
    };
  }
  return user;
}

/**
 * Safely decode JWT payload strictly for UX redirect target & local expiry timer.
 * Server endpoints cryptographically verify signatures and enforce real authorization.
 */
function decodeJwtPayloadUnsafe(token?: string | null): { exp?: number; role?: string } | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function isProtectedLocation(): boolean {
  if (typeof window === 'undefined') return false;
  const h = (window.location.hash || '').toLowerCase();
  const p = (window.location.pathname || '').toLowerCase();
  return (
    h.includes('admin') ||
    h.includes('portal') ||
    h.includes('customer') ||
    h.includes('identity') ||
    h.startsWith('#printing') ||
    p.includes('/admin') ||
    p.includes('/portal') ||
    p.includes('/customer') ||
    p.includes('/dashboard') ||
    p.includes('/identity')
  );
}

function resolveExpiryTarget(user: User | null, tokenValue: string | null): 'customer' | 'admin' {
  if (user && isConsoleRole(user.role)) return 'admin';
  const payload = decodeJwtPayloadUnsafe(tokenValue);
  if (payload?.role && isConsoleRole(payload.role)) return 'admin';
  if (typeof window !== 'undefined') {
    const h = (window.location.hash || '').toLowerCase();
    const p = (window.location.pathname || '').toLowerCase();
    if (h.includes('admin') || p.includes('/admin')) return 'admin';
  }
  return 'customer';
}

function buildFallbackSessionPolicy(user: User | null, tokenValue: string | null): SessionPolicy | null {
  if (!user && !tokenValue) return null;
  const admin = user ? isConsoleRole(user.role) : resolveExpiryTarget(user, tokenValue) === 'admin';
  const payload = decodeJwtPayloadUnsafe(tokenValue);
  const idleMinutes = admin ? DEFAULT_ADMIN_IDLE_MINUTES : DEFAULT_CUSTOMER_IDLE_MINUTES;
  const maxMinutes = admin ? 24 * 60 : 7 * 24 * 60;
  const expiresAt =
    typeof payload?.exp === 'number' && Number.isFinite(payload.exp)
      ? new Date(payload.exp * 1000).toISOString()
      : new Date(Date.now() + maxMinutes * 60 * 1000).toISOString();
  return {
    role_scope: admin ? 'admin' : 'customer',
    idle_timeout_minutes: idleMinutes,
    max_lifetime_minutes: maxMinutes,
    expires_at: expiresAt,
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [token, setToken] = useState<string | null>(getStoredToken());
  const [pinPolicy, setPinPolicy] = useState<PinPolicy>(DEFAULT_PIN_POLICY);
  const [sessionPolicy, setSessionPolicy] = useState<SessionPolicy | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<SessionExpiredNotice | null>(null);
  const [lastVerificationDispatch, setLastVerificationDispatch] = useState<VerificationDispatchState | null>(null);

  const userRef = useRef<User | null>(null);
  const tokenRef = useRef<string | null>(token);
  const sessionPolicyRef = useRef<SessionPolicy | null>(sessionPolicy);
  const lastActivityRef = useRef<number>(getLastActivity() || Date.now());
  const lastActivityPersistRef = useRef<number>(0);
  const lastKeepaliveRef = useRef<number>(Date.now());
  const pendingSessionRetryRef = useRef<boolean>(false);
  const expiryInProgressRef = useRef<boolean>(false);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    sessionPolicyRef.current = sessionPolicy;
  }, [sessionPolicy]);

  const clearVerificationDispatch = () => setLastVerificationDispatch(null);
  const clearSessionExpiredNotice = useCallback(() => setSessionExpiredNotice(null), []);

  const applyPinPolicy = (incoming?: PinPolicy | null) => {
    if (incoming && typeof incoming === 'object') {
      setPinPolicy({
        ...DEFAULT_PIN_POLICY,
        ...incoming,
        protected_categories: {
          ...DEFAULT_PIN_POLICY.protected_categories,
          ...(incoming.protected_categories || {}),
        },
      });
    }
  };

  const applySessionPolicy = useCallback((incoming: SessionPolicy | null | undefined, u: User | null, tok: string | null) => {
    if (incoming && typeof incoming === 'object' && Number.isFinite(incoming.idle_timeout_minutes)) {
      setSessionPolicy(incoming);
    } else {
      setSessionPolicy(buildFallbackSessionPolicy(u, tok));
    }
  }, []);

  const triggerSessionExpired = useCallback(
    (message: string, opts?: { notifyServer?: boolean; forceRedirect?: boolean }) => {
      if (expiryInProgressRef.current) return;
      expiryInProgressRef.current = true;

      const currentUser = userRef.current;
      const currentToken = tokenRef.current || getStoredToken();
      const target = resolveExpiryTarget(currentUser, currentToken);
      const shouldRedirect =
        Boolean(opts?.forceRedirect) || Boolean(currentUser) || isProtectedLocation();

      pendingSessionRetryRef.current = false;
      setUser(null);
      setToken(null);
      setSessionPolicy(null);
      setLastVerificationDispatch(null);

      if (opts?.notifyServer && currentToken) {
        void api.logout();
      } else {
        clearStoredToken();
        clearLastActivity();
      }

      if (shouldRedirect) {
        setSessionExpiredNotice({
          message: message || 'Your session has expired. Please sign in again.',
          target,
          shouldRedirect: true,
          timestamp: Date.now(),
        });
      }

      window.setTimeout(() => {
        expiryInProgressRef.current = false;
      }, 400);
    },
    []
  );

  const refreshPinPolicy = async () => {
    try {
      const res = await api.getPinPolicy();
      if (res.success && res.pin_policy) {
        applyPinPolicy(res.pin_policy);
      }
    } catch {
      // Keep safe defaults if public/session policy cannot be loaded
    }
  };

  const refreshDashboardConfig = async () => {
    try {
      const res = await api.getMyDashboardConfig();
      if (res.success && res.config) {
        setUser(prev =>
          prev
            ? {
                ...prev,
                assigned_dashboard: res.assigned_dashboard || prev.assigned_dashboard,
                dashboard_config: res.config,
              }
            : prev
        );
      }
    } catch {
      // Non-fatal fallback
    }
  };

  const refreshUser = useCallback(async () => {
    const stored = getStoredToken();
    if (!stored) {
      pendingSessionRetryRef.current = false;
      setUser(null);
      setToken(null);
      setSessionPolicy(null);
      setLoading(false);
      return;
    }

    // Check if the locally stored session has already passed its JWT expiry before hitting the API
    const payload = decodeJwtPayloadUnsafe(stored);
    if (payload?.exp && payload.exp * 1000 <= Date.now()) {
      triggerSessionExpired('Your session has expired. Please sign in again.', { notifyServer: false });
      setLoading(false);
      return;
    }

    try {
      lastKeepaliveRef.current = Date.now();
      const res = await api.getMe({ timeoutMs: 10000 });
      if (res.success && res.user) {
        pendingSessionRetryRef.current = false;
        const merged = mergeUserConfig(res.user, res.dashboard_config, res.service_visibility);
        setUser(merged);
        const activeToken = getStoredToken();
        setToken(activeToken);
        applyPinPolicy(res.pin_policy);
        applySessionPolicy(res.session_policy, merged, activeToken);
        if (!getLastActivity()) {
          const now = Date.now();
          lastActivityRef.current = now;
          touchLastActivity(now);
        }
        if (res.user.email_verified) {
          setLastVerificationDispatch(null);
        }
      } else {
        triggerSessionExpired('Your session has expired. Please sign in again.', { notifyServer: false });
      }
    } catch (err: any) {
      const status = err instanceof ApiError ? err.statusCode : undefined;
      const errCode = String(err instanceof ApiError ? err.payload?.code || '' : '').toUpperCase();
      const isGate403 =
        status === 403 &&
        (errCode === 'EMAIL_VERIFICATION_REQUIRED' || errCode === 'PASSWORD_CHANGE_REQUIRED');
      const isAuthRejected = status === 401 || (status === 403 && !isGate403);
      const isTransient =
        !isAuthRejected &&
        (err instanceof ApiError
          ? err.isNetworkError || err.isTimeout || err.isEmptyResponse || (typeof status === 'number' && status >= 500)
          : !navigator.onLine);

      if (isTransient) {
        // Preserve token across offline launches, timeouts, or temporary gateway blips
        pendingSessionRetryRef.current = true;
        setToken(getStoredToken());
        recordStartupDiagnostic('api_bootstrap_error', `auth_me_transient:${status || 'network'}`);
      } else if (isAuthRejected) {
        const expMsg =
          err instanceof ApiError && err.payload?.code === 'SESSION_EXPIRED'
            ? err.message
            : 'Your session has expired. Please sign in again.';
        triggerSessionExpired(expMsg, { notifyServer: false });
      }
    } finally {
      setLoading(false);
    }
  }, [applySessionPolicy, triggerSessionExpired]);

  // Initial session hydration + online retry
  useEffect(() => {
    if (getStoredToken()) {
      void refreshUser();
    } else {
      setLoading(false);
    }

    const onBackOnline = () => {
      if (pendingSessionRetryRef.current && getStoredToken()) {
        void refreshUser();
      }
    };
    window.addEventListener('online', onBackOnline);
    return () => {
      window.removeEventListener('online', onBackOnline);
    };
  }, [refreshUser]);

  // Global listener for 401 session-expiry events dispatched by src/lib/api.ts
  useEffect(() => {
    const onSessionExpired = (event: Event) => {
      const custom = event as CustomEvent<{ message?: string }>;
      const msg = custom?.detail?.message || 'Your session has expired. Please sign in again.';
      triggerSessionExpired(msg, { notifyServer: false });
    };
    window.addEventListener('hambak:session-expired', onSessionExpired);
    return () => {
      window.removeEventListener('hambak:session-expired', onSessionExpired);
    };
  }, [triggerSessionExpired]);

  // Activity tracking, idle expiry check, JWT expiry timer & active-session keepalive
  useEffect(() => {
    if (!user && !token) return;

    const recordActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - lastActivityPersistRef.current >= ACTIVITY_WRITE_THROTTLE_MS) {
        lastActivityPersistRef.current = now;
        touchLastActivity(now);
      }
    };

    const checkSessionHealth = () => {
      const currentToken = tokenRef.current || getStoredToken();
      if (!currentToken) return;

      const policy = sessionPolicyRef.current || buildFallbackSessionPolicy(userRef.current, currentToken);
      const now = Date.now();

      // 1. Check absolute session expiration timestamp
      const policyExpMs = policy?.expires_at ? new Date(policy.expires_at).getTime() : NaN;
      const jwtExpSec = decodeJwtPayloadUnsafe(currentToken)?.exp;
      const effectiveExpMs = Number.isFinite(policyExpMs)
        ? policyExpMs
        : typeof jwtExpSec === 'number'
        ? jwtExpSec * 1000
        : NaN;

      if (Number.isFinite(effectiveExpMs) && now >= effectiveExpMs) {
        triggerSessionExpired('Your session has expired. Please sign in again.', {
          notifyServer: true,
          forceRedirect: true,
        });
        return;
      }

      // 2. Check inactivity timeout using latest activity across tabs
      const persistedActivity = getLastActivity() || lastActivityRef.current;
      const lastActive = Math.max(lastActivityRef.current, persistedActivity);
      const idleMinutes = policy?.idle_timeout_minutes ?? (
        userRef.current && isConsoleRole(userRef.current.role)
          ? DEFAULT_ADMIN_IDLE_MINUTES
          : DEFAULT_CUSTOMER_IDLE_MINUTES
      );
      const idleMs = now - lastActive;

      if (idleMs >= idleMinutes * 60 * 1000) {
        triggerSessionExpired('Your session expired due to inactivity. Please sign in again.', {
          notifyServer: true,
          forceRedirect: true,
        });
        return;
      }

      // 3. Silently refresh server last_seen_at/last_active_at while user is actively using the app
      if (idleMs < KEEPALIVE_INTERVAL_MS && now - lastKeepaliveRef.current >= KEEPALIVE_INTERVAL_MS) {
        void refreshUser();
      }
    };

    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'click'];
    events.forEach(ev => window.addEventListener(ev, recordActivity, { passive: true }));

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkSessionHealth();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const intervalId = window.setInterval(checkSessionHealth, IDLE_CHECK_INTERVAL_MS);

    return () => {
      events.forEach(ev => window.removeEventListener(ev, recordActivity));
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, [Boolean(user), Boolean(token), refreshUser, triggerSessionExpired]);

  const login = async (email: string, pass: string): Promise<User | null> => {
    setLoading(true);
    setLastVerificationDispatch(null);
    setSessionExpiredNotice(null);
    try {
      const res = await api.login(email, pass);
      if (res.mfa_required && res.challenge) {
        throw new MfaChallengeRequiredError(res.challenge);
      }
      if (res.user) {
        const merged = mergeUserConfig(res.user, res.dashboard_config, res.service_visibility);
        const activeToken = res.token || getStoredToken();
        const now = Date.now();
        lastActivityRef.current = now;
        lastKeepaliveRef.current = now;
        touchLastActivity(now);
        setUser(merged);
        setToken(activeToken);
        applyPinPolicy(res.pin_policy);
        applySessionPolicy(res.session_policy, merged, activeToken);
        return merged;
      }
      return null;
    } finally {
      setLoading(false);
    }
  };

  const completeMfaLogin = async (challengeToken: string, code: string): Promise<User | null> => {
    setLoading(true);
    setLastVerificationDispatch(null);
    setSessionExpiredNotice(null);
    try {
      const res = await api.verifyMfaChallenge(challengeToken, code);
      if (res.user) {
        const merged = mergeUserConfig(res.user, res.dashboard_config);
        const activeToken = res.token || getStoredToken();
        const now = Date.now();
        lastActivityRef.current = now;
        lastKeepaliveRef.current = now;
        touchLastActivity(now);
        setUser(merged);
        setToken(activeToken);
        applyPinPolicy(res.pin_policy);
        applySessionPolicy(res.session_policy, merged, activeToken);
        return merged;
      }
      return null;
    } finally {
      setLoading(false);
    }
  };

  const register = async (data: Record<string, any>): Promise<User | null> => {
    setLoading(true);
    setSessionExpiredNotice(null);
    try {
      const res = await api.register(data as any);
      if (res.email_verification_required) {
        setLastVerificationDispatch({
          sent: Boolean(res.verification_sent),
          expires_in_minutes: res.verification_expires_in_minutes,
          cooldown_seconds: res.cooldown_seconds,
          message: res.message,
        });
      } else {
        setLastVerificationDispatch(null);
      }
      if (res.user) {
        const merged = mergeUserConfig(res.user, res.dashboard_config);
        const activeToken = res.token || getStoredToken();
        const now = Date.now();
        lastActivityRef.current = now;
        lastKeepaliveRef.current = now;
        touchLastActivity(now);
        setUser(merged);
        setToken(activeToken);
        applyPinPolicy(res.pin_policy);
        applySessionPolicy(res.session_policy, merged, activeToken);
        return merged;
      }
      return null;
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    pendingSessionRetryRef.current = false;
    setUser(null);
    setToken(null);
    setSessionPolicy(null);
    setSessionExpiredNotice(null);
    setLastVerificationDispatch(null);
    clearLastActivity();
    await api.logout();
  };

  const updateBalance = (balance: number) => {
    setUser(prev => (prev ? { ...prev, wallet_balance: balance } : prev));
  };

  const openPinSetupModal = () => {
    window.dispatchEvent(new CustomEvent('hambak:pin-setup-required'));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        token,
        pinPolicy,
        sessionPolicy,
        sessionExpiredNotice,
        clearSessionExpiredNotice,
        lastVerificationDispatch,
        clearVerificationDispatch,
        login,
        completeMfaLogin,
        register,
        logout,
        refreshUser,
        refreshDashboardConfig,
        refreshPinPolicy,
        updateBalance,
        openPinSetupModal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
