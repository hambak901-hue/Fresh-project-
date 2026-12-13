/**
 * @file scripts/tests/hacos_phase_y_multitenant.test.ts
 * Automated verification & measured load benchmark suite for HACOS Phase Y — Scale & Multi-Tenant Readiness.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter, mobileV1Router } from '../../server/routes/hacos';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';

const ROOT = process.cwd();

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

test('Phase Y SQL symmetry, zero duplicate core engines, PHP wiring, Settings subsection & UI hygiene', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_y_scale_multitenant_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_y_scale_multitenant_rollback.sql'),
    'utf8'
  );

  const upStripped = upgradeSql.replace(/--.*$/gm, '');
  assert.doesNotMatch(upStripped, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  assert.doesNotMatch(upStripped, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS/i);

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(created.length, 6);
  assert.equal(dropped.length, 6);
  assert.deepEqual([...created].sort(), [...dropped].sort());

  for (const forbidden of ['users', 'wallets', 'wallet_ledger', 'transactions', 'hacos_approvals', 'hacos_audit_events']) {
    assert.ok(!created.includes(forbidden), `Forbidden duplicate core table: ${forbidden}`);
  }

  const svcPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosScaleMultiTenantService.php'), 'utf8');
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosScaleMultiTenantController.php'), 'utf8');
  assert.match(svcPhp, /HACOS_TENANT_SCOPE_DENIED/);
  assert.match(svcPhp, /SILENT_CURRENCY_CONVERSION_FORBIDDEN/);
  assert.match(svcPhp, /MOBILE_APP_UPGRADE_REQUIRED/);
  assert.match(ctrlPhp, /HacosScaleMultiTenantController/);

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseYScaleMultitenantSchema/);
  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseYScaleMultitenantSchema/);
  const flagsPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFeatureFlagService.php'), 'utf8');
  assert.match(flagsPhp, /'scale_multitenancy'/);

  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /\/api\/v1\/hacos\/platform\/overview/);
  assert.match(indexPhp, /\/api\/v1\/mobile\/v1\/bootstrap/);

  const settingsTsx = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosSettingsPage.tsx'), 'utf8');
  assert.match(settingsTsx, /key:\s*'scale_multitenancy'/);

  const pageTsx = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosScaleMultiTenantPage.tsx'), 'utf8');
  assert.doesNotMatch(pageTsx, /style=\{\{|border-l-4|window\.alert|window\.open|dangerouslySetInnerHTML|animate-pulse/);
});

test('Express Phase Y E2E: strict tenant isolation, anti-spoofing, country readiness, currency protection, mobile v1 & measured concurrency benchmark', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);
  app.use('/api/v1/mobile/v1', mobileV1Router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const hacosBase = `http://127.0.0.1:${port}/api/v1/hacos`;
  const mobileBase = `http://127.0.0.1:${port}/api/v1/mobile/v1`;

  try {
    const ceo = { id: 'usr_py_ceo', full_name: 'CEO Phase Y', email: 'ceopy@test.local', role: 'superadmin', status: 'active', token_version: 1 };
    const adminA = { id: 'usr_py_alpha', full_name: 'Alpha Admin', email: 'alpha@test.local', role: 'admin', status: 'active', token_version: 1 };
    const adminB = { id: 'usr_py_beta', full_name: 'Beta Admin', email: 'beta@test.local', role: 'admin', status: 'active', token_version: 1 };
    const auditor = { id: 'usr_py_aud', full_name: 'Auditor Phase Y', email: 'audpy@test.local', role: 'support', is_read_only: true, status: 'active', token_version: 1 };
    const customer = { id: 'usr_py_cust', full_name: 'Mobile Customer', email: 'custpy@test.local', role: 'customer', status: 'active', token_version: 1 };

    if (!Array.isArray(db.data.users)) (db.data as any).users = [];
    (db.data.users as any[]).push(ceo, adminA, adminB, auditor, customer);

    const s = db.data as any;
    s.hacos_feature_flags = {
      ...(s.hacos_feature_flags || {}),
      hacos_master_enabled: true,
      subsections: { ...(s.hacos_feature_flags?.subsections || {}), scale_multitenancy: true },
    };
    db.saveDatabase();

    const tokCeo = generateToken(ceo.id, ceo.role, ceo.token_version);
    const tokA = generateToken(adminA.id, adminA.role, adminA.token_version);
    const tokB = generateToken(adminB.id, adminB.role, adminB.token_version);
    const tokAud = generateToken(auditor.id, auditor.role, auditor.token_version);
    const tokCust = generateToken(customer.id, customer.role, customer.token_version);

    const callJson = async (url: string, tok: string | null, method: string, body?: any, extraHeaders: Record<string, string> = {}) => {
      const headers: Record<string, string> = { 'content-type': 'application/json', ...extraHeaders };
      if (tok) headers.authorization = `Bearer ${tok}`;
      const res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, headers: res.headers, data: await res.json() };
    };

    // 1. Default baseline tenant (tnt_hambaktech) & safety locks closed
    const baseOverview = await callJson(`${hacosBase}/platform/overview`, tokCeo, 'GET');
    assert.equal(baseOverview.status, 200);
    assert.equal(baseOverview.data.active_tenant_id, 'tnt_hambaktech');
    assert.equal(baseOverview.data.safety_locks.task_orchestration, false);
    assert.equal(baseOverview.data.safety_locks.cron_worker, false);
    assert.equal(baseOverview.data.safety_locks.customer_api_access_enabled, false);
    assert.equal(baseOverview.data.safety_locks.live_wallet_billing_enabled, false);
    assert.equal(baseOverview.data.safety_locks.runware_standalone_api_blocked, true);
    assert.equal(baseOverview.data.safety_locks.runware_written_permission_verified, false);

    // 2. Provision two synthetic tenants (Alpha & Beta) + memberships
    const tAlphaRes = await callJson(`${hacosBase}/platform/tenants`, tokCeo, 'POST', {
      tenant_code: 'ALPHA_PARTNER',
      display_name: 'Alpha Partner Tenant',
      primary_country_code: 'NG',
      default_currency: 'NGN',
      status: 'active',
    });
    assert.equal(tAlphaRes.status, 201);
    const tenantAlphaId = tAlphaRes.data.tenant.id;

    const tBetaRes = await callJson(`${hacosBase}/platform/tenants`, tokCeo, 'POST', {
      tenant_code: 'BETA_PARTNER',
      display_name: 'Beta Partner Tenant',
      primary_country_code: 'GH',
      default_currency: 'GHS',
      status: 'active',
    });
    assert.equal(tBetaRes.status, 201);
    const tenantBetaId = tBetaRes.data.tenant.id;

    assert.equal(
      (await callJson(`${hacosBase}/platform/memberships`, tokCeo, 'POST', {
        tenant_id: tenantAlphaId,
        user_id: adminA.id,
        membership_role: 'tenant_admin',
        country_code: 'NG',
      })).status,
      201
    );
    assert.equal(
      (await callJson(`${hacosBase}/platform/memberships`, tokCeo, 'POST', {
        tenant_id: tenantBetaId,
        user_id: adminB.id,
        membership_role: 'tenant_admin',
        country_code: 'GH',
      })).status,
      201
    );

    // 3. Cross-tenant isolation & anti-spoofing enforcement
    const alphaOwn = await callJson(`${hacosBase}/platform/overview`, tokA, 'GET');
    assert.equal(alphaOwn.status, 200);
    assert.equal(alphaOwn.data.active_tenant_id, tenantAlphaId);
    assert.ok(alphaOwn.data.tenants.every((t: any) => t.id === tenantAlphaId));

    const alphaCrossQuery = await callJson(`${hacosBase}/platform/overview?tenant_id=${tenantBetaId}`, tokA, 'GET');
    assert.equal(alphaCrossQuery.status, 403);
    assert.equal(alphaCrossQuery.data.code, 'HACOS_TENANT_SCOPE_DENIED');

    const alphaHeaderSpoof = await callJson(
      `${hacosBase}/platform/overview?tenant_id=${tenantAlphaId}`,
      tokA,
      'GET',
      undefined,
      { 'X-Tenant-Id': tenantBetaId }
    );
    assert.equal(alphaHeaderSpoof.status, 403);
    assert.equal(alphaHeaderSpoof.data.code, 'HACOS_TENANT_SCOPE_DENIED');

    const alphaCrossPricing = await callJson(`${hacosBase}/platform/pricing`, tokA, 'POST', {
      tenant_id: tenantBetaId,
      country_code: 'GH',
      service_code: 'vtu_gh',
      service_name: 'Cross Tenant Attack',
      currency_code: 'GHS',
      upstream_provider_cost: 5,
      customer_price: 8,
    });
    assert.equal(alphaCrossPricing.status, 403);
    assert.equal(alphaCrossPricing.data.code, 'HACOS_TENANT_SCOPE_DENIED');

    // Read-only auditor blocked from mutations
    assert.equal(
      (await callJson(`${hacosBase}/platform/tenants`, tokAud, 'POST', { tenant_code: 'AUD_NO', display_name: 'No' })).status,
      403
    );

    // 4. Country validation & non-CEO regulatory approval protection
    const badTzCountry = await callJson(`${hacosBase}/platform/countries`, tokCeo, 'POST', {
      country_code: 'ZA',
      country_name: 'South Africa',
      currency_code: 'ZAR',
      timezone: 'Mars/Olympus',
    });
    assert.equal(badTzCountry.status, 422);
    assert.equal(badTzCountry.data.code, 'INVALID_TIMEZONE');

    const adminCountry = await callJson(`${hacosBase}/platform/countries`, tokA, 'POST', {
      country_code: 'ZA',
      country_name: 'South Africa',
      currency_code: 'ZAR',
      timezone: 'Africa/Johannesburg',
      regulatory_approved: true,
      status: 'draft',
    });
    assert.equal(adminCountry.status, 201);
    assert.equal(adminCountry.data.country.regulatory_approved, false);
    assert.equal(adminCountry.data.country.config_does_not_grant_regulatory_approval, true);

    // 5. Currency protection: block silent conversions, preserve upstream vs customer costs separately
    const silentFx = await callJson(`${hacosBase}/platform/pricing`, tokA, 'POST', {
      tenant_id: tenantAlphaId,
      country_code: 'NG',
      service_code: 'nin_usd_up',
      service_name: 'NIN Premium',
      currency_code: 'NGN',
      upstream_cost_currency: 'USD',
      upstream_provider_cost: 0.25,
      customer_price: 500,
    });
    assert.equal(silentFx.status, 422);
    assert.equal(silentFx.data.code, 'SILENT_CURRENCY_CONVERSION_FORBIDDEN');

    const validFx = await callJson(`${hacosBase}/platform/pricing`, tokA, 'POST', {
      tenant_id: tenantAlphaId,
      country_code: 'NG',
      service_code: 'nin_usd_up',
      service_name: 'NIN Premium',
      currency_code: 'NGN',
      upstream_cost_currency: 'USD',
      upstream_provider_cost: 0.25,
      customer_price: 500,
      exchange_rate_ref: 'CBN-NFEM-2026-12-13',
      exchange_rate_value: 1550,
    });
    assert.equal(validFx.status, 201);
    assert.equal(validFx.data.pricing.upstream_cost_preserved_separately, true);
    assert.equal(validFx.data.pricing.upstream_cost_currency, 'USD');
    assert.equal(validFx.data.pricing.currency_code, 'NGN');

    // 6. Reusable integration contract
    const ctrRes = await callJson(`${hacosBase}/platform/contracts`, tokA, 'POST', {
      tenant_id: tenantAlphaId,
      country_code: 'NG',
      business_unit: 'identity_kyc',
      service_category: 'verification',
      adapter_class: 'HambakTech\\Services\\Hacos\\Outbound\\NinVerifyAdapter',
      provider_key: 'nimc_partner',
      rate_limit_rpm: 240,
      health_status: 'healthy',
    });
    assert.equal(ctrRes.status, 201);

    // 7. Mobile API v1: version gate (426), rate-limit/version headers, masked push token, cross-tenant IDOR revoke protection
    const oldMobile = await callJson(`${mobileBase}/bootstrap`, tokCust, 'GET', undefined, {
      'X-App-Version': '0.9.5',
    });
    assert.equal(oldMobile.status, 426);
    assert.equal(oldMobile.data.code, 'MOBILE_APP_UPGRADE_REQUIRED');

    const okMobile = await callJson(`${mobileBase}/bootstrap`, tokCust, 'GET', undefined, {
      'X-App-Version': '1.0.2',
    });
    assert.equal(okMobile.status, 200);
    assert.equal(okMobile.headers.get('x-api-version'), 'mobile/v1');
    assert.equal(okMobile.headers.get('x-ratelimit-limit'), '120');

    const regDev = await callJson(`${mobileBase}/devices/register`, tokA, 'POST', {
      tenant_id: tenantAlphaId,
      device_uuid: 'dev-alpha-001122',
      platform: 'android',
      device_label: 'Pixel Alpha Console',
      app_version: '1.0.2',
      push_channel: 'fcm',
      push_token: 'fcm_secret_token_998877665544',
    });
    assert.equal(regDev.status, 201);
    assert.ok(String(regDev.data.device.push_token_masked).includes('****'));
    assert.ok(!String(regDev.data.device.push_token_masked).includes('998877'));

    // Tenant B admin cannot revoke Tenant A's mobile device
    const crossRevoke = await callJson(
      `${hacosBase}/platform/mobile-devices/${regDev.data.device.id}/revoke`,
      tokB,
      'POST',
      {}
    );
    assert.equal(crossRevoke.status, 403);
    assert.equal(crossRevoke.data.code, 'HACOS_TENANT_SCOPE_DENIED');

    // Tenant A admin CAN revoke Tenant A's mobile device
    const ownRevoke = await callJson(
      `${hacosBase}/platform/mobile-devices/${regDev.data.device.id}/revoke`,
      tokA,
      'POST',
      {}
    );
    assert.equal(ownRevoke.status, 200);
    assert.equal(ownRevoke.data.device.status, 'revoked');

    // 8. Real measured concurrent benchmark (200 requests @ concurrency 25) + cache-hit check
    const coldRes = await callJson(`${hacosBase}/platform/overview`, tokCeo, 'GET');
    assert.equal(coldRes.data.cache_hit, false);
    const warmRes = await callJson(`${hacosBase}/platform/overview`, tokCeo, 'GET');
    assert.equal(warmRes.data.cache_hit, true);

    const totalReqs = 200;
    const concurrency = 25;
    const latencies: number[] = [];
    let nextIdx = 0;
    let okCount = 0;
    const benchStart = performance.now();

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (true) {
          const i = nextIdx++;
          if (i >= totalReqs) break;
          const r0 = performance.now();
          const url = i % 2 === 0 ? `${hacosBase}/platform/overview` : `${mobileBase}/bootstrap`;
          const res = await fetch(url, {
            headers: { authorization: `Bearer ${tokCeo}`, 'x-app-version': '1.0.2' },
          });
          await res.arrayBuffer();
          latencies.push(performance.now() - r0);
          if (res.status === 200) okCount++;
        }
      })
    );

    const elapsedSec = (performance.now() - benchStart) / 1000;
    latencies.sort((a, b) => a - b);
    const p50 = percentile(latencies, 50);
    const p95 = percentile(latencies, 95);
    const p99 = percentile(latencies, 99);
    const rps = Number((totalReqs / Math.max(elapsedSec, 0.001)).toFixed(1));

    assert.equal(okCount, totalReqs);
    assert.ok(p50 > 0 && p95 >= p50 && p99 >= p95);
    console.log(
      `[Phase Y Benchmark] 200 requests @ c=25 -> ok=${okCount}/${totalReqs}, p50=${p50}ms, p95=${p95}ms, p99=${p99}ms, rps=${rps}`
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
