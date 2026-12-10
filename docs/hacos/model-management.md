# Area I — Model Catalogue & Management Architecture (`docs/hacos/model-management.md`)

**Status:** Phase E + Phase F/G + **Central Model Management Parts 2–4 Implemented Locally** (`HacosAiProviderService`, `HacosCommercialService`, `AiProviderGateway`, `HacosBudgetUsageService`, `HacosAiProvidersPage.tsx`, `HacosCommercialPage.tsx`, `HacosBudgetsUsagePage.tsx`; Staging MySQL/PHP Verification Pending Deployment)

---

## 1. Design Goal: Zero Hardcoded Models or Pricing

- **Verified Baseline Reference:** Just as HambakTech stores telecom/identity service catalogs, wholesale prices, and margin safeguards in MySQL (`telecom_plans`, `service_catalogue`, `PricingSafeguardService`), HACOS stores all AI providers, models, cost snapshots, capabilities, routing rules, and staff/AI assignments in MySQL (`hacos_ai_providers`, `hacos_ai_models`, `hacos_provider_cost_snapshots`, `hacos_ai_routing_rules`, `hacos_staff_model_assignments`).
- **Zero Hardcoding:** Discovering upstream models (e.g., Runware `modelSearch`), verifying schemas/capabilities, recording immutable cost snapshots, assigning models to departments/roles/human staff/AI employees, and updating budgets requires **zero code deployments** and zero invented prices.

---

## 2. Model Catalogue & Cost Lineage Specification (`hacos_ai_models` & `hacos_provider_cost_snapshots`)

| Field / Group | Specification & Constraints |
|---|---|
| **Provider & Discovery** | `provider_id` (FK → `hacos_ai_providers.id`), `provider_sync_source`, `discovery_metadata_json`, `last_synced_at`. Supports paginated discovery via `POST /api/v1/hacos/commercial/providers/:id/discover-models`. |
| **Model Identity** | `provider_model_id` (exact upstream API identifier, e.g., Runware AIR ID or vendor slug) + internal UUID `id`. |
| **Capabilities & Schema** | `capabilities_json`, `model_schema_json`, `supported_parameters_json`, `input_modalities_json`, `output_modalities_json`, `supports_structured_output`, plus explicit verification columns (`capabilities_verified`, `capabilities_verified_at`, `capabilities_verified_by`, `capability_source`) updated via `POST /api/v1/hacos/models/:id/verify-capabilities`. |
| **Context & Limits** | `context_window_tokens`, `max_input_tokens`, `max_output_tokens`, `rpm_limit`, `tpm_limit`, `daily_request_limit`, `monthly_request_limit`. |
| **Pricing & Snapshots** | `pricing_unit`, `input_cost_usd`, `output_cost_usd`, `unit_cost_usd`, `pricing_source`, `pricing_source_url`, `pricing_verified`, `pricing_verified_at`, `pricing_version`. Every pricing update appends an immutable record in `hacos_provider_cost_snapshots` queryable via `GET /api/v1/hacos/commercial/models/:id/cost-snapshots`. **Never invented; unverified zero rates record `cost_basis = 'unknown'`.** |
| **Availability & Health** | `health_status` (`healthy|degraded|down|unknown`), `last_health_check_at`, `last_health_message`, `consecutive_failures`, `avg_latency_ms`, `total_requests`, `total_failures`. |
| **Staff Assignments** | `hacos_staff_model_assignments` binds `(scope_type: department|role|human_user|ai_employee, scope_id, primary_model_id, fallback_model_id, daily_request_limit, monthly_request_limit, workflow_stage, activation_readiness_json, staff_selection_reason)`. |
| **Usage Telemetry Lineage** | Every row in `hacos_ai_usage_logs` and `hacos_ai_gateway_jobs` records `provider_id`, `model_id`, `cost_snapshot_id`, `pricing_version`, `pricing_basis`, `pricing_source`, `usage_units`, `usage_unit_type`, and `cost_usd`. |

---

## 3. CEO-Controlled 10-Step Workflow, Precedence & Governance Rules

1. **10-Stage Activation Workflow (`HacosCommercialService::TEN_STEP_WORKFLOW_STAGES`):**
   `provider_ready` → `catalogue_synced` → `model_discovered` → `schema_inspected` → `cost_verified` → `department_assigned` → `employee_assigned` → `ai_employee_assigned` → `budget_configured` → `activated`.
   Activating a staff/AI assignment verifies provider health/readiness, model availability, capability/schema metadata, verified pricing/cost snapshot, and configured budget/limits before transitioning `status = 'active'`.
2. **Gateway Precedence (`AiProviderGateway::buildRoutingPlan()` & Express `gateway.ts`):**
   Active `hacos_staff_model_assignments` are resolved in strict specificity order before routing rules and department policies:
   `human_user` → `ai_employee` → `role` → `department` → `hacos_ai_routing_rules` → `hacos_department_model_policies`.
   Both `daily_request_limit` and `monthly_request_limit` on matching assignments are enforced before dispatch.
3. **Cost-Verified Gate (Mirrors `PricingSafeguardService`):** Missing vendor cost fields never invent fallback pricing (`pricing_verified = 0`, `cost_basis = 'unknown'`).
4. **Atomic Budget & Idempotency Safety:** Pre-flight `SELECT ... FOR UPDATE` reservations (`hacos_budget_reservations`), `idempotency_key` deduplication, failover cost delta checks, and post-reconciliation delta syncs keep `hacos_budgets.reserved_usd` and `spent_actual_usd` consistent.

---

## 4. Component Quality Profile
- **Communicates With:** `AiProviderGateway` (runtime lookup, staff assignment resolution, usage lineage logging), `HacosCommercialService` (discovery, cost snapshots, staff bindings), `HacosBudgetUsageService` (atomic reservations & usage ledger), `AdminAuditService` / `hacos_audit_events`.
- **Permissions Required:** `hacos.models.view` / `hacos.commercial.view` to inspect; `hacos.models.manage` / `hacos.commercial.manage` (CEO / authorized admins) to verify capabilities, record snapshots, or assign staff models.
- **Verification Status:** Verified locally via `scripts/tests/hacos_central_model_catalog.test.ts` (`3/3 PASS`), `hacos_phase_f_gateway.test.ts` (`7/7 PASS`), and `hacos_phase_g_routing.test.ts` (`7/7 PASS`). Live Runware model discovery & staging DB migration execution await staging deployment.

