# Area H — Centralized AI Provider Gateway & Model Routing (`docs/hacos/ai-provider-gateway.md`)

**Status:** Phase F & Phase G Implemented (`RunwareAiAdapter`, `OpenAiCompatibleAdapter`, `GeminiAiAdapter`, `AnthropicAiAdapter`, `MockAiAdapter`, `AiAdapterRegistry`, `AiProviderGateway` + Express preview parity, HKDF + AES-256-GCM AEAD secret storage, SSRF private-IP blocking, circuit breakers `hacos_ai_provider_circuits`, job/async polling ledger `hacos_ai_gateway_jobs`, task/department/employee routing engine `hacos_ai_routing_rules`, per-model health & request limits, and budget/limit alerts `hacos_budget_alerts`). See `docs/hacos/runware-integration-audit.md` for official Runware API verification details.

---

## 1. Purpose & Pattern Alignment

- **Verified Existing Pattern:** HambakTech already decouples telecom/identity vendors behind `ServiceProviderAdapterInterface` and routes/fails over via `ProviderManager` + `ServiceAvailabilityService`.
- **HACOS Gateway (`AiProviderGateway`):** Applies the exact same provider-agnostic adapter pattern to generative AI and media models so **no department workflow, AI employee, or controller ever couples to a single AI vendor's SDK or payload format**.

---

## 2. Multi-Provider & Modality Evaluation

| Provider / Category | Verified / Evaluated Role | Capability Boundaries (Unassumed Until Verified) | Gateway Integration Strategy |
|---|---|---|---|
| **Runware (`https://api.runware.ai/v1`)** | Unified task-array media & inference gateway (`image`, `video`, `text`, `audio_tts`) | Supports `imageInference` (128–2048px, multiples of 64), async `videoInference` (`getResponse` polling), `textInference` (with model-gated `tools` + `responseFormat`), and `audioInference` with `includeCost: true`. **Does NOT support `embedding` or `audio_stt`**—adapter explicitly rejects those with `CAPABILITY_NOT_SUPPORTED`. Output URLs have short TTL (~60s or less under ZDR), so images default to `base64Data` and external URLs are flagged `url_ephemeral_ttl_warning`. | `RunwareAiAdapter` (`backend/services/Hacos/Adapters/RunwareAiAdapter.php` & `server/services/aiGateway/runwareAdapter.ts`). |
| **Google Gemini (`generativelanguage.googleapis.com/v1beta`)** | Primary text, structured JSON, multimodal reasoning, embeddings, STT | Supports `text`, `multimodal`, `embedding`, `audio_stt`. Uses `x-goog-api-key` or query key over TLS; does not execute Runware video tasks. | `GeminiAiAdapter` implements `execute` (`generateContent` / `embedContent`) and `healthCheck`. |
| **OpenAI / OpenAI-Compatible** | Redundant failover for `text`, `multimodal`, `image`, `embedding` | Capability flags (`supports_tool_calling`, `supports_structured_output`), token limits, and USD pricing are stored per-model in `hacos_ai_models`—never hardcoded or invented. | `OpenAiCompatibleAdapter` supporting `/chat/completions`, `/images/generations`, `/embeddings`. |
| **Anthropic (`/v1/messages`)** | High-accuracy analysis, code/policy review fallback (`text`, `multimodal`) | Text/multimodal & tool-use only (no native image, video, audio, or embedding). Sends `x-api-key` and `anthropic-version: 2023-06-01`. | `AnthropicAiAdapter` behind unified normalized request/response contract. |
| **Deterministic Sandbox (`MockAiAdapter`)** | Offline integration testing & simulated failure injection | Deterministic normalized outputs across all categories, plus simulated `429` / `503` and async `video` polling for retry/failover/CI tests without spending credits. | `MockAiAdapter` / `MockSandboxAdapter`. |

---

## 3. AI Provider Gateway Architecture Diagram (Deliverable 5)

```mermaid
flowchart LR
    Caller["AI Employee Orchestrator / Admin Gateway Sandbox"] -->|"Normalized AiGatewayRequest"| Val["1. Request, Limit & Budget Validator\n(Schema, Employee Request Caps, Multi-Scope Budgets & Alerts)"]
    Val --> Router["2. Task/Dept/Capability Routing Engine\n(Explicit -> Routing Rules -> AI Employee -> Dept Policy -> Default)"]
    Router --> RL["3. Model & Provider Limits + Auth Resolver\n(Model RPM/Daily/Monthly Caps + Circuit Breaker + AEAD DB Key)"]

    RL -->|"AiProviderAdapterInterface"| AdRunware["RunwareAiAdapter (Image/Video/Text/TTS)"]
    RL -->|"AiProviderAdapterInterface"| AdGemini["GeminiAiAdapter"]
    RL -->|"AiProviderAdapterInterface"| AdOpenAI["OpenAiCompatibleAdapter"]
    RL -->|"AiProviderAdapterInterface"| AdAnthropic["AnthropicAiAdapter"]
    RL -->|"AiProviderAdapterInterface"| AdMock["MockAiAdapter (Sandbox)"]

    AdRunware & AdGemini & AdOpenAI & AdAnthropic -->|"HTTPS TLS 1.2+ SSRF Guard"| Ext["External AI Provider APIs"]

    Ext --> Norm["4. Response Normalizer & Model Health Telemetry\n(Unified tokens/media/cost, latency & failure tracking)"]
    Norm --> Meter["5. Jobs, Usage & Cost Ledger\n(hacos_ai_gateway_jobs + hacos_ai_usage_logs + hacos_budgets + hacos_budget_alerts)"]
    Norm --> Audit["6. Audit Bridge\n(AdminAuditService + hacos_audit_events)"]
```

---

## 4. Gateway Mechanics & Contract Guarantees

### 4.1 Standardized Interface (`AiProviderAdapterInterface` / `AiProviderAdapter`)
- `getVendorType(): string`
- `getCapabilityMatrix(): array` (`supported_categories`, `unsupported_categories`, `supports_tool_calling`, `supports_structured_output`, `supports_async_polling`, `supports_provider_cost_reporting`, `url_retention_note`)
- `validateRequest(array $model, array $request): ?array`
- `execute(array $provider, array $model, array $request, ?string $apiKey, ?callable $httpTransport = null): array`
- `pollTask(array $provider, array $model, string $taskUuid, ?string $apiKey, ?callable $httpTransport = null): array`
- `healthCheck(array $provider, ?string $apiKey, ?callable $httpTransport = null): array`

### 4.2 Phase G — Administrator Model Catalogue, Routing Rules, Request Limits & Budget Alerts
1. **Strict Non-Invention of Capabilities & Pricing:** Registering a model defaults all pricing (`input_cost_usd`, `output_cost_usd`, `unit_cost_usd`) to `0`, tool/structured flags to `false`, and `capabilities` / `input_modalities` / `output_modalities` to `[]` unless explicitly configured by an authorized administrator.
2. **Routing Precedence (`buildRoutingPlan` / `inspectRoutingPlan`):**
   - `explicit_model` override (if supplied) -> `hacos_ai_routing_rules` sorted by specificity (`ai_employee_id`, `task_type`, `department_code`, `task_category`) and `priority` -> AI Employee `primary_model_id` / `fallback_model_id` -> `hacos_ai_department_model_policies` -> category default.
   - Supports strategies: `priority_order`, `lowest_cost`, `lowest_latency`, and `capability_match`.
   - Automatically filters unavailable/disabled/deprecated models, capability/modality mismatches, and exceeded model request caps while recording explicit `skipped_candidates` reasons for dry-run inspection (`POST /api/v1/hacos/routing/simulate`).
3. **Request & Budget Hard-Stops:**
   - Pre-execution checks enforce AI Employee `budget_daily_usd` / `budget_monthly_usd`, multi-scope `hacos_budgets` (`global`, `department`, `ai_employee`, `provider`, `model`), AI Employee `daily_request_limit` / `monthly_request_limit`, and per-model `rpm_limit` / `tpm_limit` / `daily_request_limit` / `monthly_request_limit`.
   - Emits deduplicated alerts into `hacos_budget_alerts` (`warning_threshold`, `hard_stop_blocked`, `employee_limit_exceeded`, `model_limit_exceeded`) viewable and acknowledgeable in the Budgets & Usage UI.
4. **Per-Model Health Monitoring:** Every gateway attempt updates `health_status`, `consecutive_failures` (marking `unhealthy` after repeated failures), `avg_latency_ms`, `total_requests`, and `total_failures`, alongside on-demand probes (`POST /api/v1/hacos/models/:id/health-test`).

---

## 5. Component Quality Profile
- **Data Owned:** `hacos_ai_providers`, `hacos_ai_models`, `hacos_ai_routing_rules`, `hacos_ai_department_model_policies`, `hacos_ai_provider_circuits`, `hacos_ai_gateway_jobs`, `hacos_ai_usage_logs`, `hacos_budgets`, `hacos_budget_alerts`.
- **Phase F & G Endpoints:** `GET/POST/PUT /api/v1/hacos/models`, `POST /api/v1/hacos/models/:id/health-test`, `GET/POST/PUT/DELETE /api/v1/hacos/routing-rules`, `POST /api/v1/hacos/routing/simulate`, `GET /api/v1/hacos/budgets/alerts`, `POST /api/v1/hacos/budgets/alerts/:id/ack`, `GET /api/v1/hacos/gateway/adapters`, `GET /api/v1/hacos/gateway/jobs`, `POST /api/v1/hacos/gateway/execute`, `POST /api/v1/hacos/gateway/poll`.
- **Testing & Verification:** Verified via `scripts/tests/hacos_phase_f_gateway.test.ts` and `scripts/tests/hacos_phase_g_routing.test.ts` covering non-invention defaults, task/dept/employee routing, strategy sorting, unavailable/failure failover chains, model/employee request limits, budget hard-stops & alert generation, and SQL/UI invariants.

