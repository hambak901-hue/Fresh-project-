# Deployment & Rollback Plan — NECO NCEE Registration (cPanel Production Standard)

**Hosting Environment:** cPanel Shared Hosting | Apache / LiteSpeed (`/.htaccess`, `/backend/.htaccess`) | PHP 8.1+ (`ea-php83`) | MySQL 8.0+ / MariaDB 10.11+ (`InnoDB`, `utf8mb4_unicode_ci`) | Zero Node.js or Docker runtime dependency.

---

## 1. Pre-Deployment Release Gate (`STOP — DO NOT DEPLOY UNTIL ALL GATES PASS`)

### Technical Gates
1. **PHP Extensions Verified on Target Host:**
   - Confirm active in cPanel PHP Selector / `php -m`: `pdo_mysql`, `json`, `mbstring`, `openssl`, `fileinfo`, `gd`, `zip`, `xml`, `simplexml`, `curl`.
2. **PHP Resource Thresholds Verified:**
   - `upload_max_filesize >= 16M`, `post_max_size >= 32M`, `max_file_uploads >= 20`, `memory_limit >= 256M`. *(Frontend chunks 10 passports/request safely under `max_file_uploads = 20` and `post_max_size = 32M`.)*
3. **Private Storage Readiness:**
   - Confirm `PRIVATE_STORAGE_ROOT` resolves **outside** `public_html` (`DOCUMENT_ROOT`).
   - Verify `neco_uploads/` (`passports/`, `imports/`) and `neco_results/` (`photocards/`) exist with `0750` directories, `0640` files, `.htaccess` (`Require all denied` / `Deny from all`), and `index.php` (HTTP 403).
4. **Phase 7 Staging Verification Complete & Synced:**
   - Static/code/browser audit passed (`PHASE_7_SECURITY_PERFORMANCE_REPORT.md`); Phase 7 hardened PHP backend + fresh Vite `dist/` must still be synced to isolated staging (`https://staging.hambaktech.com.ng`) for live PHP/MySQL `500`-candidate & regression re-verification and synthetic cleanup before production push.

### Operational NECO Readiness Gates (Mandatory Owner Confirmation)
5. **Live NECO Portal Quota Balance:** Verify active Remita/quota balance funded on `https://ncee.neco.gov.ng/`.
6. **Centre Capacity Policy Clarification:** Confirm handling for 500-candidate school cohorts alongside official `250` candidates/centre max capacity (`neco_exam_centres.max_capacity`).
7. **Official Session, Centres & Pricing Verification:** Confirm live exam session dates/fees (`service_catalogue`, `neco_exam_sessions`) and official `neco_unity_colleges` / `neco_exam_centres`.
8. **Staff NECO Portal SOP:** Confirm HAMBAK MANUAL staff credentials, Maker-Checker assignments, and Remita/Quota RRR recording procedures.

---

## 2. Controlled Production Deployment Sequence (Phase 8 — Only After Explicit Release Approval)
1. **Maintenance / Backup Snapshot (Mandatory):**
   - Export full production MySQL dump via cPanel phpMyAdmin / `mysqldump` (`--single-transaction`) and verify archive size/readability.
   - Snapshot current `public_html/` & `backend/` release folder.
2. **Database Migration (Procedure-Free SQL, Ordered Phase 1 → Phase 6):**
   - Execute in strict order on target DB:
     1. `backend/database/migrations/2026_12_neco_ncee_phase1_upgrade.sql`
     2. `backend/database/migrations/2026_12_neco_ncee_phase2_upgrade.sql`
     3. `backend/database/migrations/2026_12_neco_ncee_phase3_upgrade.sql`
     4. `backend/database/migrations/2026_12_neco_ncee_phase4_upgrade.sql`
     5. `backend/database/migrations/2026_12_neco_ncee_phase5_upgrade.sql`
     6. `backend/database/migrations/2026_12_neco_ncee_phase6_upgrade.sql`
   - Verify row counts on existing tables (`users`, `wallets`, `wallet_ledger`, `transactions`, `modification_requests`, `enrolment_orders`, `verification_records`, `identity_result_documents`) remain 100% intact, `SchemaSync::syncNecoNceePhase6Schema()` aligns cleanly, and `neco_ncee_individual` / `neco_ncee_bulk` remain **`is_active = 0`** during dark-launch smoke checks.
3. **Backend & Frontend Artifact Upload:**
   - Deploy verified PHP files (`/backend/controllers/NecoNceeController.php`, `/backend/controllers/HambakManualController.php`, `/backend/services/Neco*.php` (`NecoValidationService.php`, `NecoExcelParserService.php`, `NecoPaymentService.php`, `NecoAdminFulfilmentService.php`, `NecoCustomerTrackingService.php`, `NecoNotificationService.php`), `/backend/services/FulfilmentRouterService.php`, `/backend/services/ResultDocumentService.php`, `/backend/services/CustomerNotificationDispatcher.php`, `/backend/services/DashboardConfigService.php`, `/backend/services/PinSecurityService.php`, `/backend/services/RefundGuardService.php`, `/backend/middleware/RateLimitMiddleware.php`, `/backend/core/SchemaSync.php`, `/backend/index.php`) and fresh Vite `dist/` → `public_html/`.
   - Verify Apache `/.htaccess` and `/backend/.htaccess` continue blocking direct HTTP access to dotfiles, `/.env`, `/backend`, `/*.sql`, `/*.md`, `/storage`.
4. **Dark-Launch Smoke Verification (Public Hidden):**
   - Confirm login, wallet balance, Paystack webhooks, VTU, NIN/BVN verification, modification, and printing still return HTTP 200.
   - Confirm `GET /api/neco/config` works cleanly while public module visibility stays disabled (`neco_ncee` `visible = false` / `coming_soon`).
5. **Controlled Activation:**
   - Admin enables `service_catalogue.is_active = 1` for `neco_ncee_individual` & `neco_ncee_bulk`, sets active `neco_exam_sessions.status = 'open'`, and publishes `neco_ncee` module in `Dashboard Management` (`role_dashboard_configs`).
   - Run 1 live pilot registration & monitor for 72 hours.

---

## 3. Rollback Triggers & Execution Plan

### Immediate Rollback Triggers
- Any regression in login, wallet ledger accuracy, Paystack webhooks, VTU, or NIN/BVN services.
- Double debit, incorrect candidate fee calculation, or failure to lock centre capacity.
- Any leak or unauthorized HTTP access to passport/photocard files.
- High error rate (`>1%` HTTP 500) on `/api/neco/*` or HAMBAK MANUAL endpoints.

### Tiered Rollback Steps (Fastest → Full)
1. **Tier 1 — Instant Kill-Switch (< 30 seconds, zero data loss):**
   - Set `service_catalogue.is_active = 0` for `neco_ncee_%` AND set `neco_exam_sessions.status = 'closed'`.
   - Hide `neco_ncee` in `role_dashboard_configs` (`Dashboard Management`).
   - Stops all new checkouts immediately while operators finish or cleanly refund existing paid batches.
2. **Tier 2 — Code Artifact Restore (< 5 minutes):**
   - Restore previous snapshot of `/backend` and `public_html/` SPA bundle.
   - Do **not** delete paid `neco_*` financial records or `wallet_ledger` entries.
3. **Tier 3 — Database Migration Rollback (Pre-Go-Live / Zero Financial Activity Only):**
   - If zero live paid rows exist in `neco_batch_payments`, execute `*_rollback.sql` to cleanly drop additive `neco_*` & `school_profiles` tables and remove `neco_ncee_%` catalog seeds.
   - If live paid orders already exist, **NEVER drop financial tables** — keep Tier 1 kill-switch active and execute orderly staff refunds via `RefundGuardService` + `WalletService::attemptConfirmedRefund()`.
