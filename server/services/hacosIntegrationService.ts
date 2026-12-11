/**
 * @file server/services/hacosIntegrationService.ts
 * Express Preview Parity Service for HACOS Phase L — Read-Only Business Integration Adapters.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';
import type { ExpressKnowledgeCtx } from './hacosKnowledgeService.js';
import { canonicalJson } from './hacosCommandCentreService.js';

export const CANONICAL_8_ADAPTERS = [
  { id: 'adp_vtu', adapter_key: 'telecom_vtu', domain_name: 'Telecom VTU & Airtime/Data Fulfilment', department_code: 'OPS', source_table: 'transactions', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_kyc', adapter_key: 'identity_kyc', domain_name: 'Identity Verification & NIN/BVN Screening', department_code: 'COMP', source_table: 'verification_records', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_mod', adapter_key: 'modifications_enrolment', domain_name: 'NIMC Modifications & Enrolment Queue', department_code: 'OPS', source_table: 'modification_requests', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_neco', adapter_key: 'neco_ncee', domain_name: 'NECO NCEE Candidate Batches & Photocards', department_code: 'OPS', source_table: 'neco_registration_batches', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_prt', adapter_key: 'printing_orders', domain_name: 'Printing & Document Production Orders', department_code: 'OPS', source_table: 'printing_orders', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_acad', adapter_key: 'academy_lms', domain_name: 'HambakTech Academy Admissions & Cohorts', department_code: 'ACAD', source_table: 'academy_enrollments', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_wal', adapter_key: 'wallets_aggregate', domain_name: 'Customer Wallets Aggregate Read Telemetry', department_code: 'FIN', source_table: 'wallets', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
  { id: 'adp_avail', adapter_key: 'service_availability', domain_name: 'Service Availability & Incident Monitor', department_code: 'TECH', source_table: 'service_availability_incidents', read_only: true, pii_masking_enabled: true, is_enabled: true, last_synced_at: null },
];

const FORBIDDEN_ACTIONS = new Set([
  'direct_wallet_mutation',
  'wallet_credit',
  'wallet_debit',
  'customer_refund',
  'accounting_ledger_edit',
]);

function store(): any {
  const s = db.data as any;
  if (!Array.isArray(s.hacos_business_integration_adapters) || s.hacos_business_integration_adapters.length < 8) {
    s.hacos_business_integration_adapters = CANONICAL_8_ADAPTERS.map((a) => ({ ...a }));
  }
  if (!Array.isArray(s.hacos_business_integration_snapshots)) s.hacos_business_integration_snapshots = [];
  if (!Array.isArray(s.hacos_business_action_proposals)) s.hacos_business_action_proposals = [];
  return s;
}

function isDeptAllowed(ctx: ExpressKnowledgeCtx, deptCode: string): boolean {
  if (!ctx.is_department_scoped) return true;
  return ctx.scoped_departments.map((d) => d.toUpperCase()).includes(deptCode.toUpperCase());
}

function maskVal(val: unknown): string {
  const str = String(val || '').trim();
  if (!str) return '***';
  if (str.length <= 5) return '***' + str.slice(-2);
  return `${str.slice(0, 3)}***${str.slice(-3)}`;
}

export function getIntegrationsOverview(ctx: ExpressKnowledgeCtx) {
  const s = store();
  const adapters = s.hacos_business_integration_adapters.filter((a: any) => isDeptAllowed(ctx, a.department_code));
  const snapshots = s.hacos_business_integration_snapshots.filter((sn: any) => isDeptAllowed(ctx, sn.department_code));
  const proposals = s.hacos_business_action_proposals.filter((p: any) => isDeptAllowed(ctx, p.department_code));
  return {
    summary: {
      adapters_count: adapters.length,
      enabled_adapters: adapters.filter((a: any) => a.is_enabled).length,
      snapshots_count: snapshots.length,
      awaiting_approval_proposals: proposals.filter((p: any) => p.status === 'awaiting_approval').length,
      zero_duplicate_ledgers: true,
    },
    adapters,
    snapshots,
    proposals,
  };
}

export function toggleAdapter(ctx: ExpressKnowledgeCtx, adapterKey: string, payload: Record<string, any>) {
  const s = store();
  const adapter = s.hacos_business_integration_adapters.find((a: any) => a.adapter_key === adapterKey);
  if (!adapter) return { status: 404, error: 'Business integration adapter not found.' };
  if (!isDeptAllowed(ctx, adapter.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }
  adapter.is_enabled = Boolean(payload.is_enabled);
  db.saveDatabase();
  return { status: 200, data: { adapter } };
}

export function captureAdapterSnapshot(ctx: ExpressKnowledgeCtx, adapterKey: string) {
  const s = store();
  const adapter = s.hacos_business_integration_adapters.find((a: any) => a.adapter_key === adapterKey);
  if (!adapter) return { status: 404, error: 'Business integration adapter not found.' };
  if (!adapter.is_enabled) return { status: 422, code: 'ADAPTER_DISABLED', error: 'Integration adapter is currently disabled.' };
  if (!isDeptAllowed(ctx, adapter.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const metrics: Record<string, any> = { adapter_key: adapterKey, read_only: true, pii_masking_enabled: true };
  let maskedSample: Array<Record<string, any>> = [];

  if (adapterKey === 'telecom_vtu') {
    const txs = s.transactions || [];
    metrics.total_transactions = txs.length;
    metrics.total_volume_ngn = Number(txs.reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0).toFixed(2));
    maskedSample = txs.slice(0, 5).map((t: any) => ({
      ref: maskVal(t.reference || t.id),
      service: t.service_type || t.category || 'vtu',
      status: t.status || 'completed',
      amount_ngn: Number(t.amount || 0),
    }));
  } else if (adapterKey === 'identity_kyc') {
    metrics.kyc_submissions_count = (s.kyc_submissions || []).length;
    metrics.verification_records_count = (s.verification_records || []).length;
  } else if (adapterKey === 'modifications_enrolment') {
    metrics.modification_orders_count = (s.transactions || []).filter((t: any) => String(t.service_type || '').includes('mod') || String(t.service_type || '').includes('enrol')).length;
  } else if (adapterKey === 'neco_ncee') {
    metrics.neco_records_count = (s.neco_batches || []).length;
  } else if (adapterKey === 'printing_orders') {
    metrics.printing_orders_count = (s.printing_orders || []).length;
  } else if (adapterKey === 'academy_lms') {
    metrics.academy_applications_count = (s.academy_applications || []).length;
    metrics.academy_students_count = (s.academy_students || []).length;
  } else if (adapterKey === 'wallets_aggregate') {
    const activeUsers = (s.users || []).filter((u: any) => String(u.status || '').toLowerCase() === 'active');
    metrics.active_wallets_count = activeUsers.length;
    metrics.aggregate_liability_ngn = Number(activeUsers.reduce((acc: number, u: any) => acc + Number(u.wallet_balance || 0), 0).toFixed(2));
  } else if (adapterKey === 'service_availability') {
    metrics.security_rules_count = (s.service_security_rules || []).length;
  }

  const snapshot = {
    id: 'bsn_' + crypto.randomBytes(6).toString('hex'),
    adapter_key: adapterKey,
    department_code: adapter.department_code,
    country_code: ctx.country_scope || 'NG',
    summary_metrics: metrics,
    masked_sample: maskedSample,
    captured_by_user_id: ctx.user_id,
    captured_at: new Date().toISOString(),
  };
  adapter.last_synced_at = snapshot.captured_at;
  s.hacos_business_integration_snapshots.unshift(snapshot);
  db.saveDatabase();
  return { status: 201, data: { snapshot } };
}

export function proposeBusinessAction(ctx: ExpressKnowledgeCtx, payload: Record<string, any>) {
  const s = store();
  const adapterKey = String(payload.adapter_key || '').trim();
  const actionType = String(payload.action_type || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  const rationale = String(payload.rationale || '').trim().slice(0, 1000);
  if (!adapterKey || !actionType || !rationale) {
    return { status: 422, error: 'adapter_key, action_type, and rationale are required.' };
  }
  if (FORBIDDEN_ACTIONS.has(actionType)) {
    return { status: 403, code: 'AI_WALLET_MUTATION_FORBIDDEN', error: `Prohibited action '${actionType}' cannot run through Phase L adapters.` };
  }
  const adapter = s.hacos_business_integration_adapters.find((a: any) => a.adapter_key === adapterKey);
  if (!adapter) return { status: 404, error: 'Business integration adapter not found.' };
  if (!isDeptAllowed(ctx, adapter.department_code)) {
    return { status: 403, code: 'DEPARTMENT_SCOPE_DENIED', error: 'Department scope denied.' };
  }

  const propId = 'bap_' + crypto.randomBytes(6).toString('hex');
  const tier = Math.max(3, Math.min(4, Number(payload.approval_tier || 3)));
  const snapObj = { adapter_key: adapterKey, action_type: actionType, target_ref: payload.target_ref || null };
  const cJson = canonicalJson(snapObj);

  if (!Array.isArray(s.hacos_approvals)) s.hacos_approvals = [];
  const apr = {
    id: 'apr_' + crypto.randomBytes(6).toString('hex'),
    approval_code: `APR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    tier,
    action_type: `business_adapter_${actionType}`,
    resource_type: 'business_action_proposal',
    resource_id: propId,
    department_code: adapter.department_code,
    country_code: ctx.country_scope || 'NG',
    risk_level: tier >= 4 ? 'critical' : 'high',
    reason: `[${adapterKey}] ${rationale}`,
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
    proposal_code: `BAP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    adapter_key: adapterKey,
    department_code: adapter.department_code,
    country_code: ctx.country_scope || 'NG',
    action_type: actionType,
    target_ref: payload.target_ref ? String(payload.target_ref).slice(0, 120) : null,
    rationale,
    approval_tier: tier,
    approval_id: apr.id,
    status: 'awaiting_approval',
    proposed_by_user_id: ctx.user_id,
    created_at: new Date().toISOString(),
  };
  s.hacos_business_action_proposals.unshift(proposal);
  db.saveDatabase();
  return { status: 201, data: { proposal } };
}
