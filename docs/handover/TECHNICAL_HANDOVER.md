# HAMBAK HOCOS — Technical Handover

## Scope
This upgrade activates and hardens the **existing** HAMBAK HOCOS architecture without rebuilding modules, deleting existing records, modifying customer wallet balances, altering selling prices, or creating a `supervisor` role.

## Runtime & Deployment Layout
- **Domain**: `https://hambaktech.com.ng`
- **Document Root**: `/home/qfqzpeqx/public_html`
- **Dual Backend Mirrors (kept byte-identical)**:
  - `/home/qfqzpeqx/public_html/api/`
  - `/home/qfqzpeqx/public_html/backend/`
- **PHP / MySQL**: PHP `8.3.38`, MySQL `8.0.42` (`max_user_connections = 15`)
- **Cron Entrypoint**: `backend/cron/hacos_worker.php` (requires `CRON_SECRET` or `HACOS_CRON_SECRET` in environment; uses `flock()` and replay protection)

## Key Enhancements Added
1. **Dynamic OpenAI Integration (`HAMBAK-HOCOS-PRODUCTION`)**
   - `backend/services/Hacos/Adapters/OpenAiCompatibleAdapter.php`:
     - Dynamic `GET /v1/models` discovery via `listModels()` + `classifyOpenAiModelId()`.
     - Reasoning model support (`o1`, `o3`, `o4`, `gpt-5*`) using `max_completion_tokens` without `temperature`.
     - Explicit error taxonomy: `AI_INSUFFICIENT_CREDITS`, `AI_MODEL_NOT_FOUND`, `AI_AUTH_ERROR`, `AI_RATE_LIMITED`, `AI_PROVIDER_ERROR`.
   - `backend/services/Hacos/HacosAiProviderService.php`:
     - `syncProviderModels()` persists discovered models with `pricing_verified = 0` and `capabilities_verified = 0` until manually reviewed.
     - `hydrateModelRow()` computes `effective_health_status`, `effective_availability_status`, `effective_health_reason`, and `blocked_by_provider` from the parent provider's status, health, and circuit breaker state.
   - Route: `POST /api/v1/hacos/providers/:id/sync-models` (RBAC: `hacos.providers.manage`).
   - Env fallback: `AiProviderGateway::resolveProviderSecret()` uses `OPENAI_API_KEY` if the encrypted DB secret is empty.

2. **Structured Audit Issues, 13-Field Handovers & Recommendations**
   - Additive migration: `backend/database/migrations/2026_12_hacos_knowledge_issues_handover_upgrade.sql` (+ `_rollback.sql`)
   - Tables added:
     - `hacos_audit_issues` (strict evidence gate: cannot set `verified`/`closed` without >= 12 chars of `verification_evidence`)
     - `hacos_task_handovers` (`validateHandoverPayload()` enforces objective, completed work, evidence array, affected resources array, tests performed, recommended next action)
     - `hacos_recommendations` (strictly CEO-reviewable; decisions require `hacos.approvals.decide`)
   - Service/Controller: `HacosGovernanceOpsService.php` & `HacosGovernanceOpsController.php`
   - Routes under `/api/v1/hacos/governance/`: `audit-issues`, `handovers`, `recommendations`.

3. **Command Centre & AI Management UI**
   - `HacosCommandCentrePage.tsx`: Widget 8 displays effective healthy / blocked / degraded models; added live cards for Workforce Readiness, Audit Issues (A–F), Handovers & Proposals, and Automation & Cron (`CRON_SECRET` honestly shown when unset); added `Audit Issues & Governance` tab (`HacosGovernanceOpsTab.tsx`).
   - `HacosAiProvidersPage.tsx`: Added **Sync Models** button, OpenAI cost-protection banner (`$100` budget ≠ free credit), and honest `Blocked by provider` badges.
   - `HacosAiEmployeesPage.tsx`: Shows honest `Model Blocked` badge when `primary_model_id` is unset or bound to an unhealthy/paused provider.

4. **Idempotent Activation Seed**
   - `backend/database/seeds/hacos_directive_activation_seed.php` (`HacosDirectiveActivationSeed::run($db, null)`):
     - Imports **25 real audit issues** (`AUD-2026-A01..F01`, none falsely marked fixed).
     - Publishes **9 versioned Company Knowledge Foundation docs** (`KB-FOUND-001..009`) + chunks alongside existing docs.
     - Enriches all **75 existing AI employees** in place (`UPDATE`, zero deletions, preserves `login_blocked = 1`).
     - Queues **5 proactive recommendations** (`REC-2026-001..005`, `status = 'proposed'`).

## Security Safeguards
- No API keys, passwords, or secrets stored in frontend, logs, or git.
- Parameterized SQL statements throughout all services.
- RBAC enforcement on every endpoint + append-only SHA-256 audit events on every governance mutation.
- `direct_wallet_mutation` and `modify_system_credentials` remain hard-disabled.
