/**
 * @file scripts/tests/hacos_phase_j_tasks.test.ts
 * Automated verification suite for HACOS Phase J — Central Task & Project Execution Engine.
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
import {
  HACOS_PERMISSION_DEFINITIONS,
  SECTION_REQUIRED_PERMISSION,
  hasHacosPermission,
} from '../../src/lib/hacos/permissions';

const ROOT = process.cwd();

test('Phase J upgrade and rollback SQL migrations have exact 6-table symmetry and protect core tables', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_j_tasks_projects_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_j_tasks_projects_rollback.sql'),
    'utf8'
  );

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);

  assert.equal(created.length, 6);
  assert.equal(dropped.length, 6);
  assert.deepEqual([...created].sort(), [...dropped].sort());

  for (const pt of ['users', 'wallets', 'transactions', 'hacos_departments', 'hacos_approvals', 'hacos_audit_events']) {
    assert.ok(!dropped.includes(pt), `Protected table ${pt} must never be dropped`);
  }
});

test('PHP Phase J Task/Project engine & permissions enforce DAG, assignee & anti-self-verify guards', () => {
  const servicePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosTaskProjectService.php'), 'utf8');
  assert.match(servicePhp, /DEPENDENCY_CYCLE_DETECTED/);
  assert.match(servicePhp, /DEPENDENCY_INCOMPLETE/);
  assert.match(servicePhp, /ASSIGNEE_SUSPENDED/);
  assert.match(servicePhp, /AI_SELF_VERIFY_BLOCKED/);

  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosTaskProjectController.php'), 'utf8');
  assert.match(ctrlPhp, /assertSubsectionEnabled\([^)]*'tasks_projects'/);

  const schemaSync = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSync, /function syncHacosPhaseJTasksProjectsSchema/);

  const defIds = new Set(HACOS_PERMISSION_DEFINITIONS.map((d) => d.id));
  for (const p of ['hacos.projects.view', 'hacos.projects.manage', 'hacos.tasks.assign', 'hacos.tasks.verify']) {
    assert.ok(defIds.has(p), `Missing Phase J permission: ${p}`);
  }
  assert.equal(SECTION_REQUIRED_PERMISSION.tasks_projects, 'hacos.projects.view');

  const roActor = { is_ceo: false, is_read_only: true, permissions: ['hacos.projects.manage', 'hacos.tasks.verify'], denied_permissions: [] };
  assert.equal(hasHacosPermission(roActor, 'hacos.projects.view'), true);
  assert.equal(hasHacosPermission(roActor, 'hacos.projects.manage'), false);
  assert.equal(hasHacosPermission(roActor, 'hacos.tasks.verify'), false);
});

test('Express Phase J E2E: project/task lifecycle, DAG cycle block, incomplete upstream gate, suspended assignee, grounded AI run & human verify', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_pj_ceo', full_name: 'PJ CEO', email: 'ceo.pj@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 0 };
    const staffActive = { id: 'usr_pj_staff', full_name: 'PJ Staff', email: 'staff.pj@test.local', role: 'manager', status: 'active', token_version: 1, wallet_balance: 0 };
    const staffSuspended = { id: 'usr_pj_susp', full_name: 'PJ Suspended', email: 'susp.pj@test.local', role: 'manager', status: 'suspended', token_version: 1, wallet_balance: 0 };
    const customer = { id: 'usr_pj_cust', full_name: 'PJ Customer', email: 'cust.pj@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: 0 };
    db.data.users.push(ceoUser, staffActive, staffSuspended, customer);

    ((db.data as any).hacos_ai_employees ||= []).push({
      id: 'ai_pj_active',
      code: 'AI-PJ-01',
      display_name: 'Tech Research AI',
      department_code: 'TECH',
      status: 'active',
      budget_daily_usd: 10,
      spent_today_usd: 0,
    });

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const mgrToken = generateToken(staffActive.id, staffActive.role, 3600, 1);
    const custToken = generateToken(customer.id, customer.role, 3600, 1);

    // 1) Customer rejected
    const custRes = await fetch(`${baseUrl}/projects/overview`, { headers: { Authorization: `Bearer ${custToken}` } });
    assert.equal(custRes.status, 403);

    // 2) Publish Phase H doc for grounded AI task execution
    const docRes = await fetch(`${baseUrl}/knowledge/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'API Zero-Downtime Rollout Standard',
        department_code: 'TECH',
        source_type: 'sop',
        classification: 'internal',
        audience_scope: 'internal_staff',
        content_text: 'Zero-downtime deployment requires health checks and staged canary rollout before traffic cutover.',
      }),
    });
    assert.equal(docRes.status, 201);
    const docId = ((await docRes.json()) as any).document.id;
    await fetch(`${baseUrl}/knowledge/documents/${docId}/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'publish' }),
    });

    // 3) Create project and two tasks
    const prjRes = await fetch(`${baseUrl}/projects`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Core Gateway Hardening', department_code: 'TECH', priority: 'high' }),
    });
    assert.equal(prjRes.status, 201);
    const projectId = ((await prjRes.json()) as any).project.id;

    const t1Res = await fetch(`${baseUrl}/project-tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, title: 'Zero-Downtime Rollout Review', department_code: 'TECH', assignee_type: 'ai_employee', assignee_ai_employee_id: 'ai_pj_active' }),
    });
    assert.equal(t1Res.status, 201);
    const t1Id = ((await t1Res.json()) as any).task.id;

    const t2Res = await fetch(`${baseUrl}/project-tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: projectId, title: 'Cutover Approval Gate', department_code: 'TECH', assignee_type: 'human', assignee_user_id: staffActive.id }),
    });
    assert.equal(t2Res.status, 201);
    const t2Id = ((await t2Res.json()) as any).task.id;

    // 4) Suspended assignee blocked
    const suspRes = await fetch(`${baseUrl}/project-tasks/${t2Id}/assign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignee_type: 'human', assignee_user_id: staffSuspended.id }),
    });
    assert.equal(suspRes.status, 422);
    assert.equal(((await suspRes.json()) as any).code, 'ASSIGNEE_SUSPENDED');

    // 5) Dependency t2 -> depends on t1; reverse edge t1 -> t2 blocked with DEPENDENCY_CYCLE_DETECTED
    const depOk = await fetch(`${baseUrl}/project-tasks/${t2Id}/dependencies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ depends_on_task_id: t1Id }),
    });
    assert.equal(depOk.status, 201);

    const depCycle = await fetch(`${baseUrl}/project-tasks/${t1Id}/dependencies`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ depends_on_task_id: t2Id }),
    });
    assert.equal(depCycle.status, 422);
    assert.equal(((await depCycle.json()) as any).code, 'DEPENDENCY_CYCLE_DETECTED');

    // 6) Starting t2 before t1 is verified fails with DEPENDENCY_INCOMPLETE
    const blockStart = await fetch(`${baseUrl}/project-tasks/${t2Id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(blockStart.status, 422);
    assert.equal(((await blockStart.json()) as any).code, 'DEPENDENCY_INCOMPLETE');

    // 7) Grounded AI execution of t1 moves it to completed_pending_verify
    const execRes = await fetch(`${baseUrl}/project-tasks/${t1Id}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_employee_id: 'ai_pj_active' }),
    });
    assert.equal(execRes.status, 200);
    const execJson: any = await execRes.json();
    assert.equal(execJson.status, 'completed_pending_verify');
    assert.ok(Array.isArray(execJson.citations) && execJson.citations.length >= 1);

    // 8) AI self-verification blocked; human verification succeeds and unlocks t2
    const aiVerify = await fetch(`${baseUrl}/project-tasks/${t1Id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified', actor_is_ai: true }),
    });
    assert.equal(aiVerify.status, 403);
    assert.equal(((await aiVerify.json()) as any).code, 'AI_SELF_VERIFY_BLOCKED');

    const humanVerify = await fetch(`${baseUrl}/project-tasks/${t1Id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified', verification_notes: 'Reviewed against SOP.' }),
    });
    assert.equal(humanVerify.status, 200);

    const t2Start = await fetch(`${baseUrl}/project-tasks/${t2Id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(t2Start.status, 200);

    // 9) Comment persists
    const cmtRes = await fetch(`${baseUrl}/project-tasks/${t2Id}/comments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment_text: 'Upstream checklist verified; proceeding with cutover.' }),
    });
    assert.equal(cmtRes.status, 201);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
