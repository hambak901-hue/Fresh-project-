/**
 * @file auth.ts
 * Cryptographically Secure Authentication Engine for HambakTech Enterprise.
 * Implements:
 * 1. HMAC-SHA256 Signed JWT tokens with strict signature verification & expiration.
 * 2. Brute-force protection & account lockouts on consecutive failed login attempts.
 * 3. Secure password hashing with bcrypt (cost 10/12) and automatic legacy hash upgrade.
 * 4. Transaction PIN management with bcrypt hashing, lockout protection, and verification.
 * 5. Password reset tokens with cryptographically secure random bytes & expiry.
 * 6. User object sanitization (never exposing password_hash or transaction_pin_hash).
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db, hashPassword, verifyPassword, hashPin, verifyPin, isValidPinHash, pinNeedsRehash, User } from '../db/database.js';
import { CREDENTIALS } from '../config/credentials.js';
import { sendEmail } from '../services/mailer.js';
import {
  normalizeRole,
  normalizeDashboardKey,
  isConsoleRole,
  getDefaultPermissionsForRole,
  getDashboardConfig,
} from '../services/dashboardConfig.js';
import { reconcileUserAcademyLinksInMemory } from './academy.js';

export const authRouter = Router();

// In-memory rate limiting and account lockout store
interface AttemptRecord {
  count: number;
  firstAttempt: number;
  lockedUntil?: number;
}

const loginAttemptsByIp: Map<string, AttemptRecord> = new Map();
const loginAttemptsByEmail: Map<string, AttemptRecord> = new Map();
const pinAttemptsByUser: Map<string, AttemptRecord> = new Map();

const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes lockout
const MAX_PIN_ATTEMPTS = 3;
const PIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes lockout

function getClientIp(req: any): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || '127.0.0.1';
}

function checkLockout(store: Map<string, AttemptRecord>, key: string, maxAttempts: number, lockoutMs: number): { locked: boolean; waitSeconds?: number } {
  const now = Date.now();
  const record = store.get(key);
  if (!record) return { locked: false };

  if (record.lockedUntil && record.lockedUntil > now) {
    const waitSeconds = Math.ceil((record.lockedUntil - now) / 1000);
    return { locked: true, waitSeconds };
  }

  // If lockout window passed, reset
  if (record.lockedUntil && record.lockedUntil <= now) {
    store.delete(key);
    return { locked: false };
  }

  return { locked: false };
}

function recordFailedAttempt(store: Map<string, AttemptRecord>, key: string, maxAttempts: number, lockoutMs: number) {
  const now = Date.now();
  const record = store.get(key) || { count: 0, firstAttempt: now };

  // If the window has been longer than lockoutMs, start fresh
  if (now - record.firstAttempt > lockoutMs && !record.lockedUntil) {
    record.count = 1;
    record.firstAttempt = now;
  } else {
    record.count++;
  }

  if (record.count >= maxAttempts) {
    record.lockedUntil = now + lockoutMs;
  }

  store.set(key, record);
}

function clearAttempts(store: Map<string, AttemptRecord>, key: string) {
  store.delete(key);
}

export function clearExpressLoginLockouts(email?: string, phone?: string) {
  if (email) {
    loginAttemptsByEmail.delete(String(email).trim().toLowerCase());
  }
  if (phone) {
    const cleanPhone = String(phone).trim().toLowerCase();
    if (cleanPhone) loginAttemptsByEmail.delete(cleanPhone);
  }
}

// -------------------------------------------------------------------
// Cryptographic JWT (HS256) Generator and Verifier
// -------------------------------------------------------------------

function base64UrlEncode(str: string | Buffer): string {
  return Buffer.from(str)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64').toString('utf-8');
}

export function getEffectivePinPolicy() {
  const sec = (db.data as any).settings || {};
  const pol = (db.data as any).pin_policy_settings || {};
  const pinLen = Math.max(4, Math.min(6, Number(pol.pin_length || 4)));
  const maxAttempts = Math.max(3, Math.min(10, Number(pol.pin_max_attempts ?? sec.pin_max_attempts ?? MAX_PIN_ATTEMPTS)));
  const lockoutMinutes = Math.max(5, Math.min(120, Number(pol.pin_lockout_minutes ?? sec.pin_lockout_minutes ?? 15)));
  const enforce = pol.enforce_transaction_pin ?? sec.enforce_transaction_pin ?? true;
  const requireActivation = pol.require_pin_activation_for_all_customers ?? true;
  const protectedCategories = pol.protected_categories || {};
  return {
    enforce_transaction_pin: Boolean(enforce),
    require_pin_activation_for_all_customers: Boolean(requireActivation),
    pin_length: pinLen,
    allow_weak_pins: Boolean(pol.allow_weak_pins),
    pin_max_attempts: maxAttempts,
    pin_lockout_minutes: lockoutMinutes,
    max_attempts: maxAttempts,
    lockout_minutes: lockoutMinutes,
    lockout_ms: lockoutMinutes * 60 * 1000,
    protected_categories: protectedCategories,
    required_for_transactions: Boolean(enforce),
  };
}

export function getPublicPinPolicy() {
  const p = getEffectivePinPolicy();
  return {
    enforce_transaction_pin: p.enforce_transaction_pin,
    require_pin_activation_for_all_customers: p.require_pin_activation_for_all_customers,
    pin_length: p.pin_length,
    allow_weak_pins: p.allow_weak_pins,
    pin_max_attempts: p.pin_max_attempts,
    pin_lockout_minutes: p.pin_lockout_minutes,
    max_attempts: p.max_attempts,
    lockout_minutes: p.lockout_minutes,
    required_for_transactions: p.required_for_transactions,
    protected_categories: p.protected_categories,
  };
}

export function isWeakPin(pin: string, phoneNumber?: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  if ('01234567890'.includes(pin) || '09876543210'.includes(pin)) return true;
  if (pin.length === 4 && ((pin[0] === pin[2] && pin[1] === pin[3]) || (pin[0] === pin[1] && pin[2] === pin[3]))) {
    return true;
  }
  const common = new Set([
    '0000', '1111', '1234', '4321', '1122', '1212', '2000', '2020', '2024', '2025', '2026', '2580', '0852', '2468', '1357',
    '1990', '1995', '12345', '54321', '123456', '654321',
  ]);
  if (common.has(pin)) return true;
  const phoneDigits = String(phoneNumber || '').replace(/\D+/g, '');
  if (phoneDigits.length >= pin.length && phoneDigits.includes(pin)) {
    return true;
  }
  return false;
}

export function verifyCustomerTransactionPin(
  req: any,
  res: any,
  user: User,
  rawPin: unknown,
  categoryKey?: string
): boolean {
  const policy = getEffectivePinPolicy();
  if (!policy.enforce_transaction_pin) {
    return true;
  }
  if (
    categoryKey &&
    policy.protected_categories &&
    Object.prototype.hasOwnProperty.call(policy.protected_categories, categoryKey) &&
    policy.protected_categories[categoryKey] === false
  ) {
    return true;
  }

  if (!isValidPinHash(user.transaction_pin_hash)) {
    if (user.transaction_pin_hash && String(user.transaction_pin_hash).trim() !== '') {
      delete user.transaction_pin_hash;
      db.saveDatabase();
    }
    res.status(403).json({
      success: false,
      error: `Please set your ${policy.pin_length}-digit Transaction PIN in Security Settings before completing transactions.`,
      code: 'PIN_SETUP_REQUIRED',
      requires_pin_setup: true,
      pin_length: policy.pin_length,
    });
    return false;
  }

  const pinLock = checkLockout(pinAttemptsByUser, user.id, policy.max_attempts, policy.lockout_ms);
  if (pinLock.locked) {
    const mins = Math.max(1, Math.ceil((pinLock.waitSeconds || 60) / 60));
    db.logAudit('PIN_LOCKED_OUT', { userId: user.id, category: categoryKey || 'general' }, user.id, user.email, getClientIp(req));
    res.status(423).json({
      success: false,
      error: `Too many incorrect Transaction PIN attempts. Locked for ${mins} minute(s). Use Forgot PIN to reset via OTP.`,
      code: 'PIN_LOCKED',
      pin_locked: true,
      remaining_seconds: pinLock.waitSeconds || 60,
    });
    return false;
  }

  const cleanPin = String(rawPin ?? '').trim();
  const pinRegex = new RegExp(`^\\d{${policy.pin_length}}$`);
  if (!cleanPin || !pinRegex.test(cleanPin)) {
    res.status(422).json({
      success: false,
      error: `Please enter your ${policy.pin_length}-digit Transaction PIN to authorize this transaction.`,
      code: 'PIN_REQUIRED',
      requires_pin: true,
      pin_length: policy.pin_length,
    });
    return false;
  }

  if (!verifyPin(cleanPin, user.transaction_pin_hash)) {
    recordFailedAttempt(pinAttemptsByUser, user.id, policy.max_attempts, policy.lockout_ms);
    const rec = pinAttemptsByUser.get(user.id);
    if (rec?.lockedUntil && rec.lockedUntil > Date.now()) {
      db.logAudit('PIN_LOCKED_OUT', { userId: user.id, category: categoryKey || 'general' }, user.id, user.email, getClientIp(req));
      res.status(423).json({
        success: false,
        error: `Too many failed Transaction PIN attempts. Your PIN has been locked for ${policy.lockout_minutes} minutes.`,
        code: 'PIN_LOCKED',
        pin_locked: true,
        remaining_seconds: policy.lockout_minutes * 60,
      });
      return false;
    }
    const remaining = Math.max(0, policy.max_attempts - (rec?.count || 1));
    db.logAudit('PIN_VERIFICATION_FAILED', { userId: user.id, category: categoryKey || 'general', attempts_remaining: remaining }, user.id, user.email, getClientIp(req));
    res.status(401).json({
      success: false,
      error: `Incorrect Transaction PIN. ${remaining} attempt(s) remaining before temporary lockout.`,
      code: 'INVALID_PIN',
      invalid_pin: true,
      attempts_remaining: remaining,
      pin_length: policy.pin_length,
    });
    return false;
  }

  if (pinNeedsRehash(user.transaction_pin_hash)) {
    user.transaction_pin_hash = hashPin(cleanPin);
    user.updated_at = new Date().toISOString();
    db.saveDatabase();
  }
  clearAttempts(pinAttemptsByUser, user.id);
  return true;
}

export function setOrUpdateCustomerPin(req: any, res: any, user: User) {
  const policy = getEffectivePinPolicy();
  const pinLen = policy.pin_length;
  const pinRegex = new RegExp(`^\\d{${pinLen}}$`);
  const pin = String(req.body?.pin ?? req.body?.new_pin ?? req.body?.newPin ?? '').trim();
  const currentPassword = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const currentPin = typeof (req.body?.current_pin ?? req.body?.currentPin) === 'string'
    ? String(req.body?.current_pin ?? req.body?.currentPin).trim()
    : '';

  if (!pin || !pinRegex.test(pin)) {
    return res.status(422).json({ error: `Transaction PIN must be exactly ${pinLen} numeric digits.` });
  }
  if (!policy.allow_weak_pins && isWeakPin(pin, user.phone_number)) {
    return res.status(422).json({ error: `Please choose a stronger ${pinLen}-digit PIN (avoid repeated, sequential, or phone-matching digits).` });
  }

  const hasExisting = isValidPinHash(user.transaction_pin_hash);
  if (hasExisting) {
    const pinLock = checkLockout(pinAttemptsByUser, user.id, policy.max_attempts, policy.lockout_ms);
    if (pinLock.locked) {
      return res.status(423).json({
        error: 'Your Transaction PIN is currently locked. Please use Forgot PIN (OTP reset) or wait until lockout expires.',
        code: 'PIN_LOCKED',
        pin_locked: true,
      });
    }
    if (currentPin) {
      if (!verifyPin(currentPin, user.transaction_pin_hash)) {
        return res.status(401).json({ error: 'Current Transaction PIN is incorrect.', code: 'INVALID_PIN', invalid_pin: true });
      }
      if (verifyPin(pin, user.transaction_pin_hash)) {
        return res.status(422).json({ error: 'New Transaction PIN must be different from your current PIN.' });
      }
    } else if (currentPassword) {
      if (!verifyPassword(currentPassword, user.password_hash, user.email)) {
        return res.status(401).json({ error: 'Incorrect account password' });
      }
    } else {
      return res.status(422).json({ error: 'Your current Transaction PIN is required before setting a new PIN.', code: 'PIN_REQUIRED', requires_pin: true });
    }
  }

  user.transaction_pin_hash = hashPin(pin);
  delete user.pin_reset_otp_hash;
  delete user.pin_reset_otp_expires;
  delete user.pin_reset_otp_attempts;
  user.updated_at = new Date().toISOString();
  db.saveDatabase();

  clearAttempts(pinAttemptsByUser, user.id);
  db.logAudit(hasExisting ? 'TRANSACTION_PIN_UPDATED' : 'TRANSACTION_PIN_ACTIVATED', { userId: user.id, pin_length: pinLen }, user.id, user.email, getClientIp(req));

  return res.json({
    success: true,
    has_transaction_pin: true,
    pin_is_locked: false,
    pin_failed_attempts: 0,
    pin_length: pinLen,
    message: hasExisting ? 'Transaction PIN updated successfully' : 'Transaction PIN activated successfully',
  });
}

function describeUserAgent(ua: string): string {
  const lower = String(ua || '').toLowerCase();
  let browser = 'Client';
  if (lower.includes('edg/')) browser = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browser = 'Opera';
  else if (lower.includes('chrome/')) browser = 'Chrome';
  else if (lower.includes('firefox/')) browser = 'Firefox';
  else if (lower.includes('safari/')) browser = 'Safari';
  else if (lower.includes('curl') || lower.includes('node')) browser = 'API Client';

  let os = 'Unknown OS';
  if (lower.includes('windows')) os = 'Windows';
  else if (lower.includes('android')) os = 'Android';
  else if (lower.includes('iphone') || lower.includes('ipad')) os = 'iOS';
  else if (lower.includes('macintosh') || lower.includes('mac os')) os = 'macOS';
  else if (lower.includes('linux')) os = 'Linux';

  return `${browser} on ${os}`;
}

export function generateTokenWithJti(
  userId: string,
  role: string,
  expiresInSeconds: number = 86400 * 7,
  tokenVersion: number = 1
): { token: string; jti: string; expiresAt: string } {
  const secret = CREDENTIALS.app.jwtSecret;
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const jti = crypto.randomBytes(16).toString('hex');
  const exp = now + expiresInSeconds;
  const payload = base64UrlEncode(JSON.stringify({
    sub: userId,
    userId,
    role,
    jti,
    tv: tokenVersion,
    iat: now,
    exp,
  }));

  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  return {
    token: `${header}.${payload}.${signature}`,
    jti,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function generateToken(
  userId: string,
  role: string,
  expiresInSeconds: number = 86400 * 7,
  tokenVersion: number = 1
): string {
  return generateTokenWithJti(userId, role, expiresInSeconds, tokenVersion).token;
}

export interface SessionPolicy {
  role_scope: 'admin' | 'customer';
  idle_timeout_minutes: number;
  max_lifetime_minutes: number;
  expires_at: string;
}

export const DEFAULT_ADMIN_IDLE_MINUTES = 120;
export const DEFAULT_ADMIN_MAX_HOURS = 24;
export const DEFAULT_CUSTOMER_IDLE_MINUTES = 1440;
export const DEFAULT_CUSTOMER_MAX_DAYS = 7;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function getExpressSessionPolicy(
  role: string,
  expUnix?: number
): SessionPolicy & { maxLifetimeSeconds: number } {
  const settingsRoot: any = (db.data as any).settings || {};
  const secCfg: any = settingsRoot.security || settingsRoot.security_settings || settingsRoot;
  const adminRole = isConsoleRole(normalizeRole(role));

  const custIdle = clampInt(
    secCfg?.customer_session_timeout_minutes ?? secCfg?.session_timeout_minutes,
    DEFAULT_CUSTOMER_IDLE_MINUTES,
    15,
    10080
  );
  const adminIdle = clampInt(
    secCfg?.admin_session_timeout_minutes,
    DEFAULT_ADMIN_IDLE_MINUTES,
    10,
    720
  );
  const rawAdminMaxHours = clampInt(
    secCfg?.admin_session_max_hours,
    DEFAULT_ADMIN_MAX_HOURS,
    1,
    168
  );
  const adminMaxHours = rawAdminMaxHours * 60 < adminIdle ? Math.ceil(adminIdle / 60) : rawAdminMaxHours;
  const custMaxDays = clampInt(secCfg?.jwt_expiry_days, DEFAULT_CUSTOMER_MAX_DAYS, 1, 30);

  const idleMinutes = adminRole ? adminIdle : custIdle;
  const maxMinutes = adminRole
    ? Math.max(idleMinutes, adminMaxHours * 60)
    : Math.max(idleMinutes, custMaxDays * 1440);
  const maxLifetimeSeconds = maxMinutes * 60;
  const expiresAtTs =
    typeof expUnix === 'number' && Number.isFinite(expUnix)
      ? expUnix
      : Math.floor(Date.now() / 1000) + maxLifetimeSeconds;

  return {
    role_scope: adminRole ? 'admin' : 'customer',
    idle_timeout_minutes: idleMinutes,
    max_lifetime_minutes: maxMinutes,
    expires_at: new Date(expiresAtTs * 1000).toISOString(),
    maxLifetimeSeconds,
  };
}

export function buildPublicSessionPolicy(role: string, expUnix?: number): SessionPolicy {
  const { role_scope, idle_timeout_minutes, max_lifetime_minutes, expires_at } = getExpressSessionPolicy(role, expUnix);
  return { role_scope, idle_timeout_minutes, max_lifetime_minutes, expires_at };
}

export function recordExpressSession(user: User, req: any, expiresInSeconds?: number): string {
  const policy = getExpressSessionPolicy(user.role);
  const ttlSeconds = typeof expiresInSeconds === 'number' && expiresInSeconds > 0
    ? expiresInSeconds
    : policy.maxLifetimeSeconds;
  const { token, jti, expiresAt } = generateTokenWithJti(
    user.id,
    user.role,
    ttlSeconds,
    Number(user.token_version ?? 1)
  );
  if (!Array.isArray(db.data.user_sessions)) {
    db.data.user_sessions = [];
  }
  const nowIso = new Date().toISOString();
  const ua = String(req?.headers?.['user-agent'] || '');
  db.data.user_sessions.unshift({
    id: `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    jti,
    user_id: user.id,
    ip_address: getClientIp(req),
    user_agent: ua.slice(0, 250),
    device_label: describeUserAgent(ua),
    revoked: false,
    expires_at: expiresAt,
    last_active_at: nowIso,
    created_at: nowIso,
  });
  if (db.data.user_sessions.length > 500) {
    db.data.user_sessions = db.data.user_sessions.slice(0, 500);
  }
  db.saveDatabase();
  return token;
}

export function revokeAllExpressSessionsForUser(user: User, reason: string): number {
  user.token_version = Number(user.token_version ?? 1) + 1;
  user.updated_at = new Date().toISOString();
  const nowIso = new Date().toISOString();
  if (!Array.isArray(db.data.revoked_jtis)) {
    db.data.revoked_jtis = [];
  }
  if (Array.isArray(db.data.user_sessions)) {
    for (const s of db.data.user_sessions) {
      if (s.user_id === user.id && !s.revoked) {
        s.revoked = true;
        s.revoked_reason = reason;
        s.revoked_at = nowIso;
        if (s.jti && !db.data.revoked_jtis.includes(s.jti)) {
          db.data.revoked_jtis.unshift(s.jti);
        }
      }
    }
  }
  if (db.data.revoked_jtis.length > 1000) {
    db.data.revoked_jtis = db.data.revoked_jtis.slice(0, 1000);
  }
  db.saveDatabase();
  return user.token_version;
}

export type AuthFailureReason = 'missing' | 'invalid' | 'expired' | 'idle_timeout' | 'revoked' | null;

export function parseTokenWithReason(tokenHeader?: string): {
  session: { userId: string; role: string; jti?: string; exp?: number } | null;
  reason: AuthFailureReason;
} {
  if (!tokenHeader) return { session: null, reason: 'missing' };
  try {
    const raw = tokenHeader.replace(/^Bearer\s+/i, '').trim();
    if (!raw) return { session: null, reason: 'missing' };

    const parts = raw.split('.');
    if (parts.length !== 3) {
      return { session: null, reason: 'invalid' };
    }

    const [headerB64, payloadB64, signature] = parts;
    const secret = CREDENTIALS.app.jwtSecret;

    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSignature);

    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { session: null, reason: 'invalid' }; // Invalid signature / forgery attempt
    }

    const payloadJson = JSON.parse(base64UrlDecode(payloadB64));
    const now = Math.floor(Date.now() / 1000);

    if (payloadJson.exp && payloadJson.exp < now) {
      return { session: null, reason: 'expired' }; // Token expired
    }

    const userId = payloadJson.userId || payloadJson.sub || payloadJson.id;
    if (!userId) return { session: null, reason: 'invalid' };

    const user = db.findUserById(userId);
    if (!user || user.status !== 'active' || (user as any).is_ai_actor || (user as any).login_blocked) {
      return { session: null, reason: 'revoked' };
    }
    if (payloadJson.tv !== undefined && Number(user.token_version ?? 1) !== Number(payloadJson.tv)) {
      return { session: null, reason: 'revoked' }; // Immediately revoked after role/permission/password change or logout-all
    }
    const normalizedRole = normalizeRole(user.role);
    if (payloadJson.jti) {
      if (Array.isArray(db.data.revoked_jtis) && db.data.revoked_jtis.includes(payloadJson.jti)) {
        return { session: null, reason: 'revoked' };
      }
      const sess = Array.isArray(db.data.user_sessions)
        ? db.data.user_sessions.find((s) => s.jti === payloadJson.jti && s.user_id === userId)
        : undefined;
      if (sess) {
        if (sess.revoked) {
          return { session: null, reason: sess.revoked_reason === 'idle_timeout' ? 'idle_timeout' : 'revoked' };
        }
        if (sess.expires_at && new Date(sess.expires_at).getTime() < Date.now()) {
          sess.revoked = true;
          sess.revoked_reason = 'expired';
          sess.revoked_at = new Date().toISOString();
          db.saveDatabase();
          return { session: null, reason: 'expired' };
        }

        // Enforce sliding idle timeout for both admin/console and customer roles
        const policy = getExpressSessionPolicy(normalizedRole, payloadJson.exp);
        const lastActiveMs = sess.last_active_at ? new Date(sess.last_active_at).getTime() : 0;
        if (lastActiveMs > 0 && Date.now() - lastActiveMs > policy.idle_timeout_minutes * 60 * 1000) {
          sess.revoked = true;
          sess.revoked_reason = 'idle_timeout';
          sess.revoked_at = new Date().toISOString();
          if (!Array.isArray(db.data.revoked_jtis)) {
            db.data.revoked_jtis = [];
          }
          if (!db.data.revoked_jtis.includes(payloadJson.jti)) {
            db.data.revoked_jtis.unshift(payloadJson.jti);
          }
          db.saveDatabase();
          return { session: null, reason: 'idle_timeout' };
        }

        // Refresh last_active_at at most once every 60s to keep active sessions alive without write churn
        if (Date.now() - lastActiveMs >= 60 * 1000) {
          sess.last_active_at = new Date().toISOString();
          db.saveDatabase();
        }
      }
    }

    return {
      session: {
        userId,
        role: normalizedRole,
        jti: payloadJson.jti,
        exp: typeof payloadJson.exp === 'number' ? payloadJson.exp : undefined,
      },
      reason: null,
    };
  } catch {
    return { session: null, reason: 'invalid' };
  }
}

export function parseToken(tokenHeader?: string): { userId: string; role: string; jti?: string } | null {
  const { session } = parseTokenWithReason(tokenHeader);
  if (!session) return null;
  return { userId: session.userId, role: session.role, jti: session.jti };
}

function sendAuthExpiredOrUnauthorized(res: any, reason: AuthFailureReason): void {
  if (reason === 'idle_timeout') {
    res.status(401).json({
      success: false,
      code: 'SESSION_EXPIRED',
      error: 'Your session expired due to inactivity. Please sign in again.',
      message: 'Your session expired due to inactivity. Please sign in again.',
    });
    return;
  }
  if (reason === 'expired' || reason === 'revoked') {
    res.status(401).json({
      success: false,
      code: 'SESSION_EXPIRED',
      error: 'Your session has expired. Please sign in again.',
      message: 'Your session has expired. Please sign in again.',
    });
    return;
  }
  res.status(401).json({
    success: false,
    code: 'UNAUTHORIZED',
    error: 'Authentication required. Please sign in.',
    message: 'Authentication required. Please sign in.',
  });
}

export const LEGACY_ADMIN_DEFAULT_PERMISSIONS = [
  'customers',
  'wallet',
  'kyc',
  'services',
  'support',
  'reports',
  'referrals',
  'withdrawals',
];

export function resolveUserPermissions(user: any): string[] {
  if (!user) return [];
  const role = normalizeRole(user.role);
  if (role === 'superadmin') return ['*'];
  if (!isConsoleRole(role)) return [];
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  return getDefaultPermissionsForRole(role);
}

export function hasUserPermission(user: any, permission: string): boolean {
  if (!user || user.status !== 'active') return false;
  const role = normalizeRole(user.role);
  if (role === 'superadmin') return true;
  if (!isConsoleRole(role)) return false;
  const perms = resolveUserPermissions(user);
  return perms.includes('*') || perms.includes(permission);
}

export function hasAnyUserPermission(user: any, permissions: string[]): boolean {
  if (!user || user.status !== 'active') return false;
  if (normalizeRole(user.role) === 'superadmin') return true;
  return permissions.some((p) => hasUserPermission(user, p));
}

export function isEmailVerificationPending(user: any): boolean {
  if (!user) return false;
  if (isConsoleRole(normalizeRole(user.role))) return false;
  return Boolean(user.email_verification_required) && !Boolean(user.email_verified);
}

export function requireVerifiedEmail(req: any, res: any): { userId: string; role: string; user: User } | null {
  const { session, reason } = parseTokenWithReason(req.headers?.authorization);
  if (!session) {
    sendAuthExpiredOrUnauthorized(res, reason);
    return null;
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    res.status(401).json({ success: false, error: 'User account not found.', code: 'UNAUTHORIZED' });
    return null;
  }
  if (Boolean((user as any).must_change_password)) {
    res.status(403).json({
      success: false,
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'A temporary password reset is active on your account. Please set a new private password before continuing.',
      message: 'A temporary password reset is active on your account. Please set a new private password before continuing.',
      errors: { must_change_password: true },
    });
    return null;
  }
  if (isEmailVerificationPending(user)) {
    res.status(403).json({
      success: false,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      error: 'Please verify your email address before accessing wallet funding, service transactions, or submissions.',
      message: 'Please verify your email address before accessing wallet funding, service transactions, or submissions.',
      errors: { email: user.email, email_verification_required: true },
    });
    return null;
  }
  return { userId: session.userId, role: session.role, user };
}

export function sanitizeUser(user: any, includeDashboardConfig: boolean = false): Partial<User> & { dashboard_config?: any } {
  if (!user) return user;
  const safe: any = { ...user };
  const hasPin = isValidPinHash(safe.transaction_pin_hash);
  delete safe.password_hash;
  delete safe.transaction_pin_hash;
  delete safe.reset_password_token;
  delete safe.reset_password_raw_token;
  delete safe.reset_password_otp;
  delete safe.reset_password_otp_verified;
  delete safe.reset_password_expires;
  delete safe.reset_password_attempts;
  delete safe.reset_password_channel;
  delete safe.reset_password_initiated_by;
  delete safe.password_reset_by;
  delete safe.token_version;
  delete safe.mfa_totp_secret;
  delete safe.mfa_totp_pending_secret;
  delete safe.mfa_recovery_codes;
  delete safe.pin_reset_otp_hash;
  delete safe.pin_reset_otp_expires;
  delete safe.pin_reset_otp_attempts;
  safe.role = normalizeRole(safe.role);
  safe.assigned_dashboard = normalizeDashboardKey(safe.assigned_dashboard, safe.role);
  safe.has_transaction_pin = hasPin;
  safe.has_pin_set = hasPin;
  const pinPolicy = getEffectivePinPolicy();
  const pinLock = checkLockout(pinAttemptsByUser, safe.id, pinPolicy.max_attempts, pinPolicy.lockout_ms);
  const attemptRec = pinAttemptsByUser.get(safe.id);
  safe.pin_is_locked = Boolean(pinLock.locked);
  safe.pin_failed_attempts = Number(attemptRec?.count || 0);
  safe.pin_locked_until = pinLock.locked && pinLock.waitSeconds
    ? new Date(Date.now() + pinLock.waitSeconds * 1000).toISOString()
    : null;
  safe.email_verified = Boolean(safe.email_verified);
  safe.email_verification_required = Boolean(safe.email_verification_required);
  safe.must_change_password = Boolean(safe.must_change_password);
  safe.password_reset_required_at = safe.password_reset_required_at || null;
  safe.password_last_changed_at = safe.password_last_changed_at || null;
  safe.mfa_enabled = Boolean(safe.mfa_enabled);
  safe.mfa_method = safe.mfa_enabled ? (safe.mfa_method || 'email') : null;
  const syncedDob = safe.date_of_birth || safe.dob || '';
  if (syncedDob) {
    safe.date_of_birth = syncedDob;
    safe.dob = syncedDob;
  }
  safe.permissions = resolveUserPermissions(safe);
  if (includeDashboardConfig) {
    safe.dashboard_config = getDashboardConfig(safe.assigned_dashboard, 'published');
  }
  return safe;
}

// -------------------------------------------------------------------
// AUTHENTICATION ENDPOINTS
// -------------------------------------------------------------------

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function issueExpressEmailVerification(user: User, enforceCooldown: boolean = false): Promise<{
  sent: boolean;
  cooldownSeconds?: number;
  expiresInMinutes: number;
}> {
  if (!Array.isArray(db.data.email_verifications)) {
    db.data.email_verifications = [];
  }

  const nowMs = Date.now();
  if (enforceCooldown) {
    const recent = db.data.email_verifications.find(
      (v) => v.user_id === user.id && nowMs - new Date(v.created_at).getTime() < 60000
    );
    if (recent) {
      const waitSeconds = Math.max(1, Math.ceil((60000 - (nowMs - new Date(recent.created_at).getTime())) / 1000));
      return { sent: false, cooldownSeconds: waitSeconds, expiresInMinutes: 60 };
    }
  }

  const recordId = `ev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const rawToken = crypto.randomBytes(32).toString('hex');
  const otpCode = String(crypto.randomInt(100000, 999999));
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const codeHash = crypto.createHash('sha256').update(otpCode).digest('hex');
  const expiresAt = new Date(nowMs + 60 * 60 * 1000).toISOString();

  const newRecord = {
    id: recordId,
    user_id: user.id,
    email: user.email.toLowerCase(),
    token_hash: tokenHash,
    code_hash: codeHash,
    attempts: 0,
    max_attempts: 5,
    is_used: false,
    expires_at: expiresAt,
    created_at: new Date(nowMs).toISOString(),
  };

  db.data.email_verifications.unshift(newRecord);
  if (db.data.email_verifications.length > 2000) {
    db.data.email_verifications = db.data.email_verifications.slice(0, 2000);
  }
  db.saveDatabase();

  const baseAppUrl = String(CREDENTIALS.app.appUrl || 'https://hambaktech.com.ng').replace(/\/+$/, '');
  const verifyUrl = `${baseAppUrl}/?verify_email=1&token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(user.email)}`;
  const safeName = escapeHtml(user.full_name || 'Valued Customer');
  const textBody = [
    'HAMBAK TECH & SERVICES',
    '',
    `Hello ${user.full_name || 'Valued Customer'},`,
    '',
    'Thank you for registering on HAMBAK TECH & SERVICES. To activate wallet funding, identity verification, VTU services, and order submissions, verify your email address using either option below:',
    '',
    `6-Digit Verification Code: ${otpCode}`,
    `Verification Link: ${verifyUrl}`,
    '',
    'This code and link expire in 60 minutes. Never share your verification code with anyone.',
    '',
    'Need assistance? Email support@hambaktech.com.ng or call 09127469686.',
  ].join('\n');

  const mailRes = await sendEmail(
    user.email,
    'Verify Your HAMBAKTECH Email Address',
    `<div style="font-family: Arial, sans-serif; padding: 24px; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; color: #0f172a;">
      <div style="padding: 20px 24px; background: linear-gradient(135deg, #065f46 0%, #0284c7 100%); border-radius: 10px 10px 0 0; margin: -24px -24px 24px -24px;">
        <div style="font-size: 16px; font-weight: 800; color: #ffffff;">HAMBAK TECH &amp; SERVICES</div>
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #d1fae5; margin-top: 4px;">Email Verification &bull; Account Activation</div>
      </div>
      <h2 style="margin-top: 0; color: #0f172a; font-size: 18px;">Confirm Your Email Address</h2>
      <p style="font-size: 14px; color: #334155;">Hello <strong>${safeName}</strong>,</p>
      <p style="font-size: 13px; color: #475569; line-height: 1.6;">Please verify your email address to activate wallet funding, NIN/BVN verification, and VTU services on HAMBAK TECH &amp; SERVICES.</p>
      <p style="margin: 24px 0; text-align: center;">
        <a href="${escapeHtml(verifyUrl)}" style="display: inline-block; background: #059669; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold;">Verify Email Address</a>
      </p>
      <p style="text-align: center; font-size: 12px; color: #475569; font-weight: 600;">Or enter this 6-digit verification code (valid for 60 minutes):</p>
      <div style="text-align: center; font-family: monospace; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #065f46; background: #ecfdf5; border: 1px solid #10b981; border-radius: 8px; padding: 12px;">${otpCode}</div>
      <p style="font-size: 11px; color: #64748b; margin-top: 20px;">Never share this code with anyone. Need help? Email <a href="mailto:support@hambaktech.com.ng" style="color: #059669;">support@hambaktech.com.ng</a>.</p>
    </div>`,
    { text: textBody }
  );

  const delivered = Boolean(mailRes.success && !mailRes.simulated && !mailRes.error);
  if (delivered) {
    for (const v of db.data.email_verifications) {
      if (v.user_id === user.id && v.id !== recordId && !v.is_used) {
        v.is_used = true;
      }
    }
    db.saveDatabase();
    db.logAudit('EMAIL_VERIFICATION_DISPATCHED', { email: user.email, messageId: mailRes.messageId }, user.id, user.email);
  } else {
    // Delete undelivered record so failed SMTP attempts do not block retry with a 60s cooldown
    db.data.email_verifications = db.data.email_verifications.filter((v) => v.id !== recordId);
    db.saveDatabase();
    console.error('[EmailVerificationDispatchFailed]', { email: user.email, error: mailRes.error || 'Delivery not completed' });
    db.logAudit('EMAIL_VERIFICATION_DISPATCH_FAILED', { email: user.email, simulated: Boolean(mailRes.simulated) }, user.id, user.email);
  }

  return { sent: delivered, expiresInMinutes: 60 };
}

// POST /api/auth/register
authRouter.post('/register', async (req, res) => {
  try {
    const { email, password, full_name, phone_number } = req.body;

    if (!email || !password || !full_name || !phone_number) {
      return res.status(400).json({ error: 'All fields (full_name, email, phone_number, password) are required.' });
    }

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters in length.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existing = db.findUserByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }

    const password_hash = hashPassword(password);
    const referral_code = 'HT-' + crypto.randomBytes(3).toString('hex').toUpperCase();

    const newUser = db.createUser({
      email: cleanEmail,
      password_hash,
      full_name: full_name.trim(),
      phone_number: phone_number.trim(),
      role: 'customer',
      assigned_dashboard: 'customer',
      token_version: 1,
      wallet_balance: 0,
      kyc_status: 'unverified',
      tier: 1,
      referral_code,
      status: 'active',
      email_verified: false,
      email_verification_required: true,
    });

    db.addNotification(
      newUser.id,
      'Welcome to HambakTech Enterprise!',
      `Hello ${newUser.full_name}, please check your inbox and verify your email address to unlock wallet funding and services.`,
      'info'
    );

    const clientIp = getClientIp(req);
    db.logAudit('USER_REGISTERED', { email: newUser.email, phone: newUser.phone_number }, newUser.id, newUser.email, clientIp);

    const verificationDispatch = await issueExpressEmailVerification(newUser, false);
    const token = recordExpressSession(newUser, req);
    const safeUser = sanitizeUser(newUser, true);
    const verificationSent = Boolean(verificationDispatch.sent);
    const registerMessage = verificationSent
      ? 'Account created! Please enter the 6-digit verification code or click the link sent to your email to verify your account.'
      : 'Account created! We could not send your verification email right now. Please tap Resend Verification Code to try again.';

    return res.status(201).json({
      success: true,
      token,
      user: safeUser,
      dashboard_config: safeUser.dashboard_config,
      pin_policy: getPublicPinPolicy(),
      session_policy: buildPublicSessionPolicy(newUser.role),
      email_verification_required: true,
      verification_sent: verificationSent,
      verification_expires_in_minutes: verificationDispatch.expiresInMinutes,
      cooldown_seconds: verificationSent ? 60 : 0,
      message: registerMessage,
    });
  } catch (error: any) {
    console.error('[Register Error]', error?.message || error);
    return res.status(500).json({ error: 'Unable to create your account right now. Please try again later.' });
  }
});

function handleVerifyEmailRequest(req: any, res: any) {
  try {
    const token = String(req.body?.token ?? req.query?.token ?? '').trim();
    const otp = String(req.body?.otp_code ?? req.body?.otp ?? req.body?.code ?? req.query?.code ?? '').trim();
    let email = String(req.body?.email ?? req.query?.email ?? '').trim().toLowerCase();

    const session = parseToken(req.headers.authorization);
    if (!email && session) {
      const u = db.findUserById(session.userId);
      if (u) email = u.email.toLowerCase();
    }

    if (!token && (!otp || !email)) {
      return res.status(400).json({ success: false, error: 'Please provide a verification token or both email and 6-digit code.' });
    }

    const records = Array.isArray(db.data.email_verifications) ? db.data.email_verifications : [];
    let record = token
      ? records.find((r) => r.token_hash === crypto.createHash('sha256').update(token).digest('hex'))
      : records.find((r) => r.email.toLowerCase() === email && !r.is_used);

    if (!record && email) {
      const existingUser = db.findUserByEmail(email);
      if (existingUser && existingUser.email_verified) {
        return res.json({
          success: true,
          verified: true,
          already_verified: true,
          user: sanitizeUser(existingUser, true),
          message: 'Your email address is already verified.',
        });
      }
    }

    if (!record) {
      return res.status(400).json({ success: false, error: 'Invalid or expired verification link/code. Please request a new one.' });
    }

    const targetUser = db.findUserById(record.user_id);
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'Account not found.' });
    }

    if (targetUser.email_verified) {
      record.is_used = true;
      db.saveDatabase();
      return res.json({
        success: true,
        verified: true,
        already_verified: true,
        user: sanitizeUser(targetUser, true),
        message: 'Your email address is already verified.',
      });
    }

    if (record.is_used) {
      return res.status(400).json({
        success: false,
        code: 'VERIFICATION_ALREADY_USED',
        error: 'This verification link or code has already been used. Please request a new one if needed.',
        errors: { can_resend: true },
      });
    }

    if (new Date(record.expires_at).getTime() < Date.now()) {
      record.is_used = true;
      db.saveDatabase();
      return res.status(400).json({
        success: false,
        code: 'VERIFICATION_EXPIRED',
        error: 'Verification link/code has expired. Please request a new one.',
        errors: { expired: true, can_resend: true },
      });
    }

    if ((record.attempts || 0) >= (record.max_attempts || 5)) {
      record.is_used = true;
      db.saveDatabase();
      return res.status(429).json({
        success: false,
        code: 'VERIFICATION_ATTEMPTS_EXCEEDED',
        error: 'Maximum verification attempts exceeded. Please request a new code.',
        errors: { attempts_remaining: 0, can_resend: true },
      });
    }

    const candidateHash = crypto.createHash('sha256').update(token || otp).digest('hex');
    const expectedHash = token ? record.token_hash : record.code_hash;
    if (candidateHash !== expectedHash) {
      record.attempts = (record.attempts || 0) + 1;
      const remaining = Math.max(0, (record.max_attempts || 5) - record.attempts);
      if (remaining <= 0) {
        record.is_used = true;
        db.saveDatabase();
        return res.status(429).json({
          success: false,
          code: 'VERIFICATION_ATTEMPTS_EXCEEDED',
          error: 'Maximum verification attempts exceeded. Please request a new verification code.',
          errors: { attempts_remaining: 0, can_resend: true },
        });
      }
      db.saveDatabase();
      return res.status(400).json({
        success: false,
        code: 'INVALID_VERIFICATION_CODE',
        error: `Invalid verification code. ${remaining} attempt(s) remaining.`,
        errors: { attempts_remaining: remaining },
      });
    }

    for (const r of records) {
      if (r.user_id === targetUser.id && !r.is_used) {
        r.is_used = true;
        r.used_at = new Date().toISOString();
      }
    }
    targetUser.email_verified = true;
    targetUser.email_verified_at = new Date().toISOString();
    targetUser.updated_at = new Date().toISOString();
    db.saveDatabase();

    reconcileUserAcademyLinksInMemory(targetUser.id, targetUser.email, true);
    const refreshedUser = db.findUserById(targetUser.id) || targetUser;

    db.addNotification(
      refreshedUser.id,
      'Email Verified Successfully',
      'Your email address has been verified. Wallet funding, identity verification, and VTU services are now unlocked.',
      'success'
    );
    db.logAudit('EMAIL_VERIFIED', { method: token ? 'link_token' : 'otp_code' }, refreshedUser.id, refreshedUser.email, getClientIp(req));

    const freshToken = recordExpressSession(refreshedUser, req);
    return res.json({
      success: true,
      verified: true,
      user: sanitizeUser(refreshedUser, true),
      token: freshToken,
      session_policy: buildPublicSessionPolicy(refreshedUser.role),
      message: 'Email verified successfully! Full portal access is now active.',
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to verify email address.' });
  }
}

authRouter.get('/verify-email', handleVerifyEmailRequest);
authRouter.post('/verify-email', handleVerifyEmailRequest);

authRouter.post('/resend-verification', async (req, res) => {
  try {
    const session = parseToken(req.headers.authorization);
    const sessionUser = session ? db.findUserById(session.userId) : undefined;
    const email = String(req.body?.email ?? sessionUser?.email ?? '').trim().toLowerCase();

    if (!email) {
      return res.status(400).json({ success: false, error: 'Email address is required.' });
    }

    const targetUser = sessionUser || db.findUserByEmail(email);
    if (!targetUser) {
      return res.json({
        success: true,
        sent: true,
        expires_in_minutes: 60,
        message: 'If an unverified account exists for this email address, a verification email has been sent.',
      });
    }

    if (targetUser.status === 'suspended') {
      return res.status(403).json({ success: false, error: 'Your account is suspended. Please contact support.' });
    }

    if (targetUser.email_verified) {
      return res.json({
        success: true,
        verified: true,
        already_verified: true,
        message: 'Your email address is already verified.',
      });
    }

    const dispatch = await issueExpressEmailVerification(targetUser, true);
    if (dispatch.cooldownSeconds) {
      return res.status(429).json({
        success: false,
        code: 'VERIFICATION_COOLDOWN',
        error: `Please wait ${dispatch.cooldownSeconds} second(s) before requesting another verification email.`,
        errors: { retry_after_seconds: dispatch.cooldownSeconds },
      });
    }

    if (!dispatch.sent) {
      return res.status(503).json({
        success: false,
        code: 'EMAIL_DELIVERY_FAILED',
        error: 'We could not send your verification email at this time. Please try again shortly, or contact support if the issue persists.',
        errors: { sent: false, can_retry: true },
      });
    }

    return res.json({
      success: true,
      sent: true,
      expires_in_minutes: dispatch.expiresInMinutes,
      cooldown_seconds: 60,
      message: 'A fresh verification code and link have been sent to your email address.',
    });
  } catch (err: any) {
    console.error('[ResendVerification Error]', err?.message || err);
    return res.status(500).json({ success: false, error: 'Unable to send verification email right now. Please try again later.' });
  }
});

// POST /api/auth/login
authRouter.post('/login', async (req, res) => {
  try {
    const rawIdent = String(req.body?.email ?? req.body?.identifier ?? '').trim();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const clientIp = getClientIp(req);

    if (!rawIdent || !password) {
      return res.status(400).json({ error: 'Email/phone and password are required.' });
    }

    const cleanIdent = rawIdent.toLowerCase();

    // Check IP & Identifier Lockout
    const ipLock = checkLockout(loginAttemptsByIp, clientIp, MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
    if (ipLock.locked) {
      db.logAudit('LOGIN_LOCKED_OUT', { ip: clientIp, identifier: cleanIdent }, undefined, cleanIdent, clientIp);
      return res.status(429).json({
        error: `Too many failed login attempts from this network. Please try again in ${ipLock.waitSeconds} seconds.`,
      });
    }

    const emailLock = checkLockout(loginAttemptsByEmail, cleanIdent, MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
    if (emailLock.locked) {
      db.logAudit('ACCOUNT_LOCKED_OUT', { identifier: cleanIdent }, undefined, cleanIdent, clientIp);
      return res.status(429).json({
        error: `Account is temporarily locked due to repeated failed logins. Please try again in ${emailLock.waitSeconds} seconds.`,
      });
    }

    const user = db.findUserByIdentifier(rawIdent);
    if (!user) {
      recordFailedAttempt(loginAttemptsByIp, clientIp, MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
      recordFailedAttempt(loginAttemptsByEmail, cleanIdent, MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
      db.logAudit('LOGIN_FAILED', { reason: 'User not found' }, undefined, cleanIdent, clientIp);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if ((user as any).is_ai_actor || (user as any).login_blocked) {
      db.logAudit('AI_ACTOR_LOGIN_BLOCKED', { userId: user.id }, user.id, user.email, clientIp);
      return res.status(403).json({
        code: 'AI_ACTOR_FORBIDDEN',
        error: 'AI employee service identities cannot authenticate into interactive portal sessions.',
      });
    }

    const accountStatus = String(user.status || 'active').trim().toLowerCase();
    if (accountStatus === 'suspended') {
      return res.status(403).json({ error: 'Your account has been suspended. Please contact support@hambaktech.com.ng.' });
    }
    if (accountStatus !== 'active') {
      return res.status(403).json({ error: 'Your account is currently inactive. Please contact support@hambaktech.com.ng.' });
    }

    const isMatch = verifyPassword(password, user.password_hash, user.email);
    if (!isMatch) {
      recordFailedAttempt(loginAttemptsByIp, clientIp, MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
      recordFailedAttempt(loginAttemptsByEmail, cleanIdent, MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
      recordFailedAttempt(loginAttemptsByEmail, user.email.toLowerCase(), MAX_LOGIN_ATTEMPTS, LOGIN_LOCKOUT_MS);
      db.logAudit('LOGIN_FAILED', { reason: 'Incorrect password', userId: user.id }, user.id, user.email, clientIp);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Clear failed attempts upon successful authentication
    clearAttempts(loginAttemptsByIp, clientIp);
    clearAttempts(loginAttemptsByEmail, cleanIdent);
    clearAttempts(loginAttemptsByEmail, user.email.toLowerCase());

    // Auto-migrate legacy hashes to standard bcrypt on successful login
    if (!user.password_hash.startsWith('$2')) {
      user.password_hash = hashPassword(password);
    }
    user.last_login_at = new Date().toISOString();
    user.last_login_ip = clientIp;

    if (user.mfa_enabled && user.mfa_method) {
      const mfaCode = String(crypto.randomInt(100000, 999999));
      const challengePayload = {
        uid: user.id,
        tv: Number(user.token_version ?? 1),
        method: user.mfa_method,
        codeHash: user.mfa_method === 'email' ? crypto.createHash('sha256').update(mfaCode).digest('hex') : undefined,
        exp: Math.floor(Date.now() / 1000) + 300,
      };
      const chB64 = base64UrlEncode(JSON.stringify(challengePayload));
      const chSig = crypto.createHmac('sha256', CREDENTIALS.app.jwtSecret).update(chB64).digest('base64url');
      if (user.mfa_method === 'email') {
        sendEmail(
          user.email,
          'HAMBAKTECH Multi-Factor Login Verification Code',
          `<p>Your login verification code is <strong>${mfaCode}</strong>. It expires in 5 minutes.</p>`
        ).catch(() => {});
      }
      db.saveDatabase();
      return res.json({
        success: true,
        mfa_required: true,
        challenge: {
          challenge_token: `${chB64}.${chSig}`,
          method: user.mfa_method,
          expires_in_seconds: 300,
          masked_destination: user.mfa_method === 'email'
            ? user.email.replace(/(^.).*(@.*$)/, '$1***$2')
            : 'Authenticator App',
        },
        message: 'Multi-factor verification required to complete login.',
      });
    }

    if (user.email_verified !== false) {
      reconcileUserAcademyLinksInMemory(user.id, user.email, true);
    }
    const freshLoginUser = db.findUserById(user.id) || user;

    const token = recordExpressSession(freshLoginUser, req);
    const safeUser = sanitizeUser(freshLoginUser, true);

    db.logAudit('USER_LOGIN', { role: user.role, assigned_dashboard: safeUser.assigned_dashboard }, user.id, user.email, clientIp);

    return res.json({
      success: true,
      token,
      user: safeUser,
      dashboard_config: safeUser.dashboard_config,
      pin_policy: getPublicPinPolicy(),
      session_policy: buildPublicSessionPolicy(freshLoginUser.role),
      message: 'Logged in successfully',
    });
  } catch (error: any) {
    console.error('[Login Error]', error?.message || error);
    return res.status(500).json({ error: 'Unable to sign in right now. Please try again later.' });
  }
});

// GET /api/auth/me
authRouter.get('/me', (req, res) => {
  const { session, reason } = parseTokenWithReason(req.headers.authorization);
  if (!session) {
    sendAuthExpiredOrUnauthorized(res, reason);
    return;
  }

  const user = db.findUserById(session.userId);
  if (!user) {
    sendAuthExpiredOrUnauthorized(res, 'revoked');
    return;
  }

  const safeUser = sanitizeUser(user, true);
  return res.json({
    success: true,
    user: safeUser,
    dashboard_config: safeUser.dashboard_config,
    pin_policy: getPublicPinPolicy(),
    session_policy: buildPublicSessionPolicy(user.role, session.exp),
  });
});

// PUT /api/auth/profile
authRouter.put('/profile', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const updates: Partial<User> = {};
  if (req.body.full_name !== undefined) updates.full_name = String(req.body.full_name).trim();
  if (req.body.phone_number !== undefined) updates.phone_number = String(req.body.phone_number).trim();
  const addr = req.body.address ?? req.body.residential_address;
  if (addr !== undefined) updates.address = String(addr).trim();
  if (req.body.state !== undefined) updates.state = String(req.body.state).trim();
  if (req.body.lga !== undefined) updates.lga = String(req.body.lga).trim();
  if (req.body.bio !== undefined) updates.bio = String(req.body.bio).trim();
  const dob = req.body.date_of_birth ?? req.body.dob;
  if (dob !== undefined) {
    const cleanDob = String(dob).trim();
    updates.date_of_birth = cleanDob;
    updates.dob = cleanDob;
  }
  if (req.body.avatar_url !== undefined) {
    const rawAv = String(req.body.avatar_url || '').trim();
    if (
      rawAv === '' ||
      /^\/api\/customer\/avatar\/ht_av_[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(rawAv) ||
      /^data:image\/svg\+xml[;,]/i.test(rawAv) ||
      /^https:\/\/[^\s<>"']+$/i.test(rawAv)
    ) {
      updates.avatar_url = rawAv;
    }
  }

  const updated = db.updateUser(user.id, updates) || user;
  db.logAudit('CUSTOMER_PROFILE_UPDATED', updates, user.id, user.email, getClientIp(req));
  return res.json({
    success: true,
    user: sanitizeUser(updated, true),
    message: 'Profile updated successfully',
  });
});

// POST /api/auth/change-password
authRouter.post('/change-password', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const currentPass = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const newPass = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

  if (!currentPass || !newPass) {
    return res.status(422).json({ error: 'Current password and new password are required.' });
  }
  if (!verifyPassword(currentPass, user.password_hash, user.email)) {
    db.logAudit('PASSWORD_CHANGE_FAILED', { reason: 'Incorrect current password' }, user.id, user.email, getClientIp(req));
    return res.status(400).json({ error: 'Incorrect current password.' });
  }
  if (newPass.length < 8) {
    return res.status(422).json({ error: 'New password must be at least 8 characters.' });
  }

  user.password_hash = hashPassword(newPass);
  user.must_change_password = false;
  user.password_reset_required_at = null;
  user.password_reset_by = null;
  user.password_last_changed_at = new Date().toISOString();
  revokeAllExpressSessionsForUser(user, 'password_changed');
  const freshToken = recordExpressSession(user, req);
  db.logAudit('PASSWORD_CHANGED', { sessions_revoked: true, must_change_password: false }, user.id, user.email, getClientIp(req));

  return res.json({
    success: true,
    token: freshToken,
    user: sanitizeUser(user, true),
    session_policy: buildPublicSessionPolicy(user.role),
    message: 'Password updated successfully',
  });
});

// POST /api/auth/complete-required-password-reset
authRouter.post('/complete-required-password-reset', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  const currentPass = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const newPass = typeof req.body?.new_password === 'string'
    ? req.body.new_password
    : typeof req.body?.password === 'string'
      ? req.body.password
      : '';

  if (!newPass) {
    return res.status(422).json({ error: 'New password is required.' });
  }
  if (newPass.length < 8) {
    return res.status(422).json({ error: 'New password must be at least 8 characters long.' });
  }

  const mustChange = Boolean(user.must_change_password);
  if (!mustChange && !currentPass) {
    return res.status(422).json({ error: 'Current password is required to change your password.' });
  }
  if (currentPass && !verifyPassword(currentPass, user.password_hash, user.email)) {
    return res.status(400).json({ error: 'Current temporary password is incorrect.' });
  }
  if (verifyPassword(newPass, user.password_hash, user.email)) {
    return res.status(422).json({ error: 'Please choose a new password that differs from your temporary password.' });
  }

  user.password_hash = hashPassword(newPass);
  user.must_change_password = false;
  user.password_reset_required_at = null;
  user.password_reset_by = null;
  user.password_last_changed_at = new Date().toISOString();
  delete (user as any).reset_password_token;
  delete (user as any).reset_password_raw_token;
  delete (user as any).reset_password_otp;
  delete (user as any).reset_password_otp_verified;
  delete (user as any).reset_password_expires;
  delete (user as any).reset_password_attempts;
  delete (user as any).reset_password_channel;
  delete (user as any).reset_password_initiated_by;

  clearExpressLoginLockouts(user.email, user.phone_number);
  revokeAllExpressSessionsForUser(user, 'forced_password_change_completed');
  const freshToken = recordExpressSession(user, req);
  const safeUser = sanitizeUser(user, true);

  db.addNotification(
    user.id,
    'Permanent Password Activated',
    'Your temporary password has been replaced with your own private password and all prior sessions were closed.',
    'alert'
  );
  db.logAudit('FORCED_PASSWORD_CHANGE_COMPLETED', { sessions_revoked: true, must_change_password: false }, user.id, user.email, getClientIp(req));

  return res.json({
    success: true,
    token: freshToken,
    user: safeUser,
    session_policy: buildPublicSessionPolicy(user.role),
    dashboard_config: safeUser.dashboard_config,
    pin_policy: getPublicPinPolicy(),
    message: 'Your new password has been activated.',
  });
});

// POST /api/auth/logout
authRouter.post('/logout', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (session) {
    if (session.jti) {
      if (!Array.isArray(db.data.revoked_jtis)) db.data.revoked_jtis = [];
      if (!db.data.revoked_jtis.includes(session.jti)) {
        db.data.revoked_jtis.unshift(session.jti);
      }
      if (Array.isArray(db.data.user_sessions)) {
        const s = db.data.user_sessions.find((item) => item.jti === session.jti && item.user_id === session.userId);
        if (s) {
          s.revoked = true;
          s.revoked_reason = 'logout';
          s.revoked_at = new Date().toISOString();
        }
      }
      db.saveDatabase();
    }
    db.logAudit('USER_LOGOUT', { userId: session.userId }, session.userId, undefined, getClientIp(req));
  }
  return res.json({ success: true, message: 'Logged out successfully' });
});

// POST /api/auth/logout-all
authRouter.post('/logout-all', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  revokeAllExpressSessionsForUser(user, 'logout_all');
  db.logAudit('USER_LOGOUT_ALL', { userId: user.id }, user.id, user.email, getClientIp(req));
  return res.json({
    success: true,
    message: 'All active sessions have been signed out cleanly.',
  });
});

// GET /api/auth/sessions
authRouter.get('/sessions', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const rows = (Array.isArray(db.data.user_sessions) ? db.data.user_sessions : [])
    .filter((s) => s.user_id === session.userId && !s.revoked && new Date(s.expires_at).getTime() > Date.now())
    .map((s) => ({
      id: s.id,
      device_label: s.device_label,
      ip_address: s.ip_address,
      created_at: s.created_at,
      last_active_at: s.last_active_at,
      expires_at: s.expires_at,
      is_current: Boolean(session.jti && s.jti === session.jti),
    }));
  return res.json({ success: true, sessions: rows });
});

// DELETE /api/auth/sessions/:id
authRouter.delete('/sessions/:id', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const targetId = String(req.params.id || '');
  const list = Array.isArray(db.data.user_sessions) ? db.data.user_sessions : [];
  const target = list.find((s) => s.id === targetId && s.user_id === session.userId);
  if (!target) {
    return res.status(404).json({ error: 'Session not found' });
  }
  target.revoked = true;
  target.revoked_reason = 'user_revoked';
  target.revoked_at = new Date().toISOString();
  if (!Array.isArray(db.data.revoked_jtis)) db.data.revoked_jtis = [];
  if (target.jti && !db.data.revoked_jtis.includes(target.jti)) {
    db.data.revoked_jtis.unshift(target.jti);
  }
  db.saveDatabase();
  db.logAudit('SESSION_REVOKED', { sessionId: targetId }, session.userId, undefined, getClientIp(req));
  return res.json({ success: true, message: 'Session revoked successfully.' });
});

const passwordResetCooldowns: Map<string, number> = new Map();

function normalizeCooldownIdentifier(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean.includes('@')) return `email:${clean}`;
  const digits = clean.replace(/[^0-9]/g, '');
  if (digits.length === 11 && digits.startsWith('0')) return `phone:234${digits.slice(1)}`;
  return `ident:${clean}`;
}

async function handleExpressResetOtpDispatch(req: any, res: any, isResend: boolean) {
  const rawIdent = String(req.body?.identifier ?? req.body?.email ?? '').trim();
  const neutralMsg = 'If a registered account matches the provided contact details, a 6-digit verification code has been dispatched.';
  const cooldownSec = 45;

  if (!rawIdent) {
    return res.status(400).json({ error: 'Email address or registered phone number is required.' });
  }

  const smtpCfg = db.data?.smtp_config;
  const smtpPassword = String(smtpCfg?.password || CREDENTIALS.mail.pass || '').trim();
  const smtpUser = String(smtpCfg?.username || CREDENTIALS.mail.user || '').trim();
  const smtpHost = String(smtpCfg?.host || CREDENTIALS.mail.host || '').trim();
  if (!smtpHost || !smtpUser || !smtpPassword) {
    db.logAudit('PASSWORD_RESET_PROVIDER_UNCONFIGURED', { identifier: normalizeCooldownIdentifier(rawIdent) }, undefined, undefined, getClientIp(req));
    return res.status(503).json({
      success: false,
      code: 'OTP_DELIVERY_UNCONFIGURED',
      error: 'Password recovery delivery service is not configured on this environment. Please configure SMTP or SMS credentials in System Settings.',
    });
  }

  const cdKey = normalizeCooldownIdentifier(rawIdent);
  const nowMs = Date.now();
  const untilMs = passwordResetCooldowns.get(cdKey) || 0;
  if (untilMs > nowMs) {
    const waitSeconds = Math.max(1, Math.ceil((untilMs - nowMs) / 1000));
    return res.status(429).json({
      success: false,
      code: 'OTP_COOLDOWN_ACTIVE',
      error: `Please wait ${waitSeconds} second(s) before requesting another verification code.`,
      errors: { retry_after_seconds: waitSeconds },
    });
  }

  const user = db.findUserByIdentifier(rawIdent);
  if (!user || user.status !== 'active') {
    passwordResetCooldowns.set(cdKey, nowMs + cooldownSec * 1000);
    return res.json({
      success: true,
      message: neutralMsg,
      expires_in_minutes: 15,
      cooldown_seconds: cooldownSec,
    });
  }

  const cleanEmail = user.email.toLowerCase();
  const otp = String(crypto.randomInt(100000, 999999));
  const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
  const resetToken = crypto.randomBytes(32).toString('hex');
  const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
  const resetExpires = new Date(nowMs + 15 * 60 * 1000).toISOString();

  const mailRes = await sendEmail(
    user.email,
    'HAMBAKTECH Password Reset Verification Code',
    `<div style="font-family: Arial, sans-serif; padding: 20px;">
      <h3>Password Reset Request</h3>
      <p>Hello ${escapeHtml(user.full_name)},</p>
      <p>Your 6-digit verification code is: <strong style="font-size: 20px; color: #10b981; letter-spacing: 4px;">${otp}</strong></p>
      <p>This code will expire in 15 minutes. If you did not request this, please ignore this email.</p>
    </div>`
  );

  if (!mailRes.success || mailRes.simulated) {
    db.logAudit('PASSWORD_RESET_DELIVERY_FAILED', { email: cleanEmail, error: mailRes.error || 'Delivery failed' }, user.id, user.email, getClientIp(req));
    return res.status(502).json({
      success: false,
      code: 'OTP_DELIVERY_FAILED',
      error: 'Unable to deliver your verification code right now. Please verify mail/SMS provider configuration or try again shortly.',
    });
  }

  (user as any).reset_password_otp = otpHash;
  (user as any).reset_password_token = resetTokenHash;
  delete (user as any).reset_password_raw_token;
  (user as any).reset_password_otp_verified = false;
  (user as any).reset_password_expires = resetExpires;
  (user as any).reset_password_attempts = 0;
  db.saveDatabase();

  passwordResetCooldowns.set(cdKey, nowMs + cooldownSec * 1000);
  passwordResetCooldowns.set(`email:${cleanEmail}`, nowMs + cooldownSec * 1000);
  db.logAudit(isResend ? 'PASSWORD_RESET_OTP_RESENT' : 'PASSWORD_RESET_OTP_REQUESTED', { email: cleanEmail, channel: 'email' }, user.id, cleanEmail, getClientIp(req));

  return res.json({
    success: true,
    message: neutralMsg,
    expires_in_minutes: 15,
    cooldown_seconds: cooldownSec,
    channels: ['email'],
  });
}

// POST /api/auth/forgot-password
authRouter.post('/forgot-password', async (req, res) => {
  try {
    return await handleExpressResetOtpDispatch(req, res, false);
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to process password reset' });
  }
});

// POST /api/auth/resend-otp
authRouter.post('/resend-otp', async (req, res) => {
  try {
    return await handleExpressResetOtpDispatch(req, res, true);
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to resend verification code' });
  }
});

// POST /api/auth/verify-otp
authRouter.post('/verify-otp', async (req, res) => {
  try {
    const rawIdent = String(req.body?.identifier ?? req.body?.email ?? '').trim();
    const code = String(req.body?.otp_code ?? req.body?.otp ?? '').replace(/\s+/g, '').trim();

    if (!rawIdent || !code) {
      return res.status(400).json({ error: 'Account email/phone and 6-digit verification code are required.' });
    }
    if (!/^\d{6}$/.test(code)) {
      return res.status(422).json({ error: 'Verification code must be a 6-digit number.' });
    }

    const user = db.findUserByIdentifier(rawIdent);
    if (!user || !(user as any).reset_password_otp) {
      return res.status(404).json({ error: 'No active password reset request found. Please request a new verification code.' });
    }

    const expires = new Date((user as any).reset_password_expires).getTime();
    if (expires < Date.now()) {
      delete (user as any).reset_password_otp;
      delete (user as any).reset_password_token;
      db.saveDatabase();
      return res.status(400).json({ error: 'Verification code has expired. Please request a new one.', code: 'OTP_EXPIRED' });
    }

    const attempts = Number((user as any).reset_password_attempts || 0);
    if (attempts >= 5) {
      delete (user as any).reset_password_otp;
      delete (user as any).reset_password_token;
      db.saveDatabase();
      return res.status(429).json({ error: 'Too many incorrect verification attempts. Please request a fresh code.', code: 'OTP_LOCKED', errors: { attempts_remaining: 0 } });
    }

    const expectedHash = String((user as any).reset_password_otp || '');
    const candidateHash = crypto.createHash('sha256').update(code).digest('hex');
    const matches = expectedHash.length === 64
      ? crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(expectedHash))
      : false;

    if (!matches) {
      const nextAttempts = attempts + 1;
      const remaining = Math.max(0, 5 - nextAttempts);
      (user as any).reset_password_attempts = nextAttempts;
      if (remaining === 0) {
        delete (user as any).reset_password_otp;
        delete (user as any).reset_password_token;
      }
      db.saveDatabase();
      if (remaining === 0) {
        return res.status(429).json({ error: 'Maximum verification attempts exceeded. Please request a fresh code.', code: 'OTP_LOCKED', errors: { attempts_remaining: 0 } });
      }
      return res.status(400).json({ error: `Invalid verification code. ${remaining} attempt(s) remaining.`, code: 'INVALID_OTP', errors: { attempts_remaining: remaining } });
    }

    const verifiedToken = crypto.randomBytes(32).toString('hex');
    (user as any).reset_password_token = crypto.createHash('sha256').update(verifiedToken).digest('hex');
    (user as any).reset_password_otp_verified = true;
    db.saveDatabase();

    return res.json({
      success: true,
      message: 'Verification code verified successfully. You may now enter your new password.',
      valid: true,
      email: user.email.toLowerCase(),
      token: verifiedToken,
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to verify code' });
  }
});

// POST /api/auth/reset-password
authRouter.post('/reset-password', async (req, res) => {
  try {
    const rawIdent = String(req.body?.identifier ?? req.body?.email ?? '').trim();
    const { token, otp_code, otp, new_password, password } = req.body;
    const targetPassword = new_password || password;

    if (!rawIdent || !targetPassword) {
      return res.status(400).json({ error: 'Account email/phone and new password are required.' });
    }

    if (typeof targetPassword !== 'string' || targetPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters in length.' });
    }

    const user = db.findUserByIdentifier(rawIdent);
    if (!user || user.status !== 'active' || (!(user as any).reset_password_otp && !(user as any).reset_password_token)) {
      return res.status(400).json({ error: 'Invalid or expired password reset authorization.' });
    }

    const expires = new Date((user as any).reset_password_expires || 0).getTime();
    if (expires < Date.now()) {
      delete (user as any).reset_password_otp;
      delete (user as any).reset_password_token;
      db.saveDatabase();
      return res.status(400).json({ error: 'Password reset authorization has expired. Please request a new code.' });
    }

    const attempts = Number((user as any).reset_password_attempts || 0);
    if (attempts >= 5) {
      delete (user as any).reset_password_otp;
      delete (user as any).reset_password_token;
      db.saveDatabase();
      return res.status(429).json({ error: 'Too many failed reset attempts. Please request a fresh verification code.' });
    }

    const code = String(otp_code || otp || '').replace(/\s+/g, '').trim();
    let isAuthorized = false;

    if (token) {
      if (
        ((user as any).reset_password_otp_verified || (user as any).reset_password_channel === 'superadmin_reset') &&
        (user as any).reset_password_token
      ) {
        const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
        const expectedHash = String((user as any).reset_password_token);
        if (tokenHash.length === expectedHash.length && crypto.timingSafeEqual(Buffer.from(tokenHash), Buffer.from(expectedHash))) {
          isAuthorized = true;
        }
      }
    } else if (/^\d{6}$/.test(code) && (user as any).reset_password_otp) {
      const candHash = crypto.createHash('sha256').update(code).digest('hex');
      const expectedOtpHash = String((user as any).reset_password_otp);
      if (candHash.length === expectedOtpHash.length && crypto.timingSafeEqual(Buffer.from(candHash), Buffer.from(expectedOtpHash))) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized) {
      const nextAttempts = attempts + 1;
      const remaining = Math.max(0, 5 - nextAttempts);
      (user as any).reset_password_attempts = nextAttempts;
      if (remaining === 0) {
        delete (user as any).reset_password_otp;
        delete (user as any).reset_password_token;
      }
      db.saveDatabase();
      if (remaining === 0) {
        return res.status(429).json({ error: 'Maximum verification attempts exceeded. Please request a fresh code.' });
      }
      return res.status(400).json({ error: `Invalid or expired password reset authorization. ${remaining} attempt(s) remaining.` });
    }

    // Update password hash, clear reset state, clear lockouts, and revoke prior sessions
    const cleanEmail = user.email.toLowerCase();
    user.password_hash = hashPassword(targetPassword);
    user.must_change_password = false;
    user.password_reset_required_at = null;
    user.password_reset_by = null;
    user.password_last_changed_at = new Date().toISOString();
    delete (user as any).reset_password_token;
    delete (user as any).reset_password_raw_token;
    delete (user as any).reset_password_otp;
    delete (user as any).reset_password_otp_verified;
    delete (user as any).reset_password_expires;
    delete (user as any).reset_password_attempts;
    delete (user as any).reset_password_channel;
    delete (user as any).reset_password_initiated_by;
    clearAttempts(loginAttemptsByEmail, cleanEmail);
    clearAttempts(loginAttemptsByEmail, rawIdent.toLowerCase());
    clearAttempts(loginAttemptsByIp, getClientIp(req));
    revokeAllExpressSessionsForUser(user, 'password_reset');

    db.addNotification(
      user.id,
      'Password Changed Successfully',
      'Your account password was reset and all previous active sessions were signed out for your security.',
      'alert'
    );
    db.logAudit('PASSWORD_RESET_COMPLETED', { email: user.email, sessions_revoked: true }, user.id, user.email, getClientIp(req));

    const jwtToken = recordExpressSession(user, req);
    const sanitizedUser = sanitizeUser(user, true);

    return res.json({
      success: true,
      message: 'Password reset successfully! You are now logged in.',
      token: jwtToken,
      user: sanitizedUser,
      dashboard_config: sanitizedUser.dashboard_config,
      pin_policy: getPublicPinPolicy(),
      session_policy: buildPublicSessionPolicy(user.role),
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to reset password' });
  }
});

// -------------------------------------------------------------------
// TRANSACTION PIN POLICY & RESET FLOWS
// -------------------------------------------------------------------

// GET /api/auth/pin-policy
authRouter.get('/pin-policy', (req, res) => {
  const session = parseToken(req.headers.authorization);
  const user = session ? db.findUserById(session.userId) : undefined;
  const policy = getEffectivePinPolicy();
  const pinLock = user ? checkLockout(pinAttemptsByUser, user.id, policy.max_attempts, policy.lockout_ms) : { locked: false };
  return res.json({
    success: true,
    pin_policy: getPublicPinPolicy(),
    has_transaction_pin: user ? isValidPinHash(user.transaction_pin_hash) : undefined,
    pin_is_locked: user ? Boolean(pinLock.locked) : false,
    pin_locked_until: pinLock.locked && pinLock.waitSeconds
      ? new Date(Date.now() + pinLock.waitSeconds * 1000).toISOString()
      : null,
  });
});

// POST /api/auth/set-pin
authRouter.post('/set-pin', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  return setOrUpdateCustomerPin(req, res, user);
});

// POST /api/auth/verify-pin
authRouter.post('/verify-pin', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  if (!verifyCustomerTransactionPin(req, res, user, req.body?.pin ?? req.body?.transaction_pin)) {
    return;
  }

  return res.json({
    success: true,
    valid: true,
    verified: true,
    message: 'PIN verified successfully',
  });
});

// POST /api/auth/pin/request-otp
authRouter.post('/pin/request-otp', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const otp = String(crypto.randomInt(100000, 999999));
  user.pin_reset_otp_hash = crypto.createHash('sha256').update(otp).digest('hex');
  user.pin_reset_otp_expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  user.pin_reset_otp_attempts = 0;
  db.saveDatabase();

  sendEmail(
    user.email,
    'HAMBAKTECH Transaction PIN Reset Code',
    `<p>Your 6-digit Transaction PIN reset code is <strong>${otp}</strong> (valid for 15 minutes).</p>`
  ).catch(() => {});

  db.logAudit('PIN_RESET_OTP_REQUESTED', { userId: user.id }, user.id, user.email, getClientIp(req));
  return res.json({
    success: true,
    expires_in_minutes: 15,
    message: 'A 6-digit PIN reset verification code has been sent to your registered email address.',
  });
});

// POST /api/auth/pin/reset-otp
authRouter.post('/pin/reset-otp', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const policy = getEffectivePinPolicy();
  const pinLen = policy.pin_length;
  const otpCode = String(req.body?.otp_code ?? req.body?.otp ?? '').replace(/\D+/g, '').trim();
  const newPin = String(req.body?.new_pin ?? req.body?.pin ?? '').trim();

  if (!otpCode || !new RegExp(`^\\d{${pinLen}}$`).test(newPin)) {
    return res.status(422).json({ error: `Valid 6-digit OTP code and ${pinLen}-digit PIN are required.` });
  }
  if (!policy.allow_weak_pins && isWeakPin(newPin, user.phone_number)) {
    return res.status(422).json({ error: `Please choose a stronger ${pinLen}-digit PIN.` });
  }
  if (!user.pin_reset_otp_hash || !user.pin_reset_otp_expires || new Date(user.pin_reset_otp_expires).getTime() < Date.now()) {
    return res.status(400).json({ error: 'PIN reset code has expired or was not requested.' });
  }
  if (Number(user.pin_reset_otp_attempts || 0) >= 5) {
    return res.status(429).json({ error: 'Too many invalid attempts. Request a new PIN reset code.' });
  }
  const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');
  if (otpHash !== user.pin_reset_otp_hash) {
    user.pin_reset_otp_attempts = Number(user.pin_reset_otp_attempts || 0) + 1;
    db.saveDatabase();
    return res.status(400).json({ error: 'Invalid verification code.' });
  }

  user.transaction_pin_hash = hashPin(newPin);
  delete user.pin_reset_otp_hash;
  delete user.pin_reset_otp_expires;
  delete user.pin_reset_otp_attempts;
  user.updated_at = new Date().toISOString();
  clearAttempts(pinAttemptsByUser, user.id);
  db.saveDatabase();
  db.logAudit('PIN_RESET_VIA_OTP', { userId: user.id }, user.id, user.email, getClientIp(req));

  return res.json({
    success: true,
    has_transaction_pin: true,
    pin_is_locked: false,
    pin_failed_attempts: 0,
    pin_length: pinLen,
    message: 'Transaction PIN reset successfully.',
  });
});

// -------------------------------------------------------------------
// MULTI-FACTOR AUTHENTICATION (MFA)
// -------------------------------------------------------------------

function base32Encode(buf: Buffer): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += alphabet[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function verifyTotpCode(secret: string, code: string): boolean {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  for (let offset = -1; offset <= 1; offset++) {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter + offset));
    const hmac = crypto.createHmac('sha1', key).update(msg).digest();
    const pos = hmac[hmac.length - 1] & 0x0f;
    const binary = ((hmac[pos] & 0x7f) << 24) |
      ((hmac[pos + 1] & 0xff) << 16) |
      ((hmac[pos + 2] & 0xff) << 8) |
      (hmac[pos + 3] & 0xff);
    const otp = String(binary % 1000000).padStart(6, '0');
    if (otp === clean) return true;
  }
  return false;
}

function generateRecoveryCodes(): { plain: string[]; hashed: string[] } {
  const plain: string[] = [];
  const hashed: string[] = [];
  for (let i = 0; i < 8; i++) {
    const code = `${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    plain.push(code);
    hashed.push(crypto.createHash('sha256').update(code).digest('hex'));
  }
  return { plain, hashed };
}

authRouter.get('/mfa/status', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  return res.json({
    success: true,
    mfa: {
      enabled: Boolean(user.mfa_enabled),
      method: user.mfa_enabled ? (user.mfa_method || 'email') : null,
      recovery_codes_remaining: Array.isArray(user.mfa_recovery_codes) ? user.mfa_recovery_codes.length : 0,
    },
    policy: {
      require_for_admins: false,
      allow_totp: true,
      allow_email: true,
    },
  });
});

authRouter.post('/mfa/totp/setup', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const secret = base32Encode(crypto.randomBytes(20));
  user.mfa_totp_pending_secret = secret;
  db.saveDatabase();
  const issuer = 'HambakTech';
  const otpauthUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(user.email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
  return res.json({
    success: true,
    secret,
    otpauth_url: otpauthUrl,
    issuer,
    message: 'Scan the QR code or enter the secret in your authenticator app, then verify with a 6-digit code.',
  });
});

authRouter.post('/mfa/totp/confirm', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user || !user.mfa_totp_pending_secret) {
    return res.status(400).json({ error: 'No pending authenticator setup found.' });
  }
  const code = String(req.body?.code || '').trim();
  if (!verifyTotpCode(user.mfa_totp_pending_secret, code)) {
    return res.status(400).json({ error: 'Invalid 6-digit authenticator code.' });
  }
  const recovery = generateRecoveryCodes();
  user.mfa_totp_secret = user.mfa_totp_pending_secret;
  delete user.mfa_totp_pending_secret;
  user.mfa_enabled = true;
  user.mfa_method = 'totp';
  user.mfa_recovery_codes = recovery.hashed;
  db.saveDatabase();
  db.logAudit('MFA_TOTP_ENABLED', { userId: user.id }, user.id, user.email, getClientIp(req));
  return res.json({
    success: true,
    recovery_codes: recovery.plain,
    message: 'Authenticator MFA enabled successfully.',
  });
});

authRouter.post('/mfa/email', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const enabled = Boolean(req.body?.enabled);
  if (enabled) {
    const recovery = generateRecoveryCodes();
    user.mfa_enabled = true;
    user.mfa_method = 'email';
    user.mfa_recovery_codes = recovery.hashed;
    db.saveDatabase();
    db.logAudit('MFA_EMAIL_ENABLED', { userId: user.id }, user.id, user.email, getClientIp(req));
    return res.json({
      success: true,
      recovery_codes: recovery.plain,
      message: 'Email MFA verification enabled.',
    });
  }
  user.mfa_enabled = false;
  user.mfa_method = null;
  delete user.mfa_totp_secret;
  delete user.mfa_recovery_codes;
  db.saveDatabase();
  db.logAudit('MFA_DISABLED', { userId: user.id }, user.id, user.email, getClientIp(req));
  return res.json({ success: true, message: 'Email MFA disabled.' });
});

authRouter.post('/mfa/disable', (req, res) => {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !verifyPassword(password, user.password_hash, user.email)) {
    return res.status(401).json({ error: 'Incorrect account password.' });
  }
  user.mfa_enabled = false;
  user.mfa_method = null;
  delete user.mfa_totp_secret;
  delete user.mfa_totp_pending_secret;
  delete user.mfa_recovery_codes;
  db.saveDatabase();
  db.logAudit('MFA_DISABLED', { userId: user.id }, user.id, user.email, getClientIp(req));
  return res.json({ success: true, message: 'Multi-factor authentication disabled.' });
});

authRouter.post('/mfa/verify', (req, res) => {
  try {
    const challengeToken = String(req.body?.challenge_token || '');
    const code = String(req.body?.code || '').trim();
    const [chB64, chSig] = challengeToken.split('.');
    if (!chB64 || !chSig || !code) {
      return res.status(400).json({ error: 'Challenge token and verification code are required.' });
    }
    const expectedSig = crypto.createHmac('sha256', CREDENTIALS.app.jwtSecret).update(chB64).digest('base64url');
    const a = Buffer.from(chSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ error: 'Invalid MFA challenge token.' });
    }
    const payload = JSON.parse(base64UrlDecode(chB64));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return res.status(401).json({ error: 'MFA challenge expired. Please sign in again.' });
    }
    const user = db.findUserById(payload.uid);
    if (!user || user.status !== 'active' || Number(user.token_version ?? 1) !== Number(payload.tv ?? 1)) {
      return res.status(401).json({ error: 'MFA challenge is no longer valid.' });
    }

    let ok = false;
    if (payload.method === 'totp' && user.mfa_totp_secret) {
      ok = verifyTotpCode(user.mfa_totp_secret, code);
    } else if (payload.method === 'email' && payload.codeHash) {
      ok = crypto.createHash('sha256').update(code.replace(/\s+/g, '')).digest('hex') === payload.codeHash;
    }

    if (!ok && Array.isArray(user.mfa_recovery_codes)) {
      const recHash = crypto.createHash('sha256').update(code.toUpperCase()).digest('hex');
      const idx = user.mfa_recovery_codes.indexOf(recHash);
      if (idx !== -1) {
        ok = true;
        user.mfa_recovery_codes.splice(idx, 1);
      }
    }

    if (!ok) {
      return res.status(401).json({ error: 'Invalid verification code.' });
    }

    const token = recordExpressSession(user, req);
    const safeUser = sanitizeUser(user, true);
    db.logAudit('MFA_LOGIN_VERIFIED', { method: payload.method }, user.id, user.email, getClientIp(req));
    return res.json({
      success: true,
      token,
      user: safeUser,
      dashboard_config: safeUser.dashboard_config,
      pin_policy: getPublicPinPolicy(),
      session_policy: buildPublicSessionPolicy(user.role),
    });
  } catch {
    return res.status(400).json({ error: 'Invalid MFA challenge request.' });
  }
});
