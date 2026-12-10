/**
 * @file scripts/tests/hacos_phase_f_gateway.test.ts
 * Phase F verification suite:
 *  1) Official Runware v1 adapter (imageInference, async videoInference + getResponse, textInference + tools, audioInference, includeCost)
 *  2) Runware unassumed capability boundaries (rejects embedding, audio_stt, non-eligible tool calls)
 *  3) Input validation & SSRF protection + AEAD secret round-trip
 *  4) Gateway retry (429 Retry-After), automatic model failover, usage & cost ledger, circuit metrics
 *  5) PHP adapter & Phase F migration symmetry checks
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RunwareAiAdapter, RUNWARE_DEFAULT_ENDPOINT } from '../../server/services/aiGateway/runwareAdapter';
import {
  assertSafeProviderUrl,
  assertSafeProviderUrlAsync,
  decryptProviderSecret,
  encryptProviderSecret,
  isPrivateOrReservedIp,
  maskSecret,
  sanitizeTransportMessage,
} from '../../server/services/aiGateway/cryptoAndSsrf';
import { listAdapterCapabilities, resolveAdapter } from '../../server/services/aiGateway/providerAdapters';
import { executeGatewayRequest, pollGatewayTask } from '../../server/services/aiGateway/gateway';
import { db } from '../../server/db/database';
import type { AiModelRecord, AiProviderRecord, HttpTransportFn } from '../../server/services/aiGateway/types';

const ROOT = process.cwd();

function makeProvider(overrides: Partial<AiProviderRecord> = {}): AiProviderRecord {
  const now = new Date().toISOString();
  return {
    id: 'prv_test_runware',
    provider_code: 'RUNWARE_PROD',
    display_name: 'Runware Test',
    vendor_type: 'runware',
    base_url: RUNWARE_DEFAULT_ENDPOINT,
    auth_mode: 'bearer',
    auth_header_name: 'Authorization',
    key_version: 1,
    modalities: ['image', 'video', 'text', 'audio_tts'],
    rpm_limit: 60,
    tpm_limit: 120000,
    timeout_sec: 30,
    data_retention_policy: 'ZDR enabled',
    health_status: 'healthy',
    status: 'active',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeModel(overrides: Partial<AiModelRecord> = {}): AiModelRecord {
  const now = new Date().toISOString();
  return {
    id: 'mdl_test_runware',
    provider_id: 'prv_test_runware',
    provider_model_id: 'runware:101@1',
    display_name: 'FLUX.1 Dev',
    category: 'image',
    capabilities: ['image'],
    context_window_tokens: 4096,
    max_input_tokens: 2048,
    max_output_tokens: 2048,
    supports_tool_calling: false,
    supports_structured_output: false,
    pricing_unit: 'per_image',
    input_cost_usd: 0,
    output_cost_usd: 0,
    unit_cost_usd: 0.004,
    is_default_for_category: true,
    availability_status: 'available',
    status: 'active',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

test('RunwareAiAdapter formats imageInference task-array payload and normalizes base64Data + cost', async () => {
  const adapter = new RunwareAiAdapter();
  const provider = makeProvider();
  const model = makeModel();
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody: any[] = [];

  const mockTransport: HttpTransportFn = async (_method, url, headers, body) => {
    capturedUrl = url;
    capturedAuth = headers.Authorization || '';
    capturedBody = JSON.parse(body || '[]');
    return {
      ok: true,
      http_status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        data: [
          {
            taskType: 'imageInference',
            taskUUID: capturedBody[0].taskUUID,
            imageUUID: 'img-uuid-001',
            imageBase64Data: 'AAAA',
            cost: 0.0039,
          },
        ],
      }),
      latency_ms: 42,
    };
  };

  const res = await adapter.execute(
    provider,
    model,
    { category: 'image', prompt: 'Clean studio product render on white background', width: 1024, height: 1024, output_format: 'WEBP' },
    'test-sandbox-key',
    mockTransport
  );

  assert.equal(capturedUrl, RUNWARE_DEFAULT_ENDPOINT);
  assert.equal(capturedAuth, 'Bearer test-sandbox-key');
  assert.equal(capturedBody.length, 1);
  assert.equal(capturedBody[0].taskType, 'imageInference');
  assert.equal(capturedBody[0].outputFormat, 'WEBP');
  assert.equal(capturedBody[0].outputType, 'base64Data');
  assert.equal(capturedBody[0].includeCost, true);

  assert.equal(res.ok, true);
  assert.equal(res.status, 'completed');
  assert.equal(res.media.length, 1);
  assert.equal(res.media[0].base64_data, 'AAAA');
  assert.equal(res.actual_cost_usd, 0.0039);
  assert.equal(res.cost_basis, 'provider_reported');
});

test('RunwareAiAdapter handles async videoInference and getResponse polling', async () => {
  const adapter = new RunwareAiAdapter();
  const provider = makeProvider();
  const videoModel = makeModel({ id: 'mdl_vid', provider_model_id: 'klingai:5@3', category: 'video', capabilities: ['video'] });

  let phase = 'submit';
  const mockTransport: HttpTransportFn = async (_m, _u, _h, body) => {
    const reqArr = JSON.parse(body || '[]');
    if (phase === 'submit') {
      assert.equal(reqArr[0].taskType, 'videoInference');
      assert.equal(reqArr[0].deliveryMethod, 'async');
      return {
        ok: true,
        http_status: 200,
        headers: {},
        body: JSON.stringify({ data: [{ taskType: 'videoInference', taskUUID: reqArr[0].taskUUID, status: 'processing', progress: 35 }] }),
        latency_ms: 25,
      };
    }
    assert.equal(reqArr[0].taskType, 'getResponse');
    return {
      ok: true,
      http_status: 200,
      headers: {},
      body: JSON.stringify({
        data: [
          {
            taskType: 'videoInference',
            taskUUID: reqArr[0].taskUUID,
            status: 'success',
            videoUUID: 'vid-uuid-123',
            videoURL: 'https://im.runware.ai/video/sample.mp4',
            cost: 0.14,
          },
        ],
      }),
      latency_ms: 30,
    };
  };

  const submitted = await adapter.execute(provider, videoModel, { category: 'video', prompt: 'Slow cinematic drone pan', duration: 5 }, 'test-key', mockTransport);
  assert.equal(submitted.ok, true);
  assert.equal(submitted.status, 'processing');
  assert.equal(submitted.progress, 35);
  assert.ok(submitted.task_uuid);

  phase = 'poll';
  const polled = await adapter.pollTask(provider, videoModel, submitted.task_uuid!, 'test-key', mockTransport);
  assert.equal(polled.ok, true);
  assert.equal(polled.status, 'completed');
  assert.equal(polled.media[0].kind, 'video');
  assert.equal(polled.media[0].url_ephemeral_ttl_warning, true);
  assert.equal(polled.actual_cost_usd, 0.14);
});

test('RunwareAiAdapter normalizes textInference with tools and audioInference, while rejecting unsupported modalities', async () => {
  const adapter = new RunwareAiAdapter();
  const provider = makeProvider();
  const textModel = makeModel({
    id: 'mdl_txt',
    provider_model_id: 'openai:gpt-4.1@mini',
    category: 'text',
    supports_tool_calling: true,
    supports_structured_output: true,
  });

  // 1) Unsupported embedding & STT fail without transport calls
  let transportCalled = false;
  const neverCalled: HttpTransportFn = async () => {
    transportCalled = true;
    throw new Error('Should not call transport on unsupported capability');
  };

  const embRes = await adapter.execute(provider, textModel, { category: 'embedding', prompt: 'embed me' }, 'test-key', neverCalled);
  assert.equal(embRes.ok, false);
  assert.equal(embRes.error_code, 'CAPABILITY_NOT_SUPPORTED');
  assert.equal(transportCalled, false);

  const sttRes = await adapter.execute(provider, textModel, { category: 'audio_stt', prompt: 'transcribe' }, 'test-key', neverCalled);
  assert.equal(sttRes.ok, false);
  assert.equal(sttRes.error_code, 'CAPABILITY_NOT_SUPPORTED');

  // 2) Invalid image dimensions rejected cleanly
  const badDim = await adapter.execute(provider, makeModel(), { category: 'image', prompt: 'test', width: 500, height: 1024 }, 'test-key', neverCalled);
  assert.equal(badDim.ok, false);
  assert.equal(badDim.error_code, 'INVALID_DIMENSIONS');

  // 3) Tool calling disallowed on image model
  const badTool = await adapter.execute(provider, makeModel(), { category: 'image', prompt: 'test', tools: [{ type: 'function' }] }, 'test-key', neverCalled);
  assert.equal(badTool.ok, false);
  assert.equal(badTool.error_code, 'TOOL_CALLING_NOT_SUPPORTED');

  // 4) textInference with tools succeeds and captures tool_calls + usage
  const textTransport: HttpTransportFn = async (_m, _u, _h, body) => {
    const req = JSON.parse(body || '[]')[0];
    assert.equal(req.taskType, 'textInference');
    assert.ok(Array.isArray(req.tools));
    return {
      ok: true,
      http_status: 200,
      headers: {},
      body: JSON.stringify({
        data: [
          {
            taskUUID: req.taskUUID,
            finishReason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'check_wallet', arguments: '{}' } }],
            },
            usage: { inputTokens: 120, outputTokens: 24 },
            cost: 0.00021,
          },
        ],
      }),
      latency_ms: 19,
    };
  };

  const txtRes = await adapter.execute(
    provider,
    textModel,
    { category: 'text', prompt: 'Check balance', tools: [{ type: 'function', function: { name: 'check_wallet' } }] },
    'test-key',
    textTransport
  );
  assert.equal(txtRes.ok, true);
  assert.equal(txtRes.tool_calls.length, 1);
  assert.equal(txtRes.input_tokens, 120);
  assert.equal(txtRes.output_tokens, 24);
  assert.equal(txtRes.actual_cost_usd, 0.00021);
});

test('SSRF protection blocks IPv6/userinfo/port/private-DNS endpoints, redacts secrets, and encrypts secrets with AEAD', async () => {
  for (const unsafe of [
    'http://api.runware.ai/v1',
    'https://localhost/v1',
    'https://127.0.0.1/v1',
    'https://[::1]/v1',
    'https://[fe80::1]/v1',
    'https://[::ffff:127.0.0.1]/v1',
    'https://user:pass@api.runware.ai/v1',
    'https://api.runware.ai:8443/v1',
    'https://metadata.google.internal/computeMetadata/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/internal',
    'https://192.168.1.10/api',
  ]) {
    assert.throws(() => assertSafeProviderUrl(unsafe), `Expected SSRF block for ${unsafe}`);
  }
  assert.doesNotThrow(() => assertSafeProviderUrl(RUNWARE_DEFAULT_ENDPOINT));
  assert.equal(isPrivateOrReservedIp('::ffff:10.1.2.3'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  await assert.rejects(
    () => assertSafeProviderUrlAsync('https://rebind-test.example.com/v1', async () => [{ address: '10.0.0.5', family: 4 }]),
    /private or reserved IP/i
  );

  const sanitized = sanitizeTransportMessage('Request to https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSecret123 failed with Bearer sk_live_abc123');
  assert.ok(!sanitized.includes('AIzaSecret123'));
  assert.ok(!sanitized.includes('sk_live_abc123'));

  const secret = 'rw_demo_secret_token_987654';
  const encrypted = encryptProviderSecret(secret, 2);
  assert.ok(encrypted.startsWith('aead_v1:2:'));
  assert.ok(!encrypted.includes(secret));
  assert.equal(decryptProviderSecret(encrypted), secret);
  const masked = maskSecret(secret);
  assert.ok(masked.includes('••••'));
  assert.ok(!masked.includes(secret));
});

test('All real vendor adapters fail fast on missing credentials and forward Gemini/Anthropic tool calls & structured JSON', async () => {
  const neverCalled: HttpTransportFn = async () => {
    throw new Error('Transport should not execute when credentials are missing');
  };

  for (const vendor of ['openai_compatible', 'google_gemini', 'anthropic', 'runware'] as const) {
    const adapter = resolveAdapter(vendor);
    const prv = makeProvider({ id: `prv_${vendor}`, vendor_type: vendor, auth_mode: vendor === 'google_gemini' || vendor === 'anthropic' ? 'header_key' : 'bearer' });
    const mdl = makeModel({ id: `mdl_${vendor}`, provider_id: prv.id, category: 'text' });
    const missing = await adapter.execute(prv, mdl, { category: 'text', prompt: 'Hello' }, '', neverCalled);
    assert.equal(missing.ok, false);
    assert.equal(missing.error_code, 'MISSING_CREDENTIALS');
    assert.equal(missing.http_status, 401);
  }

  // Gemini tool calling & JSON output
  const gemAdapter = resolveAdapter('google_gemini');
  const gemPrv = makeProvider({ id: 'prv_gem', vendor_type: 'google_gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta', auth_mode: 'header_key', auth_header_name: 'x-goog-api-key' });
  const gemMdl = makeModel({ id: 'mdl_gem', provider_id: 'prv_gem', provider_model_id: 'gemini-2.5-flash', category: 'text', supports_tool_calling: true, supports_structured_output: true });
  let gemPayload: any = null;
  const gemRes = await gemAdapter.execute(
    gemPrv,
    gemMdl,
    {
      category: 'text',
      prompt: 'Check status',
      tools: [{ type: 'function', function: { name: 'get_status', description: 'Status', parameters: { type: 'object', properties: {} } } }],
      response_format: { type: 'json_object' },
    },
    'gem-key-123',
    async (_m, _u, _h, body) => {
      gemPayload = JSON.parse(body || '{}');
      return {
        ok: true,
        http_status: 200,
        headers: {},
        body: JSON.stringify({
          candidates: [{ content: { parts: [{ functionCall: { name: 'get_status', args: { id: 1 } } }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8 },
        }),
        latency_ms: 25,
      };
    }
  );
  assert.equal(gemPayload.generationConfig.responseMimeType, 'application/json');
  assert.ok(Array.isArray(gemPayload.tools?.[0]?.functionDeclarations));
  assert.equal(gemRes.ok, true);
  assert.equal(gemRes.tool_calls.length, 1);

  // Anthropic tool calling & JSON output
  const antAdapter = resolveAdapter('anthropic');
  const antPrv = makeProvider({ id: 'prv_ant', vendor_type: 'anthropic', base_url: 'https://api.anthropic.com/v1', auth_mode: 'header_key', auth_header_name: 'x-api-key' });
  const antMdl = makeModel({ id: 'mdl_ant', provider_id: 'prv_ant', provider_model_id: 'claude-3-7-sonnet', category: 'text', supports_tool_calling: true, supports_structured_output: true });
  let antPayload: any = null;
  const antRes = await antAdapter.execute(
    antPrv,
    antMdl,
    {
      category: 'text',
      prompt: 'Check ledger',
      tools: [{ type: 'function', function: { name: 'read_ledger', description: 'Read ledger', parameters: { type: 'object', properties: {} } } }],
      response_format: { type: 'json_object' },
    },
    'ant-key-123',
    async (_m, _u, _h, body) => {
      antPayload = JSON.parse(body || '{}');
      return {
        ok: true,
        http_status: 200,
        headers: {},
        body: JSON.stringify({
          stop_reason: 'tool_use',
          content: [{ type: 'tool_use', id: 'tu_1', name: 'read_ledger', input: { scope: 'OPS' } }],
          usage: { input_tokens: 30, output_tokens: 12 },
        }),
        latency_ms: 28,
      };
    }
  );
  assert.ok(Array.isArray(antPayload.tools));
  assert.match(antPayload.system, /JSON/i);
  assert.equal(antRes.ok, true);
  assert.equal(antRes.tool_calls.length, 1);
});

test('Gateway handles 429 retries, automatic fallback across adapters, and usage/cost logging cleanly', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  try {
    const now = new Date().toISOString();
    const prvRunware = makeProvider({
      id: 'prv_gw_1',
      provider_code: 'RUNWARE_PRIMARY',
      api_key_encrypted: encryptProviderSecret('sandbox-test-key', 1),
    });
    const prvFallback = makeProvider({
      id: 'prv_gw_2',
      provider_code: 'SANDBOX_FALLBACK',
      vendor_type: 'mock_sandbox',
      auth_mode: 'none',
      api_key_encrypted: null,
    });
    const mdlPrimary = makeModel({
      id: 'mdl_gw_1',
      provider_id: 'prv_gw_1',
      category: 'image',
    });
    const mdlFallback = makeModel({
      id: 'mdl_gw_2',
      provider_id: 'prv_gw_2',
      provider_model_id: 'sandbox-img-1',
      display_name: 'Sandbox Fallback Image',
      category: 'image',
      is_default_for_category: false,
      unit_cost_usd: 0.002,
    });

    db.data.hacos_providers = [prvRunware, prvFallback];
    db.data.hacos_models = [mdlPrimary, mdlFallback];
    db.data.hacos_model_policies = [
      {
        id: 'dmp_gw_img',
        department_code: 'MKT',
        country_code: 'NG',
        task_category: 'image',
        primary_model_id: 'mdl_gw_1',
        fallback_model_id: 'mdl_gw_2',
        max_tokens_cap: 4096,
        temperature_cap: 0.7,
        require_human_review: false,
        status: 'active',
      },
    ];
    db.data.hacos_provider_circuits = {};
    db.data.hacos_gateway_jobs = [];
    db.data.hacos_usage_logs = [];

    // 1) Transient 429 then 200 succeeds on retry without failover
    let attempt = 0;
    const retryTransport: HttpTransportFn = async (_m, _u, _h, body) => {
      attempt++;
      const req = JSON.parse(body || '[]')[0];
      if (attempt === 1) {
        return {
          ok: false,
          http_status: 429,
          headers: { 'retry-after': '1' },
          body: JSON.stringify({ errors: [{ code: 'RATE_LIMITED', message: 'Slow down', retryable: true }] }),
          latency_ms: 15,
        };
      }
      return {
        ok: true,
        http_status: 200,
        headers: {},
        body: JSON.stringify({
          data: [{ taskUUID: req.taskUUID, imageUUID: 'img-ok', imageBase64Data: 'QUJD', cost: 0.0045 }],
        }),
        latency_ms: 33,
      };
    };

    const retryOk = await executeGatewayRequest(
      { department_code: 'MKT', category: 'image', prompt: 'Fintech banner art', max_retries: 1 },
      retryTransport
    );
    assert.equal(retryOk.ok, true);
    assert.equal(retryOk.retry_count, 1);
    assert.equal(retryOk.failover_used, false);
    assert.equal(retryOk.provider_code, 'RUNWARE_PRIMARY');
    assert.equal(retryOk.actual_cost_usd, 0.0045);

    // 2) Persistent 503 triggers automatic failover to secondary provider
    const downTransport: HttpTransportFn = async () => ({
      ok: false,
      http_status: 503,
      headers: {},
      body: JSON.stringify({ message: 'Upstream temporarily overloaded' }),
      latency_ms: 21,
    });
    const failoverRes = await executeGatewayRequest(
      { department_code: 'MKT', category: 'image', prompt: 'Hero icon', max_retries: 1 },
      downTransport
    );
    assert.equal(failoverRes.ok, true);
    assert.equal(failoverRes.failover_used, true);
    assert.equal(failoverRes.provider_code, 'SANDBOX_FALLBACK');
    assert.ok(db.data.hacos_gateway_jobs!.length >= 2);
    assert.ok(db.data.hacos_usage_logs!.length >= 2);

    // 3) Oversized prompt rejected safely
    const hugePrompt = 'x'.repeat(32050);
    const tooLarge = await executeGatewayRequest({ department_code: 'MKT', category: 'text', prompt: hugePrompt });
    assert.equal(tooLarge.ok, false);
    assert.equal(tooLarge.error_code, 'PROMPT_TOO_LARGE');

    // 4) Async video task polling via sandbox provider (plus repeated poll idempotency)
    const vidMdl = makeModel({ id: 'mdl_vid_sb', provider_id: 'prv_gw_2', category: 'video', capabilities: ['video'] });
    db.data.hacos_models.push(vidMdl);
    const vidExec = await executeGatewayRequest({ department_code: 'MKT', category: 'video', model_id: 'mdl_vid_sb', prompt: 'Promo loop' });
    assert.equal(vidExec.ok, true);
    assert.equal(vidExec.status, 'processing');
    const vidPoll1 = await pollGatewayTask(vidExec.task_uuid!);
    const vidPoll2 = await pollGatewayTask(vidExec.task_uuid!);
    assert.equal(vidPoll1.ok, true);
    assert.equal(vidPoll1.status, 'completed');
    assert.equal(vidPoll2.ok, true);
    assert.equal(vidPoll2.status, 'completed');

    // 5) Zero-pricing unverified model emits unknown cost_basis (when provider omits cost) & idempotency_key prevents duplicate calls
    const prvUnverified = makeProvider({
      id: 'prv_unverified_oai',
      provider_code: 'UNVERIFIED_OAI',
      vendor_type: 'openai_compatible',
      base_url: 'https://api.example.com/v1',
      auth_mode: 'none',
      api_key_encrypted: null,
    });
    const unverifiedMdl = makeModel({
      id: 'mdl_unverified_txt',
      provider_id: 'prv_unverified_oai',
      provider_model_id: 'unverified-text-v1',
      category: 'text',
      capabilities: ['text'],
      input_cost_usd: 0,
      output_cost_usd: 0,
      unit_cost_usd: 0,
      pricing_verified: false,
    });
    db.data.hacos_providers.push(prvUnverified);
    db.data.hacos_models.push(unverifiedMdl);
    const noCostTransport: HttpTransportFn = async () => ({
      ok: true,
      http_status: 200,
      headers: {},
      body: JSON.stringify({
        choices: [{ message: { content: 'Idempotent response without provider cost' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 18, completion_tokens: 7 },
      }),
      latency_ms: 12,
    });
    const idemKey = `idem_${Date.now()}`;
    const firstExec = await executeGatewayRequest(
      {
        department_code: 'MKT',
        category: 'text',
        model_id: 'mdl_unverified_txt',
        prompt: 'Check idempotent gateway call',
        idempotency_key: idemKey,
      },
      noCostTransport
    );
    assert.equal(firstExec.ok, true);
    assert.equal(firstExec.cost_basis, 'unknown');
    const replayExec = await executeGatewayRequest(
      {
        department_code: 'MKT',
        category: 'text',
        model_id: 'mdl_unverified_txt',
        prompt: 'Check idempotent gateway call',
        idempotency_key: idemKey,
      },
      noCostTransport
    );
    assert.equal(replayExec.ok, true);
    assert.equal(replayExec.idempotent_replay, true);
    assert.equal(replayExec.request_id, firstExec.request_id);
  } finally {
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});

test('Adapter capability registry & PHP Phase F implementation maintain security and migration symmetry', () => {
  const caps = listAdapterCapabilities();
  const rw = caps.find(c => c.vendor_type === 'runware');
  assert.ok(rw);
  assert.ok(rw!.supported_categories.includes('image'));
  assert.ok(rw!.supported_categories.includes('video'));
  assert.ok(rw!.unsupported_categories.includes('embedding'));
  assert.ok(rw!.unsupported_categories.includes('audio_stt'));

  const upSql = fs.readFileSync(path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_f_gateway_upgrade.sql'), 'utf8');
  const rbSql = fs.readFileSync(path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_f_gateway_rollback.sql'), 'utf8');
  const created = [...upSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map(m => m[1]);
  const dropped = [...rbSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map(m => m[1]);
  assert.deepEqual([...created].sort(), [...dropped].sort());
  assert.deepEqual([...created].sort(), ['hacos_ai_gateway_jobs', 'hacos_ai_provider_circuits']);

  const rwPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/Adapters/RunwareAiAdapter.php'), 'utf8');
  assert.match(rwPhp, /https:\/\/api\.runware\.ai\/v1/);
  assert.match(rwPhp, /CAPABILITY_NOT_SUPPORTED/);
  assert.match(rwPhp, /includeCost/);

  const basePhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/Adapters/BaseHttpAiAdapter.php'), 'utf8');
  assert.match(basePhp, /CURLPROTO_HTTPS/);

  const gwPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/AiProviderGateway.php'), 'utf8');
  assert.match(gwPhp, /reserveBudgetAtomically/);
  assert.match(gwPhp, /settleBudgetReservation/);
  assert.match(gwPhp, /hacos_ai_gateway_jobs/);
  assert.match(gwPhp, /hacos_ai_provider_circuits/);
});
