/**
 * @file scripts/tests/hacos_phase_l_integrations.test.ts
 * Automated verification suite for HACOS Phase L — Read-Only Business Integration Adapters across 8 Domains.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { CANONICAL_8_ADAPTERS } from '../../server/services/hacosIntegrationService';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import { SECTION_REQUIRED_PERMISSION } from '../../src/lib/hacos/permissions';

const ROOT = process.cwd();

test('Phase L SQL migrations have 3-table symmetry & 8 canonical read-only adapters exist', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_l_business_integrations_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_l_business_integrations_rollback.sql'),
    'utf8'
  );

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(created.length, 3);
  assert.equal(dropped.length, 3);
  assert.deepEqual([...created].sort(), [...dropped].sort());

  assert.equal(CANONICAL_8_ADAPTERS.length, 8);
  assert.ok(CANONICAL_8_ADAPTERS.every((a) => a.read_only && a.pii_masking_enabled));
  assert.equal(SECTION_REQUIRED_PERMISSION.business_integrations, 'hacos.integrations.view');

  const servicePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosBusinessIntegrationService.php'), 'utf8');
  assert.match(servicePhp, /AI_WALLET_MUTATION_FORBIDDEN/);
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosIntegrationsController.php'), 'utf8');
  assert.match(ctrlPhp, /assertSubsectionEnabled\([^)]*'business_integrations'/);
});

test('Express Phase L E2E: 8 domain adapters, PII-masked snapshot, wallet mutation block & SHA-256 proposal queue', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceoUser = { id: 'usr_pl_ceo', full_name: 'PL CEO', email: 'ceo.pl@test.local', role: 'superadmin', status: 'active', token_version: 1, wallet_balance: 2500 };
    db.data.users.push(ceoUser);
    ((db.data as any).transactions ||= []).push({
      id: 'tx_pl_001',
      reference: 'VTU-REF-99887766',
      service_type: 'airtime',
      status: 'completed',
      amount: 1500,
    });

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);

    const ovRes = await fetch(`${baseUrl}/integrations/overview`, { headers: { Authorization: `Bearer ${ceoToken}` } });
    assert.equal(ovRes.status, 200);
    const ovJson: any = await ovRes.json();
    assert.equal(ovJson.summary.adapters_count, 8);
    assert.equal(ovJson.summary.zero_duplicate_ledgers, true);

    // Capture PII-masked snapshot
    const snapRes = await fetch(`${baseUrl}/integrations/adapters/telecom_vtu/snapshot`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(snapRes.status, 201);
    const snapJson: any = await snapRes.json();
    assert.equal(snapJson.snapshot.summary_metrics.read_only, true);
    assert.ok(snapJson.snapshot.masked_sample.some((r: any) => String(r.ref).includes('***')));

    // Toggle off blocks snapshot until re-enabled
    const offRes = await fetch(`${baseUrl}/integrations/adapters/academy_lms`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_enabled: false }),
    });
    assert.equal(offRes.status, 200);
    const blockedSnap = await fetch(`${baseUrl}/integrations/adapters/academy_lms/snapshot`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(blockedSnap.status, 422);
    assert.equal(((await blockedSnap.json()) as any).code, 'ADAPTER_DISABLED');

    // Direct wallet mutation action blocked
    for (const forbidden of ['wallet_credit', 'direct_wallet_mutation', 'customer_refund']) {
      const badProp = await fetch(`${baseUrl}/integrations/proposals`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adapter_key: 'wallets_aggregate',
          action_type: forbidden,
          rationale: 'Attempt direct mutation',
        }),
      });
      assert.equal(badProp.status, 403);
      assert.equal(((await badProp.json()) as any).code, 'AI_WALLET_MUTATION_FORBIDDEN');
    }

    // Valid operational proposal creates Tier 3/4 SHA-256 governance approval
    const okProp = await fetch(`${baseUrl}/integrations/proposals`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adapter_key: 'telecom_vtu',
        action_type: 'recheck_fulfilment_queue',
        target_ref: 'BATCH-VTU-01',
        rationale: 'Re-verify stalled carrier batch for SLA compliance.',
        approval_tier: 3,
      }),
    });
    assert.equal(okProp.status, 201);
    const propJson: any = await okProp.json();
    assert.equal(propJson.proposal.status, 'awaiting_approval');
    assert.ok(propJson.proposal.approval_id);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
