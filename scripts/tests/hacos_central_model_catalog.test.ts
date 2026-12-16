/**
 * @file scripts/tests/hacos_central_model_catalog.test.ts
 * Stage 5 verification suite for Central Model Management (Parts 2–4):
 *  1) Reversible SQL upgrade/rollback symmetry & MySQL 8.0.42 compatibility (zero ADD/DROP COLUMN IF EXISTS)
 *  2) PHP service & controller structural guarantees (pricing lineage, capability verification, staff routing)
 *  3) Express HTTP end-to-end:
 *     - Runware/provider discovery & pagination without inventing prices
 *     - Single-model detail & capability verification endpoint
 *     - Cost snapshot creation + snapshot history timeline
 *     - 10-step staff assignment workflow & activation readiness
 *     - Gateway routing precedence: human_user -> ai_employee -> role -> department -> default
 *     - Usage ledger lineage: cost_snapshot_id, pricing_version, pricing_basis, pricing_source, usage_units, usage_unit_type
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { executeGatewayRequest } from '../../server/services/aiGateway/gateway';
import { encryptProviderSecret } from '../../server/services/aiGateway/cryptoAndSsrf';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import type { HttpTransportFn } from '../../server/services/aiGateway/types';

const ROOT = process.cwd();

test('Central Model Catalog Part 2–4 upgrade and rollback SQL migrations are MySQL 8.0.42 safe', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_central_model_catalog_part2_4_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_central_model_catalog_part2_4_rollback.sql'),
    'utf8'
  );

  const stripSqlComments = (sql: string) => sql.replace(/--.*$/gm, '');
  // MySQL 8.0 rejects ADD COLUMN IF NOT EXISTS / DROP COLUMN IF EXISTS
  assert.ok(!/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i.test(stripSqlComments(upgradeSql)), 'Must not use ADD COLUMN IF NOT EXISTS');
  assert.ok(!/DROP\s+COLUMN\s+IF\s+EXISTS/i.test(stripSqlComments(rollbackSql)), 'Must not use DROP COLUMN IF EXISTS');
  assert.match(upgradeSql, /capabilities_verified/);
  assert.match(upgradeSql, /workflow_stage/);
  assert.match(upgradeSql, /monthly_request_limit/);
  assert.match(upgradeSql, /cost_snapshot_id/);
  assert.match(upgradeSql, /pricing_version/);
  assert.match(upgradeSql, /usage_units/);

  // Rollback reverses dynamic columns cleanly via INFORMATION_SCHEMA / PREPARE
  assert.match(rollbackSql, /INFORMATION_SCHEMA\.COLUMNS/i);
  assert.match(rollbackSql, /DROP\s+COLUMN/i);
});

test('PHP Central Model Management services implement lineage, capability verification, and staff routing precedence', () => {
  const commercialPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosCommercialService.php'), 'utf8');
  assert.match(commercialPhp, /TEN_STEP_WORKFLOW_STAGES/);
  assert.match(commercialPhp, /provider_ready/);
  assert.match(commercialPhp, /cost_verified/);
  assert.match(commercialPhp, /discoverProviderModels/);
  assert.match(commercialPhp, /listModelCostSnapshots/);

  const providerPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosAiProviderService.php'), 'utf8');
  assert.match(providerPhp, /getModelDetail/);
  assert.match(providerPhp, /verifyModelCapabilities/);

  const gatewayPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/AiProviderGateway.php'), 'utf8');
  assert.match(gatewayPhp, /human_user/);
  assert.match(gatewayPhp, /ai_employee/);
  assert.match(gatewayPhp, /hacos_staff_model_assignments/);
  assert.match(gatewayPhp, /cost_snapshot_id/);
  assert.match(gatewayPhp, /pricing_version/);
  assert.match(gatewayPhp, /usage_units/);

  const budgetPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosBudgetUsageService.php'), 'utf8');
  assert.match(budgetPhp, /cost_snapshot_id/);
  assert.match(budgetPhp, /pricing_version/);
  assert.match(budgetPhp, /usage_unit_type/);
});

test('Express Central Model Management lifecycle: discovery, verification, snapshots, staff routing & usage lineage', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const now = new Date().toISOString();
    const ceoUser: any = {
      id: 'usr_cmc_ceo',
      full_name: 'CEO Test',
      email: 'ceo.cmc@test.local',
      role: 'superadmin',
      status: 'active',
      token_version: 1,
    };
    const staffUser: any = {
      id: 'usr_cmc_staff',
      full_name: 'Ops Analyst',
      email: 'ops.staff@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
    };
    db.data.users = [...(db.data.users || []).filter((u: any) => u.id !== 'usr_cmc_ceo' && u.id !== 'usr_cmc_staff'), ceoUser, staffUser];
    db.data.hacos_providers = (db.data.hacos_providers || []).filter((p: any) => p.provider_code !== 'CMC_OPENAI');
    db.data.hacos_models = (db.data.hacos_models || []).filter((m: any) => !String(m.provider_model_id || '').startsWith('cmc-'));
    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);

    // 1) Register OpenAI-compatible provider & verify model discovery + gateway routing
    const provCreate = await fetch(`${baseUrl}/providers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider_code: 'CMC_OPENAI',
        display_name: 'CMC Sandbox OpenAI',
        vendor_type: 'openai_compatible',
        base_url: 'https://example.com/cmc-openai/v1',
        auth_mode: 'bearer',
        api_key: 'sk_test_cmc_123456',
      }),
    });
    assert.equal(provCreate.status, 201);
    const provJson: any = await provCreate.json();
    const provId = provJson.provider.id;

    // Seed two models under provider: Dept Model vs User Override Model
    const deptModelRes = await fetch(`${baseUrl}/models`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider_id: provId,
        provider_model_id: 'cmc-dept-text-v1',
        display_name: 'CMC Dept Base',
        category: 'text',
        capabilities: ['text', 'reasoning'],
        input_modalities: ['text'],
        output_modalities: ['text'],
        pricing_unit: 'per_1m_tokens',
        input_cost_usd: 0.5,
        output_cost_usd: 1.5,
        pricing_verified: false,
      }),
    });
    assert.equal(deptModelRes.status, 201);
    const deptModelId = ((await deptModelRes.json()) as any).model.id;

    const userModelRes = await fetch(`${baseUrl}/models`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider_id: provId,
        provider_model_id: 'cmc-staff-pro-v2',
        display_name: 'CMC Staff Specialist',
        category: 'text',
        capabilities: ['text', 'coding'],
        input_modalities: ['text'],
        output_modalities: ['text'],
        pricing_unit: 'per_1m_tokens',
        input_cost_usd: 0,
        output_cost_usd: 0,
        pricing_verified: false,
      }),
    });
    assert.equal(userModelRes.status, 201);
    const userModelId = ((await userModelRes.json()) as any).model.id;

    // 2) Verify discovery pagination & search returns registered models without inventing prices
    const discRes = await fetch(`${baseUrl}/commercial/providers/${provId}/discover-models`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ search: 'Staff', page: 1, limit: 10, persist: true }),
    });
    assert.equal(discRes.status, 200);
    const discJson: any = await discRes.json();
    assert.equal(discJson.synced, true);
    assert.equal(discJson.models.length, 1);
    assert.equal(discJson.models[0].provider_model_id, 'cmc-staff-pro-v2');
    assert.equal(Boolean(discJson.models[0].pricing_verified), false);

    // 3) Inspect model detail + verify capabilities
    const detailResBefore = await fetch(`${baseUrl}/models/${userModelId}`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(detailResBefore.status, 200);
    const detailBefore: any = await detailResBefore.json();
    assert.equal(Boolean(detailBefore.model.capabilities_verified), false);

    const verifyCapRes = await fetch(`${baseUrl}/models/${userModelId}/verify-capabilities`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        verified: true,
        capabilities: ['text', 'coding', 'structured_json'],
        supported_parameters: ['max_tokens', 'temperature', 'response_format'],
        model_schema: { max_tokens: { type: 'integer', max: 16384 } },
        capability_source: 'ceo_schema_review',
      }),
    });
    assert.equal(verifyCapRes.status, 200);
    const verifyCapJson: any = await verifyCapRes.json();
    assert.equal(verifyCapJson.model.capabilities_verified, true);
    assert.equal(verifyCapJson.model.capability_source, 'ceo_schema_review');
    assert.ok(verifyCapJson.model.supported_parameters.includes('response_format'));

    // 4) Record immutable cost snapshot & check cost snapshot history
    const snapRes = await fetch(`${baseUrl}/commercial/models/${userModelId}/cost-snapshots`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pricing_unit: 'per_1m_tokens',
        pricing_basis: 'per_1m_tokens',
        input_cost_usd: 1.25,
        output_cost_usd: 5.0,
        unit_cost_usd: 0,
        pricing_source: 'vendor_invoice_2026_12',
        pricing_verified: true,
        effective_date: now.slice(0, 10),
      }),
    });
    assert.equal(snapRes.status, 201);
    const snapJson: any = await snapRes.json();
    const snapshotId = snapJson.snapshot.id;
    assert.equal(snapJson.snapshot.version_number, 1);

    const historyRes = await fetch(`${baseUrl}/commercial/models/${userModelId}/cost-snapshots`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(historyRes.status, 200);
    const historyJson: any = await historyRes.json();
    assert.equal(historyJson.snapshots.length, 1);
    assert.equal(historyJson.snapshots[0].id, snapshotId);

    // 5) Create 10-step Staff Model Assignments: department fallback + specific human_user assignment
    const deptAssignRes = await fetch(`${baseUrl}/commercial/staff-assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assignment_scope: 'department',
        department_code: 'OPS',
        task_category: 'text',
        primary_model_id: deptModelId,
        budget_daily_usd: 20,
        budget_monthly_usd: 300,
        daily_request_limit: 500,
        monthly_request_limit: 10000,
        workflow_stage: 'activated',
        staff_selection_reason: 'Department baseline model',
        status: 'active',
      }),
    });
    assert.equal(deptAssignRes.status, 201);

    const staffAssignRes = await fetch(`${baseUrl}/commercial/staff-assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assignment_scope: 'human_user',
        department_code: 'OPS',
        user_id: staffUser.id,
        task_category: 'text',
        primary_model_id: userModelId,
        fallback_model_ids: [deptModelId],
        budget_daily_usd: 15,
        budget_monthly_usd: 200,
        daily_request_limit: 200,
        monthly_request_limit: 4000,
        workflow_stage: 'employee_assigned',
        staff_selection_reason: 'Ops analyst coding specialist assignment',
        status: 'active',
      }),
    });
    assert.equal(staffAssignRes.status, 201);
    const staffAssignJson: any = await staffAssignRes.json();
    assert.equal(staffAssignJson.assignment.workflow_stage, 'employee_assigned');
    assert.equal(staffAssignJson.assignment.monthly_request_limit, 4000);
    assert.equal(staffAssignJson.assignment.activation_readiness.ready_for_activation, true);

    // Ensure provider has active encrypted secret for direct gateway execution
    const targetProv = (db.data.hacos_providers || []).find((p: any) => p.id === provId);
    if (targetProv && !targetProv.api_key_encrypted) {
      targetProv.api_key_encrypted = encryptProviderSecret('sk_test_cmc_123456');
    }

    // 6) Verify gateway honors human_user staff assignment precedence over department assignment & records lineage
    const stubTransport: HttpTransportFn = async () => ({
      ok: true,
      http_status: 200,
      headers: {},
      body: JSON.stringify({
        choices: [{ message: { content: 'Assigned staff response OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 80 },
      }),
      latency_ms: 25,
    });

    const gwRes = await executeGatewayRequest(
      {
        category: 'text',
        department_code: 'OPS',
        user_id: staffUser.id,
        prompt: 'Verify staff assignment routing and usage lineage',
      },
      stubTransport
    );
    assert.equal(gwRes.ok, true);
    assert.equal(gwRes.model_id, userModelId, 'Must prefer human_user staff assignment over department policy');
    assert.equal(gwRes.cost_snapshot_id, snapshotId);
    assert.equal(gwRes.pricing_version, 1);
    assert.equal(gwRes.pricing_basis, 'per_1m_tokens');
    assert.equal(gwRes.pricing_source, 'vendor_invoice_2026_12');
    assert.equal(gwRes.usage_units, 200);
    assert.equal(gwRes.usage_unit_type, 'tokens');

    // Verify usage log endpoint surfaces full lineage
    const usageRes = await fetch(`${baseUrl}/usage-logs`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(usageRes.status, 200);
    const usageJson: any = await usageRes.json();
    const recorded = usageJson.usage_logs.find((l: any) => l.request_id === gwRes.request_id);
    assert.ok(recorded, 'Usage log entry must exist');
    assert.equal(recorded.cost_snapshot_id, snapshotId);
    assert.equal(recorded.pricing_version, 1);
    assert.equal(recorded.usage_units, 200);
    assert.equal(recorded.usage_unit_type, 'tokens');

    // Verify model detail now includes snapshots & staff assignments
    const detailResAfter = await fetch(`${baseUrl}/models/${userModelId}`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(detailResAfter.status, 200);
    const detailAfter: any = await detailResAfter.json();
    assert.equal(detailAfter.cost_snapshots.length, 1);
    assert.equal(detailAfter.staff_assignments.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
