/**
 * @file adminOps.ts
 * Express parity router for /api/admin/ops/* (Private Admin NIN & BVN Operations Module).
 * Strictly isolated from customer wallets and customer selling prices.
 */

import { Router } from 'express';
import crypto from 'crypto';
import { db, verifyPin, isValidPinHash } from '../db/database.js';
import { parseToken } from './auth.js';
import { verificationManager } from '../adapters/verification/VerificationAdapter.js';
import { sanitizeCustomerError } from '../services/errorSanitizer.js';
import {
  ensureCommercialDefaults,
  findIdentityServiceByKey,
  getProviderOptionsForService,
  getProviderServiceCapability,
  mapCategoryToCode,
  TWOSUREVERIFY_IPE_SUBTYPES,
  TWOSUREVERIFY_VALIDATION_SUBTYPES,
} from '../services/commercialDefaults.js';
import { extractAndPersistProviderArtifacts, UPLOAD_DIR } from './identityWebhooks.js';

export const adminOpsRouter = Router();

const OPS_ALLOWED_ROLES = new Set(['admin', 'superadmin', 'manager', 'staff']);
const NIN_BVN_PREFIXES = [
  'nin_',
  'bvn_',
  'phone_',
  'demo_',
  'vnin_',
  'ipe_',
  'npc_',
  'child_',
  'gender_',
  'suspended_',
  'second_nin_',
  'modification_clearance',
  'personalization',
  'validation',
];

function isNinBvnServiceKey(serviceKey: string): boolean {
  const k = String(serviceKey || '').trim().toLowerCase();
  if (!k) return false;
  return NIN_BVN_PREFIXES.some(p => k === p || k.startsWith(p));
}

function isSuperAdminRole(user: any): boolean {
  return String(user?.role || '').trim().toLowerCase() === 'superadmin';
}

function requireOpsActor(req: any, res: any, next: any) {
  const session = parseToken(req.headers.authorization || (req.query?.token ? `Bearer ${req.query.token}` : ''));
  if (!session) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const user = db.findUserById(session.userId);
  if (!user) {
    return res.status(401).json({ success: false, error: 'User not found' });
  }
  if (user.status === 'suspended') {
    return res.status(403).json({ success: false, error: 'Account suspended' });
  }
  const role = String(user.role || '').trim().toLowerCase();
  if (!OPS_ALLOWED_ROLES.has(role)) {
    return res.status(403).json({ success: false, error: 'Admin operations access required' });
  }
  req.user = user;
  next();
}

function requireSuperAdminActor(req: any, res: any, next: any) {
  requireOpsActor(req, res, () => {
    if (!isSuperAdminRole(req.user)) {
      return res.status(403).json({ success: false, error: 'Super Admin access required' });
    }
    next();
  });
}

function ensureOpsStores() {
  ensureCommercialDefaults(db.data);
  const d: any = db.data;
  if (!Array.isArray(d.admin_ops_wallets)) d.admin_ops_wallets = [];
  if (!Array.isArray(d.admin_ops_funding_requests)) d.admin_ops_funding_requests = [];
  if (!Array.isArray(d.admin_ops_wallet_ledger)) d.admin_ops_wallet_ledger = [];
  if (!Array.isArray(d.admin_ops_transactions)) d.admin_ops_transactions = [];
  if (!d.admin_ops_markup_settings || typeof d.admin_ops_markup_settings !== 'object') {
    d.admin_ops_markup_settings = {
      enabled: false,
      markup_type: 'none',
      fixed_amount: 0,
      percentage_rate: 0,
      updated_by: null,
      updated_at: null,
      service_overrides: [],
    };
  }
  if (!Array.isArray(d.admin_ops_markup_settings.service_overrides)) {
    d.admin_ops_markup_settings.service_overrides = [];
  }
  if (!d.admin_ops_daily_report_settings || typeof d.admin_ops_daily_report_settings !== 'object') {
    d.admin_ops_daily_report_settings = {
      daily_report_enabled: false,
      daily_report_email: 'admin@hambaktech.com.ng',
      last_sent_at: null,
      last_sent_date: null,
      last_status: null,
      last_error: null,
      updated_at: null,
    };
  }
  if (!Array.isArray(d.admin_ops_daily_report_logs)) d.admin_ops_daily_report_logs = [];
}

function getOrCreateOpsWallet(userId: string) {
  ensureOpsStores();
  const d: any = db.data;
  let wallet = d.admin_ops_wallets.find((w: any) => w.user_id === userId);
  if (!wallet) {
    const hash = crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 8).toUpperCase();
    wallet = {
      id: `opswal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      user_id: userId,
      wallet_code: `OPS-${hash}`,
      balance: 0,
      total_approved_funding: 0,
      total_expenditure: 0,
      total_refunded: 0,
      currency: 'NGN',
      status: 'active',
      ledger_version: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    d.admin_ops_wallets.push(wallet);
    db.saveDatabase();
  }
  return wallet;
}

function computeMarkupForCost(serviceKey: string, baseProviderCost: number) {
  ensureOpsStores();
  const base = Math.round(Math.max(0, Number(baseProviderCost || 0)) * 100) / 100;
  const zero = { markup_type: 'none', markup_rate: 0, markup_amount: 0, total_charge: base };
  if (base <= 0) return zero;
  const settings = (db.data as any).admin_ops_markup_settings;
  if (!settings || !settings.enabled) return zero;

  let effectiveType = String(settings.markup_type || 'none');
  let fixedAmt = Number(settings.fixed_amount || 0);
  let pctRate = Number(settings.percentage_rate || 0);

  const override = (settings.service_overrides || []).find(
    (o: any) => String(o.service_key || '').toLowerCase() === String(serviceKey || '').toLowerCase() && o.is_active !== false
  );
  if (override && override.markup_type !== 'inherit') {
    effectiveType = String(override.markup_type || 'none');
    fixedAmt = Number(override.fixed_amount || 0);
    pctRate = Number(override.percentage_rate || 0);
  }

  if (effectiveType === 'fixed' && fixedAmt > 0) {
    const mAmt = Math.round(fixedAmt * 100) / 100;
    return { markup_type: 'fixed', markup_rate: mAmt, markup_amount: mAmt, total_charge: Math.round((base + mAmt) * 100) / 100 };
  }
  if (effectiveType === 'percentage' && pctRate > 0) {
    const mAmt = Math.round(base * (pctRate / 100) * 100) / 100;
    return { markup_type: 'percentage', markup_rate: pctRate, markup_amount: mAmt, total_charge: Math.round((base + mAmt) * 100) / 100 };
  }
  return zero;
}

function findIdentityService(serviceKey: string) {
  ensureOpsStores();
  return findIdentityServiceByKey(db.data.identity_services || [], serviceKey);
}

function isManualOnlyService(serviceKey: string, catCode: string): boolean {
  const sk = String(serviceKey || '').toLowerCase();
  const cat = String(catCode || '').toLowerCase();
  if (['enrolment', 'nin_enrolment', 'bvn_enrolment', 'neco_ncee'].includes(cat)) return true;
  if (sk.startsWith('bvn_enroll_') || sk.startsWith('nin_enrolment') || sk.startsWith('neco_ncee')) return true;
  return false;
}

function listProviderCostOptions(serviceKey: string, isSuperAdmin: boolean, defaultProviderId?: string) {
  const srv = findIdentityService(serviceKey);
  if (!srv) return [];
  const cleanKey = String(srv.key || srv.service_key || serviceKey).toLowerCase();
  const catCode = String(srv.category_code || mapCategoryToCode(srv.category) || '').toLowerCase();
  const defaultPid = String(defaultProviderId || srv.provider || '2sureverify').toLowerCase();
  const manualOnly = isManualOnlyService(cleanKey, catCode);

  const capabilities = getProviderOptionsForService(srv, db.data, {
    includeManual: Boolean(srv.internal_manual_eligible !== false || manualOnly || defaultPid === 'hambak_manual'),
    includeVeripine: true,
  });

  const options: any[] = capabilities.map((cap) => {
    const pid = cap.provider_id;
    const baseCost = cap.wholesale_cost !== null && cap.wholesale_cost !== undefined
      ? Math.round(Number(cap.wholesale_cost) * 100) / 100
      : null;
    const markup = baseCost !== null && baseCost > 0
      ? computeMarkupForCost(cleanKey, baseCost)
      : { markup_type: 'none', markup_rate: 0, markup_amount: 0, total_charge: baseCost ?? 0 };
    const subtypes = cap.subtypes?.map((st) => {
      const stBase = Math.round(Number(st.wholesale_cost || 0) * 100) / 100;
      const stMk = computeMarkupForCost(cleanKey, stBase);
      return {
        key: st.key,
        label: st.label,
        description: st.description,
        wholesale_cost: stBase,
        provider_cost: isSuperAdmin ? stBase : stMk.total_charge,
        price: stMk.total_charge,
        ...(isSuperAdmin ? {
          base_provider_cost: stBase,
          markup_amount: stMk.markup_amount,
          total_charge: stMk.total_charge,
        } : {}),
      };
    });

    const opt: any = {
      provider_id: pid,
      provider_name: cap.provider_name,
      provider_endpoint: cap.endpoint || '',
      fulfilment_mode: pid === 'hambak_manual' ? 'internal_manual' : (srv.fulfilment_mode || 'provider_instant'),
      cost_source: pid === 'hambak_manual' ? 'internal_manual_cost' : 'provider_service_mapping',
      supported: cap.supported,
      configured: cap.configured,
      is_active: cap.is_active,
      selectable: cap.selectable,
      executable: cap.selectable,
      reason_tag: cap.reason_tag,
      unavailable_reason: cap.reason_detail,
      provider_cost: baseCost !== null ? (isSuperAdmin ? baseCost : markup.total_charge) : null,
      wholesale_cost: baseCost,
      price: baseCost !== null ? markup.total_charge : null,
      currency: 'NGN',
      is_default: pid === defaultPid,
      subtypes,
    };
    if (isSuperAdmin && baseCost !== null) {
      opt.base_provider_cost = baseCost;
      opt.markup_type = markup.markup_type;
      opt.markup_rate = markup.markup_rate;
      opt.markup_amount = markup.markup_amount;
      opt.total_charge = markup.total_charge;
    }
    return opt;
  });

  options.sort((a, b) => {
    if (a.is_default !== b.is_default) return a.is_default ? -1 : 1;
    if (a.executable !== b.executable) return a.executable ? -1 : 1;
    if (a.supported !== b.supported) return a.supported ? -1 : 1;
    return Number(a.price ?? Number.MAX_SAFE_INTEGER) - Number(b.price ?? Number.MAX_SAFE_INTEGER);
  });

  return options;
}

function resolveStrictProviderCost(serviceKey: string, providerIdOverride?: string | null, subType?: string | null) {
  const srv = findIdentityService(serviceKey);
  if (!srv) {
    throw new Error(`Provider routing for '${serviceKey}' is not configured.`);
  }
  const cleanKey = String(srv.key || srv.service_key || serviceKey).toLowerCase();
  const catCode = String(srv.category_code || mapCategoryToCode(srv.category) || '').toLowerCase();
  const pid = String(providerIdOverride || srv.provider || '2sureverify').toLowerCase().trim();

  if (isManualOnlyService(cleanKey, catCode) && pid !== 'hambak_manual') {
    throw new Error(`Service '${cleanKey}' uses internal manual fulfilment only.`);
  }

  if (pid === 'hambak_manual' || (!providerIdOverride && srv.fulfilment_mode === 'internal_manual')) {
    const manualCost = Math.round(Math.max(0, Number(srv.internal_fulfilment_cost ?? srv.wholesale_cost ?? 0)) * 100) / 100;
    if (manualCost <= 0) {
      throw new Error(`Internal fulfilment cost for '${cleanKey}' cannot be reliably determined.`);
    }
    const markup = computeMarkupForCost(cleanKey, manualCost);
    return {
      service_key: cleanKey,
      service_name: srv.name,
      provider_id: 'hambak_manual',
      provider_name: 'HAMBAK Manual Fulfilment Desk',
      provider_endpoint: `internal://manual/${cleanKey}`,
      unit_cost: manualCost,
      base_provider_cost: manualCost,
      markup_type: markup.markup_type,
      markup_rate: markup.markup_rate,
      markup_amount: markup.markup_amount,
      total_charge: markup.total_charge,
      cost_source: 'internal_manual_cost',
      fulfilment_mode: 'internal_manual',
      supports_subtypes: false,
      subtypes: [] as any[],
    };
  }

  const cap = getProviderServiceCapability(pid, srv, db.data);
  if (!cap.selectable) {
    throw new Error(cap.reason_detail || `Provider '${pid}' cannot execute '${cleanKey}' (${cap.reason_tag || 'Unavailable'}).`);
  }

  let effectiveCost = cap.wholesale_cost !== null && cap.wholesale_cost !== undefined
    ? Math.round(Number(cap.wholesale_cost) * 100) / 100
    : 0;

  if (subType && cap.subtypes && cap.subtypes.length > 0) {
    const cleanSub = String(subType).trim().toLowerCase();
    const matchedSub = cap.subtypes.find((s) => s.key.toLowerCase() === cleanSub);
    if (matchedSub && Number(matchedSub.wholesale_cost) > 0) {
      effectiveCost = Math.round(Number(matchedSub.wholesale_cost) * 100) / 100;
    }
  }

  if (effectiveCost <= 0) {
    throw new Error(`Actual provider API cost for '${cleanKey}' on provider '${pid}' is not configured.`);
  }
  const markup = computeMarkupForCost(cleanKey, effectiveCost);
  return {
    service_key: cleanKey,
    service_name: srv.name,
    provider_id: pid,
    provider_name: cap.provider_name || pid,
    provider_endpoint: String(cap.endpoint || srv.endpoint || ''),
    unit_cost: effectiveCost,
    base_provider_cost: effectiveCost,
    markup_type: markup.markup_type,
    markup_rate: markup.markup_rate,
    markup_amount: markup.markup_amount,
    total_charge: markup.total_charge,
    cost_source: 'provider_service_mapping',
    fulfilment_mode: srv.fulfilment_mode || 'provider_instant',
    supports_subtypes: Boolean(cap.subtypes && cap.subtypes.length > 0),
    subtypes: cap.subtypes || [],
  };
}

function getOpsWalletSummary(userId: string) {
  const w = getOrCreateOpsWallet(userId);
  const d: any = db.data;
  const pendingReqs = d.admin_ops_funding_requests.filter((r: any) => r.wallet_id === w.id && r.status === 'PENDING');
  const txs = d.admin_ops_transactions.filter((t: any) => t.wallet_id === w.id);
  return {
    ...w,
    balance: Number(w.balance || 0),
    total_approved_funding: Number(w.total_approved_funding || 0),
    total_expenditure: Number(w.total_expenditure || 0),
    total_refunded: Number(w.total_refunded || 0),
    pending_funding_count: pendingReqs.length,
    pending_funding_amount: pendingReqs.reduce((s: number, r: any) => s + Number(r.amount || 0), 0),
    total_transactions: txs.length,
    completed_transactions: txs.filter((t: any) => t.status === 'completed').length,
    pending_transactions: txs.filter((t: any) => t.status === 'pending' || t.status === 'processing').length,
    failed_transactions: txs.filter((t: any) => t.status === 'failed' || t.status === 'refunded').length,
  };
}

function debitOpsWallet(userId: string, amount: number, category: string, reference: string, description: string, spec: any, metadata: Record<string, any> = {}) {
  const w = getOrCreateOpsWallet(userId);
  const amt = Math.round(Number(amount || 0) * 100) / 100;
  if (amt <= 0) throw new Error('Provider API cost must be greater than zero.');
  if (w.status !== 'active') throw new Error(`Admin Operations Wallet is ${w.status}.`);
  const before = Math.round(Number(w.balance || 0) * 100) / 100;
  if (before < amt) {
    throw new Error(
      `Insufficient Admin Operations Wallet balance. Available: ₦${before.toLocaleString('en-NG', { minimumFractionDigits: 2 })}, Provider Cost: ₦${amt.toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Please request funding from a Super Admin.`
    );
  }
  const after = Math.round((before - amt) * 100) / 100;
  w.balance = after;
  w.total_expenditure = Math.round((Number(w.total_expenditure || 0) + amt) * 100) / 100;
  w.ledger_version = Number(w.ledger_version || 0) + 1;
  w.updated_at = new Date().toISOString();

  const d: any = db.data;
  const txId = `opstx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const baseUnit = Number(spec?.base_provider_cost ?? amt);
  const markupUnit = Number(spec?.markup_amount ?? 0);
  const totalUnit = baseUnit + markupUnit;
  const qty = totalUnit > 0 && Math.abs(amt - totalUnit) > 0.01 ? amt / totalUnit : 1;
  const recordedBase = Math.round(baseUnit * qty * 100) / 100;
  const recordedMarkup = Math.round(Math.max(0, amt - recordedBase) * 100) / 100;

  d.admin_ops_transactions.unshift({
    id: txId,
    reference,
    wallet_id: w.id,
    user_id: userId,
    execution_context: 'ADMIN_INTERNAL',
    domain: category,
    service_key: spec?.service_key || category,
    service_name: spec?.service_name || category,
    provider_id: spec?.provider_id || 'unknown',
    provider_service_id: spec?.provider_endpoint || spec?.service_key || category,
    provider_cost: recordedBase,
    actual_provider_cost: recordedBase,
    markup_type: recordedMarkup > 0 ? spec?.markup_type || 'fixed' : 'none',
    markup_rate: recordedMarkup > 0 ? Number(spec?.markup_rate || 0) : 0,
    markup_amount: recordedMarkup,
    total_charged: amt,
    wallet_debited: amt,
    refund_amount: 0,
    provider_cost_refunded: 0,
    markup_refunded: 0,
    company_profit_realized: recordedMarkup,
    cost_source: spec?.cost_source || 'provider_service_mapping',
    status: 'completed',
    masked_identifier: metadata.masked_identifier || null,
    metadata,
    created_at: now,
    updated_at: now,
  });

  d.admin_ops_wallet_ledger.unshift({
    id: `opsl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    wallet_id: w.id,
    user_id: userId,
    entry_type: 'DEBIT',
    amount: amt,
    balance_before: before,
    balance_after: after,
    reference,
    category,
    execution_context: 'ADMIN_INTERNAL',
    provider_id: spec?.provider_id || null,
    service_key: spec?.service_key || null,
    ops_tx_id: txId,
    description: `[ADMIN_INTERNAL] ${description}`,
    created_at: now,
  });
  db.saveDatabase();
  return { opsTxId: txId, balance_before: before, balance_after: after };
}

function refundOpsWallet(opsTxId: string, amount: number, refundRef: string, reason: string) {
  ensureOpsStores();
  const d: any = db.data;
  const tx = d.admin_ops_transactions.find((t: any) => t.id === opsTxId);
  if (!tx || tx.status === 'refunded') return null;
  const w = d.admin_ops_wallets.find((wl: any) => wl.id === tx.wallet_id);
  if (!w) return null;

  const amt = Math.min(Math.round(amount * 100) / 100, Number(tx.wallet_debited || 0));
  const before = Math.round(Number(w.balance || 0) * 100) / 100;
  const after = Math.round((before + amt) * 100) / 100;
  w.balance = after;
  w.total_refunded = Math.round((Number(w.total_refunded || 0) + amt) * 100) / 100;
  w.ledger_version = Number(w.ledger_version || 0) + 1;
  w.updated_at = new Date().toISOString();

  tx.status = 'refunded';
  tx.refund_amount = amt;
  tx.provider_cost_refunded = Number(tx.provider_cost || 0);
  tx.markup_refunded = Number(tx.markup_amount || 0);
  tx.company_profit_realized = 0;
  tx.updated_at = new Date().toISOString();

  d.admin_ops_wallet_ledger.unshift({
    id: `opsl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    wallet_id: w.id,
    user_id: w.user_id,
    entry_type: 'REFUND',
    amount: amt,
    balance_before: before,
    balance_after: after,
    reference: refundRef,
    category: 'service_refund',
    execution_context: 'ADMIN_INTERNAL',
    provider_id: tx.provider_id,
    service_key: tx.service_key,
    ops_tx_id: opsTxId,
    description: `[ADMIN_INTERNAL REFUND] ${reason}`,
    created_at: new Date().toISOString(),
  });
  db.saveDatabase();
  return { balance_after: after, refund_reference: refundRef };
}

function enrichServiceWithOpsPricing(raw: any, isSuperAdmin: boolean) {
  const sk = String(raw.service_key || raw.key || '');
  const providerOptions = listProviderCostOptions(sk, isSuperAdmin, raw.provider_id || raw.provider);
  let resolved: any = null;
  let costError: string | null = null;
  try {
    resolved = resolveStrictProviderCost(sk, raw.provider_id || raw.provider);
  } catch (e: any) {
    costError = e?.message || 'Provider cost unavailable';
  }
  const activeOption = resolved
    ? providerOptions.find(o => o.provider_id === resolved.provider_id) || providerOptions[0]
    : providerOptions[0];
  const opsPrice = resolved ? resolved.total_charge : activeOption?.price ? activeOption.price : 0;
  const costConfigured = Boolean(resolved && opsPrice > 0);

  return {
    ...raw,
    price: opsPrice,
    selling_price: opsPrice,
    provider_cost: resolved ? (isSuperAdmin ? resolved.base_provider_cost : resolved.total_charge) : null,
    selected_provider_id: resolved?.provider_id || activeOption?.provider_id || raw.provider_id || raw.provider || null,
    provider_id: resolved?.provider_id || activeOption?.provider_id || raw.provider_id || raw.provider || null,
    provider_options: providerOptions,
    supports_subtypes: Boolean(activeOption?.subtypes && activeOption.subtypes.length > 0),
    subtype_options: activeOption?.subtypes || [],
    cost_configured: costConfigured,
    cost_error: costError,
    execution_context: 'ADMIN_INTERNAL',
  };
}

// ---------------------------------------------------------------------------
// WALLET, PRICING CATALOG, FUNDING, ACCOUNTING, MARKUP & DAILY REPORT
// ---------------------------------------------------------------------------
adminOpsRouter.get('/wallet', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  const wallet = getOpsWalletSummary(req.user.id);
  const isSuper = isSuperAdminRole(req.user);
  const entryType = String(req.query.entry_type || '').toUpperCase();
  let ledger = (db.data as any).admin_ops_wallet_ledger.filter((l: any) => isSuper || l.user_id === req.user.id);
  if (entryType) ledger = ledger.filter((l: any) => l.entry_type === entryType);
  res.json({ success: true, wallet, ledger });
});

adminOpsRouter.get('/wallet/summary', requireOpsActor, (req: any, res) => {
  const summary = getOpsWalletSummary(req.user.id);
  res.json({
    success: true,
    wallet_id: summary.id,
    wallet_code: summary.wallet_code,
    balance: summary.balance,
    currency: summary.currency,
    status: summary.status,
    totalSpent: summary.total_expenditure,
    totalFunded: summary.total_approved_funding,
    pendingFunding: summary.pending_funding_amount,
    transactionCount: summary.total_transactions,
    recentTransactions: [],
    activeGateway: 'admin_ops_wallet',
    availableGateways: [],
    bankDetails: {
      accountName: 'Admin Operations Wallet',
      bank: 'Internal Operations Ledger',
      accountNumber: summary.wallet_code,
    },
    execution_context: 'ADMIN_INTERNAL',
  });
});

adminOpsRouter.get('/pricing', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  const isSuper = isSuperAdminRole(req.user);
  const services = (db.data.identity_services || [])
    .filter((s: any) => s.enabled !== false && isNinBvnServiceKey(s.key || s.service_key || ''))
    .map((s: any) => {
      const sk = s.key || s.service_key;
      const providerOptions = listProviderCostOptions(sk, isSuper, s.provider);
      try {
        const resolved = resolveStrictProviderCost(sk);
        const activeOption = providerOptions.find((o) => o.provider_id === resolved.provider_id);
        const item: any = {
          service_key: sk,
          name: s.name,
          category_code: s.category_code || mapCategoryToCode(s.category),
          provider_id: resolved.provider_id,
          provider_name: resolved.provider_name,
          provider_endpoint: resolved.provider_endpoint,
          provider_cost: isSuper ? resolved.base_provider_cost : resolved.total_charge,
          currency: 'NGN',
          cost_source: resolved.cost_source,
          provider_options: providerOptions,
          supports_subtypes: Boolean(activeOption?.subtypes && activeOption.subtypes.length > 0),
          subtype_options: activeOption?.subtypes || [],
          executable: true,
          error: null,
        };
        if (isSuper) {
          item.base_provider_cost = resolved.base_provider_cost;
          item.markup_type = resolved.markup_type;
          item.markup_rate = resolved.markup_rate;
          item.markup_amount = resolved.markup_amount;
          item.total_charge = resolved.total_charge;
        }
        return item;
      } catch (e: any) {
        return {
          service_key: sk,
          name: s.name,
          category_code: s.category_code || mapCategoryToCode(s.category),
          provider_id: s.provider || '',
          provider_name: s.provider || '',
          provider_endpoint: '',
          provider_cost: null,
          currency: 'NGN',
          cost_source: 'unavailable',
          provider_options: providerOptions,
          supports_subtypes: false,
          subtype_options: [],
          executable: false,
          error: e?.message || 'Unavailable',
        };
      }
    });

  res.json({
    success: true,
    execution_context: 'ADMIN_INTERNAL',
    pricing_mode: isSuper ? 'provider_api_cost_with_markup' : 'operations_rate',
    services,
  });
});

adminOpsRouter.get('/ledger', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  const isSuper = isSuperAdminRole(req.user);
  let rows = (db.data as any).admin_ops_wallet_ledger.filter((l: any) => isSuper || l.user_id === req.user.id);
  if (req.query.entry_type) rows = rows.filter((l: any) => l.entry_type === String(req.query.entry_type).toUpperCase());
  res.json({ success: true, ledger: rows });
});

adminOpsRouter.get('/transactions', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  const isSuper = isSuperAdminRole(req.user);
  let rows = (db.data as any).admin_ops_transactions.filter((t: any) => isSuper || t.user_id === req.user.id);
  if (req.query.service_key) rows = rows.filter((t: any) => t.service_key === req.query.service_key);
  if (req.query.status) rows = rows.filter((t: any) => t.status === String(req.query.status).toLowerCase());
  res.json({ success: true, transactions: rows });
});

adminOpsRouter.get('/funding-requests', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  const isSuper = isSuperAdminRole(req.user);
  let rows = (db.data as any).admin_ops_funding_requests.filter((r: any) => isSuper || r.requested_by === req.user.id);
  if (req.query.status) rows = rows.filter((r: any) => r.status === String(req.query.status).toUpperCase());
  res.json({ success: true, requests: rows });
});

adminOpsRouter.post('/funding-requests', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  const amount = Math.round(Number(req.body?.amount || 0) * 100) / 100;
  const reason = String(req.body?.reason || '').trim();
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(422).json({ success: false, error: 'Funding amount must be greater than zero.' });
  }
  if (reason.length < 5) {
    return res.status(422).json({ success: false, error: 'Funding reason must be at least 5 characters.' });
  }
  const wallet = getOrCreateOpsWallet(req.user.id);
  const now = new Date().toISOString();
  const reqObj = {
    id: `opsreq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    request_reference: `OPSF-${Date.now().toString().slice(-6)}`,
    wallet_id: wallet.id,
    wallet_code: wallet.wallet_code,
    requested_by: req.user.id,
    requester_name: req.user.full_name,
    requester_email: req.user.email,
    amount,
    reason,
    status: 'PENDING',
    created_at: now,
    updated_at: now,
  };
  (db.data as any).admin_ops_funding_requests.unshift(reqObj);
  db.saveDatabase();
  res.status(201).json({ success: true, request: reqObj });
});

adminOpsRouter.post('/funding-requests/:id/approve', requireSuperAdminActor, (req: any, res) => {
  ensureOpsStores();
  const d: any = db.data;
  const target = d.admin_ops_funding_requests.find((r: any) => r.id === req.params.id);
  if (!target) return res.status(404).json({ success: false, error: 'Funding request not found.' });
  if (String(target.requested_by) === String(req.user.id)) {
    return res.status(403).json({ success: false, error: 'An administrator cannot approve their own funding request.' });
  }
  if (target.status !== 'PENDING') {
    return res.status(409).json({ success: false, error: `Funding request already ${target.status}.` });
  }
  const source = String(req.body?.funding_source || '').trim();
  const ref = String(req.body?.funding_reference || '').trim();
  if (source.length < 3 || ref.length < 4) {
    return res.status(422).json({ success: false, error: 'Funding source and reference are required.' });
  }
  const wallet = d.admin_ops_wallets.find((w: any) => w.id === target.wallet_id);
  if (!wallet) return res.status(404).json({ success: false, error: 'Target Operations Wallet not found.' });
  const before = Number(wallet.balance || 0);
  const after = Math.round((before + Number(target.amount)) * 100) / 100;
  wallet.balance = after;
  wallet.total_approved_funding = Math.round((Number(wallet.total_approved_funding || 0) + Number(target.amount)) * 100) / 100;
  wallet.ledger_version = Number(wallet.ledger_version || 0) + 1;
  wallet.updated_at = new Date().toISOString();

  target.status = 'APPROVED';
  target.approved_by = req.user.id;
  target.approver_email = req.user.email;
  target.funding_source = source;
  target.funding_reference = ref;
  target.reviewed_at = new Date().toISOString();

  d.admin_ops_wallet_ledger.unshift({
    id: `opsl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    wallet_id: wallet.id,
    user_id: target.requested_by,
    entry_type: 'CREDIT',
    amount: Number(target.amount),
    balance_before: before,
    balance_after: after,
    reference: `OPSCR-${target.request_reference}`,
    category: 'approved_funding',
    execution_context: 'ADMIN_INTERNAL',
    description: `Approved Ops Funding (${source} / Ref: ${ref})`,
    created_at: new Date().toISOString(),
  });
  db.saveDatabase();
  res.json({ success: true, request: target, wallet_balance_after: after });
});

adminOpsRouter.post('/funding-requests/:id/reject', requireSuperAdminActor, (req: any, res) => {
  ensureOpsStores();
  const d: any = db.data;
  const target = d.admin_ops_funding_requests.find((r: any) => r.id === req.params.id);
  if (!target) return res.status(404).json({ success: false, error: 'Funding request not found.' });
  if (String(target.requested_by) === String(req.user.id)) {
    return res.status(403).json({ success: false, error: 'An administrator cannot review their own funding request.' });
  }
  if (target.status !== 'PENDING') {
    return res.status(409).json({ success: false, error: `Funding request already ${target.status}.` });
  }
  const reason = String(req.body?.rejection_reason || req.body?.reason || '').trim();
  if (reason.length < 4) return res.status(422).json({ success: false, error: 'Rejection reason is required.' });
  target.status = 'REJECTED';
  target.rejected_by = req.user.id;
  target.rejector_email = req.user.email;
  target.rejection_reason = reason;
  target.reviewed_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, request: target });
});

adminOpsRouter.get('/accounting', requireSuperAdminActor, (_req: any, res) => {
  ensureOpsStores();
  const d: any = db.data;
  const reqs = d.admin_ops_funding_requests;
  const ledger = d.admin_ops_wallet_ledger;
  const txs = d.admin_ops_transactions;
  const wallets = d.admin_ops_wallets;

  const credits = ledger.filter((l: any) => l.entry_type === 'CREDIT').reduce((s: number, l: any) => s + Number(l.amount || 0), 0);
  const debits = ledger.filter((l: any) => l.entry_type === 'DEBIT').reduce((s: number, l: any) => s + Number(l.amount || 0), 0);
  const refunds = ledger.filter((l: any) => l.entry_type === 'REFUND').reduce((s: number, l: any) => s + Number(l.amount || 0), 0);
  const actualBalance = wallets.reduce((s: number, w: any) => s + Number(w.balance || 0), 0);
  const expectedBalance = Math.round((credits - debits + refunds) * 100) / 100;

  res.json({
    success: true,
    summary: {
      funding_requests_total: reqs.length,
      approved_funding_count: reqs.filter((r: any) => r.status === 'APPROVED').length,
      approved_funding_amount: reqs.filter((r: any) => r.status === 'APPROVED').reduce((s: number, r: any) => s + Number(r.amount || 0), 0),
      rejected_funding_count: reqs.filter((r: any) => r.status === 'REJECTED').length,
      rejected_funding_amount: reqs.filter((r: any) => r.status === 'REJECTED').reduce((s: number, r: any) => s + Number(r.amount || 0), 0),
      pending_funding_count: reqs.filter((r: any) => r.status === 'PENDING').length,
      pending_funding_amount: reqs.filter((r: any) => r.status === 'PENDING').reduce((s: number, r: any) => s + Number(r.amount || 0), 0),
      total_wallet_credits: credits,
      total_wallet_debits: debits,
      total_wallet_refunds: refunds,
      successful_nin_transactions: txs.filter((t: any) => t.status === 'completed' && !String(t.service_key || '').startsWith('bvn_')).length,
      successful_bvn_transactions: txs.filter((t: any) => t.status === 'completed' && String(t.service_key || '').startsWith('bvn_')).length,
      failed_transactions: txs.filter((t: any) => t.status === 'failed' || t.status === 'refunded').length,
      refunded_transactions: txs.filter((t: any) => t.status === 'refunded').length,
      total_refund_amount: txs.reduce((s: number, t: any) => s + Number(t.refund_amount || 0), 0),
      gross_provider_costs: txs.reduce((s: number, t: any) => s + Number(t.provider_cost || 0), 0),
      total_company_markup: txs.reduce((s: number, t: any) => s + Number(t.markup_amount || 0), 0),
      total_provider_cost_refunded: txs.reduce((s: number, t: any) => s + Number(t.provider_cost_refunded || 0), 0),
      total_markup_refunded: txs.reduce((s: number, t: any) => s + Number(t.markup_refunded || 0), 0),
      realized_company_profit: txs.reduce((s: number, t: any) => s + Number(t.company_profit_realized || 0), 0),
      actual_provider_expenditure: txs.filter((t: any) => t.status !== 'refunded' && t.status !== 'failed').reduce((s: number, t: any) => s + Number(t.provider_cost || 0), 0),
      current_total_wallet_balance: actualBalance,
    },
    reconciliation: {
      expected_balance: expectedBalance,
      actual_balance: actualBalance,
      variance: Math.round((actualBalance - expectedBalance) * 100) / 100,
      balanced: Math.abs(actualBalance - expectedBalance) < 0.01,
      global_credits: credits,
      global_debits: debits,
      global_refunds: refunds,
    },
    wallets,
    per_admin: [],
    service_breakdown: [],
  });
});

adminOpsRouter.get('/accounting/export', requireSuperAdminActor, (_req: any, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.send('Reference,Execution Context,Domain,Service Key,Provider,Provider Cost (NGN),Status\n');
});

adminOpsRouter.get('/markup-settings', requireSuperAdminActor, (_req: any, res) => {
  ensureOpsStores();
  res.json({ success: true, settings: (db.data as any).admin_ops_markup_settings });
});

adminOpsRouter.put('/markup-settings', requireSuperAdminActor, (req: any, res) => {
  ensureOpsStores();
  const s = (db.data as any).admin_ops_markup_settings;
  s.enabled = Boolean(req.body?.enabled);
  s.markup_type = ['none', 'fixed', 'percentage'].includes(req.body?.markup_type) ? req.body.markup_type : 'none';
  s.fixed_amount = Math.max(0, Number(req.body?.fixed_amount || 0));
  s.percentage_rate = Math.max(0, Math.min(500, Number(req.body?.percentage_rate || 0)));
  s.updated_by = req.user.id;
  s.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, settings: s });
});

adminOpsRouter.put('/markup-settings/services/:serviceKey', requireSuperAdminActor, (req: any, res) => {
  ensureOpsStores();
  const sk = String(req.params.serviceKey || '').toLowerCase().trim();
  const s = (db.data as any).admin_ops_markup_settings;
  const idx = s.service_overrides.findIndex((o: any) => o.service_key === sk);
  const entry = {
    service_key: sk,
    markup_type: req.body?.markup_type || 'inherit',
    fixed_amount: Math.max(0, Number(req.body?.fixed_amount || 0)),
    percentage_rate: Math.max(0, Math.min(500, Number(req.body?.percentage_rate || 0))),
    is_active: req.body?.is_active !== false,
    updated_at: new Date().toISOString(),
  };
  if (idx >= 0) s.service_overrides[idx] = entry;
  else s.service_overrides.push(entry);
  db.saveDatabase();
  res.json({ success: true, settings: s });
});

adminOpsRouter.get('/daily-report/settings', requireSuperAdminActor, (_req: any, res) => {
  ensureOpsStores();
  res.json({ success: true, settings: (db.data as any).admin_ops_daily_report_settings });
});

adminOpsRouter.put('/daily-report/settings', requireSuperAdminActor, (req: any, res) => {
  ensureOpsStores();
  const s = (db.data as any).admin_ops_daily_report_settings;
  s.daily_report_enabled = Boolean(req.body?.daily_report_enabled);
  s.daily_report_email = String(req.body?.daily_report_email || s.daily_report_email).trim();
  s.updated_at = new Date().toISOString();
  db.saveDatabase();
  res.json({ success: true, settings: s });
});

adminOpsRouter.get('/daily-report/logs', requireSuperAdminActor, (_req: any, res) => {
  ensureOpsStores();
  res.json({ success: true, logs: (db.data as any).admin_ops_daily_report_logs });
});

adminOpsRouter.post('/daily-report/send-now', requireSuperAdminActor, (req: any, res) => {
  ensureOpsStores();
  const settings = (db.data as any).admin_ops_daily_report_settings;
  const recipient = String(req.body?.recipient_email || settings.daily_report_email || 'admin@hambaktech.com.ng');
  const log = {
    id: `rpt_${Date.now()}`,
    report_date: req.body?.date || new Date().toISOString().slice(0, 10),
    recipient_email: recipient,
    trigger_mode: 'manual',
    status: 'sent',
    sent_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  };
  (db.data as any).admin_ops_daily_report_logs.unshift(log);
  db.saveDatabase();
  res.json({ success: true, recipient, log });
});

// ---------------------------------------------------------------------------
// WORKBENCH CATALOGS (ADMIN_INTERNAL provider API cost mode)
// ---------------------------------------------------------------------------
adminOpsRouter.get('/verification/services', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  getOrCreateOpsWallet(req.user.id);
  const isSuper = isSuperAdminRole(req.user);

  const services = (db.data.identity_services || [])
    .filter((s: any) => s.enabled !== false)
    .map((s: any) =>
      enrichServiceWithOpsPricing(
        {
          key: s.key,
          service_key: s.key,
          name: s.name,
          category: s.category,
          required_fields: s.required_fields,
          description: s.description,
          slip_type_supported: s.slip_type_supported,
          fulfilment_mode: s.fulfilment_mode,
          provider: s.provider,
          provider_id: s.provider,
        },
        isSuper
      )
    );

  const categories = {
    nin_verification: services.filter((s: any) => s.category === 'NIN Verification'),
    bvn_verification: services.filter((s: any) => s.category === 'BVN Verification'),
    nin_modification: services.filter((s: any) => s.category === 'NIN Modification'),
    personalisation: services.filter((s: any) => s.category === 'Personalisation'),
    enrolment: services.filter((s: any) => s.category === 'Enrolment'),
    additional_services: services.filter((s: any) => s.category === 'Additional Services'),
  };

  // In ADMIN_INTERNAL mode, slip templates NEVER carry retail customer prices (₦200/₦250/etc.)
  const activeTemplates = db.getSlipTemplates(true);
  res.json({
    success: true,
    execution_context: 'ADMIN_INTERNAL',
    services,
    categories,
    slipTypes: activeTemplates.map(t => ({
      id: (t as any).slip_code || t.id,
      name: t.name,
      price: 0,
      description: t.description,
    })),
    slipTemplates: activeTemplates.map(t => ({
      ...t,
      price: 0,
      is_demo_preview: true,
      watermark_notice: 'SAMPLE PREVIEW ONLY - Not actual identity record',
    })),
  });
});

adminOpsRouter.get('/banks/modification', requireOpsActor, (_req: any, res) => {
  ensureOpsStores();
  const rows = (db.data.modification_bvn_types || [])
    .filter((t: any) => t.is_active !== false)
    .map((t: any) => ({
      bank_name: t.enrollment_type,
      price: Number(t.wholesale_cost || 0),
      wholesale_cost: Number(t.wholesale_cost || 0),
    }));
  res.json({ success: true, data: rows, execution_context: 'ADMIN_INTERNAL' });
});

adminOpsRouter.get('/modifications/services', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  getOrCreateOpsWallet(req.user.id);
  const isSuper = isSuperAdminRole(req.user);

  const mods = (db.data.identity_services || []).filter((s: any) => {
    const code = s.category_code || mapCategoryToCode(s.category);
    return code === 'nin_modification' || code === 'bvn_modification';
  });

  const formatItem = (s: any) => {
    const sk = s.key || s.service_key;
    const isBvn = sk.includes('bvn') || s.category_code === 'bvn_modification';
    return enrichServiceWithOpsPricing(
      {
        id: s.id || `srv_${sk}`,
        key: sk,
        service_key: sk,
        category: isBvn ? 'bvn_modification' : 'nin_modification',
        identity_domain: isBvn ? 'BVN' : 'NIN',
        name: s.name,
        description: s.description || '',
        is_active: s.enabled !== false,
        enabled: s.enabled !== false,
        verified_provider_service: true,
        processing_type: s.fulfilment_mode === 'provider_instant' ? 'instant' : 'manual',
        manual_label: s.manual_label || 'HAMBAK MANUAL Desk',
        estimated_turnaround: s.estimated_turnaround || '1 – 3 Business Days',
        required_fields: s.required_fields || (isBvn ? ['bvn', 'enrollment_type'] : ['nin']),
        required_documents: s.required_documents || [{ key: 'supporting_id', label: 'Valid Supporting ID / Affidavit', required: false }],
        form_schema: s.form_schema || [{ key: isBvn ? 'bvn' : 'nin', label: isBvn ? '11-Digit BVN' : '11-Digit NIN', type: 'text', required: true }],
        fulfilment_mode: s.fulfilment_mode || 'internal_manual',
        provider_id: s.provider || 'hambak_manual',
        provider: s.provider || 'hambak_manual',
        sla_hours: s.sla_hours ?? 72,
      },
      isSuper
    );
  };

  const ninMod = mods.filter((s: any) => !String(s.key || '').includes('bvn') && s.category_code !== 'bvn_modification').map(formatItem);
  const bvnMod = mods.filter((s: any) => String(s.key || '').includes('bvn') || s.category_code === 'bvn_modification').map(formatItem);

  res.json({
    success: true,
    execution_context: 'ADMIN_INTERNAL',
    nin_modification: ninMod,
    bvn_modification: bvnMod,
    counts: { nin: ninMod.length, bvn: bvnMod.length },
  });
});

adminOpsRouter.get('/modifications/bvn-types', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  getOrCreateOpsWallet(req.user.id);
  const isSuper = isSuperAdminRole(req.user);
  const providerOptions = listProviderCostOptions('bvn_modification', isSuper, '2sureverify');
  const bvnTypes = (db.data.modification_bvn_types || [])
    .filter((t: any) => t.is_active !== false)
    .map((t: any) => {
      const baseCost = Number(t.wholesale_cost || 0);
      const markup = computeMarkupForCost('bvn_modification', baseCost);
      return {
        ...t,
        price: markup.total_charge,
        selling_price: markup.total_charge,
        provider_cost: isSuper ? baseCost : markup.total_charge,
        provider_options: providerOptions,
        selected_provider_id: '2sureverify',
        cost_configured: baseCost > 0,
        execution_context: 'ADMIN_INTERNAL',
      };
    });
  res.json({ success: true, bvn_types: bvnTypes, count: bvnTypes.length, execution_context: 'ADMIN_INTERNAL' });
});

adminOpsRouter.get('/enrolments/services', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  getOrCreateOpsWallet(req.user.id);
  const isSuper = isSuperAdminRole(req.user);
  const list = (db.data.identity_services || []).filter(
    (s: any) => s.category_code === 'enrolment' || String(s.category || '').toLowerCase() === 'enrolment'
  );
  const services = list.map((s: any) => {
    const sk = s.key || s.service_key;
    const isChild = sk.includes('child');
    return enrichServiceWithOpsPricing(
      {
        id: s.id || `srv_${sk}`,
        key: sk,
        service_key: sk,
        category: 'enrolment',
        identity_domain: 'NIN',
        enrolment_type: isChild ? 'NIN_CHILD' : 'NIN_ADULT',
        name: s.name,
        description: s.description || '',
        is_active: s.enabled !== false,
        enabled: s.enabled !== false,
        verified_provider_service: true,
        processing_type: 'manual',
        manual_label: s.manual_label || 'HAMBAK MANUAL Enrolment Desk',
        estimated_turnaround: s.estimated_turnaround || '2 – 5 Business Days',
        required_fields: s.required_fields || ['surname', 'first_name', 'date_of_birth'],
        required_documents: s.required_documents || [
          { key: 'birth_certificate', label: isChild ? 'Birth Certificate / Parent NIN' : 'Supporting Identity Document', required: false },
        ],
        form_schema: s.form_schema || [
          { key: 'surname', label: 'Surname', type: 'text', required: true },
          { key: 'first_name', label: 'First Name', type: 'text', required: true },
          { key: 'date_of_birth', label: 'Date of Birth', type: 'date', required: true },
          { key: 'phone_number', label: 'Contact Phone', type: 'text', required: true },
        ],
        sample_documents: (db.data.enrolment_samples || []).filter((sp: any) => sp.service_key === sk),
        provider_id: s.provider || 'hambak_manual',
        provider: s.provider || 'hambak_manual',
        fulfilment_mode: s.fulfilment_mode || 'internal_manual',
        sla_hours: s.sla_hours ?? 96,
      },
      isSuper
    );
  });
  res.json({ success: true, services, count: services.length, execution_context: 'ADMIN_INTERNAL' });
});

adminOpsRouter.get('/additional-services/catalog', requireOpsActor, (req: any, res) => {
  ensureOpsStores();
  getOrCreateOpsWallet(req.user.id);
  const isSuper = isSuperAdminRole(req.user);
  const all = (db.data.identity_services || []).filter((s: any) => {
    const code = s.category_code || mapCategoryToCode(s.category);
    return code === 'additional_services' || code === 'personalisation';
  });
  const services = all.map((s: any) => {
    const sk = s.key || s.service_key;
    return enrichServiceWithOpsPricing(
      {
        id: s.id || `srv_${sk}`,
        key: sk,
        service_key: sk,
        category: s.category_code || 'additional_services',
        name: s.name,
        description: s.description || '',
        is_active: s.enabled !== false,
        enabled: s.enabled !== false,
        verified_provider_service: true,
        processing_type: s.fulfilment_mode === 'provider_instant' ? 'instant' : 'manual',
        manual_label: s.manual_label || 'HAMBAK MANUAL Desk',
        estimated_turnaround: s.estimated_turnaround || '1 – 3 Business Days',
        required_fields: s.required_fields || ['tracking_id'],
        required_documents: s.required_documents || [],
        form_schema: s.form_schema || [{ key: 'tracking_id', label: 'Tracking ID / NIN', type: 'text', required: true }],
        provider_id: s.provider || '2sureverify',
        provider: s.provider || '2sureverify',
        fulfilment_mode: s.fulfilment_mode || 'provider_async',
        sla_hours: s.sla_hours ?? 72,
      },
      isSuper
    );
  });
  res.json({ success: true, services, count: services.length, unverified_services: [], execution_context: 'ADMIN_INTERNAL' });
});

// ---------------------------------------------------------------------------
// EXECUTION ROUTES (strictly debit/refund Operations Wallet at provider cost)
// ---------------------------------------------------------------------------
function checkPin(user: any, pin: any): string | null {
  if (!isValidPinHash(user?.transaction_pin_hash)) return null;
  const clean = String(pin || '').trim();
  if (!clean) return 'Transaction PIN is required.';
  if (!verifyPin(clean, user.transaction_pin_hash)) return 'Invalid transaction PIN.';
  return null;
}

adminOpsRouter.post('/verify', requireOpsActor, async (req: any, res) => {
  ensureOpsStores();
  const serviceKey = String(req.body?.serviceKey || req.body?.service_key || '').trim();
  const payload = req.body?.payload ? { ...req.body.payload } : { ...req.body };
  const requestedPid = String(req.body?.provider_id || payload?.provider_id || '').trim() || null;
  const consent = Boolean(req.body?.consent || req.body?.ndpr_consent);
  const pinErr = checkPin(req.user, req.body?.pin || req.body?.transaction_pin);
  if (pinErr) return res.status(400).json({ error: pinErr, requires_pin: true });
  if (!consent) return res.status(400).json({ error: 'Customer authorization consent is required.' });
  if (!serviceKey) return res.status(400).json({ error: 'Service key is required.' });

  const srv = findIdentityService(serviceKey);
  if (!srv || srv.enabled === false) return res.status(404).json({ error: `Service "${serviceKey}" is unavailable.` });

  let spec: any;
  try {
    spec = resolveStrictProviderCost(serviceKey, requestedPid);
  } catch (e: any) {
    return res.status(422).json({ error: e?.message || 'Unable to resolve provider API cost.' });
  }

  const ref = `OPS_VRF_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const searchVal = String(payload.nin || payload.bvn || payload.phone || payload.firstname || 'Request').trim();
  let debit: any;
  try {
    debit = debitOpsWallet(req.user.id, spec.total_charge, 'verification', ref, `${srv.name} (${spec.provider_id})`, spec, {
      masked_identifier: searchVal.slice(0, 3) + '****' + searchVal.slice(-4),
    });
  } catch (e: any) {
    return res.status(400).json({ error: e?.message || 'Insufficient Admin Operations Wallet balance.' });
  }

  if (spec.fulfilment_mode === 'internal_manual' || spec.provider_id === 'hambak_manual') {
    const rec = {
      id: `vrf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      user_id: req.user.id,
      type: srv.category,
      service_key: srv.key,
      search_value: searchVal,
      provider: 'hambak_manual',
      fulfilment_mode: 'internal_manual',
      cost: spec.total_charge,
      provider_cost: spec.base_provider_cost,
      status: 'pending' as const,
      reference: ref,
      slip_type: payload.slip_type || 'ninStandard',
      result: null,
      created_at: new Date().toISOString(),
    };
    db.data.verifications.unshift(rec);
    db.saveDatabase();
    return res.json({
      success: true,
      pending: true,
      status: 'pending',
      fulfilment_mode: 'internal_manual',
      execution_context: 'ADMIN_INTERNAL',
      reference: ref,
      newBalance: debit.balance_after,
      balance_after: debit.balance_after,
      recordId: rec.id,
      record: rec,
    });
  }

  const adapter = verificationManager.getProvider(spec.provider_id);
  const attempt = await adapter.executeService(srv.key, spec.provider_endpoint, payload, false);
  if (!attempt.success && !attempt.pending) {
    const rfd = refundOpsWallet(debit.opsTxId, spec.total_charge, `RFD_${ref}`, `Failed ${srv.name} on ${spec.provider_id}`);
    return res.status(502).json({
      success: false,
      error: sanitizeCustomerError(attempt.message),
      newBalance: rfd?.balance_after ?? debit.balance_after,
      balance_after: rfd?.balance_after ?? debit.balance_after,
    });
  }

  const rec: any = {
    id: `vrf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    user_id: req.user.id,
    type: srv.category,
    service_key: srv.key,
    search_value: searchVal,
    provider: spec.provider_id,
    provider_id: spec.provider_id,
    provider_reference: attempt.reference || ref,
    provider_transaction_id: attempt.transaction_id || null,
    fulfilment_mode: attempt.pending ? 'provider_async' : 'provider_instant',
    cost: spec.total_charge,
    provider_cost: spec.base_provider_cost,
    status: (attempt.pending ? 'pending' : 'completed') as 'pending' | 'completed',
    reference: ref,
    slip_type: payload.slip_type || 'ninStandard',
    result: attempt.data || null,
    raw_response: attempt.raw_response || attempt.data || null,
    created_at: new Date().toISOString(),
  };
  if (attempt.data) {
    extractAndPersistProviderArtifacts(rec, attempt.data, attempt.raw_response || attempt.data, 'verification');
  }
  db.data.verifications.unshift(rec);
  db.saveDatabase();
  return res.json({
    success: true,
    pending: Boolean(attempt.pending),
    status: rec.status,
    execution_context: 'ADMIN_INTERNAL',
    reference: ref,
    newBalance: debit.balance_after,
    balance_after: debit.balance_after,
    recordId: rec.id,
    record: rec,
    result: rec.result,
  });
});

adminOpsRouter.post('/modifications/submit', requireOpsActor, async (req: any, res) => {
  ensureOpsStores();
  const b = req.body || {};
  const pinErr = checkPin(req.user, b.pin || b.transaction_pin);
  if (pinErr) return res.status(400).json({ success: false, message: pinErr });
  const sk = String(b.service_key || '').trim();
  const requestedPid = String(b.provider_id || b.fields?.provider_id || '').trim() || null;
  const srv = findIdentityService(sk);
  if (!srv || srv.enabled === false) return res.status(404).json({ success: false, message: 'Modification service unavailable.' });

  let spec: any;
  try {
    spec = resolveStrictProviderCost(sk, requestedPid);
  } catch (e: any) {
    return res.status(422).json({ success: false, message: e?.message || 'Unable to resolve provider cost.' });
  }

  let charge = spec.total_charge;
  if (b.identity_type === 'BVN' && b.fields?.enrollment_type && spec.provider_id !== 'hambak_manual') {
    const bvnType = (db.data.modification_bvn_types || []).find((t: any) => t.enrollment_type === b.fields.enrollment_type);
    if (bvnType && Number(bvnType.wholesale_cost) > 0) {
      charge = computeMarkupForCost(sk, Number(bvnType.wholesale_cost)).total_charge;
    }
  }

  const ref = `OPS_MOD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  let debit: any;
  try {
    debit = debitOpsWallet(req.user.id, charge, 'modification', ref, `${srv.name} (${spec.provider_id})`, spec);
  } catch (e: any) {
    return res.status(400).json({ success: false, message: e?.message });
  }

  const record = {
    id: `mod_${Date.now()}`,
    request_number: ref,
    reference: ref,
    user_id: req.user.id,
    identity_type: b.identity_type === 'BVN' ? 'BVN' : 'NIN',
    service_key: sk,
    service_name: srv.name,
    customer_price: charge,
    provider_cost: spec.base_provider_cost,
    provider_id: spec.provider_id,
    fulfilment_mode: spec.fulfilment_mode,
    status: 'pending',
    created_at: new Date().toISOString(),
  };
  db.data.modification_requests!.unshift(record);
  db.saveDatabase();
  res.status(201).json({
    success: true,
    execution_context: 'ADMIN_INTERNAL',
    message: `${srv.name} submitted via ${spec.provider_id}.`,
    request: record,
    status: record.status,
    balance_after: debit.balance_after,
    newBalance: debit.balance_after,
  });
});

adminOpsRouter.post('/enrolments/submit', requireOpsActor, async (req: any, res) => {
  ensureOpsStores();
  const b = req.body || {};
  const pinErr = checkPin(req.user, b.pin || b.transaction_pin);
  if (pinErr) return res.status(400).json({ success: false, message: pinErr });
  const sk = String(b.service_key || '').trim();
  const requestedPid = String(b.provider_id || b.fields?.provider_id || '').trim() || null;
  const srv = findIdentityService(sk);
  if (!srv || srv.enabled === false) return res.status(404).json({ success: false, message: 'Enrolment service unavailable.' });

  let spec: any;
  try {
    spec = resolveStrictProviderCost(sk, requestedPid);
  } catch (e: any) {
    return res.status(422).json({ success: false, message: e?.message });
  }
  const ref = `OPS_ENR_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  let debit: any;
  try {
    debit = debitOpsWallet(req.user.id, spec.total_charge, 'enrolment', ref, `${srv.name} (${spec.provider_id})`, spec);
  } catch (e: any) {
    return res.status(400).json({ success: false, message: e?.message });
  }
  const order = {
    id: `enr_${Date.now()}`,
    order_number: ref,
    reference: ref,
    user_id: req.user.id,
    service_key: sk,
    service_name: srv.name,
    customer_price: spec.total_charge,
    provider_cost: spec.base_provider_cost,
    provider_id: spec.provider_id,
    status: 'pending',
    created_at: new Date().toISOString(),
  };
  db.data.enrolment_orders!.unshift(order);
  db.saveDatabase();
  res.status(201).json({
    success: true,
    execution_context: 'ADMIN_INTERNAL',
    message: `${srv.name} submitted.`,
    order,
    status: order.status,
    balance_after: debit.balance_after,
    newBalance: debit.balance_after,
  });
});

adminOpsRouter.post('/additional/submit', requireOpsActor, async (req: any, res) => {
  ensureOpsStores();
  const b = req.body || {};
  const pinErr = checkPin(req.user, b.pin || b.transaction_pin);
  if (pinErr) return res.status(400).json({ success: false, message: pinErr });
  const sk = String(b.service_key || '').trim();
  const requestedPid = String(b.provider_id || b.fields?.provider_id || '').trim() || null;
  const srv = findIdentityService(sk);
  if (!srv || srv.enabled === false) return res.status(404).json({ success: false, message: 'Service unavailable.' });

  const canonicalKey = String(srv.key || srv.service_key || sk).toLowerCase();
  const rawSubType = String(b.sub_type || b.fields?.sub_type || '').trim().toLowerCase();

  let spec: any;
  try {
    spec = resolveStrictProviderCost(sk, requestedPid, rawSubType || null);
  } catch (e: any) {
    return res.status(422).json({ success: false, message: e?.message });
  }

  const submittedFields: Record<string, any> = { ...(b.fields || {}) };
  if (spec.provider_id === '2sureverify') {
    if (canonicalKey === 'validation' || canonicalKey === 'nin_validation') {
      const valSub = rawSubType || 'fast';
      const validVal = TWOSUREVERIFY_VALIDATION_SUBTYPES.some((s) => s.key === valSub);
      if (!validVal) {
        return res.status(422).json({ success: false, message: 'Invalid 2SureVerify validation sub_type.' });
      }
      submittedFields.sub_type = valSub;
    } else if (canonicalKey === 'ipe_clearance') {
      const ipeSub = rawSubType || 'normal';
      const validIpe = TWOSUREVERIFY_IPE_SUBTYPES.some((s) => s.key === ipeSub);
      if (!validIpe) {
        return res.status(422).json({ success: false, message: 'Invalid 2SureVerify IPE clearance sub_type.' });
      }
      submittedFields.sub_type = ipeSub;
    }
  } else if (spec.provider_id === 'thegreendome') {
    delete submittedFields.sub_type;
    if (canonicalKey === 'ipe_clearance') {
      const trk = String(submittedFields.tracking_id || submittedFields.ticket_id || b.tracking_id || '').trim();
      if (trk) submittedFields.tracking_id = trk;
      delete submittedFields.ticket_id;
    }
  }

  const ref = `OPS_ADD_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  let debit: any;
  try {
    debit = debitOpsWallet(req.user.id, spec.total_charge, 'additional_service', ref, `${srv.name} (${spec.provider_id})`, spec);
  } catch (e: any) {
    return res.status(400).json({ success: false, message: e?.message });
  }

  let status: 'pending' | 'completed' = 'pending';
  let providerReference = ref;
  let providerTransactionId: string | null = null;
  let providerTrackingId: string | null = submittedFields.tracking_id || submittedFields.ticket_id || null;
  let rawProviderResponse: any = null;
  let resultDetails: any = null;

  if (spec.provider_id !== 'hambak_manual' && spec.fulfilment_mode !== 'internal_manual') {
    const adapter = verificationManager.getProvider(spec.provider_id);
    const attempt = await adapter.executeService(canonicalKey, spec.provider_endpoint, submittedFields, false);
    if (!attempt.success && !attempt.pending) {
      const rfd = refundOpsWallet(debit.opsTxId, spec.total_charge, `RFD_${ref}`, `Failed ${srv.name} on ${spec.provider_id}`);
      return res.status(502).json({
        success: false,
        message: sanitizeCustomerError(attempt.message),
        balance_after: rfd?.balance_after ?? debit.balance_after,
        newBalance: rfd?.balance_after ?? debit.balance_after,
      });
    }
    status = attempt.pending ? 'pending' : 'completed';
    providerReference = attempt.reference || ref;
    providerTransactionId = attempt.transaction_id || null;
    providerTrackingId = attempt.data?.tracking_id || attempt.reference || providerTrackingId;
    rawProviderResponse = attempt.raw_response || attempt.data || null;
    resultDetails = attempt.data || null;
  }

  const now = new Date().toISOString();
  const record: any = {
    id: `add_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    request_number: ref,
    reference: ref,
    user_id: req.user.id,
    service_key: canonicalKey,
    service_name: srv.name,
    submitted_fields: submittedFields,
    customer_price: spec.total_charge,
    provider_cost: spec.base_provider_cost,
    provider_id: spec.provider_id,
    fulfilment_mode: spec.fulfilment_mode,
    provider_reference: providerReference,
    provider_transaction_id: providerTransactionId,
    provider_tracking_id: providerTrackingId,
    raw_provider_response: rawProviderResponse,
    result_details: resultDetails,
    status,
    created_at: now,
    updated_at: now,
  };
  if (resultDetails) {
    extractAndPersistProviderArtifacts(record, resultDetails, rawProviderResponse || resultDetails, 'additional-services');
  }
  db.data.additional_service_orders!.unshift(record);
  db.saveDatabase();
  res.status(201).json({
    success: true,
    execution_context: 'ADMIN_INTERNAL',
    message: `${srv.name} submitted via ${spec.provider_id}.`,
    request: record,
    status: record.status,
    balance_after: debit.balance_after,
    newBalance: debit.balance_after,
  });
});

adminOpsRouter.post('/additional/validation/batch', requireOpsActor, async (req: any, res) => {
  ensureOpsStores();
  const b = req.body || {};
  if (!b.consent) return res.status(422).json({ success: false, message: 'Customer authorization consent is required.' });
  const pinErr = checkPin(req.user, b.pin || b.transaction_pin);
  if (pinErr) return res.status(400).json({ success: false, message: pinErr });
  const requestedPid = String(b.provider_id || '').trim() || null;

  const rawNins: string[] = Array.isArray(b.nins)
    ? b.nins
    : String(b.nins || '').split(/[\s,;]+/).filter(Boolean);
  const uniqueNins = Array.from(new Set(rawNins.map(x => x.replace(/\D/g, '')).filter(x => x.length === 11)));
  if (uniqueNins.length === 0) return res.status(422).json({ success: false, message: 'Provide at least one valid 11-digit NIN.' });

  const requestedSubType = String(b.sub_type || b.fields?.sub_type || '').trim().toLowerCase();
  let spec: any;
  try {
    spec = resolveStrictProviderCost('nin_validation', requestedPid, requestedSubType || null);
  } catch (e: any) {
    return res.status(422).json({ success: false, message: e?.message });
  }

  let validatedSubType: string | undefined;
  if (spec.provider_id === '2sureverify') {
    validatedSubType = requestedSubType || 'fast';
    if (!TWOSUREVERIFY_VALIDATION_SUBTYPES.some((s) => s.key === validatedSubType)) {
      return res.status(422).json({ success: false, message: 'Invalid 2SureVerify validation sub_type.' });
    }
  }

  const totalCost = Math.round(spec.total_charge * uniqueNins.length * 100) / 100;
  const ref = `OPS_VAL_${Date.now()}`;
  let debit: any;
  try {
    debit = debitOpsWallet(req.user.id, totalCost, 'additional_service', ref, `Batch NIN Validation x${uniqueNins.length} (${spec.provider_id})`, spec);
  } catch (e: any) {
    return res.status(400).json({ success: false, message: e?.message });
  }

  const adapter = spec.provider_id !== 'hambak_manual' ? verificationManager.getProvider(spec.provider_id) : null;
  const now = new Date().toISOString();
  let acceptedCount = 0;
  let failedCount = 0;
  const createdRequests: any[] = [];

  for (let i = 0; i < uniqueNins.length; i++) {
    const nin = uniqueNins[i];
    const itemRef = `${ref}_${String(i + 1).padStart(3, '0')}`;
    const payload: Record<string, any> = spec.provider_id === '2sureverify'
      ? { nin, sub_type: validatedSubType }
      : { nin };

    let status: 'pending' | 'completed' | 'failed' = 'pending';
    let providerRef = itemRef;
    let providerTxId: string | null = null;
    let rawResp: any = null;
    let resData: any = null;

    if (adapter) {
      const attempt = await adapter.executeService('validation', spec.provider_endpoint, payload, false);
      if (!attempt.success && !attempt.pending) {
        failedCount++;
        continue;
      }
      status = attempt.pending ? 'pending' : 'completed';
      providerRef = attempt.reference || itemRef;
      providerTxId = attempt.transaction_id || null;
      rawResp = attempt.raw_response || attempt.data || null;
      resData = attempt.data || null;
    }

    acceptedCount++;
    const rec: any = {
      id: `add_${Date.now()}_${i}`,
      request_number: itemRef,
      reference: itemRef,
      user_id: req.user.id,
      service_key: spec.service_key,
      service_name: spec.service_name,
      masked_identifier: `${nin.slice(0, 3)}*****${nin.slice(-3)}`,
      submitted_fields: { batch_id: ref, batch_index: i + 1, ...payload },
      customer_price: spec.total_charge,
      provider_cost: spec.base_provider_cost,
      provider_id: spec.provider_id,
      fulfilment_mode: spec.fulfilment_mode,
      provider_reference: providerRef,
      provider_transaction_id: providerTxId,
      raw_provider_response: rawResp,
      result_details: resData,
      status,
      created_at: now,
      updated_at: now,
    };
    if (resData) {
      extractAndPersistProviderArtifacts(rec, resData, rawResp || resData, 'additional-services');
    }
    db.data.additional_service_orders!.unshift(rec);
    createdRequests.push(rec);
  }

  let balanceAfter = debit.balance_after;
  let refundedAmount = 0;
  if (failedCount > 0) {
    refundedAmount = Math.round(failedCount * spec.total_charge * 100) / 100;
    const rfd = refundOpsWallet(debit.opsTxId, refundedAmount, `RFD_${ref}`, `${failedCount} failed NIN validation item(s)`);
    if (rfd) balanceAfter = rfd.balance_after;
  }
  db.saveDatabase();

  res.status(acceptedCount > 0 ? 201 : 502).json({
    success: acceptedCount > 0,
    execution_context: 'ADMIN_INTERNAL',
    batch_id: ref,
    submitted_count: uniqueNins.length,
    accepted_count: acceptedCount,
    failed_refunded_count: failedCount,
    refunded_amount: refundedAmount,
    requests: createdRequests,
    balance_after: balanceAfter,
    newBalance: balanceAfter,
    message: acceptedCount > 0
      ? `Submitted ${acceptedCount} NIN validation(s) at ₦${spec.total_charge}/NIN via ${spec.provider_id}.${failedCount > 0 ? ` ${failedCount} failed & refunded.` : ''}`
      : 'All NIN validation submissions failed and were refunded to your Ops Wallet.',
  });
});

adminOpsRouter.post('/additional/batch', requireOpsActor, async (req: any, res) => {
  ensureOpsStores();
  const b = req.body || {};
  const serviceKey = String(b.service_key || '').trim().toLowerCase();
  if (!['ipe_clearance', 'personalization', 'personalization_2', 'nin_personalization', 'nin_personalization_2'].includes(serviceKey)) {
    return res.status(422).json({
      success: false,
      message: 'Batch tracking submission is supported for IPE Clearance and NIN Personalisation services.',
    });
  }
  if (!b.consent) return res.status(422).json({ success: false, message: 'Customer authorization consent is required.' });
  const pinErr = checkPin(req.user, b.pin || b.transaction_pin);
  if (pinErr) return res.status(400).json({ success: false, message: pinErr });

  const requestedPid = String(b.provider_id || '').trim() || null;
  const srv = findIdentityService(serviceKey);
  if (!srv || srv.enabled === false) {
    return res.status(404).json({ success: false, message: 'Selected service is unavailable.' });
  }

  const rawSubType = String(b.sub_type || b.fields?.sub_type || '').trim().toLowerCase();
  let spec: any;
  try {
    spec = resolveStrictProviderCost(serviceKey, requestedPid, rawSubType || null);
  } catch (e: any) {
    return res.status(422).json({ success: false, message: e?.message });
  }

  let validatedIpeSubType: string | undefined;
  if (serviceKey === 'ipe_clearance' && spec.provider_id === '2sureverify') {
    validatedIpeSubType = rawSubType || 'normal';
    if (!TWOSUREVERIFY_IPE_SUBTYPES.some((s) => s.key === validatedIpeSubType)) {
      return res.status(422).json({ success: false, message: 'Invalid IPE clearance category selected.' });
    }
  }
  const slipType = String(b.type || b.fields?.type || 'info').trim().toLowerCase() || 'info';
  if ((serviceKey === 'nin_personalization_2' || serviceKey === 'personalization_2') && !['info', 'standard', 'premium'].includes(slipType)) {
    return res.status(422).json({ success: false, message: 'Invalid personalisation slip type selected.' });
  }

  const rawTokens: string[] = [];
  for (const k of ['tracking_ids', 'ticket_ids', 'ids']) {
    if (Array.isArray(b[k])) rawTokens.push(...b[k].map((x: any) => String(x || '').trim()));
  }
  for (const src of [b.tracking_ids_text, b.ticket_ids_text, b.tracking_id, b.ticket_id, b.fields?.tracking_id, b.fields?.ticket_id]) {
    const s = String(src || '').trim();
    if (s) rawTokens.push(...s.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean));
  }
  const seen = new Set<string>();
  const validIds: string[] = [];
  let duplicatesIgnored = 0;
  const invalidTokens: string[] = [];
  for (const tok of rawTokens) {
    const clean = tok.replace(/\s+/g, '');
    if (!clean) continue;
    if (/^[A-Za-z0-9\-_]{1,20}$/.test(clean)) {
      const upper = clean.toUpperCase();
      if (seen.has(upper)) duplicatesIgnored++;
      else {
        seen.add(upper);
        validIds.push(upper);
      }
    } else if (invalidTokens.length < 25) {
      invalidTokens.push(tok.slice(0, 24));
    }
  }
  if (validIds.length === 0) {
    return res.status(422).json({ success: false, message: 'Provide at least one valid NIMC Tracking / Ticket ID.' });
  }
  if (validIds.length > 100) {
    return res.status(422).json({ success: false, message: 'Maximum of 100 unique tracking IDs allowed per batch.' });
  }

  const totalCost = Math.round(spec.total_charge * validIds.length * 100) / 100;
  const ref = `OPS_TRKB_${Date.now()}`;
  let debit: any;
  try {
    debit = debitOpsWallet(
      req.user.id,
      totalCost,
      'additional_service',
      ref,
      `${srv.name} Batch x${validIds.length} (${spec.provider_id})`,
      spec
    );
  } catch (e: any) {
    return res.status(400).json({ success: false, message: e?.message });
  }

  const adapter = spec.provider_id !== 'hambak_manual' ? verificationManager.getProvider(spec.provider_id) : null;
  const now = new Date().toISOString();
  const createdRecords: any[] = [];
  let completedCount = 0;
  let pendingCount = 0;
  let failedCount = 0;

  for (let idx = 0; idx < validIds.length; idx++) {
    const trkId = validIds[idx];
    const itemRef = `${ref}_${String(idx + 1).padStart(3, '0')}`;
    const itemPayload: Record<string, any> =
      serviceKey === 'ipe_clearance'
        ? spec.provider_id === '2sureverify'
          ? { ticket_id: trkId, sub_type: validatedIpeSubType }
          : { tracking_id: trkId }
        : serviceKey === 'nin_personalization_2' || serviceKey === 'personalization_2'
        ? spec.provider_id === 'thegreendome'
          ? { tracking_id: trkId }
          : { tracking_id: trkId, type: slipType }
        : { tracking_id: trkId };

    let status: 'pending' | 'completed' = 'pending';
    let providerRef = itemRef;
    let providerTxId: string | null = null;
    let rawResp: any = null;
    let resData: any = null;

    if (adapter) {
      const attempt = await adapter.executeService(spec.service_key, spec.provider_endpoint, itemPayload, false);
      if (!attempt.success && !attempt.pending) {
        failedCount++;
        continue;
      }
      status = attempt.pending ? 'pending' : 'completed';
      if (status === 'completed') completedCount++;
      else pendingCount++;
      providerRef = attempt.reference || itemRef;
      providerTxId = attempt.transaction_id || null;
      rawResp = attempt.raw_response || attempt.data || null;
      resData = attempt.data || null;
    } else {
      pendingCount++;
    }

    const rec: any = {
      id: `add_${Date.now()}_${idx}`,
      request_number: itemRef,
      reference: itemRef,
      user_id: req.user.id,
      service_key: spec.service_key,
      service_name: srv.name,
      masked_identifier: trkId.length > 4 ? `${trkId.slice(0, 3)}***${trkId.slice(-3)}` : trkId,
      submitted_fields: {
        batch_id: ref,
        batch_index: idx + 1,
        batch_size: validIds.length,
        ...itemPayload,
      },
      customer_price: spec.total_charge,
      provider_cost: spec.base_provider_cost,
      provider_id: spec.provider_id,
      fulfilment_mode: spec.fulfilment_mode,
      provider_tracking_id: trkId,
      provider_reference: providerRef,
      provider_transaction_id: providerTxId,
      raw_provider_response: rawResp,
      result_details: resData,
      status,
      created_at: now,
      updated_at: now,
    };
    if (resData) {
      extractAndPersistProviderArtifacts(rec, resData, rawResp || resData, 'additional-services');
    }
    db.data.additional_service_orders!.unshift(rec);
    createdRecords.push(rec);
  }

  let balanceAfter = debit.balance_after;
  let refundedAmount = 0;
  if (failedCount > 0) {
    refundedAmount = Math.round(failedCount * spec.total_charge * 100) / 100;
    const rfd = refundOpsWallet(debit.opsTxId, refundedAmount, `RFD_${ref}`, `${failedCount} failed ${srv.name} batch item(s)`);
    if (rfd) balanceAfter = rfd.balance_after;
  }
  db.saveDatabase();

  res.status(createdRecords.length > 0 ? 201 : 502).json({
    success: createdRecords.length > 0,
    execution_context: 'ADMIN_INTERNAL',
    batch_id: ref,
    service_key: spec.service_key,
    submitted_count: validIds.length,
    accepted_count: createdRecords.length,
    completed_count: completedCount,
    pending_count: pendingCount,
    failed_count: failedCount,
    failed_refunded_count: failedCount,
    duplicates_ignored: duplicatesIgnored,
    invalid_count: invalidTokens.length,
    invalid_tokens: invalidTokens,
    unit_price: spec.total_charge,
    total_charged: totalCost,
    refunded_amount: refundedAmount,
    requests: createdRecords,
    balance_after: balanceAfter,
    newBalance: balanceAfter,
    message: createdRecords.length > 0
      ? `Submitted ${createdRecords.length} ${srv.name} tracking ID(s) at ₦${spec.total_charge}/item via ${spec.provider_id}.${failedCount > 0 ? ` ${failedCount} failed & refunded.` : ''}`
      : `All ${srv.name} submissions failed and were refunded to your Ops Wallet.`,
  });
});
