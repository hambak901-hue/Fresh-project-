/**
 * @file server/services/hacosReportingAutomationService.ts
 * Express Preview Parity Service for HACOS Phase T — Reporting, Schedules & Automation.
 * Zero duplicate wallet, ledger, transaction, customer, or task engines.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';

const HARD_BLOCKED_AI_ACTIONS = new Set([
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
]);

function store(): any {
  return db.data as any;
}

export function ensurePhaseTCollections() {
  const s = store();
  if (!Array.isArray(s.hacos_report_definitions)) {
    s.hacos_report_definitions = [
      {
        id: 'hrd_exec_daily',
        definition_code: 'EXEC_DAILY_DIGEST',
        title: 'Executive Daily Operations & Governance Digest',
        audience: 'executive',
        cadence: 'daily',
        department_code: 'EXEC',
        country_code: 'NG',
        selected_metrics: ['active_users', 'settled_revenue_ngn', 'open_alerts', 'pending_approvals', 'project_tasks', 'ai_budget_spent_usd'],
        recipients: ['ceo', 'chief_of_staff'],
        export_formats: ['csv', 'pdf', 'json'],
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'hrd_fin_weekly',
        definition_code: 'FIN_WEEKLY_AUDIT',
        title: 'Weekly Treasury, Billing & Reconciliation Report',
        audience: 'finance',
        cadence: 'weekly',
        department_code: 'FIN',
        country_code: 'NG',
        selected_metrics: ['settled_revenue_ngn', 'pending_funding_requests', 'open_finance_discrepancies', 'commercial_invoices'],
        recipients: ['ceo', 'finance_head', 'auditor'],
        export_formats: ['csv', 'pdf', 'json'],
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'hrd_ops_monthly',
        definition_code: 'OPS_MONTHLY_SLA',
        title: 'Monthly Department Fulfilment & SLA Performance',
        audience: 'operations',
        cadence: 'monthly',
        department_code: 'OPS',
        country_code: 'NG',
        selected_metrics: ['department_tasks', 'project_tasks', 'outbound_provider_health', 'published_knowledge_docs'],
        recipients: ['chief_of_staff', 'ops_head'],
        export_formats: ['csv', 'pdf', 'json'],
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
    ];
  }
  if (!Array.isArray(s.hacos_reports)) s.hacos_reports = [];
  if (!Array.isArray(s.hacos_automation_schedules)) {
    s.hacos_automation_schedules = [
      {
        id: 'has_exec_0800',
        schedule_code: 'SCHED_EXEC_0800_WAT',
        name: '08:00 WAT Executive Daily Digest',
        schedule_kind: 'report_generation',
        target_id: 'hrd_exec_daily',
        department_code: 'EXEC',
        country_code: 'NG',
        cadence: 'daily',
        cron_expression: '0 8 * * *',
        timezone: 'Africa/Lagos',
        run_hour: 8,
        run_minute: 0,
        day_of_week: null,
        day_of_month: null,
        interval_minutes: null,
        missed_job_policy: 'run_once_catchup',
        missed_runs_recovered: 0,
        last_period_window_key: null,
        last_run_at_utc: null,
        next_run_at_utc: (() => {
          const r = computeNextRunUtc('daily', 'Africa/Lagos', 8, 0);
          return r.ok ? r.next_run_at_utc : null;
        })(),
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'has_fin_mon',
        schedule_code: 'SCHED_FIN_MON_0800',
        name: 'Monday 08:00 WAT Finance Audit Snapshot',
        schedule_kind: 'report_generation',
        target_id: 'hrd_fin_weekly',
        department_code: 'FIN',
        country_code: 'NG',
        cadence: 'weekly',
        cron_expression: '0 8 * * 1',
        timezone: 'Africa/Lagos',
        run_hour: 8,
        run_minute: 0,
        day_of_week: 1,
        day_of_month: null,
        interval_minutes: null,
        missed_job_policy: 'run_once_catchup',
        missed_runs_recovered: 0,
        last_period_window_key: null,
        last_run_at_utc: null,
        next_run_at_utc: (() => {
          const r = computeNextRunUtc('weekly', 'Africa/Lagos', 8, 0, 1);
          return r.ok ? r.next_run_at_utc : null;
        })(),
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
    ];
  }
  if (!Array.isArray(s.hacos_automation_workflows)) {
    s.hacos_automation_workflows = [
      {
        id: 'haw_exec_brief',
        workflow_code: 'WF_EXEC_REPORT_PUBLISH',
        name: 'Executive Digest Snapshot & Governance Check',
        version: 1,
        owner_user_id: null,
        owner_role: 'chief_of_staff',
        department_code: 'EXEC',
        country_code: 'NG',
        trigger_type: 'scheduled',
        action_type: 'generate_executive_report',
        input_schema: { required: ['period_key'], properties: { period_key: { type: 'string' }, department_code: { type: 'string' } } },
        required_permission: 'hacos.automation.execute',
        requires_approval: false,
        approval_tier: 1,
        ai_governed: false,
        ai_guardrail_mode: 'advisory_only',
        retry_max_attempts: 3,
        timeout_seconds: 30,
        budget_cap_usd: 0,
        failure_route: 'dead_letter',
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'haw_ai_ops_triage',
        workflow_code: 'WF_AI_OPS_ESCALATION',
        name: 'AI-Assisted Operations SLA Escalation Review',
        version: 1,
        owner_user_id: null,
        owner_role: 'dept_head',
        department_code: 'OPS',
        country_code: 'NG',
        trigger_type: 'event_driven',
        action_type: 'ops_sla_escalation_review',
        input_schema: { required: ['department_code'], properties: { department_code: { type: 'string' }, reason: { type: 'string' } } },
        required_permission: 'hacos.automation.execute',
        requires_approval: true,
        approval_tier: 2,
        ai_governed: true,
        ai_guardrail_mode: 'approval_required',
        retry_max_attempts: 3,
        timeout_seconds: 45,
        budget_cap_usd: 0.25,
        failure_route: 'dead_letter',
        status: 'active',
        created_at: '2026-12-01T08:00:00.000Z',
        updated_at: '2026-12-01T08:00:00.000Z',
      },
    ];
  }
  if (!Array.isArray(s.hacos_automation_runs)) s.hacos_automation_runs = [];
  if (!Array.isArray(s.hacos_job_dead_letters)) s.hacos_job_dead_letters = [];
  if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
  return s;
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

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  const allowed = ctx.scoped_departments.map((d) => d.toUpperCase());
  return allowed.includes(deptCode.toUpperCase());
}

export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (str !== '' && /^[=+\-@\t\r]/.test(str)) {
    str = "'" + str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function getLocalPartsInTz(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 1=Mon..7=Sun
} {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const dowMap: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour === '24' ? 0 : parts.hour),
    minute: Number(parts.minute),
    weekday: dowMap[parts.weekday] || 1,
  };
}

/**
 * Convert a wall-clock local date/time in an IANA timezone to UTC Date reliably across DST shifts.
 */
function zonedWallClockToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  let guessUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  // Two-pass fixed-point offset refinement handles spring/fall DST transitions cleanly
  for (let i = 0; i < 3; i++) {
    const lp = getLocalPartsInTz(new Date(guessUtcMs), timeZone);
    const desiredWallMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const actualWallMs = Date.UTC(lp.year, lp.month - 1, lp.day, lp.hour, lp.minute, 0, 0);
    const diff = desiredWallMs - actualWallMs;
    if (diff === 0) break;
    guessUtcMs += diff;
  }
  return new Date(guessUtcMs);
}

export function computeNextRunUtc(
  cadence: string,
  timezone = 'Africa/Lagos',
  runHour = 8,
  runMinute = 0,
  dayOfWeek?: number | null,
  dayOfMonth?: number | null,
  intervalMinutes?: number | null,
  referenceUtcIso?: string | null
): { ok: true; next_run_at_utc: string; current_window_key: string; timezone: string } | { ok: false; status: number; code: string; error: string } {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone }).format(new Date());
  } catch {
    return { ok: false, status: 422, code: 'INVALID_TIMEZONE', error: `Invalid IANA timezone '${timezone}'.` };
  }

  const now = referenceUtcIso ? new Date(referenceUtcIso) : new Date();
  const h = Math.max(0, Math.min(23, Number(runHour || 0)));
  const m = Math.max(0, Math.min(59, Number(runMinute || 0)));
  const lp = getLocalPartsInTz(now, timezone);

  if (cadence === 'interval_minutes') {
    const mins = Math.max(5, Math.min(1440, Number(intervalMinutes || 60)));
    const bucket = Math.floor(now.getTime() / (mins * 60000));
    const bucketIso = new Date(bucket * mins * 60000).toISOString().slice(0, 16);
    const nextUtc = new Date(now.getTime() + mins * 60000);
    return {
      ok: true,
      next_run_at_utc: nextUtc.toISOString(),
      current_window_key: `${bucketIso}_${mins}m`,
      timezone,
    };
  }

  let targetDate = zonedWallClockToUtc(lp.year, lp.month, lp.day, h, m, timezone);
  let windowKey = `${lp.year}-${String(lp.month).padStart(2, '0')}-${String(lp.day).padStart(2, '0')}`;

  if (cadence === 'weekly') {
    const targetDow = Math.max(1, Math.min(7, Number(dayOfWeek || 1)));
    const deltaDays = (targetDow - lp.weekday + 7) % 7;
    const baseUtcDay = new Date(Date.UTC(lp.year, lp.month - 1, lp.day + deltaDays));
    targetDate = zonedWallClockToUtc(baseUtcDay.getUTCFullYear(), baseUtcDay.getUTCMonth() + 1, baseUtcDay.getUTCDate(), h, m, timezone);
    if (targetDate.getTime() <= now.getTime()) {
      const plus7 = new Date(Date.UTC(baseUtcDay.getUTCFullYear(), baseUtcDay.getUTCMonth(), baseUtcDay.getUTCDate() + 7));
      targetDate = zonedWallClockToUtc(plus7.getUTCFullYear(), plus7.getUTCMonth() + 1, plus7.getUTCDate(), h, m, timezone);
    }
    const startOfYear = new Date(Date.UTC(lp.year, 0, 1));
    const dayOfYear = Math.floor((Date.UTC(lp.year, lp.month - 1, lp.day) - startOfYear.getTime()) / 86400000) + 1;
    windowKey = `${lp.year}-W${String(Math.ceil(dayOfYear / 7)).padStart(2, '0')}`;
  } else if (cadence === 'monthly') {
    const dom = Math.max(1, Math.min(28, Number(dayOfMonth || 1)));
    targetDate = zonedWallClockToUtc(lp.year, lp.month, dom, h, m, timezone);
    if (targetDate.getTime() <= now.getTime()) {
      const nextMonth = lp.month === 12 ? 1 : lp.month + 1;
      const nextYear = lp.month === 12 ? lp.year + 1 : lp.year;
      targetDate = zonedWallClockToUtc(nextYear, nextMonth, dom, h, m, timezone);
    }
    windowKey = `${lp.year}-${String(lp.month).padStart(2, '0')}`;
  } else {
    if (targetDate.getTime() <= now.getTime()) {
      const nextDay = new Date(Date.UTC(lp.year, lp.month - 1, lp.day + 1));
      targetDate = zonedWallClockToUtc(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate(), h, m, timezone);
    }
  }

  return {
    ok: true,
    next_run_at_utc: targetDate.toISOString(),
    current_window_key: windowKey,
    timezone,
  };
}

export function collectSourceMetrics(deptCode?: string | null, countryCode = 'NG') {
  const s = store();
  const filterDept = deptCode && deptCode !== 'ALL' ? deptCode.toUpperCase() : null;
  const users: any[] = s.users || [];
  const txs: any[] = s.transactions || [];
  const fundingReqs: any[] = s.manual_funding_requests || [];
  const alerts: any[] = s.hacos_executive_alerts || [];
  const approvals: any[] = s.hacos_approvals || [];
  const deptTasks: any[] = s.hacos_department_tasks || [];
  const projectTasks: any[] = s.hacos_project_tasks || [];
  const discrepancies: any[] = s.hacos_finance_discrepancies || [];
  const invoices: any[] = s.hacos_commercial_invoices || [];
  const knowledge: any[] = s.hacos_knowledge_documents || [];
  const budgets: any[] = s.hacos_budgets || [];
  const providers: any[] = s.hacos_outbound_providers || [];

  const byDept = (arr: any[]) => (filterDept ? arr.filter((x) => String(x.department_code || '').toUpperCase() === filterDept) : arr);

  const settledRev = txs
    .filter((t) => t.type === 'debit' && ['success', 'completed'].includes(String(t.status || '').toLowerCase()))
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const aiSpentUsd = byDept(budgets).reduce((sum, b) => sum + Number(b.spent_usd || 0), 0);
  const healthyProviders = providers.filter((p) => p.health_status === 'healthy').length;

  const missingFlags: string[] = [];
  const citations: string[] = [];
  const metrics: Record<string, { value: string | number; status: 'collected' | 'unavailable'; source: string }> = {};

  const record = (key: string, val: string | number | null | undefined, source: string) => {
    if (val === null || val === undefined) {
      metrics[key] = { value: 'N/A (not collected)', status: 'unavailable', source };
      missingFlags.push(`${key}: N/A (not collected)`);
    } else {
      metrics[key] = { value: val, status: 'collected', source };
      citations.push(source);
    }
  };

  record('active_users', users.filter((u) => u.status === 'active').length, 'collection:users');
  record('settled_revenue_ngn', Number(settledRev.toFixed(2)), 'collection:transactions');
  record('pending_funding_requests', fundingReqs.filter((r) => r.status === 'pending').length, 'collection:manual_funding_requests');
  record('open_alerts', byDept(alerts).filter((a) => a.status === 'open').length, 'collection:hacos_executive_alerts');
  record('pending_approvals', byDept(approvals).filter((a) => a.status === 'pending').length, 'collection:hacos_approvals');
  record('department_tasks', byDept(deptTasks).length, 'collection:hacos_department_tasks');
  record('project_tasks', byDept(projectTasks).length, 'collection:hacos_project_tasks');
  record('open_finance_discrepancies', discrepancies.filter((d) => d.status === 'open').length, 'collection:hacos_finance_discrepancies');
  record('commercial_invoices', invoices.length, 'collection:hacos_commercial_invoices');
  record('published_knowledge_docs', byDept(knowledge).filter((k) => k.lifecycle_status === 'published').length, 'collection:hacos_knowledge_documents');
  record('ai_budget_spent_usd', Number(aiSpentUsd.toFixed(4)), 'collection:hacos_budgets');
  record('outbound_provider_health', providers.length > 0 ? `${healthyProviders}/${providers.length} healthy` : null, 'collection:hacos_outbound_providers');
  record('live_provider_wallet_balances', null, 'external_provider_balance_api');

  return {
    department_code: filterDept || 'ALL',
    country_code: countryCode,
    collected_at_utc: new Date().toISOString(),
    metrics,
    citations: Array.from(new Set(citations)),
    missing_data_flags: missingFlags,
  };
}

export function getReportingOverview(ctx: ExpressKnowledgeCtx) {
  const s = ensurePhaseTCollections();
  const filterScope = <T extends { department_code?: string }>(items: T[]): T[] => {
    if (!ctx.is_department_scoped) return items;
    const allowed = new Set(ctx.scoped_departments.map((d) => d.toUpperCase()));
    return items.filter((item) => allowed.has(String(item.department_code || 'EXEC').toUpperCase()));
  };

  const definitions = filterScope(s.hacos_report_definitions);
  const reports = filterScope(s.hacos_reports);
  const schedules = filterScope(s.hacos_automation_schedules);
  const workflows = filterScope(s.hacos_automation_workflows);
  const runs = filterScope(s.hacos_automation_runs);
  const deadLetters = filterScope(s.hacos_job_dead_letters);
  const sampleDept = ctx.is_department_scoped ? (ctx.scoped_departments[0] || 'NONE') : null;

  return {
    ok: true,
    summary: {
      definitions: definitions.length,
      reports: reports.length,
      active_schedules: schedules.filter((sc: any) => sc.status === 'active').length,
      workflows: workflows.length,
      runs: runs.length,
      open_dead_letters: deadLetters.filter((d: any) => d.status === 'open').length,
    },
    cron_worker_enabled: Boolean(s.hacos_feature_flags?.future_phases?.cron_worker),
    definitions,
    reports,
    schedules,
    workflows,
    runs,
    dead_letters: deadLetters,
    live_snapshot: collectSourceMetrics(sampleDept, ctx.country_scope || 'NG'),
  };
}

export function saveReportDefinition(ctx: ExpressKnowledgeCtx, payload: any, defId?: string) {
  const s = ensurePhaseTCollections();
  const title = String(payload?.title || '').trim().slice(0, 160);
  let code = String(payload?.definition_code || '').trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_');
  if (!code && title) {
    code = `RPT_${title.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 30)}`;
  }
  const deptCode = String(payload?.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  if (!title || !code) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Report definition title and code are required.' };
  }
  if (!isDeptAllowed(ctx, deptCode)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: `Department '${deptCode}' is outside your governance scope.` };
  }

  const now = new Date().toISOString();
  if (defId) {
    const existing = s.hacos_report_definitions.find((d: any) => d.id === defId);
    if (!existing) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Report definition not found.' };
    if (!isDeptAllowed(ctx, existing.department_code)) {
      return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Definition outside department scope.' };
    }
    Object.assign(existing, {
      title,
      audience: payload.audience || existing.audience,
      cadence: payload.cadence || existing.cadence,
      department_code: deptCode,
      country_code: String(payload.country_code || existing.country_code || 'NG').toUpperCase(),
      selected_metrics: Array.isArray(payload.selected_metrics) ? payload.selected_metrics : existing.selected_metrics,
      recipients: Array.isArray(payload.recipients) ? payload.recipients : existing.recipients,
      status: payload.status || existing.status,
      updated_at: now,
    });
    db.saveDatabase();
    return { ok: true, definition: existing };
  }

  const def = {
    id: 'hrd_' + crypto.randomBytes(6).toString('hex'),
    definition_code: code,
    title,
    audience: payload.audience || 'executive',
    cadence: payload.cadence || 'daily',
    department_code: deptCode,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    selected_metrics: Array.isArray(payload.selected_metrics) && payload.selected_metrics.length > 0
      ? payload.selected_metrics
      : ['active_users', 'settled_revenue_ngn', 'open_alerts', 'pending_approvals'],
    recipients: Array.isArray(payload.recipients) ? payload.recipients : ['ceo'],
    export_formats: ['csv', 'pdf', 'json'],
    status: payload.status || 'active',
    created_by_user_id: ctx.user_id,
    created_at: now,
    updated_at: now,
  };
  s.hacos_report_definitions.unshift(def);
  appendAudit(ctx.user_id, 'HACOS_REPORT_DEFINITION_SAVED', 'report_definition', def.id, { code, deptCode });
  db.saveDatabase();
  return { ok: true, definition: def };
}

export function generateReport(ctx: ExpressKnowledgeCtx, payload: any, scheduleId?: string | null) {
  const s = ensurePhaseTCollections();
  const defId = payload?.definition_id ? String(payload.definition_id) : null;
  const def = defId ? s.hacos_report_definitions.find((d: any) => d.id === defId) : null;
  if (defId && !def) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Referenced report definition not found.' };
  }

  const deptCode = String(payload?.department_code || def?.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  const countryCode = String(payload?.country_code || def?.country_code || ctx.country_scope || 'NG').trim().toUpperCase();
  if (!isDeptAllowed(ctx, deptCode)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: `Department '${deptCode}' is outside your governance scope.` };
  }

  const tz = String(payload?.timezone || 'Africa/Lagos');
  const periodKey = String(payload?.period_key || new Date().toISOString().slice(0, 10));
  const audience = String(payload?.audience || def?.audience || 'executive');
  const reportType = String(payload?.report_type || 'custom_builder');
  const title = String(payload?.title || def?.title || `HACOS ${deptCode} Report (${periodKey})`).slice(0, 180);

  const scopeForMetrics = audience === 'executive' && !ctx.is_department_scoped && deptCode === 'ALL' ? null : deptCode;
  const collected = collectSourceMetrics(scopeForMetrics, countryCode);
  const selectedKeys: string[] = Array.isArray(payload?.selected_metrics) && payload.selected_metrics.length > 0
    ? payload.selected_metrics
    : (def?.selected_metrics || Object.keys(collected.metrics));

  const snapshotMetrics: Record<string, any> = {};
  const missingFlags = [...collected.missing_data_flags];
  for (const k of selectedKeys) {
    if (collected.metrics[k]) {
      snapshotMetrics[k] = collected.metrics[k];
    } else {
      snapshotMetrics[k] = { value: 'N/A (not collected)', status: 'unavailable', source: 'unmapped_metric' };
      missingFlags.push(`${k}: N/A (not collected)`);
    }
  }

  const mdLines = [
    `# ${title}`,
    `Period: ${periodKey} (${tz}) | Department: ${deptCode} | Country: ${countryCode}`,
    '',
    '## Collected Source-of-Truth Metrics',
    ...Object.entries(snapshotMetrics).map(([k, v]) => `- **${k}**: ${v.value} (source: ${v.source})`),
  ];

  const report = {
    id: 'rep_' + crypto.randomBytes(6).toString('hex'),
    report_code: `REP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    definition_id: defId,
    title,
    report_type: reportType,
    audience,
    department_code: deptCode,
    country_code: countryCode,
    period_key: periodKey,
    timezone: tz,
    summary_markdown: mdLines.join('\n'),
    metrics_snapshot: snapshotMetrics,
    citations: collected.citations,
    missing_data_flags: Array.from(new Set(missingFlags)),
    schedule_id: scheduleId || null,
    generated_by_user_id: ctx.user_id,
    generated_by_name: ctx.full_name,
    export_count: 0,
    last_exported_at: null,
    created_at: new Date().toISOString(),
  };

  s.hacos_reports.unshift(report);
  appendAudit(ctx.user_id, 'HACOS_REPORT_GENERATED', 'report', report.id, { report_code: report.report_code, deptCode, periodKey });
  db.saveDatabase();
  return { ok: true, report };
}

export function exportReport(ctx: ExpressKnowledgeCtx, reportId: string, format = 'csv') {
  const s = ensurePhaseTCollections();
  const report = s.hacos_reports.find((r: any) => r.id === reportId || r.report_code === reportId);
  if (!report) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Saved report not found.' };
  }
  if (!isDeptAllowed(ctx, report.department_code || 'EXEC')) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Report outside department scope.' };
  }

  report.export_count = Number(report.export_count || 0) + 1;
  report.last_exported_at = new Date().toISOString();

  const header = ['Report Code', 'Title', 'Department', 'Period', 'Metric Key', 'Metric Value', 'Collection Status', 'Source'].map(escapeCsvCell).join(',');
  const rows = Object.entries(report.metrics_snapshot || {}).map(([k, m]: [string, any]) =>
    [report.report_code, report.title, report.department_code, report.period_key, k, m?.value ?? 'N/A (not collected)', m?.status ?? 'unavailable', m?.source ?? 'unknown']
      .map(escapeCsvCell)
      .join(',')
  );
  const csvContent = [header, ...rows].join('\r\n');

  appendAudit(ctx.user_id, 'HACOS_REPORT_EXPORTED', 'report', report.id, { report_code: report.report_code, format });
  db.saveDatabase();

  return {
    ok: true,
    report,
    format: format.toLowerCase(),
    csv_content: csvContent,
    filename: `${String(report.report_code || 'hacos-report').toLowerCase()}.csv`,
  };
}

export function saveSchedule(ctx: ExpressKnowledgeCtx, payload: any, scheduleId?: string) {
  const s = ensurePhaseTCollections();
  const name = String(payload?.name || '').trim().slice(0, 160);
  const targetId = String(payload?.target_id || 'hrd_exec_daily').trim();
  const deptCode = String(payload?.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  const cadence = String(payload?.cadence || 'daily').toLowerCase();
  const timezone = String(payload?.timezone || 'Africa/Lagos').trim();
  const runHour = Number(payload?.run_hour ?? 8);
  const runMinute = Number(payload?.run_minute ?? 0);
  const dayOfWeek = payload?.day_of_week !== undefined && payload?.day_of_week !== null ? Number(payload.day_of_week) : null;
  const dayOfMonth = payload?.day_of_month !== undefined && payload?.day_of_month !== null ? Number(payload.day_of_month) : null;
  const intervalMins = payload?.interval_minutes !== undefined && payload?.interval_minutes !== null ? Number(payload.interval_minutes) : null;
  const missedPolicy = payload?.missed_job_policy === 'skip_to_next' ? 'skip_to_next' : 'run_once_catchup';

  if (!name || !targetId) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Schedule name and target_id are required.' };
  }
  if (!isDeptAllowed(ctx, deptCode)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Schedule department outside your governance scope.' };
  }

  const nextCalc = computeNextRunUtc(cadence, timezone, runHour, runMinute, dayOfWeek, dayOfMonth, intervalMins);
  if (!nextCalc.ok) return nextCalc;

  const now = new Date().toISOString();
  if (scheduleId) {
    const existing = s.hacos_automation_schedules.find((sc: any) => sc.id === scheduleId);
    if (!existing) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Schedule not found.' };
    if (!isDeptAllowed(ctx, existing.department_code)) {
      return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Schedule outside department scope.' };
    }
    Object.assign(existing, {
      name,
      schedule_kind: payload.schedule_kind || existing.schedule_kind,
      target_id: targetId,
      department_code: deptCode,
      cadence,
      timezone,
      run_hour: runHour,
      run_minute: runMinute,
      day_of_week: dayOfWeek,
      day_of_month: dayOfMonth,
      interval_minutes: intervalMins,
      missed_job_policy: missedPolicy,
      next_run_at_utc: nextCalc.next_run_at_utc,
      status: payload.status || existing.status,
      updated_at: now,
    });
    db.saveDatabase();
    return { ok: true, schedule: existing };
  }

  const sched = {
    id: 'has_' + crypto.randomBytes(6).toString('hex'),
    schedule_code: String(payload?.schedule_code || `SCHED_${crypto.randomBytes(3).toString('hex').toUpperCase()}`),
    name,
    schedule_kind: payload.schedule_kind || 'report_generation',
    target_id: targetId,
    department_code: deptCode,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    cadence,
    cron_expression: String(payload.cron_expression || `${runMinute} ${runHour} * * *`),
    timezone,
    run_hour: runHour,
    run_minute: runMinute,
    day_of_week: dayOfWeek,
    day_of_month: dayOfMonth,
    interval_minutes: intervalMins,
    missed_job_policy: missedPolicy,
    missed_runs_recovered: 0,
    last_period_window_key: null,
    last_run_at_utc: null,
    next_run_at_utc: nextCalc.next_run_at_utc,
    status: payload.status || 'active',
    created_by_user_id: ctx.user_id,
    created_at: now,
    updated_at: now,
  };
  s.hacos_automation_schedules.unshift(sched);
  appendAudit(ctx.user_id, 'HACOS_SCHEDULE_SAVED', 'automation_schedule', sched.id, { schedule_code: sched.schedule_code, timezone });
  db.saveDatabase();
  return { ok: true, schedule: sched };
}

export function triggerSchedule(ctx: ExpressKnowledgeCtx, scheduleId: string, payload: any = {}) {
  const s = ensurePhaseTCollections();
  const sched = s.hacos_automation_schedules.find((sc: any) => sc.id === scheduleId || sc.schedule_code === scheduleId);
  if (!sched) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Schedule not found.' };
  }
  if (!isDeptAllowed(ctx, sched.department_code)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Schedule outside department scope.' };
  }
  if (sched.status !== 'active') {
    return { ok: false, status: 409, code: 'SCHEDULE_NOT_ACTIVE', error: 'Cannot trigger a paused or archived schedule.' };
  }

  const refIso = payload?.simulated_utc_now ? String(payload.simulated_utc_now) : null;
  const refMs = refIso ? new Date(refIso).getTime() : Date.now();
  const nextCalc = computeNextRunUtc(
    sched.cadence,
    sched.timezone,
    sched.run_hour,
    sched.run_minute,
    sched.day_of_week,
    sched.day_of_month,
    sched.interval_minutes,
    refIso
  );
  if (!nextCalc.ok) return nextCalc;

  const windowKey = String(payload?.window_key || nextCalc.current_window_key);
  const idemKey = `sched:${sched.id}:${windowKey}`;
  const existingRun = s.hacos_automation_runs.find((r: any) => r.idempotency_key === idemKey);
  if (existingRun) {
    return {
      ok: true,
      duplicate_blocked: true,
      window_key: windowKey,
      existing_run: existingRun,
      message: `Duplicate trigger blocked for window '${windowKey}'.`,
    };
  }

  const isCatchup = Boolean(sched.next_run_at_utc && new Date(sched.next_run_at_utc).getTime() < refMs);
  if (isCatchup && sched.missed_job_policy === 'skip_to_next') {
    sched.next_run_at_utc = nextCalc.next_run_at_utc;
    sched.last_period_window_key = windowKey;
    sched.updated_at = new Date().toISOString();
    db.saveDatabase();
    return {
      ok: true,
      skipped_missed_window: true,
      window_key: windowKey,
      next_run_at_utc: nextCalc.next_run_at_utc,
    };
  }

  let generatedReport: any = null;
  if (sched.schedule_kind === 'report_generation') {
    const repRes = generateReport(ctx, {
      definition_id: sched.target_id,
      department_code: sched.department_code,
      country_code: sched.country_code,
      period_key: windowKey,
      timezone: sched.timezone,
      report_type: sched.cadence === 'weekly' ? 'executive_weekly' : sched.cadence === 'monthly' ? 'executive_monthly' : 'executive_daily',
    }, sched.id);
    if (!repRes.ok) return repRes;
    generatedReport = repRes.report;
  }

  const nowIso = new Date().toISOString();
  const run = {
    id: 'hrun_' + crypto.randomBytes(6).toString('hex'),
    run_code: `RUN-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    workflow_id: null,
    schedule_id: sched.id,
    idempotency_key: idemKey,
    trigger_source: isCatchup ? 'schedule_catchup' : 'schedule_window',
    department_code: sched.department_code,
    country_code: sched.country_code,
    status: 'completed',
    attempt_count: 1,
    max_attempts: 3,
    approval_id: null,
    approval_status: 'not_required',
    estimated_cost_usd: 0,
    input_payload: { window_key: windowKey, timezone: sched.timezone },
    output_summary: { report_id: generatedReport?.id || null, catchup: isCatchup },
    error_message: null,
    started_at: nowIso,
    completed_at: nowIso,
    created_by_user_id: ctx.user_id,
    created_at: nowIso,
  };
  s.hacos_automation_runs.unshift(run);

  sched.last_run_at_utc = nowIso;
  sched.last_period_window_key = windowKey;
  sched.next_run_at_utc = nextCalc.next_run_at_utc;
  if (isCatchup) sched.missed_runs_recovered = Number(sched.missed_runs_recovered || 0) + 1;
  sched.updated_at = nowIso;

  db.saveDatabase();
  return {
    ok: true,
    duplicate_blocked: false,
    catchup_recovered: isCatchup,
    window_key: windowKey,
    next_run_at_utc: nextCalc.next_run_at_utc,
    run,
    report: generatedReport,
  };
}

export function saveWorkflow(ctx: ExpressKnowledgeCtx, payload: any, workflowId?: string) {
  const s = ensurePhaseTCollections();
  const name = String(payload?.name || '').trim().slice(0, 160);
  const deptCode = String(payload?.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  const actionType = String(payload?.action_type || 'ops_sla_escalation_review').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  const aiGoverned = Boolean(payload?.ai_governed);

  if (!name || !actionType) {
    return { ok: false, status: 422, code: 'VALIDATION_ERROR', error: 'Workflow name and action_type are required.' };
  }
  if (!isDeptAllowed(ctx, deptCode)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Workflow department outside your scope.' };
  }
  if (aiGoverned && HARD_BLOCKED_AI_ACTIONS.has(actionType)) {
    return { ok: false, status: 403, code: 'AI_AUTONOMOUS_MUTATION_BLOCKED', error: `AI governance policy blocks registering action '${actionType}'.` };
  }

  const now = new Date().toISOString();
  if (workflowId) {
    const existing = s.hacos_automation_workflows.find((w: any) => w.id === workflowId);
    if (!existing) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Workflow not found.' };
    if (!isDeptAllowed(ctx, existing.department_code)) {
      return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Workflow outside department scope.' };
    }
    Object.assign(existing, {
      name,
      version: Number(existing.version || 1) + 1,
      department_code: deptCode,
      trigger_type: payload.trigger_type || existing.trigger_type,
      action_type: actionType,
      requires_approval: payload.requires_approval !== undefined ? Boolean(payload.requires_approval) : existing.requires_approval,
      approval_tier: Number(payload.approval_tier ?? existing.approval_tier),
      ai_governed: aiGoverned,
      ai_guardrail_mode: payload.ai_guardrail_mode || existing.ai_guardrail_mode,
      retry_max_attempts: Math.max(1, Math.min(5, Number(payload.retry_max_attempts ?? existing.retry_max_attempts ?? 3))),
      timeout_seconds: Math.max(5, Math.min(300, Number(payload.timeout_seconds ?? existing.timeout_seconds ?? 30))),
      budget_cap_usd: Math.max(0, Number(payload.budget_cap_usd ?? existing.budget_cap_usd ?? 0.25)),
      failure_route: payload.failure_route || existing.failure_route,
      input_schema: payload.input_schema || existing.input_schema,
      status: payload.status || existing.status,
      updated_at: now,
    });
    db.saveDatabase();
    return { ok: true, workflow: existing };
  }

  const wf = {
    id: 'haw_' + crypto.randomBytes(6).toString('hex'),
    workflow_code: String(payload?.workflow_code || `WF_${crypto.randomBytes(3).toString('hex').toUpperCase()}`),
    name,
    version: 1,
    owner_user_id: ctx.user_id,
    owner_role: ctx.is_ceo ? 'ceo' : ctx.is_chief_of_staff ? 'chief_of_staff' : 'operator',
    department_code: deptCode,
    country_code: String(payload.country_code || ctx.country_scope || 'NG').toUpperCase(),
    trigger_type: payload.trigger_type || 'manual',
    action_type: actionType,
    input_schema: payload.input_schema || { required: [], properties: {} },
    required_permission: 'hacos.automation.execute',
    requires_approval: payload.requires_approval !== undefined ? Boolean(payload.requires_approval) : true,
    approval_tier: Math.max(1, Math.min(4, Number(payload.approval_tier ?? 2))),
    ai_governed: aiGoverned,
    ai_guardrail_mode: payload.ai_guardrail_mode || 'approval_required',
    retry_max_attempts: Math.max(1, Math.min(5, Number(payload.retry_max_attempts ?? 3))),
    timeout_seconds: Math.max(5, Math.min(300, Number(payload.timeout_seconds ?? 30))),
    budget_cap_usd: Math.max(0, Number(payload.budget_cap_usd ?? 0.25)),
    failure_route: payload.failure_route || 'dead_letter',
    status: payload.status || 'active',
    created_at: now,
    updated_at: now,
  };
  s.hacos_automation_workflows.unshift(wf);
  appendAudit(ctx.user_id, 'HACOS_AUTOMATION_WORKFLOW_SAVED', 'automation_workflow', wf.id, { workflow_code: wf.workflow_code, deptCode });
  db.saveDatabase();
  return { ok: true, workflow: wf };
}

export function executeWorkflow(ctx: ExpressKnowledgeCtx, workflowId: string, payload: any = {}) {
  const s = ensurePhaseTCollections();
  const wf = s.hacos_automation_workflows.find((w: any) => w.id === workflowId || w.workflow_code === workflowId);
  if (!wf) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Workflow not found.' };
  }
  if (!isDeptAllowed(ctx, wf.department_code)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Workflow outside department scope.' };
  }
  if (wf.status !== 'active') {
    return { ok: false, status: 409, code: 'WORKFLOW_NOT_ACTIVE', error: 'Workflow is paused or archived.' };
  }

  const input = payload?.input && typeof payload.input === 'object' ? payload.input : {};
  const requiredFields: string[] = Array.isArray(wf.input_schema?.required) ? wf.input_schema.required : [];
  for (const field of requiredFields) {
    if (input[field] === undefined || input[field] === null || String(input[field]).trim() === '') {
      return { ok: false, status: 422, code: 'INVALID_WORKFLOW_INPUT', error: `Missing required workflow input '${field}'.` };
    }
  }

  const estCost = Math.max(0, Number(payload?.estimated_cost_usd ?? 0));
  if (wf.ai_governed && estCost > Number(wf.budget_cap_usd ?? 0.25)) {
    return {
      ok: false,
      status: 403,
      code: 'AI_AUTOMATION_BUDGET_EXCEEDED',
      error: `AI automation blocked: estimated cost ($${estCost}) exceeds workflow cap ($${wf.budget_cap_usd}).`,
    };
  }
  if (wf.ai_governed && HARD_BLOCKED_AI_ACTIONS.has(String(wf.action_type).toLowerCase())) {
    return { ok: false, status: 403, code: 'AI_AUTONOMOUS_MUTATION_BLOCKED', error: 'AI workflow attempted hard-blocked mutation.' };
  }

  const idemKey = String(payload?.idempotency_key || `wf:${wf.id}:${crypto.randomUUID()}`);
  const existingRun = s.hacos_automation_runs.find((r: any) => r.idempotency_key === idemKey);
  if (existingRun) {
    return { ok: true, run: existingRun, idempotent_replay: true };
  }

  const nowIso = new Date().toISOString();
  const approvalId = payload?.approval_id ? String(payload.approval_id) : null;

  if (wf.requires_approval) {
    if (!approvalId) {
      const apr = {
        id: 'apr_' + crypto.randomBytes(6).toString('hex'),
        approval_code: `APR-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        tier: wf.approval_tier || 2,
        action_type: `workflow_execute_${wf.action_type}`,
        resource_type: 'automation_workflow',
        resource_id: wf.id,
        department_code: wf.department_code,
        country_code: wf.country_code || 'NG',
        risk_level: (wf.approval_tier || 2) >= 3 ? 'high' : 'medium',
        reason: `Approval required before executing workflow ${wf.workflow_code}`,
        requested_by_type: 'human',
        requested_by_user_id: ctx.user_id,
        requested_by_name: ctx.full_name,
        required_role: (wf.approval_tier || 2) >= 4 ? 'ceo' : 'dept_head',
        payload_snapshot: { workflow_id: wf.id, input },
        payload_sha256: crypto.createHash('sha256').update(JSON.stringify({ workflow_id: wf.id, input })).digest('hex'),
        status: 'pending',
        created_at: nowIso,
        expires_at: new Date(Date.now() + 48 * 3600000).toISOString(),
      };
      s.hacos_approvals.unshift(apr);

      const pendingRun = {
        id: 'hrun_' + crypto.randomBytes(6).toString('hex'),
        run_code: `RUN-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        workflow_id: wf.id,
        schedule_id: null,
        idempotency_key: idemKey,
        trigger_source: 'manual',
        department_code: wf.department_code,
        country_code: wf.country_code,
        status: 'pending_approval',
        attempt_count: 0,
        max_attempts: wf.retry_max_attempts || 3,
        approval_id: apr.id,
        approval_status: 'pending',
        estimated_cost_usd: estCost,
        input_payload: input,
        output_summary: null,
        error_message: null,
        started_at: null,
        completed_at: null,
        created_by_user_id: ctx.user_id,
        created_at: nowIso,
      };
      s.hacos_automation_runs.unshift(pendingRun);
      db.saveDatabase();
      return { ok: true, approval_required: true, approval: apr, run: pendingRun };
    }

    const aprRow = s.hacos_approvals.find((a: any) => a.id === approvalId);
    if (!aprRow || aprRow.status !== 'approved') {
      return { ok: false, status: 403, code: 'APPROVAL_NOT_GRANTED', error: 'Referenced governance approval has not been approved.' };
    }
  }

  const maxAtt = Number(wf.retry_max_attempts || 3);
  if (payload?.simulate_failure) {
    const failedRun = {
      id: 'hrun_' + crypto.randomBytes(6).toString('hex'),
      run_code: `RUN-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      workflow_id: wf.id,
      schedule_id: null,
      idempotency_key: idemKey,
      trigger_source: 'manual',
      department_code: wf.department_code,
      country_code: wf.country_code,
      status: 'dead_lettered',
      attempt_count: maxAtt,
      max_attempts: maxAtt,
      approval_id: approvalId,
      approval_status: approvalId ? 'approved' : 'not_required',
      estimated_cost_usd: estCost,
      input_payload: input,
      output_summary: null,
      error_message: 'Simulated transient failure exhausted retry policy; routed to dead-letter queue.',
      started_at: nowIso,
      completed_at: nowIso,
      created_by_user_id: ctx.user_id,
      created_at: nowIso,
    };
    s.hacos_automation_runs.unshift(failedRun);

    const dlq = {
      id: 'dlq_' + crypto.randomBytes(6).toString('hex'),
      dlq_code: `DLQ-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      source_type: 'automation_run',
      source_run_id: failedRun.id,
      workflow_id: wf.id,
      schedule_id: null,
      department_code: wf.department_code,
      country_code: wf.country_code,
      error_code: 'WORKFLOW_RETRY_EXHAUSTED',
      error_message: 'Simulated transient failure exhausted retry policy',
      payload_snapshot: input,
      attempt_count: maxAtt,
      status: 'open',
      replayed_run_id: null,
      resolved_by_user_id: null,
      resolved_notes: null,
      created_at: nowIso,
    };
    s.hacos_job_dead_letters.unshift(dlq);
    appendAudit(ctx.user_id, 'HACOS_WORKFLOW_DEAD_LETTERED', 'job_dead_letter', dlq.id, { dlq_code: dlq.dlq_code, workflow_code: wf.workflow_code }, 'failed');
    db.saveDatabase();
    return { ok: true, dead_lettered: true, run: failedRun, dead_letter: dlq };
  }

  const run = {
    id: 'hrun_' + crypto.randomBytes(6).toString('hex'),
    run_code: `RUN-${nowIso.slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    workflow_id: wf.id,
    schedule_id: null,
    idempotency_key: idemKey,
    trigger_source: 'manual',
    department_code: wf.department_code,
    country_code: wf.country_code,
    status: 'completed',
    attempt_count: 1,
    max_attempts: maxAtt,
    approval_id: approvalId,
    approval_status: approvalId ? 'approved' : 'not_required',
    estimated_cost_usd: estCost,
    input_payload: input,
    output_summary: { action_type: wf.action_type, executed_at_utc: nowIso, ai_governed: wf.ai_governed },
    error_message: null,
    started_at: nowIso,
    completed_at: nowIso,
    created_by_user_id: ctx.user_id,
    created_at: nowIso,
  };
  s.hacos_automation_runs.unshift(run);
  appendAudit(ctx.user_id, 'HACOS_WORKFLOW_RUN_COMPLETED', 'automation_run', run.id, { workflow_code: wf.workflow_code, run_code: run.run_code });
  db.saveDatabase();
  return { ok: true, run };
}

export function replayDeadLetter(ctx: ExpressKnowledgeCtx, dlqId: string, payload: any = {}) {
  const s = ensurePhaseTCollections();
  const dlq = s.hacos_job_dead_letters.find((d: any) => d.id === dlqId || d.dlq_code === dlqId);
  if (!dlq) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Dead-letter entry not found.' };
  }
  if (!isDeptAllowed(ctx, dlq.department_code)) {
    return { ok: false, status: 403, code: 'DEPARTMENT_SCOPE_FORBIDDEN', error: 'Dead-letter entry outside department scope.' };
  }
  if (dlq.status !== 'open') {
    return { ok: false, status: 409, code: 'DLQ_NOT_OPEN', error: 'Only open dead-letter entries can be replayed.' };
  }

  const action = String(payload?.action || 'replay').toLowerCase();
  const nowIso = new Date().toISOString();
  if (action === 'discard' || action === 'resolve') {
    dlq.status = action === 'discard' ? 'discarded' : 'resolved';
    dlq.resolved_by_user_id = ctx.user_id;
    dlq.resolved_notes = String(payload?.notes || `Marked ${dlq.status} by operator`).slice(0, 500);
    db.saveDatabase();
    return { ok: true, dead_letter: dlq };
  }

  const replayedRun = {
    id: 'hrun_' + crypto.randomBytes(6).toString('hex'),
    run_code: `RUN-DLQ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    workflow_id: dlq.workflow_id || null,
    schedule_id: dlq.schedule_id || null,
    idempotency_key: `dlq_replay:${dlq.id}`,
    trigger_source: 'dlq_replay',
    department_code: dlq.department_code,
    country_code: dlq.country_code || 'NG',
    status: 'completed',
    attempt_count: 1,
    max_attempts: 3,
    approval_id: null,
    approval_status: 'not_required',
    estimated_cost_usd: 0,
    input_payload: dlq.payload_snapshot || {},
    output_summary: { replayed_from_dlq: dlq.dlq_code, replayed_at_utc: nowIso },
    error_message: null,
    started_at: nowIso,
    completed_at: nowIso,
    created_by_user_id: ctx.user_id,
    created_at: nowIso,
  };
  s.hacos_automation_runs.unshift(replayedRun);
  dlq.status = 'replayed';
  dlq.replayed_run_id = replayedRun.id;
  dlq.resolved_by_user_id = ctx.user_id;
  dlq.resolved_notes = String(payload?.notes || 'Safely replayed by authorized operator').slice(0, 500);

  appendAudit(ctx.user_id, 'HACOS_DLQ_REPLAYED', 'job_dead_letter', dlq.id, { dlq_code: dlq.dlq_code, replayed_run_id: replayedRun.id });
  db.saveDatabase();
  return { ok: true, dead_letter: dlq, replayed_run: replayedRun };
}
