# 20 — Phase 5A Public API, Webhooks & AI-Operated API Management

> **Status:** `implemented-and-pending-live-verification` | **Gates:** `customer_api_access_enabled = false`, `live_wallet_billing_enabled = false`, `runware_standalone_api_blocked = true` | **Security:** Zero secrets, zero customer PII, zero wholesale provider leakage.

## 1. Public API Gateway (`15` Approved Endpoints)
- Root cause of production `exposed_endpoints_count: 0` resolved in `SchemaSync::syncHacosPhaseQPublicApiSchema()` via idempotent PHP array upserts (no fragile SQL `explode(';')` parsing).
- `HACOS_SCHEMA_VERSION` bumped to `2026_12_phase_5a_api_ops_v1` to trigger safe additive schema sync on deployment.
- Endpoints include: `health`, `services`, `account`, `pricing`, `transactions/:reference` (strictly tenant-isolated by `api_account_id`), `telecom/plans` (live `data_plans`, excluding inactive & loss-making plans), `telecom/airtime`, `telecom/data`, `cable/packages` (live `cable_packages`), `bills/cable`, `bills/electricity`, `education/exam-pin`, `identity/nin-verify`, `identity/bvn-verify`, and `printing/catalog` (live `printing_categories`).
- External responses NEVER expose `provider_used`, `failover_used`, provider keys, or wholesale margins.
- Sandbox NIN/BVN explicitly return `verified: false`, `sandbox_simulated: true`, `match_status: 'sandbox_simulated'`. Live responses reflect genuine upstream verification only.
- Live electricity tokens and exam PINs are NEVER fabricated; failed outbound calls trigger automatic wallet refunds.

## 2. Separate Developer API Pricing & Loss Protection
- Stored in `hacos_developer_api_pricing` completely isolated from customer retail tables (`data_plans`, `cable_packages`, etc.).
- Read-only sync imports commercial tariffs, data plans, and cable packages while marking plans with wholesale cost > retail/developer price as `loss_protected = 1` / `status = 'blocked_loss'`.
- Preserves the **7 loss-protected Ulamadata plans** untouched in retail and blocked from developer exposure until CEO sets profitable rates.
- `GET /api/v1/public/pricing` exposes ONLY `ceo_approved = 1 AND status = 'approved' AND loss_protected = 0` records.

## 3. Secure Outbound Developer Webhooks
- Tables: `hacos_developer_webhooks`, `hacos_developer_webhook_deliveries`.
- HTTPS-only with strict SSRF blocklist (`localhost`, `.local`, `.internal`, metadata hosts, private/loopback/reserved IP ranges).
- AEAD AES-256-GCM encrypted HMAC-SHA256 signing secrets; signed via `X-Hambak-Signature: t={unix_ts},v1={hmac_sha256}`.
- Payload scrubber strips internal provider fields, wholesale costs, secrets, NIN, and BVN.
- Idempotency enforced via `UNIQUE (webhook_id, idempotency_key)` with bounded retry (max 5 -> `dead_letter`).

## 4. AI-Operated API Management (`MR CRIS` / `AIDEV` / `DEV`)
- Integrated directly into HOCOS Command Centre (`HacosCommandCentrePage` -> **AI API Operations** tab), `HacosCredentialAccessService` (`login_blocked = true`, zero raw secret access), `HacosApprovalService` (no AI self-approval), and Chief of Staff natural-language commands.
- Tables: `hacos_api_incidents`, `hacos_api_incident_events` (12-step tamper-evident audit timeline).
- **Low-risk auto-repair permitted:** OpenAPI / endpoint seed resync and safe idempotent webhook delivery retry.
- **CEO approval strictly mandatory:** Production code changes, auth/security policy, credential rotation, provider routing, developer pricing changes, wallet/financial mutations, DB schema changes, and production deploys.
- Developer self-service incident reporting (`GET/POST /api/developer-portal/incidents`) enforces strict `api_account_id` / `user_id` tenant isolation.
