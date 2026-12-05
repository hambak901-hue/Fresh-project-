# Deployment & Rollback Plan — NECO NCEE Registration (cPanel Production Standard)

**Hosting Environment:** cPanel Shared Hosting | Apache / LiteSpeed (`/.htaccess`, `/backend/.htaccess`) | PHP 8.1+ (`ea-php83`) | MySQL 8.0+ / MariaDB 10.11+ (`InnoDB`, `utf8mb4_unicode_ci`) | Zero Node.js or Docker runtime dependency.

---

## 1. Pre-Deployment Verification Checklist (Before Phase 8 Production Push)
1. **PHP Extensions Verified on Target Host:**
   - Confirm active in cPanel PHP Selector / `php -m`: `pdo_mysql`, `json`, `mbstring`, `openssl`, `fileinfo`, `gd`, `zip`, `xml`, `simplexml`, `curl`.
2. **PHP Resource Thresholds Verified:**
   - `upload_max_filesize >= 16M`, `post_max_size >= 32M`, `max_file_uploads >= 20`, `memory_limit >= 256M`. *(Chunked 10-passport upload fits safely within `max_file_uploads = 20` and `post_max_size = 32M`.)*
3. **Private Storage Readiness:**
   - Confirm `PRIVATE_STORAGE_ROOT` resolves **outside** `public_html` (`DOCUMENT_ROOT`).
   - Create `neco_uploads/` (`passports/`, `imports/`) and `neco_results/` (`photocards/`) with `0750` directories, `0640` files, `.htaccess` (`Require all denied` / `Deny from all`), and `index.php` (HTTP 403).
4. **Staging Sign-Off Complete:**
   - Phase 7 staging audit signed off against isolated staging DB + isolated `STAGING_PRIVATE_STORAGE_ROOT`.
5. **Pre-Phase-3 Staging Sync & Synthetic Hygiene Gate *(Completed)*:**
   - Hardened `backend/controllers/NecoNceeController.php` and fresh `dist/` uploaded cleanly to `staging.hambaktech.com.ng` after pre-deploy backups; `14/14` live API + Playwright desktop/mobile E2E verified; temporary QA scripts (`_tmp_*.php` -> `404`), 22 synthetic PNGs, and all synthetic DB rows in `qfqzpeqx_staging` purged (`0` residue; production untouched).
   - **Phase 3 Status:** Phase 3 School Bulk changes currently reside exclusively in `/app/applet` and have NOT been deployed to staging or production yet.

---

## 2. Controlled Production Deployment Sequence (Phase 8)
1. **Maintenance / Backup Snapshot (Mandatory):**
   - Export full production MySQL dump via cPanel phpMyAdmin / `mysqldump` (`--single-transaction`) and verify archive size/readability.
   - Snapshot current `public_html/` & `backend/` release folder.
2. **Database Migration (Procedure-Free SQL):**
   - Execute `backend/database/migrations/2026_12_neco_ncee_phase1_upgrade.sql`, followed by `2026_12_neco_ncee_phase2_upgrade.sql` and `2026_12_neco_ncee_phase3_upgrade.sql` on target DB (`SchemaSync::syncNecoNceePhase3Schema()` keeps schema aligned cleanly).
   - Verify row counts on existing tables (`users`, `wallets`, `wallet_ledger`, `transactions`, `modification_requests`, `enrolment_orders`, `verification_records`, `identity_result_documents`) remain 100% intact.
   - Verify new `neco_*` & `school_profiles` tables exist, Phase 2 & Phase 3 columns (`exam_neighbourhood`, `residence_state`, `residence_lga`, `declaration_accepted`, `declaration_accepted_at`, `idempotency_key`, `submitted_at`, `uniq_nc_user_idemp`, `serial_no`, `passport_filename`, `passport_sha256`, `idx_nc_batch_pfile`, `idx_nc_batch_psha`) are present, and `neco_ncee_individual` / `neco_ncee_bulk` remain **`is_active = 0`** during smoke checks.
3. **Backend & Frontend Artifact Upload:**
   - Deploy updated PHP files (`/backend/controllers/*`, `/backend/services/*`, `/backend/index.php`) and built Vite static assets (`dist/` → `public_html/`).
   - Verify Apache `/.htaccess` rules continue blocking direct HTTP access to `/backend`, `/.env`, `/*.sql`, `/*.md`, `/storage`.
4. **Dark-Launch Smoke Verification (Public Hidden):**
   - Confirm login, wallet balance, VTU, NIN/BVN verification, modification, and printing still return HTTP 200.
   - Confirm `GET /api/neco/catalog` works cleanly while public module visibility stays disabled (`neco_ncee` `visible = false` / `coming_soon`).
   - Verify admin NECO session & official `ncee.neco.gov.ng` centre/college lists are loaded and priced accurately.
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
