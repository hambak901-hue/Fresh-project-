/**
 * @file scripts/tests/hacos_phase_p_outbound.test.ts
 * Automated verification suite for HACOS Phase P — Outbound External Provider Integrations.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import { decryptOutboundSecret } from '../../server/services/hacosOutboundProviderService';

const ROOT = process.cwd();

test('Phase P SQL migration & rollback symmetry, MySQL 8 DDL, PHP contracts & Frontend safety', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_p_outbound_providers_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_p_outbound_providers_rollback.sql'),
    'utf8'
  );

  // MySQL 8 DDL constraints & 4-table upgrade/rollback symmetry
  assert.doesNotMatch(upgradeSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  assert.doesNotMatch(rollbackSql, /DROP\s+COLUMN\s+IF\s+EXISTS/i);
  assert.match(upgradeSql, /UNIQUE KEY `uq_hopl_idem` \(`business_service_key`, `idempotency_key`\)/i);

  const createdTables = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const droppedTables = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(createdTables.length, 4);
  assert.equal(droppedTables.length, 4);
  assert.deepEqual([...createdTables].sort(), [...droppedTables].sort());

  // Verify all 9 canonical seeded providers and 12 seeded routes exist in upgrade SQL
  for (const key of ['vtpass', 'ulamadata', 'paystack', 'flutterwave', '2sureverify', 'veripine', 'termii_sms', 'hambak_smtp', 'runware_ai']) {
    assert.ok(upgradeSql.includes(`'${key}'`), `Missing seeded provider '${key}' in upgrade SQL`);
  }
  assert.match(upgradeSql, /hspr_airtime_1/);
  assert.match(upgradeSql, /hspr_ai_1/);

  // PHP SchemaSync, Foundation, Controller & Index wiring checks
  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhasePOutboundProvidersSchema/);

  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhasePOutboundProvidersSchema/);

  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosIntegrationsController.php'), 'utf8');
  assert.doesNotMatch(ctrlPhp, /Response::created|getQuery\(/);
  assert.match(ctrlPhp, /outboundOverview/);
  assert.match(ctrlPhp, /executeOutbound/);

  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /\/api\/v1\/hacos\/integrations\/outbound\/overview/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/integrations\/outbound\/execute/);

  // Frontend Tailwind / safety invariants
  for (const rel of [
    'src/pages/admin/hacos/HacosIntegrationsPage.tsx',
    'src/pages/admin/hacos/HacosCommandCentrePage.tsx',
  ]) {
    const tsx = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(tsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML/);
  }
});

test('Express Phase P E2E: RBAC, SSRF, AEAD encryption, rotate/revoke, Tier 4 gate, idempotency, circuit breaker failover & scrubbing', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_pp_ceo', full_name: 'PP CEO', email: 'ceo.pp@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 0 };
    const custUser = { id: 'usr_pp_cust', full_name: 'PP Customer', email: 'cust.pp@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: 0 };
    const opsUser = {
      id: 'usr_pp_ops',
      full_name: 'PP Ops Manager',
      email: 'ops.pp@test.local',
      role: 'staff',
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
      scoped_departments: ['OPS', 'TECH'],
      permissions: ['hacos', 'hacos.integrations.view', 'hacos.integrations.manage', 'hacos.integrations.execute', 'hacos.providers.manage'],
    };
    const audUser = {
      id: 'usr_pp_aud',
      full_name: 'PP Auditor',
      email: 'aud.pp@test.local',
      role: 'staff',
      is_read_only: true,
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
      permissions: ['hacos', 'hacos.audit.read', 'hacos.integrations.view'],
    };
    db.data.users.push(ceoUser, custUser, opsUser, audUser);

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const custToken = generateToken(custUser.id, custUser.role, 3600, 1);
    const opsToken = generateToken(opsUser.id, opsUser.role, 3600, 1);
    const audToken = generateToken(audUser.id, audUser.role, 3600, 1);

    // 1) Auth & RBAC enforcement: unauthenticated 401, customer 403, auditor view allowed & mutate blocked
    const noAuth = await fetch(`${baseUrl}/integrations/outbound/overview`);
    assert.equal(noAuth.status, 401);

    const custAuth = await fetch(`${baseUrl}/integrations/outbound/overview`, {
      headers: { Authorization: `Bearer ${custToken}` },
    });
    assert.equal(custAuth.status, 403);

    const audView = await fetch(`${baseUrl}/integrations/outbound/overview`, {
      headers: { Authorization: `Bearer ${audToken}` },
    });
    assert.equal(audView.status, 200);
    const ovJson: any = await audView.json();
    assert.equal(ovJson.providers.length, 9);
    assert.equal(ovJson.routes.length, 12);
    assert.equal(ovJson.summary.outbound_boundary_isolated, true);
    // Ensure credentials_encrypted is never returned on overview
    for (const p of ovJson.providers) {
      assert.equal(p.credentials_encrypted, undefined);
      assert.equal(p.has_credentials, false);
    }

    const audMutate = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass/credentials/rotate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${audToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'sk_test_should_block' }),
    });
    assert.equal(audMutate.status, 403);

    // 2) SSRF URL blocking
    for (const badUrl of [
      'http://api.example.com',
      'https://localhost/api',
      'https://127.0.0.1/api',
      'https://169.254.169.254/latest/meta-data',
      'https://[::ffff:127.0.0.1]/admin',
    ]) {
      const ssrfRes = await fetch(`${baseUrl}/integrations/outbound/providers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider_key: 'ssrf_probe_test',
          display_name: 'SSRF Probe',
          base_url: badUrl,
        }),
      });
      assert.equal(ssrfRes.status, 422, `Expected SSRF block for ${badUrl}`);
      assert.equal(((await ssrfRes.json()) as any).code, 'SSRF_HOST_BLOCKED');
    }

    // 3) Health probe reports unconfigured when no secret is stored, then simulated_sandbox once encrypted secret is saved
    const unconfHealth = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass/health-test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}` },
    });
    assert.equal(unconfHealth.status, 200);
    const unconfJson: any = await unconfHealth.json();
    assert.equal(unconfJson.health_result.ok, false);
    assert.equal(unconfJson.health_result.execution_mode, 'unconfigured');
    assert.equal(unconfJson.health_result.normalized_error_code, 'CREDENTIALS_NOT_CONFIGURED');

    // Save + encrypt credentials under context hacos_outbound_provider_secret_v1
    const rawSecret = 'vtpass_live_test_secret_987654321';
    const saveCredsRes = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        availability_status: 'active',
        credentials: { api_key: 'vtpass_pk_1234', secret_key: rawSecret },
      }),
    });
    assert.equal(saveCredsRes.status, 200);
    const savedJson: any = await saveCredsRes.json();
    assert.equal(savedJson.provider.has_credentials, true);
    assert.equal(savedJson.provider.credentials_encrypted, undefined);
    assert.ok(savedJson.provider.secret_masked);
    assert.ok(!String(savedJson.provider.secret_masked).includes(rawSecret));

    // Verify at-rest storage is v2gcm AEAD and round-trips through decryptOutboundSecret
    const storedVtpass = (db.data as any).hacos_outbound_providers.find((p: any) => p.provider_key === 'vtpass');
    assert.match(String(storedVtpass.credentials_encrypted), /^v2gcm:1:/);
    assert.equal(decryptOutboundSecret(storedVtpass.credentials_encrypted).secret_key, rawSecret);

    const simHealth = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass/health-test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}` },
    });
    assert.equal(simHealth.status, 200);
    const simHealthJson: any = await simHealth.json();
    assert.equal(simHealthJson.health_result.ok, true);
    assert.equal(simHealthJson.health_result.execution_mode, 'simulated_sandbox');

    // Rotate increments key_version; revoke clears secret and pauses availability
    const rotRes = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass/credentials/rotate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: 'vtpass_pk_rotated', secret_key: 'vtpass_sk_rotated_999999' }),
    });
    assert.equal(rotRes.status, 200);
    const rotJson: any = await rotRes.json();
    assert.equal(rotJson.provider.key_version, 2);
    assert.equal(rotJson.provider.credentials_encrypted, undefined);

    // Department scope blocks OPS staff from revoking COMP provider (veripine), CEO succeeds
    const deptBlockedRev = await fetch(`${baseUrl}/integrations/outbound/providers/veripine/credentials/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Cross-dept test' }),
    });
    assert.equal(deptBlockedRev.status, 403);
    assert.equal(((await deptBlockedRev.json()) as any).code, 'DEPARTMENT_SCOPE_DENIED');

    const revRes = await fetch(`${baseUrl}/integrations/outbound/providers/veripine/credentials/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Decommission verification' }),
    });
    assert.equal(revRes.status, 200);
    const revJson: any = await revRes.json();
    assert.equal(revJson.provider.has_credentials, false);
    assert.equal(revJson.provider.availability_status, 'paused');

    // 4) Tier 4 / Tier 3 governance gate on production promotion & ceiling raise
    const prodPromoteReq = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        environment_assignment: 'production',
        rationale: 'Request production go-live after sandbox checks',
      }),
    });
    assert.equal(prodPromoteReq.status, 201);
    const propJson: any = await prodPromoteReq.json();
    assert.equal(propJson.approval_required, true);
    assert.equal(propJson.approval.tier, 4);
    assert.equal(propJson.proposal.change_type, 'outbound_provider_production_promote');

    // Without CEO approval status, passing approval_id is blocked
    const unapprovedExec = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        environment_assignment: 'production',
        approval_id: propJson.approval.id,
      }),
    });
    assert.equal(unapprovedExec.status, 422);
    assert.equal(((await unapprovedExec.json()) as any).code, 'APPROVAL_NOT_APPROVED');

    // Approve Tier 4 request and apply production promotion
    const storedApr = (db.data as any).hacos_approvals.find((a: any) => a.id === propJson.approval.id);
    storedApr.status = 'approved';
    const approvedExec = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        environment_assignment: 'production',
        approval_id: propJson.approval.id,
      }),
    });
    assert.equal(approvedExec.status, 200);
    assert.equal(((await approvedExec.json()) as any).provider.environment_assignment, 'production');

    // 5) Outbound route update + Idempotency replay + Secret scrubbing
    const routeSave = await fetch(`${baseUrl}/integrations/outbound/routes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_service_key: 'airtime',
        provider_key: 'vtpass',
        country_code: 'NG',
        priority_order: 1,
        is_primary: true,
        is_enabled: true,
        failover_enabled: true,
      }),
    });
    assert.equal(routeSave.status, 200);

    const idemKey = 'idem_airtime_001';
    const logsBefore = (db.data as any).hacos_outbound_provider_logs.length;
    const execFirst = await fetch(`${baseUrl}/integrations/outbound/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_service_key: 'airtime',
        operation: 'airtime_purchase',
        country_code: 'NG',
        mode: 'sandbox_test',
        idempotency_key: idemKey,
        payload: { phone: '08030001111', amount_ngn: 500, api_key: 'SHOULD_NOT_BE_LOGGED_RAW' },
      }),
    });
    assert.equal(execFirst.status, 200);
    const execFirstJson: any = await execFirst.json();
    assert.equal(execFirstJson.ok, true);
    assert.equal(execFirstJson.idempotent_replay, false);
    assert.equal(execFirstJson.provider_key, 'vtpass');
    assert.equal(execFirstJson.execution_mode, 'simulated_sandbox');

    // Check secret scrubbing on latest log
    const firstLog = (db.data as any).hacos_outbound_provider_logs[0];
    assert.equal(firstLog.request_summary.api_key, '[REDACTED]');

    // Replay same idempotency_key must NOT create a new log row
    const execReplay = await fetch(`${baseUrl}/integrations/outbound/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_service_key: 'airtime',
        operation: 'airtime_purchase',
        country_code: 'NG',
        mode: 'sandbox_test',
        idempotency_key: idemKey,
      }),
    });
    assert.equal(execReplay.status, 200);
    const replayJson: any = await execReplay.json();
    assert.equal(replayJson.idempotent_replay, true);
    assert.equal(replayJson.request_id, execFirstJson.request_id);
    assert.equal((db.data as any).hacos_outbound_provider_logs.length, logsBefore + 1);

    // 6) Circuit breaker trip at 3 consecutive failures + priority #2 failover + manual reset
    for (let attempt = 1; attempt <= 3; attempt++) {
      const failRes = await fetch(`${baseUrl}/integrations/outbound/execute`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_service_key: 'airtime',
          operation: 'airtime_purchase',
          country_code: 'NG',
          mode: 'sandbox_test',
          idempotency_key: `idem_failover_${attempt}`,
          simulate_provider_failures: { vtpass: 'UPSTREAM_TIMEOUT' },
        }),
      });
      assert.equal(failRes.status, 200);
      const fj: any = await failRes.json();
      assert.equal(fj.ok, true);
      assert.equal(fj.failover_used, true);
      assert.equal(fj.fallback_from_provider_key, 'vtpass');
      assert.equal(fj.provider_key, 'ulamadata');
    }

    assert.equal(storedVtpass.circuit_state, 'open');

    // Next call without simulation must automatically skip open vtpass circuit and route to ulamadata
    const autoSkip = await fetch(`${baseUrl}/integrations/outbound/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_service_key: 'airtime',
        operation: 'airtime_purchase',
        country_code: 'NG',
        mode: 'sandbox_test',
        idempotency_key: 'idem_autoskip_open',
      }),
    });
    assert.equal(autoSkip.status, 200);
    const skipJson: any = await autoSkip.json();
    assert.equal(skipJson.provider_key, 'ulamadata');
    assert.equal(skipJson.fallback_from_provider_key, 'vtpass');

    // Command Centre widget reflects outbound open circuit & active count
    const ccRes = await fetch(`${baseUrl}/command-centre/overview`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(ccRes.status, 200);
    const ccJson: any = await ccRes.json();
    assert.ok(ccJson.widgets.provider_model_health.outbound_open_circuits >= 1);
    assert.ok(ccJson.widgets.provider_model_health.outbound_providers_active >= 1);

    // Reset circuit closes vtpass circuit cleanly
    const resetRes = await fetch(`${baseUrl}/integrations/outbound/providers/vtpass/circuit-reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}` },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(((await resetRes.json()) as any).provider.circuit_state, 'closed');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
