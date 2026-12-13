/**
 * @file server/services/hacosOperationsService.ts
 * Express Preview Parity Service for HACOS Phase X — Production Operations & Continuous Improvement.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

const ALLOWED_SEVERITIES = new Set(['sev1', 'sev2', 'sev3', 'sev4']);
const ALLOWED_INCIDENT_STATUSES = new Set(['open', 'investigating', 'mitigated', 'resolved', 'closed']);
const ALLOWED_CHANGE_TYPES = new Set(['config', 'migration', 'deployment', 'security_patch', 'ai_policy']);
const ALLOWED_ENVS = new Set(['local', 'staging', 'production']);
const ALLOWED_RISKS = new Set(['low', 'medium', 'high', 'critical']);
const ALLOWED_RELEASE_STATUSES = new Set(['prepared', 'staged', 'verified', 'approved', 'released', 'rolled_back']);
const ALLOWED_REVIEW_TYPES = new Set(['access_audit', 'ai_provider_audit', 'backup_restore_drill', 'cost_efficiency', 'security_posture']);

function store(): any {
  return db.data as any;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function cleanDept(dept?: string | null, fallback = 'OPS'): string {
  const c = String(dept || fallback).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  return c || fallback;
}

function assertDeptScope(ctx: ExpressKnowledgeCtx, deptCode: string) {
  if (ctx.is_ceo) return null;
  if (ctx.is_department_scoped && Array.isArray(ctx.scoped_departments) && ctx.scoped_departments.length > 0) {
    if (!ctx.scoped_departments.includes(deptCode)) {
      return {
        ok: false as const,
        status: 403,
        code: 'HACOS_DEPARTMENT_SCOPE_DENIED',
        error: `Access denied: caller scoped to [${ctx.scoped_departments.join(', ')}] cannot access department '${deptCode}'.`,
      };
    }
  }
  return null;
}

function appendOpsAudit(
  ctx: ExpressKnowledgeCtx,
  action: string,
  resourceType: string,
  resourceId: string | null,
  diff: Record<string, any>,
  dept = 'OPS'
) {
  const s = store();
  if (!Array.isArray(s.hacos_audit_events)) s.hacos_audit_events = [];
  const prevHash = String(s.hacos_audit_events[0]?.event_hash || 'GENESIS');
  const seqNo = s.hacos_audit_events.length + 1;
  const eventHash = crypto
    .createHash('sha256')
    .update(`${prevHash}|${seqNo}|${action}|${resourceType}|${resourceId || ''}|${ctx.user_id}`)
    .digest('hex');
  s.hacos_audit_events.unshift({
    id: newId('hae'),
    seq_no: seqNo,
    actor_user_id: ctx.user_id,
    actor_name: ctx.full_name,
    actor_role: ctx.is_ceo ? 'ceo' : ctx.is_chief_of_staff ? 'chief_of_staff' : 'staff',
    department_code: dept,
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    diff_details: diff,
    result_status: 'success',
    prev_hash: prevHash,
    event_hash: eventHash,
    created_at: new Date().toISOString(),
  });
}

export function ensurePhaseXCollections() {
  const s = store();
  if (!Array.isArray(s.hacos_ops_incidents)) s.hacos_ops_incidents = [];
  if (!Array.isArray(s.hacos_ops_postmortems)) s.hacos_ops_postmortems = [];
  if (!Array.isArray(s.hacos_change_records)) s.hacos_change_records = [];
  if (!Array.isArray(s.hacos_release_records)) s.hacos_release_records = [];
  if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];

  if (!Array.isArray(s.hacos_periodic_reviews) || s.hacos_periodic_reviews.length === 0) {
    const nowMs = Date.now();
    s.hacos_periodic_reviews = [
      {
        id: 'hpr_access_90d',
        review_code: 'REV-ACCESS-90D',
        review_type: 'access_audit',
        title: 'Quarterly RBAC, CEO Lock & Privileged Scope Review',
        department_code: 'SEC',
        owner_role: 'auditor',
        cadence_days: 90,
        last_completed_at: null,
        next_due_at: new Date(nowMs + 30 * 86400 * 1000).toISOString(),
        status: 'scheduled',
        findings_notes: 'Verify zero non-CEO privilege escalation and revoke stale role overrides.',
        completed_by_user_id: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'hpr_ai_30d',
        review_code: 'REV-AIPROV-30D',
        review_type: 'ai_provider_audit',
        title: 'Monthly AI Provider Cost, Circuit Breaker & DLP Gate Audit',
        department_code: 'TECH',
        owner_role: 'chief_of_staff',
        cadence_days: 30,
        last_completed_at: null,
        next_due_at: new Date(nowMs + 14 * 86400 * 1000).toISOString(),
        status: 'scheduled',
        findings_notes: 'Inspect provider error rates, Runware lock posture, and vendor PII blocking.',
        completed_by_user_id: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'hpr_backup_14d',
        review_code: 'REV-BACKUP-14D',
        review_type: 'backup_restore_drill',
        title: 'Bi-Weekly Staging MySQL Backup & Rollback Restore Verification',
        department_code: 'OPS',
        owner_role: 'dept_head',
        cadence_days: 14,
        last_completed_at: null,
        next_due_at: new Date(nowMs + 7 * 86400 * 1000).toISOString(),
        status: 'scheduled',
        findings_notes: 'Confirm reversible migration rollback scripts restore cleanly on disposable DB.',
        completed_by_user_id: null,
        created_at: new Date().toISOString(),
      },
    ];
  }
}

export function getOperationsOverview(ctx: ExpressKnowledgeCtx) {
  ensurePhaseXCollections();
  const s = store();

  const filterDept = <T extends { department_code?: string }>(items: T[]): T[] => {
    if (ctx.is_ceo || !ctx.is_department_scoped || !ctx.scoped_departments.length) return items;
    return items.filter((item) => ctx.scoped_departments.includes(String(item.department_code || '').toUpperCase()));
  };

  const incidents = filterDept(s.hacos_ops_incidents).slice(0, 80);
  const postmortems = filterDept(s.hacos_ops_postmortems).slice(0, 60);
  const changes = filterDept(s.hacos_change_records).slice(0, 80);
  const releases = filterDept(s.hacos_release_records).slice(0, 60);
  const reviews = filterDept(s.hacos_periodic_reviews).slice(0, 60);

  return {
    ok: true as const,
    summary: {
      open_incidents: incidents.filter((i: any) => ['open', 'investigating', 'mitigated'].includes(i.status)).length,
      high_sev_open_incidents: incidents.filter((i: any) => ['sev1', 'sev2'].includes(i.severity) && !['resolved', 'closed'].includes(i.status)).length,
      postmortems_published: postmortems.filter((p: any) => p.status === 'published').length,
      pending_change_approvals: changes.filter((c: any) => c.status === 'pending_approval').length,
      total_releases: releases.length,
      periodic_reviews_total: reviews.length,
      due_or_overdue_reviews: reviews.filter((r: any) => ['due_soon', 'overdue'].includes(r.status)).length,
    },
    incidents,
    postmortems,
    changes,
    releases,
    periodic_reviews: reviews,
  };
}

export function saveIncident(ctx: ExpressKnowledgeCtx, payload: Record<string, any>, incidentId?: string) {
  ensurePhaseXCollections();
  const s = store();
  let existing: any = null;
  if (incidentId) {
    existing = s.hacos_ops_incidents.find((i: any) => i.id === incidentId);
    if (!existing) return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Incident record not found.' };
  }

  const dept = existing ? existing.department_code : cleanDept(payload.department_code, 'OPS');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const title = String(payload.title ?? existing?.title ?? '').trim();
  const summary = String(payload.summary ?? existing?.summary ?? '').trim();
  const component = String(payload.affected_component ?? existing?.affected_component ?? 'platform').trim();
  const severity = String(payload.severity ?? existing?.severity ?? 'sev3').trim().toLowerCase();
  const status = String(payload.status ?? existing?.status ?? 'open').trim().toLowerCase();
  const postmortemId =
    payload.postmortem_id !== undefined ? (String(payload.postmortem_id || '').trim() || null) : (existing?.postmortem_id ?? null);

  if (!title || !summary) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'title and summary are required.' };
  if (!ALLOWED_SEVERITIES.has(severity)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid severity.' };
  if (!ALLOWED_INCIDENT_STATUSES.has(status)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid incident status.' };

  const pmRequired = severity === 'sev1' || severity === 'sev2';
  if (pmRequired && ['resolved', 'closed'].includes(status) && !postmortemId) {
    return {
      ok: false as const,
      status: 422,
      code: 'POSTMORTEM_REQUIRED_FOR_HIGH_SEV',
      error: 'SEV-1 and SEV-2 incidents cannot be resolved or closed without a linked blameless postmortem.',
    };
  }

  const now = new Date().toISOString();
  const resolvedAt = ['resolved', 'closed'].includes(status) ? existing?.resolved_at || now : null;

  if (existing) {
    Object.assign(existing, {
      title: title.slice(0, 180),
      severity,
      status,
      affected_component: component.slice(0, 120),
      summary,
      postmortem_id: postmortemId,
      postmortem_required: pmRequired ? 1 : 0,
      resolved_at: resolvedAt,
      updated_at: now,
    });
    db.saveDatabase();
    appendOpsAudit(ctx, 'HACOS_OPS_INCIDENT_UPDATED', 'ops_incident', existing.id, { severity, status }, dept);
    return { ok: true as const, incident: existing };
  }

  const row = {
    id: newId('hoi'),
    incident_code: `INC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    title: title.slice(0, 180),
    severity,
    status,
    department_code: dept,
    country_code: String(ctx.country_scope || 'NG'),
    affected_component: component.slice(0, 120),
    summary,
    postmortem_id: postmortemId,
    postmortem_required: pmRequired ? 1 : 0,
    opened_by_user_id: ctx.user_id,
    resolved_at: resolvedAt,
    created_at: now,
    updated_at: now,
  };
  s.hacos_ops_incidents.unshift(row);
  db.saveDatabase();
  appendOpsAudit(ctx, 'HACOS_OPS_INCIDENT_CREATED', 'ops_incident', row.id, { severity, status }, dept);
  return { ok: true as const, incident: row };
}

export function createPostmortem(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseXCollections();
  const s = store();
  const incidentId = String(payload.incident_id || '').trim();
  if (!incidentId) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'incident_id is required.' };
  const incident = s.hacos_ops_incidents.find((i: any) => i.id === incidentId);
  if (!incident) return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Linked incident not found.' };

  const dept = String(incident.department_code || 'OPS');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const rootCause = String(payload.root_cause_summary || '').trim();
  const impact = String(payload.impact_summary || '').trim();
  if (!rootCause || !impact) {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'root_cause_summary and impact_summary are required.' };
  }

  const now = new Date().toISOString();
  const row = {
    id: newId('hop'),
    postmortem_code: `PM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    incident_id: incidentId,
    title: String(payload.title || `Postmortem: ${incident.title}`).slice(0, 180),
    department_code: dept,
    root_cause_summary: rootCause,
    impact_summary: impact,
    action_items: Array.isArray(payload.action_items) ? payload.action_items : [],
    blameless_verified: true,
    status: 'published',
    author_user_id: ctx.user_id,
    published_at: now,
    created_at: now,
    updated_at: now,
  };
  s.hacos_ops_postmortems.unshift(row);
  incident.postmortem_id = row.id;
  incident.updated_at = now;
  db.saveDatabase();
  appendOpsAudit(ctx, 'HACOS_OPS_POSTMORTEM_PUBLISHED', 'ops_postmortem', row.id, { incident_id: incidentId }, dept);
  return { ok: true as const, postmortem: row };
}

export function createChangeRecord(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseXCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'TECH');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const title = String(payload.title || '').trim();
  const changeType = String(payload.change_type || 'config').trim().toLowerCase();
  const env = String(payload.target_environment || 'staging').trim().toLowerCase();
  const risk = String(payload.risk_level || 'medium').trim().toLowerCase();
  const rollback = String(payload.rollback_plan || '').trim();
  const evidence = String(payload.verification_evidence || '').trim();

  if (!title) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'title is required.' };
  if (!ALLOWED_CHANGE_TYPES.has(changeType)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid change_type.' };
  if (!ALLOWED_ENVS.has(env)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid target_environment.' };
  if (!ALLOWED_RISKS.has(risk)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid risk_level.' };
  if (rollback.length < 10) {
    return {
      ok: false as const,
      status: 422,
      code: 'ROLLBACK_PLAN_REQUIRED',
      error: 'A clear rollback_plan (>= 10 characters) is mandatory for every change record.',
    };
  }

  const requiresApproval = env === 'production' || changeType === 'migration' || risk === 'high' || risk === 'critical';
  const tier = env === 'production' || risk === 'critical' ? 4 : 3;
  const changeId = newId('hcr');
  const changeCode = `CHG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();

  let approvalId: string | null = null;
  let approvalStatus = 'not_required';
  let status = 'approved';

  if (requiresApproval) {
    approvalId = newId('apr');
    s.hacos_approvals.unshift({
      id: approvalId,
      approval_code: `APR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      department_code: dept,
      country_code: String(ctx.country_scope || 'NG'),
      request_type: 'ops_change_control',
      tier,
      risk_level: risk,
      title: `Change Approval (${env}): ${title}`,
      summary: `Rollback: ${rollback}`,
      payload_json: JSON.stringify({ change_id: changeId, change_code: changeCode, target_environment: env, change_type: changeType }),
      requested_by_user_id: ctx.user_id,
      status: 'pending',
      created_at: now,
    });
    approvalStatus = 'pending';
    status = 'pending_approval';
  }

  const row = {
    id: changeId,
    change_code: changeCode,
    title: title.slice(0, 180),
    change_type: changeType,
    target_environment: env,
    risk_level: risk,
    department_code: dept,
    rollback_plan: rollback,
    verification_evidence: evidence || null,
    approval_id: approvalId,
    approval_tier: requiresApproval ? tier : 1,
    approval_status: approvalStatus,
    status,
    requested_by_user_id: ctx.user_id,
    executed_at: null,
    created_at: now,
    updated_at: now,
  };
  s.hacos_change_records.unshift(row);
  db.saveDatabase();
  appendOpsAudit(ctx, 'HACOS_OPS_CHANGE_CREATED', 'ops_change_record', row.id, { target_environment: env, approval_status: approvalStatus }, dept);
  return { ok: true as const, change: row };
}

export function transitionChangeRecord(ctx: ExpressKnowledgeCtx, changeId: string, payload: Record<string, any>) {
  ensurePhaseXCollections();
  const s = store();
  const existing = s.hacos_change_records.find((c: any) => c.id === changeId);
  if (!existing) return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Change record not found.' };

  const dept = String(existing.department_code || 'TECH');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const action = String(payload.action || 'execute').trim().toLowerCase();
  const now = new Date().toISOString();

  if (action === 'approve') {
    if (existing.approval_id) {
      if (Number(existing.approval_tier) >= 4 && !ctx.is_ceo) {
        return {
          ok: false as const,
          status: 403,
          code: 'CEO_AUTHORITY_REQUIRED',
          error: 'Tier-4 change approvals (production/critical) require CEO authority.',
        };
      }
      const perms = Array.isArray((ctx as any).permissions) ? ((ctx as any).permissions as string[]) : [];
      const denied = Array.isArray((ctx as any).denied_permissions) ? ((ctx as any).denied_permissions as string[]) : [];
      const canDecide = !denied.includes('hacos.approvals.decide') && (ctx.is_ceo || perms.includes('*') || perms.includes('hacos.approvals.decide'));
      if (!canDecide) {
        return {
          ok: false as const,
          status: 403,
          code: 'HACOS_PERMISSION_DENIED',
          error: "Access denied. Missing required 'hacos.approvals.decide' permission.",
        };
      }
      const apr = s.hacos_approvals.find((a: any) => a.id === existing.approval_id);
      const reqBy = String(apr?.requested_by_user_id || existing.requested_by_user_id || '');
      if (reqBy && reqBy === String(ctx.user_id) && (!ctx.is_ceo || Number(existing.approval_tier) < 4)) {
        return {
          ok: false as const,
          status: 403,
          code: 'SELF_APPROVAL_FORBIDDEN',
          error: 'Security policy blocks self-approval of your own request.',
        };
      }
      if (apr) {
        apr.status = 'approved';
        apr.decided_by_user_id = ctx.user_id;
        apr.decided_at = now;
      }
    } else if (existing.requested_by_user_id && String(existing.requested_by_user_id) === String(ctx.user_id) && !ctx.is_ceo) {
      return {
        ok: false as const,
        status: 403,
        code: 'SELF_APPROVAL_FORBIDDEN',
        error: 'Security policy blocks self-approval of your own request.',
      };
    }
    existing.approval_status = 'approved';
    existing.status = 'approved';
    existing.updated_at = now;
  } else if (action === 'execute') {
    let aprStatus = String(existing.approval_status);
    if (aprStatus === 'pending' && existing.approval_id) {
      const apr = s.hacos_approvals.find((a: any) => a.id === existing.approval_id);
      if (apr && apr.status === 'approved') aprStatus = 'approved';
    }
    if (aprStatus !== 'not_required' && aprStatus !== 'approved') {
      return {
        ok: false as const,
        status: 403,
        code: 'CHANGE_APPROVAL_REQUIRED',
        error: 'Change requires approved Tier 3/4 governance authorization before execution.',
      };
    }
    existing.approval_status = aprStatus;
    existing.status = 'executed';
    existing.executed_at = now;
    existing.updated_at = now;
  } else if (action === 'rollback') {
    existing.status = 'rolled_back';
    existing.updated_at = now;
  } else {
    return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid change action.' };
  }

  db.saveDatabase();
  appendOpsAudit(ctx, 'HACOS_OPS_CHANGE_TRANSITIONED', 'ops_change_record', existing.id, { action, status: existing.status }, dept);
  return { ok: true as const, change: existing };
}

export function saveReleaseRecord(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  ensurePhaseXCollections();
  const s = store();
  const dept = cleanDept(payload.department_code, 'TECH');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const versionTag = String(payload.version_tag || '').trim();
  const env = String(payload.target_environment || 'staging').trim().toLowerCase();
  const status = String(payload.status || 'staged').trim().toLowerCase();
  const summary = String(payload.test_suite_summary || '').trim();
  const passed = Number(payload.tests_passed_count ?? 0);
  const failed = Number(payload.tests_failed_count ?? 0);
  const changeId = String(payload.change_record_id || '').trim() || null;

  if (!versionTag || !summary) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'version_tag and test_suite_summary are required.' };
  if (!['staging', 'production'].includes(env)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid target_environment.' };
  if (!ALLOWED_RELEASE_STATUSES.has(status)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid release status.' };

  if (['verified', 'approved', 'released'].includes(status) && (failed > 0 || passed <= 0)) {
    return {
      ok: false as const,
      status: 422,
      code: 'FAILED_TESTS_BLOCK_RELEASE',
      error: 'Releases cannot be verified or released when tests fail or zero tests ran.',
    };
  }

  if (env === 'production' && ['approved', 'released'].includes(status)) {
    const chg = changeId ? s.hacos_change_records.find((c: any) => c.id === changeId) : null;
    if (!chg || chg.approval_status !== 'approved') {
      return {
        ok: false as const,
        status: 403,
        code: 'PRODUCTION_RELEASE_REQUIRES_APPROVED_CHANGE',
        error: 'Production releases require a linked Tier-4 approved change record.',
      };
    }
  }

  const now = new Date().toISOString();
  const row = {
    id: newId('hrr'),
    release_code: `REL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    version_tag: versionTag.slice(0, 64),
    target_environment: env,
    change_record_id: changeId,
    department_code: dept,
    test_suite_summary: summary,
    tests_passed_count: passed,
    tests_failed_count: failed,
    rollback_snapshot_ref: payload.rollback_snapshot_ref ? String(payload.rollback_snapshot_ref).slice(0, 160) : null,
    status,
    released_by_user_id: ctx.user_id,
    released_at: status === 'released' ? now : null,
    created_at: now,
    updated_at: now,
  };
  s.hacos_release_records.unshift(row);
  db.saveDatabase();
  appendOpsAudit(ctx, 'HACOS_OPS_RELEASE_RECORDED', 'ops_release_record', row.id, { version_tag: versionTag, status }, dept);
  return { ok: true as const, release: row };
}

export function saveOrCompletePeriodicReview(ctx: ExpressKnowledgeCtx, payload: Record<string, any>, reviewId?: string) {
  ensurePhaseXCollections();
  const s = store();

  if (reviewId) {
    const existing = s.hacos_periodic_reviews.find((r: any) => r.id === reviewId);
    if (!existing) return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'Periodic review record not found.' };
    const dept = String(existing.department_code || 'OPS');
    const scopeErr = assertDeptScope(ctx, dept);
    if (scopeErr) return scopeErr;

    const cadenceDays = Math.max(1, Number(existing.cadence_days || 30));
    const now = new Date();
    const nextDue = new Date(now.getTime() + cadenceDays * 86400 * 1000).toISOString();
    existing.status = 'completed';
    existing.findings_notes = String(payload.findings_notes ?? existing.findings_notes ?? 'Completed').trim();
    existing.last_completed_at = now.toISOString();
    existing.next_due_at = nextDue;
    existing.completed_by_user_id = ctx.user_id;
    db.saveDatabase();
    appendOpsAudit(ctx, 'HACOS_OPS_PERIODIC_REVIEW_COMPLETED', 'ops_periodic_review', existing.id, { review_code: existing.review_code, next_due_at: nextDue }, dept);
    return { ok: true as const, periodic_review: existing };
  }

  const dept = cleanDept(payload.department_code, 'OPS');
  const scopeErr = assertDeptScope(ctx, dept);
  if (scopeErr) return scopeErr;

  const title = String(payload.title || '').trim();
  const reviewType = String(payload.review_type || 'access_audit').trim().toLowerCase();
  const cadenceDays = Math.max(1, Math.min(365, Number(payload.cadence_days || 30)));
  if (!title) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'title is required.' };
  if (!ALLOWED_REVIEW_TYPES.has(reviewType)) return { ok: false as const, status: 422, code: 'VALIDATION_ERROR', error: 'Invalid review_type.' };

  const now = new Date();
  const row = {
    id: newId('hpr'),
    review_code: `REV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    review_type: reviewType,
    title: title.slice(0, 180),
    department_code: dept,
    owner_role: String(payload.owner_role || 'chief_of_staff').slice(0, 64),
    cadence_days: cadenceDays,
    last_completed_at: null,
    next_due_at: new Date(now.getTime() + cadenceDays * 86400 * 1000).toISOString(),
    status: 'scheduled',
    findings_notes: payload.findings_notes ? String(payload.findings_notes).trim() : null,
    completed_by_user_id: null,
    created_at: now.toISOString(),
  };
  s.hacos_periodic_reviews.unshift(row);
  db.saveDatabase();
  return { ok: true as const, periodic_review: row };
}
