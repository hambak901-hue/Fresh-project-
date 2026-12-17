/**
 * @file server/services/hacosApprovalService.ts
 * Express Preview Parity Service for HACOS Phase E + Phase AB Governance Approvals:
 * - 8-point plain-English approval summary
 * - Clarification Q&A workflow (`clarification_requested` <-> `pending`)
 * - Natural-language decision interpreter with strict disambiguation & sensitive confirmation gate
 * - Anti-self-approval, Tier 4 CEO lock, Hard-blocked AI actions, SHA-256 verification & audit trail
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { canonicalJson } from './hacosCommandCentreService.js';

export interface ExpressApprovalCtx {
  user_id: string;
  full_name: string;
  email?: string;
  role?: string;
  hacos_role?: string;
  is_ceo: boolean;
  is_primary_superadmin?: boolean;
  is_read_only: boolean;
  is_department_scoped: boolean;
  scoped_departments: string[];
  country_scope: string;
  permissions: string[];
}

export const HARD_BLOCKED_AI_ACTIONS = [
  'direct_wallet_mutation',
  'wallet_credit',
  'wallet_debit',
  'money_transfer',
  'bank_payout',
  'customer_refund',
  'accounting_ledger_edit',
  'financial_record_modify',
  'modify_system_credentials',
  'rotate_api_keys',
  'production_deploy',
  'database_migration',
  'ddl_execute',
  'appoint_ceo',
  'revoke_ceo',
  'human_role_change',
  'override_ceo_approval',
  'cross_department_unauthorized',
];

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
  if (!Array.isArray(s.hacos_approval_history)) s.hacos_approval_history = [];
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  return s;
}

function appendAudit(actorId: string, action: string, resourceType: string, resourceId: string, details: Record<string, unknown>, status = 'success') {
  const s = store();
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

function isDeptAllowed(ctx: ExpressApprovalCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

export function detectSimpleLanguage(text: string, preferred = 'auto'): string {
  const pref = String(preferred || 'auto').trim().toLowerCase();
  if (pref && pref !== 'auto') return pref.replace(/[^a-z0-9_-]/g, '').slice(0, 16) || 'en';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
  if (/(?<![\p{L}\p{M}\p{N}])(abeg|una|wetin|dey|wahala|don\s+happen|no\s+wahala|how\s+far|gree|no\s+gree|make\s+we|oga)(?![\p{L}\p{M}\p{N}])/iu.test(text)) return 'pcm';
  if (/(?<![\p{L}\p{M}\p{N}])(bonjour|bonsoir|merci|veuillez|rapport|approuver|approuve|refuser|refuse|pourquoi|aujourd'?hui|paiements?)(?![\p{L}\p{M}\p{N}])/iu.test(text)) return 'fr';
  if (/(?<![\p{L}\p{M}\p{N}])(hola|gracias|aprobar|apruebo|rechazar|rechazo|informe|por\s+favor|hoy|pagos?)(?![\p{L}\p{M}\p{N}])/iu.test(text)) return 'es';
  if (/(?<![\p{L}\p{M}\p{N}])(jọ̀?wọ́?|káàrọ̀|kaaro|káàsán|báwo|fọwọ́?sí|fowosi|ìfọwọ́?sí|ìròyìn|ròyìn|royin|ṣàlàyé|salaye|lónìí|òní|owó|àwọn|fún\s+mi|kọ̀)(?![\p{L}\p{M}\p{N}])/iu.test(text)) return 'yo';
  if (/(?<![\p{L}\p{M}\p{N}])(biko|kedụ|kedu|kwado|ego|akụkọ|ọrụ|ajụ|nkwado|nke\s+a)(?![\p{L}\p{M}\p{N}])/iu.test(text)) return 'ig';
  if (/(?<![\p{L}\p{M}\p{N}])(don\s+allah|sannu|ina\s+kwana|barka|amince|amin|rahoton|kuɗi|kudi|aiki|yaya|ƙi)(?![\p{L}\p{M}\p{N}])/iu.test(text)) return 'ha';
  if (/[ẹṣẸṢ]/u.test(text)) return 'yo';
  if (/[ịụỊỤ]/u.test(text)) return 'ig';
  if (/[ɓɗƙƴƁƊƘƳ]/u.test(text)) return 'ha';
  return 'en';
}

export function buildApprovalPlainSummary(row: Record<string, any>) {
  const overrides = row.plain_summary && typeof row.plain_summary === 'object' ? row.plain_summary : {};
  const actionType = String(row.action_type || 'governance_action').toLowerCase();
  const dept = String(row.department_code || 'EXEC').toUpperCase();
  const tier = Number(row.tier || 3);
  const risk = String(row.risk_level || 'high').toLowerCase();
  const snap = row.payload_snapshot && typeof row.payload_snapshot === 'object' ? row.payload_snapshot : {};

  let requester = '';
  if (row.requested_by_type === 'ai_employee') {
    requester = row.requested_by_ai_name ? `${row.requested_by_ai_name} (AI Employee · ${dept})` : `AI Employee (${dept})`;
  } else if (row.requested_by_type === 'system') {
    requester = `Automated Governance System (${dept})`;
  } else {
    requester = `${row.requested_by_user_name || 'Staff Member'} (${dept})`;
  }

  const actionMap: Record<string, string> = {
    budget_increase: 'Increase department or AI spending limit',
    ai_employee_activate: 'Activate a supervised AI team member',
    carrier_failover: 'Switch active telecom/identity service provider route',
    release_deploy: 'Approve release of reviewed software changes',
    commercial_enable: 'Enable customer commercial API access setting',
    refund_review: 'Process reviewed customer refund request',
    finance_correction: 'Apply reviewed accounting ledger correction',
  };
  let friendly = actionMap[actionType] || actionType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  if (row.resource_id) friendly += ` (Target: ${row.resource_id})`;

  const proposedAction = String(overrides.proposed_action || `${friendly} in ${dept}`);
  const whyNeeded = String(overrides.why_needed || row.reason || 'Operational business request awaiting review.');

  let estimatedCost = String(overrides.estimated_cost || '');
  if (!estimatedCost) {
    if (snap.requested_limit_usd !== undefined) {
      estimatedCost = `Spending ceiling update to $${Number(snap.requested_limit_usd).toFixed(2)} USD`;
    } else if (snap.estimated_cost_usd !== undefined) {
      estimatedCost = `Estimated AI/API cost: $${Number(snap.estimated_cost_usd).toFixed(4)} USD`;
    } else if (snap.amount_ngn !== undefined) {
      estimatedCost = `₦${Number(snap.amount_ngn).toLocaleString('en-US', { minimumFractionDigits: 2 })} NGN`;
    } else {
      estimatedCost = 'No direct cash outlay attached to this approval';
    }
  }

  const riskMap: Record<string, string> = {
    low: 'Low operational risk — routine action within department boundaries.',
    medium: 'Moderate operational risk — affects department workflow or supervised AI activity.',
    high: 'High business risk — impacts service delivery, spending limits, or live workflows.',
    critical: 'Critical governance action — locked to CEO review only before anything changes.',
  };
  const risks = String(overrides.risks || `${riskMap[risk] || riskMap.high}${tier >= 4 ? ' Dual-control CEO sign-off enforced.' : ''}`);

  const impactApproved = String(
    overrides.impact_if_approved ||
      (actionType === 'budget_increase'
        ? 'The updated spending ceiling takes effect once executed so department work continues uninterrupted.'
        : actionType === 'ai_employee_activate'
        ? 'The AI assistant becomes active under its supervisor and strict permission limits.'
        : `The ${dept} team is authorized to proceed with the sealed request as proposed.`)
  );

  const impactRejected = String(
    overrides.impact_if_rejected ||
      'Nothing changes on the live system. The requester is notified of your reason and must submit a revised proposal if still needed.'
  );

  const reversibility = String(
    overrides.reversibility ||
      (actionType === 'budget_increase'
        ? 'Reversible — spending caps can be lowered or paused anytime.'
        : actionType === 'ai_employee_activate'
        ? 'Reversible — the AI assistant can be paused or suspended immediately.'
        : risk === 'critical'
        ? 'Partially reversible — requires manual rollback or CEO reversal once executed.'
        : 'Reversible through standard department controls or follow-up governance action.')
  );

  return {
    requester: String(overrides.requester || requester),
    proposed_action: proposedAction,
    why_needed: whyNeeded,
    estimated_cost: estimatedCost,
    risks,
    impact_if_approved: impactApproved,
    impact_if_rejected: impactRejected,
    reversibility,
  };
}

export function hydrateApprovalRow(r: Record<string, any>): Record<string, any> {
  const plainSummary = buildApprovalPlainSummary(r);
  return {
    ...r,
    tier: Number(r.tier || 3),
    payload_snapshot: r.payload_snapshot || {},
    plain_summary: plainSummary,
    decision_channel: r.decision_channel || 'queue_ui',
    original_phrase: r.original_phrase ?? null,
    interpreted_action: r.interpreted_action ?? null,
    decision_language: r.decision_language || 'en',
    clarification_question: r.clarification_question ?? null,
    clarification_response: r.clarification_response ?? null,
    is_ai_hard_blocked_action: HARD_BLOCKED_AI_ACTIONS.includes(String(r.action_type || '').toLowerCase()),
  };
}

export function listApprovals(ctx: ExpressApprovalCtx, filters: { status?: string; department?: string; tier?: number; page?: number; limit?: number } = {}) {
  const s = store();
  const status = String(filters.status || '').trim().toLowerCase();
  const dept = String(filters.department || '').trim().toUpperCase();
  const tier = filters.tier ? Number(filters.tier) : 0;

  if (dept && !isDeptAllowed(ctx, dept)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const allRows: any[] = s.hacos_approvals;
  const visible = allRows.filter((a) => {
    if (!isDeptAllowed(ctx, String(a.department_code || 'EXEC'))) return false;
    if (status && String(a.status || '').toLowerCase() !== status) return false;
    if (dept && String(a.department_code || '').toUpperCase() !== dept) return false;
    if (tier > 0 && Number(a.tier || 0) !== tier) return false;
    return true;
  });

  const pendingCount = visible.filter((a) => ['pending', 'clarification_requested'].includes(String(a.status || ''))).length;
  return {
    status: 200,
    data: {
      approvals: visible.map(hydrateApprovalRow),
      total: visible.length,
      pending_count: pendingCount,
      page: filters.page || 1,
      limit: filters.limit || 25,
      hard_blocked_ai_actions: HARD_BLOCKED_AI_ACTIONS,
    },
  };
}

export function createApprovalRequest(ctx: ExpressApprovalCtx, body: Record<string, any>, aiEmployeeId: string | null = null) {
  const s = store();
  const actionType = String(body.action_type || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  const resourceType = String(body.resource_type || 'hacos_action').trim().toLowerCase().slice(0, 64);
  const resourceId = body.resource_id ? String(body.resource_id).trim() : null;
  const deptCode = String(body.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  const countryCode = String(body.country_code || ctx.country_scope || 'NG').trim().toUpperCase() || 'NG';
  const tier = Math.max(1, Math.min(4, Number(body.tier ?? 3)));
  const riskLevel = ['low', 'medium', 'high', 'critical'].includes(String(body.risk_level || '').toLowerCase())
    ? String(body.risk_level).toLowerCase()
    : 'high';
  const reason = String(body.reason || '').trim().slice(0, 500);
  let requiredRole = String(body.required_role || (tier >= 4 ? 'ceo' : 'dept_head')).trim().toLowerCase();
  if (tier >= 4 || riskLevel === 'critical') requiredRole = 'ceo';

  if (!actionType || !reason) return { status: 422, error: 'action_type and reason are required.' };
  if (!isDeptAllowed(ctx, deptCode)) return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  if (aiEmployeeId && HARD_BLOCKED_AI_ACTIONS.includes(actionType)) {
    appendAudit(ctx.user_id, 'HACOS_AI_HARD_BLOCKED_ACTION', 'approval_guard', aiEmployeeId, { action_type: actionType }, 'blocked');
    return { status: 403, code: 'AI_HARD_BLOCKED_ACTION', error: `Hard-blocked governance violation: AI employees cannot request or execute '${actionType}'.` };
  }

  const snapshot = body.payload_snapshot && typeof body.payload_snapshot === 'object' ? body.payload_snapshot : {};
  const payloadSha = crypto.createHash('sha256').update(canonicalJson(snapshot)).digest('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Math.max(1, Math.min(168, Number(body.expires_hours ?? 48))) * 3600_000).toISOString();
  const id = 'apr_' + crypto.randomBytes(6).toString('hex');
  const code = `APR-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const raw: Record<string, any> = {
    id,
    approval_code: code,
    tier,
    action_type: actionType,
    resource_type: resourceType,
    resource_id: resourceId,
    department_code: deptCode,
    country_code: countryCode.slice(0, 2),
    risk_level: riskLevel,
    reason,
    requested_by_type: aiEmployeeId ? 'ai_employee' : 'human',
    requested_by_user_id: ctx.user_id,
    requested_by_user_name: ctx.full_name,
    requested_by_ai_id: aiEmployeeId,
    requested_by_ai_name: null,
    required_role: requiredRole,
    payload_snapshot: snapshot,
    payload_sha256: payloadSha,
    status: 'pending',
    expires_at: expiresAt,
    decided_by_user_id: null,
    decided_by_name: null,
    decision_note: null,
    decided_at: null,
    executed_by_user_id: null,
    executed_by_name: null,
    executed_at: null,
    execution_result: null,
    decision_channel: 'queue_ui',
    original_phrase: null,
    interpreted_action: null,
    decision_language: 'en',
    clarification_question: null,
    clarification_response: null,
    plain_summary: body.plain_summary,
    created_at: now.toISOString(),
  };
  raw.plain_summary = buildApprovalPlainSummary(raw);
  s.hacos_approvals.unshift(raw);
  s.hacos_approval_history.push({
    id: 'ahis_' + crypto.randomBytes(6).toString('hex'),
    approval_id: id,
    from_status: null,
    to_status: 'pending',
    actor_type: raw.requested_by_type,
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    note: reason,
    audit_ref: 'express_' + crypto.randomBytes(4).toString('hex'),
    created_at: now.toISOString(),
  });
  appendAudit(ctx.user_id, 'HACOS_APPROVAL_REQUESTED', 'approval', id, { approval_code: code, action_type: actionType, tier });
  db.saveDatabase();
  return { status: 201, data: { approval: hydrateApprovalRow(raw) } };
}

export function decideApproval(ctx: ExpressApprovalCtx, approvalId: string, body: Record<string, any>) {
  const s = store();
  const row = (s.hacos_approvals as any[]).find((a) => a.id === approvalId);
  if (!row) return { status: 404, error: 'Approval request not found.' };
  if (!isDeptAllowed(ctx, String(row.department_code || 'EXEC'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const decision = String(body.decision || '').trim().toLowerCase();
  const note = String(body.note || '').trim().slice(0, 500);
  const channel = String(body.decision_channel || 'queue_ui').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32) || 'queue_ui';
  const originalPhrase = body.original_phrase ? String(body.original_phrase).trim().slice(0, 1000) : null;
  const interpretedAction = body.interpreted_action ? String(body.interpreted_action).trim().slice(0, 64) : decision;
  const decisionLang = String(body.decision_language || 'en').trim().toLowerCase().slice(0, 24) || 'en';

  if (!['approved', 'rejected'].includes(decision)) return { status: 422, error: 'decision must be approved or rejected.' };
  if (decision === 'rejected' && !note) return { status: 422, error: 'A rejection reason note is required.' };
  if (!['pending', 'clarification_requested'].includes(String(row.status))) {
    return { status: 409, error: `Approval is already in '${row.status}' state.` };
  }
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    row.status = 'expired';
    db.saveDatabase();
    return { status: 422, code: 'APPROVAL_EXPIRED', error: 'Approval request has expired.' };
  }

  // Anti-self-approval
  if (row.requested_by_user_id && String(row.requested_by_user_id) === String(ctx.user_id) && !ctx.is_primary_superadmin) {
    appendAudit(ctx.user_id, 'HACOS_SELF_APPROVAL_BLOCKED', 'approval', approvalId, { action_type: row.action_type }, 'denied');
    db.saveDatabase();
    return { status: 403, code: 'SELF_APPROVAL_FORBIDDEN', error: 'Security policy blocks self-approval of your own request.' };
  }
  if (row.requested_by_user_id && String(row.requested_by_user_id) === String(ctx.user_id) && row.requested_by_type === 'human' && Number(row.tier) < 4) {
    appendAudit(ctx.user_id, 'HACOS_SELF_APPROVAL_BLOCKED', 'approval', approvalId, { action_type: row.action_type }, 'denied');
    db.saveDatabase();
    return { status: 403, code: 'SELF_APPROVAL_FORBIDDEN', error: 'A different authorized human reviewer must approve this request.' };
  }

  // CEO lock on Tier 4 / critical
  if ((Number(row.tier) >= 4 || row.required_role === 'ceo' || row.risk_level === 'critical') && !ctx.is_ceo) {
    return { status: 403, code: 'CEO_AUTHORITY_REQUIRED', error: 'Only an active CEO can decide Tier 4 / critical approvals.' };
  }

  if (row.requested_by_type === 'ai_employee' && HARD_BLOCKED_AI_ACTIONS.includes(String(row.action_type || '').toLowerCase()) && decision === 'approved') {
    return { status: 403, code: 'AI_HARD_BLOCKED_ACTION', error: 'Hard-blocked AI governance actions cannot be approved.' };
  }

  const fromStatus = row.status;
  const now = new Date().toISOString();
  row.status = decision;
  row.decided_by_user_id = ctx.user_id;
  row.decided_by_name = ctx.full_name;
  row.decision_note = note || (decision === 'approved' ? 'Approved by authorized reviewer' : 'Rejected');
  row.decision_channel = channel;
  row.original_phrase = originalPhrase;
  row.interpreted_action = interpretedAction;
  row.decision_language = decisionLang;
  row.decided_at = now;

  s.hacos_approval_history.push({
    id: 'ahis_' + crypto.randomBytes(6).toString('hex'),
    approval_id: approvalId,
    from_status: fromStatus,
    to_status: decision,
    actor_type: 'human',
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    note: `${row.decision_note}${channel !== 'queue_ui' ? ` [via ${channel} (${decisionLang})]` : ''}`,
    audit_ref: 'express_' + crypto.randomBytes(4).toString('hex'),
    created_at: now,
  });

  appendAudit(ctx.user_id, decision === 'approved' ? 'HACOS_APPROVAL_APPROVED' : 'HACOS_APPROVAL_REJECTED', 'approval', approvalId, {
    decision,
    note,
    decision_channel: channel,
    original_phrase: originalPhrase,
    interpreted_action: interpretedAction,
    decision_language: decisionLang,
  });
  db.saveDatabase();
  return { status: 200, data: { approval: hydrateApprovalRow(row) } };
}

export function requestApprovalClarification(ctx: ExpressApprovalCtx, approvalId: string, body: Record<string, any>) {
  const s = store();
  const row = (s.hacos_approvals as any[]).find((a) => a.id === approvalId);
  if (!row) return { status: 404, error: 'Approval request not found.' };
  if (!isDeptAllowed(ctx, String(row.department_code || 'EXEC'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  const question = String(body.question || body.note || '').trim().slice(0, 1000);
  if (!question) return { status: 422, error: 'Please enter a clear question for the requester.' };
  if (!['pending', 'clarification_requested'].includes(String(row.status))) {
    return { status: 409, error: `Clarification can only be requested on pending items (current: ${row.status}).` };
  }
  if ((Number(row.tier) >= 4 || row.required_role === 'ceo' || row.risk_level === 'critical') && !ctx.is_ceo) {
    return { status: 403, code: 'CEO_AUTHORITY_REQUIRED', error: 'Only an active CEO can request clarification on Tier 4 items.' };
  }

  const fromStatus = row.status;
  const now = new Date().toISOString();
  const channel = String(body.decision_channel || 'queue_ui').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32) || 'queue_ui';
  const lang = String(body.decision_language || 'en').trim().toLowerCase().slice(0, 24) || 'en';
  row.status = 'clarification_requested';
  row.clarification_question = question;
  row.decision_channel = channel;
  if (body.original_phrase) row.original_phrase = String(body.original_phrase).trim().slice(0, 1000);
  row.interpreted_action = 'clarification_requested';
  row.decision_language = lang;

  s.hacos_approval_history.push({
    id: 'ahis_' + crypto.randomBytes(6).toString('hex'),
    approval_id: approvalId,
    from_status: fromStatus,
    to_status: 'clarification_requested',
    actor_type: 'human',
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    note: `Clarification requested: ${question}`,
    audit_ref: 'express_' + crypto.randomBytes(4).toString('hex'),
    created_at: now,
  });
  appendAudit(ctx.user_id, 'HACOS_APPROVAL_CLARIFICATION_REQUESTED', 'approval', approvalId, { question, channel });
  db.saveDatabase();
  return { status: 200, data: { approval: hydrateApprovalRow(row) } };
}

export function respondApprovalClarification(ctx: ExpressApprovalCtx, approvalId: string, body: Record<string, any>) {
  const s = store();
  const row = (s.hacos_approvals as any[]).find((a) => a.id === approvalId);
  if (!row) return { status: 404, error: 'Approval request not found.' };
  if (!isDeptAllowed(ctx, String(row.department_code || 'EXEC'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  const answer = String(body.response || body.answer || '').trim().slice(0, 1500);
  if (!answer) return { status: 422, error: 'Please provide an explanation to answer the reviewer question.' };
  if (String(row.status) !== 'clarification_requested') {
    return { status: 409, error: `This approval is not waiting for clarification (current: ${row.status}).` };
  }

  const now = new Date().toISOString();
  row.status = 'pending';
  row.clarification_response = answer;
  s.hacos_approval_history.push({
    id: 'ahis_' + crypto.randomBytes(6).toString('hex'),
    approval_id: approvalId,
    from_status: 'clarification_requested',
    to_status: 'pending',
    actor_type: 'human',
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    note: `Clarification answered: ${answer}`,
    audit_ref: 'express_' + crypto.randomBytes(4).toString('hex'),
    created_at: now,
  });
  appendAudit(ctx.user_id, 'HACOS_APPROVAL_CLARIFICATION_RESPONDED', 'approval', approvalId, { response: answer });
  db.saveDatabase();
  return { status: 200, data: { approval: hydrateApprovalRow(row) } };
}

export function interpretNaturalLanguageDecision(ctx: ExpressApprovalCtx, body: Record<string, any>) {
  const s = store();
  const phrase = String(body.phrase || body.message || '').trim();
  if (!phrase) return { status: 422, error: 'Please type or select an executive decision instruction.' };

  const explicitId = String(body.approval_id || '').trim();
  let explicitCode = String(body.approval_code || '').trim().toUpperCase();
  const confirm = Boolean(body.confirm);
  const note = String(body.note || '').trim();
  const channel = String(body.decision_channel || 'natural_language').trim() || 'natural_language';
  const detectedLanguage = detectSimpleLanguage(phrase, String(body.preferred_language || 'auto'));

  const hasNegation = /(?<![\p{L}\p{M}\p{N}])(do\s+not\s+(?:approve|accept|grant|authorize|authorise)|don'?t\s+(?:approve|accept|grant|authorize|authorise)|never\s+(?:approve|accept)|no\s+gree|i\s+no\s+gree|ne\s+(?:pas\s+|l'?)?approuv(?:er|e)|no\s+aprobar|ban\s+amince\s+ba|ekwegh[ịi]|mà\s+fọwọ́?sí)(?![\p{L}\p{M}\p{N}])|(?:لا\s*توافق|لا\s*أوافق|لا\s*تعتمد|不同意|不批准|不要批准)/iu.test(phrase);
  const isApprove = !hasNegation && /(?<![\p{L}\p{M}\p{N}])(i\s+approve|approve|accept|authorize|authorise|grant|go\s+ahead\s+with|yes\s+approve|confirm\s+approval|abeg\s+gree|i\s+gree|gree|fọwọ́?sí|fowosi|kwado|ekwenyere|amince|amin|approuver|approuve|j'approuve|valider|aprobar|apruebo)(?![\p{L}\p{M}\p{N}])|(?:وافق|أوافق|موافق|اعتمد|批准|同意|通过)/iu.test(phrase);
  const isReject = hasNegation || /(?<![\p{L}\p{M}\p{N}])(i\s+reject|reject|decline|deny|refuse|turn\s+down|reject\s+this|no\s+gree|kọ̀|kọ|ajụ|jụ|ƙi|refuser|refuse|rejeter|rechazar|rechazo|denegar)(?![\p{L}\p{M}\p{N}])|(?:ارفض|أرفض|رفض|نرفض|拒绝|驳回|不同意)/iu.test(phrase);
  const isClarify = /(?<![\p{L}\p{M}\p{N}])(ask\s+for\s+clarification|request\s+clarification|need\s+clarification|ask\s+why|more\s+information|clarify\s+this|clarify|ṣàlàyé|salaye|bayani|clarifier|préciser|aclarar)(?![\p{L}\p{M}\p{N}])|(?:توضيح|استفسار|澄清|说明)/iu.test(phrase);

  if ((isApprove && isReject) || (!isApprove && !isReject && !isClarify)) {
    return {
      status: 200,
      data: {
        matched: false,
        executed: false,
        confirmation_required: false,
        intent: 'none',
        detected_language: detectedLanguage,
        interpreted_action: isApprove && isReject ? 'ambiguous_mixed_intent' : 'no_decision_intent',
        candidates: [],
        reply:
          isApprove && isReject
            ? 'Your message contains both approval and rejection words. Please state clearly whether you want to approve, decline, or request clarification.'
            : 'No approval or rejection decision was triggered from general conversation. Say clearly, for example: "Approve APR-..." or "Decline APR-... because ...".',
      },
    };
  }

  const intent: 'approved' | 'rejected' | 'clarify' = isReject ? 'rejected' : isClarify ? 'clarify' : 'approved';
  if (!explicitCode) {
    const m = phrase.match(/(?<![\p{L}\p{M}\p{N}])(APR-\d{8}-[A-Z0-9]{4,8})(?![\p{L}\p{M}\p{N}])/iu);
    if (m) explicitCode = m[1].toUpperCase();
  }

  const openItems = (s.hacos_approvals as any[])
    .filter((a) => isDeptAllowed(ctx, String(a.department_code || 'EXEC')) && ['pending', 'clarification_requested'].includes(String(a.status)))
    .map(hydrateApprovalRow);

  let matched: any[] = [];
  if (explicitId || explicitCode) {
    matched = openItems.filter(
      (item) => (explicitId && String(item.id) === explicitId) || (explicitCode && String(item.approval_code).toUpperCase() === explicitCode)
    );
  } else {
    const lowerPhrase = phrase.toLowerCase();
    const scored: Array<{ score: number; item: any }> = [];
    for (const item of openItems) {
      let score = 0;
      const haystack = `${item.action_type} ${String(item.action_type || '').replace(/_/g, ' ')} ${item.department_code} ${item.reason} ${item.plain_summary?.proposed_action || ''}`.toLowerCase();
      if (lowerPhrase.includes(String(item.department_code || '').toLowerCase())) score += 3;
      if (lowerPhrase.includes(String(item.action_type || '').replace(/_/g, ' ').toLowerCase())) score += 4;
      for (const w of haystack.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
        if (w.length >= 4 && !['this', 'that', 'with', 'from', 'approval', 'request', 'please'].includes(w) && lowerPhrase.includes(w)) {
          score += 1;
        }
      }
      if (score > 0) scored.push({ score, item });
    }
    scored.sort((a, b) => b.score - a.score);
    if (scored.length === 1) {
      matched = [scored[0].item];
    } else if (scored.length > 1 && scored[0].score >= scored[1].score + 3) {
      matched = [scored[0].item];
    } else if (scored.length > 1) {
      matched = scored.slice(0, 5).map((x) => x.item);
    } else if (openItems.length === 1 && /(?<![\p{L}\p{M}\p{N}])(this\s+(?:proposal|request|approval)|only\s+pending|eyi|nke\s+a|wannan|cette|esta)(?![\p{L}\p{M}\p{N}])|(?:هذا|这个|此项)/iu.test(phrase)) {
      matched = [openItems[0]];
    }
  }

  if (matched.length === 0) {
    return {
      status: 200,
      data: {
        matched: false,
        executed: false,
        confirmation_required: false,
        intent,
        detected_language: detectedLanguage,
        interpreted_action: `${intent}_unmatched`,
        candidates: openItems.slice(0, 5),
        reply:
          openItems.length === 0
            ? 'There are no pending approval requests awaiting your decision right now.'
            : 'I could not tell which pending request you mean. Please name the request code or choose one from the pending list below.',
      },
    };
  }

  if (matched.length > 1) {
    return {
      status: 200,
      data: {
        matched: false,
        executed: false,
        confirmation_required: true,
        ambiguity: true,
        intent,
        detected_language: detectedLanguage,
        interpreted_action: `${intent}_needs_disambiguation`,
        candidates: matched,
        reply: `More than one pending approval matches your message (${matched.length} matches). Please confirm which specific item you wish to act on.`,
      },
    };
  }

  const target = matched[0];
  if (target.requested_by_user_id && String(target.requested_by_user_id) === String(ctx.user_id) && !ctx.is_primary_superadmin) {
    return { status: 403, code: 'SELF_APPROVAL_FORBIDDEN', error: 'Security policy blocks approving your own submission.' };
  }
  const tier = Number(target.tier || 3);
  const risk = String(target.risk_level || 'high').toLowerCase();
  if ((tier >= 4 || target.required_role === 'ceo' || risk === 'critical') && !ctx.is_ceo) {
    return { status: 403, code: 'CEO_AUTHORITY_REQUIRED', error: 'Only an active CEO can approve or reject Tier 4 / critical requests.' };
  }

  const isSensitive =
    tier >= 3 ||
    ['high', 'critical'].includes(risk) ||
    /(budget|financial|payment|refund|wallet|commercial|production|deploy|security|provider|release|ceo)/i.test(String(target.action_type)) ||
    target.status === 'clarification_requested';

  if (isSensitive && !confirm) {
    return {
      status: 200,
      data: {
        matched: true,
        executed: false,
        confirmation_required: true,
        intent,
        detected_language: detectedLanguage,
        interpreted_action: `confirm_${intent}:${target.approval_code}`,
        approval: target,
        candidates: [target],
        reply: `Please confirm before I ${intent === 'rejected' ? 'decline' : intent === 'clarify' ? 'ask clarification on' : 'approve'} ${target.approval_code} (${target.plain_summary?.proposed_action || target.action_type}). Cost: ${target.plain_summary?.estimated_cost || 'None'}. Impact: ${intent === 'rejected' ? target.plain_summary?.impact_if_rejected : target.plain_summary?.impact_if_approved}`,
      },
    };
  }

  if (intent === 'clarify') {
    const out = requestApprovalClarification(ctx, target.id, {
      question: note || phrase,
      decision_channel: channel,
      original_phrase: phrase,
      decision_language: detectedLanguage,
    });
    if (out.status >= 400) return out;
    const updated = (out as any).data.approval;
    return {
      status: 200,
      data: {
        matched: true,
        executed: true,
        confirmation_required: false,
        intent: 'clarify',
        detected_language: detectedLanguage,
        interpreted_action: `clarification_requested:${updated.approval_code}`,
        approval: updated,
        reply: `Clarification requested on ${updated.approval_code}. The requester has been notified.`,
      },
    };
  }

  const reasonNote = note || (intent === 'rejected' ? phrase : `Approved in ordinary language: "${phrase}"`);
  const decOut = decideApproval(ctx, target.id, {
    decision: intent,
    note: reasonNote.slice(0, 500),
    decision_channel: channel,
    original_phrase: phrase,
    interpreted_action: `${intent}:${target.approval_code}`,
    decision_language: detectedLanguage,
  });
  if (decOut.status >= 400) return decOut;
  const updated = (decOut as any).data.approval;
  return {
    status: 200,
    data: {
      matched: true,
      executed: true,
      confirmation_required: false,
      intent,
      detected_language: detectedLanguage,
      interpreted_action: `${intent}:${updated.approval_code}`,
      approval: updated,
      reply: `${updated.approval_code} has been marked as ${intent === 'approved' ? 'Approved' : 'Declined'} and recorded in the audit ledger.`,
    },
  };
}

export function cancelApproval(ctx: ExpressApprovalCtx, approvalId: string, body: Record<string, any>) {
  const s = store();
  const row = (s.hacos_approvals as any[]).find((a) => a.id === approvalId);
  if (!row) return { status: 404, error: 'Approval request not found.' };
  if (!['pending', 'clarification_requested'].includes(String(row.status))) {
    return { status: 409, error: `Cannot cancel approval in '${row.status}' state.` };
  }
  const isRequester = row.requested_by_user_id && String(row.requested_by_user_id) === String(ctx.user_id);
  if (!isRequester && !ctx.is_ceo) {
    return { status: 403, error: 'Only the original requester or CEO can cancel a pending approval.' };
  }
  const note = String(body.reason || 'Cancelled by requester/governance').trim().slice(0, 500);
  const fromStatus = row.status;
  const now = new Date().toISOString();
  row.status = 'cancelled';
  row.decision_note = note;
  s.hacos_approval_history.push({
    id: 'ahis_' + crypto.randomBytes(6).toString('hex'),
    approval_id: approvalId,
    from_status: fromStatus,
    to_status: 'cancelled',
    actor_type: 'human',
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    note,
    audit_ref: 'express_' + crypto.randomBytes(4).toString('hex'),
    created_at: now,
  });
  appendAudit(ctx.user_id, 'HACOS_APPROVAL_CANCELLED', 'approval', approvalId, { reason: note });
  db.saveDatabase();
  return { status: 200, data: { approval: hydrateApprovalRow(row) } };
}

export function executeApproval(ctx: ExpressApprovalCtx, approvalId: string) {
  const s = store();
  const row = (s.hacos_approvals as any[]).find((a) => a.id === approvalId);
  if (!row) return { status: 404, error: 'Approval request not found.' };
  if (!isDeptAllowed(ctx, String(row.department_code || 'EXEC'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  if (row.status !== 'approved') {
    return { status: 409, error: `Only 'approved' requests can be executed (current: ${row.status}).` };
  }
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    row.status = 'expired';
    db.saveDatabase();
    return { status: 422, code: 'APPROVAL_EXPIRED', error: 'Approved action expired prior to execution.' };
  }
  if ((Number(row.tier) >= 4 || row.required_role === 'ceo' || row.risk_level === 'critical') && !ctx.is_ceo) {
    return { status: 403, code: 'CEO_AUTHORITY_REQUIRED', error: 'CEO authority required to execute Tier 4 approvals.' };
  }
  if (row.requested_by_type === 'ai_employee' && HARD_BLOCKED_AI_ACTIONS.includes(String(row.action_type || '').toLowerCase())) {
    return { status: 403, code: 'AI_HARD_BLOCKED_ACTION', error: 'Hard-blocked AI governance action rejected at execution time.' };
  }
  const snap = row.payload_snapshot || {};
  const recomputed = crypto.createHash('sha256').update(canonicalJson(snap)).digest('hex');
  if (row.payload_sha256 && row.payload_sha256 !== recomputed) {
    row.status = 'failed';
    db.saveDatabase();
    return { status: 409, code: 'APPROVAL_PAYLOAD_TAMPERED', error: 'Approval payload SHA-256 verification failed. Execution aborted.' };
  }

  const now = new Date().toISOString();
  const outcome = { ok: true, message: `Governance action '${row.action_type}' verified and executed.` };
  row.status = 'executed';
  row.executed_by_user_id = ctx.user_id;
  row.executed_by_name = ctx.full_name;
  row.executed_at = now;
  row.execution_result = outcome;

  s.hacos_approval_history.push({
    id: 'ahis_' + crypto.randomBytes(6).toString('hex'),
    approval_id: approvalId,
    from_status: 'approved',
    to_status: 'executed',
    actor_type: 'human',
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    note: outcome.message,
    audit_ref: 'express_' + crypto.randomBytes(4).toString('hex'),
    created_at: now,
  });
  appendAudit(ctx.user_id, 'HACOS_APPROVAL_EXECUTED', 'approval', approvalId, outcome);
  db.saveDatabase();
  return { status: 200, data: { approval: hydrateApprovalRow(row) } };
}

export function getApprovalHistory(ctx: ExpressApprovalCtx, approvalId: string) {
  const s = store();
  const row = (s.hacos_approvals as any[]).find((a) => a.id === approvalId);
  if (!row) return { status: 404, error: 'Approval request not found.' };
  if (!isDeptAllowed(ctx, String(row.department_code || 'EXEC'))) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  const history = (s.hacos_approval_history as any[]).filter((h) => h.approval_id === approvalId);
  return { status: 200, data: { approval: hydrateApprovalRow(row), history } };
}

export function buildHumanAiRunReport(run: Record<string, any>) {
  const status = String(run.status || 'queued').toLowerCase();
  const title = String(run.task_title || 'Supervised Task').trim();
  const input = String(run.input_summary || '').trim();
  const out = String(run.output_summary || '').trim();
  const errMsg = String(run.error_message || '').trim();
  const est = Number(run.estimated_cost_usd || 0);
  const act = run.actual_cost_usd !== undefined && run.actual_cost_usd !== null ? Number(run.actual_cost_usd) : null;

  const requested = input ? `${title} — ${input}` : title;
  let completed = 'Work is currently in progress.';
  let unfinished = 'Final output is not yet ready.';
  let blockers = 'No blockers reported yet.';
  let needsHumanReview = 'No immediate decision required until the task finishes.';

  if (status === 'completed' || status === 'completed_pending_verify') {
    completed = out ? out.slice(0, 500) : `Completed '${title}' within assigned limits.`;
    unfinished = 'None — all requested steps finished.';
    blockers = 'No blockers reported.';
    needsHumanReview = 'Please review the completed deliverable before sharing or applying it externally.';
  } else if (status === 'pending_approval') {
    completed = 'Initial preparation finished and paused safely before taking a governed action.';
    unfinished = `Final execution of '${title}' is waiting for human approval.`;
    blockers = errMsg || 'Waiting for authorized reviewer approval.';
    needsHumanReview = 'Needs a human decision in the Approvals Queue before continuing.';
  } else if (['failed', 'blocked', 'cancelled'].includes(status)) {
    completed = 'No live changes were committed.';
    unfinished = `'${title}' did not complete.`;
    blockers = errMsg || 'Stopped by safety rules, missing provider setup, or spending cap.';
    needsHumanReview = 'Needs supervisor review to resolve the blocker or retry with updated settings.';
  }

  const costComparison =
    act !== null
      ? `Estimated cost: $${est.toFixed(4)} USD · Actual billed cost: $${act.toFixed(4)} USD`
      : `Estimated cost: $${est.toFixed(4)} USD · Actual billed cost: Pending or $0.00 (no live provider charge)`;

  return {
    requested,
    completed,
    unfinished,
    blockers,
    cost_comparison: costComparison,
    needs_human_review: needsHumanReview,
  };
}
