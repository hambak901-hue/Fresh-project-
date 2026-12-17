/**
 * @file server/services/hacosTaskProjectService.ts
 * Express Preview Parity Service for HACOS Phase J — Central Task & Project Execution Engine.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { retrieveKnowledge, type ExpressKnowledgeCtx } from './hacosKnowledgeService.js';
import { buildHumanAiRunReport } from './hacosApprovalService.js';

const CONSOLE_ROLES = new Set(['admin', 'superadmin', 'manager', 'staff', 'support']);
const VALID_PROJECT_STATUSES = new Set(['draft', 'active', 'blocked', 'completed', 'cancelled', 'archived']);
const VALID_TASK_STATUSES = new Set([
  'draft',
  'queued',
  'blocked',
  'assigned',
  'in_progress',
  'awaiting_approval',
  'completed_pending_verify',
  'revision_requested',
  'verified',
  'rejected',
  'failed',
  'cancelled',
  'archived',
]);
const VALID_PRIORITIES = new Set(['low', 'medium', 'high', 'critical']);

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_projects)) s.hacos_projects = [];
  if (!Array.isArray(s.hacos_project_tasks)) s.hacos_project_tasks = [];
  if (!Array.isArray(s.hacos_task_dependencies)) s.hacos_task_dependencies = [];
  if (!Array.isArray(s.hacos_task_comments)) s.hacos_task_comments = [];
  if (!Array.isArray(s.hacos_task_attachments)) s.hacos_task_attachments = [];
  if (!Array.isArray(s.hacos_task_execution_runs)) s.hacos_task_execution_runs = [];
  return s;
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

function appendAudit(actorId: string, action: string, resourceType: string, resourceId: string, details: Record<string, unknown>, status = 'success') {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const createdAt = new Date().toISOString();
  const id = 'haud_' + crypto.randomBytes(6).toString('hex');
  const eventHash = crypto
    .createHash('sha256')
    .update(`${seqNo}|${prevHash}|${actorId}|${action}|${resourceType}|${resourceId}|${createdAt}`)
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

function validateAssignee(payload: Record<string, any>): { ok: true; assignee_type: string; assignee_user_id: string | null; assignee_ai_employee_id: string | null } | { ok: false; status: number; code: string; error: string } {
  const s = store();
  const type = String(payload.assignee_type || 'unassigned').toLowerCase();
  if (type === 'human') {
    const uid = String(payload.assignee_user_id || '').trim();
    const u = (s.users || []).find((x: any) => String(x.id) === uid);
    if (!u || String(u.status || '').toLowerCase() !== 'active' || !CONSOLE_ROLES.has(String(u.role || '').toLowerCase())) {
      return { ok: false, status: 422, code: 'ASSIGNEE_SUSPENDED', error: 'Human assignee is suspended, inactive, or not console staff.' };
    }
    return { ok: true, assignee_type: 'human', assignee_user_id: uid, assignee_ai_employee_id: null };
  }
  if (type === 'ai_employee') {
    const aid = String(payload.assignee_ai_employee_id || '').trim();
    const ai = (s.hacos_ai_employees || []).find((x: any) => String(x.id) === aid);
    if (!ai || String(ai.status || '').toLowerCase() !== 'active') {
      return { ok: false, status: 422, code: 'ASSIGNEE_SUSPENDED', error: 'AI employee assignee is suspended or inactive.' };
    }
    return { ok: true, assignee_type: 'ai_employee', assignee_user_id: null, assignee_ai_employee_id: aid };
  }
  return { ok: true, assignee_type: 'unassigned', assignee_user_id: null, assignee_ai_employee_id: null };
}

export function getProjectsOverview(ctx: ExpressKnowledgeCtx) {
  const projects = listProjects(ctx);
  const tasks = listTasks(ctx);
  const s = store();
  const visibleTaskIds = new Set(tasks.map((t: any) => t.id));
  const dependencies = s.hacos_task_dependencies.filter((d: any) => !ctx.is_department_scoped || visibleTaskIds.has(d.task_id));
  const runs = s.hacos_task_execution_runs.filter((r: any) => !ctx.is_department_scoped || visibleTaskIds.has(r.task_id));

  return {
    summary: {
      total_projects: projects.length,
      active_projects: projects.filter((p: any) => p.status === 'active').length,
      total_tasks: tasks.length,
      in_progress_tasks: tasks.filter((t: any) => t.status === 'in_progress').length,
      pending_verify_tasks: tasks.filter((t: any) => t.status === 'completed_pending_verify').length,
      verified_tasks: tasks.filter((t: any) => t.status === 'verified').length,
      blocked_tasks: tasks.filter((t: any) => t.status === 'blocked').length,
      execution_runs_count: runs.length,
    },
    projects,
    tasks,
    dependencies,
    execution_runs: runs,
  };
}

export function listProjects(ctx: ExpressKnowledgeCtx) {
  const s = store();
  return s.hacos_projects.filter((p: any) => isDeptAllowed(ctx, p.department_code));
}

export function createProject(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  const title = String(payload.title || '').trim().slice(0, 200);
  if (!title) return { status: 422, error: 'Project title is required.' };
  const dept = String(payload.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  if (!isDeptAllowed(ctx, dept)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: `Department scope denied for ${dept}.` };
  }
  const priority = VALID_PRIORITIES.has(String(payload.priority || '').toLowerCase()) ? String(payload.priority).toLowerCase() : 'medium';
  const status = VALID_PROJECT_STATUSES.has(String(payload.status || '').toLowerCase()) ? String(payload.status).toLowerCase() : 'active';
  const project = {
    id: 'prj_' + crypto.randomBytes(6).toString('hex'),
    project_code: `PRJ-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title,
    objective: String(payload.objective || '').trim().slice(0, 3000),
    department_code: dept,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    priority,
    status,
    owner_user_id: String(payload.owner_user_id || ctx.user_id),
    target_date: payload.target_date ? String(payload.target_date) : null,
    completed_at: null,
    created_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  store().hacos_projects.unshift(project);
  appendAudit(ctx.user_id, 'HACOS_PROJECT_CREATED', 'project', project.id, { project_code: project.project_code, department_code: dept });
  db.saveDatabase();
  return { status: 201, data: { project } };
}

export function listTasks(ctx: ExpressKnowledgeCtx, filters: { project_id?: string; status?: string } = {}) {
  const s = store();
  return s.hacos_project_tasks.filter((t: any) => {
    if (!isDeptAllowed(ctx, t.department_code)) return false;
    if (filters.project_id && t.project_id !== filters.project_id) return false;
    if (filters.status && t.status !== filters.status) return false;
    return true;
  });
}

export function createTask(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  const s = store();
  const title = String(payload.title || '').trim().slice(0, 200);
  if (!title) return { status: 422, error: 'Task title is required.' };
  const projectId = payload.project_id ? String(payload.project_id).trim() : null;
  let dept = String(payload.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  if (projectId) {
    const proj = s.hacos_projects.find((p: any) => p.id === projectId);
    if (!proj) return { status: 404, error: 'Parent project not found.' };
    if (!payload.department_code) dept = String(proj.department_code || 'EXEC').toUpperCase();
  }
  if (!isDeptAllowed(ctx, dept)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: `Department scope denied for ${dept}.` };
  }
  const assignee = validateAssignee(payload);
  if (!assignee.ok) return { status: assignee.status, code: assignee.code, error: assignee.error };

  const task = {
    id: 'tsk_' + crypto.randomBytes(6).toString('hex'),
    project_id: projectId,
    task_code: `TSK-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title,
    description: String(payload.description || '').trim().slice(0, 4000),
    department_code: dept,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    priority: VALID_PRIORITIES.has(String(payload.priority || '').toLowerCase()) ? String(payload.priority).toLowerCase() : 'medium',
    status: assignee.assignee_type === 'unassigned' ? 'queued' : 'assigned',
    assignee_type: assignee.assignee_type,
    assignee_user_id: assignee.assignee_user_id,
    assignee_ai_employee_id: assignee.assignee_ai_employee_id,
    requires_approval: Boolean(payload.requires_approval),
    approval_id: null,
    deliverable_summary: null,
    verification_notes: null,
    verified_by_user_id: null,
    verified_at: null,
    due_at: payload.due_at ? String(payload.due_at) : null,
    created_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_project_tasks.unshift(task);
  appendAudit(ctx.user_id, 'HACOS_PROJECT_TASK_CREATED', 'project_task', task.id, { task_code: task.task_code, department_code: dept });
  db.saveDatabase();
  return { status: 201, data: { task } };
}

export function assignTask(ctx: ExpressKnowledgeCtx, taskId: string, payload: Record<string, any>) {
  const s = store();
  const task = s.hacos_project_tasks.find((t: any) => t.id === taskId);
  if (!task) return { status: 404, error: 'Project task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  const assignee = validateAssignee(payload);
  if (!assignee.ok) return { status: assignee.status, code: assignee.code, error: assignee.error };

  task.assignee_type = assignee.assignee_type;
  task.assignee_user_id = assignee.assignee_user_id;
  task.assignee_ai_employee_id = assignee.assignee_ai_employee_id;
  if ((task.status === 'draft' || task.status === 'queued') && assignee.assignee_type !== 'unassigned') {
    task.status = 'assigned';
  }
  appendAudit(ctx.user_id, 'HACOS_PROJECT_TASK_ASSIGNED', 'project_task', taskId, { assignee_type: assignee.assignee_type });
  db.saveDatabase();
  return { status: 200, data: { task } };
}

export function addDependency(ctx: ExpressKnowledgeCtx, taskId: string, payload: Record<string, any>) {
  const s = store();
  const dependsOnId = String(payload.depends_on_task_id || '').trim();
  if (!dependsOnId || dependsOnId === taskId) {
    return { status: 422, code: 'DEPENDENCY_CYCLE_DETECTED', error: 'Cannot create self-dependency or empty dependency edge.' };
  }
  const task = s.hacos_project_tasks.find((t: any) => t.id === taskId);
  const upstream = s.hacos_project_tasks.find((t: any) => t.id === dependsOnId);
  if (!task || !upstream) return { status: 404, error: 'Task or upstream dependency task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  // BFS cycle check
  const visited = new Set<string>();
  const queue = [dependsOnId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === taskId) {
      return { status: 422, code: 'DEPENDENCY_CYCLE_DETECTED', error: 'Adding this dependency introduces a circular DAG cycle.' };
    }
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const edge of s.hacos_task_dependencies) {
      if (edge.task_id === curr) queue.push(edge.depends_on_task_id);
    }
  }

  const dep = {
    id: 'dep_' + crypto.randomBytes(6).toString('hex'),
    task_id: taskId,
    depends_on_task_id: dependsOnId,
    dependency_type: payload.dependency_type === 'approval_gate' ? 'approval_gate' : 'finish_to_start',
    created_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_task_dependencies.unshift(dep);
  if (upstream.status !== 'verified' && ['draft', 'queued', 'assigned'].includes(task.status)) {
    task.status = 'blocked';
  }
  db.saveDatabase();
  return { status: 201, data: { dependency: dep } };
}

export function transitionTaskStatus(ctx: ExpressKnowledgeCtx, taskId: string, payload: Record<string, any>) {
  const s = store();
  const nextStatus = String(payload.status || '').toLowerCase();
  if (!VALID_TASK_STATUSES.has(nextStatus)) {
    return { status: 422, error: 'Invalid project task status.' };
  }
  const task = s.hacos_project_tasks.find((t: any) => t.id === taskId);
  if (!task) return { status: 404, error: 'Project task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  if (nextStatus === 'in_progress') {
    const unverified = s.hacos_task_dependencies
      .filter((d: any) => d.task_id === taskId)
      .map((d: any) => s.hacos_project_tasks.find((t: any) => t.id === d.depends_on_task_id))
      .filter((up: any) => up && up.status !== 'verified');
    if (unverified.length > 0) {
      return { status: 422, code: 'DEPENDENCY_INCOMPLETE', error: 'Cannot start task while upstream dependencies remain unverified.' };
    }
  }

  const isReviewDecision = ['verified', 'revision_requested', 'rejected'].includes(nextStatus);
  if (isReviewDecision) {
    const claimedActorType = String(payload.actor_type || '').trim().toLowerCase();
    const isAiClaim = Boolean(payload.actor_is_ai) || claimedActorType === 'ai' || claimedActorType === 'ai_employee';
    const registeredAi = (s.hacos_ai_identity_registry || []).some((r: any) => String(r.user_id || '') === String(ctx.user_id || ''));
    if (isAiClaim || (ctx as any).is_ai_actor || registeredAi) {
      return { status: 403, code: 'AI_SELF_VERIFY_BLOCKED', error: 'AI employees cannot verify, request revisions on, or reject deliverables.' };
    }
    if (task.status !== 'completed_pending_verify') {
      return { status: 422, code: 'INVALID_VERIFY_TRANSITION', error: 'Task must be completed_pending_verify before verification.' };
    }
    if (nextStatus === 'verified' && task.assignee_type === 'ai_employee') {
      const lastRun = (s.hacos_task_execution_runs || []).find((r: any) => r.task_id === taskId);
      if (lastRun && lastRun.triggered_by_user_id && String(lastRun.triggered_by_user_id) === String(ctx.user_id)) {
        appendAudit(ctx.user_id, 'HACOS_SELF_VERIFY_BLOCKED', 'project_task', taskId, { run_id: lastRun.id }, 'denied');
        return {
          status: 403,
          code: 'SELF_VERIFICATION_FORBIDDEN',
          error: 'The human operator who triggered an AI execution run cannot verify its deliverable; an independent human reviewer is required.',
        };
      }
    }
    if (nextStatus === 'verified') {
      task.verified_by_user_id = ctx.user_id;
      task.verified_at = new Date().toISOString();
    }
  }

  const prev = task.status;
  task.status = nextStatus;
  if (typeof payload.deliverable_summary === 'string') {
    task.deliverable_summary = payload.deliverable_summary.trim().slice(0, 4000);
  }
  if (typeof payload.verification_notes === 'string') {
    task.verification_notes = payload.verification_notes.trim().slice(0, 2000);
  }
  appendAudit(ctx.user_id, 'HACOS_PROJECT_TASK_TRANSITION', 'project_task', taskId, { from: prev, to: nextStatus });
  db.saveDatabase();
  return { status: 200, data: { task } };
}

export function executeAiTaskRun(ctx: ExpressKnowledgeCtx, taskId: string, payload: Record<string, any>) {
  const s = store();
  const task = s.hacos_project_tasks.find((t: any) => t.id === taskId);
  if (!task) return { status: 404, error: 'Project task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const executionMode = String(payload.execution_mode || 'supervised').trim().toLowerCase();
  const savedFlags = s.hacos_feature_flags || {};
  const masterEnabled = savedFlags.hacos_master_enabled !== undefined ? Boolean(savedFlags.hacos_master_enabled) : true;
  const orchestrationEnabled = Boolean(savedFlags.future_phases?.task_orchestration);
  if (executionMode === 'automated' && (!masterEnabled || !orchestrationEnabled)) {
    appendAudit(
      ctx.user_id,
      'HACOS_TASK_ORCHESTRATION_DISABLED_BLOCK',
      'project_task',
      taskId,
      { execution_mode: executionMode },
      'blocked'
    );
    db.saveDatabase();
    return {
      status: 403,
      code: 'TASK_ORCHESTRATION_DISABLED',
      error: 'Automated AI task orchestration is currently disabled by Super Admin governance control.',
    };
  }

  const idempotencyKey = String(payload.idempotency_key || '').trim().slice(0, 128);
  if (idempotencyKey) {
    const existingRun = (s.hacos_task_execution_runs || []).find((r: any) => r.idempotency_key === idempotencyKey);
    if (existingRun) {
      return {
        status: 200,
        data: {
          run_id: existingRun.id,
          task_id: existingRun.task_id,
          status: task.status,
          task_status: task.status,
          model_id: existingRun.model_id ?? null,
          model_name: existingRun.model_name ?? null,
          request_id: existingRun.request_id ?? null,
          input_tokens: existingRun.input_tokens ?? 0,
          output_tokens: existingRun.output_tokens ?? 0,
          tokens_used: existingRun.tokens_used ?? 0,
          estimated_cost_usd: existingRun.estimated_cost_usd ?? 0,
          actual_cost_usd: existingRun.actual_cost_usd ?? null,
          cost_basis: existingRun.cost_basis ?? 'estimated',
          latency_ms: existingRun.latency_ms ?? 0,
          idempotent_replay: true,
          output_summary: existingRun.output_summary,
          citations: existingRun.citations || [],
        },
      };
    }
  }

  const unverified = s.hacos_task_dependencies
    .filter((d: any) => d.task_id === taskId)
    .map((d: any) => s.hacos_project_tasks.find((t: any) => t.id === d.depends_on_task_id))
    .filter((up: any) => up && up.status !== 'verified');
  if (unverified.length > 0) {
    return { status: 422, code: 'DEPENDENCY_INCOMPLETE', error: 'Upstream dependencies must be verified before AI execution.' };
  }

  const aiEmpId = String(payload.ai_employee_id || task.assignee_ai_employee_id || '').trim() || null;
  if (aiEmpId) {
    const ai = (s.hacos_ai_employees || []).find((e: any) => String(e.id) === aiEmpId);
    if (!ai || String(ai.status || '').toLowerCase() !== 'active') {
      return { status: 422, code: 'ASSIGNEE_SUSPENDED', error: 'Assigned AI employee is suspended or inactive.' };
    }

    const aiDept = String(ai.department_code || '').trim().toUpperCase();
    const taskDept = String(task.department_code || '').trim().toUpperCase();
    const dataScopes: string[] = Array.isArray(ai.data_access_scopes) ? ai.data_access_scopes : [];
    const crossDeptAllowed = dataScopes.includes('*') || dataScopes.includes(`dept:${taskDept}`);
    if (aiDept && taskDept && aiDept !== taskDept && !crossDeptAllowed) {
      appendAudit(
        ctx.user_id,
        'HACOS_AI_DEPARTMENT_EXCEEDED',
        'project_task',
        taskId,
        { ai_employee_id: aiEmpId, ai_dept: aiDept, task_dept: taskDept },
        'denied'
      );
      db.saveDatabase();
      return {
        status: 403,
        code: 'AI_DEPARTMENT_FORBIDDEN',
        error: `AI employee '${ai.employee_code || aiEmpId}' belongs to department '${aiDept}' and cannot execute tasks in '${taskDept}'.`,
      };
    }

    const reqAiPerm = String(payload.required_permission_key || 'hacos.tools.execute').trim() || 'hacos.tools.execute';
    const forbiddenPerms = new Set([
      'hacos.ceo.governance',
      'hacos.roles.manage',
      'hacos.permissions.manage',
      'hacos.wallet.write',
      'hacos.ledger.write',
      'hacos.shell.exec',
    ]);
    const permRows = (s.hacos_ai_employee_permissions || []).filter(
      (p: any) => String(p.ai_employee_id) === aiEmpId && String(p.status || 'active') === 'active'
    );
    let hasExplicitDeny = forbiddenPerms.has(reqAiPerm);
    let hasExplicitAllow = false;
    for (const pr of permRows) {
      if (String(pr.permission_key) === reqAiPerm || String(pr.permission_key) === '*') {
        if (pr.effect === 'deny') hasExplicitDeny = true;
        if (pr.effect === 'allow') hasExplicitAllow = true;
      }
    }
    const ceiling: string[] = Array.isArray(ai.permission_ceiling) ? ai.permission_ceiling : [];
    const outsideCeiling = ceiling.length > 0 && !ceiling.includes(reqAiPerm) && !ceiling.includes('*');
    const exceedsDefault = reqAiPerm !== 'hacos.tools.execute' && !hasExplicitAllow && ceiling.length === 0;
    if (hasExplicitDeny || (outsideCeiling && !hasExplicitAllow) || exceedsDefault) {
      appendAudit(
        ctx.user_id,
        'HACOS_AI_PERMISSION_EXCEEDED',
        'project_task',
        taskId,
        { ai_employee_id: aiEmpId, required_permission_key: reqAiPerm },
        'denied'
      );
      db.saveDatabase();
      return {
        status: 403,
        code: 'AI_PERMISSION_DENIED',
        error: `AI employee lacks permission '${reqAiPerm}' or it is blocked by permission ceiling/deny rule.`,
      };
    }

    const riskRank: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };
    const taskRisk = riskRank[String(task.priority || 'medium').toLowerCase()] ?? 2;
    const aiMaxRisk = riskRank[String(ai.approval_required_risk_level || 'high').toLowerCase()] ?? 3;
    if (Boolean(task.requires_approval) || taskRisk > aiMaxRisk) {
      const approvalId = String(payload.approval_id || task.approval_id || '').trim();
      if (!approvalId) {
        appendAudit(ctx.user_id, 'HACOS_TASK_APPROVAL_REQUIRED_BLOCK', 'project_task', taskId, { ai_employee_id: aiEmpId }, 'blocked');
        db.saveDatabase();
        return {
          status: 403,
          code: 'HUMAN_APPROVAL_REQUIRED',
          error: 'Human governance approval is required before an AI employee may execute this task.',
        };
      }
      const appr = (s.hacos_approvals || []).find((a: any) => String(a.id) === approvalId);
      if (!appr || !['approved', 'executed'].includes(String(appr.status || '').toLowerCase())) {
        return {
          status: 403,
          code: 'HUMAN_APPROVAL_REQUIRED',
          error: 'Referenced governance approval record is missing or not approved.',
        };
      }
    }

    const spent = Number(ai.spent_today_usd || 0);
    const cap = Number(ai.budget_daily_usd || 0);
    if (cap > 0 && spent + 0.0025 > cap) {
      return { status: 422, code: 'BUDGET_HARD_STOP_REACHED', error: 'AI employee daily budget cap reached.' };
    }
  }

  const rag = retrieveKnowledge(ctx, {
    query: `${task.title} ${task.description || ''}`.trim(),
    department_code: task.department_code,
    top_k: 3,
  });
  const citations = (rag as any)?.data?.results || (rag as any)?.data?.citations || [];
  const output = `Supervised deliverable prepared for "${task.title}" with ${citations.length} grounded knowledge citation(s). Pending human verification.`;
  const requestId = 'req_' + crypto.randomBytes(6).toString('hex');

  const run = {
    id: 'trun_' + crypto.randomBytes(6).toString('hex'),
    task_id: taskId,
    ai_employee_id: aiEmpId,
    provider_id: null,
    model_id: null,
    model_name: 'grounded_task_synthesis',
    request_id: requestId,
    idempotency_key: idempotencyKey || null,
    prompt_summary: String(task.title).slice(0, 400),
    output_summary: output,
    citations,
    input_tokens: 40,
    output_tokens: 32,
    tokens_used: 72,
    estimated_cost_usd: 0.0025,
    actual_cost_usd: 0.0025,
    cost_basis: 'estimated',
    latency_ms: 12,
    status: 'completed',
    triggered_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  } as Record<string, any>;
  run.human_report = buildHumanAiRunReport({
    task_title: task.title,
    input_summary: task.description || '',
    output_summary: output,
    estimated_cost_usd: run.estimated_cost_usd,
    actual_cost_usd: run.actual_cost_usd,
    status: 'completed',
  });
  s.hacos_task_execution_runs.unshift(run);
  task.status = 'completed_pending_verify';
  task.deliverable_summary = output;

  appendAudit(ctx.user_id, 'HACOS_TASK_AI_EXECUTED', 'task_execution_run', run.id, { task_id: taskId, citations: citations.length });
  db.saveDatabase();
  return {
    status: 200,
    data: {
      run_id: run.id,
      task_id: taskId,
      status: 'completed_pending_verify',
      task_status: 'completed_pending_verify',
      provider_id: run.provider_id,
      model_id: run.model_id,
      model_name: run.model_name,
      request_id: run.request_id,
      input_tokens: run.input_tokens,
      output_tokens: run.output_tokens,
      tokens_used: run.tokens_used,
      estimated_cost_usd: run.estimated_cost_usd,
      actual_cost_usd: run.actual_cost_usd,
      cost_basis: run.cost_basis,
      latency_ms: run.latency_ms,
      idempotent_replay: false,
      output_summary: output,
      human_report: run.human_report,
      citations,
    },
  };
}

export function addTaskComment(ctx: ExpressKnowledgeCtx, taskId: string, payload: Record<string, any>) {
  const s = store();
  const task = s.hacos_project_tasks.find((t: any) => t.id === taskId);
  if (!task) return { status: 404, error: 'Project task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  const commentText = String(payload.comment_text || '').trim().slice(0, 2000);
  if (!commentText) return { status: 422, error: 'comment_text is required.' };
  const comment = {
    id: 'tcm_' + crypto.randomBytes(6).toString('hex'),
    task_id: taskId,
    author_type: 'human',
    author_user_id: ctx.user_id,
    comment_text: commentText,
    created_at: new Date().toISOString(),
  };
  s.hacos_task_comments.unshift(comment);
  db.saveDatabase();
  return { status: 201, data: { comment } };
}

export function orchestrateReadyTasks(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  const s = store();
  const savedFlags = s.hacos_feature_flags || {};
  const masterEnabled = savedFlags.hacos_master_enabled !== undefined ? Boolean(savedFlags.hacos_master_enabled) : true;
  const orchestrationEnabled = Boolean(savedFlags.future_phases?.task_orchestration);
  if (!masterEnabled || !orchestrationEnabled) {
    appendAudit(ctx.user_id, 'HACOS_TASK_ORCHESTRATION_DISABLED_BLOCK', 'feature_flag', 'future_phases.task_orchestration', {}, 'blocked');
    db.saveDatabase();
    return {
      status: 403,
      code: 'TASK_ORCHESTRATION_DISABLED',
      error: 'Automated AI task orchestration is currently disabled by Super Admin governance control.',
    };
  }

  const limit = Math.max(1, Math.min(50, Number(payload.limit || 20)));
  const deptFilter = String(payload.department_code || '').trim().toUpperCase();
  if (deptFilter && !isDeptAllowed(ctx, deptFilter)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: `Department scope denied for ${deptFilter}.` };
  }

  const unblocked: Array<Record<string, any>> = [];
  for (const bt of s.hacos_project_tasks.filter((t: any) => t.status === 'blocked').slice(0, limit)) {
    if (!isDeptAllowed(ctx, bt.department_code)) continue;
    if (deptFilter && String(bt.department_code || '').toUpperCase() !== deptFilter) continue;
    const unverified = s.hacos_task_dependencies
      .filter((d: any) => d.task_id === bt.id)
      .map((d: any) => s.hacos_project_tasks.find((t: any) => t.id === d.depends_on_task_id))
      .filter((up: any) => up && up.status !== 'verified');
    if (unverified.length === 0) {
      bt.status = 'queued';
      unblocked.push({ id: bt.id, task_code: bt.task_code, department_code: bt.department_code });
    }
  }

  const readyForDispatch: Array<Record<string, any>> = [];
  const haltedByGuardrails: Array<Record<string, any>> = [];
  const riskRank: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };
  const candidates = s.hacos_project_tasks
    .filter((t: any) => ['queued', 'assigned'].includes(t.status) && t.assignee_type === 'ai_employee' && t.assignee_ai_employee_id)
    .slice(0, limit);

  for (const t of candidates) {
    const tDept = String(t.department_code || '').trim().toUpperCase();
    if (!isDeptAllowed(ctx, tDept)) continue;
    if (deptFilter && tDept !== deptFilter) continue;
    const ai = (s.hacos_ai_employees || []).find((e: any) => String(e.id) === String(t.assignee_ai_employee_id));
    if (!ai || String(ai.status || '').toLowerCase() !== 'active') {
      haltedByGuardrails.push({ id: t.id, task_code: t.task_code, reason: 'ASSIGNEE_SUSPENDED' });
      continue;
    }
    const aiDept = String(ai.department_code || '').trim().toUpperCase();
    if (aiDept && tDept && aiDept !== tDept) {
      haltedByGuardrails.push({ id: t.id, task_code: t.task_code, reason: 'AI_DEPARTMENT_FORBIDDEN' });
      continue;
    }
    const tRisk = riskRank[String(t.priority || 'medium').toLowerCase()] ?? 2;
    const aiMaxRisk = riskRank[String(ai.approval_required_risk_level || 'high').toLowerCase()] ?? 3;
    if (Boolean(t.requires_approval) || tRisk > aiMaxRisk) {
      haltedByGuardrails.push({ id: t.id, task_code: t.task_code, reason: 'HUMAN_APPROVAL_REQUIRED' });
      continue;
    }
    const spent = Number(ai.spent_today_usd || 0);
    const cap = Number(ai.budget_daily_usd || 0);
    if (cap > 0 && spent + 0.0025 > cap) {
      haltedByGuardrails.push({ id: t.id, task_code: t.task_code, reason: 'BUDGET_HARD_STOP_REACHED' });
      continue;
    }
    readyForDispatch.push({ id: t.id, task_code: t.task_code, department_code: tDept, ai_employee_id: ai.id });
  }

  appendAudit(ctx.user_id, 'HACOS_TASK_ORCHESTRATION_CYCLE', 'project_task', 'batch', {
    unblocked_count: unblocked.length,
    ready_count: readyForDispatch.length,
    halted_count: haltedByGuardrails.length,
  });
  db.saveDatabase();

  return {
    status: 200,
    data: {
      task_orchestration_enabled: true,
      unblocked_tasks: unblocked,
      ready_for_dispatch: readyForDispatch,
      halted_by_guardrails: haltedByGuardrails,
    },
  };
}
