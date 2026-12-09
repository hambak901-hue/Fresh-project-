# Area H — Centralized AI Provider Gateway (`docs/hacos/ai-provider-gateway.md`)

**Status:** Phase B Architecture Design Specification

---

## 1. Purpose & Pattern Alignment

- **Verified Existing Pattern:** HambakTech already decouples telecom/identity vendors behind `ServiceProviderAdapterInterface` and routes/fails over via `ProviderManager` + `ServiceAvailabilityService`.
- **HACOS Gateway (`AiProviderGateway`):** Applies the exact same provider-agnostic adapter pattern to generative AI and media models so **no department workflow, AI employee, or controller ever couples to a single AI vendor's SDK or payload format**.

---

## 2. Multi-Provider & Modality Evaluation

| Provider / Category | Verified / Evaluated Role | Capability Boundaries (Unassumed Until Verified) | Gateway Integration Strategy |
|---|---|---|---|
| **Runware** | Specialized high-speed image/media generation API | Evaluated strictly for **Image** generation/inpainting/upscaling (`image` category). **Not assumed** for general text reasoning, embeddings, or audio unless verified via official Runware model registry. | `RunwareAiAdapter` implements `generateImage(AiMediaRequest)`; outputs downloaded/scanned and stored in private/signed storage (never raw external temp URLs persisted indefinitely). |
| **Google Gemini (`@google/genai` pattern / REST)** | Primary multimodal text, structured JSON, reasoning, vision, embeddings, audio | Verified existing `GEMINI_API_KEY` key slot in `.env.example` & `@google/genai ^2.4.0` in `package.json`; PHP backend uses official Gemini REST API (`generativelanguage.googleapis.com`) over cURL (zero Node runtime dependency in production PHP). | `GeminiAiAdapter` implements `generateText`, `generateJson`, `embed`, `transcribeAudio`. |
| **OpenAI / OpenAI-Compatible** | Redundant failover for text, structured outputs, embeddings, TTS/STT, images | Capability flags, token limits, and pricing MUST be verified against live provider docs and stored per-model in `hacos_ai_models`—never hardcoded. | `OpenAiCompatibleAdapter` supporting OpenAI or self-hosted/enterprise OpenAI-schema endpoints. |
| **Anthropic (Claude)** | High-accuracy analysis, code/policy review fallback | Text/vision/tool-use only (no native image generation or embeddings assumed). | `AnthropicAiAdapter` behind unified `AiTextRequest` → `AiTextResponse` mapper. |
| **Audio (TTS / STT) Providers** | Voice alerts, Academy audio lessons, support transcription | Separated into explicit `audio_tts` and `audio_stt` capability contracts so adapters advertise exact MIME/duration limits. | Dedicated `AudioCapabilityInterface` adapter methods with binary size & format validation. |
| **Embedding Providers** | Corporate knowledge chunk vectorization | Must pin `embedding_model_id` + `dimensions` per knowledge index version so swapping embedding vendors triggers controlled re-indexing rather than silent cosine mismatch. | `embed(array $texts, string $modelId): AiEmbeddingResponse`. |

---

## 3. AI Provider Gateway Architecture Diagram (Deliverable 5)

```mermaid
flowchart LR
    Caller["AI Employee Orchestrator / Knowledge Indexer / Marketing Draft"] -->|"Standard AiRequest"| Val["1. Request & Budget Validator\n(Schema, Token Cap, Dept Scope)"]
    Val --> Router["2. Capability & Health Router\n(Primary/Fallback Model + Circuit Breaker)"]
    Router --> RL["3. Rate Limiter & Concurrency Guard\n(Provider RPM/TPM + Tenant Quota)"]
    RL --> Auth["4. Credential Resolver\n(.env / AES-256 Encrypted Registry)"]

    Auth -->|"Capability Adapter"| AdGemini["GeminiAiAdapter"]
    Auth -->|"Capability Adapter"| AdRunware["RunwareAiAdapter (Image)"]
    Auth -->|"Capability Adapter"| AdOpenAI["OpenAiCompatibleAdapter"]
    Auth -->|"Capability Adapter"| AdAnthropic["AnthropicAiAdapter"]
    Auth -->|"Capability Adapter"| AdFuture["FutureProviderAdapter"]

    AdGemini & AdRunware & AdOpenAI & AdAnthropic & AdFuture -->|"HTTPS TLS 1.2+ Timeout"| Ext["External AI Provider APIs"]

    Ext --> Norm["5. Response Normalizer & Sanitizer\n(Standard AiResponse, Strip Raw Secrets)"]
    Norm --> Meter["6. Usage, FX & Cost Ledger\n(hacos_ai_usage_logs + hacos_budgets)"]
    Norm --> Audit["7. Audit Bridge\n(AdminAuditService + hacos_audit_events)"]
```

---

## 4. Gateway Mechanics & Contract Guarantees (Deliverable 14 Part)

### 4.1 Standardized Interface (`AiProviderAdapterInterface`)
- `getProviderCode(): string`
- `getSupportedModalities(): array` (`text`, `image`, `audio_tts`, `audio_stt`, `embedding`)
- `healthCheck(): array` (`HEALTHY | DEGRADED | DOWN`, `latency_ms`)
- `invokeText(AiTextRequest $req): AiTextResponse`
- `invokeImage(AiMediaRequest $req): AiMediaResponse`
- `invokeAudio(AiAudioRequest $req): AiAudioResponse`
- `embed(AiEmbeddingRequest $req): AiEmbeddingResponse`
- `estimateCostUsd(string $modelId, int $inTokens, int $outTokens, array $mediaUnits = []): float`

### 4.2 Operational Controls
1. **Authentication & Key Isolation:** Provider keys are read from server `.env` or `Hambak\Core\Encryption::decrypt()` stored in `hacos_ai_providers.api_key_encrypted`. Keys are **never** returned by API responses, logged, or visible in React admin forms (masked `••••1234` only).
2. **Request Validation:** Validates model capability match, prompt byte/token ceiling, allowed MIME types, `temperature` bounds, and JSON schema format before outbound HTTP calls.
3. **Timeouts & Retries:** Bounded cURL connect timeout (`5s`) and read timeout (`30s`–`60s` per modality, `<= 45s` inside PHP-FPM HTTP requests; longer jobs run via worker queue). Retries ONLY transient network/`429`/`502`/`503`/`504` errors (`max 2 retries`, exponential backoff + jitter), never retrying non-idempotent side effects blindly.
4. **Rate Limiting:** Tracks per-provider RPM/TPM and per-department concurrency counters to prevent cascading `429` throttling.
5. **Failover:** If primary model's circuit breaker is `OPEN` (e.g., ≥ 5 consecutive 5xx/timeouts in 3 min) or returns transient availability errors, `AiProviderGateway` fails over ONLY to the employee/task's approved `fallback_model_id` that supports **all required capabilities** (e.g., structured JSON output) and respects department compliance rules (e.g., data-residency flag).
6. **Usage, Cost & Audit Logging:** Every single call (success or failure) writes `hacos_ai_usage_logs` (`provider_id`, `model_id`, `employee_id`, `task_id`, `input_tokens`, `output_tokens`, `media_units`, `cost_usd`, `fx_rate`, `cost_local`, `latency_ms`, `http_status`, `request_id`) and decrements `hacos_budgets` atomically.

---

## 5. Component Quality Profile
- **Data Owned:** `hacos_ai_providers`, `hacos_ai_usage_logs`, provider circuit-breaker state (`hacos_provider_health`).
- **Permissions Required:** Outbound gateway callable only by internal PHP orchestration (`HacosAgentOrchestrator`, `HacosKnowledgeIndexer`); configuration changes require `hacos.integrations.manage` + Tier 4 CEO approval for key rotation.
- **Error Handling & Testing:** Normalizes provider errors into safe codes (`AI_RATE_LIMITED`, `AI_PROVIDER_DOWN`, `AI_CONTENT_FILTERED`, `AI_BUDGET_EXCEEDED`); tested via deterministic mock adapter stubs (`MockAiAdapter`) simulating latency spikes, `429`, `500`, malformed JSON, and failover.
