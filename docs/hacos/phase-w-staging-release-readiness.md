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

## 2. Sandbox Execution Honesty Notice
- Inside the isolated build sandbox (`process.cwd() = /app/applet`), external `STAGING_*` / `CPANEL_*` / `FTP_*` credentials, `php` CLI, `mysql`/`mariadb` client, Chromium/Playwright, and `.git` are not present.
- Therefore, live cPanel staging deployment, live staging MySQL backup/migration/rollback runs, live PHP syntax validation, and headless browser E2E against staging are tracked below as **pre-flight checklist items requiring staging operator execution** and explicitly marked `BLOCKED / NOT VERIFIED` in automated local reports.

## 3. Staging MySQL Backup, Migration & Rollback Checklist
1. **Pre-Deploy Staging Backup (Mandatory)**
   - Dump staging MySQL schema + data to a timestamped archive outside docroot:
     `mysqldump --single-transaction --routines --triggers -u "$STAGING_DB_USER" -p "$STAGING_DB_NAME" > /home/qfqzpeqx/backups/staging_pre_hacos_t_x_$(date +%Y%m%d_%H%M%S).sql`
   - Archive current `/home/qfqzpeqx/staging.hambaktech.com.ng/` files excluding `uploads/` and `.env`.
2. **File Deployment (Preserve Staging Secrets)**
   - Upload Vite `dist/` bundle to `/home/qfqzpeqx/staging.hambaktech.com.ng/` and `backend/` PHP codebase to `/home/qfqzpeqx/staging.hambaktech.com.ng/api/`.
   - **Never overwrite** staging `.env`, `.htaccess`, or `DatabaseConfig.php`.
3. **Additive Schema Upgrade & Idempotency Check**
   - Apply in sequence (Phases T → U → V → X):
     1. `2026_12_hacos_phase_t_reporting_automation_upgrade.sql`
     2. `2026_12_hacos_phase_u_security_compliance_upgrade.sql`
     3. `2026_12_hacos_phase_v_performance_resilience_upgrade.sql`
     4. `2026_12_hacos_phase_x_operations_upgrade.sql`
   - Re-run `SchemaSync::sync($db)` and confirm zero SQL errors and idempotency (second execution is a clean no-op).
4. **Disposable Rollback Verification**
   - Verify reverse order rollback scripts on a disposable staging clone DB:
     `phase_x_rollback.sql` → `phase_v_rollback.sql` → `phase_u_rollback.sql` → `phase_t_rollback.sql`.
   - Confirm `INFORMATION_SCHEMA.STATISTICS` index drops leave zero leftover indexes or tables and zero impact on `users`, `wallets`, `wallet_ledger`, `transactions`, `hacos_approvals`, or `hacos_audit_events`.

## 4. Staging Acceptance Sign-Off Gates
- [ ] Zero PHP 8.3 parse/fatal errors (`php -l` on all modified controllers & services)
- [ ] TypeScript (`npx tsc --noEmit`), Vite build (`npm run build`), and ESLint (`npm run lint`) pass with exit `0`
- [ ] Cross-phase regression suite (`scripts/tests/hacos_phase_w_regression.test.ts` + full `hacos_*.test.ts`) passes 100%
- [ ] Live staging smoke test: admin login, `HacosWorkspace` T–X tabs render without console errors, RBAC blocks customer/read-only mutations (`403`)
- [ ] External cPanel staging deployment + MySQL migration/rollback sign-off by Infrastructure Owner & CEO
