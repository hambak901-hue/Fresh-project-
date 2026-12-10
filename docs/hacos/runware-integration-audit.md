# Runware Official API Verification & Integration Audit (Phase F)

**Audit Date:** 2026-12-10  
**Target Provider:** Runware (`https://api.runware.ai/v1`)  
**Status:** Verified against official Runware API documentation (`runware.ai`) before implementation.

---

## 1. Verified Runware API Capabilities & Constraints

| Dimension | Verified Runware Specification | HambakTech Gateway Rule |
|---|---|---|
| **Transport & Endpoint** | Stateless HTTPS REST endpoint `POST https://api.runware.ai/v1` accepting a JSON **array** of task objects (WebSocket `wss://ws-api.runware.ai/v1` also exists for persistent clients). | PHP 8.3 and Express server-side adapters use **HTTPS POST** to `https://api.runware.ai/v1` over TLS 1.2+ with SSRF IP/host validation. |
| **Authentication** | `Authorization: Bearer <RUNWARE_API_KEY>` header (preferred for REST so payloads remain credential-free), or `{"taskType": "authentication", "apiKey": "..."}` leading task object. | Store key encrypted via `Encryption::encryptSecret()` (PHP) / AES-256-GCM (Express) or in server `RUNWARE_API_KEY` env var. Never expose to frontend or logs. |
| **Task Envelope** | Every request is a JSON array of tasks, each requiring a unique UUIDv4 `taskUUID` and `taskType`. Responses return `{ "data": [...], "errors": [...] }` echoing `taskType` and `taskUUID`. | Adapter generates a fresh UUIDv4 `taskUUID` per task and verifies echoed `taskUUID` on normalization. |
| **Supported Models** | AIR model identifiers (e.g., `runware:101@1`, `bfl:flux@3-image-klein`, `minimax:m3@0`, Kling video models, `auto` router). | Models remain **DB-driven** (`hacos_ai_models.provider_model_id`) — zero hardcoded model selection in workflows. |
| **Image (`imageInference`)** | Text-to-image, image-to-image, inpainting, outpainting, control nets. Inputs: `positivePrompt`, `negativePrompt`, `width`, `height`, `steps`, `CFGScale`, `numberResults`, `outputFormat` (`JPG`, `PNG`, `WEBP`), `outputType` (`URL`, `base64Data`, `dataURI`), `includeCost`. | Validated dimensions (128–2048px, multiples of 64), steps (1–100), batch count (1–4). Defaults to `base64Data` or immediate retrieval because output URLs are short-lived. |
| **Video (`videoInference`)** | Text-to-video / image-to-video with `positivePrompt`, `duration`, `width`, `height`, `deliveryMethod: "async"`. Long-running tasks return `status: "processing"` + `progress`, retrieved via `getResponse` polling (`videoUUID`, `videoURL`). | Gateway normalizes `"processing"` responses with `task_uuid` + exposes `/api/v1/hacos/gateway/poll` (`getResponse`) so HTTP requests never hang past FPM timeouts. |
| **Text LLMs (`textInference`)** | Supported for LLM models via `messages` (`role`, `content`), `settings` (`maxTokens`, `temperature`), `responseFormat`, and `tools` (OpenAI-style function schemas returning `message.tool_calls` and `finishReason: "tool_calls"`). Supports `deliveryMethod: "sync"` and SSE streaming. | Enabled ONLY when the selected `hacos_ai_models` row has `category IN ('text','multimodal')` and capability verification (`supports_tool_calling` checked before sending `tools`). |
| **Audio (`audioInference`)** | Text-to-speech / audio generation (`positivePrompt`, `settings.voice`, `settings.speed`) returning `audioUUID` and `audioURL`. | Supported for `audio_tts` only; **NOT assumed** for Speech-to-Text (`audio_stt`). |
| **Tool Calling Support** | Supported in `textInference` (`tools` + `message.tool_calls` + `finishReason: "tool_calls"`). Not applicable to image/video/audio models. | Gateway strictly rejects `tools` requests if `model.supports_tool_calling === false` or category is `image`/`video`/`audio_tts`. |
| **Unsupported / Unassumed Capabilities** | Vector embeddings (`embedding`) and Speech-to-Text (`audio_stt`) are **not assumed** to be supported on Runware's standard inference tasks. | `RunwareAiAdapter` explicitly rejects `embedding` and `audio_stt` with `CAPABILITY_NOT_SUPPORTED`; route those to `GeminiAiAdapter` or `OpenAiCompatibleAdapter`. |
| **Rate Limits & Concurrency** | Queue-based fair capacity scheduling per organization/model. Overload yields HTTP `429 Too Many Requests` (`Retry-After` header / `retryAfter` body field), `503 Service Unavailable`, or `504 Gateway Timeout`. Sync HTTP calls running > 120s return `status: "processing"`. | Gateway tracks local per-provider RPM counters, respects `retryAfter` / `Retry-After` (`min 1s, max 30s`), limits retries (`max 2` ONLY when `retryable` or `429`/`502`/`503`/`504`), and fails over to approved fallback models. |
| **Pricing & Cost Tracking** | Pay-as-you-go prepaid credits (no subscription minimum). Sending `"includeCost": true` returns exact USD `"cost"` per task in the response payload. | Adapter always sends `"includeCost": true` and records `actual_cost_usd` (`cost_basis = 'provider_reported'`) alongside `estimated_cost_usd` in `hacos_ai_usage_logs` and `hacos_budgets`. |
| **Usage Limits & Budgets** | Organization-level credit balance + model queue capacity. | HambakTech enforces `hacos_budgets` (`global`, `department`, `ai_employee`, `provider`, `model`) **before** any outbound Runware API call is dispatched. |
| **Data Handling & Privacy** | Standard mode stores generated URLs temporarily (short TTL, ~60s default or shorter under strict policies). Enterprise Zero Data Retention (`zdr: true` on eligible models) processes prompts/inputs in memory and discards immediately. | Default image output to `base64Data` (or immediate download before TTL expiry), mark ZDR in `data_retention_policy`, and never log raw API keys or sensitive user PII in usage logs. |

---

## 2. Multi-Provider Adapter Architecture

Every AI provider adapter implements a single normalized gateway contract so AI employees and department workflows never depend on Runware, Gemini, OpenAI, or Anthropic payloads:

- `runware` → `RunwareAiAdapter` (`image`, `video`, `text`, `audio_tts`, async `getResponse`)
- `google_gemini` → `GeminiAiAdapter` (`text`, `multimodal`, `embedding`, `audio_stt`, tool calling)
- `openai_compatible` → `OpenAiCompatibleAdapter` (`text`, `multimodal`, `image`, `embedding`, `audio_tts`, tool calling)
- `anthropic` → `AnthropicAiAdapter` (`text`, `multimodal`, tool calling)
- `mock_sandbox` → `MockAiAdapter` (deterministic sandbox test adapter supporting retry/failover simulation)
