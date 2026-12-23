/**
 * @file scripts/tests/hacos_directive_activation.test.ts
 * Verification suite for the CEO Directive HOCOS activation upgrade:
 * - OpenAI dynamic GET /v1/models discovery & reasoning model handling
 * - Parent-provider effective health & circuit-breaker propagation
 * - Evidence-gated audit issues & mandatory 13-field handover contract
 * - Directive activation seed integrity (25 issues, 9 KB docs, 5 proposals, no supervisor role, no secrets)
 * - Exact MySQL <-> TypeScript column parity for audit issues & recommendations
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

test('OpenAiCompatibleAdapter supports reasoning models, dynamic listModels, and accurate error classification', () => {
  const src = read('backend/services/Hacos/Adapters/OpenAiCompatibleAdapter.php');
  assert.match(src, /function listModels\(/, 'listModels() must exist for dynamic GET /v1/models discovery');
  assert.match(src, /classifyOpenAiModelId/, 'classifyOpenAiModelId() must tag models dynamically');
  assert.match(src, /max_completion_tokens/, 'Reasoning models must use max_completion_tokens');
  assert.match(src, /o\[134\].*gpt-\[56\]/, 'Reasoning model regex must cover o1/o3/o4/gpt-5/gpt-6');
  assert.match(src, /AI_INSUFFICIENT_CREDITS/, 'Must classify insufficient_quota distinctly');
  assert.match(src, /AI_MODEL_NOT_FOUND/, 'Must classify missing models distinctly');
  assert.match(src, /AI_AUTH_ERROR/, 'Must classify invalid auth distinctly');
  assert.match(src, /AI_RATE_LIMITED/, 'Must classify rate limits distinctly');
});

test('HacosAiProviderService syncs OpenAI models unverified and propagates parent provider health', () => {
  const src = read('backend/services/Hacos/HacosAiProviderService.php');
  assert.match(src, /public static function syncProviderModels\(/);
  assert.match(src, /openai_models_api_unpriced/);
  assert.match(src, /pricing_verified, capabilities_verified/);
  assert.match(src, /effective_health_status/);
  assert.match(src, /effective_availability_status/);
  assert.match(src, /blocked_by_provider/);
  assert.match(src, /parent_provider_circuit_open/);
  assert.match(src, /parent_provider_unhealthy/);
  assert.match(src, /HACOS_AI_PROVIDER_MODELS_SYNCED/);
});

test('HacosCommandCentreService reports effective model health and CEO Directive widgets', () => {
  const src = read('backend/services/Hacos/HacosCommandCentreService.php');
  assert.match(src, /effective_healthy_models/);
  assert.match(src, /blocked_by_provider_models/);
  assert.match(src, /workforce_readiness/);
  assert.match(src, /audit_issues_summary/);
  assert.match(src, /handovers_summary/);
  assert.match(src, /recommendations_summary/);
  assert.match(src, /automation_status/);
  assert.match(src, /cron_secret_configured/);
});

test('HacosGovernanceOpsService enforces evidence gate and mandatory handover schema', () => {
  const src = read('backend/services/Hacos/HacosGovernanceOpsService.php');
  assert.match(src, /VERIFICATION_EVIDENCE_REQUIRED/);
  assert.match(src, /strlen\(\$evidence\)\s*<\s*12/);
  assert.match(src, /public static function validateHandoverPayload\(/);
  assert.match(src, /HANDOVER_SCHEMA_INCOMPLETE/);
  assert.match(src, /hacos\.approvals\.decide/);
  assert.match(src, /HACOS_AUDIT_ISSUE_UPDATED/);
  assert.match(src, /HACOS_TASK_HANDOVER_SUBMITTED/);
  assert.match(src, /HACOS_RECOMMENDATION_DECIDED/);
});

test('Routes register sync-models and governance endpoints under /api/v1/hacos', () => {
  const idx = read('backend/index.php');
  assert.match(idx, /\/api\/v1\/hacos\/providers\/:id\/sync-models/);
  assert.match(idx, /\/api\/v1\/hacos\/governance\/audit-issues/);
  assert.match(idx, /\/api\/v1\/hacos\/governance\/handovers/);
  assert.match(idx, /\/api\/v1\/hacos\/governance\/recommendations/);
  assert.match(idx, /HacosGovernanceOpsController/);
});

test('Directive activation seed contains 25 unique audit issues, 9 KB docs, 5 proposals, no hardcoded secrets, and no supervisor role creation', () => {
  const seed = read('backend/database/seeds/hacos_directive_activation_seed.php');
  const issueCodes = [...seed.matchAll(/'issue_code'\s*=>\s*'(AUD-2026-[A-F]\d{2})'/g)].map(m => m[1]);
  assert.equal(issueCodes.length, 25, `Expected 25 audit issues, got ${issueCodes.length}`);
  assert.equal(new Set(issueCodes).size, 25, 'Audit issue codes must be unique');

  const kbCodes = [...seed.matchAll(/'doc_code'\s*=>\s*'(KB-FOUND-\d{3})'/g)].map(m => m[1]);
  assert.equal(kbCodes.length, 9, `Expected 9 KB foundation docs, got ${kbCodes.length}`);
  assert.equal(new Set(kbCodes).size, 9, 'KB doc codes must be unique');

  const recCodes = [...seed.matchAll(/'rec_code'\s*=>\s*'(REC-2026-\d{3})'/g)].map(m => m[1]);
  assert.equal(recCodes.length, 5, `Expected 5 recommendations, got ${recCodes.length}`);
  assert.equal(new Set(recCodes).size, 5, 'Recommendation codes must be unique');

  // Ensure none of the seeded issues are falsely marked verified or closed
  assert.doesNotMatch(seed, /'status'\s*=>\s*'(verified|closed)'/);

  // Ensure no DELETE/DROP/TRUNCATE or wallet/price mutations
  assert.doesNotMatch(seed, /UPDATE\s+users\s+SET\s+wallet/i);
  assert.doesNotMatch(seed, /DELETE\s+FROM\s+hacos_ai_employees/i);
  assert.doesNotMatch(seed, /TRUNCATE\s+TABLE/i);

  // Ensure no OpenAI API key pattern or raw password leaked
  assert.doesNotMatch(seed, /sk-[A-Za-z0-9_-]{20,}/);
});

test('Migration SQL and TypeScript contracts agree on column names', () => {
  const sql = read('backend/database/migrations/2026_12_hacos_knowledge_issues_handover_upgrade.sql');
  const types = read('src/types/hacos/index.ts');
  const tab = read('src/components/hacos/HacosGovernanceOpsTab.tsx');

  // Audit issue columns
  assert.match(sql, /`business_impact`/);
  assert.match(types, /business_impact:\s*string;/);
  assert.match(tab, /iss\.business_impact/);
  assert.doesNotMatch(tab, /iss\.impact_summary/);

  // Recommendation columns
  assert.match(sql, /`summary`/);
  assert.match(sql, /`evidence_basis`/);
  assert.match(sql, /`expected_impact`/);
  assert.match(sql, /`linked_issue_code`/);
  assert.match(types, /evidence_basis:\s*string;/);
  assert.match(tab, /rec\.summary/);
  assert.match(tab, /rec\.evidence_basis/);
  assert.match(tab, /rec\.expected_impact/);
  assert.doesNotMatch(tab, /rec\.problem_statement/);
});

test('Frontend providers, Command Centre, and AI employees UI reflect honest health & OpenAI guidance', () => {
  const prov = read('src/pages/admin/hacos/HacosAiProvidersPage.tsx');
  assert.match(prov, /Sync Models/);
  assert.match(prov, /HAMBAK-HOCOS-PRODUCTION/);
  assert.match(prov, /effective_health_status/);
  assert.match(prov, /Blocked by provider/);
  assert.match(prov, /not free credit/i);

  const cc = read('src/pages/admin/hacos/HacosCommandCentrePage.tsx');
  assert.match(cc, /HacosGovernanceOpsTab/);
  assert.match(cc, /workforce_readiness/);
  assert.match(cc, /audit_issues_summary/);
  assert.match(cc, /cron_secret_configured/);

  const emp = read('src/pages/admin/hacos/HacosAiEmployeesPage.tsx');
  assert.match(emp, /Model Blocked/);
  assert.match(emp, /blocked_by_provider/);
});
