# 16 — Future Development & Provider Integration Guidelines

> **Last Audited:** `2026-12-18T22:50:05Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Non-Negotiable Engineering Rules
1. **Audit first, preserve everything:** Inspect existing code and live DB before editing. Make changes strictly additive.
2. **Dual PHP mirror rule:** Every PHP change goes to BOTH `public_html/backend/` and `public_html/api/`, followed by `opcache_reset()`.
3. **Never return HTTP `401` for non-session errors** (use `422` for invalid PIN/validation, `423` for lockout, `400` for invalid OTP).
4. **Never leak provider names, merchant balances, SQL errors, or keys** to customer UI or logs.
5. **Never bypass CEO approval** for deploys, DDL migrations, wallet adjustments, refunds, credentials, or provider toggles.

## 12-Step Future Provider Integration Workflow
When the CEO requests a new provider integration, **do NOT ask the CEO to re-explain existing providers.** Ask ONLY for genuinely missing items (new API credentials, official API docs/URL, or unverified account options), then execute:
1. Read `08_API_AND_PROVIDER_INTEGRATIONS.md` and `PROVIDER_CAPABILITY_MATRIX.md`.
2. Follow existing adapter interface (`VerificationAdapterInterface`, `TelecomAdapterInterface`, `PaymentAdapterInterface`, or `AiProviderAdapterInterface`).
3. Inspect existing `providers`, `service_catalogue`, and `FulfilmentRouterService.php` routing conventions.
4. Review the new provider's official API docs end-to-end (endpoints, headers, subtypes/categories, webhook signing, error codes).
5. Map supported services & exact category/subtype schemas without duplicating existing adapters.
6. Implement the adapter cleanly (add env vars to `.env.example` — never hardcode keys).
7. Preserve all existing provider configs, default assignments, and historical orders.
8. Add/verify pricing safeguards (selling price ≥ wholesale cost) and automatic refund handling.
9. Prepare non-destructive unit/schema/reflection tests.
10. Present the plan, diffs, and risks to the CEO via `hacos_approvals`.
11. Wait for explicit CEO approval before deploying to the specifically named environment.
12. Verify live integration, run `./scripts/refresh_hocos_knowledge.sh`, and report verified results.
