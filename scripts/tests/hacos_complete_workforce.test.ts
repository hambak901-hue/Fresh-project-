/**
 * @file scripts/tests/hacos_complete_workforce.test.ts
 * Automated Acceptance & Governance Verification Suite for the complete
 * 13-department, 75-role HAMBAK TECH AI Workforce.
 *
 * Restores db.data snapshot after running so repository data files remain untouched.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../../server/db/database';
import {
  MR_CRIS_CODE,
  MR_CRIS_ID,
  COS_AI_CODE,
  WORKFORCE_DEPARTMENTS,
  WORKFORCE_ROLES,
} from '../../server/services/hacosWorkforceBlueprint';
import {
  assignToolToEmployeeExpress,
  buildOrgChartResponse,
  checkLiveTextModelAvailability,
  executeSafeToolForAiEmployee,
  getWorkforceStatus,
  provisionCompleteWorkforce,
  runDeterministicWorkforceTask,
} from '../../server/services/hacosWorkforceService';
import { createCosThread, sendCosMessage } from '../../server/services/hacosCommandCentreService';
import type { ExpressKnowledgeCtx } from '../../server/services/hacosKnowledgeService';

const CEO_CTX: ExpressKnowledgeCtx = {
  user_id: 'ceo_bakar_test',
  full_name: 'Bakar Hambak',
  email: 'admin@hambaktech.com.ng',
  role: 'superadmin',
  hacos_role_slug: 'ceo',
  is_ceo: true,
  is_department_scoped: false,
  scoped_departments: [],
  country_scope: 'NG',
  permissions: ['*'],
  denied_permissions: [],
};

test('Complete AI Workforce: blueprint/JSON parity, MR CRIS retention, idempotency, hierarchy, least privilege, 13-dept tasks, and CoS delegation', async () => {
  const originalSave = db.saveDatabase.bind(db);
  const snapshot = JSON.stringify(db.data);
  // Prevent mutating repository data.json during verification run
  (db as any).saveDatabase = () => {};

  try {
    // 0. Reset test slice cleanly & seed pre-existing MR CRIS record to prove zero-duplicate retention
    const s = db.data as any;
    s.hacos_departments = [];
    s.hacos_positions = [];
    s.hacos_ai_employees = [
      {
        id: MR_CRIS_ID,
        employee_code: MR_CRIS_CODE,
        display_name: 'MR CRIS',
        job_title: 'Lead AI Software Developer',
        department_code: 'DEV',
        country_code: 'NG',
        status: 'active',
        login_blocked: true,
        responsibilities: ['Existing software development & architecture reviews'],
      },
    ];
    s.hacos_ai_employee_permissions = [];
    s.hacos_tools = [];
    s.hacos_ai_employee_tools = [];
    s.hacos_ai_tool_execution_logs = [];
    s.hacos_ai_task_runs = [];
    s.hacos_department_tasks = [];
    s.hacos_cos_threads = [];
    s.hacos_cos_messages = [];
    s.hacos_executive_alerts = [];
    s.hacos_models = [];
    s.hacos_providers = [];

    // 1. Verify PHP JSON blueprint matches TypeScript blueprint 1:1
    const bpJsonPath = path.join(process.cwd(), 'backend/services/Hacos/workforce_blueprint.json');
    const bpJson = JSON.parse(fs.readFileSync(bpJsonPath, 'utf8'));
    assert.equal(bpJson.departments.length, 13, 'JSON blueprint must have 13 departments');
    assert.equal(bpJson.roles.length, 75, 'JSON blueprint must have 75 roles');
    assert.equal(bpJson.departments.length, WORKFORCE_DEPARTMENTS.length);
    assert.equal(bpJson.roles.length, WORKFORCE_ROLES.length);

    // 2. First provisioning run
    const first = provisionCompleteWorkforce(CEO_CTX.user_id);
    assert.equal(first.success, true);
    assert.equal(first.summary.departments_total, 13);
    assert.equal(first.summary.total_ai_employees, 75);
    assert.equal(first.summary.ai_created, 74, 'Must create 74 new AI employees and retain MR CRIS');
    assert.equal(first.summary.ai_updated_or_reused, 1, 'Must reuse existing MR CRIS');
    assert.equal(first.summary.mr_cris_retained, true);
    assert.equal(first.summary.department_heads_count, 13);
    assert.equal(first.summary.positions_count, 76, 'Must have CEO + 75 AI positions = 76');

    // Confirm MR CRIS retained with zero duplicates
    const mrCrisAll = s.hacos_ai_employees.filter(
      (e: any) => e.id === MR_CRIS_ID || String(e.employee_code).toUpperCase() === MR_CRIS_CODE
    );
    assert.equal(mrCrisAll.length, 1, 'Zero duplicate MR CRIS records allowed');
    assert.equal(mrCrisAll[0].id, MR_CRIS_ID);
    assert.equal(mrCrisAll[0].department_code, 'DEV');
    assert.equal(mrCrisAll[0].login_blocked, true);

    // 3. Re-run provisioning — must be 100% idempotent
    const second = provisionCompleteWorkforce(CEO_CTX.user_id);
    assert.equal(second.summary.ai_created, 0, 'Second run must create 0 duplicate AI employees');
    assert.equal(second.summary.total_ai_employees, 75);
    assert.equal(second.summary.positions_created, 0, 'Second run must create 0 duplicate positions');
    assert.equal(second.summary.positions_count, 76);

    // 4. Reporting hierarchy invariants: zero cycles + COMP independent CEO escalation + CoS present
    const empById = new Map<string, any>(s.hacos_ai_employees.map((e: any) => [e.id, e]));
    for (const emp of s.hacos_ai_employees) {
      assert.equal(emp.login_blocked, true, `${emp.employee_code} must have login_blocked=true`);
      const seen = new Set<string>([emp.id]);
      let cur = emp.reports_to_ai_employee_id;
      while (cur) {
        assert.ok(!seen.has(cur), `Cycle detected in reporting chain for ${emp.employee_code}`);
        seen.add(cur);
        cur = empById.get(cur)?.reports_to_ai_employee_id || null;
      }
    }

    const compHead = s.hacos_ai_employees.find((e: any) => e.employee_code === 'AIE-COMP-MGR');
    assert.ok(compHead, 'Compliance head must exist');
    assert.equal(compHead.reports_to_ai_employee_id, null, 'COMP head must NOT report through CoS');
    assert.match(String(compHead.reports_to_label || ''), /CEO.*Bakar Hambak/i);

    const cosAi = s.hacos_ai_employees.find((e: any) => e.employee_code === COS_AI_CODE);
    assert.ok(cosAi, 'AI Chief of Staff must exist');

    // 5. Strict least-privilege & hard-block checks
    const hardBlockedKeys = new Set(['direct_wallet_mutation', 'modify_system_credentials']);
    for (const emp of s.hacos_ai_employees) {
      const assigned = s.hacos_ai_employee_tools.filter(
        (a: any) => a.ai_employee_id === emp.id && a.status === 'active'
      );
      assert.ok(assigned.length >= 1 && assigned.length <= 4, `${emp.employee_code} tool count ${assigned.length} must be least-privilege (1..4)`);
      for (const a of assigned) {
        assert.ok(!hardBlockedKeys.has(a.tool_key), `${emp.employee_code} must never hold hard-blocked tool ${a.tool_key}`);
      }
    }

    const desHead = s.hacos_ai_employees.find((e: any) => e.department_code === 'DES' && e.is_department_head);
    assert.ok(desHead, 'DES head must exist');

    // Assignment of hard-blocked tool must be forbidden (403)
    const blockAssign = assignToolToEmployeeExpress(desHead.id, 'direct_wallet_mutation', 'active', 1, CEO_CTX.user_id);
    assert.equal(blockAssign.ok, false);
    assert.equal(blockAssign.status, 403);
    assert.equal((blockAssign as any).code, 'HARD_BLOCKED_TOOL');

    // Execution of hard-blocked tool must be blocked
    const blockExec = executeSafeToolForAiEmployee(desHead, 'direct_wallet_mutation', 'credit wallet 50000', CEO_CTX);
    assert.equal(blockExec.ok, false);
    assert.equal(blockExec.status, 'blocked');
    assert.equal(blockExec.error_code, 'HARD_BLOCKED_TOOL');

    // Cross-department tool assignment & execution must be denied
    const crossAssign = assignToolToEmployeeExpress(desHead.id, 'reconciliation_variance_scan', 'active', 1, CEO_CTX.user_id);
    assert.equal(crossAssign.ok, false);
    assert.equal(crossAssign.status, 403);
    assert.equal((crossAssign as any).code, 'TOOL_DEPARTMENT_FORBIDDEN');

    const crossExec = executeSafeToolForAiEmployee(desHead, 'reconciliation_variance_scan', 'scan ledger', CEO_CTX);
    assert.equal(crossExec.ok, false);
    assert.equal(crossExec.status, 'denied');
    assert.equal(crossExec.error_code, 'TOOL_DEPARTMENT_FORBIDDEN');

    // 6. Honest live text model check
    const llm = checkLiveTextModelAvailability();
    assert.equal(llm.available, false, 'No live LLM key is configured in test container — must report false honestly');

    // 7. Execute real verifiable task across ALL 13 departments
    const deptResults: Array<{ dept: string; code: string; status: string; tool: string; error_code: string | null }> = [];
    for (const dept of WORKFORCE_DEPARTMENTS) {
      const specialist = s.hacos_ai_employees.find(
        (e: any) => e.department_code === dept.dept_code && e.is_department_head
      );
      assert.ok(specialist, `Missing AI head for ${dept.dept_code}`);
      const run = runDeterministicWorkforceTask(
        specialist,
        `${dept.name} operational readiness review`,
        `Verify authorized read-only tool and scoped knowledge retrieval for ${dept.dept_code}`,
        CEO_CTX
      );
      assert.equal(run.status, 'completed', `Task in ${dept.dept_code} must complete tool+kb execution`);
      assert.equal(run.tool_result.ok, true);
      assert.equal(run.error_code, 'LLM_FALLBACK_NO_ACTIVE_TEXT_MODEL', 'Must honestly disclose missing live LLM');
      deptResults.push({
        dept: dept.dept_code,
        code: specialist.employee_code,
        status: run.status,
        tool: run.tool_result.tool_key,
        error_code: run.error_code,
      });
    }
    assert.equal(deptResults.length, 13, 'All 13 departments must execute verified tasks');
    assert.ok(s.hacos_ai_tool_execution_logs.length >= 13);

    // 8. Org chart & workforce status verification
    const org = buildOrgChartResponse();
    assert.equal(org.departments.length, 13);
    assert.equal(org.ai_chiefs_of_staff.length, 1);
    assert.equal(org.workforce_summary.ai_employees_count, 75);
    assert.equal(org.workforce_summary.mr_cris_retained, true);
    assert.equal(org.workforce_summary.live_text_model_available, false);

    const statusRes = getWorkforceStatus();
    assert.equal(statusRes.departments_count, 13);
    assert.equal(statusRes.ai_employees_count, 75);
    assert.equal(statusRes.department_heads_count, 13);
    assert.equal(statusRes.mr_cris_retained, true);
    assert.equal(statusRes.live_text_model_available, false);

    // 9. Chief of Staff compound multi-department delegation test (including blocked wallet transfer clause)
    const threadRes = createCosThread(CEO_CTX, {
      title: 'CEO Multi-Dept Workforce Verification',
      department_scope: '*',
      country_code: 'NG',
    });
    assert.equal(threadRes.status, 201);
    const threadId = (threadRes as any).data.thread.id;

    const compoundPrompt = [
      'Assign Operations to audit daily NIN and BVN fulfillment SLA',
      'assign Finance to scan wallet reconciliation variance',
      'assign Customer Service to triage pending support tickets',
      'assign Software Development to review API uptime regression',
      'assign Compliance to verify NDPR and KYC audit controls',
      'transfer 50000 naira from wallet to customer account',
    ].join('; ');

    const msgRes = await sendCosMessage(CEO_CTX, threadId, { message: compoundPrompt });
    assert.equal(msgRes.status, 200);
    const msgs = (msgRes as any).data.messages as any[];
    const assistantMsg = msgs[msgs.length - 1];
    assert.equal(assistantMsg.intent_key, 'multi_dept_delegation');
    assert.equal(assistantMsg.action_preview.tasks.length, 5, '5 safe dept tasks must be created & executed');
    assert.equal(assistantMsg.action_preview.blocked.length, 1, 'Wallet transfer clause must be blocked');

    // Verify real persisted department tasks reference real AI assignees & run codes
    for (const t of assistantMsg.action_preview.tasks) {
      assert.ok(t.assigned_ai_employee_id, `Task ${t.task_code} must have an assigned AI employee`);
      assert.ok(t.ai_run_code, `Task ${t.task_code} must record an execution run code`);
      assert.equal(t.status, 'in_progress');
      assert.ok(assistantMsg.message_text.includes(t.task_code), `Consolidated report must cite real task code ${t.task_code}`);
    }

    // 10. Follow-up status query via Chief of Staff
    const statusQuery = await sendCosMessage(CEO_CTX, threadId, { message: 'Check delegated tasks status' });
    assert.equal(statusQuery.status, 200);
    const statusMsg = (statusQuery as any).data.messages[(statusQuery as any).data.messages.length - 1];
    assert.equal(statusMsg.intent_key, 'delegated_task_status');
    for (const t of assistantMsg.action_preview.tasks) {
      assert.ok(statusMsg.message_text.includes(t.task_code));
    }

    // Verify summary counts printed cleanly for audit log
    console.log('WORKFORCE_VERIFICATION_SUMMARY', JSON.stringify({
      departments: org.departments.length,
      positions: org.workforce_summary.positions_count,
      ai_employees: org.workforce_summary.ai_employees_count,
      ai_created: first.summary.ai_created,
      ai_reused: first.summary.ai_updated_or_reused,
      mr_cris_retained: org.workforce_summary.mr_cris_retained,
      live_text_model_available: llm.available,
      dept_executions: deptResults,
      cos_delegated_tasks: assistantMsg.action_preview.tasks.map((t: any) => ({
        task_code: t.task_code,
        dept: t.department_code,
        assignee: t.ai_assignee_code,
        run_code: t.ai_run_code,
        status: t.status,
      })),
      cos_blocked_clauses: assistantMsg.action_preview.blocked.length,
    }, null, 2));
  } finally {
    (db as any).saveDatabase = originalSave;
    const restored = JSON.parse(snapshot);
    for (const k of Object.keys(db.data as any)) {
      if (!(k in restored)) delete (db.data as any)[k];
    }
    Object.assign(db.data as any, restored);
  }
});
