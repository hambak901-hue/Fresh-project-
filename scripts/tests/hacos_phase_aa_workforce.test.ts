/**
 * @file scripts/tests/hacos_phase_aa_workforce.test.ts
 * Automated verification suite for HACOS Phase AA — AI Workforce, Notifications,
 * Least-Privilege Worker Security, Hardened SFTP Deploy & Anti-Self-Verification.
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

const ROOT = process.cwd();

test('Phase AA SQL upgrade and rollback migrations exist and preserve core tables', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_aa_ai_workforce_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_aa_ai_workforce_rollback.sql'),
    'utf8'
  );

  assert.match(upgradeSql, /CREATE TABLE IF NOT EXISTS `hacos_notification_logs`/i);
  assert.match(upgradeSql, /uq_hter_idem_key/i);
  assert.match(upgradeSql, /revision_requested/);
  assert.match(upgradeSql, /hacos_ai_identity_registry/i);
  assert.match(rollbackSql, /DROP TABLE IF EXISTS `hacos_notification_logs`/i);
  assert.match(rollbackSql, /DROP KEY `uq_hter_idem_key`/i);
  for (const pt of ['users', 'wallets', 'transactions', 'hacos_departments', 'hacos_audit_events']) {
    assert.ok(!rollbackSql.includes(`DROP TABLE IF EXISTS \`${pt}\``), `Rollback must never drop ${pt}`);
  }
});

test('Phase AA PHP worker enforces least privilege and removes query-string cron token fallback', () => {
  const workerPhp = fs.readFileSync(path.join(ROOT, 'backend/cron/hacos_worker.php'), 'utf8');
  assert.ok(!workerPhp.includes("$_GET['token']"), 'hacos_worker.php must not read cron secret from URL query string');
  assert.ok(!workerPhp.includes("'permissions' => ['*']"), 'hacos_worker.php must not grant wildcard permissions');
  assert.match(workerPhp, /'is_ceo'\s*=>\s*false/);
  assert.match(workerPhp, /'is_primary_superadmin'\s*=>\s*false/);
  assert.match(workerPhp, /hacos\.automation\.execute/);
  assert.match(workerPhp, /cron_worker/);
});

test('Phase AA PHP services enforce gateway execution, anti-self-verification, schema caching, and phone_number alias', () => {
  const taskPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosTaskProjectService.php'), 'utf8');
  assert.match(taskPhp, /AiProviderGateway::execute/);
  assert.match(taskPhp, /SELF_VERIFICATION_FORBIDDEN/);
  assert.match(taskPhp, /DUPLICATE_INFLIGHT_REQUEST/);

  const notifPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosNotificationService.php'), 'utf8');
  assert.match(notifPhp, /phone_number AS phone/);
  assert.match(notifPhp, /recipient_contact_masked/);

  const foundPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundPhp, /HACOS_SCHEMA_VERSION\s*=\s*'2026_12_phase_[a-z0-9_]+_v\d+'/);
  assert.match(foundPhp, /SchemaSync::syncHacosPhaseAAWorkforceSchema\(/);
});

test('Deploy script enforces SFTP netrc credentials, explicit target, production guard, and aistudio exclusion', () => {
  const deployJs = fs.readFileSync(path.join(ROOT, 'scripts/deploy_to_cpanel.mjs'), 'utf8');
  assert.ok(!/(?<![a-z])ftp:\/\//i.test(deployJs), 'deploy_to_cpanel.mjs must never use plain ftp://');
  assert.match(deployJs, /netrc-file/);
  assert.match(deployJs, /CONFIRM_PRODUCTION_DEPLOY/);
  assert.match(deployJs, /new Set\(\['aistudio'\]\)/);

  const legacyPy = fs.readFileSync(path.join(ROOT, 'deploy_ftp.py'), 'utf8');
  assert.ok(!legacyPy.includes('ftplib.FTP'), 'deploy_ftp.py must not invoke plain FTP');
});

test('Express Phase AA E2E: idempotent AI replay, SELF_VERIFICATION_FORBIDDEN, revision cycle & independent human verify', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_paa_ceo', full_name: 'PAA CEO', email: 'ceo.paa@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 0 };
    const deptMgr = { id: 'usr_paa_mgr', full_name: 'PAA OPS Head', email: 'mgr.paa@test.local', role: 'manager', status: 'active', token_version: 1, wallet_balance: 0, scoped_departments: ['OPS'] };
    const reviewer = { id: 'usr_paa_rev', full_name: 'PAA Reviewer', email: 'rev.paa@test.local', role: 'admin', status: 'active', token_version: 1, wallet_balance: 0, scoped_departments: ['OPS'], permissions: ['hacos', 'hacos.projects.view', 'hacos.tasks.view', 'hacos.tasks.verify'] };
    db.data.users.push(ceoUser, deptMgr, reviewer);

    ((db.data as any).hacos_ai_employees ||= []).push({
      id: 'ai_paa_01',
      code: 'AI-PAA-01',
      display_name: 'OPS Analyst AI',
      department_code: 'OPS',
      status: 'active',
      budget_daily_usd: 10,
      spent_today_usd: 0,
    });

    const mgrToken = generateToken(deptMgr.id, deptMgr.role, 3600, 1);
    const revToken = generateToken(reviewer.id, reviewer.role, 3600, 1);
    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);

    const tRes = await fetch(`${baseUrl}/project-tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Phase AA Supervised OPS Audit',
        department_code: 'OPS',
        assignee_type: 'ai_employee',
        assignee_ai_employee_id: 'ai_paa_01',
      }),
    });
    assert.equal(tRes.status, 201);
    const taskId = ((await tRes.json()) as any).task.id;

    // 1) Execute AI run with idempotency_key
    const idemKey = `paa-idem-${Date.now()}-1`;
    const exec1 = await fetch(`${baseUrl}/project-tasks/${taskId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_employee_id: 'ai_paa_01', idempotency_key: idemKey }),
    });
    assert.equal(exec1.status, 200);
    const ex1Json: any = await exec1.json();
    assert.equal(ex1Json.idempotent_replay, false);

    // 2) Replay returns same run_id cleanly without re-executing
    const exec2 = await fetch(`${baseUrl}/project-tasks/${taskId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_employee_id: 'ai_paa_01', idempotency_key: idemKey }),
    });
    assert.equal(exec2.status, 200);
    const ex2Json: any = await exec2.json();
    assert.equal(ex2Json.run_id, ex1Json.run_id);
    assert.equal(ex2Json.idempotent_replay, true);

    // 3) Same operator who triggered AI run cannot self-verify
    const selfVerify = await fetch(`${baseUrl}/project-tasks/${taskId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified' }),
    });
    assert.equal(selfVerify.status, 403);
    assert.equal(((await selfVerify.json()) as any).code, 'SELF_VERIFICATION_FORBIDDEN');

    // 4) Independent reviewer can request revisions -> re-execute -> verify
    const reqRev = await fetch(`${baseUrl}/project-tasks/${taskId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${revToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'revision_requested', verification_notes: 'Include cost breakdown' }),
    });
    assert.equal(reqRev.status, 200);
    assert.equal(((await reqRev.json()) as any).task.status, 'revision_requested');

    const exec3 = await fetch(`${baseUrl}/project-tasks/${taskId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai_employee_id: 'ai_paa_01', idempotency_key: `paa-idem-${Date.now()}-2` }),
    });
    assert.equal(exec3.status, 200);

    const indVerify = await fetch(`${baseUrl}/project-tasks/${taskId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${revToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified', verification_notes: 'Independent sign-off approved.' }),
    });
    assert.equal(indVerify.status, 200);
    assert.equal(((await indVerify.json()) as any).task.status, 'verified');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
