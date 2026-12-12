/**
 * @file scripts/tests/hacos_phase_w_regression.test.ts
 * HACOS Phase W — Cross-Phase Regression & Staging Readiness Verification Suite.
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
import { executeWithResilienceGuard } from '../../server/services/hacosResilienceService';

const ROOT = process.cwd();

test('Phase W MySQL 8 migration safety & rollback symmetry across Phases T, U, V and core HACOS', () => {
  const migDir = path.join(ROOT, 'backend/database/migrations');
  const upgradeFiles = fs
    .readdirSync(migDir)
    .filter((f) => f.startsWith('2026_12_hacos_') && f.endsWith('_upgrade.sql'))
    .sort();

  assert.ok(upgradeFiles.length >= 16, `Expected full HACOS migration inventory, found ${upgradeFiles.length}`);

  const forbiddenDuplicateTables = new Set([
    'users',
    'wallets',
    'wallet_ledger',
    'transactions',
    'hacos_wallets',
    'hacos_wallet_ledger',
    'hacos_ledger',
    'hacos_customers',
  ]);

  for (const upg of upgradeFiles) {
    const rb = upg.replace('_upgrade.sql', '_rollback.sql');
    const rbPath = path.join(migDir, rb);
    assert.ok(fs.existsSync(rbPath), `Missing rollback migration for ${upg}`);

    const upSql = fs.readFileSync(path.join(migDir, upg), 'utf8');
    const rbSql = fs.readFileSync(rbPath, 'utf8');
    const upSqlNoComments = upSql.replace(/--.*$/gm, '');

    // MySQL 8 compatibility: never use MariaDB-only IF NOT EXISTS column/index clauses
    assert.doesNotMatch(upSqlNoComments, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i, `${upg} uses non-MySQL-8 ADD COLUMN IF NOT EXISTS`);
    assert.doesNotMatch(upSqlNoComments, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS/i, `${upg} uses non-MySQL-8 CREATE INDEX IF NOT EXISTS`);
    assert.doesNotMatch(rbSql, /DROP\s+DATABASE/i, `${rb} must not drop database`);
  }

  // Strict table + index drop symmetry check on Phases T, U, V
  for (const pair of [
    '2026_12_hacos_phase_t_reporting_automation',
    '2026_12_hacos_phase_u_security_compliance',
    '2026_12_hacos_phase_v_performance_resilience',
  ]) {
    const upSql = fs.readFileSync(path.join(migDir, `${pair}_upgrade.sql`), 'utf8');
    const rbSql = fs.readFileSync(path.join(migDir, `${pair}_rollback.sql`), 'utf8');
    const created = [...upSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
    const dropped = [...rbSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);

    assert.deepEqual([...created].sort(), [...dropped].sort(), `Asymmetric rollback tables for ${pair}`);
    for (const tbl of created) {
      assert.ok(!forbiddenDuplicateTables.has(tbl), `${pair} duplicates core table ${tbl}`);
    }

    const addIdx = [...upSql.matchAll(/ADD INDEX\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
    const dropIdx = [...rbSql.matchAll(/DROP INDEX\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
    assert.deepEqual([...addIdx].sort(), [...dropIdx].sort(), `Asymmetric rollback indexes for ${pair}`);
  }
});

test('Phase W Cross-Phase E2E Regression: Safety Locks, RBAC, Phase S Billing, Phase T DLQ/Schedule, Phase U DLP/DSAR, Phase V Resilience', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceo = { id: 'usr_pw_ceo', full_name: 'CEO Phase W', email: 'ceopw@test.local', role: 'superadmin', status: 'active', token_version: 1 };
    const opsMgr = { id: 'usr_pw_ops', full_name: 'OPS Mgr PW', email: 'opspw@test.local', role: 'manager', status: 'active', token_version: 1, scoped_departments: ['OPS'] };
    const auditor = { id: 'usr_pw_aud', full_name: 'Auditor PW', email: 'audpw@test.local', role: 'support', status: 'active', token_version: 1, is_read_only: true };
    const customer = { id: 'usr_pw_cust', full_name: 'Customer PW', email: 'custpw@test.local', phone: '08099998888', role: 'customer', status: 'active', token_version: 1 };

    if (!Array.isArray(db.data.users)) (db.data as any).users = [];
    if (!Array.isArray((db.data as any).wallets)) (db.data as any).wallets = [];
    (db.data.users as any[]).push(ceo, opsMgr, auditor, customer);
    (db.data as any).wallets.push({ id: 'wal_pw_cust', user_id: customer.id, balance: 5000, currency: 'NGN', status: 'active' });

    const s = db.data as any;
    delete s.hacos_commercial_authorizations; // ensure fresh default closed locks are asserted
    s.hacos_feature_flags = {
      ...(s.hacos_feature_flags || {}),
      hacos_master_enabled: true,
      subsections: {
        ...(s.hacos_feature_flags?.subsections || {}),
        reports_automation: true,
        security_compliance: true,
        performance_resilience: true,
      },
      future_phases: {
        ...(s.hacos_feature_flags?.future_phases || {}),
        task_orchestration: false,
        cron_worker: false,
      },
    };
    db.saveDatabase();

    const tokCeo = generateToken(ceo.id, ceo.role, ceo.token_version);
    const tokOps = generateToken(opsMgr.id, opsMgr.role, opsMgr.token_version);
    const tokAud = generateToken(auditor.id, auditor.role, auditor.token_version);
    const tokCust = generateToken(customer.id, customer.role, customer.token_version);

    const apiCall = async (tok: string, method: string, p: string, body?: any) => {
      const r = await fetch(`${base}${p}`, {
        method,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, data: (await r.json()) as any };
    };

    // 1. All Safety Locks remain strictly closed
    const ctxRes = await apiCall(tokCeo, 'GET', '/access-context');
    assert.equal(ctxRes.status, 200);
    assert.equal(ctxRes.data.feature_flags.future_phases.task_orchestration, false);
    assert.equal(ctxRes.data.feature_flags.future_phases.cron_worker, false);

    const commOv = await apiCall(tokCeo, 'GET', '/commercial/overview');
    assert.equal(commOv.status, 200);
    assert.equal(commOv.data.authorizations.customer_api_access_enabled, false);
    assert.equal(commOv.data.authorizations.live_wallet_billing_enabled, false);
    assert.equal(commOv.data.authorizations.runware_standalone_api_blocked, true);
    assert.equal(commOv.data.authorizations.runware_written_permission_verified, false);

    // 2. RBAC & Read-Only Isolation across S, T, U, V
    for (const p of ['/reporting/overview', '/security/overview', '/resilience/overview', '/commercial-billing/overview']) {
      assert.equal((await apiCall(tokCust, 'GET', p)).status, 403, `Customer must be denied ${p}`);
    }
    assert.equal((await apiCall(tokAud, 'POST', '/reporting/definitions', { title: 'Blocked' })).status, 403);
    assert.equal((await apiCall(tokAud, 'POST', '/security/scan-sanitize', { payload_text: 'hi', destination_type: 'internal_console' })).status, 403);
    assert.equal((await apiCall(tokAud, 'PUT', '/resilience/policies', { max_concurrent_jobs: 5 })).status, 403);
    // Anti-self-review on U & cross-dept isolation on T/U/V
    assert.equal(
      (await apiCall(tokOps, 'POST', '/security/access-reviews', {
        target_type: 'human_user',
        target_id: opsMgr.id,
        target_label: 'Self',
        decision: 'certified',
        findings_summary: 'Self check',
        department_code: 'OPS',
      })).status,
      403
    );
    assert.equal(
      (await apiCall(tokOps, 'POST', '/resilience/drills', {
        drill_type: 'circuit_breaker',
        target_component: 'gw',
        department_code: 'FIN',
      })).status,
      403
    );

    // 3. Phase S: Live billing fail-closed + zero duplicate ledgers
    const billOv = await apiCall(tokCeo, 'GET', '/commercial-billing/overview');
    assert.equal(billOv.status, 200);
    assert.equal(billOv.data.gate_status.live_wallet_billing_enabled, false);
    assert.equal(billOv.data.reconciliation.zero_duplicate_ledgers, true);
    const blockedCharge = await apiCall(tokCeo, 'POST', '/commercial-billing/usage', {
      api_account_id: 'acct_missing',
      source_request_id: 'req_pw_live',
      billing_mode: 'live_wallet',
      unit_list_price_ngn: 100,
    });
    assert.equal(blockedCharge.status, 403);
    assert.equal(blockedCharge.data.code, 'LIVE_WALLET_BILLING_DISABLED');

    // 4. Phase T: Schedule same-window dedup + failure -> DLQ -> safe replay
    const sched = await apiCall(tokCeo, 'POST', '/reporting/schedules', {
      schedule_code: 'SCHED_PW_REG',
      name: 'Phase W Regression Schedule',
      target_id: 'hrd_exec_daily',
      department_code: 'EXEC',
      cadence: 'daily',
      timezone: 'Europe/London',
      run_hour: 9,
      run_minute: 0,
    });
    assert.equal(sched.status, 201);
    const run1 = await apiCall(tokCeo, 'POST', `/reporting/schedules/${sched.data.schedule.id}/run`, { window_key: '2026-12-12' });
    assert.equal(run1.status, 200);
    assert.equal(run1.data.duplicate_blocked, false);
    const run2 = await apiCall(tokCeo, 'POST', `/reporting/schedules/${sched.data.schedule.id}/run`, { window_key: '2026-12-12' });
    assert.equal(run2.status, 200);
    assert.equal(run2.data.duplicate_blocked, true);

    const wf = await apiCall(tokOps, 'POST', '/reporting/workflows', {
      name: 'PW OPS Job',
      department_code: 'OPS',
      action_type: 'ops_digest',
      requires_approval: false,
      retry_max_attempts: 2,
    });
    assert.equal(wf.status, 201);
    const failRun = await apiCall(tokOps, 'POST', `/reporting/workflows/${wf.data.workflow.id}/execute`, { simulate_failure: true });
    assert.equal(failRun.data.dead_lettered, true);
    const replay = await apiCall(tokCeo, 'POST', `/reporting/dead-letters/${failRun.data.dead_letter.id}/replay`, {
      action: 'replay',
      notes: 'Phase W DLQ replay verification',
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.dead_letter.status, 'replayed');

    // 5. Phase U: AI vendor NIN exfiltration block + DSAR customer/CEO checks
    const dlpBlock = await apiCall(tokCeo, 'POST', '/security/scan-sanitize', {
      payload_text: 'Send NIN 12345678901 to AI vendor',
      destination_type: 'ai_vendor',
      department_code: 'SEC',
    });
    assert.equal(dlpBlock.status, 422);
    assert.equal(dlpBlock.data.code, 'AI_VENDOR_PII_EXFILTRATION_BLOCKED');

    const dsarBlocked = await apiCall(tokOps, 'POST', '/security/dsar-export', {
      subject_user_id: ceo.id,
      department_code: 'OPS',
    });
    assert.equal(dsarBlocked.status, 403);
    assert.equal(dsarBlocked.data.code, 'DSAR_CEO_EXPORT_FORBIDDEN');

    const dsarCust = await apiCall(tokCeo, 'POST', '/security/dsar-export', {
      subject_user_id: customer.id,
      department_code: 'SEC',
    });
    assert.equal(dsarCust.status, 201);
    assert.ok(dsarCust.data.dsar_bundle.redacted_fields_excluded.includes('password_hash'));

    // 6. Phase V: Circuit breaker trip/recovery + concurrency spike load shedding
    for (let i = 0; i < 3; i++) {
      await assert.rejects(() =>
        executeWithResilienceGuard('pw_regression_gw', async () => {
          throw new Error('Upstream fault');
        }, { failureThreshold: 3, cooldownMs: 40 })
      );
    }
    const openGuard = await executeWithResilienceGuard('pw_regression_gw', async () => 'no', { failureThreshold: 3, cooldownMs: 40 });
    assert.equal(openGuard.ok, false);
    if (!openGuard.ok) assert.equal(openGuard.code, 'CIRCUIT_BREAKER_OPEN');

    await new Promise((r) => setTimeout(r, 50));
    const closedGuard = await executeWithResilienceGuard('pw_regression_gw', async () => 'recovered', { failureThreshold: 3, cooldownMs: 40 });
    assert.equal(closedGuard.ok, true);

    const spike = await Promise.all(
      Array.from({ length: 12 }, () =>
        executeWithResilienceGuard('pw_spike_lane', async () => {
          await new Promise((r) => setTimeout(r, 20));
          return true;
        }, { maxConcurrent: 4 })
      )
    );
    assert.equal(spike.filter((x) => x.ok).length, 4);
    assert.equal(spike.filter((x) => !x.ok && x.code === 'BACKPRESSURE_LOAD_SHED').length, 8);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
