/**
 * @file scripts/tests/superadmin_password_reset.test.ts
 * Automated security, RBAC, and workflow verification suite for:
 *  - Customer & User Management Audit across all 9 roles
 *  - Super Admin Password Reset Authority (Temporary Password + Single-Use Recovery Link)
 *  - Mandatory First-Login Password Rotation (must_change_password)
 *  - Session Revocation, Brute-Force Lockout Clearing, Immutable Audit Logs & Notifications
 */

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { db, hashPassword, User } from '../../server/db/database.js';
import { authRouter, requireVerifiedEmail } from '../../server/routes/auth.js';
import { adminRouter } from '../../server/routes/admin.js';

const DB_FILE = path.resolve(process.cwd(), 'server', 'db', 'data.json');
const hadDbFile = fs.existsSync(DB_FILE);
const originalDiskData = hadDbFile ? fs.readFileSync(DB_FILE, 'utf-8') : null;
let inMemorySnapshot: string | null = null;

let server: http.Server;
let baseUrl = '';

const ROLE_USERS: Record<string, User> = {};
const DEFAULT_PASS = 'HambakTest#2026!';

async function apiJson(
  routePath: string,
  options: {
    method?: string;
    token?: string;
    body?: any;
    ip?: string;
  } = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Forwarded-For': options.ip || '10.99.0.1',
  };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function makeTestUser(role: User['role'], idx: number, overrides: Partial<User> = {}): User {
  const now = new Date().toISOString();
  const id = `usr_test_${role}_${idx}_${Date.now()}`;
  return {
    id,
    email: `test.${role}.${idx}@hambaktech-audit.local`,
    password_hash: hashPassword(DEFAULT_PASS),
    full_name: `Audit ${role.toUpperCase()} ${idx}`,
    phone_number: `08090000${String(100 + idx).slice(-3)}`,
    role,
    assigned_dashboard: role === 'superadmin' ? 'admin' : role,
    token_version: 1,
    must_change_password: false,
    password_reset_required_at: null,
    password_reset_by: null,
    password_last_changed_at: null,
    wallet_balance: 5000,
    kyc_status: 'verified',
    tier: 2,
    kyc_level: 2,
    referral_code: `TST-${role.slice(0, 3).toUpperCase()}${idx}`,
    created_at: now,
    updated_at: now,
    status: 'active',
    email_verified: true,
    email_verification_required: true,
    permissions:
      role === 'superadmin'
        ? ['*']
        : role === 'admin'
          ? ['customers', 'wallet', 'kyc', 'services', 'reports', 'accounting', 'cms', 'settings', 'audit']
          : role === 'manager' || role === 'staff'
            ? ['customers', 'kyc', 'services']
            : role === 'support'
              ? ['customers']
              : undefined,
    ...overrides,
  };
}

before(async () => {
  // Touch db.data first so initDatabase() runs, then snapshot clean baseline
  const _touch = db.data.users;
  void _touch;
  inMemorySnapshot = JSON.stringify(db.data);

  const roles: Array<User['role']> = [
    'superadmin',
    'admin',
    'manager',
    'staff',
    'support',
    'instructor',
    'agent',
    'student',
    'customer',
  ];

  roles.forEach((role, i) => {
    const u = makeTestUser(role, i + 1);
    ROLE_USERS[role] = u;
    db.data.users.push(u);
  });

  // Secondary superadmin (protected from reset by another superadmin)
  const peerSuper = makeTestUser('superadmin', 99);
  ROLE_USERS['superadmin_peer'] = peerSuper;
  db.data.users.push(peerSuper);

  // Suspended customer (blocked from password recovery until reactivated)
  const suspendedUser = makeTestUser('customer', 98, { status: 'suspended' });
  ROLE_USERS['suspended_customer'] = suspendedUser;
  db.data.users.push(suspendedUser);

  // AI actor account (blocked from interactive password login/reset)
  const aiActor = makeTestUser('staff', 97, {
    email: 'ai.worker@hambaktech-audit.local',
    is_ai_actor: true,
    login_blocked: true,
  } as any);
  ROLE_USERS['ai_actor'] = aiActor;
  db.data.users.push(aiActor);

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.get('/api/test-verified-guard', (req, res) => {
    const ok = requireVerifiedEmail(req, res);
    if (!ok) return;
    return res.json({ success: true, userId: ok.userId });
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  // Restore exact in-memory database state and disk file so no test pollution remains
  if (inMemorySnapshot) {
    const restored = JSON.parse(inMemorySnapshot);
    for (const key of Object.keys(db.data)) {
      if (!(key in restored)) {
        delete (db.data as any)[key];
      }
    }
    Object.assign(db.data, restored);
  }
  if (hadDbFile && originalDiskData !== null) {
    fs.writeFileSync(DB_FILE, originalDiskData, 'utf-8');
  } else if (!hadDbFile && fs.existsSync(DB_FILE)) {
    fs.unlinkSync(DB_FILE);
  }
});

test('1. User directory & role audit covers all 9 roles without exposing secrets', async () => {
  const superLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.1.1',
    body: { email: ROLE_USERS.superadmin.email, password: DEFAULT_PASS },
  });
  assert.equal(superLogin.status, 200);
  const superToken = superLogin.data.token;
  assert.ok(superToken);

  const allRes = await apiJson('/api/admin/customers?role=all', {
    token: superToken,
    ip: '10.99.1.1',
  });
  assert.equal(allRes.status, 200);
  assert.equal(allRes.data.success, true);

  const listedRoles = new Set((allRes.data.customers || []).map((u: any) => u.role));
  for (const r of ['customer', 'student', 'agent', 'instructor', 'support', 'staff', 'manager', 'admin', 'superadmin']) {
    assert.ok(listedRoles.has(r), `Expected role '${r}' in all-accounts customer directory`);
  }
  assert.ok(Number(allRes.data.summary?.instructors || 0) >= 1, 'Expected summary.instructors >= 1');
  assert.ok(Number(allRes.data.summary?.console_accounts || 0) >= 5, 'Expected summary.console_accounts >= 5');

  // Verify no sensitive hash or token fields ever leak
  for (const row of allRes.data.customers) {
    assert.equal('password_hash' in row, false);
    assert.equal('transaction_pin_hash' in row, false);
    assert.equal('reset_password_token' in row, false);
    assert.equal('reset_password_otp' in row, false);
    assert.equal('reset_password_channel' in row, false);
    assert.equal('reset_password_initiated_by' in row, false);
    assert.equal('password_reset_by' in row, false);
    assert.equal('token_version' in row, false);
  }

  const staffRes = await apiJson('/api/admin/staff', {
    token: superToken,
    ip: '10.99.1.1',
  });
  assert.equal(staffRes.status, 200);
  const staffRoles = new Set((staffRes.data.staff || []).map((s: any) => s.role));
  for (const r of ['support', 'staff', 'manager', 'admin', 'superadmin']) {
    assert.ok(staffRoles.has(r), `Expected console role '${r}' in /api/admin/staff`);
  }
});

test('2. RBAC & governance strictly enforce Super Admin reset boundaries', async () => {
  const superLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.2.1',
    body: { email: ROLE_USERS.superadmin.email, password: DEFAULT_PASS },
  });
  const superToken = superLogin.data.token;

  const adminLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.2.2',
    body: { email: ROLE_USERS.admin.email, password: DEFAULT_PASS },
  });
  const adminToken = adminLogin.data.token;

  const customerLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.2.3',
    body: { email: ROLE_USERS.customer.email, password: DEFAULT_PASS },
  });
  const customerToken = customerLogin.data.token;

  // Admin cannot call any Super Admin password reset endpoint
  for (const endpoint of [
    `/api/admin/users/${ROLE_USERS.customer.id}/reset-password`,
    `/api/admin/customers/${ROLE_USERS.customer.id}/reset-password`,
    `/api/admin/staff/${ROLE_USERS.staff.id}/reset-password`,
  ]) {
    const res = await apiJson(endpoint, {
      method: 'POST',
      token: adminToken,
      ip: '10.99.2.2',
      body: {
        mode: 'temporary_password',
        generate_random: true,
        confirm_reset: true,
        reason: 'Unauthorized admin attempt',
      },
    });
    assert.equal(res.status, 403, `Expected 403 for admin hitting ${endpoint}`);
  }

  // Admin cannot reset customer password via legacy PUT /customers/:id
  const adminLegacyPut = await apiJson(`/api/admin/customers/${ROLE_USERS.customer.id}`, {
    method: 'PUT',
    token: adminToken,
    ip: '10.99.2.2',
    body: { new_password: 'IllegalResetPassword#1' },
  });
  assert.equal(adminLegacyPut.status, 403);

  // Admin cannot modify another console account via PUT /customers/:id
  const adminEditConsole = await apiJson(`/api/admin/customers/${ROLE_USERS.staff.id}`, {
    method: 'PUT',
    token: adminToken,
    ip: '10.99.2.2',
    body: { full_name: 'Hijacked Staff Name' },
  });
  assert.equal(adminEditConsole.status, 403);

  // Customer cannot hit Super Admin reset endpoint
  const custAttempt = await apiJson(`/api/admin/customers/${ROLE_USERS.agent.id}/reset-password`, {
    method: 'POST',
    token: customerToken,
    ip: '10.99.2.3',
    body: {
      mode: 'temporary_password',
      confirm_reset: true,
      reason: 'Customer privilege escalation test',
    },
  });
  assert.equal(custAttempt.status, 403);

  // Super Admin cannot reset peer Super Admin
  const resetPeerSuper = await apiJson(`/api/admin/staff/${ROLE_USERS.superadmin_peer.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.2.1',
    body: {
      mode: 'temporary_password',
      confirm_reset: true,
      reason: 'Attempted peer superadmin reset',
    },
  });
  assert.equal(resetPeerSuper.status, 403);

  // Super Admin cannot reset own account via admin reset endpoint
  const resetSelf = await apiJson(`/api/admin/staff/${ROLE_USERS.superadmin.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.2.1',
    body: {
      mode: 'temporary_password',
      confirm_reset: true,
      reason: 'Attempted self reset',
    },
  });
  assert.equal(resetSelf.status, 403);

  // Suspended user returns 409
  const resetSuspended = await apiJson(`/api/admin/customers/${ROLE_USERS.suspended_customer.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.2.1',
    body: {
      mode: 'temporary_password',
      confirm_reset: true,
      reason: 'Testing suspended target block',
    },
  });
  assert.equal(resetSuspended.status, 409);

  // AI actor returns 403
  const resetAi = await apiJson(`/api/admin/users/${ROLE_USERS.ai_actor.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.2.1',
    body: {
      mode: 'temporary_password',
      confirm_reset: true,
      reason: 'Testing AI actor protection',
    },
  });
  assert.equal(resetAi.status, 403);

  // Missing confirmation or short reason returns 422
  const noConfirm = await apiJson(`/api/admin/users/${ROLE_USERS.admin.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.2.1',
    body: {
      mode: 'temporary_password',
      confirm_reset: false,
      reason: 'Valid reason length',
    },
  });
  assert.equal(noConfirm.status, 422);

  const shortReason = await apiJson(`/api/admin/users/${ROLE_USERS.admin.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.2.1',
    body: {
      mode: 'temporary_password',
      confirm_reset: true,
      reason: 'abc',
    },
  });
  assert.equal(shortReason.status, 422);
});

test('3. Super Admin resets Admin account with temporary password, clears lockouts, revokes sessions, and enforces password rotation', async () => {
  const superLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.3.1',
    body: { email: ROLE_USERS.superadmin.email, password: DEFAULT_PASS },
  });
  const superToken = superLogin.data.token;

  // Admin logs in prior to reset to verify session invalidation later
  const priorAdminLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.3.2',
    body: { email: ROLE_USERS.admin.email, password: DEFAULT_PASS },
  });
  assert.equal(priorAdminLogin.status, 200);
  const oldAdminToken = priorAdminLogin.data.token;

  const beforeMe = await apiJson('/api/auth/me', { token: oldAdminToken, ip: '10.99.3.2' });
  assert.equal(beforeMe.status, 200);

  // Lock out admin email with 5 failed attempts on IP 10.99.3.50
  for (let i = 0; i < 5; i++) {
    await apiJson('/api/auth/login', {
      method: 'POST',
      ip: '10.99.3.50',
      body: { email: ROLE_USERS.admin.email, password: 'WrongPassword!123' },
    });
  }
  const lockedRes = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.3.51',
    body: { email: ROLE_USERS.admin.email, password: DEFAULT_PASS },
  });
  assert.equal(lockedRes.status, 429, 'Expected email lockout (429) after 5 failed attempts');

  // Super Admin performs CSPRNG temporary password reset on the Admin account
  const resetRes = await apiJson(`/api/admin/staff/${ROLE_USERS.admin.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.3.1',
    body: {
      mode: 'temporary_password',
      generate_random: true,
      require_password_change: true,
      confirm_reset: true,
      reason: 'Admin locked out and self-service OTP failed',
    },
  });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.data.success, true);
  assert.equal(resetRes.data.must_change_password, true);
  assert.equal(resetRes.data.sessions_revoked, true);
  const tempPassword = String(resetRes.data.temporary_password || '');
  assert.ok(tempPassword.length >= 12, 'Expected auto-generated CSPRNG temp password >= 12 chars');

  // Old Admin JWT is immediately revoked
  const staleMe = await apiJson('/api/auth/me', { token: oldAdminToken, ip: '10.99.3.2' });
  assert.equal(staleMe.status, 401);

  // Old Admin password fails
  const oldPassLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.3.3',
    body: { email: ROLE_USERS.admin.email, password: DEFAULT_PASS },
  });
  assert.equal(oldPassLogin.status, 401);

  // Admin logs in immediately using CSPRNG temporary password (email lockout was cleared)
  const tempLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.3.4',
    body: { email: ROLE_USERS.admin.email, password: tempPassword },
  });
  assert.equal(tempLogin.status, 200);
  assert.equal(tempLogin.data.user?.must_change_password, true);
  const tempSessionToken = tempLogin.data.token;

  // Protected admin & verified routes block with 403 PASSWORD_CHANGE_REQUIRED while must_change_password=true
  const blockedAdminRoute = await apiJson('/api/admin/customers', {
    token: tempSessionToken,
    ip: '10.99.3.4',
  });
  assert.equal(blockedAdminRoute.status, 403);
  assert.equal(blockedAdminRoute.data.code, 'PASSWORD_CHANGE_REQUIRED');

  const blockedVerifiedRoute = await apiJson('/api/test-verified-guard', {
    token: tempSessionToken,
    ip: '10.99.3.4',
  });
  assert.equal(blockedVerifiedRoute.status, 403);
  assert.equal(blockedVerifiedRoute.data.code, 'PASSWORD_CHANGE_REQUIRED');

  // Mandatory rotation rejects reusing temporary password
  const reuseFail = await apiJson('/api/auth/complete-required-password-reset', {
    method: 'POST',
    token: tempSessionToken,
    ip: '10.99.3.4',
    body: {
      current_password: tempPassword,
      new_password: tempPassword,
    },
  });
  assert.equal(reuseFail.status, 422);

  // Mandatory rotation rejects short password (< 8 chars)
  const shortFail = await apiJson('/api/auth/complete-required-password-reset', {
    method: 'POST',
    token: tempSessionToken,
    ip: '10.99.3.4',
    body: {
      current_password: tempPassword,
      new_password: 'short',
    },
  });
  assert.equal(shortFail.status, 422);

  // Mandatory rotation succeeds with new permanent password
  const permanentPass = 'AdminRotated#Secure2026!';
  const rotateSuccess = await apiJson('/api/auth/complete-required-password-reset', {
    method: 'POST',
    token: tempSessionToken,
    ip: '10.99.3.4',
    body: {
      current_password: tempPassword,
      new_password: permanentPass,
    },
  });
  assert.equal(rotateSuccess.status, 200);
  assert.equal(rotateSuccess.data.user?.must_change_password, false);
  const permanentToken = rotateSuccess.data.token;
  assert.ok(permanentToken);

  // Temp session token is revoked after completing rotation
  const oldTempMe = await apiJson('/api/auth/me', { token: tempSessionToken, ip: '10.99.3.4' });
  assert.equal(oldTempMe.status, 401);

  // Fresh permanent token can now access admin endpoints cleanly
  const unblockedAdminRoute = await apiJson('/api/admin/customers', {
    token: permanentToken,
    ip: '10.99.3.4',
  });
  assert.equal(unblockedAdminRoute.status, 200);
});

test('4. Super Admin issues single-use reset link for Customer & custom temp password for Instructor/Staff roles', async () => {
  const superLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.4.1',
    body: { email: ROLE_USERS.superadmin.email, password: DEFAULT_PASS },
  });
  const superToken = superLogin.data.token;

  const custPriorLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.4.2',
    body: { email: ROLE_USERS.customer.email, password: DEFAULT_PASS },
  });
  const custOldToken = custPriorLogin.data.token;

  // Mode: reset_link for Customer
  const linkRes = await apiJson(`/api/admin/customers/${ROLE_USERS.customer.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.4.1',
    body: {
      mode: 'reset_link',
      confirm_reset: true,
      reason: 'Customer email OTP delayed; issued direct recovery link',
    },
  });
  assert.equal(linkRes.status, 200);
  assert.equal(linkRes.data.mode, 'reset_link');
  assert.equal(linkRes.data.sessions_revoked, true);
  assert.ok(String(linkRes.data.reset_url || '').includes('#reset-password?'));

  // Old customer token immediately revoked
  const staleCust = await apiJson('/api/auth/me', { token: custOldToken, ip: '10.99.4.2' });
  assert.equal(staleCust.status, 401);

  // Extract token & email from reset_url and complete reset
  const urlQuery = String(linkRes.data.reset_url).split('?')[1] || '';
  const params = new URLSearchParams(urlQuery);
  const rawToken = params.get('token');
  const emailParam = params.get('email');
  assert.ok(rawToken);
  assert.equal(emailParam, ROLE_USERS.customer.email.toLowerCase());

  const newCustomerPass = 'CustomerNew#Pass2026!';
  const completeLink = await apiJson('/api/auth/reset-password', {
    method: 'POST',
    ip: '10.99.4.3',
    body: {
      email: emailParam,
      token: rawToken,
      new_password: newCustomerPass,
    },
  });
  assert.equal(completeLink.status, 200);
  assert.equal(completeLink.data.user?.must_change_password, false);
  assert.ok(completeLink.data.token);

  // Single-use token cannot be replayed
  const replayRes = await apiJson('/api/auth/reset-password', {
    method: 'POST',
    ip: '10.99.4.3',
    body: {
      email: emailParam,
      token: rawToken,
      new_password: 'AnotherPassword#2026!',
    },
  });
  assert.equal(replayRes.status, 400);

  // Custom temporary password on Instructor role
  const customTemp = 'InstructorTemp#2026!';
  const instRes = await apiJson(`/api/admin/users/${ROLE_USERS.instructor.id}/reset-password`, {
    method: 'POST',
    token: superToken,
    ip: '10.99.4.1',
    body: {
      mode: 'temporary_password',
      generate_random: false,
      temporary_password: customTemp,
      require_password_change: true,
      confirm_reset: true,
      reason: 'Instructor onboarding credential reset',
    },
  });
  assert.equal(instRes.status, 200);
  assert.equal(instRes.data.temporary_password, null, 'Custom password should not be echoed back');
  assert.equal(instRes.data.must_change_password, true);

  const instLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.4.4',
    body: { email: ROLE_USERS.instructor.email, password: customTemp },
  });
  assert.equal(instLogin.status, 200);
  assert.equal(instLogin.data.user?.must_change_password, true);
});

test('5. Audit logs and notifications record governance events with zero plaintext password leakage, and normal auth flows work', async () => {
  const logs = db.data.audit_logs || [];
  const actions = new Set(logs.map((l) => l.action));
  assert.ok(actions.has('SUPERADMIN_PASSWORD_RESET'), 'Missing SUPERADMIN_PASSWORD_RESET audit log');
  assert.ok(actions.has('SUPERADMIN_PASSWORD_RESET_LINK_ISSUED'), 'Missing SUPERADMIN_PASSWORD_RESET_LINK_ISSUED audit log');
  assert.ok(actions.has('FORCED_PASSWORD_CHANGE_COMPLETED'), 'Missing FORCED_PASSWORD_CHANGE_COMPLETED audit log');

  // Ensure audit log details never store plaintext passwords or password_hash
  const resetLogs = logs.filter((l) =>
    ['SUPERADMIN_PASSWORD_RESET', 'SUPERADMIN_PASSWORD_RESET_LINK_ISSUED', 'FORCED_PASSWORD_CHANGE_COMPLETED'].includes(l.action)
  );
  for (const log of resetLogs) {
    const serialized = JSON.stringify(log.details || {});
    assert.equal(serialized.includes('AdminRotated#Secure2026!'), false);
    assert.equal(serialized.includes('InstructorTemp#2026!'), false);
    assert.equal(serialized.includes('password_hash'), false);
  }

  // Ensure admin user received in-app alert without plaintext password
  const adminNotifs = (db.data.notifications || []).filter((n) => n.user_id === ROLE_USERS.admin.id);
  assert.ok(adminNotifs.some((n) => n.title.includes('Password Reset') || n.title.includes('Permanent Password')));

  // Normal registration + login + self-service change-password still work cleanly
  const regEmail = `fresh.customer.${Date.now()}@hambaktech-audit.local`;
  const regRes = await apiJson('/api/auth/register', {
    method: 'POST',
    ip: '10.99.5.1',
    body: {
      full_name: 'Normal Registration Customer',
      email: regEmail,
      phone_number: '08091234567',
      password: DEFAULT_PASS,
    },
  });
  assert.equal(regRes.status, 201);
  assert.ok(regRes.data.token);
  assert.equal(regRes.data.user?.must_change_password, false);

  const changeRes = await apiJson('/api/auth/change-password', {
    method: 'POST',
    token: regRes.data.token,
    ip: '10.99.5.1',
    body: {
      current_password: DEFAULT_PASS,
      new_password: 'NormalUserChanged#2026!',
    },
  });
  assert.equal(changeRes.status, 200);
  assert.ok(changeRes.data.token);

  const newLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    ip: '10.99.5.2',
    body: { email: regEmail, password: 'NormalUserChanged#2026!' },
  });
  assert.equal(newLogin.status, 200);
});
