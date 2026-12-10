# HAMBAK TECH & SERVICES — Live Production Login Incident & System Audit Report

- **Target Environment:** `https://hambaktech.com.ng` (Live cPanel Shared Hosting)
- **Incident Priority:** CRITICAL (Complete customer & admin login outage)
- **Audit & Restoration Window:** 2026-12-08 ~02:56–02:58 UTC
- **Overall Status:** `FIXED AND VERIFIED` (Zero database modifications; all customer records and wallet balances preserved)

---

## Status Label Legend

- `FIXED AND VERIFIED` — Confirmed root cause or defect repaired live and verified via post-fix testing.
- `FIXED, AWAITING VERIFICATION` — Repaired, pending external confirmation.
- `EXISTING AND WORKING` — Inspected live and confirmed healthy with no changes required.
- `IDENTIFIED, NOT YET FIXED` — Documented finding intentionally left untouched (out of emergency scope or requires owner authorization).
- `BLOCKED — ACCESS REQUIRED` — Requires external action or credentials not available.

---

## 1. Root Cause of Login Failure

**Status:** `FIXED AND VERIFIED` | **Severity:** CRITICAL

All PHP API requests across the entire cPanel account (`hambaktech.com.ng/api/*` and `staging.hambaktech.com.ng/api/*`), including `POST /api/auth/login` and `GET /api/health`, were returning **`HTTP 503 Service Unavailable`** from LiteSpeed due to **CloudLinux `lvenproc` (Number of Processes/Threads) exhaustion at `50 / 50`**.

### Confirmed Timeline & Mechanism
1. On **2026-12-07 21:19 UTC**, an SSL certificate was issued for `hambakai.hambaktech.com.ng`.
2. On **2026-12-07 22:18 UTC**, `/home/qfqzpeqx/hambakai_app` (**Node.js v22.23.5** via LiteSpeed `lsnode` / CloudLinux Passenger) was deployed onto the same cPanel account alongside:
   - `/home/qfqzpeqx/hambak_app` (`business.hambaktech.com.ng`, also Node.js 22 via Passenger)
   - A stale, broken Passenger registration `HambakTech` (`enabled: 1`, `base_uri: "/"` on `hambaktech.com.ng`, pointing to non-existent `/home/qfqzpeqx/hambaktech`).
3. Each Node.js 22 runtime spawns ~15–22 V8/libuv background threads by default. Running both Node.js 22 apps plus the stale registration permanently pinned the account at **`50 / 50` `lvenproc`** (hard ceiling), preventing LiteSpeed from spawning even a single `lsphp83` worker for authentication or API requests.

---

## 2. Other Problems Discovered & 3. Severity Matrix

| # | Finding | Severity | Status | Summary |
|---|---------|----------|--------|---------|
| 1 | CloudLinux `lvenproc` exhaustion (`50/50`) causing site-wide API `503` | **CRITICAL** | `FIXED AND VERIFIED` | Node.js 22 thread pools across sibling apps starved `lsphp83` workers. Capped thread pools and disabled stale app (`50/50` → `29/50`, `34/50` under load). |
| 2 | Exposed temporary deployment script in live API webroot (`public_html/api/_tmp_neco_prod_ops.php`, `41,196` bytes) | **HIGH** | `FIXED AND VERIFIED` | Left behind on `2026-12-07 19:09:39 UTC`. Moved out of webroot to incident backup folder. |
| 3 | World-writable `public_html/.htaccess` (`0666`) | **HIGH** | `FIXED AND VERIFIED` | Tightened file permissions from `0666` to `0644`. |
| 4 | Stale enabled Passenger app `HambakTech` pointing to missing `/home/qfqzpeqx/hambaktech` | **MEDIUM** | `FIXED AND VERIFIED` | Disabled via cPanel `PassengerApps::disable_application`. |
| 5 | `hambakai.hambaktech.com.ng` `MODULE_NOT_FOUND` crash entries in `/home/qfqzpeqx/logs/hambakai_passenger.log` (`156` lines) | **MEDIUM** | `IDENTIFIED, NOT YET FIXED` | Node.js `server.cjs` crash loops consume `lvenproc` headroom on shared hosting. Recommend fixing app packaging or isolating Node.js apps onto a separate cPanel/VPS (or raising host `lvenproc` limit above `50`). |
| 6 | Unresolved DNS for `app.hambaktech.com.ng` | **MEDIUM** | `IDENTIFIED, NOT YET FIXED` | Directory exists in home folder, but DNS returns `Name or service not known`. |
| 7 | Pre-existing financial audit items (5 `loss_blocked` services, 18 legacy `customer_refund` rows `-₦13,955.20`, 12 `website_service_sale` rows missing `internal_fulfilment_cost` metadata, 6 historical pre-ledger wallet discrepancies `+₦513,353.50` net) | **MEDIUM** | `IDENTIFIED, NOT YET FIXED` | Intentionally left unmodified pending explicit owner authorization. |
| 8 | Missing `paystack_dva_audit_logs` table & earlier `2026-12-07 19:07 UTC` `NecoPaymentService` `Unknown column 'internal_cost'` log | **LOW** | `IDENTIFIED, NOT YET FIXED` | Service was updated at `19:08:03 UTC` and `neco_candidates` has the cost column; monitor DVA/NECO logs. |
| 9 | 20 user accounts with `email_verified = 0` | **LOW** | `IDENTIFIED, NOT YET FIXED` | Existing unverified customer signups; preserved as-is. |
| 10 | cPanel password shared in chat earlier | **HIGH (Operational)** | `IDENTIFIED, NOT YET FIXED` | Owner must rotate the cPanel password immediately. |

---

## 4. Files and Components Affected

- **cPanel Passenger Registry:** Disabled stale app `HambakTech` (was mapped to `hambaktech.com.ng`, `base_uri: "/"`).
- **`/home/qfqzpeqx/hambakai.hambaktech.com.ng/.htaccess`:** Added `SetEnv UV_THREADPOOL_SIZE 1` and `SetEnv NODE_OPTIONS "--v8-pool-size=1"` under `<IfModule Litespeed>` and `<IfModule mod_env.c>`, then touched `tmp/restart.txt`.
- **`/home/qfqzpeqx/business.hambaktech.com.ng/.htaccess`:** Added `SetEnv UV_THREADPOOL_SIZE 1` and `SetEnv NODE_OPTIONS "--v8-pool-size=1"` under `<IfModule Litespeed>` and `<IfModule mod_env.c>`, then touched `tmp/restart.txt`.
- **`/home/qfqzpeqx/public_html/.htaccess`:** Permissions hardened from `0666` to `0644` (content unchanged).
- **`/home/qfqzpeqx/public_html/api/_tmp_neco_prod_ops.php`:** Moved out of public webroot into `/home/qfqzpeqx/backups_login_incident_20261208_025614/_tmp_neco_prod_ops.php`.
- **Application Source Code:** Zero PHP or React source code files modified during this incident. All ephemeral diagnostic scripts (`_ping_*.php`, `_prd_full_diag_*.php`, `_prd_e2e_*.php`) were deleted immediately after execution.

---

## 5. Database Changes

**None.** Zero schema modifications, zero data updates, zero password resets, zero balance changes, and zero table drops/truncations were executed against `qfqzpeqx_hambak`.

---

## 6. cPanel Environment & Hosting Audit

| Resource / Component | Observed Value | Status |
|----------------------|----------------|--------|
| `lvenproc` (Processes/Threads) | Before: **`50 / 50`** (hard lock) → Immediately after: **`29 / 50`** → Under full test load: **`34 / 50`** (16 slots free) | `FIXED AND VERIFIED` |
| `lveep` (Entry Processes) | Before: `7 / 20` → After: `5 / 20` | `FIXED AND VERIFIED` |
| Physical RAM (`pmem`) | Before: `188 MB` → Immediately after: `85 MB` → Under full test load: `109 MB` | `FIXED AND VERIFIED` |
| Disk Usage | `2,325.45 MB / 30,000 MB` (`~7.75%`) | `EXISTING AND WORKING` |
| Inode Usage | `11,408 / 250,000` (`~4.56%`) | `EXISTING AND WORKING` |
| PHP Runtime | `PHP 8.3.37` (`litespeed` SAPI), `memory_limit=256M`, `max_execution_time=30`, `upload_max_filesize=32M`, `post_max_size=32M`, OPcache enabled, all 11 required extensions loaded (`missing_exts: []`) | `EXISTING AND WORKING` |
| PHP Sessions | `/var/cpanel/php/sessions/ea-php83` (`writable: true`) | `EXISTING AND WORKING` |
| SSL Certificates | All 5 hosts valid & non-self-signed: `hambaktech.com.ng` (exp `2027-02-04`), `test` (`2027-02-05`), `business` (`2027-02-25`), `staging` (`2027-03-01`), `hambakai` (`2027-03-07`) | `EXISTING AND WORKING` |
| Cron Jobs | `0 11 * * * /usr/local/bin/ea-php83 /home/qfqzpeqx/public_html/api/cron/daily_accounting_report.php` intact | `EXISTING AND WORKING` |
| Sibling Node.js Apps | `hambakai.hambaktech.com.ng` (`200 OK`) & `business.hambaktech.com.ng` (`200 OK`) running after graceful restart | `EXISTING AND WORKING` |

---

## 7. Repairs Completed

1. **Incident backup created** outside webroot at `/home/qfqzpeqx/backups_login_incident_20261208_025614/`. (`FIXED AND VERIFIED`)
2. **Disabled stale Passenger app** `HambakTech` pointing to non-existent `/home/qfqzpeqx/hambaktech`. (`FIXED AND VERIFIED`)
3. **Capped Node.js 22 thread pools** (`UV_THREADPOOL_SIZE=1`, `NODE_OPTIONS="--v8-pool-size=1"`) for both `hambakai.hambaktech.com.ng` and `business.hambaktech.com.ng` and gracefully recycled both apps via `tmp/restart.txt`. (`FIXED AND VERIFIED`)
4. **Hardened `public_html/.htaccess` permissions** from `0666` to `0644`. (`FIXED AND VERIFIED`)
5. **Removed temporary script from webroot** (`public_html/api/_tmp_neco_prod_ops.php` moved into incident backup directory). (`FIXED AND VERIFIED`)

---

## 8. Repairs Still Outstanding

1. **Rotate cPanel password** immediately (previously shared in chat). (`IDENTIFIED, NOT YET FIXED`)
2. **Prevent future `lvenproc` saturation:** Currently `34/50` under load (16 slots free). Either request the host to increase `lvenproc` above `50`, or move the Node.js 22 apps (`hambakai`, `business`) to a separate cPanel account or VPS, and resolve `MODULE_NOT_FOUND` crashes in `hambakai_passenger.log`. (`IDENTIFIED, NOT YET FIXED`)
3. **DNS for `app.hambaktech.com.ng`:** Add DNS record or remove unused directory. (`IDENTIFIED, NOT YET FIXED`)
4. **Owner review of prior financial audit items:** 5 `loss_blocked` services (`airtime:*`, `plan_ud_222`, `plan_ud_245`, `plan_ud_221`, `plan_ud_181`), 18 legacy refunds (`-₦13,955.20`), 12 incomplete cost rows, and 6 historical wallet-vs-ledger variances (`+₦513,353.50` net). (`IDENTIFIED, NOT YET FIXED`)
5. **Real-password login smoke test by owner:** Because no real user password was reset, confirm interactive login with an actual owner/customer credential in a browser. (`BLOCKED — ACCESS REQUIRED` for plaintext user password; token/session/hash paths verified below)

---

## 9. Tests Performed and Results

### Public HTTP & Availability
- `GET https://hambaktech.com.ng/` → **`200 OK`** (`21,333` bytes; bundle `/assets/index-CxCNnl4W.js` **`200 OK`**, `125,711` bytes) — `EXISTING AND WORKING`
- `GET https://hambaktech.com.ng/api/health` → **`200 OK`** (`PHP 8.3.37`, `MySQL 8.0.42`, `pdo_mysql`, `status: healthy`; was `503`) — `FIXED AND VERIFIED`
- `GET https://staging.hambaktech.com.ng/api/health` → **`200 OK`** (was `503`) — `FIXED AND VERIFIED`
- `POST https://hambaktech.com.ng/api/auth/login` (invalid credential probe) → **`401 Invalid email or password.`** (was `503`) — `FIXED AND VERIFIED`
- `GET https://hambakai.hambaktech.com.ng/` → **`200 OK`** — `EXISTING AND WORKING`
- `GET https://business.hambaktech.com.ng/` → **`200 OK`** — `EXISTING AND WORKING`
- `GET https://test.hambaktech.com.ng/` → **`200 OK`** — `EXISTING AND WORKING`

### Password Hash Compatibility (`PHP 8.3.37`)
- `bcrypt` (`$2y$`, 43 users): `password_verify` verified **`true`** — `EXISTING AND WORKING`
- `argon2id` (`$argon2id$`, 6 users): `password_verify` verified **`true`** — `EXISTING AND WORKING`

### Authenticated Multi-Role Live Matrix
*(Transient sessions minted without resetting any password and immediately revoked via `POST /api/auth/logout` → `200 OK` for all 4 roles.)*

| Role | Endpoints Tested | Result |
|------|------------------|--------|
| `customer` | `/api/auth/me` (`200`, includes wallet balance, `19,783b`), `/api/wallet/transactions` (`200`), `/api/telecom/orders` (`200`), `/api/support/tickets` (`200`), `/api/neco/config` (`200`), `/api/admin/accounting/bi/executive` (**`403`**), `/api/admin/pricing/safeguard/overview` (**`403`**), `/api/auth/logout` (`200`) | **PASS** — RBAC enforced |
| `staff` | `/api/auth/me` (`200`), `/api/admin/accounting/bi/executive` (**`403`**), `/api/auth/logout` (`200`) | **PASS** — RBAC enforced |
| `manager` | `/api/auth/me` (`200`), `/api/admin/accounting/bi/executive` (`200`), `/api/auth/logout` (`200`) | **PASS** |
| `superadmin` | `/api/auth/me` (`200`), `/api/admin/accounting/overview` (`200`), `/api/admin/accounting/bi/executive` (`200`), `/api/admin/accounting/bi/services` (`200`), `/api/admin/accounting/bi/providers` (`200`), `/api/admin/accounting/bi/alerts` (`200`), `/api/admin/accounting/reconciliation/validate` (`200`), `/api/admin/pricing/safeguard/overview` (`200`), `/api/admin/routing/services` (`200`), `/api/admin/neco/sessions` (`200`), `/api/auth/logout` (`200`) | **PASS** |

*(Note: Probing non-registered shorthand paths `/api/wallet`, `/api/wallet/balance`, `/api/notifications`, `/api/referrals` returned `404` as expected; wallet balance is returned inside `/api/auth/me`.)*

### Customer Cost-Leakage Security Check (Unauthenticated)
- Checked 6 public catalog endpoints (`plans`, `cable-packages`, `electricity-discos`, `exam-packages`, `airtime-pins/denominations`, `data-pins/denominations`): **`leaks = []`** (zero internal provider cost fields exposed) — `EXISTING AND WORKING`.

---

## 10. Confirmation of Customer Records & Wallet Balance Preservation

Inspected live database `qfqzpeqx_hambak` (`203` tables) — **all records intact, zero financial transactions altered or created**:

- `users`: **49** (`customer: 37`, `manager: 3`, `staff: 4`, `student: 2`, `superadmin: 3`; **0** unauthorized `supervisor` roles; `20` unverified emails)
- `wallets`: **49** | `SUM(wallets.balance)`: **`₦942,001.45`**
- `wallet_ledger`: **130** | `transactions`: **130** | `accounting_entries`: **135** | `telecom_orders`: **57**
- `kyc_submissions`: **11** | `modification_requests`: **3** | `enrolment_orders`: **0** | `printing_orders`: **1**
- `support_tickets`: **3** | `referrals`: **2** | `notifications`: **232**
- NECO Phase 8 tables (deployed independently 2026-12-07 18:58–19:08 UTC): `neco_exam_sessions`: **1**, `neco_candidates`: **25**, `neco_registration_batches`: **4**
- Email infrastructure tables: `SmtpConfig`: **1**, `EmailTemplate`: **38**, `EmailVerification`: **133**, `email_logs`: **344**, `announcement_email_deliveries`: **41**

---

## 11. Confirmation of Customer and Admin Login

- **`POST /api/auth/login`:** Restored from `503 Service Unavailable` to normal auth processing (`401 Invalid email or password.` on invalid credentials).
- **Password verification (`PHP 8.3.37`):** Confirmed working for both `bcrypt` (43 users) and `argon2id` (6 users).
- **Authenticated sessions & logout:** Verified end-to-end (`200 OK`) across `customer`, `staff`, `manager`, and `superadmin`, with strict `403` admin isolation on `customer` and `staff`, and all test sessions revoked via `POST /api/auth/logout`.
- **Plaintext password note:** No real user passwords were reset or modified; interactive browser sign-in with an existing account password can be confirmed directly by the owner.

---

## 12. Confirmation That the Live Website Works End-to-End

Verified live across frontend SPA delivery (`https://hambaktech.com.ng/` `200 OK` + JS bundle `200 OK`), PHP/MySQL API health (`200 OK`), staging health (`200 OK`), sibling Node.js subdomains (`hambakai` and `business` both `200 OK`), authentication/RBAC across all 4 roles, wallet transactions, telecom orders, support tickets, NECO endpoints, admin accounting BI/reconciliation/pricing safeguard/routing endpoints, and unauthenticated cost-protection checks.

---

## 13. Backup Location and Rollback Procedure

### Backups Available (Outside Public Webroot)
1. **Incident Backup (`2026-12-08 02:56:14 UTC`):** `/home/qfqzpeqx/backups_login_incident_20261208_025614/`
   - `.htaccess` (original copy of `public_html/.htaccess`)
   - `_tmp_neco_prod_ops.php` (`41,196` bytes, moved from `public_html/api/`)
   - `hambakai_htaccess.bak` (`1,492` bytes, pre-fix `hambakai.hambaktech.com.ng/.htaccess`)
   - `business_htaccess.bak` (`4,996` bytes, pre-fix `business.hambaktech.com.ng/.htaccess`)
2. **Prior Full Phase 1–4 Backup (`2026-12-06 21:24:04 UTC`):** `/home/qfqzpeqx/backups_fin_phase1_4_20261206_212404/`
   - `qfqzpeqx_hambak_20261206_212404.sql.gz` (`15,027,281` bytes)
   - `api_and_index_full_pre_deploy_20261206_212404.tar.gz` (`394,786` bytes)

### Rollback Procedure (If Ever Required)
```bash
# 1. Restore previous .htaccess files for sibling Node.js apps
cp /home/qfqzpeqx/backups_login_incident_20261208_025614/hambakai_htaccess.bak /home/qfqzpeqx/hambakai.hambaktech.com.ng/.htaccess
cp /home/qfqzpeqx/backups_login_incident_20261208_025614/business_htaccess.bak /home/qfqzpeqx/business.hambaktech.com.ng/.htaccess

# 2. Gracefully restart both Passenger apps
touch /home/qfqzpeqx/hambakai.hambaktech.com.ng/tmp/restart.txt
touch /home/qfqzpeqx/business.hambaktech.com.ng/tmp/restart.txt

# 3. (Only if needed) Restore public_html/.htaccess copy — keep permissions at 0644
cp /home/qfqzpeqx/backups_login_incident_20261208_025614/.htaccess /home/qfqzpeqx/public_html/.htaccess
chmod 0644 /home/qfqzpeqx/public_html/.htaccess
```
*(Note: Rolling back the Node.js thread-pool caps is not recommended unless `lvenproc` is raised or the Node.js apps are moved off the account, as doing so may re-trigger `50/50` `lvenproc` exhaustion and `503` login failures. Do **not** restore `_tmp_neco_prod_ops.php` into public webroot.)*
