# HAMBAK TECH & SERVICES — Production Deployment & Rollback Runbook (Phases 1–4)

**CRITICAL RULE:** Do **NOT** execute against production (`public_html` / `qfqzpeqx_hambak`) until:
1. All 4 staging migrations + automated test suites pass on `https://staging.hambaktech.com.ng` (`qfqzpeqx_staging`).
2. Fresh production MySQL + file backups are taken and verified readable.
3. Explicit written deployment authorization is given by the HAMBAK owner.
4. Deploy **only** the approved files and migrations listed below — never bulk-overwrite the live backend, `.env`, or database.

---

## 1. Pre-Deployment Backup Checklist (Mandatory)
Take a timestamped backup before touching any file or table:
```bash
STAMP=$(date +%Y%m%d_%H%M%S)
mkdir -p ~/backups/hambak_fin_${STAMP}

# 1. Production database dump (single-transaction for InnoDB consistency)
mysqldump --single-transaction --routines --triggers \
  -u qfqzpeqx_user -p qfqzpeqx_hambak | gzip > ~/backups/hambak_fin_${STAMP}/qfqzpeqx_hambak_${STAMP}.sql.gz

# 2. Verify dump is non-empty and valid gzip
gzip -t ~/backups/hambak_fin_${STAMP}/qfqzpeqx_hambak_${STAMP}.sql.gz && ls -lh ~/backups/hambak_fin_${STAMP}/

# 3. Backup only the existing PHP files being updated
tar -czf ~/backups/hambak_fin_${STAMP}/api_pre_deploy_${STAMP}.tar.gz \
  -C ~/public_html/api \
  index.php \
  core/SchemaSync.php \
  services/AccountingService.php \
  controllers/AccountingController.php \
  controllers/AdminController.php \
  controllers/TelecomController.php \
  controllers/VerificationController.php \
  controllers/ModificationController.php \
  controllers/EnrolmentController.php \
  controllers/AdditionalServicesController.php \
  controllers/HambakManualController.php
```
Confirm `.env` and provider API credentials are untouched and remain outside any uploaded archive.

---

## 2. Exact SQL Migration Order (Staging First, Then Production)
All 4 migrations are **additive, procedure-free, idempotent, and zero-data-loss**:
1. `backend/database/migrations/2026_12_pricing_safeguard_upgrade.sql` *(Phase 1 — Pricing safeguards & exception approvals)*
2. `backend/database/migrations/2026_12_accounting_reconciliation_upgrade.sql` *(Phase 2 — Controlled adjustments & reconciliation audit log)*
3. `backend/database/migrations/2026_12_accounting_bi_alerts_upgrade.sql` *(Phase 3 — `financial_alerts` & `accounting_periodic_report_logs`)*
4. `backend/database/migrations/2026_12_accounting_bi_indexes_upgrade.sql` *(Phase 4 — 4 safe composite performance indexes)*

Verify tables & indexes after running:
```sql
SHOW TABLES LIKE '%pricing%';
SHOW TABLES LIKE '%adjustment%';
SHOW TABLES LIKE 'financial_alerts';
SHOW TABLES LIKE 'accounting_periodic_report_logs';
SHOW INDEX FROM accounting_entries WHERE Key_name LIKE 'idx_ae_%occurred';
SHOW INDEX FROM transactions WHERE Key_name = 'idx_tx_cat_status_created';
```

---

## 3. Exact Approved File Deployment Manifest

### New Backend Files
- `backend/services/PricingSafeguardService.php`
- `backend/services/AccountingReconciliationService.php`
- `backend/services/AccountingBiService.php`
- `backend/cron/periodic_accounting_reports.php` *(Existing `daily_accounting_report.php` is **NOT** modified)*

### Updated Backend Files
- `backend/index.php`
- `backend/core/SchemaSync.php`
- `backend/services/AccountingService.php`
- `backend/controllers/AccountingController.php`
- `backend/controllers/AdminController.php`
- `backend/controllers/TelecomController.php` *(includes Phase 4 customer cost-stripping fix)*
- `backend/controllers/VerificationController.php`
- `backend/controllers/ModificationController.php`
- `backend/controllers/EnrolmentController.php`
- `backend/controllers/AdditionalServicesController.php`
- `backend/controllers/HambakManualController.php`

### Frontend Build (`npm run build` → `dist/`)
Includes updated/new modules:
- `src/lib/api.ts`
- `src/components/admin/PricingSafeguardPanel.tsx`
- `src/components/admin/ManualProviderCostManagement.tsx`
- `src/components/admin/accounting/AccountingAuditReconciliationView.tsx`
- `src/components/admin/accounting/AccountingBiDashboardView.tsx`
- `src/components/admin/accounting/BusinessManagementAccounting.tsx`

---

## 4. Automated Verification Execution Order

### A. Staging (before production)
```bash
export STAGING_BASE_URL="https://staging.hambaktech.com.ng"
export ADMIN_TOKEN="<staging-superadmin-jwt>"
export SUPERADMIN_TOKEN="$ADMIN_TOKEN"
export CUSTOMER_TOKEN="<staging-customer-jwt>"

python3 scripts/tests/test_pricing_safeguard.py
python3 scripts/tests/test_accounting_reconciliation.py
python3 scripts/tests/test_accounting_bi.py
python3 scripts/tests/test_full_regression_phase4.py
```

### B. Live Production Read-Only Post-Deploy Verification (after authorized deployment)
```bash
STAGING_BASE_URL="https://hambaktech.com.ng" \
SUPERADMIN_TOKEN="<prod-superadmin-jwt>" \
CUSTOMER_TOKEN="<prod-customer-jwt>" \
python3 scripts/tests/test_full_regression_phase4.py --allow-production-readonly
```

---

## 5. cPanel Cron Jobs (Production — After Verified Deploy)
Keep existing daily midday report unchanged:
```cron
0 11 * * * /usr/local/bin/php /home/qfqzpeqx/public_html/api/cron/daily_accounting_report.php
```
Add periodic reports & hourly shortage scan (UTC times corresponding to `Africa/Lagos` WAT = UTC+1):
```cron
0 6 * * 1   /usr/local/bin/php /home/qfqzpeqx/public_html/api/cron/periodic_accounting_reports.php --type=weekly --scan-alerts
15 6 1 * *  /usr/local/bin/php /home/qfqzpeqx/public_html/api/cron/periodic_accounting_reports.php --type=monthly --scan-alerts
30 6 1 1 *  /usr/local/bin/php /home/qfqzpeqx/public_html/api/cron/periodic_accounting_reports.php --type=yearly
15 * * * *  /usr/local/bin/php /home/qfqzpeqx/public_html/api/cron/periodic_accounting_reports.php --scan-only
```

---

## 6. Step-by-Step Rollback Instructions
If any critical issue occurs after deployment:

1. **Restore previous PHP files:**
   ```bash
   tar -xzf ~/backups/hambak_fin_<STAMP>/api_pre_deploy_<STAMP>.tar.gz -C ~/public_html/api
   rm -f ~/public_html/api/cron/periodic_accounting_reports.php
   ```
2. **Restore previous frontend `dist/` bundle** from the pre-deploy frontend archive.
3. **Roll back SQL migrations in reverse order (only if schema rollback is required — does NOT touch existing core tables/rows):**
   - `2026_12_accounting_bi_indexes_rollback.sql`
   - `2026_12_accounting_bi_alerts_rollback.sql`
   - `2026_12_accounting_reconciliation_rollback.sql`
   - `2026_12_pricing_safeguard_rollback.sql`
4. **Full DB restore (last resort only):** restore `qfqzpeqx_hambak_<STAMP>.sql.gz` after placing the site briefly in maintenance mode.
