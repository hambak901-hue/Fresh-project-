/**
 * @file scripts/tests/hacos_phase_s_billing.test.ts
 * Automated verification suite for HACOS Phase S — Billing, Usage & Commercial Management.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { devPortalRouter } from '../../server/routes/devPortal';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';

const ROOT = process.cwd();

test('Phase S SQL migration symmetry, zero duplicate wallets/ledgers, PHP HambakTech wiring & Frontend safety', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_s_commercial_billing_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_s_commercial_billing_rollback.sql'),
    'utf8'
  );

  assert.doesNotMatch(upgradeSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  const createdTables = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const droppedTables = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);

  assert.equal(createdTables.length, 5);
  assert.equal(droppedTables.length, 5);
  assert.deepEqual([...createdTables].sort(), [...droppedTables].sort());

  // ZERO competing wallet or independent ledger tables
  for (const forbidden of ['wallets', 'wallet_ledger', 'transactions', 'hacos_wallets', 'hacos_wallet_ledger', 'hacos_ledger']) {
    assert.ok(!createdTables.includes(forbidden), `Forbidden duplicate financial table detected: ${forbidden}`);
  }

  const svcPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosBillingCommercialService.php'), 'utf8');
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosBillingCommercialController.php'), 'utf8');
  assert.match(svcPhp, /namespace HambakTech\\Services\\Hacos;/);
  assert.match(ctrlPhp, /namespace HambakTech\\Controllers;/);
  assert.match(svcPhp, /LIVE_WALLET_BILLING_DISABLED/);

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseSBillingSchema/);
  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseSBillingSchema/);
  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /\/api\/v1\/hacos\/commercial-billing\/overview/);
  assert.match(indexPhp, /\/api\/developer-portal\/billing/);

  const tabTsx = fs.readFileSync(path.join(ROOT, 'src/components/hacos/HacosCommercialBillingTab.tsx'), 'utf8');
  assert.doesNotMatch(tabTsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML/);
  const portalTsx = fs.readFileSync(path.join(ROOT, 'src/components/developer/DeveloperPortalPage.tsx'), 'utf8');
  assert.doesNotMatch(portalTsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML/);
});

test('Express Phase S E2E: paused baseline plans, live billing fail-closed, allowance & overage rating, idempotency, invoices, wallet reconciliation & tenant isolation', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);
  app.use('/api/developer-portal', devPortalRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const adminBase = `http://127.0.0.1:${port}/api/v1/hacos`;
  const devBase = `http://127.0.0.1:${port}/api/developer-portal`;

  try {
    const ceo = { id: 'usr_ps_ceo', full_name: 'CEO Test', email: 'ceops@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 0 };
    const custA = { id: 'usr_ps_a', full_name: 'Cust A', email: 'ps_a@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: 12500 };
    const custB = { id: 'usr_ps_b', full_name: 'Cust B', email: 'ps_b@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: 3000 };
    db.data.users = [...(db.data.users || []), ceo, custA, custB];
    const store = db.data as any;
    store.hacos_customer_api_accounts = [
      ...(store.hacos_customer_api_accounts || []),
      {
        id: 'acct_ps_a',
        user_id: custA.id,
        account_code: 'API-PS-001',
        plan_tier: 'growth',
        status: 'active',
        daily_request_limit: 500,
        monthly_request_limit: 10000,
        created_at: new Date().toISOString(),
      },
    ];
    store.hacos_commercial_authorizations = {
      customer_api_access_enabled: false,
      live_wallet_billing_enabled: false,
      runware_standalone_api_blocked: true,
    };
    db.saveDatabase();

    const tokCeo = generateToken(ceo.id, ceo.role, ceo.token_version);
    const tokA = generateToken(custA.id, custA.role, custA.token_version);
    const tokB = generateToken(custB.id, custB.role, custB.token_version);

    const adminReq = async (urlPath: string, opts: RequestInit = {}) => {
      const r = await fetch(`${adminBase}${urlPath}`, {
        ...opts,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokCeo}`, ...(opts.headers || {}) },
      });
      return { status: r.status, data: (await r.json()) as any };
    };

    const devReq = async (token: string, urlPath: string) => {
      const r = await fetch(`${devBase}${urlPath}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      return { status: r.status, data: (await r.json()) as any };
    };

    // 1. Default 3 paused plans seeded; live wallet billing locked closed
    const ov0 = await adminReq('/commercial-billing/overview');
    assert.equal(ov0.status, 200);
    assert.equal(ov0.data.plans.length, 3);
    assert.deepEqual(
      ov0.data.plans.map((p: any) => p.plan_code).sort(),
      ['ENTERPRISE_NG', 'GROWTH_NG', 'PAYG']
    );
    assert.ok(ov0.data.plans.every((p: any) => p.status === 'paused'));
    assert.equal(ov0.data.gate_status.live_wallet_billing_enabled, false);
    assert.equal(ov0.data.reconciliation.zero_duplicate_ledgers, true);
    assert.equal(ov0.data.reconciliation.balanced, true);

    // 2. Non-admin customer blocked from admin billing routes
    const unauthAdmin = await fetch(`${adminBase}/commercial-billing/overview`, {
      headers: { Authorization: `Bearer ${tokA}` },
    });
    assert.equal(unauthAdmin.status, 403);

    // 3. Live wallet debit strictly fails closed (403 LIVE_WALLET_BILLING_DISABLED)
    const blockedLive = await adminReq('/commercial-billing/usage', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: 'acct_ps_a',
        source_request_id: 'req_live_blocked_1',
        billing_mode: 'live_wallet',
        unit_list_price_ngn: 50,
      }),
    });
    assert.equal(blockedLive.status, 403);
    assert.equal(blockedLive.data.code, 'LIVE_WALLET_BILLING_DISABLED');

    // 4. Create custom test plan (2 included requests, 1000 base fee, 10% discount) & assign subscription
    const period = '2026-12';
    const planRes = await adminReq('/commercial-billing/plans', {
      method: 'POST',
      body: JSON.stringify({
        plan_code: 'STARTER_TEST',
        plan_name: 'Starter Allowance Test',
        billing_cycle: 'monthly',
        base_fee_ngn: 1000,
        included_requests: 2,
        overage_unit_ngn: 100,
        default_discount_pct: 10,
        rpm_limit: 40,
        status: 'paused',
      }),
    });
    assert.equal(planRes.status, 201);

    const subRes = await adminReq('/commercial-billing/subscriptions', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: 'acct_ps_a',
        plan_id: planRes.data.plan.id,
        period_key: period,
      }),
    });
    assert.equal(subRes.status, 201);
    assert.equal(subRes.data.subscription.included_requests_snapshot, 2);

    // 5. Usage within allowance (2 units) -> covered_by_allowance=1, net_billable=0
    const u1 = await adminReq('/commercial-billing/usage', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: 'acct_ps_a',
        source_request_id: 'req_allow_1',
        service_code: 'PUB-AIRTIME',
        period_key: period,
        units_consumed: 2,
        billing_mode: 'statement_only',
        external_provider_cost_ngn: 5,
        internal_operational_cost_ngn: 2,
        unit_list_price_ngn: 100,
      }),
    });
    assert.equal(u1.status, 201);
    assert.equal(u1.data.usage_record.covered_by_allowance, 1);
    assert.equal(u1.data.usage_record.net_billable_ngn, 0);

    // 6. Overage usage (1 unit) -> gross=100, 10% disc=10, net=90, ext=40, int=5, margin=45
    const u2 = await adminReq('/commercial-billing/usage', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: 'acct_ps_a',
        source_request_id: 'req_over_1',
        service_code: 'PUB-DATA',
        period_key: period,
        units_consumed: 1,
        billing_mode: 'statement_only',
        external_provider_cost_ngn: 40,
        internal_operational_cost_ngn: 5,
        unit_list_price_ngn: 100,
      }),
    });
    assert.equal(u2.status, 201);
    assert.equal(u2.data.usage_record.covered_by_allowance, 0);
    assert.equal(u2.data.usage_record.gross_list_price_ngn, 100);
    assert.equal(u2.data.usage_record.discount_amount_ngn, 10);
    assert.equal(u2.data.usage_record.net_billable_ngn, 90);
    assert.equal(u2.data.usage_record.gross_margin_ngn, 45);

    // 7. Idempotent replay of req_over_1 returns 200 without duplicating usage
    const u2Replay = await adminReq('/commercial-billing/usage', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: 'acct_ps_a',
        source_request_id: 'req_over_1',
        billing_mode: 'statement_only',
        units_consumed: 1,
      }),
    });
    assert.equal(u2Replay.status, 200);
    assert.equal(u2Replay.data.idempotent_replay, true);
    assert.equal(u2Replay.data.usage_record.id, u2.data.usage_record.id);

    // 8. Generate draft invoice statement linking base fee + 2 usage rows
    const invRes = await adminReq('/commercial-billing/invoices', {
      method: 'POST',
      body: JSON.stringify({ api_account_id: 'acct_ps_a', period_key: period }),
    });
    assert.equal(invRes.status, 201);
    assert.equal(invRes.data.usage_records_linked, 2);
    assert.equal(invRes.data.invoice.status, 'draft');
    assert.equal(invRes.data.invoice.base_fee_ngn, 1000);
    assert.equal(invRes.data.invoice.net_total_ngn, 1090);

    // 9. Authoritative wallet reconciliation remains balanced against transactions
    const ov1 = await adminReq('/commercial-billing/overview');
    assert.equal(ov1.data.reconciliation.balanced, true);
    assert.equal(ov1.data.reconciliation.zero_duplicate_ledgers, true);

    // 10. Customer billing summary tenant isolation
    const billA = await devReq(tokA, '/billing');
    assert.equal(billA.status, 200);
    assert.equal(billA.data.authoritative_wallet_balance_ngn, 12500);
    assert.equal(billA.data.subscriptions.length, 1);
    assert.equal(billA.data.invoices.length, 1);
    assert.equal(billA.data.zero_duplicate_ledgers, true);

    const billB = await devReq(tokB, '/billing');
    assert.equal(billB.status, 200);
    assert.equal(billB.data.authoritative_wallet_balance_ngn, 3000);
    assert.equal(billB.data.subscriptions.length, 0);
    assert.equal(billB.data.invoices.length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
