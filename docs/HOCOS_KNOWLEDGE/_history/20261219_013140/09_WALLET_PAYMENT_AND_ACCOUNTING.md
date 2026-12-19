# 09 — Wallet, Payment & Accounting Architecture

> **Last Audited:** `2026-12-18T22:50:34Z` | **Environment:** `production+workspace` | **Live DB Metadata:** `VERIFIED (qfqzpeqx_hambak)` | **Security:** Zero customer PII, zero secrets, zero credentials included.

## Financial Integrity Safeguards `[CODE-VERIFIED]`
1. **ACID Transactions & Row Locking:** `Database::withTransaction()` + `Database::lockWalletForUpdate($userId)` (`SELECT ... FOR UPDATE` on `wallets`) prevents race-condition double spending.
2. **Idempotency Protection:** `X-Idempotency-Key` header (`src/lib/api.ts`) + `transactions.idempotency_key` unique checks prevent duplicate debits on retries or network timeouts.
3. **Automatic Refunds:** `RefundGuardService.php` prevents double-refunds and executes atomic wallet credits on confirmed upstream failures.
4. **Pricing Safeguards:** `PricingSafeguardService.php` prevents selling below wholesale provider cost and flags stale costs.
5. **Transaction PIN Enforcement:** `PinSecurityService.php` & `SecurityControlService.php` validate hashed 4-digit PINs before debits across telecom, verification, enrolment, modification, additional services, printing, digital services, NECO, and withdrawals. Wrong PIN returns HTTP `422 INVALID_PIN` (never `401`).
6. **Ledger Mirroring:** `wallets` (current balance + `ledger_version`), `transactions` (business events with `balance_before` / `balance_after`), `wallet_ledger` (immutable debit/credit entries), and 11 `accounting_*` tables.

## Core Services
- `WalletService.php` — Atomic credits, debits, transfers, holds, DVA reconciliation.
- `RefundGuardService.php` — Refund eligibility, duplicate-refund prevention, reversal logging.
- `AccountingService.php` (214 KB), `AccountingReconciliationService.php`, `AccountingBiService.php` — Journal entries, P&L, balance sheet, provider cost reconciliation, BI dashboards.
- `AdminOpsWalletService.php` — Admin ops wallet, provider cost options, dynamic 2SureVerify category options.
- `PaystackAdapter.php` — Checkout initialization, webhook HMAC SHA-512 validation, Dedicated Virtual Account (DVA) funding.

## Daily & Periodic Reporting Cron Scripts
- `backend/cron/daily_accounting_report.php`
- `backend/cron/periodic_accounting_reports.php`
- `backend/cron/admin_ops_daily_report.php`

## Key Tables `[LIVE-VERIFIED]`
- `wallets` (~56 rows in live schema), `transactions` (~130 rows), `wallet_ledger` (~114 rows), plus `accounting_*` (11 tables), `pricing_*` (3 tables), and `manual_funding*` tables.
