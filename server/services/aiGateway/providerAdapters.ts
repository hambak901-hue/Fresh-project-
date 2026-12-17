/**
 * @file server/services/aiGateway/providerAdapters.ts
 * Reusable adapters for OpenAI-compatible, Google Gemini REST, Anthropic Messages, and Sandbox Mock.
 */

import crypto from 'crypto';
import { extractRetryAfterSec, isTransientStatus, performSafeHttp } from './cryptoAndSsrf.js';
import { RunwareAiAdapter } from './runwareAdapter.js';
import type {
  AdapterCapabilityMatrix,
  AiCategory,
  AiGatewayRequest,
  AiModelRecord,
  AiProviderAdapter,
  AiProviderRecord,
  HttpTransportFn,
  NormalizedAiResponse,
} from './types.js';

function baseFail(
  vendorType: string,
  category: AiCategory,
  errorCode: string,
  message: string,
  httpStatus = 0,
  latencyMs = 0,
  retryable = false,
  retryAfterSec = 0
): NormalizedAiResponse {
  return {
    ok: false,
    vendor_type: vendorType,
    category,
    status: 'failed',
    task_uuid: null,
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

export class OpenAiCompatibleAdapter implements AiProviderAdapter {
  readonly vendorType = 'openai_compatible';
  private static readonly SUPPORTED: AiCategory[] = ['text', 'multimodal', 'image', 'embedding'];

  getCapabilityMatrix(): AdapterCapabilityMatrix {
    return {
      vendor_type: 'openai_compatible',
      display_name: 'OpenAI-Compatible REST API',
      supported_categories: OpenAiCompatibleAdapter.SUPPORTED,
      unsupported_categories: ['video'],
      supports_tool_calling: true,
      supports_structured_output: true,
      supports_async_polling: false,
      supports_provider_cost_reporting: false,
      auth_modes: ['bearer', 'header_key'],
    };
  }

  validateRequest(model: AiModelRecord, request: AiGatewayRequest) {
    const category = (request.category || model.category || 'text') as AiCategory;
    if (!OpenAiCompatibleAdapter.SUPPORTED.includes(category)) {
      return { code: 'CAPABILITY_NOT_SUPPORTED', message: `OpenAI-compatible adapter does not support '${category}'.` };
    }
    if (Array.isArray(request.tools) && request.tools.length > 0 && !model.supports_tool_calling) {
      return { code: 'TOOL_CALLING_NOT_SUPPORTED', message: 'Registered model does not support tool calling.' };
    }
    return null;
  }

  async execute(provider: AiProviderRecord, model: AiModelRecord, request: AiGatewayRequest, apiKey: string | null, httpTransport?: HttpTransportFn): Promise<NormalizedAiResponse> {
    const category = (request.category || model.category || 'text') as AiCategory;
    const err = this.validateRequest(model, request);
    if (err) return baseFail(this.vendorType, category, err.code, err.message, 422);
    if (provider.auth_mode !== 'none' && !apiKey) {
      return baseFail(this.vendorType, category, 'MISSING_CREDENTIALS', 'Provider API key is not configured.', 401);
    }

    const base = (provider.base_url || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(apiKey ? (provider.auth_mode === 'header_key' ? { [provider.auth_header_name || 'x-api-key']: apiKey } : { Authorization: `Bearer ${apiKey}` }) : {}),
    };

    let endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    let payload: Record<string, any>;
    if (category === 'embedding') {
      endpoint = base.endsWith('/embeddings') ? base : `${base}/embeddings`;
      payload = { model: model.provider_model_id, input: request.prompt || '' };
    } else if (category === 'image') {
      endpoint = base.endsWith('/images/generations') ? base : `${base}/images/generations`;
      payload = { model: model.provider_model_id, prompt: request.prompt || '', n: Math.max(1, Math.min(4, Number(request.number_results ?? 1))), size: `${request.width ?? 1024}x${request.height ?? 1024}` };
    } else {
      const messages = Array.isArray(request.messages) && request.messages.length > 0 ? [...request.messages] : [{ role: 'user', content: request.prompt || '' }];
      if (request.system_prompt) messages.unshift({ role: 'system', content: request.system_prompt });
      payload = {
        model: model.provider_model_id,
        messages,
        max_tokens: Math.min(Math.max(64, model.max_output_tokens || 4096), Math.max(64, Number(request.max_tokens ?? 1024))),
        temperature: Math.max(0, Math.min(2, Number(request.temperature ?? 0.3))),
        ...(Array.isArray(request.tools) && request.tools.length > 0 ? { tools: request.tools } : {}),
        ...(request.response_format && model.supports_structured_output ? { response_format: request.response_format } : {}),
      };
    }

    const http = await performSafeHttp('POST', endpoint, headers, JSON.stringify(payload), Number(request.timeout_sec ?? provider.timeout_sec ?? 30), httpTransport);
    if (http.ssrf_blocked) {
      return baseFail(this.vendorType, category, 'SSRF_BLOCKED', http.error || 'Blocked SSRF URL.', 422, http.latency_ms, false);
    }
    if (http.error && http.http_status === 0) {
      return baseFail(this.vendorType, category, 'AI_NETWORK_ERROR', http.error, 0, http.latency_ms, true, 1);
    }
    let decoded: any = null;
    try { decoded = JSON.parse(http.body); } catch {}
    if (!http.ok || !decoded) {
      const code = http.http_status === 429 ? 'AI_RATE_LIMITED' : (http.http_status === 401 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
      return baseFail(this.vendorType, category, code, decoded?.error?.message || `HTTP ${http.http_status}`, http.http_status, http.latency_ms, isTransientStatus(http.http_status), extractRetryAfterSec(http.headers));
    }

    const usage = decoded.usage || {};
    if (category === 'embedding') {
      return {
        ok: true, vendor_type: this.vendorType, category, status: 'completed', task_uuid: null,
        output_text: `Generated ${(decoded.data || []).length} embedding vector(s).`, tool_calls: [], media: [],
        embeddings: decoded.data || [], input_tokens: Number(usage.prompt_tokens || 0), output_tokens: 0,
        media_units: 0, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: http.latency_ms,
        http_status: http.http_status, finish_reason: 'stop',
      };
    }
    if (category === 'image') {
      const media = (decoded.data || []).map((item: any) => ({ kind: 'image' as const, url: item.url ?? null, base64_data: item.b64_json ?? null }));
      return {
        ok: true, vendor_type: this.vendorType, category, status: 'completed', task_uuid: null,
        output_text: '', tool_calls: [], media, input_tokens: 0, output_tokens: 0,
        media_units: media.length, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: http.latency_ms,
        http_status: http.http_status, finish_reason: 'stop',
      };
    }
    const choice = decoded.choices?.[0] || {};
    const msg = choice.message || {};
    return {
      ok: true, vendor_type: this.vendorType, category, status: 'completed', task_uuid: decoded.id || null,
      output_text: String(msg.content || ''), tool_calls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
      media: [], input_tokens: Number(usage.prompt_tokens || 0), output_tokens: Number(usage.completion_tokens || 0),
      media_units: 0, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: http.latency_ms,
      http_status: http.http_status, finish_reason: String(choice.finish_reason || 'stop'),
    };
  }

  async pollTask(_p: AiProviderRecord, _m: AiModelRecord, _t: string): Promise<NormalizedAiResponse> {
    return baseFail(this.vendorType, 'text', 'POLL_NOT_SUPPORTED', 'OpenAI-compatible adapter executes synchronously.', 400);
  }

  async healthCheck(provider: AiProviderRecord, apiKey: string | null, httpTransport?: HttpTransportFn) {
    if (provider.auth_mode !== 'none' && !apiKey) {
      return { health_status: 'unhealthy' as const, http_status: 401, latency_ms: 0, message: 'Missing encrypted OpenAI-compatible API key.' };
    }
    const base = (provider.base_url || 'https://api.openai.com/v1').replace(/\/(chat\/completions|embeddings|images\/generations)$/, '');
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(apiKey
        ? provider.auth_mode === 'header_key'
          ? { [provider.auth_header_name || 'x-api-key']: apiKey }
          : { Authorization: `Bearer ${apiKey}` }
        : {}),
    };
    const http = await performSafeHttp('GET', `${base}/models`, headers, null, 10, httpTransport);
    if (http.ssrf_blocked) return { health_status: 'unhealthy' as const, http_status: 422, latency_ms: http.latency_ms, message: `SSRF blocked: ${http.error || 'unsafe endpoint'}` };
    if (http.error && http.http_status === 0) return { health_status: 'unhealthy' as const, http_status: 0, latency_ms: http.latency_ms, message: http.error };
    if (http.http_status === 401 || http.http_status === 403) return { health_status: 'unhealthy' as const, http_status: http.http_status, latency_ms: http.latency_ms, message: `Auth rejected (HTTP ${http.http_status}).` };
    if (http.http_status >= 500 || http.http_status === 429) return { health_status: 'degraded' as const, http_status: http.http_status, latency_ms: http.latency_ms, message: `Degraded (HTTP ${http.http_status}).` };
    return { health_status: 'healthy' as const, http_status: http.http_status, latency_ms: http.latency_ms, message: `OpenAI-compatible endpoint verified in ${http.latency_ms}ms.` };
  }
}

export class GeminiAiAdapter implements AiProviderAdapter {
  readonly vendorType = 'google_gemini';
  private static readonly SUPPORTED: AiCategory[] = ['text', 'multimodal', 'embedding', 'audio_stt'];

  getCapabilityMatrix(): AdapterCapabilityMatrix {
    return {
      vendor_type: 'google_gemini',
      display_name: 'Google Gemini REST API',
      supported_categories: GeminiAiAdapter.SUPPORTED,
      unsupported_categories: ['video'],
      supports_tool_calling: true,
      supports_structured_output: true,
      supports_async_polling: false,
      supports_provider_cost_reporting: false,
      auth_modes: ['header_key', 'query_key'],
    };
  }

  validateRequest(model: AiModelRecord, request: AiGatewayRequest) {
    const category = (request.category || model.category || 'text') as AiCategory;
    if (!GeminiAiAdapter.SUPPORTED.includes(category)) {
      return { code: 'CAPABILITY_NOT_SUPPORTED', message: `Google Gemini REST adapter does not support '${category}'.` };
    }
    if (Array.isArray(request.tools) && request.tools.length > 0 && !model.supports_tool_calling) {
      return { code: 'TOOL_CALLING_NOT_SUPPORTED', message: 'Registered model does not support tool calling.' };
    }
    return null;
  }

  async execute(provider: AiProviderRecord, model: AiModelRecord, request: AiGatewayRequest, apiKey: string | null, httpTransport?: HttpTransportFn): Promise<NormalizedAiResponse> {
    const category = (request.category || model.category || 'text') as AiCategory;
    const err = this.validateRequest(model, request);
    if (err) return baseFail(this.vendorType, category, err.code, err.message, 422);
    if (provider.auth_mode !== 'none' && !apiKey) {
      return baseFail(this.vendorType, category, 'MISSING_CREDENTIALS', 'Gemini API key is not configured.', 401);
    }

    const base = (provider.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const action = category === 'embedding' ? 'embedContent' : 'generateContent';
    let url = base.includes(':generateContent') || base.includes(':embedContent')
      ? base
      : `${base}/models/${encodeURIComponent(model.provider_model_id || 'gemini-2.5-flash')}:${action}`;
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (apiKey) {
      if (provider.auth_mode === 'query_key') {
        url += `${url.includes('?') ? '&' : '?'}${encodeURIComponent(provider.auth_header_name || 'key')}=${encodeURIComponent(apiKey)}`;
      } else if (provider.auth_mode === 'bearer') {
        headers.Authorization = `Bearer ${apiKey}`;
      } else {
        headers[provider.auth_header_name || 'x-goog-api-key'] = apiKey;
      }
    }
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    const systemTexts: string[] = [];
    if (request.system_prompt && request.system_prompt.trim()) {
      systemTexts.push(request.system_prompt.trim());
    }
    if (Array.isArray(request.messages) && request.messages.length > 0) {
      for (const msg of request.messages) {
        const role = String(msg.role || 'user').toLowerCase();
        const textVal = String(msg.content || '').trim();
        if (!textVal) continue;
        if (role === 'system') {
          systemTexts.push(textVal);
          continue;
        }
        contents.push({
          role: role === 'assistant' ? 'model' : 'user',
          parts: [{ text: textVal }],
        });
      }
    }
    const prompt = request.prompt?.trim() || (request.messages || []).map((m) => m.content).join('\n').trim();
    if (contents.length === 0 && prompt) {
      contents.push({ role: 'user', parts: [{ text: prompt }] });
    }

    let payload: Record<string, any>;
    if (category === 'embedding') {
      payload = { content: { parts: [{ text: prompt }] } };
    } else {
      const generationConfig: Record<string, any> = {
        maxOutputTokens: Math.min(Math.max(64, model.max_output_tokens || 4096), Math.max(64, Number(request.max_tokens ?? 1024))),
        temperature: Math.max(0, Math.min(2, Number(request.temperature ?? 0.3))),
      };
      if (request.response_format && model.supports_structured_output) {
        generationConfig.responseMimeType = 'application/json';
        if (request.response_format.json_schema?.schema) {
          generationConfig.responseSchema = request.response_format.json_schema.schema;
        } else if (request.response_format.schema) {
          generationConfig.responseSchema = request.response_format.schema;
        }
      }
      payload = {
        contents,
        generationConfig,
      };
      if (systemTexts.length > 0) {
        payload.systemInstruction = { parts: [{ text: systemTexts.join('\n\n') }] };
      }
      if (Array.isArray(request.tools) && request.tools.length > 0 && model.supports_tool_calling) {
        const declarations = request.tools.map((t: any) => t.function || t).filter((d: any) => d && d.name);
        if (declarations.length > 0) {
          payload.tools = [{ functionDeclarations: declarations }];
        }
      }
    }
    const http = await performSafeHttp('POST', url, headers, JSON.stringify(payload), Number(request.timeout_sec ?? provider.timeout_sec ?? 30), httpTransport);
    if (http.ssrf_blocked) return baseFail(this.vendorType, category, 'SSRF_BLOCKED', http.error || 'Blocked SSRF URL.', 422, http.latency_ms, false);
    if (http.error && http.http_status === 0) return baseFail(this.vendorType, category, 'AI_NETWORK_ERROR', http.error, 0, http.latency_ms, true, 1);
    let decoded: any = null;
    try { decoded = JSON.parse(http.body); } catch {}
    if (!http.ok || !decoded) {
      const code = http.http_status === 429 ? 'AI_RATE_LIMITED' : (http.http_status === 401 || http.http_status === 403 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
      return baseFail(this.vendorType, category, code, decoded?.error?.message || `HTTP ${http.http_status}`, http.http_status, http.latency_ms, isTransientStatus(http.http_status), extractRetryAfterSec(http.headers));
    }
    const candidate = decoded.candidates?.[0] || {};
    const parts: any[] = candidate.content?.parts || [];
    const answerParts: string[] = [];
    const thoughtFallback: string[] = [];
    for (const p of parts) {
      if (typeof p?.text === 'string' && p.text.length > 0) {
        if (p.thought) thoughtFallback.push(p.text);
        else answerParts.push(p.text);
      }
    }
    const toolCalls = parts
      .filter((p: any) => p.functionCall && typeof p.functionCall === 'object')
      .map((p: any, idx: number) => ({
        id: `call_${idx}`,
        type: 'function',
        function: {
          name: String(p.functionCall.name || ''),
          arguments: typeof p.functionCall.args === 'string' ? p.functionCall.args : JSON.stringify(p.functionCall.args || {}),
        },
      }));
    const text = answerParts.length > 0 ? answerParts.join('') : (toolCalls.length > 0 ? '' : thoughtFallback.join(''));
    const finishReason = String(candidate.finishReason || 'STOP');
    if (category !== 'embedding' && !text.trim() && toolCalls.length === 0) {
      return baseFail(this.vendorType, category, 'AI_EMPTY_RESPONSE', `Gemini returned no output text (finishReason: ${finishReason}).`, http.http_status, http.latency_ms, false);
    }
    const usage = decoded.usageMetadata || {};
    return {
      ok: true, vendor_type: this.vendorType, category, status: 'completed', task_uuid: null,
      output_text: text, tool_calls: toolCalls, media: [], embeddings: decoded.embedding ?? undefined,
      input_tokens: Number(usage.promptTokenCount || 0), output_tokens: Number(usage.candidatesTokenCount || 0),
      cached_tokens: Math.max(0, Number(usage.cachedContentTokenCount || 0)),
      media_units: 0, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: http.latency_ms,
      http_status: http.http_status, finish_reason: finishReason,
    };
  }

  async pollTask(): Promise<NormalizedAiResponse> {
    return baseFail(this.vendorType, 'text', 'POLL_NOT_SUPPORTED', 'Gemini REST adapter executes synchronously.', 400);
  }

  async healthCheck(provider: AiProviderRecord, apiKey: string | null, httpTransport?: HttpTransportFn) {
    if (provider.auth_mode !== 'none' && !apiKey) {
      return { health_status: 'unhealthy' as const, http_status: 401, latency_ms: 0, message: 'Missing encrypted Gemini API key.' };
    }
    const base = (provider.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const headers: Record<string, string> = { Accept: 'application/json' };
    let url = `${base}/models`;
    if (apiKey) {
      if (provider.auth_mode === 'query_key') {
        url += `?${encodeURIComponent(provider.auth_header_name || 'key')}=${encodeURIComponent(apiKey)}`;
      } else if (provider.auth_mode === 'bearer') {
        headers.Authorization = `Bearer ${apiKey}`;
      } else {
        headers[provider.auth_header_name || 'x-goog-api-key'] = apiKey;
      }
    }
    const http = await performSafeHttp('GET', url, headers, null, 10, httpTransport);
    if (http.ssrf_blocked) return { health_status: 'unhealthy' as const, http_status: 422, latency_ms: http.latency_ms, message: `SSRF blocked: ${http.error || 'unsafe endpoint'}` };
    if (http.error && http.http_status === 0) return { health_status: 'unhealthy' as const, http_status: 0, latency_ms: http.latency_ms, message: http.error };
    if (http.http_status === 401 || http.http_status === 403) return { health_status: 'unhealthy' as const, http_status: http.http_status, latency_ms: http.latency_ms, message: `Gemini auth rejected (HTTP ${http.http_status}).` };
    return { health_status: http.http_status >= 500 ? ('degraded' as const) : ('healthy' as const), http_status: http.http_status, latency_ms: http.latency_ms, message: `Gemini REST verified in ${http.latency_ms}ms.` };
  }
}

export class AnthropicAiAdapter implements AiProviderAdapter {
  readonly vendorType = 'anthropic';
  private static readonly SUPPORTED: AiCategory[] = ['text', 'multimodal'];

  getCapabilityMatrix(): AdapterCapabilityMatrix {
    return {
      vendor_type: 'anthropic',
      display_name: 'Anthropic Messages API',
      supported_categories: AnthropicAiAdapter.SUPPORTED,
      unsupported_categories: ['image', 'video', 'embedding', 'audio_tts', 'audio_stt'],
      supports_tool_calling: true,
      supports_structured_output: true,
      supports_async_polling: false,
      supports_provider_cost_reporting: false,
      auth_modes: ['header_key'],
    };
  }

  validateRequest(model: AiModelRecord, request: AiGatewayRequest) {
    const category = (request.category || model.category || 'text') as AiCategory;
    if (!AnthropicAiAdapter.SUPPORTED.includes(category)) {
      return { code: 'CAPABILITY_NOT_SUPPORTED', message: `Anthropic adapter supports text/multimodal only, not '${category}'.` };
    }
    if (Array.isArray(request.tools) && request.tools.length > 0 && !model.supports_tool_calling) {
      return { code: 'TOOL_CALLING_NOT_SUPPORTED', message: 'Registered model does not support tool calling.' };
    }
    return null;
  }

  async execute(provider: AiProviderRecord, model: AiModelRecord, request: AiGatewayRequest, apiKey: string | null, httpTransport?: HttpTransportFn): Promise<NormalizedAiResponse> {
    const category = (request.category || model.category || 'text') as AiCategory;
    const err = this.validateRequest(model, request);
    if (err) return baseFail(this.vendorType, category, err.code, err.message, 422);
    if (provider.auth_mode !== 'none' && !apiKey) {
      return baseFail(this.vendorType, category, 'MISSING_CREDENTIALS', 'Anthropic API key is not configured.', 401);
    }
    const base = (provider.base_url || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    const endpoint = base.endsWith('/messages') ? base : `${base}/messages`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...(apiKey ? { [provider.auth_header_name || 'x-api-key']: apiKey } : {}),
    };
    const messages = Array.isArray(request.messages) && request.messages.length > 0 ? request.messages : [{ role: 'user', content: request.prompt || '' }];
    let systemPrompt = request.system_prompt ? String(request.system_prompt) : '';
    if (request.response_format && model.supports_structured_output) {
      const jsonHint = 'Respond strictly with valid JSON matching the requested schema.';
      systemPrompt = systemPrompt ? `${systemPrompt}\n\n${jsonHint}` : jsonHint;
    }
    const payload: Record<string, any> = {
      model: model.provider_model_id,
      max_tokens: Math.min(Math.max(64, model.max_output_tokens || 4096), Math.max(64, Number(request.max_tokens ?? 1024))),
      temperature: Math.max(0, Math.min(1, Number(request.temperature ?? 0.3))),
      messages,
      ...(systemPrompt ? { system: systemPrompt } : {}),
    };
    if (Array.isArray(request.tools) && request.tools.length > 0 && model.supports_tool_calling) {
      payload.tools = request.tools.map((t: any) => {
        const fn = t.function || t;
        return {
          name: String(fn.name || 'tool'),
          description: String(fn.description || ''),
          input_schema: fn.input_schema || fn.parameters || { type: 'object', properties: {} },
        };
      });
    }
    const http = await performSafeHttp('POST', endpoint, headers, JSON.stringify(payload), Number(request.timeout_sec ?? provider.timeout_sec ?? 30), httpTransport);
    if (http.ssrf_blocked) return baseFail(this.vendorType, category, 'SSRF_BLOCKED', http.error || 'Blocked SSRF URL.', 422, http.latency_ms, false);
    if (http.error && http.http_status === 0) return baseFail(this.vendorType, category, 'AI_NETWORK_ERROR', http.error, 0, http.latency_ms, true, 1);
    let decoded: any = null;
    try { decoded = JSON.parse(http.body); } catch {}
    if (!http.ok || !decoded) {
      const code = http.http_status === 429 ? 'AI_RATE_LIMITED' : (http.http_status === 401 ? 'AI_AUTH_ERROR' : 'AI_PROVIDER_ERROR');
      return baseFail(this.vendorType, category, code, decoded?.error?.message || `HTTP ${http.http_status}`, http.http_status, http.latency_ms, isTransientStatus(http.http_status), extractRetryAfterSec(http.headers));
    }
    const contentBlocks = Array.isArray(decoded.content) ? decoded.content : [];
    const text = contentBlocks.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    const toolCalls = contentBlocks
      .filter((b: any) => b.type === 'tool_use')
      .map((b: any) => ({
        id: String(b.id || ''),
        type: 'function',
        function: {
          name: String(b.name || ''),
          arguments: typeof b.input === 'string' ? b.input : JSON.stringify(b.input || {}),
        },
      }));
    const usage = decoded.usage || {};
    return {
      ok: true, vendor_type: this.vendorType, category, status: 'completed', task_uuid: decoded.id || null,
      output_text: text, tool_calls: toolCalls, media: [], input_tokens: Number(usage.input_tokens || 0),
      output_tokens: Number(usage.output_tokens || 0), media_units: 0, actual_cost_usd: null, cost_basis: 'estimated',
      latency_ms: http.latency_ms, http_status: http.http_status, finish_reason: String(decoded.stop_reason || 'end_turn'),
    };
  }

  async pollTask(): Promise<NormalizedAiResponse> {
    return baseFail(this.vendorType, 'text', 'POLL_NOT_SUPPORTED', 'Anthropic adapter executes synchronously.', 400);
  }

  async healthCheck(provider: AiProviderRecord, apiKey: string | null, httpTransport?: HttpTransportFn) {
    if (provider.auth_mode !== 'none' && !apiKey) {
      return { health_status: 'unhealthy' as const, http_status: 401, latency_ms: 0, message: 'Missing encrypted Anthropic API key.' };
    }
    const base = (provider.base_url || 'https://api.anthropic.com/v1').replace(/\/messages$/, '');
    const headers: Record<string, string> = { Accept: 'application/json', 'anthropic-version': '2023-06-01', ...(apiKey ? { [provider.auth_header_name || 'x-api-key']: apiKey } : {}) };
    const http = await performSafeHttp('GET', `${base}/models`, headers, null, 10, httpTransport);
    if (http.ssrf_blocked) return { health_status: 'unhealthy' as const, http_status: 422, latency_ms: http.latency_ms, message: `SSRF blocked: ${http.error || 'unsafe endpoint'}` };
    if (http.error && http.http_status === 0) return { health_status: 'unhealthy' as const, http_status: 0, latency_ms: http.latency_ms, message: http.error };
    if (http.http_status === 401 || http.http_status === 403) return { health_status: 'unhealthy' as const, http_status: http.http_status, latency_ms: http.latency_ms, message: `Anthropic auth rejected (HTTP ${http.http_status}).` };
    return { health_status: http.http_status >= 500 ? ('degraded' as const) : ('healthy' as const), http_status: http.http_status, latency_ms: http.latency_ms, message: `Anthropic endpoint verified in ${http.latency_ms}ms.` };
  }
}

export class MockSandboxAdapter implements AiProviderAdapter {
  readonly vendorType = 'mock_sandbox';
  private static readonly SUPPORTED: AiCategory[] = ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal'];

  getCapabilityMatrix(): AdapterCapabilityMatrix {
    return {
      vendor_type: 'mock_sandbox',
      display_name: 'HACOS Deterministic Sandbox Adapter',
      supported_categories: MockSandboxAdapter.SUPPORTED,
      unsupported_categories: [],
      supports_tool_calling: true,
      supports_structured_output: true,
      supports_async_polling: true,
      supports_provider_cost_reporting: true,
      auth_modes: ['none', 'bearer'],
    };
  }

  validateRequest(_model: AiModelRecord, request: AiGatewayRequest) {
    if (!MockSandboxAdapter.SUPPORTED.includes(request.category)) {
      return { code: 'CAPABILITY_NOT_SUPPORTED', message: `Unsupported category '${request.category}'.` };
    }
    return null;
  }

  async execute(_provider: AiProviderRecord, model: AiModelRecord, request: AiGatewayRequest): Promise<NormalizedAiResponse> {
    const taskUuid = crypto.randomUUID();
    const sim = String(request.simulate_error || '').toLowerCase();
    if (sim === '429' || sim === 'rate_limit') {
      return baseFail(this.vendorType, request.category, 'AI_RATE_LIMITED', 'Simulated sandbox rate limit (429).', 429, 12, true, 1);
    }
    if (sim === '503' || sim === 'unavailable') {
      return baseFail(this.vendorType, request.category, 'AI_PROVIDER_ERROR', 'Simulated sandbox service unavailable (503).', 503, 18, true, 1);
    }
    if (request.category === 'video') {
      return {
        ok: true, vendor_type: this.vendorType, category: 'video', status: 'processing', progress: 25,
        task_uuid: taskUuid, output_text: '', tool_calls: [], media: [],
        input_tokens: 0, output_tokens: 0, media_units: 1, actual_cost_usd: 0.05,
        cost_basis: 'provider_reported', latency_ms: 15, http_status: 200, finish_reason: 'processing',
      };
    }
    const isImg = request.category === 'image';
    const prompt = String(request.prompt || 'Sandbox test prompt').trim();
    return {
      ok: true,
      vendor_type: this.vendorType,
      category: request.category,
      status: 'completed',
      task_uuid: taskUuid,
      output_text: isImg ? '' : `[Sandbox:${model.display_name}] Normalized response for: ${prompt.slice(0, 120)}`,
      tool_calls: [],
      media: isImg ? [{ kind: 'image', uuid: taskUuid, base64_data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }] : [],
      input_tokens: Math.max(16, Math.ceil(prompt.length / 4)),
      output_tokens: isImg ? 0 : 48,
      media_units: isImg ? 1 : 0,
      actual_cost_usd: 0.0005,
      cost_basis: 'provider_reported',
      latency_ms: 10,
      http_status: 200,
      finish_reason: 'stop',
    };
  }

  async pollTask(_p: AiProviderRecord, _m: AiModelRecord, taskUuid: string): Promise<NormalizedAiResponse> {
    return {
      ok: true, vendor_type: this.vendorType, category: 'video', status: 'completed', progress: 100,
      task_uuid: taskUuid, output_text: '', tool_calls: [],
      media: [{ kind: 'video', uuid: taskUuid, url: 'https://example.invalid/sandbox-video.mp4' }],
      input_tokens: 0, output_tokens: 0, media_units: 1, actual_cost_usd: 0.05,
      cost_basis: 'provider_reported', latency_ms: 8, http_status: 200, finish_reason: 'stop',
    };
  }

  async healthCheck() {
    return { health_status: 'healthy' as const, http_status: 200, latency_ms: 5, message: 'Sandbox adapter healthy (no external call).' };
  }
}

export function resolveAdapter(vendorType: string): AiProviderAdapter {
  switch (String(vendorType || '').toLowerCase().trim()) {
    case 'runware':
      return new RunwareAiAdapter();
    case 'google_gemini':
      return new GeminiAiAdapter();
    case 'anthropic':
      return new AnthropicAiAdapter();
    case 'mock_sandbox':
      return new MockSandboxAdapter();
    default:
      return new OpenAiCompatibleAdapter();
  }
}

export function listAdapterCapabilities(): AdapterCapabilityMatrix[] {
  return [
    new RunwareAiAdapter().getCapabilityMatrix(),
    new GeminiAiAdapter().getCapabilityMatrix(),
    new OpenAiCompatibleAdapter().getCapabilityMatrix(),
    new AnthropicAiAdapter().getCapabilityMatrix(),
    new MockSandboxAdapter().getCapabilityMatrix(),
  ];
}
