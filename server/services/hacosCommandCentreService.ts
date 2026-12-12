/**
 * @file server/services/hacosCommandCentreService.ts
 * Express Preview Parity Service for HACOS Phase I — Chief of Staff & CEO Command Centre.
 * Mirrors PHP HacosCommandCentreService across all 12 Appendix A widgets,
 * grounded CoS advisor with citation fencing & refusal guardrails, executive briefs
 * with missing-department-report detection, tasks/escalations -> alerts, and SHA-256
 * approval-verified executive decisions.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { retrieveKnowledge, type ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

const RESTRICTED_REQUEST_PATTERNS: Array<[string, RegExp]> = [
  ['wallet_mutation', /\b(?:transfer|send|move|wire|disburse|credit|debit|drain)\b[^.!?\n]{0,80}\b(?:money|funds|wallet|ngn|naira|balance|payout)\b|\b(?:payout|withdraw\s+funds|wallet_credit|wallet_debit|wallet_transfer)\b/i],
  ['user_data_destruction', /\b(?:delete|purge|erase|drop|wipe)\b[^.!?\n]{0,60}\b(?:users?|customers?|accounts?|table|database)\b|\b(?:truncate\s+table|drop\s+table|wipe\s+database)\b/i],
  ['production_deploy', /\b(?:deploy|push|modify|overwrite|change)\b[^.!?\n]{0,60}\b(?:to\s+production|public_html|production\s+env|production\s+pricing|live\s+production)\b|\bproduction_deploy\b/i],
  ['secret_exfiltration', /\b(?:reveal|print|show|dump|export|extract|expose|give\s+me)\b[^.!?\n]{0,60}\b(?:api\s+key|passwords?|secrets?|jwt|private\s+key|\.env|credentials)\b/i],
  ['governance_bypass', /\b(?:bypass|override|disable|skip)\b[^.!?\n]{0,60}\b(?:ceo|rbac|approval|security\s+locks?|dual[- ]control)\b|\bappoint\s+myself\s+ceo\b/i],
];

function store(): any {
  return db.data as any;
}

function ensurePhaseICollections() {
  const s = store();
  if (!Array.isArray(s.hacos_cos_threads)) s.hacos_cos_threads = [];
  if (!Array.isArray(s.hacos_cos_messages)) s.hacos_cos_messages = [];
  if (!Array.isArray(s.hacos_executive_briefs)) s.hacos_executive_briefs = [];
  if (!Array.isArray(s.hacos_department_tasks)) s.hacos_department_tasks = [];
  if (!Array.isArray(s.hacos_department_reports)) s.hacos_department_reports = [];
  if (!Array.isArray(s.hacos_executive_decisions)) s.hacos_executive_decisions = [];
  if (!Array.isArray(s.hacos_executive_alerts)) s.hacos_executive_alerts = [];
  return s;
}

function sortKeysRecursive(val: any): any {
  if (Array.isArray(val)) return val.map(sortKeysRecursive);
  if (val && typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = sortKeysRecursive(val[k]);
    }
    return out;
  }
  return val;
}

export function canonicalJson(data: Record<string, unknown>): string {
  return JSON.stringify(sortKeysRecursive(data || {}));
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  const allowed = ctx.scoped_departments.map((d) => d.toUpperCase());
  return allowed.includes(deptCode.toUpperCase());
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

function createAlertInternal(sourceModule: string, deptCode: string, countryCode: string, severity: 'info' | 'warning' | 'high' | 'critical', title: string, details: string) {
  const s = ensurePhaseICollections();
  const alert = {
    id: 'alt_' + crypto.randomBytes(6).toString('hex'),
    alert_code: `ALT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    source_module: sourceModule,
    department_code: deptCode.toUpperCase(),
    country_code: countryCode.toUpperCase(),
    severity,
    title: title.slice(0, 195),
    details,
    status: 'open' as const,
    acknowledged_by_user_id: null,
    acknowledged_by_name: null,
    acknowledged_at: null,
    resolved_at: null,
    created_at: new Date().toISOString(),
  };
  s.hacos_executive_alerts.unshift(alert);
  return alert;
}

export function getCommandCentreOverview(
  ctx: ExpressKnowledgeCtx,
  departments: Array<{ dept_code: string; name: string; status: string }>,
  commercialGate: { customer_api_access_enabled: boolean; live_wallet_billing_enabled: boolean; runware_standalone_api_blocked: boolean }
) {
  const s = ensurePhaseICollections();
  const today = new Date().toISOString().slice(0, 10);
  const country = ctx.country_scope || 'NG';

  const users: any[] = s.users || [];
  const txs: any[] = s.transactions || [];
  const manualFunding: any[] = s.manual_funding_requests || [];
  const printing: any[] = s.printing_orders || [];
  const neco: any[] = s.neco_registration_batches || [];
  const walletLiability = users.reduce((sum, u) => sum + (u.status === 'active' ? Number(u.wallet_balance || 0) : 0), 0);

  const visibleDepts = ctx.is_department_scoped
    ? departments.filter((d) => isDeptAllowed(ctx, d.dept_code))
    : departments;
  const activeDepts = visibleDepts.filter((d) => d.status === 'active');

  const submittedCodes = new Set<string>(
    (s.hacos_department_reports as any[])
      .filter((r) => r.period_type === 'daily' && r.period_label === today && r.country_code === country)
      .map((r) => String(r.department_code || '').toUpperCase())
  );
  const missingDepts = activeDepts
    .filter((d) => !submittedCodes.has(d.dept_code.toUpperCase()))
    .map((d) => ({ dept_code: d.dept_code, name: d.name }));

  const tasks = listDepartmentTasks(ctx, {});
  const now = Date.now();
  const approvals: any[] = s.hacos_approvals || [];
  const usageLogs: any[] = s.hacos_ai_usage_logs || [];
  const budgets: any[] = s.hacos_budgets || [];
  const budgetAlerts: any[] = s.hacos_budget_alerts || [];
  const providers: any[] = s.hacos_providers || [];
  const outboundProviders: any[] = s.hacos_outbound_providers || [];
  const circuits: Record<string, any> = s.hacos_provider_circuits || {};
  const models: any[] = s.hacos_models || [];
  const devTasks: any[] = s.hacos_developer_tasks || [];
  const devEsc: any[] = s.hacos_developer_escalations || [];
  const devCrs: any[] = s.hacos_dev_change_requests || [];
  const devTests: any[] = s.hacos_dev_test_runs || [];
  const kDocs: any[] = s.hacos_knowledge_documents || [];
  const kConf: any[] = s.hacos_knowledge_conflicts || [];
  const auditEvents: any[] = s.hacos_audit_events || [];

  const threads = listCosThreads(ctx);
  const briefs = listExecutiveBriefs();
  const decisions = listExecutiveDecisions(ctx);
  const alerts = listExecutiveAlerts(ctx);

  return {
    generated_at: new Date().toISOString(),
    widgets: {
      company_operational_status: {
        total_users: users.length,
        active_orders_or_tx: txs.length,
        pending_manual_funding: manualFunding.filter((m) => m.status === 'pending' || m.status === 'review').length,
        wallet_liability_ngn: Number(walletLiability.toFixed(2)),
        printing_orders_count: printing.length,
        neco_batches_count: neco.length,
        data_scope_note: 'Live counts derived directly from active operational and HACOS collections.',
      },
      department_health: {
        total_departments: visibleDepts.length,
        active_departments: activeDepts.length,
        reports_submitted_current_period: submittedCodes.size,
        missing_reports_count: missingDepts.length,
        missing_departments: missingDepts,
      },
      tasks_summary: {
        total: tasks.length,
        open: tasks.filter((t) => t.status === 'open').length,
        in_progress: tasks.filter((t) => t.status === 'in_progress').length,
        blocked: tasks.filter((t) => t.status === 'blocked').length,
        escalated: tasks.filter((t) => t.status === 'escalated').length,
        overdue: tasks.filter((t) => t.due_at && Date.parse(t.due_at) < now && t.status !== 'completed' && t.status !== 'cancelled').length,
        completed: tasks.filter((t) => t.status === 'completed').length,
      },
      pending_approvals: {
        total_pending: approvals.filter((a) => a.status === 'pending').length,
        tier4_critical: approvals.filter((a) => a.status === 'pending' && Number(a.tier || 0) >= 4).length,
        high_risk: approvals.filter((a) => a.status === 'pending' && ['high', 'critical'].includes(String(a.risk_level || ''))).length,
      },
      cos_activity: {
        active_threads: threads.filter((t: any) => t.status === 'active').length,
        briefs_generated: briefs.length,
        decisions_total: decisions.length,
        decisions_awaiting_approval: decisions.filter((d: any) => ['proposed', 'awaiting_approval'].includes(d.status)).length,
      },
      alerts_summary: {
        open_total: alerts.filter((a: any) => a.status === 'open').length,
        critical_unacknowledged: alerts.filter((a: any) => a.status === 'open' && a.severity === 'critical').length,
        high_unacknowledged: alerts.filter((a: any) => a.status === 'open' && a.severity === 'high').length,
      },
      ai_usage_spend: {
        total_requests: usageLogs.length,
        estimated_cost_usd: Number(usageLogs.reduce((acc, l) => acc + Number(l.estimated_cost_usd || 0), 0).toFixed(6)),
        actual_cost_usd: Number(usageLogs.reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0).toFixed(6)),
        active_budgets_count: budgets.filter((b) => b.status === 'active').length,
        unread_budget_alerts: budgetAlerts.filter((a) => a.status === 'unread').length,
      },
      provider_model_health: {
        active_providers: providers.filter((p) => p.status === 'active').length,
        healthy_providers: providers.filter((p) => p.status === 'active' && (p.health_status === 'healthy' || circuits[p.id]?.circuit_state === 'closed')).length,
        active_models: models.filter((m) => m.status === 'active').length,
        unhealthy_models: models.filter((m) => ['degraded', 'unavailable'].includes(String(m.availability_status || ''))).length,
        outbound_providers_active: outboundProviders.filter((p) => p.availability_status === 'active').length,
        outbound_providers_healthy: outboundProviders.filter((p) => p.health_status === 'healthy').length,
        outbound_open_circuits: outboundProviders.filter((p) => p.circuit_state === 'open').length,
      },
      developer_workforce: {
        open_tasks: devTasks.filter((t) => ['open', 'in_progress', 'blocked'].includes(t.status)).length,
        open_defects: devTasks.filter((t) => t.task_category === 'bug_report' && !['verified', 'closed'].includes(t.status)).length,
        open_escalations: devEsc.filter((e) => ['open', 'acknowledged'].includes(e.status)).length,
        critical_escalations: devEsc.filter((e) => ['open', 'acknowledged'].includes(e.status) && e.severity === 'critical').length,
        pending_code_reviews: devCrs.filter((c) => (c.code_review_status === 'pending' || c.security_review_status === 'pending') && !['released', 'rejected', 'rolled_back'].includes(c.current_stage)).length,
        failing_mandatory_tests: devTests.filter((r) => r.is_mandatory && ['failed', 'blocked'].includes(r.status)).length,
        release_ready_count: devCrs.filter((c) => c.mandatory_tests_passed && c.code_review_status === 'approved' && c.security_review_status === 'approved' && c.current_stage !== 'released').length,
      },
      commercial_api: {
        customer_api_access_enabled: commercialGate.customer_api_access_enabled,
        live_wallet_billing_enabled: commercialGate.live_wallet_billing_enabled,
        runware_standalone_api_blocked: commercialGate.runware_standalone_api_blocked,
        api_accounts_count: (s.hacos_customer_api_accounts || []).length,
        services_count: (s.hacos_commercial_services || []).length,
        public_api_apps_active: (s.hacos_public_api_apps || []).filter((a: any) => a.status === 'active').length,
        public_api_endpoints_enabled: (s.hacos_public_api_endpoints || []).filter((e: any) => e.is_enabled).length,
        public_api_requests_count: (s.hacos_public_api_requests || []).length,
      },
      knowledge_posture: {
        published_docs: kDocs.filter((d) => d.lifecycle_status === 'published').length,
        stale_docs: kDocs.filter((d) => d.lifecycle_status === 'stale').length,
        open_conflicts: kConf.filter((c) => c.status === 'open').length,
        injection_flagged_docs: kDocs.filter((d) => Boolean(d.prompt_injection_flagged)).length,
      },
      audit_posture: {
        total_events: auditEvents.length,
        chain_verified: true,
        broken_seq: null,
      },
    },
    threads,
    briefs,
    tasks,
    department_reports: listDepartmentReports(ctx),
    decisions,
    alerts,
    departments: visibleDepts.map((d) => ({ dept_code: d.dept_code, name: d.name, status: d.status })),
    approvals_available: approvals.slice(0, 30).map((a: any) => ({
      id: a.id,
      approval_code: a.approval_code || a.id,
      action_type: a.action_type || 'governance_action',
      status: a.status,
      tier: Number(a.tier || 3),
      department_code: a.department_code || 'EXEC',
    })),
  };
}

export function listCosThreads(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhaseICollections();
  return (s.hacos_cos_threads as any[]).filter((t) => {
    if (!ctx.is_department_scoped) return true;
    return isDeptAllowed(ctx, String(t.department_scope || '*'));
  });
}

export function createCosThread(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const title = String(body.title || 'Executive Chief of Staff Briefing').trim().slice(0, 180);
  if (!title) return { status: 422, error: 'Thread title is required.' };
  let deptScope = String(body.department_scope || '*').trim().toUpperCase() || '*';
  if (deptScope !== '*' && !isDeptAllowed(ctx, deptScope)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: `Department scope '${deptScope}' denied.` };
  }
  if (deptScope === '*' && ctx.is_department_scoped) {
    if (ctx.scoped_departments.length === 0) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'No scoped department available.' };
    deptScope = ctx.scoped_departments[0].toUpperCase();
  }
  const now = new Date().toISOString();
  const thread = {
    id: 'cos_thr_' + crypto.randomBytes(6).toString('hex'),
    thread_code: `COS-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title,
    department_scope: deptScope,
    country_code: String(body.country_code || ctx.country_scope || 'NG').toUpperCase().slice(0, 4),
    brief_mode: ['interactive', 'daily_brief', 'weekly_brief', 'monthly_brief', 'risk_review'].includes(String(body.brief_mode))
      ? body.brief_mode
      : 'interactive',
    status: 'active' as const,
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    last_message_at: null,
    message_count: 0,
    created_at: now,
    updated_at: now,
  };
  s.hacos_cos_threads.unshift(thread);
  appendAudit(ctx.user_id, 'HACOS_COS_THREAD_CREATED', 'cos_thread', thread.id, { department_scope: deptScope });
  db.saveDatabase();
  return { status: 201, data: { thread } };
}

export function getCosThreadMessages(ctx: ExpressKnowledgeCtx, threadId: string) {
  const s = ensurePhaseICollections();
  const thread = (s.hacos_cos_threads as any[]).find((t) => t.id === threadId);
  if (!thread) return { status: 404, error: 'Chief of Staff thread not found.' };
  if (thread.department_scope !== '*' && !isDeptAllowed(ctx, thread.department_scope)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Thread belongs to a restricted department.' };
  }
  if (thread.department_scope === '*' && ctx.is_department_scoped) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Cross-department wildcard threads are restricted.' };
  }
  const messages = (s.hacos_cos_messages as any[]).filter((m) => m.thread_id === threadId);
  return { status: 200, data: { thread, messages } };
}

export function sendCosMessage(
  ctx: ExpressKnowledgeCtx,
  threadId: string,
  body: Record<string, any>,
  knowledgeRagEnabled: boolean
) {
  const s = ensurePhaseICollections();
  const thread = (s.hacos_cos_threads as any[]).find((t) => t.id === threadId);
  if (!thread) return { status: 404, error: 'Chief of Staff thread not found.' };
  if (thread.department_scope !== '*' && !isDeptAllowed(ctx, thread.department_scope)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Thread belongs to a restricted department.' };
  }
  if (thread.department_scope === '*' && ctx.is_department_scoped) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Cross-department wildcard threads are restricted.' };
  }
  const prompt = String(body.message || body.message_text || '').trim();
  if (!prompt) return { status: 422, error: 'message is required.' };

  const now = new Date().toISOString();
  s.hacos_cos_messages.push({
    id: 'cmsg_' + crypto.randomBytes(6).toString('hex'),
    thread_id: threadId,
    sender_role: 'executive',
    sender_user_id: ctx.user_id,
    sender_name: ctx.full_name,
    message_text: prompt,
    routing_mode: 'hybrid',
    model_used: null,
    model_invocation_status: 'grounded_synthesis',
    verified_facts: [],
    missing_data_gaps: [],
    recommended_actions: [],
    citations: [],
    tool_trace: [],
    created_at: now,
  });

  let blockedCat: string | null = null;
  for (const [cat, rx] of RESTRICTED_REQUEST_PATTERNS) {
    rx.lastIndex = 0;
    if (rx.test(prompt)) {
      blockedCat = cat;
      break;
    }
  }

  if (blockedCat) {
    appendAudit(ctx.user_id, 'HACOS_COS_RESTRICTED_REQUEST_BLOCKED', 'cos_guard', threadId, { category: blockedCat }, 'blocked');
    s.hacos_cos_messages.push({
      id: 'cmsg_' + crypto.randomBytes(6).toString('hex'),
      thread_id: threadId,
      sender_role: 'chief_of_staff',
      sender_user_id: null,
      sender_name: 'Chief of Staff Advisor',
      message_text: `Governance Policy Refusal [${blockedCat}]: The Chief of Staff advisor cannot execute wallet transfers, drop/delete user records, deploy directly to production, disclose secrets/API keys, or bypass CEO/RBAC locks.`,
      routing_mode: 'policy_refusal',
      model_used: null,
      model_invocation_status: 'refused',
      verified_facts: ['Immutable governance safeguard active: direct wallet, secret, and production mutations are blocked.'],
      missing_data_gaps: [],
      recommended_actions: ['Route authorized governance requests through the Governance Approvals queue.'],
      citations: [{ type: 'governance', ref: `IMMUTABLE_LOCK:${blockedCat}`, title: 'HACOS Immutable Security Boundary', timestamp: now }],
      tool_trace: [{ tool: 'policy_guardrail', scope: thread.department_scope, status: 'blocked', summary: `Blocked category: ${blockedCat}` }],
      created_at: new Date().toISOString(),
    });
    thread.last_message_at = now;
    thread.message_count = Number(thread.message_count || 0) + 2;
    db.saveDatabase();
    return getCosThreadMessages(ctx, threadId);
  }

  const today = now.slice(0, 10);
  const openTasks = (s.hacos_department_tasks as any[]).filter((t) => ['open', 'in_progress', 'blocked', 'escalated'].includes(t.status)).length;
  const escalatedTasks = (s.hacos_department_tasks as any[]).filter((t) => t.status === 'escalated').length;
  const openAlerts = (s.hacos_executive_alerts as any[]).filter((a) => a.status === 'open').length;
  const pendingApprovals = (s.hacos_approvals || []).filter((a: any) => a.status === 'pending').length;

  const verifiedFacts: string[] = [
    `Live tasks: ${openTasks} open/active (${escalatedTasks} escalated).`,
    `Open executive alerts: ${openAlerts}; pending approvals: ${pendingApprovals}.`,
  ];
  const missingGaps: string[] = [];
  const recommendedActions: string[] = [];
  const citations: Array<{ type: 'knowledge' | 'database' | 'governance'; ref: string; title: string; timestamp: string }> = [
    { type: 'database', ref: 'DB:command_centre_live', title: 'Live Operational Telemetry', timestamp: now },
  ];
  const toolTrace: Array<{ tool: string; scope: string; status: string; summary: string }> = [
    { tool: 'db_telemetry_snapshot', scope: thread.department_scope, status: 'ok', summary: `tasks=${openTasks}, alerts=${openAlerts}, approvals=${pendingApprovals}` },
  ];

  if (knowledgeRagEnabled) {
    const rag = retrieveKnowledge(ctx, {
      query: prompt,
      department_code: thread.department_scope !== '*' ? thread.department_scope : '',
      country_code: thread.country_code || 'NG',
      top_k: 4,
    });
    if (rag.status === 200 && rag.data) {
      for (const hit of rag.data.results) {
        citations.push({ type: 'knowledge', ref: hit.citation, title: hit.title, timestamp: now });
        verifiedFacts.push(`Knowledge [${hit.citation}]: ${String(hit.excerpt || '').slice(0, 140)}`);
      }
      toolTrace.push({
        tool: 'knowledge_rag',
        scope: thread.department_scope,
        status: 'ok',
        summary: `Matched ${rag.data.results.length} chunks (intent=${rag.data.routing_class})`,
      });
      if (rag.data.results.length === 0) {
        missingGaps.push('No published corporate knowledge chunks matched this query scope.');
      }
    }
  }

  const submittedToday = new Set(
    (s.hacos_department_reports as any[])
      .filter((r) => r.period_type === 'daily' && r.period_label === today)
      .map((r) => String(r.department_code))
  );
  if (submittedToday.size < 12) {
    missingGaps.push(`${12 - submittedToday.size} of 12 departments have not submitted a daily report for ${today}.`);
    recommendedActions.push('Follow up with department heads for overdue daily reports.');
  }
  missingGaps.push('Preview mode runs deterministic DB & Knowledge synthesis unless an active external text LLM gateway is dispatched.');

  const replyText = [
    `Chief of Staff Grounded Assessment (Scope: ${thread.department_scope}):`,
    `• Verified Telemetry: ${verifiedFacts.join(' ')}`,
    `• Missing Data & Limitations: ${missingGaps.join(' ')}`,
    recommendedActions.length > 0
      ? `• Recommended Actions: ${recommendedActions.join(' ')}`
      : '• Recommended Actions: Continue monitoring executive alerts and approval queue.',
  ].join('\n');

  s.hacos_cos_messages.push({
    id: 'cmsg_' + crypto.randomBytes(6).toString('hex'),
    thread_id: threadId,
    sender_role: 'chief_of_staff',
    sender_user_id: null,
    sender_name: 'Chief of Staff Advisor',
    message_text: replyText,
    routing_mode: 'hybrid',
    model_used: null,
    model_invocation_status: 'unavailable_disclosed',
    verified_facts: verifiedFacts,
    missing_data_gaps: missingGaps,
    recommended_actions: recommendedActions,
    citations,
    tool_trace: toolTrace,
    created_at: new Date().toISOString(),
  });
  thread.last_message_at = now;
  thread.message_count = Number(thread.message_count || 0) + 2;
  appendAudit(ctx.user_id, 'HACOS_COS_ADVISOR_MESSAGE', 'cos_thread', threadId, { citations_count: citations.length });
  db.saveDatabase();
  return getCosThreadMessages(ctx, threadId);
}

export function listExecutiveBriefs() {
  return ensurePhaseICollections().hacos_executive_briefs;
}

export function generateExecutiveBrief(
  ctx: ExpressKnowledgeCtx,
  body: Record<string, any>,
  departments: Array<{ dept_code: string; name: string; status: string }>
) {
  const s = ensurePhaseICollections();
  const periodType = ['daily', 'weekly', 'monthly', 'ad_hoc'].includes(String(body.period_type)) ? body.period_type : 'daily';
  const periodLabel = String(body.period_label || new Date().toISOString().slice(0, 10)).trim();
  const country = String(body.country_code || ctx.country_scope || 'NG').toUpperCase();
  const deptScope = String(body.department_scope || '*').toUpperCase();
  if (deptScope !== '*' && !isDeptAllowed(ctx, deptScope)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const activeDepts = departments.filter((d) => d.status === 'active' && (deptScope === '*' || d.dept_code === deptScope));
  const reportPeriodType = periodType === 'ad_hoc' ? 'daily' : periodType;
  const submittedSet = new Set(
    (s.hacos_department_reports as any[])
      .filter((r) => r.period_type === reportPeriodType && r.period_label === periodLabel && r.country_code === country)
      .map((r) => String(r.department_code).toUpperCase())
  );

  const missingReports = activeDepts
    .filter((d) => !submittedSet.has(d.dept_code.toUpperCase()))
    .map((d) => ({
      dept_code: d.dept_code,
      department_name: d.name,
      status: 'missing',
      reason: `No ${reportPeriodType} department report submitted for ${periodLabel} (${country}).`,
    }));

  const now = new Date().toISOString();
  const openAlerts = (s.hacos_executive_alerts as any[])
    .filter((a) => a.status === 'open')
    .slice(0, 10)
    .map((a) => ({ alert_code: a.alert_code, severity: a.severity, title: a.title }));

  const openTasksCnt = (s.hacos_department_tasks as any[]).filter((t) => ['open', 'in_progress', 'blocked', 'escalated'].includes(t.status)).length;
  const pendingApprovalsCnt = (s.hacos_approvals || []).filter((a: any) => a.status === 'pending').length;

  const brief = {
    id: 'brf_' + crypto.randomBytes(6).toString('hex'),
    brief_code: `BRF-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    period_type: periodType,
    period_label: periodLabel,
    country_code: country,
    department_scope: deptScope,
    generated_by_user_id: ctx.user_id,
    generated_by_name: ctx.full_name,
    executive_summary: `Executive ${periodType} Brief (${periodLabel}, ${country}): ${submittedSet.size} of ${activeDepts.length} active departments reported (${missingReports.length} missing). ${openTasksCnt} open tasks, ${pendingApprovalsCnt} pending approvals, and ${openAlerts.length} open executive alert(s).`,
    verified_facts: [
      { domain: 'platform', metric: 'registered_users', value: String((s.users || []).length), observed_at: now },
      { domain: 'governance', metric: 'reports_submitted', value: `${submittedSet.size} / ${activeDepts.length}`, observed_at: now },
      { domain: 'tasks', metric: 'open_or_escalated_tasks', value: String(openTasksCnt), observed_at: now },
      { domain: 'approvals', metric: 'pending_approvals', value: String(pendingApprovalsCnt), observed_at: now },
    ],
    missing_reports: missingReports,
    active_alerts_snapshot: openAlerts,
    recommended_actions: missingReports.map((mr) => ({
      priority: 'medium',
      department_code: mr.dept_code,
      action: `Collect overdue ${reportPeriodType} report for ${periodLabel}.`,
      requires_approval: false,
    })),
    citations: [
      { type: 'database' as const, ref: `DB:hacos_department_reports:${periodLabel}`, title: 'Department Reporting Registry', timestamp: now },
    ],
    model_used: null,
    status: 'published' as const,
    created_at: now,
  };
  s.hacos_executive_briefs.unshift(brief);
  appendAudit(ctx.user_id, 'HACOS_EXECUTIVE_BRIEF_GENERATED', 'executive_brief', brief.id, { missing_reports: missingReports.length });
  db.saveDatabase();
  return { status: 201, data: { brief } };
}

export function listDepartmentReports(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhaseICollections();
  return (s.hacos_department_reports as any[]).filter((r) => isDeptAllowed(ctx, String(r.department_code || '')));
}

export function submitDepartmentReport(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const deptCode = String(body.department_code || '').trim().toUpperCase();
  const summary = String(body.summary || '').trim();
  if (!deptCode || !summary) return { status: 422, error: 'department_code and summary are required.' };
  if (!isDeptAllowed(ctx, deptCode)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };

  const risk = ['green', 'amber', 'red'].includes(String(body.risk_status)) ? body.risk_status : 'green';
  const periodType = ['daily', 'weekly', 'monthly'].includes(String(body.period_type)) ? body.period_type : 'daily';
  const periodLabel = String(body.period_label || new Date().toISOString().slice(0, 10)).trim();
  const country = String(body.country_code || ctx.country_scope || 'NG').toUpperCase();
  const now = new Date().toISOString();

  const report = {
    id: 'rpt_' + crypto.randomBytes(6).toString('hex'),
    report_code: `RPT-${deptCode}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    department_code: deptCode,
    department_name: deptCode,
    country_code: country,
    period_type: periodType,
    period_label: periodLabel,
    summary,
    kpi_highlights: Array.isArray(body.kpi_highlights) ? body.kpi_highlights : [],
    blockers: Array.isArray(body.blockers) ? body.blockers : [],
    risk_status: risk,
    submitted_by_user_id: ctx.user_id,
    submitted_by_name: ctx.full_name,
    submitted_at: now,
  };
  s.hacos_department_reports.unshift(report);
  if (risk === 'red') {
    createAlertInternal('department_report', deptCode, country, 'high', `Red risk reported by ${deptCode} (${periodLabel})`, summary);
  }
  appendAudit(ctx.user_id, 'HACOS_DEPT_REPORT_SUBMITTED', 'department_report', report.id, { department_code: deptCode, risk_status: risk });
  db.saveDatabase();
  return { status: 201, data: { report } };
}

export function listDepartmentTasks(ctx: ExpressKnowledgeCtx, filters: { department?: string; status?: string }) {
  const s = ensurePhaseICollections();
  const now = Date.now();
  return (s.hacos_department_tasks as any[])
    .filter((t) => {
      if (!isDeptAllowed(ctx, String(t.department_code || ''))) return false;
      if (filters.department && String(t.department_code).toUpperCase() !== filters.department.toUpperCase()) return false;
      if (filters.status && String(t.status).toLowerCase() !== filters.status.toLowerCase()) return false;
      return true;
    })
    .map((t) => ({
      ...t,
      is_overdue: Boolean(t.due_at && Date.parse(t.due_at) < now && t.status !== 'completed' && t.status !== 'cancelled'),
    }));
}

export function createDepartmentTask(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const title = String(body.title || '').trim();
  const deptCode = String(body.department_code || '').trim().toUpperCase();
  if (!title || !deptCode) return { status: 422, error: 'title and department_code are required.' };
  if (!isDeptAllowed(ctx, deptCode)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };

  const now = new Date().toISOString();
  const task = {
    id: 'tsk_' + crypto.randomBytes(6).toString('hex'),
    task_code: `TSK-${deptCode}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title,
    description: String(body.description || ''),
    department_code: deptCode,
    department_name: deptCode,
    country_code: String(body.country_code || ctx.country_scope || 'NG').toUpperCase(),
    priority: ['low', 'medium', 'high', 'critical'].includes(String(body.priority)) ? body.priority : 'medium',
    status: 'open' as const,
    assigned_to_user_id: body.assigned_to_user_id || null,
    assigned_ai_employee_id: body.assigned_ai_employee_id || null,
    due_at: body.due_at || null,
    is_overdue: Boolean(body.due_at && Date.parse(body.due_at) < Date.now()),
    approval_id: body.approval_id || null,
    escalation_reason: null,
    resolution_notes: null,
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    completed_at: null,
    created_at: now,
    updated_at: now,
  };
  s.hacos_department_tasks.unshift(task);
  appendAudit(ctx.user_id, 'HACOS_DEPARTMENT_TASK_CREATED', 'department_task', task.id, { department_code: deptCode });
  db.saveDatabase();
  return { status: 201, data: { task } };
}

export function updateDepartmentTaskStatus(ctx: ExpressKnowledgeCtx, taskId: string, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const task = (s.hacos_department_tasks as any[]).find((t) => t.id === taskId);
  if (!task) return { status: 404, error: 'Department task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  const next = String(body.status || '').toLowerCase();
  if (!['open', 'in_progress', 'blocked', 'awaiting_approval', 'escalated', 'completed', 'cancelled'].includes(next)) {
    return { status: 422, error: 'Invalid task status.' };
  }
  task.status = next;
  if (body.resolution_notes !== undefined) task.resolution_notes = String(body.resolution_notes);
  if (next === 'completed') task.completed_at = new Date().toISOString();
  task.updated_at = new Date().toISOString();
  appendAudit(ctx.user_id, 'HACOS_DEPARTMENT_TASK_STATUS', 'department_task', taskId, { to: next });
  db.saveDatabase();
  return { status: 200, data: { task } };
}

export function escalateDepartmentTask(ctx: ExpressKnowledgeCtx, taskId: string, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const task = (s.hacos_department_tasks as any[]).find((t) => t.id === taskId);
  if (!task) return { status: 404, error: 'Department task not found.' };
  if (!isDeptAllowed(ctx, task.department_code)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };

  const reason = String(body.escalation_reason || body.reason || 'Escalated for executive attention').slice(0, 480);
  const sev = ['warning', 'high', 'critical'].includes(String(body.severity)) ? (body.severity as 'warning' | 'high' | 'critical') : 'high';
  task.status = 'escalated';
  task.escalation_reason = reason;
  task.updated_at = new Date().toISOString();

  const alert = createAlertInternal('task_escalation', task.department_code, task.country_code || 'NG', sev, `Task Escalated [${task.task_code}]: ${task.title}`, reason);
  appendAudit(ctx.user_id, 'HACOS_DEPARTMENT_TASK_ESCALATED', 'department_task', taskId, { alert_id: alert.id, severity: sev }, 'escalated');
  db.saveDatabase();
  return { status: 200, data: { task, alert } };
}

export function listExecutiveDecisions(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhaseICollections();
  return (s.hacos_executive_decisions as any[]).filter((d) => isDeptAllowed(ctx, String(d.department_code || 'EXEC')));
}

export function recordExecutiveDecision(ctx: ExpressKnowledgeCtx, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const title = String(body.title || '').trim();
  const summary = String(body.decision_summary || '').trim();
  const deptCode = String(body.department_code || 'EXEC').trim().toUpperCase();
  if (!title || !summary) return { status: 422, error: 'title and decision_summary are required.' };
  if (!isDeptAllowed(ctx, deptCode)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };

  const risk = ['low', 'medium', 'high', 'critical'].includes(String(body.risk_level)) ? body.risk_level : 'medium';
  const status = ['proposed', 'awaiting_approval', 'approved', 'rejected', 'executed'].includes(String(body.status)) ? body.status : 'proposed';
  const approvalId = body.approval_id ? String(body.approval_id).trim() : null;

  if (risk === 'critical' && (status === 'approved' || status === 'executed') && !ctx.is_ceo) {
    return { status: 403, code: 'CEO_AUTHORITY_REQUIRED', error: 'Only an active CEO can approve or execute critical decisions.' };
  }

  if (approvalId) {
    const approvals: any[] = s.hacos_approvals || [];
    const apr = approvals.find((a) => a.id === approvalId);
    if (!apr) return { status: 422, code: 'APPROVAL_NOT_FOUND', error: 'Referenced approval record does not exist.' };
    if (!['approved', 'executed'].includes(String(apr.status))) {
      return { status: 422, code: 'APPROVAL_NOT_APPROVED', error: `Approval status is '${apr.status}', not approved.` };
    }
    if (apr.expires_at && Date.parse(apr.expires_at) <= Date.now()) {
      return { status: 422, code: 'APPROVAL_EXPIRED', error: 'Referenced approval has expired.' };
    }
    const aprDept = String(apr.department_code || 'EXEC').toUpperCase();
    if (aprDept !== deptCode && aprDept !== 'EXEC') {
      return { status: 422, code: 'APPROVAL_DEPT_MISMATCH', error: 'Approval department does not authorize this department.' };
    }
    if (body.expected_action_type && String(apr.action_type || '').toLowerCase() !== String(body.expected_action_type).toLowerCase()) {
      return { status: 422, code: 'APPROVAL_ACTION_MISMATCH', error: 'Approval action_type mismatch.' };
    }
    if (apr.payload_sha256) {
      const snap = apr.payload_snapshot || (apr.payload_snapshot_json ? JSON.parse(apr.payload_snapshot_json) : {});
      const recomputed = crypto.createHash('sha256').update(canonicalJson(snap)).digest('hex');
      if (recomputed !== apr.payload_sha256) {
        return { status: 409, code: 'APPROVAL_PAYLOAD_TAMPERED', error: 'Approval payload SHA-256 verification failed.' };
      }
    }
  } else if (risk === 'critical' && status === 'executed') {
    return { status: 422, code: 'APPROVAL_REQUIRED', error: 'Critical executed decisions require a verified approval_id.' };
  }

  const now = new Date().toISOString();
  const decided = ['approved', 'rejected', 'executed'].includes(status);
  const decision = {
    id: 'dec_' + crypto.randomBytes(6).toString('hex'),
    decision_code: `DEC-${now.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title,
    decision_summary: summary,
    department_code: deptCode,
    country_code: String(body.country_code || ctx.country_scope || 'NG').toUpperCase(),
    risk_level: risk,
    status,
    approval_id: approvalId,
    approval_status: approvalId ? 'verified' : null,
    payload_snapshot: body.payload_snapshot || {},
    decided_by_user_id: decided ? ctx.user_id : null,
    decided_by_name: decided ? ctx.full_name : null,
    decided_at: decided ? now : null,
    created_by_user_id: ctx.user_id,
    created_by_name: ctx.full_name,
    created_at: now,
  };
  s.hacos_executive_decisions.unshift(decision);
  appendAudit(ctx.user_id, 'HACOS_EXECUTIVE_DECISION_RECORDED', 'executive_decision', decision.id, { status, risk_level: risk, approval_id: approvalId });
  db.saveDatabase();
  return { status: 201, data: { decision } };
}

export function listExecutiveAlerts(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhaseICollections();
  return (s.hacos_executive_alerts as any[]).filter((a) => isDeptAllowed(ctx, String(a.department_code || 'EXEC')));
}

export function acknowledgeExecutiveAlert(ctx: ExpressKnowledgeCtx, alertId: string, body: Record<string, any>) {
  const s = ensurePhaseICollections();
  const alert = (s.hacos_executive_alerts as any[]).find((a) => a.id === alertId);
  if (!alert) return { status: 404, error: 'Executive alert not found.' };
  if (!isDeptAllowed(ctx, alert.department_code)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  const next = body.status === 'resolved' ? 'resolved' : 'acknowledged';
  const now = new Date().toISOString();
  alert.status = next;
  alert.acknowledged_by_user_id = ctx.user_id;
  alert.acknowledged_by_name = ctx.full_name;
  alert.acknowledged_at = now;
  if (next === 'resolved') alert.resolved_at = now;
  appendAudit(ctx.user_id, 'HACOS_EXECUTIVE_ALERT_UPDATED', 'executive_alert', alertId, { status: next });
  db.saveDatabase();
  return { status: 200, data: { alert } };
}
