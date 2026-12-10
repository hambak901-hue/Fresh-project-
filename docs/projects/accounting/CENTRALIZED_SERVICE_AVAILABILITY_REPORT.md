# HAMBAK TECH & SERVICES — Centralized Service Availability, Admin Control & Automatic Customer Visibility Report

**Environment:** Live Production (`https://hambaktech.com.ng`) — cPanel / PHP 8.3 REST API / MySQL 8.0  
**Date Completed:** 2026-12-08 (UTC)  
**Status:** DEPLOYED AND VERIFIED (ALL ACCEPTANCE TESTS A–E PASSED)

---

## 1. Executive Summary

Implemented and deployed a centralized, backend-enforced service availability management system across all telecom and provider-dependent services without creating duplicate backends or modifying historical financial records.

- **Automatic Customer Hiding:** Any service, category, network, or plan that is unavailable, unpriced, out of stock, misconfigured, negative-margin, suspended, discontinued, or repeatedly failing upstream automatically disappears from customer-facing tabs, dropdowns, and public API catalogues (`Cache-Control: no-store, no-cache, must-revalidate, max-age=0`).
- **Pre-Debit Backend Guard:** Every direct purchase endpoint enforces `ServiceAvailabilityService::enforceOrRespond()` *before* wallet debit or provider dispatch, returning a customer-safe `HTTP 503` message if unavailable.
- **Full Admin Preservation & Control:** All `358` services remain preserved in MySQL and inspectable inside **Admin → Service Management → Service Availability** across 6 operational buckets (**Available**, **Unavailable**, **Suspended**, **Provider Errors**, **Pending Activation**, **Discontinued**).
- **Safe Recovery Workflow:** Provider recovery moves a service to **`PENDING_ACTIVATION`** (still hidden from customers) and never auto-reactivates without explicit authorized administrator approval. Administrators cannot activate services that still fail provider, configuration, stock, or `PricingSafeguardService` margin checks (`HTTP 409`).

---

## 2. Database & Backend Architecture

### Non-Destructive Schema Additions
- Migration: `backend/database/migrations/2026_12_service_availability_upgrade.sql`
- Rollback: `backend/database/migrations/2026_12_service_availability_rollback.sql`
- Tables created via `SchemaSync::syncServiceAvailabilitySchema($db)`:
  1. `service_availability_states` (`14` canonical baseline rows seeded) — separates `admin_status` (`ACTIVE`, `UNAVAILABLE`, `SUSPENDED`, `MAINTENANCE`, `DISCONTINUED`, `PENDING_ACTIVATION`) from `provider_status` (`AVAILABLE`, `DEGRADED`, `PROVIDER_ERROR`, `UNSUPPORTED`, `INSUFFICIENT_BALANCE`, `DISCONTINUED`, `MAINTENANCE`, `UNKNOWN`), tracks `consecutive_failures`, `failure_threshold`, `total_failures`, `total_successes`, `last_failure_*`, `last_success_at`, `recovery_detected_at`, and audit metadata.
  2. `service_availability_events` — immutable append-only history of status transitions, provider failures, recovery confirmations, and rejected purchase attempts.

### Modified / Added Backend Files
- `backend/services/ServiceAvailabilityService.php` *(new)* — 5-gate visibility evaluation, thresholded failure classification (`timeout=4`, `route_failed=2`, `auth=2`, `discontinued/unsupported/maintenance/insufficient_balance=1`, `general=3`), recovery transition to `PENDING_ACTIVATION`, activation eligibility validator, monotonic `catalog_cache_version`, `Cache-Control: no-store` headers, and read-only provider health checks.
- `backend/core/SchemaSync.php` — added `syncServiceAvailabilitySchema()`.
- `backend/controllers/AdminController.php` — added 6 endpoints (`publicServiceAvailability`, `adminAvailabilityOverview`, `adminUpdateServiceAvailability`, `adminMarkServiceRecovered`, `adminAvailabilityEvents`, `adminRunProviderHealthCheck`). Admin endpoints require `Auth::requirePermission($request, 'services')`.
- `backend/index.php` — registered routes:
  - `GET /api/availability/public` *(primary public summary; avoids LiteSpeed directory rule on `/api/services/`)*
  - `GET /api/admin/availability/overview`
  - `POST /api/admin/availability/status`
  - `POST /api/admin/availability/mark-recovered`
  - `GET /api/admin/availability/events`
  - `POST /api/admin/availability/health-check`
- `backend/controllers/TelecomController.php` — filtered customer catalogues (`plans`, `cablePackages`, `electricityDiscos`, `examPackages`) with `no-store` headers; added pre-debit `enforceOrRespond()` across `purchaseData`, `topupAirtime`, `vendAirtimePin`, `vendDataPin`, `processAirtimeSwap`, `renewCable`, `vendElectricity`, `vendExamPin`, and `sendBulkSms`; wired live success/failure tracking.
- `backend/controllers/VerificationController.php` — filtered customer `services()` response with `no-store` headers and added pre-debit `enforceOrRespond()` in `verify()`.

### Modified / Added Frontend Files
- `src/components/admin/ServiceAvailabilityPanel.tsx` *(new)* — 6 bucket cards, live read-only provider health check banner, domain/search filters, preserved service table (admin vs provider status, margin, visibility, failure counts, block reasons), Activate/Deactivate/Suspend/Mark-Recovered action modals, and per-service event history modal.
- `src/components/admin/ServiceManagement.tsx` — wired **Service Availability** sub-tab.
- `src/components/customer/TelecomPage.tsx` — fixed default `airtimeDiscountPercent` (`1%` → `0%`), synced `available_categories`, `available_airtime_networks`, and `available_data_networks` from `/api/telecom/plans`, auto-hid unavailable telecom tabs (`Airtime PINs`, `Data PINs`, `Airtime to Cash`), and added automatic fallback tab selection.
- `src/lib/api.ts` — added typed availability client methods.

---

## 3. Live Production Backup & Rollback

Pre-deployment backup created **outside webroot** at:
`/home/qfqzpeqx/backups_availability_20261208/`

Backed-up files:
- `api/index.php`
- `api/core/SchemaSync.php`
- `api/controllers/AdminController.php`
- `api/controllers/TelecomController.php`
- `api/controllers/VerificationController.php`
- `public_html/index.html`
- `public_html/sw.js`

Prior session backups remain intact outside webroot (`backups_fin_phase1_4_20261206_212404`, `backups_login_incident_20261208_025614`, `backups_telecom_incident_20261208_0703`).

---

## 4. Live Admin Bucket Snapshot (358 Preserved Services)

| Bucket | Count | Notes |
| --- | ---: | --- |
| **Available** | 315 | Passing all 5 gates; visible to customers |
| **Unavailable** | 23 | Includes `category:data_pin` (`UNSUPPORTED`), `category:airtime_swap` (placeholder merchant phones), `category:airtime_pin` (out of stock), and 4 locked negative-margin plans |
| **Suspended / Maint.** | 0 | None manually suspended |
| **Provider Errors** | 1 | Airtel `plan_ud_247` (`3` consecutive upstream `API Route Failed` attempts) |
| **Pending Activation** | 0 | None awaiting post-recovery approval |
| **Discontinued** | 19 | Preserved historical/inactive records |
| **Total Preserved** | **358** | Zero records deleted |

### Live Public Catalogue State (`GET /api/availability/public` & `GET /api/telecom/plans`)
- `HTTP 200`, `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`
- Visible telecom categories: `airtime`, `data`, `cable`, `electricity`, `exam`, `bulksms`
- Automatically hidden telecom categories: `airtime_pin`, `data_pin`, `airtime_swap`
- Visible airtime networks: `MTN`, `AIRTEL`, `GLO`, `9MOBILE` (`airtime_discount_percent: 0`)
- Visible data plans: `156` of `179` (`plan_ud_181`, `plan_ud_245`, `plan_ud_221`, `plan_ud_222`, and `plan_ud_247` all confirmed absent)
- Leaked internal cost/margin/wholesale fields on customer endpoints: **`0`**

---

## 5. Acceptance Test Results (Tests A–E — Zero Customer Funds Spent)

| Test | Scenario | Result |
| --- | --- | --- |
| **A — Available Services** | `GET /api/availability/public`, `/api/telecom/plans`, `/api/telecom/cable-packages`, `/api/telecom/electricity-discos`, `/api/telecom/exam-packages`, `/api/verification/services` all return `HTTP 200` with `no-store` cache headers and zero internal cost fields. | **PASS** |
| **B — Unavailable + Auto-Hide + Restore** | Reversible toggle of `telecom_category:category:bulksms` → `UNAVAILABLE` immediately removed `bulksms` from `available_telecom_categories`, updated `catalog_version`, and blocked evaluation; restoring to `ACTIVE` immediately made it visible again. | **PASS** |
| **C1 — Activation Eligibility Guard** | Admin activation rejected for all 4 negative-margin plans (`plan_ud_181` loss ₦55.50, `plan_ud_245` loss ₦193.50, `plan_ud_221` loss ₦72.10, `plan_ud_222` loss ₦269.30), failing Airtel `plan_ud_247` (`PROVIDER_ERROR`), `category:data_pin` (`UNSUPPORTED`), `category:airtime_swap` (placeholder phones), and `category:airtime_pin` (out of stock). | **PASS** |
| **C2 — Threshold & Recovery Workflow** | Single transient `504` timeout on synthetic route marked `DEGRADED` (`1/4`, remained `ACTIVE`); 2× `API Route Failed` crossed threshold (`PROVIDER_ERROR`, hidden); `markProviderRecovered()` moved to `PENDING_ACTIVATION` (remained hidden from customers until explicit admin activation). Synthetic rows cleaned up. | **PASS** |
| **D — Financial Protection** | Zero wallet debits during testing (`zero_mutation_match: true`). Wallets count `49`, total balance `₦940,401.45` (matching baseline minus 4 new legitimate live customer telecom orders `59 → 63` totaling `₦2,200.00`, confirmed by Ulamadata float change `₦6,863.43 → ₦4,663.43`). | **PASS** |
| **E — Data Preservation & RBAC** | All `179` `telecom_plans`, `63` `telecom_orders`, `140` `transactions`, `140` `wallet_ledger`, `42` `service_catalogue`, and `49` `users` preserved. Unauthenticated `GET /api/admin/availability/overview` returns `HTTP 401 UNAUTHORIZED`. All ephemeral test probes deleted. | **PASS** |

---

## 6. Operational Recommendations

1. **Ulamadata Low-Balance Notice:** Live read-only health check succeeded (`HTTP 200`, `421ms`), with current wallet balance at **₦4,663.43** (`low_balance_warning: true`). Top up the Ulamadata float soon to prevent automatic suspension on insufficient balance.
2. **Airtime Swap & Airtime/Data PINs:** Remain safely hidden from customers until real merchant phone numbers replace `+23480X0001122`, Airtime PIN stock is funded, or upstream Data PIN catalogue support is enabled.
3. **Locked Negative-Margin Plans:** Reprice `plan_ud_181`, `plan_ud_245`, `plan_ud_221`, and `plan_ud_222` above wholesale cost before attempting activation.
4. **Security Hygiene:** Rotate the cPanel password that was shared in plain text during deployment.
