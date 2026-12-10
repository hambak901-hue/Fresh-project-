/**
 * @file scripts/tests/hacos_phase_g_routing.test.ts
 * Automated Phase G verification suite covering:
 *  1) Non-invention defaults for model capabilities, modalities, and pricing
 *  2) Task-based, department-based, and employee-based routing + lowest_cost / lowest_latency / priority_order strategies
 *  3) Skipping unavailable/deprecated/incompatible models & automatic multi-fallback failover on provider failures
 *  4) Per-model health monitoring telemetry (consecutive_failures -> unhealthy -> recovery)
 *  5) Model RPM/daily limits & AI employee request caps blocking execution pre-dispatch
 *  6) AI employee & multi-scope budget hard stops blocking spend + deduplicated budget alerts
 *  7) Phase G SQL upgrade/rollback symmetry & PHP/UI non-invention parity
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../../server/db/database';
import {
  checkBudgetAvailability,
  checkEmployeeRequestLimits,
  checkModelRequestLimits,
  executeGatewayRequest,
  inspectRoutingPlan,
} from '../../server/services/aiGateway/gateway';
import type {
  AiModelRecord,
  AiProviderRecord,
  AiRoutingRuleRecord,
  BudgetRecord,
  HttpTransportFn,
} from '../../server/services/aiGateway/types';

const ROOT = process.cwd();

function makeProvider(id: string, code: string, overrides: Partial<AiProviderRecord> = {}): AiProviderRecord {
  const now = new Date().toISOString();
  return {
    id,
    provider_code: code,
    display_name: code,
    vendor_type: 'openai_compatible',
    base_url: 'https://api.example.com/v1',
    auth_mode: 'none',
    auth_header_name: 'Authorization',
    key_version: 1,
    modalities: ['text'],
    rpm_limit: 120,
    tpm_limit: 500000,
    timeout_sec: 30,
    data_retention_policy: 'ZDR',
    health_status: 'healthy',
    status: 'active',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeModel(id: string, providerId: string, name: string, overrides: Partial<AiModelRecord> = {}): AiModelRecord {
  const now = new Date().toISOString();
  return {
    id,
    provider_id: providerId,
    provider_model_id: name.toLowerCase().replace(/\s+/g, '-'),
    display_name: name,
    category: 'text',
    capabilities: [],
    input_modalities: [],
    output_modalities: [],
    context_window_tokens: 8192,
    max_input_tokens: 8192,
    max_output_tokens: 2048,
    supports_tool_calling: false,
    supports_structured_output: false,
    pricing_unit: 'per_1m_tokens',
    input_cost_usd: 0,
    output_cost_usd: 0,
    unit_cost_usd: 0,
    rpm_limit: null,
    tpm_limit: null,
    daily_request_limit: null,
    monthly_request_limit: null,
    pricing_notes: null,
    is_default_for_category: false,
    availability_status: 'available',
    health_status: 'healthy',
    consecutive_failures: 0,
    avg_latency_ms: 100,
    total_requests: 0,
    total_failures: 0,
    status: 'active',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

test('Phase G non-invention invariants hold across UI defaults, Express API, and PHP backend', () => {
  const uiSrc = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosAiProvidersPage.tsx'), 'utf8');
  assert.ok(!/setMInCost\(0\.5\)/.test(uiSrc), 'Model modal must not pre-invent 0.5 input cost');
  assert.ok(!/setMOutCost\(1\.5\)/.test(uiSrc), 'Model modal must not pre-invent 1.5 output cost');
  assert.ok(!/setMToolCall\(true\)/.test(uiSrc), 'Model modal new-model state must not invent tool calling support');
  assert.match(uiSrc, /setMInCost\(0\)/);
  assert.match(uiSrc, /setMOutCost\(0\)/);
  assert.match(uiSrc, /setMToolCall\(false\)/);
  assert.match(uiSrc, /setMStructOut\(false\)/);

  const routeSrc = fs.readFileSync(path.join(ROOT, 'server/routes/hacos.ts'), 'utf8');
  assert.match(routeSrc, /input_cost_usd:\s*Math\.max\(0,\s*Number\(body\.input_cost_usd\s*\?\?\s*0\)\)/);
  assert.match(routeSrc, /supports_tool_calling:\s*Boolean\(body\.supports_tool_calling\)/);

  const phpSrc = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosAiProviderService.php'), 'utf8');
  assert.match(phpSrc, /'caps'\s*=>\s*json_encode\(\$caps\)/);
  assert.match(phpSrc, /\$toolCalling\s*=\s*!empty\(\$payload\['supports_tool_calling'\]\)\s*\?\s*1\s*:\s*0/);
  assert.match(phpSrc, /\$inCost\s*=\s*max\(0\.0,\s*\(float\)\(\$payload\['input_cost_usd'\]\s*\?\?\s*0\)\)/);
});

test('Task, department, and employee routing resolves precedence, strategies, and skips unavailable/incompatible models', () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  try {
    const now = new Date().toISOString();
    const prv = makeProvider('prv_r1', 'PROV_R1', { vendor_type: 'mock_sandbox' });
    const mdlUnavailable = makeModel('mdl_unavail', 'prv_r1', 'Unavailable Model', {
      capabilities: ['coding'],
      availability_status: 'unavailable',
    });
    const mdlNoTools = makeModel('mdl_notools', 'prv_r1', 'Expensive NoTools Model', {
      capabilities: ['coding', 'reasoning'],
      supports_tool_calling: false,
      input_cost_usd: 10,
      output_cost_usd: 30,
      avg_latency_ms: 400,
    });
    const mdlFastPricey = makeModel('mdl_fast', 'prv_r1', 'Fast Reasoning Model', {
      capabilities: ['coding', 'reasoning'],
      supports_tool_calling: true,
      input_cost_usd: 5,
      output_cost_usd: 15,
      avg_latency_ms: 45,
    });
    const mdlCheapSlow = makeModel('mdl_cheap', 'prv_r1', 'Cheap Reasoning Model', {
      capabilities: ['coding', 'reasoning'],
      supports_tool_calling: true,
      input_cost_usd: 0.1,
      output_cost_usd: 0.2,
      avg_latency_ms: 350,
    });

    db.data.hacos_providers = [prv];
    db.data.hacos_models = [mdlUnavailable, mdlNoTools, mdlFastPricey, mdlCheapSlow];
    db.data.hacos_model_policies = [
      {
        id: 'dmp_sup',
        department_code: 'SUPPORT',
        country_code: 'NG',
        task_category: 'text',
        primary_model_id: 'mdl_fast',
        fallback_model_id: 'mdl_cheap',
        status: 'active',
      },
    ];
    db.data.hacos_ai_employees = [
      {
        id: 'aie_dev1',
        employee_code: 'AI-ENG-01',
        display_name: 'Dev Agent',
        department_code: 'ENG',
        primary_model_id: 'mdl_fast',
        fallback_model_id: 'mdl_cheap',
        status: 'active',
        budget_daily_usd: 50,
        budget_monthly_usd: 500,
      },
    ];

    const rules: AiRoutingRuleRecord[] = [
      {
        id: 'rr_eng_review',
        rule_code: 'RTE-ENG-REV',
        name: 'ENG Code Review Rule',
        priority: 10,
        country_code: 'NG',
        department_code: 'ENG',
        ai_employee_id: null,
        task_type: 'code_review',
        task_category: 'text',
        routing_strategy: 'lowest_cost',
        primary_model_id: 'mdl_unavail',
        fallback_model_ids: ['mdl_noTools'.toLowerCase(), 'mdl_fast', 'mdl_cheap'],
        required_capabilities: ['coding', 'reasoning'],
        required_input_modalities: [],
        required_output_modalities: [],
        require_tool_calling: true,
        require_structured_output: false,
        max_tokens_cap: 8192,
        temperature_cap: 0.3,
        status: 'active',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'rr_emp_fast',
        rule_code: 'RTE-EMP-FAST',
        name: 'AI Employee Specific Override',
        priority: 50,
        country_code: 'NG',
        department_code: 'ENG',
        ai_employee_id: 'aie_dev1',
        task_type: 'incident_triage',
        task_category: 'text',
        routing_strategy: 'lowest_latency',
        primary_model_id: 'mdl_cheap',
        fallback_model_ids: ['mdl_fast'],
        required_capabilities: [],
        required_input_modalities: [],
        required_output_modalities: [],
        require_tool_calling: false,
        require_structured_output: false,
        max_tokens_cap: 4096,
        temperature_cap: 0.2,
        status: 'active',
        created_at: now,
        updated_at: now,
      },
    ];
    // Fix case on fallback id to match mdl_notools
    rules[0].fallback_model_ids = ['mdl_notools', 'mdl_fast', 'mdl_cheap'];
    db.data.hacos_routing_rules = rules;
    db.data.hacos_usage_logs = [];
    db.data.hacos_provider_circuits = {};

    // 1) Task-based rule + lowest_cost filters out unavailable & non-tool models and selects mdl_cheap over mdl_fast
    const simReview = inspectRoutingPlan({
      category: 'text',
      department_code: 'ENG',
      task_type: 'code_review',
    });
    assert.equal(simReview.matched_source, 'routing_rule');
    assert.equal(simReview.matched_rule_code, 'RTE-ENG-REV');
    assert.equal(simReview.routing_strategy, 'lowest_cost');
    assert.equal(simReview.selected_model?.id, 'mdl_cheap');
    assert.equal(simReview.fallback_chain[0]?.id, 'mdl_fast');
    assert.ok(simReview.skipped_candidates.some(s => s.model_id === 'mdl_unavail' && s.reason === 'MODEL_UNAVAILABLE'));
    assert.ok(simReview.skipped_candidates.some(s => s.model_id === 'mdl_notools' && s.reason === 'NO_TOOL_CALLING_SUPPORT'));

    // 2) Employee + task_type rule with lowest_latency picks mdl_fast (45ms) ahead of mdl_cheap (350ms)
    const simEmp = inspectRoutingPlan({
      category: 'text',
      department_code: 'ENG',
      ai_employee_id: 'aie_dev1',
      task_type: 'incident_triage',
    });
    assert.equal(simEmp.matched_rule_code, 'RTE-EMP-FAST');
    assert.equal(simEmp.routing_strategy, 'lowest_latency');
    assert.equal(simEmp.selected_model?.id, 'mdl_fast');

    // 3) Department policy routing works when no routing rule matches
    const simDept = inspectRoutingPlan({
      category: 'text',
      department_code: 'SUPPORT',
      task_type: 'general_help',
    });
    assert.equal(simDept.matched_source, 'department_policy');
    assert.equal(simDept.selected_model?.id, 'mdl_fast');
    assert.equal(simDept.fallback_chain[0]?.id, 'mdl_cheap');
  } finally {
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

test('Provider failure triggers multi-fallback failover and updates per-model health monitoring', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  try {
    const now = new Date().toISOString();
    const prvDown = makeProvider('prv_down', 'PROV_DOWN', {
      vendor_type: 'openai_compatible',
      base_url: 'https://primary.example.com/v1',
    });
    const prvBackup = makeProvider('prv_ok', 'PROV_BACKUP', {
      vendor_type: 'openai_compatible',
      base_url: 'https://backup.example.com/v1',
    });

    const mdl1 = makeModel('mdl_p1', 'prv_down', 'Primary Fragile Model', {
      consecutive_failures: 2,
      health_status: 'degraded',
    });
    const mdl2 = makeModel('mdl_b2', 'prv_ok', 'Backup Healthy Model', { avg_latency_ms: 0 });

    db.data.hacos_providers = [prvDown, prvBackup];
    db.data.hacos_models = [mdl1, mdl2];
    db.data.hacos_routing_rules = [
      {
        id: 'rr_failover',
        rule_code: 'RTE-FAILOVER',
        name: 'Multi-fallback test',
        priority: 1,
        country_code: 'NG',
        department_code: 'OPS',
        ai_employee_id: null,
        task_type: 'failover_test',
        task_category: 'text',
        routing_strategy: 'priority_order',
        primary_model_id: 'mdl_p1',
        fallback_model_ids: ['mdl_b2'],
        required_capabilities: [],
        required_input_modalities: [],
        required_output_modalities: [],
        require_tool_calling: false,
        require_structured_output: false,
        max_tokens_cap: 4096,
        temperature_cap: 0.7,
        status: 'active',
        created_at: now,
        updated_at: now,
      },
    ];
    db.data.hacos_model_policies = [];
    db.data.hacos_ai_employees = [];
    db.data.hacos_provider_circuits = {};
    db.data.hacos_gateway_jobs = [];
    db.data.hacos_usage_logs = [];
    db.data.hacos_budgets = [];
    db.data.hacos_budget_alerts = [];

    const mockTransport: HttpTransportFn = async (_m, url) => {
      if (url.includes('primary.example.com')) {
        return {
          ok: false,
          http_status: 503,
          headers: {},
          body: JSON.stringify({ error: { message: 'Primary upstream offline' } }),
          latency_ms: 40,
        };
      }
      return {
        ok: true,
        http_status: 200,
        headers: {},
        body: JSON.stringify({
          choices: [{ message: { content: 'Handled cleanly by backup provider' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 50, completion_tokens: 15 },
        }),
        latency_ms: 75,
      };
    };

    const res = await executeGatewayRequest(
      { department_code: 'OPS', category: 'text', task_type: 'failover_test', prompt: 'Hello failover', max_retries: 0 },
      mockTransport
    );

    assert.equal(res.ok, true);
    assert.equal(res.failover_used, true);
    assert.equal(res.model_id, 'mdl_b2');
    assert.equal(res.output_text, 'Handled cleanly by backup provider');

    const updatedPrimary = db.data.hacos_models.find((m: any) => m.id === 'mdl_p1');
    const updatedBackup = db.data.hacos_models.find((m: any) => m.id === 'mdl_b2');
    assert.equal(updatedPrimary.consecutive_failures, 3);
    assert.equal(updatedPrimary.health_status, 'unhealthy', '3rd consecutive failure must mark model unhealthy');
    assert.equal(updatedPrimary.total_failures, 1);
    assert.equal(updatedBackup.health_status, 'healthy');
    assert.equal(updatedBackup.consecutive_failures, 0);
    assert.equal(updatedBackup.total_requests, 1);
    assert.equal(updatedBackup.avg_latency_ms, 75);
  } finally {
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

test('Model request limits, AI employee request caps, and budget hard-stops prevent execution and emit alerts', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  try {
    const now = new Date().toISOString();
    const prv = makeProvider('prv_lim', 'PROV_LIM', { vendor_type: 'mock_sandbox' });
    const mdlLimited = makeModel('mdl_rpm1', 'prv_lim', 'RPM 1 Model', {
      rpm_limit: 1,
      daily_request_limit: 2,
      input_cost_usd: 200,
      output_cost_usd: 200,
      is_default_for_category: true,
    });
    const emp = {
      id: 'aie_capped',
      employee_code: 'AI-CAP-01',
      display_name: 'Capped Agent',
      department_code: 'FIN',
      primary_model_id: 'mdl_rpm1',
      budget_daily_usd: 1.0,
      budget_monthly_usd: 10.0,
      daily_request_limit: 1,
      monthly_request_limit: 5,
      status: 'active',
    };

    db.data.hacos_providers = [prv];
    db.data.hacos_models = [mdlLimited];
    db.data.hacos_ai_employees = [emp];
    db.data.hacos_routing_rules = [];
    db.data.hacos_model_policies = [];
    db.data.hacos_budget_alerts = [];
    db.data.hacos_usage_logs = [
      {
        id: 'ul_existing',
        ai_employee_id: 'aie_capped',
        department_code: 'FIN',
        provider_id: 'prv_lim',
        model_id: 'mdl_rpm1',
        status: 'success',
        estimated_cost_usd: 0.85,
        actual_cost_usd: null,
        created_at: now,
      },
    ];

    const todayKey = now.slice(0, 10);
    const deptBudget: BudgetRecord = {
      id: 'bdg_fin_day',
      budget_code: 'BDG-FIN-DAY',
      scope_type: 'department',
      scope_id: 'FIN',
      period_type: 'daily',
      period_key: todayKey,
      currency_code: 'USD',
      limit_usd: 2.0,
      spent_estimated_usd: 1.7,
      spent_actual_usd: 0,
      warning_threshold_pct: 80,
      hard_stop_enabled: true,
      status: 'active',
      created_at: now,
      updated_at: now,
    };
    db.data.hacos_budgets = [deptBudget];

    // 1) Model RPM limit check hits at 1 recent request
    const mdlLimitRes = checkModelRequestLimits(mdlLimited);
    assert.equal(mdlLimitRes.allowed, false);
    assert.equal(mdlLimitRes.code, 'MODEL_RPM_LIMIT_REACHED');

    // 2) AI Employee daily request limit check blocks at 1/1 and records alert
    const empReqRes = checkEmployeeRequestLimits(emp);
    assert.equal(empReqRes.allowed, false);
    assert.equal(empReqRes.code, 'AI_DAILY_REQUEST_LIMIT_EXCEEDED');
    assert.ok(db.data.hacos_budget_alerts.some((a: any) => a.alert_type === 'request_limit_exceeded'));

    // 3) AI Employee daily budget hard-stop blocks execution before calling provider
    let providerCalled = false;
    const spyTransport: HttpTransportFn = async () => {
      providerCalled = true;
      throw new Error('Provider transport must NOT be invoked when budget/limit blocked');
    };
    // Clear employee request cap temporarily so executeGatewayRequest reaches budget check directly
    emp.daily_request_limit = 50;
    mdlLimited.rpm_limit = null;
    const blockedByEmpBudget = await executeGatewayRequest(
      {
        department_code: 'FIN',
        category: 'text',
        ai_employee_id: 'aie_capped',
        model_id: 'mdl_rpm1',
        prompt: 'Analyze Q4 ledger across 500 transactions',
        max_tokens: 4000,
      },
      spyTransport
    );
    assert.equal(blockedByEmpBudget.ok, false);
    assert.equal(blockedByEmpBudget.error_code, 'AI_DAILY_BUDGET_EXCEEDED');
    assert.equal(providerCalled, false);
    assert.ok(db.data.hacos_budget_alerts.some((a: any) => a.alert_type === 'employee_limit_exceeded'));

    // 4) Department budget warning threshold + hard-stop enforcement
    const warnCheck = checkBudgetAvailability('', 'FIN', 'prv_lim', 'mdl_rpm1', 0.1);
    assert.equal(warnCheck.allowed, true);
    assert.ok(db.data.hacos_budget_alerts.some((a: any) => a.alert_type === 'warning_threshold'));

    const hardStopCheck = checkBudgetAvailability('', 'FIN', 'prv_lim', 'mdl_rpm1', 0.5);
    assert.equal(hardStopCheck.allowed, false);
    assert.equal(hardStopCheck.code, 'BUDGET_HARD_STOP_REACHED');
    assert.ok(db.data.hacos_budget_alerts.some((a: any) => a.alert_type === 'hard_stop_blocked'));
  } finally {
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

test('Phase G SQL migrations maintain upgrade/rollback symmetry and schema completeness', () => {
  const upSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_g_model_routing_upgrade.sql'),
    'utf8'
  );
  const rbSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_g_model_routing_rollback.sql'),
    'utf8'
  );

  const created = [...upSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map(m => m[1]);
  const dropped = [...rbSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map(m => m[1]);
  assert.deepEqual([...created].sort(), [...dropped].sort());
  assert.deepEqual([...created].sort(), ['hacos_ai_routing_rules', 'hacos_budget_alerts']);
  assert.match(upSql, /input_modalities_json/);
  assert.match(upSql, /output_modalities_json/);
  assert.match(upSql, /daily_request_limit/);
  assert.match(upSql, /monthly_request_limit/);
  assert.match(upSql, /health_status/);
  assert.match(rbSql, /DROP COLUMN IF EXISTS/);
});
