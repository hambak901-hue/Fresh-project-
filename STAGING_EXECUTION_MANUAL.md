# HAMBAK TECH — PHASE 5E: STAGING EXECUTION PACKAGE & FINAL VALIDATION MANUAL

> **Scope & Safety Status:** Validation & staging preparation package only. All Phase 3, Phase 4, and Phase 5 code is preserved intact. **Zero** production deployments, production database changes, or live regulated manual service activations have been executed or authorized.
>
> **Container Runtime Status:** `PHP`, `mysql`, and `mariadb` binaries are **unavailable** in the development container — all PHP syntax lint checks (`php -l`) and MySQL/MariaDB runtime validations remain **`NOT RUN`** until executed in the HAMBAK staging cPanel environment.

---

## 1. Actions Requiring Explicit Owner Approval (Gate Checklist)

**STOP and obtain explicit owner sign-off before executing ANY of the following actions:**

| Gate | Action | Risk / Scope | Approval Required? |
|---|---|---|---|
| **G1** | Provision or clone an isolated **staging database** and staging subdomain/directory (never `public_html/` live traffic) | Infrastructure isolation | **YES** |
| **G2** | Execute `2026_12_hambak_manual_phase5_upgrade.sql` or `SchemaSync::sync()` on **staging** | Schema DDL change on staging | **YES** |
| **G3** | Execute **rollback** (`2026_12_hambak_manual_phase5_rollback.sql`) on **disposable staging DB** | Schema revert verification | **YES** |
| **G4** | Create test staff/customer accounts and fund **test wallets** in staging (never real customer funds) | Staging test data | **YES** |
| **G5** | Deploy any Phase 5 files or run migrations against **production** (`hambaktech.com.ng`) | Live customer impact | **BLOCKED — Requires explicit separate Phase 6 Go-Live sign-off** |
| **G6** | Switch any regulated service (`service_catalogue.fulfilment_mode = 'internal_manual'`) in **production** | Regulated fulfilment activation | **BLOCKED — Requires explicit separate operational approval** |

---

## 2. Staging Environment Requirements & cPanel Setup (No SSH/Docker Required)

### A. Software & Extension Requirements
* **PHP Version:** **PHP 8.1+ (Recommended: PHP 8.2 or 8.3 — `ea-php82` / `ea-php83`)**
  * *Verified Compatibility:* Codebase uses `declare(strict_types=1)`, `match(...)`, `str_starts_with()`, `str_contains()`, `array_is_list()` (`backend/core/Response.php:134`, requires PHP >= 8.1), and zero PHP 8.2+-only syntax (`readonly class` or standalone `true`/`false`/`null` return types were not found). Root `.htaccess` currently targets `ea-php83`.
* **Required PHP Extensions (verify in cPanel → Select PHP Version / MultiPHP INI Editor):**
  * `pdo` & `pdo_mysql` (database transactions & `SELECT ... FOR UPDATE`)
  * `json` (API JSON serialization with `JSON_THROW_ON_ERROR`)
  * `mbstring` (UTF-8 string sanitization)
  * `fileinfo` (`finfo_open()` MIME inspection on uploads)
  * `openssl` (password/token crypto, encryption, TLS outbound verification)
  * `curl` (external adapters `2sureverify`, `veripine`, `ulamadata`, `vtpass`, `paystack`, `flutterwave`)
  * `ctype` & `filter` (`ctype_digit`, `filter_var`)
* **Recommended `php.ini` Runtime Settings (cPanel → MultiPHP INI Editor):**
  * `upload_max_filesize = 20M` *(required because `ResultDocumentService::MAX_PDF_BYTES` allows 15 MB official PDFs)*
  * `post_max_size = 25M`
  * `memory_limit = 256M`
  * `max_execution_time = 60`
  * `display_errors = Off` / `log_errors = On`
* **Database Engine:** **MySQL 8.0.16+** or **MariaDB 10.11+** (minimum MariaDB 10.2.7+ / MySQL 5.7.8+ for `JSON` columns, and **MySQL 8.0.16+ / MariaDB 10.2.1+ required** so the `CONSTRAINT ... CHECK (ok = 1)` abort guards in Phase 5 upgrade/rollback SQL are actually enforced instead of silently ignored). InnoDB storage engine with `utf8mb4` / `utf8mb4_unicode_ci`.
* **Web Server:** Apache 2.4+ or LiteSpeed with `mod_rewrite` enabled and `HTTP_AUTHORIZATION` pass-through (already configured in root `.htaccess` and `backend/.htaccess`).

### B. cPanel Staging Setup Procedure (Using cPanel UI + File Manager + phpMyAdmin Only)
1. **Create Staging Subdomain (cPanel → Domains):**
   * Create `staging.hambaktech.com.ng` pointing to `/home/<CPANEL_USER>/staging_public_html` (strictly isolated from live `public_html`).
2. **Create Staging Database & User (cPanel → MySQL Databases):**
   * Create staging database `<CPANEL_USER>_hambak_staging`.
   * Create staging DB user `<CPANEL_USER>_stg_user` with a fresh password and grant **ALL PRIVILEGES** on `<CPANEL_USER>_hambak_staging` (never reuse production DB credentials).
3. **Configure Outside-Web-Root Staging `.env` (cPanel → File Manager):**
   * Notice `backend/config/env.php` checks `dirname(__DIR__, 2) . '/.env'`, `dirname(__DIR__, 3) . '/.env'`, and `HOME/.env` (and **blocks** `/public_html/.env`).
   * Upload staging `.env` to `/home/<CPANEL_USER>/staging_env/.env` (outside `staging_public_html`) OR set staging DB credentials in `staging_public_html/api/config/config.php` if cPanel Home already hosts production `.env`!
   * **Important cPanel Multi-Environment Guard:** Because `backend/config/config.php` and `backend/config/env.php` check `getenv('HOME') . '/.env'` *before* local folders, if production `.env` already sits in `/home/<CPANEL_USER>/.env`, set a staging `.htaccess` line `SetEnv ENV_FILE /home/<CPANEL_USER>/staging_env/.env` in `staging_public_html/.htaccess` so staging **never** reads production DB or provider keys!
   * Also in staging `.env`, set `APP_ENV=staging`, `APP_URL=https://staging.hambaktech.com.ng`, `CORS_ALLOWED_ORIGINS=https://staging.hambaktech.com.ng`, distinct `JWT_SECRET` / `APP_SALT`, and test/sandbox provider keys only.
4. **Upload Built Frontend & PHP Backend (cPanel → File Manager or SFTP):**
   * Locally build frontend: `npm run build` → upload `/dist/*` into `/home/<CPANEL_USER>/staging_public_html/`.
   * Copy root `/.htaccess` into `/home/<CPANEL_USER>/staging_public_html/.htaccess`.
   * Upload `/backend/*` into `/home/<CPANEL_USER>/staging_public_html/api/`.
   * Confirm `/home/<CPANEL_USER>/staging_public_html/api/storage/` exists and has subdirectories `uploads/` and `results/` (writable `0750` by PHP, containing `.htaccess` deny-all + `index.php` `403` guard).
5. **Select PHP Version (cPanel → MultiPHP Manager):**
   * Set `staging.hambaktech.com.ng` to `ea-php82` or `ea-php83` (or `ea-php81` minimum).
6. **Verify Health & Diagnostics Endpoints:**
   * `GET https://staging.hambaktech.com.ng/api/health` → expect `"status": "healthy"`, PHP 8.1+ version, `pdo_mysql`.
   * Sign in as staging `superadmin` and check `GET https://staging.hambaktech.com.ng/api/cpanel/diagnostics` → confirm all 7 extensions (`pdo`, `pdo_mysql`, `curl`, `mbstring`, `openssl`, `json`, `fileinfo`) report `true`.

---

## 3. Migration Safety & Execution Procedure (Staging Only)

### Critical Pre-Check Discovered in Repo Audit
* `backend/database/schema.sql` contains core tables, `verification_records`, `modification_requests`, and Phase 5 tables (`verification_status_history`, `manual_fulfilment_notes`, `manual_fulfilment_assignment_history`), **but does NOT include `enrolment_orders`, `enrolment_status_history`, `identity_result_documents`, or `accounting_*` tables** (those are created in `SchemaSync.php` and earlier migration SQL files).
* **Implication for Fresh Staging DBs:**
  * **Option A (Recommended — Production Parity Staging):** Export an anonymized copy of the current Phase 4 schema/data into `<CPANEL_USER>_hambak_staging` before applying Phase 5 upgrade SQL.
  * **Option B (Blank Staging DB):** Import `schema.sql`, then run `/api/system/sync-schema` once as staging `superadmin` (or execute earlier upgrade SQLs through Phase 4 first), **before** running `2026_12_hambak_manual_phase5_upgrade.sql`.

### 3.1 Pre-Migration Backup (cPanel phpMyAdmin)
1. Open **cPanel → phpMyAdmin → `<CPANEL_USER>_hambak_staging` → Export**.
2. Choose **Custom** → Select All Tables → Format: `SQL` → Enable `Add DROP TABLE / VIEW / PROCEDURE / FUNCTION / EVENT statement` and `IF NOT EXISTS` → Save as `staging_pre_phase5_backup_YYYYMMDD.sql.gz`.
3. Also verify row counts before migration:
   ```sql
   SELECT 'users' AS tbl, COUNT(*) AS cnt FROM users
   UNION ALL SELECT 'wallets', COUNT(*) FROM wallets
   UNION ALL SELECT 'transactions', COUNT(*) FROM transactions
   UNION ALL SELECT 'modification_requests', COUNT(*) FROM modification_requests
   UNION ALL SELECT 'enrolment_orders', COUNT(*) FROM enrolment_orders
   UNION ALL SELECT 'verification_records', COUNT(*) FROM verification_records;
   ```

### 3.2 Database Version & Prerequisite Compatibility Checks
Run in phpMyAdmin SQL tab on `<CPANEL_USER>_hambak_staging`:
```sql
SELECT VERSION() AS db_version, @@sql_mode AS sql_mode, @@default_storage_engine AS storage_engine;

-- Verify CHECK constraint enforcement (must satisfy MySQL >= 8.0.16 or MariaDB >= 10.2.1)
-- Verify Phase 3 prerequisite columns exist (must return 6):
SELECT COUNT(*) AS p3_prereq_count
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (
      (TABLE_NAME = 'modification_requests' AND COLUMN_NAME IN ('claimed_by', 'awaiting_admin_review', 'internal_fulfilment_cost'))
      OR
      (TABLE_NAME = 'verification_records' AND COLUMN_NAME IN ('claimed_by', 'fulfilment_mode', 'internal_fulfilment_cost'))
  );
```
* **Expected:** `p3_prereq_count = 6`. If `< 6`, the Phase 5 upgrade guard (`Phase5_ABORTED_phase3_migration_required`) will intentionally abort.

### 3.3 Migration Execution Instructions (Staging Only — Requires Gate G2 Approval)
1. In phpMyAdmin, select `<CPANEL_USER>_hambak_staging` → **Import** tab.
2. Upload `backend/database/migrations/2026_12_hambak_manual_phase5_upgrade.sql`.
3. Format: `SQL` → Click **Go**.
4. Confirm zero SQL errors.

### 3.4 Migration Verification Queries
```sql
-- 1. Confirm all 3 Phase 5 operational tables exist (expected: 3)
SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN (
    'verification_status_history',
    'manual_fulfilment_notes',
    'manual_fulfilment_assignment_history'
  );

-- 2. Confirm all 13 Phase 5 columns exist on modification_requests & enrolment_orders & 17 on verification_records
SELECT TABLE_NAME, COUNT(*) AS phase5_cols_present
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (
    (TABLE_NAME = 'modification_requests' AND COLUMN_NAME IN ('assigned_by','assigned_to','assigned_staff_name','assigned_at','assignment_accepted_at','result_verified_by','result_verified_at','result_verification_status','result_verification_notes','clarification_deadline','cancelled_at','cancelled_by','cancellation_reason'))
    OR
    (TABLE_NAME = 'enrolment_orders' AND COLUMN_NAME IN ('assigned_by','assignment_accepted_at','result_verified_by','result_verified_at','result_verification_status','result_verification_notes','clarification_deadline','cancelled_at','cancelled_by','cancellation_reason'))
    OR
    (TABLE_NAME = 'verification_records' AND COLUMN_NAME IN ('assigned_by','assigned_to','assigned_staff_name','assigned_at','assignment_accepted_at','reviewed_by','reviewed_at','refunded_at','supporting_documents','result_verified_by','result_verified_at','result_verification_status','result_verification_notes','clarification_deadline','cancelled_at','cancelled_by','cancellation_reason'))
  )
GROUP BY TABLE_NAME;
-- Expected: modification_requests = 13, enrolment_orders = 10, verification_records = 17

-- 3. Confirm 'cancelled' exists in status ENUM on modification_requests & enrolment_orders
SELECT TABLE_NAME, COLUMN_TYPE
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('modification_requests', 'enrolment_orders')
  AND COLUMN_NAME = 'status';

-- 4. Confirm Phase 5 composite indexes exist
SELECT TABLE_NAME, INDEX_NAME
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND INDEX_NAME IN ('idx_mr_assigned_status', 'idx_mr_result_verif', 'idx_eo_result_verif', 'idx_vr_assigned_status', 'idx_vr_result_verif')
GROUP BY TABLE_NAME, INDEX_NAME;
```

### 3.5 Repeat Migration / Idempotency Check
1. Re-import `backend/database/migrations/2026_12_hambak_manual_phase5_upgrade.sql` a **second time** in phpMyAdmin against `<CPANEL_USER>_hambak_staging`.
2. **Expected:** Completes with zero duplicate-column or duplicate-index errors (`SELECT 1` branches execute cleanly), and existing row counts remain identical.

### 3.6 Rollback Guard & Disposable Staging Rollback Procedure (Requires Gate G3 Approval)
> **Critical Guarantee:** `2026_12_hambak_manual_phase5_rollback.sql` does **NOT** delete customer accounts, wallets, transactions, or historical modification/enrolment/verification orders. Its built-in guard (`Phase5_ROLLBACK_ABORTED_live_operational_data_exists`) **refuses to run** if any Phase 5 operational data (`manual_fulfilment_notes`, `manual_fulfilment_assignment_history`, `verification_status_history`, `result_verified_by`, `cancelled`, etc.) is present.

1. **Test the Safety Guard (While Test Orders Exist):**
   * Run `2026_12_hambak_manual_phase5_rollback.sql` against `<CPANEL_USER>_hambak_staging` after workflow testing.
   * **Expected:** SQL aborts immediately with constraint error `Phase5_ROLLBACK_ABORTED_live_operational_data_exists` — proving live customer/order operational history cannot be accidentally wiped.
2. **Test Clean Pre-Operational Rollback (Disposable Fresh Staging Copy Only):**
   * Clone a **separate empty/pre-operational disposable DB** (`_hambak_stg_rb_test`) from `staging_pre_phase5_backup_YYYYMMDD.sql.gz`.
   * Run `2026_12_hambak_manual_phase5_upgrade.sql` → verify columns exist.
   * Immediately (with zero Phase 5 operational rows created) run `2026_12_hambak_manual_phase5_rollback.sql`.
   * **Expected:** Drops only the 3 empty Phase 5 tables, Phase 5 indexes, and Phase 5 columns cleanly while leaving 100% of `users`, `wallets`, `transactions`, `modification_requests`, `enrolment_orders`, and `verification_records` rows intact.
   * Drop the disposable `_hambak_stg_rb_test` DB when done.

---

## 4. PHP Validation Commands & Compatibility Checks

> **Development Container Status:** **`NOT RUN`** (`which php` found no PHP binary in container). Run these commands on staging (cPanel Terminal if enabled, or via a local PHP 8.1+ / 8.2 / 8.3 workstation before uploading).

### 4.1 PHP Syntax Lint (`php -l`) for All Modified & Core Phase 5 Files
```bash
php -v
for f in \
  backend/index.php \
  backend/core/Auth.php \
  backend/core/Database.php \
  backend/core/Response.php \
  backend/core/SchemaSync.php \
  backend/core/Security.php \
  backend/services/FulfilmentRouterService.php \
  backend/services/ResultDocumentService.php \
  backend/services/WalletService.php \
  backend/services/ReferralEngineService.php \
  backend/services/AccountingService.php \
  backend/controllers/HambakManualController.php \
  backend/controllers/ModificationController.php \
  backend/controllers/EnrolmentController.php \
  backend/controllers/AdditionalServicesController.php \
  backend/controllers/VerificationController.php
do
  php -l "$f" || exit 1
done
```
* **Expected:** `No syntax errors detected in <file>` for all 16 files.

### 4.2 PHP Extensions & INI Verification (cPanel-Friendly, No SSH Needed)
```bash
# CLI check if Terminal/local PHP is available:
php -m | grep -E '^(pdo|pdo_mysql|curl|mbstring|openssl|json|fileinfo|ctype|filter)$'
php -r 'echo "PHP=".PHP_VERSION." upload_max=".ini_get("upload_max_filesize")." post_max=".ini_get("post_max_size")." mem=".ini_get("memory_limit")."\n";'
```
* **No-Terminal cPanel Alternative:** Authenticate as staging `superadmin` and call `GET https://staging.hambaktech.com.ng/api/cpanel/diagnostics` and `GET https://staging.hambaktech.com.ng/api/cpanel/info`.

### 4.3 Static PHP Compatibility Findings
* All modified and Phase 5 backend PHP files passed static inspection for PHP 8.1–8.3 compatibility:
  * **Minimum version enforced by code:** **PHP 8.1** (`array_is_list()` in `backend/core/Response.php:134`, `match(...)` expressions, `str_starts_with()`, `str_contains()`, `mixed`).
  * **No PHP 8.2/8.3-only incompatibilities found** (`readonly class`, standalone `true`/`false`/`null` return types are absent), and `.htaccess` `ea-php83` is forward-compatible.

---

## 5. Complete Manual Workflow API Test Plan (Staging Only)

**Test Actors (Create in Staging Only — Never Use Production Accounts):**
* `$CUST_TOKEN`: Customer user with funded **test** wallet balance (`₦50,000.00`).
* `$OP1_TOKEN`: Staff (`role = staff`) with `manual_fulfilment.view`, `manual_fulfilment.claim`, `manual_fulfilment.process`, `manual_fulfilment.query`, `manual_fulfilment.upload_result`. (NO `approve`, NO `verify_result`, NO `assign`, NO `reject`).
* `$OP2_TOKEN`: Second Staff (`role = staff`) with identical operator permissions (cross-staff isolation & concurrency check).
* `$VERIFIER_TOKEN`: Reviewer (`role = staff` or `manager`) with `manual_fulfilment.view`, `manual_fulfilment.verify_result` (distinct user from `$OP1_TOKEN`).
* `$SENIOR_TOKEN`: Senior Approver (`role = manager` or `admin`) with `manual_fulfilment.view`, `manual_fulfilment.assign`, `manual_fulfilment.approve`, `manual_fulfilment.reject`, `manual_fulfilment.cancel`.
* Enable **one test service in staging DB only** (e.g. `nin_dob_modification` → `fulfilment_mode = 'internal_manual'`, `provider_id = 'hambak_manual'`, `internal_fulfilment_cost = 1500.00`, `sla_hours = 24`).

| Step | Scenario | Endpoint & Method | Payload / Headers | Expected HTTP & Response | Expected Database State |
|---|---|---|---|---|---|
| **W1** | Customer uploads supporting doc | `POST /api/modifications/upload-document` | Auth: `$CUST_TOKEN`, multipart `file=@valid_id.pdf`, `doc_key=supporting_id` | `200`, `doc.id` returned, `file_url=/api/modifications/document/<docId>` | Row in `uploaded_documents` with `user_id = cust_id`, file under `backend/storage/uploads/` |
| **W2** | Customer submits manual order | `POST /api/modifications/submit` | Auth: `$CUST_TOKEN`, JSON `{ "service_key": "nin_dob_modification", "nin": "12345678901", "document_ids": ["<docId>"], "transaction_pin": "<pin>", ... }` | `201/200`, `fulfilment_mode: "internal_manual"`, `status: "pending"`, `admin_notes`/`assigned_to` absent | `modification_requests` row (`fulfilment_mode='internal_manual'`, `status='pending'`, `sla_due_at` set); wallet debited; ledger row in `transactions`; **0** outbound calls in `provider_logs` |
| **W3** | Order appears in unassigned queue | `GET /api/admin/manual-fulfilment/orders?queue=unassigned` | Auth: `$OP1_TOKEN` | `200`, order present in `orders[]`, `queue_counts.unassigned >= 1` | Read-only query |
| **W4** | Staff opens order detail | `GET /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>` | Auth: `$OP1_TOKEN` | `200`, returns Sections A–M fields including `customer_price`, `internal_fulfilment_cost`, `supporting_documents` | Read-only |
| **W5** | Staff reviews documents | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/checklist` | Auth: `$OP1_TOKEN`, `{ "checklist": { "<docKey>": { "status": "verified", "note": "Clear ID" } } }` | `200`, checklist entry saved with `reviewed_by` & timestamp | `document_review_checklist` updated; `audit_logs` `MANUAL_ORDER_CHECKLIST_UPDATED` |
| **W6** | Staff claims application | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/claim` | Auth: `$OP1_TOKEN`, `{ "action": "claim" }` | `200`, `status: "assigned"`, `claimed_by = op1_id`, `assigned_to = op1_id` | Row `claimed_by`/`assigned_to` set; `manual_fulfilment_assignment_history` has `action='claimed'` |
| **W7** | Supervisor assigns/reassigns | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/assign` | First try `$OP1_TOKEN` (`403` missing `assign`); then `$SENIOR_TOKEN` `{ "staff_id": "<op2_id>", "reason": "Load balance" }` | `403` for non-supervisor; `200` for `$SENIOR_TOKEN`, `assignment_accepted_at: null` | `assigned_to = op2_id`; `manual_fulfilment_assignment_history` has `action='reassigned'`; `notifications` created for Op2 |
| **W8** | Assigned staff accepts (and reassign back to Op1 or accept as Op2) | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/accept` | Auth: `$OP2_TOKEN`, `{ "decision": "accept" }` | `200`, `assignment_accepted_at` populated | `assignment_accepted_at` non-null; `manual_fulfilment_assignment_history` `action='accepted'` |
| **W9** | Staff starts processing | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/status` | Auth: `$OP2_TOKEN`, `{ "status": "processing", "provider_remarks": "Started manual check" }` | `200`, `status: "processing"` | `modification_requests.status='processing'`; customer-visible entry in `modification_status_history` |
| **W10** | Direct completion bypass blocked | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/status` | Auth: `$OP2_TOKEN`, `{ "status": "completed" }` | `422` (`cannot skip senior sign-off`) | `status` stays `'processing'` |
| **W11** | Staff adds private internal note | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/notes` | Auth: `$OP2_TOKEN`, `{ "category": "general", "content": "Internal desk check passed" }` | `200`, note returned | Row in `manual_fulfilment_notes`; verify `GET /api/modifications/<ORDER_ID>/status` (`$CUST_TOKEN`) **does NOT contain** note text |
| **W12** | Staff requests customer info | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/request-clarification` | Auth: `$OP2_TOKEN`, `{ "title": "Need Birth Cert", "explanation": "Upload clearer document", "required_information": ["Full DOB"], "document_requirements": [{"key": "clar_doc", "label": "Birth Cert"}], "submission_deadline": "<+48h ISO>" }` | `200`, `status: "query_required"` | `status='query_required'`, `clarification_deadline` set, `query_review_status='awaiting_customer_response'`, customer notification sent |
| **W13** | Customer submits clarification | 1) `POST /api/modifications/upload-document` (`$CUST_TOKEN`, `clar_doc.pdf`) -> `<clarDocId>`; 2) `POST /api/modifications/<ORDER_ID>/submit-info` | Auth: `$CUST_TOKEN`, `{ "note": "Attached clear scan", "document_ids": ["<clarDocId>"], "submitted_fields": {"Full DOB": "1992-01-10"} }` | `200`, `review_state: "submitted_for_admin_review"` | `additional_info_history` appended; `supporting_documents` includes `<clarDocId>`; staff Section H link resolves `/api/modifications/document/<clarDocId>` (`200`) |
| **W14** | Staff resumes processing | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/review-clarification` | Auth: `$OP2_TOKEN`, `{ "decision": "approve", "next_status": "processing", "remarks": "Verified DOB" }` | `200`, `status: "processing"`, `clarification_deadline: null` | `status='processing'`, `query_review_status='approved'` |
| **W15** | Staff uploads official result PDF | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/upload-result` | Auth: `$OP2_TOKEN`, multipart `file=@result.pdf`, `tracking_id=TRK123` | `200`, `result_verification_status: "pending_verification"`, `status: "processing"` | Row in `identity_result_documents` (`uploaded_by=op2_id`); `status` still `'processing'`; customer `GET /api/modifications/<ORDER_ID>/status` shows **`has_result_document: false`** and PDF download returns **`403`** |
| **W16** | Maker-checker self-verify blocked & independent verifier passes | 1) `POST .../verify-result` (`$OP2_TOKEN`, `{"decision":"verify"}`) -> **`403`**; 2) Same with `$VERIFIER_TOKEN` -> **`200`** | Auth: `$VERIFIER_TOKEN`, `{ "decision": "verify", "notes": "Matches NIMC details" }` | `403` for uploader `$OP2_TOKEN`; `200` for `$VERIFIER_TOKEN`, `result_verification_status: "verified"`, `awaiting_admin_review: true` | `result_verified_by = verifier_id`, `result_verification_status = 'verified'`, `awaiting_admin_review = 1` |
| **W17** | Senior approval completes order | 1) `POST .../approve-completion` (`$OP1_TOKEN`) -> **`403`**; 2) Same with `$SENIOR_TOKEN` -> **`200`** | Auth: `$SENIOR_TOKEN`, `{ "verification_note": "Approved for release" }` | `200`, `status: "completed"`, `completion_approved_by = senior_id` | `status='completed'`, `completed_at` set, `awaiting_admin_review=0`, customer notified, referral qualifying tx recorded if eligible |
| **W18** | Customer downloads approved result & checks history | `GET /api/modifications/<ORDER_ID>/result-document?download=1` & `GET /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/history` | Auth: `$CUST_TOKEN` for download; `$OP2_TOKEN`/`$SENIOR_TOKEN` for full history | Download returns `200` (`application/pdf`, `%PDF-`); customer status returns `has_result_document: true`; history lists all lifecycle + assignment events | Read-only |
| **W19** | Reject + Refund workflow (new order `#2`) | `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_2>/reject` | Auth: `$SENIOR_TOKEN`, `{ "reason": "Invalid NIN details", "trigger_refund": true }` | `200`, `status: "refunded"`, `refund.refunded: true` | `refund_reference = REFUND_<payRef>`, wallet credited once, `transactions` has 1 credit row (`category='reversal'` / `REFUND_*`), customer notified |
| **W20** | Customer self-cancel & Admin cancel (orders `#3`, `#4`) | `POST /api/manual-orders/nin_modification/<ORDER_3>/cancel` (`$CUST_TOKEN` while `pending` & unassigned) & `.../orders/.../<ORDER_4>/cancel` (`$SENIOR_TOKEN`) | `{ "reason": "Submitted by mistake" }` | `200` when `pending` & unassigned; `409/422` if already claimed/processing; admin cancel `200` | `status='cancelled'`, `cancelled_at` & `cancelled_by` set, wallet refunded once |

---

## 6. Concurrency & Financial Integrity Tests

### A. Controlled Concurrency Tests (Run via Two Parallel `curl` Subshells or Browser DevTools Fetches on Staging Only)
1. **Simultaneous Claim Race (`$OP1_TOKEN` vs `$OP2_TOKEN` on same `pending` order):**
   * Fire both `POST /api/admin/manual-fulfilment/orders/nin_modification/<ORDER_ID>/claim` requests concurrently (`&` + `wait` in bash or `Promise.all`).
   * **Expected:** Exactly **one** returns `200` (`claimed`); the second hits `SELECT ... FOR UPDATE`, reads `claimed_by != ''`, and returns **`409 Conflict`**; `manual_fulfilment_assignment_history` has **1** `claimed` row.
2. **Duplicate Completion Approval Race (`$SENIOR_TOKEN` × 2):**
   * Fire two parallel `POST .../approve-completion` requests on a `verified` order.
   * **Expected:** Both return `200` idempotently (second detects `status = 'completed' && awaiting_admin_review = 0`), **1** completion history entry, **1** customer notification, and referral qualifying reward credited at most **once**.
3. **Duplicate Reject / Refund Race (`$SENIOR_TOKEN` × 2):**
   * Fire two parallel `POST .../reject` (or `/cancel`) requests on the same order.
   * **Expected:** `FOR UPDATE` + `WalletService::attemptConfirmedRefund` ensures **at most 1** refund ledger entry (`transactions.reference = 'REFUND_<payment_ref>'`) and exact wallet balance restoration (`balance_after = balance_before + customer_price`).
4. **Competing Document Review Checklist Updates:**
   * Fire two `POST .../checklist` updates concurrently; confirm valid JSON integrity and `audit_logs` trace without partial corruption (last committed `document_review_checklist` wins cleanly).
5. **Concurrent Customer Clarification Submissions:**
   * Fire two parallel `POST /api/modifications/<ORDER_ID>/submit-info` requests (`$CUST_TOKEN`).
   * *Note on current behavior:* Because `submitAdditionalInfo` checks `$existingReviewState === 'submitted_for_admin_review'` outside a `SELECT ... FOR UPDATE` lock, sequential double-submits return `409 Conflict`, while sub-millisecond simultaneous hits may race; verify `additional_info_history` integrity during staging concurrency check.

### B. Financial & Double-Entry Reconciliation Queries (Run After Workflow & Concurrency Tests)
```sql
-- 1. Verify zero duplicate refund transactions per payment reference
SELECT reference, COUNT(*) AS tx_count, SUM(amount) AS total_amount
FROM transactions
WHERE reference LIKE 'REFUND_%'
GROUP BY reference
HAVING tx_count > 1;
-- Expected: 0 rows

-- 2. Verify wallet balance equals sum of confirmed wallet_ledger / transactions deltas for test customer
SELECT u.email, w.balance AS current_wallet_balance,
       COALESCE(SUM(CASE WHEN t.type = 'credit' AND t.status = 'completed' THEN t.amount
                         WHEN t.type = 'debit'  AND t.status = 'completed' THEN -t.amount
                         ELSE 0 END), 0) AS computed_net_tx
FROM users u
JOIN wallets w ON w.user_id = u.id
LEFT JOIN transactions t ON t.user_id = u.id
WHERE u.email = '<TEST_CUSTOMER_EMAIL>'
GROUP BY u.id, u.email, w.balance;
-- Expected: current_wallet_balance == computed_net_tx (or matches initial test funding delta)

-- 3. Verify manual revenue & cost accounting recognition ONLY on completed orders
SELECT
  SUM(CASE WHEN status = 'completed' THEN customer_price ELSE 0 END) AS recognized_revenue,
  SUM(CASE WHEN status = 'completed' THEN internal_fulfilment_cost ELSE 0 END) AS recognized_internal_cost,
  COUNT(CASE WHEN status IN ('refunded', 'cancelled') AND refund_reference IS NOT NULL THEN 1 END) AS refunded_count
FROM modification_requests
WHERE fulfilment_mode = 'internal_manual';

-- 4. Verify referral reward reversal on refunded/cancelled manual orders
SELECT rr.id, rr.source_reference, rr.status, rr.reward_amount, rr.reversed_at
FROM referral_rewards rr
WHERE rr.source_reference IN (
  SELECT payment_reference FROM modification_requests WHERE status IN ('refunded', 'cancelled') AND fulfilment_mode = 'internal_manual'
);
-- Expected: Any qualifying reward tied to a refunded/cancelled order shows status = 'reversed'
```

---

## 7. Document Security Test Matrix

| # | Test Case | Request | Expected Result |
|---|---|---|---|
| **D1** | Valid PDF result upload | `POST .../upload-result` with valid `%PDF-` file `<= 15 MB` (`application/pdf`) | `200`, stored in `backend/storage/results/` with SHA-256 hash & random `.pdf` name |
| **D2** | Invalid PDF content (e.g., renamed `.txt`/`.php` -> `.pdf`) | `POST .../upload-result` with non-PDF bytes named `fake.pdf` | `422` rejected (`%PDF-` magic-byte / `finfo` check fails) |
| **D3** | Incorrect MIME / disallowed extension on supporting doc | `POST /api/modifications/upload-document` with `.php` or `text/html` disguised as `.jpg` | `422` rejected |
| **D4** | Oversized upload | Supporting doc `> 5 MB`; Result PDF `> 15 MB` | `422` rejected (or `413` before hitting controller) |
| **D5** | **Unapproved / Rejected result download by customer** | `$CUST_TOKEN` calls `GET /api/modifications/<ID>/result-document` & `GET /api/verification/record/<ID>/pdf` while `status='processing'` (`pending_verification` or `rejected`) | **`403 Forbidden`**; order status JSON shows `has_result_document: false`, `has_original_pdf: false` |
| **D6** | **Staff/Verifier pre-completion preview** | `$VERIFIER_TOKEN` calls `GET /api/modifications/<ID>/result-document` during `pending_verification` | **`200 OK`** (`application/pdf`) so verifier can inspect draft before approval |
| **D7** | **Approved result download by customer** | `$CUST_TOKEN` calls `GET /api/modifications/<ID>/result-document?download=1` after `status='completed'` & `result_verification_status='verified'` | **`200 OK`** (`application/pdf`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`) |
| **D8** | Unauthorized customer / cross-staff document access | Other customer OR `$OP1_TOKEN` (not assigned to Op2's order) calls `GET /api/modifications/document/<DOC_ID>` or `result-document` | **`403 Forbidden`** |
| **D9** | Clarification attachment access (Section H) | Staff opens Section H and previews/downloads clarification file on `modification`, `enrolment`, `additional_service`, and `verification` orders | Routes to `/api/{modifications,enrolments,additional-services,verification}/document/<ID>` → **`200 OK`** |
| **D10** | Direct public storage URL probe | Unauthenticated `GET https://staging.hambaktech.com.ng/api/storage/results/<stored>.pdf` and `/api/storage/uploads/<stored>.pdf` | **`403 Forbidden`** (enforced by `.htaccess` rewrite deny rules + `storage/*/.htaccess`) |

---

## 8. Application Queue Performance — Confirmed Limitation & Backward-Compatible Improvement Plan

### Confirmed Limitation in Current Code
In `backend/controllers/HambakManualController.php`:
* `orders()` (`lines 285–428`) calls `fetchAllManualOrders($actor)` (`lines 2407–2493`), which fetches up to **`400` rows from `modification_requests`**, **`250` from `enrolment_orders`**, and **`250` from `verification_records`** (up to **900 full rows** with JSON decoding in PHP), computes `queue_counts` / `domain_counts` in a PHP loop, filters, sorts, and slices `$offset`/`$limit` in memory.
* **Two real impacts at scale:**
  1. **Truncation accuracy risk:** Once any table exceeds 400 (`modification_requests`) or 250 (`enrolment_orders`/`verification_records`) manual rows, older records are excluded before filtering/search/`queue_counts` run.
  2. **Memory/CPU overhead:** Every queue refresh, overview render, history lookup, and workload calculation (`HambakManualDashboard.tsx` passes `limit: 200`) hydrates up to 900 full records across 3 tables + 4 `LEFT JOIN users` each.

### Why No Code Change Was Applied in Phase 5E
Per Section 1 and Section 8 guidelines, refactoring `fetchAllManualOrders` into cross-table SQL `UNION ALL` + SQL `COUNT(*)`/`GROUP BY` without a live MySQL/MariaDB runtime to test collations (`utf8mb4_unicode_ci` vs `ENUM` casts) and `Auth::canAccessManualRecord` parity risks unverified SQL runtime failures. The existing cap is safe for controlled staging volume (< 250 orders/domain).

### Safe, Backward-Compatible Optimization Plan (For Future Phase After Staging Sign-Off)
Preserve the exact `GET /api/admin/manual-fulfilment/orders` JSON response contract (`orders`, `total_matched`, `pagination`, `queue_counts`, `domain_counts`, `staff_members`, `can_approve_completion`):
1. **Database-Level Aggregate Counts (`queue_counts` & `domain_counts`):** Run lightweight `SELECT COUNT(*)` conditional `SUM(CASE WHEN ...)` queries scoped by `fulfilment_mode = 'internal_manual'` and actor visibility (`supervisor` vs `assigned_to/claimed_by IS NULL OR = :uid OR pending_verification`).
2. **Efficient Status & Assignee Filtering:** Push `status`, `domain`, `service_key`, `assigned_to`, `sla_due_at < NOW()`, and `LIKE` search predicates into per-domain SQL `WHERE` clauses using the existing `idx_mr_assigned_status`, `idx_mr_result_verif`, `idx_eo_result_verif`, `idx_vr_assigned_status`, and `idx_vr_result_verif` indexes.
3. **True Server-Side Pagination (`UNION ALL` Metadata Window):** Select only `(domain, id, status, result_verification_status, sla_due_at, created_at, updated_at, customer_price)` across eligible domains in a `UNION ALL` query, apply `ORDER BY` + `LIMIT :limit OFFSET :offset` in SQL, and hydrate full JSON/user joins **only** for the 20–100 rows on the current page.
4. **Dedicated Lightweight Workload & Overview Endpoints (Additive):** Add `/api/admin/manual-fulfilment/overview-stats` and `/api/admin/manual-fulfilment/staff-workload` performing SQL `GROUP BY assigned_to, status` instead of loading `limit=200` full order DTOs in `HambakManualDashboard.tsx`, keeping the existing `/orders` endpoint 100% backward compatible.

---

## 9. Staging Sign-Off Criteria (Expected Successful Outcomes)

Staging validation moves from **`STAGING VALIDATION INCOMPLETE`** to **Phase 5 Staging Approved** only when **all** of the following pass on staging:
1. All 16 backend PHP files pass `php -l` under PHP 8.1+ with zero warnings/errors and all 7 required PHP extensions active.
2. `2026_12_hambak_manual_phase5_upgrade.sql` applies cleanly, passes repeat idempotency execution, and passes all verification queries in Section 3.4; rollback guard aborts cleanly on live test data and succeeds cleanly on a separate disposable pre-operational copy.
3. All 20 workflow tests (`W1`–`W20`), all 5 concurrency/idempotency tests, all financial reconciliation queries (zero duplicate refunds, wallet balance exact match), and all 10 document security tests (`D1`–`D10`) pass using **test accounts and test funds only**.
4. Zero outbound HTTP calls logged in `provider_logs` for `internal_manual` orders, and regression smoke tests confirm `2sureverify`, `veripine`, `ulamadata`, `vtpass`, `paystack`, and `flutterwave` behave unchanged.
