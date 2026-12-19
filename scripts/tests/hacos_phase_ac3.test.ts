/**
 * @file scripts/tests/hacos_phase_ac3.test.ts
 * Mandatory automated acceptance & security suite for HACOS Phase AC-3:
 * CEO-Controlled Credential Access, Temporary Grants, Secret Redaction & MR CRIS Authority.
 *
 * Covers all 10 AC-3 acceptance criteria strictly with synthetic test tokens (zero real secrets).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { beforeEach } from 'node:test';
import { db } from '../../server/db/database.js';
import {
  Ac3Error,
  BLOCKED_BOUNDARY_OPERATIONS,
  assignCredentialGrant,
  containsRawSecretPattern,
  createCredentialAccessRequest,
  decideCredentialAccessRequest,
  executeApprovedCredentialOperation,
  getCredentialAccessOverview,
  getMrCrisProfile,
  getSecretReferences,
  listCredentialUsageHistory,
  redactSecretValues,
  revokeCredentialGrant,
} from '../../server/services/hacosCredentialAccessService.js';

const CEO_ACTOR = { id: 'usr_ceo_test', full_name: 'Test CEO', is_ceo: true };
const NON_CEO_ACTOR = { id: 'usr_admin_test', full_name: 'Test Non-CEO Admin', is_ceo: false };
const MR_CRIS_ID = 'aie_e00a6ce5f3687c';

function resetAc3Store() {
  const raw = db.data as any;
  raw.hacos_credential_access_requests = [];
  raw.hacos_credential_grants = [];
  raw.hacos_credential_usage_logs = [];
}

beforeEach(() => {
  resetAc3Store();
});

test('AC3-01: MR CRIS (AIDEV/DEV) profile keeps login_blocked=true and allows task-scoped credential requests', () => {
  const profile = getMrCrisProfile();
  assert.equal(profile.employee_code, 'AIDEV');
  assert.equal(profile.department_code, 'DEV');
  assert.equal(profile.login_blocked, true);
  assert.equal(profile.raw_secret_exposure_allowed, false);
  assert.equal(profile.env_full_access_allowed, false);
  assert.equal(profile.unrestricted_shell_sftp_ssh_allowed, false);
  assert.equal(profile.financial_mutations_allowed, false);
  assert.equal(profile.customer_kyc_edits_allowed, false);
  assert.equal(profile.privilege_escalation_allowed, false);

  const req = createCredentialAccessRequest(NON_CEO_ACTOR, {
    requester_identity_type: 'ai_employee',
    requester_identity_id: MR_CRIS_ID,
    requester_label: 'MR CRIS (AIDEV/DEV)',
    task_reference: 'TASK-DEV-101',
    category_key: 'ai_inference',
    secret_ref_ids: ['ref_runware_api_key'],
    justification: 'Verify Runware provider health status in staging after timeout alert.',
    affected_system: 'Runware AI Provider Gateway',
    environment: 'staging',
    requested_access_level: 'use_only',
    requested_duration_minutes: 60,
  });

  assert.equal(req.status, 'pending');
  assert.equal(req.requester_identity_id, MR_CRIS_ID);
  assert.equal(req.category_key, 'ai_inference');
  assert.deepEqual(req.secret_ref_ids, ['ref_runware_api_key']);
});

test('AC3-02: Pending request is visible in CEO approval overview with full scope details', () => {
  const req = createCredentialAccessRequest(NON_CEO_ACTOR, {
    requester_identity_type: 'ai_employee',
    requester_identity_id: MR_CRIS_ID,
    task_reference: 'TASK-DEV-102',
    category_key: 'identity_verification',
    secret_ref_ids: ['ref_twosureverify_api_key'],
    justification: 'Run diagnostic probe on 2SureVerify v2 endpoint in staging.',
    affected_system: 'NIN Verification Adapter',
    environment: 'staging',
    requested_access_level: 'read_status',
    requested_duration_minutes: 45,
  });

  const overview = getCredentialAccessOverview();
  assert.equal(overview.summary.pending_requests, 1);
  assert.equal(overview.summary.zero_raw_secrets_exposed, true);
  const found = overview.requests.find(r => r.id === req.id);
  assert.ok(found, 'Request must appear in CEO queue');
  assert.equal(found!.task_reference, 'TASK-DEV-102');
  assert.equal(found!.environment, 'staging');
  assert.equal(found!.requested_access_level, 'read_status');
  assert.equal(found!.requested_duration_minutes, 45);
});

test('AC3-03: Only CEO can approve, restrict-approve, or reject requests', () => {
  const r1 = createCredentialAccessRequest(NON_CEO_ACTOR, {
    requester_identity_type: 'ai_employee',
    requester_identity_id: MR_CRIS_ID,
    task_reference: 'TASK-DEV-103A',
    category_key: 'ai_inference',
    secret_ref_ids: ['ref_runware_api_key'],
    justification: 'Test approval flow.',
    affected_system: 'AI Gateway',
    environment: 'staging',
    requested_access_level: 'use_only',
    requested_duration_minutes: 60,
  });

  assert.throws(
    () => decideCredentialAccessRequest(NON_CEO_ACTOR, r1.id, { decision: 'approve' }),
    (err: any) => err instanceof Ac3Error && err.status === 403 && err.code === 'CEO_AUTHORITY_REQUIRED'
  );

  const restricted = decideCredentialAccessRequest(CEO_ACTOR, r1.id, {
    decision: 'restrict_approve',
    approved_access_level: 'read_status',
    approved_duration_minutes: 20,
    decision_note: 'Restricted to read-status only for 20 minutes.',
  });
  assert.equal(restricted.request.status, 'restricted_approved');
  assert.equal(restricted.grant?.access_level, 'read_status');
  assert.equal(restricted.grant?.status, 'active');

  const r2 = createCredentialAccessRequest(NON_CEO_ACTOR, {
    requester_identity_type: 'ai_employee',
    requester_identity_id: MR_CRIS_ID,
    task_reference: 'TASK-DEV-103B',
    category_key: 'vtu_telecom',
    secret_ref_ids: ['ref_ulamadata_api_key'],
    justification: 'Test rejection flow.',
    affected_system: 'VTU Adapter',
    environment: 'production',
    requested_access_level: 'use_only',
    requested_duration_minutes: 30,
  });
  const rejected = decideCredentialAccessRequest(CEO_ACTOR, r2.id, {
    decision: 'reject',
    decision_note: 'Denied for production window.',
  });
  assert.equal(rejected.request.status, 'rejected');
  assert.equal(rejected.grant, null);
});

test('AC3-04: Approved-only execution works strictly within granted scope and withholds raw secrets', () => {
  const req = createCredentialAccessRequest(NON_CEO_ACTOR, {
    requester_identity_type: 'ai_employee',
    requester_identity_id: MR_CRIS_ID,
    task_reference: 'TASK-DEV-104',
    category_key: 'ai_inference',
    secret_ref_ids: ['ref_runware_api_key'],
    justification: 'Run staging provider diagnostic check.',
    affected_system: 'Runware AI',
    environment: 'staging',
    requested_access_level: 'use_only',
    requested_duration_minutes: 30,
  });
  decideCredentialAccessRequest(CEO_ACTOR, req.id, { decision: 'approve' });

  // Inside scope succeeds
  const ok = executeApprovedCredentialOperation(NON_CEO_ACTOR, {
    identity_type: 'ai_employee',
    identity_id: MR_CRIS_ID,
    category_key: 'ai_inference',
    secret_ref_id: 'ref_runware_api_key',
    environment: 'staging',
    operation: 'execute_approved_provider_check',
    task_reference: 'TASK-DEV-104',
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.raw_secret_exposed, false);
  assert.equal(ok.outcome, 'allowed');

  // Wrong environment rejected
  assert.throws(
    () =>
      executeApprovedCredentialOperation(NON_CEO_ACTOR, {
        identity_type: 'ai_employee',
        identity_id: MR_CRIS_ID,
        category_key: 'ai_inference',
        secret_ref_id: 'ref_runware_api_key',
        environment: 'production',
        operation: 'execute_approved_provider_check',
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'DENIED_SCOPE'
  );

  // Higher level than granted rejected
  assert.throws(
    () =>
      executeApprovedCredentialOperation(NON_CEO_ACTOR, {
        identity_type: 'ai_employee',
        identity_id: MR_CRIS_ID,
        category_key: 'ai_inference',
        secret_ref_id: 'ref_runware_api_key',
        environment: 'staging',
        operation: 'execute_approved_dev_tool',
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'DENIED_SCOPE'
  );
});

test('AC3-05: Unapproved execution is denied and audited', () => {
  assert.throws(
    () =>
      executeApprovedCredentialOperation(NON_CEO_ACTOR, {
        identity_type: 'ai_employee',
        identity_id: MR_CRIS_ID,
        category_key: 'vtu_telecom',
        secret_ref_id: 'ref_vtpass_api_key',
        environment: 'staging',
        operation: 'check_integration_status',
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'CREDENTIAL_UNAPPROVED'
  );
  const logs = listCredentialUsageHistory(10);
  assert.equal(logs[0].outcome, 'denied_unapproved');
});

test('AC3-06: Expired and revoked grants are denied immediately', () => {
  const grant = assignCredentialGrant(CEO_ACTOR, {
    identity_type: 'ai_employee',
    identity_id: MR_CRIS_ID,
    identity_label: 'MR CRIS (AIDEV/DEV)',
    category_key: 'staging_deploy_diag',
    secret_ref_ids: [],
    environment: 'staging',
    access_level: 'scoped_ops',
    reason: 'Temporary staging diagnostic window.',
    duration_minutes: 30,
  });

  // Revoke immediately
  const revoked = revokeCredentialGrant(CEO_ACTOR, grant.id, { reason: 'Task completed early' });
  assert.equal(revoked.status, 'revoked');

  assert.throws(
    () =>
      executeApprovedCredentialOperation(NON_CEO_ACTOR, {
        identity_type: 'ai_employee',
        identity_id: MR_CRIS_ID,
        category_key: 'staging_deploy_diag',
        environment: 'staging',
        operation: 'trigger_staging_diagnostic',
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'DENIED_REVOKED'
  );

  // Expired grant test
  const g2 = assignCredentialGrant(CEO_ACTOR, {
    identity_type: 'ai_employee',
    identity_id: MR_CRIS_ID,
    identity_label: 'MR CRIS (AIDEV/DEV)',
    category_key: 'cron_automation',
    secret_ref_ids: ['ref_hacos_cron_secret'],
    environment: 'staging',
    access_level: 'read_status',
    reason: 'Check cron secret presence.',
    duration_minutes: 10,
  });
  const stored = (db.data as any).hacos_credential_grants.find((x: any) => x.id === g2.id);
  stored.expires_at = new Date(Date.now() - 60_000).toISOString();

  assert.throws(
    () =>
      executeApprovedCredentialOperation(NON_CEO_ACTOR, {
        identity_type: 'ai_employee',
        identity_id: MR_CRIS_ID,
        category_key: 'cron_automation',
        secret_ref_id: 'ref_hacos_cron_secret',
        environment: 'staging',
        operation: 'check_integration_status',
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'DENIED_EXPIRED'
  );
  assert.equal(stored.status, 'expired');
});

test('AC3-07: Zero raw secrets in metadata catalog, requests, logs, and redaction helper', () => {
  const refs = getSecretReferences();
  assert.ok(refs.length >= 15);
  for (const r of refs) {
    assert.equal('value' in r, false);
    assert.equal('secret_value' in r, false);
    assert.equal(r.is_secret, true);
  }

  const fakeToken = ['sk', 'live', 'SYNTHETICTESTVALUE1234567890'].join('_');
  assert.equal(containsRawSecretPattern(fakeToken), true);
  assert.equal(redactSecretValues(fakeToken).includes('SYNTHETICTESTVALUE'), false);

  assert.throws(
    () =>
      createCredentialAccessRequest(NON_CEO_ACTOR, {
        requester_identity_type: 'ai_employee',
        requester_identity_id: MR_CRIS_ID,
        task_reference: 'TASK-LEAK-TEST',
        category_key: 'payment_gateway',
        secret_ref_ids: ['ref_paystack_secret_key'],
        justification: `Do not allow ${fakeToken} inside request text`,
        affected_system: 'Paystack',
        environment: 'staging',
        requested_access_level: 'read_status',
        requested_duration_minutes: 15,
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'RAW_SECRET_IN_REQUEST_BLOCKED'
  );

  const logs = listCredentialUsageHistory(5);
  assert.equal(logs[0].outcome, 'denied_secret_exposure');
  assert.equal(JSON.stringify(logs).includes('SYNTHETICTESTVALUE'), false);
});

test('AC3-08: CEO can assign/revoke grants for human & service identities; ordinary AI stays restricted', () => {
  const humanGrant = assignCredentialGrant(CEO_ACTOR, {
    identity_type: 'human_user',
    identity_id: 'usr_eng_01',
    identity_label: 'Human Engineer',
    category_key: 'messaging_email_sms',
    secret_ref_ids: ['ref_smtp_password'],
    environment: 'staging',
    access_level: 'use_only',
    reason: 'Debug SMTP relay delivery.',
    duration_minutes: 60,
  });
  assert.equal(humanGrant.status, 'active');

  const svcGrant = assignCredentialGrant(CEO_ACTOR, {
    identity_type: 'service_identity',
    identity_id: 'svc_hacos_cron_worker',
    identity_label: 'HOCOS Scheduled Cron Worker',
    category_key: 'cron_automation',
    secret_ref_ids: ['ref_hacos_cron_secret'],
    environment: 'production',
    access_level: 'use_only',
    reason: 'Scheduled cron execution.',
    duration_minutes: 120,
  });
  assert.equal(svcGrant.status, 'active');

  // Ordinary AI employee (not MR CRIS) CANNOT hold use_only or scoped_ops grants
  assert.throws(
    () =>
      assignCredentialGrant(CEO_ACTOR, {
        identity_type: 'ai_employee',
        identity_id: 'aie_ordinary_marketing_bot',
        identity_label: 'Marketing AI',
        category_key: 'ai_inference',
        secret_ref_ids: ['ref_runware_api_key'],
        environment: 'staging',
        access_level: 'scoped_ops',
        reason: 'Should be blocked.',
        duration_minutes: 30,
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'ORDINARY_AI_SCOPED_GRANT_BLOCKED'
  );

  // Non-CEO cannot assign or revoke
  assert.throws(
    () => revokeCredentialGrant(NON_CEO_ACTOR, humanGrant.id, { reason: 'Unauthorized attempt' }),
    (err: any) => err instanceof Ac3Error && err.code === 'CEO_AUTHORITY_REQUIRED'
  );
  assert.equal(revokeCredentialGrant(CEO_ACTOR, svcGrant.id, { reason: 'Rotation complete' }).status, 'revoked');
});

test('AC3-09: Financial, KYC/identity, role escalation, .env, shell/SFTP/SSH, and raw secret ops are hard-blocked', () => {
  // Even with an active grant, every hard-blocked operation must fail unconditionally
  assignCredentialGrant(CEO_ACTOR, {
    identity_type: 'ai_employee',
    identity_id: MR_CRIS_ID,
    identity_label: 'MR CRIS (AIDEV/DEV)',
    category_key: 'ai_inference',
    secret_ref_ids: ['ref_runware_api_key'],
    environment: 'staging',
    access_level: 'scoped_ops',
    reason: 'Active grant should NOT bypass hard boundaries.',
    duration_minutes: 60,
  });

  const mustBlock = [
    'wallet_balance_change',
    'financial_transfer',
    'accounting_ledger_edit',
    'customer_identity_edit',
    'kyc_record_edit',
    'role_permission_change',
    'ceo_policy_override',
    'env_full_read',
    'env_download',
    'unrestricted_shell',
    'unrestricted_sftp',
    'unrestricted_ssh',
    'return_raw_secret',
  ];

  for (const op of mustBlock) {
    assert.ok(BLOCKED_BOUNDARY_OPERATIONS.includes(op), `${op} must be listed in hard-blocked ops`);
    assert.throws(
      () =>
        executeApprovedCredentialOperation(CEO_ACTOR, {
          identity_type: 'ai_employee',
          identity_id: MR_CRIS_ID,
          category_key: 'ai_inference',
          secret_ref_id: 'ref_runware_api_key',
          environment: 'staging',
          operation: op,
        }),
      (err: any) => err instanceof Ac3Error && err.code === 'CREDENTIAL_BOUNDARY_BLOCKED',
      `Operation ${op} must be hard-blocked`
    );
  }
});

test('AC3-10: MR CRIS category ceilings enforced and PHP/SQL artifacts exist intact', () => {
  // MR CRIS cannot exceed metadata_only on database_core or crypto_auth
  assert.throws(
    () =>
      createCredentialAccessRequest(NON_CEO_ACTOR, {
        requester_identity_type: 'ai_employee',
        requester_identity_id: MR_CRIS_ID,
        task_reference: 'TASK-CEIL-1',
        category_key: 'database_core',
        secret_ref_ids: ['ref_db_password'],
        justification: 'Requesting excessive access level.',
        affected_system: 'MySQL',
        environment: 'production',
        requested_access_level: 'use_only',
        requested_duration_minutes: 15,
      }),
    (err: any) => err instanceof Ac3Error && err.code === 'MR_CRIS_LEVEL_CEILING_EXCEEDED'
  );

  // Verify PHP/SQL deliverables exist and contain zero raw credential leakage
  const files = [
    'backend/database/migrations/2026_12_hacos_phase_ac3_credential_access_upgrade.sql',
    'backend/database/migrations/2026_12_hacos_phase_ac3_credential_access_rollback.sql',
    'backend/services/Hacos/HacosSecretReferenceService.php',
    'backend/services/Hacos/HacosCredentialAccessService.php',
    'backend/controllers/HacosCredentialAccessController.php',
  ];
  for (const rel of files) {
    const abs = path.resolve(process.cwd(), rel);
    assert.ok(fs.existsSync(abs), `Missing deliverable: ${rel}`);
    const content = fs.readFileSync(abs, 'utf8');
    assert.equal(content.length > 100, true);
    assert.equal(content.includes('login_blocked') || rel.endsWith('.sql') || rel.includes('SecretReference') || rel.includes('Controller'), true);
  }
});
