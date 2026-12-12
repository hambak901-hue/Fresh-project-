/**
 * @file server/services/commercialBillingService.ts
 * Express Parity Service for HACOS Phase S — Billing, Usage & Commercial Management.
 *
 * Financial Source-of-Truth Guarantee:
 * - ZERO duplicate wallet or ledger tables.
 * - Live wallet settlements MUST reference authoritative `transactions` (category='public_api_gateway')
 *   and `users.wallet_balance`.
 * - Live billing remains strictly fail-closed (`403 LIVE_WALLET_BILLING_DISABLED`) unless CEO enables
 *   `hacos_commercial_authorizations.live_wallet_billing_enabled = true`.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { ensurePhaseQCollections } from './publicApiGatewayService.js';

export interface ServiceOutcome<T = any> {
  status: number;
  code?: string;
  error?: string;
  data?: T;
}

const ROUND2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const CURRENT_PERIOD_KEY = () => new Date().toISOString().slice(0, 7);

export function ensurePhaseSCollections(): any {
  const s = ensurePhaseQCollections();
  if (!Array.isArray(s.hacos_commercial_plans)) s.hacos_commercial_plans = [];
  if (!Array.isArray(s.hacos_commercial_subscriptions)) s.hacos_commercial_subscriptions = [];
  if (!Array.isArray(s.hacos_billing_usage_records)) s.hacos_billing_usage_records = [];
  if (!Array.isArray(s.hacos_commercial_invoices)) s.hacos_commercial_invoices = [];
  if (!Array.isArray(s.hacos_commercial_invoice_items)) s.hacos_commercial_invoice_items = [];

  if (s.hacos_commercial_plans.length === 0) {
    const now = new Date().toISOString();
    s.hacos_commercial_plans.push(
      {
        id: 'hcpl_payg',
        plan_code: 'PAYG',
        plan_name: 'Pay-As-You-Go API',
        description: 'Zero monthly fee; billed per request once live wallet billing is authorized.',
        billing_cycle: 'payg',
        base_fee_ngn: 0,
        included_requests: 0,
        overage_unit_ngn: 25,
        default_discount_pct: 0,
        rpm_limit: 30,
        status: 'paused',
        effective_date: '2026-12-01',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hcpl_growth',
        plan_code: 'GROWTH_NG',
        plan_name: 'Growth Partner Plan',
        description: 'Includes 2,500 monthly API requests and 10% overage discount.',
        billing_cycle: 'monthly',
        base_fee_ngn: 15000,
        included_requests: 2500,
        overage_unit_ngn: 20,
        default_discount_pct: 10,
        rpm_limit: 60,
        status: 'paused',
        effective_date: '2026-12-01',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'hcpl_ent',
        plan_code: 'ENTERPRISE_NG',
        plan_name: 'Enterprise SLA Plan',
        description: 'Includes 20,000 monthly API requests, 20% discount, and elevated RPM.',
        billing_cycle: 'monthly',
        base_fee_ngn: 75000,
        included_requests: 20000,
        overage_unit_ngn: 15,
        default_discount_pct: 20,
        rpm_limit: 120,
        status: 'paused',
        effective_date: '2026-12-01',
        created_at: now,
        updated_at: now,
      }
    );
    db.saveDatabase();
  }
  return s;
}

function getCommercialGate(s: any) {
  return (
    s.hacos_commercial_authorizations || {
      customer_api_access_enabled: false,
      live_wallet_billing_enabled: false,
      runware_standalone_api_blocked: true,
    }
  );
}

export function reconcileCommercialAgainstWallet() {
  const s = ensurePhaseSCollections();
  const usageRecords: any[] = s.hacos_billing_usage_records;
  const transactions: any[] = Array.isArray(s.transactions) ? s.transactions : [];

  const liveRatedTotal = ROUND2(
    usageRecords
      .filter((u) => u.billing_mode === 'live_wallet')
      .reduce((acc, u) => acc + Number(u.net_billable_ngn || 0), 0)
  );

  const walletDebitsTotal = ROUND2(
    transactions
      .filter(
        (t) =>
          t.category === 'public_api_gateway' &&
          t.type === 'debit' &&
          ['completed', 'successful'].includes(String(t.status || '').toLowerCase())
      )
      .reduce((acc, t) => acc + Number(t.amount || 0), 0)
  );

  const variance = ROUND2(liveRatedTotal - walletDebitsTotal);

  return {
    authoritative_source: 'transactions (category=public_api_gateway) + wallet_ledger',
    live_rated_usage_ngn: liveRatedTotal,
    authoritative_wallet_debits_ngn: walletDebitsTotal,
    variance_ngn: variance,
    balanced: Math.abs(variance) < 0.01,
    zero_duplicate_ledgers: true,
  };
}

export function getCommercialBillingAdminOverview(): ServiceOutcome {
  const s = ensurePhaseSCollections();
  const gate = getCommercialGate(s);
  const plans: any[] = [...s.hacos_commercial_plans].sort(
    (a, b) => Number(a.base_fee_ngn || 0) - Number(b.base_fee_ngn || 0)
  );
  const subs: any[] = [...s.hacos_commercial_subscriptions]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 100);
  const usage: any[] = [...s.hacos_billing_usage_records]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 100);
  const invoices: any[] = [...s.hacos_commercial_invoices]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 100);

  let netRev = 0;
  let extCost = 0;
  let intCost = 0;
  let discTotal = 0;
  let marginTotal = 0;
  for (const u of usage) {
    if (u.billing_mode !== 'sandbox_dry_run') {
      netRev += Number(u.net_billable_ngn || 0);
      extCost += Number(u.external_provider_cost_ngn || 0);
      intCost += Number(u.internal_operational_cost_ngn || 0);
      discTotal += Number(u.discount_amount_ngn || 0);
      marginTotal += Number(u.gross_margin_ngn || 0);
    }
  }

  return {
    status: 200,
    data: {
      gate_status: {
        live_wallet_billing_enabled: Boolean(gate.live_wallet_billing_enabled),
        customer_api_access_enabled: Boolean(gate.customer_api_access_enabled),
      },
      summary: {
        plans_count: plans.length,
        active_subscriptions_count: subs.filter((x) => x.status === 'active').length,
        usage_records_count: usage.length,
        invoices_count: invoices.length,
        net_billable_revenue_ngn: ROUND2(netRev),
        external_provider_cost_ngn: ROUND2(extCost),
        internal_operational_cost_ngn: ROUND2(intCost),
        discounts_total_ngn: ROUND2(discTotal),
        gross_margin_ngn: ROUND2(marginTotal),
        zero_duplicate_ledgers: true,
      },
      reconciliation: reconcileCommercialAgainstWallet(),
      plans,
      subscriptions: subs,
      usage_records: usage,
      invoices,
      invoice_items: s.hacos_commercial_invoice_items || [],
    },
  };
}

export function saveCommercialPlan(body: Record<string, any>, planId?: string): ServiceOutcome {
  const s = ensurePhaseSCollections();
  const plans: any[] = s.hacos_commercial_plans;
  const existing = planId ? plans.find((p) => p.id === planId) : undefined;
  if (planId && !existing) {
    return { status: 404, error: 'Commercial plan not found.' };
  }

  const code = String(body.plan_code ?? existing?.plan_code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  const name = String(body.plan_name ?? existing?.plan_name ?? '')
    .trim()
    .slice(0, 120);
  if (!code || !name) {
    return { status: 422, error: 'plan_code and plan_name are required.' };
  }

  if (plans.some((p) => p.plan_code === code && p.id !== existing?.id)) {
    return { status: 409, error: `Commercial plan code '${code}' already exists.` };
  }

  const rawCycle = String(body.billing_cycle ?? existing?.billing_cycle ?? 'monthly').toLowerCase();
  const billingCycle = ['monthly', 'quarterly', 'annual', 'payg'].includes(rawCycle)
    ? rawCycle
    : 'monthly';
  const rawStatus = String(body.status ?? existing?.status ?? 'paused').toLowerCase();
  const status = ['draft', 'active', 'paused', 'archived'].includes(rawStatus)
    ? rawStatus
    : 'paused';

  const now = new Date().toISOString();
  const record = {
    id: existing?.id || `hcpl_${crypto.randomBytes(6).toString('hex')}`,
    plan_code: code,
    plan_name: name,
    description: body.description !== undefined ? String(body.description || '').slice(0, 255) : existing?.description ?? null,
    billing_cycle: billingCycle,
    base_fee_ngn: ROUND2(Math.max(0, Number(body.base_fee_ngn ?? existing?.base_fee_ngn ?? 0))),
    included_requests: Math.max(0, Math.floor(Number(body.included_requests ?? existing?.included_requests ?? 0))),
    overage_unit_ngn: ROUND2(Math.max(0, Number(body.overage_unit_ngn ?? existing?.overage_unit_ngn ?? 25))),
    default_discount_pct: ROUND2(
      Math.max(0, Math.min(100, Number(body.default_discount_pct ?? existing?.default_discount_pct ?? 0)))
    ),
    rpm_limit: Math.max(1, Math.floor(Number(body.rpm_limit ?? existing?.rpm_limit ?? 30))),
    status,
    effective_date: String(body.effective_date ?? existing?.effective_date ?? new Date().toISOString().slice(0, 10)),
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  if (existing) {
    Object.assign(existing, record);
  } else {
    plans.push(record);
  }
  db.saveDatabase();

  return { status: existing ? 200 : 201, data: { plan: record } };
}

export function assignCommercialSubscription(body: Record<string, any>): ServiceOutcome {
  const s = ensurePhaseSCollections();
  const acctId = String(body.api_account_id || '').trim();
  const planId = String(body.plan_id || '').trim();
  const periodKey = String(body.period_key || CURRENT_PERIOD_KEY()).trim();

  if (!acctId || !planId) {
    return { status: 422, error: 'api_account_id and plan_id are required.' };
  }

  const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === acctId);
  const plan = (s.hacos_commercial_plans || []).find((p: any) => p.id === planId);
  if (!acct || !plan) {
    return { status: 404, error: 'API account or commercial plan not found.' };
  }

  const customDiscount = ROUND2(
    Math.max(0, Math.min(100, Number(body.custom_discount_pct ?? plan.default_discount_pct ?? 0)))
  );
  const subs: any[] = s.hacos_commercial_subscriptions;
  const existing = subs.find((x) => x.api_account_id === acctId && x.period_key === periodKey);
  const now = new Date().toISOString();

  if (existing) {
    existing.plan_id = plan.id;
    existing.plan_code = plan.plan_code;
    existing.included_requests_snapshot = Number(plan.included_requests || 0);
    existing.custom_discount_pct = customDiscount;
    existing.status = 'active';
    existing.updated_at = now;
    db.saveDatabase();
    return { status: 200, data: { subscription: existing } };
  }

  const record = {
    id: `hcs_${crypto.randomBytes(6).toString('hex')}`,
    api_account_id: acctId,
    user_id: acct.user_id,
    plan_id: plan.id,
    plan_code: plan.plan_code,
    period_key: periodKey,
    included_requests_snapshot: Number(plan.included_requests || 0),
    requests_consumed: 0,
    overage_requests: 0,
    custom_discount_pct: customDiscount,
    status: 'active',
    started_at: now,
    expires_at: null,
    created_at: now,
    updated_at: now,
  };
  subs.push(record);
  db.saveDatabase();
  return { status: 201, data: { subscription: record } };
}

export function recordAndRateUsage(body: Record<string, any>): ServiceOutcome {
  const s = ensurePhaseSCollections();
  const acctId = String(body.api_account_id || '').trim();
  const reqId = String(body.source_request_id || '').trim();
  const serviceCode = String(body.service_code || 'PUB-AIRTIME').trim().toUpperCase();
  const periodKey = String(body.period_key || CURRENT_PERIOD_KEY()).trim();
  const units = Math.max(1, Math.floor(Number(body.units_consumed ?? 1)));
  const mode = String(body.billing_mode || 'statement_only').trim().toLowerCase();

  if (!['sandbox_dry_run', 'statement_only', 'live_wallet'].includes(mode)) {
    return { status: 422, error: 'Invalid billing_mode.' };
  }
  if (!acctId || !reqId) {
    return { status: 422, error: 'api_account_id and source_request_id are required.' };
  }

  // Idempotent replay lookup first
  const usageRecords: any[] = s.hacos_billing_usage_records;
  const prior = usageRecords.find(
    (u) => u.api_account_id === acctId && u.source_request_id === reqId
  );
  if (prior) {
    return { status: 200, data: { usage_record: prior, idempotent_replay: true } };
  }

  // Fail-closed live wallet billing gate
  if (mode === 'live_wallet') {
    const gate = getCommercialGate(s);
    if (!gate.live_wallet_billing_enabled) {
      return {
        status: 403,
        code: 'LIVE_WALLET_BILLING_DISABLED',
        error: 'Live wallet billing is disabled pending CEO/Owner authorization.',
      };
    }
  }

  const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === acctId);
  if (!acct) {
    return { status: 404, error: 'Customer API account not found.' };
  }

  const sub = (s.hacos_commercial_subscriptions || []).find(
    (x: any) => x.api_account_id === acctId && x.period_key === periodKey && x.status === 'active'
  );

  const extCost = ROUND2(Math.max(0, Number(body.external_provider_cost_ngn ?? 0)) * units);
  const intCost = ROUND2(Math.max(0, Number(body.internal_operational_cost_ngn ?? 2.5)) * units);
  const unitPrice = Math.max(0, Number(body.unit_list_price_ngn ?? 25));
  const discountPct = sub
    ? Number(sub.custom_discount_pct || 0)
    : Math.max(0, Math.min(100, Number(body.discount_pct ?? 0)));

  const covered = Boolean(
    sub && Number(sub.requests_consumed || 0) + units <= Number(sub.included_requests_snapshot || 0)
  );

  const grossList = mode === 'sandbox_dry_run' ? 0 : ROUND2(unitPrice * units);
  const discountAmt =
    covered || mode === 'sandbox_dry_run' ? grossList : ROUND2(grossList * (discountPct / 100));
  const netBillable = ROUND2(Math.max(0, grossList - discountAmt));
  const margin = mode === 'sandbox_dry_run' ? 0 : ROUND2(netBillable - extCost - intCost);

  const record = {
    id: `hbur_${crypto.randomBytes(6).toString('hex')}`,
    api_account_id: acctId,
    user_id: acct.user_id,
    source_request_id: reqId,
    service_code: serviceCode,
    period_key: periodKey,
    units_consumed: units,
    covered_by_allowance: covered ? 1 : 0,
    billing_mode: mode,
    external_provider_cost_ngn: extCost,
    internal_operational_cost_ngn: intCost,
    gross_list_price_ngn: grossList,
    discount_amount_ngn: discountAmt,
    net_billable_ngn: netBillable,
    gross_margin_ngn: margin,
    wallet_transaction_id: body.wallet_transaction_id ? String(body.wallet_transaction_id) : null,
    invoice_id: null,
    reconciliation_status: mode === 'sandbox_dry_run' ? 'sandbox_exempt' : 'unbilled',
    created_at: new Date().toISOString(),
  };

  usageRecords.push(record);

  if (sub && mode !== 'sandbox_dry_run') {
    const nextConsumed = Number(sub.requests_consumed || 0) + units;
    const nextOverage = Math.max(0, nextConsumed - Number(sub.included_requests_snapshot || 0));
    sub.requests_consumed = nextConsumed;
    sub.overage_requests = nextOverage;
    sub.updated_at = new Date().toISOString();
  }

  db.saveDatabase();
  return { status: 201, data: { usage_record: record, idempotent_replay: false } };
}

export function generateCommercialInvoice(actorUserId: string, body: Record<string, any>): ServiceOutcome {
  const s = ensurePhaseSCollections();
  const acctId = String(body.api_account_id || '').trim();
  const periodKey = String(body.period_key || CURRENT_PERIOD_KEY()).trim();
  if (!acctId) {
    return { status: 422, error: 'api_account_id is required.' };
  }

  const acct = (s.hacos_customer_api_accounts || []).find((a: any) => a.id === acctId);
  if (!acct) {
    return { status: 404, error: 'Customer API account not found.' };
  }

  const unbilled = (s.hacos_billing_usage_records as any[]).filter(
    (u) =>
      u.api_account_id === acctId &&
      u.period_key === periodKey &&
      u.billing_mode !== 'sandbox_dry_run' &&
      !u.invoice_id
  );

  const sub = (s.hacos_commercial_subscriptions as any[]).find(
    (x) => x.api_account_id === acctId && x.period_key === periodKey
  );
  const plan = sub
    ? (s.hacos_commercial_plans as any[]).find((p) => p.id === sub.plan_id)
    : undefined;

  const baseFee = ROUND2(plan ? Number(plan.base_fee_ngn || 0) : 0);
  let usageSub = 0;
  let discTotal = 0;
  let extTotal = 0;
  let intTotal = 0;
  let settledTotal = 0;
  for (const u of unbilled) {
    usageSub += Number(u.gross_list_price_ngn || 0);
    discTotal += Number(u.discount_amount_ngn || 0);
    extTotal += Number(u.external_provider_cost_ngn || 0);
    intTotal += Number(u.internal_operational_cost_ngn || 0);
    if (u.wallet_transaction_id) {
      settledTotal += Number(u.net_billable_ngn || 0);
    }
  }

  usageSub = ROUND2(usageSub);
  discTotal = ROUND2(discTotal);
  extTotal = ROUND2(extTotal);
  intTotal = ROUND2(intTotal);
  settledTotal = ROUND2(settledTotal);
  const netTotal = ROUND2(Math.max(0, baseFee + usageSub - discTotal));
  const marginTotal = ROUND2(netTotal - extTotal - intTotal);

  const now = new Date().toISOString();
  const invId = `hci_${crypto.randomBytes(6).toString('hex')}`;
  const invNum = `INV-HBK-${periodKey.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const status = netTotal > 0 && settledTotal >= netTotal ? 'paid' : 'draft';

  const invoice = {
    id: invId,
    invoice_number: invNum,
    api_account_id: acctId,
    user_id: acct.user_id,
    period_key: periodKey,
    currency_code: 'NGN',
    base_fee_ngn: baseFee,
    usage_subtotal_ngn: usageSub,
    discount_total_ngn: discTotal,
    net_total_ngn: netTotal,
    provider_cost_total_ngn: extTotal,
    internal_cost_total_ngn: intTotal,
    gross_margin_ngn: marginTotal,
    wallet_settled_ngn: settledTotal,
    authoritative_wallet_tx_id: null,
    status,
    issued_at: null,
    paid_at: status === 'paid' ? now : null,
    created_by_user_id: actorUserId,
    created_at: now,
    updated_at: now,
  };
  s.hacos_commercial_invoices.push(invoice);

  const items: any[] = [];
  if (baseFee > 0) {
    const item = {
      id: `hcii_${crypto.randomBytes(6).toString('hex')}`,
      invoice_id: invId,
      line_type: 'base_fee',
      service_code: String(sub?.plan_code || 'PLAN'),
      description: `Subscription base fee (${periodKey})`,
      quantity: 1,
      unit_price_ngn: baseFee,
      line_total_ngn: baseFee,
      created_at: now,
    };
    s.hacos_commercial_invoice_items.push(item);
    items.push(item);
  }

  for (const u of unbilled) {
    u.invoice_id = invId;
    u.reconciliation_status = 'invoiced';
  }

  db.saveDatabase();
  return {
    status: 201,
    data: {
      invoice,
      items,
      usage_records_linked: unbilled.length,
    },
  };
}

export function getCustomerBillingSummary(userId: string) {
  const s = ensurePhaseSCollections();
  const user = db.findUserById(userId);
  const invoices = (s.hacos_commercial_invoices as any[])
    .filter((inv) => inv.user_id === userId)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 25);
  const subscriptions = (s.hacos_commercial_subscriptions as any[])
    .filter((sub) => sub.user_id === userId)
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 12);

  return {
    success: true,
    authoritative_wallet_balance_ngn: ROUND2(Number((user as any)?.wallet_balance || 0)),
    subscriptions,
    invoices,
    zero_duplicate_ledgers: true,
  };
}
