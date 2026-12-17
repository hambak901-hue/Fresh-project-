/**
 * @file scripts/tests/hacos_superadmin_feature_controls.test.ts
 * Comprehensive verification suite for all five HACOS Super Admin production safety-controlled capabilities:
 *  1) task_orchestration
 *  2) cron_worker
 *  3) customer_api_access_enabled
 *  4) live_wallet_billing_enabled
 *  5) runware_standalone_api_blocked
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { dispatchPublicApiRequest } from '../../server/services/publicApiGatewayService';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';

const ROOT = process.cwd();

test('PHP backend enforces all 5 safety controls, cron least privilege & replay protection, AI boundaries, and atomic refunds', () => {
  const flagPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFeatureFlagService.php'), 'utf8');
  assert.match(flagPhp, /CONTROLLED_SAFETY_KEYS/);
  assert.match(flagPhp, /evaluatePrerequisites/);
  assert.match(flagPhp, /PREREQUISITE_NOT_SATISFIED/);
  assert.match(flagPhp, /FUTURE_PHASE_UNAVAILABLE/);
  assert.match(flagPhp, /HACOS_PREREQUISITE_NOT_SATISFIED/);

  const commPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosCommercialService.php'), 'utf8');
  assert.match(commPhp, /evaluateCommercialPrerequisites/);
  assert.match(commPhp, /PREREQUISITE_NOT_SATISFIED/);
  assert.match(commPhp, /RUNWARE_RESALE_LOCK_ENFORCED/);
  assert.match(commPhp, /HACOS_COMMERCIAL_PREREQ_BLOCKED/);

  const taskPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosTaskProjectService.php'), 'utf8');
  assert.match(taskPhp, /TASK_ORCHESTRATION_DISABLED/);
  assert.match(taskPhp, /AI_DEPARTMENT_FORBIDDEN/);
  assert.match(taskPhp, /AI_PERMISSION_DENIED/);
  assert.match(taskPhp, /HUMAN_APPROVAL_REQUIRED/);
  assert.match(taskPhp, /orchestrateReadyTasks/);

  const workerPhp = fs.readFileSync(path.join(ROOT, 'backend/cron/hacos_worker.php'), 'utf8');
  assert.doesNotMatch(workerPhp, /SELECT .* FROM users WHERE role = "superadmin"/i);
  assert.match(workerPhp, /svc_hacos_automation_worker/);
  assert.match(workerPhp, /CRON_REPLAY_DETECTED/);
  assert.match(workerPhp, /X-Cron-Signature/);
  assert.match(workerPhp, /X-Cron-Nonce/);
  assert.match(workerPhp, /X-Cron-Timestamp/);
  assert.match(workerPhp, /\$liveFlags = HacosFeatureFlagService::getFlags\(\$db\)/);

  const pubPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosPublicApiService.php'), 'utf8');
  assert.match(pubPhp, /RUNWARE_STANDALONE_RESALE_BLOCKED/);
  assert.match(pubPhp, /LIVE_WALLET_BILLING_DISABLED/);
  assert.match(pubPhp, /PUBLIC_API_DISABLED/);
  assert.match(pubPhp, /public_api_refund/);

  const scalePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosScaleMultiTenantService.php'), 'utf8');
  assert.match(scalePhp, /policy_key = "commercial_api_gate"/);
  assert.doesNotMatch(scalePhp, /global_commercial_gate/);
});

test('Express Super Admin 5-Feature Governance Controls E2E: RBAC, prerequisites, confirmation, audits, and runtime blocking', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const prevSecret = process.env.CRON_SECRET;

  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);
  app.all('/api/v1/public/*', async (req, res) => {
    const out = await dispatchPublicApiRequest({
      method: req.method,
      path: req.path,
      query: req.query as Record<string, any>,
      headers: req.headers as Record<string, any>,
      body: req.body,
      rawBody: JSON.stringify(req.body || {}),
      ip: req.ip || '127.0.0.1',
    });
    for (const [k, v] of Object.entries(out.headers || {})) {
      res.setHeader(k, v);
    }
    return res.status(out.status).json(out.body);
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as any).port;
  const hacosUrl = `http://127.0.0.1:${port}/api/v1/hacos`;
  const publicBase = `http://127.0.0.1:${port}/api/v1/public`;

  const reqJson = async (url: string, method = 'GET', token?: string, body?: any, extraHeaders: Record<string, string> = {}) => {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };

  try {
    const superAdmin: any = {
      id: 'usr_ctrl_ceo',
      full_name: 'Super Admin CEO',
      email: 'ceo.controls@test.local',
      role: 'superadmin',
      status: 'active',
      token_version: 1,
      wallet_balance: 50000,
    };
    const staffAdmin: any = {
      id: 'usr_ctrl_admin',
      full_name: 'Secondary Admin',
      email: 'admin.controls@test.local',
      role: 'admin',
      status: 'active',
      token_version: 1,
    };
    const customerUser: any = {
      id: 'usr_ctrl_cust',
      full_name: 'Customer API User',
      email: 'customer.controls@test.local',
      role: 'customer',
      status: 'active',
      token_version: 1,
      wallet_balance: 5000,
    };

    (db.data as any).users = [...((db.data as any).users || []), superAdmin, staffAdmin, customerUser];
    (db.data as any).hacos_ai_employees = [
      {
        id: 'ai_fin_01',
        employee_code: 'AI-FIN-01',
        display_name: 'Finance Analyst AI',
        department_code: 'FIN',
        status: 'active',
        budget_daily_usd: 5,
        spent_today_usd: 0,
        permission_ceiling: ['hacos.tools.execute', 'hacos.reports.build'],
        approval_required_risk_level: 'high',
      },
    ];
    (db.data as any).hacos_feature_flags = undefined;
    (db.data as any).hacos_commercial_authorizations = undefined;
    delete process.env.CRON_SECRET;
    delete process.env.HACOS_CRON_SECRET;
    (db.data as any).cron_secret = '';
    db.saveDatabase();

    const ceoToken = generateToken(superAdmin.id, superAdmin.role, 3600, superAdmin.token_version);
    const adminToken = generateToken(staffAdmin.id, staffAdmin.role, 3600, staffAdmin.token_version);
    const custToken = generateToken(customerUser.id, customerUser.role, 3600, customerUser.token_version);

    // 1) Super Admin can read all 5 settings + prerequisites
    const settingsRes = await reqJson(`${hacosUrl}/settings`, 'GET', ceoToken);
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.json.feature_flags.future_phases.task_orchestration, false);
    assert.equal(settingsRes.json.feature_flags.future_phases.cron_worker, false);
    assert.ok(settingsRes.json.prerequisites.task_orchestration);
    assert.ok(settingsRes.json.prerequisites.cron_worker);
    assert.equal(settingsRes.json.prerequisites.cron_worker.ready, false, 'cron_worker prereqs blocked without CRON_SECRET');

    const commRes = await reqJson(`${hacosUrl}/commercial/overview`, 'GET', ceoToken);
    assert.equal(commRes.status, 200);
    assert.equal(commRes.json.authorizations.customer_api_access_enabled, false);
    assert.equal(commRes.json.authorizations.live_wallet_billing_enabled, false);
    assert.equal(commRes.json.authorizations.runware_standalone_api_blocked, true);
    assert.ok(commRes.json.prerequisites.customer_api_access_enabled);
    assert.ok(commRes.json.prerequisites.live_wallet_billing_enabled);
    assert.ok(commRes.json.prerequisites.runware_standalone_api_blocked);

    // 2) Unauthorized users receive HTTP 403
    for (const badTok of [adminToken, custToken]) {
      const f1 = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', badTok, { future_phases: { task_orchestration: true }, confirm_activation: true });
      assert.equal(f1.status, 403);
      const f2 = await reqJson(`${hacosUrl}/commercial/authorizations`, 'PUT', badTok, { customer_api_access_enabled: true });
      assert.equal(f2.status, 403);
    }

    // 3) Missing confirmation or missing prerequisites fail closed (422) and leave prior state unchanged
    const missingConfirm = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, { future_phases: { task_orchestration: true } });
    assert.equal(missingConfirm.status, 422);
    assert.equal(missingConfirm.json.code, 'FUTURE_PHASE_UNAVAILABLE');

    const missingCronSecret = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, {
      future_phases: { cron_worker: true },
      confirm_activation: true,
    });
    assert.equal(missingCronSecret.status, 422);
    assert.equal(missingCronSecret.json.code, 'PREREQUISITE_NOT_SATISFIED');

    const liveBeforeCust = await reqJson(`${hacosUrl}/commercial/authorizations`, 'PUT', ceoToken, {
      live_wallet_billing_enabled: true,
    });
    assert.equal(liveBeforeCust.status, 422);

    const runwareNoConsent = await reqJson(`${hacosUrl}/commercial/authorizations`, 'PUT', ceoToken, {
      runware_standalone_api_blocked: false,
      written_permission_reference: 'short',
    });
    assert.equal(runwareNoConsent.status, 422);
    assert.equal(runwareNoConsent.json.code, 'RUNWARE_RESALE_LOCK_ENFORCED');

    const checkUnchangedSettings = await reqJson(`${hacosUrl}/settings`, 'GET', ceoToken);
    assert.equal(checkUnchangedSettings.json.feature_flags.future_phases.task_orchestration, false);
    assert.equal(checkUnchangedSettings.json.feature_flags.future_phases.cron_worker, false);

    // 4) Runtime blocks when disabled
    const orchBlocked = await reqJson(`${hacosUrl}/project-tasks/orchestrate`, 'POST', ceoToken, {});
    assert.equal(orchBlocked.status, 403);
    assert.equal(orchBlocked.json.code, 'TASK_ORCHESTRATION_DISABLED');

    const pubBlocked = await reqJson(`${publicBase}/services`, 'GET', undefined, undefined, { 'X-Api-Key': 'hbk_live_dummy' });
    assert.equal(pubBlocked.status, 403);
    assert.equal(pubBlocked.json.code, 'PUBLIC_API_DISABLED');

    // 5) Enable task_orchestration when prerequisites satisfied -> succeeds + audited + enforces AI guardrails
    const orchEnable = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, {
      future_phases: { task_orchestration: true },
      confirm_activation: true,
    });
    assert.equal(orchEnable.status, 200);
    assert.equal(orchEnable.json.feature_flags.future_phases.task_orchestration, true);

    const orchRun = await reqJson(`${hacosUrl}/project-tasks/orchestrate`, 'POST', ceoToken, {});
    assert.equal(orchRun.status, 200);
    assert.equal(orchRun.json.task_orchestration_enabled, true);

    // AI cross-department & permission boundary checks on automated task run
    const prj = await reqJson(`${hacosUrl}/projects`, 'POST', ceoToken, { title: 'OPS Automated Test', department_code: 'OPS' });
    assert.equal(prj.status, 201);
    const crossDeptTask = await reqJson(`${hacosUrl}/project-tasks`, 'POST', ceoToken, {
      project_id: prj.json.project.id,
      title: 'Cross dept AI check',
      department_code: 'OPS',
      assignee_type: 'ai_employee',
      assignee_ai_employee_id: 'ai_fin_01',
    });
    assert.equal(crossDeptTask.status, 201);

    const crossExec = await reqJson(`${hacosUrl}/project-tasks/${crossDeptTask.json.task.id}/execute`, 'POST', ceoToken, {
      execution_mode: 'automated',
    });
    assert.equal(crossExec.status, 403);
    assert.equal(crossExec.json.code, 'AI_DEPARTMENT_FORBIDDEN');

    // Same-dept task exceeding permission ceiling or requiring approval must also fail closed with 403
    const finPrj = await reqJson(`${hacosUrl}/projects`, 'POST', ceoToken, { title: 'FIN Approval Test', department_code: 'FIN' });
    const approvalTask = await reqJson(`${hacosUrl}/project-tasks`, 'POST', ceoToken, {
      project_id: finPrj.json.project.id,
      title: 'Critical Finance Action',
      department_code: 'FIN',
      priority: 'critical',
      requires_approval: true,
      assignee_type: 'ai_employee',
      assignee_ai_employee_id: 'ai_fin_01',
    });
    assert.equal(approvalTask.status, 201);

    const permBlocked = await reqJson(`${hacosUrl}/project-tasks/${approvalTask.json.task.id}/execute`, 'POST', ceoToken, {
      execution_mode: 'automated',
      required_permission_key: 'hacos.ceo.governance',
    });
    assert.equal(permBlocked.status, 403);
    assert.equal(permBlocked.json.code, 'AI_PERMISSION_DENIED');

    const apprBlocked = await reqJson(`${hacosUrl}/project-tasks/${approvalTask.json.task.id}/execute`, 'POST', ceoToken, {
      execution_mode: 'automated',
    });
    assert.equal(apprBlocked.status, 403);
    assert.equal(apprBlocked.json.code, 'HUMAN_APPROVAL_REQUIRED');

    // Disabling immediately blocks orchestration again
    const orchDisable = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, {
      future_phases: { task_orchestration: false },
    });
    assert.equal(orchDisable.status, 200);
    const orchBlockedAgain = await reqJson(`${hacosUrl}/project-tasks/orchestrate`, 'POST', ceoToken, {});
    assert.equal(orchBlockedAgain.status, 403);

    // 6) Verify CRON_SECRET alone stays blocked (422) until active schedule + verified CLI cron heartbeat exist
    process.env.CRON_SECRET = 'super_secure_cron_secret_token_2026';
    const cronSecretOnlyBlocked = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, {
      future_phases: { cron_worker: true },
      confirm_activation: true,
    });
    assert.equal(cronSecretOnlyBlocked.status, 422);
    assert.equal(cronSecretOnlyBlocked.json.code, 'PREREQUISITE_NOT_SATISFIED');

    ((db.data as any).hacos_automation_schedules ||= []).push({
      id: 'sch_ctrl_test_1',
      title: 'Test Morning Digest Schedule',
      status: 'active',
    });
    (db.data as any).hacos_cron_worker_heartbeat = {
      sapi: 'cli',
      last_tick_epoch: Math.floor(Date.now() / 1000),
      last_tick_at_utc: new Date().toISOString(),
    };
    db.saveDatabase();

    const cronEnable = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, {
      future_phases: { cron_worker: true },
      confirm_activation: true,
    });
    assert.equal(cronEnable.status, 200);
    assert.equal(cronEnable.json.feature_flags.future_phases.cron_worker, true);

    const cronDisable = await reqJson(`${hacosUrl}/settings/flags`, 'PUT', ceoToken, {
      future_phases: { cron_worker: false },
    });
    assert.equal(cronDisable.status, 200);
    assert.equal(cronDisable.json.feature_flags.future_phases.cron_worker, false);

    // 7) Verify audit trail recorded updates & blocked prerequisite attempts
    const auditRes = await reqJson(`${hacosUrl}/audit?limit=40`, 'GET', ceoToken);
    assert.equal(auditRes.status, 200);
    const actions = (auditRes.json.events || []).map((e: any) => e.action);
    assert.ok(actions.includes('HACOS_FEATURE_FLAGS_UPDATED'));
    assert.ok(actions.includes('HACOS_PREREQUISITE_NOT_SATISFIED'));
    assert.ok(actions.includes('HACOS_TASK_ORCHESTRATION_DISABLED_BLOCK'));
    assert.ok(actions.includes('HACOS_RUNWARE_RESALE_UNLOCK_BLOCKED'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data as any, snapshot);
    db.saveDatabase();
  }
});
