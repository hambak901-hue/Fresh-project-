# HAMBAK TECH & SERVICES — Business Intelligence, Advanced Accounting Dashboard & Automated Reporting Report (Prompt 3)

**Status:** Implemented in code & statically verified (Vite build, TypeScript lint, PHP delimiter/brace balance PASS). **Live staging deployment & execution pending cPanel password re-entry.** **Production (`public_html` / `qfqzpeqx_hambak`) untouched.**

---

## 1. Architecture & Reuse Principles
- Built directly on the existing **PHP REST API**, **MySQL database**, `AccountingService`, `AccountingController`, `AccountingReconciliationService`, `EmailService`, and **React + Tailwind** admin suite.
- **Zero** duplicate accounting tables, **zero** second backend, **zero** new npm dependencies (`recharts`/`xlsx` avoided in favor of lightweight real-data SVG charts and server-side formula-safe CSV/Excel exports).
- Existing **daily 12:00 PM WAT midday report** (`backend/cron/daily_accounting_report.php` and `AccountingService::dispatchDailyMiddayReport()`) is preserved **100% untouched**.

---

## 2. Database Schema Changes (Additive & Reversible)
- Upgrade SQL: `backend/database/migrations/2026_12_accounting_bi_alerts_upgrade.sql`
- Rollback SQL: `backend/database/migrations/2026_12_accounting_bi_alerts_rollback.sql`
- Runtime sync: `SchemaSync::syncAccountingBiAndAlertsSchema()` in `backend/core/SchemaSync.php`
- New tables:
  1. `financial_alerts` — stores deduplicated shortage & integrity alerts (`dedupe_key`, `alert_type`, `severity` enum `critical`/`high`/`medium`/`info`, `status` enum `open`/`acknowledged`/`investigating`/`resolved`/`dismissed`, assignee, investigation notes, resolution audit fields).
  2. `accounting_periodic_report_logs` — stores deduplicated dispatch audit logs (`report_key` unique index, `period_type`, `period_start`, `period_end`, `timezone`, `triggered_by`, `recipients`, `status`, `summary_snapshot`, `error_message`).

---

## 3. Summary of All 11 Prompt 3 Deliverables

| # | Deliverable | Implementation |
|---|-------------|----------------|
| 1 | **Executive Financial Dashboard (16 KPIs + 8 Date Filters)** | `AccountingBiService::getExecutiveSummary()` + Module 13 `Executive & Trends` tab. Displays all 16 real metrics: Total Service Revenue, Total Provider Costs, Internal Fulfilment Costs, Gross Profit, Operating Expenses, Net Profit (+ Margin %), Customer Wallet Liabilities, Wallet Funding Received, Provider Expenditure, Gateway Charges, Refunds, Reversals, Commissions, Outstanding Settlements, Unreconciled Transactions, and Confirmed Financial Shortages. Date toolbar presets expanded to Today, Yesterday, 7 Days, 30 Days, This Month, Prev Month, This Year, plus Custom Date Range (`Africa/Lagos`). |
| 2 | **Service-by-Service Profitability & Drill-Down** | `AccountingBiService::getServiceProfitability()` + `getServiceTransactionsDrilldown()`. Searchable service table with clickable rows opening a paginated modal of underlying `accounting_entries` with reference/description search. |
| 3 | **Provider Expenditure & Performance** | `AccountingBiService::getProviderPerformance()`. Covers UlamaData, 2SureVerify, Veripine, Dojah, Randa, NIMC/AuthNIN, NIBSS BVN, VTpass, and HAMBAK Internal Manual. Live balances are explicitly returned as `null` (`balance_endpoint_available: false`, rendered `N/A (not fetched)`) and **never invented**. |
| 4 | **Advanced Financial Reconciliation Centre** | Linked directly from Module 13 to existing Module 12 (`AccountingAuditReconciliationView.tsx`, built in Prompt 2) to avoid duplication. |
| 5 | **Business Expenses & Income Management** | 12 standardized expense categories in `AccountingBiService::EXPENSE_CATEGORIES` (Staff Salaries, Rent, Electricity, Internet, Hosting & Software, Transportation, Printing Materials, Office Supplies, Marketing, Maintenance, Provider-Related Expenses, Other Approved Expenses) summarized on Executive dashboard alongside existing Module 4 `ExpensesIncomeView`. |
| 6 | **Automated Financial Shortage Detection** | `AccountingBiService::runShortageDetectionScan()` inspects 8 trigger groups (airtime negative discount config, negative-margin data plans, historical negative-margin ledger entries, wallet-vs-ledger drift, duplicate/over-refunds, refund double-reversal distortion, incomplete cost separation, unsynced transactions) and deduplicates by `dedupe_key` against open alerts. |
| 7 | **Daily, Weekly, Monthly & Yearly Email Reports** | `AccountingBiService::buildPeriodicReport()` & `dispatchPeriodicEmailReport()` (using `EmailService::send()` with delivery status tracking) + `backend/cron/periodic_accounting_reports.php` (CLI & `hash_equals` `cron_secret_token` HTTP guarded). Existing `daily_accounting_report.php` preserved untouched. |
| 8 | **Interactive Reporting & Formula-Safe Exports** | `AccountingBiService::buildSafeExport()` + `GET /api/admin/accounting/bi/export`. Supports `executive`, `services`, `providers`, `alerts`, and `expenses` in CSV (UTF-8 BOM) and Excel (`.xls`), escaping leading `=`, `+`, `-`, `@`, `\t`, `\r` cells to neutralize spreadsheet formula injection. Sends `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. Also includes `window.print()` printable view. |
| 9 | **Financial Alerts & Admin Notification Workflow** | `listAlerts()` & `updateAlertStatus()` + `Financial Alerts` tab with status/severity filters, `Run Shortage Scan`, and modal workflow for Acknowledge, Assign, Investigate (notes), Resolve, and Dismiss. |
| 10 | **Executive BI Trends (Real Data Only)** | Lightweight responsive SVG bar chart plotting actual daily Revenue, Provider Cost, and Net Profit directly from `accounting_entries` — zero demo/placeholder figures. |
| 11 | **Responsive Light/Dark HAMBAK Admin UI** | `src/components/admin/accounting/AccountingBiDashboardView.tsx` mounted as `13. BI, Reports & Alerts` in `BusinessManagementAccounting.tsx`, matching HAMBAK Tailwind light/dark theme tokens. |

---

## 4. Registered RBAC API Endpoints
All routes registered in `backend/index.php` and handled in `backend/controllers/AccountingController.php`:
- `GET /api/admin/accounting/bi/executive` (`accounting` | `reports`)
- `GET /api/admin/accounting/bi/services` (`accounting` | `reports`)
- `GET /api/admin/accounting/bi/services/:domain/transactions` (`accounting` | `reports`)
- `GET /api/admin/accounting/bi/providers` (`accounting` | `reports`)
- `GET /api/admin/accounting/bi/alerts` (`accounting` | `accounting_reconcile` | `reports`)
- `POST /api/admin/accounting/bi/alerts/scan` (`accounting` | `accounting_reconcile`)
- `POST /api/admin/accounting/bi/alerts/:id/update` (`accounting` | `accounting_reconcile`)
- `GET /api/admin/accounting/bi/reports/:period` (`accounting` | `reports`)
- `POST /api/admin/accounting/bi/reports/:period/send` (`authorizeConfigWrite` — `superadmin` when restricted, else `accounting_config` | `accounting`)
- `GET /api/admin/accounting/bi/export` (`accounting` | `reports`)

---

## 5. Recommended cPanel Cron Schedule (After Staging Verification)
Existing daily midday report (unchanged):
```cron
0 11 * * * /usr/local/bin/php /home/qfqzpeqx/staging.hambaktech.com.ng/api/cron/daily_accounting_report.php
```
New periodic reports & shortage scans (UTC times shown for `Africa/Lagos` WAT = UTC+1):
```cron
0 6 * * 1   /usr/local/bin/php /home/qfqzpeqx/staging.hambaktech.com.ng/api/cron/periodic_accounting_reports.php --type=weekly --scan-alerts
15 6 1 * *  /usr/local/bin/php /home/qfqzpeqx/staging.hambaktech.com.ng/api/cron/periodic_accounting_reports.php --type=monthly --scan-alerts
30 6 1 1 *  /usr/local/bin/php /home/qfqzpeqx/staging.hambaktech.com.ng/api/cron/periodic_accounting_reports.php --type=yearly
15 * * * *  /usr/local/bin/php /home/qfqzpeqx/staging.hambaktech.com.ng/api/cron/periodic_accounting_reports.php --scan-only
```

---

## 6. Automated Staging Test Suite
- Script: `scripts/tests/test_accounting_bi.py` (refuses to run against non-staging URLs).
- Run in sequence after Prompts 1 & 2 once staging deployment completes:
  1. `scripts/tests/test_pricing_safeguard.py`
  2. `scripts/tests/test_accounting_reconciliation.py`
  3. `scripts/tests/test_accounting_bi.py`
