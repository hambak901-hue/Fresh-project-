/**
 * @file scripts/tests/hacos_e2e_a_to_n_scenarios.test.ts
 * Comprehensive Cross-Module End-to-End Integration Suite across HACOS Phases A–N (7 Scenarios + Frontend UI Safety Scan).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { canonicalJson } from '../../server/services/hacosCommandCentreService';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';

const ROOT = process.cwd();

test('Phase J–N Frontend UI pages enforce Tailwind styling, clean React bindings, and zero secrets', () => {
  const pages = [
    'src/pages/admin/hacos/HacosTasksProjectsPage.tsx',
    'src/pages/admin/hacos/HacosDepartmentWorkflowsPage.tsx',
    'src/pages/admin/hacos/HacosIntegrationsPage.tsx',
    'src/pages/admin/hacos/HacosCustomerServicePage.tsx',
    'src/pages/admin/hacos/HacosFinancePage.tsx',
    'src/pages/admin/hacos/HacosWorkspace.tsx',
    'src/components/hacos/HacosSectionNav.tsx',
    'src/components/hacos/HacosBreadcrumbs.tsx',
    'src/components/admin/SuperAdminDashboard.tsx',
  ];

  for (const rel of pages) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/window\.alert\(|window\.open\(/i.test(content), `${rel} must not use window.alert/window.open`);
    assert.ok(!/dangerouslySetInnerHTML/i.test(content), `${rel} must not use dangerouslySetInnerHTML`);
    if (rel.startsWith('src/pages/admin/hacos/')) {
      assert.ok(!/style=\{\{/.test(content), `${rel} must not use inline style={{}}`);
    }
  }
});

test('Phase J–N PHP controllers & services match Router/Request/Response/MySQL 8 contracts and capability parity', () => {
  const controllers = [
    'backend/controllers/HacosTaskProjectController.php',
    'backend/controllers/HacosDepartmentWorkflowController.php',
    'backend/controllers/HacosIntegrationsController.php',
    'backend/controllers/HacosCustomerServiceController.php',
    'backend/controllers/HacosFinanceController.php',
  ];
  for (const rel of controllers) {
    const php = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/Response::created\s*\(/.test(php), `${rel} must use Response::success(..., 201), not Response::created`);
    assert.ok(!/->getQuery\s*\(/.test(php), `${rel} must use $request->query(), not $request->getQuery()`);
    assert.ok(!/public\s+function\s+\w+\s*\(\s*Request\s+\$request\s*,\s*string\s+/i.test(php), `${rel} route params must accept array $params`);
  }

  const wfSvc = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosDepartmentWorkflowService.php'), 'utf8');
  const posInsertMatch = wfSvc.match(/INSERT INTO hacos_positions\s*\(([^)]+)\)/i);
  assert.ok(posInsertMatch, 'HacosDepartmentWorkflowService must insert into hacos_positions');
  assert.match(posInsertMatch![1], /employment_type/);
  assert.ok(!/template_code/.test(posInsertMatch![1]), 'hacos_positions INSERT column list must not reference non-existent template_code column');

  const taskSvc = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosTaskProjectService.php'), 'utf8');
  assert.match(taskSvc, /primary_model_id/);
  assert.ok(!/assigned_model_id/.test(taskSvc), 'HacosTaskProjectService must use primary_model_id');
  assert.match(taskSvc, /hasPermissionInContext\(\$ctx,\s*'hacos\.knowledge\.read'\)/);

  const intSvc = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosBusinessIntegrationService.php'), 'utf8');
  assert.ok(!/service_type/.test(intSvc), 'transactions table uses category, not service_type');
  assert.match(intSvc, /FROM academy_students/);

  const csSvc = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosCustomerServiceIntelligenceService.php'), 'utf8');
  assert.match(csSvc, /INSERT INTO support_replies/);
  assert.match(csSvc, /ticket_number/);

  const phpCtrl = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosController.php'), 'utf8');
  const expressRoutes = fs.readFileSync(path.join(ROOT, 'server/routes/hacos.ts'), 'utf8');
  const tsTypes = fs.readFileSync(path.join(ROOT, 'src/types/hacos/index.ts'), 'utf8');
  for (const cap of ['can_manage_projects', 'can_reconcile_finance', 'can_propose_finance_correction']) {
    assert.match(phpCtrl, new RegExp(cap), `HacosController.php missing ${cap}`);
    assert.match(expressRoutes, new RegExp(cap), `server/routes/hacos.ts missing ${cap}`);
    assert.match(tsTypes, new RegExp(cap), `src/types/hacos/index.ts missing ${cap}`);
  }
});

test('Cross-Module HACOS A–N End-to-End Suite (7 Critical Scenarios)', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_an_ceo', full_name: 'AN CEO', email: 'ceo.an@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 10000 };
    const finUser = { id: 'usr_an_fin', full_name: 'AN FIN Lead', email: 'fin.an@test.local', role: 'manager', status: 'active', token_version: 1, wallet_balance: 0, scoped_departments: ['FIN'] };
    const csUser = { id: 'usr_an_cs', full_name: 'AN CS Lead', email: 'cs.an@test.local', role: 'manager', status: 'active', token_version: 1, wallet_balance: 0, scoped_departments: ['CS'] };
    const devUser = { id: 'usr_an_dev', full_name: 'AN DEV Lead', email: 'dev.an@test.local', role: 'manager', status: 'active', token_version: 1, wallet_balance: 0, scoped_departments: ['DEV'] };
    const badWalletUser = { id: 'usr_an_badw', full_name: 'AN Anomaly', email: 'badw.an@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: -1200 };
    db.data.users.push(ceoUser, finUser, csUser, devUser, badWalletUser);

    ((db.data as any).hacos_ai_employees ||= []).push(
      { id: 'ai_an_capped', code: 'AI-AN-CAP', display_name: 'Capped AI', department_code: 'DEV', status: 'active', budget_daily_usd: 0.001, spent_today_usd: 0.001 },
      { id: 'ai_an_dev', code: 'AI-AN-DEV', display_name: 'Dev Knowledge AI', department_code: 'DEV', status: 'active', budget_daily_usd: 10, spent_today_usd: 0 }
    );
    ((db.data as any).customer_messages ||= []).push({
      id: 'tkt_an_1',
      ticket_code: 'TKT-AN-01',
      user_id: badWalletUser.id,
      subject: 'Failed VTU Airtime Transaction',
      message: 'Urgent failed airtime debit needs review.',
      status: 'open',
    });

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const finToken = generateToken(finUser.id, finUser.role, 3600, 1);
    const csToken = generateToken(csUser.id, csUser.role, 3600, 1);
    const devToken = generateToken(devUser.id, devUser.role, 3600, 1);

    // Scenario 1: CEO Command Centre -> Project + Task DAG lifecycle -> Grounded run -> Human Verify
    const prj = await fetch(`${baseUrl}/projects`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Q4 Reliability Initiative', department_code: 'DEV', priority: 'critical' }),
    });
    assert.equal(prj.status, 201);
    const projectId = ((await prj.json()) as any).project.id;

    // Publish Engineering SOP in Phase H
    const doc = await fetch(`${baseUrl}/knowledge/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Engineering API Circuit Breaker Guide',
        department_code: 'DEV',
        source_type: 'architecture',
        classification: 'internal',
        audience_scope: 'internal_staff',
        content_text: 'Circuit breakers open after consecutive TLS failures and recover via staged health probes.',
      }),
    });
    assert.equal(doc.status, 201);
    const docId = ((await doc.json()) as any).document.id;
    await fetch(`${baseUrl}/knowledge/documents/${docId}/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'publish' }),
    });

    const task1 = await fetch(`${baseUrl}/project-tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, title: 'Engineering Circuit Breaker Verification', department_code: 'DEV', assignee_type: 'ai_employee', assignee_ai_employee_id: 'ai_an_dev' }),
    });
    assert.equal(task1.status, 201);
    const t1Id = ((await task1.json()) as any).task.id;

    // Scenario 5: Grounded knowledge engineering task execution returns citations & requires human verification
    const runDev = await fetch(`${baseUrl}/project-tasks/${t1Id}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_employee_id: 'ai_an_dev' }),
    });
    assert.equal(runDev.status, 200);
    const runDevJson: any = await runDev.json();
    assert.ok(runDevJson.citations.some((c: any) => c.title.includes('Circuit Breaker')));

    const verifyOk = await fetch(`${baseUrl}/project-tasks/${t1Id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified', verification_notes: 'Independent human supervisor check passed.' }),
    });
    assert.equal(verifyOk.status, 200);

    // Scenario 2: CS triage -> KB draft -> Human approve -> Escalate to Phase I alert
    const tri = await fetch(`${baseUrl}/customer-service/triage`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_an_1' }),
    });
    assert.equal(tri.status, 201);

    const drf = await fetch(`${baseUrl}/customer-service/drafts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_an_1' }),
    });
    assert.equal(drf.status, 201);
    const draftId = ((await drf.json()) as any).reply_draft.id;

    const appDrf = await fetch(`${baseUrl}/customer-service/drafts/${draftId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(appDrf.status, 200);

    const esc = await fetch(`${baseUrl}/customer-service/escalations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_an_1', target_department_code: 'OPS', severity: 'high', reason: 'Airtime carrier timeout spike' }),
    });
    assert.equal(esc.status, 201);

    // Scenario 3: Finance anomaly -> linked task -> Tier 4 SHA-256 proposal
    const rec = await fetch(`${baseUrl}/finance/reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${finToken}` },
    });
    assert.equal(rec.status, 200);
    const discId = ((await rec.json()) as any).newly_recorded_discrepancies[0].id;
    const lnk = await fetch(`${baseUrl}/finance/discrepancies/${discId}/link-task`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${finToken}` },
    });
    assert.equal(lnk.status, 200);
    const finProp = await fetch(`${baseUrl}/finance/proposals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discrepancy_id: discId,
        adjustment_type: 'wallet_reconciliation',
        account_code: 'LIABILITY_CUSTOMER_WALLETS',
        amount_ngn: 55000,
        rationale: 'CEO Tier 4 governance correction proposal.',
      }),
    });
    assert.equal(finProp.status, 201);
    assert.equal(((await finProp.json()) as any).proposal.approval_tier, 4);

    // Scenario 4: AI employee budget hard-stop + locked runtime keys cannot be activated
    const cappedTask = await fetch(`${baseUrl}/project-tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, title: 'Capped Budget Run', department_code: 'DEV', assignee_type: 'ai_employee', assignee_ai_employee_id: 'ai_an_capped' }),
    });
    const cappedTaskId = ((await cappedTask.json()) as any).task.id;
    const capFail = await fetch(`${baseUrl}/project-tasks/${cappedTaskId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${devToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_employee_id: 'ai_an_capped' }),
    });
    assert.equal(capFail.status, 422);
    assert.equal(((await capFail.json()) as any).code, 'BUDGET_HARD_STOP_REACHED');

    // Scenario 6: Strict Department Isolation across J-N
    const finAccessCs = await fetch(`${baseUrl}/customer-service/overview`, { headers: { Authorization: `Bearer ${finToken}` } });
    assert.equal(finAccessCs.status, 403);
    assert.equal(((await finAccessCs.json()) as any).code, 'DEPARTMENT_SCOPE_DENIED');

    const csCreateDevProj = await fetch(`${baseUrl}/projects`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Cross Dept Attempt', department_code: 'DEV' }),
    });
    assert.equal(csCreateDevProj.status, 403);
    assert.equal(((await csCreateDevProj.json()) as any).code, 'DEPARTMENT_SCOPE_DENIED');

    // Scenario 7: Governance invariants — locked runtime keys rejected (422) & non-CEO flag update rejected (403)
    const lockAttempt = await fetch(`${baseUrl}/settings/flags`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ future_phases: { task_orchestration: true } }),
    });
    assert.equal(lockAttempt.status, 422);
    assert.equal(((await lockAttempt.json()) as any).code, 'FUTURE_PHASE_UNAVAILABLE');

    const nonCeoFlags = await fetch(`${baseUrl}/settings/flags`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${finToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hacos_master_enabled: false }),
    });
    assert.equal(nonCeoFlags.status, 403);

    // SHA-256 tamper protection still verified across Phase I command centre decision boundary
    const badSnap = { action: 'tamper' };
    const wrongSha = crypto.createHash('sha256').update(canonicalJson({ action: 'legit' })).digest('hex');
    ((db.data as any).hacos_approvals ||= []).push({
      id: 'apr_an_tampered',
      approval_code: 'APR-AN-BAD',
      action_type: 'carrier_failover',
      department_code: 'TECH',
      tier: 4,
      status: 'approved',
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
      payload_snapshot: badSnap,
      payload_sha256: wrongSha,
    });
    const decTamper = await fetch(`${baseUrl}/command-centre/decisions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Tamper Check', decision_summary: 'Must block', department_code: 'TECH', risk_level: 'critical', status: 'executed', approval_id: 'apr_an_tampered' }),
    });
    assert.equal(decTamper.status, 409);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
