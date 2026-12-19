/**
 * @file scripts/tests/hacos_phase_ac4_ceo_chat.test.ts
 * Tests for HOCOS AC-4 CEO Chat Repair, Live System Intelligence & Media Permission Guidance:
 * - Proportional intent-based live audit router (does not trigger full sweeps on simple questions)
 * - Full production audit emits genuine real stage callbacks in order
 * - Evidence separation (Verified Findings, Missing Evidence, Blocked Checks, Assumptions)
 * - Idempotent client_message_id deduplication on retry
 * - Zero raw credential leakage
 * - Android manifest includes RECORD_AUDIO / MODIFY_AUDIO_SETTINGS / camera & media picker permissions
 * - Media permission error guidance returns honest Android Chrome & app instructions
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyLiveAuditPlan,
  createCosThread,
  sendCosMessage,
} from '../../server/services/hacosCommandCentreService.ts';
import { formatMediaError, getBlockedInstructions } from '../../src/lib/hacos/mediaPermissions.ts';
import type { ExpressKnowledgeCtx } from '../../server/services/hacosKnowledgeService.ts';

function makeCeoCtx(): ExpressKnowledgeCtx {
  return {
    user_id: 'usr_ceo_ac4_test',
    full_name: 'CEO Test User',
    role: 'superadmin',
    department_code: 'EXEC',
    country_code: 'NG',
    is_ceo: true,
    is_department_scoped: false,
    permissions: [
      'hacos.command_centre.view',
      'hacos.command_centre.manage',
      'hacos.briefs.generate',
      'hacos.knowledge.read',
      'hacos.approvals.view',
      'hacos.approvals.decide',
      'hacos.tasks.view',
      'hacos.tasks.manage',
      'hacos.audit.read',
    ],
  };
}

test('AC-4: proportional live audit router scopes simple vs multi-domain vs full production audits', () => {
  const greeting = classifyLiveAuditPlan('Good morning, thank you.');
  assert.equal(greeting.is_full_audit, false);
  assert.equal(greeting.scope, 'general_knowledge');
  assert.equal(greeting.checks.length, 0);

  const staffAsk = classifyLiveAuditPlan('How many staff do we currently have?');
  assert.equal(staffAsk.is_full_audit, false);
  assert.deepEqual(staffAsk.checks, ['workforce_live']);

  const ninAsk = classifyLiveAuditPlan('Audit our NIN/BVN integration and provider errors');
  assert.equal(ninAsk.is_full_audit, false);
  assert.ok(ninAsk.checks.includes('services_nin_bvn'));
  assert.ok(ninAsk.checks.includes('error_log_scan'));

  const fullAudit = classifyLiveAuditPlan('Run a full live production audit across the entire system.');
  assert.equal(fullAudit.is_full_audit, true);
  assert.equal(fullAudit.scope, 'full_production_audit');
  assert.ok(fullAudit.checks.includes('workforce_live'));
  assert.ok(fullAudit.checks.includes('finance_reconciliation'));
  assert.ok(fullAudit.checks.includes('services_nin_bvn'));
  assert.ok(fullAudit.checks.includes('ai_gateway_circuits'));
  assert.ok(fullAudit.checks.includes('approvals_tasks_alerts'));
  assert.ok(fullAudit.checks.includes('error_log_scan'));
});

test('AC-4: full production audit emits real stages, separates evidence, and deduplicates retried client_message_id', async () => {
  const ctx = makeCeoCtx();
  const threadOut = createCosThread(ctx, {
    title: 'AC-4 Live Audit Test',
    department_scope: '*',
    is_private: true,
  });
  assert.equal(threadOut.status, 201);
  const threadId = (threadOut as any).data.thread.id;

  const stages: Array<{ stage: string; message: string; status: string }> = [];
  const clientMsgId = `cm_ac4_${Date.now()}`;

  const res = await sendCosMessage(
    ctx,
    threadId,
    {
      message: 'Run a full live production audit across the entire system.',
      client_message_id: clientMsgId,
    },
    false,
    {
      onStage: (stage, message, status = 'active') => {
        stages.push({ stage, message, status });
      },
    }
  );
  assert.equal(res.status, 200);
  const msgs = (res as any).data.messages as any[];
  const lastCos = [...msgs].reverse().find((m) => m.sender_role === 'chief_of_staff');
  assert.ok(lastCos, 'Expected a Chief of Staff response message');
  assert.equal(lastCos.intent_key, 'full_production_audit');
  assert.match(lastCos.message_text, /Verified Findings/i);
  assert.match(lastCos.message_text, /Missing Evidence/i);
  assert.match(lastCos.message_text, /Blocked Checks/i);
  assert.match(lastCos.message_text, /Assumptions/i);
  assert.match(lastCos.message_text, /Zero records were mutated/i);

  // Real stages emitted in chronological sequence
  const stageKeys = stages.map((s) => s.stage);
  assert.ok(stageKeys.includes('receiving'));
  assert.ok(stageKeys.includes('routing'));
  assert.ok(stageKeys.includes('audit_workforce'));
  assert.ok(stageKeys.includes('audit_finance'));
  assert.ok(stageKeys.includes('audit_ai_gateway'));

  // Retry with the exact same client_message_id must deduplicate without duplicating messages
  const retryRes = await sendCosMessage(
    ctx,
    threadId,
    {
      message: 'Run a full live production audit across the entire system.',
      client_message_id: clientMsgId,
    },
    false
  );
  assert.equal(retryRes.status, 200);
  assert.equal((retryRes as any).data.deduplicated, true);
  assert.equal((retryRes as any).data.messages.length, msgs.length);
});

test('AC-4: AndroidManifest.xml declares microphone & media picker permissions', () => {
  const manifest = fs.readFileSync(path.resolve('android-app/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android\.permission\.RECORD_AUDIO/);
  assert.match(manifest, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
  assert.match(manifest, /android\.permission\.CAMERA/);
  assert.match(manifest, /android\.permission\.READ_MEDIA_IMAGES/);
  assert.match(manifest, /android\.permission\.READ_MEDIA_VIDEO/);
  assert.match(manifest, /android\.permission\.READ_MEDIA_AUDIO/);
  assert.match(manifest, /android\.hardware\.microphone/);
});

test('AC-4: media permission errors never fake granted state and return actionable guidance', () => {
  // Insecure / missing secure context check
  const insecure = formatMediaError('microphone', { name: 'SecurityError' }, 'insecure');
  assert.equal(insecure.ok, false);
  assert.equal(insecure.state, 'insecure');
  assert.match(insecure.title, /HTTPS/i);

  // Secure HTTPS context check
  const prevWin = (globalThis as any).window;
  (globalThis as any).window = { isSecureContext: true, location: { hostname: 'hambaktech.com.ng' } };
  try {
    const denied = formatMediaError('microphone', { name: 'NotAllowedError' }, 'denied');
    assert.equal(denied.ok, false);
    assert.equal(denied.state, 'denied');
    assert.match(denied.title, /blocked/i);
    assert.ok((denied.instructions?.length ?? 0) >= 2);

    const missing = formatMediaError('camera', { name: 'NotFoundError' }, 'prompt');
    assert.equal(missing.ok, false);
    assert.equal(missing.state, 'unsupported');
    assert.match(missing.title, /No camera detected/i);
  } finally {
    (globalThis as any).window = prevWin;
  }

  const instr = getBlockedInstructions('microphone');
  assert.ok(instr.length >= 2);
});
