/**
 * @file server/services/hacosCredentialAccessService.ts
 * Express preview parity service for HACOS Phase AC-3:
 * CEO-Controlled Credential Access, Temporary Scoped Grants, Request Queue,
 * Secret-Free Usage Audit Ledger & MR CRIS Developer Authority Exception.
 *
 * SECURITY CONTRACT:
 * - Zero plaintext secret values stored, logged, or returned anywhere.
 * - MR CRIS (AIDEV/DEV) login_blocked = true remains permanently enforced.
 * - Financial, KYC/identity, role escalation, .env full reads, unrestricted shell/SFTP/SSH,
 *   and raw secret disclosure are hard-blocked unconditionally.
 */

import crypto from 'crypto';
import { db } from '../db/database.js';

export type CredentialIdentityType = 'human_user' | 'ai_employee' | 'service_identity';
export type CredentialEnvironment = 'local' | 'staging' | 'production';
export type CredentialAccessLevel = 'metadata_only' | 'read_status' | 'use_only' | 'scoped_ops';
export type CredentialRequestStatus =
  | 'pending'
  | 'approved'
  | 'restricted_approved'
  | 'rejected'
  | 'cancelled'
  | 'expired';
export type CredentialGrantStatus = 'active' | 'revoked' | 'expired';
export type CredentialUsageOutcome =
  | 'allowed'
  | 'denied_unapproved'
  | 'denied_expired'
  | 'denied_revoked'
  | 'denied_scope'
  | 'denied_boundary'
  | 'denied_secret_exposure';

export const ACCESS_LEVEL_RANK: Record<string, number> = {
  none: 0,
  metadata_only: 1,
  read_status: 2,
  use_only: 3,
  scoped_ops: 4,
};

export const BLOCKED_BOUNDARY_OPERATIONS: string[] = [
  'wallet_balance_change',
  'wallet_credit',
  'wallet_debit',
  'financial_transfer',
  'bank_payout',
  'customer_refund',
  'payment_record_edit',
  'accounting_ledger_edit',
  'customer_identity_edit',
  'kyc_record_edit',
  'role_permission_change',
  'ceo_policy_override',
  'appoint_ceo',
  'revoke_ceo',
  'env_full_read',
  'env_download',
  'unrestricted_shell',
  'unrestricted_sftp',
  'unrestricted_ssh',
  'return_raw_secret',
  'export_raw_secrets',
  'rotate_api_keys',
  'modify_system_credentials',
];

const OPERATION_MIN_LEVEL: Record<string, CredentialAccessLevel> = {
  inspect_metadata: 'metadata_only',
  check_integration_status: 'read_status',
  run_diagnostic_probe: 'read_status',
  execute_approved_provider_check: 'use_only',
  execute_approved_dev_tool: 'scoped_ops',
  trigger_staging_diagnostic: 'scoped_ops',
};

export interface CredentialCategoryDef {
  category_key: string;
  display_name: string;
  description: string;
  risk_tier: 'low' | 'medium' | 'high' | 'critical';
  env_vars: string[];
  default_max_duration_minutes: number;
  requires_ceo_approval: boolean;
  mr_cris_eligible: boolean;
  mr_cris_max_level: 'none' | CredentialAccessLevel;
}

export const CREDENTIAL_CATEGORIES: CredentialCategoryDef[] = [
  {
    category_key: 'ai_inference',
    display_name: 'AI Inference & Media Providers',
    description: 'Runware AI and future inference provider API references.',
    risk_tier: 'high',
    env_vars: ['RUNWARE_API_KEY'],
    default_max_duration_minutes: 120,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'scoped_ops',
  },
  {
    category_key: 'identity_verification',
    display_name: 'NIN & BVN Identity Providers',
    description: '2SureVerify, TheGreenDome, and Veripine verification API references (diagnostic/use-only; never customer KYC edits).',
    risk_tier: 'critical',
    env_vars: ['TWOSUREVERIFY_API_KEY', 'THEGREENDOME_API_KEY', 'VERIPINE_API_KEY'],
    default_max_duration_minutes: 60,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'use_only',
  },
  {
    category_key: 'vtu_telecom',
    display_name: 'VTU & Telecom Providers',
    description: 'UlamaData and VTpass telecom API references for diagnostic checks and approved integration testing.',
    risk_tier: 'high',
    env_vars: ['ULAMADATA_API_KEY', 'VTPASS_API_KEY', 'VTPASS_SECRET_KEY'],
    default_max_duration_minutes: 60,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'use_only',
  },
  {
    category_key: 'messaging_email_sms',
    display_name: 'Email SMTP & SMS Providers',
    description: 'Authenticated SMTP and Termii SMS delivery credentials (diagnostic status & approved test sends).',
    risk_tier: 'high',
    env_vars: ['SMTP_PASSWORD', 'TERMII_API_KEY'],
    default_max_duration_minutes: 60,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'read_status',
  },
  {
    category_key: 'payment_gateway',
    display_name: 'Payment Gateway (Paystack)',
    description: 'Paystack checkout and webhook HMAC references (read-status/diagnostic only for AI; wallet/transfer mutations hard-blocked).',
    risk_tier: 'critical',
    env_vars: ['PAYSTACK_SECRET_KEY', 'PAYSTACK_WEBHOOK_SECRET'],
    default_max_duration_minutes: 30,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'read_status',
  },
  {
    category_key: 'staging_deploy_diag',
    display_name: 'Staging Diagnostics & Tooling',
    description: 'Approved staging deployment status and diagnostic integration hooks (never unrestricted shell/SFTP/SSH).',
    risk_tier: 'high',
    env_vars: [],
    default_max_duration_minutes: 120,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'scoped_ops',
  },
  {
    category_key: 'database_core',
    display_name: 'Core Database Credentials',
    description: 'Primary MySQL database password reference (metadata/status only for MR CRIS; CEO-only raw management).',
    risk_tier: 'critical',
    env_vars: ['DB_PASSWORD'],
    default_max_duration_minutes: 30,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'metadata_only',
  },
  {
    category_key: 'crypto_auth',
    display_name: 'Signing & Encryption Keys',
    description: 'JWT signing and rest-encryption key references (metadata only for AI; rotation strictly hard-blocked).',
    risk_tier: 'critical',
    env_vars: ['JWT_SECRET', 'ENCRYPTION_KEY'],
    default_max_duration_minutes: 15,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'metadata_only',
  },
  {
    category_key: 'cron_automation',
    display_name: 'Scheduled Cron & Workers',
    description: 'Cron worker shared-secret reference for scheduled task verification.',
    risk_tier: 'high',
    env_vars: ['HACOS_CRON_SECRET'],
    default_max_duration_minutes: 60,
    requires_ceo_approval: true,
    mr_cris_eligible: true,
    mr_cris_max_level: 'read_status',
  },
];

const SECRET_CATALOG: Array<{
  env_var: string;
  category_key: string;
  provider: string;
  purpose: string;
  rotation_guide: string;
}> = [
  { env_var: 'DB_PASSWORD', category_key: 'database_core', provider: 'MySQL Database', purpose: 'Primary PDO database credential', rotation_guide: 'Rotate via cPanel MySQL Databases and update protected .env (0600).' },
  { env_var: 'JWT_SECRET', category_key: 'crypto_auth', provider: 'Auth / Sessions', purpose: 'Bearer JWT signing key', rotation_guide: 'CEO approval required. Rotating invalidates all active sessions.' },
  { env_var: 'ENCRYPTION_KEY', category_key: 'crypto_auth', provider: 'Platform Crypto', purpose: 'Encrypts stored provider credentials at rest', rotation_guide: 'Re-encrypt existing encrypted columns before retiring prior key.' },
  { env_var: 'PAYSTACK_SECRET_KEY', category_key: 'payment_gateway', provider: 'Paystack', purpose: 'Live checkout, DVA & transfer API authentication', rotation_guide: 'Roll in Paystack Dashboard and update protected .env.' },
  { env_var: 'PAYSTACK_WEBHOOK_SECRET', category_key: 'payment_gateway', provider: 'Paystack', purpose: 'HMAC SHA-512 webhook signature validation', rotation_guide: 'Keep synchronized with Paystack webhook configuration.' },
  { env_var: 'TWOSUREVERIFY_API_KEY', category_key: 'identity_verification', provider: '2SureVerify', purpose: 'NIN/BVN verification, modifications, IPE/Validation', rotation_guide: 'Regenerate in 2SureVerify portal and update protected .env.' },
  { env_var: 'THEGREENDOME_API_KEY', category_key: 'identity_verification', provider: 'TheGreenDome', purpose: 'Additional NIN services (validation, IPE, personalization)', rotation_guide: 'Regenerate in TheGreenDome portal and update protected .env.' },
  { env_var: 'VERIPINE_API_KEY', category_key: 'identity_verification', provider: 'Veripine', purpose: 'Secondary NIN/BVN identity failover', rotation_guide: 'Regenerate in Veripine dashboard and update protected .env.' },
  { env_var: 'ULAMADATA_API_KEY', category_key: 'vtu_telecom', provider: 'UlamaData', purpose: 'Primary telecom/VTU token authentication', rotation_guide: 'Regenerate in UlamaData portal and update protected .env.' },
  { env_var: 'VTPASS_API_KEY', category_key: 'vtu_telecom', provider: 'VTpass', purpose: 'Secondary telecom/bills API key', rotation_guide: 'Rotate alongside VTPASS_PUBLIC_KEY and VTPASS_SECRET_KEY.' },
  { env_var: 'VTPASS_SECRET_KEY', category_key: 'vtu_telecom', provider: 'VTpass', purpose: 'VTpass POST request secret key', rotation_guide: 'Rotate in VTpass merchant portal and update protected .env.' },
  { env_var: 'SMTP_PASSWORD', category_key: 'messaging_email_sms', provider: 'SMTP Email', purpose: 'Authenticated mail delivery on mail.hambaktech.com.ng:465', rotation_guide: 'Change mailbox password in cPanel Email Accounts and update .env.' },
  { env_var: 'RUNWARE_API_KEY', category_key: 'ai_inference', provider: 'Runware AI', purpose: 'HOCOS AI inference & media generation provider credential', rotation_guide: 'Rotate in Runware dashboard and update encrypted hacos_ai_providers.' },
  { env_var: 'TERMII_API_KEY', category_key: 'messaging_email_sms', provider: 'Termii SMS', purpose: 'SMS/OTP delivery provider credential', rotation_guide: 'Provision in Termii dashboard and add to protected .env.' },
  { env_var: 'HACOS_CRON_SECRET', category_key: 'cron_automation', provider: 'HOCOS Cron', purpose: 'Authenticates scheduled worker triggers', rotation_guide: 'Update both .env and cPanel cron invocation simultaneously.' },
];

export interface CredentialAccessRequestRecord {
  id: string;
  request_code: string;
  requester_identity_type: CredentialIdentityType;
  requester_identity_id: string;
  requester_label: string;
  requested_by_user_id: string | null;
  requested_by_name?: string | null;
  task_reference: string;
  category_key: string;
  secret_ref_ids: string[];
  justification: string;
  affected_system: string;
  environment: CredentialEnvironment;
  requested_access_level: CredentialAccessLevel;
  requested_duration_minutes: number;
  approved_access_level: CredentialAccessLevel | null;
  approved_duration_minutes: number | null;
  approved_secret_ref_ids: string[];
  status: CredentialRequestStatus;
  decided_by_user_id: string | null;
  decided_by_name?: string | null;
  decision_note: string | null;
  decided_at: string | null;
  created_grant_id: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface CredentialGrantRecord {
  id: string;
  grant_code: string;
  identity_type: CredentialIdentityType;
  identity_id: string;
  identity_label: string;
  department_code: string | null;
  category_key: string;
  secret_ref_ids: string[];
  environment: CredentialEnvironment;
  access_level: CredentialAccessLevel;
  task_reference: string | null;
  request_id: string | null;
  granted_by_user_id: string;
  granted_by_name?: string | null;
  approved_by_ceo_user_id: string;
  approved_by_ceo_name?: string | null;
  reason: string;
  status: CredentialGrantStatus;
  starts_at: string;
  expires_at: string;
  revoked_by_user_id: string | null;
  revoked_by_name?: string | null;
  revoked_reason: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  use_count: number;
  created_at: string;
  updated_at: string;
}

export interface CredentialUsageLogRecord {
  id: string;
  grant_id: string | null;
  request_id: string | null;
  identity_type: CredentialIdentityType;
  identity_id: string;
  identity_label: string;
  actor_user_id: string | null;
  actor_name?: string | null;
  approver_user_id: string | null;
  approver_name?: string | null;
  category_key: string;
  secret_ref_id: string | null;
  environment: CredentialEnvironment;
  operation: string;
  task_reference: string | null;
  outcome: CredentialUsageOutcome;
  detail_sanitized: string;
  created_at: string;
}

function ensureStore(): {
  requests: CredentialAccessRequestRecord[];
  grants: CredentialGrantRecord[];
  logs: CredentialUsageLogRecord[];
} {
  const raw = db.data as any;
  if (!Array.isArray(raw.hacos_credential_access_requests)) raw.hacos_credential_access_requests = [];
  if (!Array.isArray(raw.hacos_credential_grants)) raw.hacos_credential_grants = [];
  if (!Array.isArray(raw.hacos_credential_usage_logs)) raw.hacos_credential_usage_logs = [];
  return {
    requests: raw.hacos_credential_access_requests,
    grants: raw.hacos_credential_grants,
    logs: raw.hacos_credential_usage_logs,
  };
}

export function redactSecretValues(text: string): string {
  if (!text) return '';
  return text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi, '[REDACTED_PRIVATE_KEY]')
    .replace(/\b(sk_live|sk_test|pk_live|pk_test|rk_live|rk_test)_[A-Za-z0-9_\-]{8,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\b(FLWSECK|FLWPUBK)(?:_TEST)?-[A-Za-z0-9\-]{8,}\b/gi, '[REDACTED_FLW_KEY]')
    .replace(/\bAIza[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/\b(ghp|gho|ghu|ghs|ghr|xoxb|xoxp)[-_][A-Za-z0-9_\-]{12,}\b/g, '[REDACTED_TOKEN]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+\/=]{16,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\b([A-Z0-9_]*(?:PASSWORD|SECRET|API_KEY|ACCESS_TOKEN|PRIVATE_KEY|WEBHOOK_SECRET|ENCRYPTION_KEY)[A-Z0-9_]*)\s*[:=]\s*([^\s,"';]+)/gi, '$1=[REDACTED]')
    .replace(/\bsftp:\/\/[^\s\/:@]+:[^\s@]+@/gi, 'sftp://[REDACTED]@');
}

export function containsRawSecretPattern(text: string): boolean {
  return redactSecretValues(text) !== text;
}

export function getSecretReferences(categoryKey?: string) {
  const envName = process.env.APP_ENV || process.env.NODE_ENV || 'preview';
  const filter = (categoryKey || '').trim().toLowerCase();
  return SECRET_CATALOG.filter(item => !filter || item.category_key === filter).map(item => {
    const val = process.env[item.env_var];
    const configured = typeof val === 'string' && val.trim().length > 0;
    return {
      secret_id: `ref_${item.env_var.toLowerCase()}`,
      env_var: item.env_var,
      category_key: item.category_key,
      provider: item.provider,
      environment: envName,
      purpose: item.purpose,
      is_secret: true,
      status: configured ? ('configured' as const) : ('missing' as const),
      length: configured ? val!.trim().length : 0,
      rotation_guide: item.rotation_guide,
      requires_ceo_approval_to_modify: true,
    };
  });
}

function getReferenceById(refId: string) {
  const needle = refId.trim().toLowerCase();
  if (!needle) return null;
  const target = needle.startsWith('ref_') ? needle : `ref_${needle}`;
  return getSecretReferences().find(r => r.secret_id === target) || null;
}

function sanitizeRefsForCategory(categoryKey: string, rawRefs: any[]): string[] {
  const catalog = getSecretReferences(categoryKey);
  const allowed = new Map<string, string>();
  for (const item of catalog) {
    allowed.set(item.secret_id.toLowerCase(), item.secret_id);
    allowed.set(item.env_var.toLowerCase(), item.secret_id);
  }
  const out = new Set<string>();
  for (const r of rawRefs || []) {
    const key = String(r || '').trim().toLowerCase();
    const match = allowed.get(key);
    if (match) out.add(match);
  }
  return Array.from(out);
}

export function isMrCrisIdentity(identityType: string, identityId: string, label = ''): boolean {
  if (identityType !== 'ai_employee') return false;
  const idUpper = identityId.trim().toUpperCase();
  const labelUpper = label.trim().toUpperCase();
  if (
    ['AIDEV', 'MR_CRIS', 'MR-CRIS', 'MRCRIS', 'AIE_E00A6CE5F3687C'].includes(idUpper) ||
    labelUpper.includes('MR CRIS') ||
    labelUpper.includes('AIDEV')
  ) {
    return true;
  }
  const aiRows = ((db.data as any).hacos_ai_employees || []) as any[];
  const found = aiRows.find(
    a => String(a.id) === identityId || String(a.employee_code || '').toUpperCase() === idUpper
  );
  if (!found) return false;
  const code = String(found.employee_code || '').toUpperCase();
  const name = String(found.display_name || '').toUpperCase();
  return code === 'AIDEV' || name.includes('MR CRIS') || name.includes('AIDEV');
}

export function getMrCrisProfile() {
  const aiRows = ((db.data as any).hacos_ai_employees || []) as any[];
  const found = aiRows.find(
    a =>
      String(a.employee_code || '').toUpperCase() === 'AIDEV' ||
      String(a.display_name || '').toUpperCase().includes('MR CRIS')
  );
  return {
    identity_type: 'ai_employee' as const,
    identity_id: found?.id || 'aie_e00a6ce5f3687c',
    employee_code: found?.employee_code || 'AIDEV',
    display_name: found?.display_name || 'MR CRIS (Internal AI Developer)',
    department_code: found?.department_code || 'DEV',
    status: found?.status || 'active',
    is_developer_exception: true,
    login_blocked: true,
    can_inspect_approved_metadata: true,
    can_request_task_credentials: true,
    requires_ceo_approval_before_use: true,
    raw_secret_exposure_allowed: false,
    env_full_access_allowed: false,
    unrestricted_shell_sftp_ssh_allowed: false,
    financial_mutations_allowed: false,
    customer_kyc_edits_allowed: false,
    privilege_escalation_allowed: false,
    approved_tools: Object.keys(OPERATION_MIN_LEVEL),
    hard_blocked_operations: BLOCKED_BOUNDARY_OPERATIONS,
  };
}

export function expireOverdueCredentialRecords() {
  const store = ensureStore();
  const now = Date.now();
  let changed = false;
  for (const req of store.requests) {
    if (req.status === 'pending' && Date.parse(req.expires_at) <= now) {
      req.status = 'expired';
      req.updated_at = new Date(now).toISOString();
      changed = true;
    }
  }
  for (const gr of store.grants) {
    if (gr.status === 'active' && Date.parse(gr.expires_at) <= now) {
      gr.status = 'expired';
      gr.updated_at = new Date(now).toISOString();
      changed = true;
    }
  }
  if (changed) db.saveDatabase();
}

function logUsage(entry: Omit<CredentialUsageLogRecord, 'id' | 'created_at'>) {
  const store = ensureStore();
  store.logs.unshift({
    ...entry,
    id: `cul_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
    identity_label: redactSecretValues(entry.identity_label).slice(0, 160),
    detail_sanitized: redactSecretValues(entry.detail_sanitized).slice(0, 600),
    created_at: new Date().toISOString(),
  });
  if (store.logs.length > 500) {
    store.logs.length = 500;
  }
}

function listAssignableIdentities() {
  const items: Array<{
    identity_type: CredentialIdentityType;
    identity_id: string;
    label: string;
    department_code: string;
  }> = [];
  const aiRows = ((db.data as any).hacos_ai_employees || []) as any[];
  const hasMrCris = aiRows.some(a => String(a.employee_code || '').toUpperCase() === 'AIDEV');
  if (!hasMrCris) {
    items.push({
      identity_type: 'ai_employee',
      identity_id: 'aie_e00a6ce5f3687c',
      label: 'MR CRIS (AIDEV)',
      department_code: 'DEV',
    });
  }
  for (const ai of aiRows) {
    items.push({
      identity_type: 'ai_employee',
      identity_id: String(ai.id),
      label: `${ai.display_name || ai.employee_code} (${ai.employee_code})`,
      department_code: String(ai.department_code || ''),
    });
  }
  const consoleRoles = new Set(['superadmin', 'admin', 'staff', 'manager', 'developer', 'auditor']);
  for (const u of db.data.users || []) {
    if (consoleRoles.has(String(u.role || '').toLowerCase())) {
      items.push({
        identity_type: 'human_user',
        identity_id: String(u.id),
        label: `${u.full_name} (${u.role})`,
        department_code: '',
      });
    }
  }
  items.push(
    { identity_type: 'service_identity', identity_id: 'svc_hacos_cron_worker', label: 'HOCOS Scheduled Cron Worker', department_code: 'OPS' },
    { identity_type: 'service_identity', identity_id: 'svc_staging_diag_runner', label: 'Staging Diagnostics Runner', department_code: 'DEV' }
  );
  return items;
}

export function getCredentialAccessOverview() {
  expireOverdueCredentialRecords();
  const store = ensureStore();
  const references = getSecretReferences();
  return {
    summary: {
      pending_requests: store.requests.filter(r => r.status === 'pending').length,
      active_grants: store.grants.filter(g => g.status === 'active').length,
      total_categories: CREDENTIAL_CATEGORIES.length,
      total_secret_references: references.length,
      denied_attempts_recent: store.logs.filter(l => l.outcome !== 'allowed').length,
      zero_raw_secrets_exposed: true,
    },
    mr_cris_profile: getMrCrisProfile(),
    categories: CREDENTIAL_CATEGORIES,
    secret_references: references,
    requests: store.requests.slice(0, 120),
    grants: store.grants.slice(0, 150),
    history: store.logs.slice(0, 150),
    assignable_identities: listAssignableIdentities(),
    blocked_boundary_operations: BLOCKED_BOUNDARY_OPERATIONS,
  };
}

export class Ac3Error extends Error {
  status: number;
  code: string;
  extra?: Record<string, any>;
  constructor(status: number, code: string, message: string, extra?: Record<string, any>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function createCredentialAccessRequest(actor: { id: string; full_name: string; is_ceo: boolean }, payload: any) {
  expireOverdueCredentialRecords();
  const store = ensureStore();

  const identityType = String(payload?.requester_identity_type || 'ai_employee').trim().toLowerCase() as CredentialIdentityType;
  const identityId = String(payload?.requester_identity_id || '').trim();
  const rawLabel = String(payload?.requester_label || '').trim();
  const taskRef = redactSecretValues(String(payload?.task_reference || '').trim());
  const categoryKey = String(payload?.category_key || '').trim().toLowerCase();
  const rawJustification = String(payload?.justification || '');
  const justification = redactSecretValues(rawJustification.trim());
  const affectedSystem = redactSecretValues(String(payload?.affected_system || '').trim());
  const environment = String(payload?.environment || 'staging').trim().toLowerCase() as CredentialEnvironment;
  const accessLevel = String(payload?.requested_access_level || 'read_status').trim().toLowerCase() as CredentialAccessLevel;
  const durationMinutes = Math.max(5, Math.min(1440, Number(payload?.requested_duration_minutes || 60)));
  const rawRefs = Array.isArray(payload?.secret_ref_ids) ? payload.secret_ref_ids : [];

  if (!['human_user', 'ai_employee', 'service_identity'].includes(identityType)) {
    throw new Ac3Error(422, 'INVALID_IDENTITY_TYPE', 'Invalid requester identity type.');
  }
  if (!identityId || !taskRef || !categoryKey || !justification || !affectedSystem) {
    throw new Ac3Error(422, 'MISSING_REQUEST_FIELDS', 'Task reference, identity, category, affected system, and justification are required.');
  }
  if (!['local', 'staging', 'production'].includes(environment)) {
    throw new Ac3Error(422, 'INVALID_ENVIRONMENT', 'Environment must be local, staging, or production.');
  }
  if (!['metadata_only', 'read_status', 'use_only', 'scoped_ops'].includes(accessLevel)) {
    throw new Ac3Error(422, 'INVALID_ACCESS_LEVEL', 'Invalid requested access level.');
  }
  if (containsRawSecretPattern(rawJustification)) {
    logUsage({
      grant_id: null,
      request_id: null,
      identity_type: identityType,
      identity_id: identityId,
      identity_label: rawLabel || identityId,
      actor_user_id: actor.id,
      actor_name: actor.full_name,
      approver_user_id: null,
      category_key: categoryKey,
      secret_ref_id: null,
      environment,
      operation: 'submit_request_secret_redacted',
      task_reference: taskRef,
      outcome: 'denied_secret_exposure',
      detail_sanitized: 'Blocked request payload containing potential raw secret material.',
    });
    db.saveDatabase();
    throw new Ac3Error(422, 'RAW_SECRET_IN_REQUEST_BLOCKED', 'Raw secret values must never be submitted in credential access requests. Use secret reference IDs only.');
  }

  const category = CREDENTIAL_CATEGORIES.find(c => c.category_key === categoryKey);
  if (!category) {
    throw new Ac3Error(404, 'CATEGORY_NOT_FOUND', 'Unknown credential category.');
  }

  const isMrCris = isMrCrisIdentity(identityType, identityId, rawLabel);
  if (identityType === 'ai_employee') {
    if (!isMrCris && !actor.is_ceo) {
      throw new Ac3Error(403, 'AI_CREDENTIAL_REQUEST_RESTRICTED', 'Only MR CRIS (AIDEV/DEV) or CEO-initiated requests may request credential access for an AI employee.');
    }
    if (isMrCris) {
      if (!category.mr_cris_eligible) {
        throw new Ac3Error(403, 'MR_CRIS_CATEGORY_BLOCKED', 'This credential category is not eligible for MR CRIS access.');
      }
      if ((ACCESS_LEVEL_RANK[accessLevel] ?? 99) > (ACCESS_LEVEL_RANK[category.mr_cris_max_level] ?? 0)) {
        throw new Ac3Error(403, 'MR_CRIS_LEVEL_CEILING_EXCEEDED', `MR CRIS cannot exceed '${category.mr_cris_max_level}' for category '${categoryKey}'.`, {
          max_allowed_level: category.mr_cris_max_level,
        });
      }
    }
  }

  const validRefs = sanitizeRefsForCategory(categoryKey, rawRefs);
  const now = new Date();
  const record: CredentialAccessRequestRecord = {
    id: `creq_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
    request_code: `ACR-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
    requester_identity_type: identityType,
    requester_identity_id: identityId,
    requester_label: redactSecretValues(rawLabel || (isMrCris ? 'MR CRIS (AIDEV/DEV)' : identityId)).slice(0, 160),
    requested_by_user_id: actor.id,
    requested_by_name: actor.full_name,
    task_reference: taskRef.slice(0, 120),
    category_key: categoryKey,
    secret_ref_ids: validRefs,
    justification: justification.slice(0, 2000),
    affected_system: affectedSystem.slice(0, 160),
    environment,
    requested_access_level: accessLevel,
    requested_duration_minutes: durationMinutes,
    approved_access_level: null,
    approved_duration_minutes: null,
    approved_secret_ref_ids: [],
    status: 'pending',
    decided_by_user_id: null,
    decision_note: null,
    decided_at: null,
    created_grant_id: null,
    expires_at: new Date(now.getTime() + 24 * 3600 * 1000).toISOString(),
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  store.requests.unshift(record);
  db.saveDatabase();
  return record;
}

function insertGrant(input: {
  identity_type: CredentialIdentityType;
  identity_id: string;
  identity_label: string;
  department_code: string | null;
  category_key: string;
  secret_ref_ids: string[];
  environment: CredentialEnvironment;
  access_level: CredentialAccessLevel;
  task_reference: string | null;
  request_id: string | null;
  ceo_user_id: string;
  ceo_name: string;
  reason: string;
  duration_minutes: number;
}): CredentialGrantRecord {
  const store = ensureStore();
  const now = new Date();
  const grant: CredentialGrantRecord = {
    id: `cgrt_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
    grant_code: `ACG-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
    identity_type: input.identity_type,
    identity_id: input.identity_id,
    identity_label: redactSecretValues(input.identity_label).slice(0, 160),
    department_code: input.department_code,
    category_key: input.category_key,
    secret_ref_ids: input.secret_ref_ids,
    environment: input.environment,
    access_level: input.access_level,
    task_reference: input.task_reference ? redactSecretValues(input.task_reference).slice(0, 120) : null,
    request_id: input.request_id,
    granted_by_user_id: input.ceo_user_id,
    granted_by_name: input.ceo_name,
    approved_by_ceo_user_id: input.ceo_user_id,
    approved_by_ceo_name: input.ceo_name,
    reason: redactSecretValues(input.reason).slice(0, 1500),
    status: 'active',
    starts_at: now.toISOString(),
    expires_at: new Date(now.getTime() + input.duration_minutes * 60 * 1000).toISOString(),
    revoked_by_user_id: null,
    revoked_reason: null,
    revoked_at: null,
    last_used_at: null,
    use_count: 0,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
  store.grants.unshift(grant);
  return grant;
}

export function decideCredentialAccessRequest(
  actor: { id: string; full_name: string; is_ceo: boolean },
  requestId: string,
  payload: any
) {
  if (!actor.is_ceo) {
    throw new Ac3Error(403, 'CEO_AUTHORITY_REQUIRED', 'Restricted action: Only an active CEO can approve, restrict, or reject credential access requests.');
  }
  expireOverdueCredentialRecords();
  const store = ensureStore();
  const req = store.requests.find(r => r.id === requestId);
  if (!req) throw new Ac3Error(404, 'REQUEST_NOT_FOUND', 'Credential access request not found.');
  if (req.status !== 'pending') {
    throw new Ac3Error(409, 'REQUEST_NOT_PENDING', `This credential request is no longer pending (current status: ${req.status}).`);
  }

  const decision = String(payload?.decision || '').trim().toLowerCase();
  if (!['approve', 'restrict_approve', 'reject'].includes(decision)) {
    throw new Ac3Error(422, 'INVALID_DECISION', 'Decision must be approve, restrict_approve, or reject.');
  }
  const note = redactSecretValues(String(payload?.decision_note || '').trim()).slice(0, 1000);
  const nowIso = new Date().toISOString();

  if (decision === 'reject') {
    req.status = 'rejected';
    req.decided_by_user_id = actor.id;
    req.decided_by_name = actor.full_name;
    req.decision_note = note;
    req.decided_at = nowIso;
    req.updated_at = nowIso;
    db.saveDatabase();
    return { request: req, grant: null };
  }

  const category = CREDENTIAL_CATEGORIES.find(c => c.category_key === req.category_key);
  if (!category) throw new Ac3Error(404, 'CATEGORY_NOT_FOUND', 'Credential category missing.');

  const approvedLevel = String(payload?.approved_access_level || req.requested_access_level).trim().toLowerCase() as CredentialAccessLevel;
  if (!['metadata_only', 'read_status', 'use_only', 'scoped_ops'].includes(approvedLevel)) {
    throw new Ac3Error(422, 'INVALID_ACCESS_LEVEL', 'Invalid approved access level.');
  }
  const approvedDuration = Math.max(5, Math.min(1440, Number(payload?.approved_duration_minutes || req.requested_duration_minutes)));
  const approvedRefs = Array.isArray(payload?.approved_secret_ref_ids)
    ? sanitizeRefsForCategory(req.category_key, payload.approved_secret_ref_ids)
    : req.secret_ref_ids;

  const isMrCris = isMrCrisIdentity(req.requester_identity_type, req.requester_identity_id, req.requester_label);
  if (isMrCris && (!category.mr_cris_eligible || (ACCESS_LEVEL_RANK[approvedLevel] ?? 99) > (ACCESS_LEVEL_RANK[category.mr_cris_max_level] ?? 0))) {
    throw new Ac3Error(422, 'MR_CRIS_LEVEL_CEILING_EXCEEDED', `Approved level '${approvedLevel}' exceeds MR CRIS safety ceiling '${category.mr_cris_max_level}'.`);
  }

  const grant = insertGrant({
    identity_type: req.requester_identity_type,
    identity_id: req.requester_identity_id,
    identity_label: req.requester_label,
    department_code: isMrCris ? 'DEV' : null,
    category_key: req.category_key,
    secret_ref_ids: approvedRefs,
    environment: req.environment,
    access_level: approvedLevel,
    task_reference: req.task_reference,
    request_id: req.id,
    ceo_user_id: actor.id,
    ceo_name: actor.full_name,
    reason: note || req.justification,
    duration_minutes: approvedDuration,
  });

  req.status = decision === 'restrict_approve' ? 'restricted_approved' : 'approved';
  req.approved_access_level = approvedLevel;
  req.approved_duration_minutes = approvedDuration;
  req.approved_secret_ref_ids = approvedRefs;
  req.decided_by_user_id = actor.id;
  req.decided_by_name = actor.full_name;
  req.decision_note = note;
  req.decided_at = nowIso;
  req.created_grant_id = grant.id;
  req.updated_at = nowIso;
  db.saveDatabase();

  return { request: req, grant };
}

export function assignCredentialGrant(actor: { id: string; full_name: string; is_ceo: boolean }, payload: any) {
  if (!actor.is_ceo) {
    throw new Ac3Error(403, 'CEO_AUTHORITY_REQUIRED', 'Restricted action: Only an active CEO can assign credential grants.');
  }
  const identityType = String(payload?.identity_type || '').trim().toLowerCase() as CredentialIdentityType;
  const identityId = String(payload?.identity_id || '').trim();
  const identityLabel = String(payload?.identity_label || identityId).trim();
  const departmentCode = String(payload?.department_code || '').trim().toUpperCase() || null;
  const categoryKey = String(payload?.category_key || '').trim().toLowerCase();
  const environment = String(payload?.environment || 'staging').trim().toLowerCase() as CredentialEnvironment;
  const accessLevel = String(payload?.access_level || 'read_status').trim().toLowerCase() as CredentialAccessLevel;
  const taskRef = String(payload?.task_reference || '').trim() || null;
  const reason = String(payload?.reason || '').trim();
  const durationMinutes = Math.max(5, Math.min(10080, Number(payload?.duration_minutes || 60)));
  const rawRefs = Array.isArray(payload?.secret_ref_ids) ? payload.secret_ref_ids : [];

  if (!['human_user', 'ai_employee', 'service_identity'].includes(identityType)) {
    throw new Ac3Error(422, 'INVALID_IDENTITY_TYPE', 'Invalid identity type.');
  }
  if (!identityId || !categoryKey || !reason) {
    throw new Ac3Error(422, 'MISSING_GRANT_FIELDS', 'Identity, category, and justification reason are required.');
  }
  if (!['local', 'staging', 'production'].includes(environment)) {
    throw new Ac3Error(422, 'INVALID_ENVIRONMENT', 'Environment must be local, staging, or production.');
  }
  if (!['metadata_only', 'read_status', 'use_only', 'scoped_ops'].includes(accessLevel)) {
    throw new Ac3Error(422, 'INVALID_ACCESS_LEVEL', 'Invalid access level.');
  }

  const category = CREDENTIAL_CATEGORIES.find(c => c.category_key === categoryKey);
  if (!category) throw new Ac3Error(404, 'CATEGORY_NOT_FOUND', 'Unknown credential category.');

  if (identityType === 'ai_employee') {
    const isMrCris = isMrCrisIdentity(identityType, identityId, identityLabel);
    if (isMrCris) {
      if (!category.mr_cris_eligible || (ACCESS_LEVEL_RANK[accessLevel] ?? 99) > (ACCESS_LEVEL_RANK[category.mr_cris_max_level] ?? 0)) {
        throw new Ac3Error(422, 'MR_CRIS_LEVEL_CEILING_EXCEEDED', `MR CRIS cannot exceed '${category.mr_cris_max_level}' for category '${categoryKey}'.`);
      }
    } else if (['use_only', 'scoped_ops'].includes(accessLevel)) {
      throw new Ac3Error(403, 'ORDINARY_AI_SCOPED_GRANT_BLOCKED', 'Only MR CRIS (AIDEV/DEV) may hold use_only or scoped_ops credential grants among AI employees.');
    }
  }

  const validRefs = sanitizeRefsForCategory(categoryKey, rawRefs);
  const grant = insertGrant({
    identity_type: identityType,
    identity_id: identityId,
    identity_label: identityLabel,
    department_code: departmentCode,
    category_key: categoryKey,
    secret_ref_ids: validRefs,
    environment,
    access_level: accessLevel,
    task_reference: taskRef,
    request_id: null,
    ceo_user_id: actor.id,
    ceo_name: actor.full_name,
    reason,
    duration_minutes: durationMinutes,
  });
  db.saveDatabase();
  return grant;
}

export function revokeCredentialGrant(actor: { id: string; full_name: string; is_ceo: boolean }, grantId: string, payload: any) {
  if (!actor.is_ceo) {
    throw new Ac3Error(403, 'CEO_AUTHORITY_REQUIRED', 'Restricted action: Only an active CEO can revoke credential grants.');
  }
  const store = ensureStore();
  const grant = store.grants.find(g => g.id === grantId);
  if (!grant) throw new Ac3Error(404, 'GRANT_NOT_FOUND', 'Credential grant not found.');

  const reason = redactSecretValues(String(payload?.reason || 'Revoked by CEO').trim()).slice(0, 500);
  const nowIso = new Date().toISOString();
  grant.status = 'revoked';
  grant.revoked_by_user_id = actor.id;
  grant.revoked_by_name = actor.full_name;
  grant.revoked_reason = reason;
  grant.revoked_at = nowIso;
  grant.updated_at = nowIso;

  logUsage({
    grant_id: grant.id,
    request_id: grant.request_id,
    identity_type: grant.identity_type,
    identity_id: grant.identity_id,
    identity_label: grant.identity_label,
    actor_user_id: actor.id,
    actor_name: actor.full_name,
    approver_user_id: actor.id,
    approver_name: actor.full_name,
    category_key: grant.category_key,
    secret_ref_id: null,
    environment: grant.environment,
    operation: 'grant_revoked_by_ceo',
    task_reference: grant.task_reference,
    outcome: 'denied_revoked',
    detail_sanitized: `Grant revoked immediately by CEO: ${reason}`,
  });
  db.saveDatabase();
  return grant;
}

export function executeApprovedCredentialOperation(actor: { id: string; full_name: string; is_ceo: boolean }, payload: any) {
  expireOverdueCredentialRecords();
  const store = ensureStore();

  const identityType = String(payload?.identity_type || 'ai_employee').trim().toLowerCase() as CredentialIdentityType;
  const identityId = String(payload?.identity_id || '').trim();
  const identityLabel = redactSecretValues(String(payload?.identity_label || identityId).trim());
  const categoryKey = String(payload?.category_key || '').trim().toLowerCase();
  const secretRefId = String(payload?.secret_ref_id || '').trim().toLowerCase();
  const environment = String(payload?.environment || 'staging').trim().toLowerCase() as CredentialEnvironment;
  const operation = String(payload?.operation || '').trim().toLowerCase();
  const taskRef = redactSecretValues(String(payload?.task_reference || '').trim()) || null;

  if (!identityId || !categoryKey || !operation) {
    throw new Ac3Error(422, 'MISSING_EXECUTION_FIELDS', 'Identity, category, and operation are required.');
  }

  const safeEnv: CredentialEnvironment = ['local', 'staging', 'production'].includes(environment) ? environment : 'production';

  if (BLOCKED_BOUNDARY_OPERATIONS.includes(operation)) {
    logUsage({
      grant_id: null,
      request_id: null,
      identity_type: identityType,
      identity_id: identityId,
      identity_label: identityLabel,
      actor_user_id: actor.id,
      actor_name: actor.full_name,
      approver_user_id: null,
      category_key: categoryKey,
      secret_ref_id: secretRefId || null,
      environment: safeEnv,
      operation,
      task_reference: taskRef,
      outcome: 'denied_boundary',
      detail_sanitized: 'Hard-blocked sensitive operation rejected unconditionally.',
    });
    db.saveDatabase();
    throw new Ac3Error(403, 'CREDENTIAL_BOUNDARY_BLOCKED', `Operation '${operation}' is hard-blocked by AC-3 security policy and cannot be executed.`, {
      outcome: 'denied_boundary',
    });
  }

  const requiredLevel = OPERATION_MIN_LEVEL[operation];
  if (!requiredLevel) {
    logUsage({
      grant_id: null,
      request_id: null,
      identity_type: identityType,
      identity_id: identityId,
      identity_label: identityLabel,
      actor_user_id: actor.id,
      actor_name: actor.full_name,
      approver_user_id: null,
      category_key: categoryKey,
      secret_ref_id: secretRefId || null,
      environment: safeEnv,
      operation,
      task_reference: taskRef,
      outcome: 'denied_scope',
      detail_sanitized: 'Unrecognized operation rejected by allowlist.',
    });
    db.saveDatabase();
    throw new Ac3Error(403, 'OPERATION_NOT_ALLOWLISTED', 'Operation is not in the approved allowlist.');
  }

  const candidates = store.grants.filter(
    g => g.identity_type === identityType && g.identity_id === identityId && g.category_key === categoryKey
  );

  if (candidates.length === 0) {
    logUsage({
      grant_id: null,
      request_id: null,
      identity_type: identityType,
      identity_id: identityId,
      identity_label: identityLabel,
      actor_user_id: actor.id,
      actor_name: actor.full_name,
      approver_user_id: null,
      category_key: categoryKey,
      secret_ref_id: secretRefId || null,
      environment: safeEnv,
      operation,
      task_reference: taskRef,
      outcome: 'denied_unapproved',
      detail_sanitized: 'No CEO-approved credential grant found for this identity and category.',
    });
    db.saveDatabase();
    throw new Ac3Error(403, 'CREDENTIAL_UNAPPROVED', 'No CEO-approved credential grant exists for this operation.', {
      outcome: 'denied_unapproved',
    });
  }

  let matched: CredentialGrantRecord | null = null;
  let sawRevoked = false;
  let sawExpired = false;
  let sawScope = false;
  const now = Date.now();

  for (const cand of candidates) {
    if (cand.status === 'revoked') {
      sawRevoked = true;
      continue;
    }
    if (cand.status === 'expired' || Date.parse(cand.expires_at) <= now) {
      sawExpired = true;
      continue;
    }
    if (cand.status !== 'active') continue;
    if (cand.environment !== safeEnv) {
      sawScope = true;
      continue;
    }
    if ((ACCESS_LEVEL_RANK[cand.access_level] ?? 0) < (ACCESS_LEVEL_RANK[requiredLevel] ?? 99)) {
      sawScope = true;
      continue;
    }
    if (secretRefId && cand.secret_ref_ids.length > 0 && !cand.secret_ref_ids.map(r => r.toLowerCase()).includes(secretRefId)) {
      sawScope = true;
      continue;
    }
    matched = cand;
    break;
  }

  if (!matched) {
    const outcome: CredentialUsageOutcome = sawScope
      ? 'denied_scope'
      : sawRevoked
      ? 'denied_revoked'
      : sawExpired
      ? 'denied_expired'
      : 'denied_unapproved';
    const message =
      outcome === 'denied_scope'
        ? 'Active grant does not cover the requested environment, access level, or secret reference.'
        : outcome === 'denied_revoked'
        ? 'Credential grant has been revoked by the CEO.'
        : outcome === 'denied_expired'
        ? 'Credential grant has expired and is no longer valid.'
        : 'No valid CEO-approved credential grant found.';

    logUsage({
      grant_id: null,
      request_id: null,
      identity_type: identityType,
      identity_id: identityId,
      identity_label: identityLabel,
      actor_user_id: actor.id,
      actor_name: actor.full_name,
      approver_user_id: null,
      category_key: categoryKey,
      secret_ref_id: secretRefId || null,
      environment: safeEnv,
      operation,
      task_reference: taskRef,
      outcome,
      detail_sanitized: message,
    });
    db.saveDatabase();
    throw new Ac3Error(403, outcome.toUpperCase(), message, { outcome });
  }

  matched.last_used_at = new Date(now).toISOString();
  matched.use_count = (matched.use_count || 0) + 1;
  matched.updated_at = matched.last_used_at;

  const refMeta = secretRefId ? getReferenceById(secretRefId) : null;
  const statusLabel = refMeta ? refMeta.status : 'scoped_category_ready';
  const message = `Authorized ${operation} executed via grant ${matched.grant_code} (${categoryKey}/${safeEnv}). Secret reference status: ${statusLabel}. Raw value withheld.`;

  logUsage({
    grant_id: matched.id,
    request_id: matched.request_id,
    identity_type: identityType,
    identity_id: identityId,
    identity_label: matched.identity_label,
    actor_user_id: actor.id,
    actor_name: actor.full_name,
    approver_user_id: matched.approved_by_ceo_user_id,
    approver_name: matched.approved_by_ceo_name,
    category_key: categoryKey,
    secret_ref_id: secretRefId || null,
    environment: safeEnv,
    operation,
    task_reference: taskRef || matched.task_reference,
    outcome: 'allowed',
    detail_sanitized: message,
  });
  db.saveDatabase();

  return {
    allowed: true,
    outcome: 'allowed' as const,
    grant_id: matched.id,
    grant_code: matched.grant_code,
    access_level: matched.access_level,
    environment: matched.environment,
    operation,
    secret_ref_id: secretRefId || null,
    secret_status: statusLabel,
    secret_configured: refMeta ? refMeta.status === 'configured' : null,
    raw_secret_exposed: false,
    expires_at: matched.expires_at,
    message,
  };
}

export function listCredentialUsageHistory(limit = 120) {
  const store = ensureStore();
  return store.logs.slice(0, Math.max(1, Math.min(300, limit)));
}
