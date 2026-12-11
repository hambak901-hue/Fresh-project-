/**
 * @file scripts/tests/hacos_phase_n_finance.test.ts
 * Automated verification suite for HACOS Phase N — Finance & Reconciliation Governance.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { ALLOWED_ADJUSTMENT_TYPES, ALLOWED_ACCOUNTS } from '../../server/services/hacosFinanceService';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import { SECTION_REQUIRED_PERMISSION } from '../../src/lib/hacos/permissions';

const ROOT = process.cwd();

test('Phase N SQL migrations have 3-table symmetry & zero duplicate wallet/ledger tables', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_n_finance_recon_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_n_finance_recon_rollback.sql'),
    'utf8'
  );

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(created.length, 3);
  assert.equal(dropped.length, 3);
  assert.deepEqual([...created].sort(), [...dropped].sort());
  for (const forbidden of ['hacos_wallets', 'hacos_wallet_ledger', 'hacos_second_ledger']) {
    assert.ok(!created.includes(forbidden));
  }
  assert.equal(SECTION_REQUIRED_PERMISSION.finance_recon, 'hacos.finance.view');
  assert.ok(ALLOWED_ADJUSTMENT_TYPES.length >= 6);
  assert.ok(ALLOWED_ACCOUNTS.includes('LIABILITY_CUSTOMER_WALLETS'));

  const servicePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFinanceService.php'), 'utf8');
  assert.match(servicePhp, /AccountingReconciliationService/);
  assert.match(servicePhp, /ALLOWED_TYPES/);
  assert.match(servicePhp, /ALLOWED_ACCOUNTS/);
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosFinanceController.php'), 'utf8');
  assert.match(ctrlPhp, /assertSubsectionEnabled\([^)]*'finance_recon'/);
});

test('Express Phase N E2E: RBAC reconcile vs propose_correction split, non-destructive scan, task link, SHA-256 proposal & brief', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_pn_ceo', full_name: 'PN CEO', email: 'ceo.pn@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 5000 };
    // Manager with reconcile only (no propose_correction permission)
    const finAnalyst = {
      id: 'usr_pn_analyst',
      full_name: 'PN Analyst',
      email: 'analyst.pn@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
      scoped_departments: ['FIN'],
    };
    const negWalletUser = { id: 'usr_pn_neg', full_name: 'PN Anomaly', email: 'neg.pn@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: -450 };
    db.data.users.push(ceoUser, finAnalyst, negWalletUser);

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const analystToken = generateToken(finAnalyst.id, finAnalyst.role, 3600, 1);

    // 1) Non-destructive reconciliation detects negative wallet anomaly without mutating user wallet balance
    const recRes = await fetch(`${baseUrl}/finance/reconcile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${analystToken}` },
    });
    assert.equal(recRes.status, 200);
    const recJson: any = await recRes.json();
    assert.equal(recJson.non_destructive, true);
    assert.ok(recJson.newly_recorded_discrepancies.length >= 1);
    assert.equal(db.data.users.find((u: any) => u.id === negWalletUser.id)?.wallet_balance, -450);

    const discId = recJson.newly_recorded_discrepancies[0].id;

    // 2) Link discrepancy to Finance task
    const linkRes = await fetch(`${baseUrl}/finance/discrepancies/${discId}/link-task`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${analystToken}` },
    });
    assert.equal(linkRes.status, 200);
    const linkJson: any = await linkRes.json();
    assert.equal(linkJson.status, 'investigating');
    assert.ok(linkJson.linked_task_id);

    // 3) Analyst without hacos.finance.propose_correction is blocked from submitting correction proposal
    const denyProp = await fetch(`${baseUrl}/finance/proposals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${analystToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discrepancy_id: discId,
        adjustment_type: 'wallet_reconciliation',
        account_code: 'LIABILITY_CUSTOMER_WALLETS',
        amount_ngn: 450,
        rationale: 'Unauthorized analyst proposal',
      }),
    });
    assert.equal(denyProp.status, 403);

    // 4) Invalid adjustment/account rejected; CEO submits valid Tier 4 SHA-256 proposal
    const badType = await fetch(`${baseUrl}/finance/proposals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discrepancy_id: discId,
        adjustment_type: 'invented_hack_type',
        account_code: 'LIABILITY_CUSTOMER_WALLETS',
        amount_ngn: 60000,
        rationale: 'Invalid adjustment type test',
      }),
    });
    assert.equal(badType.status, 422);

    const okProp = await fetch(`${baseUrl}/finance/proposals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discrepancy_id: discId,
        adjustment_type: 'wallet_reconciliation',
        account_code: 'LIABILITY_CUSTOMER_WALLETS',
        amount_ngn: 75000,
        rationale: 'Reconcile anomalous wallet balance via authoritative journal approval.',
      }),
    });
    assert.equal(okProp.status, 201);
    const propJson: any = await okProp.json();
    assert.equal(propJson.proposal.approval_tier, 4);
    assert.equal(propJson.proposal.status, 'awaiting_approval');

    // 5) Generate Finance Audit Brief
    const briefRes = await fetch(`${baseUrl}/finance/briefs/generate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${analystToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ period_label: '2026-12' }),
    });
    assert.equal(briefRes.status, 201);
    assert.equal(((await briefRes.json()) as any).brief.period_label, '2026-12');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
