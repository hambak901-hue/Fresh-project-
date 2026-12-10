# Area I — Model Catalogue & Management Architecture (`docs/hacos/model-management.md`)

**Status:** Phase E Implemented Locally (`HacosAiProviderService`, `hacos_ai_models`, `hacos_department_model_policies`, `HacosAiProvidersPage.tsx`; zero hardcoded AI model slugs or pricing)

---

## 1. Design Goal: Zero Hardcoded Models or Pricing

- **Verified Baseline Reference:** Just as HambakTech stores telecom/identity service catalogs, wholesale prices, and margin safeguards in MySQL (`telecom_plans`, `service_catalogue`, `PricingSafeguardService`), HACOS stores all AI providers, models, pricing schedules, capabilities, and employee bindings in MySQL (`hacos_ai_providers`, `hacos_ai_models`, `hacos_employee_model_assignments`).
- **Zero Hardcoding:** Adding a new model, deprecating an old version, adjusting token pricing, or changing an employee's primary/fallback model requires **zero code deployments**—authorized admins manage entries via `/api/v1/hacos/models` (backed by audit logs & pricing validation).

---

## 2. Model Catalogue Data Specification (`hacos_ai_models`)

| Field / Group | Specification & Constraints |
|---|---|
| **Provider** | `provider_id` (FK → `hacos_ai_providers.id`), `country_residency_policy` (optional region tag). |
| **Model ID** | `provider_model_id` (exact upstream API identifier, e.g., vendor model slug) + internal UUID `id`. |
| **Model Name** | `display_name`, `version_tag`, `release_notes`. |
| **Category** | `ENUM('text','image','audio_tts','audio_stt','embedding','multimodal')`. |
| **Supported Capabilities** | `capabilities_json`: `{ "json_schema": bool, "tool_calling": bool, "vision": bool, "streaming": bool, "max_batch_size": int }`. |
| **Context Limits** | `context_window_tokens` (`INT UNSIGNED`), verified against provider documentation. |
| **Input / Output Limits** | `max_input_tokens`, `max_output_tokens`, `max_image_resolution`, `max_audio_seconds`. |
| **Pricing Configuration** | `pricing_unit` (`per_1m_tokens`, `per_image`, `per_minute`, `per_1k_chars`), `input_cost_usd` (`DECIMAL(12,6)`), `output_cost_usd` (`DECIMAL(12,6)`), `unit_cost_usd`, `pricing_verified_at`, `pricing_source_url`. **Never invented; unverified pricing marks model `unverified_cost` and blocks production activation.** |
| **Availability & Health** | `availability_status` (`available`, `degraded`, `outage`, `rate_limited`, `deprecated`), `last_health_check_at`, `avg_latency_ms`. |
| **Lifecycle Status** | `status` (`draft`, `active`, `paused`, `retired`). |
| **Performance Metrics** | `rolling_error_rate_pct`, `rolling_p95_latency_ms`, `avg_cost_per_task_usd`, `eval_quality_score` (from `hacos_ai_usage_logs`). |
| **Department Restrictions** | `allowed_department_ids_json` (NULL = company-wide, or explicit allowlist e.g., Image models restricted to `MKT`/`ACAD`), `max_data_classification` (`public`, `internal`, `confidential`, `restricted`). |
| **Employee Assignments** | Separate table `hacos_employee_model_assignments` mapping `(employee_id, task_type, primary_model_id, fallback_model_id, temperature, max_tokens_cap)`. |

---

## 3. Model Selection, Cost & Governance Rules

1. **Cost-Verified Gate (Mirrors `PricingSafeguardService`):** A model cannot transition from `draft` to `active` unless `pricing_verified_at` is set, pricing rates are non-negative, and `context_window_tokens` / `max_output_tokens` are populated.
2. **Classification & Compliance Filtering:** Sensitive departments (`FIN`, `COMP`, `HR`) may only bind models whose provider profile passes Compliance approval (`data_retention_policy = zero_training` / enterprise privacy verified).
3. **Safe Deprecation & Hot Swap:** Retiring a model checks active `hacos_employee_model_assignments`; if employees depend on it, the UI requires selecting a replacement `primary_model_id` atomically before disabling, preserving historical `hacos_ai_usage_logs` untouched.
4. **Tiered Cost Governance:**
   - Routine triage/classification/summarization defaults to low-cost fast models.
   - Complex Chief of Staff synthesis or legal/compliance audits route to high-reasoning models with tighter `max_daily_runs` and `max_cost_per_run_usd`.
   - Image generation (`Runware`) enforces per-department monthly image unit caps.

---

## 4. Component Quality Profile
- **Communicates With:** `AiProviderGateway` (runtime lookup + health updates), `HacosAgentOrchestrator` (model resolution), `AdminAuditService` (diffs every model/price change).
- **Permissions Required:** `hacos.models.read` to view; `hacos.models.manage` (Human Admin/CTO/CEO) to register or assign; Tier 4 CEO approval if elevating a model's data classification ceiling or monthly spend limit above preset thresholds.
- **Monitoring & Testing:** Periodic health probe cron checks active model endpoints and updates `availability_status` + `rolling_p95_latency_ms`; unit tests verify cost calculation precision (`DECIMAL(12,6)`) and classification enforcement.
