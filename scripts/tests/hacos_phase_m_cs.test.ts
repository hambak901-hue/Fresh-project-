/**
 * @file scripts/tests/hacos_phase_m_cs.test.ts
 * Automated verification suite for HACOS Phase M — Customer Service Intelligence & Human-Approved Reply Dispatch.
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
import { SECTION_REQUIRED_PERMISSION } from '../../src/lib/hacos/permissions';

const ROOT = process.cwd();

test('Phase M SQL migrations have 3-table symmetry and PHP CS guards enforce human review & zero refunds', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_m_cs_intelligence_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_m_cs_intelligence_rollback.sql'),
    'utf8'
  );

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(created.length, 3);
  assert.equal(dropped.length, 3);
  assert.deepEqual([...created].sort(), [...dropped].sort());
  assert.equal(SECTION_REQUIRED_PERMISSION.customer_service, 'hacos.cs.view');

  const servicePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosCustomerServiceIntelligenceService.php'), 'utf8');
  assert.match(servicePhp, /HUMAN_APPROVAL_REQUIRED/);
  assert.match(servicePhp, /AI_WALLET_MUTATION_FORBIDDEN/);
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosCustomerServiceController.php'), 'utf8');
  assert.match(ctrlPhp, /assertSubsectionEnabled\([^)]*'customer_service'/);
});

test('Express Phase M E2E: PII-masked ticket triage, Phase H KB draft, AI dispatch block, human approve & escalation to Phase I alert', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_pm_ceo', full_name: 'PM CEO', email: 'ceo.pm@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 0 };
    const csMgr = { id: 'usr_pm_cs', full_name: 'PM CS Head', email: 'cs.pm@test.local', role: 'manager', status: 'active', token_version: 1, wallet_balance: 0, scoped_departments: ['CS'] };
    db.data.users.push(ceoUser, csMgr);
    ((db.data as any).customer_messages ||= []).push({
      id: 'tkt_pm_001',
      ticket_code: 'TKT-PM-001',
      user_id: 'usr_secret_customer_99',
      subject: 'Wallet DVA funding delayed after transfer',
      message: 'Urgent failed wallet DVA deposit awaiting verification.',
      status: 'open',
    });

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const csToken = generateToken(csMgr.id, csMgr.role, 3600, 1);

    // Publish CS SOP knowledge doc
    const kRes = await fetch(`${baseUrl}/knowledge/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Wallet DVA Settlement Verification SOP',
        department_code: 'CS',
        source_type: 'sop',
        classification: 'internal',
        audience_scope: 'internal_staff',
        content_text: 'Delayed Paystack DVA wallet transfers must be checked via transaction reference and escalated to FIN.',
      }),
    });
    assert.equal(kRes.status, 201);
    const docId = ((await kRes.json()) as any).document.id;
    await fetch(`${baseUrl}/knowledge/documents/${docId}/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'publish' }),
    });

    // 1) Block wallet refund triage
    const badTriage = await fetch(`${baseUrl}/customer-service/triage`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_pm_001', requested_action: 'auto-refund wallet credit now' }),
    });
    assert.equal(badTriage.status, 403);
    assert.equal(((await badTriage.json()) as any).code, 'AI_WALLET_MUTATION_FORBIDDEN');

    // 2) Valid triage produces masked label & Phase H citations
    const triRes = await fetch(`${baseUrl}/customer-service/triage`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_pm_001' }),
    });
    assert.equal(triRes.status, 201);
    const triJson: any = await triRes.json();
    assert.match(triJson.analysis.masked_customer_label, /^Customer-[a-f0-9]{8}$/);
    assert.equal(triJson.analysis.intent_category, 'wallet_funding');
    assert.ok(triJson.analysis.citations.length >= 1);

    // 3) Draft reply forces requires_human_review=true, blocks actor_is_ai dispatch, allows human approve
    const draftRes = await fetch(`${baseUrl}/customer-service/drafts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_pm_001', guidance: 'Confirm DVA settlement trace underway.' }),
    });
    assert.equal(draftRes.status, 201);
    const draftJson: any = await draftRes.json();
    assert.equal(draftJson.reply_draft.requires_human_review, true);
    assert.equal(draftJson.reply_draft.status, 'pending_approval');

    const aiApprove = await fetch(`${baseUrl}/customer-service/drafts/${draftJson.reply_draft.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', actor_is_ai: true }),
    });
    assert.equal(aiApprove.status, 403);
    assert.equal(((await aiApprove.json()) as any).code, 'HUMAN_APPROVAL_REQUIRED');

    const humanApprove = await fetch(`${baseUrl}/customer-service/drafts/${draftJson.reply_draft.id}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', review_notes: 'Verified by CS Lead' }),
    });
    assert.equal(humanApprove.status, 200);
    assert.equal(((await humanApprove.json()) as any).reply_draft.status, 'approved_sent');

    // 4) Escalate creates linked Phase I executive alert
    const escRes = await fetch(`${baseUrl}/customer-service/escalations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${csToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: 'tkt_pm_001', target_department_code: 'FIN', severity: 'critical', reason: 'DVA webhook delay > 30m' }),
    });
    assert.equal(escRes.status, 201);
    const escJson: any = await escRes.json();
    assert.ok(escJson.escalation.linked_alert_id);
    assert.ok(((db.data as any).hacos_executive_alerts || []).some((a: any) => a.id === escJson.escalation.linked_alert_id));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
