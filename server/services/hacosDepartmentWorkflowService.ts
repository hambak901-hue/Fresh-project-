/**
 * @file server/services/hacosDepartmentWorkflowService.ts
 * Express Preview Parity Service for HACOS Phase K — Department Workflows & 40 Canonical Position Templates across 12 Departments.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';
import { canonicalJson } from './hacosCommandCentreService.js';

export const CANONICAL_40_POSITION_TEMPLATES = [
  { id: 'tpl_exec_01', template_code: 'EXEC_CEO', department_code: 'EXEC', title: 'Chief Executive Officer (CEO)', actor_class: 'human', hierarchy_level: 1, reports_to_template_code: null, default_permissions: ['*'], responsibilities: ['Final executive governance', 'Tier 4 approval sign-off'], restrictions: ['Immutable superadmin owner'] },
  { id: 'tpl_exec_02', template_code: 'EXEC_COS', department_code: 'EXEC', title: 'Chief of Staff', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_CEO', default_permissions: ['hacos.command_centre.manage', 'hacos.briefs.generate', 'hacos.projects.manage'], responsibilities: ['Daily executive brief synthesis', 'Cross-department SLA coordination'], restrictions: ['no_ceo_override'] },
  { id: 'tpl_exec_03', template_code: 'EXEC_AI_BRIEF', department_code: 'EXEC', title: 'Executive Intelligence Analyst (AI)', actor_class: 'ai_employee', hierarchy_level: 3, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.knowledge.read', 'hacos.command_centre.view'], responsibilities: ['Synthesize grounded metrics', 'Flag stale KPI reports'], restrictions: ['advisory_only', 'no_login'] },
  { id: 'tpl_fin_01', template_code: 'FIN_HEAD', department_code: 'FIN', title: 'Head of Finance & Treasury', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.finance.view', 'hacos.finance.reconcile', 'hacos.finance.propose_correction', 'hacos.budgets.manage'], responsibilities: ['Own monthly close & treasury controls'], restrictions: ['anti_self_approval'] },
  { id: 'tpl_fin_02', template_code: 'FIN_CONTROLLER', department_code: 'FIN', title: 'Financial Controller & Settlement Lead', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'FIN_HEAD', default_permissions: ['hacos.finance.view', 'hacos.finance.reconcile', 'hacos.finance.propose_correction'], responsibilities: ['Paystack DVA settlement validation'], restrictions: ['no_direct_wallet_override'] },
  { id: 'tpl_fin_03', template_code: 'FIN_RECON_AI', department_code: 'FIN', title: 'Finance Reconciliation Auditor (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'FIN_CONTROLLER', default_permissions: ['hacos.finance.view', 'hacos.finance.reconcile', 'hacos.knowledge.read'], responsibilities: ['Run non-destructive reconciliation scans'], restrictions: ['no_wallet_write', 'no_login'] },
  { id: 'tpl_fin_04', template_code: 'FIN_TREASURY_OPS', department_code: 'FIN', title: 'Treasury & Payout Operations Officer', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'FIN_HEAD', default_permissions: ['hacos.finance.view', 'hacos.approvals.view'], responsibilities: ['Monitor provider float & settlements'], restrictions: ['dual_control_payout'] },
  { id: 'tpl_ops_01', template_code: 'OPS_HEAD', department_code: 'OPS', title: 'Head of Operations', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.workflows.manage', 'hacos.workflows.execute', 'hacos.integrations.manage'], responsibilities: ['Coordinate VTU, Identity, NECO & Printing SLA'], restrictions: ['no_ceo_override'] },
  { id: 'tpl_ops_02', template_code: 'OPS_FULFIL_LEAD', department_code: 'OPS', title: 'Manual & Identity Fulfilment Supervisor', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'OPS_HEAD', default_permissions: ['hacos.workflows.execute', 'hacos.integrations.execute'], responsibilities: ['Supervise NIMC modification & enrolment queues'], restrictions: ['pii_masked_logs'] },
  { id: 'tpl_ops_03', template_code: 'OPS_PRINT_COORD', department_code: 'OPS', title: 'Printing & Logistics Production Coordinator', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'OPS_HEAD', default_permissions: ['hacos.workflows.execute', 'hacos.integrations.view'], responsibilities: ['Track printing orders & Lagos delivery'], restrictions: ['no_wallet_write'] },
  { id: 'tpl_ops_04', template_code: 'OPS_TRIAGE_AI', department_code: 'OPS', title: 'Operations SLA Monitor (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'OPS_HEAD', default_permissions: ['hacos.integrations.view', 'hacos.workflows.view'], responsibilities: ['Surface operational bottlenecks'], restrictions: ['read_only_adapters', 'no_login'] },
  { id: 'tpl_cs_01', template_code: 'CS_HEAD', department_code: 'CS', title: 'Head of Customer Experience', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.cs.view', 'hacos.cs.triage', 'hacos.cs.approve_reply'], responsibilities: ['Own CS SLA resolution rate'], restrictions: ['no_direct_wallet_write'] },
  { id: 'tpl_cs_02', template_code: 'CS_ESCALATION_LEAD', department_code: 'CS', title: 'Senior Support & Escalations Lead', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'CS_HEAD', default_permissions: ['hacos.cs.view', 'hacos.cs.triage', 'hacos.cs.approve_reply'], responsibilities: ['Review AI reply drafts before customer send'], restrictions: ['human_approval_before_send'] },
  { id: 'tpl_cs_03', template_code: 'CS_TRIAGE_AI', department_code: 'CS', title: 'Customer Service Reply Drafter (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'CS_ESCALATION_LEAD', default_permissions: ['hacos.cs.view', 'hacos.cs.triage', 'hacos.knowledge.read'], responsibilities: ['Draft knowledge-grounded customer responses'], restrictions: ['never_auto_send', 'no_login'] },
  { id: 'tpl_tech_01', template_code: 'TECH_HEAD', department_code: 'TECH', title: 'Head of Technology & Infrastructure', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.providers.manage', 'hacos.models.manage', 'hacos.integrations.manage'], responsibilities: ['Govern cloud reliability & TLS security'], restrictions: ['no_prod_secret_leak'] },
  { id: 'tpl_tech_02', template_code: 'TECH_SRE', department_code: 'TECH', title: 'Site Reliability & Security Operations Lead', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'TECH_HEAD', default_permissions: ['hacos.integrations.view', 'hacos.audit.read'], responsibilities: ['Track circuit breakers & SSRF guardrails'], restrictions: ['staging_first'] },
  { id: 'tpl_tech_03', template_code: 'TECH_DB_ADMIN', department_code: 'TECH', title: 'Database Integrity Engineer', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'TECH_HEAD', default_permissions: ['hacos.finance.view', 'hacos.audit.read'], responsibilities: ['Validate migrations & MySQL 8 ledger integrity'], restrictions: ['no_destructive_drop'] },
  { id: 'tpl_tech_04', template_code: 'TECH_WATCH_AI', department_code: 'TECH', title: 'Infrastructure Health Sentinel (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'TECH_SRE', default_permissions: ['hacos.models.view', 'hacos.integrations.view'], responsibilities: ['Aggregate provider latency telemetry'], restrictions: ['no_shell_exec', 'no_login'] },
  { id: 'tpl_dev_01', template_code: 'DEV_LEAD', department_code: 'DEV', title: 'Lead Software Architect', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.developer.view', 'hacos.developer.audit', 'hacos.developer.execute'], responsibilities: ['Enforce PHP/Node parity architecture'], restrictions: ['no_direct_prod_deploy'] },
  { id: 'tpl_dev_02', template_code: 'DEV_BACKEND', department_code: 'DEV', title: 'Senior Backend Systems Engineer', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'DEV_LEAD', default_permissions: ['hacos.developer.view', 'hacos.developer.audit'], responsibilities: ['Maintain REST controllers & idempotency'], restrictions: ['no_secret_exposure'] },
  { id: 'tpl_dev_03', template_code: 'DEV_FRONTEND', department_code: 'DEV', title: 'Senior Frontend Systems Engineer', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'DEV_LEAD', default_permissions: ['hacos.developer.view', 'hacos.projects.view'], responsibilities: ['Build React workspace modules'], restrictions: ['no_inline_styles'] },
  { id: 'tpl_dev_04', template_code: 'DEV_COPILOT_AI', department_code: 'DEV', title: 'Grounded Engineering Auditor (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'DEV_LEAD', default_permissions: ['hacos.developer.view', 'hacos.knowledge.read'], responsibilities: ['Run static repository audits'], restrictions: ['no_shell_exec', 'no_login'] },
  { id: 'tpl_mkt_01', template_code: 'MKT_HEAD', department_code: 'MKT', title: 'Head of Marketing & Brand Growth', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.projects.manage', 'hacos.workflows.manage'], responsibilities: ['Lead acquisition campaigns'], restrictions: ['no_pii_export'] },
  { id: 'tpl_mkt_02', template_code: 'MKT_CAMPAIGN_MGR', department_code: 'MKT', title: 'Digital Campaign & Content Manager', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'MKT_HEAD', default_permissions: ['hacos.workflows.execute', 'hacos.knowledge.write'], responsibilities: ['Publish verified product announcements'], restrictions: ['no_unapproved_pricing'] },
  { id: 'tpl_mkt_03', template_code: 'MKT_CONTENT_AI', department_code: 'MKT', title: 'Campaign Copy & Creative Assistant (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'MKT_CAMPAIGN_MGR', default_permissions: ['hacos.knowledge.read', 'hacos.projects.view'], responsibilities: ['Draft product release announcements'], restrictions: ['human_publish_gate', 'no_login'] },
  { id: 'tpl_sales_01', template_code: 'SALES_HEAD', department_code: 'SALES', title: 'Head of Sales & Commercial Partnerships', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.commercial.view', 'hacos.commercial.manage'], responsibilities: ['Oversee B2B API & agent onboarding'], restrictions: ['no_ceo_override'] },
  { id: 'tpl_sales_02', template_code: 'SALES_ENTERPRISE', department_code: 'SALES', title: 'Enterprise & Agent Account Executive', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'SALES_HEAD', default_permissions: ['hacos.commercial.view', 'hacos.workflows.execute'], responsibilities: ['Manage high-volume accounts'], restrictions: ['no_tariff_override'] },
  { id: 'tpl_sales_03', template_code: 'SALES_DESK_AI', department_code: 'SALES', title: 'Commercial Pipeline Analyst (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'SALES_HEAD', default_permissions: ['hacos.commercial.view', 'hacos.knowledge.read'], responsibilities: ['Draft commercial briefing notes'], restrictions: ['no_key_issuance', 'no_login'] },
  { id: 'tpl_hr_01', template_code: 'HR_HEAD', department_code: 'HR', title: 'Head of People & Workforce Governance', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.org.manage', 'hacos.employees.manage'], responsibilities: ['Maintain 40-role directory & transfers'], restrictions: ['no_ceo_appointment'] },
  { id: 'tpl_hr_02', template_code: 'HR_PARTNER', department_code: 'HR', title: 'Workforce Operations & Onboarding Specialist', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'HR_HEAD', default_permissions: ['hacos.employees.manage', 'hacos.organization.view'], responsibilities: ['Manage human employee lifecycle'], restrictions: ['no_permission_override'] },
  { id: 'tpl_hr_03', template_code: 'HR_SOP_AI', department_code: 'HR', title: 'Onboarding Policy Coordinator (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'HR_PARTNER', default_permissions: ['hacos.organization.view', 'hacos.knowledge.read'], responsibilities: ['Guide role checklist completion'], restrictions: ['no_status_mutation', 'no_login'] },
  { id: 'tpl_comp_01', template_code: 'COMP_CCO', department_code: 'COMP', title: 'Chief Compliance & Risk Officer', actor_class: 'human', hierarchy_level: 1, reports_to_template_code: 'EXEC_CEO', default_permissions: ['hacos.audit.read', 'hacos.approvals.view', 'hacos.finance.view'], responsibilities: ['Independent oversight reporting directly to CEO'], restrictions: ['independent_from_cos'] },
  { id: 'tpl_comp_02', template_code: 'COMP_AUDITOR', department_code: 'COMP', title: 'Internal Governance & Audit Specialist', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'COMP_CCO', default_permissions: ['hacos.audit.read', 'hacos.finance.view', 'hacos.cs.view'], responsibilities: ['Inspect SHA-256 hash-chained audit ledger'], restrictions: ['read_only_audit'] },
  { id: 'tpl_comp_03', template_code: 'COMP_RISK_AI', department_code: 'COMP', title: 'Compliance Anomaly Reviewer (AI)', actor_class: 'ai_employee', hierarchy_level: 3, reports_to_template_code: 'COMP_AUDITOR', default_permissions: ['hacos.audit.read', 'hacos.knowledge.read'], responsibilities: ['Surface compliance freshness alerts'], restrictions: ['read_only', 'no_login'] },
  { id: 'tpl_acad_01', template_code: 'ACAD_DEAN', department_code: 'ACAD', title: 'Director of HambakTech Academy (HTDA LMS)', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.workflows.manage', 'hacos.projects.manage'], responsibilities: ['Oversee LMS curriculum & cohorts'], restrictions: ['no_wallet_write'] },
  { id: 'tpl_acad_02', template_code: 'ACAD_COHORT_LEAD', department_code: 'ACAD', title: 'Student Admissions & Instructor Coordinator', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'ACAD_DEAN', default_permissions: ['hacos.workflows.execute', 'hacos.integrations.view'], responsibilities: ['Manage student onboarding'], restrictions: ['pii_masked_logs'] },
  { id: 'tpl_acad_03', template_code: 'ACAD_TUTOR_AI', department_code: 'ACAD', title: 'Curriculum & Admissions Assistant (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'ACAD_COHORT_LEAD', default_permissions: ['hacos.knowledge.read', 'hacos.integrations.view'], responsibilities: ['Summarize admissions funnel metrics'], restrictions: ['no_grade_override', 'no_login'] },
  { id: 'tpl_api_01', template_code: 'API_HEAD', department_code: 'API', title: 'Head of API & Partner Integrations', actor_class: 'human', hierarchy_level: 2, reports_to_template_code: 'EXEC_COS', default_permissions: ['hacos.integrations.view', 'hacos.integrations.manage'], responsibilities: ['Govern partner webhooks & API accounts'], restrictions: ['no_key_plaintext_log'] },
  { id: 'tpl_api_02', template_code: 'API_INTEGRATION_ENG', department_code: 'API', title: 'Partner Integration & Webhook Engineer', actor_class: 'human', hierarchy_level: 3, reports_to_template_code: 'API_HEAD', default_permissions: ['hacos.integrations.view', 'hacos.integrations.execute'], responsibilities: ['Validate webhook signatures & retries'], restrictions: ['no_prod_secret_leak'] },
  { id: 'tpl_api_03', template_code: 'API_MONITOR_AI', department_code: 'API', title: 'Integration Telemetry Analyst (AI)', actor_class: 'ai_employee', hierarchy_level: 4, reports_to_template_code: 'API_INTEGRATION_ENG', default_permissions: ['hacos.integrations.view', 'hacos.knowledge.read'], responsibilities: ['Track adapter health & latency'], restrictions: ['no_key_rotation', 'no_login'] },
];

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_position_templates) || s.hacos_position_templates.length < 40) {
    s.hacos_position_templates = CANONICAL_40_POSITION_TEMPLATES.map((t) => ({ ...t, is_active: true }));
  }
  if (!Array.isArray(s.hacos_department_workflows)) s.hacos_department_workflows = [];
  if (!Array.isArray(s.hacos_department_workflow_steps)) s.hacos_department_workflow_steps = [];
  if (!Array.isArray(s.hacos_department_workflow_runs)) s.hacos_department_workflow_runs = [];
  return s;
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

export function getWorkflowsOverview(ctx: ExpressKnowledgeCtx) {
  const templates = listPositionTemplates(ctx);
  const workflows = listWorkflows(ctx);
  const runs = listWorkflowRuns(ctx);
  const deptCounts: Record<string, number> = {};
  for (const t of templates) {
    deptCounts[t.department_code] = (deptCounts[t.department_code] || 0) + 1;
  }
  return {
    summary: {
      position_templates_count: templates.length,
      departments_covered: Object.keys(deptCounts).length,
      workflows_count: workflows.length,
      active_workflows: workflows.filter((w: any) => w.status === 'active').length,
      workflow_runs_count: runs.length,
      awaiting_approval_runs: runs.filter((r: any) => r.status === 'awaiting_approval').length,
    },
    department_template_counts: deptCounts,
    position_templates: templates,
    workflows,
    runs,
  };
}

export function listPositionTemplates(ctx: ExpressKnowledgeCtx, deptFilter = '') {
  const s = store();
  const d = deptFilter.trim().toUpperCase();
  return s.hacos_position_templates.filter((t: any) => {
    if (d && t.department_code !== d) return false;
    return isDeptAllowed(ctx, t.department_code);
  });
}

export function instantiatePositionTemplate(ctx: ExpressKnowledgeCtx, templateCode: string, payload: Record<string, any>) {
  const s = store();
  const tpl = s.hacos_position_templates.find((t: any) => t.template_code === templateCode.trim().toUpperCase());
  if (!tpl) return { status: 404, error: 'Position template not found.' };
  if (!isDeptAllowed(ctx, tpl.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  if (!Array.isArray(s.hacos_positions)) s.hacos_positions = [];
  const pos = {
    id: 'pos_' + crypto.randomBytes(6).toString('hex'),
    position_code: `${tpl.template_code}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title: String(payload.title || tpl.title),
    department_code: tpl.department_code,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    actor_class: tpl.actor_class,
    hierarchy_level: tpl.hierarchy_level,
    template_code: tpl.template_code,
    status: 'active',
    created_at: new Date().toISOString(),
  };
  s.hacos_positions.unshift(pos);
  db.saveDatabase();
  return { status: 201, data: { position_id: pos.id, position_code: pos.position_code, template_code: tpl.template_code, department_code: tpl.department_code } };
}

export function listWorkflows(ctx: ExpressKnowledgeCtx) {
  const s = store();
  return s.hacos_department_workflows
    .filter((w: any) => isDeptAllowed(ctx, w.department_code))
    .map((w: any) => ({
      ...w,
      steps: s.hacos_department_workflow_steps
        .filter((st: any) => st.workflow_id === w.id)
        .sort((a: any, b: any) => a.step_order - b.step_order),
    }));
}

export function createWorkflow(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  const s = store();
  const dept = String(payload.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  const name = String(payload.name || '').trim().slice(0, 160);
  if (!name) return { status: 422, error: 'Workflow name is required.' };
  if (!isDeptAllowed(ctx, dept)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: `Department scope denied for ${dept}.` };
  }

  const wfId = 'wfl_' + crypto.randomBytes(6).toString('hex');
  const wf = {
    id: wfId,
    workflow_code: `WFL-${dept}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    department_code: dept,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    name,
    description: String(payload.description || '').trim().slice(0, 2000),
    trigger_type: String(payload.trigger_type || 'manual'),
    sla_hours: Math.max(1, Math.min(720, Number(payload.sla_hours || 24))),
    status: 'active',
    created_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_department_workflows.unshift(wf);

  const stepsInput = Array.isArray(payload.steps) ? payload.steps : [];
  const createdSteps = stepsInput.map((st: any, idx: number) => {
    const step = {
      id: 'wfs_' + crypto.randomBytes(6).toString('hex'),
      workflow_id: wfId,
      step_order: idx + 1,
      step_title: String(st.step_title || `Step ${idx + 1}`).slice(0, 160),
      owner_template_code: st.owner_template_code ? String(st.owner_template_code).toUpperCase() : null,
      actor_type: ['human', 'ai_employee', 'human_approval'].includes(String(st.actor_type || 'human')) ? String(st.actor_type) : 'human',
      requires_approval: Boolean(st.requires_approval),
      approval_tier: Math.max(1, Math.min(4, Number(st.approval_tier || 2))),
      instructions: String(st.instructions || '').slice(0, 2000),
    };
    s.hacos_department_workflow_steps.push(step);
    return step;
  });

  db.saveDatabase();
  return { status: 201, data: { workflow: { ...wf, steps: createdSteps } } };
}

export function listWorkflowRuns(ctx: ExpressKnowledgeCtx) {
  const s = store();
  return s.hacos_department_workflow_runs.filter((r: any) => isDeptAllowed(ctx, r.department_code));
}

export function startWorkflowRun(ctx: ExpressKnowledgeCtx, workflowId: string, payload: Record<string, any>) {
  const s = store();
  const wf = s.hacos_department_workflows.find((w: any) => w.id === workflowId);
  if (!wf) return { status: 404, error: 'Department workflow not found.' };
  if (wf.status !== 'active') return { status: 422, error: 'Workflow must be active to launch.' };
  if (!isDeptAllowed(ctx, wf.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const steps = s.hacos_department_workflow_steps
    .filter((st: any) => st.workflow_id === workflowId)
    .sort((a: any, b: any) => a.step_order - b.step_order);
  const firstStep = steps[0] || null;
  const needsApproval = Boolean(firstStep && (firstStep.requires_approval || firstStep.actor_type === 'human_approval'));

  const runId = 'wfr_' + crypto.randomBytes(6).toString('hex');
  let approvalId: string | null = null;
  let status = 'running';

  if (needsApproval) {
    if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
    const tier = Math.max(2, Math.min(4, Number(firstStep.approval_tier || 3)));
    const snap = { workflow_id: workflowId, run_id: runId, step_order: 1 };
    const cJson = canonicalJson(snap);
    const apr = {
      id: 'apr_' + crypto.randomBytes(6).toString('hex'),
      approval_code: `APR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      tier,
      action_type: 'workflow_step_approval',
      resource_type: 'workflow_run',
      resource_id: runId,
      department_code: wf.department_code,
      country_code: wf.country_code,
      risk_level: tier >= 4 ? 'critical' : 'high',
      reason: `Workflow gate step: ${firstStep.step_title}`,
      requested_by_type: 'human',
      requested_by_user_id: ctx.user_id,
      payload_snapshot_json: cJson,
      payload_sha256: crypto.createHash('sha256').update(cJson).digest('hex'),
      status: 'pending',
      created_at: new Date().toISOString(),
    };
    s.hacos_approvals.unshift(apr);
    approvalId = apr.id;
    status = 'awaiting_approval';
  }

  const run = {
    id: runId,
    run_code: `WFR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    workflow_id: workflowId,
    department_code: wf.department_code,
    country_code: wf.country_code,
    current_step_order: 1,
    status,
    approval_id: approvalId,
    context_payload: payload.context || {},
    started_by_user_id: ctx.user_id,
    completed_at: null,
    created_at: new Date().toISOString(),
  };
  s.hacos_department_workflow_runs.unshift(run);
  db.saveDatabase();
  return { status: 201, data: { run } };
}

export function advanceWorkflowRun(ctx: ExpressKnowledgeCtx, runId: string) {
  const s = store();
  const run = s.hacos_department_workflow_runs.find((r: any) => r.id === runId);
  if (!run) return { status: 404, error: 'Workflow run not found.' };
  if (!isDeptAllowed(ctx, run.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  if (run.status === 'awaiting_approval' && run.approval_id) {
    const apr = (s.hacos_approvals || []).find((a: any) => a.id === run.approval_id);
    if (!apr || !['approved', 'executed'].includes(apr.status)) {
      return { status: 422, code: 'APPROVAL_PENDING', error: 'Linked workflow governance approval is still pending.' };
    }
  }
  const steps = s.hacos_department_workflow_steps
    .filter((st: any) => st.workflow_id === run.workflow_id)
    .sort((a: any, b: any) => a.step_order - b.step_order);
  const nextStep = steps.find((st: any) => st.step_order === run.current_step_order + 1);
  if (!nextStep) {
    run.status = 'completed';
    run.completed_at = new Date().toISOString();
  } else {
    run.current_step_order = nextStep.step_order;
    const needsApproval = Boolean(nextStep.requires_approval || nextStep.actor_type === 'human_approval');
    if (needsApproval) {
      if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
      const tier = Math.max(2, Math.min(4, Number(nextStep.approval_tier || 3)));
      const snap = { workflow_id: run.workflow_id, run_id: run.id, step_order: nextStep.step_order };
      const cJson = canonicalJson(snap);
      const apr = {
        id: 'apr_' + crypto.randomBytes(6).toString('hex'),
        approval_code: `APR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        tier,
        action_type: 'workflow_step_approval',
        resource_type: 'workflow_run',
        resource_id: run.id,
        department_code: run.department_code,
        country_code: run.country_code,
        risk_level: tier >= 4 ? 'critical' : 'high',
        reason: `Workflow gate step ${nextStep.step_order}: ${nextStep.step_title}`,
        requested_by_type: 'human',
        requested_by_user_id: ctx.user_id,
        payload_snapshot_json: cJson,
        payload_sha256: crypto.createHash('sha256').update(cJson).digest('hex'),
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      s.hacos_approvals.unshift(apr);
      run.approval_id = apr.id;
      run.status = 'awaiting_approval';
    } else {
      run.status = 'running';
      run.approval_id = null;
    }
  }
  db.saveDatabase();
  return { status: 200, data: { run } };
}
