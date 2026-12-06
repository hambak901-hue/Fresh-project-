# HAMBAK TECH & SERVICES — Financial Loss Prevention & Service Pricing Correction Report (Prompt 1)

**Date:** 2026-12-06  
**Priority:** CRITICAL  
**Production Status:** **UNTOUCHED** (Read-only inspection only; temporary snapshot `/tmp/prod_ro.sql.gz` deleted immediately after extraction.)  
**Architecture Preserved:** Existing PHP 8.2+ REST API (`HambakTech\*`), MySQL 8 database, cPanel shared hosting, React/Vite frontend, existing `WalletService`, and existing provider adapters. Zero second backends, zero second wallets, zero invented provider costs.

---

## 1. Complete List of Confirmed Loss-Making Services

### A. Airtime VTU (Live Production — Active Loss on Every Transaction)
- **Active Provider:** `ulamadata`
- **Customer Setting:** `airtime_discount_percent = 1` (customers charged **99%** of face value)
- **Provider Setting:** `airtime_wholesale_discount_percent` was **NOT SET** in `system_settings`
- **Root Cause in `TelecomController.php`:**
  - `readAirtimeDiscountPercent()` defaulted to **`2.5%`** when unset (changed to **`0.0%`**).
  - `topupAirtime()` used a hardcoded unverified fallback of **`3.0%`** wholesale discount (`0.97 * face_value`), masking actual losses as paper profits before wallet-delta extraction was enabled.
  - Zero pre-debit margin guard existed comparing `discountedPrice` against `wholesaleCost`.

### B. Active Telecom Data Plans (`qfqzpeqx_hambak` — 4 of 161 Active Plans)
Root cause: All 4 plans had `pricing_mode = 'markup_percent'`, `markup_percent = 10.00`, **and** `admin_price_locked = 1`. When UlamaData increased wholesale tariffs during catalog sync, `wholesale_cost` updated while `price` stayed frozen. Meanwhile `TelecomController.php` previously only blocked plans where `wholesale_cost >= 100000.0`.

| Plan ID | Provider Plan ID | Network | Plan Name | Current Selling Price | Verified Wholesale Cost | Net Margin (Per Txn) | Historical Loss Orders |
|---|---:|---|---|---:|---:|---:|---:|
| `plan_ud_222` | 222 | AIRTEL | AIRTEL 3GB (COPERATE) | ₦810.70 | ₦1,215.00 | **-₦404.30** | 0 |
| `plan_ud_245` | 245 | AIRTEL | AIRTEL 1GB (1-2 DAYS (DAILY)) | ₦291.50 | ₦485.00 | **-₦193.50** | 0 |
| `plan_ud_221` | 221 | AIRTEL | AIRTEL 2GB (COPERATE) | ₦647.90 | ₦810.00 | **-₦162.10** | 0 |
| `plan_ud_181` | 181 | MTN | MTN 1GB (30-DAYS (MONTHLY)) | ₦434.50 | ₦455.00 | **-₦20.50** | 0 |

*(On isolated staging `qfqzpeqx_staging`, `0` of `161` active plans were negative at audit time.)*

### C. Other Telecom Sub-Catalogs (`qfqzpeqx_hambak` — All Clean)
- `airtime_pin_denominations`: 13 active, **0** zero/negative
- `data_pin_denominations`: 0 active
- `cable_packages`: 96 active, **0** zero/negative
- `exam_packages`: 2 active, **0** zero/negative
- `electricity_discos`: 12 active (`api_discount` 0.30%–1.00%, `convenience_fee = ₦100.00`, `discount_percent = 0.00%`) — **0** negative

### D. NIN / BVN `service_catalogue` (39 Active in Production; Dual-Cost Distinction Applied)
External `wholesale_cost` and HAMBAK `internal_fulfilment_cost` represent **alternative fulfilment modes** and are **NOT double-counted**:
- **14 Instant/Async External Verifications** (`nin_v1..3`, `phone_v1..3`, `demo_v1..3`, `vnin_verification`, `bvn_v1..3`, `bvn_retrieval`): **ALL PROFITABLE** (`+₦105.00` to `+₦500.00` per transaction).
- **Previously Flagged Manual Services (Profitable in Active `internal_manual` Mode — Loss Risk ONLY if Switched Externally):**
  - `nin_mod_dob` (`internal_manual`): Prod sell **₦51,000** vs `internal_fulfilment_cost` **₦45,500** = **`+₦5,500.00` profit** (Express tier: ₦54,000 vs ₦48,500 = `+₦5,500.00`). Legacy external `wholesale_cost` = ₦53,000 (**`-₦2,000.00` ONLY if switched to external provider** — now blocked by routing safeguard).
  - `nin_personalization` (`internal_manual`): Prod sell **₦150** vs `internal_fulfilment_cost` **₦100** = **`+₦50.00` profit**. Legacy external `wholesale_cost` = ₦170 (**`-₦20.00` ONLY if switched to external provider** — now blocked by routing safeguard).
  - `nin_personalization_2` (`internal_manual`): Sell ₦150 vs internal ₦100 (`+₦50.00`), external ₦140 (`+₦10.00`).
  - `npc_attestation` (`internal_manual`): Prod sell ₦21,000 vs internal ₦15,225 (`+₦5,775.00`; express ₦18,225 = `+₦2,775.00`), external ₦21,000 (`₦0.00`).
  - `nin_mod_name`, `nin_mod_phone`, `nin_mod_address` (`internal_manual`): Prod sell ₦5,000 vs internal ₦2,200 (`+₦2,800.00`), external ₦4,000 (`+₦1,000.00`).

---

## 2. Actual Provider Costs & Live Evidence

Evidence from the 5 live production `telecom_orders` airtime transactions with actual UlamaData wallet-delta extraction (`provider_actual_debit`) between `2026-12-02` and `2026-12-05`:

| Timestamp (UTC) | Network | Face Value | Customer Charged | UlamaData Actual Debit | Verified Profit / Loss |
|---|---|---:|---:|---:|---:|
| 2026-12-02 09:07:07 | MTN | ₦200.00 | ₦198.00 | ₦200.00 | **-₦2.00** |
| 2026-12-02 14:59:19 | MTN | ₦500.00 | ₦495.00 | ₦500.00 | **-₦5.00** |
| 2026-12-04 09:32:34 | AIRTEL | ₦100.00 | ₦99.00 | ₦100.00 | **-₦1.00** |
| 2026-12-04 13:04:03 | AIRTEL | ₦200.00 | ₦198.00 | ₦200.00 | **-₦2.00** |
| 2026-12-05 08:58:40 | MTN | ₦500.00 | ₦495.00 | ₦500.00 | **-₦5.00** |
| **Total (5 verified orders)** | | **₦1,500.00** | **₦1,485.00** | **₦1,500.00** | **-₦15.00 (-1.0%)** |

*(Prior 22 historical airtime orders ran before wallet-delta extraction and recorded `0.97 * face_value` via the fake 3% fallback, misreporting `+₦84.75` paper profit.)*

---

## 3. Corrected Pricing Configurations & Safeguards

1. **No Automatic Customer Price Increases:** Customer-facing prices were **NOT** silently raised in production. Administrators explicitly approve updated prices or promotional subsidy exceptions in the Admin Pricing Safeguard console.
2. **Airtime Discount Defaults Fixed:**
   - `TelecomController::readAirtimeDiscountPercent()` default changed from `2.5%` → **`0.0%`**.
   - New `TelecomController::readAirtimeWholesaleDiscountPercent()` defaults to **`0.0%`** (eliminates fake `3.0%` assumption).
   - Migration seeds `airtime_wholesale_discount_percent = '0.00'` (`INSERT IGNORE` only when absent).
   - Recommended production setting (upon owner approval): set `airtime_discount_percent = 0.00` (break-even while UlamaData charges 100%), OR approve a documented promotional subsidy exception for `airtime:*` if HAMBAK intentionally subsidizes the 1% discount.
3. **Electricity Cost Lookup Fixed:** Uses verified `electricity_discos.api_discount` (with `0.0%` fallback) instead of hardcoded `1.5%`.
4. **Central Pre-Debit Safeguard (`PricingSafeguardService`):**
   - Evaluates `customer_price` vs single active cost basis (`internal_fulfilment_cost` for `internal_manual`, `provider_cost` for external) + fees + referral commission before any wallet debit.
   - Blocks confirmed losses with HTTP `409 LOSS_MAKING_SERVICE_BLOCKED` and a strictly customer-safe message (zero provider cost / margin exposure).
   - Supports admin-approved promotional subsidy exceptions (`pricing_subsidy_exceptions`) with automatic per-transaction audit logging (`pricing_exception_usage_logs`).
   - Hides blocked negative-margin data plans from ordinary customers in `GET /api/telecom/plans`.
   - Blocks admin plan edits (`adminUpdatePlan`) or routing switches (`updateServiceRouting`) that create an unapproved negative margin.

---

## 4. Services Blocked / Flagged Pending Verification

- **Automatically Blocked on Purchase (until admin updates price or approves subsidy exception):**
  - Any airtime order where `airtime_discount_percent > airtime_wholesale_discount_percent` (e.g. live 1% vs 0% until setting is updated).
  - The 4 negative-margin production data plans (`plan_ud_222`, `plan_ud_245`, `plan_ud_221`, `plan_ud_181`).
- **18 Active `internal_manual` Services Flagged `unverified_cost` (`internal_fulfilment_cost = 0.00`; NOT blocked because `selling_price > wholesale_cost`, pending admin cost verification — no costs invented):**
  - `nin_delinking` (sell ₦5,000 / wc ₦3,500)
  - `ipe_clearance` (sell ₦600 / wc ₦300)
  - `modification_clearance` (sell ₦1,500 / wc ₦800)
  - `nin_validation` (sell ₦1,200 / wc ₦700)
  - `bvn_enroll_adult` (sell ₦15,000 / wc ₦10,000)
  - `bvn_enroll_child` (sell ₦12,000 / wc ₦8,000)
  - `bvn_generated_modification` (sell ₦28,000 / wc ₦22,000)
  - `bvn_modification` (sell ₦17,500 / wc ₦14,000)
  - `child_modification` (sell ₦18,000 / wc ₦13,000)
  - `nin_mod_dob_name` (sell ₦70,000 / wc ₦58,000)
  - `gender_modification` (sell ₦7,500 / wc ₦5,000)
  - `nin_mod_name_phone` (sell ₦12,000 / wc ₦8,000)
  - `nin_over_age` (sell ₦15,000 / wc ₦10,000)
  - `second_nin_mod_name` (sell ₦85,000 / wc ₦70,000)
  - `second_nin_mod_name_auth` (sell ₦14,500 / wc ₦10,000)
  - `second_nin_mod_phone` (sell ₦25,000 / wc ₦18,000)
  - `second_nin_mod_phone_auth` (sell ₦14,500 / wc ₦10,000)
  - `suspended_modification` (sell ₦30,000 / wc ₦23,000)

---

## 5. Files Created / Modified

### Backend (PHP)
- `backend/services/PricingSafeguardService.php` *(new)* — Central pre-debit pricing safeguard, dual-cost evaluator, subsidy exception engine, usage logger, and admin governance overview.
- `backend/core/SchemaSync.php` — Added idempotent `syncPricingSafeguardSchema()`.
- `backend/controllers/TelecomController.php` — Fixed airtime discount defaults (`0.0%`), added `readAirtimeWholesaleDiscountPercent()`, filtered blocked plans from customer `getDataPlans`, wired `PricingSafeguardService` across all 8 purchase flows (`data`, `airtime`, `airtime_pin`, `data_pin`, `cable`, `electricity`, `exam`, `bulksms`), fixed electricity `api_discount` query, guarded `adminUpdatePlan()`.
- `backend/controllers/VerificationController.php` — Wired pre-debit `PricingSafeguardService` check.
- `backend/controllers/ModificationController.php` — Wired pre-debit `PricingSafeguardService` check.
- `backend/controllers/EnrolmentController.php` — Wired pre-debit `PricingSafeguardService` check.
- `backend/controllers/AdditionalServicesController.php` — Wired pre-debit `PricingSafeguardService` check.
- `backend/controllers/HambakManualController.php` — Blocked switching active manual services to external provider routing when `selling_price < wholesale_cost` without an approved subsidy exception.
- `backend/controllers/AdminController.php` — Added 5 RBAC-protected (`services` permission) pricing safeguard admin endpoints.
- `backend/index.php` — Registered `/api/admin/pricing/safeguard/*` routes.

### Frontend (React / TypeScript)
- `src/lib/api.ts` — Added 5 admin pricing safeguard API client methods.
- `src/components/admin/PricingSafeguardPanel.tsx` *(new)* — Admin Loss Prevention & Pricing Safeguard dashboard (KPIs, airtime discount guard, unified service pricing matrix, cost verification modal, subsidy exception approval/revocation, exception usage audit log).
- `src/components/admin/ManualProviderCostManagement.tsx` — Added `Loss Prevention & Safeguard` sub-tab.

### Tests
- `scripts/tests/test_pricing_safeguard.py` *(new)* — Automated staging API verification suite.

---

## 6. Database Migrations (Additive & Reversible, Procedure-Free)

- `backend/database/migrations/2026_12_pricing_safeguard_upgrade.sql`
  - Creates `pricing_subsidy_exceptions`
  - Creates `pricing_exception_usage_logs`
  - Creates `pricing_cost_verifications`
  - Inserts `airtime_wholesale_discount_percent = '0.00'` into `system_settings` via `INSERT IGNORE` (only if absent)
- `backend/database/migrations/2026_12_pricing_safeguard_rollback.sql`
  - Drops only the 3 additive tables; leaves all existing tables and historical records untouched.

---

## 7. Build & Automated Test Status

- **Frontend Build (`npm run build` / `compile_applet`):** PASS
- **TypeScript Strict Check (`tsc --noEmit` / `lint_applet`):** PASS (0 errors)
- **PHP Static Brace/Delimiter Audit:** PASS across all 10 created/modified PHP files (`braces=0, parens=0, brackets=0`).
- **Live Staging Deployment & `scripts/tests/test_pricing_safeguard.py`:** **PENDING STAGING CPANEL CREDENTIALS** (cPanel password from earlier session turn was cleared by context compaction and is never stored on disk). Once re-supplied, deploy strictly to `/home/qfqzpeqx/staging.hambaktech.com.ng/` after backing up `qfqzpeqx_staging`, run PHP 8.3 `TOKEN_PARSE` check + migration, and execute `scripts/tests/test_pricing_safeguard.py`.

---

## 8. Before-and-After Profitability Comparison

| Service | Before (Live Prod) | After — Option A: Safeguard Block / Break-Even | After — Option B: Admin 10% Markup (If Approved) |
|---|---:|---:|---:|
| ₦500 Airtime VTU (UlamaData 100% debit) | ₦495 vs ₦500 = **-₦5.00 (-1.0%)** | ₦500 vs ₦500 = **₦0.00** *(1% blocked unless subsidized)* | N/A (face value capped) |
| `plan_ud_222` (AIRTEL 3GB) | ₦810.70 vs ₦1,215 = **-₦404.30** | **Blocked (₦0 loss)** | ₦1,336.50 vs ₦1,215 = **+₦121.50** |
| `plan_ud_245` (AIRTEL 1GB Daily) | ₦291.50 vs ₦485 = **-₦193.50** | **Blocked (₦0 loss)** | ₦533.50 vs ₦485 = **+₦48.50** |
| `plan_ud_221` (AIRTEL 2GB) | ₦647.90 vs ₦810 = **-₦162.10** | **Blocked (₦0 loss)** | ₦891.00 vs ₦810 = **+₦81.00** |
| `plan_ud_181` (MTN 1GB Monthly) | ₦434.50 vs ₦455 = **-₦20.50** | **Blocked (₦0 loss)** | ₦500.50 vs ₦455 = **+₦45.50** |
| `nin_mod_dob` (`internal_manual`) | ₦51,000 vs ₦45,500 = **+₦5,500.00** | **+₦5,500.00** *(external switch blocked at -₦2,000)* | — |
| `nin_personalization` (`internal_manual`) | ₦150 vs ₦100 = **+₦50.00** | **+₦50.00** *(external switch blocked at -₦20)* | — |

---

## 9. Confirmation of Historical Transaction Preservation

- Zero `UPDATE` or `DELETE` statements touch `transactions`, `telecom_orders`, `verification_records`, `modification_requests`, `enrolment_orders`, or ledger tables.
- All price/cost verifications and updates in `PricingSafeguardService` apply exclusively to future orders.
- Existing accounting history and past transaction prices/profits remain 100% intact.
