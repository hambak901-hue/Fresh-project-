# HAMBAKTECH — Deployment, Staging Verification & Rollback Guide

**Hosting Runtime:** cPanel Shared Hosting — Apache/LiteSpeed + PHP `8.3.37` (PHP-FPM) + MySQL `8.0.42`  
**Staging Environment:** `https://staging.hambaktech.com.ng` (`qfqzpeqx_staging`) + disposable rollback DB (`qfqzpeqx_stg_rb`)  
**Production Environment:** `https://hambaktech.com.ng` (`qfqzpeqx_hambak`) — **Protected; requires Tier-4 CEO authorization**

---

## 1. Environment Isolation Rules

1. Staging `.env` lives strictly outside the document root (`/home/qfqzpeqx/hambaktech_staging/.env`) with explicit `HOME` fallback protection in `backend/config/env.php` so Staging can never load Production DB credentials.
2. Deployment packages omit server secrets and local artifacts (`dist/` excludes `assets/aistudio/*`; `backend/` upload excludes `.env*`, `.htaccess`, `config.php`, `database.php`, `credentials.php`, `storage/`, `uploads/`).
3. `.htaccess` blocks direct HTTP access to `.env*`, `.json` (except public `/api/v1/public/openapi.json`), config files, and backups.

---

## 2. Mandatory Staging-First Deployment Pipeline

1. **Local Build & Test Gate:**
   - `npx tsc --noEmit` (`0` errors)
   - `npm run lint` (`0` errors)
   - `npm run build` (`vite build` + PWA `dist/sw.js`)
   - `node --import tsx --test --test-concurrency=1 scripts/tests/hacos_*.test.ts scripts/tests/superadmin_password_reset.test.ts` (**76/76 PASS**)
2. **Pre-Deploy Off-Webroot Backups:**
   - Take compressed `mysqldump` snapshot of target DB (`qfqzpeqx_staging_pre_*.sql.gz`) and archive existing files before extraction.
3. **PHP 8.3 Syntax Verification:**
   - Validate all deployed PHP files (`token_get_all(..., TOKEN_PARSE)` / `php8.3 -l`) -> **173/173 files, `0` parse errors**.
4. **Disposable Rollback DB Symmetry (`qfqzpeqx_stg_rb`):**
   - Execute `upgrade.sql` -> `rollback.sql` -> `upgrade.sql` on `qfqzpeqx_stg_rb` to guarantee zero orphaned tables/indexes and untouched core `users` rows before upgrading target DB.
5. **Target DB `SchemaSync::sync()` + Live HTTPS Verification:**
   - Run idempotent `SchemaSync::sync()` (`errors: []`), verify `GET /api/health` (`200`), verify all 6 immutable safety locks closed, run authenticated RBAC/tenant/security tests, inspect `error_log`, verify `HacosFoundationService::verifyAuditChain()` (`mismatch_count: 0`), and purge temporary QA records & scripts.

---

## 3. Rollback & Emergency Kill Switch

- **Runtime Instant Halt (< 1s):** Toggle `hacos_master_enabled = false` or individual `subsections` in HACOS Settings UI (`system_settings.hacos_feature_flags`) to halt HACOS workflows while leaving core customer VTU/Identity/Wallet/NECO/Academy flows 100% online.
- **Database Rollback:** Restore pre-deploy `mysqldump` snapshot or execute reverse-chronological `*_rollback.sql` scripts.
- **Code Rollback:** Re-extract pre-deploy webroot archive.
