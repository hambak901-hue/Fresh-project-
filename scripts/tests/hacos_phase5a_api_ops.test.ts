/**
 * @file scripts/tests/hacos_phase5a_api_ops.test.ts
 * Comprehensive verification suite for HACOS Phase 5A + Phase 5 Addition:
 * - Additive Phase 5A SQL migration & rollback symmetry (preserving Phase Q 4-table check!)
 * - Public API 15 endpoints seeding, zero provider leakage, honest sandbox NIN/BVN
 * - Live catalogues (data_plans excluding loss-making, cable_packages, printing_categories)
 * - Cable TV endpoints, tenant-isolated transaction status lookup, approved public pricing
 * - Separate Developer API Pricing & loss-protection block (preserving 7 Ulamadata plans!)
 * - Secure Outbound Webhooks (HTTPS-only, SSRF block, HMAC-SHA256, idempotency, retry)
 * - AI-Operated API Management (scanner, MR CRIS low-risk auto-repair, CEO approval gate block)
 * - Tenant-isolated developer support incidents & Chief of Staff NL command handler
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../../server/db/database.js';
import {
  dispatchPublicApiRequest,
  ensurePhaseQCollections,
  getPublicHealth,
} from '../../server/services/publicApiGatewayService.js';
import {
  buildOpenApiSpec,
  createSelfServiceDeveloperApp,
  getDeveloperPortalOverview,
  issueOrRotateSelfServiceKey,
  saveDeveloperPortalProfile,
} from '../../server/services/devPortalService.js';
import {
  createWebhookForDeveloper,
  dispatchWebhookEvent,
  executeControlledRepair,
  getApiOpsDashboardOverview,
  handleApiOpsNaturalLanguageCommand,
  listDeveloperPricingAdmin,
  listPublicApprovedPricing,
  retryWebhookDelivery,
  runAutomatedErrorScan,
  signWebhookPayload,
  submitDeveloperSupportIncident,
  updateDeveloperPricingAdmin,
  validateWebhookUrl,
} from '../../server/services/hacosPhase5aService.js';
import type { ExpressKnowledgeCtx } from '../../server/services/hacosKnowledgeService.js';

const ROOT = process.cwd();

const ceoCtx: ExpressKnowledgeCtx = {
  user_id: 'usr_p5a_ceo',
  full_name: 'CEO Test',
  is_ceo: true,
  is_chief_of_staff: false,
  is_auditor: false,
  is_read_only: false,
  is_department_scoped: false,
  scoped_departments: [],
  country_scope: 'NG',
  permissions: ['*'],
};

const nonCeoCtx: ExpressKnowledgeCtx = {
  user_id: 'usr_p5a_staff',
  full_name: 'Staff Test',
  is_ceo: false,
  is_chief_of_staff: false,
  is_auditor: false,
  is_read_only: false,
  is_department_scoped: true,
  scoped_departments: ['DEV'],
  country_scope: 'NG',
  permissions: ['hacos.command_centre.view'],
};

test('Phase 5A SQL migration and rollback maintain 5-table symmetry and preserve Phase Q', () => {
  const up = fs.readFileSync(path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase5a_api_ops_upgrade.sql'), 'utf8');
  const down = fs.readFileSync(path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase5a_api_ops_rollback.sql'), 'utf8');
  const upTables = [...up.matchAll(/CREATE TABLE IF NOT EXISTS\s+`?([a-z0-9_]+)`?/gi)].map((m) => m[1]);
  const downTables = [...down.matchAll(/DROP TABLE IF EXISTS\s+`?([a-z0-9_]+)`?/gi)].map((m) => m[1]);
  assert.equal(upTables.length, 5, 'Phase 5A migration must create exactly 5 tables');
  assert.equal(downTables.length, 5, 'Phase 5A rollback must drop exactly 5 tables');
  for (const t of upTables) {
    assert.ok(downTables.includes(t), `Rollback missing drop for ${t}`);
  }
  const qUp = fs.readFileSync(path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_q_public_api_upgrade.sql'), 'utf8');
  const qTables = [...qUp.matchAll(/CREATE TABLE IF NOT EXISTS\s+`?([a-z0-9_]+)`?/gi)].map((m) => m[1]);
  assert.equal(qTables.length, 4, 'Phase Q migration must remain untouched at 4 tables');
});

test('Phase 5A public API seeds 15 endpoints, OpenAPI 3.1 v1.1.0, and enforces gates + zero provider leakage', () => {
  const s = ensurePhaseQCollections() as any;
  const origGate = s.hacos_commercial_authorizations ? { ...s.hacos_commercial_authorizations } : undefined;
  const origUsers = [...(s.users || [])];
  const origDataPlans = s.data_plans;
  const origCable = s.cable_packages;
  const origPrint = s.printing_categories;
  const origPricing = [...(s.hacos_developer_api_pricing || [])];

  try {
    // Seed synthetic user A & B + live catalogue records (including 7 loss-protected Ulamadata plans)
    const userA = { id: 'usr_p5a_dev_a', email: 'deva@test.local', full_name: 'Dev A', role: 'customer', status: 'active', wallet_balance: 5000 };
    const userB = { id: 'usr_p5a_dev_b', email: 'devb@test.local', full_name: 'Dev B', role: 'customer', status: 'active', wallet_balance: 5000 };
    s.users = [...origUsers, userA, userB];

    s.data_plans = [
      { id: 'dp_ok', network: 'MTN', plan_code: 'MTN-LIVE-1GB', name: 'MTN Live 1GB', cost_price: 250, selling_price: 300, is_active: true },
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `dp_ulama_${i + 1}`,
        network: 'MTN',
        plan_code: `ULAMA-LOSS-${i + 1}`,
        name: `Ulamadata Protected Plan ${i + 1}`,
        cost_price: 500 + i * 10,
        selling_price: 450 + i * 10,
        is_active: true,
      })),
    ];
    s.cable_packages = [
      { id: 'cp_1', provider: 'dstv', variation_code: 'dstv-padi', name: 'DStv Padi', cost_price: 3400, selling_price: 3600, is_active: true },
    ];
    s.printing_categories = [
      { id: 'pc_1', code: 'LIVE_PVC_CARD', name: 'Live PVC Card Print', is_active: true },
    ];

    const health = getPublicHealth('req_p5a_health');
    assert.equal(health.body.exposed_endpoints_count, 15);
    assert.equal(health.body.gateway_access, 'disabled_by_ceo_gate');
    assert.equal(health.body.live_billing, 'disabled_by_ceo_gate');

    const spec = buildOpenApiSpec();
    assert.equal(spec.openapi, '3.1.0');
    assert.equal(spec.info.version, '1.1.0');
    assert.ok(spec.paths['/api/v1/public/bills/cable']);
    assert.ok(spec.paths['/api/v1/public/cable/packages']);
    assert.ok(spec.paths['/api/v1/public/transactions/:reference']);
    assert.ok(spec.paths['/api/v1/public/pricing']);
    assert.ok(spec.components.schemas.ErrorResponse);
    assert.ok(spec.components.schemas.WebhookEvent);
    assert.ok(spec['x-webhooks'].signature_header === 'X-Hambak-Signature');

    // Separate developer pricing protects all 7 Ulamadata plans without modifying retail
    const pricingRes = listDeveloperPricingAdmin('data');
    const lossRows = pricingRes.data.pricing.filter((r: any) => r.loss_protected);
    assert.ok(lossRows.length >= 7, 'All 7 Ulamadata loss-protected plans must be flagged');
    for (const lp of lossRows) {
      assert.equal(lp.status, 'blocked_loss');
    }
    // Non-CEO cannot modify pricing
    const nonCeoUpdate = updateDeveloperPricingAdmin(nonCeoCtx, lossRows[0].id, { developer_unit_price_ngn: 900, ceo_approved: true });
    assert.equal(nonCeoUpdate.status, 403);
    // CEO cannot approve below wholesale cost
    const belowCostAttempt = updateDeveloperPricingAdmin(ceoCtx, lossRows[0].id, { developer_unit_price_ngn: 100, developer_fee_ngn: 0, ceo_approved: true });
    assert.equal(belowCostAttempt.status, 422);
    assert.equal(belowCostAttempt.code, 'LOSS_PROTECTED_PRICE_BLOCKED');
    // Profitable plan CAN be approved for public exposure
    const okPlan = pricingRes.data.pricing.find((r: any) => r.service_key === 'MTN-LIVE-1GB');
    assert.ok(okPlan);
    const approved = updateDeveloperPricingAdmin(ceoCtx, okPlan.id, { developer_unit_price_ngn: 280, developer_fee_ngn: 20, ceo_approved: true });
    assert.equal(approved.status, 200);
    const pubPricing = listPublicApprovedPricing('data');
    assert.ok(pubPricing.some((p: any) => p.service_key === 'MTN-LIVE-1GB'));
    assert.ok(!pubPricing.some((p: any) => p.service_key.startsWith('ULAMA-LOSS-')));
    assert.equal((pubPricing[0] as any).wholesale_cost_ngn, undefined, 'Must never leak wholesale cost');
    // Confirm retail row untouched
    assert.equal(s.data_plans.find((p: any) => p.plan_code === 'ULAMA-LOSS-1').selling_price, 450);

    // Create sandbox developer apps & keys for A & B
    saveDeveloperPortalProfile(userA.id, { organization_name: 'Dev A', accept_terms: true });
    saveDeveloperPortalProfile(userB.id, { organization_name: 'Dev B', accept_terms: true });
    const appA = createSelfServiceDeveloperApp(userA.id, {
      app_name: 'App A',
      environment: 'sandbox',
      allowed_scopes: ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'telecom:write', 'bills:read', 'bills:write', 'identity:verify', 'printing:read'],
    });
    const appB = createSelfServiceDeveloperApp(userB.id, {
      app_name: 'App B',
      environment: 'sandbox',
      allowed_scopes: ['public:read', 'account:read'],
    });
    const keyA = issueOrRotateSelfServiceKey(userA.id, { app_id: appA.data!.app.id, key_label: 'Key A' }).data!.plaintext_key_once;
    const keyB = issueOrRotateSelfServiceKey(userB.id, { app_id: appB.data!.app.id, key_label: 'Key B' }).data!.plaintext_key_once;

    // Temporarily enable gateway ONLY inside this isolated unit test (restored in finally)
    s.hacos_commercial_authorizations.customer_api_access_enabled = true;

    // Live catalogues (excludes loss-making plans!)
    const plansResp = dispatchPublicApiRequest({ method: 'GET', path: '/api/v1/public/telecom/plans', query: { network: 'MTN' }, headers: { 'x-api-key': keyA }, body: {}, clientIp: '127.0.0.1' });
    assert.equal(plansResp.status, 200);
    assert.equal(plansResp.body.source, 'live_db');
    assert.ok(plansResp.body.plans.some((p: any) => p.plan_code === 'MTN-LIVE-1GB'));
    assert.ok(!plansResp.body.plans.some((p: any) => p.plan_code.startsWith('ULAMA-LOSS-')));

    const cableResp = dispatchPublicApiRequest({ method: 'GET', path: '/api/v1/public/cable/packages', query: { provider: 'dstv' }, headers: { 'x-api-key': keyA }, body: {}, clientIp: '127.0.0.1' });
    assert.equal(cableResp.status, 200);
    assert.equal(cableResp.body.packages.length, 1);

    const printResp = dispatchPublicApiRequest({ method: 'GET', path: '/api/v1/public/printing/catalog', query: {}, headers: { 'x-api-key': keyA }, body: {}, clientIp: '127.0.0.1' });
    assert.equal(printResp.status, 200);
    assert.equal(printResp.body.categories[0].code, 'LIVE_PVC_CARD');

    // Honest sandbox NIN response & zero provider leakage
    const ninResp = dispatchPublicApiRequest({
      method: 'POST',
      path: '/api/v1/public/identity/nin-verify',
      query: {},
      headers: { 'x-api-key': keyA, 'idempotency-key': 'idem_p5a_nin_1' },
      body: { nin: '12345678901' },
      clientIp: '127.0.0.1',
    });
    assert.equal(ninResp.status, 200);
    assert.equal(ninResp.body.verification.verified, false);
    assert.equal(ninResp.body.verification.sandbox_simulated, true);
    assert.equal(ninResp.body.verification.match_status, 'sandbox_simulated');
    assert.equal(ninResp.body.execution.provider_used, undefined, 'Must not expose provider_used');
    assert.equal(ninResp.body.execution.failover_used, undefined, 'Must not expose failover_used');

    // Tenant-isolated transaction status lookup
    const reqId = ninResp.body.request_id;
    const ownStatus = dispatchPublicApiRequest({ method: 'GET', path: `/api/v1/public/transactions/${reqId}`, query: {}, headers: { 'x-api-key': keyA }, body: {}, clientIp: '127.0.0.1' });
    assert.equal(ownStatus.status, 200);
    assert.equal(ownStatus.body.transaction.request_id, reqId);
    const crossTenant = dispatchPublicApiRequest({ method: 'GET', path: `/api/v1/public/transactions/${reqId}`, query: {}, headers: { 'x-api-key': keyB }, body: {}, clientIp: '127.0.0.1' });
    assert.equal(crossTenant.status, 404, 'Tenant B must NOT read Tenant A transaction status');
  } finally {
    s.hacos_commercial_authorizations = origGate;
    s.users = origUsers;
    s.data_plans = origDataPlans;
    s.cable_packages = origCable;
    s.printing_categories = origPrint;
    s.hacos_developer_api_pricing = origPricing;
    db.saveDatabase();
  }
});

test('Phase 5A webhooks enforce HTTPS, SSRF blocklist, HMAC-SHA256 signing, idempotency, and safe retry', () => {
  assert.equal(validateWebhookUrl('http://example.com/hook').ok, false);
  assert.equal(validateWebhookUrl('https://localhost/hook').ok, false);
  assert.equal(validateWebhookUrl('https://127.0.0.1/hook').ok, false);
  assert.equal(validateWebhookUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateWebhookUrl('https://10.0.0.5/hook').ok, false);
  assert.equal(validateWebhookUrl('https://hooks.partner-example.com/v1/hambak').ok, true);

  const s = ensurePhaseQCollections() as any;
  const userId = 'usr_p5a_wh_test';
  s.hacos_customer_api_accounts.push({ id: 'capi_p5a_wh', user_id: userId, account_code: 'API-WH01', status: 'active' });
  const created = createWebhookForDeveloper(userId, {
    target_url: 'https://hooks.partner-example.com/events',
    subscribed_events: ['transaction.completed'],
    environment: 'sandbox',
  });
  assert.equal(created.status, 201);
  assert.ok(created.data!.signing_secret_once.startsWith('whsec_'));

  // HMAC signature verification
  const sig = signWebhookPayload('{"ok":true}', created.data!.signing_secret_once, 1700000000);
  assert.ok(sig.startsWith('t=1700000000,v1='));

  // Idempotent delivery deduplication & payload scrubber
  const d1 = dispatchWebhookEvent({
    api_account_id: 'capi_p5a_wh',
    user_id: userId,
    event_type: 'transaction.completed',
    payload: { reference: 'ref_1', provider_used: 'vtpass', wholesale_cost_ngn: 99, nin: '12345678901' },
    environment: 'sandbox',
    idempotency_key: 'idem_wh_001',
  });
  assert.equal(d1[0].idempotent_replay, false);
  assert.equal(d1[0].delivery.payload_snapshot.data.provider_used, undefined, 'Scrubber must remove provider_used');
  assert.equal(d1[0].delivery.payload_snapshot.data.wholesale_cost_ngn, undefined, 'Scrubber must remove wholesale_cost_ngn');
  assert.equal(d1[0].delivery.payload_snapshot.data.nin, undefined, 'Scrubber must remove nin');

  const d2 = dispatchWebhookEvent({
    api_account_id: 'capi_p5a_wh',
    user_id: userId,
    event_type: 'transaction.completed',
    payload: { reference: 'ref_1' },
    environment: 'sandbox',
    idempotency_key: 'idem_wh_001',
  });
  assert.equal(d2[0].idempotent_replay, true);

  // Manual retry on failed delivery
  d1[0].delivery.status = 'failed';
  const retried = retryWebhookDelivery(d1[0].delivery.id, userId);
  assert.equal(retried.ok, true);
  assert.equal(retried.delivery.status, 'delivered');
});

test('Phase 5 Addition AI API Ops enforces low-risk auto-repair, mandatory CEO approval gate, tenant isolation & CoS NL', () => {
  const s = ensurePhaseQCollections() as any;
  const origEps = [...(s.hacos_public_api_endpoints || [])];
  try {
    // Simulate partial/disabled public endpoint catalogue (non-empty, <10 enabled) to test scanner & low-risk auto-repair
    s.hacos_public_api_endpoints = origEps.slice(0, 2).map((e: any) => ({ ...e, is_enabled: false }));
    const scan1 = runAutomatedErrorScan(ceoCtx);
    const seedInc = scan1.data.incidents.find((i: any) => i.category === 'endpoint_seed_repair');
    assert.ok(seedInc, 'Scanner must detect incomplete public endpoint catalogue');
    assert.equal(seedInc.assigned_to_code, 'AIDEV');
    assert.equal(seedInc.repair_classification, 'low_risk_auto_eligible');

    const autoRepair = executeControlledRepair(ceoCtx, seedInc.id, {});
    assert.equal(autoRepair.data!.ok, true);
    assert.equal(autoRepair.data!.blocked, false);
    assert.equal(autoRepair.data!.incident.status, 'resolved');
    assert.equal(autoRepair.data!.incident.live_verified, true);
    assert.ok(s.hacos_public_api_endpoints.length >= 15, 'Auto-repair must restore all 15 endpoints');

    // Verify restricted incident (developer support / pricing / policy) BLOCKS without CEO approval
    const supA = submitDeveloperSupportIncident('usr_p5a_dev_a', {
      title: 'Requesting price adjustment check',
      description: 'Checking unexpected tariff behavior on sandbox endpoint.',
      endpoint_key: 'public.telecom.data',
    });
    assert.equal(supA.status, 201);
    const blockedRepair = executeControlledRepair(ceoCtx, supA.data!.incident.id, {});
    assert.equal(blockedRepair.data!.ok, false);
    assert.equal(blockedRepair.data!.blocked, true);
    assert.equal(blockedRepair.data!.reason, 'CEO_APPROVAL_REQUIRED');
    assert.equal(blockedRepair.data!.incident.status, 'awaiting_approval');

    // Developer portal tenant isolation for incidents
    const overviewB = getDeveloperPortalOverview('usr_p5a_dev_b');
    assert.ok(!overviewB.incidents.some((i: any) => i.id === supA.data!.incident.id), 'Tenant B must not see Tenant A incident');

    // Chief of Staff NL API Operations command
    const nl = handleApiOpsNaturalLanguageCommand('Audit all failing API endpoints and show unresolved API incidents');
    assert.ok(nl !== null);
    assert.equal(nl!.intent_key, 'api_operations_report');
    assert.ok(nl!.summary_text.includes('Live API Operations Report'));

    const dash = getApiOpsDashboardOverview().data;
    assert.equal(dash.assigned_ai_operator.employee_code, 'AIDEV');
    assert.equal(dash.assigned_ai_operator.login_blocked, true);
    assert.equal(dash.assigned_ai_operator.self_approval_allowed, false);
  } finally {
    if (s.hacos_public_api_endpoints.length < 15) s.hacos_public_api_endpoints = origEps;
    db.saveDatabase();
  }
});
