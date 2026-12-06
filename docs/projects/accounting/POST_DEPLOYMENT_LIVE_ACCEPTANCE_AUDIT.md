# HAMBAK TECH & SERVICES — Post-Deployment Live Financial Acceptance Audit (Read-Only)

**Audit Timestamp:** `2026-12-06` (post-deploy of `2026-12-06T21:26:53Z`)  
**Environment:** Live Production — `https://hambaktech.com.ng` (`qfqzpeqx_hambak`, PHP `8.3.37`, MySQL `8.0.42`)  
**Session Mode:** **STRICTLY READ-ONLY** (`SET SESSION TRANSACTION READ ONLY` enforced at MySQL session level; **0** rows modified, **0** prices changed, **0** wallet adjustments, **0** live purchases).

> **Honest Financial Health Verdict:** **Safeguards are LIVE and blocking ongoing negative-margin losses, BUT historical accounting reconciliation is NOT yet closed.** Before declaring HAMBAK fully financially healthy, explicit owner authorization is required to: (a) decide pricing/subsidy on the 5 `loss_blocked` services, (b) run a controlled historical accounting re-sync for the 18 legacy `customer_refund` rows (`-₦13,955.20`) and 12 incomplete cost-separation rows, and (c) review/resolve the 6 historical wallet-vs-ledger balance differences (`+₦513,353.50` net).

---

## 1. All 5 `loss_blocked` Services (Verified Live SQL)

| # | Service ID | Service Name / Key | Provider | Customer Price | Provider Cost | Margin | Status / Lock |
|---|---|---|---|---:|---:|---:|---|
| 1 | `airtime:*` | Airtime VTU (1% cust disc vs 0% prov disc) | `ulamadata` | 99.00% (`₦99.00/₦100`) | 100.00% (`₦100.00/₦100`) | **-1.00% (`-₦1.00/₦100`)** | `loss_blocked` |
| 2 | `plan_ud_222` | AIRTEL 3GB (COPERATE) | `ulamadata` | `₦810.70` | `₦1,215.00` | **`-₦404.30`** | `loss_blocked` (`admin_price_locked=1`) |
| 3 | `plan_ud_245` | AIRTEL 1GB (1-2 DAYS (DAILY)) | `ulamadata` | `₦291.50` | `₦485.00` | **`-₦193.50`** | `loss_blocked` (`admin_price_locked=1`) |
| 4 | `plan_ud_221` | AIRTEL 2GB (COPERATE) | `ulamadata` | `₦647.90` | `₦810.00` | **`-₦162.10`** | `loss_blocked` (`admin_price_locked=1`) |
| 5 | `plan_ud_181` | MTN 1GB (30-DAYS (MONTHLY)) | `ulamadata` | `₦434.50` | `₦455.00` | **`-₦20.50`** | `loss_blocked` (`admin_price_locked=1`) |

- Other active catalog tables (`cable_packages`, `exam_packages`, `airtime_pin_denominations`, `data_pin_denominations`): **0** negative-margin active services.

---

## 2. Blocked-Service Purchase Prevention

- **Live Customer Catalog (`GET /api/telecom/plans`):** **VERIFIED** — Returned `157` active visible plans; **`exposed_blocked = []`** (`plan_ud_181`, `plan_ud_221`, `plan_ud_222`, `plan_ud_245` are completely omitted).
- **Direct API & Concurrent Purchases:**
  - *Staging verified:* `₦500` airtime blocked (`HTTP 409`, `leaked=[]`); 4 concurrent invalid airtime API calls all rejected (`4xx`).
  - *Production:* **NOT executed** (requires mutating/purchase POST probes; request separate authorization using a dedicated test account to verify live `409` responses directly on `hambaktech.com.ng`).

---

## 3. Paystack Webhook & Idempotency Verification

- **Signature validation (code verified):** `PaystackAdapter::validateWebhookSignature()` computes `hash_hmac('sha512', $rawBody, $this->secretKey)` and validates with constant-time `hash_equals()`.
- **Live DB duplicate reference check (`qfqzpeqx_hambak`):**
  - Duplicate `transactions.reference`: **`0` rows**
  - Duplicate `(wallet_ledger.reference, type)`: **`0` rows**
- **Live payment/webhook table counts:** `payment_records: 71`, `ProviderWebhookLog: 30`, `ProviderWebhookConfig: 5`, `PaymentTransaction: 2`, `paystack_dva_settlements: 1`.
- **Minor Finding:** Table `paystack_dva_audit_logs` does not exist on `qfqzpeqx_hambak` (SQLSTATE `42S02` when queried). Invalid-signature logging should be checked to confirm it safely catches/uses the active audit table without failing webhook responses.
- **Controlled live webhook credit test:** **NOT executed** (would mutate wallet/ledger; requires separate authorization).

---

## 4. Live Wallet Funding, Deductions, Refunds & Transactions (All-Time)

### `transactions` (118 rows, all status `successful`)
| Category | Count | Total Amount |
|---|---:|---:|
| `funding` | 21 | `₦9,999.00` |
| `manual_adjustment` | 18 | `₦9,025.20` |
| `modification_refund` | 1 | `₦6,000.00` |
| `refund` | 1 | `₦130.00` |
| `airtime` | 31 | `₦9,406.75` |
| `data_purchase` | 24 | `₦16,272.50` |
| `nin_modification` | 3 | `₦66,000.00` |
| `nin_verification` | 18 | `₦2,980.00` |
| `bvn_verification` | 1 | `₦150.00` |

### `wallet_ledger` (118 rows)
- `CREDIT`: **41** rows (`₦25,154.20`)
- `DEBIT`: **77** rows (`₦94,809.25`)

---

## 5. Account-by-Account Wallet Balance vs. Ledger Reconciliation (All 41 Accounts)

- **Matched accounts:** **35 / 41**
- **Accounts with historical differences (unmodified):** **6 / 41** (Total net diff: **`+₦513,353.50`** — `SUM(wallets.balance) = ₦443,698.45` vs `SUM(ledger_net) = -₦69,655.05`)

| User ID | Role | Masked Email | Wallet Balance | Ledger Net | Diff (`wallet - ledger`) | Ledger Entries |
|---|---|---|---:|---:|---:|---:|
| `usr_superadmin` | `superadmin` | `ad***@hambaktech.com.ng` | `₦431,721.40` | `-₦68,278.60` | **`+₦500,000.00`** | 24 |
| `usr-2581daa91cc85efbe0256802c08b51ec` | `student` | `oy***@gmail.com` | `₦9,137.50` | `-₦2,622.00` | **`+₦11,759.50`** | 12 |
| `usr-38363e6cf63444b63b83309fa484114a` | `manager` | `ha***@gmail.com` | `₦1,105.00` | `-₦297.00` | **`+₦1,402.00`** | 4 |
| `usr-07c61aa7b236eaccdc0d2e2d076173a2` | `customer` | `fa***@gmail.com` | `₦16.00` | `-₦84.00` | **`+₦100.00`** | 13 |
| `usr-05e373a22e3b0a5d972edd0c9b79dea0` | `superadmin` | `ha***@gmail.com` | `₦3.25` | `-₦48.75` | **`+₦52.00`** | 1 |
| `usr-66f758633889bf584da4687050775475` | `customer` | `al***@gmail.com` | `₦340.00` | `+₦300.00` | **`+₦40.00`** | 1 |

### Wallet Balances by Role
- `customer` (35): **`₦1,731.30`**
- `student` (2): **`₦9,137.50`** *(⚠️ Risk note: verify whether `student` wallets should be included in `customer_wallet_liabilities`, which currently reports `₦1,731.30` for `customer` role only.)*
- `manager` (2): **`₦1,105.00`**
- `superadmin` (2): **`₦431,724.65`**

---

## 6. All-Time `accounting_entries` Revenue, Costs, Refunds & Profit (Live SQL)

| `entry_category` | Rows | Gross Sum | Revenue Sum | Cost Sum | Fee Sum | Net Profit Impact |
|---|---:|---:|---:|---:|---:|---:|
| `website_service_sale` | 89 | `₦98,282.75` | `₦98,282.75` | `₦72,011.50` | `₦0.00` | `₦26,271.25` |
| `wallet_funding` | 22 | `₦15,018.28` | `₦0.00` | `₦0.00` | `₦130.50` | `-₦130.50` |
| `wallet_credit_adjustment` | 2 | `₦1,200.00` | `₦0.00` | `₦0.00` | `₦0.00` | `₦0.00` |
| `customer_refund` *(legacy pre-sync)* | 18 | `₦13,955.20` | **`-₦13,955.20`** | `₦0.00` | `₦0.00` | **`-₦13,955.20`** |

- **Outstanding Historical Discrepancies (Unmodified per Restriction):**
  1. **18 legacy `customer_refund` rows (`-₦13,955.20`)** still carry pre-Phase-2 negative revenue values until an authorized historical re-sync is triggered via Module 12 / `syncAccountingWebsiteTransactions`.
  2. **12 active `website_service_sale` entries** still lack `internal_fulfilment_cost` metadata pending authorized historical re-sync.
  3. **5 confirmed historical negative-margin UlamaData airtime orders (`-₦15.00` total loss):** `UD_AIR_9A27F87BAE0C` (`-₦5.00`), `UD_AIR_ADA5A529FDE3` (`-₦2.00`), `UD_AIR_224C2D9C5684` (`-₦1.00`), `UD_AIR_2D57866F9A2B` (`-₦5.00`), `UD_AIR_DAE17E2D5872` (`-₦2.00`).

---

## 7. Customer-Facing Data Protection
- **VERIFIED LIVE:** All 6 customer catalog endpoints (`plans`, `cable-packages`, `electricity-discos`, `exam-packages`, `airtime-pins/denominations`, `data-pins/denominations`) expose **0** internal cost/pricing/credential fields (`wholesale_cost`, `api_discount`, `cost_price`, `provider_cost`, `markup_percent`, `pricing_mode`, `fixed_price`, `admin_price_locked`, `provider_plan_id`, `provider_disco_id`).

---

## 8. Admin Roles & Permissions
- Live `users` roles: `customer: 35`, `student: 2`, `manager: 2`, `superadmin: 2`.
- **Console accounts (4 total):** 2 `superadmin` (`usr_superadmin`, `usr-05e373a22e3b0a5d972edd0c9b79dea0`), 2 `manager` (`usr-38363e6cf63444b63b83309fa484114a`, `usr-4165d21d74adc6f334addfa4787a183e`).
- **Unauthorized `supervisor` role:** **NONE (`0` accounts, `0` code roles).**

---

## 9. Original NECO & Existing Production Services
- Original NECO exam PIN product intact (`exm_ud_2`: `NECO`, sell `₦2,231.25`, wholesale `₦2,125.00`, margin **`+₦106.25`**, active; legacy `exm_neco` inactive).
- Unapproved NECO NCEE bulk-registration tables are **not** on production (`neco_tables: []`), remaining isolated on staging.
- Existing service tables intact: `kyc_submissions: 11`, `modification_requests: 3`, `enrolment_orders: 0`, `printing_orders: 1`, `support_tickets: 3`, `referrals: 2`, `notifications: 217`, `telecom_orders: 54`.

---

## 10. Verified Backup Accessibility & Rollback Procedure
- Backup folder outside webroot: `/home/qfqzpeqx/backups_fin_phase1_4_20261206_212404/`
  - `qfqzpeqx_hambak_20261206_212404.sql.gz` — **`15,027,281` bytes** (gzip verified, `24,278,772` bytes raw SQL)
  - `api_and_index_full_pre_deploy_20261206_212404.tar.gz` — **`394,786` bytes** (12 pre-deploy files verified)
- Full rollback steps: see `docs/projects/accounting/PRODUCTION_DEPLOYMENT_AND_ROLLBACK_RUNBOOK.md` Section 6 (extract `api_and_index_full_pre_deploy_20261206_212404.tar.gz` into `public_html/`, remove `api/cron/periodic_accounting_reports.php`, and optionally execute the 4 `*_rollback.sql` scripts in reverse order).

---

## Tests Requiring Separate Authorization (Not Executed in Read-Only Audit)
1. Live direct API & concurrent purchase probes against `airtime:*` and `plan_ud_222` using a dedicated test account to confirm `409 Conflict` directly on production.
2. Controlled Paystack test/sandbox webhook delivery & duplicate replay test.
3. Historical accounting re-sync (to repair the 18 legacy `customer_refund` rows and 12 incomplete cost-separation rows).
4. Audit-logged opening-balance controlled adjustments (only after owner confirms source of the 6 pre-ledger wallet differences).
