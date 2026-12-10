# HAMBAK TECH & SERVICES — Live Production Telecom System Audit, Repair & Restoration Report

- **Website:** `https://hambaktech.com.ng`
- **Environment:** LIVE PRODUCTION — cPanel / PHP 8.3 REST API / MySQL 8.0 (`qfqzpeqx_hambak`)
- **Priority:** CRITICAL — Customer Service Disruption (Telecom & VTU)
- **Audit & Repair Window:** `2026-12-08 06:53–07:05 UTC`
- **Primary Provider:** Ulamadata (`https://www.ulamadata.ng`, API token configured, **ONLINE**)
- **Secondary Failover Provider:** VTpass (`https://api-service.vtpass.com/api`, **`api_key` empty / not configured**)

---

## Status Classification Legend

- `FIXED AND VERIFIED` — Confirmed defect repaired in live production and verified.
- `EXISTING AND WORKING` — Inspected live and confirmed operating correctly with no changes required.
- `FIXED, AWAITING PROVIDER CONFIRMATION` — Repaired locally/live; awaiting an authorized live provider-charge purchase test.
- `IDENTIFIED, NOT YET FIXED` — Documented finding intentionally left untouched pending owner approval.
- `BLOCKED — PROVIDER OR ACCESS REQUIRED` — Dependent on upstream provider route/stock, provider funding, or external API credentials.

---

## 1. Actual Root Causes of the Telecom Failures

Two separate confirmed root causes caused the active live disruption reported on `2026-12-08`:

### Root Cause 1 — **100% of VTU Airtime Blocked by Unbacked 1% Customer Discount** (`FIXED AND VERIFIED` — *CRITICAL*)
- **Evidence from 20 real live Ulamadata airtime orders (`provider_logs`):** Ulamadata deducts **100% of face value (`0.00%` wholesale discount)** on every order (`₦500 → ₦500`, `₦200 → ₦200`, `₦100 → ₦100`, `₦1,000 → ₦1,000`, `₦2,000 → ₦2,000`).
- On `2026-12-06 21:26:53 UTC`, Phase 1–4 `PricingSafeguardService` accurately recorded `airtime_wholesale_discount_percent = 0.00`, while `system_settings.airtime_discount_percent` remained set to **`1` (`1%` customer discount, updated `2026-11-22 20:25:12`)**.
- Because every airtime request produced a **`-1.00%` confirmed negative margin** (selling `99%` < cost `100%`), `PricingSafeguardService` hard-blocked **100% of MTN, Airtel, Glo, and 9mobile VTU airtime purchases** (`LOSS_MAKING_SERVICE_BLOCKED`):
  - `2026-12-08 06:38:27 UTC` — Customer `U-7bc135cd` Airtel ₦640 blocked (`₦633.60 < ₦640.00`, loss `₦6.40`)
  - `2026-12-08 06:38:57 UTC` — Customer `U-7bc135cd` Airtel ₦640 blocked (`₦633.60 < ₦640.00`, loss `₦6.40`)
  - `2026-12-08 06:39:22 UTC` — Customer `U-7bc135cd` Airtel ₦600 blocked (`₦594.00 < ₦600.00`, loss `₦6.00`)
  - `2026-12-08 06:41:42 UTC` — Superadmin Airtel ₦500 blocked (`₦495.00 < ₦500.00`, loss `₦5.00`)
  - `2026-12-08 06:57:44 UTC` — Superadmin Airtel ₦500 blocked (`₦495.00 < ₦500.00`, loss `₦5.00`)
- **Resolution:** Updated `system_settings.airtime_discount_percent` from **`1` → `0.00`** (exact face-value break-even, `0.00%` loss). All 4 networks now evaluate `allowed: true`, `pricing_status: break_even`, `expected_loss: ₦0.00`.

### Root Cause 2 — **Upstream Ulamadata Route Failure on Airtel Daily 2.5GB (`plan_ud_247`)** (`BLOCKED — PROVIDER OR ACCESS REQUIRED` — *HIGH*)
- Customer `U-7bc135cd` funded their wallet with **₦600.00** via Paystack (`PAY_C7BDD534CC3B` at `06:06:20 UTC`), then attempted **Airtel 1-2 DAYS (DAILY) 2.5GB** (`plan_ud_247`, Ulamadata `plan_id = 247`, customer price `₦566.50`, provider cost `₦515.00`) twice:
  - `06:08:14 UTC` (`HT_DAT_A9C217FA2945`) → Ulamadata `POST /api/data` returned `HTTP 200 {"status":"fail","Status":"failed","message":"...: API Route Failed. Please try again later."}` (`1,759ms`). **Customer wallet was automatically refunded `₦566.50` at `06:08:16 UTC` (`REFUND_HT_DAT_A9C217FA2945`).**
  - `06:35:57 UTC` (`HT_DAT_1F5D8D4DA974`) → Same upstream Ulamadata route failure (`1,641ms`). **Customer wallet was automatically refunded `₦566.50` at `06:35:59 UTC` (`REFUND_HT_DAT_1F5D8D4DA974`).**
- Other Ulamadata data routes succeeded normally (e.g., Glo AWOOF 2.5GB `plan 105` succeeded 3× on `2026-12-07`, Glo 1GB `plan 96` on `2026-12-06`, MTN 1GB `plan 20` on `2026-12-06`).
- Secondary failover (`VTpass`) cannot take over because `providers.vtpass.api_key` is empty (`key_len = 0`).

### Secondary Defect Discovered & Fixed — **Repeated `HTTP 401` Data-PIN Sync Spam** (`FIXED AND VERIFIED` — *MEDIUM*)
- `TelecomController::refreshDataPinsIfStale()` re-ran every 60 minutes on customer page loads even after Ulamadata reported `catalogue_supported: false`, firing **5 consecutive `HTTP 401 Unauthenticated` GET requests** (`/api/get-pin-networks?service=Datapin`, `/api/get-data-card-plans`, `/api/get-datapin-plans`, `/api/get-data-pins`, `/api/get-data-card`), adding ~2.1s latency and polluting `provider_logs`.
- **Resolution:** Added 24-hour (`86400s`) backoff when `catalogue_supported === false` (manual admin force-sync still works after `60s`). Latency dropped from ~2.1s to **`224ms`**, with **`0` new `401` calls**.

---

## 2. Complete Telecom Service Inventory & 11. Results by Service

| Service Category | Inventory | Status Classification | Notes |
|------------------|-----------|-----------------------|-------|
| **MTN / Airtel / Glo / 9mobile VTU Airtime** | 4 networks (`1=MTN, 2=Airtel, 3=Glo, 4=9mobile`) | `FIXED, AWAITING PROVIDER CONFIRMATION` | Safeguard dry-run `allowed: true` (`break_even`, `0%` discount, `₦0.00` loss) across all 4 networks; `/api/telecom/plans` now serves `airtime_discount_percent: 0`. No live charge executed without authorization. |
| **Data Bundles (157 Active Profitable Plans)** | `179` total rows in `telecom_plans` (`157` active served publicly; `4` locked loss-blocked hidden; `18` legacy/anomaly/missing disabled) | `EXISTING AND WORKING` *(except Airtel `plan 247`)* | MTN (`plan 20`), Glo (`plans 96, 99, 100, 105`) verified succeeding live. **Airtel `plan_ud_247` (`2.5GB 1-day`)** returned upstream Ulamadata `API Route Failed` (`BLOCKED — PROVIDER OR ACCESS REQUIRED`). |
| **4 Locked Negative-Margin Data Plans** | `plan_ud_181` (MTN 1GB 30d), `plan_ud_245` (Airtel 1GB 1d), `plan_ud_221` (Airtel 2GB Corp), `plan_ud_222` (Airtel 3GB Corp) | `IDENTIFIED, NOT YET FIXED` | Safely hidden from public `/api/telecom/plans` and blocked pre-debit. Locked below live Ulamadata cost due to `admin_price_locked = 1`. Intentionally not altered without owner approval. |
| **Cable TV Subscriptions** | `106` total (`96` active), **`0` negative-margin plans** | `EXISTING AND WORKING` | Endpoint `200 OK` (`107ms`), `0` cost leaks. Live Ulamadata `/api/get-cable` `200 OK`. Note: Ulamadata float (`₦6,863.43`) is below higher bouquets (e.g. GOtv Max `₦8,500`). |
| **Electricity Payments** | `12` total (`12` active DISCOs), `0.30%` upstream discount | `EXISTING AND WORKING` | Endpoint `200 OK` (`100ms`), `0` cost leaks. Live Ulamadata `/api/get-bill` `200 OK`. |
| **Examination PINs** | `6` total (`2` active: `exm_ud_2` NECO `₦2,231.25` vs live cost `₦2,100`; `exm_ud_5` WAEC `₦5,355` vs cost `₦5,100`) | `EXISTING AND WORKING` | Both active plans profitable. Endpoint `200 OK` (`98ms`), `0` cost leaks. |
| **Bulk SMS** | Active (`bulksms_unit_price = ₦3.50`) | `EXISTING AND WORKING` | Endpoint intact; no failed Bulk SMS orders in DB. |
| **Airtime PINs (VTU PINs)** | `16` total, **`0` active** (`available_stock = 0`, `admin_disabled`) | `BLOCKED — PROVIDER OR ACCESS REQUIRED` | Endpoint `200 OK`, `0` cost leaks. All 16 denominations out of stock / admin disabled. |
| **Data PINs** | `0` denominations | `BLOCKED — PROVIDER OR ACCESS REQUIRED` | Ulamadata does not expose a public GET Data PIN catalogue (`401`). 24h backoff applied (`FIXED AND VERIFIED`, `224ms`). |
| **Airtime Swap** | `4` rows (`MTN 82%`, `AIRTEL 80%`, `GLO 75%`, `9MOBILE 75%`) | `IDENTIFIED, NOT YET FIXED` | Contains **placeholder merchant phone numbers** (`+2348030001122`, `+2348020001122`, `+2348050001122`, `+2348090001122`). Owner must verify/update before enabling. |

---

## 3. Affected API Endpoints

- `POST /api/telecom/airtime` — Was blocked (`LOSS_MAKING_SERVICE_BLOCKED`) for all networks → **Unblocked (`break_even`)**; unauthenticated probe confirmed `HTTP 401`.
- `POST /api/telecom/data` — Working end-to-end with atomic debit + auto-refund on upstream failure; Airtel `plan_ud_247` failed upstream at Ulamadata.
- `GET /api/telecom/plans` — Now returns `airtime_discount_percent: 0`, `157` profitable plans, `0` blocked plans exposed, `0` cost leaks.
- `GET /api/telecom/data-pins/denominations` — Optimized (`224ms`, no hourly `5× HTTP 401` spam), `0` cost leaks.
- `GET /api/telecom/cable-packages`, `electricity-discos`, `exam-packages`, `airtime-pins/denominations` — All `200 OK`, `0` cost leaks.

---

## 4. Provider Connectivity & Account Status

| Provider | Role | Base URL | Auth Key | Live Status | Balance / Float |
|----------|------|----------|----------|-------------|-----------------|
| **Ulamadata** | Primary Telecom (`is_default=1`) | `https://www.ulamadata.ng` | Configured (`40` chars) | **ONLINE** (`HTTP 200`, `419ms`, `type: API`) | **`₦6,863.43`** *(top up recommended for large cable/electricity orders)* |
| **VTpass** | Fallback Telecom (`auto_failover_enabled=true`) | `https://api-service.vtpass.com/api` | **MISSING (`0` chars)** | **Not Configured** | N/A — cannot execute auto-failover |

**Ulamadata Read-Only Endpoint Probes (`2026-12-08 06:57 UTC`):**
- `GET /api/user` → `200 OK` (`419ms`, wallet `₦6,863.43`)
- `GET /api/get-networks?service=airtime` → `200 OK` (`424ms`, 4 networks)
- `GET /api/get-networks?service=data` → `200 OK` (`412ms`, 4 networks)
- `GET /api/data_plans` → `200 OK` (`476ms`, `164` plans)
- `GET /api/get-exam` → `200 OK` (`406ms`, NECO `₦2,100`, WAEC `₦5,100`)
- `GET /api/get-bill` → `200 OK` (`417ms`, 12 DISCOs)
- `GET /api/get-cable` → `200 OK` (`419ms`, GOtv/DStv/StarTimes/Showmax)

---

## 5. Database Problems Discovered

- **Zero corrupted tables, zero missing telecom columns, zero stuck pending orders.**
- **1 Configuration Mismatch (`FIXED AND VERIFIED`):** `system_settings.airtime_discount_percent` was `1` while `airtime_wholesale_discount_percent` was `0.00`.
- **4 Locked Negative-Margin Data Plans (`IDENTIFIED, NOT YET FIXED` — intentionally untouched):**

| Plan ID | Ulamadata ID | Plan Name | Current Price | Live Ulamadata Cost | Margin | Suggested (+10% Markup) |
|---------|--------------|-----------|---------------|---------------------|--------|-------------------------|
| `plan_ud_181` | `181` | MTN 1GB (30-DAYS MONTHLY) | `₦434.50` | `₦490.00` | `-₦55.50` | `₦539.00` |
| `plan_ud_245` | `245` | AIRTEL 1GB (1-2 DAYS DAILY) | `₦291.50` | `₦485.00` | `-₦193.50` | `₦533.50` |
| `plan_ud_221` | `221` | AIRTEL 2GB (COPERATE) | `₦647.90` | `₦720.00` | `-₦72.10` | `₦792.00` |
| `plan_ud_222` | `222` | AIRTEL 3GB (COPERATE) | `₦810.70` | `₦1,080.00` | `-₦269.30` | `₦1,188.00` |

- **Minor Minorities:** `exm_ud_2` (NECO) DB `wholesale_cost` is `₦2,125.00` vs live Ulamadata `₦2,100.00` (selling price `₦2,231.25`, already profitable).

---

## 6. Wallet & Transaction Integrity Findings

- **Total `telecom_orders`:** `59` (`27` successful airtime `₦8,229.25`, `3` failed airtime `₦1,079.50`, `22` successful data `₦12,295.80`, `7` failed data `₦6,660.70`).
- **Pending / Stuck Orders:** **`0`**
- **Duplicate Transaction References:** **`0`** (`DUP_TX_REFS: []`)
- **Failed Orders Refunded:** **`10 / 10` (`100%`)** — **`₦0.00` unrefunded across all failed telecom orders.**
- **Double-Debit / Concurrency Protection:** Verified active in `TelecomController` (`idempotency_key` lookup + `acquireOrderLock()` + `reserveOrderWithDebit()` inside atomic DB transaction, provider call outside DB transaction, automatic idempotent `REFUND_*` on failure).
- **Error Sanitization:** Verified `purchaseData` / `topupAirtime` return generic safe customer error constants (`Security::ERR_TXN_REFUNDED` / `PricingSafeguardService::SAFE_BLOCK_MESSAGE`); raw upstream error messages stay in private `error_log` and `provider_logs`.

---

## 7. Historical Failed Telecom Orders & Reconciliation Table (Redacted PII)

| Date (UTC) | Order ID | Customer Ref | Service | Amount | Status | Debit / Refund Reference | Net Charged | Corrective Action |
|------------|----------|--------------|---------|--------|--------|--------------------------|-------------|-------------------|
| `2026-12-08 06:35:57` | `664f58b1-...c84e5` | `U-7bc135cd` | Data AIRTEL (`247`) | `₦566.50` | `failed` | `HT_DAT_1F5D8D4DA974` / `REFUND_HT_DAT_1F5D8D4DA974` | **`₦0.00`** | None — auto-refunded in 2s |
| `2026-12-08 06:08:14` | `7457a9ec-...442b1` | `U-7bc135cd` | Data AIRTEL (`247`) | `₦566.50` | `failed` | `HT_DAT_A9C217FA2945` / `REFUND_HT_DAT_A9C217FA2945` | **`₦0.00`** | None — auto-refunded in 2s |
| `2026-12-04 13:36:56` | `c07731f6-...dd824` | `U-d646a444` | Data MTN (`20`) | `₦403.70` | `failed` | `HT_DAT_0B77D1C50D86` / `REFUND_HT_DAT_0B77D1C50D86` | **`₦0.00`** | None — auto-refunded |
| `2026-11-28 05:17:57` | `1968df63-...f3103` | `U-d646a444` | Data MTN | `₦434.50` | `failed` | `HT_DAT_1E2469A16E62` / `REFUND_HT_DAT_1E2469A16E62` | **`₦0.00`** | None — auto-refunded *(separate `₦403.70` retry succeeded)* |
| `2026-11-28 05:16:00` | `e348844c-...733b5` | `U-d646a444` | Data MTN | `₦434.50` | `failed` | `HT_DAT_ECDB809A3D9A` / `REFUND_HT_DAT_ECDB809A3D9A` | **`₦0.00`** | None — auto-refunded |
| `2026-11-25 09:31:32` | `2e6ce414-...cd05e` | `U-8fbfa28f` | Airtime MTN | `₦198.00` | `failed` | `UD_AIR_F91B047A59DE` / `REFUND_UD_AIR_F91B047A59DE` | **`₦0.00`** | None — auto-refunded |
| `2026-11-21 13:23:28` | `176f3169-...e7fb0` | `U-7bc135cd` | Airtime AIRTEL | `₦784.00` | `failed` | `UD_AIR_EBDBC8352EC9` / `REFUND_UD_AIR_EBDBC8352EC9` | **`₦0.00`** | None — auto-refunded |
| `2026-11-16 20:28:26` | `72548a16-...6f07c` | `U-b124f306` | Data GLO | `₦2,127.50` | `failed` | `HT_DAT_2C45C187B665` / `REFUND_HT_DAT_2C45C187B665` | **`₦0.00`** | None — auto-refunded |
| `2026-11-16 20:24:56` | `74632e29-...d49b6` | `U-b124f306` | Data GLO | `₦2,127.50` | `failed` | `HT_DAT_FA8F48E45440` / `REFUND_HT_DAT_FA8F48E45440` | **`₦0.00`** | None — auto-refunded |
| `2026-11-12 20:29:19` | `91d70bae-...cef6e` | `U-b124f306` | Airtime AIRTEL | `₦97.50` | `failed` | `UD_AIR_07B9DE7F98CB` / `REFUND_UD_AIR_07B9DE7F98CB` | **`₦0.00`** | None — auto-refunded |

*Customer `U-7bc135cd` balance confirmed intact at **`₦646.00`** (includes today's `₦600.00` Paystack deposit + both `₦566.50` refunds). All 3 `support_tickets` rows in DB are closed Oct 2026 general inquiries.*

---

## 8. Repairs Completed

1. **Pre-change Backup Created (outside webroot):** `/home/qfqzpeqx/backups_telecom_incident_20261208_0703/` (`TelecomController.php.bak` `323,818` bytes + `system_settings_pre_fix.json`). (`FIXED AND VERIFIED`)
2. **Unblocked VTU Airtime (All 4 Networks, Zero Loss):** Updated `system_settings.airtime_discount_percent` from `1` → `0.00` (matching verified `0.00%` Ulamadata wholesale discount). (`FIXED AND VERIFIED` in safeguard/API; `FIXED, AWAITING PROVIDER CONFIRMATION` for authorized live recharge test)
3. **Stopped Hourly `5× HTTP 401` Data-PIN Sync Spam:** Deployed 24-hour backoff in `TelecomController::refreshDataPinsIfStale()` when `catalogue_supported === false` (SHA-256 verified live `efd2a02aea4a7261...`, OPcache invalidated, class reflection verified). (`FIXED AND VERIFIED`)

---

## 9. Repairs Still Outstanding

1. **Authorized Live Small-Amount Airtime Test:** Execute one real ₦50–₦100 airtime purchase using an authorized owner account to confirm upstream Ulamadata fulfilment post-unblock. (`FIXED, AWAITING PROVIDER CONFIRMATION`)
2. **Airtel Daily 2.5GB (`plan_ud_247`) Route:** Escalate upstream `API Route Failed` on `plan_id = 247` to Ulamadata support (or temporarily toggle `plan_ud_247` off in Admin until Ulamadata restores that route). (`BLOCKED — PROVIDER OR ACCESS REQUIRED`)
3. **Configure VTpass API Key (Failover):** Add VTpass credentials in Admin > Provider Settings if automatic failover during Ulamadata route outages is desired. (`BLOCKED — PROVIDER OR ACCESS REQUIRED`)
4. **Unlock/Reprice 4 Locked Data Plans:** Review `plan_ud_181`, `plan_ud_245`, `plan_ud_221`, `plan_ud_222` in Admin > Pricing Safeguard. (`IDENTIFIED, NOT YET FIXED`)
5. **Top Up Ulamadata Float & Negotiate Airtime Discount:** Current float is `₦6,863.43` (sufficient for airtime/data, below large cable/electricity orders). Also ask Ulamadata about enabling API airtime discount if you wish to re-offer a customer discount profitably. (`IDENTIFIED, NOT YET FIXED`)
6. **Update Airtime Swap Merchant Phones:** Replace placeholder `+23480X0001122` numbers in `airtime_swap_configs`. (`IDENTIFIED, NOT YET FIXED`)
7. **Rotate cPanel Password:** Password shared earlier in chat is still active (`login_only=1` succeeded) — rotate immediately. (`IDENTIFIED, NOT YET FIXED`)

---

## 10. Tests Performed & 13. Live Production Verification

| Test | Result |
|------|--------|
| `GET https://hambaktech.com.ng/api/health` | **`200 OK`** (`96ms`, `0` leaks) |
| `GET https://hambaktech.com.ng/api/telecom/plans` | **`200 OK`**, `157` plans, **`airtime_discount_percent = 0`**, `0` blocked plans exposed, `0` cost leaks |
| `GET https://hambaktech.com.ng/api/telecom/cable-packages` | **`200 OK`** (`107ms`, `0` leaks) |
| `GET https://hambaktech.com.ng/api/telecom/electricity-discos` | **`200 OK`** (`100ms`, `0` leaks) |
| `GET https://hambaktech.com.ng/api/telecom/exam-packages` | **`200 OK`** (`98ms`, `0` leaks) |
| `GET https://hambaktech.com.ng/api/telecom/airtime-pins/denominations` | **`200 OK`** (`595ms`, `0` leaks) |
| `GET https://hambaktech.com.ng/api/telecom/data-pins/denominations` | **`200 OK`** (`224ms`, `0` leaks, **`0` new `401` calls in `provider_logs`**) |
| Unauthenticated `POST /api/telecom/airtime` | **`HTTP 401`** (auth middleware intact) |
| `PricingSafeguardService::evaluate()` — Airtime (`MTN ₦100`, `AIRTEL ₦500`, `GLO ₦600`, `9MOBILE ₦640`) | All 4: **`allowed: true`**, `break_even`, `margin: 0`, `loss: 0` |
| `PricingSafeguardService::evaluate()` — Profitable Data (`plan_ud_20`, `plan_ud_105`, `plan_ud_247`) | All 3: **`allowed: true`**, `profitable` |
| `PricingSafeguardService::evaluate()` — Locked Loss Plans (`plan_ud_181`, `221`, `222`, `245`) | All 4: **`allowed: false`**, `loss_blocked` |
| Live Ulamadata read-only probes (`/user`, `/get-networks`, `/data_plans`, `/get-exam`, `/get-bill`, `/get-cable`) | All **`200 OK`** (`406–476ms`, float `₦6,863.43`) |

---

## 12. Confirmation That Customer Balances & Historical Records Remain Preserved

Verified immediately before and after deployment (zero customer funds spent, zero records deleted or altered):
- `users`: **`49`** | `wallets`: **`49`** | `SUM(wallets.balance)`: **`₦942,601.45`** *(before: `₦942,601.45`, after: `₦942,601.45`, delta: `₦0.00`)*
- Customer `U-7bc135cd` balance: **`₦646.00`** *(includes today's `₦600.00` deposit + both `₦566.50` auto-refunds)*
- `telecom_orders`: **`59`** | `transactions`: **`135`** | `wallet_ledger`: **`135`**
- All ephemeral audit PHP scripts were immediately deleted from `public_html/api/` after execution.

---

## Backup Location & Rollback Procedure

- **Backup Directory (outside public webroot):** `/home/qfqzpeqx/backups_telecom_incident_20261208_0703/`
  - `TelecomController.php.bak` (`323,818` bytes)
  - `system_settings_pre_fix.json` (contains prior `airtime_discount_percent = "1"`)

```bash
# Rollback TelecomController.php if ever needed
cp /home/qfqzpeqx/backups_telecom_incident_20261208_0703/TelecomController.php.bak /home/qfqzpeqx/public_html/api/controllers/TelecomController.php
```
*(To change `airtime_discount_percent` later, use Admin > Pricing Safeguard rather than reverting to an unbacked `1%` discount, which would re-trigger `LOSS_MAKING_SERVICE_BLOCKED`.)*
