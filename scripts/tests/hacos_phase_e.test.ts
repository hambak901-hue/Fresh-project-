/**
 * @file scripts/tests/hacos_phase_e.test.ts
 * Automated Phase E verification suite covering:
 *  1) RBAC & permission helpers (Phase E permissions, read-only locks, deny overrides, CEO authority boundaries)
 *  2) Feature flag separation (Phase E active vs Phase F locked)
 *  3) Upgrade/Rollback SQL migration symmetry & non-destructive safety
 *  4) Backend PHP static security & architectural invariants
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  HACOS_PERMISSION_DEFINITIONS,
  SECTION_REQUIRED_PERMISSION,
  hasHacosPermission,
  hasAnyHacosAccess,
  formatFuturePhaseLabel,
} from '../../src/lib/hacos/permissions';

const ROOT = process.cwd();

test('HACOS Phase E permission definitions & section mappings are complete', () => {
  const defIds = new Set(HACOS_PERMISSION_DEFINITIONS.map(d => d.id));
  const expectedPhaseEPerms = [
    'hacos.org.manage',
    'hacos.employees.manage',
    'hacos.ai_employees.view',
    'hacos.ai_employees.manage',
    'hacos.providers.manage',
    'hacos.models.view',
    'hacos.models.manage',
    'hacos.tools.view',
    'hacos.tools.manage',
    'hacos.tools.execute',
    'hacos.approvals.view',
    'hacos.approvals.decide',
    'hacos.budgets.view',
    'hacos.budgets.manage',
    'hacos.usage.view',
  ];

  for (const p of expectedPhaseEPerms) {
    assert.ok(defIds.has(p), `Missing permission definition: ${p}`);
  }

  const expectedSections = [
    'overview',
    'organization',
    'identity',
    'ai_employees',
    'ai_providers',
    'ai_tools',
    'approvals',
    'budgets_usage',
    'settings',
    'audit_preview',
  ];

  for (const sec of expectedSections) {
    assert.ok(sec in SECTION_REQUIRED_PERMISSION, `Missing SECTION_REQUIRED_PERMISSION for ${sec}`);
  }
});

test('hasHacosPermission enforces read-only blocks, deny overrides, and CEO lock', () => {
  const readOnlyAuditor = {
    is_ceo: false,
    is_read_only: true,
    permissions: [
      'hacos.audit.read',
      'hacos.org.manage',
      'hacos.employees.manage',
      'hacos.ai_employees.manage',
      'hacos.providers.manage',
      'hacos.models.manage',
      'hacos.tools.manage',
      'hacos.tools.execute',
      'hacos.approvals.decide',
      'hacos.budgets.manage',
    ],
    denied_permissions: [],
  };

  // Read-only actor can view via audit implied views, never mutate
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.audit.read'), true);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.approvals.view'), true);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.budgets.view'), true);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.org.manage'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.employees.manage'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.ai_employees.manage'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.providers.manage'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.models.manage'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.tools.manage'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.tools.execute'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.approvals.decide'), false);
  assert.equal(hasHacosPermission(readOnlyAuditor, 'hacos.budgets.manage'), false);

  // Explicit deny overrides allow even if in permissions
  const deniedAdmin = {
    is_ceo: false,
    is_read_only: false,
    permissions: ['hacos.approvals.decide', 'hacos.ceo.governance'],
    denied_permissions: ['hacos.approvals.decide'],
  };
  assert.equal(hasHacosPermission(deniedAdmin, 'hacos.approvals.decide'), false);
  assert.equal(hasHacosPermission(deniedAdmin, 'hacos.ceo.governance'), false);
  assert.equal(hasHacosPermission(deniedAdmin, '*'), false);

  // Explicit deny beats CEO too
  const ceoWithDeny = {
    is_ceo: true,
    is_read_only: false,
    permissions: ['*'],
    denied_permissions: ['hacos.tools.execute'],
  };
  assert.equal(hasHacosPermission(ceoWithDeny, 'hacos.tools.execute'), false);
  assert.equal(hasHacosPermission(ceoWithDeny, 'hacos.approvals.decide'), true);

  assert.equal(hasAnyHacosAccess({ role: 'user', permissions: ['hacos.approvals.view'] }), true);
  assert.equal(hasAnyHacosAccess({ role: 'user', permissions: ['wallet'] }), false);
});

test('Phase E vs Phase F future phase metadata accurately separates active vs locked modules', () => {
  for (const k of ['ai_employee_runtime', 'ai_provider_gateway', 'model_registry', 'approval_workflows']) {
    const info = formatFuturePhaseLabel(k);
    assert.match(info.phase, /Phase E/i);
  }
  const infoKnowledge = formatFuturePhaseLabel('knowledge_rag');
  assert.match(infoKnowledge.phase, /Phase H/i);
  for (const k of ['task_orchestration', 'cron_worker']) {
    const info = formatFuturePhaseLabel(k);
    assert.match(info.phase, /Phase (I\/J|F)/i);
  }
});

test('Phase E upgrade and rollback SQL migrations have exact 16-table symmetry and preserve core tables', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_e_org_ai_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_e_org_ai_rollback.sql'),
    'utf8'
  );

  const createdTables = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map(m => m[1]);
  const droppedTables = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map(m => m[1]);

  assert.equal(createdTables.length, 16, `Expected 16 Phase E tables, found ${createdTables.length}`);
  assert.equal(droppedTables.length, 16, `Expected 16 rollback DROP TABLE statements, found ${droppedTables.length}`);

  assert.deepEqual([...createdTables].sort(), [...droppedTables].sort(), 'Upgrade and rollback table lists must match');

  // Ensure zero destructive drops on core or Phase C/D tables
  const protectedTables = ['users', 'wallets', 'wallet_transactions', 'hacos_departments', 'hacos_audit_events', 'hacos_ceo_appointments'];
  for (const pt of protectedTables) {
    assert.ok(!droppedTables.includes(pt), `Protected table ${pt} must NEVER be dropped in rollback`);
  }
});

test('Backend Phase E PHP services enforce encryption, SSRF, anti-self-approval, budgets, and Phase F lock invariants', () => {
  const encryptionPhp = fs.readFileSync(path.join(ROOT, 'backend/core/Encryption.php'), 'utf8');
  assert.match(encryptionPhp, /function encryptSecret/);
  assert.match(encryptionPhp, /function decryptSecret/);
  assert.match(encryptionPhp, /hash_hkdf/);
  assert.match(encryptionPhp, /aes-256-gcm/);

  const providerPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosAiProviderService.php'), 'utf8');
  assert.match(providerPhp, /Encryption::encryptSecret/);
  assert.match(providerPhp, /Encryption::decryptSecret/);
  assert.match(providerPhp, /assertSafeProviderUrl/);
  assert.match(providerPhp, /FILTER_FLAG_NO_PRIV_RANGE/);
  assert.match(providerPhp, /unset\([^)]*'api_key_encrypted'/);

  const approvalPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosApprovalService.php'), 'utf8');
  assert.match(approvalPhp, /HARD_BLOCKED_AI_ACTIONS/);
  assert.match(approvalPhp, /FOR UPDATE/);
  assert.match(approvalPhp, /SELF_APPROVAL_BLOCKED|cannot approve|ANTI_SELF_APPROVAL/i);
  assert.match(approvalPhp, /hash\('sha256'/);
  assert.match(approvalPhp, /payload_sha256/);

  const aiEmpPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosAiEmployeeService.php'), 'utf8');
  assert.match(aiEmpPhp, /FORBIDDEN_AI_PERMISSIONS/);
  assert.match(aiEmpPhp, /login_blocked\s*=\s*1/);
  assert.match(aiEmpPhp, /ALLOWED_TRANSITIONS/);

  const toolPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosToolRegistryService.php'), 'utf8');
  assert.match(toolPhp, /is_hard_blocked/);
  assert.match(toolPhp, /HARD_BLOCKED_TOOL/);

  const budgetPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosBudgetUsageService.php'), 'utf8');
  assert.match(budgetPhp, /checkBudgetAvailability/);
  assert.match(budgetPhp, /BUDGET_HARD_STOP_REACHED/);
  assert.match(budgetPhp, /reconcileActualUsageCost/);

  const flagsPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFeatureFlagService.php'), 'utf8');
  assert.match(flagsPhp, /PHASE_F_LOCKED_KEYS/);
  assert.match(flagsPhp, /knowledge_rag/);
  assert.match(flagsPhp, /task_orchestration/);
  assert.match(flagsPhp, /cron_worker/);

  const orgPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosOrgService.php'), 'utf8');
  assert.match(orgPhp, /assertNoPositionCycle/);
  assert.match(orgPhp, /assertNoManagerCycle/);
  assert.match(orgPhp, /withTransaction/);
});

test('No hardcoded compromised credentials or inline styles exist in Phase E UI/PHP files', () => {
  const filesToScan = [
    'src/pages/admin/hacos/HacosWorkspace.tsx',
    'src/pages/admin/hacos/HacosOverviewPage.tsx',
    'src/pages/admin/hacos/HacosOrganizationPage.tsx',
    'src/pages/admin/hacos/HacosAiEmployeesPage.tsx',
    'src/pages/admin/hacos/HacosAiProvidersPage.tsx',
    'src/pages/admin/hacos/HacosAiToolsPage.tsx',
    'src/pages/admin/hacos/HacosApprovalsPage.tsx',
    'src/pages/admin/hacos/HacosBudgetsUsagePage.tsx',
    'src/pages/admin/hacos/HacosCommercialPage.tsx',
    'src/pages/admin/hacos/HacosKnowledgeRepositoryPage.tsx',
    'src/pages/admin/hacos/HacosCommandCentrePage.tsx',
    'src/pages/admin/hacos/HacosSettingsPage.tsx',
  ];

  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/style=\{\{/.test(content), `Inline style found in ${rel}`);
    assert.ok(!/window\.(alert|open)\(/.test(content), `window.alert/open found in ${rel}`);
    assert.ok(!/sk-live-|AIzaSy|2h9PAQk/.test(content), `Sensitive token pattern found in ${rel}`);
  }
});
