/**
 * @file scripts/tests/hacos_phase_x_operations.test.ts
 * Automated verification suite for HACOS Phase X — Production Operations & Continuous Improvement.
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

test('Phase X SQL symmetry, zero duplicate core engines, PHP wiring, docs audit & frontend hygiene', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_x_operations_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_x_operations_rollback.sql'),
    'utf8'
  );

  const upStripped = upgradeSql.replace(/--.*$/gm, '');
  assert.doesNotMatch(upStripped, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  assert.doesNotMatch(upStripped, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS/i);

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(created.length, 5);
  assert.equal(dropped.length, 5);
  assert.deepEqual([...created].sort(), [...dropped].sort());

  for (const forbidden of ['users', 'wallets', 'wallet_ledger', 'transactions', 'hacos_approvals', 'hacos_audit_events']) {
    assert.ok(!created.includes(forbidden), `Forbidden duplicate core table: ${forbidden}`);
  }

  const svcPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosOperationsService.php'), 'utf8');
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosOperationsController.php'), 'utf8');
  assert.match(svcPhp, /namespace HambakTech\\Services\\Hacos;/);
  assert.match(svcPhp, /POSTMORTEM_REQUIRED_FOR_HIGH_SEV/);
  assert.match(svcPhp, /ROLLBACK_PLAN_REQUIRED/);
  assert.match(svcPhp, /CHANGE_APPROVAL_REQUIRED/);
  assert.match(svcPhp, /FAILED_TESTS_BLOCK_RELEASE/);
  assert.match(svcPhp, /PRODUCTION_RELEASE_REQUIRES_APPROVED_CHANGE/);
  assert.match(ctrlPhp, /namespace HambakTech\\Controllers;/);

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseXOperationsSchema/);
  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseXOperationsSchema/);
  const flagsPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFeatureFlagService.php'), 'utf8');
  assert.match(flagsPhp, /'operations_ops'/);
  assert.match(flagsPhp, /'task_orchestration'\s*=>\s*false/);
  assert.match(flagsPhp, /'cron_worker'\s*=>\s*false/);

  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /use HambakTech\\Controllers\\HacosOperationsController;/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/operations\/overview/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/operations\/reviews\/:id\/complete/);

  const runbookDoc = fs.readFileSync(path.join(ROOT, 'docs/hacos/phase-x-operations-runbooks.md'), 'utf8');
  assert.match(runbookDoc, /POSTMORTEM_REQUIRED_FOR_HIGH_SEV/);
  assert.match(runbookDoc, /REV-BACKUP-14D/);

  for (const coreDoc of [
    'README.md',
    'system-architecture.md',
    'database-architecture.md',
    'api-architecture.md',
    'permissions.md',
    'security-threat-model.md',
    'deployment-architecture.md',
    'monitoring-recovery.md',
    'runware-integration-audit.md',
    'phase-t-release-notes.md',
    'phase-u-security-compliance.md',
    'phase-v-performance-resilience.md',
    'phase-w-staging-release-readiness.md',
    'phase-x-operations-runbooks.md',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, 'docs/hacos', coreDoc)), `Missing HACOS doc: ${coreDoc}`);
  }

  const pageTsx = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosOperationsPage.tsx'), 'utf8');
  assert.doesNotMatch(pageTsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML|animate-pulse/);
});

test('Express Phase X E2E: RBAC, dept isolation, SEV-1 postmortem gate, Tier-4 CEO change gate, release verification & periodic reviews', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceo = { id: 'usr_px_ceo', full_name: 'CEO Phase X', email: 'ceopx@test.local', role: 'superadmin', status: 'active', token_version: 1 };
    const customer = { id: 'usr_px_cust', full_name: 'Customer Phase X', email: 'custpx@test.local', role: 'customer', status: 'active', token_version: 1 };
    const finMgr = {
      id: 'usr_px_fin',
      full_name: 'Finance Manager',
      email: 'finpx@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      scoped_departments: ['FIN'],
    };
    const techMgr = {
      id: 'usr_px_tech',
      full_name: 'Tech Manager',
      email: 'techpx@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      scoped_departments: ['TECH'],
    };
    const auditor = {
      id: 'usr_px_aud',
      full_name: 'Ops Auditor',
      email: 'audpx@test.local',
      role: 'support',
      is_read_only: true,
      status: 'active',
      token_version: 1,
    };

    if (!Array.isArray(db.data.users)) (db.data as any).users = [];
    (db.data.users as any[]).push(ceo, customer, finMgr, techMgr, auditor);

    const s = db.data as any;
    s.hacos_feature_flags = {
      ...(s.hacos_feature_flags || {}),
      hacos_master_enabled: true,
      subsections: { ...(s.hacos_feature_flags?.subsections || {}), operations_ops: true },
    };
    db.saveDatabase();

    const tokCeo = generateToken(ceo.id, ceo.role, ceo.token_version);
    const tokCust = generateToken(customer.id, customer.role, customer.token_version);
    const tokFin = generateToken(finMgr.id, finMgr.role, finMgr.token_version);
    const tokTech = generateToken(techMgr.id, techMgr.role, techMgr.token_version);
    const tokAud = generateToken(auditor.id, auditor.role, auditor.token_version);

    const callApi = async (tok: string | null, method: string, p: string, body?: any) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (tok) headers.authorization = `Bearer ${tok}`;
      const res = await fetch(`${base}${p}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json() };
    };

    // 1. Auth & Role Boundaries
    assert.equal((await callApi(null, 'GET', '/operations/overview')).status, 401);
    assert.equal((await callApi(tokCust, 'GET', '/operations/overview')).status, 403);

    const audGet = await callApi(tokAud, 'GET', '/operations/overview');
    assert.equal(audGet.status, 200);
    assert.ok(audGet.data.periodic_reviews.length >= 3);

    assert.equal((await callApi(tokAud, 'POST', '/operations/incidents', { title: 'Test', severity: 'sev3', summary: 'x' })).status, 403);
    assert.equal((await callApi(tokAud, 'POST', '/operations/changes', { title: 'Test', rollback_plan: 'rollback 1234' })).status, 403);
    assert.equal((await callApi(tokAud, 'POST', '/operations/releases', { version_tag: 'v1', test_suite_summary: 'ok' })).status, 403);
    assert.equal((await callApi(tokAud, 'POST', '/operations/reviews/hpr_backup_14d/complete', {})).status, 403);

    // 2. Department isolation: FIN manager cannot log OPS incident or TECH change
    const crossDept = await callApi(tokFin, 'POST', '/operations/incidents', {
      title: 'Cross dept',
      severity: 'sev3',
      department_code: 'OPS',
      summary: 'Attempted cross dept incident',
    });
    assert.equal(crossDept.status, 403);
    assert.equal(crossDept.data.code, 'HACOS_DEPARTMENT_SCOPE_DENIED');

    // 3. SEV-1 Incident & mandatory postmortem gate
    const incRes = await callApi(tokCeo, 'POST', '/operations/incidents', {
      title: 'Gateway TLS Timeout Spike',
      severity: 'sev1',
      affected_component: 'ai_gateway',
      department_code: 'OPS',
      summary: 'Elevated upstream timeout across Gemini edge nodes.',
    });
    assert.equal(incRes.status, 201);
    const incId = incRes.data.incident.id;

    const earlyClose = await callApi(tokCeo, 'PUT', `/operations/incidents/${incId}`, {
      status: 'resolved',
    });
    assert.equal(earlyClose.status, 422);
    assert.equal(earlyClose.data.code, 'POSTMORTEM_REQUIRED_FOR_HIGH_SEV');

    const pmRes = await callApi(tokCeo, 'POST', '/operations/postmortems', {
      incident_id: incId,
      root_cause_summary: 'Upstream pool exhaustion due to unbuffered keepalive retry.',
      impact_summary: '14 seconds degraded latency; zero wallet corruption.',
    });
    assert.equal(pmRes.status, 201);

    const resolvedInc = await callApi(tokCeo, 'PUT', `/operations/incidents/${incId}`, {
      status: 'resolved',
      postmortem_id: pmRes.data.postmortem.id,
    });
    assert.equal(resolvedInc.status, 200);
    assert.equal(resolvedInc.data.incident.status, 'resolved');

    // 4. Change management: rollback_plan required + Tier-4 CEO gate for production
    const badChange = await callApi(tokTech, 'POST', '/operations/changes', {
      title: 'Missing rollback',
      change_type: 'config',
      target_environment: 'staging',
      risk_level: 'low',
      department_code: 'TECH',
      rollback_plan: 'short',
    });
    assert.equal(badChange.status, 422);
    assert.equal(badChange.data.code, 'ROLLBACK_PLAN_REQUIRED');

    const prodChange = await callApi(tokTech, 'POST', '/operations/changes', {
      title: 'Deploy Phase X Ops Endpoints',
      change_type: 'deployment',
      target_environment: 'production',
      risk_level: 'high',
      department_code: 'TECH',
      rollback_plan: 'Revert deployment symlink to prior release tag and run phase_x_rollback.sql',
    });
    assert.equal(prodChange.status, 201);
    assert.equal(prodChange.data.change.approval_status, 'pending');
    assert.equal(prodChange.data.change.approval_tier, 4);
    const chgId = prodChange.data.change.id;

    const earlyExec = await callApi(tokCeo, 'POST', `/operations/changes/${chgId}/transition`, {
      action: 'execute',
    });
    assert.equal(earlyExec.status, 403);
    assert.equal(earlyExec.data.code, 'CHANGE_APPROVAL_REQUIRED');

    const mgrApprove = await callApi(tokTech, 'POST', `/operations/changes/${chgId}/transition`, {
      action: 'approve',
    });
    assert.equal(mgrApprove.status, 403);
    assert.equal(mgrApprove.data.code, 'CEO_AUTHORITY_REQUIRED');

    const ceoApprove = await callApi(tokCeo, 'POST', `/operations/changes/${chgId}/transition`, {
      action: 'approve',
    });
    assert.equal(ceoApprove.status, 200);
    assert.equal(ceoApprove.data.change.approval_status, 'approved');

    const ceoExec = await callApi(tokCeo, 'POST', `/operations/changes/${chgId}/transition`, {
      action: 'execute',
    });
    assert.equal(ceoExec.status, 200);
    assert.equal(ceoExec.data.change.status, 'executed');

    // 5. Release verification gate
    const failedRel = await callApi(tokCeo, 'POST', '/operations/releases', {
      version_tag: 'v2026.12.99-bad',
      target_environment: 'staging',
      test_suite_summary: 'Unit suite failed 1 case',
      tests_passed_count: 10,
      tests_failed_count: 1,
      status: 'verified',
    });
    assert.equal(failedRel.status, 422);
    assert.equal(failedRel.data.code, 'FAILED_TESTS_BLOCK_RELEASE');

    const unapprovedProdRel = await callApi(tokCeo, 'POST', '/operations/releases', {
      version_tag: 'v2026.12.100-prod',
      target_environment: 'production',
      test_suite_summary: 'Passed 50/50 tests',
      tests_passed_count: 50,
      tests_failed_count: 0,
      status: 'released',
    });
    assert.equal(unapprovedProdRel.status, 403);
    assert.equal(unapprovedProdRel.data.code, 'PRODUCTION_RELEASE_REQUIRES_APPROVED_CHANGE');

    const validProdRel = await callApi(tokCeo, 'POST', '/operations/releases', {
      version_tag: 'v2026.12.100-prod',
      target_environment: 'production',
      change_record_id: chgId,
      department_code: 'TECH',
      test_suite_summary: 'All TypeScript, Vite & HACOS Phase T-X suites green',
      tests_passed_count: 85,
      tests_failed_count: 0,
      status: 'released',
    });
    assert.equal(validProdRel.status, 201);
    assert.equal(validProdRel.data.release.status, 'released');

    // 6. Periodic review scheduling & completion
    const newRev = await callApi(tokCeo, 'POST', '/operations/reviews', {
      review_type: 'cost_efficiency',
      title: 'Monthly AI Model Cost & Cache Hit Review',
      department_code: 'TECH',
      cadence_days: 30,
    });
    assert.equal(newRev.status, 201);
    const revId = newRev.data.periodic_review.id;

    const doneRev = await callApi(tokCeo, 'POST', `/operations/reviews/${revId}/complete`, {
      findings_notes: 'Cache hit rate > 72%, zero budget overruns.',
    });
    assert.equal(doneRev.status, 200);
    assert.equal(doneRev.data.periodic_review.status, 'completed');
    assert.ok(doneRev.data.periodic_review.last_completed_at);

    // 7. Audit events & access context capabilities
    const ctxRes = await callApi(tokCeo, 'GET', '/access-context');
    assert.equal(ctxRes.status, 200);
    assert.equal(ctxRes.data.capabilities.can_view_ops, true);
    assert.equal(ctxRes.data.capabilities.can_manage_ops, true);
    assert.equal(ctxRes.data.feature_flags.subsections.operations_ops, true);

    const opsAuditActions = (s.hacos_audit_events || []).map((e: any) => e.action);
    assert.ok(opsAuditActions.includes('HACOS_OPS_INCIDENT_CREATED'));
    assert.ok(opsAuditActions.includes('HACOS_OPS_POSTMORTEM_PUBLISHED'));
    assert.ok(opsAuditActions.includes('HACOS_OPS_CHANGE_TRANSITIONED'));
    assert.ok(opsAuditActions.includes('HACOS_OPS_RELEASE_RECORDED'));
    assert.ok(opsAuditActions.includes('HACOS_OPS_PERIODIC_REVIEW_COMPLETED'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

test('Phase T-X Remediation Security Regression: must_change_password block, anti-self-approval on changes, commercial override & Settings subsections', async () => {
  const settingsTsx = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosSettingsPage.tsx'), 'utf8');
  for (const key of ['reports_automation', 'security_compliance', 'performance_resilience', 'operations_ops']) {
    assert.match(settingsTsx, new RegExp(`key:\\s*'${key}'`), `Missing T-X subsection in HacosSettingsPage: ${key}`);
  }

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  for (const fn of [
    'syncHacosPhaseTReportingAutomationSchema',
    'syncHacosPhaseUSecurityComplianceSchema',
    'syncHacosPhaseVResilienceSchema',
    'syncHacosPhaseXOperationsSchema',
  ]) {
    assert.match(schemaSyncPhp, new RegExp(`'${fn}'`), `Missing ${fn} in SchemaSync::sync()`);
  }

  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const forcedAdmin = {
      id: 'usr_px_force_pw',
      full_name: 'Forced Rotate Admin',
      email: 'forcepw@test.local',
      role: 'admin',
      status: 'active',
      must_change_password: true,
      token_version: 1,
    };
    const deniedAdmin = {
      id: 'usr_px_comm_deny',
      full_name: 'Denied Commercial Admin',
      email: 'commdeny@test.local',
      role: 'admin',
      status: 'active',
      denied_permissions: ['hacos.commercial.manage'],
      token_version: 1,
    };
    const selfAdmin = {
      id: 'usr_px_self_adm',
      full_name: 'Self Change Admin',
      email: 'selfadm@test.local',
      role: 'admin',
      status: 'active',
      token_version: 1,
    };

    if (!Array.isArray(db.data.users)) (db.data as any).users = [];
    (db.data.users as any[]).push(forcedAdmin, deniedAdmin, selfAdmin);
    db.saveDatabase();

    const tokForce = generateToken(forcedAdmin.id, forcedAdmin.role, forcedAdmin.token_version);
    const tokDeniedComm = generateToken(deniedAdmin.id, deniedAdmin.role, deniedAdmin.token_version);
    const tokSelfAdm = generateToken(selfAdmin.id, selfAdmin.role, selfAdmin.token_version);

    const callApi = async (tok: string, method: string, p: string, body?: any) => {
      const res = await fetch(`${base}${p}`, {
        method,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, data: await res.json() };
    };

    // 1. Forced password rotation blocks HACOS endpoints
    const pwRes = await callApi(tokForce, 'GET', '/operations/overview');
    assert.equal(pwRes.status, 403);
    assert.equal(pwRes.data.code, 'PASSWORD_CHANGE_REQUIRED');

    // 2. Commercial manage respects explicit denied_permissions override
    const commDenyRes = await callApi(tokDeniedComm, 'POST', '/commercial/services', {
      service_code: 'SVC_DENIED_TEST',
      display_name: 'Blocked Commercial Service',
    });
    assert.equal(commDenyRes.status, 403);
    assert.equal(commDenyRes.data.code, 'HACOS_PERMISSION_DENIED');

    // 3. Admin cannot self-approve their own Tier-3 change request
    const tier3Chg = await callApi(tokSelfAdm, 'POST', '/operations/changes', {
      title: 'Tier 3 Self Approval Test',
      change_type: 'migration',
      target_environment: 'staging',
      risk_level: 'high',
      department_code: 'TECH',
      rollback_plan: 'Revert migration script cleanly in staging DB',
    });
    assert.equal(tier3Chg.status, 201);
    const selfApproveRes = await callApi(tokSelfAdm, 'POST', `/operations/changes/${tier3Chg.data.change.id}/transition`, {
      action: 'approve',
    });
    assert.equal(selfApproveRes.status, 403);
    assert.equal(selfApproveRes.data.code, 'SELF_APPROVAL_FORBIDDEN');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

