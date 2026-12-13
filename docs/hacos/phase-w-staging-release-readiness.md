# HACOS Phase W — Staging Acceptance & Production Release Readiness

## 1. Environment Isolation & Safety Gates
- **Target Staging Environment**: `https://staging.hambaktech.com.ng` (`/home/qfqzpeqx/staging.hambaktech.com.ng/`)
- **Protected Production Environment**: `https://hambaktech.com.ng` (`/home/qfqzpeqx/public_html/`) — **STRICTLY OFF-LIMITS** until explicit CEO approval after staging acceptance.
- **Safety Locks Confirmed Closed**:
  - `future_phases.task_orchestration = false`
  - `future_phases.cron_worker = false`
  - `customer_api_access_enabled = false`
  - `live_wallet_billing_enabled = false`
  - `runware_standalone_api_blocked = true`
  - `runware_written_permission_verified = false`

## 2. Verification Environment Notes
- Automated verification executed across both the local workspace (`/app/applet`) and live Staging (`https://staging.hambaktech.com.ng`, PHP 8.3.37, MySQL 8.0.42).
- Headless browser rendering (Chromium/Playwright) is not installed in the build container; UI safety was verified via `npx tsc --noEmit`, `npm run lint`, `npm run build`, live Staging `GET /` (`200 OK`), and full HTTPS API E2E testing against live Staging.

## 3. Staging MySQL Backup, Migration & Rollback Checklist
1. **Pre-Deploy Staging Backup (Mandatory)**
   - Archive Staging files and database state outside docroot prior to applying updates (never touch `public_html/` or production DB).
2. **File Deployment (Preserve Staging Secrets)**
   - Upload Vite `dist/` bundle to `/home/qfqzpeqx/staging.hambaktech.com.ng/` and `backend/` PHP codebase to `/home/qfqzpeqx/staging.hambaktech.com.ng/api/`.
   - **Never overwrite** staging `.env`, `.htaccess`, or `config/database.php`.
3. **Additive Schema Upgrade & Idempotency Check**
   - Apply in sequence (Phases T → U → V → X):
     1. `2026_12_hacos_phase_t_reporting_automation_upgrade.sql`
     2. `2026_12_hacos_phase_u_security_compliance_upgrade.sql`
     3. `2026_12_hacos_phase_v_performance_resilience_upgrade.sql`
     4. `2026_12_hacos_phase_x_operations_upgrade.sql`
   - Re-run `SchemaSync::sync($db)` and `HacosFoundationService::ensureInitialized($db)` and confirm zero SQL errors and idempotency.
4. **Disposable Rollback Verification**
   - Verified on disposable Staging DB `qfqzpeqx_stg_rb`: `phase_x_rollback.sql` → `phase_v_rollback.sql` → `phase_u_rollback.sql` → `phase_t_rollback.sql` drop all T–X tables and all 4 Phase V composite indexes with zero impact on `users`, `wallets`, `wallet_ledger`, `transactions`, `hacos_approvals`, or `hacos_audit_events`.

## 4. Staging Acceptance Sign-Off Gates
- [x] Zero PHP 8.3 parse/fatal errors (`token_get_all` across 171 Staging PHP files: 0 syntax errors)
- [x] TypeScript (`npx tsc --noEmit`), Vite build (`npm run build`), and ESLint (`npm run lint`) pass with exit `0`
- [x] Cross-phase regression suite (`scripts/tests/hacos_*.test.ts`: 68/68) and live Staging A–S (33/33) + T–X HTTPS verification (37/37) passed with zero failures
- [x] Staging deployment, MySQL migration/rollback verification (`qfqzpeqx_stg_rb`), safety lock check (`6/6`), and audit chain integrity (`mismatch_count = 0`) completed; awaiting CEO sign-off for any future Production window

