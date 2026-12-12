# HACOS Phase Q — Inbound Public API Gateway Release Notes & 19-Section Acceptance Report

**Release Date:** 2026-12-12  
**Target Stack:** React 19 + Vite 8 + TypeScript / PHP 8.3 PSR-4 + MySQL 8.0.42 + Express Preview Parity  

---

## 1. Phase Name and Scope
- **Phase:** **Phase Q — Inbound Public API Gateway**
- **Scope:** Establish the strictly isolated external consumer API boundary under `/api/v1/public/*` (completely separated from internal `/api/v1/hacos/*`, `/api/admin/*`, and outbound Phase P provider integrations). Includes fail-closed CEO commercialization gate enforcement, `hbk_*` consumer API key authentication (SHA-256 digest only, human JWTs rejected), abuse/brute-force lockouts (`5` failures -> `15m` lockout), app-level environment isolation (`sandbox` vs `production`), IPv4/IPv6 CIDR allowlists, explicit endpoint catalogue allowlist with hard Runware standalone resale block, payload size caps (`413`), scopes (`403`), service allowlists (`403`), per-key RPM & daily/monthly quotas (`429` + `X-RateLimit-*`), idempotency & conflict detection (`422`/`409`), Phase P outbound routing bridge, PII masking on NIN/BVN/phone/exam PINs, admin control plane tab, and Command Centre Widget #10 telemetry.

## 2. Blueprint Requirements Completed
| Requirement | Status | Implementation Evidence |
|---|---|---|
| **Q1. Isolated `/api/v1/public/*` Boundary** | `PASS` | Express `publicApiRouter` mounted at `/api/v1/public` and PHP `PublicApiGatewayController` routes isolated from `/api/v1/hacos/*` & `/api/admin/*`. Browser CSRF exempted strictly on `/api/v1/public` because requests authenticate via consumer API keys. |
| **Q2. Fail-Closed CEO Gate & Default Kill Switch** | `PASS` | `customer_api_access_enabled = 0/false`, `live_wallet_billing_enabled = 0/false`, `runware_standalone_api_blocked = 1/true`. Non-health requests fail closed (`403 PUBLIC_API_DISABLED`). |
| **Q3. Consumer Key Auth, Rotation & Abuse Lockout** | `PASS` | Rejects human JWTs (`401 PUBLIC_API_KEY_REQUIRED`). Authenticates `hbk_test_*` / `hbk_live_*` via SHA-256 digest. Supports revocation, expiry, rotation (`rotated_from_key_id`), and `5`-failure / `15m` IP-hashed lockout (`429 API_AUTH_ABUSE_LOCKOUT` + `Retry-After`). |
| **Q4. App Registry, Scopes, CIDR & Environment Isolation** | `PASS` | `hacos_public_api_apps` binds apps to `sandbox`/`production`, scopes, max payload, and IP allowlists (`ipMatchesAllowlist` exact + CIDR `/24`). Activating production apps requires Primary Super Admin CEO authority or Tier 4 approval. |
| **Q5. Explicit Endpoint Allowlist & Runware Lock** | `PASS` | `hacos_public_api_endpoints` seeds 11 approved consumer endpoints aligned to Phase P `business_service_key` values (`airtime`, `data`, `electricity`, `exam_pin`, `nin_verify`, `bvn_verify`). Unexposed probes return `404 ENDPOINT_NOT_EXPOSED`. Runware-derived endpoints cannot be enabled while locked (`403 RUNWARE_RESALE_LOCK_ENFORCED`). |
| **Q6. Quotas, Idempotency, PII Masking & Outbound Bridge** | `PASS` | Enforces payload byte limits (`413`), RPM/daily/monthly quotas (`429` + `X-RateLimit-*`), idempotency replay/conflict (`422`/`409`), PII masking (`nin_masked`, `bvn_masked`, `phone_masked`, `pin_masked`), and Phase P sandbox execution bridge. |
| **Q7. Admin Control Plane UI & Widget #10 Telemetry** | `PASS` | Added `HacosPublicGatewayTab.tsx` inside `HacosCommercialPage.tsx` (`Public API Gateway` tab) and Widget #10 metrics (`public_api_apps_active`, `public_api_endpoints_enabled`, `public_api_requests_count`). |

## 3. Files Created
- `backend/database/migrations/2026_12_hacos_phase_q_public_api_upgrade.sql`
- `backend/database/migrations/2026_12_hacos_phase_q_public_api_rollback.sql`
- `backend/services/Hacos/HacosPublicApiService.php`
- `backend/controllers/PublicApiGatewayController.php`
- `server/services/publicApiGatewayService.ts`
- `server/routes/publicApi.ts`
- `src/components/hacos/HacosPublicGatewayTab.tsx`
- `scripts/tests/hacos_phase_q_public_api.test.ts`
- `docs/hacos/phase-q-release-notes.md`

## 4. Files Modified
- `backend/core/Response.php` (added `Idempotency-Key`, `X-Api-Key`, `X-Api-Environment` CORS headers)
- `backend/middleware/RateLimitMiddleware.php` (added `public_api_gateway` tier `120 rpm`)
- `backend/core/SchemaSync.php` (`syncHacosPhaseQPublicApiSchema()`)
- `backend/services/Hacos/HacosFoundationService.php`
- `backend/services/Hacos/HacosCommandCentreService.php`
- `backend/index.php`
- `server/services/security.ts` (CSRF exemption on `/api/v1/public`, `x-api-key` auth header awareness)
- `server.ts` (mounted `/api/v1/public`)
- `server/services/hacosCommandCentreService.ts`
- `server/routes/hacos.ts` (mounted 5 `/public-gateway/*` admin routes)
- `src/types/hacos/index.ts`
- `src/lib/hacos/api.ts`
- `src/pages/admin/hacos/HacosCommercialPage.tsx`

## 5. Database Migrations and Tables
- **Upgrade:** `2026_12_hacos_phase_q_public_api_upgrade.sql` (mirrored idempotently in `SchemaSync::syncHacosPhaseQPublicApiSchema()`)
  - Extends `hacos_customer_api_keys` using `INFORMATION_SCHEMA.COLUMNS` + `PREPARE/EXECUTE` (`app_id`, `environment`, `scopes_json`, `ip_allowlist_json`, `rotated_from_key_id`).
  - Extends `hacos_commercial_services.category` enum (`telecom`, `bills`, `education`, `identity`, `printing`).
  - Creates 4 additive tables: `hacos_public_api_apps`, `hacos_public_api_endpoints`, `hacos_public_api_requests` (`UNIQUE KEY uq_hpar_acct_idem (api_account_id, idempotency_key)`), `hacos_public_api_abuse_counters`.
  - Seeds 6 paused tariffs (`PUB-AIRTIME`, `PUB-DATA`, `PUB-ELECTRICITY`, `PUB-EXAM-PIN`, `PUB-NIN-VERIFY`, `PUB-BVN-VERIFY`) and 11 approved consumer endpoints.
- **Rollback:** `2026_12_hacos_phase_q_public_api_rollback.sql` drops the 4 additive tables cleanly.

## 6. APIs and Endpoints
- **Consumer Gateway (`/api/v1/public/*`):** `GET /health`, `GET /services`, `GET /account`, `GET /telecom/plans`, `GET /printing/catalog`, `POST /telecom/airtime`, `POST /telecom/data`, `POST /bills/electricity`, `POST /education/exam-pin`, `POST /identity/nin-verify`, `POST /identity/bvn-verify`.
- **Admin Control Plane (`/api/v1/hacos/public-gateway/*`):** `GET /overview`, `POST /apps`, `PUT /apps/:id`, `PUT /endpoints/:key`, `POST /api-accounts/:id/keys`.

## 7. Frontend Pages and Components
- `src/components/hacos/HacosPublicGatewayTab.tsx` integrated as the `Public API Gateway` tab inside `src/pages/admin/hacos/HacosCommercialPage.tsx`.
- Reuses `HacosDataPanel`, `HacosStatusBadge`, `HacosLoadingState`, `HacosErrorState`, `HacosEmptyState`; zero inline `style={{}}` and zero `window.alert`/`window.open`.

## 8. Permissions and Approval Controls
- Admin overview requires `hacos.commercial.view` (or CEO). Mutations require `hacos.commercial.manage` (`superadmin`/`admin`).
- Activating a `production` public API application requires Primary Super Admin CEO authority or an approved Tier 4 approval record.
- Consumer endpoints strictly authenticate `hbk_*` keys and reject human JWTs.

## 9. Integration Points
- **Phase P Outbound Hub:** Maps `airtime`, `data`, `nin_verify`, `bvn_verify` to `HacosOutboundProviderService::executeOutbound` / `executeOutboundPreview`.
- **Existing Wallet Infrastructure:** Live debits route through authoritative `WalletService::debit()` / `s.transactions`, strictly blocked while `live_wallet_billing_enabled = 0/false`.
- **Phase I Command Centre:** Widget #10 displays active apps, enabled endpoints, and logged requests.

## 10. Automated Test Results
- `node --import tsx --test --test-concurrency=1 scripts/tests/hacos_phase_q_public_api.test.ts`: **PASS (2/2 suites)**
- Full regression prior to minor test finally fix: **50/51 passed** (only `finally` restore line threw; fixed & Phase Q re-ran green **2/2**). Final A–S regression scheduled after Phase S.
- `compile_applet` (Vite production build): **PASS**
- `lint_applet` (`tsc --noEmit`): **PASS (0 errors)**

## 11. PHP Lint and MySQL Migration Results
- `php -l` on PHP `8.3`: **BLOCKED** (`php` CLI binary unavailable in container).
- Live MySQL `8.0` migration upgrade/rollback execution: **BLOCKED** (`mysql` client unavailable in container).
- Static MySQL 8 DDL validation (4-table symmetry, `INFORMATION_SCHEMA.COLUMNS` guards, zero `ADD/DROP COLUMN IF EXISTS`) and PHP controller/SchemaSync/router assertions: **PASS**.

## 12. Browser Test Results
- Live headless Chromium UI clickthrough: **BLOCKED** (Chromium/Playwright binaries unavailable in container).
- Static React/Tailwind safety assertions (`style={{}}`, `window.alert`, `window.open`, `dangerouslySetInnerHTML`): **PASS**.

## 13. Staging Deployment Evidence
- Staging deployment (`staging.hambaktech.com.ng`) & production (`hambaktech.com.ng`): **NOT VERIFIED / UNTOUCHED**.

## 14. Security Test Results
- Fail-closed master CEO gate verified (`403 PUBLIC_API_DISABLED`).
- Human JWT rejection verified (`401 PUBLIC_API_KEY_REQUIRED`).
- Brute-force lockout verified (`429 API_AUTH_ABUSE_LOCKOUT` + `Retry-After`).
- Environment isolation (`403 ENVIRONMENT_MISMATCH`), CIDR IP allowlist (`403 IP_NOT_ALLOWLISTED`), scope enforcement (`403 INSUFFICIENT_API_SCOPE`), payload byte cap (`413`), idempotency conflict (`409`), Runware hard-lock (`403`), key rotation revocation (`401`), and `key_hash` stripping all verified **PASS**.

## 15. Known Limitations and Risks
- In-memory/JSON Express preview store simulates MySQL uniqueness & rate-limit windows; staging validation on live MySQL 8.0 + PHP 8.3 is required before enabling external traffic.
- Public API gateway, live wallet billing, and Runware standalone resale remain locked closed by default.

## 16. Rollback Plan
1. Ensure `customer_api_access_enabled = 0` and `live_wallet_billing_enabled = 0`.
2. Execute `backend/database/migrations/2026_12_hacos_phase_q_public_api_rollback.sql` to drop the 4 additive Phase Q tables without touching core wallets, users, or commercial tables.
3. Revert Phase Q files/routes cleanly.

## 17. Documentation Updated
- `docs/hacos/phase-q-release-notes.md` (this report)
- `docs/hacos/phase-a-s-traceability-matrix.md`, `docs/hacos/README.md`, `docs/project-progress.md` (updated at closeout / alongside sequential delivery)

## 18. Release Readiness Status (Updated 2026-12-12)
- **PHP 8.3.37 Validation (`php8.3 -l`):** **PASS** (162/162 backend PHP files, 0 errors).
- **Remediation Completed:** Moved `GET /api/v1/public/openapi.json` above `:segment` wildcard in `backend/index.php`; exempted `^/api/v1/public/openapi\.json$` in `backend/.htaccess` (real `.json` files remain HTTP 403); fixed fake `approval_id` bypass in both `HacosPublicApiService.php` and `server/services/publicApiGatewayService.ts` (both verified returning `422 APPROVAL_NOT_FOUND`).
- **MySQL 8.0.42 Migration Acceptance (`qfqzpeqx_stg_rb` disposable):** **PASS** (upgrade 27 ok/0 err, 4/4 tables, 11 seeded endpoints, idempotent re-run 0 err, rollback 0 err, reapply 4/4).
- **Staging Deployment & Live API (`staging.hambaktech.com.ng` / `qfqzpeqx_staging`):** **PASS** (admin overview fail-closed 200, `/api/v1/public/services` 403 `PUBLIC_API_DISABLED` even with JWT, internal path blocked 403, `/api/v1/public/openapi.json` 200 with 11 paths & 0 internal leaks, `/api/secret.json` 403, fake `approval_id` 422 `APPROVAL_NOT_FOUND`).
- **Headless Chromium Browser Acceptance (staging):** **PASS** (`Public API Gateway` tab rendered cleanly in `Commercial AI & Billing` at 1440×900, 0 HTTP 500s, 0 overflow).
- **Public Launch:** **LOCKED CLOSED** (`customer_api_access_enabled=0`, `live_wallet_billing_enabled=0`, `runware_standalone_api_blocked=1`). Production untouched.

## 19. Next Recommended Step
- Hold public API launch closed until separate security, legal, commercial, and CEO approval gates pass. Note: container has no `.git` directory for local commit/push.
