/**
 * @file server/services/hacosWorkforceService.ts
 * Idempotent provisioning, org-chart enrichment, least-privilege tool execution,
 * specialist matching, and honest operational readiness reporting for the complete
 * 13-department HAMBAK TECH AI Workforce.
 *
 * Guarantees:
 * - Zero fake human employees or fake activity.
 * - Retains MR CRIS (aie_e00a6ce5f3687c / AIDEV / DEV) — NEVER creates a duplicate.
 * - Permanently enforces login_blocked = true for every AI employee.
 * - Strict least-privilege tool assignment (never assigns all tools to everyone).
 * - Hard-blocked tools can NEVER be assigned or executed.
 * - Preserves Compliance (COMP) independent direct escalation to CEO: Bakar Hambak.
 * - Reports live LLM text model availability honestly (never fakes readiness).
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import {
  CEO_LABEL,
  COS_AI_CODE,
  MR_CRIS_CODE,
  MR_CRIS_ID,
  WORKFORCE_DEPARTMENTS,
  WORKFORCE_ROLES,
  WORKFORCE_SAFE_TOOLS,
  type WorkforceRoleBlueprint,
} from './hacosWorkforceBlueprint.js';
import { retrieveKnowledge, type ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

const HARD_BLOCKED_TOOL_KEYS = new Set([
  'direct_wallet_mutation',
  'modify_system_credentials',
  'wallet_transfer',
  'refund_customer',
  'delete_database',
  'drop_table',
  'deploy_production',
  'expose_api_key',
]);

export function checkLiveTextModelAvailability(): { available: boolean; note: string; provider_code?: string; model_id?: string } {
  const models = ((db.data as any).hacos_models || []) as any[];
  const providers = ((db.data as any).hacos_providers || []) as any[];
  const hasEnvKey = Boolean(
    process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_AI_API_KEY ||
      process.env.OPENAI_API_KEY ||
      process.env.ANTHROPIC_API_KEY ||
      process.env.RUNWARE_API_KEY
  );

  const healthyTextModel = models.find((m) => {
    if (String(m.category || '').toLowerCase() !== 'text') return false;
    if (String(m.status || '').toLowerCase() !== 'active') return false;
    const prov = providers.find((p) => p.id === m.provider_id);
    if (!prov || String(prov.status || '').toLowerCase() !== 'active') return false;
    if (String(prov.vendor_type || '').toLowerCase() === 'mock') return false;
    return String(prov.health_status || '').toLowerCase() === 'healthy' && Boolean(prov.api_key_encrypted || prov.has_api_key);
  });

  if (healthyTextModel) {
    const prov = providers.find((p) => p.id === healthyTextModel.provider_id);
    return {
      available: true,
      note: `Live text model available via ${prov?.provider_code || 'provider'} (${healthyTextModel.display_name || healthyTextModel.provider_model_id}).`,
      provider_code: prov?.provider_code,
      model_id: healthyTextModel.id,
    };
  }

  if (!hasEnvKey && providers.length === 0) {
    return {
      available: false,
      note: 'No funded live AI text model provider is configured. Employees operate in honest deterministic mode using authorized read-only tools and published department knowledge.',
    };
  }

  return {
    available: false,
    note: 'Live AI text model is currently unavailable or unfunded (no healthy active non-mock text provider confirmed). Employees execute real read-only tools and department knowledge retrieval honestly without simulated LLM reasoning.',
  };
}

function ensureStoreArrays() {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_departments)) s.hacos_departments = [];
  if (!Array.isArray(s.hacos_positions)) s.hacos_positions = [];
  if (!Array.isArray(s.hacos_ai_employees)) s.hacos_ai_employees = [];
  if (!Array.isArray(s.hacos_ai_employee_permissions)) s.hacos_ai_employee_permissions = [];
  if (!Array.isArray(s.hacos_tools)) s.hacos_tools = [];
  if (!Array.isArray(s.hacos_ai_employee_tools)) s.hacos_ai_employee_tools = [];
  if (!Array.isArray(s.hacos_ai_tool_execution_logs)) s.hacos_ai_tool_execution_logs = [];
  if (!Array.isArray(s.hacos_ai_task_runs)) s.hacos_ai_task_runs = [];
  if (!Array.isArray(s.hacos_department_tasks)) s.hacos_department_tasks = [];
  return s;
}

export function isHardBlockedTool(toolKey: string): boolean {
  const k = String(toolKey || '').trim().toLowerCase();
  if (HARD_BLOCKED_TOOL_KEYS.has(k)) return true;
  return /wallet_mutation|modify_system_cred|drop_table|delete_database|deploy_prod|expose_api_key/.test(k);
}

/**
 * Idempotently provision/sync all 13 departments, safe tools, positions,
 * all 75 AI employees (preserving MR CRIS without duplication), reporting hierarchy,
 * least-privilege permissions, and least-privilege tool allowlists.
 */
export function provisionCompleteWorkforce(actorUserId = 'system_ceo') {
  const s = ensureStoreArrays();
  const now = new Date().toISOString();
  const llm = checkLiveTextModelAvailability();
  const readiness = llm.available ? 'operational' : 'tool_and_knowledge_ready_model_blocked';

  let positionsCreated = 0;
  let positionsReused = 0;
  let aiCreated = 0;
  let aiReused = 0;
  let toolsAssignedTotal = 0;

  // 1. Ensure all 13 departments exist without overwriting custom human head assignments
  for (const d of WORKFORCE_DEPARTMENTS) {
    const existingDept = s.hacos_departments.find(
      (x: any) => String(x.dept_code || '').toUpperCase() === d.dept_code
    );
    if (!existingDept) {
      s.hacos_departments.push({
        id: d.id,
        tenant_id: 'hambak_ng',
        country_code: 'NG',
        dept_code: d.dept_code,
        name: d.name,
        mission: d.mission,
        reporting_line: d.reporting_line,
        is_independent_oversight: d.is_independent_oversight,
        display_order: d.display_order,
        status: 'active',
        created_at: now,
        updated_at: now,
      });
    } else {
      if (!existingDept.mission) existingDept.mission = d.mission;
      if (d.dept_code === 'COMP') existingDept.is_independent_oversight = true;
    }
  }

  // 2. Ensure baseline safe + hard-blocked tools are registered in hacos_tools
  const toolByKey = new Map<string, any>();
  for (const t of WORKFORCE_SAFE_TOOLS) {
    let existing = s.hacos_tools.find((x: any) => String(x.tool_key || '').toLowerCase() === t.tool_key);
    if (!existing) {
      existing = { ...t, created_at: now, updated_at: now };
      s.hacos_tools.push(existing);
    } else if (t.is_hard_blocked) {
      // Never allow unlocking hard-blocked tools
      existing.is_hard_blocked = true;
      existing.status = 'disabled';
      existing.availability_status = 'disabled';
      existing.permitted_departments = [];
    } else {
      // Ensure permitted_departments covers the canonical departments for safe tools
      const merged = Array.from(new Set([...(existing.permitted_departments || []), ...t.permitted_departments]));
      existing.permitted_departments = merged;
    }
    toolByKey.set(t.tool_key, existing);
  }

  // 3. Ensure CEO apex position exists
  let ceoPos = s.hacos_positions.find((p: any) => p.position_code === 'POS-EXEC-CEO');
  if (!ceoPos) {
    ceoPos = {
      id: 'pos_ceo',
      tenant_id: 'hambak_ng',
      country_code: 'NG',
      position_code: 'POS-EXEC-CEO',
      department_code: 'EXEC',
      title: 'Chief Executive Officer (CEO)',
      level_rank: 1,
      reports_to_position_id: null,
      employment_type: 'human',
      description: 'Bakar Hambak — ultimate executive authority and final decision-maker.',
      is_head_position: true,
      status: 'active',
      created_at: now,
      updated_at: now,
    };
    s.hacos_positions.push(ceoPos);
    positionsCreated++;
  } else {
    positionsReused++;
  }

  // 4. First pass: upsert all 75 AI positions (without linking reports_to yet)
  const posIdByRoleCode = new Map<string, string>();
  for (const role of WORKFORCE_ROLES) {
    let pos = s.hacos_positions.find((p: any) => p.position_code === role.position_code);
    if (!pos) {
      pos = {
        id: `pos_${role.position_code.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        tenant_id: 'hambak_ng',
        country_code: 'NG',
        position_code: role.position_code,
        department_code: role.department_code,
        title: role.job_title,
        level_rank: role.level_rank,
        reports_to_position_id: null,
        employment_type: 'ai_employee',
        description: role.responsibilities.join('; '),
        is_head_position: role.is_department_head,
        status: 'active',
        created_at: now,
        updated_at: now,
      };
      s.hacos_positions.push(pos);
      positionsCreated++;
    } else {
      pos.department_code = role.department_code;
      pos.is_head_position = role.is_department_head;
      pos.level_rank = role.level_rank;
      pos.updated_at = now;
      positionsReused++;
    }
    posIdByRoleCode.set(role.employee_code, pos.id);
  }

  // 5. Link reports_to_position_id (strictly cycle-free: CEO -> CoS -> Heads -> Specialists; COMP Head -> CEO)
  for (const role of WORKFORCE_ROLES) {
    const pos = s.hacos_positions.find((p: any) => p.position_code === role.position_code);
    if (!pos) continue;
    if (role.reports_to_code === 'CEO') {
      pos.reports_to_position_id = ceoPos.id;
    } else {
      pos.reports_to_position_id = posIdByRoleCode.get(role.reports_to_code) || ceoPos.id;
    }
  }

  // 6. First pass: upsert all 75 AI employees, RETAINING MR CRIS verbatim without duplicating
  const empIdByCode = new Map<string, string>();
  let mrCrisRetained = false;

  for (const role of WORKFORCE_ROLES) {
    const isMrCris = role.employee_code === MR_CRIS_CODE;
    let existing = isMrCris
      ? s.hacos_ai_employees.find(
          (e: any) =>
            e.id === MR_CRIS_ID ||
            String(e.employee_code || '').toUpperCase() === MR_CRIS_CODE ||
            String(e.display_name || '').toUpperCase().includes('MR CRIS')
        )
      : s.hacos_ai_employees.find(
          (e: any) => String(e.employee_code || '').toUpperCase() === role.employee_code
        );

    const safeCeiling = role.permission_ceiling.filter(
      (p) => !['*', 'hacos.ceo.governance', 'wallet', 'withdrawals', 'staff', 'security'].includes(p)
    );
    const posId = posIdByRoleCode.get(role.employee_code) || null;
    const sysInstructions =
      `You are ${role.display_name} (${role.job_title}) in HAMBAK TECH & SERVICES department ${role.department_code}. ` +
      `Report to: ${role.reports_to_label}. Working Location: ${role.dashboard_label}. ` +
      `Responsibilities: ${role.responsibilities.join('; ')}. ` +
      `Hard Boundaries: Never login interactively, never self-approve restricted actions, never expose secrets/PII, never mutate wallets or deploy to production.`;

    if (!existing) {
      const id = role.preserve_existing_id || `aie_${role.employee_code.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      existing = {
        id,
        employee_code: role.employee_code,
        identity_registry_id: crypto.randomUUID(),
        display_name: role.display_name,
        job_title: role.job_title,
        tenant_id: 'hambak_ng',
        country_code: 'NG',
        department_code: role.department_code,
        position_id: posId,
        supervisor_user_id: null,
        reports_to_ai_employee_id: null,
        reports_to_label: role.reports_to_label,
        is_department_head: role.is_department_head,
        assigned_dashboard_label: role.dashboard_label,
        assigned_modules: role.assigned_modules,
        knowledge_domains: role.knowledge_domains,
        approval_boundaries: role.approval_boundaries,
        measurable_kpis: role.measurable_kpis,
        operational_readiness: readiness,
        provider_id: null,
        primary_model_id: llm.model_id || null,
        fallback_model_id: null,
        system_instructions: sysInstructions,
        responsibilities: role.responsibilities,
        data_access_scopes: role.data_access_scopes,
        permission_ceiling: safeCeiling,
        budget_daily_usd: role.budget_daily_usd,
        budget_monthly_usd: role.budget_monthly_usd,
        daily_request_limit: role.is_department_head ? 60 : 30,
        monthly_request_limit: role.is_department_head ? 1200 : 600,
        max_tokens_per_run: 6000,
        max_steps_per_run: 6,
        max_concurrent_tasks: 2,
        timeout_sec: 45,
        retry_limit: 1,
        schedule_cron: null,
        approval_required_risk_level: role.approval_required_risk_level,
        status: 'active',
        login_blocked: true,
        created_by_user_id: actorUserId,
        created_at: now,
        updated_at: now,
      };
      s.hacos_ai_employees.push(existing);
      aiCreated++;
      if (isMrCris) mrCrisRetained = true;
    } else {
      // Preserve ID, employee_code, run history, custom model bindings & credentials policy
      existing.position_id = posId;
      existing.department_code = role.department_code;
      existing.reports_to_label = role.reports_to_label;
      existing.is_department_head = role.is_department_head;
      existing.assigned_dashboard_label = role.dashboard_label;
      existing.assigned_modules = role.assigned_modules;
      existing.knowledge_domains = role.knowledge_domains;
      existing.approval_boundaries = role.approval_boundaries;
      existing.measurable_kpis = role.measurable_kpis;
      existing.operational_readiness = readiness;
      existing.login_blocked = true;
      if (!existing.responsibilities || existing.responsibilities.length === 0) {
        existing.responsibilities = role.responsibilities;
      }
      if (!existing.system_instructions) {
        existing.system_instructions = sysInstructions;
      }
      // Ensure safe read permissions stay within ceiling
      existing.permission_ceiling = Array.from(new Set([...(existing.permission_ceiling || []), ...safeCeiling]));
      // Do not rename MR CRIS if already named MR CRIS
      if (isMrCris) {
        existing.employee_code = MR_CRIS_CODE;
        if (!String(existing.display_name || '').toUpperCase().includes('MR CRIS')) {
          existing.display_name = 'MR CRIS';
        }
        if (String(existing.job_title || '').toUpperCase().includes('DEVELOVER') || !existing.job_title) {
          existing.job_title = role.job_title;
        }
        mrCrisRetained = true;
      }
      existing.updated_at = now;
      aiReused++;
    }
    empIdByCode.set(role.employee_code, existing.id);
  }

  // 7. Second pass: link reports_to_ai_employee_id for CEO -> CoS -> Dept Heads -> Specialists
  for (const role of WORKFORCE_ROLES) {
    const empId = empIdByCode.get(role.employee_code);
    const emp = s.hacos_ai_employees.find((e: any) => e.id === empId);
    if (!emp) continue;
    emp.reports_to_ai_employee_id =
      role.reports_to_code === 'CEO' ? null : empIdByCode.get(role.reports_to_code) || null;
  }

  // 8. Least-privilege permissions & tool allowlist assignments
  for (const role of WORKFORCE_ROLES) {
    const empId = empIdByCode.get(role.employee_code);
    if (!empId) continue;

    // Grant only safe baseline read permissions
    for (const permKey of role.permission_ceiling) {
      if (!['hacos.data.read', 'hacos.knowledge.read', 'hacos.overview.view', 'hacos.organization.view', 'hacos.developer.view'].includes(permKey)) {
        continue;
      }
      const existingPerm = s.hacos_ai_employee_permissions.find(
        (p: any) => p.ai_employee_id === empId && p.permission_key === permKey
      );
      if (!existingPerm) {
        s.hacos_ai_employee_permissions.push({
          id: crypto.randomUUID(),
          ai_employee_id: empId,
          permission_key: permKey,
          effect: 'allow',
          granted_by_user_id: actorUserId,
          status: 'active',
          created_at: now,
          updated_at: now,
        });
      }
    }

    // Assign ONLY the role's exact least-privilege tools (never hard-blocked, never all tools)
    const allowedSet = new Set(role.allowed_tools);
    for (const toolKey of role.allowed_tools) {
      if (isHardBlockedTool(toolKey)) continue;
      const tool = toolByKey.get(toolKey);
      if (!tool || tool.is_hard_blocked || tool.status !== 'active') continue;
      if (
        Array.isArray(tool.permitted_departments) &&
        tool.permitted_departments.length > 0 &&
        !tool.permitted_departments.includes(role.department_code)
      ) {
        continue;
      }
      const existingAssign = s.hacos_ai_employee_tools.find(
        (a: any) => a.ai_employee_id === empId && a.tool_id === tool.id
      );
      if (!existingAssign) {
        s.hacos_ai_employee_tools.push({
          id: crypto.randomUUID(),
          ai_employee_id: empId,
          tool_id: tool.id,
          tool_key: tool.tool_key,
          max_calls_per_run: 3,
          requires_approval_override: null,
          assigned_by_user_id: actorUserId,
          status: 'active',
          created_at: now,
          updated_at: now,
        });
        toolsAssignedTotal++;
      } else if (existingAssign.status !== 'revoked') {
        toolsAssignedTotal++;
      }
    }

    // Revoke any extra auto-seeded tools outside the blueprint? Never override manual admin revocations;
    // keep existing manual grants intact unless hard-blocked.
    for (const existingAssign of s.hacos_ai_employee_tools) {
      if (existingAssign.ai_employee_id === empId && isHardBlockedTool(existingAssign.tool_key)) {
        existingAssign.status = 'revoked';
      }
    }
    void allowedSet;
  }

  db.saveDatabase();

  const mrCrisRecord = s.hacos_ai_employees.find(
    (e: any) => e.id === MR_CRIS_ID || String(e.employee_code || '').toUpperCase() === MR_CRIS_CODE
  );

  const summary = {
    departments_total: WORKFORCE_DEPARTMENTS.length,
    positions_created: positionsCreated,
    positions_reused: positionsReused,
    positions_count: s.hacos_positions.length,
    ai_created: aiCreated,
    ai_updated_or_reused: aiReused,
    mr_cris_retained: mrCrisRetained,
    mr_cris_id: mrCrisRecord?.id || MR_CRIS_ID,
    total_ai_employees: s.hacos_ai_employees.length,
    department_heads_count: s.hacos_ai_employees.filter((e: any) => Boolean(e.is_department_head)).length,
    tools_assigned_total: toolsAssignedTotal,
    live_text_model_available: llm.available,
    live_text_model_note: llm.note,
  };

  return {
    success: true,
    message: `Complete AI Workforce synced: ${summary.total_ai_employees} AI employees across ${summary.departments_total} departments (${summary.ai_created} created, ${summary.ai_updated_or_reused} reused/updated).`,
    summary,
  };
}

/**
 * Return honest workforce status summary across all 13 departments.
 */
export function getWorkforceStatus() {
  const s = ensureStoreArrays();
  const llm = checkLiveTextModelAvailability();
  const aiEmps = s.hacos_ai_employees as any[];
  const mrCrisMatches = aiEmps.filter(
    (e) =>
      e.id === MR_CRIS_ID ||
      String(e.employee_code || '').toUpperCase() === MR_CRIS_CODE ||
      String(e.display_name || '').toUpperCase().includes('MR CRIS')
  );

  const deptCoverage = WORKFORCE_DEPARTMENTS.map((d) => {
    const deptAis = aiEmps.filter(
      (e) => String(e.department_code || '').toUpperCase() === d.dept_code && e.status !== 'archived'
    );
    const hasHead = deptAis.some((e) => Boolean(e.is_department_head));
    const activeCount = deptAis.filter((e) => e.status === 'active').length;
    return {
      dept_code: d.dept_code,
      name: d.name,
      ai_count: deptAis.length,
      active_ai_count: activeCount,
      has_ai_head: hasHead,
      is_independent_oversight: d.is_independent_oversight,
      readiness:
        deptAis.length === 0
          ? 'not_provisioned'
          : llm.available
          ? 'operational'
          : 'tool_and_knowledge_ready_model_blocked',
    };
  });

  return {
    success: true,
    departments_count: deptCoverage.length,
    positions_count: (s.hacos_positions as any[]).length,
    ai_employees_count: aiEmps.length,
    active_ai_employees_count: aiEmps.filter((e) => e.status === 'active').length,
    department_heads_count: aiEmps.filter((e) => Boolean(e.is_department_head)).length,
    mr_cris_retained: mrCrisMatches.length === 1,
    mr_cris_duplicate_count: Math.max(0, mrCrisMatches.length - 1),
    live_text_model_available: llm.available,
    live_text_model_note: llm.note,
    department_coverage: deptCoverage,
  };
}

/**
 * Build complete scoped Org Chart response with CEO (Bakar Hambak), AI Chief of Staff,
 * all 13 departments, human staff separated, AI department head + specialists,
 * and Compliance independent CEO escalation highlighted.
 */
export function buildOrgChartResponse() {
  const s = ensureStoreArrays();
  const llm = checkLiveTextModelAvailability();
  const users = (s.users || []) as any[];
  const ceos = users
    .filter((u) => String(u.role || '').toLowerCase() === 'superadmin' && u.status === 'active')
    .map((u) => ({
      id: `ceo_${u.id}`,
      user_id: u.id,
      title: 'Chief Executive Officer (CEO)',
      country_code: 'NG',
      full_name: u.full_name || 'Bakar Hambak',
      email: u.email || 'ceo@hambaktech.com.ng',
    }));

  if (ceos.length === 0) {
    ceos.push({
      id: 'ceo_bakar_hambak',
      user_id: 'ceo_primary',
      title: 'Chief Executive Officer (CEO)',
      country_code: 'NG',
      full_name: 'Bakar Hambak',
      email: 'admin@hambaktech.com.ng',
    });
  }

  const aiEmps = (s.hacos_ai_employees || []).filter((e: any) => e.status !== 'archived');
  const assigns = (s.hacos_ai_employee_tools || []).filter((a: any) => a.status === 'active');
  const toolsByEmp = new Map<string, string[]>();
  for (const a of assigns) {
    const arr = toolsByEmp.get(a.ai_employee_id) || [];
    if (!arr.includes(a.tool_key)) arr.push(a.tool_key);
    toolsByEmp.set(a.ai_employee_id, arr);
  }

  const mapAi = (a: any) => ({
    id: a.id,
    employee_code: a.employee_code,
    display_name: a.display_name,
    job_title: a.job_title,
    status: a.status,
    position_id: a.position_id || null,
    reports_to_ai_employee_id: a.reports_to_ai_employee_id || null,
    reports_to_label: a.reports_to_label || null,
    is_department_head: Boolean(a.is_department_head),
    assigned_dashboard_label: a.assigned_dashboard_label || null,
    assigned_modules: Array.isArray(a.assigned_modules) ? a.assigned_modules : [],
    knowledge_domains: Array.isArray(a.knowledge_domains) ? a.knowledge_domains : [],
    assigned_tools: toolsByEmp.get(a.id) || [],
    operational_readiness: a.operational_readiness || (llm.available ? 'operational' : 'tool_and_knowledge_ready_model_blocked'),
    login_blocked: true,
  });

  const aiChiefsOfStaff = aiEmps
    .filter((e: any) => String(e.employee_code || '').toUpperCase() === COS_AI_CODE)
    .map(mapAi);

  const humans = (s.hacos_human_employees || []).filter((h: any) => h.employment_status !== 'archived');

  const departments = WORKFORCE_DEPARTMENTS.map((bp) => {
    const stored = (s.hacos_departments || []).find(
      (d: any) => String(d.dept_code || '').toUpperCase() === bp.dept_code
    );
    const deptHumans = humans.filter((h: any) => String(h.department_code || '').toUpperCase() === bp.dept_code);
    const deptAis = aiEmps
      .filter((a: any) => String(a.department_code || '').toUpperCase() === bp.dept_code)
      .map(mapAi)
      .sort((a: any, b: any) => Number(b.is_department_head) - Number(a.is_department_head) || a.display_name.localeCompare(b.display_name));
    const aiHead = deptAis.find((a: any) => a.is_department_head) || null;

    return {
      id: stored?.id || bp.id,
      dept_code: bp.dept_code,
      name: stored?.name || bp.name,
      reporting_line: stored?.reporting_line || bp.reporting_line,
      status: stored?.status || 'active',
      is_independent_oversight: Boolean(stored?.is_independent_oversight ?? bp.is_independent_oversight),
      head_name: stored?.head_name || (aiHead ? `${aiHead.display_name} (${aiHead.employee_code}, AI)` : null),
      ai_head: aiHead,
      human_employees: deptHumans,
      ai_employees: deptAis,
    };
  });

  const mrCrisMatches = aiEmps.filter(
    (e: any) =>
      e.id === MR_CRIS_ID ||
      String(e.employee_code || '').toUpperCase() === MR_CRIS_CODE
  );

  return {
    success: true,
    ceos,
    chiefs_of_staff: [],
    ai_chiefs_of_staff: aiChiefsOfStaff,
    workforce_summary: {
      departments_count: departments.length,
      positions_count: (s.hacos_positions || []).length,
      human_employees_count: humans.length,
      ai_employees_count: aiEmps.length,
      active_ai_employees_count: aiEmps.filter((a: any) => a.status === 'active').length,
      department_heads_count: aiEmps.filter((a: any) => Boolean(a.is_department_head)).length,
      mr_cris_retained: mrCrisMatches.length === 1,
      live_text_model_available: llm.available,
      live_text_model_note: llm.note,
    },
    departments,
  };
}

/**
 * Find the best matching active AI employee in a department for a delegated task.
 * Prefers specialist keyword match, falls back to AI Department Head, then any active agent.
 */
export function selectBestSpecialistForTask(deptCode: string, taskText: string): any | null {
  const s = ensureStoreArrays();
  const dc = deptCode.toUpperCase();
  const activeInDept = (s.hacos_ai_employees || []).filter(
    (e: any) => String(e.department_code || '').toUpperCase() === dc && e.status === 'active'
  );
  if (activeInDept.length === 0) return null;

  const lower = taskText.toLowerCase();
  let best: any = null;
  let bestScore = 0;

  for (const emp of activeInDept) {
    const bp = WORKFORCE_ROLES.find((r) => r.employee_code === emp.employee_code);
    let score = 0;
    if (bp) {
      for (const kw of bp.keywords) {
        if (lower.includes(kw.toLowerCase())) {
          score += kw.includes(' ') ? 3 : 2;
        }
      }
      // Slightly prefer specialists over head when task matches specialist domain
      if (!bp.is_department_head && score > 0) score += 0.5;
    }
    const titleWords = String(emp.job_title || '').toLowerCase().split(/\W+/).filter((w) => w.length > 3);
    for (const tw of titleWords) {
      if (lower.includes(tw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = emp;
    }
  }

  if (best) return best;
  return activeInDept.find((e: any) => Boolean(e.is_department_head)) || activeInDept[0];
}

/**
 * Execute a strictly safe, read-only, audit-logged tool for an active AI employee.
 */
export function executeSafeToolForAiEmployee(
  aiEmp: any,
  toolKey: string,
  topic: string,
  ctx: ExpressKnowledgeCtx,
  runId?: string
): { ok: boolean; status: string; tool_key: string; error_code?: string; message?: string; output?: Record<string, any> } {
  const s = ensureStoreArrays();
  const start = Date.now();
  const cleanKey = String(toolKey || '').trim().toLowerCase();
  const deptCode = String(aiEmp.department_code || 'EXEC').toUpperCase();
  const reqId = `tool_${crypto.randomUUID().slice(0, 12)}`;

  const logResult = (status: string, output: any, errCode?: string, errMsg?: string) => {
    s.hacos_ai_tool_execution_logs.unshift({
      id: crypto.randomUUID(),
      request_id: reqId,
      run_id: runId || null,
      ai_employee_id: aiEmp.id,
      ai_employee_name: aiEmp.display_name,
      employee_code: aiEmp.employee_code,
      tool_key: cleanKey,
      department_code: deptCode,
      approval_id: null,
      result_status: status,
      error_code: errCode || null,
      error_message: errMsg || null,
      output_summary: output || null,
      duration_ms: Math.max(1, Date.now() - start),
      executed_at: new Date().toISOString(),
    });
    if (s.hacos_ai_tool_execution_logs.length > 500) {
      s.hacos_ai_tool_execution_logs.length = 500;
    }
  };

  if (isHardBlockedTool(cleanKey)) {
    logResult('blocked', null, 'HARD_BLOCKED_TOOL', 'Restricted action hard-blocked for AI employees.');
    db.saveDatabase();
    return {
      ok: false,
      status: 'blocked',
      tool_key: cleanKey,
      error_code: 'HARD_BLOCKED_TOOL',
      message: `Tool '${cleanKey}' is hard-blocked by HACOS security policy.`,
    };
  }

  if (aiEmp.status !== 'active') {
    logResult('denied', null, 'AI_NOT_ACTIVE', 'AI Employee is not active.');
    db.saveDatabase();
    return { ok: false, status: 'denied', tool_key: cleanKey, error_code: 'AI_NOT_ACTIVE', message: 'AI Employee must be active.' };
  }

  const tool = (s.hacos_tools || []).find((t: any) => String(t.tool_key || '').toLowerCase() === cleanKey);
  if (!tool || tool.status !== 'active' || tool.is_hard_blocked) {
    logResult('denied', null, 'TOOL_UNAVAILABLE', 'Tool not active or not registered.');
    db.saveDatabase();
    return { ok: false, status: 'denied', tool_key: cleanKey, error_code: 'TOOL_UNAVAILABLE', message: `Tool '${cleanKey}' is unavailable.` };
  }

  if (
    Array.isArray(tool.permitted_departments) &&
    tool.permitted_departments.length > 0 &&
    !tool.permitted_departments.includes(deptCode)
  ) {
    logResult('denied', null, 'TOOL_DEPARTMENT_FORBIDDEN', `Not permitted in ${deptCode}.`);
    db.saveDatabase();
    return {
      ok: false,
      status: 'denied',
      tool_key: cleanKey,
      error_code: 'TOOL_DEPARTMENT_FORBIDDEN',
      message: `Tool '${cleanKey}' is not allowed in department '${deptCode}'.`,
    };
  }

  const assign = (s.hacos_ai_employee_tools || []).find(
    (a: any) => a.ai_employee_id === aiEmp.id && a.tool_key === cleanKey && a.status === 'active'
  );
  if (!assign) {
    logResult('denied', null, 'TOOL_NOT_ASSIGNED', 'Tool is not on this employee allowlist.');
    db.saveDatabase();
    return {
      ok: false,
      status: 'denied',
      tool_key: cleanKey,
      error_code: 'TOOL_NOT_ASSIGNED',
      message: `Tool '${cleanKey}' is not assigned to ${aiEmp.employee_code}.`,
    };
  }

  // Safe read-only tool implementations backed by live store records
  let output: Record<string, any> = {};
  switch (cleanKey) {
    case 'read_department_kpis': {
      const dept = (s.hacos_departments || []).find((d: any) => String(d.dept_code || '').toUpperCase() === deptCode);
      const deptHumans = (s.hacos_human_employees || []).filter(
        (h: any) => String(h.department_code || '').toUpperCase() === deptCode && h.employment_status === 'active'
      ).length;
      const deptAis = (s.hacos_ai_employees || []).filter(
        (a: any) => String(a.department_code || '').toUpperCase() === deptCode && a.status === 'active'
      ).length;
      const openTasks = (s.hacos_department_tasks || []).filter(
        (t: any) =>
          String(t.department_code || '').toUpperCase() === deptCode &&
          ['open', 'in_progress', 'blocked', 'escalated'].includes(String(t.status))
      ).length;
      output = {
        department: dept?.name || deptCode,
        department_code: deptCode,
        department_status: dept?.status || 'active',
        active_humans: deptHumans,
        active_ai_employees: deptAis,
        open_department_tasks: openTasks,
        assigned_kpis: aiEmp.measurable_kpis || [],
      };
      break;
    }

    case 'retrieve_dept_knowledge': {
      const scopedCtx: ExpressKnowledgeCtx =
        deptCode === 'EXEC'
          ? ctx
          : { ...ctx, is_ceo: false, is_department_scoped: true, scoped_departments: [deptCode] };
      const kbRes = retrieveKnowledge(scopedCtx, {
        query: topic || `${deptCode} operating playbook SOP`,
        department_code: deptCode,
        top_k: 4,
      });
      const hits = ((kbRes as any)?.data?.results || []) as any[];
      const deptBp = WORKFORCE_DEPARTMENTS.find((d) => d.dept_code === deptCode);
      output = {
        department_code: deptCode,
        query: topic,
        knowledge_domains: aiEmp.knowledge_domains || deptBp?.default_knowledge_domains || [],
        citations: hits.map((h) => h.citation || h.doc_code || h.title).filter(Boolean).slice(0, 4),
        hits_count: hits.length,
        excerpts: hits.slice(0, 3).map((h) => ({
          title: h.title || h.doc_code,
          snippet: String(h.content_text || h.excerpt || '').slice(0, 220),
        })),
      };
      break;
    }

    case 'check_provider_health': {
      const aiProvs = ((s.hacos_providers || []) as any[]).map((p) => ({
        provider_code: p.provider_code,
        status: p.status,
        health_status: p.health_status,
        vendor_type: p.vendor_type,
      }));
      const unhealthy = aiProvs.filter((p) => p.health_status !== 'healthy' && p.vendor_type !== 'mock').length;
      const llm = checkLiveTextModelAvailability();
      output = {
        ai_providers_total: aiProvs.length,
        ai_providers_unhealthy: unhealthy,
        live_text_model_available: llm.available,
        live_text_model_note: llm.note,
        providers: aiProvs,
      };
      break;
    }

    case 'reconciliation_variance_scan': {
      const usageLogs = (s.hacos_ai_usage_logs || []).filter((l: any) => l.department_code === deptCode);
      const txList = (s.transactions || []) as any[];
      const pendingTx = txList.filter((t) => String(t.status || '').toLowerCase() === 'pending').length;
      const failedTx = txList.filter((t) => ['failed', 'error'].includes(String(t.status || '').toLowerCase())).length;
      const usersList = (s.users || []) as any[];
      const walletLiability = usersList.reduce((acc, u) => acc + Number(u.wallet_balance || 0), 0);
      output = {
        scope: deptCode,
        read_only: true,
        wallet_accounts_checked: usersList.length,
        wallet_liability_total_ngn: Number(walletLiability.toFixed(2)),
        pending_transactions: pendingTx,
        failed_transactions: failedTx,
        ai_usage_entries_in_dept: usageLogs.length,
      };
      break;
    }

    case 'triage_support_ticket': {
      const tickets = (s.support_tickets || []) as any[];
      const byStatus: Record<string, number> = {};
      for (const tk of tickets) {
        const st = String(tk.status || 'open').toLowerCase();
        byStatus[st] = (byStatus[st] || 0) + 1;
      }
      output = {
        department_code: deptCode,
        mode: 'safe_read_only_aggregate',
        total_tickets: tickets.length,
        tickets_by_status: byStatus,
        topic: String(topic || 'Support queue triage').slice(0, 200),
      };
      break;
    }

    case 'draft_executive_briefing':
    default: {
      const llm = checkLiveTextModelAvailability();
      output = {
        mode: 'safe_read_only_briefing',
        department_code: deptCode,
        draft_ready: true,
        live_text_model_available: llm.available,
        snapshot: {
          active_departments: WORKFORCE_DEPARTMENTS.length,
          ai_employees_total: (s.hacos_ai_employees || []).length,
          active_ai_employees: (s.hacos_ai_employees || []).filter((e: any) => e.status === 'active').length,
          open_tasks: (s.hacos_department_tasks || []).filter((t: any) =>
            ['open', 'in_progress', 'blocked', 'escalated'].includes(String(t.status))
          ).length,
          pending_approvals: (s.hacos_approvals || []).filter((a: any) =>
            ['pending', 'clarification_requested'].includes(String(a.status))
          ).length,
        },
        note: String(topic || 'Executive briefing prepared from live records.').slice(0, 200),
      };
      break;
    }
  }

  logResult('success', output);
  db.saveDatabase();
  return { ok: true, status: 'success', tool_key: cleanKey, output };
}

/**
 * Run a deterministic, honest, verifiable tool + knowledge task for an AI employee
 * (used by Chief of Staff delegation and operational verification).
 */
export function runDeterministicWorkforceTask(
  aiEmp: any,
  taskTitle: string,
  inputSummary: string,
  ctx: ExpressKnowledgeCtx,
  explicitToolKey?: string
) {
  const s = ensureStoreArrays();
  const start = Date.now();
  const deptCode = String(aiEmp.department_code || 'EXEC').toUpperCase();
  const llm = checkLiveTextModelAvailability();
  const assignedTools = (s.hacos_ai_employee_tools || [])
    .filter((a: any) => a.ai_employee_id === aiEmp.id && a.status === 'active')
    .map((a: any) => String(a.tool_key));

  const toolKey =
    explicitToolKey && explicitToolKey.trim() !== ''
      ? explicitToolKey.trim().toLowerCase()
      : assignedTools[0] || 'read_department_kpis';

  const runId = crypto.randomUUID();
  const runCode = `RUN-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  // 1. Execute authorized safe tool
  const toolRes = executeSafeToolForAiEmployee(aiEmp, toolKey, inputSummary || taskTitle, ctx, runId);

  // 2. Always perform department-scoped knowledge retrieval check if permitted
  const scopedCtx: ExpressKnowledgeCtx =
    deptCode === 'EXEC'
      ? ctx
      : { ...ctx, is_ceo: false, is_department_scoped: true, scoped_departments: [deptCode] };
  let citations: string[] = [];
  let kbCount = 0;
  try {
    const kbRes = retrieveKnowledge(scopedCtx, {
      query: `${taskTitle} ${inputSummary}`.trim(),
      department_code: deptCode,
      top_k: 3,
    });
    const hits = ((kbRes as any)?.data?.results || []) as any[];
    kbCount = hits.length;
    citations = hits.map((h) => h.citation || h.doc_code || h.title).filter(Boolean);
  } catch {
    citations = [];
  }

  const dur = Math.max(1, Date.now() - start);
  const runStatus = toolRes.ok ? 'completed' : toolRes.status === 'blocked' ? 'blocked' : 'failed';
  const errCode = toolRes.ok
    ? llm.available
      ? null
      : 'LLM_FALLBACK_NO_ACTIVE_TEXT_MODEL'
    : toolRes.error_code || 'TOOL_ERROR';
  const errMsg = toolRes.ok
    ? llm.available
      ? null
      : 'Deterministic tool & knowledge execution completed; live LLM text model is unavailable.'
    : toolRes.message || 'Tool execution denied or failed.';

  const outputLines = [
    toolRes.ok
      ? `Execution Mode: Deterministic Tool & Knowledge Briefing (${llm.available ? 'LLM ready' : 'Live LLM unavailable — honest fallback'})`
      : `Execution Blocked [${errCode}]: ${errMsg}`,
    `Assigned Employee: ${aiEmp.display_name} (${aiEmp.employee_code}) — ${aiEmp.job_title} [${deptCode}]`,
    `Reports To: ${aiEmp.reports_to_label || CEO_LABEL}`,
    `Working Location: ${aiEmp.assigned_dashboard_label || deptCode}`,
    `Authorized Tool (${toolKey}): ${toolRes.ok ? JSON.stringify(toolRes.output) : errMsg}`,
    `Knowledge Retrieved: ${kbCount} doc(s)${citations.length ? ` (${citations.join(', ')})` : ' (scoped domain references: ' + (aiEmp.knowledge_domains || []).join(', ') + ')'}`,
  ];
  if (!llm.available && toolRes.ok) {
    outputLines.push(`Honest Disclosure: ${llm.note}`);
  }

  const runRec = {
    id: runId,
    run_code: runCode,
    ai_employee_id: aiEmp.id,
    employee_code: aiEmp.employee_code,
    ai_employee_name: aiEmp.display_name,
    department_code: deptCode,
    country_code: 'NG',
    initiated_by_user_id: ctx.user_id,
    task_title: taskTitle,
    input_summary: inputSummary,
    output_summary: outputLines.join('\n'),
    status: runStatus,
    steps_taken: 2,
    tool_calls_count: 1,
    tokens_used: 0,
    estimated_cost_usd: 0,
    actual_cost_usd: null,
    duration_ms: dur,
    error_code: errCode,
    error_message: errMsg,
    started_at: new Date(start).toISOString(),
    finished_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    tool_result: toolRes,
    knowledge_hits_count: kbCount,
    knowledge_citations: citations,
  };

  s.hacos_ai_task_runs.unshift(runRec);
  if (s.hacos_ai_task_runs.length > 500) s.hacos_ai_task_runs.length = 500;
  db.saveDatabase();
  return runRec;
}

export function getAiEmployeeGovernanceDetail(aiId: string) {
  const s = ensureStoreArrays();
  const emp = (s.hacos_ai_employees || []).find((e: any) => e.id === aiId);
  if (!emp) return null;
  const permissions = (s.hacos_ai_employee_permissions || []).filter(
    (p: any) => p.ai_employee_id === aiId && p.status === 'active'
  );
  const tools = (s.hacos_ai_employee_tools || [])
    .filter((a: any) => a.ai_employee_id === aiId && a.status === 'active')
    .map((a: any) => {
      const def = (s.hacos_tools || []).find((t: any) => t.id === a.tool_id || t.tool_key === a.tool_key) || {};
      return {
        ...a,
        display_name: def.display_name || a.tool_key,
        category: def.category || 'analytics',
        risk_classification: def.risk_classification || 'low',
        requires_human_approval: Boolean(def.requires_human_approval),
        is_hard_blocked: Boolean(def.is_hard_blocked),
        tool_status: def.status || 'active',
        availability_status: def.availability_status || 'available',
      };
    });
  return { permissions, tools };
}

export function assignToolToEmployeeExpress(aiId: string, toolIdOrKey: string, status: 'active' | 'revoked', maxCalls = 3, actorUserId = 'system') {
  const s = ensureStoreArrays();
  const emp = (s.hacos_ai_employees || []).find((e: any) => e.id === aiId);
  if (!emp) return { ok: false, status: 404, error: 'AI Employee not found.' };
  const tool = (s.hacos_tools || []).find((t: any) => t.id === toolIdOrKey || t.tool_key === toolIdOrKey);
  if (!tool) return { ok: false, status: 404, error: 'Tool not found.' };

  if (status === 'active') {
    if (tool.is_hard_blocked || isHardBlockedTool(tool.tool_key)) {
      return { ok: false, status: 403, code: 'HARD_BLOCKED_TOOL', error: `Tool '${tool.tool_key}' is hard-blocked and cannot be assigned to AI employees.` };
    }
    const dept = String(emp.department_code || '').toUpperCase();
    if (Array.isArray(tool.permitted_departments) && tool.permitted_departments.length > 0 && !tool.permitted_departments.includes(dept)) {
      return { ok: false, status: 403, code: 'TOOL_DEPARTMENT_FORBIDDEN', error: `Tool '${tool.tool_key}' is not permitted for department '${dept}'.` };
    }
  }

  let existing = (s.hacos_ai_employee_tools || []).find(
    (a: any) => a.ai_employee_id === aiId && a.tool_id === tool.id
  );
  if (existing) {
    existing.status = status;
    existing.max_calls_per_run = Math.max(1, Math.min(25, Number(maxCalls) || 3));
    existing.updated_at = new Date().toISOString();
  } else {
    existing = {
      id: crypto.randomUUID(),
      ai_employee_id: aiId,
      tool_id: tool.id,
      tool_key: tool.tool_key,
      max_calls_per_run: Math.max(1, Math.min(25, Number(maxCalls) || 3)),
      requires_approval_override: null,
      assigned_by_user_id: actorUserId,
      status,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    s.hacos_ai_employee_tools.push(existing);
  }
  db.saveDatabase();
  return { ok: true, status: 200, assigned_tools: getAiEmployeeGovernanceDetail(aiId)?.tools || [] };
}
