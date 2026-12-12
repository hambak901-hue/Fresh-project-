/**
 * @file scripts/tests/hacos_phase_v_resilience.test.ts
 * Automated verification suite for HACOS Phase V — Performance, Reliability & Resilience.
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
import { executeWithResilienceGuard } from '../../server/services/hacosResilienceService';

const ROOT = process.cwd();

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

test('Phase V SQL symmetry, INFORMATION_SCHEMA indexes, zero duplicate core engines, PHP wiring & frontend hygiene', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_v_performance_resilience_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_v_performance_resilience_rollback.sql'),
    'utf8'
  );

  assert.doesNotMatch(upgradeSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  assert.doesNotMatch(upgradeSql, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS/i);

  const created = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const dropped = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(created.length, 2);
  assert.equal(dropped.length, 2);
  assert.deepEqual([...created].sort(), [...dropped].sort());

  const addedIndexes = [...upgradeSql.matchAll(/ADD INDEX\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
  const droppedIndexes = [...rollbackSql.matchAll(/DROP INDEX\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
  assert.equal(addedIndexes.length, 4);
  assert.equal(droppedIndexes.length, 4);
  assert.deepEqual([...addedIndexes].sort(), [...droppedIndexes].sort());
  assert.match(upgradeSql, /INFORMATION_SCHEMA\.STATISTICS/i);
  assert.match(rollbackSql, /INFORMATION_SCHEMA\.STATISTICS/i);

  for (const forbidden of ['users', 'wallets', 'wallet_ledger', 'transactions', 'hacos_approvals', 'hacos_audit_events']) {
    assert.ok(!created.includes(forbidden), `Forbidden duplicate core table: ${forbidden}`);
  }

  const svcPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosResilienceService.php'), 'utf8');
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosResilienceController.php'), 'utf8');
  assert.match(svcPhp, /namespace HambakTech\\Services\\Hacos;/);
  assert.match(ctrlPhp, /namespace HambakTech\\Controllers;/);

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseVResilienceSchema/);
  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseVResilienceSchema/);
  const flagsPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFeatureFlagService.php'), 'utf8');
  assert.match(flagsPhp, /'performance_resilience'/);
  assert.match(flagsPhp, /'task_orchestration'\s*=>\s*false/);
  assert.match(flagsPhp, /'cron_worker'\s*=>\s*false/);

  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /use HambakTech\\Controllers\\HacosResilienceController;/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/resilience\/overview/);
  assert.match(indexPhp, /\/api\/v1\/hacos\/resilience\/benchmarks/);

  const pageTsx = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosPerformanceResiliencePage.tsx'), 'utf8');
  assert.doesNotMatch(pageTsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML|animate-pulse/);
});

test('Phase V runtime circuit-breaker state transitions, backpressure load shedding & graceful degradation', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  try {
    const compKey = 'test_resilience_prov_gateway';
    // 1. Trigger consecutive failures >= failureThreshold (3) -> open circuit
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        () =>
          executeWithResilienceGuard(
            compKey,
            async () => {
              throw new Error('Upstream AI timeout');
            },
            { failureThreshold: 3, cooldownMs: 40, maxConcurrent: 5 }
          ),
        /Upstream AI timeout/
      );
    }

    // 2. Immediate subsequent call blocked cleanly by open circuit (503 CIRCUIT_BREAKER_OPEN)
    const openRes = await executeWithResilienceGuard(
      compKey,
      async () => 'should_not_run',
      { failureThreshold: 3, cooldownMs: 40, maxConcurrent: 5 }
    );
    assert.equal(openRes.ok, false);
    if (!openRes.ok) {
      assert.equal(openRes.status, 503);
      assert.equal(openRes.code, 'CIRCUIT_BREAKER_OPEN');
    }

    // 3. Wait past cooldownMs -> half_open -> succeeds -> closes circuit
    await new Promise((r) => setTimeout(r, 55));
    const recoverRes = await executeWithResilienceGuard(
      compKey,
      async () => 'recovered_ok',
      { failureThreshold: 3, cooldownMs: 40, maxConcurrent: 5 }
    );
    assert.equal(recoverRes.ok, true);
    if (recoverRes.ok) {
      assert.equal(recoverRes.data, 'recovered_ok');
    }
    assert.equal((db.data as any).hacos_provider_circuits[compKey]?.circuit_state, 'closed');

    // 4. Concurrency spike > maxConcurrent (20 parallel calls, cap 5) -> bounded execution + BACKPRESSURE_LOAD_SHED
    const spikeComp = 'test_backpressure_worker';
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () =>
        executeWithResilienceGuard(
          spikeComp,
          async () => {
            await new Promise((r) => setTimeout(r, 25));
            return 'done';
          },
          { maxConcurrent: 5, failureThreshold: 5 }
        )
      )
    );
    const okCount = outcomes.filter((o) => o.ok).length;
    const shedCount = outcomes.filter((o) => !o.ok && o.code === 'BACKPRESSURE_LOAD_SHED').length;
    assert.equal(okCount, 5);
    assert.equal(shedCount, 15);

    // 5. Graceful degradation shed_non_critical sheds nonCritical:true while allowing critical work
    (db.data as any).hacos_resilience_policies.graceful_degradation_mode = 'shed_non_critical';
    const nonCrit = await executeWithResilienceGuard(spikeComp, async () => 'bg', { nonCritical: true });
    assert.equal(nonCrit.ok, false);
    if (!nonCrit.ok) {
      assert.equal(nonCrit.code, 'GRACEFUL_DEGRADATION_SHED');
    }
    const crit = await executeWithResilienceGuard(spikeComp, async () => 'crit_ok', { nonCritical: false });
    assert.equal(crit.ok, true);
  } finally {
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

test('Express Phase V E2E: RBAC, dept isolation, circuit transitions, drills & measured latency benchmark persistence', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const ceo = { id: 'usr_pv_ceo', full_name: 'CEO Phase V', email: 'ceopv@test.local', role: 'superadmin', status: 'active', token_version: 1 };
    const financeMgr = {
      id: 'usr_pv_fin',
      full_name: 'Finance Manager',
      email: 'finpv@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      scoped_departments: ['FIN'],
    };
    const auditor = {
      id: 'usr_pv_aud',
      full_name: 'Resilience Auditor',
      email: 'audpv@test.local',
      role: 'support',
      is_read_only: true,
      status: 'active',
      token_version: 1,
    };

    if (!Array.isArray(db.data.users)) (db.data as any).users = [];
    (db.data.users as any[]).push(ceo, financeMgr, auditor);

    const s = db.data as any;
    s.hacos_feature_flags = {
      ...(s.hacos_feature_flags || {}),
      hacos_master_enabled: true,
      subsections: { ...(s.hacos_feature_flags?.subsections || {}), performance_resilience: true },
    };
    if (!Array.isArray(s.hacos_ai_providers) || s.hacos_ai_providers.length === 0) {
      s.hacos_ai_providers = [{ id: 'prov_pv_test', provider_code: 'GEMINI_MAIN', name: 'Gemini Primary', status: 'active' }];
    }
    const targetProvId = s.hacos_ai_providers[0].id;
    db.saveDatabase();

    const tokCeo = generateToken(ceo.id, ceo.role, ceo.token_version);
    const tokFin = generateToken(financeMgr.id, financeMgr.role, financeMgr.token_version);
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

    // 1. Unauth blocked
    assert.equal((await callApi(null, 'GET', '/resilience/overview')).status, 401);

    // 2. Read-only auditor: GET allowed, all mutations blocked (403)
    const audGet = await callApi(tokAud, 'GET', '/resilience/overview');
    assert.equal(audGet.status, 200);
    assert.equal((await callApi(tokAud, 'PUT', '/resilience/policies', { max_concurrent_jobs: 6 })).status, 403);
    assert.equal((await callApi(tokAud, 'POST', '/resilience/drills', { drill_type: 'circuit_breaker', target_component: 'gw' })).status, 403);
    assert.equal((await callApi(tokAud, 'POST', '/resilience/benchmarks', { workload_name: 'load_test' })).status, 403);
    assert.equal((await callApi(tokAud, 'POST', `/resilience/circuit-breakers/${targetProvId}/transition`, { target_state: 'open' })).status, 403);

    // 3. Department scope denial for FIN manager attempting TECH policy/drill
    const finCross = await callApi(tokFin, 'POST', '/resilience/drills', {
      drill_type: 'backpressure_shed',
      target_component: 'ai_provider_gateway',
      department_code: 'TECH',
    });
    assert.equal(finCross.status, 403);
    assert.equal(finCross.data.code, 'HACOS_DEPARTMENT_SCOPE_DENIED');

    // 4. CEO updates policies -> executes drill -> trips & recovers circuit breaker -> runs real HTTP spike & persists measured p50/p95/p99 benchmark
    const polUp = await callApi(tokCeo, 'PUT', '/resilience/policies', {
      max_concurrent_jobs: 8,
      failure_threshold: 4,
      cooldown_seconds: 25,
      backpressure_queue_limit: 150,
      graceful_degradation_mode: 'shed_non_critical',
      department_code: 'TECH',
    });
    assert.equal(polUp.status, 200);
    assert.equal(polUp.data.policies.max_concurrent_jobs, 8);
    assert.equal(polUp.data.policies.graceful_degradation_mode, 'shed_non_critical');

    const drillRes = await callApi(tokCeo, 'POST', '/resilience/drills', {
      drill_type: 'backpressure_shed',
      target_component: 'ai_provider_gateway',
      requests_total: 40,
      injected_fault_rate: 25,
      department_code: 'TECH',
    });
    assert.equal(drillRes.status, 201);
    assert.equal(drillRes.data.drill.recovered_cleanly, true);
    assert.equal(drillRes.data.drill.requests_shed, 32); // 40 - max_concurrent_jobs(8)

    const tripRes = await callApi(tokCeo, 'POST', `/resilience/circuit-breakers/${targetProvId}/transition`, {
      target_state: 'open',
      reason: 'Controlled Phase V chaos verification',
    });
    assert.equal(tripRes.status, 200);
    assert.equal(tripRes.data.circuit_breaker.circuit_state, 'open');

    const closeRes = await callApi(tokCeo, 'POST', `/resilience/circuit-breakers/${targetProvId}/transition`, {
      target_state: 'closed',
      reason: 'Recovered after verification',
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.circuit_breaker.circuit_state, 'closed');

    // Measure actual latencies across 20 parallel GET /resilience/overview calls & persist benchmark
    const spikeStart = performance.now();
    const latencies: number[] = [];
    const responses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const t0 = performance.now();
        const r = await callApi(tokCeo, 'GET', '/resilience/overview');
        latencies.push(performance.now() - t0);
        return r.status;
      })
    );
    const totalWallSec = Math.max(0.001, (performance.now() - spikeStart) / 1000);
    const sorted = [...latencies].sort((a, b) => a - b);
    const successCount = responses.filter((st) => st === 200).length;
    assert.equal(successCount, 20);

    const benchRes = await callApi(tokCeo, 'POST', '/resilience/benchmarks', {
      workload_name: 'resilience_overview_burst_20',
      department_code: 'TECH',
      concurrency: 20,
      total_requests: 20,
      success_count: successCount,
      shed_count: 0,
      p50_ms: percentile(sorted, 50),
      p95_ms: percentile(sorted, 95),
      p99_ms: percentile(sorted, 99),
      throughput_rps: Number((20 / totalWallSec).toFixed(2)),
      environment: 'local',
    });
    assert.equal(benchRes.status, 201);
    assert.ok(benchRes.data.benchmark.p95_ms >= benchRes.data.benchmark.p50_ms);
    assert.ok(benchRes.data.benchmark.throughput_rps > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
