/**
 * @file scripts/tests/hacos_phase_q_public_api.test.ts
 * Automated verification suite for HACOS Phase Q — Inbound Public API Gateway.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { publicApiRouter } from '../../server/routes/publicApi';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import { ipMatchesAllowlist } from '../../server/services/publicApiGatewayService';

const ROOT = process.cwd();

test('Phase Q SQL migration & rollback symmetry, MySQL 8 DDL, PHP wiring, Runware lock & Frontend safety', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_q_public_api_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_q_public_api_rollback.sql'),
    'utf8'
  );

  // MySQL 8 strict DDL checks (no ADD/DROP COLUMN IF NOT EXISTS)
  assert.doesNotMatch(upgradeSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  assert.doesNotMatch(rollbackSql, /DROP\s+COLUMN\s+IF\s+EXISTS/i);
  assert.match(upgradeSql, /INFORMATION_SCHEMA\.COLUMNS/i);
  assert.match(upgradeSql, /UNIQUE KEY `uq_hpar_acct_idem` \(`api_account_id`, `idempotency_key`\)/i);

  const createdTables = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const droppedTables = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(createdTables.length, 4);
  assert.equal(droppedTables.length, 4);
  assert.deepEqual([...createdTables].sort(), [...droppedTables].sort());

  // Verify Phase P aligned outbound_service_code values and zero Runware public resale endpoints
  for (const key of ['airtime', 'data', 'nin_verify', 'bvn_verify']) {
    assert.ok(upgradeSql.includes(`'${key}'`), `Missing Phase P outbound key '${key}' in Phase Q SQL`);
  }
  assert.doesNotMatch(upgradeSql, /\/api\/v1\/public\/ai\/runware/i);
  assert.doesNotMatch(upgradeSql, /\/api\/v1\/public\/admin/i);

  // Verify PHP SchemaSync, Foundation, Controller & Index wiring
  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseQPublicApiSchema/);

  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseQPublicApiSchema/);

  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/PublicApiGatewayController.php'), 'utf8');
  assert.match(ctrlPhp, /publicHealth/);
  assert.match(ctrlPhp, /handlePublicDispatch/);
  assert.match(ctrlPhp, /adminOverview/);

  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /\/api\/v1\/public\/health/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/public-gateway\/overview/);

  // Verify CIDR allowlist helper
  assert.equal(ipMatchesAllowlist('41.203.10.5', ['41.203.10.0/24']), true);
  assert.equal(ipMatchesAllowlist('41.203.11.5', ['41.203.10.0/24']), false);
  assert.equal(ipMatchesAllowlist('::ffff:127.0.0.1', ['127.0.0.1']), true);

  // Frontend Tailwind / safety invariants
  for (const rel of [
    'src/components/hacos/HacosPublicGatewayTab.tsx',
    'src/pages/admin/hacos/HacosCommercialPage.tsx',
  ]) {
    const tsx = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(tsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML/);
  }
});

test('Express Phase Q E2E: kill switch, abuse lockout, key lifecycle, CIDR, scopes, payload limit, Runware lock, idempotency, PII masking, rate/quota limits & Command Centre metrics', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/v1/public', publicApiRouter);
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const pubBase = `http://127.0.0.1:${port}/api/v1/public`;
  const adminBase = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = {
      id: 'usr_pq_ceo',
      full_name: 'PQ CEO',
      email: 'ceo.pq@test.local',
      role: 'superadmin',
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
    };
    const custUser = {
      id: 'usr_pq_cust',
      full_name: 'PQ Partner',
      email: 'partner.pq@test.local',
      role: 'customer',
      status: 'active',
      token_version: 1,
      wallet_balance: 25000,
    };
    db.data.users = [...(db.data.users || []), ceoUser, custUser];
    db.data.hacos_commercial_authorizations = {
      id: 'hcauth_default_gate',
      policy_key: 'global_commercial_gate',
      customer_api_access_enabled: false,
      live_wallet_billing_enabled: false,
      runware_standalone_api_blocked: true,
      runware_written_permission_verified: false,
    };
    db.saveDatabase();

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, ceoUser.token_version);
    const custToken = generateToken(custUser.id, custUser.role, custUser.token_version);

    const adminReq = async (urlPath: string, opts: RequestInit = {}) => {
      const r = await fetch(`${adminBase}${urlPath}`, {
        ...opts,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ceoToken}`,
          ...(opts.headers || {}),
        },
      });
      return { status: r.status, headers: r.headers, data: (await r.json()) as any };
    };

    const pubReq = async (urlPath: string, opts: RequestInit = {}) => {
      const r = await fetch(`${pubBase}${urlPath}`, {
        ...opts,
        headers: {
          'Content-Type': 'application/json',
          ...(opts.headers || {}),
        },
      });
      return { status: r.status, headers: r.headers, data: (await r.json()) as any };
    };

    // 1. Public health fast-path works while CEO gate is locked closed
    const health = await pubReq('/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.gateway_access, 'disabled_by_ceo_gate');
    assert.equal(health.data.live_billing, 'disabled_by_ceo_gate');
    assert.ok(health.headers.get('x-request-id'));

    // 2. Fail-closed CEO gate blocks consumer endpoints by default
    const closedServices = await pubReq('/services');
    assert.equal(closedServices.status, 403);
    assert.equal(closedServices.data.code, 'PUBLIC_API_DISABLED');

    // Temporarily open customer_api_access_enabled ONLY (keep live_wallet_billing_enabled = false!)
    db.data.hacos_commercial_authorizations.customer_api_access_enabled = true;
    db.saveDatabase();

    // 3. Human JWT rejected (must be hbk_* consumer key)
    const jwtAttempt = await pubReq('/services', { headers: { Authorization: `Bearer ${custToken}` } });
    assert.equal(jwtAttempt.status, 401);
    assert.equal(jwtAttempt.data.code, 'PUBLIC_API_KEY_REQUIRED');

    // Trigger abuse lockout after 5 invalid attempts (already 1 above -> 4 more invalid keys)
    for (let i = 0; i < 4; i++) {
      const bad = await pubReq('/services', { headers: { 'X-Api-Key': `hbk_test_invalid_${i}` } });
      assert.equal(bad.status, 401);
      assert.equal(bad.data.code, 'INVALID_API_KEY');
    }
    const lockedOut = await pubReq('/services', { headers: { 'X-Api-Key': 'hbk_test_after_lockout' } });
    assert.equal(lockedOut.status, 429);
    assert.equal(lockedOut.data.code, 'API_AUTH_ABUSE_LOCKOUT');
    assert.ok(Number(lockedOut.headers.get('retry-after')) > 0);

    // Clear abuse counters so positive tests proceed cleanly
    db.data.hacos_public_api_abuse_counters = [];
    db.saveDatabase();

    // 4. Create API account + active sandbox app + issue hbk_test_* key
    const acctRes = await adminReq('/commercial/api-accounts', {
      method: 'POST',
      body: JSON.stringify({
        user_id: custUser.id,
        plan_tier: 'developer',
        rpm_limit: 50,
        daily_request_limit: 100,
        monthly_request_limit: 500,
        status: 'active',
      }),
    });
    assert.equal(acctRes.status, 201);
    const accountId = acctRes.data.api_account.id;

    const appRes = await adminReq('/public-gateway/apps', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: accountId,
        app_name: 'PQ Sandbox App',
        environment: 'sandbox',
        allowed_scopes: ['public:read', 'catalog:read', 'account:read', 'telecom:read', 'telecom:write', 'identity:verify', 'printing:read'],
        ip_allowlist: [],
        status: 'active',
      }),
    });
    assert.equal(appRes.status, 201);
    const appId = appRes.data.app.id;

    const keyRes = await adminReq(`/public-gateway/api-accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({
        app_id: appId,
        environment: 'sandbox',
        key_label: 'PQ Sandbox Primary',
      }),
    });
    assert.equal(keyRes.status, 201);
    assert.equal(keyRes.data.api_key.key_hash, undefined);
    const sbxKey: string = keyRes.data.plaintext_key_once;
    const sbxKeyId: string = keyRes.data.api_key.id;
    assert.ok(sbxKey.startsWith('hbk_test_'));

    // 5. Valid sandbox GET requests
    const svcRes = await pubReq('/services', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(svcRes.status, 200);
    assert.ok(svcRes.data.count >= 8);
    assert.ok(svcRes.headers.get('x-ratelimit-limit'));

    const accSummary = await pubReq('/account', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(accSummary.status, 200);
    assert.equal(accSummary.data.account.environment, 'sandbox');

    const plansRes = await pubReq('/telecom/plans?network=MTN', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(plansRes.status, 200);
    assert.ok(Array.isArray(plansRes.data.plans));

    const printRes = await pubReq('/printing/catalog', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(printRes.status, 200);

    // 6. Environment mismatch check
    const envMismatch = await pubReq('/services', {
      headers: { 'X-Api-Key': sbxKey, 'X-Api-Environment': 'production' },
    });
    assert.equal(envMismatch.status, 403);
    assert.equal(envMismatch.data.code, 'ENVIRONMENT_MISMATCH');

    // 7. Unexposed internal route probe
    const internalProbe = await pubReq('/admin/users', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(internalProbe.status, 404);
    assert.equal(internalProbe.data.code, 'ENDPOINT_NOT_EXPOSED');

    // 8. Payload too large (413)
    const bigBody = { nin: '12345678901', pad: 'x'.repeat(70000) };
    const bigRes = await pubReq('/identity/nin-verify', {
      method: 'POST',
      headers: { 'X-Api-Key': sbxKey, 'Idempotency-Key': 'idem_big_01' },
      body: JSON.stringify(bigBody),
    });
    assert.equal(bigRes.status, 413);
    assert.equal(bigRes.data.code, 'PAYLOAD_TOO_LARGE');

    // 9. Mutating POST idempotency, PII masking & conflict detection
    const missingIdem = await pubReq('/identity/nin-verify', {
      method: 'POST',
      headers: { 'X-Api-Key': sbxKey },
      body: JSON.stringify({ nin: '12345678901' }),
    });
    assert.equal(missingIdem.status, 422);
    assert.equal(missingIdem.data.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const nin1 = await pubReq('/identity/nin-verify', {
      method: 'POST',
      headers: { 'X-Api-Key': sbxKey, 'Idempotency-Key': 'idem_nin_01' },
      body: JSON.stringify({ nin: '12345678901' }),
    });
    assert.equal(nin1.status, 200);
    assert.equal(nin1.data.verification.nin_masked, '123*******1');
    assert.equal(nin1.data.charged_amount_ngn, 0);
    assert.equal(nin1.data.idempotent_replay, false);

    const ninReplay = await pubReq('/identity/nin-verify', {
      method: 'POST',
      headers: { 'X-Api-Key': sbxKey, 'Idempotency-Key': 'idem_nin_01' },
      body: JSON.stringify({ nin: '12345678901' }),
    });
    assert.equal(ninReplay.status, 200);
    assert.equal(ninReplay.data.idempotent_replay, true);
    assert.equal(ninReplay.data.original_request_id, nin1.data.request_id);

    const ninConflict = await pubReq('/identity/nin-verify', {
      method: 'POST',
      headers: { 'X-Api-Key': sbxKey, 'Idempotency-Key': 'idem_nin_01' },
      body: JSON.stringify({ nin: '98765432109' }),
    });
    assert.equal(ninConflict.status, 409);
    assert.equal(ninConflict.data.code, 'IDEMPOTENCY_CONFLICT');

    // 10. Scope enforcement & IP allowlist enforcement
    const scopedKeyRes = await adminReq(`/public-gateway/api-accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({
        app_id: appId,
        environment: 'sandbox',
        key_label: 'Limited Read Key',
        scopes: ['public:read'],
      }),
    });
    assert.equal(scopedKeyRes.status, 201);
    const limitedScopeAttempt = await pubReq('/telecom/airtime', {
      method: 'POST',
      headers: { 'X-Api-Key': scopedKeyRes.data.plaintext_key_once, 'Idempotency-Key': 'idem_scope_1' },
      body: JSON.stringify({ network: 'MTN', phone: '08030000000', amount_ngn: 100 }),
    });
    assert.equal(limitedScopeAttempt.status, 403);
    assert.equal(limitedScopeAttempt.data.code, 'INSUFFICIENT_API_SCOPE');

    const ipKeyRes = await adminReq(`/public-gateway/api-accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({
        app_id: appId,
        environment: 'sandbox',
        key_label: 'IP Locked Key',
        ip_allowlist: ['203.0.113.0/24'],
      }),
    });
    const ipDenied = await pubReq('/services', { headers: { 'X-Api-Key': ipKeyRes.data.plaintext_key_once } });
    assert.equal(ipDenied.status, 403);
    assert.equal(ipDenied.data.code, 'IP_NOT_ALLOWLISTED');

    // 11. Runware resale hard-lock enforcement
    db.data.hacos_public_api_endpoints.push({
      id: 'hpep_runware_test',
      endpoint_key: 'public.ai.runware_test',
      http_method: 'POST',
      path_pattern: '/api/v1/public/ai/runware-test',
      service_category: 'ai',
      summary: 'Synthetic Runware lock check',
      required_scope: 'public:read',
      requires_wallet_billing: false,
      sandbox_supported: false,
      production_supported: false,
      is_enabled: false,
      is_runware_derived: true,
      rate_limit_rpm: 10,
      max_payload_bytes: 1024,
    });
    db.saveDatabase();
    const runwareEnableAttempt = await adminReq('/public-gateway/endpoints/public.ai.runware_test', {
      method: 'PUT',
      body: JSON.stringify({ is_enabled: true }),
    });
    assert.equal(runwareEnableAttempt.status, 403);
    assert.equal(runwareEnableAttempt.data.code, 'RUNWARE_RESALE_LOCK_ENFORCED');

    // 12. Production key rejected when live_wallet_billing_enabled = false
    const prodAppRes = await adminReq('/public-gateway/apps', {
      method: 'POST',
      body: JSON.stringify({
        api_account_id: accountId,
        app_name: 'PQ Prod App',
        environment: 'production',
        allowed_scopes: ['public:read', 'identity:verify'],
        status: 'active',
      }),
    });
    assert.equal(prodAppRes.status, 201);
    const prodKeyRes = await adminReq(`/public-gateway/api-accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({ app_id: prodAppRes.data.app.id, environment: 'production', key_label: 'PQ Prod Key' }),
    });
    assert.ok(prodKeyRes.data.plaintext_key_once.startsWith('hbk_live_'));
    const prodChargeBlocked = await pubReq('/identity/nin-verify', {
      method: 'POST',
      headers: { 'X-Api-Key': prodKeyRes.data.plaintext_key_once, 'Idempotency-Key': 'idem_prod_1' },
      body: JSON.stringify({ nin: '12345678901' }),
    });
    assert.equal(prodChargeBlocked.status, 403);
    assert.equal(prodChargeBlocked.data.code, 'LIVE_WALLET_BILLING_DISABLED');

    // 13. Suspended app check
    await adminReq(`/public-gateway/apps/${appId}`, {
      method: 'PUT',
      body: JSON.stringify({ api_account_id: accountId, status: 'suspended' }),
    });
    const suspAppRes = await pubReq('/services', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(suspAppRes.status, 403);
    assert.equal(suspAppRes.data.code, 'PUBLIC_APP_NOT_ACTIVE');
    await adminReq(`/public-gateway/apps/${appId}`, {
      method: 'PUT',
      body: JSON.stringify({ api_account_id: accountId, status: 'active' }),
    });

    // 14. Key rotation revokes old key and records rotated_from_key_id
    const rotRes = await adminReq(`/public-gateway/api-accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({
        app_id: appId,
        environment: 'sandbox',
        key_label: 'PQ Rotated Key',
        rotate_from_key_id: sbxKeyId,
      }),
    });
    assert.equal(rotRes.status, 201);
    assert.equal(rotRes.data.api_key.rotated_from_key_id, sbxKeyId);
    const oldKeyAfterRot = await pubReq('/services', { headers: { 'X-Api-Key': sbxKey } });
    assert.equal(oldKeyAfterRot.status, 401);
    assert.equal(oldKeyAfterRot.data.code, 'API_KEY_REVOKED');

    // 15. Rate limit enforcement (RPM=1 override) & Command Centre Widget 10 metrics
    const rpmKeyRes = await adminReq(`/public-gateway/api-accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({
        app_id: appId,
        environment: 'sandbox',
        key_label: 'RPM 1 Key',
        rpm_limit_override: 1,
      }),
    });
    const ok1 = await pubReq('/services', { headers: { 'X-Api-Key': rpmKeyRes.data.plaintext_key_once } });
    assert.equal(ok1.status, 200);
    const rateLimited = await pubReq('/services', { headers: { 'X-Api-Key': rpmKeyRes.data.plaintext_key_once } });
    assert.equal(rateLimited.status, 429);
    assert.equal(rateLimited.data.code, 'RATE_LIMIT_EXCEEDED');

    const cc = await adminReq('/command-centre/overview');
    assert.equal(cc.status, 200);
    assert.ok(cc.data.widgets.commercial_api.public_api_apps_active >= 2);
    assert.ok(cc.data.widgets.commercial_api.public_api_endpoints_enabled >= 8);
    assert.ok(cc.data.widgets.commercial_api.public_api_requests_count >= 5);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
