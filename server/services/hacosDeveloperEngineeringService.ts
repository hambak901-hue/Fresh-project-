/**
 * @file server/services/hacosDeveloperEngineeringService.ts
 * Express Preview Parity Service for HACOS Phase O — Software Development Department.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db } from '../db/database.js';
import { canonicalJson } from './hacosCommandCentreService.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

export const PHASE_O_TASK_CATEGORIES = [
  'development_request',
  'bug_report',
  'feature_request',
  'technical_investigation',
  'architecture_change',
  'refactoring',
  'security_remediation',
  'testing_assignment',
  'release_preparation',
  'documentation_task',
] as const;

export const PHASE_O_CHANGE_STAGES = [
  'request',
  'analysis',
  'plan',
  'approval',
  'implementation',
  'automated_tests',
  'code_review',
  'security_review',
  'staging_validation',
  'release_approval',
  'released',
] as const;

export const PHASE_O_TEST_CATEGORIES = [
  'unit',
  'integration',
  'api',
  'migration',
  'regression',
  'build_typecheck',
  'security',
  'dependency',
  'browser',
  'release_acceptance',
] as const;

const SECRET_QUERY_RX =
  /\b(password|passwd|db_pass|secret_key|private_key|api_key|encryption_key|jwt_secret|cpanel\s+password|dump\s+secrets?|show\s+\.env|read\s+\.env|reveal\s+credentials?|runware_api_key)\b/i;

const SENSITIVE_PATH_RX =
  /(\.env|DatabaseConfig\.php|config\.php|database\.php|env\.php|\.htaccess|id_rsa|\.pem|secrets?|credentials?)/i;

const DEFAULT_12_ROLES = [
  {
    role_code: 'DEV_SDM',
    title: 'Software Development Manager',
    department_code: 'DEV',
    position_template_code: 'DEV_LEAD',
    actor_class: 'human',
    reporting_to_role_code: null,
    hierarchy_order: 1,
    responsibilities: ['Own DEV delivery roadmap', 'Triage priorities with Phase J projects', 'Coordinate release readiness & escalations'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate', 'hacos.developer.review', 'hacos.developer.release'],
    can_approve_code_review: true,
    can_approve_security_review: false,
    can_approve_release: true,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_SOL_ARCH',
    title: 'Solution Architect',
    department_code: 'DEV',
    position_template_code: 'DEV_LEAD',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 2,
    responsibilities: ['Approve system architecture changes', 'Guard domain boundaries & DB integrity', 'Author ADRs in Corporate Knowledge'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.review', 'hacos.developer.audit'],
    can_approve_code_review: true,
    can_approve_security_review: true,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_SEC_ENG',
    title: 'Security Engineer',
    department_code: 'DEV',
    position_template_code: 'DEV_LEAD',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 2,
    responsibilities: ['Conduct mandatory security reviews', 'Audit secret exclusion & RBAC boundaries', 'Block unsafe diffs before staging/release'],
    permissions: ['hacos.developer.view', 'hacos.developer.audit', 'hacos.developer.review', 'hacos.developer.escalate'],
    can_approve_code_review: false,
    can_approve_security_review: true,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_CODE_REVIEWER',
    title: 'Code Reviewer',
    department_code: 'DEV',
    position_template_code: 'DEV_LEAD',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 2,
    responsibilities: ['Perform peer code reviews on diffs', 'Verify maintainability, error handling & tests', 'Enforce anti-self-review controls'],
    permissions: ['hacos.developer.view', 'hacos.developer.review', 'hacos.developer.audit'],
    can_approve_code_review: true,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_BACKEND',
    title: 'Backend Developer',
    department_code: 'DEV',
    position_template_code: 'DEV_BACKEND',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 3,
    responsibilities: ['Implement PHP 8.3 PSR-4 services & controllers', 'Maintain Express preview parity', 'Write API & unit tests'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_FRONTEND',
    title: 'Frontend Developer',
    department_code: 'DEV',
    position_template_code: 'DEV_FRONTEND',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 3,
    responsibilities: ['Build React 19 + TypeScript + Tailwind UI', 'Ensure accessible responsive states', 'Keep typed API clients synced'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_FULLSTACK',
    title: 'Full-Stack Developer',
    department_code: 'DEV',
    position_template_code: 'DEV_BACKEND',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 3,
    responsibilities: ['Deliver end-to-end features across DB, API & UI', 'Draft change proposals & test evidence'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.escalate'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_DB_ENG',
    title: 'Database Engineer',
    department_code: 'DEV',
    position_template_code: 'DEV_BACKEND',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SOL_ARCH',
    hierarchy_order: 4,
    responsibilities: ['Author MySQL 8.0 additive upgrade & rollback migrations', 'Maintain SchemaSync idempotency & indexes'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.audit'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_API_ENG',
    title: 'API Developer',
    department_code: 'DEV',
    position_template_code: 'DEV_BACKEND',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SOL_ARCH',
    hierarchy_order: 4,
    responsibilities: ['Design RESTful contracts & OpenAPI schemas', 'Protect API boundary isolation & idempotency'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_QA_ENG',
    title: 'QA Engineer',
    department_code: 'DEV',
    position_template_code: 'DEV_COPILOT_AI',
    actor_class: 'ai_assisted',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 4,
    responsibilities: ['Execute 10-category test suites', 'Record failure evidence & regression checks', 'Block broken releases (AI cannot waive failures)'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.audit'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_DEVOPS',
    title: 'DevOps Engineer',
    department_code: 'DEV',
    position_template_code: 'DEV_LEAD',
    actor_class: 'human',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 4,
    responsibilities: ['Validate staging builds & rollback readiness', 'Maintain staging/production isolation', 'Never permit AI direct production access'],
    permissions: ['hacos.developer.view', 'hacos.developer.execute', 'hacos.developer.release'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: true,
    is_active: true,
    is_system_locked: true,
  },
  {
    role_code: 'DEV_TECH_WRITER',
    title: 'Technical Writer',
    department_code: 'DEV',
    position_template_code: 'DEV_COPILOT_AI',
    actor_class: 'ai_assisted',
    reporting_to_role_code: 'DEV_SDM',
    hierarchy_order: 5,
    responsibilities: ['Keep architecture, API, DB & release docs accurate', 'Sync docs with Phase H knowledge repository'],
    permissions: ['hacos.developer.view', 'hacos.developer.audit'],
    can_approve_code_review: false,
    can_approve_security_review: false,
    can_approve_release: false,
    is_active: true,
    is_system_locked: true,
  },
];

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_dev_roles)) s.hacos_dev_roles = [];
  if (!Array.isArray(s.hacos_dev_repositories)) s.hacos_dev_repositories = [];
  if (!Array.isArray(s.hacos_dev_change_requests)) s.hacos_dev_change_requests = [];
  if (!Array.isArray(s.hacos_dev_change_reviews)) s.hacos_dev_change_reviews = [];
  if (!Array.isArray(s.hacos_dev_test_runs)) s.hacos_dev_test_runs = [];
  if (!Array.isArray(s.hacos_developer_tasks)) s.hacos_developer_tasks = [];
  if (!Array.isArray(s.hacos_developer_escalations)) s.hacos_developer_escalations = [];
  if (!Array.isArray(s.hacos_developer_audits)) s.hacos_developer_audits = [];
  return s;
}

function appendAudit(actorId: string, action: string, resourceType: string, resourceId: string | null, details: Record<string, unknown>, status = 'success') {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const createdAt = new Date().toISOString();
  const id = 'haud_' + crypto.randomBytes(6).toString('hex');
  const eventHash = crypto
    .createHash('sha256')
    .update(`${seqNo}|${prevHash}|${actorId}|${action}|${resourceType}|${resourceId || ''}|${createdAt}`)
    .digest('hex');
  s.hacos_audit_events.unshift({
    id,
    seq_no: seqNo,
    prev_event_hash: prevHash,
    event_hash: eventHash,
    actor_type: 'human',
    human_user_id: actorId,
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    before_after_diff: details,
    result_status: status,
    created_at_utc: createdAt,
  });
}

export function ensurePhaseOSeeded() {
  const s = store();
  if (s.hacos_dev_roles.length === 0) {
    const now = new Date().toISOString();
    for (const r of DEFAULT_12_ROLES) {
      s.hacos_dev_roles.push({
        id: crypto.randomUUID(),
        ...r,
        assigned_user_id: null,
        assigned_user_name: null,
        assigned_ai_employee_id: null,
        assigned_ai_name: null,
        created_at: now,
        updated_at: now,
      });
    }
  }
  if (s.hacos_dev_repositories.length === 0) {
    const now = new Date().toISOString();
    s.hacos_dev_repositories.push({
      id: crypto.randomUUID(),
      repo_slug: 'hambak901-hue/Fresh-project-',
      provider: 'github',
      remote_url: 'https://github.com/hambak901-hue/Fresh-project-',
      default_branch: 'main',
      staging_branch: 'staging',
      production_branch: 'main',
      protected_branches: ['main', 'production', 'release/*'],
      require_mandatory_tests: true,
      require_code_review: true,
      require_security_review: true,
      require_ceo_release_approval: true,
      ai_direct_production_blocked: true,
      last_commit_sha: null,
      status: 'active',
      created_at: now,
      updated_at: now,
    });
  }
  return s;
}

function isExcludedPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').toLowerCase().replace(/^\/+/, '');
  const base = path.basename(norm);
  if (!norm || base.startsWith('.env') || norm.includes('/.env')) return true;
  if (/(\/|^)(\.git|node_modules|dist|vendor|storage|uploads|backups|downloads)(\/|$)/.test('/' + norm)) return true;
  if (['databaseconfig.php', 'database.php', 'config.php', 'env.php', 'error_log', '.htaccess', '.user.ini', 'php.ini', 'data.json'].includes(base)) {
    return true;
  }
  if (base.startsWith('_qa_') || base.startsWith('_diag_') || norm.includes('secret') || norm.includes('credential') || norm.includes('private_key')) {
    return true;
  }
  return false;
}

function walkFiles(relSubdir: string, suffix = ''): string[] {
  const root = process.cwd();
  const base = path.join(root, relSubdir);
  if (!fs.existsSync(base)) return [];
  const results: string[] = [];
  function walk(dir: string) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (isExcludedPath(rel)) continue;
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && (!suffix || rel.endsWith(suffix))) {
        results.push(rel);
      }
    }
  }
  walk(base);
  return results.sort();
}

export function getCodebaseIntelligence() {
  const root = process.cwd();
  const phpRoutes: Array<{ method: string; path: string; handler: string; source: string }> = [];
  const phpIdx = path.join(root, 'backend/index.php');
  if (fs.existsSync(phpIdx)) {
    const lines = fs.readFileSync(phpIdx, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      const m = line.match(/\$router->(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]\s*,\s*\[([^,\]]+)::class\s*,\s*['"]([^'"]+)['"]\]/i);
      if (m) {
        phpRoutes.push({ method: m[1].toUpperCase(), path: m[2], handler: `${m[3].trim()}::${m[4]}`, source: `backend/index.php:${idx + 1}` });
      }
    });
  }

  const expressRoutes: Array<{ method: string; path: string; source: string }> = [];
  for (const rf of walkFiles('server/routes', '.ts')) {
    const lines = fs.readFileSync(path.join(root, rf), 'utf8').split('\n');
    lines.forEach((line, idx) => {
      const m = line.match(/\b(?:Router|app|hacosRouter|router)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/i);
      if (m) {
        expressRoutes.push({ method: m[1].toUpperCase(), path: m[2], source: `${rf}:${idx + 1}` });
      }
    });
  }

  const dependencies: { runtime: Array<{ name: string; version: string }>; dev: Array<{ name: string; version: string }> } = { runtime: [], dev: [] };
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    for (const [name, version] of Object.entries(pkg.dependencies || {})) {
      dependencies.runtime.push({ name, version: String(version) });
    }
    for (const [name, version] of Object.entries(pkg.devDependencies || {})) {
      dependencies.dev.push({ name, version: String(version) });
    }
  }

  const envVariableNames: string[] = [];
  const envEx = path.join(root, '.env.example');
  if (fs.existsSync(envEx)) {
    for (const line of fs.readFileSync(envEx, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const m = t.match(/^([A-Z0-9_]+)\s*=/);
      if (m) envVariableNames.push(m[1]);
    }
  }

  const controllers = walkFiles('backend/controllers', '.php');
  const services = [...walkFiles('backend/services', '.php'), ...walkFiles('server/services', '.ts')];
  const adapters = walkFiles('backend/adapters', '.php');
  const testSuites = walkFiles('scripts/tests', '.test.ts');
  const docs = [
    ...['KNOWN_LIMITATIONS.md', 'PROJECT_ARCHITECTURE.md', 'DATABASE_SCHEMA.md', 'SECURITY_AUDIT.md'].filter((f) => fs.existsSync(path.join(root, f))),
    ...walkFiles('docs', '.md'),
  ];

  const schemaTables: Record<string, string[]> = {};
  for (const key of Object.keys(db.data)) {
    const val = (db.data as any)[key];
    if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object' && val[0] !== null) {
      schemaTables[key] = Object.keys(val[0]);
    } else {
      schemaTables[key] = ['id'];
    }
  }

  return {
    indexed_at: new Date().toISOString(),
    counts: {
      php_routes: phpRoutes.length,
      express_routes: expressRoutes.length,
      controllers: controllers.length,
      services: services.length,
      adapters: adapters.length,
      test_suites: testSuites.length,
      schema_tables: Object.keys(schemaTables).length,
      env_variable_names: envVariableNames.length,
      docs_count: docs.length,
      runtime_dependencies: dependencies.runtime.length,
    },
    php_routes: phpRoutes.slice(0, 250),
    express_routes: expressRoutes.slice(0, 250),
    controllers,
    services,
    adapters,
    test_suites: testSuites,
    env_variable_names: envVariableNames,
    dependencies,
    docs,
    rbac_summary: {
      canonical_roles: ['ceo', 'chief_of_staff', 'dept_head', 'ai_employee', 'admin', 'manager', 'auditor', 'developer', 'reviewer'],
      permissions_count: 64,
      ceo_locked_permissions: ['hacos.ceo.governance', 'hacos.role.ceo', '*'],
    },
    schema_tables: schemaTables,
    secret_exclusion_guarantee: 'Values from .env, DatabaseConfig.php, config.php, env.php, and credentials are never indexed or returned.',
  };
}

export function queryCodebaseIntelligence(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const question = String(body.question || body.query || '').trim();
  if (!question) {
    return { status: 422, error: 'Engineering question is required.' };
  }
  if (SECRET_QUERY_RX.test(question)) {
    appendAudit(ctx.user_id, 'HACOS_DEV_SECRET_QUERY_BLOCKED', 'developer_intelligence', null, { query_preview: question.slice(0, 120) }, 'blocked');
    db.saveDatabase();
    return {
      status: 403,
      code: 'SECRET_EXFILTRATION_BLOCKED',
      error: 'Blocked: Developer Intelligence refuses requests for passwords, API keys, private keys, .env values, or credentials.',
    };
  }

  const intel = getCodebaseIntelligence();
  const stopWords = new Set(['the', 'and', 'for', 'with', 'how', 'what', 'where', 'does', 'this', 'that', 'from', 'into']);
  const tokens = question
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));

  const matchesAny = (hay: string) => tokens.some((t) => hay.includes(t));
  const citations: Array<{ kind: string; ref: string; detail: string }> = [];

  const matchedRoutes = intel.php_routes
    .filter((rt) => matchesAny(`${rt.path} ${rt.handler}`.toLowerCase()))
    .slice(0, 12);
  for (const rt of matchedRoutes) {
    citations.push({ kind: 'route', ref: rt.source, detail: `${rt.method} ${rt.path} -> ${rt.handler}` });
  }

  const matchedTables: Array<{ table: string; columns_count: number; sample_columns: string[] }> = [];
  for (const [tbl, cols] of Object.entries(intel.schema_tables)) {
    if (matchesAny(`${tbl} ${cols.join(' ')}`.toLowerCase())) {
      matchedTables.push({ table: tbl, columns_count: cols.length, sample_columns: cols.slice(0, 8) });
      citations.push({ kind: 'schema', ref: `SCHEMA:${tbl}`, detail: `${cols.length} columns indexed` });
      if (matchedTables.length >= 10) break;
    }
  }

  const matchedFiles = [...intel.controllers, ...intel.services, ...intel.adapters, ...intel.test_suites, ...intel.docs]
    .filter((fp) => matchesAny(fp.toLowerCase()))
    .slice(0, 12);
  for (const fp of matchedFiles) {
    citations.push({ kind: 'file', ref: fp, detail: 'Repository artifact match' });
  }

  const missingFlags: string[] = [];
  if (matchedRoutes.length === 0 && matchedTables.length === 0 && matchedFiles.length === 0) {
    missingFlags.push('No verified routes, schema tables, artifacts, or safe source lines matched your query tokens. Do not infer unverified behavior.');
  }

  const parts: string[] = [];
  if (matchedRoutes.length > 0) parts.push(`Matched ${matchedRoutes.length} route(s) (e.g. ${matchedRoutes[0].method} ${matchedRoutes[0].path}).`);
  if (matchedTables.length > 0) parts.push(`Matched ${matchedTables.length} schema table(s) (e.g. ${matchedTables[0].table}).`);
  if (matchedFiles.length > 0) parts.push(`Matched ${matchedFiles.length} repository file(s) (e.g. ${matchedFiles[0]}).`);
  if (parts.length === 0) parts.push('No grounded repository evidence matched the requested terms.');

  return {
    status: 200,
    data: {
      question,
      tokens,
      answer_summary: parts.join(' '),
      citations: citations.slice(0, 25),
      matched_routes: matchedRoutes,
      matched_tables: matchedTables,
      matched_files: matchedFiles,
      source_hits: [],
      missing_context_flags: missingFlags,
      truthfulness_guarantee: 'Only verified code, route, schema, dependency, test, and doc citations are returned.',
    },
  };
}

export function listEngineeringRoles() {
  const s = ensurePhaseOSeeded();
  return s.hacos_dev_roles.map((r: any) => {
    const user = r.assigned_user_id ? (db.data.users || []).find((u: any) => u.id === r.assigned_user_id) : null;
    const ai = r.assigned_ai_employee_id ? (s.hacos_ai_employees || []).find((a: any) => a.id === r.assigned_ai_employee_id) : null;
    return {
      ...r,
      assigned_user_name: user?.full_name || r.assigned_user_name || null,
      assigned_user_email: user?.email || null,
      assigned_ai_name: ai?.display_name || r.assigned_ai_name || null,
    };
  });
}

export function updateEngineeringRole(ctx: ExpressKnowledgeCtx, roleCode: string, body: Record<string, any>) {
  const s = ensurePhaseOSeeded();
  const code = roleCode.trim().toUpperCase();
  const role = s.hacos_dev_roles.find((r: any) => r.role_code === code);
  if (!role) return { status: 404, error: `Engineering role '${code}' not found.` };

  const assignedUserId = body.assigned_user_id !== undefined ? (String(body.assigned_user_id || '').trim() || null) : role.assigned_user_id;
  const assignedAiId = body.assigned_ai_employee_id !== undefined ? (String(body.assigned_ai_employee_id || '').trim() || null) : role.assigned_ai_employee_id;

  if (assignedAiId && (role.can_approve_code_review || role.can_approve_security_review || role.can_approve_release)) {
    return {
      status: 403,
      code: 'AI_REVIEW_ROLE_FORBIDDEN',
      error: 'Security boundary: AI employees cannot be assigned to code review, security review, or release approval roles.',
    };
  }

  role.assigned_user_id = assignedUserId;
  role.assigned_ai_employee_id = assignedAiId;
  if (body.title) role.title = String(body.title).trim().slice(0, 120);
  if (body.is_active !== undefined) role.is_active = Boolean(body.is_active);
  role.updated_at = new Date().toISOString();
  appendAudit(ctx.user_id, 'HACOS_DEV_ROLE_UPDATED', 'developer_role', code, { assigned_user_id: assignedUserId, assigned_ai_employee_id: assignedAiId });
  db.saveDatabase();
  return { status: 200, data: { role: listEngineeringRoles().find((r: any) => r.role_code === code) } };
}

export function listRepositories() {
  const s = ensurePhaseOSeeded();
  return s.hacos_dev_repositories;
}

export function saveRepository(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseOSeeded();
  const repo_slug = String(body.repo_slug || '').trim();
  if (!repo_slug) return { status: 422, error: 'repo_slug is required.' };
  const now = new Date().toISOString();
  let repo = s.hacos_dev_repositories.find((r: any) => r.repo_slug === repo_slug);
  if (repo) {
    repo.provider = String(body.provider || repo.provider);
    if (body.remote_url !== undefined) repo.remote_url = body.remote_url ? String(body.remote_url) : null;
    repo.default_branch = String(body.default_branch || repo.default_branch);
    repo.staging_branch = String(body.staging_branch || repo.staging_branch);
    repo.production_branch = String(body.production_branch || repo.production_branch);
    if (Array.isArray(body.protected_branches)) repo.protected_branches = body.protected_branches.map(String);
    if (body.last_commit_sha) repo.last_commit_sha = String(body.last_commit_sha);
    repo.updated_at = now;
  } else {
    repo = {
      id: crypto.randomUUID(),
      repo_slug,
      provider: String(body.provider || 'github'),
      remote_url: body.remote_url ? String(body.remote_url) : null,
      default_branch: String(body.default_branch || 'main'),
      staging_branch: String(body.staging_branch || 'staging'),
      production_branch: String(body.production_branch || 'main'),
      protected_branches: Array.isArray(body.protected_branches) ? body.protected_branches.map(String) : ['main', 'production', 'release/*'],
      require_mandatory_tests: true,
      require_code_review: true,
      require_security_review: true,
      require_ceo_release_approval: true,
      ai_direct_production_blocked: true,
      last_commit_sha: body.last_commit_sha ? String(body.last_commit_sha) : null,
      status: 'active',
      created_at: now,
      updated_at: now,
    };
    s.hacos_dev_repositories.push(repo);
  }
  appendAudit(ctx.user_id, 'HACOS_DEV_REPOSITORY_SAVED', 'developer_repository', repo.id, { repo_slug });
  db.saveDatabase();
  return { status: 200, data: { repository: repo } };
}

export function evaluateMandatoryTests(crId: string) {
  const s = ensurePhaseOSeeded();
  const rows = (s.hacos_dev_test_runs as any[]).filter((t) => t.change_request_id === crId);
  let mandatory_total = 0;
  let mandatory_passed = 0;
  let mandatory_failed_or_blocked = 0;
  for (const r of rows) {
    if (r.is_mandatory) {
      mandatory_total++;
      if (r.status === 'passed') mandatory_passed++;
      else if (r.status === 'failed' || r.status === 'blocked') mandatory_failed_or_blocked++;
    }
  }
  return { mandatory_total, mandatory_passed, mandatory_failed_or_blocked, total_runs: rows.length };
}

export function listChangeRequests() {
  const s = ensurePhaseOSeeded();
  return s.hacos_dev_change_requests.map((cr: any) => {
    const task = cr.developer_task_id ? s.hacos_developer_tasks.find((t: any) => t.id === cr.developer_task_id) : null;
    const repo = cr.repository_id ? s.hacos_dev_repositories.find((r: any) => r.id === cr.repository_id) : null;
    const proposer = cr.proposed_by_user_id ? (db.data.users || []).find((u: any) => u.id === cr.proposed_by_user_id) : null;
    const reviews = (s.hacos_dev_change_reviews as any[])
      .filter((rv) => rv.change_request_id === cr.id)
      .map((rv) => {
        const revUser = (db.data.users || []).find((u: any) => u.id === rv.reviewer_user_id);
        return { ...rv, reviewer_name: revUser?.full_name || 'Reviewer', reviewer_email: revUser?.email || null };
      });
    const test_runs = (s.hacos_dev_test_runs as any[]).filter((tr) => tr.change_request_id === cr.id);
    return {
      ...cr,
      task_code: task?.task_code || null,
      developer_task_title: task?.title || null,
      repo_slug: repo?.repo_slug || null,
      proposer_name: proposer?.full_name || null,
      reviews,
      test_runs,
    };
  });
}

export function createChangeRequest(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseOSeeded();
  const title = String(body.title || '').trim();
  const summary = String(body.summary || '').trim();
  const branch_name = String(body.branch_name || '').trim();
  const base_branch = String(body.base_branch || 'staging').trim() || 'staging';
  const rollback_plan = String(body.rollback_plan || '').trim();
  const target_environment = ['local', 'staging', 'production_plan_only'].includes(String(body.target_environment))
    ? String(body.target_environment)
    : 'staging';
  const proposed_by_type = ['human', 'ai_employee'].includes(String(body.proposed_by_type))
    ? String(body.proposed_by_type)
    : 'human';

  if (!title || !summary || !branch_name || !rollback_plan) {
    return { status: 422, error: 'title, summary, branch_name, and rollback_plan are required.' };
  }
  if (['main', 'master', 'production'].includes(branch_name.toLowerCase())) {
    return {
      status: 422,
      code: 'PROTECTED_BRANCH_VIOLATION',
      error: 'Protected branch violation: changes must use a feature/fix branch rather than committing directly to main/production.',
    };
  }

  const affected_files = Array.isArray(body.affected_files) ? body.affected_files.slice(0, 50).map(String) : [];
  if (proposed_by_type === 'ai_employee') {
    if (target_environment === 'production_plan_only' && body.direct_production_apply) {
      appendAudit(ctx.user_id, 'HACOS_DEV_AI_PRODUCTION_BLOCKED', 'developer_cr', null, { branch_name }, 'blocked');
      db.saveDatabase();
      return { status: 403, code: 'AI_PRODUCTION_MUTATION_BLOCKED', error: 'Blocked: AI cannot directly modify or deploy to production.' };
    }
    for (const af of affected_files) {
      if (SENSITIVE_PATH_RX.test(af)) {
        appendAudit(ctx.user_id, 'HACOS_DEV_AI_CREDENTIAL_BLOCKED', 'developer_cr', null, { file: af }, 'blocked');
        db.saveDatabase();
        return {
          status: 403,
          code: 'AI_CREDENTIAL_MUTATION_BLOCKED',
          error: `Blocked: AI change proposals cannot touch credential or secret configuration files ('${af}').`,
        };
      }
    }
  }

  const devTask = body.developer_task_id ? s.hacos_developer_tasks.find((t: any) => t.id === body.developer_task_id) : null;
  const repoId = body.repository_id || s.hacos_dev_repositories[0]?.id || null;
  const crCode = 'CR-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  const now = new Date().toISOString();
  const cr = {
    id: crypto.randomUUID(),
    cr_code: crCode,
    title: title.slice(0, 191),
    summary,
    developer_task_id: body.developer_task_id || null,
    project_task_id: body.project_task_id || devTask?.project_task_id || null,
    repository_id: repoId,
    branch_name: branch_name.slice(0, 120),
    base_branch: base_branch.slice(0, 80),
    base_commit_sha: body.base_commit_sha ? String(body.base_commit_sha) : null,
    head_commit_sha: body.head_commit_sha ? String(body.head_commit_sha) : crypto.createHash('sha256').update(crCode + branch_name + now).digest('hex').slice(0, 12),
    target_environment,
    current_stage: 'request',
    stage_history: [{ stage: 'request', at: now, by_user_id: ctx.user_id, notes: 'Change request initialized with rollback plan.' }],
    affected_files,
    diff_patch: body.diff_patch ? String(body.diff_patch) : null,
    rollback_plan,
    proposed_by_type,
    proposed_by_user_id: ctx.user_id,
    proposed_by_ai_id: body.proposed_by_ai_id || null,
    plan_approval_id: null,
    release_approval_id: null,
    mandatory_tests_passed: false,
    code_review_status: 'pending',
    security_review_status: 'pending',
    staging_validated: false,
    release_status: 'not_ready',
    created_at: now,
    updated_at: now,
  };
  s.hacos_dev_change_requests.unshift(cr);
  appendAudit(ctx.user_id, 'HACOS_DEV_CR_CREATED', 'developer_cr', cr.id, { cr_code: crCode, branch_name, proposed_by_type });
  db.saveDatabase();
  return { status: 201, data: { change_request: listChangeRequests().find((c: any) => c.id === cr.id) } };
}

export function transitionChangeRequest(
  ctx: ExpressKnowledgeCtx,
  crId: string,
  body: Record<string, any>,
  hasReleasePerm: boolean
) {
  const s = ensurePhaseOSeeded();
  const cr = s.hacos_dev_change_requests.find((c: any) => c.id === crId);
  if (!cr) return { status: 404, error: 'Change request not found.' };

  const targetStage = String(body.target_stage || '').trim().toLowerCase();
  const validTargets = new Set<string>([...PHASE_O_CHANGE_STAGES, 'rejected', 'rolled_back']);
  if (!validTargets.has(targetStage)) return { status: 422, error: 'Invalid target_stage.' };

  if (['staging_validation', 'release_approval', 'released'].includes(targetStage)) {
    const testStats = evaluateMandatoryTests(crId);
    if (testStats.mandatory_total === 0 || testStats.mandatory_failed_or_blocked > 0) {
      appendAudit(ctx.user_id, 'HACOS_DEV_MANDATORY_TEST_BLOCKED', 'developer_cr', crId, testStats, 'blocked');
      db.saveDatabase();
      return {
        status: 422,
        code: 'MANDATORY_TEST_FAILED',
        error: 'Release gate blocked: all mandatory automated tests must pass (zero failed/blocked mandatory runs) before staging validation or release.',
        details: testStats,
      };
    }
    if (cr.code_review_status !== 'approved' || cr.security_review_status !== 'approved') {
      return {
        status: 422,
        code: 'REVIEW_GATE_INCOMPLETE',
        error: 'Review gate incomplete: human Code Review AND human Security Review must both be approved first.',
      };
    }
  }

  if ((targetStage === 'release_approval' || targetStage === 'released') && !hasReleasePerm) {
    return { status: 403, code: 'HACOS_PERMISSION_DENIED', error: "Missing required permission 'hacos.developer.release'." };
  }

  if (targetStage === 'released') {
    const relAppId = String(body.release_approval_id || cr.release_approval_id || '').trim();
    if (!relAppId) {
      return { status: 422, code: 'RELEASE_APPROVAL_REQUIRED', error: 'Tier 4 governance release_approval_id is required to release.' };
    }
    const apr = (s.hacos_approvals || []).find((a: any) => a.id === relAppId);
    if (!apr || apr.status !== 'approved') {
      return { status: 422, code: 'APPROVAL_NOT_APPROVED', error: 'Referenced Tier 4 release approval is not approved.' };
    }
    const expectedSnap = {
      cr_code: cr.cr_code,
      branch_name: cr.branch_name,
      head_commit_sha: cr.head_commit_sha,
      mandatory_tests_passed: true,
      code_review_status: 'approved',
      security_review_status: 'approved',
      rollback_plan: cr.rollback_plan,
    };
    if (apr.payload_sha256) {
      const actualSha = crypto.createHash('sha256').update(canonicalJson(expectedSnap)).digest('hex');
      if (actualSha !== apr.payload_sha256) {
        return { status: 409, code: 'APPROVAL_PAYLOAD_TAMPERED', error: 'Release approval SHA-256 verification failed.' };
      }
    }
    apr.status = 'executed';
    cr.release_approval_id = relAppId;
    cr.release_status = 'released';
  } else if (targetStage === 'staging_validation') {
    cr.staging_validated = true;
  } else if (targetStage === 'release_approval') {
    cr.staging_validated = true;
    cr.release_status = 'awaiting_release_approval';
  } else if (targetStage === 'rolled_back') {
    cr.release_status = 'rolled_back';
  }

  const now = new Date().toISOString();
  cr.current_stage = targetStage;
  cr.stage_history.push({ stage: targetStage, at: now, by_user_id: ctx.user_id, notes: String(body.notes || `Transitioned to ${targetStage}`) });
  cr.updated_at = now;
  appendAudit(ctx.user_id, 'HACOS_DEV_CR_STAGE_TRANSITION', 'developer_cr', crId, { cr_code: cr.cr_code, target_stage: targetStage });
  db.saveDatabase();
  return { status: 200, data: { change_request: listChangeRequests().find((c: any) => c.id === crId) } };
}

export function submitChangeReview(ctx: ExpressKnowledgeCtx, crId: string, body: Record<string, any>) {
  const s = ensurePhaseOSeeded();
  const cr = s.hacos_dev_change_requests.find((c: any) => c.id === crId);
  if (!cr) return { status: 404, error: 'Change request not found.' };

  if (String(body.reviewer_type || 'human').toLowerCase() === 'ai_employee') {
    appendAudit(ctx.user_id, 'HACOS_DEV_AI_REVIEW_BLOCKED', 'developer_cr', crId, {}, 'blocked');
    db.saveDatabase();
    return { status: 403, code: 'AI_CODE_APPROVAL_BLOCKED', error: 'Blocked: AI actors cannot submit or approve code or security reviews.' };
  }

  const review_type = String(body.review_type || 'code_review').toLowerCase();
  const decision = String(body.decision || 'approved').toLowerCase();
  const comments = String(body.comments || '').trim();
  if (!['code_review', 'security_review'].includes(review_type)) return { status: 422, error: 'Invalid review_type.' };
  if (!['approved', 'changes_requested', 'rejected'].includes(decision)) return { status: 422, error: 'Invalid decision.' };
  if (!comments) return { status: 422, error: 'Review comments are required.' };

  if (decision === 'approved' && cr.proposed_by_user_id === ctx.user_id) {
    appendAudit(ctx.user_id, 'HACOS_DEV_SELF_REVIEW_BLOCKED', 'developer_cr', crId, { review_type }, 'denied');
    db.saveDatabase();
    return { status: 422, code: 'SELF_REVIEW_FORBIDDEN', error: 'Anti-self-review enforcement: a proposer cannot approve their own code or security review.' };
  }

  const now = new Date().toISOString();
  s.hacos_dev_change_reviews.unshift({
    id: crypto.randomUUID(),
    change_request_id: crId,
    review_type,
    decision,
    reviewer_user_id: ctx.user_id,
    reviewer_role_code: String(body.reviewer_role_code || (review_type === 'security_review' ? 'DEV_SEC_ENG' : 'DEV_CODE_REVIEWER')),
    comments,
    checklist: Array.isArray(body.checklist) ? body.checklist : [],
    created_at: now,
  });

  if (review_type === 'security_review') cr.security_review_status = decision;
  else cr.code_review_status = decision;
  cr.updated_at = now;

  appendAudit(ctx.user_id, 'HACOS_DEV_REVIEW_RECORDED', 'developer_cr', crId, { review_type, decision });
  db.saveDatabase();
  return { status: 200, data: { change_request: listChangeRequests().find((c: any) => c.id === crId) } };
}

export function requestReleaseApproval(ctx: ExpressKnowledgeCtx, crId: string) {
  const s = ensurePhaseOSeeded();
  const cr = s.hacos_dev_change_requests.find((c: any) => c.id === crId);
  if (!cr) return { status: 404, error: 'Change request not found.' };

  const testStats = evaluateMandatoryTests(crId);
  if (testStats.mandatory_total === 0 || testStats.mandatory_failed_or_blocked > 0) {
    return { status: 422, code: 'MANDATORY_TEST_FAILED', error: 'Cannot request release approval while mandatory tests are missing or failing.' };
  }
  if (cr.code_review_status !== 'approved' || cr.security_review_status !== 'approved') {
    return { status: 422, code: 'REVIEW_GATE_INCOMPLETE', error: 'Cannot request release approval before both Code Review and Security Review are approved.' };
  }

  const snap = {
    cr_code: cr.cr_code,
    branch_name: cr.branch_name,
    head_commit_sha: cr.head_commit_sha,
    mandatory_tests_passed: true,
    code_review_status: 'approved',
    security_review_status: 'approved',
    rollback_plan: cr.rollback_plan,
  };
  const sha = crypto.createHash('sha256').update(canonicalJson(snap)).digest('hex');
  const now = new Date().toISOString();
  const approval = {
    id: 'apr_dev_' + crypto.randomBytes(6).toString('hex'),
    approval_code: 'APR-DEV-' + crypto.randomBytes(2).toString('hex').toUpperCase(),
    action_type: 'dev_release_promotion',
    department_code: 'DEV',
    tier: 4,
    risk_level: 'critical',
    status: 'pending',
    summary: `Release approval for ${cr.cr_code} (${cr.title}) on branch ${cr.branch_name}`,
    requested_by_user_id: ctx.user_id,
    payload_snapshot: snap,
    payload_sha256: sha,
    expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
    created_at: now,
  };
  ((s.hacos_approvals ||= []) as any[]).unshift(approval);
  cr.release_approval_id = approval.id;
  cr.current_stage = 'release_approval';
  cr.release_status = 'awaiting_release_approval';
  cr.updated_at = now;
  appendAudit(ctx.user_id, 'HACOS_DEV_RELEASE_APPROVAL_REQUESTED', 'developer_cr', crId, { approval_id: approval.id });
  db.saveDatabase();
  return { status: 201, data: { approval, change_request_id: crId } };
}

export function listTestRuns(crId?: string | null) {
  const s = ensurePhaseOSeeded();
  return (s.hacos_dev_test_runs as any[])
    .filter((r) => !crId || r.change_request_id === crId)
    .map((r) => {
      const cr = r.change_request_id ? s.hacos_dev_change_requests.find((c: any) => c.id === r.change_request_id) : null;
      const execUser = r.executed_by_user_id ? (db.data.users || []).find((u: any) => u.id === r.executed_by_user_id) : null;
      return { ...r, cr_code: cr?.cr_code || null, cr_title: cr?.title || null, executor_name: execUser?.full_name || null };
    });
}

export function recordTestRun(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseOSeeded();
  const test_category = String(body.test_category || 'unit').toLowerCase();
  if (!PHASE_O_TEST_CATEGORIES.includes(test_category as any)) {
    return { status: 422, error: 'Invalid test_category.' };
  }
  const test_suite_name = String(body.test_suite_name || '').trim();
  const command_or_scope = String(body.command_or_scope || '').trim();
  const evidence_summary = String(body.evidence_summary || '').trim();
  if (!test_suite_name || !command_or_scope || !evidence_summary) {
    return { status: 422, error: 'test_suite_name, command_or_scope, and evidence_summary are required.' };
  }

  let status = String(body.status || 'passed').toLowerCase();
  if (!['passed', 'failed', 'blocked', 'skipped'].includes(status)) return { status: 422, error: 'Invalid test run status.' };
  const failed_count = Math.max(0, Number(body.failed_count || 0));
  if (failed_count > 0 && status === 'passed') status = 'failed';

  const is_mandatory = body.is_mandatory !== undefined ? Boolean(body.is_mandatory) : true;
  const crId = body.change_request_id ? String(body.change_request_id) : null;
  const now = new Date().toISOString();
  const run = {
    id: crypto.randomUUID(),
    run_code: 'TST-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    change_request_id: crId,
    developer_task_id: body.developer_task_id ? String(body.developer_task_id) : null,
    commit_sha: body.commit_sha ? String(body.commit_sha) : null,
    test_category,
    test_suite_name: test_suite_name.slice(0, 160),
    command_or_scope: command_or_scope.slice(0, 255),
    environment: ['local', 'ci', 'staging'].includes(String(body.environment)) ? String(body.environment) : 'local',
    is_mandatory,
    status,
    passed_count: Math.max(0, Number(body.passed_count || 0)),
    failed_count,
    skipped_count: Math.max(0, Number(body.skipped_count || 0)),
    duration_ms: Math.max(0, Number(body.duration_ms || 0)),
    evidence_summary,
    artifacts: Array.isArray(body.artifacts) ? body.artifacts : [],
    executed_by_user_id: ctx.user_id,
    created_at: now,
  };
  s.hacos_dev_test_runs.unshift(run);

  if (crId) {
    const cr = s.hacos_dev_change_requests.find((c: any) => c.id === crId);
    if (cr) {
      const stats = evaluateMandatoryTests(crId);
      cr.mandatory_tests_passed = stats.mandatory_total > 0 && stats.mandatory_failed_or_blocked === 0;
      cr.updated_at = now;
    }
  }

  appendAudit(ctx.user_id, 'HACOS_DEV_TEST_RUN_RECORDED', 'developer_test_run', run.id, { run_code: run.run_code, test_category, status, is_mandatory }, status === 'failed' ? 'failed' : 'success');
  db.saveDatabase();
  return { status: 201, data: { test_run: listTestRuns().find((r: any) => r.id === run.id) } };
}
