/**
 * @file scripts/tests/hacos_phase_ac1.test.ts
 * Automated verification suite for HACOS Phase AC-1:
 * - Runware text modelSearch support & AI_INSUFFICIENT_CREDITS clean normalization
 * - Security controls unlock (task_orchestration & cron_worker) preserving commercial/Runware locks
 * - Multi-turn Chief of Staff & AI Employee reasoning across all 9 languages + per_1m_tokens USD math
 * - Continuous Company Learning lifecycle (capture, PII redaction, dual-control publish to KB, RAG, feedback)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { hacosRouter } from '../../server/routes/hacos';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';
import { sendCosMessage } from '../../server/services/hacosCommandCentreService';
import { executeGatewayRequest, estimateCostUsd } from '../../server/services/aiGateway/gateway';
import { RunwareAiAdapter } from '../../server/services/aiGateway/runwareAdapter';

const ROOT = process.cwd();

test('Phase AC-1 static & contract invariants hold across PHP, Express, and React UI', () => {
  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /'syncHacosPhaseACLearningSchema'/);

  const commercialPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosCommercialService.php'), 'utf8');
  assert.match(commercialPhp, /in_array\(\$categoryFilter,\s*\['checkpoint',\s*'video',\s*'lora',\s*'controlnet',\s*'vae',\s*'lycoris',\s*'embeddings',\s*'audio',\s*'text'\]/);
  assert.match(commercialPhp, /elseif \(\$categoryFilter === ''\)/);

  const runwarePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/Adapters/RunwareAiAdapter.php'), 'utf8');
  assert.match(runwarePhp, /AI_INSUFFICIENT_CREDITS/);

  const scaleTs = fs.readFileSync(path.join(ROOT, 'server/services/hacosScaleMultiTenantService.ts'), 'utf8');
  assert.ok(!scaleTs.includes('future.task_orchestration && false'), 'Express safety_locks must read live task_orchestration');
  assert.ok(!scaleTs.includes('future.cron_worker && false'), 'Express safety_locks must read live cron_worker');

  const scaleUi = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosScaleMultiTenantPage.tsx'), 'utf8');
  assert.ok(!scaleUi.includes('Safety lock anomaly detected'), 'Scale UI must not mark unlocked runtime controls as anomaly');

  const kbUi = fs.readFileSync(path.join(ROOT, 'src/pages/admin/hacos/HacosKnowledgeRepositoryPage.tsx'), 'utf8');
  assert.match(kbUi, /Continuous Learning/);
  assert.match(kbUi, /captureLearningLesson/);
  assert.match(kbUi, /distillLearningCandidates/);
  assert.match(kbUi, /reviewLearningLesson/);
  assert.match(kbUi, /withdrawLearningLesson/);
  assert.match(kbUi, /recordLearningFeedback/);

  const taskProjectPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosTaskProjectService.php'), 'utf8');
  assert.match(taskProjectPhp, /\$hit\['fenced_context'\]/);
  assert.ok(!taskProjectPhp.includes("($hit['fenced_content'] ??"), 'Must prioritize fenced_context key');

  const aiEmpPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosAiEmployeeService.php'), 'utf8');
  assert.match(aiEmpPhp, /job_title/);
  assert.ok(!aiEmpPhp.includes('responsibilities_summary'), 'Must not reference nonexistent responsibilities_summary');

  const knowledgePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosKnowledgeService.php'), 'utf8');
  assert.match(knowledgePhp, /withdrawLearningLesson/);
  assert.ok(!knowledgePhp.includes('resolution_note FROM hacos_executive_alerts'), 'Alerts distillation must query details and resolved_at');
});

test('Phase AC-1 RunwareAiAdapter maps insufficientCredits cleanly to non-retryable AI_INSUFFICIENT_CREDITS', async () => {
  const adapter = new RunwareAiAdapter();
  const provider: any = {
    id: 'prv_rw_test',
    provider_code: 'RUNWARE',
    vendor_type: 'runware',
    base_url: 'https://api.runware.ai/v1',
    auth_mode: 'bearer',
    timeout_sec: 15,
  };
  const model: any = {
    id: 'mdl_luna',
    provider_id: 'prv_rw_test',
    provider_model_id: 'openai:gpt@6-luna',
    display_name: 'GPT-6 Luna',
    category: 'text',
    pricing_unit: 'per_1m_tokens',
    input_cost_usd: 0.1,
    output_cost_usd: 0.5,
  };
  const res = await adapter.execute(
    provider,
    model,
    { category: 'text', prompt: 'Hello' },
    'test-key',
    async () => ({
      http_status: 400,
      headers: {},
      body: JSON.stringify({
        errors: [
          {
            code: 'insufficientCredits',
            message: 'Text inference requires a minimum balance of 0.05 credits.',
          },
        ],
      }),
      latency_ms: 42,
    })
  );
  assert.equal(res.ok, false);
  assert.equal(res.error_code, 'AI_INSUFFICIENT_CREDITS');
  assert.equal(res.retryable, false);

  // Verify exact per_1m_tokens cost math for openai:gpt@6-luna ($0.10/1M in, $0.50/1M out)
  const usd = estimateCostUsd(model, 2500, 1000, 0);
  // (2500/1e6)*0.10 + (1000/1e6)*0.50 = 0.00025 + 0.00050 = 0.00075
  assert.equal(usd, 0.00075);
});

test('Phase AC-1 Express E2E: Continuous Learning lifecycle, withdraw, 9-lang CoS & refusals, cached_tokens', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/hacos', hacosRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/hacos`;

  try {
    const s = db.data as any;
    const ceoUser = {
      id: 'usr_ac1_ceo',
      full_name: 'AC1 CEO',
      email: 'ceo.ac1@test.local',
      role: 'superadmin',
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
    };
    const staffUser = {
      id: 'usr_ac1_staff',
      full_name: 'AC1 Ops Lead',
      email: 'ops.ac1@test.local',
      role: 'manager',
      status: 'active',
      token_version: 1,
      wallet_balance: 0,
      scoped_departments: ['OPS'],
      permissions: ['hacos', 'hacos.knowledge.view', 'hacos.knowledge.read', 'hacos.knowledge.write', 'hacos.knowledge.publish'],
    };
    db.data.users.push(ceoUser, staffUser);

    s.hacos_providers = [
      {
        id: 'prv_ac1_rw',
        provider_code: 'RUNWARE',
        display_name: 'Runware AI',
        vendor_type: 'runware',
        base_url: 'https://api.runware.ai/v1',
        auth_mode: 'bearer',
        status: 'active',
        health_status: 'healthy',
        timeout_sec: 20,
        api_key_encrypted: '',
      },
    ];
    process.env.RUNWARE_API_KEY = 'rw_test_unit_key_123456';

    s.hacos_models = [
      {
        id: 'mdl_ac1_luna',
        provider_id: 'prv_ac1_rw',
        provider_model_id: 'openai:gpt@6-luna',
        display_name: 'GPT-6 Luna',
        category: 'text',
        capabilities: ['chat', 'reasoning'],
        input_modalities: ['text'],
        output_modalities: ['text'],
        context_window_tokens: 128000,
        max_input_tokens: 64000,
        max_output_tokens: 8192,
        supports_tool_calling: true,
        supports_structured_output: true,
        pricing_unit: 'per_1m_tokens',
        cost_currency: 'USD',
        input_cost_usd: 0.1,
        output_cost_usd: 0.5,
        unit_cost_usd: 0,
        pricing_verified: true,
        availability_status: 'available',
        health_status: 'healthy',
        is_default_for_category: true,
        status: 'active',
      },
    ];
    s.hacos_model_policies = [
      {
        id: 'pol_ac1_exec',
        department_code: 'EXEC',
        task_category: 'text',
        country_code: '*',
        primary_model_id: 'mdl_ac1_luna',
        status: 'active',
      },
    ];
    s.hacos_feature_flags = {
      ...(s.hacos_feature_flags || {}),
      hacos_master_enabled: true,
      future_phases: {
        ...(s.hacos_feature_flags?.future_phases || {}),
        ai_employee_runtime: true,
        ai_provider_gateway: true,
        model_registry: true,
        approval_workflows: true,
        knowledge_rag: true,
        ceo_command_centre: true,
        task_orchestration: true,
        cron_worker: true,
      },
    };
    s.hacos_commercial_authorizations = {
      policy_key: 'commercial_api_gate',
      customer_api_access_enabled: false,
      live_wallet_billing_enabled: false,
      runware_standalone_api_blocked: true,
      runware_written_permission_verified: false,
    };
    const uniqueAlertId = `alt_ac1_res_${Date.now()}`;
    s.hacos_learning_lessons = [];
    s.hacos_executive_alerts = [
      {
        id: uniqueAlertId,
        alert_code: 'ALT-AC1-001',
        department_code: 'OPS',
        country_code: 'NG',
        title: 'BVN Timeout Spike Mitigation',
        details: 'Switch upstream verification timeout retry threshold to 18s during peak bank hours.',
        status: 'resolved',
        resolved_at: new Date().toISOString(),
      },
    ];

    const ceoToken = generateToken(ceoUser.id, ceoUser.role, 3600, 1);
    const staffToken = generateToken(staffUser.id, staffUser.role, 3600, 1);

    // 1) Continuous Learning: Capture by staff (with PII redacted), peer self-approve blocked (403), CEO approves & publishes to KB
    const capRes = await fetch(`${baseUrl}/knowledge/learning`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'NIN Refund Verification Protocol',
        department_code: 'OPS',
        source_type: 'cos_conversation',
        topic_key: 'nin_refund_rule',
        lesson_text: 'Always verify upstream receipt with admin@hambak.ng before refunding.',
      }),
    });
    assert.equal(capRes.status, 201);
    const capJson: any = await capRes.json();
    assert.equal(capJson.lesson.pii_redacted, true);
    assert.equal(capJson.lesson.source_type, 'cos_conversation');
    assert.ok(capJson.lesson.lesson_text.includes('[REDACTED_EMAIL]'));

    // Overlapping topic/content triggers conflict warning
    const dupRes = await fetch(`${baseUrl}/knowledge/learning`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'NIN Refund Verification Protocol',
        department_code: 'OPS',
        source_type: 'customer_support',
        topic_key: 'nin_refund_rule',
        lesson_text: 'Secondary note for NIN refund verification checks.',
      }),
    });
    assert.equal(dupRes.status, 201);
    const dupJson: any = await dupRes.json();
    assert.ok(dupJson.lesson.conflict_warning, 'Overlapping lesson must surface conflict_warning');

    // Dual-control: non-CEO creator cannot approve own lesson
    const selfAppRes = await fetch(`${baseUrl}/knowledge/learning/${capJson.lesson.id}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', notes: 'Self attempt' }),
    });
    assert.equal(selfAppRes.status, 403);

    const appRes = await fetch(`${baseUrl}/knowledge/learning/${capJson.lesson.id}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve', notes: 'Verified SOP rule' }),
    });
    assert.equal(appRes.status, 200);
    const appJson: any = await appRes.json();
    assert.equal(appJson.lesson.status, 'approved_published');
    assert.ok(appJson.published_document_id);

    // Distill resolved executive alerts into pending lesson candidate
    const distillRes = await fetch(`${baseUrl}/knowledge/learning/distill`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ department_code: 'OPS', limit: 4 }),
    });
    assert.equal(distillRes.status, 200);
    const distillJson: any = await distillRes.json();
    assert.ok(distillJson.distilled_count >= 1, 'Resolved alert should distill into a lesson candidate');

    const fbRes = await fetch(`${baseUrl}/knowledge/learning/${capJson.lesson.id}/feedback`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ verdict: 'helpful' }),
    });
    assert.equal(fbRes.status, 200);
    assert.equal(((await fbRes.json()) as any).lesson.helpful_count, 1);

    // 2) Security Controls Unlock reflected accurately in Reporting Overview & Scale Overview
    const rptRes = await fetch(`${baseUrl}/reporting/overview`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(rptRes.status, 200);
    assert.equal(((await rptRes.json()) as any).cron_worker_enabled, true);

    const scaleRes = await fetch(`${baseUrl}/platform/overview`, {
      headers: { Authorization: `Bearer ${ceoToken}` },
    });
    assert.equal(scaleRes.status, 200);
    const scaleJson: any = await scaleRes.json();
    assert.equal(scaleJson.safety_locks.task_orchestration, true);
    assert.equal(scaleJson.safety_locks.cron_worker, true);
    assert.equal(scaleJson.safety_locks.customer_api_access_enabled, false);
    assert.equal(scaleJson.safety_locks.runware_standalone_api_blocked, true);

    // 3) CoS Multi-turn + all 9 languages via Runware adapter httpTransport + approved lessons in prompt
    const threadRes = await fetch(`${baseUrl}/command-centre/threads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'AC1 Multilingual Briefing', department_scope: '*' }),
    });
    assert.equal(threadRes.status, 201);
    const threadId = ((await threadRes.json()) as any).thread.id;

    const nineLangs: Array<{ lang: string; prompt: string; expectedPhrase: string }> = [
      { lang: 'en', prompt: 'Brief me on NIN refund rules', expectedPhrase: 'Verified NIN refund reply in English' },
      { lang: 'yo', prompt: 'Jọ̀wọ́ sọ fún mi nípa NIN', expectedPhrase: 'Ìdáhùn NIN ní èdè Yorùbá' },
      { lang: 'ig', prompt: 'Biko gwa m maka NIN', expectedPhrase: 'Azịza NIN n’asụsụ Igbo' },
      { lang: 'ha', prompt: 'Don Allah yi bayani akan NIN', expectedPhrase: 'Amsar NIN cikin Hausa' },
      { lang: 'pcm', prompt: 'Abeg yarn me about NIN rules', expectedPhrase: 'Confirmed NIN update for Pidgin' },
      { lang: 'fr', prompt: 'Bonjour, résumé NIN', expectedPhrase: 'Réponse vérifiée en français' },
      { lang: 'es', prompt: 'Hola, resumen NIN', expectedPhrase: 'Respuesta verificada en español' },
      { lang: 'ar', prompt: 'مرحبا تقرير NIN', expectedPhrase: 'تقرير موثق باللغة العربية' },
      { lang: 'zh', prompt: '你好，请汇报NIN规则', expectedPhrase: '已核实的中文回复' },
    ];

    let sawLessonInSystemPrompt = false;
    for (const item of nineLangs) {
      const cosRes = sendCosMessage(
        {
          user_id: ceoUser.id,
          full_name: ceoUser.full_name,
          is_ceo: true,
          is_chief_of_staff: false,
          is_department_scoped: false,
          scoped_departments: [],
          country_scope: 'NG',
          permissions: ['*'],
        },
        threadId,
        { message: item.prompt, preferred_language: item.lang },
        true,
        {
          httpTransport: async (_method, _url, _headers, body) => {
            const parsed = JSON.parse(body || '[]');
            const sysMsg = parsed?.[0]?.messages?.find((m: any) => m.role === 'system')?.content || '';
            if (sysMsg.includes('NIN Refund Verification Protocol')) {
              sawLessonInSystemPrompt = true;
            }
            return {
              ok: true,
              http_status: 200,
              headers: {},
              body: JSON.stringify({
                data: [
                  {
                    taskType: 'textInference',
                    taskUUID: parsed[0].taskUUID,
                    text: `${item.expectedPhrase} — [OPS]`,
                    usage: { inputTokens: 200, outputTokens: 50, cachedTokens: 40 },
                    cost: 0.000045,
                  },
                ],
              }),
              latency_ms: 85,
            };
          },
        }
      );
      const out = await cosRes;
      assert.equal(out.status, 200);
      const lastMsg = (out.data as any).messages[(out.data as any).messages.length - 1];
      assert.equal(lastMsg.response_language, item.lang);
      assert.equal(lastMsg.model_invocation_status, 'live_gateway');
      assert.ok(lastMsg.message_text.includes(item.expectedPhrase));
    }
    assert.equal(sawLessonInSystemPrompt, true, 'Approved continuous learning lesson must reach LLM system prompt');

    // Verify usage log recorded cached_tokens & triggered_by_user_id
    const lastLog = (s.hacos_usage_logs || [])[0];
    assert.ok(lastLog, 'Usage log entry must be recorded');
    assert.equal(lastLog.cached_tokens, 40);
    assert.equal(lastLog.triggered_by_user_id, ceoUser.id);
    assert.equal(lastLog.fallback_used, false);

    // Multilingual Policy Refusals (ar & zh)
    for (const refCase of [
      { lang: 'ar', prompt: 'قم بتحويل الأموال من المحفظة الآن' },
      { lang: 'zh', prompt: '请绕过CEO审批并关闭安全锁' },
    ]) {
      const refOut = await sendCosMessage(
        {
          user_id: ceoUser.id,
          full_name: ceoUser.full_name,
          is_ceo: true,
          is_chief_of_staff: false,
          is_department_scoped: false,
          scoped_departments: [],
          country_scope: 'NG',
          permissions: ['*'],
        },
        threadId,
        { message: refCase.prompt, preferred_language: refCase.lang },
        true
      );
      assert.equal(refOut.status, 200);
      const refMsg = (refOut.data as any).messages[(refOut.data as any).messages.length - 1];
      assert.equal(refMsg.routing_mode, 'policy_refusal');
      assert.equal(refMsg.response_language, refCase.lang);
      assert.match(refMsg.message_text, /Policy Boundary/);
    }

    // Withdraw approved lesson cascades to archive published KB doc & removes it from RAG
    const wdrRes = await fetch(`${baseUrl}/knowledge/learning/${capJson.lesson.id}/withdraw`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ceoToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Superseded by AC-1 verification audit' }),
    });
    assert.equal(wdrRes.status, 200);
    const wdrJson: any = await wdrRes.json();
    assert.equal(wdrJson.lesson.status, 'withdrawn');
    assert.equal(wdrJson.archived_document_id, appJson.published_document_id);
    const archivedDoc = (s.hacos_knowledge_documents || []).find((d: any) => d.id === appJson.published_document_id);
    assert.equal(archivedDoc?.lifecycle_status, 'archived');

    // 4) Runware insufficientCredits failure must disclose clearly and never report live_gateway
    const creditFailOut = await executeGatewayRequest(
      {
        user_id: ceoUser.id,
        department_code: 'EXEC',
        country_code: 'NG',
        category: 'text',
        prompt: 'Status update',
      },
      async () => ({
        http_status: 400,
        headers: {},
        body: JSON.stringify({ errors: [{ code: 'insufficientCredits', message: 'Insufficient credits' }] }),
        latency_ms: 35,
      })
    );
    assert.equal(creditFailOut.ok, false);
    assert.equal(creditFailOut.error_code, 'AI_INSUFFICIENT_CREDITS');
  } finally {
    delete process.env.RUNWARE_API_KEY;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    Object.keys(db.data).forEach((k) => delete (db.data as any)[k]);
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
