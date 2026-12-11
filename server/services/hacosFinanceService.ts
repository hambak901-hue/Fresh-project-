/**
 * @file server/services/hacosFinanceService.ts
 * Express Preview Parity Service for HACOS Phase N — Finance & Reconciliation Governance.
 * Reuses authoritative platform balances/transactions/budgets without any second wallet ledger.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';
import { canonicalJson } from './hacosCommandCentreService.js';

export const ALLOWED_ADJUSTMENT_TYPES = [
  'refund_correction',
  'cost_separation',
  'wallet_reconciliation',
  'revenue_correction',
  'provider_cost_correction',
  'fee_correction',
  'expense_correction',
  'opening_balance_note',
];

export const ALLOWED_ACCOUNTS = [
  'REVENUE_WEBSITE',
  'REVENUE_PHYSICAL',
  'COST_EXTERNAL_PROVIDER',
  'COST_INTERNAL_MANUAL',
  'COST_OTHER_DIRECT',
  'LIABILITY_CUSTOMER_WALLETS',
  'FEE_GATEWAY',
  'EXPENSE_OPERATING',
  'COMMISSION_REFERRAL',
  'REFUND_REVERSAL',
];

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_finance_discrepancies)) s.hacos_finance_discrepancies = [];
  if (!Array.isArray(s.hacos_finance_correction_proposals)) s.hacos_finance_correction_proposals = [];
  if (!Array.isArray(s.hacos_finance_audit_briefs)) s.hacos_finance_audit_briefs = [];
  if (!Array.isArray(s.hacos_department_tasks)) s.hacos_department_tasks = [];
  return s;
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

export function getFinanceOverview(ctx: ExpressKnowledgeCtx) {
  if (!isDeptAllowed(ctx, 'FIN')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for FIN.' };
  }
  const s = store();
  const activeUsers = (s.users || []).filter((u: any) => String(u.status || '').toLowerCase() === 'active');
  const walletLiabilityNgn = Number(activeUsers.reduce((acc: number, u: any) => acc + Number(u.wallet_balance || 0), 0).toFixed(2));
  const aiSpendUsdTotal = Number(
    (s.hacos_usage_logs || []).reduce((acc: number, u: any) => acc + Number(u.actual_cost_usd ?? u.estimated_cost_usd ?? 0), 0).toFixed(4)
  );

  return {
    status: 200,
    data: {
      summary: {
        authoritative_wallet_liability_ngn: walletLiabilityNgn,
        open_discrepancies: s.hacos_finance_discrepancies.filter((d: any) => ['open', 'investigating'].includes(d.status)).length,
        pending_correction_proposals: s.hacos_finance_correction_proposals.filter((p: any) => p.status === 'awaiting_approval').length,
        audit_briefs_count: s.hacos_finance_audit_briefs.length,
        ai_spend_usd_total: aiSpendUsdTotal,
        zero_duplicate_ledgers: true,
      },
      allowed_adjustment_types: ALLOWED_ADJUSTMENT_TYPES,
      allowed_accounts: ALLOWED_ACCOUNTS,
      discrepancies: s.hacos_finance_discrepancies,
      correction_proposals: s.hacos_finance_correction_proposals,
      audit_briefs: s.hacos_finance_audit_briefs,
    },
  };
}

export function runExpressReconciliation(ctx: ExpressKnowledgeCtx) {
  if (!isDeptAllowed(ctx, 'FIN')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for FIN.' };
  }
  const s = store();
  const detected: any[] = [];

  const negWallets = (s.users || []).filter((u: any) => Number(u.wallet_balance || 0) < 0);
  if (negWallets.length > 0) {
    detected.push({
      source_check: 'wallets_vs_ledger',
      severity: 'critical',
      classification: 'missing_ledger_entry',
      amount_ngn: Math.abs(negWallets.reduce((a: number, u: any) => a + Number(u.wallet_balance || 0), 0)),
      description: `Detected ${negWallets.length} wallet account(s) with negative balance anomaly.`,
      reference_entity: 'wallets',
    });
  }

  const unseparatedOrders = (s.transactions || []).filter(
    (t: any) => String(t.status || '').toLowerCase() === 'completed' && Number(t.amount || 0) > 0 && t.provider_cost == null && t.internal_cost == null
  );
  if (unseparatedOrders.length > 0) {
    detected.push({
      source_check: 'cost_separation',
      severity: 'high',
      classification: 'accounting_distortion',
      amount_ngn: Number(unseparatedOrders.reduce((a: number, t: any) => a + Number(t.amount || 0), 0).toFixed(2)),
      description: `Detected ${unseparatedOrders.length} completed transaction(s) lacking explicit provider/internal cost separation.`,
      reference_entity: 'transactions',
    });
  }

  const newlyRecorded: any[] = [];
  for (const item of detected) {
    const disc = {
      id: 'fds_' + crypto.randomBytes(6).toString('hex'),
      discrepancy_code: `FDS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      source_check: item.source_check,
      department_code: 'FIN',
      country_code: ctx.country_scope || 'NG',
      severity: item.severity,
      classification: item.classification,
      amount_ngn: item.amount_ngn,
      description: item.description,
      reference_entity: item.reference_entity,
      status: 'open',
      linked_task_id: null,
      detected_by_user_id: ctx.user_id,
      created_at: new Date().toISOString(),
    };
    s.hacos_finance_discrepancies.unshift(disc);
    newlyRecorded.push(disc);
  }
  db.saveDatabase();
  return {
    status: 200,
    data: {
      non_destructive: true,
      suite_overview: {
        wallet_discrepancy_accounts: negWallets.length,
        incomplete_cost_separation_count: unseparatedOrders.length,
      },
      newly_recorded_discrepancies: newlyRecorded,
    },
  };
}

export function linkDiscrepancyToTask(ctx: ExpressKnowledgeCtx, discrepancyId: string) {
  if (!isDeptAllowed(ctx, 'FIN')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for FIN.' };
  }
  const s = store();
  const disc = s.hacos_finance_discrepancies.find((d: any) => d.id === discrepancyId);
  if (!disc) return { status: 404, error: 'Finance discrepancy not found.' };

  const task = {
    id: 'fintsk_' + crypto.randomBytes(6).toString('hex'),
    task_code: `FINTSK-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    title: `Investigate ${disc.discrepancy_code} (${disc.source_check})`,
    description: disc.description,
    department_code: 'FIN',
    country_code: disc.country_code || 'NG',
    priority: ['low', 'medium', 'high', 'critical'].includes(disc.severity) ? disc.severity : 'high',
    status: 'open',
    created_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_department_tasks.unshift(task);
  disc.linked_task_id = task.id;
  disc.status = 'investigating';
  db.saveDatabase();
  return { status: 200, data: { discrepancy_id: discrepancyId, linked_task_id: task.id, task_code: task.task_code, status: 'investigating' } };
}

export function createCorrectionProposal(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  if (!isDeptAllowed(ctx, 'FIN')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for FIN.' };
  }
  const adjType = String(payload.adjustment_type || '').trim().toLowerCase();
  const accountCode = String(payload.account_code || '').trim().toUpperCase();
  const amountNgn = Number(payload.amount_ngn || 0);
  const rationale = String(payload.rationale || '').trim().slice(0, 1000);
  const discrepancyId = payload.discrepancy_id ? String(payload.discrepancy_id) : null;

  if (!ALLOWED_ADJUSTMENT_TYPES.includes(adjType)) {
    return { status: 422, error: 'Invalid authoritative adjustment_type.' };
  }
  if (!ALLOWED_ACCOUNTS.includes(accountCode)) {
    return { status: 422, error: 'Invalid authoritative account_code.' };
  }
  if (!rationale) {
    return { status: 422, error: 'rationale is required for financial correction proposals.' };
  }

  const s = store();
  const propId = 'fcp_' + crypto.randomBytes(6).toString('hex');
  const tier = amountNgn >= 50000 ? 4 : 3;
  const snapshot = { discrepancy_id: discrepancyId, adjustment_type: adjType, account_code: accountCode, amount_ngn: Number(amountNgn.toFixed(2)) };
  const cJson = canonicalJson(snapshot);

  if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
  const apr = {
    id: 'apr_' + crypto.randomBytes(6).toString('hex'),
    approval_code: `APR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    tier,
    action_type: `accounting_correction_${adjType}`,
    resource_type: 'finance_correction_proposal',
    resource_id: propId,
    department_code: 'FIN',
    country_code: ctx.country_scope || 'NG',
    risk_level: tier >= 4 ? 'critical' : 'high',
    reason: `[FIN ${accountCode}] ${rationale}`,
    requested_by_type: 'human',
    requested_by_user_id: ctx.user_id,
    payload_snapshot_json: cJson,
    payload_sha256: crypto.createHash('sha256').update(cJson).digest('hex'),
    status: 'pending',
    created_at: new Date().toISOString(),
  };
  s.hacos_approvals.unshift(apr);

  const proposal = {
    id: propId,
    proposal_code: `FCP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    discrepancy_id: discrepancyId,
    department_code: 'FIN',
    country_code: ctx.country_scope || 'NG',
    adjustment_type: adjType,
    account_code: accountCode,
    amount_ngn: Number(amountNgn.toFixed(2)),
    rationale,
    approval_tier: tier,
    approval_id: apr.id,
    status: 'awaiting_approval',
    proposed_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_finance_correction_proposals.unshift(proposal);

  if (discrepancyId) {
    const disc = s.hacos_finance_discrepancies.find((d: any) => d.id === discrepancyId);
    if (disc) disc.status = 'proposal_submitted';
  }
  db.saveDatabase();
  return { status: 201, data: { proposal } };
}

export function generateFinanceAuditBrief(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  if (!isDeptAllowed(ctx, 'FIN')) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied for FIN.' };
  }
  const s = store();
  const period = String(payload.period_label || new Date().toISOString().slice(0, 7)).slice(0, 64);
  const openCnt = s.hacos_finance_discrepancies.filter((d: any) => ['open', 'investigating'].includes(d.status)).length;
  const aiSpendUsd = Number(
    (s.hacos_usage_logs || []).reduce((acc: number, u: any) => acc + Number(u.actual_cost_usd ?? u.estimated_cost_usd ?? 0), 0).toFixed(4)
  );
  const brief = {
    id: 'fab_' + crypto.randomBytes(6).toString('hex'),
    brief_code: `FAB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    period_label: period,
    department_code: 'FIN',
    country_code: ctx.country_scope || 'NG',
    summary_text: `Finance & Reconciliation Governance Brief (${period}): ${openCnt} active discrepancy item(s), AI spend $${aiSpendUsd.toFixed(4)} USD. Zero direct AI wallet/ledger writes permitted.`,
    metrics_snapshot: { calls: (s.hacos_usage_logs || []).length, total_usd: aiSpendUsd },
    discrepancy_count: openCnt,
    ai_budget_usd_used: aiSpendUsd,
    generated_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_finance_audit_briefs.unshift(brief);
  db.saveDatabase();
  return { status: 201, data: { brief } };
}
