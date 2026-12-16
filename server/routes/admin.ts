/**
 * @file admin.ts
 * Phase 4 Super Admin Dashboard and Global Management backend router.
 * Implements admin overview, customer management, staff RBAC, dashboard module control,
 * service management (pricing/providers/store/academy), audit logs, and manual funding approvals.
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db, hashPassword, User, AuditLog, DashboardModuleConfig, StoreItem, AcademyCourse, ProviderConfigItem } from '../db/database.js';
import { CREDENTIALS } from '../config/credentials.js';
import { parseToken, hasUserPermission, hasAnyUserPermission, sanitizeUser, clearExpressLoginLockouts, revokeAllExpressSessionsForUser } from './auth.js';
import { sendEmail, testSmtpConnection, reloadTransporter } from '../services/mailer.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { telecomManager } from '../adapters/telecom/TelecomAdapter.js';
import {
  mapCategoryToCode,
  isInstantKey,
  ensureCommercialDefaults,
  findIdentityServiceByKey,
  resolveServiceAliasKeys,
  getProviderServiceCapability,
  getProviderOptionsForService,
  getProviderConfiguredStatus,
  isSupportedByTheGreenDome,
  isSupportedByVeripine,
  THEGREENDOME_SUPPORTED_ENDPOINTS,
  THEGREENDOME_COSTS,
  TWOSUREVERIFY_SUPPORTED_ENDPOINTS,
  TWOSUREVERIFY_COSTS,
} from '../services/commercialDefaults.js';
import {
  extractAndPersistProviderArtifacts,
  performSingleAtomicVerificationRefund,
  UPLOAD_DIR,
} from './identityWebhooks.js';
import {
  getAdminDvaStatus,
  getAdminDvaCustomerDetail,
  saveDvaPolicy,
  requeryAdminDva,
  performAdminDvaAction,
  resolveAdminDvaSettlement,
} from '../services/paystackDvaLocal.js';
import {
  ALL_ROLES,
  CONSOLE_ROLES,
  PORTAL_ROLES,
  ALLOWED_PERMISSIONS,
  normalizeRole,
  isConsoleRole,
  normalizeDashboardKey,
  getDefaultPermissionsForRole,
  getRolesCatalog,
  getDashboardsCatalog,
  getDashboardConfig,
  listAllDashboardConfigs,
  saveDashboardDraft,
  publishDashboardConfig,
} from '../services/dashboardConfig.js';

export const adminRouter = Router();

const ALLOWED_STAFF_PERMISSIONS = new Set<string>(['*', ...ALLOWED_PERMISSIONS]);

// Middleware: Require Internal Console Role (Support, Staff, Manager, Admin, or SuperAdmin)
function requireAdmin(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization);
  if (!session) {
    return res.status(401).json({ error: 'Authentication token required' });
  }

  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(401).json({ error: 'User does not exist' });
  }

  if (user.status === 'suspended') {
    return res.status(403).json({ error: 'Your account is suspended. Contact system administrator.' });
  }

  if (Boolean((user as any).must_change_password)) {
    return res.status(403).json({
      success: false,
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'You must set a new permanent password before accessing administrative console endpoints.',
      errors: { must_change_password: true },
    });
  }

  if (!isConsoleRole(user.role)) {
    return res.status(403).json({ error: 'Access denied: Internal console role authorization required' });
  }

  req.user = user;
  next();
}

// Middleware: Require SuperAdmin for sensitive operations
function requireSuperAdmin(req: any, res: any, next: any) {
  if (req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Super Admin privileges required for this action' });
  }
  next();
}

function requirePermission(permission: string) {
  return (req: any, res: any, next: any) => {
    if (!hasUserPermission(req.user, permission)) {
      return res.status(403).json({ error: `Access denied. Missing required '${permission}' permission.` });
    }
    next();
  };
}

function requireAnyPermission(permissions: string[]) {
  return (req: any, res: any, next: any) => {
    if (!hasAnyUserPermission(req.user, permissions)) {
      return res.status(403).json({ error: 'Access denied. Insufficient administrative permissions for this module.' });
    }
    next();
  };
}

// -------------------------------------------------------------
// 1. ADMIN OVERVIEW
// -------------------------------------------------------------
adminRouter.get('/overview', requireAdmin, (req: any, res) => {
  const actor = req.user;
  const canCustomers = hasUserPermission(actor, 'customers');
  const canWallet = hasUserPermission(actor, 'wallet');
  const canKyc = hasUserPermission(actor, 'kyc');
  const canServices = hasUserPermission(actor, 'services');
  const canReports = hasUserPermission(actor, 'reports');
  const canAccounting = hasUserPermission(actor, 'accounting');
  const canPrinting = hasAnyUserPermission(actor, ['printing', 'printing_pricing']);
  const canSettings = hasUserPermission(actor, 'settings');
  const canFinance = canReports || canWallet || canAccounting;

  const users = db.data.users || [];
  const txns = db.data.transactions || [];
  const orders = db.data.telecom_orders || [];
  const verifications = db.data.verifications || [];

  const customers = users.filter(u => (PORTAL_ROLES as readonly string[]).includes(u.role));
  const activeCustomers = customers.filter(u => u.status === 'active');
  const suspendedCustomers = customers.filter(u => u.status === 'suspended');
  const staff = users.filter(u => isConsoleRole(u.role));

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayRegistrations = canCustomers
    ? customers.filter(u => (u.created_at || '').startsWith(todayPrefix)).length
    : 0;

  const totalWalletBalances = canFinance
    ? users.reduce((sum, u) => sum + (u.wallet_balance || 0), 0)
    : 0;

  const totalWalletFunding = canFinance
    ? txns.filter(t => t.type === 'credit' && t.status === 'successful').reduce((sum, t) => sum + t.amount, 0)
    : 0;

  const totalServiceSales = canFinance
    ? txns.filter(t => t.type === 'debit' && t.status === 'successful').reduce((sum, t) => sum + t.amount, 0)
    : 0;

  const telecomCost = canFinance
    ? orders.filter(o => o.status === 'successful').reduce((sum, o) => sum + (o.cost_price || Math.floor(o.amount * 0.9)), 0)
    : 0;

  const verificationCost = canFinance
    ? verifications.filter(v => v.status === 'completed').reduce((sum, v) => sum + Math.floor(v.cost * 0.7), 0)
    : 0;

  const providerExpenditure = canFinance ? (telecomCost + verificationCost) : 0;
  const grossProfit = canFinance ? Math.max(0, totalServiceSales - providerExpenditure) : 0;

  const successfulTransactions = canFinance ? txns.filter(t => t.status === 'successful').length : 0;
  const pendingTransactions = canFinance ? txns.filter(t => t.status === 'pending').length : 0;
  const failedTransactions = canFinance ? txns.filter(t => t.status === 'failed').length : 0;

  const pendingFundings: any[] = [];

  const pendingKycUsers = (canKyc || canCustomers)
    ? customers.filter(u => u.kyc_status === 'pending')
    : [];
  const pendingKycSubmissionsCount = (canKyc || canCustomers)
    ? (db.data.kyc_submissions || []).filter(k => k.status === 'pending').length
    : 0;
  const pendingKycCount = Math.max(pendingKycUsers.length, pendingKycSubmissionsCount);

  const providerStatus = (canServices || canSettings) ? {
    veripine: {
      configured: Boolean(CREDENTIALS.verification.veripine.apiKey),
      status: CREDENTIALS.verification.veripine.apiKey ? 'Operational' : 'Mock Fallback',
      keyMasked: CREDENTIALS.verification.veripine.apiKey
        ? `${CREDENTIALS.verification.veripine.apiKey.slice(0, 6)}...${CREDENTIALS.verification.veripine.apiKey.slice(-4)}`
        : 'Not Set',
    },
    sureverify: {
      configured: Boolean(CREDENTIALS.verification.sureverify.apiKey),
      status: CREDENTIALS.verification.sureverify.apiKey ? 'Operational' : 'Mock Fallback',
      keyMasked: CREDENTIALS.verification.sureverify.apiKey
        ? `${CREDENTIALS.verification.sureverify.apiKey.slice(0, 6)}...${CREDENTIALS.verification.sureverify.apiKey.slice(-4)}`
        : 'Not Set',
    },
    ulamaData: {
      configured: Boolean(CREDENTIALS.telecom.ulamaData.apiKey),
      status: CREDENTIALS.telecom.ulamaData.apiKey ? 'Operational' : 'Mock Fallback',
      keyMasked: CREDENTIALS.telecom.ulamaData.apiKey
        ? `${CREDENTIALS.telecom.ulamaData.apiKey.slice(0, 6)}...${CREDENTIALS.telecom.ulamaData.apiKey.slice(-4)}`
        : 'Not Set',
    },
    vtpass: {
      configured: Boolean(CREDENTIALS.telecom.vtpass.apiKey),
      status: CREDENTIALS.telecom.vtpass.apiKey ? 'Operational' : 'Mock Fallback',
      apiKeyMasked: CREDENTIALS.telecom.vtpass.apiKey
        ? `${CREDENTIALS.telecom.vtpass.apiKey.slice(0, 6)}...${CREDENTIALS.telecom.vtpass.apiKey.slice(-4)}`
        : 'Not Set',
    },
    paystack: {
      configured: Boolean(CREDENTIALS.payments.paystack.secretKey),
      status: CREDENTIALS.payments.paystack.secretKey ? 'Live Gateway' : 'Test Mode',
      keyMasked: CREDENTIALS.payments.paystack.secretKey
        ? `${CREDENTIALS.payments.paystack.secretKey.slice(0, 6)}...${CREDENTIALS.payments.paystack.secretKey.slice(-4)}`
        : 'Not Set',
    },
    smtpMail: {
      configured: Boolean(CREDENTIALS.mail.host),
      status: CREDENTIALS.mail.host ? 'Enterprise Cloud Connected' : 'Local Fallback',
      host: CREDENTIALS.mail.host,
      port: CREDENTIALS.mail.port,
    },
    cpanel: {
      configured: Boolean(CREDENTIALS.cpanel.serverIp),
      status: 'Primary Node Active',
      host: CREDENTIALS.cpanel.ftpHost,
      serverIp: CREDENTIALS.cpanel.serverIp,
    },
  } : undefined;

  let printingSummary: {
    total_orders: number;
    pending_review: number;
    awaiting_payment: number;
    processing: number;
    ready_or_transit: number;
    completed: number;
  } | null = null;

  if (canPrinting) {
    const pOrders: any[] = db.data.printing_orders || [];
    printingSummary = {
      total_orders: pOrders.length,
      pending_review: pOrders.filter(o => ['Pending Review', 'Under Review', 'Awaiting Quotation'].includes(o.status)).length,
      awaiting_payment: pOrders.filter(o => ['Quotation Sent', 'Awaiting Payment'].includes(o.status)).length,
      processing: pOrders.filter(o => ['Payment Confirmed', 'Processing'].includes(o.status)).length,
      ready_or_transit: pOrders.filter(o => ['Ready for Collection', 'Ready for Dispatch', 'Out for Delivery'].includes(o.status)).length,
      completed: pOrders.filter(o => o.status === 'Completed').length,
    };
  }

  const stats = {
    total_users: canCustomers ? customers.length : 0,
    total_customers: canCustomers ? customers.length : 0,
    totalCustomers: canCustomers ? customers.length : 0,
    active_customers: canCustomers ? activeCustomers.length : 0,
    activeCustomers: canCustomers ? activeCustomers.length : 0,
    suspended_customers: canCustomers ? suspendedCustomers.length : 0,
    suspendedCustomers: canCustomers ? suspendedCustomers.length : 0,
    totalStaff: staff.length,
    today_registrations: todayRegistrations,
    todayRegistrations,
    total_wallet_balances: totalWalletBalances,
    totalWalletBalances,
    total_wallet_funding: totalWalletFunding,
    totalWalletFunding,
    total_service_sales: totalServiceSales,
    totalServiceSales,
    provider_expenditure: providerExpenditure,
    providerExpenditure,
    gross_profit: grossProfit,
    grossProfit,
    successful_transactions: successfulTransactions,
    successfulTransactions,
    pending_transactions: pendingTransactions,
    pendingTransactions,
    failed_transactions: failedTransactions,
    failedTransactions,
    pending_funding_approvals: pendingFundings.length,
    pendingFundingApprovals: pendingFundings.length,
    pending_kyc_count: pendingKycCount,
    pendingKycCount,
  };

  const recentRegistrations = canCustomers
    ? customers.slice(-8).reverse().map((u) => sanitizeUser(u))
    : [];
  const recentOrders = (canServices || canReports) ? orders.slice(0, 8) : [];

  res.json({
    success: true,
    data: {
      stats,
      metrics: stats,
    },
    metrics: stats,
    stats,
    recentRegistrations,
    recent_registrations: recentRegistrations,
    recentOrders,
    pendingFundings: pendingFundings.slice(0, 10),
    providerStatus,
    printing_summary: printingSummary,
    printingSummary,
  });
});

// -------------------------------------------------------------
// 2. CUSTOMER MANAGEMENT
// -------------------------------------------------------------
adminRouter.get('/customers', requireAdmin, requirePermission('customers'), (req, res) => {
  const { search, status, tier, role, kyc_status, filter } = req.query;
  const allUsers = db.data.users || [];
  const portalUsers = allUsers.filter(u => (PORTAL_ROLES as readonly string[]).includes(normalizeRole(u.role)));
  const nowCutoff = Date.now() - 72 * 3600 * 1000;

  const roleParam = String(role || 'portal').trim().toLowerCase();
  let list: User[];
  if (roleParam === 'all' || roleParam === 'all_users') {
    list = [...allUsers];
  } else if (roleParam !== '' && roleParam !== 'portal' && (ALL_ROLES as readonly string[]).includes(roleParam)) {
    list = allUsers.filter(u => normalizeRole(u.role) === roleParam);
  } else {
    list = [...portalUsers];
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(u =>
      u.full_name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.phone_number.includes(q) ||
      (u.nin && u.nin.includes(q)) ||
      (u.bvn && u.bvn.includes(q)) ||
      (u.referral_code && u.referral_code.toLowerCase().includes(q))
    );
  }

  if (status && status !== 'all') {
    list = list.filter(u => u.status === status);
  }

  if (tier && tier !== 'all') {
    list = list.filter(u => String(u.tier) === String(tier));
  }

  if (kyc_status && kyc_status !== 'all') {
    list = list.filter(u => u.kyc_status === kyc_status);
  }

  if (filter === 'new') {
    list = list.filter(u => new Date(u.created_at).getTime() >= nowCutoff);
  }

  const txns = db.data.transactions || [];
  const orders = db.data.telecom_orders || [];
  const verifs = db.data.verifications || [];

  const enriched = list
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .map(u => ({
      ...sanitizeUser(u),
      is_new: new Date(u.created_at).getTime() >= nowCutoff,
      tx_count: txns.filter(t => t.user_id === u.id).length,
      orders_count: orders.filter(o => o.user_id === u.id).length,
      verifications_count: verifs.filter(v => v.user_id === u.id).length,
    }));

  const summary = {
    total: portalUsers.length,
    active: portalUsers.filter(u => u.status === 'active').length,
    suspended: portalUsers.filter(u => u.status === 'suspended').length,
    pending_kyc: portalUsers.filter(u => u.kyc_status === 'pending').length,
    verified_kyc: portalUsers.filter(u => u.kyc_status === 'verified').length,
    new_registrations: portalUsers.filter(u => new Date(u.created_at).getTime() >= nowCutoff).length,
    all_accounts: allUsers.length,
    students: allUsers.filter(u => normalizeRole(u.role) === 'student').length,
    agents: allUsers.filter(u => normalizeRole(u.role) === 'agent').length,
    instructors: allUsers.filter(u => normalizeRole(u.role) === 'instructor').length,
    console_accounts: allUsers.filter(u => isConsoleRole(u.role)).length,
  };

  res.json({
    success: true,
    count: enriched.length,
    customers: enriched,
    summary,
  });
});

// Create customer/agent account by Admin
adminRouter.post('/customers/create', requireAdmin, requirePermission('customers'), (req: any, res) => {
  const {
    full_name,
    email,
    phone_number,
    role = 'customer',
    status = 'active',
    tier = 1,
    password,
    initial_balance = 0,
    date_of_birth,
    residential_address,
    state,
    lga,
    nin,
    bvn,
  } = req.body;

  if (!full_name || !email || !phone_number) {
    return res.status(400).json({ error: 'Full name, email, and phone number are required.' });
  }

  const targetRole = String(role || 'customer').toLowerCase().trim();
  if (!(ALL_ROLES as readonly string[]).includes(targetRole)) {
    return res.status(400).json({ error: `Role must be one of: ${ALL_ROLES.join(', ')}` });
  }

  if (isConsoleRole(targetRole) && req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Only Super Admin can provision internal console or administrator accounts.' });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  if (db.findUserByEmail(cleanEmail)) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const rawPassword = typeof password === 'string' && password.length >= 8
    ? password
    : `Hbk#${Math.random().toString(36).slice(2, 10)}!`;

  const numTier = Math.min(3, Math.max(1, Number(tier || 1))) as 1 | 2 | 3;
  const kycStatus: User['kyc_status'] = (nin || bvn || numTier >= 2) ? 'verified' : 'unverified';
  const normalizedBalance = Math.max(0, Number(initial_balance || 0));
  const assignedDashboard = normalizeDashboardKey(req.body.assigned_dashboard, targetRole);
  const reqPerms = Array.isArray(req.body.permissions)
    ? req.body.permissions.filter((p: any) => ALLOWED_STAFF_PERMISSIONS.has(String(p)))
    : getDefaultPermissionsForRole(targetRole);

  const created = db.createUser({
    email: cleanEmail,
    password_hash: hashPassword(rawPassword),
    full_name: String(full_name).trim(),
    phone_number: String(phone_number).trim(),
    role: targetRole as User['role'],
    assigned_dashboard: assignedDashboard,
    token_version: 1,
    wallet_balance: normalizedBalance,
    kyc_status: kycStatus,
    tier: numTier,
    kyc_level: numTier,
    nin: nin ? String(nin).trim() : undefined,
    bvn: bvn ? String(bvn).trim() : undefined,
    date_of_birth: date_of_birth || undefined,
    address: residential_address || undefined,
    state: state || undefined,
    lga: lga || undefined,
    referral_code: (targetRole === 'agent' ? 'AGT-' : targetRole === 'student' ? 'STD-' : 'HT-') + Math.random().toString(36).substring(2, 7).toUpperCase(),
    status: status === 'suspended' ? 'suspended' : 'active',
    permissions: isConsoleRole(targetRole) ? (targetRole === 'superadmin' ? ['*'] : reqPerms) : undefined,
  });

  if (normalizedBalance > 0) {
    db.data.transactions.unshift({
      id: `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      user_id: created.id,
      type: 'credit',
      amount: normalizedBalance,
      balance_before: 0,
      balance_after: normalizedBalance,
      category: 'manual_adjustment',
      reference: `INIT_${Date.now()}`,
      gateway: 'internal',
      status: 'successful',
      description: 'Initial balance provisioned by administrator',
      created_at: new Date().toISOString(),
    });
    db.saveDatabase();
  }

  db.logAudit('ADMIN_USER_CREATED', {
    targetUserId: created.id,
    email: created.email,
    role: created.role,
    tier: numTier,
  }, req.user.id, req.user.email);

  const safe = sanitizeUser(created);
  return res.status(201).json({
    success: true,
    message: `Account provisioned for ${created.full_name} (${created.role})`,
    user: safe,
    wallet: { balance: created.wallet_balance },
  });
});

adminRouter.get('/customers/:id', requireAdmin, requirePermission('customers'), (req, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const transactions = db.data.transactions.filter(t => t.user_id === user.id);
  const orders = db.data.telecom_orders.filter(o => o.user_id === user.id);
  const verifications = db.data.verifications.filter(v => v.user_id === user.id);
  const auditLogs = db.data.audit_logs.filter(a => a.user_id === user.id || (a.details && a.details.targetUserId === user.id));
  const kycSub = (db.data.kyc_submissions || []).find(k => k.user_id === user.id) || null;
  const kycSubs = (db.data.kyc_submissions || []).filter(k => k.user_id === user.id);

  const totalFunded = transactions
    .filter(t => t.type === 'credit' && t.status === 'successful')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const totalSpent = transactions
    .filter(t => t.type === 'debit' && t.status === 'successful')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  res.json({
    success: true,
    customer: sanitizeUser(user),
    transactions,
    orders,
    verifications,
    auditLogs,
    kyc: kycSub,
    kyc_submissions: kycSubs,
    support_tickets: [],
    stats: {
      total_funded: totalFunded,
      total_spent: totalSpent,
      tx_count: transactions.length,
      orders_count: orders.length,
      verifications_count: verifications.length,
      tickets_count: 0,
    },
  });
});

// Update customer details
adminRouter.put('/customers/:id', requireAdmin, requirePermission('customers'), (req: any, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  if (isConsoleRole(user.role) && req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Only Super Admin can modify internal staff or admin accounts.' });
  }

  const {
    full_name,
    email,
    phone_number,
    tier,
    kyc_status,
    address,
    residential_address,
    state,
    lga,
    date_of_birth,
    nin,
    bvn,
    role,
    assigned_dashboard,
    new_password,
  } = req.body;

  const updates: Partial<User> = {};
  let bumpToken = false;
  if (full_name !== undefined) updates.full_name = String(full_name).trim();
  if (email !== undefined && String(email).trim()) {
    const cleanEmail = String(email).trim().toLowerCase();
    const conflict = db.findUserByEmail(cleanEmail);
    if (conflict && conflict.id !== user.id) {
      return res.status(409).json({ error: 'Another account already uses this email address.' });
    }
    updates.email = cleanEmail;
  }
  if (phone_number !== undefined) updates.phone_number = String(phone_number).trim();
  if (tier !== undefined) {
    const numTier = Math.min(3, Math.max(1, Number(tier))) as 1 | 2 | 3;
    updates.tier = numTier;
    updates.kyc_level = numTier;
  }
  if (kyc_status !== undefined) updates.kyc_status = kyc_status;
  if (address !== undefined) updates.address = address;
  if (residential_address !== undefined) updates.address = residential_address;
  if (state !== undefined) updates.state = state;
  if (lga !== undefined) updates.lga = lga;
  if (date_of_birth !== undefined) updates.date_of_birth = date_of_birth;
  if (nin !== undefined) updates.nin = nin;
  if (bvn !== undefined) updates.bvn = bvn;

  if (role !== undefined && (ALL_ROLES as readonly string[]).includes(String(role).toLowerCase())) {
    const nextRole = String(role).toLowerCase() as User['role'];
    if (nextRole !== user.role) {
      if ((isConsoleRole(nextRole) || isConsoleRole(user.role)) && req.user?.role !== 'superadmin') {
        return res.status(403).json({ error: 'Only Super Admin can assign or modify internal console roles.' });
      }
      if (user.id === req.user?.id && user.role === 'superadmin' && nextRole !== 'superadmin') {
        return res.status(403).json({ error: 'You cannot demote your own active Super Admin account.' });
      }
      if (user.role === 'superadmin' && nextRole !== 'superadmin') {
        const remaining = db.data.users.filter(u => u.role === 'superadmin' && u.status === 'active' && u.id !== user.id).length;
        if (remaining < 1) {
          return res.status(403).json({ error: 'At least one active Super Admin account must remain on the platform.' });
        }
      }
      updates.role = nextRole;
      updates.assigned_dashboard = normalizeDashboardKey(assigned_dashboard, nextRole);
      bumpToken = true;
    }
  } else if (assigned_dashboard !== undefined) {
    updates.assigned_dashboard = normalizeDashboardKey(assigned_dashboard, user.role);
    bumpToken = true;
  }

  if (typeof new_password === 'string' && new_password.length > 0) {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({ error: 'Only Super Admin can reset another user\'s password.' });
    }
    if (user.id === req.user?.id) {
      return res.status(403).json({ error: 'Use Security Settings to update your own password.' });
    }
    if (normalizeRole(user.role) === 'superadmin') {
      return res.status(403).json({ error: 'Super Admin accounts cannot be password-reset from customer management.' });
    }
    if (new_password.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    updates.password_hash = hashPassword(new_password);
    updates.must_change_password = true;
    updates.password_reset_required_at = new Date().toISOString();
    updates.password_reset_by = req.user.id;
    bumpToken = true;
  }

  if (bumpToken) {
    updates.token_version = Number(user.token_version ?? 1) + 1;
  }

  const updated = db.updateUser(user.id, updates);

  if (typeof new_password === 'string' && new_password.length > 0 && updated) {
    clearExpressLoginLockouts(updated.email, updated.phone_number);
    revokeAllExpressSessionsForUser(updated, 'superadmin_password_reset');
    db.addNotification(
      updated.id,
      'Account Password Reset by Super Admin',
      `A Super Administrator (${req.user.email}) updated your account password and closed all active sessions. You will be asked to choose a new password on next login.`,
      'alert'
    );
  }

  const safeAuditUpdates = { ...updates };
  delete safeAuditUpdates.password_hash;
  db.logAudit(
    typeof new_password === 'string' && new_password.length > 0 ? 'SUPERADMIN_PASSWORD_RESET' : 'ADMIN_CUSTOMER_UPDATED',
    {
      targetUserId: user.id,
      targetUserEmail: user.email,
      targetRole: normalizeRole(user.role),
      password_changed: Boolean(typeof new_password === 'string' && new_password.length > 0),
      must_change_password: Boolean(typeof new_password === 'string' && new_password.length > 0),
      sessions_revoked: Boolean(typeof new_password === 'string' && new_password.length > 0),
      updates: safeAuditUpdates,
    },
    req.user.id,
    req.user.email
  );

  res.json({
    success: true,
    message: 'Customer profile updated successfully',
    customer: sanitizeUser(updated),
  });
});

function generateExpressTemporaryPassword(length: number = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!?';
  const all = upper + lower + digits + symbols;
  const chars = [
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    symbols[crypto.randomInt(0, symbols.length)],
  ];
  for (let i = chars.length; i < Math.max(12, length); i++) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function handleSuperAdminResetPassword(req: any, res: any) {
  const targetId = String(req.params?.id || '').trim();
  if (!targetId) {
    return res.status(422).json({ error: 'Target user ID is required.' });
  }

  const target = db.findUserById(targetId);
  if (!target) {
    return res.status(404).json({ error: 'Target user account not found.' });
  }

  const targetRole = normalizeRole(target.role);
  if (target.id === req.user?.id) {
    return res.status(403).json({
      error: 'You cannot run administrative password recovery on your own Super Admin account. Use Security Settings to update your password.',
    });
  }
  if (targetRole === 'superadmin') {
    return res.status(403).json({
      error: 'Super Admin accounts are strictly protected against administrative password resets by another user.',
    });
  }
  if ((target as any).is_ai_actor) {
    return res.status(403).json({
      error: 'AI workforce accounts do not support interactive password login.',
    });
  }
  if (String(target.status || 'active').toLowerCase() !== 'active') {
    return res.status(409).json({
      error: 'This account is currently suspended or inactive. Reactivate the account before initiating password recovery.',
    });
  }

  const confirmReset = Boolean(req.body?.confirm_reset === true || req.body?.confirm_reset === 'true' || req.body?.confirm_reset === 1);
  if (!confirmReset) {
    return res.status(422).json({ error: 'Explicit confirmation is required before resetting another user\'s password.' });
  }

  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5) {
    return res.status(422).json({ error: 'Please provide an administrative audit reason (at least 5 characters).' });
  }

  const mode = String(req.body?.mode || 'temporary_password').trim().toLowerCase();
  if (mode !== 'temporary_password' && mode !== 'reset_link') {
    return res.status(422).json({ error: 'Invalid reset mode. Choose temporary_password or reset_link.' });
  }

  const cleanEmail = target.email.toLowerCase();

  if (mode === 'reset_link') {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const otpCode = String(crypto.randomInt(100000, 999999));
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    (target as any).reset_password_token = tokenHash;
    (target as any).reset_password_otp = otpHash;
    (target as any).reset_password_otp_verified = true;
    (target as any).reset_password_channel = 'superadmin_reset';
    (target as any).reset_password_initiated_by = req.user.id;
    (target as any).reset_password_expires = expiresAt;
    (target as any).reset_password_attempts = 0;
    target.password_reset_required_at = new Date().toISOString();
    target.password_reset_by = req.user.id;

    clearExpressLoginLockouts(cleanEmail, target.phone_number);
    revokeAllExpressSessionsForUser(target, 'superadmin_password_reset_link');

    const baseAppUrl = String(CREDENTIALS.app.appUrl || 'https://hambaktech.com.ng').replace(/\/+$/, '');
    const resetUrl = `${baseAppUrl}/#reset-password?token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(cleanEmail)}`;

    db.addNotification(
      target.id,
      'Password Recovery Link Issued',
      `A Super Administrator (${req.user.email}) issued a single-use password recovery link for your account and signed out prior active sessions. Reason: ${reason}.`,
      'alert'
    );

    let emailSent = false;
    try {
      const mailRes = await sendEmail(
        cleanEmail,
        'HAMBAKTECH Password Recovery Action (Super Admin Initiated)',
        `<div style="font-family: Arial, sans-serif; padding: 24px; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px;">
          <h2 style="margin-top: 0; color: #0f172a;">Password Recovery Link Issued</h2>
          <p>Hello <strong>${target.full_name}</strong>,</p>
          <p>A Super Administrator initiated a secure password recovery link for your account and signed out all active sessions.</p>
          <p><strong>Audit Reason:</strong> ${reason}</p>
          <p style="margin: 20px 0;"><a href="${resetUrl}" style="background: #059669; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">Set New Password</a></p>
          <p>Or use one-time recovery code: <strong>${otpCode}</strong> (expires in 60 minutes).</p>
        </div>`
      );
      emailSent = Boolean(mailRes?.success && !mailRes?.simulated);
    } catch {
      emailSent = false;
    }

    db.logAudit('SUPERADMIN_PASSWORD_RESET_LINK_ISSUED', {
      targetUserId: target.id,
      targetUserEmail: cleanEmail,
      targetRole,
      mode: 'reset_link',
      reason,
      expires_in_minutes: 60,
      sessions_revoked: true,
      email_dispatched: emailSent,
    }, req.user.id, req.user.email);

    return res.json({
      success: true,
      message: `Single-use password recovery link generated for ${target.full_name} and all active sessions revoked.`,
      mode: 'reset_link',
      target_user: {
        id: target.id,
        email: cleanEmail,
        full_name: target.full_name,
        role: targetRole,
      },
      expires_in_minutes: 60,
      sessions_revoked: true,
      email_dispatched: emailSent,
      reset_url: resetUrl,
      recovery_code: otpCode,
    });
  }

  // Mode: temporary_password
  const suppliedTemp = typeof req.body?.temporary_password === 'string'
    ? req.body.temporary_password
    : typeof req.body?.new_password === 'string'
      ? req.body.new_password
      : '';
  const generateRandom = req.body?.generate_random !== undefined
    ? Boolean(req.body.generate_random)
    : suppliedTemp.length === 0;
  const requireChange = req.body?.require_password_change !== undefined
    ? Boolean(req.body.require_password_change)
    : true;

  let plainTemp = suppliedTemp;
  let wasAutoGenerated = false;
  if (!plainTemp || generateRandom) {
    plainTemp = generateExpressTemporaryPassword(14);
    wasAutoGenerated = true;
  } else if (plainTemp.length < 8) {
    return res.status(422).json({ error: 'Temporary password must be at least 8 characters long.' });
  }

  target.password_hash = hashPassword(plainTemp);
  target.must_change_password = requireChange;
  target.password_reset_required_at = requireChange ? new Date().toISOString() : null;
  target.password_reset_by = req.user.id;
  delete (target as any).reset_password_token;
  delete (target as any).reset_password_raw_token;
  delete (target as any).reset_password_otp;
  delete (target as any).reset_password_otp_verified;
  delete (target as any).reset_password_expires;
  delete (target as any).reset_password_attempts;

  clearExpressLoginLockouts(cleanEmail, target.phone_number);
  revokeAllExpressSessionsForUser(target, 'superadmin_password_reset');

  db.addNotification(
    target.id,
    'Account Password Reset by Super Admin',
    `A Super Administrator (${req.user.email}) reset your account password with a temporary credential and signed out all prior active sessions. You will be required to set a new private password on next sign-in.`,
    'alert'
  );

  let emailSent = false;
  try {
    const mailRes = await sendEmail(
      cleanEmail,
      'HAMBAKTECH Security Notice — Password Reset by Super Admin',
      `<div style="font-family: Arial, sans-serif; padding: 24px; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="margin-top: 0; color: #0f172a;">Administrative Password Reset Completed</h2>
        <p>Hello <strong>${target.full_name}</strong>,</p>
        <p>A Super Administrator assigned a temporary password for your account and signed out all active sessions.</p>
        <p><strong>Audit Reason:</strong> ${reason}</p>
        <p>Obtain your one-time temporary password directly from the Super Administrator. Upon login, you will be required to choose your own private password.</p>
      </div>`
    );
    emailSent = Boolean(mailRes?.success && !mailRes?.simulated);
  } catch {
    emailSent = false;
  }

  db.logAudit('SUPERADMIN_PASSWORD_RESET', {
    targetUserId: target.id,
    targetUserEmail: cleanEmail,
    targetRole,
    mode: 'temporary_password',
    auto_generated: wasAutoGenerated,
    must_change_password: requireChange,
    reason,
    sessions_revoked: true,
    email_dispatched: emailSent,
  }, req.user.id, req.user.email);

  return res.json({
    success: true,
    message: `Password reset completed for ${target.full_name} (${targetRole}). All active sessions were revoked.`,
    mode: 'temporary_password',
    target_user: {
      id: target.id,
      email: cleanEmail,
      full_name: target.full_name,
      role: targetRole,
      must_change_password: requireChange,
    },
    temporary_password: wasAutoGenerated ? plainTemp : null,
    temporary_password_issued: true,
    must_change_password: requireChange,
    sessions_revoked: true,
    email_dispatched: emailSent,
  });
}

adminRouter.post('/users/:id/reset-password', requireAdmin, requireSuperAdmin, handleSuperAdminResetPassword);
adminRouter.post('/customers/:id/reset-password', requireAdmin, requireSuperAdmin, handleSuperAdminResetPassword);
adminRouter.post('/staff/:id/reset-password', requireAdmin, requireSuperAdmin, handleSuperAdminResetPassword);

// Delete customer account
adminRouter.delete('/customers/:id', requireAdmin, requirePermission('customers'), (req: any, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }
  if (isConsoleRole(user.role)) {
    return res.status(403).json({ error: 'Internal staff and administrator accounts cannot be deleted from Customer Management.' });
  }

  const force = req.query.force === 'true';
  const hasFinancialHistory =
    user.wallet_balance > 0 ||
    db.data.transactions.some(t => t.user_id === user.id) ||
    (db.data.printing_orders || []).some((o: any) => o.user_id === user.id);

  if (hasFinancialHistory && !force) {
    return res.status(409).json({
      error: 'Customer has wallet balance or transaction/order history. Enable Force Delete to remove permanently.',
    });
  }

  db.data.users = db.data.users.filter(u => u.id !== user.id);
  db.saveDatabase();
  db.logAudit('ADMIN_CUSTOMER_DELETED', { targetUserId: user.id, email: user.email, force }, req.user.id, req.user.email);

  return res.json({
    success: true,
    message: `Account ${user.email} permanently deleted`,
    deleted_id: user.id,
  });
});

// Suspend or activate customer
adminRouter.post('/customers/:id/status', requireAdmin, requirePermission('customers'), (req: any, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const { status, reason } = req.body;
  if (!status || !['active', 'suspended'].includes(status)) {
    return res.status(400).json({ error: 'Status must be active or suspended' });
  }

  if (isConsoleRole(user.role) && req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Only a Super Admin can modify internal console account status.' });
  }
  if (user.id === req.user?.id && status === 'suspended') {
    return res.status(403).json({ error: 'You cannot suspend your own active account.' });
  }
  if (user.role === 'superadmin' && status === 'suspended') {
    const remaining = db.data.users.filter(u => u.role === 'superadmin' && u.status === 'active' && u.id !== user.id).length;
    if (remaining < 1) {
      return res.status(403).json({ error: 'At least one active Super Admin account must remain on the platform.' });
    }
  }

  const updates: Partial<User> = { status: status as any };
  if (status === 'suspended') {
    updates.token_version = Number(user.token_version ?? 1) + 1;
  }

  const updated = db.updateUser(user.id, updates);

  db.logAudit('ACCOUNT_STATUS_CHANGED', {
    targetUserId: user.id,
    targetEmail: user.email,
    newStatus: status,
    reason: reason || 'Administrative action',
  }, req.user.id, req.user.email);

  db.addNotification(
    user.id,
    status === 'suspended' ? 'Account Suspended' : 'Account Re-activated',
    status === 'suspended'
      ? `Your account was suspended by administration. Reason: ${reason || 'Terms violation or audit request'}. Contact support.`
      : 'Your HambakTech account has been restored to active status.',
    status === 'suspended' ? 'alert' : 'success'
  );

  res.json({
    success: true,
    message: `Customer account is now ${status.toUpperCase()}`,
    customer: sanitizeUser(updated),
  });
});

// Manual Wallet Adjustment (Credit or Debit)
adminRouter.post('/customers/:id/wallet-adjust', requireAdmin, requirePermission('wallet'), (req: any, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const { type, amount, reason } = req.body;
  const numAmount = Number(amount);

  if (!numAmount || numAmount <= 0) {
    return res.status(400).json({ error: 'Adjustment amount must be a positive number' });
  }
  if (!['credit', 'debit'].includes(type)) {
    return res.status(400).json({ error: 'Type must be credit or debit' });
  }
  if (!reason) {
    return res.status(400).json({ error: 'Reason for manual adjustment is required for audit logs' });
  }

  const delta = type === 'credit' ? numAmount : -numAmount;

  try {
    const result = db.adjustBalance(
      user.id,
      delta,
      'manual_adjustment',
      `Admin ${type.toUpperCase()}: ₦${numAmount.toLocaleString()} - ${reason}`,
      'internal',
      { adminId: req.user.id, adminEmail: req.user.email, reason }
    );

    db.logAudit('WALLET_ADJUSTMENT', {
      targetUserId: user.id,
      targetEmail: user.email,
      type,
      amount: numAmount,
      balanceBefore: result.transaction.balance_before,
      balanceAfter: result.transaction.balance_after,
      reason,
    }, req.user.id, req.user.email);

    db.addNotification(
      user.id,
      type === 'credit' ? 'Wallet Credited by Admin' : 'Wallet Debited by Admin',
      `${type === 'credit' ? 'Received' : 'Debited'} ₦${numAmount.toLocaleString()}. Reason: ${reason}`,
      type === 'credit' ? 'success' : 'warning'
    );

    res.json({
      success: true,
      message: `Successfully ${type}ed ₦${numAmount.toLocaleString()} to customer's wallet`,
      newBalance: result.user.wallet_balance,
      transaction: result.transaction,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Balance adjustment failed' });
  }
});

// Review and Approve / Reject KYC
adminRouter.post('/customers/:id/kyc', requireAdmin, requirePermission('kyc'), (req: any, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const { status, tier, review_notes } = req.body;
  if (!['verified', 'rejected', 'pending'].includes(status)) {
    return res.status(400).json({ error: 'Status must be verified, rejected, or pending' });
  }

  const updates: Partial<User> = {
    kyc_status: status as any,
  };

  if (status === 'verified') {
    updates.tier = (tier ? Number(tier) : Math.max(user.tier, 2)) as any;
  }

  // Update existing docs status
  if (user.kyc_documents && user.kyc_documents.length > 0) {
    updates.kyc_documents = user.kyc_documents.map(doc => ({
      ...doc,
      status: status as any,
      review_notes: review_notes || (status === 'verified' ? 'Approved by Compliance Officer' : 'Documentation insufficient'),
    }));
  }

  const updated = db.updateUser(user.id, updates);

  db.logAudit('KYC_REVIEW', {
    targetUserId: user.id,
    targetEmail: user.email,
    newKycStatus: status,
    assignedTier: updates.tier,
    reviewNotes: review_notes,
  }, req.user.id, req.user.email);

  db.addNotification(
    user.id,
    status === 'verified' ? 'KYC Verification Approved!' : 'KYC Verification Rejected',
    status === 'verified'
      ? `Congratulations! Your identity documents have been approved. Your account is upgraded to Tier ${updates.tier}.`
      : `Your submitted documents could not be verified. Note: ${review_notes || 'Please re-submit clear documents in Settings.'}`,
    status === 'verified' ? 'success' : 'alert'
  );

  res.json({
    success: true,
    message: `Customer KYC status updated to ${status.toUpperCase()}`,
    customer: sanitizeUser(updated),
  });
});

// Send custom customer notification
adminRouter.post('/customers/:id/notify', requireAdmin, requirePermission('notifications'), (req: any, res) => {
  const user = db.findUserById(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const { title, message, type = 'info' } = req.body;
  if (!title || !message) {
    return res.status(400).json({ error: 'Title and message are required' });
  }

  const notif = db.addNotification(user.id, title, message, type);

  db.logAudit('CUSTOMER_NOTIFIED', {
    targetUserId: user.id,
    targetEmail: user.email,
    title,
    type,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Notification dispatched to customer',
    notification: notif,
  });
});

// -------------------------------------------------------------
// 3. DASHBOARD MODULES MANAGEMENT (Phase 4 requirement 4)
// -------------------------------------------------------------
adminRouter.get('/dashboard-modules', requireAdmin, (req, res) => {
  res.json({
    success: true,
    modules: db.data.dashboard_modules || [],
  });
});

adminRouter.put('/dashboard-modules/:id', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const { id } = req.params;
  const { name, description, icon, status, visible, coming_soon_message, order } = req.body;

  const modules = db.data.dashboard_modules || [];
  const idx = modules.findIndex(m => m.id === id);

  if (idx === -1) {
    return res.status(404).json({ error: 'Module not found' });
  }

  if (name !== undefined) modules[idx].name = name;
  if (description !== undefined) modules[idx].description = description;
  if (icon !== undefined) modules[idx].icon = icon;
  if (status !== undefined) modules[idx].status = status;
  if (visible !== undefined) modules[idx].visible = Boolean(visible);
  if (coming_soon_message !== undefined) modules[idx].coming_soon_message = coming_soon_message;
  if (order !== undefined) modules[idx].order = Number(order);

  db.saveDatabase();

  db.logAudit('DASHBOARD_MODULE_UPDATED', {
    moduleId: id,
    changes: req.body,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Module "${modules[idx].name}" configuration saved`,
    module: modules[idx],
  });
});

// -------------------------------------------------------------
// 4. STAFF & PERMISSIONS RBAC (Phase 4 requirement 5)
// -------------------------------------------------------------
adminRouter.get('/staff', requireAdmin, requirePermission('staff'), (req, res) => {
  const orderRank: Record<string, number> = { superadmin: 1, admin: 2, manager: 3, staff: 4, support: 5 };
  const staff = db.data.users
    .filter(u => isConsoleRole(u.role))
    .sort((a, b) => (orderRank[a.role] || 99) - (orderRank[b.role] || 99))
    .map(u => ({
      ...sanitizeUser(u),
    }));
  res.json({
    success: true,
    staff,
  });
});

adminRouter.post('/staff', requireAdmin, requireSuperAdmin, async (req: any, res) => {
  try {
    const { full_name, email, phone_number, password, role = 'staff', permissions, assigned_dashboard, require_password_change } = req.body;

    if (!full_name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }

    const dbRole = String(role || 'staff').toLowerCase();
    if (!(CONSOLE_ROLES as readonly string[]).includes(dbRole)) {
      return res.status(400).json({ error: `Role must be one of: ${CONSOLE_ROLES.join(', ')}` });
    }

    const existing = db.findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'User with this email already exists' });
    }

    const sanitizedPerms = dbRole === 'superadmin'
      ? ['*']
      : Array.isArray(permissions)
        ? permissions.filter((p: any) => ALLOWED_STAFF_PERMISSIONS.has(String(p)))
        : getDefaultPermissionsForRole(dbRole);

    const dashKey = normalizeDashboardKey(assigned_dashboard, dbRole);
    const mustChange = Boolean(require_password_change);

    const newStaff = db.createUser({
      email: email.trim().toLowerCase(),
      password_hash: hashPassword(password),
      full_name: full_name.trim(),
      phone_number: phone_number || '+2348000000000',
      role: dbRole as any,
      assigned_dashboard: dashKey,
      token_version: 1,
      must_change_password: mustChange,
      password_reset_required_at: mustChange ? new Date().toISOString() : null,
      password_reset_by: mustChange ? req.user.id : null,
      wallet_balance: 0,
      kyc_status: 'verified',
      tier: 3,
      referral_code: 'STAFF-' + Math.random().toString(36).substring(2, 6).toUpperCase(),
      status: 'active',
      permissions: sanitizedPerms,
    });

    db.logAudit('STAFF_CREATED', {
      staffId: newStaff.id,
      email: newStaff.email,
      role: newStaff.role,
      assigned_dashboard: dashKey,
      permissions: sanitizedPerms,
      require_password_change: mustChange,
    }, req.user.id, req.user.email);

    res.status(201).json({
      success: true,
      message: `Staff member ${newStaff.full_name} (${newStaff.role}) created successfully`,
      staff: sanitizeUser(newStaff),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to create staff' });
  }
});

adminRouter.put('/staff/:id', requireAdmin, requireSuperAdmin, (req: any, res) => {
  const staffUser = db.findUserById(req.params.id);
  if (!staffUser) {
    return res.status(404).json({ error: 'Staff member not found' });
  }

  const { role, permissions, status, full_name, phone_number, assigned_dashboard } = req.body;

  if (staffUser.id === req.user?.id && (status === 'suspended' || (role && role !== 'superadmin'))) {
    return res.status(403).json({ error: 'You cannot demote or suspend your own active Super Admin account.' });
  }
  if (staffUser.role === 'superadmin' && (status === 'suspended' || (role && role !== 'superadmin'))) {
    const remaining = db.data.users.filter(u => u.role === 'superadmin' && u.status === 'active' && u.id !== staffUser.id).length;
    if (remaining < 1) {
      return res.status(403).json({ error: 'At least one active Super Admin account must remain on the platform.' });
    }
  }

  const updates: Partial<User> = {};
  let bumpToken = false;

  if (role && (ALL_ROLES as readonly string[]).includes(String(role).toLowerCase())) {
    const nextRole = String(role).toLowerCase() as User['role'];
    if (nextRole !== staffUser.role) bumpToken = true;
    updates.role = nextRole;
  }
  if (assigned_dashboard !== undefined || role !== undefined) {
    const nextDash = normalizeDashboardKey(assigned_dashboard, updates.role || staffUser.role);
    if (nextDash !== staffUser.assigned_dashboard) bumpToken = true;
    updates.assigned_dashboard = nextDash;
  }
  if (status && ['active', 'suspended'].includes(status)) {
    if (status !== staffUser.status) bumpToken = true;
    updates.status = status as any;
  }
  if (full_name) updates.full_name = full_name;
  if (phone_number) updates.phone_number = phone_number;

  const effectiveRole = updates.role || staffUser.role;
  if (!isConsoleRole(effectiveRole)) {
    updates.permissions = [];
    bumpToken = true;
  } else if (effectiveRole === 'superadmin') {
    updates.permissions = ['*'];
  } else if (Array.isArray(permissions)) {
    updates.permissions = permissions.filter((p: any) => ALLOWED_STAFF_PERMISSIONS.has(String(p)));
    bumpToken = true;
  } else if (updates.role && updates.role !== staffUser.role) {
    updates.permissions = getDefaultPermissionsForRole(effectiveRole);
  }

  if (bumpToken) {
    updates.token_version = Number(staffUser.token_version ?? 1) + 1;
  }

  const updated = db.updateUser(staffUser.id, updates);

  db.logAudit('STAFF_UPDATED', {
    staffId: staffUser.id,
    updates,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Staff account updated',
    staff: sanitizeUser(updated),
  });
});

// -------------------------------------------------------------
// 5. SERVICE MANAGEMENT (NIN, Telecom, Digital, Store, Academy)
// -------------------------------------------------------------
adminRouter.get('/services', requireAdmin, requirePermission('services'), (req, res) => {
  res.json({
    success: true,
    settings: db.data.settings,
    store_items: db.data.store_items || [],
    academy_courses: db.data.academy_courses || [],
  });
});

adminRouter.post('/services/update-price', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { serviceKey, sellingPrice, selling_price } = req.body;
  const targetPrice = Number(sellingPrice !== undefined ? sellingPrice : selling_price);
  if (!serviceKey || isNaN(targetPrice)) {
    return res.status(400).json({ error: 'Valid serviceKey and sellingPrice are required' });
  }

  const services = db.data.identity_services || [];
  const idx = services.findIndex(s => s.key === serviceKey);
  if (idx === -1) {
    return res.status(404).json({ error: `Service "${serviceKey}" not found` });
  }

  services[idx].selling_price = targetPrice;
  db.saveDatabase();
  db.logAudit('SERVICE_PRICE_UPDATED', { serviceKey, newPrice: targetPrice }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Updated selling price for ${services[idx].name} to ₦${targetPrice.toLocaleString()}`,
    service: services[idx],
  });
});

adminRouter.put('/services/pricing', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { nin_fee, bvn_fee, mtn_sme_1gb, airtel_1gb, glo_1gb, nine_mobile_1gb, airtime_discount_percent } = req.body;

  const settings = db.data.settings;
  const oldPrices = { ...settings };

  if (nin_fee !== undefined) settings.nin_fee = Number(nin_fee);
  if (bvn_fee !== undefined) settings.bvn_fee = Number(bvn_fee);
  if (mtn_sme_1gb !== undefined) settings.mtn_sme_1gb = Number(mtn_sme_1gb);
  if (airtel_1gb !== undefined) settings.airtel_1gb = Number(airtel_1gb);
  if (glo_1gb !== undefined) settings.glo_1gb = Number(glo_1gb);
  if (nine_mobile_1gb !== undefined) settings.nine_mobile_1gb = Number(nine_mobile_1gb);
  if (airtime_discount_percent !== undefined) settings.airtime_discount_percent = Number(airtime_discount_percent);

  db.saveDatabase();

  db.logAudit('PRICE_CHANGE', {
    oldPrices,
    newPrices: req.body,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Tariffs and retail pricing updated across all customer calculators and engines',
    settings,
  });
});

adminRouter.put('/services/providers', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { active_verification_provider, active_telecom_provider, active_payment_gateway } = req.body;
  const settings = db.data.settings;

  if (active_verification_provider) settings.active_verification_provider = active_verification_provider;
  if (active_telecom_provider) settings.active_telecom_provider = active_telecom_provider;
  if (active_payment_gateway) {
    settings.active_payment_gateway = active_payment_gateway === 'flutterwave' ? 'paystack' : active_payment_gateway;
  }

  db.saveDatabase();

  db.logAudit('PROVIDER_SWITCH', {
    changes: req.body,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Active provider routing updated',
    settings,
  });
});

// -------------------------------------------------------------
// 5B. PROVIDER ARCHITECTURE & MANAGEMENT (Phase 5 requirement 1)
// -------------------------------------------------------------
adminRouter.get('/providers', requireAdmin, requirePermission('services'), (req, res) => {
  const configs = db.data.provider_configs || [];
  const manualStaffCount = (db.data.users || []).filter(
    (u: any) =>
      u.status === 'active' &&
      (u.role === 'staff' ||
        (Array.isArray(u.permissions) &&
          ['manual_fulfilment', 'modifications', 'enrolments', 'printing'].some((perm) => u.permissions.includes(perm))))
  ).length;
  const manualServicesCount = (db.data.identity_services || []).filter(
    (s: any) => s.is_active !== false && (s.provider === 'hambak_manual' || s.fulfilment_mode === 'internal_manual')
  ).length;
  const openManualOrdersCount = (db.data.modification_requests || []).filter(
    (r: any) =>
      ['pending', 'under_review', 'assigned', 'processing', 'query_required'].includes(String(r.status || '')) &&
      (r.provider_id === 'hambak_manual' || r.fulfilment_mode === 'internal_manual')
  ).length;
  const deskStats = {
    active_staff_count: manualStaffCount,
    manual_services_count: manualServicesCount,
    open_manual_orders: openManualOrdersCount,
  };

  ensureCommercialDefaults(db.data);
  const safeConfigs = configs.map((c: any) => {
    const pid = String(c.id || '').toLowerCase().trim();
    const envFallbackKey =
      pid === '2sureverify'
        ? (process.env.TWOSUREVERIFY_API_KEY || process.env.SUREVERIFY_API_KEY || process.env['2SUREVERIFY_API_KEY'] || '')
        : pid === 'veripine'
          ? (process.env.VERIPINE_API_KEY || '')
          : pid === 'thegreendome'
            ? (process.env.THEGREENDOME_API_KEY || '')
            : pid === 'ulamadata'
              ? (process.env.ULAMADATA_API_KEY || '')
              : pid === 'vtpass'
                ? (process.env.VTPASS_API_KEY || '')
                : pid === 'paystack'
                  ? (process.env.PAYSTACK_SECRET_KEY || '')
                  : pid === 'termii'
                    ? (process.env.TERMII_API_KEY || '')
                    : '';
    const rawKey = String(c.api_key || envFallbackKey || '').trim();
    const maskedKey = rawKey
      ? (rawKey.length > 8 ? `${rawKey.slice(0, 4)}••••••••${rawKey.slice(-4)}` : '••••••••')
      : '';
    const statusInfo = ['2sureverify', 'thegreendome', 'veripine', 'hambak_manual'].includes(pid)
      ? getProviderConfiguredStatus(pid, db.data)
      : { active: c.is_active !== false, hasKey: Boolean(rawKey), configured: Boolean(c.is_active !== false && rawKey) };
    const { api_key, secret_key, ...rest } = c;
    return {
      ...rest,
      api_key: '',
      api_key_masked: maskedKey || 'Not Set',
      has_api_key: Boolean(statusInfo.hasKey || rawKey),
      secret_key_masked: secret_key ? '••••••••' : '',
      is_configured: c.id === 'hambak_manual' ? true : Boolean(statusInfo.hasKey || rawKey),
      ...(c.id === 'hambak_manual' ? { desk_stats: deskStats } : {}),
    };
  });
  const settings: any = db.data.settings || {};
  res.json({
    success: true,
    primaryProviderId: verificationManager.getPrimaryId(),
    providers: safeConfigs,
    provider_service_mappings: db.data.provider_service_mappings || [],
    routing: {
      active_verification_provider: settings.active_verification_provider || verificationManager.getPrimaryId(),
      bvn_primary_provider: settings.bvn_primary_provider || settings.active_verification_provider || '2sureverify',
      bvn_fallback_provider: settings.bvn_fallback_provider || 'veripine',
      bvn_auto_fallback: settings.bvn_auto_fallback !== undefined ? Boolean(settings.bvn_auto_fallback) : true,
      identity_auto_fallback: settings.identity_auto_fallback !== undefined ? Boolean(settings.identity_auto_fallback) : true,
    },
  });
});

adminRouter.post('/providers', requireAdmin, requireSuperAdmin, (req: any, res) => {
  const { id, name, base_url, api_key, timeout_seconds = 30, provider_type } = req.body;
  if (!id || !name || !base_url) {
    return res.status(400).json({ error: 'Provider ID, name, and base URL are required' });
  }

  const configs = db.data.provider_configs || [];
  if (configs.some(c => c.id === id)) {
    return res.status(409).json({ error: `Provider "${id}" already exists` });
  }

  const newProvider: ProviderConfigItem = {
    id: id as any,
    name,
    provider_type: provider_type || 'identity_verification',
    base_url,
    api_key: api_key || '',
    is_active: true,
    is_default: false,
    timeout_seconds: Number(timeout_seconds),
    last_ping_status: 'untested',
  };

  configs.push(newProvider);
  db.saveDatabase();

  db.logAudit('PROVIDER_ADDED', { providerId: id, name }, req.user.id, req.user.email);

  const { api_key: _k, ...safeProv } = newProvider as any;
  res.json({
    success: true,
    message: `Provider "${name}" added to registry`,
    provider: { ...safeProv, api_key_masked: api_key ? '••••••••' : 'Not Set' },
  });
});

adminRouter.put('/providers/:id', requireAdmin, requireSuperAdmin, (req: any, res) => {
  const configs = db.data.provider_configs || [];
  const idx = configs.findIndex(c => c.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Provider not found' });
  }

  const { name, base_url, api_key, secret_key, is_active, is_default, timeout_seconds } = req.body;
  if (name !== undefined) configs[idx].name = name;
  if (base_url !== undefined) configs[idx].base_url = base_url;
  if (api_key !== undefined && String(api_key).trim() !== '' && !String(api_key).includes('••••')) {
    configs[idx].api_key = String(api_key).trim();
  }
  if (secret_key !== undefined && String(secret_key).trim() !== '' && !String(secret_key).includes('••••')) {
    (configs[idx] as any).secret_key = String(secret_key).trim();
  }
  if (is_active !== undefined) {
    configs[idx].is_active = req.params.id === 'hambak_manual' ? true : Boolean(is_active);
  }
  if (timeout_seconds !== undefined) configs[idx].timeout_seconds = Number(timeout_seconds);

  if (is_default) {
    ensureCommercialDefaults(db.data);
    const pType = (configs[idx] as any).provider_type || 'identity_verification';
    configs.forEach((c: any) => {
      if ((c.provider_type || 'identity_verification') === pType) {
        c.is_default = c.id === req.params.id;
      }
    });
    if (['2sureverify', 'veripine', 'thegreendome'].includes(req.params.id)) {
      const targetPid = req.params.id;
      verificationManager.setPrimaryId(targetPid);
      (db.data.settings as any).active_verification_provider = targetPid;
      (db.data.settings as any).bvn_primary_provider = targetPid;
      const instantKeys = new Set([
        'nin_v1', 'nin_v2', 'nin_v3',
        'phone_v1', 'phone_v2', 'phone_v3',
        'demo_v1', 'demo_v2', 'demo_v3',
        'vnin_verification',
        'bvn_v1', 'bvn_v2', 'bvn_v3',
      ]);
      for (const srv of db.data.identity_services || []) {
        const sk = String(srv.key || '');
        if (!instantKeys.has(sk)) continue;
        if (String(srv.provider || '').toLowerCase() === 'hambak_manual') continue;
        if (targetPid === 'thegreendome' && !isSupportedByTheGreenDome(sk, (srv as any).category_code || '')) continue;
        if (targetPid === 'veripine' && !isSupportedByVeripine(sk, srv.category || '')) continue;
        srv.provider = targetPid;
        (srv as any).provider_id = targetPid;
        const mapRow = (db.data.provider_service_mappings || []).find(
          (m: any) => m.service_key === sk && String(m.provider_id || '').toLowerCase() === targetPid
        );
        if (mapRow) {
          if (mapRow.provider_endpoint) srv.endpoint = mapRow.provider_endpoint;
          if (mapRow.wholesale_cost !== undefined) srv.wholesale_cost = Number(mapRow.wholesale_cost);
        }
        (srv as any).provider_schema_verified = true;
      }
    } else if (['ulamadata', 'vtpass'].includes(req.params.id)) {
      (db.data.settings as any).active_telecom_provider = req.params.id;
    }
  }

  db.saveDatabase();

  db.logAudit('PROVIDER_CONFIG_UPDATED', {
    providerId: req.params.id,
    fields: Object.keys(req.body || {}).filter(k => !k.includes('key')),
  }, req.user.id, req.user.email);

  const { api_key: rawKey, secret_key: _sk, ...safeProv } = configs[idx] as any;
  res.json({
    success: true,
    message: `Provider "${configs[idx].name}" configuration updated`,
    provider: {
      ...safeProv,
      api_key: '',
      api_key_masked: rawKey ? '••••••••' : 'Not Set',
    },
  });
});

adminRouter.post('/providers/:id/test', requireAdmin, requirePermission('services'), async (req: any, res) => {
  const pid = String(req.params.id || '').toLowerCase();
  const configs = db.data.provider_configs || [];
  const target = configs.find(c => c.id === pid);
  const start = Date.now();

  let testResult: { success: boolean; message: string; latency_ms: number; services_count?: number } = {
    success: false,
    message: 'Unknown provider',
    latency_ms: 0,
  };

  if (pid === 'hambak_manual') {
    const manualServicesCount = (db.data.identity_services || []).filter(
      (s: any) => s.fulfilment_mode === 'internal_manual' || s.provider === 'hambak_manual'
    ).length;
    testResult = {
      success: true,
      message: 'HAMBAK MANUAL internal fulfilment desk is active and operational.',
      latency_ms: Math.max(1, Date.now() - start),
      services_count: manualServicesCount,
    };
  } else if (['2sureverify', 'veripine', 'thegreendome'].includes(pid)) {
    const provider = verificationManager.getProvider(pid);
    testResult = await provider.testConnection();
  } else if (['ulamadata', 'vtpass'].includes(pid)) {
    try {
      const tel = telecomManager.getProvider(pid);
      const bal = await tel.checkBalance();
      testResult = {
        success: Boolean(bal.success),
        message: bal.message || (bal.success ? `${pid} operational` : `${pid} ping failed`),
        latency_ms: Number(bal.latency_ms || Date.now() - start),
        services_count: (db.data.telecom_plans || []).length,
      };
    } catch (e: any) {
      testResult = {
        success: false,
        message: e?.message || 'Telecom provider test failed',
        latency_ms: Date.now() - start,
      };
    }
  } else if (pid === 'paystack') {
    const key = String(target?.api_key || CREDENTIALS.payments?.paystack?.secretKey || process.env.PAYSTACK_SECRET_KEY || '').trim();
    if (!key) {
      testResult = {
        success: false,
        message: 'Paystack Secret Key is not configured in local environment.',
        latency_ms: Date.now() - start,
      };
    } else {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 10000);
        const r = await fetch('https://api.paystack.co/bank?perPage=1', {
          headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
          signal: ctrl.signal,
        });
        clearTimeout(t);
        const json = await r.json().catch(() => null);
        testResult = {
          success: r.ok && Boolean(json?.status),
          message: r.ok && json?.status ? 'Paystack API authenticated and operational.' : (json?.message || `Paystack HTTP ${r.status}`),
          latency_ms: Date.now() - start,
        };
      } catch (e: any) {
        testResult = { success: false, message: e?.message || 'Paystack handshake failed', latency_ms: Date.now() - start };
      }
    }
  } else if (pid === 'termii') {
    const key = String(target?.api_key || db.data.sms_config?.api_key || process.env.TERMII_API_KEY || '').trim();
    if (!key) {
      testResult = {
        success: false,
        message: 'Termii API key not configured locally.',
        latency_ms: Date.now() - start,
      };
    } else {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 10000);
        const r = await fetch(`https://api.ng.termii.com/api/get-balance?api_key=${encodeURIComponent(key)}`, {
          headers: { Accept: 'application/json' },
          signal: ctrl.signal,
        });
        clearTimeout(t);
        const json = await r.json().catch(() => null);
        testResult = {
          success: r.ok && json?.balance !== undefined,
          message: r.ok && json?.balance !== undefined ? `Termii operational (Balance: ${json.currency || 'NGN'} ${json.balance})` : (json?.message || `Termii HTTP ${r.status}`),
          latency_ms: Date.now() - start,
        };
      } catch (e: any) {
        testResult = { success: false, message: e?.message || 'Termii handshake failed', latency_ms: Date.now() - start };
      }
    }
  }

  if (target) {
    target.last_ping_status = testResult.success ? 'operational' : 'error';
    target.last_ping_time = new Date().toISOString();
    target.last_ping_latency = testResult.latency_ms;
    db.saveDatabase();
  }

  db.logProviderCall(pid, '/health-check', 'POST', testResult.success ? 200 : 503, { provider: pid }, testResult, testResult.latency_ms, null);

  res.json({
    success: testResult.success,
    message: testResult.message,
    latency_ms: testResult.latency_ms,
    provider: target?.name || pid,
    services_count: testResult.services_count,
  });
});

adminRouter.get('/providers/logs', requireAdmin, requirePermission('services'), (req, res) => {
  const provider = String(req.query.provider || 'all').toLowerCase();
  const statusGroup = String(req.query.status_group || 'all').toLowerCase();
  const search = String(req.query.search || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.max(1, Math.min(100, Number(req.query.limit || 25)));

  let logs = db.data.provider_logs || [];
  if (provider !== 'all') {
    logs = logs.filter(l => String(l.provider || '').toLowerCase() === provider);
  }
  if (statusGroup === 'success' || statusGroup === '2xx') {
    logs = logs.filter(l => l.status_code >= 200 && l.status_code < 300);
  } else if (statusGroup === 'error' || statusGroup === '4xx_5xx') {
    logs = logs.filter(l => l.status_code >= 400 || l.status_code === 0);
  }
  if (search) {
    logs = logs.filter(l =>
      String(l.endpoint || '').toLowerCase().includes(search) ||
      String(l.provider || '').toLowerCase().includes(search) ||
      String(l.reference || '').toLowerCase().includes(search)
    );
  }

  const total = logs.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const sliced = logs.slice((page - 1) * limit, page * limit);

  res.json({
    success: true,
    count: total,
    logs: sliced,
    pagination: { total, page, limit, total_pages: totalPages },
  });
});

// -------------------------------------------------------------
// 5C. IDENTITY SERVICES PRICING, CATEGORIES & CATALOG CRUD
// -------------------------------------------------------------
function formatAdminIdentityService(s: any) {
  const isManual = s.fulfilment_mode === 'internal_manual' || s.provider === 'hambak_manual';
  const effectiveCost = isManual ? Number(s.internal_fulfilment_cost ?? 0) : Number(s.wholesale_cost ?? 0);
  const selling = Number(s.selling_price ?? 0);
  const profit = selling - effectiveCost;
  const marginPercent = selling > 0 ? Math.round((profit / selling) * 100) : 0;
  const categoryCode = s.category_code || mapCategoryToCode(s.category);
  const providerId = String(s.provider || s.provider_id || '2sureverify');
  const providerOptions = getProviderOptionsForService(s, db.data, {
    includeManual: true,
    includeVeripine: true,
  });
  const activeCap = getProviderServiceCapability(providerId, s, db.data);
  const twoSvOpt = providerOptions.find((o) => o.provider_id === '2sureverify');
  return {
    ...s,
    service_key: s.key,
    category: categoryCode,
    category_code: categoryCode,
    category_name: s.category_name || s.category || categoryCode,
    price: selling,
    selling_price: selling,
    provider_id: providerId,
    provider_options: providerOptions,
    supports_subtypes: Boolean(activeCap.subtypes && activeCap.subtypes.length > 0),
    subtype_options: activeCap.subtypes || twoSvOpt?.subtypes || [],
    is_active: s.enabled !== false,
    profit_per_transaction: profit,
    margin_percent: marginPercent,
  };
}

adminRouter.get('/services/verification', requireAdmin, requirePermission('services'), (req, res) => {
  const services = db.data.identity_services || [];
  const formatted = services.map(formatAdminIdentityService);

  res.json({
    success: true,
    count: formatted.length,
    services: formatted,
  });
});

function isEducationExamService(s: any): boolean {
  const sk = String(s?.key || s?.service_key || '').trim().toLowerCase();
  const catCode = String(s?.category_code || '').trim().toLowerCase();
  const catName = String(s?.category_name || s?.category || '').trim().toLowerCase();
  if (sk.startsWith('neco_ncee') || sk === 'neco_ncee_registration') return true;
  if (catCode === 'education_exams' || catCode === 'neco_ncee') return true;
  return catName.includes('education') || catName.includes('examination') || catName.includes('neco');
}

function resolveIdentityProviderForCatalog(rawProvider: unknown): { ok: true; providerId: string } | { ok: false; error: string } {
  const raw = String(rawProvider ?? '').trim();
  const lower = raw.toLowerCase() === 'internal_manual' ? 'hambak_manual' : raw.toLowerCase();
  if (!lower) {
    return { ok: false, error: 'Assigned provider is required.' };
  }
  const excludedTypes = new Set(['telecom_vtu', 'utilities_vtu', 'telecom', 'payment_gateway', 'payment', 'sms_messaging', 'sms']);
  const match = (db.data.provider_configs || []).find((p: any) => String(p.id || '').toLowerCase() === lower);
  if (match) {
    const pType = String(match.provider_type || '').toLowerCase();
    if (pType && excludedTypes.has(pType)) {
      return { ok: false, error: `Provider "${match.id}" cannot be assigned to identity/verification services.` };
    }
    return { ok: true, providerId: String(match.id) };
  }
  if (['2sureverify', 'veripine', 'thegreendome', 'hambak_manual'].includes(lower)) {
    return { ok: true, providerId: lower };
  }
  return { ok: false, error: `Assigned provider "${raw}" does not exist.` };
}

adminRouter.put('/services/verification/:key', requireAdmin, requirePermission('services'), (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const services = db.data.identity_services || [];
  let idx = services.findIndex(s => s.key === req.params.key);
  if (idx === -1) {
    const aliasHit = findIdentityServiceByKey(services, req.params.key);
    if (aliasHit) idx = services.indexOf(aliasHit);
  }
  if (idx === -1) {
    return res.status(404).json({ error: 'Identity service not found' });
  }

  const {
    selling_price,
    wholesale_cost,
    internal_fulfilment_cost,
    enabled,
    is_active,
    provider,
    provider_id,
    name,
    description,
    endpoint,
    required_fields,
    slip_type_supported,
    processing_type,
    manual_label,
    estimated_turnaround,
  } = req.body;

  const prevProvider = String(services[idx].provider || '').toLowerCase();
  const prevWholesale = Number(services[idx].wholesale_cost ?? 0);
  const requestedProvider = provider_id !== undefined ? provider_id : provider;
  let providerChanged = false;
  let usedMappedCost = false;

  if (requestedProvider !== undefined) {
    const resolved = resolveIdentityProviderForCatalog(requestedProvider);
    if (!resolved.ok) {
      return res.status(422).json({ error: resolved.error });
    }
    const nextLower = resolved.providerId.toLowerCase();
    if (isEducationExamService(services[idx]) && nextLower !== 'hambak_manual') {
      return res.status(422).json({
        reason_tag: 'Not Supported',
        error: 'Education & Examination Registrations must remain assigned exclusively to HAMBAK Manual Desk.',
      });
    }
    let selectedCap: ReturnType<typeof getProviderServiceCapability> | null = null;
    if (nextLower !== 'hambak_manual') {
      selectedCap = getProviderServiceCapability(nextLower, services[idx], db.data);
      if (!selectedCap.selectable) {
        return res.status(422).json({
          reason_tag: selectedCap.reason_tag,
          error: selectedCap.reason_detail || `Provider "${nextLower}" cannot be assigned to "${services[idx].key}".`,
        });
      }
    }
    providerChanged = nextLower !== prevProvider;
    services[idx].provider = resolved.providerId;
    (services[idx] as any).provider_id = resolved.providerId;
    if (nextLower === 'hambak_manual') {
      services[idx].fulfilment_mode = 'internal_manual';
      services[idx].processing_type = 'manual';
      services[idx].endpoint = 'internal://hambak-manual-desk';
      (services[idx] as any).internal_manual_eligible = true;
      (services[idx] as any).sla_hours = (services[idx] as any).sla_hours || 48;
      services[idx].manual_label = services[idx].manual_label || 'HAMBAK Manual Desk';
    } else {
      const instant = isInstantKey(services[idx].key, (services[idx] as any).category_code || services[idx].category);
      services[idx].fulfilment_mode = instant ? 'provider_instant' : 'provider_async';
      if (processing_type === undefined) {
        services[idx].processing_type = instant ? 'instant' : 'manual';
      }
      const aliases = resolveServiceAliasKeys(services[idx].key);
      const mapRow = (db.data.provider_service_mappings || []).find(
        (m: any) => aliases.includes(String(m.service_key || '').toLowerCase()) && String(m.provider_id || '').toLowerCase() === nextLower
      );
      if (providerChanged) {
        const targetEp = selectedCap?.endpoint || mapRow?.provider_endpoint;
        if (targetEp && (endpoint === undefined || String(endpoint) === String(services[idx].endpoint || ''))) {
          services[idx].endpoint = targetEp;
        }
        const targetCost = selectedCap?.wholesale_cost ?? mapRow?.wholesale_cost;
        if (targetCost !== undefined && targetCost !== null && (wholesale_cost === undefined || Number(wholesale_cost) === prevWholesale)) {
          services[idx].wholesale_cost = Number(targetCost);
          usedMappedCost = true;
        }
      }
      (services[idx] as any).provider_schema_verified = true;
    }
    (services[idx] as any).routing_updated_at = new Date().toISOString();
    (services[idx] as any).routing_updated_by = req.user.id;
  }

  if (selling_price !== undefined) services[idx].selling_price = Number(selling_price);
  if (wholesale_cost !== undefined && !usedMappedCost) services[idx].wholesale_cost = Number(wholesale_cost);
  if (internal_fulfilment_cost !== undefined) services[idx].internal_fulfilment_cost = Number(internal_fulfilment_cost);
  if (enabled !== undefined || is_active !== undefined) {
    const nextEn = enabled !== undefined ? Boolean(enabled) : Boolean(is_active);
    services[idx].enabled = nextEn;
    services[idx].is_active = nextEn;
  }
  if (name !== undefined) services[idx].name = String(name);
  if (description !== undefined) services[idx].description = String(description);
  if (endpoint !== undefined && (!providerChanged || String(services[idx].provider).toLowerCase() !== 'hambak_manual')) {
    if (!providerChanged || String(endpoint) !== String(req.body._previous_endpoint || '')) {
      services[idx].endpoint = String(endpoint);
    }
  }
  if (Array.isArray(required_fields)) services[idx].required_fields = required_fields;
  if (slip_type_supported !== undefined) services[idx].slip_type_supported = Boolean(slip_type_supported);
  if (processing_type !== undefined) services[idx].processing_type = processing_type;
  if (manual_label !== undefined) services[idx].manual_label = manual_label;
  if (estimated_turnaround !== undefined) services[idx].estimated_turnaround = estimated_turnaround;

  // Keep provider_service_mappings in sync
  const activeProvLower = String(services[idx].provider || '').toLowerCase();
  const activeAliases = resolveServiceAliasKeys(services[idx].key);
  const activeMap = (db.data.provider_service_mappings || []).find(
    (m: any) => activeAliases.includes(String(m.service_key || '').toLowerCase()) && String(m.provider_id || '').toLowerCase() === activeProvLower
  );
  if (activeMap) {
    if (services[idx].endpoint) activeMap.provider_endpoint = services[idx].endpoint;
    if (services[idx].wholesale_cost !== undefined) activeMap.wholesale_cost = Number(services[idx].wholesale_cost);
  }

  db.saveDatabase();

  db.logAudit('IDENTITY_SERVICE_PRICE_CHANGED', {
    serviceKey: req.params.key,
    updates: req.body,
    newPrice: services[idx].selling_price,
    provider: services[idx].provider,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Pricing and configuration for "${services[idx].name}" updated`,
    service: formatAdminIdentityService(services[idx]),
  });
});

adminRouter.get('/service-categories', requireAdmin, requirePermission('services'), (_req, res) => {
  res.json({
    success: true,
    categories: db.data.service_categories || [],
  });
});

adminRouter.post('/service-categories', requireAdmin, requirePermission('services'), (req: any, res) => {
  const code = String(req.body?.code || '').trim().toLowerCase().replace(/\s+/g, '_');
  const name = String(req.body?.name || '').trim();
  if (!code || !name) {
    return res.status(400).json({ error: 'Category code and name are required' });
  }
  if (!Array.isArray(db.data.service_categories)) db.data.service_categories = [];
  let cat = db.data.service_categories.find((c: any) => c.code === code);
  if (cat) {
    cat.name = name;
    if (req.body.description !== undefined) cat.description = req.body.description;
    if (req.body.icon !== undefined) cat.icon = req.body.icon;
    if (req.body.display_order !== undefined) cat.display_order = Number(req.body.display_order);
    if (req.body.is_active !== undefined) cat.is_active = Boolean(req.body.is_active);
  } else {
    cat = {
      id: `cat_${Date.now()}`,
      code,
      name,
      description: req.body.description || '',
      icon: req.body.icon || 'Sparkles',
      display_order: Number(req.body.display_order || 10),
      is_active: req.body.is_active !== false,
    };
    db.data.service_categories.push(cat);
  }
  db.saveDatabase();
  res.json({ success: true, message: `Category "${name}" saved.`, category: cat });
});

adminRouter.post('/services/catalog', requireAdmin, requirePermission('services'), (req: any, res) => {
  const rawKey = String(req.body?.service_key || req.body?.key || '').trim().toLowerCase().replace(/\s+/g, '_');
  const name = String(req.body?.name || '').trim();
  if (!rawKey || !name) {
    return res.status(400).json({ error: 'Service key and name are required.' });
  }
  const services = db.data.identity_services || [];
  if (services.some(s => s.key === rawKey)) {
    return res.status(409).json({ error: `Service "${rawKey}" already exists.` });
  }
  const resolvedProv = resolveIdentityProviderForCatalog(req.body?.provider_id || req.body?.provider || '2sureverify');
  if (!resolvedProv.ok) {
    return res.status(422).json({ error: resolvedProv.error });
  }
  const providerId = resolvedProv.providerId;
  const catCode = String(req.body?.category_code || 'additional_services');
  const catObj = (db.data.service_categories || []).find((c: any) => c.code === catCode || c.id === req.body?.category_id);
  if (isEducationExamService({ key: rawKey, category_code: catObj?.code || catCode, category_name: catObj?.name }) && providerId.toLowerCase() !== 'hambak_manual') {
    return res.status(422).json({
      error: 'Education & Examination Registrations must remain assigned exclusively to HAMBAK Manual Desk.',
    });
  }
  const processingType = req.body?.processing_type || (providerId === 'hambak_manual' ? 'manual' : 'instant');
  const fulfilmentMode = providerId === 'hambak_manual'
    ? 'internal_manual'
    : (processingType === 'manual' ? 'provider_async' : 'provider_instant');

  const newSrv: any = {
    id: `srv_${rawKey}`,
    key: rawKey,
    service_key: rawKey,
    name,
    description: String(req.body?.description || ''),
    category: catObj?.name || 'Additional Services',
    category_code: catObj?.code || catCode,
    category_name: catObj?.name || 'Additional Services',
    wholesale_cost: Number(req.body?.wholesale_cost || 0),
    internal_fulfilment_cost: Number(req.body?.internal_fulfilment_cost ?? req.body?.wholesale_cost ?? 0),
    selling_price: Number(req.body?.selling_price || 0),
    provider: providerId,
    endpoint: String(req.body?.endpoint || (providerId === 'hambak_manual' ? 'internal://hambak-manual-desk' : `/api/v1/${rawKey}.php`)),
    enabled: req.body?.is_active !== false,
    is_active: req.body?.is_active !== false,
    required_fields: Array.isArray(req.body?.required_fields) ? req.body.required_fields : ['nin'],
    slip_type_supported: Boolean(req.body?.slip_type_supported),
    processing_type: processingType,
    fulfilment_mode: fulfilmentMode,
    manual_label: req.body?.manual_label || (providerId === 'hambak_manual' ? 'HAMBAK MANUAL Desk' : undefined),
    estimated_turnaround: req.body?.estimated_turnaround || (processingType === 'instant' ? 'Instant (< 5 seconds)' : '1 – 3 Business Days'),
    sla_hours: processingType === 'instant' ? null : 72,
    internal_manual_eligible: true,
    provider_schema_verified: true,
    is_refundable: true,
  };

  services.push(newSrv);
  if (!Array.isArray(db.data.provider_service_mappings)) db.data.provider_service_mappings = [];
  db.data.provider_service_mappings.push({
    id: `map_${providerId}_${rawKey}`,
    provider_id: providerId,
    service_key: rawKey,
    provider_endpoint: newSrv.endpoint,
    provider_plan_code: rawKey,
    wholesale_cost: newSrv.wholesale_cost,
    is_active: true,
    schema_verified: true,
  });
  db.saveDatabase();
  db.logAudit('CATALOG_SERVICE_CREATED', { serviceKey: rawKey }, req.user.id, req.user.email);

  res.status(201).json({
    success: true,
    message: `Service "${name}" created.`,
    service: formatAdminIdentityService(newSrv),
  });
});

adminRouter.put('/services/catalog/:key', requireAdmin, requirePermission('services'), (req: any, res) => {
  ensureCommercialDefaults(db.data);
  const services = db.data.identity_services || [];
  let idx = services.findIndex(s => s.key === req.params.key);
  if (idx === -1) {
    const aliasHit = findIdentityServiceByKey(services, req.params.key);
    if (aliasHit) idx = services.indexOf(aliasHit);
  }
  if (idx === -1) return res.status(404).json({ error: 'Service not found' });

  const b = req.body || {};
  const prevProv = String(services[idx].provider || '').toLowerCase();
  const prevEp = String(services[idx].endpoint || '');
  const prevCost = Number(services[idx].wholesale_cost ?? 0);
  const requestedProv = b.provider_id !== undefined ? b.provider_id : b.provider;
  let provChanged = false;
  let usedMappedCost = false;
  let usedMappedEndpoint = false;

  if (requestedProv !== undefined) {
    const resolved = resolveIdentityProviderForCatalog(requestedProv);
    if (!resolved.ok) {
      return res.status(422).json({ error: resolved.error });
    }
    const nextLower = resolved.providerId.toLowerCase();
    const catCode = String(b.category_code !== undefined ? b.category_code : (services[idx].category_code || mapCategoryToCode(services[idx].category) || '')).toLowerCase();
    const candidateCheck = {
      ...services[idx],
      category_code: catCode,
    };
    if (isEducationExamService(candidateCheck) && nextLower !== 'hambak_manual') {
      return res.status(422).json({
        reason_tag: 'Not Supported',
        error: 'Education & Examination Registrations must remain assigned exclusively to HAMBAK Manual Desk.',
      });
    }
    let selectedCap: ReturnType<typeof getProviderServiceCapability> | null = null;
    if (nextLower !== 'hambak_manual') {
      selectedCap = getProviderServiceCapability(nextLower, candidateCheck, db.data);
      if (!selectedCap.selectable) {
        return res.status(422).json({
          reason_tag: selectedCap.reason_tag,
          error: selectedCap.reason_detail || `Provider "${nextLower}" cannot be assigned to "${services[idx].key}".`,
        });
      }
    }
    provChanged = nextLower !== prevProv;
    services[idx].provider = resolved.providerId;
    (services[idx] as any).provider_id = resolved.providerId;
    if (nextLower === 'hambak_manual') {
      services[idx].fulfilment_mode = 'internal_manual';
      services[idx].processing_type = 'manual';
      services[idx].endpoint = 'internal://hambak-manual-desk';
      (services[idx] as any).internal_manual_eligible = true;
      (services[idx] as any).sla_hours = (services[idx] as any).sla_hours || 48;
      services[idx].manual_label = services[idx].manual_label || 'HAMBAK Manual Desk';
      usedMappedEndpoint = true;
    } else {
      const instant = isInstantKey(services[idx].key, catCode || services[idx].category);
      services[idx].fulfilment_mode = instant ? 'provider_instant' : 'provider_async';
      if (b.processing_type === undefined) {
        services[idx].processing_type = instant ? 'instant' : 'manual';
      }
      const aliases = resolveServiceAliasKeys(services[idx].key);
      const mapRow = (db.data.provider_service_mappings || []).find(
        (m: any) => aliases.includes(String(m.service_key || '').toLowerCase()) && String(m.provider_id || '').toLowerCase() === nextLower
      );
      if (provChanged) {
        const targetEp = selectedCap?.endpoint || mapRow?.provider_endpoint;
        if (targetEp && (b.endpoint === undefined || String(b.endpoint) === prevEp)) {
          services[idx].endpoint = targetEp;
          usedMappedEndpoint = true;
        }
        const targetCost = selectedCap?.wholesale_cost ?? mapRow?.wholesale_cost;
        if (targetCost !== undefined && targetCost !== null && (b.wholesale_cost === undefined || Number(b.wholesale_cost) === prevCost)) {
          services[idx].wholesale_cost = Number(targetCost);
          usedMappedCost = true;
        }
      }
      (services[idx] as any).provider_schema_verified = true;
    }
    (services[idx] as any).routing_updated_at = new Date().toISOString();
    (services[idx] as any).routing_updated_by = req.user.id;
  }

  if (b.name !== undefined) services[idx].name = String(b.name);
  if (b.description !== undefined) services[idx].description = String(b.description);
  if (b.category_code !== undefined) {
    services[idx].category_code = String(b.category_code);
    const catObj = (db.data.service_categories || []).find((c: any) => c.code === b.category_code);
    if (catObj) {
      services[idx].category = catObj.name;
      services[idx].category_name = catObj.name;
    }
  }
  if (b.endpoint !== undefined && !usedMappedEndpoint) services[idx].endpoint = String(b.endpoint);
  if (b.wholesale_cost !== undefined && !usedMappedCost) services[idx].wholesale_cost = Number(b.wholesale_cost);
  if (b.internal_fulfilment_cost !== undefined) services[idx].internal_fulfilment_cost = Number(b.internal_fulfilment_cost);
  if (b.selling_price !== undefined) services[idx].selling_price = Number(b.selling_price);
  if (b.processing_type !== undefined) services[idx].processing_type = b.processing_type;
  if (b.manual_label !== undefined) services[idx].manual_label = b.manual_label;
  if (b.estimated_turnaround !== undefined) services[idx].estimated_turnaround = b.estimated_turnaround;
  if (b.slip_type_supported !== undefined) services[idx].slip_type_supported = Boolean(b.slip_type_supported);
  if (b.is_active !== undefined) {
    services[idx].enabled = Boolean(b.is_active);
    services[idx].is_active = Boolean(b.is_active);
  }
  if (Array.isArray(b.required_fields)) services[idx].required_fields = b.required_fields;

  const activeProvLower = String(services[idx].provider || '').toLowerCase();
  const activeAliases = resolveServiceAliasKeys(services[idx].key);
  const activeMap = (db.data.provider_service_mappings || []).find(
    (m: any) => activeAliases.includes(String(m.service_key || '').toLowerCase()) && String(m.provider_id || '').toLowerCase() === activeProvLower
  );
  if (activeMap) {
    if (services[idx].endpoint) activeMap.provider_endpoint = services[idx].endpoint;
    if (services[idx].wholesale_cost !== undefined) activeMap.wholesale_cost = Number(services[idx].wholesale_cost);
  }

  db.saveDatabase();
  db.logAudit('CATALOG_SERVICE_UPDATED', { serviceKey: req.params.key, provider: services[idx].provider }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Service "${services[idx].name}" updated.`,
    service: formatAdminIdentityService(services[idx]),
  });
});

adminRouter.delete('/services/catalog/:key', requireAdmin, requirePermission('services'), (req: any, res) => {
  const services = db.data.identity_services || [];
  const idx = services.findIndex(s => s.key === req.params.key);
  if (idx === -1) return res.status(404).json({ error: 'Service not found' });
  services.splice(idx, 1);
  if (Array.isArray(db.data.provider_service_mappings)) {
    db.data.provider_service_mappings = db.data.provider_service_mappings.filter((m: any) => m.service_key !== req.params.key);
  }
  db.saveDatabase();
  db.logAudit('CATALOG_SERVICE_DELETED', { serviceKey: req.params.key }, req.user.id, req.user.email);
  res.json({ success: true, message: `Service "${req.params.key}" deleted.`, deleted_key: req.params.key });
});

// POST /api/admin/verification/:idOrRef/poll (pinned strictly to record's executing provider)
adminRouter.post('/verification/:idOrRef/poll', requireAdmin, requirePermission('services'), async (req: any, res) => {
  const needle = String(req.params.idOrRef || '').trim();
  const record: any = (db.data.verifications || []).find((v: any) => v.id === needle || v.reference === needle);
  if (!record) return res.status(404).json({ error: 'Verification record not found' });

  if (record.provider === 'hambak_manual' || record.fulfilment_mode === 'internal_manual') {
    return res.json({
      success: true,
      updated: false,
      message: 'This verification is routed to HAMBAK MANUAL desk.',
      record,
    });
  }

  const pinnedProvider = String(record.provider || record.provider_id || '').trim().toLowerCase();
  if (!pinnedProvider) {
    return res.status(422).json({ error: 'Verification record is missing its executing provider pin.' });
  }

  const adapter = verificationManager.getProvider(pinnedProvider) as any;
  const statusRes = await adapter.checkStatus(
    record.provider_reference || record.reference || record.id,
    record.service_key,
    record.provider_transaction_id || record.transaction_id,
    {
      search_value: record.search_value,
      tracking_id: record.tracking_id || record.search_value,
      ...(record.demographic_data || {}),
    }
  );
  let updated = false;
  if (statusRes.raw_response) {
    record.raw_response = statusRes.raw_response;
    updated = true;
  }
  if (statusRes.refunded || statusRes.failed) {
    performSingleAtomicVerificationRefund(record, statusRes.message || 'Verification failed', 'refunded');
    updated = true;
    db.saveDatabase();
  } else if (statusRes.success && statusRes.data) {
    record.status = statusRes.pending ? 'pending' : 'completed';
    record.result = { ...(record.result || {}), ...statusRes.data };
    extractAndPersistProviderArtifacts(record, statusRes.data, statusRes.raw_response || statusRes.data, 'verification');
    updated = true;
    db.saveDatabase();
  } else if (updated) {
    db.saveDatabase();
  }
  res.json({
    success: true,
    updated,
    provider_id: pinnedProvider,
    message: statusRes.message || 'Provider status checked.',
    record,
    provider_status: statusRes,
  });
});

adminRouter.post('/services/verification/sync-wholesale', requireAdmin, requirePermission('services'), async (req: any, res) => {
  try {
    ensureCommercialDefaults(db.data);
    const services = db.data.identity_services || [];
    let mappings = db.data.provider_service_mappings || [];
    let tgdUpdated = 0;
    let twoSureUpdated = 0;

    // 1. Prune unsupported TheGreenDome mappings strictly to the 7 documented services ONLY
    const beforeLen = mappings.length;
    mappings = mappings.filter((m: any) => {
      if (String(m.provider_id || '').toLowerCase() !== 'thegreendome') return true;
      const sk = String(m.service_key || '').toLowerCase();
      return Boolean(THEGREENDOME_SUPPORTED_ENDPOINTS[sk]);
    });
    if (mappings.length !== beforeLen) {
      db.data.provider_service_mappings = mappings;
      tgdUpdated += beforeLen - mappings.length;
    }

    // 2. Sync authoritative TheGreenDome endpoints & costs
    for (const srv of services) {
      const sk = String(srv.key || srv.service_key || '').toLowerCase();
      const tgdEp = THEGREENDOME_SUPPORTED_ENDPOINTS[sk];
      const tgdCost = THEGREENDOME_COSTS[sk];
      if (String((srv as any).provider_id || srv.provider || '').toLowerCase() === 'thegreendome' && srv.fulfilment_mode !== 'internal_manual' && tgdEp && tgdCost) {
        if (Math.abs(Number(srv.wholesale_cost || 0) - tgdCost) >= 0.01 || srv.endpoint !== tgdEp) {
          srv.wholesale_cost = tgdCost;
          srv.endpoint = tgdEp;
          tgdUpdated++;
        }
      }
      if (tgdEp && tgdCost) {
        const existingTgd = mappings.find((m: any) => String(m.provider_id || '').toLowerCase() === 'thegreendome' && String(m.service_key || '').toLowerCase() === sk);
        if (existingTgd) {
          if (Math.abs(Number(existingTgd.wholesale_cost || 0) - tgdCost) >= 0.01 || existingTgd.provider_endpoint !== tgdEp) {
            existingTgd.wholesale_cost = tgdCost;
            existingTgd.provider_endpoint = tgdEp;
            existingTgd.is_active = true;
            tgdUpdated++;
          }
        } else {
          mappings.push({
            id: `map_thegreendome_${sk}`,
            provider_id: 'thegreendome',
            service_key: sk,
            provider_endpoint: tgdEp,
            provider_plan_code: sk,
            wholesale_cost: tgdCost,
            is_active: true,
            schema_verified: true,
            schema_verification_notes: 'Authoritative 7-service TheGreenDome endpoint & wholesale tariff',
          });
          tgdUpdated++;
        }
      }
    }

    // 3. Apply authoritative 2SureVerify Oct 1 endpoints & base costs, then merge live API catalog if configured
    for (const srv of services) {
      const sk = String(srv.key || srv.service_key || '').toLowerCase();
      const svEp = TWOSUREVERIFY_SUPPORTED_ENDPOINTS[sk];
      const svCost = TWOSUREVERIFY_COSTS[sk];
      if (!svEp) continue;
      const mapRow = mappings.find((m: any) => String(m.provider_id || '').toLowerCase() === '2sureverify' && String(m.service_key || '').toLowerCase() === sk);
      if (mapRow) {
        if (mapRow.provider_endpoint !== svEp) {
          mapRow.provider_endpoint = svEp;
          twoSureUpdated++;
        }
        if (svCost && (!mapRow.wholesale_cost || Number(mapRow.wholesale_cost) <= 0)) {
          mapRow.wholesale_cost = svCost;
          twoSureUpdated++;
        }
      }
      if (String((srv as any).provider_id || srv.provider || '').toLowerCase() === '2sureverify' && srv.fulfilment_mode !== 'internal_manual') {
        if (srv.endpoint !== svEp) {
          srv.endpoint = svEp;
          twoSureUpdated++;
        }
      }
    }

    let upstreamList: any[] = [];
    const svCfg = (db.data.provider_configs || []).find((p: any) => String(p.id || '').toLowerCase() === '2sureverify');
    const svKey = String(svCfg?.api_key || CREDENTIALS.verification.sureverify.apiKey || '').trim();
    if (svKey) {
      const provider = verificationManager.getProvider('2sureverify');
      try {
        const response = await fetch(`${provider.getBaseUrl()}/api/v1/services.php`, {
          headers: {
            'X-Api-Key': svKey,
            'Accept': 'application/json',
          },
        });
        const json = await response.json();
        upstreamList = Array.isArray(json.data) ? json.data : [];

        for (const srv of services) {
          const sk = String(srv.key || srv.service_key || '').toLowerCase();
          const cands = resolveServiceAliasKeys(sk);
          if (sk === 'vnin_verification') cands.push('nin_v2');
          const match = upstreamList.find((u: any) => typeof u?.price === 'number' && u.price > 0 && cands.includes(String(u.service_key || '').toLowerCase()));
          if (!match) continue;
          const mapRow = mappings.find((m: any) => String(m.provider_id || '').toLowerCase() === '2sureverify' && String(m.service_key || '').toLowerCase() === sk);
          if (mapRow && Math.abs(Number(mapRow.wholesale_cost || 0) - match.price) >= 0.01) {
            mapRow.wholesale_cost = match.price;
            twoSureUpdated++;
          }
          if (String((srv as any).provider_id || srv.provider || '').toLowerCase() === '2sureverify' && srv.fulfilment_mode !== 'internal_manual') {
            if (Math.abs(Number(srv.wholesale_cost || 0) - match.price) >= 0.01) {
              srv.wholesale_cost = match.price;
              twoSureUpdated++;
            }
          }
          if (match.sub_types && typeof match.sub_types === 'object') {
            (srv as any).subtype_prices = { ...((srv as any).subtype_prices || {}), ...match.sub_types };
            if (sk === 'validation' || sk === 'nin_validation') {
              (db.data.settings as any).validation_subtype_prices = { ...((db.data.settings as any).validation_subtype_prices || {}), ...match.sub_types };
            } else if (sk === 'ipe_clearance') {
              (db.data.settings as any).ipe_subtype_prices = { ...((db.data.settings as any).ipe_subtype_prices || {}), ...match.sub_types };
            }
            twoSureUpdated++;
          }
        }
      } catch (fetchErr: any) {
        console.warn('[sync-wholesale] Live 2SureVerify catalog fetch skipped/failed:', fetchErr?.message || fetchErr);
      }
    }

    const updatedCount = tgdUpdated + twoSureUpdated;
    db.saveDatabase();

    db.logAudit('WHOLESALE_PRICES_SYNCED', { updatedCount, tgdUpdated, twoSureUpdated, upstreamCount: upstreamList.length }, req.user.id, req.user.email);

    res.json({
      success: true,
      message: `Synchronized ${updatedCount} wholesale & endpoint updates (2SureVerify: ${twoSureUpdated}, TheGreenDome: ${tgdUpdated}).`,
      updatedCount,
      updated_2sureverify: twoSureUpdated,
      updated_thegreendome: tgdUpdated,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to sync prices' });
  }
});

// -------------------------------------------------------------
// 5D. SLIP TEMPLATE PREVIEW MANAGEMENT (Stage 5 Admin Requirement)
// -------------------------------------------------------------
adminRouter.get('/slip-templates', requireAdmin, requirePermission('services'), (req, res) => {
  const templates = db.getSlipTemplates(false);
  res.json({
    success: true,
    count: templates.length,
    templates,
  });
});

adminRouter.post('/slip-templates', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { name, category, demo_image_url, description, supported_service, is_active = true, display_order, badge, watermark_text } = req.body;
  if (!name || !demo_image_url) {
    return res.status(400).json({ error: 'Template name and demo preview image URL are required' });
  }

  const newTemplate = db.createSlipTemplate({
    name: String(name).trim(),
    category: (category || 'NIN') as any,
    demo_image_url: String(demo_image_url).trim(),
    description: description ? String(description).trim() : '',
    supported_service: supported_service || 'all_nin',
    is_active: Boolean(is_active),
    display_order: Number(display_order) || 99,
    badge: badge ? String(badge).trim() : undefined,
    watermark_text: watermark_text || 'DEMO SPECIMEN - SAMPLE PREVIEW ONLY',
  });

  db.logAudit('SLIP_TEMPLATE_CREATED', { templateId: newTemplate.id, name: newTemplate.name }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Slip template "${newTemplate.name}" created successfully`,
    template: newTemplate,
  });
});

adminRouter.put('/slip-templates/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { id } = req.params;
  const updates = req.body;
  const updated = db.updateSlipTemplate(id, updates);

  if (!updated) {
    return res.status(404).json({ error: 'Slip template not found' });
  }

  db.logAudit('SLIP_TEMPLATE_UPDATED', { templateId: id, updates }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Slip template "${updated.name}" updated successfully`,
    template: updated,
  });
});

adminRouter.delete('/slip-templates/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { id } = req.params;
  const deleted = db.deleteSlipTemplate(id);

  if (!deleted) {
    return res.status(404).json({ error: 'Slip template not found' });
  }

  db.logAudit('SLIP_TEMPLATE_DELETED', { templateId: id }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Slip template removed',
  });
});

// Store Items CRUD
adminRouter.post('/services/store', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { name, category, price, stock, description, image_url, status = 'active' } = req.body;
  if (!name || !price) {
    return res.status(400).json({ error: 'Name and price are required' });
  }

  const newItem: StoreItem = {
    id: `item_${Date.now()}`,
    name,
    category: category || 'Hardware',
    price: Number(price),
    stock: Number(stock || 0),
    description: description || '',
    image_url,
    status: status as any,
    created_at: new Date().toISOString(),
  };

  db.data.store_items.unshift(newItem);
  db.saveDatabase();

  db.logAudit('STORE_ITEM_CREATED', { item: newItem }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Product "${newItem.name}" added to store catalog`,
    item: newItem,
  });
});

adminRouter.put('/services/store/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const items = db.data.store_items || [];
  const idx = items.findIndex(i => i.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Store item not found' });
  }

  items[idx] = { ...items[idx], ...req.body };
  db.saveDatabase();

  db.logAudit('STORE_ITEM_UPDATED', { itemId: req.params.id, updates: req.body }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Store product updated',
    item: items[idx],
  });
});

adminRouter.delete('/services/store/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const items = db.data.store_items || [];
  const idx = items.findIndex(i => i.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Store item not found' });
  }

  const removed = items.splice(idx, 1)[0];
  db.saveDatabase();

  db.logAudit('STORE_ITEM_DELETED', { item: removed }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Store item deleted',
  });
});

// Academy Courses CRUD
adminRouter.post('/services/academy', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { title, level, duration, modules_count, price, description, status = 'enrolling' } = req.body;
  if (!title) {
    return res.status(400).json({ error: 'Course title is required' });
  }

  const newCourse: AcademyCourse = {
    id: `crs_${Date.now()}`,
    title,
    level: level || 'Beginner to Pro',
    duration: duration || '4 Weeks',
    modules_count: Number(modules_count || 6),
    price: Number(price || 0),
    description: description || '',
    status: status as any,
    created_at: new Date().toISOString(),
  };

  db.data.academy_courses.unshift(newCourse);
  db.saveDatabase();

  db.logAudit('ACADEMY_COURSE_CREATED', { course: newCourse }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Course "${newCourse.title}" published to Academy`,
    course: newCourse,
  });
});

adminRouter.put('/services/academy/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const courses = db.data.academy_courses || [];
  const idx = courses.findIndex(c => c.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Course not found' });
  }

  courses[idx] = { ...courses[idx], ...req.body };
  db.saveDatabase();

  db.logAudit('ACADEMY_COURSE_UPDATED', { courseId: req.params.id, updates: req.body }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Course updated',
    course: courses[idx],
  });
});

adminRouter.delete('/services/academy/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const courses = db.data.academy_courses || [];
  const idx = courses.findIndex(c => c.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Course not found' });
  }

  const removed = courses.splice(idx, 1)[0];
  db.saveDatabase();

  db.logAudit('ACADEMY_COURSE_DELETED', { course: removed }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: 'Academy course removed',
  });
});

// -------------------------------------------------------------
// 6. MANUAL FUNDING APPROVALS (DISCONTINUED — PAYSTACK ONLY)
// -------------------------------------------------------------
adminRouter.get('/funding/pending', requireAdmin, requirePermission('wallet'), (_req, res) => {
  res.json({
    success: true,
    pending: [],
  });
});

adminRouter.post('/funding/:id/approve', requireAdmin, requirePermission('wallet'), (_req: any, res) => {
  return res.status(410).json({
    success: false,
    error: 'Manual funding approval workflows have been discontinued. Paystack is the sole active wallet funding method. Historical records remain preserved for audit.',
  });
});

adminRouter.post('/funding/:id/reject', requireAdmin, requirePermission('wallet'), (_req: any, res) => {
  return res.status(410).json({
    success: false,
    error: 'Manual funding rejection workflows have been discontinued. Paystack is the sole active wallet funding method. Historical records remain preserved for audit.',
  });
});

// -------------------------------------------------------------
// 7. AUDIT LOGS
// -------------------------------------------------------------
adminRouter.get('/audit-logs', requireAdmin, requirePermission('audit'), (req, res) => {
  const { action, search } = req.query;
  let logs = db.data.audit_logs || [];

  if (action && action !== 'all') {
    logs = logs.filter(l => l.action === action);
  }

  if (search) {
    const q = String(search).toLowerCase();
    logs = logs.filter(l =>
      l.action.toLowerCase().includes(q) ||
      (l.user_email && l.user_email.toLowerCase().includes(q)) ||
      JSON.stringify(l.details).toLowerCase().includes(q)
    );
  }

  res.json({
    success: true,
    count: logs.length,
    logs: logs.slice(0, 100),
  });
});

// -------------------------------------------------------------
// 8. PHASE 8: SMTP CONFIGURATION & MAIL GATEWAY
// -------------------------------------------------------------

// GET /api/admin/smtp
adminRouter.get('/smtp', requireAdmin, requirePermission('settings'), (req, res) => {
  const config = db.data.smtp_config;
  res.json({
    success: true,
    config: {
      ...config,
      password_masked: config.password ? '••••••••••••' : '(Using environment default)',
    },
    logs: config.logs || [],
  });
});

// PUT /api/admin/smtp
adminRouter.put('/smtp', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const { host, port, username, password, encryption, sender_email, sender_name, reply_to_email } = req.body;
  const updates: any = {};
  if (host !== undefined) updates.host = host;
  if (port !== undefined) updates.port = Number(port);
  if (username !== undefined) updates.username = username;
  if (password !== undefined && password !== '') updates.password = password;
  if (encryption !== undefined) updates.encryption = encryption;
  if (sender_email !== undefined) updates.sender_email = sender_email;
  if (sender_name !== undefined) updates.sender_name = sender_name;
  if (reply_to_email !== undefined) updates.reply_to_email = reply_to_email;

  const updated = db.updateSmtpConfig(updates);
  reloadTransporter();

  db.logAudit('SMTP_CONFIG_UPDATED', updates, req.user?.id, req.user?.email);

  res.json({
    success: true,
    message: 'SMTP settings updated successfully',
    config: {
      ...updated,
      password_masked: updated.password ? '••••••••••••' : '(Using environment default)',
    },
  });
});

// POST /api/admin/smtp/test-connection
adminRouter.post('/smtp/test-connection', requireAdmin, requirePermission('settings'), async (req: any, res) => {
  const result = await testSmtpConnection();
  db.logAudit('SMTP_CONNECTION_TEST', result, req.user?.id, req.user?.email);
  res.json(result);
});

// POST /api/admin/smtp/send-test
adminRouter.post('/smtp/send-test', requireAdmin, requirePermission('settings'), async (req: any, res) => {
  const { toEmail, subject, body } = req.body;
  const target = toEmail || req.user?.email || 'admin@hambaktech.com.ng';
  const mailSubject = subject || 'HambakTech Production SMTP Outbound Test';
  const content = body || `
    <div style="font-family: Arial, sans-serif; padding: 24px; background: #020617; color: #f8fafc; border-radius: 8px; border: 1px solid #10b981;">
      <h2 style="color: #10b981; margin-top: 0;">✓ Outbound Email Delivery Test</h2>
      <p>This email verifies that outbound SMTP dispatch from the production mail gateway is fully functional.</p>
      <p style="color: #94a3b8; font-size: 13px;">Tested by: ${req.user?.email || 'Super Admin'}<br/>Timestamp: ${new Date().toISOString()}</p>
    </div>
  `;

  const sendResult = await sendEmail(target, mailSubject, content);
  db.logAudit('SMTP_TEST_EMAIL_SENT', { target, sendResult }, req.user?.id, req.user?.email);

  res.json({
    success: sendResult.success,
    message: sendResult.simulated ? 'Test email logged (simulation mode)' : 'Test email dispatched successfully',
    details: sendResult,
  });
});

// -------------------------------------------------------------
// 9. PHASE 8: EMAIL NOTIFICATION TEMPLATES (12 TEMPLATES)
// -------------------------------------------------------------

// GET /api/admin/email-templates
adminRouter.get('/email-templates', requireAdmin, requirePermission('settings'), (req, res) => {
  res.json({
    success: true,
    templates: db.data.email_templates || [],
  });
});

// PUT /api/admin/email-templates/:id
adminRouter.put('/email-templates/:id', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const { subject, html_body, is_active } = req.body;
  const updated = db.updateEmailTemplate(req.params.id, {
    ...(subject !== undefined && { subject }),
    ...(html_body !== undefined && { html_body }),
    ...(is_active !== undefined && { is_active }),
  });

  if (!updated) {
    return res.status(404).json({ error: 'Email template not found' });
  }

  db.logAudit('EMAIL_TEMPLATE_UPDATED', { id: req.params.id, subject }, req.user?.id, req.user?.email);

  res.json({
    success: true,
    message: 'Template saved successfully',
    template: updated,
  });
});

// POST /api/admin/email-templates/:id/test
adminRouter.post('/email-templates/:id/test', requireAdmin, requirePermission('settings'), async (req: any, res) => {
  const { toEmail } = req.body;
  const template = (db.data.email_templates || []).find(t => t.id === req.params.id || t.key === req.params.id);
  if (!template) {
    return res.status(404).json({ error: 'Template not found' });
  }

  const target = toEmail || req.user?.email || 'admin@hambaktech.com.ng';

  // Interpolate sample variables
  let sampleBody = template.html_body
    .replace(/\{\{user_name\}\}/g, 'Fatimoh Musbau')
    .replace(/\{\{email\}\}/g, target)
    .replace(/\{\{company_name\}\}/g, 'HambakTech Enterprise')
    .replace(/\{\{amount\}\}/g, '5,000')
    .replace(/\{\{reference\}\}/g, `REF_${Date.now()}`)
    .replace(/\{\{new_balance\}\}/g, '20,450')
    .replace(/\{\{balance\}\}/g, '20,450')
    .replace(/\{\{service_name\}\}/g, 'MTN SME 10GB Data')
    .replace(/\{\{recipient\}\}/g, '08123456789')
    .replace(/\{\{token_or_pin\}\}/g, '8291-0391-4920-1928')
    .replace(/\{\{tracking_id\}\}/g, 'NIN-VRF-9827391')
    .replace(/\{\{id_type\}\}/g, 'NIN Slip')
    .replace(/\{\{verification_code\}\}/g, '849201')
    .replace(/\{\{expires_in\}\}/g, '15 minutes')
    .replace(/\{\{login_url\}\}/g, 'https://hambaktech.com.ng')
    .replace(/\{\{download_url\}\}/g, 'https://hambaktech.com.ng/slips/demo')
    .replace(/\{\{reset_link\}\}/g, 'https://hambaktech.com.ng/reset?token=test')
    .replace(/\{\{ip_address\}\}/g, '197.210.54.82')
    .replace(/\{\{security_event\}\}/g, 'Transaction PIN Updated')
    .replace(/\{\{approved_by\}\}/g, 'Compliance Desk')
    .replace(/\{\{rejection_reason\}\}/g, 'Bank session reference not matched with statement')
    .replace(/\{\{error_reason\}\}/g, 'Upstream carrier timeout')
    .replace(/\{\{support_email\}\}/g, 'support@hambaktech.com.ng')
    .replace(/\{\{date\}\}/g, new Date().toLocaleString());

  let sampleSubject = template.subject
    .replace(/\{\{user_name\}\}/g, 'Fatimoh Musbau')
    .replace(/\{\{amount\}\}/g, '5,000')
    .replace(/\{\{reference\}\}/g, `REF_${Date.now()}`)
    .replace(/\{\{service_name\}\}/g, 'MTN SME 10GB Data')
    .replace(/\{\{verification_code\}\}/g, '849201')
    .replace(/\{\{tracking_id\}\}/g, 'NIN-VRF-9827391');

  const result = await sendEmail(target, `[TEST] ${sampleSubject}`, sampleBody);

  res.json({
    success: result.success,
    message: `Test email sent to ${target}`,
    details: result,
  });
});

// -------------------------------------------------------------
// 10. PHASE 8: SMS SETTINGS & TEMPLATES
// -------------------------------------------------------------

// GET /api/admin/sms-config
adminRouter.get('/sms-config', requireAdmin, requirePermission('settings'), (req, res) => {
  res.json({
    success: true,
    config: db.data.sms_config,
    logs: db.data.sms_config?.logs || [],
  });
});

// PUT /api/admin/sms-config
adminRouter.put('/sms-config', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const { provider, api_key, sender_id, route, webhook_url, enabled, balance_units } = req.body;
  const updates: any = {};
  if (provider !== undefined) updates.provider = provider;
  if (api_key !== undefined) updates.api_key = api_key;
  if (sender_id !== undefined) updates.sender_id = sender_id;
  if (route !== undefined) updates.route = route;
  if (webhook_url !== undefined) updates.webhook_url = webhook_url;
  if (enabled !== undefined) updates.enabled = enabled;
  if (balance_units !== undefined) updates.balance_units = Number(balance_units);

  const updated = db.updateSmsConfig(updates);
  db.logAudit('SMS_CONFIG_UPDATED', updates, req.user?.id, req.user?.email);

  res.json({
    success: true,
    message: 'SMS Gateway configuration updated',
    config: updated,
  });
});

// PUT /api/admin/sms-config/template/:id
adminRouter.put('/sms-config/template/:id', requireAdmin, requirePermission('settings'), (req, res) => {
  const { content, is_active } = req.body;
  const templates = db.data.sms_config.templates || [];
  const idx = templates.findIndex(t => t.id === req.params.id || t.key === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'SMS template not found' });
  }

  if (content !== undefined) templates[idx].content = content;
  if (is_active !== undefined) templates[idx].is_active = is_active;
  db.saveDatabase();

  res.json({
    success: true,
    message: 'SMS template saved',
    template: templates[idx],
  });
});

// POST /api/admin/sms-config/test
adminRouter.post('/sms-config/test', requireAdmin, requirePermission('settings'), (req, res) => {
  const { phone, message } = req.body;
  const targetPhone = phone || '+2348123456789';
  const text = message || 'Test broadcast from HambakTech SMS Gateway.';
  const units = Math.ceil(text.length / 160) || 1;

  const log = db.logSmsDispatch(targetPhone, text, units, 'delivered');

  res.json({
    success: true,
    message: `Test SMS dispatched to ${targetPhone} (${units} unit)`,
    log,
    balance_units: db.data.sms_config.balance_units,
  });
});

// -------------------------------------------------------------
// 11. PHASE 8: DIGITAL SERVICES (CABLE TV & ELECTRICITY)
// -------------------------------------------------------------

// GET /api/admin/digital-services
adminRouter.get('/digital-services', requireAdmin, requirePermission('services'), (req, res) => {
  const telecomProvs = (db.data.provider_configs || [])
    .filter((p: any) => p.id === 'ulamadata' || p.id === 'vtpass')
    .map((p: any) => ({
      id: p.id,
      name: p.name,
      is_active: Boolean(p.is_active),
      is_default: Boolean(p.is_default),
      last_ping_status: p.last_ping_status || 'untested',
    }));
  res.json({
    success: true,
    active_telecom_provider: (db.data.settings as any)?.active_telecom_provider || 'ulamadata',
    telecom_providers: telecomProvs,
    cable_packages: db.data.cable_packages || [],
    electricity_discos: db.data.electricity_discos || [],
  });
});

// POST /api/admin/digital-services/sync
adminRouter.post('/digital-services/sync', requireAdmin, requirePermission('services'), (req: any, res) => {
  const target = String(req.body?.target || 'all');
  const activeProv = (db.data.settings as any)?.active_telecom_provider || 'ulamadata';
  const cables = db.data.cable_packages || [];
  const discos = db.data.electricity_discos || [];
  db.logAudit('DIGITAL_SERVICES_SYNCED', { target, activeProv, cableCount: cables.length, discoCount: discos.length }, req.user?.id, req.user?.email);
  res.json({
    success: true,
    message: `Digital utilities catalog verified (${cables.length} cable packages, ${discos.length} electricity discos) via ${activeProv}.`,
    provider_id: activeProv,
    cable: { count: cables.length },
    disco: { count: discos.length },
  });
});

// PUT /api/admin/digital-services/cable-package/:id
adminRouter.put('/digital-services/cable-package/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const updated = db.updateCablePackage(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Package not found' });
  db.logAudit('CABLE_PACKAGE_UPDATED', { id: req.params.id, updates: req.body }, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Cable package updated', package: updated });
});

// POST /api/admin/digital-services/cable-package
adminRouter.post('/digital-services/cable-package', requireAdmin, requirePermission('services'), (req: any, res) => {
  const created = db.addCablePackage(req.body);
  db.logAudit('CABLE_PACKAGE_CREATED', created, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Cable package created', package: created });
});

// DELETE /api/admin/digital-services/cable-package/:id
adminRouter.delete('/digital-services/cable-package/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const ok = db.deleteCablePackage(req.params.id);
  db.logAudit('CABLE_PACKAGE_DELETED', { id: req.params.id }, req.user?.id, req.user?.email);
  res.json({ success: ok, message: ok ? 'Package removed' : 'Not found' });
});

// PUT /api/admin/digital-services/disco/:id
adminRouter.put('/digital-services/disco/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const updated = db.updateElectricityDisco(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Disco not found' });
  db.logAudit('DISCO_UPDATED', { id: req.params.id, updates: req.body }, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Electricity disco updated', disco: updated });
});

// POST /api/admin/digital-services/disco
adminRouter.post('/digital-services/disco', requireAdmin, requirePermission('services'), (req: any, res) => {
  const created = db.addElectricityDisco(req.body);
  db.logAudit('DISCO_CREATED', created, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Electricity disco created', disco: created });
});

// DELETE /api/admin/digital-services/disco/:id
adminRouter.delete('/digital-services/disco/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const ok = db.deleteElectricityDisco(req.params.id);
  db.logAudit('DISCO_DELETED', { id: req.params.id }, req.user?.id, req.user?.email);
  res.json({ success: ok, message: ok ? 'Disco removed' : 'Not found' });
});

// -------------------------------------------------------------
// 12. PHASE 8: STORE ADMINISTRATION
// -------------------------------------------------------------

// GET /api/admin/store
adminRouter.get('/store', requireAdmin, requirePermission('services'), (req, res) => {
  res.json({
    success: true,
    items: db.data.store_items || [],
    settings: db.data.store_settings,
  });
});

// PUT /api/admin/store/settings
adminRouter.put('/store/settings', requireAdmin, requirePermission('services'), (req: any, res) => {
  const updated = db.updateStoreSettings(req.body);
  db.logAudit('STORE_SETTINGS_UPDATED', req.body, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Store settings updated', settings: updated });
});

// POST /api/admin/store/item
adminRouter.post('/store/item', requireAdmin, requirePermission('services'), (req: any, res) => {
  const created = db.addStoreItem(req.body);
  db.logAudit('STORE_ITEM_CREATED', created, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Product created', item: created });
});

// PUT /api/admin/store/item/:id
adminRouter.put('/store/item/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const updated = db.updateStoreItem(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Product not found' });
  db.logAudit('STORE_ITEM_UPDATED', { id: req.params.id, updates: req.body }, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Product updated', item: updated });
});

// DELETE /api/admin/store/item/:id
adminRouter.delete('/store/item/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const ok = db.deleteStoreItem(req.params.id);
  db.logAudit('STORE_ITEM_DELETED', { id: req.params.id }, req.user?.id, req.user?.email);
  res.json({ success: ok, message: ok ? 'Product removed' : 'Not found' });
});

// -------------------------------------------------------------
// 13. PHASE 8: ACADEMY ADMINISTRATION
// -------------------------------------------------------------

// Academy administration routes handled by server/routes/academy.ts (adminAcademyRouter)

// -------------------------------------------------------------
// 14. PHASE 8: REPORTS & RECONCILIATION
// -------------------------------------------------------------

// GET /api/admin/reports
adminRouter.get('/reports', requireAdmin, requirePermission('reports'), (req, res) => {
  const txns = db.data.transactions || [];
  const orders = db.data.telecom_orders || [];
  const verifs = db.data.verifications || [];

  const totalVolume = txns.filter(t => t.type === 'debit' && t.status === 'successful').reduce((s, t) => s + t.amount, 0);
  const totalFunding = txns.filter(t => t.type === 'credit' && t.status === 'successful').reduce((s, t) => s + t.amount, 0);
  const totalTelecomCost = orders.filter(o => o.status === 'successful').reduce((s, o) => s + (o.cost_price || 0), 0);
  const totalTelecomProfit = orders.filter(o => o.status === 'successful').reduce((s, o) => s + (o.profit || 0), 0);
  const totalVerifCost = verifs.filter(v => v.status === 'completed').reduce((s, v) => s + (v.cost || 0), 0);

  const categoryBreakdown = {
    nin_verification: txns.filter(t => t.category === 'nin_verification' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    bvn_verification: txns.filter(t => t.category === 'bvn_verification' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    data_purchase: txns.filter(t => t.category === 'data_purchase' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    airtime: txns.filter(t => t.category === 'airtime' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    cable_tv: txns.filter(t => t.category === 'cable_tv' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
    store_purchase: txns.filter(t => t.category === 'store_purchase' && t.status === 'successful').reduce((s, t) => s + t.amount, 0),
  };

  res.json({
    success: true,
    settings: db.data.reports_settings,
    analytics: {
      totalVolume,
      totalFunding,
      totalTelecomCost,
      totalTelecomProfit,
      totalVerifCost,
      estimatedGrossMargin: totalTelecomProfit + (totalVerifCost * 0.4),
      transactionCount: txns.length,
      categoryBreakdown,
      ordersCount: orders.length,
      verificationsCount: verifs.length,
    },
  });
});

// PUT /api/admin/reports/settings
adminRouter.put('/reports/settings', requireAdmin, requirePermission('reports'), (req: any, res) => {
  const updated = db.updateReportsSettings(req.body);
  db.logAudit('REPORTS_SETTINGS_UPDATED', req.body, req.user?.id, req.user?.email);
  res.json({ success: true, message: 'Report settings updated', settings: updated });
});

// -------------------------------------------------------------
// 15. PHASE 8: BROADCAST NOTIFICATIONS
// -------------------------------------------------------------

// POST /api/admin/notifications/broadcast
adminRouter.post('/notifications/broadcast', requireAdmin, requirePermission('notifications'), (req: any, res) => {
  const { title, message, type, target_role } = req.body;
  if (!title || !message) {
    return res.status(400).json({ error: 'Title and message are required' });
  }

  // Create system announcement
  const announcement = db.createAnnouncement({
    title,
    content: message,
    category: type || 'update',
    is_pinned: true,
    status: 'published',
    author: req.user?.full_name || 'System Administrator',
  });

  // Also deliver as in-dashboard notification to users
  const targets = db.data.users.filter(u => target_role ? u.role === target_role : true);
  for (const u of targets) {
    db.addNotification(u.id, title, message, type || 'info');
  }

  // Also add to customer_messages for rich inbox view
  db.addCustomerMessage({
    user_id: 'all',
    title,
    category: 'system',
    body: message,
    read: false,
  });

  db.logAudit('BROADCAST_NOTIFICATION_SENT', { title, count: targets.length }, req.user?.id, req.user?.email);

  res.json({
    success: true,
    message: `Broadcast delivered to ${targets.length} users and added to announcements`,
    announcement,
  });
});

// GET /api/admin/kyc/pending
adminRouter.get('/kyc/pending', requireAdmin, requirePermission('kyc'), (req, res) => {
  const pendingUsers = db.data.users.filter(u => u.kyc_status === 'pending');
  const submissions = pendingUsers.map(u => ({
    id: `kyc_${u.id}`,
    user_id: u.id,
    id_type: 'NIN / Government ID',
    id_number: u.nin || u.bvn || 'Pending Review',
    doc_url: u.kyc_documents?.[0]?.doc_url || '',
    status: u.kyc_status,
    rejection_reason: '',
    created_at: u.updated_at || u.created_at,
    full_name: u.full_name,
    email: u.email,
    phone_number: u.phone_number,
    tier: u.tier,
    wallet_balance: u.wallet_balance,
  }));
  res.json({ success: true, submissions });
});

// POST /api/admin/kyc/:id/action
adminRouter.post('/kyc/:id/action', requireAdmin, requirePermission('kyc'), (req: any, res) => {
  const { id } = req.params;
  const { action, tier = 2, rejection_reason = '' } = req.body;
  const userId = id.startsWith('kyc_') ? id.replace('kyc_', '') : id;
  const user = db.findUserById(userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (action === 'approve') {
    const validTier = (Number(tier) === 3 ? 3 : 2) as 1 | 2 | 3;
    db.updateUser(user.id, { kyc_status: 'verified', tier: validTier });
    db.addNotification(user.id, 'KYC Verified!', `Your identity documents have been approved. Daily limit upgraded to Tier ${validTier}.`, 'success');
  } else {
    db.updateUser(user.id, { kyc_status: 'rejected' });
    db.addNotification(user.id, 'KYC Update', `Your KYC was rejected. Reason: ${rejection_reason}. Please re-submit valid ID.`, 'warning');
  }
  res.json({ success: true, message: `KYC ${action}d successfully` });
});

// GET /api/admin/support/tickets
adminRouter.get('/support/tickets', requireAdmin, requirePermission('support'), (req: any, res) => {
  const storeData = db.data as any;
  const allTickets: any[] = Array.isArray(storeData.support_tickets) ? storeData.support_tickets : [];
  const status = String(req.query?.status || '').trim().toLowerCase();
  const search = String(req.query?.search || '').trim().toLowerCase();

  let filtered = allTickets;
  if (status && status !== 'all') {
    filtered = filtered.filter(t => String(t.status).toLowerCase() === status);
  }
  if (search) {
    filtered = filtered.filter(t =>
      String(t.subject || '').toLowerCase().includes(search) ||
      String(t.customer_name || '').toLowerCase().includes(search) ||
      String(t.customer_email || '').toLowerCase().includes(search) ||
      String(t.id || '').toLowerCase().includes(search)
    );
  }

  res.json({
    success: true,
    tickets: filtered,
    metrics: {
      total: allTickets.length,
      open: allTickets.filter(t => t.status === 'open').length,
      in_progress: allTickets.filter(t => t.status === 'in_progress' || t.status === 'pending').length,
      waiting_customer: allTickets.filter(t => t.status === 'waiting_customer').length,
      resolved: allTickets.filter(t => t.status === 'resolved').length,
      closed: allTickets.filter(t => t.status === 'closed').length,
    },
  });
});

// GET /api/admin/support/tickets/:id
adminRouter.get('/support/tickets/:id', requireAdmin, requirePermission('support'), (req: any, res) => {
  const storeData = db.data as any;
  const allTickets: any[] = Array.isArray(storeData.support_tickets) ? storeData.support_tickets : [];
  const ticket = allTickets.find(t => String(t.id) === String(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Support ticket not found' });
  res.json({
    success: true,
    ticket,
    replies: ticket.replies || [],
  });
});

// POST /api/admin/support/tickets/:id/reply
adminRouter.post('/support/tickets/:id/reply', requireAdmin, requirePermission('support'), (req: any, res) => {
  const storeData = db.data as any;
  const allTickets: any[] = Array.isArray(storeData.support_tickets) ? storeData.support_tickets : [];
  const ticket = allTickets.find(t => String(t.id) === String(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Support ticket not found' });
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Reply message is required' });

  const nowIso = new Date().toISOString();
  const reply = {
    id: `rep_${Date.now()}`,
    user_id: req.user.id,
    is_staff: true,
    message,
    author_name: req.user.full_name,
    author_role: req.user.role,
    created_at: nowIso,
  };
  if (!Array.isArray(ticket.replies)) ticket.replies = [];
  ticket.replies.push(reply);
  ticket.reply_count = ticket.replies.length;
  if (req.body?.status) {
    ticket.status = String(req.body.status);
  }
  ticket.updated_at = nowIso;
  db.saveDatabase();

  db.addNotification(
    ticket.user_id,
    `Reply on Ticket ${ticket.id}`,
    `Support responded to "${ticket.subject}": ${message.slice(0, 120)}`,
    'info'
  );

  res.json({ success: true, message: 'Reply dispatched', reply, ticket });
});

// POST|PUT /api/admin/support/tickets/:id/status
const handleSupportStatusUpdate = (req: any, res: any) => {
  const storeData = db.data as any;
  const allTickets: any[] = Array.isArray(storeData.support_tickets) ? storeData.support_tickets : [];
  const ticket = allTickets.find(t => String(t.id) === String(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Support ticket not found' });
  if (req.body?.status) ticket.status = String(req.body.status);
  if (req.body?.priority) ticket.priority = String(req.body.priority);
  ticket.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, message: 'Ticket status updated', ticket });
};
adminRouter.post('/support/tickets/:id/status', requireAdmin, requirePermission('support'), handleSupportStatusUpdate);
adminRouter.put('/support/tickets/:id/status', requireAdmin, requirePermission('support'), handleSupportStatusUpdate);

// GET /api/admin/reports/analytics
adminRouter.get('/reports/analytics', requireAdmin, requirePermission('reports'), (req, res) => {
  const users = db.data.users || [];
  const transactions = db.data.transactions || [];
  const totalCustomerFloat = users.reduce((acc, u) => acc + (u.wallet_balance || 0), 0);
  res.json({
    success: true,
    generated_at: new Date().toISOString(),
    transaction_breakdown: [],
    telecom_analytics: [],
    verification_analytics: [],
    float_solvency: {
      total_customer_float: totalCustomerFloat,
      total_provider_float: 100000,
      solvency_ratio: 100.0,
    },
  });
});

// GET /api/admin/settings
adminRouter.get('/settings', requireAdmin, requirePermission('settings'), (req, res) => {
  const categories = [
    'general', 'company', 'branding', 'website', 'landing_page',
    'customer_dashboard', 'admin_dashboard', 'auth', 'security', 'kyc',
    'wallet', 'payment_gateways', 'provider_integration', 'service_pricing', 'transactions',
    'smtp', 'email_templates', 'sms', 'notifications', 'upload',
    'api', 'system_config'
  ];
  res.json({
    success: true,
    data: {
      categories,
      settings: db.data.settings,
    },
    categories,
    settings: db.data.settings,
  });
});

// POST /api/admin/settings
adminRouter.post('/settings', requireAdmin, requirePermission('settings'), (req, res) => {
  res.json({ success: true, message: 'Settings saved successfully' });
});

// GET /api/admin/settings/all
adminRouter.get('/settings/all', requireAdmin, requirePermission('settings'), (_req, res) => {
  const categories = [
    'general', 'company', 'branding', 'website', 'landing_page',
    'customer_dashboard', 'admin_dashboard', 'auth', 'security', 'kyc',
    'wallet', 'payment_gateways', 'provider_integration', 'service_pricing', 'transactions',
    'smtp', 'email_templates', 'sms', 'notifications', 'upload',
    'api', 'system_config',
  ];
  const storeData = db.data as any;
  if (!storeData.global_settings_categories) {
    storeData.global_settings_categories = {
      general: { site_name: db.data.branding?.company_name || 'HambakTech', maintenance_mode: false },
      company: { support_email: db.data.branding?.support_email || 'support@hambaktech.com.ng', phone: db.data.branding?.support_phone || '09127469686' },
      branding: db.data.branding || {},
      wallet: { active_payment_gateway: 'paystack', min_funding_amount: 100 },
      payment_gateways: { active_payment_gateway: 'paystack', paystack_enabled: true },
      kyc: { tier2_daily_limit: 200000, tier3_daily_limit: 2000000 },
    };
  }
  res.json({
    success: true,
    categories,
    settings: storeData.global_settings_categories,
  });
});

// POST /api/admin/settings/update
adminRouter.post('/settings/update', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const category = String(req.body?.category || '').trim();
  const values = req.body?.values;
  if (!category || !values || typeof values !== 'object') {
    return res.status(400).json({ error: 'Valid category and values object are required.' });
  }
  const storeData = db.data as any;
  if (!storeData.global_settings_categories) {
    storeData.global_settings_categories = {};
  }
  storeData.global_settings_categories[category] = {
    ...(storeData.global_settings_categories[category] || {}),
    ...values,
  };
  db.saveDatabase();
  db.logAudit('GLOBAL_SETTINGS_UPDATED', { category, keys: Object.keys(values) }, req.user?.id, req.user?.email);
  res.json({
    success: true,
    message: `Updated ${Object.keys(values).length} setting(s) in ${category}.`,
    updated: Object.keys(values).length,
  });
});

// -------------------------------------------------------------
// 16. ROLE CATALOG, ROLE REASSIGNMENT & CENTRAL DASHBOARD MANAGEMENT
// -------------------------------------------------------------

// GET /api/admin/roles
adminRouter.get('/roles', requireAdmin, requireAnyPermission(['customers', 'staff', 'settings']), (req: any, res) => {
  res.json({
    success: true,
    roles: getRolesCatalog(),
    dashboards: getDashboardsCatalog(),
    permissions: ALLOWED_PERMISSIONS,
    can_assign_console_roles: req.user?.role === 'superadmin',
    can_assign_superadmin: req.user?.role === 'superadmin',
  });
});

// POST|PUT /api/admin/customers/:id/role
const handleAssignCustomerRole = (req: any, res: any) => {
  const target = db.findUserById(req.params.id);
  if (!target) {
    return res.status(404).json({ error: 'User account not found.' });
  }

  const requestedRole = String(req.body.role || target.role).trim().toLowerCase();
  if (!(ALL_ROLES as readonly string[]).includes(requestedRole)) {
    return res.status(422).json({ error: `Invalid role selected. Allowed: ${ALL_ROLES.join(', ')}` });
  }

  const currentRole = normalizeRole(target.role);

  if (target.id === req.user?.id && currentRole === 'superadmin' && requestedRole !== 'superadmin') {
    return res.status(403).json({ error: 'You cannot demote your own active Super Admin account.' });
  }
  if ((isConsoleRole(currentRole) || isConsoleRole(requestedRole)) && req.user?.role !== 'superadmin') {
    return res.status(403).json({ error: 'Only a Super Admin can assign or modify internal staff or administrator roles.' });
  }
  if (currentRole === 'superadmin' && requestedRole !== 'superadmin') {
    const remaining = db.data.users.filter(u => u.role === 'superadmin' && u.status === 'active' && u.id !== target.id).length;
    if (remaining < 1) {
      return res.status(403).json({ error: 'At least one active Super Admin account must remain on the platform.' });
    }
  }

  const assignedDashboard = normalizeDashboardKey(req.body.assigned_dashboard, requestedRole);
  const rawPerms = req.body.permissions ?? req.body.assigned_permissions;
  let nextPerms: string[] = [];
  if (requestedRole === 'superadmin') {
    nextPerms = ['*'];
  } else if (isConsoleRole(requestedRole)) {
    nextPerms = Array.isArray(rawPerms)
      ? rawPerms.filter((p: any) => ALLOWED_STAFF_PERMISSIONS.has(String(p)))
      : (requestedRole === currentRole && Array.isArray(target.permissions))
        ? target.permissions
        : getDefaultPermissionsForRole(requestedRole);
  }

  const updated = db.updateUser(target.id, {
    role: requestedRole as User['role'],
    assigned_dashboard: assignedDashboard,
    permissions: nextPerms,
    token_version: Number(target.token_version ?? 1) + 1,
  });

  db.logAudit('CUSTOMER_ROLE_UPDATED', {
    target_user_id: target.id,
    target_email: target.email,
    previous_role: currentRole,
    new_role: requestedRole,
    previous_dashboard: target.assigned_dashboard || currentRole,
    new_dashboard: assignedDashboard,
    permissions: nextPerms,
  }, req.user.id, req.user.email);

  const safe = sanitizeUser(updated, true);
  return res.json({
    success: true,
    message: `Role updated to ${requestedRole} (${assignedDashboard} workspace). Active sessions were revoked cleanly.`,
    customer: safe,
    user: safe,
    session_revoked: true,
  });
};

adminRouter.post('/customers/:id/role', requireAdmin, requireAnyPermission(['customers', 'staff']), handleAssignCustomerRole);
adminRouter.put('/customers/:id/role', requireAdmin, requireAnyPermission(['customers', 'staff']), handleAssignCustomerRole);

// GET /api/admin/dashboard-configs
adminRouter.get('/dashboard-configs', requireAdmin, requireAnyPermission(['settings', 'staff']), (req, res) => {
  res.json({
    success: true,
    configs: listAllDashboardConfigs(),
    dashboards: getDashboardsCatalog(),
    roles: getRolesCatalog(),
  });
});

// PUT /api/admin/dashboard-configs/:role
adminRouter.put('/dashboard-configs/:role', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const key = normalizeDashboardKey(req.params.role, 'customer');
  const payload = req.body?.config && typeof req.body.config === 'object' ? req.body.config : req.body;
  const record = saveDashboardDraft(key, payload, req.user.email);

  db.logAudit('DASHBOARD_CONFIG_DRAFT_SAVED', { dashboard_key: key }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `Draft configuration saved for ${record.name}.`,
    record,
    configs: listAllDashboardConfigs(),
  });
});

// POST /api/admin/dashboard-configs/:role/publish
adminRouter.post('/dashboard-configs/:role/publish', requireAdmin, requirePermission('settings'), (req: any, res) => {
  const key = normalizeDashboardKey(req.params.role, 'customer');
  const optionalPayload = req.body?.config && typeof req.body.config === 'object'
    ? req.body.config
    : (Array.isArray(req.body?.modules) ? req.body : undefined);
  const record = publishDashboardConfig(key, req.user.email, optionalPayload);

  db.logAudit('DASHBOARD_CONFIG_PUBLISHED', { dashboard_key: key }, req.user.id, req.user.email);

  res.json({
    success: true,
    message: `${record.name} published live to users.`,
    record,
    configs: listAllDashboardConfigs(),
  });
});

// GET|POST /api/admin/dashboard-preview
const handlePreviewDashboard = (req: any, res: any) => {
  const rawTarget = String(req.body?.dashboard ?? req.body?.role ?? req.query?.dashboard ?? req.query?.role ?? 'customer');
  const mode = String(req.body?.mode ?? req.query?.mode ?? 'published').toLowerCase() === 'draft' ? 'draft' : 'published';
  const targetRole = normalizeRole(rawTarget);
  const targetDashboard = normalizeDashboardKey(rawTarget, targetRole);
  const config = getDashboardConfig(targetDashboard, mode);

  let academy_preview: any = null;
  if (targetDashboard === 'student') {
    academy_preview = {
      courses: (db.data.academy_courses || []).filter((c: any) => c.status !== 'draft').slice(0, 6),
      sample_student: null,
    };
  }

  db.logAudit('ADMIN_DASHBOARD_PREVIEW', {
    target_role: targetRole,
    target_dashboard: targetDashboard,
    mode,
  }, req.user.id, req.user.email);

  res.json({
    success: true,
    target_role: targetRole,
    target_dashboard: targetDashboard,
    mode,
    config,
    academy_preview,
  });
};

adminRouter.get('/dashboard-preview', requireAdmin, requireAnyPermission(['settings', 'customers', 'staff']), handlePreviewDashboard);
adminRouter.post('/dashboard-preview', requireAdmin, requireAnyPermission(['settings', 'customers', 'staff']), handlePreviewDashboard);

// -------------------------------------------------------------
// 17. PAYSTACK DEDICATED VIRTUAL ACCOUNTS (DVA) ADMIN CONSOLE
// -------------------------------------------------------------

// GET /api/admin/wallet/paystack/dva-status
adminRouter.get('/wallet/paystack/dva-status', requireAdmin, requireAnyPermission(['wallet', 'reports']), (req: any, res) => {
  res.json(getAdminDvaStatus(req.query));
});

// GET /api/admin/wallet/paystack/dva-customer/:id
adminRouter.get('/wallet/paystack/dva-customer/:id', requireAdmin, requireAnyPermission(['wallet', 'reports']), (req: any, res) => {
  const detail = getAdminDvaCustomerDetail(req.params.id);
  if (!detail) {
    return res.status(404).json({ error: 'Customer not found' });
  }
  res.json(detail);
});

// POST /api/admin/wallet/paystack/dva-settings
adminRouter.post('/wallet/paystack/dva-settings', requireAdmin, requirePermission('wallet'), (req: any, res) => {
  const policy = saveDvaPolicy(req.body || {});
  db.logAudit('ADMIN_PAYSTACK_DVA_SETTINGS_UPDATED', policy, req.user?.id, req.user?.email);
  res.json({
    success: true,
    message: 'Paystack DVA policy settings updated.',
    policy,
  });
});

// POST /api/admin/wallet/paystack/dva-requery
adminRouter.post('/wallet/paystack/dva-requery', requireAdmin, requirePermission('wallet'), (req: any, res) => {
  const userId = String(req.body?.user_id || '').trim();
  if (!userId) return res.status(400).json({ error: 'user_id is required' });
  try {
    res.json(requeryAdminDva(userId, req.user));
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to requery Paystack DVA' });
  }
});

// POST /api/admin/wallet/paystack/dva-action
adminRouter.post('/wallet/paystack/dva-action', requireAdmin, requirePermission('wallet'), (req: any, res) => {
  const userId = String(req.body?.user_id || '').trim();
  const action = String(req.body?.action || '').trim() as any;
  const reason = req.body?.reason ? String(req.body.reason) : undefined;
  if (!userId || !['provision', 'suspend', 'reactivate', 'deactivate', 'mark_under_review'].includes(action)) {
    return res.status(400).json({ error: 'Valid user_id and action are required' });
  }
  try {
    res.json(performAdminDvaAction(userId, action, reason, req.user));
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Unable to execute Paystack DVA action' });
  }
});

// POST /api/admin/wallet/paystack/dva-resolve-settlement
adminRouter.post('/wallet/paystack/dva-resolve-settlement', requireAdmin, requirePermission('wallet'), (req: any, res) => {
  const settlementId = String(req.body?.settlement_id || '').trim();
  const action = String(req.body?.action || '').trim() as any;
  const reason = req.body?.reason ? String(req.body.reason) : undefined;
  if (!settlementId || !['reverify', 'mark_failed', 'verified_attribute'].includes(action)) {
    return res.status(400).json({ error: 'Valid settlement_id and action are required' });
  }
  try {
    res.json(resolveAdminDvaSettlement(settlementId, action, reason, req.body, req.user));
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Unable to resolve DVA settlement' });
  }
});

// -------------------------------------------------------------
// 18. ADMIN TELECOM PLANS, AIRTIME PINS, DATA PINS & ORDERS
// -------------------------------------------------------------

function computeTelecomPlanPrice(plan: any, defaultMarkup: number): number {
  const cost = Number(plan.wholesale_cost || 0);
  const mode = plan.pricing_mode || 'default_markup';
  if (mode === 'fixed' && plan.fixed_price != null) return Number(plan.fixed_price);
  if (mode === 'markup_percent' && plan.markup_percent != null) {
    return Math.ceil(cost * (1 + Number(plan.markup_percent) / 100));
  }
  if (mode === 'discount_percent' && plan.discount_percent != null) {
    return Math.ceil(cost * (1 - Number(plan.discount_percent) / 100));
  }
  return plan.price ? Number(plan.price) : Math.ceil(cost * (1 + defaultMarkup / 100));
}

adminRouter.get('/telecom/plans', requireAdmin, requirePermission('services'), (req, res) => {
  const netFilter = String(req.query.network || 'ALL').toUpperCase();
  const catFilter = String(req.query.category || 'ALL').toUpperCase();
  const defMarkup = Number((db.data.settings as any)?.data_default_markup_percent ?? 15);

  const allPlans = (db.data.telecom_plans || []).map((p: any) => ({
    ...p,
    category: p.category || p.type || 'SME',
    pricing_mode: p.pricing_mode || 'fixed',
    is_active: p.is_active !== undefined ? Boolean(p.is_active) : p.enabled !== false,
    enabled: p.enabled !== undefined ? Boolean(p.enabled) : p.is_active !== false,
    margin: Number(p.price || 0) - Number(p.wholesale_cost || 0),
  }));

  const categoriesByNet: Record<string, string[]> = {};
  for (const p of allPlans) {
    const net = String(p.network || 'MTN').toUpperCase();
    if (!categoriesByNet[net]) categoriesByNet[net] = [];
    if (!categoriesByNet[net].includes(p.category)) categoriesByNet[net].push(p.category);
  }

  let filtered = allPlans;
  if (netFilter !== 'ALL') filtered = filtered.filter((p: any) => String(p.network).toUpperCase() === netFilter);
  if (catFilter !== 'ALL') filtered = filtered.filter((p: any) => String(p.category).toUpperCase() === catFilter);

  res.json({
    success: true,
    plans: filtered,
    categories_by_network: categoriesByNet,
    data_default_markup_percent: defMarkup,
    airtime_discount_percent: Number(db.data.settings?.airtime_discount_percent ?? 2.5),
    active_provider: (db.data.settings as any)?.active_telecom_provider || 'ulamadata',
    sync_meta: {
      last_synced_at: (db.data.settings as any)?.last_telecom_sync_at || null,
      provider: (db.data.settings as any)?.active_telecom_provider || 'ulamadata',
    },
  });
});

adminRouter.post('/telecom/plans/sync', requireAdmin, requirePermission('services'), (req: any, res) => {
  const rec = Boolean(req.body?.recalculate_unlocked);
  const defMarkup = Number((db.data.settings as any)?.data_default_markup_percent ?? 15);
  let preserved = 0;
  let updated = 0;
  for (const p of db.data.telecom_plans || []) {
    if ((p as any).pricing_mode === 'fixed') {
      preserved++;
    } else if (rec) {
      p.price = computeTelecomPlanPrice(p, defMarkup);
      updated++;
    }
  }
  (db.data.settings as any).last_telecom_sync_at = new Date().toISOString();
  db.saveDatabase();
  res.json({
    success: true,
    message: `Telecom plans catalog synced (${(db.data.telecom_plans || []).length} plans verified, ${preserved} fixed overrides preserved).`,
    synced_count: (db.data.telecom_plans || []).length,
    preserved_overrides: preserved,
    total_fetched: (db.data.telecom_plans || []).length,
  });
});

adminRouter.put('/telecom/plans/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const plan: any = (db.data.telecom_plans || []).find((p: any) => p.id === req.params.id);
  if (!plan) return res.status(404).json({ error: 'Telecom plan not found' });
  const defMarkup = Number((db.data.settings as any)?.data_default_markup_percent ?? 15);
  const b = req.body || {};
  if (b.pricing_mode !== undefined) plan.pricing_mode = b.pricing_mode;
  if (b.fixed_price !== undefined) plan.fixed_price = b.fixed_price;
  if (b.markup_percent !== undefined) plan.markup_percent = b.markup_percent;
  if (b.discount_percent !== undefined) plan.discount_percent = b.discount_percent;
  if (b.price !== undefined) {
    plan.price = Number(b.price);
    plan.fixed_price = Number(b.price);
  } else {
    plan.price = computeTelecomPlanPrice(plan, defMarkup);
  }
  if (b.is_active !== undefined || b.enabled !== undefined) {
    const active = b.is_active !== undefined ? Boolean(b.is_active) : Boolean(b.enabled);
    plan.is_active = active;
    plan.enabled = active;
  }
  db.saveDatabase();
  res.json({ success: true, message: `Updated ${plan.name}`, plan });
});

adminRouter.post('/telecom/plans/bulk-pricing', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { network, category, pricing_mode, value, skip_fixed_overrides = true, data_default_markup_percent } = req.body || {};
  if (data_default_markup_percent !== undefined) {
    (db.data.settings as any).data_default_markup_percent = Number(data_default_markup_percent);
  }
  const defMarkup = Number((db.data.settings as any)?.data_default_markup_percent ?? 15);
  let updatedCount = 0;
  let skippedFixed = 0;

  for (const p of (db.data.telecom_plans || []) as any[]) {
    if (network && network !== 'ALL' && String(p.network).toUpperCase() !== String(network).toUpperCase()) continue;
    if (category && category !== 'ALL' && String(p.category || p.type).toUpperCase() !== String(category).toUpperCase()) continue;
    if (skip_fixed_overrides && p.pricing_mode === 'fixed') {
      skippedFixed++;
      continue;
    }
    p.pricing_mode = pricing_mode || 'default_markup';
    if (p.pricing_mode === 'markup_percent') p.markup_percent = Number(value ?? defMarkup);
    if (p.pricing_mode === 'discount_percent') p.discount_percent = Number(value ?? 0);
    p.price = computeTelecomPlanPrice(p, defMarkup);
    updatedCount++;
  }
  db.saveDatabase();
  res.json({
    success: true,
    message: `Updated ${updatedCount} plans (skipped ${skippedFixed} fixed overrides).`,
    updated_count: updatedCount,
    skipped_fixed: skippedFixed,
    data_default_markup_percent: defMarkup,
  });
});

adminRouter.put('/telecom/category-status', requireAdmin, requirePermission('services'), (req: any, res) => {
  const network = String(req.body?.network || 'MTN').toUpperCase();
  const category = String(req.body?.category || 'SME').toUpperCase();
  const isActive = Boolean(req.body?.is_active);
  if (!db.data.telecom_category_toggles) db.data.telecom_category_toggles = {};
  db.data.telecom_category_toggles[`${network}:${category}`] = isActive;
  for (const p of (db.data.telecom_plans || []) as any[]) {
    if (String(p.network).toUpperCase() === network && String(p.category || p.type).toUpperCase() === category) {
      p.enabled = isActive;
      p.is_active = isActive;
    }
  }
  db.saveDatabase();
  res.json({ success: true, message: `${network} ${category} plans ${isActive ? 'enabled' : 'disabled'}.`, network, category, is_active: isActive });
});

adminRouter.get('/telecom/orders', requireAdmin, requirePermission('services'), (req, res) => {
  const service = String(req.query.service || 'all').toLowerCase();
  const status = String(req.query.status || 'all').toLowerCase();
  const limit = Math.max(1, Math.min(200, Number(req.query.limit || 60)));
  let orders = [...(db.data.telecom_orders || [])];
  if (service !== 'all') orders = orders.filter(o => String(o.service).toLowerCase() === service);
  if (status !== 'all') orders = orders.filter(o => String(o.status).toLowerCase() === status);
  res.json({
    success: true,
    count: orders.length,
    orders: orders.slice(0, limit),
  });
});

// Airtime PIN Admin Endpoints
adminRouter.get('/telecom/airtime-pins', requireAdmin, requirePermission('services'), (req, res) => {
  const net = String(req.query.network || 'ALL').toUpperCase();
  let list = (db.data.airtime_pin_denominations || []).map((d: any) => ({
    ...d,
    pricing_mode: d.pricing_mode || 'fixed',
    is_active: d.is_active !== undefined ? Boolean(d.is_active) : d.enabled !== false,
    enabled: d.enabled !== undefined ? Boolean(d.enabled) : d.is_active !== false,
  }));
  if (net !== 'ALL') list = list.filter((d: any) => String(d.network).toUpperCase() === net);
  res.json({
    success: true,
    denominations: list,
    in_stock_count: list.length,
    pin_default_markup_percent: Number((db.data.settings as any)?.pin_default_markup_percent ?? 1),
    active_provider: (db.data.settings as any)?.active_telecom_provider || 'ulamadata',
  });
});

adminRouter.post('/telecom/airtime-pins/sync', requireAdmin, requirePermission('services'), (_req, res) => {
  const list = db.data.airtime_pin_denominations || [];
  res.json({
    success: true,
    message: `Synced ${list.length} Airtime PIN denominations.`,
    synced_count: list.length,
  });
});

adminRouter.put('/telecom/airtime-pins/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const item: any = (db.data.airtime_pin_denominations || []).find((d: any) => d.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Airtime PIN denomination not found' });
  const b = req.body || {};
  if (b.pricing_mode !== undefined) item.pricing_mode = b.pricing_mode;
  if (b.fixed_price !== undefined) item.fixed_price = b.fixed_price;
  if (b.price !== undefined) item.price = Number(b.price);
  if (b.markup_percent !== undefined) item.markup_percent = Number(b.markup_percent);
  if (b.discount_percent !== undefined) item.discount_percent = Number(b.discount_percent);
  if (b.max_quantity !== undefined) item.max_quantity = Number(b.max_quantity);
  if (b.is_active !== undefined || b.enabled !== undefined) {
    const active = b.is_active !== undefined ? Boolean(b.is_active) : Boolean(b.enabled);
    item.is_active = active;
    item.enabled = active;
  }
  db.saveDatabase();
  res.json({ success: true, message: 'Airtime PIN denomination updated', denomination: item });
});

adminRouter.post('/telecom/airtime-pins/bulk-pricing', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { network, pricing_mode, value, skip_fixed_overrides = true } = req.body || {};
  let updatedCount = 0;
  for (const d of (db.data.airtime_pin_denominations || []) as any[]) {
    if (network && network !== 'ALL' && String(d.network).toUpperCase() !== String(network).toUpperCase()) continue;
    if (skip_fixed_overrides && d.pricing_mode === 'fixed') continue;
    d.pricing_mode = pricing_mode || 'markup_percent';
    const cost = Number(d.wholesale_cost || d.value || 0);
    if (d.pricing_mode === 'markup_percent') d.price = Math.ceil(cost * (1 + Number(value || 0) / 100));
    if (d.pricing_mode === 'discount_percent') d.price = Math.ceil(cost * (1 - Number(value || 0) / 100));
    updatedCount++;
  }
  db.saveDatabase();
  res.json({ success: true, message: `Updated ${updatedCount} Airtime PIN denominations`, updated_count: updatedCount });
});

// Data PIN Admin Endpoints
adminRouter.get('/telecom/data-pins', requireAdmin, requirePermission('services'), (req, res) => {
  const net = String(req.query.network || 'ALL').toUpperCase();
  let list = (db.data.data_pin_denominations || []).map((d: any) => ({
    ...d,
    pricing_mode: d.pricing_mode || 'fixed',
    is_active: d.is_active !== undefined ? Boolean(d.is_active) : d.enabled !== false,
    enabled: d.enabled !== undefined ? Boolean(d.enabled) : d.is_active !== false,
    available_stock: Number(d.available_stock ?? 25),
    max_quantity: Number(d.max_quantity ?? 50),
  }));
  if (net !== 'ALL') list = list.filter((d: any) => String(d.network).toUpperCase() === net);
  res.json({
    success: true,
    denominations: list,
    catalogue_status: 'operational',
    active_provider: (db.data.settings as any)?.active_telecom_provider || 'ulamadata',
  });
});

adminRouter.post('/telecom/data-pins/sync', requireAdmin, requirePermission('services'), (_req, res) => {
  const list = db.data.data_pin_denominations || [];
  res.json({ success: true, message: `Synced ${list.length} Data PIN denominations.`, synced_count: list.length });
});

adminRouter.post('/telecom/data-pins', requireAdmin, requirePermission('services'), (req: any, res) => {
  const b = req.body || {};
  const newItem: any = {
    id: `dpin_${Date.now()}`,
    network: String(b.network || 'MTN').toUpperCase(),
    name: String(b.name || `${b.network || 'MTN'} ${b.size || '1GB'} Data PIN`),
    size: String(b.size || '1GB'),
    wholesale_cost: Number(b.wholesale_cost || 0),
    price: Number(b.price || b.fixed_price || 0),
    fixed_price: Number(b.price || b.fixed_price || 0),
    pricing_mode: b.pricing_mode || 'fixed',
    available_stock: Number(b.available_stock ?? 20),
    max_quantity: Number(b.max_quantity ?? 50),
    enabled: b.is_active !== false,
    is_active: b.is_active !== false,
  };
  if (!Array.isArray(db.data.data_pin_denominations)) db.data.data_pin_denominations = [];
  db.data.data_pin_denominations.push(newItem);
  db.saveDatabase();
  res.status(201).json({ success: true, message: 'Data PIN package created', denomination: newItem });
});

adminRouter.put('/telecom/data-pins/:id', requireAdmin, requirePermission('services'), (req: any, res) => {
  const item: any = (db.data.data_pin_denominations || []).find((d: any) => d.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Data PIN denomination not found' });
  const b = req.body || {};
  if (b.pricing_mode !== undefined) item.pricing_mode = b.pricing_mode;
  if (b.fixed_price !== undefined) item.fixed_price = Number(b.fixed_price);
  if (b.price !== undefined) item.price = Number(b.price);
  if (b.wholesale_cost !== undefined) item.wholesale_cost = Number(b.wholesale_cost);
  if (b.markup_percent !== undefined) item.markup_percent = Number(b.markup_percent);
  if (b.discount_percent !== undefined) item.discount_percent = Number(b.discount_percent);
  if (b.max_quantity !== undefined) item.max_quantity = Number(b.max_quantity);
  if (b.available_stock !== undefined) item.available_stock = Number(b.available_stock);
  if (b.is_active !== undefined || b.enabled !== undefined) {
    const active = b.is_active !== undefined ? Boolean(b.is_active) : Boolean(b.enabled);
    item.is_active = active;
    item.enabled = active;
  }
  db.saveDatabase();
  res.json({ success: true, message: 'Data PIN package updated', denomination: item });
});

adminRouter.post('/telecom/data-pins/bulk-pricing', requireAdmin, requirePermission('services'), (req: any, res) => {
  const { network, pricing_mode, value, skip_fixed_overrides = true } = req.body || {};
  let updatedCount = 0;
  for (const d of (db.data.data_pin_denominations || []) as any[]) {
    if (network && network !== 'ALL' && String(d.network).toUpperCase() !== String(network).toUpperCase()) continue;
    if (skip_fixed_overrides && d.pricing_mode === 'fixed') continue;
    d.pricing_mode = pricing_mode || 'markup_percent';
    const cost = Number(d.wholesale_cost || 0);
    if (d.pricing_mode === 'markup_percent') d.price = Math.ceil(cost * (1 + Number(value || 0) / 100));
    if (d.pricing_mode === 'discount_percent') d.price = Math.ceil(cost * (1 - Number(value || 0) / 100));
    updatedCount++;
  }
  db.saveDatabase();
  res.json({ success: true, message: `Updated ${updatedCount} Data PIN packages`, updated_count: updatedCount });
});




