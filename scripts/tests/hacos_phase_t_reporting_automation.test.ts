/**
 * @file scripts/tests/hacos_phase_t_reporting_automation.test.ts
 * Automated verification suite for HACOS Phase T — Reporting, Schedules & Automation.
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
import { computeNextRunUtc, escapeCsvCell } from '../../server/services/hacosReportingAutomationService';

const ROOT = process.cwd();

test('Phase T SQL migration symmetry, zero duplicate engines, PHP wiring, locks & Frontend hygiene', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_t_reporting_automation_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_t_reporting_automation_rollback.sql'),
    'utf8'
  );

  assert.doesNotMatch(upgradeSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  const createdTables = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const droppedTables = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);

  assert.equal(createdTables.length, 6);
  assert.equal(droppedTables.length, 6);
  assert.deepEqual([...createdTables].sort(), [...droppedTables].sort());

  // Zero duplicate finance, wallet, transaction, customer, or task tables
  for (const forbidden of [
    'wallets',
    'wallet_ledger',
    'transactions',
    'users',
    'hacos_wallets',
    'hacos_tasks',
    'hacos_customers',
  ]) {
    assert.ok(!createdTables.includes(forbidden), `Forbidden duplicate engine table: ${forbidden}`);
  }

  const svcPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosReportingAutomationService.php'), 'utf8');
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosReportingAutomationController.php'), 'utf8');
  assert.match(svcPhp, /namespace HambakTech\\Services\\Hacos;/);
  assert.match(ctrlPhp, /namespace HambakTech\\Controllers;/);
  assert.match(svcPhp, /AI_AUTONOMOUS_MUTATION_BLOCKED|AI governance policy blocks/);
  assert.match(svcPhp, /N\/A \(not collected\)/);

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseTReportingAutomationSchema/);
  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseTReportingAutomationSchema/);
  const flagsPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFeatureFlagService.php'), 'utf8');
  assert.match(flagsPhp, /'reports_automation'/);
  assert.match(flagsPhp, /'task_orchestration'\s*=>\s*false/);
  assert.match(flagsPhp, /'cron_worker'\s*=>\s*false/);

  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /use HambakTech\\Controllers\\HacosReportingAutomationController;/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/reporting\/overview/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/reporting\/dead-letters\/:id\/replay/);

  const pageTsx = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosReportsAutomationPage.tsx'), 'utf8');
  assert.doesNotMatch(pageTsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML|animate-pulse/);
});

test('Phase T DST-aware IANA schedule calculation & CSV formula injection neutralization', () => {
  // Winter GMT (Jan) vs Summer BST (July) in Europe/London for 09:00 local wall-clock
  const winter = computeNextRunUtc('daily', 'Europe/London', 9, 0, null, null, null, '2026-01-15T06:00:00.000Z');
  assert.equal(winter.ok, true);
  if (winter.ok) {
    assert.equal(winter.next_run_at_utc, '2026-01-15T09:00:00.000Z');
  }

  const summer = computeNextRunUtc('daily', 'Europe/London', 9, 0, null, null, null, '2026-07-15T06:00:00.000Z');
  assert.equal(summer.ok, true);
  if (summer.ok) {
    // 09:00 BST = 08:00 UTC
    assert.equal(summer.next_run_at_utc, '2026-07-15T08:00:00.000Z');
  }

  const invalidTz = computeNextRunUtc('daily', 'Mars/Olympus', 8, 0);
  assert.equal(invalidTz.ok, false);

  // Formula-safe CSV cells
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), `"'=SUM(A1:A5)"`);
  assert.equal(escapeCsvCell('+1+1'), `"'+1+1"`);
  assert.equal(escapeCsvCell('-cmd'), `"'-cmd"`);
  assert.equal(escapeCsvCell('@evil'), `"'@evil"`);
});

test('Express Phase T E2E: report builder, N/A labeling, CSV export, duplicate-trigger block, missed catchup, approval gate, AI guardrail, DLQ replay, RBAC & dept isolation', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceo = { id: 'usr_pt_ceo', full_name: 'CEO Phase T', email: 'ceopt@test.local', role: 'superadmin', status: 'active', token_version: 1 };
    const opsMgr = {
      id: 'usr_pt_ops',
      full_name: 'OPS Manager',
      email: 'opspt@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      scoped_departments: ['OPS'],
    };
    const reader = { id: 'usr_pt_aud', full_name: 'Auditor PT', email: 'audpt@test.local', role: 'support', status: 'active', token_version: 1, is_read_only: true };
    const customer = { id: 'usr_pt_cust', full_name: 'Customer PT', email: 'custpt@test.local', role: 'customer', status: 'active', token_version: 1 };

    db.data.users = [...(db.data.users || []), ceo, opsMgr, reader, customer];
    const s = db.data as any;
    s.hacos_feature_flags = { ...(s.hacos_feature_flags || {}), hacos_master_enabled: true, subsections: { ...(s.hacos_feature_flags?.subsections || {}), reports_automation: true } };
    db.saveDatabase();

    const tokCeo = generateToken(ceo.id, ceo.role, ceo.token_version);
    const tokOps = generateToken(opsMgr.id, opsMgr.role, opsMgr.token_version);
    const tokAud = generateToken(reader.id, reader.role, reader.token_version);
    const tokCust = generateToken(customer.id, customer.role, customer.token_version);

    const callApi = async (token: string, urlPath: string, opts: RequestInit = {}) => {
      const r = await fetch(`${base}${urlPath}`, {
        ...opts,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
      });
      const text = await r.text();
      let data: any = text;
      try {
        data = JSON.parse(text);
      } catch {
        // raw csv download
      }
      return { status: r.status, data };
    };

    // 1. Access-context preserves future_phases locks
    const ctxRes = await callApi(tokCeo, '/access-context');
    assert.equal(ctxRes.status, 200);
    assert.equal(ctxRes.data.feature_flags.subsections.reports_automation, true);
    assert.equal(ctxRes.data.feature_flags.future_phases.task_orchestration, false);
    assert.equal(ctxRes.data.feature_flags.future_phases.cron_worker, false);

    // 2. Customer strictly denied (403)
    const custRes = await callApi(tokCust, '/reporting/overview');
    assert.equal(custRes.status, 403);

    // 3. Read-only auditor can inspect overview but blocked from mutating definitions/workflows
    const audOv = await callApi(tokAud, '/reporting/overview');
    assert.equal(audOv.status, 200);
    assert.equal(audOv.data.live_snapshot.metrics.live_provider_wallet_balances.value, 'N/A (not collected)');

    const audMut = await callApi(tokAud, '/reporting/definitions', {
      method: 'POST',
      body: JSON.stringify({ title: 'Blocked Audit Mutation', department_code: 'EXEC' }),
    });
    assert.equal(audMut.status, 403);

    // 4. Report definition + generation (with missing metric explicitly labeled) + formula-safe CSV export
    const defRes = await callApi(tokCeo, '/reporting/definitions', {
      method: 'POST',
      body: JSON.stringify({
        definition_code: 'EXEC_PT_FORMULA',
        title: '=HYPERLINK("http://evil.local","Evil") Executive Digest',
        audience: 'executive',
        cadence: 'daily',
        department_code: 'EXEC',
        selected_metrics: ['active_users', 'live_provider_wallet_balances', 'nonexistent_metric_x'],
      }),
    });
    assert.equal(defRes.status, 201);

    const genRes = await callApi(tokCeo, '/reporting/reports/generate', {
      method: 'POST',
      body: JSON.stringify({ definition_id: defRes.data.definition.id, period_key: '2026-12-12' }),
    });
    assert.equal(genRes.status, 201);
    const reportId = genRes.data.report.id;
    assert.equal(genRes.data.report.metrics_snapshot.live_provider_wallet_balances.value, 'N/A (not collected)');
    assert.equal(genRes.data.report.metrics_snapshot.nonexistent_metric_x.value, 'N/A (not collected)');

    const csvRes = await callApi(tokCeo, `/reporting/reports/${reportId}/export?format=csv`);
    assert.equal(csvRes.status, 200);
    assert.ok(String(csvRes.data.csv_content).includes(`"'=HYPERLINK("`));

    // 5. Department isolation: OPS manager blocked from creating FIN report definition or reading EXEC report export
    const crossDeptCreate = await callApi(tokOps, '/reporting/definitions', {
      method: 'POST',
      body: JSON.stringify({ title: 'Cross Dept FIN', department_code: 'FIN' }),
    });
    assert.equal(crossDeptCreate.status, 403);

    const crossDeptExport = await callApi(tokOps, `/reporting/reports/${reportId}/export?format=csv`);
    assert.equal(crossDeptExport.status, 403);

    // 6. Schedule creation, missed-job catchup, and same-window duplicate block
    const schedRes = await callApi(tokCeo, '/reporting/schedules', {
      method: 'POST',
      body: JSON.stringify({
        schedule_code: 'SCHED_PT_CATCHUP',
        name: 'Catchup Test Schedule',
        target_id: defRes.data.definition.id,
        department_code: 'EXEC',
        cadence: 'daily',
        timezone: 'Africa/Lagos',
        run_hour: 8,
        run_minute: 0,
        missed_job_policy: 'run_once_catchup',
      }),
    });
    assert.equal(schedRes.status, 201);
    const schedId = schedRes.data.schedule.id;

    // Backdate next_run_at_utc in store to simulate missed run window recovery
    const storedSched = s.hacos_automation_schedules.find((x: any) => x.id === schedId);
    storedSched.next_run_at_utc = '2026-12-01T07:00:00.000Z';

    const firstTrigger = await callApi(tokCeo, `/reporting/schedules/${schedId}/run`, {
      method: 'POST',
      body: JSON.stringify({ window_key: '2026-12-12' }),
    });
    assert.equal(firstTrigger.status, 200);
    assert.equal(firstTrigger.data.duplicate_blocked, false);
    assert.equal(firstTrigger.data.catchup_recovered, true);

    const dupTrigger = await callApi(tokCeo, `/reporting/schedules/${schedId}/run`, {
      method: 'POST',
      body: JSON.stringify({ window_key: '2026-12-12' }),
    });
    assert.equal(dupTrigger.status, 200);
    assert.equal(dupTrigger.data.duplicate_blocked, true);

    // 7. Workflow automation: AI hard-blocked action & budget cap, approval gate, simulated failure -> DLQ -> safe replay
    const hardBlockedWf = await callApi(tokCeo, '/reporting/workflows', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Forbidden AI Direct Debit',
        department_code: 'FIN',
        action_type: 'wallet_debit',
        ai_governed: true,
      }),
    });
    assert.equal(hardBlockedWf.status, 403);
    assert.equal(hardBlockedWf.data.code, 'AI_AUTONOMOUS_MUTATION_BLOCKED');

    // Approval-gated execution -> creates pending approval + pending_approval run
    const gatedExec = await callApi(tokOps, '/reporting/workflows/haw_ai_ops_triage/execute', {
      method: 'POST',
      body: JSON.stringify({ input: { department_code: 'OPS' }, estimated_cost_usd: 0.1 }),
    });
    assert.equal(gatedExec.status, 200);
    assert.equal(gatedExec.data.approval_required, true);
    assert.equal(gatedExec.data.run.status, 'pending_approval');

    // AI budget cap exceeded -> blocked 403
    const overBudget = await callApi(tokOps, '/reporting/workflows/haw_ai_ops_triage/execute', {
      method: 'POST',
      body: JSON.stringify({ input: { department_code: 'OPS' }, estimated_cost_usd: 5.0 }),
    });
    assert.equal(overBudget.status, 403);
    assert.equal(overBudget.data.code, 'AI_AUTOMATION_BUDGET_EXCEEDED');

    // Pre-authorized OPS workflow failure -> DLQ -> Replay
    const opsWf = await callApi(tokOps, '/reporting/workflows', {
      method: 'POST',
      body: JSON.stringify({
        name: 'OPS Digest Sync',
        department_code: 'OPS',
        action_type: 'ops_digest_sync',
        requires_approval: false,
        retry_max_attempts: 2,
      }),
    });
    assert.equal(opsWf.status, 201);

    const failExec = await callApi(tokOps, `/reporting/workflows/${opsWf.data.workflow.id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ simulate_failure: true }),
    });
    assert.equal(failExec.status, 200);
    assert.equal(failExec.data.dead_lettered, true);
    assert.equal(failExec.data.dead_letter.status, 'open');

    const replayRes = await callApi(tokCeo, `/reporting/dead-letters/${failExec.data.dead_letter.id}/replay`, {
      method: 'POST',
      body: JSON.stringify({ action: 'replay', notes: 'Recovered after transient check' }),
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.dead_letter.status, 'replayed');
    assert.equal(replayRes.data.replayed_run.status, 'completed');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
