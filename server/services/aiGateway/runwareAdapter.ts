/**
 * @file server/services/aiGateway/runwareAdapter.ts
 * Verified Runware API v1 Adapter (https://api.runware.ai/v1) for Express preview/gateway.
 */

import crypto from 'crypto';
import { extractRetryAfterSec, isTransientStatus, performSafeHttp } from './cryptoAndSsrf.js';
import type {
  AdapterCapabilityMatrix,
  AiCategory,
  AiGatewayRequest,
  AiModelRecord,
  AiProviderAdapter,
  AiProviderRecord,
  HttpTransportFn,
  HttpTransportResult,
  NormalizedAiResponse,
  NormalizedMediaItem,
} from './types.js';

export const RUNWARE_DEFAULT_ENDPOINT = 'https://api.runware.ai/v1';
const RUNWARE_SUPPORTED: AiCategory[] = ['image', 'video', 'text', 'audio_tts'];

export class RunwareAiAdapter implements AiProviderAdapter {
  readonly vendorType = 'runware';

  getCapabilityMatrix(): AdapterCapabilityMatrix {
    return {
      vendor_type: 'runware',
      display_name: 'Runware Unified Media & Inference API (v1)',
      official_endpoint: RUNWARE_DEFAULT_ENDPOINT,
      supported_categories: RUNWARE_SUPPORTED,
      unsupported_categories: ['embedding', 'audio_stt', 'multimodal'],
      supports_tool_calling: true,
      supports_structured_output: true,
      supports_async_polling: true,
      supports_provider_cost_reporting: true,
      auth_modes: ['bearer'],
      url_retention_note: 'Runware media URLs are short-lived (~60s TTL); gateway defaults images to base64Data and flags temporary URLs.',
    };
  }

  validateRequest(model: AiModelRecord, request: AiGatewayRequest): { code: string; message: string } | null {
    const category = (request.category || model.category || 'image') as AiCategory;
    if (!RUNWARE_SUPPORTED.includes(category)) {
      return {
        code: 'CAPABILITY_NOT_SUPPORTED',
        message: `Runware adapter does not support '${category}' tasks. Route embeddings or STT to a compatible text/multimodal provider.`,
      };
    }

    if (Array.isArray(request.tools) && request.tools.length > 0) {
      if (category !== 'text' || !model.supports_tool_calling) {
        return {
          code: 'TOOL_CALLING_NOT_SUPPORTED',
          message: 'Tool calling is only permitted on Runware textInference models with supports_tool_calling enabled.',
        };
      }
    }

    if (category === 'image') {
      if (!request.prompt?.trim()) {
        return { code: 'INVALID_REQUEST', message: 'positivePrompt is required for Runware imageInference.' };
      }
      const w = Number(request.width ?? 1024);
      const h = Number(request.height ?? 1024);
      if (!Number.isInteger(w) || !Number.isInteger(h) || w < 128 || w > 2048 || h < 128 || h > 2048 || w % 64 !== 0 || h % 64 !== 0) {
        return { code: 'INVALID_DIMENSIONS', message: 'Runware image width and height must be 128..2048 and multiples of 64.' };
      }
      const fmt = String(request.output_format ?? 'PNG').toUpperCase();
      if (!['JPG', 'PNG', 'WEBP'].includes(fmt)) {
        return { code: 'INVALID_FORMAT', message: 'Runware image outputFormat must be JPG, PNG, or WEBP.' };
      }
      const outType = String(request.output_type ?? 'base64Data');
      if (!['URL', 'base64Data', 'dataURI'].includes(outType)) {
        return { code: 'INVALID_OUTPUT_TYPE', message: 'Runware outputType must be URL, base64Data, or dataURI.' };
      }
    } else if (category === 'video') {
      if (!request.prompt?.trim()) {
        return { code: 'INVALID_REQUEST', message: 'positivePrompt is required for Runware videoInference.' };
      }
      const dur = Number(request.duration ?? 5);
      if (dur < 1 || dur > 30) {
        return { code: 'INVALID_DURATION', message: 'Runware video duration must be between 1 and 30 seconds.' };
      }
    } else if (category === 'text') {
      if ((!Array.isArray(request.messages) || request.messages.length === 0) && !request.prompt?.trim()) {
        return { code: 'INVALID_REQUEST', message: 'messages or prompt is required for Runware textInference.' };
      }
    } else if (category === 'audio_tts') {
      if (!request.prompt?.trim()) {
        return { code: 'INVALID_REQUEST', message: 'positivePrompt is required for Runware audioInference.' };
      }
    }
    return null;
  }

  async execute(
    provider: AiProviderRecord,
    model: AiModelRecord,
    request: AiGatewayRequest,
    apiKey: string | null,
    httpTransport?: HttpTransportFn
  ): Promise<NormalizedAiResponse> {
    const category = (request.category || model.category || 'image') as AiCategory;
    const err = this.validateRequest(model, request);
    if (err) {
      return this.fail(category, err.code, err.message, 422, 0, false);
    }
    if (provider.auth_mode !== 'none' && !apiKey) {
      return this.fail(category, 'MISSING_CREDENTIALS', 'Runware API key is not configured.', 401, 0, false);
    }

    const url = provider.base_url?.trim() || RUNWARE_DEFAULT_ENDPOINT;
    const taskUUID = crypto.randomUUID();
    const task = this.buildTask(category, taskUUID, model, request);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    };
    const timeoutSec = Math.max(5, Math.min(120, Number(request.timeout_sec ?? provider.timeout_sec ?? 30)));
    const http = await performSafeHttp('POST', url, headers, JSON.stringify([task]), timeoutSec, httpTransport);
    return this.normalizeResponse(category, taskUUID, http);
  }

  async pollTask(
    provider: AiProviderRecord,
    model: AiModelRecord,
    taskUuid: string,
    apiKey: string | null,
    httpTransport?: HttpTransportFn
  ): Promise<NormalizedAiResponse> {
    const category = (model.category || 'video') as AiCategory;
    if (!taskUuid) {
      return this.fail(category, 'INVALID_TASK_UUID', 'task_uuid is required for Runware getResponse polling.', 422, 0, false);
    }
    if (provider.auth_mode !== 'none' && !apiKey) {
      return this.fail(category, 'MISSING_CREDENTIALS', 'Runware API key is not configured.', 401, 0, false);
    }
    const url = provider.base_url?.trim() || RUNWARE_DEFAULT_ENDPOINT;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    };
    const http = await performSafeHttp(
      'POST',
      url,
      headers,
      JSON.stringify([{ taskType: 'getResponse', taskUUID: taskUuid }]),
      Math.max(5, Math.min(60, Number(provider.timeout_sec ?? 20))),
      httpTransport
    );
    return this.normalizeResponse(category, taskUuid, http);
  }

  async healthCheck(
    provider: AiProviderRecord,
    apiKey: string | null,
    httpTransport?: HttpTransportFn
  ): Promise<{ health_status: 'healthy' | 'degraded' | 'unhealthy'; http_status: number; latency_ms: number; message: string }> {
    if (provider.auth_mode !== 'none' && !apiKey) {
      return { health_status: 'unhealthy', http_status: 0, latency_ms: 0, message: 'Missing encrypted Runware API key.' };
    }
    const url = provider.base_url?.trim() || RUNWARE_DEFAULT_ENDPOINT;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    };
    const http = await performSafeHttp('POST', url, headers, '[]', Math.max(5, Math.min(15, Number(provider.timeout_sec ?? 10))), httpTransport);
    if (http.ssrf_blocked) {
      return { health_status: 'unhealthy', http_status: 422, latency_ms: http.latency_ms, message: `SSRF blocked: ${http.error || 'unsafe endpoint'}` };
    }
    if (http.error || http.http_status === 0) {
      return { health_status: 'unhealthy', http_status: 0, latency_ms: http.latency_ms, message: `Runware transport error: ${http.error || 'unreachable'}` };
    }
    if (http.http_status === 401 || http.http_status === 403) {
      return { health_status: 'unhealthy', http_status: http.http_status, latency_ms: http.latency_ms, message: `Runware authentication failed (HTTP ${http.http_status}).` };
    }
    if (http.http_status >= 500 || http.http_status === 429) {
      return { health_status: 'degraded', http_status: http.http_status, latency_ms: http.latency_ms, message: `Runware endpoint degraded (HTTP ${http.http_status}).` };
    }
    return { health_status: 'healthy', http_status: http.http_status, latency_ms: http.latency_ms, message: `Runware API v1 TLS & auth verified in ${http.latency_ms}ms.` };
  }

  private buildTask(category: AiCategory, taskUUID: string, model: AiModelRecord, request: AiGatewayRequest): Record<string, any> {
    const modelId = model.provider_model_id || 'auto';
    if (category === 'image') {
      const task: Record<string, any> = {
        taskType: 'imageInference',
        taskUUID,
        model: modelId,
        positivePrompt: request.prompt!.trim(),
        width: Number(request.width ?? 1024),
        height: Number(request.height ?? 1024),
        steps: Math.max(1, Math.min(100, Number(request.steps ?? 20))),
        numberResults: Math.max(1, Math.min(4, Number(request.number_results ?? 1))),
        outputFormat: String(request.output_format ?? 'PNG').toUpperCase(),
        outputType: String(request.output_type ?? 'base64Data'),
        includeCost: true,
      };
      if (request.negative_prompt) task.negativePrompt = request.negative_prompt.trim();
      if (typeof request.cfg_scale === 'number') task.CFGScale = Math.max(1, Math.min(30, request.cfg_scale));
      if (typeof request.seed === 'number') task.seed = Math.trunc(request.seed);
      return task;
    }

    if (category === 'video') {
      return {
        taskType: 'videoInference',
        taskUUID,
        model: modelId,
        positivePrompt: request.prompt!.trim(),
        duration: Math.max(1, Math.min(30, Number(request.duration ?? 5))),
        width: Number(request.width ?? 1280),
        height: Number(request.height ?? 720),
        deliveryMethod: request.delivery_method ?? 'async',
        includeCost: true,
      };
    }

    if (category === 'audio_tts') {
      const settings: Record<string, any> = {};
      if (request.voice) settings.voice = request.voice;
      if (typeof request.speed === 'number') settings.speed = Math.max(0.5, Math.min(2, request.speed));
      return {
        taskType: 'audioInference',
        taskUUID,
        model: modelId,
        positivePrompt: request.prompt!.trim(),
        ...(Object.keys(settings).length > 0 ? { settings } : {}),
        includeCost: true,
      };
    }

    const rawMessages = Array.isArray(request.messages) && request.messages.length > 0
      ? request.messages
      : [{ role: 'user' as const, content: String(request.prompt || '').trim() }];
    const systemBlocks: string[] = [];
    if (request.system_prompt && request.system_prompt.trim()) {
      systemBlocks.push(request.system_prompt.trim());
    }
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
    for (const m of rawMessages) {
      const role = String(m?.role || 'user').toLowerCase();
      const content = String(m?.content || '').trim();
      if (!content) continue;
      if (role === 'system') {
        systemBlocks.push(content);
      } else {
        messages.push({ role: role === 'assistant' ? 'assistant' : 'user', content });
      }
    }
    if (messages.length === 0) {
      messages.push({ role: 'user', content: String(request.prompt || '').trim() });
    }
    if (systemBlocks.length > 0) {
      messages.unshift({ role: 'system', content: systemBlocks.join('\n\n') });
    }
    const maxTokens = Math.min(Math.max(64, model.max_output_tokens || 4096), Math.max(64, Number(request.max_tokens ?? 1024)));
    return {
      taskType: 'textInference',
      taskUUID,
      model: modelId,
      deliveryMethod: 'sync',
      messages,
      settings: {
        maxTokens,
        temperature: Math.max(0, Math.min(2, Number(request.temperature ?? 0.3))),
      },
      ...(Array.isArray(request.tools) && request.tools.length > 0 ? { tools: request.tools } : {}),
      ...(request.response_format && model.supports_structured_output ? { responseFormat: request.response_format } : {}),
      includeCost: true,
    };
  }

  private normalizeResponse(category: AiCategory, taskUuid: string, http: HttpTransportResult): NormalizedAiResponse {
    if (http.ssrf_blocked) {
      return this.fail(category, 'SSRF_BLOCKED', http.error || 'Blocked SSRF URL in provider endpoint.', 422, http.latency_ms, false, 0, taskUuid);
    }
    if (http.error && http.http_status === 0) {
      return this.fail(category, 'AI_NETWORK_ERROR', `Runware transport error: ${http.error}`, 0, http.latency_ms, true, 1, taskUuid);
    }

    let decoded: any = null;
    try {
      decoded = JSON.parse(http.body);
    } catch {
      return this.fail(
        category,
        http.http_status === 429 ? 'AI_RATE_LIMITED' : 'AI_INVALID_RESPONSE',
        `Runware returned HTTP ${http.http_status} with non-JSON body.`,
        http.http_status,
        http.latency_ms,
        isTransientStatus(http.http_status),
        extractRetryAfterSec(http.headers),
        taskUuid
      );
    }

    if (Array.isArray(decoded?.errors) && decoded.errors.length > 0) {
      const e = decoded.errors[0];
      const rawCode = String(e.code || 'RUNWARE_ERROR').toUpperCase();
      const rawMsg = String(e.message || 'Runware request failed.');
      const isCreditErr = rawCode === 'INSUFFICIENTCREDITS' || /insufficient credits/i.test(rawMsg);
      const retryable = isCreditErr ? false : (typeof e.retryable === 'boolean' ? e.retryable : isTransientStatus(http.http_status));
      const retryAfter = extractRetryAfterSec(http.headers, typeof e.retryAfter === 'number' ? e.retryAfter : undefined);
      const code = http.http_status === 429
        ? 'AI_RATE_LIMITED'
        : (http.http_status === 401 || http.http_status === 403
            ? 'AI_AUTH_ERROR'
            : (isCreditErr ? 'AI_INSUFFICIENT_CREDITS' : rawCode));
      return this.fail(category, code, rawMsg, http.http_status, http.latency_ms, retryable, retryAfter, taskUuid);
    }

    if (http.http_status < 200 || http.http_status >= 300) {
      const msg = String(decoded?.detail || decoded?.message || decoded?.title || `Runware HTTP ${http.http_status}`);
      const code = http.http_status === 429
        ? 'AI_RATE_LIMITED'
        : (http.http_status === 401 || http.http_status === 403 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
      return this.fail(category, code, msg, http.http_status, http.latency_ms, isTransientStatus(http.http_status), extractRetryAfterSec(http.headers), taskUuid);
    }

    const items: any[] = Array.isArray(decoded?.data) ? decoded.data : [];
    if (items.length === 0) {
      return this.fail(category, 'AI_EMPTY_RESPONSE', 'Runware returned empty data array.', http.http_status, http.latency_ms, false, 0, taskUuid);
    }

    const first = items[0];
    const statusStr = String(first.status || '').toLowerCase();
    const isProcessing = statusStr === 'processing' || statusStr === 'queued';

    let actualCost = 0;
    let hasCost = false;
    const media: NormalizedMediaItem[] = [];
    for (const item of items) {
      if (typeof item.cost === 'number' && Number.isFinite(item.cost)) {
        actualCost += item.cost;
        hasCost = true;
      }
      if (item.imageUUID || item.imageURL || item.imageBase64Data || item.imageDataURI) {
        media.push({
          kind: 'image',
          uuid: item.imageUUID ?? null,
          url: item.imageURL ?? null,
          base64_data: item.imageBase64Data ?? null,
          data_uri: item.imageDataURI ?? null,
          url_ephemeral_ttl_warning: Boolean(item.imageURL),
        });
      } else if (item.videoUUID || item.videoURL) {
        media.push({
          kind: 'video',
          uuid: item.videoUUID ?? null,
          url: item.videoURL ?? null,
          url_ephemeral_ttl_warning: true,
        });
      } else if (item.audioUUID || item.audioURL) {
        media.push({
          kind: 'audio',
          uuid: item.audioUUID ?? null,
          url: item.audioURL ?? null,
          url_ephemeral_ttl_warning: true,
        });
      }
    }

    let outputText = String(first.text ?? '');
    let toolCalls: any[] = [];
    if (first.message && typeof first.message === 'object') {
      if (!outputText && typeof first.message.content === 'string') {
        outputText = first.message.content;
      }
      if (Array.isArray(first.message.tool_calls)) {
        toolCalls = first.message.tool_calls;
      }
    }
    if (!outputText && Array.isArray(first.choices) && first.choices[0]?.message) {
      const choiceMsg = first.choices[0].message;
      if (typeof choiceMsg.content === 'string') {
        outputText = choiceMsg.content;
      }
      if (toolCalls.length === 0 && Array.isArray(choiceMsg.tool_calls)) {
        toolCalls = choiceMsg.tool_calls;
      }
    }
    const usage = (first.usage && typeof first.usage === 'object')
      ? first.usage
      : ((decoded?.usage && typeof decoded.usage === 'object') ? decoded.usage : {});

    return {
      ok: true,
      vendor_type: 'runware',
      category,
      status: isProcessing ? 'processing' : 'completed',
      progress: typeof first.progress === 'number' ? first.progress : (isProcessing ? 0 : 100),
      task_uuid: String(first.taskUUID || taskUuid),
      output_text: outputText,
      tool_calls: toolCalls,
      media,
      input_tokens: Math.max(0, Number(usage.inputTokens ?? usage.prompt_tokens ?? 0)),
      output_tokens: Math.max(0, Number(usage.outputTokens ?? usage.completion_tokens ?? 0)),
      cached_tokens: Math.max(0, Number(usage.cachedTokens ?? usage.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0)),
      media_units: media.length,
      actual_cost_usd: hasCost ? Number(Math.max(0, actualCost).toFixed(6)) : null,
      cost_basis: hasCost ? 'provider_reported' : 'estimated',
      latency_ms: http.latency_ms,
      http_status: http.http_status,
      finish_reason: String(first.finishReason || (isProcessing ? 'processing' : 'stop')),
    };
  }

  private fail(
    category: AiCategory,
    errorCode: string,
    message: string,
    httpStatus = 0,
    latencyMs = 0,
    retryable = false,
    retryAfterSec = 0,
    taskUuid: string | null = null
  ): NormalizedAiResponse {
    return {
      ok: false,
      vendor_type: 'runware',
      category,
      status: 'failed',
      task_uuid: taskUuid,
      output_text: '',
      tool_calls: [],
      media: [],
      input_tokens: 0,
      output_tokens: 0,
      media_units: 0,
      actual_cost_usd: null,
      cost_basis: 'estimated',
      latency_ms: latencyMs,
      http_status: httpStatus,
      finish_reason: 'error',
      error_code: errorCode,
      message: message.slice(0, 250),
      retryable,
      retry_after_sec: retryAfterSec,
    };
  }
}
