/**
 * @file scripts/tests/hacos_phase_k_workflows.test.ts
 * Automated verification suite for HACOS Phase K — Department Workflows & 40 Canonical Position Templates.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { CANONICAL_40_POSITION_TEMPLATES } from '../../server/services/hacosDepartmentWorkflowService';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import { SECTION_REQUIRED_PERMISSION } from '../../src/lib/hacos/permissions';

const ROOT = process.cwd();

test('Phase K SQL migrations have exact 4-table symmetry & 40 canonical position templates cover all 12 departments', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_k_departments_workflows_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_k_departments_workflows_rollback.sql'),
    'utf8'
  );

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);

  assert.equal(created.length, 4);
  assert.equal(dropped.length, 4);
  assert.deepEqual([...created].sort(), [...dropped].sort());

  assert.equal(CANONICAL_40_POSITION_TEMPLATES.length, 40);
  const byDept: Record<string, number> = {};
  for (const tpl of CANONICAL_40_POSITION_TEMPLATES) {
    byDept[tpl.department_code] = (byDept[tpl.department_code] || 0) + 1;
  }
  const expectedCounts: Record<string, number> = {
    EXEC: 3, FIN: 4, OPS: 4, CS: 3, TECH: 4, DEV: 4, MKT: 3, SALES: 3, HR: 3, COMP: 3, ACAD: 3, API: 3,
  };
  assert.deepEqual(byDept, expectedCounts);
  assert.equal(SECTION_REQUIRED_PERMISSION.department_workflows, 'hacos.workflows.view');
});

test('PHP Phase K services enforce template instantiation and approval gate controls', () => {
  const servicePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosDepartmentWorkflowService.php'), 'utf8');
  assert.match(servicePhp, /APPROVAL_PENDING/);
  assert.match(servicePhp, /assertDepartmentScope/);

  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosDepartmentWorkflowController.php'), 'utf8');
  assert.match(ctrlPhp, /assertSubsectionEnabled\([^)]*'department_workflows'/);

  const schemaSync = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSync, /function syncHacosPhaseKWorkflowsSchema/);
});

test('Express Phase K E2E: 40 templates across 12 depts, instantiate position, approval-gated workflow run & department isolation', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_pk_ceo', full_name: 'PK CEO', email: 'ceo.pk@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 0 };
    const opsLead = {
      id: 'usr_pk_ops',
      full_name: 'PK OPS Head',
      email: 'ops.pk@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
      scoped_departments: ['OPS'],
    };
    db.data.users.push(ceoUser, opsLead);

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const opsToken = generateToken(opsLead.id, opsLead.role, 3600, 1);

    // 1) Overview shows 40 templates & 12 departments
    const ovRes = await fetch(`${baseUrl}/workflows/overview`, { headers: { Authorization: `Bearer ${ceoToken}` } });
    assert.equal(ovRes.status, 200);
    const ovJson: any = await ovRes.json();
    assert.equal(ovJson.summary.position_templates_count, 40);
    assert.equal(ovJson.summary.departments_covered, 12);

    // 2) Instantiate a template into active position
    const instRes = await fetch(`${baseUrl}/position-templates/OPS_HEAD/instantiate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Head of Core Operations' }),
    });
    assert.equal(instRes.status, 201);
    assert.equal(((await instRes.json()) as any).department_code, 'OPS');

    // 3) Create approval-gated workflow in OPS, start run, confirm APPROVAL_PENDING blocks advance until approved
    const wfRes = await fetch(`${baseUrl}/workflows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        department_code: 'OPS',
        name: 'NIMC Queue Escalation Flow',
        trigger_type: 'manual',
        sla_hours: 12,
        steps: [
          { step_title: 'Supervisor Sign-Off Gate', actor_type: 'human_approval', requires_approval: true, approval_tier: 3 },
          { step_title: 'Dispatch Carrier Batch', actor_type: 'human', requires_approval: false, approval_tier: 1 },
        ],
      }),
    });
    assert.equal(wfRes.status, 201);
    const wfId = ((await wfRes.json()) as any).workflow.id;

    const runRes = await fetch(`${baseUrl}/workflows/${wfId}/runs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: { batch: 'OPS-AM-01' } }),
    });
    assert.equal(runRes.status, 201);
    const runJson: any = await runRes.json();
    assert.equal(runJson.run.status, 'awaiting_approval');

    const blockedAdv = await fetch(`${baseUrl}/workflow-runs/${runJson.run.id}/advance`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}` },
    });
    assert.equal(blockedAdv.status, 422);
    assert.equal(((await blockedAdv.json()) as any).code, 'APPROVAL_PENDING');

    // Approve linked governance approval & advance run
    const apr = ((db.data as any).hacos_approvals || []).find((a: any) => a.id === runJson.run.approval_id);
    assert.ok(apr);
    apr.status = 'approved';

    const okAdv = await fetch(`${baseUrl}/workflow-runs/${runJson.run.id}/advance`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}` },
    });
    assert.equal(okAdv.status, 200);
    assert.equal(((await okAdv.json()) as any).run.current_step_order, 2);

    // 4) Advancing into a step-2 approval gate creates governance approval & sets awaiting_approval
    const wfStep2Res = await fetch(`${baseUrl}/workflows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        department_code: 'OPS',
        name: 'Two-Step Delayed Gate Flow',
        steps: [
          { step_title: 'Prepare Reconciliation Pack', actor_type: 'human', requires_approval: false, approval_tier: 1 },
          { step_title: 'Executive Sign-Off Gate', actor_type: 'human_approval', requires_approval: true, approval_tier: 4 },
        ],
      }),
    });
    assert.equal(wfStep2Res.status, 201);
    const wfStep2Id = ((await wfStep2Res.json()) as any).workflow.id;
    const run2Res = await fetch(`${baseUrl}/workflows/${wfStep2Id}/runs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(run2Res.status, 201);
    const run2 = ((await run2Res.json()) as any).run;
    assert.equal(run2.status, 'running');

    const advToGate = await fetch(`${baseUrl}/workflow-runs/${run2.id}/advance`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}` },
    });
    assert.equal(advToGate.status, 200);
    const run2AtGate = ((await advToGate.json()) as any).run;
    assert.equal(run2AtGate.current_step_order, 2);
    assert.equal(run2AtGate.status, 'awaiting_approval');
    assert.ok(run2AtGate.approval_id);

    // 5) Department isolation: OPS manager blocked from creating FIN workflow
    const crossDept = await fetch(`${baseUrl}/workflows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ department_code: 'FIN', name: 'Unauthorized FIN Flow' }),
    });
    assert.equal(crossDept.status, 403);
    assert.equal(((await crossDept.json()) as any).code, 'DEPARTMENT_SCOPE_DENIED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
