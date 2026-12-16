/**
 * @file server/services/hacosCustomerService.ts
 * Express Preview Parity Service for HACOS Phase M — Customer Service Intelligence & Human-Approved Reply Dispatch.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import { retrieveKnowledge, type ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_cs_ticket_analyses)) s.hacos_cs_ticket_analyses = [];
  if (!Array.isArray(s.hacos_cs_reply_drafts)) s.hacos_cs_reply_drafts = [];
  if (!Array.isArray(s.hacos_cs_escalations)) s.hacos_cs_escalations = [];
  if (!Array.isArray(s.hacos_executive_alerts)) s.hacos_executive_alerts = [];
  return s;
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

function maskCustomerId(seed: string): string {
  return 'Customer-' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 8);
}

export function getCustomerServiceOverview(ctx: ExpressKnowledgeCtx) {
  if (!isDeptAllowed(ctx, 'CS')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for CS.' };
  }
  const s = store();
  const tickets = (s.customer_messages || s.support_tickets || []).slice(0, 40).map((t: any) => ({
    id: String(t.id),
    subject: t.subject || t.message?.slice(0, 80) || 'Support Inquiry',
    category: t.category || 'general',
    priority: t.priority || 'medium',
    status: t.status || 'open',
    masked_customer: maskCustomerId(String(t.user_id || t.id)),
    created_at: t.created_at || new Date().toISOString(),
  }));

  return {
    status: 200,
    data: {
      summary: {
        open_tickets_count: tickets.filter((t: any) => !['closed', 'resolved'].includes(String(t.status).toLowerCase())).length,
        analyses_count: s.hacos_cs_ticket_analyses.length,
        pending_reply_drafts: s.hacos_cs_reply_drafts.filter((d: any) => d.status === 'pending_approval').length,
        approved_replies_sent: s.hacos_cs_reply_drafts.filter((d: any) => d.status === 'approved_sent').length,
        open_escalations: s.hacos_cs_escalations.filter((e: any) => e.status === 'open').length,
      },
      tickets,
      analyses: s.hacos_cs_ticket_analyses,
      reply_drafts: s.hacos_cs_reply_drafts,
      escalations: s.hacos_cs_escalations,
    },
  };
}

export function triageCustomerTicket(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  if (!isDeptAllowed(ctx, 'CS')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for CS.' };
  }
  const ticketId = String(payload.ticket_id || '').trim();
  if (!ticketId) return { status: 422, error: 'ticket_id is required.' };
  if (/\b(wallet\s+refund|credit\s+wallet|direct\s+refund|auto[- ]refund)\b/i.test(String(payload.requested_action || ''))) {
    return { status: 403, code: 'AI_WALLET_MUTATION_FORBIDDEN', error: 'Customer Service AI triage cannot execute direct wallet refunds or credits.' };
  }

  const s = store();
  const ticket = (s.customer_messages || s.support_tickets || []).find((t: any) => String(t.id) === ticketId) || {};
  const subject = String(ticket.subject || payload.subject || 'Customer Support Inquiry');
  const body = String(ticket.message || ticket.description || payload.message || subject);

  const rag = retrieveKnowledge(ctx, { query: `${subject} ${body.slice(0, 200)}`, top_k: 3 });
  const citations = (rag as any)?.data?.results || (rag as any)?.data?.citations || [];

  const textLower = `${subject} ${body}`.toLowerCase();
  const intent = textLower.includes('wallet') || textLower.includes('dva')
    ? 'wallet_funding'
    : textLower.includes('nin') || textLower.includes('bvn')
      ? 'identity_service'
      : 'general_support';
  const slaRisk = /\b(urgent|failed|debited|fraud|locked|blocked)\b/i.test(textLower) ? 'high' : 'medium';

  const analysis = {
    id: 'csa_' + crypto.randomBytes(6).toString('hex'),
    ticket_id: ticketId,
    ticket_reference: ticket.ticket_code || ticketId,
    department_code: 'CS',
    country_code: ctx.country_scope || 'NG',
    intent_category: intent,
    sentiment: 'concerned',
    sla_risk: slaRisk,
    masked_customer_label: maskCustomerId(String(ticket.user_id || ticketId)),
    grounded_summary: `Grounded triage (${intent}, ${slaRisk} SLA risk) referencing ${citations.length} approved knowledge source(s).`,
    citations,
    analyzed_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_cs_ticket_analyses.unshift(analysis);
  db.saveDatabase();
  return { status: 201, data: { analysis } };
}

export function createReplyDraft(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  if (!isDeptAllowed(ctx, 'CS')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for CS.' };
  }
  const ticketId = String(payload.ticket_id || '').trim();
  if (!ticketId) return { status: 422, error: 'ticket_id is required.' };
  const s = store();
  const ticket = (s.customer_messages || s.support_tickets || []).find((t: any) => String(t.id) === ticketId) || {};
  const subject = String(ticket.subject || payload.subject || 'Support Request');
  const rag = retrieveKnowledge(ctx, { query: `${subject} ${payload.guidance || ''}`, top_k: 3 });
  const citations = (rag as any)?.data?.results || (rag as any)?.data?.citations || [];
  const citeLabel = citations.length > 0 ? citations.map((c: any) => c.doc_code || c.title).join(', ') : 'HambakTech Standard Support Policy';

  const draftText = String(payload.draft_text || '').trim() ||
    `Hello,\n\nThank you for contacting HambakTech Support regarding "${subject}". Based on our verified policy (${citeLabel}), our team has queued your request for human confirmation and resolution.\n\nWarm regards,\nHambakTech Support`;

  const replyDraft = {
    id: 'csd_' + crypto.randomBytes(6).toString('hex'),
    draft_code: `CSD-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    ticket_id: ticketId,
    department_code: 'CS',
    draft_text: draftText,
    citations,
    requires_human_review: true,
    status: 'pending_approval',
    created_by_user_id: ctx.user_id,
    reviewed_by_user_id: null,
    review_notes: null,
    dispatched_at: null,
    created_at: new Date().toISOString(),
  };
  s.hacos_cs_reply_drafts.unshift(replyDraft);
  db.saveDatabase();
  return { status: 201, data: { reply_draft: replyDraft } };
}

export function approveReplyDraft(ctx: ExpressKnowledgeCtx, draftId: string, payload: Record<string, any>) {
  if (!isDeptAllowed(ctx, 'CS')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for CS.' };
  }
  const s = store();
  const draft = s.hacos_cs_reply_drafts.find((d: any) => d.id === draftId);
  if (!draft) return { status: 404, error: 'CS reply draft not found.' };
  if (draft.status !== 'pending_approval') return { status: 422, error: 'Only pending_approval drafts can be reviewed.' };
  const claimedActorType = String(payload.actor_type || '').trim().toLowerCase();
  const isAiClaim = Boolean(payload.actor_is_ai) || claimedActorType === 'ai' || claimedActorType === 'ai_employee';
  const registeredAi = (s.hacos_ai_identity_registry || []).some((r: any) => String(r.user_id || '') === String(ctx.user_id || ''));
  if (isAiClaim || (ctx as any).is_ai_actor || registeredAi) {
    return { status: 403, code: 'HUMAN_APPROVAL_REQUIRED', error: 'AI employees cannot self-approve or dispatch customer replies.' };
  }

  const decision = String(payload.decision || 'approve').toLowerCase();
  draft.reviewed_by_user_id = ctx.user_id;
  draft.review_notes = String(payload.review_notes || '').slice(0, 500);
  draft.reviewed_at = new Date().toISOString();

  if (decision === 'reject') {
    draft.status = 'rejected';
    db.saveDatabase();
    return { status: 200, data: { reply_draft: draft } };
  }

  if (typeof payload.edited_text === 'string' && payload.edited_text.trim()) {
    draft.draft_text = payload.edited_text.trim();
  }
  draft.status = 'approved_sent';
  draft.dispatched_at = new Date().toISOString();
  db.saveDatabase();
  return { status: 200, data: { reply_draft: draft } };
}

export function escalateCustomerTicket(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  if (!isDeptAllowed(ctx, 'CS')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for CS.' };
  }
  const ticketId = String(payload.ticket_id || '').trim();
  const targetDept = String(payload.target_department_code || 'OPS').trim().toUpperCase() || 'OPS';
  const severity = ['medium', 'high', 'critical'].includes(String(payload.severity || '').toLowerCase()) ? String(payload.severity).toLowerCase() : 'high';
  const reason = String(payload.reason || '').trim().slice(0, 1000);
  if (!ticketId || !reason) return { status: 422, error: 'ticket_id and reason are required.' };

  const s = store();
  const escCode = `CSE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const alert = {
    id: 'alt_' + crypto.randomBytes(6).toString('hex'),
    alert_code: `ALT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    source_module: 'customer_service',
    department_code: targetDept,
    country_code: ctx.country_scope || 'NG',
    severity: severity === 'medium' ? 'warning' : severity,
    title: `CS Escalation ${escCode} -> ${targetDept}`,
    details: reason,
    status: 'open',
    created_at: new Date().toISOString(),
  };
  s.hacos_executive_alerts.unshift(alert);

  const escalation = {
    id: 'cse_' + crypto.randomBytes(6).toString('hex'),
    escalation_code: escCode,
    ticket_id: ticketId,
    from_department_code: 'CS',
    target_department_code: targetDept,
    severity,
    reason,
    linked_alert_id: alert.id,
    linked_task_id: null,
    status: 'open',
    escalated_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_cs_escalations.unshift(escalation);
  db.saveDatabase();
  return { status: 201, data: { escalation } };
}
